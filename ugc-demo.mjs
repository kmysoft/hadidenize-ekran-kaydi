// UGC DEMO (tek seferlik, yayına gitmez): 2 Veo klibi (açılış + kapanış) + ortada sitenin gerçek ekran kaydı.
// Ortadaki bölümde ses: Veo klibinin sesi (aynı anlatıcı) ekran kaydının üzerine konur.
// Girdi (env): HD_ADMIN, VID, ACILIS, KAPANIS, ORTA_SES (klip no ya da boş), SAYFALAR ("yol|yazı;yol|yazı"), SITE
// Çıktı: out/ugc-demo.mp4
import { chromium } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('out'); fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const ADMIN = String(process.env.HD_ADMIN || 'https://www.hadidenize.com/admin').replace(/\/+$/, '');
const SITE = String(process.env.SITE || 'https://www.hadidenize.com').replace(/\/+$/, '');
const VID = process.env.VID || 'u261228mert01';
const ACILIS = Number(process.env.ACILIS || 1), KAPANIS = Number(process.env.KAPANIS || 4);
const ORTA_SES = process.env.ORTA_SES ? Number(process.env.ORTA_SES) : 0;
const SAYFALAR = String(process.env.SAYFALAR || '/bugun-yuzmeye-uygun-plajlar/tr|Bugün yüzmeye uygun plajlar;/tatil-planla/tr|Tatil planla').split(';').map((s) => { const [yol, yazi] = s.split('|'); return { yol, yazi }; });
const F7 = path.resolve('deniz/Manrope-700.ttf');
const log = (...a) => console.log('[demo]', ...a);
const ff = (args) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
const sure = (f) => Number(String(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f])).trim());
const V = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '30'];
const A = ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'];

async function indir(url, f) {
  const r = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`İndirilemedi (${r.status}): ${url}`);
  fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
}

// Konuşmanın başladığı/bittiği yer (ffmpeg silencedetect, stderr) → baştaki/sondaki sessiz kısım kesilir
function aralik(f) {
  const r = execSync2(['-v', 'info', '-i', f, '-af', 'silencedetect=noise=-35dB:d=0.25', '-f', 'null', '-']), d = sure(f);
  let a = 0, b = d;
  const bas = [...r.matchAll(/silence_start: ([\d.]+)/g)].map((m) => +m[1]), son = [...r.matchAll(/silence_end: ([\d.]+)/g)].map((m) => +m[1]);
  if (bas.length && bas[0] < 0.05 && son.length) a = Math.max(0, son[0] - 0.1);
  const sonBas = bas[bas.length - 1];
  if (bas.length && sonBas > 2 && (son.length < bas.length || son[son.length - 1] >= d - 0.5)) b = Math.min(d, sonBas + 0.25);
  if (b - a < 2) { a = 0; b = d; }
  return { a, b };
}
function execSync2(args) { const r = spawnSync('ffmpeg', args, { encoding: 'utf8' }); return (r.stderr || '') + (r.stdout || ''); }

