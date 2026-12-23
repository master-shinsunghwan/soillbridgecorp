'use strict';

const $ = (id) => document.getElementById(id);
const money = (amount) => Number(amount).toLocaleString('ko-KR') + '원';
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) =>
  ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
const options = (values, current) => values.map(([value, label]) =>
  '<option value="' + esc(value) + '"' + (String(value) === String(current) ? ' selected' : '') + '>' + esc(label) + '</option>').join('');
const fields = {
  number: '순번', category: '카테고리', image: '대표 이미지', name: '상품명', model: '모델명',
  code: '상품코드', brand: '브랜드', composition: '구성·규격', description: '제품 설명',
  manufacturer: '제조사', origin: '원산지', retail: '소비자가', price: '요청 기준 공급가',
  gross: '공급가 VAT 포함', net: '공급가 VAT 별도', tax: '세금기준', online: '확인한 온라인 가격',
  url: '온라인 가격 링크', discount: '온라인 가격 대비 할인율', stock: '확인한 가용 수량',
  note: '비고', delivery: '배송 방식', company: '제안 업체명', contact: '담당 부서',
  phone: '연락처', email: '이메일', formula: '기존 수식 유지',
};
const stages = ['intake', 'confirmation', 'recommendations', 'review'];
const embedded = window.parent !== window;
if (embedded) $('back-search').onclick = event => {
  event.preventDefault();
  window.parent.postMessage({type:'catalog-switch'}, location.origin);
};
const state = {templates: [], template: '', terms: null, parsedMail: '', groups: [], suppliers: [],
  band: 0, shown: 15, selected: new Map()};
window.catalogSelection = () => ({codes: [...state.selected.keys()], company: state.terms?.client || state.terms?.agency,
  grade: ({10:'S',15:'A',20:'B'})[state.terms?.tier]});

function notice(message = '') {
  $('notice').textContent = message;
  $('notice').hidden = !message;
}

function stage(name) {
  for (const id of stages) $(id).hidden = id !== name;
  [...$('steps').children].forEach((item, index) => {
    if (stages[index] === name) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  });
  notice();
  window.scrollTo(0, 0);
}

async function api(action, body, file = false, download = false) {
  const headers = {};
  if (body !== undefined) {
    headers['X-Workhub-Catalog'] = '1';
    headers['Content-Type'] = file ? 'application/octet-stream' : 'application/json';
    if (file) headers['X-File-Name'] = encodeURIComponent(body.name);
  }
  const res = await fetch('/api/proposal-request/' + action, body === undefined
    ? {} : {method: 'POST', headers, body: file ? body : JSON.stringify(body)});
  if (!res.ok) {
    const error = await res.json().catch(() => ({}));
    throw new Error(error.message || error.error || '요청을 처리할 수 없습니다. 잠시 뒤 다시 시도해 주세요.');
  }
  return download ? res : res.json();
}

async function run(button, task) {
  button.disabled = true;
  notice();
  try {
    await task();
  } catch (error) {
    notice(error.message);
  } finally {
    button.disabled = false;
  }
}

function template() {
  return state.templates.find((item) => item.id === state.template);
}

function listTemplates() {
  $('template').innerHTML = options([['', '양식 선택'], ...state.templates.map((item) =>
    [item.id, item.filename + (item.mapping ? '' : ' · 열 연결 필요')])], state.template);
  $('edit-map').hidden = !template();
}

function keepTemplate(item) {
  state.templates = [item, ...state.templates.filter((saved) => saved.id !== item.id)];
  state.template = item.id;
  listTemplates();
}

