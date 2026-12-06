"""Colab GPU：按「站点 + 职业领域 + 目标语言」把 25–35 个界面词打包成编号 JSON 一次生成译文，再逐条硬校验。
用法：python translate.py <packet.json> <result.json> [--langs ja,ko] [--resume 已有结果.json] [--model 模型]
只用 Colab 预装的 torch + transformers（bf16、sdpa、左侧填充、inference_mode）。
流程：zh-CN 轮（同时剔除不是固定界面文字的采集词）→ 其余语言（附 zh-CN 译文消歧）→ 违例或缺失的词条单条补跑两轮；
仍不合格的词条记入 dropped，由 apply.ts 只收各语言齐全的词条。
"""
import argparse
import json
import re
import sys
import time
from collections import defaultdict

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

BATCH_ITEMS = 30
GEN_BATCH = 40
RETRY_ROUNDS = 2

LANG_NAME = {
    "zh-CN": "Simplified Chinese (mainland China)",
    "zh-TW": "Traditional Chinese as used in Taiwan",
    "ja": "Japanese", "ko": "Korean", "es": "Spanish", "fr": "French", "de": "German",
    "pt": "Brazilian Portuguese", "ru": "Russian", "it": "Italian", "ar": "Modern Standard Arabic",
    "vi": "Vietnamese", "th": "Thai", "id": "Indonesian",
}
LANG_RULES = {
    "zh-CN": "Use 你, never 您. Put one space between Chinese characters and Latin letters or digits (e.g. 3 天, API 密钥).",
    "zh-TW": "Use Taiwan software terminology (台灣正體中文), e.g. 設定, 檔案, 資料, 程式碼, 使用者, 搜尋, 影片, 訊息, 預設, 儲存, 建立, 載入, 匯入, 匯出, 範本, 帳戶. Never output simplified characters. Use 你, never 您. Put one space between Chinese characters and Latin letters or digits.",
    "ja": "Follow Japanese software UI conventions (e.g. 設定, 保存, 共有). Do not add spaces between Japanese words.",
    "ko": "Follow Korean software UI conventions. Never use Chinese characters (Hanja).",
    "de": "Follow German software UI conventions; capitalize nouns.",
    "fr": "Follow French software UI conventions; use sentence case.",
    "es": "Follow Spanish software UI conventions; use sentence case.",
    "pt": "Follow Brazilian Portuguese software UI conventions; use sentence case.",
    "it": "Follow Italian software UI conventions; use sentence case.",
    "ru": "Follow Russian software UI conventions.",
    "ar": "Follow Arabic software UI conventions; keep Latin brand names in Latin script.",
    "vi": "Follow Vietnamese software UI conventions.",
    "th": "Follow Thai software UI conventions; keep Latin brand names in Latin script.",
    "id": "Follow Indonesian software UI conventions.",
}
SCRIPT = {
    "ru": r"[\u0400-\u04FF]", "ar": r"[\u0600-\u06FF]", "th": r"[\u0E00-\u0E7F]",
    "ko": r"[\uAC00-\uD7AF\u1100-\u11FF]", "ja": r"[\u3040-\u30FF\u4E00-\u9FFF]",
    "zh-CN": r"[\u4E00-\u9FFF]", "zh-TW": r"[\u4E00-\u9FFF]",
}
HAN = re.compile(r"[\u3400-\u9FFF]")
KANA = re.compile(r"[\u3040-\u30FF]")
HANGUL = re.compile(r"[\uAC00-\uD7AF\u1100-\u11FF]")
FOREIGN = re.compile(r"[\u0400-\u04FF\u0600-\u06FF\u0E00-\u0E7F\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]")
# 必须原样保留的记号：占位符、快捷键、数字、带内部大写的品牌词（GitHub、BibTeX）
PROTECTED = re.compile(r"\{[^}]+\}|%[sd]|⌘|\b(?:Ctrl|Shift|Alt|Cmd)\+\w+|\d+|\b[A-Za-z]*[a-z][A-Z][A-Za-z]*\b")
# 不译的技术缩写（YTD、EPS、FAQ 等行业里常译出的缩写不在此列）
ACRONYMS = re.compile(r"\b(?:API|PDF|CSV|URL|DNS|SSL|TLS|HTTPS?|SQL|JSON|HTML|CSS|SDK|CLI|IDE|GPU|CPU|DSN|SSO|SEO|CRM|CMS|MP3|WAV|ZIP|QR|RSS|IP|ISBN|DOI|PMID|ORCID|CI/CD|KV|WAF|TTL|MRR|SKU|NFT|LaTeX|TeX|GraphQL)\b")
DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹๐๑๒๓๔๕๖๗๘๙", "0123456789" * 3)
UNSAFE = {"__proto__", "prototype", "constructor"}
MISSING = object()


