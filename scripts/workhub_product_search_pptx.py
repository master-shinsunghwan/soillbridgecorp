"""Build an editable Soilbridge PowerPoint from the ordered Workhub selection."""

from copy import deepcopy
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import re
import unicodedata
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile

from PIL import Image

from workhub_product_search_details import proposal_detail_sections

TEMPLATE_PATH = Path(__file__).resolve().parents[1] / "templates" / "product_search_offer.pptx"
P = "http://schemas.openxmlformats.org/presentationml/2006/main"
A = "http://schemas.openxmlformats.org/drawingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
REL = "http://schemas.openxmlformats.org/package/2006/relationships"
CT = "http://schemas.openxmlformats.org/package/2006/content-types"
NS = {"p": P, "a": A}
EMU_PER_POINT = 12700
for prefix, uri in (("p", P), ("a", A), ("r", R)):
    ET.register_namespace(prefix, uri)


def _xml(element):
    return ET.tostring(element, encoding="utf-8", xml_declaration=True)


def _add_relationship(parent, key, kind, target, external=False):
    attrs = {"Id": key, "Type": f"{R}/{kind}", "Target": target}
    if external:
        attrs["TargetMode"] = "External"
    ET.SubElement(parent, f"{{{REL}}}Relationship", attrs)


def _text(value):
    value = re.sub(r"(?i)_x000[abcd]_", "\n", str(value or ""))
    value = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]", "", value)
    return " ".join(value.split())


def _char_width(character):
    if unicodedata.combining(character):
        return 0
    if character.isspace():
        return .34
    if unicodedata.east_asian_width(character) in ("W", "F"):
        return 1.0
    if character in "MW@%":
        return .90
    return .63


def _measure(text):
    return sum(_char_width(character) for character in text)


def _wrap(text, limit):
    lines = []
    while text:
        width = 0
        for i, character in enumerate(text):
            width += _char_width(character)
            if width > limit:
                split = max(1, i)
                break
        else:
            return lines + [text]
        space = text.rfind(" ", 0, split + 1)
        if space >= split * .65:
            split = space
        lines.append(text[:split].rstrip())
        text = text[split:].lstrip()
    return lines or [""]


def _available_width(shape):
    ext = shape.find("p:spPr/a:xfrm/a:ext", NS)
    bodyprops = shape.find("p:txBody/a:bodyPr", NS)
    margins = int(bodyprops.get("lIns", 0)) + int(bodyprops.get("rIns", 0))
    return (int(ext.get("cx")) - margins) / EMU_PER_POINT * .94


def _fit_lines(shape, value, sizes, max_lines=1):
    width = _available_width(shape)
    for size in sizes:
        lines = _wrap(value, width / size)
        if len(lines) <= max_lines:
            return size, lines, False
    lines = lines[:max_lines]
    tail = lines[-1]
    while _measure(tail + "…") > width / size:
        tail = tail[:-1].rstrip()
    lines[-1] = tail + "…"
    return size, lines, True


def _write_text(shape, lines, size, spacing=None, vertical=None):
    body = shape.find("p:txBody", NS)
    bodyprops = body.find("a:bodyPr", NS)
    bodyprops.set("wrap", "none")
    if vertical:
        bodyprops.set("anchor", vertical)
    for fit in list(bodyprops):
        if fit.tag in {f"{{{A}}}{name}" for name in ("noAutofit", "normAutofit", "spAutoFit")}:
            bodyprops.remove(fit)
    ET.SubElement(bodyprops, f"{{{A}}}noAutofit")
    old = body.findall("a:p", NS)
    paragraph_props = old[0].find("a:pPr", NS)
    run_props = old[0].find("a:r/a:rPr", NS)
    for paragraph in old:
        body.remove(paragraph)
    for line in lines:
        paragraph = ET.SubElement(body, f"{{{A}}}p")
        style = deepcopy(paragraph_props)
        if spacing is not None:
            for tag in ("lnSpc", "spcBef", "spcAft"):
                prop = style.find(f"a:{tag}", NS)
                if prop is not None:
                    style.remove(prop)
            space = ET.Element(f"{{{A}}}lnSpc")
            ET.SubElement(space, f"{{{A}}}spcPts", val=str(round(spacing * 100)))
            style.insert(0, space)
            for offset, tag in enumerate(("spcBef", "spcAft"), 1):
                space = ET.Element(f"{{{A}}}{tag}")
                ET.SubElement(space, f"{{{A}}}spcPts", val="0")
                style.insert(offset, space)
        paragraph.append(style)
        for label, relationship in ([(line, None)] if isinstance(line, str) else line):
            run = ET.SubElement(paragraph, f"{{{A}}}r")
            props = deepcopy(run_props)
            props.set("sz", str(round(size * 100)))
            if relationship:
                props.set("u", "sng")
                color = props.find("a:solidFill/a:srgbClr", NS)
                if color is not None:
                    color.set("val", "004D73")
                ET.SubElement(props, f"{{{A}}}hlinkClick", {f"{{{R}}}id": relationship})
            run.append(props)
            node = ET.SubElement(run, f"{{{A}}}t")
            if label != label.strip():
                node.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
            node.text = label


