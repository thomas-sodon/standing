import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handle, LIMITS, type Deps } from "../src/app";
import { bookPendingForOwner, releaseStuck, runAll } from "../src/booker";
import { purgeOld, type Env } from "../src/db";
import type { EventType } from "../src/calendly";
import { bookingTemplate, type ClientDetails } from "../src/eventtypes";
import { eventType, FakeCalendly, testDb, testEnv } from "./support";
import type { DatabaseSync } from "node:sqlite";

const BASE = "https://standing.example";
const DAY = 86400000;
const WEEK = 7 * DAY;
// Monday 2027-01-04, 7 am in New York.
const START = Date.parse("2027-01-04T12:00:00Z");
// Tuesdays at 6 pm EST.
const TUE = Date.parse("2027-01-05T23:00:00Z");

let env: Env;
let raw: DatabaseSync;
let cal: FakeCalendly;
let now: number;
let pending: Promise<unknown>[];
let jar: Map<string, string>;
let deps: Deps;

function call(path: string, init: RequestInit & { json?: unknown } = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  if (cookie) headers.set("Cookie", cookie);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(init.json);
  }
  const method = init.method ?? (body ? "POST" : "GET");
  if (method === "POST" && !headers.has("Origin")) headers.set("Origin", BASE);
  return handle(new Request(BASE + path, { method, headers, body }), env, deps).then((res) => {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const [k, ...v] = pair!.split("=");
      if (/Max-Age=0/.test(c)) jar.delete(k!);
      else jar.set(k!, v.join("="));
    }
    return res;
  });
}

function form(fields: Record<string, string>): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  };
}

async function settle(): Promise<void> {
  while (pending.length) await pending.shift();
}

async function signIn(): Promise<void> {
  const start = await call("/connect");
  expect(start.status).toBe(303);
  const authorize = new URL(start.headers.get("Location")!);
  expect(authorize.origin + authorize.pathname).toBe("https://auth.calendly.com/oauth/authorize");
  expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
  expect(authorize.searchParams.get("redirect_uri")).toBe(`${BASE}/oauth/callback`);
  const state = authorize.searchParams.get("state")!;
  const done = await call(`/oauth/callback?code=good-code&state=${state}`);
  expect(done.status).toBe(303);
  expect(done.headers.get("Location")).toBe("/dashboard");
}

async function makeLink(fields: Record<string, string> = {}): Promise<string> {
  const res = await call(
    "/dashboard/links",
    form({ event_type: cal.eventTypes[0]!.uri, max_sessions: "12", allow_biweekly: "1", ...fields }),
  );
  expect(res.status).toBe(303);
  const row = raw.prepare("SELECT id FROM links ORDER BY created_at DESC LIMIT 1").get() as { id: string };
  return row.id;
}

beforeEach(() => {
  const db = testDb();
  raw = db.raw;
  env = testEnv(db.d1);
  cal = new FakeCalendly();
  now = START;
  pending = [];
  jar = new Map();
  deps = { fetch: cal.fetch as typeof fetch, now: () => now, waitUntil: (p) => pending.push(p) };
  for (let i = 0; i < 12; i++) cal.open.add(TUE + i * WEEK);
});

describe("owner sign-in and links", () => {
  it("connects with PKCE, stores only encrypted tokens, and lists event types", async () => {
    await signIn();
    const tokenCall = cal.tokenRequests[0]!;
    expect(tokenCall.grant_type).toBe("authorization_code");
    expect(tokenCall.code_verifier!.length).toBeGreaterThanOrEqual(43);
    const owner = raw.prepare("SELECT * FROM owners").get() as Record<string, string>;
    expect(owner.access_enc).not.toContain("access-");
    expect(owner.refresh_enc).not.toContain("refresh-");
    const page = await (await call("/dashboard")).text();
    expect(page).toContain("Session ET1");
    expect(page).toContain("Coach Casey");
  });

  it("refuses to start sign-in when a setting is missing, instead of sending it to Calendly", async () => {
    env = { ...env, CALENDLY_CLIENT_ID: "" };
    const res = await call("/connect");
    expect(res.status).toBe(503);
    expect(res.headers.get("Location")).toBeNull();
  });

  it("rejects a callback with the wrong state or no sign-in cookie", async () => {
    await call("/connect");
    expect((await call("/oauth/callback?code=good-code&state=wrong")).status).toBe(400);
    jar.clear();
    expect((await call("/oauth/callback?code=good-code&state=x")).status).toBe(400);
    expect(cal.tokenRequests).toHaveLength(0);
  });

  it("sends signed-out visitors to connect, and refuses cross-site form posts", async () => {
    expect((await call("/dashboard")).headers.get("Location")).toBe("/connect");
    await signIn();
    const res = await call("/dashboard/links", { ...form({ event_type: cal.eventTypes[0]!.uri }), headers: { Origin: "https://evil.example", "Content-Type": "application/x-www-form-urlencoded" } });
    expect(res.status).toBe(403);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM links").get()).toEqual({ n: 0 });
  });

  it("won't make a link for a paid event type", async () => {
    cal.eventTypes = [eventType("PAID", { is_paid: true })];
    await signIn();
    const res = await call("/dashboard/links", form({ event_type: cal.eventTypes[0]!.uri }));
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/payment/);
  });

  it("refreshes an expired access token and keeps the rotated refresh token", async () => {
    await signIn();
    now += 3 * 3600 * 1000;
    expect((await call("/dashboard")).status).toBe(200);
    expect(cal.tokenRequests.at(-1)!.grant_type).toBe("refresh_token");
    now += 3 * 3600 * 1000;
    expect((await call("/dashboard")).status).toBe(200);
    expect(cal.tokenRequests.filter((t) => t.grant_type === "refresh_token")).toHaveLength(2);
  });

  it("disconnect revokes the token and deletes the owner's data", async () => {
    await signIn();
    await makeLink();
    const res = await call("/dashboard/disconnect", form({}));
    expect(res.status).toBe(303);
    expect(cal.revoked).toHaveLength(1);
    for (const t of ["owners", "links", "series", "bookings"]) {
      expect(raw.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get()).toEqual({ n: 0 });
    }
  });
});

