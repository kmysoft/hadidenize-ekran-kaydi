# UGC klibinde metindeki konuşmanın başladığı ve bittiği an (faster-whisper, ücretsiz, CPU).
# Veo bazen cümle bitince uydurma kelimeler ekliyor ("beşmüyotuk" gibi); kelime zamanlarıyla metnin son kelimesinden sonrası kesilir.
# Kullanım: python sozkes.py klip.mp4 "beklenen metin"  → JSON {"a":sn,"b":sn,"duyulan":"...","eslesti":bool,"kelimeler":[[kelime,başla,bit],...]}
import json, re, sys, unicodedata

def norm(w):
    w = unicodedata.normalize('NFKC', w).lower().replace('İ', 'i').replace('I', 'ı')
    return re.sub(r"[^\wçğıöşüâîû]", '', w)

def benzer(a, b):
    if not a or not b: return False
    if a == b: return True
    k = min(len(a), len(b), 5)
    return k >= 3 and a[:k] == b[:k]

dosya, metin = sys.argv[1], sys.argv[2]
import subprocess
import numpy as np
from faster_whisper import WhisperModel
# ses ffmpeg ile çözülür (faster-whisper'ın PyAV sürümü uyuşmazlığına takılmamak için): 16 kHz mono float32
pcm = subprocess.run(['ffmpeg', '-v', 'error', '-i', dosya, '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], capture_output=True, check=True).stdout
ses = np.frombuffer(pcm, dtype=np.float32).copy()
model = WhisperModel('small', device='cpu', compute_type='int8')
segs, _ = model.transcribe(ses, language='tr', word_timestamps=True, vad_filter=False, beam_size=5,
                           initial_prompt=metin)
kel = [w for s in segs for w in (s.words or [])]
duyulan = ' '.join(w.word.strip() for w in kel)
bek = [norm(w) for w in metin.split() if norm(w)]
dw = [(norm(w.word), w.start, w.end) for w in kel]
a = b = None
# başlangıç: beklenen ilk iki kelimeden biri
for i, (w, s, e) in enumerate(dw):
    if any(benzer(w, x) for x in bek[:2]): a = s; break
# bitiş: beklenen son üç kelimeden birinin duyulan SON eşleşmesi (en sondaki kelimeye öncelik)
for hedef in reversed(bek[-3:]):
    for w, s, e in reversed(dw):
        if benzer(w, hedef): b = e; break
    if b is not None: break
a = None if a is None else float(a); b = None if b is None else float(b)   # numpy float32 → JSON
kelimeler = [[w, round(float(s), 3), round(float(e), 3)] for w, s, e in dw if w]   # ekranda vurgu yazıları için kelime zamanları
print(json.dumps({'a': a, 'b': b, 'duyulan': duyulan, 'eslesti': a is not None and b is not None and b - a > 1.0, 'kelimeler': kelimeler}))   # ASCII kaçışlı: ev makinesinin yerel ayarı UTF-8 olmasa da yazdırılır
