#!/usr/bin/env node
/**
 * Negative + positive tests for the layered-art validation, the state-composite (WebP) validation and the sync
 * script, run in a temp dir.
 *   node scripts/test-layered.mjs        (npm run test:layered)
 * Layered: starts from a copy of docs/design/skins/night-letter, breaks one thing per case and expects a rejection.
 * Composite: the same with docs/design/skins/finley/assets-v1, plus synthetic WebP files built byte by byte.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateLayeredDir } from './layered-validate.mjs';
import { validateCompositeDir, checkWebp } from './composite-validate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_SKIN = path.join(ROOT, 'docs/design/skins/night-letter');
let okCount = 0;
const log = console.log;
console.log = (...a) => {
  if (String(a[0]).startsWith('ok   ')) okCount++;
  log(...a);
};
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'luma-layered-test-'));
process.on('exit', () => fs.rmSync(tmpRoot, { recursive: true, force: true }));

function crcChunk(type, data) {
  const t = Buffer.from(type, 'latin1');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}
/** tiny solid PNG; colour 6 = RGBA, 2 = RGB */
function makePng(size, colour = 6) {
  const ch = colour === 6 ? 4 : 3;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = colour;
  const row = Buffer.alloc(1 + size * ch);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    crcChunk('IHDR', ihdr),
    crcChunk('IDAT', zlib.deflateSync(raw)),
    crcChunk('IEND', Buffer.alloc(0)),
  ]);
}

let n = 0;
/** fresh copy of the real skin folder (layered/ only matters) */
function fresh() {
  const dir = path.join(tmpRoot, `case-${n++}`, 'night-letter');
  fs.cpSync(path.join(SRC_SKIN, 'layered'), path.join(dir, 'layered'), { recursive: true });
  return dir;
}
const jsonEdit = (dir, file, fn) => {
  const p = path.join(dir, 'layered', file);
  const j = JSON.parse(fs.readFileSync(p, 'utf8'));
  fn(j);
  fs.writeFileSync(p, JSON.stringify(j, null, 2));
};

const cases = [];
const reject = (name, mutate, expect) => cases.push({ name, mutate, expect });