// Klip → 1080x1920, sessiz baş/son kesilmiş
function klipHazirla(no) {
  const ham = path.join(OUT, `ham${no}.mp4`), g = path.join(OUT, `klip${no}.mp4`);
  const { a, b } = aralik(ham);
  ff(['-ss', a.toFixed(3), '-to', b.toFixed(3), '-i', ham, '-vf', 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,setsar=1', '-af', 'aresample=48000,aformat=channel_layouts=stereo,loudnorm=I=-14:TP=-1.5', ...V, ...A, g]);
  log(`Klip ${no}: ${a.toFixed(2)}–${b.toFixed(2)} sn`);
  return g;
}

// Sayfanın telefon ekranında yavaş kaydırmalı gerçek kaydı
async function kaydet(yol, sn, dosya) {
  if (process.env.SAHTE_EKRAN) { ff(['-f', 'lavfi', '-i', `testsrc2=s=1080x1920:r=30:d=${sn}`, '-an', ...V, dosya]); return; }   // yerel deneme
  // Kare kare: her karede kaydırma konumu belirlenir, ekran görüntüsü alınır → akıcı ve keskin (1080 genişlik)
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--hide-scrollbars'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 693 }, deviceScaleFactor: 1080 / 390, isMobile: true, hasTouch: true, locale: 'tr-TR',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1 HDKayit' });
  await ctx.addInitScript(() => { try { localStorage.setItem('umami.disabled', '1'); localStorage.setItem('cookie_ok', '1'); } catch (e) {} });
  await ctx.route(/umami|googletagmanager|google-analytics|googlesyndication|doubleclick|clarity\.ms/, (r) => r.abort());
  const page = await ctx.newPage();
  await page.goto(SITE + yol, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  await page.addStyleTag({ content: 'html{scroll-behavior:auto!important}' }).catch(() => {});
  await page.waitForTimeout(2000);
  const h = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  const hedef = Math.min(h, 1800), FPS = 30, n = Math.round(sn * FPS), dur = Math.round(FPS * 1.2);   // ilk ve son 1,2 sn durur
  const kd = path.join(OUT, 'kare-' + path.basename(dosya, '.mp4')); fs.mkdirSync(kd, { recursive: true });
  for (let i = 0; i < n; i++) {
    const u = Math.min(1, Math.max(0, (i - dur) / Math.max(1, n - 2 * dur)));
    await page.evaluate((y) => scrollTo(0, y), Math.round(hedef * (0.5 - 0.5 * Math.cos(Math.PI * u))));
    await page.screenshot({ path: path.join(kd, String(i).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 88 });
  }
  await ctx.close(); await browser.close();
  ff(['-framerate', String(FPS), '-i', path.join(kd, '%04d.jpg'), '-vf', 'scale=1080:-2,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=0x06344D,setsar=1', '-an', ...V, dosya]);
}

// Ekran kaydı + üstte başlık + (varsa) anlatıcının sesi
function ortaBolum(ekran, yazi, ses, cikti) {
  const yf = path.join(OUT, path.basename(cikti) + '.txt'); fs.writeFileSync(yf, yazi);
  const d = sure(ekran);
  const vf = `drawtext=fontfile=${F7}:textfile=${yf}:expansion=none:fontsize=58:fontcolor=white:box=1:boxcolor=0x06344D@0.92:boxborderw=24:x=(w-text_w)/2:y=110`;
  if (ses) {
    ff(['-i', ekran, '-i', ses, '-filter_complex', `[0:v]${vf}[v];[1:a]apad,atrim=0:${d.toFixed(2)},aresample=48000,aformat=channel_layouts=stereo[a]`, '-map', '[v]', '-map', '[a]', ...V, ...A, cikti]);
  } else {
    ff(['-i', ekran, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-filter_complex', `[0:v]${vf}[v]`, '-map', '[v]', '-map', '1:a', '-t', d.toFixed(2), ...V, ...A, cikti]);
  }
}

(async () => {
  for (const no of new Set([ACILIS, KAPANIS, ORTA_SES].filter(Boolean))) await indir(`${ADMIN}/ig/uploads/ugc/${VID}/${no}.mp4`, path.join(OUT, `ham${no}.mp4`));
  const ac = klipHazirla(ACILIS), ka = klipHazirla(KAPANIS);
  let sesDosya = null, sesSure = 0;
  if (ORTA_SES) { const k = klipHazirla(ORTA_SES); sesDosya = path.join(OUT, 'orta-ses.wav'); ff(['-i', k, '-vn', '-ar', '48000', '-ac', '2', sesDosya]); sesSure = sure(sesDosya); }
  const parcalar = [ac];
  for (let i = 0; i < SAYFALAR.length; i++) {
    const s = SAYFALAR[i], son = i === SAYFALAR.length - 1;
    const sn = son && sesDosya ? Math.max(9, Math.ceil(sesSure) + 1) : 7;   // sesli bölüm sesi kadar (en az 9 sn), diğerleri 7 sn
    const ekran = path.join(OUT, `ekran${i}.mp4`); await kaydet(s.yol, sn, ekran);
    const o = path.join(OUT, `orta${i}.mp4`); ortaBolum(ekran, s.yazi, son ? sesDosya : null, o); parcalar.push(o);
    log('Sayfa:', s.yol, sn, 'sn');
  }
  parcalar.push(ka);
  // logo köşede + kapanış kartı
  const logo = path.join(OUT, 'logo.png'); await indir(`${ADMIN}/ig/assets/hadidenize-logo.png`, logo);
  const lst = path.join(OUT, 'liste.txt'); fs.writeFileSync(lst, parcalar.map((p) => `file '${p}'`).join('\n'));
  const govde = path.join(OUT, 'govde.mp4'); ff(['-f', 'concat', '-safe', '0', '-i', lst, ...V, ...A, govde]);
  const alan = path.join(OUT, 'alan.txt'); fs.writeFileSync(alan, 'hadidenize.com');
  const lnk = path.join(OUT, 'link.txt'); fs.writeFileSync(lnk, 'link profilde');
  const etk = path.join(OUT, 'etiket.txt'); fs.writeFileSync(etk, 'Yapay zekâ ile oluşturuldu');
  const out = path.join(OUT, 'ugc-demo.mp4');
  ff(['-i', govde, '-i', logo, '-filter_complex', [
    `[1:v]scale=200:-1,format=rgba[lg]`,
    `[0:v][lg]overlay=W-w-30:40,drawtext=fontfile=${F7}:textfile=${etk}:expansion=none:fontsize=30:fontcolor=white:box=1:boxcolor=black@0.45:boxborderw=10:x=30:y=48,format=yuv420p,setsar=1[a]`,
    `color=c=white:s=1080x1920:r=30:d=3[kz]`, `[1:v]scale=520:-1[lg2]`,
    `[kz][lg2]overlay=(W-w)/2:(H-h)/2-140,drawtext=fontfile=${F7}:textfile=${alan}:expansion=none:fontsize=72:fontcolor=0x06344D:x=(w-text_w)/2:y=h/2+40,drawtext=fontfile=${F7}:textfile=${lnk}:expansion=none:fontsize=42:fontcolor=0xF38209:x=(w-text_w)/2:y=h/2+140,format=yuv420p,setsar=1[c]`,
    `anullsrc=r=48000:cl=stereo,atrim=0:3[cs]`,
    `[a][0:a][c][cs]concat=n=2:v=1:a=1[v][au]`].join(';'), '-map', '[v]', '-map', '[au]', ...V, ...A, '-movflags', '+faststart', out]);
  log('Video hazır:', out, sure(out).toFixed(1), 'sn', (fs.statSync(out).size / 1048576).toFixed(1), 'MB');
})().catch((e) => { console.error(e); process.exit(1); });
