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
  const photoData = new WeakMap();
  let imageOrder, previousDetails;
  const dirty = new Map();
  let version, revision = 0, controls = [], timer, saving;
  const fmt = n => n.toLocaleString("ko-KR");

  function reset() {
    revision++;
    clearTimeout(timer);
    dirty.clear();
    saving = null;
    version = null;
    controls = [];
    pending.checked = false;
    review.disabled = review.hidden = true;
    body.replaceChildren();
    imageOrder = previousDetails = null;
    if (original.hasAttribute("src")) URL.revokeObjectURL(original.src);
    original.removeAttribute("src");
    photo.disabled = photo.hidden = true;
    photoBody.replaceChildren();
    back.hidden = true;
    modal.classList.remove("vo-expanded");
  }

  function pendingPhoto() {
    confirmed.checked = false;
    const rows = [...photoBody.rows];
    const total = rows.reduce((n, r) => n + (Number(r.cells[3].firstChild.value) || 0), 0);
    let warnings = 0;
    rows.forEach((r, i) => {
      r.cells[0].textContent = i + 1;
      const data = photoData.get(r);
      const rule = data.defaults?.[vendor.value];
      const pack = r.cells[2].firstChild.value;
      const mismatch = Boolean(rule && pack && Number(pack) !== rule.pack);
      if (mismatch) warnings++;
      r.classList.toggle("vo-warning", mismatch);
      const note = r.querySelector("small");
      note.textContent = !rule ? "" : (mismatch ? "확인 요망 · " : "") + "저장 " + fmt(rule.pack) + "개입"
        + (data.incoming ? " · 사진 " + data.incoming + "개입" : " · 사진 미인식")
        + (rule.name !== data.name ? " · 인식명: " + data.name : "");
    });
    photo.querySelector("#voPhotoCount").textContent = rows.length + "행 · " + fmt(total) + "박스"
      + (warnings ? " · 확인 요망 " + warnings + "건" : "");
    photo.querySelector("#voAdd").disabled = rows.length >= 50;
  }

  function applyPhotoDefaults(row) {
    const data = photoData.get(row);
    const rule = data.defaults?.[vendor.value];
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
      input.required = true;
      if (key === "name") input.maxLength = 300;
      else Object.assign(input, {type: "number", min: 1, max: 999999, step: 1});
      input.value = data[key] || "";
      row.insertCell().append(input);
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
    photo.hidden = photo.disabled = false;
    modal.classList.add("vo-expanded");
    submitButton.textContent = "입수량 대조";
    pendingPhoto();
  }

  function updatePhotoRules(items) {
    if (!imageOrder) return;
    for (const item of items) {
      for (const index of item.rows) {
        // Reviewed rows use the same numbering as Excel, including its header.
        const data = photoData.get(photoBody.rows[index - 2]);
        if (!data?.name) continue;
        data.defaults ??= {};
        data.defaults[vendor.value] = {name: item.source, pack: item.saved};
      }
    }
  }

  back.addEventListener("click", async () => {
    if (submitButton.disabled) return;
    const token = revision;
    try {
      await flush();
      if (token !== revision) return;
      previousDetails = {branch: vendor.value, remember: remember.checked, values: details()};
      review.hidden = review.disabled = true;
      pending.checked = false;
      version = imageOrder = null;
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
    form.append("file", fileInput.files[0]);
    form.append("stage", stage);
    if (imageOrder) form.append("image_order", JSON.stringify(imageOrder));
    if (version) form.append("version", version);
    for (const [k, v] of Object.entries(extra)) form.append(k, JSON.stringify(v));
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
    const valid = Number.isInteger(number) && number >= 1 && number <= 999999 && pack.validity.valid;
    const linked = product.selectedIndex >= 0 && product.value !== "?";
    const mismatch = item.changed || (item.code && product.value !== item.code)
        || new Set(refs.map(([, n]) => n).concat(valid ? [number] : [])).size > 1;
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
    let boxes = 0, quantity = 0, missing = 0;
    for (const c of controls) {
      const {item, row, decision} = c;
      const {valid, linked, refs, mismatch, waiting} = check(c);
      const count = Number(c.pack.value) * item.boxes;
      compare(c, refs, mismatch);
      c.units.textContent = waiting ? "-" : fmt(count);
      if (waiting) missing++;
      else quantity += count;
      boxes += item.boxes;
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
    review.querySelector("#voTotal").textContent = controls.length + "품목 · " + fmt(boxes) + "박스 · "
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
    if (!state.waiting && c.decision.value !== "once") {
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
    row.insertCell().textContent = fmt(item.boxes);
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
    back.hidden = !imageOrder;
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
    const file = fileInput.files[0];
    if (!file || fileInput.files.length !== 1) throw new Error("발주서 엑셀 또는 표 이미지 한 개를 선택해 주세요.");
    const token = revision;
    const generating = Boolean(version);
    if (!generating && /\.(png|jpe?g)$/i.test(file.name)) {
      if (photo.hidden) {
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
      if (!confirmed.checked || !photoBody.rows.length) throw new Error("사진과 대조할 상품을 확인해 주세요.");
      imageOrder = {confirmed: true, vendor: vendor.value, rows: [...photoBody.rows].map(r => {
        const data = photoData.get(r);
        return {
          recognized: data.name || "", read_pack: data.incoming || "", previous: data.defaults?.[vendor.value] || null,
          ...Object.fromEntries([...r.querySelectorAll("input")].map(i => [i.dataset.key, i.value.trim()])),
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
      title: "업체 발주서 변환", fileName: file.name, showSteps: false,
      modeText: generating ? "방식: 엑셀 생성" : "방식: 입수량 대조",
      savingMessage: generating ? "발주서와 인수증 생성 중입니다." : "박스 수와 입수량 대조 중입니다.",
      doneMessage: generating ? "발주서와 인수증을 생성했습니다." : "입수량을 대조했습니다.",
      request: () => request(generating ? "export" : "preview", payload),
    });
    hideImportProgress();
    if (token !== revision) return;
    if (!generating) return render(result);
    await downloadWorkbookResponse(result, "업체발주.zip");
    loadOrderDownloads();
    reset();
    submitButton.textContent = "발주서 확인";
    notice.textContent = "발주모아 발주서와 차량인수증을 ZIP으로 다운로드합니다.";
  }

  return {submit, reset, flush, saving: () => Boolean(saving || dirty.size)};
}
