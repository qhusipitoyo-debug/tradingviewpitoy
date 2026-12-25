/* global LightweightCharts */
const {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  ColorType,
  CrosshairMode,
} = LightweightCharts;

const TF_SECONDS = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '1d': 86400 };

const PAIRS = [
  {
    group: 'Crypto — Binance WebSocket (24/7)',
    items: [
      { id: 'binance|BTCUSDT', label: 'BTC/USDT', short: 'BTC/USDT', source: 'binance', symbol: 'BTCUSDT', digits: 2 },
      { id: 'binance|ETHUSDT', label: 'ETH/USDT', short: 'ETH/USDT', source: 'binance', symbol: 'ETHUSDT', digits: 2 },
      { id: 'binance|SOLUSDT', label: 'SOL/USDT', short: 'SOL/USDT', source: 'binance', symbol: 'SOLUSDT', digits: 2 },
      { id: 'binance|BNBUSDT', label: 'BNB/USDT', short: 'BNB/USDT', source: 'binance', symbol: 'BNBUSDT', digits: 2 },
      { id: 'binance|XRPUSDT', label: 'XRP/USDT', short: 'XRP/USDT', source: 'binance', symbol: 'XRPUSDT', digits: 4 },
    ],
  },
  {
    group: 'Emas (Gold)',
    items: [
      { id: 'binance|PAXGUSDT', label: 'PAXG/USDT — emas token (live 24/7)', short: 'PAXG/USDT · Emas Token', source: 'binance', symbol: 'PAXGUSDT', digits: 2 },
      { id: 'yahoo|GC=F', label: 'Gold Futures GC=F — Yahoo (jam pasar)', short: 'Gold Futures (GC=F)', source: 'yahoo', symbol: 'GC=F', digits: 2 },
    ],
  },
  {
    group: 'Forex',
    items: [
      { id: 'binance|EURUSDT', label: 'EUR/USDT — proxy EUR/USD (live 24/7)', short: 'EUR/USDT · Proxy Forex', source: 'binance', symbol: 'EURUSDT', digits: 4 },
      { id: 'yahoo|EURUSD=X', label: 'EUR/USD — spot (Yahoo, polling)', short: 'EUR/USD · Spot', source: 'yahoo', symbol: 'EURUSD=X', digits: 5 },
      { id: 'yahoo|GBPUSD=X', label: 'GBP/USD — spot (Yahoo, polling)', short: 'GBP/USD · Spot', source: 'yahoo', symbol: 'GBPUSD=X', digits: 5 },
      { id: 'yahoo|USDJPY=X', label: 'USD/JPY — spot (Yahoo, polling)', short: 'USD/JPY · Spot', source: 'yahoo', symbol: 'USDJPY=X', digits: 3 },
      { id: 'yahoo|AUDUSD=X', label: 'AUD/USD — spot (Yahoo, polling)', short: 'AUD/USD · Spot', source: 'yahoo', symbol: 'AUDUSD=X', digits: 5 },
    ],
  },
];
const ALL_PAIRS = PAIRS.flatMap((g) => g.items);

// ---------- DOM ----------
const chartEl = document.getElementById('chart');
const pairSelect = document.getElementById('pair');
const tfWrap = document.getElementById('tf');
const pairNameEl = document.getElementById('pairName');
const srcNameEl = document.getElementById('srcName');
const priceEl = document.getElementById('price');
const changeEl = document.getElementById('change');
const clockEl = document.getElementById('clock');
const badgeEl = document.getElementById('liveBadge');
const liveTextEl = document.getElementById('liveText');
const legendEl = document.getElementById('legend');
const footStatsEl = document.getElementById('footStats');

// ---------- Chart ----------
const chart = createChart(chartEl, {
  width: chartEl.clientWidth,
  height: chartEl.clientHeight,
  layout: {
    background: { type: ColorType.Solid, color: '#0e1117' },
    textColor: '#c9d1d9',
    attributionLogo: true, // memenuhi kewajiban atribusi TradingView
  },
  grid: { vertLines: { color: '#161b22' }, horzLines: { color: '#161b22' } },
  crosshair: { mode: CrosshairMode.Normal },
  rightPriceScale: { borderColor: '#21262d' },
  timeScale: { borderColor: '#21262d', timeVisible: true, secondsVisible: false },
  localization: {
    locale: 'id-ID',
    priceFormatter: (p) => p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  },
});

