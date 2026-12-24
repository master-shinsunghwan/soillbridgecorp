// Keep the original conversation local. Only extracted fields go to the server.
export function parseKakaoOrder(text) {
  if (text.length > 20000) throw new Error("발주 내용을 20,000자 이내로 나눠 주세요.");
  const rows = [];
  const prefix = /^(?:\[[^\]\n]+\]\s*)?\[(?:오전|오후)?\s*\d{1,2}:\d{2}\]\s*/;
  const date = /^-*\s*\d{4}(?:년\s*|[./-])\d{1,2}(?:월\s*|[./-])\d{1,2}일?(?:\s*[월화수목금토일]요일)?\s*-*$/;
  const pack = /\(\s*(\d+)\s*(?:개\s*)?입\s*\)|(?:^|\s)(\d+)\s*(?:개\s*)?입(?=\s|$|[x×*])|입수량\s*[:：]?\s*(\d+)/gi;
  const amount = /(\d{1,3},\d{3}|\d+)\s*(박스|박|box(?:es)?|bx|개|ea|세트|set|pcs?)\s*$/i;
  const number = s => /^[1-9]\d{0,5}$/.test(s) ? s : "";
  let table = false;
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim().replace(prefix, "")
      .replace(/^\d{4}년 \d{1,2}월 \d{1,2}일 (?:오전|오후) \d{1,2}:\d{2},\s*[^:]+:\s*/, "").trim();
    if (!line || date.test(line)) continue;
    if (/^(?:상품명|품목명)\s+입수량\s+박스(?:수|수량)?$/.test(line)) {
      table = true;
      continue;
    }
    for (const segment of line.split(/(?<=(?:박스|box|개|ea|세트))\s*[,;]\s*(?=\S)/i)) {
      let name = segment.replace(/^(?:[-•●▪▶*]|\d+[.)])\s+/, "").trim();
      const row = {line: index + 1, name: "", incoming: "", count: "", unit: ""};
      rows.push(row);
      if (rows.length > 50) throw new Error("한 번에 50행까지 대조할 수 있습니다. 발주 내용을 나눠 주세요.");
      if (name.length > 400) continue;
      if (/^(?:합계|총계|총합계|총\s*\d|연락처|주소|수령[인자]|배송지|납품|전화|담당자|주문자|배송메모)/.test(name)
          || /(?:취소|제외|변경|반품|보류|아니고|말고|\d{2,3}[- ]\d{3,4}[- ]\d{4})/.test(name)) continue;
      name = name.replace(/[.!~]+$/, "").replace(/(?:발주|주문|출고|배송)?\s*(?:부탁드립니다|부탁해요|주세요|입니다|요)$/, "").trim();
      const columns = table && name.match(/^(.+?)\s+(\d+)\s+(\d+)$/);
      if (columns) {
        if (number(columns[2])) Object.assign(row, {name: columns[1], incoming: columns[2], count: number(columns[3]), unit: "box"});
        continue;
      }
      const qty = name.match(amount) || name.match(/\s+(\d+)$/);
      if (!qty) continue;
      name = name.slice(0, qty.index).trim();
      if (/[.,+\d-]$/.test(qty.input.slice(0, qty.index)) || /[.+]$/.test(name)) continue;
      const packs = [];
      name = name.replace(pack, (_, a, b, c) => { packs.push(a || b || c); return " "; })
        .replace(/\s*[:：×*]\s*$|\s+[xX-]\s*$/, "").replace(/\s+/g, " ").trim();
      if (!name || name.startsWith("=") || /^\d+$/.test(name) || packs.length > 1
          || /\d\s*(박스|box|개|ea|세트)\s*(?:[,+/;]|\s|$)/i.test(name)) continue;
      row.name = name;
      row.incoming = number(packs[0]);
      row.count = packs.length && !row.incoming ? "" : number(qty[1].replace(",", ""));
      row.unit = !qty[2] ? "" : /^(?:박|box|bx)/i.test(qty[2]) ? "box" : "ea";
    }
  }
  if (!rows.length) throw new Error("카카오톡 발주 내용을 입력해 주세요.");
  return rows;
}