describe("client booking", () => {
  let link: string;
  beforeEach(async () => {
    await signIn();
    link = await makeLink();
    jar.clear(); // the client is someone else
  });

  it("serves the page with escaped config", async () => {
    cal.eventTypes[0]!.name = "</script><img src=x onerror=alert(1)>";
    const html = await (await call(`/b/${link}`)).text();
    expect(html).not.toContain("<img src=x");
    expect(html).toContain('id="cfg"');
  });

  it("lists open first sessions for two weeks", async () => {
    const j = (await (await call(`/b/${link}/slots`)).json()) as { slots: string[]; nextFrom: string };
    expect(j.slots.map(Date.parse)).toEqual([TUE, TUE + WEEK]);
    const later = (await (await call(`/b/${link}/slots?from=${encodeURIComponent(j.nextFrom)}`)).json()) as { slots: string[] };
    expect(later.slots.map(Date.parse)).toEqual([TUE + 2 * WEEK, TUE + 3 * WEEK]);
  });

  it("checks a series, flags a busy week with same-day alternatives, books it, and shows it", async () => {
    cal.open.delete(TUE + 2 * WEEK);
    cal.busy.set(TUE + 2 * WEEK, ["CALENDAR"]);
    cal.open.add(TUE + 2 * WEEK + 3600_000);
    const check = (await (await call(`/b/${link}/check`, { json: { first: new Date(TUE).toISOString(), interval: 1, count: 4 } })).json()) as {
      occurrences: Array<{ start: string; status: string; reasons: string[]; alternatives: string[] }>;
    };
    expect(check.occurrences.map((o) => o.status)).toEqual(["available", "available", "conflict", "available"]);
    expect(check.occurrences[2]!.reasons).toEqual(["already busy on the calendar"]);
    const alt = check.occurrences[2]!.alternatives[0]!;
    expect(Date.parse(alt)).toBe(TUE + 2 * WEEK + 3600_000);

    const starts = [check.occurrences[0]!.start, check.occurrences[1]!.start, alt, check.occurrences[3]!.start];
    const res = await call(`/b/${link}/book`, {
      json: {
        name: "Ana Client",
        email: "ana@example.com",
        timezone: "America/Chicago",
        locationIndex: null,
        locationInput: null,
        answers: {},
        first: new Date(TUE).toISOString(),
        interval: 1,
        count: 4,
        starts,
      },
    });
    expect(res.status).toBe(200);
    const { manageUrl } = (await res.json()) as { manageUrl: string };
    await settle();
    expect(cal.invitees).toHaveLength(4);
    expect(cal.invitees[0]!.body).toMatchObject({
      event_type: cal.eventTypes[0]!.uri,
      start_time: "2027-01-05T23:00:00Z",
      invitee: { name: "Ana Client", email: "ana@example.com", timezone: "America/Chicago" },
      location: { kind: "physical", location: "Main St Gym" },
    });
    const page = await (await call(manageUrl)).text();
    expect(page.match(/Booked/g)).toHaveLength(4);
    expect(page).toContain("CST"); // shown in the client's zone

    // Without the key, or with a wrong one, the series isn't visible.
    expect((await call(manageUrl.split("?")[0]!)).status).toBe(404);
    expect((await call(manageUrl.replace(/k=.*/, "k=wrong"))).status).toBe(404);

    // Cancel everything. Without the confirm box ticked, nothing is canceled.
    const key = new URL(BASE + manageUrl).searchParams.get("k")!;
    const unconfirmed = await call(`${manageUrl.split("?")[0]}/cancel`, form({ k: key }));
    expect(unconfirmed.status).toBe(303);
    expect(unconfirmed.headers.get("location")).toContain("ask=1");
    expect(cal.canceled).toHaveLength(0);
    expect(await (await call(manageUrl + "&ask=1")).text()).toContain("Tick the box first");
    const cancel = await call(`${manageUrl.split("?")[0]}/cancel`, form({ k: key, confirm: "yes" }));
    expect(cancel.status).toBe(303);
    expect(cal.canceled).toHaveLength(4);
    expect((await (await call(manageUrl)).text()).match(/Canceled/g)).toHaveLength(4);
  });

  it("refuses a time that's no longer open, a past time, or too many sessions", async () => {
    const book = (starts: number[], count = 12) =>
      call(`/b/${link}/book`, {
        json: {
          name: "Ana",
          email: "ana@example.com",
          timezone: "America/New_York",
          answers: {},
          first: new Date(TUE).toISOString(),
          interval: 1,
          count,
          starts: starts.map((s) => new Date(s).toISOString()),
        },
      });
    expect((await book([TUE + 3600_000])).status).toBe(409); // not open
    expect((await book([START - DAY])).status).toBe(400); // not a date of this series
    expect((await book([TUE + DAY])).status).toBe(400); // a Wednesday
    expect((await book([TUE, TUE + 3600_000])).status).toBe(400); // two on one date
    expect((await book(Array.from({ length: 13 }, (_, i) => TUE + i * WEEK), 13)).status).toBe(400);
    expect((await book([TUE, TUE + WEEK, TUE + 2 * WEEK], 2)).status).toBe(400); // more than checked
    expect(raw.prepare("SELECT COUNT(*) AS n FROM series").get()).toEqual({ n: 0 });
  });

  it("refuses every-other-week when the owner turned it off", async () => {
    raw.prepare("UPDATE links SET allow_biweekly = 0").run();
    const res = await call(`/b/${link}/check`, { json: { first: new Date(TUE).toISOString(), interval: 2, count: 3 } });
    expect(res.status).toBe(400);
  });

  it("caps series per link per day", async () => {
    for (let i = 0; i < 30; i++) {
      raw.prepare("INSERT INTO series (id, link_id, owner_id, manage_hash, invitee_name, invitee_email, invitee_timezone, request_json, created_at, purge_after) SELECT ?, id, owner_id, 'h', 'n', 'e', 'UTC', '{}', ?, ? FROM links").run(`s${i}`, now, now + DAY);
    }
    const res = await call(`/b/${link}/book`, {
      json: { name: "Ana", email: "ana@example.com", timezone: "UTC", answers: {}, first: new Date(TUE).toISOString(), interval: 1, count: 2, starts: [new Date(TUE).toISOString()] },
    });
    expect(res.status).toBe(429);
  });

  it("a turned-off link is gone", async () => {
    raw.prepare("UPDATE links SET active = 0").run();
    expect((await call(`/b/${link}`)).status).toBe(404);
    expect((await call(`/b/${link}/slots`)).status).toBe(404);
  });
});

