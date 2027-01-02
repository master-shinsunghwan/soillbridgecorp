import {audit,fileHistoryRows,existingPriceIssue,linkLineReview,linkComparison,linkSelectionError,fileLedgerReady,pricePartyMatch} from "../static/erp/balju.js";
import assert from "node:assert/strict";
import {orderRowSearch,holdRowSearch,transferRowSearch} from "../static/erp/stock.js";
{
  const match=(q,missing=false)=>transferRowSearch(q)({unlinked_transfer_in:missing},
    {warehouse:"본 창고",code:"PAN"},{warehouse:"지점"},["팬"]);
  assert.ok(match('기존창고:"본 창고" 이동창고：지점 품목코드:PAN 팬'));
  assert.ok(match('지점 "본 창고"'));
  for(const term of ["기존창고:지점","이동창고:","품목코드:PA","품목코드:pan"])assert.ok(!match(term));
  assert.ok(match('기존창고:"출고 미연결" 이동창고:"본 창고"',true));
  assert.ok(!match('기존창고:"본 창고"',true));
  console.log("PASS transfer lookup distinguishes source, destination and unmatched inbound rows");
}
{
  const order={party_id:"s",component_line:"UID-1",line_ref:"UID-1#2",balju_order:"SO-1"};
  const item={code:"PAN",warehouse:"본 창고"};
  const held=(q,patch={})=>holdRowSearch(q)({status:"approved",quantity:1000,remaining:3,...patch},item,"S10",["테스트"]);
  assert.ok(held('거래처코드:S10 품목코드:PAN 창고:"본 창고" 요청수량:1,000 확정잔량:3 테스트'));
  for(const q of ["거래처코드:S1","확정잔량:1000","품목코드:PA","요청수량:1,00","확정잔량:-3"])
    assert.ok(!held(q),q);
  assert.ok(held("확정잔량:0",{status:"pending"}));
  assert.ok(!held("확정잔량:0",{remaining:null}));
  const midnight={expires_at:"2026-12-31T15:00:00Z"};
  assert.ok(held("만료일:20270101 거래처코드:S10",midnight));
  assert.ok(held("만료일：2027-01-01",midnight));
  assert.ok(!held("만료일:20261231",midnight));
  assert.ok(held("만료일:20261231",{expires_at:"2026-12-31T14:59:59Z"}));
  assert.ok(!held("만료일:20270101",{expires_at:"2027-01-01T00:00:00"}));
  assert.ok(!held("만료일:20270101"));
  const match=q=>orderRowSearch(q,[{id:"s",code:"S1"},{id:"p",code:"P1"}])(order,item,{code:"KIT"},["예시 유통","프라이팬","SO-1"]);
  assert.ok(match('창고:"본 창고" 거래처코드:S1 주문행:UID-1 주문번호:SO-1 세트코드:KIT 예약행:UID-1#2 품목코드：PAN 유통 팬'));
  for(const q of ["주문번호:SO","거래처코드:s1","품목코드:KIT","세트코드:PAN","주문행:UID-1#2","예약행:UID-1","주문번호:","창고:본","예시 뚜껑"])
    assert.ok(!match(q),q);
  order.order_memo="출고 전\n포장 확인";
  assert.ok(match("포장 주문행:UID-1 출고"));
  assert.ok(!match("품목코드:포장"));
  const shipped={...order,last_shipped:"2026-12-23",quantity:5,shipped:5,returned:2};
  const onDay=(q,row)=>orderRowSearch(q)(row,item,null,[]);
  const scheduled={...shipped,created_at:"2026-12-21T15:00:00Z",ship_by:"2026-12-24"};
  assert.ok(onDay("예약등록일:20261222 출고요망일：2026-12-24 최근출고일:20261223",scheduled));
  for(const q of ["예약등록일:20261221","출고요망일:20261223","예약등록일:20261224","출고요망일:202612"])
    assert.ok(!onDay(q,scheduled),q);
  assert.ok(!onDay("출고요망일:20261223",shipped));
  const partialRow={...shipped,quantity:1010,shipped:7,remaining:2};
  assert.ok(onDay("주문행:UID-1 주문수량:1,010 출고수량：07 미출고:2 취소수량:1001 회수수량:2 반품잔량:5",partialRow));
  for(const q of ["미출고:-2","출고수량:7.0","반품잔량:7","주문수량:10,10","취소수량:1","주문수량:9007199254740992"])
    assert.ok(!onDay(q,partialRow),q);
  for(const bad of [shipped,{...partialRow,returned:8},{...partialRow,remaining:1010},{...partialRow,returned:null}])
    assert.ok(!onDay("회수수량:"+bad.returned,bad));
  assert.ok(onDay("최근출고일:20261223 전량출고일:2026-12-23",shipped));
  assert.ok(!onDay("전량출고일:20261223",{...shipped,shipped:4,remaining:0}));
  assert.ok(!onDay("최근출고일:202612",shipped));
  assert.ok(!onDay("최근출고일:20261223",{...order,ship_by:"2026-12-23"}));
  const dated=[order,shipped,{...order,last_shipped:"2027-01-02"}];
  sortOrderRows(dated,"lastShip","");
  assert.deepEqual(dated.map(row=>row.last_shipped),["2027-01-02","2026-12-23",undefined]);
  const names=new Map([[5,"기관 전용"]]);
  const classified=q=>orderRowSearch(q,[],names)({...order,order_category:5},item,null,[]);
  assert.ok(classified('주문분류:"기관 전용" 주문행:UID-1'));
  assert.ok(classified("기관 포장"));
  assert.ok(!classified("주문분류:기관"));
  assert.ok(!classified("주문분류:5"));
  assert.ok(orderRowSearch("주문행:U 예약행:U")({line_ref:"U"},item,null,[]));
  console.log("PASS order search separates original kit and reservation identities");
}
import {orderReturnLimit,reviewedOrderReturn} from "../static/erp/stock.js";
{
  const request={order:"o",stock:"s"};
  const row={id:"o",stock_id:"s",shipped:10,returned:7,available:87};
  assert.equal(reviewedOrderReturn([{...row,id:"other",returned:1},row],request),row);
  assert.equal(orderReturnLimit(reviewedOrderReturn([row],request)),3);
  assert.equal(orderReturnLimit(reviewedOrderReturn([{...row,returned:10}],request)),0);
  for(const rows of [null,[],[row,row],[{...row,id:"other"}],[{...row,stock_id:"wrong"}],
      [{...row,returned:11}],[{...row,returned:-1}],[{...row,shipped:"10"}],[{...row,returned:1.5}]])
    assert.equal(reviewedOrderReturn(rows,request),null);
  const source={...row,party_id:"p",line_ref:"L",balju_order:"B",component_line:"C"};
  assert.equal(reviewedOrderReturn([source],request,{...source,returned:2}),source);
  for(const key of ["party_id","line_ref","balju_order","component_id","component_line","component_parent"])
    assert.equal(reviewedOrderReturn([{...source,[key]:"other"}],request,source),null);
  console.log("PASS rejected stock returns require exactly the same order row and stock with valid quantities");
}
{
  const row={quantity:14,remaining:4,shipped:10,returned:2,available:87};
  assert.equal(orderReturnLimit(row),8);
  assert.equal(orderReturnLimit({...row,available:0}),8);
  assert.equal(orderReturnLimit({...row,shipped:2}),0);
  assert.equal(orderReturnLimit({...row,shipped:1}),0);
  assert.equal(orderReturnLimit({...row,shipped:0,returned:0}),0);
  console.log("PASS returns use the order line shipment less prior returns, independent of stock and open reservations");
}
import {candidateStock,setBalance,reviewedSetBalance,setEntries,orderVouchers,voucherReview,journalVoucherReview,sortVoucherReview,voucherAmounts,registeredOrderDay,shippingState,orderMatches,movementPostingTone,orderStatus,orderStateMarkup,sortOrderRows,copyOrderPlan} from "../static/erp/stock.js";

