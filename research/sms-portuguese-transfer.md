# Portuguese mobile-money SMS transfer audit

The Linux pilot detector at `6ed89a8` was evaluated offline on the independent MOZ-Smishing release. The authors collected and annotated Portuguese mobile-money messages. The released CSV revision is `1092f9d9a545b29ae6be030ee9713b615fc2d987`, and its SHA-256 is `814a11d9b05741c4b47eb0d0784b1fd12a2a076f83a714a9908bdda594986ab8`. [ACL paper](https://aclanthology.org/2025.africanlp-1.23/) · [Dataset](https://huggingface.co/datasets/MOZNLP/MOZ-Smishing)

Use `source=sms` and retain original text for scoring. Exclude the 400 Facebook records. Normalize with NFKC, Unicode case folding, and whitespace collapse for duplicate checks. Exclude all eight records in groups with conflicting labels and collapse three extra same-label copies. The normalized keys showed zero exact matches with the checked public SMS audit, Indian synthetic challenge, training fixtures, and evaluation fixtures. Campaign and time metadata are unavailable in this release. The deduplication check cannot establish campaign independence.

| Offline path | Scam messages warned, out of 546 | Legitimate messages warned, out of 1,604 |
| --- | ---: | ---: |
| Rules only | 0 | 0 |
| Text classifier alone | 1 | 19 |
| Combined verdict | 0 | 0 |

The combined detector's 95% Wilson upper bounds were 0.70% for recall and 0.24% for legitimate warnings. This test found no detectable transfer to the Portuguese cohort. It ran without live reputation or model inference, and does not estimate accuracy for the Karnataka pilot.

To repeat, convert the cleaned CSV to evaluator JSONL. Use the source ID, label and message text. Set `phase=holdout`, `language=pt`, `request.kind=sms`, and use a common campaign field indicating unknown source campaigns. Map the released labels to `legitimate` and `fraud`, then run `npm run --silent evaluate -- /path/to/holdout.jsonl`. Retain only the aggregate output for sharing.

## Regional training experiment

After recording the frozen detector results, a separate experiment tested how much language-specific examples might help. It masked links, email addresses and digit runs, grouped identical normalized templates, and removed 249 extra copies. A fixed hash split assigned templates to training, calibration, and internal holdout in approximate 60/20/20 proportions. The existing hashed word and character model used training records only. The cutoff was fixed from the calibration legitimate messages under a 1% point-estimate warning budget.

| Split | Scam messages warned | Legitimate messages warned |
| --- | ---: | ---: |
| Calibration | 79 of 122 (64.75%) | 2 of 251 (0.80%) |
| Internal holdout | 70 of 97 (72.16%) | 1 of 270 (0.37%) |

The internal holdout is from the same collection and has no time or campaign metadata. The 95% Wilson interval for legitimate warnings extends above 1%. The candidate remains experimental. This result supports testing region-specific training with independently collected examples before changing the pilot detector.

Repeat with `python3 scripts/experiment-sms-model.py --regional-split /path/to/holdout.jsonl`. The experiment prints aggregate counts and holds the weights in memory.