def log(*parts):
    sys.stdout.write(" ".join(str(p) for p in parts) + "\n")
    sys.stdout.flush()


def zh_tw_checker(spec):
    simplified = set(spec["simplifiedOnly"])
    words = re.compile("|".join(map(re.escape, spec["traditionalWords"])))
    accepted = spec["accepted"]
    mainland = [(a, b) for a, b in spec["mainland"]]

    def check(value):
        rest = words.sub("", value)
        bad = [c for c in dict.fromkeys(rest) if c in simplified]
        text = value
        for word in accepted:
            text = text.replace(word, "")
        terms = [(a, b) for a, b in mainland if a in text]
        return bad, terms
    return check


SOFT = "reads as Chinese, not Japanese"


def problems(lang, key, value, label, zh_tw, zh_refs=(), ja_foreign=frozenset()):
    """违例说明列表；空列表表示合格。SOFT 为软性违例：补跑仍如此则接受"""
    if not isinstance(value, str):
        return ["missing"]
    value = value.strip()
    out = []
    if not value or len(value) > 400:
        return ["empty or too long"]
    if lang not in ("zh-CN", "zh-TW", "ja") and HAN.search(value):
        out.append("contains Chinese characters")
    if lang != "ko" and HANGUL.search(value):
        out.append("contains Korean")
    if lang != "ja" and KANA.search(value):
        out.append("contains Japanese kana")
    if lang not in ("ru", "ar", "th", "ko", "ja", "zh-CN", "zh-TW") and FOREIGN.search(value):
        out.append("contains non-Latin script")
    script = SCRIPT.get(lang)
    if script and not re.search(script, value) and re.search(r"[a-z]{3}", key) and len(key.split()) > 1:
        out.append("not translated")
    normalized = value.translate(DIGITS)
    for token in PROTECTED.findall(key) + ACRONYMS.findall(key):
        if token not in normalized:
            out.append(f"must keep '{token}' unchanged")
    if label in key and label not in value:
        out.append(f"must keep brand '{label}' unchanged")
    if lang in ("zh-CN", "zh-TW") and "您" in value:
        out.append("use 你 instead of 您")
    # 日文译文没有假名、却与中文译文相同或含日文不用的简体字：多半照抄了中文
    if lang == "ja" and not KANA.search(value) and (value in zh_refs or any(c in ja_foreign for c in value)):
        out.append(SOFT)
    if lang == "zh-TW":
        bad, terms = zh_tw(value)
        if bad:
            out.append("simplified characters " + "".join(bad) + " are not allowed")
        for a, b in terms:
            out.append(f"mainland term {a} is not allowed, use {b}")
    if not key.endswith((".", "。", "!", "?", "…", ":")) and value.endswith(("。", "．")):
        out.append("do not add trailing punctuation")
    return out


