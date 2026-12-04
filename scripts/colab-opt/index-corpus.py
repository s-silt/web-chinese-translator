"""Collect server-rendered DOM text for index tuning, retaining URL, status and input digest.

Run: python scripts/colab-opt/index-corpus.py corpus.json
Only unauthenticated public requests. Supply harvest JSON to the tuner to use rendered DOM instead.
"""
import hashlib
import json
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

from bs4 import BeautifulSoup

URLS = [
    "https://github.com/vuejs/core/issues",
    "https://github.com/cli/cli/pulls",
    "https://github.com/cli/cli/releases",
    "https://github.com/microsoft/vscode/actions",
    "https://github.com/nodejs/node/discussions",
    "https://colab.research.google.com/notebooks/intro.ipynb",
]


def collect(url):
    request = urllib.request.Request(url, headers={"Accept-Language": "en-US,en;q=0.9"})
    try:
        with urllib.request.urlopen(request, timeout=35) as page:
            raw = page.read()
            final_url = page.geturl()
            status = page.status
        dom = BeautifulSoup(raw, "html.parser")
        for el in dom.select("script, style, noscript, template, svg, [hidden]"):
            el.decompose()
        texts = list(dom.stripped_strings)
        for el in dom.select("[title], [aria-label], [placeholder]"):
            texts.extend(el[attr] for attr in ("title", "aria-label", "placeholder") if el.get(attr))
        return dict(url=url, finalUrl=final_url, status=status, sha256=hashlib.sha256(raw).hexdigest(),
                    strings=[{"text": text} for text in texts if any(c.isascii() and c.isalpha() for c in text)])
    except (OSError, ValueError) as error:
        return dict(url=url, status=getattr(error, "code", 0), error=str(error), strings=[])


if __name__ == "__main__":
    with ThreadPoolExecutor(max_workers=2) as pool:
        pages = list(pool.map(collect, URLS))
    Path(sys.argv[1]).write_text(json.dumps(dict(retrieved=datetime.now(timezone.utc).isoformat(),
                                                  pages=pages), ensure_ascii=False))
    print([(page["status"], len(page["strings"])) for page in pages])
    if not any(page["strings"] for page in pages):
        sys.exit(1)
