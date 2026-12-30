import {markAmount,bookingReviewAmount} from "./amounts.js";
import {openTrades} from "./bank.js";
import {reminders} from "./collections.js";

const $=id=>document.getElementById(id);
const fmt=n=>n.toLocaleString("ko-KR");
const won=n=>fmt(n)+"원";
const days=(a,b)=>(Date.parse(a)-Date.parse(b))/86400000;
const side=r=>r.kind==="sale"?"미수":"미지급";
const dateLabel=d=>d||"미설정";

export const kstDate = () => new Date(Date.now()+32400000).toISOString().slice(0,10);

export function plannedDateIssue(date,today){
  if(date.validity.badInput)return "예정일자의 연도와 월, 일을 확인하세요.";
  if(!date.value)return "예정일자를 입력하세요.";
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date.value))return "예정일자의 연도는 네 자리로 입력하세요.";
  if(date.value<today)return "예정일자는 "+today+"부터 입력할 수 있습니다.";
  return "";
}

export function dueBand(gap){
  if(gap===null)return "unset";
  if(gap<0)return gap>=-30?"late1":gap>=-60?"late2":gap>=-90?"late3":"late4";
  return !gap?"today":gap<=7?"soon":gap<=30?"month":"later";
}

export function needsReview(plan,remaining,draft){
  return plan?.amount>0&&(plan.remaining!==remaining||BigInt(plan.pending)!==draft);
}

export function schedule(db){
  const today=db.asOf.slice(0,10);
  const {entries,terms,plans=[]}=db.finance;
  const latest=new Map(plans.map(p=>[p.entry_id,p]));
  const trades=reminders(openTrades(entries,today),terms,today);
  return trades.map(r=>{
    const gap=r.due?days(r.due,today):null;
    const plan=latest.get(r.id);
    const reviewBlocked=bookingReviewAmount(r)===null;
    const changed=reviewBlocked||needsReview(plan,r.remaining,r.draft);
    const status=!plan?.amount?"none":changed?"check":plan.planned_on<today?"missed":
      plan.planned_on===today?"today":"next";
    return {...r,gap,band:dueBand(gap),plan,status,reviewBlocked,
      promised:changed?0n:BigInt(plan?.amount||0)};
  });
}

export function filterSchedule(trades,{side="",age=0,due="",plan="",query=""}={}){
  const q=query.trim().toUpperCase();
  return trades.filter(r=>(!side||r.kind===side)&&(!Number(age)||r.age>=Number(age))&&
    (!due||(due==="alert"?r.gap!==null&&r.gap<=7:due==="late"?r.state==="late":r.band===due))&&
    (!plan||(plan==="active"?r.promised>0n:r.status===plan))&&
    (!q||[r.reference,r.party,r.party_code,r.balju_order,r.balju_line,r.plan?.amount?r.plan.note:null]
      .some(v=>v?.toUpperCase().includes(q))));
}

export function comparePlans(a,b,sort){
  if(sort==="party"){
    const party=a.party.localeCompare(b.party,"ko")||a.party_code.localeCompare(b.party_code,"ko");
    if(party)return party;
  }
  const key=r=>!sort&&r.status==="check"?"0000":r.plan?.planned_on||"9999";
  return key(a).localeCompare(key(b));
}

export function summarize(trades){
  const sideTotal=()=>({total:0n,late:0n,today:0n,soon:0n,month:0n,later:0n,unset:0n,
                       promised:0n,missed:0n,check:0,count:0});
  const result={sale:sideTotal(),purchase:sideTotal()};
  for(const r of trades){
    const s=result[r.kind],value=BigInt(r.remaining);
    s.count++;
    s.total+=value;
    s[r.state==="late"?"late":r.band]+=value;
    s.promised+=r.promised;
    if(r.status==="missed")s.missed+=r.promised;
    if(r.status==="check")s.check++;
  }
  return result;
}

export function grouped(trades,view){
  const buckets=new Map();
  for(const r of trades){
    const key=view==="party"?r.party_id:r.due;
    if(!buckets.has(key))buckets.set(key,[]);
    buckets.get(key).push(r);
  }
  return [...buckets].map(([key,rows])=>({key,first:rows[0],count:rows.length,...summarize(rows)}))
    .sort((a,b)=>{
      if(view==="date")return (a.key||"9999-12-32").localeCompare(b.key||"9999-12-32");
      const diff=b.sale.late+b.purchase.late-a.sale.late-a.purchase.late;
      return diff>0n?1:diff<0n?-1:a.first.party.localeCompare(b.first.party,"ko")||
        a.first.party_code.localeCompare(b.first.party_code);
    });
}

