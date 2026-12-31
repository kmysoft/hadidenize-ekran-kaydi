// Klip denetimi testi (klip-dinle.mjs): gerçek vakalar (#132, #133, #134) ve sınır durumları. Çalıştır: node test/dinle-test.mjs
import { hizala } from '../klip-dinle.mjs';
// duyulan metinden zamanlı kelime listesi (her kelime 0,35 sn)
const zamanla = t => t.split(/\s+/).filter(Boolean).map((w, i) => ({ w, s: i * 0.35, e: i * 0.35 + 0.3 }));
const vakalar = [
  ['#133 klip 3: kapanış iki kez → ilk tam eşleşmede kesilir, kabul',
    'Aracının değerini oto kıyas nokta te re ile hemen öğren. Link profilde.',
    'Aracının değerini oto kıyas nokta te re ile hemen öğren. Link profilde. Link profilde.', 'tamam', 'profilde.'],
  ['#134 klip 3: "Seninle." tekrarı cümlenin içinde → red',
    'Doğru aracı seçmek artık çok kolay, oto kıyas nokta te re seninle. Link profilde.',
    'Doğru aracı seçmek artık çok kolay, oto kıyas nokta te re seninle. Seninle. Link profilde.', 'red'],
  ['#134 klip 2: uyum %50 → red',
    'Ekranda ikinci el ilanın fiyatı piyasa ile kıyaslanır. Aracım kaç para eder sayfasında değerini öğrenirsin.',
    'İkinci el aracın fiyatı piyasaya göre uygun mu öğren.', 'red'],
  ['#132 klip 3: "adresine bak, adresine bak" → red',
    'Piyasa takibi artık çok kolay, oto kıyas nokta te re adresine bak. Link profilde.',
    'Piyasa takibi artık çok kolay, oto kıyas nokta te re adresine bak, adresine bak. Link profilde.', 'red'],
  ['site adı tek kelime duyuldu ("otokiyas.tr") → kabul',
    'Araba alırken oto kıyas nokta te re sana tüm verileri gösterir.',
    'Araba alırken otokiyas.tr sana tüm verileri gösterir.', 'tamam'],
  ['sonuna uydurma kelime eklenmiş → kesilir, kabul',
    'Motor karnesinde kronik arızaları tek sayfada görürsün.',
    'Motor karnesinde kronik arızaları tek sayfada görürsün. beşmüyotuk evet', 'tamam', 'görürsün.'],
  ['başka sitenin klibi → red',
    'Araba seçerken doğru kararı nasıl verirsin? oto kıyas nokta te re işini çözer.',
    'Kısacası plajı seçmekte planı yapmakta tek sitede hadidenize .com link profilde', 'red'],
  ['sessiz klip → red', 'Motor karnesinde kronik arızaları tek sayfada görürsün.', 'evet', 'red'],
  ['araya fazla kelime girmiş (%20 üstü) → red',
    'Motor karnesinde kronik arızaları tek sayfada görürsün.',
    'Motor şey karnesinde yani kronik hani arızaları işte tek sayfada da görürsün.', 'red'],
  ['tek kelime yanlış duyulmuş (%85 üstü) → kabul',
    'Ekranda ilan fiyatı piyasa ile kıyaslanır, sonra aracının değerini hemen öğrenirsin.',
    'Ekranda ilan fiyatı piyasa ile kıyaslanır, sonra aracının değeri hemen öğrenirsin.', 'tamam'],
];
let kalan = 0;
for (const [ad, bek, duy, beklenenKarar, sonKelime] of vakalar) {
  const k = zamanla(duy), r = hizala(bek, k);
  let ok = r.karar === beklenenKarar;
  if (ok && sonKelime) { const i = k.findIndex(x => x.e === r.b); ok = i >= 0 && k[i].w === sonKelime; }
  console.log(`${ok ? 'GEÇTİ' : 'KALDI'}  ${ad}  → ${r.karar}${r.neden ? ' (' + r.neden + ')' : ''} · uyum %${Math.round(r.oran * 100)}${r.b !== null ? ' · kesim ' + r.b.toFixed(2) + ' sn' : ''}`);
  if (!ok) kalan++;
}
// #133: kesim ilk "profilde"de olmalı (ikinci tekrarın sonunda değil)
{ const duy = zamanla('Aracının değerini oto kıyas nokta te re ile hemen öğren. Link profilde. Link profilde.'), r = hizala('Aracının değerini oto kıyas nokta te re ile hemen öğren. Link profilde.', duy);
  const ilk = duy.findIndex(x => x.w === 'profilde.'); const ok = r.b === duy[ilk].e && r.b < duy[duy.length - 1].e;
  console.log(`${ok ? 'GEÇTİ' : 'KALDI'}  #133 kesim ilk "profilde"nin sonunda (${r.b?.toFixed(2)} sn, son tekrar ${duy[duy.length - 1].e.toFixed(2)} sn)`); if (!ok) kalan++; }
console.log(kalan ? `${kalan} test kaldı` : 'Tüm testler geçti');
process.exit(kalan ? 1 : 0);
