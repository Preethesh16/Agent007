"""Project SpaPhish v4 into Agent007's offline email evaluator."""

import argparse
import csv
import hashlib
import json
import re
import sys
import unicodedata
from collections import Counter


MAX_TEXT = 16_384
MAX_URL = 4096
MAX_LINKS = 24
HOLDOUT_YEAR = 2025
WEB_URL = re.compile(r"(?:https?://|\bwww\.)[^\s<>\"']+", re.I)


def clip(text, limit):
    return text.encode("utf-16-le")[: 2 * limit].decode("utf-16-le", errors="ignore")


def template_id(subject, body):
    text = unicodedata.normalize("NFKC", f"{subject}\n{body}").casefold()
    text = WEB_URL.sub(" URL ", text)
    text = re.sub(r"\b[^\s@]+@[^\s@]+\.[^\s@]+", " EMAIL ", text)
    text = re.sub(r"\d+", " N ", text)
    return hashlib.sha256(" ".join(re.findall(r"\w+", text)).encode()).hexdigest()


def project(path, text_only):
    csv.field_size_limit(1_000_000)
    counts = Counter()
    records = {}
    conflicts = set()
    with open(path, newline="", encoding="utf-8-sig") as source:
        header = source.readline()
        source.seek(0)
        # SpaPhish v4 used semicolons; the published v5 CSV uses commas.
        rows = csv.DictReader(source, delimiter="," if header.count(",") > header.count(";") else ";")
        required = {"date", "Label", "subject", "body", "urls", "attachments_count"}
        if not required.issubset(rows.fieldnames or []):
            raise ValueError("Expected the SpaPhish v4 semicolon-delimited CSV.")
        for row in rows:
            if row["Label"] not in {"0", "1"}:
                raise ValueError("Unknown SpaPhish label.")
            if not row["date"]:
                counts["undated"] += 1
                continue
            year = re.fullmatch(r"\d{2}/\d{2}/(20\d{2})", row["date"])
            if not year:
                raise ValueError("Unexpected SpaPhish date format.")
            when = int(year[1])
            subject, body = row["subject"], row["body"]
            key = template_id(subject, body)
            label = "fraud" if row["Label"] == "1" else "legitimate"
            if key in records:
                counts["duplicateRecords"] += 1
                if records[key][1]["label"] != label:
                    conflicts.add(key)
                if records[key][0] <= when:
                    continue
            text = f"{subject}\n{body}".strip()
            request = {"kind": "email", "text": clip(text, MAX_TEXT)}
            if not text_only:
                serialized = row["urls"]
                links = []
                if serialized.startswith("[") and serialized.endswith("]"):
                    links = serialized[1:-1].split(", ")
                elif serialized:
                    counts["incompleteLinkLists"] += 1
                attachments = int(row["attachments_count"])
                if not 0 <= attachments <= 1000:
                    raise ValueError("Invalid SpaPhish attachment count.")
                request["links"] = [
                    {"url": url} for url in dict.fromkeys(links)
                    if url.lower().startswith(("http://", "https://")) and not any(c.isspace() for c in url)
                    and clip(url, MAX_URL) == url
                ][:MAX_LINKS]
                request["attachmentCount"] = attachments
            records[key] = (when, {
                "id": key, "campaign": key, "language": "es",
                "phase": "development" if when < HOLDOUT_YEAR else "holdout",
                "label": label, "request": request
            })
    counts["conflictingTemplates"] = len(conflicts)
    for key, (_, record) in records.items():
        if key in conflicts:
            continue
        counts[f'{record["phase"]}_{record["label"]}'] += 1
        print(json.dumps(record, ensure_ascii=False))
    print(json.dumps(counts, sort_keys=True), file=sys.stderr)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive_csv")
    parser.add_argument("--text-only", action="store_true", help="Omit archived links and attachment counts.")
    args = parser.parse_args()
    project(args.archive_csv, args.text_only)