const candles = chart.addSeries(CandlestickSeries, {
  upColor: '#26a69a',
  downColor: '#ef5350',
  borderUpColor: '#26a69a',
  borderDownColor: '#ef5350',
  wickUpColor: '#26a69a',
  wickDownColor: '#ef5350',
});

const volumeSeries = chart.addSeries(HistogramSeries, {
  priceFormat: { type: 'volume' },
  priceScaleId: 'vol',
  lastValueVisible: false,
  priceLineVisible: false,
});
volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

const sma20Series = chart.addSeries(LineSeries, {
  color: '#f0b90b', lineWidth: 2, title: 'SMA 20', lastValueVisible: false, priceLineVisible: false,
});
const sma50Series = chart.addSeries(LineSeries, {
  color: '#58a6ff', lineWidth: 2, title: 'SMA 50', lastValueVisible: false, priceLineVisible: false,
});

// ---------- State ----------
const state = {
  pair: ALL_PAIRS[0],
  interval: '1m',
  bars: [],
  closes: [],
  sma20Map: new Map(),
  sma50Map: new Map(),
  lastCandle: null,
  meta: {},
  prevClose: null,
  changePercent: null,
  liveUpdates: 0,
  polls: 0,
  hoverTime: null,
  ready: false,
  loading: false,
  error: null,
  loadToken: 0,
  ws: null,
  wsRetryTimer: null,
  pollTimer: null,
};

// ---------- Helpers ----------
const nfCache = new Map();
function nf(digits) {
  if (!nfCache.has(digits)) {
    nfCache.set(digits, new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
  }
  return nfCache.get(digits);
}
const fmtPrice = (v, digits) => nf(digits).format(v);
const fmtVol = (v) => (v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(2) + 'K' : v.toFixed(2));
const roundTo = (v, d) => Number(v.toFixed(d));
const fmtTime = (sec) => {
  const d = new Date(sec * 1000);
  const iso = d.toISOString();
  return state.interval === '1d' ? iso.slice(0, 10) : iso.slice(0, 16).replace('T', ' ') + ' UTC';
};

function setLiveBadge(kind, text) {
  badgeEl.className = 'badge' + (kind ? ' ' + kind : '');
  liveTextEl.textContent = text;
}

function updateClock() {
  clockEl.textContent = new Date().toISOString().slice(11, 19) + ' UTC';
}
updateClock();
setInterval(updateClock, 1000);

// ---------- Picker UI ----------
for (const g of PAIRS) {
  const og = document.createElement('optgroup');
  og.label = g.group;
  for (const item of g.items) {
    const opt = document.createElement('option');
    opt.value = item.id;
    opt.textContent = item.label;
    og.appendChild(opt);
  }
  pairSelect.appendChild(og);
}
pairSelect.value = state.pair.id;
pairSelect.addEventListener('change', () => {
  const found = ALL_PAIRS.find((p) => p.id === pairSelect.value);
  if (found && found.id !== state.pair.id) {
    state.pair = found;
    loadData();
  }
});
tfWrap.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-tf]');
  if (!btn) return;
  const tf = btn.dataset.tf;
  if (tf === state.interval) return;
  state.interval = tf;
  for (const b of tfWrap.querySelectorAll('button')) b.classList.toggle('active', b.dataset.tf === tf);
  loadData();
});

// ---------- Indicator math ----------
function computeSmas(bars) {
  const s20 = [];
  const s50 = [];
  const m20 = new Map();
  const m50 = new Map();
  let sum20 = 0;
  let sum50 = 0;
  for (let i = 0; i < bars.length; i++) {
    const c = bars[i].close;
    sum20 += c;
    sum50 += c;
    if (i >= 20) sum20 -= bars[i - 20].close;
    if (i >= 50) sum50 -= bars[i - 50].close;
    if (i >= 19) {
      const v = sum20 / 20;
      s20.push({ time: bars[i].time, value: v });
      m20.set(bars[i].time, v);
    }
    if (i >= 49) {
      const v = sum50 / 50;
      s50.push({ time: bars[i].time, value: v });
      m50.set(bars[i].time, v);
    }
  }
  return { s20, s50, m20, m50 };
}

