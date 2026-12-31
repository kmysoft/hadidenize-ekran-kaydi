// Parçalı yükleme testi: yerel node http sunucusu (uretim-api.php'nin parca/ham/yukle davranışı) + hata enjeksiyonu.
// 10 MB rastgele video üç yoldan (xor / ham / multipart) ve tekrar denemeleriyle gönderilir; birleşen dosyanın SHA-256'sı kaynakla aynı olmalı.
// Çalıştır: node test/yukle-test.mjs   (başarısızsa çıkış kodu 1)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { parcaliYukle } from '../yukle-lib.mjs';

class Erisilemedi extends Error {}
const baglantiYok = e => /UND_ERR_CONNECT_TIMEOUT|ConnectTimeoutError|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH/.test([e?.message, e?.cause?.code, e?.cause?.message].join(' '));
const sha = b => createHash('sha256').update(b).digest('hex');

// --- sahte panel ---
let senaryo = {};            // { xor: n => davranış, ham: ..., multipart: ... }; davranış: 'ok' | 'bos' | 'kes' | 'eksik'
const sayac = { xor: 0, ham: 0, multipart: 0, yukle: 0 };
let parcalar = new Map(), birlesik = null;
const govdeOku = req => new Promise((ok, no) => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); req.on('error', no); });
const json = (res, kod, d) => { res.writeHead(kod, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
const sunucu = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), islem = u.searchParams.get('islem');
  const govde = await govdeOku(req);
  const ct = String(req.headers['content-type'] || '');
  if (islem === 'parca') {
    const n = Number(u.searchParams.get('n'));
    const yol = ct.startsWith('multipart/') ? 'multipart' : (u.searchParams.has('x') ? 'xor' : 'ham');
    sayac[yol]++;
    const dav = (senaryo[yol] || (() => 'ok'))(n, sayac[yol]);
    if (dav === 'kes') { req.socket.destroy(); return; }   // koruma bağlantıyı kesiyor
    if (dav === 'bos') return json(res, 400, { ok: false, error: `Parça alınamadı (${yol} boş)` });
    let veri;
    if (yol === 'multipart') { const fd = await new Request('http://x', { method: 'POST', headers: { 'content-type': ct }, body: govde }).formData(); veri = Buffer.from(await fd.get('parca').arrayBuffer()); }
    else if (yol === 'xor') { const k = Number(u.searchParams.get('x')) & 255; veri = Buffer.from(govde.map(b => b ^ k)); }
    else veri = govde;
    if (dav === 'eksik') veri = veri.subarray(0, veri.length - 100);
    const boy = Number(u.searchParams.get('boyut'));
    if (boy !== veri.length) return json(res, 400, { ok: false, error: `Parça eksik geldi (${veri.length} / ${boy} bayt)` });
    parcalar.set(n, Buffer.from(veri));   // üzerine yazar
    return json(res, 200, { ok: true, n, boyut: veri.length, yol, sha256: sha(veri) });
  }
  if (islem === 'ham') return json(res, 200, { ok: true });
  if (islem === 'yukle') {
    sayac.yukle++;
    const p = new URLSearchParams(govde.toString());
    const say = Number(p.get('parca_sayisi'));
    for (let i = 0; i < say; i++) if (!parcalar.has(i)) return json(res, 400, { ok: false, error: `Parça ${i} eksik; birleştirilmedi` });
    const b = Buffer.concat([...Array(say).keys()].map(i => parcalar.get(i)));
    if (sha(b) !== p.get('sha256')) { parcalar.clear(); return json(res, 400, { ok: false, error: 'Video doğrulanamadı (SHA-256 tutmadı)' }); }
    birlesik = b; return json(res, 200, { ok: true, url: 'x.mp4' });
  }
  json(res, 404, { ok: false });
});
await new Promise(r => sunucu.listen(0, '127.0.0.1', r));
const admin = `http://127.0.0.1:${sunucu.address().port}`;

const kapak = path.join(os.tmpdir(), 'yukle-test-kapak.jpg'); fs.writeFileSync(kapak, randomBytes(2000));
const video = randomBytes(10 * 1048576 + 12345);   // 10 MB + artık: son parça kısa
const kaynakSha = sha(video);
const ctx = { admin, log: () => {}, sleep: async () => {}, Erisilemedi, baglantiYok, bekle: [0, 1, 1, 1] };

const testler = [
  ['her yol sağlam (xor ile geçer)', {}],
  ['xor boş, ham bağlantı kesiliyor → multipart', { xor: () => 'bos', ham: () => 'kes' }],
  ['xor kesiliyor, ham boş, multipart ilk 2 denemede boş → tekrarla geçer', { xor: () => 'kes', ham: () => 'bos', multipart: (n, k) => (k <= 2 ? 'bos' : 'ok') }],
  ['parça 3: xor eksik bayt, ham kesik, multipart ilk turda boş → ikinci turda geçer', { xor: n => (n === 3 ? 'eksik' : 'ok'), ham: n => (n === 3 ? 'kes' : 'ok'), multipart: (n, k) => (n === 3 && k === 1 ? 'bos' : 'ok') }],
  ['ham her zaman kesik, xor dönüşümlü boş (ArrayBuffer ayrılması olmamalı)', { ham: () => 'kes', xor: (n, k) => (k % 2 ? 'bos' : 'ok') }],
];
// undici benzetimi: fetch, gövde olarak verilen typed array / Blob'un belleğini gönderdikten sonra ayırır (detach).
// Kod vbuf'u ya da görünümünü gövde yaparsa vbuf ayrılır ve sonraki parçalar "detached ArrayBuffer" hatası verir — testler bunu yakalar.
const _fetch = globalThis.fetch;
globalThis.fetch = async (u, o = {}) => {
  const r = await _fetch(u, o);
  const b = o.body;
  try { if (b && ArrayBuffer.isView(b) && b.buffer.byteLength) structuredClone(b.buffer, { transfer: [b.buffer] }); } catch {}
  return r;
};
let hata = 0;
for (const [ad, sen] of testler) {
  senaryo = sen; parcalar = new Map(); birlesik = null; for (const k in sayac) sayac[k] = 0;
  try {
    const j = await parcaliYukle({ id: 1, t: 'tok' }, video, kapak, 'sig', ctx);
    const tamam = j?.ok && birlesik && sha(birlesik) === kaynakSha && sha(video) === kaynakSha && video.byteLength === 10 * 1048576 + 12345;
    console.log(`${tamam ? 'GEÇTİ' : 'KALDI'}  ${ad}  (xor ${sayac.xor}, ham ${sayac.ham}, multipart ${sayac.multipart}, birleştirme ${sayac.yukle})`);
    if (!tamam) hata++;
  } catch (e) { console.log(`KALDI  ${ad}: ${e.message}`); hata++; }
}
// bulut makinesinde üç yol da geçmezse beklemeden ev bilgisayarına bırakılmalı
senaryo = { xor: () => 'bos', ham: () => 'kes', multipart: () => 'bos' };
try { await parcaliYukle({ id: 1, t: 'tok' }, video, kapak, 'sig', { ...ctx, bulut: true }); console.log('KALDI  bulut devri: hata beklenirdi'); hata++; }
catch (e) { const ok = e instanceof Erisilemedi; console.log(`${ok ? 'GEÇTİ' : 'KALDI'}  bulut makinesi üç yolda da geçemeyince ev bilgisayarına bırakır`); if (!ok) hata++; }
sunucu.close();
console.log(hata ? `${hata} test kaldı` : 'Tüm testler geçti');
process.exit(hata ? 1 : 0);