def _external_link(value):
    if not isinstance(value, str) or not value or len(value) > 2048 or re.search(r"[\s\x00-\x1f\x7f]", value):
        return None
    try:
        url = urlsplit(value)
        if url.scheme in ("https", "http") and url.hostname and not (url.username or url.password):
            return value
    except ValueError:
        pass
    return None


def _product_image(raw):
    if not isinstance(raw, bytes) or not raw:
        return None
    try:
        with Image.open(BytesIO(raw)) as image:
            kind = {"JPEG": "jpeg", "PNG": "png"}.get(image.format)
            width, height = image.size
            if kind and width > 0 and height > 0:
                image.verify()
                return kind, width, height
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError):
        pass
    return None


def _box(shape, x, y, width, height):
    transform = shape.find("p:spPr/a:xfrm", NS)
    transform.find("a:off", NS).attrib.update(x=str(round(x * 9525)), y=str(round(y * 9525)))
    transform.find("a:ext", NS).attrib.update(cx=str(round(width * 9525)), cy=str(round(height * 9525)))


def _lock_layout(tree):
    """Keep text editable while protecting the approved positions and dimensions."""
    for shape in tree:
        for kind in ("sp", "pic", "graphicFrame"):
            if shape.tag != f"{{{P}}}{kind}":
                continue
            props = shape.find(f"./*/p:cNv{kind[0].upper() + kind[1:]}Pr", NS)
            locks = props.find(f"a:{kind}Locks", NS)
            if locks is None:
                locks = ET.Element(f"{{{A}}}{kind}Locks")
                props.insert(0, locks)
            locks.attrib.update(noMove="1", noResize="1", noGrp="1")
            if kind == "graphicFrame":
                locks.set("noDrilldown", "1")
            else:
                locks.attrib.update(noRot="1", noEditPoints="1", noAdjustHandles="1",
                                    noChangeArrowheads="1", noChangeShapeType="1")
                if kind == "pic":
                    locks.attrib.update(noCrop="1", noChangeAspect="1")


def _toggle_tiles(group, sequences, targets):
    """Hide the base tiles on zoom, even for a portrait with wide side margins."""
    next_id = 1 + max(int(node.get("id")) for node in group.findall(".//p:cTn", NS))
    for index, seq in enumerate(sequences):
        showing = index % 2 == 0
        effects = seq.find("p:cTn/p:childTnLst/p:par/p:cTn/p:childTnLst/p:par/p:cTn/p:childTnLst", NS)
        for target in targets:
            effect = deepcopy(effects.find("p:par", NS))
            effect.find("p:cTn", NS).attrib.update(
                presetClass="exit" if showing else "entr", nodeType="withEffect")
            for node in effect.findall(".//p:cTn", NS):
                node.set("id", str(next_id))
                next_id += 1
            effect.find(".//p:spTgt", NS).set("spid", target)
            effect.find(".//p:to/p:strVal", NS).set("val", "hidden" if showing else "visible")
            effects.append(effect)


