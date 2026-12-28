/**
 * Tes mode statis (simulasi GitHub Pages): hanya file statis di subpath
 * `/tradingviewpitoy/`, tanpa endpoint `/api/*` dan tanpa relay `/ws`.
 * Aplikasi harus otomatis memakai mode `direct`:
 *  - riwayat & ticker dari REST Binance (CORS),
 *  - candle realtime dari WebSocket publik Binance,
 *  - pair Yahoo (butuh server) disembunyikan,
 *  - semua mode indikator tetap berfungsi.
 */
import { createServer } from 'node:http';
import { existsSync, statSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const testDir = fileURLToPath(new URL('.', import.meta.url));
const root = join(testDir, '..'); // file statis aplikasi ada di root repo (lokasi deploy GitHub Pages)
const PREFIX = '/tradingviewpitoy';
const port = 4188;
const base = `http://127.0.0.1:${port}${PREFIX}/`;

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

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

// Server statis murni: tidak ada /api/health, /api/history, /api/quote, maupun /ws.
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = decodeURIComponent(url.pathname);
    if (p === PREFIX) {
      res.writeHead(301, { Location: `${PREFIX}/` });
      res.end();
      return;
    }
    if (!p.startsWith(`${PREFIX}/`)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Not found');
      return;
    }
    let rel = p.slice(PREFIX.length + 1);
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    rel = normalize(rel).split('\\').join('/');
    const allowedStatic =
      rel === 'index.html' ||
      rel === 'app.js' ||
      rel === 'indicators.js' ||
      /^vendor\/[A-Za-z0-9._-]+$/.test(rel);
    const file = join(root, rel);
    if (!file.startsWith(root + sep) || !allowedStatic) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('<!doctype html><title>404</title>Not Found');
      return;
    }
    const s = await stat(file).catch(() => null);
    if (!s || !s.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('<!doctype html><title>404</title>Not Found');
      return;
    }
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': types[extname(file)] || 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
    });
    res.end(body);
  } catch {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Error');
  }
});

await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