reject('missing @2x file', (d) => fs.rmSync(path.join(d, 'layered/body@2x.png')), /body@2x\.png.*missing/);
reject('missing @1x of a state overlay', (d) => fs.rmSync(path.join(d, 'layered/state-approval@1x.png')), /state-approval@1x\.png.*missing/);
reject('wrong dimensions (100x100 instead of 192)', (d) => fs.writeFileSync(path.join(d, 'layered/pen@1x.png'), makePng(100)), /pen@1x\.png: is 100x100, expected 192x192/);
reject('@2x is 192 not 384', (d) => fs.writeFileSync(path.join(d, 'layered/pen@2x.png'), makePng(192)), /pen@2x\.png: is 192x192, expected 384x384/);
reject('colour type without alpha', (d) => fs.writeFileSync(path.join(d, 'layered/glow@1x.png'), makePng(192, 2)), /glow@1x\.png: colour type 2 has no alpha/);
reject('not a PNG', (d) => fs.writeFileSync(path.join(d, 'layered/glow@1x.png'), 'GIF89a nope, not a png at all, still long enough to pass a length check'), /not a PNG/);
reject('corrupted PNG chunk (CRC)', (d) => {
  const f = path.join(d, 'layered/shadow@1x.png');
  const b = fs.readFileSync(f);
  b[40] ^= 0xff;
  fs.writeFileSync(f, b);
}, /shadow@1x\.png: bad CRC/);
reject('9 base layers', (d) => jsonEdit(d, 'layers.json', (j) => j.layers.push({ id: 'extra', file: 'pen', role: 'accessory' })), /9 layers/);
reject('state mounts 9 layers (overlay on top of 8 visible)', (d) => jsonEdit(d, 'states.json', (j) => (j.states.listening.hiddenBaseLayers = [])), /states\.listening mounts 9 layers/);
reject('file value with ../', (d) => jsonEdit(d, 'layers.json', (j) => (j.layers[3].file = '../body')), /not a safe file name/);
reject('file value with a dot or slash', (d) => jsonEdit(d, 'layers.json', (j) => (j.layers[3].file = 'sub/body.x')), /not a safe file name/);
reject('overlay file escaping the folder', (d) => jsonEdit(d, 'states.json', (j) => (j.states.paused.overlay.file = '..\\..\\x')), /overlay must be null or/);
reject('layer id with spaces/uppercase', (d) => jsonEdit(d, 'layers.json', (j) => (j.layers[0].id = 'Shadow Layer')), /not a safe id/);
reject('duplicate layer id', (d) => jsonEdit(d, 'layers.json', (j) => (j.layers[1].id = 'shadow')), /duplicated/);
reject('unknown role', (d) => jsonEdit(d, 'layers.json', (j) => (j.layers[1].role = 'sparkle')), /role "sparkle"/);
reject('states.json id mismatch', (d) => jsonEdit(d, 'states.json', (j) => (j.id = 'other')), /does not match folder/);
reject('unknown hidden layer id', (d) => jsonEdit(d, 'states.json', (j) => (j.states.idle.hiddenBaseLayers = ['nope'])), /hiddenBaseLayers/);
reject('missing state', (d) => jsonEdit(d, 'states.json', (j) => delete j.states.paused), /exactly/);
reject('blink while eyes closed', (d) => jsonEdit(d, 'states.json', (j) => (j.states.paused.blink = true)), /blink must be false/);
reject('layers.json is not JSON', (d) => fs.writeFileSync(path.join(d, 'layered/layers.json'), '{nope'), /layers\.json does not parse/);
reject('missing states.json', (d) => fs.rmSync(path.join(d, 'layered/states.json')), /missing states\.json/);
reject('over the byte budget', (d) => {
  // a valid but fat PNG: incompressible noise in the IDAT of body@2x
  const size = 384;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    crcChunk('IHDR', ihdr),
    crcChunk('IDAT', zlib.deflateSync(raw, { level: 0 })),
    crcChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(path.join(d, 'layered/body-back@2x.png'), png);
}, /not under 600000/);

let failed = 0;
const ok = validateLayeredDir(fresh(), 'night-letter');
try {
  assert.equal(ok.ok, true, `the untouched delivery must pass: ${ok.errors.join('; ')}`);
  console.log(`ok   untouched night-letter passes (${ok.info.pngs} png, ${ok.bytes} bytes)`);
} catch (e) {
  failed++;
  console.log(`FAIL ${e.message}`);
}
for (const c of cases) {
  const dir = fresh();
  c.mutate(dir);
  const r = validateLayeredDir(dir, 'night-letter');
  const text = r.errors.join(' | ');
  if (!r.ok && c.expect.test(text) && r.files.length === 0) console.log(`ok   rejects: ${c.name}`);
  else {
    failed++;
    console.log(`FAIL ${c.name}: ok=${r.ok} errors=${text || '(none)'}`);
  }
}

