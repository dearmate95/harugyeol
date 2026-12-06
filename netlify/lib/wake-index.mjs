import { getStore } from '@netlify/blobs';

// The minute timer checks these small, anonymous hints first so that Postgres can sleep.
// Each UTC weekly slot holds its exact date. Old dates cannot wake the database, and
// the four-day lookahead never collides with the same weekday in the following week.
const minuteMs = 60_000;
const activationKey = 'configured';
const wakeStore = () => getStore({ name: 'harugyeol-wake-v1', consistency: 'strong' });

function slot(date) {
  const iso = date.toISOString();
  return {
    hour: `slots/${date.getUTCDay()}/${iso.slice(11, 13)}/`,
    minute: iso.slice(14, 16),
    stamp: iso.slice(0, 16),
  };
}

async function writeUpcoming(db, store, schedules, now) {
  if (!schedules.length) return;
  // Use the same PostgreSQL time-zone conversion as the sender, including DST transitions.
  const instants = await db.sql`
    SELECT DISTINCT ((local_date.first_day + days.n + settings.time::time)
                        AT TIME ZONE settings.zone) AS due_at
    FROM jsonb_to_recordset(${JSON.stringify(schedules)}::jsonb) AS settings(time text, zone text)
    CROSS JOIN LATERAL (
      SELECT (${now.toISOString()}::timestamptz AT TIME ZONE settings.zone)::date AS first_day
    ) local_date
    CROSS JOIN generate_series(0, 3) AS days(n)
  `;
  for (let offset = 0; offset < instants.length; offset += 16) {
    await Promise.all(instants.slice(offset, offset + 16).map(({ due_at }) => {
      const entry = slot(new Date(due_at));
      return store.set(entry.hour + entry.minute, entry.stamp);
    }));
  }
}

export async function primeReminderWake(db, time, timeZone, now = new Date(), store = wakeStore()) {
  await writeUpcoming(db, store, [{ time, zone: timeZone }], now);
  await store.set(activationKey, '1', { onlyIfNew: true });
}

export async function refreshWakeIndex(db, now, store = wakeStore()) {
  if (!(await store.getMetadata(activationKey))) return;
  const schedules = await db.sql`
    SELECT DISTINCT local_time::text AS time, time_zone AS zone FROM diary_reminders
  `;
  await writeUpcoming(db, store, schedules, now);
}

export async function shouldCheckReminders(now, store = wakeStore()) {
  const hours = new Map();
  // Check the same five-minute window as the SQL dispatcher, including across midnight.
  for (let elapsed = 0; elapsed < 5; elapsed++) {
    const entry = slot(new Date(now.getTime() - elapsed * minuteMs));
    if (!hours.has(entry.hour)) hours.set(entry.hour, new Map());
    hours.get(entry.hour).set(entry.hour + entry.minute, entry.stamp);
  }
  for (const [prefix, possible] of hours) {
    // At most 60 slots in one hour. Usually the directory is empty.
    const { blobs } = await store.list({ prefix });
    const candidates = blobs.filter(({ key }) => possible.has(key));
    const matches = await Promise.all(candidates.map(async ({ key }) =>
      await store.get(key) === possible.get(key)));
    if (matches.some(Boolean)) return true;
  }
  return false;
}