let browser;
const results = { ok: true, checks: [] };
const check = (name, pass, detail = '') => {
  results.ok = results.ok && pass;
  results.checks.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--window-size=1280,950'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 950 });

  // Catat semua URL WebSocket yang dibuat halaman (harus langsung ke Binance, bukan /ws lokal).
  await page.evaluateOnNewDocument(() => {
    const NativeWS = window.WebSocket;
    window.__wsUrls = [];
    window.WebSocket = class extends NativeWS {
      constructor(url, protocols) {
        window.__wsUrls.push(String(url));
        if (protocols === undefined) super(url);
        else super(url, protocols);
      }
    };
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const requests = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('requestfailed', (req) => failedRequests.push(`${req.url()} (${req.failure()?.errorText})`));
  page.on('request', (req) => requests.push(req.url()));

  const debug = () => page.evaluate(() => window.__debug());
  const waitReady = (pred, opts = {}) =>
    page.waitForFunction(pred, { timeout: typeof opts === 'number' ? opts : opts.timeout ?? 30000 });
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
  const setPair = (id) =>
    page.evaluate((v) => {
      const sel = document.getElementById('pair');
      sel.value = v;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }, id);
  const setIndicator = (id) =>
    page.evaluate((v) => {
      const s = document.getElementById('indicator');
      s.value = v;
      s.dispatchEvent(new Event('change', { bubbles: true }));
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

  // 1. Halaman statis subpath (seperti GitHub Pages)
  const resp = await page.goto(base, { waitUntil: 'networkidle0', timeout: 30000 });
  check('Halaman statis di subpath /tradingviewpitoy/ HTTP 200', resp.status() === 200, 'status=' + resp.status());
  await waitReady(() => window.__chartReady === true && window.__debug?.().ready === true);
  const d0 = await debug();
  check(
    'Mode direct terdeteksi otomatis (tanpa server /api)',
    d0.dataMode === 'direct' && d0.source === 'binance' && d0.symbol === 'BTCUSDT' && d0.interval === '1m' && d0.bars >= 250,
    JSON.stringify({ dataMode: d0.dataMode, symbol: d0.symbol, interval: d0.interval, bars: d0.bars })
  );
  check('Badge live mode direct: LIVE WebSocket langsung', /LIVE/.test(d0.liveText) && /WebSocket/.test(d0.liveText), d0.liveText);

  // 2. Pair Yahoo disembunyikan, pair Binance (crypto, emas token, forex proxy) tersedia
  const opts = await page.evaluate(() =>
    [...document.querySelectorAll('#pair optgroup')].map((g) => ({
      group: g.label.split(' —')[0],
      items: [...g.querySelectorAll('option')].map((o) => o.value),
    }))
  );
  const flat = opts.flatMap((g) => g.items);
  check(
    'Mode statis: pair Binance saja (Yahoo disembunyikan), Emas & Forex proxy tetap ada',
    flat.length === 7 &&
      flat.every((v) => v.startsWith('binance|')) &&
      flat.includes('binance|PAXGUSDT') &&
      flat.includes('binance|EURUSDT') &&
      opts.length === 3 &&
      opts.some((g) => /Emas/.test(g.group)) &&
      opts.some((g) => /Forex/.test(g.group)),
    `${flat.length} pair · ${opts.map((g) => `${g.group}(${g.items.length})`).join(' | ')}`
  );

  // 3. Data benar-benar diambil langsung dari Binance (CORS REST + WS), bukan endpoint server
  const wsUrls0 = await page.evaluate(() => window.__wsUrls);
  const binanceRest = requests.filter((u) => u.startsWith('https://data-api.binance.vision/api/v3/klines'));
  const serverApiCalls = requests.filter((u) => /\/api\/(history|quote)/.test(u));
  const localWsCalls = requests.filter((u) => /\/ws\?symbol=/.test(u));
  check(
    'Riwayat diambil langsung dari REST Binance (bukan /api/history)',
    binanceRest.length >= 1 && requests.some((u) => u.startsWith('https://data-api.binance.vision/api/v3/ticker/24hr')) && serverApiCalls.length === 0,
    `klines=${binanceRest.length} ticker=${requests.filter((u) => /ticker\/24hr/.test(u)).length} serverApi=${serverApiCalls.length}`
  );
  check(
    'WebSocket langsung ke Binance (bukan relay /ws lokal)',
    wsUrls0.some((u) => u === 'wss://data-stream.binance.vision/ws/btcusdt@kline_1m') && localWsCalls.length === 0,
    wsUrls0.join(' | ')
  );

  // 4. Footer mode statis + atribusi TradingView
  const foot = await page.evaluate(() => ({
    sources: document.getElementById('footSources').textContent.replace(/\s+/g, ' ').trim(),
    logo: window.__chart.options().layout.attributionLogo,
    footerLink: !!document.querySelector('footer a[href="https://www.tradingview.com/"]'),
  }));
  check(
    'Footer menjelaskan mode statis & atribusi TradingView tetap ada',
    /langsung/i.test(foot.sources) && /mode statis/i.test(foot.sources) && foot.logo === true && foot.footerLink,
    foot.sources.slice(0, 90)
  );

  // 5. Render canvas
  const r0 = await renderInfo();
  check('Canvas chart ter-render di halaman statis (BTC 1m)', r0.main && r0.main.width > 800 && r0.nonBgFraction > 0.02 && r0.distinctColors > 20, JSON.stringify(r0));

  // 6. Realtime BTC langsung via WebSocket Binance: candle bergerak
  const before = await debug();
  await page.waitForFunction(
    (min) => {
      const d = window.__debug && window.__debug();
      return !!d && d.ready && d.symbol === 'BTCUSDT' && d.updates >= min;
    },
    { timeout: 30000 },
    before.updates + 3
  );
  const after = await debug();
  const moved = JSON.stringify(before.lastCandle) !== JSON.stringify(after.lastCandle);
  check(
    'Realtime mode statis: candle BTC bergerak via WebSocket Binance',
    after.updates >= before.updates + 3 && moved && /LIVE/.test(after.liveText),
    `updates=${after.updates} close ${before.lastCandle.close} → ${after.lastCandle.close} badge="${after.liveText}"`
  );

  // 7. Semua mode indikator berfungsi di mode statis
  const indOpts = await page.evaluate(() => [...document.querySelectorAll('#indicator option')].map((o) => o.value));
  check(
    'Selector indikator lengkap (8 mode) di mode statis',
    ['sma', 'ema5813', 'bandexpand', 'ccidc', 'rsicloud', 'lindamacd', 'renko', 'macdpsar'].every((id) => indOpts.includes(id)),
    indOpts.join(', ')
  );

  await setIndicator('ema5813');
  await waitIndicator('ema5813');
  const ema = await debug();
  check(
    'Mode statis · EMA 5-8-13 overlay + marker sinyal',
    ema.panes === 1 && ema.indicatorSeries.length === 3 && ema.markerCount > 0 && /EMA5/.test(ema.legendText) && /EMA13/.test(ema.legendText),
    `panes=${ema.panes} markers=${ema.markerCount} vals=${ema.indicatorValues.map((v) => v.label + '=' + v.value.toFixed(2)).join(' ')}`
  );

  const emaLv = ema.tradeLevels || [];
  const emaT = ema.trade && ema.trade.last;
  const emaPanel = ema.tradePanelText || '';
  check(
    'Mode statis · panel trade + garis Entry/TP/SL/expiry di chart',
    !!emaT && emaLv.length === 3 && ['entry', 'tp', 'sl'].every((k) => emaLv.some((l) => l.kind === k)) &&
      /Entry/.test(emaPanel) && /\bTP\b/.test(emaPanel) && /\bSL\b/.test(emaPanel) && /RR 1:1\.5/.test(emaPanel) &&
      /Expired \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/.test(emaPanel) &&
      (ema.trade.active
        ? /AKTIF/.test(emaPanel) && /terkunci/.test(emaPanel) && ema.trade.active.locked === true && ema.trade.active.entryIndex <= ema.bars - 2
        : /TP TERCAPAI|SL KENA|EXPIRED/.test(emaPanel)) &&
      /expiry 5 bar/.test(ema.tradeRuleText || ''),
    `levels=${emaLv.map((l) => l.kind + '=' + l.price).join(',')} status=${emaT?.status} left=${emaT?.barsLeft}`
  );

  await setIndicator('bandexpand');
  await waitIndicator('bandexpand');
  const bb = await debug();
  const bbRef = await page.evaluate(() => document.querySelector('#indicatorInfo a')?.href || '');
  check(
    'Mode statis · Band Expand (BB 20, 2 + squeeze) overlay + sumber',
    bb.panes === 1 && bb.indicatorSeries.length === 2 && bb.indicatorSeries.every((s) => s.pane === 0 && s.type === 'line') && /Upper/.test(bb.legendText) && /Lower/.test(bb.legendText) && /github\.com\/TraderOracle\/TradingView/.test(bbRef),
    `panes=${bb.panes} markers=${bb.markerCount} ref=${bbRef.split('/').pop()}`
  );

  await setIndicator('ccidc');
  await waitIndicator('ccidc');
  // Tunggu layout pane oscillator selesai dihitung (paneSize(1) bisa masih null sesaat setelah pane dibuat).
  await page
    .waitForFunction(
      () => {
        const d = window.__debug && window.__debug();
        return !!d && d.panes === 2 && d.paneHeights[1] != null && d.paneHeights[1] > 50;
      },
      { timeout: 5000 }
    )
    .catch(() => {});
  const cci = await debug();
  check(
    'Mode statis · CCI Double Cross: pane oscillator (CCI 14 + CCI 100)',
    cci.panes === 2 && cci.indicatorSeries.length === 2 && cci.indicatorSeries.every((s) => s.pane === 1) && cci.paneHeights[0] > cci.paneHeights[1] && cci.paneHeights[1] > 50 && /CCI14/.test(cci.legendText) && /CCI100/.test(cci.legendText),
    `panes=${cci.panes} heights=${JSON.stringify(cci.paneHeights)} vals=${cci.indicatorValues.map((v) => v.label + '=' + v.value.toFixed(2)).join(' ')}`
  );

  // Realtime saat indikator oscillator aktif: candle & CCI ikut terupdate
  const c0 = await debug();
  await page.waitForFunction(
    (min) => {
      const d = window.__debug && window.__debug();
      return !!d && d.ready && d.symbol === 'BTCUSDT' && d.updates >= min;
    },
    { timeout: 30000 },
    c0.updates + 2
  );
  const c1 = await debug();
  const cci0 = c0.indicatorValues.find((v) => v.label === 'CCI14')?.value;
  const cci1 = c1.indicatorValues.find((v) => v.label === 'CCI14')?.value;
  check(
    'Mode statis · indikator CCI ikut terupdate realtime mengikuti candle',
    JSON.stringify(c0.lastCandle) !== JSON.stringify(c1.lastCandle) && cci0 != null && cci1 != null && cci0 !== cci1,
    `CCI14 ${cci0?.toFixed(4)} → ${cci1?.toFixed(4)} close ${c0.lastCandle.close} → ${c1.lastCandle.close}`
  );

  await setIndicator('rsicloud');
  await waitIndicator('rsicloud');
  const rsi = await debug();
  check(
    'Mode statis · RSI Cloud: 3 garis di pane oscillator',
    rsi.panes === 2 && rsi.indicatorSeries.length === 3 && rsi.indicatorSeries.every((s) => s.pane === 1) && rsi.indicatorValues.every((v) => v.value != null) && /RSI14/.test(rsi.legendText) && /MF20/.test(rsi.legendText),
    `panes=${rsi.panes} series=${rsi.indicatorSeries.map((s) => s.title).join('/')}`
  );

  await setIndicator('lindamacd');
  await waitIndicator('lindamacd');
  const linda = await debug();
  check(
    'Mode statis · Linda MACD: histogram di pane oscillator',
    linda.panes === 2 && linda.indicatorSeries.length === 1 && linda.indicatorSeries[0].type === 'histogram' && linda.indicatorSeries[0].pane === 1 && linda.indicatorValues[0].value != null,
    `panes=${linda.panes} Hist=${linda.indicatorValues[0]?.value?.toFixed(2)}`
  );

  await setIndicator('renko');
  await waitIndicator('renko');
  const renko = await debug();
  check(
    'Mode statis · Renko Intensity (WAE): histogram di pane oscillator',
    renko.panes === 2 && renko.indicatorSeries.length === 1 && renko.indicatorSeries[0].type === 'histogram' && renko.indicatorSeries[0].pane === 1 && renko.indicatorValues[0].value != null,
    `panes=${renko.panes} WAE=${renko.indicatorValues[0]?.value?.toFixed(2)}`
  );

  await setIndicator('macdpsar');
  await waitIndicator('macdpsar');
  const psar = await debug();
  check(
    'Mode statis · MACD + PSAR: titik PSAR overlay + marker Buy/Sell',
    psar.panes === 1 && psar.indicatorSeries.length === 1 && psar.indicatorSeries[0].type === 'dots' && psar.indicatorSeries[0].pane === 0 && psar.indicatorValues[0].value != null && /PSAR/.test(psar.legendText),
    `panes=${psar.panes} markers=${psar.markerCount} PSAR=${psar.indicatorValues[0]?.value?.toFixed(2)}`
  );

  // Engine trade (mode statis): Buy/Sell + TP/SL + entry terkunci + expiry deterministik
  const tradeStatic = await page.evaluate(() => {
    const bars = [];
    let p = 100;
    for (let i = 0; i < 320; i++) {
      const drift = Math.sin(i / 11) * 0.35 + Math.sin(i / 3.7) * 0.22 + (i - 160) * 0.002;
      const o = p;
      const c = Math.max(1, o + drift + Math.sin(i * 1.7) * 0.25);
      bars.push({
        time: 1700000000 + i * 60, open: o,
        high: Math.max(o, c) + 0.3 + Math.abs(Math.sin(i / 5)) * 0.4,
        low: Math.min(o, c) - 0.3 - Math.abs(Math.cos(i / 5)) * 0.4,
        close: c, volume: 100 + (i % 17) * 10,
      });
      p = c;
    }
    const wantExpiry = { sma: 5, ema5813: 5, bandexpand: 7, ccidc: 7, rsicloud: 5, lindamacd: 5, renko: 5, macdpsar: 5 };
    const issues = [];
    let tp = 0, sl = 0, exp = 0;
    for (const id of ['sma', 'ema5813', 'bandexpand', 'ccidc', 'rsicloud', 'lindamacd', 'renko', 'macdpsar']) {
      const res = window.TO_INDICATORS.compute(id, bars, { tfSeconds: 60 });
      const t = res.trade || {};
      const h = t.history || [];
      if (!h.length) { issues.push(`${id}:tanpa trade`); continue; }
      if (t.expiryBars !== wantExpiry[id]) issues.push(`${id}:expiryBars=${t.expiryBars}`);
      for (let k = 0; k < h.length; k++) {
        const x = h[k];
        if (x.entry !== bars[x.entryIndex]?.close) issues.push(`${id}#${x.id}:entry!=close`);
        if (x.locked !== true) issues.push(`${id}#${x.id}:not locked`);
        if (x.entryIndex > bars.length - 2) issues.push(`${id}#${x.id}:unconfirmed`);
        if (x.side === 'buy' ? !(x.sl < x.entry && x.tp > x.entry) : !(x.sl > x.entry && x.tp < x.entry)) issues.push(`${id}#${x.id}:levels`);
        if (Math.abs(Math.abs(x.tp - x.entry) / Math.abs(x.entry - x.sl) - 1.5) > 1e-6) issues.push(`${id}#${x.id}:rr`);
        if (x.expiryIndex !== x.entryIndex + t.expiryBars) issues.push(`${id}#${x.id}:expiryIdx`);
        if (x.status === 'expired') {
          exp++;
          if (x.exitIndex !== x.expiryIndex || x.barsHeld !== t.expiryBars || x.exitTime !== bars[x.expiryIndex]?.time) issues.push(`${id}#${x.id}:expired`);
        } else if (x.status === 'tp' || x.status === 'sl') {
          if (x.status === 'tp') tp++; else sl++;
          if (!(x.exitIndex > x.entryIndex && x.exitIndex < x.expiryIndex)) issues.push(`${id}#${x.id}:exitWindow`);
          const b = bars[x.exitIndex];
          const touch = x.side === 'buy'
            ? (x.status === 'sl' ? b.low <= x.sl : b.high >= x.tp)
            : (x.status === 'sl' ? b.high >= x.sl : b.low <= x.tp);
          if (!touch) issues.push(`${id}#${x.id}:exitNoTouch`);
        }
        if (k > 0) {
          const prev = h[k - 1];
          if (x.entryIndex < prev.exitIndex) issues.push(`${id}#${x.id}:entryWhileLocked`);
          if (prev.status !== 'expired' && x.entryIndex === prev.exitIndex) issues.push(`${id}#${x.id}:reentryOnExitBar`);
        }
      }
      const entryMarkers = (res.markers || []).filter((m) => m.text === 'Buy' || m.text === 'Sell').length;
      if (entryMarkers !== h.length) issues.push(`${id}:markers ${entryMarkers}!=${h.length}`);
    }
    return { issues, tp, sl, exp };
  });
  check(
    'Mode statis · engine trade 8 mode (Buy/Sell, TP/SL 1.5R, lock, expiry) valid',
    tradeStatic.issues.length === 0 && tradeStatic.tp > 0 && tradeStatic.sl > 0 && tradeStatic.exp > 0,
    `exit TP=${tradeStatic.tp} SL=${tradeStatic.sl} Exp=${tradeStatic.exp}` + (tradeStatic.issues.length ? ' · MASALAH: ' + tradeStatic.issues.join('; ') : '')
  );

  await setIndicator('sma');
  await waitIndicator('sma');
  const smaBack = await debug();
  check(
    'Mode statis · kembali ke SMA 20/50: pane oscillator ditutup',
    smaBack.panes === 1 && smaBack.indicatorSeries.length === 2 && smaBack.indicatorSeries.every((s) => s.pane === 0) && /SMA20/.test(smaBack.legendText) && /SMA50/.test(smaBack.legendText),
    `panes=${smaBack.panes} series=${smaBack.indicatorSeries.map((s) => s.title).join('/')}`
  );

  // 8. Ganti pair Binance di mode statis (emas token & forex proxy), lalu kembali ke BTC
  await setPair('binance|PAXGUSDT');
  await waitReady(() => {
    const d = window.__debug?.();
    return !!d && d.ready && d.dataMode === 'direct' && d.symbol === 'PAXGUSDT' && d.error == null && d.bars >= 250 && /LIVE/.test(d.liveText);
  }, { timeout: 15000 });
  const paxg = await debug();
  check(
    'Mode statis · Emas PAXG/USDT termuat via Binance langsung',
    paxg.source === 'binance' && paxg.symbol === 'PAXGUSDT' && paxg.bars >= 250 && /LIVE/.test(paxg.liveText) && paxg.indicatorSeries.length === 2,
    `bars=${paxg.bars} price=${paxg.lastCandle.close} badge="${paxg.liveText}"`
  );

  await setPair('binance|EURUSDT');
  await waitReady(() => {
    const d = window.__debug?.();
    return !!d && d.ready && d.dataMode === 'direct' && d.symbol === 'EURUSDT' && d.error == null && d.bars >= 250 && /LIVE/.test(d.liveText);
  }, { timeout: 15000 });
  const eur = await debug();
  check(
    'Mode statis · Forex EUR/USDT (proxy) termuat via Binance langsung',
    eur.source === 'binance' && eur.symbol === 'EURUSDT' && eur.bars >= 250 && /LIVE/.test(eur.liveText),
    `bars=${eur.bars} price=${eur.lastCandle.close} badge="${eur.liveText}"`
  );

  await setPair('binance|BTCUSDT');
  await waitReady(() => {
    const d = window.__debug?.();
    return !!d && d.ready && d.dataMode === 'direct' && d.symbol === 'BTCUSDT' && d.error == null && d.updates >= 2 && /LIVE/.test(d.liveText);
  }, { timeout: 30000 });
  const back = await debug();
  check(
    'Mode statis · kembali ke BTC/USDT: live lagi',
    back.symbol === 'BTCUSDT' && back.updates >= 2 && /LIVE/.test(back.liveText),
    `updates=${back.updates} price=${back.lastCandle.close}`
  );

  const wsUrls = await page.evaluate(() => window.__wsUrls);
  check(
    'Semua koneksi WebSocket mengarah langsung ke data-stream.binance.vision',
    wsUrls.length >= 3 && wsUrls.every((u) => u.startsWith('wss://data-stream.binance.vision/ws/')) &&
      wsUrls.some((u) => /btcusdt@kline_1m/.test(u)) && wsUrls.some((u) => /paxgusdt@kline_1m/.test(u)) && wsUrls.some((u) => /eurusdt@kline_1m/.test(u)),
    `${wsUrls.length} koneksi · ${[...new Set(wsUrls)].join(' | ')}`
  );

  // 8b. Hitung mundur candle aktif ("candle time") mengikuti timeframe yang sedang berjalan
  const readTimer = () => page.evaluate(() => (document.getElementById('candleTimerText')?.textContent || '').trim());
  const timerTitle = () => page.evaluate(() => document.getElementById('candleTimer')?.title || '');
  const timerSecs = (t) => {
    const m = String(t).match(/Candle tutup (?:(\d+):)?(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    return (m[1] ? Number(m[1]) * 3600 : 0) + Number(m[2]) * 60 + Number(m[3]);
  };
  const s1 = timerSecs(await readTimer());
  check('Hitung mundur candle aktif tampil pada timeframe 1m', s1 != null && s1 >= 1 && s1 <= 60, await readTimer());
  await sleep(1500);
  const s2 = timerSecs(await readTimer());
  check(
    'Hitung mundur candle 1m berdetak menurun tiap detik',
    s2 != null && s2 >= 1 && s2 <= 60 && (s2 < s1 || s1 >= 58), // lompatan wajar saat pergantian menit (sisa bisa tepat 60 dtk)
    `${s1}s → ${s2}s`
  );

  await page.click('#tf button[data-tf="1h"]');
  await waitReady(() => {
    const d = window.__debug?.();
    return !!d && d.ready && d.interval === '1h' && d.error == null;
  }, { timeout: 30000 });
  await sleep(400);
  const t1h = await readTimer();
  const s1h = timerSecs(t1h);
  const title1h = await timerTitle();
  check(
    'Hitung mundur ikut mengikuti timeframe 1h (maks 3600 dtk + judul tooltip)',
    s1h != null && s1h >= 0 && s1h <= 3600 && /Timeframe 1h/.test(title1h),
    `${t1h} · ${title1h.slice(0, 70)}`
  );

  // Kembali ke 1m agar sisa tes & screenshot konsisten dengan kondisi awal.
  await page.click('#tf button[data-tf="1m"]');
  await waitReady(() => {
    const d = window.__debug?.();
    return !!d && d.ready && d.interval === '1m' && d.error == null;
  }, { timeout: 30000 });
  await waitIndicator('sma');

  // 9. Crosshair mengupdate legend (SMA + OHLC)
  const box = await page.evaluate(() => {
    const r = document.getElementById('chart').getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  await page.mouse.move(box.x + box.w * 0.5, box.y + box.h * 0.45);
  await sleep(300);
  const legendHover = await page.evaluate(() => document.getElementById('legend').textContent.replace(/\s+/g, ' ').trim());
  check(
    'Crosshair di mode statis mengupdate legend (Tgl/O/H/L/C/SMA)',
    /Tgl/.test(legendHover) && /\bO\b/.test(legendHover) && /\bC\b/.test(legendHover) && /SMA20/.test(legendHover) && /SMA50/.test(legendHover),
    legendHover.slice(0, 120)
  );
  await page.mouse.move(5, 5);
  await sleep(200);

  // 10. Screenshot akhir
  const shot = join(testDir, 'screenshot-static.png');
  await page.screenshot({ path: shot, fullPage: true });
  check('Screenshot mode statis tersimpan', existsSync(shot) && statSync(shot).size > 30000, `${shot} (${statSync(shot).size} bytes)`);

  // 11. Kebersihan error: 404 /api/health memang diharapkan saat mendeteksi mode statis;
  // "Ping received after close" adalah noise penutupan WebSocket Binance di Chromium.
  const expectedProbe = (t) => /Failed to load resource.*404/.test(t) || /api\/health/.test(t) || /Ping received after close/i.test(t);
  const unexpectedConsole = consoleErrors.filter((t) => !expectedProbe(t));
  if (consoleErrors.length !== unexpectedConsole.length) {
    console.log(`INFO  ${consoleErrors.length - unexpectedConsole.length} error console 404 /api/health diabaikan (probe mode statis)`);
  }
  check('Tidak ada error console tak terduga di mode statis', unexpectedConsole.length === 0, unexpectedConsole.join(' | '));
  check('Tidak ada uncaught page error di mode statis', pageErrors.length === 0, pageErrors.join(' | '));
  const unexpectedFailed = failedRequests.filter((t) => !/\/api\/health/.test(t));
  if (failedRequests.length !== unexpectedFailed.length) {
    console.log(`INFO  ${failedRequests.length - unexpectedFailed.length} request /api/health dibatalkan setelah 404 (probe mode statis)`);
  }
  check('Tidak ada request gagal (network) lain di mode statis', unexpectedFailed.length === 0, unexpectedFailed.join(' | '));
} catch (err) {
  results.ok = false;
  console.error('TEST ERROR:', err?.message || err);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  await new Promise((r) => server.close(r));
}

const failed = results.checks.filter((c) => !c.pass);
console.log(`\n${results.ok ? 'SEMUA TES LULUS' : 'ADA TES GAGAL'} (${results.checks.length - failed.length}/${results.checks.length} pass)`);
if (!results.ok) process.exitCode = 1;