def system_prompt(lang, site, with_filter, with_refs):
    lines = [
        f"You are a senior software localization specialist. Translate fixed user-interface strings (buttons, menus, tabs, column headers, field labels, tooltips) of {site['label']} into {LANG_NAME[lang]}.",
        f"Product domain: {site['domain']}.",
        "Translate every label with the meaning it has in this product's domain and the wording that professional software of this kind uses in that language (for example Volume is trading volume on finance sites, sound volume on video sites and a storage volume on cloud platforms; Host is a meeting host in video calls but a server host on cloud platforms).",
        "Keep brand names, product names, code identifiers, file formats, tickers, units, numbers, placeholders and keyboard shortcuts exactly as in the source.",
        "Keep the source punctuation: never add a trailing period; keep '...' and '…' as they are. Keep translations as short as the UI allows.",
        LANG_RULES[lang],
        "Reply with only one JSON object mapping every input id to its translation string.",
    ]
    if with_filter:
        lines.append("Ids listed under \"uncertain\" were scraped from public pages. For an uncertain id whose text is not a reusable fixed UI label (a person or company name, an article, video, product or course title, user content, a whole marketing sentence, or a date) output null instead of a translation.")
    if with_refs:
        lines.append("\"items\" holds the English source strings; \"zh\" holds their reviewed Simplified Chinese translations under the same ids to show the intended meaning. Translate the English into the target language; never copy the Chinese.")
    lines.append("Output format: {\"1\": \"...\", \"2\": \"...\"} — a flat object of strings, no nesting, no \"items\" wrapper. If the correct term is the same as the English word, repeat the English word.")
    return "\n".join(lines)