function avgLast(n) {
  const c = state.closes;
  if (c.length < n) return null;
  let s = 0;
  for (let i = c.length - n; i < c.length; i++) s += c[i];
  return s / n;
}

function updateLastSmas(time) {
  const v20 = avgLast(20);
  if (v20 != null) {
    sma20Series.update({ time, value: v20 });
    state.sma20Map.set(time, v20);
  }
  const v50 = avgLast(50);
  if (v50 != null) {
    sma50Series.update({ time, value: v50 });
    state.sma50Map.set(time, v50);
  }
}

// ---------- Rendering ----------
function renderLegend(bar) {
  if (!bar) {
    legendEl.textContent = 'arahkan kursor ke chart';
    return;
  }
  const cls = bar.close >= bar.open ? 'up' : 'down';
  const d = state.pair.digits;
  const s20 = state.sma20Map.get(bar.time);
  const s50 = state.sma50Map.get(bar.time);
  const showVol = state.pair.source === 'binance' || (bar.volume || 0) > 0;
  legendEl.innerHTML = `
    <span>Tgl <b>${fmtTime(bar.time)}</b></span>
    <span>O <b class="${cls}">${fmtPrice(bar.open, d)}</b></span>
    <span>H <b class="${cls}">${fmtPrice(bar.high, d)}</b></span>
    <span>L <b class="${cls}">${fmtPrice(bar.low, d)}</b></span>
    <span>C <b class="${cls}">${fmtPrice(bar.close, d)}</b></span>
    ${showVol ? `<span>Vol <b>${fmtVol(bar.volume || 0)}</b></span>` : ''}
    ${s20 != null ? `<span>SMA20 <b style="color:#f0b90b">${fmtPrice(s20, d)}</b></span>` : ''}
    ${s50 != null ? `<span>SMA50 <b style="color:#58a6ff">${fmtPrice(s50, d)}</b></span>` : ''}
  `;
}

function renderLiveLegend() {
  if (state.hoverTime != null) return;
  renderLegend(state.lastCandle);
}

function updateTicker() {
  const bar = state.lastCandle;
  if (!bar) return;
  const d = state.pair.digits;
  priceEl.textContent = fmtPrice(bar.close, d);
  priceEl.className = '';
  changeEl.className = '';
  if (state.changePercent != null && Number.isFinite(state.changePercent)) {
    const up = state.changePercent >= 0;
    changeEl.textContent = `${up ? '+' : ''}${state.changePercent.toFixed(2)}%`;
    changeEl.className = up ? 'up' : 'down';
    priceEl.className = up ? 'up' : 'down';
  } else {
    changeEl.textContent = '';
  }
}

function updateFoot() {
  const src = state.pair.source === 'binance' ? 'WebSocket realtime' : 'polling Yahoo 5 dtk';
  footStatsEl.textContent = `${state.bars.length} bar · ${src} · ${state.liveUpdates} update candle · ${state.polls} poll`;
}

// ---------- Bar updates ----------
function upsertBar(bar, volume) {
  const bars = state.bars;
  const closes = state.closes;
  const last = bars.at(-1);
  let changed = false;

  if (!last || bar.time > last.time) {
    bars.push(bar);
    closes.push(bar.close);
    changed = true;
  } else if (bar.time === last.time) {
    changed =
      bar.open !== last.open ||
      bar.high !== last.high ||
      bar.low !== last.low ||
      bar.close !== last.close ||
      (volume != null && volume !== last.volume);
    bars[bars.length - 1] = bar;
    closes[closes.length - 1] = bar.close;
  } else {
    return false; // data lebih lama dari candle terakhir: abaikan
  }

  if (volume != null) bar.volume = volume;
  if (!changed) return false;

  candles.update(bar);
  if (volume != null) {
    volumeSeries.update({
      time: bar.time,
      value: volume,
      color: bar.close >= bar.open ? 'rgba(38, 166, 154, 0.45)' : 'rgba(239, 83, 80, 0.45)',
    });
  }
  state.lastCandle = { ...bar };
  updateLastSmas(bar.time);
  return true;
}

