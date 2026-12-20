// Turns pending sessions into Calendly bookings, a few at a time, within Calendly's limits.

import { Calendly, CalendlyError, type Fetch, type Invitee, type InviteeRequest } from "./calendly";
import { accessToken, getOwner, updateBooking, type BookingRow, type Env } from "./db";
import { iso } from "./time";

const CHECK_CALENDLY = "Couldn't confirm this booking. Check your Calendly invites for this date.";
const MAX_BACKOFF = 6 * 3600;
/** Kept on a booked session whose series lost its text-reminder number. */
export const NO_TEXTS = "Booked without text reminders: Calendly didn't accept the phone number.";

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
       WHERE b.owner_id = ? AND b.status = 'pending' AND s.canceled_at IS NULL ORDER BY b.start_time LIMIT ?`,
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

  // Series whose text-reminder number Calendly refused during this run.
  const droppedNumber = new Set<string>();
  for (const b of pending) {
    if (Date.parse(b.start_time) <= nowMs) {
      await updateBooking(env, b.id, { status: "failed", error: "This time passed before it could be booked." }, nowMs);
      result.failed++;
      continue;
    }
    // Claim the session first, so a parallel run can never book it twice.
    const claim = await env.DB.prepare(
      `UPDATE bookings SET status = 'booking', updated_at = ? WHERE id = ? AND status = 'pending'
       AND NOT EXISTS (SELECT 1 FROM series WHERE series.id = bookings.series_id AND series.canceled_at IS NOT NULL)`,
    )
      .bind(nowMs, b.id)
      .run();
    if (!claim.meta.changes) continue;
    const template = JSON.parse(b.request_json) as Omit<InviteeRequest, "start_time">;
    if (droppedNumber.has(b.series_id)) delete template.invitee.text_reminder_number;
    try {
      let invitee: Invitee;
      let note: string | null = null;
      try {
        invitee = await client.createInvitee({ ...template, start_time: b.start_time });
      } catch (e) {
        if (!mayBeTheNumber(e, template)) throw e;
        // Calendly refused a booking that carried the optional text-reminder number. It
        // may have refused the number itself (its exact error for that is unknown), so try
        // once without it. A 400 or 403 means nothing was booked, so this can't double-book.
        // If the retry fails too, the number wasn't the problem: keep it and report that error.
        const { text_reminder_number: _number, ...noNumber } = template.invitee;
        const without = { ...template, invitee: noNumber };
        invitee = await client.createInvitee({ ...without, start_time: b.start_time });
        // Booked without the number: the session matters more than the texts, so book the
        // rest of the series without it too (saved below, once this booking is recorded).
        droppedNumber.add(b.series_id);
        note = NO_TEXTS;
      }
      await updateBooking(env, b.id, { status: "booked", event_uri: invitee.event, invitee_uri: invitee.uri, error: note }, nowMs);
      if (note === NO_TEXTS) {
        const { text_reminder_number: _number, ...noNumber } = template.invitee;
        // If this save fails, a later run just repeats the retry without the number.
        await env.DB.prepare("UPDATE series SET request_json = ? WHERE id = ?")
          .bind(JSON.stringify({ ...template, invitee: noNumber }), b.series_id)
          .run()
          .catch(() => undefined);
      }
      result.booked++;
      if (owner.rate_backoff > 0) {
        // Booking works again: start the rate-limit wait from the bottom next time.
        await env.DB.prepare("UPDATE owners SET rate_backoff = 0 WHERE id = ?").bind(ownerId).run();
        owner.rate_backoff = 0;
      }
      // The client may have canceled the series while this one was being booked.
      if (await seriesCanceled(env, b.series_id)) {
        try {
          await client.cancelEvent(invitee.event, "Canceled by the client through Standing");
          await updateBooking(env, b.id, { status: "canceled" }, nowMs);
        } catch {
          await updateBooking(env, b.id, { error: "Couldn't cancel this one; use the link in its Calendly email." }, nowMs);
        }
      }
    } catch (e) {
      if (e instanceof CalendlyError && (e.status === 429 || e.status === 401)) {
        await release(env, b.id, nowMs);
        let wait: number;
        if (e.status === 401) {
          wait = MAX_BACKOFF;
        } else if (e.retryAfterSeconds !== null) {
          wait = Math.max(60, e.retryAfterSeconds);
        } else {
          // No hint: hourly and daily limits (5 a day on Calendly's Free plan) can last
          // hours, so wait longer each time: 1 min, 4 min, 16 min, ~1 h, then 6 h.
          wait = Math.min(MAX_BACKOFF, Math.max(60, owner.rate_backoff * 4));
          await env.DB.prepare("UPDATE owners SET rate_backoff = ? WHERE id = ?").bind(wait, ownerId).run();
        }
        await deferOwner(env, ownerId, nowMs, wait);
        result.deferred = true;
        break;
      }
      // Anything else: Calendly refused (4xx) or we can't tell whether it booked (5xx,
      // network). Never retry blindly: a retry after an unseen success double-books.
      const message =
        e instanceof CalendlyError && e.status < 500
          ? e.userMessage
          : CHECK_CALENDLY;
      await updateBooking(env, b.id, { status: "failed", error: message, attempts: b.attempts + 1 }, nowMs);
      result.failed++;
    }
  }
  return result;
}

/**
 * Could the text-reminder number be why Calendly refused this booking? Calendly's docs don't
 * say what it returns for a number it won't take, or for a plan or event type without texts,
 * so don't rely on the error naming the field: any 400 or 403 on a booking with a number counts.
 */
function mayBeTheNumber(e: unknown, template: Omit<InviteeRequest, "start_time">): boolean {
  return (
    !!template.invitee.text_reminder_number &&
    e instanceof CalendlyError &&
    (e.status === 400 || e.status === 403)
  );
}

async function seriesCanceled(env: Env, seriesId: string): Promise<boolean> {
  const r = await env.DB.prepare("SELECT canceled_at FROM series WHERE id = ?").bind(seriesId).first<{ canceled_at: number | null }>();
  return !r || r.canceled_at !== null;
}

/** Give a claimed session back, unless its series was canceled meanwhile. */
async function release(env: Env, bookingId: string, nowMs: number): Promise<void> {
  await env.DB.prepare(
    `UPDATE bookings SET updated_at = ?, status = CASE
       WHEN (SELECT canceled_at FROM series WHERE series.id = bookings.series_id) IS NULL THEN 'pending' ELSE 'canceled' END
     WHERE id = ? AND status = 'booking'`,
  )
    .bind(nowMs, bookingId)
    .run();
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
    .bind(CHECK_CALENDLY, nowMs, nowMs - 10 * 60 * 1000)
    .run();
  // Sessions whose time came while waiting (rate limits, or an owner whose Calendly
  // connection stopped working) can't be booked any more.
  await env.DB.prepare(
    `UPDATE bookings SET updated_at = ?,
       status = CASE WHEN (SELECT canceled_at FROM series WHERE series.id = bookings.series_id) IS NULL THEN 'failed' ELSE 'canceled' END,
       error = CASE WHEN (SELECT canceled_at FROM series WHERE series.id = bookings.series_id) IS NULL THEN ? ELSE NULL END
     WHERE status = 'pending' AND start_time <= ?`,
  )
    .bind(nowMs, "This time passed before it could be booked.", iso(nowMs))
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
