export function cjOrders({
  modal, fileInput, fileLabel, dropSub, submitButton, notice, runUploadWithProgress,
  hideImportProgress, downloadWorkbookResponse, loadOrderDownloads,
}) {
  const carrier = modal.querySelector("#parcelCarrier");
  const review = modal.querySelector("#cjReview");
  const pending = review.querySelector("#cjPending");
  const body = review.querySelector("tbody");
  const totals = review.querySelector("#cjTotals");
  const lotte = carrier.querySelector('[value="lotte"]');
  const selected = () => !carrier.hidden && !lotte.checked;
  let preview = null;
  let controls = [];
  let revision = 0;

  function resetReview() {
    revision++;
    preview = null;
    controls = [];
    body.replaceChildren();
    pending.checked = false;
    review.hidden = true;
    modal.classList.remove("cj-expanded");
    if (carrier.hidden) return;
    fileLabel.textContent = selected() ? "발주모아 원본 선택" : "주소일브릿지 원본 선택";
    dropSub.textContent = selected() ? "CJ대한통운 · xlsx, xlsm" : "주소일브릿지 원본을 업로드하면 지정된 롯데택배 발주서 양식으로 출력합니다.";
    submitButton.textContent = selected() ? "운임 확인" : "엑셀 생성";
    notice.textContent = "";
  }

  function reset(enabled) {
    carrier.hidden = !enabled;
    carrier.querySelector("fieldset").disabled = !enabled;
    lotte.checked = true;
    resetReview();
  }

  carrier.addEventListener("change", resetReview);
  fileInput.addEventListener("change", () => {
    if (!carrier.hidden) resetReview();
  });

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
      c.state.textContent = incomplete ? c.group.joint ? "합포 확인" : "확인 필요"
        : changed || c.grade.value !== c.group.grade ? "직접 지정" : c.group.source;
    }
    totals.textContent = "주문 " + count + "행 · 택배 " + boxes + "개 · 확인 필요 " + missing + "행";
    submitButton.textContent = missing ? "미확인 항목 보기" : "엑셀 생성";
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
                          group.joint ? "합포 후보 · 개별 행 유지" : ""].filter(Boolean).join(" · ");
      info.title = ids.join(", ");
      title.append(state, document.createTextNode(group.name + option), info);
      row.insertCell().textContent = ids.length;
      row.insertCell().textContent = group.quantity;
      row.insertCell().textContent = group.pack ?? "미등록";
      const label = ids[0] + "행 ";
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
      return {group, row, state, boxes, grade, collect, remember};
    });
    review.hidden = false;
    modal.classList.add("cj-expanded");
    review.querySelector(".cj-grid").scrollTop = 0;
    refresh();
    notice.textContent = data.catalog ? "" : "상품 입수량 자료가 없습니다. 복수 주문의 택배수량을 확인해 주세요.";
  }

  async function submit() {
    const file = fileInput.files[0];
    if (!file || fileInput.files.length !== 1) throw new Error("발주모아 원본 파일 한 개를 선택해 주세요.");
    const token = revision;
    const generating = Boolean(preview);
    const form = new FormData();
    form.append("file", file);
    if (generating) {
      const missing = controls.find(c => !c.grade.value || !c.boxes.value || !c.boxes.validity.valid);
      if (missing) {
        pending.checked = true;
        refresh();
        (!missing.boxes.value || !missing.boxes.validity.valid ? missing.boxes : missing.grade).focus();
        notice.textContent = "택배수량과 운임을 확인해 주세요.";
        return;
      }
      form.append("version", preview.version);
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
        const response = await fetch(generating ? "/api/cj-order-form" : "/api/cj-order-preview",
                                     {method: "POST", body: form});
        if (!response.ok) throw new Error((await response.json()).error || "발주서 처리에 실패했습니다.");
        if (!generating) return response.json();
        await downloadWorkbookResponse(response, "CJ대한통운_발주서.xlsx");
        loadOrderDownloads();
      },
    });
    hideImportProgress();
    if (token !== revision) return;
    if (!generating) render(result);
    else {
      resetReview();
      notice.textContent = "CJ대한통운 발주서 다운로드가 시작되었습니다.";
    }
  }

  return {reset, selected, submit};
}
