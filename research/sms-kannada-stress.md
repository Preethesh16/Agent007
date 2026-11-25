# Kannada SMS stress test

25 November 2026. Compared the detector at `9d0eaaa` with two advisory checks for Kannada and mixed-script messages. The checks recognize a banking credential disclosure request, or a reported account restriction paired with a direction to use a link. [Reserve Bank of India KYC advisory](https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=52216)

The offline input was `indic_test_suite_clean.csv` at dataset revision `34e2c413aefd2e8f2a6e93177a155f29733290a5`. Its SHA-256 was `d7a7ede0b4c17e62a726eed5259ce7483d09590d313d306aa4510126f65472cb`. The publisher labels the dataset synthetic. NFKC, case folding and whitespace normalization found one pair with conflicting labels. Both records were excluded. [Dataset card](https://huggingface.co/datasets/anmolshrivastav/scam_ham_india_14_languages)

| Test cohort | Scam messages warned before | Scam messages warned after | Legitimate warnings after |
| --- | ---: | ---: | ---: |
| Kannada | 0 / 50 | 1 / 50 | 0 / 50 |
| All 14 language categories | 33 / 699 | 34 / 699 | 0 / 699 |

The published Kannada subset added one account-link warning. Crafted fixtures separately exercised direct credential requests and legitimate security notices. The checks are advisory, and link wording alone cannot establish a verified reputation match or block a destination.

For reproduction, map the CSV `text` to `request.text`, with `request.kind=sms` and `phase=holdout`. Use `kn` for Kannada, map `ham` and `scam` to `legitimate` and `fraud`, and use an explicit unknown-campaign value. Run `npm run --silent evaluate -- /path/to/holdout.jsonl` and retain the aggregate output.

The published Dravidian SMS corpus includes collected Kannada messages with spam and ham labels. Its spam class includes promotions. A separate fraud label review and access to representative Karnataka pilot examples are still needed to measure real-world recall and legitimate warning rates. [Dravidian corpus authors](https://sites.google.com/cse.nits.ac.in/ramanujamge/publications/datasets-offered)

## Browser selection path

The same corpus was scored through the generic `message` input, which matches the browser's text-selection path. Sharing the rule-based message checks increased warnings from 10 to 22 of 699 scam examples, including one Kannada example. Both revisions warned on zero of 699 legitimate examples. The experimental SMS text classifier is scoped to the explicit SMS input. Repeat the comparison by changing `request.kind` to `message` for every row and running the evaluator before and after this change.
