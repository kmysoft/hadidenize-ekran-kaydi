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

## "Deniz anlatıyor" (Instagram Reels)
Panel `tur: "deniz"` senaryosu gönderdiğinde: site sayfası telefon boyutunda adım adım kaydedilir, her bölümde ekranda görünen
yazıya göre Deniz'in cümleleri panelde yazılır (`kayit-api.php?islem=deniz_metin`), paneldeki aynı kadın sesiyle seslendirilir,
Deniz'in sabit fotoğrafı + ses fal.ai Kling Avatar ile konuşan videoya çevrilir; üstte Deniz, altta telefonda ekran kaydı olarak birleştirilir
ve içeriğe yüklenir (`uretim-api.php`). Gizli değer: `FAL_KEY` (fal.ai → Settings → API Keys). Görseller: `deniz/`.
Yerelde deneme (panel, ses ve fal olmadan): `DENIZ_TEST=1 DENIZ_SC=senaryo.json node kaydet.mjs`.
