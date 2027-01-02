// hadidenize.com / otokiyas.tr — gerçek ekran kaydı (Instagram Reels, 1080x1920)
// Site görünümü (renkler, yazılar, bölüm seçicileri) panelin gönderdiği senaryodaki "site" alanından gelir; yoksa hadidenize varsayılanları.
// Sayfayı telefon boyutunda açar, günün senaryosundaki bölümlere yumuşakça kayar, üstte kısa yazılar gösterir,
// Chrome'un ekran akışından kareleri alır ve ffmpeg ile MP4'e çevirir; sonra yönetim paneline yükler.
//
// Ortam değişkenleri:
//   HD_ADMIN  yönetim paneli adresi (ör. https://www.hadidenize.com/admin)   — yoksa yalnızca out/ klasörüne kaydeder
//   HD_TOKEN  paneldeki "Ekran kayıtları" sayfasındaki anahtar
//   HD_SITE   site adresi (varsayılan https://www.hadidenize.com; panel senaryoda site.url ile değiştirebilir)
//   GUN       takvim günü (YYYY-AA-GG), SENARYO  senaryolar.json içinden ad, SURE  en az kaç saniye (varsayılan 48)
//   CHROME    (yerel deneme) Chrome'un yolu
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import { parcaliYukle as parcaliYukleLib } from './yukle-lib.mjs';
import { hizala } from './klip-dinle.mjs';

let chromium;
try { ({ chromium } = await import('playwright')); } catch { ({ chromium } = await import('playwright-core')); }

// gizli değer elle girilir: boşluk/tırnak temizlenir, https:// unutulduysa eklenir
const cleanUrl = v => { v = String(v || '').trim().replace(/^["']|["']$/g, '').replace(/\/+$/, ''); return v && !/^https?:\/\//i.test(v) ? 'https://' + v : v; };
const ADMIN = cleanUrl(process.env.HD_ADMIN);
const TOKEN = process.env.HD_TOKEN || '';
const SITE = (process.env.HD_SITE || 'https://www.hadidenize.com').replace(/\/+$/, '');
const trDate = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);   // Türkiye günü
const GUN = /^\d{4}-\d{2}-\d{2}$/.test(process.env.GUN || '') ? process.env.GUN : trDate();
const ISTEK = /^[a-f0-9]{6,20}$/.test(process.env.ISTEK || '') ? process.env.ISTEK : '';   // panelden gelen kayıt isteği
let BASE_URL = SITE;
const OUT = path.resolve('out');
const W = 390, H = 693, DSF = 1080 / 390;   // 9:16, kareler 1080x1920

// paneldeki "sel" anahtarları → sitedeki bölümler (admin/ig: shot.php ile aynı)
const SEL = {
  hero: '.bhero', gallery: '.gallery', today: '.today', report: '#reports', facts: '#facts, .bfacts', about: '#about', stay: '#stay',
  around: '#around', near: '.block--sand', location: '#location', reviews: '#reviews', filters: '.filters', count: '.results__count',
  results: '#results', map: '.map, [data-map]', now: '.bnow', faq: '#sss', kisaca: '.locfacts', alerts: '.localert',
  shelter: '.shl, main .grid', swim: '.dtab__wrap, .swimlist', airport: '.ap__list', apfacts: '.ap__facts', prices: '.bpp__list',
  been: '.been__stats', pom: '.pom__img, #pom-h', bulten: '#bulten', loctoday: '.loctoday', live: '.bzlive', chips: '.chips',
  fpg: '.fpg__nav', grid: 'main .grid', bvid: '.bvid', cmp: '.cmp', search: 'input[type="search"]',
};

// Sitenin görünüm profili: renkler, giriş/kapanış yazıları, bölüm seçicileri. Panel senaryoda "site" ile değiştirir.
// Seçici "h:Metin" ise o metni içeren başlık (h1–h6) bulunur (sınıf adı bilinmeyen sitelerde).
const PROFIL = {
  brand: 'hadidenize.com', sub: 'Sitenin gerçek ekranı', font: 'Manrope,system-ui,sans-serif',
  c1: '#0A5174', c2: '#06344D', c3: '#03202F', k: '#8FD3F2', acc: '#F38209', accRgb: '243,130,9', capAcc: '#FFD27A',
  outro: { k: 'Kaydet', h: 'Tatilde lazım olacak', s: 'Her gün güncel deniz, dalga ve plaj bilgisi', p: 'hadidenize.com · link profilde' },
  sel: SEL, heads: 'main h2, main h3', header: '.site-head', hop: true, hide: '.cookie, #cookie, [data-cookie], .skip', ua: 'hadidenize-kayit',
};
let P = PROFIL;

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Sunucunun bot koruması, Node'un varsayılan kimliğini ("undici") görünce "One moment, please..." sayfası
// döndürüp ardından makinenin IP'sini bir süre engelliyor. Panel istekleri gerçek tarayıcı kimliğiyle gider.
const TARAYICI_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const _fetch = globalThis.fetch;
globalThis.fetch = (u, o = {}) => _fetch(u, { ...o, headers: { 'User-Agent': TARAYICI_UA, 'Accept-Language': 'tr-TR,tr;q=0.9', ...(o.headers || {}) } });

// sunucuya ulaşılamadı mı? (zaman aşımı, bağlantı kesildi, bot koruması) — kod hatası değil. Sertifika hatası kalıcı bir ayar sorunudur: mail gelsin.
const AG_HATASI = /terminated|other side closed|UND_ERR|timed?[ _-]?out|timeout|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|ERR_CONNECTION|ERR_TIMED_OUT|ERR_NAME|fetch failed|socket hang up|One moment, please|bot koruması/i;
const agHatasi = e => AG_HATASI.test(String(e && (e.message || e)) + ' ' + String(e && e.cause && e.cause.message || ''));
class Erisilemedi extends Error {}
// sunucu bu makineye kapıyı hiç açmıyor (Natro bulut IP'sini engelliyor): beklemek işe yaramaz, hemen çık → "ev" işi devralır
const BAGLANTI_YOK = /UND_ERR_CONNECT_TIMEOUT|ConnectTimeoutError|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH/;
const baglantiYok = e => BAGLANTI_YOK.test([e && e.message, e && e.cause && e.cause.code, e && e.cause && e.cause.name, e && e.cause && e.cause.message].join(' '));
class EveBirak extends Error {}   // bu iş GitHub makinesinde yapılmaz: hata yazmadan çık, "ev" işi devralır
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function scenario() {
  if (process.env.DENIZ_SC) return JSON.parse(fs.readFileSync(process.env.DENIZ_SC, 'utf8'));   // yerel deneme
  const local = JSON.parse(fs.readFileSync(new URL('./senaryolar.json', import.meta.url), 'utf8'));
  if (process.env.SENARYO) {
    const s = local[process.env.SENARYO];
    if (!s) throw new Error('senaryolar.json içinde yok: ' + process.env.SENARYO);
    return Object.assign({ date: GUN, caption: s.hook + '\n\nhadidenize.com — link profilde.' }, s);
  }
  if (!ADMIN || !TOKEN) {
    if (ISTEK || !/hadidenize/.test(SITE)) throw new Error('Panel adresi ya da anahtarı boş: GitHub → Settings → Secrets and variables → Actions\'ta '
      + (/hadidenize/.test(SITE) ? 'HD_ADMIN ve HD_TOKEN' : 'OK_ADMIN ve OK_TOKEN') + ' gizli değerlerini kontrol edin (adları birebir aynı olmalı).');
  } else {
    let why = '';
    // sunucu sabah aynı anda gelen kayıtlarda geç yanıt verebiliyor: bağlantı/zaman aşımı hatasında 3 kez dene (20 sn, 60 sn arayla)
    const BEKLE = [30000, 120000, 240000];
    for (let deneme = 1; deneme <= 4; deneme++) {
      let ag = false;
      try {
        const r = await fetch(`${ADMIN}/ig/kayit-api.php?islem=senaryo&gun=${GUN}` + (ISTEK ? `&istek=${ISTEK}` : ''), { headers: { 'X-Token': TOKEN.trim() }, signal: AbortSignal.timeout(90000) });
        const body = await r.text();
        let j = {}; try { j = JSON.parse(body); } catch { /* JSON değil */ }
        if (j.ok) return j.senaryo;
        why = j.error ? `${j.error} (HTTP ${r.status})`
          : `HTTP ${r.status}, panel JSON yerine başka bir şey döndürdü (${r.url}): ` + body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
        if (r.status === 403 && j.error === 'Yetkisiz') why += ' — gizli anahtar (TOKEN) paneldekiyle aynı değil.';
        ag = r.status >= 500 || r.status === 429 || /One moment, please/i.test(body);
        if (/One moment, please/i.test(body)) why = 'sunucunun bot koruması isteği durdurdu (One moment, please…)';
      } catch (e) { why = `panele bağlanılamadı (${ADMIN}): ${e.message}${e.cause ? ' / ' + e.cause.message : ''}`; ag = true; }
      if (!ag || deneme === 4) break;
      log(`Panel yanıt vermedi (${deneme}. deneme), ${BEKLE[deneme - 1] / 1000} sn sonra tekrar denenecek:`, why);
      await sleep(BEKLE[deneme - 1]);
    }
    // sunucuya hiç ulaşılamadıysa site de açılmaz: kaydı ertele (aşağıda hata maili üretmeden biter)
    if (AG_HATASI.test(why)) throw new Erisilemedi('Sunucuya ulaşılamadı: ' + why);
    // panelden istenen kayıtta yedek senaryoya geçme: hatayı açıkça göster
    if (ISTEK || !/hadidenize/.test(SITE)) throw new Error('Senaryo alınamadı: ' + why);
    log('Takvimden senaryo alınamadı:', why, '— yedek senaryo kullanılıyor');
  }
  const keys = Object.keys(local).filter(k => !k.startsWith('_'));
  const k = keys[new Date(GUN).getDate() % keys.length];
  return Object.assign({ date: GUN, caption: local[k].hook + '\n\nhadidenize.com — link profilde.' }, local[k]);
}

/** Sayfaya yazı, dokunma ve vurgu katmanlarını ekler */
function overlayScript(P) {
  const css = `
  #hdx-cap{position:fixed;left:50%;top:92px;transform:translate(-50%,-12px);z-index:2147483646;max-width:340px;width:max-content;
    background:${P.c1};color:#fff;font:800 19px/1.25 ${P.font};padding:12px 18px;border-radius:16px;text-align:center;
    box-shadow:0 10px 30px rgba(3,32,47,.35);opacity:0;transition:opacity .35s,transform .35s;pointer-events:none}
  #hdx-cap.on{opacity:1;transform:translate(-50%,0)}
  #hdx-cap b{color:${P.capAcc}}
  #hdx-full{position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:34px;
    background:linear-gradient(160deg,${P.c1},${P.c2} 60%,${P.c3});color:#fff;text-align:center;font-family:${P.font};
    transition:opacity .5s;pointer-events:none}
  #hdx-full.off{opacity:0}
  #hdx-full .k{font:800 15px/1 ${P.font};letter-spacing:.14em;color:${P.k};text-transform:uppercase}
  #hdx-full .h{font:800 34px/1.15 ${P.font}}
  #hdx-full .s{font:700 17px/1.4 ${P.font};color:rgba(255,255,255,.8)}
  #hdx-full .p{margin-top:10px;background:${P.acc};color:#fff;font:800 18px/1 ${P.font};padding:14px 22px;border-radius:999px}
  .hdx-tap{position:fixed;z-index:2147483646;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;background:rgba(${P.accRgb},.45);
    border:3px solid ${P.acc};pointer-events:none;animation:hdxTap .9s ease-out forwards}
  @keyframes hdxTap{0%{transform:scale(.4);opacity:1}70%{transform:scale(1.25);opacity:.9}100%{transform:scale(1.6);opacity:0}}
  .hdx-hl{outline:3px solid ${P.acc}!important;outline-offset:4px;border-radius:14px;box-shadow:0 0 0 10px rgba(${P.accRgb},.18)!important;transition:outline-color .3s}
  `;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const cap = document.createElement('div'); cap.id = 'hdx-cap'; document.body.appendChild(cap);
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  window.__hdx = {
    full(html) { let f = document.getElementById('hdx-full'); if (!f) { f = document.createElement('div'); f.id = 'hdx-full'; document.body.appendChild(f); } f.innerHTML = html; f.classList.remove('off'); },
    fullOff() { const f = document.getElementById('hdx-full'); if (f) f.classList.add('off'); },
    cap(t) { cap.classList.remove('on'); if (t) setTimeout(() => { cap.textContent = t; cap.classList.add('on'); }, 180); },
    scroll(y, ms) {
      return new Promise(res => {
        const y0 = scrollY, max = document.documentElement.scrollHeight - innerHeight, to = Math.max(0, Math.min(max, y)), t0 = performance.now();
        const f = now => { const p = Math.min(1, (now - t0) / ms); scrollTo(0, y0 + (to - y0) * ease(p)); p < 1 ? requestAnimationFrame(f) : res(); };
        requestAnimationFrame(f);
      });
    },
    // seçici ya da "h:Başlık metni" → görünür ilk öğe
    find(q, all) {
      q = String(q || '');
      if (q.startsWith('h:')) {
        const t = q.slice(2).toLocaleLowerCase('tr').trim();
        const l = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(h => !h.closest('footer') && h.innerText.toLocaleLowerCase('tr').includes(t));
        return all ? l : l[0] || null;
      }
      let l = []; try { l = [...document.querySelectorAll(q)]; } catch (e) {}
      return all ? l : l[0] || null;
    },
    tap(x, y) { const d = document.createElement('div'); d.className = 'hdx-tap'; d.style.left = x + 'px'; d.style.top = y + 'px'; document.body.appendChild(d); setTimeout(() => d.remove(), 1000); },
  };
}

async function record(sc) {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'kare'), { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--hide-scrollbars'] });
  const kartsiz = ['deniz', 'ege', 'klip', 'ugc'].includes(sc.tur);   // anlatıcılı/klipli türlerde telefon ekranında giriş/kapanış kartı olmaz
  const ctx = await browser.newContext({
    viewport: { width: W, height: H }, deviceScaleFactor: DSF, isMobile: true, hasTouch: true, locale: 'tr-TR', timezoneId: 'Europe/Istanbul',
    ...(sc.konum ? { geolocation: { latitude: Number(sc.konum.lat), longitude: Number(sc.konum.lng) }, permissions: ['geolocation'] } : {}),
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1 ' + P.ua,
  });
  // kayıt ziyaret sayılmasın; reklam ve istatistik betikleri yüklenmesin
  await ctx.addInitScript(() => { try { localStorage.setItem('umami.disabled', '1'); localStorage.setItem('cookie_ok', '1'); } catch (e) {} });
  await ctx.route(/umami|googletagmanager|google-analytics|googlesyndication|doubleclick|clarity\.ms/, r => r.abort());
  const page = await ctx.newPage();

  /** Sayfa açılınca: görselleri hemen yükle, çerez kutusunu gizle, yazı/dokunma katmanını ekle */
  const prep = async () => {
    await page.evaluate(async hide => {
      document.querySelectorAll('img[loading="lazy"]').forEach(i => { i.loading = 'eager'; });
      document.querySelectorAll(hide).forEach(n => { if (n !== document.body && n !== document.documentElement) n.style.display = 'none'; });
      try { await document.fonts.ready; } catch (e) {}
    }, P.hide);
    await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
    if (!(await page.evaluate(() => !!window.__hdx))) await page.evaluate(overlayScript, P);
  };
  const url = BASE_URL + sc.path;
  log('Açılıyor:', url);
  for (let deneme = 1; ; deneme++) {
    try { await page.goto(url, { waitUntil: 'load', timeout: 60000 }); break; }
    catch (e) {
      if (!agHatasi(e)) throw e;
      if (deneme === 3) { await browser.close().catch(() => {}); throw new Erisilemedi('Site açılamadı: ' + e.message.split('\n')[0]); }
      log(`Site açılamadı (${deneme}. deneme), tekrar denenecek:`, e.message.split('\n')[0]);
      await sleep(deneme === 1 ? 60000 : 180000);
    }
  }
  await prep();
  const hook = sc.hook || sc.title;
  if (!kartsiz) await page.evaluate(([h, b, s]) => window.__hdx.full(`<div class="k">${b}</div><div class="h">${h}</div><div class="s">${s}</div>`), [esc(hook), esc(P.brand), esc(P.sub)]);
  await sleep(500);
  // kapak: giriş kartı (Instagram Reels kapağı ve YouTube küçük resmi olarak panele gider)
  await page.screenshot({ path: path.join(OUT, 'kapak.jpg'), type: 'jpeg', quality: 88 }).catch(e => log('Kapak alınamadı:', e.message));

  // --- Chrome ekran akışı: her değişen kare zaman damgasıyla ---
  const cdp = await ctx.newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', async f => {
    const n = frames.length, file = path.join(OUT, 'kare', String(n).padStart(5, '0') + '.jpg');
    fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
    frames.push({ file, t: f.metadata.timestamp });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  const startCast = () => cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: 1080, maxHeight: 1920, everyNthFrame: 1 });
  await startCast();
  const t0 = Date.now() / 1000;
  const elapsed = () => Date.now() / 1000 - t0;
  const OUTRO = kartsiz ? 0 : 3.4, TARGET = Math.max(15, Number(sc.sure || process.env.SURE || 48));
  const left = () => TARGET - OUTRO - elapsed();
  // seslendirme için zaman çizelgesi: hangi saniyede ekranda ne var
  const marks = [];
  const mark = ekranda => marks.push({ t: elapsed(), ekranda: String(ekranda).replace(/\s+/g, ' ').trim().slice(0, 400) });
  if (!kartsiz) {
    mark('Giriş kartı, büyük yazı: ' + hook);
    await sleep(2300);                                        // giriş kartı
    await page.evaluate(() => window.__hdx.fullOff());
  }
  mark('Sitenin sayfası açıldı: ' + await page.evaluate(() => (document.querySelector('h1') || {}).innerText || document.title));
  await sleep(1300);                                        // sayfanın üstü

  const visited = new Set();   // aynı bölüme iki kez gitme
  /** Bir bölüme kayar, vurgular, "dokunur" ve bekler. sel boşsa sıradaki başlık. Bulursa true */
  const step = async (cap, sel, hold = 3000) => {
    const box = await page.evaluate(({ sel, SEL, seen, heads, header }) => {
      const ok = el => el && el.getBoundingClientRect().height > 4 && !seen.includes(el.dataset.hdxId || '');
      let el = null;
      for (const k of String(sel || '').split('|').filter(Boolean)) {
        const c = window.__hdx.find(SEL[k] || k, true).find(ok);
        if (c) { el = c; break; }
      }
      if (!el && !sel) el = [...document.querySelectorAll(heads)].find(h => !h.closest('footer') && h.getBoundingClientRect().top > 60 && ok(h)) || null;
      if (!el) return null;
      el.dataset.hdxId = el.dataset.hdxId || String(Math.random()).slice(2);
      document.querySelectorAll('.hdx-hl').forEach(n => n.classList.remove('hdx-hl'));
      const r = el.getBoundingClientRect(), head = header ? document.querySelector(header) : null;
      const hp = head ? getComputedStyle(head).position : '';
      const hh = head && (hp === 'fixed' || hp === 'sticky') ? head.getBoundingClientRect().height : 0;
      const isH = el.matches('h1,h2,h3,h4,h5,h6');
      const box = isH && el.parentElement ? el.parentElement : el;
      return { y: r.top + scrollY - hh - 100, h: isH ? box.getBoundingClientRect().height : r.height, id: el.dataset.hdxId, text: (isH ? el.textContent : '').trim().replace(/\s+/g, ' ').slice(0, 48),
        snip: (box.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 260) };
    }, { sel, SEL: P.sel, seen: [...visited], heads: P.heads, header: P.header });
    if (!box) return false;
    visited.add(box.id);
    mark(`Üstte yazı: "${cap || box.text}". Bölümde görünen: ${box.snip}`);
    await page.evaluate(t => window.__hdx.cap(t), cap || box.text);
    await page.evaluate(y => window.__hdx.scroll(y, 1500), box.y);
    await sleep(400);
    await page.evaluate(id => {
      const el = document.querySelector(`[data-hdx-id="${id}"]`); if (!el) return;
      // başlıksa çevresindeki kartı vurgula (kart ekrandan büyük değilse)
      const par = el.parentElement, big = !par || par.matches('main, body, article') || par.getBoundingClientRect().height > innerHeight * 1.2;
      (el.matches('h1,h2,h3,h4,h5,h6') && !big ? par : el).classList.add('hdx-hl');
      const t = el.querySelector('button, a, [role="tab"], label') || el, r = t.getBoundingClientRect();
      window.__hdx.tap(Math.min(innerWidth - 30, Math.max(30, r.left + Math.min(r.width, 300) / 2)), Math.min(innerHeight - 60, Math.max(140, r.top + Math.min(r.height, 80) / 2)));
    }, box.id);
    await sleep(hold);
    // uzun bölümde (liste) yavaşça aşağı kay
    if (box.h > H * 0.9) { await page.evaluate(y => window.__hdx.scroll(y, 2600), box.y + Math.min(box.h - H * 0.6, H * 1.4)); await sleep(1200); }
    return true;
  };

  /** Yeni sayfaya geçildiğinde: hazırlık + ekran akışını sürdür */
  const arrived = async () => { await prep(); await startCast().catch(() => {}); visited.clear(); };
  /** Metne ya da seçiciye göre görünür bir öğe bul (bağlantı, düğme, öneri listesi) */
  const findEl = (sel, text) => page.evaluate(({ sel, text, SEL }) => {
    const vis = e => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4 && getComputedStyle(e).visibility !== 'hidden'; };
    let list = [];
    if (sel) list = window.__hdx.find(SEL[sel] || sel, true);
    else list = [...document.querySelectorAll('a, button, [role="option"], [role="tab"], li[data-value], label, summary')];
    const norm = s => String(s || '').toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();
    const t = norm(text);
    let el = list.filter(vis).find(e => !t || norm(e.innerText || e.value || e.getAttribute('aria-label')).includes(t));
    if (!el && t) el = [...document.querySelectorAll('a, button')].filter(vis).find(e => norm(e.innerText).includes(t));
    if (!el) return null;
    el.dataset.hdxId = el.dataset.hdxId || String(Math.random()).slice(2);
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return el.dataset.hdxId;
  }, { sel: sel || '', text: text || '', SEL: P.sel });
  const center = id => page.evaluate(id => { const r = document.querySelector(`[data-hdx-id="${id}"]`).getBoundingClientRect(); return { x: r.left + Math.min(r.width, 280) / 2, y: r.top + Math.min(r.height, 60) / 2 }; }, id);

  /** Senaryo adımı: git / yaz / dokun / bolum / kaydir / bekle (eski biçim: {cap, sel} = bolum) */
  const run = async st => {
    const doo = st.do || 'bolum';
    if (st.cap && doo !== 'bolum') await page.evaluate(t => window.__hdx.cap(t), st.cap);
    if (doo === 'git') {
      mark((st.cap ? `Üstte yazı: "${st.cap}". ` : '') + 'Sayfaya geçiliyor: ' + st.path);
      await page.goto(BASE_URL + st.path, { waitUntil: 'load', timeout: 60000 }).catch(() => {});
      await arrived();
      if (st.cap) await page.evaluate(t => window.__hdx.cap(t), st.cap);
      mark('Sayfa açıldı: ' + await page.evaluate(() => ((document.querySelector('h1') || {}).innerText || document.title) + ' — ' + ((document.querySelector('main') || document.body).innerText || '').replace(/\s+/g, ' ').slice(0, 220)));
      await sleep(2200);
    } else if (doo === 'yaz') {
      const sel = st.sel || 'input[type="search"], input[name="q"]';
      const id = await findEl(sel, '');
      if (!id) { log('Yazılacak kutu bulunamadı:', sel); return; }
      await sleep(700);
      const c = await center(id);
      await page.evaluate(({ x, y }) => window.__hdx.tap(x, y), c);
      await page.click(`[data-hdx-id="${id}"]`).catch(() => {});
      mark(`${st.cap ? 'Üstte yazı: "' + st.cap + '". ' : ''}Arama kutusuna "${st.text}" yazılıyor`);
      await page.keyboard.type(String(st.text || ''), { delay: 140 });
      await sleep(1800);   // öneri listesi açılsın
    } else if (doo === 'dokun') {
      const id = await findEl(st.sel || '', st.text || '');
      if (!id) { log('Dokunulacak öğe bulunamadı:', st.sel || st.text); return; }
      await sleep(800);
      const c = await center(id);
      mark(`${st.cap ? 'Üstte yazı: "' + st.cap + '". ' : ''}"${st.text || st.sel}" öğesine dokunuluyor`);
      await page.evaluate(({ x, y }) => window.__hdx.tap(x, y), c);
      await sleep(600);
      const before = page.url();
      await Promise.all([page.waitForLoadState('load', { timeout: 15000 }).catch(() => {}), page.click(`[data-hdx-id="${id}"]`, { timeout: 5000 }).catch(() => {})]);
      await sleep(900);
      if (page.url() !== before) {
        await arrived();
        if (st.cap) await page.evaluate(t => window.__hdx.cap(t), st.cap);
        mark('Yeni sayfa açıldı: ' + await page.evaluate(() => ((document.querySelector('h1') || {}).innerText || document.title) + ' — ' + ((document.querySelector('.bhero, main') || document.body).innerText || '').replace(/\s+/g, ' ').slice(0, 220)));
      }
      await sleep(1800);
    } else if (doo === 'kaydir') {
      mark((st.cap ? `Üstte yazı: "${st.cap}". ` : '') + 'Sayfa aşağı kaydırılıyor: ' + await page.evaluate(() => [...document.querySelectorAll('main h2')].filter(h => { const r = h.getBoundingClientRect(); return r.top > innerHeight * 0.3 && r.top < innerHeight * 2; }).map(h => h.innerText).slice(0, 3).join(', ')));
      // sayfa altbilgisine kaymasın: ana içeriğin sonunda dur
      await page.evaluate(px => { const m = document.querySelector('main'); const end = m ? m.getBoundingClientRect().bottom + scrollY - innerHeight * 0.85 : 1e9; return window.__hdx.scroll(Math.min(scrollY + px, Math.max(scrollY, end)), 2400); }, Number(st.px) || 700);
      await sleep(1200);
    } else if (doo === 'bekle') {
      await sleep(Math.min(8, Math.max(0.5, Number(st.sn) || 2)) * 1000);
    } else {
      if (!(await step(st.cap, st.sel))) await step(st.cap, '');
    }
  };

  // 1) senaryo
  for (const st of sc.steps || []) await run(st);

  // 2) süre dolmadıysa bir plaja (ya da listedeki ilk bağlantıya) gir ve o sayfayı gez
  const BEACH = [['Havadan görünüm', 'bvid'], ['Denizin bugünkü hâli', 'today'], ['Plajdakiler anlık bildiriyor', 'report'], ['Şu an plajda', 'now'],
    ['Fotoğraflar', 'gallery'], ['Gidenler ne diyor?', 'reviews'], ['Doluysa yakındakine geç', 'near'], ['Sık sorulanlar', 'faq']];
  for (let hop = 0; hop < 2 && left() > 14 && !sc.ozel && P.hop; hop++) {
    const link = await page.evaluate(() => {
      const a = document.querySelector('.card__title a') || [...document.querySelectorAll('main .grid a[href^="/"], main ol a[href^="/"], main ul a[href^="/"]')]
        .find(x => x.getBoundingClientRect().height > 10 && !/\/(homepage|blog|faq)\//.test(x.getAttribute('href')));
      if (!a) return null;
      a.scrollIntoView({ block: 'center' });
      const r = a.getBoundingClientRect();
      return { href: a.href, name: a.textContent.trim().replace(/\s+/g, ' ').slice(0, 40), x: r.left + Math.min(r.width, 200) / 2, y: r.top + r.height / 2 };
    });
    if (!link) break;
    mark(`Listeden "${link.name}" seçiliyor, sayfasına geçiliyor`);
    await page.evaluate(n => window.__hdx.cap(n ? n + ' →' : 'Dokun, ayrıntıya geç'), link.name);
    await sleep(900);
    await page.evaluate(({ x, y }) => window.__hdx.tap(x, y), link);
    await sleep(700);
    await page.goto(link.href, { waitUntil: 'load', timeout: 60000 }).catch(() => {});
    await prep();
    await startCast().catch(() => {});   // yeni sayfada akış sürsün
    visited.clear();
    await page.evaluate(n => window.__hdx.cap(n), link.name || '');
    mark(`"${link.name}" sayfası açıldı: ` + await page.evaluate(() => ((document.querySelector('.bhero') || document.querySelector('main') || document.body).innerText || '').replace(/\s+/g, ' ').slice(0, 260)));
    await sleep(1800);
    const isBeach = await page.evaluate(() => !!document.querySelector('.bhero'));
    if (isBeach) { for (const [c, k] of BEACH) { if (left() < 4) break; await step(c, k); } }
  }

  // 3) hâlâ kısa ise sayfadaki başlıkları sırayla gez
  for (let n = 0; n < 12 && left() > 4.5; n++) { if (!(await step('', ''))) break; }
  // 4) süre hâlâ dolmadıysa: başa dön ve sayfayı yavaşça baştan sona gez (boş bekleme olmasın)
  if (left() > 7) {
    await page.evaluate(() => { window.__hdx.cap('Tüm detaylar tek sayfada'); document.querySelectorAll('.hdx-hl').forEach(n => n.classList.remove('hdx-hl')); });
    await page.evaluate(() => window.__hdx.scroll(0, 1800)); await sleep(1900);
    mark('Sayfa baştan sona kaydırılıyor: ' + await page.evaluate(h => [...document.querySelectorAll(h)].filter(x => !x.closest('footer')).map(x => x.innerText.trim()).slice(0, 6).join(', '), P.heads));
    await page.evaluate(([t, ms]) => { const m = document.querySelector('main') || document.body; const end = Math.max(0, m.getBoundingClientRect().bottom + scrollY - innerHeight * 1.05); return window.__hdx.scroll(Math.min(end, document.documentElement.scrollHeight - innerHeight), ms); }, [0, Math.max(2000, (left() - 1) * 1000)]);
  }
  if (left() > 0) { await page.evaluate(() => window.__hdx.scroll(0, 2200)); await sleep(Math.max(0, left()) * 1000); }

  await page.evaluate(() => { window.__hdx.cap(''); document.querySelectorAll('.hdx-hl').forEach(n => n.classList.remove('hdx-hl')); });
  const O = P.outro;
  if (kartsiz) { mark('Kapanış: sayfa ekranda, anlatıcı profildeki linke çağırıyor'); await sleep(2600); }
  else {
    mark(`Kapanış kartı: ${O.k}, ${O.h}. ${O.p}`);
    await page.evaluate(o => window.__hdx.full(`<div class="k">${o.k}</div><div class="h">${o.h}</div><div class="s">${o.s}</div><div class="p">${o.p}</div>`),
      { k: esc(O.k), h: esc(O.h), s: esc(O.s), p: esc(O.p) });
    await sleep(OUTRO * 1000);
  }
  const t1 = Date.now() / 1000;
  await cdp.send('Page.stopScreencast').catch(() => {});
  await sleep(300);
  await browser.close();
  if (frames.length < 10) throw new Error('Yeterli kare alınamadı (' + frames.length + ')');
  log('Kare sayısı:', frames.length, 'süre:', (t1 - t0).toFixed(1), 'sn');
  // çizelge saniyeleri video başına göre
  const shift = t0 - frames[0].t;
  marks.forEach(m => { m.t = Math.max(0, m.t + shift); });
  return { frames, end: frames[0].t + (t1 - t0), marks, dur: t1 - t0 + shift };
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

/** Paneldeki kayit-api.php'ye JSON istek */
async function panelApi(islem, body) {
  const r = await getir(`${ADMIN}/ig/kayit-api.php?islem=${islem}`, { method: 'POST', headers: { 'X-Token': TOKEN.trim(), 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(240000) });
  const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
  if (!j.ok) throw new Error(islem + ': ' + j.error);
  return j;
}

/** Ses planındaki metinleri seslendirir (Gemini TTS, paneldeki varsayılan sesle): [{file, t, dur, text}] */
async function voices(segs) {
  fs.mkdirSync(path.join(OUT, 'ses'), { recursive: true });
  const parts = [];
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i], text = String(seg.text || '').trim();
    if (!text) continue;
    const T = await panelApi('tts', DZR.ses ? { text, ses: DZR.ses } : { text });
    const r = await fetch(`${ADMIN}/${T.url}`);
    if (!r.ok) throw new Error('Ses indirilemedi: HTTP ' + r.status);
    const f = path.join(OUT, 'ses', `s${i}.wav`);
    fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    parts.push({ file: f, t: seg.t + 0.15, dur: Number(T.dur) || 2, text });
    log(`Ses ${i}: ${seg.t.toFixed(1)} sn · ${(Number(T.dur) || 0).toFixed(1)} sn · ${text}`);
  }
  return parts;
}

