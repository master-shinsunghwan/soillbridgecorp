import {guardNumberWheel} from "./amounts.js";
const $=id=>document.getElementById(id);
const local=t=>new Date(new Date(t).getTime()+32400000).toISOString().slice(0,19).replace("T"," ");
export const levelLabel={empty:"판매 불가",low:"보충 필요",ok:"정상"};
export const holdLabel=(r,states)=>r.autoReleased?"자동 해제":r.soon?"만료 임박":states[r.status];
export const signalMatch=(r,key)=>!key||(["soon","recent"].includes(key)?r[key]:r.level===key);

// Only ledger-generated stock movements have fixed posting notes. A warehouse memo can contain the same words.
export function movementPostingTone(row){
  const suffix=row.operation==="post"?" 확정":row.operation==="reverse"?" 취소":"";
  if(!suffix)return "";
  if(row.note==="매출"+suffix)return "sale";
  if(row.note==="매입"+suffix)return "purchase";
  if(row.note==="반입"+suffix||row.note==="반출"+suffix)return "return";
  return "";
}

export const movementFields=[
  {key:"note",label:"비고",read:row=>row.note||""},
  {key:"specification",label:"품목 규격",read:(_row,_stock,profile)=>profile?.specification||""},
  {key:"unit",label:"품목 단위",read:(_row,stock)=>stock.unit},
  {key:"code",label:"품목 코드",read:(_row,stock)=>stock.code}
];
export const movementField=key=>movementFields.find(field=>field.key===key)||movementFields[0];

export const isMovementPrice=key=>["price","priceAsc","priceDesc"].includes(key);

export function movementSortFields(field,measureKey){
  const fields=[
    {key:"time",label:"일시",column:0,read:r=>Date.parse(r.created_at)},
    {key:"direction",label:"입출구분",column:1,read:r=>r.delta>0?0:r.delta<0?1:null,options:["입고 먼저","출고 먼저"]},
    {key:"party",label:"거래처",column:4,read:r=>r.party},
    {key:"qty",label:"처리량",column:5,read:r=>r.quantity}
  ];
  if(field==="note")fields.push({key:"note",label:"비고",column:9,read:r=>r.note});
  if(isMovementPrice(measureKey))fields.push({key:"price",label:"원전표 단가",column:10});
  return fields;
}

export function movementSort(fields,key,measure){
  const field=fields.find(f=>key===f.key+"Asc"||key===f.key+"Desc");
  if(!field)return null;
  const desc=key.endsWith("Desc");
  const sort=desc?"descending":"ascending";
  const hint=field.options?.[Number(desc)]||field.label+" "+(desc?"내림차순":"오름차순");
  if(field.key==="price")return measure?.sort===sort?{...field,sort,compare:measure.compare}:null;
  const blank=x=>x==null||x===""||Number.isNaN(x);
  return {...field,sort,hint,compare(a,b){
    const x=field.read(a),y=field.read(b);
    if(blank(x)||blank(y))return Number(blank(x))-Number(blank(y));
    let diff=typeof x==="number"?x-y:x.localeCompare(y,"ko",{numeric:true});
    if(!diff&&field.key==="party")diff=(a.party_code||"").localeCompare(b.party_code||"","ko",{numeric:true});
    return desc?-diff:diff;
  }};
}

export function movementMeasure(db,key){
  if(key==="actual")return {
    label:"창고 현재고",hint:"조회 시점의 창고별 실물 수량입니다. 거래 직후의 잔량과 다를 수 있습니다.",
    read:(_move,stock)=>stock.actual
  };
  const price=isMovementPrice(key);
  if((!price&&key!=="tax")||!db.finance||!db.permissions.includes("erp_finance_view"))return null;
  const entries=new Map(db.finance.entries.map(entry=>[entry.id,entry]));

  const sort=key==="priceAsc"?"ascending":key==="priceDesc"?"descending":null;
  const read=move=>{
    const entry=entries.get(move.entry_id);
    if(!move.entry_id||!move.action_id||!move.stock_id||!entry||move.operation!=="post"||
      entry.state!=="posted"||entry.reversal_id||entry.decision_id!==move.action_id||
      entry.manual_stock_id!==move.stock_id)return "";
    return (price?entry.price:entry.tax)??"";
  };
  return {
    label:price?"원전표 단가":"원전표 세액",
    hint:price?"직접 연결된 확정 전표의 단가입니다."+
      (sort?" 단가 "+(sort==="ascending"?"오름차순":"내림차순")+" · 공란은 마지막에 표시합니다.":""):
      "수불과 직접 연결된 유효한 확정 전표의 기재 세액입니다. 반입·반출도 양수로 표시합니다.",
    read,sort,
    compare:sort?(a,b)=>{
      const x=read(a),y=read(b);
      if(x===""||y==="")return Number(x==="")-Number(y==="");
      return sort==="descending"?Number(y)-Number(x):Number(x)-Number(y);
    }:null
  };
}

export function movementPreferences(saved){
  const remember=saved?.remember===true;
  const scope=remember&&["all","in","out","losses","transfer"].includes(saved.scope)?saved.scope:"all";
  const count=saved?.rowLimit;
  const rowLimit=Number.isInteger(count)&&count>=10&&count<=2000?count:2000;
  return {remember,scope,rowLimit};
}
// The report can extend beyond the latest 500 movements. Never substitute
// another posting, even if the date, code and amount all happen to match.
export function reportMovement(db,report,index){
  const {headers,rows,movement_ids:ids}=report;
  const id=ids?.[index],row=rows?.[index];
  if(!id||!row||!Array.isArray(ids)||ids.length!==rows.length||ids.indexOf(id)!==ids.lastIndexOf(id))return null;
  const matches=db.moves.filter(m=>m.action_id===id);
  if(matches.length!==1)return null;
  const move=matches[0],stock=db.stock.find(s=>s.id===move.stock_id);
  const field=name=>row[headers.indexOf(name)];
  const instant=Date.parse(move.created_at);
  if(!stock||!Number.isFinite(instant)||!move.delta||
      stock.code!==field("품목코드")||stock.warehouse!==field("창고")||move.delta!==field("실물 증감")||
      (move.party_code||"")!==field("거래처코드"))return null;
  const time=new Date(instant+9*3600000).toISOString().slice(0,19).replace("T"," ");
  if(time!==field("일시 (한국)"))return null;
  const party=move.party_id&&move.party_code&&db.parties.find(p=>p.id===move.party_id&&p.code===move.party_code);
  return {id,stock,party:party||null,time};
}

export function movementScope(query,key,value){
  if(!["code","party"].includes(key)||!value)return null;
  return {...query,scope:"all",warehouse:"",code:"",party:"",note:"",[key]:value};
}

// Keep the original order and row identities, including identical postings in the same second.
export function movementPrintRows(query,rows,from,to){
  if(!from||!to||from<query.from||to>query.to||from>to)return null;
  return rows.filter(row=>{
    const day=row[0].slice(0,10); // Report timestamps are already in Korea time.
    return day>=from&&day<=to;
  });
}

// Read-only planning for a single warehouse. Unknown quantities and prices stay unknown.
// Plan the whole selected day before filtering by name or status. Changing
// the visible rows must not free stock claimed by other orders.
export function candidateStock(rows,db,warehouse){
  const byCode=new Map(),byId=new Map(),existing=new Set(),seen=new Map(),demand=new Map();
  const key=value=>String(value??"").trim().toUpperCase();
  // A known parent SKU in another warehouse still makes a conflicting option unsafe.
  const catalog=new Set(db.stock.map(stock=>key(stock.code)).filter(Boolean));
  for(const stock of db.stock)if(stock.warehouse===warehouse){
    byId.set(stock.id,stock);
    const code=key(stock.code);
    byCode.set(code,byCode.has(code)?null:stock);
  }
  for(const order of db.orders)existing.add(String(order.line_ref??"").trim());
  for(const row of rows){
    const uid=String(row.order_num_id??"").trim();
    seen.set(uid,(seen.get(uid)||0)+1);
  }
  const result=new Map();
  for(const row of rows){
    if(!row.eligible)continue;
    const uid=String(row.order_num_id??"").trim();
    const skip=reason=>result.set(row,{reason});
    if(!uid||seen.get(uid)>1){skip("고유번호 누락·중복");continue;}
    if(existing.has(uid)){skip("기존 주문행 있음 · 재계산 제외");continue;}
    if(!row.matched||!Number.isSafeInteger(row.qty)||row.qty<=0||row.qty>99999999){
      skip("품목 매칭·수량 확인");continue;
    }
    const option=key(row.opt_code),code=key(row.mg_code);
    if(option&&option!==code&&catalog.has(code)&&catalog.has(option)){
      skip("상품·옵션 코드가 서로 다른 품목과 일치");continue;
    }
    const stock=(option||code)&&byCode.get(option||code);
    if(!stock){skip(option?"창고의 옵션코드 확인":"창고의 상품코드 확인");continue;}
    const parts=db.componentRecipes?.[stock.id]?.parts||[];
    const needs=parts.length?parts:[{stock:stock.id,qty:1}];
    if(needs.some(p=>!Number.isSafeInteger(byId.get(p.stock)?.available)||!Number.isSafeInteger(p.qty)||p.qty<1)){
      skip("구성품 창고·소요량 확인");continue;
    }
    const items=needs.map(p=>{
      const item=byId.get(p.stock),need=BigInt(row.qty)*BigInt(p.qty);
      demand.set(item.id,(demand.get(item.id)||0n)+need);
      return {item,need};
    });
    result.set(row,{items,set:!!parts.length});
  }
  for(const plan of result.values()){
    for(const part of plan.items||[]){
      part.total=demand.get(part.item.id);
      const free=BigInt(part.item.available);
      const diff=part.total-(free<0n?0n:free);
      part.short=diff>0n?diff:0n;
    }
  }
  return result;
}

export function componentNeeds(rows,lots){
  const count=BigInt(lots);
  if(count<1n||count>99999999n)throw RangeError("계산 수량을 확인하세요.");
  let total=rows.length?0n:null;
  const parts=rows.map(row=>{
    const qty=BigInt(row.qty);
    if(qty<1n||qty>99999999n)throw RangeError("소요량을 확인하세요.");
    const need=count*qty;
    const available=row.available==null?null:BigInt(row.available);
    const short=available==null?null:need-(available<0n?0n:available);
    const amount=row.price==null?null:BigInt(row.price)*need;
    total=total==null||amount==null?null:total+amount;
    return {...row,need,amount,missing:short==null?null:short>0n?short:0n};
  });
  return {parts,total};
}

// Set balances use the saved order, so future recipe edits cannot alter past orders.
export function setBalance(orders,selected){
  const lots=selected.component_lots;
  const rows=orders.filter(r=>r.component_id===selected.component_id);
  if(!selected.component_id||!rows.length||!Number.isSafeInteger(lots)||lots<1||
    rows.some(r=>r.component_lots!==lots||r.quantity<lots||r.quantity%lots))return null;
  const parts=rows.map(r=>({row:r,per:r.quantity/lots,open:r.remaining,back:r.shipped-r.returned}));
  const limit=key=>Math.min(...parts.map(p=>Math.floor(p[key]/p.per)));
  return {parts,open:limit("open"),back:limit("back")};
}

// Only exact imported lines or explicit stock movement links may suggest vouchers.
export function orderVouchers(db,order){
  return voucherReview(db,[order]);
}

export function journalVoucherReview(db,{from,to}){
  if(!db.permissions.includes("erp_view")||!Array.isArray(db.orders))return null;
  // A return in this period can be linked to a shipment from an earlier period.
  const rows=voucherReview(db,db.orders);
  return rows&&rows.filter(({move})=>(!from||move.moved_on>=from)&&(!to||move.moved_on<=to));
}

// Buttons refer to the original item index. Only reorder the filtered display copy.
export function sortVoucherReview(rows,choice){
  const match=/^(date|line|party|item|quantity|free):(asc|desc)$/.exec(choice);
  if(!match)return rows;
  const [,key,direction]=match;
  const text=new Intl.Collator("ko",{numeric:true}).compare;
  function compare(a,b){
    switch(key){
      case "date":return Date.parse(a.move.created_at)-Date.parse(b.move.created_at);
      case "line":return text(a.order.line_ref,b.order.line_ref);
      case "party":return text(a.order.party,b.order.party)||text(a.partyCode,b.partyCode);
      case "item":return text(a.stock.name,b.stock.name)||text(a.stock.code,b.stock.code);
      case "quantity":return a.move.quantity-b.move.quantity;
      case "free":return a.free-b.free;
    }
  }
  return [...rows].sort((a,b)=>direction==="asc"?compare(a,b):compare(b,a));
}

// Show stored amounts for a single movement, never allocate a kit price to its parts.
export function voucherAmounts({order,move,linked,imported,recover}){
  const sale=move.operation==="ship";
  const rows=[];
  function add(source,entry,match){
    if(!match||!order.id||order.id!==move.reservation_id||!order.party_id||order.party_id!==move.party_id||
        !order.line_ref||order.line_ref!==move.line_ref||!move.action_id||
        !move.sku_id||entry.party_id!==move.party_id||entry.sku_id!==move.sku_id||
        entry.reversal_id||!["posted","draft"].includes(entry.state)||
        ![entry.price,entry.tax,entry.gross,entry.quantity].every(Number.isSafeInteger)){
      rows.push({source});
      return;
    }
    rows.push({source,entry,supply:entry.gross-entry.tax});
  }
  for(const e of linked)add(sale?"매출":"반입",e,
    e.movement_id===move.action_id&&e.kind===(sale?"sale":"sale_return"));
  for(const e of imported)add("발주모아 매출",e,sale&&!order.component_line&&e.kind==="sale"&&
    order.balju_order&&e.balju_order===order.balju_order&&e.balju_line===order.line_ref);
  for(const e of recover)add("원매출",e,!sale&&e.kind==="sale"&&e.state==="posted");
  return rows;
}

