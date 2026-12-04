// hadidenize.com — gerçek ekran kaydı (Instagram Reels, 1080x1920)
// Sayfayı telefon boyutunda açar, günün senaryosundaki bölümlere yumuşakça kayar, üstte kısa yazılar gösterir,
// Chrome'un ekran akışından kareleri alır ve ffmpeg ile MP4'e çevirir; sonra yönetim paneline yükler.
//
// Ortam değişkenleri:
//   HD_ADMIN  yönetim paneli adresi (ör. https://www.hadidenize.com/admin)   — yoksa yalnızca out/ klasörüne kaydeder
//   HD_TOKEN  paneldeki "Ekran kayıtları" sayfasındaki anahtar
//   HD_SITE   site adresi (varsayılan https://www.hadidenize.com)
//   GUN       takvim günü (YYYY-AA-GG), SENARYO  senaryolar.json içinden ad
//   CHROME    (yerel deneme) Chrome'un yolu
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

let chromium;
try { ({ chromium } = await import('playwright')); } catch { ({ chromium } = await import('playwright-core')); }

const ADMIN = (process.env.HD_ADMIN || '').replace(/\/+$/, '');
const TOKEN = process.env.HD_TOKEN || '';
const SITE = (process.env.HD_SITE || 'https://www.hadidenize.com').replace(/\/+$/, '');
const trDate = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);   // Türkiye günü
const GUN = /^\d{4}-\d{2}-\d{2}$/.test(process.env.GUN || '') ? process.env.GUN : trDate();
const OUT = path.resolve('out');
const W = 390, H = 693, DSF = 1080 / 390;   // 9:16, kareler 1080x1920