describe("booking job", () => {
  let ownerId: string;
  async function queue(count: number, holdImmediate = false): Promise<void> {
    await signIn();
    const link = await makeLink();
    jar.clear();
    if (holdImmediate) raw.prepare("UPDATE owners SET next_attempt_at = ?").run(now + DAY);
    const res = await call(`/b/${link}/book`, {
      json: {
        name: "Ana",
        email: "ana@example.com",
        timezone: "America/New_York",
        answers: {},
        first: new Date(TUE).toISOString(),
        interval: 1,
        count: Math.max(2, count),
        starts: Array.from({ length: count }, (_, i) => new Date(TUE + i * WEEK).toISOString()),
      },
    });
    expect(res.status).toBe(200);
    ownerId = (raw.prepare("SELECT id FROM owners").get() as { id: string }).id;
    if (holdImmediate) {
      await settle();
      raw.prepare("UPDATE owners SET next_attempt_at = 0").run();
    }
  }
  const statuses = () => (raw.prepare("SELECT status FROM bookings ORDER BY start_time").all() as Array<{ status: string }>).map((r) => r.status);

  it("books at most 8 per run and finishes on the next run", async () => {
    await queue(12);
    await settle();
    expect(cal.invitees).toHaveLength(8);
    now += 60_000;
    await runAll(env, cal.fetch as typeof fetch, now);
    expect(cal.invitees).toHaveLength(12);
    expect(new Set(statuses())).toEqual(new Set(["booked"]));
  });

  it("never books a session twice when two runs overlap", async () => {
    await queue(6);
    await Promise.all([bookPendingForOwner(env, ownerId, cal.fetch as typeof fetch, now), ...pending.splice(0)]);
    expect(cal.invitees).toHaveLength(6);
    expect(new Set(cal.invitees.map((i) => i.body.start_time)).size).toBe(6);
  });

  it("waits out a rate limit and resumes", async () => {
    cal.rateLimitAfter = 2;
    cal.retryAfter = "3600";
    await queue(5);
    await settle();
    expect(statuses()).toEqual(["booked", "booked", "pending", "pending", "pending"]);
    cal.rateLimitAfter = Infinity;
    now += 30 * 60_000;
    expect(await runAll(env, cal.fetch as typeof fetch, now)).toBe(0); // still deferred
    now += 31 * 60_000;
    expect(await runAll(env, cal.fetch as typeof fetch, now)).toBe(3);
    expect(new Set(statuses())).toEqual(new Set(["booked"]));
  });

  it("doesn't retry a server error, which might have booked", async () => {
    cal.failNextBookingWith = 503;
    await queue(3);
    await settle();
    expect(statuses()).toEqual(["failed", "booked", "booked"]);
    const err = raw.prepare("SELECT error FROM bookings WHERE status = 'failed'").get() as { error: string };
    expect(err.error).toMatch(/Check your Calendly/);
    now += 60_000;
    await runAll(env, cal.fetch as typeof fetch, now);
    expect(cal.invitees).toHaveLength(2);
  });

  it("fails a session Calendly refuses, with Calendly's reason", async () => {
    await queue(2);
    cal.open.delete(TUE + WEEK); // taken by someone else in between
    await settle();
    expect(statuses()).toEqual(["booked", "failed"]);
  });

  it("marks sessions that passed, and stuck claims, as failed", async () => {
    await queue(2, true);
    now = TUE + 60_000;
    raw.prepare("UPDATE bookings SET status = 'booking', updated_at = ? WHERE start_time = ?").run(now, "2027-01-12T23:00:00Z");
    await runAll(env, cal.fetch as typeof fetch, now);
    expect(statuses()).toEqual(["failed", "booking"]);
    now += 11 * 60_000;
    await releaseStuck(env, now);
    expect(statuses()).toEqual(["failed", "failed"]);
    expect(cal.invitees).toHaveLength(0);
  });

  it("stops for an owner whose Calendly access was revoked", async () => {
    await queue(2);
    cal.tokens = { access: "revoked", refresh: "revoked" };
    await settle();
    expect(statuses()).toEqual(["pending", "pending"]);
    const owner = raw.prepare("SELECT next_attempt_at FROM owners").get() as { next_attempt_at: number };
    expect(owner.next_attempt_at).toBeGreaterThan(now + 3600_000);
  });

  it("purges series 30 days after the last session", async () => {
    await queue(2);
    await settle();
    await purgeOld(env, TUE + WEEK + 29 * DAY);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM series").get()).toEqual({ n: 1 });
    await purgeOld(env, TUE + WEEK + 31 * DAY);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM series").get()).toEqual({ n: 0 });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM bookings").get()).toEqual({ n: 0 });
  });
});

