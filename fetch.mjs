// Standalone public-repository updater for GoodyGoodyGoody/radio-logos.
// No site credentials or third-party packages.
import { createHash } from 'node:crypto';
import { readFile, readdir, mkdir, writeFile, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const WEEK = 7 * 24 * 60 * 60 * 1000;
export const BUDGET = 980_000_000;
export const HUMAN_FIX_RESERVE = 40_000_000;
export const MAX_IMAGE = 5 * 1024 * 1024;
export const MIN_LONG_SIDE = 48;
export const PLACEHOLDER_REPEAT_LIMIT = 20;
const RADIO_BROWSER_MIRRORS = [
  'https://de1.api.radio-browser.info',
  'https://de2.api.radio-browser.info',
];
const USER_AGENT = 'BroadcastAtlas-RadioLogos/1.0 (+https://radio-logos.broadcastatlas.com)';
const STATION_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATION_FILE_RE = /^stations\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(png|jpe?g|webp)$/i;
const madeFile = file => typeof file === 'string' && stationFile(file.replace(/^made\//, 'stations/')) !== null && file.startsWith('made/');
const ADULT_TAG_RE = /(?:^|,|\s)(?:adult|nsfw|xxx|porn|erotic|18\+)(?:$|,|\s)/i;

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const unique = values => [...new Set(values.filter(Boolean))].sort(compare);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function stationFile(file) {
  if (typeof file !== 'string' || file.includes('..') || file.includes('\\')) return null;
  const match = STATION_FILE_RE.exec(file);
  return match ? { file, station_id: match[1].toLowerCase(), ext: match[2].toLowerCase() } : null;
}

export function isGeneratedAvatarUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const host = new URL(value.trim()).hostname.toLowerCase();
    return host === 'ui-avatars.com' || host.endsWith('.ui-avatars.com');
  } catch { return false; }
}

export function validHttpUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2048) return null;
  let parsed;
  try { parsed = new URL(value.trim()); } catch { return null; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null;
  if (/^(?:127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(?:1[6-9]|2\d|3[01])\.|\[?::1\]?|\[?fc|\[?fd|\[?fe80)/i.test(host)) return null;
  return parsed.href;
}

function inspectStaticImage(bytes) {
  if (!bytes || bytes.length === 0) return null;
  // PNG
  if (bytes.length >= 33 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    let offset = 8, width = null, height = null, sawIend = false;
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset);
      const type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
      const dataStart = offset + 8;
      const next = dataStart + length + 4;
      if (next > bytes.length) return null;
      if (offset === 8) {
        if (type !== 'IHDR' || length !== 13) return null;
        width = bytes.readUInt32BE(dataStart);
        height = bytes.readUInt32BE(dataStart + 4);
      } else if (type === 'acTL') return null;
      else if (type === 'IEND') { sawIend = true; break; }
      offset = next;
    }
    if (!width || !height || !sawIend) return null;
    return { format: 'png', ext: 'png', width, height };
  }
  // JPEG
  if (bytes.length >= 3 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
    let offset = 2;
    while (offset < bytes.length) {
      if (bytes[offset] !== 0xFF) return null;
      while (offset < bytes.length && bytes[offset] === 0xFF) offset++;
      if (offset >= bytes.length) break;
      const marker = bytes[offset++];
      if (marker === 0xD9 || marker === 0xDA) break;
      if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD8)) continue;
      if (offset + 2 > bytes.length) return null;
      const segLen = bytes.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > bytes.length) return null;
      const isSof = (marker >= 0xC0 && marker <= 0xC3) || (marker >= 0xC5 && marker <= 0xC7) ||
        (marker >= 0xC9 && marker <= 0xCB) || (marker >= 0xCD && marker <= 0xCF);
      if (isSof && segLen >= 7) {
        const height = bytes.readUInt16BE(offset + 3);
        const width = bytes.readUInt16BE(offset + 5);
        if (!width || !height) return null;
        return { format: 'jpeg', ext: 'jpg', width, height };
      }
      offset += segLen;
    }
    return null;
  }
  // WebP
  if (bytes.length >= 20 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') {
    let offset = 12, width = null, height = null;
    while (offset + 8 <= bytes.length) {
      const fourCC = bytes.subarray(offset, offset + 4).toString('ascii');
      const chunkSize = bytes.readUInt32LE(offset + 4);
      const dataOffset = offset + 8;
      if (dataOffset + chunkSize > bytes.length) return null;
      if (fourCC === 'ANIM' || fourCC === 'ANMF') return null;
      if (fourCC === 'VP8X' && chunkSize >= 10) {
        if ((bytes[dataOffset] & 0x02) !== 0) return null;
        width = 1 + (bytes[dataOffset + 4] | (bytes[dataOffset + 5] << 8) | (bytes[dataOffset + 6] << 16));
        height = 1 + (bytes[dataOffset + 7] | (bytes[dataOffset + 8] << 8) | (bytes[dataOffset + 9] << 16));
      } else if (fourCC === 'VP8 ' && width === null && chunkSize >= 10) {
        if ((bytes[dataOffset] & 1) !== 0 || bytes[dataOffset + 3] !== 0x9D || bytes[dataOffset + 4] !== 0x01 || bytes[dataOffset + 5] !== 0x2A) return null;
        width = bytes.readUInt16LE(dataOffset + 6) & 0x3FFF;
        height = bytes.readUInt16LE(dataOffset + 8) & 0x3FFF;
      } else if (fourCC === 'VP8L' && width === null && chunkSize >= 5 && bytes[dataOffset] === 0x2F) {
        const bits = bytes.readUInt32LE(dataOffset + 1);
        width = (bits & 0x3FFF) + 1;
        height = ((bits >> 14) & 0x3FFF) + 1;
      }
      offset = dataOffset + chunkSize + (chunkSize & 1);
    }
    if (!width || !height) return null;
    return { format: 'webp', ext: 'webp', width, height };
  }
  return null;
}

