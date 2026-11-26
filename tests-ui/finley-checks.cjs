/**
 * 魚先生 (finley, state-composite) checks, run from capture.cjs (`node tests-ui/capture.cjs <url> finley`).
 * Every check name says what rule it proves. Identity of an image is proven by content: the SHA-256 of the bytes the page
 * actually loaded must equal the SHA-256 of the designer's file for that mode / state / scale.
 */
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const FIN_DIR = path.join(__dirname, '..', 'docs', 'design', 'skins', 'finley', 'assets-v1');
const MODES = ['local', 'cloud'];
const MODE_LABEL = { local: '地端', cloud: '雲端' };
/** app state -> the designer's state (hard rule 4) */
const FILE_OF = { idle: 'idle', listening: 'listening', working: 'processing', awaiting: 'approval', suggestion: 'suggestion', dnd: 'paused', sleep: 'sleep' };
const APP_STATES = Object.keys(FILE_OF);
const STATE_LABEL = { idle: '待命', listening: '正在聆聽', working: '處理中', awaiting: '等你確認', suggestion: '有建議', dnd: '勿擾中', sleep: '休眠' };
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** `local/processing@2x` -> sha256 of the designer's file; REV is the inverse */
const HASH = {};
const REV = {};
for (const mode of MODES) {
  for (const st of new Set(Object.values(FILE_OF))) {
    for (const sc of [1, 2]) {
      const key = `${mode}/${st}@${sc}x`;
      const h = sha(fs.readFileSync(path.join(FIN_DIR, mode, `${st}@${sc}x.webp`)));
      HASH[key] = h;
      REV[h] = key;
    }
  }
}

