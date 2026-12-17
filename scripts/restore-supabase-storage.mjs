import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
const baseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, '');
const serviceKey = process.env.SUPABASE_SECRET_KEY;
const inputDir = process.env.RESTORE_DIR;
if (!baseUrl || !serviceKey || !inputDir) throw new Error('SUPABASE_URL, SUPABASE_SECRET_KEY and RESTORE_DIR are required');
const headers = { apikey: serviceKey, authorization: 'Bearer ' + serviceKey };
async function request(url, options = {}) { const response = await fetch(url, { ...options, headers: { ...headers, ...options.headers } }); if (!response.ok) throw new Error('Storage request failed (' + response.status + '): ' + (await response.text()).slice(0, 500)); return response; }
const manifest = JSON.parse(await readFile(path.join(inputDir, 'storage-manifest.json'), 'utf8'));
const existing = await (await request(baseUrl + '/storage/v1/bucket')).json();
const byId = new Map(existing.map((bucket) => [bucket.id, bucket]));
for (const bucket of manifest.buckets) {
  if (!byId.has(bucket.id)) await request(baseUrl + '/storage/v1/bucket', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: bucket.id, name: bucket.name, public: bucket.public, file_size_limit: bucket.file_size_limit, allowed_mime_types: bucket.allowed_mime_types }) });
  const bucketDir = path.join(inputDir, 'storage', bucket.name);
  for (const object of bucket.objects) {
    const source = path.join(bucketDir, ...object.path.split('/'));
    if (!(await stat(source)).isFile()) throw new Error('Missing backup object: ' + bucket.name + '/' + object.path);
    const url = baseUrl + '/storage/v1/object/' + encodeURIComponent(bucket.id) + '/' + object.path.split('/').map(encodeURIComponent).join('/');
    await request(url, { method: 'POST', headers: { 'content-type': object.contentType || 'application/octet-stream', 'x-upsert': 'true' }, body: await readFile(source) });
  }
}
console.log('Restored ' + manifest.buckets.reduce((n, b) => n + b.objects.length, 0) + ' Storage objects.');