describe("fixes from the review", () => {
  const bookBody = (name: string, starts: number[], count = 4) => ({
    name,
    email: `${name.toLowerCase()}@example.com`,
    timezone: "America/New_York",
    answers: {},
    first: new Date(starts[0]!).toISOString(),
    interval: 1,
    count,
    starts: starts.map((s) => new Date(s).toISOString()),
  });
  const ownerRow = () => raw.prepare("SELECT * FROM owners").get() as Record<string, number | string>;

  it("accepts a form post with Origin: null only when the browser says it's same-site", async () => {
    await signIn();
    const post = (headers: Record<string, string>) =>
      call("/dashboard/links", { ...form({ event_type: cal.eventTypes[0]!.uri }), headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers } });
    expect((await post({ Origin: "null" })).status).toBe(403);
    expect((await post({ Origin: "null", "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect((await post({ Origin: "null", "Sec-Fetch-Site": "same-origin" })).status).toBe(303);
    expect((await call("/")).headers.get("Referrer-Policy")).toBe("same-origin");
  });

  it("treats a time another client has queued as taken", async () => {
    await signIn();
    const link = await makeLink();
    jar.clear();
    raw.prepare("UPDATE owners SET next_attempt_at = ?").run(now + DAY); // keep A's sessions queued
    cal.open.add(TUE + 2 * WEEK + 2 * 3600_000); // 8 pm that Tuesday, after A's hour
    const a = await call(`/b/${link}/book`, { json: bookBody("Ana", [TUE + 2 * WEEK, TUE + 3 * WEEK], 2) });
    expect(a.status).toBe(200);

    const check = (await (await call(`/b/${link}/check`, { json: { first: new Date(TUE + WEEK).toISOString(), interval: 1, count: 3 } })).json()) as {
      occurrences: Array<{ status: string; reasons: string[]; alternatives: string[] }>;
    };
    expect(check.occurrences.map((o) => o.status)).toEqual(["available", "conflict", "conflict"]);
    expect(check.occurrences[1]!.reasons).toEqual(["another client is already booking this time"]);
    expect(check.occurrences[1]!.alternatives.map(Date.parse)).toEqual([TUE + 2 * WEEK + 2 * 3600_000]);

    const b = await call(`/b/${link}/book`, { json: bookBody("Ben", [TUE + WEEK, TUE + 2 * WEEK], 3) });
    expect(b.status).toBe(409);
    const slots = (await (await call(`/b/${link}/slots?from=${encodeURIComponent(new Date(TUE + 2 * WEEK - DAY).toISOString())}`)).json()) as { slots: string[] };
    expect(slots.slots.map(Date.parse)).not.toContain(TUE + 2 * WEEK);
  });

  async function queueHeld(n: number): Promise<{ link: string; manage: string }> {
    await signIn();
    const link = await makeLink();
    jar.clear();
    raw.prepare("UPDATE owners SET next_attempt_at = ?").run(now + DAY);
    const res = await call(`/b/${link}/book`, { json: bookBody("Ana", Array.from({ length: n }, (_, i) => TUE + i * WEEK), Math.max(2, n)) });
    expect(res.status).toBe(200);
    await settle();
    raw.prepare("UPDATE owners SET next_attempt_at = 0").run();
    return { link, manage: ((await res.json()) as { manageUrl: string }).manageUrl };
  }

  async function cancelDuringBooking(reply: "ok" | "429"): Promise<void> {
    const { manage } = await queueHeld(2);
    const [path, query] = manage.split("?");
    const key = new URLSearchParams(query).get("k")!;
    let canceledOnce = false;
    const racing = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith("/invitees") && !canceledOnce) {
        canceledOnce = true;
        await call(`${path}/cancel`, form({ k: key, confirm: "yes" })); // the client cancels mid-booking
        if (reply === "429") return new Response("{}", { status: 429 });
      }
      return cal.fetch(input, init);
    }) as typeof fetch;
    await bookPendingForOwner(env, (ownerRow().id as string), racing, now);
    await runAll(env, cal.fetch as typeof fetch, now + 10 * 60_000);
  }

  it("cancels a session that Calendly confirmed after the client canceled the series", async () => {
    await cancelDuringBooking("ok");
    expect(cal.invitees).toHaveLength(1);
    expect(cal.canceled).toEqual([cal.invitees[0]!.event]);
    const rows = raw.prepare("SELECT status FROM bookings").all() as Array<{ status: string }>;
    expect(rows.map((r) => r.status)).toEqual(["canceled", "canceled"]);
  });

  it("doesn't put a canceled session back in the queue after a rate limit", async () => {
    await cancelDuringBooking("429");
    expect(cal.invitees).toHaveLength(0);
    const rows = raw.prepare("SELECT status FROM bookings").all() as Array<{ status: string }>;
    expect(rows.map((r) => r.status)).toEqual(["canceled", "canceled"]);
  });

  it("fails past sessions even when the owner's Calendly connection is broken", async () => {
    await queueHeld(3);
    cal.tokens = { access: "revoked", refresh: "revoked" };
    raw.prepare("UPDATE owners SET access_expires_at = 0").run();
    now = TUE + WEEK + 60_000;
    await runAll(env, cal.fetch as typeof fetch, now);
    const rows = raw.prepare("SELECT status FROM bookings ORDER BY start_time").all() as Array<{ status: string }>;
    expect(rows.map((r) => r.status)).toEqual(["failed", "failed", "pending"]);
  });

  it("two requests refreshing at once both get a working token", async () => {
    await signIn();
    const { accessToken, getOwner } = await import("../src/db");
    now += 3 * 3600_000;
    const id = ownerRow().id as string;
    const [a, b] = await Promise.all([
      getOwner(env, id).then((o) => accessToken(env, o!, cal.fetch as typeof fetch, now)),
      getOwner(env, id).then((o) => accessToken(env, o!, cal.fetch as typeof fetch, now)),
    ]);
    expect(a).toBe(cal.tokens.access);
    expect(b).toBe(cal.tokens.access);
  });

  it("waits longer after each unexplained rate limit, and resets after a booking", async () => {
    cal.rateLimitAfter = 0;
    cal.retryAfter = "";
    await queueHeld(2);
    const id = ownerRow().id as string;
    const waits: number[] = [];
    for (let i = 0; i < 4; i++) {
      await bookPendingForOwner(env, id, cal.fetch as typeof fetch, now);
      const next = ownerRow().next_attempt_at as number;
      waits.push((next - now) / 1000);
      now = next;
    }
    expect(waits).toEqual([60, 240, 960, 3840]);
    cal.rateLimitAfter = Infinity;
    await bookPendingForOwner(env, id, cal.fetch as typeof fetch, now);
    expect(ownerRow().rate_backoff).toBe(0);
  });

  it("uses the owner's current Calendly time zone", async () => {
    await signIn();
    const link = await makeLink();
    jar.clear();
    cal.user.timezone = "America/Chicago";
    await call(`/b/${link}/check`, { json: { first: new Date(TUE).toISOString(), interval: 1, count: 2 } });
    expect(ownerRow().timezone).toBe("America/Chicago");
  });
});

