"""Fit a small integer score on anonymous Chromium DOM snapshots. Usage: python disambiguation-train.py capture.json model.json
Holds out entire sites. Real observations retain their individual labels; counterfactual replay happens only in the local evaluation.
"""
import argparse
from collections import Counter
from itertools import product
import json
from pathlib import Path
import time
from urllib.parse import urlparse

WORDS = ("Run", "Close", "Open", "Check", "Actions", "Release", "View")
CONTROL = {"button", "a", "summary", "label", "option", "menuitem", "select"}
ROLES = {"button", "option", "tab", "menuitem", "menuitemradio", "menuitemcheckbox", "combobox", "link"}
PROSE = {"p", "article", "blockquote", "figcaption"}
ERROR_ROLES = {"alert", "log"}


def features(shape):
    nodes = shape['ancestors'][:4]
    return (int(any(n['tag'] in CONTROL or n['role'] in ROLES for n in nodes)),
            int(any(n['tag'] in PROSE for n in nodes)), int(any(n['role'] in ERROR_ROLES for n in nodes)),
            int(any(n['aria'] for n in nodes)), int(shape['neighborWords'] >= 2))


def train(capture):
    observed = {}
    for page in capture['pages']:
        host = urlparse(page['finalUrl']).hostname
        def keep(row):
            marker = json.dumps([page['url'], row], sort_keys=True)
            observed[marker] = dict(host=host, url=page['url'], **row)
        for row in page['samples']:
            keep(row)
        for action in page['actions']:
            for surf in action['fresh']:
                for term in surf['terms']:
                    if term['text'] in WORDS and (term['shape']['ancestors'][0]['tag'] in CONTROL
                      or any(n['role'] in ROLES for n in term['shape']['ancestors'][:4])):
                        keep(dict(source=term['text'], label='ui', shape=term['shape']))
    if not observed:
        raise ValueError('No collected DOM observations')
    # Complete origins are held out; identical structural layouts per host/class have unit weight.
    hosts = sorted({r['host'] for r in observed.values()})
    # The shadcn alert page contributes independent real error markup to the holdout.
    held = [h for h in ('headlessui.com', 'ui.shadcn.com', 'gist.github.com') if h in hosts]
    if not held:
        raise ValueError('No independent holdout origin')
    def partition(test):
        return [r for r in observed.values() if (r['host'] in held) == test]
    tr, te = partition(False), partition(True)
    train_hosts, test_hosts = {r['host'] for r in tr}, {r['host'] for r in te}
    if train_hosts & test_hosts or not tr or not te:
        raise ValueError('Invalid origin split')
    def dedup(rows):
        return {(r['host'], json.dumps(r['shape'],sort_keys=True), r['label']): r for r in rows}.values()
    train_counts=Counter((features(r['shape']), r['label']=='ui') for r in dedup(tr))
    def loss(weights, samples):
        fp=fn=tp=tn=0
        for (x,label),count in samples.items():
            pred=sum(v*w for v,w in zip((1,)+x,weights))>0
            if pred and label: tp+=count
            elif pred: fp+=count
            elif label: fn+=count
            else: tn+=count
        return dict(falsePositive=fp,lostControl=fn,truePositive=tp,trueNegative=tn)
    candidates = product((0,1,2),(1,2,3),(-3,-2,-1),(-3,-2,-1),(0,1),(-2,-1,0))
    def rank(w):
        m=loss(w,train_counts)
        return m['falsePositive'] + m['lostControl']*5, m['lostControl'], sum(abs(i) for i in w)
    best=min(candidates,key=rank)
    test_counts=Counter((features(r['shape']),r['label']=='ui') for r in dedup(te))
    return dict(words=WORDS,weights=best,trainHosts=sorted(train_hosts),holdoutHosts=sorted(test_hosts),
                uniqueTrainLayouts=sum(train_counts.values()),uniqueHoldoutLayouts=sum(test_counts.values()),
                trainCounts=dict(Counter(r['label'] for r in tr)),testCounts=dict(Counter(r['label'] for r in te)),
                trainScore=loss(best,train_counts),testScore=loss(best,test_counts),
                observedExactHoldout=dict(Counter(r['source'] for r in te if r['source'] and r['shape']['words']==1)),
                holdout=list(dedup(te)),gridCandidates=486)


if __name__ == '__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('capture',type=Path); cli.add_argument('model',type=Path)
    cli.add_argument('--supplement',type=Path,action='append',default=[])
    args=cli.parse_args()
    t=time.monotonic()
    pages=[row for file in [args.capture,*args.supplement] for row in json.loads(file.read_bytes())['pages']]
    model=train({'pages':pages})
    model['trainingSeconds']=time.monotonic()-t
    args.model.write_text(json.dumps(model,ensure_ascii=False))
    print(json.dumps({k:v for k,v in model.items() if k!='holdout'}))