function applyKline(msg) {
  const bar = {
    time: msg.time,
    open: msg.open,
    high: msg.high,
    low: msg.low,
    close: msg.close,
    volume: msg.volume,
  };
  return { changed: upsertBar(bar, msg.volume), bar };
}

function applyYahooQuote(q) {
  const cfg = state.pair;
  const price = roundTo(q.price, cfg.digits + 1);
  const step = TF_SECONDS[state.interval];
  const mt = q.marketTime || Math.floor(Date.now() / 1000);
  const t = Math.floor(mt / step) * step;
  const last = state.bars.at(-1);
  if (!last) return false;

  let bar;
  if (t > last.time) {
    bar = { time: t, open: last.close, high: Math.max(last.close, price), low: Math.min(last.close, price), close: price, volume: 0 };
  } else if (t === last.time) {
    bar = { time: t, open: last.open, high: Math.max(last.high, price), low: Math.min(last.low, price), close: price, volume: 0 };
  } else {
    // Quote pasar lebih lama dari candle terakhir (pasar tutup / data tertunda).
    return false;
  }

  if (q.previousClose) state.prevClose = q.previousClose;
  if (state.prevClose) state.changePercent = (price / state.prevClose - 1) * 100;
  return upsertBar(bar, null);
}

// ---------- Live streams ----------
function stopStreams() {
  clearTimeout(state.wsRetryTimer);
  clearTimeout(state.pollTimer);
  state.wsRetryTimer = null;
  state.pollTimer = null;
  if (state.ws) {
    const ws = state.ws;
    state.ws = null;
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
    try { ws.close(); } catch {}
  }
}

