"""
Build locally with python scripts/colab-opt/headless-pack.py packet.zip.
Upload using colab upload -s SESSION packet.zip content/wct-headless.zip, then
colab exec -s SESSION -f scripts/colab-opt/headless-cloud.py --timeout 2700.
Download with colab download -s SESSION content/wct-headless-results.zip result.zip.
"""
import json
import os
import shutil
from pathlib import Path
import subprocess
import tempfile
import time
import zipfile

started = time.monotonic()
workspace = Path("/content/wct-audit")
workspace.mkdir(exist_ok=True)
run = Path(tempfile.mkdtemp(prefix="run-", dir=workspace))
packet = Path(os.environ.get("WCT_AUDIT_PACKET", "/content/wct-headless.zip"))
result_zip = Path(os.environ.get("WCT_AUDIT_RESULT", "/content/wct-headless-results.zip"))
with zipfile.ZipFile(packet) as archive:
    for name in archive.namelist():
        if not (run / name).resolve().is_relative_to(run):
            raise ValueError(f"Unexpected entry: {name}")
    archive.extractall(run)
events = []
out = run / "audit"
out.mkdir()
if (run / "audit-build.json").is_file():
    shutil.copyfile(run / "audit-build.json", out / "audit-build.json")

def execute(label, args, cwd):
    t = time.monotonic()
    with (out / (label + ".log")).open("w") as stream:
        if label == "headless":
            with subprocess.Popen(args, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) as proc:
                for number, line in enumerate(proc.stdout, 1):
                    stream.write(line)
                    stream.flush()
                    if number % 20 == 0:
                        print("headless progress:", number, "lines", flush=True)
                code = proc.wait()
        else:
            code = subprocess.run(args, cwd=cwd, stdout=stream, stderr=subprocess.STDOUT, timeout=600).returncode
    events.append(dict(label=label, exit=code, seconds=round(time.monotonic() - t, 2)))
    print(label, events[-1], flush=True)
    if code:
        raise RuntimeError(f"{label} exited with code {code}; see {label}.log")

try:
    execute("toolchain", ["npm", "install", "--no-audit", "--no-fund", "--ignore-scripts",
                           "@oven/bun-linux-x64@1.3.14", "@playwright/test@1.65.0", "esbuild@0.28.2"], workspace)
    execute("chromium", ["node", "node_modules/playwright/cli.js", "install", "--with-deps", "chromium"], workspace)
    bun = str(workspace / "node_modules/@oven/bun-linux-x64/bin/bun")
    execute("headless", [bun, "scripts/colab-opt/headless.ts", "--extension", "extension", "--out", str(out)], run)
    execute("coverage", [bun, "scripts/coverage.ts", "--raw", str(out / "raw"), "--out", str(out / "digest")], run)
finally:
    (out / "cloud.json").write_text(json.dumps(dict(seconds=round(time.monotonic() - started, 2), steps=events)))
    with zipfile.ZipFile(result_zip, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(out.rglob("*")):
            if path.is_file():
                archive.write(path, path.relative_to(out))
    print(str(result_zip), flush=True)
