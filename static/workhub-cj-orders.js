export function cjOrders({
  modal, fileInput, fileLabel, dropSub, submitButton, notice, runUploadWithProgress,
  hideImportProgress, downloadWorkbookResponse, loadOrderDownloads, saveDelay,
}) {
  const carrier = modal.querySelector("#parcelCarrier");
  const review = modal.querySelector("#cjReview");
  const pending = review.querySelector("#cjPending");
  const body = review.querySelector("tbody");
  const totals = review.querySelector("#cjTotals");
  const dialog = modal.querySelector("#cjJointDialog");
  const jointList = dialog.querySelector("#cjJointList");
  const apply = dialog.querySelector("#cjJointApply");
  const normal = dialog.querySelector("#cjJointNormal");
  const reopen = review.querySelector("#cjReviewJoint");
  const approved = new Set();
  const dirty = new Map();
  let timer, savingPromise;
  const cj = carrier.querySelector('[value="cj"]');
  const selected = () => !carrier.hidden && cj.checked;
  let inspection = null;
  let preview = null;
  let controls = [];
  let revision = 0;

  function resetReview() {
    revision++;
    clearTimeout(timer);
    savingPromise = null;
    dirty.clear();
    approved.clear();
    dialog.close();
    jointList.replaceChildren();
    inspection = null;
    preview = null;
    controls = [];
    body.replaceChildren();
    pending.checked = false;
    review.hidden = true;
    modal.classList.remove("cj-expanded");
    if (carrier.hidden) return;
    fileLabel.textContent = selected() ? "발주모아 원본 선택" : "주소일브릿지 원본 선택";
    dropSub.textContent = selected() ? "CJ대한통운 · xlsx, xlsm" : "주소일브릿지 원본을 업로드하면 지정된 롯데택배 발주서 양식으로 출력합니다.";
    submitButton.textContent = selected() ? "합포 확인" : "엑셀 생성";
    notice.textContent = "";
  }

  function reset(enabled) {
    carrier.hidden = !enabled;
    carrier.querySelector("fieldset").disabled = !enabled;
    cj.checked = true;
    resetReview();
  }

  carrier.addEventListener("change", resetReview);
  fileInput.addEventListener("change", () => {
    if (!carrier.hidden) resetReview();
  });

  function showCandidates() {
    const {candidates, count} = inspection;
    dialog.querySelector("h3").textContent = "합포 처리 여부 · " + candidates.length + "묶음";
    jointList.replaceChildren();
    if (!candidates.length) {
      const empty = document.createElement("p");
      empty.textContent = "주문 " + count + "행 중 합포 후보가 없습니다.";
      jointList.append(empty);
    }
    for (const candidate of candidates) {
      const label = document.createElement("label");
      const check = input(label, "checkbox", candidate.receiver + " " + candidate.items[0].number + "행 합포");
      check.checked = approved.has(candidate.items[0].number);
      const details = document.createElement("div");
      const receiver = document.createElement("strong");
      receiver.textContent = candidate.receiver;
      details.append(receiver, document.createTextNode("  " + candidate.address));
      if (candidate.phone_check) {
        const warning = document.createElement("b");
        warning.textContent = "연락처 다름 또는 누락";
        details.append(warning);
      }
      for (const item of candidate.items) {
        const line = document.createElement("div");
        const qty = document.createElement("strong");
        qty.textContent = item.quantity.toLocaleString("ko-KR") + "개";
        const option = item.option && item.option !== "기본" ? " / " + item.option : "";
        line.append(document.createTextNode(item.number + "행 · " + item.name + option), qty);
        details.append(line);
      }
      label.append(details);
      jointList.append(label);
    }
    apply.disabled = !approved.size;
    apply.hidden = !candidates.length;
    normal.textContent = candidates.length ? "모두 일반" : "일반으로 진행";
    normal.classList.toggle("cj-primary", !candidates.length);
    dialog.returnValue = "";
    const decision = new Promise(resolve => {
      dialog.addEventListener("close", () => resolve(dialog.returnValue), {once: true});
    });
    dialog.showModal();
    jointList.scrollTop = 0;
    return decision;
  }

  reopen.addEventListener("click", async () => {
    if (await confirmJoint()) refresh();
  });
  jointList.addEventListener("change", () => {
    apply.disabled = !jointList.querySelector(":checked");
  });

  async function confirmJoint() {
    const token = revision;
    const decision = await showCandidates();
    if (token !== revision || !decision) return false;
    approved.clear();
    if (decision === "approve") {
      jointList.querySelectorAll("input").forEach((check, index) => {
        if (check.checked) inspection.candidates[index].items.forEach(item => approved.add(item.number));
      });
    }
    return true;
  }
  apply.addEventListener("click", () => dialog.close("approve"));
  normal.addEventListener("click", () => dialog.close("normal"));
  dialog.querySelector("#cjJointCancel").addEventListener("click", () => dialog.close(""));

  function packStatus(c) {
    if (dirty.has(c.group.pack_key)) return "저장 대기";
    if (c.group.pack_saved) return "저장됨";
    return c.group.pack ? "상품 기준" : "미등록";
  }

  async function saveChanges() {
    const token = revision;
    while (dirty.size) {
      const changes = new Map(dirty);
      const form = new FormData();
      form.append("file", fileInput.files[0]);
      form.append("version", preview.version);
      form.append("packs", JSON.stringify(Object.fromEntries(changes)));
      for (const c of controls) {
        if (changes.has(c.group.pack_key)) c.status.textContent = "저장 중";
      }
      const response = await fetch("/api/cj-order-pack", {method: "POST", body: form});
      const next = await response.json();
      if (token !== revision) return;
      if (!response.ok) throw new Error(next.error || "입수량을 저장하지 못했습니다.");
      preview = next;
      for (const [key, value] of changes) {
        if (dirty.get(key) === value) dirty.delete(key);
      }
      controls.forEach((c, i) => {
        if (!changes.has(c.group.pack_key)) return;
        const previous = c.group;
        c.group = next.groups[i];
        if (!dirty.has(c.group.pack_key)) c.pack.value = c.group.pack ?? "";
        c.status.textContent = packStatus(c);
        if (previous.pack === c.group.pack) return;
        c.remember.checked = false;
        if (c.boxes.value === String(previous.boxes ?? "")) {
          c.boxes.value = c.group.boxes ?? "";
          if (previous.boxes !== c.group.boxes || c.grade.value === previous.grade) {
            c.grade.value = c.group.grade;
          }
        }
      });
      refresh();
      notice.textContent = "";
    }
  }

  function flush() {
    clearTimeout(timer);
    if (savingPromise) return savingPromise;
    if (!dirty.size) return Promise.resolve();
    const token = revision;
    savingPromise = saveChanges().catch(error => {
      if (token !== revision) return;
      for (const c of controls) {
        if (dirty.has(c.group.pack_key)) c.status.textContent = "저장 실패";
      }
      throw error;
    }).finally(() => {
      if (token === revision) savingPromise = null;
    });
    return savingPromise;
  }

  function autosave() {
    flush().catch(error => { notice.textContent = error.message; });
  }

  function editPack(c) {
    const key = c.group.pack_key;
    const value = c.pack.value === "" ? null : c.pack.valueAsNumber;
    if (!c.pack.validity.valid) {
      dirty.delete(key);
      for (const other of controls) {
        if (other !== c && other.group.pack_key === key) {
          other.pack.value = other.group.pack ?? "";
          other.status.textContent = packStatus(other);
        }
      }
      c.status.textContent = "정수 확인";
      return;
    }
    dirty.set(key, value);
    for (const other of controls) {
      if (other.group.pack_key !== key) continue;
      if (other !== c) other.pack.value = c.pack.value;
      other.status.textContent = packStatus(other);
    }
    clearTimeout(timer);
    timer = setTimeout(autosave, saveDelay);
  }

  function refresh() {
    let count = 0, boxes = 0, missing = 0;
    for (const c of controls) {
      const n = c.group.rows.length;
      const valid = c.boxes.value !== "" && c.boxes.validity.valid;
      const incomplete = !c.grade.value || !valid;
      const changed = Number(c.boxes.value) !== c.group.boxes;
      count += n;
      if (valid) boxes += Number(c.boxes.value) * n;
      if (incomplete) missing += n;
      c.row.hidden = pending.checked && !incomplete;
      c.row.classList.toggle("cj-missing", incomplete);
      c.remember.disabled = c.group.joint || changed || incomplete;
      if (c.remember.disabled) c.remember.checked = false;
      const state = incomplete ? "확인 필요"
        : changed || c.grade.value !== c.group.grade ? "직접 지정" : c.group.source;
      c.state.textContent = c.group.joint ? (approved.has(c.group.rows[0]) ? "합포" : "일반") + " · " + state : state;
    }
    totals.textContent = "주문 " + count + "행 · 택배 " + boxes + "개 · 확인 필요 " + missing + "행";
    reopen.hidden = !inspection.candidates.length;
    reopen.textContent = approved.size ? "합포 승인 " + approved.size + "행" : "합포 확인";
    submitButton.textContent = missing ? "미확인 항목 보기" : approved.size ? "엑셀 4개 생성" : "엑셀 생성";
    if (!missing && pending.checked) {
      pending.checked = false;
      controls.forEach(c => { c.row.hidden = false; });
    }
  }

  pending.addEventListener("change", refresh);

  function input(cell, type, label) {
    const field = document.createElement(type === "select" ? "select" : "input");
    if (type !== "select") field.type = type;
    field.setAttribute("aria-label", label);
    cell.append(field);
    return field;
  }

  function render(data) {
    preview = data;
    review.querySelector("#cjRemember").hidden = !data.admin;
    body.replaceChildren();
    controls = data.groups.map(group => {
      const row = body.insertRow();
      const title = row.insertCell();
      const state = document.createElement("span");
      const info = document.createElement("small");
      const ids = group.rows;
      const option = group.option && group.option !== "기본" ? " / " + group.option : "";
      info.textContent = [group.code, "원본 " + ids.slice(0, 3).join(", ") + "행" + (ids.length > 3 ? " 외 " + (ids.length - 3) + "행" : ""),
                          group.joint ? "개별 행 유지" : ""].filter(Boolean).join(" · ");
      info.title = ids.join(", ");
      title.append(state, document.createTextNode(group.name + option), info);
      row.insertCell().textContent = ids.length;
      row.insertCell().textContent = group.quantity;
      const label = ids[0] + "행 ";
      const packCell = row.insertCell();
      const pack = input(packCell, "number", label + "입수량");
      pack.min = 1;
      pack.max = 999999999;
      pack.step = 1;
      pack.value = group.pack ?? "";
      pack.title = "상품·옵션별 자동 저장 (공란으로 지우면 상품 기준 복원)";
      const status = document.createElement("small");
      status.setAttribute("aria-live", "polite");
      packCell.append(status);
      const boxes = input(row.insertCell(), "number", label + "택배수량");
      boxes.min = 1;
      boxes.max = 999999;
      boxes.step = 1;
      boxes.value = group.boxes ?? "";
      const grade = input(row.insertCell(), "select", label + "운임");
      grade.add(new Option("선택", ""));
      data.grades.forEach(g => grade.add(new Option(g === "극소" ? "극소 (공란)" : g, g)));
      grade.value = group.grade;
      const collect = input(row.insertCell(), "checkbox", label + "착불");
      collect.checked = group.collect;
      const save = row.insertCell();
      save.hidden = !data.admin;
      const remember = input(save, "checkbox", label + "기준 저장");
      remember.title = "동일 상품·옵션·수량·포장의 다음 발주에 적용";
      Array.from(row.cells).forEach((cell, index) => {
        cell.dataset.label = review.querySelectorAll("th")[index].textContent;
      });
      boxes.addEventListener("input", () => {
        grade.value = "";
        refresh();
      });
      grade.addEventListener("change", () => {
        remember.checked = false;
        refresh();
      });
      const c = {group, row, state, pack, status, boxes, grade, collect, remember};
      status.textContent = packStatus(c);
      pack.addEventListener("input", () => editPack(c));
      pack.addEventListener("blur", autosave);
      pack.addEventListener("keydown", event => {
        if (event.key === "Enter") {
          event.preventDefault();
          if (pack.reportValidity()) pack.blur();
        }
      });
      return c;
    });
    review.hidden = false;
    modal.classList.add("cj-expanded");
    review.querySelector(".cj-grid").scrollTop = 0;
    refresh();
    notice.textContent = !data.catalog && data.groups.some(g => !g.pack) ? "미등록 상품의 입수량을 확인해 주세요." : "";
  }

  async function inspectFile(file) {
    const form = new FormData();
    form.append("file", file);
    form.append("stage", "joint");
    const result = await runUploadWithProgress({
      title: "CJ대한통운 합포 확인",
      fileName: file.name,
      savingMessage: "합포 후보를 찾고 있습니다.",
      doneMessage: "합포 후보 조회가 완료되었습니다.",
      request: () => fetchPreview(form),
    });
    hideImportProgress();
    return result;
  }

  async function fetchPreview(form) {
    const response = await fetch("/api/cj-order-preview", {method: "POST", body: form});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "발주서 확인에 실패했습니다.");
    return result;
  }

  async function submit() {
    const file = fileInput.files[0];
    if (!file || fileInput.files.length !== 1) throw new Error("발주모아 원본 파일 한 개를 선택해 주세요.");
    const token = revision;
    const generating = Boolean(preview);
    if (!generating) {
      if (!inspection) {
        const result = await inspectFile(file);
        if (token !== revision) return;
        inspection = result;
      }
      notice.textContent = "";
      if (!await confirmJoint()) return;
    }
    const split = approved.size > 0;
    const form = new FormData();
    form.append("file", file);
    if (generating) {
      await flush();
      if (token !== revision) return;
      const missing = controls.find(c => !c.grade.value || !c.boxes.value || !c.boxes.validity.valid);
      if (missing) {
        pending.checked = true;
        refresh();
        (!missing.boxes.value || !missing.boxes.validity.valid ? missing.boxes : missing.grade).focus();
        notice.textContent = "택배수량과 운임을 확인해 주세요.";
        return;
      }
      form.append("version", preview.version);
      form.append("approved", JSON.stringify([...approved]));
      form.append("choices", JSON.stringify(controls.map(c => ({
        rows: c.group.rows, pack: c.group.pack, boxes: Number(c.boxes.value),
        grade: c.grade.value, collect: c.collect.checked, remember: c.remember.checked,
      }))));
    }
    const result = await runUploadWithProgress({
      title: "CJ대한통운 발주서",
      fileName: file.name,
      savingMessage: generating ? "발주서 생성 중입니다." : "상품별 입수량과 운임 확인 중입니다.",
      doneMessage: generating ? "발주서가 생성되었습니다." : "운임 확인이 완료되었습니다.",
      request: async () => {
        if (!generating) return fetchPreview(form);
        const response = await fetch("/api/cj-order-form", {method: "POST", body: form});
        if (!response.ok) throw new Error((await response.json()).error || "발주서 처리에 실패했습니다.");
        await downloadWorkbookResponse(response, split ? "CJ대한통운_발주서.zip" : "CJ대한통운_발주서 일반.xlsx");
        loadOrderDownloads();
      },
    });
    hideImportProgress();
    if (token !== revision) return;
    if (!generating) render(result);
    else {
      resetReview();
      notice.textContent = split ? "발주모아·CJ대한통운 일반/합포 엑셀 4개를 ZIP으로 다운로드합니다."
        : "CJ대한통운 발주서 다운로드가 시작되었습니다.";
    }
  }

  return {reset, selected, submit, flush, saving: () => Boolean(savingPromise || dirty.size)};
}
