import {markAmount,roundItemGross,guardNumberWheel} from "./amounts.js";
const $=id=>document.getElementById(id);
const won=n=>n==null?"—":n.toLocaleString("ko-KR")+"원";
const sides={purchase:"매입",sale:"매출"};

// Keep the reviewed tax-inclusive unit intact, even if ERP gross / qty is fractional.
export function dispatchProduct(row,qty,unit){
  const base=BigInt(row.unit);
  const price=Number((BigInt(unit)*BigInt(row.price)+base/2n)/base);
  if(price<1||price>unit)return {error:"공급단가와 세액 확인"};
  const amount=qty*unit,tax=amount-price*qty;
  const change=roundItemGross(qty,price,tax,row.exempt);
  if(change?.error)return change;
  const gross=change?.gross??amount;
  return {gross,price,tax:change?.tax??tax,text:won(amount)+(change?
    " → ERP "+won(gross)+" (세액 "+(change.delta>0?"+":"")+won(change.delta)+")":"")};
}
const titles=["선택","주문 · 고유번호","구분 · 거래처","품목 · 수량","전표일","원본 단가","최근 단가","상품금액","검토 결과"];
const cell=(parent,tag,value)=>{
  const el=document.createElement(tag);
  el.textContent=value;
  parent.append(el);
  return el;
};

const freightDrafts=(fee,own)=>fee?(own?1:2):0;
const draftCount=(chosen,edits)=>chosen.size+edits.reduce((n,[,fee,,,own])=>n+freightDrafts(fee,own),0);

// An empty filter means all dates only after an explicit choice. A file
// without today's shipments must never preselect every historical order.
export function dispatchDates(rows,selected,now=Date.now()){
  const today=new Date(now+9*3600000).toISOString().slice(0,10);
  const value=selected??today;
  const dates=new Set(rows.map(r=>r.shipped).filter(Boolean));
  dates.add(today);
  if(value)dates.add(value);
  return {value,dates:[...dates].sort().reverse()};
}

// Compare tax-inclusive inputs against the matched side before ERP rounding.
function priorUnit(row,current){
  const {priorAmount:total,priorQty:qty,priorDate:day}=row;
  const label=sides[row.kind]+" 직전 ";
  if(!Number.isSafeInteger(total)||total<=0||!Number.isSafeInteger(qty)||qty<=0||!day)
    return label+"단가 미확인";
  if(total%qty)return label+won(total)+" ÷ "+qty.toLocaleString("ko-KR")+"개 · "+day;
  const prior=total/qty;
  const delta=Number.isSafeInteger(current)&&current>0?current-prior:null;
  return label+won(prior)+" · "+day+(delta==null?"":delta===0?" · 동일":" · "+(delta>0?"+":"")+won(delta));
}

// Freight uses the first order line on each billed side, even in a combined parcel.
export function dispatchPostingDates(buy,sell,saleOnly){
  const sale="매출 "+(sell.date||"미확인");
  if(saleOnly)return sale;
  return buy.date&&buy.date===sell.date?"매입·매출 "+buy.date:"매입 "+(buy.date||"미확인")+" · "+sale;
}

// A parcel charge is repeated on the linked product lines. Never sum those copies.
export function dispatchDeliveryHistory(sales){
  const snapshots=sales.map(row=>row.linkedReview?.delivery);
  const first=snapshots.find(Boolean);
  if(!first)return "";
  const prefix="매출 전표 검토 당시 · ";
  if(!Number.isSafeInteger(first.fee)||first.fee<0||typeof first.own!=="boolean"||
      typeof first.combined!=="boolean"||snapshots.some(d=>!d||d.fee!==first.fee||
        d.own!==first.own||d.combined!==first.combined))return prefix+"배송 기준과 택배비 주문행별 확인 필요";
  return prefix+(first.own?"소일브릿지 단독":"매입처 청구")+
    (first.combined?" · 합포 확인":"")+" · 주문 택배비 "+won(first.fee);
}