{
  const order={id:"o",party_id:"S",line_ref:"L",balju_order:"SO"};
  const move={reservation_id:"o",party_id:"S",sku_id:"pan",operation:"ship",action_id:"m",line_ref:"L"};
  const bill={id:"b",kind:"sale",state:"posted",party_id:"S",sku_id:"pan",movement_id:"m",gross:4400,tax:400,quantity:2,price:2000};
  const row={order,move,linked:[bill],recover:[],imported:[]};
  const [sale]=voucherAmounts(row);
  assert.equal(sale.source,"매출");
  assert.equal(sale.supply,4000);
  assert.equal(sale.entry,bill);
  const imported={...bill,movement_id:null,balju_order:"SO",balju_line:"L",state:"draft"};
  const preview=(entry,overrides={})=>voucherAmounts({...row,linked:[],imported:[entry],...overrides})[0];
  assert.equal(preview(imported).source,"발주모아 매출");
  assert.equal(preview(imported).entry,imported);
  assert.equal(preview(imported,{move:{...move,line_ref:"different"}}).entry,undefined);
  for(const other of [{sku_id:"lid"},{party_id:"X"},{balju_order:"Z"},{balju_line:"Z"},{reversal_id:"v"},{state:"discarded"}]){
    assert.equal(preview({...imported,...other}).entry,undefined);
  }
  assert.equal(preview(imported,{order:{...order,component_line:"L"}}).entry,undefined);
  const credit={...bill,id:"c",kind:"sale_return",movement_id:"r",quantity:1,gross:2200,tax:200};
  const recovered={...row,move:{...move,operation:"return",action_id:"r"},linked:[credit],recover:[bill]};
  assert.deepEqual(voucherAmounts(recovered).map(a=>[a.source,a.supply]),[["반입",2000],["원매출",4000]]);
  assert.equal(voucherAmounts({...row,linked:[credit]})[0].entry,undefined);
  assert.equal(voucherAmounts({...row,linked:[]}).length,0);
  console.log("PASS picker keeps recoveries distinct from original sales and hides ambiguous or component-level import amounts");
}

{
  const row=(index,n,qty,free)=>({index,order:{party:"동일업체",line_ref:"SB-"+n},partyCode:"S"+n,stock:{name:"팬 "+n},
    move:{quantity:qty,created_at:"2026-12-"+(n+10)+"T00:00:00Z"},free});
  const rows=[row(0,10,2,0),row(1,2,12,10),row(2,1,2,2)];
  const ids=key=>sortVoucherReview(rows,key).map(x=>x.index);
  for(const key of ["party","item","date","line"]){
    assert.deepEqual(ids(key+":asc"),[2,1,0]);
    assert.deepEqual(ids(key+":desc"),[0,1,2]);
  }
  assert.deepEqual(ids("quantity:desc"),[1,0,2]);
  assert.deepEqual(ids("free:asc"),[0,2,1]);
  assert.deepEqual(ids("free:desc"),[1,2,0]);
  for(const invalid of ["","__proto__:asc","free:invalid","date:desc:desc",null])assert.deepEqual(ids(invalid),[0,1,2]);
  assert.deepEqual(rows.map(x=>x.index),[0,1,2]);
  console.log("PASS document picker sort preserves original movement indexes, numeric quantities and tied rows");
}

{
  const common={component_id:"set",component_parent:"kit",component_lots:3,component_line:"A",remaining:0,returned:1};
  const orders=[{...common,stock_id:"pan",quantity:9,shipped:9},{...common,stock_id:"lid",quantity:3,shipped:2}];
  const stock=["pan","lid","kit","box"].map(id=>({id,warehouse:"본창고"}));
  const recipe={version:"new",parts:[{stock:"lid",qty:1},{stock:"pan",qty:3}]};
  const db={orders,stock,componentRecipes:{kit:recipe}};
  const same=copyOrderPlan(db,orders[1]);
  assert.equal(same.changed,false);
  assert.equal(same.product.id,"kit");
  assert.equal(same.lots,3);
  assert.equal(same.line,"A");
  recipe.parts=[{stock:"pan",qty:1},{stock:"box",qty:2}];
  const updated=copyOrderPlan(db,orders[0]);
  assert.equal(updated.changed,true);
  assert.deepEqual(updated.parts.map(r=>[r.item.id,r.before,r.now]),[["pan",3,1],["box",0,2],["lid",1,0]]);
  assert.ok(copyOrderPlan(db,{stock_id:"kit",quantity:1}).error);
  recipe.parts=[];
  assert.ok(copyOrderPlan(db,orders[0]).error);
  const plain=copyOrderPlan(db,{stock_id:"pan",quantity:2,remaining:0,hold_id:"old",balju_order:"old"});
  assert.equal(plain.lots,2);
  assert.equal(plain.kit,false);
  assert.equal(plain.hold_id,undefined);
  assert.equal(plain.balju_order,undefined);
  console.log("PASS order copies use original lots, compare changed recipes and reject removed or reclassified kits");
}

