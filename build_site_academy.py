"""Generate the public site's typed academy data from the reviewed merged pages."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
EXPECTED = {
    "P46T", "M600", "C510", "PRM1", "LJ35", "E55P", "H25B", "C680", "C750", "C700",
    "GLF6", "GA7C", "BCS3", "A346", "A388", "E190", "B752", "A306", "MD11", "B77L",
}
ACADEMY = ROOT.parent.parent / "crossroads-v2" / "academy"
OUT = ROOT / "site" / "src" / "academy-data.ts"

entries = []
for code in sorted(EXPECTED):
    text = (ACADEMY / f"{code}.md").read_text(encoding="utf-8")
    title = text.splitlines()[0].removeprefix("# ").strip()
    entries.append({"code": code, "title": title, "body": text})

content = 'import type { AcademyType } from "./academy";\n\nexport const ACADEMY_TYPES: readonly AcademyType[] = '
content += json.dumps(entries, indent=2, ensure_ascii=False)
content += ";\n"
OUT.write_text(content, encoding="utf-8")
print(f"Wrote {len(entries)} public academy entries to {OUT}")