/** Müzik dosyası (muzik/ klasöründen; adı verilmişse o, yoksa rastgele) */
function pickMusic(name) {
  if (process.env.MUZIK === '0') return null;
  try {
    const d = new URL('./muzik/', import.meta.url);
    const l = fs.readdirSync(d).filter(f => /\.(mp3|m4a|wav|ogg)$/i.test(f));
    if (!l.length) return null;
    return path.join(d.pathname, name && l.includes(name) ? name : l[Math.floor(Math.random() * l.length)]);
  } catch { return null; }
}

/** Sessiz videoya sesleri (ve varsa müziği) yerleştirir → yeni MP4 (AAC, -14 LUFS) */
function mix(silent, parts, dur, music, out) {
  // sığmayan cümleyi biraz hızlandır (en fazla %35), yine de taşarsa bir sonrakini kaydır
  parts.sort((a, b) => a.t - b.t);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (i > 0) p.t = Math.max(p.t, parts[i - 1].t + parts[i - 1].dur / parts[i - 1].tempo + 0.12);
    const slot = (i < parts.length - 1 ? parts[i + 1].t : dur - 0.2) - p.t - 0.1;
    p.tempo = slot > 0.5 && p.dur > slot ? Math.min(1.35, p.dur / slot) : 1;
  }
  const D = dur.toFixed(2);
  const args = ['-y', '-v', 'error', '-i', silent];
  parts.forEach(p => args.push('-i', p.file));
  if (music) args.push('-stream_loop', '-1', '-i', music);
  const fc = [];
  parts.forEach((p, i) => fc.push(`[${i + 1}:a]aresample=48000,aformat=channel_layouts=stereo${p.tempo > 1.01 ? `,atempo=${p.tempo.toFixed(3)}` : ''},adelay=${Math.round(p.t * 1000)}:all=1[a${i}]`));
  fc.push(`${parts.map((_, i) => `[a${i}]`).join('')}amix=inputs=${parts.length}:normalize=0:dropout_transition=0,apad,atrim=0:${D}[vo]`);
  if (music) {
    const m = parts.length + 1;
    fc.push(`[vo]asplit=2[v1][v2]`, `[${m}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${D},volume=0.22[mu]`,
      `[mu][v2]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=500[duck]`,
      `[v1][duck]amix=inputs=2:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11,afade=t=in:d=0.3,afade=t=out:st=${(dur - 1.4).toFixed(2)}:d=1.4[aout]`);
    log('Müzik:', path.basename(music));
  } else {
    fc.push(`[vo]loudnorm=I=-14:TP=-1.5:LRA=11[aout]`);
  }
  execFileSync('ffmpeg', [...args, '-filter_complex', fc.join(';'), '-map', '0:v', '-map', '[aout]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-t', D, '-movflags', '+faststart', out], { stdio: 'inherit' });
  return out;
}

/** Seslendirme (paneldeki Gemini ses ayarlarıyla) ve varsa müzik: sessiz kaydı Reels'e çevirir.
 *  Ses planı (bölümler + metinler) panele de gider: panelde metin düzeltilip yalnızca ses yeniden üretilebilir. */
async function narrate(rec, silent, sc) {
  if (!ADMIN || !TOKEN || process.env.SES === '0') { log('Seslendirme kapalı (HD_ADMIN/HD_TOKEN yok ya da SES=0)'); return silent; }
  // çok kısa bölümleri bir sonrakiyle birleştir (anlatıcı nefes alabilsin)
  const segs = [];
  rec.marks.forEach((m, i) => {
    const next = i < rec.marks.length - 1 ? rec.marks[i + 1].t : rec.dur;
    const cur = { t: m.t, ekranda: m.ekranda, sure: next - m.t };
    const last = segs[segs.length - 1];
    if (last && last.sure < 2.2) { last.ekranda += ' / ' + cur.ekranda; last.sure += cur.sure; } else segs.push(cur);
  });
  const M = await panelApi('metin', { title: sc.title + ' — ' + (sc.hook || ''), segments: segs.map(x => ({ ekranda: x.ekranda, sure: x.sure })) });
  if (M.caption) sc.caption = M.caption;
  if (M.hashtags && M.hashtags.length) sc.hashtags = M.hashtags;
  M.lines.forEach(l => { if (segs[l.i]) segs[l.i].text = l.text; });
  const music = pickMusic();
  sc.plan = { dur: +rec.dur.toFixed(2), music: music ? path.basename(music) : '',
    segs: segs.map(x => ({ t: +x.t.toFixed(2), sure: +x.sure.toFixed(2), ekranda: x.ekranda, text: x.text || '' })) };
  const parts = await voices(sc.plan.segs);
  if (!parts.length) return silent;
  const out = mix(silent, parts, rec.dur, music, silent.replace(/\.mp4$/, '-reels.mp4'));
  sc.narration = parts.map(p => p.text).join(' ');
  fs.writeFileSync(path.join(OUT, 'seslendirme.txt'), parts.map(p => `${p.t.toFixed(1)} sn: ${p.text}`).join('\n') + (sc.caption ? '\n\n--- Açıklama ---\n' + sc.caption : ''));
  return out;
}

async function upload(file, sc, silent) {
  if (!ADMIN || !TOKEN) { log('HD_ADMIN/HD_TOKEN yok: yalnızca kaydedildi →', file); return; }
  file = reelsUyumla(file);   // Instagram'ın bit hızı sınırları (2207085)
  const fd = new FormData();
  fd.append('video', new Blob([fs.readFileSync(file)], { type: 'video/mp4' }), path.basename(file));
  fd.append('baslik', sc.title || ''); fd.append('gun', sc.date || GUN); fd.append('aciklama', sc.caption || ''); fd.append('etiketler', (sc.hashtags || []).join(' ')); fd.append('seslendirme', sc.narration || ''); fd.append('sayfa', BASE_URL + (sc.path || '')); if (ISTEK) fd.append('istek', ISTEK);
  const kapak = path.join(OUT, 'kapak.jpg');
  if (fs.existsSync(kapak)) fd.append('kapak', new Blob([fs.readFileSync(kapak)], { type: 'image/jpeg' }), 'kapak.jpg');
  // sesi sonradan yeniden üretebilmek için: sessiz video + ses planı
  if (silent && silent !== file && sc.plan) {
    fd.append('sessiz', new Blob([fs.readFileSync(silent)], { type: 'video/mp4' }), 'sessiz.mp4');
    fd.append('plan', JSON.stringify(sc.plan));
  }
  const mb = n => (n / 1048576).toFixed(1) + ' MB';
  let toplam = 0; for (const [, v] of fd) if (v && v.size) toplam += v.size;
  // ev bağlantısında yükleme yavaş olabilir; bağlantı koparsa önce aynen, sonra sessiz video olmadan (daha küçük) dene
  for (let deneme = 1; deneme <= 3; deneme++) {
    try {
      log(`Yükleniyor (${deneme}. deneme): ${mb(toplam)}`);
      const r = await fetch(`${ADMIN}/ig/kayit-api.php?islem=yukle`, { method: 'POST', headers: { 'X-Token': TOKEN.trim() }, body: fd, signal: AbortSignal.timeout(600000) });
      const txt = await r.text();
      let j; try { j = JSON.parse(txt); } catch { j = { ok: false, error: `HTTP ${r.status}: ${txt.replace(/\s+/g, ' ').slice(0, 160)}` }; }
      if (!j.ok) throw new Error('Yükleme başarısız: ' + j.error);
      log('Yüklendi:', j.file);
      return;
    } catch (e) {
      const neden = (e.cause && (e.cause.code || e.cause.message)) || '';
      log(`Yükleme hatası (${deneme}. deneme): ${e.message}${neden ? ' / ' + neden : ''}`);
      if (deneme === 3) throw new Error(`Yükleme başarısız: ${e.message}${neden ? ' / ' + neden : ''}`);
      if (deneme === 2 && fd.has('sessiz')) { fd.delete('sessiz'); fd.delete('plan'); toplam = 0; for (const [, v] of fd) if (v && v.size) toplam += v.size; log('Sessiz video çıkarıldı, daha küçük dosyayla denenecek'); }
      await sleep(30000);
    }
  }
}

/** Yalnızca sesi yeniden üret: panelde düzeltilen metinlerle, sayfa yeniden kaydedilmeden */
async function remix(sc) {
  if (!ADMIN || !TOKEN) throw new Error('Panel adresi ya da anahtarı yok');
  fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
  const r = await fetch(`${ADMIN}/${sc.sessiz}`);
  if (!r.ok) throw new Error('Sessiz video indirilemedi: HTTP ' + r.status);
  const silent = path.join(OUT, 'sessiz.mp4');
  fs.writeFileSync(silent, Buffer.from(await r.arrayBuffer()));
  const plan = sc.plan || {}, segs = (plan.segs || []).map(x => ({ t: Number(x.t) || 0, text: x.text || '' }));
  log('Ses yeniden üretiliyor:', sc.title, '·', segs.filter(x => x.text).length, 'cümle');
  const parts = await voices(segs);
  const dur = Number(plan.dur) || 48;
  const out = parts.length ? mix(silent, parts, dur, pickMusic(plan.music), path.join(OUT, 'reels.mp4')) : silent;
  sc.narration = parts.map(p => p.text).join(' ');
  sc.caption = ''; sc.hashtags = [];   // açıklama panelde kalır
  await upload(out, sc, null);
}

/** Arka planda üretim: paneldeki Reels'i (render.js) başsız Chrome'da kaydettirir; sayfa videoyu kendisi yükler */
async function uret(sc) {
  if (!ADMIN) throw new Error('HD_ADMIN yok');
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  const page = await (await browser.newContext({ viewport: { width: 420, height: 760 } })).newPage();
  page.on('console', m => { const t = m.text(); if (t.startsWith('[uretim]')) log(t); });
  page.on('pageerror', e => log('Sayfa hatası:', e.message));
  // Kare kare üretim (render.js recordOffline): sayfa her kareyi JPEG, sesi ham PCM olarak gönderir; burada ffmpeg ile mp4 yapılır.
  // Gerçek zamanlı kayıtta yavaş makinede çizim saate yetişmiyor, video donuk çıkıyordu. Bu işlevleri tanımayan sayfa eski yolla kaydeder.
  const KD = path.join(OUT, 'kareler'); let kb = null, kSay = 0;
  await page.exposeFunction('__kareBasla', o => { fs.rmSync(KD, { recursive: true, force: true }); fs.mkdirSync(KD, { recursive: true }); kb = o; kSay = 0; log(`Kare kare üretim: ${o.n} kare, ${o.w}x${o.h}, ${o.fps} kare/sn`); return true; });
  await page.exposeFunction('__kareYaz', (i, b64) => { fs.writeFileSync(path.join(KD, String(i).padStart(5, '0') + '.jpg'), Buffer.from(b64, 'base64')); kSay++; return true; });
  await page.exposeFunction('__sesYaz', b64 => { fs.appendFileSync(path.join(KD, 'ses.pcm'), Buffer.from(b64, 'base64')); return true; });
  await page.exposeFunction('__kareBitir', o => {
    const out = path.join(OUT, 'reels-kare.mp4'), ses = o && o.ses && fs.existsSync(path.join(KD, 'ses.pcm'));
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(kb.fps), '-i', path.join(KD, '%05d.jpg'),
      ...(ses ? ['-f', 's16le', '-ar', String(o.sr || 48000), '-ac', '2', '-i', path.join(KD, 'ses.pcm')] : []),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(kb.fps),
      ...(ses ? ['-c:a', 'aac', '-b:a', '128k', '-shortest'] : ['-an']), '-movflags', '+faststart', out], { stdio: 'inherit' });
    log(`Kareler birleştirildi: ${kSay} kare${ses ? ' + ses' : ''} → ${(fs.statSync(out).size / 1048576).toFixed(1)} MB`);
    fs.rmSync(KD, { recursive: true, force: true });
    return fs.readFileSync(out).toString('base64');
  });
  // Chromium'un MediaRecorder'ı sesi Opus olarak kaydediyor; Instagram Reels yalnızca AAC sesi kabul ediyor (Opus'u atıyor,
  // video sessiz yayınlanıyor). Sayfanın yüklemesini araya girip ffmpeg ile AAC'ye çeviriyoruz.
  await page.route(/uretim-api\.php\?.*islem=yukle/, async route => {
    const req = route.request();
    try {
      fs.mkdirSync(OUT, { recursive: true });
      const fd = await new Response(req.postDataBuffer(), { headers: { 'content-type': req.headers()['content-type'] } }).formData();
      const v = fd.get('video'); if (!v) throw new Error('video yok');
      const ext = String(fd.get('ext') || 'mp4'), inF = path.join(OUT, 'ham.' + ext), outF = path.join(OUT, 'reels-aac.mp4');
      fs.writeFileSync(inF, Buffer.from(await v.arrayBuffer()));
      const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,codec_type', '-of', 'csv=p=0', inF]).toString();
      const h264 = /h264/.test(probe), audio = /audio/.test(probe);
      // donuk video denetimi (otokiyas): saniyede 2 kare örneklenir; farklı kare oranı çok düşükse yüklenmez, üretim hata verir (yeniden denenir)
      if (/otokiyas/.test(ADMIN)) {
        const ham = execFileSync('ffmpeg', ['-v', 'error', '-i', inF, '-vf', 'fps=2,scale=24:24,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 64 * 1024 * 1024 });
        const K = 576, top = Math.floor(ham.length / K), fark = new Set(); for (let i = 0; i < top; i++) fark.add(ham.subarray(i * K, (i + 1) * K).toString('base64'));
        log(`Kare denetimi: ${top} örnek, ${fark.size} farklı`);
        if (top >= 20 && fark.size < top * 0.12) {
          await route.fulfill({ status: 500, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ok: false, error: `Video donuk (${top} örnekte ${fark.size} farklı kare); yüklenmedi` }) });
          return;
        }
      }
      // tarayıcı kaydı (MediaRecorder) değişken kare hızlı ve bit hızı denetimsiz olabiliyor: Instagram bazen işleyemiyor (2207085).
      // Bu yüzden her zaman sabit 30 kare/sn, bit hızı sınırlı H.264 ve 128 kbps AAC'ye çevrilir (Reels sınırları: video ≤ 25 Mbps, ses ≤ 128 kbps).
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', inF,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-maxrate', '12M', '-bufsize', '12M', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-r', '30', '-vsync', 'cfr',
        ...(audio ? ['-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2'] : ['-an']),
        '-movflags', '+faststart', outF], { stdio: 'inherit' });
      log('Instagram için dönüştürüldü:', probe.trim().replace(/\n/g, ' '), '→ libx264 30 kare/sn (en çok 12 Mbps)', audio ? '+ AAC 128 kbps' : '(sessiz)', h264 ? '(kaynak h264)' : '');
      let sonF = outF;
      const kb0 = fd.get('kapak');
      if (/otokiyas/.test(ADMIN) && kb0) { try { const kj = path.join(OUT, 'kapak-uret.jpg'); fs.writeFileSync(kj, Buffer.from(await kb0.arrayBuffer())); sonF = kapakSona(outF, kj, path.join(OUT, 'reels-kapakli.mp4')); } catch (e) { log('Kapak sona eklenemedi:', e.message.slice(0, 200)); } }
      else if (sc.kapak_sonda) {   // hadidenize: kapak hazırlanıp videonun sonuna eklenir (panel thumb_offset ile seçer)
        const kf = path.join(OUT, 'sayfa-kapak.jpg');
        if (kb0 && typeof kb0.arrayBuffer === 'function') fs.writeFileSync(kf, Buffer.from(await kb0.arrayBuffer()));
        const r = await kapakSonaEkle(sc, outF, fs.existsSync(kf) ? kf : null); sonF = r.out;
        if (r.kapak && fs.existsSync(r.kapak)) fd.set('kapak', new Blob([fs.readFileSync(r.kapak)], { type: 'image/jpeg' }), 'kapak.jpg');
      }
      if (/otokiyas/.test(ADMIN)) sonF = igKodla(sonF);   // Instagram'ın kabul ettiği kesin biçim (2207077)
      reelsUyumla(sonF);   // yalnızca ölçüm günlüğü (sınır içinde olmalı)
      fd.set('video', new Blob([fs.readFileSync(sonF)], { type: 'video/mp4' }), 'reels.mp4');
      fd.set('ext', 'mp4');
      const r = await fetch(req.url(), { method: 'POST', body: fd });
      await route.fulfill({ status: r.status, headers: { 'content-type': r.headers.get('content-type') || 'application/json' }, body: Buffer.from(await r.arrayBuffer()) });
    } catch (e) {
      log('AAC dönüşümü yapılamadı, video olduğu gibi yükleniyor:', e.message);
      await route.continue();
    }
  });
  await page.goto(`${ADMIN}/ig/uretim.php?id=${sc.id}&t=${sc.t}`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => window.__uretim, null, { timeout: Math.max(5, Math.min(55, Number(sc.bekle) || 15)) * 60000, polling: 1000 });
  const res = await page.evaluate(() => window.__uretim);
  await browser.close();
  if (res !== 'tamam') throw new Error(res);
  if (ISTEK) { const fd = new FormData(); fd.append('istek', ISTEK); await fetch(`${ADMIN}/ig/kayit-api.php?islem=bitti`, { method: 'POST', headers: { 'X-Token': TOKEN.trim() }, body: fd }).catch(() => {}); }
  log('Üretim tamam: içerik #' + sc.id);
}

/* ------------------------------------------------------------------ "Deniz anlatıyor" ------------------------------------------------------------------
 * Üst yarı: Deniz (hadidenize'nin yapay zekâ asistanı) — sabit referans fotoğraf + bizim seslendirmemiz → fal.ai Kling Avatar (dudak senkronu).
 * Alt yarı: telefon çerçevesinde sitenin gerçek ekran kaydı. Deniz'in her cümlesi, o anda telefonda görünen bölüme göre yazılır (panel: deniz_metin).
 * Gizli değer: FAL_KEY (GitHub → Settings → Secrets and variables → Actions). */
const DZ = { W: 1080, H: 1920, YUZ_H: 880, SX: 280, SY: 956, SW: 520, SH: 924, ETIKET_X: 30, ETIKET_Y: 796 };
const dzAsset = f => new URL('./deniz/' + f, import.meta.url).pathname;
// marka (anlatıcı): hadidenize'de Deniz, otokiyas'ta Kaan. Panel senaryoda "marka" gönderir: zemin/vurgu/yazı renkleri ve yapay zekâ etiketi görseli (deniz/ klasöründen)
const DZR = { zemin: '0x06344D', vurgu: '0xFF9F1C', yazi: '0x06344D', etiket: 'etiket.png', ses: '' };
function dzMarka(sc) {
  const m = (sc && sc.marka) || {}, renk = v => /^0x[0-9A-Fa-f]{6}$/.test(String(v || '')) ? String(v) : null;
  DZR.zemin = renk(m.zemin) || '0x06344D'; DZR.vurgu = renk(m.vurgu) || '0xFF9F1C'; DZR.yazi = renk(m.yazi) || '0x06344D';
  DZR.ses = /^[A-Z][a-z]{2,15}$/.test(String(m.ses || '')) ? m.ses : '';   // anlatıcının sesi (Gemini TTS ses adı); boşsa paneldeki varsayılan
  DZR.etiket = /^etiket[-a-z0-9]*\.png$/.test(String(m.etiket || '')) && fs.existsSync(dzAsset(m.etiket)) ? m.etiket : 'etiket.png';
}

/** Seslerden tek ses izi (video zaman çizelgesine yerleşik; sığmayan cümle en çok %35 hızlanır) */
/** Deniz'in sesi: tüm cümleler AYNI hızda (tek tek hızlandırma yok). Cümle sığmazsa sonrakiler kayar;
 *  toplam yine taşarsa hepsi birlikte en çok %10 hızlanır. */
function denizSes(parts, dur, out) {
  parts.sort((a, b) => a.t - b.t);
  const BOS = 0.35, son = dur - 0.6;
  const yerles = g => { let t = 0; parts.forEach((p, i) => { p.t = Math.max(p.t0 ?? (p.t0 = p.t), i ? t + BOS : 0); t = p.t + p.dur / g; }); return t; };
  let g = 1, bitis = yerles(1);
  if (bitis > son) { g = Math.min(1.1, 1 + (bitis - son) / bitis * 1.05); bitis = yerles(g); }
  parts.forEach(p => { p.tempo = g; });
  log(`Ses hızı: ${g.toFixed(2)}x (hepsi aynı), konuşma ${bitis.toFixed(1)} / ${dur.toFixed(1)} sn`);
  const D = dur.toFixed(2), args = ['-y', '-v', 'error'], fc = [];
  parts.forEach(p => args.push('-i', p.file));
  parts.forEach((p, i) => fc.push(`[${i}:a]aresample=48000,aformat=channel_layouts=mono${g > 1.01 ? `,atempo=${g.toFixed(3)}` : ''},adelay=${Math.round(p.t * 1000)}:all=1[a${i}]`));
  fc.push(`${parts.map((_, i) => `[a${i}]`).join('')}amix=inputs=${parts.length}:normalize=0:dropout_transition=0,apad,atrim=0:${D},loudnorm=I=-14:TP=-1.5:LRA=11[o]`);
  execFileSync('ffmpeg', [...args, '-filter_complex', fc.join(';'), '-map', '[o]', '-ar', '48000', '-ac', '1', out], { stdio: 'inherit' });
  return out;
}

function voTrack(parts, dur, out) {
  parts.sort((a, b) => a.t - b.t);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (i > 0) p.t = Math.max(p.t, parts[i - 1].t + parts[i - 1].dur / parts[i - 1].tempo + 0.12);
    const slot = (i < parts.length - 1 ? parts[i + 1].t : dur - 0.2) - p.t - 0.1;
    p.tempo = slot > 0.5 && p.dur > slot ? Math.min(1.35, p.dur / slot) : 1;
  }
  const D = dur.toFixed(2), args = ['-y', '-v', 'error'], fc = [];
  parts.forEach(p => args.push('-i', p.file));
  parts.forEach((p, i) => fc.push(`[${i}:a]aresample=48000,aformat=channel_layouts=mono${p.tempo > 1.01 ? `,atempo=${p.tempo.toFixed(3)}` : ''},adelay=${Math.round(p.t * 1000)}:all=1[a${i}]`));
  fc.push(`${parts.map((_, i) => `[a${i}]`).join('')}amix=inputs=${parts.length}:normalize=0:dropout_transition=0,apad,atrim=0:${D},loudnorm=I=-14:TP=-1.5:LRA=11[o]`);
  execFileSync('ffmpeg', [...args, '-filter_complex', fc.join(';'), '-map', '[o]', '-ar', '48000', '-ac', '1', out], { stdio: 'inherit' });
  return out;
}

async function falJson(url, opt = {}) {
  const r = await fetch(url, { ...opt, headers: { Authorization: 'Key ' + process.env.FAL_KEY.trim(), 'Content-Type': 'application/json', ...(opt.headers || {}) } });
  const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = { raw: txt.slice(0, 300) }; }
  if (!r.ok) { const e = new Error(`fal ${r.status}: ${JSON.stringify(j.detail || j.error || j).slice(0, 400)}`); e.status = r.status; throw e; }
  return j;
}

/** Dosyayı fal'ın erişebileceği adrese çevirir: önce fal depolama, olmazsa data URI */
async function falDosya(file, mime) {
  const buf = fs.readFileSync(file);
  try {
    const ini = await falJson('https://rest.alpha.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3', { method: 'POST', body: JSON.stringify({ content_type: mime, file_name: path.basename(file) }) });
    const put = await fetch(ini.upload_url, { method: 'PUT', headers: { 'Content-Type': mime }, body: buf });
    if (!put.ok) throw new Error('PUT ' + put.status);
    return ini.file_url;
  } catch (e) {
    log('fal depolamaya yüklenemedi, data URI ile gönderiliyor:', e.message);
    return `data:${mime};base64,${buf.toString('base64')}`;
  }
}

/** Kling Avatar: fotoğraf + ses → konuşan video (MP4). Uzun ses reddedilirse cümle aralarından parçalara bölünür. */
async function falAvatar(imgFile, voWav, parts, dur) {
  const MODEL = process.env.DENIZ_MODEL || 'fal-ai/kling-video/ai-avatar/v2/standard';
  const img = await falDosya(imgFile, imgFile.endsWith('.png') ? 'image/png' : 'image/jpeg');
  const tek = async (wav, ad) => {
    const mp3 = path.join(OUT, ad + '.mp3');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', wav, '-ac', '1', '-ar', '44100', '-b:a', '128k', mp3]);
    const aud = await falDosya(mp3, 'audio/mpeg');
    const q = await falJson(`https://queue.fal.run/${MODEL}`, { method: 'POST', body: JSON.stringify({ image_url: img, audio_url: aud,
      prompt: 'A friendly young woman wearing a headset talks naturally to her phone camera in a selfie video, relaxed, subtle natural head movement and blinking, warm natural daylight, handheld phone footage.' }) });
    log('Deniz videosu sırada:', q.request_id);
    const t0 = Date.now();
    for (;;) {
      await sleep(10000);
      const st = await falJson(q.status_url || `https://queue.fal.run/${MODEL}/requests/${q.request_id}/status`);
      if (st.status === 'COMPLETED') break;
      if (st.status && !['IN_QUEUE', 'IN_PROGRESS'].includes(st.status)) throw new Error('fal: ' + JSON.stringify(st).slice(0, 300));
      if (Date.now() - t0 > 30 * 60000) throw new Error('Deniz videosu 30 dakikada hazırlanmadı');
    }
    const res = await falJson(q.response_url || `https://queue.fal.run/${MODEL}/requests/${q.request_id}`);
    const u = res.video && res.video.url; if (!u) throw new Error('fal sonucu video içermiyor: ' + JSON.stringify(res).slice(0, 300));
    const out = path.join(OUT, ad + '.mp4');
    const r = await fetch(u); if (!r.ok) throw new Error('Deniz videosu indirilemedi: HTTP ' + r.status);
    fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
    log('Deniz videosu hazır:', ad, ((Date.now() - t0) / 1000).toFixed(0), 'sn');
    return out;
  };
  try { return await tek(voWav, 'yuz'); }
  catch (e) {
    if (!(e.status === 422 || /duration|length|long|seconds|süre/i.test(e.message))) throw e;
    log('Ses tek parça kabul edilmedi, parçalara bölünüyor:', e.message);
  }
  // cümle başlarından ≤ 24 sn'lik parçalar
  const cuts = [0];
  for (const p of parts) if (p.t - cuts[cuts.length - 1] > 24 && p.t > 0.5) cuts.push(Math.max(cuts[cuts.length - 1] + 1, p.t - 0.1));
  cuts.push(dur);
  const vids = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const w = path.join(OUT, `ses-p${i}.wav`);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', voWav, '-ss', cuts[i].toFixed(2), '-to', cuts[i + 1].toFixed(2), w]);
    vids.push(await tek(w, `yuz-p${i}`));
  }
  const list = path.join(OUT, 'yuz-liste.txt'), out = path.join(OUT, 'yuz.mp4');
  // parçaları aynı biçime getirip birleştir
  const norm = vids.map((v, i) => { const n = path.join(OUT, `yuz-n${i}.mp4`); execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', v, '-vf', 'fps=30,format=yuv420p', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', n]); return n; });
  fs.writeFileSync(list, norm.map(n => `file '${n}'`).join('\n'));
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out]);
  return out;
}

