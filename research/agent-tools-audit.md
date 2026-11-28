# Qwen tool flow and public-data audit

27 November 2026. This is a historical audit of the earlier rule-based prototype, not a deployment accuracy claim. The current Qwen-to-specialist-model flow and selected tests are documented in [specialist-model-results.md](specialist-model-results.md). The flow below no longer describes the manual **Check** path.

## Flow

The user pastes content and presses Check. Qwen3 4B Instruct receives that paste as untrusted data and chooses a bounded tool call. `verify_sms` checks message wording, lure combinations, the prototype SMS signal, and exact link reputation. `verify_email` parses pasted From, Reply-To and Subject lines, checks wording and destinations, and leaves authentication unavailable because pasted headers cannot prove SPF or DKIM. Original `.eml` files use the separate MIME parser. `verify_url` checks the exact destination, known brand lookalikes and displayed link differences. `verify_website` uses a bounded passive HTML fetch on desktop or a captured page; it extracts visible text, sensitive fields, and form destinations. `verify_message` handles other text and embedded links. The tools return evidence IDs and coverage, never their own advisory verdict. Qwen returns a structured kind, verdict, action and cited IDs. The app validates those outputs. A signed exact URL threat match remains a safety fallback if Qwen fails.

The website fetch makes one HTTP(S) GET with DNS pinned to a checked public address, default ports only, no redirects, cookies, subresources or script execution, an 8-second timeout and a 256 KiB HTML limit. It rejects private/reserved IP answers. A failed fetch leaves page coverage unavailable. Reputation comes from a configured signed policy or local Web Risk bridge; an unlisted URL is not proof of safety. The browser extension has no passive fetch for pasted URLs, so its URL tool uses the available reputation and URL evidence.

## Real labeled data checked

| Data | Scope | Result | Reading |
| --- | --- | --- | --- |
| [UCI SMS Spam Collection](https://archive.ics.uci.edu/dataset/228/sms+spam+collection) ham and [IMC 2025 reported smishing](https://github.com/reportsmishing/Smishing-Dataset-IMC25) selected categories | 4,517 deduplicated legitimate SMS; 17,664 deduplicated reported scams | Existing SMS evidence rules warned on 5 legitimate (0.11%) and 1,839 reported scams (10.41%). | Most reported scams still lacked a warning. The two cohorts differ by source and time; the mixed precision is not an operational estimate. IMC categories are report labels and many URLs are redacted. |
| [UCI PhiUSIIL URL corpus](https://archive.ics.uci.edu/dataset/967/phiusil-phishing-url-dataset) | 100,945 phishing URLs and 134,850 benign URLs | The URL tool found a structural or configured-brand signal in 1,552 phishing and 24 benign URLs. | These are evidence counts, not Qwen verdicts. Most phishing URLs have no signal from the current narrow rules. Source features derived from webpage content were excluded from this URL-only check. |
| [SpaPhish v5](https://data.mendeley.com/datasets/hz2d6gz7pc/5) | 1,395 original emails; 1,317 dated, normalized unique subject/body rows in this check: 654 phish and 663 legitimate | The pasted email tool found a rule signal in 8 phishing and 9 legitimate messages; it passed a bounded original text excerpt to Qwen. | The public corpus lacks original sender and authenticated headers, so that part of the email tool cannot be measured here. These are evidence counts, not verdicts. The previous v4 study remains in [email audit](email-spanish-audit.md). |
| [PhreshPhish v1.0.1](https://huggingface.co/datasets/phreshphish/phreshphish) `data/test-000.parquet` | 1,000 stored URL/HTML snapshots: 453 phish and 547 benign | Passive page projection observed 799 pages. It found a sensitive form in 36 phish and 46 benign pages; structural mismatch evidence in 3 phish and 0 benign. | A form alone is not a phishing label. These sparse findings show that the static tool cannot reliably classify websites by itself. Qwen can inspect a bounded visible-text excerpt, but its website accuracy has not been established by this audit. |

The UCI SMS ZIP SHA-256 was `1587ea43e58e82b14ff1f5425c88e17f8496bfcdb67a583dbff9eefaf9963ce3`; the IMC CSV was `1bbd1e9e82c3ea023112207b80da268a5c4a07d2353c2b0898360ab037fa9a64`. The PhiUSIIL ZIP was `0a639fd03aea6308c5b1c10c92aa23c2ce1505447a9137271865cd0badc9a59a`; the SpaPhish v5 CSV was `656b2245d58da72d640680e5c2a168673a130b38607f2a427c773bbb167e995e`; the PhreshPhish shard was `9ae7908b64cc75669e4be4cbd0fec884ac2b3f4984211eacfbf013a2ada12851`. These original files and projected rows were kept in ignored `work/datasets/` locally. No live dataset URLs were opened.

## Live Qwen routing sample

After adding bounded message excerpts, a fixed-hash sample of 4 IMC scam SMS and 4 UCI legitimate SMS gave 4 suspicious scam responses and 4 abstentions for legitimate messages. Qwen selected the general-message tool in all eight cases because the pasted text carried no transport metadata. Four abstentions initially failed validation because Ollama answered in prose rather than calling a tool. After adding structured Qwen routing as a fallback, a smaller fixed-hash sample of 2 scam and 2 legitimate rows produced 2 suspicious scam responses and 2 legitimate abstentions; all four completed as Qwen decisions. Individual checks took 33–42 seconds. Labels were never sent to the model. These tiny reused public samples are integration checks, not an accuracy estimate. The model may have encountered public material during pretraining, and a pasted short text cannot prove whether it originated as SMS or chat.

## Reproduce

```sh
python3 scripts/prepare-sms-audit.py /private/uci-sms.zip /private/imc-smishing.csv /private/sms-holdout.jsonl
npm run --silent evaluate -- /private/sms-holdout.jsonl
npm run --silent evaluate:agent -- /private/sms-holdout.jsonl 8
python3 scripts/prepare-url-audit.py phiusiil /private/phiusiil-url.zip | npm run --silent evaluate:url
python3 scripts/prepare-email-audit.py /private/spaphish-v5.csv --text-only | npm run --silent evaluate:email
```

For the PhreshPhish test shard, install `pyarrow` in a private environment, then run `python scripts/prepare-website-audit.py /private/test-000.parquet /private/phresh-test-000.jsonl` and `npm run --silent evaluate:website -- /private/phresh-test-000.jsonl`. This evaluates tool evidence only, without live fetch, reputation or Qwen. The original shard is a convenience sample rather than a fresh campaign-separated test. See the [source card](https://huggingface.co/datasets/phreshphish/phreshphish) for dataset construction and licensing.

## Research basis and limits

[Google Web Risk Lookup](https://docs.cloud.google.com/web-risk/docs/lookup-api) reports list matches and expiry; no list match only means the URL was not on those lists at lookup time. [OWASP SSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html) informed the public-address, DNS-pinning and redirect rules for passive fetches. [FTC text scam guidance](https://consumer.ftc.gov/consumer-alerts/2025/04/unexpected-text-scam) supports checking unexpected payment or account links through known channels. Dataset labels, source periods, redaction and class balance limit transfer to real user pastes. The agent should not present “no clear indicators” as proof that content is safe.
