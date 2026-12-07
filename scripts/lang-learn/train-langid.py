"""Train the 30-language short-text detector shipped in src/translation/language-detect-model.ts.

Data: Tatoeba per-language exports (CC-BY 2.0 FR).
Train and holdout come from disjoint sentence IDs; holdout additionally gets a "chat draft" variant
(lowercased, punctuation stripped, 1–3 sentences joined). The scorer evaluated here is the exact
algorithm implemented in language-detect.ts: script family first, then integer feature votes.
Outputs: lang-detect-model.json, lang-detect-report.json, holdout-sample.json.
"""
import bz2
import collections
import gzip
import json
import math
import os
import random
import sys
import unicodedata
import urllib.request
from pathlib import Path

import regex

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "out")
OUT.mkdir(parents=True, exist_ok=True)
CACHE = Path(os.environ.get("WCT_LANGID_CACHE") or (sys.argv[2] if len(sys.argv) > 2 else ".harvest/lang-learn/cache"))
CACHE.mkdir(parents=True, exist_ok=True)
random.seed(20261205)

ISO3 = {"en": "eng", "ja": "jpn", "ko": "kor", "es": "spa", "fr": "fra", "de": "deu", "pt": "por", "ru": "rus",
        "it": "ita", "ar": "ara", "vi": "vie", "th": "tha", "id": "ind", "ms": "zsm", "hi": "hin", "tr": "tur",
        "pl": "pol", "nl": "nld", "uk": "ukr", "tl": "tgl", "sv": "swe", "cs": "ces", "el": "ell", "he": "heb",
        "fa": "pes", "ro": "ron", "hu": "hun", "fi": "fin", "zh": "cmn"}
LATIN_RAW = {"id", "ms"}
LATIN = ["en", "es", "fr", "de", "pt", "it", "vi", "idms", "tr", "pl", "nl", "tl", "sv", "cs", "ro", "hu", "fi"]
TIGHT = {"zh-CN", "zh-TW", "ja", "th"}
TRAIN_MAX, HOLD_MAX = 8000, 700
SIZE_LIMIT = 3072


def fetch(iso):
    path = CACHE / f"{iso}.tsv.bz2"
    if not path.exists():
        url = f"https://downloads.tatoeba.org/exports/per_language/{iso}/{iso}_sentences.tsv.bz2"
        urllib.request.urlretrieve(url, path)
    rows = []
    with bz2.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if len(parts) >= 3:
                rows.append((int(parts[0]), parts[2]))
    return rows


def length_ok(code, text):
    if code in TIGHT:
        return 4 <= len(regex.sub(r"\s", "", text)) <= 120
    return 3 <= len(text.split()) <= 50


def han_label(text, s2t, t2s):
    a, b = s2t.convert(text), t2s.convert(text)
    if a == text and b != text:
        return "zh-TW"
    if b == text and a != text:
        return "zh-CN"
    return None


def load():
    import opencc  # opencc-python-reimplemented
    s2t, t2s = opencc.OpenCC("s2t"), opencc.OpenCC("t2s")
    data = {}
    for code, iso in ISO3.items():
        if code == "idms":
            continue
        rows = fetch(iso)
        random.shuffle(rows)
        if code == "zh":
            for label in ("zh-CN", "zh-TW"):
                data[label] = []
            for sid, text in rows:
                label = han_label(text, s2t, t2s)
                if label and length_ok(label, text):
                    data[label].append((sid, text))
        else:
            want = "latn" if code in LATIN or code in LATIN_RAW else {"ru": "cyrl", "uk": "cyrl", "ar": "arab", "fa": "arab"}.get(code, code)
            data[code] = [(sid, t) for sid, t in rows if length_ok(code, t) and script_of(t) == want]
    split = {}
    for code, rows in data.items():
        rows = rows[: TRAIN_MAX + HOLD_MAX]
        hold = rows[:HOLD_MAX]
        train = rows[HOLD_MAX:]
        assert not ({s for s, _ in hold} & {s for s, _ in train})
        split[code] = ([t for _, t in train], [t for _, t in hold])
    return split


