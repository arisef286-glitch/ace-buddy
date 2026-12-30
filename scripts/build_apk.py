#!/usr/bin/env python3
"""Build Ace.apk with one command — no Gradle required.

    python scripts/build_apk.py

It uses the Android SDK command-line tools plus a JDK directly:
  aapt2 (compile + link resources/assets) -> javac -> d8 (dex) -> zipalign -> apksigner

Outputs:
  dist/Ace.apk   (signed release APK)
  Ace.apk        (copy at the project root, ready to install)
"""
from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ANDROID_DIR = ROOT / "android"
WEB_DIR = ROOT / "web"
BUILD_DIR = ROOT / "build"
DIST_DIR = ROOT / "dist"
KEYSTORE_DIR = ANDROID_DIR / "keystore"
KEYSTORE = KEYSTORE_DIR / "ace-release.jks"

# Local signing key (only used to sign Ace's own APK). Keep it to ship updates.
KEY_ALIAS = "ace"
KEYSTORE_PASS = "acebuddy2026"

PACKAGE = "com.adharv.ace"
MIN_SDK = 26
TARGET_SDK = 34
COMPILE_SDK = 36
VERSION_CODE = 2
VERSION_NAME = "1.1"


class BuildError(SystemExit):
    pass


def log(msg: str = ""):
    print(msg, flush=True)


def run(cmd: list[str], cwd: Path | None = None, capture: bool = True) -> str:
    cmd = [str(c) for c in cmd]
    printable = " ".join(Path(c).name if i == 0 else c for i, c in enumerate(cmd))
    if len(printable) > 220:
        printable = printable[:217] + "..."
    log("  > " + printable)
    proc = subprocess.run(cmd, cwd=str(cwd or ROOT), capture_output=capture, text=True,
                          encoding="utf-8", errors="replace")
    if proc.returncode != 0:
        if capture:
            log(proc.stdout or "")
            log(proc.stderr or "")
        raise BuildError(f"Command failed with exit code {proc.returncode}")
    return (proc.stdout or "") + (proc.stderr or "")


def find_sdk() -> Path:
    candidates = []
    for env in ("ANDROID_HOME", "ANDROID_SDK_ROOT"):
        if os.environ.get(env):
            candidates.append(Path(os.environ[env]))
    local = os.environ.get("LOCALAPPDATA")
    if local:
        candidates.append(Path(local) / "Android" / "Sdk")
    candidates += [Path.home() / "AppData/Local/Android/Sdk", Path.home() / "Android/Sdk", Path("/opt/android-sdk")]
    for c in candidates:
        if (c / "platforms").is_dir() and (c / "build-tools").is_dir():
            return c
    raise BuildError("Android SDK not found. Set ANDROID_HOME to your SDK folder.")


def find_jdk(sdk: Path) -> Path:
    candidates = []
    if os.environ.get("JAVA_HOME"):
        candidates.append(Path(os.environ["JAVA_HOME"]))
    local = os.environ.get("LOCALAPPDATA")
    if local:
        candidates.append(Path(local) / "Android" / "jdk-17")
    found = shutil.which("javac")
    if found:
        candidates.append(Path(found).resolve().parent.parent)
    candidates += [Path("C:/Program Files/Android/Android Studio/jbr"), Path("C:/Program Files/Java/jdk-17")]
    for c in candidates:
        if (c / "bin" / "javac.exe").exists() or (c / "bin" / "javac").exists():
            return c
    raise BuildError("JDK not found. Set JAVA_HOME to a JDK 17+ folder.")


def version_key(name: str):
    return [int(p) for p in re.findall(r"\d+", name)] or [0]


def find_build_tools(sdk: Path) -> Path:
    root = sdk / "build-tools"
    for d in sorted((p for p in root.iterdir() if p.is_dir()), key=lambda p: version_key(p.name), reverse=True):
        if (d / "aapt2.exe").exists() or (d / "aapt2").exists():
            if (d / "lib" / "d8.jar").exists() and (d / "lib" / "apksigner.jar").exists():
                return d
    raise BuildError("No usable build-tools found in the Android SDK.")


