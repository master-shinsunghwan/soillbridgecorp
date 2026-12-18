// Shared by search, supplier downloads and the request confirmation form.
const quoteMargin = (() => {
  const presets = [10, 15, 20];
  const labels = {10:'S', 15:'A', 20:'B'};
  const modes = {cost:'원가 기준', sale:'판매가 기준'};
  const hint = basis => (basis === 'sale' ? '판매가 기준은 0~99.99%' : '원가 기준은 0~100%') +
    '까지 소수점 두 자리로 입력할 수 있습니다.';

  function label(rate, basis) {
    if (basis) return modes[basis] + ' ' + rate + '%';
    return labels[rate] ? labels[rate] + '(' + rate + '%)' : '직접 ' + rate + '%';
  }

  function control(id, title, rate, basis) {
    const manual = !!basis || !presets.includes(rate);
    const value = manual && Number.isFinite(rate) ? rate : '';
    const choices = presets.map(p => '<option value="' + p + '"' +
      (!manual && p === rate ? ' selected' : '') + '>' + label(p) + '</option>').join('');
    const radios = Object.entries(modes).map(([key, text]) =>
      '<label><input type="radio" name="' + id + '-basis" value="' + key + '"' +
      (key === (basis || 'cost') ? ' checked' : '') + '>' + text + '</label>').join('');
    return '<div class="margin-control"><label for="' + id + '">' + title + '</label>' +
      '<div class="margin-fields"><select id="' + id + '" name="tier">' + choices +
      '<option value="custom"' + (manual ? ' selected' : '') + '>직접 입력</option></select>' +
      '<span class="margin-entry"' + (manual ? '' : ' hidden') + '>' +
      '<input type="number" id="' + id + '-custom" aria-label="직접 마진율 (%)" inputmode="decimal" ' +
      'placeholder="예: 17.5" min="0" step="0.01" aria-describedby="' + id + '-formula" ' +
      'value="' + value + '" required' + (manual ? '' : ' disabled') + '><span>%</span></span></div>' +
      '<div class="margin-method" id="' + id + '-method"' + (manual ? '' : ' hidden') + '>' +
      '<div role="radiogroup" aria-label="마진율 계산 기준">' + radios + '</div>' +
      '<small id="' + id + '-formula"></small></div></div>';
  }

  function basis(id) {
    if (document.getElementById(id).value !== 'custom') return undefined;
    return document.getElementById(id + '-method').querySelector('input:checked').value;
  }

  function read(id) {
    const select = document.getElementById(id);
    if (select.value !== 'custom') return Number(select.value);
    const field = document.getElementById(id + '-custom');
    return field.validity.valid ? field.valueAsNumber : null;
  }

  function bind(id, delivery) {
    const select = document.getElementById(id);
    const field = document.getElementById(id + '-custom');
    const method = document.getElementById(id + '-method');
    const formula = document.getElementById(id + '-formula');
    function validate() {
      field.setCustomValidity('');
      if (!field.disabled && !field.validity.valid) {
        field.setCustomValidity(hint(basis(id)));
      }
    }
    function updateBasis() {
      const mode = basis(id);
      field.max = mode === 'sale' ? '99.99' : '100';
      field.title = hint(mode);
      const shipping = typeof delivery === 'string' ? delivery : delivery.value;
      const freight = shipping === '카톤' ? ' + (카톤 운임 ÷ 입수량)' : shipping === '개별' ? ' + 개별배송비' : '';
      formula.textContent = (mode === 'sale' ? '원가 ÷ (1 − 마진율)' : '원가 × (1 + 마진율)') + freight;
      validate();
    }
    function toggle(event) {
      const manual = select.value === 'custom';
      field.disabled = !manual;
      field.parentElement.hidden = !manual;
      method.hidden = !manual;
      method.querySelectorAll('input').forEach(radio => radio.disabled = !manual);
      updateBasis();
      if (manual && event) field.focus();
    }
    select.onchange = toggle;
    method.onchange = updateBasis;
    if (typeof delivery !== 'string') delivery.addEventListener('change', updateBasis);
    field.oninput = validate;
    toggle();
    return function reset() {
      select.value = '15';
      method.querySelector('[value=cost]').checked = true;
      field.value = '';
      toggle();
    };
  }

  return {presets, hint, label, control, read, basis, bind};
})();
