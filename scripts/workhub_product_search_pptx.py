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

from workhub_product_search_details import FEATURE_TITLE, SPEC_TITLE, proposal_detail_sections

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


def _single(shape, value, sizes=(7.0, 6.5, 6.0)):
    size, lines, truncated = _fit_lines(shape, value, sizes)
    _write_text(shape, lines, size)
    return truncated


def _section_wrap(items, width):
    lines = []
    for item in items:
        first, *rest = _wrap(_text(item), width - 1)
        lines.extend((first, *("  " + line for line in rest)))
    return lines


def _limit_section(lines, count, width):
    if len(lines) <= count:
        return lines
    visible = lines[:count]
    tail = visible[-1].rstrip()
    while _measure(tail + "…") > width:
        tail = tail[:-1].rstrip()
    visible[-1] = tail + "…"
    return visible


def _features(shape, row):
    features, specs = proposal_detail_sections(row)
    note = _text(row.get("notes"))
    width = _available_width(shape)
    for size, spacing, count in ((10, 15.5, 16), (9.5, 14, 17), (9, 12.5, 19)):
        feature_lines = _section_wrap(features, width / size)
        spec_lines = _section_wrap(specs, width / size)
        note_lines = _section_wrap(["비고  " + note], width / size) if note else []
        if 3 + len(feature_lines) + len(spec_lines) + len(note_lines) <= count:
            break
    # Reserve room for both headings and the technical details even on dense slides.
    note_lines = _limit_section(note_lines, 2, width / size)
    budget = count - 3 - len(note_lines)
    reserved_specs = min(len(spec_lines), budget // 2)
    feature_lines = _limit_section(feature_lines, budget - reserved_specs, width / size)
    spec_lines = _limit_section(spec_lines, budget - len(feature_lines), width / size)
    lines = [FEATURE_TITLE, *feature_lines, "", SPEC_TITLE, *spec_lines, *note_lines]
    _write_text(shape, lines, size, spacing=spacing)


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


def _place_image(tree, picture, feature_box, raw, relationships, archive, written_media, name):
    image = _product_image(raw)
    if image:
        kind, width, height = image
        filename = f"product-{sha256(raw).hexdigest()}.{kind}"
        if filename not in written_media:
            archive.writestr(f"ppt/media/{filename}", raw)
            written_media.add(filename)
        _add_relationship(relationships, "rId2", "image", f"../media/{filename}")
        picture.find("p:nvPicPr/p:cNvPr", NS).set("descr", name)
        offset = picture.find("p:spPr/a:xfrm/a:off", NS)
        extent = picture.find("p:spPr/a:xfrm/a:ext", NS)
        frame_width, frame_height = int(extent.get("cx")), int(extent.get("cy"))
        ratio = min(frame_width / width, frame_height / height)
        cx, cy = round(width * ratio), round(height * ratio)
        offset.set("x", str(int(offset.get("x")) + (frame_width - cx) // 2))
        offset.set("y", str(int(offset.get("y")) + (frame_height - cy) // 2))
        extent.set("cx", str(max(1, cx)))
        extent.set("cy", str(max(1, cy)))
        return

    # Reuse the product panel and show a small editable message at its center.
    message = deepcopy(feature_box)
    props = message.find("p:nvSpPr/p:cNvPr", NS)
    props.attrib.update(id="5000", name="Image availability")
    transform = message.find("p:spPr/a:xfrm", NS)
    picture_box = picture.find("p:spPr/a:xfrm", NS)
    box_offset, box_extent = picture_box
    transform.find("a:off", NS).attrib.update(box_offset.attrib)
    transform.find("a:ext", NS).attrib.update(box_extent.attrib)
    message.find("p:txBody/a:p/a:pPr", NS).set("algn", "ctr")
    _write_text(message, ["상품 이미지 미등록"], 10, vertical="ctr")
    i = list(tree).index(picture)
    tree.remove(picture)
    tree.insert(i, message)


def _slide(template, relationships, row, index, total, archive, written_media):
    slide = deepcopy(template)
    tree = slide.find("p:cSld/p:spTree", NS)
    shapes = {}
    for shape in tree:
        props = shape.find("./*/p:cNvPr", NS)
        if props is not None:
            shapes[props.get("name")] = shape
    text = {int(key.split()[-1]): shape for key,shape in shapes.items() if key.startswith("TextBox ")}
    name = _text(row.get("name"))[:1200] or _text(row.get("model")) or "상품"
    size, lines, _ = _fit_lines(text[4], name, (21, 19, 17, 15), max_lines=2)
    if len(lines) == 2 and size > 15:
        size, lines, _ = _fit_lines(text[4], name, (17, 15), max_lines=2)
    _write_text(text[4], lines, size, spacing=size * 1.05, vertical="ctr")

    price = row.get("supply_price")
    has_price = type(price) is int and price >= 0
    if has_price:
        _single(text[6], "개당 공급가", (5.5, 5))
    else:
        tree.remove(text[6])
    _single(text[7], f"{price:,}원" if has_price else "공급가 확인 필요", (12, 11, 10, 9))
    basis = _text(row.get("price_basis"))
    tax = _text(row.get("tax")).replace("과세·", "")
    if re.search(r"(?i)(?:부가세|VAT)\s*(?:포함|별도)|면세", tax):
        basis = re.sub(r"(?i)(?:부가세|VAT)\s*(?:포함|별도)|면세", "", basis).strip(" ·/()-")
    if has_price and basis:
        _single(text[8], basis, (6, 5.5, 5))
    else:
        tree.remove(text[8])

    brand = _text(row.get("brand"))
    maker = _text(row.get("manufacturer"))
    maker_text = " · ".join(dict.fromkeys(value for value in (brand, maker) if value))
    qty = row.get("pack_qty")
    shipping = _text(row.get("shipping"))
    pack_shipping = " · ".join(value for value in (f"{qty}개입" if type(qty) is int and qty > 0 else "", shipping) if value)
    summary = _text(row.get("composition"))
    for box, value in ((18, _text(row.get("code"))), (22, tax), (26, _text(row.get("model"))), (30, _text(row.get("origin"))),
                       (38, maker_text), (42, pack_shipping)):
        _single(text[box], value or "—")
    _single(text[34], summary or "—")
    _features(text[13], row)
    _single(text[48], f"{index:02d} / {total:02d}", (7.5, 7, 6.5))

    links = []
    for field, label, key in (("main_link", "대표 이미지", "rId4"), ("detail_link", "상세페이지", "rId5")):
        url = _external_link(row.get(field))
        if url:
            if links:
                links.append(("  ·  ", None))
            _add_relationship(relationships, key, "hyperlink", url, external=True)
            links.append((label, key))
    if links:
        _write_text(text[46], [links], 7.5)
    else:
        _single(text[46], "—")
    _place_image(tree, shapes["Picture 10"], text[13], row.get("image"), relationships, archive, written_media, name)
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
        result.writestr("[Content_Types].xml", _xml(contents))
    return output.getvalue()
