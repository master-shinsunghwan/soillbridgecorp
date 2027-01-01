import {bookingReviewAmount,markAmount} from "./amounts.js";
import {bookingReview} from "./booking.js";
import {openClosing} from "./closing.js";
import {journalEntryIndex} from "./desktop.js";
const fmt=n=>n.toLocaleString("ko-KR");
const title={orders:"주문 내역",prices:"매입·매출 단가",settlement:"정산서",sale:"매출",purchase:"매입"};
const el=id=>document.getElementById(id);
function add(parent,tag,value){
  const node=document.createElement(tag);
  node.textContent=value;
  parent.append(node);
  return node;
}
function group(list,key){
  const map=new Map();
  for(const row of list){
    const k=key(row);
    if(!map.has(k))map.set(k,[]);
    map.get(k).push(row);
  }
  return map;
}
const identity=s=>String(s||"").trim().toUpperCase();

// File amounts already include quantity. Shipping is reconciled separately.
export function audit(report,db,partyId){
  const side=report.side;
  const entries=new Map(db.finance.entries.map(e=>[e.id,e]));
  const costs={shipping:0n,fee:0n};
  const parcels=new Map(),sourceFreight=new Map(),ledgerFreight=new Map();
  const reviewed=new Map(),quantities=new Map(),charges=new Map();
  for(const r of report.items){
    if(r.order)sourceFreight.set(r.order,(sourceFreight.get(r.order)||0n)+BigInt(r.shipping||0));
  }
  for(const e of entries.values()){
    if(e.party_id===partyId&&e.kind===side&&e.booking_batch&&e.freight_key&&e.balju_order&&e.balju_line)
      parcels.set(e.freight_key,e.balju_order);
  }
  const events=[];
  for(const a of db.finance.activity){
    if(a.effective_on<report.start||a.effective_on>report.end)continue;
    const e=entries.get(a.id);
    if(e.party_id!==partyId||![side,side+"_return"].includes(e.kind))continue;
    const parent=e.target_id?entries.get(e.target_id):e;
    const sign=(e.kind===side?1:-1)*a.factor;
    const order=parent?.booking_batch&&parent.party_id===partyId&&parent.kind===side&&parcels.get(parent.freight_key);
    if(order&&(parent.cost_type==="shipping"||parent.balju_order===order)){
      const amount=parent.cost_type==="shipping"?BigInt(sign)*BigInt(e.gross):0n;
      ledgerFreight.set(order,(ledgerFreight.get(order)||0n)+amount);
      // Match proof to the same dispatch. A credit changes the amount,
      // whereas cancelling the original fee removes the charge itself.
      const parcel=JSON.stringify([order,parent.booking_batch]);
      if(parent.cost_type==="shipping"){
        if(e.kind===side)charges.set(parcel,(charges.get(parcel)||0)+sign);
      }
      else if(parent.original_booking&&Number.isSafeInteger(parent.reviewed_freight)&&
              !(side==="purchase"&&parent.exclusive_delivery)){
        // A reversal of an earlier return restores goods without new shipping.
        if(e.kind===side&&a.factor===1)reviewed.set(parcel,{order,reviewed:parent.reviewed_freight});
        quantities.set(parcel,(quantities.get(parcel)||0n)+BigInt(sign)*BigInt(e.quantity));
      }
    }
    if(parent?.cost_type){
      costs[parent.cost_type]+=BigInt(sign)*BigInt(e.gross);
      continue;
    }
    // Only the original booking and its cancellation have a reviewed amount.
    // A partial return has its own posted tax, never a share inferred here.
    const raw=e.kind===side&&e.reviewed_amount!=null?e.reviewed_amount:null;
    const valid=raw!=null&&bookingReviewAmount(e)===raw;
    const kind=e.kind===side?title[side]:side==="sale"?"반입":"반출";
    events.push({ref:e.reference,uid:parent?.balju_line,order:parent?.balju_order,
      link:parent?.balju_link,original:e.kind===side&&a.factor===1,
      day:a.effective_on,kind:kind+(a.factor<0?" 취소":""),tax:Number.isSafeInteger(e.tax)?sign*e.tax:null,
      reviewed:valid?sign*raw:null,invalidReview:raw!=null&&!valid,
      rounding:valid?sign*(e.gross-raw):0,
      credit:sign<0,qty:sign*e.quantity,goods:sign*e.gross});
  }
  const key=r=>JSON.stringify([r.uid,r.order,r.credit]);
  const remaining=group(events,key);
  const issues=[...report.issues],evidence=new Map();
  const rows=report.items.map(r=>{
    const checks=[...r.issues];
    let matched;
    const k=key({...r,credit:r.event==="반품/취소"});
    const candidates=remaining.get(k);
    if(!checks.length&&r.uid){
      if(!candidates)checks.push("원장 연결 없음");
      else if(candidates.length>1&&!candidates.every(e=>e.original&&e.link&&e.link===candidates[0].link))
        checks.push("원장 여러 건 · 확인 필요");
      else{
        const qty=candidates.reduce((sum,e)=>sum+e.qty,0);
        const gross=candidates.reduce((sum,e)=>sum+BigInt(e.goods),0n);
        remaining.delete(k);
        matched=candidates;
        if(candidates.some(e=>e.invalidReview))checks.push("검토액과 기장액 확인 필요");
        if(r.qty!==qty)checks.push("원장 수량 "+fmt(qty));
        if(BigInt(r.goods)!==gross){
          checks.push("상품 차액 "+fmt(BigInt(r.goods)-gross)+"원");
          const delta=candidates.reduce((sum,e)=>sum+e.rounding,0);
          if(delta)checks.push("10원 반올림 세액 "+(delta>0?"+":"")+fmt(delta)+"원");
        }
      }
    }
    const row=[r.row,r.event,r.uid||"—",r.order||"—",fmt(r.qty),fmt(r.goods),fmt(r.shipping),
      fmt(r.total),checks.join(" · ")||"상품 일치"];
    if(matched)evidence.set(row,{entries:matched,source:r.goods});
    return row;
  });
  for(const list of remaining.values()){
    for(const e of list){
      const row=["ERP",e.ref,e.uid||"—",e.order||"—",fmt(e.qty),fmt(e.goods),"—","—",
        e.uid?"미대조 원장":"외부 번호 없는 전표"];
      evidence.set(row,{entries:[e],source:null});
      rows.push(row);
    }
  }
  const ledger=events.reduce((sum,e)=>sum+BigInt(e.goods),0n);
  const freightDifferences=[],missingFreight=[];
  for(const [order,amount] of ledgerFreight){
    const expected=sourceFreight.get(order)||0n;
    if(expected!==amount)freightDifferences.push({order,expected,amount,diff:expected-amount});
  }
  for(const [parcel,info] of reviewed){
    if((charges.get(parcel)||0)<=0&&quantities.get(parcel)>0n&&info.reviewed>0)missingFreight.push(info);
  }
  return {rows,evidence,issues,ledger,costs,freightDifferences,missingFreight,shippingDiff:BigInt(report.shipping||0)-costs.shipping,
    diff:BigInt(report.goods)-ledger,review:rows.filter(r=>r.at(-1)!=="상품 일치").length};
}

