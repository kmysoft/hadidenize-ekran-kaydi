#!/usr/bin/env bash
# "Deniz anlatıyor" dudak senkronu ikinci adım: Wav2Lip (açık kaynak, ücretsiz). SadTalker'ın ürettiği yüzde ağzı sese birebir oturtur.
# Kurulum ~/.cache/hd-wav2lip altında kalır; python olarak SadTalker'ın ortamı kullanılır (torch, librosa, opencv orada).
# Kullanım: bash deniz/wav2lip-kur.sh  → son satırda Wav2Lip klasörünü yazar
set -euo pipefail
W="${HD_WAV2LIP:-$HOME/.cache/hd-wav2lip}/Wav2Lip"
mkdir -p "$(dirname "$W")"
exec 9>"$(dirname "$W")/.kilit"; flock 9
if [ -f "$W/.tamam" ]; then echo "$W"; exit 0; fi
echo "Wav2Lip kuruluyor: $W" >&2
[ -d "$W/.git" ] || git clone -q https://github.com/Rudrabha/Wav2Lip "$W" >&2
git -C "$W" fetch -q --depth 1 origin bac9a81 >&2 || true
git -C "$W" checkout -q bac9a81 >&2 || true
# yeni kütüphanelerle uyum: librosa.filters.mel artık anahtar kelimeli; numpy'da np.int yok
sed -i 's/librosa.filters.mel(hp.sample_rate, hp.n_fft,/librosa.filters.mel(sr=hp.sample_rate, n_fft=hp.n_fft,/' "$W/audio.py"
sed -i 's/dtype=np\.int)/dtype=int)/' "$W/face_detection/utils.py"
indir() { [ -s "$2" ] || { mkdir -p "$(dirname "$2")"; curl -fL --retry 4 -o "$2.part" "$1" >&2 && mv "$2.part" "$2"; }; }
H=https://huggingface.co/camenduru/Wav2Lip/resolve/main/checkpoints
indir "$H/wav2lip_gan.pth" "$W/checkpoints/wav2lip_gan.pth"
indir "$H/s3fd-619a316812.pth" "$W/face_detection/detection/sfd/s3fd.pth"
[ "$(stat -c %s "$W/checkpoints/wav2lip_gan.pth")" -gt 400000000 ] || { echo "wav2lip_gan.pth eksik indi" >&2; rm -f "$W/checkpoints/wav2lip_gan.pth"; exit 1; }
touch "$W/.tamam"
echo "$W"
