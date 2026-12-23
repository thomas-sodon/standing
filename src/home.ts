// The public home page. Everything here is static except the signed-in call to action,
// and the page has to work without JavaScript under the strict CSP in html.ts.

import { h, raw, type Raw } from "./html";

// Shown in the tab, search results and link previews, so it doesn't name Calendly (see html.ts).
export const HOME_TITLE = "Standing: let regular clients book a weekly series in one visit";

export const HOME_NAV = raw(
  `<li class="opt"><a href="#how">How it works</a></li><li class="keep"><a href="#access">Access &amp; data</a></li><li><a href="#maker">Who made it</a></li><li><a href="#faq">FAQ</a></li>`,
);

// Icons drawn once and reused with <use>, to keep the page small.
const SPRITE = `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>
<symbol id="i-ok" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9" fill="#e3f1ec"/><path d="M6 10.2l2.6 2.6L14 7.4" fill="none" stroke="#17663f" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></symbol>
<symbol id="i-no" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9" fill="#fdf3e2"/><path d="M7 7l6 6M13 7l-6 6" fill="none" stroke="#8a4b00" stroke-width="2" stroke-linecap="round"/></symbol>
<symbol id="i-lim" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9" fill="#fdf3e2"/><path d="M10 5.5v5M10 13.6v.4" fill="none" stroke="#8a4b00" stroke-width="2" stroke-linecap="round"/></symbol>
<symbol id="i-info" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8.5" fill="none" stroke="#0d5d56" stroke-width="1.8"/><path d="M10 9v5M10 6.2v.3" fill="none" stroke="#0d5d56" stroke-width="2" stroke-linecap="round"/></symbol>
<symbol id="i-shield" viewBox="0 0 20 20"><path d="M10 2l6 2.5v5c0 4-2.6 6.9-6 8.5-3.4-1.6-6-4.5-6-8.5v-5z" fill="none" stroke="#0d5d56" stroke-width="1.8" stroke-linejoin="round"/><path d="M7 10l2 2 4-4" fill="none" stroke="#0d5d56" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></symbol>
<symbol id="i-arrow" viewBox="0 0 20 20"><path d="M4 10h11M11 5l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></symbol>
</defs></svg>`;

/** What disconnecting means for sessions and clients. Also shown next to the dashboard's disconnect button. */
export const DISCONNECT_EFFECTS =
  "Sessions already booked stay in Calendly and can still be rescheduled or canceled from Calendly's emails. Sessions still waiting to be booked won't be booked, and your clients' series pages stop working.";

const icon = (id: string, size = 16) =>
  `<svg width="${size}" height="${size}" aria-hidden="true" focusable="false"><use href="#i-${id}"/></svg>`;

