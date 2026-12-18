// Turns pending sessions into Calendly bookings, a few at a time, within Calendly's limits.

import { Calendly, CalendlyError, type Fetch, type InviteeRequest } from "./calendly";
import { accessToken, getOwner, updateBooking, type BookingRow, type Env } from "./db";

/** Calendly allows 10 bookings a minute on paid plans; leave room for retries. */
export const PER_OWNER_PER_RUN = 8;

export interface RunResult {
  booked: number;
  failed: number;
  deferred: boolean;
}

export async function bookPendingForOwner(
  env: Env,
  ownerId: string,
  fetchImpl: Fetch,
  nowMs: number,
  limit = PER_OWNER_PER_RUN,
): Promise<RunResult> {
  const result: RunResult = { booked: 0, failed: 0, deferred: false };
  const owner = await getOwner(env, ownerId);
  if (!owner || owner.next_attempt_at > nowMs) return { ...result, deferred: true };

  const pending = (
    await env.DB.prepare(
      `SELECT b.*, s.request_json FROM bookings b JOIN series s ON s.id = b.series_id
       WHERE b.owner_id = ? AND b.status = 'pending' ORDER BY b.start_time LIMIT ?`,
    )
      .bind(ownerId, limit)
      .all<BookingRow & { request_json: string }>()
  ).results;
  if (pending.length === 0) return result;

  let client: Calendly;
  try {
    client = new Calendly(await accessToken(env, owner, fetchImpl, nowMs), fetchImpl);
  } catch (e) {
    await deferOwner(env, ownerId, nowMs, e instanceof CalendlyError && e.status === 401 ? 6 * 3600 : 300);
    return { ...result, deferred: true };
  }

  for (const b of pending) {
    if (Date.parse(b.start_time) <= nowMs) {
      await updateBooking(env, b.id, { status: "failed", error: "This time passed before it could be booked." }, nowMs);
      result.failed++;
      continue;
    }
    // Claim the session first, so a parallel run can never book it twice.
    const claim = await env.DB.prepare(
      "UPDATE bookings SET status = 'booking', updated_at = ? WHERE id = ? AND status = 'pending'",
    )
      .bind(nowMs, b.id)
      .run();
    if (!claim.meta.changes) continue;
    const template = JSON.parse(b.request_json) as Omit<InviteeRequest, "start_time">;
    try {
      const invitee = await client.createInvitee({ ...template, start_time: b.start_time });
      await updateBooking(env, b.id, { status: "booked", event_uri: invitee.event, invitee_uri: invitee.uri, error: null }, nowMs);
      result.booked++;
    } catch (e) {
      if (e instanceof CalendlyError && e.status === 429) {
        // Daily limits (Calendly's Free plan allows 5 a day) report a long reset time.
        await updateBooking(env, b.id, { status: "pending" }, nowMs);
        await deferOwner(env, ownerId, nowMs, Math.max(60, e.retryAfterSeconds ?? 60));
        result.deferred = true;
        break;
      }
      if (e instanceof CalendlyError && e.status === 401) {
        await updateBooking(env, b.id, { status: "pending" }, nowMs);
        await deferOwner(env, ownerId, nowMs, 6 * 3600);
        result.deferred = true;
        break;
      }
      // Anything else: Calendly refused (4xx) or we can't tell whether it booked (5xx,
      // network). Never retry blindly: a retry after an unseen success double-books.
      const message =
        e instanceof CalendlyError && e.status < 500
          ? e.userMessage
          : "Couldn't confirm this booking. Check your Calendly invites for this date.";
      await updateBooking(env, b.id, { status: "failed", error: message, attempts: b.attempts + 1 }, nowMs);
      result.failed++;
    }
  }
  return result;
}

async function deferOwner(env: Env, ownerId: string, nowMs: number, seconds: number): Promise<void> {
  await env.DB.prepare("UPDATE owners SET next_attempt_at = ? WHERE id = ?").bind(nowMs + seconds * 1000, ownerId).run();
}

/**
 * A run that died mid-booking leaves a session in 'booking'. Calendly may or may not have
 * booked it, so don't retry (that could double-book): ask the client to check instead.
 */
export async function releaseStuck(env: Env, nowMs: number): Promise<void> {
  await env.DB.prepare(
    "UPDATE bookings SET status = 'failed', error = ?, updated_at = ? WHERE status = 'booking' AND updated_at < ?",
  )
    .bind("Couldn't confirm this booking. Check your Calendly invites for this date.", nowMs, nowMs - 10 * 60 * 1000)
    .run();
}

/** The every-minute job: book for each owner who has sessions waiting. */
export async function runAll(env: Env, fetchImpl: Fetch, nowMs: number): Promise<number> {
  await releaseStuck(env, nowMs);
  const owners = (
    await env.DB.prepare(
      `SELECT DISTINCT b.owner_id AS id FROM bookings b JOIN owners o ON o.id = b.owner_id
       WHERE b.status = 'pending' AND o.next_attempt_at <= ? LIMIT 50`,
    )
      .bind(nowMs)
      .all<{ id: string }>()
  ).results;
  let booked = 0;
  for (const o of owners) booked += (await bookPendingForOwner(env, o.id, fetchImpl, nowMs)).booked;
  return booked;
}
