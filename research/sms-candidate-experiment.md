# Experimental SMS classifier comparison

25 November 2026 · Shipping detector at `41177ce`.

We tried a local hashed text model for the coverage gap in the [public SMS audit](sms-public-audit.md). The candidate remains research-only.

## Data and protocol

- The development source was the [Mishra and Soni SMS Phishing Dataset](https://data.mendeley.com/datasets/f45bkkt8pr/1), version 1, DOI 10.17632/f45bkkt8pr.1, CC BY 4.0. Use ham and smishing labels and exclude generic spam. Normalize the text with NFKC, case folding, URL/email masking, number masking and tokenization for overlap checks. In an initial check, 4,319 of 4,844 published ham rows matched text in the UCI ham audit after masking and whitespace normalization. The actual experiment applies the stronger tokenized check against the full audit and removes duplicate development keys.
- Development uses a deterministic fingerprint split. Training contains 365 legitimate and 350 phishing messages. Development contains 96 legitimate and 98 phishing messages. A logistic classifier uses hashed words, word pairs and character fragments with normalized TF-IDF. The development threshold targets at most 1% legitimate warnings on that split, then stays fixed for the audit and challenge. Development observed zero legitimate warnings and 65 of 98 phishing warnings.
- The public audit reuses the pinned UCI and IMC inputs from the earlier report. It measures a regression on the same records. The separate code-mixed challenge uses [Siddiq's Roman Urdu/English SMS dataset](https://zenodo.org/records/21810885), DOI 10.5281/zenodo.21810885, CC BY 4.0. Its 595 legitimate and 405 phishing records had no matched development keys. This overlap check covers exact normalized templates and does not establish campaign independence.

## Results

| Scoring path | Selected scam reports warned, out of 17,664 | Legacy legitimate warnings, out of 4,517 |
| --- | ---: | ---: |
| Shipping detector | 895 (5.07%) | 5 (0.11%) |
| Candidate alone | 779 (4.41%) | 1 (0.02%) |
| Either detector | 1,531 (8.67%) | 6 (0.13%) |

The union adds **636 warnings** on selected scam reports and **one** on legacy legitimate messages. Wilson 95% intervals for the union are **8.26–9.09%** and **0.06–0.29%**, respectively. The difference in observed coverage is **3.60 percentage points** on the reused audit. The candidate warned on **0 of 405 phishing** and **0 of 595 legitimate** code-mixed challenge messages. The results leave the pilot quality gate open and show that this model does not generalize to that challenge.

## Reproduce locally

Use the original Mendeley version 1 archive and optional Zenodo workbook `phishing_dataset_1000.xlsx`. Their SHA-256 hashes for this run were `c2b5a89dd682ce4cd83d11c5f193d9f5f9d59a467f6e63d860fd38848396fb75` and `3b5bd433e772943271021d4c46dcee34deb91e524a72be559780b3b488dd9319`. Prepare the private audit JSONL as described in the earlier report, then run:

```sh
python3 scripts/experiment-sms-model.py /path/to/mendeley.zip "$audit_dir/holdout.jsonl" \
  --urdu-challenge /path/to/phishing_dataset_1000.xlsx \
  --candidate-output "$audit_dir/predictions.json"
npm run --silent evaluate -- "$audit_dir/holdout.jsonl" \
  "--sms-candidate=$audit_dir/predictions.json" > "$audit_dir/comparison.json"
```

The candidate output contains only flagged audit IDs for that run. Model weights are transient. Keep the source archives, prepared messages and prediction IDs in private scratch storage. Share aggregate results.
