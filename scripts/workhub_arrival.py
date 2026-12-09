import json


def init(connection):
    connection.execute("""CREATE TABLE IF NOT EXISTS toss_arrival_orders (
        order_item_id TEXT PRIMARY KEY, order_id TEXT NOT NULL, order_day TEXT NOT NULL,
        sales_hold INTEGER NOT NULL, order_amount INTEGER NOT NULL, details_json TEXT NOT NULL)""")
    connection.execute("""CREATE TABLE IF NOT EXISTS toss_arrival_cases (
        id INTEGER PRIMARY KEY, order_item_id TEXT NOT NULL UNIQUE REFERENCES toss_arrival_orders,
        created_at TEXT NOT NULL, created_by TEXT NOT NULL, status TEXT NOT NULL DEFAULT '접수',
        note TEXT NOT NULL DEFAULT '')""")


def listing(c, cases, query, day, page):
    join = 'JOIN' if cases else 'LEFT JOIN'
    source = f' FROM toss_arrival_orders o {join} toss_arrival_cases s ON s.order_item_id=o.order_item_id'
    predicates, args = [], []
    if day:
        predicates.append('o.order_day=?')
        args.append(day)
    if query:
        predicates.append('(instr(o.details_json,?)>0 OR instr(o.order_item_id,?)>0)')
        args.extend([query, query])
    if predicates:
        source += ' WHERE ' + ' AND '.join(predicates)
    total = c.execute('SELECT COUNT(*)' + source, args).fetchone()[0]
    page = max(1, min(page, (total+49)//50))
    order = 's.id DESC' if cases else 'o.order_day DESC,o.order_item_id DESC'
    rows = c.execute('SELECT o.*,s.id AS case_id,s.status,s.note,s.created_at,s.created_by' + source
                     + ' ORDER BY ' + order + ' LIMIT 50 OFFSET ?', [*args, 50*(page-1)])
    result = []
    for row in rows:
        item = dict(row)
        item['details'] = json.loads(item.pop('details_json'))
        result.append(item)
    return dict(rows=result, total=total, page=page)


def receive(c, item, user, now):
    if not c.execute('SELECT 1 FROM toss_arrival_orders WHERE order_item_id=?', (item,)).fetchone():
        raise ValueError('해당 도착보장 주문이 없습니다.')
    c.execute("""INSERT INTO toss_arrival_cases (order_item_id,created_by,created_at) VALUES (?,?,?)
        ON CONFLICT(order_item_id) DO NOTHING""", (item, user, now))
    return c.execute('SELECT id FROM toss_arrival_cases WHERE order_item_id=?', (item,)).fetchone()[0]


def update(c, item, status, note):
    if status not in ('접수','처리중','완료') or not isinstance(note, str) or len(note)>4000:
        raise ValueError('상태와 처리내용을 확인해주세요. (최대 4,000자)')
    if not c.execute('UPDATE toss_arrival_cases SET status=?,note=? WHERE order_item_id=?',
                     (status,note,item)).rowcount:
        raise ValueError('접수된 도착보장 CS가 없습니다.')