import {saleOrderRows} from "../static/erp/stock.js";
{
  const party={id:"sale",name:"거래처",code:"S",trade_side:"sale"};
  const order={id:"order",party_id:"sale",stock_id:"stock",line_ref:"L-1",quantity:5,shipped:3,remaining:2,returned:0};
  const move={operation:"ship",action_id:"shipped",reservation_id:"order",quantity:3,sku_id:"item",
    moved_on:"2026-12-01",line_ref:"L-1",party_id:"sale"};
  const entry={id:"draft",kind:"sale",movement_id:move.action_id,reference:"S-1",
    state:"draft",quantity:3,sku_id:"item",party_id:"sale",gross:3000};
  const db={permissions:["erp_view","erp_finance_view","erp_finance_write"],
    parties:[party,{...party,id:"purchase",code:"P",trade_side:"purchase"},{...party,id:"other",code:"S2"}],
    stock:[{id:"stock",code:"A",warehouse:"본창고"}],
    finance:{products:[{id:"item",code:"A",name:"팬",unit:"개"}],entries:[]},
    orders:[order,{...order,party_id:"other",id:"second"},{...order,party_id:"purchase",id:"buy"}],fulfilment:[move]};
  const rows=(change={},entryRows=[],moves=[move])=>saleOrderRows({...db,orders:[{...order,...change}],
    finance:{...db.finance,entries:entryRows},fulfilment:moves},"sale")[0];
  const ready=(...args)=>rows(...args).events[0]?.loadable;
  const tagged=saleOrderRows({...db,orders:[{...order,order_category:3}],
    orderCategories:{rows:[{code:3,name:"기관 전용",memo:"분류비고 비공개"}]}},"sale")[0];
  assert.ok(tagged.search.includes("기관 전용"));
  assert.ok(!tagged.search.includes("분류비고 비공개"));
  assert.equal(saleOrderRows(db,"sale").length,1);
  assert.equal(saleOrderRows(db,"purchase").length,0);
  assert.equal(saleOrderRows(db,"sale","wrong").length,0);
  assert.equal(saleOrderRows({...db,permissions:["erp_finance_view"]},"sale").length,0);
  assert.equal(saleOrderRows({...db,permissions:["erp_finance_view","erp_view"]},"sale")[0].events[0].loadable,false);
  assert.equal(ready(),true);
  assert.equal(ready({component_id:"kit",component_line:"SET"}),false);
  assert.equal(ready({balju_order:"BM"}),false);
  assert.equal(ready({returned:1}),false);
  const back={...move,operation:"return",action_id:"back"};
  const ret={...entry,kind:"sale_return",movement_id:"back",quantity:1};
  const free=entries=>rows({returned:3},entries,[back]).events[0].recoveryFree;
  assert.equal(free([]),3);
  assert.equal(free([ret]),2);
  assert.equal(free([{...ret,state:"posted",quantity:3}]),0);
  assert.equal(free([{...ret,state:"posted",reversal_id:"reversed"}]),3);
  assert.equal(free([{...ret,party_id:"other"}]),null);
  assert.equal(free([{...ret,quantity:4}]),null);
  const recoverySplit=entries=>{
    const event=rows({returned:3},entries,[back]).events[0];
    return [event.recoveryPosted,event.recoveryDraft,event.recoveryFree];
  };
  const confirmed={...ret,id:"confirmed",state:"posted"};
  assert.deepEqual(recoverySplit([ret,confirmed]),[1,1,1]);
  assert.deepEqual(recoverySplit([ret,{...confirmed,reversal_id:"rev"}]),[0,1,2]);
  assert.deepEqual(recoverySplit([{...ret,state:"discarded"},confirmed]),[1,0,2]);
  assert.deepEqual(recoverySplit([{...ret,quantity:-1},confirmed]),[null,null,null]);
  for(const mismatch of [{party_id:"other"},{sku_id:"other"},{kind:"purchase_return"}]){
    const review=rows({returned:3},[confirmed,{...ret,...mismatch,reference:"PRIVATE-X"}],[back]);
    assert.match(review.events[0].recoveryIssue,/거래처/);
    assert.deepEqual(review.events[0].bills,[confirmed]);
    assert.ok(!review.search.join(" ").includes("PRIVATE-X"));
    assert.equal(review.events[0].loadable,false);
  }
  assert.match(rows({returned:3},[{...ret,quantity:4}],[back]).events[0].recoveryIssue,/수량/);
  assert.equal(rows({returned:3},[confirmed],[back]).events[0].recoveryIssue,"");
  console.log("PASS recovery review distinguishes invalid quantities and hides foreign references");
  console.log("PASS recovery draft and posted quantities follow cancellation without reallocating stock");
  console.log("PASS recovery allocations exclude canceled returns and suppress conflicting quantities");
  assert.equal(ready({},[entry]),false);
  const fields=rows({},[{...entry,memo:"추가 배송"}]).search;
  assert.ok(fields.includes("개")&&fields.includes("추가 배송"));
  for(const change of [{party_id:"other"},{sku_id:"other"},{state:"discarded"}])
    assert.ok(!rows({},[{...entry,memo:"제외",...change}]).search.includes("제외"));
  assert.equal(ready({},[{...entry,state:"posted"}]),false);
  assert.equal(ready({},[{...entry,state:"discarded"}]),true);
  assert.equal(ready({},[{...entry,state:"posted",reversal_id:"reverse"}]),true);
  assert.equal(rows({},[],[]).events.length,0);
  for(const conflict of [{party_id:"purchase"},{sku_id:"other"},{line_ref:"other"},{reservation_id:"other"}])
    assert.equal(rows({},[],[{...move,...conflict}]).events.length,0);
  const imported={...entry,movement_id:null,balju_line:"L-1",balju_order:"BM"};
  const review=changes=>orderVouchers({...db,finance:{...db.finance,entries:[{...imported,...changes}]}},
    {...order,balju_order:"BM"})[0];
  assert.deepEqual(review({}).imported,[imported]);
  for(const changes of [{party_id:"other"},{sku_id:"other"},{balju_order:"other"},{sku_id:null}]){
    const candidate=review(changes);
    assert.equal(candidate.status,"check");
    assert.deepEqual(candidate.imported,[]);
    assert.equal(candidate.sourceConflict,true);
    assert.deepEqual(voucherAmounts(candidate),[]);
  }
  assert.equal(review({balju_line:"L-2"}).status,"sale");
  assert.equal(review({state:"discarded"}).status,"sale");
  assert.equal(review({reversal_id:"void"}).status,"sale");
  console.log("PASS a reused feed line with the wrong order, party or item cannot open a bill or prompt a second sale");
  const split=rows({balju_order:"BM"},[imported],[move,{...move,quantity:2,action_id:"next"}]);
  assert.deepEqual(split.imported,[imported]);
  assert.equal(split.events.length,2);
  assert.deepEqual(split.events.flatMap(e=>e.bills),[]);
  assert.deepEqual(rows({balju_order:"BM"},[imported],[]).imported,[imported]);
  for(const change of [{balju_order:"other"},{balju_line:"other"},{party_id:"other"},{sku_id:"other"},
      {reversal_id:"r"},{state:"discarded"},{kind:"purchase"}])
    assert.deepEqual(rows({balju_order:"BM"},[{...imported,...change}]).imported,[]);
  assert.deepEqual(rows({component_line:"L-1",balju_order:"BM"},[imported]).imported,[]);
  assert.equal(rows({balju_order:"BM"},[{...imported,movement_id:move.action_id}]).events[0].bills.length,1);
  assert.ok(rows({},[entry]).search.includes("S-1"));
  assert.ok(rows({},[{...entry,trade_date:"2026-12-09"}]).search.includes("2026-12-09"));
  assert.ok(rows({balju_order:"BM"},[{...imported,trade_date:"2026-12-07"}],[]).search.includes("2026-12-07"));
  console.log("PASS manual sale lookup separates party and product identities, untouched shipments, drafts, recoveries and kit/import references");
}
{
  const base={component_id:"set",component_line:"UID",component_lots:3,component_parent:"kit",
    component_count:2,balju_order:"SO",party_id:"S1"};
  const pan={...base,id:"o1",line_ref:"UID",stock_id:"pan",component_per:3,quantity:9,shipped:6,remaining:2,returned:3};
  const lid={...base,id:"o2",line_ref:"UID#2",stock_id:"lid",component_per:1,quantity:3,shipped:2,remaining:1,returned:1};
  const stock=["pan","lid","kit"].map(id=>({id,code:id.toUpperCase(),warehouse:"본창고"}));
  const products=stock.map(s=>({id:s.code,code:s.code,name:s.code,unit:"개"}));
  const db={permissions:["erp_view","erp_finance_view","erp_finance_write"],stock,
    parties:[{id:"S1",trade_side:"sale"},{id:"other",trade_side:"sale"}],
    finance:{products,entries:[]},orders:[lid,pan],componentRecipes:{kit:{parts:[{stock:"pan",qty:9}]}},
    fulfilment:[{operation:"ship",action_id:"act",reservation_id:"o1",quantity:6,sku_id:"PAN",
      moved_on:"2026-12-01",line_ref:"UID",party_id:"S1"}]};
  const select=(orders,sku="")=>saleOrderRows({...db,orders},"S1",sku);
  const notes=select([{...pan,order_memo:"포장\n재확인"},{...lid,order_memo:"별도"}]);
  assert.equal(notes.length,2);
  for(const row of notes){
    assert.ok(row.search.includes(row.order.order_memo));
    assert.ok(!row.search.includes(row.order.order_memo==="별도"?"포장\n재확인":"별도"));
  }
  {
    const orders=[{...pan,remaining:3,returned:0,component_version:"A"},{...lid,returned:0,component_version:"A"}];
    const before={...db,actor:7,permissions:["erp_view","erp_manage"],orders};
    const next=orders.map(r=>({...r,component_version:"B",returned:r===orders[0]?1:0})).reverse();
    const check=(rows,patch={})=>reviewedSetBalance(before,orders[0],{...before,orders:rows,...patch});
    assert.equal(setBalance(orders,orders[0]).back,2);
    const updated=check(next);
    assert.equal(updated.selected,next[1]);
    assert.equal(updated.plan.back,1);
    assert.equal(updated.plan.open,1);
    assert.equal(check([next[0],{...next[1],returned:4}]).plan.back,0);
    assert.equal(check([next[0],{...next[1],remaining:2}]).plan.open,0);
    for(const change of [{id:"other"},{id:"o1"},{component_version:"A"},{component_parent:"other"},
        {line_ref:"UID"},{stock_id:"pan"},{component_id:"other"},{party_id:"other"},{component_count:1},
        {component_per:3},{component_lots:1},{quantity:9},{remaining:2},{returned:-1},{returned:3},
        {component_line:"changed"},{balju_order:"changed"},{shipped:0.5}]){
      assert.equal(check([{...next[0],...change},next[1]]),null,JSON.stringify(change));
    }
    for(const rows of [[next[1]],[...next,next[0]],orders,[]])assert.equal(check(rows),null);
    for(const patch of [{actor:8},{permissions:["erp_view"]},{permissions:["erp_manage"]},
        {stock:stock.slice(1)},{stock:stock.map(s=>s.id==="lid"?{...s,warehouse:"other"}:s)}]){
      assert.equal(check(next,patch),null);
    }
    assert.equal(reviewedSetBalance(before,orders[0],null),null);
    console.log("PASS conflict review uses every original kit reservation and rejects changed identity or incomplete balances");
  }
  assert.deepEqual(select([lid,pan],"KIT").map(r=>r.sku.code),["LID","PAN"]);
  const [row]=select([lid,pan],"PAN");
  assert.deepEqual(row.composition,{per:3,lots:3,open:0,back:1});
  assert.equal(row.events[0].loadable,false);
  assert.equal(select([lid,pan],"LID")[0].composition.per,1);
  for(const changed of [{remaining:-1},{returned:3},{shipped:3},{component_count:3},{component_lots:2},
      {component_parent:"pan"},{component_per:4},{component_line:"other"},{balju_order:"SO2"},
      {party_id:"other"},{component_id:"other"},{component_per:null},{stock_id:"pan"}]){
    const invalid=[pan,{...lid,...changed}];
    assert.equal(select(invalid)[0].composition,null);
    assert.equal(select(invalid,"KIT").length,0);
    assert.equal(select(invalid)[0].events[0].loadable,false);
  }
  assert.equal(select([pan])[0].composition,null);
  assert.equal(select([{...pan,component_lots:1,component_count:1,component_per:9}])[0].composition.per,9);
  console.log("PASS kit composition uses the full verified order before SKU filtering and rejects inconsistent siblings");
  const bill={id:"invoice",kind:"sale",state:"posted",party_id:"S1",sku_id:"KIT",reference:"BILL-1",
    balju_line:"UID",balju_order:"SO",quantity:3,gross:24000};
  const review=entries=>saleOrderRows({...db,finance:{products,entries}},"S1","KIT");
  const related=review([bill]);
  assert.equal(related.length,2);
  assert.ok(related.every(r=>r.search.includes("BILL-1")&&r.imported.length===0));
  assert.equal(related[0].setSale,related[1].setSale);
  assert.deepEqual(related[0].setSale.bills,[bill]);
  assert.ok(related[1].events.every(e=>!e.loadable&&e.bills.length===0));
  for(const changes of [{party_id:"other"},{sku_id:"PAN"},{balju_order:"SO2"},{balju_line:"UID#2"},
    {movement_id:"wrong"},{reversal_id:"r"},{state:"discarded"},{kind:"purchase"}]){
    assert.ok(review([{...bill,...changes}]).every(r=>!r.setSale&&!r.search.includes("BILL-1")));
  }
  assert.ok(review([bill,{...bill,id:"ambiguous"}]).every(r=>!r.setSale&&!r.search.includes("BILL-1")));
  console.log("PASS only a unique matching parent sale can be opened, never a per-component charge");
  const one={...bill,quantity:1,gross:8000,balju_link:"group"};
  const two={...bill,id:"second",reference:"BILL-2",quantity:2,gross:16000,balju_link:"group"};
  const [a,b]=review([one,two]);
  assert.equal(a.setSale,b.setSale);
  assert.deepEqual(a.setSale.bills,[one,two]);
  assert.equal(a.setSale.quantity,3);
  assert.equal(a.setSale.gross,24000n);
  assert.ok(a.search.includes("BILL-2")&&b.search.includes("BILL-1"));
  const [searched]=review([{...one,trade_date:"2026-12-19"},{...two,trade_date:"2026-12-20"}]);
  assert.ok(searched.search.includes("2026-12-19")&&searched.search.includes("2026-12-20"));
  for(const change of [{state:"draft"},{state:"discarded"},{party_id:"other"},{id:one.id},{gross:-10},
    {movement_id:"wrong"},{sku_id:"PAN"},{kind:"purchase"},{balju_order:"SO2"},{balju_line:"UID#2"},
    {balju_link:"other"},{balju_link:null},{reversal_id:"R"}]){
    const rows=review([one,{...two,...change}]);
    assert.ok(rows.every(r=>!r.setSale&&!r.search.includes("BILL-1")&&!r.search.includes("BILL-2")));
  }
  console.log("PASS one verified group of split bills is reconciled as a whole, without partial disclosure");
}

