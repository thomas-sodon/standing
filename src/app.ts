// Request handling for every page and JSON endpoint.

import { authorizeUrl, Calendly, CalendlyError, exchangeCode, revokeToken, type EventType, type Fetch } from "./calendly";
import { CLIENT_SCRIPT } from "./client";
import { pkcePair, randomId, sha256, sign, unsign, decrypt } from "./crypto";
import {
  accessToken,
  countPending,
  countRecentSeries,
  deleteOwner,
  getLink,
  heldRanges,
  getOwner,
  getSeries,
  listLinks,
  seriesBookings,
  updateBooking,
  upsertOwner,
  type Env,
  type LinkRow,
  type OwnerRow,
} from "./db";
import { bookingTemplate, eligibility, enabledQuestions, locationChoices } from "./eventtypes";
import { escape, h, jsonForScript, page, raw, setBaseUrl, type Raw } from "./html";
import { GUIDE_CHECKED, GUIDE_CSS, GUIDE_DESCRIPTION, GUIDE_PATH, GUIDE_TITLE, guideBody } from "./guide";
import { DISCONNECT_EFFECTS, HOME_CSS, HOME_NAV, HOME_TITLE, homeBody } from "./home";
import { availabilityWindows, classify, markHeld, validateChoice, type Slot } from "./plan";
import { isValidTimeZone, iso, localDate, seriesStarts } from "./time";
import { bookPendingForOwner, NO_TEXTS } from "./booker";

export interface Deps {
  fetch: Fetch;
  now: () => number;
  waitUntil: (p: Promise<unknown>) => void;
}

const DAY = 24 * 3600 * 1000;
export const LIMITS = {
  maxSessionsCap: 26,
  seriesPerLinkPerDay: 30,
  pendingPerOwner: 300,
  slotDays: 14,
  horizonDays: 400,
};

const SESSION_COOKIE = "standing_session";
const OAUTH_COOKIE = "standing_oauth";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ Location: location });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 303, headers });
}

function cookie(env: Env, name: string, value: string, maxAge: number): string {
  const secure = env.BASE_URL.startsWith("https://") ? "; Secure" : "";
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return undefined;
}

/**
 * Forms must come from our own pages. Browsers send the Origin header on POSTs; some
 * send "null" under strict referrer policies, in which case Sec-Fetch-Site (which page
 * scripts can't set) says whether the request came from our own site.
 */
function sameOrigin(req: Request, env: Env): boolean {
  const origin = req.headers.get("Origin");
  if (origin === new URL(env.BASE_URL).origin) return true;
  return (origin === null || origin === "null") && req.headers.get("Sec-Fetch-Site") === "same-origin";
}

async function currentOwner(req: Request, env: Env, deps: Deps): Promise<OwnerRow | null> {
  const id = await unsign(env.SESSION_SECRET, readCookie(req, SESSION_COOKIE), deps.now());
  return id ? getOwner(env, id) : null;
}

function notFound(): Response {
  const res = page(
    "Not found - Standing",
    h`<h1>Not found</h1><p>This link doesn't exist or has been turned off.</p>
<p>If someone sent it to you, ask them for a new one.</p><p><a href="/">What is Standing?</a></p>`,
  );
  return new Response(res.body, { status: 404, headers: res.headers });
}

function errorPage(message: string, status = 400): Response {
  const res = page("Something went wrong - Standing", h`<h1>Something went wrong</h1><p>${message}</p><p><a href="/">Back to Standing</a></p>`);
  return new Response(res.body, { status, headers: res.headers });
}

/** For clients on a booking link: they came to book with someone, not to read about Standing. */
function bookingErrorPage(detail: string | null, status: number): Response {
  const res = page(
    "Booking page not working - Standing",
    h`<h1>This booking page isn't working right now</h1>
${detail ? h`<p>${detail}</p>` : h`<p>Please try again in a few minutes.</p>`}
<p>If it keeps happening, contact the person who sent you this link.</p>
<p class="small"><a href="/">What is Standing?</a></p>`,
  );
  return new Response(res.body, { status, headers: res.headers });
}

async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  if (!(req.headers.get("Content-Type") ?? "").startsWith("application/json")) return null;
  const text = await req.text();
  if (text.length > 20_000) return null;
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Public pages: listed in sitemap.xml and answered for HEAD. Add new public pages here. */
const PUBLIC_PAGES = ["/", "/privacy", GUIDE_PATH];
/** The sitemap's <lastmod> (YYYY-MM-DD), only for pages that keep a dated record of their changes. */
const LAST_MODIFIED: Record<string, string> = { [GUIDE_PATH]: GUIDE_CHECKED };

function baseOf(env: Env): string {
  return env.BASE_URL.replace(/\/+$/, "");
}

