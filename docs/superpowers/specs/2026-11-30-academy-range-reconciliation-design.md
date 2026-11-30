# Academy range reconciliation design

## Goal

Bring the 20 public academy pages into factual agreement with the route eligibility rule already live in vAMSYS and on the public route pages: every public aircraft type is an option whenever its published planning range covers the route's great-circle distance. GLEX remains hidden.

The work is limited to route-count, destination-exclusion, runway-restriction and route-presentation wording. It must not change aircraft procedures, Flight Coach profiles, ratings, registrations, subscription state, livery status or public join/login settings.

## Current inconsistencies

The academy contains:

- per-type route counts from the earlier 320-route design rather than the current 374-route live network;
- claims that particular types never use mountain airports, short runways or Teterboro;
- cargo-only, freighter-only and other role-based restrictions that the owner's range-only rule removed;
- route headings and prose that present selected examples as complete route lists.

These statements conflict with the verified live fleet assignments and could lead a pilot to believe an eligible aircraft is unavailable.

## Authoritative data

Use the same inputs already validated for the route expansion:

- `crossroads-v2/apply/readback/routes-export-374-fleet-range-20261130.csv` for live route callsigns, endpoints, distances and fleet assignments;
- the published `range_nm` values in `site/src/content.ts`;
- the 22 public type codes, excluding GLEX;
- the route expansion audit and validation result: 374 routes, 6,684 assignments, 0 fleet mismatches and 0 other-field drift.

Eligibility is exactly `range_nm >= great-circle route distance`. The generator must not add a role, base, runway, mountain-airport or passenger/cargo filter. A route with no eligible type is an error, not a page to publish.

## Page treatment

For each of the 20 public academy types:

1. Replace the old route-count paragraph or paragraphs in the "Where we fly it" section with a short type-specific summary containing:
   - the aircraft name and published planning range;
   - its eligible-route count from the 374-route live network;
   - the statement that every public type within range is an option, with no additional role, base, runway or passenger/cargo filter;
   - a pointer to Phoenix for current bookings and to the public route page for the complete allow-list.
2. Keep the existing signature and learning route tables, but rename headings such as "All [type] routes" to "Selected [type] routes" whenever the table is not the complete 374-route allow-list.
3. Replace mountain-airport, Teterboro, runway-only and role-only exclusions with performance guidance. Real-world runway figures may remain, but they must be presented as takeoff/landing planning information rather than as route eligibility restrictions.
4. Preserve all aircraft procedures, Flight Coach sections, checkride guidance, real-world technical background and source citations. Only claims affected by the eligibility change may be rewritten.

E175 and CJ4 remain excluded from the public academy index, as they are now. Their separate livery-work skips are not reopened. GLEX source material is not changed or exposed.

## Source and generated files

Update the canonical academy Markdown in `crossroads-v2/academy/` and regenerate the corresponding HTML copies. Keep the public site's `academy-data.ts` synchronized with those sources through the existing merge/generation path; do not create an unrelated second editorial version.

Generate the route summaries from data rather than typing counts into each page by hand. A small reconciliation script may apply the reviewed wording transformations, but it must fail on an unexpected source paragraph instead of silently deleting unrelated content.

## Tests and acceptance

Add focused regression coverage that:

- verifies all 20 public academy types contain the correct planning-range summary and eligible-route count;
- rejects the retired mountain-airport, Teterboro, runway-only and role-only exclusions covered by this change;
- checks that selected-route headings are not presented as complete allow-lists;
- confirms no GLEX content or new Flight Coach changes were introduced;
- confirms the generated public data matches the canonical sources.

Run the focused tests, the complete Python and JavaScript suites, the academy/coaching checks and the production build. Publish through a reviewed PR, require both GitHub checks to pass, merge, and verify deployment. Render short-, medium- and long-range academy examples and confirm their counts and range-only wording.

Completion requires both a successful production deployment and rendered verification. A local script or green test suite alone is not publication.

## Safety and scope limits

Do not infer that an aircraft/runway combination has been simulator-tested or is safe in every condition. The pages should tell pilots to evaluate runway length, elevation, weather and aircraft performance for themselves.

Do not alter public fleet composition, route IDs, schedules, tags, Flight Coach procedures, ratings, livery installations, credentials, Discord, subscriptions, registration or live API flags.
