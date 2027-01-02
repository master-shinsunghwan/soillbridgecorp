import {downloadStockSheet as downloadSheet} from "./stock.js";
import {arrangePrintRows,baljuIdentityMatcher,bindSearchInput,ledgerMatcher,lookupOrder} from "./desktop.js";

import {highlightWon,markAmount} from "./amounts.js";

const statementAmounts=new Set(["단가","공급가액","세액","합계","수금액","현재 미수","수금·차감","청구 잔액"]);
// Only explicit metadata identifies a charge. An empty SKU and a memo are not evidence.
function statementCharge(source){
  return source?.cost_type==="shipping"?"택배비":source?.cost_type==="fee"?"수수료":"";
}

function statementKind(charge,kind,credit="반품"){
  if(charge)return charge+(kind==="sale"?" 매출":" 감액");
  return kind==="sale"?"매출":credit;
}

function statementCell(td,label,value){
  td.dataset.label=label;
  if(statementAmounts.has(label))markAmount(td,value);
  if(label==="구분"){
    const tone=value==="매출"||String(value).endsWith(" 매출")?"sale":
      value==="반품"||value==="반입"||String(value).endsWith(" 감액")?"return":value==="수금"||value==="입금"?"income":"";
    if(tone){
      td.replaceChildren();
      add(td,"span",value).dataset.tradeTone=tone;
    }
  }
}

function colorTotals(node){
  node.innerHTML=highlightWon(node.innerHTML);
  return node;
}

const fmt=n=>n.toLocaleString("ko-KR");
function previewFrame(title,review){
  const dialog=document.getElementById("reportDialog");
  dialog.replaceChildren();
  dialog.toggleAttribute("data-statement-review",review);
  const heading=add(dialog,"h2",title);
  heading.id="reportTitle";
  const content=add(dialog,"section");
  const actions=add(dialog,"div");
  actions.className="buttons";
  add(actions,"button","닫기").onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.replaceChildren();
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
  return {dialog,actions,content,add};
}

function statementWarning(sale){
  const {content}=previewFrame("거래명세서 확인 필요",true);
  add(content,"strong",sale.reference);
  add(content,"p",statementIssue).setAttribute("role","alert");
}

function preview(title,caption,headers,rows,total,note){
  const frame=previewFrame(title,headers.includes("전표번호")&&headers.includes("공급가액"));
  const {content}=frame;
  add(content,"strong",caption);
  add(content,"p",note);
  const table=add(content,"table");
  const head=add(add(table,"thead"),"tr");
  headers.forEach(h=>add(head,"th",h));
  const body=add(table,"tbody");
  for(const row of rows){
    const tr=add(body,"tr");
    row.forEach((value,i)=>{
      const numeric=typeof value==="number"||typeof value==="bigint";
      const td=add(tr,"td",numeric?fmt(value):value);
      statementCell(td,headers[i],value);
      if(numeric)td.className="num";
    });
  }
  if(!rows.length)add(content,"p","등록된 품목이 없습니다.");
  colorTotals(add(content,"h3",total));
  return frame;
}

// A saved revision only preserves the original statement lines, not current receivables.
export function statementOptions(sale,lines,entries,archived){
  if(archived||sale.kind!=="sale"||sale.state!=="posted"||sale.reversal_id)return {};
  const pending=entries.some(r=>r.target_id===sale.id&&r.state==="draft");
  const netQty=lines.reduce((n,r)=>n+(r.kind==="sale"?1:-1)*r.quantity,0);
  const gross=lines.reduce((n,r)=>n+(r.kind==="sale"?1n:-1n)*BigInt(r.gross),0n);
  const billable=!pending&&Number.isSafeInteger(sale.remaining)&&sale.remaining>0&&BigInt(sale.remaining)<=gross;
  // Include only this sale's posted cash allocations. A reduced balance may also reflect returns or credits.
  const payments=pending||!sale.id||!sale.party_id?[]:entries.filter(r=>r.kind==="receipt"&&
    r.target_id===sale.id&&r.party_id===sale.party_id&&r.state==="posted"&&!r.reversal_id&&
    r.book_id&&Number.isSafeInteger(r.gross)&&r.gross>0)
    .sort((a,b)=>a.price_order-b.price_order)
    .map(r=>[r.trade_date,r.reference,r.settlement_group&&r.settlement_count!==1?"전표 수금 배정":r.receipt_group?"일괄 수금 배정":"수금",r.gross]);
  const received=payments.reduce((sum,p)=>sum+BigInt(p[3]),0n);
  const reconciled=!pending&&sale.id&&sale.party_id&&Number.isSafeInteger(sale.remaining)&&
    sale.remaining>=0&&received+BigInt(sale.remaining)===gross;
  return {
    ...(reconciled?{balance:{received,remaining:sale.remaining}}:{}),
    ...(payments.length?{payments}:{}),
    bill:billable?sale.remaining:null,
    logistics:!pending&&sale.sku_id&&!sale.cost_type&&netQty>0?netQty:null
  };
}

function add(parent,tag,value){
  const el=document.createElement(tag);
  if(value!=null)el.textContent=value;
  parent.append(el);
  return el;
}

const formTitles={statement:"거래명세서",bill:"청구서",dispatch:"출고지시서",delivery:"납품서",receipt:"인수증",paymentProof:"입금표",custom:"사용자정의"};

export function printForms(options,choices,amounts,total){
  const forms=[];
  for(const doc of Object.keys(formTitles)){
    if(doc==="bill"&&!options.bill)continue;
    if(doc==="paymentProof"&&!options.payments?.length)continue;
    if(["dispatch","delivery","receipt","custom"].includes(doc)&&!options.logistics)continue;
    const choice=choices[doc];
    if(!choice||!Number.isInteger(choice.sets)||choice.sets<1||choice.sets>5)continue;
    if(!["buyer","seller","both"].includes(choice.which))continue;
    const priced=doc==="bill"||doc==="paymentProof";
    const title=doc==="custom"?{title:String(choice.title??"").trim().slice(0,40)||formTitles.custom}:{};
    forms.push({doc,...title,sets:choice.sets,which:choice.which,amounts:priced||(doc==="statement"&&amounts),
      total:priced||(doc==="statement"&&total)});
  }
  return forms;
}

// Only the three statement print choices live for the current ERP window.
const statementPreferences=new Map();
export function statementPrintOptions(value){
  return {
    copies:["buyer","seller","both"].includes(value?.copies)?value.copies:"buyer",
    amounts:typeof value?.amounts==="boolean"?value.amounts:true,
    total:typeof value?.total==="boolean"?value.total:true,
    ...(value?.itemLines===true?{itemLines:true}:{}),
    ...(value?.hideQuantity===true?{hideQuantity:true}:{}),
    ...(["codeName","dateName"].includes(value?.billItems)?{billItems:value.billItems}:{})
  };
}
function loadStatementOptions(actor){
  if(actor==null)return statementPrintOptions();
  try{
    const raw=localStorage.getItem("erp.statement.print."+actor);
    if(raw)return statementPrintOptions(JSON.parse(raw));
  }catch{}
  return statementPrintOptions(statementPreferences.get(actor));
}
function saveStatementOptions(actor,options){
  if(actor==null)return;
  const prefs=statementPrintOptions({...loadStatementOptions(actor),...options});
  statementPreferences.set(actor,prefs);
  try{localStorage.setItem("erp.statement.print."+actor,JSON.stringify(prefs));}catch{}
}

// Only restore entry order for a complete manual group. Unrelated selections keep
// the register's existing date order, independent of coincidentally similar numbers.
function originalManualOrder(rows){
  if(rows.length<2||!rows[0].sale.manual_group)return null;
  const ordered=[...rows].sort((a,b)=>a.sale.serial-b.sale.serial);
  const head=ordered[0].sale;
  if(head.id!==head.manual_group||head.manual_count!==rows.length||
     ordered.some(({sale})=>sale.manual_group!==head.id||sale.party_id!==head.party_id||
       sale.trade_date!==head.trade_date||sale.reversal_id))return null;
  return ordered;
}

function statementEntryIndex(entries){
  const index=new Map();
  for(const e of entries)index.set(e.id,index.has(e.id)?null:e);
  return index;
}

// Check only the live lines in the requested scope. Historical tax is authoritative.
function statementSourceIssue(entries,index){
  const totals=new Map();
  for(const e of entries){
    if(e.state!=="posted"||e.reversal_id)continue;
    if(!e.id||index.get(e.id)!==e)return "전표 식별번호";
    if(!e.party_id||!e.party_code)return "거래처";
    if(!Number.isSafeInteger(e.quantity)||e.quantity<=0)return "수량";
    if(!Number.isSafeInteger(e.price)||e.price<=0)return "단가";
    if(!Number.isSafeInteger(e.tax)||e.tax<0)return "세액";
    if(!Number.isSafeInteger(e.gross)||e.quantity*e.price+e.tax!==e.gross)return "합계";
    if(e.cost_type&&(e.kind!=="sale"||!statementCharge(e)||e.sku_id||e.manual_stock_id||e.movement_id||e.quantity!==1))
      return "비용 구분";
    if(e.kind==="sale")continue;
    const sale=index.get(e.target_id);
    if(e.kind!=="sale_return"||sale?.kind!=="sale"||sale.state!=="posted"||sale.reversal_id||
       e.target!=null&&e.target!==sale.reference)return "원전표";
    if(e.party_id!==sale.party_id||e.party_code!==sale.party_code)return "거래처";
    if(e.sku_id!==sale.sku_id)return "품목";
    if(sale.cost_type&&(e.manual_stock_id||e.movement_id))return "비용 구분";
    if(e.price!==sale.price)return "단가";
    if(e.trade_date<sale.trade_date)return "거래일";
    if(e.balju_order&&e.balju_order!==sale.balju_order)return "주문번호";
    if(e.balju_line&&e.balju_line!==sale.balju_line)return "주문행";
    const sum=totals.get(sale)||{quantity:0,tax:0};
    sum.quantity+=e.quantity;
    sum.tax+=e.tax;
    if(sum.quantity>sale.quantity)return "반입 수량";
    if(sum.tax>sale.tax)return "반입 세액";
    totals.set(sale,sum);
  }
  for(const [sale,sum] of totals){
    if(sum.quantity===sale.quantity&&sum.tax!==sale.tax)return "전량 반입 세액";
  }
  return "";
}

function validStatementSources(entries,index){
  return !statementSourceIssue(entries,index);
}

export function journalStatementRows(finance,selection){
  const entries=statementEntryIndex(finance.entries),ids=new Set();
  for(const {id,factor} of selection){
    const row=entries.get(id);
    if(factor!==1||!row||row.state!=="posted"||row.reversal_id||
      !["sale","sale_return"].includes(row.kind))return [];
    const sale=row.kind==="sale"?row:entries.get(row.target_id);
    if(sale?.kind!=="sale"||sale.state!=="posted"||sale.reversal_id||!sale.party_id||
      sale.party_id!==row.party_id)return [];
    ids.add(sale.id);
  }
  if(!ids.size)return [];
  const included=finance.entries.filter(e=>ids.has(e.id)||e.kind==="sale_return"&&ids.has(e.target_id));
  if(!validStatementSources(included,entries))return [];
  const rows=statementRegisterRows({...finance,entries:included});
  return rows.length===ids.size?(originalManualOrder(rows)||rows):[];
}

export function journalArchive({sale,last,sheet}){
  const lines=last?.document?.lines;
  if(sale.kind!=="sale"||sale.state!=="posted"||sale.reversal_id||last?.sale_id!==sale.id||
      !Array.isArray(lines)||lines[0]?.id!==sale.id||lines[0]?.kind!=="sale"||
      lines.slice(1).some(e=>e.kind!=="sale_return"))return null;
  // Never merge a later return or a renamed catalog item into the saved printout.
  const saved=statementSheet(sale,null,[],last);
  const gross=saved.subtotal+saved.tax;
  return {sheet:saved,gross,difference:sheet.subtotal+sheet.tax-gross};
}

function partialVouchers(selected){
  const partial=new Map();
  for(const {sale} of selected){
    if(sale.voucher_ref)partial.set(sale.manual_group,(partial.get(sale.manual_group)||0)+1);
  }
  for(const {sale} of selected){
    if(partial.get(sale.manual_group)===Number(sale.voucher_count))partial.delete(sale.manual_group);
  }
  return partial;
}

export function statementReturnNote(sheet,returns){
  const kind=statementKind(sheet.charge,"sale_return","반입");
  const current="현재 확정 "+kind+" "+returns.length+"건";
  if(!sheet.revision)return current;
  const saved=sheet.lines.filter(e=>e.kind==="sale_return");
  const note="보관 당시 확정 "+kind+" "+saved.length+"건";
  if(sheet.canceled)return note;
  const ids=new Set(returns.map(e=>e.id));
  if(saved.length===returns.length&&saved.every(e=>ids.has(e.id)))return note;
  const difference=saved.reduce((n,e)=>n+BigInt(e.gross),0n)-returns.reduce((n,e)=>n+BigInt(e.gross),0n);
  return note+" · "+current+" · "+kind+" 내역 변경 (현재 합계 − 보관본 "+fmt(difference)+"원)";
}

export function statementLineScope(sale){
  const line=Number(sale.voucher_line),count=Number(sale.voucher_count);
  if(!sale.voucher_ref||!Number.isInteger(count)||count<2)return "";
  return Number.isInteger(line)&&line>=1&&line<=count?
    `전체 ${count}개 중 ${line}번 품목만`:"선택 품목만";
}

// A fee credit reduces the statement but never returns a physical item.
function deductionCounts(total,adjustments=0){
  const returns=total-adjustments;
  return [returns||!adjustments?"반입 "+returns+"건":"",adjustments?"비용 감액 "+adjustments+"건":""].filter(Boolean).join(" · ");
}

// A saved copy does not establish that the customer received a statement.
export function statementArchiveNote(selected){
  let archived=0,added=0,removed=0,addedCosts=0,removedCosts=0;
  for(const {sale,sheet,last} of selected){
    if(!last||sheet.canceled)continue;
    const saved=last.document?.lines;
    if(last.sale_id!==sale.id||saved?.[0]?.id!==sale.id||saved[0].kind!=="sale")
      return "보관본의 원매출을 확인하세요.";
    archived++;
    const prior=new Set(saved.slice(1).map(e=>e.id));
    for(const line of sheet.lines){
      if(line.kind==="sale_return"&&!prior.delete(line.id)){
        added++;
        if(sheet.charge)addedCosts++;
      }
    }
    removed+=prior.size;
    if(sheet.charge)removedCosts+=prior.size;
  }
  if(!archived)return "";
  return `보관 이력 있는 매출 ${archived}건`+(added?` · 보관 후 추가 ${deductionCounts(added,addedCosts)}`:"")+
    (removed?` · 현재 제외된 ${deductionCounts(removed,removedCosts)}`:"")+" · 발행 여부 별도 확인";
}

export function statementPrintScope(selected){
  const partial=statementSelectionNote(selected,"");
  return [partial,statementArchiveNote(selected)].filter(Boolean).join(" · ");
}

export function statementSelectionNote(selected,prefix=" · "){
  const partial=partialVouchers(selected);
  if(!partial.size)return "";
  const {sale}=selected.find(r=>partial.has(r.sale.manual_group));
  const rest=partial.size>1?" 외 "+(partial.size-1)+"건":"";
  return prefix+"일부 품목만 선택 · "+sale.voucher_ref+" 전체 "+sale.voucher_count+"개 중 "+
    partial.get(sale.manual_group)+"개"+rest;
}

// Resolve the checked rows through their posted sources. A return can have a
// different transaction date from the sale on the same statement.
export function journalStatementScope(rows,selection,party="",excludeMatched=false){
  const scoped=party?rows.filter(r=>r.sale.party_id===party):rows;
  const selected=excludeMatched?scoped.filter(r=>r.state!=="보관 일치"):scoped;
  const ids=new Set(selection.map(e=>e.id)),partial=partialVouchers(selected);
  const sources=[],linkedReturns=[];
  for(const {sheet} of selected){
    for(const line of sheet.lines){
      if(ids.has(line.id))sources.push(line);
      else if(line.kind==="sale_return")linkedReturns.push(line);
    }
  }
  const linkedGross=linkedReturns.reduce((sum,line)=>sum+BigInt(line.gross),0n);
  const excludedGross=excludeMatched?scoped.reduce((sum,r)=>r.state==="보관 일치"?
    sum+r.sheet.subtotal+r.sheet.tax:sum,0n):0n;
  // An excluded sale can acquire a new return before printing.
  return {selected,reviewIds:scoped.map(r=>r.sale.id),count:sources.length,focused:sources.length===1?sources[0]:undefined,partial,linkedReturns,linkedGross,
    excluded:scoped.length-selected.length,excludedGross};
}

// Offer an explicit sales-only review only for a clean mix of posted trades.
export function journalSalesOnly(finance,checked){
  const entries=new Map(finance.entries.map(e=>[e.id,e]));
  let purchases=0,returns=0;
  const selection=[];
  for(const item of checked){
    const row=entries.get(item.id);
    if(item.factor!==1||row?.state!=="posted"||row.reversal_id)return null;
    if(row.kind==="purchase")purchases++;
    else if(row.kind==="purchase_return")returns++;
    else if(row.kind==="sale"||row.kind==="sale_return")selection.push(item);
    else return null;
  }
  return selection.length&&(purchases||returns)?{selection,purchases,returns}:null;
}

