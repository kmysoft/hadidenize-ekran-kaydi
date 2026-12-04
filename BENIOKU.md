# hadidenize.com — ekran kaydı

Her sabah 08:00'de (Türkiye) GitHub Actions sitenin gerçek sayfasını telefon boyutunda (1080×1920) kaydeder
ve yönetim panelindeki **Ekran kayıtları** sayfasına MP4 olarak yükler.

- Senaryo, paneldeki site tanıtımı takviminden (o günün satırı) gelir: sayfa açılır, adımlardaki bölümlere kayılır,
  üstte kısa yazılar ve dokunma efekti gösterilir; başta giriş, sonda "Kaydet" kartı vardır.
- Gizli değerler (Settings → Secrets and variables → Actions): `HD_TOKEN` ve `HD_ADMIN` (panelde yazar).
- Elle çalıştırma: Actions → "Ekran kaydı" → Run workflow. İsterseniz bir tarih ya da `senaryolar.json`'daki
  bir ad (ruzgar, yuzme, deniz, plaj) yazın.
- Video ayrıca Actions çalışmasının "Artifacts" bölümünde 7 gün durur.
- Yerelde denemek: `npm install && npx playwright install chromium && node kaydet.mjs` (ffmpeg kurulu olmalı).
