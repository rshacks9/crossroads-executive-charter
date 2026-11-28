from __future__ import annotations

import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from crossroads_sync.__main__ import live_gap, main, retryable
from crossroads_sync.fetch import FIELD_SHAPES, PayloadShapeError, fetch_raw, validate_raw
from crossroads_sync.snapshot import RAW_FIELDS, SnapshotInvalid, build_snapshot, validate_snapshot
from vamsys.client import ResponseError, TransportError

NOW = datetime(2026, 11, 10, 18, 0, tzinfo=timezone.utc)
CONFIG = Path(__file__).parents[2] / "site.config.json"


class FakeClient:
    def __init__(self, fail: set[str] | None = None):
        self.fail = fail or set()
        self.calls: list[tuple[str, dict]] = []

    def _maybe_fail(self, path):
        if path in self.fail:
            raise ResponseError("GET request returned HTTP 403", 403)

    def get_collection(self, path, query=None):
        self.calls.append((path, dict(query or {})))
        self._maybe_fail(path)
        if path == "/fleet":
            return [{"id": 1, "code": "C25C"}, {"id": 2, "code": "TRN1", "hide_in_phoenix": True}]
        return []

    def get_json(self, path, query=None):
        self.calls.append((path, dict(query or {})))
        self._maybe_fail(path)
        return {"data": []}


class FetchTests(unittest.TestCase):
    def test_reads_expected_endpoints_with_get_only_client(self):
        client = FakeClient()
        raw, unavailable = fetch_raw(client, now=NOW)
        paths = [path for path, _ in client.calls]
        for expected in ("/fleet", "/airports", "/routes", "/hubs", "/ranks", "/flight-map", "/activities/events", "/pireps", "/statistics/airline"):
            self.assertIn(expected, paths)
        self.assertEqual(unavailable, [])
        self.assertIn("/fleet/1/aircraft", paths)
        self.assertNotIn("/fleet/2/aircraft", paths, "hidden fleets must not be expanded")
        pireps_query = dict(client.calls)["/pireps"]
        self.assertEqual(pireps_query["filter[status]"], "accepted")
        stats_queries = [q for p, q in client.calls if p == "/statistics/airline"]
        self.assertEqual(stats_queries[1]["from"], "2026-10-11T18:00:00Z")

    def test_optional_failure_degrades(self):
        raw, unavailable = fetch_raw(FakeClient(fail={"/flight-map", "/activities/events"}), now=NOW)
        self.assertEqual(sorted(unavailable), ["events", "flight_map"])
        self.assertIsNone(raw["flight_map"])

    def test_required_failure_raises(self):
        with self.assertRaises(ResponseError):
            fetch_raw(FakeClient(fail={"/routes"}), now=NOW)


