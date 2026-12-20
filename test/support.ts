// Test support: a D1 stand-in on node:sqlite, and a fake Calendly API.

import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { Env } from "../src/db";

type Param = string | number | null;

class Statement {
  private params: Param[] = [];
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
  ) {}
  bind(...values: unknown[]): Statement {
    const s = new Statement(this.db, this.sql);
    s.params = values.map((v) => (v === undefined ? null : (v as Param)));
    return s;
  }
  async first<T>(): Promise<T | null> {
    return (this.db.prepare(this.sql).get(...this.params) as T | undefined) ?? null;
  }
  async all<T>(): Promise<{ results: T[] }> {
    return { results: this.db.prepare(this.sql).all(...this.params) as T[] };
  }
  async run(): Promise<{ meta: { changes: number } }> {
    const r = this.db.prepare(this.sql).run(...this.params);
    return { meta: { changes: Number(r.changes) } };
  }
  runSync(): void {
    this.db.prepare(this.sql).run(...this.params);
  }
}

export function testDb(): { d1: D1Database; raw: DatabaseSync } {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = ON;");
  raw.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const d1 = {
    prepare: (sql: string) => new Statement(raw, sql),
    batch: async (stmts: Statement[]) => {
      raw.exec("BEGIN");
      try {
        for (const s of stmts) s.runSync();
        raw.exec("COMMIT");
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      }
      return [];
    },
  };
  return { d1: d1 as unknown as D1Database, raw };
}

export const KEY = Buffer.alloc(32, 7).toString("base64");
export const SECRET = Buffer.alloc(32, 9).toString("base64");

export function testEnv(d1: D1Database): Env {
  return {
    DB: d1,
    BASE_URL: "https://standing.example",
    CALENDLY_CLIENT_ID: "client-id",
    CALENDLY_CLIENT_SECRET: "client-secret",
    TOKEN_KEY: KEY,
    SESSION_SECRET: SECRET,
  };
}

const API = "https://api.calendly.com";
const USER = `${API}/users/U1`;

export interface FakeEventType {
  uri: string;
  name: string;
  active: boolean;
  booking_method: string;
  duration: number;
  is_paid: boolean;
  kind: string;
  pooling_type: string | null;
  type: string;
  scheduling_url: string;
  secret: boolean;
  locations: Array<{ kind: string; location?: string; phone_number?: string }> | null;
  custom_questions: Array<{
    name: string;
    type: string;
    position: number;
    enabled: boolean;
    required: boolean;
    answer_choices: string[];
    include_other: boolean;
  }>;
  profile: { owner: string; name: string; type: string };
}

export function eventType(id: string, overrides: Partial<FakeEventType> = {}): FakeEventType {
  return {
    uri: `${API}/event_types/${id}`,
    name: `Session ${id}`,
    active: true,
    booking_method: "instant",
    duration: 60,
    is_paid: false,
    kind: "solo",
    pooling_type: null,
    type: "StandardEventType",
    scheduling_url: `https://calendly.com/coach/${id}`,
    secret: false,
    locations: [{ kind: "physical", location: "Main St Gym" }],
    custom_questions: [],
    profile: { owner: USER, name: "Coach Casey", type: "User" },
    ...overrides,
  };
}

/**
 * A fake Calendly. `open` holds the bookable start times (ms); `busy` holds times that
 * exist but are unavailable, with reason codes. Booking a time removes it from `open`.
 */
export class FakeCalendly {
  user = { uri: USER, name: "Coach Casey", email: "casey@example.com", timezone: "America/New_York", scheduling_url: "https://calendly.com/coach" };
  eventTypes: FakeEventType[] = [eventType("ET1")];
  open = new Set<number>();
  busy = new Map<number, string[]>();
  invitees: Array<{ uri: string; event: string; body: Record<string, unknown> }> = [];
  canceled: string[] = [];
  calls: Array<{ method: string; url: string }> = [];
  tokens = { access: "access-1", refresh: "refresh-1" };
  tokenRequests: Array<Record<string, string>> = [];
  /** Answer POST /invitees with 429 after this many bookings (per test). */
  rateLimitAfter = Infinity;
  retryAfter = "60";
  failNextBookingWith: number | null = null;
  /** Refuse any booking that carries a text-reminder number, as Calendly might for one it can't text. */
  refuseTextNumber = false;
  /** Calendly's error for that isn't documented: "named" lists the field in details, "generic" doesn't. */
  refuseTextNumberAs: "named" | "generic" = "named";
  revoked: string[] = [];

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    this.calls.push({ method, url: url.href });
    const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

