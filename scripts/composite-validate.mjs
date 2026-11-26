/**
 * Validation of a `state-composite` skin (one complete transparent image per mode and state; no layers).
 * First user: 魚先生 (finley), docs/design/skins/finley/assets-v1/DELIVERY.zh-TW.md.
 *
 * Pure: reads <skinDir>/assets-v1/states.json plus the WebP files it references, returns errors, warnings
 * and the exact list of files that may be shipped (the manifest and the WebP files, nothing else: no PNG
 * backups, no masters/, no previews or prompts). All-or-nothing: any error and `files` is empty.
 *
 * WebP is parsed by hand (RIFF container + VP8X / VP8 / VP8L headers) so there is no dependency.
 * The frontend re-checks the manifest shape at runtime (src/skins/composite/schema.ts). Keep both in step.
 */
import fs from 'node:fs';
import path from 'node:path';

export const COMPOSITE_DIR = 'assets-v1';
export const MANIFEST_FILE = 'states.json';
export const COMPOSITE_MODES = ['local', 'cloud'];
export const COMPOSITE_STATE_NAMES = ['idle', 'listening', 'processing', 'approval', 'suggestion', 'paused', 'sleep'];
export const COMPOSITE_SCALES = { src: 192, src2x: 384 };
/** runtime bytes of one mode (both scales, all seven states) must stay below this */
export const MAX_MODE_BYTES = 600_000;
export const MAX_COMPOSITE_MOUNTED = 2;
const MAX_JSON_BYTES = 64 * 1024;
const MAX_TRANSITION_MS = 400;
const SAFE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** relative path: lowercase segments of [a-z0-9@._-], no leading dot, no ".." anywhere */
const SAFE_PATH = /^[a-z0-9][a-z0-9@._-]*(?:\/[a-z0-9][a-z0-9@._-]*)*$/;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/* ------------------------------------------------------------------ */
/* WebP                                                                */
/* ------------------------------------------------------------------ */

/**
 * Checks one WebP file: RIFF/WEBP container, chunk walk, canvas size, a real alpha channel.
 * @returns {{ errors: string[], info: { format?: string, width?: number, height?: number, alpha?: boolean } }}
 */
