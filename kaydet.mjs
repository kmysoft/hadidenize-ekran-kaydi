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
import { execFileSync } from 'node:child_process';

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
const AG_HATASI = /timed?[ _-]?out|timeout|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|ERR_CONNECTION|ERR_TIMED_OUT|ERR_NAME|fetch failed|socket hang up|One moment, please|bot koruması/i;
const agHatasi = e => AG_HATASI.test(String(e && (e.message || e)) + ' ' + String(e && e.cause && e.cause.message || ''));
class Erisilemedi extends Error {}
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function scenario() {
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
  const ctx = await browser.newContext({
    viewport: { width: W, height: H }, deviceScaleFactor: DSF, isMobile: true, hasTouch: true, locale: 'tr-TR', timezoneId: 'Europe/Istanbul',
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
  await page.evaluate(([h, b, s]) => window.__hdx.full(`<div class="k">${b}</div><div class="h">${h}</div><div class="s">${s}</div>`), [esc(hook), esc(P.brand), esc(P.sub)]);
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
  const OUTRO = 3.4, TARGET = Math.max(15, Number(sc.sure || process.env.SURE || 48));
  const left = () => TARGET - OUTRO - elapsed();
  // seslendirme için zaman çizelgesi: hangi saniyede ekranda ne var
  const marks = [];
  const mark = ekranda => marks.push({ t: elapsed(), ekranda: String(ekranda).replace(/\s+/g, ' ').trim().slice(0, 400) });
  mark('Giriş kartı, büyük yazı: ' + hook);

  await sleep(2300);                                        // giriş kartı
  await page.evaluate(() => window.__hdx.fullOff());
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
  mark(`Kapanış kartı: ${O.k}, ${O.h}. ${O.p}`);
  await page.evaluate(o => window.__hdx.full(`<div class="k">${o.k}</div><div class="h">${o.h}</div><div class="s">${o.s}</div><div class="p">${o.p}</div>`),
    { k: esc(O.k), h: esc(O.h), s: esc(O.s), p: esc(O.p) });
  await sleep(OUTRO * 1000);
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
  const r = await fetch(`${ADMIN}/ig/kayit-api.php?islem=${islem}`, { method: 'POST', headers: { 'X-Token': TOKEN.trim(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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
    const T = await panelApi('tts', { text });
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
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', inF,
        ...(h264 ? ['-c:v', 'copy'] : ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '20']),
        ...(audio ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'] : ['-an']),
        '-movflags', '+faststart', outF], { stdio: 'inherit' });
      log('Instagram için dönüştürüldü:', probe.trim().replace(/\n/g, ' '), '→', h264 ? 'h264' : 'libx264', audio ? '+ AAC' : '(sessiz)');
      fd.set('video', new Blob([fs.readFileSync(outF)], { type: 'video/mp4' }), 'reels.mp4');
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

try {
  const sc0 = await scenario();
  if (sc0.tur === 'uret') { await uret(sc0); process.exit(0); }
  if (sc0.tur === 'remix') { await remix(sc0); process.exit(0); }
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