class CliTests(unittest.TestCase):
    def test_sample_mode_writes_snapshot(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "data" / "snapshot.json"
            stdout = io.StringIO()
            with redirect_stdout(stdout):
                code = main(["--sample", "--config", str(CONFIG), "--output", str(out)])
            self.assertEqual(code, 0)
            self.assertIn("status=ok source=sample", stdout.getvalue())
            document = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(document["source"], "sample")
            self.assertEqual([p.name for p in out.parent.iterdir()], ["snapshot.json"])

    def test_live_mode_without_credentials_fails_cleanly_and_keeps_old_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "snapshot.json"
            out.write_text("previous", encoding="utf-8")
            env = {k: v for k, v in os.environ.items() if not k.startswith("VAMSYS_")}
            env["VAMSYS_CLIENT_SECRET"] = "s3cret-value"
            stderr = io.StringIO()
            with mock.patch.dict(os.environ, env, clear=True), redirect_stderr(stderr), redirect_stdout(io.StringIO()):
                code = main(["--config", str(CONFIG), "--output", str(out)])
            self.assertEqual(code, 2)
            self.assertIn("status=error category=ConfigurationError", stderr.getvalue())
            self.assertNotIn("s3cret-value", stderr.getvalue())
            self.assertEqual(out.read_text(encoding="utf-8"), "previous")


PREVIEW_RAW = json.loads((Path(__file__).parents[1] / "crossroads_sync" / "preview_raw.json").read_text(encoding="utf-8"))
SITE = json.loads(CONFIG.read_text(encoding="utf-8"))


class FallbackTests(unittest.TestCase):
    """Live mode with --fallback-preview: vAMSYS problems never fail the deploy; our own bugs still do."""

    def run_cli(self, *, run_live=None, deployed=None, flag=True, previous="previous", extra_env=None):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "snapshot.json"
            out.write_text(previous, encoding="utf-8")
            env = {k: v for k, v in os.environ.items() if not k.startswith("VAMSYS_")}
            env.update({"VAMSYS_CLIENT_SECRET": "s3cret-value", "CROSSROADS_NO_WEATHER": "1"})
            for name in ("CROSSROADS_OWNER_PILOTS", "CROSSROADS_LEADERBOARD_OPT_IN", "GITHUB_ACTIONS"):
                env.pop(name, None)
            env.update(extra_env or {})
            stdout, stderr = io.StringIO(), io.StringIO()
            live = mock.patch("crossroads_sync.__main__.run_live", side_effect=run_live) if run_live else mock.MagicMock()
            argv = ["--config", str(CONFIG), "--output", str(out)] + (["--fallback-preview"] if flag else [])
            with mock.patch.dict(os.environ, env, clear=True), \
                    mock.patch("crossroads_sync.__main__.fetch_deployed", return_value=deployed), \
                    mock.patch("crossroads_sync.__main__.time.sleep") as sleep, live, \
                    redirect_stdout(stdout), redirect_stderr(stderr):
                code = main(argv)
            text = out.read_text(encoding="utf-8")
            document = json.loads(text) if text != previous else None
            return code, document, stdout.getvalue(), stderr.getvalue(), sleep

    def live_snapshot(self, hours_old):
        moment = datetime.now(timezone.utc) - timedelta(hours=hours_old)
        return build_snapshot(PREVIEW_RAW, SITE, now=moment, source="vamsys")

    def test_fallback_preview_on_configuration_error(self):
        code, document, stdout, stderr, sleep = self.run_cli()
        self.assertEqual(code, 0)
        self.assertEqual(document["source"], "preview")
        self.assertEqual(document["unavailable"], ["vamsys"])
        self.assertIsNotNone(document["fallback_since"])
        self.assertIn("category=ConfigurationError", stderr)
        self.assertIn("status=ok source=preview", stdout)
        self.assertNotIn("s3cret-value", stderr + stdout)
        sleep.assert_not_called()

    def test_fallback_preview_on_incomplete_live(self):
        tiny = {**PREVIEW_RAW, "routes": [], "fleet": PREVIEW_RAW["fleet"][:1]}
        code, document, _out, stderr, sleep = self.run_cli(run_live=lambda site, now: (tiny, []))
        self.assertEqual((code, document["source"]), (0, "preview"))
        self.assertIn("category=IncompleteLive", stderr)
        sleep.assert_not_called()

    def test_gate_thresholds_come_from_the_preview(self):
        expected = build_snapshot(PREVIEW_RAW, SITE, now=NOW, source="preview")
        whole = build_snapshot(PREVIEW_RAW, SITE, now=NOW, source="vamsys")
        self.assertIsNone(live_gap(whole, SITE, expected))
        half = {**whole, "routes": whole["routes"][: len(whole["routes"]) // 2]}
        self.assertEqual(live_gap(half, SITE, expected), "routes")
        short = {**whole, "fleet": whole["fleet"][1:]}
        self.assertEqual(live_gap(short, SITE, expected), "fleet")
        one_base = {**whole, "hubs": [{**whole["hubs"][0], "airports": ["KIND"]}]}
        self.assertEqual(live_gap(one_base, SITE, expected), "bases")

    def test_shape_error_falls_back(self):
        class OddClient(FakeClient):
            def get_collection(self, path, query=None):
                return {"data": []} if path == "/routes" else super().get_collection(path, query)

        code, document, _out, stderr, _sleep = self.run_cli(run_live=lambda site, now: fetch_raw(OddClient(), now=now))
        self.assertEqual((code, document["source"]), (0, "preview"))
        self.assertIn("category=PayloadShapeError", stderr)

    def test_invalid_snapshot_falls_back(self):
        real = validate_snapshot

        def picky(snapshot, *args, **kwargs):
            if snapshot["source"] == "vamsys":
                raise SnapshotInvalid("test")
            real(snapshot, *args, **kwargs)

        with mock.patch("crossroads_sync.__main__.validate_snapshot", side_effect=picky):
            code, document, _out, stderr, _sleep = self.run_cli(run_live=lambda site, now: (PREVIEW_RAW, []))
        self.assertEqual((code, document["source"]), (0, "preview"))
        self.assertIn("category=SnapshotInvalid", stderr)

    def test_bug_in_our_code_still_fails(self):
        real = build_snapshot
        for error in (RuntimeError, TypeError, KeyError):
            def broken(raw, site, **kwargs):
                if kwargs.get("source") == "vamsys":
                    raise error("bug")
                return real(raw, site, **kwargs)

            with self.subTest(error=error.__name__), mock.patch("crossroads_sync.__main__.build_snapshot", side_effect=broken):
                with self.assertRaises(error):
                    self.run_cli(run_live=lambda site, now: (PREVIEW_RAW, []))

    def test_transient_error_retried_once(self):
        calls = iter([TransportError("timed out"), (PREVIEW_RAW, [])])

        def flaky(site, now):
            item = next(calls)
            if isinstance(item, Exception):
                raise item
            return item

        # The owner list is set (fictional pilot ID), so the only warning possible is a fallback one.
        code, document, stdout, stderr, sleep = self.run_cli(run_live=flaky, extra_env={"CROSSROADS_OWNER_PILOTS": "CRX0001"})
        self.assertEqual((code, document["source"], document["fallback_since"]), (0, "vamsys", None))
        self.assertIn("status=ok source=vamsys", stdout)
        self.assertNotIn("::warning::", stderr)
        sleep.assert_called_once()

    def test_auth_errors_are_not_retried(self):
        def denied(site, now):
            raise ResponseError("GET request returned HTTP 401", 401)

        code, document, _out, _err, sleep = self.run_cli(run_live=denied)
        self.assertEqual((code, document["source"]), (0, "preview"))
        sleep.assert_not_called()
        self.assertTrue(retryable(ResponseError("x", 503)) and retryable(ResponseError("x", 429)))
        self.assertFalse(retryable(ResponseError("x", 403)) or retryable(ResponseError("x", None)))

    def test_last_good_used_when_fresh(self):
        deployed = self.live_snapshot(2)
        half_built = {**PREVIEW_RAW, "routes": []}
        code, document, stdout, stderr, _sleep = self.run_cli(run_live=lambda site, now: (half_built, []), deployed=deployed)
        self.assertEqual((code, document["source"]), (0, "vamsys"))
        self.assertEqual(document["generated_at"], deployed["generated_at"])
        self.assertIsNotNone(document["fallback_since"])
        self.assertIn("status=ok source=last_good", stdout)
        self.assertIn("republishing the last good live snapshot", stderr)

    def test_last_good_too_old_or_not_live_gives_preview(self):
        old = self.live_snapshot(7)
        preview = {**self.live_snapshot(1), "source": "preview"}
        broken = {**self.live_snapshot(1), "routes": "nope"}
        for deployed in (old, preview, broken, None):
            with self.subTest(source=(deployed or {}).get("source")):
                code, document, _out, _err, _sleep = self.run_cli(deployed=deployed)
                self.assertEqual((code, document["source"], document["unavailable"]), (0, "preview", ["vamsys"]))

    def test_fallback_since_carried(self):
        deployed = {**self.live_snapshot(9), "source": "preview", "fallback_since": "2026-11-20T10:00:00Z"}
        _code, document, *_rest = self.run_cli(deployed=deployed)
        self.assertEqual(document["fallback_since"], "2026-11-20T10:00:00Z")
        _code, fresh, *_rest = self.run_cli(run_live=lambda site, now: (PREVIEW_RAW, []), deployed=deployed)
        self.assertIsNone(fresh["fallback_since"])

    def test_without_the_flag_a_vamsys_failure_still_fails_and_keeps_the_old_file(self):
        code, document, _out, _err, _sleep = self.run_cli(flag=False)
        self.assertEqual((code, document), (2, None))

    def test_validator_covers_every_field_read(self):
        for collection, fields in RAW_FIELDS.items():
            with self.subTest(collection=collection):
                self.assertLessEqual(fields, set(FIELD_SHAPES[collection]))

    def test_validate_raw_accepts_the_preview_and_rejects_odd_shapes(self):
        validate_raw(PREVIEW_RAW)
        for name, value in (("routes", {}), ("fleet", [{"code": "C25C"}]), ("hubs", [{"airport_ids": "1,2"}]),
                            ("pireps", [{"id": 1, "status": ["accepted"]}]), ("aircraft_by_fleet", [])):
            with self.subTest(name=name), self.assertRaises(PayloadShapeError):
                validate_raw({**PREVIEW_RAW, name: value})

    def test_validate_snapshot(self):
        good = build_snapshot(PREVIEW_RAW, SITE, now=NOW, source="preview")
        validate_snapshot(good)
        for bad in ({**good, "schema": "crossroads-public/0"}, {**good, "routes": {}}, {k: v for k, v in good.items() if k != "fleet"},
                    {**good, "routes": [{"from": "KTYQ"}]}, {**good, "fallback_since": "soon"}):
            with self.assertRaises(SnapshotInvalid):
                validate_snapshot(bad)


if __name__ == "__main__":
    unittest.main()
