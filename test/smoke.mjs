import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import puppeteer from 'puppeteer-core';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const port = 4187;
const base = `http://127.0.0.1:${port}`;

const chromeCandidates = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);
const executablePath = chromeCandidates.find((p) => existsSync(p));
if (!executablePath) {
  console.error('Chrome/Chromium tidak ditemukan. Set CHROME_PATH.');
  process.exit(2);
}

const server = spawn(process.execPath, [join(root, 'server.mjs')], {
  env: { ...process.env, PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));

const waitForServer = async () => {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(base + '/api/health');
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Server tidak siap: ' + serverLog);
};

let browser;
const results = { ok: true, checks: [] };
const check = (name, pass, detail = '') => {
  results.ok = results.ok && pass;
  results.checks.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await waitForServer();
  browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--window-size=1280,950'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 950 });

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('requestfailed', (req) => failedRequests.push(`${req.url()} (${req.failure()?.errorText})`));

  const debug = () => page.evaluate(() => window.__debug());
  const waitLive = (symbol, minUpdates, timeout = 45000) =>
    page.waitForFunction(
      (sym, min) => {
        const d = window.__debug && window.__debug();
        return !!d && d.ready && d.symbol === sym && d.updates >= min;
      },
      { timeout },
      symbol,
      minUpdates
    );
  const waitReady = (pred, opts = {}) =>
    page.waitForFunction(pred, { timeout: typeof opts === 'number' ? opts : opts.timeout ?? 30000 });

  const setPair = (id) =>
    page.evaluate((v) => {
      const sel = document.getElementById('pair');
      sel.value = v;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }, id);

  const renderInfo = () =>
    page.evaluate(() => {
      const canvases = [...document.querySelectorAll('#chart canvas')];
      const main = canvases.sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (!main) return { canvasCount: canvases.length };
      const ctx = main.getContext('2d');
      const img = ctx.getImageData(0, 0, main.width, main.height);
      let nonBg = 0;
      let total = 0;
      const colors = new Set();
      for (let i = 0; i < img.data.length; i += 4 * 37) {
        const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
        if (Math.abs(r - 14) > 6 || Math.abs(g - 17) > 6 || Math.abs(b - 23) > 6) nonBg++;
        colors.add((r << 16) | (g << 8) | b);
        total++;
      }
      return {
        canvasCount: canvases.length,
        main: { width: main.width, height: main.height },
        nonBgFraction: nonBg / total,
        distinctColors: colors.size,
      };
    });

  // 1. Halaman & pair default
  const resp = await page.goto(base + '/', { waitUntil: 'networkidle0', timeout: 25000 });
  check('HTTP 200 untuk halaman', resp.status() === 200, 'status=' + resp.status());
  await waitReady(() => window.__chartReady === true && window.__debug?.().ready === true);
  const d0 = await debug();
  check('Default BTC/USDT 1m siap (Binance)', d0.symbol === 'BTCUSDT' && d0.source === 'binance' && d0.interval === '1m' && d0.bars >= 100, JSON.stringify({ symbol: d0.symbol, interval: d0.interval, bars: d0.bars }));

  const options = await page.evaluate(() => [...document.querySelectorAll('#pair optgroup')].map((g) => ({ group: g.label, items: [...g.querySelectorAll('option')].map((o) => ({ value: o.value, label: o.textContent })) })));
  const flatOpts = options.flatMap((g) => g.items);
  check('Ada pair Crypto, Emas, dan Forex di selector',
    flatOpts.some((o) => o.value === 'binance|PAXGUSDT' || o.value === 'yahoo|GC=F') &&
    flatOpts.some((o) => /EURUSD=X|EURUSDT/.test(o.value)) &&
    flatOpts.some((o) => o.value === 'binance|ETHUSDT'),
    `${flatOpts.length} pair · ${options.map((g) => g.group.split(' —')[0]).join(' | ')}`);

  // 2. Render canvas & crosshair
  const r0 = await renderInfo();
  check('Canvas chart ter-render (BTC 1m)', r0.canvasCount > 0 && r0.main && r0.main.width > 800 && r0.main.height > 400 && r0.nonBgFraction > 0.02 && r0.distinctColors > 20, JSON.stringify(r0));

  const box = await page.evaluate(() => {
    const r = document.getElementById('chart').getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  await page.mouse.move(box.x + box.w * 0.5, box.y + box.h * 0.45);
  await sleep(300);
  const legendHover = await page.evaluate(() => document.getElementById('legend').textContent.replace(/\s+/g, ' ').trim());
  check('Crosshair mengupdate legend (Tgl/O/H/L/C/SMA)', /Tgl/.test(legendHover) && /\bO\b/.test(legendHover) && /\bC\b/.test(legendHover) && /SMA20/.test(legendHover), legendHover.slice(0, 100));
  await page.mouse.move(5, 5);
  await sleep(200);

  // 2b. Mode indikator (port dari kumpulan Pine Script TraderOracle/TradingView)
  const setIndicator = (id) =>
    page.evaluate((v) => {
      const s = document.getElementById('indicator');
      s.value = v;
      s.dispatchEvent(new Event('change', { bubbles: true }));
    }, id);
  const waitIndicator = (id) =>
    page.waitForFunction(
      (v) => {
        const d = window.__debug && window.__debug();
        if (!d || !d.ready || d.indicator !== v) return false;
        if (!d.indicatorSeries || !d.indicatorSeries.length) return false;
        return d.indicatorValues.some((x) => x.value != null);
      },
      { timeout: 10000 },
      id
    );

  const indOpts = await page.evaluate(() =>
    [...document.querySelectorAll('#indicator option')].map((o) => ({ value: o.value, label: o.textContent, group: o.parentElement.label }))
  );
  const wantInd = ['sma', 'ema5813', 'bandexpand', 'ccidc', 'rsicloud', 'lindamacd', 'renko', 'macdpsar'];
  check(
    'Selector indikator: 8 mode (termasuk port TraderOracle/TradingView)',
    wantInd.every((id) => indOpts.some((o) => o.value === id)) && indOpts.some((o) => /TraderOracle/.test(o.group)),
    `${indOpts.length} mode · ${indOpts.map((o) => o.value).join(', ')}`
  );

  await setIndicator('ema5813');
  await waitIndicator('ema5813');
  const ema = await debug();
  check(
    'Indikator EMA 5-8-13: 3 garis overlay + marker sinyal',
    ema.panes === 1 && ema.indicatorSeries.length === 3 && ema.indicatorSeries.every((s) => s.pane === 0 && s.type === 'line' && s.points > 0) &&
      ema.markerCount > 0 && ema.indicatorValues.length === 3 && /EMA5/.test(ema.legendText) && /EMA13/.test(ema.legendText),
    `panes=${ema.panes} series=${ema.indicatorSeries.map((s) => s.title).join('/')} markers=${ema.markerCount} vals=${ema.indicatorValues.map((v) => v.label + '=' + (v.value == null ? 'null' : v.value.toFixed(2))).join(' ')}`
  );

  const emaLv = ema.tradeLevels || [];
  const emaT = ema.trade && ema.trade.last;
  const emaPanel = ema.tradePanelText || '';
  check(
    'Panel trade EMA 5-8-13: garis Entry/TP/SL, RR 1:1.5, expiry, status lock/exit',
    !!emaT && emaLv.length === 3 &&
      ['entry', 'tp', 'sl'].every((k) => emaLv.some((l) => l.kind === k)) &&
      Math.abs(emaLv.find((l) => l.kind === 'entry').price - emaT.entry) < 1e-9 &&
      Math.abs(emaLv.find((l) => l.kind === 'tp').price - emaT.tp) < 1e-9 &&
      Math.abs(emaLv.find((l) => l.kind === 'sl').price - emaT.sl) < 1e-9 &&
      /Entry/.test(emaPanel) && /\bTP\b/.test(emaPanel) && /\bSL\b/.test(emaPanel) && /RR 1:1\.5/.test(emaPanel) &&
      /Expired \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/.test(emaPanel) &&
      (ema.trade.active
        ? /AKTIF/.test(emaPanel) && /terkunci/.test(emaPanel) && /sisa \d+ bar/.test(emaPanel) &&
          ema.trade.active.locked === true && ema.trade.active.barsLeft >= 1 && ema.trade.active.entryIndex <= ema.bars - 2
        : /TP TERCAPAI|SL KENA|EXPIRED/.test(emaPanel)) &&
      /expiry 5 bar/.test(ema.tradeRuleText || ''),
    `levels=${emaLv.map((l) => l.kind + '=' + l.price).join(',')} status=${emaT?.status} left=${emaT?.barsLeft} panel="${emaPanel.slice(0, 120)}"`
  );

  await setIndicator('bandexpand');
  await waitIndicator('bandexpand');
  const bb = await debug();
  const bbRef = await page.evaluate(() => document.querySelector('#indicatorInfo a')?.href || '');
  check(
    'Indikator Band Expand: BB Upper/Lower overlay + referensi sumber',
    bb.panes === 1 && bb.indicatorSeries.length === 2 && bb.indicatorSeries.every((s) => s.pane === 0 && s.type === 'line') &&
      /Upper/.test(bb.legendText) && /Lower/.test(bb.legendText) && /BandExpand\.pine/.test(bbRef) && /github\.com\/TraderOracle\/TradingView/.test(bbRef),
    `panes=${bb.panes} markers=${bb.markerCount} vals=${bb.indicatorValues.map((v) => v.label + '=' + (v.value == null ? 'null' : v.value.toFixed(2))).join(' ')}`
  );

  await setIndicator('ccidc');
  await waitIndicator('ccidc');
  const cci = await debug();
  check(
    'Indikator CCI Double Cross: pane oscillator (CCI 14 + CCI 100)',
    cci.panes === 2 && cci.indicatorSeries.length === 2 && cci.indicatorSeries.every((s) => s.pane === 1) &&
      cci.indicatorValues.length === 2 && cci.indicatorValues.every((v) => v.value != null) &&
      cci.paneHeights[0] > cci.paneHeights[1] && cci.paneHeights[1] > 50 && /CCI14/.test(cci.legendText) && /CCI100/.test(cci.legendText),
    `panes=${cci.panes} heights=${JSON.stringify(cci.paneHeights)} vals=${cci.indicatorValues.map((v) => v.label + '=' + v.value.toFixed(2)).join(' ')}`
  );
  const shotInd = join(root, 'test', 'screenshot-indicator.png');
  await page.screenshot({ path: shotInd });
  check('Screenshot mode indikator (pane oscillator) tersimpan', existsSync(shotInd) && statSync(shotInd).size > 30000, `${shotInd} (${statSync(shotInd).size} bytes)`);

  await setIndicator('rsicloud');
  await waitIndicator('rsicloud');
  const rsi = await debug();
  check(
    'Indikator RSI Cloud: pane oscillator (RSI 14, CCI 20, Money Flow)',
    rsi.panes === 2 && rsi.indicatorSeries.length === 3 && rsi.indicatorSeries.every((s) => s.pane === 1) &&
      rsi.indicatorValues.length === 3 && rsi.indicatorValues.every((v) => v.value != null) && /RSI14/.test(rsi.legendText) && /MF20/.test(rsi.legendText),
    `panes=${rsi.panes} series=${rsi.indicatorSeries.map((s) => s.title).join('/')}`
  );

  await setIndicator('lindamacd');
  await waitIndicator('lindamacd');
  const linda = await debug();
  check(
    'Indikator Linda MACD: histogram di pane oscillator',
    linda.panes === 2 && linda.indicatorSeries.length === 1 && linda.indicatorSeries[0].type === 'histogram' && linda.indicatorSeries[0].pane === 1 &&
      linda.indicatorValues.length === 1 && linda.indicatorValues[0].value != null && /Hist/.test(linda.legendText),
    `panes=${linda.panes} Hist=${linda.indicatorValues[0]?.value?.toFixed(2)}`
  );

  await setIndicator('renko');
  await waitIndicator('renko');
  const renko = await debug();
  check(
    'Indikator Renko Intensity (WAE): histogram di pane oscillator',
    renko.panes === 2 && renko.indicatorSeries.length === 1 && renko.indicatorSeries[0].type === 'histogram' && renko.indicatorSeries[0].pane === 1 &&
      renko.indicatorValues.length === 1 && renko.indicatorValues[0].value != null && /WAE/.test(renko.legendText),
    `panes=${renko.panes} WAE=${renko.indicatorValues[0]?.value?.toFixed(2)}`
  );

  await setIndicator('macdpsar');
  await waitIndicator('macdpsar');
  const psar = await debug();
  check(
    'Indikator MACD + PSAR: titik PSAR overlay + marker Buy/Sell',
    psar.panes === 1 && psar.indicatorSeries.length === 1 && psar.indicatorSeries[0].type === 'dots' && psar.indicatorSeries[0].pane === 0 &&
      psar.indicatorValues.length === 1 && psar.indicatorValues[0].value != null && /PSAR/.test(psar.legendText),
    `panes=${psar.panes} markers=${psar.markerCount} PSAR=${psar.indicatorValues[0]?.value?.toFixed(2)}`
  );

  // 2c. Engine trade deterministik: Buy/Sell + TP/SL + entry terkunci + expiry
  const tradeEngine = await page.evaluate(() => {
    const bars = [];
    let p = 100;
    for (let i = 0; i < 320; i++) {
      const drift = Math.sin(i / 11) * 0.35 + Math.sin(i / 3.7) * 0.22 + (i - 160) * 0.002;
      const o = p;
      const c = Math.max(1, o + drift + Math.sin(i * 1.7) * 0.25);
      const h = Math.max(o, c) + 0.3 + Math.abs(Math.sin(i / 5)) * 0.4;
      const l = Math.min(o, c) - 0.3 - Math.abs(Math.cos(i / 5)) * 0.4;
      bars.push({ time: 1700000000 + i * 60, open: o, high: h, low: l, close: c, volume: 100 + (i % 17) * 10 });
      p = c;
    }
    const wantExpiry = { sma: 5, ema5813: 5, bandexpand: 7, ccidc: 7, rsicloud: 5, lindamacd: 5, renko: 5, macdpsar: 5 };
    const modes = [];
    let tpExits = 0;
    let slExits = 0;
    let expiredExits = 0;
    for (const id of ['sma', 'ema5813', 'bandexpand', 'ccidc', 'rsicloud', 'lindamacd', 'renko', 'macdpsar']) {
      const res = window.TO_INDICATORS.compute(id, bars, { tfSeconds: 60 });
      const t = res.trade || {};
      const h = t.history || [];
      const issues = [];
      if (!h.length) issues.push('tanpa trade');
      else {
        if (t.expiryBars !== wantExpiry[id]) issues.push('expiryBars=' + t.expiryBars);
        for (let k = 0; k < h.length; k++) {
          const x = h[k];
          const bEntry = bars[x.entryIndex];
          if (!bEntry || x.entry !== bEntry.close) issues.push(`#${x.id} entry bukan close bar sinyal`);
          if (x.locked !== true) issues.push(`#${x.id} locked!=true`);
          if (x.entryIndex > bars.length - 2) issues.push(`#${x.id} entry di bar belum terkonfirmasi`);
          if (x.side === 'buy' ? !(x.sl < x.entry && x.tp > x.entry) : !(x.sl > x.entry && x.tp < x.entry)) issues.push(`#${x.id} arah TP/SL salah`);
          const rr = Math.abs(x.tp - x.entry) / Math.abs(x.entry - x.sl);
          if (Math.abs(rr - 1.5) > 1e-6) issues.push(`#${x.id} RR=${rr}`);
          if (!x.stopSource) issues.push(`#${x.id} stopSource kosong`);
          if (x.expiryIndex !== x.entryIndex + t.expiryBars) issues.push(`#${x.id} expiryIndex salah`);
          if (x.status === 'expired') {
            expiredExits++;
            if (x.exitIndex !== x.expiryIndex) issues.push(`#${x.id} expired tidak di expiryIndex`);
            if (x.exitTime !== bars[x.expiryIndex]?.time) issues.push(`#${x.id} expiryTime salah`);
            if (x.barsHeld !== t.expiryBars) issues.push(`#${x.id} barsHeld=${x.barsHeld}`);
          } else if (x.status === 'tp' || x.status === 'sl') {
            if (x.status === 'tp') tpExits++;
            else slExits++;
            if (!(x.exitIndex > x.entryIndex && x.exitIndex < x.expiryIndex)) issues.push(`#${x.id} exit di luar jendela lock`);
            const bx = bars[x.exitIndex];
            const hitAtExit = x.side === 'buy'
              ? (x.status === 'sl' ? bx.low <= x.sl : bx.high >= x.tp)
              : (x.status === 'sl' ? bx.high >= x.sl : bx.low <= x.tp);
            if (!hitAtExit) issues.push(`#${x.id} exit tanpa sentuhan level`);
            for (let j = x.entryIndex + 1; j < x.exitIndex; j++) {
              const bj = bars[j];
              const hit = x.side === 'buy' ? (bj.low <= x.sl || bj.high >= x.tp) : (bj.high >= x.sl || bj.low <= x.tp);
              if (hit) { issues.push(`#${x.id} seharusnya exit di bar ${j}`); break; }
            }
          }
          if (k > 0) {
            const prev = h[k - 1];
            if (x.entryIndex < prev.exitIndex) issues.push(`#${x.id} entry saat posisi sebelumnya masih terkunci`);
            if (prev.status !== 'expired' && x.entryIndex === prev.exitIndex) issues.push(`#${x.id} entry di bar exit TP/SL`);
          }
        }
      }
      const entryMarkers = (res.markers || []).filter((m) => m.text === 'Buy' || m.text === 'Sell').length;
      if (entryMarkers !== h.length) issues.push(`marker entry ${entryMarkers} != trade ${h.length}`);
      modes.push({ id, total: h.length, expiryBars: t.expiryBars, stats: t.stats, issues });
    }
    return { modes, tpExits, slExits, expiredExits };
  });
  const badModes = tradeEngine.modes.filter((m) => m.issues.length);
  check(
    'Engine trade 8 mode: entry Buy/Sell, TP/SL 1.5R, entry terkunci, expiry valid',
    badModes.length === 0 && tradeEngine.modes.every((m) => m.total > 0) &&
      tradeEngine.tpExits > 0 && tradeEngine.slExits > 0 && tradeEngine.expiredExits > 0,
    tradeEngine.modes.map((m) => `${m.id}:${m.total}(exp${m.expiryBars})`).join(' ') +
      ` · exit TP=${tradeEngine.tpExits} SL=${tradeEngine.slExits} Exp=${tradeEngine.expiredExits}` +
      (badModes.length ? ' · MASALAH: ' + badModes.map((m) => `${m.id}[${m.issues.join('; ')}]`).join(' ') : '')
  );

  await setIndicator('sma');
  await waitIndicator('sma');
  const smaBack = await debug();
  check(
    'Kembali ke SMA 20/50: pane oscillator ditutup (1 pane)',
    smaBack.panes === 1 && smaBack.indicatorSeries.length === 2 && smaBack.indicatorSeries.every((s) => s.pane === 0) &&
      /SMA20/.test(smaBack.legendText) && /SMA50/.test(smaBack.legendText) &&
      (smaBack.tradeLevels || []).length === 3 && /expiry 5 bar/.test(smaBack.tradeRuleText || ''),
    `panes=${smaBack.panes} series=${smaBack.indicatorSeries.map((s) => s.title).join('/')} levels=${(smaBack.tradeLevels || []).length}`
  );

  // 3. Realtime WebSocket BTC: candle harus berubah (dan indikator aktif ikut update)
  await setIndicator('ema5813');
  await waitIndicator('ema5813');
  const before = await debug();
  await page.waitForFunction(
    (sym, min) => {
      const d = window.__debug && window.__debug();
      return !!d && d.ready && d.symbol === sym && d.updates >= min;
    },
    { timeout: 30000 },
    'BTCUSDT',
    before.updates + 3
  );
  const after = await debug();
  const moved = JSON.stringify(before.lastCandle) !== JSON.stringify(after.lastCandle);
  check('WebSocket live: candle BTC bergerak', after.updates >= before.updates + 3 && moved, `updates=${after.updates} close ${before.lastCandle.close} → ${after.lastCandle.close} (t=${new Date(after.lastCandle.time * 1000).toISOString().slice(11, 19)}Z)`);
  const emaBefore = before.indicatorValues.find((v) => v.label === 'EMA13')?.value;
  const emaAfter = after.indicatorValues.find((v) => v.label === 'EMA13')?.value;
  check('Indikator aktif ikut terupdate realtime (EMA13 berubah mengikuti candle)', emaBefore != null && emaAfter != null && emaBefore !== emaAfter, `EMA13 ${emaBefore?.toFixed(2)} → ${emaAfter?.toFixed(2)}`);
  check('Badge live menampilkan LIVE WebSocket', /LIVE/.test(after.liveText) && /WebSocket/.test(after.liveText), after.liveText);
  await setIndicator('sma');
  await waitIndicator('sma');

  const shotLive = join(root, 'test', 'screenshot-live.png');
  await page.screenshot({ path: shotLive });
  check('Screenshot live tersimpan', existsSync(shotLive) && statSync(shotLive).size > 30000, `${shotLive} (${statSync(shotLive).size} bytes)`);

  // 4. Ganti timeframe ke 5m (live tetap jalan)
  await page.click('#tf button[data-tf="5m"]');
  await page.waitForFunction(() => { const d = window.__debug?.(); return !!d && d.ready && d.interval === '5m' && d.symbol === 'BTCUSDT'; }, { timeout: 20000 });
  await waitLive('BTCUSDT', 2, 30000);
  const d5 = await debug();
  check('Timeframe 5m: reload + live update', d5.interval === '5m' && d5.bars >= 100 && d5.updates >= 2, JSON.stringify({ interval: d5.interval, bars: d5.bars, updates: d5.updates }));

  // 5. Kembali ke 1m, lalu Emas: PAXG/USDT (Binance WebSocket, 24/7)
  await page.click('#tf button[data-tf="1m"]');
  await page.waitForFunction(() => { const d = window.__debug?.(); return !!d && d.ready && d.interval === '1m' && d.symbol === 'BTCUSDT'; }, { timeout: 20000 });

  await setPair('binance|PAXGUSDT');
  await waitReady(() => { const d = window.__debug?.(); return !!d && d.ready && d.symbol === 'PAXGUSDT' && d.error == null && /LIVE/.test(d.liveText); }, { timeout: 20000 });
  let paxgLive = false;
  try {
    await waitLive('PAXGUSDT', 1, 30000);
    paxgLive = true;
  } catch { /* pair emas token bisa sepi beberapa puluh detik */ }
  const paxg1 = await debug();
  const paxgRender = await renderInfo();
  check('Emas PAXG/USDT termuat & tersambung WebSocket', paxg1.source === 'binance' && paxg1.bars >= 100 && /PAXG/.test(paxg1.short) && /LIVE/.test(paxg1.liveText), `bars=${paxg1.bars} updates=${paxg1.updates}${paxgLive ? '' : ' (trade sepi, stream tetap live)'} price=${paxg1.lastCandle.close}`);
  check('Canvas emas ter-render', paxgRender.main && paxgRender.nonBgFraction > 0.02 && paxgRender.distinctColors > 20, JSON.stringify(paxgRender));

  // 6. Forex proxy EUR/USDT live (Binance)
  await setPair('binance|EURUSDT');
  await waitReady(() => { const d = window.__debug?.(); return !!d && d.ready && d.symbol === 'EURUSDT' && d.error == null && /LIVE/.test(d.liveText); }, { timeout: 20000 });
  let eurLive = false;
  try {
    await waitLive('EURUSDT', 1, 25000);
    eurLive = true;
  } catch { /* pair low-activity bisa sepi sesaat */ }
  const eur1 = await debug();
  check('Forex EUR/USDT (proxy, live) termuat & tersambung WebSocket', eur1.source === 'binance' && eur1.bars >= 100 && /EUR/.test(eur1.short) && /LIVE/.test(eur1.liveText), `bars=${eur1.bars} updates=${eur1.updates}${eurLive ? '' : ' (trade sepi, stream tetap live)'} price=${eur1.lastCandle.close}`);

  // 7. Forex spot EUR/USD via Yahoo (polling)
  await setPair('yahoo|EURUSD=X');
  await waitReady(() => { const d = window.__debug?.(); return !!d && d.ready && d.symbol === 'EURUSD=X' && d.error == null && d.polls >= 2; }, { timeout: 25000 });
  const fx = await debug();
  const fxRender = await renderInfo();
  check('Forex spot EUR/USD (Yahoo) termuat & polling berjalan', fx.source === 'yahoo' && fx.bars >= 50 && fx.polls >= 2 && /EUR\/USD/.test(fx.short), `bars=${fx.bars} polls=${fx.polls} price=${fx.lastCandle.close} badge="${fx.liveText}"`);
  check('Badge forex spot = POLL 5 dtk (bukan LIVE)', /POLL 5 dtk/.test(fx.liveText), fx.liveText);
  check('Canvas forex spot ter-render', fxRender.main && fxRender.nonBgFraction > 0.02 && fxRender.distinctColors > 20, JSON.stringify(fxRender));

  // 8. Emas: Gold Futures GC=F via Yahoo
  await setPair('yahoo|GC=F');
  await waitReady(() => { const d = window.__debug?.(); return !!d && d.ready && d.symbol === 'GC=F' && d.error == null && d.polls >= 1; }, { timeout: 20000 });
  const gold = await debug();
  check('Emas Gold Futures GC=F (Yahoo) termuat', gold.source === 'yahoo' && gold.bars >= 100 && /Gold Futures/.test(gold.short) && /POLL 5 dtk/.test(gold.liveText), `bars=${gold.bars} polls=${gold.polls} price=${gold.lastCandle.close} badge="${gold.liveText}"`);

  // 9. Kembali ke BTC/USDT 1m untuk screenshot akhir
  await setPair('binance|BTCUSDT');
  await waitReady(() => { const d = window.__debug?.(); return !!d && d.ready && d.symbol === 'BTCUSDT' && d.interval === '1m' && d.updates >= 3; }, { timeout: 30000 });
  const final = await debug();
  check('Kembali ke BTC/USDT 1m: live lagi', final.updates >= 3 && final.interval === '1m' && /LIVE/.test(final.liveText), `updates=${final.updates} price=${final.lastCandle.close}`);

  const shot = join(root, 'test', 'screenshot.png');
  await page.screenshot({ path: shot, fullPage: true });
  check('Screenshot akhir tersimpan', existsSync(shot) && statSync(shot).size > 30000, `${shot} (${statSync(shot).size} bytes)`);

  // 10. Atribusi TradingView
  const attribution = await page.evaluate(() => ({
    logo: window.__chart.options().layout.attributionLogo,
    footerLink: !!document.querySelector('footer a[href="https://www.tradingview.com/"]'),
  }));
  check('Atribusi TradingView diset', attribution.logo === true && attribution.footerLink, JSON.stringify(attribution));

  // 11. Error kebersihan
  // Saat koneksi WebSocket Binance ditutup (ganti pair/timeframe), Chromium kadang
  // mencatat "Ping received after close" dari server; ini noise jaringan, bukan error app.
  const benignWsClose = (t) => /Ping received after close/i.test(t);
  const unexpectedConsole = consoleErrors.filter((t) => !benignWsClose(t));
  if (consoleErrors.length !== unexpectedConsole.length) {
    console.log(`INFO  ${consoleErrors.length - unexpectedConsole.length} pesan penutupan WebSocket ("Ping received after close") diabaikan`);
  }
  check('Tidak ada error console', unexpectedConsole.length === 0, unexpectedConsole.join(' | '));
  check('Tidak ada uncaught page error', pageErrors.length === 0, pageErrors.join(' | '));
  check('Tidak ada request gagal', failedRequests.length === 0, failedRequests.join(' | '));
} catch (err) {
  results.ok = false;
  console.error('TEST ERROR:', err?.message || err);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill('SIGTERM');
}

const failed = results.checks.filter((c) => !c.pass);
console.log(`\n${results.ok ? 'SEMUA TES LULUS' : 'ADA TES GAGAL'} (${results.checks.length - failed.length}/${results.checks.length} pass)`);
if (!results.ok) process.exitCode = 1;
