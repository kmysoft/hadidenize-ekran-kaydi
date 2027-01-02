// Reels viral formülü 2 — kurgu (kmybilisim ortak kuralı, 02.01.2027; 3 site aynı). Senaryo "kurgu: 2" gönderirse ugc3Uret bunu kullanır.
//  - Altyazı konuşmayla eş zamanlı 2-4 kelimelik parçalar; her parçada bir vurgu kelimesi iri ve marka renginde, sayılar en iri;
//    düz metin kalın (Manrope), duygu kelimesi italik (ikinci yazı karakteri).
//  - Görüntü 4-6 sn'de bir değişir: anlatıcı → tam ekran başlık kartı (koyu dokulu zemin) → ekran kaydı.
//  - Bölüm etiketi ("1. adım", "2. adım") üstte küçük; bölüm başında aynı etiket tam ekran.
//  - Ezber bozan cümle ekranda kırmızı çizgiyle üstü çizilerek gösterilir.
//  - 3. klipte ilk saniyelerin küçük kopyası (polaroid) 1 sn görünür ("parantezi kapat").
//  - Köşede sürekli marka hesabı; son 3 sn marka kartı + "açıklamayı oku ↓". Kapak (son kare): 2-4 kelimelik iri başlık kartı.
// Bütün yazılar ve kartlar Chromium'da HTML olarak çizilip PNG'ye çevrilir, ffmpeg ile zamanında üst üste bindirilir.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const W = 1080, H = 1920;
const trk = s => String(s).normalize('NFKC').replace(/İ/g, 'i').replace(/I/g, 'ı').toLocaleLowerCase('tr-TR').replace(/[^\p{L}\p{N}]/gu, '');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const benzer = (a, b) => { a = trk(a); b = trk(b); if (!a || !b) return false; if (a === b) return true; const k = Math.min(a.length, b.length, 5); return k >= 4 && a.slice(0, k) === b.slice(0, k); };
const heceler = s => Math.max(1, (String(s).match(/[aeıioöuüâîû]/giu) || []).length);

