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
      compute(bars) {
        const t = times(bars);
        const c = closes(bars);
        return {
          series: [
            line(0, 'SMA 20', '#f0b90b', 2, lineData(t, smaArr(c, 20)), { legendLabel: 'SMA20' }),
            line(0, 'SMA 50', '#58a6ff', 2, lineData(t, smaArr(c, 50)), { legendLabel: 'SMA50' }),
          ],
          markers: [],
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
      compute(bars) {
        const t = times(bars);
        const c = closes(bars);
        const e5 = emaArr(c, 5);
        const e8 = emaArr(c, 8);
        const e13 = emaArr(c, 13);
        const markers = [];
        let prevUp = false;
        let prevDown = false;
        for (let i = 0; i < bars.length; i++) {
          const up = e5[i] > e8[i] && c[i] > e13[i];
          const down = e5[i] < e8[i] && c[i] < e13[i];
          if (up && !prevUp) markers.push({ time: t[i], position: 'belowBar', color: '#3b48d2', shape: 'arrowUp', text: '5-8-13' });
          if (down && !prevDown) markers.push({ time: t[i], position: 'aboveBar', color: '#d855e9', shape: 'arrowDown', text: '5-8-13' });
          prevUp = up;
          prevDown = down;
        }
        return {
          series: [
            line(0, 'EMA 5', '#58a6ff', 1, lineData(t, e5), { legendLabel: 'EMA5' }),
            line(0, 'EMA 8', '#f0b90b', 1, lineData(t, e8), { legendLabel: 'EMA8' }),
            line(0, 'EMA 13', '#e879f9', 2, lineData(t, e13), { legendLabel: 'EMA13' }),
          ],
          markers,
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
      compute(bars) {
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
        const loW = lowestArr(bbw, sqzLook);
        const hiW = highestArr(bbw, sqzLook);
        const rank = new Array(n).fill(null);
        for (let i = 0; i < n; i++) {
          if (isNum(bbw[i]) && isNum(loW[i]) && isNum(hiW[i])) {
            rank[i] = (bbw[i] - loW[i]) / Math.max(hiW[i] - loW[i], 1e-10);
          }
        }

        let sawSqueeze = false;
        let lastBoxBar = -1;
        const markers = [];
        for (let i = 0; i < n; i++) {
          if (!isNum(rank[i])) continue;
          const isSqueeze = rank[i] < sqzThr;
          if (isSqueeze) sawSqueeze = true; // episode squeeze (box range disimpan implisit)
          const bothExpanding = i > 0 && isNum(upper[i - 1]) && upper[i] > upper[i - 1] && lower[i] < lower[i - 1];
          const trigger = sawSqueeze && bothExpanding;
          const firstOfRun = lastBoxBar < 0 || i - lastBoxBar >= minGap;
          const drewBox = trigger && firstOfRun;
          if (trigger) sawSqueeze = false;
          if (drewBox) {
            lastBoxBar = i;
            markers.push({ time: t[i], position: 'belowBar', color: '#ab47bc', shape: 'arrowUp', text: 'Expand' });
          }
        }

        const upColors = (arr) =>
          coloredLineData(t, arr, (i) => (i > 0 && isNum(arr[i - 1]) && arr[i] < arr[i - 1] ? '#ef5350' : '#26a69a'));

        return {
          series: [
            line(0, 'BB Upper', '#26a69a', 2, upColors(upper), { legendLabel: 'Upper', legendColor: '#26a69a' }),
            line(0, 'BB Lower', '#ef5350', 2, upColors(lower), { legendLabel: 'Lower', legendColor: '#ef5350' }),
          ],
          markers,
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
      compute(bars) {
        const t = times(bars);
        const hlc3 = bars.map((b) => (b.high + b.low + b.close) / 3);
        const cci1 = cciArr(hlc3, 14);
        const cci2 = cciArr(hlc3, 100);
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
          markers: [],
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
      compute(bars) {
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
        return {
          series: [
            line(1, 'RSI', '#7e57c2', 2, lineData(t, rsi), { legendLabel: 'RSI14', legendDigits: 2 }),
            line(1, 'CCI', '#2962ff', 2, lineData(t, cci), { legendLabel: 'CCI20', legendDigits: 2 }),
            line(1, 'Money Flow', '#43a047', 2, lineData(t, mf), { legendLabel: 'MF20', legendDigits: 4 }),
          ],
          markers: [],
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
      compute(bars) {
        const t = times(bars);
        const c = closes(bars);
        const e3 = emaArr(c, 3);
        const e10 = emaArr(c, 10);
        const macd = c.map((_, i) => e3[i] - e10[i]);
        const signal = emaArr(macd, 26);
        const data = [];
        let prev = null;
        for (let i = 0; i < bars.length; i++) {
          const v = macd[i] - signal[i];
          if (!isNum(v)) continue;
          const prevUp = prev != null && prev >= 0 ? prev : 0;
          const prevDown = prev != null && prev < 0 ? -prev : 0;
          let color;
          if (v >= 0) color = v < prevUp ? '#00ff84' : '#31d437';
          else color = -v < prevDown ? '#ff9900' : '#ff0000';
          data.push({ time: t[i], value: v, color });
          prev = v;
        }
        return {
          series: [
            histogram(1, 'Linda MACD', '#31d437', data, {
              legendLabel: 'Hist', legendDigits: 2,
              priceLines: [{ price: 0, color: 'rgba(120,123,134,0.5)' }],
            }),
          ],
          markers: [],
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
      compute(bars) {
        const t = times(bars);
        const c = closes(bars);
        const threshold = 120;
        const sensitivity = 150;
        const e20 = emaArr(c, 20);
        const e40 = emaArr(c, 40);
        const macd = c.map((_, i) => e20[i] - e40[i]);
        const data = [];
        for (let i = 1; i < bars.length; i++) {
          const v = (macd[i] - macd[i - 1]) * sensitivity;
          if (!isNum(v)) continue;
          const color = v >= threshold ? '#00ff84' : v <= -threshold ? '#ff0000' : 'rgba(128,128,128,0.25)';
          data.push({ time: t[i], value: v, color });
        }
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
          markers: [],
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
      compute(bars) {
        const t = times(bars);
        const c = closes(bars);
        const n = bars.length;
        const e12 = emaArr(c, 12);
        const e26 = emaArr(c, 26);
        const macd = c.map((_, i) => e12[i] - e26[i]);
        const signal = emaArr(macd, 9);
        const adx = adxArr(bars, 14, 14);
        const psar = psarArr(bars, 0.02, 0.02, 0.2);
        const markers = [];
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
          if (showBuy) markers.push({ time: t[i], position: 'belowBar', color: '#25774f', shape: 'arrowUp', text: 'Buy' });
          if (showSell) markers.push({ time: t[i], position: 'aboveBar', color: '#7f2525', shape: 'arrowDown', text: 'Sell' });
        }
        return {
          series: [dots(0, 'PSAR', '#f0b90b', lineData(t, psar), { legendLabel: 'PSAR' })],
          markers,
        };
      },
    },
  ];

  const byId = new Map(MODES.map((m) => [m.id, m]));

  function compute(id, bars) {
    const mode = byId.get(id);
    if (!mode) return { series: [], markers: [] };
    try {
      const res = mode.compute(Array.isArray(bars) ? bars : []);
      return { series: res.series || [], markers: res.markers || [] };
    } catch (err) {
      console.warn('Indicator compute error', id, err);
      return { series: [], markers: [] };
    }
  }

  window.TO_INDICATORS = { MODES, compute, get: (id) => byId.get(id) };
})();
