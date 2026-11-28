"""Project one licensed PhreshPhish Parquet shard into private bounded JSONL."""

import argparse
import json
import os

import pyarrow.parquet as pq


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("shard")
    parser.add_argument("output")
    args = parser.parse_args()
    with open(args.output, "x", encoding="utf-8", opener=lambda path, flags: os.open(path, flags, 0o600)) as output:
        for batch in pq.ParquetFile(args.shard).iter_batches(batch_size=100, columns=["url", "label", "html"]):
            for row in batch.to_pylist():
                if row["label"] not in {"phish", "benign"}:
                    raise ValueError("Unexpected PhreshPhish label")
                output.write(json.dumps({"url": row["url"], "label": row["label"],
                    "html": (row["html"] or "")[:262144]}, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
