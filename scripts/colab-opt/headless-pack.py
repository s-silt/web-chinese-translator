"""Build the public audit input. An explicit allowlist keeps profiles, credentials and prior outputs outside the packet."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import zipfile

cli = argparse.ArgumentParser()
cli.add_argument("output", type=Path)
cli.add_argument("--extension", type=Path, default=Path(".output/chrome-mv3"))
cli.add_argument("--source", type=Path, default=Path("."), help="source tree matching the extension")
cli.add_argument("--urls", type=Path, default=Path("scripts/harvest-urls.json"))
args = cli.parse_args()
root = args.source.resolve()
tools_root = Path(__file__).resolve().parents[2]
with zipfile.ZipFile(args.output, "w", compression=zipfile.ZIP_DEFLATED) as packet:
    paths = subprocess.check_output(["git", "-C", str(root), "ls-files", "--", "src/core", "src/shared",
                                     "src/locales/zh-CN", "src/locales/shared", "src/translation/sites.ts",
                                     "src/translation/target-language.ts", "src/translation/dictionaries/index.ts",
                                     "src/translation/dictionaries/metadata.json"], text=True).splitlines()
    for path in paths:
        if path.endswith((".ts", ".json")):
            packet.write(root / path, path)
    for name in ("common", "colab"):
        path = f"public/dictionaries/zh-CN/{name}.json"
        if (root / path).exists():
            packet.write(root / path, path)
    for name in ("content", "coverage", "harvest", "harvest-extract", "locale-wiring"):
        path = f"scripts/{name}.ts"
        packet.write(tools_root / path, path)
    for name in ("audit-sites", "audit-observe", "audit-summary", "audit-queue", "headless"):
        path = f"scripts/colab-opt/{name}.ts"
        packet.write(tools_root / path, path)
    urls = json.loads(args.urls.read_text(encoding="utf-8-sig"))
    packet.writestr("scripts/harvest-urls.json", json.dumps(urls))
    extension = args.extension.resolve()
    if not (extension / "manifest.json").is_file():
        raise ValueError("Missing unpacked Chrome extension manifest")
    hashes = {}
    for file in sorted(extension.rglob("*")):
        if file.is_symlink():
            raise ValueError(f"Unexpected symlink: {file}")
        if file.is_file():
            if file.name not in {"LICENSE", "THIRD_PARTY_NOTICES.txt"} and file.suffix.lower() not in {".json", ".js", ".css", ".html", ".png", ".svg", ".woff2", ".woff", ".wasm", ".webp"}:
                raise ValueError(f"Unexpected extension asset: {file.name}")
            name = file.relative_to(extension).as_posix()
            hashes[name] = hashlib.sha256(file.read_bytes()).hexdigest()
            packet.write(file, "extension/" + name)
    revision = subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip()
    packet.writestr("audit-build.json", json.dumps({"sourceHead": revision, "extensionSHA256": hashes}, sort_keys=True))
print(f"{args.output} ({args.output.stat().st_size} bytes)")
