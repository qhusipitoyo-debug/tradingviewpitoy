/* global LightweightCharts */
const {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  ColorType,
  CrosshairMode,
  createSeriesMarkers,
} = LightweightCharts;

const TF_SECONDS = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '1d': 86400 };
const BINANCE_API = 'https://data-api.binance.vision';
const BINANCE_WS = 'wss://data-stream.binance.vision/ws';
// Batas bar historis: mode server memakai limit yang sama di server.mjs.
// 300 bar cukup untuk indikator dengan lookback panjang (BandExpand sqzLook 120 + BB 20).
const DIRECT_LIMIT = { '1m': 300, '5m': 300, '15m': 300, '1h': 300, '1d': 365 };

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
const indicatorSelect = document.getElementById('indicator');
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
const footSourcesEl = document.getElementById('footSources');
const indicatorInfoEl = document.getElementById('indicatorInfo');
const tradePanelEl = document.getElementById('tradePanel');
const tradeSideEl = document.getElementById('tradeSide');
const tradeStatusEl = document.getElementById('tradeStatus');
const tradeEntryEl = document.getElementById('tradeEntry');
const tradeTpEl = document.getElementById('tradeTp');
const tradeSlEl = document.getElementById('tradeSl');
const tradeRREl = document.getElementById('tradeRR');
const tradeExpiryEl = document.getElementById('tradeExpiry');
const tradeLeftEl = document.getElementById('tradeLeft');
const tradeLockEl = document.getElementById('tradeLock');
const tradeRuleEl = document.getElementById('tradeRule');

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

// Plugin marker pada seri candle (dipakai indikator yang memberi sinyal Buy/Sell/Expand).
const seriesMarkers = createSeriesMarkers(candles, []);

// ---------- State ----------
const state = {
  pair: ALL_PAIRS[0],
  interval: '1m',
  indicator: 'sma',
  dataMode: 'detecting', // 'server' | 'direct'
  bars: [],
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
  indValues: [],
  markerCount: 0,
  trade: null,
  tradeSig: null,
};

// Seri-seri indikator yang sedang terpasang di chart.
const indicatorSlots = [];
// Garis harga Entry/TP/SL posisi terakhir pada seri candle.
const tradeLines = [];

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

// ---------- Hitung mundur candle aktif (mengikuti timeframe terpilih) ----------
const candleTimerEl = document.getElementById('candleTimer');
const candleTimerTextEl = document.getElementById('candleTimerText');

