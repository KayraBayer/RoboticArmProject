# Robot Kol Projesi

Bu branch, Electron tabanli robot kol arayuzunu ve kurulum dokumantasyonunu icerir.

## Icerik

- `ROBOTİC KOL UI/`: Electron + HTML/CSS/JS masaustu arayuzu
- `ROBOTİC KOL UI/assets/models/`: EN/TR Vosk model arsivleri
- `ROBOTİC KOL UI/electron-main.js`: Electron ana sureci ve seri port kismi
- `ROBOTİC KOL UI/renderer.js`: mikrofon, komut esleme ve arayuz davranisi

## Gereksinimler

- Node.js 20 veya guncel bir LTS surumu
- npm
- Windows'ta robot kolun baglandigi seri port surucusu

## Kurulum

```bash
cd "ROBOTİC KOL UI"
npm install
```

## Calistirma

```bash
npm start
```

Uygulama acildiginda:

1. `Portlari yenile` ile mevcut COM portlarini listele.
2. Robot kolun bagli oldugu portu sec.
3. `Baglan` ile seri baglantiyi ac.
4. Mikrofon dugmesine basip komut ver veya manuel komut kutusunu kullan.

## Desteklenen komutlar

- `open` / `ac` -> `O`
- `close` / `kapat` -> `C`
- `up` / `yukari` -> `U`
- `down` / `asagi` -> `D`
- `left` / `sol` -> `L`
- `right` / `sag` -> `R`
- `dance` / `dans et` -> `X`

## Notlar

- Seri haberlesme hizi uygulamada `2400 baud` olarak ayarli.
- Ilk model yuklemesinde bekleme suresi normal; Vosk model arsivleri repo icinde duruyor.
- `App.jsx` dosyasi erken bir deneme. Mevcut masaustu calisma akisi `index.html`, `renderer.js`, `preload.js` ve `electron-main.js` uzerinden ilerliyor.
- C firmware kaynaklari bu branch'te degil; onlar ayri `c-code` branch'inde toplanacak.