def build_messages(lang, site, keys, refs, uncertain, hints=None):
    payload = {"items": {str(i + 1): k for i, k in enumerate(keys)}}
    with_refs = lang != "zh-CN" and any(refs.get(k) for k in keys)
    if with_refs:
        payload["zh"] = {str(i + 1): refs.get(k, "") for i, k in enumerate(keys)}
    flagged = [str(i + 1) for i, k in enumerate(keys) if k in uncertain]
    if flagged:
        payload["uncertain"] = flagged
    if hints:
        payload["fix"] = hints
    return [
        {"role": "system", "content": system_prompt(lang, site, bool(flagged), with_refs)},
        {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
    ]


def unwrap(value):
    """模型偶尔照抄输入结构：{"en": ..., "es": ...} 取非 en/zh 的那一项"""
    if isinstance(value, dict):
        rest = [v for k, v in value.items() if k not in ("en", "zh") and isinstance(v, str)]
        return rest[0] if len(rest) == 1 else MISSING
    return value


def parse(text, count):
    start, end = text.find("{"), text.rfind("}")
    data = None
    if start >= 0 and end > start:
        try:
            data = json.loads(text[start:end + 1])
        except json.JSONDecodeError:
            data = None
    if isinstance(data, dict) and isinstance(data.get("items"), dict):
        data = data["items"]
    if not isinstance(data, dict):
        data = {}
        for m in re.finditer(r'"(\d+)"\s*:\s*("(?:[^"\\]|\\.)*"|null)', text):
            try:
                data[m.group(1)] = json.loads(m.group(2))
            except json.JSONDecodeError:
                continue
    # 缺失的编号记为 MISSING（与模型输出的 null 区分）；字面量 "null" 视同 null
    values = [unwrap(data.get(str(i + 1), MISSING)) for i in range(count)]
    return [None if isinstance(v, str) and v.strip().lower() in ("null", "none") else v for v in values]


class Engine:
    def __init__(self, name):
        self.tok = AutoTokenizer.from_pretrained(name, padding_side="left")
        self.model = AutoModelForCausalLM.from_pretrained(
            name, dtype=torch.bfloat16, attn_implementation="sdpa", device_map="cuda")
        self.model.eval()
        self.tokens = 0

    @torch.inference_mode()
    def run(self, jobs):
        """jobs: [(messages, max_new_tokens)] → 生成文本，按 jobs 顺序"""
        texts = [self.tok.apply_chat_template(m, tokenize=False, add_generation_prompt=True) for m, _ in jobs]
        order = sorted(range(len(jobs)), key=lambda i: (jobs[i][1], len(texts[i])))
        out = [""] * len(jobs)
        t0 = time.monotonic()
        for n, s in enumerate(range(0, len(order), GEN_BATCH)):
            self._generate(order[s:s + GEN_BATCH], texts, jobs, out)
            if n % 10 == 9:
                log("  batches", n + 1, "/", -(-len(order) // GEN_BATCH), "tokens", self.tokens,
                    "elapsed", round(time.monotonic() - t0, 1))
        return out

    def _generate(self, chunk, texts, jobs, out):
        """显存不足时对半拆分重试"""
        try:
            enc = self.tok([texts[i] for i in chunk], return_tensors="pt", padding=True).to("cuda")
            gen = self.model.generate(
                **enc, max_new_tokens=max(jobs[i][1] for i in chunk), do_sample=False,
                temperature=None, top_p=None, top_k=None, pad_token_id=self.tok.eos_token_id)
        except torch.OutOfMemoryError:
            torch.cuda.empty_cache()
            if len(chunk) == 1:
                raise
            half = len(chunk) // 2
            self._generate(chunk[:half], texts, jobs, out)
            self._generate(chunk[half:], texts, jobs, out)
            return
        new = gen[:, enc["input_ids"].shape[1]:]
        self.tokens += int((new != self.tok.eos_token_id).sum())
        for row, i in enumerate(chunk):
            out[i] = self.tok.decode(new[row], skip_special_tokens=True)


def budget(lang, keys):
    per = 40 if lang in ("th", "ar") else 30
    return 24 + sum(per + len(k) // 3 for k in keys)


def main(args):
    started = time.monotonic()
    packet = json.load(open(args.packet, encoding="utf-8"))
    zh_tw = zh_tw_checker(packet["zhTW"])
    sites = packet["sites"]
    items = {sid: [it["key"] for it in lst if it["key"] not in UNSAFE] for sid, lst in packet["items"].items()}
    uncertain = {sid: {it["key"] for it in lst if it.get("harvested")} for sid, lst in packet["items"].items()}
    known = packet["known"]
    result = {lang: {sid: dict(known.get(lang, {}).get(sid, {})) for sid in items} for lang in packet["langs"]}
    # 日文不用的简体字：简体专用字中没在已审校日文词典里出现过的
    ja_seen = {c for table in known.get("ja", {}).values() for v in table.values() for c in v}
    ja_foreign = frozenset(c for c in packet["zhTW"]["simplifiedOnly"] if c not in ja_seen)
    filtered = defaultdict(list)
    dropped = defaultdict(set)
    timings = {}
    if args.resume:
        # 沿用已有译文，只补缺失的词条（上次失败的词条重新生成）
        previous = json.load(open(args.resume, encoding="utf-8"))
        for lang in previous["timings"]:
            if lang in args.redo:
                continue
            for sid, table in previous["translations"][lang].items():
                result[lang].setdefault(sid, {}).update(table)
        for sid, keys in previous["filtered"].items():
            filtered[sid].extend(keys)
    engine = Engine(args.model)
    log("model loaded", round(time.monotonic() - started, 1))

    def translate(lang, pending):
        """pending: {site: [keys]}；批量生成 + 单条补跑，写入 result[lang]"""
        t0 = time.monotonic()
        # 只有繁体附简体参照；其他语言给了中文参照会照抄汉字，只凭英文原文与站点领域消歧
        refs_of = lambda sid: result["zh-CN"][sid] if lang == "zh-TW" else {}
        failures = {}
        jobs, meta = [], []
        for sid, keys in pending.items():
            for s in range(0, len(keys), BATCH_ITEMS):
                chunk = keys[s:s + BATCH_ITEMS]
                jobs.append((build_messages(lang, sites[sid], chunk, refs_of(sid), uncertain[sid] if lang == "zh-CN" else set()), budget(lang, chunk)))
                meta.append((sid, chunk))
        if not jobs:
            timings[lang] = 0.0
            return
        outputs = engine.run(jobs)
        log(lang, "sample", outputs[0][:200].replace("\n", " "))
        for (sid, chunk), text in zip(meta, outputs):
            for key, value in zip(chunk, parse(text, len(chunk))):
                accept(lang, sid, key, value, failures)
        for round_no in range(RETRY_ROUNDS):
            if not failures:
                break
            retry = list(failures.items())
            failures = {}
            jobs = []
            for (sid, key), (issues, _) in retry:
                hints = {"1": "; ".join(issues)} if issues != ["missing"] else None
                jobs.append((build_messages(lang, sites[sid], [key], refs_of(sid), uncertain[sid] if lang == "zh-CN" else set(), hints), budget(lang, [key])))
            outputs = engine.run(jobs)
            for ((sid, key), _), text in zip(retry, outputs):
                accept(lang, sid, key, parse(text, 1)[0], failures)
            log(lang, "retry", round_no + 1, len(retry), "left", len(failures))
        reasons = defaultdict(int)
        soft = 0
        for (sid, key), (issues, value) in failures.items():
            if issues == [SOFT]:
                result[lang][sid][key] = value.strip()
                soft += 1
                continue
            dropped[sid].add(key)
            for issue in issues:
                reasons[re.sub(r"'[^']*'", "'…'", issue)] += 1
        if reasons:
            log(lang, "failure reasons", sorted(reasons.items(), key=lambda x: -x[1])[:8])
        timings[lang] = round(time.monotonic() - t0, 1)
        log(lang, "done", timings[lang], "s; failed", len(failures) - soft, "soft-accepted", soft, "tokens", engine.tokens)

    def accept(lang, sid, key, value, failures):
        if value is None and lang == "zh-CN" and key in uncertain[sid]:
            filtered[sid].append(key)
            return
        zh_refs = (result["zh-CN"][sid].get(key), result["zh-TW"][sid].get(key)) if lang == "ja" else ()
        issues = problems(lang, key, value, sites[sid]["label"], zh_tw, zh_refs, ja_foreign)
        if issues:
            failures[(sid, key)] = (issues, value)
        else:
            result[lang][sid][key] = value.strip()

    def missing(lang):
        return {sid: [k for k in keys if k not in result[lang][sid] and k not in dropped[sid] and k not in filtered[sid]]
                for sid, keys in items.items()}

    def checkpoint():
        json.dump({"translations": result, "filtered": filtered, "dropped": {k: sorted(v) for k, v in dropped.items()},
                   "timings": timings, "tokens": engine.tokens, "seconds": round(time.monotonic() - started, 1)},
                  open(args.result, "w", encoding="utf-8"), ensure_ascii=False)

    wanted = args.langs.split(",") if args.langs else packet["langs"]
    order = ["zh-CN"] + [lang for lang in wanted if lang != "zh-CN"]
    for lang in order:
        translate(lang, {sid: keys for sid, keys in missing(lang).items() if keys})
        checkpoint()
    # 失败或被判为非界面文字的词条留在 dropped / filtered 中，由 apply.ts 只收各语言齐全的词条
    log("all done", round(time.monotonic() - started, 1), "s")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("packet")
    parser.add_argument("result")
    parser.add_argument("--langs", help="逗号分隔；zh-CN 总是先做（已完成则跳过）")
    parser.add_argument("--resume", help="已有结果文件：其中完成的语言不再重跑")
    parser.add_argument("--model", default="Qwen/Qwen2.5-7B-Instruct")
    parser.add_argument("--redo", type=lambda v: set(v.split(",")), default=set(), help="逗号分隔：这些语言不沿用 --resume 里的新译文")
    parser.add_argument("--batch", type=int, default=GEN_BATCH, help="每次 generate 的提示数")
    parsed = parser.parse_args()
    GEN_BATCH = parsed.batch
    main(parsed)
