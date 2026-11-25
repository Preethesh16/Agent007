"""Evaluate a frozen experimental SMS model without storing weights or message text."""
import argparse
from collections import Counter, defaultdict
import csv
import hashlib
import io
import json
import math
import os
from pathlib import Path
import random
import re
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
import zlib

FEATURE_COUNT = 16384
LABELS = {"ham": 0, "smishing": 1}
OOXML = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def masked(text):
    text = unicodedata.normalize("NFKC", text).casefold()
    text = re.sub(r"https?://[^\s<>]+|www\.[^\s<>]+", " zzurlzz ", text)
    text = re.sub(r"\b[\w.%-]+@[\w.-]+\.[a-z]{2,}\b", " zzmailzz ", text)
    return re.sub(r"\d+", "0", text)


def template_key(text):
    return " ".join(re.findall(r"\w+", masked(text)))


def hashed_terms(text):
    words = re.findall(r"\w+", masked(text))
    terms = {"w:" + word for word in words}
    terms.update("b:" + left + " " + right for left, right in zip(words, words[1:]))
    phrase = " " + " ".join(words) + " "
    terms.update("c:" + phrase[i:i + size] for size in (3, 4, 5)
                 for i in range(len(phrase) - size + 1))
    return {zlib.crc32(term.encode()) & (FEATURE_COUNT - 1) for term in terms}


def development_rows(archive_path, excluded):
    with zipfile.ZipFile(archive_path) as archive:
        member = next(name for name in archive.namelist() if name.endswith("/Dataset_5971.zip"))
        with zipfile.ZipFile(io.BytesIO(archive.read(member))) as inner:
            stream = io.StringIO(inner.read("Dataset_5971.csv").decode("utf-8-sig"))
            seen = set()
            for row in csv.DictReader(stream):
                label, text = row["LABEL"].casefold(), row["TEXT"]
                key = template_key(text)
                if (label not in LABELS or not key or key in excluded or key in seen
                        or len(text.encode("utf-16-le")) // 2 > 16384):
                    continue
                seen.add(key)
                yield key, LABELS[label], hashed_terms(text)


def challenge_rows(workbook, excluded):
    with zipfile.ZipFile(workbook) as archive:
        root = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))
    rows = root.findall("m:sheetData/m:row", OOXML)
    def values(row):
        return {"".join(filter(str.isalpha, cell.attrib["r"])): "".join(cell.itertext()) for cell in row}
    header = values(rows[0])
    if header.get("B") != "Raw_text" or header.get("C") != "Labels":
        raise ValueError("Unexpected challenge workbook columns.")
    for row in rows[1:]:
        cells = values(row)
        text, label = cells["B"], cells["C"]
        if label not in {"0", "1"}:
            raise ValueError("Unexpected challenge label.")
        if template_key(text) not in excluded:
            yield int(label), text


def train(data):
    frequencies = Counter(index for _, features in data for index in features)
    idf = {index: math.log((1 + len(data)) / (1 + count)) + 1
           for index, count in frequencies.items() if count >= 3}

    def scale(features):
        vector = [(index, idf[index]) for index in sorted(features) if index in idf]
        magnitude = math.sqrt(sum(value * value for _, value in vector)) or 1
        return [(index, value / magnitude) for index, value in vector]

    weights = [0.0] * FEATURE_COUNT
    bias = 0.0

    def score(vector):
        return bias + sum(weights[index] * value for index, value in vector)

    prepared = [(label, scale(features)) for label, features in data]
    sampler = random.Random(7)
    for epoch in range(60):
        rate = .65 / (1 + epoch * .035)
        gradient = [0.0] * FEATURE_COUNT
        intercept = 0.0
        for label, vector in sampler.sample(prepared, len(prepared)):
            error = 1 / (1 + math.exp(-score(vector))) - label
            intercept += error
            for index, value in vector:
                gradient[index] += error * value
        bias -= rate * intercept / len(prepared)
        for index in frequencies:
            weights[index] -= rate * (gradient[index] / len(prepared) + .0005 * weights[index])
    return lambda features: score(scale(features))


def summarize(rows):
    counts = {"legitimate": {"total": 0, "warned": 0}, "scam": {"total": 0, "warned": 0}}
    for label, warned in rows:
        cohort = counts["scam" if label else "legitimate"]
        cohort["total"] += 1
        cohort["warned"] += int(warned)
    return counts


