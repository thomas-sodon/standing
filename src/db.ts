// Database access. Uses only the D1 methods that the test shim also provides.

import { iso } from "./time";
import { decrypt, encrypt } from "./crypto";
import { CalendlyError, refreshToken, type Fetch, type Token } from "./calendly";

export interface Env {
  DB: D1Database;
  BASE_URL: string;
  CALENDLY_CLIENT_ID: string;
  CALENDLY_CLIENT_SECRET: string;
  TOKEN_KEY: string;
  SESSION_SECRET: string;
}

export interface OwnerRow {
  id: string;
  calendly_user_uri: string;
  name: string;
  email: string;
  timezone: string;
  access_enc: string;
  refresh_enc: string;
  access_expires_at: number;
  next_attempt_at: number;
  rate_backoff: number;
  refresh_lock_until: number;
}

export interface LinkRow {
  id: string;
  owner_id: string;
  event_type_uri: string;
  event_type_name: string;
  max_sessions: number;
  allow_biweekly: number;
  active: number;
  created_at: number;
}

export interface SeriesRow {
  id: string;
  link_id: string;
  owner_id: string;
  manage_hash: string;
  invitee_name: string;
  invitee_email: string;
  invitee_timezone: string;
  request_json: string;
  created_at: number;
  purge_after: number;
  canceled_at: number | null;
}

export interface BookingRow {
  id: string;
  series_id: string;
  owner_id: string;
  start_time: string;
  end_time: string;
  status: "pending" | "booking" | "booked" | "failed" | "canceled";
  event_uri: string | null;
  invitee_uri: string | null;
  error: string | null;
  attempts: number;
  updated_at: number;
}

export async function upsertOwner(
  env: Env,
  id: string,
  user: { uri: string; name: string; email: string; timezone: string },
  token: Token,
  nowMs: number,
): Promise<string> {
  const access = await encrypt(env.TOKEN_KEY, token.access_token);
  const refresh = await encrypt(env.TOKEN_KEY, token.refresh_token);
  const expires = nowMs + token.expires_in * 1000;
  const existing = await env.DB.prepare("SELECT id FROM owners WHERE calendly_user_uri = ?")
    .bind(user.uri)
    .first<{ id: string }>();
  if (existing) {
    await env.DB.prepare(
      "UPDATE owners SET name = ?, email = ?, timezone = ?, access_enc = ?, refresh_enc = ?, access_expires_at = ?, next_attempt_at = 0, updated_at = ? WHERE id = ?",
    )
      .bind(user.name, user.email, user.timezone, access, refresh, expires, nowMs, existing.id)
      .run();
    return existing.id;
  }
  await env.DB.prepare(
    "INSERT INTO owners (id, calendly_user_uri, name, email, timezone, access_enc, refresh_enc, access_expires_at, next_attempt_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)",
  )
    .bind(id, user.uri, user.name, user.email, user.timezone, access, refresh, expires, nowMs, nowMs)
    .run();
  return id;
}

export function getOwner(env: Env, id: string): Promise<OwnerRow | null> {
  return env.DB.prepare("SELECT * FROM owners WHERE id = ?").bind(id).first<OwnerRow>();
}

/**
 * A usable access token, refreshing it (and saving the new pair) when it is about to
 * expire. Calendly's refresh tokens work once, so only one request refreshes at a time;
 * any other waits for the new token instead of spending the old one.
 */
export async function accessToken(env: Env, owner: OwnerRow, fetchImpl: Fetch, nowMs: number): Promise<string> {
  if (owner.access_expires_at - nowMs > 5 * 60 * 1000) return decrypt(env.TOKEN_KEY, owner.access_enc);
  // The lock uses the real clock: callers like the booking job pass a time from the
  // start of their run, which can be minutes old by now.
  const lockUntil = Date.now() + 60_000;
  const claim = await env.DB.prepare(
    "UPDATE owners SET refresh_lock_until = ? WHERE id = ? AND refresh_enc = ? AND refresh_lock_until < ?",
  )
    .bind(lockUntil, owner.id, owner.refresh_enc, Date.now())
    .run();
  if (!claim.meta.changes) return waitForRefresh(env, owner);
  const releaseLock = () =>
    env.DB.prepare("UPDATE owners SET refresh_lock_until = 0 WHERE id = ? AND refresh_lock_until = ?").bind(owner.id, lockUntil).run();

  const refresh = await decrypt(env.TOKEN_KEY, owner.refresh_enc);
  let token: Token;
  try {
    token = await refreshToken(fetchImpl, env.CALENDLY_CLIENT_ID, env.CALENDLY_CLIENT_SECRET, refresh);
  } catch (e) {
    await releaseLock();
    if (e instanceof CalendlyError && (e.status === 400 || e.status === 401)) {
      // If someone else managed to refresh anyway, their saved token is good.
      const fresh = await getOwner(env, owner.id);
      if (fresh && fresh.refresh_enc !== owner.refresh_enc) {
        Object.assign(owner, fresh);
        return decrypt(env.TOKEN_KEY, fresh.access_enc);
      }
      throw new CalendlyError(401, { message: "refresh token rejected" }, null);
    }
    throw e;
  }
  const access_enc = await encrypt(env.TOKEN_KEY, token.access_token);
  const refresh_enc = await encrypt(env.TOKEN_KEY, token.refresh_token);
  const expires = nowMs + token.expires_in * 1000;
  await env.DB.prepare(
    "UPDATE owners SET access_enc = ?, refresh_enc = ?, access_expires_at = ?, refresh_lock_until = 0, updated_at = ? WHERE id = ?",
  )
    .bind(access_enc, refresh_enc, expires, nowMs, owner.id)
    .run();
  owner.access_enc = access_enc;
  owner.refresh_enc = refresh_enc;
  owner.access_expires_at = expires;
  return token.access_token;
}

