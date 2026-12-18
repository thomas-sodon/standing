// A small client for the parts of Calendly's API that Standing uses.

import type { Slot } from "./plan";

export const API = "https://api.calendly.com";
export const AUTH = "https://auth.calendly.com";
/**
 * Scopes to tick when creating the OAuth app in Calendly's developer tools. authorizeUrl
 * sends no scope, so Calendly's consent screen shows whatever the app was registered with.
 * The home page (home.ts, #access) quotes that consent screen's three lines: if these
 * scopes change, check the consent screen on the live host and update the page to match.
 */
export const SCOPES = "users:read event_types:read scheduled_events:read scheduled_events:write";

export type Fetch = typeof fetch;

export class CalendlyError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
    readonly retryAfterSeconds: number | null,
  ) {
    super(`Calendly API error ${status}: ${CalendlyError.summary(body)}`);
  }

  static summary(body: unknown): string {
    if (body && typeof body === "object") {
      const b = body as { title?: string; message?: string; details?: Array<{ message?: string; parameter?: string }> };
      const detail = b.details?.map((d) => [d.parameter, d.message].filter(Boolean).join(": ")).join("; ");
      return [b.title, b.message, detail].filter(Boolean).join(" - ") || JSON.stringify(body).slice(0, 300);
    }
    return String(body).slice(0, 300);
  }

  /** What to tell a person, without internal detail. */
  get userMessage(): string {
    if (this.status === 429) return "Calendly is limiting new bookings for now; Standing will keep trying.";
    if (this.status === 401) return "The Calendly connection has expired. The owner needs to reconnect.";
    const b = this.body as { message?: string; details?: Array<{ message?: string }> } | undefined;
    return b?.details?.[0]?.message ?? b?.message ?? "Calendly refused this booking.";
  }
}

export interface User {
  uri: string;
  name: string;
  email: string;
  timezone: string;
  scheduling_url: string;
}

export interface LocationConfig {
  kind?: string;
  location?: string;
  additional_info?: string;
  phone_number?: string;
}

export interface CustomQuestion {
  name: string;
  type: string;
  position: number;
  enabled: boolean;
  required: boolean;
  answer_choices: string[];
  include_other: boolean;
}

export interface EventType {
  uri: string;
  name: string | null;
  active: boolean;
  booking_method: string;
  duration: number;
  is_paid: boolean;
  kind: string;
  pooling_type: string | null;
  type: string;
  scheduling_url: string;
  secret: boolean;
  locations: LocationConfig[] | null;
  custom_questions: CustomQuestion[];
  profile?: { owner: string; name: string; type: string } | null;
}

export interface Token {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  owner: string;
}

export interface InviteeRequest {
  event_type: string;
  start_time: string;
  invitee: { name: string; email: string; timezone: string; text_reminder_number?: string };
  location?: { kind: string; location?: string };
  questions_and_answers?: Array<{ question: string; answer: string; position: number }>;
}

export interface Invitee {
  uri: string;
  event: string;
  status: string;
  cancel_url: string;
  reschedule_url: string;
}

async function parse(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}

async function check<T>(res: Response): Promise<T> {
  const body = await parse(res);
  if (!res.ok) {
    // Only Retry-After: X-RateLimit-Reset describes the general API limit, not the
    // hourly and daily booking limits, so it can't say when booking works again.
    const ra = res.headers.get("Retry-After");
    throw new CalendlyError(res.status, body, ra && /^\d+$/.test(ra) ? Number(ra) : null);
  }
  return body as T;
}

export function authorizeUrl(clientId: string, redirectUri: string, challenge: string, state: string): string {
  const q = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    code_challenge_method: "S256",
    code_challenge: challenge,
    state,
  });
  return `${AUTH}/oauth/authorize?${q}`;
}

