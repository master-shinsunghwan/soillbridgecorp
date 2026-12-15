"""Regression checks for proposal pricing, reusable templates, and split quotes."""
from io import BytesIO
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from openpyxl import Workbook, load_workbook
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import workhub_proposal_requests as request
import workhub_proposal_templates as template

MAIL = """안녕하십니까? 테스트상사 김담당입니다.
※ 회신 기한 : 2026. 12.16 (수) 18시까지
업체명 경쟁력 있는 상품으로 3개이네 품목 제안요청 드립니다.
1. 고객사명 : 테스트 고객사
2. 행 사 명 : 27년도 설선물
3. 예상 매입가 : 51,000원~57,000원(VAT, 개별배송비 포함)
   선호도가 높은 상품이면 금액 한도 10%범위에서 초과 가능
4. 예상 수량 : 총 5개 이내 품목 운영 (품목별 약 50개 ~ 최대 120개)
5. 예상 납기일 : 1월 28일 수량 확정, 2월 4일까지 배송완료
6. 배송 방법 : 개별배송
7. 선호 상품 : 브랜드 상품, 생활/주방가전
"""

PRODUCT = dict(code='SB-TEST', name='타워형 5L 가습기', model='QA-5L', brand='테스트',
               purchaseSupplier='(주)테스트', purchaseCost=41600, individual=3850,
               carton=6000, qty=10, saleState='판매중', costBasis='과세·부가세 포함')


def xlsx(coway=False):
    book = Workbook()
    sheet = book.active
    sheet.title = '요약 리스트_예시' if coway else '상품제안'
    if coway:
        sheet['A3'] = '순번'
        sheet['A4'] = '순번'
        for col, val in zip('BCDEFGHIJKLMNOP', ('카테고리', '상품이미지', '상품명', '제품 코드',
            '상세규격', '제조사', '원산지', '소비자가', '공급가 (VAT별도)', '공급가 (VAT포함)', '인터넷 최저가 대비 할인율',
            '인터넷 최저가 (배송비 포함)', '인터넷 최저가 URL', '최대운영수량', '비고')):
            sheet[col+'4'] = val
        sheet['D5'] = '샘플 상품'
        sheet['D67'] = '이전 자료'
        book.create_sheet('(1)_예시')['A7'] = '샘플 연락처'
        detail = book.create_sheet('(1)')
        detail['A10'] = '제품 이미지'
        detail['A26'] = '제품 상세 내용'
        detail.merge_cells('A27:I38')
    else:
        sheet.append(['순번', '상품명', '대표 이미지', '협력사 공급가', '비고', '기존 계산'])
        sheet['F2'] = '=D2*2'
    file = BytesIO()
    book.save(file)
    book.close()
    return file.getvalue()


class ProposalRequestTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.config = Path(self.tmp.name)
        self.path = self.config / 'qa.sqlite'
        self.criteria = request.terms(request.parse_mail(MAIL))

    def test_confirmed_terms_pricing_and_range(self):
        self.assertEqual(self.criteria['maxItems'], 3)
        self.assertEqual(self.criteria['exception'], 10)
        self.assertEqual(self.criteria['tiers'], [{'low': 51000, 'high': 57000, 'floor': None}])
        self.assertEqual(request.prices(PRODUCT, self.criteria), (51750, 47045))
        self.assertTrue(request.candidate(dict(PRODUCT, purchaseCost=50000), self.criteria)['exceptional'])
        self.assertIsNone(request.candidate(dict(PRODUCT, saleState='일시품절'), self.criteria))
        self.assertIsNone(request.candidate(dict(PRODUCT, individual=None), self.criteria))
        self.assertEqual(request.candidate(PRODUCT, dict(self.criteria, supplier='테스트'))['category'], '생활가전')

    def test_coway_export_removes_examples_and_uses_selected_prices(self):
        library = template.Library(self.path)
        raw = xlsx(coway=True)
        meta = library.add('고객사.xlsx', raw)
        meta = library.save_mapping(dict(id=meta['id'], sheet=meta['sheet'], start=5, mapping=template.COWAY_COLUMNS))
        self.assertEqual(library.add('이름변경.xlsx', raw)['mapping'], meta['mapping'])
        photo = BytesIO()
        Image.new('RGB', (80, 120), 'green').save(photo, 'JPEG')
        with patch.object(template.catalog, 'items', return_value=[PRODUCT]), \
             patch.object(template, 'proposal_image', return_value=photo.getvalue()):
            chosen = dict(code=PRODUCT['code'], price=51750, online=59800, url='https://example.com/model', stock=None)
            exported, _ = template.export(self.config, self.path, dict(terms=self.criteria, template=meta['id'], selected=[chosen]))
            stale = dict(chosen, price=52000)
            with self.assertRaisesRegex(ValueError, '단가가 변경'):
                template.export(self.config, self.path, dict(terms=self.criteria, template=meta['id'], selected=[stale]))
        with BytesIO(exported) as file:
            book = load_workbook(file)
            self.addCleanup(book.close)
            self.assertEqual(book.sheetnames, ['요약 리스트', '(1)'])
            summary, detail = book.worksheets
            self.assertEqual((summary['K5'].value, detail['C8'].value), (51750, 51750))
            self.assertEqual(summary['N5'].hyperlink.target, 'https://example.com/model')
            self.assertIsNone(summary['D67'].value)
            self.assertIn('가용 수량', detail['A27'].value)
            self.assertTrue(all(len(sheet._images) == 1 for sheet in book.worksheets))

    def test_generic_mapping_and_formula_translation(self):
        library = template.Library(self.path)
        meta = library.add('일반.xlsx', xlsx())
        self.assertEqual(meta['layouts'][0]['columns'][-1]['field'], 'formula')
        meta = library.save_mapping(dict(id=meta['id'], sheet='상품제안', start=2,
                                         mapping={'A': 'number', 'B': 'name', 'D': 'price', 'F': 'formula'}))
        row = dict(name='=외부 문자열', price=51000)
        data = template.build(xlsx(), meta, [row, row], self.criteria)
        with BytesIO(data) as stream:
            workbook = load_workbook(stream)
            self.addCleanup(workbook.close)
            sheet = workbook.active
            self.assertEqual(sheet['F3'].value, '=D3*2')
            self.assertEqual(sheet['B3'].data_type, 's')


if __name__ == '__main__':
    unittest.main()