// Show the posted amount and the pre-rounding review separately. Only the
// posted amount is used for reconciliation, even when a difference is small.
function auditDetail(cell,label,{entries,source}){
  const panel=add(cell,"details","");
  const summary=add(panel,"summary",label+" · 전표 "+entries.length+"건");
  summary.style.cursor="pointer";
  const body=add(panel,"div","");
  body.style.cssText="white-space:normal;overflow-wrap:anywhere;max-width:32em";
  function amount(line,name,value,signed=false){
    line.append(name+" ");
    const text=(signed&&value>0?"+":"")+fmt(value)+"원";
    markAmount(add(line,"span",text),value);
  }
  for(const e of entries){
    add(body,"strong",[e.kind,e.ref,e.day].join(" · "));
    const line=add(body,"div","수량 "+fmt(e.qty)+" · ");
    amount(line,"기장액",e.goods);
    if(e.tax!=null)amount(line," · 세액",e.tax);
    if(e.invalidReview)add(body,"div","검토액과 기장액 확인 필요").className="baljuWarning";
    if(e.reviewed==null)continue;
    const basis=add(body,"div","");
    amount(basis,"기장 전 검토액",e.reviewed);
    if(e.rounding)amount(basis," · 10원 반올림 세액",e.rounding,true);
  }
  if(source!=null&&entries.every(e=>e.reviewed!=null)){
    const reviewed=entries.reduce((sum,e)=>sum+BigInt(e.reviewed),0n);
    amount(add(body,"div",""),"정산서 − 검토액",BigInt(source)-reviewed,true);
  }
}

