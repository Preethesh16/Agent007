"""Fit a research-only Spanish email score from SpaPhish audit JSONL."""

import argparse
import json
import math
import re
import unicodedata


CONDITIONS = {
    "credential_request": r"\b(?:verific\w*|confirm\w*|actualiz\w*|ingres\w*|introduzc\w*|proporcion\w*|inici\w*|valid\w*)\b.{0,60}\b(?:cuenta|contrasena|credenciales|codigo|sesion|datos)\b",
    "payment_request": r"\b(?:realiz\w*|efectu\w*|envi\w*|abon\w*|actualiz\w*|cambi\w*)\b.{0,55}\b(?:pago|transferencia|cuenta bancaria|deposito)\b",
    "account_restriction": r"\b(?:suspend\w*|bloque\w*|restric\w*|desactiv\w*|cancel\w*)\b.{0,48}\b(?:cuenta|acceso|tarjeta)\b|\b(?:cuenta|acceso|tarjeta)\b.{0,48}\b(?:suspend\w*|bloque\w*|restric\w*|desactiv\w*|cancel\w*)\b",
    "link_direction": r"\b(?:haga|haz|hacer|de)\s+(?:clic|click)\b|\b(?:siguiente|este|el)\s+(?:enlace|vinculo)\b",
    "time_pressure": r"\b(?:urgente|inmediatamente|ultim[oa] aviso|plazo|antes de que|24 horas|48 horas)\b",
}
PATTERNS = {name: re.compile(pattern) for name, pattern in CONDITIONS.items()}
FEATURE_NAMES = [*PATTERNS, "directed_sensitive_action", "restricted_sensitive_action"]
WARNING_BUDGET = 0.01


def features(text):
    text = "".join(c for c in unicodedata.normalize("NFKD", text.casefold())
                   if not unicodedata.combining(c))
    text = re.sub(r"https?://[^\s<>]+", " ", text)
    text = " ".join(text.split())
    signals = {name: bool(pattern.search(text)) for name, pattern in PATTERNS.items()}
    sensitive = signals["credential_request"] or signals["payment_request"]
    return [*signals.values(), sensitive and signals["link_direction"],
            sensitive and (signals["account_restriction"] or signals["time_pressure"])]


def score(row, weights):
    return 1 / (1 + math.exp(-(weights[0] + sum(w * x for w, x in zip(weights[1:], row)))))


def fit(rows):
    weights = [0.0] * (len(FEATURE_NAMES) + 1)
    for _ in range(300):
        gradient = [0.0] * len(weights)
        for row, label in rows:
            error = score(row, weights) - label
            for index, value in enumerate([1, *row]):
                gradient[index] += error * value
        weights = [weight - 0.4 * (delta / len(rows) + (0.02 * weight if i else 0))
                   for i, (weight, delta) in enumerate(zip(weights, gradient))]
    return weights


def rate(warnings, total):
    p = warnings / total
    z = 1.9599639845
    denominator = 1 + z * z / total
    upper = (p + z * z / (2 * total) + z * math.sqrt((p * (1 - p) + z * z / (4 * total)) / total)) / denominator
    return {"warnings": warnings, "total": total, "rate": p, "upper95": upper}


def report(rows, weights, threshold):
    result = {}
    for name, positive in (("falseWarnings", False), ("recall", True)):
        probabilities = [score(row, weights) for row, label in rows if label == positive]
        if not probabilities:
            raise ValueError("All splits must contain both email classes.")
        result[name] = rate(sum(p > threshold for p in probabilities), len(probabilities))
    return result


def experiment(path):
    fitting, calibration, holdout = [], [], []
    with open(path, encoding="utf-8") as source:
        for line in source:
            record = json.loads(line)
            row = features(record["request"]["text"]), record["label"] == "fraud"
            if record["phase"] == "holdout":
                holdout.append(row)
            elif int(record["id"][:8], 16) % 4 == 0:
                calibration.append(row)
            else:
                fitting.append(row)
    if not all(len({label for _, label in rows}) == 2 for rows in (fitting, calibration, holdout)):
        raise ValueError("All splits must contain both email classes.")
    weights = fit(fitting)
    benign = sorted((score(row, weights) for row, label in calibration if not label), reverse=True)
    allowed = int(WARNING_BUDGET * len(benign))
    threshold = benign[allowed]
    print(json.dumps({
        "warningBudget": WARNING_BUDGET,
        "threshold": threshold,
        "coefficients": dict(zip(["intercept", *FEATURE_NAMES], weights)),
        "fittingRows": len(fitting),
        "calibration": report(calibration, weights, threshold),
        "laterHoldout": report(holdout, weights, threshold),
    }, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("projected_jsonl")
    experiment(parser.parse_args().projected_jsonl)
