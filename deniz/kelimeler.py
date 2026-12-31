# otokiyas UGC klibi: faster-whisper ile duyulan kelimeler ve zamanları (ücretsiz, CPU). Hizalama klip-dinle.mjs'de yapılır.
# Kullanım: python kelimeler.py klip.mp4 "beklenen metin"  → JSON {"kelimeler":[{"w":"...","s":sn,"e":sn}], "duyulan":"..."}
import json, subprocess, sys
import numpy as np
from faster_whisper import WhisperModel
dosya, metin = sys.argv[1], sys.argv[2]
pcm = subprocess.run(['ffmpeg', '-v', 'error', '-i', dosya, '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], capture_output=True, check=True).stdout
ses = np.frombuffer(pcm, dtype=np.float32).copy()
model = WhisperModel('small', device='cpu', compute_type='int8')
# beklenen metin ipucu olarak verilir (site adı, model adları doğru yazılsın); tekrar ve fazla kelime yine duyulur
segs, _ = model.transcribe(ses, language='tr', word_timestamps=True, vad_filter=False, beam_size=5, initial_prompt=metin)
kel = [w for s in segs for w in (s.words or [])]
print(json.dumps({'kelimeler': [{'w': w.word.strip(), 's': float(w.start), 'e': float(w.end)} for w in kel],
                  'duyulan': ' '.join(w.word.strip() for w in kel)}))
