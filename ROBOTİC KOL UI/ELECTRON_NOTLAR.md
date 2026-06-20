# Electron surumu

Bu surum artik tarayicinin `SpeechRecognition` API'sine bagli degil.
Ses tanima, yerel `Vosk` modeli ile Electron icinde calisir.

## Ne degisti

- Arayuz Google benzeri merkezde mikrofon deneyimine donustu.
- Ses tanima `vosk-browser` ile yerel model uzerinden calisiyor.
- Model dosyasi proje icine indirildi:
  `assets/models/vosk-model-small-en-us-0.15.tar.gz`
- Arduino komutlari hala serial uzerinden `O` ve `C` olarak gonderiliyor.

## Calistirma

```bash
npm start
```

## Kullanim

1. Uygulamayi ac.
2. COM portunu secip `Baglan` de.
3. Buyuk mikrofon butonuna bas.
4. `open` veya `close` komutunu soyle.

## Not

- Ilk acilista model hazirlanirken kisa bir bekleme olabilir.
- Bu yapi internet bagimsiz speech recognition icin kuruldu.
