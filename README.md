# Standing

**Let clients book a whole recurring series in Calendly at once.**

Calendly books one session at a time. Coaches, tutors, trainers and therapists whose clients come every week end up rebooking again and again, or asking clients to. Standing gives a Calendly user one link where a client:

1. picks the first session from the owner's real Calendly availability,
2. chooses every week or every other week, and how many sessions,
3. sees every date checked against the owner's calendar, with other times that same day offered for any date that's taken,
4. enters their details once and books them all.

Each session is a normal Calendly booking. Calendly still sends its own invite email for each session, with links to reschedule or cancel it, and the sessions show up on the owner's calendar like any other.

**Use it:** https://standing.thomassodon.com (free, no sign-up beyond connecting Calendly).

Standing is free and open source (MIT). It is not made by or affiliated with Calendly.

## What it supports

- One-on-one Calendly event types that book instantly (not round robin or collective ones).
- Locations: in person, phone (either side calls), Zoom, Google Meet, Microsoft Teams, GoTo Meeting, or none.
- Custom questions: text, paragraph, phone number, single choice, multiple choice.
- An optional phone number for Calendly's text reminders, passed as `text_reminder_number` with every session. Not yet tried against the real Calendly (see Known limits). Calendly's help pages say it sends texts only on a paid plan (not during the trial) with text notifications turned on for the event type. If a booking with a number is refused (400 or 403), Standing tries once without it; if that works, it books the rest of the series without the number and says so on the series page.
- Up to 26 sessions per series. Weekly or every other week (the owner can turn that off).
- Sessions repeat at the same clock time in the owner's time zone, across daylight-saving changes.

## What it doesn't do

- **Paid event types.** Calendly's booking API can't take payment, so they're left out.
- Group events, meeting polls and one-off meetings.
- Moving one session. Use the reschedule link in that session's Calendly email. A client can cancel the whole series from the series page.

## Calendly's limits

Calendly limits how many bookings an app can make for one user: **5 a day on the Free plan**, and 10 a minute, 50 an hour and 100 a day on paid plans below Enterprise. Standing books the first sessions right away and finishes the rest with a background job that runs every minute and waits out any limit. On Calendly's Free plan a 12-session series takes three days to finish booking. The client's series page shows what's booked and what's waiting.

Before booking, Standing re-checks every chosen time against Calendly. If someone else takes a time in between, that one session is marked "not booked" and the rest go ahead.

## Known limits

- Anyone with a link can book under any name and email address, just as on a Calendly booking page; Calendly then emails that address. Standing doesn't confirm the email first. The caps above limit how much one link can take in a day.
- If a Worker stops between Calendly renewing an owner's sign-in and Standing saving the new tokens, the owner has to reconnect. Calendly's refresh tokens work only once, so Standing can't recover them.
- Standing doesn't apply an event type's buffer times or daily limits to sessions still waiting to be booked, so two clients' queued series can still collide there. Calendly makes the final check, and only the clashing session is marked "not booked".
- If Calendly times out or errors while booking a session, that session is marked for the client to check rather than retried, because it may have been booked.
- Tested against the real Calendly API on 2026-12-18 (Free plan, one owner), locally and again on the hosted copy: connecting, reading availability, checking a 3-session weekly series, booking it (Google Meet location and a custom question came through), and canceling it. Not yet tried for real: phone-call and in-person locations, text reminders (they need a paid Calendly plan), disconnecting (token revocation), and what Calendly sends when the Free plan's 5-a-day limit is hit. The automated tests cover these against a fake that follows Calendly's documentation.

## Privacy

Standing keeps the owner's Calendly name, email, time zone and tokens (encrypted), and each client's details (including a text-reminder number, if they give one) until 30 days after their last session. No ads, analytics or tracking cookies. Disconnecting deletes the owner's data and asks Calendly to revoke access. The full policy is at `/privacy`.

## How it's built

One Cloudflare Worker and a D1 (SQLite) database, with no runtime dependencies.

| File | What it does |
|---|---|
| `src/app.ts` | Pages and JSON endpoints, plus `/sitemap.xml` and `/robots.txt` |
| `src/html.ts`, `src/home.ts` | Page layout and head tags, and the home page |
| `src/guide.ts` | The guide at `/guide/weekly-sessions`: every way to book weekly sessions, with sources |
| `src/client.ts` | The booking page's browser script (DOM methods only, no HTML parsing) |
| `src/booker.ts` | Books waiting sessions within Calendly's limits |
| `src/calendly.ts` | Calendly API and OAuth client |
| `src/eventtypes.ts` | Which event types qualify, and building each booking request |
| `src/time.ts`, `src/plan.ts` | Time-zone math, availability windows, checking each date |
| `src/crypto.ts` | Token encryption (AES-GCM), signed cookies (HMAC), PKCE |
| `src/db.ts`, `schema.sql` | Storage |

Some choices worth knowing about:

- **No double bookings.** Each session is claimed in the database before Calendly is called, so overlapping runs can't book it twice. If Calendly times out or returns a server error, the booking may have gone through, so Standing never retries it: the session is marked for the client to check instead.
- **Availability in chunks.** Calendly answers availability questions 31 days at a time, so a long series is checked in several requests.
- **Abuse limits.** About 30 series per link per day and 300 waiting sessions per owner, so a stranger with the link can't use up the owner's booking allowance.

## Running it yourself

You need Node 20 or later, a Cloudflare account and a Calendly account.

1. Create an OAuth app in Calendly's developer portal. For local testing, use a Sandbox app with the redirect URL `http://localhost:8787/oauth/callback` and the scopes `users:read`, `event_types:read`, `scheduled_events:read` and `scheduled_events:write`.
2. `npm install`
3. `cp .dev.vars.example .dev.vars` and fill it in. Generate `TOKEN_KEY` and `SESSION_SECRET` with the command in that file.
4. `npm run db:init:local`, then `npm run dev`, and open http://localhost:8787.

To deploy: `npx wrangler d1 create standing`, put the database id in `wrangler.toml`, run `npx wrangler d1 execute standing --remote --file=schema.sql`, set `BASE_URL` and `routes` in `wrangler.toml` to your own address (they point at the hosted copy), add the four secrets with `npx wrangler secret put`, and run `npm run deploy`. Use a Production OAuth app whose redirect URL matches `BASE_URL`.

## Tests

`npm test` runs the test suite against an in-memory SQLite database and a fake Calendly. `npm run typecheck` checks types.

## License

MIT. See [LICENSE](LICENSE).