// Build the indexes once even when the user selects the entire order book.
export function voucherReview(db,orders){
  if(!db.permissions.includes("erp_finance_view")||!db.finance||!db.fulfilment)return null;
  const selected=new Map(orders.map(o=>[o.id,o]));
  const movements=db.fulfilment.filter(m=>selected.has(m.reservation_id));
  const related=new Map(movements.map(m=>[m.action_id,[]]));
  const credits=new Map(),imports=new Map(),posted=new Map();
  // The feed sells the kit, while fulfilment records individual components.
  // Resolve the parent SKU from the reserved stock, never from the current recipe.
  let parentSkus;
  function billedSku(order,move){
    if(!order.component_line&&!order.component_id)return move.sku_id;
    if(!order.component_line||!order.component_parent)return;
    if(!parentSkus){
      const byCode=new Map((db.finance.products||[]).map(p=>[p.code,p.id]));
      parentSkus=new Map((db.stock||[]).map(s=>[s.id,byCode.get(s.code)]));
    }
    return parentSkus.get(order.component_parent);
  }
  const append=(map,id,value)=>{
    if(!map.has(id))map.set(id,[]);
    map.get(id).push(value);
  };
  for(const entry of db.finance.entries){
    if(entry.reversal_id||!["posted","draft"].includes(entry.state))continue;
    related.get(entry.movement_id)?.push(entry);
    if(entry.kind==="sale"&&entry.balju_line)append(imports,entry.balju_line,entry);
    if(entry.kind==="sale_return")credits.set(entry.target_id,(credits.get(entry.target_id)||0)+entry.quantity);
  }
  for(const m of movements){
    if(m.operation!=="ship")continue;
    for(const e of related.get(m.action_id)){
      if(e.kind==="sale"&&e.state==="posted"&&e.quantity>(credits.get(e.id)||0))
        append(posted,m.reservation_id,{sale:e,shipped:m.created_at});
    }
  }
  return movements.map(move=>{
    const order=selected.get(move.reservation_id);
    const linked=related.get(move.action_id);
    const free=move.quantity-linked.reduce((n,e)=>n+e.quantity,0);
    const sale=move.operation==="ship";
    const recover=!sale&&free>0?(posted.get(order.id)||[]).filter(p=>p.shipped<=move.created_at).map(p=>p.sale):[];
    const candidates=sale&&free>0&&order.balju_order?imports.get(order.component_line||order.line_ref)||[]:[];
    const sku=candidates.length?billedSku(order,move):null;
    // A conflicting UID still blocks a second sale. Do not offer a link to
    // another customer's voucher or expose its number in the search index.
    const sourceConflict=candidates.some(e=>!sku||!order.party_id||move.party_id!==order.party_id||
      move.line_ref!==order.line_ref||e.party_id!==order.party_id||e.sku_id!==sku||e.balju_order!==order.balju_order);
    const imported=sourceConflict?[]:candidates;
    const status=free<0||sourceConflict?"check":!free?linked.some(e=>e.state==="draft")?"draft":"posted":
      sale?imported.length?"imported":linked.length?"check":"sale":recover.length?"return":"check";
    return {order,move,linked,free,recover,imported,status,sourceConflict};
  });
}

function verifiedSetPlan(rows,stocks){
  const first=rows[0],parent=stocks.get(first.component_parent);
  if(!parent||!first.component_line||new Set(rows.map(r=>r.stock_id)).size!==rows.length||
    rows.some(r=>r.component_count!==rows.length||r.component_parent!==parent.id||r.stock_id===parent.id||
      r.component_line!==first.component_line||r.balju_order!==first.balju_order||r.party_id!==first.party_id||
      !stocks.has(r.stock_id)||stocks.get(r.stock_id).warehouse!==parent.warehouse||
      ![r.quantity,r.shipped,r.remaining,r.returned].every(n=>Number.isSafeInteger(n)&&n>=0)||
      r.returned>r.shipped||r.shipped+r.remaining>r.quantity))return null;
  const plan=setBalance(rows,first);
  return plan&&plan.parts.every(p=>p.row.component_per===p.per)?plan:null;
}

// A rejected write can only be reviewed against the same complete reservation.
// Never infer the original parts from today's recipe or the warehouse balance.
export function reviewedSetBalance(previous,selected,fresh){
  if(!fresh||!previous.actor||fresh.actor!==previous.actor||!selected.component_version||
    !["erp_view","erp_manage"].every(p=>fresh.permissions?.includes(p)&&previous.permissions.includes(p))||
    !Array.isArray(fresh.orders)||!Array.isArray(fresh.stock))return null;
  const inGroup=r=>r.component_id===selected.component_id;
  const old=previous.orders.filter(inGroup),rows=fresh.orders.filter(inGroup);
  const current=rows.find(r=>r.id===selected.id);
  if(!current?.component_version||current.component_version===selected.component_version||
    rows.length!==old.length||new Set(rows.map(r=>r.id)).size!==rows.length)return null;
  const original=new Map(old.map(r=>[r.id,r]));
  const keys=["stock_id","party_id","line_ref","balju_order","component_parent","component_line",
    "component_lots","quantity","component_per","component_count"];
  if(rows.some(r=>{
    const prior=original.get(r.id);
    return !prior||prior.component_version!==selected.component_version||
      r.component_version!==current.component_version||keys.some(k=>r[k]!==prior[k]);
  }))return null;
  const items=new Map(fresh.stock.map(s=>[s.id,s]));
  const plan=verifiedSetPlan(rows,items);
  return plan?{plan,selected:current,items}:null;
}

// Validate all siblings before applying a SKU or text filter. A partial
// shipment can leave loose pieces, so only full sets can ship or return.
function saleSetQuantities(orders,partyId,stocks,skus){
  const groups=new Map(),quantities=new Map();
  for(const row of orders){
    if(!row.component_id||row.party_id!==partyId)continue;
    if(!groups.has(row.component_id))groups.set(row.component_id,[]);
    groups.get(row.component_id).push(row);
  }
  for(const rows of groups.values()){
    const plan=verifiedSetPlan(rows,stocks);
    if(!plan||!skus.has(stocks.get(rows[0].component_parent).code)||
      rows.some(r=>!skus.has(stocks.get(r.stock_id).code)))continue;
    for(const {row,per} of plan.parts){
      quantities.set(row,{per,lots:row.component_lots,open:plan.open,back:plan.back});
    }
  }
  return quantities;
}

// The ledger returns the anchor's order and line on every explicitly linked
// entry. Do not show a partial group if one of its entries fails a check.
function parentSale(order,skuId,bills,linkCounts){
  if(!bills.length)return;
  const link=bills[0].balju_link;
  if((link?linkCounts.get(link)!==bills.length:bills.length!==1)||
     new Set(bills.map(e=>e.id)).size!==bills.length||
     bills.some(e=>!e.id||e.movement_id||e.balju_link!==link||link&&e.state!=="posted"||
       e.balju_order!==order.balju_order||e.party_id!==order.party_id||e.sku_id!==skuId||
       !Number.isSafeInteger(e.quantity)||e.quantity<=0||!Number.isSafeInteger(e.gross)||e.gross<=0))return;
  const quantity=bills.reduce((sum,e)=>sum+e.quantity,0);
  if(!Number.isSafeInteger(quantity))return;
  return {bills,quantity,gross:bills.reduce((sum,e)=>sum+BigInt(e.gross),0n)};
}

export function orderCategoryNames(db){
  return new Map((db.orderCategories?.rows||[]).map(row=>[row.code,row.name]));
}

export function saleOrderSearchFields({order,stock,sku,parent,imported,setSale,events,categoryName}){
  const billFields=e=>[e.reference,e.trade_date,e.memo];
  const fields=[order.line_ref,order.component_line,order.balju_order,stock.warehouse,
    sku.code,sku.name,sku.unit,parent?.code,parent?.name,order.ship_by,order.order_memo,...imported.flatMap(billFields)];
  if(categoryName)fields.push(categoryName);
  if(setSale)fields.push(...setSale.bills.flatMap(billFields));
  for(const {move,bills} of events)fields.push(move.moved_on,...bills.flatMap(billFields));
  return fields;
}

// The manual sale dialog is scoped by party ID. Order numbers and names
// are search keys only. Only an unallocated, ordinary local shipment can
// replace an empty input. Imported orders and kit components stay read-only.
export function saleOrderRows(db,partyId,skuId=""){
  if(!partyId||!db.permissions.includes("erp_view")||!db.permissions.includes("erp_finance_view")||
      !db.finance||!Array.isArray(db.orders)||!Array.isArray(db.fulfilment))return [];
  const party=db.parties.find(p=>p.id===partyId);
  if(!party||party.trade_side==="purchase")return [];
  const skus=new Map(db.finance.products.map(p=>[p.code,p]));
  const stocks=new Map(db.stock.map(s=>[s.id,s]));
  const quantities=saleSetQuantities(db.orders,partyId,stocks,skus);

  // One feed line may have zero, one or several shipments. Its total
  // belongs to the order line and must not be repeated per shipment.
  const items=new Map(),imports=new Map(),setSales=new Map(),linkCounts=new Map();
  for(const e of db.finance.entries){
    if(e.balju_link)linkCounts.set(e.balju_link,(linkCounts.get(e.balju_link)||0)+1);
    if(e.kind!=="sale"||!e.balju_line||!e.balju_order||
       e.reversal_id||!["posted","draft"].includes(e.state))continue;
    if(!imports.has(e.balju_line))imports.set(e.balju_line,[]);
    imports.get(e.balju_line).push(e);
  }
  for(const order of db.orders){
    if(order.party_id!==partyId)continue;
    const stock=stocks.get(order.stock_id),sku=skus.get(stock?.code);
    if(!sku||!stock)continue;
    const isSet=!!(order.component_id||order.component_line||order.component_parent);
    const composition=isSet?quantities.get(order)||null:undefined;
    const parent=composition?stocks.get(order.component_parent):undefined;
    if(skuId&&sku.id!==skuId&&skus.get(parent?.code)?.id!==skuId)continue;
    const candidates=imports.get(isSet?order.component_line:order.line_ref)||[];
    const imported=isSet?[]:candidates.filter(e=>!e.movement_id&&e.party_id===partyId&&
      e.balju_order===order.balju_order&&e.sku_id===sku.id);
    // Keep the parent invoice separate from component charges. Use the same
    // object across siblings so filtering and sorting cannot multiply the bill.
    if(parent&&order.balju_order&&!setSales.has(order.component_id)){
      setSales.set(order.component_id,parentSale(order,skus.get(parent.code).id,candidates,linkCounts));
    }
    const setSale=parent&&setSales.get(order.component_id);
    items.set(order.id,{order,stock,sku,parent,composition,setSale,imported,events:[]});
  }
  const orders=[...items.values()].map(r=>r.order);
  const events=orders.length?voucherReview(db,orders):[];
  for(const event of events){
    const {order,move,linked,status,free}=event;
    const item=items.get(order.id);
    if(move.party_id!==partyId||move.sku_id!==item.sku.id||move.line_ref!==order.line_ref||
        !["ship","return"].includes(move.operation))continue;
    const bills=linked.filter(e=>e.party_id===partyId&&e.sku_id===item.sku.id&&
      e.kind===(move.operation==="ship"?"sale":"sale_return"));
    const loadable=status==="sale"&&move.operation==="ship"&&!!move.action_id&&free===move.quantity&&
      move.quantity>0&&item.composition===undefined&&!order.balju_order&&!order.returned&&
      db.permissions.includes("erp_finance_write");
    // A recovery link describes allocation only. It never authorizes another return.
    const recoveryFree=move.operation==="return"&&linked.length===bills.length&&
      Number.isSafeInteger(move.quantity)&&move.quantity>0&&
      bills.every(e=>Number.isSafeInteger(e.quantity)&&e.quantity>0)&&
      Number.isSafeInteger(free)&&free>=0&&free<=move.quantity?free:null;
    const recoveryDraft=recoveryFree==null?null:bills.reduce((n,e)=>n+(e.state==="draft"?e.quantity:0),0);
    const recoveryPosted=recoveryFree==null?null:move.quantity-recoveryFree-recoveryDraft;
    const recoveryIssue=move.operation!=="return"||recoveryFree!=null?"":
      linked.length!==bills.length?"반입 전표의 거래처·품목·거래 구분을 확인하세요.":
      "회수 수량과 반입 전표의 배정 수량을 확인하세요.";
    item.events.push({move,status,bills,loadable,recoveryFree,recoveryDraft,recoveryPosted,recoveryIssue});
  }
  const result=[...items.values()];
  const names=orderCategoryNames(db);
  for(const row of result){
    row.categoryName=names.get(row.order.order_category);
    row.search=saleOrderSearchFields(row);
  }
  return result;
}

export function setEntries(db,plan){
  if(!db.permissions.includes("erp_finance_view")||!db.finance||!db.fulfilment)return [];
  const orders=new Map(plan.parts.map(({row})=>[row.id,row]));
  const moves=new Map(db.fulfilment.filter(m=>orders.has(m.reservation_id)).map(m=>[m.action_id,m]));
  const result=[];
  for(const entry of db.finance.entries){
    const move=moves.get(entry.movement_id);
    if(!move||entry.reversal_id||!["posted","draft"].includes(entry.state))continue;
    if(entry.kind!==(move.operation==="ship"?"sale":"sale_return"))continue;
    result.push({entry,row:orders.get(move.reservation_id)});
  }
  return result;
}

