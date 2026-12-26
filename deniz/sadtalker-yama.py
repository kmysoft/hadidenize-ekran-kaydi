# SadTalker'a baş hareketi ayarı ekler (tekrar çalıştırmak zararsız).
# HD_BAS_KAT: 0 = sabit baş, 1 = modelin kendi hareketi; arası hareketi o oranda yumuşatır.
import sys, pathlib
p = pathlib.Path(sys.argv[1]) / 'src' / 'test_audio2coeff.py'
s = p.read_text()
isaret = '# HD_BAS_KAT'
if isaret not in s:
    eski = "            coeffs_pred = torch.cat((exp_pred, pose_pred), dim=-1)            #bs T 70"
    if eski not in s: sys.exit('yama yeri bulunamadı')
    yeni = ("            " + isaret + ": baş hareketini ilk kareye göre ölçekle\n"
            "            _k = float(os.environ.get('HD_BAS_KAT', '1'))\n"
            "            if _k != 1: pose_pred = pose_pred[:, :1, :] + _k * (pose_pred - pose_pred[:, :1, :])\n"
            + eski)
    s = s.replace(eski, yeni, 1)
    if '\nimport os' not in s: s = 'import os\n' + s
    p.write_text(s)
print('yama tamam')
