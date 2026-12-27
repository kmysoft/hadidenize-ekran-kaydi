# Deniz anlatıyor videosunun sabit görselleri (telefon.png, golge.png, ekran-maske.png, etiket.png) bununla üretildi.
# Gerekenler: pip install cairocffi pillow ; Manrope-700/500.ttf yolu aşağıda.
import cairocffi as cairo, math
from PIL import Image, ImageDraw, ImageFont, ImageFilter
W,H=1080,1920
# telefon ölçüleri
BX,BY,BW,BH,BR=260,936,560,964,72   # çerçeve
SX,SY,SW,SH,SR=BX+20,BY+20,520,924,52  # ekran
def rr(ctx,x,y,w,h,r):
    ctx.new_sub_path(); ctx.arc(x+w-r,y+r,r,-math.pi/2,0); ctx.arc(x+w-r,y+h-r,r,0,math.pi/2); ctx.arc(x+r,y+h-r,r,math.pi/2,math.pi); ctx.arc(x+r,y+r,r,math.pi,1.5*math.pi); ctx.close_path()
# 1) çerçeve (ekran şeffaf) + gölge
s=cairo.ImageSurface(cairo.FORMAT_ARGB32,W,H); c=cairo.Context(s)
rr(c,BX,BY,BW,BH,BR); rr(c,SX,SY,SW,SH,SR); c.set_fill_rule(cairo.FILL_RULE_EVEN_ODD)
g=cairo.LinearGradient(BX,BY,BX+BW,BY+BH); g.add_color_stop_rgb(0,0.16,0.18,0.21); g.add_color_stop_rgb(0.5,0.07,0.08,0.10); g.add_color_stop_rgb(1,0.18,0.20,0.23)
c.set_source(g); c.fill()
# kenar parlaklığı
c.set_fill_rule(cairo.FILL_RULE_WINDING); rr(c,BX+1.5,BY+1.5,BW-3,BH-3,BR-1.5); c.set_source_rgba(1,1,1,0.18); c.set_line_width(3); c.stroke()
# yan tuşlar
for (x,y,w,h) in [(BX-5,BY+170,6,70),(BX-5,BY+260,6,110),(BX+BW-1,BY+220,6,130)]:
    rr(c,x,y,w,h,3); c.set_source_rgb(0.12,0.13,0.15); c.fill()
# dinamik ada
rr(c,SX+SW/2-62,SY+16,124,34,17); c.set_source_rgb(0,0,0); c.fill()
s.write_to_png('/tmp/bezel_raw.png')
im=Image.open('/tmp/bezel_raw.png')
# yumuşak gölge
sh=Image.new('RGBA',(W,H),(0,0,0,0)); d=ImageDraw.Draw(sh); d.rounded_rectangle([BX+10,BY+24,BX+BW+10,BY+BH+24],BR,fill=(0,0,0,120)); sh=sh.filter(ImageFilter.GaussianBlur(26))
sh.save('golge.png'); out=im; out.save('telefon.png')
# 2) ekran maskesi (ekran boyutunda)
m=Image.new('L',(SW,SH),0); ImageDraw.Draw(m).rounded_rectangle([0,0,SW-1,SH-1],SR,fill=255); m.save('ekran-maske.png')
# 4) yapay zekâ etiketi
f=ImageFont.truetype('/tmp/pkg3/hadidenize-app/assets/fonts/Manrope-700.ttf',30); f2=ImageFont.truetype('/tmp/pkg3/hadidenize-app/assets/fonts/Manrope-500.ttf',26)
t1='Deniz'; t2="hadidenize'nin yapay zekâ asistanı"
w1=f.getlength(t1); w2=f2.getlength(t2); pw=int(w1+w2+36+20+18); ph=56
lab=Image.new('RGBA',(pw+8,ph+8),(0,0,0,0)); d=ImageDraw.Draw(lab)
d.rounded_rectangle([4,4,pw+4,ph+4],28,fill=(6,52,77,215)); d.ellipse([22,24,36,38],fill=(243,130,9,255))
d.text((46,13),t1,font=f,fill=(255,255,255,255)); d.text((46+w1+14,16),t2,font=f2,fill=(200,232,247,255))
lab.save('etiket.png')
# önizleme
bg=Image.new('RGBA',(W,H),(6,52,77,255)); scr=Image.new('RGBA',(SW,SH),(240,248,252,255))
bg=Image.alpha_composite(Image.alpha_composite(bg,sh),Image.new('RGBA',(W,H))); bg.paste(scr,(SX,SY),Image.open('ekran-maske.png')); bg=Image.alpha_composite(bg,out); bg.paste(Image.new('RGBA',(W,880),(120,150,170,255)),(0,0)); bg.alpha_composite(lab,(30,796))
bg.convert('RGB').resize((540,960)).save('/tmp/onizleme.jpg')
print(pw,ph)
# 5) UGC canlandırma etiketi (etiket-ugc.png): "Canlandırma · yapay zekâ ile oluşturuldu" — aynı biçim, t1/t2 değişir
