import { beforeEach, describe, expect, it } from "vitest";
import { handle, type Deps } from "../src/app";
import { bookPendingForOwner, releaseStuck, runAll } from "../src/booker";
import { purgeOld, type Env } from "../src/db";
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
      json: { name: "Ana Client", email: "ana@example.com", timezone: "America/Chicago", locationIndex: null, locationInput: null, answers: {}, starts },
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

    // Cancel everything.
    const key = new URL(BASE + manageUrl).searchParams.get("k")!;
    const cancel = await call(`${manageUrl.split("?")[0]}/cancel`, form({ k: key }));
    expect(cancel.status).toBe(303);
    expect(cal.canceled).toHaveLength(4);
    expect((await (await call(manageUrl)).text()).match(/Canceled/g)).toHaveLength(4);
  });

  it("refuses a time that's no longer open, a past time, or too many sessions", async () => {
    const book = (starts: number[]) =>
      call(`/b/${link}/book`, {
        json: { name: "Ana", email: "ana@example.com", timezone: "America/New_York", answers: {}, starts: starts.map((s) => new Date(s).toISOString()) },
      });
    expect((await book([TUE + 3600_000])).status).toBe(409);
    expect((await book([START - DAY])).status).toBe(409);
    expect((await book(Array.from({ length: 13 }, (_, i) => TUE + i * WEEK))).status).toBe(400);
    expect((await book([TUE, TUE])).status).toBe(409);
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
      json: { name: "Ana", email: "ana@example.com", timezone: "UTC", answers: {}, starts: [new Date(TUE).toISOString()] },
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
