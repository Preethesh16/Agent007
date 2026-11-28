#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p work/models/email work/model-sources work/pip-cache
if [ ! -x work/venv/bin/python ]; then "${AGENT007_PYTHON:-python3}" -m venv work/venv; fi
# Newer Linux C++ toolchains no longer include fixed-width integer types indirectly.
if [ "$(uname -s)" = Linux ]; then export CXXFLAGS="${CXXFLAGS:-} -include cstdint"; fi
PIP_CACHE_DIR="$PWD/work/pip-cache" work/venv/bin/python -m pip install onnxruntime tokenizers numpy fasttext-wheel
if [ ! -d work/model-sources/PhishScout/.git ]; then
  git clone https://github.com/instax-dutta/PhishScout.git work/model-sources/PhishScout
fi
git -C work/model-sources/PhishScout fetch -q origin 82759c90ab41776513e412a0d71a6f1116cd4638
git -C work/model-sources/PhishScout checkout -q 82759c90ab41776513e412a0d71a6f1116cd4638
base='https://huggingface.co/Project-Bastion/phishing-email-classifier/resolve/a1fb9a0967664a5da02bca89dc1ca53777a9744a'
curl -fLsS "$base/onnx/model_quantized.onnx" -o work/models/email/model.onnx
curl -fLsS "$base/tokenizer.json" -o work/models/email/tokenizer.json
curl -fLsS "$base/config.json" -o work/models/email/config.json
mkdir -p work/models/language
curl -fLsS https://dl.fbaipublicfiles.com/fasttext/supervised-models/lid.176.ftz -o work/models/language/lid.176.ftz
if command -v docker >/dev/null && docker ps --format '{{.Names}}' | grep -qx agent007-ollama; then
  docker exec agent007-ollama ollama pull hf.co/ganmoor-ai-labs/sms-shield:Q4_K_M
fi
printf 'Email and URL model assets ready. SMS-Shield requires local Ollama.\n'
printf 'Wegis website setup is separate: run npm run setup:website-model.\n'
