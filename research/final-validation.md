# Agent007 final local validation

## Setup

- Fixed selection: 5 suspicious and 5 benign each for SMS, email, URL, and website (40 cases). The case IDs were chosen before this run and no cases were replaced based on results.
- Flow exercised: Qwen3 4B chooses one tool → specialist model returns evidence → Qwen3 4B decides the verdict.
- Website checks used saved HTML from the dataset, not live fetching. The four screenshot cases are synthetic local fixtures.
- This small, balanced integration set does not measure production accuracy or current threat status.

## Text and website results

| Kind | Correct verdict | Suspicious caught | Benign cleared | False negative | False positive | Unable | Wrong tool | Median time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| SMS | 10/10 | 5/5 | 5/5 | 0 | 0 | 0 | 1 | 12.5s |
| Email | 8/10 | 3/5 | 5/5 | 2 | 0 | 0 | 3 | 3.6s |
| URL | 9/10 | 5/5 | 4/5 | 0 | 1 | 0 | 0 | 4.2s |
| Website | 7/10 | 5/5 | 2/5 | 0 | 3 | 0 | 0 | 11.3s |

A wrong tool means Qwen selected a specialist for a different source category. A correct verdict with the wrong tool still counts as a routing error.

### Cases needing review

| Case ID | Source label | Observed verdict | Tool | Issue |
| --- | --- | --- | --- | --- |
| `00071e72c2e1dd66` | sms / suspicious | suspicious | `verify_email` | Wrong tool |
| `0022cde57d014dee` | email / suspicious | no_clear_indicators | `verify_sms` | Mismatch, Wrong tool |
| `0043f2b419520830` | email / suspicious | no_clear_indicators | `verify_sms` | Mismatch, Wrong tool |
| `004abea182aceb07` | email / suspicious | suspicious | `verify_sms` | Wrong tool |
| `0001c0ce97dd57a1` | url / benign | suspicious | `verify_url` | Mismatch |
| `030c80c970ce91f7` | website / benign | suspicious | `verify_website` | Mismatch |
| `0353f511ad6acd8f` | website / benign | suspicious | `verify_website` | Mismatch |
| `035ad905362b1ed1` | website / benign | suspicious | `verify_website` | Mismatch |

## Screenshot results

4/4 synthetic screenshots received the expected verdict.

| Fixture | Expected | Observed | Tool | Time |
| --- | --- | --- | --- | ---: |
| `benign-city-museum.png` | Benign | no_clear_indicators | `verify_screenshot` | 33s |
| `benign-public-library.png` | Benign | no_clear_indicators | `verify_screenshot` | 25s |
| `suspicious-bank-login.png` | Suspicious | suspicious | `verify_screenshot` | 28s |
| `suspicious-parcel-fee.png` | Suspicious | suspicious | `verify_screenshot` | 24s |

## Provenance and limits

- SMS: [UCI SMS Spam Collection](https://archive.ics.uci.edu/dataset/228/sms+spam+collection) and [IMC Smishing](https://github.com/reportsmishing/Smishing-Dataset-IMC25).
- Email: [Phishing Email Detection](https://huggingface.co/datasets/zefang-liu/phishing-email-dataset).
- URL: [PhiUSIIL](https://archive.ics.uci.edu/dataset/967/phiusil+phishing+url+dataset).
- Website: [PhreshPhish](https://huggingface.co/datasets/phreshphish/phreshphish).
- Screenshot fixtures: generated locally for this validation; no external source labels.
- Public dataset labels can be noisy and old. Some emails labeled phishing may be general spam or marketing. This suite deliberately retains source labels.
- Model outputs can vary. The URL specialist inspects the URL string; the website specialist saw saved page text; the screenshot specialist saw pixels. None verifies sender identity or ownership.

See `manual-test-cases.md` for all exact paste inputs and the four image files.