function node(parent,tag,label=""){
  const n=document.createElement(tag);
  n.textContent=label;
  parent.append(n);
  return n;
}
function grid(parent,headings){
  parent.replaceChildren();
  const frame=node(parent,"div");
  frame.className="baljuScroll";
  const table=node(frame,"table"),head=table.createTHead().insertRow(),body=table.createTBody();
  headings.forEach(h=>node(head,"th",h));
  return fields=>{
    const tr=body.insertRow();
    return fields.map((v,i)=>{
      const td=tr.insertCell();
      td.dataset.label=headings[i];
      if(["미수","연체 미수","7일 내 수금","미지급","연체 미지급","7일 내 지급","수금 대상","지급 대상",
        "미결 잔액","예정 금액","초안","배정 가능"].includes(headings[i]))markAmount(td,v);
      if(Array.isArray(v)){
        td.textContent=v[0];
        if(v[1])node(td,"small",v[1]);
      }else td.textContent=v;
      return td;
    });
  };
}

const reviewWarning="발주모아 기장 전 검토액 확인 필요";
const statusLabel={none:"미등록",check:"잔액 재확인",today:"오늘 예정",next:"예정",missed:"예정일 경과"};

// Mark only the amount input and known currency fields. Book names, codes and
// notes can themselves contain numbers or currency-like text.
export function bindPlanInput(input){
  const display=()=>{
    if(/^-?\d{4,12}$/.test(input.value))input.value=input.value.replace(/\B(?=(\d{3})+(?!\d))/g,",");
  };
  input.onblur=display;
  input.onfocus=()=>{
    if(!input.readOnly&&/^-?\d{1,3}(?:,\d{3}){1,3}$/.test(input.value)){
      input.value=input.value.replaceAll(",","");
      // Replacing the formatted string collapses the selection at its end.
      input.select();
    }
  };
  display();
}

export function markPlanInput(input){
  const raw=input.value.trim();
  const signed=raw.length<=16&&/^-?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw);
  markAmount(input,signed&&!input.disabled?raw:null);
}

export function planMoney(value){
  const n=BigInt(value),span=markAmount(document.createElement("span"),n);
  span.textContent=won(n);
  return span;
}

export function appendPlanPreview(target,check,fullLabel){
  if(check.left)target.append("예정 ",planMoney(check.amount)," · 일정 미지정 ",planMoney(check.left));
  else node(target,"strong",fullLabel+" ").append(planMoney(check.amount));
}

export function planAmountReview(value,limit,label="초안을 제외한 배정 가능 금액"){
  const text=String(value).trim(),digits=text.replaceAll(",","");
  if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)||digits.length>12||!Number(digits))
    return {error:"예정 금액을 1원 이상의 정수로 입력하세요. 쉼표는 세 자리씩 구분하세요."};
  const amount=Number(digits),left=Number(limit)-amount;
  if(left<0)return {error:label+" 이내로 입력하세요. "+won(-left)+" 초과했습니다."};
  return {amount,left};
}

// Enter moves through the displayed fields. Only an explicit button action
// applies the proposal or writes a schedule to a posted entry.
export function planEnter(e,fields,apply,review){
  if(e.key!=="Enter"||e.isComposing||e.keyCode===229||e.defaultPrevented)return;
  if(e.repeat||e.ctrlKey||e.altKey||e.shiftKey||e.metaKey||e.getModifierState?.("AltGraph")){
    e.preventDefault();
    return;
  }
  const {planned,amount,note}=fields;
  if(![planned,amount,note].includes(e.target))return;
  e.preventDefault();
  const {dateIssue,error}=review();
  if(!planned.disabled&&dateIssue)return planned.focus();
  if(!amount.disabled&&(error||e.target===planned&&!amount.readOnly))return amount.focus();
  if(e.target!==note||!note.value.trim())return note.focus();
  if(!apply.disabled)apply.focus();
}

