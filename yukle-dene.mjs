// Teşhis: evdeki bilgisayardan otokiyas paneline deneme yüklemeleri (kayit-api ?islem=dene; dosya sunucuda saklanmaz).
// 1. aşama: boyut. 2. aşama: aynı boyutta içerik/alan/adres farkları (rastgele veri, ffmpeg videosu, gerçek Kaan videosu).
// Günlüğe yalnızca boyutlar ve sonuçlar yazılır.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const ADMIN = (process.env.HD_ADMIN || '').replace(/\/+$/, ''), TOKEN = (process.env.HD_TOKEN || '').trim();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const MB = 1048576;
async function istek(url, fd) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'X-Token': TOKEN }, body: fd, signal: AbortSignal.timeout(240000) });
    const txt = await r.text();
    return `HTTP ${r.status} (${((Date.now() - t0) / 1000).toFixed(1)} sn): ${txt.replace(/\s+/g, ' ').replace(/"t":"[^"]*"/g, '').slice(0, 260)}`;
  } catch (e) { return `bağlantı: ${e.cause?.code || e.message} (${((Date.now() - t0) / 1000).toFixed(1)} sn)`; }
}
const dene = `${ADMIN}/ig/kayit-api.php?islem=dene`, uret = `${ADMIN}/ig/kayit-api.php?islem=uret&alt=yukle&id=0`;
const fd = (alanlar) => { const f = new FormData(); for (const [k, v, ad, tip] of alanlar) v instanceof Buffer ? f.append(k, new Blob([v], { type: tip }), ad) : f.append(k, v); return f; };

