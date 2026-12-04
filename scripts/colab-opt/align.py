"""Run on a Colab GPU: python align.py packet.json predictions.json [--batch 8].

Only public English UI labels and repository policy data are expected. Results
are proposals for bilingual review. No notebook content or keys are required.
"""
import argparse
import hashlib
import json
import re
import time
from pathlib import Path

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer


LANGUAGES = {
    "zh-CN": "Simplified Chinese (mainland China)",
    "zh-TW": "Traditional Chinese (Taiwan software UI)",
    "ja": "Japanese (native software UI)",
    "ko": "Korean (native software UI)",
}


def glossary_pairs(markdown):
    pairs = {}
    for line in markdown.splitlines():
        if not line.startswith("| "):
            continue
        columns = [part.strip() for part in line.split("|")]
        if len(columns) < 5:
            continue
        source = columns[1].split(" / ")
        target = columns[2].split(" / ")
        if len(source) != len(target):
            continue
        for key, term in zip(source, target):
            if re.fullmatch(r"[A-Za-z][A-Za-z -]*", key) and re.fullmatch(r"[\u3400-\u9fffA-Za-z -]+", term):
                pairs.setdefault(key.lower(), term)
    return pairs


def prompt(row, language, pairs, policies):
    key = row["key"]
    terms = {k: v for k, v in pairs.items() if re.search(r"\b" + re.escape(k) + r"\b", key, re.I)}
    draft = row["translations"].get(language)
    context = row["site"] + " toolbar or menu label"
    if row["site"] == "colab":
        context = "Google Colab notebook UI: cells, runtime and session management, menu commands"
    system = (
        f"Translate an English UI label into {LANGUAGES[language]} for {context}. "
        "Respond ONLY with one natural translated label. Preserve source punctuation, whitespace, "
        "literal placeholders, file extensions and the case of product names and hardware model IDs. "
        "Keep keyboard shortcuts literal. Do not add explanations, quotes or markdown. "
        "A provided draft may be retained if accurate. "
    )
    if language in ("zh-CN", "zh-TW"):
        system += " Use the following repository terminology when the term has this meaning: " + json.dumps(terms, ensure_ascii=False)
        system += "\n" + policies[language]
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": json.dumps({"source": key, "draft": draft}, ensure_ascii=False)},
    ]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("packet", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--model", default="Qwen/Qwen2.5-3B-Instruct")
    parser.add_argument("--batch", type=int, default=8)
    args = parser.parse_args()
    if args.batch < 1 or not torch.cuda.is_available():
        parser.error("A positive batch size and CUDA GPU are required")
    start = time.monotonic()
    packet = json.loads(args.packet.read_text())
    rows = packet["rows"]
    terms = {lang: glossary_pairs(md) for lang, md in packet["glossary"].items()}
    policies = {}
    for lang, md in packet["glossary"].items():
        policies[lang] = "\n".join(line for line in md.splitlines()
                                   if line.startswith("- ") and any(s in line[:20] for s in ("人称用", "标点随原文", "省略号随原文", "人稱用")))
    policies["zh-TW"] += "\n" + json.dumps(packet["termLists"]["mainland"], ensure_ascii=False) + " (avoid left; prefer right)"
    banned = set(packet["termLists"]["simplifiedOnly"])
    tokenizer = AutoTokenizer.from_pretrained(args.model, padding_side="left")
    model = AutoModelForCausalLM.from_pretrained(args.model, dtype=torch.float16).to("cuda").eval()
    result = [{"key": row["key"], "site": row["site"], "translations": {}} for row in rows]
    flags = []
    timings = {}
    for lang in LANGUAGES:
        t = time.monotonic()
        for offset in range(0, len(rows), args.batch):
            batch = rows[offset:offset + args.batch]
            prompts = [tokenizer.apply_chat_template(prompt(row, lang, terms.get(lang, {}), policies),
                       tokenize=False, add_generation_prompt=True) for row in batch]
            inputs = tokenizer(prompts, padding=True, return_tensors="pt").to("cuda")
            with torch.inference_mode():
                tokens = model.generate(**inputs, do_sample=False, max_new_tokens=48,
                                        pad_token_id=tokenizer.pad_token_id)
            answers = tokenizer.batch_decode(tokens[:, inputs.input_ids.shape[1]:], skip_special_tokens=True)
            for i, answer in enumerate(answers):
                key = batch[i]["key"]
                result[offset + i]["translations"][lang] = answer
                if lang == "zh-TW":
                    rest = answer
                    for accepted in packet["termLists"]["accepted"]:
                        rest = rest.replace(accepted, "")
                    if any(ch in banned for ch in answer) or any(term in rest for term, _ in packet["termLists"]["mainland"]):
                        flags.append([key, lang, "review character/region policy"])
            print(f"{lang} {min(offset + args.batch, len(rows))}/{len(rows)}", flush=True)
        timings[lang] = round(time.monotonic() - t, 3)
    report = dict(rows=result, model=model.config._name_or_path, revision=getattr(model.config, "_commit_hash", None),
                  gpu=torch.cuda.get_device_name(0), seconds=round(time.monotonic() - start, 3),
                  perLanguageSeconds=timings, flags=flags, policyHashes=packet["policyHashes"],
                  inputSHA256=hashlib.sha256(args.packet.read_bytes()).hexdigest())
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