describe("fixes from the second review", () => {
  const ownerRow = () => raw.prepare("SELECT * FROM owners").get() as Record<string, number | string>;

  it("a refresh lock taken with an old clock time still keeps other refreshes out", async () => {
    await signIn();
    const { accessToken, getOwner } = await import("../src/db");
    const id = ownerRow().id as string;
    const late = now + 3 * 3600_000;
    const [a, b] = await Promise.all([
      getOwner(env, id).then((o) => accessToken(env, o!, cal.fetch as typeof fetch, late)), // a cron run's stale time
      getOwner(env, id).then((o) => accessToken(env, o!, cal.fetch as typeof fetch, late + 90_000)), // a web request
    ]);
    expect(a).toBe(cal.tokens.access);
    expect(b).toBe(cal.tokens.access);
    expect(cal.tokenRequests.filter((t) => t.grant_type === "refresh_token")).toHaveLength(1);
  });

  it("a queued 60-minute session blocks an overlapping 30-minute one on another link", async () => {
    cal.eventTypes.push(eventType("SHORT", { duration: 30 }));
    await signIn();
    const long = await makeLink();
    const short = await makeLink({ event_type: cal.eventTypes[1]!.uri });
    jar.clear();
    raw.prepare("UPDATE owners SET next_attempt_at = ?").run(now + DAY);
    const body = (first: number, starts: number[]) => ({
      name: "Ana", email: "ana@example.com", timezone: "UTC", answers: {},
      first: new Date(first).toISOString(), interval: 1, count: 2, starts: starts.map((s) => new Date(s).toISOString()),
    });
    expect((await call(`/b/${long}/book`, { json: body(TUE, [TUE]) })).status).toBe(200);
    const halfPast = TUE + 30 * 60_000;
    cal.open.add(halfPast);
    const slots = (await (await call(`/b/${short}/slots`)).json()) as { slots: string[] };
    expect(slots.slots.map(Date.parse)).not.toContain(halfPast);
    expect((await call(`/b/${short}/book`, { json: body(halfPast, [halfPast]) })).status).toBe(409);
  });

  it("a session claimed after the series was canceled is never booked", async () => {
    await signIn();
    const link = await makeLink();
    jar.clear();
    raw.prepare("UPDATE owners SET next_attempt_at = ?").run(now + DAY);
    await call(`/b/${link}/book`, {
      json: { name: "Ana", email: "ana@example.com", timezone: "UTC", answers: {}, first: new Date(TUE).toISOString(), interval: 1, count: 2,
        starts: [new Date(TUE).toISOString(), new Date(TUE + WEEK).toISOString()] },
    });
    await settle();
    raw.prepare("UPDATE owners SET next_attempt_at = 0").run();
    raw.prepare("UPDATE series SET canceled_at = ?").run(now); // canceled, rows not yet flipped
    await runAll(env, cal.fetch as typeof fetch, now);
    expect(cal.invitees).toHaveLength(0);
    now = TUE + WEEK + 60_000;
    await runAll(env, cal.fetch as typeof fetch, now);
    const rows = raw.prepare("SELECT status FROM bookings").all() as Array<{ status: string }>;
    expect(rows.map((r) => r.status)).toEqual(["canceled", "canceled"]);
  });

  it("keeps the raised wait when a run books some sessions and then hits a limit", async () => {
    await signIn();
    const link = await makeLink();
    jar.clear();
    raw.prepare("UPDATE owners SET next_attempt_at = ?, rate_backoff = 960").run(now + DAY);
    await call(`/b/${link}/book`, {
      json: { name: "Ana", email: "ana@example.com", timezone: "UTC", answers: {}, first: new Date(TUE).toISOString(), interval: 1, count: 4,
        starts: [0, 1, 2, 3].map((i) => new Date(TUE + i * WEEK).toISOString()) },
    });
    await settle();
    raw.prepare("UPDATE owners SET next_attempt_at = 0").run();
    cal.rateLimitAfter = 2;
    cal.retryAfter = "";
    await bookPendingForOwner(env, ownerRow().id as string, cal.fetch as typeof fetch, now);
    expect(cal.invitees).toHaveLength(2);
    expect(ownerRow().rate_backoff).toBe(60); // fresh limit after successes: start low, and keep it
    expect(ownerRow().next_attempt_at).toBe(now + 60_000);
  });
});