function fmtCountdown(totalSec) {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p2 = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${p2(m)}:${p2(sec)}` : `${p2(m)}:${p2(sec)}`;
}

function updateCandleTimer() {
  if (!candleTimerEl || !candleTimerTextEl) return;
  const step = TF_SECONDS[state.interval] || 60;
  const now = Math.floor(Date.now() / 1000);
  const closeAt = (Math.floor(now / step) + 1) * step;
  const remaining = closeAt - now;
  candleTimerTextEl.textContent = `Candle tutup ${fmtCountdown(remaining)}`;
  candleTimerEl.classList.toggle('soon', remaining <= 10);
  candleTimerEl.title =
    `Timeframe ${state.interval} · candle berikutnya ditutup ` +
    `${new Date(closeAt * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC (sisa ${fmtCountdown(remaining)})`;
}
updateCandleTimer();
setInterval(updateCandleTimer, 500);

// ---------- Mode data (server vs statis/GitHub Pages) ----------
async function detectDataMode() {
  // GitHub Pages selalu statis: langsung pakai mode direct tanpa memancing 404 /api/health.
  if (location.hostname.endsWith('.github.io') || location.hostname.endsWith('.githubusercontent.io')) {
    return 'direct';
  }
  try {
    const res = await fetch(new URL('api/health', location.href), {
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    });
    if (res.ok) {
      const j = await res.json().catch(() => null);
      if (j && j.ok === true) return 'server';
    }
  } catch { /* tidak ada server lokal (mis. GitHub Pages) */ }
  return 'direct';
}

function applyModeUI() {
  if (state.dataMode === 'direct') {
    footSourcesEl.innerHTML =
      'Data: Binance langsung (crypto, token emas, proxy forex) · WebSocket realtime 24/7 · mode statis tanpa server · ' +
      '<a href="https://www.tradingview.com/" target="_blank" rel="noopener">TradingView</a>';
  } else {
    footSourcesEl.innerHTML =
      'Data: Binance (crypto &amp; token emas, WebSocket realtime) · Yahoo Finance (forex spot &amp; gold futures, polling 5 dtk) · ' +
      '<a href="https://www.tradingview.com/" target="_blank" rel="noopener">TradingView</a>';
  }
}

// ---------- Picker UI ----------
function visiblePairGroups() {
  // Mode statis (GitHub Pages) tidak bisa memanggil Yahoo (CORS), jadi hanya pair Binance yang tampil.
  return PAIRS.map((g) => ({
    group: g.group,
    items: g.items.filter((p) => state.dataMode === 'server' || p.source === 'binance'),
  })).filter((g) => g.items.length);
}

function buildPairPicker() {
  const groups = visiblePairGroups();
  const allowed = groups.flatMap((g) => g.items);
  if (!allowed.some((p) => p.id === state.pair.id)) state.pair = allowed[0] || ALL_PAIRS[0];

  pairSelect.innerHTML = '';
  for (const g of groups) {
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
}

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

// ---------- Picker indikator ----------
const indModes = (window.TO_INDICATORS && window.TO_INDICATORS.MODES) || [];
function buildIndicatorPicker() {
  const groups = new Map();
  for (const m of indModes) {
    const key = m.group || 'Indikator';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }
  indicatorSelect.innerHTML = '';
  for (const [groupName, modes] of groups) {
    const og = document.createElement('optgroup');
    og.label = groupName;
    for (const m of modes) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      og.appendChild(opt);
    }
    indicatorSelect.appendChild(og);
  }
  indicatorSelect.value = state.indicator;
  indicatorSelect.addEventListener('change', () => {
    state.indicator = indicatorSelect.value;
    setupIndicator();
  });
}

function updateIndicatorInfo() {
  const mode = window.TO_INDICATORS && window.TO_INDICATORS.get && window.TO_INDICATORS.get(state.indicator);
  if (!mode || !indicatorInfoEl) return;
  const ref = mode.refUrl
    ? `<a href="${mode.refUrl}" target="_blank" rel="noopener">${mode.ref}</a>`
    : mode.ref || '';
  indicatorInfoEl.innerHTML = `Indikator: <b>${mode.label}</b>${ref ? ' · ' + ref : ''}`;
}

// ---------- Panel posisi (entry Buy/Sell + TP/SL + lock/expiry) ----------
function fmtUtcStamp(sec) {
  if (!Number.isFinite(sec)) return '—';
  const d = new Date(sec * 1000);
  return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

function clearTradeLines() {
  for (const item of tradeLines) {
    try { candles.removePriceLine(item.line); } catch { /* sudah terhapus */ }
  }
  tradeLines.length = 0;
}

function buildTradeLines(trade) {
  clearTradeLines();
  const t = trade && trade.last;
  if (!t) return;
  const specs = [
    { kind: 'entry', price: t.entry, color: '#58a6ff', lineStyle: 0, lineWidth: 2, title: 'Entry' },
    { kind: 'tp', price: t.tp, color: '#26a69a', lineStyle: 2, lineWidth: 1, title: 'TP' },
    { kind: 'sl', price: t.sl, color: '#ef5350', lineStyle: 2, lineWidth: 1, title: 'SL' },
  ];
  for (const sp of specs) {
    if (!Number.isFinite(sp.price)) continue;
    const line = candles.createPriceLine({
      price: sp.price,
      color: sp.color,
      lineWidth: sp.lineWidth,
      lineStyle: sp.lineStyle,
      axisLabelVisible: true,
      title: sp.title,
    });
    tradeLines.push({ line, kind: sp.kind, title: sp.title, price: sp.price, color: sp.color });
  }
}

function renderTradePanel(trade) {
  const t = trade && trade.last;
  tradeRREl.textContent = '1:' + (trade && trade.rr != null ? trade.rr : 1.5);
  if (!t) {
    tradeSideEl.className = 'side';
    tradeSideEl.textContent = '—';
    tradeStatusEl.className = 'status muted';
    tradeStatusEl.textContent = trade
      ? `Belum ada sinyal entry pada ${state.bars.length} bar terakhir`
      : 'memuat aturan entry…';
    tradeEntryEl.textContent = '—';
    tradeTpEl.textContent = '—';
    tradeSlEl.textContent = '—';
    tradeExpiryEl.textContent = '—';
    tradeLeftEl.textContent = '';
    tradeLockEl.textContent = '';
    tradeRuleEl.textContent = trade
      ? `Aturan: ${trade.logic} · SL Swing 7 + ATR14 · TP ${trade.rr}R · expiry ${trade.expiryBars} bar`
      : '';
    return;
  }
  const d = state.pair.digits;
  const isBuy = t.side === 'buy';
  tradeSideEl.className = 'side ' + t.side;
  tradeSideEl.textContent = isBuy ? 'BUY / LONG' : 'SELL / SHORT';
  const statusMap = {
    active: ['AKTIF · entry terkunci', ''],
    tp: ['TP TERCAPAI', 'up'],
    sl: ['SL KENA', 'down'],
    expired: ['EXPIRED (masa berlaku habis)', 'muted'],
  };
  const st = statusMap[t.status] || [String(t.status).toUpperCase(), 'muted'];
  tradeStatusEl.className = 'status ' + st[1];
  tradeStatusEl.textContent = st[0];
  tradeEntryEl.textContent = fmtPrice(t.entry, d);
  tradeTpEl.textContent = fmtPrice(t.tp, d);
  tradeSlEl.textContent = fmtPrice(t.sl, d);
  tradeExpiryEl.textContent = fmtUtcStamp(t.expiryTime);
  if (t.status === 'active') {
    tradeLeftEl.textContent = `sisa ${t.barsLeft} bar · berjalan ${t.barsHeld} bar`;
    tradeLockEl.textContent = '🔒 Entry terkunci sampai TP/SL/expiry';
  } else {
    const pnl = t.pnlPct != null ? `${t.pnlPct >= 0 ? '+' : ''}${t.pnlPct.toFixed(2)}%` : '—';
    tradeLeftEl.textContent = `${t.barsHeld} bar · exit ${fmtPrice(t.exitPrice, d)} @ ${fmtUtcStamp(t.exitTime)} · PnL ${pnl}`;
    tradeLockEl.textContent = t.status === 'expired' ? '⏱ Entry kedaluwarsa' : '✓ Posisi ditutup';
  }
  tradeRuleEl.textContent = `Aturan: ${trade.logic} · SL ${t.stopSource || '-'} · TP ${t.rr}R · expiry ${t.expiryBars} bar (${trade.expiryNote || '-'})`;
  tradeRuleEl.title = trade.entryBasis ? `Basis entry: ${trade.entryBasis}` : '';
}

function applyTrade(trade) {
  state.trade = trade || null;
  const t = trade && trade.last;
  const total = trade && trade.stats ? trade.stats.total : trade && trade.history ? trade.history.length : 0;
  const sig = t
    ? [t.id, t.entryTime, t.side, t.status, t.entry, t.tp, t.sl, t.exitTime, t.exitPrice, t.barsLeft, t.barsHeld, total, state.pair.digits, state.indicator].join('|')
    : `none|${state.indicator}|${state.bars.length}|${state.pair.digits}`;
  if (sig === state.tradeSig) return;
  state.tradeSig = sig;
  renderTradePanel(trade);
  buildTradeLines(trade);
}

function resetTradeUI() {
  state.trade = null;
  state.tradeSig = null;
  clearTradeLines();
  renderTradePanel(null);
}

function compactTrade(t) {
  if (!t) return null;
  return {
    id: t.id,
    side: t.side,
    status: t.status,
    locked: t.locked,
    entry: t.entry,
    sl: t.sl,
    tp: t.tp,
    risk: t.risk,
    rr: t.rr,
    stopSource: t.stopSource,
    entryIndex: t.entryIndex,
    entryTime: t.entryTime,
    expiryBars: t.expiryBars,
    expiryIndex: t.expiryIndex,
    expiryTime: t.expiryTime,
    exitPrice: t.exitPrice,
    exitIndex: t.exitIndex,
    exitTime: t.exitTime,
    exitReason: t.exitReason,
    barsHeld: t.barsHeld,
    barsLeft: t.barsLeft,
    pnlPct: t.pnlPct,
  };
}

// ---------- Indikator (engine dari ./indicators.js) ----------
function computeIndicatorResult() {
  const eng = window.TO_INDICATORS;
  if (!eng || typeof eng.compute !== 'function') return { series: [], markers: [], trade: null };
  return eng.compute(state.indicator, state.bars, { tfSeconds: TF_SECONDS[state.interval] });
}

function clearIndicator() {
  for (const slot of indicatorSlots) {
    try { chart.removeSeries(slot.api); } catch { /* sudah terhapus */ }
  }
  indicatorSlots.length = 0;
  try { seriesMarkers.setMarkers([]); } catch { /* abaikan */ }
  clearTradeLines();
  state.trade = null;
  state.tradeSig = null;
  state.indValues = [];
  state.markerCount = 0;

  // Pane kosong otomatis dibersihkan LWC; pastikan tidak ada pane oscillator tersisa.
  let guard = 0;
  while (chart.panes().length > 1 && guard++ < 8) {
    try { chart.removePane(chart.panes().length - 1); } catch { break; }
  }
}

function buildIndicatorSeries(result) {
  state.indValues = [];
  state.markerCount = (result.markers || []).length;

  for (const spec of result.series || []) {
    const pane = spec.pane || 0;
    const isHistogram = spec.type === 'histogram';
    const isDots = spec.type === 'dots';
    const def = isHistogram ? HistogramSeries : LineSeries;
    const opts = {
      color: spec.color,
      title: spec.title || '',
      lastValueVisible: false,
      priceLineVisible: false,
    };
    if (isHistogram) {
      opts.base = 0;
    } else {
      opts.lineWidth = spec.lineWidth || 2;
      if (isDots) {
        opts.lineVisible = false;
        opts.pointMarkersVisible = true;
        opts.pointMarkersRadius = 3;
      }
    }

    const api = chart.addSeries(def, opts, pane);
    for (const pl of spec.priceLines || []) {
      api.createPriceLine({
        price: pl.price,
        color: pl.color,
        lineWidth: 1,
        lineStyle: 2, // dashed
        axisLabelVisible: true,
        title: '',
      });
    }
    api.setData(spec.data || []);
    indicatorSlots.push({ api, spec });

    if (spec.legendLabel) {
      const map = new Map();
      for (const p of spec.data || []) map.set(p.time, p.value);
      state.indValues.push({
        label: spec.legendLabel,
        color: spec.legendColor || spec.color,
        digits: spec.legendDigits != null ? spec.legendDigits : state.pair.digits,
        map,
      });
    }
  }

  // Beri ruang lebih besar untuk pane harga, pane oscillator ~32%.
  const panes = chart.panes();
  if (panes.length > 1) {
    try {
      panes[0].setStretchFactor(0.68);
      panes[1].setStretchFactor(0.32);
    } catch { /* opsional */ }
  }
  try { seriesMarkers.setMarkers(result.markers || []); } catch { /* abaikan */ }
}

// Terapkan hasil indikator ke seri yang sudah ada (realtime/tick) tanpa membuat ulang seri.
function applyIndicatorData(result) {
  const specs = result.series || [];
  const sameShape =
    specs.length === indicatorSlots.length &&
    specs.every((sp, i) => {
      const ex = indicatorSlots[i];
      return (
        ex &&
        ex.spec.type === sp.type &&
        (ex.spec.pane || 0) === (sp.pane || 0) &&
        ex.spec.title === sp.title
      );
    });

  if (!sameShape) {
    clearIndicator();
    buildIndicatorSeries(result);
    applyTrade(result.trade);
    return;
  }

  state.indValues = [];
  for (let i = 0; i < specs.length; i++) {
    const sp = specs[i];
    const slot = indicatorSlots[i];
    slot.spec = sp;
    slot.api.setData(sp.data || []);
    if (sp.legendLabel) {
      const map = new Map();
      for (const p of sp.data || []) map.set(p.time, p.value);
      state.indValues.push({
        label: sp.legendLabel,
        color: sp.legendColor || sp.color,
        digits: sp.legendDigits != null ? sp.legendDigits : state.pair.digits,
        map,
      });
    }
  }
  state.markerCount = (result.markers || []).length;
  try { seriesMarkers.setMarkers(result.markers || []); } catch { /* abaikan */ }
  applyTrade(result.trade);
}

// Pasang ulang indikator dari nol (ganti mode indikator / ganti pair / timeframe).
function setupIndicator() {
  clearIndicator();
  if (!state.bars.length) {
    updateIndicatorInfo();
    renderTradePanel(null);
    return;
  }
  const result = computeIndicatorResult();
  buildIndicatorSeries(result);
  applyTrade(result.trade);
  updateIndicatorInfo();
  renderLiveLegend();
  updateFoot();
}

// Hitung ulang indikator pada data terbaru (dipanggil tiap candle berubah).
function refreshIndicators() {
  if (!state.bars.length) return;
  applyIndicatorData(computeIndicatorResult());
}

// ---------- Rendering ----------
function renderLegend(bar) {
  if (!bar) {
    legendEl.textContent = 'arahkan kursor ke chart';
    return;
  }
  const cls = bar.close >= bar.open ? 'up' : 'down';
  const d = state.pair.digits;
  const showVol = state.pair.source === 'binance' || (bar.volume || 0) > 0;
  const indSpans = state.indValues
    .map((iv) => {
      const v = iv.map.get(bar.time);
      return v != null && Number.isFinite(v)
        ? `<span>${iv.label} <b style="color:${iv.color}">${fmtPrice(v, iv.digits)}</b></span>`
        : '';
    })
    .join('\n');
  legendEl.innerHTML = `
    <span>Tgl <b>${fmtTime(bar.time)}</b></span>
    <span>O <b class="${cls}">${fmtPrice(bar.open, d)}</b></span>
    <span>H <b class="${cls}">${fmtPrice(bar.high, d)}</b></span>
    <span>L <b class="${cls}">${fmtPrice(bar.low, d)}</b></span>
    <span>C <b class="${cls}">${fmtPrice(bar.close, d)}</b></span>
    ${showVol ? `<span>Vol <b>${fmtVol(bar.volume || 0)}</b></span>` : ''}
    ${indSpans}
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
  const src =
    state.pair.source === 'binance'
      ? state.dataMode === 'direct'
        ? 'WebSocket Binance langsung'
        : 'WebSocket via server'
      : 'polling Yahoo 5 dtk';
  const mode = window.TO_INDICATORS && window.TO_INDICATORS.get ? window.TO_INDICATORS.get(state.indicator) : null;
  const indName = mode ? mode.short || mode.id : state.indicator;
  footStatsEl.textContent = `${state.bars.length} bar · ${src} · ${state.liveUpdates} update candle · ${state.polls} poll · indikator ${indName}`;
}

// ---------- Bar updates ----------
function upsertBar(bar, volume) {
  const bars = state.bars;
  const last = bars.at(-1);
  let changed = false;

  if (!last || bar.time > last.time) {
    bars.push(bar);
    changed = true;
  } else if (bar.time === last.time) {
    changed =
      bar.open !== last.open ||
      bar.high !== last.high ||
      bar.low !== last.low ||
      bar.close !== last.close ||
      (volume != null && volume !== last.volume);
    bars[bars.length - 1] = bar;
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
  refreshIndicators();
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

function wsUrlFor(cfg) {
  if (state.dataMode === 'direct') {
    // Koneksi langsung ke WebSocket publik Binance (tanpa server relay).
    return `${BINANCE_WS}/${cfg.symbol.toLowerCase()}@kline_${state.interval}`;
  }
  const u = new URL('ws', location.href);
  u.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  u.searchParams.set('symbol', cfg.symbol);
  u.searchParams.set('interval', state.interval);
  return u.toString();
}

function parseWsMessage(raw) {
  if (state.dataMode === 'direct') {
    // Payload mentah Binance: { e:'kline', k:{ t,o,h,l,c,v,i,x } }
    if (!raw || raw.e !== 'kline' || !raw.k || raw.k.i !== state.interval) return null;
    const k = raw.k;
    return {
      type: 'kline',
      interval: k.i,
      time: Math.floor(k.t / 1000),
      open: +k.o,
      high: +k.h,
      low: +k.l,
      close: +k.c,
      volume: +k.v,
      closed: !!k.x,
    };
  }
  if (!raw || raw.type !== 'kline' || raw.interval !== state.interval) return null;
  return raw;
}

function startWs(token) {
  const cfg = state.pair;
  if (token !== state.loadToken || cfg.source !== 'binance') return;

  let ws;
  try {
    ws = new WebSocket(wsUrlFor(cfg));
  } catch {
    setLiveBadge('warn', 'reconnecting…');
    state.wsRetryTimer = setTimeout(() => startWs(token), 1500);
    return;
  }
  state.ws = ws;

  ws.onopen = () => {
    if (token !== state.loadToken) return;
    setLiveBadge('live', state.dataMode === 'direct' ? 'LIVE · WebSocket (direct)' : 'LIVE · WebSocket');
  };
  ws.onmessage = (ev) => {
    if (token !== state.loadToken) return;
    let raw;
    try { raw = JSON.parse(ev.data); } catch { return; }
    const msg = parseWsMessage(raw);
    if (!msg) return;
    const { changed } = applyKline(msg);
    if (!changed) return;
    state.liveUpdates++;
    updateTicker();
    renderLiveLegend();
    updateFoot();
  };
  ws.onclose = () => {
    if (token !== state.loadToken) return;
    if (state.ws !== ws) return;
    setLiveBadge('warn', 'reconnecting…');
    state.wsRetryTimer = setTimeout(() => startWs(token), 1500);
  };
  ws.onerror = () => { /* penanganan di onclose */ };
}

function startPolling(token) {
  const tick = async () => {
    if (token !== state.loadToken || state.pair.source !== 'yahoo') return;
    try {
      const u = new URL('api/quote', location.href);
      u.searchParams.set('symbol', state.pair.symbol);
      u.searchParams.set('_', String(Date.now()));
      const res = await fetch(u, { cache: 'no-store' });
      const q = await res.json();
      if (token !== state.loadToken) return;
      if (!res.ok || !q.ok) throw new Error(q.error || 'HTTP ' + res.status);
      state.polls++;
      const changed = applyYahooQuote(q);
      if (changed) {
        state.liveUpdates++;
        updateTicker();
        renderLiveLegend();
        updateFoot();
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
async function fetchHistory(cfg, token) {
  if (state.dataMode === 'direct') {
    if (cfg.source !== 'binance') {
      throw new Error('Mode statis hanya mendukung data Binance (pair Yahoo butuh server proxy)');
    }
    const limit = DIRECT_LIMIT[state.interval] || 300;
    const res = await fetch(
      `${BINANCE_API}/api/v3/klines?symbol=${encodeURIComponent(cfg.symbol)}&interval=${state.interval}&limit=${limit}`,
      { cache: 'no-store' }
    );
    if (token !== state.loadToken) return null;
    if (!res.ok) throw new Error('Binance HTTP ' + res.status);
    const klines = await res.json();
    if (token !== state.loadToken) return null;
    if (!Array.isArray(klines) || !klines.length) throw new Error('Data Binance kosong');
    const bars = klines.map((k) => ({
      time: Math.floor(k[0] / 1000),
      open: +k[1],
      high: +k[2],
      low: +k[3],
      close: +k[4],
      volume: +k[5],
    }));

    let changePercent = null;
    try {
      const tr = await fetch(`${BINANCE_API}/api/v3/ticker/24hr?symbol=${encodeURIComponent(cfg.symbol)}`, { cache: 'no-store' });
      if (tr.ok) {
        const t = await tr.json();
        if (t && Number.isFinite(+t.priceChangePercent)) changePercent = +t.priceChangePercent;
      }
    } catch { /* ticker opsional */ }
    if (token !== state.loadToken) return null;

    return {
      bars,
      meta: { lastPrice: bars.at(-1).close, changePercent, currency: 'USDT', timezone: 'UTC' },
    };
  }

  // Mode server: gunakan endpoint /api/history (Binance & Yahoo).
  const u = new URL('api/history', location.href);
  u.searchParams.set('source', cfg.source);
  u.searchParams.set('symbol', cfg.symbol);
  u.searchParams.set('interval', state.interval);
  u.searchParams.set('_', String(Date.now()));
  const res = await fetch(u, { cache: 'no-store' });
  const j = await res.json().catch(() => null);
  if (token !== state.loadToken) return null;
  if (!res.ok || !j || !j.ok) throw new Error(j?.error || 'HTTP ' + res.status);

  const bars = (j.bars || []).map((b) => ({
    time: Number(b.time),
    open: Number(b.open),
    high: Number(b.high),
    low: Number(b.low),
    close: Number(b.close),
    volume: Number(b.volume || 0),
  }));
  if (!bars.length) throw new Error('Data kosong');
  return { bars, meta: j.meta || {} };
}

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
  resetTradeUI();

  pairNameEl.textContent = cfg.short;
  const direct = state.dataMode === 'direct';
  srcNameEl.textContent =
    cfg.source === 'binance'
      ? `Binance WebSocket · realtime 24/7${direct ? ' · mode statis (langsung)' : ''}`
      : 'Yahoo Finance · polling 5 dtk (mengikuti jam pasar)';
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
    const data = await fetchHistory(cfg, token);
    if (!data || token !== state.loadToken) return;
    const { bars, meta } = data;

    state.bars = bars;
    state.meta = meta;
    state.prevClose = meta.previousClose ?? bars[0].open ?? null;
    state.changePercent = meta.changePercent ?? null;
    state.lastCandle = { ...bars.at(-1) };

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
    chart.timeScale().fitContent();

    setupIndicator();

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
window.__debug = () => {
  const mode = window.TO_INDICATORS && window.TO_INDICATORS.get ? window.TO_INDICATORS.get(state.indicator) : null;
  const panes = chart.panes();
  const lastTime = state.lastCandle ? state.lastCandle.time : null;
  return {
    pair: state.pair.id,
    symbol: state.pair.symbol,
    short: state.pair.short,
    source: state.pair.source,
    interval: state.interval,
    dataMode: state.dataMode,
    ready: state.ready,
    loading: state.loading,
    error: state.error,
    bars: state.bars.length,
    updates: state.liveUpdates,
    polls: state.polls,
    lastCandle: state.lastCandle ? { ...state.lastCandle } : null,
    liveText: liveTextEl.textContent,
    priceText: priceEl.textContent,
    legendText: legendEl.textContent.replace(/\s+/g, ' ').trim().slice(0, 200),
    indicator: state.indicator,
    indicatorLabel: mode ? mode.label : state.indicator,
    panes: panes.length,
    paneHeights: panes.map((_, i) => {
      try { return chart.paneSize(i).height; } catch { return null; }
    }),
    markerCount: state.markerCount,
    indicatorSeries: indicatorSlots.map((s) => ({
      title: s.spec.title,
      type: s.spec.type,
      pane: s.spec.pane || 0,
      points: (s.spec.data || []).length,
    })),
    indicatorValues: state.indValues.map((iv) => ({
      label: iv.label,
      color: iv.color,
      value: lastTime != null ? iv.map.get(lastTime) ?? null : null,
    })),
    trade: state.trade
      ? {
          logic: state.trade.logic,
          entryBasis: state.trade.entryBasis,
          expiryNote: state.trade.expiryNote,
          expiryBars: state.trade.expiryBars,
          rr: state.trade.rr,
          active: compactTrade(state.trade.active),
          last: compactTrade(state.trade.last),
          stats: state.trade.stats,
          history: (state.trade.history || []).slice(-12).map(compactTrade),
        }
      : null,
    tradeLevels: tradeLines.map((l) => ({ kind: l.kind, title: l.title, price: l.price, color: l.color })),
    tradePanelText: tradePanelEl ? tradePanelEl.textContent.replace(/\s+/g, ' ').trim() : '',
    tradeRuleText: tradeRuleEl ? tradeRuleEl.textContent.replace(/\s+/g, ' ').trim() : '',
  };
};

// ---------- Init ----------
async function init() {
  buildIndicatorPicker();
  state.dataMode = await detectDataMode();
  applyModeUI();
  buildPairPicker();
  loadData();
}
init();