export const HOME_CSS = `
.home{font-size:17px;line-height:1.6}
.home .wrap{max-width:1120px;margin:0 auto;padding:0 24px}
.home h1{font-size:clamp(2.3rem,5vw,3.4rem);line-height:1.1;letter-spacing:-.02em;margin:0 0 20px}
.home h2{font-size:clamp(1.7rem,3vw,2.25rem);line-height:1.15;letter-spacing:-.015em;margin:0}
.home h3{font-size:1.2rem;margin:0}
.home h4{font:650 1rem/1.35 var(--sans);margin:0 0 8px}
.home p{margin:0 0 1em}
.eyebrow{font:600 .8rem/1.2 var(--sans);letter-spacing:.09em;text-transform:uppercase;color:var(--accent);margin:0 0 14px!important}
.eyebrow.sub{font-size:.95rem;line-height:1.45;letter-spacing:0;text-transform:none;max-width:36em}
.lead{font-size:1.15rem;color:var(--ink2);max-width:36em}
.btn{display:inline-flex;align-items:center;gap:10px;background:var(--accent);color:#fff;text-decoration:none;font:600 1.02rem/1 var(--sans);padding:15px 22px;border-radius:10px;box-shadow:0 6px 18px -8px rgba(13,93,86,.55)}
.btn:hover{background:var(--accent-d);color:#fff}
.cta{display:flex;flex-wrap:wrap;align-items:center;gap:14px 20px;margin:28px 0 0}
.reassure{display:flex;gap:8px;align-items:flex-start;font-size:.92rem;color:var(--muted);max-width:22em;line-height:1.45;margin:0!important}
.reassure svg,.indep svg,.yn svg,.nevers svg{flex:none;margin-top:2px}
.hero{padding:60px 0 72px}
.hero-grid{display:grid;grid-template-columns:1.02fr 1fr;gap:56px;align-items:center}
.hero-grid>div,.two>div,.r>span{min-width:0}
.indep{display:flex;gap:12px;align-items:flex-start;margin:24px 0 0!important;background:#fff;border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:10px;padding:14px 16px;font-size:.98rem;color:var(--ink);max-width:34em}
.byline{display:flex;align-items:center;gap:12px;margin:22px 0 0!important;font-size:.95rem;color:var(--ink2)}
.byline svg{flex:none}
.facts{display:flex;flex-wrap:wrap;gap:8px 10px;list-style:none;padding:0;margin:16px 0 0}
.facts li{font-size:.86rem;color:var(--ink2);background:#fff;border:1px solid var(--line);border-radius:999px;padding:4px 12px}
.mock{margin:0;background:#fff;border:1px solid var(--line);border-radius:16px;box-shadow:0 1px 2px rgba(20,33,43,.05),0 24px 48px -24px rgba(20,33,43,.28);overflow:hidden;font-size:.86rem;line-height:1.45}
.mock-top{display:flex;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid var(--line);background:#fbfaf7}
.dots{display:flex;gap:5px}.dots i{width:9px;height:9px;border-radius:50%;background:#ddd6ca;display:block}
.url{flex:1;min-width:0;text-align:center;font-size:.78rem;color:var(--muted);background:#fff;border:1px solid var(--line);border-radius:6px;padding:3px 8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mock-body{padding:16px 20px 18px}
.mock .k,.mock .s{color:var(--muted);font-size:.8rem;margin:0}
.mock .t{font:600 1.1rem/1.3 var(--serif);margin:2px 0}
.mock .s{margin-bottom:12px}
.step{font:600 1rem/1.3 var(--serif);margin:0 0 4px!important}
.sum{margin:0 0 8px!important;color:var(--ink2)}
.rows{border-top:1px solid var(--line)}
.r{display:grid;grid-template-columns:18px 1fr 7.5em;gap:4px 12px;align-items:start;padding:7px 0;border-bottom:1px solid var(--line)}
.r.hd{color:var(--muted);font-size:.76rem;padding:5px 0}
.r .n{color:var(--muted);padding-top:4px}
.sel{display:flex;justify-content:space-between;align-items:center;gap:8px;border:1px solid var(--field);border-radius:7px;padding:3px 9px;background:#fff;white-space:nowrap}
.sel:after{content:"";width:7px;height:7px;border-right:1.5px solid var(--muted);border-bottom:1.5px solid var(--muted);transform:rotate(45deg) translateY(-2px);flex:none}
.open{color:var(--ok);font-weight:600;padding-top:4px}
.r.taken{background:#fdf3e2;margin:0 -20px;padding:9px 20px}
.was{display:block;color:var(--muted);font-size:.78rem;margin:0 0 3px}
.notopen{color:var(--warn);font-weight:600;font-size:.8rem;padding-top:20px}
.menu{display:block;margin:3px 0 0;border:1px solid var(--field);border-radius:7px;background:#fff;box-shadow:0 8px 20px -10px rgba(20,33,43,.35);overflow:hidden}
.menu>span{display:block;padding:3px 9px;white-space:nowrap}
.menu .on{background:var(--mint);font-weight:600}
.menu .sk{border-top:1px solid var(--line)}
.next{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 14px;margin-top:12px;padding-top:12px;border-top:1px dashed var(--line)}
.next p{margin:0!important;color:var(--ink2)}
.more{display:none}
.mock-btn{display:inline-block;background:var(--accent);color:#fff;font-weight:600;border-radius:8px;padding:7px 14px}
.cap{font-size:.85rem;color:var(--muted);margin:12px 0 0!important}
.cap b{font-weight:600;color:var(--accent);background:var(--mint);border-radius:5px;padding:1px 7px;margin-right:6px;font-size:.74rem;letter-spacing:.06em;text-transform:uppercase}
.band{padding:84px 0;border-top:1px solid var(--line)}
.sec-head{max-width:42em;margin:0 0 40px}
.sec-head p{color:var(--ink2);margin:14px 0 0}
.two{display:grid;grid-template-columns:1fr 1fr;gap:28px}
.panel{background:#fff;border:1px solid var(--line);border-radius:14px;padding:28px}
.home .who{font:600 .8rem/1 var(--sans);letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:0 0 18px!important}
.steps{list-style:none;margin:0;padding:0;counter-reset:s}
.steps li{counter-increment:s;position:relative;padding:0 0 18px 46px}
.steps li:last-child{padding-bottom:0}
.steps li:before{content:counter(s);position:absolute;left:0;top:-1px;width:30px;height:30px;border-radius:50%;background:var(--mint);color:var(--accent);font:700 .9rem/30px var(--sans);text-align:center}
.steps strong{display:block;font-weight:600}
.steps span,.after p,.fit li,.three p,.proof p{color:var(--ink2);font-size:.95rem}
.after{margin:28px 0 0;display:grid;grid-template-columns:repeat(3,1fr);gap:20px}
.after>div{border-top:2px solid var(--accent);padding:14px 0 0}
.after h3{font:650 1rem/1.35 var(--sans);margin:0 0 6px}
.after p,.three p,.proof p{margin:0}
.fit{margin:36px 0 0;padding:26px 28px}
.fit h3{margin:0 0 4px}
.fit>p{color:var(--ink2);font-size:.95rem}
.fit-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}
.yn{display:flex;align-items:center;gap:8px}
.fit ul{margin:0;padding-left:1.1em}
.fit li{margin:0 0 6px}
.fit .also{margin:18px 0 0;padding-top:16px;border-top:1px solid var(--line);font-size:.92rem}
.perm{background:#fff;border:1px solid var(--line);border-radius:16px;overflow:hidden}
.perm-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.25fr);border-top:1px solid var(--line)}
.perm-row:first-child{border-top:0}
.perm-row>div{padding:20px 26px}
.perm-row .scope{background:#fbfaf7;border-right:1px solid var(--line)}
.perm-head>div{padding:12px 26px;font:600 .76rem/1.2 var(--sans);letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.scope q{font-weight:600}
.perm ul{margin:0;padding-left:1.1em;color:var(--ink2)}
.perm li{margin:0 0 4px}
.nevers{margin:28px 0 0;display:grid;grid-template-columns:1fr 1fr;gap:14px 28px;list-style:none;padding:0}
.nevers li{display:flex;gap:12px;align-items:flex-start;color:var(--ink2)}
.nevers strong{color:var(--ink)}
.store{margin:44px 0 0}
.store h3{margin:0 0 16px}
.three{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}
.three .panel{padding:22px 24px}
.lock{display:inline-block;font-size:.76rem;font-weight:600;color:var(--accent);background:var(--mint);border-radius:5px;padding:1px 7px;white-space:nowrap}
.leave{margin:20px 0 0;background:var(--accent-d);color:#e6f2ef;border-radius:14px;padding:22px 26px;display:flex;flex-wrap:wrap;gap:6px 28px;align-items:baseline}
.leave h3{color:#fff;flex:none}
.leave p{margin:0!important;flex:1 1 26em}
.leave a{color:#fff}
.leave a:focus-visible{outline-color:#fff}
.nosell{margin:22px 0 0!important;color:var(--ink2)}
.proof{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}
.proof .panel{padding:22px 24px}
.proof h3{font-family:var(--sans);font-size:1rem;font-weight:650;margin:0 0 8px}
.untested{margin:22px 0 0!important;color:var(--ink2);max-width:52em}
.maker{background:#0f1720;color:#c9d4de;border-radius:20px;padding:48px;display:grid;grid-template-columns:auto 1fr 1fr;gap:40px;align-items:start}
.maker h2{color:#fff}
.maker .eyebrow{color:#5eead4}
.maker a{color:#5eead4}
.maker a:hover{color:#a7f3e6}
.maker :focus-visible{outline-color:#5eead4}
.maker dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:10px 18px;font-size:.95rem}
.maker dt{color:#9aabbb}
.maker dd{margin:0;color:#e6edf3;overflow-wrap:anywhere}
.today{margin:22px 0 0;padding:16px 18px;border:1px solid #2f4152;border-radius:12px;font-size:.93rem}
.today h3{font:650 1rem/1.3 var(--sans);color:#fff;margin:0}
.today .when{color:#9aabbb;font-size:.85rem;margin:2px 0 8px!important}
.today p:last-child{margin:0}
.faq{max-width:820px}
.home details{border-top:1px solid var(--line)}
.home details:last-of-type{border-bottom:1px solid var(--line)}
.home summary{cursor:pointer;list-style:none;padding:20px 40px 20px 0;position:relative;font:600 1.06rem/1.4 var(--sans)}
.home summary::-webkit-details-marker{display:none}
.home summary:after{content:"";position:absolute;right:8px;top:26px;width:9px;height:9px;border-right:2px solid var(--accent);border-bottom:2px solid var(--accent);transform:rotate(45deg);transition:transform .15s}
.home details[open] summary:after{transform:rotate(225deg);top:30px}
.home details>div{padding:0 0 20px;color:var(--ink2);max-width:44em}
.home details p:last-child{margin-bottom:0}
.final{text-align:center;padding:84px 0;border-top:1px solid var(--line)}
.final h2{margin:0 0 12px}
.final .lead{margin:0 auto}
.final .cta{justify-content:center}
.final .reassure{text-align:left}
html{scroll-behavior:smooth}
@media (max-width:900px){
.hero{padding:36px 0 56px}
.hero-grid,.two{grid-template-columns:1fr;gap:36px}
.after,.three,.fit-grid,.proof,.nevers{grid-template-columns:1fr}
.maker{grid-template-columns:1fr;padding:32px 24px;gap:24px}
.site-nav li.opt{display:none}
.band{padding:60px 0}
}
@media (max-width:640px){
.home{font-size:16px}
.home .wrap{padding:0 18px}
.perm-row{grid-template-columns:1fr}
.perm-row .scope{border-right:0;border-bottom:1px solid var(--line)}
.perm-head{display:none}
.perm-row>div{padding:16px 18px}
.mock-body{padding:14px 14px 16px}
.r.taken{margin:0 -14px;padding:9px 14px}
.r{grid-template-columns:16px 1fr;gap:3px 10px}
.r.hd span:last-child{display:none}
.open,.notopen{grid-column:2;padding-top:0}
.sel,.menu>span{white-space:normal}
.panel,.fit{padding:22px 20px}
.final{padding:60px 0}
.hero{padding:28px 0 48px}
.hero-grid{display:flex;flex-direction:column;gap:0}
.hero-text{display:contents}
.hero-text>*{order:2}
.hero-text>.eyebrow,.hero-text>h1,.hero-text>.lead{order:0}
.hero-mock{order:1;margin:4px 0 0}
.facts{gap:2px 0;margin-top:6px;padding-left:52px}
.yr,.r.x{display:none}
.more{display:block;margin:0!important;padding:7px 0 7px 26px;color:var(--muted);border-bottom:1px solid var(--line)}
.facts li{background:none;border:0;padding:0}
.facts li:not(:last-child):after{content:"·";margin:0 8px;color:var(--muted)}
}
`;

