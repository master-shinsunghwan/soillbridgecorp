from pathlib import Path
import sys
import unittest
from unittest.mock import MagicMock, Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import workhub_product_search as catalog


class ProductImageDownloadTests(unittest.TestCase):
    def test_main_priority_staff_cover_and_unavailable_fallback(self):
        lead = '/api/product-search/edited-image/2'
        fallback = '/api/product-search/edited-image/1'
        external = 'https://gi.esmplus.com/shop/cover.jpg'
        item = dict(code='A&B', photo=fallback+'/thumb', mainFiles=[external, lead],
                    gallery=[{'src': fallback}], detailFiles=[lead+'9'])
        self.assertEqual(catalog.main_sources(item), [external, lead, fallback])
        self.assertEqual(catalog.cover_path(item), '/api/product-search/original-image?kind=cover&index=0&code=A%26B')
        with patch.object(catalog, 'download_remote_image', return_value=None), \
             patch.object(catalog, 'image', side_effect=lambda c,d,path: ('image/jpeg', path)):
            self.assertEqual(next(catalog.cover_assets(None,None,item))[1], lead)
            item['mainFiles'] = [external]
            self.assertEqual(next(catalog.cover_assets(None,None,item))[1], fallback)
        item['mainFiles'] = [lead]
        self.assertEqual(catalog.cover_path(item), lead+'/thumb')
        self.assertEqual(catalog.main_sources({'detailFiles':[lead]}), [])

    def test_reads_only_registered_kind_and_index_and_preserves_original(self):
        source = 'https://img.ofgod.com/example/detail.jpg'
        raw = b'\xff\xd8\xfforiginal-image-data'
        item = {'code': 'QA-01', 'name': '상품', 'ex': False, 'purchaseCost': 1000,
                'mainFiles': [], 'gallery': [{'src': '/api/product-search/media/' + 'a' * 64}],
                'detailFiles': [source]}
        with patch.object(catalog, 'load_item', return_value=item), \
                patch.object(catalog, 'store', return_value=Mock(latest=Mock(return_value={}))), \
                patch.object(catalog, 'image', return_value=('image/jpeg', raw)) as local, \
                patch.object(catalog, 'download_remote_image', return_value=raw) as remote:
            self.assertEqual(catalog.original_image(Path('.'), Path('db'), 'QA-01', 'detail', 0), ('image/jpeg', raw))
            self.assertEqual(remote.call_args.args[0], source)
            self.assertEqual(catalog.original_image(Path('.'), Path('db'), 'QA-01', 'main', 0), ('image/jpeg', raw))
            self.assertEqual(local.call_args.args[2], item['gallery'][0]['src'])
            self.assertIsNone(catalog.original_image(Path('.'), Path('db'), 'QA-01', 'detail', 1))
            self.assertIsNone(catalog.original_image(Path('.'), Path('db'), 'QA-01', 'detail', -1))
            self.assertEqual(remote.call_count, 1)

    def test_only_same_host_redirects_and_known_download_hosts_are_allowed(self):
        source = 'https://img.ofgod.com/example/image.jpg'
        client = MagicMock()
        response = client.getresponse.return_value.__enter__.return_value
        response.status = 302
        response.getheader.return_value = 'https://unlisted.example/image.jpg'
        with patch.object(catalog, 'HTTPSConnection', return_value=client) as request:
            self.assertIsNone(catalog.download_remote_image(source, allow_redirects=True))
            self.assertEqual(request.call_count, 1)
            self.assertIsNone(catalog.download_remote_image('https://unlisted.example/image.jpg'))
            self.assertEqual(request.call_count, 1)

    def test_extra_supplier_image_sources_are_https_only(self):
        with patch.object(catalog, 'HTTPConnection') as plain, patch.object(catalog, 'HTTPSConnection') as tls:
            tls.return_value.getresponse.return_value.__enter__.return_value.status = 404
            for host in catalog.HTTPS_CATALOG_HOSTS:
                catalog.download_remote_image(f'http://{host}/photo.jpg')
                catalog.download_remote_image(f'https://{host}.invalid/photo.jpg')
                catalog.download_remote_image(f'https://{host}/photo.jpg')
            plain.assert_not_called()
            self.assertEqual(tls.call_count, len(catalog.HTTPS_CATALOG_HOSTS))


if __name__ == '__main__':
    unittest.main()
