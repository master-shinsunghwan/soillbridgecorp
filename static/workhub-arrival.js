const el = id => document.getElementById(id);
const fields = ["주문번호","주문상품번호","상품명","옵션명","주문건수","물류사","택배사","송장번호","구매자명","구매자 연락처","수령인명","수령인 연락처","배송지","주문요청사항"];
let cases, can, navigate, progress, page, version = 0, focusItem = "";
const form = el("arrivalFilters");
const picked=new Map(), edits=new Map(), filters=new Map();
const editable=new Set(["상품명","옵션명","물류사","택배사","송장번호","구매자명","구매자 연락처","수령인명","수령인 연락처","배송지","주문요청사항"]);
const statuses=["접수","처리중","회수지시","회수 완료","재발송 완료","전체 처리완료","완료"];
const csLabels={"접수일시":"날짜","처리상태":"처리진행상태","CS유형":"처리내용","처리내용":"C/S 내용"};
let activeField="", activeValue="";
let filterPopover=null, filterRequest=0, filterTimer;
const mark=(key,field,value)=>edits.set(key,{...edits.get(key),[field]:value});
const ledger=()=>cases?"cases":"orders";
function months() {
  const box=el("arrivalMonths"), period=form.elements.period, year=(period.value||String(new Date().getFullYear())).slice(0,4);
  box.replaceChildren();
  for(let m=1;m<=12;m++){
    const val=year+"-"+String(m).padStart(2,"0"), b=button(year+"년 "+m+"월",()=>{period.value=val;form.elements.day.value="";page=1;return load();});
    b.className="management-month-tab"+(period.value===val?" active":"");box.append(b);
  }
}
function filterBox() {
  const box=el("arrivalColumnFilter");box.replaceChildren();box.classList.toggle("open",Boolean(filters.size));el("arrivalStatus").value=filters.get("처리상태")||"";
  for(const [key,val] of filters) box.append(button(((cases&&csLabels[key])||key)+": "+(val||"(빈 값)")+" ×",()=>{filters.delete(key);page=1;return load();}));
}
function closeColumnFilter() {
  ++filterRequest;clearTimeout(filterTimer);filterPopover?.remove();filterPopover=null;
}
function openColumnFilter(name,label,anchor) {
  closeColumnFilter();
  const box=document.createElement("div"), title=document.createElement("div"), search=document.createElement("input"),
    scope=document.createElement("div"), list=document.createElement("div"), actions=document.createElement("div");
  box.className="ledger-filter-popover arrival-filter-popover open";box.setAttribute("role","dialog");box.setAttribute("aria-label",label+" 필터");
  title.className="ledger-filter-title";title.textContent=label+" 필터";
  search.className="ledger-filter-search";search.type="search";search.maxLength=200;search.placeholder="검색어 입력";search.setAttribute("aria-label",label+" 목록 검색");
  scope.className="ledger-filter-scope";scope.textContent=form.elements.period.value||"전체 기간";
  list.className="ledger-filter-option-list";actions.className="ledger-filter-actions";
  actions.append(button("현재 초기화",()=>{filters.delete(name);page=1;closeColumnFilter();return load();}),
    button("전체 초기화",()=>{filters.clear();page=1;closeColumnFilter();return load();}),
    button("닫기",closeColumnFilter));
  box.append(title,search,scope,list,actions);document.body.append(box);filterPopover=box;
  const rect=anchor.getBoundingClientRect();
  box.style.left=Math.max(8,Math.min(rect.left,innerWidth-box.offsetWidth-8))+"px";
  box.style.top=Math.max(8,Math.min(rect.bottom+4,innerHeight-box.offsetHeight-8))+"px";
  const showMessage=text=>{list.replaceChildren();const p=document.createElement("p");p.textContent=text;list.append(p);};
  const render=async()=>{
    const request=++filterRequest;
    showMessage("목록을 불러오는 중입니다.");
    const params=new URLSearchParams({ledger:ledger(),field:name,q:form.elements.query.value,
      day:form.elements.day.value,period:form.elements.period.value,search:search.value});
    for(const [k,v] of filters)if(k!==name)params.set("x:"+k,v);
    try{
      const data=await api("filter-options?"+params);
      if(filterPopover!==box||request!==filterRequest)return;
      list.replaceChildren();
      for(const item of data.options){
        const option=button(item.value||"(빈 값)",()=>{filters.set(name,item.value);page=1;closeColumnFilter();return load();});
        option.className="ledger-filter-option";option.title=item.value||"(빈 값)";
        option.setAttribute("aria-pressed",String(filters.has(name)&&filters.get(name)===item.value));
        const count=document.createElement("span");count.className="ledger-filter-option-count";count.textContent=item.count.toLocaleString("ko-KR")+"건";option.append(count);list.append(option);
      }
      if(!data.options.length)showMessage("표시할 값이 없습니다.");
      box.style.top=Math.max(8,Math.min(rect.bottom+4,innerHeight-box.offsetHeight-8))+"px";
    }catch(error){if(filterPopover===box&&request===filterRequest)showMessage(error.message);}
  };
  search.oninput=()=>{++filterRequest;clearTimeout(filterTimer);filterTimer=setTimeout(render,160);};
  search.onkeydown=e=>{if(e.key==="Enter")e.preventDefault();};
  search.focus();render();
}
document.addEventListener("pointerdown",e=>{if(filterPopover&&!filterPopover.contains(e.target))closeColumnFilter();});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&filterPopover){closeColumnFilter();e.preventDefault();}});
window.addEventListener("resize",closeColumnFilter);
function toolsBar(){
  const box=el("arrivalActions");box.replaceChildren();
  const add=(label,fn,danger=false)=>{const b=button(label,fn);b.className="workspace-button"+(danger?" danger":"");box.append(b);};
  const manage=(op,data)=>api("manage",{op,ledger:ledger(),...data});
  if(cases)add("카카오톡 문구 복사",async()=>{
    if(!picked.size)throw Error("전달할 CS를 체크해주세요.");
    const lines=[...picked.values()].map(r=>[r.details["수령인명"]+" / "+r.details["상품명"]+" - "+r.details["주문건수"]+"개",
      r.note,r.extra?.회수운송장번호?"회수송장: "+r.extra.회수운송장번호:""].filter(Boolean).join("\n"));
    await navigator.clipboard.writeText("도착보장 CS 회수 내역\n\n"+lines.join("\n\n"));el("arrivalInfo").textContent="카카오톡 전달 문구를 복사했습니다.";
  });
  if(cases?can("cs_receive"):can("ledger_edit"))add(cases?"CS 추가":"수기 추가",async()=>{
    const dlg=document.createElement("dialog"), f=document.createElement("form");dlg.append(f);document.body.append(dlg);
    const keys=cases?["주문상품번호"]:["주문일시","주문번호","주문상품번호","상품명","옵션명","주문건수","주문금액",...Array.from(editable).filter(k=>!["상품명","옵션명"].includes(k))];
    for(const k of keys){const l=document.createElement("label"),i=document.createElement("input");l.style.display="block";l.textContent=k;i.name=k;i.type=k==="주문일시"?"date":["주문금액","주문건수"].includes(k)?"number":"text";i.required=["주문상품번호","주문번호","상품명","주문일시","주문건수","주문금액"].includes(k);l.append(i);f.append(l);}
    const save=document.createElement("button");save.textContent="저장";f.append(save,button("취소",()=>dlg.close()));
    const msg=document.createElement("p");f.append(msg);dlg.onclose=()=>dlg.remove();
    f.onsubmit=async e=>{e.preventDefault();save.disabled=true;const record=Object.fromEntries(new FormData(f));try{await manage("create",{keys:[record.주문상품번호],record});dlg.close();await load();}catch(err){msg.textContent=err.message;}finally{save.disabled=false;}};dlg.showModal();
  });
  if(can("ledger_edit")){
    if(cases){
      add("회수확인",async()=>{if(!picked.size)throw Error("회수할 CS를 체크해주세요.");if(!confirm(picked.size+"건을 회수 완료로 변경할까요?"))return;
        const changes=Object.fromEntries([...picked.keys()].map(k=>[k,{처리상태:"회수 완료"}]));await manage("edit",{keys:[...picked.keys()],changes});await load();});
      add("회수송장 사진 분석",async()=>{if(picked.size!==1)throw Error("사진을 적용할 CS 한 건을 체크해주세요.");const key=[...picked.keys()][0];
        const f=document.createElement("input");f.type="file";f.accept="image/jpeg,image/png,image/webp";f.onchange=async()=>{
          if(!f.files.length)return;const body=new FormData();body.append("file",f.files[0]);progress.showImportProgress({ledgerName:"회수송장 사진",fileName:f.files[0].name});try{
            const resp=await fetch("/api/arrival/label",{method:"POST",body});const data=await resp.json();if(!resp.ok)throw Error(data.error);
            progress.hideImportProgress();const number=prompt("주문상품번호 "+key+" · 회수송장번호 확인",data.number||"");if(!number?.trim())return;
            await manage("edit",{keys:[key],changes:{[key]:{회수운송장번호:number.trim(),처리상태:"회수 완료"}}});await load();
          }catch(e){progress.finishImportProgress("error",e.message);}};f.click();});
    }
    add("해당 내용 저장",async()=>{if(!edits.size)return;await manage("edit",{keys:[...edits.keys()],changes:Object.fromEntries(edits)});edits.clear();await load();});
    add("체크 일괄 적용",async()=>{if(!picked.size||!activeField)throw Error("수정할 셀을 선택하고 대상 행을 체크해주세요.");if(!confirm(activeField+" 값을 선택한 "+picked.size+"건에 적용할까요?"))return;
      for(const k of picked.keys())mark(k,activeField,activeValue);await load();});
  }
  if(can("ledger_delete"))add("선택 "+(cases?"CS":"주문")+" 삭제",async()=>{
    if(!picked.size)throw Error("삭제할 행을 체크해주세요.");
    const adjustment=[...picked.values()].reduce((n,r)=>n+(r.sales_hold?0:r.order_amount),0);
    if(!confirm(picked.size+"건을 삭제할까요?"+(cases?" 주문과 매출은 유지됩니다.":" 매출 차감: "+adjustment.toLocaleString()+"원")))return;
    await manage("delete",{keys:[...picked.keys()]});for(const k of picked.keys())edits.delete(k);picked.clear();await load();
  },true);
  add("새창으로 열기",()=>progress.openWorkspaceWindow(cases?"arrivalCases":"arrivalOrders"));
  const menu=el("arrivalDownloads");menu.replaceChildren();menu.classList.remove("open");
  el("arrivalDownload").hidden=!can("excel_download");el("arrivalDownload").onclick=()=>menu.classList.toggle("open");
  for (const [scope,label] of [["all","전체"],["year","년별"],["month","월별"],["selected","선택"]])menu.append(button(label+" 다운로드",async()=>{
    let period=form.elements.period.value;if(["month","year"].includes(scope)&&!period)throw Error("조회 월을 선택해주세요.");
    if(scope==="selected"&&!picked.size)throw Error("다운로드할 행을 체크해주세요.");
    const res=await fetch("/api/arrival/export",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({scope,ledger:ledger(),period:scope==="month"?period:scope==="year"?period.slice(0,4):"",keys:scope==="selected"?[...picked.keys()]:[]})});
    if(!res.ok)throw Error("엑셀 다운로드에 실패했습니다.");await progress.downloadWorkbookResponse(res,"도착보장_"+(cases?"CS":"주문")+"_"+label+".xlsx");menu.classList.remove("open");
  }));
}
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
  closeColumnFilter();
  const seq = ++version, body = el("arrivalBody");
  body.replaceChildren(); el("arrivalInfo").textContent = "조회 중";
  try {
    const size=Number(form.elements.size.value);
    months();filterBox();
    const params = new URLSearchParams({q:form.elements.query.value,day:form.elements.day.value,period:form.elements.period.value,size,page});
    for(const [k,v] of filters)params.set("x:"+k,v);
    const data = await api((cases ? "cases?" : "orders?") + params);
    if (seq !== version) return;
    page = data.page;
    const orderHeaders = ["주문일",...(cases ? [] : ["매출처"]),"주문금액",...fields];
    const headers = [...(cases ? ["날짜","처리진행상태","완료일","처리내용","C/S 내용","재발송운송장번호","회수운송장번호"] : []),...orderHeaders];
    const csKeys={"처리진행상태":"처리상태","처리내용":"CS유형","C/S 내용":"처리내용"};
    const head = el("arrivalHead"); head.replaceChildren();
    const h = head.insertRow();
    const all=document.createElement("input");all.type="checkbox";all.className="ledger-check";all.title="현재 페이지 전체 선택";h.insertCell().append(all);
    const checks=[];all.onchange=()=>checks.forEach(input=>{input.checked=all.checked;input.onchange();});
    headers.forEach(label => {const th=document.createElement("th");th.className="has-filter";const title=document.createElement("span");title.className="ledger-th-title";title.textContent=label;th.append(title);
      if(cases&&label==="재발송운송장번호")th.classList.add("invoice-head","reship-head");
      if(cases&&label==="회수운송장번호")th.classList.add("invoice-head","return-head");
      if(label!=="매출처"){const key=(cases&&csKeys[label])||label;const b=button("▼",()=>openColumnFilter(key,label,b));b.className="ledger-filter-trigger"+(filters.has(key)?" active":"");b.title=label+" 필터";b.setAttribute("aria-label",label+" 필터");b.setAttribute("aria-haspopup","dialog");th.append(b);}h.append(th);});
    const end=document.createElement("th");end.textContent=cases?"작업":"CS접수";h.append(end);
    for (const r of data.rows) {
      const row = body.insertRow(), action = document.createElement("td"), item = r.order_item_id;
      if((!cases&&r.case_id)||(cases&&["완료","전체 처리완료","회수 완료"].includes(r.status)))row.classList.add("management-cs-received");
      const ck=document.createElement("input");ck.type="checkbox";ck.className="ledger-check";ck.checked=picked.has(item);ck.setAttribute("aria-label",item+" 선택");
      if(picked.has(item))picked.set(item,r);
      ck.onchange=()=>{if(ck.checked)picked.set(item,r);else picked.delete(item);row.classList.toggle("arrival-picked",ck.checked);};row.classList.toggle("arrival-picked",ck.checked);checks.push(ck);row.insertCell().append(ck);
      if (cases) {
        const select = document.createElement("select"), note = document.createElement("input");
        select.className=note.className="arrival-cell-input";
        select.setAttribute("aria-label","처리진행상태"); note.setAttribute("aria-label","C/S 내용");
        statuses.forEach(s => select.add(new Option(s,s,false,s === (edits.get(item)?.처리상태??r.status))));
        note.value = edits.get(item)?.처리내용??r.note; note.maxLength = 4000; select.disabled = note.disabled = !can("ledger_edit");
        for(const [ctrl,key] of [[select,"처리상태"],[note,"처리내용"]]){ctrl.onfocus=()=>{activeField=key;activeValue=ctrl.value;};ctrl.oninput=()=>{activeValue=ctrl.value;mark(item,key,ctrl.value);};}
        const extraCell=k=>{const td=row.insertCell();td.dataset.arrivalField=k;td.textContent=edits.get(item)?.[k]??r.extra?.[k]??"";
          if(k==="재발송운송장번호")td.className="invoice-cell reship-cell";
          if(k==="회수운송장번호")td.className="invoice-cell return-cell";
          if(can("ledger_edit")){td.contentEditable="plaintext-only";td.onfocus=()=>{activeField=k;activeValue=td.textContent;};td.oninput=()=>{activeValue=td.textContent;mark(item,k,activeValue);};}return td;};
        const dateCell=row.insertCell();dateCell.dataset.field="display_date";
        dateCell.textContent=r.display_date??String(r.created_at||"").slice(0,10);
        dateCell.title="접수일: "+String(r.created_at||"").slice(0,10);
        const statusCell=row.insertCell();statusCell.dataset.field="status";statusCell.append(select);extraCell("완료일");
        const type=document.createElement("select"), currentType=edits.get(item)?.CS유형??r.extra?.CS유형??"";
        type.className="arrival-cell-input";type.dataset.csType="";type.setAttribute("aria-label","처리내용");type.disabled=!can("ledger_edit");
        for(const value of new Set(["",...progress.csTypeOptions,currentType]))type.add(new Option(value||"선택",value,false,value===currentType));
        type.onfocus=()=>{activeField="CS유형";activeValue=type.value;};
        type.onchange=()=>{activeField="CS유형";activeValue=type.value;mark(item,"CS유형",type.value);row.classList.add("row-dirty");};
        const typeCell=row.insertCell();typeCell.dataset.field="cs_type";typeCell.append(type);
        const noteCell=row.insertCell();noteCell.dataset.field="cs_content";noteCell.append(note);extraCell("재발송운송장번호");extraCell("회수운송장번호");
        if (can("ledger_edit")) {
          const saveCase=async()=>{
            row.inert=true;select.disabled=true;
            try{
              await api("manage",{op:"edit",ledger:"cases",keys:[item],changes:{[item]:{...edits.get(item),처리상태:select.value,처리내용:note.value}}});
              edits.delete(item);await load();
              el("arrivalInfo").textContent="처리상태와 내용을 저장했습니다.";
            }finally{row.inert=false;select.disabled=!can("ledger_edit");}
          };
          select.onchange=()=>{row.classList.add("row-dirty");saveCase().catch(error=>{el("arrivalInfo").textContent="저장 실패: "+error.message;});};
          action.append(button("저장",saveCase));
        }
      } else if (r.case_id || can("cs_receive")) {
        action.append(button(r.case_id ? "접수건 보기" : "CS접수", async () => {
          if (!r.case_id) await api("receive",{item});
          focusItem = item; navigate();
        }));
      }
      const orderValues={"주문일":r.order_day,"매출처":"토스(도착보장)","주문금액":Number(r.order_amount).toLocaleString("ko-KR")+"원"};
      orderHeaders.forEach(k=>{
        const cell=row.insertCell(), v=orderValues[k]??edits.get(item)?.[k]??r.details[k];cell.textContent=v??"";
        if(["구매자명","수령인명","주문요청사항"].includes(k)){
          const width=k==="주문요청사항"?"15ch":"7em";Object.assign(cell.style,{width,maxWidth:width,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"});cell.title=v??"";
        }
        if(k==="매출처")cell.dataset.managementField="sales_vendor";if(k==="물류사")cell.dataset.managementField="purchase_vendor";
        if(!cases&&can("ledger_edit")&&editable.has(k)){cell.contentEditable="plaintext-only";cell.onfocus=()=>{activeField=k;activeValue=cell.textContent;};cell.oninput=()=>{activeValue=cell.textContent;mark(item,k,activeValue);row.classList.add("row-dirty");};}
      });
      if(action.firstChild)action.firstChild.className="management-cs-button";row.append(action);
    }
    all.checked=checks.length>0&&checks.every(x=>x.checked);
    el("arrivalPrev").disabled = page <= 1; el("arrivalNext").disabled = page*size >= data.total;
    el("arrivalInfo").textContent = data.total ? data.total.toLocaleString("ko-KR")+"건 · "+page+" / "+Math.ceil(data.total/size)+" 페이지" : "조회된 내역이 없습니다.";
  } catch(e) { if(seq===version) el("arrivalInfo").textContent=e.message; }
}
form.onsubmit = e => { e.preventDefault(); page=1; load(); };
form.elements.size.onchange=form.elements.period.onchange=()=>{page=1;load();};
el("arrivalStatus").onchange=e=>{if(e.target.value)filters.set("처리상태",e.target.value);else filters.delete("처리상태");page=1;load();};
form.onreset = () => { page=1; filters.clear();picked.clear();setTimeout(load,0); };
el("arrivalPrev").onclick = () => { page--; load(); };
el("arrivalNext").onclick = () => { page++; load(); };
el("arrivalUpload").onclick = () => el("arrivalFile").click();
function showSalesSlip(result, filename) {
  const dlg=document.createElement("dialog"), title=document.createElement("h3"), meta=document.createElement("p");
  dlg.className="arrival-sales-slip"; dlg.setAttribute("aria-labelledby","arrivalSlipTitle");
  title.id="arrivalSlipTitle"; title.textContent="ERP 입력용 상품별 판매 내역";
  const rows=result.products||[], headers=["주문일","구분","상품명","옵션명","판매수량","단가(원)","금액(원)"];
  const values=rows.map(r=>[r.day,r.kind,r.product,r.option,r.quantity,r.unit_price??"확인 필요",r.amount]);
  meta.textContent=filename+" · "+rows.length+"줄 · 합계 "+result.amount.toLocaleString("ko-KR")+"원";
  const scroll=document.createElement("div"), table=document.createElement("table");
  const head=table.createTHead().insertRow();
  for(const label of headers){const th=document.createElement("th");th.textContent=label;head.append(th);}
  const body=table.createTBody();
  for(const valuesRow of values){
    const tr=body.insertRow();
    for(const value of valuesRow)tr.insertCell().textContent=typeof value==="number"?value.toLocaleString("ko-KR",{maximumFractionDigits:6}):value;
  }
  if(!rows.length){const cell=body.insertRow().insertCell();cell.colSpan=headers.length;cell.textContent="이번 업로드에서 반영된 매출이 없습니다.";}
  const copy=button("표 복사",async()=>{
    const clean=v=>String(v).replace(/[\t\r\n]+/g," ");
    await navigator.clipboard.writeText([headers,...values].map(row=>row.map(clean).join("\t")).join("\n"));
    copy.textContent="복사 완료";
  });
  copy.disabled=!rows.length;
  scroll.append(table);dlg.append(title,meta,scroll,copy,button("닫기",()=>dlg.close()));
  dlg.onclose=()=>dlg.remove();document.body.append(dlg);dlg.showModal();
}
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
    progress.showImportProgress({ledgerName:cases?"도착보장 CS":"도착보장 주문",fileName:file.name,mode:"daily"});
    progress.updateImportProgress("preview");
    if(cases){
      const preview=await submit("cs-upload-preview");progress.updateImportProgress("confirm");
      if(!preview.count||!confirm(preview.count+"건의 도착보장 CS를 저장할까요?")){progress.hideImportProgress();return;}
      progress.updateImportProgress("saving");const saved=await submit("cs-upload");progress.finishImportProgress("done",saved.count+"건 저장");await load();return;
    }
    const preview = await submit("upload-preview");
    if (!preview.new && !preview.changed) { progress.finishImportProgress("done","변경 없음 · "+describe(preview)); showSalesSlip(preview,file.name); return; }
    progress.updateImportProgress("confirm");
    const days = Object.entries(preview.days).map(([day, amount]) => day+"   "+amount.toLocaleString("ko-KR")+"원");
    if (!window.confirm([describe(preview),...days,"주문 장부와 일자별 매출을 저장할까요?"].join("\n"))) {
      progress.hideImportProgress(); return;
    }
    progress.updateImportProgress("saving");
    const result = await submit("upload");
    progress.finishImportProgress("done",describe(result));
    showSalesSlip(result,file.name);
    await load();
  } catch(e) { progress.finishImportProgress("error", e.message); }
  finally { el("arrivalUpload").disabled = false; }
};
export const arrivalLedger = {open(isCases, permission, go, importProgress) {
  progress=importProgress; el("arrivalUpload").hidden=!permission("excel_upload") || (isCases&&(!permission("cs_receive")||!permission("ledger_edit")));
  el("arrivalUpload").textContent=isCases?"CS처리대장 업로드":"도착보장 주문 업로드";
  cases=isCases; can=permission; navigate=go; page=1;
  const size = form.elements.size;
  const defaultSize = isCases ? "100" : "500";
  for (const option of size.options) option.defaultSelected = option.value === defaultSize;
  size.value = defaultSize;
  form.elements.query.value=isCases ? focusItem : ""; form.elements.day.value="";form.elements.period.value="";
  form.elements.query.placeholder=isCases?"업체명, 수령인, 상품명, 원송장, CS내용 검색":"주문번호, 상품명, 수령인 검색";
  picked.clear();edits.clear();filters.clear();activeField="";toolsBar();
  el("arrivalStatus").hidden=!cases;el("arrivalStatus").value="";
  focusItem=""; load();
}};