export function vendorOrders({
  modal, fileInput, submitButton, notice, runUploadWithProgress, hideImportProgress,
  downloadWorkbookResponse, loadOrderDownloads, todayString, saveDelay,
}) {
  const review = modal.querySelector("#vendorOrderReview");
  const body = review.querySelector("tbody");
  const pending = review.querySelector("#voPending");
  const remember = review.querySelector("#voRemember");
  const fields = [...review.querySelectorAll("[data-vo]")];
  const photo = modal.querySelector("#voPhoto");
  const original = photo.querySelector("#voOriginal");
  const photoBody = photo.querySelector("tbody");
  const vendor = photo.querySelector("#voVendor");
  const confirmed = photo.querySelector("#voConfirmed");
  const back = review.querySelector("#voBack");
  const source = modal.querySelector("#voSource");
  const fileMode = source.querySelector("#voFileMode");
  const textMode = source.querySelector("#voTextMode");
  const textInput = source.querySelector("#voTextInput");
  const branch = source.querySelector("#voBranchInput");
  const branchOptions = source.querySelector("#voSavedBranches");
  const branchSuggestions = source.querySelector("#voBranchSuggestions");
  const addBranch = source.querySelector("#voAddBranch");
  const branchEditor = source.querySelector("#voBranchEditor");
  const newBranch = source.querySelector("#voNewBranch");
  const saveBranch = source.querySelector("#voSaveBranch");
  const branchStatus = source.querySelector("#voBranchStatus");
  const message = source.querySelector("#voText");
  const textOriginal = photo.querySelector("#voTextOriginal");
  const editText = photo.querySelector("#voEditText");
  const fileLabel = modal.querySelector("#fileLabel");
  const drop = fileInput.closest("label");
  const unitTitle = photo.querySelector("#voUnitTitle");
  const countTitle = photo.querySelector("th:nth-child(4)");
  const photoData = new WeakMap();
  let draftOrder, previousDetails, textVendor, pasted = false;
  const dirty = new Map();
  let version, revision = 0, controls = [], timer, saving;
  const fmt = n => n.toLocaleString("ko-KR");
  const activeVendor = () => pasted ? textVendor : vendor.value;
  const savedRule = data => Object.hasOwn(data.defaults || {}, activeVendor()) ? data.defaults[activeVendor()] : null;
  let branchRevision = 0;

  function branchNotice(text, error = false) {
    branchStatus.textContent = text;
    branchStatus.dataset.error = String(error);
  }

  function editBranch(open) {
    branchEditor.hidden = branchEditor.disabled = !open;
    addBranch.setAttribute("aria-expanded", String(open));
    branch.disabled = addBranch.disabled = open;
    newBranch.value = "";
    branchNotice("");
    if (open) newBranch.focus();
  }

  async function updateBranches(register = false) {
    const name = newBranch.value.trim();
    if (register && !name) {
      branchNotice("업체명을 입력해 주세요.", true);
      newBranch.focus();
      return;
    }
    const token = ++branchRevision;
    if (register) {
      branchEditor.disabled = true;
      branchNotice("업체 저장 중");
    }
    try {
      const data = await request(register ? "add_branch" : "branches", {name});
      if (token !== branchRevision) return;
      const selected = data.branch || branch.value;
      branchOptions.replaceChildren(...data.branches.map(s => new Option(s, s)));
      branchOptions.hidden = !data.branches.length;
      branch.value = selected;
      if (data.suggestions) branchSuggestions.replaceChildren(...data.suggestions.map(s => new Option(s, s)));
      if (register) {
        editBranch(false);
        branchNotice(data.created ? "업체를 추가하고 선택했습니다." : "이미 등록된 업체를 선택했습니다.");
        branch.focus();
      }
    } catch (error) {
      if (token !== branchRevision) return;
      branchNotice(error.message, true);
      if (register) {
        branchEditor.disabled = false;
        newBranch.focus();
      }
    }
  }

  branch.addEventListener("change", () => branchNotice(""));
  addBranch.addEventListener("click", () => editBranch(true));
  source.querySelector("#voCancelBranch").addEventListener("click", () => {
    editBranch(false);
    branch.focus();
  });
  saveBranch.addEventListener("click", () => updateBranches(true));
  newBranch.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    saveBranch.click();
  });

  function selectInput(isText) {
    if (isText && !pasted) updateBranches();
    if (!isText) {
      branchRevision++;
      editBranch(false);
    }
    pasted = isText;
    fileMode.setAttribute("aria-pressed", String(!isText));
    textMode.setAttribute("aria-pressed", String(isText));
    textInput.disabled = textInput.hidden = !isText;
    fileLabel.style.display = isText ? "none" : "block";
    drop.style.display = isText ? "none" : "grid";
    submitButton.textContent = isText ? "발주 내용 분석" : "발주서 확인";
    notice.textContent = "";
  }

  fileMode.addEventListener("click", () => selectInput(false));
  textMode.addEventListener("click", () => {
    selectInput(true);
    message.focus();
  });

  function pasteText(event) {
    if (pasted) return true; // Keep native paste in the message and editable cells.
    if (source.hidden || event.clipboardData?.files.length || event.target.closest?.("input,textarea,[contenteditable]")) return false;
    const value = event.clipboardData?.getData("text/plain");
    if (!value?.trim() || message.value) return false;
    event.preventDefault();
    selectInput(true);
    message.value = value;
    branch.focus();
    return true;
  }

  function reset(active = false) {
    revision++;
    branchRevision++;
    editBranch(false);
    branchOptions.replaceChildren();
    branchOptions.hidden = true;
    branchSuggestions.replaceChildren();
    clearTimeout(timer);
    dirty.clear();
    saving = null;
    version = null;
    controls = [];
    pending.checked = false;
    review.disabled = review.hidden = true;
    body.replaceChildren();
    draftOrder = previousDetails = textVendor = null;
    source.hidden = !active;
    message.value = branch.value = textOriginal.textContent = "";
    textInput.disabled = textInput.hidden = true;
    pasted = false;
    if (active) selectInput(false);
    if (original.hasAttribute("src")) URL.revokeObjectURL(original.src);
    original.removeAttribute("src");
    photo.disabled = photo.hidden = true;
    photoBody.replaceChildren();
    back.hidden = true;
    modal.classList.remove("vo-expanded");
  }

  editText.addEventListener("click", () => {
    draftOrder = null;
    photo.hidden = photo.disabled = true;
    photoBody.replaceChildren();
    source.hidden = false;
    modal.classList.remove("vo-expanded");
    selectInput(true);
    message.focus();
  });

  function unitOf(row) {
    return pasted ? row.querySelector("select").value : "box";
  }

  function counts(boxes, pieces) {
    return [boxes && fmt(boxes) + "박스", pieces && fmt(pieces) + "개"].filter(Boolean).join(" + ") || "0박스";
  }

  function pendingPhoto() {
    confirmed.checked = false;
    const rows = [...photoBody.rows];
    let boxes = 0, pieces = 0, warnings = 0;
    rows.forEach((r, i) => {
      const data = photoData.get(r);
      r.cells[0].textContent = data.line || i + 1;
      const count = Number(r.cells[3].firstChild.value) || 0;
      if (unitOf(r) === "ea") pieces += count;
      if (unitOf(r) === "box") boxes += count;
      const rule = savedRule(data);
      const pack = r.cells[2].firstChild.value;
      const mismatch = Boolean(rule && pack && Number(pack) !== rule.pack);
      const incomplete = pasted && Boolean(r.querySelector(":invalid"));
      if (mismatch || incomplete) warnings++;
      r.classList.toggle("vo-warning", mismatch || incomplete);
      const note = r.querySelector("small");
      note.textContent = incomplete ? "원문 " + (data.line || i + 1) + "행 확인 요망" : !rule ? ""
        : (mismatch ? "확인 요망 · " : "") + "저장 " + fmt(rule.pack) + "개입"
        + (data.incoming ? " · 원본 " + data.incoming + "개입" : " · 원본 미표기")
        + (rule.name !== data.name ? " · 인식명: " + data.name : "");
    });
    photo.querySelector("#voPhotoCount").textContent = rows.length + "행 · " + counts(boxes, pieces)
      + (warnings ? " · 확인 요망 " + warnings + "건" : "");
    photo.querySelector("#voAdd").disabled = rows.length >= 50;
  }

  function applyPhotoDefaults(row) {
    const data = photoData.get(row);
    const rule = savedRule(data);
    const name = row.cells[1].firstChild;
    const pack = row.cells[2].firstChild;
    if (!name.dataset.edited) name.value = rule?.name || data.name || "";
    // Keep the new order's actual count visible even when a rule exists.
    if (!pack.dataset.edited) pack.value = data.incoming || rule?.pack || "";
  }

  function addPhotoRow(data = {}) {
    const row = photoBody.insertRow();
    photoData.set(row, data);
    row.insertCell();
    for (const [key, label] of [["name", "상품명"], ["incoming", "입수량"], ["boxes", "박스"]]) {
      const input = document.createElement("input");
      input.dataset.key = key;
      input.setAttribute("aria-label", label);
      input.required = !pasted || key !== "incoming";
      if (key === "name") input.maxLength = 300;
      else Object.assign(input, {type: "number", min: 1, max: 999999, step: 1});
      input.value = (pasted && key === "boxes" ? data.count : data[key]) || "";
      if (pasted && key === "name" && !data.name) input.placeholder = "상품명 확인 또는 행 삭제";
      if (pasted && key === "boxes") input.setAttribute("aria-label", "발주 수량");
      if (pasted && key === "incoming") input.placeholder = "자동";
      row.insertCell().append(input);
    }
    if (pasted) {
      const unit = document.createElement("select");
      unit.required = true;
      unit.setAttribute("aria-label", "발주 단위");
      unit.add(new Option("선택", ""));
      unit.add(new Option("박스", "box"));
      unit.add(new Option("개", "ea"));
      unit.value = data.unit || "";
      row.insertCell().append(unit);
    }
    row.cells[1].append(document.createElement("small"));
    applyPhotoDefaults(row);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "삭제";
    remove.addEventListener("click", () => {
      row.remove();
      pendingPhoto();
    });
    row.insertCell().append(remove);
    return row;
  }

  photo.addEventListener("input", event => {
    if (event.target === confirmed) return;
    if (event.target.dataset.key) event.target.dataset.edited = "1";
    if (event.target === vendor) [...photoBody.rows].forEach(applyPhotoDefaults);
    pendingPhoto();
  });
  photo.querySelector("#voAdd").addEventListener("click", () => {
    addPhotoRow().querySelector("input").focus();
    pendingPhoto();
  });

  function showPhoto() {
    source.hidden = true;
    textInput.disabled = true;
    original.hidden = pasted;
    textOriginal.hidden = editText.hidden = unitTitle.hidden = !pasted;
    photo.classList.toggle("vo-text", pasted);
    vendor.hidden = vendor.disabled = pasted;
    photo.querySelector("strong").textContent = pasted ? branch.selectedOptions[0].text + " · 원본 대조" : "원본 대조";
    countTitle.textContent = pasted ? "수량" : "박스";
    photo.querySelector("#voCheckLabel").textContent = pasted ? "원문과 상품명, 수량, 단위를 대조했습니다." : "원본의 상품명, 입수량, 박스 수를 확인했습니다.";
    back.textContent = pasted ? "원문 다시 확인" : "사진 다시 확인";
    photo.hidden = photo.disabled = false;
    modal.classList.add("vo-expanded");
    submitButton.textContent = "입수량 대조";
    pendingPhoto();
  }

  function updatePhotoRules(items) {
    if (!draftOrder) return;
    for (const item of items) {
      for (const index of item.rows) {
        // Reviewed rows use the same numbering as Excel, including its header.
        const data = photoData.get(photoBody.rows[index - 2]);
        if (!data?.name) continue;
        data.defaults = {...data.defaults, [activeVendor()]: {name: item.source, pack: item.saved}};
      }
    }
  }

  back.addEventListener("click", async () => {
    if (submitButton.disabled) return;
    const token = revision;
    try {
      await flush();
      if (token !== revision) return;
      previousDetails = {branch: pasted ? branch.value : vendor.value, remember: remember.checked, values: details()};
      review.hidden = review.disabled = true;
      pending.checked = false;
      version = draftOrder = null;
      controls = [];
      body.replaceChildren();
      showPhoto();
    } catch (error) {
      notice.textContent = error.message;
    }
  });

  function details() {
    return Object.fromEntries(fields.map(f => [f.dataset.vo, f.value.trim()]));
  }

  async function request(stage, extra = {}) {
    const form = new FormData();
    form.append("stage", stage);
    if (stage === "add_branch") form.append("name", extra.name);
    else if (stage !== "branches") {
      if (!pasted) form.append("file", fileInput.files[0]);
      if (draftOrder) form.append(pasted ? "text_order" : "image_order", JSON.stringify(draftOrder));
      if (version) form.append("version", version);
      for (const [k, v] of Object.entries(extra)) form.append(k, JSON.stringify(v));
    }
    const response = await fetch("/api/vendor-order", {method: "POST", body: form});
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || error.message || "업체 발주서를 처리하지 못했습니다.");
    }
    return stage === "export" ? response : response.json();
  }

  function references(c) {
    const match = c.item.options.find(p => p.code === c.product.value);
    return [["원본", c.item.incoming], ["상품", match?.catalog],
            ["CJ", match?.cj], ["CJ 품명", c.item.direct], ["저장", c.item.saved],
            ...(c.item.prior_packs || []).map(pack => ["이전 품명", pack])]
      .filter(([, n]) => n);
  }

  function choice(c) {
    return {code: c.product.value, pack: Number(c.pack.value), decision: c.decision.value,
            use_source: !c.product.value && c.product.selectedIndex >= 0};
  }

  function check(c) {
    const {item, product, pack, decision} = c;
    const refs = references(c);
    const number = Number(pack.value);
    const optional = !item.boxes && item.pieces && !refs.length && !pack.value && !pack.validity.badInput;
    const valid = optional || (Number.isInteger(number) && number >= 1 && number <= 999999 && pack.validity.valid);
    const linked = product.selectedIndex >= 0 && product.value !== "?";
    const mismatch = item.changed || (item.code && product.value !== item.code)
        || new Set(refs.map(([, n]) => n).concat(valid && !optional ? [number] : [])).size > 1;
    const waiting = Boolean(!linked || !valid || (mismatch && !decision.value));
    return {valid, linked, refs, mismatch, waiting};
  }

  function compare(c, refs, mismatch) {
    const label = refs.map(([name, value]) => name + " " + fmt(value)).join(" · ") || "미등록";
    const buttons = mismatch && refs.length > 0;
    const key = String(Boolean(buttons)) + label;
    if (key === c.comparison.dataset.key) return;
    c.comparison.dataset.key = key;
    c.comparison.textContent = buttons ? "" : label;
    if (!buttons) return;
    for (const [name, value] of refs) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = name + " " + fmt(value);
      button.title = value + "개입 적용";
      button.addEventListener("click", () => {
        c.pack.value = value;
        c.decision.value = "";
        changed(c, false);
      });
      c.comparison.append(button);
    }
  }

  function refresh() {
    let boxes = 0, pieces = 0, quantity = 0, missing = 0;
    for (const c of controls) {
      const {item, row, decision} = c;
      const {valid, linked, refs, mismatch, waiting} = check(c);
      const count = Number(c.pack.value) * item.boxes + (item.pieces || 0);
      compare(c, refs, mismatch);
      c.units.textContent = waiting ? "-" : fmt(count);
      if (waiting) missing++;
      else quantity += count;
      boxes += item.boxes;
      pieces += item.pieces || 0;
      c.status.textContent = mismatch && (!decision.value || !valid) ? "확인 요망" : !linked ? "상품 확인"
        : !valid ? "입수량 입력" : dirty.has(item.key) ? (c.failed ? "저장 실패" : "저장 대기")
        : decision.value === "once" ? "이번만 적용" : item.saved ? "저장됨" : "확인 완료";
      row.classList.toggle("vo-warning", Boolean(waiting || c.failed));
      decision.hidden = !mismatch || !linked;
      decision.disabled = !valid;
      row.hidden = pending.checked && !waiting && !c.failed;
    }
    if (!missing && pending.checked && controls.every(c => !c.failed)) {
      pending.checked = false;
      controls.forEach(c => { c.row.hidden = false; });
    }
    review.querySelector("#voTotal").textContent = controls.length + "품목 · " + counts(boxes, pieces) + " · "
      + (missing ? "확인 필요 " + missing + "품목" : "총 " + fmt(quantity) + "개");
    submitButton.textContent = missing ? "확인 필요 " + missing + "품목" : "발주서 · 인수증 생성";
  }
  pending.addEventListener("change", refresh);

  async function saveChanges(token) {
    while (dirty.size) {
      const batch = new Map(dirty);
      const next = await request("pack", {choices: Object.fromEntries(batch)});
      if (token !== revision) return;
      version = next.version;
      updatePhotoRules(next.items.filter(item => batch.has(item.key)));
      controls.forEach((c, i) => {
        if (!batch.has(c.item.key)) return;
        const key = c.item.key;
        c.item = next.items[i];
        if (batch.get(key) === dirty.get(key)) dirty.delete(key);
        c.failed = false;
      });
      notice.textContent = "";
      refresh();
    }
  }

  function flush() {
    clearTimeout(timer);
    if (saving) return saving;
    if (!dirty.size) return Promise.resolve();
    const token = revision;
    saving = saveChanges(token).catch(error => {
      if (token !== revision) return;
      controls.forEach(c => { if (dirty.has(c.item.key)) c.failed = true; });
      refresh();
      throw error;
    }).finally(() => { if (token === revision) saving = null; });
    return saving;
  }

  function autosave() {
    flush().catch(error => { notice.textContent = error.message; });
  }

  function changed(c, immediate) {
    const state = check(c);
    dirty.delete(c.item.key);
    c.failed = false;
    if (!state.waiting && c.pack.value && c.decision.value !== "once") {
      dirty.set(c.item.key, choice(c));
      clearTimeout(timer);
      if (immediate) autosave();
      else timer = setTimeout(autosave, saveDelay);
    }
    refresh();
  }

  function addRow(item) {
    const row = body.insertRow();
    const cell = row.insertCell();
    const sub = document.createElement("small");
    cell.append(document.createTextNode(item.name), sub);
    sub.textContent = [item.rows.join(", ") + "행", item.barcode, item.spec,
                       item.changed ? "상품 정보 변경" : ""].filter(Boolean).join(" · ");
    const product = document.createElement("select");
    product.setAttribute("aria-label", item.row + "행 출력 상품명");
    if (item.options.length && !item.code && !item.saved) product.add(new Option("상품 연결 선택", "?"));
    product.add(new Option("원본 상품명 사용", ""));
    for (const p of item.options) {
      const refs = [p.catalog && "상품 " + p.catalog, p.cj && "CJ " + p.cj].filter(Boolean);
      product.add(new Option(p.name + (refs.length ? " · " + refs.join(" / ") : ""), p.code));
    }
    if (item.code) product.value = item.code;
    row.insertCell().append(product);
    row.insertCell().textContent = pasted ? counts(item.boxes, item.pieces) : fmt(item.boxes);
    const comparison = row.insertCell();
    const pack = document.createElement("input");
    Object.assign(pack, {type: "number", min: "1", max: "999999", step: "1", placeholder: "입력"});
    pack.setAttribute("aria-label", item.row + "행 입수량");
    row.insertCell().append(pack);
    const units = row.insertCell();
    const status = document.createElement("strong");
    const decision = document.createElement("select");
    decision.setAttribute("aria-label", item.row + "행 입수량 확인");
    decision.add(new Option("적용 방식 선택", ""));
    decision.add(new Option("이번만 적용", "once"));
    decision.add(new Option("업체 기준 저장", "save"));
    row.insertCell().append(status, decision);
    const c = {item, row, product, comparison, pack, units, status, decision};
    function suggest() {
      const values = [...new Set(references(c).map(([, n]) => n))];
      pack.value = values.length === 1 ? values[0] : "";
      pack.placeholder = !item.boxes && !values.length ? "선택" : "입력";
      product.title = product.selectedOptions[0]?.text || "";
    }
    suggest();
    product.addEventListener("change", () => {
      decision.value = "";
      const manuallyEntered = c.edited && pack.value;
      suggest();
      if (manuallyEntered) pack.value = manuallyEntered;
      changed(c, true);
    });
    pack.addEventListener("input", () => {
      c.edited = true;
      decision.value = "";
      changed(c, false);
    });
    pack.addEventListener("blur", autosave);
    pack.addEventListener("keydown", event => {
      if (event.key === "Enter") {
        event.preventDefault();
        pack.blur();
      }
    });
    decision.addEventListener("change", () => changed(c, true));
    return c;
  }

  function render(data) {
    version = data.version;
    if (data.auto_saved) updatePhotoRules(data.items.filter(item => data.auto_saved.includes(item.key)));
    photo.disabled = photo.hidden = true;
    source.hidden = true;
    back.hidden = !draftOrder;
    review.classList.toggle("vo-text", pasted);
    review.querySelector("th:nth-child(3)").textContent = pasted ? "발주량" : "박스";
    review.disabled = review.hidden = false;
    modal.classList.add("vo-expanded");
    review.querySelector("#voBranch").textContent = [data.branch, data.slip && "전표 " + data.slip].filter(Boolean).join(" · ");
    const defaults = {date: data.order_date || todayString(), buyer: data.branch, receiver: data.branch,
                      payment: "선불", ...data.destination};
    const restore = previousDetails?.branch === data.branch;
    const values = restore ? previousDetails.values : defaults;
    for (const field of fields) field.value = values[field.dataset.vo] || "";
    remember.checked = restore ? previousDetails.remember : !data.destination.address;
    controls = data.items.map(addRow);
    review.querySelector(".vo-grid").scrollTop = 0;
    refresh();
    notice.textContent = data.auto_saved?.length ? "업체별 상품명·입수량 " + data.auto_saved.length + "건 자동 저장" : "";
  }

  async function submit() {
    if (pasted && !branchEditor.hidden) {
      newBranch.focus();
      throw new Error("업체 추가를 저장하거나 취소해 주세요.");
    }
    const file = fileInput.files[0];
    if (!pasted && (!file || fileInput.files.length !== 1)) throw new Error("발주서 엑셀 또는 표 이미지 한 개를 선택해 주세요.");
    const token = revision;
    const generating = Boolean(version);
    if (!generating && (pasted || /\.(png|jpe?g)$/i.test(file.name))) {
      if (photo.hidden) {
        if (pasted) {
          const rows = parseKakaoOrder(message.value);
          const scan = {branch: branch.value, rows: rows.map(({name}) => ({name}))};
          textInput.disabled = fileMode.disabled = textMode.disabled = true;
          try {
            const draft = await request("scan", {text_order: scan});
            if (token !== revision) return;
            textVendor = draft.vendor;
            textOriginal.textContent = message.value.split(/\r?\n/).map((s, i) => (i+1) + "  " + s).join("\n");
            rows.forEach((row, i) => addPhotoRow({...row, defaults: draft.rows[i].defaults}));
            notice.textContent = "";
            showPhoto();
          } finally {
            fileMode.disabled = textMode.disabled = false;
            if (token === revision && photo.hidden) textInput.disabled = false;
          }
          return;
        }
        const draft = await runUploadWithProgress({
          title: "업체 발주서 변환", fileName: file.name, showSteps: false, modeText: "방식: 표 이미지 인식",
          savingMessage: "상품명, 입수량, 박스 수를 읽고 있습니다.",
          doneMessage: "원본 대조 준비 완료", request: () => request("scan"),
        });
        hideImportProgress();
        if (token !== revision) return;
        original.src = URL.createObjectURL(file);
        vendor.value = draft.vendor;
        (draft.rows.length ? draft.rows : [{}]).forEach(addPhotoRow);
        notice.textContent = draft.warning || "";
        showPhoto();
        return;
      }
      if (!confirmed.checked || !photoBody.rows.length) throw new Error("원본과 대조할 상품을 확인해 주세요.");
      draftOrder = {confirmed: true, vendor: activeVendor(), branch: branch.value, rows: [...photoBody.rows].map(r => {
        const data = photoData.get(r);
        const fields = Object.fromEntries([...r.querySelectorAll("input")].map(i => [i.dataset.key, i.value.trim()]));
        return {
          recognized: data.name || "", read_pack: data.incoming || "", previous: savedRule(data),
          name: fields.name, incoming: fields.incoming,
          ...(pasted ? {count: fields.boxes, unit: unitOf(r)} : {boxes: fields.boxes}),
        };
      })};
    }
    let payload;
    if (generating) {
      await flush();
      if (token !== revision) return;
      const first = controls.find(c => check(c).waiting);
      if (first) {
        pending.checked = true;
        refresh();
        const state = check(first);
        (!state.linked ? first.product : !state.valid ? first.pack : first.decision).focus();
        notice.textContent = "상품 연결과 입수량을 확인해 주세요.";
        return;
      }
      payload = {
        choices: Object.fromEntries(controls.map(c => [c.item.key, choice(c)])),
        details: details(),
        save_destination: Number(remember.checked),
      };
    }
    const result = await runUploadWithProgress({
      title: "업체 발주서 변환", fileName: pasted ? "카카오톡 · " + branch.value : file.name, showSteps: false,
      modeText: generating ? "방식: 엑셀 생성" : "방식: 입수량 대조",
      savingMessage: generating ? "발주서와 인수증 생성 중입니다." : "발주 수량과 입수량 대조 중입니다.",
      doneMessage: generating ? "발주서와 인수증을 생성했습니다." : "입수량을 대조했습니다.",
      request: () => request(generating ? "export" : "preview", payload),
    });
    hideImportProgress();
    if (token !== revision) return;
    if (!generating) return render(result);
    await downloadWorkbookResponse(result, "업체발주.zip");
    loadOrderDownloads();
    reset(true);
    submitButton.textContent = "발주서 확인";
    notice.textContent = "발주모아 발주서와 차량인수증을 ZIP으로 다운로드합니다.";
  }

  return {submit, reset, pasteText, flush, saving: () => Boolean(saving || dirty.size)};
}