async function tokenRequest(
  fetchImpl: Fetch,
  clientId: string,
  clientSecret: string,
  form: Record<string, string>,
): Promise<Token> {
  const res = await fetchImpl(`${AUTH}/oauth/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
    },
    body: new URLSearchParams(form),
    // Well under the 60-second refresh lock in db.ts, so a slow refresh can't overlap another.
    signal: AbortSignal.timeout(15_000),
  });
  return check<Token>(res);
}

export function exchangeCode(
  fetchImpl: Fetch,
  clientId: string,
  clientSecret: string,
  code: string,
  verifier: string,
  redirectUri: string,
): Promise<Token> {
  return tokenRequest(fetchImpl, clientId, clientSecret, {
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
}

export function refreshToken(
  fetchImpl: Fetch,
  clientId: string,
  clientSecret: string,
  refresh: string,
): Promise<Token> {
  return tokenRequest(fetchImpl, clientId, clientSecret, { grant_type: "refresh_token", refresh_token: refresh });
}

export async function revokeToken(
  fetchImpl: Fetch,
  clientId: string,
  clientSecret: string,
  token: string,
): Promise<void> {
  // Best effort: disconnecting must still delete our copy if Calendly is unreachable.
  await fetchImpl(`${AUTH}/oauth/revoke`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, token }),
  });
}

export class Calendly {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await this.fetchImpl(path.startsWith("http") ? path : `${API}${path}`, {
      signal: AbortSignal.timeout(20_000),
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });
    return check<T>(res);
  }

  async me(): Promise<User> {
    return (await this.request<{ resource: User }>("/users/me")).resource;
  }

  async eventTypes(userUri: string): Promise<EventType[]> {
    const out: EventType[] = [];
    let token: string | null = null;
    for (let page = 0; page < 10; page++) {
      const q = new URLSearchParams({ user: userUri, count: "100" });
      if (token) q.set("page_token", token);
      const r: { collection: EventType[]; pagination: { next_page_token: string | null } } = await this.request(
        `/event_types?${q}`,
      );
      out.push(...r.collection);
      token = r.pagination.next_page_token;
      if (!token) break;
    }
    return out;
  }

  async eventType(uri: string): Promise<EventType> {
    if (!uri.startsWith(`${API}/event_types/`)) throw new Error("not an event type uri");
    return (await this.request<{ resource: EventType }>(uri)).resource;
  }

  async availableTimes(eventTypeUri: string, fromMs: number, toMs: number, includeUnavailable: boolean): Promise<Slot[]> {
    const q = new URLSearchParams({
      event_type: eventTypeUri,
      start_time: new Date(fromMs).toISOString(),
      end_time: new Date(toMs).toISOString(),
    });
    if (includeUnavailable) q.set("include_unavailable", "true");
    const r = await this.request<{
      collection: Array<{ status: string; start_time: string; unavailability_reasons?: Array<{ code: string }> }>;
    }>(`/event_type_available_times?${q}`);
    return r.collection.map((s) => ({
      startMs: Date.parse(s.start_time),
      available: s.status === "available",
      reasons: (s.unavailability_reasons ?? []).map((u) => u.code),
    }));
  }

  async createInvitee(body: InviteeRequest): Promise<Invitee> {
    return (await this.request<{ resource: Invitee }>("/invitees", { method: "POST", body: JSON.stringify(body) }))
      .resource;
  }

  async cancelEvent(eventUri: string, reason: string): Promise<void> {
    if (!eventUri.startsWith(`${API}/scheduled_events/`)) throw new Error("not a scheduled event uri");
    try {
      await this.request(`${eventUri}/cancellation`, { method: "POST", body: JSON.stringify({ reason }) });
    } catch (e) {
      // Already canceled elsewhere: nothing left to do.
      if (e instanceof CalendlyError && (e.status === 403 || e.status === 404)) {
        const msg = CalendlyError.summary(e.body).toLowerCase();
        if (msg.includes("cancel")) return;
      }
      throw e;
    }
  }
}
