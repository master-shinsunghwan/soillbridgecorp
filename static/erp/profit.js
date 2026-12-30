import {bookingReviewAmount,markAmount} from "./amounts.js";
// Ledger totals follow effective dates. Margins require a complete pair of order lines.
const kinds={sale:"매출",purchase:"매입",sale_return:"매출 반품",purchase_return:"매입 반품"};
const charges={fee:"수수료",shipping:"배송비"};
const fmt=n=>n.toLocaleString("ko-KR");
const won=n=>fmt(n)+"원";
const sortAmount=(a,b)=>a===b?0:a>b?-1:1;
const company=e=>e.party+" · "+e.party_code;

export function rate(amount,base){
  if(base<=0n)return "—";
  const value=((amount<0n?-amount:amount)*10000n+base/2n)/base;
  return (amount<0n&&value?"−":"")+fmt(value/100n)+"."+String(value%100n).padStart(2,"0")+"%";
}

function partition(list,key){
  const groups=new Map();
  for(const item of list){
    const k=key(item);
    if(!groups.has(k))groups.set(k,[]);
    groups.get(k).push(item);
  }
  return Array.from(groups.values());
}

export function ledgerTotals(rows){
  const t={sale:0n,purchase:0n,shipping:0n,fee:0n,saleCharge:0n,purchaseCharge:0n};
  for(const r of rows){
    t[r.side]+=r.amount;
    if(r.charge){
      t[r.side+"Charge"]+=r.amount;
      t[r.charge]+=r.side==="sale"?r.amount:-r.amount;
    }
  }
  return t;
}

const lineKey=e=>e.balju_line?JSON.stringify([e.balju_line,e.balju_order,e.sku_id]):e.id;
function lineResult(rows,partial,conflict){
  const active=rows.filter(r=>!r.voided);
  const base=active[0]?.root||rows[0].root;
  const sale=active.filter(r=>r.side==="sale"),purchase=active.filter(r=>r.side==="purchase");
  const seller=sale[0]?.root||rows.find(r=>r.side==="sale")?.root;
  const supplier=purchase[0]?.root||rows.find(r=>r.side==="purchase")?.root;
  const qty=(list,returned)=>list.reduce((n,r)=>r.returned===returned?n+r.qty:n,0n);
  const sold=qty(sale,false),bought=qty(purchase,false);
  const units=sold+qty(sale,true),received=bought+qty(purchase,true);
  const amounts=ledgerTotals(rows);
  let reason="";
  if(!active.length)reason="기간 내 취소";
  else if(!base.balju_line||!base.balju_order||!base.sku_id)reason="주문 미연결";
  else if(conflict)reason="주문·품목 불일치";
  else if(partial||active.some(r=>r.factor<0))reason="기간 밖 전표";
  // Check each original booking, before netting returns or combining split shipments.
  else if(active.some(r=>bookingReviewAmount(r.root)===null))reason="발주모아 기장 전 검토액 확인 필요";
  else if(!sale.length)reason="매출 미확인";
  else if(!purchase.length)reason="매입 미확인";
  else if(new Set(sale.map(r=>r.root.party_id)).size>1||new Set(purchase.map(r=>r.root.party_id)).size>1)
    reason="거래처 확인";
  else if(sold!==bought||units!==received)reason="수량 불일치";
  else if(!units&&!amounts.sale&&!amounts.purchase)reason="전액 반품";
  else if(units<=0n||amounts.sale<=0n||amounts.purchase<=0n)reason="잔여 금액 확인";
  const profit=reason?null:amounts.sale-amounts.purchase;
  const state=!reason?(profit<0n?"loss":"ok"):["기간 내 취소","전액 반품"].includes(reason)?"closed":"check";
  return {rows,base,seller,supplier,units,received,reason,profit,state,...amounts};
}

