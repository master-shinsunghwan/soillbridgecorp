"""Extract an editable draft from a vendor's table screenshot. Never persist OCR output."""
import re
from io import BytesIO

from PIL import Image, ImageOps

DART = "다트"
LAB = "주식회사 식물연구소"
MAX_ROWS = 50


def _rules(image, vertical=False):
    # The last column has visible horizontal borders, even on highlighted rows.
    if vertical:
        image = image.transpose(Image.Transpose.TRANSPOSE)
    profile = image.resize((1, image.height), Image.Resampling.BOX)
    edges = []
    for y in range(image.height):
        if profile.getpixel((0, y)) < 112:
            if edges and y == edges[-1][1] + 1:
                edges[-1][1] = y
            else:
                edges.append([y, y])
    return [(a + b) // 2 for a, b in edges]


def _column(ocr, cells, lang, digits=False):
    # OCR a column in one pass. Assign tokens by position, not line number:
    # one unreadable cell must not shift the following quantities up a row.
    height = max(c.height for c in cells)
    width = max(c.width for c in cells)
    scale = max(1, min(3, round(90 / height), 2000 // width))
    pitch = (height + 16) * scale
    strip = Image.new("L", ((width + 24) * scale, pitch * len(cells)), 255)
    for i, cell in enumerate(cells):
        scaled = cell.resize((cell.width * scale, cell.height * scale), Image.Resampling.LANCZOS)
        strip.paste(scaled, (12 * scale, i * pitch + (pitch - scaled.height) // 2))
    if not digits:
        text = ocr.image_to_string(strip, lang=lang, config="--psm 6", timeout=12)
        lines = [line.strip() for line in text.splitlines() if line.strip()]
        if len(lines) == len(cells):
            return lines
        if lang == "eng":
            return [""] * len(cells)
    config = "--psm 6" + (" -c tessedit_char_whitelist=0123456789" if digits else "")
    words = ocr.image_to_data(strip, lang=lang, config=config, output_type=ocr.Output.DICT, timeout=12)
    rows = [""] * len(cells)
    ends = [0] * len(cells)
    for i, token in enumerate(words["text"]):
        if not token.strip():
            continue
        row = (words["top"][i] + words["height"][i] // 2) // pitch
        if row >= len(rows):
            continue
        if rows[row] and words["left"][i] - ends[row] > 3 * scale:
            rows[row] += " "
        rows[row] += token
        ends[row] = words["left"][i] + words["width"][i]
    return rows


def _name(korean, english):
    # Common Korean font confusions. Use an independent Latin reading to
    # distinguish a size such as '28cm' from the Korean engine's '2800'.
    name = re.sub(r"\s+", " ", korean).strip()
    for old, new in (("마미제나흐", "아이제나흐"), ("노르디국", "노르디쿡"),
                     ("계란말미", "계란말이"), ("찜솔", "찜솥"), ("곰솔", "곰솥"), ("꼼솔", "곰솥")):
        name = name.replace(old, new)
    if "eisenach" in english.replace(" ", "").lower() or "베틴" in name:
        name = re.sub(r"아이제나흐\s*\([^)]*\)", "아이제나흐(EiseNach)", name)
    name = re.sub(r"(?<=\s)(?:1H|41|버|1)(?=\s*(?:무쇠팬|세라믹|스텐냄비|궁중팬))", "IH ", name)
    for size in re.findall(r"(?<!\d)(\d{2})[ce]m", english.replace(" ", ""), re.I):
        name = re.sub(r"(?<!\d)" + size + r"[06]0(?:[01](?=[&+]))?(?!\d)", size + "cm", name)
    name = name.replace("체트", "세트").replace("금솔]", "곰솥]").replace("아이제나흐 메센", "아이제나흐 에센")
    return re.sub(" +", " ", name)


def _extract(image, ocr):
    w, h = image.size
    if w < 80 or h < 22:
        return None
    edges = _rules(image.crop((round(w * .91), 0, w, h)))
    if not edges:
        return None
    if edges[0] >= 10 and image.crop((2, 0, w - 2, edges[0] - 1)).getextrema()[0] < 150:
        edges.insert(0, 0)
    if h - edges[-1] >= 10 and image.crop((2, edges[-1] + 2, w - 2, h)).getextrema()[0] < 150:
        edges.append(h)
    bands = [(top + 2, bottom - 2) for top, bottom in zip(edges, edges[1:]) if bottom - top >= 10]
    if len(bands) < 2 or len(bands) > MAX_ROWS + 3:
        return None
    top, bottom = bands[0]
    header = image.crop((2, top, w - 2, bottom))
    if header.height > 140:
        return None
    label = ocr.image_to_string(header.resize((header.width * 3, header.height * 3)),
                                lang="kor", config="--psm 7", timeout=6)
    label = re.sub(r"\s+", "", label)
    if "품목명" in label or "발주수량" in label:
        vendor = LAB
    elif "상품명" in label and ("박스" in label or "입수" in label):
        vendor = DART
    else:
        return None
    vertical = _rules(image.crop((0, top, w, edges[-1])), vertical=True)
    dividers = [x for x in vertical if .55 * w < x < .95 * w]
    if not dividers:
        return None
    split = dividers[-1]
    end = next((x for x in vertical if x > .95 * w), w)
    # In the three-column layout the name/pack divider is often missing.
    left = split if vendor == LAB else (dividers[-2] if len(dividers) > 1 else split - (end - split))
    if left < max(6, .3 * w) or end - split < 5 or (vendor == DART and split - left < 5):
        return None
    names, numbers = [], []
    for y, stop in bands[1:]:
        if stop - y > 140:
            return None
        name = image.crop((2 if vendor == LAB else 1, y, left - (2 if vendor == LAB else 1), stop))
        boxes = image.crop((split + 2, y, end, stop))
        cells = [image.crop((left + 3, y, split, stop)), boxes] if vendor == DART else [boxes]
        if all(c.getextrema()[0] > 160 for c in [name, *cells]):
            continue
        names.append(name)
        numbers.extend(cells)
    if not names or len(names) > MAX_ROWS:
        return None
    korean = _column(ocr, names, "kor")
    english = _column(ocr, names, "eng")
    digits = _column(ocr, numbers, "eng", digits=True)
    if "" in digits and max(c.height for c in numbers) >= 32:
        smaller = [c.resize((c.width // 2, c.height // 2)) for c in numbers]
        retry = _column(ocr, smaller, "eng", digits=True)
        digits = [value or alternate for value, alternate in zip(digits, retry)]
    rows = []
    for i, source in enumerate(korean):
        name = _name(source, english[i])
        if vendor == DART:
            pack, boxes = digits[2*i:2*i+2]
        else:
            counts = re.findall(r"\(\s*(\d+)\s*입\s*\)", name)
            pack, boxes = counts[0] if len(counts) == 1 else "", digits[i]
            if pack:
                name = re.sub(r"\(\s*\d+\s*입\s*\)", "", name).strip()
        rows.append(dict(name=name, incoming=pack, boxes=boxes))
    return dict(vendor=vendor, rows=rows)


def scan(data):
    if len(data) > 10 * 1024 * 1024:
        raise ValueError("발주서 이미지는 10MB 이하로 올려주세요.")
    try:
        with Image.open(BytesIO(data), formats=["PNG", "JPEG"]) as original:
            if original.width * original.height > 16_000_000 or max(original.size) > 8192:
                raise ValueError("이미지가 너무 큽니다. 표 부분만 잘라서 올려주세요.")
            gray = ImageOps.exif_transpose(original).convert("L")
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError("이미지를 읽지 못했습니다. PNG 또는 JPG 원본을 확인해 주세요.") from exc
    gray.thumbnail((1800, 3600))
    try:
        import pytesseract
        draft = _extract(gray, pytesseract)
    except (ImportError, RuntimeError, OSError):
        draft = None
    return draft or dict(vendor="", rows=[], warning="자동 인식이 어렵습니다. 업체를 선택하고 원본과 대조해 입력해 주세요.")
