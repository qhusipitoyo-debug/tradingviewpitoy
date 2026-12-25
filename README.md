# Lightweight Charts v5 — Realtime Multi-Pair Demo

Demo chart **TradingView Lightweight Charts v5.4.0** dengan candle bergerak realtime, multi-pair (crypto, emas, forex), timeframe 1m/5m/15m/1h/1D, volume, dan **8 mode indikator** (termasuk port JavaScript dari kumpulan Pine Script [TraderOracle/TradingView](https://github.com/TraderOracle/TradingView)).

**Live (GitHub Pages, mode statis):** https://qhusipitoyo-debug.github.io/tradingviewpitoy/

## Jalankan

```bash
npm install
npm start             # http://127.0.0.1:4173 (mode server, +Yahoo Finance)
npm test              # tes server (33 check) + tes mode statis/GitHub Pages (28 check)
npm run test:server   # hanya test/smoke.mjs
npm run test:static   # hanya test/static.mjs
```

Butuh Node 20+ (memakai `fetch`, `AbortSignal.timeout`) dan Chrome/Chromium untuk tes Puppeteer (`CHROME_PATH` bila lokasi berbeda).

## Dua mode data (otomatis)

| Mode | Kapan aktif | Data |
|---|---|---|
| `server` | Ada `/api/health` (mis. `npm start` lokal / hosting Node) | `/api/history` + `/api/quote` (Binance & Yahoo) + relay `/ws` |
| `direct` | Tidak ada server (GitHub Pages / hosting statis) | REST `data-api.binance.vision` (CORS) + WebSocket langsung `wss://data-stream.binance.vision/ws/{symbol}@kline_{interval}` |

Di mode statis (`direct`), pair Yahoo Finance (spot forex & GC=F) disembunyikan karena Yahoo memblokir CORS dari browser; yang tampil hanya pair Binance yang live 24/7. Semua path aset memakai path relatif (`./app.js`, `./indicators.js`, `./vendor/...`) sehingga bekerja di subpath GitHub Pages `/tradingviewpitoy/`. Di host `*.github.io`, deteksi langsung memilih `direct` tanpa memanggil `/api/health`.

## Pair yang tersedia

| Grup | Pair | Sumber | Mode update |
|---|---|---|---|
| Crypto | BTC/USDT, ETH/USDT, SOL/USDT, BNB/USDT, XRP/USDT | Binance | WebSocket realtime (24/7) |
| Emas | PAXG/USDT (emas token) | Binance | WebSocket realtime (24/7, per trade) |
| Emas | Gold Futures GC=F (hanya mode server) | Yahoo Finance | Polling 5 detik (jam pasar) |
| Forex | EUR/USDT (proxy EUR/USD) | Binance | WebSocket realtime (24/7, per trade) |
| Forex | EUR/USD, GBP/USD, USD/JPY, AUD/USD spot (hanya mode server) | Yahoo Finance | Polling 5 detik (jam pasar) |

> Catatan: pasar forex/emas spot tutup di akhir pekan & hari libur (mis. Natal), jadi candle spot tidak bergerak saat pasar tutup. Untuk pergerakan 24/7 gunakan pair Binance: **PAXG/USDT** (emas token) dan **EUR/USDT** (proxy EUR/USD). Pair Binance yang likuiditasnya rendah bisa beberapa detik antar-perubahan.

## Mode indikator

Pilih lewat dropdown **Indikator** di header. Port JavaScript ada di `indicators.js` (`window.TO_INDICATORS`), sumber Pine ada di repo TraderOracle/TradingView (tautan sumber tampil di footer saat mode dipilih).

| ID | Mode | Sumber Pine | Tampilan |
|---|---|---|---|
| `sma` | SMA 20 / 50 | bawaan demo | 2 garis overlay di pane harga |
| `ema5813` | 5-8-13 EMA Ribbon + Label | `5-8-13.pine` | 3 EMA overlay + marker Buy/Sell (5-8-13) |
| `bandexpand` | Band Expand (BB 20, 2 + Squeeze) | `BandExpand.pine` | Bollinger Upper/Lower overlay berubah warna sesuai slope + marker Expand saat squeeze melepas |
| `ccidc` | CCI Double Cross (CCI 14 / 100) | `CCI Double Cross.pine` | Pane oscillator: CCI 14 & CCI 100 + garis 100/0/-100 |
| `rsicloud` | RSI Cloud (RSI 14 + CCI 20 + Money Flow 20) | `RSI Cloud.pine` | Pane oscillator: 3 garis |
| `lindamacd` | Linda MACD (3, 10, 26) | `LindaMACD.pine` | Pane oscillator: histogram 4 warna |
| `renko` | Renko Intensity / Waddah Explosion (WAE) | `RenkoIntensity.pine` | Pane oscillator: histogram + ambang ±120 |
| `macdpsar` | MACD + PSAR (12, 26, 9 + ADX) | `MACD PSAR Indicator.txt` | Overlay titik PSAR + marker Buy/Sell |

Pin indikator dirender memakai pane Lightweight Charts v5 (`chart.addSeries(def, opts, paneIndex)`; pane 1 = oscillator), marker sinyal memakai plugin `createSeriesMarkers` pada seri candle, dan nilai indikator pada bar terakhir/hover tampil di legend. Saat candle berubah realtime (WebSocket) atau quote polling masuk, indikator dihitung ulang dan seri diperbarui. Batas histori 300 bar intraday (365 untuk 1D) agar lookback panjang (mis. `BandExpand` 120 bar) tetap cukup.

## Arsitektur

- `server.mjs`
  - Menyajikan `index.html`, `app.js`, `indicators.js`, dan `vendor/` dari root repo (daftar putih; file lain 404).
  - `GET /api/history?source=binance|yahoo&symbol=...&interval=...` — data historis (Binance klines / Yahoo chart API).
  - `GET /api/quote?symbol=...` — quote terakhir Yahoo (untuk polling candle yang sedang berjalan).
  - `WS /ws?symbol=...&interval=...` — relay WebSocket Binance (`data-stream.binance.vision`) ke browser.
  - Cache Yahoo di `.cache/yahoo-cache.json` untuk menghindari rate limit 429 dan fallback ke data terakhir saat Yahoo membatasi request.
- `indicators.js` — mesin mode indikator (`MODES`, `compute(id, bars)`, `get(id)`): SMA/EMA/RMA/StdDev/RSI/CCI/ADX/PSAR + definisi tiap mode (seri, warna, price line, marker).
- `app.js` — deteksi mode `server`/`direct`, picker pair & indikator, chart v5, candle realtime (`series.update`), pengelolaan pane oscillator & marker, legend OHLC + nilai indikator, debug hook `window.__debug()`.
- `index.html` — UI (pair, indikator, timeframe, ticker, legend, footer atribusi). Semua aset statis (`index.html`, `app.js`, `indicators.js`, `vendor/`) berada di root repo + `.nojekyll` agar GitHub Pages (deploy from branch `main`, root) langsung menyajikan aplikasi.
- `test/smoke.mjs` — 33 check mode server: render canvas, crosshair, semua mode indikator, indikator update realtime, WebSocket BTC/PAXG/EUR, timeframe, polling Yahoo, screenshot, atribusi, nol error.
- `test/static.mjs` — 28 check mode statis: server statis murni di subpath `/tradingviewpitoy/` tanpa `/api` & `/ws`; verifikasi `direct` mode, pair Yahoo tersembunyi, request REST Binance, WebSocket langsung Binance, semua mode indikator, update realtime + CCI, ganti pair emas/forex, screenshot, error.

## Atribusi

Lisensi Apache-2.0 Lightweight Charts mewajibkan atribusi TradingView:
- `layout.attributionLogo: true` (logo TradingView tampil di chart), dan
- link ke https://www.tradingview.com/ di footer.

Port indikator mengacu pada skrip publik di https://github.com/TraderOracle/TradingView (tautan ke file sumber masing-masing mode ada di footer aplikasi).