/** Ücretsiz yol (FAL_KEY yoksa): SadTalker evdeki bilgisayarda, yalnızca işlemciyle. İlk seferde kendini kurar (deniz/sadtalker-kur.sh). */
/** Konuşulan anlar: sesin bulunduğu aralıklar (birbirine yakın olanlar birleşir) */
function konusmaDilimleri(parts, dur) {
  const dilim = [];
  for (const p of [...parts].sort((x, y) => x.t - y.t)) {
    const a = Math.max(0, p.t - 0.15), b = Math.min(dur, p.t + p.dur + 0.3), l = dilim[dilim.length - 1];
    // yalnızca neredeyse bitişik cümleler birleşir (uzun dilimler paralel işler arasında dengesizlik yaratıyordu)
    if (l && a - l.b < 0.2 && l.b - l.a < 6) l.b = Math.max(l.b, b); else dilim.push({ a: l ? Math.max(a, l.b) : a, b });
  }
  if (!dilim.length) dilim.push({ a: 0, b: dur });
  if (process.env.HD_DENIZ_SUSKU === 'foto') return dilim;
  // susulan aralar da canlı olsun (göz kırpma, hafif baş hareketi, ağız kapalı): boşluklar sessiz dilim olarak doldurulur, en çok 6 sn'lik parçalar
  const tam = []; let t = 0;
  const bosluk = (a, b) => { for (let x = a; b - x > 0.05; x = Math.min(b, x + 6)) tam.push({ a: x, b: Math.min(b, x + 6), sus: true }); };
  for (const d of dilim) { if (d.a - t > 0.05) bosluk(t, d.a); tam.push({ a: Math.max(d.a, t), b: d.b }); t = Math.max(t, d.b); }
  if (dur - t > 0.05) bosluk(t, dur);
  return tam;
}
/** Dilimleri N paralel işe dengeli böl (en uzundan başlayarak en boş işe) → her iş için dilim sıra numaraları */
function dilimPaylari(dilim, n) {
  const pay = Array.from({ length: n }, () => ({ s: 0, i: [] }));
  dilim.map((d, i) => ({ i, L: d.b - d.a })).sort((x, y) => y.L - x.L).forEach(x => { const m = pay.reduce((a, b) => (b.s < a.s ? b : a)); m.s += x.L; m.i.push(x.i); });
  return pay.map(p => p.i.sort((x, y) => x - y));
}

/** Ücretsiz yol: SadTalker yalnızca işlemciyle. İlk seferde kendini kurar (deniz/sadtalker-kur.sh).
 *  parca = {k, n}: n paralel işten k'ıncısı yalnızca kendi payını üretir ve deniz-ara/parca-k.{mp4,json} bırakır. */
async function yerelAvatar(imgFile, voWav, parts, dur, parca) {
  const kur = new URL('./deniz/sadtalker-kur.sh', import.meta.url).pathname;
  log('Ücretsiz dudak senkronu (SadTalker) hazırlanıyor…');
  const kok = String(execFileSync('bash', [kur], { stdio: ['ignore', 'pipe', 'inherit'], timeout: 60 * 60000 })).trim().split('\n').pop();
  const st = path.join(kok, 'SadTalker');
  // büyük fotoğraf her karede yapıştırmayı yavaşlatır: 720 px genişliğe indir
  const img = path.join(OUT, 'deniz-yerel.png');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', imgFile, '-vf', 'scale=720:-2', img]);
  // yalnızca konuşulan anlar işlenir (en pahalı adım kare başına yüz üretimi); aradaki sessizlikte sabit fotoğraf
  const tum = konusmaDilimleri(parts, dur);
  const secili = parca ? dilimPaylari(tum, parca.n)[parca.k] : tum.map((d, i) => i);
  const ara = path.join(OUT, 'deniz-ara');
  if (parca && !secili.length) { fs.writeFileSync(path.join(ara, `parca-${parca.k}.json`), JSON.stringify({ dilim: [] })); log('Bu işe düşen konuşma yok'); return null; }
  const dilim = secili.map(i => tum[i]);
  const sonDir = path.join(OUT, 'sadtalker'); fs.rmSync(sonDir, { recursive: true, force: true }); fs.mkdirSync(sonDir, { recursive: true });
  const wav = path.join(OUT, 'ses-yerel.wav');
  const af = dilim.map((d, i) => `[0:a]atrim=${d.a.toFixed(3)}:${d.b.toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`).join(';') + ';' + dilim.map((d, i) => `[a${i}]`).join('') + `concat=n=${dilim.length}:v=0:a=1[ao]`;
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', voWav, '-filter_complex', af, '-map', '[ao]', '-ac', '1', '-ar', '16000', wav]);
  const konusma = dilim.reduce((s, d) => s + d.b - d.a, 0);
  const cek = String(Math.max(1, os.cpus().length));
  log(`SadTalker: ${dilim.length}/${tum.length} parça, ${konusma.toFixed(1)} sn konuşma (toplam ${dur.toFixed(1)} sn), ${cek} çekirdek` + (parca ? `, iş ${parca.k + 1}/${parca.n}` : ''));
  try { log('Makine:', String(execFileSync('bash', ['-c', 'echo "$(nproc) çekirdek, yük $(cut -d" " -f1-3 /proc/loadavg)"; free -m | sed -n 2,3p | tr -s " "; grep -m1 "model name" /proc/cpuinfo'])).replace(/\s+/g, ' ').trim()); } catch { /* yoksa geç */ }
  const LIMIT = Number(process.env.DENIZ_YEREL_DK || 200);
  const t0 = Date.now();
  await new Promise((ok, no) => {
    const c = spawn(path.join(kok, 'venv/bin/python'), ['inference.py', '--driven_audio', wav, '--source_image', img, '--result_dir', sonDir, '--result_name', 'konusma.mp4',
      // baş hafif hareketli (HD_BAS_KAT: modelin hareketinin %40'ı), mimikler biraz belirgin; yüz sahnedeki fotoğrafa geri yapıştırılır
      '--preprocess', 'extfull', '--expression_scale', '1.3', '--size', '256', '--batch_size', '4', '--cpu', '--profile'],
      { cwd: st, env: { ...process.env, OMP_NUM_THREADS: cek, MKL_NUM_THREADS: cek, HD_BAS_KAT: process.env.HD_BAS_KAT || '0.4' } });
    let son = '', yuzde = -1;
    const oku = d => { son = (son + d).slice(-4000);
      // yüz üretimi hızını ölç: bu gidişle süre sınırı aşılacaksa saatlerce boşuna çalışma, açık bir hatayla dur
      const fr = String(d).match(/Face Renderer:+\s*\d+%\|[^|]*\|\s*(\d+)\/(\d+)\s*\[(\d+):(\d+)(?::(\d+))?/);
      if (fr && Number(fr[1]) >= 3 && !c.olcum) {
        const n = Number(fr[1]), N = Number(fr[2]), sn = fr[5] !== undefined ? Number(fr[3]) * 3600 + Number(fr[4]) * 60 + Number(fr[5]) : Number(fr[3]) * 60 + Number(fr[4]);
        const kalan = sn / n * (N - n) / 60, gecen = (Date.now() - t0) / 60000;
        if (n >= 3) { c.olcum = true; log(`SadTalker hızı: ${(sn / n).toFixed(1)} sn/adım, tahmini kalan ${kalan.toFixed(0)} dk`);
          if (gecen + kalan > LIMIT) { c.kill('SIGKILL'); c.yavas = `Evdeki bilgisayar ücretsiz dudak senkronu için çok yavaş: adım başına ${(sn / n).toFixed(0)} sn, tahmini ${(gecen + kalan).toFixed(0)} dk (sınır ${LIMIT} dk)`; } }
      }
      const m = String(d).match(/(\d+)%\|/g); if (m) { const y = Number(m[m.length - 1].replace(/\D/g, '')); if (y >= yuzde + 10 || y < yuzde) { yuzde = y; log('SadTalker', y + '%', ((Date.now() - t0) / 60000).toFixed(1) + ' dk'); } }
      String(d).split(/\r|\n/).filter(l => /stage|elapsed|Error|error|named/i.test(l)).forEach(l => log('SadTalker:', l.trim().slice(0, 200))); };
    c.stdout.on('data', oku); c.stderr.on('data', oku);
    c.on('error', no);
    c.on('close', k => c.yavas ? no(new Error(c.yavas)) : k === 0 ? ok() : no(new Error('SadTalker başarısız (çıkış ' + k + '): ' + son.replace(/\s+/g, ' ').slice(-400))));
  });
  const kv = path.join(sonDir, 'konusma.mp4');
  if (!fs.existsSync(kv)) throw new Error('SadTalker videosu oluşmadı');
  log('SadTalker bitti:', ((Date.now() - t0) / 60000).toFixed(1), 'dk');
  // dudaklar sese birebir: Wav2Lip (ücretsiz) SadTalker yüzünün ağız bölgesini yeniden çizer; olmazsa SadTalker'ın hâli kalır
  if (process.env.HD_WAV2LIP !== '0') {
    const t1 = Date.now();
    try {
      const w = String(execFileSync('bash', [new URL('./deniz/wav2lip-kur.sh', import.meta.url).pathname], { stdio: ['ignore', 'pipe', 'inherit'], timeout: 30 * 60000 })).trim().split('\n').pop();
      const kv2 = path.join(sonDir, 'konusma-w2l.mp4');
      execFileSync(path.join(kok, 'venv/bin/python'), ['inference.py', '--checkpoint_path', 'checkpoints/wav2lip_gan.pth', '--face', kv, '--audio', wav, '--outfile', kv2,
        '--pads', '0', '15', '0', '0', '--face_det_batch_size', '4', '--wav2lip_batch_size', '64'],
        { cwd: w, stdio: ['ignore', 'ignore', 'pipe'], timeout: 90 * 60000, env: { ...process.env, OMP_NUM_THREADS: cek, MKL_NUM_THREADS: cek } });
      const sure = f => Number(String(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f])).trim()) || 0;
      const d1 = sure(kv), d2 = fs.existsSync(kv2) ? sure(kv2) : 0;
      if (d2 > 0 && Math.abs(d2 - d1) < 0.5) {
        // sesi ve süreyi SadTalker videosuyla aynı tut (yalnızca görüntü değişir)
        const kv3 = path.join(sonDir, 'konusma-w2l2.mp4');
        execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', kv2, '-i', kv, '-map', '0:v', '-map', '1:a?', '-t', d1.toFixed(3), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'copy', kv3]);
        fs.renameSync(kv3, kv);
        log('Wav2Lip: dudaklar sese oturtuldu,', ((Date.now() - t1) / 60000).toFixed(1), 'dk');
      } else log('Wav2Lip: süre tutmadı (', d1.toFixed(2), '/', d2.toFixed(2), 'sn), SadTalker hâli kullanılıyor');
    } catch (e) { log('Wav2Lip olmadı, SadTalker hâli kullanılıyor:', String(e.stderr || e.message || e).replace(/\s+/g, ' ').slice(-300)); }
  }
  if (parca) {
    fs.copyFileSync(kv, path.join(ara, `parca-${parca.k}.mp4`));
    fs.writeFileSync(path.join(ara, `parca-${parca.k}.json`), JSON.stringify({ dilim }));
    return null;
  }
  return yuzBirlestir(img, dur, [{ clip: kv, dilim }]);
}

/** Sabit fotoğrafın üstüne konuşma klipleri, her dilim kendi zamanında ve kısa geçişle → out/yuz.mp4
 *  kumeler: [{clip, dilim:[{a,b}…]}] (klip, dilimlerin art arda eklenmiş hâli) */
function yuzBirlestir(img, dur, kumeler) {
  const [IW, IH] = String(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', img])).trim().split(',').map(Number);
  const out = path.join(OUT, 'yuz.mp4');
  const girdi = ['-loop', '1', '-t', dur.toFixed(2), '-i', img];
  const fc = [`[0:v]fps=25,scale=${IW}:${IH},setsar=1,format=yuv420p[b0]`];
  let son = 'b0', n = 0;
  // komşu dilim varsa o kenarda saydamlaşma yok (arada sabit fotoğraf görünmesin)
  const hepsi = kumeler.flatMap(k => k.dilim);
  const bitisik = (x, yer) => hepsi.some(e => Math.abs((yer === 'bas' ? e.b : e.a) - x) < 0.06);
  kumeler.filter(k => k.dilim.length).forEach((k, ki) => {
    girdi.push('-i', k.clip);
    fc.push(`[${ki + 1}:v]fps=25,scale=${IW}:${IH},setsar=1,format=yuva420p,split=${k.dilim.length}${k.dilim.map((d, i) => `[k${ki}_${i}]`).join('')}`);
    let o = 0;
    k.dilim.forEach((d, i) => {
      const L = d.b - d.a, f = Math.min(0.15, L / 4);
      const fin = bitisik(d.a, 'bas') ? '' : `,fade=t=in:st=0:d=${f.toFixed(2)}:alpha=1`, fout = bitisik(d.b, 'son') ? '' : `,fade=t=out:st=${(L - f).toFixed(3)}:d=${f.toFixed(2)}:alpha=1`;
      fc.push(`[k${ki}_${i}]trim=${o.toFixed(3)}:${(o + L).toFixed(3)},setpts=PTS-STARTPTS${fin}${fout},setpts=PTS+${d.a.toFixed(3)}/TB[p${n}]`,
        `[${son}][p${n}]overlay=0:0:eof_action=pass[b${n + 1}]`);
      son = 'b' + (n + 1); n++; o += L;
    });
  });
  execFileSync('ffmpeg', ['-y', '-v', 'error', ...girdi, '-filter_complex', fc.join(';'), '-map', `[${son}]`,
    '-t', dur.toFixed(2), '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', out]);
  log('Yüz videosu hazır:', n, 'konuşma parçası');
  return out;
}

/** Elde tutulan telefon görselinde (yeşil ekran) ekranın yeri: {x,y,w,h} ya da null */
function ekranYeri(png, w, h) {
  try {
    // yeşil pikseller beyaz, kalanı siyah maske → en büyük yeşil alanın sınırları
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', png, '-vf', 'format=yuva444p,chromakey=0x00FF00:0.25:0.0,alphaextract,negate', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 64 << 20 });
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    const rowN = new Array(h).fill(0), colN = new Array(w).fill(0);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (raw[y * w + x] > 128) { rowN[y]++; colN[x]++; }
    // kenardaki tek tük yeşil gürültüyü at: satır/sütunda en az %25 yeşil
    for (let y = 0; y < h; y++) if (rowN[y] > w * 0.12) { y0 = Math.min(y0, y); y1 = y; }
    for (let x = 0; x < w; x++) if (colN[x] > h * 0.12) { x0 = Math.min(x0, x); x1 = x; }
    if (x1 < 0 || y1 < 0) return null;
    const r = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    return r.w > 80 && r.h > 140 && r.h / r.w > 1.4 && r.h / r.w < 2.6 ? r : null;
  } catch { return null; }
}

/** Son video: üstte Deniz, altta telefonda ekran kaydı, Deniz'in yapay zekâ etiketi, bizim ses izimiz */
/** UGC görünümü: Deniz üst alanı tam kaplar; söylediği veri o anda altta bir "sticker" olarak belirir (Reels'teki yazı etiketleri gibi).
 *  Döner: 1080x880 video */
function ugcKartlar(yuz, dur, kartlar) {
  const W = DZ.W, H = DZ.YUZ_H, out = path.join(OUT, 'yuz-ugc.mp4');
  const F7 = dzAsset('Manrope-700.ttf'), F5 = dzAsset('Manrope-500.ttf');
  const yaz = (ad, t) => { const f = path.join(OUT, 'ugc-' + ad + '.txt'); fs.writeFileSync(f, t); return f; };
  const f = [`scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H}:(iw-${W})/2:(ih-${H})*0.22`];
  const vs = 64, es = 34, px = 34, py = 22;
  kartlar.forEach((k, i) => {
    const t0 = k.t + 0.15, t1 = Math.min(i + 1 < kartlar.length ? kartlar[i + 1].t : dur, t0 + 4.5);
    if (t1 - t0 < 0.6) return;
    // kutu genişliği yaklaşık: en uzun satır (Manrope ~0.58em/karakter)
    const w = Math.round(Math.max(k.deger.length * vs * 0.6, (k.etiket || '').length * es * 0.53)) + px * 2;
    const h = py * 2 + vs + (k.etiket ? es + 10 : 0);
    const x = Math.round(W * 0.06), y = Math.round(H * 0.86) - h;
    const en = `between(t,${t0.toFixed(2)},${t1.toFixed(2)})`;
    f.push(`drawbox=x=${x + 6}:y=${y + 8}:w=${w}:h=${h}:color=black@0.25:t=fill:enable='${en}'`,
      `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=white@0.96:t=fill:enable='${en}'`,
      `drawbox=x=${x}:y=${y}:w=10:h=${h}:color=${DZR.vurgu}:t=fill:enable='${en}'`,
      `drawtext=fontfile=${F7}:textfile=${yaz('d' + i, k.deger)}:expansion=none:fontsize=${vs}:fontcolor=${DZR.yazi}:x=${x + px}:y=${y + py - 6}:enable='${en}'`);
    if (k.etiket) f.push(`drawtext=fontfile=${F5}:textfile=${yaz('e' + i, k.etiket)}:expansion=none:fontsize=${es}:fontcolor=0x3C4B55:x=${x + px}:y=${y + py + vs + 4}:enable='${en}'`);
  });
  f.push('format=yuv420p');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', yuz, '-vf', f.join(','), '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', out]);
  return out;
}

/** Sunum tahtası: yüz videosunu üst alana (1080x880) yerleştirir; sahnedeki yeşil tahtanın (yoksa sol tarafa çizilen tahtanın)
 *  içine başlık ve Deniz'in söylediği veriler kart kart, konuştuğu anda belirir. Döner: 1080x880 video */
function panoCiz(yuz, dur, kartlar, baslik, alt) {
  const W = DZ.W, H = DZ.YUZ_H, out = path.join(OUT, 'yuz-pano.mp4');
  const yer = `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H}:(iw-${W})/2:(ih-${H})*0.22`;
  // yeşil tahtanın yeri: ilk karede
  const kare = path.join(OUT, 'pano-kare.png');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', yuz, '-frames:v', '1', '-vf', yer, kare]);
  let b = ekranYeri(kare, W, H), cizili = false;
  if (!b || b.w < W * 0.25 || b.h < H * 0.3) { b = { x: Math.round(W * 0.04), y: Math.round(H * 0.09), w: Math.round(W * 0.5), h: Math.round(H * 0.78) }; cizili = true; }
  log('Sunum tahtası:', cizili ? 'çiziliyor' : 'sahnede bulundu', JSON.stringify(b));
  const F7 = dzAsset('Manrope-700.ttf'), F5 = dzAsset('Manrope-500.ttf');
  const yaz = (ad, t) => { const f = path.join(OUT, 'pano-' + ad + '.txt'); fs.writeFileSync(f, t); return f; };
  const dt = (file, font, size, color, x, y, en) => `drawtext=fontfile=${font}:textfile=${file}:expansion=none:fontsize=${size}:fontcolor=${color}:x=${x}:y=${y}` + (en ? `:enable='${en}'` : '');
  // tahta sahnede yoksa: Deniz sağa, sol taraf bulanık arka plan, tahta üstüne çizilir
  const taban = cizili ? `split[a][c];[a]${yer},boxblur=24:2[bg];[c]scale=-2:${H}:flags=lanczos,crop='min(iw,${Math.round(W * 0.56)})':${H}:(iw-ow)/2:0[dz];[bg][dz]overlay=W-w:0` : yer;
  const f = [taban];
  if (cizili) f.push(`drawbox=x=${b.x + 8}:y=${b.y + 10}:w=${b.w}:h=${b.h}:color=black@0.35:t=fill`, `drawbox=x=${b.x - 10}:y=${b.y - 10}:w=${b.w + 20}:h=${b.h + 20}:color=0x464E54:t=fill`);
  f.push(`drawbox=x=${b.x - 3}:y=${b.y - 3}:w=${b.w + 6}:h=${b.h + 6}:color=0xF6F8F7:t=fill`);
  const p = Math.round(b.w * 0.07), bs = Math.round(b.h * 0.085), as = Math.round(b.h * 0.05);
  if (baslik) f.push(dt(yaz('baslik', baslik), F7, bs, '0x06344D', b.x + p, b.y + Math.round(b.h * 0.06)));
  if (alt) f.push(dt(yaz('alt', alt), F5, as, '0x5A6973', b.x + p, b.y + Math.round(b.h * 0.06) + bs + Math.round(bs * 0.25)));
  const ust = b.y + Math.round(b.h * 0.3), SL = 3, sh = Math.floor((b.y + b.h - Math.round(b.h * 0.05) - ust) / SL), kh = Math.round(sh * 0.86);
  const vs = Math.round(kh * 0.42), es = Math.round(kh * 0.22);
  kartlar.forEach((k, i) => {
    const t0 = k.t.toFixed(2), t1 = (i + 1 < kartlar.length ? kartlar[i + 1].t : dur + 1).toFixed(2), tg = (i + SL < kartlar.length ? kartlar[i + SL].t : dur + 1).toFixed(2);
    const y = ust + (i % SL) * sh, x = b.x + Math.round(p * 0.6), w = b.w - Math.round(p * 1.2);
    const parlak = `between(t,${t0},${t1})`, soluk = `between(t,${t1},${tg})`;
    f.push(`drawbox=x=${x}:y=${y}:w=${w}:h=${kh}:color=0xE2F0F6:t=fill:enable='${parlak}'`, `drawbox=x=${x}:y=${y}:w=${w}:h=${kh}:color=0xEEF1F2:t=fill:enable='${soluk}'`);
    const vf = yaz('d' + i, k.deger), ef = k.etiket ? yaz('e' + i, k.etiket) : null, tx = x + Math.round(p * 0.6), ty = y + Math.round(kh * 0.1);
    f.push(dt(vf, F7, vs, '0x06344D', tx, ty, parlak), dt(vf, F7, vs, '0xA3AFB6', tx, ty, soluk));
    if (ef) f.push(dt(ef, F5, es, '0x3C4B55', tx, ty + vs + Math.round(kh * 0.06), parlak), dt(ef, F5, es, '0xA3AFB6', tx, ty + vs + Math.round(kh * 0.06), soluk));
  });
  f.push('format=yuv420p');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', yuz, '-filter_complex', '[0:v]' + f.join(',') + '[o]', '-map', '[o]', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', out]);
  return out;
}

function denizBirlestir(ekran, yuz, ses, dur, out, el) {
  const D = dur.toFixed(2);
  const args = ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${DZR.zemin}:s=${DZ.W}x${DZ.H}:r=30:d=${D}`, '-i', yuz, '-i', ekran, '-i', ses, '-i', dzAsset(DZR.etiket)];
  const fc = [
    // Deniz: üst alanı doldur (portre görselde yüz üst-ortada)
    `[1:v]fps=30,scale=${DZ.W}:${DZ.YUZ_H}:force_original_aspect_ratio=increase,crop=${DZ.W}:${DZ.YUZ_H}:(iw-${DZ.W})/2:(ih-${DZ.YUZ_H})*0.22,tpad=stop_mode=clone:stop_duration=60[yz]`,
    `[0:v][yz]overlay=0:0:shortest=0[v1]`,
  ];
  let last = 'v1';
  if (el && el.yer) {
    // gerçek el fotoğrafı: telefonu alt alana sığdır, ekran kaydını yeşil ekranın yerine koy, eli üste bindir
    const k = Math.min(DZ.W / el.w, (DZ.H - DZ.YUZ_H - 10) / el.h), ew = Math.round(el.w * k / 2) * 2, eh = Math.round(el.h * k / 2) * 2;
    const ex = Math.round((DZ.W - ew) / 2), ey = DZ.H - eh;
    const s = el.yer, sx = ex + Math.round(s.x * k), sy = ey + Math.round(s.y * k), sw = Math.round(s.w * k / 2) * 2, sh = Math.round(s.h * k / 2) * 2;
    args.push('-i', el.file);
    fc.push(`[2:v]fps=30,scale=${sw}:${sh}:force_original_aspect_ratio=increase,crop=${sw}:${sh}[scr]`, `[${last}][scr]overlay=${sx}:${sy}[v2]`,
      `[5:v]scale=${ew}:${eh},format=yuva444p,chromakey=0x00FF00:0.22:0.06,despill=green,format=yuva420p[el]`, `[v2][el]overlay=${ex}:${ey}[v3]`);
    last = 'v3';
  } else {
    // çizilmiş telefon çerçevesi
    args.push('-i', dzAsset('golge.png'), '-i', dzAsset('ekran-maske.png'), '-i', dzAsset('telefon.png'));
    fc.push(`[${last}][5:v]overlay=0:0[v2]`, `[2:v]fps=30,scale=${DZ.SW}:${DZ.SH},format=rgba[s0]`, `[6:v]format=gray,scale=${DZ.SW}:${DZ.SH}[m]`,
      `[s0][m]alphamerge[scr]`, `[v2][scr]overlay=${DZ.SX}:${DZ.SY}[v3]`, `[v3][7:v]overlay=0:0[v4]`);
    last = 'v4';
  }
  fc.push(`[${last}][4:v]overlay=${DZ.ETIKET_X}:${DZ.ETIKET_Y},format=yuv420p[vo]`);
  execFileSync('ffmpeg', [...args, '-filter_complex', fc.join(';'), '-map', '[vo]', '-map', '3:a', '-t', D,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-profile:v', 'high', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', out], { stdio: 'inherit' });
  return out;
}

/** Küçük parçalarla yükleme (otokiyas): yukle-lib.mjs (test: node test/yukle-test.mjs) */
async function parcaliYukle(sc, vbuf, kapak, sig) {
  return parcaliYukleLib(sc, vbuf, kapak, sig, { admin: ADMIN, log, sleep, Erisilemedi, baglantiYok, bulut: process.env.RUNNER_ENVIRONMENT === 'github-hosted',
    parcaMB: Number(process.env.YUKLE_PARCA_MB || 1.5) });
}

/** Instagram Reels sınırları (Meta): video en çok 25 Mbps, ses AAC en çok 128 kbps / 48 kHz. Aşan video Instagram'da
 *  "Media upload has failed with error code 2207085" ile işlenemiyor. Yüklemeden önce ölçer, aşıyorsa yeniden kodlar; ölçümü günlüğe yazar. */
function reelsUyumla(out) {
  try {
    const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,bit_rate,sample_rate,width,height,avg_frame_rate:format=bit_rate,duration', '-of', 'json', out]).toString());
    const st = j.streams || [], v = st.find(x => x.codec_type === 'video') || {}, a = st.find(x => x.codec_type === 'audio');
    const vb = Number(v.bit_rate) || 0, ab = a ? Number(a.bit_rate) || 0 : 0, sure = Number((j.format || {}).duration) || 0;
    // saniyelik tepe bit hızı (ortalama altında kalsa da tepe yüksekse Meta işleyemeyebiliyor)
    let tepe = 0;
    try {
      const p = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,size', '-of', 'csv=p=0', out], { maxBuffer: 64 * 1048576 }).toString().trim().split('\n');
      const sn = {}; for (const l of p) { const [t, b] = l.split(','); const k = Math.floor(Number(t) || 0); sn[k] = (sn[k] || 0) + (Number(b) || 0) * 8; }
      tepe = Math.max(0, ...Object.values(sn));
    } catch { /* ölçülemezse yalnızca ortalama */ }
    const mb = x => (x / 1e6).toFixed(1);
    log(`Reels uyumu: video ${v.codec_name} ${v.width}x${v.height} ${v.avg_frame_rate} ort. ${mb(vb)} Mbps, tepe ${mb(tepe)} Mbps; ses ${a ? a.codec_name + ' ' + Math.round(ab / 1000) + ' kbps ' + a.sample_rate + ' Hz' : 'yok'}; ${sure.toFixed(1)} sn`);
    const videoFazla = vb > 20e6 || tepe > 24e6, sesFazla = !!a && (ab > 130000 || a.codec_name !== 'aac' || Number(a.sample_rate) !== 48000);
    if (!videoFazla && !sesFazla) return out;
    const yeni = out.replace(/\.mp4$/, '') + '-reels.mp4';
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', out,
      ...(videoFazla ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-maxrate', '12M', '-bufsize', '12M', '-pix_fmt', 'yuv420p', '-profile:v', 'high'] : ['-c:v', 'copy']),
      ...(a ? ['-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2'] : ['-an']), '-movflags', '+faststart', yeni]);
    log(`Reels uyumu: ${videoFazla ? 'video bit hızı sınırlandı (en çok 12 Mbps)' : ''}${videoFazla && sesFazla ? ', ' : ''}${sesFazla ? 'ses 128 kbps AAC 48 kHz yapıldı' : ''}`);
    return yeni;
  } catch (e) { log('Reels uyumu ölçülemedi: ' + String(e.message || e).slice(0, 200)); return out; }
}

/** otokiyas: yüklemeden önce Instagram'ın kabul ettiği kesin biçime getirir (2207077 "desteklenmeyen video" hatası için):
 *  H.264 High yuv420p, 1080x1920, sabit 30 fps, AAC 48 kHz stereo (ses yoksa sessiz iz), moov başta (faststart). */
function igKodla(out) {
  const yeni = out.replace(/\.mp4$/, '') + '-ig.mp4';
  try {
    const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'json', out]).toString());
    const ses = (j.streams || []).some(x => x.codec_type === 'audio');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', out, ...(ses ? [] : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000']),
      '-map', '0:v:0', '-map', ses ? '0:a:0' : '1:a:0',
      '-vf', 'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-maxrate', '12M', '-bufsize', '12M', '-profile:v', 'high', '-level', '4.1', '-pix_fmt', 'yuv420p', '-r', '30', '-g', '60',
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2', '-shortest', '-movflags', '+faststart', yeni]);
    log('Instagram biçimi: H.264 yuv420p 1080x1920 30 fps, AAC 48 kHz, faststart');
    return yeni;
  } catch (e) { log('Instagram biçimine çevrilemedi, olduğu gibi yükleniyor: ' + String(e.message || e).slice(0, 200)); return out; }
}

/**
 * Yalnızca yeniden kodlama (hadidenize paneli, Instagram 2207077 / 2207085 / yükleme HTTP 400 sonrası, içerik başına bir kez):
 * sunucudaki hazır mp4 indirilir, video baştan üretilmez (Ege'de de ücret yok). Kesin Instagram ayarları: H.264 High yuv420p,
 * 30 kare/sn sabit, 1080x1920 (oran korunur, gerekirse siyah kenar), AAC 128 kbps 48 kHz stereo (ses yoksa sessiz iz), faststart.
 */
async function kodlaUret(sc) {
  if (!ADMIN) throw new Error('HD_ADMIN yok');
  fs.mkdirSync(OUT, { recursive: true });
  const giris = path.join(OUT, 'kodla-giris.mp4'), cikis = path.join(OUT, 'kodla-reels.mp4');
  try {
    if (!(await indirDosya(String(sc.video || ''), giris))) throw new Error('Hazır video indirilemedi: ' + String(sc.video || '').replace(/^https?:\/\/[^/]+/, ''));
    const pr = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'json', giris]).toString());
    const ses = (pr.streams || []).some(x => x.codec_type === 'audio');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', giris, ...(ses ? [] : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000']),
      '-map', '0:v:0', '-map', ses ? '0:a:0' : '1:a:0',
      '-vf', 'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=black,fps=30,format=yuv420p,setsar=1',
      '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.1', '-preset', 'veryfast', '-crf', '20', '-maxrate', '12M', '-bufsize', '12M', '-pix_fmt', 'yuv420p', '-r', '30', '-vsync', 'cfr',
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2', ...(ses ? [] : ['-shortest']), '-movflags', '+faststart', cikis], { stdio: 'inherit' });
    log('Yeniden kodlandı (Instagram ayarları): H.264 yuv420p 1080x1920 30 kare/sn, AAC 48 kHz' + (ses ? '' : ' (sessiz iz eklendi)') + ', faststart');
    // kapak: paneldeki mevcut kapak; yoksa videodan kare (kapak sondaysa son kare, değilse 1. saniye)
    const kapak = path.join(OUT, 'kodla-kapak.jpg');
    let kp = false;
    if (sc.kapak) { try { kp = await indirDosya(String(sc.kapak), kapak); } catch { kp = false; } }
    if (!kp) {
      const D = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', cikis]).toString()) || 2;
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(sc.kapak_sonda_var ? Math.max(0, D - 0.25) : Math.min(1, D / 2)), '-i', cikis, '-frames:v', '1', '-q:v', '3', kapak]);
    }
    await videoYukle(sc, cikis, kapak, ISTEK);
    log('Yeniden kodlama tamam: içerik #' + sc.id);
  } catch (e) {
    if (!agHatasi(e) && sc.t) await fetch(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=durum`, { method: 'POST', body: new URLSearchParams({ state: 'hata', error: ('Yeniden kodlama: ' + String(e.message || e)).slice(0, 280) }) }).catch(() => {});
    throw e;
  }
}

