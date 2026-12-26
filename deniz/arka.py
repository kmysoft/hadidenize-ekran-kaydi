# Deniz'in fotoğrafındaki arka planı plajın kendi fotoğrafıyla değiştirir (ücretsiz: rembg, insan maskesi).
# Kullanım: python arka.py deniz.jpg plaj.webp sahne.png
import sys
from PIL import Image, ImageFilter
from rembg import remove, new_session

ref, arka, out = sys.argv[1:4]
r = Image.open(ref).convert('RGB')
W, H = r.size
kesik = remove(r, session=new_session('u2net_human_seg'), post_process_mask=True)   # RGBA, kişi
bg = Image.open(arka).convert('RGB')
k = max(W / bg.width, H / bg.height)
bg = bg.resize((int(bg.width * k) + 1, int(bg.height * k) + 1), Image.LANCZOS)
x, y = (bg.width - W) // 2, (bg.height - H) // 2
bg = bg.crop((x, y, x + W, y + H))
# telefon ön kamerası gibi: arka plan hafif bulanık
bg = bg.filter(ImageFilter.GaussianBlur(radius=max(2, W * 0.006)))
bg.paste(kesik, (0, 0), kesik)
bg.save(out)
print('sahne hazır', W, H)