// Compare the same quantity including tax. ERP unit prices exclude the line tax.
export function linkLineReview(source,quantity,entry){
  if(!source?.ok||![source.price,quantity,entry.quantity].every(n=>Number.isSafeInteger(n)&&n>0)||
      !Number.isSafeInteger(source.amount)||!Number.isSafeInteger(entry.gross)||
      BigInt(source.price)*BigInt(quantity)!==BigInt(source.amount))return null;
  const expected=BigInt(source.price)*BigInt(entry.quantity);
  const gap=expected-BigInt(entry.gross);
  return {gap,text:"해당 수량 원본 "+fmt(expected)+"원 · 원본 − 전표 "+
    (gap>0n?"+":"")+fmt(gap)+"원"};
}

// This is an arithmetic comparison, not evidence of how a posted voucher was made.
// A split shipment can be rounded per voucher. Never use that to relax the link.
export function linkComparison(source,quantity,entries){
  const expected=BigInt(source.amount);
  let qty=0,amount=0n,rounded=false,compatible=source.ok&&Number.isSafeInteger(source.price)&&
    source.price>0&&BigInt(source.price)*BigInt(quantity)===expected;
  for(const e of entries){
    const gross=BigInt(e.gross);
    qty+=e.quantity;
    amount+=gross;
    if(!compatible)continue;
    const raw=BigInt(source.price)*BigInt(e.quantity);
    if(gross===raw)continue;
    if(gross===(raw+5n)/10n*10n)rounded=true;
    else compatible=false;
  }
  const diff=expected-amount;
  const match=entries.length>0&&entries.length<=100&&qty===quantity&&diff===0n;
  let hint="";
  if(match&&entries.length>1&&entries.some(e=>linkLineReview(source,quantity,e)?.gap))
    hint="합계는 일치하지만 전표별 차이가 서로 상쇄됩니다. 각 전표를 확인하세요.";
  if(compatible&&rounded&&qty===quantity&&diff!==0n){
    hint=(entries.length>1?"전표별 ":"")+"10원 반올림 계산과 일치 · "+fmt(expected)+"원 → "+fmt(amount)+
      "원. 원본 금액과 달라 연결할 수 없습니다. 새 초안을 만들기 전에 기존 전표를 확인하세요.";
  }
  return {qty,amount,diff,match,hint};
}

// Links do not change balances. Another reviewer can link a posted line
// without changing the totals shown by this window.
export function linkSelectionError(db,fresh,{row,side,sku,party,company},partyId,selected){
  if(!fresh||fresh.actor!==db.actor||!["erp_finance_view","erp_finance_write"].every(p=>fresh.permissions?.includes(p)))
    return "로그인 계정 또는 권한이 변경되었습니다. 다시 로그인하세요.";
  const changed="선택한 전표의 상태나 금액이 변경되었습니다. 원장을 새로 조회하세요.";
  if(!["purchase","sale"].includes(side)||!row[side]?.ok||!selected.size||selected.size>100)return changed;
  let original;
  for(const data of [db,fresh]){
    const parties=data.parties?.filter(p=>p.id===partyId);
    const current=parties?.[0];
    if(!current||parties.length!==1||(current.trade_side&&current.trade_side!==side)||
        original&&["code","name","trade_side"].some(key=>original[key]!==current[key])||
        party&&(party!==partyId||identity(current.name)!==identity(company)||
          data.parties.some(p=>p.id!==partyId&&(!p.trade_side||p.trade_side===side)&&identity(p.name)===identity(company))))
      return "거래처 코드·상호·매입매출 구분을 다시 확인하세요.";
    original=current;
    const products=data.finance?.products?.filter(p=>p.id===sku.id||identity(p.code)===identity(row.sku));
    if(products?.length!==1||identity(sku.code)!==identity(row.sku)||
        ["id","code","name","unit"].some(key=>products[0][key]!==sku[key]))
      return "품목 코드·명칭·단위가 변경되거나 중복되었습니다. 다시 조회하세요.";
    if(!Array.isArray(data.finance.entries))return changed;
    const found=new Map();
    for(const entry of data.finance.entries){
      if(entry.kind===side&&entry.balju_line===row.uid&&!entry.reversal_id&&entry.state!=="discarded")
        return "해당 주문상품고유번호에 연결된 전표가 있습니다. 기존 내역을 확인하세요.";
      if(!selected.has(entry.id))continue;
      const prior=selected.get(entry.id);
      if(found.has(entry.id)||entry.kind!==side||entry.party_id!==partyId||entry.sku_id!==sku.id||
          entry.state!=="posted"||entry.reversal_id||entry.balju_line||entry.balju_link||
          ["id","trade_date","reference","movement_id","quantity","price","tax","gross"].some(k=>entry[k]!==prior[k]))
        return changed;
      found.set(entry.id,entry);
    }
    if(found.size!==selected.size||!linkComparison(row[side],row.qty,[...found.values()]).match)return changed;
  }
  return "";
}

