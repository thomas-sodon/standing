// The guide at /guide/weekly-sessions: every way to give regular clients a run of weekly
// sessions, inside Calendly and out. Every claim was checked against the linked source on
// GUIDE_CHECKED, the date in the dateline; re-check them all before changing it. The same
// date is the guide's <lastmod> in sitemap.xml.
//
// The "Text reminders not yet tried live" limit must be updated once the live test passes;
// test/flow.test.ts checks this wording.
//
// As on every page (see html.ts), Calendly is named only in visible text: never in the
// title, meta or link-preview tags, and never as link text.

import { h, type Raw } from "./html";

export const GUIDE_PATH = "/guide/weekly-sessions";
/** The day every claim in the guide was last checked (YYYY-MM-DD): the dateline and the sitemap's lastmod. */
export const GUIDE_CHECKED = "2026-12-23";
export const GUIDE_TITLE = "Recurring weekly sessions for regular clients: what works today";
export const GUIDE_DESCRIPTION =
  "How to let regular clients book weekly or every-other-week sessions, or a whole term: built-in options, add-ons, other schedulers, and a free tool. Checked December 2026.";

export const GUIDE_CSS = `
.guide h3{font-size:1.08rem;margin:1.4em 0 .35em}
.guide .dateline{margin-top:0}
.guide .sources{margin-top:.6em}
.guide ul{padding-left:1.2em}.guide li{margin:.35em 0}
.guide table{margin:.6em 0 1em}.guide th{font-weight:600}
`;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-12-23" as "23 December 2026". */
function longDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  return `${day} ${MONTHS[(month ?? 1) - 1]} ${year}`;
}

const SRC = {
  staffSeries: "https://community.calendly.com/how-do-i-40/creating-a-multi-session-event-e-g-a-webinar-series-6112",
  staffGap:
    "https://community.calendly.com/how-do-i-40/recurring-appointments-sms-consent-a-major-gap-for-coaches-and-other-practitioners-6135",
  confirmation: "https://calendly.com/help/how-to-add-links-to-the-event-confirmation-page",
  bookMeeting: "https://calendly.com/help/how-to-book-meetings-in-real-time",
  packages: "https://calendly.com/help/how-to-sell-services-using-meeting-packages-and-payment-links",
  aiTools: "https://calendly.com/help/connect-calendly-to-your-ai-tools",
  aiLaunch: "https://developer.calendly.com/release-notes/2026/3/11",
  aiToolList: "https://developer.calendly.com/supported-tools",
  freePlanNote: "https://developer.calendly.com/release-notes/2026/11/3",
  freePlanPost:
    "https://community.calendly.com/developer-faq-62/scheduling-api-post-invitees-and-webhooks-now-available-on-the-free-plan-6162",
  rateLimits: "https://developer.calendly.com/api-docs/overview/rate-limits",
  dateRange: "https://calendly.com/help/how-to-fine-tune-your-availability-settings",
  dateRangeDefault: "https://community.calendly.com/how-do-i-40/can-i-limit-how-far-in-advance-invitees-can-book-a-meeting-5924",
  availableTimes: "https://developer.calendly.com/api-docs/calendly-api/event-types/list-event-type-available-times",
  bookingApi: "https://developer.calendly.com/api-docs/calendly-api/scheduled-events/create-event-invitee",
  textReminders: "https://developer.calendly.com/docs/api-guides/event-type-notifications",
  textPlans: "https://calendly.com/help/how-to-send-text-messages-with-automations",
  basicNotifications: "https://calendly.com/help/how-to-set-up-basic-notifications",
  sessionsAhead: "https://apps.apple.com/us/app/recurring-appointment-planner/id6817586266",
  standingSlot: "https://standingslot.com",
  hypamoon: "https://hypamoon.com/connect-to/calendly/recurring-appointments",
  tidycal: "https://tidycal.com/pricing",
  tidycalRecurring: "https://help.tidycal.com/article/999-recurring-bookings",
  acuity: "https://help.acuityscheduling.com/hc/en-us/articles/16676870087565",
  calcom: "https://cal.com/help/event-types/create-recurring",
};

