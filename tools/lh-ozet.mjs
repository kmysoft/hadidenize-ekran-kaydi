// Lighthouse JSON özetleri: puanlar, metrikler, LCP öğesi, kaybettiren denetimler ve en büyük kalemler
import fs from 'node:fs';
for (const f of process.argv.slice(2)) {
  const r = JSON.parse(fs.readFileSync(f, 'utf8'));
  const a = r.audits, c = r.categories;
  console.log('\n==== ' + r.finalDisplayedUrl);
  console.log('Puan:', Object.entries(c).map(([k, v]) => k + '=' + Math.round(v.score * 100)).join(' '));
  console.log('Metrik:', ['first-contentful-paint', 'largest-contentful-paint', 'total-blocking-time', 'cumulative-layout-shift', 'speed-index', 'server-response-time'].map(k => k + '=' + (a[k]?.displayValue || '-')).join(' | '));
  const lcp = a['largest-contentful-paint-element']?.details?.items?.[0]?.items?.[0]?.node; if (lcp) console.log('LCP öğesi:', lcp.snippet?.slice(0, 160));
  console.log('Toplam:', a['total-byte-weight']?.displayValue, '| istek:', a['network-requests']?.details?.items?.length, '| DOM:', a['dom-size']?.displayValue);
  for (const [id, x] of Object.entries(a)) {
    if (x.score === null || x.score >= 0.9 || x.scoreDisplayMode === 'informative' || x.scoreDisplayMode === 'notApplicable' || x.scoreDisplayMode === 'manual') continue;
    console.log(`- [${id}] ${x.title} ${x.displayValue || ''}`);
    for (const it of (Array.isArray(x.details?.items) ? x.details.items : []).slice(0, +(process.env.N || 4))) {
      const u = it.url || it.source?.url || it.node?.snippet || it.label || '';
      console.log('    ·', String(u).slice(0, 110), it.wastedBytes ? Math.round(it.wastedBytes / 1024) + 'KB' : '', it.wastedMs ? Math.round(it.wastedMs) + 'ms' : '', it.totalBytes ? Math.round(it.totalBytes / 1024) + 'KB top' : '');
    }
  }
  const h = (a['network-requests']?.details?.items || []).sort((x, y) => y.transferSize - x.transferSize).slice(0, 8);
  console.log('En büyük dosyalar:'); for (const it of h) console.log('    ·', Math.round(it.transferSize / 1024) + 'KB', it.resourceType, it.url.slice(0, 100));
}
