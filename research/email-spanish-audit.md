# Spanish email detection audit

25 November 2026. This offline experiment used [SpaPhish v4](https://data.mendeley.com/datasets/hz2d6gz7pc/4), DOI 10.17632/hz2d6gz7pc.4, by Lázaro Bustio-Martínez and colleagues under CC BY 4.0. The CSV used in this run had SHA-256 `fdd74842d0a19fd4332bd91f90b0bcb06e045ceb2b599051b4598b65055a9cc5`.

## Method

The projection tested subject and body alone, then added archived HTTP(S) destinations and attachment counts. It omitted six incomplete link lists. The release redacts or substitutes identifying details and lacks the original sender, Reply-To, authenticated receiving headers, HTML link labels and attachments. The evaluation therefore measures the available email cues without threat reputation, QR inspection or sender authentication. The scripts treat archived links as strings and publish only aggregate results.

The holdout uses 2025 records. Earlier records are used for fitting and calibration. The split excludes 24 undated messages. Matching an exact normalized subject-and-body template after masking addresses, URLs and digits kept the earliest year and dropped 54 repeats. No remaining templates had conflicting labels. Variants with distinct templates can still belong to the same campaign.

The candidate fits seven binary features with L2-regularized logistic regression. Five check for credential requests, payment requests, account restrictions, directions to follow a link and time pressure in Spanish. Two capture combinations of those cues. The model uses only text available to the scanner. The codebook's focus on observable sender claims, requested actions and campaign variation informed the choice of cues. Annotation justifications and corpus-specific counts were excluded from training. [Phishing Codebook](https://arxiv.org/abs/2408.08967)

## Results

| Scoring path | Legitimate warnings | Phishing warnings |
| --- | ---: | ---: |
| Current Agent007 on subject and body | 0/88 | 0/382 |
| Current Agent007 with archived links and attachment counts | 0/88 | 0/382 |
| Weighted Spanish candidate on subject and body | 1/88 (1.14%) | 32/382 (8.38%) |

The candidate used 629 pre-2025 records for fitting. On the separate development calibration split, the frozen threshold flagged 1 of 152 legitimate records and 14 of 66 phishing records. The later false-warning estimate exceeded the 1% pilot target and its 95% Wilson upper bound was 6.16%. Even the current detector's zero of 88 had a 4.18% upper bound. A release decision needs a larger legitimate cohort and an independent collection. The later cohort is 81% phishing, so its observed precision would be misleading for normal inbox traffic.

The candidate stays in the research harness. A stronger follow-up needs label-blind campaign grouping and current legitimate security notices, payment messages and other difficult counterexamples. Evaluate with both visible browser content and original email fields, since the two surfaces provide different evidence. Benchmark model explanations with human-reviewed evidence IDs and action agreement. SpaPhish's binary labels can train detection weights and do not provide those explanation labels.

The general evaluator's development-selected comparison chose the rules-only baseline on 575 legitimate and 272 unlisted fraud records in the structured cohort. On the separate 2025 holdout, the fused detector's false-warning upper bound was 4.18%, and its paired recall lift was zero percentage points with an interval of approximately −1.30 to +1.30 points. The audit remains below the evidence needed for both pilot targets.

## Reproduce

```sh
python3 scripts/prepare-email-audit.py /private/path/spaphish.csv --text-only > /private/path/email-text.jsonl
python3 scripts/prepare-email-audit.py /private/path/spaphish.csv > /private/path/email-structured.jsonl
npm run --silent evaluate -- /private/path/email-text.jsonl
npm run --silent evaluate -- /private/path/email-structured.jsonl
python3 scripts/experiment-email-score.py /private/path/email-text.jsonl
```