const sleep = ms => new Promise(r => setTimeout(r, ms));
// ham gövde denetimi: octet-stream gövde sunucuya ulaşıyor mu (multipart'a karşı), hangi sunucu/PHP cevap veriyor
if (process.env.HAM_DENE === '1') {
  const { execFileSync } = await import('node:child_process');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=30:d=6', '-f', 'lavfi', '-i', 'sine=d=6', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', '/tmp/hamdene.mp4']);
  const mp4 = fs.readFileSync('/tmp/hamdene.mp4').subarray(0, 1572864);
  const xor = Buffer.from(mp4.map(b => b ^ 0x5a));
  const govde = { sifir: Buffer.alloc(1572864, 7), mp4, xor };
  for (let i = 1; i <= 3; i++) {
    for (const yol of ['ham:sifir', 'ham:mp4', 'ham:xor', 'multipart:mp4']) {
      const [tip, ad] = yol.split(':'); const buf = govde[ad];
      const t0 = Date.now();
      try {
        const init = tip === 'ham' ? { method: 'POST', headers: { 'X-Token': TOKEN, 'Content-Type': 'application/octet-stream' }, body: buf }
          : (() => { const f = new FormData(); f.append('parca', new Blob([buf]), 'p.bin'); return { method: 'POST', headers: { 'X-Token': TOKEN }, body: f }; })();
        const r = await fetch(`${ADMIN}/ig/uretim-api.php?islem=dene`, { ...init, signal: AbortSignal.timeout(60000) });
        log(`${i}. ${yol}: HTTP ${r.status} (${((Date.now() - t0) / 1000).toFixed(1)} sn) ${(await r.text()).slice(0, 400)}`);
      } catch (e) { log(`${i}. ${yol}: hata ${e.message} / ${e.cause?.code || ''} ${e.cause?.message || ''}`); }
    }
    await sleep(5000);
  }
  process.exit(0);
}
// video denetimi: UGC/Kaan hazır videolarının süresi (tekrarlanan parçalı yükleme videoyu uzatır) + istenirse bir içeriği yeniden birleştir
if (process.env.YAYIN_DURUM === '1' && process.env.PLANLA) {   // yeniden planlama
  const r = await fetch(`${ADMIN}/ig/kayit-api.php?islem=yeniden_planla&plan=${encodeURIComponent(process.env.PLANLA)}`, { headers: { 'X-Token': TOKEN }, signal: AbortSignal.timeout(120000) });
  const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
  log('Yeniden planlama:', j.ok ? j.sonuc.join(' | ') : j.error);
}
if (process.env.UGC_ORNEK && process.env.UGC_ORNEK.startsWith('uret:')) {
  const r = await fetch(`${ADMIN}/ig/kayit-api.php?islem=uret_zorla&id=${parseInt(process.env.UGC_ORNEK.slice(5), 10)}`, { headers: { 'X-Token': TOKEN }, signal: AbortSignal.timeout(60000) });
  const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status })); log('Yeniden üretim:', j.ok ? `#${j.id} ${j.baslik} (${j.tarih})` : j.error); process.exit(0);
}
if (process.env.UGC_ORNEK && process.env.UGC_ORNEK.startsWith('iptal:')) {   // içerik iptali + sırada kontrolü
  const id = parseInt(process.env.UGC_ORNEK.slice(6), 10);
  const g = async q => { const r = await fetch(`${ADMIN}/ig/kayit-api.php?${q}`, { headers: { 'X-Token': TOKEN }, signal: AbortSignal.timeout(150000) }); const t = await r.text(); try { return JSON.parse(t); } catch (e) { return { ok: false, error: 'HTTP ' + r.status + ' ' + t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200) }; } };
  const a = await g(`islem=icerik_iptal&id=${id}`);
  log('İptal:', a.ok ? `#${a.id} ${a.baslik} → durum ${a.durum} (önceki yer ${a.onceki_tarih}); silinen dosyalar: ${a.silinen.length ? a.silinen.join(', ') : 'yok'}` : a.error);
  const s = await g('islem=ugc_sirada');
  log('Sırada ucu:', s.ok ? (s.video ? `#${s.video.id} ${s.video.baslik} · alınan [${s.video.alinan}] · eksik [${s.video.eksik}]` : 'sırada video yok') : s.error);
  log(`#${id} sırada mı: ${s.video && Number(s.video.id) === id ? 'EVET (sorun)' : 'hayır'}`);
  process.exit(0);
}
if (process.env.UGC_ORNEK === 'kmytest') {   // KMY panel ucu sınaması: yalnızca biçim ve sayılar (kişisel veri ve anahtar yok)
  const r = await fetch(`${ADMIN}/ig/kayit-api.php?islem=kmy_test`, { headers: { 'X-Token': TOKEN }, signal: AbortSignal.timeout(240000) });
  const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
  log(JSON.stringify(j, null, 1));
  process.exit(0);
}
if (process.env.UGC_ORNEK && /^(duzelt|uygula|yarin)/.test(process.env.UGC_ORNEK)) {   // duzelt=<plan> (kuru), uygula=<plan>, yarin
  const v = process.env.UGC_ORNEK, g = async q => { const r = await fetch(`${ADMIN}/ig/kayit-api.php?${q}`, { headers: { 'X-Token': TOKEN }, signal: AbortSignal.timeout(240000) }); return r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status })); };
  if (v !== 'yarin') {
    const j = await g(`islem=duzelt&plan=${encodeURIComponent(v.replace(/^(duzelt|uygula)=/, ''))}${v.startsWith('uygula=') ? '&uygula=1' : ''}`);
    if (!j.ok) log('Düzeltme:', j.error); else for (const x of j.sonuc) log(`${j.uygula ? 'UYGULANDI' : 'PLAN'} #${x.id} ${x.islem} · ${x.baslik || ''} · ${x.once || ''} ${x.status || ''} · video ${x.video ? 'var' : 'yok'}${x.sonuc ? ' → ' + x.sonuc : ''}${x.sonra ? ' → ' + x.sonra : ''}`);
  }
  const y = await g('islem=yarin');
  if (y.ok) { for (const x of y.yarin) log(`Yarın #${x.slot} #${x.id} ${x.tur} · ${x.status} · video ${x.video ? 'HAZIR' : 'yok'}${x.pub ? ' · yayın ' + x.pub : ''} · ${x.baslik}`); log(`Yarın: ${y.yarin.filter(x => x.video).length} hazır, ${y.yarin.filter(x => !x.video).length} hazır değil`); log('Son yedek:', JSON.stringify(y.son_yedek)); log('Veri kapsamı:', JSON.stringify(y.kapsam)); }
  process.exit(0);
}
if (process.env.UGC_ORNEK && /^v17(ornek|onizle)=/.test(process.env.UGC_ORNEK)) {   // viral formül 2: senaryo örnekleri / kurgu 2 önizleme render'ı
  const [k, v] = process.env.UGC_ORNEK.split('=');
  const q = k === 'v17ornek' ? `islem=v17_ornek&ids=${encodeURIComponent(v)}` : `islem=v17_onizle&id=${encodeURIComponent(v)}`;
  const r = await fetch(`${ADMIN}/ig/kayit-api.php?${q}`, { headers: { 'X-Token': TOKEN }, signal: AbortSignal.timeout(420000) });
  const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
  if (!j.ok) { log('v17:', j.error); process.exit(1); }
  const yaz = (o, ad) => { if (o.hata) { log(`${ad}: HATA ${o.hata}`); return; }
    log(`===== ${ad} · ${o.kisi} · sayfalar: ${(o.sayfalar || []).join(' → ')}`);
    (o.cumleler || []).forEach((c, i) => log(`KLİP ${i + 1} (${o.kelime[i]} kelime): ${c}`));
    log('KURGU:', JSON.stringify(o.kurgu));
    log('AÇIKLAMA:\n' + o.aciklama + '\n' + (o.hashtags || []).join(' '));
    if ((o.kalan_hata || []).length) log('Kalan uyarı:', o.kalan_hata.join(' | '));
    log('Gerçek sayılar:', (o.sayilar || []).map(s => s.ne + '=' + s.sayi).join('; ')); };
  if (k === 'v17ornek') j.ornekler.forEach(o => yaz(o, `#${o.id} ${o.baslik || ''}`));
  else { log('Önizleme render isteği:', j.istek); yaz(j.ornek, 'önizleme senaryosu'); }
  process.exit(0);
}
if (process.env.UGC_ORNEK === 'teshis') {   // paylaşılmamış UGC'lerin klip durumu (sayılar ve tarihler)
  const r = await fetch(`${ADMIN}/ig/kayit-api.php?islem=ugc_teshis`, { headers: { 'X-Token': TOKEN }, signal: AbortSignal.timeout(120000) });
  const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
  if (!j.ok) { log('UGC teşhisi alınamadı:', j.error); process.exit(1); }
  log(`UGC durum ${j.durum} · sırada #${j.sirada} · son klip dosyası ${j.son_klip_dosyasi} · yardımcının son sorusu ${j.son_sirada_cagrisi}`);
  for (const x of j.ugc) log(`#${x.id} ${x.tarih} ${x.status} · senaryo ${x.senaryo ? 'var (v' + x.surum + ')' : 'yok'} · klip ${x.gelen.length}/${x.klip}${x.red.length ? ' red[' + x.red + ']' : ''} · gemini ${x.gemini} · son klip ${x.son_klip || '-'} · video ${x.video ? 'var' : 'yok'} · üretim ${x.uret || '-'} ${x.uret_at || ''}${x.uret_hata ? ' (' + x.uret_hata + ')' : ''} · ${x.baslik}`);
  process.exit(0);
}
if (process.env.UGC_ORNEK === 'modeller') {
  const r = await fetch(`${ADMIN}/ig/kayit-api.php?islem=gemini_modeller`, { headers: { 'X-Token': TOKEN }, signal: AbortSignal.timeout(240000) });
  const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
  log('Varsayılan:', j.varsayilan); for (const [m, d] of Object.entries(j.test || {})) log(' ', m, '→', d); if (!j.ok) log(j.error);
  process.exit(0);
}
if (process.env.UGC_ORNEK) {   // v16 senaryo örnekleri (kaydetmez)
  const r = await fetch(`${ADMIN}/ig/kayit-api.php?islem=ugc_ornek&ids=${encodeURIComponent(process.env.UGC_ORNEK === '1' ? '' : process.env.UGC_ORNEK)}`, { headers: { 'X-Token': TOKEN }, signal: AbortSignal.timeout(300000) });
  const tx = await r.text(); let j; try { j = JSON.parse(tx); } catch (e) { j = { ok: false, error: 'HTTP ' + r.status + ' ' + tx.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300) }; }
  if (!j.ok) log('Örnek alınamadı:', j.error || j.mesaj || JSON.stringify(j).slice(0, 300));
  for (const x of (j.ornekler || [])) {
    if (x.hata) { log(`#${x.id} hata: ${x.hata}`); continue; }
    log(`#${x.id} · anlatan ${x.kisi} · sayfalar: ${x.sayfalar.join(' + ')} · kelime ${x.kelime.join('/')}${x.kalan_hata.length ? ' · kalan: ' + x.kalan_hata.join('; ') : ''}`);
    x.cumleler.forEach((c, i) => log(`  ${['Klip 1', 'Orta', 'Klip 3'][i]}: ${c}`));
  }
  process.exit(0);
}
if (process.env.YAYIN_DURUM === '1') {   // paylaşım takvimi ve Instagram yayın durumu (salt okuma)
  const r = await fetch(`${ADMIN}/ig/kayit-api.php?islem=yayin_durum&test=1&ileri=7&geri=${encodeURIComponent(process.env.YAYIN_GERI || '14')}`, { headers: { 'X-Token': TOKEN }, signal: AbortSignal.timeout(120000) });
  const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
  if (!j.ok) { log('Yayın durumu alınamadı:', j.error); process.exit(1); }
  log('Şimdi:', j.simdi, '· test:', j.test, '· ayar:', JSON.stringify(j.ayar).slice(0, 900));
  const kontrol = (process.env.PLANLA || '').split(',').map(p => parseInt(p, 10)).filter(Boolean);
  if (kontrol.length) {
    const { execFileSync } = await import('node:child_process');
    const fs = await import('node:fs');
    for (const id of kontrol) {
      const x = j.icerik.find(i => i.id === id);
      if (!x || !x.video_url) { log(`Video denetimi #${id}: video adresi yok`); continue; }
      try {
        const u = x.video_url.startsWith('http') ? x.video_url : ADMIN + '/' + x.video_url.replace(/^\/+/, '');
        const r2 = await fetch(u, { signal: AbortSignal.timeout(120000) });
        const b = Buffer.from(await r2.arrayBuffer());
        const f = `/tmp/denet-${id}.mp4`; fs.writeFileSync(f, b);
        const pr = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height', '-of', 'json', f]).toString());
        const v = pr.streams.find(s => s.codec_type === 'video'), a = pr.streams.find(s => s.codec_type === 'audio');
        const hata = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
        const sure = (+pr.format.duration).toFixed(1);
        const sorun = [r2.status !== 200 && 'HTTP ' + r2.status, !v && 'görüntü yok', !a && 'ses yok', v && (v.width !== 1080 || v.height !== 1920) && `boyut ${v.width}x${v.height}`, (+sure < 5 || +sure > 90) && 'süre ' + sure, hata && 'çözme hatası'].filter(Boolean);
        log(`Video denetimi #${id}: ${(b.length / 1048576).toFixed(1)} MB, ${sure} sn, ${v ? v.codec_name + ' ' + v.width + 'x' + v.height : '-'}, ses ${a ? a.codec_name : '-'} → ${sorun.length ? 'SORUN: ' + sorun.join(', ') : 'sağlam'}`);
      } catch (e) { log(`Video denetimi #${id}: hata ${String(e.message).slice(0, 200)}`); }
    }
  }
  for (const x of j.icerik) log(`${x.tarih} #${x.slot} #${x.id} ${x.tur} · ${x.status} · video ${x.video ? 'var' : 'yok'}${x.uret ? ' · üretim ' + x.uret : ''}${x.uret_hata ? ' (' + x.uret_hata + ')' : ''} · yayın ${x.pub || '-'}${x.pub_at ? ' ' + x.pub_at : ''}${x.pub_hata ? ' (' + x.pub_hata + ')' : ''}${x.depo ? ' · depo' : ''} · ${x.baslik}`);
  process.exit(0);
}
if (process.env.VIDEO_DENETIM === '1' || process.env.YENIDEN_BIRLESTIR) {
  const { execFileSync } = await import('node:child_process');
  const api = async (q) => { const r = await fetch(`${ADMIN}/ig/kayit-api.php?${q}`, { headers: { 'X-Token': TOKEN }, signal: AbortSignal.timeout(120000) }); return r.json(); };
  for (const id of String(process.env.YENIDEN_BIRLESTIR || '').split(',').map(x => x.trim()).filter(Boolean)) {
    const j = await api(`islem=yeniden_birlestir&id=${encodeURIComponent(id)}`);
    log(`Yeniden birleştir #${id}:`, j.ok ? `${j.durum}; klipler [${(j.klipler || []).join(',')}]; Instagram'da paylaşıldı mı: ${j.paylasildi ? 'EVET ' + (j.ig || '') : 'hayır'}` : j.error);
  }
  if (process.env.VIDEO_DENETIM === '1') {
    const j = await api('islem=video_liste');
    if (!j.ok) { log('Video listesi alınamadı:', j.error); process.exit(1); }
    const sinir = { ugc: 46, kaan: 62 };
    let uzun = 0;
    for (const v of j.videolar) {
      let sn = null;
      try { sn = Number(String(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', v.url], { timeout: 60000 })).trim()); } catch (e) { sn = null; }
      const fazla = sn !== null && sn > sinir[v.tur];
      if (fazla) uzun++;
      log(`${fazla ? 'UZUN ' : '     '}#${v.id} ${v.tur} ${sn === null ? '?' : sn.toFixed(1) + ' sn'} · ${v.tarih} · ${v.status}${v.pub ? '/' + v.pub : ''} · ${v.baslik}${v.ig ? ' · ' + v.ig : ''}`);
    }
    log(`Denetlenen video: ${j.videolar.length}, beklenenden uzun: ${uzun} (sınır UGC ${sinir.ugc} sn, Kaan ${sinir.kaan} sn)`);
  }
  process.exit(0);
}
// sayfa denetimi: yeni/değişen site sayfaları açılıyor mu, başlıkları ne (salt okuma)
if (process.env.SAYFA_DENE === '1') {
  const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  const yollar = String(process.env.SAYFA_YOLLAR || '').split(',').map(s => s.trim()).filter(Boolean);
  for (const y of yollar) {
    try {
      const r = await fetch('https://otokiyas.tr' + y, { headers: { 'User-Agent': UA, 'Accept-Language': 'tr-TR' }, redirect: 'manual', signal: AbortSignal.timeout(60000) });
      const t = await r.text();
      const bas = (t.match(/<title>([^<]*)<\/title>/i) || [])[1] || '';
      const ac = (t.match(/<meta name="description" content="([^"]*)"/i) || [])[1] || '';
      const ek = ['hangi rakibiyle', 'hakkında yazılar', 'Yazıda geçen araçlar', 'Kısa cevap', 'karsilastirmalar/', '<loc>'].map(k => `${k}:${t.split(k).length - 1}`).join(' ');
      log(`${y} → HTTP ${r.status}${r.headers.get('location') ? ' → ' + r.headers.get('location') : ''} · ${t.length} bayt\n    başlık: ${bas.trim()}\n    açıklama: ${ac.slice(0, 170)}\n    ${ek}`);
    } catch (e) { log(`${y} → hata: ${e.message}`); }
  }
  process.exit(0);
}
// önizleme: sıradaki UGC videosunun klip senaryosu
if (process.env.UGC_ONIZLE === '1') {
  const r = await fetch(`${ADMIN}/ig/kayit-api.php?islem=ugc_onizle`, { headers: { 'X-Token': TOKEN }, signal: AbortSignal.timeout(200000) });
  const j = await r.json().catch(async () => ({ ok: false, error: 'HTTP ' + r.status }));
  if (!j.ok || !j.video) { log('UGC önizleme:', JSON.stringify(j).slice(0, 3000)); process.exit(j.ok ? 0 : 1); }
  log(`UGC önizleme: #${j.video.id} ${j.video.baslik} · özellikler: ${(j.video.ozellikler || []).join(', ')}`);
  if (j.tick) log('UGC planlama:', j.tick);
  if (j.video.eksik) log(`UGC sırada: #${j.video.id} · tarih ${j.video.tarih} · alınan [${(j.video.alinan || []).join(',')}] · eksik [${j.video.eksik.join(',')}]` + (Object.keys(j.video.reddedilen || {}).length ? ' · reddedilen: ' + JSON.stringify(j.video.reddedilen) : ''));
  j.video.cumleler.forEach((c, i) => log(`CÜMLE ${i + 1} (${c.split(/\s+/).filter(Boolean).length} kelime): ${c}`));
  (j.video.orta || []).forEach((c, i) => log(`ORTA ${i + 1}. sayfa (${c.split(/\s+/).filter(Boolean).length} kelime): ${c}`));
  (j.video.sayfalar || []).forEach((s, i) => log(`SAYFA ${i + 1}: ${s}`));
  j.video.klipler.forEach((k, i) => log(`PROMPT ${i + 1}: ${String(k).replace(/\n/g, ' ⏎ ')}`));
  process.exit(0);
}
// kurtarma: yüklenemeyen hazır videoyu (dene-art) durum.json'daki içeriğe yükle (X-Token'lı kayit-api ?islem=uret yolu)
if (process.env.KURTAR === '1') {
  const ki = String(process.env.KURTAR_ICERIK || '').trim();
  let id = /^\d+$/.test(ki) ? Number(ki) : 0, ad = '';
  if (!id && (ki === 'kaan' || ki === 'ugc')) id = Number((await (await fetch(`${ADMIN}/ig/kayit-api.php?islem=ornek`, { headers: { 'X-Token': TOKEN } })).json())[ki]) || 0;
  if (!id && fs.existsSync('dene-ara/durum.json')) { const d = JSON.parse(fs.readFileSync('dene-ara/durum.json', 'utf8')); id = Number(d.sc.id); ad = d.sc.title; }
  if (!id) { log('Kurtarma: içerik numarası bulunamadı'); process.exit(1); }
  const vs = fs.readdirSync('dene-art').map(f => 'dene-art/' + f);
  const vid = vs.find(f => /deniz\.mp4$/.test(f)) || vs.find(f => f.endsWith('.mp4'));
  log(`Kurtarma: içerik #${id} ${ad}, video ${vid.replace('dene-art/', '')} ${(fs.statSync(vid).size / MB).toFixed(1)} MB`);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '1', '-i', vid, '-frames:v', '1', '-q:v', '3', '/tmp/kurtar-k.jpg']);
  const ap = alt => `${ADMIN}/ig/kayit-api.php?islem=uret&alt=${alt}&id=${id}`;
  const sig = (await (await fetch(ap('imza'), { headers: { 'X-Token': TOKEN } })).json()).sig || '';
  const f = new FormData();
  f.append('video', new Blob([fs.readFileSync(vid)], { type: 'video/mp4' }), 'deniz.mp4');
  f.append('kapak', new Blob([fs.readFileSync('/tmp/kurtar-k.jpg')], { type: 'image/jpeg' }), 'kapak.jpg');
  f.append('ext', 'mp4'); f.append('audio', '1'); f.append('sig', sig);
  const r = await fetch(ap('yukle'), { method: 'POST', headers: { 'X-Token': TOKEN }, body: f, signal: AbortSignal.timeout(300000) });
  const txt = await r.text();
  log(`Kurtarma sonucu: HTTP ${r.status} ${txt.replace(/\s+/g, ' ').slice(0, 300)}`);
  process.exit(/"ok":true/.test(txt) ? 0 : 1);
}
const rastgele = crypto.randomBytes(6 * MB);
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=30:d=12', '-f', 'lavfi', '-i', 'sine=f=440:d=12', '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', '4M', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', '/tmp/dene-ff.mp4']);
const ff = fs.readFileSync('/tmp/dene-ff.mp4');
const kaanYol = ['dene-art/deniz.mp4', ...(fs.existsSync('dene-art') ? fs.readdirSync('dene-art').map(f => 'dene-art/' + f) : [])].find(f => fs.existsSync(f) && f.endsWith('.mp4'));
const kaan = kaanYol ? fs.readFileSync(kaanYol) : null;
execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '1', '-i', '/tmp/dene-ff.mp4', '-frames:v', '1', '/tmp/dene-k.jpg']);
const kapak = fs.readFileSync('/tmp/dene-k.jpg');
log(`ffmpeg videosu ${(ff.length / MB).toFixed(1)} MB; gerçek Kaan videosu ${kaan ? (kaan.length / MB).toFixed(1) + ' MB' : 'yok'}`);

