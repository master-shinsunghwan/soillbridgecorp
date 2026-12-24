"""Workhub's private product search catalog, images, and latest import costs."""
import json
import math
import re
import sqlite3
import unicodedata
from contextlib import closing
from http.client import HTTPConnection, HTTPException, HTTPSConnection
from pathlib import Path
from time import monotonic
from urllib.parse import quote, urljoin, urlsplit

from workhub_product_search_edits import EditConflict, EditStore, effective

DATABASE_NAME = "product_search.sqlite"
PROPOSAL_PRICES_NAME = "product_search_soilbridge_proposal.json"
IMAGE_ROUTE = re.compile(r"/api/product-search/(media|edited-image)/([a-f0-9]{64}|[0-9]{1,16})(/thumb)?")
HTML = Path(__file__).resolve().parents[1] / "static" / "product-search" / "index.html"
EXTERNAL_IMAGE_HOSTS = frozenset({
    'ai.esmplus.com', 'gi.esmplus.com', 'img.ofgod.com', 'store.img11.co.kr',
    'shop-phinf.pstatic.net', 'sell.smartstore.naver.com', 'img.namutechscm.com', 'img.cowinsmall.com',
    'twolcmall.com', 'www.twolcmall.com', 'twolc0317.cafe24.com',
    'doctorcia.cafe24.com', 'www.gaonfood.com', 'sdclight2022.speedgabia.com', 'bestdeal.speedgabia.com',
    'lliche.godohosting.com', 'insele.godohosting.com', 'www.innoview.co.kr',
    'innoview.co.kr', 'rodky125.diskn.com', 'cowins.linuxtest.net',
    'luce21.diskn.com', 'mapopasco.cafe24.com', 'img.ibottle.kr',
})
HTTPS_CATALOG_HOSTS = frozenset({
    'www.87gifts.com', 'asiaitems.net', 'img.gmidas.com', 'dmcstore1.cafe24.com',
    'globalgift.co.kr', 'smile-gift.kr', 'oncegift.kr',
    'ecimg.cafe24img.com', 'img.danuri.io', 'oasisprodproduct.edge.naverncp.com', 'srcommerce.co.kr',
})


def open_readonly(path):
    return closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True))


