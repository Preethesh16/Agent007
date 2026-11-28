#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -x work/venv/bin/python ]; then
  echo 'Run npm run setup:specialists first.' >&2
  exit 1
fi
mkdir -p work/model-sources work/models/website/mobilebert work/pip-cache
if [ "$(uname -s)" = Linux ]; then
  work/venv/bin/python -m pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu 'torch==2.15.0'
else
  PIP_CACHE_DIR="$PWD/work/pip-cache" work/venv/bin/python -m pip install 'torch==2.15.0'
fi
PIP_CACHE_DIR="$PWD/work/pip-cache" work/venv/bin/python -m pip install \
  'transformers==4.57.6' 'safetensors>=0.4' \
  'beautifulsoup4>=4.12' 'Pillow>=10'
if [ ! -d work/model-sources/Wegis_model/.git ]; then
  git clone https://github.com/bnbong/Wegis_model.git work/model-sources/Wegis_model
fi
git -C work/model-sources/Wegis_model fetch -q origin f3af02ea5b2970ea65a327985e75e176eba06371
git -C work/model-sources/Wegis_model checkout -q f3af02ea5b2970ea65a327985e75e176eba06371
curl -fLsS 'https://huggingface.co/bnbong/wegis-model/resolve/32aae002b9cf624de350accbcbeea5050ed07f6f/model.safetensors' \
  -o work/models/website/model.safetensors
for file in config.json tokenizer.json vocab.txt; do
  curl -fLsS "https://huggingface.co/google/mobilebert-uncased/resolve/1f90a6c24c7879273a291d34a849033eba2dbc0f/$file" \
    -o "work/models/website/mobilebert/$file"
done
printf 'Wegis website model ready.\n'
