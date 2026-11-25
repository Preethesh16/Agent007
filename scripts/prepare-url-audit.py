"""Emit URL and label records from a permitted archive without opening any URLs."""
import argparse
import csv
import io
import json
import zipfile


def phiusiil(path, with_html):
    if with_html:
        raise ValueError("Use the original page snapshots for the website experiment")
    with zipfile.ZipFile(path) as archive:
        with archive.open("PhiUSIIL_Phishing_URL_Dataset.csv") as raw:
            for item in csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig")):
                if item["label"] not in {"0", "1"}:
                    raise ValueError("Unexpected PhiUSIIL label")
                yield {"url": item["URL"], "fraud": item["label"] == "0"}


def phreshphish(path, with_html):
    import pyarrow.parquet as pq

    columns = ["url", "label", "html"] if with_html else ["url", "label"]
    for batch in pq.ParquetFile(path).iter_batches(batch_size=256, columns=columns):
        for item in batch.to_pylist():
            if item["label"] not in {"benign", "phish"}:
                raise ValueError("Unexpected PhreshPhish label")
            output = {"url": item["url"], "fraud": item["label"] == "phish"}
            if with_html:
                html = item["html"] or ""
                output.update(html=html[:262144], clipped=len(html) > 262144)
            yield output


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("source", choices=("phiusiil", "phreshphish"))
parser.add_argument("archives", nargs="+")
parser.add_argument("--with-html", action="store_true", help="include bounded static HTML for the website experiment")
args = parser.parse_args()
for archive in args.archives:
    read = phiusiil if args.source == "phiusiil" else phreshphish
    for item in read(archive, args.with_html):
        print(json.dumps(item, ensure_ascii=True))