describe("text reminders", () => {
  const NUMBER = "+16095550100";
  let link: string;
  beforeEach(async () => {
    await signIn();
    link = await makeLink();
    jar.clear();
  });
  afterEach(() => vi.restoreAllMocks());

  function book(count: number, extra: Record<string, unknown> = {}): Promise<Response> {
    return call(`/b/${link}/book`, {
      json: {
        name: "Ana",
        email: "ana@example.com",
        timezone: "America/New_York",
        answers: {},
        first: new Date(TUE).toISOString(),
        interval: 1,
        count,
        starts: Array.from({ length: count }, (_, i) => new Date(TUE + i * WEEK).toISOString()),
        ...extra,
      },
    });
  }
  const stored = () => JSON.stringify(raw.prepare("SELECT * FROM series").all()) + JSON.stringify(raw.prepare("SELECT * FROM bookings").all());

  it("the booking form offers an optional, labelled field that says texts depend on the owner", async () => {
    const html = await (await call(`/b/${link}`)).text();
    expect(html).toContain('<label for="sms">Phone for text reminders (optional)</label>');
    expect(html).toContain("Calendly texts reminders to this number only if Coach Casey has text reminders turned on. Leave blank for email only.");
    expect(html).toContain("reply STOP to any of them to stop");
    expect(html).not.toMatch(/id="sms"[^>]*required/);
  });

  it("passes the number, in E.164 form, with every session of the series, including later runs", async () => {
    const res = await book(10, { textReminderNumber: "+1 (609) 555-0100" });
    expect(res.status).toBe(200);
    await settle();
    expect(cal.invitees).toHaveLength(8);
    now += 60_000;
    await runAll(env, cal.fetch as typeof fetch, now);
    expect(cal.invitees).toHaveLength(10);
    for (const i of cal.invitees) expect((i.body.invitee as Record<string, unknown>).text_reminder_number).toBe(NUMBER);
  });

  it("sends no text_reminder_number when the client leaves it blank", async () => {
    expect((await book(2, { textReminderNumber: "" })).status).toBe(200);
    await settle();
    expect(cal.invitees).toHaveLength(2);
    for (const i of cal.invitees) expect(i.body.invitee).not.toHaveProperty("text_reminder_number");
    expect(stored()).not.toContain("text_reminder_number");
  });

  it("refuses a number without a country code before queueing anything", async () => {
    const res = await book(2, { textReminderNumber: "609-555-0100" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/country code/);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM series").get()).toEqual({ n: 0 });
    expect(cal.invitees).toHaveLength(0);
  });

  it("is deleted with the series 30 days after the last session, and on disconnect", async () => {
    await book(2, { textReminderNumber: NUMBER });
    await settle();
    expect(stored()).toContain(NUMBER);
    await purgeOld(env, TUE + WEEK + 31 * DAY);
    expect(stored()).not.toContain(NUMBER);

    await book(2, { textReminderNumber: NUMBER, first: new Date(TUE + 2 * WEEK).toISOString(), starts: [TUE + 2 * WEEK, TUE + 3 * WEEK].map((t) => new Date(t).toISOString()) });
    await settle();
    expect(stored()).toContain(NUMBER);
    await signIn();
    expect((await call("/dashboard/disconnect", form({}))).status).toBe(303);
    expect(stored()).not.toContain(NUMBER);
  });

  it("books the series without the number if Calendly refuses it, and tells the client", async () => {
    cal.refuseTextNumber = true;
    const res = await book(3, { textReminderNumber: NUMBER });
    const { manageUrl } = (await res.json()) as { manageUrl: string };
    await settle();
    expect(cal.invitees).toHaveLength(3);
    for (const i of cal.invitees) expect(i.body.invitee).not.toHaveProperty("text_reminder_number");
    expect(stored()).not.toContain(NUMBER);
    const page = await (await call(manageUrl)).text();
    expect(page.match(/Booked/g)).toHaveLength(3);
    expect(page).toContain("Calendly didn't accept the phone number for text reminders");
  });

  it("also books without the number when Calendly's refusal doesn't name the field", async () => {
    cal.refuseTextNumber = true;
    cal.refuseTextNumberAs = "generic";
    const res = await book(2, { textReminderNumber: NUMBER });
    const { manageUrl } = (await res.json()) as { manageUrl: string };
    await settle();
    expect(cal.invitees).toHaveLength(2);
    expect(stored()).not.toContain(NUMBER);
    const page = await (await call(manageUrl)).text();
    expect(page.match(/Booked/g)).toHaveLength(2);
    expect(page).toContain("Calendly didn't accept the phone number for text reminders");
  });

  it("keeps the number when the refusal had another cause, such as a time that was just taken", async () => {
    const res = await book(3, { textReminderNumber: NUMBER });
    const { manageUrl } = (await res.json()) as { manageUrl: string };
    cal.open.delete(TUE); // taken after the check, before booking
    await settle();
    expect(cal.invitees).toHaveLength(2);
    for (const i of cal.invitees) expect((i.body.invitee as Record<string, unknown>).text_reminder_number).toBe(NUMBER);
    expect(stored()).toContain(NUMBER);
    const page = await (await call(manageUrl)).text();
    expect(page).toContain("no longer available");
    expect(page).not.toContain("Calendly didn't accept the phone number");
  });

  it("never writes the number to the logs", async () => {
    const logged: unknown[] = [];
    for (const m of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void logged.push(args));
    }
    cal.failNextBookingWith = 503;
    await book(2, { textReminderNumber: NUMBER });
    await settle();
    cal.refuseTextNumber = true;
    cal.open.add(TUE + 4 * WEEK);
    cal.open.add(TUE + 5 * WEEK);
    await book(2, { textReminderNumber: NUMBER, first: new Date(TUE + 4 * WEEK).toISOString(), starts: [TUE + 4 * WEEK, TUE + 5 * WEEK].map((t) => new Date(t).toISOString()) });
    await settle();
    expect(JSON.stringify(logged, (_k, v) => (v instanceof Error ? v.message : v))).not.toContain("5550100");
  });

  it("the privacy page and home page say the number is kept, what for, and for how long", async () => {
    const privacy = await (await call("/privacy")).text();
    expect(privacy).toContain("the phone number for text reminders if you give one");
    expect(privacy).toContain("deleted from Standing 30 days after the last session in the series");
    expect(privacy).toContain("Standing never texts you itself.");
    const home = await (await call("/")).text();
    expect(home).toContain("the number they give for text reminders if they give one");
    expect(home).toContain("<summary>Will Calendly text my clients reminders?</summary>");
    expect(home).toContain("texts haven't yet been tried against the real Calendly");
    expect(home).toMatch(/Not yet tried against the real Calendly:[^<]*text reminders/);
  });
});