def regional_experiment(path):
    groups = defaultdict(list)
    with path.open(encoding="utf-8") as stream:
        for line in stream:
            row = json.loads(line)
            request = row["request"]
            if (request["kind"] != "sms" or row["label"] not in {"fraud", "legitimate"}
                    or row["phase"] != "holdout"):
                raise ValueError("Regional input must be a previously untouched SMS holdout.")
            groups[template_key(request["text"])].append((int(row["label"] == "fraud"), request["text"]))

    training, calibration, holdout = [], [], []
    excluded = Counter()
    for key, rows in groups.items():
        if not key or len({label for label, _ in rows}) != 1:
            excluded["ambiguous"] += len(rows)
            continue
        excluded["duplicates"] += len(rows) - 1
        slot = int.from_bytes(hashlib.sha256(key.encode()).digest()[:4], "little") % 10
        split = training if slot < 6 else calibration if slot < 8 else holdout
        label, text = rows[0]
        split.append((label, hashed_terms(text)))
    if any({label for label, _ in split} != {0, 1} for split in (training, calibration, holdout)):
        raise ValueError("Each regional split needs both SMS labels.")

    score = train(training)
    legitimate_scores = sorted((score(features) for label, features in calibration if label == 0), reverse=True)
    threshold = legitimate_scores[len(legitimate_scores) // 100]
    return {
        "trainingByLabel": Counter(label for label, _ in training),
        "calibration": summarize((label, score(features) > threshold) for label, features in calibration),
        "holdout": summarize((label, score(features) > threshold) for label, features in holdout),
        "excluded": excluded,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mendeley_archive", type=Path, nargs="?")
    parser.add_argument("audit_jsonl", type=Path, nargs="?")
    parser.add_argument("--urdu-challenge", type=Path)
    parser.add_argument("--candidate-output", type=Path)
    parser.add_argument("--regional-split", type=Path)
    args = parser.parse_args()
    if args.regional_split:
        if any((args.mendeley_archive, args.audit_jsonl, args.urdu_challenge, args.candidate_output)):
            parser.error("--regional-split is a standalone experiment")
        print(json.dumps(regional_experiment(args.regional_split), indent=2))
        return
    if not args.mendeley_archive or not args.audit_jsonl:
        parser.error("Provide the development archive and audit JSONL, or --regional-split")
    with args.audit_jsonl.open(encoding="utf-8") as stream:
        records = [json.loads(line) for line in stream]
    if not records or any(row["phase"] != "holdout" or row["request"]["kind"] != "sms"
                          or row["label"] not in {"fraud", "legitimate"} for row in records):
        raise ValueError("Input must contain only SMS holdout rows.")
    audit_keys = {template_key(row["request"]["text"]) for row in records}

    training, validation, development_keys = [], [], set()
    for key, label, features in development_rows(args.mendeley_archive, audit_keys):
        development_keys.add(key)
        bucket = int.from_bytes(hashlib.sha256(key.encode()).digest()[:4], "little") % 5
        (training if bucket else validation).append((label, features))

    if any({label for label, _ in split} != {0, 1} for split in (training, validation)):
        raise ValueError("Training and development must each contain both SMS labels.")
    score = train(training)
    validation_scores = [(label, score(features)) for label, features in validation]
    negatives = sorted((value for label, value in validation_scores if label == 0), reverse=True)
    threshold = negatives[len(negatives) // 100]
    audit_predictions = [(row["label"] == "fraud", score(hashed_terms(row["request"]["text"])) > threshold)
                         for row in records]
    result = {"trainingByLabel": Counter(label for label, _ in training),
              "development": summarize((label, value > threshold) for label, value in validation_scores),
              "publicAudit": summarize(audit_predictions)}
    if args.urdu_challenge:
        rows = challenge_rows(args.urdu_challenge, development_keys)
        result["romanUrduChallenge"] = summarize((label, score(hashed_terms(text)) > threshold) for label, text in rows)
    if args.candidate_output:
        flagged = [row["id"] for row, (_, warn) in zip(records, audit_predictions, strict=True) if warn]
        with open(args.candidate_output, "x", encoding="utf-8",
                  opener=lambda path, flags: os.open(path, flags, 0o600)) as output:
            json.dump(flagged, output)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
