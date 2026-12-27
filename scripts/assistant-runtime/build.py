"""Build the arm64 Android assistant from a local, read-only npm + Termux tree."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
from urllib.parse import unquote
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

HERE = Path(__file__).resolve().parent
DEFAULT_OUT = HERE.parents[1] / "apps/desktop/src-tauri/gen/android/app/build/assistant-runtime"
NODE = "rt/libnode_exec.so"
BUILTIN = "node_modules/node-addon-require-builtin/lib/index.js"
FLOCK = "node_modules/@deepseek-ai/node-addon-system/lib/flock.js"
ADDON = "node_modules/@deepseek-ai/node-addon-system/lib/aio_flock.node"
DSH = "node_modules/@deepseek-ai/dsh"
VERSION = "0.3.0-rc.5"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_inputs(src):
    libs = {}
    for line in (HERE / "inputs.sha256").read_text().splitlines():
        expected, name = line.split("  ", 1)
        require(sha256(src / name) == expected, f"SHA-256 mismatch: {name}")
        if name.startswith("rt/lib/"):
            libs[Path(name).name] = src / name
    require(len(libs) == 9 and set(libs) == set(os.listdir(src / "rt/lib")),
            "Expected exactly the nine pinned libraries in rt/lib/")
    return libs


def trace_paths(path):
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        line = line.strip()
        if not line or line.startswith(("#", "node:")):
            continue
        name = unquote(re.split(r"[?#]", line, 1)[0])
        # Preserve nested node_modules paths. Report unknown entries rather than losing them.
        match = re.search(r"(?:^|/)(node_modules/.*)", name)
        yield match[1] if match else name


def runtime_file(relative, full, deepseek):
    path = Path(relative)
    name = path.name.lower()
    if name == "package.json":
        return True
    if name.startswith(("readme", "changelog")) or name == ".ds_store":
        return False
    if deepseek and name.endswith((".yaml", ".yml")):
        return True
    # yaml/dist/doc is runtime code. Only a package's top-level doc is documentation.
    if not full or path.parts[0] == "doc" or any(part.lower() in {
        ".github", "__tests__", "__fixtures__", "test", "tests", "docs", "examples",
        "benchmark", "benchmarks", "coverage"
    } for part in path.parts[:-1]):
        return False
    if name.startswith(("licence", "license", "notice")):
        return True
    return not (name.endswith((".map", ".ts", ".tsx", ".mts", ".cts", ".tsbuildinfo",
                               ".md", ".mdx", ".rst", ".c", ".h")) or
                re.search(r"(^|\.)(test|spec)\.[cm]?js$", name))


def engine_files(src):
    app = src / "dsh-app"
    packages = json.loads((app / "package-lock.json").read_bytes())["packages"]
    require(packages[DSH]["version"] == VERSION, f"Expected dsh@{VERSION}")
    keep = set((HERE / "packages.txt").read_text().splitlines())
    # 96 observed packages plus dsh-llm-pi-ai and its runtime dependencies.
    # Bedrock, Smithy and Google SDKs are lazy imports for other protocols.
    traced = {m[1] for path in trace_paths(src / "trace.txt")
              if (m := re.match(r"((?:.*node_modules/)(?:@[^/]+/)?[^/]+)/", path))}
    required = traced | {"node_modules/" + name for name in (
        "@deepseek-ai/dsh-llm-pi-ai", "@earendil-works/pi-ai", "openai", "@anthropic-ai/sdk")}
    require(required <= keep, f"Missing packages: {sorted(required - keep)}")
    files, licenses, included = {}, [], set()
    for package, pinned in sorted(packages.items()):
        if not package or "libreoffice-kit" in package:
            continue
        root = app / package
        if not root.exists() and pinned.get("optional"):
            continue
        info = json.loads((root / "package.json").read_bytes())
        require(info["version"] == pinned["version"], f"Unexpected version: {package}")
        included.add(package)
        full = package in keep
        licenses.append("\t".join((info["name"], info["version"], info["license"],
                                   "runtime" if full else "metadata", package)))
        for directory, dirs, names in os.walk(root, onerror=raise_error):
            # Nested packages are separate lock entries with their own allowlist decisions.
            dirs[:] = [d for d in dirs if d != "node_modules"]
            for name in names:
                file = Path(directory, name)
                if runtime_file(file.relative_to(root), full, info["name"].startswith("@deepseek-ai/")):
                    require(not file.is_symlink(), f"Unexpected link: {file}")
                    files[file.relative_to(app).as_posix()] = file
    require(keep <= included, f"Uninstalled packages: {sorted(keep - included)}")

    # Both original JS files and shim.js have pinned hashes. Fail closed on upstream drift.
    require(BUILTIN in files and FLOCK in files, "Expected both addon entry points")
    files[BUILTIN] = src / "shim.js"
    original = files[FLOCK].read_bytes()
    anchor = b"    const { platform, arch } = process;\n"
    require(original.count(anchor) == 1, "Missing or ambiguous flock.js platform check")
    files[FLOCK] = original.replace(anchor, anchor + (
        b"    if (platform === 'android') { binding = createRequire(import.meta.url)('./aio_flock.node'); return binding; }\n"
    ))
    files[ADDON] = src / "native/aio_flock.node"
    baseline = {p for p in trace_paths(src / "trace.txt") if p.startswith("node_modules/")}
    require(baseline <= files.keys(), f"Missing baseline files: {sorted(baseline - files.keys())}")
    print(f"{len(keep)} runtime packages, {len(included) - len(keep)} metadata-only")
    return files, licenses


def raise_error(error):
    raise error


def write_zip(target, files):
    total = 0
    with ZipFile(target, "w") as archive:
        for name, source in sorted(files.items()):
            data = source if isinstance(source, bytes) else source.read_bytes()
            entry = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data, compress_type=ZIP_DEFLATED, compresslevel=9)
            total += len(data)
    print(f"{target.name}: {len(files)} files, {total} bytes -> {target.stat().st_size} bytes")
    return dict(sha256=sha256(target), files=len(files), bytes=total)


def build(src, out, trace):
    libs = verify_inputs(src)
    engine, licenses = engine_files(src)
    node = Path("jniLibs/arm64-v8a/libnode_exec.so")
    assets = Path("assets/assistant")
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as temp:
        stage = Path(temp)
        (stage / node.parent).mkdir(parents=True)
        shutil.copyfile(src / NODE, stage / node)
        (stage / node).chmod(0o755)
        (stage / assets).mkdir(parents=True)
        manifest = {key: write_zip(stage / assets / f"{key}.zip", files)
                    for key, files in (("engine", engine), ("lib", libs))}
        canonical = "".join("{sha256}:{files}:{bytes}\n".format(**manifest[key])
                            for key in ("engine", "lib"))
        manifest["digest"] = hashlib.sha256(canonical.encode()).hexdigest()
        (stage / assets / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")

        with ZipFile(stage / assets / "engine.zip") as archive:
            names = set(archive.namelist())
        require(names == set(engine) and ADDON in names, "Unexpected engine.zip contents")
        for name in names:
            require(name.startswith("node_modules/") and "libreoffice-kit" not in name.lower()
                    and (name == ADDON or not name.lower().endswith((".node", ".exe", ".dll", ".dylib"))),
                    f"Forbidden payload: {name}")
        if trace:
            # The trace may list paths relative to node_modules, without the prefix.
            loaded = {p if p.startswith("node_modules/") else f"node_modules/{p}" for p in trace_paths(trace)}
            # A trace from a Mac also loads that Mac's native addons; Android uses the shim and aio_flock.node.
            # libreoffice-kit is never shipped; only its package.json is probed, and startup works without it.
            missing = sorted(p for p in loaded - names
                             if not re.match(r"node_modules/(?:.*-darwin-arm64|node-addon-native-custom-loader|@deepseek-ai/libreoffice-kit)/", p))
            require(not missing, f"{len(missing)} missing trace files:\n" + "\n".join(missing))
            print("Trace check passed")

        inventory = [node.as_posix()] + sorted(libs) + sorted(names)
        (stage / "files.txt").write_text("\n".join(inventory) + "\n")
        (stage / "licenses.txt").write_text(
            "Termux (package, repository path, .deb SHA-256)\n" +
            (src / "termux/list").read_text() +
            "\nNative addon: aio_flock.node (native/flock.c)\n"
            "\nnpm name\tversion\tlicense\tcontent\tpath\n" + "\n".join(licenses) + "\n")
        for file in (node, "files.txt", "licenses.txt", assets / "engine.zip",
                     assets / "lib.zip", assets / "manifest.json"):
            (out / file).parent.mkdir(parents=True, exist_ok=True)
            (stage / file).replace(out / file)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", nargs="?", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--check-trace", type=Path, metavar="FILE")
    args = parser.parse_args()
    src = Path(os.environ.get("AIOLIST_ENGINE_SRC") or "~/.cache/aiolist/engine-src").expanduser().resolve()
    out = args.output.resolve()
    require(src != out and src not in out.parents, "Output cannot be inside the read-only source")
    build(src, out, args.check_trace)


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, ValueError) as error:
        sys.exit(f"assistant-runtime: {error}")