// paneldeki "sel" anahtarları → sitedeki bölümler (admin/ig: shot.php ile aynı)
const SEL = {
  hero: '.bhero', gallery: '.gallery', today: '.today', report: '#reports', facts: '#facts, .bfacts', about: '#about', stay: '#stay',
  around: '#around', near: '.block--sand', location: '#location', reviews: '#reviews', filters: '.filters', count: '.results__count',
  results: '#results', map: '.map, [data-map]', now: '.bnow', faq: '#sss', kisaca: '.locfacts', alerts: '.localert',
  shelter: '.shl, main .grid', swim: '.dtab__wrap, .swimlist', airport: '.ap__list', apfacts: '.ap__facts', prices: '.bpp__list',
  been: '.been__stats', pom: '.pom__img, #pom-h', bulten: '#bulten', loctoday: '.loctoday', live: '.bzlive', chips: '.chips',
  fpg: '.fpg__nav', grid: 'main .grid',
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function scenario() {
  const local = JSON.parse(fs.readFileSync(new URL('./senaryolar.json', import.meta.url), 'utf8'));
  if (process.env.SENARYO) {
    const s = local[process.env.SENARYO];
    if (!s) throw new Error('senaryolar.json içinde yok: ' + process.env.SENARYO);
    return Object.assign({ date: GUN, caption: s.hook + '\n\nhadidenize.com — link profilde.' }, s);
  }
  if (ADMIN && TOKEN) {
    const r = await fetch(`${ADMIN}/ig/kayit-api.php?islem=senaryo&gun=${GUN}`, { headers: { 'X-Token': TOKEN } });
    const j = await r.json().catch(() => ({}));
    if (j.ok) return j.senaryo;
    log('Takvimden senaryo alınamadı:', j.error || r.status, '— yedek senaryo kullanılıyor');
  }
  const keys = Object.keys(local).filter(k => !k.startsWith('_'));
  const k = keys[new Date(GUN).getDate() % keys.length];
  return Object.assign({ date: GUN, caption: local[k].hook + '\n\nhadidenize.com — link profilde.' }, local[k]);
}

/** Sayfaya yazı, dokunma ve vurgu katmanlarını ekler */
function overlayScript() {
  const css = `
  #hdx-cap{position:fixed;left:50%;top:92px;transform:translate(-50%,-12px);z-index:2147483646;max-width:340px;width:max-content;
    background:#0A5174;color:#fff;font:800 19px/1.25 Manrope,system-ui,sans-serif;padding:12px 18px;border-radius:16px;text-align:center;
    box-shadow:0 10px 30px rgba(3,32,47,.35);opacity:0;transition:opacity .35s,transform .35s;pointer-events:none}
  #hdx-cap.on{opacity:1;transform:translate(-50%,0)}
  #hdx-cap b{color:#FFD27A}
  #hdx-full{position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:34px;
    background:linear-gradient(160deg,#0A5174,#06344D 60%,#03202F);color:#fff;text-align:center;font-family:Manrope,system-ui,sans-serif;
    transition:opacity .5s;pointer-events:none}
  #hdx-full.off{opacity:0}
  #hdx-full .k{font:800 15px/1 Manrope,system-ui;letter-spacing:.14em;color:#8FD3F2;text-transform:uppercase}
  #hdx-full .h{font:800 34px/1.15 Manrope,system-ui}
  #hdx-full .s{font:700 17px/1.4 Manrope,system-ui;color:rgba(255,255,255,.8)}
  #hdx-full .p{margin-top:10px;background:#F38209;color:#fff;font:800 18px/1 Manrope,system-ui;padding:14px 22px;border-radius:999px}
  .hdx-tap{position:fixed;z-index:2147483646;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;background:rgba(243,130,9,.45);
    border:3px solid #F38209;pointer-events:none;animation:hdxTap .9s ease-out forwards}
  @keyframes hdxTap{0%{transform:scale(.4);opacity:1}70%{transform:scale(1.25);opacity:.9}100%{transform:scale(1.6);opacity:0}}
  .hdx-hl{outline:3px solid #F38209!important;outline-offset:4px;border-radius:14px;box-shadow:0 0 0 10px rgba(243,130,9,.18)!important;transition:outline-color .3s}
  `;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const cap = document.createElement('div'); cap.id = 'hdx-cap'; document.body.appendChild(cap);
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  window.__hdx = {
    full(html) { let f = document.getElementById('hdx-full'); if (!f) { f = document.createElement('div'); f.id = 'hdx-full'; document.body.appendChild(f); } f.innerHTML = html; f.classList.remove('off'); },
    fullOff() { const f = document.getElementById('hdx-full'); if (f) f.classList.add('off'); },
    cap(t) { cap.classList.remove('on'); setTimeout(() => { cap.textContent = t; cap.classList.add('on'); }, t ? 180 : 0); if (!t) cap.textContent = ''; },
    scroll(y, ms) {
      return new Promise(res => {
        const y0 = scrollY, max = document.documentElement.scrollHeight - innerHeight, to = Math.max(0, Math.min(max, y)), t0 = performance.now();
        const f = now => { const p = Math.min(1, (now - t0) / ms); scrollTo(0, y0 + (to - y0) * ease(p)); p < 1 ? requestAnimationFrame(f) : res(); };
        requestAnimationFrame(f);
      });
    },
    tap(x, y) { const d = document.createElement('div'); d.className = 'hdx-tap'; d.style.left = x + 'px'; d.style.top = y + 'px'; document.body.appendChild(d); setTimeout(() => d.remove(), 1000); },
  };
}

async function record(sc) {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'kare'), { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--hide-scrollbars'] });
  const ctx = await browser.newContext({
    viewport: { width: W, height: H }, deviceScaleFactor: DSF, isMobile: true, hasTouch: true, locale: 'tr-TR', timezoneId: 'Europe/Istanbul',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1 hadidenize-kayit',
  });
  // kayıt ziyaret sayılmasın; reklam ve istatistik betikleri yüklenmesin
  await ctx.addInitScript(() => { try { localStorage.setItem('umami.disabled', '1'); localStorage.setItem('cookie_ok', '1'); } catch (e) {} });
  await ctx.route(/umami|googletagmanager|google-analytics|googlesyndication|doubleclick|clarity\.ms/, r => r.abort());
  const page = await ctx.newPage();
  const url = SITE + sc.path;
  log('Açılıyor:', url);
  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  await page.evaluate(async () => {
    document.querySelectorAll('img[loading="lazy"]').forEach(i => { i.loading = 'eager'; });
    document.querySelectorAll('.cookie, #cookie, [data-cookie], .skip').forEach(n => { n.style.display = 'none'; });
    try { await document.fonts.ready; } catch (e) {}
  });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.evaluate(overlayScript);
  // giriş kartı kayıt başlamadan hazır olsun
  const hook = sc.hook || sc.title;
  await page.evaluate(h => window.__hdx.full(`<div class="k">hadidenize.com</div><div class="h">${h}</div><div class="s">Sitenin gerçek ekranı</div>`), esc(hook));
  await sleep(500);

  // --- Chrome ekran akışı: her değişen kare zaman damgasıyla ---
  const cdp = await ctx.newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', async f => {
    const n = frames.length, file = path.join(OUT, 'kare', String(n).padStart(5, '0') + '.jpg');
    fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
    frames.push({ file, t: f.metadata.timestamp });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: 1080, maxHeight: 1920, everyNthFrame: 1 });
  const t0 = Date.now() / 1000;

  await sleep(2300);                                        // giriş kartı
  await page.evaluate(() => window.__hdx.fullOff());
  await sleep(1300);                                        // sayfanın üstü

  const headIdx = { n: 0 };
  for (const [i, st] of (sc.steps || []).entries()) {
    await page.evaluate(t => window.__hdx.cap(t), st.cap);
    const box = await page.evaluate(({ sel, SEL, hi }) => {
      const find = () => {
        for (const k of String(sel || '').split('|').filter(Boolean)) {
          const q = SEL[k] || k; let el = null; try { el = document.querySelector(q); } catch (e) {}
          if (el && el.getBoundingClientRect().height > 4) return el;
        }
        const hs = [...document.querySelectorAll('main h2, main h3')].filter(h => h.getBoundingClientRect().top + scrollY > 300);
        return hs[hi] || null;
      };
      const el = find(); if (!el) return null;
      document.querySelectorAll('.hdx-hl').forEach(n => n.classList.remove('hdx-hl'));
      const r = el.getBoundingClientRect(), head = document.querySelector('.site-head');
      const hh = head ? head.getBoundingClientRect().height : 56;
      return { y: r.top + scrollY - hh - 70, h: r.height, idx: [...document.querySelectorAll('*')].indexOf(el) };
    }, { sel: st.sel, SEL, hi: headIdx.n });
    if (!st.sel || !box) headIdx.n++;
    if (box) {
      await page.evaluate(y => window.__hdx.scroll(y, 1200), box.y);
      await sleep(350);
      // bölümü vurgula ve içindeki ilk düğmeye/linke "dokun"
      await page.evaluate(idx => {
        const el = document.querySelectorAll('*')[idx]; if (!el) return;
        el.classList.add('hdx-hl');
        const t = el.querySelector('button, a, [role="tab"], label') || el, r = t.getBoundingClientRect();
        const x = Math.min(innerWidth - 30, Math.max(30, r.left + Math.min(r.width, 300) / 2)), y = Math.min(innerHeight - 60, Math.max(140, r.top + Math.min(r.height, 80) / 2));
        window.__hdx.tap(x, y);
      }, box.idx);
      await sleep(2300);
      // uzun bölümde biraz daha aşağı kay (listeyi göster)
      if (box.h > H * 0.9) { await page.evaluate(y => window.__hdx.scroll(y, 1400), box.y + Math.min(box.h - H * 0.6, H * 0.8)); await sleep(900); }
    } else {
      await page.evaluate(() => window.__hdx.scroll(scrollY + innerHeight * 0.7, 1200));
      await sleep(2400);
    }
    if (i === sc.steps.length - 1) await page.evaluate(() => document.querySelectorAll('.hdx-hl').forEach(n => n.classList.remove('hdx-hl')));
  }
  await page.evaluate(() => window.__hdx.cap(''));
  await page.evaluate(() => window.__hdx.full(`<div class="k">Kaydet</div><div class="h">Tatilde lazım olacak</div><div class="s">Her gün güncel deniz, dalga ve plaj bilgisi</div><div class="p">hadidenize.com · link profilde</div>`));
  await sleep(3200);
  const t1 = Date.now() / 1000;
  await cdp.send('Page.stopScreencast').catch(() => {});
  await sleep(300);
  await browser.close();
  if (frames.length < 10) throw new Error('Yeterli kare alınamadı (' + frames.length + ')');
  log('Kare sayısı:', frames.length, 'süre:', (t1 - t0).toFixed(1), 'sn');
  return { frames, end: frames[0].t + (t1 - t0) };
}