// Re-read the selected order line. Equal rounded totals can hide a changed review amount.
export function planSourceCurrent(before,after,source){
  if(!source?.id||source.reviewBlocked||!after||after.actor!==before.actor||
     !after.permissions?.includes("erp_finance_view")||!after.permissions.includes("erp_finance_write"))return false;
  for(const snapshot of [before,after]){
    if(snapshot.finance?.entries?.filter(e=>e.id===source.id).length!==1||
       snapshot.finance.plans?.filter(p=>p.entry_id===source.id).length>1)return false;
  }
  const current=schedule(after).find(e=>e.id===source.id);
  return !!current&&!current.reviewBlocked&&
    ["qty","unit","amount","fee"].every(key=>current.original_booking?.[key]===source.original_booking?.[key])&&
    ["revision","amount","planned_on","remaining","pending"].every(
    key=>current.plan?.[key]===source.plan?.[key])&&
    ["kind","trade_date","reference","party_id","party_code","sku_id","price","quantity","tax","gross",
      "remaining","draft","due","balju_order","balju_line","balju_link","booking_batch","reviewed_amount",
      "reviewed_freight","combined_approved","exclusive_delivery","cost_type","movement_id"]
      .every(key=>current[key]===source[key]);
}

// One request per editor. A lost reply may follow a committed schedule.
export function planWriter(api,preflight){
  let pending;
  const write=async data=>{
    if(pending&&JSON.stringify(pending)!==JSON.stringify(data))
      throw new Error("저장 결과를 확인하지 못한 일정입니다. 입력을 원래대로 되돌리거나 닫고 새로고침하세요.");
    // A failed read has not written anything. An uncertain write may already
    // have changed the plan, so allow the original idempotent retry.
    if(!pending&&preflight)await preflight();
    try{
      const result=await api(data);
      if(result?.duplicate===true)return "이미 처리된 일정입니다. 최신 내역을 확인하세요.";
      if(result?.saved===true)return data.amount?"일정 저장 완료":"일정 해제 완료";
    }catch(err){
      if(!(err instanceof TypeError||err instanceof SyntaxError))throw err;
    }
    pending=data;
    throw new Error("일정 저장 결과를 확인하지 못했습니다. 연결이 복구되면 같은 내용으로 다시 시도하거나 닫고 새로고침하세요.");
  };
  // An unchanged retry can confirm yesterday's successful write after midnight.
  // The exact payload check above still applies before any network request.
  write.minimumDate=(today=kstDate())=>pending?.planned&&pending.planned<today?pending.planned:today;
  return write;
}