// Rechecking the same files retains the filters but discards edits and
// confirmations of combined parcels. A new dialog gets a new scope.
function dailyReview(db,rows,groups,host,chosen,canWrite,update,scope){
  const filters=cell(host,"div","");
  filters.className="period";
  const date=cell(cell(filters,"label","출고일"),"select","");
  const party=cell(cell(filters,"label","업체"),"select","");
  date.add(new Option("전체 출고일",""));
  const {dates,value}=dispatchDates(rows,scope.date);
  for(const d of dates)date.add(new Option(d,d));
  date.value=value;
  party.add(new Option("전체 업체",""));
  const parties=new Map();
  for(const r of rows)if(r.party)parties.set(r.kind+":"+r.party,sides[r.kind]+" · "+r.name);
  for(const [id,name] of [...parties].sort((a,b)=>a[1].localeCompare(b[1],"ko")))party.add(new Option(name,id));
  if(scope.party&&!parties.has(scope.party))party.add(new Option("기존 업체 미확인 · 다시 선택",scope.party));
  party.value=scope.party||"";
  cell(filters,"strong","담당자 "+(db.name||"#"+db.actor));
  const list=cell(host,"div","");
  if(canWrite)list.addEventListener("wheel",guardNumberWheel,{passive:false});
  if(canWrite){
    for(const [label,checked] of [["표시 건 선택",true],["선택 해제",false]]){
      const button=cell(filters,"button",label);
      button.type="button";
      button.onclick=()=>{
        for(const card of cards)if(!card.box.hidden&&!card.g.issues.length)card.include.checked=checked;
        recalc();
      };
    }
  }
  const fit=cell(filters,"button","선택분 100건 이내로");
  fit.type="button";
  fit.hidden=true;
  fit.title="선택한 주문을 화면 순서대로 유지하고, 초안 100건을 넘기는 주문부터 선택을 해제합니다.";
  fit.onclick=()=>recalc(true);
  const cards=[];
  const read=input=>/^\d+$/.test(input.value)&&Number.isSafeInteger(Number(input.value))?Number(input.value):null;
  const field=(parent,label,value)=>{
    const wrap=cell(parent,"label",label),input=cell(wrap,"input","");
    input.type="number";input.inputMode="numeric";input.min="0";input.step="1";input.value=value??"";
    input.setAttribute("aria-label",label);
    if(!canWrite)input.readOnly=true;
    return input;
  };
  const edits=[];
  function recalc(trim=false){
    let remaining=100,removed=0;
    chosen.clear();
    edits.length=0;
    let purchase=0n,sale=0n,count=0,waiting=0,matched=0,additional=0;
    for(const card of cards){
      const {g,box,include,choice,fee,approve,lines,result}=card;
      if(box.hidden)continue;
      count++;
      if(card.goodsMatched){
        matched++;
        if(card.otherIssues.length)additional++;
        continue;
      }
      if(g.issues.length){waiting++;continue;}
      const own=choice.value==="own",charge=read(fee);
      let issue=choice.value===""?"배송 기준 확인":charge==null||charge>999999999999?"택배비 확인":"";
      const details=[],indices=[];
      let goods=0n,cost=0n;
      for(const {i,qty,buy,sell,info,history} of lines){
        buy.parentElement.hidden=g.saleOnly;
        const q=read(qty),b=g.saleOnly?0:read(buy),s=read(sell);
        history.textContent="세금 포함 · "+(g.saleOnly?"":priorUnit(rows[i],b)+" / ")+priorUnit(rows[i+1],s);
        details.push([q,b,s]);
        if(!q||q>=1e8||!s||(!g.saleOnly&&!b)||q*s>999999999999||q*b>999999999999){
          info.textContent="수량·단가 확인";
          issue=info.textContent;
          continue;
        }
        if(rows[i+1].movement&&q!==rows[i+1].qty)issue="자사 출고 수량과 불일치";
        const saleLine=dispatchProduct(rows[i+1],q,s);
        const buyLine=g.saleOnly?null:dispatchProduct(rows[i],q,b);
        if(buyLine?.error||saleLine.error){
          issue=info.textContent=buyLine?.error?"매입 "+buyLine.error:"매출 "+saleLine.error;
          continue;
        }
        goods+=BigInt(saleLine.gross);
        cost+=BigInt(buyLine?.gross??0);
        if(!g.saleOnly)indices.push(i);
        indices.push(i+1);
        info.textContent=(buyLine?"매입 "+buyLine.text+" · ":"")+"매출 "+saleLine.text;
      }
      if(approve&&!approve.checked)issue=["합포 확인 대기",issue].filter(Boolean).join(" · ");
      const size=indices.length+freightDrafts(charge,own);
      if(!issue&&size>100)issue="한 주문의 초안이 배송비 포함 100건을 초과합니다. 주문 전체를 확인하세요.";
      const freight=BigInt(charge??0);
      const key=g.lines[0];
      card.freightDay.textContent=freight>0n&&choice.value?
        "택배비 전표일 · "+dispatchPostingDates(rows[key],rows[key+1],own):"";
      const basis=!choice.value?"배송 기준 미선택":own?"소일브릿지 택배비":"매입·매출 동일 택배비";
      const summary=basis+" "+(charge==null?"금액 미확인":won(charge))+
        (issue?"":" · "+(g.saleOnly?"":"매입 합계 "+won(cost+(own?0n:freight))+" · ")+"매출 합계 "+won(goods+freight));
      result.textContent=issue?issue+" · "+summary:summary;
      result.className=issue?"check":"ready";
      if(issue){waiting++;continue;}
      if(!include.checked||!canWrite)continue;
      // Keep the selected prefix intact. Never split a parcel or skip ahead.
      if(trim&&(removed||size>remaining)){
        include.checked=false;
        removed++;
        continue;
      }
      remaining-=size;
      for(const index of indices)chosen.add(index);
      purchase+=cost+(own?0n:freight);
      sale+=goods+freight;
      edits.push([g.lines[0],charge,!!approve?.checked,details,own]);
    }
    const total=draftCount(chosen,edits);
    fit.hidden=!canWrite||total<=100;
    scope.unselected=canWrite?count-waiting-matched-edits.length:0;
    $("batchSummary").textContent="주문 "+count+"건 · 확인 필요 "+waiting+"건 · 선택 "+edits.length+"건"+
      (matched?" · 기존 상품 전표 일치 "+matched+"건":"")+
      (additional?" (그중 별도 확인 "+additional+"건)":"")+
      (scope.unselected?" · 미선택 주문 "+scope.unselected+"건":"")+
      (count<cards.length?" · 필터 제외 "+(cards.length-count)+"건":"")+
      (!count&&cards.length?" · 해당 조건에 주문이 없습니다. 출고일과 업체를 선택하세요.":"")+
      (removed?" · 한도 초과 주문부터 "+removed+"건 선택 해제":"")+
      (total>100?" · 배송비 포함 100건 이내로 줄이세요. 화면 순서대로 주문 전체를 선택할 수 있습니다.":"");
    update();
    $("batchAmounts").textContent="초안 "+total+"건 · 매입 "+won(purchase)+" · 매출 "+won(sale);
    if(total>100)$("batchSave").disabled=true;
  }
  const orderName=g=>rows[g.lines[0]+1].name||"";
  for(const g of [...groups].sort((a,b)=>orderName(a).localeCompare(orderName(b),"ko"))){
    const key=g.lines[0],p=rows[key],s=rows[key+1];
    const box=cell(list,"article","");
    box.className="dispatchOrder";
    const card={g,box,lines:[]};
    cards.push(card);
    const head=cell(box,"div","");
    head.className="dispatchHead";
    const include=card.include=cell(head,"input","");
    include.type="checkbox";include.checked=canWrite&&!g.issues.length;
    include.hidden=!canWrite||!!g.issues.length;
    include.setAttribute("aria-label",s.order+" 검토 대상");
    cell(head,"b","매출 "+(s.name||"미확인")+" · "+s.order);
    const buyer=g.saleOnly?"매출 전용":p.name?"매입 "+p.name:"원본 매입처 없음";
    cell(head,"small",(g.own?"소일브릿지 단독 · ":"")+buyer+" · 원본 출고일 "+(s.shipped||"미출고"));
    if(g.issues.length){
      const history=dispatchDeliveryHistory(g.lines.map(i=>rows[i+1]));
      if(history)cell(box,"strong",history);
      const sidesFor=i=>g.saleOnly?[rows[i+1]]:[rows[i],rows[i+1]];
      const reasons=new Set(g.lines.flatMap(i=>sidesFor(i).flatMap(row=>row.reasons)));
      // A merchandise match says nothing about the current status of freight charges.
      card.goodsMatched=g.lines.every(i=>sidesFor(i).every(row=>row.state==="existing"));
      card.otherIssues=g.issues.filter(issue=>issue!=="기존 전표 또는 원본 대조 필요");
      const issues=card.goodsMatched?["기존 상품 전표 일치 · 택배비 별도 확인",...card.otherIssues]:g.issues;
      cell(box,"div",[...issues,...reasons].join(" · ")).className="check";
      for(const i of g.lines){
        const affected=sidesFor(i).filter(row=>row.reasons.length);
        if(!affected.length)continue;
        const row=rows[i+1],item=cell(box,"div","");
        cell(item,"b",[row.code,row.product,row.uid].filter(Boolean).join(" · "));
        for(const side of affected){
          cell(item,"small",sides[side.kind]+" 원본 "+won(side.unit)+" · "+side.reasons.join(" · "));
          const link=side.linkedReview;
          if(link&&["draft","posted"].includes(link.state)){
            cell(item,"small",sides[side.kind]+(link.state==="draft"?" 초안 ":" 확정 ")+link.reference);
            cell(item,"small","원본 "+side.qty+"개 · "+won(side.amount)+" → 검토 "+link.qty+"개 · "+
              won(link.amount)+" (세금 포함 · 10원 조정 전)");
          }
          if(side.priorDate)cell(item,"small","세금 포함 · "+priorUnit(side,side.unit));
        }
      }
      continue;
    }
    const freight=cell(box,"div","");
    freight.className="dispatchInputs";
    const choice=card.choice=cell(cell(freight,"label","배송 기준"),"select","");
    choice.add(new Option("상품 기준 미확인",""));
    choice.add(new Option("매입처 청구","vendor"));
    choice.add(new Option("소일브릿지 단독","own"));
    choice.value=g.own==null?"":g.own?"own":"vendor";
    if(g.own!=null||!canWrite)choice.parentElement.hidden=true;
    const fee=card.fee=field(freight,"택배비",g.fee);
    if(g.fee==null)fee.placeholder="운임 직접 확인";
    const mixed=g.lineFees.some(n=>n!==g.lineFees[0]);
    cell(freight,"small",mixed?"품목별 운임이 다릅니다. 합포 운임을 확인하세요.":
      g.fee==null?"제품 운임 미확인":"제품별 기준 "+won(g.fee));
    card.freightDay=cell(freight,"small","");
    for(const [position,i] of g.lines.entries()){
      const b=rows[i],r=rows[i+1];
      const item=cell(box,"div","");
      cell(item,"b",r.code+" · "+r.product+" · "+r.uid);
      cell(item,"small","상품 전표일 · "+dispatchPostingDates(b,r,g.saleOnly));
      if(g.combined||g.blocked[position])cell(item,"small",g.blocked[position]?"개별배송 불가":
        "개별 운임 "+(g.lineFees[position]==null?"미확인":won(g.lineFees[position])));
      const fields=cell(item,"div","");
      fields.className="dispatchInputs";
      const qty=field(fields,"수량",r.qty),buy=field(fields,"매입단가",b.unit),sell=field(fields,"매출단가",r.unit);
      const info=cell(fields,"strong","");
      cell(item,"small","원본 "+r.qty+"개"+(g.saleOnly?"":" · 매입 "+won(b.unit))+" · 매출 "+won(r.unit));
      card.lines.push({i,qty,buy,sell,info,history:cell(item,"small","")});
    }
    if(g.combined){
      const label=cell(box,"label","합포 · 주문 전체 택배비 확인");
      const approve=card.approve=cell(label,"input","");
      approve.type="checkbox";
      approve.hidden=!canWrite;
    }
    const inputs=[choice,fee,...card.lines.flatMap(line=>[line.qty,line.buy,line.sell])];
    const initial=inputs.map(input=>input.value);
    card.changed=()=>card.approve?.checked||inputs.some((input,i)=>input.value!==initial[i]);
    card.result=cell(box,"div","");
    box.oninput=e=>{
      if(card.approve&&e.target!==card.approve)card.approve.checked=false;
      recalc();
    };
  }
  scope.freeze=()=>{
    const requested=new Set(edits.map(edit=>edit[0]));
    for(const card of cards){
      const included=requested.has(card.g.lines[0]);
      cell(card.box.querySelector(".dispatchHead"),"strong",included?"저장 요청 대상":"저장 요청 제외");
    }
    list.querySelectorAll("input,select").forEach(el=>el.disabled=true);
    filters.querySelectorAll("button").forEach(el=>el.disabled=true);
    $("batchAmounts").textContent="요청 당시 · "+$("batchAmounts").textContent;
    filter();
  };
  function filter(){
    scope.date=date.value;
    scope.party=party.value;
    for(const {box,g} of cards){
      const matches=g.lines.some(i=>[rows[i],rows[i+1]].some(r=>
        (!date.value||date.value===r.shipped)&&(!party.value||party.value===r.kind+":"+r.party)));
      box.hidden=!matches;
    }
    if(scope.locked){
      $("batchSummary").textContent="읽기 전용 · 표시 "+cards.filter(c=>!c.box.hidden).length+
        "건 / 전체 "+cards.length+"건 · 저장 요청 "+edits.length+"건";
    }else recalc();
  }
  scope.unsaved=apply=>{
    const submitted=apply?new Set(edits.map(edit=>edit[0])):null;
    return cards.filter(card=>!submitted?.has(card.g.lines[0])&&card.changed?.()).length;
  };
  date.onchange=party.onchange=filter;
  filter();
  return edits;
}

