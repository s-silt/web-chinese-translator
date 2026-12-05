"""Package the audited source or execute that packet on a Colab CPU.

From the repository:
  python scripts/framework-ui/framework-cloud.py pack input.zip
  colab upload -s SESSION input.zip content/framework-input.zip
  colab exec -s SESSION -f scripts/framework-ui/framework-cloud.py --timeout 1200
  colab download -s SESSION content/framework-result.zip result.zip

The framework modules live in a temporary workspace and never enter the extension.
Set WCT_FRAMEWORK_ROUNDS (default 32) and WCT_FRAMEWORK_WORKERS (default 2) for larger runs.
"""
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
from zipfile import ZipFile, ZIP_DEFLATED

PACKAGES = {
    "tools": ["@playwright/test@1.65.0", "esbuild@0.28.2", "@oven/bun-linux-x64@1.3.14"],
    "react18": ["react@18.3.1", "react-dom@18.3.1"],
    "react19": ["react@19.2.0", "react-dom@19.2.0"],
    "vue": ["vue@3.5.22"],
    "turbo": ["@hotwired/turbo@8.0.18"],
}


def pack(output, source):
    root = Path(source).resolve()
    script_root = Path(__file__).resolve().parent
    tracked = subprocess.check_output(
        ["git", "ls-files", "-z", "--", "src/core", "src/shared", "src/locales", "src/translation"], cwd=root
    ).decode("utf-8").split("\0")
    files = {name: root / name for name in tracked if name.endswith((".ts", ".json"))}
    for lang in ["zh-CN", "zh-TW"]:
        for table in ["colab", "common"]:
            name = f"public/dictionaries/{lang}/{table}.json"
            files[name] = root / name
    for path in script_root.glob("framework-*"):
        if path.suffix in {".ts", ".mjs", ".py"}:
            files["scripts/framework-ui/" + path.name] = path
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        hashes = {}
        for name, path in sorted(files.items()):
            contents = path.read_bytes()
            archive.writestr(name, contents)
            hashes[name] = hashlib.sha256(contents).hexdigest()
        archive.writestr("source.json", json.dumps({"head": revision, "sha256": hashes}, sort_keys=True))


def run():
    base = Path("/content/wct-framework")
    base.mkdir(exist_ok=True)
    checkout = Path(tempfile.mkdtemp(prefix="run-", dir=base))
    packet = Path(os.environ.get("WCT_FRAMEWORK_PACKET", "/content/framework-input.zip"))
    output = Path(os.environ.get("WCT_FRAMEWORK_RESULT", "/content/framework-result.zip"))
    rounds = os.environ.get("WCT_FRAMEWORK_ROUNDS", "32")
    workers = os.environ.get("WCT_FRAMEWORK_WORKERS", "2")
    events, start = [], time.monotonic()
    with ZipFile(packet) as archive:
        for name in archive.namelist():
            if not (checkout / name).resolve().is_relative_to(checkout):
                raise ValueError(name)
        archive.extractall(checkout)
    source = json.loads((checkout / "source.json").read_text())
    for name, expected in source["sha256"].items():
        if hashlib.sha256((checkout / name).read_bytes()).hexdigest() != expected:
            raise ValueError(name)

    def execute(name, args, path):
        started = time.monotonic()
        with (checkout / (name + ".log")).open("w") as stream:
            code = subprocess.run(args, cwd=path, stdout=stream, stderr=subprocess.STDOUT, timeout=1200).returncode
        step = {"name": name, "exit": code, "seconds": round(time.monotonic() - started, 3)}
        events.append(step)
        print(step, flush=True)
        if code:
            raise RuntimeError(f"{name} returned {code}")

    def install(item):
        name, packages = item
        dep = base / name
        dep.mkdir(exist_ok=True)
        execute("install-" + name, ["npm", "install", "--no-audit", "--no-fund", *packages], dep)

    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            list(pool.map(install, PACKAGES.items()))
        tools = base / "tools"
        execute("chromium", ["node", "node_modules/playwright/cli.js", "install", "--with-deps", "chromium"], tools)
        (checkout / "node_modules").symlink_to(tools / "node_modules", target_is_directory=True)
        bun = str(tools / "node_modules/@oven/bun-linux-x64/bin/bun")
        execute("build", [bun, "scripts/framework-ui/framework-build.mjs", str(base), "assets"], checkout)
        try:
            execute("matrix", [bun, "scripts/framework-ui/framework-matrix.mjs", "assets", "matrix.json", rounds, workers], checkout)
        finally:
            if os.environ.get("WCT_FRAMEWORK_HYDRATION") == "1":
                execute("hydration", [bun, "scripts/framework-ui/framework-hydration.mjs", "assets", "hydration.json"], checkout)
    finally:
        meta = {"inputSHA256": hashlib.sha256(packet.read_bytes()).hexdigest(), "sourceHead": source["head"],
                "seconds": round(time.monotonic() - start, 3), "steps": events}
        (checkout / "cloud.json").write_text(json.dumps(meta, indent=2))
        tmp = output.with_suffix(".tmp")
        with ZipFile(tmp, "w", ZIP_DEFLATED) as archive:
            for path in [*sorted(checkout.glob("*.log")), *sorted(checkout.glob("*.json"))]:
                archive.write(path, path.name)
        tmp.replace(output)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "pack":
        pack(sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else ".")
    else:
        run()