{
  const orders=[{id:"one",line_ref:"A"},{id:"two",line_ref:"B",component_line:"set",balju_order:"SO",party_id:"seller",component_parent:"kit"}];
  const move=(id,op="ship",order="one")=>({action_id:id,reservation_id:order,operation:op,quantity:4,created_at:"2026-12-01",
    party_id:"seller",sku_id:"part",line_ref:order==="two"?"B":"A"});
  const db={permissions:["erp_view","erp_finance_view"],stock:[{id:"kit",code:"KIT"}],
    finance:{products:[{code:"KIT",id:"parent"}],entries:[
    {id:"one-sale",movement_id:"s",kind:"sale",state:"posted",quantity:4},
    {id:"d",movement_id:"d",kind:"sale",state:"draft",quantity:4},
    {id:"half",movement_id:"r",kind:"sale_return",state:"draft",quantity:2,target_id:"one-sale"},
    {id:"old",movement_id:"u",kind:"sale",state:"posted",quantity:4,reversal_id:"v"},
    {id:"feed",balju_line:"set",kind:"sale",state:"posted",quantity:1,balju_order:"SO",party_id:"seller",sku_id:"parent"}
  ]},fulfilment:[move("s"),move("d"),move("r","return"),move("u"),move("t","ship","two"),move("x","return","two")]};
  const list=voucherReview(db,orders);
  assert.deepEqual(list.map(v=>v.status),["posted","draft","return","sale","imported","check"]);
  assert.equal(list[2].free,2);
  assert.deepEqual(list[2].recover.map(e=>e.id),["one-sale"]);
  assert.deepEqual(list[5].recover,[]);
  assert.equal(voucherReview(db,[orders[1]]).length,2);
  assert.equal(voucherReview({...db,permissions:["erp_view"]},orders),null);
  assert.deepEqual(voucherReview(db,[]),[]);
  const journal={...db,orders,fulfilment:db.fulfilment.map((m,i)=>({...m,moved_on:i<2?"2026-12-01":"2026-12-03"}))};
  const period={from:"2026-12-03",to:"2026-12-03"};
  const scoped=journalVoucherReview(journal,period);
  assert.deepEqual(scoped.map(x=>x.status),["return","sale","imported","check"]);
  assert.deepEqual(scoped[0].recover.map(e=>e.id),["one-sale"]);
  assert.equal(scoped[0].free,2);
  assert.equal(scoped[2].imported[0].id,"feed");
  assert.equal(voucherAmounts(scoped[2])[0].entry,undefined);
  assert.equal(voucherReview({...db,stock:[]},orders)[4].status,"check");
  assert.equal(voucherReview({...db,finance:{...db.finance,products:[{code:"KIT",id:"part"}]}},orders)[4].status,"check");
  assert.equal(journalVoucherReview(journal,{to:"2026-12-02"}).length,2);
  assert.equal(journalVoucherReview(journal,{from:"2026-12-04"}).length,0);
  assert.equal(journalVoucherReview(journal,{}).length,6);
  for(const permissions of [["erp_view"],["erp_finance_view"],[]]){
    assert.equal(journalVoucherReview({...journal,permissions},period),null);
  }
  assert.equal(journalVoucherReview({...journal,orders:null},period),null);
  console.log("PASS journal loads fulfilments by movement day, retaining earlier sales and imported line checks");
  console.log("PASS multi-order voucher review separates each return, assigned drafts and imported set sales");
}

