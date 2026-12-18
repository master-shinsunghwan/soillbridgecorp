// Shared by search, supplier downloads and the request confirmation form.
const quoteMargin = (() => {
  const presets = [10, 15, 20];
  const labels = {10:'S', 15:'A', 20:'B'};
  const hint = '0~100%, 소수점 둘째 자리까지 입력해 주세요.';

  function label(rate) {
    return labels[rate] ? labels[rate] + '(' + rate + '%)' : '직접 ' + rate + '%';
  }

  function control(id, title, rate) {
    const manual = !presets.includes(rate);
    const value = manual && Number.isFinite(rate) ? rate : '';
    const choices = presets.map(p => '<option value="' + p + '"' +
      (p === rate ? ' selected' : '') + '>' + label(p) + '</option>').join('');
    return '<div class="margin-control"><label for="' + id + '">' + title + '</label>' +
      '<div class="margin-fields"><select id="' + id + '" name="tier">' + choices +
      '<option value="custom"' + (manual ? ' selected' : '') + '>직접 입력</option></select>' +
      '<span class="margin-entry"' + (manual ? '' : ' hidden') + '>' +
      '<input type="number" id="' + id + '-custom" aria-label="직접 마진율 (%)" inputmode="decimal" ' +
      'placeholder="예: 17.5" min="0" max="100" step="0.01" title="원가 기준 마진율 ' + hint + '" ' +
      'value="' + value + '" required' + (manual ? '' : ' disabled') + '><span>%</span></span></div></div>';
  }

  function read(id) {
    const select = document.getElementById(id);
    if (select.value !== 'custom') return Number(select.value);
    const field = document.getElementById(id + '-custom');
    return field.validity.valid ? field.valueAsNumber : null;
  }

  function bind(id) {
    const select = document.getElementById(id);
    const field = document.getElementById(id + '-custom');
    function validate() {
      field.setCustomValidity('');
      if (!field.disabled && !field.validity.valid) {
        field.setCustomValidity(hint);
      }
    }
    function toggle() {
      const manual = select.value === 'custom';
      field.disabled = !manual;
      field.parentElement.hidden = !manual;
      validate();
      if (manual) field.focus();
    }
    select.onchange = toggle;
    field.oninput = validate;
    return function reset() {
      select.value = '15';
      field.value = '';
      toggle();
    };
  }

  return {presets, hint, label, control, read, bind};
})();