/** Reels kapağı videonun SONUNDA (kmybilisim ortak kararı): kapak görseli hazırlanır (yazı ve logo ortadaki 1080x1350 alanda; profil ızgarası üstü/altı kırpar)
 *  ve videonun sonuna 0,5 sn durağan kare olarak eklenir, ses son karede kısılarak biter. Panel paylaşımda cover_url göndermez, thumb_offset = süre - 250 ms.
 *  kaynak: kapak arka planı için bir kare (yoksa videonun 0,6. saniyesi). Döner: { out, kapak } (başarısızsa değişmeden) */
async function kapakSonaEkle(sc, out, kaynak) {
  try {
    const F7 = dzAsset('Manrope-700.ttf'), F5 = dzAsset('Manrope-500.ttf');
    const d = path.join(OUT, 'kapak-son'); fs.mkdirSync(d, { recursive: true });
    const yaz = (ad, t) => { const f = path.join(d, ad + '.txt'); fs.writeFileSync(f, t); return f; };
    const sure = f => Number(String(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f])).trim()) || 0;
    let arka = kaynak && fs.existsSync(kaynak) ? kaynak : path.join(d, 'kare.jpg');
    if (arka.endsWith('kare.jpg')) execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '0.6', '-i', out, '-frames:v', '1', '-q:v', '2', arka]);
    // yazı: ana satır büyük (en çok 3 satır), alt satır küçük; hepsi 1080x1350 güvenli alanda (y 285-1635)
    const ana = String(sc.kapak_yazi || sc.title || '').trim().toLocaleUpperCase('tr-TR'), alt = String(sc.kapak_alt || '').trim();
    const sar = (t, n) => { const sat = ['']; for (const w of t.split(/\s+/)) { const l = sat[sat.length - 1]; if (l && (l + ' ' + w).length > n) sat.push(w); else sat[sat.length - 1] = (l + ' ' + w).trim(); } return sat.filter(Boolean); };
    let satirlar = sar(ana, 16); if (satirlar.length > 3) satirlar = sar(ana, 22).slice(0, 3);
    const uzun = Math.max(...satirlar.map(x => x.length), 1), fs1 = uzun <= 10 ? 118 : uzun <= 14 ? 100 : uzun <= 18 ? 84 : 70, ara = Math.round(fs1 * 1.18);
    const logo = path.join(d, 'logo.png'), logoVar = !!sc.kapak_logo && await indirDosya(`${ADMIN}/${sc.kapak_logo}`, logo);
    const altS = alt ? sar(alt, 30).slice(0, 2) : [];
    const blokH = satirlar.length * ara + (altS.length ? 40 + altS.length * 66 : 0), y0 = Math.round(960 - blokH / 2 + (logoVar ? 80 : 0));
    const f = ['[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=6:1,eq=brightness=-0.22:saturation=1.1,setsar=1[bg]'];
    let son = 'bg';
    if (logoVar) {   // saydam logo beyaz zemine oturtulur (koyu arka planda okunsun)
      f.push(`[1:v]scale=380:-1,format=rgba,split[la][lb]`, `[lb]drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill[wb]`, `[wb][la]overlay,pad=iw+64:ih+40:32:20:color=white[lg]`,
        `[${son}][lg]overlay=(W-w)/2:${Math.max(300, y0 - 250)}[l1]`); son = 'l1';
    }
    const bant = sc.kapak_bant ? String(sc.kapak_bant).replace('#', '0x') : '';   // viral formül 2.1: sarı vurgu bandı üstünde iri başlık
    const dt = satirlar.map((l, i) => bant
      ? `drawtext=fontfile=${F7}:textfile=${yaz('s' + i, l)}:expansion=none:fontsize=${fs1}:fontcolor=0x101820:box=1:boxcolor=${bant}:boxborderw=22:x=(w-text_w)/2:y=${y0 + i * Math.round(ara * 1.12)}`
      : `drawtext=fontfile=${F7}:textfile=${yaz('s' + i, l)}:expansion=none:fontsize=${fs1}:fontcolor=white:borderw=5:bordercolor=black@0.8:x=(w-text_w)/2:y=${y0 + i * ara}`);
    altS.forEach((l, i) => dt.push(`drawtext=fontfile=${F5}:textfile=${yaz('alt' + i, l)}:expansion=none:fontsize=46:fontcolor=white:box=1:boxcolor=0x06344D@0.85:boxborderw=14:x=(w-text_w)/2:y=${y0 + satirlar.length * ara + 40 + i * 66}`));
    f.push(`[${son}]${dt.join(',')},format=yuvj420p[k]`);
    const kapak = path.join(d, 'kapak.jpg');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', arka, ...(logoVar ? ['-i', logo] : []), '-filter_complex', f.join(';'), '-map', '[k]', '-frames:v', '1', '-q:v', '2', kapak]);
    // videonun sonuna 0,5 sn kapak karesi; ses son karede kısılarak biter (başa hiçbir şey eklenmez)
    const D = sure(out), ses = /audio/.test(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', out]).toString());
    const yeni = out.replace(/\.mp4$/, '') + '-kapakli.mp4';
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', out, '-loop', '1', '-framerate', '30', '-t', '0.5', '-i', kapak, '-filter_complex',
      `[0:v]scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,fps=30,format=yuv420p,setsar=1[v0];[1:v]scale=1080:1920,fps=30,format=yuv420p,setsar=1[v1];[v0][v1]concat=n=2:v=1:a=0[v]`
        + (ses ? `;[0:a]afade=t=out:st=${Math.max(0, D - 0.35).toFixed(2)}:d=0.35,apad=pad_dur=0.5,atrim=0:${(D + 0.5).toFixed(2)}[a]` : ''),
      '-map', '[v]', ...(ses ? ['-map', '[a]', '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2'] : ['-an']),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-maxrate', '12M', '-bufsize', '12M', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-r', '30', '-movflags', '+faststart', yeni]);
    log(`Kapak videonun sonuna eklendi: ${D.toFixed(2)} → ${sure(yeni).toFixed(2)} sn · "${satirlar.join(' / ')}"${alt ? ' · ' + alt : ''}${logoVar ? ' · logo' : ''}`);
    return { out: yeni, kapak };
  } catch (e) { log('Kapak sona eklenemedi (video kapaksız gider):', String(e.message || e).slice(0, 200)); return { out, kapak: kaynak }; }
}

/** Hazır videoyu ve kapağını içeriğe yükler (uretim-api; olmazsa kayit-api, tarayıcı, parça parça) */
/**
 * Kapak videonun SONUNA (kmybilisim ortak kararı, 02.01.2027): Natro'ya ayrı kapak görseli yükleyemediğimiz için kapak 0,5 sn durağan kare olarak
 * eklenir, paylaşımda thumb_offset = süre - 250 ms ile seçilir. Başa bir şey eklenmez (video kancayla açılır); ses son karede kısılarak biter.
 * Kapak 9:16 değilse (ör. 1080x1350 kıyas kapağı) bulanık zemin üstünde ortalanır: yazı ve logo ortadaki 1080x1350 alanda kalır (ızgara kırpması).
 */
function kapakSona(video, kapak, outF) {
  if (!kapak || !fs.existsSync(kapak)) return video;
  const pr = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', video]).toString());
  const vs = pr.streams.find(x => x.codec_type === 'video'), ses = pr.streams.some(x => x.codec_type === 'audio');
  const W = vs.width || 1080, H = vs.height || 1920, D = Number(pr.format.duration) || 0;
  const kp = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'json', kapak]).toString()).streams[0] || {};
  const dikey = kp.width && kp.height && Math.abs(kp.width / kp.height - W / H) < 0.03;
  const gW = W, gH = Math.round(W * 1350 / 1080);   // güvenli alan 1080x1350 (aynı oran)
  const kf = dikey ? `[1:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`
    : `[1:v]split[ka][kb];[ka]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=40:6,eq=brightness=-0.18[kz];[kb]scale=${gW}:${gH}:force_original_aspect_ratio=decrease[ko];[kz][ko]overlay=(W-w)/2:(H-h)/2`;
  const fc = `${kf},fps=30,format=yuv420p,setsar=1[k];[0:v]fps=30,format=yuv420p,setsar=1[v0];[v0][k]concat=n=2:v=1:a=0[v]`
    + (ses ? `;[0:a]afade=t=out:st=${Math.max(0, D - 0.35).toFixed(3)}:d=0.35,apad=pad_dur=0.5[a]` : '');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', video, '-loop', '1', '-framerate', '30', '-t', '0.5', '-i', kapak, '-filter_complex', fc,
    '-map', '[v]', ...(ses ? ['-map', '[a]', '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2'] : []),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-maxrate', '12M', '-bufsize', '12M', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-r', '30',
    '-t', (D + 0.5).toFixed(3), '-movflags', '+faststart', outF], { stdio: 'inherit' });
  const D2 = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', outF]).toString()) || 0;
  log(`Kapak videonun sonuna eklendi (${dikey ? '9:16' : 'ortalanmış ' + kp.width + 'x' + kp.height}): ${D.toFixed(2)} → ${D2.toFixed(2)} sn, kapak karesi ≈ ${Math.round(D2 * 1000 - 250)} ms`);
  return outF;
}

async function videoYukle(sc, out, kapak, istek) {
  if (sc.kapak_sonda && !/otokiyas/.test(ADMIN)) ({ out, kapak } = await kapakSonaEkle(sc, out, kapak));   // kapak videonun sonunda (panel thumb_offset ile seçer)
  out = reelsUyumla(out);   // Instagram'ın bit hızı sınırları (2207085)
  if (/otokiyas/.test(String(process.env.HD_SITE || '')) || /otokiyas/.test(ADMIN)) { try { out = kapakSona(out, kapak, path.join(OUT, 'kapakli.mp4')); } catch (e) { log('Kapak sona eklenemedi, video kapaksız yükleniyor:', e.message.slice(0, 200)); } }
  if (/otokiyas/.test(String(process.env.HD_SITE || '')) || /otokiyas/.test(ADMIN)) out = igKodla(out);   // son adım: Instagram'ın kabul ettiği kesin biçim
  const api = (islem, init) => getir(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=${islem}`, init);
  // içeriğe bağla (imza: içerik şu anki hâliyle)
  const sig = (await (await api('imza')).json()).sig || '';
  const vbuf = fs.readFileSync(out);
  // otokiyas: sunucunun önündeki koruma büyük gövdeli isteği kesip IP'yi bir süre engelliyor (3,5 MB geçiyor, 7 MB+ kesiliyor);
  // bu yüzden büyük dosya hiç tek parça gönderilmez, en baştan küçük parçalarla gider
  if (/otokiyas/.test(String(process.env.HD_SITE || ''))) {   // otokiyas: her boyutta parçalı (sunucu parçaları ayrı dosyalarda tutar)
    await parcaliYukle(sc, vbuf, kapak, sig);
    if (istek) { const f2 = new FormData(); f2.append('istek', istek); await fetch(`${ADMIN}/ig/kayit-api.php?islem=bitti`, { method: 'POST', headers: { 'X-Token': TOKEN.trim() }, body: f2 }).catch(() => {}); }
    return;
  }
  // yükleme yolu: önce uretim-api; dosya ulaşmazsa X-Token'lı kayit-api (normal videoların yüklendiği yol), o da olmazsa parça parça
  let yol = 'uretim';
  const yapi = (alt, init) => yol === 'kayit'
    ? getir(`${ADMIN}/ig/kayit-api.php?islem=uret&alt=${alt}&id=${sc.id}`, { ...init, headers: { 'X-Token': TOKEN.trim() } })
    : api(alt, init);
  let parcali = false;   // sunucunun istek boyutu sınırı (post_max_size) aşılırsa video 3 MB'lık parçalar hâlinde gönderilir
  let CH = 3 * 1048576;   // sunucunun sınırı bilinmiyor: parça reddedilirse boyut yarıya iner (en az 256 KB) ve baştan başlanır
  const parcaGonder = async () => {
    for (;;) {
      let red = false;
      for (let n = 0, o = 0; o < vbuf.length; n++, o += CH) {
        const f = new FormData(); f.append('n', String(n));
        f.append('parca', new Blob([vbuf.subarray(o, o + CH)], { type: 'application/octet-stream' }), 'parca.bin');
        const r = await yapi('parca', { method: 'POST', body: f, signal: AbortSignal.timeout(300000) });
        const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
        if (!j.ok && /alınamadı \(-\)|HTTP 413/.test(String(j.error)) && CH > 262144) { red = true; break; }
        if (!j.ok) throw new Error('Parça ' + n + ': ' + j.error);
      }
      if (!red) break;
      CH = Math.max(262144, Math.floor(CH / 2)); log('Parça sunucuya sığmadı, küçültülüyor:', Math.round(CH / 1024), 'KB');
    }
    log('Video parça parça gönderildi:', Math.ceil(vbuf.length / CH), 'parça ×', Math.round(CH / 1024), 'KB');
  };
  for (let deneme = 1; ; deneme++) {
    try {
      if (yol === 'tarayici') {
        const j = await tarayiciYukle(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=yukle`, { ext: 'mp4', audio: '1', sig },
          [{ ad: 'video', file: out, mime: 'video/mp4', isim: 'deniz.mp4' }, { ad: 'kapak', file: kapak, mime: 'image/jpeg', isim: 'kapak.jpg' }]);
        if (j.ok) { log('Video tarayıcı üzerinden yüklendi'); break; }
        log('Tarayıcıyla yükleme olmadı:', String(j.error).slice(0, 300));
        yol = 'uretim'; parcali = true; deneme--; continue;
      }
      let fd;
      if (parcali) {   // çok parçalı form sunucuda çözülemiyorsa: dosyalar ham gövde olarak, alanlar düz form olarak
        for (const [ne, buf] of [['video', vbuf], ['kapak', fs.readFileSync(kapak)]]) {
          const rh = await yapi('ham&ne=' + ne, { method: 'POST', body: buf, headers: { 'Content-Type': 'application/octet-stream' }, signal: AbortSignal.timeout(600000) });
          const jh = await rh.json().catch(() => ({ ok: false, error: 'HTTP ' + rh.status }));
          if (!jh.ok) throw new Error(ne + ' gönderilemedi: ' + jh.error);
        }
        log('Video ve kapak ham olarak gönderildi');
        fd = new URLSearchParams({ parcali: '1', ext: 'mp4', audio: '1', sig });
      } else {
        fd = new FormData();
        fd.append('video', new Blob([vbuf], { type: 'video/mp4' }), 'deniz.mp4');
        fd.append('kapak', new Blob([fs.readFileSync(kapak)], { type: 'image/jpeg' }), 'kapak.jpg');
        fd.append('ext', 'mp4'); fd.append('audio', '1'); fd.append('sig', sig);
      }
      const r = await yapi('yukle', { method: 'POST', body: fd, signal: AbortSignal.timeout(600000) });
      const j0 = r.clone ? await r.clone().json().catch(() => null) : null;
      if (!parcali && j0 && !j0.ok && /Video yüklenemedi/.test(String(j0.error || ''))) {
        log('Video ulaşmadı (' + yol + '):', String(j0.error).slice(0, 300));
        yol = 'tarayici'; log('Tarayıcı (Chromium) üzerinden yüklenecek');
        deneme--; continue;
      }
      const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
      if (!j.ok) throw new Error(j.error);
      break;
    } catch (e) {
      if (baglantiYok(e) || e instanceof Erisilemedi) throw new Erisilemedi('Sunucuya bağlantı kurulamıyor; yükleme ev bilgisayarına bırakıldı');
      if (deneme === 3) throw new Error('Yükleme başarısız: ' + e.message); log('Yükleme hatası, tekrar:', e.message); await sleep(30000);
    }
  }
  if (istek) { const f2 = new FormData(); f2.append('istek', istek); await fetch(`${ADMIN}/ig/kayit-api.php?islem=bitti`, { method: 'POST', headers: { 'X-Token': TOKEN.trim() }, body: f2 }).catch(() => {}); }
}

/** fal.ai Kling Avatar: tek ses parçası + sabit fotoğraf → konuşan video (Ege) */
async function falKlip(imgUrl, wav, ad, prompt) {
  const MODEL = 'fal-ai/kling-video/ai-avatar/v2/standard';
  const mp3 = path.join(OUT, ad + '.mp3');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', wav, '-ac', '1', '-ar', '44100', '-b:a', '128k', mp3]);
  const aud = await falDosya(mp3, 'audio/mpeg');
  const q = await falJson(`https://queue.fal.run/${MODEL}`, { method: 'POST', body: JSON.stringify({ image_url: imgUrl, audio_url: aud, prompt }) });
  log('Kling sırada:', ad, q.request_id);
  const t0 = Date.now();
  for (;;) {
    await sleep(10000);
    const st = await falJson(q.status_url || `https://queue.fal.run/${MODEL}/requests/${q.request_id}/status`);
    if (st.status === 'COMPLETED') break;
    if (st.status && !['IN_QUEUE', 'IN_PROGRESS'].includes(st.status)) throw new Error('fal: ' + JSON.stringify(st).slice(0, 300));
    if (Date.now() - t0 > 30 * 60000) throw new Error('Kling 30 dakikada bitmedi');
  }
  const res = await falJson(q.response_url || `https://queue.fal.run/${MODEL}/requests/${q.request_id}`);
  const u = res.video && res.video.url; if (!u) throw new Error('fal sonucu video içermiyor: ' + JSON.stringify(res).slice(0, 300));
  const out = path.join(OUT, ad + '.mp4');
  const r = await fetch(u); if (!r.ok) throw new Error('Kling videosu indirilemedi: HTTP ' + r.status);
  fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
  log('Kling hazır:', ad, ((Date.now() - t0) / 1000).toFixed(0), 'sn');
  return out;
}

/** Ege videosu: arka planda ekran kaydı (bulanık zemin üstünde büyük), kamerada olduğu aralıklarda Ege tam ekran;
 *  üstte "yapay zekâ gezgini" etiketi, altta altyazı. 1080x1920, 30 kare */
/** Arka plan slaytı: plaj fotoğrafları yavaşça yakınlaşıp yumuşak geçişle değişir (1080x1920, 30 fps, hafif karartılmış) → dosya ya da null */
async function slaytArka(urls, dur, out) {
  const resim = [];
  for (const [i, u] of urls.slice(0, 6).entries()) {
    const f = path.join(OUT, `slayt-${i}.img`);
    if (await indirDosya(u, f).catch(() => false)) resim.push(f);
  }
  if (!resim.length) return null;
  const X = 0.8, n = resim.length, her = Math.max(3, (dur + (n - 1) * X) / n), kare = Math.ceil(her * 30);
  const args = ['-y', '-v', 'error']; resim.forEach(f => args.push('-loop', '1', '-t', her.toFixed(2), '-i', f));
  const fc = resim.map((f, i) => `[${i}:v]scale=2160:3840:force_original_aspect_ratio=increase,crop=2160:3840,`
    + `zoompan=z='min(zoom+0.0007,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${kare}:s=1080x1920:fps=30,setsar=1,format=yuv420p,trim=0:${her.toFixed(2)},setpts=PTS-STARTPTS[s${i}]`);
  let son = 's0', t = her - X;
  for (let i = 1; i < n; i++) { fc.push(`[${son}][s${i}]xfade=transition=fade:duration=${X}:offset=${t.toFixed(2)}[x${i}]`); son = 'x' + i; t += her - X; }
  fc.push(`[${son}]eq=brightness=-0.10:saturation=1.05,trim=0:${dur.toFixed(2)},setpts=PTS-STARTPTS[v]`);
  execFileSync('ffmpeg', [...args, '-filter_complex', fc.join(';'), '-map', '[v]', '-t', dur.toFixed(2), '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', out]);
  log('Arka plan slaytı:', n, 'fotoğraf');
  return out;
}

function egeBirlestir(ekran, klipler, ses, dur, parts, out, slayt = null) {
  const W = 1080, H = 1920, D = dur.toFixed(2);
  const F7 = dzAsset('Manrope-700.ttf'), F5 = dzAsset('Manrope-500.ttf');
  const yaz = (ad, t) => { const f = path.join(OUT, 'ege-' + ad + '.txt'); fs.writeFileSync(f, t); return f; };
  const args = ['-y', '-v', 'error', '-i', ekran, '-i', ses];
  klipler.forEach(k => args.push('-i', k.file));
  if (slayt) args.push('-i', slayt);   // varsa arka planda plaj fotoğrafları kayar (bulanık ekran kaydı yerine)
  const si = 2 + klipler.length;
  const fc = [`[0:v]fps=30,tpad=stop_mode=clone:stop_duration=${D},trim=0:${D},setpts=PTS-STARTPTS,split[e1][e2]`,
    slayt ? `[${si}:v]fps=30,tpad=stop_mode=clone:stop_duration=${D},trim=0:${D},setpts=PTS-STARTPTS[bg];[e1]nullsink`
      : `[e1]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=28:3,eq=brightness=-0.12[bg]`,
    `[e2]scale=-2:${Math.round(H * 0.86)}:flags=lanczos[fg]`, `[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p[b0]`];
  let son = 'b0';
  klipler.forEach((k, i) => {
    fc.push(`[${i + 2}:v]fps=30,scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},setpts=PTS-STARTPTS+${k.a.toFixed(3)}/TB[k${i}]`,
      `[${son}][k${i}]overlay=0:0:eof_action=pass:enable='between(t,${k.a.toFixed(3)},${k.b.toFixed(3)})'[c${i}]`);
    son = 'c' + i;
  });
  const sw = [];
  // yapay zekâ etiketi (her zaman)
  sw.push(`drawbox=x=36:y=72:w=560:h=64:color=black@0.45:t=fill`, `drawbox=x=36:y=72:w=10:h=64:color=0xFF9F1C:t=fill`,
    `drawtext=fontfile=${F7}:textfile=${yaz('etiket', "Ege · hadidenize'nin yapay zekâ gezgini")}:expansion=none:fontsize=30:fontcolor=white:x=62:y=89`);
  // altyazı: cümle başına en çok 2 satır, ortalı
  parts.forEach((p, i) => {
    const kel = String(p.text).split(/\s+/); const sat = ['']; for (const w of kel) { const l = sat[sat.length - 1]; if ((l + ' ' + w).trim().length > 24 && l) sat.push(w); else sat[sat.length - 1] = (l + ' ' + w).trim(); }
    const en = `between(t,${p.t.toFixed(2)},${(p.t + p.dur / (p.tempo || 1)).toFixed(2)})`;
    sat.slice(0, 3).forEach((l, j) => sw.push(`drawtext=fontfile=${F7}:textfile=${yaz(`a${i}-${j}`, l)}:expansion=none:fontsize=58:fontcolor=white:borderw=4:bordercolor=black@0.85:box=1:boxcolor=black@0.35:boxborderw=12:x=(w-text_w)/2:y=${Math.round(H * 0.70) + j * 76}:enable='${en}'`));
  });
  fc.push(`[${son}]${sw.join(',')}[v]`);
  execFileSync('ffmpeg', [...args, '-filter_complex', fc.join(';'), '-map', '[v]', '-map', '1:a', '-t', D, '-r', '30',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', out], { stdio: 'inherit' });
  return out;
}

/** "Ege gezi notu": kayıt → Ege'nin cümleleri (panel) → erkek ses → açılış/kapanışta Kling → birleştir → yükle */
async function egeUret(sc) {
  const api = (islem, init) => getir(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=${islem}`, init);
  try {
    if (!ADMIN || !TOKEN) throw new Error('HD_ADMIN/HD_TOKEN yok');
    if (!(process.env.FAL_KEY || '').trim()) throw new Error('FAL_KEY yok: Ege videosu Kling ile üretilir');
    DZR.ses = /^[A-Z][a-z]{2,15}$/.test(String(sc.ses || '')) ? sc.ses : '';
    await api('durum', { method: 'POST', body: new URLSearchParams({ state: 'uretiliyor' }) }).catch(() => {});
    log('Ege gezi notu:', sc.title, '·', sc.path);
    const rec = await record(sc);
    const ekran = encode(rec, 'ekran.mp4');
    fs.rmSync(path.join(OUT, 'kare'), { recursive: true, force: true });
    const segs = [];
    rec.marks.forEach((m, i) => {
      const next = i < rec.marks.length - 1 ? rec.marks[i + 1].t : rec.dur;
      const cur = { t: m.t, ekranda: m.ekranda, sure: next - m.t }, last = segs[segs.length - 1];
      if (last && last.sure < 2.6) { last.ekranda += ' / ' + cur.ekranda; last.sure += cur.sure; } else segs.push(cur);
    });
    const M = await (async () => { for (let i = 1; ; i++) {
      try { return await panelApi('ege_metin', { id: sc.id, t: sc.t, segments: segs.map(x => ({ ekranda: x.ekranda, sure: x.sure })) }); }
      catch (e) { if (i >= 3) throw e; log('Ege metni üretilemedi, tekrar:', e.message); await sleep(30000 * i); } } })();
    M.lines.forEach(l => { if (segs[l.i]) segs[l.i].text = l.text; });
    const parts = await voices(segs.map(x => ({ t: x.t, text: x.text || '' })));
    if (parts.length < 2) throw new Error('Ege metni seslendirilemedi');
    const ses = denizSes(parts, rec.dur, path.join(OUT, 'ses.wav'));
    const ref = path.join(OUT, 'ege.jpg');
    if (!await indirDosya(`${ADMIN}/${sc.ref}`, ref)) throw new Error('Ege fotoğrafı indirilemedi');
    // kamera aralıkları: açılış (ilk iki cümle, en çok ~9 sn) ve kapanış (son cümle) — yalnızca bunlar Kling (ücretli)
    const sir = [...parts].sort((a, b) => a.t - b.t), uc = p => p.t + p.dur / (p.tempo || 1);
    let acB = uc(sir[0]); if (sir[1] && uc(sir[1]) <= 9.5) acB = uc(sir[1]);
    const pen = [{ a: 0, b: Math.min(rec.dur, acB + 0.3) }, { a: Math.max(0, sir[sir.length - 1].t - 0.25), b: rec.dur }];
    if (pen[1].a <= pen[0].b) pen.splice(1, 1);
    const img = await falDosya(ref, 'image/jpeg');
    const prompt = 'A friendly young man talks naturally to his own phone camera in a handheld selfie video by the sea, natural head movement, blinking and small hand gestures, slight handheld camera motion, warm natural daylight.';
    const klipler = [];
    for (let i = 0; i < pen.length; i++) {
      const w = path.join(OUT, `ege-k${i}.wav`);
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', ses, '-ss', pen[i].a.toFixed(2), '-to', pen[i].b.toFixed(2), w]);
      try { klipler.push({ ...pen[i], file: await falKlip(img, w, `ege-k${i}`, prompt) }); }
      catch (e) { log('Kling başarısız, bu kısım ekran kaydıyla kalacak:', e.message); }
    }
    if (!klipler.length) throw new Error('Kling hiç video üretmedi (fal.ai bakiyesi ya da hata)');
    log('Kamera süresi (ücretli):', klipler.reduce((t, k) => t + k.b - k.a, 0).toFixed(1), 'sn');
    const slayt = Array.isArray(sc.arkalar) && sc.arkalar.length ? await slaytArka(sc.arkalar, rec.dur, path.join(OUT, 'slayt.mp4')).catch(e => { log('Slayt olmadı:', e.message); return null; }) : null;
    const out = egeBirlestir(ekran, klipler, ses, rec.dur, parts, path.join(OUT, 'ege.mp4'), slayt);
    const kapak = path.join(OUT, 'kapak.jpg');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '0.8', '-i', out, '-frames:v', '1', '-q:v', '3', kapak]);
    fs.writeFileSync(path.join(OUT, 'ege-metin.txt'), parts.map(p => `${p.t.toFixed(1)} sn: ${p.text}`).join('\n') + '\n\n--- Açıklama ---\n' + (M.caption || ''));
    log('Video:', out, (fs.statSync(out).size / 1048576).toFixed(1), 'MB');
    await videoYukle(sc, out, kapak, ISTEK);
    log('Ege gezi notu tamam: içerik #' + sc.id);
  } catch (e) {
    if (ADMIN && !(e instanceof EveBirak) && !agHatasi(e)) await fetch(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=durum`, { method: 'POST', body: new URLSearchParams({ state: 'hata', error: String(e.message || e).slice(0, 280) }) }).catch(() => {});
    throw e;
  }
}

/** Klibin konuşulan kısmı: baştaki ve sondaki sessizlik (silencedetect) → {a, b} saniye */
function konusmaAraligi(file) {
  const sure = Number(String(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])).trim()) || 0;
  let log2 = '';
  try { execFileSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'silencedetect=n=-35dB:d=0.25', '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] }); }
  catch (e) { log2 = String(e.stderr || ''); }
  if (!log2) log2 = String(execFileSync('bash', ['-c', `ffmpeg -hide_banner -i "${file}" -af silencedetect=n=-35dB:d=0.25 -f null - 2>&1 || true`]));
  const bas = [...log2.matchAll(/silence_start: ([\d.]+)/g)].map(m => Number(m[1])), son = [...log2.matchAll(/silence_end: ([\d.]+)/g)].map(m => Number(m[1]));
  let a = 0, b = sure;
  if (bas.length && bas[0] < 0.05 && son.length) a = son[0];
  if (bas.length && (son.length < bas.length || son[son.length - 1] >= sure - 0.05)) b = bas[bas.length - 1];
  a = Math.max(0, a - 0.08); b = Math.min(sure, b + 0.15);
  if (b - a < 0.8) { a = 0; b = sure; }
  return { a, b: Math.min(b, a + 8.5) };   // Veo klibi 8 sn; konuşma baştan sona dolu
}

