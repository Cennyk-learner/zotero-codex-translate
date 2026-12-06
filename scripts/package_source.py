"""Package committed plugin sources and the sources of the bundled MIT toolkit."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
from urllib.request import urlopen
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
TOOLKIT_VERSION = "5.1.2"
TOOLKIT_COMMIT = "17218501bb0b82aac4db04578454f9161023c104"
TOOLKIT_SHA256 = "9e748948809a427370299510d1ab7dab8bc9835db640e5cc4d8aad65875f53c3"
TOOLKIT_URL = f"https://codeload.github.com/windingwind/zotero-plugin-toolkit/zip/{TOOLKIT_COMMIT}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--toolkit-zip", type=Path, help="Use a locally cached upstream source ZIP")
    args = parser.parse_args()
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    package = json.loads(subprocess.check_output(["git", "show", f"{commit}:package.json"], cwd=ROOT))
    if package["dependencies"]["zotero-plugin-toolkit"] != TOOLKIT_VERSION:
        raise SystemExit("Update the pinned toolkit source and digest to match package.json.")
    if args.toolkit_zip:
        toolkit = args.toolkit_zip.read_bytes()
    else:
        with urlopen(TOOLKIT_URL, timeout=90) as response:
            toolkit = response.read()
    if hashlib.sha256(toolkit).hexdigest() != TOOLKIT_SHA256:
        raise SystemExit("Upstream source archive digest differs from the verified release.")

    version = package["version"]
    prefix = f"bilingual-pdf-translate-{version}/"
    dist = ROOT / "dist"
    dist.mkdir(exist_ok=True)
    target = dist / f"corresponding-source-{version}.zip"
    with tempfile.TemporaryDirectory(dir=dist) as temp:
        archive = Path(temp) / "source.zip"
        subprocess.run(
            ["git", "archive", "--format=zip", f"--prefix={prefix}", "-o", str(archive), commit],
            cwd=ROOT, check=True,
        )
        with ZipFile(archive, "a") as bundle:
            bundle.writestr(prefix + f"vendor/zotero-plugin-toolkit-{TOOLKIT_VERSION}-source.zip", toolkit)
        archive.replace(target)
    print(f"{target.name} from {commit}")


if __name__ == "__main__":
    main()