function sitemap(env: Env): Response {
  const base = baseOf(env);
  const urls = PUBLIC_PAGES.map((p) => {
    const lastmod = LAST_MODIFIED[p];
    return `<url><loc>${escape(base + p)}</loc>${lastmod ? `<lastmod>${escape(lastmod)}</lastmod>` : ""}</url>`;
  }).join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
}

function robots(env: Env): Response {
  // Sign-in and the links page aren't worth crawling; /connect would start a Calendly sign-in.
  const text = `User-agent: *\nDisallow: /connect\nDisallow: /oauth/\nDisallow: /dashboard\n\nSitemap: ${baseOf(env)}/sitemap.xml\n`;
  return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
}

export async function handle(req: Request, env: Env, deps: Deps): Promise<Response> {
  setBaseUrl(env.BASE_URL);
  // Link checkers and preview fetchers send HEAD. Answer it for the public pages only,
  // like GET without the body; other routes have side effects or need a session.
  if (req.method === "HEAD") {
    const p = new URL(req.url).pathname;
    if (!PUBLIC_PAGES.includes(p) && p !== "/sitemap.xml" && p !== "/robots.txt") {
      return new Response(null, { status: 405, headers: { Allow: "GET" } });
    }
    const res = await handle(new Request(req.url, { method: "GET", headers: req.headers }), env, deps);
    return new Response(null, { status: res.status, headers: res.headers });
  }
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;
  try {
    if (method === "GET" && path === "/") return home(req, env, deps);
    if (method === "GET" && path === "/privacy") return privacy();
    if (method === "GET" && path === GUIDE_PATH) return guide();
    if (method === "GET" && path === "/sitemap.xml") return sitemap(env);
    if (method === "GET" && path === "/robots.txt") return robots(env);
    if (method === "GET" && path === "/connect") return connect(env, deps);
    if (method === "GET" && path === "/oauth/callback") return callback(req, env, deps, url);
    if (method === "GET" && path === "/dashboard") return dashboard(req, env, deps, url);
    if (method === "POST" && path === "/dashboard/links") return createLink(req, env, deps);
    if (method === "POST" && path === "/dashboard/links/delete") return deleteLink(req, env, deps);
    if (method === "POST" && path === "/logout") return logout(req, env);
    if (method === "POST" && path === "/dashboard/disconnect") return disconnect(req, env, deps);

    const b = path.match(/^\/b\/([A-Za-z0-9_-]{10,40})(\/slots|\/check|\/book)?$/);
    if (b) {
      const link = await getLink(env, b[1]!);
      if (!link) return b[2] ? json({ error: "This booking link doesn't exist or has been turned off." }, 404) : notFound();
      if (method === "GET" && !b[2]) return bookingPage(env, deps, link);
      if (method === "GET" && b[2] === "/slots") return slots(env, deps, link, url);
      if (method === "POST" && b[2] === "/check") return check(req, env, deps, link);
      if (method === "POST" && b[2] === "/book") return book(req, env, deps, link);
    }
    const s = path.match(/^\/s\/([A-Za-z0-9_-]{10,40})(\/cancel)?$/);
    if (s) {
      if (method === "GET" && !s[2]) return seriesPage(env, deps, s[1]!, url.searchParams.get("k") ?? "", url.searchParams.has("ask"));
      if (method === "POST" && s[2]) return cancelSeries(req, env, deps, s[1]!);
    }
    return notFound();
  } catch (e) {
    console.error("request failed", path, e instanceof Error ? e.message : e);
    if (path.startsWith("/b/") && path !== `/b/${path.split("/")[2]}`) {
      return json({ error: e instanceof CalendlyError ? e.userMessage : "Something went wrong. Please try again." }, 502);
    }
    if (path.startsWith("/b/")) return bookingErrorPage(e instanceof CalendlyError ? e.userMessage : null, 502);
    return errorPage(e instanceof CalendlyError ? e.userMessage : "Please try again in a few minutes.", 502);
  }
}

// ---------- Public pages ----------

async function home(req: Request, env: Env, deps: Deps): Promise<Response> {
  const owner = await currentOwner(req, env, deps);
  return page(HOME_TITLE, homeBody(owner !== null), { css: HOME_CSS, nav: HOME_NAV, wide: true, canonical: "/" });
}

