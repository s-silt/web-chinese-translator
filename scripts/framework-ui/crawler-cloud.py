"""Run in Colab after uploading a zip of crawler-pack.ts output to /content/wct-framework-crawl.zip.
Results/checkpoints live under /content/wct-framework-terms/out. Run again with a fresh session
to reproduce. Each URL uses a new anonymous browser context.
"""
import json
import os
from pathlib import Path
import subprocess
import time
import zipfile

root = Path("/content/wct-framework-terms")
root.mkdir(exist_ok=True)
with zipfile.ZipFile("/content/wct-framework-crawl.zip") as archive:
    for member in archive.namelist():
        if not (root/member).resolve().is_relative_to(root):
            raise ValueError(member)
    archive.extractall(root)
os.chdir(root)
def run(name, cmd):
    t = time.monotonic()
    with (root/(name+".log")).open("w") as out:
        code = subprocess.run(cmd, stdout=out, stderr=subprocess.STDOUT).returncode
    (root/(name+".json")).write_text(json.dumps(dict(seconds=time.monotonic()-t, exit=code)))
    if code:
        raise RuntimeError(name+" failed")
ready = root/"chromium.json"
if not ready.exists() or json.loads(ready.read_text()).get("code", 1):
    run("toolchain", ["npm", "install", "--ignore-scripts", "--no-audit", "--no-fund",
                      "@oven/bun-linux-x64@1.3.14", "@playwright/test@1.65.0", "esbuild@0.28.2"])
    run("browser", ["node", "node_modules/playwright/cli.js", "install", "--with-deps", "chromium"])
bun = root/"node_modules/@oven/bun-linux-x64/bin/bun"
run("capture", [str(bun),"scripts/framework-ui/crawler.ts","out","scripts/harvest-urls.json"])
