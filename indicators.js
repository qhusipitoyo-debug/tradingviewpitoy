/*
 * Mode indikator — port JavaScript dari kumpulan Pine Script di
 * https://github.com/TraderOracle/TradingView
 *
 * Setiap mode menerima array bar {time, open, high, low, close, volume} dan
 * mengembalikan { series: [...], markers: [...] } yang dirender oleh app.js
 * di Lightweight Charts (pane 0 = overlay harga, pane 1 = oscillator).
 */
(function () {
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

  // ---------- Helper matematika (setara fungsi Pine) ----------
  function smaArr(vals, len) {
    const out = new Array(vals.length).fill(null);
    let sum = 0;
    for (let i = 0; i < vals.length; i++) {
      sum += vals[i];
      if (i >= len) sum -= vals[i - len];
      if (i >= len - 1) out[i] = sum / len;
    }
    return out;
  }

  function emaArr(vals, len) {
    const out = new Array(vals.length).fill(null);
    if (!vals.length) return out;
    const k = 2 / (len + 1);
    let prev = vals[0];
    out[0] = prev;
    for (let i = 1; i < vals.length; i++) {
      prev = vals[i] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }

  function rmaArr(vals, len) {
    const out = new Array(vals.length).fill(null);
    if (vals.length < len || len < 1) return out;
    let sum = 0;
    for (let i = 0; i < len; i++) sum += vals[i];
    let prev = sum / len;
    out[len - 1] = prev;
    for (let i = len; i < vals.length; i++) {
      prev = (prev * (len - 1) + vals[i]) / len;
      out[i] = prev;
    }
    return out;
  }

  function stdevArr(vals, len) {
    const out = new Array(vals.length).fill(null);
    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < vals.length; i++) {
      sum += vals[i];
      sumSq += vals[i] * vals[i];
      if (i >= len) {
        sum -= vals[i - len];
        sumSq -= vals[i - len] * vals[i - len];
      }
      if (i >= len - 1) {
        const mean = sum / len;
        out[i] = Math.sqrt(Math.max(0, sumSq / len - mean * mean));
      }
    }
    return out;
  }

  function meanDevArr(vals, len) {
    const out = new Array(vals.length).fill(null);
    for (let i = len - 1; i < vals.length; i++) {
      let sum = 0;
      for (let j = i - len + 1; j <= i; j++) sum += vals[j];
      const mean = sum / len;
      let dev = 0;
      for (let j = i - len + 1; j <= i; j++) dev += Math.abs(vals[j] - mean);
      out[i] = dev / len;
    }
    return out;
  }

  function highestArr(vals, len) {
    const out = new Array(vals.length).fill(null);
    for (let i = len - 1; i < vals.length; i++) {
      let hi = -Infinity;
      let ok = true;
      for (let j = i - len + 1; j <= i; j++) {
        if (!isNum(vals[j])) { ok = false; break; }
        if (vals[j] > hi) hi = vals[j];
      }
      if (ok) out[i] = hi;
    }
    return out;
  }

  function lowestArr(vals, len) {
    const out = new Array(vals.length).fill(null);
    for (let i = len - 1; i < vals.length; i++) {
      let lo = Infinity;
      let ok = true;
      for (let j = i - len + 1; j <= i; j++) {
        if (!isNum(vals[j])) { ok = false; break; }
        if (vals[j] < lo) lo = vals[j];
      }
      if (ok) out[i] = lo;
    }
    return out;
  }

  function rsiArr(vals, len) {
    const out = new Array(vals.length).fill(null);
    if (vals.length <= len) return out;
    let gain = 0;
    let loss = 0;
    for (let i = 1; i <= len; i++) {
      const ch = vals[i] - vals[i - 1];
      if (ch > 0) gain += ch;
      else loss -= ch;
    }
    let avgGain = gain / len;
    let avgLoss = loss / len;
    const calc = () => (avgLoss === 0 ? 100 : avgGain === 0 ? 0 : 100 - 100 / (1 + avgGain / avgLoss));
    out[len] = calc();
    for (let i = len + 1; i < vals.length; i++) {
      const ch = vals[i] - vals[i - 1];
      avgGain = (avgGain * (len - 1) + Math.max(ch, 0)) / len;
      avgLoss = (avgLoss * (len - 1) + Math.max(-ch, 0)) / len;
      out[i] = calc();
    }
    return out;
  }

  function cciArr(src, len) {
    const ma = smaArr(src, len);
    const md = meanDevArr(src, len);
    return src.map((v, i) => {
      if (!isNum(ma[i]) || !isNum(md[i]) || md[i] === 0) return null;
      return (v - ma[i]) / (0.015 * md[i]);
    });
  }

  function adxArr(bars, diLen, adxLen) {
    const n = bars.length;
    const out = new Array(n).fill(null);
    if (n < 2) return out;
    const tr = new Array(n).fill(0);
    const pdm = new Array(n).fill(0);
    const mdm = new Array(n).fill(0);
    tr[0] = bars[0].high - bars[0].low;
    for (let i = 1; i < n; i++) {
      const b = bars[i];
      const p = bars[i - 1];
      tr[i] = Math.max(b.high - b.low, Math.abs(b.high - p.close), Math.abs(b.low - p.close));
      const up = b.high - p.high;
      const down = p.low - b.low;
      pdm[i] = up > down && up > 0 ? up : 0;
      mdm[i] = down > up && down > 0 ? down : 0;
    }
    const trR = rmaArr(tr, diLen);
    const pR = rmaArr(pdm, diLen);
    const mR = rmaArr(mdm, diLen);
    const dx = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      if (!isNum(trR[i]) || trR[i] === 0 || !isNum(pR[i]) || !isNum(mR[i])) continue;
      const plus = (100 * pR[i]) / trR[i];
      const minus = (100 * mR[i]) / trR[i];
      const sum = plus + minus;
      dx[i] = (100 * Math.abs(plus - minus)) / (sum === 0 ? 1 : sum);
    }
    const start = dx.findIndex(isNum);
    if (start === -1) return out;
    const adxSlice = rmaArr(dx.slice(start), adxLen);
    for (let j = 0; j < adxSlice.length; j++) out[start + j] = adxSlice[j];
    return out;
  }

  function psarArr(bars, start, inc, max) {
    const n = bars.length;
    const out = new Array(n).fill(null);
    if (!n) return out;
    let trendUp = n > 1 ? bars[1].close >= bars[0].close : bars[0].close >= bars[0].open;
    let sar = trendUp ? bars[0].low : bars[0].high;
    let ep = trendUp ? bars[0].high : bars[0].low;
    let af = start;
    out[0] = sar;
    for (let i = 1; i < n; i++) {
      const b = bars[i];
      sar = sar + af * (ep - sar);
      if (trendUp) {
        sar = Math.min(sar, bars[i - 1].low);
        if (i >= 2) sar = Math.min(sar, bars[i - 2].low);
        if (b.low < sar) {
          trendUp = false;
          sar = ep;
          ep = b.low;
          af = start;
        } else if (b.high > ep) {
          ep = b.high;
          af = Math.min(af + inc, max);
        }
      } else {
        sar = Math.max(sar, bars[i - 1].high);
        if (i >= 2) sar = Math.max(sar, bars[i - 2].high);
        if (b.high > sar) {
          trendUp = true;
          sar = ep;
          ep = b.high;
          af = start;
        } else if (b.low < ep) {
          ep = b.low;
          af = Math.min(af + inc, max);
        }
      }
      out[i] = sar;
    }
    return out;
  }

  // ---------- Entry posisi Buy/Sell + TP/SL + entry terkunci + expiry ----------
  // Skrip Pine 7 indikator sumber tidak mendefinisikan TP/SL/expiry eksplisit.
  // Aturan turunan di bawah ditambatkan pada level indikator masing-masing dan
  // konvensi strategi TraderOracle/TradingView:
  //  - SL default: swing 7 bar ∓ ATR14 × 1.0 (TraderOracle strategies: swingLookback=7,
  //    atrPeriod=14, atrMultiplier=1.0; dipakai saat indikator tak punya level invalidasi).
  //  - TP: 1.5R dari risiko entry→SL (Green Hulk Strategy: close + 1.5 * (close - sl)).
  //  - Expiry default: 5 bar (Nebula / UltimateBuySell: signalWaitPeriod = 5),
  //    kecuali indikator punya jendela sendiri (BandExpand boxExtend=7, CCI lookback=7).
  //  - Entry terkunci: harga entry/SL/TP dibekukan pada close bar sinyal yang sudah
  //    terkonfirmasi (bar terakhir yang masih berjalan tidak dipakai membuka posisi),
  //    dan sinyal baru diabaikan selama posisi aktif sampai TP/SL/expiry.
  const SIGNAL_WAIT_BARS = 5;
  const SWING_LOOKBACK = 7;
  const ATR_PERIOD = 14;
  const ATR_MULT = 1.0;
  const RR_RATIO = 1.5;
  const EXIT_LABEL = { tp: 'TP', sl: 'SL', expired: 'Expired' };

  function atrArr(bars, len) {
    const n = bars.length;
    if (n < 2) return new Array(n).fill(null);
    const tr = new Array(n).fill(0);
    tr[0] = bars[0].high - bars[0].low;
    for (let i = 1; i < n; i++) {
      const b = bars[i];
      const p = bars[i - 1];
      tr[i] = Math.max(b.high - b.low, Math.abs(b.high - p.close), Math.abs(b.low - p.close));
    }
    return rmaArr(tr, len);
  }

  function makeTradeContext(bars) {
    return {
      atr: atrArr(bars, ATR_PERIOD),
      low7: lowestArr(bars.map((b) => b.low), SWING_LOOKBACK),
      high7: highestArr(bars.map((b) => b.high), SWING_LOOKBACK),
    };
  }

  // Level invalidasi dari indikator (mis. EMA13, PSAR, batas box) → SL, TP = 1.5R.
  function stopFromLevel(entry, level, side, stopSource) {
    if (!isNum(level) || level === entry) return null;
    if (side === 'buy') {
      if (!(level < entry)) return null;
      return { sl: level, tp: entry + RR_RATIO * (entry - level), stopSource };
    }
    if (!(level > entry)) return null;
    return { sl: level, tp: entry - RR_RATIO * (level - entry), stopSource };
  }

  // Fallback / stop default TraderOracle: swing low/high 7 bar ∓ ATR14 × 1.0.
  function swingStop(ctx, bars, i, side) {
    const atr = ctx.atr[i];
    if (!isNum(atr) || atr <= 0) return null;
    const entry = bars[i].close;
    if (side === 'buy') {
      const low = isNum(ctx.low7[i]) ? ctx.low7[i] : bars[i].low;
      const sl = low - atr * ATR_MULT;
      if (!(sl < entry)) return null;
      return { sl, tp: entry + RR_RATIO * (entry - sl), stopSource: 'Swing 7 + ATR14' };
    }
    const high = isNum(ctx.high7[i]) ? ctx.high7[i] : bars[i].high;
    const sl = high + atr * ATR_MULT;
    if (!(sl > entry)) return null;
    return { sl, tp: entry - RR_RATIO * (sl - entry), stopSource: 'Swing 7 + ATR14' };
  }

  function barStep(bars, tfSeconds) {
    if (isNum(tfSeconds) && tfSeconds > 0) return tfSeconds;
    const n = bars.length;
    if (n >= 2 && bars[n - 1].time > bars[n - 2].time) return bars[n - 1].time - bars[n - 2].time;
    return 60;
  }

  function timeAtBar(bars, k, step) {
    const n = bars.length;
    if (k < n) return bars[k].time;
    return bars[n - 1].time + (k - (n - 1)) * step;
  }

  function emptyTrade() {
    return { active: null, last: null, history: [], stats: { total: 0, tp: 0, sl: 0, expired: 0, active: 0 }, expiryBars: 0, rr: RR_RATIO };
  }

  // Simulasi posisi sekuensial:
  //  - sinyal hanya diambil dari bar terkonfirmasi (i <= n-2); bar terakhir = candle berjalan.
  //  - entry = close bar sinyal (terkunci); SL/TP dihitung sekali dari bar sinyal.
  //  - selama aktif, sinyal baru diabaikan (locked) sampai TP/SL tersentuh atau expiry.
  //  - TP/SL dicek dengan high/low bar berikutnya; bila keduanya tersentuh di bar yang
  //    sama, SL didahulukan (konservatif). Expiry dicek di awal bar ke-expiryBars.
  function simulateTrades(bars, rawSignals, cfg) {
    const n = bars.length;
    const { expiryBars, stopFn, logic, entryBasis, expiryNote, tfSeconds } = cfg;
    const trade = emptyTrade();
    trade.expiryBars = expiryBars;
    trade.logic = logic || '';
    trade.entryBasis = entryBasis || '';
    trade.expiryNote = expiryNote || '';
    if (n < 2) return trade;

    const step = barStep(bars, tfSeconds);
    const lastConfirmed = n - 2;
    const trades = [];
    let active = null;

    const closeTrade = (t, status, price, idx) => {
      t.status = status;
      t.exitPrice = price;
      t.exitIndex = idx;
      t.exitTime = bars[idx].time;
      t.exitReason = EXIT_LABEL[status];
    };

    for (let i = 0; i < n; i++) {
      const b = bars[i];
      let closedByTpSl = false;

      if (active) {
        if (i >= active.expiryIndex) {
          // Waktu berlaku habis di awal bar ke-expiryBars; entry lama dilepas.
          closeTrade(active, 'expired', b.close, i);
          active = null;
        } else if (i > active.entryIndex) {
          let hit = null;
          if (active.side === 'buy') {
            if (b.low <= active.sl) hit = { status: 'sl', price: active.sl };
            else if (b.high >= active.tp) hit = { status: 'tp', price: active.tp };
          } else if (b.high >= active.sl) {
            hit = { status: 'sl', price: active.sl };
          } else if (b.low <= active.tp) {
            hit = { status: 'tp', price: active.tp };
          }
          if (hit) {
            closeTrade(active, hit.status, hit.price, i);
            active = null;
            closedByTpSl = true;
          }
        }
      }

      if (!active && !closedByTpSl && i <= lastConfirmed && rawSignals[i]) {
        const side = rawSignals[i];
        if (side === 'buy' || side === 'sell') {
          const entry = b.close;
          const lv = stopFn ? stopFn(i, side, entry) : null;
          const valid =
            lv &&
            isNum(lv.sl) &&
            isNum(lv.tp) &&
            (side === 'buy' ? lv.sl < entry && lv.tp > entry : lv.sl > entry && lv.tp < entry);
          if (valid) {
            const t = {
              id: trades.length + 1,
              side,
              entry,
              sl: lv.sl,
              tp: lv.tp,
              risk: Math.abs(entry - lv.sl),
              rr: RR_RATIO,
              stopSource: lv.stopSource || '',
              entryIndex: i,
              entryTime: b.time,
              expiryBars,
              expiryIndex: i + expiryBars,
              expiryTime: timeAtBar(bars, i + expiryBars, step),
              status: 'active',
              locked: true,
              exitPrice: null,
              exitIndex: null,
              exitTime: null,
              exitReason: null,
            };
            active = t;
            trades.push(t);
          }
        }
      }
    }

    const lastIndex = n - 1;
    const lastClose = bars[n - 1].close;
    const stats = { total: trades.length, tp: 0, sl: 0, expired: 0, active: 0 };
    for (const t of trades) {
      const endIdx = t.exitIndex != null ? t.exitIndex : Math.max(t.entryIndex, lastIndex);
      t.barsHeld = Math.max(0, endIdx - t.entryIndex);
      t.barsLeft = t.status === 'active' ? Math.max(0, t.expiryIndex - lastIndex) : 0;
      const markPrice = t.exitPrice != null ? t.exitPrice : lastClose;
      const dir = t.side === 'buy' ? 1 : -1;
      t.pnlPct = isNum(markPrice) && t.entry !== 0 ? (markPrice / t.entry - 1) * 100 * dir : null;
      if (t.status === 'tp') stats.tp++;
      else if (t.status === 'sl') stats.sl++;
      else if (t.status === 'expired') stats.expired++;
      else if (t.status === 'active') stats.active++;
    }

    trade.active = active;
    trade.last = trades.length ? trades[trades.length - 1] : null;
    trade.history = trades;
    trade.stats = stats;
    return trade;
  }

  // Marker chart: panah Buy/Sell pada bar entry + penanda TP/SL/Expired saat posisi ditutup.
  function tradeMarkers(trade, palette = {}) {
    const buyColor = palette.buy || '#26a69a';
    const sellColor = palette.sell || '#ef5350';
    const out = [];
    for (const t of (trade && trade.history) || []) {
      const isBuy = t.side === 'buy';
      out.push({
        time: t.entryTime,
        position: isBuy ? 'belowBar' : 'aboveBar',
        color: isBuy ? buyColor : sellColor,
        shape: isBuy ? 'arrowUp' : 'arrowDown',
        text: isBuy ? 'Buy' : 'Sell',
      });
      if (t.exitTime != null) {
        out.push({
          time: t.exitTime,
          position: isBuy ? 'aboveBar' : 'belowBar',
          color: t.status === 'tp' ? '#26a69a' : t.status === 'sl' ? '#ef5350' : '#8b949e',
          shape: 'circle',
          text: EXIT_LABEL[t.status] || t.status,
        });
      }
    }
    out.sort((a, b) => a.time - b.time);
    return out;
  }

  // ---------- Konversi array -> data Lightweight Charts ----------
  const times = (bars) => bars.map((b) => b.time);
  const closes = (bars) => bars.map((b) => b.close);

  function lineData(t, arr) {
    const out = [];
    for (let i = 0; i < t.length; i++) if (isNum(arr[i])) out.push({ time: t[i], value: arr[i] });
    return out;
  }

  function coloredLineData(t, arr, colorAt) {
    const out = [];
    for (let i = 0; i < t.length; i++) if (isNum(arr[i])) out.push({ time: t[i], value: arr[i], color: colorAt(i) });
    return out;
  }

  const line = (pane, title, color, lineWidth, data, extra = {}) => ({
    pane, type: 'line', title, color, lineWidth, data, ...extra,
  });
  const histogram = (pane, title, color, data, extra = {}) => ({
    pane, type: 'histogram', title, color, data, ...extra,
  });
  const dots = (pane, title, color, data, extra = {}) => ({
    pane, type: 'dots', title, color, data, ...extra,
  });

  // ---------- Definisi mode indikator ----------
  const MODES = [
    {
      id: 'sma',
      label: 'SMA 20 / 50',
      group: 'Bawaan',
      short: 'SMA 20/50',
      ref: 'Bawaan demo',
      compute(bars, opts = {}) {
        const t = times(bars);
        const c = closes(bars);
        const s20 = smaArr(c, 20);
        const s50 = smaArr(c, 50);
        const raw = new Array(bars.length).fill(null);
        for (let i = 1; i < bars.length; i++) {
          if (!isNum(s20[i]) || !isNum(s50[i]) || !isNum(s20[i - 1]) || !isNum(s50[i - 1])) continue;
          if (s20[i - 1] <= s50[i - 1] && s20[i] > s50[i]) raw[i] = 'buy';
          else if (s20[i - 1] >= s50[i - 1] && s20[i] < s50[i]) raw[i] = 'sell';
        }
        const ctx = makeTradeContext(bars);
        const trade = simulateTrades(bars, raw, {
          expiryBars: SIGNAL_WAIT_BARS,
          stopFn: (i, side) => swingStop(ctx, bars, i, side),
          entryBasis: 'SMA20 cross SMA50',
          logic: 'Buy saat SMA20 cross ke atas SMA50, Sell saat SMA20 cross ke bawah SMA50',
          expiryNote: '5 bar (signalWaitPeriod TraderOracle)',
          tfSeconds: opts.tfSeconds,
        });
        return {
          series: [
            line(0, 'SMA 20', '#f0b90b', 2, lineData(t, s20), { legendLabel: 'SMA20' }),
            line(0, 'SMA 50', '#58a6ff', 2, lineData(t, s50), { legendLabel: 'SMA50' }),
          ],
          markers: tradeMarkers(trade),
          trade,
        };
      },
    },
    {
      id: 'ema5813',
      label: '5-8-13 EMA Ribbon + Label',
      group: 'TraderOracle / TradingView',
      short: '5-8-13',
      ref: '5-8-13.pine',
      refUrl: 'https://github.com/TraderOracle/TradingView/blob/main/5-8-13.pine',
      compute(bars, opts = {}) {
        const t = times(bars);
        const c = closes(bars);
        const e5 = emaArr(c, 5);
        const e8 = emaArr(c, 8);
        const e13 = emaArr(c, 13);
        const raw = new Array(bars.length).fill(null);
        let prevUp = false;
        let prevDown = false;
        for (let i = 0; i < bars.length; i++) {
          const up = isNum(e5[i]) && isNum(e8[i]) && isNum(e13[i]) && e5[i] > e8[i] && c[i] > e13[i];
          const down = isNum(e5[i]) && isNum(e8[i]) && isNum(e13[i]) && e5[i] < e8[i] && c[i] < e13[i];
          if (up && !prevUp) raw[i] = 'buy';
          if (down && !prevDown) raw[i] = 'sell';
          prevUp = up;
          prevDown = down;
        }
        const ctx = makeTradeContext(bars);
        const trade = simulateTrades(bars, raw, {
          expiryBars: SIGNAL_WAIT_BARS,
          stopFn: (i, side, entry) =>
            stopFromLevel(entry, e13[i], side, 'EMA13') || swingStop(ctx, bars, i, side),
          entryBasis: 'transisi 5-8-13 (showUpBR/showDownBR)',
          logic: 'Buy: EMA5 > EMA8 & close > EMA13 (transisi) · Sell: EMA5 < EMA8 & close < EMA13 (transisi)',
          expiryNote: '5 bar (signalWaitPeriod TraderOracle)',
          tfSeconds: opts.tfSeconds,
        });
        return {
          series: [
            line(0, 'EMA 5', '#58a6ff', 1, lineData(t, e5), { legendLabel: 'EMA5' }),
            line(0, 'EMA 8', '#f0b90b', 1, lineData(t, e8), { legendLabel: 'EMA8' }),
            line(0, 'EMA 13', '#e879f9', 2, lineData(t, e13), { legendLabel: 'EMA13' }),
          ],
          markers: tradeMarkers(trade, { buy: '#3b48d2', sell: '#d855e9' }),
          trade,
        };
      },
    },
    {
      id: 'bandexpand',
      label: 'Band Expand (BB 20, 2 + Squeeze)',
      group: 'TraderOracle / TradingView',
      short: 'Band Expand',
      ref: 'BandExpand.pine',
      refUrl: 'https://github.com/TraderOracle/TradingView/blob/main/BandExpand.pine',
      compute(bars, opts = {}) {
        const t = times(bars);
        const c = closes(bars);
        const n = bars.length;
        const basis = smaArr(c, 20);
        const sd = stdevArr(c, 20);
        const upper = new Array(n).fill(null);
        const lower = new Array(n).fill(null);
        for (let i = 0; i < n; i++) {
          if (isNum(basis[i]) && isNum(sd[i])) {
            upper[i] = basis[i] + 2 * sd[i];
            lower[i] = basis[i] - 2 * sd[i];
          }
        }
        const bbw = new Array(n).fill(null);
        for (let i = 0; i < n; i++) if (isNum(upper[i]) && isNum(lower[i])) bbw[i] = upper[i] - lower[i];

        const sqzLook = 120;
        const sqzThr = 0.25;
        const minGap = 7;
        const boxExtend = 7;
        const loW = lowestArr(bbw, sqzLook);
        const hiW = highestArr(bbw, sqzLook);
        const rank = new Array(n).fill(null);
        for (let i = 0; i < n; i++) {
          if (isNum(bbw[i]) && isNum(loW[i]) && isNum(hiW[i])) {
            rank[i] = (bbw[i] - loW[i]) / Math.max(hiW[i] - loW[i], 1e-10);
          }
        }

        let sawSqueeze = false;
        let minW = null;
        let sqzTop = null;
        let sqzBot = null;
        let lastBoxBar = -1;
        const boxTop = new Array(n).fill(null);
        const boxBot = new Array(n).fill(null);
        const raw = new Array(n).fill(null);
        for (let i = 0; i < n; i++) {
          if (!isNum(rank[i])) continue;
          const isSqueeze = rank[i] < sqzThr;
          if (isSqueeze) {
            if (!sawSqueeze || bbw[i] < minW) {
              minW = bbw[i];
              sqzTop = upper[i];
              sqzBot = lower[i];
            }
            sawSqueeze = true;
          }
          const bothExpanding = i > 0 && isNum(upper[i - 1]) && upper[i] > upper[i - 1] && lower[i] < lower[i - 1];
          const trigger = sawSqueeze && bothExpanding;
          const firstOfRun = lastBoxBar < 0 || i - lastBoxBar >= minGap;
          const drewBox = trigger && firstOfRun;
          if (trigger) sawSqueeze = false;
          if (drewBox) {
            lastBoxBar = i;
            boxTop[i] = sqzTop;
            boxBot[i] = sqzBot;
            // Arah entry: posisi close terhadap basis BB (garis tengah yang dihitung sumber).
            raw[i] = isNum(basis[i]) && c[i] >= basis[i] ? 'buy' : 'sell';
          }
        }

        const ctx = makeTradeContext(bars);
        const trade = simulateTrades(bars, raw, {
          expiryBars: boxExtend,
          stopFn: (i, side, entry) => {
            const level = side === 'buy' ? boxBot[i] : boxTop[i];
            return stopFromLevel(entry, level, side, 'Box squeeze') || swingStop(ctx, bars, i, side);
          },
          entryBasis: 'drewBox (squeeze → both bands expanding)',
          logic: 'Buy bila trigger expansion dan close ≥ basis BB20; Sell bila close < basis BB20',
          expiryNote: '7 bar (boxExtend BandExpand.pine)',
          tfSeconds: opts.tfSeconds,
        });

        const upColors = (arr) =>
          coloredLineData(t, arr, (i) => (i > 0 && isNum(arr[i - 1]) && arr[i] < arr[i - 1] ? '#ef5350' : '#26a69a'));

        return {
          series: [
            line(0, 'BB Upper', '#26a69a', 2, upColors(upper), { legendLabel: 'Upper', legendColor: '#26a69a' }),
            line(0, 'BB Lower', '#ef5350', 2, upColors(lower), { legendLabel: 'Lower', legendColor: '#ef5350' }),
          ],
          markers: tradeMarkers(trade),
          trade,
        };
      },
    },
    {
      id: 'ccidc',
      label: 'CCI Double Cross (CCI 14 / 100)',
      group: 'TraderOracle / TradingView',
      short: 'CCI Double Cross',
      ref: 'CCI Double Cross.pine',
      refUrl: 'https://github.com/TraderOracle/TradingView/blob/main/CCI%20Double%20Cross.pine',
      compute(bars, opts = {}) {
        const t = times(bars);
        const hlc3 = bars.map((b) => (b.high + b.low + b.close) / 3);
        const cci1 = cciArr(hlc3, 14);
        const cci2 = cciArr(hlc3, 100);
        const n = bars.length;
        const green = new Array(n).fill(false);
        for (let i = 0; i < n; i++) {
          if (isNum(cci1[i]) && isNum(cci2[i])) green[i] = cci1[i] > cci2[i] && cci1[i] >= 100;
        }
        const raw = new Array(n).fill(null);
        let prevGreen = false;
        let prevRed = false;
        for (let i = 0; i < n; i++) {
          if (!isNum(cci1[i]) || !isNum(cci2[i])) continue;
          // cci1WasGreen = cci1[1..7] > cci2[1..7] (persis CCI Double Cross.pine)
          let wasGreen = false;
          for (let k = 1; k <= 7 && i - k >= 0; k++) {
            if (isNum(cci1[i - k]) && isNum(cci2[i - k]) && cci1[i - k] > cci2[i - k]) { wasGreen = true; break; }
          }
          const isGreen = green[i];
          const isRed = cci1[i] < cci2[i] && cci1[i] < -100 && wasGreen;
          if (isGreen && !prevGreen) raw[i] = 'buy';
          else if (isRed && !prevRed) raw[i] = 'sell';
          prevGreen = isGreen;
          prevRed = isRed;
        }
        const ctx = makeTradeContext(bars);
        const trade = simulateTrades(bars, raw, {
          expiryBars: 7,
          stopFn: (i, side) => swingStop(ctx, bars, i, side),
          entryBasis: 'background rules CCI Double Cross',
          logic: 'Buy: CCI14 > CCI100 & CCI14 ≥ 100 (transisi hijau) · Sell: CCI14 < CCI100 & CCI14 < -100 setelah hijau ≤ 7 bar (transisi merah)',
          expiryNote: '7 bar (lookback cci1WasGreen 7 bar)',
          tfSeconds: opts.tfSeconds,
        });
        return {
          series: [
            line(1, 'CCI 1', '#b72842', 2, lineData(t, cci1), {
              legendLabel: 'CCI14', legendDigits: 2,
              priceLines: [
                { price: 100, color: '#787b86' },
                { price: 0, color: 'rgba(120,123,134,0.35)' },
                { price: -100, color: '#787b86' },
              ],
            }),
            line(1, 'CCI 2', '#d4cd0f', 2, lineData(t, cci2), { legendLabel: 'CCI100', legendDigits: 2 }),
          ],
          markers: tradeMarkers(trade),
          trade,
        };
      },
    },
    {
      id: 'rsicloud',
      label: 'RSI Cloud (RSI 14 + CCI 20 + Money Flow 20)',
      group: 'TraderOracle / TradingView',
      short: 'RSI Cloud',
      ref: 'RSI Cloud.pine',
      refUrl: 'https://github.com/TraderOracle/TradingView/blob/main/RSI%20Cloud.pine',
      compute(bars, opts = {}) {
        const t = times(bars);
        const c = closes(bars);
        const n = bars.length;
        const rsi = rsiArr(c, 14);
        const cci = cciArr(c, 20);
        const ad = bars.map((b) => (b.high === b.low ? 0 : ((2 * b.close - b.low - b.high) / (b.high - b.low)) * b.volume));
        const mf = new Array(n).fill(null);
        let sumAd = 0;
        let sumVol = 0;
        for (let i = 0; i < n; i++) {
          sumAd += ad[i];
          sumVol += bars[i].volume;
          if (i >= 20) {
            sumAd -= ad[i - 20];
            sumVol -= bars[i - 20].volume;
          }
          if (i >= 19) mf[i] = sumVol > 0 ? sumAd / sumVol : 0;
        }
        // RSI Cloud.pine tidak mendefinisikan sinyal entry. Sinyal turunan memakai
        // ketiga komponen yang diplot sumber: RSI14, CCI20, dan Money Flow 20.
        const raw = new Array(n).fill(null);
        for (let i = 1; i < n; i++) {
          if (!isNum(rsi[i]) || !isNum(rsi[i - 1]) || !isNum(cci[i]) || !isNum(mf[i])) continue;
          if (rsi[i - 1] <= 50 && rsi[i] > 50 && cci[i] > 0 && mf[i] > 0) raw[i] = 'buy';
          else if (rsi[i - 1] >= 50 && rsi[i] < 50 && cci[i] < 0 && mf[i] < 0) raw[i] = 'sell';
        }
        const ctx = makeTradeContext(bars);
        const trade = simulateTrades(bars, raw, {
          expiryBars: SIGNAL_WAIT_BARS,
          stopFn: (i, side) => swingStop(ctx, bars, i, side),
          entryBasis: 'turunan RSI14 + CCI20 + MF20',
          logic: 'Buy: RSI14 cross ke atas 50 & CCI20 > 0 & MF20 > 0 · Sell: RSI14 cross ke bawah 50 & CCI20 < 0 & MF20 < 0',
          expiryNote: '5 bar (signalWaitPeriod TraderOracle)',
          tfSeconds: opts.tfSeconds,
        });
        return {
          series: [
            line(1, 'RSI', '#7e57c2', 2, lineData(t, rsi), { legendLabel: 'RSI14', legendDigits: 2 }),
            line(1, 'CCI', '#2962ff', 2, lineData(t, cci), { legendLabel: 'CCI20', legendDigits: 2 }),
            line(1, 'Money Flow', '#43a047', 2, lineData(t, mf), { legendLabel: 'MF20', legendDigits: 4 }),
          ],
          markers: tradeMarkers(trade),
          trade,
        };
      },
    },
    {
      id: 'lindamacd',
      label: 'Linda MACD (3, 10, 26)',
      group: 'TraderOracle / TradingView',
      short: 'Linda MACD',
      ref: 'LindaMACD.pine',
      refUrl: 'https://github.com/TraderOracle/TradingView/blob/main/LindaMACD.pine',
      compute(bars, opts = {}) {
        const t = times(bars);
        const c = closes(bars);
        const e3 = emaArr(c, 3);
        const e10 = emaArr(c, 10);
        const macd = c.map((_, i) => e3[i] - e10[i]);
        const signal = emaArr(macd, 26);
        const data = [];
        const hist = new Array(bars.length).fill(null);
        let prev = null;
        for (let i = 0; i < bars.length; i++) {
          const v = macd[i] - signal[i];
          if (!isNum(v)) continue;
          hist[i] = v;
          const prevUp = prev != null && prev >= 0 ? prev : 0;
          const prevDown = prev != null && prev < 0 ? -prev : 0;
          let color;
          if (v >= 0) color = v < prevUp ? '#00ff84' : '#31d437';
          else color = -v < prevDown ? '#ff9900' : '#ff0000';
          data.push({ time: t[i], value: v, color });
          prev = v;
        }
        // Sinyal: histogram t1 = MACD(3,10) - signal(26) cross nol.
        const raw = new Array(bars.length).fill(null);
        for (let i = 1; i < bars.length; i++) {
          if (!isNum(hist[i]) || !isNum(hist[i - 1])) continue;
          if (hist[i - 1] < 0 && hist[i] >= 0) raw[i] = 'buy';
          else if (hist[i - 1] >= 0 && hist[i] < 0) raw[i] = 'sell';
        }
        const ctx = makeTradeContext(bars);
        const trade = simulateTrades(bars, raw, {
          expiryBars: SIGNAL_WAIT_BARS,
          stopFn: (i, side) => swingStop(ctx, bars, i, side),
          entryBasis: 'histogram Linda MACD cross 0',
          logic: 'Buy saat histogram t1 = MACD(3,10) − signal(26) cross ke atas 0 · Sell saat cross ke bawah 0',
          expiryNote: '5 bar (signalWaitPeriod TraderOracle)',
          tfSeconds: opts.tfSeconds,
        });
        return {
          series: [
            histogram(1, 'Linda MACD', '#31d437', data, {
              legendLabel: 'Hist', legendDigits: 2,
              priceLines: [{ price: 0, color: 'rgba(120,123,134,0.5)' }],
            }),
          ],
          markers: tradeMarkers(trade),
          trade,
        };
      },
    },
    {
      id: 'renko',
      label: 'Renko Intensity / Waddah Explosion (WAE)',
      group: 'TraderOracle / TradingView',
      short: 'Renko Intensity',
      ref: 'RenkoIntensity.pine',
      refUrl: 'https://github.com/TraderOracle/TradingView/blob/main/RenkoIntensity.pine',
      compute(bars, opts = {}) {
        const t = times(bars);
        const c = closes(bars);
        const n = bars.length;
        const threshold = 120;
        const sensitivity = 150;
        const e20 = emaArr(c, 20);
        const e40 = emaArr(c, 40);
        const macd = c.map((_, i) => e20[i] - e40[i]);
        const data = [];
        for (let i = 1; i < n; i++) {
          const v = (macd[i] - macd[i - 1]) * sensitivity;
          if (!isNum(v)) continue;
          const color = v >= threshold ? '#00ff84' : v <= -threshold ? '#ff0000' : 'rgba(128,128,128,0.25)';
          data.push({ time: t[i], value: v, color });
        }

        // WaveTrend (RenkoIntensity.pine): channel 9, average 12, MA 3, OB/OS ±53.
        // Sumber: buySignal = wtCross and wtCrossUp and wtOversold;
        //         sellSignal = wtCross and wtCrossDown and wtOverbought.
        const hlc3 = bars.map((b) => (b.high + b.low + b.close) / 3);
        const esa = emaArr(hlc3, 9);
        const de = emaArr(hlc3.map((v, i) => Math.abs(v - esa[i])), 9);
        const ci = hlc3.map((v, i) => (de[i] === 0 ? 0 : (v - esa[i]) / (0.015 * de[i])));
        const wt1 = emaArr(ci, 12);
        const wt2 = smaArr(wt1, 3);
        const raw = new Array(n).fill(null);
        for (let i = 1; i < n; i++) {
          if (!isNum(wt1[i]) || !isNum(wt2[i]) || !isNum(wt1[i - 1]) || !isNum(wt2[i - 1])) continue;
          const wtCross =
            (wt1[i] > wt2[i] && wt1[i - 1] <= wt2[i - 1]) ||
            (wt1[i] < wt2[i] && wt1[i - 1] >= wt2[i - 1]);
          if (!wtCross) continue;
          const wtCrossUp = wt2[i] - wt1[i] <= 0;
          const wtCrossDown = wt2[i] - wt1[i] >= 0;
          if (wtCrossUp && wt2[i] <= -53) raw[i] = 'buy';
          else if (wtCrossDown && wt2[i] >= 53) raw[i] = 'sell';
        }
        const ctx = makeTradeContext(bars);
        const trade = simulateTrades(bars, raw, {
          expiryBars: SIGNAL_WAIT_BARS,
          stopFn: (i, side) => swingStop(ctx, bars, i, side),
          entryBasis: 'WaveTrend (9/12/3) OB/OS ±53',
          logic: 'Buy: wtCross naik & wt2 ≤ -53 · Sell: wtCross turun & wt2 ≥ 53',
          expiryNote: '5 bar (signalWaitPeriod TraderOracle)',
          tfSeconds: opts.tfSeconds,
        });

        return {
          series: [
            histogram(1, 'Renko Intensity', '#00ff84', data, {
              legendLabel: 'WAE', legendDigits: 2,
              priceLines: [
                { price: threshold, color: '#3fb950' },
                { price: 0, color: 'rgba(120,123,134,0.5)' },
                { price: -threshold, color: '#ef5350' },
              ],
            }),
          ],
          markers: tradeMarkers(trade),
          trade,
        };
      },
    },
    {
      id: 'macdpsar',
      label: 'MACD + PSAR (12, 26, 9 + ADX)',
      group: 'TraderOracle / TradingView',
      short: 'MACD + PSAR',
      ref: 'MACD PSAR Indicator.txt',
      refUrl: 'https://github.com/TraderOracle/TradingView/blob/main/MACD%20PSAR%20Indicator.txt',
      compute(bars, opts = {}) {
        const t = times(bars);
        const c = closes(bars);
        const n = bars.length;
        const e12 = emaArr(c, 12);
        const e26 = emaArr(c, 26);
        const macd = c.map((_, i) => e12[i] - e26[i]);
        const signal = emaArr(macd, 9);
        const adx = adxArr(bars, 14, 14);
        const psar = psarArr(bars, 0.02, 0.02, 0.2);
        const raw = new Array(n).fill(null);
        let crossoverBear = false;
        let crossoverBull = false;
        let prevBuy = false;
        let prevSell = false;
        for (let i = 0; i < n; i++) {
          const m = macd[i];
          const s = signal[i];
          if (i > 0) {
            const pm = macd[i - 1];
            const ps = signal[i - 1];
            const crossUp = m > s && pm <= ps;
            const crossDown = m < s && pm >= ps;
            if (crossDown && m < s && m >= -2) {
              crossoverBear = true;
              crossoverBull = false;
            }
            if (crossUp && m > s && m <= 2) {
              crossoverBull = true;
              crossoverBear = false;
            }
          }
          const adxOk = isNum(adx[i]) && adx[i] > 0;
          const iBuy = crossoverBull && psar[i] < c[i] && adxOk;
          const iSell = crossoverBear && psar[i] > c[i] && adxOk;
          const showBuy = iBuy && !prevBuy;
          const showSell = iSell && !prevSell;
          prevBuy = iBuy;
          prevSell = iSell;
          if (showBuy) raw[i] = 'buy';
          if (showSell) raw[i] = 'sell';
        }
        const ctx = makeTradeContext(bars);
        const trade = simulateTrades(bars, raw, {
          expiryBars: SIGNAL_WAIT_BARS,
          stopFn: (i, side, entry) =>
            stopFromLevel(entry, psar[i], side, 'PSAR') || swingStop(ctx, bars, i, side),
          entryBasis: 'showBuy/showSell (MACD cross + PSAR + ADX)',
          logic: 'Buy: crossoverBull & PSAR < close & ADX > 0 · Sell: crossoverBear & PSAR > close & ADX > 0',
          expiryNote: '5 bar (signalWaitPeriod TraderOracle)',
          tfSeconds: opts.tfSeconds,
        });
        return {
          series: [dots(0, 'PSAR', '#f0b90b', lineData(t, psar), { legendLabel: 'PSAR' })],
          markers: tradeMarkers(trade, { buy: '#25774f', sell: '#7f2525' }),
          trade,
        };
      },
    },
  ];

  const byId = new Map(MODES.map((m) => [m.id, m]));

  function compute(id, bars, opts = {}) {
    const mode = byId.get(id);
    if (!mode) return { series: [], markers: [], trade: emptyTrade() };
    try {
      const res = mode.compute(Array.isArray(bars) ? bars : [], opts || {});
      return {
        series: res.series || [],
        markers: res.markers || [],
        trade: res.trade || emptyTrade(),
      };
    } catch (err) {
      console.warn('Indicator compute error', id, err);
      return { series: [], markers: [], trade: emptyTrade() };
    }
  }

  window.TO_INDICATORS = {
    MODES,
    compute,
    get: (id) => byId.get(id),
    TRADE_CONST: { SIGNAL_WAIT_BARS, SWING_LOOKBACK, ATR_PERIOD, ATR_MULT, RR_RATIO },
  };
})();
