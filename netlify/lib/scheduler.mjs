import { randomUUID } from "node:crypto";
import { generateRequestDetails } from "web-push";
import { getVapidKeys, validSubscription } from "./reminders.mjs";

const BATCH_SIZE = 8;
const MAX_BATCHES = 8;
const MAX_JOB_MS = 17_000;
const CATCH_UP_MINUTES = 5;
const CONTACT = "https://woven-days.netlify.app/";

// A local calendar date identifies an occurrence, including across midnight and DST.
// PostgreSQL maps a missing time forward through the gap and a repeated time to its later occurrence.
async function selectedReminders(db, now) {
  const current = now.toISOString();
  return await db.sql`
    SELECT r.device_hash, r.schedule_version, occurrence.day::text AS due_day, timing.due_at
    FROM diary_reminders r
    CROSS JOIN LATERAL (
      SELECT ((${current}::timestamptz AT TIME ZONE r.time_zone)
                - (r.local_time - TIME '00:00'))::date AS day
    ) occurrence
    CROSS JOIN LATERAL (
      SELECT (occurrence.day + r.local_time) AT TIME ZONE r.time_zone AS due_at
    ) timing
    WHERE timing.due_at <= ${current}::timestamptz
      AND timing.due_at > ${current}::timestamptz - (${CATCH_UP_MINUTES} * INTERVAL '1 minute')
      AND r.updated_at <= timing.due_at
      AND (r.last_sent_date IS NULL OR r.last_sent_date < occurrence.day)
      AND (r.retry_after IS NULL OR r.retry_after <= ${current}::timestamptz)
    ORDER BY timing.due_at, r.device_hash
    LIMIT ${BATCH_SIZE}
  `;
}

async function claimReminder(db, candidate, token, now) {
  // Mark the day before contacting the provider. A timeout or lost response may
  // already have delivered the push, so an ambiguous outcome stays claimed.
  const rows = await db.sql`
    UPDATE diary_reminders
    SET last_sent_date = ${candidate.due_day}::date, lease_token = ${token}::uuid, retry_after = NULL
    WHERE device_hash = ${candidate.device_hash} AND schedule_version = ${candidate.schedule_version}
      AND updated_at <= ${candidate.due_at}::timestamptz
      AND (last_sent_date IS NULL OR last_sent_date < ${candidate.due_day}::date)
      AND (retry_after IS NULL OR retry_after <= ${now.toISOString()}::timestamptz)
    RETURNING subscription
  `;
  return rows[0];
}

export async function sendPush(subscription, keys, { transport = fetch } = {}) {
  // Revalidate persisted push endpoints at the point of delivery; never follow redirects.
  const target = validSubscription(subscription);
  if (!target) return { status: 410, retryAfter: null };
  const request = generateRequestDetails(target, "daily-reminder", {
    TTL: 30 * 60,
    urgency: "high",
    topic: "harugyeol-daily-reminder",
    vapidDetails: { subject: CONTACT, publicKey: keys.publicKey, privateKey: keys.privateKey },
  });
  const response = await transport(request.endpoint, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    redirect: "manual",
    signal: AbortSignal.timeout(4_000),
  });
  const result = { status: response.status, retryAfter: response.headers.get("retry-after") };
  await response.body?.cancel();
  return result;
}

function retryTime(header, now) {
  let delay = 60_000;
  if (header) {
    const duration = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now.getTime();
    if (Number.isFinite(duration)) delay = Math.max(delay, duration);
  }
  return new Date(now.getTime() + Math.min(delay, 7 * 24 * 60 * 60 * 1000)).toISOString();
}

async function dispatch(db, candidate, keys, clock, deliver) {
  const token = randomUUID();
  const claimed = await claimReminder(db, candidate, token, clock());
  if (!claimed) return "skipped";

  let result;
  try {
    result = await deliver(claimed.subscription, keys);
  } catch {
    return "unconfirmed";
  }
  if (result.status >= 200 && result.status < 300) return "accepted";

  // Token checks keep a delayed response from affecting a later edit or a replacement subscription.
  if (result.status === 404 || result.status === 410) {
    await db.sql`
      DELETE FROM diary_reminders
      WHERE device_hash = ${candidate.device_hash} AND schedule_version = ${candidate.schedule_version}
        AND lease_token = ${token}::uuid
    `;
    return "expired";
  }
  if (result.status === 429 || (result.status >= 500 && result.status < 600)) {
    await db.sql`
      UPDATE diary_reminders SET last_sent_date = NULL, lease_token = NULL,
        retry_after = ${retryTime(result.retryAfter, clock())}::timestamptz
      WHERE device_hash = ${candidate.device_hash} AND schedule_version = ${candidate.schedule_version}
        AND lease_token = ${token}::uuid
    `;
    return "deferred";
  }
  return "rejected";
}

export async function runDueReminders(db, { clock = () => new Date(), deliver = sendPush, getKeys = getVapidKeys } = {}) {
  const started = performance.now();
  const totals = { accepted: 0, skipped: 0, expired: 0, deferred: 0, rejected: 0, unconfirmed: 0 };
  let keys;
  for (let batch = 0; batch < MAX_BATCHES && performance.now() - started < MAX_JOB_MS; batch++) {
    const candidates = await selectedReminders(db, clock());
    if (!candidates.length) break;
    keys ??= await getKeys(db);
    const outcomes = await Promise.all(candidates.map((candidate) => dispatch(db, candidate, keys, clock, deliver)));
    for (const name of outcomes) totals[name]++;
    if (candidates.length < BATCH_SIZE) break;
  }
  return totals;
}
