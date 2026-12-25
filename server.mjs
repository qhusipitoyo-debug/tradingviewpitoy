import { createServer } from 'node:http';
import { readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';

// Aplikasi statis berada di root repo agar langsung dilayani GitHub Pages
// (deploy from branch `main` / root). Hanya file di daftar putih yang disajikan server.
const root = fileURLToPath(new URL('.', import.meta.url));
const cacheDir = join(dirname(fileURLToPath(import.meta.url)), '.cache');
const cacheFile = join(cacheDir, 'yahoo-cache.json');
const port = Number(process.env.PORT || 4173);

const BINANCE_API = 'https://data-api.binance.vision';
const BINANCE_WS = 'wss://data-stream.binance.vision/ws';
const YAHOO_API = 'https://query1.finance.yahoo.com/v8/finance/chart';
const UA = 'Mozilla/5.0'; // UA ringkas diperlukan Yahoo; UA Chrome penuh memicu 429

const BINANCE_INTERVALS = new Set(['1m', '5m', '15m', '1h', '1d']);
const YAHOO_SPEC = {
  '1m': { interval: '1m', range: '1d', keep: 300 },
  '5m': { interval: '5m', range: '5d', keep: 300 },
  '15m': { interval: '15m', range: '1mo', keep: 300 },
  '1h': { interval: '60m', range: '3mo', keep: 300 },
  '1d': { interval: '1d', range: '1y', keep: 365 },
};
const BINANCE_LIMIT = { '1m': 300, '5m': 300, '15m': 300, '1h': 300, '1d': 365 };
const INTERVAL_SECONDS = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '1d': 86400 };

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};

const fetchJson = async (url, timeoutMs = 15000) => {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`Upstream HTTP ${r.status}`);
  return r.json();
};

// ---------- Binance ----------
async function binanceHistory(symbol, interval) {
  const limit = BINANCE_LIMIT[interval] || 200;
  const klines = await fetchJson(`${BINANCE_API}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`);
  const bars = klines.map((k) => ({
    time: Math.floor(k[0] / 1000),
    open: +k[1],
    high: +k[2],
    low: +k[3],
    close: +k[4],
    volume: +k[5],
  }));

  let lastPrice = bars.at(-1)?.close ?? null;
  let changePercent = null;
  try {
    const t = await fetchJson(`${BINANCE_API}/api/v3/ticker/24hr?symbol=${symbol}`, 8000);
    lastPrice = +t.lastPrice;
    changePercent = +t.priceChangePercent;
  } catch { /* ticker opsional */ }

  return {
    bars,
    meta: { lastPrice, changePercent, currency: 'USDT', timezone: 'UTC' },
  };
}

// Cache Yahoo di memori + disk: menghindari rate limit 429 saat polling / reload,
// dan tetap menyajikan data terakhir (stale) bila Yahoo sedang membatasi request.
const yahooCache = new Map();
let yahooCacheLoaded = false;
let saveTimer = null;

async function loadYahooCache() {
  if (yahooCacheLoaded) return;
  yahooCacheLoaded = true;
  try {
    const obj = JSON.parse(await readFile(cacheFile, 'utf8'));
    for (const [k, v] of Object.entries(obj)) yahooCache.set(k, v);
  } catch {}
}

function scheduleCacheSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await mkdir(cacheDir, { recursive: true });
      if (yahooCache.size > 120) {
        const sorted = [...yahooCache.entries()].sort((a, b) => a[1].ts - b[1].ts);
        for (const [k] of sorted.slice(0, yahooCache.size - 120)) yahooCache.delete(k);
      }
      await writeFile(cacheFile, JSON.stringify(Object.fromEntries(yahooCache)));
    } catch {}
  }, 250);
}

