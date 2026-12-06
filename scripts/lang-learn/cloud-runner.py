"""Pack this worktree locally and run the lang-learn gates on Colab.

Local:  python scripts/lang-learn/cloud-runner.py pack .harvest/lang-learn/packet.zip
Upload: colab upload -s SESSION .harvest/lang-learn/packet.zip content/wct-lang-learn/packet.zip
Remote: colab exec -s SESSION -f scripts/lang-learn/cloud-runner.py  (runs `run`, writes /content/wct-lang-learn/results.zip)
Only /content/wct-lang-learn is touched on the VM.
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import zipfile
from pathlib import Path

ALLOW = ("src/", "tests/", "scripts/", "public/", "docs/")
ALLOW_FILES = {"package.json", "bun.lock", "tsconfig.json", "eslint.config.js", "wxt.config.ts", "vitest.config.ts",
               "vitest.pure.config.ts", "playwright.config.ts", ".prettierrc.json", ".prettierignore", "README.md", "LICENSE"}
WORK = Path("/content/wct-lang-learn")


def pack(output: Path) -> None:
    listed = subprocess.check_output(["git", "ls-files", "-co", "--exclude-standard"], text=True).splitlines()
    files = sorted(p for p in listed if (p.startswith(ALLOW) or p in ALLOW_FILES) and Path(p).is_file())
    digests = {}
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as z:
        for p in files:
            data = Path(p).read_bytes()
            digests[p] = hashlib.sha256(data).hexdigest()
            z.writestr(p, data)
        z.writestr("PACK-SHA256.json", json.dumps(digests, sort_keys=True))
    sys.stdout.write(f"{output} {len(files)} files {output.stat().st_size} bytes\n")


GATES = [
    ("lint", ["bun", "run", "lint"]),
    ("compile", ["bun", "run", "compile"]),
    ("check-locale", ["bun", "run", "check:locale"]),
    ("check-locale-zh-TW", ["bun", "run", "check:locale", "--locale=zh-TW"]),
    ("vitest-lang-learn", ["bun", "run", "test", "--", "tests/unit/translation/lang-learn.test.ts", "tests/unit/translation/target-language.test.ts",
                           "tests/unit/shared/i18n.test.ts", "tests/unit/ui/translate.test.ts", "tests/unit/translation/input-translation.test.ts",
                           "tests/unit/translation/provider.test.ts", "tests/unit/options/TranslationSection.test.ts"]),
    ("prompt-eval", ["bun", "scripts/lang-learn/eval-prompts.ts", "out/learning-prompt-report.json"]),
    ("build", ["bun", "run", "build"]),
    ("e2e-lang-learn", ["xvfb-run", "-a", "bunx", "playwright", "test", "tests/e2e/lang-learn.spec.ts", "--project=offline"]),
]


def run() -> None:
    run_dir = WORK / "run"
    if run_dir.exists():
        shutil.rmtree(run_dir)
    run_dir.mkdir(parents=True)
    with zipfile.ZipFile(WORK / "packet.zip") as z:
        for name in z.namelist():
            if not (run_dir / name).resolve().is_relative_to(run_dir.resolve()):
                raise ValueError(f"unexpected entry {name}")
        z.extractall(run_dir)
    digests = json.loads((run_dir / "PACK-SHA256.json").read_text())
    bad = [p for p, h in digests.items() if hashlib.sha256((run_dir / p).read_bytes()).hexdigest() != h]
    if bad:
        raise ValueError(f"sha256 mismatch: {bad[:5]}")
    out = run_dir / "out"
    out.mkdir()
    env = dict(os.environ, PATH=f"{Path.home()}/.bun/bin:{os.environ['PATH']}", CI="1")
    steps = []

    def step(label, args, cwd=run_dir, check=False):
        t = time.monotonic()
        with (out / f"{label}.log").open("w") as log:
            code = subprocess.run(args, cwd=cwd, env=env, stdout=log, stderr=subprocess.STDOUT).returncode
        steps.append({"label": label, "exit": code, "seconds": round(time.monotonic() - t, 1)})
        print(json.dumps(steps[-1]), flush=True)
        if check and code:
            raise RuntimeError(label)
        return code

    if shutil.which("bun", path=env["PATH"]) is None:
        step("install-bun", ["bash", "-c", "curl -fsSL https://bun.sh/install | bash"], check=True)
    step("bun-install", ["bun", "install", "--frozen-lockfile"], check=True)
    step("playwright-deps", ["bash", "-c", "apt-get install -y -q xvfb >/dev/null && bunx playwright install --with-deps chromium"], check=True)
    try:
        for label, args in GATES:
            step(label, args)
    finally:
        (out / "cloud.json").write_text(json.dumps({"steps": steps, "packetFiles": len(digests)}, indent=2))
        for extra in ("test-results", "playwright-report"):
            if (run_dir / extra).exists():
                shutil.make_archive(str(out / extra), "zip", run_dir / extra)
        with zipfile.ZipFile(WORK / "results.zip", "w", zipfile.ZIP_DEFLATED) as z:
            for f in sorted(out.rglob("*")):
                if f.is_file():
                    z.write(f, f.relative_to(out))
        print(str(WORK / "results.zip"), flush=True)


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "pack":
        pack(Path(sys.argv[2]))
    else:
        run()
