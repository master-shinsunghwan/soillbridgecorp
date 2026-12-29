"""Publish the prepared proposal catalog into a Workhub search-only database.

Run on the workstation that has the source preview and its supplier files.
Install the resulting SQLite file as config/product_search.sqlite in Workhub.

For a separate, rate-only artifact, pass --freight-only and a new JSON path.
The ERP reads config/dispatch_freight.json. Replace the file atomically only
after verification. The source directory must be a trusted preview checkout.
"""
import argparse
import hashlib
import json
import os
import re
import sqlite3
import sys
from contextlib import closing
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageOps

MEDIA_PATH = re.compile(r"/(media|asset|edited-image)/([^/]+)(/thumb)?$")
IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}


def export_freight(items, destination):
    """Build an isolated ERP rate list from the same prepared source, without a catalog DB."""
    rates = []
    seen = set()
    for item in items:
        code, flag = item.get("code"), item.get("ex")
        if (not isinstance(code, str) or not code or code.strip() != code or code in seen
                or any(ord(ch) < 32 for ch in code)):
            raise ValueError("상품코드 누락 또는 중복을 확인하세요.")
        seen.add(code)
        fee = item.get("individual")
        blocked = item.get("individualBlocked", False)
        if type(flag) is not bool or type(blocked) is not bool:
            continue
        if blocked or type(fee) is not int or not 0 <= fee < 10**12:
            fee = None
        rates.append(dict(code=code, ex=flag, individual=fee, individualBlocked=blocked))
    if not rates:
        raise ValueError("내보낼 상품별 배송 기준이 없습니다.")
    raw = json.dumps({"format":"workhub-freight-v1", "items":rates},
                     ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(raw) > 8*1024*1024:
        raise ValueError("ERP 배송 기준 파일이 8MB를 초과합니다.")
    with destination.open("xb") as output:
        output.write(raw)
    print(f"ERP 배송 기준 {len(rates)}개 · 미확인 제외 {len(seen)-len(rates)}개")


def package(source_dir, destination, *, freight_only=False):
    sys.path.insert(0, str(source_dir.resolve()))
    from serve_catalog_preview import originals, persisted
    from catalog_edits import effective, identity
    if freight_only:
        return export_freight((effective(item, *persisted.get(identity(item), (0, {})))
                               for item in originals), destination)
    from serve_catalog_preview import export_image, extra, catalog_store
    from live_catalog_data import remote

    cost_lines = json.loads((source_dir / "ui-live-costs.json").read_text(encoding="utf8"))
    aliases = {}
    temporary = destination.with_suffix(".building")
    if temporary.exists() or destination.exists():
        raise FileExistsError(f"Output already exists: {destination}")

    with closing(sqlite3.connect(temporary)) as db, db:
        db.executescript("""
            CREATE TABLE products (code TEXT PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE media (id TEXT PRIMARY KEY, mime TEXT NOT NULL, original BLOB NOT NULL, thumbnail BLOB NOT NULL);
        """)

        def media_url(url):
            if not url:
                return ""
            if remote(url):
                return url
            match = MEDIA_PATH.fullmatch(url)
            if not match:
                return ""
            kind, key, thumb = match.groups()
            ref = kind, key
            if ref not in aliases:
                try:
                    if kind == "asset":
                        mime, raw = extra[key]
                    elif kind == "edited-image":
                        mime, raw = catalog_store.image(int(key), False)
                    else:
                        raw = export_image(f"/media/{key}")
                        # Inspect the file bytes rather than trusting the workbook extension.
                        with Image.open(BytesIO(raw)) as image:
                            mime = Image.MIME[image.format]
                    if mime not in IMAGE_TYPES:
                        raise ValueError("unsupported image type")
                    ident = hashlib.sha256(raw).hexdigest()
                    if db.execute("SELECT 1 FROM media WHERE id=?", (ident,)).fetchone() is None:
                        with Image.open(BytesIO(raw)) as image:
                            image.thumbnail((112, 90))
                            rgba = ImageOps.exif_transpose(image).convert("RGBA")
                            background = Image.new("RGB", rgba.size, "white")
                            background.paste(rgba, mask=rgba.getchannel("A"))
                            preview = BytesIO()
                            background.save(preview, "JPEG", quality=81)
                        db.execute("INSERT INTO media VALUES (?,?,?,?)", (ident, mime, raw, preview.getvalue()))
                    aliases[ref] = f"/api/product-search/media/{ident}"
                except (OSError, KeyError, TypeError, ValueError, Image.DecompressionBombError):
                    print(f"Skipped unreadable image: {url}", flush=True)
                    aliases[ref] = ""
            result = aliases[ref]
            return result + "/thumb" if thumb and result else result

        # Whitelist fields used by the staff search UI. Original Excel/PPT files and
        # unrelated proposal history stay on the source workstation.
        fields = """
            code name model brand purchaseSupplier purchaseCost base costBasis qty
            individual carton cartonFallback prices canFallback priceBlocked
            individualBlocked category gallery photo ex sourceKind individualBundle
            giftChannels stockLabel saleState receiptState receiptDate detailSource
            giftPriceNote
        """.split()
        for n, original in enumerate(originals, 1):
            current = effective(original, *persisted.get(identity(original), (0, {})))
            row = {k: current[k] for k in fields if k in current}
            for key in ("mainFiles", "detailFiles"):
                row[key] = list(filter(None, map(media_url, current.get(key, []))))
            row["photo"] = media_url(row.get("photo"))
            row["gallery"] = [dict(label=item["label"], src=src) for item in current["gallery"]
                              if (src := media_url(item["src"]))]
            if cost := current.get("importCost"):
                matches = [line["name"] for line in cost_lines
                           if line["id"] == cost["id"] and line["unit"] == cost["unit"]]
                if len(matches) == 1:
                    row["importMatch"] = [cost["id"], matches[0]]
            db.execute("INSERT INTO products VALUES (?,?)",
                       (row["code"], json.dumps(row, ensure_ascii=False, separators=(",", ":"))))
            if n % 500 == 0:
                print(f"Prepared {n} / {len(originals)} products", flush=True)
        print(f"{len(originals)} products · {db.execute('SELECT count(*) FROM media').fetchone()[0]} unique images",
              flush=True)
    os.replace(temporary, destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source_dir", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--freight-only", action="store_true",
                        help="Export only ERP dispatch rates to a new dispatch_freight.json file.")
    args = parser.parse_args()
    package(args.source_dir, args.destination, freight_only=args.freight_only)