function privacy(): Response {
  return page(
    "Privacy - Standing",
    h`<h1>Privacy</h1>
<p class="muted small">Last updated December 20, 2026</p>
<p>Standing is run by Thomas Sodon (<a href="mailto:contact@thomassodon.com">contact@thomassodon.com</a>). It stores only what it needs to book sessions.
For what each Calendly permission is used for, see <a href="/#access">Access &amp; data</a> on the home page.</p>
<h2>Owners (people who connect Calendly)</h2>
<p>Your Calendly name, email, time zone and user ID. The access tokens Calendly issues to Standing, which are stored encrypted.
Your links: which event type each one is for, and its settings.</p>
<p>Disconnecting from your links page deletes all of it and your clients' series, and asks Calendly to revoke the tokens. ${DISCONNECT_EFFECTS}</p>
<h2>Clients (people who book a series)</h2>
<p>Your name, email, time zone, the answers you give to the owner's questions, your phone number if the owner calls you, the phone number for text reminders if you give one, the session times, and a reference to each Calendly booking.
They are sent to Calendly to make the bookings, and deleted from Standing 30 days after the last session in the series.
Standing uses the text-reminder number only to pass it to Calendly with each session, so Calendly can text you reminders if the owner has them turned on. Standing never texts you itself.</p>
<h2>What Standing doesn't do</h2>
<p>No ads, no analytics, no tracking cookies, no selling or sharing of data. The only cookies are for owner sign-in: one that keeps you signed in, and a short-lived one used while you connect Calendly.
Standing runs on Cloudflare: the app on Cloudflare Workers, and the data above in a Cloudflare D1 database. Bookings are made through Calendly. Their own privacy policies apply to them.</p>
<h2>Contact</h2>
<p>Questions or deletion requests: <a href="mailto:contact@thomassodon.com">contact@thomassodon.com</a>.</p>`,
    { canonical: "/privacy" },
  );
}

function guide(): Response {
  return page(GUIDE_TITLE, guideBody(), { css: GUIDE_CSS, description: GUIDE_DESCRIPTION, canonical: GUIDE_PATH });
}

// ---------- Owner sign-in ----------

async function connect(env: Env, deps: Deps): Promise<Response> {
  // A missing setting would send "client_id=undefined" to Calendly, which shows a
  // confusing error on Calendly's side. Say so here instead.
  if (!env.CALENDLY_CLIENT_ID || !env.CALENDLY_CLIENT_SECRET || !env.SESSION_SECRET || !env.TOKEN_KEY) {
    return errorPage("Standing isn't fully set up yet. Please try again in a few minutes.", 503);
  }
  const { verifier, challenge } = await pkcePair();
  const state = randomId(16);
  const value = await sign(env.SESSION_SECRET, `${state}.${verifier}`, 600, deps.now());
  return redirect(authorizeUrl(env.CALENDLY_CLIENT_ID, `${env.BASE_URL}/oauth/callback`, challenge, state), [
    cookie(env, OAUTH_COOKIE, value, 600),
  ]);
}

async function callback(req: Request, env: Env, deps: Deps, url: URL): Promise<Response> {
  if (url.searchParams.get("error")) return errorPage("Calendly didn't grant access, so nothing was connected.");
  const saved = await unsign(env.SESSION_SECRET, readCookie(req, OAUTH_COOKIE), deps.now());
  const [state, verifier] = saved?.split(".") ?? [];
  const code = url.searchParams.get("code");
  if (!state || !verifier || !code || url.searchParams.get("state") !== state) {
    return errorPage("The sign-in link expired or didn't match. Please try connecting again.");
  }
  const token = await exchangeCode(
    deps.fetch,
    env.CALENDLY_CLIENT_ID,
    env.CALENDLY_CLIENT_SECRET,
    code,
    verifier,
    `${env.BASE_URL}/oauth/callback`,
  );
  const user = await new Calendly(token.access_token, deps.fetch).me();
  const ownerId = await upsertOwner(env, randomId(12), user, token, deps.now());
  const session = await sign(env.SESSION_SECRET, ownerId, 30 * 24 * 3600, deps.now());
  return redirect("/dashboard", [
    cookie(env, SESSION_COOKIE, session, 30 * 24 * 3600),
    cookie(env, OAUTH_COOKIE, "", 0),
  ]);
}

async function logout(req: Request, env: Env): Promise<Response> {
  if (!sameOrigin(req, env)) return errorPage("That request didn't come from Standing.", 403);
  return redirect("/", [cookie(env, SESSION_COOKIE, "", 0)]);
}

async function disconnect(req: Request, env: Env, deps: Deps): Promise<Response> {
  if (!sameOrigin(req, env)) return errorPage("That request didn't come from Standing.", 403);
  const owner = await currentOwner(req, env, deps);
  if (owner) {
    try {
      const refresh = await decrypt(env.TOKEN_KEY, owner.refresh_enc);
      await revokeToken(deps.fetch, env.CALENDLY_CLIENT_ID, env.CALENDLY_CLIENT_SECRET, refresh);
    } catch (e) {
      console.error("revoke failed", e instanceof Error ? e.message : e);
    }
    await deleteOwner(env, owner.id);
  }
  return redirect("/", [cookie(env, SESSION_COOKIE, "", 0)]);
}

// ---------- Owner dashboard ----------