/* ---- end to end through the sync script: flat art must still be copied, layered must be absent ---- */
{
  const src = path.join(tmpRoot, 'e2e-src');
  const dest = path.join(tmpRoot, 'e2e-dest');
  fs.cpSync(SRC_SKIN, path.join(src, 'night-letter'), { recursive: true });
  fs.writeFileSync(path.join(src, 'night-letter/layered/glow@1x.png'), makePng(100));
  const run = (extra = []) =>
    spawnSync(process.execPath, [path.join(ROOT, 'scripts/sync-skins.mjs'), '--src', src, '--dest', dest, '--tokens-css', path.join(tmpRoot, 't.css'), '--family-json', path.join(tmpRoot, 'f.json'), '--registry', path.join(tmpRoot, 'none.ts'), ...extra], { encoding: 'utf8' });
  // 1. good layered first, so a stale copy exists
  fs.cpSync(path.join(SRC_SKIN, 'layered/glow@1x.png'), path.join(tmpRoot, 'glow-good.png'));
  const good = path.join(tmpRoot, 'glow-good.png');
  fs.copyFileSync(path.join(src, 'night-letter/layered/glow@1x.png'), path.join(tmpRoot, 'glow-bad.png'));
  fs.copyFileSync(good, path.join(src, 'night-letter/layered/glow@1x.png'));
  const r1 = run();
  const had = fs.existsSync(path.join(dest, 'night-letter/layered/layers.json'));
  // 2. now break it
  fs.copyFileSync(path.join(tmpRoot, 'glow-bad.png'), path.join(src, 'night-letter/layered/glow@1x.png'));
  const r2 = run();
  const flat = fs.existsSync(path.join(dest, 'night-letter/idle.svg')) && fs.existsSync(path.join(dest, 'night-letter/skin.json'));
  const stale = fs.existsSync(path.join(dest, 'night-letter/layered'));
  const checks = [
    ['sync of a good set copies layered/', had && r1.status === 0],
    ['sync of a broken set reports LAYERED-REJECT and exits 1', /LAYERED-REJECT night-letter/.test(r2.stdout) && r2.status === 1],
    ['broken set: flat SVG art is still synced', flat],
    ['broken set: no layered/ left behind (nothing half-copied, stale copy removed)', !stale],
  ];
  for (const [name, pass] of checks) {
    if (pass) console.log(`ok   e2e: ${name}`);
    else {
      failed++;
      console.log(`FAIL e2e: ${name}\n${r1.stdout}\n${r2.stdout}`);
    }
  }
}


/* =====================================================================================
 * state-composite (finley): WebP files and manifest
 * ===================================================================================== */