export function checkWebp(buf, expected) {
  const errors = [];
  const info = {};
  if (buf.length < 30 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') {
    return { errors: ['not a WebP file (no RIFF/WEBP signature)'], info };
  }
  const riffEnd = buf.readUInt32LE(4) + 8;
  if (riffEnd !== buf.length) return { errors: [`RIFF size says ${riffEnd} bytes but the file has ${buf.length}`], info };

  /** @type {{ id: string, off: number, size: number }[]} */
  const chunks = [];
  let off = 12;
  while (off < riffEnd) {
    if (off + 8 > riffEnd) return { errors: ['truncated chunk header'], info };
    const id = buf.toString('latin1', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (off + 8 + size > riffEnd) return { errors: [`chunk ${id} runs past the end of the file`], info };
    chunks.push({ id, off: off + 8, size });
    off += 8 + size + (size & 1);
  }
  if (chunks.length === 0) return { errors: ['no chunks'], info };

  const first = chunks[0];
  let canvasW;
  let canvasH;
  let vp8xAlpha = false;
  if (first.id === 'VP8X') {
    if (first.size < 10) return { errors: ['VP8X chunk is too small'], info };
    const flags = buf[first.off];
    vp8xAlpha = (flags & 0x10) !== 0;
    if (flags & 0x02) errors.push('animated WebP is not allowed');
    canvasW = 1 + buf.readUIntLE(first.off + 4, 3);
    canvasH = 1 + buf.readUIntLE(first.off + 7, 3);
  } else if (first.id !== 'VP8 ' && first.id !== 'VP8L') {
    return { errors: [`first chunk is ${JSON.stringify(first.id)}, expected VP8X, VP8 or VP8L`], info };
  }
  if (chunks.some((c) => c.id === 'ANIM' || c.id === 'ANMF')) errors.push('animated WebP is not allowed');

  const image = chunks.find((c) => c.id === 'VP8 ' || c.id === 'VP8L');
  if (!image) return { errors: [...errors, 'no VP8 / VP8L image chunk'], info };
  info.format = image.id === 'VP8L' ? 'lossless (VP8L)' : 'lossy (VP8)';

  let w;
  let h;
  let alpha = false;
  if (image.id === 'VP8 ') {
    if (image.size < 10 || (buf[image.off] & 1) !== 0 || buf[image.off + 3] !== 0x9d || buf[image.off + 4] !== 0x01 || buf[image.off + 5] !== 0x2a) {
      return { errors: [...errors, 'VP8 frame header is invalid'], info };
    }
    w = buf.readUInt16LE(image.off + 6) & 0x3fff;
    h = buf.readUInt16LE(image.off + 8) & 0x3fff;
    // lossy VP8 carries alpha only in a separate ALPH chunk inside a VP8X container
    alpha = first.id === 'VP8X' && vp8xAlpha && chunks.some((c) => c.id === 'ALPH' && c.size > 1);
  } else {
    if (image.size < 5 || buf[image.off] !== 0x2f) return { errors: [...errors, 'VP8L header is invalid'], info };
    const bits = buf.readUInt32LE(image.off + 1);
    w = (bits & 0x3fff) + 1;
    h = ((bits >>> 14) & 0x3fff) + 1;
    alpha = ((bits >>> 28) & 1) === 1 && (first.id !== 'VP8X' || vp8xAlpha);
    if (((bits >>> 29) & 7) !== 0) errors.push('unsupported VP8L version');
  }
  info.width = canvasW ?? w;
  info.height = canvasH ?? h;
  info.alpha = alpha;
  if (canvasW !== undefined && (canvasW !== w || canvasH !== h)) errors.push(`canvas ${canvasW}x${canvasH} differs from the image ${w}x${h}`);
  if (w !== expected || h !== expected) errors.push(`is ${w}x${h}, expected ${expected}x${expected}`);
  if (!alpha) errors.push(`has no alpha channel (${info.format}${first.id === 'VP8X' ? '' : ', no VP8X container'})`);
  return { errors, info };
}

/* ------------------------------------------------------------------ */
/* manifest + folder                                                   */
/* ------------------------------------------------------------------ */

/** a manifest path value -> error text, or null when it is a safe relative .webp path */
export function pathProblem(p) {
  if (typeof p !== 'string' || p.length === 0) return 'is not a string';
  if (p.length > 128) return 'is too long';
  if (p.includes('\\') || p.startsWith('/') || /^[a-zA-Z]:/.test(p) || p.includes('..')) return 'is not a relative path inside the skin folder';
  if (!SAFE_PATH.test(p)) return 'uses characters outside a-z 0-9 @ . _ - and /';
  if (!p.endsWith('.webp')) return 'is not a .webp file';
  return null;
}

/**
 * @returns {{ ok: boolean, absent?: boolean, errors: string[], warnings: string[], files: string[],
 *             bytes: { local: number, cloud: number, manifest: number, total: number }, manifest?: object }}
 *   files: paths relative to assets-v1 that may be copied (only when ok): the manifest and the WebP files.
 */
export function validateCompositeDir(skinDir, skinId) {
  const errors = [];
  const warnings = [];
  const none = { local: 0, cloud: 0, manifest: 0, total: 0 };
  const fail = () => ({ ok: false, errors, warnings, files: [], bytes: none });
  const root = path.join(skinDir, COMPOSITE_DIR);

  let rootStat;
  try {
    rootStat = fs.lstatSync(root);
  } catch {
    return { ok: false, absent: true, errors: [`no ${COMPOSITE_DIR}/ folder`], warnings, files: [], bytes: none };
  }
  if (!rootStat.isDirectory()) {
    errors.push(`${COMPOSITE_DIR} is not a real folder (symbolic links are refused)`);
    return fail();
  }
  const realRoot = fs.realpathSync(root);

  /* ---- manifest ---- */
  const mfile = path.join(root, MANIFEST_FILE);
  let manifest;
  let manifestBytes = 0;
  try {
    const st = fs.lstatSync(mfile);
    if (!st.isFile()) throw new Error('not a regular file (symbolic links are refused)');
    if (st.size > MAX_JSON_BYTES) throw new Error(`larger than ${MAX_JSON_BYTES} bytes`);
    manifestBytes = st.size;
    manifest = JSON.parse(fs.readFileSync(mfile, 'utf8'));
  } catch (e) {
    errors.push(fs.existsSync(mfile) ? `${MANIFEST_FILE}: ${e.message}` : `missing ${MANIFEST_FILE}`);
    return fail();
  }
  if (!isObj(manifest)) {
    errors.push(`${MANIFEST_FILE} must be an object`);
    return fail();
  }
  if (!SAFE_ID.test(skinId)) errors.push('folder name is not a valid skin id');
  if (manifest.schemaVersion !== 1) errors.push('schemaVersion must be 1');
  if (manifest.rendering !== 'state-composite') errors.push('rendering must be "state-composite"');
  if (manifest.id !== skinId) errors.push(`manifest id "${manifest.id}" does not match folder "${skinId}"`);
  if (!Number.isInteger(manifest.transitionMs) || manifest.transitionMs < 0 || manifest.transitionMs > MAX_TRANSITION_MS) {
    errors.push(`transitionMs must be an integer 0..${MAX_TRANSITION_MS}`);
  }
  if (!Number.isInteger(manifest.maxMountedLayers) || manifest.maxMountedLayers < 1 || manifest.maxMountedLayers > MAX_COMPOSITE_MOUNTED) {
    errors.push(`maxMountedLayers must be an integer 1..${MAX_COMPOSITE_MOUNTED}`);
  }
  if (!isObj(manifest.modes)) {
    errors.push('modes must be an object');
    return fail();
  }
  const modeNames = Object.keys(manifest.modes).sort().join(',');
  if (modeNames !== [...COMPOSITE_MODES].sort().join(',')) {
    errors.push(`modes must be exactly: ${COMPOSITE_MODES.join(', ')} (found: ${Object.keys(manifest.modes).join(', ') || 'none'})`);
  }
  if (!COMPOSITE_MODES.includes(manifest.defaultMode)) errors.push('defaultMode must be "local" or "cloud"');
  if (!COMPOSITE_STATE_NAMES.includes(manifest.defaultState)) errors.push('defaultState must be one of the seven states');

  /** [mode, state, key, relPath] */
  const refs = [];
  for (const mode of COMPOSITE_MODES) {
    const m = manifest.modes[mode];
    if (!isObj(m)) continue;
    if (typeof m.label !== 'string' || !m.label || m.label.length > 16) errors.push(`modes.${mode}.label must be a short string`);
    if (!isObj(m.states)) {
      errors.push(`modes.${mode}.states must be an object`);
      continue;
    }
    const names = Object.keys(m.states).sort().join(',');
    if (names !== [...COMPOSITE_STATE_NAMES].sort().join(',')) {
      errors.push(`modes.${mode}.states must be exactly: ${COMPOSITE_STATE_NAMES.join(', ')} (found: ${Object.keys(m.states).join(', ') || 'none'})`);
    }
    for (const state of COMPOSITE_STATE_NAMES) {
      const s = m.states[state];
      if (s === undefined) continue;
      const w = `modes.${mode}.states.${state}`;
      if (!isObj(s)) {
        errors.push(`${w} is not an object`);
        continue;
      }
      if (typeof s.label !== 'string' || !s.label || s.label.length > 32) errors.push(`${w}.label must be a short string`);
      for (const key of ['src', 'src2x']) {
        const problem = pathProblem(s[key]);
        if (problem) errors.push(`${w}.${key} ${JSON.stringify(s[key])} ${problem}`);
        else refs.push([mode, state, key, s[key]]);
      }
    }
    // every file must be its own image: sleep and paused (or any two states) sharing a file would be indistinguishable
    const seen = new Map();
    for (const [, rs, rk, rp] of refs.filter((r) => r[0] === mode)) {
      const prev = seen.get(rp);
      if (prev) errors.push(`modes.${mode}: ${rp} is used by ${prev} and by ${rs}.${rk}`);
      else seen.set(rp, `${rs}.${rk}`);
    }
  }
  if (errors.length) return fail();

  /* ---- files ---- */
  const bytes = { local: 0, cloud: 0, manifest: manifestBytes, total: manifestBytes };
  const ship = [MANIFEST_FILE];
  for (const [mode, state, key, rel] of refs) {
    const full = path.join(root, rel);
    const label = `${mode}/${state} (${key}) ${rel}`;
    // every component below the skin folder must be a real file/folder, never a link
    let walk = root;
    let bad = false;
    for (const part of rel.split('/')) {
      walk = path.join(walk, part);
      let st;
      try {
        st = fs.lstatSync(walk);
      } catch {
        errors.push(`${label}: missing`);
        bad = true;
        break;
      }
      if (st.isSymbolicLink()) {
        errors.push(`${label}: symbolic link, refused`);
        bad = true;
        break;
      }
    }
    if (bad) continue;
    const st = fs.lstatSync(full);
    if (!st.isFile()) {
      errors.push(`${label}: not a regular file`);
      continue;
    }
    if (!fs.realpathSync(full).startsWith(realRoot + path.sep)) {
      errors.push(`${label}: resolves outside the skin folder`);
      continue;
    }
    const r = checkWebp(fs.readFileSync(full), COMPOSITE_SCALES[key]);
    for (const e of r.errors) errors.push(`${rel}: ${e}`);
    bytes[mode] += st.size;
    bytes.total += st.size;
    ship.push(rel);
  }
  for (const mode of COMPOSITE_MODES) {
    if (bytes[mode] >= MAX_MODE_BYTES) errors.push(`${mode}: runtime bytes ${bytes[mode]} are not under ${MAX_MODE_BYTES}`);
    const declared = manifest.modes[mode].runtimeBytes;
    if (declared !== undefined && declared !== bytes[mode]) {
      warnings.push(`${mode}: manifest runtimeBytes ${declared} differs from the files' ${bytes[mode]} bytes`);
    }
  }
  if (errors.length) return fail();
  return { ok: true, errors, warnings, files: ship, bytes, manifest };
}