/** Metindeki konuşmanın klipteki aralığı (faster-whisper kelime zamanları; ücretsiz, bir kez kurulur). Veo cümle bitince uydurma
 *  kelimeler ekleyebiliyor: metnin son kelimesinden sonrası kesilir. Olmazsa null (sessizlik kırpması kullanılır). */
let sonDuyulan = null;   // son sozAraligi çağrısında duyulan konuşma (tanıma olmadıysa null)
let sonKelimeler = [];   // son sozAraligi çağrısında duyulan kelimeler ve zamanları [[kelime(sade), başla, bit], ...]
function sozAraligi(file, metin) {
  sonDuyulan = null; sonKelimeler = [];
  const py = path.join(os.homedir(), '.cache', 'hd-whisper', 'bin', 'python');
  try {
    if (!fs.existsSync(py)) {
      log('Konuşma tanıma (faster-whisper) kuruluyor…');
      execFileSync('bash', ['-c', `python3 -m venv "${path.dirname(path.dirname(py))}" && "${py}" -m pip install -q faster-whisper`], { stdio: 'inherit', timeout: 15 * 60000 });
    }
    const j = JSON.parse(String(execFileSync(py, [new URL('./deniz/sozkes.py', import.meta.url).pathname, file, String(metin)],
      { timeout: 10 * 60000, env: { ...process.env, HF_HOME: path.join(os.homedir(), '.cache', 'hd-whisper', 'hf') } })).trim().split('\n').pop());
    log('  duyulan:', j.duyulan); sonDuyulan = String(j.duyulan || ''); sonKelimeler = Array.isArray(j.kelimeler) ? j.kelimeler : [];
    return j.eslesti ? { a: j.a, b: j.b } : null;
  } catch (e) { log('  konuşma tanıma olmadı:', String(e.message || e).slice(0, 200)); return null; }
}

/** Ekranda vurgu yazıları (viral formül): her vurgu (2-4 kelime) konuşmada söylendiği anda üst-ortada büyük yazı.
 *  kel: konuşma tanımanın kelimeleri [[sade, başla, bit]] (klibin kesilmiş hâline göre), t0: bölümün gövdedeki başlangıcı, dur: bölüm süresi.
 *  Kelimeler bulunamazsa vurgunun metindeki yerine göre orantılı zaman. Döner: [{a, b, yazi}] */
function vurguZamanlari(vurgular, metin, kel, t0, dur) {
  const sade = w => String(w).normalize('NFKC').replace(/İ/g, 'i').replace(/I/g, 'ı').toLocaleLowerCase('tr-TR').replace(/[^\p{L}\p{N}]/gu, '');
  const ayni = (a, b) => { if (!a || !b) return false; if (a === b) return true; const k = Math.min(a.length, b.length, 5); return k >= 3 && a.slice(0, k) === b.slice(0, k); };
  const mt = String(metin).split(/\s+/).map(sade).filter(Boolean);
  const out = []; let imlec = 0, mimlec = 0;
  for (const v of (vurgular || []).slice(0, 3)) {
    const vw = String(v).split(/\s+/).map(sade).filter(Boolean); if (!vw.length) continue;
    let a = null, b = null;
    for (let i = imlec; i < kel.length; i++) {   // duyulan kelimelerde ilk iki kelimeyle eşleşen yer
      if (!ayni(kel[i][0], vw[0]) || (vw[1] && kel[i + 1] && !ayni(kel[i + 1][0], vw[1]))) continue;
      a = kel[i][1]; const son = kel[Math.min(kel.length - 1, i + vw.length - 1)]; b = son[2]; imlec = i + vw.length; break;
    }
    if (a === null) {   // konuşma tanımada bulunamadı: metindeki sırasına göre
      let j = mt.findIndex((w, i) => i >= mimlec && ayni(w, vw[0])); if (j < 0) j = mimlec;
      a = dur * j / Math.max(1, mt.length); b = dur * Math.min(mt.length, j + vw.length) / Math.max(1, mt.length); mimlec = j + vw.length;
    } else { const j = mt.findIndex((w, i) => i >= mimlec && ayni(w, vw[0])); if (j >= 0) mimlec = j + vw.length; }
    out.push({ a: t0 + Math.max(0, a - 0.08), b: t0 + Math.min(dur, Math.max(b + 0.5, a + 1.3)), yazi: String(v).trim().toLocaleUpperCase('tr-TR') });
  }
  for (let i = 0; i < out.length - 1; i++) out[i].b = Math.min(out[i].b, out[i + 1].a - 0.05);   // üst üste binmesin
  return out.filter(x => x.b - x.a > 0.4);
}
/** vurgu yazısının drawtext süzgeci: üst-orta, büyük, okunaklı (beyaz, kalın siyah kenar, yarı saydam zemin) */
function vurguSuzgec(v, i, F, yaz, y = 400) {
  const n = v.yazi.length, fs = n <= 12 ? 96 : n <= 16 ? 84 : n <= 20 ? 74 : n <= 26 ? 62 : 52;
  return `drawtext=fontfile=${F}:textfile=${yaz('vurgu' + i, v.yazi)}:expansion=none:fontsize=${fs}:fontcolor=white:borderw=6:bordercolor=black@0.9:box=1:boxcolor=black@0.28:boxborderw=18:x=(w-text_w)/2:y=${y}:enable='between(t,${v.a.toFixed(2)},${v.b.toFixed(2)})'`;
}

/** "UGC canlandırma": Gemini klipleri (yardımcıdan) + sayfanın ekran kaydı → üstte klipler, altta telefon; logo, altyazı, kapanış kartı */
/** UGC v3 için sitenin telefon ekranında kare kare kaydı (390x693 görünüm, 1080x1920 çıktı, 30 fps): baş ve sonda 1,2 sn durur,
 *  arada yumuşak (cosinüs) kaydırır; footer'a inmez (footer'ın üst kenarı ekranın altına gelene kadar kaydırır). */
async function ugcSayfaKaydi(yol, sn, dosya) {
  const FPS = 30, n = Math.max(FPS * 3, Math.round(sn * FPS)), dur = Math.round(FPS * 1.2);
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--hide-scrollbars'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 693 }, deviceScaleFactor: 1080 / 390, isMobile: true, hasTouch: true, locale: 'tr-TR',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1 HDKayit' });
    await ctx.addInitScript(() => { try { localStorage.setItem('umami.disabled', '1'); localStorage.setItem('cookie_ok', '1'); } catch (e) {} });
    await ctx.route(/umami|googletagmanager|google-analytics|googlesyndication|doubleclick|clarity\.ms/, r => r.abort());
    const page = await ctx.newPage();
    await page.goto(SITE + yol, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
    await page.addStyleTag({ content: 'html{scroll-behavior:auto!important}' }).catch(() => {});
    await page.waitForTimeout(2000);
    const hedef = await page.evaluate(() => {
      const enAlt = document.documentElement.scrollHeight - innerHeight;
      const f = document.querySelector('footer, .site-footer, #footer, .footer');
      const fTop = f ? f.getBoundingClientRect().top + scrollY : Infinity;
      return Math.round(Math.max(0, Math.min(enAlt, fTop - innerHeight, 2400)));   // asıl içerikte kal
    });
    const kd = path.join(OUT, 'kare-' + path.basename(dosya, '.mp4')); fs.rmSync(kd, { recursive: true, force: true }); fs.mkdirSync(kd, { recursive: true });
    for (let i = 0; i < n; i++) {
      const u = Math.min(1, Math.max(0, (i - dur) / Math.max(1, n - 2 * dur)));
      await page.evaluate(y => scrollTo(0, y), Math.round(hedef * (0.5 - 0.5 * Math.cos(Math.PI * u))));
      await page.screenshot({ path: path.join(kd, String(i).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 88 });
    }
    await ctx.close();
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(FPS), '-i', path.join(kd, '%04d.jpg'), '-vf', 'scale=1080:-2,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=0x06344D,setsar=1',
      '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '30', dosya]);
    fs.rmSync(kd, { recursive: true, force: true });
    log('Sayfa kaydı:', yol, (n / FPS).toFixed(1), 'sn, kaydırma', hedef, 'px');
  } finally { await browser.close().catch(() => {}); }
}

/**
 * Kart/slayt Reels şablonu (viral formül 2.2, UGC olmayan Reels): sc.kart = {kanca, kanca_vurgu, ezber_yanlis, ezber_gercek, ezber_sayi,
 * adim1_baslik, adim1_satirlar[], adim2_baslik, adim2_satirlar[], davet, kaydet, kapak_baslik, kapak_bant, kapak_alt}, sc.renk, sc.foto, sc.sayfa_yazi, sc.site.
 * Sahneler: 1 kanca (kelimeler 0,2-0,35 sn arayla, anahtar kelime sarı bantta) · 2 ezberi boz (yanlış inanış tırnakta, 1 sn sonra üstü çizilir,
 * gerçek rakam sarı bantta en iri) · 3-4 adımlar (krem etiket, satırlar sırayla, sayılar sarı bant) · 5 davet · 6 kapak kartı (1,4 sn; kapak görseli).
 * Seslendirme (panel tts) sahne metnini okur, kelime belirmeleri sesin süresine eşlenir; ses alınamazsa fon müziği (son 1,5 sn kısılır).
 * Yazılar 1080x1440'lık orta alanda (profil ızgarası 3:4). sc.kaynak_video varsa: eski video aynen, başına 2,8 sn kanca kartı, sonuna kapak kartı.
 */
async function kartUret(sc) {
  const api = (islem, init) => getir(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=${islem}`, init);
  const ff = a => execFileSync('ffmpeg', ['-y', '-v', 'error', ...a], { stdio: ['ignore', 'inherit', 'inherit'] });
  const sure = f => Number(String(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f])).trim()) || 0;
  const V = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '30'];
  const k = sc.kart || {}, R = Object.assign({ koyu: '#063D3B', turkuaz1: '#087A76', turkuaz2: '#12A39D', bant: '#FFCE30', krem: '#F5EBD7' }, sc.renk || {});
  const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const sayiRe = /(\d[\d.,]*(?:\s*(?:km|°C|°|%))?)/g;
  const bantla = t => esc(t).replace(sayiRe, '<b class="bn">$1</b>');   // sayılar sarı bant
  try {
    if (!ADMIN) throw new Error('HD_ADMIN yok');
    if (!TEST) await api('durum', { method: 'POST', body: new URLSearchParams({ state: 'uretiliyor' }) }).catch(() => {});
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    log('Kart şablonu:', sc.title, '· kanca', sc.kanca);
    fs.writeFileSync(path.join(OUT, 'kart-metin.txt'), JSON.stringify({ kanca: sc.kanca, ...k }, null, 1));   // kontrol için (müşteri verisi yok)
    const eski = sc.kaynak_video ? path.join(OUT, 'eski.mp4') : null;
    if (eski && !await indirDosya(String(sc.kaynak_video), eski)) throw new Error('Eski video indirilemedi');
    // 1) sahneler ve seslendirme metinleri
    const sahneler = eski
      ? [{ tur: 'kanca', ses: k.kanca, min: 2.8, max: 2.8 }, { tur: 'kapak', ses: '', min: 1.4, max: 1.4 }]
      : [{ tur: 'kanca', ses: k.kanca, min: 1.5, max: 2.8 },
         { tur: 'ezber', ses: `"${k.ezber_yanlis}" deniyor. Oysa ${k.ezber_gercek}`, min: 3, max: 4 },
         { tur: 'adim', i: 1, ses: `Birinci adım: ${k.adim1_baslik}. ${(k.adim1_satirlar || []).join('. ')}`, min: 3, max: 3.5 },
         { tur: 'adim', i: 2, ses: `İkinci adım: ${k.adim2_baslik}. ${(k.adim2_satirlar || []).join('. ')}`, min: 3, max: 3.5 },
         { tur: 'davet', ses: `${k.davet} ${k.kaydet} Ayrıntılar açıklamada.`, min: 3, max: 3.5 },
         { tur: 'kapak', ses: '', min: 1.4, max: 1.4 }];
    let sesVar = sc.ses !== false && !!TOKEN;
    const sesler = [];
    if (sesVar) {
      try {
        const segs = sahneler.map((s, i) => ({ t: 0, text: String(s.ses || '').replace(/\s+/g, ' ').trim(), i })).filter(s => s.text);
        const parts = await voices(segs);
        for (const p of parts) { const s = segs.find(x => x.text === p.text); sesler[s.i] = p; }
        if (!parts.length) sesVar = false;
      } catch (e) { log('Seslendirme alınamadı, fon müziği:', String(e.message || e).slice(0, 160)); sesVar = false; }
    }
    // süreler: sesin süresi + pay (sahne aralığının dışına taşmasın diye en az/en çok; ses uzunsa ses kazanır)
    let t = 0;
    sahneler.forEach((s, i) => {
      const sd = sesler[i] ? sesler[i].dur + 0.45 : 0;
      s.a = t; s.d = Math.max(s.min, Math.min(Math.max(sd, s.min), Math.max(s.max, sd))); s.sesD = sesler[i] ? sesler[i].dur : 0; t += s.d;
    });
    const gD = eski ? sure(eski) : 0;
    if (eski) { sahneler[1].a = sahneler[0].d + gD; }
    const D = eski ? sahneler[0].d + gD + sahneler[1].d : t;
    log(`Kart sahneleri: ${sahneler.map(s => s.tur + (s.i || '') + ' ' + s.d.toFixed(1)).join(' · ')} → ${D.toFixed(1)} sn${sesVar ? ' (seslendirmeli)' : ' (fon müziği)'}`);
    // 2) sayfa: tüm sahneler; goster(t) kelime/satır belirmelerini zamana göre açar
    const FD = new URL('./deniz/fontlar/', import.meta.url).pathname;
    const zemin = (i, s) => s.tur === 'kanca' || s.tur === 'kapak' ? R.koyu : (i % 2 ? `linear-gradient(160deg, ${R.turkuaz1}, ${R.turkuaz2})` : R.koyu);
    const foto = sc.foto ? path.join(OUT, 'foto.jpg') : null;
    if (foto && !await indirDosya(String(sc.foto), foto)) { log('Fotoğraf indirilemedi, renkli zemin'); }
    const fotoVar = foto && fs.existsSync(foto);
    const ilkKare = eski ? path.join(OUT, 'ilk.jpg') : null;
    if (eski) ff(['-ss', '0.1', '-i', eski, '-frames:v', '1', '-q:v', '3', ilkKare]);
    const kelimeler = (metin, a, sd, d) => {   // kelimeler 0,2-0,35 sn arayla (ses varsa sesin süresine yayılır)
      const w = String(metin).split(/\s+/).filter(Boolean); const top = w.reduce((x, y) => x + y.length + 1, 0) || 1;
      let ac = 0; return w.map((x, j) => { const an = sd ? a + 0.1 + sd * ac / top : a + 0.12 + Math.min(0.35, Math.max(0.2, (d - 0.6) / Math.max(1, w.length))) * j; ac += x.length + 1; return an; });
    };
    let html = '';
    sahneler.forEach((s, i) => {
      const a = s.a, son = s.a + s.d, sd = s.sesD;
      const arka = s.tur === 'kanca' && ilkKare ? `<div class="bg" style="background-image:url(file://${ilkKare});filter:blur(18px) brightness(.55)"></div>`
        : (s.tur === 'adim' && fotoVar ? `<div class="bg" style="background-image:url(file://${foto});filter:blur(14px) brightness(.5)"></div><div class="tint"></div>` : '');
      let ic = '';
      if (s.tur === 'kanca') {
        const w = String(k.kanca).split(/\s+/).filter(Boolean), zt = kelimeler(k.kanca, a, sd, s.d);
        const vurgu = String(k.kanca_vurgu || '').toLocaleLowerCase('tr-TR').split(/\s+/).filter(Boolean);
        ic = `<div class="kn">${w.map((x, j) => `<span class="w${vurgu.some(v => x.toLocaleLowerCase('tr-TR').replace(/[^\p{L}\p{N}]/gu, '') === v.replace(/[^\p{L}\p{N}]/gu, '')) ? ' bn' : ''}" data-a="${zt[j].toFixed(2)}">${esc(x)}</span>`).join(' ')}</div>
          <div class="site">${esc(sc.site || '')}</div>`;
      } else if (s.tur === 'ezber') {
        const a2 = a + Math.min(1.0, s.d * 0.3), a3 = a + Math.min(1.5, s.d * 0.42);
        ic = `<div class="ez w" data-a="${(a + 0.1).toFixed(2)}"><span class="cz" data-c="${a2.toFixed(2)}">“${esc(k.ezber_yanlis)}”</span></div>
          <div class="gr w" data-a="${a3.toFixed(2)}">${esc(String(k.ezber_gercek).replace(String(k.ezber_sayi), '\u0000')).replace('\u0000', `<b class="bn buyuk">${esc(k.ezber_sayi)}</b>`)}</div>`;
      } else if (s.tur === 'adim') {
        const sat = [k['adim' + s.i + '_baslik'], ...(k['adim' + s.i + '_satirlar'] || [])];
        const zt = sat.map((_, j) => a + 0.35 + (s.d - 0.9) * j / Math.max(1, sat.length));
        ic = `<div class="et">${s.i}. ADIM</div>` + sat.map((x, j) => `<div class="${j ? 'sat' : 'ab'} w" data-a="${zt[j].toFixed(2)}">${bantla(x)}</div>`).join('');
      } else if (s.tur === 'davet') {
        const zt = [0, 1, 2, 3].map(j => a + 0.15 + (s.d - 0.7) * j / 4);
        ic = `<div class="dv w" data-a="${zt[0].toFixed(2)}">${bantla(k.davet)}</div>
          <div class="adr w" data-a="${zt[1].toFixed(2)}"><b class="bn">${esc(sc.sayfa_yazi || sc.site || '')}</b></div>
          <div class="ky w" data-a="${zt[2].toFixed(2)}">${esc(k.kaydet)}</div><div class="ac w" data-a="${zt[3].toFixed(2)}">Ayrıntılar açıklamada ↓</div>`;
      } else {
        ic = `<div class="kb">${esc(k.kapak_baslik)}</div><div class="kbt"><b class="bn buyuk">${esc(k.kapak_bant)}</b></div><div class="kal">${esc(k.kapak_alt)}</div><div class="site">${esc(sc.site || '')}</div>`;
      }
      html += `<section data-a="${a.toFixed(2)}" data-b="${son.toFixed(2)}" style="background:${zemin(i, s)}">${arka}<div class="alan">${ic}</div></section>`;
    });
    const css = `@font-face{font-family:M;font-weight:800;src:url(file://${FD}manrope-latin-800-normal.woff2)}@font-face{font-family:M;font-weight:800;src:url(file://${FD}manrope-latin-ext-800-normal.woff2);unicode-range:U+0100-024F,U+1E00-1EFF}
*{margin:0;box-sizing:border-box}html,body{width:1080px;height:1920px;overflow:hidden;background:#000}body{font-family:M,sans-serif;font-weight:800;color:#fff}
section{position:absolute;inset:0;display:none;overflow:hidden}section.on{display:block}
.bg{position:absolute;inset:-40px;background-size:cover;background-position:center}.tint{position:absolute;inset:0;background:${R.koyu};opacity:.55}
.alan{position:absolute;left:70px;right:70px;top:240px;height:1440px;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;gap:26px}
.w{opacity:0;transform:translateY(14px);transition:none}.w.on{opacity:1;transform:none}
.bn{background:${R.bant};color:#102322;padding:0 .22em;border-radius:.12em;box-decoration-break:clone;-webkit-box-decoration-break:clone}
.kn{font-size:92px;line-height:1.14;letter-spacing:-1.5px;text-shadow:0 4px 18px rgba(0,0,0,.45)}.kn .w{display:inline-block}
.site{position:absolute;bottom:0;left:0;font-size:34px;opacity:.8;letter-spacing:.5px}
.ez{font-size:70px;line-height:1.18;opacity:.95}.cz{background-image:linear-gradient(#E53935,#E53935);background-repeat:no-repeat;background-position:0 58%;background-size:0% 11px;box-decoration-break:clone;-webkit-box-decoration-break:clone}
.gr{font-size:66px;line-height:1.2}.buyuk{font-size:1.6em;line-height:1.1;display:inline-block;margin:.08em 0}
.et{background:${R.krem};color:${R.koyu};font-size:34px;letter-spacing:2px;padding:10px 22px;border-radius:10px}
.ab{font-size:82px;line-height:1.08;letter-spacing:-1px}.sat{font-size:56px;line-height:1.2;opacity:.95}
.dv{font-size:66px;line-height:1.15}.adr{font-size:50px}.ky{font-size:54px;line-height:1.2}.ac{font-size:42px;opacity:.9}
.kb{font-size:120px;line-height:1.02;letter-spacing:-2px}.kbt{font-size:96px}.kal{font-size:44px;opacity:.9}`;
    const sayfaF = path.join(OUT, 'kart.html');
    fs.writeFileSync(sayfaF, `<html><head><meta charset="utf-8"><style>${css}</style></head><body>${html}
<script>function goster(t){document.querySelectorAll('section').forEach(s=>{const on=t>=+s.dataset.a&&t<+s.dataset.b;s.classList.toggle('on',on);});
document.querySelectorAll('section.on [data-a].w, section.on .kn .w').forEach(e=>{const a=+e.dataset.a;const u=Math.max(0,Math.min(1,(t-a)/0.16));e.style.opacity=u;e.style.transform='translateY('+((1-u)*14)+'px)';});
document.querySelectorAll('section.on .cz').forEach(e=>{const c=+e.dataset.c;const u=Math.max(0,Math.min(1,(t-c)/0.3));e.style.backgroundSize=(u*100)+'% 11px';});}</script></body></html>`);
    // 3) kare kare çizim (30 fps); eski video varsa yalnızca kanca ve kapak kartları
    const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--allow-file-access-from-files'] });
    const KD = path.join(OUT, 'kareler'); fs.mkdirSync(KD, { recursive: true });
    const parcalar = [];
    try {
      const page = await (await browser.newContext({ viewport: { width: 1080, height: 1920 } })).newPage();
      await page.goto('file://' + sayfaF);
      await page.evaluate(async () => { await Promise.all([...document.fonts].map(f => f.load().catch(() => {}))); await document.fonts.ready;
        await Promise.all([...document.querySelectorAll('.bg')].map(e => new Promise(r => { const i = new Image(); i.onload = i.onerror = r; i.src = (e.style.backgroundImage.match(/url\("?(.*?)"?\)/) || [])[1] || ''; }))); });
      const tr = await page.evaluate(() => document.fonts.check('800 60px M', 'çğıİöşüÇĞÖŞÜ'));
      if (!tr) log('Kart: başlık yazı karakteri yüklenemedi');
      const ciz = async (a, b, ad) => {
        const d = path.join(KD, ad); fs.mkdirSync(d, { recursive: true }); const n = Math.max(1, Math.round((b - a) * 30));
        for (let f = 0; f < n; f++) { await page.evaluate(x => goster(x), a + f / 30 + 0.0001); await page.screenshot({ path: path.join(d, String(f).padStart(5, '0') + '.jpg'), type: 'jpeg', quality: 90 }); }
        const o = path.join(OUT, ad + '.mp4'); ff(['-framerate', '30', '-i', path.join(d, '%05d.jpg'), '-an', ...V, o]); parcalar.push(o);
      };
      if (eski) { await ciz(sahneler[0].a, sahneler[0].a + sahneler[0].d, 'p0'); }
      else await ciz(0, D, 'p0');
      // kapak görseli: son kartın son hâli (yazılar orta 3:4 alanda)
      const kp = sahneler[sahneler.length - 1];
      await page.evaluate(x => goster(x), kp.a + kp.d - 0.05);
      await page.screenshot({ path: path.join(OUT, 'kapak.png'), type: 'png' });
      if (eski) { await ciz(kp.a, kp.a + kp.d, 'p2'); }
    } finally { await browser.close().catch(() => {}); }
    ff(['-i', path.join(OUT, 'kapak.png'), '-q:v', '2', path.join(OUT, 'kapak.jpg')]);
    // 4) görüntü: tek parça ya da kanca + eski video + kapak
    let gor = parcalar[0];
    if (eski) {
      const e2 = path.join(OUT, 'eski-n.mp4');
      ff(['-i', eski, '-vf', 'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,fps=30,format=yuv420p,setsar=1', '-an', ...V, e2]);
      const l = path.join(OUT, 'liste.txt'); fs.writeFileSync(l, [parcalar[0], e2, parcalar[1]].map(f => `file '${f}'`).join('\n'));
      gor = path.join(OUT, 'gor.mp4'); ff(['-f', 'concat', '-safe', '0', '-i', l, '-c', 'copy', gor]);
    }
    // 5) ses: seslendirme parçaları sahne başlarına (+ hafif fon müziği); ses yoksa fon müziği; eski videonun sesi aynen; son 1,5 sn kısılır
    const muzik = pickMusic();
    const inp = ['-i', gor], fc = [], mix = [];
    let n = 1;
    sahneler.forEach((s, i) => { if (!sesler[i]) return; inp.push('-i', sesler[i].file); fc.push(`[${n}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${Math.round((s.a + 0.1) * 1000)}:all=1[v${n}]`); mix.push(`[v${n}]`); n++; });
    if (eski) { inp.push('-i', eski); fc.push(`[${n}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${Math.round(sahneler[0].d * 1000)}:all=1[e${n}]`); mix.push(`[e${n}]`); n++; }
    if (muzik && !eski) { inp.push('-stream_loop', '-1', '-i', muzik); fc.push(`[${n}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${D.toFixed(2)},volume=${sesVar ? 0.12 : 0.5}[m${n}]`); mix.push(`[m${n}]`); n++; }
    if (!mix.length) { inp.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'); mix.push(`[${n}:a]`); n++; }
    fc.push(`${mix.join('')}amix=inputs=${mix.length}:normalize=0:dropout_transition=0,apad,atrim=0:${D.toFixed(2)},afade=t=out:st=${Math.max(0, D - 1.5).toFixed(2)}:d=1.5${sesVar ? ',loudnorm=I=-14:TP=-1.5:LRA=11' : ''}[a]`);
    const out = path.join(OUT, 'kart.mp4');
    ff([...inp, '-filter_complex', fc.join(';'), '-map', '0:v', '-map', '[a]', '-t', D.toFixed(2), ...V, '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2', '-profile:v', 'high', '-movflags', '+faststart', out]);
    log('Kart videosu:', out, sure(out).toFixed(1), 'sn,', (fs.statSync(out).size / 1048576).toFixed(1), 'MB · kapak görseli 1080x1920 (kapak.png)');
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'kart=1\n');   // video + kapak iş çıktısı olarak da saklanır (kontrol için)
    if (TEST) { log('Test: yükleme atlandı'); return; }
    await videoYukle({ ...sc, kapak_sonda: false }, out, path.join(OUT, 'kapak.jpg'), ISTEK);
    log('Kart şablonu tamam: içerik #' + sc.id);
  } catch (e) {
    if (ADMIN && !TEST && !(e instanceof EveBirak) && !agHatasi(e)) await fetch(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=durum`, { method: 'POST', body: new URLSearchParams({ state: 'hata', error: String(e.message || e).slice(0, 280) }) }).catch(() => {});
    throw e;
  }
}

/**
 * Viral formül sürüm 2 kurgusu (3 site aynı sözleşme: sc.kurgu = {surum:2, acilis, ezber, adimlar[2], super_kanca, kapak, duygu[], hesap, alan, renk, zemin, cagri}).
 * Gövde (klip 1 + orta + klip 3) üstüne:
 *  - konuşmayla eş zamanlı 2-4 kelimelik altyazı: her parçada bir vurgu kelimesi iri ve marka renginde, sayılar en iri; düz metin kalın (Manrope 800),
 *    duygu kelimeleri italik (Playfair Display 800 italik)
 *  - görüntü 4-6 sn'de bir değişir: anlatıcı → tam ekran başlık kartı (koyu dokulu zemin) → ekran kaydı → (orta klibin) anlatıcısı …
 *  - "1. adım" / "2. adım": bölüm başında tam ekran kart, bölüm boyunca üstte küçük etiket
 *  - ezber cümlesi ekranda kırmızı çizgiyle üstü çizilir; klip 3'te ilk 5 sn'nin küçük kopyası (polaroid) 1 sn görünür
 *  - köşede sürekli marka hesabı; son 3 sn marka kartı + "açıklamayı oku ↓" (kapak-sonda ayrıca videoYukle'de eklenir)
 * g: { govde, D, K (klipler: file, dur, text, soz, vurgu, kel), T1 (klip 1 sonu), od (orta süresi), sesSure, logo, kutu, etiket }. Döner: çıktı dosyası
 */
async function ugcKurgu2(sc, g) {
  const ff = a => execFileSync('ffmpeg', ['-y', '-v', 'error', ...a], { stdio: ['ignore', 'inherit', 'inherit'] });
  const V = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '30'], A = ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'];
  const k = sc.kurgu || {}, RENK = k.renk || '#F38209', ZEMIN = k.zemin || '#06344D';
  const { K, T1, od, sesSure, D } = g, T2 = T1 + od;
  const sade = w => String(w).normalize('NFKC').replace(/İ/g, 'i').replace(/I/g, 'ı').toLocaleLowerCase('tr-TR').replace(/[^\p{L}\p{N}]/gu, '');
  const ayni = (a, b) => { if (!a || !b) return false; if (a === b) return true; const n = Math.min(a.length, b.length, 5); return n >= 3 && a.slice(0, n) === b.slice(0, n); };
  const SAYI = /^(\d[\d.,]*|sıfır|bir|iki|üç|dört|beş|altı|yedi|sekiz|dokuz|on|yirmi|otuz|kırk|elli|altmış|yetmiş|seksen|doksan|yüz|bin)$/;
  const sayiMi = (ws, j) => SAYI.test(sade(ws[j])) && !(sade(ws[j]) === 'bir' && !(SAYI.test(sade(ws[j + 1] || '')) || SAYI.test(sade(ws[j - 1] || ''))));   // tek başına "bir" artikeldir
  const duygu = new Set((k.duygu || []).map(sade).filter(Boolean));
  // 1) kelime zamanları (konuşma tanıma; bulunamazsa orantılı) → 2-4 kelimelik parçalar
  const bolumler = [[0, K[0].dur, K[0]], [T1, T1 + Math.min(sesSure, od), K[1]], [T2, T2 + K[2].dur, K[2]]];
  const parcalar = [], kancaP = [];
  const kancaN = k.kanca_metni ? String(k.kanca_metni).split(/\s+/).filter(Boolean).length : 0;   // 2.1: kanca kelime kelime beliren kalın beyaz yazı
  bolumler.forEach(([t0, t1, kl], bi) => {
    const kel = kl.kel || [], sozW = String(kl.soz || kl.text).split(/\s+/).map(sade).filter(Boolean);
    const gos = String(kl.text).split(/\s+/).filter(Boolean);   // ekranda görünen (hadidenize.com)
    // görünen kelimenin konuşmadaki sırası (alan adı 4 sözcük okunur)
    const zaman = []; let ki = 0, si = 0;
    gos.forEach((w, i) => {
      const sw = sade(w), alan = /^hadidenize/.test(sw);
      let a = null, b = null;
      if (!alan) for (let j = ki; j < Math.min(kel.length, ki + 6); j++) if (ayni(kel[j][0], sw)) { a = kel[j][1]; b = kel[j][2]; ki = j + 1; break; }
      if (a === null) { const p0 = si / Math.max(1, sozW.length), p1 = (si + (alan ? 4 : 1)) / Math.max(1, sozW.length); a = (t1 - t0) * p0; b = (t1 - t0) * p1; }
      si += alan ? 4 : 1;
      zaman.push([t0 + a, t0 + b]);
    });
    const vur = new Set((kl.vurgu || []).flatMap(v => String(v).split(/\s+/)).map(sade).filter(Boolean));
    // birimler: art arda sayı kelimeleri tek birim (ör. "on bin iki yüz on dört" bölünmez)
    const bir = [];
    for (let i = 0; i < gos.length; i++) {
      if (sayiMi(gos, i)) { let j = i; while (j + 1 < gos.length && sayiMi(gos, j + 1) && !/[.,!?:;…]$/.test(gos[j])) j++; bir.push({ i0: i, i1: j, sayi: true }); i = j; }
      else bir.push({ i0: i, i1: i, sayi: false });
    }
    let bas = 0;
    if (bi === 0 && kancaN > 0 && kancaN < gos.length) {
      for (let j = 0; j < kancaN; j++) kancaP.push({ a: zaman[j][0], b: j < kancaN - 1 ? zaman[j + 1][0] : zaman[j][1] + 0.35, ws: gos.slice(0, j + 1), tum: gos.slice(0, kancaN) });
      while (bas < bir.length && bir[bas].i0 < kancaN) bas++;
    }
    while (bas < bir.length) {   // 2-4 kelime (sayı grubu tek birim); noktalamada kes; tek kelime artmasın
      let son = bas; const kel = () => bir[son].i1 - bir[bas].i0 + 1;
      while (son < bir.length - 1 && kel() < 3 && !/[.,!?:;…]$/.test(gos[bir[son].i1]) && !(bir[son + 1].sayi && kel() >= 2)) son++;
      if (son === bir.length - 2 && !bir[son + 1].sayi && kel() < 4 && !/[.!?…]$/.test(gos[bir[son].i1])) son++;
      const i0 = bir[bas].i0, i1 = bir[son].i1, ws = gos.slice(i0, i1 + 1);
      // vurgu: sayı grubu (en iri) > vurgu kelimesi > en uzun kelime
      let va = -1, vb = -1, sayi = false;
      const sb = bir.slice(bas, son + 1).find(u => u.sayi);
      if (sb) { va = sb.i0 - i0; vb = sb.i1 - i0; sayi = true; }
      else {
        va = ws.findIndex(w => vur.has(sade(w)));
        if (va < 0) { let en = -1; ws.forEach((w, i) => { if (sade(w).length > 3 && sade(w).length > en) { en = sade(w).length; va = i; } }); }
        vb = va;
      }
      parcalar.push({ a: zaman[i0][0], b: zaman[i1][1], bolum: bi, ws, va, vb, sayi });
      bas = son + 1;
    }
  });
  for (let i = 0; i < parcalar.length - 1; i++) parcalar[i].b = Math.max(parcalar[i].a + 0.35, Math.min(parcalar[i + 1].a, parcalar[i].b + 0.6));
  const son = parcalar[parcalar.length - 1]; if (son) son.b = Math.min(D, son.b + 0.6);
  // 2) zaman çizelgesi: kartlar, anlatıcı aralıkları, polaroid
  const yarim = od / 2, KART = 0.8, kartlar = [], anlatici = [];
  for (let i = 0; i < 2; i++) {
    const s0 = T1 + i * yarim, s1 = s0 + yarim;
    kartlar.push({ a: s0, b: s0 + KART, tur: 'adim', i });
    const kayitSon = Math.min(s1, s0 + KART + 4.5);   // ekran kaydı en çok 4,5 sn; kalan orta klibin anlatıcısı (ses onunla eş zamanlı)
    const na = kayitSon, nb = Math.min(s1, T1 + sesSure - 0.15);
    if (nb - na >= 1.2) anlatici.push([na, nb]);
  }
  const kancaKart = { a: Math.min(T2 + 4.2, D - 1.6), b: Math.min(T2 + 5.1, D - 0.7), tur: 'kapak' };
  if (kancaKart.b - kancaKart.a > 0.5) kartlar.push(kancaKart);
  const polA = T2 + 1.2;
  // ezber cümlesinin klip 1'deki zamanı (üstü çizilecek)
  let ez = null;
  if (k.acilis === 'ezber' && k.ezber) {
    const ew = String(k.ezber).split(/\s+/).map(sade).filter(Boolean), gp = parcalar.filter(p => p.bolum === 0);
    const gw = gp.flatMap(p => p.ws.map((w, j) => ({ w: sade(w), p, j })));
    for (let i = 0; i + ew.length <= gw.length && !ez; i++) if (ew.every((w, j) => ayni(gw[i + j].w, w))) {
      const pa = gw[i].p, pb = gw[i + ew.length - 1].p; ez = { a: pa.a, b: pb.b + 0.7 };
    }
    if (!ez) ez = { a: 0.1, b: Math.min(K[0].dur * 0.55, 3.4) };
  }
  const kartIcinde = t => kartlar.some(c => t >= c.a && t < c.b);
  // 3) yazılar: tarayıcıda çizilip saydam PNG (iki yazı karakteri, renk, üstü çizili)
  const FD = new URL('./deniz/fontlar/', import.meta.url).pathname;
  const css = `@font-face{font-family:M;font-weight:800;src:url(file://${FD}manrope-latin-800-normal.woff2)}@font-face{font-family:M;font-weight:800;src:url(file://${FD}manrope-latin-ext-800-normal.woff2);unicode-range:U+0100-024F,U+1E00-1EFF}
@font-face{font-family:P;font-style:italic;font-weight:800;src:url(file://${FD}playfair-display-latin-800-italic.woff2)}@font-face{font-family:P;font-style:italic;font-weight:800;src:url(file://${FD}playfair-display-latin-ext-800-italic.woff2);unicode-range:U+0100-024F,U+1E00-1EFF}
*{margin:0;box-sizing:border-box}body{background:transparent;font-family:M,sans-serif;font-weight:800;color:#fff}
#s{display:inline-block}
.alt{max-width:980px;text-align:center;line-height:1.08;padding:14px 26px;border-radius:22px;background:rgba(0,0,0,.42);font-size:62px;letter-spacing:-.5px;text-shadow:0 3px 10px rgba(0,0,0,.55)}
.alt.koyu{background:rgba(6,20,32,.86)}
.kn{max-width:1000px;text-align:center;font-size:80px;line-height:1.08;letter-spacing:-.5px;color:#fff;text-shadow:0 4px 14px rgba(0,0,0,.75),0 0 3px #000}.kn i{font-style:normal;visibility:hidden}.alt .v{color:${RENK};font-size:1.35em}.alt .n{color:${RENK};font-size:1.8em;line-height:.9}.alt .d{font-family:P,serif;font-style:italic;font-weight:800}
.et{font-size:34px;padding:10px 22px;border-radius:999px;background:${RENK};color:#fff;letter-spacing:.5px}
.hs{font-size:30px;padding:8px 16px;border-radius:12px;background:rgba(0,0,0,.45)}
.ez{max-width:980px;text-align:center;font-size:66px;line-height:1.1;padding:20px 30px;border-radius:24px;background:rgba(0,0,0,.55);position:relative}
.ez.c span{text-decoration:line-through;text-decoration-color:#E53935;text-decoration-thickness:11px;text-decoration-skip-ink:none}
.kart{width:1080px;height:1920px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 90px;
  background:radial-gradient(ellipse at 30% 20%,rgba(255,255,255,.10),transparent 60%),repeating-linear-gradient(135deg,rgba(255,255,255,.035) 0 6px,transparent 6px 14px),${ZEMIN}}
.kart .k1{font-size:64px;color:${RENK};margin-bottom:26px}.kart .k2{font-size:118px;line-height:1.02;letter-spacing:-1px}
.kart .k3{font-size:150px;line-height:1;letter-spacing:-2px}
.son .k2{font-size:84px}.son .k4{margin-top:34px;font-size:48px;opacity:.9}.son .k5{margin-top:80px;font-size:66px;color:${RENK}}`;
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--allow-file-access-from-files'] });
  const pngler = [];   // {f, a, b, x, y}
  try {
    const page = await (await browser.newContext({ viewport: { width: 1080, height: 1920 } })).newPage();
    const sayfa = path.join(OUT, 'kurgu2.html');
    fs.writeFileSync(sayfa, `<html><head><meta charset="utf-8"><style>${css}</style></head><body><div id="s"></div></body></html>`);
    await page.goto('file://' + sayfa);
    await page.evaluate(() => Promise.all([...document.fonts].map(f => f.load())).catch(() => {}));
    const yuklu = await page.evaluate(async () => { await document.fonts.ready; return [document.fonts.check('800 40px M'), document.fonts.check('italic 800 40px P')]; });
    if (!yuklu[0] || !yuklu[1]) log('Kurgu 2: yazı karakteri yüklenemedi (M=' + yuklu[0] + ', P=' + yuklu[1] + ')');
    let n = 0;
    const ciz = async (html, tam) => {
      const f = path.join(OUT, `k2-${n++}.png`);
      await page.evaluate(h => { document.getElementById('s').innerHTML = h; }, html);
      await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))); });
      if (tam) await page.screenshot({ path: f, omitBackground: false });
      else { const el = await page.$('#s > *'); await el.screenshot({ path: f, omitBackground: true }); }
      const [w, h] = String(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f])).trim().split(',').map(Number);
      return { f, w, h };
    };
    // altyazı parçaları (kart ve ezber sırasında gösterilmez)
    for (const p of parcalar) {
      if (kartIcinde((p.a + p.b) / 2) || (ez && p.bolum === 0 && p.b > ez.a && p.a < ez.b)) continue;
      const html = `<div class="alt${p.bolum === 1 ? ' koyu' : ''}">${p.ws.map((w, i) => { const c = [i >= p.va && i <= p.vb ? (p.sayi ? 'n' : 'v') : '', duygu.has(sade(w)) ? 'd' : ''].filter(Boolean).join(' ');
        return c ? `<span class="${c}">${esc(w)}</span>` : esc(w); }).join(' ')}</div>`;
      const r = await ciz(html);
      pngler.push({ ...r, a: p.a, b: p.b, x: Math.round((1080 - r.w) / 2), y: Math.round((p.bolum === 1 ? 1500 : 1420) - r.h / 2) });
    }
    // kanca: kelime kelime belirir (yerleşim baştan sabit: görünmeyen kelimeler yer tutar)
    for (const q of kancaP) {
      const html = `<div class="kn">${q.tum.map((w, i) => i < q.ws.length ? esc(w) : `<i>${esc(w)}</i>`).join(' ')}</div>`;
      const r = await ciz(html);
      pngler.push({ ...r, a: q.a, b: q.b, x: Math.round((1080 - r.w) / 2), y: Math.round(1380 - r.h / 2) });
    }
    // ezber: önce düz, cümlenin ortasından sonra kırmızı çizgiyle üstü çizili
    if (ez) {
      const ort = ez.a + (ez.b - ez.a) * 0.55;
      const r1 = await ciz(`<div class="ez"><span>${esc(k.ezber)}</span></div>`), r2 = await ciz(`<div class="ez c"><span>${esc(k.ezber)}</span></div>`);
      pngler.push({ ...r1, a: ez.a, b: ort, x: Math.round((1080 - r1.w) / 2), y: 700 }, { ...r2, a: ort, b: ez.b, x: Math.round((1080 - r2.w) / 2), y: 700 });
    }
    // tam ekran kartlar
    for (const c of kartlar) {
      const html = c.tur === 'adim'
        ? `<div class="kart"><div class="k1">${c.i + 1}. adım</div><div class="k2">${esc((k.adimlar || [])[c.i] || '')}</div></div>`
        : `<div class="kart"><div class="k3">${esc(k.kapak || k.super_kanca || '')}</div></div>`;
      pngler.push({ ...(await ciz(html, true)), a: c.a, b: c.b, x: 0, y: 0 });
    }
    // üstte küçük bölüm etiketi (kart dışında)
    for (let i = 0; i < 2; i++) { const r = await ciz(`<div class="et">${i + 1}. adım</div>`); pngler.push({ ...r, a: T1 + i * yarim + KART, b: T1 + (i + 1) * yarim, x: Math.round((1080 - r.w) / 2), y: 150 }); }
    // köşede sürekli marka hesabı
    const hs = await ciz(`<div class="hs">${esc(k.hesap || '@hadidenize')}</div>`);
    pngler.push({ ...hs, a: 0, b: D + 0.1, x: 1080 - hs.w - 30, y: 34 + g.kutuH + 14 });
    // son 3 sn marka kartı
    const sonKart = await ciz(`<div class="kart son"><img src="file://${g.kutu}" style="width:300px;border-radius:18px;margin-bottom:70px"><div class="k2">${esc(k.alan || sc.alan || '')}</div>`
      + `<div class="k4">${esc(k.hesap || '')}</div><div class="k5">${esc(k.cagri || 'açıklamayı oku ↓')}</div></div>`, true);
    g.sonKart = sonKart.f;
  } finally { await browser.close().catch(() => {}); }
  // 4) ffmpeg: anlatıcı (orta klibin görüntüsü), PNG'ler, polaroid, logo, yapay zekâ etiketi; sonra marka kartı (3 sn)
  const inp = ['-i', g.govde, '-i', K[1].file, '-i', g.kutu, '-i', g.etiket, '-loop', '1', '-t', '3', '-framerate', '30', '-i', g.sonKart];
  pngler.forEach(p => inp.push('-i', p.f));
  const en = a => a.map(([x, y]) => `between(t,${x.toFixed(2)},${y.toFixed(2)})`).join('+') || '0';
  const fc = [`[0:v]split=2[b0][pp]`,
    `[pp]trim=0:5,setpts=PTS-STARTPTS+${polA.toFixed(2)}/TB,scale=360:-2,pad=iw+28:ih+110:14:14:white,format=rgba,rotate=-0.07:c=none:ow=rotw(-0.07):oh=roth(-0.07)[pol]`,
    `[1:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,setpts=PTS-STARTPTS+${T1.toFixed(2)}/TB[nar]`,
    `[b0][nar]overlay=0:0:enable='${en(anlatici)}':eof_action=pass[c0]`];
  let cur = 'c0';
  pngler.forEach((p, i) => { const o = `p${i}`; fc.push(`[${cur}][${i + 5}:v]overlay=${p.x}:${p.y}:enable='between(t,${p.a.toFixed(2)},${p.b.toFixed(2)})'[${o}]`); cur = o; });
  fc.push(`[${cur}][pol]overlay=W-w-60:560:enable='between(t,${polA.toFixed(2)},${(polA + 1).toFixed(2)})':eof_action=pass[q0]`,
    `[2:v]format=rgba,colorchannelmixer=aa=0.94[lg]`, `[3:v]format=rgba[et]`, `[q0][lg]overlay=W-w-28:34[q1]`, `[q1][et]overlay=24:40,format=yuv420p,setsar=1[a]`,
    `[4:v]scale=1080:1920,format=yuv420p,setsar=1,fps=30[c]`, `anullsrc=r=48000:cl=stereo,atrim=0:3[cs]`,
    `[0:a]atrim=0:${D.toFixed(2)},asetpts=PTS-STARTPTS,afade=t=out:st=${Math.max(0, D - 0.4).toFixed(2)}:d=0.4[as]`, `[a][as][c][cs]concat=n=2:v=1:a=1[v][au]`);
  const out = path.join(OUT, 'ugc.mp4');
  ff([...inp, '-filter_complex', fc.join(';'), '-map', '[v]', '-map', '[au]', ...V, ...A, '-profile:v', 'high', '-movflags', '+faststart', out]);
  log(`Kurgu 2: ${kancaP.length ? 'kanca ' + kancaP.length + ' kelime, ' : ''}${parcalar.length} altyazı parçası, ${kartlar.length} tam ekran kart, ${anlatici.length} anlatıcı ara görüntüsü${ez ? ', ezber üstü çizili' : ''}, polaroid ${polA.toFixed(1)} sn`);
  return out;
}