const FINLEY = path.join(ROOT, 'docs/design/skins/finley');
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
/** RIFF/WEBP container from [chunkId, payload] pairs */
function riff(chunks) {
  const parts = chunks.map(([id, p]) => Buffer.concat([Buffer.from(id, 'latin1'), u32(p.length), p, p.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]));
  const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...parts]);
  return Buffer.concat([Buffer.from('RIFF', 'latin1'), u32(body.length), body]);
}
const vp8lPayload = (w, h, alpha, pad = 8) => {
  const p = Buffer.alloc(5 + pad);
  p[0] = 0x2f;
  p.writeUInt32LE((((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14) | ((alpha ? 1 : 0) << 28)) >>> 0, 1);
  return p;
};
const vp8Payload = (w, h, pad = 8) => {
  const p = Buffer.alloc(10 + pad);
  p[0] = 0x10; // key frame, version 0, shown
  p[3] = 0x9d;
  p[4] = 0x01;
  p[5] = 0x2a;
  p.writeUInt16LE(w, 6);
  p.writeUInt16LE(h, 8);
  return p;
};
const vp8xPayload = (w, h, alpha) => {
  const p = Buffer.alloc(10);
  p[0] = alpha ? 0x10 : 0;
  p.writeUIntLE(w - 1, 4, 3);
  p.writeUIntLE(h - 1, 7, 3);
  return p;
};
const webp = {
  lossless: (px, alpha = true, pad = 8) => riff([['VP8L', vp8lPayload(px, px, alpha, pad)]]),
  lossyAlpha: (px) => riff([['VP8X', vp8xPayload(px, px, true)], ['ALPH', Buffer.alloc(20, 1)], ['VP8 ', vp8Payload(px, px)]]),
  lossyPlain: (px) => riff([['VP8 ', vp8Payload(px, px)]]),
  alphaFlagNoData: (px) => riff([['VP8X', vp8xPayload(px, px, true)], ['VP8 ', vp8Payload(px, px)]]),
};

let cn = 0;
/** fresh copy of the real delivery folder: <case>/finley/assets-v1 (png backups and previews come along on purpose) */
function freshComposite() {
  const dir = path.join(tmpRoot, `composite-${cn++}`, 'finley');
  fs.cpSync(path.join(FINLEY, 'assets-v1'), path.join(dir, 'assets-v1'), { recursive: true });
  return dir;
}
const mfEdit = (dir, fn) => {
  const p = path.join(dir, 'assets-v1/states.json');
  const j = JSON.parse(fs.readFileSync(p, 'utf8'));
  fn(j);
  fs.writeFileSync(p, JSON.stringify(j, null, 2));
};
const A = (d, rel) => path.join(d, 'assets-v1', rel);

const compositeCases = [];
const creject = (name, mutate, expect) => compositeCases.push({ name, mutate, expect });

creject('missing file (local/idle@2x.webp)', (d) => fs.rmSync(A(d, 'local/idle@2x.webp')), /local\/idle@2x\.webp.*missing/);
creject('missing @1x of a sleep image', (d) => fs.rmSync(A(d, 'cloud/sleep@1x.webp')), /cloud\/sleep@1x\.webp.*missing/);
creject('wrong size (100x100 at @1x)', (d) => fs.writeFileSync(A(d, 'local/idle@1x.webp'), webp.lossless(100)), /local\/idle@1x\.webp: is 100x100, expected 192x192/);
creject('@2x is 192 not 384', (d) => fs.writeFileSync(A(d, 'cloud/paused@2x.webp'), webp.lossless(192)), /cloud\/paused@2x\.webp: is 192x192, expected 384x384/);
creject('lossless without alpha', (d) => fs.writeFileSync(A(d, 'local/listening@1x.webp'), webp.lossless(192, false)), /has no alpha channel/);
creject('lossy VP8 without alpha (plain, no VP8X)', (d) => fs.writeFileSync(A(d, 'local/listening@2x.webp'), webp.lossyPlain(384)), /has no alpha channel \(lossy \(VP8\), no VP8X container\)/);
creject('VP8X alpha flag but no ALPH data', (d) => fs.writeFileSync(A(d, 'cloud/idle@2x.webp'), webp.alphaFlagNoData(384)), /has no alpha channel/);
creject('PNG renamed to .webp', (d) => fs.writeFileSync(A(d, 'local/approval@1x.webp'), makePng(192)), /not a WebP file/);
creject('truncated WebP (RIFF size lies)', (d) => fs.writeFileSync(A(d, 'local/approval@2x.webp'), fs.readFileSync(A(d, 'local/approval@2x.webp')).subarray(0, 5000)), /RIFF size says/);
creject('src with ../', (d) => mfEdit(d, (j) => (j.modes.local.states.idle.src = '../local/idle@1x.webp')), /src "\.\.\/local\/idle@1x\.webp" is not a relative path inside the skin folder/);
creject('src that climbs out in the middle', (d) => mfEdit(d, (j) => (j.modes.cloud.states.idle.src2x = 'cloud/../../x.webp')), /not a relative path inside/);
creject('absolute src', (d) => mfEdit(d, (j) => (j.modes.local.states.idle.src = '/etc/passwd.webp')), /not a relative path inside/);
creject('backslash src', (d) => mfEdit(d, (j) => (j.modes.local.states.idle.src = 'local\\idle@1x.webp')), /not a relative path inside/);
creject('src with a space / uppercase', (d) => mfEdit(d, (j) => (j.modes.local.states.idle.src = 'local/Idle 1x.webp')), /uses characters outside/);
creject('src that is not .webp', (d) => mfEdit(d, (j) => (j.modes.local.states.idle.src2x = 'local/idle@2x.png')), /is not a \.webp file/);
creject('missing state (no sleep in local)', (d) => mfEdit(d, (j) => delete j.modes.local.states.sleep), /modes\.local\.states must be exactly/);
creject('extra state (local.dozing)', (d) => mfEdit(d, (j) => (j.modes.local.states.dozing = j.modes.local.states.idle)), /modes\.local\.states must be exactly/);
creject('extra / unknown mode (hybrid)', (d) => mfEdit(d, (j) => (j.modes.hybrid = j.modes.local)), /modes must be exactly: local, cloud \(found: local, cloud, hybrid\)/);
creject('missing mode (no cloud)', (d) => mfEdit(d, (j) => delete j.modes.cloud), /modes must be exactly/);
creject('over the byte budget (700 KB image)', (d) => fs.writeFileSync(A(d, 'cloud/idle@2x.webp'), webp.lossless(384, true, 700_000)), /cloud: runtime bytes \d+ are not under 600000/);
creject('symlinked image', (d) => {
  fs.rmSync(A(d, 'local/idle@1x.webp'));
  fs.symlinkSync(A(d, 'local/idle@2x.webp'), A(d, 'local/idle@1x.webp'));
}, /symbolic link, refused/);
creject('symlinked mode folder', (d) => {
  fs.cpSync(A(d, 'cloud'), path.join(tmpRoot, `outside-${cn}`), { recursive: true });
  fs.rmSync(A(d, 'cloud'), { recursive: true });
  fs.symlinkSync(path.join(tmpRoot, `outside-${cn}`), A(d, 'cloud'));
}, /symbolic link, refused/);
creject('two states share one file (sleep = paused)', (d) => mfEdit(d, (j) => {
  j.modes.local.states.sleep.src = j.modes.local.states.paused.src;
  j.modes.local.states.sleep.src2x = j.modes.local.states.paused.src2x;
}), /is used by paused\./);
creject('rendering is not state-composite', (d) => mfEdit(d, (j) => (j.rendering = 'layers')), /rendering must be "state-composite"/);
creject('id does not match the folder', (d) => mfEdit(d, (j) => (j.id = 'other')), /does not match folder/);
creject('schemaVersion 2', (d) => mfEdit(d, (j) => (j.schemaVersion = 2)), /schemaVersion must be 1/);
creject('maxMountedLayers 3', (d) => mfEdit(d, (j) => (j.maxMountedLayers = 3)), /maxMountedLayers must be an integer 1\.\.2/);
creject('transitionMs 5000', (d) => mfEdit(d, (j) => (j.transitionMs = 5000)), /transitionMs must be an integer 0\.\.400/);
creject('states.json is not JSON', (d) => fs.writeFileSync(A(d, 'states.json'), '{nope'), /states\.json: /);
creject('missing states.json', (d) => fs.rmSync(A(d, 'states.json')), /missing states\.json/);

const cok = validateCompositeDir(freshComposite(), 'finley');
try {
  assert.equal(cok.ok, true, `the untouched delivery must pass: ${cok.errors.join('; ')}`);
  assert.equal(cok.files.length, 29);
  assert.equal(cok.files.filter((f) => !f.endsWith('.webp') && f !== 'states.json').length, 0, 'only webp + manifest may ship');
  assert.deepEqual([cok.bytes.local, cok.bytes.cloud], [300060, 289036]);
  assert.deepEqual(cok.warnings, []);
  console.log(`ok   untouched finley passes (${cok.files.length - 1} webp + manifest; local ${cok.bytes.local} B, cloud ${cok.bytes.cloud} B)`);
} catch (e) {
  failed++;
  console.log(`FAIL ${e.message}`);
}
{
  // synthetic files built byte by byte are accepted by the parser too (positive controls for each container shape)
  const shapes = [
    ['lossless VP8L with alpha', webp.lossless(192, true), 192],
    ['lossy VP8 + ALPH in VP8X', webp.lossyAlpha(384), 384],
  ];
  for (const [name, buf, px] of shapes) {
    const r = checkWebp(buf, px);
    if (r.errors.length === 0 && r.info.alpha === true) console.log(`ok   accepts synthetic ${name}`);
    else {
      failed++;
      console.log(`FAIL synthetic ${name}: ${r.errors.join('; ')}`);
    }
  }
}
{
  // a runtimeBytes mismatch is only a warning
  const d = freshComposite();
  mfEdit(d, (j) => (j.modes.local.runtimeBytes = 123));
  const r = validateCompositeDir(d, 'finley');
  if (r.ok && r.warnings.length === 1 && /runtimeBytes 123 differs/.test(r.warnings[0])) console.log('ok   runtimeBytes mismatch is a warning, not a failure');
  else {
    failed++;
    console.log(`FAIL runtimeBytes mismatch: ok=${r.ok} warnings=${r.warnings.join('|')} errors=${r.errors.join('|')}`);
  }
}
for (const c of compositeCases) {
  const dir = freshComposite();
  c.mutate(dir);
  const r = validateCompositeDir(dir, 'finley');
  const text = r.errors.join(' | ');
  if (!r.ok && c.expect.test(text) && r.files.length === 0) console.log(`ok   rejects: ${c.name}`);
  else {
    failed++;
    console.log(`FAIL ${c.name}: ok=${r.ok} errors=${text || '(none)'}`);
  }
}

/* ---- end to end through the sync script: only webp + manifest are copied; a broken set is removed, not half-copied ---- */
{
  const src = path.join(tmpRoot, 'c-e2e-src');
  const dest = path.join(tmpRoot, 'c-e2e-dest');
  fs.cpSync(FINLEY, path.join(src, 'finley'), { recursive: true });
  // things that must never ship, even though they sit next to the runtime files
  fs.mkdirSync(path.join(src, 'finley/assets-v1/masters'), { recursive: true });
  fs.writeFileSync(path.join(src, 'finley/assets-v1/masters/local-idle.png'), makePng(192));
  const registry = path.join(tmpRoot, 'c-registry.ts');
  fs.writeFileSync(registry, `export const SKINS = [\n  { id: 'finley', name: '魚先生', family: 'quiet-desk', kind: 'state-composite' },\n];\n`);
  const run = () =>
    spawnSync(process.execPath, [path.join(ROOT, 'scripts/sync-skins.mjs'), '--src', src, '--dest', dest, '--tokens-css', path.join(tmpRoot, 'c-t.css'), '--family-json', path.join(tmpRoot, 'c-f.json'), '--registry', registry], { encoding: 'utf8' });
  const walk = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)) : []);
  const r1 = run();
  const shipped = walk(path.join(dest, 'finley')).map((f) => path.relative(path.join(dest, 'finley'), f));
  const checks1 = [
    ['sync of the good set exits 0 and says PASS finley', r1.status === 0 && /PASS\s+finley/.test(r1.stdout)],
    ['exactly 28 webp + states.json are copied', shipped.filter((f) => f.endsWith('.webp')).length === 28 && shipped.includes('composite/states.json') && shipped.length === 29],
    ['no PNG, no masters/, no preview or prompts are copied', !shipped.some((f) => /\.png$|masters|preview|PROMPTS|validation|resolve-state|DELIVERY/.test(f))],
  ];
  // break one image, run again: nothing stays
  fs.writeFileSync(path.join(src, 'finley/assets-v1/local/sleep@1x.webp'), webp.lossless(192, false));
  const r2 = run();
  const left = walk(path.join(dest, 'finley'));
  const checks2 = [
    ['sync of a broken set reports COMPOSITE-REJECT and exits 1', /COMPOSITE-REJECT finley/.test(r2.stdout) && r2.status === 1],
    ['broken set: the older synced copy is removed (skin unavailable, nothing half-copied)', left.length === 0],
  ];
  // symlinked skin image is refused
  fs.rmSync(path.join(src, 'finley/assets-v1/local/sleep@1x.webp'));
  fs.symlinkSync(path.join(src, 'finley/assets-v1/local/idle@1x.webp'), path.join(src, 'finley/assets-v1/local/sleep@1x.webp'));
  const r3 = run();
  const checks3 = [['symlinked image: rejected through the sync script too', /COMPOSITE-REJECT finley/.test(r3.stdout) && /symbolic link, refused/.test(r3.stdout) && r3.status === 1]];
  for (const [name, pass] of [...checks1, ...checks2, ...checks3]) {
    if (pass) console.log(`ok   e2e (composite): ${name}`);
    else {
      failed++;
      console.log(`FAIL e2e (composite): ${name}\n${r1.stdout}\n${r2.stdout}\n${r3.stdout}`);
    }
  }
}

console.log(failed ? `\n${failed} FAILED (${okCount} ok)` : `\nall ${okCount} checks passed`);
process.exit(failed ? 1 : 0);