export function planEditor(db,entry,api,after){
  const dialog=$("planDialog"),form=$("planForm"),f=form.elements,save=$("planSave"),close=$("planClose");
  const error=$("planError"),history=$("planHistory"),today=kstDate();
  const r=schedule(db).find(t=>t.id===entry.id);
  const plan=db.finance.plans?.find(p=>p.entry_id===entry.id);
  const active=Boolean(plan?.amount);
  const writable=Boolean(r&&!r.reviewBlocked&&db.permissions.includes("erp_finance_write")&&(r.free>0n||active));
  const title=entry.kind==="sale"?"수금 약속":"지급 예정";
  $("planTitle").textContent=title+" · "+entry.reference;
  const info=$("planInfo");
  info.textContent=entry.party+" · "+entry.party_code;
  if(r){
    info.append("　약정 결제일 "+dateLabel(r.due)+"　미결 ",planMoney(r.remaining),"　초안 ",planMoney(r.draft));
    if(!r.reviewBlocked)info.append("　배정 가능 ",planMoney(r.free>0n?r.free:0n));
    if(r.reviewBlocked){
      node(info,"strong","　"+reviewWarning+" · 이력 조회만 가능").className="baljuWarning";
      node(info,"small",[r.balju_order,r.balju_line].filter(Boolean).join(" · "));
    }else if(r.status==="check")info.append("　잔액 변경 · 일정 재확인 필요");
  }else info.append("　종료된 전표 · 이력 조회");
  const token=Symbol();
  dialog.planRequest=token;
  const submit=planWriter(api,r?.balju_line?async()=>{
    let fresh;
    try{fresh=await api();}
    catch{throw new Error("원전표를 조회하지 못했습니다. 다시 시도하세요.");}
    if(!planSourceCurrent(db,fresh,r)){
      const changed=new Error("원전표 또는 일정이 변경되었습니다. 새로고침 후 다시 확인하세요.");
      changed.changedEntry=entry.id;
      throw changed;
    }
  }:null);
  let busy=false,request,refreshOnClose=false;
  error.tabIndex=-1;
  function requireRefresh(message){
    refreshOnClose=true;
    close.textContent="닫고 새로고침";
    error.textContent=message;
  }
  form.reset();
  form.hidden=save.hidden=!writable;
  close.disabled=false;
  save.disabled=true;
  error.textContent="";
  history.textContent="이력을 확인하고 있습니다.";
  f.mode.options[0].disabled=!r||r.free<=0n;
  f.mode.options[1].disabled=!active;
  f.mode.value=r&&r.free>0n?"set":"remove";
  // Check date, then amount, then note on both Enter and button submission.
  form.setAttribute("novalidate","");
  f.planned.max="9999-12-31";
  f.planned.setAttribute("aria-describedby","planPreview");
  f.planned.value=active&&plan.planned_on>=today?plan.planned_on:r?.due>=today?r.due:today;
  f.amount.value=r&&r.free>0n?String(active&&BigInt(plan.amount)<=r.free?plan.amount:r.free):"";
  bindPlanInput(f.amount);
  const preview=$("planPreview"),full=$("planFull");
  function review(){
    const removing=f.mode.value==="remove";
    const floor=submit.minimumDate();
    if(f.planned.min!==floor)f.planned.min=floor;
    const dateIssue=removing?"":plannedDateIssue(f.planned,floor);
    f.planned.setAttribute("aria-invalid",String(!!dateIssue));
    const check=removing?{amount:0}:planAmountReview(f.amount.value,r?.free??0n);
    markPlanInput(f.amount);
    preview.replaceChildren();
    if(active)preview.append("현재 일정 "+plan.planned_on+" · ",planMoney(plan.amount)," / ");
    if(removing)preview.append("저장하면 일정만 해제됩니다.");
    else if(dateIssue||check.error)preview.append(dateIssue||check.error);
    else appendPlanPreview(preview,check,"배정 가능 전액");
    f.amount.setAttribute("aria-invalid",String(!!check.error));
    full.hidden=!writable||removing||check.left===0;
    return {...check,dateIssue};
  }
  f.planned.oninput=f.amount.oninput=review;
  const missingNote="확인 내용 또는 해제 사유가 필요합니다.";
  f.note.oninput=()=>{if(error.textContent===missingNote)error.textContent="";};
  dialog.onkeydown=e=>planEnter(e,f,save,()=>{
    const check=review();
    if(!check.dateIssue&&!check.error&&e.target===f.note&&!f.note.value.trim()&&!save.disabled)
      error.textContent=missingNote;
    return check;
  });
  full.onclick=()=>{
    if(!writable||busy||f.mode.value!=="set"||r.free<=0n)return;
    f.amount.value=String(r.free);
    review();
    f.amount.focus();
  };
  function change(){
    const removing=f.mode.value==="remove";
    f.planned.disabled=f.amount.disabled=removing;
    save.textContent=removing?"일정 해제":"일정 저장";
    review();
  }
  f.mode.onchange=change;change();
  close.onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  dialog.onclose=()=>{
    if(dialog.planRequest!==token)return;
    dialog.planRequest=null;
    close.textContent="닫기";
    form.reset();history.replaceChildren();
    $("planInfo").textContent=$("planTitle").textContent=error.textContent="";
    preview.textContent="";
    f.amount.onfocus=f.amount.onblur=null;
    dialog.onkeydown=form.onsubmit=f.mode.onchange=f.planned.oninput=f.amount.oninput=f.note.oninput=full.onclick=null;
    if(refreshOnClose)after("최신 일정과 잔액을 확인하세요.");
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    if(busy||!writable||save.disabled)return;
    const remove=f.mode.value==="remove";
    const {amount,error:invalid,dateIssue}=review();
    if(dateIssue){f.planned.focus();return;}
    if(invalid){f.amount.focus();return;}
    if(!f.note.value.trim()){error.textContent=missingNote;f.note.focus();return;}
    if(!f.note.reportValidity())return;
    request??=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,"0")).join("");
    const data={op:"collection_plan",actor:db.actor,request,entry:entry.id,revision:plan?.revision||0,
      remaining:r.remaining,pending:Number(r.draft),amount,
      planned:remove?"":f.planned.value,note:f.note.value.trim()};
    busy=save.disabled=close.disabled=form.inert=true;
    let message,stale=false;
    try{
      message=await submit(data);
      refreshOnClose=false;
      dialog.close();
    }catch(e){
      stale=e.changedEntry===entry.id;
      requireRefresh(e.message);
      error.focus();
      return;
    }finally{
      busy=close.disabled=form.inert=false;
      save.disabled=stale;
    }
    await after(message);
  };
  dialog.showModal();
  api({op:"plan_history",actor:db.actor,entry:entry.id}).then(rows=>{
    if(dialog.planRequest!==token||!dialog.open)return;
    if(!Array.isArray(rows))throw new TypeError();
    history.replaceChildren();
    if(!rows.length)history.textContent="등록 이력이 없습니다.";
    for(const item of rows){
      const line=node(history,"div");
      const title=node(line,"strong",item.amount?item.planned_on+" · ":"일정 해제");
      if(item.amount)title.append(planMoney(item.amount));
      node(line,"small",item.recorded+" · 담당자 #"+item.actor);
      node(line,"div",item.note);
    }
    if((rows[0]?.revision||0)!==(plan?.revision||0)){
      requireRefresh("다른 담당자가 일정을 수정했습니다. 새로고침 후 다시 확인하세요.");
    }else save.disabled=!writable;
  }).catch(e=>{
    if(dialog.planRequest!==token||!dialog.open)return;
    history.replaceChildren();
    requireRefresh(e instanceof TypeError||e instanceof SyntaxError?
      "일정 이력을 불러오지 못했습니다. 닫고 새로고침한 뒤 다시 확인하세요.":e.message);
  });
}