function cta(signedIn: boolean): Raw {
  return signedIn
    ? h`<div class="cta"><a class="btn" href="/dashboard">Go to your links ${raw(icon("arrow", 18))}</a>
<p class="reassure">${raw(icon("shield"))}<span>You're signed in with Calendly. You can disconnect from your links page any time.</span></p></div>`
    : h`<div class="cta"><a class="btn" href="/connect">Connect your account ${raw(icon("arrow", 18))}</a>
<p class="reassure">${raw(icon("shield"))}<span>You'll approve access on Calendly's own page. Disconnect any time. <a href="#access">See exactly what it can access</a>.</span></p></div>`;
}

// The year is hidden on small screens, as the real booking page does there.
const Y = `<span class="yr">, 2027</span>`;
const row = (n: number, when: string, cls = "") =>
  `<div class="r${cls}"><span class="n">${n}</span><span class="sel"><span>Tue, ${when}${Y}, 4:00 PM</span></span><span class="open">Open</span></div>`;

const MOCK = `<figure class="mock" role="img" aria-label="Example with sample data: the client's 'Your dates' step for six weekly Tuesday sessions at 4:00 PM. Five dates are open. January 19 is not open because the calendar is already busy, so Standing offers 3:00 PM, 5:00 PM or 6:00 PM that day instead, or Skip this week. The client then enters their name and email once and books 6 sessions.">
<div class="mock-top" aria-hidden="true"><span class="dots"><i></i><i></i><i></i></span><span class="url">standing.thomassodon.com/b/your-link</span></div>
<div class="mock-body" aria-hidden="true">
<p class="k">Book a series</p><p class="t">Lesson with Sam</p><p class="s">45 minutes each. Times are shown in America/New York.</p>
<p class="step">3. Your dates</p><p class="sum">1 date isn't open. Pick another time that day, or skip it.</p>
<div class="rows"><div class="r hd"><span>#</span><span>When</span><span>Status</span></div>
${row(1, "Jan 5")}${row(2, "Jan 12")}
<div class="r taken"><span class="n">3</span><span><span class="was">Tue, Jan 19${Y}, 4:00 PM</span><span class="sel"><span>Tue, Jan 19${Y}, 3:00 PM (instead)</span></span>
<span class="menu"><span class="on">Tue, Jan 19${Y}, 3:00 PM (instead)</span><span>Tue, Jan 19${Y}, 5:00 PM (instead)</span><span>Tue, Jan 19${Y}, 6:00 PM (instead)</span><span class="sk">Skip this week</span></span></span>
<span class="notopen">Not open: already busy on the calendar</span></div>
${row(4, "Jan 26")}${row(5, "Feb 2", " x")}${row(6, "Feb 9", " x")}<p class="more">+ 2 more dates, both open</p></div>
<div class="next"><p><strong>4. Your details:</strong> name and email, once.</p><span class="mock-btn">Book 6 sessions</span></div>
</div></figure>
<p class="cap"><b>Example</b> What a client sees after picking the first session. Sample name and dates; real times come from your Calendly.</p>`;