const u1 = `${ADMIN}/ig/uretim-api.php?islem=dene`, u2 = `${ADMIN}/ig/uretim-api.php?id=123&t=${'a1b2c3d4'.repeat(8)}&islem=dene`;
const tam = k => [['video', k, 'deniz.mp4', 'video/mp4'], ['kapak', kapak, 'kapak.jpg', 'image/jpeg'], ['ext', 'mp4'], ['audio', '1'], ['sig', 'x']];
const testler = [
  ...(kaan ? [
    ['A Kaan videosu tam form → kayit-api dene', dene, tam(kaan)],
    ['B Kaan videosu tam form → uretim-api dene', u1, tam(kaan)],
    ['C Kaan videosu tam form → uretim-api dene (id+t)', u2, tam(kaan)],
    ['D Kaan videosunun 1.5 MB parçası → uretim-api dene (id+t)', u2, [['n', '0'], ['parca', kaan.subarray(0, 1.5 * MB), 'parca.bin', 'application/octet-stream']]],
    ['E küçük 30 KB → uretim-api dene (id+t)', u2, [['f', crypto.randomBytes(30000), 'a.bin', 'application/octet-stream']]],
  ] : []),
  ['F ffmpeg videosu tam form → uretim-api dene', u1, tam(ff)],
];
const eski = [
  ['1 rastgele 6 MB, alan f → dene', dene, [['f', rastgele, 'dene.mp4', 'video/mp4']]],
  ['2 ffmpeg videosu, alan f → dene', dene, [['f', ff, 'dene.mp4', 'video/mp4']]],
  ...(kaan ? [
    ['3 Kaan videosu, alan f → dene', dene, [['f', kaan, 'dene.mp4', 'video/mp4']]],
    ['4 Kaan videosu, video+kapak+alanlar → dene', dene, [['video', kaan, 'deniz.mp4', 'video/mp4'], ['kapak', kapak, 'kapak.jpg', 'image/jpeg'], ['ext', 'mp4'], ['audio', '1'], ['sig', 'x']]],
    ['5 Kaan videosu, video+kapak+alanlar → uret/yukle', uret, [['video', kaan, 'deniz.mp4', 'video/mp4'], ['kapak', kapak, 'kapak.jpg', 'image/jpeg'], ['ext', 'mp4'], ['audio', '1'], ['sig', 'x']]],
    ['6 Kaan videosunun ilk 1.5 MB\'ı, alan f → dene', dene, [['f', kaan.subarray(0, 1.5 * MB), 'parca.bin', 'application/octet-stream']]],
    ['7 Kaan videosunun 2. 1.5 MB\'ı, alan f → dene', dene, [['f', kaan.subarray(1.5 * MB, 3 * MB), 'parca.bin', 'application/octet-stream']]],
  ] : []),
  ['8 ffmpeg videosu, video+kapak+alanlar → uret/yukle', uret, [['video', ff, 'deniz.mp4', 'video/mp4'], ['kapak', kapak, 'kapak.jpg', 'image/jpeg'], ['ext', 'mp4'], ['audio', '1'], ['sig', 'x']]],
  ['9 rastgele 6 MB, video+alanlar → uret/yukle', uret, [['video', rastgele, 'deniz.mp4', 'video/mp4'], ['ext', 'mp4'], ['audio', '1'], ['sig', 'x']]],
  ['10 rastgele 6 MB, alan f → dene (son kontrol)', dene, [['f', rastgele, 'dene.mp4', 'video/mp4']]],
];
for (const [ad, url, alanlar] of testler) log(ad + ': ' + await istek(url, fd(alanlar)));
log('Ölçüm bitti');
