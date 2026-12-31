// otokiyas parçalı video yüklemesi (kaydet.mjs kullanır; test/yukle-test.mjs ile denenir).
// Sunucu tarafı (admin ig/uretim-api.php islem=parca/yukle) idempotent: her parça kendi dosyasına yazılır, tekrar gelen üzerine yazılır;
// birleştirme ancak tüm parçalar gelince ve toplam SHA-256 tutarsa yapılır.
// Her parça sırayla üç yoldan denenir: XOR'lu ham gövde (koruma MP4 baytlarını görmez), düz ham gövde, multipart.
// ÖNEMLİ: fetch gövdesi olarak vbuf'un kendisi ya da görünümü (subarray) asla verilmez — undici gövdenin ArrayBuffer'ını
// devralıp ayırabiliyor (detached), sonraki denemeler boş veriyle gider. Her yol ve her tekrar için parçanın bağımsız kopyası gönderilir.
import fs from 'node:fs';
import { createHash } from 'node:crypto';

/**
 * @param {{id:number|string,t:string}} sc
 * @param {Buffer} vbuf   video (değiştirilmez, gövde yapılmaz)
 * @param {string} kapak  kapak dosyasının yolu
 * @param {string} sig
 * @param {{admin:string, log:Function, sleep:Function, Erisilemedi:Function, baglantiYok:Function, bulut?:boolean, parcaMB?:number, bekle?:number[], sureDk?:number}} ctx
 */
export async function parcaliYukle(sc, vbuf, kapak, sig, ctx) {
  const { admin, log, sleep, Erisilemedi, baglantiYok } = ctx;
  const taban = `${admin}/ig/uretim-api.php?id=${sc.id}&t=${sc.t}`;
  const SON = Date.now() + (ctx.sureDk ?? 18) * 60000;
  const CH = Math.round((ctx.parcaMB ?? 1.5) * 1048576);
  const sha = createHash('sha256').update(vbuf).digest('hex');
  const say = Math.ceil(vbuf.length / CH);
  const bekle = ctx.bekle ?? [0, 30, 90, 240];
  const cevap = async r => { const t = await r.text(); try { return JSON.parse(t); } catch { return { ok: false, error: `HTTP ${r.status}: ${t.slice(0, 120)}` }; } };
  log(`Yükleme başladı: ${(vbuf.length / 1048576).toFixed(1)} MB, ${say} parça × ${(CH / 1048576).toFixed(1)} MB, sha256 ${sha.slice(0, 12)}…`);

  // her çağrıda parçanın bağımsız kopyası (yeni ArrayBuffer); gövde Blob olarak verilir: fetch gövdenin belleğini devralsa bile vbuf etkilenmez
  const kopya = n => Uint8Array.prototype.slice.call(vbuf, n * CH, Math.min(vbuf.length, (n + 1) * CH));
  const gonder = async (n, yol) => {
    const parca = kopya(n);
    const adres = `${taban}&islem=parca&n=${n}&boyut=${parca.length}`;
    if (yol === 'xor') {
      for (let i = 0; i < parca.length; i++) parca[i] ^= 90;   // kopyanın üzerinde (vbuf değişmez)
      return cevap(await fetch(adres + '&x=90', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Blob([parca]), signal: AbortSignal.timeout(120000) }));
    }
    if (yol === 'ham') return cevap(await fetch(adres, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Blob([parca]), signal: AbortSignal.timeout(120000) }));
    const f = new FormData(); f.append('n', String(n)); f.append('parca', new Blob([parca], { type: 'application/octet-stream' }), 'parca.bin');
    return cevap(await fetch(adres, { method: 'POST', body: f, signal: AbortSignal.timeout(120000) }));
  };

  for (let n = 0; n < say; n++) {
    const uzunluk = Math.min(vbuf.length, (n + 1) * CH) - n * CH;
    const psha = createHash('sha256').update(vbuf.subarray(n * CH, n * CH + uzunluk)).digest('hex');
    let gecti = false, son = '';
    for (let d = 0; d < bekle.length && !gecti; d++) {
      if (bekle[d]) {
        if (Date.now() + bekle[d] * 1000 > SON) throw new Error(`Yükleme ${ctx.sureDk ?? 18} dakikada tamamlanamadı (parça ${n}: ${son})`);
        log(`Parça ${n} geçmedi (${son}); ${bekle[d]} sn bekleniyor`); await sleep(bekle[d] * 1000);
      }
      son = '';
      for (const yol of ['xor', 'ham', 'multipart']) {
        try {
          const j = await gonder(n, yol);
          if (j.ok && Number(j.boyut) === uzunluk && (!j.sha256 || j.sha256 === psha)) { gecti = true; break; }
          son = (son ? son + ' | ' : '') + yol + ': ' + (j.ok ? `sunucuda ${j.boyut} bayt / sha ${String(j.sha256 || '').slice(0, 8)}, beklenen ${uzunluk} / ${psha.slice(0, 8)}` : String(j.error || '').slice(0, 160));
        } catch (e) {
          if (baglantiYok(e)) throw new Erisilemedi('Sunucuya bağlantı kurulamıyor (' + String(e.cause?.code || e.message).slice(0, 80) + '); yükleme ev bilgisayarına bırakıldı');
          son = (son ? son + ' | ' : '') + yol + ': ' + String(e.message + (e.cause ? ' (' + (e.cause.code || e.cause.message || '') + ')' : '')).slice(0, 160);
        }
      }
      // bulut makinesinde üç yol da geçmiyorsa beklemek işe yaramıyor: ev bilgisayarına bırak
      if (!gecti && ctx.bulut) throw new Erisilemedi('Bulut makinesinden dosya sunucuya ulaşmıyor (' + son.slice(0, 200) + '); yükleme ev bilgisayarına bırakıldı');
    }
    if (!gecti) throw new Error(`Parça ${n} gönderilemedi: ${son}`);
  }
  log(`Parçalar gönderildi (${say}); kapak ve birleştirme isteniyor`);
  try { await cevap(await fetch(`${taban}&islem=ham&ne=kapak`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Blob([fs.readFileSync(kapak)]), signal: AbortSignal.timeout(60000) })); }
  catch (e) { log('Kapak gönderilemedi (video kapaksız yüklenir):', e.message); }
  const alan = new URLSearchParams({ parcali: '1', parca_sayisi: String(say), sha256: sha, ext: 'mp4', audio: '1', sig });
  for (let d = 1; d <= 3; d++) {
    try {
      const j = await cevap(await fetch(`${taban}&islem=yukle&${alan}`, { method: 'POST', body: alan, signal: AbortSignal.timeout(180000) }));
      log('Panel cevabı:', j.ok ? (j.zaten_var ? 'bu içeriğin aynı videosu zaten var (başarı sayıldı)' : 'video kaydedildi') : String(j.error).slice(0, 200));
      if (j.ok) { log('Video panele yüklendi (parçalı)'); return j; }
      if (/SHA-256|eksik/.test(String(j.error))) throw new Error('Birleştirme reddedildi: ' + j.error);
    } catch (e) {
      if (baglantiYok(e)) throw new Erisilemedi('Sunucuya bağlantı kurulamıyor; yükleme ev bilgisayarına bırakıldı');
      if (/Birleştirme reddedildi/.test(e.message) || d === 3) throw e;
      log('Birleştirme isteği olmadı, tekrar:', e.message);
    }
    await sleep(ctx.bekle ? 0 : 20000);
  }
  throw new Error('Birleştirme isteği 3 denemede de olmadı');
}
