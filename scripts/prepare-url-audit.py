"""Emit URL and label records from a permitted archive without opening any URLs."""
import argparse
import csv
import io
import json
import zipfile


def phiusiil(path):
    with zipfile.ZipFile(path) as archive:
        with archive.open("PhiUSIIL_Phishing_URL_Dataset.csv") as raw:
            for item in csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig")):
                if item["label"] not in {"0", "1"}:
                    raise ValueError("Unexpected PhiUSIIL label")
                yield item["URL"], item["label"] == "0"


def phreshphish(path):
    import pyarrow.parquet as pq

    for batch in pq.ParquetFile(path).iter_batches(columns=["url", "label"]):
        for url, label in zip(batch.column(0).to_pylist(), batch.column(1).to_pylist()):
            if label not in {"benign", "phish"}:
                raise ValueError("Unexpected PhreshPhish label")
            yield url, label == "phish"


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("source", choices=("phiusiil", "phreshphish"))
parser.add_argument("archives", nargs="+")
args = parser.parse_args()
for archive in args.archives:
    read = phiusiil if args.source == "phiusiil" else phreshphish
    for url, fraud in read(archive):
        print(json.dumps({"url": url, "fraud": fraud}, ensure_ascii=True))
