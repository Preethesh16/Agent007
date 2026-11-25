"""Convert licensed archives for a local SMS audit. The JSONL contains message text."""
import argparse
import csv
import hashlib
import json
import os
import re
import unicodedata
import zipfile
from pathlib import Path

SCAM_COHORTS = {"banking", "delivery", "government", "telecom", "wrong number", "hey mum/dad"}
LANGUAGES = {"English": "en", "Hindi": "hi", "Kannada": "kn", "Spanish": "es", "Dutch": "nl", "French": "fr", "German": "de"}
DESTINATION_PLACEHOLDER = re.compile(r"<\s*(?:url|link)\s*>|\[\s*(?:url|link)\s*\]", re.IGNORECASE)


def rows(uci_archive, imc_csv):
    with zipfile.ZipFile(uci_archive) as archive:
        with archive.open("SMSSpamCollection") as messages:
            for line in messages:
                label, _, text = line.decode("utf-8-sig").rstrip("\r\n").partition("\t")
                if label == "ham":
                    yield "uci-ham", "und", "legitimate", text
    with imc_csv.open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source):
            if row["scam_type"] in SCAM_COHORTS:
                yield "imc-" + row["scam_type"].replace(" ", "-"), LANGUAGES.get(row["language"], "und"), "fraud", row["text"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("uci_zip", type=Path)
    parser.add_argument("imc_csv", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    seen = set()
    with open(args.output, "x", encoding="utf-8", opener=lambda path, flags: os.open(path, flags, 0o600)) as output:
        for cohort, language, label, original in rows(args.uci_zip, args.imc_csv):
            normalized = " ".join(unicodedata.normalize("NFKC", original).casefold().split())
            if not normalized or len(original.encode("utf-16-le")) // 2 > 16384:
                continue
            digest = hashlib.sha256(normalized.encode()).digest()
            if digest in seen:
                continue
            seen.add(digest)
            row = {"id": f"audit-{len(seen)}", "campaign": cohort, "language": language,
                   "phase": "holdout", "label": label, "request": {"kind": "sms", "text": original}}
            if cohort.startswith("imc-") and DESTINATION_PLACEHOLDER.search(original):
                row["destinationRedacted"] = True
            output.write(json.dumps(row, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