export function journalStatements(db,selection,api){
  if(!db.permissions.includes("erp_finance_write")||document.querySelector("dialog[open]"))return;
  const mixed=journalSalesOnly(db.finance,selection);
  const checked=mixed?.selection??selection;
  const rows=journalStatementRows(db.finance,checked);
  const dialog=document.createElement("dialog");
  dialog.id="journalStatements";
  dialog.className="ledgerPicker";
  dialog.setAttribute("aria-label","입출내역 거래명세서");
  add(dialog,"h2","거래명세서 출력 확인");
  let salesOnly;
  if(mixed&&rows.length){
    const field=add(dialog,"label");
    salesOnly=add(field,"input");
    salesOnly.type="checkbox";
    salesOnly.name="salesOnly";
    salesOnly.onchange=draw;
    const excluded=[mixed.purchases&&`매입 ${mixed.purchases}건`,mixed.returns&&`반출 ${mixed.returns}건`].filter(Boolean);
    add(field,"span",excluded.join(" · ")+" 제외하고 매출·반입만 확인");
    add(dialog,"small","입출내역의 선택은 그대로 유지됩니다.");
  }
  const parties=new Map(rows.map(({sale})=>[sale.party_id,sale]));
  let party;
  if(parties.size>1){
    const field=add(dialog,"label","출력 매출처");
    party=add(field,"select");
    party.name="printParty";
    add(party,"option","전체 "+parties.size+"곳 · 거래처별로 나눠 출력").value="";
    for(const [id,sale] of parties)add(party,"option",sale.party+" · "+sale.party_code).value=id;
    party.onchange=draw;
  }
  let skip;
  if(rows.some(r=>r.state==="보관 일치")){
    const field=add(dialog,"label");
    skip=add(field,"input");
    skip.type="checkbox";
    skip.name="excludeMatched";
    skip.onchange=draw;
    add(field,"span","매출별 최신 보관본과 일치하는 건 제외");
  }
  const list=add(dialog,"div");
  list.className="pickerList";
  const actions=add(dialog,"div");
  actions.className="buttons";
  function draw(){
    list.replaceChildren();
    actions.replaceChildren();
    list.scrollTop=0;
    if(salesOnly){
      for(const control of [party,skip]){
        if(!control)continue;
        const field=control.parentElement;
        if(!salesOnly.checked)field.remove();
        else if(!field.parentElement)list.before(field);
      }
      if(!salesOnly.checked){
        add(list,"p","매출과 반입만 거래명세서에 반영됩니다. 위 항목을 체크하면 해당 전표로 집계합니다.");
        add(actions,"button","닫기").onclick=()=>dialog.close();
        return;
      }
    }
    const scope=journalStatementScope(rows,checked,party?.value,skip?.checked);
    if(scope.excluded){
      add(list,"p",`보관 일치 ${scope.excluded}건 제외 · 제외 금액 ${fmt(scope.excludedGross)}원 · 외부 발송 여부는 확인하지 않습니다.`);
      if(!scope.selected.length){
        add(list,"p","미리보기 대상이 없습니다. 보관본을 보려면 제외 선택을 해제하세요.");
        add(actions,"button","닫기").onclick=()=>dialog.close();
        return;
      }
    }
    drawJournalStatements(db,dialog,list,actions,scope,api);
  }
  draw();
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

// Key by the original rows so print reordering cannot exchange balances between sheets.
export function journalBalances(selected,entries,groups=[]){
  const linked=new Map(),balances=new Map(),parties=new Map();
  for(const e of entries)if(e.target_id){
    if(!linked.has(e.target_id))linked.set(e.target_id,[]);
    linked.get(e.target_id).push(e);
  }
  const seen=new Set();
  for(const {sale,sheet} of selected){
    if(seen.has(sale.id)||sheet.revision||sheet.canceled)return null;
    seen.add(sale.id);
    const {balance}=statementOptions(sale,sheet.lines,linked.get(sale.id)||[],false);
    if(!balance)return null;
    balances.set(sheet.rows,balance);
    const sum=parties.get(sale.party_id)||{received:0n,remaining:0n};
    sum.received+=balance.received;
    sum.remaining+=BigInt(balance.remaining);
    parties.set(sale.party_id,sum);
  }
  for(const doc of groups){
    const party=doc.partyId;
    if(!parties.has(party))return null;
    balances.set(doc.rows,parties.get(party));
    parties.delete(party);
  }
  return balances;
}

// Keep overrides inside one dialog. A reloaded document is a new source even
// when its id is unchanged. A different preview layout alone is not.
export function statementDateFor(previous,selection,initial=""){
  if(!selection.length)return null;
  if(previous&&previous.initial===initial&&previous.sources.size===selection.length&&
     selection.every(row=>previous.sources.has(row)))return previous;
  return {sources:new Set(selection),initial,value:initial,custom:false};
}

function drawJournalStatements(db,dialog,list,actions,{selected,reviewIds,count,focused,partial,linkedReturns,linkedGross},api){
  const single=originalManualOrder(selected)?.[0].sale.voucher_ref;
  const grouped=groupedStatements(selected);
  // Keep date edits local to this exact selection, including the blank date override.
  const options={review:printReview(db,api,reviewIds),statementDate:statementDateFor(null,selected,focused?.trade_date),
    lineScope:statementPrintScope(selected)};
  if(!selected.length){
    add(list,"p","취소되지 않은 매출·반입 전표만 선택하세요. 원매출과 반입의 거래처·품목·주문행·수량·단가·세액을 다시 확인하세요.");
  }else{
    const {subtotal,tax,gross}=registerTotals(selected);
    add(list,"p",single?`전표 ${single} · ${selected.length}개 품목 · 합계 ${fmt(gross)}원`:
      `대상 전표 ${count}건 · 매출 ${selected.length}건 · 합계 ${fmt(gross)}원`);
    const costs=new Map();
    let returned=0,adjusted=0,returnGross=0n,adjustmentGross=0n;
    for(const {sale,sheet} of selected){
      const amount=BigInt(sale.gross)-sheet.subtotal-sheet.tax;
      if(sheet.charge){
        costs.set(sale.id,sheet.charge);
        adjusted+=sheet.rows.length-1;
        adjustmentGross+=amount;
      }else{
        returned+=sheet.rows.length-1;
        returnGross+=amount;
      }
    }
    const calculation=[];
    if(returned||adjusted){
      calculation.push("매출 "+fmt(gross+returnGross+adjustmentGross)+"원");
      if(returned)calculation.push(`반입 ${returned}건 ${fmt(returnGross)}원`);
      if(adjusted)calculation.push(`비용 감액 ${adjusted}건 ${fmt(adjustmentGross)}원`);
    }
    const deduction=calculation.length?calculation.join(" − ")+" · ":"";
    add(list,"p",deduction+`공급가액 ${fmt(subtotal)}원 · 세액 ${fmt(tax)}원`).dataset.statementAmounts="";
    if(grouped.length>1){
      const details=add(list,"details");
      details.dataset.partyTotals="";
      add(details,"summary",`매출처별 합계 · ${grouped.length}곳`);
      for(const doc of grouped){
        add(details,"p",`${doc.period.code} · ${doc.party} · 매출 ${doc.period.count}건 · 공급가액 ${fmt(doc.subtotal)}원 · 세액 ${fmt(doc.tax)}원 · 합계 ${fmt(doc.subtotal+doc.tax)}원`);
      }
    }
    const archiveNote=statementArchiveNote(selected);
    if(archiveNote)add(list,"p",archiveNote);
    if(focused?.kind==="sale_return"){
      const sale=selected[0].sale;
      add(list,"p",`선택 ${statementKind(costs.get(sale.id),focused.kind,"반입")} ${focused.reference} · ${focused.trade_date} → 원매출 ${sale.reference} · ${sale.trade_date}`);
      add(list,"p","작성일자는 선택한 거래일입니다. 미리보기에서 날짜를 지우면 원매출일을 사용합니다.");
    }
    const noted=new Set();
    for(const {sale} of selected){
      const id=sale.manual_group;
      if(!partial.has(id)||noted.has(id))continue;
      noted.add(id);
      add(list,"p",`${sale.party_code} · 전표 ${sale.voucher_ref} 전체 ${sale.voucher_count}개 중 ${partial.get(id)}개 품목만 선택했습니다.`).className="partialStatement";
    }
    add(list,"p","원매출에 연결된 확정 반입과 비용 감액은 조회 기간 밖의 거래도 한 번씩 반영합니다.");
    if(linkedReturns.length){
      const details=add(list,"details");
      details.dataset.linkedReturns="";
      add(details,"summary",`직접 선택하지 않은 확정 ${deductionCounts(linkedReturns.length,linkedReturns.filter(e=>costs.has(e.target_id)).length)} · 합계에서 ${fmt(linkedGross)}원 차감됨`);
      for(const line of linkedReturns){
        add(details,"p",`${line.trade_date} · ${line.reference} · ${statementKind(costs.get(line.target_id),line.kind,"반입")} · ${fmt(line.gross)}원`);
      }
    }
    if(selected.some(r=>r.last))add(list,"p","이미 보관한 명세서가 있습니다. 아래에서 보관본을 따로 볼 수 있습니다. 하단의 미리보기는 현재 내역입니다.");
    for(const row of selected){
      const {sale,sheet,state}=row;
      const line=add(list,"p",single?`${sale.voucher_line}. ${sheet.rows[0][3]} · ${sale.party} · ${sale.party_code}`:
        `${sale.trade_date} · ${sale.party} · ${sale.party_code} · ${sale.reference}`);
      add(line,"br");
      add(line,"strong",`${state} · ${statementKind(sheet.charge,"sale_return","반입")} ${sheet.rows.length-1}건 · ${fmt(sheet.subtotal+sheet.tax)}원`);
      const archive=journalArchive(row);
      if(archive){
        add(line,"br");
        const {difference,gross}=archive;
        const button=add(line,"button",`보관본 ${archive.sheet.revision}차 보기 · ${fmt(gross)}원`);
        button.type="button";
        button.setAttribute("aria-label",sale.reference+" "+button.textContent);
        button.onclick=()=>printStatement([archive.sheet],{review:printReview(db,api,[sale.id])},db.actor);
        if(difference)add(line,"span",` 현재 금액 ${fmt(difference<0n?-difference:difference)}원 ${difference<0n?"감소":"증가"}`);
      }
    }
    add(list,"p","인쇄 미리보기만 진행합니다. 발행 기록과 외부 발송은 발생하지 않습니다.");
  }
  add(actions,"button","닫기").onclick=()=>dialog.close();
  if(selected.length){
    options.journalBalances=journalBalances(selected,db.finance.entries,grouped);
    const bill=reviewBill(selected,db.finance.entries,grouped);
    const review=add(actions,"button","선택 청구서");
    review.setAttribute("aria-haspopup","dialog");
    review.disabled=!!bill.error;
    const info=add(list,"p",bill.error?"선택 청구서 · "+bill.error:
      `${partial.size?"선택 품목만 · ":""}${bill.code} · 청구 잔액 ${fmt(bill.due)}원 · 조회 시점 기준`);
    info.id="journalBillInfo";
    review.setAttribute("aria-describedby",info.id);
    review.onclick=()=>{
      if(bill.error)return;
      printRegister(selected,{...bill,actor:db.actor,statementDate:options.statementDate,day:db.asOf.slice(0,10)},options.review);
    };
    if(grouped.length&&selected.length>1){
      const combined=add(actions,"button",single?"전표 전체 미리보기":"거래처별 집계");
      if(single)combined.className="primary";
      combined.onclick=()=>printStatement(grouped,options,db.actor,db.asOf);
    }
    const separate=add(actions,"button",single?"품목별 미리보기":"매출별 미리보기");
    if(!single)separate.className="primary";
    separate.onclick=()=>printStatement(selected.map(r=>r.sheet),options,db.actor,db.asOf);
  }
}

export function journalReceipt(db,row,entries,api){
  if(!db.permissions.includes("erp_finance_write")||row.factor!==1)return;
  const payment=entries.get(row.id);
  if(payment?.kind!=="receipt"||payment.state!=="posted"||payment.reversal_id)return;
  const sale=entries.get(payment.target_id);
  if(!sale)return;
  const options=statementOptions(sale,[sale],[payment],false);
  if(!options.payments)return;
  const single=()=>printStatement([{party:sale.party,rows:[[sale.trade_date,sale.reference]]}],
    {payments:options.payments,focused:true,review:printReview(db,api,[sale.id])},db.actor,db.asOf);
  if(payment.settlement_group){
    // A single payment may have multiple accounting allocations. Print just that payment.
    const parts=[...entries.values()].filter(e=>e.settlement_group===payment.settlement_group)
      .sort((a,b)=>a.serial-b.serial);
    // Only the first allocation carries the expected count. A partial group
    // must never produce a receipt for the entire payment.
    if(parts[0]?.id!==payment.settlement_group||parts[0].settlement_count!==parts.length||
        new Set(parts.map(p=>p.target_id)).size!==parts.length)return;
    if(parts.length===1&&!sale.voucher_ref&&sale.payment_plan)return single;
    if(!sale.voucher_ref||!sale.manual_group)return;
    const payments=[];
    for(const part of parts){
      const target=entries.get(part.target_id);
      if(target?.manual_group!==sale.manual_group||target.voucher_ref!==sale.voucher_ref||
          part.trade_date!==payment.trade_date||part.party_id!==payment.party_id||part.book_id!==payment.book_id)return;
      const line=statementOptions(target,[target],[part],false).payments?.[0];
      if(!line)return;
      payments.push([line[0],line[1],"품목 "+target.voucher_line+" 배정",line[3]]);
    }
    return ()=>printStatement([{party:sale.party,rows:[[sale.trade_date,sale.voucher_ref]]}],
      {payments,focused:true,wholePayment:true,review:printReview(db,api,parts.map(p=>p.target_id))},db.actor,db.asOf);
  }
  return single;
}

// Re-read just before printing. Ignore order ranks and changes on unrelated vouchers.
function statementPrintFacts(finance,selection){
  const {entries,products,revisions}=finance;
  const ids=new Set(selection.ids);
  const period=selection.period;
  if(period){
    const codes=new Set(period.codes);
    const bySale=new Map(entries.filter(e=>e.kind==="sale").map(e=>[e.id,e.party_code]));
    for(const e of entries){
      if(e.state!=="posted"||e.reversal_id||e.trade_date<period.from||e.trade_date>period.to)continue;
      if(e.kind==="sale"&&codes.has(e.party_code))ids.add(e.id);
      if(e.kind==="sale_return"&&codes.has(bySale.get(e.target_id)))ids.add(e.target_id);
    }
  }
  if(!ids.size||ids.has(undefined)||ids.has(null))return;
  const sku=new Set(),seen=new Set(),rows=[];
  for(const e of entries){
    if(ids.has(e.id)){
      if(e.kind!=="sale"||seen.has(e.id))return;
      seen.add(e.id);
      if(e.sku_id)sku.add(e.sku_id);
    }else if(!ids.has(e.target_id)||e.state==="discarded")continue;
    rows.push([e.id,e.target_id,e.kind,e.state,e.reversal_id,e.trade_date,e.reference,e.voucher_ref,
      e.voucher_line,e.voucher_count,e.party_id,e.party_code,e.party,e.sku_id,e.cost_type,e.quantity,
      e.price,e.tax,e.gross,e.remaining,e.book_id,e.settlement_group,e.settlement_count,e.receipt_group,e.memo,e.target,e.balju_order,e.balju_line,
      e.manual_stock_id,e.movement_id]);
  }
  if(seen.size!==ids.size)return;
  const labels=products.filter(p=>sku.has(p.id)).map(p=>[p.id,p.code,p.name,p.unit]);
  if(labels.length!==sku.size)return;
  const saved=revisions.filter(v=>ids.has(v.sale_id)).map(v=>[v.id,v.sale_id,v.revision]);
  const sort=(a,b)=>String(a[0]).localeCompare(String(b[0]));
  return JSON.stringify([rows.sort(sort),labels.sort(sort),saved.sort(sort)]);
}

export function statementPrintError(db,fresh,selection){
  if(!db.actor||fresh?.actor!==db.actor||!fresh.finance||!fresh.permissions?.includes("erp_finance_write"))
    return "사용자 또는 회계 권한이 변경되었습니다. 다시 로그인한 뒤 확인하세요.";
  const original=statementPrintFacts(db.finance,selection);
  if(!original||original!==statementPrintFacts(fresh.finance,selection))
    return "매출·반품·수금 또는 보관 내역이 변경되었습니다. 인쇄를 중단했습니다. 창을 닫고 장부를 다시 조회하세요.";
  return "";
}

function printReview(db,api,ids,period){
  const selection={ids,period};
  return async()=>statementPrintError(db,await api(),selection);
}

function confirmPrint(modal,button,review){
  const controls=button.closest(".buttons");
  const status=add(controls,"span");
  status.setAttribute("role","alert");
  status.hidden=true;
  let busy=false;
  button.onclick=async()=>{
    if(busy||button.disabled||!modal.open)return;
    busy=true;
    button.focus({preventScroll:true});
    button.setAttribute("aria-busy","true");
    const fields=controls.querySelectorAll("input,select");
    for(const field of fields)field.inert=true;
    status.hidden=false;
    status.textContent="원전표와 반품 내역을 확인하고 있습니다.";
    modal.dataset.printHold="";
    try{
      const error=await review();
      if(!modal.open||!modal.matches(":modal"))return;
      if(error){
        status.textContent=error;
        status.scrollIntoView({block:"nearest"});
        return;
      }
      delete modal.dataset.printHold;
      status.hidden=true;
      window.print();
    }catch{
      status.textContent="원전표 확인에 실패했습니다. 연결을 확인하고 다시 인쇄하세요.";
      if(modal.open)status.scrollIntoView({block:"nearest"});
    }finally{
      for(const field of fields)field.inert=false;
      button.removeAttribute("aria-busy");
      busy=false;
    }
  };
  modal.addEventListener("keydown",e=>{
    if(!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey||e.code!=="KeyP")return;
    e.preventDefault();
    if(!e.repeat)button.click();
  });
}

export function statementMemoCount(documents){
  return documents.reduce((total,{rows,itemLabels})=>total+rows.filter(row=>
    itemLabels?.get(row)===null&&String(row[3]??"").trim()).length,0);
}

export function statementOrderRefCount(documents){
  // The printed voucher number can include the source order-line key, even on an archived sheet.
  return documents.reduce((count,{rows})=>count+rows.filter(row=>/^BM-S-.+/i.test(row[1])).length,0);
}

// Use the same signed statement cells as the print preview, never catalog prices.
export function statementOrderLines(row,{code,hideQuantity,amounts}){
  const [date,reference,kind,item,quantity,price,supply,tax,gross]=row;
  const lines=[[code||date,reference,kind].join(" · "),
    (item||"")+(hideQuantity||quantity==null?"":"　수량 "+fmt(quantity))];
  if(amounts)lines.push((price==null?"":"단가 "+fmt(price)+"원 · ")+
    "공급가액 "+fmt(supply)+"원 · 세액 "+fmt(tax)+"원 · 합계 "+fmt(gross)+"원");
  return lines;
}

function printStatement(documents,options={},actor,asOf){
  if(document.getElementById("statementPrint"))return;
  const defaultDay=documents[0]?.period?.byTrade?"거래처별 마지막 거래일":documents[0]?.period?"거래처별 마지막 매출일":"매출일";
  const modal=document.createElement("dialog");
  modal.id="statementPrint";
  modal.setAttribute("aria-label","거래명세서 인쇄 메뉴");
  modal.innerHTML=`<div class="buttons">
    <select aria-label="출력 문서" name="document">
      <option value="statement">거래명세서</option>
      ${options.bill?'<option value="bill">청구서</option>':""}
      ${options.logistics?'<option value="dispatch">출고지시서</option><option value="delivery">납품서</option><option value="receipt">인수증</option>':""}
      ${options.payments?.length?'<option value="paymentProof">입금표</option>':""}
      ${options.bill||options.logistics||options.payments?.length?'<option value="multi">여러 양식 함께 인쇄</option>':""}
    </select>
    <select aria-label="인쇄 구분" name="copies">
      <option value="buyer">공급받는자만 인쇄</option>
      <option value="both">공급자와 공급받는자 인쇄</option>
      <option value="seller">공급자 보관용</option>
    </select>
    <label>인쇄 매수<select name="sets"><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></label>
    <label><input type="checkbox" name="amounts" checked>거래금액 포함</label>
    <label><input type="checkbox" name="hideQuantity">명세서 수량 출력 안함</label>
    <label><input type="checkbox" name="itemLines">명세서 품목명 여러 줄</label>
    <select name="printItemCode" aria-label="거래명세서 품목 표시">
      <option value="date">거래일자와 품목명</option><option value="code">품목코드와 품목명</option>
    </select>
    <label><input type="checkbox" name="total" checked>합계금액 포함</label>
    ${options.balance||options.journalBalances?'<label><input type="checkbox" name="printBalance">입금·현잔액 인쇄 (해당 매출)</label>':""}
    ${documents.every(d=>!d.revision&&!d.canceled)?'<label class="statementDate">명세표 작성일자<input name="written" type="date" min="0001-01-01" max="9999-12-31"><span>공란은 '+defaultDay+'</span></label>':""}
    <div class="formChoices" hidden></div>
    <button type="button" data-close>닫기</button><button type="button" class="primary" data-print>인쇄</button>
    </div><div class="statementPages"></div>`;
  const pages=modal.querySelector(".statementPages");
  const referenceCount=statementOrderRefCount(documents);
  const referenceHint=document.createElement("small");
  if(referenceCount){
    referenceHint.dataset.printOrderHint="";
    referenceHint.className="baljuWarning";
    referenceHint.style.gridColumn="1 / -1";
    referenceHint.textContent="BM-S- 전표번호 "+referenceCount+"건이 인쇄됩니다. 발주모아 주문행 번호가 포함될 수 있습니다.";
    modal.querySelector(".buttons").prepend(referenceHint);
  }
  const memoCount=statementMemoCount(documents);
  const memoHint=document.createElement("small");
  memoHint.dataset.printMemoHint="";
  memoHint.className="baljuWarning";
  memoHint.style.gridColumn="1 / -1";
  memoHint.hidden=true;
  if(memoCount){
    memoHint.textContent="품목명 없는 "+memoCount+"개 행은 적요가 인쇄됩니다. 거래처에 보여도 되는 내용인지 확인하세요.";
    modal.querySelector(".buttons").prepend(memoHint);
  }
  if(options.lineScope){
    const scope=document.createElement("strong");
    scope.textContent=options.lineScope;
    modal.querySelector(".buttons").prepend(scope);
  }
  const type=modal.querySelector("[name=document]");
  if(options.focused){
    for(const option of [...type.options])if(option.value!=="paymentProof")option.remove();
    modal.setAttribute("aria-label","선택 수금 전표 입금표");
  }
  const showAmounts=modal.querySelector("[name=amounts]"),showTotal=modal.querySelector("[name=total]");
  const hideQuantity=modal.querySelector("[name=hideQuantity]");
  const itemLines=modal.querySelector("[name=itemLines]");
  itemLines.title="품목 칸을 넓히고 단위를 다음 줄에 표시합니다.";
  const printBalance=modal.querySelector("[name=printBalance]");
  const printItemCode=modal.querySelector("[name=printItemCode]");
  const codes=new Map(documents.flatMap(sheet=>[...(sheet.codes||[])]));
  printItemCode.disabled=!documents.every(sheet=>sheet.rows.every(row=>codes.get(row)));
  if(printItemCode.disabled)printItemCode.title="품목코드가 없는 자료는 거래일자로 표시합니다.";
  const copies=modal.querySelector("[name=copies]"),setsInput=modal.querySelector("[name=sets]");
  const choices=modal.querySelector(".formChoices"),print=modal.querySelector("[data-print]");
  const written=modal.querySelector("[name=written]");
  const date=options.statementDate;
  if(written&&date){
    written.value=date.value;
    let custom=date.custom;
    written.addEventListener("input",()=>{custom=!!written.value;});
    const label=written.closest("label");
    label.querySelector("span").textContent+=documents[0]?.period?.byTrade?" · 같은 선택에서 작성일 유지":" · 지정일은 같은 선택의 청구서에도 적용";
    const today=document.createElement("button"),resetDate=document.createElement("button");
    today.type=resetDate.type="button";
    today.dataset.writtenToday="";
    resetDate.dataset.writtenReset="";
    today.textContent="오늘";
    today.title="한국 시간 기준 오늘 날짜로 변경";
    resetDate.textContent="기본 작성일";
    const changeDate=(value,override=true)=>{
      custom=override;
      written.value=value;
      draw();
    };
    today.onclick=()=>changeDate(new Date(Date.now()+32400000).toISOString().slice(0,10));
    resetDate.onclick=()=>changeDate(date.initial,false);
    label.after(today,resetDate);
    modal.addEventListener("close",()=>{
      if(written.validity.valid){
        date.value=written.value;
        date.custom=custom;
      }
    });
  }
  const ordered=new Map();
  const sortable=documents.filter(d=>!d.revision&&!d.canceled&&d.rows.length>1);
  const sortBar=add(modal.querySelector(".buttons"),"div");
  sortBar.className="statementOrderTools";
  const target=add(sortBar,"select");
  target.setAttribute("aria-label","순서 변경할 명세서");
  target.hidden=sortable.length<2;
  for(const {party,period,rows} of sortable)add(target,"option",party+" · "+(period?.code||rows[0][1]));
  const change=add(sortBar,"button","명세표 순서 변경"),reset=add(sortBar,"button","순서 초기화");
  change.type=reset.type="button";
  change.onclick=()=>{
    const sheet=sortable[target.selectedIndex];
    if(!sheet)return;
    arrangePrintRows(ordered.get(sheet.rows)??sheet.rows,next=>{ordered.set(sheet.rows,next);draw();},{
      id:"statementOrder",title:target.selectedOptions[0].textContent+" · 거래명세표 순서 변경",
      note:"이번 거래명세서에만 적용합니다. 보관본과 다른 양식의 순서는 유지됩니다.",
      reference:r=>r[1],
      describe:r=>statementOrderLines(r,{hideQuantity:hideQuantity.checked,amounts:showAmounts.checked,
        code:!printItemCode.disabled&&printItemCode.value==="code"?codes.get(r):null})
    });
  };
  reset.onclick=()=>{ordered.delete(sortable[target.selectedIndex]?.rows);draw();};
  const prefs=loadStatementOptions(actor);
  itemLines.checked=prefs.itemLines===true;
  itemLines.title="이 브라우저에서 로그인 계정별로 거래명세서 품목명의 줄바꿈을 기억합니다.";
  hideQuantity.checked=prefs.hideQuantity===true;
  hideQuantity.title="이 브라우저에서 로그인 계정별로 거래명세서의 수량 표시를 기억합니다.";
  if(!printItemCode.disabled){
    printItemCode.value=prefs.billItems==="codeName"?"code":"date";
    printItemCode.title="이 브라우저에서 로그인 계정별로 청구서와 품목 표시를 공유합니다.";
  }
  for(const field of [copies,showAmounts,showTotal]){
    field.title="거래명세서의 인쇄 구분과 금액 표시 설정은 이 브라우저에서 계정별로 기억합니다.";
  }
  const restore=()=>{
    copies.value=prefs.copies;
    showAmounts.checked=prefs.amounts;
    showTotal.checked=prefs.total;
  };
  restore();
  const controls=[];
  if(options.bill||options.logistics||options.payments?.length){
    const available=[...type.options];
    if(options.logistics&&!options.focused)available.push({value:"custom",text:formTitles.custom});
    for(const option of available){
      const doc=option.value;
      if(doc==="multi")continue;
      const row=add(choices,"div"),label=add(row,"label");
      const check=add(label,"input");
      check.type="checkbox";check.name="include_"+doc;check.checked=doc==="statement";
      label.append(option.text);
      const which=copies.cloneNode(true),sets=setsInput.cloneNode(true);
      which.name="copies_"+doc;sets.name="sets_"+doc;
      which.setAttribute("aria-label",option.text+" 인쇄 구분");
      sets.setAttribute("aria-label",option.text+" 인쇄 매수");
      which.value=doc==="dispatch"?"seller":"buyer";
      row.append(which,sets);
      let title;
      if(doc==="custom"){
        title=add(row,"input");
        title.name="customTitle";title.maxLength=40;title.type="text";
        title.placeholder="양식 제목 · 공란은 사용자정의";
        title.setAttribute("aria-label","사용자정의 양식 제목");
        title.oninput=draw;
        title.hidden=true;
      }
      controls.push({doc,check,which,sets,title});
    }
  }
  const status=add(choices,"small");
  status.setAttribute("role","status");
  let multiAmounts;
  type.onchange=()=>{
    const multi=type.value==="multi";
    choices.hidden=!multi;
    copies.hidden=setsInput.closest("label").hidden=multi;
    const proof=type.value==="paymentProof";
    if(multi){
      const flags=multiAmounts||prefs;
      showAmounts.checked=flags.amounts;
      showTotal.checked=flags.total;
    }else showAmounts.checked=showTotal.checked=type.value==="bill"||proof;
    showAmounts.disabled=proof||type.value==="delivery";
    showTotal.disabled=type.value==="bill"||proof||type.value==="delivery";
    copies.value=type.value==="dispatch"?"seller":"buyer";
    if(type.value==="statement")restore();
  };
  function draw(){
    pages.replaceChildren();
    memoHint.hidden=true;
    referenceHint.hidden=true;
    const hasStatement=type.value==="statement"||
      type.value==="multi"&&controls.some(c=>c.doc==="statement"&&c.check.checked);
    hideQuantity.closest("label").hidden=itemLines.closest("label").hidden=!hasStatement;
    printItemCode.hidden=hideQuantity.closest("label").hidden&&type.value!=="bill";
    if(printBalance){
      const allowed=hasStatement&&showAmounts.checked&&showTotal.checked;
      if(!allowed)printBalance.checked=false;
      printBalance.closest("label").hidden=!allowed;
    }
    sortBar.hidden=!sortable.length||!hasStatement;
    reset.disabled=!ordered.has(sortable[target.selectedIndex]?.rows);
    if(written){
      written.closest("label").hidden=!hasStatement;
      if(!written.closest("label").hidden&&!written.validity.valid){
        print.disabled=true;
        add(pages,"p","명세표 작성일자를 확인하세요.");
        return;
      }
    }
    let forms;
    if(type.value==="multi"){
      const selected={};
      for(const {doc,check,which,sets,title} of controls){
        which.disabled=sets.disabled=!check.checked;
        if(title)title.hidden=title.disabled=!check.checked;
        if(check.checked)selected[doc]={which:which.value,sets:Number(sets.value),title:title?.value};
      }
      showAmounts.disabled=showTotal.disabled=!selected.statement;
      forms=printForms(options,selected,showAmounts.checked,showTotal.checked);
      const count=forms.reduce((n,r)=>n+r.sets*(r.which==="both"?2:1),0);
      status.textContent=count?`총 ${count*documents.length}부 · 금액과 합계 선택은 거래명세서에만 적용됩니다. 청구서·입금표는 금액을 표시하고 물류·사용자정의 양식은 숨깁니다.`:"인쇄할 양식을 선택하세요.";
    }else forms=[{doc:type.value,sets:Number(setsInput.value),which:copies.value,amounts:showAmounts.checked,total:showTotal.checked}];
    print.disabled=!forms.length;
    referenceHint.hidden=!forms.length;
    memoHint.hidden=!forms.some(form=>form.doc!=="paymentProof");
    for(const {doc,sets,which,amounts,total,title} of forms){
      const proof=doc==="paymentProof";
      const omit=doc==="statement"&&hideQuantity.checked;
      const byCode=(doc==="statement"||doc==="bill")&&!printItemCode.disabled&&printItemCode.value==="code";
      const headers=proof?["수금일","수금 전표번호","구분","수금액"]:[byCode?"품목코드":"거래일","전표번호","구분","품목",...(omit?[]:["수량"]),...(amounts?["단가","공급가액","세액","합계"]:[])];
      for(const {party,rows,subtotal,tax,revision,canceled,period,itemLabels} of documents)
      for(let set=1;set<=sets;set++)for(const role of which==="both"?["seller","buyer"]:[which]){
        const page=add(pages,"section");
        page.dataset.form=doc;
        add(page,"h2",(title||formTitles[doc])+" · "+(role==="buyer"?"공급받는자용":"공급자 보관용")+
          (sets>1?"　"+set+" / "+sets:""));
        add(page,"p","공급자　소일브릿지　　 공급받는자　"+party+" 귀중");
        if(period?.byTrade){
          add(page,"p",`거래일 기준 · ${period.code} · ${period.from} ~ ${period.to} · 매출 ${period.sales}건 · ${deductionCounts(period.returns,period.adjustments)}`);
          add(page,"p",(period.excludeSaved?"보관 행 제외 · ":"")+"기간 집계 검토용 · 발행 여부 미확인");
        }else if(period){
          add(page,"p",period.voucher?`전표번호 ${period.voucher} · ${period.count}개 품목 · ${period.from}`:
            "거래처별 집계 · "+period.code+" · 선택 매출 "+period.count+"건　"+period.from+" ~ "+period.to);
          add(page,"p","선택 매출일 기준 · 조회 시점까지 확정된 반입·비용 감액 포함 · 집계 검토용 · 미발행");
        }
        if(doc==="statement"&&written)add(page,"p","명세표 작성일자　"+(written.value||period?.last||period?.to||rows[0][0]));
        const state=add(page,"p",(canceled?"취소된 원전표 · ":"")+(revision?"보관본 "+revision+"차":"현재 내역"));
        if(canceled)state.className="canceled";
        if(doc!=="statement")add(page,"p","베타 검토용 · 실제 발행, 발송 및 재고 처리는 하지 않습니다.");
        if(proof){
          if(options.focused)add(page,"p",options.wholePayment?"선택한 전표의 이번 수금액과 품목별 배정 내역입니다.":"선택한 수금 전표 1건만 표시합니다.");
          add(page,"p","매출 전표번호　"+rows[0][1]+" · 확정 수금만 표시");
          const stamp=Date.parse(asOf);
          if(Number.isFinite(stamp))add(page,"p","조회 기준　"+new Date(stamp+32400000).toISOString().slice(0,16).replace("T"," ")+" (한국)");
        }
        const table=add(page,"table");
        const expand=doc==="statement"&&itemLines.checked;
        if(expand)table.className="statementItemLines";
        const head=add(add(table,"thead"),"tr");
        for(const name of headers)add(head,"th",name);
        const body=add(table,"tbody");
        const output=doc==="statement"&&ordered.has(rows)?ordered.get(rows):rows;
        for(const values of proof?options.payments:output){
          const tr=add(body,"tr");
          headers.forEach((name,i)=>{
            const value=byCode&&i===0?codes.get(values):values[omit&&i>=4?i+1:i];
            const item=expand&&i===3&&itemLabels?.get(values);
            const td=add(tr,"td",item?item.name:typeof value==="number"?fmt(value):value);
            if(item?.unit)add(td,"small","단위 "+item.unit);
            statementCell(td,name,value);
          });
        }
        if(proof){
          add(page,"h3","수금 합계　"+fmt(options.payments.reduce((n,row)=>n+BigInt(row[3]),0n))+"원");
          add(page,"p","해당 매출에 배정한 수금액입니다. 반품·상계와 다른 전표에 배정한 금액은 제외합니다.");
        }else if(total)add(page,"h3",(amounts?"공급가액 "+fmt(subtotal)+"원　세액 "+fmt(tax)+"원　":"")+"합계 "+fmt(subtotal+tax)+"원");
        if(doc==="statement"&&printBalance?.checked&&amounts&&total){
          const balance=options.journalBalances?.get(rows)??options.balance;
          if(balance)add(page,"h3","해당 매출 입금 "+fmt(balance.received)+"원　현잔액 "+fmt(balance.remaining)+"원");
          const stamp=Date.parse(asOf);
          add(page,"p","해당 매출에 배정된 확정 수금과 미수 잔액"+
            (Number.isFinite(stamp)?" · "+new Date(stamp+32400000).toISOString().slice(0,16).replace("T"," ")+" (한국) 기준":""));
        }
        if(doc==="bill"){
          add(page,"p","조회 시점 반영된 수금·차감　"+fmt(subtotal+tax-BigInt(options.bill))+"원");
          add(page,"h3","청구 잔액　"+fmt(options.bill)+"원");
        }
        if(doc==="receipt"||doc==="dispatch"||doc==="delivery"){
          add(page,"p","반품 반영 거래 수량　"+fmt(options.logistics)+" · 실제 출고·인수 수량은 별도로 확인하세요.");
          const signatures=add(page,"div");
          signatures.className="signLines";
          add(signatures,"span",doc==="receipt"?"인수일":doc==="delivery"?"납품일":"출고 예정일");
          add(signatures,"span",doc==="receipt"?"인수자 (서명)":doc==="delivery"?"납품 확인 (서명)":"확인자 (서명)");
        }
      }
    }
    pages.querySelectorAll("h3").forEach(colorTotals);
  }
  modal.onchange=e=>{
    if(e.target===hideQuantity||e.target===itemLines){
      saveStatementOptions(actor,{[e.target.name]:e.target.checked});
    }
    if(e.target===printItemCode&&!printItemCode.disabled){
      saveStatementOptions(actor,{billItems:printItemCode.value==="code"?"codeName":"dateName"});
    }
    if(type.value==="multi"&&[showAmounts,showTotal].includes(e.target)){
      multiAmounts={amounts:showAmounts.checked,total:showTotal.checked};
    }
    if(type.value==="statement"&&[copies,showAmounts,showTotal].includes(e.target)){
      if(e.target!==copies)multiAmounts=null;
      const changes={copies:copies.value,amounts:showAmounts.checked,total:showTotal.checked};
      Object.assign(prefs,changes);
      saveStatementOptions(actor,changes);
    }
    draw();
  };
  if(written)written.oninput=draw;
  if(options.focused)type.onchange();
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  confirmPrint(modal,print,options.review);
  print.onkeydown=e=>{
    if(e.key==="Enter"&&(e.repeat||e.isComposing||e.keyCode===229))e.preventDefault();
  };
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  draw();
  modal.showModal();
  if(!print.disabled)print.focus({preventScroll:true});
  return modal;
}

function statementSheet(sale,sku,returns,revision){
  const saved=revision?.document;
  const product=saved||sku;
  // Never infer the layout of a legacy revision from today's sale.
  const charge=statementCharge(saved||sale);
  // Keep the original booking memo for reconciliation, never as a printed order identifier.
  const origin=saved?.lines?.[0]??sale;
  const autoFreight=(sale.booking_batch&&sale.cost_type==="shipping")||
    (/^BM-F-[a-f0-9]{40}$/.test(origin.reference)&&origin.memo?.startsWith("발주모아 택배비 "));
  const itemLabels=new Map();
  let subtotal=0n,tax=0n;
  const lines=saved?.lines||[sale,...returns.sort((a,b)=>a.price_order-b.price_order)];
  const rows=lines.map(e=>{
    // Do not display a negative zero on returns with no tax.
    const signed=value=>Number(value)===0?0:(e.kind==="sale"?1:-1)*value;
    const base=signed(e.gross-e.tax),vat=signed(e.tax);
    subtotal+=BigInt(base);
    tax+=BigInt(vat);
    const hideBooking=autoFreight&&(e.kind==="sale"||e.memo?.includes("발주모아 택배비"));
    const label=product?.name?{name:product.name,unit:product.unit}:hideBooking?{name:"택배비",unit:""}:null;
    const row=[e.trade_date,e.reference,statementKind(charge,e.kind),label?[label.name,label.unit].filter(Boolean).join(" · "):e.memo,
      charge?null:signed(e.quantity),charge?null:e.price,base,vat,signed(e.gross)];
    itemLabels.set(row,label);
    return row;
  });
  const codes=new Map(rows.map(row=>[row,product?.code]));
  return {rows,codes,itemLabels,lines,charge,subtotal,tax,party:saved?.party||sale.party,revision:revision?.revision,canceled:!!sale.reversal_id};
}

function matchesRevision(sheet,sku,saved){
  return saved.party===sheet.party&&(saved.name??null)===(sku?.name??null)&&(saved.unit??null)===(sku?.unit??null)
    &&(!Object.hasOwn(saved,"code")||saved.code===(sku?.code??null))
    &&(!Object.hasOwn(saved,"cost_type")||saved.cost_type===(sheet.lines[0]?.cost_type??null))
    &&saved.lines.length===sheet.lines.length&&saved.lines.every((row,i)=>{
      const live=sheet.lines[i];
      return ["id","kind","trade_date","reference","quantity","price","gross","tax"].every(
        key=>String(row[key]??"")===String(live[key]??""))&&(sku?.name||row.memo===live.memo);
    });
}

const statementIssue="원매출과 반입의 거래처·품목·주문행·수량·단가·세액을 다시 확인하세요.";
const availableStatement=r=>!r.sheet.canceled&&!r.sheet.blocked;

// Each row belongs to one sale. Grouped party documents have their own history.
function statementReader({entries,products,revisions}){
  const index=statementEntryIndex(entries);
  const skus=new Map(products.map(p=>[p.id,p]));
  const latest=new Map(),returns=new Map();
  for(const v of revisions){
    if(!latest.has(v.sale_id)||latest.get(v.sale_id).revision<v.revision)latest.set(v.sale_id,v);
  }
  for(const e of entries){
    if(e.kind!=="sale_return"||e.state!=="posted"||e.reversal_id)continue;
    if(!returns.has(e.target_id))returns.set(e.target_id,[]);
    returns.get(e.target_id).push(e);
  }
  function read(sale){
    const last=latest.get(sale.id),sku=skus.get(sale.sku_id);
    if(sale.reversal_id&&!last)return;
    const linked=returns.get(sale.id)||[];
    if(!sale.reversal_id&&!validStatementSources([sale,...linked],index)){
      // Keep the source searchable without exposing unverified totals or return lines.
      const sheet={blocked:true,party:sale.party,rows:[],lines:[],subtotal:null,tax:null};
      const search=[sale.reference,sale.party_code,sale.party,sku?.name,sku?.code,...linked.map(e=>e.reference)].join(" ").toLowerCase();
      return {sale,last,sheet,state:"확인 필요",search};
    }
    const sheet=statementSheet(sale,sku,linked,sale.reversal_id?last:null);
    const state=sheet.canceled?"취소 · 보관본":!last?"미보관":
      matchesRevision(sheet,sku,last.document)?"보관 일치":"보관 후 변경";
    const search=[sale.reference,sale.party_code,sale.party,sku?.name,sku?.code,last?.document.party,sheet.charge,
      ...sheet.lines.map(l=>l.reference)].join(" ").toLowerCase();
    return {sale,last,sheet,state,search};
  }
  return {index,latest,read};
}

export function statementRegisterRows(finance,partyId=undefined){
  const {read}=statementReader(finance),result=[];
  for(const sale of finance.entries){
    if(sale.kind!=="sale"||sale.state!=="posted")continue;
    if(partyId!==undefined&&(!partyId||sale.party_id!==partyId))continue;
    const row=read(sale);
    if(row)result.push(row);
  }
  return result.sort((a,b)=>b.sale.price_order-a.sale.price_order);
}

// One reader per ledger snapshot. An individual archive says nothing about
// a grouped document, a print action or delivery to the customer.
export function statementStatusLookup(finance){
  let reader;
  return row=>{
    if(!row||row.state!=="posted"||!["sale","sale_return"].includes(row.kind))return;
    const unknown={label:"확인 필요",state:"확인 필요"};
    if(!Array.isArray(finance.revisions))return unknown;
    reader??=statementReader(finance);
    const entry=reader.index.get(row.id);
    if(!entry||entry.kind!==row.kind||entry.party_id!==row.party_id)return unknown;
    const returned=entry.kind==="sale_return";
    const sale=returned?reader.index.get(entry.target_id):entry;
    if(sale?.kind!=="sale"||sale.state!=="posted"||!sale.party_id||
        sale.party_id!==entry.party_id||sale.party_code!==entry.party_code||sale.sku_id!==entry.sku_id||
        returned&&(entry.target!=null&&entry.target!==sale.reference||entry.balju_order&&entry.balju_order!==sale.balju_order||
          entry.balju_line&&entry.balju_line!==sale.balju_line))return unknown;
    const last=reader.latest.get(sale.id),lines=last?.document?.lines;
    if(last&&(!Number.isSafeInteger(last.revision)||last.revision<1||!Array.isArray(lines)||
        lines[0]?.id!==sale.id||lines[0]?.kind!=="sale"||lines.slice(1).some(e=>e?.kind!=="sale_return")||
        lines.some(e=>!e.id||!Number.isSafeInteger(e.tax)||!Number.isSafeInteger(e.gross))||
        new Set(lines.map(e=>e.id)).size!==lines.length))return unknown;
    const state=reader.read(sale)?.state??"취소 · 미보관";
    if(state===unknown.label)return unknown;
    const prefix=returned?"원매출 ":sale.voucher_ref?"선택 품목 ":"";
    let note=prefix+(last?last.revision+"차 ":"")+state;
    if(returned&&last){
      const included=lines.some(e=>e.id===entry.id);
      const kind=statementKind(statementCharge(sale),entry.kind,"반입");
      if(entry.reversal_id)note+=" · 취소된 "+kind+(included?" 포함":" 제외");
      else note+=" · "+kind+(included?" 포함":" 미반영");
    }
    return {label:note,state,sale,last};
  };
}

// Compare only the last per-sale snapshot. Grouped documents and external
// deliveries have independent histories and cannot be inferred from these lines.
function comparisonLine(line,party,sku,incomplete=false,charge=""){
  const sign=line.kind==="sale_return"?-1n:1n;
  const amount=(value,multiplier=sign)=>incomplete&&!Number.isSafeInteger(value)?null:multiplier*BigInt(value);
  const gross=amount(line.gross),tax=amount(line.tax);
  return {id:line.id,day:line.trade_date,reference:line.reference,kind:line.kind,party,charge,
    name:sku?.name??"",unit:sku?.unit??"",code:sku?.code,memo:line.memo||"",description:sku?.name?"":line.memo||"",
    quantity:amount(line.quantity),price:amount(line.price,1n),gross,tax,subtotal:gross===null||tax===null?null:gross-tax};
}

function comparisonReasons(live,saved){
  const labels={day:"거래일",party:"거래처명",kind:"거래구분",reference:"전표번호",
    name:"품목명",unit:"단위",description:"적요",quantity:"수량",price:"단가",
    subtotal:"공급가액",tax:"세액",gross:"합계"};
  if(saved.code!==undefined)labels.code="품목코드";
  if(saved.charge)labels.charge="비용 구분";
  return Object.entries(labels).filter(([key])=>{
    if(live[key]===null&&typeof saved[key]==="bigint")return false;
    return (live[key]??null)!==(saved[key]??null);
  }).map(([,label])=>label);
}

export function statementComparisonRows({entries,products,revisions}){
  const skus=new Map(products.map(p=>[p.id,p]));
  const index=statementEntryIndex(entries);
  const latest=new Map(),bySale=new Map(),rows=[];
  for(const rev of revisions){
    if(!latest.has(rev.sale_id)||Number(latest.get(rev.sale_id).revision)<Number(rev.revision))
      latest.set(rev.sale_id,rev);
  }
  function pair(saleId,id){
    if(!bySale.has(saleId))bySale.set(saleId,new Map());
    const group=bySale.get(saleId);
    if(!group.has(id))group.set(id,{});
    return group.get(id);
  }
  for(const e of entries){
    if(e.state!=="posted"||!["sale","sale_return"].includes(e.kind))continue;
    const item=pair(e.kind==="sale"?e.id:e.target_id,e.id);
    // Keep a posted line visible even when a second, canceled row repeats its id.
    if(!item.entry||item.entry.reversal_id)item.entry=e;
  }
  for(const [saleId,rev] of latest){
    const doc=rev.document;
    for(const line of doc.lines){
      const row=pair(saleId,line.id);
      if(!line.id||row.saved||!["sale","sale_return"].includes(line.kind))
        throw new Error("보관본의 거래 행을 식별할 수 없습니다.");
      row.saved=comparisonLine(line,doc.party,doc,false,statementCharge(doc));
    }
  }
  for(const [saleId,group] of bySale){
    const original=index.get(saleId),sale=original?.kind==="sale"?original:null;
    const revision=latest.get(saleId)?.revision;
    // A return outside the visible date range can still exceed this sale's limits.
    const issue=statementSourceIssue(Array.from(group.values(),item=>item.entry).filter(Boolean),index);
    for(const {entry,saved} of group.values()){
      const active=entry&&!entry.reversal_id;
      const incomplete=active&&![entry.quantity,entry.price,entry.tax,entry.gross].every(Number.isSafeInteger);
      const live=active?comparisonLine(entry,entry.party,skus.get(entry.sku_id),incomplete,issue?"":statementCharge(sale)):null;
      if(!live&&!saved)continue;
      const reasons=!live?[entry?.reversal_id?"전표 취소":"전표 없음"]:
        !saved?[!revision?"미보관":live.kind==="sale_return"?statementKind(live.charge,live.kind,"반입")+" 미반영":"보관 행 없음"]:
        comparisonReasons(live,saved);
      if(issue)reasons.push("원매출·반입 "+issue+" 확인 필요");
      const search=[sale?.reference,sale?.party_code,sale?.balju_order,sale?.balju_line,
        ...[live,saved].filter(Boolean).flatMap(l=>[l.reference,l.party,l.code,l.name,l.description,l.charge])];
      rows.push({saleId,live,saved,revision,partyId:sale?.party_id??entry?.party_id,search,reasons,issue,
        link:live?[entry.party_id,entry.party_code,entry.sku_id,entry.target_id,entry.target,entry.balju_order,entry.balju_line]:null,
        origin:{reference:sale?.reference,voucher_ref:sale?.voucher_ref,balju_order:sale?.balju_order,balju_line:sale?.balju_line},
        difference:incomplete?null:(live?.gross??0n)-(saved?.gross??0n)});
    }
  }
  return rows;
}

const comparisonAmounts=["liveSubtotal","liveTax","savedSubtotal","savedTax","difference"];
function invalidComparisonAmount(fields){
  return comparisonAmounts.some(k=>fields[k]?.trim()&&!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(fields[k].trim()));
}
// Both directions use the original sale's identifiers, including for return rows.
function statementQuery(raw){
  const terms=[],checks=[];
  for(const word of raw.match(/(?:[^\s"]|"[^"]*"|")+/g)||[]){
    const token=/^(전표번호|전표행번호|주문번호|주문행)[:：](.*)$/.exec(word);
    if(!token){terms.push(word);continue;}
    const value=token[2].replace(/^"(.*)"$/,"$1");
    if(!value)return {text:"",matches:()=>false};
    if(token[1]==="전표번호")checks.push(sale=>(sale.voucher_ref||sale.reference)===value);
    else if(token[1]==="전표행번호")checks.push(sale=>sale.reference===value);
    else checks.push(baljuIdentityMatcher(token[1]==="주문번호"?{baljuOrder:value}:{baljuLine:value}));
  }
  return {text:checks.length?terms.join(" "):raw.trim(),matches:sale=>checks.every(test=>sale&&test(sale))};
}

export function filterStatementComparison(rows,fields){
  const {source,from,to,party,query="",status,kind}=fields;
  if(invalidComparisonAmount(fields))return [];
  const order=statementQuery(query),match=ledgerMatcher(order.text);
  const memo=ledgerMatcher(fields.memo||""),reason=ledgerMatcher(fields.reason||"");
  const amounts=comparisonAmounts.map(k=>fields[k]?.trim()?BigInt(fields[k].trim().replaceAll(",","")):null);
  return rows.filter(row=>{
    const line=row[source];
    if(status==="review"&&!row.issue||status==="equal"&&row.reasons.length||status==="different"&&!row.reasons.length)return false;
    if(!line||from&&line.day<from||to&&line.day>to||party&&row.partyId!==party||kind&&line.kind!==kind||
        !order.matches(row.origin)||!match(row.search)||
        !memo([line.memo])||!reason(row.reasons.length?row.reasons:["일치"]))return false;
    // A missing counterpart is not a zero-tax line.
    const values=[row.live?.subtotal,row.live?.tax,row.saved?.subtotal,row.saved?.tax,row.difference];
    return amounts.every((amount,i)=>amount===null||amount===values[i]);
  }).sort((a,b)=>b[source].day.localeCompare(a[source].day)||a[source].reference.localeCompare(b[source].reference));
}

const comparisonHeaders=["구분 · 전표번호","거래일 · 매출처","품목 · 수량 × 단가","공급가액","세액","합계","대조 결과 · 차액"];
// Reapply the captured filters, including the original order/line keys. A new
// matching row can change the totals even if every old row still exists.
export function comparisonPrintError(db,fresh,filters,shown){
  if(!db.actor||fresh?.actor!==db.actor||!fresh.finance||
      !fresh.permissions?.includes("erp_finance_view")||!fresh.permissions.includes("erp_finance_write"))
    return "사용자 또는 회계 권한이 변경되었습니다. 다시 로그인한 뒤 확인하세요.";
  if(shown.some(r=>r.issue))return "원매출과 반입의 연결을 확인한 뒤 인쇄하세요.";
  const changed="대조 대상 전표 또는 보관본이 변경되어 인쇄를 중단했습니다. 창을 닫고 장부를 다시 조회하세요.";
  const party=data=>data.parties?.find(p=>p.id===filters.party);
  if(filters.party){
    const old=party(db),next=party(fresh);
    if(!old||!next||old.code!==next.code||old.name!==next.name||next.trade_side==="purchase")return changed;
  }
  const signature=rows=>JSON.stringify(rows,(_,v)=>typeof v==="bigint"?String(v):v);
  try{
    const current=filterStatementComparison(statementComparisonRows(fresh.finance),filters);
    if(!shown.length||current.some(r=>r.issue)||signature(shown)!==signature(current))return changed;
  }catch{
    return "보관본의 거래 행을 확인할 수 없어 인쇄를 중단했습니다.";
  }
  return "";
}

function drawComparisonTable(table,rows){
  const body=table.querySelector("tbody");
  body.replaceChildren();
  for(const row of rows){
    const tr=add(body,"tr");
    tr.classList.toggle("different",!!row.reasons.length);
    const fields=[
      (node,line)=>{
        add(node,"span",statementKind(line.charge,line.kind,"반입")).dataset.tradeTone=line.kind==="sale"?"sale":"return";
        node.append(" "+line.reference);
      },
      (node,line)=>node.append(line.day+" · "+line.party),
      (node,line)=>{
        if(line.charge){
          node.append(line.description||line.charge);
          return;
        }
        if(line.quantity===null||line.price===null){
          node.append([line.code,line.name||line.description,"수량·단가 확인"].filter(Boolean).join(" · "));
          return;
        }
        node.append([line.code,line.name||line.description,fmt(line.quantity)+line.unit+" × "].filter(Boolean).join(" · "));
        markAmount(add(node,"span",fmt(line.price)),line.price);
      },
      ...["subtotal","tax","gross"].map(key=>(node,line)=>{
        node.textContent=line[key]===null?"—":fmt(line[key]);
        markAmount(node,line[key]);
      })
    ];
    for(const [i,value] of fields.entries()){
      const cell=add(tr,"td");
      cell.dataset.label=comparisonHeaders[i];
      for(const side of ["live","saved"]){
        const node=add(cell,"span");
        node.dataset.side=side;
        if(i===0)node.append(side==="live"?"전표　":"보관"+(row.revision?" "+row.revision+"차":"")+"　");
        if(row[side])value(node,row[side]);
        else node.append("—");
      }
    }
    const result=add(tr,"td");
    result.dataset.label=comparisonHeaders.at(-1);
    add(result,"strong",row.reasons.join(" · ")||"일치");
    if(row.live?.charge&&row.saved&&!row.saved.charge)add(result,"small","보관본 비용 구분 미기록");
    markAmount(add(result,"span",row.difference===null?"—":fmt(row.difference)+"원"),row.difference);
  }
}

function comparisonPreview(rows,caption,summary,review){
  if(!rows.length||document.getElementById("statementPrint"))return;
  const modal=document.createElement("dialog");
  modal.id="statementPrint";
  modal.setAttribute("aria-label","거래명세서 대조 인쇄 미리보기");
  const buttons=add(modal,"div");
  buttons.className="buttons";
  add(buttons,"button","닫기").onclick=()=>modal.close();
  const print=add(buttons,"button","인쇄");
  print.dataset.print="";
  confirmPrint(modal,print,review);
  const page=add(modal,"section");
  add(page,"h2","거래명세서 대조 · 내부 검토용");
  add(page,"p",caption);
  colorTotals(add(page,"p",summary)).className="comparisonSummary";
  add(page,"p","전표는 확정 내역, 보관은 매출별 최신 보관본입니다. 반입은 음수이며 합산 명세서와 외부 발송 여부는 제외합니다.");
  const table=add(page,"table"),head=add(add(table,"thead"),"tr");
  table.className="comparisonTable";
  comparisonHeaders.forEach(h=>add(head,"th",h));
  add(table,"tbody");
  drawComparisonTable(table,rows);
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
}

export function compareStatements(db,{from,to,party,source="live"}={},api){
  if(!db.finance||!db.permissions.includes("erp_finance_view")||
      document.querySelector("dialog[open]:not(#statementRegister)"))return;
  const modal=document.createElement("dialog");
  modal.id="statementComparison";
  modal.setAttribute("aria-label","입출내역과 거래명세서 대조");
  modal.innerHTML=`<h2>거래명세서 대조</h2>
    <form class="buttons">
      <label>대조 방향<select name="source">
        <option value="live">전표 기준 → 보관본</option><option value="saved">보관본 기준 → 전표</option>
      </select></label>
      <label>거래 시작일<input type="date" name="from"></label><label>거래 종료일<input type="date" name="to"></label>
      <label>매출처<select name="party"><option value="">전체 매출처</option></select></label>
      <label>대조 결과<select name="status"><option value="">전체 결과</option>
        <option value="different">차이만</option><option value="equal">일치만</option><option value="review">확인 필요</option></select></label>
      <label>전표 · 주문번호 · 주문행 · 거래처 · 품목<input type="search" name="query" maxlength="256" placeholder="주문번호:SO-01 주문행:ROW-1" title="원매출 기준 전표번호:SB-01 전표행번호:SB-01-02 · 발주모아 주문번호와 주문행도 대소문자까지 정확히 입력하세요."></label>
      <button type="reset">초기화</button>
      <details><summary>열별 검색</summary><div>
        <label>거래 구분<select name="kind"><option value="">매출·반입 전체</option>
          <option value="sale">매출</option><option value="sale_return">반입</option></select></label>
        <label>적요<input type="search" name="memo" maxlength="80"></label>
        <label>대조 결과 문구<input type="search" name="reason" maxlength="80" placeholder="미보관, 세액 등"></label>
        <label>차액 (전표 − 보관본)<input type="search" name="difference" maxlength="24"></label>
        <label>전표 공급가액<input type="search" name="liveSubtotal" maxlength="24"></label>
        <label>전표 세액<input type="search" name="liveTax" maxlength="24"></label>
        <label>보관본 공급가액<input type="search" name="savedSubtotal" maxlength="24"></label>
        <label>보관본 세액<input type="search" name="savedTax" maxlength="24"></label>
      </div><small>구분과 적요는 선택한 대조 방향의 기준 자료에서 찾습니다. 금액은 원 단위로 정확히 입력하세요. 반입은 음수입니다.</small></details>
    </form>
    <p>선택한 기준의 거래일로 조회합니다. 확정 매출·반입과 매출별 최신 보관본을 비교합니다. 반입은 음수로 표시합니다. 합산 명세서·외부 발송 여부는 제외합니다.</p>
    <strong role="status"></strong>
    <section><table class="comparisonTable"><thead><tr></tr></thead><tbody></tbody></table></section>
    <div class="buttons"><button data-close>닫기</button></div>`;
  const form=modal.querySelector("form"),f=form.elements,summary=modal.querySelector("[role=status]");
  const table=modal.querySelector("table"),head=table.querySelector("tr");
  comparisonHeaders.forEach(h=>add(head,"th",h));
  for(const p of db.parties.filter(p=>p.trade_side!=="purchase"))
    add(f.party,"option",p.name+" · "+p.code).value=p.id;
  f.source.value=source;
  f.from.value=from||"";
  f.to.value=to||"";
  f.party.value=party||"";
  if(f.party.selectedIndex<0)f.party.value="";
  let rows,shown=[];
  const print=db.permissions.includes("erp_finance_write")?add(modal.lastElementChild,"button","인쇄 미리보기"):null;
  if(print)print.onclick=()=>{
    const section=modal.querySelector("section"),scroll=section.scrollTop;
    const filters=draw();
    section.scrollTop=scroll;
    const selected=shown;
    if(!selected.length||selected.some(r=>r.issue))return;
    const caption=[f.source.selectedOptions[0].textContent,
      (f.from.value||"처음")+" ~ "+(f.to.value||"끝"),f.party.selectedOptions[0].textContent,
      f.status.selectedOptions[0].textContent,f.query.value.trim()?"검색 결과":"",
      form.querySelector("details").dataset.filtered?form.querySelector("summary").textContent:""
    ].filter(Boolean).join(" · ");
    comparisonPreview(selected,caption,summary.textContent,async()=>comparisonPrintError(db,await api(),filters,selected));
  };
  function draw(){
    const filters=Object.fromEntries(new FormData(form));
    const invalid=!f.from.validity.valid||!f.to.validity.valid||filters.from&&filters.to&&filters.from>filters.to;
    const badAmount=invalidComparisonAmount(filters),details=form.querySelector("details");
    const count=[...comparisonAmounts,"memo","reason","kind"].filter(k=>filters[k].trim()).length;
    details.dataset.filtered=count?String(count):"";
    details.querySelector("summary").textContent="열별 검색"+(count?" ("+count+"개 적용)":"");
    shown=!rows||invalid||badAmount?[]:filterStatementComparison(rows,filters);
    const blocked=new Set(shown.filter(r=>r.issue).map(r=>r.saleId)).size;
    if(print)print.disabled=!shown.length||blocked>0;
    drawComparisonTable(table,shown);
    modal.querySelector("section").scrollTop=0;
    const total=key=>shown.reduce((sum,r)=>sum+(r[key]?.gross??0n),0n);
    const current=total("live"),saved=total("saved");
    summary.textContent=!rows?"보관본의 거래 행을 확인할 수 없습니다.":invalid?"거래 기간을 확인하세요.":
      badAmount?"금액은 1,000 또는 -1,000처럼 입력하세요.":
      blocked?"원매출 "+blocked+"건 확인 필요 · 반입 연결을 확인할 때까지 합계와 인쇄를 보류합니다.":
      !shown.length?"해당하는 거래가 없습니다.":shown.length+"건 중 차이 "+shown.filter(r=>r.reasons.length).length+
      "건　·　전표 "+fmt(current)+"원　·　보관본 "+fmt(saved)+"원　·　차액(전표 − 보관본) "+fmt(current-saved)+"원";
    if(shown.length)colorTotals(summary);
    return filters;
  }
  try{rows=statementComparisonRows(db.finance);}catch{rows=null;}
  form.onsubmit=e=>{e.preventDefault();draw();};
  form.onreset=e=>{
    e.preventDefault();
    f.source.value=source;
    for(const input of form.querySelectorAll("input,select:not([name=source])"))input.value="";
    draw();
  };
  for(const input of form.querySelectorAll("select,[type=date]"))input.onchange=draw;
  for(const input of form.querySelectorAll("[type=search]"))bindSearchInput(input,draw);
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  draw();
  modal.showModal();
}

export function registerTotals(selected){
  const valid=selected.filter(availableStatement);
  const dates=valid.map(r=>r.sale.trade_date).sort();
  const subtotal=valid.reduce((sum,r)=>sum+r.sheet.subtotal,0n);
  const tax=valid.reduce((sum,r)=>sum+r.sheet.tax,0n);
  return {valid,from:dates[0],to:dates.at(-1),subtotal,tax,gross:subtotal+tax};
}

// Unlike a statement for selected sales, this register includes only transactions
// inside the period. A return from an earlier sale can be the only row for a party.
export function tradePeriodStatements(finance,{from,to,party="",excludeSaved=false}){
  const fail=error=>({documents:[],excluded:0,error});
  if(!from||!to||from>to)return fail("거래 시작일과 종료일을 확인하세요.");
  const invalid=()=>fail("원매출과 반입의 거래처·품목·전표번호·주문행·수량·단가·세액을 확인하세요. 집계를 중단했습니다.");
  const items=finance.entries.filter(e=>["sale","sale_return"].includes(e.kind)&&
    e.state==="posted"&&!e.reversal_id&&e.trade_date>=from&&e.trade_date<=to&&(!party||e.party_id===party));
  const ids=new Set(items.map(e=>e.id));
  if(ids.size!==items.length||ids.has(undefined)||ids.has(null))return invalid();
  const originals=new Set(items.map(e=>e.kind==="sale"?e.id:e.target_id));
  // Validate the entire return history of each relevant sale. Only the
  // original in-period IDs below may contribute to the printed totals.
  const entries=finance.entries.filter(e=>ids.has(e.id)||originals.has(e.id)||
    e.kind==="sale_return"&&originals.has(e.target_id));
  const issue=statementSourceIssue(entries,statementEntryIndex(finance.entries));
  if(issue==="반입 수량"||issue==="반입 세액")
    return fail("기간 밖의 확정분을 포함한 누적 "+issue+"이 원매출 한도를 초과해 집계를 중단했습니다.");
  if(issue==="전량 반입 세액")
    return fail("기간 밖의 확정분을 포함한 전량 반입 세액이 원매출 세액과 달라 집계를 중단했습니다.");
  if(issue)return fail("원매출과 연결된 반입·비용 감액의 "+issue+" 항목을 확인하세요. 집계를 중단했습니다.");
  const groups=new Map();
  let excluded=0,excludedGross=0n;
  for(const {sale,sheet,last} of statementRegisterRows({...finance,entries})){
    // An archive is evidence of a saved line, not proof of delivery or issuance.
    const history=last?.document?.lines;
    if(last&&(!Array.isArray(history)||history[0]?.id!==sale.id||history[0]?.kind!=="sale"||
      history.slice(1).some(e=>!e?.id||e.kind!=="sale_return"))){
      return fail("최근 보관본의 원매출과 반입 행을 확인하세요.");
    }
    const saved=new Set(history?.map(e=>e.id));
    if(last&&saved.size!==history.length)return fail("최근 보관본에 중복된 거래 행이 있습니다.");
    for(const [i,line] of sheet.lines.entries()){
      if(!ids.delete(line.id))continue;
      if(excludeSaved&&saved.has(line.id)){
        excluded++;
        excludedGross+=BigInt(sheet.rows[i][8]);
        continue;
      }
      if(!groups.has(sale.party_id))groups.set(sale.party_id,{party:sheet.party,code:sale.party_code,lines:[]});
      const group=groups.get(sale.party_id);
      if(group.party!==sheet.party||group.code!==sale.party_code)return invalid();
      const row=sheet.rows[i];
      group.lines.push({row,source:line,adjustment:line.kind==="sale_return"&&!!sheet.charge,archived:saved.has(line.id),code:sheet.codes.get(row),
        label:sheet.itemLabels.get(row),original:line.kind==="sale_return"?sale.reference:""});
    }
  }
  if(ids.size)return invalid();
  const documents=[];
  for(const {party,code,lines} of groups.values()){
    lines.sort((a,b)=>a.source.trade_date.localeCompare(b.source.trade_date)||
      (a.source.serial??a.source.price_order)-(b.source.serial??b.source.price_order));
    const rows=lines.map(l=>l.row);
    const sum=index=>rows.reduce((n,row)=>n+BigInt(row[index]),0n);
    const sales=lines.filter(l=>l.source.kind==="sale").length;
    documents.push({party,rows,subtotal:sum(6),tax:sum(7),
      codes:new Map(lines.map(l=>[l.row,l.code])),itemLabels:new Map(lines.map(l=>[l.row,l.label])),
      period:{byTrade:true,from,to,code,sales,returns:rows.length-sales,adjustments:lines.filter(l=>l.adjustment).length,last:rows.at(-1)[0],
        excludeSaved,archived:lines.filter(l=>l.archived).length,
        archivedRows:new Set(lines.filter(l=>l.archived).map(l=>l.row)),
        originals:new Map(lines.filter(l=>l.original).map(l=>[l.row,l.original]))}});
  }
  documents.sort((a,b)=>a.period.code.localeCompare(b.period.code,"ko",{numeric:true}));
  return {documents,excluded,excludedGross};
}

export function groupedStatements(selected){
  if(selected.some(r=>r.sheet.blocked))return [];
  const groups=new Map(),seen=new Set();
  for(const row of selected){
    const {sale,sheet}=row;
    if(sheet.canceled||sheet.revision||sale.kind!=="sale"||sale.state!=="posted"||sale.reversal_id)continue;
    if(!sale.id||!sale.party_id||!sale.party_code||!sale.trade_date||seen.has(sale.id))return [];
    seen.add(sale.id);
    if(!groups.has(sale.party_id))groups.set(sale.party_id,[]);
    const group=groups.get(sale.party_id);
    if(group.length&&(group[0].sale.party_code!==sale.party_code||group[0].sheet.party!==sheet.party))return [];
    group.push(row);
  }
  return [...groups.values()].map(members=>{
    const ordered=originalManualOrder(members);
    const group=ordered||members.sort((a,b)=>a.sale.trade_date.localeCompare(b.sale.trade_date)||a.sale.price_order-b.sale.price_order);
    const voucher=ordered?.[0].sale.voucher_ref;
    const {from,to,subtotal,tax}=registerTotals(group);
    if(voucher){
      // Display the shared reference only on this preview. Do not rewrite archived
      // documents, individual line keys, linked return references or lookup maps.
      const rows=[],codes=new Map(),itemLabels=new Map();
      for(const {sheet} of group)for(const [i,row] of sheet.rows.entries()){
        const display=[...row];
        if(i===0)display[1]=voucher;
        rows.push(display);
        codes.set(display,sheet.codes.get(row));
        itemLabels.set(display,sheet.itemLabels.get(row));
      }
      return {partyId:group[0].sale.party_id,party:group[0].sheet.party,subtotal,tax,rows,codes,itemLabels,
        period:{code:group[0].sale.party_code,count:group.length,from,to,voucher}};
    }
    return {partyId:group[0].sale.party_id,party:group[0].sheet.party,subtotal,tax,rows:group.flatMap(r=>r.sheet.rows),
      codes:new Map(group.flatMap(r=>[...(r.sheet.codes||[])])),
      itemLabels:new Map(group.flatMap(r=>[...(r.sheet.itemLabels||[])])),
      period:{code:group[0].sale.party_code,count:group.length,from,to}};
  });
}

// A request is for one customer. Never silently omit selected vouchers or
// use the original invoice total when part of the amount has been settled.
export function selectedBill(selected,entries){
  return reviewBill(selected,entries,groupedStatements(selected));
}

function reviewBill(selected,entries,groups){
  if(groups.length!==1||groups[0].period.count!==selected.length){
    return {error:"같은 매출처 코드의 확정 매출만 중복 없이 선택하세요."};
  }
  const pending=new Set(entries.filter(e=>e.state==="draft").map(e=>e.target_id));
  let due=0n;
  for(const {sale,sheet} of selected){
    if(pending.has(sale.id))return {error:sale.reference+" · 연결된 미확정 초안을 확인하세요."};
    if(!Number.isSafeInteger(sale.remaining)||sale.remaining<=0||BigInt(sale.remaining)>sheet.subtotal+sheet.tax){
      return {error:sale.reference+" · 현재 미수와 반품 반영 금액을 확인하세요. 완납된 전표는 선택에서 해제하세요."};
    }
    due+=BigInt(sale.remaining);
  }
  return {due,party:groups[0].party,code:groups[0].period.code};
}

function printRegister(selected,bill,review){
  if(document.getElementById("statementPrint"))return;
  const {valid,from,to,subtotal,tax,gross}=registerTotals(selected);
  if(!valid.length)return;
  const modal=document.createElement("dialog");
  modal.id="statementPrint";
  modal.setAttribute("aria-label",bill?"선택자료 청구서 미리보기":"거래명세서 대장 인쇄");
  const buttons=add(modal,"div");
  buttons.className="buttons";
  if(bill){
    const label=add(buttons,"label","청구서 작성일");
    label.className="statementDate";
    const date=add(label,"input");
    date.type="date";date.name="billDate";date.required=true;
    date.min="0001-01-01";date.max="9999-12-31";
    // An untouched statement date and an explicit blank both use the bill's own default.
    const shared=bill.statementDate;
    date.value=shared?.custom?shared.value:bill.day;
    if(shared){
      add(label,"span","지정일은 같은 선택의 명세서에도 적용");
      let edited=false;
      date.addEventListener("input",()=>{edited=true;});
      modal.addEventListener("close",()=>{
        if(edited&&date.validity.valid&&date.value){
          shared.value=date.value;
          shared.custom=true;
        }
      });
    }
    const itemLabel=add(buttons,"label","품목 표시");
    itemLabel.className="statementDate";
    const mode=add(itemLabel,"select");
    mode.name="billItems";
    mode.title="이 브라우저에서 로그인 계정별로 거래명세서와 품목 표시를 공유합니다.";
    for(const [value,text] of [["date","매출일만"],["dateName","거래일자와 품목명"],["codeName","코드와 품목명"]]){
      add(mode,"option",text).value=value;
    }
    date.oninput=()=>{
      const valid=date.validity.valid&&!!date.value;
      print.disabled=!valid;
      page.hidden=!valid;
      stamp.textContent=valid?"작성일　"+date.value+"　·　"+bill.party+" 귀중　·　"+bill.code:"";
    };
  }
  add(buttons,"button","닫기").onclick=()=>modal.close();
  const print=add(buttons,"button","인쇄");
  print.dataset.print="";
  confirmPrint(modal,print,review);
  const page=add(modal,"section");
  add(page,"h2",bill?"청구서 · 검토용":"거래명세서 대장");
  const stamp=bill?add(page,"p"):null;
  if(bill)buttons.querySelector("[name=billDate]").oninput();
  add(page,"p","소일브릿지　·　선택 매출일 "+from+(from===to?"":" ~ "+to)+"　·　"+valid.length+"건");
  const selectionNote=bill&&statementSelectionNote(valid);
  if(selectionNote)add(page,"p","청구 범위"+selectionNote);
  add(page,"p",bill?"조회 시점의 반품과 수금·차감을 반영한 선택 매출 기준입니다. 실제 발행·발송은 하지 않습니다.":
    "조회 시점 확정 반품 반영 · 취소 전표 제외 · 보관 상태와 외부 발송 여부는 별개입니다.");
  const table=add(page,"table"),head=add(add(table,"thead"),"tr"),body=add(table,"tbody");
  const headers=bill?["매출일","전표번호","공급가액","세액","합계","수금·차감","청구 잔액"]:
    ["매출일","전표번호","매출처 · 코드","보관 상태","공급가액","세액","합계","현재 미수"];
  for(const h of headers)add(head,"th",h);
  for(const {sale,sheet,state} of valid){
    const tr=add(body,"tr");
    const amount=sheet.subtotal+sheet.tax;
    const cells=[sale.trade_date,sale.reference,...(bill?[]:[sheet.party+" · "+sale.party_code,state]),
      fmt(sheet.subtotal),fmt(sheet.tax),fmt(amount),...(bill?[fmt(amount-BigInt(sale.remaining))]:[]),
      sale.remaining==null?"—":fmt(sale.remaining)];
    cells.forEach((v,i)=>statementCell(add(tr,"td",v),headers[i],v));
  }
  if(bill){
    const mode=buttons.querySelector("[name=billItems]");
    const drawBillItems=()=>{
      const title=mode.value==="date"?headers[0]:mode.selectedOptions[0].text;
      head.cells[0].textContent=title;
      valid.forEach(({sale,sheet},i)=>{
        const cell=body.rows[i].cells[0],source=sheet.rows[0];
        cell.dataset.label=title;
        cell.textContent=mode.value==="codeName"?(sheet.codes.get(source)||"—"):sale.trade_date;
        if(mode.value!=="date"){
          add(cell,"br");
          add(cell,"span",sheet.itemLabels.get(source)?.name||"품목명 미등록");
        }
      });
    };
    mode.value=loadStatementOptions(bill.actor).billItems??"date";
    drawBillItems();
    mode.onchange=()=>{
      drawBillItems();
      saveStatementOptions(bill.actor,{billItems:mode.value});
    };
  }
  add(page,"h3","공급가액 "+fmt(subtotal)+"원　세액 "+fmt(tax)+"원　합계 "+fmt(gross)+"원");
  if(bill)add(page,"h3","수금·차감 "+fmt(gross-bill.due)+"원　청구 잔액 "+fmt(bill.due)+"원");
  page.querySelectorAll("h3").forEach(colorTotals);
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
  return modal;
}

function archiveStamp(last){
  const time=Date.parse(last?.saved_at);
  return Number.isFinite(time)?new Date(time+32400000).toISOString().slice(0,16).replace("T"," "):"";
}

function registerDescription(sheet){
  const memo=sheet.rows[0]?.[3];
  if(!sheet.charge||memo?.includes(sheet.charge))return memo;
  return [sheet.charge,memo].filter(Boolean).join(" · ");
}

export function registerColumnMatch({sale,sheet,last},fields){
  if(fields.savedFrom||fields.savedTo){
    const saved=archiveStamp(last).slice(0,10);
    if(!saved||fields.savedFrom&&saved<fields.savedFrom||fields.savedTo&&saved>fields.savedTo)return false;
  }
  const match=(value,q)=>String(value??"").toLowerCase().includes((q||"").trim().toLowerCase());
  const exact=(n,q)=>!q?.trim()||n!=null&&String(n)===q.trim().replaceAll(",","");
  return match(sale.reference,fields.number)&&match(sheet.party+" "+sale.party_code,fields.buyer)&&
    match(registerDescription(sheet),fields.description)&&exact(sheet.subtotal,fields.amount)&&
    exact(sheet.tax,fields.vat)&&exact(sheet.blocked?null:sale.remaining,fields.due);
}

// Use the sheet's own item code, including for a canceled, archived sale.
// Earlier archives may have no code. Never mix in today's product master.
// Search the selected document's lines, never internal slip notes.
export function statementLookupFields({search,sale,sheet}){
  return [search,sale.balju_order,sale.balju_line,sale.trade_date,
    ...sheet.rows.flatMap((row,i)=>[row[2],row[3],sheet.codes.get(row),sheet.lines[i].memo])];
}

export function statementLookupLines(sheet){
  return sheet.rows.map(row=>[row[0],row[1],row[2],sheet.codes.get(row)||"—",...row.slice(3)]);
}

// The sales book is fixed in this lookup. Keep the visible column order.
const issueSortFields=[
  ["day",r=>r.sale.trade_date],["number",r=>r.sale.reference],null,
  ["description",r=>registerDescription(r.sheet)],["subtotal",r=>r.sheet.subtotal],["tax",r=>r.sheet.tax],
  ["gross",r=>r.sheet.blocked?null:r.sheet.subtotal+r.sheet.tax],["due",r=>r.sheet.blocked||r.sale.remaining==null?null:BigInt(r.sale.remaining)],
  ["state",r=>r.state],["saved",r=>archiveStamp(r.last)?Date.parse(r.last.saved_at):null]
];
export function statementLookupOrder(value){
  return lookupOrder(issueSortFields,value);
}

function bindIssueOrder(actor,thead,select,render){
  const storageKey="erp.statement.lookupOrder."+actor;
  const buttons=[];
  select.replaceChildren(new Option("최근 등록순",""));
  for(const [index,field] of issueSortFields.entries()){
    if(!field)continue;
    const [key]=field,th=thead.children[index],label=th.textContent;
    select.add(new Option(label+" 오름차순",key));
    select.add(new Option(label+" 내림차순","-"+key));
    th.replaceChildren();
    const button=add(th,"button",label);
    button.type="button";
    button.dataset.issueSort=key;
    buttons.push({th,button,label,key});
    button.onclick=()=>{
      select.value=select.value===key?"-"+key:key;
      save();
      render();
    };
  }
  try{
    if(actor!=null)select.value=statementLookupOrder(localStorage.getItem(storageKey)).key;
  }catch{}
  function save(){
    const value=statementLookupOrder(select.value).key;
    if(actor==null)return;
    try{
      if(value)localStorage.setItem(storageKey,value);
      else localStorage.removeItem(storageKey);
    }catch{}
  }
  select.onchange=save;
  return {
    reset(){select.value="";save();},
    apply(rows){
      const {key:value,compare}=statementLookupOrder(select.value);
      for(const {th,button,label,key} of buttons){
        if(value===key||value==="-"+key)th.setAttribute("aria-sort",value===key?"ascending":"descending");
        else th.removeAttribute("aria-sort");
        button.title=label+(value===key?" 내림차순":" 오름차순");
      }
      if(compare)rows.sort(compare);
    }
  };
}

function issueListFocus(modal,body,footer,query){
  const panel=document.createElement("div"),small=matchMedia("(max-width:760px)");
  panel.className="issueLines";
  panel.setAttribute("role","region");
  panel.setAttribute("aria-label","선택 명세서 품목 상세");
  panel.setAttribute("aria-live","polite");
  const labels=["거래일","전표번호","구분","품목코드","품목명 / 적요","수량","단가","공급가액","세액","합계"];
  let current;
  function place(){
    if(!current)return;
    if(small.matches)current.lastElementChild.append(panel);
    else footer.before(panel);
  }
  function select(row,{sale,sheet}){
    if(!row||row===current)return;
    current?.classList.remove("issueSelected");
    current=row;
    row.classList.add("issueSelected");
    panel.replaceChildren();
    if(sheet.blocked){
      add(panel,"strong",sale.reference+" · "+statementIssue);
      place();
      return;
    }
    const title=sheet.canceled?"취소 · 보관본 "+sheet.revision+"차":"품목 상세";
    add(panel,"strong",sale.reference+" · "+title);
    const grid=add(panel,"div");
    grid.className="issueGrid";
    for(const label of labels)add(grid,"b",label);
    for(const [index,values] of statementLookupLines(sheet).entries()){
      const label=sheet.itemLabels.get(sheet.rows[index]);
      if(label)values[4]=label.name;
      const item=add(grid,"div");
      values.forEach((v,i)=>{
        const value=add(item,"span",v==null?"—":i>=5?fmt(v):v);
        value.dataset.label=labels[i];
        if(statementAmounts.has(labels[i]))markAmount(value,v);
        if(labels[i]==="구분")value.dataset.tradeTone=sheet.lines[index].kind==="sale"?"sale":"return";
      });
      if(label){
        const info=add(item,"small","단위 "+(label.unit||"—")+"　·　적요 "+(sheet.lines[index].memo||"—"));
        info.className="issueLineInfo";
      }
    }
    place();
    panel.scrollTop=0;
  }
  function step(event,button){
    if(!button||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.isComposing||event.keyCode===229)return;
    event.preventDefault();
    button.focus();
  }
  query.onkeydown=e=>{if(e.key==="ArrowDown")step(e,body.querySelector("button"));};
  small.addEventListener("change",place);
  modal.addEventListener("close",()=>small.removeEventListener("change",place),{once:true});
  return {
    clear(){current=null;panel.remove();},
    attach(row,detail,record){
      const focus=()=>select(row,record);
      detail.onfocus=focus;
      detail.setAttribute("aria-haspopup","dialog");
      detail.onkeydown=e=>{
        if(e.key==="ArrowDown")step(e,row.nextElementSibling?.querySelector("button"));
        if(e.key==="ArrowUp")step(e,row.previousElementSibling?.querySelector("button")||query);
      };
      row.onclick=focus;
      row.ondblclick=e=>{
        if(!small.matches&&!e.target.closest("button"))detail.click();
      };
      if(!current)focus();
    }
  };
}

export function showTradePeriod(db,filters,seller=null,api){
  if(!db.permissions.includes("erp_finance_write")||document.getElementById("statementPeriod"))return;
  if(seller&&(!seller.id||seller.trade_side==="purchase"))return;
  const dialog=document.createElement("dialog");
  dialog.id="statementPeriod";
  dialog.setAttribute("aria-labelledby","statementPeriodTitle");
  dialog.innerHTML=`<h2 id="statementPeriodTitle">기간별 거래 집계</h2>
    <form>
      <label>거래 시작일<input name="from" type="date" required min="0001-01-01" max="9999-12-31"></label>
      <label>거래 종료일<input name="to" type="date" required min="0001-01-01" max="9999-12-31"></label>
      <label>매출처<select name="party"></select></label>
      <label class="exclude"><input type="checkbox" name="excludeSaved">최근 보관본에 포함된 행 제외</label>
    </form>
    <p>기간 안의 매출·반입·비용 감액만 계산합니다. 대장의 검색어와 선택은 적용하지 않습니다.</p>
    <div class="periodSearch">
      <input type="search" name="customerSearch" placeholder="거래처명 · 코드 검색" aria-label="집계 매출처 검색" maxlength="100">
      <button type="button" data-only aria-pressed="false">선택 보기</button>
    </div>
    <div class="periodHeader"><label><input type="checkbox" data-all>표시 전체 선택</label><span data-count></span></div>
    <section aria-label="매출처별 집계"></section>
    <div class="buttons"><span role="status"></span><button type="button" data-close>닫기</button>
      <button type="button" class="primary" data-preview>선택 미리보기</button></div>`;
  const form=dialog.querySelector("form"),f=form.elements;
  const list=dialog.querySelector("section"),count=dialog.querySelector("[data-count]");
  const all=dialog.querySelector("[data-all]"),preview=dialog.querySelector("[data-preview]");
  const status=dialog.querySelector("[role=status]");
  const today=db.asOf.slice(0,10);
  if(seller){
    dialog.querySelector("h2").textContent="기간 내 거래명세표 하나로";
    dialog.querySelector("p").textContent="이 매출처의 기간 내 확정 매출·반입·비용 감액을 거래일 기준으로 합산합니다. 원장의 검색어·분류·품목 선택은 적용하지 않습니다.";
    f.from.value=filters.from;
    f.to.value=filters.to;
    f.party.add(new Option(seller.name+" · "+seller.code,seller.id));
    f.party.disabled=true;
  }else{
    f.to.value=filters.to.value||today;
    f.from.value=filters.from.value||f.to.value.slice(0,8)+"01";
    for(const option of filters.party.options)f.party.append(option.cloneNode(true));
    f.party.value=filters.party.value;
  }
  const search=dialog.querySelector("[name=customerSearch]"),only=dialog.querySelector("[data-only]");
  let statementDate,rows=[],checkedOnly=false,message="";
  const selected=()=>rows.filter(row=>row.check.checked).map(row=>row.doc);
  function tick(){
    const chosen=selected();
    statementDate=statementDateFor(statementDate,chosen,f.to.value);
    if(!chosen.length)checkedOnly=false;
    only.disabled=!chosen.length;
    only.textContent=checkedOnly?"목록 복귀":"선택 보기";
    only.setAttribute("aria-pressed",String(checkedOnly));
    search.disabled=checkedOnly;
    const tokens=search.value.trim().normalize("NFKC").toLowerCase().split(/\s+/);
    let shown=0,marked=0;
    for(const {article,check,key} of rows){
      article.hidden=checkedOnly?!check.checked:!tokens.every(t=>key.includes(t));
      if(!article.hidden){shown++;if(check.checked)marked++;}
    }
    const hidden=chosen.length-marked;
    count.textContent=rows.length&&!shown?"일치하는 매출처가 없습니다.":
      (shown<rows.length?"표시 "+shown+"곳 · ":"")+message;
    all.disabled=!shown;
    all.checked=!!shown&&marked===shown;
    all.indeterminate=!!marked&&!all.checked;
    preview.disabled=!chosen.length||!!hidden;
    const gross=chosen.reduce((n,d)=>n+d.subtotal+d.tax,0n);
    status.textContent=chosen.length?`선택 ${chosen.length}곳 · 합계 ${fmt(gross)}원`:"미리볼 매출처를 선택하세요.";
    const savedCount=chosen.reduce((n,d)=>n+d.period.archived,0);
    if(savedCount)status.textContent+=` · 최근 보관본 포함 ${savedCount}건 · 발행 여부 별도 확인`;
    if(hidden)status.textContent+=` · 숨긴 선택 ${hidden}곳을 ‘선택 보기’에서 확인하세요.`;
    status.classList.toggle("hasHidden",!!hidden);
    if(!rows.length)status.textContent="";
  }
  function draw(){
    rows=[];
    search.value="";
    list.replaceChildren();
    list.scrollTop=0;
    const result=tradePeriodStatements(db.finance,{from:f.from.value,to:f.to.value,party:seller?.id||f.party.value,
      excludeSaved:f.excludeSaved.checked});
    const {documents,excluded,excludedGross}=result;
    message=result.error||`매출처 ${documents.length}곳`+(excluded?` · 보관 행 ${excluded}건 제외 · 제외 금액 ${fmt(excludedGross)}원`:"");
    if(!documents.length&&!result.error){
      const partyName=f.party.value?f.party.selectedOptions[0].textContent:"전체 매출처";
      add(list,"p",`${partyName} · ${f.from.value} ~ ${f.to.value} · `+(excluded?
        `확정 매출·반입·비용 감액 ${excluded}건이 모두 최근 보관본에 포함되어 제외됐습니다.`:
        "기간에 해당하는 확정 매출·반입·비용 감액이 없습니다."));
    }
    for(const doc of documents){
      const {period,subtotal,tax}=doc;
      const article=add(list,"article");
      const label=add(article,"label"),check=add(label,"input");
      check.type="checkbox";
      check.onchange=()=>{
        tick();
        if(article.hidden)(checkedOnly?only:search).focus();
      };
      add(label,"span",doc.party+" · "+period.code);
      add(label,"strong",fmt(subtotal+tax)+"원");
      const detail=add(article,"details");
      add(detail,"summary",`매출 ${period.sales}건 · ${deductionCounts(period.returns,period.adjustments)} · 보관 행 ${period.archived}건`);
      for(const row of doc.rows){
        const line=add(detail,"div");
        const original=period.originals.get(row);
        add(line,"span",row[0]+" · "+row[1]+" · "+row[2]+(original?" (원매출 "+original+")":"")+
          (period.archivedRows.has(row)?" · 최근 보관본 포함":""));
        add(line,"b",fmt(row[8])+"원");
      }
      const key=(doc.party+" "+period.code).normalize("NFKC").toLowerCase();
      rows.push({check,doc,article,key});
    }
    tick();
  }
  all.onchange=()=>{
    for(const row of rows)if(!row.article.hidden)row.check.checked=all.checked;
    tick();
  };
  bindSearchInput(search,()=>{tick();list.scrollTop=0;});
  only.onclick=()=>{checkedOnly=!checkedOnly;tick();list.scrollTop=0;};
  form.onsubmit=e=>e.preventDefault();
  form.oninput=draw;
  preview.onclick=()=>{
    if(rows.some(row=>row.check.checked&&row.article.hidden))return;
    const docs=selected();
    if(docs.length&&form.reportValidity())printStatement(docs,{statementDate,
      review:printReview(db,api,[],{from:f.from.value,to:f.to.value,codes:docs.map(d=>d.period.code)})},db.actor);
  };
  dialog.querySelector("[data-close]").onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  draw();
  dialog.showModal();
}

export function statementReturnBlock(sales,entries){
  const ids=new Set(sales.map(r=>r.id).filter(Boolean));
  let posted=0,draft=0;
  for(const r of entries){
    if(r.kind!=="sale_return"||!ids.has(r.target_id)||r.reversal_id||r.factor===-1)continue;
    if(r.state==="draft")draft++;
    if(r.state==="posted")posted++;
  }
  const reasons=[draft&&"반입 초안 "+fmt(draft)+"건",posted&&"확정 반입 "+fmt(posted)+"건"].filter(Boolean);
  return reasons.length?"선택한 매출에 "+reasons.join(", ")+"이 있어 복사할 수 없습니다.":"";
}

export function statementCopyReason(selected,entries){
  const blocked=statementReturnBlock(selected.map(r=>r.sale),entries);
  if(blocked)return blocked;
  if(selected.some(({sale:r})=>r.booking_batch||r.balju_order||r.balju_line||r.balju_link))
    return "발주모아 연결 매출은 새 매출로 복사할 수 없습니다.";
  if(selected.some(({sale:r})=>r.movement_id))return "물류 수불에 연결된 매출은 새 매출로 복사할 수 없습니다.";
  return "복사하려면 반품·연동이 없는 수기 매출 전표 한 건의 모든 품목을 선택하세요.";
}

export function statementRegister(db,view,api,refresh,ledgerRows=null,originHistory=null,copySale=null){
  // An ERP statement already has a source sale. A manual slip can look up
  // its history, but must never import it as a second sale or issue a revision.
  const lookup=typeof originHistory==="function";
  const draftDay=lookup?document.querySelector("#moneyDialog[open] [name=date]")?.value:"";
  const draftSku=lookup?document.querySelector("#moneyDialog[open] select[name=sku]:enabled")?.value:"";
  const product=draftSku&&db.finance.products.find(p=>p.id===draftSku);
  if(lookup){
    const form=document.querySelector("#moneyDialog[open]");
    if(!view.scope||!form||form.querySelector("[name=kind]")?.value!=="sale"||
        form.querySelector("[name=party]")?.value!==view.scope||
        document.querySelector("dialog[open]:not(#moneyDialog)"))return;
    ledgerRows=statementRegisterRows(db.finance,view.scope);
  }else if(document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog"),write=!lookup&&db.permissions.includes("erp_finance_write");
  modal.id="statementRegister";
  modal.setAttribute("aria-label",lookup?"매출처 거래명세서 내역":"거래명세서 대장");
  modal.innerHTML=`<h2>거래명세서 대장 · 매출 전표별</h2>
    <form class="buttons">
      <label>매출 시작일<input name="from" type="date"></label>
      <label>매출 종료일<input name="to" type="date"></label>
      <label>매출처<select name="party"><option value="">전체 매출처</option></select></label>
      <label>보관 상태<select name="state"><option value="">전체 상태</option>
        <option>미보관</option><option>보관 일치</option><option>보관 후 변경</option><option>취소 · 보관본</option><option>확인 필요</option></select></label>
      ${draftDay?'<label>입력 중인 거래일과 비교<select name="dayMatch"><option value="">거래일 전체</option><option value="same">거래일 일치</option><option value="different">거래일 다름</option></select></label>':""}
      ${product?'<label>입력 중인 품목과 비교<select name="skuMatch"><option value="">품목 전체</option><option value="same">동일 품목</option><option value="different">다른 품목</option><option value="missing">품목 미지정</option><option value="charge">택배비·수수료</option></select></label>':""}
      <label>전표번호 · 거래처 · 품목${lookup?" · 적요":""} · 주문번호 · 주문행<input name="query" type="search" maxlength="256" placeholder="주문번호:SO-01 주문행:ROW-1" title="원매출 기준 전표번호:SB-01 전표행번호:SB-01-02 · 발주모아 주문번호와 주문행도 대소문자까지 정확히 입력하세요."></label>
      <button type="submit">조회</button><button type="reset">초기화</button>
      ${!ledgerRows?'<button type="button" data-compare aria-haspopup="dialog">전표 대조</button>':""}
      ${write&&!ledgerRows?'<button type="button" data-period aria-haspopup="dialog">기간별 거래 집계</button>':""}
      <details class="registerFilters"><summary>열별 검색 · 정렬</summary><div>
        <label>전표번호<input name="number" type="search" maxlength="80"></label>
        <label>거래처명 · 코드<input name="buyer" type="search" maxlength="80"></label>
        <label>거래내역<input name="description" type="search" maxlength="80"></label>
        <label>공급가액<input name="amount" type="search" maxlength="25" placeholder="정확한 금액"></label>
        <label>세액<input name="vat" type="search" maxlength="25" placeholder="정확한 금액"></label>
        <label>현재 미수<input name="due" type="search" maxlength="25" placeholder="정확한 금액"></label>
        <label>최종 보관 시작일<input name="savedFrom" type="date"></label>
        <label>최종 보관 종료일<input name="savedTo" type="date"></label>
        <label>정렬<select name="registerOrder"><option value="">최근 등록순</option><option value="number">전표번호순</option>
        <option value="day">매출일순</option><option value="saved">최종 보관 최신순</option></select></label>
        <small>보관일은 한국 시간 기준입니다. 기간을 지정하면 미보관 건은 제외합니다.</small>
      </div></details>
    </form>
    <section><p>전표번호를 눌러 현재 내역과 보관 이력을 확인하세요. 매출일 기준 · 확정 반품 반영 · 외부 미발송</p>
      <div><table><thead><tr></tr></thead><tbody></tbody></table></div></section>
    <div class="buttons"><span role="status"></span><button type="button" data-close>닫기</button></div>`;
  const form=modal.querySelector("form"),f=form.elements,footer=modal.lastElementChild;
  if(!ledgerRows)form.querySelector("[data-compare]").onclick=()=>compareStatements(db,
    {source:"saved",from:f.from.value,to:f.to.value,party:f.party.value},api);
  if(write&&!ledgerRows)form.querySelector("[data-period]").onclick=()=>showTradePeriod(db,f,null,api);
  const summary=footer.firstElementChild,body=modal.querySelector("tbody"),thead=modal.querySelector("thead tr");
  const headers=[...(write?["선택"]:[]),"매출일","전표번호","매출처 · 코드","거래내역","공급가액","세액","합계","현재 미수","보관 상태","최근 보관 (한국)"];
  headers.forEach(label=>add(thead,"th",label));
  for(const p of db.parties.filter(p=>p.trade_side!=="purchase")){
    if(lookup&&p.id!==view.scope)continue;
    add(f.party,"option",p.name+" · "+p.code).value=p.id;
  }
  if(view.scope)f.party.value=view.scope;
  if(f.party.selectedIndex<0)f.party.value="";
  f.from.value=view.from||"";
  f.to.value=view.to||"";
  const rows=ledgerRows??statementRegisterRows(db.finance);
  if(lookup){
    if(f.party.value!==view.scope)return;
    f.party.disabled=true;
    modal.querySelector("h2").textContent="매출처 거래명세서 내역";
    if(product){
      const heading=modal.querySelector("h2");
      heading.textContent+=" · "+product.code+" "+product.name;
      heading.style.overflowWrap="anywhere";
    }
    modal.querySelector("section p").textContent=(draftDay?"작성 중 거래일 "+draftDay+" · ":"")+"행을 선택하면 품목 상세가 표시됩니다. 전표번호로 원매출과 보관본을 확인하세요. 이미 장부에 기록된 거래는 다시 추가하지 않습니다.";
  }else if(ledgerRows){
    modal.querySelector("h2").textContent="거래처원장 · 조회 매출 명세서";
    modal.querySelector("section p").textContent="원장에서 조회한 매출만 표시합니다. 기간 밖의 확정 반입도 포함됩니다. 보관 상태를 확인하고 건별 또는 합산해 미리보세요. 실제 발송은 하지 않습니다.";
    f.party.disabled=true;
  }
  const focus=lookup?issueListFocus(modal,body,footer,f.query):null;
  const order=lookup?bindIssueOrder(db.actor,thead,f.registerOrder,render):null;
  let statementDate,shown=[],chosen=new Set(),all,print,groupPrint,registerPrint,billPrint,excel,busy=false;
  // A sort can replace the checkboxes. Track the record, not its row position.
  const picks=new WeakMap();
  let activeRow;
  function restoreAfterPrint(preview){
    if(!preview)return;
    const target=chosen.has(activeRow)?activeRow:shown.findLast(r=>chosen.has(r));
    preview.addEventListener("close",()=>{
      const pick=picks.get(target);
      if(!modal.open||!pick?.isConnected||!pick.checked||!chosen.has(target))return;
      pick.focus({preventScroll:true});
      pick.scrollIntoView({block:"nearest",inline:"nearest"});
    },{once:true});
  }
  let copy,pendingCopy;
  function copySource(){
    if(!copy||!chosen.size||chosen.size>10)return;
    const rows=[...chosen];
    if(rows.some(row=>!shown.includes(row)||row.sheet.canceled||row.sheet.lines.length!==1))return;
    return copySale.prepare(rows.map(row=>row.sale));
  }
  function tick(){
    // A new selection or search invalidates even a request for the same rows.
    pendingCopy=null;
    const available=shown.filter(availableStatement);
    const blocked=shown.filter(r=>r.sheet.blocked).length;
    const selected=available.filter(r=>chosen.has(r));
    statementDate=statementDateFor(statementDate,selected);
    const sum=items=>items.reduce((s,r)=>s+r.sheet.subtotal+r.sheet.tax,0n);
    summary.textContent="확정 "+available.length+"건 "+fmt(sum(available))+"원 · 취소 보관 "+(shown.length-available.length-blocked)+"건";
    if(blocked)summary.textContent+=" · 확인 필요 "+blocked+"건 제외 · "+statementIssue;
    if(!write){colorTotals(summary);return;}
    all.disabled=!available.length||blocked>0;
    all.checked=!!available.length&&selected.length===available.length;
    all.indeterminate=!!selected.length&&!all.checked;
    print.disabled=groupPrint.disabled=registerPrint.disabled=billPrint.disabled=!selected.length;
    excel.disabled=busy||!selected.length||selected.length>100;
    if(copy)copy.disabled=busy||!copySource();
    summary.textContent+=" · 선택 "+selected.length+"건 "+fmt(sum(selected))+"원";
    colorTotals(summary);
    summary.append(statementSelectionNote(selected));
    const archiveNote=statementArchiveNote(selected);
    if(archiveNote)summary.append(" · "+archiveNote);
    if(copy&&selected.length&&!busy&&copy.disabled)summary.append(" · "+statementCopyReason(selected,db.finance.entries));
    if(selected.length>100)summary.append(" · 엑셀은 100건까지 선택하세요.");
  }
  if(write){
    all=add(thead.firstElementChild,"input");
    all.type="checkbox";all.setAttribute("aria-label","조회 내역 전체 선택");
    all.onchange=()=>{
      chosen=new Set(all.checked&&!all.disabled?shown.filter(availableStatement):[]);
      body.querySelectorAll("input").forEach(c=>c.checked=all.checked);
      tick();
    };
    print=add(footer,"button","선택 인쇄 메뉴");
    if(copySale&&!ledgerRows){
      copy=add(footer,"button","새 매출로 복사");
      copy.type="button";
      copy.title="반품·연동 내역이 없는 수기 매출 한 전표의 모든 품목을 선택하세요. 새 입력창만 열립니다.";
      copy.setAttribute("aria-haspopup","dialog");
      copy.onclick=async()=>{
        const lines=copySource();
        if(!lines||busy||pendingCopy)return;
        const request=pendingCopy=Symbol();
        copy.disabled=excel.disabled=true;
        summary.textContent="원전표와 반입 내역을 확인하고 있습니다.";
        let error,fresh;
        try{
          fresh=await api();
          if(!modal.open||pendingCopy!==request)return;
          error=copySale.verify(db,fresh,lines);
        }catch{
          error="원전표를 확인하지 못했습니다. 다시 시도하세요.";
        }
        if(!modal.open||pendingCopy!==request)return;
        tick();
        if(document.querySelector("dialog[open]:not(#statementRegister)"))return;
        if(error){
          summary.textContent=error;
          copy.focus({preventScroll:true});
          summary.scrollIntoView({block:"nearest"});
          return;
        }
        modal.close();
        copySale.open(lines,fresh);
      };
    }
    const reviewFor=rows=>printReview(db,api,rows.map(r=>r.sale.id));
    print.className="primary";
    print.onclick=()=>{
      const selected=shown.filter(r=>chosen.has(r)&&availableStatement(r));
      if(selected.length)restoreAfterPrint(printStatement(selected.map(r=>r.sheet),
        {statementDate,lineScope:statementPrintScope(selected),review:reviewFor(selected)},db.actor));
    };
    groupPrint=add(footer,"button","거래처별 집계 인쇄");
    if(ledgerRows){
      print.textContent="선택자료 건별로";
      groupPrint.textContent="선택자료 하나로";
    }
    groupPrint.onclick=()=>{
      const selected=shown.filter(r=>chosen.has(r));
      const documents=groupedStatements(selected);
      if(!documents.length){
        summary.textContent="선택한 매출의 거래처 코드와 전표 정보를 확인하세요.";
        return;
      }
      restoreAfterPrint(printStatement(documents,{statementDate,lineScope:statementPrintScope(selected),review:reviewFor(selected)},db.actor));
    };
    registerPrint=add(footer,"button","선택 대장 인쇄");
    billPrint=add(footer,"button","선택 청구서");
    billPrint.onclick=()=>{
      const selected=shown.filter(r=>chosen.has(r));
      const bill=selectedBill(selected,db.finance.entries);
      if(bill.error){summary.textContent=bill.error;return;}
      restoreAfterPrint(printRegister(selected,{...bill,actor:db.actor,statementDate,day:db.asOf.slice(0,10)},reviewFor(selected)));
    };
    registerPrint.onclick=()=>{
      const selected=shown.filter(r=>chosen.has(r));
      restoreAfterPrint(printRegister(selected,null,reviewFor(selected)));
    };
    excel=add(footer,"button","선택 엑셀");
    excel.onclick=async()=>{
      const selected=shown.filter(r=>chosen.has(r)&&availableStatement(r));
      if(!selected.length||selected.length>100||busy)return;
      busy=true;
      tick();
      try{
        await downloadSheet({op:"statement_xlsx",actor:db.actor,rows:selected.map(({sale,sheet,last})=>
          [sale.id,Number(sheet.subtotal+sheet.tax),Number(sheet.tax),sale.remaining,last?.revision||0])});
        tick();
      }catch(err){summary.textContent=err.message;}
      finally{
        busy=false;
        excel.disabled=!chosen.size||chosen.size>100;
        if(copy)copy.disabled=!copySource();
      }
    };
  }
  function render(keepVisible=false){
    const start=f.from.value,end=f.to.value,identity=statementQuery(f.query.value),query=identity.text.toLowerCase();
    const invalid=start&&end&&start>end;
    const fields=Object.fromEntries(new FormData(form));
    const invalidSaved=fields.savedFrom&&fields.savedTo&&fields.savedFrom>fields.savedTo||
      !f.savedFrom.validity.valid||!f.savedTo.validity.valid;
    const count=["number","buyer","description","amount","vat","due","savedFrom","savedTo","registerOrder"].filter(k=>fields[k].trim()).length;
    form.querySelector("summary").textContent="열별 검색 · 정렬"+(count?" ("+count+"개 적용)":"");
    if(order&&fields.registerOrder)form.querySelector("summary").textContent+=" · "+f.registerOrder.selectedOptions[0].text;
    const badMoney=[fields.amount,fields.vat,fields.due].some(q=>q.trim()&&!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(q.trim()));
    const match=lookup&&query?ledgerMatcher(query):null;
    const skuMatch=({sale,sheet})=>sheet.charge?"charge":!sale.sku_id?"missing":sale.sku_id===draftSku?"same":"different";
    shown=invalid||invalidSaved||badMoney?[]:rows.filter(r=>
      (!start||r.sale.trade_date>=start)&&(!end||r.sale.trade_date<=end)&&(!f.party.value||f.party.value===r.sale.party_id)
      &&(!fields.dayMatch||r.sale.trade_date&&(r.sale.trade_date===draftDay)===(fields.dayMatch==="same"))
      &&(!fields.skuMatch||fields.skuMatch===skuMatch(r))
      &&(!f.state.value||f.state.value===r.state)
      &&identity.matches(r.sale)
      &&(match?match(statementLookupFields(r)):r.search.includes(query)||
        [r.sale.balju_order,r.sale.balju_line].some(value=>value?.toLowerCase().includes(query)))
      &&registerColumnMatch(r,fields));
    if(order)order.apply(shown);
    else if(fields.registerOrder==="number")shown.sort((a,b)=>a.sale.reference.localeCompare(b.sale.reference,"ko",{numeric:true}));
    else if(fields.registerOrder==="day")shown.sort((a,b)=>a.sale.trade_date.localeCompare(b.sale.trade_date));
    else if(fields.registerOrder==="saved"){
      const stamp=r=>Date.parse(r.last?.saved_at);
      shown.sort((a,b)=>{
        const left=stamp(a),right=stamp(b);
        return Number.isFinite(left)&&Number.isFinite(right)?right-left:Number.isFinite(right)-Number.isFinite(left);
      });
    }
    // Never include hidden sales in an output. Only a text search can carry
    // checked rows over, and only when those specific sales are still shown.
    chosen=keepVisible===true?new Set(shown.filter(r=>chosen.has(r))):new Set();
    focus?.clear();
    body.replaceChildren();
    for(const r of shown){
      const {sale,sheet,last,state}=r;
      const row=add(body,"tr");
      const cell=value=>{
        const td=add(row,"td",value);
        td.dataset.label=headers[td.cellIndex];
        return td;
      };
      if(write){
        const td=cell();
        if(availableStatement(r)){
          const pick=add(td,"input");
          pick.type="checkbox";pick.setAttribute("aria-label",sale.reference+" 선택");
          pick.checked=chosen.has(r);
          picks.set(r,pick);
          row.addEventListener("focusin",()=>{activeRow=r;});
          pick.onchange=()=>{if(pick.checked){chosen.add(r);activeRow=r;}else chosen.delete(r);tick();};
        }else td.textContent="—";
      }
      const date=cell(sale.trade_date);
      if(draftDay&&sale.trade_date&&draftDay!==sale.trade_date)add(date,"small","거래일과 다름").className="issueDateDiff";
      const detail=add(cell(),"button",sale.reference);
      detail.onclick=()=>statement(db,sale,api,async message=>{modal.close();await refresh(message);},null,originHistory);
      cell(sheet.party+" · "+sale.party_code);
      cell(registerDescription(sheet)??"원매출·반입 확인");
      for(const n of sheet.blocked?[null,null,null,null]:[sheet.subtotal,sheet.tax,sheet.subtotal+sheet.tax,sale.remaining]){
        markAmount(cell(n==null?"—":fmt(n)),n).className="num";
      }
      const statusCell=cell(state);
      if(write&&copySale?.history){
        const history=add(statusCell,"button","전표 이력");
        history.type="button";
        history.dataset.saleHistory=sale.id;
        history.setAttribute("aria-label",sale.reference+" 원매출 전표 이력");
        history.setAttribute("aria-haspopup","dialog");
        history.onclick=()=>copySale.history(sale.id);
      }
      cell(last?last.revision+"차 · "+(archiveStamp(last)||"보관일 미상"):"—");
      focus?.attach(row,detail,r);
    }
    tick();
    if(invalid)summary.textContent="시작일과 종료일을 확인하세요.";
    else if(invalidSaved)summary.textContent="최종 보관 시작일과 종료일을 확인하세요.";
    else if(badMoney)summary.textContent="공급가액·세액·미수는 원 단위 정수로 입력하세요.";
    else if(!shown.length)summary.textContent="조건에 맞는 거래명세서가 없습니다.";
  }
  form.onsubmit=e=>{e.preventDefault();render(true);};
  bindSearchInput(form,e=>render(e.target.type==="search"));
  form.onreset=e=>{
    e.preventDefault();
    f.from.value=f.to.value=f.query.value=f.party.value=f.state.value="";
    if(f.dayMatch)f.dayMatch.value="";
    if(f.skuMatch)f.skuMatch.value="";
    for(const field of form.querySelectorAll(".registerFilters input,.registerFilters select"))field.value="";
    order?.reset();
    if(ledgerRows){
      f.party.value=view.scope;
      f.from.value=view.from||"";
      f.to.value=view.to||"";
    }
    render();
  };
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  render();
  if(ledgerRows&&write&&!all.disabled)all.click();
  modal.showModal();
}

export function statementChangeNote(row){
  const prior=journalArchive(row);
  if(!prior)return "";
  const {sheet,last}=row;
  const delta=prior.difference;
  return "최근 "+last.revision+"차 "+fmt(prior.gross)+"원 → 현재 "+fmt(sheet.subtotal+sheet.tax)+
    "원 · 차액 "+(delta>0n?"+":"")+fmt(delta)+"원 · "+statementArchiveNote([row]);
}

// Activity is newest first. Use the prior day's closing balance for the whole
// party, never a single line's running balance within a multi-line voucher.
export function statementPriorBalance(sale,finance){
  if(!sale?.party_id||!sale.trade_date||sale.kind!=="sale"||sale.state!=="posted"||
      sale.reversal_id||!finance?.activity||!finance.entries)return null;
  const ids=new Set(finance.entries.filter(e=>e.party_id===sale.party_id).map(e=>e.id));
  if(!ids.has(sale.id))return null;
  const prior=finance.activity.find(a=>a.effective_on<sale.trade_date&&ids.has(a.id));
  if(!prior)return 0n;
  return /^-?\d+$/.test(prior.ar_balance)?BigInt(prior.ar_balance):null;
}

export function statement(db,sale,api,refresh,revision=null,originHistory=null){
  if(sale?.kind!=="sale"||sale.state!=="posted")return;
  // Ledger rows can be decorated copies. Resolve the original before using any values.
  const index=statementEntryIndex(db.finance.entries);
  const source=index.get(sale.id);
  if(!source||source.kind!=="sale"||source.state!=="posted"||source.party_id!==sale.party_id||
     source.reference!==sale.reference||source.sku_id!==sale.sku_id){
    statementWarning(sale);
    return;
  }
  sale=source;
  const history=db.finance.revisions.filter(v=>v.sale_id===sale.id).sort((a,b)=>b.revision-a.revision);
  if(sale.reversal_id&&!revision)revision=history[0];
  if(sale.reversal_id&&!revision)return;
  if(revision&&!history.includes(revision))return;
  const sku=db.finance.products.find(p=>p.id===sale.sku_id);
  const returns=db.finance.entries.filter(e=>e.kind==="sale_return"&&e.target_id===sale.id&&
    e.state==="posted"&&!e.reversal_id);
  const blocked=!sale.reversal_id&&!validStatementSources([sale,...returns],index);
  if(blocked&&!revision)revision=history[0];
  const saved=revision?.document;
  if(blocked&&!saved){
    statementWarning(sale);
    return;
  }
  const sheet=statementSheet(sale,sku,returns,revision);
  const {rows,lines,subtotal,tax}=sheet;
  const lineScope=statementLineScope(sale);
  const {dialog,actions,content,add}=preview(saved?"거래명세서 보관본 "+revision.revision+"차":"거래명세서 미리보기",
    "소일브릿지　→　"+(saved?.party||sale.party)+" 귀중",
    ["거래일","전표번호","구분","품목","수량","단가","공급가액","세액","합계"],rows,
    "공급가액 "+fmt(subtotal)+"원　세액 "+fmt(tax)+"원　합계 "+fmt(subtotal+tax)+"원",
    (sale.reversal_id?"취소된 원전표 ":"원전표 ")+sale.reference+(lineScope?" · "+lineScope:"")+" · "+(blocked?"현재 내역 확인 필요 · 보관본만 조회":statementReturnNote(sheet,returns))+" · 수금 제외 · 미발송");
  if(blocked)add(content,"p",statementIssue).setAttribute("role","alert");
  if(saved&&!sheet.charge&&statementCharge(sale))
    add(content,"p","비용 구분이 기록되지 않은 보관본입니다. 수량과 단가는 보관 당시 값으로 표시합니다.");
  const last=history[0];
  const unchanged=last&&!saved&&matchesRevision(sheet,sku,last.document);
  let reason;
  if(last){
    const picker=add(add(content,"label","보관 이력"),"select");
    if(!sale.reversal_id&&!blocked)add(picker,"option","현재 내역").value="";
    for(const v of history){
      const stamp=new Date(Date.parse(v.saved_at)+32400000).toISOString().slice(0,16).replace("T"," ");
      add(picker,"option",v.revision+"차 · "+stamp+" · 담당자 #"+v.actor).value=v.id;
    }
    picker.value=revision?.id||"";
    picker.onchange=()=>{
      if(reason?.value.trim()&&!confirm("입력한 정정 사유를 지우고 보관본을 확인할까요?")){
        picker.value="";
        reason.focus();
        return;
      }
      statement(db,sale,api,refresh,history.find(v=>v.id===picker.value),originHistory);
    };
    if(saved&&revision.id!==last.id)add(content,"p","과거 보관본입니다. 최근 보관본은 "+last.revision+"차입니다.");
    if(!saved&&!unchanged){
      const change=statementChangeNote({sale,sheet,last});
      if(change)colorTotals(add(content,"p",change)).dataset.revisionChange="";
    }
  }
  if(typeof originHistory==="function"){
    if(saved)add(content,"p","보관 사유　"+revision.reason);
    const source=add(actions,"button","원매출 전표 이력");
    source.setAttribute("aria-haspopup","dialog");
    source.onclick=()=>originHistory(sale.id);
    return;
  }
  if(db.permissions.includes("erp_finance_write")){
    if(blocked){
      add(content,"p","보관 사유　"+revision.reason);
      return;
    }
    const prior=saved?null:statementPriorBalance(sale,db.finance);
    if(prior!==null){
      const internal=document.createElement("details");
      internal.dataset.statementPrior="";
      add(internal,"summary","내부 확인 · 매출일 전일 미수 잔액");
      add(internal,"p",sale.trade_date+" 전일 마감 기준 · 해당 매출처 전체 "+fmt(prior)+"원");
      add(internal,"small","같은 날 거래와 미확정 초안은 제외합니다. 명세서 인쇄·보관에는 포함되지 않습니다.");
      dialog.insertBefore(internal,actions);
    }
    add(actions,"button","인쇄 메뉴").onclick=()=>printStatement([sheet],
      {...statementOptions(sale,lines,db.finance.entries,!!saved),lineScope,review:printReview(db,api,[sale.id])},db.actor,db.asOf);
  }
  if(saved){
    add(content,"p","보관 사유　"+revision.reason);
    return;
  }
  if(!db.permissions.includes("erp_finance_write"))return;
  const ids=lines.map(e=>e.id);
  if(unchanged){
    add(content,"p","최근 보관본과 동일합니다.");
    return;
  }
  reason=last?add(add(content,"label","정정 사유"),"input"):null;
  if(reason){reason.required=true;reason.maxLength=160;}
  const status=add(content,"p");
  status.setAttribute("role","alert");
  const save=add(actions,"button",reason?"정정본 보관":"최초본 보관");
  save.className="primary";
  if(reason){
    reason.placeholder="정정 사유 필수";
    reason.oninput=()=>{save.disabled=!reason.value.trim();};
    reason.oninput();
  }
  const request=crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
  save.onclick=async()=>{
    if(save.disabled||reason&&!reason.reportValidity())return;
    const controls=dialog.querySelectorAll("input,select,button");
    controls.forEach(el=>el.disabled=true);
    dialog.oncancel=e=>e.preventDefault();
    try{
      await api({op:"archive_statement",entry:sale.id,actor:db.actor,request,lines:ids,
        version:history[0]?.revision||0,reason:reason?.value||""});
      dialog.close();
      await refresh("거래명세서를 보관했습니다. 외부 발송은 하지 않았습니다.");
    }catch(err){status.textContent=err.message;}
    finally{
      dialog.oncancel=null;
      controls.forEach(el=>el.disabled=false);
    }
  };
}

export function stockReport(db){
  const rows=db.stock.map(s=>[s.warehouse,s.code,s.name,s.unit,s.actual,s.held,s.reserved,
    s.blocked,s.safety,s.available]);
  const low=rows.filter(r=>r.at(-1)<=0).length;
  preview("자체 물류 전체 재고 미리보기","소일브릿지　"+db.asOf.slice(0,16).replace("T"," ")+" 한국 시간 기준",
    ["창고","품목코드","품목","단위","실재고","확정 홀딩","출고예약","검수 대기","안전재고","판매가능"],rows,
    "창고별 품목 "+fmt(rows.length)+"건　판매가능 수량 0 이하 "+fmt(low)+"건",
    "전체 창고 · 검색 조건 제외 · 보고 예정 시각 09:00 / 17:00 · 미발송");
}
