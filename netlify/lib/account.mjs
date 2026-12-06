import { createHash } from 'node:crypto';
import { getDatabase } from '@netlify/database';
import { digestPattern, validManifest } from './account-manifest.mjs';

const documentLimit = 4.5 * 1024 * 1024;
const partLimit = 2 * 1024 * 1024;
const headers = {
  'Cache-Control': 'private, no-store',
  'Netlify-CDN-Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  Vary: 'Cookie, Authorization, X-Harugyeol-Account',
};

let database;
export function siteDatabase() {
  if (!database) {
    database = getDatabase();
    // Do not pass pool errors to the logger: they can contain connection details.
    database.pool.on('error', () => {});
  }
  return database;
}

export class AccountError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

export function json(value, status = 200) {
  return Response.json(value, {status, headers});
}

export async function readBytes(request, limit, mediaType) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== mediaType) {
    throw new AccountError(415, 'content_type');
  }
  if (Number(request.headers.get('content-length')) > limit) throw new AccountError(413, 'too_large');
  const reader = request.body?.getReader();
  if (!reader) throw new AccountError(400, 'invalid_body');
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new AccountError(413, 'too_large');
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, size);
  } finally {
    reader.releaseLock();
  }
}

async function saveManifest(db, userId, baseRevision, data) {
  const client = await db.pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    await client.query('INSERT INTO diary_account_data (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);
    const {rows: [current]} = await client.query(
      'SELECT revision FROM diary_account_data WHERE user_id = $1 FOR UPDATE', [userId]);
    if (current.revision !== baseRevision) throw new AccountError(409, 'revision_conflict');

    const hashes = [...new Set(data.originals.flatMap(file => file.chunks))];
    if (hashes.length) {
      const {rows} = await client.query(
        'SELECT digest, octet_length(content) AS size FROM diary_account_photo_parts ' +
        'WHERE user_id = $1 AND digest = ANY($2::text[]) FOR UPDATE', [userId, hashes]);
      if (rows.length !== hashes.length) throw new AccountError(422, 'photo_parts_missing');
      const sizes = new Map(rows.map(row => [row.digest, row.size]));
      if (data.originals.some(file => file.chunks.reduce((total, hash) => total + sizes.get(hash), 0) !== file.size)) {
        throw new AccountError(422, 'invalid_photo_parts');
      }
      await client.query(
        'UPDATE diary_account_photo_parts SET referenced = true WHERE user_id = $1 AND NOT referenced ' +
        'AND digest = ANY($2::text[])', [userId, hashes]);
    }
    // Remove parts released by this revision. Recent staged parts might still belong to another upload.
    await client.query(
      'DELETE FROM diary_account_photo_parts WHERE user_id = $1 AND NOT (digest = ANY($2::text[])) ' +
      "AND (referenced OR touched_at < now() - interval '7 days')", [userId, hashes]);
    const {rows: [updated]} = await client.query(
      'UPDATE diary_account_data SET document = $2, revision = revision + 1 WHERE user_id = $1 RETURNING revision',
      [userId, JSON.stringify(data)]);
    await client.query('COMMIT');
    return updated.revision;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { discard = true; }
    throw error;
  } finally {
    client.release(discard);
  }
}

async function accountData(request, userId, db) {
  if (request.method === 'GET') {
    const {rows: [row]} = await db.pool.query(
      'SELECT revision, document FROM diary_account_data WHERE user_id = $1', [userId]);
    return json({userId, revision: row?.revision || 0, data: row?.document ? JSON.parse(row.document) : null});
  }
  const bytes = await readBytes(request, documentLimit, 'application/json');
  let body;
  try { body = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)); }
  catch { throw new AccountError(400, 'invalid_body'); }
  if (!Number.isSafeInteger(body?.baseRevision) || body.baseRevision < 0 || !validManifest(body.data)) {
    throw new AccountError(400, 'invalid_manifest');
  }
  const revision = await saveManifest(db, userId, body.baseRevision, body.data);
  return json({userId, revision});
}

async function accountPhoto(request, userId, db) {
  const hash = new URL(request.url).searchParams.get('hash');
  if (!hash || !digestPattern.test(hash)) throw new AccountError(400, 'invalid_hash');
  if (request.method === 'GET') {
    const {rows: [row]} = await db.pool.query(
      'SELECT content FROM diary_account_photo_parts WHERE user_id = $1 AND digest = $2', [userId, hash]);
    if (!row) throw new AccountError(404, 'photo_part_not_found');
    return new Response(row.content, {headers: {...headers, 'Content-Type': 'application/octet-stream'}});
  }
  const bytes = await readBytes(request, partLimit, 'application/octet-stream');
  if (!bytes.byteLength || createHash('sha256').update(bytes).digest('hex') !== hash) {
    throw new AccountError(400, 'invalid_photo_part');
  }
  await db.pool.query(
    'INSERT INTO diary_account_photo_parts (user_id, digest, content) VALUES ($1, $2, $3) ' +
    'ON CONFLICT (user_id, digest) DO UPDATE SET touched_at = now() WHERE NOT diary_account_photo_parts.referenced',
    [userId, hash, bytes]);
  return new Response(null, {status: 204, headers});
}

export async function handleAccountRequest(request, kind, getUser, getDb = siteDatabase) {
  try {
    if (!['GET', 'PUT'].includes(request.method)) {
      return new Response(null, {status: 405, headers: {...headers, Allow: 'GET, PUT'}});
    }
    const userId = (await getUser())?.id;
    if (typeof userId !== 'string' || !userId) throw new AccountError(401, 'unauthorized');
    if (request.method === 'PUT' && request.headers.get('origin') !== new URL(request.url).origin) {
      throw new AccountError(403, 'origin');
    }
    const expected = request.headers.get('X-Harugyeol-Account');
    if ((kind === 'photo' || request.method === 'PUT' || expected !== null) && expected !== userId) {
      throw new AccountError(403, 'account_mismatch');
    }
    return await (kind === 'data' ? accountData(request, userId, getDb()) : accountPhoto(request, userId, getDb()));
  } catch (error) {
    if (error instanceof AccountError) return json({error: error.message}, error.status);
    // Database/identity/transport errors can contain private inputs. Send only a stable code.
    return json({error: 'temporarily_unavailable'}, 503);
  }
}