async function ownerClient(env: Env, owner: OwnerRow, deps: Deps): Promise<Calendly> {
  return new Calendly(await accessToken(env, owner, deps.fetch, deps.now()), deps.fetch);
}

async function dashboard(req: Request, env: Env, deps: Deps, url: URL): Promise<Response> {
  const owner = await currentOwner(req, env, deps);
  if (!owner) return redirect("/connect");
  let eventTypes: EventType[];
  try {
    eventTypes = await (await ownerClient(env, owner, deps)).eventTypes(owner.calendly_user_uri);
  } catch (e) {
    if (e instanceof CalendlyError && e.status === 401) return redirect("/connect");
    throw e;
  }
  const links = await listLinks(env, owner.id);
  const linked = new Map(links.map((l) => [l.event_type_uri, l]));
  const notice = url.searchParams.get("made") ? h`<p class="ok">Link created. Copy it below and send it to your regular clients.</p>` : "";
  const usable = eventTypes.filter((et) => !eligibility(et) && !linked.has(et.uri));
  const blocked = eventTypes.filter((et) => eligibility(et) && et.active);
  return page(
    "Your links - Standing",
    h`<div class="row" style="justify-content:space-between"><h1>Your series links</h1>
<form method="post" action="/logout"><button class="secondary">Sign out</button></form></div>
<p class="muted">Signed in with Calendly as ${owner.name} (${owner.email}). Sessions repeat at the same clock time in ${owner.timezone}.</p>
${notice}
${links.length === 0 ? h`<p>No links yet. Make one below.</p>` : ""}
${links.map(
  (l) => h`<div class="card"><strong>${l.event_type_name}</strong>
<p class="small">Up to ${l.max_sessions} sessions${l.allow_biweekly ? ", weekly or every other week" : ", weekly"}.</p>
<p><code>${env.BASE_URL}/b/${l.id}</code></p>
<form method="post" action="/dashboard/links/delete"><input type="hidden" name="id" value="${l.id}">
<button class="danger">Turn off this link</button></form></div>`,
)}
<h2>Make a link</h2>
${usable.length === 0
  ? h`<p class="muted">No other event types can take a series right now.</p>`
  : h`<form class="card" method="post" action="/dashboard/links">
<label for="et">Event type</label><select id="et" name="event_type">${usable.map(
      (et) => h`<option value="${et.uri}">${et.name ?? "Untitled"} (${et.duration} min)</option>`,
    )}</select>
<label for="max">Most sessions a client can book at once</label>
<select id="max" name="max_sessions">${[4, 6, 8, 10, 12, 16, 20, 26].map(
      (n) => h`<option value="${n}" ${n === 12 ? raw("selected") : ""}>${n}</option>`,
    )}</select>
<label><input type="checkbox" name="allow_biweekly" value="1" checked> Allow every other week too</label>
<p><button>Create link</button></p></form>`}
${blocked.length
  ? h`<h2>Event types that can't take a series</h2><ul class="small">${blocked.map(
      (et) => h`<li><strong>${et.name ?? "Untitled"}</strong>: ${eligibility(et)}</li>`,
    )}</ul>`
  : ""}
<h2>Disconnect</h2>
<p class="small muted">Deletes your data, your links and your clients' series from Standing, and asks Calendly to revoke access. ${DISCONNECT_EFFECTS}</p>
<form method="post" action="/dashboard/disconnect"><button class="danger">Disconnect Calendly and delete my data</button></form>`,
  );
}

async function formData(req: Request): Promise<URLSearchParams> {
  const text = await req.text();
  return new URLSearchParams(text.slice(0, 10_000));
}

async function createLink(req: Request, env: Env, deps: Deps): Promise<Response> {
  if (!sameOrigin(req, env)) return errorPage("That request didn't come from Standing.", 403);
  const owner = await currentOwner(req, env, deps);
  if (!owner) return redirect("/connect");
  const form = await formData(req);
  const uri = form.get("event_type") ?? "";
  const max = Math.min(LIMITS.maxSessionsCap, Math.max(2, Number(form.get("max_sessions")) || 12));
  const et = await (await ownerClient(env, owner, deps)).eventType(uri);
  if (et.profile?.owner && et.profile.owner !== owner.calendly_user_uri) {
    return errorPage("That event type belongs to someone else.", 403);
  }
  const problem = eligibility(et);
  if (problem) return errorPage(problem);
  await env.DB.prepare(
    "INSERT INTO links (id, owner_id, event_type_uri, event_type_name, max_sessions, allow_biweekly, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)",
  )
    .bind(randomId(12), owner.id, et.uri, et.name ?? "Untitled", max, form.get("allow_biweekly") ? 1 : 0, deps.now())
    .run();
  return redirect("/dashboard?made=1");
}