const MONOGRAM = (size: number) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 72 72" aria-hidden="true" focusable="false"><circle cx="36" cy="36" r="35" fill="#0f1720" stroke="#5eead4" stroke-width="2"/><text x="36" y="45" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="25" font-weight="600" fill="#5eead4">TS</text></svg>`;

export function homeBody(signedIn: boolean): Raw {
  return h`${raw(SPRITE)}
<section class="hero" aria-labelledby="hero-title"><div class="wrap hero-grid"><div class="hero-text">
<p class="eyebrow sub">For Calendly users with weekly clients: recurring sessions, booked by the client in one visit. Not made by or affiliated with Calendly.</p>
<h1 id="hero-title">Let regular clients book the whole series at once.</h1>
<p class="lead">Calendly books one session at a time, so weekly clients rebook again and again. Standing gives you one link where a client picks a time, chooses every week or every other week, sees each date checked against your Calendly, and books them all.</p>
${cta(signedIn)}
<p class="indep">${raw(icon("info", 18))}<span><strong>Standing is an independent app.</strong> It is not made by, endorsed by or affiliated with Calendly.</span></p>
<p class="byline">${raw(MONOGRAM(40))}<span>Built by <a href="#maker">Thomas Sodon</a>, a software engineer in New Jersey. <a href="#maker" style="white-space:nowrap">Why it's free</a></span></p>
<ul class="facts" aria-label="Key facts"><li>Free, no ads</li><li>Open source (MIT)</li><li>No analytics or tracking cookies</li></ul>
</div><div class="hero-mock">${raw(MOCK)}</div></div></section>

<section class="band" id="how" aria-labelledby="how-title"><div class="wrap">
<div class="sec-head"><p class="eyebrow">How it works</p><h2 id="how-title">One link per event type. Every date checked before booking.</h2>
<p>Made for coaches, tutors, personal trainers, therapists and music teachers whose clients come every week or every other week.</p></div>
<div class="two">
<div class="panel"><h3 class="who">You</h3><ol class="steps">
<li><strong>Connect your Calendly account</strong><span>You sign in and approve access on Calendly's own page.</span></li>
<li><strong>Choose which event types allow a series</strong><span>And the most sessions a client can book in one go, up to 26.</span></li>
<li><strong>Share the link with your regular clients</strong><span>Standing makes one link per event type.</span></li></ol></div>
<div class="panel"><h3 class="who">Your client</h3><ol class="steps">
<li><strong>Picks the first session</strong><span>From your real Calendly availability.</span></li>
<li><strong>Chooses how often and how many</strong><span>Every week or every other week, up to your limit.</span></li>
<li><strong>Sees every date checked</strong><span>If a date is taken, Standing offers up to 3 other open times that same day, or "Skip this week".</span></li>
<li><strong>Enters their details once and books them all</strong></li></ol></div>
</div>
<div class="after">
<div><h3>Normal Calendly bookings</h3><p>Each session is a normal Calendly booking. It shows on your calendar like any other.</p></div>
<div><h3>Calendly's own emails</h3><p>Calendly sends its own invite email for each session, with links to reschedule or cancel it.</p></div>
<div><h3>A page for the series</h3><p>Your client gets a private series page to see or cancel the whole series.</p></div>
</div>
<div class="panel fit" id="limits"><h3>Before you connect: what works and what doesn't</h3>
<p>Check these first, so you don't connect Calendly for nothing.</p>
<div class="fit-grid">
<div><h4 class="yn ok">${raw(icon("ok"))}Works with</h4><ul><li>One-on-one Calendly event types that book instantly.</li><li>Locations: in person, phone, Zoom, Google Meet, Microsoft Teams, GoTo Meeting, or none.</li></ul></div>
<div><h4 class="yn warn">${raw(icon("no"))}Doesn't work with</h4><ul><li>Paid event types, because Calendly's booking API can't take payment.</li><li>Round robin or collective event types.</li></ul></div>
<div><h4 class="yn warn">${raw(icon("lim"))}Calendly's daily limit</h4><ul><li>Calendly limits how many bookings an app can make: 5 a day on Calendly's Free plan, 100 a day on paid plans below Enterprise.</li><li>Long series on the Free plan take several days to finish booking. Standing books the rest in the background.</li></ul></div>
</div>
<p class="also"><strong>One more:</strong> Standing doesn't apply an event type's buffer times or daily caps to sessions still waiting to be booked, so one of them can still clash. Calendly makes the final check, and only that session is marked "Not booked".</p>
</div></div></section>

<section class="band" id="access" aria-labelledby="access-title"><div class="wrap">
<div class="sec-head"><p class="eyebrow">Access &amp; data</p><h2 id="access-title">Exactly what Standing can do in your Calendly</h2>
<p>When you connect, Calendly shows a consent screen with three permissions. Here is each one, and what Standing actually uses it for.</p></div>
<div class="perm" role="table" aria-label="Each permission and how Standing uses it">
<div class="perm-row perm-head" role="row"><div role="columnheader">On Calendly's consent screen</div><div role="columnheader">What Standing does with it</div></div>
<div class="perm-row" role="row"><div class="scope" role="cell"><q>Retrieve event type details and available times</q></div>
<div role="cell"><ul><li>Lists your event types so you can pick which ones allow a series.</li><li>Reads your open times so clients only see slots you actually offer. It sees whether a time is open, not what the meeting is or who it's with.</li></ul></div></div>
<div class="perm-row" role="row"><div class="scope" role="cell"><q>View and manage scheduled events and invitees</q></div>
<div role="cell"><ul><li>Books the sessions your client picks.</li><li>Cancels sessions only when a client cancels their own series on Standing, after ticking a box to confirm. Only the upcoming sessions in that series are canceled.</li></ul></div></div>
<div class="perm-row" role="row"><div class="scope" role="cell"><q>Retrieve user information</q></div>
<div role="cell"><ul><li>Reads your name, email and time zone, so links show your name and series repeat in your time zone.</li></ul></div></div>
</div>
<ul class="nevers">
<li>${raw(icon("ok", 20))}<span><strong>Never sees your password.</strong> You sign in on Calendly's own page, and Calendly gives Standing an access token, not your password.</span></li>
<li>${raw(icon("ok", 20))}<span><strong>Never handles payment details.</strong> Paid event types aren't supported at all.</span></li>
<li>${raw(icon("ok", 20))}<span><strong>Doesn't change your event types or availability.</strong> It only reads them.</span></li>
<li>${raw(icon("ok", 20))}<span><strong>Doesn't touch your other bookings.</strong> It never lists your scheduled events, and only cancels sessions it booked.</span></li>
</ul>
<div class="store"><h3>What Standing stores, and for how long</h3>
<div class="three">
<div class="panel"><h4>About you</h4><p>Your Calendly name, email, time zone and user ID. The access tokens Calendly issues to Standing, stored <span class="lock">encrypted</span>. Your links: which event type each one is for, and its settings. Kept until you disconnect.</p></div>
<div class="panel"><h4>About your clients</h4><p>Name, email, time zone, their answers to your questions, their phone number if you call them, the number they give for text reminders if they give one, the session times, and a reference to each Calendly booking. Deleted 30 days after the last session in the series.</p></div>
<div class="panel"><h4>Nothing else</h4><p>No ads, no analytics, no tracking cookies, no selling or sharing of data. The only cookies are for owner sign-in.</p></div>
</div>
<div class="leave"><h3>Leaving is one button.</h3><p>Disconnect on your links page and Standing deletes your data, your links and your clients' series, and asks Calendly to revoke its access. ${raw(DISCONNECT_EFFECTS)} Deleting is covered by the automated tests; the request to Calendly hasn't yet been tried against the live API (<a href="#proof">what's been tested</a>). Details on the <a href="/privacy">privacy page</a>.</p></div>
</div></div></section>

<section class="band" id="proof" aria-labelledby="proof-title"><div class="wrap">
<div class="sec-head"><p class="eyebrow">Check for yourself</p><h2 id="proof-title">Don't just take this page's word for it</h2></div>
<div class="proof">
<div class="panel"><h3>Open source, MIT license</h3><p>Every line of the code is public on <a href="https://github.com/thomas-sodon/standing">GitHub</a>, including what it stores and every call it makes to Calendly.</p></div>
<div class="panel"><h3>Tested on every change</h3><p>Automated tests run on GitHub for every push to the main branch and every pull request.</p></div>
<div class="panel"><h3>Tested for real on December 18, 2026</h3><p>Against the real Calendly API on the Free plan: connecting, reading availability, then checking, booking and canceling a 3-session weekly series.</p></div>
</div>
<p class="untested">Not yet tried against the real Calendly: phone and in-person locations, text reminders, asking Calendly to revoke access when you disconnect, and what Calendly sends when the Free plan's 5-a-day limit is hit. The automated tests cover these against a stand-in that follows Calendly's documentation. Deleting your data on disconnect happens in Standing's own database, and the automated tests check it.</p>
</div></section>

<section class="band" id="maker" aria-labelledby="maker-title"><div class="wrap"><div class="maker">
${raw(MONOGRAM(72))}
<div><p class="eyebrow">Who made it</p><h2 id="maker-title">Built by Thomas Sodon</h2>
<p style="margin-top:16px">Thomas is a senior software engineer with more than 20 years of experience, based in New Jersey. He built Standing because Calendly can't book a recurring series, and he wanted to make something people actually use.</p>
<p>That's why it's free and open source, with no ads. Email goes straight to him. If anything works differently from what this page says, please write to <a href="mailto:contact@thomassodon.com">contact@thomassodon.com</a>.</p></div>
<div><dl>
<dt>Website</dt><dd><a href="https://thomassodon.com">thomassodon.com</a></dd>
<dt>Email</dt><dd><a href="mailto:contact@thomassodon.com">contact@thomassodon.com</a></dd>
<dt>Source</dt><dd><a href="https://github.com/thomas-sodon/standing">github.com/thomas-sodon/standing</a></dd>
<dt>License</dt><dd>MIT</dd></dl>
<div class="today"><h3>Where Standing is today</h3><p class="when">As of December 18, 2026</p>
<p>Brand new, with no users yet. It has passed one real end-to-end test with Calendly (<a href="#proof">details</a>). If something doesn't work for you, please email.</p></div>
</div></div></div></section>

<section class="band" id="faq" aria-labelledby="faq-title"><div class="wrap faq">
<div class="sec-head"><p class="eyebrow">Good to know</p><h2 id="faq-title">Questions</h2></div>
<details><summary>Can't Calendly do this already?</summary><div><p>Not as of December 2026. Calendly has no setting that lets a client book a repeating series. Calendly staff said as much on its community forum in October 2026. Its own workarounds, such as a link on the confirmation page to book another session, or Meeting Packages on paid plans, still book each session individually, not as a repeating series. If Calendly adds it, you won't need Standing.</p><p>Every option, with sources: <a href="/guide/weekly-sessions">the guide to weekly sessions</a>.</p></div></details>
<details><summary>How long can a series be?</summary><div><p>You set the most sessions per series, up to 26. Clients choose every week or every other week. On Calendly's Free plan, a long series takes several days to finish booking (see <a href="#limits">the daily limit</a>); the client's series page shows what's booked and what's waiting.</p></div></details>
<details open><summary>What if one of the dates is already taken?</summary><div><p>Every date is checked against your Calendly before anything is booked. For a date that isn't open, Standing offers up to 3 other open times that same day, or "Skip this week".</p></div></details>
<details><summary>What about time zones?</summary><div><p>Clients see times in their own time zone. Sessions repeat at the same clock time in your time zone, across daylight-saving changes.</p></div></details>
<details><summary>How do clients reschedule or cancel?</summary><div><p>Each session is a normal Calendly booking, so it can be rescheduled or canceled from Calendly's own emails. To cancel the whole series, the client uses their private series page on Standing.</p></div></details>
<details><summary>Will Calendly text my clients reminders?</summary><div><p>Maybe: texts haven't yet been tried against the real Calendly (<a href="#proof">what's been tested</a>). On the booking form, a client can give a phone number for text reminders, and Standing passes it to Calendly with every session in the series. Any texts come from Calendly, not Standing. Calendly's help pages say text reminders need a paid Calendly plan (they don't work during the free trial) and text notifications turned on for the event type. If Calendly refuses the number, Standing books the sessions without it and tells the client. Clients who leave the number blank get email only. Passing the number is covered by the automated tests.</p></div></details>
<details><summary>What happens if I disconnect?</summary><div><p>Standing deletes your data, your links and your clients' series, and asks Calendly to revoke its access. ${raw(DISCONNECT_EFFECTS)}</p></div></details>
<details><summary>Is it really free?</summary><div><p>Yes. Standing is free and open source under the MIT license, with no ads. You can read the code on <a href="https://github.com/thomas-sodon/standing">GitHub</a>.</p></div></details>
</div></section>

<section class="final" aria-labelledby="final-title"><div class="wrap">
<h2 id="final-title">Try it with one event type.</h2>
<p class="lead">Connect Calendly, make a link for one event type, and send it to one regular client.</p>
${cta(signedIn)}
</div></section>`;
}
