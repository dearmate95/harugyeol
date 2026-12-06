import { getDatabase } from '@netlify/database';
import { deviceHash, getVapidKeys, readSchedule, removeSchedule, saveSchedule, validSubscription, validTimeZone } from '../lib/reminders.mjs';

export const config = {
  path: '/api/reminders',
  rateLimit: { action: 'rate_limit', aggregateBy: ['ip', 'domain'], windowSize: 60, windowLimit: 30 },
};

const MAX_BYTES = 8192;
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

function error(status, code) {
  return Response.json({ error: code }, { status, headers });
}

async function readInput(request) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return error(415, 'json_required');
  }
  if (Number(request.headers.get('content-length')) > MAX_BYTES) return error(413, 'too_large');
  const reader = request.body?.getReader();
  if (!reader) return error(400, 'invalid_body');
  try {
    const chunks = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BYTES) {
        await reader.cancel();
        return error(413, 'too_large');
      }
      chunks.push(value);
    }
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, length)));
    return body && typeof body === 'object' && !Array.isArray(body) ? body : error(400, 'invalid_body');
  } catch {
    return error(400, 'invalid_body');
  } finally {
    reader.releaseLock();
  }
}

let database;
function siteDatabase() {
  if (!database) {
    database = getDatabase();
    // pg replaces idle connections; an unhandled pool error could otherwise expose client details.
    database.pool.on('error', () => console.warn('Reminder database connection closed.'));
  }
  return database;
}

export default async function reminders(request, context) {
  try {
    if (request.method === 'GET') {
      const deviceKey = request.headers.get('X-Harugyeol-Device');
      const hash = deviceHash(deviceKey);
      if (deviceKey !== null && !hash) return error(400, 'invalid_device');
      const db = siteDatabase();
      const { publicKey } = await getVapidKeys(db);
      const reminder = hash ? await readSchedule(db, hash) : null;
      return Response.json({ publicKey, reminder }, { headers });
    }
    if (!['PUT', 'DELETE'].includes(request.method)) {
      return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET, PUT, DELETE' } });
    }
    if (request.headers.get('origin') !== new URL(request.url).origin) return error(403, 'origin');
    const deployContext = context?.deploy?.context;
    if (deployContext && !['production', 'dev'].includes(deployContext)) return error(403, 'preview');
    const body = await readInput(request);
    if (body instanceof Response) return body;
    const hash = deviceHash(body.deviceKey);
    if (!hash) return error(400, 'invalid_device');
    if (request.method === 'DELETE') {
      await removeSchedule(siteDatabase(), hash);
    } else {
      const subscription = validSubscription(body.subscription);
      const zone = validTimeZone(body.timeZone);
      if (!subscription || !zone || typeof body.time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(body.time)) {
        return error(400, 'invalid_reminder');
      }
      const saved = await saveSchedule(siteDatabase(), hash, subscription, body.time, zone);
      if (!saved) return error(409, 'subscription_in_use');
    }
    return new Response(null, { status: 204, headers });
  } catch (failure) {
    if (failure?.code === '23505' || failure?.cause?.code === '23505') return error(409, 'subscription_in_use');
    // SQL/transport errors may contain device secrets. Keep them out of responses and logs.
    return error(503, 'temporarily_unavailable');
  }
}
