// Saves a copy of the shared Firebase logs (trades and golf scores) into backups/.
// Both collections are publicly readable (see firestore.rules), so no secret is needed.
// Usage: node backup-firestore.mjs [--dated]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const cfg = readFileSync('firebase-config.js', 'utf8');
const apiKey = cfg.match(/apiKey:\s*"([^"]+)"/)[1];
const projectId = cfg.match(/projectId:\s*"([^"]+)"/)[1];
const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;

function plain(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(plain);
  if ('mapValue' in v) return fields(v.mapValue.fields);
  return v;
}
function fields(f = {}) { return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, plain(v)])); }

async function collection(name) {
  const out = []; let tok = '';
  do {
    const url = `${base}/${name}?pageSize=300&key=${encodeURIComponent(apiKey)}${tok ? '&pageToken=' + encodeURIComponent(tok) : ''}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${name}: HTTP ${r.status} ${await r.text()}`);
    const j = await r.json();
    for (const d of j.documents || []) {
      out.push({ id: d.name.split('/').pop(), created: d.createTime, ...fields(d.fields), raw: d.fields });
    }
    tok = j.nextPageToken || '';
  } while (tok);
  return out.sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : 0));
}

const events = await collection('events');
// Readable copy of each move list, and which entries were undone (crossed out in the app).
const undoneBy = {};
for (const e of events) if (e.type === 'reverse' && e.target) (undoneBy[e.target] ||= []).push(e.id);
for (const e of events) {
  try { e.movesParsed = JSON.parse(e.moves || '[]'); } catch { /* keep the raw string */ }
  if (undoneBy[e.id]) e.undoneBy = undoneBy[e.id];
}
const golf = await collection('golf');

const now = new Date().toISOString();
const backup = { savedAt: now, projectId, counts: { events: events.length, golf: golf.length }, events, golf };
const text = JSON.stringify(backup, null, 1) + '\n';
mkdirSync('backups', { recursive: true });
writeFileSync('backups/latest.json', text);
if (process.argv.includes('--dated')) writeFileSync(`backups/firebase-${now.slice(0, 10)}.json`, text);
console.log(`Saved ${events.length} trade log entries and ${golf.length} golf scores.`);