    if (url.origin === "https://auth.calendly.com") {
      const form = Object.fromEntries(new URLSearchParams(String(init?.body ?? "")));
      if (url.pathname === "/oauth/token") {
        this.tokenRequests.push(form);
        const auth = new Headers(init?.headers).get("Authorization");
        if (auth !== `Basic ${btoa("client-id:client-secret")}`) return reply(401, { error: "invalid_client" });
        if (form.grant_type === "authorization_code" && (form.code !== "good-code" || !form.code_verifier)) {
          return reply(400, { error: "invalid_grant" });
        }
        if (form.grant_type === "refresh_token" && form.refresh_token !== this.tokens.refresh) {
          return reply(400, { error: "invalid_grant" });
        }
        const n = this.tokenRequests.length + 1;
        this.tokens = { access: `access-${n}`, refresh: `refresh-${n}` };
        return reply(200, {
          token_type: "Bearer",
          access_token: this.tokens.access,
          refresh_token: this.tokens.refresh,
          expires_in: 7200,
          owner: USER,
          organization: `${API}/organizations/O1`,
          created_at: 0,
        });
      }
      if (url.pathname === "/oauth/revoke") {
        this.revoked.push(form.token ?? "");
        return reply(200, {});
      }
    }

    const auth = new Headers(init?.headers).get("Authorization");
    if (auth !== `Bearer ${this.tokens.access}`) return reply(401, { title: "Unauthenticated", message: "The access token is invalid" });

    if (url.pathname === "/users/me") return reply(200, { resource: this.user });
    if (url.pathname === "/event_types") {
      return reply(200, { collection: this.eventTypes, pagination: { next_page_token: null } });
    }
    const et = url.pathname.match(/^\/event_types\/(\w+)$/);
    if (et) {
      const found = this.eventTypes.find((e) => e.uri === `${API}/event_types/${et[1]}`);
      return found ? reply(200, { resource: found }) : reply(404, { title: "Resource Not Found", message: "not found" });
    }
    if (url.pathname === "/event_type_available_times") {
      const from = Date.parse(url.searchParams.get("start_time")!);
      const to = Date.parse(url.searchParams.get("end_time")!);
      if (to - from > 31 * 24 * 3600 * 1000) return reply(400, { title: "Invalid Argument", message: "range too long" });
      const withReasons = url.searchParams.get("include_unavailable") === "true";
      const collection: unknown[] = [];
      for (const t of [...this.open].sort((a, b) => a - b)) {
        if (t >= from && t <= to) collection.push({ status: "available", start_time: new Date(t).toISOString(), invitees_remaining: 1 });
      }
      if (withReasons) {
        for (const [t, reasons] of this.busy) {
          if (t >= from && t <= to) {
            collection.push({
              status: "unavailable",
              start_time: new Date(t).toISOString(),
              invitees_remaining: 1,
              unavailability_reasons: reasons.map((code) => ({ code })),
            });
          }
        }
      }
      return reply(200, { collection });
    }
    if (url.pathname === "/invitees" && method === "POST") {
      if (this.invitees.length >= this.rateLimitAfter) {
        return reply(429, { title: "Too Many Requests" }, this.retryAfter ? { "Retry-After": this.retryAfter } : {});
      }
      if (this.failNextBookingWith) {
        const status = this.failNextBookingWith;
        this.failNextBookingWith = null;
        return reply(status, { title: "Error", message: status >= 500 ? "server error" : "The selected time is no longer available" });
      }
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (this.refuseTextNumber && (body.invitee as Record<string, unknown>)?.text_reminder_number !== undefined) {
        return reply(400, {
          title: "Invalid Argument",
          message: "The supplied parameters are invalid.",
          ...(this.refuseTextNumberAs === "named"
            ? { details: [{ parameter: "invitee.text_reminder_number", message: "is not a valid phone number" }] }
            : {}),
        });
      }
      const t = Date.parse(String(body.start_time));
      if (!this.open.has(t)) return reply(400, { title: "Invalid Argument", message: "The selected time is no longer available" });
      this.open.delete(t);
      const n = this.invitees.length + 1;
      const inv = { uri: `${API}/scheduled_events/E${n}/invitees/I${n}`, event: `${API}/scheduled_events/E${n}`, body };
      this.invitees.push(inv);
      return reply(201, { resource: { uri: inv.uri, event: inv.event, status: "active", cancel_url: "", reschedule_url: "" } });
    }
    const cancel = url.pathname.match(/^\/scheduled_events\/(\w+)\/cancellation$/);
    if (cancel && method === "POST") {
      this.canceled.push(`${API}/scheduled_events/${cancel[1]}`);
      return reply(201, { resource: { canceled_by: "x", reason: "", canceler_type: "host", created_at: "" } });
    }
    return reply(404, { title: "Resource Not Found", message: `no fake for ${method} ${url.pathname}` });
  };
}