async function deleteLink(req: Request, env: Env, deps: Deps): Promise<Response> {
  if (!sameOrigin(req, env)) return errorPage("That request didn't come from Standing.", 403);
  const owner = await currentOwner(req, env, deps);
  if (!owner) return redirect("/connect");
  const form = await formData(req);
  await env.DB.prepare("UPDATE links SET active = 0 WHERE id = ? AND owner_id = ?").bind(form.get("id") ?? "", owner.id).run();
  return redirect("/dashboard");
}

// ---------- Client booking ----------

interface LinkContext {
  owner: OwnerRow;
  client: Calendly;
  eventType: EventType;
}

async function linkContext(
  env: Env,
  deps: Deps,
  link: LinkRow,
  opts: { freshTimezone?: boolean } = {},
): Promise<LinkContext | { error: string }> {
  const owner = await getOwner(env, link.owner_id);
  if (!owner) return { error: "This booking link doesn't exist or has been turned off." };
  let client: Calendly;
  try {
    client = await ownerClient(env, owner, deps);
  } catch (e) {
    if (e instanceof CalendlyError && e.status === 401) {
      return { error: "The person who shared this link needs to reconnect Calendly." };
    }
    throw e;
  }
  const eventType = await client.eventType(link.event_type_uri);
  const problem = eligibility(eventType);
  if (problem) return { error: `This booking link can't take bookings right now. ${problem}` };
  if (opts.freshTimezone) {
    // Series repeat in the owner's zone, so use the one Calendly has now.
    const me = await client.me();
    if (me.timezone && me.timezone !== owner.timezone && isValidTimeZone(me.timezone)) {
      await env.DB.prepare("UPDATE owners SET timezone = ?, updated_at = ? WHERE id = ?").bind(me.timezone, deps.now(), owner.id).run();
      owner.timezone = me.timezone;
    }
  }
  return { owner, client, eventType };
}

async function bookingPage(env: Env, deps: Deps, link: LinkRow): Promise<Response> {
  const ctx = await linkContext(env, deps, link);
  if ("error" in ctx) return bookingErrorPage(ctx.error, 409);
  const et = ctx.eventType;
  const cfg = {
    linkId: link.id,
    ownerName: ctx.owner.name,
    ownerTimezone: ctx.owner.timezone,
    maxSessions: link.max_sessions,
    allowBiweekly: link.allow_biweekly === 1,
    locations: locationChoices(et),
    questions: enabledQuestions(et).map((q) => ({
      position: q.position,
      name: q.name,
      type: q.type,
      required: q.required,
      answer_choices: q.answer_choices,
      include_other: q.include_other,
    })),
  };
  return page(
    `${et.name ?? "Sessions"} with ${ctx.owner.name} - Standing`,
    h`<script type="application/json" id="cfg">${jsonForScript(cfg)}</script>
<p class="muted small">Book a series</p>
<h1>${et.name ?? "Sessions"} with ${ctx.owner.name}</h1>
<p class="muted small">${ctx.owner.name} uses <a href="/" target="_blank" rel="noopener">Standing<span class="sr"> (opens in a new tab)</span></a>, a free, independent tool, to let clients book a series of sessions in Calendly. Each session is a normal Calendly booking.</p>
<p class="muted">${et.duration} minutes each. <span id="tz-note"></span></p>

<section class="card" id="step-first"><h2>1. Pick the first session</h2>
<div id="slots"><p class="muted">Loading open times...</p></div>
<p class="bad" id="slots-error" role="alert"></p>
<p><button type="button" class="secondary" id="more">Show later dates</button></p></section>

<section class="card" id="step-repeat" hidden><h2>2. How often, and how many?</h2>
<p>Starting <strong id="first-label"></strong></p>
<div class="row"><input type="radio" name="interval" id="interval-1" value="1" checked><label for="interval-1" style="margin:0;font-weight:400">Every week</label></div>
<div class="row" id="interval-2-row"><input type="radio" name="interval" id="interval-2" value="2"><label for="interval-2" style="margin:0;font-weight:400">Every other week</label></div>
<label for="count">Number of sessions</label><select id="count"></select>
<p><button type="button" id="check">Check these dates</button></p>
<p class="bad" id="check-error" role="alert"></p></section>

<section class="card" id="step-dates" hidden><h2>3. Your dates</h2>
<p id="plan-summary"></p>
<table><thead><tr><th>#</th><th>When</th><th>Status</th></tr></thead><tbody id="plan"></tbody></table></section>

<section class="card" id="step-details" hidden><h2>4. Your details</h2>
<label for="name">Name</label><input id="name" autocomplete="name">
<label for="email">Email</label><input id="email" type="email" autocomplete="email">
<label for="sms">Phone for text reminders (optional)</label><input id="sms" type="tel" autocomplete="tel" inputmode="tel" aria-describedby="sms-help">
<p class="small muted" id="sms-help">Calendly texts reminders to this number only if ${ctx.owner.name} has text reminders turned on. Leave blank for email only.
Include the country code, like +1 for the US. Giving a number means you agree to these texts; reply STOP to any of them to stop. Your carrier's message rates may apply.</p>
<div id="locations"></div>
<div id="loc-input-row" hidden><label for="loc-input" id="loc-input-label"></label><input id="loc-input" type="tel" autocomplete="tel"></div>
<div id="questions"></div>
<p class="small muted">Calendly will email an invite for each session, with links to reschedule or cancel it.
Standing keeps your details only until 30 days after the last session. <a href="/privacy">Privacy</a></p>
<p><button type="button" id="book" disabled>Book sessions</button></p>
<p class="bad" id="book-error" role="alert"></p></section>`,
    { script: raw(CLIENT_SCRIPT) },
  );
}

