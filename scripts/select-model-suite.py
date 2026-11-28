#!/usr/bin/env python3
"""Create a reproducible, balanced four-category suite from local source datasets."""
import csv
import hashlib
import io
import json
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

root = Path(__file__).resolve().parents[1]
data = root / 'work/datasets'
out = root / 'work/datasets/selected-model-suite.jsonl'
groups = defaultdict(list)


def add(kind, label, text='', url='', html='', source=''):
    if not (text or url):
        return
    key = hashlib.sha256((kind + '\0' + source + '\0' + text[:300] + url).encode()).hexdigest()
    groups[(kind, label)].append({'id': key[:16], 'kind': kind, 'fraud': label,
                                   'text': text[:8000], 'url': url[:4096],
                                   'html': html[:700000], 'source': source})


with zipfile.ZipFile(data / 'uci-sms.zip') as z:
    for line in z.read('SMSSpamCollection').decode('utf-8', errors='replace').splitlines():
        if '\t' in line:
            label, text = line.split('\t', 1)
            if label == 'ham':
                add('sms', False, text=text, source='UCI SMS Spam Collection')
with (data / 'imc-smishing.csv').open(encoding='utf-8-sig') as f:
    for row in csv.DictReader(f):
        add('sms', True, text=row['text'], source='IMC Smishing')
csv.field_size_limit(sys.maxsize)
with (data / 'phishing-email-english.csv').open(encoding='utf-8-sig') as f:
    for row in csv.DictReader(f):
        label = row['Email Type'].strip()
        if label in ('Safe Email', 'Phishing Email'):
            add('email', label == 'Phishing Email', text=row['Email Text'],
                source='Phishing Email Detection (English)')
with zipfile.ZipFile(data / 'phiusiil-url.zip') as z:
    f = io.TextIOWrapper(z.open('PhiUSIIL_Phishing_URL_Dataset.csv'), encoding='utf-8-sig')
    for row in csv.DictReader(f):
        add('url', row['label'] == '0', url=row['URL'], source='PhiUSIIL')
with (data / 'phresh-test-000.jsonl').open() as f:
    for line in f:
        row = json.loads(line)
        add('website', row['label'] == 'phish', url=row['url'], html=row['html'],
            source='PhreshPhish test')

selected = []
for key, values in sorted(groups.items()):
    values.sort(key=lambda r: r['id'])
    selected.extend(values[:6])
with out.open('w') as f:
    for row in selected:
        f.write(json.dumps(row, ensure_ascii=False) + '\n')
scope_groups = defaultdict(list)
with (data / 'spaphish-v5.csv').open(encoding='utf-8-sig') as f:
    for row in csv.DictReader(f):
        text = 'Subject: ' + row['subject'] + '\n\n' + row['body']
        label = row['Label'] == '1'
        key = hashlib.sha256(('email_scope\0' + text[:300]).encode()).hexdigest()
        scope_groups[label].append({'id': key[:16], 'kind': 'email', 'fraud': label,
                                    'text': text[:8000], 'url': '', 'html': '',
                                    'source': 'SpaPhish v5 (Spanish)'})
with (data / 'selected-email-scope.jsonl').open('w') as f:
    for values in scope_groups.values():
        for row in sorted(values, key=lambda r: r['id'])[:6]:
            f.write(json.dumps(row, ensure_ascii=False) + '\n')
print(json.dumps({'path': str(out), 'counts': {str(k): min(6, len(v)) for k,v in groups.items()}}, indent=2))
