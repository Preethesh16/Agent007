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

## Destination coverage and family contact switches

The pinned public audit contains explicit URL or link placeholders in **8,180 of 17,664** scam reports (46.31%). The preparation script marks those rows. The evaluator reports them separately and excludes them from the unlisted recall comparison. It keeps their original text for the overall measurement. Reports without an explicit marker may still have missing context. [IMC artifact](https://github.com/reportsmishing/Smishing-Dataset-IMC25) · [Paper](https://dspace.networks.imdea.org/handle/20.500.12761/2003)

With the family contact warning enabled, the detector warned on **439 of 8,180** redacted reports (5.37%) and **477 of 9,484** reports without a marker (5.03%). In an offline sensitivity check, substituting the same reserved example-domain URL for each marker increased warnings in the redacted cohort to **1,908 of 8,180** (23.33%). The substitution tests the effect of supplying a destination cue. It can also produce artificial domain mismatches, so it cannot estimate accuracy on original messages or validate reputation.

The family warning requires a family greeting, a claimed number or phone change, and a request to switch contacts or channels. It advises checking through a known contact. On the reused audit it raised 24 additional warnings in the 193 family-impersonation reports, moving the overall scam count from 892 to **916 of 17,664** (5.19%). The count in the legacy legitimate cohort stayed at **5 of 4,517**. The synthetic Indian challenge stayed at **144 of 797** scams and **35 of 783** safe messages warned. There are too few legitimate family contact-switch examples here to estimate the new warning's precision. [Australian Cyber Security Centre guidance](https://www.cyber.gov.au/sites/default/files/2025-06/2025_ACSC_How_to_us_the_internet_securely_A_guide_for_seniors.pdf)

For the unmarked public cohort, the measured lift over eligible rules alone is **1.57 percentage points** (record-level interval **1.26–1.88**). The 10-point pilot target remains open. A fresh pilot holdout needs consented, independently labeled messages with original destinations retained privately and legitimate family contact changes represented.

## Link instructions and reply or callback requests

26 November 2026. Compared the detector at `2028672` with a rules-only change to the message evidence used by the fused detector. No classifier weights or thresholds changed. The account restriction rule can now use an explicit English direction to open a link even when the URL is absent, as the earlier Kannada check already did. The other changes detect direct banking credential replies in English, Hindi and mixed scripts, and disputed-transaction messages that direct the reader to a phone number they supply. These observations are advisory. The scanner never infers or verifies a destination from a missing link or a supplied callback number. [FTC text scam advisory](https://consumer.ftc.gov/consumer-alerts/2025/04/unexpected-text-scam) · [RBI KYC guidance](https://www.rbi.org.in/FinancialEducation/FLW2026/English/69656_RBI%20FLW%20KYC%20Fraud%20POSM_Leaflet%20A5.pdf)

| Reused cohort | Scam warnings before | Scam warnings after | Legitimate warnings before | Legitimate warnings after |
| --- | ---: | ---: | ---: | ---: |
| UCI and IMC public audit | 921 / 17,664 | 1,839 / 17,664 | 5 / 4,517 | 5 / 4,517 |
| Indian Scam SMS synthetic audit | 145 / 797 | 152 / 797 | 35 / 783 | 36 / 783 |
| 14-language Indic synthetic set | 34 / 699 | 34 / 699 | 0 / 699 | 0 / 699 |

On the public audit, the account-link cue produced 917 additional warnings and the callback cue produced one. Warnings rose from 439 to 961 among the 8,180 reports with explicit redaction markers, and from 482 to 878 among the 9,484 selected reports without those markers. No placeholder was replaced with a URL. On the Indian synthetic corpus, credential requests accounted for five additional scam warnings. The callback cue accounted for two additional scam warnings and one additional safe warning. The 14-language holdout was prepared as in the [Kannada stress report](sms-kannada-stress.md).

Public recall reached 10.41% on these selected reports. That is a before-and-after comparison on reused data. The legacy legitimate cohort and the synthetic sets leave current real-world false-warning rates unresolved. The Indian synthetic audit still exceeds the 1% target. Default background advisory settings stay off for the browser's optional chat warnings.