export function analyze(finance,from,to){
  const entries=new Map(finance.entries.map(e=>[e.id,e]));
  const products=new Map(finance.products.map(p=>[p.id,p]));
  const prior=new Set(),keys=new Map(),conflicts=new Set();
  for(const e of entries.values()){
    if(e.state!=="posted"||!e.balju_line||e.trade_date>to||e.reversed_on&&e.reversed_on<=to)continue;
    const key=lineKey(e);
    if(e.trade_date<from)prior.add(key);
    if(keys.has(e.balju_line)&&keys.get(e.balju_line)!==key)conflicts.add(e.balju_line);
    keys.set(e.balju_line,key);
  }
  const events=[];
  for(const {id,effective_on:date,factor} of finance.activity){
    const e=entries.get(id);
    if(date<from||date>to||e?.state!=="posted"||!Object.hasOwn(kinds,e.kind))continue;
    const returned=Boolean(e.target_id),root=returned?entries.get(e.target_id):e;
    const sign=BigInt(returned?-factor:factor),product=products.get(root.sku_id);
    const charge=root.cost_type;
    const label=charges[charge]||(product?product.name+" · "+product.code:"품목 미지정");
    const search=[e.reference,root.reference,e.party,e.party_code,root.balju_line,root.balju_order,
      label,e.memo].join(" ").toLowerCase();
    events.push({e,root,date,factor,returned,label,charge,search,side:root.kind,
      voided:Boolean(e.reversed_on&&e.reversed_on<=to&&e.trade_date>=from),
      amount:sign*(BigInt(e.gross)-BigInt(e.tax)),qty:sign*BigInt(e.quantity)});
  }
  const lines=partition(events.filter(r=>!r.charge),r=>lineKey(r.root)).map(group=>{
    const root=group[0].root;
    return lineResult(group,prior.has(lineKey(root)),conflicts.has(root.balju_line));
  });
  return {events,lines};
}

export function margins(lines){
  const t={sale:0n,purchase:0n,matched:0n,cost:0n,profit:0n,count:0,check:0,loss:0};
  for(const item of lines){
    t.sale+=item.sale;
    t.purchase+=item.purchase;
    if(item.profit!==null){
      t.count++;
      t.matched+=item.sale;
      t.cost+=item.purchase;
      t.profit+=item.profit;
    }else if(item.state==="check")t.check++;
    if(item.state==="loss")t.loss++;
  }
  return {...t,rate:rate(t.profit,t.matched)};
}

// Compare ratios by cross multiplication. Unpriced lines always come last in profit rankings.
export function ranked(items,sort){
  return [...items].sort((a,b)=>{
    const tie=sortAmount(a.sale,b.sale)||(a.name||"").localeCompare(b.name||"","ko");
    if(sort==="sales")return tie;
    const x=a.matched??(a.profit===null?0n:a.sale),y=b.matched??(b.profit===null?0n:b.sale);
    if(!x||!y)return !x&&!y?tie:!x?1:-1;
    if(sort==="profit")return sortAmount(a.profit,b.profit)||tie;
    return (sort==="low"?-1:1)*sortAmount(a.profit*y,b.profit*x)||tie;
  });
}

export function groupsFor(lines,view){
  const bySku=view==="sku";
  return partition(lines,l=>bySku?l.base.sku_id:l.seller?.party_id).map(items=>{
    const first=items.find(l=>l.seller)||items[0];
    const name=bySku?first.rows[0].label:first.seller?company(first.seller):"판매처 미확인";
    return {items,name,...margins(items)};
  });
}

const $=id=>document.getElementById("profit"+id);
function add(parent,tag,text=""){
  const el=document.createElement(tag);
  el.textContent=text;
  parent.append(el);
  return el;
}
function reviewDetail(cell,{root,returned,factor}){
  const reviewed=bookingReviewAmount(root);
  if(reviewed===undefined||reviewed===root.gross)return;
  const prefix=returned||factor<0?"원전표 ":"";
  const before=Number.isSafeInteger(root.reviewed_amount)&&root.reviewed_amount>0?won(root.reviewed_amount):"확인 필요";
  const booked=Number.isSafeInteger(root.gross)&&root.gross>0?won(root.gross):"확인 필요";
  const detail=add(cell,"small",prefix+"세금 포함 · 검토 "+before+" → 기장 "+booked);
  if(reviewed===null){
    detail.append(" · 검토액 확인 필요");
    detail.className="low";
  }else{
    const delta=root.gross-reviewed;
    detail.append(" · 세액 조정 "+(delta>0?"+":"")+won(delta));
  }
}
function button(parent,text,click){
  const el=add(parent,"button",text);
  el.onclick=click;
  return el;
}

