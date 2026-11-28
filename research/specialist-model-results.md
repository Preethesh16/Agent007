# Agent007 specialist model test

28 November 2026. Local macOS test of the on-demand paste → Qwen → specialist → Qwen flow. Windows and Linux model runtimes were not tested in this run. This is an integration sample, not an estimate of deployment accuracy.

## Implemented flow

The user pastes content and presses **Check**. Qwen3 4B Instruct chooses one of `verify_sms`, `verify_email`, `verify_url`, or `verify_website`. The selected specialist runs locally and returns a bounded model finding. Qwen reads that finding and chooses the final advisory verdict, with a citation to its evidence ID. If routing, model inference, or coverage fails, Agent007 returns **Unable to assess**. No fixed fraud score or rule overrides Qwen's verdict in the manual Check path. A model estimate never becomes a verified threat claim.

| Tool | Model | Evidence returned |
| --- | --- | --- |
| SMS | [SMS-Shield](https://huggingface.co/ganmoor-ai-labs/sms-shield) | Model verdict, 0–100 risk converted to a display score, and short reason. Supports English, Hindi and Hinglish according to its card; its training is synthetic. |
| Email | [Project-Bastion](https://huggingface.co/Project-Bastion/phishing-email-classifier) | Quantized ONNX phishing score for English subject/body text, limited to 256 tokens. |
| URL | [PhishScout v2](https://huggingface.co/saidutta69/PhishScout-v2) | ONNX phishing score from the URL string. It does not fetch the page. |
| Website | [Wegis](https://huggingface.co/bnbong/wegis-model) | Model score from the URL and visible page text in a bounded HTML snapshot. This is an English text model. |

The small [fastText language ID model](https://fasttext.cc/docs/en/language-identification.html) checks whether email, SMS, and website page text are within a specialist's supported language; it does not decide fraud. The specialist service binds to localhost. Qwen and SMS-Shield run in local Ollama.

The setup pins Project-Bastion model revision `a1fb9a0967664a5da02bca89dc1ca53777a9744a`, PhishScout source `82759c90ab41776513e412a0d71a6f1116cd4638`, Wegis weights `32aae002b9cf624de350accbcbeea5050ed07f6f`, Wegis source `f3af02ea5b2970ea65a327985e75e176eba06371`, and MobileBERT tokenizer/config `1f90a6c24c7879273a291d34a849033eba2dbc0f`. Ollama uses the `qwen3:4b-instruct` and `hf.co/ganmoor-ai-labs/sms-shield:Q4_K_M` tags.

## Selected data and method

`scripts/select-model-suite.py` picks the first six distinct SHA-256 sorted rows from each positive and negative class per category. The 48 resulting cases are in ignored `work/datasets/selected-model-suite.jsonl` (SHA-256 `4da2fdfde50ba302c8577026f7d77fcd49c91ae20164dacff7018970f854b0c5`). Source labels are used only by the evaluator and are never sent to Qwen.

| Category | Labeled source | Selected cases |
| --- | --- | --- |
| SMS | [UCI SMS Spam Collection](https://archive.ics.uci.edu/dataset/228/sms+spam+collection) ham and [IMC Smishing](https://github.com/reportsmishing/Smishing-Dataset-IMC25) reported scams | 6 benign + 6 fraud |
| Email | [Phishing Email Detection, English](https://huggingface.co/datasets/zefang-liu/phishing-email-dataset) | 6 benign + 6 fraud |
| URL | [PhiUSIIL](https://archive.ics.uci.edu/dataset/967/phiusil+phishing+url+dataset) | 6 benign + 6 fraud |
| Website | [PhreshPhish test](https://huggingface.co/datasets/phreshphish/phreshphish) archived URL/HTML pairs | 6 benign + 6 fraud |

A separate 12-case Spanish email scope set comes from [SpaPhish v5](https://data.mendeley.com/datasets/hz2d6gz7pc/5). It is intentionally outside the English email model's supported language. The English CSV SHA-256 is `18ef4fff1acb8986f0ab01e83ede6025420c829656af5a377560fce17e153b97`.

## Measured results

The specialist-only evaluation uses each model's default binary outcome for SMS, email, and URL. These tiny balanced samples do not measure real-world precision or false alarm rates.

| Tool | Evaluated | Correct | False positives | False negatives | Coverage |
| --- | ---: | ---: | ---: | ---: | --- |
| SMS-Shield | 12 | 12 | 0 | 0 | 12/12 |
| Project-Bastion, English | 12 | 12 | 0 | 0 | 12/12 |
| PhishScout v2 | 12 | 12 | 0 | 0 | 12/12 |
| Wegis website | 10 | 7 | 3 | 0 | 10/12; two non-English pages explicitly rejected |
| Project-Bastion, Spanish scope test | 0 | n/a | n/a | n/a | 0/12, all explicitly rejected as unsupported |

The selected end-to-end cases (one benign and one fraud case per category) gave the expected Qwen tool and verdict for SMS, English email, URL, and website: 8/8. An additional Italian benign page now returns **Unable to assess** under the English scope check. An additional English benign page that Wegis scored as phishing (0.847) was labeled **Suspicious** by Qwen, confirming a real false alarm in the complete flow. This is a routing and integration check, not a generalization estimate.

| Routed tool | Benign sample | Fraud sample |
| --- | --- | --- |
| SMS-Shield | No clear indicators | Suspicious |
| Project-Bastion | No clear indicators | Suspicious |
| PhishScout v2 | No clear indicators | Suspicious |
| Wegis website | No clear indicators | Suspicious |

We also evaluated [PhishIntention](https://github.com/lindsey98/PhishIntention) as the website candidate before choosing Wegis. On the same 12 archived HTML rows rendered as static screenshots, it returned no impersonation finding on any case: six correct benign and six missed fraud. On two original labeled phishing screenshots from the [PhishingEval public test samples](https://github.com/Fujiaoji/PhishingEval/tree/main/data/data_test), it found one and missed one. Archived HTML lacks saved image assets, so the static screenshots are a poor match for a visual model. Wegis better fits the page evidence Agent007 can collect, while its false positives still require caution.

## Limits that affect interpretation

- The SMS negative and positive cases come from different collections and periods. SMS-Shield's synthetic training and this source split can make a 12/12 result look better than future traffic.
- The email model card reports evaluation on the same English dataset family. These rows are not a new independent campaign holdout. The Spanish scope test shows why its English score must not be reused for other languages.
- PhiUSIIL and PhreshPhish labels are dataset labels, not a live threat lookup. URL-only and page-text models observe different aspects of a website.
- Wegis falsely flagged three of ten assessed website pages in the final scoped sample. Qwen also followed one high false-positive score in the integration check. Website findings are advisory and are not ready for an accuracy claim or automatic blocking.
- PhreshPhish provides archived HTML, not screenshots or archived image assets. The PhishIntention comparison is limited by that incomplete visual projection.
- All selected counts are small and balanced by construction. No threshold tuning, confidence interval, or production calibration was attempted.

## Reproduce

Place the five linked source files in `work/datasets/` as `uci-sms.zip`, `imc-smishing.csv`, `phishing-email-english.csv`, `phiusiil-url.zip`, and `phresh-test-000.jsonl`; the Spanish scope check additionally needs `spaphish-v5.csv`. The PhreshPhish JSONL is the first test Parquet shard projected to URL, HTML, and label fields. Source files and generated case text remain ignored locally.

```sh
npm ci
npm run setup:specialists
npm run setup:website-model
python3 scripts/select-model-suite.py
npm run specialists:start
python3 scripts/evaluate-specialists.py
npx tsx scripts/evaluate-agent-model-suite.ts
npm run check
```

Run local Ollama with `qwen3:4b-instruct` and `hf.co/ganmoor-ai-labs/sms-shield:Q4_K_M` before the evaluator. The model weights and public dataset files stay under ignored `work/`; they are not part of the repository or desktop package. No code or data was pushed.