function startWs(token) {
  const cfg = state.pair;
  if (token !== state.loadToken || cfg.source !== 'binance') return;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws?symbol=${cfg.symbol}&interval=${state.interval}`);
  state.ws = ws;

  ws.onopen = () => {
    if (token !== state.loadToken) return;
    setLiveBadge('live', 'LIVE · WebSocket');
  };
  ws.onmessage = (ev) => {
    if (token !== state.loadToken) return;
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type !== 'kline' || msg.interval !== state.interval) return;
    const { changed } = applyKline(msg);
    if (!changed) return;
    state.liveUpdates++;
    updateTicker();
    renderLiveLegend();
    updateFoot();
  };
  ws.onclose = () => {
    if (token !== state.loadToken) return;
    setLiveBadge('warn', 'reconnecting…');
    state.wsRetryTimer = setTimeout(() => startWs(token), 1500);
  };
  ws.onerror = () => { /* penanganan di onclose */ };
}

function startPolling(token) {
  const tick = async () => {
    if (token !== state.loadToken || state.pair.source !== 'yahoo') return;
    try {
      const res = await fetch(`/api/quote?symbol=${encodeURIComponent(state.pair.symbol)}&_=${Date.now()}`);
      const q = await res.json();
      if (token !== state.loadToken) return;
      if (!res.ok || !q.ok) throw new Error(q.error || 'HTTP ' + res.status);
      state.polls++;
      const changed = applyYahooQuote(q);
      if (changed) {
        state.liveUpdates++;
        updateTicker();
        renderLiveLegend();
      }
      const mt = q.marketTime ? new Date(q.marketTime * 1000).toISOString().slice(11, 19) + ' UTC' : '—';
      setLiveBadge('poll', 'POLL 5 dtk · quote ' + mt);
      updateFoot();
    } catch {
      if (token === state.loadToken) setLiveBadge('warn', 'polling gagal — retry');
    } finally {
      if (token === state.loadToken) state.pollTimer = setTimeout(tick, 5000);
    }
  };
  tick();
}

// ---------- Data loading ----------
async function loadData() {
  const token = ++state.loadToken;
  stopStreams();

  const cfg = state.pair;
  state.loading = true;
  state.ready = false;
  state.error = null;
  state.hoverTime = null;
  state.liveUpdates = 0;
  state.polls = 0;
  state.lastCandle = null;
  state.changePercent = null;
  state.prevClose = null;

  pairNameEl.textContent = cfg.short;
  srcNameEl.textContent =
    cfg.source === 'binance' ? 'Binance WebSocket · realtime 24/7' : 'Yahoo Finance · polling 5 dtk (mengikuti jam pasar)';
  setLiveBadge('', 'memuat data…');
  legendEl.textContent = 'memuat data…';
  priceEl.textContent = '—';
  priceEl.className = '';
  changeEl.textContent = '';
  changeEl.className = '';
  updateFoot();

  chart.applyOptions({
    localization: {
      locale: 'id-ID',
      priceFormatter: (p) => fmtPrice(p, cfg.digits),
    },
  });

  try {
    const url = `/api/history?source=${cfg.source}&symbol=${encodeURIComponent(cfg.symbol)}&interval=${state.interval}&_=${Date.now()}`;
    const res = await fetch(url);
    const j = await res.json();
    if (token !== state.loadToken) return;
    if (!res.ok || !j.ok) throw new Error(j.error || 'HTTP ' + res.status);

    const bars = j.bars.map((b) => ({
      time: Number(b.time),
      open: Number(b.open),
      high: Number(b.high),
      low: Number(b.low),
      close: Number(b.close),
      volume: Number(b.volume || 0),
    }));
    if (!bars.length) throw new Error('Data kosong');

    state.bars = bars;
    state.closes = bars.map((b) => b.close);
    state.meta = j.meta || {};
    state.prevClose = state.meta.previousClose ?? bars[0].open ?? null;
    state.changePercent = state.meta.changePercent ?? null;
    state.lastCandle = { ...bars.at(-1) };

    const { s20, s50, m20, m50 } = computeSmas(bars);
    state.sma20Map = m20;
    state.sma50Map = m50;

    candles.setData(bars);
    volumeSeries.applyOptions({ visible: cfg.source === 'binance' });
    volumeSeries.setData(
      cfg.source === 'binance'
        ? bars.map((b) => ({
            time: b.time,
            value: b.volume,
            color: b.close >= b.open ? 'rgba(38, 166, 154, 0.45)' : 'rgba(239, 83, 80, 0.45)',
          }))
        : []
    );
    sma20Series.setData(s20);
    sma50Series.setData(s50);
    chart.timeScale().fitContent();

    state.loading = false;
    state.ready = true;
    window.__chartReady = true;

    updateTicker();
    renderLiveLegend();
    updateFoot();

    if (cfg.source === 'binance') {
      setLiveBadge('', 'menyambung WebSocket…');
      startWs(token);
    } else {
      setLiveBadge('poll', 'polling Yahoo…');
      startPolling(token);
    }
  } catch (err) {
    if (token !== state.loadToken) return;
    state.loading = false;
    state.ready = false;
    state.error = err?.message || 'Gagal memuat data';
    setLiveBadge('warn', 'gagal memuat');
    legendEl.textContent = 'Gagal memuat data: ' + state.error;
    console.warn('loadData:', state.error);
  }
}

// ---------- Crosshair ----------
chart.subscribeCrosshairMove((param) => {
  if (!param.time) {
    state.hoverTime = null;
    renderLiveLegend();
    return;
  }
  state.hoverTime = param.time;
  const bar = state.bars.find((b) => b.time === param.time);
  if (bar) renderLegend(bar);
});

new ResizeObserver(() => {
  chart.applyOptions({ width: chartEl.clientWidth, height: chartEl.clientHeight });
}).observe(chartEl);

// ---------- Debug hook (untuk tes) ----------
window.__chart = chart;
window.__debug = () => ({
  pair: state.pair.id,
  symbol: state.pair.symbol,
  short: state.pair.short,
  source: state.pair.source,
  interval: state.interval,
  ready: state.ready,
  loading: state.loading,
  error: state.error,
  bars: state.bars.length,
  updates: state.liveUpdates,
  polls: state.polls,
  lastCandle: state.lastCandle ? { ...state.lastCandle } : null,
  liveText: liveTextEl.textContent,
  priceText: priceEl.textContent,
  legendText: legendEl.textContent.replace(/\s+/g, ' ').trim().slice(0, 120),
});

loadData();
