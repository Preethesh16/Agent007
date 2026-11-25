# Website URL scoring experiment

25 November 2026. Two regularized logistic models were fitted from 11 attributes available to Agent007 without visiting a URL. The experiment compared these models with the shipped URL rules, with reputation disabled for all methods. It evaluated URLs only. It did not train a language model or measure browser form and page-content cues.

## Data and method

- **PhiUSIIL** comprises 235,795 labelled URLs. The Kaggle archive was used for training and its extracted CSV was byte-identical to UCI's archive. Both CSVs had SHA-256 `a236549cd369cd80bd478ff8e1779cbf44c58d5c3f79f7a51a1adbed7d06d1c6`. Label 0 means phishing. Attribution to Arvind Prasad and Shalini Chandra under CC BY 4.0. [Kaggle copy](https://www.kaggle.com/datasets/muhammadfaizanhassan/phiusiil-phishing-url-website) · [UCI source and license](https://archive.ics.uci.edu/dataset/967/phiusiil%2Bphishing%2Burl%2Bdataset)
- **PhreshPhish** used only URL and label columns from revision `eca603e0ecd4f698f8d4d226c088659e72681239`. Development used `train-000`, `train-004` and `train-008` with 17,087 supplied rows. The later test sample used `test-004`, `test-008` and `test-012` with 25,106 supplied rows. The paper uses temporal, similarity and base-rate controls. This run used the stated shard sample and domain exclusion. Attribution to Thomas Dalton and colleagues under CC BY 4.0 for anti-phishing research. [Dataset release](https://huggingface.co/datasets/phreshphish/phreshphish/tree/eca603e0ecd4f698f8d4d226c088659e72681239) · [alphaXiv preprint](https://www.alphaxiv.org/abs/2507.10854v1) · [Revised paper](https://arxiv.org/html/2507.10854v2)
- Canonical URLs were deduplicated and conflicting labels were dropped. A fixed hash of the registrable domain, using Agent007's private-suffix-aware parser, assigned development domains to fitting, calibration and source holdout. Later tests excluded every domain in that model's development corpus. Weights and normalization were fitted only on the fitting split. The threshold used the benign calibration scores and a 1% upper 95% Wilson false-warning limit where the sample supported it. Features included hostname length and digits, HTTPS use, subdomains, path depth, query fields, encoded characters and sign-in wording. Dataset-provided similarity and legitimacy probabilities were excluded because Agent007 cannot independently calculate them at scan time.

## Results

| Fitted on | Scored on | Legitimate URLs warned | Phishing URLs warned | Upper 95% false-warning bound |
| --- | --- | ---: | ---: | ---: |
| Kaggle PhiUSIIL | Domain-separated source holdout | 189/27,385 (0.69%) | 15,460/17,976 (86.00%) | 0.80% |
| Kaggle PhiUSIIL | Later PhreshPhish shards | 6,578/10,777 (61.04%) | 4,916/8,889 (55.31%) | 61.95% |
| PhreshPhish development shards | Domain-separated source holdout | 7/1,750 (0.40%) | 431/1,245 (34.62%) | 0.82% |
| PhreshPhish development shards | Later PhreshPhish shards | 45/8,197 (0.55%) | 3,083/10,765 (28.64%) | 0.73% |
| PhreshPhish development shards | PhiUSIIL, excluding development domains | 25/132,746 (0.019%) | 34,326/88,430 (38.82%) | 0.028% |

Agent007's shipped URL rules warned on zero legitimate records in these cohorts. They warned on 9 of 88,430 phishing records in the final row and zero in the other rows. The later PhreshPhish rows contain different numbers because each model excludes its own development domains. The intervals treat records as independent. They do not capture correlation within campaigns or domains.

The Kaggle model's largest standardized coefficient was plain HTTP. Its false-warning rate increased from 0.69% to 61.04% on the separate source. The PhreshPhish fit transferred better in this experiment. Even at its observed later-sample rates, if 0.1% of scanned URLs were phishing, an estimated 5% of its warnings would be correct. That estimate assumes the measured rates transfer to that prevalence. On a real input stream, measure prevalence and per-cohort errors directly.

The [PhreshPhish weights](url-weights-phresh.json) are an experimental detector artifact. They do not alter product verdicts or verified enforcement. The results justify testing the candidate in Ask mode with real intake distributions, where a user has requested a check. They do not establish acceptable background alert quality.

## Page, message, and model evaluation

PhishIntention combines brand identity and credential intent because visual similarity alone can produce false alerts. PhishLLM verifies brand-domain claims separately from its model output. PhishIntentionLLM's intent labels distinguish credentials, payments, downloads and personal information. Those labels can guide a website evidence rubric, though screenshot classifications do not validate Agent007's URL-only score. [PhishIntention](https://www.usenix.org/conference/usenixsecurity22/presentation/liu-ruofan) · [PhishLLM](https://www.usenix.org/conference/usenixsecurity24/presentation/liu-ruofan) · [PhishIntentionLLM on alphaXiv](https://www.alphaxiv.org/abs/2507.15419v1)

The next controlled comparison should score URL structure alongside observed brand, sensitive fields, effective form destinations and documented provider relationships. Use genuine login and payment pages as negatives, include landing pages with missing signals and hold back newer campaigns and domains. For messages, calibrate for independent email and SMS corpora with language and campaign controls. For an LLM, compare its structured explanations with the existing Qwen3 baseline using evidence citation, action agreement, privacy and latency. Keep reputation verification and enforcement independent of learned scores and explanations.

## Reproduce

Downloads and JSONL files contain historical URL strings. Keep them in a private scratch directory. The preparation and experiment scripts treat URL strings as data and make no network requests.

```sh
python3 scripts/prepare-url-audit.py phiusiil /path/to/kaggle.zip > /path/to/phiusiil.jsonl
python3 scripts/prepare-url-audit.py phreshphish /path/to/train-{000,004,008}.parquet > /path/to/development.jsonl
python3 scripts/prepare-url-audit.py phreshphish /path/to/test-{004,008,012}.parquet > /path/to/later.jsonl
npx tsx scripts/experiment-url-score.ts /path/to/phiusiil.jsonl /path/to/later.jsonl
npx tsx scripts/experiment-url-score.ts /path/to/development.jsonl /path/to/later.jsonl
npx tsx scripts/experiment-url-score.ts /path/to/development.jsonl /path/to/phiusiil.jsonl
```

Install PyArrow in the research Python environment to read Parquet. Network acquisition can download full Parquet shards or fetch only the two named columns from the pinned release. The scripts emit aggregate scores and coefficients without raw URLs.