function mapping(sheetName) {
  const item = template();
  if (!item) return;
  const layout = item.layouts.find((entry) => entry.sheet === (sheetName || item.sheet));
  const saved = layout.sheet === item.sheet ? item.mapping : null;
  const fixed = layout.profile === 'coway';
  const selector = [['', '입력 안 함'], ...Object.entries(fields)];
  $('mapping').hidden = false;
  $('mapping').innerHTML = '<h3>양식에 넣을 항목 확인</h3>' +
    '<div class="fields confirmation-grid"><label>상품 리스트 시트<select id="map-sheet">' +
    options(item.layouts.map((entry) => [entry.sheet, entry.sheet]), layout.sheet) + '</select></label>' +
    '<label>상품 입력 시작 행<input id="map-start" type="number" min="' + (layout.header + 1) +
    '" max="5000" value="' + (saved ? item.start : layout.start) + '"' + (fixed ? ' readonly' : '') + '></label></div>' +
    (fixed ? '<p class="reason">코웨이 요약 리스트와 상품별 상세 견적서를 함께 작성합니다.</p>' :
      '<p class="reason">시작 행부터 선택한 열에 상품을 입력합니다. 기존 내용이 있는 행은 확인해 주세요.</p>') +
    '<div class="scroll"><table><thead><tr><th>열</th><th>원본 머리글</th><th>연결 항목</th></tr></thead><tbody>' +
    layout.columns.map((col) => '<tr><td>' + esc(col.column) + '</td><td>' + esc(col.header) +
      '</td><td><select aria-label="' + esc(col.column) + '열 연결 항목" data-column="' + esc(col.column) + '"' +
      (fixed ? ' disabled' : '') + '>' + options(selector, saved?.[col.column] ?? col.field) + '</select></td></tr>').join('') +
    '</tbody></table></div><div class="actions"><button id="close-map" type="button" class="secondary">닫기</button>' +
    '<button id="save-map" type="button">양식 연결 저장</button></div>';
  $('map-sheet').onchange = (event) => mapping(event.target.value);
  $('close-map').onclick = () => { $('mapping').hidden = true; };
  $('save-map').onclick = (event) => run(event.currentTarget, async () => {
    const map = Object.fromEntries([...$('mapping').querySelectorAll('[data-column]')]
      .filter((select) => select.value).map((select) => [select.dataset.column, select.value]));
    keepTemplate(await api('mapping', {id: item.id, sheet: layout.sheet, start: Number($('map-start').value), mapping: map}));
    $('mapping').hidden = true;
  });
}

function input(name, label, value, type = 'text', attrs = '') {
  return '<label>' + esc(label) + '<input name="' + esc(name) + '" type="' + type + '" value="' +
    esc(value) + '" ' + attrs + '></label>';
}

function select(name, label, values, current) {
  return '<label>' + esc(label) + '<select name="' + esc(name) + '">' + options(values, current) + '</select></label>';
}

function priceInputs(tier, index) {
  const field = (key, label, required) => '<td><input aria-label="' + (index + 1) + '구간 ' + label +
    '" name="' + key + '-' + index + '" type="number" min="0" max="10000000000" step="1" value="' + esc(tier[key]) +
    '"' + (required ? ' required' : '') + '></td>';
  return '<tr><td>' + (index + 1) + '</td>' + field('low', '최소 공급가', true) +
    field('high', '최대 공급가', true) + field('floor', '온라인 가격 하한', false) + '</tr>';
}

function confirmedTerms(form) {
  const data = new FormData(form);
  const encoded = Object.fromEntries([...data].filter(([key]) => !/^(low|high|floor)-/.test(key) && key !== 'request-tier-basis'));
  encoded.tier = quoteMargin.read('request-tier');
  encoded.marginBasis = quoteMargin.basis('request-tier');
  for (const key of ['maxItems', 'exception']) encoded[key] = Number(data.get(key));
  encoded.tiers = [...form.querySelectorAll('.ranges tbody tr')].map((_, index) => {
    const val = (key) => data.get(key + '-' + index) === '' ? null : Number(data.get(key + '-' + index));
    return {low: val('low'), high: val('high'), floor: val('floor')};
  });
  return encoded;
}

function confirmRequest() {
  stage('confirmation');
  const data = state.terms;
  const form = $('terms');
  const plain = {agency: '요청 업체', client: '고객사', event: '행사명', deadline: '회신 기한',
    replyTo: '회신 이메일', quantity: '예상 수량', due: '납기', preferences: '선호 상품', notes: '특이 사항'};
  form.innerHTML = '<div class="fields confirmation-grid">' + Object.entries(plain)
    .map(([name, label]) => input(name, label, data[name], 'text', 'maxlength="500"')).join('') +
    select('delivery', '배송 방식', [['', '확인 필요'], ['개별', '개별배송 포함'], ['카톤', '카톤배송 포함'], ['제외', '배송비 제외']], data.delivery) +
    select('vat', '부가세', [['', '확인 필요'], ['포함', 'VAT 포함'], ['별도', 'VAT 별도']], data.vat) +
    quoteMargin.control('request-tier', '마진율', data.tier, data.marginBasis) +
    input('maxItems', '최대 제안 품목 수', data.maxItems, 'number', 'required min="1" max="60"') +
    input('exception', '상한 초과 허용 (%)', data.exception, 'number', 'required min="0" max="30"') +
    '<label>매입처 검색 <input name="supplier" value="' + esc(data.supplier) + '" maxlength="100" placeholder="전체 업체" list="suppliers"></label>' +
    '<datalist id="suppliers">' + state.suppliers.map((supplier) => '<option value="' + esc(supplier) + '"></option>').join('') +
    '</datalist></div><div class="conditions"><h3>제안 가격 구간</h3><div class="scroll"><table class="ranges">' +
    '<thead><tr><th>구간</th><th>최소 공급가 (원)</th><th>최대 공급가 (원)</th><th>온라인 가격 하한 (원)</th></tr></thead><tbody>' +
    data.tiers.map(priceInputs).join('') + '</tbody></table></div><div class="bar"><div>' +
    '<button id="add-band" class="secondary" type="button"' + (data.tiers.length >= 12 ? ' disabled' : '') + '>구간 추가</button> ' +
    '<button id="remove-band" class="secondary" type="button"' + (data.tiers.length <= 1 ? ' disabled' : '') + '>마지막 구간 삭제</button></div></div></div>' +
    '<details><summary>요청 메일 원문</summary><p style="white-space:pre-wrap">' + esc(state.parsedMail) + '</p></details>' +
    '<div class="actions"><button id="back-intake" class="secondary" type="button">메일·양식으로</button>' +
    '<button type="submit">확인 후 상품 추천</button></div>';
  quoteMargin.bind('request-tier', form.elements.delivery);
  $('back-intake').onclick = () => { state.terms = confirmedTerms(form); stage('intake'); };
  $('add-band').onclick = () => {
    state.terms = confirmedTerms(form);
    state.terms.tiers.push({low: null, high: null, floor: null});
    confirmRequest();
  };
  $('remove-band').onclick = () => {
    state.terms = confirmedTerms(form);
    state.terms.tiers.pop();
    confirmRequest();
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    run(event.submitter, async () => {
      const request = confirmedTerms(form);
      const result = await api('recommend', request);
      state.terms = request;
      state.groups = result.groups;
      state.suppliers = result.suppliers;
      state.selected.clear();
      state.band = 0;
      state.shown = 15;
      showCandidates();
    });
  };
}