/** Calendly's availability, with times other clients have queued marked as taken. */
async function fetchSlots(
  env: Env,
  ctx: LinkContext,
  windows: Array<[number, number]>,
  withReasons: boolean,
): Promise<Slot[]> {
  const out: Slot[] = [];
  for (const [from, to] of windows) {
    const found = await ctx.client.availableTimes(ctx.eventType.uri, from, to, withReasons);
    const durationMs = (ctx.eventType.duration || 1) * 60_000;
    const held = await heldRanges(env, ctx.owner.id, from, to + durationMs);
    out.push(...markHeld(found, held, durationMs));
  }
  return out;
}

async function slots(env: Env, deps: Deps, link: LinkRow, url: URL): Promise<Response> {
  const ctx = await linkContext(env, deps, link);
  if ("error" in ctx) return json({ error: ctx.error }, 409);
  const now = deps.now();
  const requested = Date.parse(url.searchParams.get("from") ?? "");
  const from = Number.isFinite(requested) ? Math.max(requested, now + 60_000) : now + 60_000;
  if (from > now + LIMITS.horizonDays * DAY) return json({ slots: [], nextFrom: null });
  const to = from + LIMITS.slotDays * DAY;
  const found = (await fetchSlots(env, ctx, [[from, to]], false)).filter((s) => s.available);
  return json({ slots: found.map((s) => new Date(s.startMs).toISOString()), nextFrom: new Date(to).toISOString() });
}

function parseSeriesRequest(body: Record<string, unknown>, link: LinkRow): { first: number; interval: number; count: number } | string {
  const first = Date.parse(String(body.first ?? ""));
  const interval = Number(body.interval);
  const count = Number(body.count);
  if (!Number.isFinite(first)) return "Pick the first session.";
  if (interval !== 1 && !(interval === 2 && link.allow_biweekly === 1)) return "Choose how often.";
  if (!Number.isInteger(count) || count < 2 || count > link.max_sessions) return `Choose between 2 and ${link.max_sessions} sessions.`;
  return { first, interval, count };
}

async function check(req: Request, env: Env, deps: Deps, link: LinkRow): Promise<Response> {
  const body = await readJson(req);
  if (!body) return json({ error: "Bad request." }, 400);
  const parsed = parseSeriesRequest(body, link);
  if (typeof parsed === "string") return json({ error: parsed }, 400);
  const ctx = await linkContext(env, deps, link, { freshTimezone: true });
  if ("error" in ctx) return json({ error: ctx.error }, 409);
  const now = deps.now();
  if (parsed.first <= now) return json({ error: "That time has passed. Pick another first session." }, 400);
  const starts = seriesStarts(parsed.first, ctx.owner.timezone, parsed.interval, parsed.count);
  const found = await fetchSlots(env, ctx, availabilityWindows(starts, now), true);
  const occurrences = classify(starts, found, ctx.owner.timezone, now);
  return json({
    occurrences: occurrences.map((o) => ({
      start: new Date(o.startMs).toISOString(),
      status: o.status,
      reasons: o.reasons,
      alternatives: o.alternatives.map((a) => new Date(a).toISOString()),
    })),
  });
}

