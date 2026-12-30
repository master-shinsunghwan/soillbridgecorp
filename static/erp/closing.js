import {markAmount} from "./amounts.js";
const el=id=>document.getElementById("closing"+id);
const won=n=>n==null?"—":BigInt(n).toLocaleString("ko-KR")+"원";
const side=r=>r.side==="sale"?"매출":"매입";
const period=r=>r.start+" ~ "+r.end;
function validClosingDate(value){
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(value+"T00:00:00Z");
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
export function validClosingPeriods(periods){
  return Array.isArray(periods)&&periods.every(p=>typeof p?.party==="string"&&p.party.trim()&&
    ["sale","purchase"].includes(p.side)&&validClosingDate(p.start)&&validClosingDate(p.end)&&p.start<=p.end);
}
export function activeClosingPeriods(records){
  if(!Array.isArray(records)||!records.every(r=>typeof r?.active==="boolean"))
    throw Error("마감 이력이 올바르지 않습니다. 다시 조회하세요.");
  const periods=records.filter(r=>r.active).map(r=>r.payload);
  if(!validClosingPeriods(periods))throw Error("마감 거래처와 기간을 확인할 수 없습니다. 다시 조회하세요.");
  return periods.map(({party,side,start,end})=>({party,side,start,end}));
}
function table(container, headers){
  const table=document.createElement("table"), head=table.createTHead().insertRow(), body=table.createTBody();
  container.replaceChildren(table);
  container.scrollTop=0;
  for(const title of headers){
    const th=document.createElement("th");
    th.textContent=title;
    head.append(th);
  }
  return values=>{
    const row=body.insertRow();
    values.forEach((v,i)=>{
      const cell=row.insertCell();
      cell.dataset.label=headers[i];
      const [main,sub]=Array.isArray(v)?v:[v];
      if(["마감 금액","발주모아","ERP","차액"].includes(headers[i]))markAmount(cell,main);
      if(main instanceof HTMLElement)cell.append(main);
      else cell.textContent=main??"—";
      if(sub){
        const small=document.createElement("small");
        small.textContent=sub;
        cell.append(small);
      }
    });
    return row;
  };
}

export function isClosingDraft(row){
  return row.label==="초안"&&row.issues.includes("미확정 전표");
}

// Keep the file position as well as its identity. A ZIP may contain several
// reports for one company, and the ledger selected for comparison can differ.
export function closingSelection(records,selection){
  if(!selection)return 0;
  const {index,report,partyId}=selection;
  const row=records[index];
  if(!Number.isSafeInteger(index)||!row||!report||row.name!==report.party||
      ["side","start","end","goods","shipping","total"].some(k=>row[k]!==report[k]))
    throw Error("선택한 정산서와 마감 대상이 다릅니다. 파일과 정산기간을 다시 확인하세요.");
  if(partyId&&row.party&&partyId!==row.party)
    throw Error("대조한 원장과 정산서의 거래처가 다릅니다. 거래처 코드를 확인하고 다시 선택하세요.");
  return index;
}

export function openClosing(db,api,initialFile,selection){
  const dialog=el("Dialog"), file=el("File"), save=el("Save"), reason=el("Reason"), consent=el("Consent");
  const canWrite=db.permissions.includes("erp_finance_write");
  let source=initialFile, records=[], log=false, current=-1, busy=false, page=0;
  const value=()=>log?records[current].payload:records[current];
  function update(){
    const r=current>=0?value():null;
    save.hidden=!canWrite||!r||(log?!records[current].active:!!r.issues.length);
    el("Confirm").hidden=save.hidden;
    save.disabled=busy||save.hidden||!consent.checked||((log||r.notes.length>0)&&!reason.value.trim());
    el("Review").disabled=busy||!source;
  }
  function clear(){
    records=[];current=-1;
    el("Detail").hidden=true;
    for(const id of ["List","Rows","Info","Notice","Prompt","Status"])el(id).replaceChildren();
    reason.value=el("Query").value="";
    consent.checked=false;
    update();
  }
  function details(){
    const q=el("Query").value.toLowerCase().trim(), filter=el("Filter").value;
    const rows=value().rows.filter(r=>(filter==="drafts"?isClosingDraft(r):!filter||r[filter].length)&&
      [r.order,r.uid,r.detail,r.label,...r.issues,...r.notes].some(v=>v?.toLowerCase().includes(q)));
    const size=50, max=Math.ceil(rows.length/size);
    el("Prev").hidden=el("Next").hidden=max<=1;
    el("Page").textContent=rows.length?(page+1)+" / "+max+" · "+rows.length+"건":"검색 결과 없음";
    el("Prev").disabled=!page;
    el("Next").disabled=page+1>=max;
    if(!rows.length){el("Rows").replaceChildren();return;}
    const append=table(el("Rows"),["구분 · 주문번호","정산서","ERP","전표 · 품목","검증 결과"]);
    const amount=(v,qty)=>{
      const price=qty&&v!=null&&v%qty===0?" × "+won(v/qty):"";
      return [won(v),qty==null?"":qty+"개"+price];
    };
    for(const r of rows.slice(page*size,(page+1)*size)){
      const diff=r.source!=null&&r.amount!=null?r.source-r.amount:0;
      const status=[...r.issues,...r.notes].join(" · ")||(r.source==null?"별도 합산":"일치");
      const row=append([[r.label+" "+(r.order||""),r.uid],amount(r.source,r.sourceQty),
        amount(r.amount,r.qty),r.detail||"—",[status,diff?"차액 "+won(diff):""]]);
      row.lastChild.className=r.issues.length?"block":r.notes.length?"":"pass";
    }
  }
  function select(i){
    current=i;
    const r=value();
    if(!log)selection={index:i,report:{party:r.name,side:r.side,start:r.start,end:r.end,
      goods:r.goods,shipping:r.shipping,total:r.total},partyId:r.party};
    [...el("List").querySelectorAll("tbody tr")].forEach((tr,index)=>tr.classList.toggle("chosen",i===index));
    reason.value=el("Query").value=el("Filter").value=el("Notice").textContent="";
    consent.checked=false;
    el("Detail").hidden=false;
    el("Filters").hidden=log;
    el("Rows").replaceChildren();
    save.textContent=log?"마감 해제":"선택 마감";
    reason.placeholder=log?"마감 해제 사유 (필수)":r.notes.length?"단가·반품·수수료 검토 내용 (필수)":"마감 메모 (선택)";
    el("Prompt").textContent=r.name+" "+side(r)+" "+period(r)+(log?" 마감을 해제합니다.":" 상세와 차액을 확인하고 이 기간의 전표를 잠급니다.");
    const info=[r.name+" · "+side(r)+"　"+period(r)];
    if(r.ledger!=null)info.push("정산서 상품 "+won(r.goods)+"　배송비 "+won(r.shipping)+" / ERP 배송비 "+won(r.ledgerShipping)+"　별도 수수료 "+won(r.fee));
    if(log)info.push(r.reason||"메모 없음");
    else{
      info.push(...r.issues,...r.notes);
      const count=r.rows.filter(isClosingDraft).length;
      const filter=el("Filter");
      let drafts=filter.querySelector('option[value="drafts"]');
      if(!drafts){
        drafts=document.createElement("option");
        drafts.value="drafts";
        filter.append(drafts);
      }
      drafts.hidden=drafts.disabled=!count;
      drafts.textContent="미확정 전표 "+count+"행";
      if(count)info.push("미확정 전표 "+count+"행 · 대조 결과에서 미확정 전표를 골라 전표번호를 확인하세요. 거래처원장 초안에서 확정 또는 폐기 후 다시 대조하세요.");
      page=0;details();
    }
    el("Info").textContent=info.join("\n");
    update();
  }
  function paint(){
    if(!records.length)return;
    const append=table(el("List"),log?["거래처 · 구분","정산기간","마감 금액","처리자 · 한국 시간","상태","사유"]:
      ["거래처 · 구분","정산기간","발주모아","ERP","차액","검증 결과"]);
    records.forEach((entry,i)=>{
      const r=log?entry.payload:entry;
      const button=document.createElement("button");
      button.textContent=r.name||"거래처 확인";
      button.onclick=()=>select(i);
      const common=[[button,side(r)+" · "+(r.code||"미등록")],period(r),won(r.total)];
      const state=log?(entry.active?"마감 완료":entry.operation==="settlement_reopen"?"해제":"과거 마감"):
        r.issues.length?"마감 보류":r.notes.length?"확인 필요":"일치";
      const row=append([...common,...(log?[[entry.actor+"번",entry.at],state,r.reason||"—"]:
        [won(r.ledger),won(r.diff),state])]);
      if(!log)row.lastChild.className=r.issues.length?"block":r.notes.length?"":"pass";
      row.onclick=e=>{if(e.target!==button)select(i);};
    });
    select(log?0:closingSelection(records,selection));
  }
  async function upload(apply){
    const headers={"Content-Type":"application/octet-stream","X-Workhub-ERP":"1",
      "X-Workhub-Actor":String(db.actor),"X-Workhub-Closing":apply?"apply":"preview"};
    if(apply){
      headers["X-Workhub-Review"]=value().version;
      headers["X-Workhub-Index"]=String(current);
      headers["X-Workhub-Reason"]=encodeURIComponent(reason.value.trim());
    }
    const res=await fetch("/api/erp/balju",{method:"POST",headers,body:source,redirect:"error"});
    const data=await res.json();
    if(!res.ok)throw Error(data.error||"정산서를 확인하세요.");
    return data;
  }
  async function run(history=false,apply=false){
    if(busy)return;
    busy=true;
    if(!apply)clear();
    dialog.querySelector("section").inert=true;
    el("Close").disabled=true;
    update();
    el("Notice").textContent="처리 중…";
    let outcome="";
    try{
      if(apply){
        if(log)await api({op:"reopen_period",actor:db.actor,closed:records[current].id,reason:reason.value.trim()});
        else await upload(true);
        outcome=log?"마감을 해제했습니다.":"선택한 거래처를 마감했습니다.";
        clear();
        history=true;
      }
      log=history;
      records=log?await api({op:"closing_history",actor:db.actor}):await upload(false);
      if(log)db.finance.closedPeriods=activeClosingPeriods(records);
      el("Notice").textContent="";
      el("Status").textContent=outcome+" "+(log?"마감·해제 이력 "+records.length+"건 · 거래처를 선택해 내역을 확인하세요.":
        source.name+" · 정산서 "+records.length+"건 · 차액은 발주모아에서 ERP를 뺀 금액입니다.")+(canWrite?"":" · 조회 전용");
      paint();
    }catch(e){
      clear();
      el("Notice").textContent=outcome+" "+e.message+(apply?" 마감 이력을 먼저 확인하세요.":"");
    }finally{
      dialog.querySelector("section").inert=false;
      busy=el("Close").disabled=false;
      update();
    }
  }
  file.onchange=()=>{selection=null;source=file.files[0];if(source)run();else clear();};
  el("History").onclick=()=>run(true);
  el("Review").onclick=()=>run();
  el("Query").oninput=el("Filter").onchange=()=>{page=0;details();};
  el("Prev").onclick=()=>{page--;details();};
  el("Next").onclick=()=>{page++;details();};
  consent.onchange=reason.oninput=update;
  save.onclick=()=>{if(!save.disabled)run(log,true);};
  el("Close").onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  dialog.onclose=()=>{file.value="";source=null;clear();};
  clear();
  el("Status").textContent="정산서 XLSX 또는 일괄 ZIP을 선택하세요. 거래처별 마감은 파일의 정산기간을 따릅니다.";
  dialog.showModal();
  if(source)run();
}
