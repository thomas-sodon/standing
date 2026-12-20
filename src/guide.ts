// The guide at /guide/weekly-sessions: every way to give regular clients a run of weekly
// sessions, inside Calendly and out. Every claim was checked against the linked source on
// the date in the dateline; re-check them before changing the date.
//
// The "Text reminders not yet tried live" limit must be updated once the live test passes;
// a test in flow.test.ts fails when that changes, so update the limit then.
//
// As on every page (see html.ts), Calendly is named only in visible text: never in the
// title, meta or link-preview tags, and never as link text.

import { h, type Raw } from "./html";

export const GUIDE_PATH = "/guide/weekly-sessions";
export const GUIDE_TITLE = "Recurring weekly sessions for regular clients: what works today";
export const GUIDE_DESCRIPTION =
  "How to let regular clients book a run of weekly sessions: built-in options, add-ons, other schedulers, and a free tool. Checked December 2026.";

export const GUIDE_CSS = `
.guide h3{font-size:1.08rem;margin:1.4em 0 .35em}
.guide .dateline{margin-top:0}
.guide .sources{margin-top:.6em}
.guide ul{padding-left:1.2em}.guide li{margin:.35em 0}
.guide table{margin:.6em 0 1em}.guide th{font-weight:600}
`;

const SRC = {
  confirmation: "https://calendly.com/help/how-to-add-links-to-the-event-confirmation-page",
  bookMeeting: "https://calendly.com/help/how-to-book-meetings-in-real-time",
  packages: "https://calendly.com/help/how-to-sell-services-using-meeting-packages-and-payment-links",
  staffReply: "https://community.calendly.com/how-do-i-40/recurring-meetings-4614",
  rateLimits: "https://developer.calendly.com/api-docs/overview/rate-limits",
  bookingApi: "https://developer.calendly.com/api-docs/calendly-api/scheduled-events/create-event-invitee",
  textReminders: "https://developer.calendly.com/docs/api-guides/event-type-notifications",
  sessionsAhead: "https://apps.apple.com/us/app/recurring-appointment-planner/id6817586266",
  standingSlot: "https://standingslot.com",
  hypamoon: "https://hypamoon.com/connect-to/calendly/recurring-appointments",
  tidycal: "https://tidycal.com/pricing",
  acuity: "https://help.acuityscheduling.com/hc/en-us/articles/16676870087565",
  calcom: "https://cal.com/help/event-types/create-recurring",
};