def _gallery(slide, shapes, row, relationships, archive, written_media):
    """The template pairs each tile with a click-to-enlarge copy and two triggers."""
    tree = slide.find("p:cSld/p:spTree", NS)
    photos = []
    for raw in row.get("images") or [row.get("image")]:
        info = _product_image(raw)
        if info and all(raw != prior[0] for prior in photos):
            photos.append((raw, info))
        if len(photos) == 3:
            break
    count = len(photos)
    cells = {
        0: [],
        1: [(56, 69, 490, 490)],
        2: [(56, 69, 490, 260), (56, 333, 490, 226)],
        3: [(56, 69, 490, 284), (56, 358, 241, 201), (305, 358, 241, 201)],
    }[count]
    timing = slide.find("p:timing", NS)
    group = timing.find("p:tnLst/p:par/p:cTn/p:childTnLst", NS)
    sequences = group.findall("p:seq", NS)
    for i in range(4):
        tile, view = shapes[f"Tile{i+1}"], shapes[f"View{i+1}"]
        if i >= count:
            tree.remove(tile)
        if i >= count or count < 2:
            tree.remove(view)
            for seq in sequences[i*2:i*2+2]:
                group.remove(seq)
            if i >= count:
                continue
        raw, (kind, width, height) = photos[i]
        filename = f"product-{sha256(raw).hexdigest()}.{kind}"
        if filename not in written_media:
            archive.writestr(f"ppt/media/{filename}", raw)
            written_media.add(filename)
        rid = "rId2" if not i else f"rIdPhoto{i+1}"
        _add_relationship(relationships, rid, "image", f"../media/{filename}")
        x, y, w, h = cells[i]
        cx, cy = x+w/2, y+h/2
        scale = min(w/width, h/height)
        for image in (tile, view):
            _box(image, cx-width*scale/2, cy-height*scale/2, width*scale, height*scale)
            image.find("p:blipFill/a:blip", NS).set(f"{{{R}}}embed", rid)
            image.find("p:nvPicPr/p:cNvPr", NS).set("descr", f"{_text(row.get('name'))} 사진 {i+1}")
        if count > 1:
            show = sequences[2*i]
            factor = str(round(100000 * 502 / max(width, height) / scale))
            show.find(".//p:animScale/p:by", NS).attrib.update(x=factor, y=factor)
            motion = show.find(".//p:animMotion", NS)
            motion.set("path", f"M 0 0 L {(301-cx)/1280:.8f} {(314-cy)/720:.8f} E")
    if count < 2:
        slide.remove(timing)
        slide.remove(slide.find("p:transition", NS))
    else:
        targets = [shapes[f"Tile{j+1}"].find("p:nvPicPr/p:cNvPr", NS).get("id") for j in range(count)]
        _toggle_tiles(group, sequences[:count*2], targets)
    if count and _text(row.get("sale")).replace(" ", "") in {"품절", "일시품절"}:
        # Keep the stock notice on the lead photo without changing the original image.
        badge = deepcopy(shapes["재고 상태"])
        props = badge.find("p:nvSpPr/p:cNvPr", NS)
        next_id = max(int(n.get("id")) for n in tree.findall(".//p:cNvPr", NS)) + 1
        props.attrib.update(id=str(next_id), name="대표 사진 품절 표시")
        origin = shapes["Tile1"].find("p:spPr/a:xfrm/a:off", NS)
        _box(badge, int(origin.get("x"))/9525 + 8, int(origin.get("y"))/9525 + 8, 95, 33)
        badge.find("p:spPr/a:solidFill/a:srgbClr", NS).set("val", "C92D40")
        _write_text(badge, ["일시 품절"], 13)
        for color in badge.findall("p:txBody//a:srgbClr", NS):
            color.set("val", "FFFFFF")
        tree.insert(list(tree).index(shapes["사진 안내"]), badge)
    caption = shapes["사진 안내"]
    parts = []
    if count > 1:
        linked = any(_external_link(row.get(k)) for k in ("main_link", "detail_link"))
        hint = ("슬라이드 쇼에서 사진을 눌러 확대하세요." if linked else
                "슬라이드 쇼에서 사진을 누르면 커지고, 다시 누르면 원래대로 돌아옵니다.")
        parts.append((hint, None))
    for field, label, key in (("main_link", "대표 이미지", "rId4"), ("detail_link", "상세페이지", "rId5")):
        url = _external_link(row.get(field))
        if url:
            if parts:
                parts.append(("   ·   ", None))
            _add_relationship(relationships, key, "hyperlink", url, external=True)
            parts.append((label, key))
    if not photos:
        _box(caption, 38, 282, 526, 64)
        parts = [("등록된 사진이 없습니다.", None), ("   ", None)] + parts
    elif not parts:
        tree.remove(caption)
        return
    caption_size = min(11.5, 393 / max(1, _measure("".join(t for t, _ in parts))))
    _write_text(caption, [parts], int(caption_size * 2) / 2)


