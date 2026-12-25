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

  // 3. Realtime WebSocket BTC: candle harus berubah
  const before = await debug();
  await waitLive('BTCUSDT', 3, 30000);
  const after = await debug();
  const moved = JSON.stringify(before.lastCandle) !== JSON.stringify(after.lastCandle);
  check('WebSocket live: candle BTC bergerak', after.updates >= 3 && moved, `updates=${after.updates} close ${before.lastCandle.close} → ${after.lastCandle.close} (t=${new Date(after.lastCandle.time * 1000).toISOString().slice(11, 19)}Z)`);
  check('Badge live menampilkan LIVE WebSocket', /LIVE/.test(after.liveText) && /WebSocket/.test(after.liveText), after.liveText);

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
  check('Tidak ada error console', consoleErrors.length === 0, consoleErrors.join(' | '));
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