function productLabel(row) {
  return '<div class="product">' + (row.photo ? '<img loading="lazy" src="' + esc(row.photo) + '" alt="">' : '') +
    '<div><strong>' + esc(row.name) + '</strong><small>' + esc([row.model, row.supplier].filter(Boolean).join(' · ')) + '</small></div></div>';
}

function selectedCount() {
  return quoteMargin.label(state.terms.tier, state.terms.marginBasis) + ' · ' + state.selected.size + ' / ' + state.terms.maxItems + '개 선택';
}

function showCandidates() {
  stage('recommendations');
  const group = state.groups[state.band];
  $('results').innerHTML = '<div class="bar">' + select('displayBand', '가격 구간', state.groups.map((g, i) => {
    const band = state.terms.tiers[i];
    return [i, (i + 1) + '구간 · ' + money(band.low) + ' ~ ' + money(band.high) + ' · ' + g.total + '개'];
  }), state.band) + '<span id="count">' + esc(selectedCount()) + '</span></div>' +
    (group.items.length ? '<div class="scroll"><table><thead><tr><th>선택</th><th>상품</th><th>공급가</th><th>확인 사항</th></tr></thead><tbody>' +
      group.items.slice(0, state.shown).map((row) => '<tr><td><input type="checkbox" data-product="' + esc(row.code) +
        '" aria-label="' + esc(row.name + ' 선택') + '"' + (state.selected.has(row.code) ? ' checked' : '') + '></td><td>' + productLabel(row) +
        '</td><td class="price"><strong>' + money(row.price) + '</strong>' + (row.exceptional ? '<div class="warning">상한 초과 예외</div>' : '') +
        '</td><td><span class="warning">' + esc(row.alerts.join(' · ')) + '</span>' +
        (row.restriction ? '<details><summary>판매 제한</summary>' + esc(row.restriction) + '</details>' : '') +
        '</td></tr>').join('') + '</tbody></table></div>' : '<p>이 구간에서 조건에 맞는 상품을 찾지 못했습니다.</p>') +
    (group.items.length > state.shown ? '<div class="bar"><button id="show-more" class="secondary" type="button">후보 더 보기</button></div>' : '') +
    '<div class="actions"><button id="change-terms" class="secondary" type="button">요청 조건 수정</button>' +
    (embedded ? '<button id="add-to-proposal" type="button" class="secondary"' + (state.selected.size ? '' : ' disabled') +
      '>기본 제안서에 담기</button>' : '') +
    '<button id="check-selected" type="button"' + (state.selected.size ? '' : ' disabled') + '>제출 양식으로 검토</button></div>' +
    (embedded ? '<p class="muted">기본 제안서에 담으면 상품 검색 화면의 마진율과 배송 조건으로 제안가를 다시 계산합니다.</p>' : '');
  if (embedded) $('add-to-proposal').onclick = () => {
    window.parent.postMessage({type:'catalog-switch', codes:[...state.selected.keys()]}, location.origin);
  };
  $('results').querySelector('[name=displayBand]').onchange = (event) => {
    state.band = Number(event.target.value);
    state.shown = 15;
    showCandidates();
  };
  $('results').querySelectorAll('[data-product]').forEach((box) => {
    box.onchange = () => {
      if (box.checked) {
        if (state.selected.size >= state.terms.maxItems) {
          box.checked = false;
          notice('요청 품목 수까지 선택했습니다.');
          return;
        }
        const row = group.items.find((product) => product.code === box.dataset.product);
        state.selected.set(row.code, {...row, check: {}});
      } else {
        state.selected.delete(box.dataset.product);
      }
      notice();
      $('count').textContent = selectedCount();
      $('check-selected').disabled = !state.selected.size;
      if (embedded) $('add-to-proposal').disabled = !state.selected.size;
    };
  });
  if ($('show-more')) $('show-more').onclick = () => { state.shown += 15; showCandidates(); };
  $('change-terms').onclick = confirmRequest;
  $('check-selected').onclick = reviewSelection;
}