describe("home page", () => {
  it("asks proxies not to change the page, so no analytics script gets injected", async () => {
    const res = await call("/");
    expect(res.headers.get("Cache-Control")).toContain("no-transform");
  });

  it("has link-preview tags with an absolute image URL", async () => {
    const html = await (await call("/")).text();
    expect(html).toContain("<title>Standing: let regular clients book a weekly series in one visit</title>");
    expect(html).toContain('<meta property="og:title" content="Standing: let regular clients book a weekly series in one visit">');
    expect(html).toMatch(/<meta property="og:image" content="https?:\/\/[^"]+\/og\.png">/);
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
  });

  it("answers HEAD on public pages without a body, and refuses it elsewhere", async () => {
    const res = await call("/", { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    expect(await res.text()).toBe("");
    expect((await call("/connect", { method: "HEAD" })).status).toBe(405);
    const map = await call("/sitemap.xml", { method: "HEAD" });
    expect(map.status).toBe(200);
    expect(map.headers.get("Content-Type")).toContain("application/xml");
    expect(await map.text()).toBe("");
    expect((await call("/robots.txt", { method: "HEAD" })).status).toBe(200);
  });

  // Calendly's Acceptable Use Policy bans its names in meta tags or other hidden text.
  it("keeps Calendly out of the title, meta and link tags, hidden labels, and link text", async () => {
    const pages = [await (await call("/")).text(), await (await call("/privacy")).text(), await (await call("/guide/weekly-sessions")).text()];
    await signIn();
    pages.push(await (await call("/")).text());
    pages.push(await (await call("/dashboard")).text());
    const link = await makeLink();
    jar.clear();
    pages.push(await (await call(`/b/${link}`)).text());
    pages.push(await (await call("/no-such-page")).text());
    for (const html of pages) {
      const head = html.slice(0, html.indexOf("</head>"));
      const tags = [...head.matchAll(/<title>[^<]*<\/title>|<meta\b[^>]*>|<link\b[^>]*>/g)].map((m) => m[0]);
      expect(tags.some((t) => t.startsWith("<title>"))).toBe(true);
      expect(tags.some((t) => t.includes('name="description"'))).toBe(true);
      for (const tag of tags) expect(tag).not.toMatch(/calendly/i);
      expect(html).not.toContain("application/ld+json");
      // Text a reader doesn't see on the page: accessibility labels, alt text, tooltips.
      for (const attr of html.matchAll(/\s(?:aria-label|alt|title)="([^"]*)"/g)) expect(attr[1]).not.toMatch(/calendly/i);
      for (const a of html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/g)) expect(a[1]).not.toMatch(/calendly/i);
    }
  });

  it("has a canonical link on public pages only", async () => {
    expect(await (await call("/")).text()).toContain(`<link rel="canonical" href="${BASE}/">`);
    expect(await (await call("/privacy")).text()).toContain(`<link rel="canonical" href="${BASE}/privacy">`);
    expect(await (await call("/no-such-page")).text()).not.toContain('rel="canonical"');
  });

  it("serves a sitemap of the public pages, and points robots.txt at it", async () => {
    const res = await call("/sitemap.xml");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/xml; charset=utf-8");
    const xml = await res.text();
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>/);
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect([...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1])).toEqual([`${BASE}/`, `${BASE}/privacy`, `${BASE}/guide/weekly-sessions`]);
    // Only the guide keeps a dated record of its changes (its dateline), so only it has a lastmod.
    expect(xml).toContain(`<url><loc>${BASE}/guide/weekly-sessions</loc><lastmod>2026-12-23</lastmod></url>`);
    expect(xml.match(/<lastmod>/g)).toHaveLength(1);
    expect(xml).not.toMatch(/calendly/i);
    const robots = await call("/robots.txt");
    expect(robots.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    const text = await robots.text();
    expect(text).toContain(`Sitemap: ${BASE}/sitemap.xml`);
    expect(text).toContain("Disallow: /connect");
    expect(text).not.toMatch(/^Disallow: \/$/m);
  });

  it("answers whether Calendly can do this already, and says it isn't affiliated", async () => {
    const html = await (await call("/")).text();
    expect(html).toContain("<summary>Can't Calendly do this already?</summary>");
    expect(html).toContain("recurring sessions, booked by the client in one visit. Not made by or affiliated with Calendly.");
    // The same dated staff statement as the guide, which carries the sources.
    const staff = "Calendly staff said as much on its community forum in October 2026.";
    expect(html).toContain(staff);
    expect(await (await call("/guide/weekly-sessions")).text()).toContain(staff);
    expect(html).not.toContain("no timeline");
  });

  it("says it's independent of Calendly and explains each permission", async () => {
    const html = await (await call("/")).text();
    expect(html).toContain("Standing is an independent app.</strong> It is not made by, endorsed by or affiliated with Calendly.");
    expect(html).toContain('id="access"');
    for (const scope of [
      "Retrieve event type details and available times",
      "View and manage scheduled events and invitees",
      "Retrieve user information",
    ]) {
      expect(html).toContain(`<q>${scope}</q>`);
    }
    expect(html).toContain("Paid event types");
    expect(html).toContain("5 a day on Calendly's Free plan, 100 a day on paid plans below Enterprise.");
    // Calendly's API has returned buffer times since 13 Nov 2026 and meeting limits since
    // 16 Dec 2026, so this limit is Standing's, not the API's.
    expect(html).toContain("Standing doesn't apply an event type's buffer times or daily caps to sessions still waiting to be booked");
    expect(html).not.toContain("Calendly's API doesn't show");
    expect(html).not.toMatch(/<(script|link rel="stylesheet"|img|iframe)\b/);
    expect(new TextEncoder().encode(html).length).toBeLessThan(40_000);
  });

  it("asks signed-out visitors to connect, and sends owners to their links", async () => {
    const out = await (await call("/")).text();
    expect(out).toContain('href="/connect"');
    expect(out).not.toContain('href="/dashboard"');
    await signIn();
    const signedIn = await (await call("/")).text();
    expect(signedIn).toContain('<a class="btn" href="/dashboard">Go to your links');
    expect(signedIn).not.toContain('href="/connect"');
  });
});