export function componentFulfilment(db,selected,api,refresh,openEntry,parentVouchers){
  if(!db.permissions.includes("erp_view")||document.querySelector("dialog[open]"))return;
  let plan=setBalance(db.orders,selected);
  if(!plan)return;
  let items=new Map(db.stock.map(s=>[s.id,s]));
  const write=db.permissions.includes("erp_manage");
  const modal=document.createElement("dialog");
  modal.id="setFulfilment";
  modal.setAttribute("aria-labelledby","setHeading");
  modal.innerHTML='<h2 id="setHeading">세트 주문 · 출고 및 반품</h2>'+
    '<p data-parent></p><small data-summary></small><form>'+
    '<div class="setFields"><label>구분<select name="kind"><option value="ship">출고</option>'+
    '<option value="cancel">예약 취소</option><option value="return">반품 입고</option></select></label>'+
    '<label>처리 수량 (세트)<input name="lots" aria-describedby="setLimit" required type="number" min="1" step="1" value="1"></label></div>'+
    '<p role="alert"></p><p id="setLimit" role="status"></p>'+
    '<section></section><div data-linked></div><small data-help></small>'+
    '<label data-reason><span>메모</span><input name="reason" maxlength="180"></label>'+
    '<label class="setConfirm"><input type="checkbox" required name="review">구성품별 처리 수량을 확인했습니다.</label>'+
    '<div class="buttons"><button type="button" data-close>닫기</button>'+
    '<button type="submit" class="primary">확정</button></div></form>';
  const find=q=>modal.querySelector(q),form=find("form"),f=form.elements;
  const submit=find('[type="submit"]'),close=find("[data-close]"),error=find('[role="alert"]');
  const names={ship:"출고",cancel:"예약 취소",return:"반품 입고"};
  const help={ship:"실제 출고한 세트만 확정하세요. 매출 전표는 별도로 등록합니다.",
    cancel:"승인된 원홀딩이 유효하면 취소 수량을 해당 홀딩으로 돌려놓습니다.",
    return:"회수한 구성품은 검수 대기 재고로 입고됩니다. 매출 감액은 별도 처리합니다."};
  let busy=false;
  function showSet(){
    const parent=items.get(selected.component_parent),box=find("[data-linked]");
    box.replaceChildren();
    find("[data-parent]").textContent=[parent?.warehouse,parent?.code,parent?.name,selected.party,
      selected.component_line,selected.balju_order].filter(Boolean).join(" · ");
    find("[data-summary]").textContent="최초 "+selected.component_lots+"세트　출고·취소 가능 "+plan.open+"세트　반품 가능 "+plan.back+"세트";
    const open=id=>{if(!busy){modal.close();openEntry(id);}};
    const panel=parentVouchers(db,selected,open);
    if(panel)box.append(panel);
    const links=setEntries(db,plan);
    if(links.length){
      box.append("수불 연결 전표");
      for(const {entry,row} of links){
        const link=document.createElement("button");
        link.type="button";
        link.textContent=items.get(row.stock_id).code+" · "+(entry.kind==="sale"?"매출":"반품 감액")+
          (entry.state==="draft"?" 초안 ":" 확정 ")+entry.reference;
        link.onclick=()=>open(entry.id);
        box.append(link);
      }
    }
  }
  showSet();
  if(!plan.open&&plan.back)f.kind.value="return";
  if(!write)for(const node of [submit,find("[data-reason]"),find(".setConfirm"),find(".setFields")])node.hidden=true;
  function draw(){
    const action=f.kind.value,returns=action==="return",limit=returns?plan.back:plan.open;
    const lots=f.lots.valueAsNumber,valid=Number.isSafeInteger(lots)&&lots>0&&lots<=limit;
    f.lots.max=String(limit);
    f.lots.setAttribute("aria-invalid",String(!valid));
    f.reason.required=returns;
    find("[data-reason] span").textContent=returns?"반품 사유 (필수)":"메모";
    const section=find("section");
    section.replaceChildren();
    for(const {row,per,open,back} of plan.parts){
      const item=items.get(row.stock_id);
      const line=document.createElement("div");
      const title=document.createElement("b"),count=document.createElement("strong"),detail=document.createElement("small");
      title.textContent=item.code+" · "+item.name+"　세트당 "+per+item.unit;
      count.textContent=write&&valid?names[action]+" "+(per*lots)+item.unit:"";
      detail.textContent="예약 "+open+"　출고 "+row.shipped+"　취소 "+(row.quantity-row.shipped-open)+
        "　반품 "+row.returned+"　반품 가능 "+back+(row.hold_id?"　· 홀딩 전환":"");
      const available=returns?back:open;
      if(write&&available%per)detail.textContent+=" · "+(returns?"반품":"예약")+" 환산 "+
        Math.floor(available/per)+"세트 + "+available%per+item.unit;
      line.append(title,count,detail);
      section.append(line);
    }
    find('[role="status"]').textContent=!write?"조회 전용":valid?names[action]+" "+lots+"세트":
      limit===1?names[action]+" 가능한 수량은 1세트입니다.":
      limit?"1~"+limit+"세트까지 입력하세요.":"처리 가능한 완전한 세트가 없습니다. 구성품별 수량을 확인하세요.";
    find("[data-help]").textContent=write?help[action]:"최초 예약 수량을 기준으로 계산합니다.";
    f.review.disabled=busy||!write||!valid;
    submit.textContent=names[action]+" 확정";
    submit.disabled=busy||!write||!valid||!f.review.checked||(returns&&!f.reason.value.trim());
  }
  form.oninput=e=>{
    if(e.target!==f.review)f.review.checked=false;
    error.textContent="";
    draw();
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if(!write||busy||submit.disabled)return;
    const payload={op:"fulfil_components",request:adjustmentKey(),actor:db.actor,
      group:selected.component_id,version:selected.component_version,confirmed:true,
      action:f.kind.value,qty:f.lots.valueAsNumber,note:f.reason.value.trim()};
    busy=true;
    for(const el of f)el.disabled=true;
    try{
      await api(payload);
      modal.close();
      await refresh("세트 "+names[payload.action]+" "+payload.qty+"세트 처리 완료");
    }catch(err){
      f.review.checked=false;
      f.lots.removeAttribute("max");
      find("section").replaceChildren();
      find("[data-linked]").replaceChildren();
      find('[role="status"]').textContent="";
      const summary=find("[data-summary]");
      summary.textContent="최신 구성품 내역 확인 중…";
      close.disabled=false;
      busy=false;
      const fresh=await refresh();
      if(!modal.open)return;
      const result=err.componentRejected&&reviewedSetBalance(db,selected,fresh);
      if(!result){
        summary.textContent="처리 가능 수량 확인 필요";
        error.textContent=(err.componentRejected?err.message:"처리 결과를 확인할 수 없습니다.")+
          " 창을 닫고 최신 주문 내역을 다시 확인하세요.";
        return;
      }
      db=fresh;
      ({selected,plan,items}=result);
      for(const el of f)el.disabled=false;
      showSet();
      draw();
      error.textContent="예약 내역이 바뀌어 처리하지 않았습니다. 최신 구성품 수량을 다시 확인하세요.";
      f.lots.focus();
    }
  };
  close.onclick=()=>modal.close();
  modal.oncancel=e=>{if(busy)e.preventDefault();};
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  draw();
  modal.showModal();
}

export function registeredOrderDay(stamp){
  if(typeof stamp!=="string"||!/(?:Z|[+-]\d\d:\d\d)$/.test(stamp)||!Number.isFinite(Date.parse(stamp)))return "";
  return local(stamp).slice(0,10);
}

// Due dates remain optional. Only edits of an existing reservation offer its
// registration date; copies are new orders and never inherit the source date.
export function bindShippingDay(input,order=null,categories=[]){
  const initial=input.value,registered=registeredOrderDay(order?.created_at);
  const tools=document.createElement("div");
  tools.dataset.dueActions="";
  function add(key,text,read){
    const button=document.createElement("button");
    button.type="button";
    button.dataset.due=key;
    button.textContent=text;
    button.onclick=()=>{
      if(!input.isConnected||input.matches(":disabled")||input.readOnly||input.closest("[inert]"))return;
      input.value=read();
      input.dispatchEvent(new Event("input",{bubbles:true}));
      input.dispatchEvent(new Event("change",{bubbles:true}));
      input.focus();
    };
    tools.append(button);
  }
  add("today","오늘",()=>local(Date.now()).slice(0,10));
  if(registered)add("registered","수주일 "+registered,()=>registered);
  add("clear","미지정",()=>"");
  if(order)add("reset","기존 일정",()=>initial);
  input.closest("label").after(tools);
  if(!order){
    const label=document.createElement("label"),memo=document.createElement("textarea");
    label.className="orderMemo";
    label.textContent="수주 비고 (내부용)";
    Object.assign(memo,{name:"orderMemo",rows:2,maxLength:180,placeholder:"줄바꿈 가능 · 수주서에는 표시하지 않습니다."});
    label.append(memo);
    tools.after(label);
    if(categories.length){
      const wrapper=document.createElement("label"),select=document.createElement("select");
      wrapper.textContent="주문분류 (선택)";
      select.name="initialCategory";
      select.add(new Option("미지정",""));
      for(const row of categories){
        const option=new Option(row.name,String(row.code));
        option.dataset.revision=row.revision;
        select.add(option);
      }
      wrapper.append(select);
      label.before(wrapper);
    }
  }
}

export function readInitialCategory(root,data){
  const selected=root.querySelector('[name="initialCategory"]')?.selectedOptions[0];
  delete data.initialCategory;
  if(!selected?.value)return;
  data.initialCategory=Number(selected.value);
  data.initialRevision=Number(selected.dataset.revision);
}

export function shippingState(row,today){
  if(!row.remaining)return "closed";
  if(!row.ship_by)return "unset";
  return row.ship_by<today?"late":row.ship_by===today?"today":"upcoming";
}