function reviewSelection() {
  stage('review');
  $('selected').innerHTML = '<div class="review-list">' +
    [...state.selected.values()].map((row) => {
      const query = row.name + (row.model ? ' ' + row.model : '');
      const url = 'https://search.shopping.naver.com/ns/search?query=' + encodeURIComponent(query);
      return '<article class="review-item" data-code="' + esc(row.code) + '"><div class="bar">' + productLabel(row) +
        '<strong class="price">' + money(row.price) + '</strong><a class="link-button" target="_blank" rel="noopener noreferrer" href="' +
        esc(url) + '">네이버 최저가 확인</a></div><p class="muted">' +
        esc(row.floor ? '온라인 가격 기준 ' + money(row.floor) + ' 이상 · 동일 모델과 구성을 확인하세요.' : '동일 모델과 구성을 확인하세요.') +
        '</p><div class="fields confirmation-grid">' + input('online', '확인한 온라인가 (배송비 포함)', row.check.online, 'number', 'min="1"') +
        input('url', '가격 링크', row.check.url, 'url', 'maxlength="2048"') +
        input('stock', '확인한 가용 수량', row.check.stock, 'number', 'min="1"') +
        '</div><p class="reason warning" aria-live="polite"></p></article>';
    }).join('') + '</div><div class="actions"><button id="back-candidates" class="secondary" type="button">상품 선택 수정</button>' +
    '<button type="button" data-open-catalog="selected" class="ec-trigger">전자카탈로그 만들기</button>' +
    '<button id="download" type="button">양식에 맞춰 엑셀 다운로드</button></div>';
  $('selected').querySelectorAll('[data-code]').forEach((card) => {
    const row = state.selected.get(card.dataset.code);
    const update = () => {
      const status = card.querySelector('.reason');
      const online = Number(row.check.online);
      status.textContent = !online || !row.check.url ? '온라인 가격 확인 필요' : row.floor ?
        online >= row.floor ? '온라인 가격 기준 충족' : '온라인 가격 기준 미달' : '확인가 입력됨';
    };
    card.oninput = (event) => {
      row.check[event.target.name] = event.target.value;
      update();
    };
    update();
  });
  $('back-candidates').onclick = showCandidates;
  $('download').onclick = (event) => run(event.currentTarget, async () => {
    const selected = [...state.selected.values()].map((row) => ({
      code: row.code, price: row.price, online: row.check.online ? Number(row.check.online) : null,
      url: row.check.url || '', stock: row.check.stock ? Number(row.check.stock) : null,
    }));
    const res = await api('export', {terms: state.terms, template: state.template, selected}, false, true);
    const attachment = res.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''(.+)$/i);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await res.blob());
    link.download = attachment ? decodeURIComponent(attachment[1]) : '상품 제안서.xlsx';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });
}

$('template').onchange = (event) => {
  state.template = event.target.value;
  $('mapping').hidden = true;
  listTemplates();
  notice();
};
$('edit-map').onclick = () => mapping();
$('upload').onchange = async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  await run(event.target, async () => {
    if (!/\.xlsx$/i.test(file.name) || file.size > 16 * 1024 * 1024) throw new Error('16MB 이하의 .xlsx 양식을 선택해 주세요.');
    keepTemplate(await api('templates', file, true));
    mapping();
  });
  event.target.value = '';
};
$('parse').onclick = (event) => run(event.currentTarget, async () => {
  if (!$('mail').value.trim()) throw new Error('업체 요청 메일을 입력해 주세요.');
  if (!template()) throw new Error('제출 양식을 업로드하거나 선택해 주세요.');
  if (!template().mapping) {
    mapping();
    throw new Error('상품 리스트에 사용할 시트와 열 연결을 저장해 주세요.');
  }
  if (state.parsedMail !== $('mail').value || !state.terms) {
    state.terms = await api('parse', {mail: $('mail').value});
    state.parsedMail = $('mail').value;
    if (!state.terms.tiers.length) state.terms.tiers = [{low: null, high: null, floor: null}];
  }
  confirmRequest();
});

stage('intake');
api('templates').then((result) => { state.templates = result.templates; listTemplates(); }).catch((error) => notice(error.message));
