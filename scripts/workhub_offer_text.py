"""Keep facts with the specifications and reserve features for selling points."""
import re
import unicodedata
from workhub_product_search_details import proposal_detail_sections

LEAD = re.compile(r'^(?:(?:[■□●○◆◇◈▪•★☆▶▷✓✔*＊#※–―\-·◎☞☑]+\s*)|(?:\d{1,2}[.)]\s+))+')
SKIP = re.compile(r'^(?:제품|상품)?\s*(?:특징|특장점|상세\s*사양|스펙|spec\.?|제품구성|상품정보)\s*[:：]?$', re.I)
PAIR = re.compile(r'^([^:：\n]{1,28})\s*[:：]\s*(.+)')
LABELS = {'원 산 지':'원산지','사 이 즈':'사이즈','크 기':'사이즈','제품구성':'구성','상품구성':'구성','제품 구성':'구성','구성품':'구성','무게':'중량','칼라':'색상','컬러':'색상','사용가능열원':'사용 가능 열원','보관 방법':'보관방법','재 질':'재질','소 재':'소재','포장 형태':'포장형태','제품사이즈':'사이즈','박스사이즈':'박스 크기','박스 사이즈':'박스 크기','구 성':'구성','제품규격':'규격','용 량':'용량'}
SKIP_VALUE = {'-','없음','미기재','기재 없음','상세페이지 참조','제품 특징 확인 필요','제품 사양 확인 필요','해당없음','해당 없음','미확인','확인 필요','별도표기 참조.'}

def token(text):
    return re.sub(r'[^가-힣a-z0-9]+', '', unicodedata.normalize('NFKC',text).lower())

def split_text(name, composition, description):
    spec, feat, known = [], [], set()
    def add_spec(text):
        text = LEAD.sub('',text.strip()).strip()
        if not text or text in SKIP_VALUE or SKIP.fullmatch(text) or text.endswith((':','：')):return
        pair = PAIR.match(text)
        if pair:
            label, val = (x.strip() for x in pair.groups())
            label = LABELS.get(label,label)
            if not val or val in SKIP_VALUE:return
            if label=='중량' and re.match(r'(?:박스|칼라박스|컬러박스|포장)\s*(?:크기|사이즈)',val):
                label='박스 크기'
                val=re.sub(r'^.*?(?:크기|사이즈)\s*[:：]?\s*','',val)
                if not val:return
            text = label+' : '+val
        elif text and text not in ('구성','특징','재질','인증번호','규격','사이즈','색상','소비전력','정격전압'):
            text=('구성' if not spec else '규격')+' : '+text
        else:return
        key=token(text)
        if key and key not in known:
            spec.append('＊ '+text)
            known.add(key)
    for line in re.split(r'\r?\n|<br\s*/?>|(?:\s{2,}/\s{2,})|(?=＊)',composition or ''):
        add_spec(line)
    features, facts = proposal_detail_sections({'description':description or ''})
    for line in facts:
        add_spec(line.removeprefix('▶ '))
    for text in features:
        text=LEAD.sub('',text).strip()
        text=re.sub(r'^\s*(제품특징|제품 특장점|특장점)\s*[:：]\s*','',text)
        key=token(text)
        if not key or text in SKIP_VALUE or key in known or SKIP.fullmatch(text):continue
        if key in {token(name),'제품명'+token(name)} or text.endswith(('：',':')):continue
        if re.match(r'^(?:구성|규격|크기|용량|정격전압|중량|소비전력|인증번호|사용 가능 열원|코팅|사용 가능 기기|보관방법|포장형태|원산지|소비기한|사이즈|재질|KC 인증번호)\s*[:：]',text):
            add_spec(text)
            continue
        feat.append('■ '+text)
        known.add(key)
    return spec,feat

def line_count(text,width):
    return sum(max(1, (sum(2 if ord(c)>255 else 1 for c in line)+width-1)//width) for line in text.splitlines())

def display_text(lines,width,max_lines=9):
    chosen=[]
    for text in lines:
        if chosen and line_count('\n'.join(chosen+[text]),width)>max_lines:break
        chosen.append(text)
    return '\n'.join(chosen)