/** "UGC canlandırma" v3: açılış (Veo) → ortada 2 sayfanın gerçek ekran kaydı + 2. klibin yalnızca sesi → kapanış (Veo) → logo kartı */
async function ugcUret3(sc) {
  const api = (islem, init) => getir(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=${islem}`, init);
  const ff = a => execFileSync('ffmpeg', ['-y', '-v', 'error', ...a], { stdio: ['ignore', 'inherit', 'inherit'] });
  const sure = f => Number(String(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f])).trim()) || 0;
  const V = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '30'], A = ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'];
  try {
    if (!ADMIN || !TOKEN) throw new Error('HD_ADMIN/HD_TOKEN yok');
    await api('durum', { method: 'POST', body: new URLSearchParams({ state: 'uretiliyor' }) }).catch(() => {});
    log('UGC canlandırma (3 klip + ekran kaydı):', sc.title);
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    const F7 = dzAsset('Manrope-700.ttf'), yaz = (ad, t) => { const f = path.join(OUT, 'y-' + ad + '.txt'); fs.writeFileSync(f, t); return f; };
    // 1) klipler: indir, metnin dışındaki konuşmayı (Veo'nun uydurduğu kelimeler) ve sessiz baş/sonu kes, 1080x1920
    const K = [];
    for (let i = 0; i < 3; i++) {
      const k = sc.klipler[i], ham = path.join(OUT, `ham${i}.mp4`), g = path.join(OUT, `klip${i}.mp4`);
      if (!await indirDosya(`${ADMIN}/${k.url}`, ham)) throw new Error(`Klip ${i + 1} indirilemedi`);
      const r = konusmaAraligi(ham), sz = sozAraligi(ham, k.soz || k.cumle);
      if (sz) { r.a = Math.max(0, sz.a - 0.12); r.b = Math.min(sure(ham), sz.b + 0.25); }
      ff(['-ss', r.a.toFixed(3), '-to', r.b.toFixed(3), '-i', ham, '-vf', 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,setsar=1',
        '-af', 'aresample=48000,aformat=channel_layouts=stereo,loudnorm=I=-14:TP=-1.5', ...V, ...A, g]);
      const kel = sonKelimeler.map(([w, s, e]) => [w, s - r.a, e - r.a]).filter(x => x[2] > 0);   // kesilmiş klibe göre
      K.push({ file: g, dur: sure(g), text: k.cumle, soz: k.soz || k.cumle, vurgu: Array.isArray(k.vurgu) ? k.vurgu : [], kel });
      log(`Klip ${i + 1}: ${r.a.toFixed(2)}–${r.b.toFixed(2)} sn → ${K[i].dur.toFixed(2)} sn · ${k.cumle}`);
    }
    // 2) orta: 2. klibin yalnızca sesi, iki sayfanın ekran kaydı sırayla (toplam 15-20 sn; kayıt sesten uzun olabilir)
    const ses = path.join(OUT, 'orta-ses.wav'); ff(['-i', K[1].file, '-vn', '-ar', '48000', '-ac', '2', ses]);
    const sesSure = sure(ses), ortaSure = Math.min(20, Math.max(15, sesSure + 1.5));
    const sayfalar = sc.sayfalar.slice(0, 2), parcaSn = ortaSure / sayfalar.length, orta = [];
    for (let i = 0; i < sayfalar.length; i++) {
      const e = path.join(OUT, `ekran${i}.mp4`), o = path.join(OUT, `orta${i}.mp4`);
      await ugcSayfaKaydi(sayfalar[i].yol, parcaSn, e);
      const vf = sc.kurgu && sc.kurgu.surum === 2 ? 'null'   // kurgu 2: sayfa başlığı yerine adım etiketi/kartı
        : `drawtext=fontfile=${F7}:textfile=${yaz('baslik' + i, sayfalar[i].yazi)}:expansion=none:fontsize=58:fontcolor=white:box=1:boxcolor=0x06344D@0.92:boxborderw=24:x=(w-text_w)/2:y=230`;
      ff(['-i', e, '-vf', vf, '-an', ...V, o]); orta.push(o);
    }
    const ortaV = path.join(OUT, 'orta-v.mp4'), ortaL = path.join(OUT, 'orta.txt');
    fs.writeFileSync(ortaL, orta.map(f => `file '${f}'`).join('\n'));
    ff(['-f', 'concat', '-safe', '0', '-i', ortaL, '-c', 'copy', ortaV]);
    const od = sure(ortaV), ortaF = path.join(OUT, 'orta.mp4');
    ff(['-i', ortaV, '-i', ses, '-filter_complex', `[1:a]apad,atrim=0:${od.toFixed(2)}[a]`, '-map', '0:v', '-map', '[a]', ...V, ...A, ortaF]);
    log('Orta bölüm:', od.toFixed(1), 'sn (ses', sesSure.toFixed(1), 'sn)');
    // 3) gövde: açılış + orta + kapanış; altyazı (bölüm bölüm), köşede logo, yapay zekâ etiketi
    const lst = path.join(OUT, 'govde.txt'), govde = path.join(OUT, 'govde.mp4');
    fs.writeFileSync(lst, [K[0].file, ortaF, K[2].file].map(f => `file '${f}'`).join('\n'));
    ff(['-f', 'concat', '-safe', '0', '-i', lst, ...V, ...A, govde]);
    const bol = [[0, K[0].dur, K[0].text], [K[0].dur, K[0].dur + Math.min(sesSure, od), K[1].text], [K[0].dur + od, K[0].dur + od + K[2].dur, K[2].text]];
    const alt = [];
    bol.forEach(([t0, t1, metin], i) => {
      const kel = String(metin).split(/\s+/); const sat = [''];
      for (const w of kel) { const l = sat[sat.length - 1]; if ((l + ' ' + w).trim().length > 28 && l) sat.push(w); else sat[sat.length - 1] = (l + ' ' + w).trim(); }
      // ikişer satırlık parçalar, bölümün süresine harf sayısıyla paylaştırılır (uzun konuşma kesilmesin)
      const gr = []; for (let j = 0; j < sat.length; j += 2) gr.push(sat.slice(j, j + 2));
      const top = gr.reduce((x, g) => x + g.join(' ').length, 0) || 1;
      let t = t0;
      gr.forEach((g, gi) => {
        const t2 = gi === gr.length - 1 ? t1 : t + (t1 - t0) * g.join(' ').length / top;
        g.forEach((l, j) => alt.push(`drawtext=fontfile=${F7}:textfile=${yaz(`alt${i}-${gi}-${j}`, l)}:expansion=none:fontsize=52:fontcolor=white:borderw=4:bordercolor=black@0.85:box=1:boxcolor=black@0.35:boxborderw=10:x=(w-text_w)/2:y=${1430 + j * 70}:enable='between(t,${t.toFixed(2)},${t2.toFixed(2)})'`));
        t = t2;
      });
    });
    // viral formül: konuşmanın anahtar kelimeleri üst-ortada büyük yazı (konuşma tanımanın kelime zamanlarıyla eş zamanlı; orta bölümde sayfa başlığının altında)
    const bas = [0, K[0].dur, K[0].dur + od];
    const vz = [0, 1, 2].flatMap(i => vurguZamanlari(K[i].vurgu, K[i].soz, K[i].kel, bas[i], i === 1 ? Math.min(sesSure, od) : K[i].dur).map(v => ({ ...v, y: i === 1 ? 420 : 330 })));
    vz.forEach((v, i) => alt.push(vurguSuzgec(v, i, F7, yaz, v.y)));
    if (vz.length) log('Ekran vurguları:', vz.map(v => `${v.a.toFixed(1)}-${v.b.toFixed(1)} ${v.yazi}`).join(' | '));
    const logo = path.join(OUT, 'logo.png');
    if (!await indirDosya(`${ADMIN}/${sc.logo || 'ig/assets/hadidenize-logo.png'}`, logo)) throw new Error('Logo indirilemedi');
    const [lw, lh] = String(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', logo])).trim().split(',').map(Number);
    const kh = Math.round(190 * lh / lw / 2) * 2, kutu = path.join(OUT, 'logo-kutu.png');
    ff(['-f', 'lavfi', '-i', `color=c=white:s=218x${kh + 18}`, '-i', logo, '-filter_complex', `[1:v]scale=190:${kh}[l];[0:v][l]overlay=14:9`, '-frames:v', '1', kutu]);
    const etiket = dzAsset('etiket-ugc.png'), D = sure(govde), KART = 3;
    let out = path.join(OUT, 'ugc.mp4');
    if (sc.kurgu && sc.kurgu.surum === 2) out = await ugcKurgu2(sc, { govde, D, K, T1: K[0].dur, od, sesSure, kutu, kutuH: kh + 18, etiket });   // viral formül sürüm 2 kurgusu
    else {
    const fc = [`[2:v]format=rgba,colorchannelmixer=aa=0.94[lg]`, `[3:v]format=rgba[et]`,
      `[0:v][lg]overlay=W-w-28:34[g1]`, `[g1][et]overlay=24:40,${alt.join(',')},format=yuv420p,setsar=1[a]`,
      `color=c=white:s=1080x1920:r=30:d=${KART}[kz]`, `[1:v]scale=520:-1[lg2]`,
      `[kz][lg2]overlay=(W-w)/2:(H-h)/2-140,drawtext=fontfile=${F7}:textfile=${yaz('alan', sc.alan || 'hadidenize.com')}:expansion=none:fontsize=72:fontcolor=0x06344D:x=(w-text_w)/2:y=h/2+40,`
        + `drawtext=fontfile=${F7}:textfile=${yaz('link', 'link profilde')}:expansion=none:fontsize=42:fontcolor=0xF38209:x=(w-text_w)/2:y=h/2+140,format=yuv420p,setsar=1[c]`,
      `anullsrc=r=48000:cl=stereo,atrim=0:${KART}[cs]`, `[0:a]atrim=0:${D.toFixed(2)},asetpts=PTS-STARTPTS[as]`, `[a][as][c][cs]concat=n=2:v=1:a=1[v][au]`];
    ff(['-i', govde, '-i', logo, '-i', kutu, '-i', etiket, '-filter_complex', fc.join(';'), '-map', '[v]', '-map', '[au]', ...V, ...A, '-profile:v', 'high', '-movflags', '+faststart', out]);
    }
    const kapak = path.join(OUT, 'kapak.jpg');
    ff(['-ss', '0.6', '-i', out, '-frames:v', '1', '-q:v', '3', kapak]);
    log('Video:', out, sure(out).toFixed(1), 'sn,', (fs.statSync(out).size / 1048576).toFixed(1), 'MB');
    if (TEST) { log('UGC_TEST: yükleme atlandı'); return; }
    await videoYukle(sc, out, kapak, ISTEK);
    log('UGC canlandırma tamam: içerik #' + sc.id);
  } catch (e) {
    if (ADMIN && !TEST && !(e instanceof EveBirak) && !agHatasi(e)) await fetch(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=durum`, { method: 'POST', body: new URLSearchParams({ state: 'hata', error: String(e.message || e).slice(0, 280) }) }).catch(() => {});
    throw e;
  }
}