export function outstanding(getDb,focus,api,refresh,alerts=false){
  const dialog=$("openDialog"),q=$("openSearch"),sideFilter=$("openSide"),age=$("openAge"),
    due=$("openDue"),plan=$("openPlan"),rows=$("openRows"),back=$("openBack"),msg=$("openMessage");
  const tabs=[...$("openNav").querySelectorAll("button")];
  const sort=$("openSort");
  let view="trade",scope=null,trades=schedule(getDb()),busy=false;
  function reset(){
    q.value=sideFilter.value=due.value=plan.value=sort.value="";age.value="0";scope=null;
  }
  function draw(){
    const db=getDb();
    const base=filterSchedule(trades,{side:sideFilter.value,age:age.value,
      plan:plan.value,query:q.value}).filter(r=>!scope||r[scope.field]===scope.key);
    const filtered=filterSchedule(base,{due:due.value});
    const totals=summarize(filtered),{sale,purchase}=summarize(base);
    rows.dataset.view=view;
    sort.hidden=view!=="plan";
    const total=$("openTotal");
    total.replaceChildren();
    node(total,"span",db.asOf.slice(0,10)+" 기준　"+filtered.length+"건");
    markAmount(node(total,"span","미수 "+won(totals.sale.total)),totals.sale.total);
    markAmount(node(total,"span","미지급 "+won(totals.purchase.total)),totals.purchase.total);
    const summary=$("openSummary");
    summary.replaceChildren();
    for(const [name,key] of [["연체","late"],["오늘","today"],["1~7일","soon"],["8~30일","month"],["31일 이후","later"],["미설정","unset"]]){
      const button=node(summary,"button");
      button.className=key==="late"?"overdue":"";
      button.setAttribute("aria-pressed",String(key===due.value));
      node(button,"strong",name);
      markAmount(node(button,"span","미수 "+fmt(sale[key])),sale[key]);
      markAmount(node(button,"span","미지급 "+fmt(purchase[key])),purchase[key]);
      button.onclick=()=>{due.value=due.value===key?"":key;draw();};
    }
    for(const tab of tabs){
      tab.classList.toggle("active",tab.dataset.openView===view);
      tab.setAttribute("aria-pressed",String(tab.dataset.openView===view));
    }
    back.hidden=!scope;
    back.textContent=scope?"← "+scope.label+" · 목록으로":"";
    const note=$("openNote");
    note.textContent="단위 원 · 연체는 약정 결제일 다음 날부터 계산합니다. 초안은 배정 가능액에서만 차감합니다.";
    if(view==="plan"){
      const amount=s=>won(s.promised)+(s.missed?" (예정일 경과 "+won(s.missed)+")":"");
      const review=filtered.some(r=>r.reviewBlocked&&r.plan?.amount)?"잔액·검토액 재확인 ":"잔액 재확인 ";
      note.textContent="등록한 수금 약속 "+amount(totals.sale)+" · 지급 예정 "+amount(totals.purchase)+
        "　"+review+(totals.sale.check+totals.purchase.check)+"건은 예정액 합계에서 제외합니다. 상단은 약정 결제일 기준입니다.";
    }
    if(!filtered.length){rows.textContent="조건에 맞는 미결 전표가 없습니다.";return;}
    if(view==="party"||view==="date"){
      const byParty=view==="party";
      const append=grid(rows,byParty?["거래처 · 코드","미수","연체 미수","7일 내 수금","미지급","연체 미지급","7일 내 지급"]:
        ["약정 결제일","상태","미수 건수","수금 대상","미지급 건수","지급 대상"]);
      for(const group of grouped(filtered,view)){
        const {first,sale:s,purchase:p}=group;
        const cells=append(byParty?["",fmt(s.total),fmt(s.late),fmt(s.today+s.soon),fmt(p.total),fmt(p.late),fmt(p.today+p.soon)]:
          ["",first.note,s.count,fmt(s.total),p.count,fmt(p.total)]);
        const label=byParty?first.party:dateLabel(first.due);
        node(cells[0],"button",label).onclick=()=>{
          scope={field:byParty?"party_id":"due",label,key:group.key,view};
          view="trade";draw();
        };
        if(byParty){
          node(cells[0],"small",first.party_code+" · "+group.count+"건");
          if(s.late)cells[2].className="low";
          if(p.late)cells[5].className="low";
        }else if(first.state==="late")cells[1].className="low";
      }
      return;
    }
    const planning=view==="plan";
    const append=grid(rows,planning?["거래처 · 전표","구분","약정 결제일","미결 잔액","예정일","예정 금액","처리 상태","일정 관리"]:
      ["거래일","약정 결제일","거래처","구분","미결 잔액","초안","배정 가능","원전표"]);
    filtered.sort((a,b)=>planning?comparePlans(a,b,sort.value):(a.due||"9999").localeCompare(b.due||"9999"));
    for(const r of filtered){
      const balance=fmt(r.remaining);
      if(planning){
        const cells=append([[r.party,r.party_code+" · "+r.reference],side(r),[dateLabel(r.due),r.note],
          balance,r.plan?.planned_on||"—",r.plan?.amount?fmt(r.plan.amount):"—",
          [r.reviewBlocked?reviewWarning:statusLabel[r.status],r.plan?.amount?r.plan.note:""],""]);
        if(r.reviewBlocked||["check","missed"].includes(r.status))cells[6].className="low";
        const write=!r.reviewBlocked&&db.permissions.includes("erp_finance_write");
        node(cells[7],"button",write&&(r.free>0n||r.plan?.amount)?"일정 관리":"이력 보기").onclick=()=>planEditor(db,r,api,reload);
      }else{
        const cells=append([[r.trade_date,r.age+"일 경과"],[dateLabel(r.due),r.note],[r.party,r.party_code],side(r),
          balance,fmt(r.draft),r.reviewBlocked?"배정 보류":r.free<0n?"초안 초과":fmt(r.free),""]);
        if(r.state==="late")cells[1].className="low";
        node(cells[7],"button",r.reference).onclick=()=>{dialog.close();focus(r.id);};
        if(r.reviewBlocked)node(cells[7],"small",reviewWarning).className="low";
        else if(r.plan?.amount)node(cells[7],"small",r.status==="check"?"잔액 재확인":"예정 "+r.plan.planned_on);
      }
    }
  }
  async function reload(message=""){
    if(busy)return;
    busy=dialog.inert=true;
    try{
      if(!await refresh())throw Error("새로고침이 필요합니다.");
      trades=schedule(getDb());draw();msg.textContent=message||"조회 완료";
    }catch(e){msg.textContent=message+" "+e.message;}
    finally{busy=dialog.inert=false;}
  }
  reset();
  if(alerts){sideFilter.value=alerts;due.value="alert";}
  for(const tab of tabs)tab.onclick=()=>{scope=null;view=tab.dataset.openView;draw();};
  back.onclick=()=>{view=scope.view;scope=null;draw();};
  $("openReset").onclick=()=>{reset();draw();};
  q.oninput=sideFilter.onchange=age.onchange=due.onchange=plan.onchange=sort.onchange=draw;
  $("openRefresh").onclick=()=>reload();
  $("openClose").onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  dialog.onclose=()=>{
    reset();
    for(const id of ["openSummary","openRows","openTotal","openMessage","openBack","openNote"])$(id).replaceChildren();
    tabs.forEach(t=>t.onclick=null);
    q.oninput=sideFilter.onchange=age.onchange=due.onchange=plan.onchange=sort.onchange=back.onclick=null;
    $("openRefresh").onclick=$("openReset").onclick=dialog.onclose=dialog.oncancel=null;
  };
  draw();dialog.showModal();
}