{
  const row={quantity:7,remaining:2,shipped:4,returned:1,ship_by:"2027-02-01"};
  const filters=["open","received","partial","shipped","returned","cancelled","today","late"];
  assert.deepEqual(filters.filter(f=>orderMatches(row,f,"2027-02-01")),["open","partial","returned","cancelled","today"]);
  for(const [operation,end] of [["post","확정"],["reverse","취소"]]){
    for(const [type,tone] of [["매출","sale"],["매입","purchase"],["반입","return"],["반출","return"]]){
      assert.equal(movementPostingTone({operation,note:type+" "+end}),tone);
    }
  }
  assert.equal(movementPostingTone({operation:"receive",note:"매출 확정"}),"");
  assert.equal(movementPostingTone({operation:"post",note:"매입 취소"}),"");
  assert.equal(orderStatus(row),"부분 출고 · 취소 포함 · 반품 포함");
  assert.equal(orderStatus({...row,shipped:0,remaining:0,returned:0}),"취소");
  const markup=orderStateMarkup(orderStatus(row),String);
  assert.equal(markup.replace(/<[^>]*>/g,""),orderStatus(row));
  assert.deepEqual([...markup.matchAll(/data-order-tone="(\w+)"/g)].map(m=>m[1]),["partial","cancelled","returned"]);
  assert.equal(orderStateMarkup("<기타>",s=>s.replace("<","&lt;").replace(">","&gt;")),"&lt;기타&gt;");
  assert.equal(orderMatches({...row,remaining:0,shipped:7},"shipped"),true);
  const rows=[{line_ref:"A10",party:"가",party_id:"p",ship_by:""},{line_ref:"A2",party:"나",party_id:"s",ship_by:"2027-01-01"}];
  for(const [sort,filter,first] of [["line","","A2"],["party","","A10"],["","open","A2"],["oldest","","A10"],["due","","A2"]]){
    sortOrderRows(rows,sort,filter);
    assert.equal(rows[0].line_ref,first);
  }
  console.log("PASS cumulative order events, mixed return and cancellation, numeric line and due-date sorting");
}

{
  assert.equal(registeredOrderDay("2026-12-31T15:00:00Z"),"2027-01-01");
  assert.equal(registeredOrderDay("2026-12-31T23:59:59+09:00"),"2026-12-31");
  for(const raw of [undefined,null,"","2026-12-31","2026-12-31T23:10:00","badZ"])assert.equal(registeredOrderDay(raw),"");
  const state=(ship_by,remaining=1)=>shippingState({ship_by,remaining},"2027-01-01");
  assert.deepEqual([state("2026-12-31"),state("2027-01-01"),state("2027-01-02"),state(""),state("2026-12-31",0)],
    ["late","today","upcoming","unset","closed"]);
  console.log("PASS requested shipping dates across year boundary, open and closed rows");
}

{
  const order={id:"line2",component_line:"set",line_ref:"set#2",balju_order:"O1",party_id:"s",component_parent:"kit"};
  const move=(action_id,operation,created_at)=>({action_id,operation,created_at,reservation_id:"line2",quantity:3,
    party_id:"s",sku_id:"part",line_ref:"set#2"});
  const posted={id:"sale1",kind:"sale",movement_id:"s",state:"posted",quantity:3};
  const later={...posted,id:"sale2",movement_id:"later"};
  const credit={target_id:"sale1",kind:"sale_return",movement_id:"r",state:"draft",quantity:2};
  const feed={id:"feed",kind:"sale",balju_line:"set",state:"draft",quantity:1,party_id:"s",sku_id:"kit-id",balju_order:"O1"};
  const db={permissions:["erp_finance_view"],stock:[{id:"kit",code:"K"}],finance:{products:[{code:"K",id:"kit-id"}],entries:[posted,later,credit,feed,
    {...feed,id:"discarded",state:"discarded"},{...feed,id:"gone",reversal_id:"v"}]},
    fulfilment:[move("s","ship","2026-01-01"),move("r","return","2026-01-02"),
      move("later","ship","2026-01-03"),move("unbilled","ship","2026-01-04")]};
  const reviewed=orderVouchers(db,order);
  assert.equal(reviewed[1].free,1);
  assert.deepEqual(reviewed[1].recover,[posted]);
  assert.deepEqual(reviewed[3].imported,[feed]);
  assert.deepEqual(orderVouchers(db,{...order,balju_order:null})[3].imported,[]);
  assert.equal(orderVouchers({...db,permissions:["erp_view"]},order),null);
  credit.quantity=3;
  assert.deepEqual(orderVouchers(db,order)[1].recover,[]);
  console.log("PASS existing set sales, split recoveries, draft usage, dates and financial access");
}