async function ugcUret(sc) {
  if (Array.isArray(sc.sayfalar) && sc.sayfalar.length && (sc.klipler || []).length === 3) return ugcUret3(sc);   // v3 yapısı
  const api = (islem, init) => getir(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=${islem}`, init);
  try {
    if (!ADMIN || !TOKEN) throw new Error('HD_ADMIN/HD_TOKEN yok');
    await api('durum', { method: 'POST', body: new URLSearchParams({ state: 'uretiliyor' }) }).catch(() => {});
    log('UGC canlandırma:', sc.title, '·', (sc.klipler || []).length, 'klip');
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    const tmp = path.join(os.tmpdir(), 'hd-ugc'); fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
    // klipleri indir, sessiz baş/sonu kes, 1080x1920 30 kare + 48 kHz stereo yap
    const par = [];
    for (let i = 0; i < sc.klipler.length; i++) {
      const k = sc.klipler[i], f = path.join(tmp, `k${i}.mp4`);
      if (!await indirDosya(`${ADMIN}/${k.url}`, f)) throw new Error(`Klip ${i + 1} indirilemedi`);
      const r = konusmaAraligi(f), g = path.join(tmp, `p${i}.mp4`);
      const sz = sozAraligi(f, k.soz || k.cumle);   // metnin dışındaki uydurma kelimeler kesilir
      if (sz) { r.a = Math.max(r.a, sz.a - 0.12); r.b = Math.min(r.b, sz.b + 0.25); if (r.b - r.a < 1) { r.a = sz.a - 0.12; r.b = sz.b + 0.25; } }
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', r.a.toFixed(3), '-to', r.b.toFixed(3), '-i', f, '-vf', 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,setsar=1',
        '-af', 'aresample=48000,aformat=channel_layouts=stereo', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'aac', '-b:a', '192k', g]);
      const d = Number(String(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', g])).trim());
      par.push({ file: g, dur: d, text: k.cumle });
      log(`Klip ${i + 1}: ${r.a.toFixed(2)}–${r.b.toFixed(2)} sn → ${d.toFixed(2)} sn · ${k.cumle}`);
    }
    const lst = path.join(tmp, 'liste.txt'); fs.writeFileSync(lst, par.map(p => `file '${p.file}'`).join('\n'));
    const yuz = path.join(tmp, 'klipler.mp4');   // OUT kayıt başında silinir: ara dosyalar tmp'de
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', lst, '-c', 'copy', yuz]);
    let dur = par.reduce((t, p) => t + p.dur, 0);
    if (dur > 32) {   // 4 klip × ~8 sn dolu konuşma; çok uzarsa en fazla 1,08 kat hızlandır (ses perdesi korunur)
      const hz = Math.min(1.08, dur / 32), h2 = path.join(tmp, 'klipler-hizli.mp4');
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', yuz, '-filter_complex', `[0:v]setpts=PTS/${hz.toFixed(4)},fps=30[v];[0:a]atempo=${hz.toFixed(4)}[a]`, '-map', '[v]', '-map', '[a]',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'aac', '-b:a', '192k', h2]);
      fs.renameSync(h2, yuz); par.forEach(p => { p.dur /= hz; }); dur /= hz;
      log('Klipler', hz.toFixed(2), 'kat hızlandırıldı');
    }
    const ses = path.join(tmp, 'ses.wav');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', yuz, '-vn', '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11', '-ar', '48000', '-ac', '2', ses]);
    log('Klipler toplam', dur.toFixed(1), 'sn');
    // sayfanın ekran kaydı (klipler kadar)
    const rec = await record({ ...sc, sure: Math.ceil(dur) + 1 });
    const ekran = encode(rec, 'ekran.mp4');
    fs.rmSync(path.join(OUT, 'kare'), { recursive: true, force: true });
    if (sc.marka) dzMarka(sc);   // otokiyas: kendi renkleri ve yapay zekâ etiketi senaryodan
    else { dzMarka({}); DZR.etiket = fs.existsSync(dzAsset('etiket-ugc.png')) ? 'etiket-ugc.png' : 'etiket.png'; }
    const ana = denizBirlestir(ekran, yuz, ses, dur, path.join(OUT, 'ugc-ana.mp4'), null);
    // logo (köşe), altyazı (klip klip), kapanış kartı (logo + alan adı)
    const logo = path.join(OUT, 'logo.png');
    const logoUrl = /^https?:\/\//.test(String(sc.logo || '')) ? String(sc.logo) : `${ADMIN}/${sc.logo || 'ig/assets/hadidenize-logo.png'}`;
    if (!await indirDosya(logoUrl, logo)) throw new Error('Logo indirilemedi');
    const [lw, lh] = String(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', logo])).trim().split(',').map(Number);
    const kh = Math.round(190 * lh / lw / 2) * 2, kutu = path.join(OUT, 'logo-kutu.png');   // köşe logosu beyaz zemin üzerinde (logo yazısı koyu)
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=white:s=218x${kh + 18}`, '-i', logo, '-filter_complex', `[1:v]scale=190:${kh}[l];[0:v][l]overlay=14:9`, '-frames:v', '1', kutu]);
    const F7 = dzAsset('Manrope-700.ttf'), F5 = dzAsset('Manrope-500.ttf');
    const yaz = (ad, t) => { const f = path.join(OUT, 'ugc-' + ad + '.txt'); fs.writeFileSync(f, t); return f; };
    const KART = Math.min(5, Math.max(2.5, 20 - dur)), alt = [];   // kısa kalırsa kapanış kartı uzar (toplam ≥ 20 sn)
    let t = 0;
    par.forEach((p, i) => {
      const kel = String(p.text).split(/\s+/); const sat = ['']; for (const w of kel) { const l = sat[sat.length - 1]; if ((l + ' ' + w).trim().length > 26 && l) sat.push(w); else sat[sat.length - 1] = (l + ' ' + w).trim(); }
      const en = `between(t,${t.toFixed(2)},${(t + p.dur).toFixed(2)})`, y0 = DZ.YUZ_H - 210;
      sat.slice(0, 2).forEach((l, j) => alt.push(`drawtext=fontfile=${F7}:textfile=${yaz(`a${i}-${j}`, l)}:expansion=none:fontsize=54:fontcolor=white:borderw=4:bordercolor=black@0.85:box=1:boxcolor=black@0.35:boxborderw=10:x=(w-text_w)/2:y=${y0 + j * 70}:enable='${en}'`));
      t += p.dur;
    });
    const out = path.join(OUT, 'ugc.mp4'), D = dur.toFixed(2);
    const fc = [
      `[2:v]format=rgba,colorchannelmixer=aa=0.94[lg]`, `[0:v][lg]overlay=W-w-28:34,${alt.join(',')},format=yuv420p,setsar=1[a]`,
      `color=c=white:s=1080x1920:r=30:d=${KART}[kz]`, `[1:v]scale=520:-1[lg2]`,
      `[kz][lg2]overlay=(W-w)/2:(H-h)/2-140,drawtext=fontfile=${F7}:textfile=${yaz('alan', sc.alan || 'hadidenize.com')}:expansion=none:fontsize=72:fontcolor=${/^0x[0-9A-Fa-f]{6}$/.test(String((sc.renk || {}).alan || '')) ? sc.renk.alan : '0x06344D'}:x=(w-text_w)/2:y=h/2+40,`
        + `drawtext=fontfile=${F5}:textfile=${yaz('link', 'link profilde')}:expansion=none:fontsize=42:fontcolor=${/^0x[0-9A-Fa-f]{6}$/.test(String((sc.renk || {}).link || '')) ? sc.renk.link : '0xF38209'}:x=(w-text_w)/2:y=h/2+140,format=yuv420p,setsar=1[c]`,
      `anullsrc=r=48000:cl=stereo,atrim=0:${KART}[cs]`, `[0:a]atrim=0:${D},asetpts=PTS-STARTPTS[as]`,
      `[a][as][c][cs]concat=n=2:v=1:a=1[v][au]`];
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', ana, '-i', logo, '-i', kutu, '-filter_complex', fc.join(';'), '-map', '[v]', '-map', '[au]', '-r', '30',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', out], { stdio: 'inherit' });
    dur += KART;
    const kapak = path.join(OUT, 'kapak.jpg');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '0.6', '-i', out, '-frames:v', '1', '-q:v', '3', kapak]);
    log('Video:', out, dur.toFixed(1), 'sn,', (fs.statSync(out).size / 1048576).toFixed(1), 'MB');
    if (TEST) { log('UGC_TEST: yükleme atlandı'); return; }
    await videoYukle(sc, out, kapak, ISTEK);
    log('UGC canlandırma tamam: içerik #' + sc.id);
  } catch (e) {
    if (ADMIN && !TEST && !(e instanceof EveBirak) && !agHatasi(e)) await fetch(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=durum`, { method: 'POST', body: new URLSearchParams({ state: 'hata', error: String(e.message || e).slice(0, 280) }) }).catch(() => {});
    throw e;
  }
}

/** otokiyas "UGC 3 klip": açılış (Veo) + ortada sitenin 2 sayfasının gerçek ekran kaydı (sesi 2. Veo klibinden) + kapanış (Veo) + logo kartı.
 *  Senaryo: klipler [3 × {url, soz, cumle}], sayfalar [{yol, yazi}, {yol, yazi}], orta [1. sayfanın cümlesi, 2. sayfanın cümlesi], marka, renk, logo, alan. */
async function ugc3Kayit(yol, sn, dosya, kd) {
  // kare kare: her karede kaydırma konumu + jpeg ekran görüntüsü → 30 fps, 1080x1920, keskin
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--hide-scrollbars'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 693 }, deviceScaleFactor: 1080 / 390, isMobile: true, hasTouch: true, locale: 'tr-TR', timezoneId: 'Europe/Istanbul',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1 ' + P.ua });
    await ctx.addInitScript(() => { try { localStorage.setItem('umami.disabled', '1'); localStorage.setItem('cookie_ok', '1'); } catch (e) {} });
    await ctx.route(/umami|googletagmanager|google-analytics|googlesyndication|doubleclick|clarity\.ms/, r => r.abort());
    const page = await ctx.newPage();
    for (let d = 1; ; d++) {
      try { await page.goto(BASE_URL + yol, { waitUntil: 'load', timeout: 60000 }); break; }
      catch (e) { if (!agHatasi(e) || d === 3) throw new Erisilemedi('Site açılamadı: ' + e.message.split('\n')[0]); await sleep(60000 * d); }
    }
    await page.addStyleTag({ content: 'html{scroll-behavior:auto!important}' }).catch(() => {});
    await page.evaluate(async hide => {
      document.querySelectorAll('img[loading="lazy"]').forEach(i => { i.loading = 'eager'; });
      document.querySelectorAll(hide).forEach(n => { if (n !== document.body && n !== document.documentElement) n.style.display = 'none'; });
      try { await document.fonts.ready; } catch (e) {}
    }, P.hide || '');
    // geç yüklenen bölümler (ilan kartları vb.) gelsin: sayfayı bir kez aşağı-yukarı gez
    await page.evaluate(async () => { const h = document.documentElement.scrollHeight; for (let y = 0; y < h; y += 500) { scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); } scrollTo(0, 0); });
    await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
    await sleep(1500);
    // kaydırma asıl içerikte biter: footer'ın üst kenarı ekranın altına gelene kadar
    const FPS = 30, n = Math.round(sn * FPS), dur = Math.round(FPS * 1.2);
    const hedef = await page.evaluate(sinir => {
      const max = document.documentElement.scrollHeight - innerHeight;
      const f = document.querySelector('footer, .site-footer, #footer');
      const ust = f ? f.getBoundingClientRect().top + scrollY - innerHeight : max;
      return Math.max(0, Math.min(max, ust, sinir));
    }, Math.round(240 * Math.max(1, sn - 2.4)));   // en çok ~240 px/sn: okunabilir kalsın
    fs.rmSync(kd, { recursive: true, force: true }); fs.mkdirSync(kd, { recursive: true });
    for (let i = 0; i < n; i++) {
      const u = Math.min(1, Math.max(0, (i - dur) / Math.max(1, n - 2 * dur)));   // başta ve sonda 1,2 sn durur, arada cosinüs
      await page.evaluate(y => scrollTo(0, y), Math.round(hedef * (0.5 - 0.5 * Math.cos(Math.PI * u))));
      await page.screenshot({ path: path.join(kd, String(i).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 92 });
    }
    await ctx.close();
  } finally { await browser.close().catch(() => {}); }
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-framerate', '30', '-i', path.join(kd, '%04d.jpg'), '-vf', 'scale=1080:-2,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=white,setsar=1',
    '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30', dosya]);
  fs.rmSync(kd, { recursive: true, force: true });
}

/** UGC klibini dinler (deniz/kelimeler.py) ve beklenen metinle hizalar (klip-dinle.mjs). Tanıma kurulamazsa/olmazsa null. */
function klipDinle(file, metin) {
  const py = path.join(os.homedir(), '.cache', 'hd-whisper', 'bin', 'python');
  try {
    if (!fs.existsSync(py)) {
      log('Konuşma tanıma (faster-whisper) kuruluyor…');
      execFileSync('bash', ['-c', `python3 -m venv "${path.dirname(path.dirname(py))}" && "${py}" -m pip install -q faster-whisper`], { stdio: 'inherit', timeout: 15 * 60000 });
    }
    const j = JSON.parse(String(execFileSync(py, [new URL('./deniz/kelimeler.py', import.meta.url).pathname, file, String(metin)],
      { timeout: 10 * 60000, env: { ...process.env, HF_HOME: path.join(os.homedir(), '.cache', 'hd-whisper', 'hf') } })).trim().split('\n').pop());
    log('  duyulan:', j.duyulan);
    return { ...hizala(metin, j.kelimeler), duyulan: j.duyulan };
  } catch (e) { log('  konuşma tanıma olmadı:', String(e.message || e).slice(0, 200)); return null; }
}

/** Beklenen metnin kelimelerinden kaçı duyulanda var (Türkçe ekler için ilk 5 harf yeter) */
function sozUyum(metin, duyulan) {
  const n = w => w.toLocaleLowerCase('tr-TR').replace(/[^a-zçğıöşüâîû]/g, '');
  const b = String(metin).split(/\s+/).map(n).filter(w => w.length >= 3), d = String(duyulan).split(/\s+/).map(n).filter(Boolean);
  const benzer = (x, y) => x === y || (Math.min(x.length, y.length, 5) >= 3 && x.slice(0, Math.min(x.length, y.length, 5)) === y.slice(0, Math.min(x.length, y.length, 5)));
  const tutan = b.filter(w => d.some(x => benzer(w, x))).length;
  return { oran: b.length ? tutan / b.length : 1, tutan, beklenen: b.length, duyulan: d.length };
}

async function ugc3Uret(sc) {
  const api = (islem, init) => getir(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=${islem}`, init);
  try {
    if (!ADMIN || !TOKEN) throw new Error('HD_ADMIN/HD_TOKEN yok');
    if ((sc.klipler || []).length !== 3 || (sc.sayfalar || []).length !== 2) throw new Error('UGC senaryosu 3 klip ve 2 sayfa bekliyor');
    if (!sc.onizle) await api('durum', { method: 'POST', body: new URLSearchParams({ state: 'uretiliyor' }) }).catch(() => {});
    log('UGC (3 klip + ekran kaydı):', sc.title);
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    const tmp = path.join(os.tmpdir(), 'hd-ugc3'); fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
    const V = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30'], A = ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'];
    const sure = f => Number(String(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f])).trim());
    // klipler: indir, uydurma/sessiz baş-son kes (faster-whisper + sessizlik), 1080x1920 30 kare, ses -14 LUFS
    // önce her klip dinlenir: konuşma senaryodaki metinle tutmuyorsa (başka sitenin klibi, uydurma konuşma, sessiz klip) klip reddedilir,
    // panel o klibi yeniden bekler (Gemini yardımcısı "eksik" görür), video üretilmez
    const par = [], dinle = [], red = {};
    for (let i = 0; i < 3; i++) {
      const k = sc.klipler[i], f = path.join(tmp, `k${i}.mp4`);
      if (!await indirDosya(`${ADMIN}/${k.url}`, f)) throw new Error(`Klip ${i + 1} indirilemedi`);
      // denetim (klip-dinle.mjs, test/dinle-test.mjs): beklenen metnin ilk tam eşleşmesinde kesilir; uyum %85 altı, %20'den fazla kelime ya da ardışık tekrar → red
      const d = klipDinle(f, k.soz || k.cumle);
      dinle.push({ f, d });
      if (!d) { log(`Klip ${i + 1}: dinlenemedi, denetim atlandı`); continue; }
      log(`Klip ${i + 1} uyum: %${Math.round(d.oran * 100)} (${d.tutan}/${d.beklenen} kelime, kesilen aralıkta ${d.aralikta} kelime)${d.karar === 'red' ? ' → RED: ' + d.neden : ''}`);
      if (d.karar === 'red') red[String(i + 1)] = `${d.neden}; duyulan: ${String(d.duyulan).slice(0, 160)}`;
    }
    if (Object.keys(red).length && sc.onizle) log('Önizleme: reddedilecek klipler var, yine de devam ediliyor');
    else if (Object.keys(red).length) {
      const no = Object.keys(red);
      log(`Klip ${no.join(', ')} reddedildi, yeniden üretilmesi için panele bildiriliyor; video üretilmedi`);
      const yan = await api('klip_reddet', { method: 'POST', body: new URLSearchParams({ klipler: no.join(','), nedenler: JSON.stringify(red) }) }).then(r => r.json()).catch(() => null);
      if (!yan || !yan.ok) throw new Error('Klip reddi panele bildirilemedi');
      return;
    }
    for (let i = 0; i < 3; i++) {
      const k = sc.klipler[i], { f, d } = dinle[i], g = path.join(tmp, `p${i}.mp4`);
      const r = konusmaAraligi(f);
      if (d && d.a !== null && d.b !== null) {   // beklenen metnin ilk tam eşleşmesinin sonundan kes; sonraki (tekrar/uydurma) kelimenin başına taşma
        const bitis = Math.min(d.b + 0.25, d.sonraki !== null ? d.sonraki - 0.04 : Infinity);
        r.a = Math.max(r.a, d.a - 0.12); r.b = Math.min(r.b, bitis);
        if (r.b - r.a < 1) { r.a = Math.max(0, d.a - 0.12); r.b = bitis; }
      }
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', r.a.toFixed(3), '-to', r.b.toFixed(3), '-i', f, '-vf', 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,setsar=1',
        '-af', 'aresample=48000,aformat=channel_layouts=stereo,loudnorm=I=-14:TP=-1.5:LRA=11', ...V, ...A, g]);
      par.push({ file: g, dur: sure(g), text: k.cumle });
      log(`Klip ${i + 1}: ${r.a.toFixed(2)}–${r.b.toFixed(2)} sn → ${par[i].dur.toFixed(2)} sn · ${k.cumle}`);
    }
    // orta bölüm: 2. klibin yalnızca sesi; sayfa geçişi sesteki 1. cümlenin payına göre
    // orta bölüm: 2. klibin yalnızca sesi. İki cümle arasındaki duraksamadan bölünür: 1. cümle 1. sayfada, 2. cümle 2. sayfa açılınca
    const ses = path.join(tmp, 'orta.wav');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', par[1].file, '-vn', '-ar', '48000', '-ac', '2', ses]);
    const sesD = sure(ses);
    const orta = (sc.orta || []).length === 2 && sc.orta[1] ? sc.orta : null;
    const kel = s => String(s).split(/\s+/).filter(Boolean).length;
    let kes = sesD;
    if (orta) {
      const tah = sesD * kel(orta[0]) / Math.max(1, kel(orta[0]) + kel(orta[1]));
      const r = spawnSync('ffmpeg', ['-hide_banner', '-i', ses, '-af', 'silencedetect=n=-35dB:d=0.12', '-f', 'null', '-'], { encoding: 'utf8' });
      const sb = [...String(r.stderr).matchAll(/silence_start: ([\d.]+)/g)].map(m => +m[1]), se = [...String(r.stderr).matchAll(/silence_end: ([\d.]+)/g)].map(m => +m[1]);
      const aday = sb.map((x, i) => (x + (se[i] ?? x)) / 2).filter(m => m > 1 && m < sesD - 1 && Math.abs(m - tah) < 1.5).sort((x, y) => Math.abs(x - tah) - Math.abs(y - tah));
      kes = aday.length ? aday[0] : tah;
    }
    const s1 = path.join(tmp, 'orta1.wav'), s2 = path.join(tmp, 'orta2.wav');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', ses, '-t', kes.toFixed(3), s1]);
    const d1 = sure(s1), d2 = orta ? sesD - kes : 0;
    if (orta) execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', kes.toFixed(3), '-i', ses, s2]);
    const GIR = 0.3;   // sayfa açıldıktan sonra konuşma başlar
    let ortaD = Math.min(20, Math.max(15, sesD + 4));
    const toplam0 = par[0].dur + par[2].dur + 3;
    if (toplam0 + ortaD < 35) ortaD = Math.min(20, 35 - toplam0);
    let sn = orta ? [ortaD / 2, ortaD / 2] : [ortaD * 0.55, ortaD * 0.45];
    if (orta) {   // her sayfa kendi cümlesi bitince en az 0,8 sn daha görünür
      sn[0] = Math.max(sn[0], d1 + GIR + 0.8); sn[1] = Math.max(ortaD - sn[0], d2 + GIR + 0.8); ortaD = sn[0] + sn[1];
    }
    log(`Orta: ses ${sesD.toFixed(1)} sn (bölünme ${kes.toFixed(2)} sn), ekran ${sn[0].toFixed(1)} + ${sn[1].toFixed(1)} sn`);
    const F7 = dzAsset('Manrope-700.ttf'), F5 = dzAsset('Manrope-500.ttf');
    const yaz = (ad, t) => { const f = path.join(tmp, ad + '.txt'); fs.writeFileSync(f, t); return f; };
    const renk = (v, d) => /^0x[0-9A-Fa-f]{6}$/.test(String(v || '')) ? String(v) : d;
    const zemin = renk((sc.marka || {}).zemin, '0x141518');
    const ekranlar = [];
    for (let i = 0; i < 2; i++) {
      const s = sc.sayfalar[i], e = path.join(tmp, `ekran${i}.mp4`), o = path.join(tmp, `orta${i}.mp4`);
      await ugc3Kayit(s.yol, sn[i], e, path.join(tmp, 'kare' + i));
      // başlık kutusu üst menünün altında (y ≈ 230), menünün üstüne binmez
      const bas = `drawtext=fontfile=${F7}:textfile=${yaz('baslik' + i, s.yazi)}:expansion=none:fontsize=56:fontcolor=white:box=1:boxcolor=${zemin}@0.93:boxborderw=22:x=(w-text_w)/2:y=240`;
      if (sc.kurgu === 2) fs.copyFileSync(e, o);   // kurgu 2: sayfa adı üstte "1. adım" etiketinde (kurgu2.mjs)
      else execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', e, '-vf', bas, '-an', ...V, o]);
      ekranlar.push(o); log('Sayfa:', s.yol, sn[i].toFixed(1), 'sn');
    }
    const ol = path.join(tmp, 'orta-liste.txt'); fs.writeFileSync(ol, ekranlar.map(p => `file '${p}'`).join('\n'));
    const ortaV = path.join(tmp, 'orta-v.mp4'), ortaF = path.join(tmp, 'orta.mp4');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', ol, '-c', 'copy', ortaV]);
    const sesArg = orta ? ['-i', s1, '-i', s2] : ['-i', s1];
    const karis = orta ? `[1:a]adelay=${Math.round(GIR * 1000)}:all=1[x1];[2:a]adelay=${Math.round((sn[0] + GIR) * 1000)}:all=1[x2];[x1][x2]amix=inputs=2:normalize=0:duration=longest,apad,atrim=0:${ortaD.toFixed(2)},aformat=channel_layouts=stereo[a]`
      : `[1:a]adelay=${Math.round(GIR * 1000)}:all=1,apad,atrim=0:${ortaD.toFixed(2)},aformat=channel_layouts=stereo[a]`;
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', ortaV, ...sesArg, '-filter_complex', karis, '-map', '0:v', '-map', '[a]', '-t', ortaD.toFixed(2), '-c:v', 'copy', ...A, ortaF]);
    // gövde: açılış + orta + kapanış
    const gl = path.join(tmp, 'govde-liste.txt'); fs.writeFileSync(gl, [par[0].file, ortaF, par[2].file].map(p => `file '${p}'`).join('\n'));
    const govde = path.join(tmp, 'govde.mp4');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', gl, ...V, ...A, govde]);
    const dur = sure(govde);
    if (sc.kurgu === 2) {   // Reels viral formülü 2 (kurgu2.mjs): parça altyazı, başlık kartları, adım etiketleri, polaroid, marka kartı, başlık kapağı
      dzMarka(sc);
      const logo2 = path.join(tmp, 'logo.png');
      const logoUrl2 = /^https?:\/\//.test(String(sc.logo || '')) ? String(sc.logo) : `${ADMIN}/${sc.logo || 'ig/assets/hadidenize-logo.png'}`;
      if (!await indirDosya(logoUrl2, logo2)) throw new Error('Logo indirilemedi');
      const t0k = par[0].dur;
      const segs = [{ a: 0, b: t0k, text: par[0].text },
        ...(orta ? [{ a: t0k + GIR, b: t0k + GIR + d1, text: orta[0] }, { a: t0k + sn[0] + GIR, b: t0k + sn[0] + GIR + d2, text: orta[1] }] : [{ a: t0k + GIR, b: t0k + GIR + d1, text: par[1].text }]),
        { a: t0k + ortaD, b: dur, text: par[2].text }];
      const { kurgu2 } = await import('./kurgu2.mjs');
      const r2 = await kurgu2({ chromium, tmp, OUT, govde, dur, segs, t0: t0k, sn, ortaD, par0File: par[0].file, k3s: t0k + ortaD, sc, logoFile: logo2,
        etiketFile: dzAsset(DZR.etiket), manrope: dzAsset('Manrope-700.ttf'), manrope5: dzAsset('Manrope-500.ttf'), log });
      log('Video:', r2.out, sure(r2.out).toFixed(1), 'sn,', (fs.statSync(r2.out).size / 1048576).toFixed(1), 'MB');
      if (sc.onizle && ADMIN) {   // önizleme: 3 kare panele (kmy/usta incelemesi için), video yüklenmez
        const zam = [Math.min(2.5, t0k * 0.3), t0k + sn[0] * 0.6, t0k + ortaD + Math.min(0.8, (dur - t0k - ortaD) * 0.15)];
        const kareler = [];
        for (const [i, z] of zam.entries()) {
          const kf = path.join(tmp, `onizle-${i}.jpg`);
          execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', z.toFixed(2), '-i', r2.out, '-frames:v', '1', '-vf', 'scale=540:-2', '-q:v', '4', kf]);
          kareler.push(fs.readFileSync(kf).toString('base64'));
        }
        const rr = await fetch(`${ADMIN}/ig/kayit-api.php?islem=onizle_kare`, { method: 'POST', headers: { 'X-Token': TOKEN.trim(), 'Content-Type': 'application/json' }, body: JSON.stringify({ kareler }) })
          .then(async x => { const t = await x.text(); try { return JSON.parse(t); } catch { return { ok: false, error: 'HTTP ' + x.status + ' ' + t.slice(0, 80) }; } }).catch(e => ({ ok: false, error: e.message }));
        log('Önizleme kareleri:', rr.ok ? 'panele yüklendi' : rr.error);
      }
      if (TEST || sc.onizle) { log('Önizleme: yükleme atlandı'); return; }
      await videoYukle(sc, r2.out, r2.kapak, ISTEK);
      log('UGC tamam (kurgu 2): içerik #' + sc.id);
      return;
    }
    // altyazı: açılış ve kapanışta klibin cümlesi; ortada sayfa sayfa
    const satir = t => { const sat = ['']; for (const w of String(t).split(/\s+/)) { const l = sat[sat.length - 1]; if ((l + ' ' + w).trim().length > 30 && l) sat.push(w); else sat[sat.length - 1] = (l + ' ' + w).trim(); } return sat.slice(0, 4); };
    const t0 = par[0].dur;
    const parcalar = [[0, t0, par[0].text], ...(orta ? [[t0 + GIR, t0 + GIR + d1, orta[0]], [t0 + sn[0] + GIR, t0 + sn[0] + GIR + d2, orta[1]]] : [[t0 + GIR, t0 + GIR + d1, par[1].text]]),
      [t0 + ortaD, dur, par[2].text]];
    const alt = [];
    parcalar.forEach(([a, b, t], i) => { if (b - a < 0.3) return; const sl = satir(t); sl.forEach((l, j) => alt.push(`drawtext=fontfile=${F7}:textfile=${yaz(`alt${i}-${j}`, l)}:expansion=none:fontsize=50:fontcolor=white:borderw=4:bordercolor=black@0.85:box=1:boxcolor=black@0.4:boxborderw=10:x=(w-text_w)/2:y=${1560 - (sl.length - 1) * 66 + j * 66}:enable='between(t,${a.toFixed(2)},${b.toFixed(2)})'`)); });
    // köşe logosu (beyaz plaka), yapay zekâ etiketi, kapanış kartı (3 sn)
    dzMarka(sc);
    const logo = path.join(tmp, 'logo.png');
    const logoUrl = /^https?:\/\//.test(String(sc.logo || '')) ? String(sc.logo) : `${ADMIN}/${sc.logo || 'ig/assets/hadidenize-logo.png'}`;
    if (!await indirDosya(logoUrl, logo)) throw new Error('Logo indirilemedi');
    const [lw, lh] = String(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', logo])).trim().split(',').map(Number);
    const kh = Math.round(190 * lh / lw / 2) * 2, kutu = path.join(tmp, 'logo-kutu.png');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=white:s=218x${kh + 18}`, '-i', logo, '-filter_complex', `[1:v]scale=190:${kh}[l];[0:v][l]overlay=14:9`, '-frames:v', '1', kutu]);
    const etiket = dzAsset(DZR.etiket), KART = 3, out = path.join(OUT, 'ugc.mp4');
    const fc = [
      `[2:v]format=rgba,colorchannelmixer=aa=0.94[lg]`, `[3:v]scale=440:-1,format=rgba[et]`,
      `[0:v][lg]overlay=W-w-28:34[v1]`, `[v1][et]overlay=28:40,${alt.join(',')},format=yuv420p,setsar=1[a]`,
      `color=c=white:s=1080x1920:r=30:d=${KART}[kz]`, `[1:v]scale=520:-1[lg2]`,
      `[kz][lg2]overlay=(W-w)/2:(H-h)/2-140,drawtext=fontfile=${F7}:textfile=${yaz('alan', sc.alan || 'otokiyas.tr')}:expansion=none:fontsize=72:fontcolor=${renk((sc.renk || {}).alan, '0x141518')}:x=(w-text_w)/2:y=h/2+40,`
        + `drawtext=fontfile=${F5}:textfile=${yaz('link', 'link profilde')}:expansion=none:fontsize=42:fontcolor=${renk((sc.renk || {}).link, '0xFF4500')}:x=(w-text_w)/2:y=h/2+140,format=yuv420p,setsar=1[c]`,
      `anullsrc=r=48000:cl=stereo,atrim=0:${KART}[cs]`, `[0:a]atrim=0:${dur.toFixed(2)},asetpts=PTS-STARTPTS[as]`,
      `[a][as][c][cs]concat=n=2:v=1:a=1[v][au]`];
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', govde, '-i', logo, '-i', kutu, '-i', etiket, '-filter_complex', fc.join(';'), '-map', '[v]', '-map', '[au]', '-r', '30',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-profile:v', 'high', '-pix_fmt', 'yuv420p', ...A, '-movflags', '+faststart', out], { stdio: 'inherit' });
    const kapak = path.join(OUT, 'kapak.jpg');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '0.6', '-i', out, '-frames:v', '1', '-q:v', '3', kapak]);
    log('Video:', out, sure(out).toFixed(1), 'sn,', (fs.statSync(out).size / 1048576).toFixed(1), 'MB');
    if (TEST) { log('UGC_TEST: yükleme atlandı'); return; }
    await videoYukle(sc, out, kapak, ISTEK);
    log('UGC tamam: içerik #' + sc.id);
  } catch (e) {
    if (ADMIN && !TEST && !sc.onizle && !(e instanceof EveBirak) && !agHatasi(e)) await fetch(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=durum`, { method: 'POST', body: new URLSearchParams({ state: 'hata', error: String(e.message || e).slice(0, 280) }) }).catch(() => {});
    throw e;
  }
}