def find_platform(sdk: Path) -> Path:
    root = sdk / "platforms"
    preferred = root / f"android-{COMPILE_SDK}"
    if (preferred / "android.jar").exists():
        return preferred / "android.jar"
    for d in sorted((p for p in root.iterdir() if p.is_dir()), key=lambda p: version_key(p.name), reverse=True):
        if (d / "android.jar").exists():
            return d / "android.jar"
    raise BuildError("No Android platform (android.jar) found in the SDK.")


def tool(bt: Path, name: str) -> Path:
    exe = bt / (name + ".exe")
    return exe if exe.exists() else bt / name


def sha256(path: Path) -> str:
    h = __import__("hashlib").sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    parser = argparse.ArgumentParser(description="Build Ace.apk")
    parser.add_argument("--skip-icons", action="store_true", help="Don't regenerate the launcher icons first")
    args = parser.parse_args()

    sdk = find_sdk()
    jdk = find_jdk(sdk)
    bt = find_build_tools(sdk)
    android_jar = find_platform(sdk)
    java = jdk / "bin" / ("java.exe" if os.name == "nt" else "java")
    javac = jdk / "bin" / ("javac.exe" if os.name == "nt" else "javac")
    keytool = jdk / "bin" / ("keytool.exe" if os.name == "nt" else "keytool")
    aapt2 = tool(bt, "aapt2")
    zipalign = tool(bt, "zipalign")
    d8_jar = bt / "lib" / "d8.jar"
    apksigner_jar = bt / "lib" / "apksigner.jar"

    log("Ace APK build")
    log(f"  SDK:          {sdk}")
    log(f"  build-tools:  {bt.name}")
    log(f"  platform:     {android_jar.parent.name}")
    log(f"  JDK:          {jdk}")
    log("")

    if not args.skip_icons:
        log("[1/9] Icons")
        run([sys.executable, ROOT / "scripts" / "make_icons.py"])
    else:
        log("[1/9] Icons (skipped)")
    log("")

    # 2. Clean build dir + stage web assets under assets/web (URL / -> web/index.html)
    log("[2/9] Staging offline web app")
    if BUILD_DIR.exists():
        shutil.rmtree(BUILD_DIR)
    for sub in ("assets", "gen", "classes", "dex"):
        (BUILD_DIR / sub).mkdir(parents=True, exist_ok=True)
    assets = BUILD_DIR / "assets"
    shutil.copytree(
        WEB_DIR,
        assets / "web",
        ignore=shutil.ignore_patterns("*.map", ".DS_Store", "Thumbs.db", "desktop.ini"),
    )
    file_count = sum(1 for p in (assets / "web").rglob("*") if p.is_file())
    log(f"  {file_count} web files staged into assets/web")

    # 3. aapt2 compile
    log("[3/9] aapt2 compile (resources)")
    res_zip = BUILD_DIR / "res.zip"
    run([aapt2, "compile", "--dir", ANDROID_DIR / "res", "-o", res_zip])

    # 4. aapt2 link
    log("[4/9] aapt2 link (manifest + resources + assets -> base APK)")
    gen_dir = BUILD_DIR / "gen"
    base_apk = BUILD_DIR / "base.apk"
    run([
        aapt2, "link",
        "-o", base_apk,
        "-I", android_jar,
        "--manifest", ANDROID_DIR / "AndroidManifest.xml",
        "-R", res_zip,
        "-A", assets,
        "--java", gen_dir,
        "--min-sdk-version", str(MIN_SDK),
        "--target-sdk-version", str(TARGET_SDK),
        "--version-code", str(VERSION_CODE),
        "--version-name", VERSION_NAME,
        "--auto-add-overlay",
    ])

    # 5. javac
    log("[5/9] javac (Java sources + generated R)")
    java_sources = sorted((ANDROID_DIR / "src").rglob("*.java")) + sorted(gen_dir.rglob("*.java"))
    if not java_sources:
        raise BuildError("No Java sources found.")
    classes_dir = BUILD_DIR / "classes"
    run([
        javac, "--release", "11", "-encoding", "UTF-8", "-Xlint:-options",
        "-classpath", android_jar, "-d", classes_dir, *java_sources,
    ])

    # 6. d8
    log("[6/9] d8 (dex bytecode)")
    class_files = sorted(classes_dir.rglob("*.class"))
    dex_dir = BUILD_DIR / "dex"
    run([
        java, "-Xmx1g", "-cp", d8_jar, "com.android.tools.r8.D8",
        "--release", "--min-api", str(MIN_SDK), "--lib", android_jar,
        "--output", dex_dir, *class_files,
    ])
    dex_file = dex_dir / "classes.dex"
    if not dex_file.exists():
        raise BuildError("d8 did not produce classes.dex")

    # 7. Add classes.dex to the APK
    log("[7/9] Packaging classes.dex")
    with_dex = BUILD_DIR / "with-dex.apk"
    shutil.copyfile(base_apk, with_dex)
    with zipfile.ZipFile(with_dex, "a", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.write(dex_file, "classes.dex")

    # 8. zipalign
    log("[8/9] zipalign")
    aligned_apk = BUILD_DIR / "aligned.apk"
    run([zipalign, "-f", "-p", "4", with_dex, aligned_apk])

    # 9. Sign
    log("[9/9] Signing")
    KEYSTORE_DIR.mkdir(parents=True, exist_ok=True)
    if not KEYSTORE.exists():
        log("  Generating local signing key (android/keystore/ace-release.jks)…")
        run([
            keytool, "-genkeypair", "-keystore", KEYSTORE, "-storetype", "PKCS12",
            "-alias", KEY_ALIAS, "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000",
            "-storepass", KEYSTORE_PASS, "-keypass", KEYSTORE_PASS,
            "-dname", "CN=Ace, OU=Personal, O=Ace, L=Local, ST=Local, C=IN",
        ])
    DIST_DIR.mkdir(parents=True, exist_ok=True)
    final_apk = DIST_DIR / "Ace.apk"
    if final_apk.exists():
        final_apk.unlink()
    run([
        java, "-jar", apksigner_jar, "sign",
        "--ks", KEYSTORE, "--ks-key-alias", KEY_ALIAS,
        "--ks-pass", "pass:" + KEYSTORE_PASS, "--key-pass", "pass:" + KEYSTORE_PASS,
        "--out", final_apk, aligned_apk,
    ])

    # Verify signature + manifest
    log("")
    log("Verifying APK")
    verify = run([java, "-jar", apksigner_jar, "verify", "--verbose", "--print-certs", final_apk])
    for line in verify.splitlines():
        if line.startswith(("Verifies", "Verified using", "Signer #1 certificate DN", "Signer #1 certificate SHA-256")):
            log("  " + line.strip())
    badging = run([aapt2, "dump", "badging", final_apk])
    for line in badging.splitlines():
        if line.startswith(("package:", "sdkVersion:", "targetSdkVersion:", "application-label:", "launchable-activity:", "uses-permission:")):
            log("  " + line.strip())

    root_copy = ROOT / "Ace.apk"
    shutil.copyfile(final_apk, root_copy)

    size_mb = final_apk.stat().st_size / (1024 * 1024)
    log("")
    log("Build complete")
    log(f"  APK:    {final_apk}  ({size_mb:.2f} MB)")
    log(f"  Copy:   {root_copy}")
    log(f"  SHA256: {sha256(final_apk)}")
    log("")
    log("Install on a phone with USB debugging enabled:  adb install -r Ace.apk")


if __name__ == "__main__":
    try:
        main()
    except BuildError:
        raise
    except KeyboardInterrupt:
        sys.exit(130)