describe("guide to weekly sessions", () => {
  const PATH = "/guide/weekly-sessions";

  it("is a public page with its own title, description and canonical link", async () => {
    const res = await call(PATH);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("<title>Recurring weekly sessions for regular clients: what works today</title>");
    expect(html).toContain('<meta property="og:title" content="Recurring weekly sessions for regular clients: what works today">');
    expect(html).toContain(
      '<meta name="description" content="How to let regular clients book weekly or every-other-week sessions, or a whole term: built-in options, add-ons, other schedulers, and a free tool. Checked December 2026.">',
    );
    expect(html).toContain(`<link rel="canonical" href="${BASE}${PATH}">`);
    expect(html).toContain("<h1>Recurring weekly sessions in Calendly: what works today</h1>");
    // The same day as the sitemap's lastmod (2026-12-23), from GUIDE_CHECKED.
    expect(html).toContain("Checked 23 December 2026 by Thomas Sodon, who built Standing (one of the options below). Standing is not made by or affiliated with Calendly.");
    expect(html).toContain("Details are from each product's own page on 23 December 2026");
  });

  it("quotes the latest dated staff replies, not the September 2025 one", async () => {
    const html = await (await call(PATH)).text();
    expect(html).toContain(
      'On 13 October, in a thread about multi-session events such as a webinar series, a Community Manager wrote that "Calendly doesn\'t currently support registering someone for an entire multi-session series in one booking"',
    );
    expect(html).toContain('an employee wrote that "the recurring-appointment-series request is a separate capability gap"');
    expect(html).toContain("creating-a-multi-session-event-e-g-a-webinar-series-6112");
    expect(html).toContain("recurring-appointments-sms-consent-a-major-gap-for-coaches-and-other-practitioners-6135");
    expect(html).not.toContain("recurring-meetings-4614");
    expect(html).not.toContain("September 2025");
  });

  it("says the AI connector hasn't been tested for a series", async () => {
    const html = await (await call(PATH)).text();
    expect(html).toContain("On 11 March 2026 Calendly launched its own connector for AI assistants.");
    expect(html).toContain("I haven't tested whether it can book a whole run of weekly sessions");
  });

  it("gives the term limits the code enforces: the dashboard's choices, the cap, and skipping an open week", async () => {
    await signIn();
    const dashboard = await (await call("/dashboard")).text();
    const select = dashboard.match(/<select id="max" name="max_sessions">([\s\S]*?)<\/select>/)![1]!;
    const choices = [...select.matchAll(/<option value="(\d+)"/g)].map((m) => Number(m[1]));
    expect(choices.at(-1)).toBe(LIMITS.maxSessionsCap);
    const html = await (await call(PATH)).text();
    expect(html).toContain(`up to ${LIMITS.maxSessionsCap} sessions in one go`);
    expect(html).toContain(`(${choices.slice(0, -1).join(", ")} or ${choices.at(-1)})`);

    // "Skipped weeks count toward the number of sessions chosen": 3 weeks checked, the open
    // middle one skipped, 2 booked.
    const link = await makeLink();
    jar.clear();
    const starts = [TUE, TUE + 2 * WEEK];
    const res = await call(`/b/${link}/book`, {
      json: {
        name: "Ana",
        email: "ana@example.com",
        timezone: "America/New_York",
        answers: {},
        first: new Date(TUE).toISOString(),
        interval: 1,
        count: 3,
        starts: starts.map((t) => new Date(t).toISOString()),
      },
    });
    expect(res.status).toBe(200);
    await settle();
    expect(cal.open.has(TUE + WEEK)).toBe(true);
    expect(cal.invitees.map((i) => Date.parse(String(i.body.start_time)))).toEqual(starts);
  });

  it("compares the other tools' terms as their own pages describe them", async () => {
    const html = await (await call(PATH)).text();
    // App Store: "Skip an occurrence when needed". StandingSlot's public page: "A series carries
    // on week by week until you end it" and "keeps the next few weeks booked".
    expect(html).toContain("SessionsAhead plans up to 24 sessions and lets you skip a date when needed;");
    expect(html).toContain(
      "a StandingSlot series carries on until you end it, and it keeps the next few weeks booked.",
    );
    expect(html).not.toContain("no end date");
    expect(html).not.toContain("a last date or a number of sessions");
  });

  it("links only to sections that exist on the page", async () => {
    const html = await (await call(PATH)).text();
    const targets = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
    expect(targets.length).toBeGreaterThan(2);
    for (const id of targets) expect(html).toContain(`id="${id}"`);
  });

  it("answers HEAD with headers and no body", async () => {
    const res = await call(PATH, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    expect(await res.text()).toBe("");
    expect((await call(PATH + "/", { method: "HEAD" })).status).toBe(405);
  });

  it("keeps Calendly out of the head, link text and hidden attributes", async () => {
    const html = await (await call(PATH)).text();
    const head = html.slice(0, html.indexOf("</head>"));
    for (const tag of head.matchAll(/<title>[^<]*<\/title>|<meta\b[^>]*>|<link\b[^>]*>/g)) expect(tag[0]).not.toMatch(/calendly/i);
    expect(head).toContain('<meta property="og:image:alt"');
    expect(html).not.toContain("application/ld+json");
    const links = [...html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/g)];
    expect(links.length).toBeGreaterThan(10);
    for (const a of links) expect(a[1]).not.toMatch(/calendly/i);
    for (const attr of html.matchAll(/\s(?:aria-label|alt|title)="([^"]*)"/g)) expect(attr[1]).not.toMatch(/calendly/i);
  });

  it("says plainly that text reminders haven't been tried live", async () => {
    const html = await (await call(PATH)).text();
    expect(html).toContain("Text reminders not yet tried live.");
    expect(html).toContain("hasn't been tried against the real Calendly yet");
    expect(html).not.toContain("Standing doesn't collect one yet");
    // "Calendly's help pages say texts need a paid plan": both pages are in the sources.
    expect(html).toContain('<a href="https://calendly.com/help/how-to-send-text-messages-with-automations">help article on text messages</a>');
    expect(html).toContain('<a href="https://calendly.com/help/how-to-set-up-basic-notifications">help article on basic notifications</a>');
  });

  it("is linked from the home page with plain link text", async () => {
    const html = await (await call("/")).text();
    expect(html).toContain('<a href="/guide/weekly-sessions">the guide to weekly sessions</a>');
  });
});

describe("trust copy matches the code", () => {
  it("the home page quotes the consent screen for exactly these scopes", async () => {
    // If this fails, check Calendly's consent screen on the live host and update home.ts (#access).
    const { SCOPES } = await import("../src/calendly");
    expect(SCOPES).toBe("users:read event_types:read scheduled_events:read scheduled_events:write");
  });

  it("lists everything stored, marks only the tokens encrypted, and says what disconnecting stops", async () => {
    const html = await (await call("/")).text();
    expect(html).toContain("time zone and user ID. The access tokens Calendly issues to Standing, stored <span class=\"lock\">encrypted</span>.");
    expect(html).toContain("their phone number if you call them");
    expect(html).toContain("a reference to each Calendly booking");
    expect(html).toContain("Sessions still waiting to be booked won't be booked, and your clients' series pages stop working.");
    const privacy = await (await call("/privacy")).text();
    expect(privacy).toContain("Last updated");
    expect(privacy).toContain("Standing is run by Thomas Sodon");
    expect(privacy).toContain("your phone number if the owner calls you");
    expect(privacy).toContain("Sessions still waiting to be booked won&#39;t be booked");
  });

  it("a broken booking link tells the client what to do, not the owner pitch", async () => {
    await signIn();
    const link = await makeLink();
    jar.clear();
    cal.tokens = { access: "revoked", refresh: "revoked" };
    raw.prepare("UPDATE owners SET access_expires_at = 0").run();
    const res = await call(`/b/${link}`);
    expect(res.status).toBe(409);
    const html = await res.text();
    expect(html).toContain("<h1>This booking page isn't working right now</h1>");
    expect(html).toContain("The person who shared this link needs to reconnect Calendly.");
    expect(html).toContain("contact the person who sent you this link");
    expect(html).not.toContain("Back to Standing");
  });

  it("the booking page says who uses Standing and that each session is a normal Calendly booking", async () => {
    await signIn();
    const link = await makeLink();
    jar.clear();
    const html = await (await call(`/b/${link}`)).text();
    expect(html).toContain("<p class=\"muted small\">Book a series</p>");
    expect(html).toMatch(/uses <a href="\/" target="_blank" rel="noopener">Standing/);
    expect(html).toContain("Each session is a normal Calendly booking.");
  });
});