async function book(req: Request, env: Env, deps: Deps, link: LinkRow): Promise<Response> {
  const body = await readJson(req);
  if (!body) return json({ error: "Bad request." }, 400);
  const now = deps.now();
  const series = parseSeriesRequest(body, link);
  if (typeof series === "string") return json({ error: series }, 400);
  const rawStarts = Array.isArray(body.starts) ? body.starts : [];
  if (rawStarts.length === 0) return json({ error: "Choose at least one session." }, 400);
  if (rawStarts.length > series.count) return json({ error: `At most ${series.count} sessions.` }, 400);
  const starts = rawStarts.map((s) => Date.parse(String(s)));
  if (starts.some((s) => !Number.isFinite(s))) return json({ error: "Bad session time." }, 400);
  const timezone = String(body.timezone ?? "");
  if (!isValidTimeZone(timezone)) return json({ error: "Your browser's time zone wasn't recognized." }, 400);

  if ((await countRecentSeries(env, link.id, now - DAY)) >= LIMITS.seriesPerLinkPerDay) {
    return json({ error: "This link has taken a lot of bookings today. Please try again tomorrow." }, 429);
  }
  if ((await countPending(env, link.owner_id)) + starts.length > LIMITS.pendingPerOwner) {
    return json({ error: "Too many bookings are waiting for this owner. Please try again later." }, 429);
  }

  const ctx = await linkContext(env, deps, link, { freshTimezone: true });
  if ("error" in ctx) return json({ error: ctx.error }, 409);

  // Each session must fall on its own date of the series the client checked: one per
  // week (or other week), at the planned time or another time that same day.
  const planned = seriesStarts(series.first, ctx.owner.timezone, series.interval, series.count).map((t) =>
    localDate(t, ctx.owner.timezone),
  );
  const usedDates = new Set<string>();
  for (const t of starts) {
    const d = localDate(t, ctx.owner.timezone);
    if (!planned.includes(d) || usedDates.has(d)) {
      return json({ error: "The sessions don't match the dates checked. Check the dates again." }, 400);
    }
    usedDates.add(d);
  }

  const built = bookingTemplate(ctx.eventType, {
    name: String(body.name ?? ""),
    email: String(body.email ?? ""),
    timezone,
    locationIndex: typeof body.locationIndex === "number" ? body.locationIndex : null,
    locationInput: typeof body.locationInput === "string" ? body.locationInput : null,
    textReminderNumber: typeof body.textReminderNumber === "string" ? body.textReminderNumber : null,
    answers:
      body.answers && typeof body.answers === "object" && !Array.isArray(body.answers)
        ? Object.fromEntries(Object.entries(body.answers as Record<string, unknown>).map(([k, v]) => [k, String(v ?? "")]))
        : {},
  });
  if ("error" in built) return json({ error: built.error }, 400);

  // Re-check every chosen time against Calendly right before queueing it.
  const found = await fetchSlots(env, ctx, availabilityWindows(starts, now), false);
  const problem = validateChoice(starts, found, now);
  if (problem) return json({ error: problem }, 409);

  const seriesId = randomId(12);
  const manageKey = randomId(18);
  const sorted = [...starts].sort((a, b) => a - b);
  const isoStarts = sorted.map(iso);
  const durationMs = (ctx.eventType.duration || 1) * 60_000;
  const isoEnds = sorted.map((t) => iso(t + durationMs));
  // One transaction: the series row is only written if the limits still hold and no
  // other client has queued any of these exact times since the check above; the
  // sessions are only written if the series row was.
  const statements = [
    env.DB.prepare(
      `INSERT INTO series (id, link_id, owner_id, manage_hash, invitee_name, invitee_email, invitee_timezone, request_json, created_at, purge_after)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM series WHERE link_id = ? AND created_at > ?) < ?
         AND (SELECT COUNT(*) FROM bookings WHERE owner_id = ? AND status = 'pending') + ? <= ?
         AND NOT EXISTS (SELECT 1 FROM bookings WHERE owner_id = ? AND status IN ('pending', 'booking')
                         AND (${isoStarts.map(() => "(start_time < ? AND end_time > ?)").join(" OR ")}))`,
    ).bind(
      seriesId,
      link.id,
      link.owner_id,
      await sha256(manageKey),
      built.template.invitee.name,
      built.template.invitee.email,
      timezone,
      JSON.stringify(built.template),
      now,
      sorted[sorted.length - 1]! + 30 * DAY,
      link.id,
      now - DAY,
      LIMITS.seriesPerLinkPerDay,
      link.owner_id,
      sorted.length,
      LIMITS.pendingPerOwner,
      link.owner_id,
      ...isoStarts.flatMap((s, i) => [isoEnds[i]!, s]),
    ),
    ...isoStarts.map((t, i) =>
      env.DB.prepare(
        `INSERT INTO bookings (id, series_id, owner_id, start_time, end_time, status, attempts, updated_at)
         SELECT ?, ?, ?, ?, ?, 'pending', 0, ? WHERE EXISTS (SELECT 1 FROM series WHERE id = ?)`,
      ).bind(randomId(12), seriesId, link.owner_id, t, isoEnds[i]!, now, seriesId),
    ),
  ];
  await env.DB.batch(statements);
  if (!(await getSeries(env, seriesId))) {
    return json({ error: "Someone else just booked one of these times, or this link is busy. Check the dates again." }, 409);
  }
  deps.waitUntil(
    bookPendingForOwner(env, link.owner_id, deps.fetch, now).catch((e) =>
      console.error("immediate booking failed", e instanceof Error ? e.message : e),
    ),
  );
  return json({ manageUrl: `/s/${seriesId}?k=${manageKey}` });
}

// ---------- Client series page ----------