export function guideBody(): Raw {
  return h`<article class="guide">
<h1>Recurring weekly sessions in Calendly: what works today</h1>
<p class="dateline muted small">Checked 20 December 2026 by Thomas Sodon, who built Standing (one of the options below). Standing is not made by or affiliated with Calendly.</p>

<h2>The short answer</h2>
<p>As of December 2026, Calendly has no setting that lets a client book a repeating series, such as every Tuesday at 6 pm for a term. Calendly staff wrote on its community forum in September 2025 that they "don't have a current timeline on recurring meetings" (<a href="${SRC.staffReply}">forum reply</a>). Until that changes, you can work around it inside Calendly, add a separate tool that books through Calendly, or switch to a scheduler that does recurring bookings itself. Here is what each option does, with sources.</p>

<h2>Options inside Calendly</h2>
<h3>A "book another" link on the confirmation page</h3>
<p>On every plan, the page a client sees after booking can show a link back to the same event type, so they can book another time straight away. Adding your own links there, or sending clients to another page after booking, needs a paid plan. Either way, each visit books one session.</p>
<h3>Book each session for the client yourself</h3>
<p>On every plan, <strong>Book meeting</strong> on your Scheduling or Contacts page books a session for a client, and they still get the event type's notifications and reminders. It's one booking per session, so a 12-week term means 12 bookings.</p>
<h3>Meeting Packages (paid plans)</h3>
<p>On Standard plans and up, with Stripe connected, you can sell a prepaid bundle of sessions. After paying, clients "can schedule one or more sessions right away" and book the rest later from a link in their confirmation email. The help article describes clients picking their sessions, not setting them to repeat.</p>
<h3>A repeating event in your own calendar</h3>
<p>You can book the first session in Calendly and repeat it in Google Calendar or Outlook. The repeats aren't Calendly bookings, so Calendly sends no confirmations or reminders for them.</p>
<p class="sources muted small">Sources: <a href="${SRC.confirmation}">help article on confirmation-page links</a>, <a href="${SRC.bookMeeting}">help article on booking for an invitee</a>, <a href="${SRC.packages}">help article on meeting packages</a>.</p>

<h2>Tools that book through Calendly for you</h2>
<p>Each of these makes real Calendly bookings, one per session, so Calendly sends its own confirmation for each one. Details are from each product's own page on 20 December 2026; check them before you choose.</p>
<ul>
<li><strong>SessionsAhead</strong> (iPhone app, $2.99 on the US App Store, listed there as Recurring Appointment Planner). You plan a client's next 2 to 24 sessions, weekly or every two weeks, check every date, fix any conflicts, then book them. Version 1.0 supports unpaid one-on-one event types that book instantly, with no location or a single Zoom location.</li>
<li><strong>StandingSlot</strong> ($7 a month, 14-day free trial with no card). You pick the client, day and time, weekly or every other week, and it books the sessions. A series carries on week by week until you end it. It also has a waitlist that offers a cancelled slot to whoever has waited longest. Its site says it needs a paid Calendly plan. It is a separate product from Standing.</li>
<li><strong>Hypamoon</strong>. You ask an AI chat (ChatGPT or Claude, with Hypamoon added) to book a client's sessions. It checks each date, books the free ones, and lists any taken dates with the nearest free time. It uses a Calendly personal access token that you create. Event types where the client pays at booking are left out. The page doesn't show a price.</li>
<li><strong>Standing</strong> (free, open source, made by me). Your client books the whole series themselves from one link. How it works and its limits are below.</li>
</ul>
<p class="sources muted small">Sources: <a href="${SRC.sessionsAhead}">App Store page</a>, <a href="${SRC.standingSlot}">StandingSlot's site</a>, <a href="${SRC.hypamoon}">Hypamoon's page</a>.</p>

<h2>Schedulers that do recurring bookings themselves</h2>
<p>If you're willing to move off Calendly:</p>
<ul>
<li><strong>TidyCal</strong> lists recurring bookings ("allow customers to book recurring appointments") on its free plan. Its pricing page says it can import your Calendly event types.</li>
<li><strong>Acuity Scheduling</strong> lets a client make an appointment repeat when they book (weekly, every other week, monthly and more), up to 24 times. You can book up to 52 for a client. Recurring times can't be booked from its classes template.</li>
<li><strong>Cal.com</strong> lets you set a booking link to recur, up to 32 times. Its help page says recurring links don't work with seats, payments or per-booker booking limits, and that it checks availability only for the first three months of a series.</li>
</ul>
<p class="sources muted small">Sources: <a href="${SRC.tidycal}">TidyCal pricing page</a>, <a href="${SRC.acuity}">Acuity help page</a>, <a href="${SRC.calcom}">Cal.com help page</a>.</p>

<h2>How Standing works</h2>
<p>You connect your Calendly account on Calendly's own sign-in page and make a link for a one-on-one event type. Your client opens the link, picks the first session from your real availability, chooses every week or every other week and how many sessions (you set the maximum, up to 26), and sees every date checked against your calendar. For a date that's taken, Standing offers up to 3 other open times that day, or skipping that week. Then they book them all. Each session is a normal Calendly booking: it shows on your calendar, and Calendly sends its own invite email with links to reschedule or cancel. A client can cancel the whole series from their series page.</p>
<h3>Limits</h3>
<ul>
<li>One-on-one event types that book instantly. Not group, round robin or collective events, and not event types where clients pay when they book (Calendly's booking API can't book those).</li>
<li>Weekly or every other week only.</li>
<li>Calendly limits how many bookings apps can make through its API for your account, counting every app together: 5 a day on the Free plan and during a trial, and 100 a day on paid plans below Enterprise. Standing books the first sessions right away and the rest in the background, so on the Free plan a 12-session series takes at least three days to finish booking. If someone else takes one of the waiting times first, that session is marked "Not booked" and the rest go ahead.</li>
<li>Text reminders not yet tried live. Calendly sends a text reminder only when a phone number is given at booking. Standing's booking form has an optional phone field and passes the number to Calendly with every session, but that hasn't been tried against the real Calendly yet, and Calendly's help pages say texts need a paid plan. Calendly's emails go out for every session either way.</li>
<li>Anyone with the link can book under any name and email address, just as on a Calendly booking page.</li>
<li>Brand new. It was tested against the real Calendly API on the Free plan on 18 December 2026, and as of that date it had no users yet.</li>
</ul>
<p class="sources muted small">Sources: <a href="${SRC.bookingApi}">developer docs on the booking API</a>, <a href="${SRC.rateLimits}">developer docs on rate limits</a>, <a href="${SRC.textReminders}">developer docs on text reminders</a>, <a href="https://github.com/thomas-sodon/standing">Standing's source code</a>.</p>
<p><a href="/">Try Standing</a></p>

<h2>Which to choose</h2>
<table>
<thead><tr><th scope="col">If you...</th><th scope="col">Consider</th></tr></thead>
<tbody>
<tr><td>want to stay on Calendly and book the run for clients yourself</td><td>SessionsAhead, StandingSlot or Hypamoon, or Book meeting for each session</td></tr>
<tr><td>want clients to book the run themselves and stay on Calendly</td><td>Standing</td></tr>
<tr><td>take payment when clients book</td><td>Acuity Scheduling, or Meeting Packages for prepaid bundles</td></tr>
<tr><td>are happy to switch schedulers</td><td>TidyCal, Acuity Scheduling or Cal.com, after checking each one's limits above</td></tr>
<tr><td>only need the next session booked</td><td>the confirmation-page link</td></tr>
</tbody>
</table>
<p>Something here wrong or out of date? Email <a href="mailto:contact@thomassodon.com">contact@thomassodon.com</a> and I'll fix it.</p>
</article>`;
}
