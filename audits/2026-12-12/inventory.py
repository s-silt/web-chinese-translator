"""Run from the repository root with Python 3.10+. No third-party dependencies."""

from collections import Counter, defaultdict
import gzip
import hashlib
import json
from pathlib import Path
import re
from statistics import median
import sys
import zlib

OUT = Path(__file__).resolve().parent
ROOT = OUT.parents[1]
DICT = ROOT / "public/dictionaries"
SOURCE = ROOT / "src/translation/dictionaries"
RESERVED = {"__proto__", "prototype", "constructor"}
# ECMAScript trim() also removes a byte order mark.
TRIM = "\t\n\v\f\r \xa0\u1680" + "".join(chr(c) for c in range(0x2000, 0x200B)) + "\u2028\u2029\u202f\u205f\u3000\ufeff"


def checked_object(items):
    result = {}
    for key, value in items:
        if key in result:
            raise ValueError(f"Duplicate key {key!r}")
        result[key] = value
    return result


def read_json(data, path):
    try:
        return json.loads(data.decode("utf-8"), object_pairs_hook=checked_object)
    except ValueError as error:
        raise ValueError(f"{path}: {error}") from error


def constant(source, name):
    body = re.search(rf"\bconst\s+{name}\s*=\s*\[([^\]]*)\]", source)
    if not body:
        raise ValueError(f"Missing {name} declaration")
    values = re.findall(r"""['"]([\w-]+)['"]""", body[1])
    if not values or len(set(values)) != len(values):
        raise ValueError(f"Empty or duplicate {name}")
    return set(values)


def valid_string(value, limit):
    return (isinstance(value, str) and value.strip(TRIM) == value
            and 0 < len(value.encode("utf-16le")) <= limit * 2)


def require_set(actual, expected, where):
    if actual != expected:
        raise ValueError(f"{where} missing {sorted(expected-actual)}, unexpected {sorted(actual-expected)}")


def inventory():
    source = (SOURCE / "index.ts").read_text("utf8")
    langs = constant(source, "DICTIONARY_LANGUAGES")
    categories = constant(source, "DICTIONARY_CATEGORIES")
    limit = re.search(r"\bconst\s+MAX_FIXED_ENTRIES\s*=\s*([0-9_]+)", source)
    if not limit:
        raise ValueError("Missing MAX_FIXED_ENTRIES")
    cap = int(limit[1])
    meta_path = SOURCE / "metadata.json"
    metadata = read_json(meta_path.read_bytes(), meta_path)
    ids, hosts = {"common"}, []
    for item in metadata:
        name = item["id"]
        if (name in ids or not re.fullmatch("[a-z0-9-]+", name) or not item["label"].strip()
                or item["category"] not in categories or item.get("optionalHost", True) is not True
                or not isinstance(item["hosts"], list) or not item["hosts"]
                or not all(re.fullmatch("[a-z0-9.-]+", host) for host in item["hosts"])):
            raise ValueError(f"Invalid metadata for {name}")
        ids.add(name)
        hosts.extend(item["hosts"])
    stats = Counter(sites=len(metadata), unique_ids=len(ids)-1, hosts=len(hosts),
                    unique_hosts=len(set(hosts)), install_sites=sum(not m.get("optionalHost") for m in metadata))
    if len(langs) != 14 or len(metadata) != 101 or stats["install_sites"] != 27:
        raise ValueError("Language/site totals diverge from scripts/preflight.ts")
    require_set({d.name for d in DICT.iterdir()}, langs, DICT)
    sizes, counts, payloads = [], [], []
    hashes = defaultdict(list)
    reference, per_language = {}, {}
    for lang in sorted(langs, key=lambda name: (name != "zh-CN", name)):
        directory = DICT / lang
        require_set({p.name for p in directory.iterdir()}, {f"{i}.json" for i in ids}, directory)
        current, pairs, keys, common = Counter(), set(), set(), {}
        for name in sorted(ids, key=lambda item: (item != "common", item)):
            path = directory / f"{name}.json"
            rel = path.relative_to(ROOT).as_posix()
            raw = path.read_bytes()
            table = read_json(raw, rel)
            if not isinstance(table, dict) or not 0 < len(table) <= cap:
                raise ValueError(f"Invalid table shape or size in {rel}")
            for key, value in table.items():
                if key in RESERVED or not valid_string(key, 200) or not valid_string(value, 400):
                    raise ValueError(f"Invalid entry {key!r} in {rel}")
            if lang == "zh-CN":
                reference[name] = set(table)
            else:
                require_set(set(table), reference[name], rel)
            sizes.append((len(raw), rel))
            counts.append((len(table), rel))
            hashes[hashlib.sha256(raw).hexdigest()].append(rel)
            current.update(files=1, bytes_raw=len(raw), entries=len(table),
                           bytes_gzip_6=len(gzip.compress(raw, 6, mtime=0)),
                           bytes_deflate6=len(zlib.compress(raw, 6)) - 6,
                           source_equals_target=sum(k == v for k, v in table.items()))
            keys.update(table)
            pairs.update(table.items())
            if name == "common":
                common = table
                continue
            current.update(common_same=sum(common.get(k) == v for k, v in table.items()),
                           common_override=sum(k in common and common[k] != v for k, v in table.items()))
            # Compact unfiltered one-site JSON estimate, not runtime IPC or heap usage.
            merged = {**common, **table}
            compact = json.dumps(merged, ensure_ascii=False, separators=(",", ":")).encode("utf8")
            payloads.append((len(compact), lang, name, len(merged)))
        current.update(distinct_keys=len(keys), distinct_pairs=len(pairs),
                       repeated_key_values_within_lang=current["entries"] - len(pairs))
        stats.update(current)
        per_language[lang] = dict(current)

    messages = ROOT / "public/_locales"
    locales = {}
    require_set({p.name for p in messages.iterdir()}, {"zh_CN", "zh_TW", "ja", "ko", "en"}, messages)
    manifest = (ROOT / "wxt.config.ts").read_text("utf8")
    required = set(re.findall(r"__MSG_([a-zA-Z0-9_]+)__", manifest))
    for path in sorted(messages.iterdir()):
        file = path / "messages.json"
        table = read_json(file.read_bytes(), file)
        require_set(set(table), required, file)
        if not all(isinstance(item["message"], str) and item["message"].strip() for item in table.values()):
            raise ValueError(f"Empty or invalid message in {file}")
        locales[path.name] = sorted(table)
    return {
        "ok": True, "errors": [], "stats": stats, "languages": per_language, "manifest_locales": locales,
        "largest": max(sizes), "smallest": min(sizes), "median_file_bytes": median(n for n, _ in sizes),
        "largest_entry_count": max(counts), "raw_unfiltered_merge_payload": {
            "minimum": min(payloads), "median_bytes": median(n for n, *_ in payloads), "maximum": max(payloads)
        }, "identical_byte_groups": [g for g in hashes.values() if len(g) > 1],
    }


if __name__ == "__main__":
    try:
        report = inventory()
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        report = {"ok": False, "errors": [str(error)]}
    if len(sys.argv) > 1:
        Path(sys.argv[1]).write_text(json.dumps(report, indent=2, ensure_ascii=True) + "\n", "utf8")
    if not report["ok"]:
        sys.exit(json.dumps(report))
    print("PASS", json.dumps(report["stats"], sort_keys=True))
    print("Language directories:", len(report["languages"]), "Manifest locales:", len(report["manifest_locales"]))
    print("Unfiltered site+common sample:", report["raw_unfiltered_merge_payload"])