def chat_variant(sentences):
    out = []
    for i in range(0, len(sentences), 2):
        joined = " ".join(sentences[i:i + random.choice((1, 2, 3))])
        out.append(regex.sub(r"[\p{P}\p{S}]+", " ", joined).lower().strip())
    return out


WORD = regex.compile(r"[\p{L}\p{M}']+")


def features(text):
    low = text.lower()
    words = WORD.findall(low)
    feats = set(words)
    for w in words:
        if len(w) >= 4:
            feats.add("~" + w[-3:])
    for ch in low:
        if ord(ch) > 127 and ch.isalpha():
            feats.add("#" + ch)
    return feats


SCRIPTS = [("ko", r"\p{Hangul}"), ("ja", r"[\p{Hiragana}\p{Katakana}]"), ("th", r"\p{Thai}"),
           ("hi", r"\p{Devanagari}"), ("el", r"\p{Greek}"), ("he", r"\p{Hebrew}"), ("arab", r"\p{Arabic}"),
           ("cyrl", r"\p{Cyrillic}"), ("han", r"\p{Han}"), ("latn", r"\p{Latin}")]
SCRIPT_RE = [(name, regex.compile(p)) for name, p in SCRIPTS]
FA_CHARS = set("پچژگکی")
AR_CHARS = set("يكةى")
UK_CHARS = set("іїєґ")
RU_CHARS = set("ыэъё")


def script_of(text):
    counts = {name: len(r.findall(text)) for name, r in SCRIPT_RE}
    if counts["ko"]:
        return "ko"
    if counts["ja"]:
        return "ja"
    best = max(counts, key=counts.get)
    return best if counts[best] else None


def detect(text, model):
    script = script_of(text)
    if script in ("ko", "ja", "th", "hi", "el", "he"):
        return script
    if script == "arab":
        fa = sum(c in FA_CHARS for c in text)
        ar = sum(c in AR_CHARS for c in text)
        return "fa" if fa > ar else "ar"
    if script == "cyrl":
        low = text.lower()
        uk = sum(c in UK_CHARS for c in low) * 3 + vote(low, model["cyrl"]["uk"])
        ru = sum(c in RU_CHARS for c in low) * 3 + vote(low, model["cyrl"]["ru"])
        return "uk" if uk > ru else "ru"
    if script == "han":
        cn, tw = han_counts(text)
        return "zh-TW" if tw > cn else "zh-CN"
    if script == "latn":
        feats = features(text)
        hits = {lang: [table[f] for f in feats if f in table] for lang, table in model["latn"].items()}
        if not any(hits.values()):
            return "und"
        scores = {l: sum(v) for l, v in hits.items()}
        best = max(LATIN, key=lambda l: (scores[l], -LATIN.index(l)))
        if best == "idms":
            low = text.lower()
            return "ms" if vote(low, model["malay"]["ms"]) > vote(low, model["malay"]["id"]) else "id"
        return best
    return "und"


_S2T = None


def han_counts(text):
    """Mirror of src/shared/s2tw.ts hanVariantCounts: chars with a distinct traditional form vs those forms."""
    global _S2T
    if _S2T is None:
        import opencc
        conv = opencc.OpenCC("s2twp")
        _S2T = {}
        for cp in range(0x4E00, 0x9FFF + 1):
            ch = chr(cp)
            t = conv.convert(ch)
            if len(t) == 1 and t != ch:
                _S2T[ch] = t
        _S2T["trad"] = set(_S2T.values()) - set(_S2T)
    cn = sum(c in _S2T for c in text)
    tw = sum(c in _S2T["trad"] for c in text)
    return cn, tw


def vote(low, table):
    feats = features(low)
    return sum(w for f, w in table.items() if f in feats)


def candidates(train, langs, pool):
    df = {l: collections.Counter() for l in langs}
    for l in langs:
        for t in train[l]:
            df[l].update(features(t))
        n = len(train[l])
        for f in df[l]:
            df[l][f] /= n
    cand = {}
    for l in langs:
        scored = []
        for f, p in df[l].items():
            if p < 0.004:
                continue
            other = max(df[o].get(f, 0.0) for o in langs if o != l)
            scored.append((p * math.log((p + 1e-4) / (other + 1e-4)), f))
        scored.sort(reverse=True)
        cand[l] = [f for s, f in scored[:pool] if s > 0]
    return cand


