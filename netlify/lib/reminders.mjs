import { createHash, ECDH } from 'node:crypto';
import { generateVAPIDKeys } from 'web-push';
import { primeReminderWake } from './wake-index.mjs';

function decodeBase64Url(value, size) {
  if (typeof value !== 'string' || value.length !== Math.ceil(size * 4 / 3)) return null;
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length === size && bytes.toString('base64url') === value ? bytes : null;
}

export function deviceHash(value) {
  return decodeBase64Url(value, 32) ? digest(value) : null;
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function pushEndpoint(value) {
  if (typeof value !== 'string' || value.length > 4096 || !value.startsWith('https://')) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return null;

  const host = url.hostname;
  const path = url.pathname;
  // Only browser push services can become delivery destinations.
  // Chromium's beta and unbranded builds may use Google's alternate push service.
  // These exact hosts and prefixes come from Chromium's push_messaging_constants.cc.
  const supported = (host === 'fcm.googleapis.com' && /^\/(?:fcm\/send|(?:preprod\/)?wp)\/[^/]/.test(path))
    || (host === 'jmt17.google.com' && /^\/fcm\/send\/[^/]/.test(path))
    || ((host === 'push.services.mozilla.com' || host.endsWith('.push.services.mozilla.com')) && path.startsWith('/wpush/'))
    || (host.endsWith('.push.apple.com') && path.length > 1)
    || (host.endsWith('.notify.windows.com') && path.startsWith('/w/'));
  return supported ? url.href : null;
}

export function validSubscription(value) {
  const endpoint = pushEndpoint(value?.endpoint);
  const publicKey = decodeBase64Url(value?.keys?.p256dh, 65);
  if (!endpoint || publicKey?.[0] !== 4 || !decodeBase64Url(value?.keys?.auth, 16)) return null;
  try {
    ECDH.convertKey(publicKey, 'prime256v1');
  } catch {
    return null;
  }
  return { endpoint, keys: { p256dh: value.keys.p256dh, auth: value.keys.auth } };
}

export function validTimeZone(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_+\-/]{0,89}$/.test(value)) return null;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export async function getVapidKeys(db) {
  const existing = await db.sql`SELECT public_key, private_key FROM diary_push_keys WHERE singleton`;
  if (existing.length) {
    return { publicKey: existing[0].public_key, privateKey: existing[0].private_key };
  }
  const candidate = generateVAPIDKeys();
  // Concurrent first launches must all subscribe with the same public key.
  await db.sql`
    INSERT INTO diary_push_keys (public_key, private_key)
    VALUES (${candidate.publicKey}, ${candidate.privateKey})
    ON CONFLICT (singleton) DO NOTHING
  `;
  const [stored] = await db.sql`SELECT public_key, private_key FROM diary_push_keys WHERE singleton`;
  return { publicKey: stored.public_key, privateKey: stored.private_key };
}

export async function readSchedule(db, hash) {
  const [row] = await db.sql`
    SELECT to_char(local_time, 'HH24:MI') AS time, time_zone AS "timeZone"
    FROM diary_reminders WHERE device_hash = ${hash}
  `;
  return row ?? null;
}

export async function saveSchedule(db, hash, subscription, time, timeZone) {
  const endpointHash = digest(subscription.endpoint);
  const conflict = await db.sql`SELECT 1 FROM diary_reminders WHERE endpoint_hash = ${endpointHash} AND device_hash <> ${hash}`;
  if (conflict.length) return false;
  // Publish wake hints before committing. If storage is down the client can safely retry.
  await primeReminderWake(db, time, timeZone);
  await db.sql`
    INSERT INTO diary_reminders (device_hash, endpoint_hash, subscription, local_time, time_zone)
    VALUES (${hash}, ${endpointHash}, ${JSON.stringify(subscription)}::jsonb, ${time}::time, ${timeZone})
    ON CONFLICT (device_hash) DO UPDATE SET
      endpoint_hash = EXCLUDED.endpoint_hash, subscription = EXCLUDED.subscription,
      local_time = EXCLUDED.local_time, time_zone = EXCLUDED.time_zone, updated_at = now(),
      last_sent_date = CASE
        WHEN (diary_reminders.local_time, diary_reminders.time_zone)
          IS DISTINCT FROM (EXCLUDED.local_time, EXCLUDED.time_zone) THEN NULL
        ELSE diary_reminders.last_sent_date END,
      schedule_version = diary_reminders.schedule_version + 1, lease_token = NULL, retry_after = NULL
    WHERE (diary_reminders.subscription, diary_reminders.local_time, diary_reminders.time_zone)
      IS DISTINCT FROM (EXCLUDED.subscription, EXCLUDED.local_time, EXCLUDED.time_zone)
  `;
  return true;
}

export async function removeSchedule(db, hash) {
  await db.sql`DELETE FROM diary_reminders WHERE device_hash = ${hash}`;
}