export function guideBody(): Raw {
  const checked = longDate(GUIDE_CHECKED);
  return h`<article class="guide">
<h1>Recurring weekly sessions in Calendly: what works today</h1>
<p class="dateline muted small">Checked ${checked} by Thomas Sodon, who built Standing (one of the options below). Standing is not made by or affiliated with Calendly.</p>

<h2>The short answer</h2>
<p>As of December 2026, Calendly has no setting that lets a client book a repeating series, such as every Tuesday at 6 pm for a term. Calendly staff said as much on its community forum in October 2026. On 13 October, in a thread about multi-session events such as a webinar series, a Community Manager wrote that "Calendly doesn't currently support registering someone for an entire multi-session series in one booking" (<a href="${SRC.staffSeries}">forum reply of 13 October</a>). On 26 October, replying to a coach who reserves about 16 weeks of sessions for each client, an employee wrote that "the recurring-appointment-series request is a separate capability gap", separate from a text-message problem the coach had also raised (<a href="${SRC.staffGap}">forum reply of 26 October</a>). Until that changes, you can work around it inside Calendly, add a separate tool that books through Calendly, or switch to a scheduler that does recurring bookings itself. Here is what each option does, with sources.</p>

<h2>Options inside Calendly</h2>
<h3>A "book another" link on the confirmation page</h3>
<p>On every plan, the page a client sees after booking can show a link back to the same event type, so they can book another time straight away. Adding your own links there, or sending clients to another page after booking, needs a paid plan. Either way, each visit books one session.</p>
<h3>Book each session for the client yourself</h3>
<p>On every plan, <strong>Book meeting</strong> on your Scheduling or Contacts page books a session for a client, and they still get the event type's notifications and reminders. It's one booking per session, so a 12-week term means 12 bookings.</p>
<h3>Meeting Packages (paid plans)</h3>
<p>On Standard plans and up, with Stripe connected, you can sell a prepaid bundle of sessions. After paying, clients "can schedule one or more sessions right away" and book the rest later from a link in their confirmation email. The help article describes clients booking their sessions over time, and doesn't mention setting them to repeat.</p>
<h3>A repeating event in your own calendar</h3>
<p>You can book the first session in Calendly and repeat it in Google Calendar or Outlook. The repeats aren't Calendly bookings, so Calendly sends no confirmations or reminders for them.</p>
<h3>Ask an AI assistant to book the sessions</h3>
<p>On 11 March 2026 Calendly launched its own connector for AI assistants. Its help article lists it on all plans and names ChatGPT and Claude among the assistants it works with. It says you can ask your assistant to find open times and to book or cancel meetings, and that the assistant asks you to confirm before it creates, changes or deletes anything. The connector's booking tool makes one booking each time it's used, and the help article doesn't mention a series. I haven't tested whether it can book a whole run of weekly sessions, or what it does when one of the dates is taken.</p>
<p class="sources muted small">Sources: <a href="${SRC.confirmation}">help article on confirmation-page links</a>, <a href="${SRC.bookMeeting}">help article on booking for an invitee</a>, <a href="${SRC.packages}">help article on meeting packages</a>, <a href="${SRC.aiTools}">help article on AI tools</a>, <a href="${SRC.aiLaunch}">developer release note of 11 March 2026</a>, <a href="${SRC.aiToolList}">the connector's list of tools</a>.</p>

<h2>Tools that book through Calendly for you</h2>
<p>Each of these makes real Calendly bookings, one per session, so Calendly sends its own confirmation for each one. Details are from each product's own page on ${checked}; check them before you choose.</p>
<ul>
<li><strong>SessionsAhead</strong> (iPhone app, $2.99 on the US App Store, listed there as Recurring Appointment Planner). You plan a client's next 2 to 24 sessions, weekly or every two weeks, check every date, fix any conflicts, then book them. Version 1.0 supports unpaid one-on-one event types that book instantly, with no location or a single Zoom location.</li>
<li><strong>StandingSlot</strong> ($7 a month, 14-day free trial with no card). You pick the client, day and time, weekly or every other week, and it books the sessions. A series carries on week by week until you end it. It also has a waitlist that offers a cancelled slot to whoever has waited longest. Its site says it needs a paid Calendly plan. It is a separate product from Standing.</li>
<li><strong>Hypamoon</strong>. You ask an AI chat (ChatGPT or Claude, with Hypamoon added) to book a client's sessions. It checks each date, books the free ones, and lists any taken dates with the nearest free time. It uses a Calendly personal access token that you create. Event types where the client pays at booking are left out. The page doesn't show a price.</li>
<li><strong>Standing</strong> (free, open source, made by me). Your client books the whole series themselves from one link. How it works and its limits are below.</li>
</ul>
<p class="sources muted small">Sources: <a href="${SRC.sessionsAhead}">App Store page</a>, <a href="${SRC.standingSlot}">StandingSlot's site</a>, <a href="${SRC.hypamoon}">Hypamoon's page</a>.</p>

<h2 id="daily-limit">The daily limit on bookings by apps</h2>
<p>Calendly limits how many bookings apps can make through its booking API for your account, counting every app together. Apps have only been able to book on the Free plan since 3 November 2026, and there the limit is 5 bookings a day, the same as during a trial. On paid plans below Enterprise it's 10 a minute, 50 an hour and 100 a day. So on the Free plan, a 12-session term is booked over at least three days, and 26 sessions over at least six.</p>
<p class="sources muted small">Sources: <a href="${SRC.freePlanNote}">developer release note of 3 November 2026</a>, <a href="${SRC.freePlanPost}">developer forum post of 6 November 2026</a>, <a href="${SRC.rateLimits}">developer docs on rate limits</a>.</p>

<h2>Schedulers that do recurring bookings themselves</h2>
<p>If you're willing to move off Calendly:</p>
<ul>
<li><strong>TidyCal</strong> lists recurring bookings ("allow customers to book recurring appointments") on its free plan, and its pricing page says it can import your Calendly event types. Its help article on recurring bookings, updated 22 December 2026, says the menu for a new booking type no longer has a Recurring preset, so check that you can set one up before you move.</li>
<li><strong>Acuity Scheduling</strong> lets a client make an appointment repeat when they book (weekly, every other week, monthly and more), up to 24 times. You can book up to 52 for a client. Recurring times can't be booked from its classes template.</li>
<li><strong>Cal.com</strong> lets you set a booking link to recur, up to 32 times. Its help page says recurring links don't work with seats, payments or per-booker booking limits, and that it checks availability only for the first three months of a series.</li>
</ul>
<p class="sources muted small">Sources: <a href="${SRC.tidycal}">TidyCal pricing page</a>, <a href="${SRC.tidycalRecurring}">TidyCal help article</a>, <a href="${SRC.acuity}">Acuity help page</a>, <a href="${SRC.calcom}">Cal.com help page</a>.</p>

<h2 id="term">Booking a whole term</h2>
<p>In Calendly on its own, a term is one booking per session, made by you or by the client. With Standing, the client books the whole term from one link: up to 26 sessions in one go, and you choose the most a link allows (4, 6, 8, 10, 12, 16, 20 or 26). Before you share the link:</p>
<ul>
<li><strong>Breaks.</strong> On the dates step the client can skip any week, open or not, such as a holiday week. Skipped weeks count toward the number of sessions chosen: for 11 sessions across a 12-week term with one week off, they choose 12 and skip one.</li>
<li><strong>How far ahead.</strong> Each event type has a date range that sets how far ahead invitees can book, and a Calendly Community Manager wrote in July 2026 that the default is 60 days, which is shorter than a 12-week term. Calendly's API doesn't offer times past it either, so Standing shows those dates as not open. For a longer term, widen the event type's date range first.</li>
<li><strong>Payment.</strong> Event types where clients pay when they book can't be used, because Calendly's booking API can't book them. To take payment up front, Calendly's own option is Meeting Packages (above), where clients book their sessions over time.</li>
<li><strong>The Free plan.</strong> Apps can make only 5 bookings a day on a Free account, so a 12-session term is booked over at least three days (see <a href="#daily-limit">the daily limit</a>).</li>
</ul>
<p>For comparison, from the pages above: SessionsAhead plans up to 24 sessions and lets you skip a date when needed; Acuity Scheduling allows 24 repeats when the client books and 52 when you book for them; Cal.com allows up to 32 but checks availability only for the first three months; a StandingSlot series carries on until you end it (you can also set a last date or a number of sessions), and it keeps the next few weeks booked.</p>
<p class="sources muted small">Sources: <a href="${SRC.dateRange}">help article on availability settings</a>, <a href="${SRC.dateRangeDefault}">forum reply on the default date range</a>, <a href="${SRC.availableTimes}">developer docs on available times</a>, <a href="${SRC.bookingApi}">developer docs on the booking API</a>, <a href="https://github.com/thomas-sodon/standing">Standing's source code</a>.</p>

<h2 id="every-other-week">Every other week</h2>
<p>Calendly has no repeat setting at all, so it has no every-other-week one either. SessionsAhead, StandingSlot and Hypamoon all book every other week as well as weekly, and so does Standing. Of the schedulers that do recurring bookings themselves, Acuity Scheduling lets the client choose every other week (or every three or four weeks) when they book, and Cal.com lets you set a recurring link to repeat every 2 weeks.</p>
<p>In Standing, the client chooses every week or every other week, and you can turn every other week off for a link. Sessions stay at the same clock time in your time zone, across daylight-saving changes. Every other week, 26 sessions run for almost a year, so check the event type's date range (see <a href="#term">booking a whole term</a>).</p>
<p class="sources muted small">Sources: <a href="${SRC.acuity}">Acuity help page</a>, <a href="${SRC.calcom}">Cal.com help page</a>, and the pages listed above for the other tools.</p>

<h2>How Standing works</h2>
<p>You connect your Calendly account on Calendly's own sign-in page and make a link for a one-on-one event type. Your client opens the link, picks the first session from your real availability, chooses every week or every other week and how many sessions (you set the maximum, up to 26), and sees every date checked against your calendar. For a date that's taken, Standing offers up to 3 other open times that day, or skipping that week. Then they book them all. Each session is a normal Calendly booking: it shows on your calendar, and Calendly sends its own invite email with links to reschedule or cancel. A client can cancel the whole series from their series page.</p>
<h3>Limits</h3>
<ul>
<li>One-on-one event types that book instantly. Not group, round robin or collective events, and not event types where clients pay when they book (Calendly's booking API can't book those).</li>
<li>Weekly or every other week only.</li>
<li>Calendly's <a href="#daily-limit">daily limit on bookings by apps</a> applies. Standing books the first sessions right away and the rest in the background, so on the Free plan a 12-session series takes at least three days to finish booking. If someone else takes one of the waiting times first, that session is marked "Not booked" and the rest go ahead.</li>
<li>Text reminders not yet tried live. Calendly sends a text reminder only when a phone number is given at booking. Standing's booking form has an optional phone field and passes the number to Calendly with every session, but that hasn't been tried against the real Calendly yet, and Calendly's help pages say texts need a paid plan. Calendly's emails go out for every session either way.</li>
<li>Anyone with the link can book under any name and email address, just as on a Calendly booking page.</li>
<li>Brand new. It was tested against the real Calendly API on the Free plan on 18 December 2026, and as of that date it had no users yet.</li>
</ul>
<p class="sources muted small">Sources: <a href="${SRC.bookingApi}">developer docs on the booking API</a>, <a href="${SRC.rateLimits}">developer docs on rate limits</a>, <a href="${SRC.textReminders}">developer docs on text reminders</a>, <a href="${SRC.textPlans}">help article on text messages</a>, <a href="${SRC.basicNotifications}">help article on basic notifications</a>, <a href="https://github.com/thomas-sodon/standing">Standing's source code</a>.</p>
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