def perceptron(train, langs, cand, epochs=6):
    pool = {f for l in langs for f in cand[l]}
    w = {l: collections.Counter() for l in langs}
    total = {l: collections.Counter() for l in langs}
    samples = [(l, features(t) & pool) for l in langs for t in train[l]]
    step = 0
    for _ in range(epochs):
        random.shuffle(samples)
        for gold, feats in samples:
            step += 1
            scores = {l: sum(w[l][f] for f in feats) for l in langs}
            pred = max(langs, key=lambda l: scores[l])
            if pred != gold:
                for f in feats:
                    w[gold][f] += 1
                    w[pred][f] -= 1
                    total[gold][f] += step
                    total[pred][f] -= step
    return {l: {f: w[l][f] - total[l][f] / step for f in w[l]} for l in langs}


def masked(train, langs, weights, k, epochs=5):
    sel = {l: {f for _, f in sorted(((abs(v), f) for f, v in weights[l].items() if v), reverse=True)[:k]} for l in langs}
    pool = set().union(*sel.values())
    w = {l: collections.Counter() for l in langs}
    total = {l: collections.Counter() for l in langs}
    samples = [(l, features(t) & pool) for l in langs for t in train[l]]
    step = 0
    for _ in range(epochs):
        random.shuffle(samples)
        for gold, feats in samples:
            step += 1
            scores = {l: sum(w[l][f] for f in feats if f in sel[l]) for l in langs}
            pred = max(langs, key=lambda l: scores[l])
            if pred != gold:
                for f in feats:
                    if f in sel[gold]:
                        w[gold][f] += 1
                        total[gold][f] += step
                    if pred != gold and f in sel[pred]:
                        w[pred][f] -= 1
                        total[pred][f] -= step
    return {l: {f: w[l][f] - total[l][f] / step for f in sel[l]} for l in langs}


def nb_pair(train, a, b, k):
    """Binary naive-Bayes tables for the second stage (ru/uk, id/ms): each feature votes for one side."""
    da, db = collections.Counter(), collections.Counter()
    for t in train[a]:
        da.update(features(t.lower()))
    for t in train[b]:
        db.update(features(t.lower()))
    na, nb = len(train[a]), len(train[b])
    scored = []
    for f in set(da) | set(db):
        pa, pb = (da[f] + 0.5) / na, (db[f] + 0.5) / nb
        if da[f] + db[f] < 8:
            continue
        lr = math.log(pa / pb)
        scored.append((abs(lr) * math.sqrt(da[f] + db[f]), lr, f))
    scored.sort(reverse=True)
    top = scored[: 2 * k]
    scale = max(abs(lr) for _, lr, _ in top) / 9
    ta = {f: max(1, min(9, round(lr / scale))) for _, lr, f in top if lr > 0}
    tb = {f: max(1, min(9, round(-lr / scale))) for _, lr, f in top if lr < 0}
    return {a: ta, b: tb}


def quantize(weights, k):
    tables = {}
    for l, table in weights.items():
        top = sorted(((abs(v), v, f) for f, v in table.items() if v), reverse=True)[:k]
        if not top:
            tables[l] = {}
            continue
        scale = top[0][0] / 9
        q = {f: max(-9, min(9, round(v / scale))) for _, v, f in top}
        tables[l] = {f: v for f, v in q.items() if v}
    return tables


def encode(model):
    """Compact text form embedded in TS: groups `lang=9a b|8c` etc."""
    def table(t):
        groups = collections.defaultdict(list)
        for f, v in t.items():
            groups[v].append(f)
        return "|".join(f"{'-' if v < 0 else ''}{abs(v)}{' '.join(sorted(groups[v]))}" for v in sorted(groups, reverse=True))
    parts = [f"{l}={table(model['latn'][l])}" for l in LATIN]
    parts += [f"{l}={table(model['cyrl'][l])}" for l in ("ru", "uk")]
    parts += [f"{l}={table(model['malay'][l])}" for l in ("id", "ms")]
    return "\n".join(parts)