function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function encode({ frames, end }, name) {
  // değişken aralıklı kareler → 30 fps sabit video
  const lines = [];
  frames.forEach((f, i) => {
    const next = i < frames.length - 1 ? frames[i + 1].t : end;
    lines.push(`file '${f.file}'`, `duration ${Math.max(0.001, next - f.t).toFixed(4)}`);
  });
  lines.push(`file '${frames[frames.length - 1].file}'`);
  const list = path.join(OUT, 'kareler.txt');
  fs.writeFileSync(list, lines.join('\n'));
  const out = path.join(OUT, name);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list,
    '-vf', 'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=white,fps=30,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-profile:v', 'high', '-movflags', '+faststart', out], { stdio: 'inherit' });
  return out;
}

async function upload(file, sc) {
  if (!ADMIN || !TOKEN) { log('HD_ADMIN/HD_TOKEN yok: yalnızca kaydedildi →', file); return; }
  const fd = new FormData();
  fd.append('video', new Blob([fs.readFileSync(file)], { type: 'video/mp4' }), path.basename(file));
  fd.append('baslik', sc.title || ''); fd.append('gun', sc.date || GUN); fd.append('aciklama', sc.caption || ''); fd.append('sayfa', SITE + sc.path);
  const r = await fetch(`${ADMIN}/ig/kayit-api.php?islem=yukle`, { method: 'POST', headers: { 'X-Token': TOKEN }, body: fd });
  const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
  if (!j.ok) throw new Error('Yükleme başarısız: ' + j.error);
  log('Yüklendi:', j.file);
}

const sc = await scenario();
log('Senaryo:', sc.title, '·', sc.path, '·', (sc.steps || []).length, 'adım');
const rec = await record(sc);
const file = encode(rec, `${sc.date || GUN}-kayit.mp4`);
log('Video:', file, (fs.statSync(file).size / 1048576).toFixed(1), 'MB');
fs.rmSync(path.join(OUT, 'kare'), { recursive: true, force: true });
await upload(file, sc);
