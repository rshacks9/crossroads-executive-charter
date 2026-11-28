// Canonical public strings shared with the airline's vAMSYS pages, copied character for character from
// the pages build (its public-safe keys only). Never reword them here: when a sentence must change, it
// changes there first and is copied again. A key the site needs that the pages build does not have yet
// is left out, and the site drops that sentence rather than writing its own.

/** S.FREE */
export const FREE = "Free to join and fly.";

/** S.BOOKING_RULE */
export const BOOKING_RULE =
  "Hold one booking at a time. Cancel a booking you will not fly before you book the next one: with several open bookings it is easy to start Pegasus on the wrong flight. A booking expires after 24 hours.";

/** S.DISCLOSURE */
export const DISCLOSURE =
  "Disclosure: some of the founder's own Crossroads flights, online and offline, are flown by his automation tools. When one of those flights is on VATSIM, he monitors the whole flight and handles all ATC communication himself, under the same VATSIM rules as every member. Offline, they follow the same automation rule as every member's flights: real time, with no slew, pause to skip or time acceleration. Crossroads never flies a member's aircraft or files a PIREP for a member.";

/** S.TRACKING_START */
export const TRACKING_START = "Start Pegasus tracking before engine start.";

/** S.FUEL_RULE */
export const FUEL_RULE =
  "Plan fuel to your destination, then to an alternate, then 45 minutes at normal cruise. This mirrors the US IFR fuel rule, 14 CFR 91.167. In SimBrief, choose an alternate and set the reserve fuel to 45 minutes.";

/**
 * The 30-day activity sentence (S.ACTIVITY_30) is not in the pages build yet, so it is null and the site
 * shows the free line alone. The bare "No activity requirement." is never shown on its own.
 */
export const ACTIVITY_30: string | null = null;