export function profitReport(db,view,focus){
  const dialog=$("Dialog"),from=$("From"),to=$("To"),range=$("Range"),query=$("Query");
  const state=$("State"),sort=$("Sort"),charge=$("Charge"),totals=$("Totals"),out=$("Rows"),pages=$("Pages"),note=$("Note");
  const today=db.asOf.slice(0,10),month=today.slice(0,8)+"01";
  const tabs=[...$("Nav").querySelectorAll("button")];
  let tab="sku",page=0,data,scope=null;
  const history=[];
  const pageSize=50;
  function reset(){
    from.value=view.from||(view.to?"":month);
    to.value=view.to||today;
    range.value=!view.from&&!view.to?"month":"";
    sort.value="sales";
    query.value=state.value=charge.value="";
  }
  function selectRange(){
    const lastDay=new Date(Date.parse(month)-86400000).toISOString().slice(0,10);
    if(!range.value)return;
    from.value={month,last:lastDay.slice(0,8)+"01",year:today.slice(0,4)+"-01-01",all:""}[range.value];
    to.value=range.value==="last"?lastDay:today;
    recalc();
  }
  function recalc(){
    const end=to.value||"9999-12-31";
    data=from.value>end||from.validity.badInput||to.validity.badInput?null:analyze(db.finance,from.value,end);
    restart();
  }
  function restart(){
    page=0;scope=null;history.length=0;
    draw();
  }
  function drill(next,label,items){
    history.push({tab,scope,page});
    scope={label,items};tab=next;page=0;draw();
  }
  function back(){
    if(!history.length)return;
    ({tab,scope,page}=history.pop());draw();
  }
  function card(title,value,detail,low=false){
    const el=add(totals,"div");
    if(low)el.className="negative";
    add(el,"small",title);
    markAmount(add(el,"strong",value),value);
    add(el,"small",detail);
  }
  function table(headings,list,paint){
    if(!list.length){add(out,"p","조건에 맞는 확정 전표가 없습니다.");return;}
    const grid=add(out,"table"),head=grid.createTHead().insertRow(),body=grid.createTBody();
    headings.forEach(h=>add(head,"th",h));
    for(const item of list.slice(page*pageSize,(page+1)*pageSize)){
      const tr=body.insertRow();
      function cell(text,detail,action){
        const td=tr.insertCell();
        td.dataset.label=headings[td.cellIndex];
        if(action)button(td,text,action);
        else if(typeof text==="bigint"){
          td.textContent=fmt(text);
          if(td.dataset.label!=="수량")markAmount(td,text);
          if(text<0n)td.className="low";
        }else td.textContent=text??"—";
        if(detail)add(td,"small",detail);
        return td;
      }
      paint(item,cell);
    }
    if(list.length<=pageSize)return;
    const count=Math.ceil(list.length/pageSize);
    button(pages,"이전",()=>{page--;draw();}).disabled=page===0;
    add(pages,"span",(page+1)+" / "+count+"　"+fmt(list.length)+"건");
    button(pages,"다음",()=>{page++;draw();}).disabled=page+1===count;
  }
  function entries(rows){
    table(["전표번호","적용일","거래처","품목 · 구분","수량","공급가액","주문번호"],rows,(r,c)=>{
      c(r.e.reference,(r.factor<0?"취소 · ":"")+kinds[r.e.kind],()=>{dialog.close();focus(r.e.id);});
      c(r.date);c(r.e.party,r.e.party_code);c(r.label,r.e.target);c(r.qty);c(r.amount);
      reviewDetail(c(r.root.balju_order,r.root.balju_line),r);
    });
  }
  function ledger(list){
    const t=ledgerTotals(list);
    card("순매출",won(t.sale),"상품 "+won(t.sale-t.saleCharge));
    card("순매입",won(t.purchase),"상품 "+won(t.purchase-t.purchaseCharge));
    card("배송비 차액",won(t.shipping),"매출 − 매입",t.shipping<0n);
    card("수수료 차액",won(t.fee),"매출 − 매입",t.fee<0n);
    note.textContent="원 · 공급가액 기준. 순매출과 순매입은 별도 배송비·수수료를 포함하며 반품·취소는 발생일에 반영합니다. 수금·지급과 초안은 제외합니다.";
    if(tab==="entry"){entries(list);return;}
    const party=tab==="party";
    const groups=partition(list,r=>party?r.e.party_id:r.date.slice(0,7)).map(rows=>({
      rows,name:party?company(rows[0].e):rows[0].date.slice(0,7),...ledgerTotals(rows)
    })).sort((a,b)=>party?sortAmount(a.sale+a.purchase,b.sale+b.purchase):b.name.localeCompare(a.name));
    table([party?"거래처 · 코드":"거래월","상품 매출","상품 매입","배송비 차액","수수료 차액","순매출","순매입"],groups,(g,c)=>{
      c(g.name,g.rows.length+"건",()=>drill("entry",g.name,g.rows));
      c(g.sale-g.saleCharge);c(g.purchase-g.purchaseCharge);c(g.shipping);c(g.fee);c(g.sale);c(g.purchase);
    });
  }
  function goods(lines){
    const t=margins(lines);
    card("상품 순매출",won(t.sale),"산출 대상 "+won(t.matched));
    card("상품 순매입",won(t.purchase),"대응 매입 "+won(t.cost));
    card("상품 이익",t.count?won(t.profit):"—","산출 "+t.count+"건 · 적자 "+t.loss+"건",t.profit<0n);
    card("상품 이익률",t.rate,"확인 필요 "+t.check+"건",t.profit<0n);
    note.textContent=(tab==="seller"?"판매처는 매출 거래처 기준입니다. ":"")+"원 · 공급가액 기준. 기간 내 주문번호·주문행·품목·수량이 일치하는 매출과 매입만 산출합니다. 기록된 검토액과 기장액이 10원 반올림 기준에 맞지 않으면 이익 계산에서 제외합니다. 상품 이익률 = 상품 이익 ÷ 산출 대상 매출. 배송비·수수료는 거래처별·월별에서 확인하세요.";
    if(tab==="line"){
      table(["주문번호 · 고유번호","상품","판매처 · 매입처","매출 / 매입 수량","순매출","순매입","상품 이익","이익률 · 상태"],ranked(lines,sort.value),(l,c)=>{
        const title=l.base.balju_order||l.base.reference;
        c(title,l.base.balju_line,()=>drill("entry",title,l.rows));
        c(l.rows[0].label);c(l.seller?.party,l.supplier?.party);
        c(fmt(l.units)+" / "+fmt(l.received));c(l.sale);c(l.purchase);c(l.profit);
        const result=c(l.reason||rate(l.profit,l.sale));
        if(l.state==="check"||l.state==="loss")result.className="low";
      });
      return;
    }
    table([tab==="sku"?"상품 · 코드":"판매처 · 코드","상품 순매출","상품 순매입","산출 대상 매출","대응 매입","상품 이익","이익률","확인 필요"],
      ranked(groupsFor(lines,tab),sort.value),(g,c)=>{
        c(g.name,"산출 "+g.count+"건 · 적자 "+g.loss+"건",()=>drill("line",g.name,g.items));
        c(g.sale);c(g.purchase);c(g.matched);c(g.cost);c(g.count?g.profit:null);
        const rateCell=c(g.rate);
        if(g.profit<0n)rateCell.className="low";
        const check=c(g.check+"건");
        if(g.check)check.className="low";
      });
  }
  function draw(){
    for(const el of [totals,out,pages,note])el.replaceChildren();
    for(const b of tabs){
      const on=b.dataset.profit===tab;
      b.classList.toggle("active",on);b.setAttribute("aria-pressed",String(on));
    }
    const margin=["sku","seller","line"].includes(tab);
    sort.hidden=!margin;
    state.hidden=!margin||!!scope;
    charge.hidden=margin||!!scope;
    $("Back").hidden=!scope;
    $("Scope").textContent=scope?.label||(margin?"상품 이익 · 부대비용 제외":"확정 장부 · 부대비용 포함");
    if(!data){note.textContent="분석 기간의 시작일과 종료일을 확인하세요.";return;}
    const q=query.value.trim().toLowerCase();
    const match=r=>!q||r.search.includes(q);
    if(margin)goods(scope?.items||data.lines.filter(l=>l.rows.some(match)&&
      (!state.value||(state.value==="matched"?l.profit!==null:l.state===state.value))));
    else ledger(scope?.items||data.events.filter(r=>match(r)&&(!charge.value||(r.charge||"goods")===charge.value)));
    out.scrollTop=out.scrollLeft=0;
    dialog.querySelector("section").scrollTop=0;
  }
  reset();
  for(const b of tabs)b.onclick=()=>{tab=b.dataset.profit;restart();};
  from.onchange=to.onchange=()=>{range.value="";recalc();};
  range.onchange=selectRange;
  sort.onchange=()=>{page=0;draw();};
  state.onchange=charge.onchange=query.oninput=restart;
  $("Reset").onclick=()=>{reset();recalc();};
  $("Back").onclick=back;
  $("Close").onclick=()=>dialog.close();
  $("Stamp").textContent=db.asOf.slice(0,16).replace("T"," ")+" 기준 · 한국 시간";
  dialog.onclose=()=>{
    for(const el of [totals,out,pages,note,$("Stamp"),$("Scope")])el.replaceChildren();
    for(const el of dialog.querySelectorAll("input,select,button")){
      el.onclick=el.oninput=el.onchange=null;
      if(el.tagName!=="BUTTON")el.value="";
    }
    dialog.onclose=null;
  };
  recalc();dialog.showModal();
}