module.exports = async function runFinley({ browser, BASE, OUT, check, watch, shot, LAYOUT, contactSheet }) {
  const { COLLAPSED: CW, EXPANDED: EW, SPRITE: SP } = LAYOUT;
  const CC = CW / 2;
  const EC = EW / 2;
  const FOUT = path.join(OUT, 'finley');
  fs.mkdirSync(FOUT, { recursive: true });
  const savePng = (name) => path.join(FOUT, `${name}.png`);

  const keyCache = new Map();
  /** which designer file is this URL? (by content) */
  async function keyOfUrl(ctx, url) {
    if (keyCache.has(url)) return keyCache.get(url);
    const r = await ctx.request.get(url);
    const k = REV[sha(await r.body())] ?? 'UNKNOWN';
    keyCache.set(url, k);
    return k;
  }
  /** keys of every composite <img> currently mounted in the page */
  async function mountedKeys(ctx, pg) {
    const srcs = await pg.locator('.csprite img').evaluateAll((els) => els.map((e) => e.src));
    return Promise.all(srcs.map((s) => keyOfUrl(ctx, s)));
  }
  const finleyHashes = new Set(Object.values(HASH));
  const css = (pg, sel, props) =>
    pg.evaluate(({ sel, props }) => { const e = document.querySelector(sel); const c = getComputedStyle(e); return Object.fromEntries(props.map((p) => [p, c.getPropertyValue(p)])); }, { sel, props });
  const waitMode = (pg, mode) => pg.waitForSelector(`.csprite[data-mode="${mode}"]`, { timeout: 5000 });
  const imgsReady = (pg) => pg.waitForFunction(() => { const i = [...document.querySelectorAll('.csprite img')]; return i.length > 0 && i.every((x) => x.complete && x.naturalWidth > 0); });
  const newCtx = (extra = {}) => browser.newContext({ deviceScaleFactor: 2, timezoneId: 'Asia/Taipei', locale: 'zh-TW', reducedMotion: 'reduce', viewport: { width: CW, height: CW }, ...extra });

  check('finley fixture: the 28 designer files are all distinct (so identity by content is meaningful)', Object.keys(HASH).length === 28 && finleyHashes.size === 28);

  /* ================= 1. contact sheets: 14 mode x state images in the 128 px box on white / black / vivid ================= */
  const SHEET_BG = { white: '#ffffff', black: '#000000', vivid: '#ff2d95' };
  for (const [bgName, bg] of Object.entries(SHEET_BG)) {
    const ctx = await newCtx();
    const pg = await ctx.newPage();
    watch(pg, `finley-sheet-${bgName}`);
    const files = [];
    let loadedOk = true;
    const detail = [];
    for (const mode of MODES) {
      for (const st of ['idle', 'listening', 'working', 'awaiting', 'suggestion', 'dnd', 'sleep']) {
        await pg.goto(`${BASE}/floating.html?theme=light&skin=finley&state=${st}&dock=none`);
        await pg.waitForSelector('[data-testid="float-expanded"]');
        await pg.evaluate((m) => window.__lumaMock.setExecutionMode(m), mode);
        await waitMode(pg, mode);
        await imgsReady(pg);
        await pg.evaluate((c) => { document.documentElement.style.background = c; }, bg);
        const info = await pg.locator('.csprite img').evaluateAll((els) => els.map((e) => ({ n: e.naturalWidth, h: e.naturalHeight, w: e.getBoundingClientRect().width, hh: e.getBoundingClientRect().height, src: e.src })));
        const k = await keyOfUrl(ctx, info[0].src);
        const want = `${mode}/${FILE_OF[st]}@2x`;
        if (info.length !== 1 || !(info[0].n > 0) || k !== want) { loadedOk = false; detail.push(`${mode}/${st}: got ${k}, want ${want}, imgs ${info.length}`); }
        if (bgName === 'white') check(`mapping ${st} -> ${FILE_OF[st]} shows ${want} (${mode})`, info.length === 1 && info[0].n > 0 && k === want, `${k}`);
        const f = savePng(`sheet-${bgName}-${mode}-${st}`);
        await pg.screenshot({ path: f });
        files.push({ src: f, caption: `${mode} ${st}` });
      }
    }
    check(`contact sheet on ${bgName}: 14 images rendered, each naturalWidth > 0 and the expected file for its mode/state`, loadedOk && files.length === 14, detail.join('; '));
    await ctx.close();
    await contactSheet(browser, files, 7, `finley-sheet-${bgName}`, bg, CW);
  }

  /* ================= 2. density: @1x vs @2x, and preloading all 14 ================= */
  for (const dpr of [1, 2]) {
    const ctx = await newCtx({ deviceScaleFactor: dpr });
    const pg = await ctx.newPage();
    watch(pg, `finley-dpr${dpr}`);
    await pg.goto(`${BASE}/floating.html?theme=light&skin=finley&dock=none`);
    await pg.waitForSelector('.csprite');
    await imgsReady(pg);
    await pg.waitForTimeout(500);
    const k = (await mountedKeys(ctx, pg))[0];
    check(`devicePixelRatio ${dpr}: the @${dpr}x image is chosen (128 px canvas x ${dpr})`, k === `cloud/idle@${dpr}x`, k);
    const entries = await pg.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name).filter((n) => /\.webp/.test(n)));
    const want = dpr === 1 ? '@1x' : '@2x';
    const other = dpr === 1 ? '@2x' : '@1x';
    const uniq = new Set(entries.filter((n) => n.includes(want)));
    check(`devicePixelRatio ${dpr}: all 14 images (7 states x 2 modes) are preloaded at ${want}, none at ${other}`, uniq.size === 14 && !entries.some((n) => n.includes(other)), `${uniq.size} ${want} requests, ${entries.length} total webp requests`);
    await ctx.close();
  }

  /* ================= 3. box geometry: 128 px canvas on a 96 px sprite, not cropped, hit area unchanged ================= */
  for (const wheel of [false, true]) {
    const size = wheel ? EW : CW;
    const ctx = await newCtx({ viewport: { width: size, height: size } });
    const pg = await ctx.newPage();
    watch(pg, `finley-box-${wheel ? 'wheel' : 'collapsed'}`);
    await pg.goto(`${BASE}/floating.html?theme=light&backdrop=light&skin=finley&dock=none`);
    await pg.waitForSelector('.csprite');
    await imgsReady(pg);
    const c = size / 2;
    if (wheel) {
      await pg.mouse.move(c, c);
      await pg.waitForSelector('.wheel', { state: 'attached', timeout: 3000 });
      await pg.waitForTimeout(250);
    }
    const g = await pg.evaluate(() => {
      const img = document.querySelector('.csprite img');
      const ir = img.getBoundingClientRect();
      const btn = document.querySelector('.float__sprite').getBoundingClientRect();
      const box = document.querySelector('.csprite').getBoundingClientRect();
      const clippers = [];
      for (let e = img.parentElement; e; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.overflow !== 'visible' || cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || cs.clipPath !== 'none') {
          const r = e.getBoundingClientRect();
          clippers.push({ el: e.className || e.tagName, contains: r.left <= ir.left + 0.01 && r.top <= ir.top + 0.01 && r.right >= ir.right - 0.01 && r.bottom >= ir.bottom - 0.01 });
        }
      }
      const hit = (x, y) => { const e = document.elementFromPoint(x, y); return e ? (e.closest('.float__sprite') ? 'button' : e.className || e.tagName) : null; };
      return {
        img: [ir.x, ir.y, ir.width, ir.height], btn: [btn.x, btn.y, btn.width, btn.height], box: [box.width, box.height],
        natural: [img.naturalWidth, img.naturalHeight], fit: getComputedStyle(img).objectFit, clippers,
        hitCentre: hit(innerWidth / 2, innerHeight / 2),
        // inside the 128 px image box but outside the 96 px button: left strip, a corner, right strip, top, bottom
        hitPad: [hit(innerWidth / 2 - 56, innerHeight / 2), hit(innerWidth / 2 - 60, innerHeight / 2 - 60), hit(innerWidth / 2 + 56, innerHeight / 2), hit(innerWidth / 2, innerHeight / 2 - 56), hit(innerWidth / 2, innerHeight / 2 + 56)],
        hitJustInside: hit(innerWidth / 2 - 46, innerHeight / 2),
        wheelItems: document.querySelectorAll('.wheel__item').length,
      };
    });
    const tag = wheel ? 'wheel open' : `collapsed ${CW}x${CW}`;
    check(`${tag}: image box is a ${128} px square (character ~96 px = 75% of it), centred on the ${SP} px sprite`, Math.abs(g.img[2] - 128) < 0.01 && Math.abs(g.img[3] - 128) < 0.01 && Math.abs(g.img[0] + 64 - c) < 0.5 && Math.abs(g.img[1] + 64 - c) < 0.5, JSON.stringify(g.img));
    check(`${tag}: sprite box ${SP} px, button hit area still ${SP} px`, g.box[0] === SP && g.box[1] === SP && g.btn[2] === SP && g.btn[3] === SP, `box ${g.box}, button ${g.btn}`);
    check(`${tag}: not cropped or stretched (source ${g.natural.join('x')} is square, object-fit ${g.fit}, rendered square)`, g.natural[0] === g.natural[1] && g.fit === 'contain' && Math.abs(g.img[2] - g.img[3]) < 0.01);
    check(`${tag}: no ancestor clips the image (every overflow/clip ancestor contains the whole 128 px box)`, g.clippers.every((x) => x.contains), JSON.stringify(g.clippers));
    check(`${tag}: pointer hits the button in its 96 px area only; the transparent padding captures nothing`, g.hitCentre === 'button' && g.hitJustInside === 'button' && g.hitPad.every((h) => h !== 'button'), `${g.hitCentre} / ${g.hitJustInside} / ${g.hitPad.join(',')}`);
    if (wheel) check('wheel open: still six wheel items and the sprite is centred', g.wheelItems === 6 && Math.abs(g.btn[0] + SP / 2 - c) < 0.5);
    await shot(pg, wheel ? 'finley-wheel-open' : 'finley-collapsed-window').catch(() => {});
    await ctx.close();
  }

  /* ================= 4. transparency over a loud checkerboard: collapsed window and wheel open ================= */
  for (const wheel of [false, true]) {
    const size = wheel ? EW : CW;
    const ctx = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: size + 40, height: size + 40 } });
    const t = await ctx.newPage();
    watch(t, 'finley-transparency');
    const board = `background-color:#ff00ff;background-image:linear-gradient(45deg,#00ff00 25%,transparent 25%,transparent 75%,#00ff00 75%),linear-gradient(45deg,#00ff00 25%,transparent 25%,transparent 75%,#00ff00 75%);background-size:20px 20px;background-position:0 0,10px 10px`;
    const frame = (on) => `<body style="margin:0;${board}"><div style="position:absolute;left:20px;top:20px;width:${size}px;height:${size}px">` + (on ? `<iframe id=f src="${BASE}/floating.html?theme=light&dock=none&skin=finley" style="border:0;width:${size}px;height:${size}px;background:transparent"></iframe>` : '') + '</div></body>';
    await t.setContent(frame(false));
    const bare = await t.screenshot();
    await t.setContent(frame(true));
    const fr = t.frameLocator('#f');
    await fr.locator('.csprite img').waitFor();
    await t.waitForTimeout(700);
    if (wheel) {
      await t.mouse.move(20 + size / 2, 20 + size / 2);
      await fr.locator('.wheel').waitFor({ state: 'attached' });
      await t.waitForTimeout(300);
    }
    const withFrame = await t.screenshot();
    fs.writeFileSync(savePng(`transparency-${wheel ? 'wheel-' : 'collapsed-'}checkerboard`), withFrame);
    // the outer page is about:blank: hand it the image bytes as a data: URL so its canvas is not tainted
    const imgSrc = 'data:image/webp;base64,' + (await (await ctx.request.get(await fr.locator('.csprite img').first().evaluate((e) => e.src))).body()).toString('base64');
    const verdict = await t.evaluate(async ({ a, b, src, size, wheel, L }) => {
      const load = (u) => new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = j; i.src = u; });
      const [A, B, S] = await Promise.all([load('data:image/png;base64,' + a), load('data:image/png;base64,' + b), load(src)]);
      const px = (img, w, h) => { const c = document.createElement('canvas'); c.width = w ?? img.width; c.height = h ?? img.height; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, c.width, c.height); return x.getImageData(0, 0, c.width, c.height); };
      const pa = px(A), pb = px(B);
      const cx = 20 + size / 2, cy = 20 + size / 2;
      // the 128 px image box: its alpha at the rendered size tells where art may be painted
      const alpha = px(S, 128, 128);
      const bx = cx - 64, by = cy - 64;
      const near = (x, y) => { // art alpha within 2 px of (x, y) (resampling slack)
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const ax = x - bx + dx, ay = y - by + dy;
          if (ax >= 0 && ay >= 0 && ax < 128 && ay < 128 && alpha.data[(ay * 128 + ax) * 4 + 3] > 0) return true;
        }
        return false;
      };
      const cards = [];
      if (wheel) for (let i = 0; i < 6; i++) { const ang = ((-90 + 60 * i) * Math.PI) / 180; cards.push([cx + Math.round(L.RX * Math.cos(ang)) - L.ITEM_W / 2 - 32, cy + Math.round(L.RY * Math.sin(ang)) - L.ITEM_H / 2 - 32, L.ITEM_W + 64, L.ITEM_H + 64]); }
      let outsideDiff = 0, outsideTotal = 0, insideDiff = 0, insideTotal = 0, artPixels = 0;
      for (let y = 0; y < pa.height; y++) for (let x = 0; x < pa.width; x++) {
        const i = (y * pa.width + x) * 4;
        const d = Math.abs(pa.data[i] - pb.data[i]) + Math.abs(pa.data[i + 1] - pb.data[i + 1]) + Math.abs(pa.data[i + 2] - pb.data[i + 2]) > 6;
        const inBox = x >= bx && x < bx + 128 && y >= by && y < by + 128;
        if (cards.some(([rx, ry, rw, rh]) => x >= rx && x < rx + rw && y >= ry && y < ry + rh)) continue;
        if (!inBox) { outsideTotal++; if (d) outsideDiff++; continue; }
        if (near(x, y)) { artPixels++; continue; }
        insideTotal++;
        if (d) insideDiff++;
      }
      return { outsideDiff, outsideTotal, insideDiff, insideTotal, artPixels };
    }, { a: bare.toString('base64'), b: withFrame.toString('base64'), src: imgSrc, size, wheel, L: LAYOUT });
    const tag = wheel ? 'wheel open' : 'collapsed window';
    check(`transparent outside the 128 px image box over a checkerboard (${tag})`, verdict.outsideDiff === 0, `${verdict.outsideDiff} of ${verdict.outsideTotal} differ`);
    check(`transparent where the art's alpha is 0 inside the image box: no opaque rectangle (${tag})`, verdict.insideDiff === 0 && verdict.artPixels > 1000, `${verdict.insideDiff} of ${verdict.insideTotal} differ; ${verdict.artPixels} art pixels`);
    await ctx.close();
  }
  {
    const ctx = await newCtx();
    const pg = await ctx.newPage();
    await pg.goto(`${BASE}/floating.html?theme=light&dock=none&skin=finley`);
    await pg.waitForSelector('.csprite img');
    const bgs = await pg.evaluate(() => ['html', 'body', '#root', '.float', '.float__sprite', '.csprite', '.csprite__canvas', '.csprite__img'].map((q) => `${q}:${getComputedStyle(document.querySelector(q)).backgroundColor}|${getComputedStyle(document.querySelector(q)).boxShadow}|${getComputedStyle(document.querySelector(q)).filter}`));
    check('no background, shadow or filter on any element around the composite sprite', bgs.every((x) => x.endsWith(':rgba(0, 0, 0, 0)|none|none') || /:rgba\(0, 0, 0, 0\)\|none\|none$/.test(x)), bgs.join(' '));
    await ctx.close();
  }

  /* ================= 5. no looping animation, settled ================= */
  {
    const ctx = await newCtx({ reducedMotion: 'no-preference' });
    const pg = await ctx.newPage();
    watch(pg, 'finley-settled');
    await pg.goto(`${BASE}/floating.html?theme=light&skin=finley&dock=none&state=idle`);
    await pg.waitForSelector('.csprite img');
    await pg.waitForTimeout(800);
    const r = await pg.evaluate(() => ({
      anims: document.getAnimations().filter((a) => a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest('.csprite')).length,
      all: document.getAnimations().length,
      names: [...document.querySelectorAll('.csprite, .csprite *')].map((e) => getComputedStyle(e).animationName + '/' + getComputedStyle(e).transitionProperty + '/' + getComputedStyle(e).filter),
    }));
    check('settled composite sprite: getAnimations() is empty (no CSS animation, no loop)', r.anims === 0, `${r.anims} on the sprite, ${r.all} in the document`);
    await pg.waitForTimeout(3000);
    const later = await pg.evaluate(() => document.getAnimations().filter((a) => a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest('.csprite')).length);
    check('still no animation 3 s later (nothing loops or re-arms itself)', later === 0, String(later));
    await ctx.close();
  }

  /* ================= 6. sleep vs dnd, across windows; non-sleep skins show paused art with the 休眠 name ================= */
  {
    const ctx = await newCtx({ viewport: { width: 760, height: 900 } });
    const float = await ctx.newPage();
    await float.setViewportSize({ width: CW, height: CW });
    watch(float, 'finley-sleep-float');
    await float.goto(`${BASE}/floating.html?theme=light&backdrop=light&skin=finley&dock=none`);
    await float.waitForSelector('.csprite');
    const sp = await ctx.newPage();
    watch(sp, 'finley-sleep-settings');
    await sp.goto(`${BASE}/settings.html?theme=light&tab=observation`);
    const dndSw = sp.getByRole('switch', { name: '勿擾' });
    const sleepSw = sp.getByRole('switch', { name: '休眠' });
    await dndSw.waitFor();
    const state = () => float.locator('[data-testid="float-expanded"]').getAttribute('data-state');
    const name = () => float.locator('.float__sprite').getAttribute('aria-label');
    const key = async () => (await mountedKeys(ctx, float)).at(-1);
    const settle = () => float.waitForTimeout(500);
    check('sleep switch (休眠) sits beside 勿擾 with a help line that distinguishes the two', (await sp.locator('[data-testid="sleep-setting"] .field__help').innerText()).includes('勿擾') && (await sleepSw.count()) === 1);
    const idleName = await name();
    check('accessible name pattern 「魚先生 · 雲端 · 待命」', idleName === '魚先生 · 雲端 · 待命', idleName);

    await dndSw.click();
    await float.waitForSelector('[data-testid="float-expanded"][data-state="dnd"]');
    await settle();
    const pausedKey = await key();
    const pausedName = await name();
    check('dnd -> paused image, name 「魚先生 · 雲端 · 勿擾中」', pausedKey === 'cloud/paused@2x' && pausedName === '魚先生 · 雲端 · 勿擾中', `${pausedKey} / ${pausedName}`);
    await shot(float, 'finley-state-dnd-paused').catch(() => {});

    await sleepSw.click();
    await float.waitForSelector('[data-testid="float-expanded"][data-state="sleep"]');
    await settle();
    const sleepKey = await key();
    const sleepName = await name();
    check('sleep switched on while dnd is on shows the SLEEP image (not paused)', sleepKey === 'cloud/sleep@2x' && sleepKey !== pausedKey, `${sleepKey} vs ${pausedKey}`);
    check('sleep and paused differ by accessible name / tooltip text too', sleepName === '魚先生 · 雲端 · 休眠' && sleepName !== pausedName && (await float.locator('.float__sprite').getAttribute('title')) === sleepName, `${sleepName} vs ${pausedName}`);
    await shot(float, 'finley-state-sleep').catch(() => {});

    // input focus (listening) wakes the DISPLAY state only; the stored flag stays on
    const panel = await ctx.newPage();
    await panel.setViewportSize({ width: 440, height: 720 });
    await panel.goto(`${BASE}/panel.html?theme=light&mockSpeed=3`);
    await panel.waitForSelector('text=有什麼可以交給我');
    await panel.locator('textarea.composer__input').focus();
    await float.waitForSelector('[data-testid="float-expanded"][data-state="listening"]');
    check('listening (input focus) outranks sleep for the display state', (await state()) === 'listening');
    check('...but does not change the stored sleep flag', (await sleepSw.getAttribute('aria-checked')) === 'true');
    await panel.locator('textarea.composer__input').blur();
    await float.waitForSelector('[data-testid="float-expanded"][data-state="sleep"]');
    await panel.close();

    await sleepSw.click();
    await float.waitForSelector('[data-testid="float-expanded"][data-state="dnd"]');
    await settle();
    check('sleep switched off returns to dnd (paused image)', (await key()) === 'cloud/paused@2x' && (await name()) === pausedName, `${await key()}`);
    await dndSw.click();
    await float.waitForSelector('[data-testid="float-expanded"][data-state="idle"]');
    check('dnd off returns to idle', (await state()) === 'idle');

    // a skin without sleep art: paused art, but the name says 休眠 and differs from dnd
    const flat = await ctx.newPage();
    await flat.setViewportSize({ width: CW, height: CW });
    watch(flat, 'finley-sleep-flat');
    await flat.goto(`${BASE}/floating.html?theme=light&backdrop=light&skin=leaf-cloak&dock=none`);
    await flat.waitForSelector('img.sprite');
    await sleepSw.click();
    await flat.waitForSelector('[data-testid="float-expanded"][data-state="sleep"]');
    await flat.waitForTimeout(400);
    const sleepSrc = await flat.locator('img.sprite').getAttribute('src');
    const sleepFlatName = await flat.locator('.float__sprite').getAttribute('aria-label');
    await sleepSw.click();
    await dndSw.click();
    await flat.waitForSelector('[data-testid="float-expanded"][data-state="dnd"]');
    await flat.waitForTimeout(400);
    const dndSrc = await flat.locator('img.sprite').getAttribute('src');
    const dndFlatName = await flat.locator('.float__sprite').getAttribute('aria-label');
    check('flat skin (no sleep art): sleep shows its paused art', sleepSrc === dndSrc && /paused|idle/.test(sleepSrc) === true, `${sleepSrc} vs ${dndSrc}`);
    check('flat skin: sleep and dnd differ by accessible name/tooltip (休眠 vs 勿擾)', /休眠/.test(sleepFlatName) && !/勿擾/.test(sleepFlatName) && /勿擾/.test(dndFlatName) && sleepFlatName !== dndFlatName, `${sleepFlatName} | ${dndFlatName}`);
    await dndSw.click();
    await ctx.close();
  }

  /* ================= 7. live mode switching across two windows; unknown; reconnect ================= */
  {
    const ctx = await newCtx({ viewport: { width: 760, height: 1100 } });
    const A = await ctx.newPage();
    await A.setViewportSize({ width: CW, height: CW });
    const B = await ctx.newPage();
    await B.setViewportSize({ width: CW, height: CW });
    const C = await ctx.newPage();
    watch(A, 'finley-live-A');
    watch(B, 'finley-live-B');
    watch(C, 'finley-live-C');
    await A.goto(`${BASE}/floating.html?theme=light&backdrop=light&dock=none`);
    await B.goto(`${BASE}/floating.html?theme=light&backdrop=light&dock=none`);
    await C.goto(`${BASE}/settings.html?theme=light&tab=appearance&mockSpeed=3`);
    await C.waitForSelector('.skin');
    // apply Finley for real (persisted): both floating windows pick it up by event
    await C.locator('.skin[data-skin-id="finley"]').click();
    await C.getByRole('button', { name: '套用造型' }).click();
    await A.waitForSelector('.csprite', { timeout: 5000 });
    await B.waitForSelector('.csprite', { timeout: 5000 });
    for (const p of [A, B]) await p.evaluate(() => { window.__marker = 'no-reload'; });
    const both = async (mode) => { await waitMode(A, mode); await waitMode(B, mode); await A.waitForTimeout(300); };
    const keysNow = async () => [(await mountedKeys(ctx, A)).at(-1), (await mountedKeys(ctx, B)).at(-1)];
    const noReload = async () => (await A.evaluate(() => window.__marker)) === 'no-reload' && (await B.evaluate(() => window.__marker)) === 'no-reload';
    await both('cloud');
    check('applied Finley live in both floating windows; mode comes from the backend (seeded route -> cloud)', (await keysNow()).every((k) => k === 'cloud/idle@2x'), (await keysNow()).join());

    // (a) the route's profile changes: 日常對話 -> 本機小模型 (declared local)
    await C.getByRole('tab', { name: '模型' }).click();
    await C.waitForSelector('#route-chat');
    await C.locator('#route-chat').selectOption({ label: '本機小模型' });
    await both('local');
    check('route changed to a profile declared 地端: both windows switch cloud -> local live, no reload', (await keysNow()).every((k) => k === 'local/idle@2x') && (await noReload()), (await keysNow()).join());
    await shot(A, 'finley-live-local').catch(() => {});

    // (b) fallback: the run falls back to the cloud profile
    await A.evaluate(() => window.__lumaMock.simulateFallback());
    await both('cloud');
    check('simulateFallback(): local -> cloud in both windows without reload', (await keysNow()).every((k) => k === 'cloud/idle@2x') && (await noReload()), (await keysNow()).join());
    await A.evaluate(() => window.__lumaMock.simulateFallback(null));
    await both('local');
    check('fallback ended: back to local in both windows', (await keysNow()).every((k) => k === 'local/idle@2x'));

    // (c) that profile's location is edited in Settings -> 模型
    await C.locator('.profile', { hasText: '本機小模型' }).getByRole('button', { name: '編輯' }).click();
    await C.waitForSelector('.pform');
    check('editing a profile preselects its declared location (地端), nothing is guessed', (await C.locator('input[name="execution-location"][value="local"]').isChecked()) && !(await C.locator('input[name="execution-location"][value="cloud"]').isChecked()));
    await C.locator('input[name="execution-location"][value="cloud"]').check();
    await C.getByRole('button', { name: '儲存' }).click();
    await both('cloud');
    check('the active profile\'s location edited to 雲端: both windows follow', (await keysNow()).every((k) => k === 'cloud/idle@2x') && (await noReload()), (await keysNow()).join());
    await C.locator('.profile', { hasText: '本機小模型' }).getByRole('button', { name: '編輯' }).click();
    await C.waitForSelector('.pform');
    await C.locator('input[name="execution-location"][value="local"]').check();
    await C.getByRole('button', { name: '儲存' }).click();
    await both('local');

    // (d) debug hook in the other direction (B drives, A follows)
    await B.evaluate(() => window.__lumaMock.setExecutionMode('cloud'));
    await both('cloud');
    await B.evaluate(() => window.__lumaMock.setExecutionMode(null));
    await both('local');
    check('setExecutionMode from one window reaches the other, and clearing it restores the computed value', (await keysNow()).every((k) => k === 'local/idle@2x'));

    // (e) a dropped event is healed by the authoritative read on reconnect
    await A.evaluate(() => { window.__lumaMock.dropNextEvents(1); window.__lumaMock.setExecutionMode('cloud'); });
    await B.waitForSelector('.csprite[data-mode="cloud"]');
    await A.waitForTimeout(500);
    const stale = await A.locator('.csprite').getAttribute('data-mode');
    await A.evaluate(() => window.dispatchEvent(new Event('online')));
    await waitMode(A, 'cloud');
    check('reconnect: a missed execution_mode_changed is replaced by get_execution_mode', stale === 'local' && (await A.locator('.csprite').getAttribute('data-mode')) === 'cloud', `before resync ${stale}`);
    await A.evaluate(() => window.__lumaMock.setExecutionMode(null));
    await both('local');

    // (f) unknown: no route at all
    await C.locator('#route-chat').selectOption({ value: '' });
    for (const p of [A, B]) await p.waitForSelector('img.sprite[data-skin="night-letter"], .lsprite[data-skin="night-letter"]', { timeout: 5000 });
    await A.waitForTimeout(300);
    for (const [nm, p] of [['A', A], ['B', B]]) {
      const u = await p.evaluate(() => ({
        csprites: document.querySelectorAll('.csprite').length,
        srcs: [...document.images].map((i) => i.src),
        text: document.body.innerText + [...document.querySelectorAll('[aria-label],[title]')].map((e) => (e.getAttribute('aria-label') ?? '') + (e.title ?? '')).join(' '),
        family: document.documentElement.getAttribute('data-skin'),
      }));
      const hashes = await Promise.all(u.srcs.map((s) => ctx.request.get(s).then((r) => r.body()).then(sha)));
      check(`mode unknown (${nm}): Finley art is not drawn at all (no composite sprite, no Finley file loaded as an <img>)`, u.csprites === 0 && !hashes.some((h) => finleyHashes.has(h)), `${u.csprites} composite sprites, ${hashes.filter((h) => finleyHashes.has(h)).length} finley images`);
      check(`mode unknown (${nm}): nothing is labelled 地端 or 雲端`, !/地端|雲端/.test(u.text), u.text.slice(0, 80));
      check(`mode unknown (${nm}): the app's default skin art is shown, the user's choice is untouched (still finley)`, u.srcs.length > 0 && u.family === 'finley', u.family);
    }
    await shot(A, 'finley-unknown-fallback-default-art').catch(() => {});
    const stored = JSON.parse(await C.evaluate(() => localStorage.getItem('luma-mock-appearance')));
    check('unknown mode did not change the persisted skin (no write-back)', stored.skin_id === 'finley', JSON.stringify(stored));
    await C.getByRole('tab', { name: '外觀' }).click();
    await C.waitForSelector('[data-testid="composite-unknown-notice"]', { timeout: 5000 });
    const notice = await C.locator('[data-testid="composite-unknown-notice"]').innerText();
    check('settings: the Finley card shows 「需要先為使用中的模型設定執行位置」', notice.trim() === '需要先為使用中的模型設定執行位置', notice);
    await C.setViewportSize({ width: 760, height: 1500 });
    await shot(C, 'finley-settings-unknown-notice-light').catch(() => {});
    const homeless = await C.evaluate(() => /地端/.test(document.querySelector('.skin[data-skin-id="finley"]').innerText.replace('地端／雲端', '')));
    check('settings: the unknown notice does not label the assistant 地端 (only the catalogue marker 地端／雲端 mentions it)', !homeless);

    // recovery
    await C.getByRole('tab', { name: '模型' }).click();
    await C.locator('#route-chat').selectOption({ label: '本機小模型' });
    await both('local');
    check('route assigned again: Finley returns with the declared mode (local), no reload', (await keysNow()).every((k) => k === 'local/idle@2x') && (await noReload()));

    // debug unknown too, and a reload reads the authoritative value on mount
    await A.evaluate(() => window.__lumaMock.setExecutionMode('unknown'));
    await A.waitForSelector('img.sprite[data-skin="night-letter"], .lsprite[data-skin="night-letter"]', { timeout: 5000 });
    check('setExecutionMode(unknown) shows no Finley either', (await A.locator('.csprite').count()) === 0);
    await A.evaluate(() => window.__lumaMock.setExecutionMode(null));
    await both('local');
    await A.reload();
    await A.waitForSelector('.csprite', { timeout: 5000 });
    check('after a reload the mode is read from the backend on mount (local, not a cached or default value)', (await A.locator('.csprite').getAttribute('data-mode')) === 'local');
    await ctx.close();
  }

  /* ================= 8. transitions (reduced motion OFF) ================= */
  const recorder = () => {
    const rec = { max: 0, log: [] };
    window.__rec = rec;
    const count = () => document.querySelectorAll('.csprite img').length;
    const anims = () => document.getAnimations().filter((a) => a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest('.csprite')).map((a) => ({ name: a.animationName, type: a.constructor.name, dur: a.effect.getTiming().duration, props: [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k)))].filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)) }));
    new MutationObserver(() => { const c = count(); rec.max = Math.max(rec.max, c); rec.log.push({ t: performance.now(), c, a: anims() }); }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'src', 'data-state', 'data-mode'] });
    const tick = () => { rec.max = Math.max(rec.max, count()); rec.anim = Math.max(rec.anim || 0, anims().length); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  };
  const reset = (pg) => pg.evaluate(() => { window.__rec.max = 0; window.__rec.anim = 0; window.__rec.log = []; });
  const read = (pg) => pg.evaluate(() => window.__rec);
  const fadeWindow = (rec) => {
    const two = rec.log.find((e) => e.c === 2);
    const back = two && rec.log.find((e) => e.t > two.t && e.c === 1);
    return two && back ? back.t - two.t : null;
  };
  {
    const ctx = await newCtx({ reducedMotion: 'no-preference', viewport: { width: 760, height: 900 } });
    const float = await ctx.newPage();
    await float.setViewportSize({ width: CW, height: CW });
    watch(float, 'finley-trans-float');
    await float.goto(`${BASE}/floating.html?theme=light&backdrop=light&skin=finley&dock=none`);
    await float.waitForSelector('.csprite img');
    await float.waitForTimeout(500);
    await float.evaluate(recorder);
    const sp = await ctx.newPage();
    watch(sp, 'finley-trans-settings');
    await sp.goto(`${BASE}/settings.html?theme=light&tab=observation`);
    const dndSw = sp.getByRole('switch', { name: '勿擾' });
    const sleepSw = sp.getByRole('switch', { name: '休眠' });
    await dndSw.waitFor();
    const panel = await ctx.newPage();
    await panel.setViewportSize({ width: 440, height: 720 });
    watch(panel, 'finley-trans-panel');
    await panel.goto(`${BASE}/panel.html?theme=light&mockSpeed=3`);
    await panel.waitForSelector('text=有什麼可以交給我');

    // idle -> processing (a real task)
    await reset(float);
    await panel.getByRole('button', { name: '用範例會議筆記試試' }).click();
    await panel.getByRole('button', { name: '送出' }).click();
    await float.waitForSelector('[data-testid="float-expanded"][data-state="working"]', { timeout: 15000 });
    await float.waitForTimeout(80);
    const during = await read(float);
    await float.waitForTimeout(400);
    const after = await float.locator('.csprite img').count();
    const fw = fadeWindow(during);
    const fadeAnim = during.log.flatMap((e) => e.a).find((a) => a.name === 'csprite-in');
    check('idle -> processing: at most two <img> mounted at any moment (and the fade really mounted two)', during.max === 2, `max ${during.max}`);
    check('idle -> processing: one <img> after the transition (about 200 ms later)', after === 1 && fw !== null && fw >= 120 && fw <= 400, `${after} img, fade window ${fw === null ? 'n/a' : fw.toFixed(0)} ms`);
    check('idle -> processing: the fade is a single 160 ms opacity animation', !!fadeAnim && fadeAnim.dur === 160 && fadeAnim.props.length === 1 && fadeAnim.props[0] === 'opacity', JSON.stringify(fadeAnim));
    const k = await mountedKeys(ctx, float);
    check('idle -> processing shows the processing image', k.length === 1 && k[0] === 'cloud/processing@2x', k.join());
    await float.waitForTimeout(300);
    const settledAnims = await float.evaluate(() => document.getAnimations().filter((a) => a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest('.csprite')).length);
    check('after the transition nothing is animating on the sprite', settledAnims === 0, String(settledAnims));

    // awaiting (real) -> approval image, then finish the task so the state returns to idle
    await float.waitForSelector('[data-testid="float-expanded"][data-state="awaiting"]', { timeout: 30000 });
    await float.waitForTimeout(500);
    const ka = await mountedKeys(ctx, float);
    check('awaiting -> approval image (mapping, live)', ka.length === 1 && ka[0] === 'cloud/approval@2x', ka.join());
    await panel.getByRole('button', { name: '核准一次' }).click();
    await float.waitForSelector('[data-testid="float-expanded"]:not([data-state="awaiting"]):not([data-state="working"])', { timeout: 30000 }).catch(() => {});
    await float.waitForTimeout(600);

    // ordinary change under a mode switch uses the same fade
    const base = (await float.locator('[data-testid="float-expanded"]').getAttribute('data-state'));
    await reset(float);
    await float.evaluate(() => window.__lumaMock.setExecutionMode('local'));
    await waitMode(float, 'local');
    await float.waitForTimeout(400);
    const m1 = await read(float);
    check(`mode change local-cloud uses the same fade (state ${base}): two <img> at most, one after`, m1.max === 2 && (await float.locator('.csprite img').count()) === 1, `max ${m1.max}`);
    await float.evaluate(() => window.__lumaMock.setExecutionMode(null));
    await waitMode(float, 'cloud');
    await float.waitForTimeout(400);

    // to paused: direct
    await reset(float);
    await dndSw.click();
    await float.waitForSelector('[data-testid="float-expanded"][data-state="dnd"]');
    await float.waitForTimeout(400);
    const p1 = await read(float);
    check('change to paused is immediate: never more than one <img>, no animation at all', p1.max === 1 && (p1.anim || 0) === 0 && p1.log.every((e) => e.a.length === 0), `max ${p1.max}, anim ${p1.anim}`);
    // mode change while paused: direct too (target state is paused)
    await reset(float);
    await float.evaluate(() => window.__lumaMock.setExecutionMode('local'));
    await waitMode(float, 'local');
    await float.waitForTimeout(300);
    const p2 = await read(float);
    check('mode change while paused is immediate too', p2.max === 1 && (p2.anim || 0) === 0, `max ${p2.max}, anim ${p2.anim}`);
    await float.evaluate(() => window.__lumaMock.setExecutionMode(null));
    await waitMode(float, 'cloud');
    // to sleep: direct
    await reset(float);
    await sleepSw.click();
    await float.waitForSelector('[data-testid="float-expanded"][data-state="sleep"]');
    await float.waitForTimeout(400);
    const s1 = await read(float);
    check('change to sleep is immediate: never more than one <img>, no animation at all', s1.max === 1 && (s1.anim || 0) === 0 && s1.log.every((e) => e.a.length === 0), `max ${s1.max}, anim ${s1.anim}`);
    // out of sleep into an ordinary state fades again (the target decides)
    await reset(float);
    await sleepSw.click();
    await dndSw.click();
    // the finished demo task leaves a suggestion behind, so the ordinary target is whatever is not sleep / dnd
    await float.waitForSelector('[data-testid="float-expanded"]:not([data-state="sleep"]):not([data-state="dnd"])');
    await float.waitForTimeout(500);
    const s2 = await read(float);
    check('sleep -> an ordinary state (idle / suggestion) cross-fades again, two <img> at most', s2.max <= 2 && (await float.locator('.csprite img').count()) === 1, `max ${s2.max}, anim ${s2.anim}`);
    await ctx.close();
  }
  {
    // reduced motion: every change is immediate
    const ctx = await newCtx({ reducedMotion: 'reduce', viewport: { width: 760, height: 900 } });
    const float = await ctx.newPage();
    await float.setViewportSize({ width: CW, height: CW });
    watch(float, 'finley-trans-reduced');
    await float.goto(`${BASE}/floating.html?theme=light&backdrop=light&skin=finley&dock=none`);
    await float.waitForSelector('.csprite img');
    await float.waitForTimeout(400);
    await float.evaluate(recorder);
    const panel = await ctx.newPage();
    await panel.setViewportSize({ width: 440, height: 720 });
    await panel.goto(`${BASE}/panel.html?theme=light&mockSpeed=3`);
    await panel.waitForSelector('text=有什麼可以交給我');
    await reset(float);
    await panel.locator('textarea.composer__input').focus(); // idle -> listening (ordinary target)
    await float.waitForSelector('[data-testid="float-expanded"][data-state="listening"]');
    await float.waitForTimeout(400);
    await float.evaluate(() => window.__lumaMock.setExecutionMode('local')); // mode change
    await waitMode(float, 'local');
    await float.waitForTimeout(300);
    await panel.getByRole('button', { name: '用範例會議筆記試試' }).click();
    await panel.getByRole('button', { name: '送出' }).click();
    await float.waitForSelector('[data-testid="float-expanded"][data-state="working"]', { timeout: 15000 });
    await float.waitForTimeout(400);
    const r = await read(float);
    check('reduced motion: idle->listening, a mode change and ->processing are all immediate (one <img>, no animation, no opacity transition)', r.max === 1 && (r.anim || 0) === 0 && r.log.every((e) => e.a.length === 0), `max ${r.max}, anim ${r.anim}, ${r.log.length} mutations`);
    const tp = await css(float, '.csprite__img', ['transition-property', 'animation-name', 'filter']);
    check('reduced motion: no transition or animation on the image, no filter', tp['animation-name'] === 'none' && tp.filter === 'none' && /^(all|none)$/.test(tp['transition-property']) && (await float.evaluate(() => document.getAnimations().length)) === 0, JSON.stringify(tp));
    await ctx.close();
  }

  /* ================= 9. avatar (panel header) and docked strip ================= */
  {
    const ctx = await newCtx({ viewport: { width: 440, height: 720 } });
    const pg = await ctx.newPage();
    watch(pg, 'finley-avatar');
    await pg.goto(`${BASE}/panel.html?theme=light&skin=finley&mockSpeed=3`);
    await pg.waitForSelector('.shell__sprite .csprite');
    await imgsReady(pg);
    await pg.evaluate(() => window.__lumaMock.setExecutionMode('local'));
    await waitMode(pg, 'local');
    await pg.waitForTimeout(300);
    const g = await pg.evaluate(() => { const b = document.querySelector('.shell__sprite').getBoundingClientRect(); const i = document.querySelector('.shell__sprite .csprite img'); const r = i.getBoundingClientRect(); return { box: [b.width, b.height], img: [r.width, r.height], src: i.src, state: document.querySelector('.shell__sprite .csprite').dataset.state }; });
    const k = await keyOfUrl(ctx, g.src);
    check('panel header avatar (36 px): the composite IDLE image of the current mode, scaled down (no other skin art)', g.box[0] === 36 && (k === 'local/idle@1x' || k === 'local/idle@2x'), `${g.box} ${g.img} ${k}`);
    check('avatar: same image scaled, not re-cut (square, 36 px box on a 48 px canvas)', Math.abs(g.img[0] - 48) < 0.01 && Math.abs(g.img[1] - 48) < 0.01, `${g.img}`);
    const words = await pg.evaluate(() => document.body.innerText + [...document.querySelectorAll('[aria-label],[title],img')].map((e) => (e.getAttribute('aria-label') ?? '') + (e.title ?? '') + (e.alt ?? '')).join(' '));
    check('no "optimised / simplified" wording anywhere in the panel UI (no small-size art exists)', !/優化|簡化|小尺寸|optimi[sz]ed|simplified/i.test(words));
    await shot(pg, 'finley-avatar-panel-light').catch(() => {});
    await pg.screenshot({ path: savePng('avatar-header-zoom'), clip: { x: 0, y: 0, width: 220, height: 64 } });
    await ctx.close();
  }
  {
    const files = [];
    for (const theme of ['light', 'dark']) {
      const ctx = await newCtx({ deviceScaleFactor: 4 });
      const pg = await ctx.newPage();
      watch(pg, `finley-dock-${theme}`);
      for (const [dock, st] of [['left', 'idle'], ['left', 'awaiting'], ['right', 'idle'], ['left', 'sleep']]) {
        await pg.goto(`${BASE}/floating.html?theme=${theme}&backdrop=${theme}&skin=finley&state=${st}&dock=${dock}`);
        await pg.waitForSelector('[data-testid="float-collapsed"]');
        await pg.waitForTimeout(500);
        const g = await pg.evaluate(() => {
          const strip = document.querySelector('.dock__strip');
          const r = strip.getBoundingClientRect();
          const cs = getComputedStyle(strip);
          return {
            tag: strip.tagName, w: r.width, h: r.height, hit: document.querySelector('.dock').getBoundingClientRect().width,
            bg: cs.backgroundColor, filter: cs.filter, imgInStrip: strip.querySelectorAll('img').length,
            svgs: [...document.images].filter((i) => /\.svg/.test(i.src)).length,
            peek: !!document.querySelector('.dock__peek .csprite'),
            peekState: document.querySelector('.dock__peek .csprite')?.dataset.state ?? null,
            label: document.querySelector('.dock').getAttribute('aria-label'),
          };
        });
        const tag = `${theme}/${dock}/${st}`;
        check(`docked (${tag}): neutral token-coloured CSS strip 12x48, 44 px hit area, no image in it`, g.tag === 'SPAN' && g.w === 12 && g.h === 48 && g.hit === 44 && g.imgInStrip === 0 && g.bg !== 'rgba(0, 0, 0, 0)' && g.filter === 'none', JSON.stringify(g));
        check(`docked (${tag}): no other skin's artwork (no SVG art on the page)`, g.svgs === 0, String(g.svgs));
        if (st !== 'idle') check(`docked (${tag}): the existing state glyph is shown (peek) and the name says the state`, g.peek && g.label.includes(STATE_LABEL[st]), `${g.peekState} / ${g.label}`);
        const f = savePng(`docked-${theme}-${dock}-${st}`);
        await pg.screenshot({ path: f, clip: { x: dock === 'left' ? 0 : CW - 48, y: CC - 24, width: 48, height: 48 } });
        files.push({ src: f, caption: `${dock[0]}/${st}` });
      }
      await ctx.close();
      await contactSheet(browser, files.splice(0), 4, `finley-docked-sheet-${theme}`, theme === 'light' ? '#d6dde3' : '#1c2630', CW);
    }
  }

  /* ================= 10. settings: seven cards, preview of both modes x seven states ================= */
  for (const theme of ['light', 'dark']) {
    const ctx = await newCtx({ viewport: { width: 760, height: 1500 } });
    const sp = await ctx.newPage();
    watch(sp, `finley-settings-${theme}`);
    await sp.goto(`${BASE}/settings.html?theme=${theme}&tab=appearance`);
    await sp.waitForSelector('.skin');
    const cards = await sp.evaluate(() => ({
      n: document.querySelectorAll('.skin').length,
      ids: [...document.querySelectorAll('.skin')].map((e) => e.dataset.skinId),
      layeredBadges: document.querySelectorAll('[data-testid="badge-layered"]').length,
      finleyBadge: document.querySelector('.skin[data-skin-id="finley"] [data-testid="badge-composite"]')?.textContent,
      finleyHas25D: /2\.5D/.test(document.querySelector('.skin[data-skin-id="finley"]').innerText),
      finleyLabel: document.querySelector('.skin[data-skin-id="finley"]').getAttribute('aria-label'),
      finleyName: document.querySelector('.skin[data-skin-id="finley"] .skin__name').textContent,
      current: document.querySelector('.skin--on')?.dataset.skinId,
    }));
    check(`settings (${theme}): seven skin cards, 魚先生 last`, cards.n === 7 && cards.ids[6] === 'finley' && cards.finleyName === '魚先生', cards.ids.join());
    check(`settings (${theme}): Finley's marker is 地端／雲端, not 2.5D; the six others keep 2.5D`, cards.finleyBadge === '地端／雲端' && !cards.finleyHas25D && cards.layeredBadges === 6, `${cards.finleyBadge} / ${cards.layeredBadges} layered badges`);
    check(`settings (${theme}): default skin stays night-letter`, cards.current === 'night-letter', String(cards.current));
    await sp.locator('.skin[data-skin-id="finley"]').click();
    await imgsReady(sp);
    await sp.waitForTimeout(400);
    const pv = await sp.evaluate(() => {
      const root = document.querySelector('[data-testid="skin-preview"]');
      const imgs = [...root.querySelectorAll('.csprite img')];
      return {
        kind: root.dataset.kind, n: imgs.length, loaded: imgs.every((i) => i.naturalWidth > 0), srcs: imgs.map((i) => i.src),
        desks: root.querySelectorAll('.skinpreview__desk').length,
        modeHeads: [...root.querySelectorAll('.skinpreview__mode h4')].map((h) => h.textContent),
        labels: [...root.querySelector('.skinpreview__desk').querySelectorAll('.skinpreview__mode')].map((m) => [...m.querySelectorAll('li > span:not(.csprite)')].map((s) => s.textContent)),
        names: [...root.querySelectorAll('.csprite')].slice(0, 14).map((e) => e.getAttribute('aria-label')),
        animating: root.querySelectorAll('.csprite__img--in').length,
        deskBg: [...root.querySelectorAll('.skinpreview__desk')].map((d) => getComputedStyle(d).backgroundColor),
        box: root.querySelector('.csprite').getBoundingClientRect().width,
        imgBox: root.querySelector('.csprite img').getBoundingClientRect().width,
      };
    });
    const labelsOk = pv.labels.length === 2 && pv.labels.every((l) => l.join() === ['待命', '正在聆聽', '處理中', '等你確認', '有建議', '勿擾中', '休眠'].join());
    check(`settings (${theme}): Finley preview = 2 desks (light/dark) x 2 modes x 7 states = 28 static images, all loaded`, pv.kind === 'state-composite' && pv.n === 28 && pv.loaded && pv.desks === 2, `${pv.n} images`);
    check(`settings (${theme}): preview rows are labelled 地端 / 雲端 and each cell shows the state names from the strings module`, pv.modeHeads.join() === '地端,雲端,地端,雲端' && labelsOk, `${pv.modeHeads} | ${pv.labels[0]}`);
    const keys = await Promise.all(pv.srcs.map((s) => keyOfUrl(ctx, s)));
    const wantSeq = [];
    for (let d = 0; d < 2; d++) for (const mode of MODES) for (const st of APP_STATES) wantSeq.push(`${mode}/${FILE_OF[st]}`);
    check(`settings (${theme}): every preview image is the right file for its mode and state`, keys.every((k, i) => k.startsWith(wantSeq[i] + '@')), keys.slice(0, 8).join());
    check(`settings (${theme}): preview images are static (no fade, no animation)`, pv.animating === 0 && (await sp.evaluate(() => document.getAnimations().filter((a) => a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest('.csprite')).length)) === 0);
    check(`settings (${theme}): preview names carry mode and state (「魚先生 · 地端 · 待命」 pattern)`, pv.names[0] === '魚先生 · 地端 · 待命' && pv.names[13] === '魚先生 · 雲端 · 休眠', `${pv.names[0]} / ${pv.names[13]}`);
    await sp.waitForTimeout(200);
    await shot(sp, `finley-settings-cards-${theme}`);
    await sp.locator('.skinpreview').screenshot({ path: savePng(`settings-preview-${theme}`) });
    if (theme === 'light') {
      // select / preview / apply / restore behave like any other skin
      const stored0 = await sp.evaluate(() => localStorage.getItem('luma-mock-appearance'));
      const floatCtxPage = await ctx.newPage();
      await floatCtxPage.setViewportSize({ width: CW, height: CW });
      await floatCtxPage.goto(`${BASE}/floating.html?theme=light&backdrop=light&dock=none`);
      await floatCtxPage.waitForSelector('[data-testid="float-expanded"]');
      check('previewing Finley does not persist or change the floating window', stored0 === null && (await floatCtxPage.evaluate(() => document.documentElement.getAttribute('data-skin'))) === 'night-letter', String(stored0));
      await sp.getByRole('button', { name: '套用造型' }).click();
      await floatCtxPage.waitForSelector('.csprite', { timeout: 5000 });
      const fam = await floatCtxPage.evaluate(() => document.documentElement.getAttribute('data-skin') + '/' + document.documentElement.getAttribute('data-family'));
      check('applying Finley persists it and updates the floating window (quiet-desk family, no accent override)', fam === 'finley/quiet-desk' && JSON.parse(await sp.evaluate(() => localStorage.getItem('luma-mock-appearance'))).skin_id === 'finley' && (await floatCtxPage.evaluate(() => document.documentElement.style.getPropertyValue('--skin-accent-light'))) === '', fam);
      await sp.getByRole('button', { name: '還原預設' }).click();
      await floatCtxPage.waitForFunction(() => document.documentElement.getAttribute('data-skin') === 'night-letter', null, { timeout: 5000 });
      check('還原預設 returns from Finley to night-letter', (await floatCtxPage.locator('.csprite').count()) === 0);
    }
    await ctx.close();
  }

  /* ================= 11. profile form: 執行位置 is required, explicit, never prefilled ================= */
  {
    const ctx = await newCtx({ viewport: { width: 760, height: 1500 } });
    const sp = await ctx.newPage();
    watch(sp, 'finley-form');
    await sp.goto(`${BASE}/settings.html?theme=light&tab=models&mockSpeed=3`);
    await sp.waitForSelector('.profile');
    const rows = await sp.locator('[data-testid="profile-location"]').allInnerTexts();
    check('profile cards show their declared 執行位置 (seeded values are explicit)', rows.join() === '雲端,雲端,地端', rows.join());
    await sp.getByRole('button', { name: '新增設定檔' }).click();
    await sp.waitForSelector('.pform');
    const lab = await sp.locator('[data-testid="location-field"] legend').innerText();
    const opts = await sp.locator('input[name="execution-location"]').evaluateAll((els) => els.map((e) => ({ v: e.value, c: e.checked })));
    check('new profile: field labelled 「執行位置」 with options 地端 / 雲端 and NOTHING pre-selected', lab === '執行位置' && opts.length === 2 && opts.every((o) => !o.c) && (await sp.locator('[data-testid="location-field"]').innerText()).includes('地端') && (await sp.locator('[data-testid="location-field"]').innerText()).includes('雲端'), JSON.stringify(opts));
    await sp.locator('.pform input.input').nth(0).fill('我的本機模型');
    await sp.locator('.pform input.input').nth(1).fill('Ollama localhost');
    await sp.locator('.pform input.input').nth(2).fill('llama-test');
    await sp.locator('.pform input.input').nth(3).fill('http://127.0.0.1:11434/v1');
    await sp.waitForTimeout(150);
    const opts2 = await sp.locator('input[name="execution-location"]').evaluateAll((els) => els.map((e) => e.checked));
    check('typing a localhost URL and a local-sounding provider does NOT fill the location in', opts2.every((c) => !c), JSON.stringify(opts2));
    check('everything else valid, but 儲存 stays disabled until a location is chosen (with the reason shown)', (await sp.getByRole('button', { name: '儲存' }).isDisabled()) && (await sp.locator('[data-testid="location-required"]').count()) === 1);
    await shot(sp, 'finley-profile-form-required').catch(() => {});
    await sp.locator('input[name="execution-location"][value="local"]').check();
    check('choosing 地端 enables 儲存', await sp.getByRole('button', { name: '儲存' }).isEnabled());
    await sp.getByRole('button', { name: '取消' }).click();
    await sp.getByRole('button', { name: '編輯' }).first().click();
    await sp.waitForSelector('.pform');
    const ed = await sp.locator('input[name="execution-location"]').evaluateAll((els) => els.map((e) => `${e.value}:${e.checked}`));
    check('editing a seeded profile shows its explicit value (雲端) selected', ed.join() === 'local:false,cloud:true', ed.join());
    await ctx.close();
  }

  /* ================= 12. nothing identifying the model on or next to the character ================= */
  {
    const ctx = await newCtx({ viewport: { width: EW, height: EW } });
    const pg = await ctx.newPage();
    watch(pg, 'finley-nolabels');
    await pg.goto(`${BASE}/floating.html?theme=light&backdrop=light&skin=finley&dock=none`);
    await pg.waitForSelector('.csprite');
    await pg.mouse.move(EC, EC);
    await pg.waitForSelector('.wheel', { state: 'attached' });
    await pg.waitForTimeout(300);
    const all = await pg.evaluate(() => {
      const bits = [document.body.innerText];
      for (const e of document.querySelectorAll('*')) for (const a of e.attributes) bits.push(a.value);
      return bits.join('\n');
    });
    const banned = ['sample-chat-1', 'sample-long-1', 'sample-local-1', 'OpenAI', 'Anthropic', 'api.sample', 'sample-claude', '127.0.0.1', 'localhost:11434', 'https://', 'http://127', '11434'];
    const hits = banned.filter((b) => all.includes(b));
    check('floating window (wheel open): no model name, provider brand or URL anywhere in text or attributes', hits.length === 0, hits.join());
    check('the sprite name carries the mode word 地端/雲端 only (never a model, provider or URL)', /魚先生 · (地端|雲端) · /.test(await pg.locator('.float__sprite').getAttribute('aria-label')));
    await ctx.close();
  }
};
