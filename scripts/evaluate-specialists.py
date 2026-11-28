#!/usr/bin/env python3
"""Score the fixed suite through the same local service used by Agent007."""
import json
import sys
from collections import defaultdict
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

root = Path(__file__).resolve().parents[1]
suite_arg = next((a.split('=',1)[1] for a in sys.argv[1:] if a.startswith('--suite=')), None)
suite = root / 'work/datasets' / (suite_arg or 'selected-model-suite.jsonl')
only = next((a.split('=',1)[1].split(',') for a in sys.argv[1:] if a.startswith('--kinds=')), None)
results = []
for line in suite.open():
    row = json.loads(line)
    if only and row['kind'] not in only:
        continue
    payload = {k: row[k] for k in ('kind', 'text', 'url', 'html')}
    request = Request('http://127.0.0.1:8767/score',data=json.dumps(payload).encode(),
                      headers={'Content-Type':'application/json'})
    try:
        with urlopen(request, timeout=150) as response:
            prediction = json.load(response)
        score = prediction.get('score')
        detected = score >= 0.5 if isinstance(score, (int,float)) else prediction['label'] == 'brand-impersonation finding'
        result = {'id': row['id'], 'kind': row['kind'], 'fraud': row['fraud'],
                  'score': score, 'predictedFraud': detected}
    except (HTTPError, URLError, TimeoutError, ValueError, KeyError) as exc:
        result = {'id': row['id'], 'kind': row['kind'], 'fraud': row['fraud'],
                  'error': str(exc)[:160]}
    results.append(result)
    print(json.dumps(result), flush=True)
summary=defaultdict(lambda:{'n':0,'evaluated':0,'correct':0,'falsePositives':0,'falseNegatives':0})
for r in results:
    s=summary[r['kind']];s['n']+=1
    if 'predictedFraud' in r:
        s['evaluated']+=1;s['correct']+=r['predictedFraud']==r['fraud']
        s['falsePositives']+=r['predictedFraud'] and not r['fraud']
        s['falseNegatives']+=not r['predictedFraud'] and r['fraud']
report={'summary':dict(summary),'cases':results,'threshold':0.5,
        'note':'Raw specialist predictions only; Qwen end-to-end results are separate.'}
suffix=('-scope' if suite_arg == 'selected-email-scope.jsonl' else '') + ('-'+ '-'.join(only) if only else '')
path=root/f'work/datasets/selected-model-results{suffix}.json'
path.write_text(json.dumps(report,indent=2))
print('REPORT',path,flush=True)