{
  const order={component_id:"x",component_lots:4,quantity:8,remaining:4,shipped:4,returned:0};
  const second={...order,quantity:12,remaining:5,shipped:7,returned:2};
  const plan=setBalance([order,second,{...order,component_id:"other",remaining:0}],order);
  assert.equal(plan.open,1);
  assert.equal(plan.back,1);
  assert.deepEqual(plan.parts.map(r=>r.per),[2,3]);
  assert.equal(setBalance([order,{...second,quantity:11}],order),null);
  console.log("PASS partial component movements cap whole-set shipping and returns at the limiting item");
  const data={permissions:["erp_view","erp_finance_view"],fulfilment:[
    {reservation_id:"r",action_id:"s",operation:"ship"},{reservation_id:"r",action_id:"c",operation:"return"},
    {reservation_id:"other",action_id:"x",operation:"ship"}],finance:{entries:[
      {kind:"sale",state:"posted",movement_id:"s"},{kind:"sale_return",state:"draft",movement_id:"c"},
      {kind:"sale",state:"draft",movement_id:"x"},{kind:"sale",state:"posted",movement_id:"s",reversal_id:"y"},
      {kind:"sale_return",state:"discarded",movement_id:"c"}]}};
  const grouped={parts:[{row:{id:"r"}}]};
  assert.deepEqual(setEntries(data,grouped).map(x=>x.entry.kind),["sale","sale_return"]);
  assert.deepEqual(setEntries({...data,permissions:["erp_view"]},grouped),[]);
  console.log("PASS linked sales and credits scoped to set, permissions and live documents");
}

{
  const stock=[{id:"k",code:"SET",warehouse:"서울",available:0},{id:"a",code:"A",warehouse:"서울",available:10},
    {id:"b",code:"B",warehouse:"서울",available:-2},{id:"c",code:"A",warehouse:"부산",available:99}];
  const db={stock,orders:[{line_ref:"old"}],componentRecipes:{k:{parts:[{stock:"a",qty:3},{stock:"b",qty:1}]}}};
  const row=(id,code,qty,extra={})=>({eligible:true,matched:true,order_num_id:id,mg_code:code,qty,...extra});
  const kit=row("1","set",3),single=row("2","A",2),old=row("old","A",4),excluded=row("4","A",5,{eligible:false});
  const rows=[kit,single,old,excluded];
  const plan=candidateStock(rows,db,"서울");
  assert.deepEqual(plan.get(kit).items.map(p=>[p.need,p.total,p.short]),[[9n,11n,1n],[3n,3n,3n]]);
  assert.equal(plan.get(single).items[0].short,1n);
  assert.ok(plan.get(old).reason);
  assert.ok(!plan.has(excluded));
  assert.equal(stock[1].available,10);
  assert.equal(candidateStock(rows,db,"부산").get(single).items[0].total,2n);
  console.log("PASS read-only shared component demand, shortages, warehouse isolation and prior reservations");
  const unknown=row("X","SET",1,{opt_code:"unknown"}),both=row("Y","SET",1,{opt_code:"A"});
  const bad=[unknown,both,row("Z","SET",0),row("Q","A",2,{matched:false}),single,{...single}];
  const review=candidateStock(bad,db,"서울");
  for(const r of bad)assert.ok(review.get(r).reason);
  assert.ok(candidateStock([both],db,"부산").get(both).reason);
  const missing=row(undefined,"A",2);
  assert.ok(candidateStock([missing],db,"서울").get(missing).reason);
  const byOption=row("A1","MODEL",2,{opt_code:"set"});
  assert.ok(candidateStock([byOption],db,"서울").get(byOption).set);
  console.log("PASS option matching, ambiguous codes, repeated identifiers and invalid candidate checks");
}

const entry={id:"e",party_id:"p",kind:"sale",balju_order:"o",balju_line:"1",quantity:2,gross:20000,reference:"S"};
const credit={id:"c",party_id:"p",target_id:"e",kind:"sale_return",quantity:1,gross:10000,reference:"R"};
const db={finance:{entries:[entry,credit],activity:["e","c"].map(id=>({id,effective_on:"2026-02-02",factor:1}))}};
const item={row:3,event:"매출",uid:"1",order:"o",qty:2,goods:20000,total:23500,shipping:3500,issues:[]};
const refund={...item,row:4,event:"반품/취소",qty:-1,goods:-10000,total:-10000,shipping:0};
const report={side:"sale",start:"2026-02-01",end:"2026-02-28",items:[item,refund],goods:10000,issues:[]};
{
  const data=[],activity=[];
  for(const [i,fee] of [3100,3900].entries()){
    const key="parcel-"+i;
    data.push({...entry,id:"s"+i,balju_order:"order-"+i,balju_line:"uid-"+i,booking_batch:"b",freight_key:key},
      {...entry,id:"f"+i,balju_order:null,balju_line:null,cost_type:"shipping",reference:key,gross:fee,
        booking_batch:"b",freight_key:key});
  }
  for(const {id} of data)activity.push({id,effective_on:"2026-02-02",factor:1});
  const source={...report,shipping:7000,goods:40000,
    items:[3900,3100].map((shipping,i)=>({...item,uid:"uid-"+i,order:"order-"+i,shipping,total:20000+shipping}))};
  const check=()=>audit(source,{finance:{entries:data,activity}},"p");
  assert.equal(check().shippingDiff,0n);
  assert.deepEqual(check().freightDifferences.map(r=>r.diff),[800n,-800n]);
  source.items[0].shipping=3100;
  source.items[1].shipping=3900;
  assert.deepEqual(check().freightDifferences,[]);
  data.push({...credit,id:"back",target_id:"f1",gross:900});
  activity.push({id:"back",effective_on:"2026-02-03",factor:1});
  assert.deepEqual(check().freightDifferences.map(r=>r.diff),[900n]);
  activity.push({id:"back",effective_on:"2026-02-04",factor:-1});
  assert.deepEqual(check().freightDifferences,[]);
  console.log("PASS shipment audit detects offsetting fees and uses original charges for returns and reversals");
  data[0].original_booking={fee:3100};
  data[0].reviewed_freight=3200;
  activity.splice(activity.findIndex(e=>e.id==="f0"),1);
  source.items[0].shipping=0;
  assert.deepEqual(check().freightDifferences,[]);
  assert.deepEqual(check().missingFreight,[{order:"order-0",reviewed:3200}]);
  data[0].reviewed_freight=0;
  assert.deepEqual(check().missingFreight,[]);
  data[0].reviewed_freight=3200;
  activity.push({id:"s0",effective_on:"2026-02-04",factor:-1});
  assert.deepEqual(check().missingFreight,[]);
  console.log("PASS missing approved freight when both totals are zero excludes free or reversed goods");
  data.push({...credit,id:"restore",target_id:"s0"});
  activity.push({id:"restore",effective_on:"2026-02-04",factor:1},
    {id:"restore",effective_on:"2026-02-05",factor:-1});
  source.start="2026-02-05";
  assert.deepEqual(check().missingFreight,[]);
  console.log("PASS a prior-period item return reversal cannot generate a new freight obligation");
}
{
  // A reversed shipping voucher is not proof of billing. A valid freight
  // credit, including a full refund, must not demand a second charge.
  const product={...entry,booking_batch:"batch",freight_key:"K",original_booking:{fee:3100},reviewed_freight:3100};
  const shipping={...product,id:"ship",cost_type:"shipping",balju_order:null,balju_line:null,
    original_booking:null,reference:"K",quantity:1,gross:3100};
  const adjustment={...credit,id:"discount",target_id:"ship",gross:3100};
  const current={...report,goods:20000,shipping:0,items:[{...item,shipping:0,total:20000}]};
  const event=(id,factor=1,effective_on="2026-02-02")=>({id,factor,effective_on});
  const check=(extra,fee=shipping,goods=product)=>audit(current,{finance:{
    entries:[goods,fee,adjustment],activity:[event("e"),event("ship"),...extra]}},"p");
  const missing=[{order:"o",reviewed:3100}];
  const cancelled=check([event("ship",-1)]);
  assert.equal(cancelled.shippingDiff,0n);
  assert.deepEqual(cancelled.missingFreight,missing);
  assert.deepEqual(check([event("discount")]).missingFreight,[]);
  assert.deepEqual(check([event("ship",-1,"2026-03-01")]).missingFreight,[]);
  assert.deepEqual(check([event("ship",-1),event("e",-1)]).missingFreight,[]);
  assert.deepEqual(check([],{...shipping,booking_batch:"earlier"}).missingFreight,missing);
  assert.deepEqual(check([event("ship",-1)],shipping,{...product,reviewed_freight:0}).missingFreight,[]);
  console.log("PASS settlement distinguishes cancelled charges, earlier batches, returns and free shipping");
}
const result=audit(report,db,"p");
if(result.diff!==0n||result.review||result.rows.length!==2)throw Error("sale + return");
if(!audit(report,db,"other").review)throw Error("wrong partner");
const changed=audit({...report,items:[{...item,qty:3},refund]},db,"p");
if(changed.diff!==0n||changed.review!==1)throw Error("equal amount hides quantity");
if(audit({...report,items:[item]},db,"p").review!==1)throw Error("missing return");
if(!audit({...report,items:[{...item,order:"other"},refund]},db,"p").review)throw Error("wrong order");
console.log("PASS Balju paired sale, return, missing row, partner, quantity and order checks");