def load_proposal_prices(config):
    try:
        return json.loads((config / PROPOSAL_PRICES_NAME).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


def include_proposal_price(item, proposal_prices):
    quote = proposal_prices.get(item["code"])
    if quote is not None:
        item["soilbridgeQuote"] = quote
    return item


def load_items(config):
    proposal_prices = load_proposal_prices(config)
    with open_readonly(config / DATABASE_NAME) as conn:
        return [include_proposal_price(json.loads(line), proposal_prices)
                for (line,) in conn.execute("SELECT data FROM products ORDER BY rowid")]


def load_item(config, code):
    if not isinstance(code, str) or len(code) > 40:
        return None
    with open_readonly(config / DATABASE_NAME) as conn:
        row = conn.execute("SELECT data FROM products WHERE code=?", (code,)).fetchone()
    return include_proposal_price(json.loads(row[0]), load_proposal_prices(config)) if row else None


def cost_key(value):
    return "".join(unicodedata.normalize("NFKC", str(value or "")).split()).casefold()


def latest_import_costs(db_path):
    """Index available calculation lines from the live Workhub DB, latest first."""
    with open_readonly(db_path) as conn:
        reports = conn.execute("""
            SELECT id, updated_at, managed_product_name, result_json
            FROM import_cost_reports ORDER BY updated_at DESC, id DESC
        """).fetchall()
    by_line = {}
    by_report = {}
    for ident, updated, report_name, raw in reports:
        try:
            result = json.loads(raw or "{}")
        except json.JSONDecodeError:
            continue
        for line in result.get("products", []) if isinstance(result, dict) else []:
            if not isinstance(line, dict):
                continue
            name = cost_key(line.get("name"))
            value = line.get("landed_unit")
            if not name or type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
                continue
            cost = {"unit": value, "id": ident, "updated": updated}
            by_line.setdefault(name, []).append((cost_key(report_name), cost))
            by_report.setdefault((ident, name), cost)
    return by_line, by_report


def apply_import_cost(row, costs):
    match = row.pop("importMatch", None)
    if not match:
        return row
    ident, name = match
    line = cost_key(name)
    by_line, by_report = costs
    # Generic names such as "20cm후라이" are only comparable within the verified family.
    family = {6: "에센", 29: "베르크"}.get(ident)
    if family:
        cost = next((price for report, price in by_line.get(line, [])
                     if family in report or price["id"] == ident), None)
    else:
        cost = next((price for _, price in by_line.get(line, [])), None)
    if cost:
        row["importCost"] = cost
    elif (ident, line) in by_report:
        row["importCost"] = by_report[ident, line]
    return row


def store(db_path):
    # Use the normal Workhub DB so staff edits and replacement images follow its backup.
    return EditStore(db_path)


def items(config, db_path):
    base = load_items(config)
    overrides = store(db_path).latest()
    costs = latest_import_costs(db_path)
    return [apply_import_cost(effective(item, *overrides.get(item["code"], (0, {}))), costs)
            for item in base]


def image(config, db_path, route):
    match = IMAGE_ROUTE.fullmatch(route)
    if match is None:
        return None
    kind, ident, thumbnail = match.groups()
    if kind == "edited-image":
        if not ident.isascii() or not ident.isdigit() or len(ident) > 16:
            return None
        return store(db_path).image(int(ident), bool(thumbnail))
    if len(ident) != 64:
        return None
    query = "SELECT 'image/jpeg', thumbnail FROM media WHERE id=?" if thumbnail else "SELECT mime, original FROM media WHERE id=?"
    with open_readonly(config / DATABASE_NAME) as conn:
        return conn.execute(query, (ident,)).fetchone()


def download_remote_image(source, *, max_bytes=8 * 1024 * 1024, timeout=5, allow_redirects=False):
    """Download a known catalog image without sending browser credentials."""
    deadline = monotonic() + timeout
    connections = {'https': (HTTPSConnection, 443), 'http': (HTTPConnection, 80)}
    try:
        for _ in range(3 if allow_redirects else 1):
            url = urlsplit(source)
            allowed = url.hostname in EXTERNAL_IMAGE_HOSTS or (
                url.scheme == 'https' and url.hostname in HTTPS_CATALOG_HOSTS)
            if url.scheme not in connections or not allowed or url.username or url.password:
                return None
            connection, port = connections[url.scheme]
            remaining_time = deadline - monotonic()
            if url.port not in (None, port) or remaining_time <= 0:
                return None
            path = quote(url.path or '/', safe="/%:@!$&'()*+,;=")
            if url.query:
                path += '?' + quote(url.query, safe="/%:@!$&'()*+,;=?")
            with closing(connection(url.hostname, port, timeout=min(5 if allow_redirects else 3, remaining_time))) as client:
                client.request('GET', path, headers={'Accept': 'image/*'})
                with client.getresponse() as response:
                    location = response.getheader('Location')
                    if allow_redirects and response.status in (301, 302, 303, 307, 308) and location:
                        target = urlsplit(urljoin(source, location))
                        if target.hostname != url.hostname or (url.scheme == 'https' and target.scheme != 'https'):
                            return None
                        source = target.geturl()
                        continue
                    kind = response.getheader('Content-Type', '').split(';', 1)[0].strip().lower()
                    length = response.getheader('Content-Length')
                    length = int(length) if length and length.isascii() and length.isdigit() else None
                    if response.status != 200 or (length is not None and length > max_bytes):
                        return None
                    if not (kind.startswith('image/') or kind in ('', 'application/octet-stream')):
                        return None
                    data = bytearray()
                    while len(data) <= max_bytes and monotonic() < deadline:
                        chunk = response.read1(min(65536, max_bytes + 1 - len(data)))
                        if not chunk:
                            return bytes(data) if length is None or len(data) == length else None
                        data.extend(chunk)
    except (HTTPException, OSError, ValueError):
        return None
    return None


def supported_image(src):
    if not isinstance(src,str) or not src:
        return False
    if IMAGE_ROUTE.fullmatch(src):
        return True
    try:
        url = urlsplit(src)
        return (url.scheme in ("https","http") and not url.username and not url.password
                and url.port in (None,443 if url.scheme=="https" else 80)
                and (url.hostname in EXTERNAL_IMAGE_HOSTS or
                     url.scheme=="https" and url.hostname in HTTPS_CATALOG_HOSTS))
    except ValueError:
        return False


def main_sources(item):
    """Ordered product covers. Never treat a detail sheet as a cover."""
    sources = [*(item.get('mainFiles') or []), item.get('photo'),
               *(row.get('src') for row in item.get('gallery') or [] if isinstance(row, dict))]
    return list(dict.fromkeys(src.removesuffix('/thumb') if IMAGE_ROUTE.fullmatch(src) else src
                              for src in sources if supported_image(src)))


def cover_path(item):
    """Staff-only image URL. External addresses stay on the server."""
    sources = main_sources(item)
    if not sources:
        return ''
    if IMAGE_ROUTE.fullmatch(sources[0]):
        return sources[0] + '/thumb'
    return '/api/product-search/original-image?kind=cover&index=0&code=' + quote(item['code'], safe='')


def cover_assets(config, db_path, item, *, timeout=6):
    """Try available registered mains first with one deadline for all remote attempts."""
    deadline = monotonic() + timeout
    for source in main_sources(item):
        if IMAGE_ROUTE.fullmatch(source):
            asset = image(config, db_path, source)
        else:
            remaining = deadline - monotonic()
            if remaining <= 0:
                continue
            asset = registered_image(config, db_path, {'mainFiles': [source]}, 'main', 0,
                                     timeout=min(4, remaining))
        if asset:
            if not IMAGE_ROUTE.fullmatch(source):
                from PIL import Image
                from io import BytesIO
                try:
                    with Image.open(BytesIO(asset[1])) as picture:
                        if picture.width * picture.height > 40_000_000:
                            continue
                        picture.verify()
                except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
                    continue
            yield asset


def original_image(config, db_path, code, kind, index):
    """Read a main or detail file registered against the requested product."""
    if kind not in ('main', 'detail', 'cover') or type(index) is not int or index < 0:
        return None
    item = load_item(config, code)
    if item is None:
        return None
    item = effective(item, *store(db_path).latest().get(code, (0, {})))
    if kind == 'cover':
        return next(cover_assets(config, db_path, item), None) if index == 0 else None
    return registered_image(config, db_path, item, kind, index)


def registered_image(config, db_path, item, kind, index, *, timeout=60):
    """Resolve an image from the same item already checked for catalog access."""
    if kind not in ('main', 'detail') or type(index) is not int or index < 0:
        return None
    if kind == 'main':
        files = item.get('mainFiles') or [entry.get('src') for entry in item.get('gallery', [])] or [item.get('photo')]
    else:
        files = item.get('detailFiles') or []
    if index >= len(files) or not isinstance(files[index], str):
        return None
    source = files[index]
    if IMAGE_ROUTE.fullmatch(source):
        return image(config, db_path, source.removesuffix('/thumb'))

    data = download_remote_image(source, max_bytes=32 * 1024 * 1024, timeout=timeout, allow_redirects=True)
    if data:
        for signature, mime in ((b'\xff\xd8\xff', 'image/jpeg'), (b'\x89PNG\r\n\x1a\n', 'image/png'),
                                (b'GIF87a', 'image/gif'), (b'GIF89a', 'image/gif')):
            if data.startswith(signature):
                return mime, data
        if data.startswith(b'RIFF') and data[8:12] == b'WEBP':
            return 'image/webp', data
    return None