/** İkinci yazı karakteri (duygu kelimeleri için italik serif): bir kez indirilir; olmazsa Manrope eğik kullanılır */
async function italikFont(log) {
  const d = path.join(os.homedir(), '.cache', 'hd-font'); fs.mkdirSync(d, { recursive: true });
  const f = path.join(d, 'PlayfairDisplay-Italic.ttf');
  if (fs.existsSync(f) && fs.statSync(f).size > 50000) return f;
  try {
    const r = await fetch('https://github.com/google/fonts/raw/main/ofl/playfairdisplay/PlayfairDisplay-Italic%5Bwght%5D.ttf', { signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    return f;
  } catch (e) { log('İtalik yazı karakteri indirilemedi, Manrope eğik kullanılacak:', String(e.message || e).slice(0, 120)); return null; }
}

/** Metni 2-4 kelimelik parçalara böler (noktalamada keser; sayı kendi parçasında öne çıkar) */
export function parcala(metin) {
  const w = String(metin).split(/\s+/).filter(Boolean), out = []; let cur = [];
  const bitir = () => { if (cur.length) out.push(cur), cur = []; };
  for (const x of w) {
    cur.push(x);
    const son = /[.?!,:;]$/.test(x), n = cur.length;
    if ((son && n >= 2) || n >= 4 || (n >= 3 && /\d/.test(x))) bitir();
  }
  bitir();
  // tek kelime kalan parça öncekiyle birleşir (4'ü aşmıyorsa)
  for (let i = out.length - 1; i > 0; i--) if (out[i].length === 1 && out[i - 1].length < 4) { out[i - 1].push(...out[i]); out.splice(i, 1); }
  return out;
}

/** Parçanın vurgu kelimesi: sayı > senaryonun vurgu listesi > en uzun kelime */
function vurguSec(parca, vurgu) {
  let i = parca.findIndex(x => /\d/.test(x));
  if (i >= 0) return { i, tur: 'n' };
  i = parca.findIndex(x => (vurgu || []).some(v => String(v).split(/\s+/).some(vv => benzer(x, vv))));
  if (i >= 0) return { i, tur: 'v' };
  let en = 0; parca.forEach((x, j) => { if (trk(x).length > trk(parca[en]).length) en = j; });
  return { i: en, tur: 'v' };
}

export async function kurgu2(o) {
  const { chromium, tmp, OUT, govde, dur, segs, t0, sn, ortaD, par0File, k3s, sc, logoFile, etiketFile, manrope, manrope5, log } = o;
  const v2 = sc.v2 || {};
  const RENK = /^#[0-9a-f]{6}$/i.test(v2.vurgu_renk || '') ? v2.vurgu_renk : '#FF4500';
  const ZEMIN = /^#[0-9a-f]{6}$/i.test(v2.zemin || '') ? v2.zemin : '#141518';
  const HESAP = String(v2.hesap || ('@' + String(sc.alan || 'otokiyas.tr')));
  const ital = await italikFont(log);
  const fu = f => { const e = path.extname(f).toLowerCase(); const m = { '.ttf': 'font/ttf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }[e] || 'application/octet-stream';
    return `data:${m};base64,` + fs.readFileSync(f).toString('base64'); };   // setContent sayfası file:// okuyamaz: gömülü
  const css = `@font-face{font-family:M;src:url('${fu(manrope)}');font-weight:700}@font-face{font-family:M5;src:url('${fu(manrope5)}');font-weight:500}`
    + (ital ? `@font-face{font-family:I;src:url('${fu(ital)}');font-style:italic}` : '')
    + `*{margin:0;padding:0;box-sizing:border-box}html,body{background:transparent}body{font-family:M,sans-serif;color:#fff}`
    + `.zemin{position:absolute;inset:0;background:radial-gradient(120% 80% at 30% 20%,${ZEMIN}ee,${ZEMIN} 60%,#000 140%)}`
    + `.doku{position:absolute;inset:0;opacity:.22;background-image:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='3' stitchTiles='stitch'/></filter><rect width='100%' height='100%' filter='url(%23n)' opacity='.9'/></svg>")}`
    + `.ital{font-family:${ital ? 'I,serif' : 'M,sans-serif'};font-style:italic;font-weight:${ital ? 600 : 700}}`;
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--allow-file-access-from-files'] });
  const page = await (await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })).newPage();
  let no = 0;
  const png = async (govdeHtml, { w = W, h = H, seffaf = true } = {}) => {
    const f = path.join(tmp, `k2-${String(no++).padStart(3, '0')}.png`);
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body style="width:${w}px;height:${h}px;position:relative;overflow:hidden">${govdeHtml}</body></html>`, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: f, omitBackground: seffaf, clip: { x: 0, y: 0, width: w, height: h } });
    return f;
  };
  const kelimeHtml = (parca, vurgu, duygu) => {
    const vs = vurguSec(parca, vurgu);
    return parca.map((x, i) => {
      const d = (duygu || []).some(dd => benzer(x, dd));
      const cls = i === vs.i ? (vs.tur === 'n' ? 'n' : 'v') : '';
      return `<span class="w ${cls} ${d ? 'ital' : ''}">${esc(x)}</span>`;
    }).join(' ');
  };
  const overlay = [];   // {f, a, b, x, y}
  try {
    // 1) altyazı parçaları (konuşmayla eş zamanlı: her bölümde hece payına göre)
    const altCss = `<style>.cap{position:absolute;left:0;right:0;top:0;bottom:0;display:flex;flex-wrap:wrap;justify-content:center;align-content:center;gap:0 22px;padding:0 30px;text-align:center;line-height:1.02}`
      + `.w{font-size:84px;font-weight:700;color:#fff;-webkit-text-stroke:3px rgba(0,0,0,.55);paint-order:stroke fill;text-shadow:0 6px 18px rgba(0,0,0,.55)}`
      + `.w.v{font-size:118px;color:${RENK}}.w.n{font-size:160px;color:${RENK};letter-spacing:-2px}</style>`;
    let sayac = 0, kancaSon = 0;
    const kCss = `<style>.cap{position:absolute;inset:0;display:flex;flex-wrap:wrap;justify-content:center;align-content:center;gap:0 20px;padding:0 40px;text-align:center;line-height:1.05}`
      + `.w{font-size:96px;font-weight:700;color:#fff;-webkit-text-stroke:4px rgba(0,0,0,.6);paint-order:stroke fill;text-shadow:0 6px 18px rgba(0,0,0,.55)}.w.g{visibility:hidden}</style>`;
    for (const [si, s0] of segs.entries()) {
      let s = s0;
      // kanca (viral formül 2.1): 1. klibin ilk cümlesi kelime kelime beliren kalın beyaz yazı
      const kc = String(v2.kanca_cumle || '').trim();
      if (si === 0 && kc && trk(s.text).startsWith(trk(kc).slice(0, Math.min(trk(kc).length, 12)))) {
        const kw = s.text.split(/\s+/).filter(Boolean).slice(0, kc.split(/\s+/).filter(Boolean).length);
        const dk = (s.b - s.a) * heceler(kw.join(' ')) / heceler(s.text);
        const topH = kw.reduce((t, w) => t + heceler(w), 0); let t = s.a;
        for (let i = 0; i < kw.length; i++) {
          const d = dk * heceler(kw[i]) / topH;
          const f = await png(kCss + `<div class="cap">${kw.map((w, j) => `<span class="w ${j > i ? 'g' : ''}">${esc(w)}</span>`).join(' ')}</div>`, { w: 1040, h: 420 });
          overlay.push({ f, a: t, b: i === kw.length - 1 ? s.a + dk + 0.25 : t + d - 0.01, x: 20, y: 1060, ad: 'kanca' }); t += d;
        }
        kancaSon = s.a + dk;
        s = { a: s.a + dk + 0.25, b: s.b, text: s.text.split(/\s+/).filter(Boolean).slice(kw.length).join(' ') };
        log(`Kurgu 2: kanca ${kw.length} kelime, ${dk.toFixed(1)} sn`);
      }
      const ps = parcala(s.text); if (!ps.length || s.b - s.a < 0.4) continue;
      const top = ps.reduce((t, p) => t + heceler(p.join(' ')), 0);
      let t = s.a;
      for (const p of ps) {
        const d = (s.b - s.a) * heceler(p.join(' ')) / top;
        const f = await png(altCss + `<div class="cap">${kelimeHtml(p, v2.vurgu, v2.duygu)}</div>`, { w: 1040, h: 420 });
        overlay.push({ f, a: t, b: t + d - 0.02, x: 20, y: 1060, ad: 'alt' }); t += d; sayac++;
      }
    }
    log(`Kurgu 2: ${sayac} altyazı parçası`);
    // 2) köşede marka hesabı (sürekli) — üst sağ, yapay zekâ etiketinin karşısı
    const hesapF = await png(`<div style="position:absolute;right:0;top:0;display:flex;align-items:center;gap:12px;background:rgba(0,0,0,.45);border-radius:40px;padding:10px 24px 10px 12px">`
      + `<img src="${fu(logoFile)}" style="height:52px;width:52px;object-fit:contain;background:#fff;border-radius:50%;padding:6px">`
      + `<span style="font-size:36px;font-weight:700">${esc(HESAP)}</span></div>`, { w: 560, h: 90 });
    // 3) 1. klipte tam ekran başlık kartı: ezber → üstü kırmızı çizgiyle çizilen cümle; sayı → iri sayı ve hook
    const kartA = Math.max(1.6, kancaSon + 0.6, t0 * 0.42), kartB = Math.min(t0 - 0.25, Math.max(t0 * 0.8, kartA + 1.6));
    const zemin = `<div class="zemin"></div><div class="doku"></div>`;
    if (kartB - kartA > 0.8) {
      if (v2.ezber) {
        const cumle = esc(String(v2.ezber).replace(/\.$/, ''));
        const yap = (oran) => png(`${zemin}<div style="position:absolute;left:90px;right:90px;top:0;bottom:0;display:flex;align-items:center;justify-content:center">`
          + `<div style="font-size:96px;line-height:1.3;text-align:center"><span style="background:linear-gradient(#E11D2E,#E11D2E) no-repeat 0 58%/${Math.round(oran * 100)}% 22px;-webkit-box-decoration-break:clone;box-decoration-break:clone;padding:0 8px">${cumle}</span></div></div>`, { seffaf: false });
        const adim = 8, ciz = 0.6, bas = kartA + 0.5;
        overlay.push({ f: await yap(0), a: kartA, b: bas, x: 0, y: 0, ad: 'kart' });
        for (let i = 1; i <= adim; i++) overlay.push({ f: await yap(i / adim), a: bas + ciz * (i - 1) / adim, b: i === adim ? kartB : bas + ciz * i / adim, x: 0, y: 0, ad: 'kart' });
      } else {
        const sayi = (v2.sayilar || [])[0] || '';
        const hook = String(v2.hook || '').replace(sayi, '').replace(/\s+/g, ' ').trim();
        const f = await png(`${zemin}<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:30px;padding:0 90px;text-align:center">`
          + (sayi ? `<div style="font-size:230px;line-height:1;color:${RENK};letter-spacing:-4px">${esc(sayi)}</div>` : '')
          + `<div style="font-size:78px;line-height:1.15">${esc(hook)}</div></div>`, { seffaf: false });
        overlay.push({ f, a: kartA, b: kartB, x: 0, y: 0, ad: 'kart' });
      }
    }
    // 4) bölümler: başta tam ekran "1. adım" kartı, sonra üstte küçük etiket + sayfa adı
    const adimlar = v2.adimlar || ['1. adım', '2. adım'];
    for (let i = 0; i < 2; i++) {
      const a = t0 + (i === 0 ? 0 : sn[0]), b = t0 + (i === 0 ? sn[0] : ortaD);
      const baslik = String(((sc.sayfalar || [])[i] || {}).yazi || '');
      const tam = await png(`${zemin}<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:34px;text-align:center;padding:0 80px">`
        + `<div style="font-size:60px;font-weight:700;letter-spacing:6px;color:${RENK};text-transform:uppercase">${esc(adimlar[i])}</div>`
        + `<div style="font-size:104px;line-height:1.1">${esc(baslik)}</div></div>`, { seffaf: false });
      overlay.push({ f: tam, a, b: Math.min(b, a + 0.85), x: 0, y: 0, ad: 'kart' });
      const et = await png(`<div style="position:absolute;left:50%;top:0;transform:translateX(-50%);display:flex;align-items:center;gap:16px;background:${ZEMIN}f0;border-radius:18px;padding:14px 26px;white-space:nowrap">`
        + `<span style="background:${RENK};border-radius:10px;padding:6px 14px;font-size:34px;letter-spacing:2px;text-transform:uppercase">${esc(adimlar[i])}</span>`
        + `<span style="font-size:44px">${esc(baslik)}</span></div>`, { w: 1040, h: 110 });
      overlay.push({ f: et, a: a + 0.85, b, x: 20, y: 236, ad: 'etiket' });
    }
    // 5) 3. klip: süper kanca tam ekran kartı (konuşmanın başında), ardından polaroid (ilk saniyelerin küçük kopyası, 1 sn)
    const k3Dur = dur - k3s;
    if (v2.kanca && k3Dur > 3) {
      const kh = esc(String(v2.kanca).replace(/\.$/, ''));
      const kf = await png(`${zemin}<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:0 80px;text-align:center">`
        + `<div style="font-size:120px;line-height:1.08">${kh.replace(/(\d[\d.,+]*)/g, `<span style="color:${RENK};font-size:170px">$1</span>`)}</div></div>`, { seffaf: false });
      overlay.push({ f: kf, a: k3s + 0.05, b: k3s + Math.min(1.7, k3Dur * 0.3), x: 0, y: 0, ad: 'kart' });
    }
    const polA = k3s + Math.min(2.0, k3Dur * 0.35), polB = polA + 1.0;
    // 6) marka kartı (son 3 sn) ve kapak (son kare: 2-4 kelimelik iri başlık; yazı ortadaki 1080x1350 alanda)
    const markaF = await png(`${zemin}<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:40px">`
      + `<img src="${fu(logoFile)}" style="width:420px;background:#fff;border-radius:36px;padding:30px">`
      + `<div style="font-size:84px">${esc(HESAP)}</div>`
      + `<div style="font-size:58px;color:${RENK}">açıklamayı oku ↓</div></div>`, { seffaf: false });
    const kapakPng = await png(`${zemin}<div style="position:absolute;left:0;right:0;top:285px;height:1350px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:50px;padding:0 90px;text-align:center">`
      + `<div style="font-size:150px;line-height:1.12;letter-spacing:-2px;color:#141518;transform:rotate(-2deg)"><span style="background:#FFD60A;padding:4px 26px;border-radius:14px;-webkit-box-decoration-break:clone;box-decoration-break:clone">${esc(String(v2.kapak || sc.title || '').trim())}</span></div>`
      + `<div style="display:flex;align-items:center;gap:16px"><img src="${fu(logoFile)}" style="height:74px;background:#fff;border-radius:14px;padding:8px"><span style="font-size:48px;color:${RENK}">${esc(HESAP)}</span></div></div>`, { seffaf: false });
    // 7) ffmpeg: gövde + bindirmeler + polaroid + etiket/hesap, sonra marka kartı
    const inputs = ['-i', govde, '-i', par0File, '-i', etiketFile, '-i', hesapF];
    const fc = [];
    let cur = '[0:v]';
    fc.push(`[1:v]trim=start=0.2:duration=1.0,setpts=PTS-STARTPTS+${polA.toFixed(3)}/TB,scale=300:534,pad=328:620:14:14:white,rotate=-4*PI/180:c=none:ow=rotw(-4*PI/180):oh=roth(-4*PI/180),format=rgba[pol]`);
    overlay.forEach((ov, i) => {
      inputs.push('-i', ov.f);
      const n = i + 4, nx = `[o${i}]`;
      fc.push(`${cur}[${n}:v]overlay=${ov.x}:${ov.y}:enable='between(t,${ov.a.toFixed(3)},${ov.b.toFixed(3)})'${nx}`);
      cur = nx;
    });
    fc.push(`${cur}[pol]overlay=W-w-70:360:eof_action=pass:enable='between(t,${polA.toFixed(3)},${polB.toFixed(3)})'[p1]`);
    fc.push(`[2:v]scale=440:-1,format=rgba[et]`, `[p1][et]overlay=28:40[p2]`, `[p2][3:v]overlay=W-w-28:34,format=yuv420p,setsar=1[a]`);
    inputs.push('-loop', '1', '-framerate', '30', '-t', '3', '-i', markaF);
    const mi = overlay.length + 4;
    fc.push(`[${mi}:v]format=yuv420p,setsar=1,fade=t=in:st=0:d=0.25[c]`, `anullsrc=r=48000:cl=stereo,atrim=0:3[cs]`, `[0:a]atrim=0:${dur.toFixed(2)},asetpts=PTS-STARTPTS[as]`, `[a][as][c][cs]concat=n=2:v=1:a=1[v][au]`);
    const out = path.join(OUT, 'ugc.mp4');
    const fcF = path.join(tmp, 'kurgu2.fc'); fs.writeFileSync(fcF, fc.join(';\n'));
    execFileSync('ffmpeg', ['-y', '-v', 'error', ...inputs, '-filter_complex_script', fcF, '-map', '[v]', '-map', '[au]', '-r', '30',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', out], { stdio: 'inherit' });
    const kapak = path.join(OUT, 'kapak.jpg');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', kapakPng, '-q:v', '2', kapak]);
    log(`Kurgu 2: ${overlay.length} bindirme, polaroid ${polA.toFixed(1)} sn, kapak "${v2.kapak || ''}"`);
    return { out, kapak };
  } finally { await browser.close().catch(() => {}); }
}