const part={...entry,quantity:1,gross:10000,balju_link:"group"};
const charge={party_id:"p",kind:"sale",quantity:1,cost_type:"shipping"};
const entries=[{...part,id:"s1"},{...part,id:"s2"},{...charge,id:"h",gross:3500},
  {...charge,id:"f",cost_type:"fee",gross:300},{...charge,id:"later",gross:900}];
const activity=entries.map(({id})=>({id,effective_on:id==="later"?"2026-03-01":"2026-02-02",factor:1}));
const split={...report,items:[item],goods:20000,shipping:3500};
const compare=()=>audit(split,{finance:{entries,activity}},"p");
const matched=compare();
if(matched.review||matched.diff||matched.shippingDiff||matched.costs.fee!==300n)throw Error("split with costs");
entries[1].balju_link="unrelated";
if(!compare().review)throw Error("unrelated entries combined");
entries[1].balju_link="group";
entries.push({...credit,id:"return",target_id:"h",gross:3500});
activity.push({id:"return",effective_on:"2026-02-03",factor:1});
if(compare().shippingDiff!==3500n||compare().review||compare().diff)throw Error("shipping refund");
activity.push({id:"return",effective_on:"2026-02-04",factor:-1});
if(compare().shippingDiff||compare().review)throw Error("shipping correction");
console.log("PASS linked splits, unrelated rows, fees, shipping refunds and corrections");
{
  const parts=matched.evidence.get(matched.rows[0]).entries;
  assert.deepEqual(parts.map(e=>[e.qty,e.goods,e.reviewed]),[[1,10000,null],[1,10000,null]]);
  const loose=audit({...split,items:[]},{finance:{entries,activity}},"p");
  assert.equal(loose.rows.length,2);
  assert.ok(loose.rows.every(row=>loose.evidence.get(row).source===null));
  for(const side of ["purchase","sale"]){
    const original={...entry,kind:side,quantity:1,tax:299,gross:3260,reviewed_amount:3257};
    const ret={...credit,kind:side+"_return",gross:3260,tax:299};
    function compareOne(total,target=original,factor=1){
      const sign=(target.kind===side?1:-1)*factor;
      const file={...report,side,goods:total,items:[{...item,event:sign<0?"반품/취소":side,qty:sign,goods:total}]};
      const result=audit(file,{finance:{entries:[original,target],activity:[{id:target.id,effective_on:"2026-02-02",factor}]}},"p");
      return [result,result.evidence.get(result.rows[0]).entries[0]];
    }
    const [equal,basis]=compareOne(3260);
    assert.equal(equal.review,0);
    assert.deepEqual([basis.goods,basis.reviewed,basis.rounding,basis.tax],[3260,3257,3,299]);
    const [raw]=compareOne(3257);
    assert.equal(raw.review,1);
    assert.equal(raw.diff,-3n);
    assert.match(raw.rows[0].at(-1),/상품 차액 -3원.*10원 반올림 세액 \+3원/);
    const [cancelled,cancel]=compareOne(-3257,original,-1);
    assert.equal(cancelled.diff,3n);
    assert.deepEqual([cancel.goods,cancel.reviewed,cancel.rounding,cancel.tax],[-3260,-3257,-3,-299]);
    assert.match(cancel.kind,/취소/);
    const [,returned]=compareOne(-3260,ret);
    assert.deepEqual([returned.tax,returned.reviewed,returned.rounding],[-299,null,0]);
    const [,undo]=compareOne(3260,ret,-1);
    assert.deepEqual([undo.tax,undo.reviewed,undo.rounding],[299,null,0]);
    assert.equal(undo.kind,side==="sale"?"반입 취소":"반출 취소");
    const [invalid,mismatch]=compareOne(3260,{...original,reviewed_amount:3000});
    assert.equal(invalid.review,1);
    assert.equal(mismatch.reviewed,null);
    assert.equal(mismatch.rounding,0);
    const [negative,badTax]=compareOne(3260,{...original,tax:0});
    assert.equal(negative.review,1);
    assert.equal(badTax.reviewed,null);
    const [supply,wrong]=compareOne(3260,{...original,price:2962});
    assert.equal(supply.review,1);
    assert.equal(wrong.reviewed,null);
    assert.match(supply.rows[0].at(-1),/검토액과 기장액 확인 필요/);
    const [exact]=compareOne(3260,{...original,price:2961});
    assert.equal(exact.review,0);
  }
  console.log("PASS settlement evidence separates signed booking adjustments, cancellations and returns from actual differences");
}
{
  for(const side of ["sale","purchase"]){
    const first={...entry,kind:side,state:"posted",sku_id:"PAN",balju_link:"same",quantity:1,
      price:2961,tax:299,gross:3260,reviewed_amount:3257};
    const line={order:"o",qty:2,[side]:{amount:6514}};
    const mapped={...first,id:"a",reference:"R",balju_line:"U"};
    const findHistory=(changes={},party="p")=>fileHistoryRows([{...mapped,...changes}],{...line,uid:"U"},side,"PAN",party);
    assert.equal(findHistory().length,1);
    assert.equal(findHistory({reversal_id:"cancel"}).length,1);
    assert.equal(findHistory({state:"draft"}).length,1);
    for(const changes of [{kind:"sale_return"},{balju_line:"U1"},{balju_order:"other"},{sku_id:"KIT"},
        {party_id:"other"},{state:"discarded"},{cost_type:"shipping"}])assert.equal(findHistory(changes).length,0);
    assert.equal(findHistory({},"").length,0);
    const check=(diff,amount=6514,party="p")=>existingPriceIssue([first,{...first,id:"f2",...diff}],
      {...line,[side]:{amount}},side,"PAN",party);
    assert.equal(check({}),"");
    assert.equal(check({reviewed_amount:null},6517),"");
    assert.match(check({reviewed_amount:3254},6511),/검토액/);
    assert.match(check({price:2960}),/검토액/);
    assert.match(check({balju_order:"wrong"}),/원본 차이/);
    assert.match(check({sku_id:"KIT"}),/원본 차이/);
    assert.match(check({party_id:"p2"},6514,null),/거래처/);
    assert.match(check({},6514,"p2"),/거래처/);
    assert.match(check({state:"draft"}),/상태/);
    assert.match(check({balju_link:"other"}),/여러 건/);
    assert.match(check({},6520),/원본 차이/);
  }
  console.log("PASS reimport validates all linked amounts, parties, products and states before reporting an existing voucher");
}
{
  const posted={id:"one",state:"posted",gross:3260},event={id:"one",factor:1};
  const db={actor:3,permissions:["erp_finance_view"],parties:[],
    finance:{entries:[posted],activity:[event],products:[]}};
  const ready=changes=>fileLedgerReady(db,{...db,finance:{...db.finance,...changes}});
  assert.ok(ready({}));
  for(const change of [{activity:[]},{activity:[event,event]},{entries:[posted,posted]},
    {entries:[{...posted,reversal_id:"rev"}]},{products:null},{activity:null}])assert.equal(ready(change),false);
  assert.ok(ready({entries:[{...posted,reversal_id:"rev"}],activity:[event,{...event,factor:-1}]}));
  for(const change of [{actor:5},{parties:null},{permissions:[]},{finance:null},
    {permissions:[...db.permissions,"erp_finance_write"]}])
    assert.equal(fileLedgerReady(db,{...db,...change}),false);
  console.log("PASS file review refuses an incomplete refreshed journal before presenting any booking actions");
}
{
  const sale={id:"s",trade_side:"sale"},buy={id:"p",trade_side:"purchase"};
  const matches=[sale,buy];
  assert.equal(pricePartyMatch(matches,"sale").party,"s");
  assert.equal(pricePartyMatch(matches,"purchase").party,"p");
  for(const rows of [[],[buy],[sale,{id:"shared"}],[sale,{...sale,id:"s2"}]]){
    const result=pricePartyMatch(rows,"sale");
    assert.equal(result.party,"");
    assert.match(result.issue,/거래처/);
  }
  console.log("PASS same-name customers and suppliers use a unique code within the requested trade side");
}
{
  const source={ok:true,price:3257,amount:9771};
  const compare=(quantity,gross)=>linkLineReview(source,3,{quantity,gross});
  assert.match(compare(1,3260).text,/3,257원.*-3원/);
  assert.match(compare(2,6510).text,/6,514원.*\+4원/);
  assert.equal(compare(2,6514).gap,0n);
  assert.equal(compare(0,0),null);
  assert.equal(linkLineReview(source,2,{quantity:1,gross:3257}),null);
  assert.equal(linkLineReview({...source,ok:false},3,{quantity:1,gross:3257}),null);
  const review=(qty,values,price=3257)=>linkComparison({price,amount:price*qty,ok:true},qty,
    values.map(([quantity,gross])=>({quantity,gross})));
  assert.equal(review(1,[[1,3257]]).match,true);
  assert.equal(review(1,[[1,3260]]).match,false);
  assert.match(review(1,[[1,3260]]).hint,/10원 반올림.*3,257원 → 3,260원.*연결할 수 없/);
  assert.match(review(2,[[2,6510]]).hint,/6,514원 → 6,510원/);
  assert.match(review(2,[[1,3260],[1,3260]]).hint,/전표별.*6,520원/);
  assert.equal(review(2,[[1,3261],[1,3259]]).hint,"");
  assert.equal(review(2,[[1,3260]]).hint,"");
  assert.equal(review(2,[[2,6520]]).hint,"");
  const offset=review(2,[[1,3250],[1,3270]],3260);
  assert.equal(offset.match,true);
  assert.match(offset.hint,/상쇄/);
  assert.equal(review(2,[[1,3260],[1,3260]],3260).hint,"");
  assert.equal(review(101,Array(101).fill([1,3257])).match,false);
  assert.equal(review(1,[]).match,false);
  console.log("PASS exact posted links with advisory per-line rounding and no inferred matches");
}
{
  const sku={id:"a",code:"A",unit:"개",name:"팬"};
  const row={order:"S-101",uid:"A-1",sku:"A",qty:2,sale:{ok:true,price:3260,amount:6520}};
  const source={row,sku,party:"s",side:"sale",company:"공통"};
  const line={kind:"sale",state:"posted",party_id:"s",sku_id:"a",quantity:1,price:2961,tax:299,gross:3260};
  const parts=[{...line,id:"e1",reference:"1"},{...line,id:"e2",reference:"2"}];
  const db={actor:1,permissions:["erp_finance_view","erp_finance_write"],
    parties:[{id:"s",trade_side:"sale",code:"S",name:"공통"},{id:"p",trade_side:"purchase",code:"P",name:"공통"}],
    finance:{products:[sku],entries:parts}};
  const check=change=>{
    const fresh=structuredClone(db);
    change(fresh,fresh.finance,fresh.finance.entries[0]);
    return linkSelectionError(db,fresh,source,"s",new Map(parts.map(e=>[e.id,e])));
  };
  assert.equal(check((_,f)=>f.entries.reverse()),"");
  assert.equal(check((_,f)=>f.entries.push({...line,id:"e3",balju_line:"A-10"},
    {...line,id:"e4",balju_line:"A-1",kind:"purchase"},{...line,id:"e5",balju_line:"A-1",reversal_id:"r"})),"");
  assert.match(check((_,f)=>f.entries.push({...line,id:"e3",balju_line:"A-1"})),/고유번호/);
  assert.match(check((_,f,e)=>f.entries.push(e)),/선택한 전표/);
  assert.match(check((_,f)=>f.entries.pop()),/선택한 전표/);
  for(const diff of [{kind:"purchase"},{party_id:"p"},{sku_id:"b"},{state:"draft"},{reversal_id:"r"},
    {quantity:2},{price:2962,tax:298},{gross:3257},{balju_link:"x"},{movement_id:"ship"}])
    assert.match(check((_,f,e)=>Object.assign(e,diff)),/선택한 전표/);
  assert.match(check(d=>d.actor++),/계정/);
  assert.match(check(d=>d.parties[0].code="S2"),/거래처/);
  assert.match(check(d=>d.parties.push({id:"x",name:" 공통 ",trade_side:"sale"})),/거래처/);
  assert.match(check((_,f)=>f.products.push({...sku,id:"b",code:"a"})),/품목/);
  assert.match(check((_,f)=>f.products[0].unit="박스"),/품목/);
  console.log("PASS exact party, product and selected split entries checked again before linking an order line");
}