async function yahooFetch(url, { freshMs, staleMs = 6 * 60 * 60 * 1000 }) {
  await loadYahooCache();
  const now = Date.now();
  const hit = yahooCache.get(url);
  if (hit && now - hit.ts <= freshMs) return hit.body;
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error(r.status === 429 ? 'Yahoo rate limit (HTTP 429)' : `Upstream HTTP ${r.status}`);
    const body = await r.json();
    yahooCache.set(url, { ts: Date.now(), body });
    scheduleCacheSave();
    return body;
  } catch (err) {
    if (hit && now - hit.ts <= staleMs) return hit.body; // fallback ke cache terakhir
    throw err;
  }
}

// ---------- Yahoo Finance ----------
function yahooUrl(symbol, interval, range) {
  return `${YAHOO_API}/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`;
}

async function yahooHistory(symbol, interval) {
  const spec = YAHOO_SPEC[interval];
  if (!spec) throw new Error('Interval tidak didukung');
  const j = await yahooFetch(yahooUrl(symbol, spec.interval, spec.range), { freshMs: 5 * 60 * 1000 });
  const result = j?.chart?.result?.[0];
  if (!result) throw new Error(j?.chart?.error?.description || 'Simbol Yahoo tidak ditemukan');

  const ts = result.timestamp || [];
  const q = result.indicators?.quote?.[0] || {};
  const step = INTERVAL_SECONDS[interval];
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    const close = q.close?.[i];
    const open = q.open?.[i];
    const high = q.high?.[i];
    const low = q.low?.[i];
    if ([open, high, low, close].some((v) => typeof v !== 'number' || !Number.isFinite(v))) continue;
    // Samakan semua timestamp ke awal bucket interval (UTC) agar cocok dengan quote live & tidak duplikat.
    const time = Math.floor(ts[i] / step) * step;
    const bar = { time, open, high, low, close, volume: q.volume?.[i] || 0 };
    const prev = bars.at(-1);
    if (prev && prev.time === time) bars[bars.length - 1] = bar; // dedupe bucket yang sama
    else if (!prev || time > prev.time) bars.push(bar);
  }
  if (!bars.length) throw new Error('Tidak ada data historis untuk simbol ini');

  const trimmed = bars.slice(-spec.keep);
  const m = result.meta || {};
  return {
    bars: trimmed,
    meta: {
      lastPrice: m.regularMarketPrice ?? trimmed.at(-1).close,
      changePercent: m.regularMarketChangePercent ?? null,
      previousClose: m.previousClose ?? m.chartPreviousClose ?? null,
      marketTime: m.regularMarketTime ?? null,
      currency: m.currency || null,
      timezone: m.exchangeTimezoneName || null,
      name: m.shortName || m.longName || symbol,
    },
  };
}

async function yahooQuote(symbol) {
  const j = await yahooFetch(yahooUrl(symbol, '1m', '1d'), { freshMs: 3500 });
  const m = j?.chart?.result?.[0]?.meta;
  if (!m || typeof m.regularMarketPrice !== 'number') throw new Error('Quote Yahoo tidak tersedia');
  return {
    price: m.regularMarketPrice,
    marketTime: m.regularMarketTime || null,
    previousClose: m.previousClose ?? m.chartPreviousClose ?? null,
    changePercent: m.regularMarketChangePercent ?? null,
  };
}