export function indexCsv(stations) {
  const cols = ['file', 'station_id', 'station_names', 'countries', 'format', 'width', 'height', 'bytes', 'sha256', 'source_url', 'origin'];
  const cell = value => `"${(/^[=+@\-\t\r]/.test(value) ? "'" : '') + value.replaceAll('"', '""')}"`;
  return cols.join(',') + '\r\n' + [...stations].sort((a, b) => compare(a.file, b.file)).map(s => cols.map(c => {
    const value = s[c];
    return cell(Array.isArray(value) ? unique(value).join(' | ') : value == null ? '' : String(value));
  }).join(',')).join('\r\n') + (stations.length ? '\r\n' : '');
}

async function optionalJson(path, fallback) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

async function boundedBytes(response, limit) {
  if (!response.body) throw new Error('Missing response body');
  const reader = response.body.getReader();
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new Error('Response exceeds byte limit'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}

export function catalogStations(rawStations, skipIds = new Set()) {
  if (!Array.isArray(rawStations) || !rawStations.length) throw new Error('Invalid or empty Radio Browser catalog');
  const byId = new Map();
  for (const row of rawStations) {
    if (!row || typeof row.stationuuid !== 'string' || !STATION_UUID_RE.test(row.stationuuid)) continue;
    const id = row.stationuuid.toLowerCase();
    if (skipIds.has(id)) continue;
    if (typeof row.tags === 'string' && ADULT_TAG_RE.test(row.tags)) continue;
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    const country = typeof row.countrycode === 'string' && /^[A-Z]{2}$/i.test(row.countrycode.trim())
      ? row.countrycode.trim().toUpperCase()
      : '';
    const rawFavicon = validHttpUrl(row.favicon);
    const favicon = rawFavicon && !isGeneratedAvatarUrl(rawFavicon) ? rawFavicon : null;
    byId.set(id, { station_id: id, name, country, favicon });
  }
  // Skip favicon URLs shared across more than PLACEHOLDER_REPEAT_LIMIT stations.
  const urlCounts = new Map();
  for (const s of byId.values()) {
    if (s.favicon) urlCounts.set(s.favicon, (urlCounts.get(s.favicon) ?? 0) + 1);
  }
  const repeatedUrls = new Set([...urlCounts.entries()].filter(([, n]) => n > PLACEHOLDER_REPEAT_LIMIT).map(([u]) => u));
  const sources = [...byId.values()]
    .map(s => ({ ...s, favicon: s.favicon && !repeatedUrls.has(s.favicon) ? s.favicon : null }))
    .sort((a, b) => compare(a.station_id, b.station_id));
  return { sources, repeatedUrls: [...repeatedUrls].sort(compare) };
}

export async function run({ dir, stations: rawStations, apply = false, cap = 1000, budget = BUDGET,
  reserve = budget === BUDGET ? HUMAN_FIX_RESERVE : 0, now = Date.now(), request = fetch,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), onPublication = () => {} }) {
  if (!Number.isInteger(cap) || cap < 1 || cap > 1000) throw new Error('Cap must be 1..1000');
  if (!Number.isInteger(budget) || budget < 1 || budget > BUDGET) throw new Error('Invalid Pages budget');
  if (!Number.isInteger(reserve) || reserve < 0 || reserve > budget) throw new Error('Invalid reserve budget');

  const manifest = await optionalJson(join(dir, 'manifest.json'), { version: 1, stations: [] });
  const blocked = await optionalJson(join(dir, 'takedowns.json'), []);
  const removedList = await optionalJson(join(dir, 'removed.json'), []);
  const skipList = await optionalJson(join(dir, 'skip.json'), []);
  const missing = await optionalJson(join(dir, 'missing.json'), []);
  const state = await optionalJson(join(dir, 'fetch-state.json'), { cursor: '', host_retry_after: {} });
  if (manifest.version !== 1 || !Array.isArray(manifest.stations) || !Array.isArray(blocked) || !blocked.every(f => stationFile(f) || madeFile(f)) ||
    !Array.isArray(removedList) || !Array.isArray(skipList) ||
    !skipList.every(id => typeof id === 'string' && STATION_UUID_RE.test(id)) ||
    !Array.isArray(missing) || typeof state.cursor !== 'string') {
    throw new Error('Invalid radio mirror state');
  }
  const skipIds = new Set(skipList.map(id => id.toLowerCase()));
  const { sources, repeatedUrls } = catalogStations(rawStations, skipIds);
  const byStationId = new Map(sources.map(s => [s.station_id, s]));
  const hostRetryAfter = state.host_retry_after && typeof state.host_retry_after === 'object' ? { ...state.host_retry_after } : {};

  const blockedFiles = new Set(blocked);
  const blockedIds = new Set(blocked.map(f => stationFile(f)?.station_id).filter(Boolean));
  const removedFiles = new Set(removedList);
  const removedIds = new Set(removedList.map(f => stationFile(f)?.station_id).filter(Boolean));

  const previousByFile = new Map(manifest.stations.map(s => [s.file, s]));
  const onDiskItems = await readdir(join(dir, 'stations'), { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return []; throw error;
  });
  const onDiskFiles = new Set();
  const entriesByStationId = new Map();
  const shaCounts = new Map();

  for (const item of onDiskItems) {
    if (item.name.startsWith('.')) continue;
    if (item.isSymbolicLink() || !item.isFile()) throw new Error('Unexpected entry in stations/');
    const rel = `stations/${item.name}`;
    const parsed = stationFile(rel);
    if (!parsed) continue;
    if (blockedFiles.has(rel) || blockedIds.has(parsed.station_id)) throw new Error('Taken-down station logo still on disk');
    onDiskFiles.add(rel);
    const bytes = await readFile(join(dir, rel));
    const sha = digest(bytes);
    const prev = previousByFile.get(rel);
    const meta = byStationId.get(parsed.station_id);
    const inspected = inspectStaticImage(bytes);
    const entry = {
      file: rel,
      station_id: parsed.station_id,
      station_names: unique([...(prev?.station_names ?? []), meta?.name]),
      countries: unique([...(prev?.countries ?? []), meta?.country]),
      format: prev?.format ?? inspected?.format ?? parsed.ext,
      width: prev?.width ?? inspected?.width ?? null,
      height: prev?.height ?? inspected?.height ?? null,
      bytes: bytes.length,
      sha256: sha,
      source_url: prev?.source_url ?? null,
      origin: prev?.origin ?? 'sent in',
    };
    entriesByStationId.set(parsed.station_id, entry);
    shaCounts.set(sha, (shaCounts.get(sha) ?? 0) + 1);
  }

  // Record any previously indexed file that disappeared from disk so it is never re-added.
  for (const prev of manifest.stations) {
    if (!onDiskFiles.has(prev.file) && !blockedFiles.has(prev.file)) {
      removedFiles.add(prev.file);
      const parsed = stationFile(prev.file);
      if (parsed) removedIds.add(parsed.station_id);
    }
  }

  const madeItems = await readdir(join(dir, 'made'), { withFileTypes: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  const madeEntries = [];
  for (const item of madeItems) {
    if (item.name.startsWith('.')) continue;
    const file = `made/${item.name}`;
    if (!item.isFile() || item.isSymbolicLink() || !madeFile(file) || blockedFiles.has(file)) throw new Error('Invalid or taken-down made picture');
    const bytes = await readFile(join(dir, file));
    if (!bytes.length || bytes.length > MAX_IMAGE || !inspectStaticImage(bytes)) throw new Error('Invalid made image');
    madeEntries.push({ file, station_id: stationFile(file.replace(/^made\//, 'stations/')).station_id,
      bytes: bytes.length, sha256: digest(bytes) });
  }
  madeEntries.sort((a, b) => compare(a.file, b.file));
  for (const prev of manifest.made ?? []) if (!madeEntries.some(e => e.file === prev.file) && !blockedFiles.has(prev.file)) removedFiles.add(prev.file);

  const missingById = new Map(missing.map(m => [m.station_id, m]));
  const pending = sources.filter(s =>
    s.favicon &&
    !entriesByStationId.has(s.station_id) &&
    !blockedIds.has(s.station_id) &&
    !removedIds.has(s.station_id) &&
    (!missingById.has(s.station_id) || now - Date.parse(missingById.get(s.station_id).checked_at) >= WEEK),
  );
  const ordered = [...pending.filter(s => s.station_id > state.cursor), ...pending.filter(s => s.station_id <= state.cursor)];
  const eligible = ordered.filter(s => {
    const host = new URL(s.favicon).hostname.toLowerCase();
    const until = hostRetryAfter[host];
    return !until || Date.parse(until) <= now;
  });
  const candidates = eligible.slice(0, cap);

  const coverageFor = (list) => {
    const heldIds = new Set(list.map(s => s.station_id));
    const eligibleWithFavicon = sources.filter(s => s.favicon && !blockedIds.has(s.station_id) && !removedIds.has(s.station_id));
    const withFavicon = eligibleWithFavicon.length;
    const mirrored = list.length;
    const remaining = eligibleWithFavicon.filter(s => !heldIds.has(s.station_id) && !missingById.has(s.station_id)).length;
    const percent = withFavicon ? Math.min(100, Math.floor((mirrored / withFavicon) * 10000) / 100) : 0;
    return { total: sources.length, mirrored, missing: missingById.size, taken_down: blockedIds.size, remaining, percent, status: percent >= 95 ? 'ready' : 'being filled' };
  };

  if (!apply) {
    return {
      mode: 'dry-run',
      coverage: coverageFor([...entriesByStationId.values()]),
      would_fetch: candidates.map(s => s.station_id),
      pending: pending.length,
      repeated_placeholder_urls: repeatedUrls.length,
    };
  }

  const readme = await readFile(join(dir, 'README.md'), 'utf8');
  if (!/<!-- coverage:start -->[\s\S]*?<!-- coverage:end -->/.test(readme)) throw new Error('README coverage marker missing; nothing written');

  const generated = new Set(['manifest.json', 'missing.json', 'removed.json', 'fetch-state.json', 'index.csv', 'README.md', 'takedowns.json']);
  async function overhead(path, relative = '') {
    let total = 0;
    for (const item of await readdir(path, { withFileTypes: true })) {
      if (!relative && (item.name === '.git' || item.name === 'stations')) continue;
      const name = relative ? `${relative}/${item.name}` : item.name;
      if (item.isSymbolicLink()) throw new Error('Unexpected symlink');
      if (item.isDirectory()) total += await overhead(join(path, item.name), name);
      else if (!generated.has(name)) total += (await readFile(join(path, item.name))).length;
    }
    return total;
  }
  const fixedBytes = await overhead(dir);
  const additions = new Map();

  // Prune expired host cooldowns.
  for (const [host, until] of Object.entries(hostRetryAfter)) {
    if (!Number.isFinite(Date.parse(until)) || Date.parse(until) <= now) delete hostRetryAfter[host];
  }

  function publication() {
    onPublication();
    const sorted = [...entriesByStationId.values()].sort((a, b) => compare(a.file, b.file));
    const absent = [...missingById.values()].sort((a, b) => compare(a.station_id, b.station_id));
    const removedSorted = [...removedFiles].sort(compare);
    const coverage = coverageFor(sorted);
    const files = new Map();
    const putJson = (file, value) => files.set(file, Buffer.from(JSON.stringify(value, null, 2) + '\n'));
    putJson('manifest.json', { version: 1, stations: sorted, ...(madeEntries.length || manifest.made ? { made: madeEntries } : {}), coverage });
    putJson('takedowns.json', blocked);
    putJson('missing.json', absent);
    if (removedSorted.length) putJson('removed.json', removedSorted);
    putJson('fetch-state.json', { cursor: state.cursor, host_retry_after: hostRetryAfter });
    files.set('index.csv', Buffer.from(indexCsv(sorted)));
    const status = `Hosted: **${sorted.length.toLocaleString('en-US')} radio station logos** (${sources.length.toLocaleString('en-US')} stations in Radio Browser; ${absent.length} recently missing, ${blockedIds.size} taken down).`;
    files.set('README.md', Buffer.from(readme.replace(/<!-- coverage:start -->[\s\S]*?<!-- coverage:end -->/, `<!-- coverage:start -->\n${status}\n<!-- coverage:end -->`)));
    const size = sorted.reduce((sum, e) => sum + e.bytes, 0) + [...files.values()].reduce((sum, b) => sum + b.length, 0) + fixedBytes;
    return { files, coverage, size };
  }

  let attempts = 0, stopped = null;
  let published = publication();
  if (published.size > budget) throw new Error('Pages size budget exceeded by existing publication; nothing written');
  const addLimit = Math.max(0, budget - reserve);
  const stopReason = () => (reserve > 0 ? 'reserve' : 'budget');
  let upperSize = published.size;
  const nearLimit = () => upperSize >= addLimit - 10_000_000;

  for (const source of candidates) {
    const host = new URL(source.favicon).hostname.toLowerCase();
    if (hostRetryAfter[host] && Date.parse(hostRetryAfter[host]) > now) continue;
    if (nearLimit()) {
      const current = publication();
      if (current.size > budget) { stopped = 'budget'; break; }
      published = current;
      upperSize = current.size;
      if (published.size >= addLimit) { stopped = stopReason(); break; }
    }
    const previousCursor = state.cursor;
    upperSize += 4096;
    if (attempts) await sleep(1000);
    attempts++;
    let response;
    try {
      response = await request(source.favicon, {
        redirect: 'follow',
        signal: AbortSignal.timeout(20000),
        headers: { 'user-agent': USER_AGENT },
      });
    } catch {
      state.cursor = source.station_id;
      continue;
    }
    if (response.status === 429) {
      await response.body?.cancel();
      const retry = response.headers.get('retry-after');
      const seconds = retry && /^\d+$/.test(retry) ? Number(retry) : (Date.parse(retry ?? '') - now) / 1000;
      hostRetryAfter[host] = new Date(now + Math.max(3600, Number.isFinite(seconds) ? seconds : 3600) * 1000).toISOString();
      state.cursor = source.station_id;
      continue;
    }
    state.cursor = source.station_id;
    if ([404, 410].includes(response.status)) {
      await response.body?.cancel();
      missingById.set(source.station_id, { station_id: source.station_id, checked_at: new Date(now).toISOString() });
      continue;
    }
    if (!response.ok) { await response.body?.cancel(); continue; }
    try {
      const bytes = await boundedBytes(response, MAX_IMAGE);
      const inspected = inspectStaticImage(bytes);
      if (!inspected || Math.max(inspected.width, inspected.height) < MIN_LONG_SIDE) continue;
      const sha = digest(bytes);
      if ((shaCounts.get(sha) ?? 0) >= PLACEHOLDER_REPEAT_LIMIT) continue;
      const file = `stations/${source.station_id}.${inspected.ext}`;
      if (blockedFiles.has(file) || removedFiles.has(file)) continue;
      const entry = {
        file,
        station_id: source.station_id,
        station_names: source.name ? [source.name] : [],
        countries: source.country ? [source.country] : [],
        format: inspected.format,
        width: inspected.width,
        height: inspected.height,
        bytes: bytes.length,
        sha256: sha,
        source_url: source.favicon,
        origin: 'from the station',
      };
      additions.set(file, bytes);
      entriesByStationId.set(source.station_id, entry);
      shaCounts.set(sha, (shaCounts.get(sha) ?? 0) + 1);
      const previousMissing = missingById.get(source.station_id);
      missingById.delete(source.station_id);
      upperSize += bytes.length + 2 * Buffer.byteLength(JSON.stringify(entry, null, 2)) + Buffer.byteLength(indexCsv([entry]));
      if (!nearLimit()) continue;
      const proposed = publication();
      if (proposed.size > addLimit) {
        additions.delete(file);
        entriesByStationId.delete(source.station_id);
        shaCounts.set(sha, Math.max(0, (shaCounts.get(sha) ?? 1) - 1));
        if (previousMissing) missingById.set(source.station_id, previousMissing);
        state.cursor = previousCursor;
        stopped = stopReason();
        break;
      }
      published = proposed;
      upperSize = proposed.size;
    } catch { /* Ignore unreadable/oversized responses */ }
  }

  let final = publication();
  if (final.size > budget) { final = published; stopped = 'budget'; }
  const { files, coverage, size } = final;
  const changed = [];
  for (const [file, bytes] of [...additions, ...files]) {
    const old = await readFile(join(dir, file)).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (old?.equals(bytes)) continue;
    await mkdir(join(dir, file.includes('/') ? 'stations' : '.'), { recursive: true });
    await writeFile(join(dir, `${file}.tmp`), bytes, { flag: 'wx' });
    await rename(join(dir, `${file}.tmp`), join(dir, file));
    changed.push(file);
  }
  return { mode: 'apply', attempts, added: additions.size, stopped, remaining_mb: (budget - size) / 1_000_000, coverage, changed };
}

export function printResult(result, log = console.log) {
  log(JSON.stringify(result, null, 2));
  if (result.stopped === 'reserve') {
    log('::notice::Automatic radio logo fetching stopped within 40 MB of the 980 MB Pages limit to leave room for human fixes (' + result.remaining_mb.toFixed(2) + ' MB left).');
  }
  if (result.remaining_mb < 20) log('::warning::Radio logo collection has ' + result.remaining_mb.toFixed(2) + ' MB left in its Pages budget.');
}

async function fetchRadioBrowserCatalog() {
  for (const mirror of RADIO_BROWSER_MIRRORS) {
    try {
      const stations = [];
      const limit = 1000;
      const overlap = 50;
      for (let page = 0; page < 200; page++) {
        const offset = page * (limit - overlap);
        const url = `${mirror}/json/stations/search?hidebroken=true&lastcheckok=1&order=name&limit=${limit}&offset=${offset}`;
        const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60000), headers: { accept: 'application/json', 'user-agent': USER_AGENT } });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const rows = JSON.parse((await boundedBytes(response, 16_000_000)).toString('utf8'));
        if (!Array.isArray(rows)) throw new Error('Invalid Radio Browser response');
        stations.push(...rows);
        if (rows.length < limit) break;
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      if (stations.length) return stations;
    } catch { /* try next mirror */ }
  }
  throw new Error('Radio Browser catalog unavailable');
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some(a => a !== '--apply' && a !== '--dry-run' && !a.startsWith('--fixture=') && !a.startsWith('--cap='))) throw new Error('Unknown flag');
  if (args.includes('--apply') && args.includes('--dry-run')) throw new Error('Choose apply or dry run');
  const fixture = args.find(a => a.startsWith('--fixture='))?.slice(10);
  if (fixture && args.includes('--apply')) throw new Error('Fixture CLI is dry-run only');
  if (args.includes('--apply') && (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REPOSITORY !== 'GoodyGoodyGoody/radio-logos')) {
    throw new Error('Apply only on the approved public GitHub runner');
  }
  const stations = fixture ? JSON.parse(await readFile(fixture, 'utf8')).stations : await fetchRadioBrowserCatalog();
  const cap = Number(args.find(a => a.startsWith('--cap='))?.slice(6) ?? 1000);
  const result = await run({ dir: process.cwd(), stations, apply: args.includes('--apply'), cap });
  printResult(result);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