def _details(row):
    if row.get("curated"):
        return row["curated"]["features"], row["curated"]["spec"]
    raw_features, raw_specs = proposal_detail_sections(row)
    features, specs = [], []
    for line in raw_features:
        body = re.sub(r"^\d+\.\s*", "", line)
        label, sep, value = body.replace("：", ":", 1).partition(":")
        if sep and 0 < len(label.strip()) <= 9 and value.strip():
            features.append((label.strip(), value.strip()))
        elif body != "제품 특징 확인 필요":
            features.append(("", body))
    # The shared Excel formatter only uses composition when no other spec is present.
    composition = proposal_detail_sections({"composition": row.get("composition")})[1]
    for raw in dict.fromkeys([*composition, *raw_specs]):
        text = raw.removeprefix("▶ ").strip()
        label, sep, value = text.replace("：", ":", 1).partition(":")
        if not sep or len(label) > 20:
            label, value = ("구성" if raw in composition else "사양"), text
        if value.strip() not in ("", "-", "제품 사양 확인 필요", "상세페이지 참조"):
            specs.append((label.strip(), value.strip()))
    return features, specs


def _table(shape, rows, height):
    """Resize native table rows and preserve the template's label and value styles."""
    table = shape.find(".//a:tbl", NS)
    widths = [int(c.get("w"))/EMU_PER_POINT for c in table.findall("a:tblGrid/a:gridCol", NS)]
    originals = table.findall("a:tr", NS)
    for tr in originals:
        table.remove(tr)
    row_height = height / len(rows)
    for i, values in enumerate(rows):
        tr = deepcopy(originals[min(i, len(originals)-1)])
        table.append(tr)
        tr.set("h", str(round(row_height*9525)))
        for cell, width, value in zip(tr.findall("a:tc", NS), widths, values):
            text = _text(value)
            available = width-15
            size = int(2 * min(12.5, row_height*.46, available / max(1, _measure(text)))) / 2
            if size < 9:
                size = 9
                lines = _wrap(text, available/size)
                if len(lines) > 1:
                    cell.find("a:tcPr", NS).set("anchor", "ctr")
                    cell.find("a:txBody/a:bodyPr", NS).set("wrap", "none")
                    # Keep a long value accessible when the printed cell is abbreviated.
                    summary = lines[0].rstrip()
                    while _measure(summary+"…") > available/size:
                        summary = summary[:-1]
                    text = summary+"…"
            cell.find(".//a:rPr", NS).set("sz", str(round(size*100)))
            cell.find(".//a:t", NS).text = text
    full = "\n".join("  ".join(_text(v) for v in line) for line in rows)
    shape.find("p:nvGraphicFramePr/p:cNvPr", NS).set("descr", full)


def _shipping(row):
    shipping = _text(row.get("shipping") or row.get("price_basis"))
    method = shipping.partition(" · ")[0]
    fees = []
    for key, amount in re.findall(r"(개별|카톤)\s*([\d,]+원)", shipping):
        fees.append((key+" 배송비", amount))
    note = " · ".join(t for t in map(_text, (row.get("notes") or "").splitlines()) if t and t != row.get("sale"))
    if not fees:
        fees.append(("배송 조건", shipping or "확인 필요"))
    if note:
        if len(fees) == 2:
            fees = [("개별 / 카톤", " / ".join(v for _, v in fees))]
        fees.append(("비고", note))
    if len(fees) == 1:
        fees.append(("과세 구분", _text(row.get("tax")) or "확인 필요"))
    return method, fees


def _color_box_notice(tree, shapes, row, price_width, tax_and_shipping):
    """Use the live product note, keeping the optional charge out of the quote."""
    name = _text(row.get("name"))
    option = (row.get("curated") or {}).get("box")
    if option not in ("칼라박스", "기프트박스") and not re.search(
            r"(?:칼라|컬러)\s*박스\s*(?:추가|선택)\s*(?:시)?\s*\+?\s*1,?000\s*원", name):
        return
    label = "기프트박스" if option == "기프트박스" else "칼라박스"
    notice = deepcopy(shapes["상품 특징"])
    props = notice.find("p:nvSpPr/p:cNvPr", NS)
    new_id = max(int(n.get("id")) for n in tree.findall(".//p:cNvPr", NS)) + 1
    props.attrib.update(id=str(new_id), name="칼라박스 추가금")
    props.attrib.pop("descr", None)
    # Use the blank space between the unit and the right-aligned shipping note.
    # Stack the two parts for longer delivery labels, without resizing any existing fields.
    x = min(935, 710 + price_width)
    if _measure(tax_and_shipping) > 12 or label == "기프트박스":
        _box(notice, x, 167, 88, 43)
        _write_text(notice, [label, "+1,000원"], 10.5, spacing=13)
    else:
        _box(notice, x, 173, 119, 30)
        _write_text(notice, [label+" +1,000원"], 10.5)
    notice.find("p:spPr/a:solidFill/a:srgbClr", NS).set("val", "FFF0D8")
    for color in notice.findall("p:txBody//a:srgbClr", NS):
        color.set("val", "944305")
    tree.append(notice)