// ---------- HTTP server ----------
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (url.pathname === '/api/history') {
      const source = url.searchParams.get('source');
      const symbol = (url.searchParams.get('symbol') || '').trim();
      const interval = url.searchParams.get('interval') || '1m';
      if (!BINANCE_INTERVALS.has(interval)) return json(res, 400, { ok: false, error: 'Interval tidak didukung' });
      try {
        if (source === 'binance') {
          const clean = symbol.toUpperCase();
          if (!/^[A-Z0-9]{4,20}$/.test(clean)) return json(res, 400, { ok: false, error: 'Simbol tidak valid' });
          const { bars, meta } = await binanceHistory(clean, interval);
          return json(res, 200, { ok: true, source, symbol: clean, interval, bars, meta });
        }
        if (source === 'yahoo') {
          if (!/^[A-Za-z0-9.=^-]{1,20}$/.test(symbol)) return json(res, 400, { ok: false, error: 'Simbol tidak valid' });
          const { bars, meta } = await yahooHistory(symbol, interval);
          return json(res, 200, { ok: true, source, symbol, interval, bars, meta });
        }
        return json(res, 400, { ok: false, error: 'source tidak dikenal' });
      } catch (err) {
        return json(res, 502, { ok: false, error: err?.message || 'Gagal mengambil data' });
      }
    }

    if (url.pathname === '/api/quote') {
      const symbol = (url.searchParams.get('symbol') || '').trim();
      if (!/^[A-Za-z0-9.=^-]{1,20}$/.test(symbol)) return json(res, 400, { ok: false, error: 'Simbol tidak valid' });
      try {
        const q = await yahooQuote(symbol);
        return json(res, 200, { ok: true, symbol, ...q });
      } catch (err) {
        return json(res, 502, { ok: false, error: err?.message || 'Gagal mengambil quote' });
      }
    }

    if (url.pathname === '/api/health') return json(res, 200, { ok: true, time: Date.now() });

    // Static files (hanya aset aplikasi; jangan sajikan server/test/.git/.cache/README)
    let rel = normalize(url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)).replace(/^[/\\]+/, '');
    if (rel.startsWith('..')) return json(res, 403, { ok: false, error: 'Forbidden' });
    const serveRel = rel.split('\\').join('/');
    const allowedStatic =
      serveRel === 'index.html' ||
      serveRel === 'app.js' ||
      serveRel === 'indicators.js' ||
      /^vendor\/[A-Za-z0-9._-]+$/.test(serveRel);
    if (!allowedStatic) return json(res, 404, { ok: false, error: 'Not found' });
    const file = join(root, serveRel);
    if (!file.startsWith(root)) return json(res, 403, { ok: false, error: 'Forbidden' });
    await stat(file);
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': types[extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(body);
  } catch {
    if (!res.headersSent) res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
});

// ---------- WebSocket relay Binance -> browser ----------
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch { socket.destroy(); return; }
  if (url.pathname !== '/ws') { socket.destroy(); return; }

  wss.handleUpgrade(req, socket, head, (client) => {
    const symbol = (url.searchParams.get('symbol') || '').toUpperCase();
    const interval = url.searchParams.get('interval') || '1m';
    if (!/^[A-Z0-9]{4,20}$/.test(symbol) || !BINANCE_INTERVALS.has(interval)) {
      client.close(1008, 'invalid params');
      return;
    }

    const upstream = new WebSocket(`${BINANCE_WS}/${symbol.toLowerCase()}@kline_${interval}`);
    let closed = false;
    const closeBoth = () => {
      if (closed) return;
      closed = true;
      try { upstream.terminate(); } catch {}
      try { client.close(); } catch {}
    };

    client.on('close', closeBoth);
    client.on('error', closeBoth);

    upstream.on('open', () => {
      if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify({ type: 'connected', symbol, interval }));
    });

    upstream.on('message', (data) => {
      if (client.readyState !== WebSocket.OPEN) return;
      let j;
      try { j = JSON.parse(data.toString()); } catch { return; }
      if (j.e !== 'kline' || !j.k) return;
      const k = j.k;
      client.send(JSON.stringify({
        type: 'kline',
        symbol: k.s,
        interval: k.i,
        time: Math.floor(k.t / 1000),
        open: +k.o,
        high: +k.h,
        low: +k.l,
        close: +k.c,
        volume: +k.v,
        closed: !!k.x,
      }));
    });

    upstream.on('error', () => {
      if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify({ type: 'error', message: 'Upstream Binance error' }));
      closeBoth();
    });
    upstream.on('close', () => closeBoth());
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Lightweight Charts demo: http://127.0.0.1:${port}`);
});
