# Offline SMS detector audit

Audit date 25 November 2026. Detector revision `ad8c678`. All checks ran locally with no model calls, URL fetches or live reputation. The text model was trained on the project's synthetic training fixtures. This audit did not adjust its thresholds.

## Cohorts and method

- **Legitimate cohort.** Use the ham class from the [UCI SMS Spam Collection](https://archive.ics.uci.edu/dataset/228/sms+spam+collection), Almeida and Gómez Hidalgo, DOI 10.24432/C5CC84, CC BY 4.0. Its spam label does not distinguish phishing from other spam, so the audit excludes that class.
- **Reported scam cohort.** Use the banking, delivery, government, telecom, wrong-number, and hey-mum/dad categories from [Agarwal et al., IMC 2025](https://github.com/reportsmishing/Smishing-Dataset-IMC25), CC BY 4.0. Exclude spam, uncategorized reports and the broad other category. These are public reports with author-assigned categories. [Study](https://dspace.networks.imdea.org/handle/20.500.12761/2003)
- Keep the first occurrence of each text after Unicode normalization, case folding and whitespace collapse. Exact deduplication does not identify related campaigns. Use the original text for scoring. No messages or URLs are retained in this report.

## Results

| Detector | Reports warned, out of 17,664 | Legitimate warnings, out of 4,517 |
| --- | ---: | ---: |
| Current fused decision | 856 (4.85%) | 5 (0.11%) |
| Local rules only | 543 (3.07%) | 0 (0.00%) |
| SMS classifier finding alone | 4,516 (25.57%) | 1,305 (28.89%) |

The fused decision's Wilson 95% intervals were **4.54–5.17%** for warnings on the selected reports and **0.05–0.26%** for warnings on the legacy legitimate cohort. The combined dataset's class balance comes from selection, and the two cohorts differ in age and source, so precision on the combined set would not estimate pilot precision. This audit exposes low recall. It does not establish the pilot's real-world false-warning rate or prove the detection-quality gate.

## Reproduce locally

Use the original UCI SMS Spam Collection ZIP and `dataset/final_dataset_output.csv` from the researchers' repository. Source SHA-256 values for this run were `1587ea43e58e82b14ff1f5425c88e17f8496bfcdb67a583dbff9eefaf9963ce3` for the ZIP and `1bbd1e9e82c3ea023112207b80da268a5c4a07d2353c2b0898360ab037fa9a64` for the CSV.

```sh
audit_dir=$(mktemp -d)
python3 scripts/prepare-sms-audit.py /path/to/uci.zip /path/to/final_dataset_output.csv "$audit_dir/holdout.jsonl"
npm run --silent evaluate -- "$audit_dir/holdout.jsonl" > "$audit_dir/aggregate.json"
rm -- "$audit_dir/holdout.jsonl"
```

The intermediate JSONL contains message text and belongs in a private scratch directory. Keep the output of any reproducibility run limited to aggregate metrics.

## Follow-up regression comparison

A follow-up added advisory checks for linked delivery problems, account restrictions, and overdue charges. Public consumer advisories informed the checks. The text classifier weights and threshold stayed fixed. Scheme-less URLs may contribute an advisory cue. They never enter reputation checks or the verified enforcement path. [RBI KYC fraud advisory](https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=57244) · [FTC text scam advisory](https://consumer.ftc.gov/consumer-alerts/2025/04/unexpected-text-scam)

Re-running the same pinned inputs flagged **895 of 17,664 selected reports (5.07%)**, up from 856 (4.85%). The legacy legitimate cohort still had **5 warnings in 4,517 messages (0.11%)**. The follow-up fused Wilson 95% intervals were **4.75–5.40%** for warnings on selected reports and **0.05–0.26%** for legitimate warnings. Local rules alone flagged 584 reports and zero legitimate messages. The text-only baseline stayed unchanged.

This repeat is a regression comparison on a reused audit set. The coverage shortfall remains large, and the pilot's recall-lift gate remains unverified. The final measurement needs a fresh, representative set with adjudicated scam and legitimate records.

## Indian multilingual stress test

We also ran the offline detector on all 1,580 rows in the [Indian Scam SMS synthetic corpus](https://huggingface.co/datasets/Ridham115/indian-scam-sms-synthetic-audited/blob/45e92c38ba20e973ef3ff5d1893a0a710f622018/README.md) under CC BY 4.0. The input CSV SHA-256 was `45bde5f156a1a42698bab209e32bcd41b3639013d772f644cc3208ed39fb61e2`. The source mixes English, Hindi, and five code-mixed styles. Most labels came from generation and automated rules. Use these results to compare detector behavior on hard negatives and language variants. Deployment accuracy still needs human-adjudicated pilot data.

| Detector | Synthetic scams warned, out of 797 | Synthetic safe messages warned, out of 783 |
| --- | ---: | ---: |
| Previous fused detector | 144 (18.07%) | 38 (4.85%) |
| Fused detector with standalone credential advisories handled | 144 (18.07%) | 35 (4.47%) |

The change excludes a narrow class of standalone safety advice from the positive credential-request check. It preserves checks on a separate request for a code and on a same-sentence exception. The false-warning rate remains above the proposed 1% target on this stress test.

On the pinned public audit above, the same change reduced warnings on selected scam reports from 895 to 892 of 17,664 (5.05%). Warnings stayed at 5 of 4,517 legitimate messages. The three changed reports had a credential advisory and a text classifier signal as their previous basis for the warning. Their underlying labels were not independently readjudicated. Against rules alone, the strongest baseline within the observed false-warning budget, the fused recall lift was 1.74 percentage points (record-level interval 1.51–1.98 points). Both datasets leave the proposed quality target open.

To reproduce, map the source CSV's `row_id`, `topic`, `language`, and `text` to `id`, `campaign`, `language`, and `request.text` in the evaluator JSONL. Set `request.kind` to `sms`, `phase` to `holdout`, and map the source `safe` and `scam` labels to `legitimate` and `fraud`. Run `npm run --silent evaluate -- /path/to/holdout.jsonl`.
