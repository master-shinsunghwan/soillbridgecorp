const el = id => document.getElementById(id);
const fields = ["주문번호","주문상품번호","상품명","옵션명","주문건수","물류사","택배사","송장번호","주문상태","구매자명","구매자 연락처","수령인명","수령인 연락처","배송지","주문요청사항"];
let cases, can, navigate, progress, page, version = 0, focusItem = "";
const form = el("arrivalFilters");
function button(label, action) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "btn"; b.textContent = label;
  b.onclick = async () => {
    b.disabled = true;
    try { await action(); } catch (e) { el("arrivalInfo").textContent = e.message; }
    finally { b.disabled = false; }
  };
  return b;
}
async function api(path, data) {
  const res = await fetch("/api/arrival/" + path, data ? {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)} : {});
  if (!res.ok) throw Error((await res.json()).error || "요청에 실패했습니다.");
  return res.json();
}
async function load() {
  const seq = ++version, body = el("arrivalBody");
  body.replaceChildren(); el("arrivalInfo").textContent = "조회 중";
  try {
    const params = new URLSearchParams({q:form.elements.query.value,day:form.elements.day.value,page});
    const data = await api((cases ? "cases?" : "orders?") + params);
    if (seq !== version) return;
    page = data.page;
    const headers = ["작업",...(cases ? ["처리상태","처리내용","접수일시","접수자"] : []),"주문일","매출 상태","주문금액",...fields];
    const head = el("arrivalHead"); head.replaceChildren();
    const h = head.insertRow();
    headers.forEach(label => {const th = document.createElement("th"); th.textContent = label; h.append(th);});
    for (const r of data.rows) {
      const row = body.insertRow(), action = row.insertCell(), item = r.order_item_id;
      if (cases) {
        const select = document.createElement("select"), note = document.createElement("input");
        select.setAttribute("aria-label","처리상태"); note.setAttribute("aria-label","처리내용");
        ["접수","처리중","완료"].forEach(s => select.add(new Option(s,s,false,s === r.status)));
        note.value = r.note; note.maxLength = 4000; select.disabled = note.disabled = !can("ledger_edit");
        row.insertCell().append(select); row.insertCell().append(note);
        if (can("ledger_edit")) action.append(button("저장", async () => {
          await api("update",{item,status:select.value,note:note.value});
          el("arrivalInfo").textContent = "처리내용을 저장했습니다.";
        }));
        row.insertCell().textContent = r.created_at; row.insertCell().textContent = r.created_by;
      } else if (r.case_id || can("cs_receive")) {
        action.append(button(r.case_id ? "접수건 보기" : "CS접수", async () => {
          if (!r.case_id) await api("receive",{item});
          focusItem = item; navigate();
        }));
      }
      [r.order_day,r.sales_hold ? "보류" : "",Number(r.order_amount).toLocaleString("ko-KR")+"원",...fields.map(k=>r.details[k])].forEach(v=>row.insertCell().textContent=v ?? "");
    }
    el("arrivalPrev").disabled = page <= 1; el("arrivalNext").disabled = page*50 >= data.total;
    el("arrivalInfo").textContent = data.total ? data.total.toLocaleString("ko-KR")+"건 · "+page+" / "+Math.ceil(data.total/50)+" 페이지" : "조회된 내역이 없습니다.";
  } catch(e) { if(seq===version) el("arrivalInfo").textContent=e.message; }
}
form.onsubmit = e => { e.preventDefault(); page=1; load(); };
form.onreset = () => { page=1; setTimeout(load,0); };
el("arrivalPrev").onclick = () => { page--; load(); };
el("arrivalNext").onclick = () => { page++; load(); };
el("arrivalUpload").onclick = () => el("arrivalFile").click();
el("arrivalFile").onchange = async event => {
  const input = event.target, file = input.files[0];
  if (!file) return;
  input.value = ""; el("arrivalUpload").disabled = true;
  const submit = async path => {
    const body = new FormData(); body.append("file",file);
    const response = await fetch("/api/arrival/"+path,{method:"POST",body});
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "업로드 실패");
    return data;
  };
  const describe = d => `신규 ${d.new}건 (보류 ${d.held}건 포함), 기존 주문 보류 전환 ${d.changed}건, 중복 ${d.duplicate}건, 제외 ${d.excluded}건 · 매출 증감 ${d.amount.toLocaleString("ko-KR")}원`;
  try {
    progress.showImportProgress({ledgerName:"도착보장 주문",fileName:file.name,mode:"daily"});
    progress.updateImportProgress("preview");
    const preview = await submit("upload-preview");
    if (!preview.new && !preview.changed) { progress.finishImportProgress("done","변경 없음 · "+describe(preview)); return; }
    progress.updateImportProgress("confirm");
    const days = Object.entries(preview.days).map(([day, amount]) => day+"   "+amount.toLocaleString("ko-KR")+"원");
    if (!window.confirm([describe(preview),...days,"주문 장부와 일자별 매출을 저장할까요?"].join("\n"))) {
      progress.hideImportProgress(); return;
    }
    progress.updateImportProgress("saving");
    const result = await submit("upload");
    progress.finishImportProgress("done",describe(result));
    await load();
  } catch(e) { progress.finishImportProgress("error", e.message); }
  finally { el("arrivalUpload").disabled = false; }
};
export const arrivalLedger = {open(isCases, permission, go, importProgress) {
  progress=importProgress; el("arrivalUpload").hidden=isCases || !permission("excel_upload");
  cases=isCases; can=permission; navigate=go; page=1;
  form.elements.query.value=isCases ? focusItem : ""; form.elements.day.value="";
  focusItem=""; load();
}};
