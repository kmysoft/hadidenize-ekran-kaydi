#!/usr/bin/env bash
# "Deniz anlatıyor" ücretsiz dudak senkronu: SadTalker'ı (açık kaynak) evdeki bilgisayara bir kez kurar.
# Kurulum ~/.cache/hd-sadtalker altında kalır; ikinci çalıştırmada hiçbir şey indirmez.
# Kullanım: bash deniz/sadtalker-kur.sh   → son satırda python yolunu yazar
set -euo pipefail
KOK="${HD_SADTALKER:-$HOME/.cache/hd-sadtalker}"
COMMIT=ede53c597821f74383b1e5d4d217b1a18d36197d
mkdir -p "$KOK"; cd "$KOK"
exec 9>"$KOK/.kilit"; flock 9   # aynı anda iki runner kurmasın

YAMA="$(cd "$(dirname "$0")" && pwd)/sadtalker-yama.py"
# önbellekten gelen kurulumda python bağlantısı kırık olabilir: çalışmıyorsa ortamı baştan kur
if [ -f "$KOK/.tamam" ] && ! "$KOK/venv/bin/python" -c "import torch" >/dev/null 2>&1; then echo "Kurulum eksik, python ortamı yeniden kuruluyor" >&2; rm -rf "$KOK/venv" "$KOK/.tamam"; fi
if [ -f "$KOK/.tamam" ]; then python3 "$YAMA" "$KOK/SadTalker" >&2; echo "$KOK"; exit 0; fi
echo "SadTalker kuruluyor: $KOK" >&2

# uv (python ve paket kurucu)
export PATH="$HOME/.local/bin:$PATH"
command -v uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh >&2
command -v uv >/dev/null || { echo "uv kurulamadı" >&2; exit 1; }

# kaynak kod (sabit sürüm)
if [ ! -d SadTalker/.git ]; then git clone -q https://github.com/OpenTalker/SadTalker SadTalker >&2; fi
git -C SadTalker fetch -q origin "$COMMIT" >&2 || true
git -C SadTalker checkout -q "$COMMIT" >&2

# python 3.10 ortamı + yalnızca CPU torch (CUDA'lı sürüm 2 GB fazladan indirirdi)
[ -x venv/bin/python ] || uv venv -q -p 3.10 venv >&2
PY="$KOK/venv/bin/python"
uv pip install -q -p "$PY" --index-url https://download.pytorch.org/whl/cpu torch==2.0.1 torchvision==0.15.2 >&2
grep -v '^gradio\|^basicsr\|^gfpgan' SadTalker/requirements.txt > req.txt
uv pip install -q -p "$PY" -r req.txt "setuptools<70" >&2
uv pip install -q -p "$PY" "basicsr @ https://github.com/XPixelGroup/BasicSR/archive/8d56e3a045f9fb3e1d8872f92ee4a4f07f886b0a.zip" gfpgan >&2
# ekransız makinede libGL istemeyen opencv
uv pip uninstall -q -p "$PY" opencv-python >&2 || true
uv pip install -q -p "$PY" opencv-python-headless==4.11.0.86 >&2
# yeni paketler numpy 2 getirebiliyor; SadTalker/librosa/scipy numpy 1.23 ister
uv pip install -q -p "$PY" numpy==1.23.4 >&2

# model dosyaları (GitHub sürümlerinden, ~2 GB)
indir() { [ -s "$2" ] || { mkdir -p "$(dirname "$2")"; curl -fL --retry 4 -o "$2.part" "$1" >&2 && mv "$2.part" "$2"; }; }
R=https://github.com/OpenTalker/SadTalker/releases/download/v0.0.2-rc
for f in mapping_00109-model.pth.tar mapping_00229-model.pth.tar SadTalker_V0.0.2_256.safetensors SadTalker_V0.0.2_512.safetensors; do
  indir "$R/$f" "SadTalker/checkpoints/$f"
done
indir https://github.com/xinntao/facexlib/releases/download/v0.1.0/alignment_WFLW_4HG.pth SadTalker/gfpgan/weights/alignment_WFLW_4HG.pth
indir https://github.com/xinntao/facexlib/releases/download/v0.1.0/detection_Resnet50_Final.pth SadTalker/gfpgan/weights/detection_Resnet50_Final.pth
indir https://github.com/TencentARC/GFPGAN/releases/download/v1.3.0/GFPGANv1.4.pth SadTalker/gfpgan/weights/GFPGANv1.4.pth
indir https://github.com/xinntao/facexlib/releases/download/v0.2.2/parsing_parsenet.pth SadTalker/gfpgan/weights/parsing_parsenet.pth

"$PY" -c "import numpy, torch, cv2, librosa, scipy.ndimage, face_alignment, gfpgan; print('numpy', numpy.__version__); print('torch', torch.__version__, 'çekirdek', torch.get_num_threads())" >&2
python3 "$YAMA" "$KOK/SadTalker" >&2
touch "$KOK/.tamam"
echo "$KOK"