async function denizUret(sc) {
  try { await denizUret1(sc); }
  catch (e) {
    if (ADMIN && !TEST && !(e instanceof EveBirak)) await fetch(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=durum`, { method: 'POST', body: new URLSearchParams({ state: 'hata', error: String(e.message || e).slice(0, 280) }) }).catch(() => {});
    throw e;
  }
}
// yerel deneme: DENIZ_TEST=1 → panel, seslendirme ve fal yerine sahte veriler (yalnızca kayıt ve birleştirme denenir)
const TEST = process.env.DENIZ_TEST === '1';
// sunucu evdeki bağlantıdan zaman zaman geç yanıt veriyor: ağ hatasında 4 kez dene
// panelden dosya indir: gövde okuması dahil tekrar dener; değişmeyen görseller (Deniz fotoğrafı, el) bu makinede saklanır
async function indirDosya(url, file) {
  const dir = path.join(os.homedir(), '.cache', 'hd-deniz'); fs.mkdirSync(dir, { recursive: true });
  const c = path.join(dir, url.replace(/^https?:\/\//, '').replace(/[^a-z0-9.]+/gi, '_').slice(-150));
  if (fs.existsSync(c) && Date.now() - fs.statSync(c).mtimeMs < 7 * 864e5) { fs.copyFileSync(c, file); return true; }
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(300000) });
      if (!r.ok) { if (fs.existsSync(c)) { fs.copyFileSync(c, file); return true; } return false; }
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer())); fs.copyFileSync(file, c); return true;
    } catch (e) {
      if (fs.existsSync(c)) { log('İndirilemedi, saklanan kopya kullanılıyor:', e.message); fs.copyFileSync(c, file); return true; }
      if (i >= 4 || !agHatasi(e)) throw e; log('İndirme hatası, tekrar denenecek:', e.message); await sleep(20000 * i);
    }
  }
}
async function getir(url, init) {
  for (let i = 1; ; i++) {
    try { return await fetch(url, { signal: AbortSignal.timeout(120000), ...(init || {}) }); }
    catch (e) { if (i >= 4 || !agHatasi(e) || baglantiYok(e)) throw e; log('İndirme hatası, tekrar denenecek:', e.message); await sleep(20000 * i); }
  }
}
async function denizUret1(sc) {
  if (!TEST && (!ADMIN || !TOKEN)) throw new Error('HD_ADMIN/HD_TOKEN yok');
  // Dudak senkronu: FAL_KEY varsa Kling (fal.ai); yoksa ücretsiz SadTalker GitHub'ın kendi sunucusunda ("yuz" işi).
  // Bu makine kaydı ve sesi hazırlayıp deniz-ara/ klasörüne bırakır; yüz videosu gelince "bitir" işi birleştirip yükler.
  // DENIZ_MODEL=yerel: SadTalker'ı bu makinede çalıştır (evdeki eski işlemcide ~20 saat sürer, önerilmez)
  const yerel = !TEST && process.env.DENIZ_MODEL === 'yerel';
  // hadidenize'de Deniz HER ZAMAN ücretsiz (SadTalker, GitHub sunucusu); Kling yalnızca senaryo açıkça isterse (sc.model === 'fal').
  // otokiyas'ta (Kaan) FAL_KEY varsa Kling (o sitenin tercihi). Senaryo model 'ucretsiz' derse her iki sitede de ücretsiz.
  const otokiyas = /otokiyas/.test(String(process.env.HD_SITE || ''));
  const falIste = !!(process.env.FAL_KEY || '').trim() && sc.model !== 'ucretsiz' && (sc.model === 'fal' || otokiyas);
  const ghYuz = !TEST && !yerel && !falIste;
  const api = (islem, init) => getir(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=${islem}`, init);
  dzMarka(sc);
  await api('durum', { method: 'POST', body: new URLSearchParams({ state: 'uretiliyor' }) }).catch(() => {});
  log(/^\S+ anlatıyor:/.test(String(sc.title || '')) ? sc.title : 'Deniz anlatıyor: ' + sc.title, '·', sc.path);   // panel başlığı zaten önekliyse (Kaan) tekrar sarılmaz
  if (sc.ref_not) log('Not:', sc.ref_not);
  const rec = await record(sc);
  const ekran = encode(rec, 'ekran.mp4');
  fs.rmSync(path.join(OUT, 'kare'), { recursive: true, force: true });
  // bölümler (çok kısa olanlar bir sonrakine katılır)
  const segs = [];
  rec.marks.forEach((m, i) => {
    const next = i < rec.marks.length - 1 ? rec.marks[i + 1].t : rec.dur;
    const cur = { t: m.t, ekranda: m.ekranda, sure: next - m.t }, last = segs[segs.length - 1];
    if (last && last.sure < 2.6) { last.ekranda += ' / ' + cur.ekranda; last.sure += cur.sure; } else segs.push(cur);
  });
  const M = TEST ? { lines: segs.map((x, i) => ({ i, text: 'deneme ' + i })), caption: 'deneme' } :
    await (async () => { for (let i = 1; ; i++) {   // Gemini ara sıra boş dönüyor: 3 kez dene
      try { return await panelApi('deniz_metin', { id: sc.id, t: sc.t, segments: segs.map(x => ({ ekranda: x.ekranda, sure: x.sure })) }); }
      catch (e) { if (i >= 3) throw e; log('Deniz metni üretilemedi, tekrar denenecek:', e.message); await sleep(30000 * i); } } })();
  M.lines.forEach(l => { if (segs[l.i]) { segs[l.i].text = l.text; segs[l.i].pano = l.pano && l.pano.deger ? l.pano : null; } });
  segs.forEach((x, i) => log(`Bölüm ${i}: ${x.t.toFixed(1)} sn (${x.sure.toFixed(1)}) · ${x.ekranda.slice(0, 90)}`));
  const parts = TEST ? segs.map((x, i) => { const f = path.join(OUT, `t${i}.wav`), d = Math.min(x.sure - 0.4, 2.5);
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=f=${300 + i * 40}:d=${d.toFixed(2)}`, f]); return { file: f, t: x.t + 0.15, dur: d, text: x.text }; })
    : await voices(segs.map(x => ({ t: x.t, text: x.text || '' })));
  if (!parts.length) throw new Error('Deniz metni seslendirilemedi');
  // her sesin tahtaya yazılacak verisi: ait olduğu bölümden
  parts.forEach(p => { const sg = [...segs].reverse().find(x => x.t <= p.t + 0.05); p.pano = sg && sg.pano && sg.text === p.text ? sg.pano : null; });
  const pano = sc.pano === false ? null : { baslik: sc.baslik || '', alt: sc.alt || '', stil: sc.pano_stil || 'ugc' };
  const ses = denizSes(parts, rec.dur, path.join(OUT, 'ses.wav'));
  // sabit referans fotoğraf (her videoda aynı Deniz)
  const ref = path.join(OUT, 'deniz-ref' + (/\.png$/i.test(sc.ref) ? '.png' : '.jpg'));
  if (TEST) fs.copyFileSync(sc.ref, ref);
  else if (!await indirDosya(`${ADMIN}/${sc.ref}`, ref)) throw new Error('Deniz fotoğrafı indirilemedi');
  let el = null;
  if (sc.el) {
    try {
      const f = path.join(OUT, 'telefon-el.png');
      if (TEST ? (fs.copyFileSync(sc.el, f), true) : await indirDosya(`${ADMIN}/${sc.el}`, f)) {
        const wh = String(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f])).trim().split(',').map(Number);
        const yer = ekranYeri(f, wh[0], wh[1]);
        if (yer) el = { file: f, yer, w: wh[0], h: wh[1] }; else log('El görselinde ekran bulunamadı; çizilmiş telefon kullanılıyor'); }
    } catch (e) { log('El görseli kullanılamadı:', e.message); }
  }
  const ghHazirla = async () => {   // yüzü ücretsiz SadTalker (GitHub sunucusu) üretecek: ara dosyaları bırak
    const ara = path.join(OUT, 'deniz-ara'); fs.rmSync(ara, { recursive: true, force: true }); fs.mkdirSync(ara, { recursive: true });
    // arka plan: plajın kendi fotoğrafı (sitedeki ana fotoğraf); GitHub sunucusunda Deniz'in arkasına yerleştirilir
    let arka = '';
    if (sc.arka) {
      const af = path.join(ara, 'arka' + (path.extname(sc.arka.split('?')[0]) || '.jpg'));
      try { if (await indirDosya(sc.arka, af)) arka = path.basename(af); } catch (e) { log('Plaj fotoğrafı indirilemedi:', e.message); }
    }
    fs.copyFileSync(ekran, path.join(ara, 'ekran.mp4')); fs.copyFileSync(ses, path.join(ara, 'ses.wav'));
    fs.copyFileSync(ref, path.join(ara, 'ref' + path.extname(ref)));
    if (el) fs.copyFileSync(el.file, path.join(ara, 'el.png'));
    // depo herkese açık: ara dosyalara yükleme anahtarı (sc.t) ve istek kodu yazılmaz; "bitir" işi onları panelden yeniden alır
    fs.writeFileSync(path.join(ara, 'durum.json'), JSON.stringify({ sc: { id: sc.id, title: sc.title }, dur: rec.dur,
      parts: parts.map(p => ({ t: p.t, dur: p.dur, text: p.text, pano: p.pano || null })), caption: M.caption || '', ref: 'ref' + path.extname(ref), pano, arka,
      el: el ? { yer: el.yer, w: el.w, h: el.h } : null }));
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'deniz=1\n');
    log('Kayıt ve ses hazır; Deniz\'in yüzü GitHub sunucusunda üretilecek (ücretsiz)');
  };
  if (ghYuz) return ghHazirla();
  let yuz;
  try {
  yuz = TEST ? (execFileSync('ffmpeg', ['-y', '-v', 'error', '-loop', '1', '-i', ref, '-t', rec.dur.toFixed(2), '-vf', 'scale=720:-2,fps=30,format=yuv420p', path.join(OUT, 'yuz.mp4')]), path.join(OUT, 'yuz.mp4'))
    : yerel ? await yerelAvatar(ref, ses, parts, rec.dur) : await falAvatar(ref, ses, parts, rec.dur);
  } catch (e) {   // Kling (fal.ai) kullanılamadı: bakiye bitti, anahtar geçersiz, servis kapalı… → video yine de ücretsiz yoldan üretilir
    if (TEST || yerel) throw e;
    log('Kling kullanılamadı, ücretsiz SadTalker yoluna geçiliyor:', String(e.message).slice(0, 300));
    return ghHazirla();
  }
  await denizBitir(sc, ekran, yuz, ses, rec.dur, el, parts, M.caption || '', ISTEK, pano);
}

/** Dosyaları tarayıcının (Chromium) kendisi gönderir: sunucunun önündeki koruma Node'un isteğini boş geçirdiğinde (Kaan anlatıyor) */
async function tarayiciYukle(url, alanlar, dosyalar) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  try {
    const page = await (await browser.newContext()).newPage();
    const u = new URL(url);
    await page.goto(u.origin + u.pathname + '?islem=yok', { waitUntil: 'load', timeout: 60000 }).catch(() => {});   // aynı kökene geç (CORS yok)
    const d = dosyalar.map(f => ({ ad: f.ad, isim: f.isim, mime: f.mime, b64: fs.readFileSync(f.file).toString('base64') }));
    return await page.evaluate(async ({ url, alanlar, d }) => {
      const fd = new FormData();
      for (const f of d) { const b = atob(f.b64), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); fd.append(f.ad, new Blob([a], { type: f.mime }), f.isim); }
      for (const [k, v] of Object.entries(alanlar)) fd.append(k, v);
      const r = await fetch(url, { method: 'POST', body: fd });
      const t = await r.text();
      try { return JSON.parse(t); } catch { return { ok: false, error: 'HTTP ' + r.status + ': ' + t.slice(0, 200) }; }
    }, { url, alanlar, d });
  } finally { await browser.close(); }
}

/* ------------------------------------------------------------ "UGC canlandırma" (otokiyas, Gemini klipleri) ------------------------------------------------------------
   Klipleri kullanıcının tarayıcısındaki Gemini UGC yardımcısı üretip panele yükler. Burada: sayfanın ekran kaydı, kliplerin baş/son sessizliklerinin
   kırpılması, üstte kadın (klipler) altta telefon çerçevesinde ekran kaydı, köşede yapay zekâ/marka etiketi, altyazı, sonda logo + alan adı kartı. */
function sessizKirp(inF, outF) {
  const dur = Number(String(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', inF])).trim()) || 0;
  let a = 0, b = dur;
  try {
    const r = spawnSyncCompat('ffmpeg', ['-hide_banner', '-i', inF, '-af', 'silencedetect=noise=-32dB:d=0.25', '-f', 'null', '-']);
    const st = [...r.matchAll(/silence_start: ([\d.]+)/g)].map(m => +m[1]), en = [...r.matchAll(/silence_end: ([\d.]+)/g)].map(m => +m[1]);
    if (st.length && st[0] < 0.05 && en.length) a = Math.max(0, en[0] - 0.08);               // baştaki sessizlik
    const sonSt = st.length ? st[st.length - 1] : null;
    if (sonSt !== null && sonSt > a + 0.8 && (en.length < st.length || en[en.length - 1] >= dur - 0.05)) b = Math.min(dur, sonSt + 0.15);   // sondaki sessizlik
  } catch (e) { log('Sessizlik ölçülemedi:', e.message); }
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', a.toFixed(3), '-to', b.toFixed(3), '-i', inF,
    '-vf', 'fps=30,scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,format=yuv420p', '-af', 'aresample=48000,aformat=channel_layouts=stereo',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'aac', '-b:a', '192k', outF], { stdio: 'inherit' });
  return Number(String(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', outF])).trim()) || (b - a);
}
function spawnSyncCompat(cmd, args) {   // ffmpeg çıktısını (stderr) metin olarak döndürür
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 << 20 });
  return String(r.stderr || '') + String(r.stdout || '');
}
async function klipUret(sc) {
  const api = (islem, init) => getir(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=${islem}`, init);
  try {
    dzMarka(sc);
    await api('durum', { method: 'POST', body: new URLSearchParams({ state: 'uretiliyor' }) }).catch(() => {});
    log('UGC canlandırma:', sc.title, '·', sc.path, '·', (sc.klipler || []).length, 'klip');
    fs.mkdirSync(OUT, { recursive: true });
    // 1) klipleri indir ve sessizlikleri kırp
    const kd = path.join(os.tmpdir(), 'ugc-klip'); fs.rmSync(kd, { recursive: true, force: true }); fs.mkdirSync(kd, { recursive: true });
    const parts = []; let t = 0; const liste = [];
    for (const [i, k] of (sc.klipler || []).entries()) {
      const ham = path.join(kd, `ham${i}` + (path.extname(String(k.url)) || '.mp4')), kes = path.join(kd, `k${i}.mp4`);
      if (!(await indirDosya(`${ADMIN}/${k.url}`, ham))) throw new Error(`Klip ${i + 1} indirilemedi`);
      const d = sessizKirp(ham, kes);
      log(`Klip ${i + 1}: ${d.toFixed(1)} sn (sessizlikler kırpıldı)`);
      parts.push({ t, dur: d, text: String(k.metin || '') }); t += d; liste.push(`file '${kes}'`);
    }
    if (!parts.length) throw new Error('Klip yok');
    // toplam 20-25 sn: uzunsa kelime kesilmesin diye kırpmak yerine en çok %12 hızlandır (sığmazsa video biraz uzun kalır)
    const maxS = Number(sc.sure_max || 25);
    if (t > maxS) {
      const k = Math.min(1.12, t / maxS); t = 0; liste.length = 0;
      for (const [i, p] of parts.entries()) {
        const kes = path.join(kd, `k${i}.mp4`), kis = path.join(kd, `s${i}.mp4`);
        execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', kes, '-filter_complex', `[0:v]setpts=PTS/${k.toFixed(4)}[v];[0:a]atempo=${k.toFixed(4)}[a]`, '-map', '[v]', '-map', '[a]',
          '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'aac', '-b:a', '192k', kis]);
        const d = Number(String(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', kis])).trim()) || p.dur / k;
        p.t = t; p.dur = d; t += d; liste.push(`file '${kis}'`);
      }
      log(`Klipler ${((k - 1) * 100).toFixed(0)}% hızlandırıldı: ${t.toFixed(1)} sn`);
    }
    if (t < Number(sc.sure_min || 20)) log(`Not: klipler kısa (${t.toFixed(1)} sn); kapanış kartıyla birlikte yayımlanacak`);
    fs.writeFileSync(path.join(kd, 'liste.txt'), liste.join('\n'));
    const yuz = path.join(kd, 'yuz.mp4'), ses = path.join(kd, 'ses.wav');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(kd, 'liste.txt'), '-c', 'copy', yuz]);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', yuz, '-vn', '-ac', '2', '-ar', '48000', ses]);
    // 2) sayfanın ekran kaydı (klip süresi kadar)
    const rec = await record({ ...sc, sure: Math.max(15, Math.ceil(t) + 2) });
    const ekran = encode(rec, 'ekran.mp4');
    fs.rmSync(path.join(OUT, 'kare'), { recursive: true, force: true });
    // 3) üst: kadın, alt: telefon çerçevesinde ekran kaydı, köşede etiket
    const ana = path.join(OUT, 'ugc-ana.mp4');
    denizBirlestir(ekran, yuz, ses, t, ana, null);
    // 4) altyazı (her klibin cümlesi, üst alanın altında)
    const font = dzAsset('Manrope-700.ttf');
    const satirla = (txt, max = 24) => {   // kelime sınırında en fazla 2-3 satır
      const out = []; let cur = '';
      for (const w of String(txt).split(/\s+/).filter(Boolean)) { if (cur && (cur + ' ' + w).length > max) { out.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w; }
      if (cur) out.push(cur);
      return out;
    };
    const vf = parts.flatMap((p, i) => {
      const sat = satirla(p.text), yb = DZ.YUZ_H - 130 - sat.length * 66;
      return sat.map((line, j) => {
        const tf = path.join(kd, `alt${i}-${j}.txt`); fs.writeFileSync(tf, line);
        return `drawtext=fontfile='${font}':textfile='${tf}':fontsize=50:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=14:`
          + `x=(w-text_w)/2:y=${yb + j * 66}:enable='between(t,${p.t.toFixed(3)},${(p.t + p.dur).toFixed(3)})'`;
      });
    }).join(',');
    const altli = path.join(OUT, 'ugc-alt.mp4');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', ana, '-vf', vf + ',format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'copy', altli], { stdio: 'inherit' });
    // 5) kapanış kartı: logo + alan adı (2,5 sn, sessiz)
    const kart = path.join(kd, 'kart.mp4'), logo = path.join(kd, 'logo.png');
    let logoVar = false;
    if (sc.logo) { try { logoVar = await indirDosya(String(sc.logo), logo); } catch (e) { log('Logo indirilemedi:', e.message); } }
    const alan = path.join(kd, 'alan.txt'); fs.writeFileSync(alan, String(sc.alan || 'otokiyas.tr'));
    const kartArgs = ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${DZR.zemin}:s=${DZ.W}x${DZ.H}:r=30:d=2.5`, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'];
    let kfc = `[0:v]drawtext=fontfile='${font}':textfile='${alan}':fontsize=78:fontcolor=white:x=(w-text_w)/2:y=h*0.58[a]`;
    if (logoVar) { kartArgs.push('-i', logo); kfc = `[2:v]scale=560:-1[lg];[0:v][lg]overlay=(W-w)/2:H*0.36[b];[b]drawtext=fontfile='${font}':textfile='${alan}':fontsize=78:fontcolor=white:x=(w-text_w)/2:y=h*0.58[a]`; }
    kfc += `;[a]drawbox=x=(iw-220)/2:y=ih*0.58+120:w=220:h=8:color=${DZR.vurgu}:t=fill,fade=t=in:st=0:d=0.3,format=yuv420p[v]`;
    execFileSync('ffmpeg', [...kartArgs, '-filter_complex', kfc, '-map', '[v]', '-map', '1:a', '-t', '2.5', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', kart], { stdio: 'inherit' });
    // 6) birleştir + kapak + yükle
    const out = path.join(OUT, 'ugc.mp4');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', altli, '-i', kart, '-filter_complex', '[0:v][0:a][1:v][1:a]concat=n=2:v=1:a=1[v][a]', '-map', '[v]', '-map', '[a]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', out], { stdio: 'inherit' });
    const kapak = path.join(OUT, 'kapak.jpg');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '1.0', '-i', out, '-frames:v', '1', '-q:v', '3', kapak]);
    log('Video:', out, (fs.statSync(out).size / 1048576).toFixed(1) + ' MB', '·', (t + 2.5).toFixed(1), 'sn');
    if (TEST) return;
    await videoYukle(sc, out, kapak, ISTEK);
    log('UGC canlandırma tamam: içerik #' + sc.id);
  } catch (e) {
    if (ADMIN && !TEST && !(e instanceof EveBirak) && !(e instanceof Erisilemedi)) await api('durum', { method: 'POST', body: new URLSearchParams({ state: 'hata', error: String(e.message).slice(0, 300) }) }).catch(() => {});
    throw e;
  }
}

/** Birleştir, kapak çıkar, panele yükle */
async function denizBitir(sc, ekran, yuz, ses, dur, el, parts, caption, istek, pano) {
  dzMarka(sc);
  const api = (islem, init) => getir(`${ADMIN}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}&islem=${islem}`, init);
  if (pano) {
    const kartlar = parts.filter(p => p.pano && p.pano.deger).map(p => ({ t: p.t, deger: String(p.pano.deger).slice(0, 18), etiket: String(p.pano.etiket || '').slice(0, 34) }));
    // stil: "ugc" (Deniz tam ekran, veriler sticker olarak; varsayılan) ya da "tahta" (sunum tahtası)
    yuz = pano.stil === 'tahta' ? panoCiz(yuz, dur, kartlar, pano.baslik, pano.alt) : ugcKartlar(yuz, dur, kartlar);
  }
  const out = denizBirlestir(ekran, yuz, ses, dur, path.join(OUT, 'deniz.mp4'), el);
  const kapak = path.join(OUT, 'kapak.jpg');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '1.0', '-i', out, '-frames:v', '1', '-q:v', '3', kapak]);
  fs.writeFileSync(path.join(OUT, 'deniz-metin.txt'), parts.map(p => `${p.t.toFixed(1)} sn: ${p.text}`).join('\n') + '\n\n--- Açıklama ---\n' + caption);
  log('Birleştirme bitti. Video:', out, (fs.statSync(out).size / 1048576).toFixed(1), 'MB');
  if (TEST) { log('DENIZ_TEST: yükleme atlandı'); return; }
  await videoYukle(sc, out, kapak, istek);
  log((/^(\S+) anlatıyor:/.exec(String(sc.title || '')) || [, 'Deniz'])[1] + ' anlatıyor tamam: içerik #' + sc.id);
}

/** Deniz'in fotoğrafındaki arka planı plaj fotoğrafıyla değiştir (rembg, ücretsiz; bir kez kurulur) → sahne.png */
function sahneKur(ref, arka, out) {
  const py = path.join(os.homedir(), '.cache', 'hd-rembg', 'bin', 'python');
  if (!fs.existsSync(py)) {
    log('Arka plan aracı (rembg) kuruluyor…');
    execFileSync('bash', ['-c', `python3 -m venv "${path.dirname(path.dirname(py))}" && "${py}" -m pip install -q rembg onnxruntime pillow`], { stdio: 'inherit', timeout: 15 * 60000 });
  }
  execFileSync(py, [new URL('./deniz/arka.py', import.meta.url).pathname, ref, arka, out], { stdio: 'inherit', timeout: 15 * 60000, env: { ...process.env, U2NET_HOME: path.join(os.homedir(), '.cache', 'hd-rembg', 'model') } });
  log('Sahne: Deniz plaj fotoğrafının önünde');
  return out;
}

// "yuz" aşaması (GitHub sunucusu): deniz-ara/ içindeki ses ve fotoğraftan SadTalker ile yüz videosu → deniz-ara/yuz.mp4
async function denizYuzAsamasi() {
  const ara = path.join(OUT, 'deniz-ara'), d = JSON.parse(fs.readFileSync(path.join(ara, 'durum.json'), 'utf8'));
  log('Deniz yüz videosu üretiliyor:', d.sc.title, '·', d.dur.toFixed(1), 'sn');
  const m = String(process.env.DENIZ_PARCA || '').match(/^(\d+)\/(\d+)$/);
  let ref = path.join(ara, d.ref);
  if (d.arka && fs.existsSync(path.join(ara, d.arka))) {
    try { ref = sahneKur(ref, path.join(ara, d.arka), path.join(ara, 'sahne.png')); } catch (e) { log('Arka plan değiştirilemedi, fotoğraf olduğu gibi:', e.message); }
  }
  const yuz = await yerelAvatar(ref, path.join(ara, 'ses.wav'), d.parts, d.dur, m ? { k: Number(m[1]), n: Number(m[2]) } : null);
  if (yuz) fs.copyFileSync(yuz, path.join(ara, 'yuz.mp4'));
}
// "bitir" aşaması: deniz-ara/ (kayıt, ses, yüz) → birleştir ve panele yükle
async function denizBitirAsamasi() {
  const ara = path.join(OUT, 'deniz-ara'), d = JSON.parse(fs.readFileSync(path.join(ara, 'durum.json'), 'utf8'));
  if (!fs.existsSync(path.join(ara, 'yuz.mp4'))) {
    // paralel işlerin parçalarından yüz videosunu kur
    const js = fs.readdirSync(ara).filter(f => /^parca-\d+\.json$/.test(f));
    if (!js.length) throw new Error('Yüz videosu yok');
    const img = path.join(OUT, 'deniz-yerel.png');
    const taban = fs.existsSync(path.join(ara, 'sahne.png')) ? path.join(ara, 'sahne.png') : path.join(ara, d.ref);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', taban, '-vf', 'scale=720:-2', img]);
    const kumeler = js.map(f => ({ clip: path.join(ara, f.replace('.json', '.mp4')), dilim: JSON.parse(fs.readFileSync(path.join(ara, f), 'utf8')).dilim }));
    const eksik = kumeler.filter(k => k.dilim.length && !fs.existsSync(k.clip));
    if (eksik.length) throw new Error('Eksik yüz parçası: ' + eksik.map(k => path.basename(k.clip)).join(', '));
    fs.copyFileSync(yuzBirlestir(img, d.dur, kumeler), path.join(ara, 'yuz.mp4'));
  }
  const el = d.el && fs.existsSync(path.join(ara, 'el.png')) ? { file: path.join(ara, 'el.png'), ...d.el } : null;
  if (!ISTEK && !TEST) throw new Error('İstek kodu yok (ISTEK)');
  const sc = TEST ? d.sc : await scenario();
  if (Number(sc.id) !== Number(d.sc.id)) throw new Error(`İstek başka içeriğe ait (#${sc.id} ≠ #${d.sc.id})`);
  d.sc = sc;
  try { await denizBitir(sc, path.join(ara, 'ekran.mp4'), path.join(ara, 'yuz.mp4'), path.join(ara, 'ses.wav'), d.dur, el, d.parts, d.caption, ISTEK, d.pano || null); }
  catch (e) {
    if (!agHatasi(e) && d.sc.t) await fetch(`${ADMIN}/ig/uretim-api.php?id=${d.sc.id}&t=${d.sc.t}&islem=durum`, { method: 'POST', body: new URLSearchParams({ state: 'hata', error: String(e.message || e).slice(0, 280) }) }).catch(() => {});
    throw e;
  }
}
if (process.env.DENIZ_ASAMA === 'yuz') { await denizYuzAsamasi(); process.exit(0); }
if (process.env.DENIZ_ASAMA === 'bitir') {
  try { await denizBitirAsamasi(); process.exit(0); }
  catch (e) { console.error(`::error::${e.message}`); process.exit(1); }
}

// yerel deneme: YEREL_DENE=ayar.json ({img, wav, parts, dur}) → yalnızca ücretsiz yüz videosu
if (process.env.YEREL_DENE) { const j = JSON.parse(fs.readFileSync(process.env.YEREL_DENE, 'utf8')); fs.mkdirSync(OUT, { recursive: true }); log(await yerelAvatar(j.img, j.wav, j.parts, j.dur)); process.exit(0); }
try {
  const sc0 = await scenario();
  if (sc0.tur === 'uret') { await uret(sc0); process.exit(0); }
  if (sc0.tur === 'kodla') { await kodlaUret(sc0); process.exit(0); }
  if (sc0.tur === 'kart') { await kartUret(sc0); process.exit(0); }
  if (sc0.tur === 'remix') { await remix(sc0); process.exit(0); }
  if (['deniz', 'ege', 'klip', 'ugc', 'ugc3'].includes(sc0.tur) && sc0.site && typeof sc0.site === 'object') {   // sitenin görünüm profili (panelden): anlatıcılı türlerde de
    P = Object.assign({}, PROFIL, sc0.site, { sel: Object.assign({}, sc0.site.sel || PROFIL.sel), outro: Object.assign({}, PROFIL.outro, sc0.site.outro || {}) });
    if (sc0.site.url) BASE_URL = String(sc0.site.url).replace(/\/+$/, '');
  }
  if (sc0.tur === 'klip') { await klipUret(sc0); process.exit(0); }
  if (sc0.tur === 'deniz') { await denizUret(sc0); process.exit(0); }
  if (sc0.tur === 'ege') { await egeUret(sc0); process.exit(0); }
  if (sc0.tur === 'ugc') { await ugcUret(sc0); process.exit(0); }
  if (sc0.tur === 'ugc3') { await ugc3Uret(sc0); process.exit(0); }
  const sc = sc0;
  if (sc.site && typeof sc.site === 'object') {   // sitenin görünüm profili (panelden)
    P = Object.assign({}, PROFIL, sc.site, { sel: Object.assign({}, sc.site.sel || PROFIL.sel), outro: Object.assign({}, PROFIL.outro, sc.site.outro || {}) });
    if (sc.site.url) BASE_URL = String(sc.site.url).replace(/\/+$/, '');
  }
  log('Senaryo:', sc.title, '·', sc.path, '·', (sc.steps || []).length, 'adım');
  const rec = await record(sc);
  const silent = encode(rec, `${sc.date || GUN}-kayit.mp4`);
  fs.rmSync(path.join(OUT, 'kare'), { recursive: true, force: true });
  let file = silent;
  try { file = await narrate(rec, silent, sc); }
  catch (e) { log('Seslendirme yapılamadı, sessiz video yükleniyor:', e.message); }
  log('Video:', file, (fs.statSync(file).size / 1048576).toFixed(1), 'MB');
  await upload(file, sc, silent);
} catch (e) {
  if (e instanceof EveBirak) { console.log(`::notice title=Evdeki bilgisayara bırakıldı::${e.message}`); process.exit(1); }
  if (e instanceof Erisilemedi || agHatasi(e)) {
    // kod hatası değil, sunucu GitHub'ın makinesine o an kapalı: kayıt sonraki çalışmaya kalır
    console.log(`::error title=Sunucu GitHub'a kapalı, video çekilemedi::${String(e.message || e).slice(0, 300)} — kod hatası değil; hadidenize.com bu makineden açılmıyor (Natro güvenlik duvarı/bot koruması ya da site kapalı).`);
    if (ISTEK && ADMIN && TOKEN) {
      const fd = new FormData(); fd.append('istek', ISTEK); fd.append('mesaj', ('Ertelendi: ' + String(e.message || e)).slice(0, 280));
      await fetch(`${ADMIN}/ig/kayit-api.php?islem=hata`, { method: 'POST', headers: { 'X-Token': TOKEN.trim() }, body: fd, signal: AbortSignal.timeout(20000) }).catch(() => {});
    }
    process.exit(1);   // sessiz kalmasın: o günün videosu çekilmedi, mail gelsin
  }
  // panelde "hata" olarak görünsün
  if (ISTEK && ADMIN && TOKEN) {
    const fd = new FormData(); fd.append('istek', ISTEK); fd.append('mesaj', String(e.message || e).slice(0, 280));
    await fetch(`${ADMIN}/ig/kayit-api.php?islem=hata`, { method: 'POST', headers: { 'X-Token': TOKEN.trim() }, body: fd }).catch(() => {});
  }
  throw e;
}