const stockCountKeys=new Set(["요청수량","확정잔량","주문수량","출고수량","미출고","취소수량","회수수량","반품잔량"]);
function stockRowMatcher(query,pattern){
  const tests=[],terms=[];
  for(const part of query.match(/(?:[^\s"]|"[^"]*"|")+/g)||[]){
    const token=pattern.exec(part);
    if(!token){terms.push(part.replace(/^"(.*)"$/,"$1").toLowerCase());continue;}
    const value=token[2].replace(/^"(.*)"$/,"$1");
    if(!value)return ()=>false;
    if(stockCountKeys.has(token[1])){
      const n=Number(value.replaceAll(",",""));
      if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value)||!Number.isSafeInteger(n))return ()=>false;
      tests.push([token[1],String(n)]);
      continue;
    }
    const dateKey=["만료일","예약등록일","출고요망일","최근출고일","전량출고일"].includes(token[1]);
    tests.push([token[1],dateKey?value.replace(/^(\d{4})(\d{2})(\d{2})$/,"$1-$2-$3"):value]);
  }
  return (values,fields)=>{
    if(!tests.every(([key,value])=>values[key]===value))return false;
    const text=fields.map(x=>String(x??"").toLowerCase());
    return terms.every(term=>text.some(value=>value.includes(term)));
  };
}

export function holdRowSearch(query){
  const match=stockRowMatcher(query,/^(거래처코드|품목코드|창고|요청수량|확정잔량|만료일)[:：](.*)$/);
  return (row,stock,code,fields)=>{
    const values={만료일:registeredOrderDay(row.expires_at),거래처코드:code,품목코드:stock?.code,창고:stock?.warehouse};
    if(Number.isSafeInteger(row.quantity)&&row.quantity>0)values.요청수량=String(row.quantity);
    const balance=row.status==="approved"?row.remaining:0;
    if(values.요청수량&&Number.isSafeInteger(balance)&&balance>=0&&balance<=row.quantity)
      values.확정잔량=String(balance);
    return match(values,[...fields,code,stock?.warehouse,row.reason]);
  };
}

export function transferRowSearch(query){
  const match=stockRowMatcher(query,/^(기존창고|이동창고|품목코드)[:：](.*)$/);
  return (row,stock,destination,fields)=>{
    const from=row.unlinked_transfer_in?"출고 미연결":stock?.warehouse;
    const to=row.unlinked_transfer_in?stock?.warehouse:destination?.warehouse;
    return match({기존창고:from,이동창고:to,품목코드:stock?.code},[...fields,from,to]);
  };
}

// A kit's original order line and the individual reservation rows are distinct.
export function orderRowSearch(query,parties=[],names=new Map()){
  const partyCodes=new Map(parties.map(p=>[p.id,p.code]));
  const match=stockRowMatcher(query,/^(거래처코드|품목코드|세트코드|주문번호|주문행|예약행|주문분류|예약등록일|출고요망일|최근출고일|전량출고일|창고|주문수량|출고수량|미출고|취소수량|회수수량|반품잔량)[:：](.*)$/);
  return (row,stock,parent,fields)=>{
    const values={예약등록일:registeredOrderDay(row.created_at),출고요망일:row.ship_by,
      최근출고일:row.last_shipped,전량출고일:orderMatches(row,"shipped")?row.last_shipped:null,
      주문분류:names.get(row.order_category),거래처코드:partyCodes.get(row.party_id),품목코드:stock?.code,세트코드:parent?.code,
      주문번호:row.balju_order,주문행:row.component_line||row.line_ref,예약행:row.line_ref,창고:stock?.warehouse};
    const {quantity,shipped,remaining,returned}=row;
    if(validReservationCounts(row)){
      Object.assign(values,{주문수량:String(quantity),출고수량:String(shipped),미출고:String(remaining),
        취소수량:String(quantity-shipped-remaining),회수수량:String(returned),반품잔량:String(shipped-returned)});
    }
    return match(values,[...fields,row.last_shipped,row.last_shipped?.replaceAll("-",""),values.주문분류,row.order_memo,stock?.warehouse,values.거래처코드]);
  };
}

export function orderMatches(row,filter,today){
  switch(filter){
    case "received":return row.remaining>0&&!row.shipped;
    case "partial":return row.remaining>0&&row.shipped>0;
    case "shipped":return row.quantity===row.shipped;
    case "cancelled":return row.quantity>row.remaining+row.shipped;
    case "returned":return row.returned>0;
    case "open":return row.remaining>0;
    case "":return true;
    default:return shippingState(row,today)===filter;
  }
}

export function reviewedOrderReturn(rows,{order,stock},source){
  if(!order||!stock||!Array.isArray(rows))return null;
  const matches=rows.filter(r=>r?.id===order);
  const row=matches[0];
  if(matches.length!==1||row.stock_id!==stock)return null;
  if(source&&["id","stock_id","party_id","line_ref","balju_order","component_id","component_line","component_parent"]
    .some(key=>row[key]!==source[key]))return null;
  return Number.isSafeInteger(row.shipped)&&
    Number.isSafeInteger(row.returned)&&row.returned>=0&&row.shipped>=row.returned?row:null;
}
export function validReservationCounts({quantity,shipped,remaining,returned}){
  return [quantity,shipped,remaining,returned].every(n=>Number.isSafeInteger(n)&&n>=0)
    &&quantity>0&&shipped+remaining<=quantity&&returned<=shipped;
}
export function orderReturnLimit(row){
  return Math.max(0,row.shipped-row.returned);
}
export function orderStatus(row){
  const state=row.remaining?(row.shipped?"부분 출고":"접수"):(row.shipped?"출고 종료":"취소");
  const cancelled=orderMatches(row,"cancelled")&&state!=="취소";
  return state+(cancelled?" · 취소 포함":"")+(row.returned?" · 반품 포함":"");
}

const orderTones=new Map([
  ["접수","received"],["부분 출고","partial"],["출고 종료","closed"],
  ["취소","cancelled"],["취소 포함","cancelled"],["반품 포함","returned"]
]);
export function orderStateMarkup(status,escapeHTML){
  return status.split(" · ").map(label=>{
    const tone=orderTones.get(label);
    return tone?`<span data-order-tone="${tone}">${escapeHTML(label)}</span>`:escapeHTML(label);
  }).join(" · ");
}

export function sortOrderRows(rows,order,filter){
  const compare=(a,b)=>a.localeCompare(b,"ko",{numeric:true});
  const byLine=(a,b)=>compare(a.line_ref,b.line_ref);
  const byDue=(a,b)=>compare(a.ship_by||"9999-99-99",b.ship_by||"9999-99-99")||byLine(a,b);
  if(order==="party")rows.sort((a,b)=>compare(a.party,b.party)||compare(a.party_id,b.party_id)||byLine(a,b));
  else if(order==="lastShip")rows.sort((a,b)=>compare(b.last_shipped||"",a.last_shipped||"")||byLine(a,b));
  else if(order==="line")rows.sort(byLine);
  else if(order==="oldest")rows.reverse();
  else if(order==="due"||(!order&&["open","late","today","upcoming","unset"].includes(filter)))rows.sort(byDue);
}

// A copy is a fresh reservation. Never carry a source order, hold, movement or voucher ID.
export function copyOrderPlan(db,row){
  const kit=!!row.component_id;
  const items=new Map(db.stock.map(s=>[s.id,s]));
  const product=items.get(kit?row.component_parent:row.stock_id);
  if(!product)return {error:"원주문의 품목과 창고를 확인하세요."};
  const recipe=db.componentRecipes?.[product.id];
  const version=recipe?.version;
  const current=recipe?.parts||[];
  if(kit&&!current.length)return {error:"세트 구성이 해제되었습니다. 품목대장에서 구성을 확인한 뒤 복사하세요."};
  if(!kit&&current.length)return {error:"현재 세트로 등록된 품목입니다. 품목대장에서 구성품을 확인하고 새로 예약하세요."};
  const prior=kit?setBalance(db.orders,row):null;
  if(kit&&!prior)return {error:"원주문의 세트 수량을 확인하세요."};
  const old=kit?prior.parts.map(p=>({stock:p.row.stock_id,qty:p.per})):[{stock:product.id,qty:1}];
  const next=kit?current:old;
  const ids=new Set([...next,...old].map(p=>p.stock));
  const parts=Array.from(ids,id=>({item:items.get(id),before:old.find(p=>p.stock===id)?.qty||0,
    now:next.find(p=>p.stock===id)?.qty||0}));
  if(parts.some(p=>!p.item||p.item.warehouse!==product.warehouse))return {error:"구성품과 창고를 확인하세요."};
  return {kit,product,version,parts,changed:parts.some(p=>p.before!==p.now),
    lots:kit?row.component_lots:row.quantity,line:row.component_line||row.line_ref};
}

export function copyOrder(db,row,api,refresh,select){
  if(!db.permissions.includes("erp_manage")||document.querySelector("dialog[open]"))return;
  const plan=copyOrderPlan(db,row);
  const modal=document.createElement("dialog");
  modal.id="copyOrder";
  modal.setAttribute("aria-label","수주 자료복사");
  modal.innerHTML=`<h2>수주 자료복사</h2><form>
    <div data-inputs>
      <p data-source></p><p>최초 주문 수량을 불러왔습니다. 주문분류와 수주 비고, 기존 홀딩과 출고요망일, 발주모아 연결, 출고·반품·전표 이력은 복사하지 않습니다.</p>
      <label>거래처<select name="party" required><option value="">거래처 선택</option></select></label>
      <label>새 주문행 번호<span><input name="line" required autocomplete="off" placeholder="새 번호 입력">
        <button type="button" data-number>번호 생성</button></span></label>
      <label><b data-qty></b><input type="number" name="qty" min="1" max="99999999" required></label>
      <label>출고요망일 (선택)<input name="shipBy" type="date"></label>
      <div data-parts></div>
      <label data-changed hidden><input type="checkbox" name="ack">원주문과 달라진 현재 구성으로 예약합니다.</label>
    </div>
    <p role="alert"></p>
    <div class="buttons"><button type="button" data-close>닫기</button>
      <button type="submit" class="primary">새 주문 예약</button></div>
    </form>`;
  const find=q=>modal.querySelector(q),form=find("form"),f=form.elements;
  const error=find("[role=alert]"),save=find("[type=submit]");
  find("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  if(plan.error){
    find("[data-inputs]").hidden=save.hidden=true;
    error.textContent=plan.error;
    modal.showModal();
    return;
  }
  bindShippingDay(f.shipBy,null,db.orderCategories?.rows);
  const {kit,product,version,parts,changed,lots}=plan;
  const existing=new Set(db.orders.map(o=>o.line_ref));
  const count=parts.filter(p=>p.now).length;
  const request=adjustmentKey();
  find("[data-source]").textContent=`원주문 ${plan.line} · ${product.warehouse} / ${product.code} · ${product.name}`;
  find("[data-qty]").textContent=kit?"세트 수량":"주문 수량 ("+product.unit+")";
  f.line.maxLength=kit?56:64;
  f.qty.value=lots;
  for(const p of db.parties){
    if(kit?p.trade_side!=="sale":p.trade_side==="purchase")continue;
    f.party.add(new Option(p.code+" · "+p.name,p.id,false,p.id===row.party_id));
  }
  find("[data-changed]").hidden=!changed;
  f.ack.required=changed;
  const lines=parts.map(({item,before,now})=>{
    const div=document.createElement("div"),name=document.createElement("strong"),out=document.createElement("output");
    name.textContent=item.code+" · "+item.name+(kit?`　세트당 ${before===now?now:before+" → "+now}${item.unit}`:"");
    if(before!==now)div.className="changed";
    div.append(name,out);
    find("[data-parts]").append(div);
    return out;
  });
  function update(){
    const line=f.line.value.trim();
    const valid=f.qty.validity.valid&&Number.isSafeInteger(f.qty.valueAsNumber);
    const duplicate=Array.from({length:count},(_,i)=>i?line+"#"+(i+1):line).some(id=>existing.has(id));
    let shortage=false;
    parts.forEach(({item,now},i)=>{
      const n=BigInt(now)*BigInt(valid?f.qty.valueAsNumber:0),available=BigInt(item.available);
      const missing=now>0&&(n>available||n>99999999n);
      shortage||=missing;
      lines[i].classList.toggle("short",missing);
      lines[i].textContent=!now?"현재 구성에서 제외":!valid?"수량 확인 필요":
        `필요 ${n.toLocaleString("ko-KR")} · 판매가능 ${available.toLocaleString("ko-KR")}${item.unit}`+
        (n>99999999n?" · 수량 초과":missing?" · 부족 "+(n-available).toLocaleString("ko-KR"):"");
    });
    error.textContent=line&&duplicate?"이미 사용 중인 주문행 번호입니다. 다른 번호를 입력하세요.":
      !valid?"수량을 확인하세요.":shortage?"판매가능 재고와 필요 수량을 확인하세요.":"";
    save.disabled=!!error.textContent||!line||!f.party.value||(changed&&!f.ack.checked);
  }
  find("[data-number]").onclick=()=>{
    f.line.value="SB-"+adjustmentKey().replaceAll("-","").slice(0,12).toUpperCase();
    update();
  };
  let busy=false;
  modal.oncancel=e=>{if(busy)e.preventDefault();};
  form.oninput=update;
  form.onsubmit=async e=>{
    e.preventDefault();
    if(busy)return;
    update();
    if(save.disabled)return;
    const data={op:kit?"reserve_components":"reserve",actor:db.actor,request,stock:product.id,
      party:f.party.value,qty:f.qty.valueAsNumber,line:f.line.value.trim(),shipBy:f.shipBy.value};
    readInitialCategory(form,data);
    if(f.orderMemo.value.trim())data.orderMemo=f.orderMemo.value;
    if(kit)Object.assign(data,{version,confirmed:true});
    if(!confirm(`${f.party.selectedOptions[0].text} · ${product.name} ${data.qty}${kit?"세트":product.unit}\n${data.line} 신규 예약으로 판매가능 재고를 줄일까요?`))return;
    busy=modal.inert=true;
    try{
      await api(data);
      modal.close();
      if(await refresh("자료복사 완료 · 새 주문 예약 "+data.line))select(data.line);
    }catch(err){error.textContent=err.message;}
    finally{busy=modal.inert=false;}
  };
  update();
  modal.showModal();
  f.line.focus();
}

export function componentPreview(db,product,api,refresh){
  if(!db.permissions.includes("erp_view")||document.querySelector("dialog[open]"))return;
  const write=db.permissions.includes("erp_manage");
  const saved=db.componentRecipes?.[product.id]||{version:"",parts:[]};
  const modal=document.createElement("dialog");
  modal.id="componentPreview";
  modal.setAttribute("aria-label","구성품 소요량 미리보기");
  modal.innerHTML=`<h2>구성품 소요량 미리보기</h2>
    <p data-product></p><small>현재 창고의 판매가능 재고 기준입니다. 세트 구성 저장은 수량을 변경하지 않습니다.</small>
    <form>
      <label>세트 수량<input name="lots" type="number" required min="1" max="99999999" value="1"></label>
      <label>품목 검색<input name="query" type="search" placeholder="품목코드 · 품목명"></label>
      <label>구성품<select name="part" required></select></label>
      <label>1개당 소요량<input name="qty" type="number" min="1" max="99999999" required value="1"></label>
      <button class="primary" type="submit">추가</button>
    </form>
    <div class="planHead"><strong role="status"></strong><select aria-label="구성품 정렬">
      <option value="manual">임의순</option><option value="code">코드순</option><option value="name">품명순</option>
    </select></div>
    <section></section>
    ${write?`<div class="componentOrder" hidden>
      <label>매출처<select data-party><option value="">매출처 선택</option></select></label>
      <label>주문행 번호<input data-line maxlength="56" placeholder="주문별 고유 번호"></label>
      <label>출고요망일 (선택)<input data-ship-by type="date"></label>
      <small>예약 시 구성품의 판매가능 수량만 줄어듭니다. 주문·출고에서 구성품별로 출고를 확정하면 실재고가 줄어듭니다.</small>
    </div><p role="alert" class="planWarning"></p>`:""}
    <div class="buttons">${write?'<button data-save>세트 구성 저장</button><button class="primary" data-reserve hidden>구성품 예약</button>':""}
    <button type="button" data-close>닫기</button></div>`;
  const form=modal.querySelector("form"),f=form.elements,order=modal.querySelector(".planHead select");
  const list=modal.querySelector("section"),status=modal.querySelector("[role=status]");
  const showPrices=!!db.finance;
  const profiles=new Map((db.itemProfiles||[]).map(p=>[p.code,p]));
  const choices=new Map(),selected=new Map();
  const save=modal.querySelector("[data-save]"),reserve=modal.querySelector("[data-reserve]");
  const party=modal.querySelector("[data-party]"),line=modal.querySelector("[data-line]");
  const error=modal.querySelector("[role=alert]");
  if(write)bindShippingDay(modal.querySelector("[data-ship-by]"),null,db.orderCategories?.rows);
  if(write)for(const p of db.parties)if(p.trade_side==="sale")party.add(new Option(p.code+" · "+p.name,p.id));
  for(const item of db.stock){
    if(item.code===product.code||profiles.get(item.code)?.item_type==="세트")continue;
    const local=item.warehouse===product.warehouse;
    if(local||!choices.has(item.code))choices.set(item.code,{
      code:item.code,name:item.name,unit:item.unit,stock:local?item.id:null,available:local?item.available:null,
      price:showPrices?profiles.get(item.code)?.purchase_price:null
    });
  }
  modal.querySelector("[data-product]").textContent=product.code+" · "+product.name+" / "+product.warehouse+" · "+local(db.asOf)+" 기준";
  const fmt=n=>n==null?"미등록":n.toLocaleString("ko-KR");
  const valid=input=>input.validity.valid&&Number.isSafeInteger(input.valueAsNumber);
  function options(){
    const query=f.query.value.trim().toLowerCase();
    f.part.replaceChildren();
    for(const [code,item] of choices){
      if(selected.has(code)||!(code+" "+item.name).toLowerCase().includes(query))continue;
      f.part.add(new Option(code+" · "+item.name+" ("+item.unit+")",code));
    }
    form.querySelector("button").disabled=!f.part.length;
    if(!f.part.length)f.part.add(new Option("추가할 품목 없음",""));
  }
  const recipe=()=>Array.from(selected,([code,row])=>({stock:choices.get(code).stock,qty:row.querySelector("input").valueAsNumber}));
  function recalc(){
    const nodes=Array.from(list.children);
    if(write){
      error.textContent="";
      reserve.disabled=save.disabled=true;
      const changed=nodes.length!==saved.parts.length||recipe().some((part,i)=>
        part.stock!==saved.parts[i].stock||part.qty!==saved.parts[i].qty);
      modal.querySelector(".componentOrder").hidden=reserve.hidden=changed||!saved.parts.length;
      save.hidden=!changed;
      save.textContent=nodes.length?"세트 구성 저장":"세트 구성 해제";
    }
    if(!valid(f.lots)||nodes.some(n=>!valid(n.querySelector("input")))){
      status.textContent="수량은 1~99,999,999 사이의 정수로 입력하세요.";
      for(const node of nodes)node.querySelector("output").textContent="계산 대기";
      return;
    }
    const {parts,total}=componentNeeds(nodes.map(n=>({...choices.get(n.dataset.code),
      qty:n.querySelector("input").value})),f.lots.value);
    if(write){
      save.disabled=parts.some(r=>!r.stock);
      reserve.disabled=!parts.length||parts.some(r=>r.missing!==0n||r.need>99999999n);
    }
    status.textContent=parts.length?parts.length+"품목"+(showPrices?
      (total==null?" · 매입단가 미등록 포함":" · 매입 기준 합계 "+fmt(total)+"원"):""):"구성품을 추가하세요.";
    parts.forEach((row,i)=>{
      const out=nodes[i].querySelector("output");
      out.textContent="필요 "+fmt(row.need)+row.unit+" · "+(row.missing==null?"창고 미등록":
        "판매가능 "+fmt(row.available)+row.unit+" · 부족 "+fmt(row.missing)+row.unit)+
        (showPrices?(row.amount==null?" · 매입단가 미등록":" · "+fmt(row.price)+"원 × "+fmt(row.need)+" = "+fmt(row.amount)+"원"):"");
      out.classList.toggle("planWarning",row.missing==null||row.missing>0n);
    });
  }
  function draw(){
    const rows=[...selected.values()];
    if(order.value!=="manual")rows.sort((a,b)=>choices.get(a.dataset.code)[order.value].localeCompare(
      choices.get(b.dataset.code)[order.value],"ko",{numeric:true}));
    list.replaceChildren(...rows);
    recalc();
  }
  function append(item,value){
    if(!item||selected.has(item.code))return;
    const row=document.createElement("div");
    row.dataset.code=item.code;
    row.innerHTML='<b></b><label>소요량<input type="number" min="1" max="99999999" required></label><button type="button">삭제</button><output></output>';
    row.querySelector("b").textContent=item.code+" · "+item.name+" ("+item.unit+")";
    const qty=row.querySelector("input");
    qty.value=value;
    qty.oninput=recalc;
    row.querySelector("button").onclick=()=>{selected.delete(item.code);options();draw();};
    selected.set(item.code,row);
  }
  for(const part of saved.parts)append([...choices.values()].find(r=>r.stock===part.stock),part.qty);
  form.onsubmit=e=>{
    e.preventDefault();
    append(choices.get(f.part.value),f.qty.value);
    f.query.value="";
    f.qty.value="1";
    options();draw();f.query.focus();
  };
  f.lots.oninput=recalc;
  f.query.oninput=options;
  order.onchange=draw;
  if(write){
    let busy=false;
    async function submit(reserving){
      if(busy)return;
      const parts=recipe();
      const data={actor:db.actor,stock:product.id,version:saved.version,request:adjustmentKey()};
      if(reserving){
        if(!party.value||!line.value.trim()){error.textContent="매출처와 주문행 번호를 입력하세요.";return;}
        if(!confirm(product.name+" "+f.lots.value+"세트의 구성품 "+parts.length+"종을 예약할까요?"))return;
        const due=modal.querySelector("[data-ship-by]");
        if(!due.reportValidity())return;
        Object.assign(data,{op:"reserve_components",party:party.value,line:line.value.trim(),shipBy:due.value,qty:f.lots.valueAsNumber,confirmed:true});
        readInitialCategory(modal,data);
        const memo=modal.querySelector("[name=orderMemo]").value;
        if(memo.trim())data.orderMemo=memo;
      }else{
        if(!confirm(parts.length?"이 창고에서 세트 주문을 구성품별로 예약하도록 저장할까요?":"이 창고의 세트 구성을 해제할까요? 기존 예약은 유지됩니다."))return;
        Object.assign(data,{op:"component_recipe",parts,clear:!parts.length});
      }
      busy=modal.inert=true;
      try{
        await api(data);
        modal.close();
        await refresh(reserving?"구성품 예약 완료 · 주문·출고에서 주문행 번호를 확인하세요.":
          parts.length?"세트 구성 저장 완료 · 세트 주문예약을 선택하세요.":"세트 구성 해제 완료");
      }catch(err){error.textContent=err.message;}
      finally{busy=modal.inert=false;}
    }
    save.onclick=()=>submit(false);
    reserve.onclick=()=>submit(true);
    modal.oncancel=e=>{if(busy)e.preventDefault();};
  }
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  options();draw();modal.showModal();
}

export function productDisplayFields(finance){
  if(!finance)return [];
  const fields=Array.from({length:8},(_,i)=>{
    const label=finance.gradeSettings?.ranks?.[i]?.label;
    return {key:String(i+1),name:"매출단가 "+(i+1)+(label?" · "+label:""),unit:"원",
      read:(r,p)=>p.grades?.[i]?.price??""};
  });
  fields.push({key:"purchase",name:"매입단가",unit:"원",read:(r,p)=>p.purchase_price??""},
    {key:"actual",name:"실재고",read:r=>r.actual,second:true},
    {key:"missing",name:"부족수량",read:r=>Math.max(0,r.safety-r.actual),second:true});
  return fields;
}

export function forecastQuantities(actual,minimum,sales){
  if(![actual,minimum,sales].every(n=>Number.isSafeInteger(n)&&n>=0))return null;
  const shortage=minimum-actual,expected=Math.max(0,shortage+sales);
  return Number.isSafeInteger(expected)?{shortage,expected}:null;
}

export function forecastColumnTest(term){
  const match=/^(>=|<=|>|<|=)?\s*(-?(?:\d+|\d{1,3}(?:,\d{3})+))$/.exec(term.trim());
  if(!match)return null;
  const n=Number(match[2].replaceAll(",",""));
  if(!Number.isSafeInteger(n))return null;
  switch(match[1]){
    case ">=":return value=>value>=n;
    case "<=":return value=>value<=n;
    case ">":return value=>value>n;
    case "<":return value=>value<n;
    default:return value=>value===n;
  }
}

function readForecast(field){
  const n=/^\d+$/.test(field.value)?Number(field.value):NaN;
  const valid=Number.isSafeInteger(n);
  field.setAttribute("aria-invalid",String(!valid));
  return valid?n:NaN;
}

function forecastEdit(lines,initial,applied){
  const dialog=document.createElement("dialog"),fmt=n=>n.toLocaleString("ko-KR");
  dialog.id="forecastEdit";
  dialog.setAttribute("aria-labelledby","forecastEditTitle");
  dialog.innerHTML=`<form><h2 id="forecastEditTitle">예상발주품목 수정</h2>
    <div class="forecastFields">
      <label>품목코드<select name="stock"></select></label>
      <label>품목명<output name="itemName"></output></label>
      <label>현 재고량<input name="actual" inputmode="numeric" autocomplete="off"></label>
      <label>최소구비량<input name="minimum" inputmode="numeric" autocomplete="off"></label>
      <label>부족 수량<output name="shortage"></output></label>
      <label>매출 수량<input name="sales" inputmode="numeric" autocomplete="off"></label>
      <label>예상발주량<output name="expected"></output></label>
      <small role="status"></small>
    </div><div class="buttons"><button type="button" data-original hidden>품목대장 기준 복원</button>
      <button type="button" data-reset>다시 불러오기</button>
      <button type="button" data-close>취소</button><button type="submit" class="primary">예측표에 적용</button>
    </div></form>`;
  const form=dialog.querySelector("form"),f=form.elements,apply=form.querySelector("[type=submit]");
  const inputs=[f.actual,f.minimum,f.sales],status=form.querySelector("[role=status]");
  const restore=form.querySelector("[data-original]");
  const visible=lines.filter(line=>!line.tr.hidden).sort((a,b)=>a.tr.rowIndex-b.tr.rowIndex);
  for(const {stock} of visible)f.stock.add(new Option([stock.code,stock.name,stock.warehouse].join(" · "),stock.id));
  let line=initial;
  function update(){
    const [actual,minimum,sales]=inputs.map(readForecast);
    const result=forecastQuantities(actual,minimum,sales);
    const original=forecastQuantities(line.stock.actual,line.stock.safety,sales);
    restore.hidden=actual===line.stock.actual&&minimum===line.stock.safety;
    f.stock.disabled=inputs.some((field,i)=>field.value!==line.fields[i].value);
    dialog.toggleAttribute("data-pending",f.stock.disabled);
    f.shortage.value=!result?"—":result.shortage<0?"여유 "+fmt(-result.shortage):fmt(result.shortage);
    f.expected.value=result?fmt(result.expected):"—";
    apply.disabled=!result;
    status.textContent=!result?"수량은 계산 가능한 범위의 0 이상 정수로 입력하세요.":
      "예측표에서만 계산합니다. 품목대장과 실제 재고는 변경하지 않습니다."+
      (f.stock.disabled?" 인쇄하려면 예측표에 적용하거나 취소하세요. 다른 품목을 보려면 다시 불러오세요.":"");
    if(!restore.hidden){
      status.textContent+=" 조회 당시 현재고 "+fmt(line.stock.actual)+" · 최소구비 "+fmt(line.stock.safety)+".";
      if(original&&result){
        const diff=result.expected-original.expected;
        status.textContent+=" 같은 매출수량 기준 예상발주 "+fmt(original.expected)+" → "+fmt(result.expected)+
          " ("+(diff>0?"+":"")+fmt(diff)+line.stock.unit+").";
      }
    }
  }
  restore.onclick=()=>{
    f.actual.value=line.stock.actual;
    f.minimum.value=line.stock.safety;
    update();
    f.sales.focus();
  };
  function load(){
    line=visible[f.stock.selectedIndex];
    f.itemName.value=line.stock.name+" · "+line.stock.unit;
    inputs.forEach((field,i)=>field.value=line.fields[i].value);
    update();
  }
  f.stock.selectedIndex=visible.indexOf(initial);
  f.stock.onchange=load;
  for(const input of inputs)input.oninput=update;
  form.querySelector("[data-reset]").onclick=load;
  form.querySelector("[data-close]").onclick=()=>dialog.close();
  form.onsubmit=e=>{
    e.preventDefault();
    update();
    if(apply.disabled)return;
    inputs.forEach((field,i)=>line.fields[i].value=field.value);
    line.update();
    dialog.close();
    applied(line);
  };
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  load();
  dialog.showModal();
  f.sales.select();
}

// A temporary worksheet. Never write scenario inputs back to the item or inventory.
export function forecastDialog(records,asOf,esc){
  if(!records.length||document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog"),fmt=n=>n.toLocaleString("ko-KR");
  const title="재고현황 및 발주예측";
  modal.id="tradePreview";
  modal.className="ioReport forecastReport";
  modal.setAttribute("aria-label",title);
  const headers=["창고","품목코드 · 품목명","단위","판매가능","현재고량","최소구비","부족수량","매출수량","예상발주","포함"];
  const columns=["창고","품목코드","품목명",...headers.slice(2,9)];
  modal.innerHTML=`<div class="buttons">
    <label>품목·창고 찾기<input type="search" placeholder="코드, 품목명, 창고"></label>
    <label>보기<select name="scope"><option value="">조회한 재고 전체</option>
      <option value="shortage">부족재고가 있는 품목만</option><option value="order">예상발주 있는 품목</option><option value="edited">수정한 품목</option></select></label>
    <label>출력순서<select name="forecastOrder"><option value="">조회 순서</option>
      <option value="code">품목코드순</option><option value="name">품목명순</option>
      <option value="expected">발주예정량순 · 많은 순</option></select></label>
    <div><button type="button" data-reset>입력 초기화</button><button type="button" data-close>닫기</button>
    <button type="button" class="primary" data-print>인쇄</button></div></div>
    <section><h2>${title}</h2>
    <p>${esc(local(asOf))} 기준 · 현재고량은 실재고, 최소구비는 안전재고에서 시작합니다. 매출수량에 앞으로 판매할 수량을 입력하세요.</p>
    <p>예상발주 = 최소구비 − 현재고량 + 매출수량 (음수는 0) · 홀딩과 출고예약은 판매가능에만 반영됩니다.</p>
    <p>계산용 입력입니다. 닫으면 초기화되며 재고와 발주 내역은 바뀌지 않습니다. * 표시는 현재고량이나 최소구비를 조정한 행입니다.</p>
    <details data-forecast-columns><summary>열별 검색</summary>
      <p>문자는 포함 검색 · 수량은 10, &gt;=10, &lt;5처럼 입력하세요. 부족수량은 여유 3개일 때 -3입니다.</p>
      <div>${columns.map((label,i)=>'<label>'+label+'<input type="search" maxlength="64" data-column="'+i+'"></label>').join("")}</div>
      <button type="button" data-clear-columns>열 조건 지우기</button>
    </details>
    <p data-criteria hidden></p><p role="status"></p><div><table><thead><tr>${headers.map(h=>"<th>"+h+"</th>").join("")}</tr></thead><tbody></tbody></table></div></section>`;
  const tbody=modal.querySelector("tbody"),search=modal.querySelector("input"),scope=modal.querySelector("select");
  const order=modal.querySelector("[name=forecastOrder]");
  const panel=modal.querySelector("[data-forecast-columns]"),filters=[...panel.querySelectorAll("input")];
  let columnIssue="",criteriaLabels=[];
  const status=modal.querySelector("[role=status]"),print=modal.querySelector("[data-print]");
  const cell=(n,value)=>`<td data-label="${headers[n]}">${value}</td>`;
  const lines=records.map(r=>{
    const name=[r.warehouse,r.code,r.name].join(" · ");
    const input=(n,key,value)=>cell(n,`<input type="text" inputmode="numeric" data-key="${key}"
      aria-label="${esc(name)} ${headers[n]}" value="${esc(value)}"><span></span>`);
    const tr=document.createElement("tr");
    tr.innerHTML=cell(0,esc(r.warehouse))+cell(1,esc(r.code)+" · "+esc(r.name)+"<strong></strong>"+
      ` <button type="button" data-edit aria-label="${esc(name)} 예측 수정">수정</button>`)+
      cell(2,esc(r.unit))+cell(3,fmt(r.available))+input(4,"actual",r.actual)+input(5,"minimum",r.safety)+
      cell(6,"")+input(7,"sales",0)+cell(8,"")+cell(9,`<input type="checkbox" aria-label="${esc(name)} 포함" checked>`);
    tbody.append(tr);
    const fields=[...tr.querySelectorAll("[data-key]")],include=tr.querySelector("[type=checkbox]");
    const line={tr,stock:r,name:name.toLowerCase(),include,fields,update};
    tr.querySelector("[data-edit]").onclick=()=>forecastEdit(lines,line,edited=>{
      filter();
      if(edited.tr.hidden){
        explainHidden(edited);
        search.focus();
      }else edited.tr.querySelector("[data-edit]").focus();
    });
    function update(){
      const values=fields.map(field=>{
        const n=readForecast(field);
        field.nextElementSibling.textContent=Number.isSafeInteger(n)?fmt(n):"";
        return n;
      });
      const [actual,minimum,sales]=values;
      const result=forecastQuantities(actual,minimum,sales);
      line.result=result;
      line.values=[r.warehouse,r.code,r.name,r.unit,r.available,actual,minimum,result?.shortage,sales,result?.expected];
      const adjusted=actual!==r.actual||minimum!==r.safety;
      line.edited=adjusted||sales!==0;
      tr.querySelector("strong").textContent=adjusted?" *":"";
      tr.cells[6].textContent=!result?"—":result.shortage<0?"여유 "+fmt(-result.shortage):fmt(result.shortage);
      tr.cells[8].textContent=result?fmt(result.expected):"입력 확인";
      tr.classList.toggle("omitted",!include.checked);
    }
    tr.oninput=()=>{update();summarize();};
    tr.onchange=()=>{
      filter();
      if(!tr.hidden)return;
      explainHidden(line);
      requestAnimationFrame(()=>{
        if(modal.open&&tr.hidden&&document.activeElement===document.body)search.focus();
      });
    };
    line.reset=()=>{for(const field of fields)field.value=field.defaultValue;include.checked=true;update();};
    update();
    return line;
  });
  function summarize(){
    let count=0,invalid=0,orders=0;
    const totals=new Map();
    for(const {tr,include,result,stock} of lines){
      if(tr.hidden||!include.checked)continue;
      count++;
      if(!result){invalid++;continue;}
      if(result.expected>0){
        orders++;
        const unit=stock.unit||"단위 미지정";
        totals.set(unit,(totals.get(unit)||0n)+BigInt(result.expected));
      }
    }
    print.disabled=!!columnIssue||!count||!!invalid;
    if(columnIssue){status.textContent=columnIssue;return;}
    status.textContent="인쇄 대상 "+fmt(count)+"건 · "+(invalid?
      "입력 확인 "+fmt(invalid)+"건 · 0 이상의 정수를 입력하세요.":
      "예상발주 "+fmt(orders)+"건　"+Array.from(totals,([unit,n])=>fmt(n)+" "+unit).join(" / "));
  }
  function filter(){
    const q=search.value.trim().toLowerCase();
    columnIssue="";
    criteriaLabels=[];
    const tests=[];
    filters.forEach((field,i)=>{
      const term=field.value.trim();
      const match=i<4?value=>String(value??"").toLowerCase().includes(term.toLowerCase()):forecastColumnTest(term);
      field.setAttribute("aria-invalid",String(!!term&&!match));
      if(!term)return;
      criteriaLabels.push(columns[i]+" "+term);
      if(!match)columnIssue||=columns[i]+" 조건을 확인하세요. 정수 또는 비교 기호와 정수를 입력하세요.";
      else tests.push(line=>i>=4&&!line.result||match(line.values[i]));
    });
    panel.querySelector("summary").textContent="열별 검색"+(criteriaLabels.length?" · "+criteriaLabels.join(" / "):"");
    for(const line of lines)line.tr.hidden=!!columnIssue||!line.name.includes(q)||!tests.every(test=>test(line))||
      (scope.value==="order"&&line.result?.expected===0)||(scope.value==="edited"&&!line.edited)||
      (scope.value==="shortage"&&line.result&&line.result.shortage<=0);
    const sorted=[...lines];
    if(order.value)sorted.sort((a,b)=>{
      const key=order.value;
      if(key==="expected")return (b.result?.expected??-1)-(a.result?.expected??-1);
      return a.stock[key].localeCompare(b.stock[key],"ko",{numeric:true});
    });
    sorted.forEach(({tr},i)=>{if(tbody.rows[i]!==tr)tbody.insertBefore(tr,tbody.rows[i]);});
    summarize();
  }
  search.oninput=scope.onchange=order.onchange=panel.oninput=filter;
  const clearColumns=()=>{for(const field of filters)field.value="";};
  panel.querySelector("[data-clear-columns]").onclick=()=>{clearColumns();filter();};
  function explainHidden(line){
    status.textContent+=" · "+line.stock.code+" 수정 완료. 검색 조건이나 보기 범위를 벗어나 목록에서 숨겼습니다.";
  }
  modal.querySelector("[data-reset]").onclick=()=>{
    for(const line of lines)line.reset();
    search.value=scope.value=order.value="";clearColumns();
    filter();
  };
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  print.onclick=()=>{filter();if(!print.disabled)window.print();};
  // Browser printing can start while a quantity field still has focus.
  const criteria=modal.querySelector("[data-criteria]"),sheet=tbody.closest("table");
  function preparePrint(){
    if(!modal.open)return;
    filter();
    const pending=!!document.querySelector("#forecastEdit[open][data-pending]");
    status.hidden=pending;
    criteria.textContent=pending?"예상발주품목 수정 중입니다. 예측표에 적용하거나 취소한 뒤 다시 인쇄하세요.":
      [scope.selectedOptions[0].text,order.selectedOptions[0].text,
      search.value.trim()&&"검색 "+search.value.trim(),...criteriaLabels,print.disabled&&"출력 가능한 목록이 없습니다."]
      .filter(Boolean).join(" · ");
    criteria.hidden=false;
    if(pending||print.disabled)sheet.style.display="none";
  }
  function finishPrint(){
    criteria.hidden=true;
    status.hidden=false;
    sheet.style.removeProperty("display");
  }
  window.addEventListener("beforeprint",preparePrint);
  window.addEventListener("afterprint",finishPrint);
  modal.onclose=()=>{
    window.removeEventListener("beforeprint",preparePrint);
    window.removeEventListener("afterprint",finishPrint);
    modal.remove();
  };
  document.body.append(modal);
  filter();
  modal.showModal();
}

export function openingPreview(balance,desired){
  if(!Number.isInteger(desired)||desired<0||desired>99999999)return {error:"수정현재고를 0~99,999,999 사이의 정수로 입력하세요."};
  const delta=desired-balance.actual,opening=balance.opening+delta;
  if(!delta)return {error:"현재고와 수정현재고가 같습니다."};
  if(opening<0||opening>99999999)return {error:"수정기초재고가 허용 범위(0~99,999,999)를 벗어납니다."};
  if(delta<0&&-delta>balance.available)return {error:"홀딩·출고예약·검수 대기·안전재고를 침범할 수 없습니다."};
  return {delta,opening,available:balance.available+delta};
}

function adjustmentKey(){
  return crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
}

export function warehouseRows(rows,query,includeHidden){
  const terms=query.trim().toLowerCase().split(/\s+/);
  return rows.filter(r=>(includeHidden||r.printable)&&terms.every(term=>
    [r.warehouse,r.code,r.manager].some(v=>String(v??"").toLowerCase().includes(term))));
}

export function categoryDialog(db,api,esc,refresh,select,orders=false){
  if(document.querySelector("dialog[open]")||!db.permissions.includes("erp_manage"))return;
  const modal=document.createElement("dialog"),actor=db.actor,{rows,nextCode}=orders?db.orderCategories:db.itemCategories;
  const title=orders?"주문분류":"품목분류";
  const counts=new Map();
  if(orders){
    const seen=new Set();
    for(const row of db.orders){
      const anchor=row.component_id||row.id;
      if(!row.order_category||seen.has(anchor))continue;
      seen.add(anchor);
      counts.set(row.order_category,(counts.get(row.order_category)||0)+1);
    }
  }else for(const p of db.itemProfiles)if(p.category)counts.set(p.category,(counts.get(p.category)||0)+1);
  modal.id="tradePreview";
  modal.className="ioReport warehouseList itemCategories";
  modal.setAttribute("aria-label",title);
  if(orders)modal.classList.add("orderMemo");
  modal.innerHTML=`<div class="buttons">
      <label>분류 검색<input type="search" placeholder="번호 · 분류명 · 비고"></label>
      <div><button data-close>닫기</button><button data-add>분류 추가</button></div>
    </div><section><h2>${title}</h2><p class="guide">${orders?"세트는 한 건으로 셉니다. 출고가 끝난 수주도 연결된 분류는 삭제할 수 없습니다.":"분류명을 누르면 해당 품목을 조회합니다. 사용 중인 분류는 삭제할 수 없습니다."}</p>
    <div data-editor></div><div data-list></div></section>`;
  const find=q=>modal.querySelector(q),list=find("[data-list]"),editor=find("[data-editor]"),query=find("input");
  let busy=false;
  function draw(){
    const term=query.value.trim().toLowerCase();
    const shown=rows.filter(r=>[r.code,r.name,r.memo].join(" ").toLowerCase().includes(term));
    const headers=orders?["번호","분류명","분류비고","연결 수주","관리"]:["번호","범주와 분류","분류비고","품목 수","관리"];
    list.innerHTML=shown.length?`<table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join("")}</tr></thead><tbody>${
      shown.map((r,i)=>{
        const count=counts.get(r.code)||0;
        const controls=`<button data-edit="${i}">수정</button> <button data-retire="${i}" ${count?"disabled":""}>삭제</button>`;
        const cells=orders?[r.code,esc(r.name),esc(r.memo),count,controls]:
          [r.code,`<button data-open="${i}">${esc(r.name)}</button>`,esc(r.memo),count,controls];
        return "<tr>"+cells.map((c,j)=>`<td data-label="${headers[j]}">${c}</td>`).join("")+"</tr>";
      }).join("")}</tbody></table>`:"<p>조회된 분류가 없습니다.</p>";
    list.onclick=e=>{
      const target=e.target.closest("button");
      if(!target||busy)return;
      const d=target.dataset;
      if(d.open!==undefined){modal.close();select(shown[d.open].code);}
      else edit(shown[d.edit??d.retire],d.retire!==undefined);
    };
  }
  function edit(row,retire=false){
    if(busy)return;
    editor.innerHTML=`<form autocomplete="off"><h3>${row.code} · ${title} ${retire?"삭제":row.revision?"수정":"추가"}</h3>
      <div><label>분류명<input name="name" required maxlength="80"></label>
        <label>분류비고<input name="memo" maxlength="160"></label></div>
      ${retire?"<p>현재 목록에서 제외합니다. 기록과 번호는 보존됩니다.</p>":""}
      <p role="alert"></p><button type="button" data-cancel>취소</button>
      <button type="submit" class="primary">${retire?"삭제 확인":"확인"}</button></form>`;
    const form=find("form"),name=form.elements.namedItem("name"),memo=form.elements.memo;
    name.value=row.name;memo.value=row.memo;
    name.readOnly=memo.readOnly=retire;
    name.onblur=()=>{if(!retire&&!memo.value.trim())memo.value=name.value.trim();};
    find("[data-cancel]").onclick=()=>editor.replaceChildren();
    form.onsubmit=async e=>{
      e.preventDefault();
      if(busy)return;
      if(!name.value.trim()){find("[role=alert]").textContent="분류명을 입력하세요.";name.focus();return;}
      busy=true;
      for(const el of form.elements)el.disabled=true;
      try{
        await api({op:orders?"order_category":"item_category",request:adjustmentKey(),actor,code:row.code,revision:row.revision,
          name:name.value.trim(),memo:memo.value.trim(),retire});
        await refresh(title+(retire?" 삭제 완료":" 저장 완료"));
        modal.close();
      }catch(err){
        busy=false;
        for(const el of form.elements)el.disabled=false;
        find("[role=alert]").textContent=err.message;
      }
    };
    name.focus();editor.scrollIntoView({block:"nearest"});
  }
  query.oninput=draw;
  find("[data-add]").onclick=()=>edit({code:nextCode,revision:0,name:"",memo:""});
  find("[data-close]").onclick=()=>{if(!busy)modal.close();};
  modal.oncancel=e=>{if(busy)e.preventDefault();};
  modal.onclose=()=>modal.remove();
  document.body.append(modal);modal.showModal();draw();
}

export function stockQuantities(stock){
  const values=[stock.actual,stock.available,stock.blocked,stock.held,stock.reserved,stock.safety];
  if(!values.every(n=>Number.isSafeInteger(n)||typeof n==="string"&&/^-?\d+$/.test(n)))return null;
  return values.map(n=>BigInt(n));
}

export function stockBalanced(stock){
  const values=stockQuantities(stock);
  if(!values)return false;
  const [actual,available,blocked,held,reserved,safety]=values;
  // Safety stock can make availability negative without invalidating the snapshot.
  return blocked>=0n&&held>=0n&&reserved>=0n&&safety>=0n&&
    available===actual-blocked-held-reserved-safety;
}

export function warehouseScopeError(warehouse,names,stock){
  const mismatch="선택한 창고와 조회 결과가 다릅니다. 출력 범위를 확인하고 다시 조회하세요.";
  if(!Array.isArray(names)||!Array.isArray(stock)||names.some(name=>typeof name!=="string"||!name.trim()))return mismatch;
  const allowed=new Set(names),seen=new Set();
  if(allowed.size!==names.length||warehouse&&!allowed.has(warehouse))return mismatch;
  for(const row of stock){
    if(!allowed.has(row?.warehouse)||warehouse&&row.warehouse!==warehouse)return mismatch;
    // The same SKU can be held in several warehouses, each with its own stock ID.
    if(!row.id||seen.has(row.id))return "재고 행 번호가 없거나 중복됩니다. 자료를 확인하고 다시 조회하세요.";
    seen.add(row.id);
  }
  return "";
}

export function warehouseReport(db,api,esc,initialWarehouse=""){
  if(document.querySelector("dialog[open]")||!db.permissions.includes("erp_view"))return;
  const modal=document.createElement("dialog"),actor=db.actor;
  modal.id="tradePreview";
  modal.className="ioReport warehouseReport";
  modal.setAttribute("aria-label","창고별 재고 보고서");
  modal.innerHTML=`<div class="buttons">
    <label>출력 범위<select name="warehouse"><option value="">출력 지정 창고 전체</option></select></label>
    <div><button data-close>닫기</button><button data-reload>새로고침</button></div>
    <div><button data-xlsx disabled>엑셀 저장</button><button data-print disabled>인쇄</button></div>
    </div><section><h2>창고별 재고 보고서</h2><p role="status"></p><div data-list></div></section>`;
  const find=q=>modal.querySelector(q),select=find("select"),list=find("[data-list]"),status=find("[role=status]");
  const print=find("[data-print]"),xlsx=find("[data-xlsx]");
  if(initialWarehouse)select.add(new Option(initialWarehouse,initialWarehouse,true,true));
  const headers=["창고","품목코드","품목명","단위","실물","홀딩","출고예약","검수","안전","판매가능"];
  let serial=0;
  function clear(message){
    ++serial;
    status.textContent=message;
    list.replaceChildren();
    print.disabled=xlsx.disabled=true;
  }
  async function load(){
    clear("조회 중…");
    const turn=serial,warehouse=select.value;
    try{
      const {stock,names,revision,asOf}=await api({op:"warehouse_report",actor,warehouse});
      if(!modal.open||serial!==turn)return;
      const issue=warehouseScopeError(warehouse,names,stock)||
        (stock.some(row=>!stockBalanced(row))?"판매가능 수량과 실물·홀딩·예약·검수·안전재고가 일치하지 않습니다. 다시 조회하세요.":"");
      if(issue){
        clear(issue);
        return;
      }
      select.replaceChildren(new Option("출력 지정 창고 전체",""),...names.map(n=>new Option(n,n)));
      select.value=warehouse;
      status.textContent=`${warehouse||"출력 지정 창고 전체"} · ${stock.length.toLocaleString("ko-KR")}건 · ${local(asOf)} 한국 시간 기준`;
      if(!stock.length){
        list.textContent="출력할 재고가 없습니다. 창고관리에서 보고서 출력 설정을 확인하세요.";
        return;
      }
      list.innerHTML=`<table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join("")}</tr></thead><tbody>${
        stock.map(r=>{
          const cells=[r.warehouse,r.code,r.name,r.unit,r.actual,r.held,r.reserved,r.blocked,r.safety,r.available];
          return "<tr>"+cells.map((v,i)=>`<td data-label="${headers[i]}">${i<4?esc(v):v.toLocaleString("ko-KR")}</td>`).join("")+"</tr>";
        }).join("")}</tbody></table>`;
      print.disabled=xlsx.disabled=false;
      xlsx.onclick=async()=>{
        xlsx.disabled=true;
        try{await downloadStockSheet({op:"warehouse_xlsx",actor,warehouse,revision});}
        catch(err){if(turn===serial)clear(err.message);}
        finally{if(turn===serial)xlsx.disabled=false;}
      };
    }catch(err){if(turn===serial)clear(err.message);}
  }
  select.onchange=find("[data-reload]").onclick=load;
  print.onclick=()=>window.print();
  find("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
  load();
}

export function warehouseDialog(db,api,esc,selectWarehouse){
  if(document.querySelector("dialog[open]")||!db.permissions.includes("erp_view"))return;
  const modal=document.createElement("dialog"),actor=db.actor,manage=db.permissions.includes("erp_manage");
  modal.id="tradePreview";
  modal.className="ioReport warehouseList";
  modal.setAttribute("aria-label","창고관리");
  modal.innerHTML=`<div class="buttons">
    <label>창고 검색<input type="search" placeholder="번호 · 창고명${manage?" · 담당자":""}"></label>
    <label class="includeHidden"><input type="checkbox" name="all">출력안함 포함</label>
    <div><button data-close>닫기</button><button data-refresh>새로고침</button><button data-print disabled>목록 인쇄</button></div>
    </div><section><h2>창고관리</h2><p role="status"></p>
      <p class="guide">창고명을 누르면 재고를 조회합니다. 출력안함 창고는 목록 인쇄와 창고별 보고서에서 제외됩니다. 정기 전체 재고보고에는 포함됩니다.</p>
      <div data-list></div><div data-editor></div>
    </section>`;
  const find=q=>modal.querySelector(q),list=find("[data-list]"),editor=find("[data-editor]"),status=find("[role=status]");
  const query=find("[type=search]"),all=find("[name=all]"),print=find("[data-print]"),reload=find("[data-refresh]"),close=find("[data-close]");
  let rows=[],busy=false;
  const lock=flag=>{busy=flag;query.disabled=all.disabled=reload.disabled=close.disabled=flag;};
  const headers=["창고번호","창고명","등록 품목","인쇄순서","보고서",...(manage?["담당자","연락처","정보"]:[])];
  function draw(message=""){
    editor.replaceChildren();
    const shown=warehouseRows(rows,query.value,all.checked);
    const hidden=rows.filter(r=>!r.printable).length;
    status.textContent=message+"조회 "+shown.length+"건 · 전체 "+rows.length+"건 · 출력안함 "+hidden+"건";
    const printable=shown.filter(r=>r.printable).length;
    print.textContent="목록 인쇄 ("+printable+")";
    print.disabled=!printable;
    if(!shown.length){
      list.innerHTML="<p>조건에 맞는 창고가 없습니다.</p>";
      return;
    }
    list.innerHTML=`<table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join("")}</tr></thead><tbody>${
      shown.map((r,i)=>{
        const cells=[r.code??"미등록",`<button data-open="${i}">${esc(r.warehouse)}</button>`,r.items,r.sequence??"—",r.printable?"출력":"출력안함"];
        if(manage)cells.push(esc(r.manager||"—"),esc(r.contact||"—"),`<button data-edit="${i}">${r.revision?"수정":"등록"}</button>`);
        return `<tr data-printable="${r.printable}">`+cells.map((cell,j)=>`<td data-label="${headers[j]}">${cell}</td>`).join("")+"</tr>";
      }).join("")}</tbody></table>`;
    list.onclick=e=>{
      if(busy)return;
      const target=e.target.closest("button");
      if(!target)return;
      if(target.dataset.open!==undefined){modal.close();selectWarehouse(shown[target.dataset.open].warehouse);}
      else if(manage&&target.dataset.edit!==undefined)edit(shown[target.dataset.edit]);
    };
  }
  async function load(message=""){
    lock(true);print.disabled=true;
    list.replaceChildren();editor.replaceChildren();
    rows=[];
    status.textContent="창고 목록 조회 중…";
    try{
      const result=await api({op:manage?"warehouse_contacts":"warehouse_list",actor});
      if(!modal.open)return;
      rows=result.warehouses;
      draw(message);
    }catch(err){status.textContent=err.message;}
    finally{lock(false);}
  }
  function edit(r){
    editor.innerHTML=`<form autocomplete="off">
      <h3>${esc(r.warehouse)} · 창고정보</h3>
      <div><label>창고번호<input name="code" type="number" min="1" max="99999999" step="1" required ${r.code?"readonly":""}></label>
      <label>인쇄순서<input name="sequence" type="number" min="1" max="99999999" step="1" required></label>
      <label>창고담당자<input name="manager" maxlength="60"></label>
      <label>연락처<input name="contact" maxlength="60"></label>
      <label>창고별 보고서<select name="printable"><option value="yes">출력</option><option value="no">출력안함</option></select></label></div>
      <p>등록한 창고번호는 변경할 수 없습니다. 담당자와 연락처는 관리자 화면에서만 표시됩니다.</p>
      <p role="alert"></p><button type="button" data-cancel>취소</button> <button class="primary" type="submit">저장</button></form>`;
    const form=editor.querySelector("form"),f=form.elements;
    for(const k of ["code","sequence","manager","contact"])f[k].value=r[k]??"";
    f.printable.value=r.printable?"yes":"no";
    form.querySelector("[data-cancel]").onclick=()=>editor.replaceChildren();
    form.onsubmit=async e=>{
      e.preventDefault();
      if(busy)return;
      const payload={op:"warehouse_profile",actor,request:adjustmentKey(),warehouse:r.warehouse,revision:r.revision,
        code:f.code.valueAsNumber,sequence:f.sequence.valueAsNumber,manager:f.manager.value.trim(),
        contact:f.contact.value.trim(),printable:f.printable.value==="yes"};
      lock(true);print.disabled=true;
      for(const field of form.elements)field.disabled=true;
      try{
        await api(payload);
        if(!payload.printable)all.checked=true;
        query.value="";
        await load("창고정보 저장 완료 · ");
        modal.scrollTop=0;
      }catch(err){
        lock(false);print.disabled=!list.querySelector('[data-printable="true"]');
        for(const field of form.elements)field.disabled=false;
        form.querySelector("[role=alert]").textContent=err.message;
      }
    };
    (r.code?f.sequence:f.code).focus();
    editor.scrollIntoView({block:"nearest"});
  }
  close.onclick=()=>modal.close();
  modal.oncancel=e=>{if(busy)e.preventDefault();};
  modal.onclose=()=>modal.remove();
  query.oninput=all.onchange=()=>draw();
  reload.onclick=()=>load();
  print.onclick=()=>window.print();
  document.body.append(modal);modal.showModal();load();
}

const openingCheckFields=["revision","actual","opening","available","held","reserved","blocked","safety"];

function sameOpeningStock(item,b){
  return !!item&&!!b&&b.id===item.id&&b.code===item.code&&b.warehouse===item.warehouse&&b.unit===item.unit&&
    openingCheckFields.every(k=>Number.isSafeInteger(b[k]))&&b.opening>=0&&b.opening<=99999999;
}

function openingAccess(db,result,permission){
  return db.actor!=null&&db.actor===result?.actor&&Array.isArray(result.permissions)&&
    db.permissions.includes(permission)&&result.permissions.includes(permission);
}

export function openingBatchMatches(db,ids,result){
  if(!openingAccess(db,result,"erp_view")||!openingAccess(db,result,"erp_manage")||
    !Array.isArray(result.balances)||result.balances.length!==ids.length||
    !ids.length||ids.length>100||new Set(ids).size!==ids.length)return false;
  const stocks=new Map(db.stock.map(s=>[s.id,s]));
  return result.balances.every((b,i)=>sameOpeningStock(stocks.get(ids[i]),b));
}

// Printing uses a new, read-only snapshot of the queried warehouse rows.
// Do not read checkboxes, tentative quantities or notes from the batch form.
export function openingPrintRows(db,ids,result,includeHidden){
  if(!openingBatchMatches(db,ids,result)||!result.observed||!Number.isFinite(Date.parse(result.observed)))return null;
  let warehouses=0,products=0;
  const rows=[];
  for(const b of result.balances){
    if(typeof b.warehouse_printable!=="boolean"||typeof b.exclude_report!=="boolean"||
      !b.code||!b.name||!b.unit||!b.warehouse)return null;
    if(!b.warehouse_printable){warehouses++;continue;}
    if(b.exclude_report&&!includeHidden){products++;continue;}
    rows.push([b.code,b.name,b.warehouse,b.unit,b.opening,b.actual,b.available]);
  }
  rows.sort((a,b)=>a[0].localeCompare(b[0],"ko")||a[2].localeCompare(b[2],"ko"));
  return {rows,warehouses,products};
}

function openingListPreview(db,api,ids,esc,button,review){
  const modal=document.createElement("dialog");
  modal.id="tradePreview";
  modal.className="ioReport openingList";
  modal.setAttribute("aria-label","기초재고 목록 인쇄");
  modal.innerHTML=`<div class="buttons">
    <label><input type="checkbox" name="includeHidden">미출력 품목 포함</label>
    <div><button data-close>닫기</button><button data-again>다시 조회</button><button data-print disabled>인쇄</button></div>
    </div><section><h2>기초재고 목록</h2><p role="status"></p><p data-scope></p><div data-list></div></section>`;
  const find=q=>modal.querySelector(q),list=find("[data-list]"),scope=find("[data-scope]"),status=find("[role=status]");
  const include=find("[name=includeHidden]"),again=find("[data-again]"),print=find("[data-print]");
  const key="erp.openingList.includeHidden."+db.actor;
  try{include.checked=localStorage.getItem(key)==="1";}catch{}
  const headers=["품목코드","품목명","창고","단위","기초재고","현재고","판매가능"];
  let previous=null;
  async function load(printing=false){
    if(again.disabled)return;
    include.disabled=again.disabled=print.disabled=true;
    list.replaceChildren();
    scope.textContent="";
    status.textContent="저장된 기초재고를 확인하고 있습니다.";
    try{
      const result=await api({op:"opening_list",actor:db.actor,ids,forPrint:true});
      if(!modal.open)return;
      const data=openingPrintRows(db,ids,result,include.checked);
      if(!data)throw new Error("품목과 창고, 인쇄 설정을 확인할 수 없습니다. 다시 조회하세요.");
      review(result.balances);
      const {rows,warehouses,products}=data;
      const signature=JSON.stringify([include.checked,data]);
      const changed=printing&&previous!==signature;
      previous=signature;
      const label=include.checked?"미출력 품목 포함":"미출력 품목 제외 "+products+"행";
      scope.textContent=`${local(result.observed)} 한국 시간 · 조회 ${ids.length}행 중 ${rows.length}행 출력 · ${label} · 미출력 창고 제외 ${warehouses}행`;
      status.textContent=!rows.length?"인쇄할 품목이 없습니다.":changed?
        "목록이 변경돼 인쇄를 중단했습니다. 수량과 범위를 확인하고 다시 인쇄하세요.":
        "선택 여부와 관계없이 조회한 목록의 저장된 수량만 표시합니다. 입력 중인 수정값은 제외됩니다.";
      if(!rows.length)return;
      list.innerHTML=`<table><thead><tr>${headers.map(h=>"<th>"+h+"</th>").join("")}</tr></thead><tbody>`+
        rows.map(row=>"<tr>"+row.map((value,i)=>
          `<td data-label="${headers[i]}">${esc(i<4?value:value.toLocaleString("ko-KR"))}</td>`).join("")+"</tr>").join("")+
        "</tbody></table>";
      print.disabled=false;
      if(printing&&!changed)window.print();
    }catch(err){
      status.textContent=err.message;
    }finally{
      include.disabled=again.disabled=false;
    }
  }
  include.onchange=()=>{
    try{localStorage.setItem(key,include.checked?"1":"0");}catch{}
    load();
  };
  again.onclick=()=>load();
  print.onclick=()=>load(true);
  find("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>{modal.remove();button.focus({preventScroll:true});};
  document.body.append(modal);modal.showModal();load();
}

export async function openingBatch(db,api,ids,refresh,esc){
  if(document.querySelector("dialog[open]")||!db.permissions.includes("erp_manage"))return;
  const actor=db.actor,modal=document.createElement("dialog");
  modal.className="ledgerPicker";
  modal.id="openingBatchDialog";
  modal.setAttribute("aria-label","기초재고 일괄수정");
  modal.innerHTML=`<h2>기초재고 일괄수정</h2><p role="status">목록 조회 중…</p>
    <form autocomplete="off" hidden>
      <div class="pickerFields"><label>공통 수정현재고<input name="common" type="number" min="0" max="99999999" step="1" placeholder="선택 행에 같은 수량 입력"></label>
        <button type="button" data-fill>선택에 적용</button></div>
      <div class="adjustList"></div>
      <div class="pickerFields"><label>일괄수정 사유<input name="note" maxlength="180" required></label></div>
      <p data-summary aria-live="polite"></p>
      <label class="batchVerify"><input type="checkbox" name="confirmed" disabled required>선택한 재고를 함께 수정합니다. 원장과 금액은 유지됩니다.</label>
    </form>
    <div class="buttons"><button type="button" data-close>닫기</button><button type="button" data-opening-print disabled>목록 인쇄</button>
      <button type="button" class="primary" data-save disabled>일괄수정 확정</button></div>`;
  const find=q=>modal.querySelector(q),status=find("[role=status]"),form=find("form"),f=form.elements;
  const save=find("[data-save]"),close=find("[data-close]"),list=find(".adjustList");
  close.onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  modal.oncancel=e=>{if(close.disabled)e.preventDefault();};
  document.body.append(modal);modal.showModal();
  if(!ids.length||ids.length>100){
    status.textContent="재고관리에서 품목 또는 창고를 검색해 1~100건으로 좁혀 주세요.";
    return;
  }
  try{
    const result=await api({op:"opening_list",actor,ids});
    if(!modal.open)return;
    if(!openingBatchMatches(db,ids,result))throw new Error("조회한 품목과 창고, 재고 관리 권한을 다시 확인하세요.");
    const {balances}=result,stale=new Set();
    const fmt=n=>n.toLocaleString("ko-KR");
    const rows=balances.map(b=>{
      const row=document.createElement("div");
      const name=esc(b.code+" · "+b.name+" / "+b.warehouse+" ("+b.unit+")");
      row.innerHTML=`<label><input type="checkbox" data-pick>${name}</label>
        <span>기초 ${fmt(b.opening)} · 현재 ${fmt(b.actual)} · 판매가능 ${fmt(b.available)}
          <button type="button" data-opening-history aria-label="${name} 수정이력 보기">수정이력 보기</button></span>
        <label>수정현재고<input type="number" min="0" max="99999999" step="1" required disabled aria-label="${name} 수정현재고"></label>
        <output></output>`;
      list.append(row);
      const history=row.querySelector("[data-opening-history]");
      history.onclick=()=>{
        preview();
        openingDialog(db,api,b.id,refresh,esc,{modal,history,b,onStale(){
          stale.add(b.id);
          preview();
        }});
      };
      return {b,pick:row.querySelector("[data-pick]"),qty:row.querySelector("[type=number]"),out:row.querySelector("output")};
    });
    status.textContent="품목을 최대 20건까지 체크하세요. PC에서는 수정현재고 더블클릭 또는 체크칸에서 Enter로 입력할 수 있습니다. 오류가 있으면 전체를 저장하지 않습니다.";
    form.hidden=false;
    const report=find("[data-opening-print]");
    report.disabled=false;
    report.onclick=()=>{
      preview();
      openingListPreview(db,api,ids,esc,report,current=>{
        current.forEach((b,i)=>{
          if(openingCheckFields.some(k=>b[k]!==balances[i][k]))stale.add(b.id);
        });
        preview();
      });
    };
    const fill=find("[data-fill]");
    function preview(e){
      if(e?.target!==f.confirmed)f.confirmed.checked=false;
      let count=0,errors=0;
      for(const {b,pick,qty,out} of rows){
        qty.disabled=!pick.checked;
        if(!pick.checked){out.textContent="";qty.removeAttribute("aria-invalid");continue;}
        count++;
        const result=stale.has(b.id)?{error:"재고가 변경됐습니다. 선택을 해제하거나 닫고 다시 조회하세요."}:
          openingPreview(b,qty.valueAsNumber);
        out.textContent=result.error||`수정기초 ${fmt(result.opening)} · 증감 ${fmt(result.delta)} · 판매가능 ${fmt(result.available)}`;
        qty.setAttribute("aria-invalid",String(!!result.error));
        if(result.error)errors++;
      }
      find("[data-summary]").textContent=`선택 ${count}건 · 확인 필요 ${errors}건`+(count>20?" · 20건 이하로 선택하세요.":"");
      fill.disabled=!count||count>20||f.common.value===""||!f.common.validity.valid;
      f.confirmed.disabled=!count||count>20||!!errors||!f.note.value.trim()||f.common.value!==""||!f.common.validity.valid;
      save.disabled=f.confirmed.disabled||!f.confirmed.checked;
    }
    // Entering a cell never applies the common value or saves the batch.
    function editQuantity({pick,qty}){
      if(pick.disabled)return;
      if(!pick.checked&&rows.filter(r=>r.pick.checked).length>=20){
        preview();
        find("[data-summary]").textContent+=" · 최대 20건입니다. 먼저 다른 품목의 선택을 해제하세요.";
        pick.focus();
        return;
      }
      pick.checked=true;
      preview();
      qty.focus();
      qty.select();
    }
    for(const r of rows){
      r.qty.parentElement.ondblclick=()=>editQuantity(r);
      r.pick.setAttribute("aria-keyshortcuts","Enter");
      r.qty.title="Enter 다음 선택 품목 · Shift+Enter 이전 선택 품목";
    }
    list.onkeydown=e=>{
      if(e.key!=="Enter"||e.isComposing||e.keyCode===229||e.ctrlKey||e.altKey||e.metaKey)return;
      const row=rows.find(r=>e.target===r.pick||e.target===r.qty);
      if(!row)return;
      e.preventDefault();
      if(e.repeat)return;
      if(e.target===row.pick)return editQuantity(row);
      preview();
      if(!e.shiftKey&&row.qty.getAttribute("aria-invalid")==="true")return;
      const selected=rows.filter(r=>r.pick.checked);
      const next=selected[selected.indexOf(row)+(e.shiftKey?-1:1)];
      if(next)editQuantity(next);
      else if(!e.shiftKey)f.note.focus();
      else row.pick.focus();
    };
    form.addEventListener("wheel",guardNumberWheel,{passive:false});
    form.oninput=preview;
    form.onsubmit=e=>e.preventDefault();
    f.common.onkeydown=e=>{
      if(!e.isComposing&&["ArrowUp","ArrowDown"].includes(e.key))e.preventDefault();
    };
    fill.onclick=()=>{
      for(const {pick,qty} of rows)if(pick.checked)qty.value=f.common.value;
      f.common.value="";preview();
    };
    save.onclick=async()=>{
      if(save.disabled||!f.confirmed.checked)return;
      const selection=rows.filter(r=>r.pick.checked).map(({b,qty})=>{
        const {id,revision,actual,opening,available,held,reserved,blocked,safety}=b;
        return {stock:id,revision,actual,opening,available,held,reserved,blocked,safety,desired:qty.valueAsNumber};
      });
      report.disabled=save.disabled=close.disabled=true;
      for(const field of form.elements)field.disabled=true;
      try{
        await api({op:"opening_batch",actor,request:adjustmentKey(),rows:selection,note:f.note.value.trim(),confirmed:true});
        modal.close();
        await refresh(`기초재고 ${selection.length}건 수정 완료`);
      }catch(err){
        status.textContent=err.message+" 닫고 다시 조회하여 반영 여부를 확인하세요.";
        modal.scrollTop=0;
      }finally{close.disabled=false;}
    };
    preview();
  }catch(err){status.textContent=err.message;}
}

const openingColumns=["수정일자 (한국)","수정 전 기초재고","수정 전 현재고","수정 후 기초재고","수정 후 현재고","수정자","증감","수정 사유"];

export function openingHistoryRows(db,stock,result){
  const item=db.stock?.find(s=>s.id===stock),b=result?.balance;
  if(!openingAccess(db,result,"erp_view")||!sameOpeningStock(item,b)||!Array.isArray(result.changes))return null;
  const names=openingAccess(db,result,"erp_manage")&&openingAccess(db,result,"erp_finance_view");
  const rows=[];
  // Only opening quantities carry between revisions. Receipts, shipments and
  // returns can change physical stock independently between two adjustments.
  let opening=b.opening;
  for(const r of result.changes){
    if(!r||![r.opening,r.actual,r.delta].every(Number.isSafeInteger)||!r.delta||
      r.opening+r.delta!==opening||r.opening<0||r.opening>99999999||!Number.isSafeInteger(r.actual+r.delta)||
      !r.created_at||!Number.isFinite(Date.parse(r.created_at)))return null;
    const id=r.actor==null?"미확인":"#"+r.actor;
    const name=names&&r.actor!=null&&typeof r.actorName==="string"&&r.actorName.trim();
    rows.push([local(r.created_at),r.opening,r.actual,opening,r.actual+r.delta,
      name?name+" ("+id+")":id,r.delta,r.note]);
    opening=r.opening;
  }
  // The server returns up to 200 revisions, starting with the newest.
  return rows.length<200&&opening!==0?null:rows;
}

export function openingDialog(db,api,stock,refresh,esc,batch=null){
  if(!db.permissions.includes("erp_view"))return;
  const open=document.querySelector("dialog[open]");
  if(batch?open!==batch.modal||!batch.modal.open||document.querySelector("#tradePreview[open]"):open)return;
  const modal=document.createElement("dialog"),actor=db.actor;
  const fmt=n=>n.toLocaleString("ko-KR");
  modal.id="tradePreview";
  modal.className="ioReport openingStock";
  const title=batch?"기초재고 수정이력":"기초재고 관리";
  modal.setAttribute("aria-label",title);
  modal.innerHTML=`<div class="buttons"><strong>${title}</strong>
    <div><button data-close>닫기</button><button data-again>다시 조회</button><button data-print disabled>이력 인쇄</button></div>
    </div><section><h2></h2><p data-balance></p><div data-editor></div><p role="status"></p><div data-history></div></section>`;
  const find=query=>modal.querySelector(query);
  const print=find("[data-print]"),close=find("[data-close]"),again=find("[data-again]");
  const editor=find("[data-editor]"),history=find("[data-history]"),status=find("[role=status]");
  let saving=false;
  async function load(){
    if(saving)return;
    again.disabled=print.disabled=true;
    editor.replaceChildren();history.replaceChildren();
    find("h2").textContent=find("[data-balance]").textContent="";
    status.textContent="재고와 이력을 조회하고 있습니다.";
    try{
      const result=await api({op:"opening_history",actor,stock});
      if(!modal.open)return;
      const rows=openingHistoryRows(db,stock,result);
      if(!rows)throw new Error("조회한 품목과 창고, 수정이력을 확인할 수 없습니다. 다시 조회하세요.");
      const b=result.balance;
      find("h2").textContent=b.code+" · "+b.name+" / "+b.warehouse+" ("+b.unit+")";
      find("[data-balance]").textContent=`기초재고 ${fmt(b.opening)}　·　현재고 ${fmt(b.actual)}　·　판매가능 ${fmt(b.available)}`;
      const cell=(v,i)=>{
        const number=typeof v==="number";
        const qty=number?' data-qty="'+(v<0?"negative":v===0?"zero":"positive")+'"':"";
        return `<td data-label="${openingColumns[i]}"${qty}>${esc(number?fmt(v):v)}</td>`;
      };
      history.innerHTML=rows.length?`<h3>수정이력 · 최근 200건까지</h3><table><thead><tr>${openingColumns.map(h=>`<th>${h}</th>`).join("")}</tr></thead>
        <tbody>${rows.map(row=>`<tr>${row.map(cell).join("")}</tr>`).join("")}</tbody></table>`:
        "<p>기초재고 수정이력이 없습니다.</p>";
      status.textContent="";
      print.disabled=!rows.length;
      if(batch){
        if(openingCheckFields.some(k=>batch.b[k]!==b[k])){
          status.textContent="일괄수정 목록을 연 뒤 재고가 변경됐습니다. 이 품목은 다시 조회한 뒤 수정하세요.";
          batch.onStale();
        }
      }else if(openingAccess(db,result,"erp_manage"))edit(b);
    }catch(err){status.textContent=err.message;}
    finally{again.disabled=false;}
  }
  function edit(b){
    editor.innerHTML=`<form autocomplete="off">
      <p>수정기초재고 = 기초재고 + (수정현재고 − 현재고)　·　기존 입고는 기초재고에서 제외합니다.</p>
      <div><label>수정현재고<input name="desired" type="number" min="0" max="99999999" step="1" required></label>
        <label>수정 사유<input name="note" maxlength="180" required></label></div>
      <p data-preview aria-live="polite"></p>
      <label class="verify"><input type="checkbox" name="confirmed" required disabled>이 창고의 재고만 변경합니다. 금액과 원장은 유지됩니다.</label>
      <button type="submit" class="primary" disabled>재고 수정 확정</button></form>`;
    const form=find("form"),f=form.elements,submit=find("[type=submit]");
    form.addEventListener("wheel",guardNumberWheel,{passive:false});
    form.oninput=e=>{
      if(saving)return;
      if(e.target!==f.confirmed){
        f.confirmed.checked=false;
      }
      const draft=openingPreview(b,f.desired.valueAsNumber);
      find("[data-preview]").textContent=draft.error||
        `수정기초재고 ${fmt(draft.opening)}　·　현재고 증감 ${fmt(draft.delta)}　·　수정 후 판매가능 ${fmt(draft.available)}`;
      f.confirmed.disabled=!!draft.error||!f.note.value.trim();
      submit.disabled=f.confirmed.disabled||!f.confirmed.checked;
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      if(submit.disabled||!f.confirmed.checked||saving)return;
      const request=adjustmentKey();
      const {revision,actual,opening,available,held,reserved,blocked,safety}=b;
      const payload={op:"opening_adjust",actor,stock,request,revision,actual,opening,available,held,reserved,blocked,safety,
        desired:f.desired.valueAsNumber,note:f.note.value.trim(),confirmed:true};
      saving=again.disabled=close.disabled=true;
      for(const field of form.elements)field.disabled=true;
      try{
        await api(payload);
        modal.close();
        await refresh("기초재고 수정 완료");
      }catch(err){
        status.textContent=err.message+" 다시 조회하여 반영 여부를 확인하세요.";
      }finally{saving=again.disabled=close.disabled=false;}
    };
  }
  close.onclick=()=>modal.close();
  again.onclick=load;
  print.onclick=()=>window.print();
  modal.oncancel=e=>{if(saving)e.preventDefault();};
  modal.onclose=()=>{
    modal.remove();
    if(batch?.modal.open)batch.history.focus({preventScroll:true});
  };
  document.body.append(modal);modal.showModal();load();
}

export async function downloadStockSheet(data){
  const res=await fetch("/api/erp",{method:"POST",headers:{"Content-Type":"application/json","X-Workhub-ERP":"1"},
    body:JSON.stringify(data)});
  if(!res.ok)throw new Error((await res.json()).error||"보고서를 내려받을 수 없습니다.");
  if(!res.headers.get("Content-Type")?.includes("spreadsheetml"))throw new Error("로그인 상태를 확인하세요.");
  const url=URL.createObjectURL(await res.blob()), link=document.createElement("a");
  link.download=decodeURIComponent(res.headers.get("Content-Disposition")?.split("''")[1]||"재고보고.xlsx");
  link.href=url;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

export function updateTime(t){
  const el=$("stockTime");
  if(el){
    el.textContent=t?"한국 "+local(t).slice(11)+" · 5초 갱신":"조회 지연 · 새로고침 필요";
    el.classList.toggle("stale",!t);
  }
}
export const holdRetry='<span role="status">업체별 홀딩 확인 필요</span> <button type="button" data-retry-holds>홀딩 다시 조회</button>';
export function signals(db,selected,lastStockCheck){
  const groups=[
    ["empty","판매 불가",db.stock],["low","보충 필요",db.stock],
    ["soon","만료 임박",db.holds],["recent","자동 해제",db.holds]
  ];
  $("stockSignals").innerHTML=groups.map(([key,title,rows])=>{
    if(rows===null)return `<button data-signal="${key}" disabled>${title} <b>확인 필요</b></button>`;
    const count=rows.filter(r=>signalMatch(r,key)).length;
    return `<button data-signal="${key}" aria-pressed="${selected===key}" class="${count?"counted":""}">${title} <b>${count}</b></button>`;
  }).join("")+(db.holds===null?holdRetry:"")+'<small>전체 창고 · 만료 전후 24시간</small><small id="stockTime"></small>';
  updateTime(lastStockCheck);
}

export async function openReports(db,api,escapeHTML){
  const dialog=$("stockDialog"), body=$("stockBody"), error=$("stockError"), download=$("stockDownload");
  if(dialog.open)return;
  const actor=db.actor;
  let busy=false;
  const lock=value=>{
    busy=value;
    $("stockClose").disabled=value;
    download.disabled=value;
    body.querySelectorAll("input,select,button").forEach(el=>el.disabled=value);
  };
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  $("stockClose").onclick=()=>dialog.close();
  dialog.onclose=()=>{body.replaceChildren();download.onclick=null;};
  body.textContent="전체 창고 재고를 불러오고 있습니다.";
  error.textContent="";
  dialog.showModal();
  lock(true);
  let result;
  try{
    result=await api({op:"stock_reports",actor});
    if(result.actor!==actor||String(db.permissions)!==String(result.permissions)){location.reload();return;}
  }catch(e){
    error.textContent=e.message;
    lock(false);
    download.disabled=true;
    return;
  }
  const {current,history,scheduled,recipients}=result;
  const reports=[current,...history];
  body.innerHTML=`<div class="scheduleLine">매일 09:00 · 17:00 (한국) <b>${scheduled?"자동 생성 설정 켜짐":"자동 생성 꺼짐"}</b></div>
    <label>보고 기준<select id="stockSlot"><option value="0">현재 재고 · 전체 창고</option>${history.map((r,i)=>
      `<option value="${i+1}">${local(r.slot).slice(0,16)} 정기 보고</option>`).join("")}</select></label>
    <div id="stockStats"></div>
    ${recipients?`<h3>카카오톡 개별 미리보기</h3><div id="stockStaff">${recipients.staff.map(u=>
      `<label><input type="checkbox" value="${u.id}" ${u.selected?"checked":""}>${escapeHTML(u.name)} #${u.id}</label>`).join("")}</div>
    <div class="staffLine"><span id="staffStatus" role="status"></span><button id="staffSave">직원 지정 저장</button></div>
    <div id="stockMessages"></div>`:""}
    <small>엑셀은 전체 창고 기준입니다. 현재 재고는 내려받는 시점에 다시 조회합니다. 실제 카카오톡 발송은 하지 않습니다.</small>`;
  const report=()=>reports[Number($("stockSlot").value)];
  const checked=()=>Array.from(body.querySelectorAll("input:checked"),el=>Number(el.value));
  function render(){
    const {summary:s,observed_at,filename}=report();
    const time=local(observed_at);
    const message=`${time} 기준 · 창고별 품목 ${s.total}건\n판매 불가 ${s.empty}건 · 보충 필요 ${s.low}건\n홀딩 만료 임박 ${s.soon}건 · 자동 해제 ${s.released}건`;
    $("stockStats").textContent=message;
    if(!recipients)return;
    const ids=checked();
    $("staffStatus").textContent=ids.length+"명 선택";
    $("stockMessages").replaceChildren();
    for(const u of recipients.staff.filter(user=>ids.includes(user.id))){
      const preview=document.createElement("p");
      preview.textContent=`${u.name} 님 · 소일브릿지 재고 보고\n${message}\n첨부 예정  ${filename||"전체 재고 엑셀"}`;
      $("stockMessages").append(preview);
    }
  }
  body.onchange=render;
  render();
  if(recipients)$("staffSave").onclick=async()=>{
    const staff=checked();
    lock(true);
    error.textContent="";
    try{
      const request=crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
      const saved=await api({op:"stock_recipients",actor,request,staff,version:recipients.version});
      recipients.version=saved.version;
      $("staffStatus").textContent=staff.length+"명 저장 완료 · 미발송";
    }catch(e){error.textContent=e.message;}
    finally{lock(false);}
  };
  download.onclick=async()=>{
    lock(true);
    error.textContent="";
    try{
      await downloadStockSheet({op:"stock_xlsx",actor,slot:report().slot||"now"});
    }catch(e){error.textContent=e.message;}
    finally{lock(false);}
  };
  lock(false);
}