/** Another request holds the refresh: wait up to about 6 seconds for its new token. */
async function waitForRefresh(env: Env, owner: OwnerRow): Promise<string> {
  for (let i = 0; i < 24; i++) {
    const fresh = await getOwner(env, owner.id);
    if (!fresh) break;
    if (fresh.refresh_enc !== owner.refresh_enc) {
      Object.assign(owner, fresh);
      return decrypt(env.TOKEN_KEY, fresh.access_enc);
    }
    if (fresh.refresh_lock_until === 0) break; // the other refresh failed
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new CalendlyError(503, { message: "Calendly sign-in is being renewed. Please try again in a moment." }, 5);
}

export async function deleteOwner(env: Env, ownerId: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM bookings WHERE owner_id = ?").bind(ownerId),
    env.DB.prepare("DELETE FROM series WHERE owner_id = ?").bind(ownerId),
    env.DB.prepare("DELETE FROM links WHERE owner_id = ?").bind(ownerId),
    env.DB.prepare("DELETE FROM owners WHERE id = ?").bind(ownerId),
  ]);
}

export async function listLinks(env: Env, ownerId: string): Promise<LinkRow[]> {
  const r = await env.DB.prepare("SELECT * FROM links WHERE owner_id = ? AND active = 1 ORDER BY created_at")
    .bind(ownerId)
    .all<LinkRow>();
  return r.results;
}

export function getLink(env: Env, id: string): Promise<LinkRow | null> {
  return env.DB.prepare("SELECT * FROM links WHERE id = ? AND active = 1").bind(id).first<LinkRow>();
}

export function getSeries(env: Env, id: string): Promise<SeriesRow | null> {
  return env.DB.prepare("SELECT * FROM series WHERE id = ?").bind(id).first<SeriesRow>();
}

export async function seriesBookings(env: Env, seriesId: string): Promise<BookingRow[]> {
  const r = await env.DB.prepare("SELECT * FROM bookings WHERE series_id = ? ORDER BY start_time")
    .bind(seriesId)
    .all<BookingRow>();
  return r.results;
}

export async function countRecentSeries(env: Env, linkId: string, sinceMs: number): Promise<number> {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM series WHERE link_id = ? AND created_at > ?")
    .bind(linkId, sinceMs)
    .first<{ n: number }>();
  return r?.n ?? 0;
}

export interface Held {
  startMs: number;
  endMs: number;
}

/** Sessions this owner's clients have queued that Calendly hasn't booked yet, overlapping [fromMs, toMs). */
export async function heldRanges(env: Env, ownerId: string, fromMs: number, toMs: number): Promise<Held[]> {
  const r = await env.DB.prepare(
    "SELECT start_time, end_time FROM bookings WHERE owner_id = ? AND status IN ('pending', 'booking') AND start_time < ? AND end_time > ?",
  )
    .bind(ownerId, iso(toMs), iso(fromMs))
    .all<{ start_time: string; end_time: string }>();
  return r.results.map((x) => ({ startMs: Date.parse(x.start_time), endMs: Date.parse(x.end_time) }));
}

export async function countPending(env: Env, ownerId: string): Promise<number> {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM bookings WHERE owner_id = ? AND status = 'pending'")
    .bind(ownerId)
    .first<{ n: number }>();
  return r?.n ?? 0;
}

export async function updateBooking(
  env: Env,
  id: string,
  fields: Partial<Pick<BookingRow, "status" | "event_uri" | "invitee_uri" | "error" | "attempts">>,
  nowMs: number,
): Promise<void> {
  const keys = Object.keys(fields) as Array<keyof typeof fields>;
  const sets = keys.map((k) => `${k} = ?`).join(", ");
  await env.DB.prepare(`UPDATE bookings SET ${sets}, updated_at = ? WHERE id = ?`)
    .bind(...keys.map((k) => fields[k] ?? null), nowMs, id)
    .run();
}

/** Forget finished series after their last session plus 30 days. */
export async function purgeOld(env: Env, nowMs: number): Promise<void> {
  await env.DB.prepare(
    "DELETE FROM bookings WHERE series_id IN (SELECT id FROM series WHERE purge_after < ?)",
  )
    .bind(nowMs)
    .run();
  await env.DB.prepare("DELETE FROM series WHERE purge_after < ?").bind(nowMs).run();
}
