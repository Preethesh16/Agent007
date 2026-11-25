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

The Kaggle model's largest standardized coefficient was plain HTTP. Its false-warning rate increased from 0.69% to 61.04% on the separate source. The PhreshPhish fit transferred better in this experiment. On the later PhreshPhish shards, the weighted scorer warned on at least one sample from 45 of 7,508 registrable domains represented by legitimate URLs and 2,040 of 6,834 represented by phishing URLs. The domain counts include a domain in both classes when it has both types of URL. At the observed later-sample rates, if 0.1% of scanned URLs were phishing, an estimated 5% of its warnings would be correct. That estimate assumes the measured rates transfer to that prevalence. On a real input stream, measure prevalence and per-cohort errors directly.

The refit reproduced the external rates and projected the PhreshPhish URL scorer's later-sample performance across the prevalence range used in the revised benchmark. These are scenarios using fixed recall and false-warning rates. [PhreshPhish revised paper](https://arxiv.org/html/2507.10854v2#Sx4)

| Assumed phishing prevalence | True warnings per 10,000 | False warnings per 10,000 | Estimated precision |
| --- | ---: | ---: | ---: |
| 0.05% | 1.4 | 54.9 | 2.5% |
| 0.10% | 2.9 | 54.8 | 5.0% |
| 0.50% | 14.3 | 54.6 | 20.8% |
| 1.00% | 28.6 | 54.3 | 34.5% |
| 5.00% | 143.2 | 52.2 | 73.3% |

The evaluator also reports a sensitivity scenario using the lower Wilson endpoint for recall and the upper endpoint for false warnings. In the static-page trial, zero false warnings from 368 clean records still permits about 103 false warnings per 10,000 visits at the upper endpoint when prevalence is 0.1%. Variation between campaigns and domains adds uncertainty beyond these record-level intervals.

The [PhreshPhish weights](url-weights-phresh.json) are an experimental detector artifact. They do not alter product verdicts or verified enforcement. The results justify testing the candidate in Ask mode with real intake distributions, where a user has requested a check. They do not establish acceptable background alert quality.

## Page, message, and model evaluation

PhishIntention combines brand identity and credential intent because visual similarity alone can produce false alerts. PhishLLM verifies brand-domain claims separately from its model output. PhishIntentionLLM's intent labels distinguish credentials, payments, downloads and personal information. Those labels can guide a website evidence rubric, though screenshot classifications do not validate Agent007's URL-only score. [PhishIntention](https://www.usenix.org/conference/usenixsecurity22/presentation/liu-ruofan) · [PhishLLM](https://www.usenix.org/conference/usenixsecurity24/presentation/liu-ruofan) · [PhishIntentionLLM on alphaXiv](https://www.alphaxiv.org/abs/2507.15419v1)

A second experiment compared URL-only weights with weights that also used the detector's branded-page, sensitive-field, cross-domain form and account or payment observations. It used the same fitting and calibration records for both models from PhreshPhish `train-000` and `train-004`. The later evaluation used `test-000`, excluding development domains. HTML was parsed without rendering or fetching resources. The static projection ignores scripts, nested frames and explicit hidden elements, captures submitter action overrides and leaves input values out of the evidence. It cannot resolve computed CSS or JavaScript-rendered forms. Each HTML input was capped at 262,144 characters.

| Later sample | Legitimate URLs warned | Phishing URLs warned |
| --- | ---: | ---: |
| Existing website rules on static projections | 0/368 | 6/435 (1.38%) |
| Weighted URL-only control | 0/368 | 105/435 (24.14%) |
| Weighted URL and static page evidence | 0/368 | 108/435 (24.83%) |

Page evidence gained three detections on net over the URL-only control. The 95% upper false-warning bound for zero of 368 was 1.03%, so this trial did not prove the 1% gate. The page-weighted source holdout also missed that confidence bound, with 3 of 855 legitimate warnings and a 1.026% upper limit. In the later sample, 196 of 803 snapshots were clipped, and 76 showed a sensitive field, three showed a cross-domain form, and one mentioned a configured brand. This sample provides little evidence about regional brand and provider accuracy.

A repeat added a sensitive-form transport feature for HTTPS pages with an HTTP form action, including submit-button overrides. Two of 5,208 fitting rows and zero of 803 later rows contained it. A subsequent replay excluded editable text from page evidence and reproduced the same warning totals and false-warning bound. The combined scorer warned on at least one phishing URL from 99 of 370 registrable domains and on zero of the 367 domains represented by legitimate URLs. The shipped website rules warned on phishing URLs from six domains. The browser fixtures verify that Agent007 captures a form downgrade while excluding editable text and field values. The public benchmark provides too few downgrade examples to estimate detection quality for this condition.

Collect more genuine login and payment pages, including documented provider flows, and retain newer campaigns and domains for a rendered-browser test. For messages, calibrate on independent email and SMS corpora with language and campaign controls. For an LLM, compare its structured explanations with the existing Qwen3 baseline using evidence citation, action agreement, privacy and latency. Keep reputation verification and enforcement independent of learned scores and explanations.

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

For the static-page comparison, use the full Parquet shards and regenerate both inputs with `--with-html`. Run the experiment with `--website` for the combined score and omit the flag for the URL-only control. [Pinned dataset files](https://huggingface.co/datasets/phreshphish/phreshphish/tree/eca603e0ecd4f698f8d4d226c088659e72681239/data)
