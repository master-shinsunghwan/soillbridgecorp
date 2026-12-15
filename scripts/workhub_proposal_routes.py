"""Workhub HTTP actions for customer proposal requests."""
import json
import sqlite3
from urllib.parse import unquote, urlsplit
from zipfile import BadZipFile

from workhub_proposal_requests import parse_mail, recommend, terms
from workhub_proposal_templates import HTML, LIMIT, XLSX, Library, export


def get(handler, path, db_path):
    if path == '/proposal-request':
        handler.send_bytes(HTML.read_bytes(), 'text/html; charset=utf-8')
    elif path == '/api/proposal-request/templates':
        try:
            handler.send_json({'templates': Library(db_path).listing()})
        except sqlite3.Error:
            handler.send_json({'message': '저장 양식을 불러올 수 없습니다.'}, status=503)
    else:
        handler.send_json({'message': '제안서 경로를 확인해 주세요.'}, status=404)


def post(handler, path, config, db_path):
    origin = handler.headers.get('Origin', '')
    if handler.headers.get('X-Workhub-Catalog') != '1' or (origin and urlsplit(origin).netloc != handler.headers.get('Host', '')):
        handler.send_json({'message': '업무자동화 화면에서 다시 시도해 주세요.'}, status=403)
        return
    upload = path == '/api/proposal-request/templates'
    try:
        length = int(handler.headers.get('Content-Length', '0'))
    except ValueError:
        length = 0
    if not 0 < length <= (LIMIT if upload else 200_000):
        handler.send_json({'message': '업로드 파일 또는 입력 내용의 크기를 확인해 주세요.'}, status=413)
        return
    if handler.headers.get_content_type() != ('application/octet-stream' if upload else 'application/json'):
        handler.send_json({'message': '요청 형식을 확인해 주세요.'}, status=400)
        return
    raw = handler.rfile.read(length)
    try:
        if upload:
            meta = Library(db_path).add(unquote(handler.headers.get('X-File-Name', '')), raw)
            handler.send_json(meta)
            return
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise ValueError('입력 내용을 확인해 주세요.')
        action = path.rsplit('/', 1)[-1]
        if action == 'parse':
            handler.send_json(parse_mail(data.get('mail')))
        elif action == 'mapping':
            handler.send_json(Library(db_path).save_mapping(data))
        elif action == 'recommend':
            handler.send_json(recommend(config, db_path, terms(data)))
        elif action == 'export':
            document, filename = export(config, db_path, data)
            handler.send_bytes(document, XLSX, download_name=filename)
        else:
            handler.send_json({'message': '제안서 경로를 확인해 주세요.'}, status=404)
    except (json.JSONDecodeError, UnicodeError):
        handler.send_json({'message': '요청 내용을 읽을 수 없습니다.'}, status=400)
    except ValueError as error:
        handler.send_json({'message': str(error)}, status=400)
    except (OSError, sqlite3.Error, BadZipFile):
        handler.send_json({'message': '양식 또는 상품 데이터를 처리할 수 없습니다. 잠시 뒤 다시 시도해 주세요.'}, status=503)
