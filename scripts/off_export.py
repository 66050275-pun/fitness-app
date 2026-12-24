"""Writes the product data that came from Open Food Facts into a folder, for somebody who asked for a copy.

    python scripts/off_export.py --key ../service-account.json --out ../off-data

The Open Database License asks for this on request. Run it on your own computer and send both files. The repository is public,
so neither they nor the key may ever get into it: the script refuses a path inside the repository. See docs/OPEN_FOOD_FACTS.md.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import gzip
import json
from pathlib import Path
import sys
from typing import Any

from off_import import Stop, read_all

from backend.food_cache_settings import read_service_account
from backend.off_library import open_client
from backend.off_library_settings import OffLibrarySettings

ROOT = Path(__file__).resolve().parents[1]
DATA_FILE, README_FILE = "off-thailand.jsonl.gz", "README.txt"
# Our own notes. How often and when our users' searches found a product says something about them and nothing about the product,
# and so does the lack of an import date. offLastModified says how old the data is.
OURS = ("seenCount", "lastSeenAt", "fetchedAt", "importedAt", "importSource")
README = """Packaged products sold in Thailand, from Open Food Facts
Exported on {date}. {count} products.

Contains data from Open Food Facts (https://world.openfoodfacts.org), available under the Open Database License (ODbL).

Licences
- The database: Open Database License (ODbL) 1.0, https://opendatacommons.org/licenses/odbl/1-0/
- Its contents: Database Contents License (DbCL) 1.0, https://opendatacommons.org/licenses/dbcl/1-0/
- Product photos (addresses only, no photo is included): CC BY-SA 3.0, https://creativecommons.org/licenses/by-sa/3.0/
  by the contributors of Open Food Facts

You may use, change and share this data. When you use it in public, name Open Food Facts and the licence. When you share it or a
changed version of it, do so under the ODbL as well.

What was changed
Only products with the country tag en:thailand, a name and a valid barcode were kept, and only some of their fields.
Nutrition is per 100 g or 100 ml: calories in kcal, sodium in mg, everything else in g. null means not known.

{file}: one JSON object per line, UTF-8, packed with gzip.
"""


def outside_repository(path: Path, what: str) -> Path:
    path = path.expanduser().resolve()
    # The folders are compared, not their names: ~/App and ~/app can be the same one.
    if any(parent.exists() and parent.samefile(ROOT) for parent in (path, *path.parents)):
        raise Stop(f"{what} must be outside the repository. It is public, and this must not be published there")
    return path


def check_folder(folder: Path) -> Path:
    folder = outside_repository(folder, "--out")
    if folder.exists() and not folder.is_dir():
        raise Stop("--out must be a folder")
    return folder


def export(collection: Any, folder: Path, now: datetime) -> int:
    folder = check_folder(folder)
    folder.mkdir(parents=True, exist_ok=True)
    count = 0
    with gzip.open(folder / DATA_FILE, "wt", encoding="utf-8", newline="\n") as file:
        for _, document in read_all(collection):
            if document.get("removedFromOff"):
                continue
            fields = {name: document[name] for name in sorted(document) if name not in OURS}
            file.write(json.dumps(fields, ensure_ascii=False) + "\n")
            count += 1
    (folder / README_FILE).write_text(README.format(date=now.date().isoformat(), count=count, file=DATA_FILE), encoding="utf-8",
                                      newline="\n")
    return count


def main(arguments: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--key", required=True, type=Path, help="the JSON key file of the service account")
    parser.add_argument("--out", required=True, type=Path, help="a folder outside the repository")
    parser.add_argument("--database", default=OffLibrarySettings.database, help="as FOOD_CACHE_DATABASE")
    parser.add_argument("--collection", default=OffLibrarySettings.collection, help="as OFF_LIBRARY_COLLECTION")
    options = parser.parse_args(arguments)
    try:
        folder = check_folder(options.out)
        account = read_service_account({"gcp_service_account": outside_repository(options.key, "--key").read_text(encoding="utf-8")})
        if account is None:
            raise Stop("--key is not the JSON key of a service account")
        client = open_client(OffLibrarySettings(True, options.collection, options.database, service_account=account))
        count = export(client.collection(options.collection), folder, datetime.now(timezone.utc))
    except (Stop, OSError) as error:
        print(f"Nothing to send: {error}", file=sys.stderr)
        return 1
    print(f"{count} products are in {folder}. Send both files: {DATA_FILE} and {README_FILE}.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
