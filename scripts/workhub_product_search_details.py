"""Format the existing catalog's features and specifications for proposals."""

import re


FEATURE_TITLE = '■ 제품 특징'
SPEC_TITLE = '■ SPEC.'
_PREFIX = re.compile(r'^(?:[■□●○◆◇▪•★☆▶▷✓✔*＊#※–―-]+\s*|\d{1,2}[.)]\s*)')
_FEATURE_HEADING = re.compile(r'^(?:(?:제품|상품)\s*(?:의\s*)?)?(?:특장점|특\s*징|설명|특성\s*및\s*장점)\s*[.:：]?\s*$')
_SPEC_HEADING = re.compile(r'^(?:SPEC(?:IFICATIONS?)?\.?|(?:제품|상품|상세)\s*(?:의\s*)?(?:사양|스펙|규격)|스펙|사양)\s*[:：]?\s*$', re.I)
_SPEC_FIELD = re.compile(
    r'^(?:(?:제품|상품|본체|포장|박스|칼라박스|컬러박스|전체|내부|외부|총|최대|실)\s*)*'
    r'(?:구성품?|규격|크기|사이즈|가로|세로|길이|높이|두께|지름|치수|용량|중량|무게|색상|컬러|소재|재질|재료|'
    r'원재료(?:명)?|성분|함량|원산지|제조국|제조원|제조사|모델명|정격(?:\s*(?:전압|용량|소비전력|출력))?|'
    r'전압|소비전력|전원|주파수|출력|배터리(?:\s*용량)?|적재하중|(?:KC\s*)?인증(?:번호)?|적합성식별번호|'
    r'유통기한|소비기한|보관방법|포장방법|포장상태|(?:접었을|펼쳤을)\s*때)'
    r'(?:\s*(?:[/,]|및)\s*[가-힣A-Za-z ]{1,15}|\s*\([^)]{1,15}\))*$', re.I
)
_SPEC_PAIR = re.compile(r'^([^:：·]{1,40}?)\s*[:：·]\s*(.+)$')
_UNIT_FIELD = re.compile(r'^(정격\s*전압|정격\s*소비전력|소비전력|정격|용량|중량|무게|전압)\s+(?=\d)(.+)$')
_DECIMAL = re.compile(r'^\d+\.\d+\s*(?:[×x*㎜㎝㎏]|(?:mm|cm|kg|ml|m|g|l|w|v|hz)\b)', re.I)
_LINE_BREAK = re.compile(r'<br\s*/?>|_x000[abcd]_', re.I)


def _clean_line(line):
    line = ' '.join(line.split())
    return line if _DECIMAL.match(line) else _PREFIX.sub('', line).strip()


def _field(line, explicit=False):
    pair = _SPEC_PAIR.fullmatch(line) or _UNIT_FIELD.fullmatch(line)
    if pair and (explicit or _SPEC_FIELD.fullmatch(pair[1])):
        return f'{pair[1].strip()} : {pair[2].strip()}'
    return line if explicit else None


def proposal_detail_sections(row):
    """Return two ordered sections without inferring unrecorded specifications."""
    features, specs = [], []
    in_specs = False
    continues_feature = False
    for raw in _LINE_BREAK.sub('\n', row.get('description') or '').splitlines():
        line = _clean_line(raw)
        if not line:
            continues_feature = False
            continue
        heading, separator, contents = line.replace('：', ':', 1).partition(':')
        if _FEATURE_HEADING.fullmatch(heading) or _SPEC_HEADING.fullmatch(heading):
            in_specs = bool(_SPEC_HEADING.fullmatch(heading))
            continues_feature = False
            line = _clean_line(contents) if separator else ''
            if not line:
                continue
        spec = _field(line, explicit=in_specs)
        marked = _PREFIX.match(raw.lstrip())
        if spec:
            specs.append(spec)
            continues_feature = False
        elif features and not marked and (continues_feature or len(raw) - len(raw.lstrip()) >= 2):
            features[-1] += ' ' + line
        else:
            features.append(line)
            continues_feature = raw.lstrip().startswith('■')

    if not specs:
        for raw in _LINE_BREAK.sub('\n', row.get('composition') or '').splitlines():
            line = _clean_line(raw)
            if line and not _SPEC_HEADING.fullmatch(line):
                specs.append(_field(line, explicit=True))

    features = list(dict.fromkeys(features)) or ['제품 특징 확인 필요']
    specs = list(dict.fromkeys(specs)) or ['제품 사양 확인 필요']
    return ([f'{index}. {line}' for index, line in enumerate(features, 1)],
            [f'▶ {line}' for line in specs])