def _slide(template, relationships, row, index, total, archive, written_media):
    slide = deepcopy(template)
    tree = slide.find("p:cSld/p:spTree", NS)
    shapes = {}
    for shape in tree:
        props = shape.find("./*/p:cNvPr", NS)
        if props is not None:
            shapes[props.get("name")] = shape

    def field(key, value, size, minimum=10, lines=1):
        shape = shapes[key]
        text = _text(value)
        if not text:
            tree.remove(shape)
            return
        sizes = [size] + list(range(int(size)-1, minimum-1, -1))
        fitted, parts, truncated = _fit_lines(shape, text, sizes, max_lines=lines)
        if truncated:
            shape.find("./*/p:cNvPr", NS).set("descr", text)
        _write_text(shape, parts, min(fitted, 13) if len(parts) > 1 else fitted)

    copy = row.get("curated") or {}
    name = copy.get("title") or _text(row.get("name")) or _text(row.get("model")) or "상품"
    field("Title", name, 24 if _measure(name) < 35 else 14, 11, 1 if _measure(name) < 35 else 2)
    category = copy.get("cat") or _text(row.get("category"))
    field("상품 분류", (category+"   /   " if category else "")+"상품 제안서", 13)
    badge = "단독상품" if row.get("exclusive") else (copy.get("brand") or f"{index:02d} / {total:02d}")
    field("단독상품", badge, 12, 9)
    field("상품 특징", copy.get("tag") or row.get("brand"), 12, 9)
    field("재고 상태", "일시 품절" if row.get("sale") == "일시품절" else row.get("sale"), 12)
    qty = row.get("pack_qty")
    unit = {"대당 공급가": "대", "세트당 공급가": "세트", "병당 공급가": "병"}.get(copy.get("unit"), "개")
    pack = f"{qty:,}{unit}" if type(qty) is int and qty > 0 else ""
    if not row.get("sale"):
        _box(shapes["구성 수량"], 839, 72, 395, 34)
    field("구성 수량", copy.get("qty") or (f"박스당 {pack}" if pack else row.get("code")), 12.5)

    price = row.get("supply_price")
    priced = type(price) is int and price > 0
    value = f"{price:,}원" if priced else ("단종 상품" if row.get("sale") == "단종" else "공급가 확인 필요")
    width = min(260, max(179, round(_measure(value)*47)))
    _box(shapes["공급 단가"], 588, 158, width, 57)
    _box(shapes["단가 기준"], 592+width, 169, 348-width, 39)
    field("공급 단가", value, 34 if priced else 22, 16)
    field("단가 기준", (copy.get("unit") or "개당 공급가") if priced else "", 15, 10)
    method, fees = _shipping(row)
    tax = _text(row.get("tax")).replace("과세·", "")
    tax_and_shipping = ", ".join(filter(None, (tax, method)))
    field("세금과 배송", tax_and_shipping, 12.5, 9)

    features, specs = _details(row)
    if not features:
        tree.remove(shapes["제목 제품 특장점"])
    display = list(features[:5])
    if len(features) > 5 and not any(label for label, _ in features):
        display = []
        for _, text in features:
            if display and _measure(display[-1][1]+"  ·  "+text) < 32:
                display[-1] = ("", display[-1][1]+"  ·  "+text)
            else:
                display.append(("", text))
        display = display[:5]
    for i in range(5):
        key, desc = f"핵심어 {i+1}", f"특장점 설명 {i+1}"
        if i >= len(display):
            tree.remove(shapes[key])
            tree.remove(shapes[desc])
            continue
        label, body = display[i]
        height = min(52, 145/len(display))
        y = 261 + i * height
        if label:
            _box(shapes[key], 590, y, 150, height)
            _box(shapes[desc], 742, y, 496, height)
            field(key, label, 13.5)
            field(desc, body, 13.5, 10, 2 if height > 40 else 1)
        else:
            tree.remove(shapes[desc])
            _box(shapes[key], 590, y, 644, height)
            shapes[key].find(".//a:rPr", NS).set("b", "0")
            field(key, body, 13.5, 10, 2 if height > 40 else 1)
    if features:
        shapes["제목 제품 특장점"].find("./*/p:cNvPr", NS).set(
            "descr", "\n".join(" ".join(filter(None, pair)) for pair in features))
    if len(specs) > 5:
        specs = specs[:4] + [("기타 사양", " · ".join(f"{k} {v}" for k, v in specs[4:]))]
    if specs:
        _table(shapes["상품 구성 및 사양"], specs, 132)
    else:
        tree.remove(shapes["상품 구성 및 사양"])
        tree.remove(shapes["제목 구성 및 상세 사양"])

    model = _text(copy.get("model", row.get("model")))
    if model.replace(" ", "") in {"면세상품", "면세", "과세", "해당없음", "-"}:
        model = ""
    maker = _text(row.get("manufacturer"))
    identity = next(((k, v) for k, v in (("모델명", model), ("브랜드", row.get("brand") or copy.get("brand")),
                                         ("제조원", maker)) if v), ("모델명", "—"))
    if copy.get("brand") and not model and maker:
        identity = ("제조원", maker)
    if len(fees) > 1 and fees[1][0] == "카톤 배송비" and copy.get("brand"):
        fees[1] = ("합포장·카톤 배송비", fees[1][1])
    bottom = [
        [identity[0], identity[1] or "—", "원산지", row.get("origin") or "—", *fees[0]],
        ["상품코드", row.get("code"), "박스당 수량", pack or "—", *fees[1]],
    ]
    _table(shapes["상품 및 배송 정보"], bottom, 62)
    _gallery(slide, shapes, row, relationships, archive, written_media)
    _color_box_notice(tree, shapes, row, width, tax_and_shipping)
    _lock_layout(tree)
    return _xml(slide)


