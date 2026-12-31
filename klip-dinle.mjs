// otokiyas UGC klip denetimi: duyulan kelimeleri (deniz/kelimeler.py, faster-whisper) beklenen metinle hizalar.
//  - kesim: beklenen metnin İLK tam eşleşmesinin bittiği kelimeden; sonrası atılır (Veo'nun tekrar ettiği kapanış gibi)
//  - uyum: beklenen kelimelerin sırayla duyulan oranı; %85 altı → red
//  - kesilen aralıkta duyulan kelime sayısı beklenenden %20 fazlaysa ya da ardışık tekrar (kelime/ikili) varsa → red
// test: node test/dinle-test.mjs

export const norm = w => String(w).normalize('NFKC').replace(/İ/g, 'i').replace(/I/g, 'ı').toLocaleLowerCase('tr-TR').replace(/[^a-z0-9çğıöşüâîû]/g, '');
export const benzer = (a, b) => {
  if (!a || !b) return false;
  if (a === b) return true;
  const k = Math.min(a.length, b.length, 5);
  return k >= 3 && a.slice(0, k) === b.slice(0, k);
};

// site adı tek kelimeye indirilir: "oto kıyas nokta te re" / "otokiyas.tr" / "oto kıyas tr" → "otokiyas"
function birlestir(liste) {
  const o = [];
  for (let i = 0; i < liste.length; i++) {
    const x = liste[i];
    let son = i;
    if (/^otok[ıi]yas/.test(x.w) || (x.w === 'oto' && /^k[ıi]yas/.test(liste[i + 1]?.w || ''))) {
      if (x.w === 'oto') son = i + 1;
      while (son + 1 < liste.length && /^(nokta|te|re|tr|tere|teere|ter)$/.test(liste[son + 1].w)) son++;
      o.push({ w: 'otokiyas', s: x.s, e: liste[son].e });
      i = son; continue;
    }
    o.push(x);
  }
  return o;
}

/**
 * @param {string} metin  beklenen (söylenecek) metin
 * @param {{w:string,s:number,e:number}[]} kelimeler  duyulan kelimeler ve zamanları
 * @returns {{karar:'tamam'|'red', neden:string, a:number|null, b:number|null, oran:number, tutan:number, beklenen:number, aralikta:number, tekrar:string|null}}
 */
export function hizala(metin, kelimeler, esik = 0.85) {
  const bek = birlestir(String(metin).split(/\s+/).map(w => ({ w: norm(w), s: 0, e: 0 })).filter(x => x.w)).map(x => x.w);
  const dw = birlestir((kelimeler || []).map(k => ({ w: norm(k.w), s: Number(k.s), e: Number(k.e) })).filter(x => x.w));
  const sonuc = { karar: 'red', neden: '', a: null, b: null, oran: 0, tutan: 0, beklenen: bek.length, aralikta: 0, tekrar: null };
  if (dw.length < 3) return { ...sonuc, neden: 'klipte konuşma yok' };
  // başlangıç: beklenen ilk iki kelimeden birinin ilk duyulduğu yer
  const i0 = dw.findIndex(x => benzer(x.w, bek[0]) || (bek[1] && benzer(x.w, bek[1])));
  if (i0 < 0) return { ...sonuc, neden: 'beklenen cümlenin başı duyulmadı' };
  // sıralı hizalama (beklenen kelimelerden en çok 2'si atlanabilir); beklenen metin tamamlanınca durulur → İLK tam eşleşmenin sonu
  let j = 0, tutan = 0, son = -1;
  for (let i = i0; i < dw.length && j < bek.length; i++) {
    for (let d = 0; d <= 2 && j + d < bek.length; d++) {
      if (benzer(dw[i].w, bek[j + d])) { tutan++; j += d + 1; son = i; break; }
    }
  }
  const oran = tutan / bek.length;
  const ara = dw.slice(i0, son + 1);
  // ardışık tekrar: aynı kelime ya da aynı ikili art arda (beklenen metinde yoksa)
  let tekrar = null;
  const bekMetin = ' ' + bek.join(' ') + ' ';
  for (let k = 0; k + 1 < ara.length && !tekrar; k++) {
    if (ara[k].w === ara[k + 1].w && !bekMetin.includes(` ${ara[k].w} ${ara[k].w} `)) tekrar = ara[k].w;
    else if (k + 3 < ara.length && ara[k].w === ara[k + 2].w && ara[k + 1].w === ara[k + 3].w && !bekMetin.includes(` ${ara[k].w} ${ara[k + 1].w} ${ara[k].w} ${ara[k + 1].w} `)) tekrar = ara[k].w + ' ' + ara[k + 1].w;
  }
  const r = { ...sonuc, a: dw[i0].s, b: son >= 0 ? dw[son].e : null, sonraki: dw[son + 1] ? dw[son + 1].s : null, oran, tutan, aralikta: ara.length, tekrar };   // sonraki: kesimden sonra gelen ilk kelimenin başı
  if (oran < esik) return { ...r, karar: 'red', neden: `uyum %${Math.round(oran * 100)} (eşik %${Math.round(esik * 100)})` };
  if (ara.length > bek.length * 1.2) return { ...r, karar: 'red', neden: `fazla kelime: ${ara.length} duyuldu, ${bek.length} bekleniyordu` };
  if (tekrar) return { ...r, karar: 'red', neden: `tekrar: "${tekrar}" art arda söylenmiş, kesimle temizlenemiyor` };
  return { ...r, karar: 'tamam', neden: '' };
}