export function bookingReview(db,files,refresh,showDrafts,daily=false){
  const dialog=$("batchDialog"),out=$("batchRows"),status=$("batchStatus"),save=$("batchSave");
  const source=$("batchSource"),day=$("batchDate"),filter=$("batchFilter"),kind=$("batchKind"),query=$("batchQuery");
  const canWrite=db.permissions.includes("erp_finance_write");
  let rows=[],visible=[],version="",busy=false,saved="";
  const chosen=new Set();
  const intro=dialog.querySelector("section>p");
  const original=intro.textContent;
  const toolbar=filter.parentElement;
  const dispatch=cell(out.parentElement,"div","");
  dispatch.id="dispatchReview";
  out.before(dispatch);
  toolbar.hidden=out.hidden=daily;
  const scope={};
  let edits=[];
  if(daily)intro.textContent="로그인한 담당자 기준 · 원본 출고일로 조회합니다. 단가는 세액 포함, 상품 공급단가는 직전 거래 비율로 계산합니다. 택배비는 주문별 한 번, 세액 0원으로 별도 초안을 만듭니다. 단독상품의 택배비는 매출에만 반영합니다. 확인 필요 건은 저장에서 제외합니다.";
  intro.textContent+=" 상품은 품목별 세금 포함 합계를 10원 단위로 반올림해 세액만 조정합니다.";
  function message(value,error=false){
    status.setAttribute("role",error?"alert":"status");
    status.textContent=value;
  }
  function totals(){
    const sums={purchase:0,sale:0};
    for(const index of chosen)sums[rows[index].kind]+=rows[index].erpAmount??rows[index].amount;
    $("batchAmounts").textContent=chosen.size?
      `선택 ${chosen.size}건　매입 ${won(sums.purchase)} · 매출 ${won(sums.sale)}`:"";
    save.textContent=saved?"저장한 초안 보기":"선택 초안 저장";
    save.hidden=!canWrite;
    save.disabled=busy||(!saved&&!chosen.size);
    $("batchSelect").hidden=$("batchClear").hidden=!canWrite||!!saved;
  }
  function paint(){
    out.replaceChildren();
    chosen.clear();
    totals();
    const q=query.value.toLowerCase().trim();
    visible=rows.map((_,i)=>i).filter(i=>{
      const r=rows[i];
      return (!filter.value||r.state===filter.value)&&(!kind.value||r.kind===kind.value)&&
        [r.uid,r.order,r.code,r.name,r.product,r.reference,...r.reasons].some(v=>v?.toLowerCase().includes(q));
    });
    const count=s=>rows.filter(r=>r.state===s).length;
    $("batchSummary").textContent=rows.length?
      `전표 후보 ${rows.length}건　작성 가능 ${count("ready")}건 · 확인 필요 ${count("check")}건 · 기존 전표 ${count("existing")}건　/　표시 ${visible.length}건`:"";
    if(!visible.length)return;
    const table=cell(out,"table",""),head=table.createTHead().insertRow(),body=table.createTBody();
    for(const t of titles)cell(head,"th",t);
    for(const i of visible){
      const r=rows[i],tr=body.insertRow();
      const add=(value,detail)=>{
        const td=cell(tr,"td",value);
        td.dataset.label=titles[td.cellIndex];
        if(detail)cell(td,"small",detail);
        return td;
      };
      const choice=add("");
      if(canWrite&&r.state==="ready"&&!saved){
        const box=cell(choice,"input","");
        box.type="checkbox";box.dataset.index=i;
        box.setAttribute("aria-label",r.uid+" "+sides[r.kind]+" 선택");
        box.onchange=()=>{
          if(box.checked&&chosen.size>=100){box.checked=false;message("한 번에 100건까지 저장할 수 있습니다.",true);return;}
          if(box.checked)chosen.add(i);else chosen.delete(i);
          totals();
        };
      }
      add(r.order,r.uid);
      add(sides[r.kind],r.name||"거래처 확인");
      add(r.code+" · "+r.qty+"개",r.product);
      add(r.date||"—",r.shipped!==r.date?"원본 "+r.shipped:"");
      markAmount(add(won(r.unit)),r.unit);
      const prior=r.priorQty?r.priorAmount/r.priorQty:null;
      markAmount(add(won(prior),r.priorDate),prior);
      const gross=r.erpAmount??r.amount,delta=gross-r.amount;
      markAmount(add(won(gross),delta?"원본 "+won(r.amount)+" · 세액 "+won(r.erpTax)+" ("+
        (delta>0?"+":"")+won(delta)+")":r.tax!=null?"세액 "+won(r.tax):""),gross);
      const result=add(r.reasons.join(" · ")||"작성 가능",r.state==="existing"?r.reference:
        r.movement?"ERP 출고 연결":r.price!=null?"공급단가 "+won(r.price):"");
      result.className=r.state;
    }
  }
  function reset(){
    scope.unselected=0;
    scope.unsaved=scope.freeze=null;
    scope.locked=false;
    rows=[];saved=version="";edits=[];dispatch.replaceChildren();
    filter.value=kind.value=query.value="";
    message("");paint();
  }
  function mayDiscard(apply=false){
    const count=scope.unsaved?.(apply);
    if(!count)return true;
    const subject=apply?"저장 대상에서 제외된 주문 ":"주문 ";
    return confirm(subject+count+"건의 수정값이나 합포 확인이 사라집니다. 계속할까요?");
  }
  async function review(apply=false){
    if(busy)return;
    if(apply&&(scope.locked||!mayDiscard(true)))return;
    if(!apply)reset();
    busy=true;
    dialog.querySelectorAll("button,input,select").forEach(el=>el.disabled=true);
    message(apply?"선택한 초안을 저장하고 있습니다.":"원본과 출고·원장 이력을 대조하고 있습니다.");
    try{
      const headers={"Content-Type":"application/octet-stream","X-Workhub-ERP":"1","X-Workhub-Actor":String(db.actor),
        "X-Workhub-Books":apply?"apply":"preview","X-Workhub-Source":source.value,
        "X-Workhub-Movement-Day":day.checked?"1":"0","X-Workhub-Split":String(files[0].size)};
      if(daily)headers["X-Workhub-Dispatch"]=JSON.stringify(apply?edits:[]);
      if(apply){
        headers["X-Workhub-Review"]=version;
        headers["X-Workhub-Rows"]=JSON.stringify([...chosen]);
      }
      const res=await fetch("/api/erp/balju",{method:"POST",headers,body:new Blob(files),redirect:"error"});
      const result=await res.json();
      if(!res.ok)throw Error(result.error||"대조 결과를 확인하세요.");
      if(!apply){
        version=result.version;
        rows=result.rows;
        if(daily){
          edits=dailyReview(db,rows,result.dispatch,dispatch,chosen,canWrite,totals,scope);
          message(canWrite?"화면에 표시된 선택 주문만 합산하고 저장합니다. 다시 대조하거나 출고 기준을 바꾸면 수정값과 합포 확인이 초기화됩니다.":"조회 전용입니다.");
        }else{
          paint();
          message(canWrite?"최근 단가는 같은 거래처·품목·방향의 직전 확정 전표 기준입니다. 발주모아 초안으로 등록한 건은 반올림 전 검토 금액을 사용합니다. 필터 변경 시 선택이 해제됩니다.":"조회 전용입니다.");
        }
      }else{
        const count=result.count;
        if(!Number.isSafeInteger(count)||count<1||!result.batch)throw Error("저장 응답을 확인할 수 없습니다.");
        const pending=scope.unselected?
          " 표시된 미선택 주문 "+scope.unselected+"건은 저장하지 않았습니다. ‘다시 대조’로 남은 주문을 확인하세요.":"";
        reset();
        let fresh=false;
        try{fresh=await refresh();}catch{/* The save was acknowledged. Do not retry it. */}
        if(fresh)saved=result.batch;
        message(count+"건의 미확정 초안을 저장했습니다. "+(fresh?"원장에서 검토 후 확정하세요.":"창을 닫고 원장을 새로고침하세요.")+pending);
      }
    }catch(e){
      if(apply&&scope.freeze){
        scope.locked=true;
        const reason=e instanceof TypeError||e instanceof SyntaxError?"저장 결과를 확인할 수 없습니다.":e.message;
        message(reason+" · 읽기 전용입니다. 원장에서 미확정 초안을 확인한 뒤 다시 대조하세요. 자동으로 재전송하지 않습니다.",true);
      }else{
        reset();
        message(e.message+(apply?" 미확정 초안을 확인하고 다시 대조하세요.":""),true);
      }
    }finally{
      busy=false;
      dialog.querySelectorAll("button,input,select").forEach(el=>el.disabled=false);
      if(scope.locked){
        save.disabled=true;
        scope.freeze();
      }else if(!daily||!dispatch.childElementCount)totals();
      else save.disabled=!edits.length||draftCount(chosen,edits)>100;
    }
  }
  $("batchSelect").onclick=()=>{
    const available=Array.from(out.querySelectorAll("input"));
    for(const box of available){
      if(chosen.size>=100)break;
      chosen.add(Number(box.dataset.index));box.checked=true;
    }
    message(available.length>100?"앞에서부터 최대 100건을 선택했습니다.":"선택한 금액을 확인한 뒤 초안을 저장하세요.");
    totals();
  };
  $("batchClear").onclick=paint;
  query.oninput=filter.onchange=kind.onchange=paint;
  source.value="warehouse";
  day.checked=false;
  $("batchDateOption").hidden=false;
  let previousSource=source.value;
  source.onchange=()=>{
    if(!mayDiscard()){source.value=previousSource;return;}
    previousSource=source.value;
    day.checked=false;
    $("batchDateOption").hidden=source.value==="direct";
    review();
  };
  day.onchange=()=>{
    if(!mayDiscard()){day.checked=!day.checked;return;}
    review();
  };
  $("batchReview").onclick=()=>{if(mayDiscard())review();};
  save.onclick=()=>{
    if(saved){dialog.close();showDrafts(saved);}
    else if(canWrite&&chosen.size)review(true);
  };
  $("batchClose").onclick=()=>{if(!busy&&mayDiscard())dialog.close();};
  dialog.oncancel=e=>{if(busy||!mayDiscard())e.preventDefault();};
  dialog.onclose=()=>{
    files=[];reset();dispatch.remove();
    toolbar.hidden=out.hidden=false;
    intro.textContent=original;
  };
  dialog.showModal();
  review();
}
