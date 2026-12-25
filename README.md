# Lightweight Charts v5 — Realtime Multi-Pair Demo

Demo lokal chart **TradingView Lightweight Charts v5.4.0** dengan candle yang bergerak realtime, multi-pair (crypto, emas, forex), timeframe 1m/5m/15m/1h/1D, volume, dan SMA 20/50.

## Jalankan

```bash
npm install
npm start        # http://127.0.0.1:4173
npm test         # tes otomatis Puppeteer/Chromium headless (22 check)
```

## Pair yang tersedia

| Grup | Pair | Sumber | Mode update |
|---|---|---|---|
| Crypto | BTC/USDT, ETH/USDT, SOL/USDT, BNB/USDT, XRP/USDT | Binance | WebSocket realtime (24/7) |
| Emas | PAXG/USDT (emas token) | Binance | WebSocket realtime (24/7, per trade) |
| Emas | Gold Futures GC=F | Yahoo Finance | Polling 5 detik (jam pasar) |
| Forex | EUR/USDT (proxy EUR/USD) | Binance | WebSocket realtime (24/7, per trade) |
| Forex | EUR/USD, GBP/USD, USD/JPY, AUD/USD (spot) | Yahoo Finance | Polling 5 detik (jam pasar) |

> Catatan: pasar forex/emas spot tutup di akhir pekan & hari libur (mis. Natal), jadi candle spot tidak bergerak saat pasar tutup. Untuk pergerakan 24/7 gunakan pair Binance: **PAXG/USDT** (emas token) dan **EUR/USDT** (proxy EUR/USD). Pair Binance yang likuiditasnya rendah bisa beberapa detik antar-perubahan.

## Arsitektur

- `server.mjs`
  - `GET /api/history?source=binance|yahoo&symbol=...&interval=...` — data historis (Binance klines / Yahoo chart API).
  - `GET /api/quote?symbol=...` — quote terakhir Yahoo (untuk polling candle yang sedang berjalan).
  - `WS /ws?symbol=...&interval=...` — relay WebSocket dari Binance (`data-stream.binance.vision`) ke browser.
  - Cache Yahoo di `.cache/yahoo-cache.json` untuk menghindari rate limit 429 dan fallback ke data terakhir saat Yahoo membatasi request.
- `public/app.js`
  - Lightweight Charts v5 API (`addSeries(CandlestickSeries)`, `series.update()`).
  - `upsertBar()`: menggabungkan tick ke candle terakhir (`update`) atau membuat candle baru.
  - SMA 20/50 dihitung ulang pada candle berjalan.
- `test/smoke.mjs` — tes end-to-end: render canvas, crosshair, candle BTC bergerak via WS, ganti timeframe, pair emas/forex, polling Yahoo, screenshot, atribusi TradingView, nol error console.

## Atribusi

Lisensi Apache-2.0 Lightweight Charts mewajibkan atribusi TradingView:
- `layout.attributionLogo: true` (logo TradingView tampil di chart), dan
- link ke https://www.tradingview.com/ di footer.