// Reimports must agree with every split, not just the first matching order line.
export function existingPriceIssue(entries,row,side,sku,party){
  const first=entries[0];
  if(entries.some(e=>e.party_id!==(party??first.party_id)))return "기존 전표 거래처 불일치";
  if(entries.some(e=>e.balju_order!==row.order||e.sku_id!==sku))return "기존 전표와 원본 차이";
  if(entries.some(e=>bookingReviewAmount(e)===null))return "검토액과 기장액 확인 필요";
  if(entries.some(e=>e.state!==first.state||!["draft","posted"].includes(e.state)))return "기존 전표 상태 확인 필요";
  if(entries.length>1&&entries.some(e=>!e.balju_link||e.balju_link!==first.balju_link))
    return "원장 여러 건 · 확인 필요";
  if(entries.reduce((s,e)=>s+e.quantity,0)!==row.qty||
      entries.reduce((s,e)=>s+(e.reviewed_amount??e.gross),0)!==row[side].amount)return "기존 전표와 원본 차이";
  return "";
}

// The ledger skips a redraw when activity and posted entries disagree. Never
// compare a freshly parsed file against the ledger left behind by such a refresh.
export function fileLedgerReady(db,fresh){
  return !!(fresh&&fresh.actor===db.actor&&Array.isArray(fresh.permissions)&&
    fresh.permissions.includes("erp_finance_view")&&
    fresh.permissions.includes("erp_finance_write")===db.permissions.includes("erp_finance_write")&&
    Array.isArray(fresh.parties)&&
    Array.isArray(fresh.finance?.products)&&journalEntryIndex(fresh.finance));
}

export function pricePartyMatch(rows,side){
  const matches=rows.filter(p=>!p.trade_side||p.trade_side===side);
  if(matches.length===1&&matches[0].id)return {party:matches[0].id,issue:""};
  return {party:"",issue:matches.length>1?"동명 거래처 코드 확인":"거래처 확인 필요"};
}

export function fileHistoryRows(rows,row,side,sku,party){
  if(!row.uid||!row.order||!sku||!party||!["sale","purchase"].includes(side))return [];
  return rows.filter(e=>e.id&&e.reference&&e.kind===side&&e.balju_line===row.uid&&e.balju_order===row.order&&
    e.sku_id===sku&&e.party_id===party&&!e.cost_type&&
    (e.state==="draft"&&!e.reversal_id||e.state==="posted"));
}