def build_pptx(rows):
    """Return a native PPTX with one editable template slide per supplied product."""
    rows = list(rows)
    if not rows:
        raise ValueError("선택한 상품이 없습니다.")
    output = BytesIO()
    with ZipFile(TEMPLATE_PATH) as template, ZipFile(output, "w", ZIP_DEFLATED) as result:
        presentation = ET.fromstring(template.read("ppt/presentation.xml"))
        slide_ids = presentation.find("p:sldIdLst", NS)
        slide_ids.clear()
        rels_path = "ppt/_rels/presentation.xml.rels"
        presentation_rels = ET.fromstring(template.read(rels_path))
        presentation_rels.remove(next(rel for rel in presentation_rels if rel.get("Type") == f"{R}/slide"))
        contents = ET.fromstring(template.read("[Content_Types].xml"))
        slide_type = next(part.attrib["ContentType"] for part in contents if part.get("PartName") == "/ppt/slides/slide1.xml")
        contents.remove(next(part for part in contents if part.get("PartName") == "/ppt/slides/slide1.xml"))
        slide = ET.fromstring(template.read("ppt/slides/slide1.xml"))
        base_slide_rels = ET.fromstring(template.read("ppt/slides/_rels/slide1.xml.rels"))
        base_slide_rels.remove(next(rel for rel in base_slide_rels if rel.get("Id") == "rId2"))
        dynamic = {"[Content_Types].xml", "ppt/presentation.xml", rels_path,
                   "ppt/slides/slide1.xml", "ppt/slides/_rels/slide1.xml.rels", "ppt/media/blank.png"}
        for item in template.namelist():
            if item not in dynamic:
                result.writestr(item, template.read(item))

        written_media = set()
        for index, row in enumerate(rows, 1):
            key = f"rId{index + 1}"
            filename = f"slides/slide{index}.xml"
            ET.SubElement(slide_ids, f"{{{P}}}sldId", {"id": str(index + 255), f"{{{R}}}id": key})
            _add_relationship(presentation_rels, key, "slide", filename)
            ET.SubElement(contents, f"{{{CT}}}Override", PartName=f"/ppt/{filename}", ContentType=slide_type)
            slide_rels = deepcopy(base_slide_rels)
            result.writestr(f"ppt/{filename}", _slide(slide, slide_rels, row, index, len(rows), result, written_media))
            result.writestr(f"ppt/slides/_rels/slide{index}.xml.rels", _xml(slide_rels))
        result.writestr("ppt/presentation.xml", _xml(presentation))
        result.writestr(rels_path, _xml(presentation_rels))
        # The package part uses a default namespace. Avoid changing the process-wide registry.
        types_xml = _xml(contents).replace(b"xmlns:ns0=", b"xmlns=").replace(b"ns0:", b"")
        result.writestr("[Content_Types].xml", types_xml)
    return output.getvalue()
