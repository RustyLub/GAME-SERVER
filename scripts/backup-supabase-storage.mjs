import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
const baseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, '');
const serviceKey = process.env.SUPABASE_SECRET_KEY;
const outputDir = process.env.BACKUP_DIR;
if (!baseUrl || !serviceKey || !outputDir) throw new Error('SUPABASE_URL, SUPABASE_SECRET_KEY and BACKUP_DIR are required');
const headers = { apikey: serviceKey, authorization: 'Bearer ' + serviceKey };
async function request(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { ...headers, ...options.headers } });
  if (!response.ok) throw new Error('Storage request failed (' + response.status + '): ' + (await response.text()).slice(0, 500));
  return response;
}
function safePath(value) { const normalized = path.posix.normalize(value); if (normalized.startsWith('../') || normalized === '..' || path.posix.isAbsolute(normalized)) throw new Error('Unsafe Storage path: ' + value); return normalized; }
const buckets = await (await request(baseUrl + '/storage/v1/bucket')).json();
const manifest = { createdAt: new Date().toISOString(), buckets: [] };
for (const bucket of buckets) {
  const bucketDir = path.join(outputDir, 'storage', safePath(bucket.name));
  await mkdir(bucketDir, { recursive: true });
  const record = { id: bucket.id, name: bucket.name, public: Boolean(bucket.public), file_size_limit: bucket.file_size_limit ?? null, allowed_mime_types: bucket.allowed_mime_types ?? null, objects: [] };
  async function walk(prefix = '') {
    let offset = 0;
    while (true) {
      const response = await request(baseUrl + '/storage/v1/object/list/' + encodeURIComponent(bucket.id), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }) });
      const entries = await response.json();
      if (!Array.isArray(entries)) throw new Error('Unexpected Storage listing for ' + bucket.name);
      for (const entry of entries) {
        const objectPath = safePath(prefix ? prefix + '/' + entry.name : entry.name);
        if (entry.id == null && entry.metadata == null) { await walk(objectPath); continue; }
        const objectUrl = baseUrl + '/storage/v1/object/' + encodeURIComponent(bucket.id) + '/' + objectPath.split('/').map(encodeURIComponent).join('/');
        const bytes = Buffer.from(await (await request(objectUrl)).arrayBuffer());
        const destination = path.join(bucketDir, ...objectPath.split('/'));
        await mkdir(path.dirname(destination), { recursive: true });
        await writeFile(destination, bytes, { flag: 'wx' });
        record.objects.push({ path: objectPath, size: bytes.length, contentType: entry.metadata?.mimetype ?? 'application/octet-stream' });
      }
      if (entries.length < 1000) break;
      offset += entries.length;
    }
  }
  await walk(); manifest.buckets.push(record);
}
await writeFile(path.join(outputDir, 'storage-manifest.json'), JSON.stringify(manifest, null, 2));
console.log('Backed up ' + manifest.buckets.length + ' buckets and ' + manifest.buckets.reduce((n, b) => n + b.objects.length, 0) + ' objects.');