export function baljuUI(getDb,openDraft,api,refresh,showDrafts,showHistory){
  const dialog=el("baljuDialog"), files=el("baljuFiles"), picker=el("baljuPicker");
  const out=el("baljuResult"), note=el("baljuStatus"), party=el("baljuParty");
  let reports=[],generation=0;
  const reloadLedger=(message="")=>{
    const current=getDb();
    return refresh(message,"snapshot",fresh=>fileLedgerReady(current,fresh));
  };
  const batchButton=el("batchOpen");
  const dispatch=document.createElement("button");
  dispatch.id="dispatchOpen";
  dispatch.textContent="출고일·업체별 자동 입력";
  dispatch.hidden=true;
  batchButton.before(dispatch);
  const closing=el("closingFromFile");
  closing.onclick=()=>{
    const index=picker.selectedIndex,report=reports[index];
    if(report?.type!=="settlement"||!files.files[0])return;
    openClosing(getDb(),api,files.files[0],{index,report,partyId:party.value});
  };
  dispatch.onclick=()=>openBatch(true);
  batchButton.onclick=()=>openBatch(false);
  const openBatch=daily=>bookingReview(getDb(),Array.from(files.files),async()=>{
    if(!await reloadLedger()){
      clear();files.value="";
      note.textContent="초안 저장 후 최신 원장을 확인하지 못했습니다. 원장을 새로고침하세요.";
      return false;
    }
    render();
    return true;
  },batch=>{dialog.close();showDrafts(batch);},daily);
  function clear(){
    generation++;
    dispatch.hidden=batchButton.hidden=true;
    closing.hidden=true;
    reports=[];out.replaceChildren();note.textContent="";
    picker.replaceChildren();party.replaceChildren();
    el("baljuChoices").hidden=true;
  }
  function table(headers,rows,evidence){
    const pager=add(out,"div","");
    pager.className="period";
    const wrapper=add(out,"div","");
    wrapper.className="baljuScroll";
    const t=add(wrapper,"table",""),h=add(add(t,"thead",""),"tr","");
    for(const label of headers)add(h,"th",label);
    const body=add(t,"tbody","");
    function page(offset){
      body.replaceChildren();pager.replaceChildren();wrapper.scrollTop=0;
      if(rows.length>100){
        const prev=add(pager,"button","이전");
        prev.disabled=offset===0;prev.onclick=()=>page(offset-100);
        add(pager,"span",(offset+1)+"–"+Math.min(rows.length,offset+100)+" / "+rows.length);
        const next=add(pager,"button","다음");
        next.disabled=offset+100>=rows.length;next.onclick=()=>page(offset+100);
      }
      for(const row of rows.slice(offset,offset+100)){
      const tr=add(body,"tr","");
      for(const [i,value] of row.entries()){
        const td=add(tr,"td",typeof value==="object"?"":value);
        td.dataset.label=headers[i];
        if(i===row.length-1&&evidence?.has(row)){
          td.replaceChildren();
          auditDetail(td,value,evidence.get(row));
        }
        if(["상품","배송비","합계","매입단가","매출단가","정산 배송비","ERP 배송비","배송비 차액","검토 배송비"].includes(headers[i]))markAmount(td,value);
        if(typeof value==="object")td.append(value);
      }
      }
    }
    page(0);
  }
  function render(){
    const db=getDb(),report=reports[Number(picker.value)];
    out.replaceChildren();
    if(!report)return;
    const settle=report.type==="settlement";
    party.parentElement.hidden=!settle;
    if(settle){
      add(out,"h3",report.party+" · "+title[report.side]+"　"+report.start+" ~ "+report.end);
      const summary="상품 "+fmt(report.goods)+"원　배송비 "+fmt(report.shipping)+"원　정산 총액 "+fmt(report.total)+"원";
      add(out,"p",summary);
      if(!party.value){
        add(out,"p",report.issues.join(" · ")||"원본 합계 검산 통과");
        add(out,"p","원장 대조를 위해 ERP 거래처를 선택하세요.");
        table(["행","구분","고유번호","주문번호","수량","상품","배송비","합계","확인"],report.items.map(r=>
          [r.row,r.event,r.uid||"—",r.order||"—",fmt(r.qty),fmt(r.goods),fmt(r.shipping),fmt(r.total),r.issues.join(" · ")||"미대조"]));
        return;
      }
      const result=audit(report,db,party.value);
      const status=add(out,"p","ERP 상품 "+fmt(result.ledger)+"원　원본 − ERP "+fmt(result.diff)+
        "원　상품 중 확인할 행 "+result.review+"건　"+(result.issues.join(" · ")||"원본 합계 검산 통과"));
      status.className=result.issues.length||result.review||result.diff?"baljuWarning":"priceNote";
      const charges=add(out,"p","ERP 배송비 "+fmt(result.costs.shipping)+"원　배송비 차액 "+
        fmt(result.shippingDiff)+"원　별도 수수료 "+fmt(result.costs.fee)+"원");
      charges.className=result.shippingDiff||result.freightDifferences.length||result.missingFreight.length?"baljuWarning":"priceNote";
      if(result.missingFreight.length){
        add(out,"strong","검토 배송비 확정 전표 없음 "+result.missingFreight.length+"건").className="baljuWarning";
        table(["주문번호","검토 배송비"],result.missingFreight.map(r=>[r.order,fmt(r.reviewed)]));
      }
      if(result.freightDifferences.length){
        add(out,"strong","주문별 배송비 차이 "+result.freightDifferences.length+"건").className="baljuWarning";
        table(["주문번호","정산 배송비","ERP 배송비","배송비 차액"],
          result.freightDifferences.map(r=>[r.order,fmt(r.expected),fmt(r.amount),fmt(r.diff)]));
      }
      add(out,"small","정산기간 내 확정 전표 기준 · 차액은 원본에서 ERP를 뺀 값입니다. 수수료는 확인용이며 자동 차감하지 않습니다.");
      table(["행","구분","고유번호","주문번호","수량","상품","배송비","합계","확인"],result.rows,result.evidence);
      return;
    }
    if(report.type==="orders"){
      add(out,"p","단가 파일과 함께 선택하면 같은 주문상품고유번호의 거래처와 수량을 확인합니다.");
      table(["행","고유번호","주문번호","상품코드","수량","매입처","매출처","거래구분","확인"],
        report.items.map(r=>[r.row,r.uid,r.order,r.sku,r.qty,r.purchaseName,r.saleName,r.trade,r.issues.join(" · ")||"주문 내역"]));
      return;
    }
    const orders=group(reports.filter(f=>f.type==="orders").flatMap(f=>f.items),r=>r.uid);
    const prices=group(reports.filter(f=>f.type==="prices").flatMap(f=>f.items),r=>r.uid);
    const skus=group(db.finance.products,p=>identity(p.code));
    const names=group(db.parties,p=>identity(p.name));
    const byLine=group(db.finance.entries.filter(e=>e.balju_line),e=>e.kind+":"+e.balju_line);
    const existing=group(db.finance.entries.filter(e=>e.balju_line&&!e.reversal_id&&e.state!=="discarded"),e=>e.kind+":"+e.balju_line);
    const available=group(db.finance.entries.filter(e=>e.state==="posted"&&!e.balju_line&&!e.balju_link&&!e.reversal_id&&e.sku_id),
      e=>e.kind+":"+e.sku_id);
    const canWrite=db.permissions.includes("erp_finance_write");
    add(out,"p","기존 수기 전표와 중복되지 않는지 확인하세요. 주문 내역과 단가를 함께 선택하면 거래처를 불러옵니다.");
    const rows=report.items.map(r=>{
      const matches=orders.get(r.uid)||[],order=matches[0],products=skus.get(identity(r.sku))||[];
      const sku=products.length===1?products[0]:null;
      const checks=[...r.issues],warnings=[];
      const productIssue=sku?"":products.length?"품목 코드 중복":"품목 미등록";
      if(productIssue)checks.push(productIssue);
      if(orders.size&&!order)checks.push("주문 내역 없음");
      if(matches.length>1||prices.get(r.uid).length>1)checks.push("고유번호 중복");
      if(order)checks.push(...order.issues);
      if(order&&(order.order!==r.order||identity(order.sku)!==identity(r.sku)||order.qty!==r.qty))
        checks.push("주문 정보 불일치");
      const action=side=>{
        const company=order?.[side+"Name"]||(side==="sale"?r.seller:"");
        const key=identity(company);
        const mapping=pricePartyMatch(key?names.get(key)||[]:[],side);
        const old=existing.get(side+":"+r.uid);
        function withHistory(content){
          if(!showHistory||checks.length||!r[side].ok||!mapping.party||!db.permissions.includes("erp_finance_view"))return content;
          const rows=fileHistoryRows(byLine.get(side+":"+r.uid)||[],r,side,sku.id,mapping.party);
          if(!rows.length)return content;
          const cell=document.createElement("div");
          cell.append(content);
          const detail=add(cell,"details","");
          const canceled=rows.filter(e=>e.reversal_id).length;
          add(detail,"summary","전표 이력 "+rows.length+"건"+(canceled?" · 취소 "+canceled+"건":""));
          const actions=add(detail,"div","");
          actions.className="baljuActions";
          for(const entry of rows){
            const state=entry.reversal_id?"취소":entry.state==="draft"?"초안":"확정";
            const label=[state,entry.party_code,entry.reference,entry.trade_date].filter(Boolean).join(" · ");
            const button=add(actions,"button",label);
            button.type="button";
            button.setAttribute("aria-haspopup","dialog");
            button.onclick=()=>showHistory(db,entry.id);
          }
          return cell;
        }
        if(old){
          const refs=old.map(e=>e.reference).join(", ");
          const issue=productIssue||existingPriceIssue(old,r,side,sku.id,mapping.party||null)||mapping.issue;
          if(issue||checks.length||!r[side].ok){
            warnings.push(title[side]+" 전표 확인");
            const codes=[...new Set(old.map(e=>e.party_code).filter(Boolean))];
            return [issue||"원본 확인 필요",...codes,refs].join(" · ");
          }
          const caption=(old[0].state==="draft"?"초안 ":"확정 ")+refs;
          const before=old.length===1&&bookingReviewAmount(old[0]);
          if(!before||before===old[0].gross)return withHistory(caption);
          const cell=document.createElement("span"),delta=old[0].gross-before;
          cell.textContent=caption;
          add(cell,"br","");
          add(cell,"small","검토 "+fmt(before)+"원 → ERP "+fmt(old[0].gross)+
            "원 · 반올림 세액 "+(delta>0?"+":"")+fmt(delta)+"원");
          return withHistory(cell);
        }
        if(!r[side].ok){warnings.push(title[side]+" 단가·수량 확인");return "단가·수량 확인";}
        if(mapping.issue)warnings.push(title[side]+" "+mapping.issue);
        if(!canWrite||checks.length)return withHistory("—");
        const source={row:r,side,sku,company,party:mapping.party,
          date:order?.shipped||order?.ordered||""};
        const controls=document.createElement("div");
        controls.className="baljuActions";
        const options=available.get(side+":"+sku.id);
        if(options?.some(e=>!source.party||source.party===e.party_id))
          add(controls,"button","기존 연결").onclick=()=>linkDialog(source,options);
        add(controls,"button",title[side]+" 초안").onclick=()=>openDraft(source);
        return withHistory(controls);
      };
      const purchase=action("purchase"),sale=action("sale");
      const summary=checks.length?checks:[order?"주문번호·품목·수량 일치":"주문 파일 없음"];
      return [r.row,r.uid,r.order,r.sku+" "+(sku?.name||""),r.qty,fmt(r.purchase.price),fmt(r.sale.price),
        [...summary,...warnings].join(" · "),purchase,sale];
    });
    table(["행","고유번호","주문번호","품목","수량","매입단가","매출단가","확인","매입","매출"],rows);
  }
  function linkDialog(source,options){
    const {row,side,sku,company}=source,db=getDb();
    const modal=el("linkDialog"),selector=el("linkParty"),search=el("linkSearch");
    const save=el("linkSave"),close=el("linkClose"),list=el("linkOptions"),err=el("linkError");
    const refs=new Map((db.fulfilment||[]).map(m=>[m.action_id,m.line_ref]));
    const selected=new Map();
    el("linkSource").textContent=title[side]+" · "+(company||"거래처 확인")+" · "+row.order+" / "+row.uid+
      "　"+sku.code+" "+sku.name+"　"+row.qty+sku.unit+" · 원본 단가 "+fmt(row[side].price)+"원 · 원본 합계 "+fmt(row[side].amount)+"원";
    selector.replaceChildren();
    add(selector,"option","선택").value="";
    db.parties.filter(p=>!p.trade_side||p.trade_side===side).forEach(p=>add(selector,"option",p.name+" · "+p.code).value=p.id);
    selector.value=source.party;
    selector.disabled=Boolean(source.party);
    search.value="";err.textContent="";
    function totals(){
      const {qty,amount,diff,match,hint}=linkComparison(row[side],row.qty,[...selected.values()]);
      save.disabled=!match;
      const panel=el("linkTotals");
      panel.className=save.disabled?"baljuWarning":"priceNote";
      panel.textContent="선택 "+selected.size+"건 · "+qty+sku.unit+" · "+fmt(amount)+"원　원본 − 선택 전표 "+
        (row.qty-qty)+sku.unit+" / "+fmt(diff)+"원";
      if(hint)add(panel,"div",hint).className="baljuWarning";
    }
    function choices(){
      list.replaceChildren();
      const q=identity(search.value);
      for(const e of options){
        if(e.party_id!==selector.value)continue;
        const detail=[e.trade_date,e.reference,refs.get(e.movement_id),e.memo].filter(Boolean).join(" · ");
        if(!selected.has(e.id)&&!identity(detail).includes(q))continue;
        const line=add(list,"label","");
        const tick=add(line,"input","");
        tick.type="checkbox";tick.checked=selected.has(e.id);
        const info=add(line,"span",detail);
        add(info,"br","");
        add(info,"small","공급단가 "+fmt(e.price)+"원 · 공급가 "+fmt(e.gross-e.tax)+"원 · 세액 "+fmt(e.tax)+"원");
        const review=linkLineReview(row[side],row.qty,e);
        add(info,"br","");
        const comparison=add(info,"small",review?.text||"원본 단가·수량 확인 필요");
        if(!review||review.gap)comparison.className="baljuWarning";
        add(line,"strong",e.quantity+sku.unit+" · "+fmt(e.gross)+"원");
        tick.onchange=()=>{
          if(tick.checked)selected.set(e.id,e);else selected.delete(e.id);
          totals();
        };
      }
      if(!list.childElementCount)add(list,"p","선택 조건에 맞는 미연결 확정 전표가 없습니다.");
      totals();
    }
    selector.onchange=()=>{selected.clear();choices();};
    search.oninput=choices;
    close.onclick=()=>modal.close();
    const submit=async()=>{
      if(save.disabled)return;
      const partyId=selector.value,token=generation,lines=new Map(selected);
      err.textContent="";
      const request=crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
      const controls=modal.querySelectorAll("input:enabled,select:enabled,button:enabled");
      controls.forEach(c=>c.disabled=true);
      modal.oncancel=e=>e.preventDefault();
      try{
        const fresh=await api();
        if(!modal.open||save.onclick!==submit)return;
        if(token!==generation||!dialog.open||partyId!==selector.value)
          throw Error("선택한 파일 또는 거래처가 변경되었습니다. 다시 조회하세요.");
        const issue=linkSelectionError(db,fresh,source,partyId,lines);
        if(issue)throw Error(issue);
        if(!fileLedgerReady(db,fresh))throw Error("최신 원장을 확인하지 못했습니다. 다시 조회하세요.");
        await api({op:"link_balju",actor:db.actor,request,kind:side,party:partyId,sku:sku.id,
          entries:[...lines.keys()],baljuLine:row.uid,baljuOrder:row.order,baljuAmount:row[side].amount,qty:row.qty});
        modal.close();
        if(!await reloadLedger("기존 전표 연결 완료")){
          clear();files.value="";
          note.textContent="연결은 저장됐지만 원장을 갱신하지 못했습니다. 파일을 다시 선택하세요.";
          return;
        }
        render();
        note.textContent=row.order+" · "+selected.size+"건 연결 완료. 재고와 장부 금액은 그대로입니다.";
      }catch(error){err.textContent=error.message;}
      finally{
        if(save.onclick===submit){controls.forEach(c=>c.disabled=false);modal.oncancel=null;}
      }
    };
    save.onclick=submit;
    modal.onclose=()=>{
      list.replaceChildren();selector.replaceChildren();
      search.disabled=close.disabled=false;
      search.oninput=selector.onchange=save.onclick=modal.oncancel=null;
    };
    choices();modal.showModal();
  }
  picker.onchange=()=>{
    const report=reports[Number(picker.value)];
    const candidates=getDb().parties.filter(p=>!report.side||!p.trade_side||p.trade_side===report.side);
    party.replaceChildren();
    add(party,"option","선택").value="";
    candidates.forEach(p=>add(party,"option",p.name+" · "+p.code).value=p.id);
    const possible=candidates.filter(p=>identity(p.name)===identity(report.party));
    party.value=possible.length===1?possible[0].id:"";
    render();
  };
  party.onchange=render;
  files.onchange=async()=>{
    clear();
    const token=generation,db=getDb(),batch=[];
    const selected=Array.from(files.files);
    if(!selected.length)return;
    if(selected.length>10||selected.reduce((s,f)=>s+f.size,0)>8*1024*1024){
      note.textContent="한 번에 10개, 합계 8MB 이하로 선택하세요.";return;
    }
    try{
      let count=0;
      for(const [i,file] of selected.entries()){
        note.textContent=(i+1)+" / "+selected.length+"　"+file.name+" 읽는 중";
        const response=await fetch("/api/erp/balju",{method:"POST",body:file,redirect:"error",
          headers:{"Content-Type":"application/octet-stream","X-Workhub-ERP":"1","X-Workhub-Actor":String(db.actor)}});
        const result=await response.json();
        if(token!==generation)return;
        if(!response.ok)throw Error(file.name+" · "+result.error);
        for(const report of result){
          count+=report.items.length;
          if(count>15000)throw Error("한 번에 상세 15,000행까지 확인할 수 있습니다.");
          batch.push({...report,file:file.name});
        }
      }
      // A different workstation can link entries without changing balances.
      // Wait for a fresh ledger, including when a manual refresh was still in flight.
      if(!await reloadLedger())throw Error("최신 원장을 확인하지 못했습니다. 파일을 다시 선택하세요.");
      if(token!==generation)return;
      reports=batch;
      closing.hidden=!(selected.length===1&&reports.every(r=>r.type==="settlement")&&db.permissions.includes("erp_view"));
      dispatch.hidden=batchButton.hidden=!(selected.length===2&&reports.length===2&&
        reports.some(r=>r.type==="prices")&&reports.some(r=>r.type==="orders")&&db.permissions.includes("erp_view"));
      reports.forEach((r,i)=>add(picker,"option",(i+1)+". "+title[r.type]+" · "+(r.party||"")+
        " "+r.items.length+"행 · "+r.file).value=i);
      el("baljuChoices").hidden=false;
      note.textContent="원본 "+reports.length+"개 · "+count+"행　확정 전표와 재고는 변경되지 않습니다.";
      picker.onchange();
    }catch(error){if(token===generation){clear();files.value="";note.textContent=error.message;}}
  };
  el("baljuClose").onclick=()=>dialog.close();
  dialog.onclose=()=>{clear();files.value="";};
  return {open:()=>dialog.showModal(),redraw:()=>{if(dialog.open&&reports.length)render();}};
}
