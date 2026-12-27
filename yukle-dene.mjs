// Teşhis: evdeki bilgisayardan otokiyas paneline farklı boyutlarda deneme yüklemesi (kayit-api ?islem=dene; dosya sunucuda saklanmaz).
// Her boyuttan sonra küçük bir istekle IP engeli olup olmadığına bakılır. Günlüğe yalnızca boyutlar ve sonuçlar yazılır.
import crypto from 'node:crypto';
const ADMIN = (process.env.HD_ADMIN || '').replace(/\/+$/, ''), TOKEN = (process.env.HD_TOKEN || '').trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
async function dene(bayt) {
  const f = new FormData(); f.append('f', new Blob([crypto.randomBytes(bayt)], { type: 'video/mp4' }), 'dene.mp4');
  const t0 = Date.now();
  try {
    const r = await fetch(`${ADMIN}/ig/kayit-api.php?islem=dene`, { method: 'POST', headers: { 'X-Token': TOKEN }, body: f, signal: AbortSignal.timeout(240000) });
    const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = { ok: false, error: 'HTTP ' + r.status + ' ' + txt.replace(/\s+/g, ' ').slice(0, 80) }; }
    const sn = ((Date.now() - t0) / 1000).toFixed(1);
    if (j.ok && j.dosya === bayt) return { ok: true, not: `geçti (${sn} sn)` };
    return { ok: false, not: j.ok ? `ulaştı ama dosya yok/eksik (dosya ${j.dosya}, hata ${j.hata}, len ${j.len}, ${sn} sn)` : `hata: ${j.error} (${sn} sn)` };
  } catch (e) { return { ok: false, not: `bağlantı: ${e.cause?.code || e.message} (${((Date.now() - t0) / 1000).toFixed(1)} sn)` }; }
}
const MB = 1048576;
for (const mb of [0.25, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 8, 10]) {
  const r = await dene(Math.round(mb * MB));
  log(`${mb} MB: ${r.not}`);
  if (!r.ok) {
    for (const bk of [0, 60, 180, 420]) {
      if (bk) await sleep(bk * 1000);
      const k = await dene(30000);
      log(`  ${bk} sn sonra 30 KB: ${k.not}`);
      if (k.ok) break;
    }
    const tekrar = await dene(Math.round(mb * MB));
    log(`  ${mb} MB tekrar: ${tekrar.not}`);
  }
}
log('Ölçüm bitti');