async function seriesAuth(env: Env, id: string, key: string) {
  const series = await getSeries(env, id);
  if (!series || !key || (await sha256(key)) !== series.manage_hash) return null;
  return series;
}

async function seriesPage(env: Env, deps: Deps, id: string, key: string, ask = false): Promise<Response> {
  const series = await seriesAuth(env, id, key);
  if (!series) return notFound();
  const bookings = await seriesBookings(env, id);
  const fmt = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: series.invitee_timezone,
    timeZoneName: "short",
  });
  const waiting = bookings.some((b) => b.status === "pending" || b.status === "booking");
  const now = deps.now();
  const cancellable = bookings.some(
    (b) => (b.status === "booked" || b.status === "pending") && Date.parse(b.start_time) > now,
  );
  const label: Record<string, Raw> = {
    pending: h`<span class="warn">Waiting to book</span>`,
    booking: h`<span class="warn">Booking now</span>`,
    booked: h`<span class="ok">Booked</span>`,
    failed: h`<span class="bad">Not booked</span>`,
    canceled: h`<span class="muted">Canceled</span>`,
  };
  const res = page(
    "Your series - Standing",
    h`<h1>Your series</h1>
<p>For ${series.invitee_name}. Calendly emails an invite for each session as it's booked.
<strong>Bookmark this page</strong>: it's the only way to see or cancel the whole series here.</p>
${bookings.some((b) => b.error === NO_TEXTS)
  ? h`<p class="warn">Calendly didn't accept the phone number for text reminders, so the sessions were booked without them. Calendly still emails an invite for each session.</p>`
  : ""}
${waiting ? h`<p class="warn">Some sessions are still being booked. Calendly limits how fast apps can book, so this can take a few minutes, or a few days on Calendly's Free plan. This page refreshes by itself.</p>` : ""}
<table><thead><tr><th>When</th><th>Status</th></tr></thead><tbody>
${bookings.map(
  (b) => h`<tr><td>${fmt.format(new Date(b.start_time))}</td><td>${label[b.status] ?? b.status}${b.error && b.status === "failed" ? h`<div class="small muted">${b.error}</div>` : ""}</td></tr>`,
)}
</tbody></table>
${cancellable
  ? h`<h2>Cancel</h2><p class="small muted">To move or cancel one session, use the links in its Calendly email.</p>
${ask ? h`<p class="warn">Tick the box first to confirm.</p>` : ""}
<form method="post" action="/s/${series.id}/cancel"><input type="hidden" name="k" value="${key}">
<p><label><input type="checkbox" name="confirm" value="yes" required> Yes, cancel every upcoming session in this series. This can't be undone.</label></p>
<button class="danger">Cancel all upcoming sessions in this series</button></form>`
  : ""}`,
  );
  const headers = new Headers(res.headers);
  if (waiting) headers.set("Refresh", "15");
  headers.set("Cache-Control", "no-store, no-transform");
  return new Response(res.body, { status: res.status, headers });
}


async function cancelSeries(req: Request, env: Env, deps: Deps, id: string): Promise<Response> {
  if (!sameOrigin(req, env)) return errorPage("That request didn't come from Standing.", 403);
  const form = await formData(req);
  const key = form.get("k") ?? "";
  const series = await seriesAuth(env, id, key);
  if (!series) return notFound();
  // One click shouldn't cancel a whole series: the form asks for a ticked box.
  if (form.get("confirm") !== "yes") return redirect(`/s/${id}?k=${encodeURIComponent(key)}&ask=1`);
  const owner = await getOwner(env, series.owner_id);
  const now = deps.now();
  // In one transaction: mark the series (the booking job then skips it, and cancels any
  // session it was booking at this moment as soon as Calendly confirms it) and stop every
  // session that's still waiting.
  await env.DB.batch([
    env.DB.prepare("UPDATE series SET canceled_at = ? WHERE id = ? AND canceled_at IS NULL").bind(now, id),
    env.DB.prepare("UPDATE bookings SET status = 'canceled', updated_at = ? WHERE series_id = ? AND status = 'pending'").bind(now, id),
  ]);
  const bookings = (await seriesBookings(env, id)).filter((b) => Date.parse(b.start_time) > now);
  const booked = bookings.filter((b) => b.status === "booked" && b.event_uri);
  if (owner && booked.length) {
    const client = await ownerClient(env, owner, deps);
    for (const b of booked) {
      try {
        await client.cancelEvent(b.event_uri!, "Canceled by the client through Standing");
        await updateBooking(env, b.id, { status: "canceled", error: null }, now);
      } catch (e) {
        await updateBooking(env, b.id, { error: "Couldn't cancel this one; use the link in its Calendly email." }, now);
      }
    }
  }
  return redirect(`/s/${id}?k=${encodeURIComponent(key)}`);
}