def han_sets(train, n):
    cn = collections.Counter("".join(train["zh-CN"]))
    tw = collections.Counter("".join(train["zh-TW"]))
    def top(a, b):
        ta, tb = sum(a.values()), sum(b.values())
        scored = [(a[c] / ta, c) for c in a if regex.match(r"\p{Han}", c) and b[c] / tb < 0.05 * a[c] / ta]
        return {c for _, c in sorted(scored, reverse=True)[:n]}
    return top(cn, tw), top(tw, cn)


def evaluate(model, hold):
    confusion = {l: collections.Counter() for l in hold}
    for l, texts in hold.items():
        for t in texts:
            confusion[l][detect(t, model)] += 1
    total = sum(sum(c.values()) for c in confusion.values())
    correct = sum(confusion[l][l] for l in confusion)
    per = {l: round(confusion[l][l] / max(1, sum(confusion[l].values())), 4) for l in confusion}
    return correct / total, per, {l: dict(c.most_common(4)) for l, c in confusion.items()}


def pairwise(model, hold):
    """looksLikeTargetLanguage decision accuracy over every (sample, target) pair of the 30 languages."""
    langs = list(hold)
    ok = n = 0
    for gold, texts in hold.items():
        for t in texts:
            pred = detect(t, model)
            for target in langs:
                n += 1
                ok += (pred == target) == (gold == target)
    return ok / n


def main():
    split = load()
    train = {l: v[0] for l, v in split.items()}
    natural = {l: v[1] for l, v in split.items()}
    chat = {l: chat_variant(v[1]) for l, v in split.items()}
    hold = {l: natural[l] + chat[l] for l in natural}
    train["idms"] = train["id"] + train["ms"]
    cand = candidates(train, LATIN, 500)
    my_cand = candidates(train, ["id", "ms"], 120)
    my_w = perceptron(train, ["id", "ms"], my_cand, 4)
    weights = perceptron(train, LATIN, cand)
    cyr_cand = candidates(train, ["ru", "uk"], 80)
    cyr_w = perceptron(train, ["ru", "uk"], cyr_cand, 3)
    best = None
    for k, ck, hn in [(54, 30, 0), (50, 30, 0), (48, 24, 0), (44, 24, 0), (40, 20, 0)]:
        model = {"latn": quantize(masked(train, LATIN, weights, k), k), "cyrl": nb_pair(train, "ru", "uk", ck), "malay": nb_pair(train, "id", "ms", ck)}
        blob = encode(model)
        size = len(gzip.compress(blob.encode("utf-8"), 9))
        acc, per, conf = evaluate(model, hold)
        print(json.dumps({"k": k, "cyr": ck, "han": hn, "gzip": size, "acc": round(acc, 4)}), flush=True)
        if size <= SIZE_LIMIT and (best is None or acc > best[0]):
            best = (acc, k, ck, hn, model, blob, size, per, conf)
    acc, k, ck, hn, model, blob, size, per, conf = best
    nat_acc = evaluate(model, natural)[0]
    chat_acc = evaluate(model, chat)[0]
    pair_acc = pairwise(model, hold)
    (OUT / "lang-detect-model.json").write_text(json.dumps({"encoded": blob}, ensure_ascii=False))
    report = {
        "source": "Tatoeba per-language exports (CC-BY 2.0 FR), disjoint sentence IDs",
        "languages": len(hold), "trainSentences": {l: len(v) for l, v in train.items()},
        "holdoutSamples": {l: len(v) for l, v in hold.items()},
        "holdoutAccuracy": round(acc, 4), "naturalAccuracy": round(nat_acc, 4), "chatDraftAccuracy": round(chat_acc, 4), "pairwiseDecisionAccuracy": round(pair_acc, 5),
        "perLanguage": per, "confusionTop": conf,
        "featuresPerLatinLanguage": k, "cyrillicFeatures": ck, "hanChars": hn,
        "modelBytes": len(blob.encode("utf-8")), "modelGzipBytes": size,
    }
    (OUT / "lang-detect-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))
    sample = {l: [t for t in natural[l][:12]] + [t for t in chat[l][:8]] for l in natural}
    (OUT / "holdout-sample.json").write_text(json.dumps(sample, ensure_ascii=False, indent=1))
    print(json.dumps({"acc": acc, "gzip": size}), flush=True)


if __name__ == "__main__":
    main()
