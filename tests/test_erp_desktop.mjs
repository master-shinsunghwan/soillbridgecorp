import {journalMenuAmounts,voucherListRows,adjacentTradeDates,journalDateCounts,journalDateRow,journalDateTarget,tradeTone,tradeLabel,tradeAttribute,dailyReportDate,dailyReportOrigin,dailyReportRows} from "../static/erp/desktop.js";

{
  const html=dailyReportRows([["매출합계",11000n,0n],["매입합계",0n,0n],["반입합계",0n,2200n]],"trades");
  assert.match(html,/data-trade-tone="sale">매출합계/);
  assert.match(html,/data-trade-tone="return">반입합계/);
  assert.match(html,/data-label="증감" data-amount="negative"><strong>-11,000</);
  assert.match(html,/data-label="당일" data-amount="zero"><strong>0</);
  assert.match(html,/data-label="증감" data-amount="positive"><strong>2,200</);
  const books=dailyReportRows([["매출합계",0n,1n],["<장부>",1n,2n],["장부 합계",1n,3n]],"books");
  assert.doesNotMatch(books,/data-trade-tone|<장부>/);
  assert.match(books,/&lt;장부&gt;/);
  assert.equal(books.match(/<strong>/g).length,3);
  console.log("PASS daily report separates trade labels, signed amounts and actual book totals");
}
{
  const today="2026-12-28",day="2026-12-23";
  for(const period of ["1","2"]){
    assert.equal(dailyReportDate({period,from:day,to:day},today),day);
    assert.equal(dailyReportDate({period,from:"2026-12-29",to:"2026-12-29"},today),today);
  }
  for(const [from,to] of [[day,today],[day,""],["",""],["0001-01-01","0001-01-01"]])
    assert.equal(dailyReportDate({period:"2",from,to},today),today);
  assert.equal(dailyReportDate({period:"0",from:day,to:day},today),today);
  for(const from of ["","2026-12-21"])
    assert.equal(dailyReportDate({period:"2",from,to:day},today),day);
  assert.equal(dailyReportDate({period:"2",from:today,to:day},today),today);
  assert.equal(dailyReportDate({period:"2",from:day,to:"2026-12-29"},today),today);
  assert.match(dailyReportOrigin({period:"2",from:day,to:""},today),/종료일이 없어/);
  assert.match(dailyReportOrigin({period:"2",from:day,to:today},today),/조회 종료일/);
  assert.match(dailyReportOrigin({period:"1",from:"2026-12-29"},today),/미래/);
  assert.equal(dailyReportOrigin({period:"2",from:day,to:day},today),"");
  console.log("PASS daily report uses the selected end date of a single or multi-day period");
}
{
  assert.equal(tradeTone("sale"),"sale");
  assert.equal(tradeTone("income"),"income");
  assert.equal(tradeTone("receipt"),"income");
  assert.equal(tradeTone("sale_return"),"return");
  for(const kind of ["purchase","expense","payment","purchase_return","sale_credit","purchase_refund","__proto__",null]){
    assert.equal(tradeAttribute(kind),"");
    assert.equal(tradeLabel(kind,"매출 <참고>"),"매출 &lt;참고&gt;");
  }
  assert.equal(tradeLabel("sale","취소 · 매출"),'<span data-trade-tone="sale">취소 · 매출</span>');
  assert.match(tradeLabel("receipt","입금 & 수금"),/입금 &amp; 수금/);
  console.log("PASS transaction colors use the kind and preserve reversal text and neutral types");
}
{
  const day="2026-12-24";
  const a={id:"A",kind:"purchase",state:"draft",party_id:"P",manual_group:"A",manual_count:2,
    voucher_ref:"B",voucher_count:2,voucher_line:1,serial:1,sku_id:"X",trade_date:day,effective_on:day,gross:100};
  const b={...a,id:"B",serial:2,voucher_line:2,sku_id:"Y"};
  assert.deepEqual(journalDateCounts([b,a],true).get(day),{vouchers:1,lines:2});
  assert.deepEqual(journalDateCounts([a,{...b,balju_line:"L"}],true).get(day),{vouchers:2,lines:2});
  assert.deepEqual(journalDateCounts([a,{...b,effective_on:"2026-12-25"}],false).get(day),{vouchers:1,lines:1});
  console.log("PASS date totals distinguish grouped vouchers from their detail lines");
}
{
  const dates=["2026-03-06","2026-02-27","2026-03-04","2026-03-07","2026-02-25"];
  assert.deepEqual(adjacentTradeDates(dates,"2026-03-01","2026-03-04"),{previous:"2026-02-27",next:"2026-03-06"});
  assert.deepEqual(adjacentTradeDates(dates,"2026-03-04","2026-03-01"),{previous:"",next:""});
  assert.deepEqual(adjacentTradeDates(dates,"","2026-03-06"),{previous:"",next:"2026-03-07"});
  assert.deepEqual(adjacentTradeDates(dates,"2026-03-04",""),{previous:"2026-02-27",next:""});
  console.log("PASS adjacent trade dates skip gaps and stay outside the selected range");
}
{
  const original={id:17,factor:1,effective_on:"2026-12-23"};
  const reversal={...original,factor:-1},draft={id:18,effective_on:"2026-12-24"};
  const rows=[original,reversal,draft];
  assert.equal(journalDateRow(rows,{id:17,factor:-1}),reversal);
  assert.equal(journalDateRow(rows,{id:17,factor:1}),original);
  assert.equal(journalDateRow(rows,{id:18}),draft);
  assert.equal(journalDateRow(rows,{id:17}),null);
  assert.equal(journalDateRow([original],reversal),null);
  assert.equal(journalDateRow([...rows,{...draft}],draft),null);
  assert.equal(journalDateRow(rows,{}),null);
  console.log("PASS date picker resolves only the selected ledger line and posting direction");
}
{
  const date="2026-12-23",next="2026-12-24";
  const orig={id:"a",factor:1,serial:"9007199254740992",effective_on:date};
  const undo={...orig,factor:-1},later={...orig,id:"b",serial:"9007199254740993"};
  const other={id:"c",factor:1,serial:1,effective_on:next};
  const rows=[other,later,undo,orig];
  assert.equal(journalDateTarget(rows,other,date,date),orig);
  assert.equal(journalDateTarget(rows,undo,date,date),undo);
  assert.equal(journalDateTarget(rows,later,"",date),later);
  assert.equal(journalDateTarget(rows,orig,next,""),null);
  assert.equal(journalDateTarget(rows,null,date,next),null);
  assert.equal(journalDateTarget([other],null,date,date),null);
  assert.equal(journalDateTarget([{...other,serial:null}],null,next,next),null);
  assert.deepEqual(rows,[other,later,undo,orig]);
  console.log("PASS single day jump by earliest serial preserves explicit selection and running order");
}
import {allocationLabel,returnProgress,returnAllocations,journalReturnSummary} from "../static/erp/desktop.js";
import {checkedJournalTotals} from "../static/erp/desktop.js";
{
  const products=new Map([["a",{unit:"개"}]]);
  for(const [side,label,back,cost_type,cost] of [["sale","매출","반입","shipping","택배비"],["purchase","매입","반출","fee","수수료"]]){
    const original={kind:side,state:"posted",party_id:"p",reference:"F",id:"c",cost_type,quantity:1,price:2961,tax:296,gross:3257};
    const credit={...original,id:"r",target_id:"c",reference:"R",cost_type:null,kind:side+"_return",factor:1};
    const reversal={...credit,factor:-1};
    const item={...credit,id:"i",target_id:"goods",sku_id:"a",memo:"택배비",price:500,tax:50,gross:550};
    const entries=new Map([["c",original],["r",credit]]);
    const heading=label+" "+cost+" 감액";
    assert.equal(journalRow(credit,entries)[2],back+" · "+cost+" 감액");
    assert.equal(journalRow(reversal,entries)[2],"취소 "+back+" · "+cost+" 감액");
    assert.equal(journalRow(item,entries)[2],back);
    const summary=rows=>journalReturnSummary(rows,products,entries);
    assert.equal(checkedJournalTotals([credit],false,entries),heading+" 3,257원");
    assert.equal(checkedJournalTotals([credit,item],false,entries),back+" 550원　"+heading+" 3,257원");
    assert.equal(checkedJournalTotals([reversal],false,entries),heading+" -3,257원");
    assert.ok(checkedJournalTotals([credit,reversal],true,entries).includes(heading+" 0원"));
    assert.deepEqual(summary([credit,item]),[
      back+" · -1 개 · 공급가액 -500원 · 세액 -50원 · 합계 -550원",
      heading+" · 공급가액 -2,961원 · 세액 -296원 · 합계 -3,257원"]);
    assert.deepEqual(summary([reversal]),[heading+" · 공급가액 2,961원 · 세액 296원 · 합계 3,257원"]);
    assert.deepEqual(summary([credit,reversal]),[heading+" · 공급가액 0원 · 세액 0원 · 합계 0원"]);
    const different={...credit,gross:3260,tax:299};
    assert.equal(journalRow(different,entries)[2],back+" · 원전표 확인 필요");
    assert.deepEqual(summary([different,item]),[
      back+" · -1 개 · 공급가액 -500원 · 세액 -50원 · 합계 -550원",
      back+" · 원전표 확인 필요 · 공급가액 -2,961원 · 세액 -299원 · 합계 -3,260원"]);
    assert.deepEqual(summary([different,{...different,factor:-1}]),[
      back+" · 원전표 확인 필요 · 공급가액 0원 · 세액 0원 · 합계 0원"]);
    for(const change of [{party_id:"p2"},{price:2960},{quantity:2},{sku_id:"a"},{target_id:"other"},{manual_stock_id:"m"}]){
      const unknown={...credit,...change,reportCharge:cost};
      assert.equal(checkedJournalTotals([unknown],false,entries),back+" 3,257원");
      assert.ok(!summary([unknown])[0].includes("감액"));
    }
  }
  console.log("PASS journal checked totals and signed print summaries isolate linked charge credits without product units");
}
{
  const products=new Map([["a",{unit:"개"}],["b",{unit:"상자"}]]);
  const ret={kind:"sale_return",sku_id:"a",quantity:2,gross:2200,tax:200};
  const undo={...ret,factor:-1};
  const summary=(...rows)=>journalReturnSummary(rows,products);
  assert.deepEqual(summary(undo),["반입 · 2 개 · 공급가액 2,000원 · 세액 200원 · 합계 2,200원"]);
  assert.deepEqual(summary(ret,undo,{...ret,kind:"purchase_return",sku_id:null}),[
    "반입 · 0 개 · 공급가액 0원 · 세액 0원 · 합계 0원",
    "반출 · -2 단위 미지정 · 공급가액 -2,000원 · 세액 -200원 · 합계 -2,200원"]);
  assert.match(summary(ret,{...ret,sku_id:"b"})[0],/-2 개 \/ -2 상자/);
  assert.deepEqual(summary({...ret,state:"draft"},{...ret,state:"discarded"},{...ret,kind:"sale"}),[]);
}
{
  const row={id:"s",kind:"sale",quantity:4,state:"posted"};
  const ret={kind:"sale_return",target_id:"s",state:"posted",quantity:2,tax:200};
  const used=returnAllocations([ret,{...ret,state:"draft"},{...ret,reversal_id:"c"},{...ret,target_id:"b"}]).get("s");
  assert.match(returnProgress(row,used,"<개>"),/반입 확정 2&lt;개&gt; · 초안 2&lt;개&gt; 제외 · 원전표 잔여 0&lt;개&gt; · 초안 처리 대기/);
  assert.match(returnProgress({...row,kind:"purchase"},{...used,pending:0}),/전량 반출 완료/);
  assert.match(returnProgress({...row,movement_id:"m"},{quantity:2,pending:0}),/잔여 2 · 회수 수량 별도 확인/);
  for(const edit of [{factor:-1},{reversal_id:"void"},{kind:"receipt"},{state:"draft"}])
    assert.equal(returnProgress({...row,...edit},used),"");
  assert.equal(returnProgress(row,undefined),"");
  const original={...row,party_id:"p",sku_id:"a",tax:400,reference:"SALE",balju_order:"O",balju_line:"1"};
  const linked={...ret,id:"r",party_id:"p",sku_id:"a",balju_order:"O",balju_line:"1"};
  for(const edit of [{balju_line:"10"},{balju_order:"O2",state:"draft"}]){
    const conflict={...linked,...edit};
    for(const rows of [[conflict,original],new Map([["s",original],["r",conflict]])]){
      const allocation=returnAllocations(rows).get("s");
      assert.equal(allocation.quantity,2);
      assert.equal(allocation.tax,200);
      assert.match(returnProgress(original,allocation),/원주문 연결 확인 필요/);
      assert.doesNotMatch(returnProgress(original,allocation),/잔여/);
    }
    const ok=returnAllocations([original,linked,{...conflict,reversal_id:"void"}]).get("s");
    assert.match(returnProgress(original,ok),/잔여 2 · 잔여 세액 200원/);
  }
  const taxed={...row,quantity:6,tax:588};
  assert.match(returnProgress(taxed,used),/원전표 잔여 2 · 잔여 세액 188원/);
  const sibling=(r,u)=>returnProgress(r,u,"<개>",null,true);
  assert.match(sibling(taxed,used),/data-sibling-return.*반입 확정 2&lt;개&gt; · 초안 2&lt;개&gt; 제외 · 원전표 잔여 2&lt;개&gt; · 잔여 세액 188원/);
  assert.doesNotMatch(sibling(taxed,used),/선택 행|<div/);
  assert.match(sibling({...taxed,kind:"purchase"},used),/반출 확정/);
  assert.equal(sibling({...taxed,reversal_id:"void"},used),"");
  assert.equal(sibling(taxed,undefined),"");
  assert.doesNotMatch(sibling(taxed,{...used,orderWarning:"원주문 확인"}),/잔여/);
  assert.match(sibling({...taxed,tax:399},used),/세액 확인 필요/);
  console.log("PASS sibling item return status distinguishes allocations without implying selection");
  assert.match(returnProgress({...taxed,kind:"purchase",tax:400},used),/잔여 세액 0원/);
  for(const tax of [399,400.2,-1])assert.match(returnProgress({...taxed,tax},used),/세액 확인 필요/);
  assert.match(returnProgress({...row,tax:401},used),/세액 확인 필요/);
  assert.doesNotMatch(returnProgress({...row,tax:401},used),/전량|초안 처리 대기/);
  for(const [side,cost_type,label] of [["sale","fee","수수료"],["purchase","shipping","택배비"]]){
    const base={...row,party_id:"p",kind:side,reference:"fee",cost_type,quantity:1,price:2961,tax:296,gross:3257};
    const back={...base,id:"ret",kind:side+"_return",cost_type:null,target_id:"s",reference:"credit"};
    const show=(...credits)=>{
      const entries=new Map([base,...credits].map(r=>[r.id,r]));
      return returnProgress(base,returnAllocations(entries.values()).get(base.id),"",entries);
    };
    assert.ok(show(back).includes(label+" 감액 확정"));
    assert.match(show(back),/3,257원.*감액 가능액.*0원/);
    assert.match(show({...back,state:"draft"}),/감액 초안.*3,257원.*감액 가능액.*0원/);
    assert.doesNotMatch(show(back),/원수량|전량|개|반품 수량/);
    for(const change of [{party_id:"other"},{tax:295},{price:3000},{quantity:2},{sku_id:"p"},{gross:3250}])
      assert.match(show({...back,...change}),/확인 필요/);
    assert.match(show(back,{...back,id:"dup",state:"draft"}),/확인 필요/);
    assert.equal(show({...back,reversal_id:"cancel"}),"");
    assert.equal(show({...back,state:"discarded"}),"");
  }
  console.log("PASS charge progress distinguishes draft, posted and reversed credits without merchandise counts");
  console.log("PASS full return distinguishes pending quantity from completion and omits voided lines");
}
{
  const row={kind:"receipt",target_id:"s",party_id:"P",target:"S-02",gross:1250};
  const entries=new Map([["s",{kind:"sale",party_id:"P",reference:"S-02",sku_id:"A"}]]);
  const products=new Map([["A",{code:"K",name:"팬",purchase_price:9999}]]);
  assert.equal(allocationLabel(row,entries,products),"S-02 · 1,250원 · K · 팬");
  assert.equal(allocationLabel({...row,factor:-1},entries,products),"S-02 · -1,250원 · K · 팬");
  assert.equal(allocationLabel({...row,factor:1,reversal_id:"R"},entries,products),"S-02 · 1,250원 · K · 팬");
  assert.equal(allocationLabel(row,entries,products,-1),"S-02 · -1,250원 · K · 팬");
  for(const edit of [{party_id:"Q"},{kind:"payment"},{target_id:"unknown"}])
    assert.equal(allocationLabel({...row,...edit},entries,products),"S-02 · 1,250원");
  console.log("PASS allocation product lookup checks party and side");
}
import {journalNoteHit} from "../static/erp/desktop.js";
{
  const row={item_note:"팬 ABC",slip_note:"전표 DEF"};
  assert.equal(journalNoteHit(row," abc "),"품목 비고 · 팬 ABC");
  assert.equal(journalNoteHit(row,"def"),"전표 참고사항 · 전표 DEF");
  assert.equal(journalNoteHit(row,""),"");
  assert.equal(journalNoteHit(row,"다른 품목"),"");
  assert.equal(journalNoteHit(row,"Z-029 ABC",["Z-029"]),"품목 비고 · 팬 ABC");
  assert.equal(journalNoteHit(row,"Z-029 ABC DEF",["Z-029","ABC"]),"전표 참고사항 · 전표 DEF");
  assert.equal(journalNoteHit(row,"Z-029 ABC DEF",["Z-029"]),"품목 비고 · 팬 ABC\n전표 참고사항 · 전표 DEF");
  assert.equal(journalNoteHit(row,"Z-029 ABC",["A-028"]),"");
  assert.equal(journalNoteHit(row,"Z-029 ABC",["Z-029","ABC"]),"");
  console.log("PASS compound journal query shows only the required internal notes");
  const detail={...row,item_memos:["팬 ABC","","Q77","<검수>",""]};
  assert.equal(journalNoteHit(detail,"품목코드:A Q77 DEF",[]),"품목 메모 3 · Q77\n전표 참고사항 · 전표 DEF");
  assert.equal(journalNoteHit(detail,"q77 <검수>"),"품목 메모 3 · Q77\n품목 메모 4 · <검수>");
  assert.equal(journalNoteHit(detail,"Q77",["Q77"]),"품목 메모 3 · Q77");
  assert.equal(journalNoteHit(detail,"Q77 확인 필요"),"");
  console.log("PASS journal only displays internal notes matching the current search");
}
import {journalPlanLabel} from "../static/erp/desktop.js";
{
  const sale={kind:"sale",state:"posted",remaining:3300},plan={amount:1500};
  assert.equal(journalPlanLabel(sale,1,null,true,2500n),"수금 약속");
  const blocked={...sale,balju_line:"A-1",gross:3300,reviewed_amount:3254};
  assert.equal(journalPlanLabel(blocked,1,plan,true,3300n),"일정 이력");
  assert.equal(journalPlanLabel(blocked,1,null,true,3300n),"일정 이력");
  assert.equal(journalPlanLabel({...sale,kind:"purchase"},1,null,true,2500n),"지급 예정");
  assert.equal(journalPlanLabel(sale,1,null,true,0n),"");
  assert.equal(journalPlanLabel(sale,1,plan,false,2500n),"일정 이력");
  assert.equal(journalPlanLabel({...sale,reversal_id:"R"},-1,plan,true,2500n),"일정 이력");
  assert.equal(journalPlanLabel({...sale,kind:"receipt"},1,null,true,2500n),"");
  console.log("PASS journal collection and payment schedule actions");
}
import assert from "node:assert/strict";
import {cashOpeningHint,cashPickerDate,lookupBalances,orderBookChoices} from "../static/erp/desktop.js";
{
  const field=(kind,name="book",day="2026-12-01")=>({name,form:{elements:{kind:{value:kind},date:{value:day}}}});
  for(const kind of ["income","expense"]){
    assert.match(cashOpeningHint(cashPickerDate(field(kind)),"2026-12-02"),/기초일/);
    assert.equal(cashPickerDate(field(kind,"book","")),"");
    assert.equal(cashPickerDate(field(kind,"planBook")),"");
  }
  for(const kind of ["payment","receipt","sale","purchase"])
    assert.equal(cashPickerDate(field(kind)),"");
  assert.equal(cashPickerDate(null),"");
  console.log("PASS opening-date review follows cash slip type independently of picker focus");
  for(const kind of ["payment","receipt",undefined]){
    const linked=field(kind);
    linked.form.querySelector=selector=>selector==="[data-cash-date]"?{}:null;
    if(!kind)delete linked.form.elements.kind;
    assert.equal(cashPickerDate(linked),"2026-12-01");
    assert.equal(cashPickerDate({...linked,name:"planBook"}),"");
    assert.equal(cashPickerDate({...linked,name:"party"}),"");
    linked.form.elements.date.value="";
    assert.equal(cashPickerDate(linked),"");
  }
  console.log("PASS linked book lookups review opening dates only on forms enforcing the cash date limit");
}
{
  assert.equal(cashOpeningHint("2026-12-01","2026-12-02"),"거래일이 장부 기초일 2026-12-02보다 이릅니다.");
  for(const day of ["2026-12-02","2026-12-03","",undefined,"2026-1-2"])
    assert.equal(cashOpeningHint(day,"2026-12-02"),"");
  assert.equal(cashOpeningHint("2026-12-01",null),"");
  console.log("PASS cash book lookup only warns for an earlier transaction date");
}
{
  const rows=[["x","01 · 나"],["y","02 · 가"],["z","03 · 가"]];
  const names=new Map([["x","나"],["y","가"],["z","가"]]);
  assert.deepEqual(orderBookChoices(rows,"asc",names).map(r=>r[0]),["y","z","x"]);
  assert.deepEqual(orderBookChoices(rows,"desc",names).map(r=>r[0]),["x","y","z"]);
  assert.equal(orderBookChoices(rows,"",names),rows);
  assert.deepEqual(rows.map(r=>r[0]),["x","y","z"]);
}
{
  const finance={books:[{id:"a",balance:"-111"}],entries:[{id:"s",party_id:"a"},{id:"p",party_id:"b"}],
    activity:[{id:"s",factor:-1,ar_balance:"9007199254740993",ap_balance:"0"},
      {id:"s",ar_balance:5,ap_balance:2},{id:"p",ar_balance:0,ap_balance:7}]};
  const all=lookupBalances(finance,"books");
  assert.equal(all.get("cash:a"),"장부 잔액 -111원");
  assert.equal(all.get("ledger:a"),"미수 9,007,199,254,740,993원 · 미지급 0원");
  assert.equal(all.get("ledger:b"),"미수 0원 · 미지급 7원");
  assert.equal(lookupBalances(finance,"party").has("cash:a"),false);
  assert.equal(lookupBalances(finance,"cash").size,1);
  assert.equal(lookupBalances(null,"books").size,0);
  finance.activity.unshift({id:"missing"});
  assert.equal(lookupBalances(finance,"party").size,0);
}
import {bindLookupSteps} from "../static/erp/desktop.js";
{
  let focus,blocked=false;
  const target=(id,match=true)=>({focus(){focus=id;},matches(){return match;}});
  const query=target("search"),one=target("one"),two=target("two"),check=target("check",false);
  let rows=[one,two];
  const list={querySelectorAll:()=>rows};
  bindLookupSteps(query,list,"button",()=>blocked);
  function press(target,key,extra={}){
    let prevented=false;
    focus=null;
    list.onkeydown({key,target,preventDefault(){prevented=true;},...extra});
    assert.equal(prevented,focus!==null);
    return focus;
  }
  assert.equal(press(query,"ArrowDown"),"one");
  assert.equal(press(one,"ArrowDown"),"two");
  assert.equal(press(one,"ArrowUp"),"search");
  assert.equal(press(two,"Home"),"one");
  assert.equal(press(check,"ArrowDown"),null);
  for(const key of ["ArrowUp","Home","End","Tab","Enter"])assert.equal(press(query,key),null);
  for(const guard of [{isComposing:true},{keyCode:229},{repeat:true},{shiftKey:true}])
    assert.equal(press(query,"ArrowDown",guard),null);
  blocked=true;
  assert.equal(press(query,"ArrowDown"),null);
  blocked=false;
  rows=[two];
  assert.equal(press(query,"ArrowDown"),"two");
  rows=[];
  assert.equal(press(query,"ArrowDown"),null);
  console.log("PASS order and movement pickers keep editing keys, skip secondary actions and follow filtered results");
}
import {journalOpenKey} from "../static/erp/desktop.js";
assert.equal(journalOpenKey({key:"Enter"}),true);
for(const guard of ["repeat","isComposing","shiftKey","ctrlKey","altKey","metaKey","defaultPrevented"])
  assert.equal(journalOpenKey({key:"Enter",[guard]:true}),false);
assert.equal(journalOpenKey({key:"Enter",keyCode:229}),false);
assert.equal(journalOpenKey({key:"Tab"}),false);
console.log("PASS only plain Enter opens the selected journal entry");
import {discardedLookupKey} from "../static/erp/desktop.js";
{
  const lookup={code:"KeyF",ctrlKey:true};
  assert.equal(discardedLookupKey(lookup),true);
  for(const patch of [{ctrlKey:false},{code:"KeyG"},{repeat:true},{isComposing:true},{keyCode:229},
    {altKey:true},{shiftKey:true},{metaKey:true},{defaultPrevented:true},{getModifierState:()=>true}])
    assert.equal(discardedLookupKey({...lookup,...patch}),false);
}
import {favoriteBooks,matchingFavoriteBooks,bookSlots,bookSlotOptions,favoriteRowChange,tradeNumberKey,journalActionKey,journalPanelStep,journalMenuKey,journalDescriptionKey,journalRowStep,bindSearchInput,itemPickerStep} from "../static/erp/desktop.js";

{
  const step=(key,index,count=4,grid=false)=>itemPickerStep({key},index,count,grid);
  assert.equal(step("Enter",-1,0),undefined);
  assert.equal(step("Enter",-1,1),undefined);
  assert.equal(step("Enter",-1),0);
  assert.equal(step("ArrowUp",-1),3);
  assert.equal(step("ArrowUp",0),-1);
  assert.equal(step("ArrowDown",-1),0);
  assert.equal(step("ArrowDown",3),3);
  assert.equal(step("Home",-1),undefined);
  assert.equal(step("End",1),3);
  assert.equal(step("Tab",1),undefined);
  assert.equal(step("Tab",1,4,true),-1);
  for(const modifier of ["shiftKey","ctrlKey","metaKey","altKey","repeat","isComposing","defaultPrevented"]){
    assert.equal(itemPickerStep({key:"Tab",[modifier]:true},0,4,true),undefined);
    assert.equal(itemPickerStep({key:"Enter",[modifier]:true},-1,4),undefined);
  }
  assert.equal(itemPickerStep({key:"ArrowUp",keyCode:229},0,4),undefined);
  console.log("PASS single item picker grid returns to search without hijacking ordinary Tab or IME");
}

{
  const field=new EventTarget(),applied=[];
  bindSearchInput(field,()=>applied.push("old tab"));
  bindSearchInput(field,event=>applied.push(event.target.value));
  field.value="검ㅅ";
  field.dispatchEvent(Object.assign(new Event("input"),{isComposing:true}));
  assert.deepEqual(applied,[]);
  field.value="검색";
  field.dispatchEvent(new Event("compositionend"));
  assert.deepEqual(applied,["검색"]);
  field.value="";
  field.dispatchEvent(new Event("input"));
  assert.deepEqual(applied,["검색",""]);
  console.log("PASS Korean search uses complete input and only the most recently bound list");
}

{
  const shortcut={key:"ㅇ",code:"KeyD",ctrlKey:true,altKey:true};
  assert.equal(journalDescriptionKey(shortcut),true);
  assert.equal(journalDescriptionKey({...shortcut,ctrlKey:false}),false);
  assert.equal(journalDescriptionKey({...shortcut,altKey:false}),false);
  assert.equal(journalDescriptionKey({...shortcut,code:"KeyV"}),false);
  assert.equal(journalDescriptionKey({...shortcut,getModifierState:k=>k==="AltGraph"}),false);
  for(const key of ["ArrowDown","ArrowUp","Home","End"]){
    const dest={ArrowDown:3,ArrowUp:1,Home:0,End:4}[key];
    assert.equal(journalRowStep({key},2,5),dest);
    for(const guard of ["isComposing","defaultPrevented","metaKey","repeat","shiftKey"]){
      assert.equal(journalDescriptionKey({...shortcut,[guard]:true}),false);
      assert.equal(journalRowStep({key,[guard]:true},2,5),undefined);
    }
  }
  assert.equal(journalRowStep({key:"ArrowDown"},4,5),4);
  assert.equal(journalRowStep({key:"ArrowUp"},0,5),0);
  assert.equal(journalRowStep({key:"ArrowUp",altKey:true},1,5),undefined);
  assert.equal(journalRowStep({key:"End"},0,0),undefined);
  assert.equal(journalRowStep({key:"Tab"},2,5),undefined);
  console.log("PASS journal focus stays in visible rows and description shortcut excludes IME and AltGraph");
}

{
  for(const event of [{key:"F10",shiftKey:true},{key:"ContextMenu"}]){
    assert.equal(journalMenuKey(event),true);
    for(const guard of ["isComposing","ctrlKey","altKey","metaKey","repeat","defaultPrevented"]){
      assert.equal(journalMenuKey({...event,[guard]:true}),false);
    }
    assert.equal(journalMenuKey({...event,keyCode:229}),false);
  }
  for(const key of ["F10","F2","Enter","Escape","Tab","1","ArrowDown"])assert.equal(journalMenuKey({key}),false);
  console.log("PASS journal context key or Shift+F10 only, preserving text editing and unrelated keys");
}

{
  const tab={key:"Tab"};
  assert.equal(journalPanelStep(tab,false,false),"search");
  assert.equal(journalPanelStep(tab,true,false),"list");
  assert.equal(journalPanelStep(tab,true,true),"find");
  assert.equal(journalPanelStep({key:"F5"},true,true),"list");
  assert.equal(journalPanelStep({key:"Enter"},true,true),undefined);
  assert.equal(journalPanelStep({...tab,keyCode:229},true,true),undefined);
  for(const guard of ["shiftKey","ctrlKey","metaKey","altKey","defaultPrevented","isComposing","repeat"])
    assert.equal(journalPanelStep({...tab,[guard]:true},true,true),undefined);
  console.log("PASS journal F5 path only looks up an edited search on plain Tab");
}

{
  for(const [key,button] of [["F2","dayList"],["F9","dayQuickTrade"],["F11","dayPick"],["F12","dayFindBook"],["/","daySearch"]]){
    assert.equal(journalActionKey({key}),button);
    assert.equal(journalActionKey({key},true),key==="F12"?"daySearch":key==="F2"?"dayList":undefined);
    for(const guard of ["ctrlKey","altKey","metaKey","shiftKey","repeat","defaultPrevented","isComposing"])
      assert.equal(journalActionKey({key,[guard]:true}),undefined);
    assert.equal(journalActionKey({key,keyCode:229}),undefined);
    assert.equal(journalActionKey({key,getModifierState:k=>k==="AltGraph"}),undefined);
  }
  for(const key of ["F5","F6","Insert","Enter","1","Escape","toString"])
    assert.equal(journalActionKey({key}),undefined);
  const compare={code:"KeyZ",ctrlKey:true,altKey:true};
  assert.equal(journalActionKey(compare),"dayCompare");
  assert.equal(journalActionKey(compare,true),undefined);
  for(const changes of [{ctrlKey:false},{altKey:false},{keyCode:229},{getModifierState:()=>true},
    {repeat:true},{isComposing:true},{metaKey:true},{shiftKey:true},{defaultPrevented:true}])
    assert.equal(journalActionKey({...compare,...changes}),undefined);
  console.log("PASS journal actions isolate date, book and text lookup from quick vouchers, editor keys and IME");
}

import {bindTradeNumbers} from "../static/erp/desktop.js";
{
  const calls=[];
  const buttons=["expense","income","purchase","sale","sale_return","purchase_return"].map(kind=>({
    dataset:{kind},title:"거래 안내 "+kind,setAttribute(name,value){this[name]=value;},addEventListener(name,fn){this[name]=fn;},
    focus(){calls.push("focus "+kind);},click(){calls.push("click "+kind);}
  }));
  bindTradeNumbers(buttons);
  for(const [index,target] of buttons.entries()){
    assert.equal(target["aria-description"],"거래 안내 "+target.dataset.kind);
    assert.equal(target.title,target["aria-description"]+" · 거래 버튼에 초점이 있을 때 "+(index+1)+"번");
    const press=()=>buttons[(index+1)%buttons.length].keydown({key:String(index+1),preventDefault(){},stopPropagation(){}});
    target.disabled=true;
    press();
    assert.deepEqual(calls,[]);
    target.disabled=false;
    press();
    assert.deepEqual(calls.splice(0),["focus "+target.dataset.kind,"click "+target.dataset.kind]);
  }
  console.log("PASS numbered trade opens from the chosen button for cancellation focus");
}

{
  const kinds=["expense","income","purchase","sale","sale_return","purchase_return"];
  for(const [i,kind] of kinds.entries()){
    const key=String(i+1);
    assert.equal(tradeNumberKey({key}),kind);
    assert.equal(tradeNumberKey({key,code:"Numpad"+key}),kind);
    for(const ignored of ["repeat","defaultPrevented","ctrlKey","altKey","metaKey","shiftKey","isComposing"])
      assert.equal(tradeNumberKey({key,[ignored]:true}),undefined);
    assert.equal(tradeNumberKey({key,keyCode:229}),undefined);
    assert.equal(tradeNumberKey({key,getModifierState:k=>k==="AltGraph"}),undefined);
  }
  for(const key of ["0","7","8","9","01","F2","Enter","Backspace"," "])
    assert.equal(tradeNumberKey({key}),undefined);
  console.log("PASS transaction numbers respect modifiers, IME and repeated keys");
}

{
  const db={finance:{books:[{id:"c",name:"현금",profile:{book_no:13}}]},
    parties:[{id:"p",trade_side:"purchase",name:"가상",code:"P01"},
      {id:"s",trade_side:"sale",name:"가상",code:"S01"}]};
  const saved=JSON.stringify(["ledger:p","cash:c","ledger:s","ledger:no-access"]);
  const slots=bookSlots(saved);
  const books=favoriteBooks(db);
  const find=(kind,q)=>matchingFavoriteBooks(books,kind,q).map(([id])=>id);
  assert.deepEqual(find("","가상   매출처 s01"),["ledger:s"]);
  assert.deepEqual(find("","가상 거래처코드:S01"),["ledger:s"]);
  assert.deepEqual(find("매출처","거래처코드:P01"),[]);
  assert.deepEqual(find("매입처","거래처코드：P01"),["ledger:p"]);
  assert.deepEqual(find("","거래처코드:s01"),[]);
  assert.deepEqual(find("입출금","거래처코드:13"),[]);
  assert.deepEqual(find("매입처","가상 s01"),[]);
  assert.deepEqual(find("매입처","p01 가상"),["ledger:p"]);
  assert.deepEqual(find("","13 입출금 현금"),["cash:c"]);
  assert.deepEqual(find("","현금 장부번호：13"),["cash:c"]);
  assert.deepEqual(find("매입처","장부번호:13"),[]);
  assert.deepEqual(find("","장부번호:1"),[]);
  assert.deepEqual(find("","장부번호:13 거래처코드:P01"),[]);
  assert.equal(slots.length,10);
  assert.equal(books.get(slots[0]).type,"매입처");
  assert.match(books.get(slots[0]).label,/P01/);
  assert.equal(books.get(slots[2]).type,"매출처");
  assert.match(books.get(slots[1]).label,/13/);
  assert.equal(books.get(slots[3]),undefined);
  assert.equal(favoriteBooks({...db,finance:null}).size,0);
  assert.equal(favoriteBooks({...db,parties:[]}).has(slots[0]),false);
  assert.deepEqual(bookSlots("broken"),Array(10).fill(""));
  assert.deepEqual(bookSlots(JSON.stringify([null,{},42,"bad","ledger:"])),Array(10).fill(""));
  assert.equal(bookSlots(JSON.stringify(Array(16).fill("cash:c"))).length,10);
  console.log("PASS ten book favorites resolve current authorized book IDs and separate trade sides");
  const choices=[["s","가상 · S01"],["p","가상 · P01"]];
  assert.deepEqual(bookSlotOptions(choices,saved,false),[["p","01 · 가상 · P01"],["s","03 · 가상 · S01"]]);
  assert.deepEqual(bookSlotOptions(choices.slice(0,1),saved,false),[["s","03 · 가상 · S01"]]);
  assert.deepEqual(bookSlotOptions(choices,saved,true),[]);
  assert.deepEqual(bookSlotOptions([["c","현금"]],saved,true),[["c","02 · 현금"]]);
  assert.deepEqual(bookSlotOptions(choices,JSON.stringify(["ledger:s","ledger:s"]),false),[["s","01 · 가상 · S01"]]);
  assert.deepEqual(bookSlotOptions(choices,"broken",false),[]);
  assert.equal(choices[0][1],"가상 · S01");
  const a=["a","01 · 동일 상호"],b=["b","01 · 동일 상호"];
  assert.equal(favoriteRowChange([a],[a],"a"),null);
  assert.deepEqual(favoriteRowChange([a],[b],"a"),{changed:true,focusIndex:-1});
  assert.deepEqual(favoriteRowChange([a,b],[b],"b"),{changed:true,focusIndex:0});
  assert.deepEqual(favoriteRowChange([a],[["a","02 · 동일 상호"]],"a"),{changed:false,focusIndex:0});
  assert.deepEqual(favoriteRowChange([a],[],null),{changed:true,focusIndex:-1});
  assert.deepEqual(favoriteRowChange([],[b],null),{changed:true,focusIndex:-1});
  console.log("PASS live favorites keep the focused book by ID and flag replacement even for identical labels");
  console.log("PASS entry favorites preserve slot order and reject duplicate, missing and wrong-side IDs");
}
import {slipMemoCell} from "../static/erp/desktop.js";

{
  const memo="가".repeat(17);
  assert.equal(slipMemoCell({memo}),memo);
  assert.match(slipMemoCell({memo:memo+"나"}),/data-slip-memo/);
  const escaped=slipMemoCell({memo:memo+"<img>",reference:'"'} ,memo+"<img> · 차감");
  assert.ok(escaped.includes("&lt;img&gt; · 차감")&&!escaped.includes("<img>"));
  assert.equal(slipMemoCell({memo:"<b>"}),"&lt;b&gt;");
  console.log("PASS show full memo from 18 characters without rendering markup");
}
import {journalRow, journalOrderRow, journalSides, journalLinks, slipAccountIndex, orderDayRows, matchesColumns, columnRow, setPeriod, tradePeriods, chartValue, tradeChartYears, inOutRows, inOutDetail, dayPrintScope} from "../static/erp/desktop.js";
import {journalCheckSnapshot,journalCheckVisibility,restoreJournalChecks,journalHistoryLine,journalListLine} from "../static/erp/desktop.js";
{
  const first={id:"A",factor:1,reference:"S1",manual_group:"A",voucher_line:1,gross:3260};
  const second={...first,id:"B",reference:"S1-02",voucher_line:2,gross:1100,balju_order:"ORD",balju_line:"2"};
  const original={id:"C",factor:1,reference:"C",reversal_id:"R",gross:3257};
  const reversal={...original,factor:-1};
  const checked=new Set(["B:1","C:-1"]);
  const saved=journalCheckSnapshot([first,second,original,reversal],checked);
  checked.clear();
  const rows=[reversal,original,{...first,id:"D"},first,{...second,remaining:550}];
  assert.deepEqual(restoreJournalChecks(rows,saved),new Set(["C:-1","B:1"]));
  assert.deepEqual(restoreJournalChecks(rows,new Map()),new Set());
  assert.equal(restoreJournalChecks(rows.slice(1),saved),null);
  assert.equal(restoreJournalChecks([first,reversal],saved),null);
  for(const change of [{factor:-1},{party_id:"other"},{sku_id:"new"},{quantity:3},{price:505},{tax:90},
    {gross:1110},{reversal_id:"void"},{manual_group:"D"},{balju_line:"1"},{balju_order:"OTHER"},{memo:"수정"}]){
    assert.equal(restoreJournalChecks([first,{...second,...change},reversal],saved),null);
  }
  console.log("PASS journal reload retains only the same checked detail lines and original or reversal direction");
  for(const change of [{voucher_ref:"S"},{voucher_count:5},{settlement_count:2},{cost_type:"shipping"},
    {booking_batch:"b"},{freight_key:"fee"},{movement_id:"m"},{balju_link:"link"},{copy_origin_id:"v"},{no_proof:true}]){
    assert.equal(restoreJournalChecks([first,{...second,...change},reversal],saved),null);
  }
  const keys=new Set(["B:1","C:-1"]);
  assert.deepEqual(journalCheckVisibility(rows,keys),{checked:keys,pending:null});
  assert.deepEqual(journalCheckVisibility([],new Set()),{checked:new Set(),pending:null});
  for(const [subset,missing] of [[[first,second,original],1],[[original,first],2],[[],2]]){
    const paused=journalCheckVisibility(subset,keys);
    assert.equal(paused.checked.size,0);
    assert.equal(paused.pending.missing,missing);
    const snapshot=journalCheckSnapshot(rows,paused.pending.selection);
    assert.deepEqual(snapshot,saved);
    const restored=restoreJournalChecks(rows,snapshot);
    assert.deepEqual(journalCheckVisibility(rows,restored),{checked:keys,pending:null});
  }
  console.log("PASS filtered journal selections wait for all checked lines and never substitute the opposite posting");
  const voucher={lines:[first,second]};
  const grouped={...first,displayLines:voucher.lines};
  assert.equal(journalListLine(grouped,second.id),second);
  assert.equal(journalListLine(grouped,original.id),first);
  assert.equal(journalListLine(second,first.id),second);
  assert.equal(journalListLine(null),undefined);
  assert.equal(journalHistoryLine(rows,first,voucher),first);
  assert.equal(journalHistoryLine(rows,first,voucher,second.id),rows.at(-1));
  assert.equal(journalHistoryLine(rows,second,voucher,first.id),first);
  assert.equal(journalHistoryLine([first],first,voucher,second.id),undefined);
  assert.equal(journalHistoryLine([first,{...second,factor:-1}],first,voucher,second.id),undefined);
  assert.equal(journalHistoryLine(rows,first,voucher,original.id),undefined);
  assert.equal(journalHistoryLine(rows,first,null,second.id),undefined);
  assert.equal(journalHistoryLine([],null,null),undefined);
  console.log("PASS F8 stays on a visible voucher item in the same posting direction");
}
{
  const entry={id:1,kind:"sale_return",party:"고객",memo:"<img>",reference:"R&1",gross:6514,tax:592,factor:1};
  const html=()=>journalOrderRow({entry,label:"<고객>",line:journalRow(entry)});
  assert.match(html(),/data-trade-tone="return"/);
  assert.match(html(),/data-amount="negative">-6,514원/);
  assert.match(html(),/data-amount="negative">-592원/);
  assert.match(html(),/R&amp;1/);
  const item=journalOrderRow({entry:{...entry,price:2961},label:"고객",line:journalRow(entry),
    sku:{name:"팬",code:"A",unit:"개"},detail:{quantity:-2n,net:-5922n}});
  assert.match(item,/단가 [^>]*>2,961원/);
  assert.match(item,/공급가액 [^>]*>-5,922원/);
  assert.match(item,/합계 [^>]*>-6,514원/);
  assert.doesNotMatch(html(),/단가|공급가액/);
  assert.doesNotMatch(html(),/<img>|<고객>/);
  entry.factor=-1;
  assert.match(html(),/data-amount="positive">6,514원/);
  assert.match(html(),/data-amount="positive">592원/);
  Object.assign(entry,{kind:"receipt",factor:1,book:"통장 <A>",tax:0});
  assert.match(html(),/통장 &lt;A&gt;/);
  assert.match(html(),/data-amount="zero">0원/);
  assert.match(html(),/data-trade-tone="income"/);
  console.log("PASS journal print order shows signed amounts, tax and escaped book and trade labels");
}

{
  const a={id:"a",factor:1,effective_on:"2026-12-23"};
  const b={id:"b",factor:1,effective_on:"2026-12-23"};
  const c={...a,factor:-1,effective_on:"2026-12-24"};
  const rows=[a,b,c];
  assert.deepEqual(dayPrintScope(rows,a,new Set()),[a,b]);
  assert.deepEqual(dayPrintScope(rows,c,new Set(["a:1","b:1"])),[]);
  assert.deepEqual(dayPrintScope(rows,c,new Set(["a:1","a:-1"])),[c]);
  assert.deepEqual(dayPrintScope(rows,b,new Set(["a:1","a:-1"])),[a]);
  assert.deepEqual(dayPrintScope(rows,undefined,new Set()),[]);
  console.log("PASS focused-date print scope respects checks, reversal dates and empty selection");
}

{
  const finance={entries:[],activity:[]};
  function post(id,kind,gross,day,state="posted"){
    finance.entries.push({id,kind,gross,state});
    finance.activity.push({id,effective_on:day,factor:1});
  }
  post(1,"sale","2000","2024-01-06");
  post(2,"sale_return",150,"2024-01-07");
  post(3,"purchase",500,"2024-02-29");
  post(4,"purchase_return",20,"2024-02-29");
  post(5,"receipt",850,"2024-01-08");
  post(6,"payment",480,"2024-02-29");
  post(7,"sale",300,"2024-02-29","draft");
  post(8,"sale_credit",850,"2024-02-29");
  post(9,"sale_refund",50,"2024-02-29");
  post(10,"sale",10,"2023-12-31");
  finance.activity.push({id:1,effective_on:"2024-03-01",factor:-1});
  const months=tradePeriods(finance,2024,"month",1);
  assert.equal(months.length,12);
  assert.equal(months[0].sale,1850n);
  assert.equal(months[0].receipt,850n);
  assert.equal(months[1].sale,0n);
  assert.equal(months[1].purchase,480n);
  assert.equal(months[2].sale,-2000n);
  const weeks=tradePeriods(finance,2024,"week",2);
  assert.equal(weeks[0].sale,2000n);
  assert.equal(weeks[1].sale,-150n);
  assert.equal(weeks[1].receipt,850n);
  assert.equal(tradePeriods(finance,2000,"week",1).length,54);
  const days=tradePeriods(finance,2024,"day",2);
  assert.equal(days.length,29);
  assert.equal(days[28].payment,480n);
  assert.equal(tradePeriods(finance,2025,"day",2).length,28);
  assert.equal(chartValue(-50n,4),"-0.005");
  assert.equal(chartValue(12345678901234567891n,3),"12,345,678,901,234,567.891");
  assert.equal(chartValue(10000n,4),"1");
  console.log("PASS gross trades net returns and separate cash settlements by calendar period");
  const chartDays=[{effective_on:"2024-02-29"},{effective_on:"2023-12-31"},{effective_on:"2024-03-01"}];
  assert.deepEqual(tradeChartYears(chartDays,"2026-01-01","2024-12-31"),["2026","2024","2023"]);
  for(const effective_on of ["2024-02-30","2023-02-29","2026-13-01","2024-04-31","2024-2-03",null]){
    assert.equal(tradeChartYears([...chartDays,{effective_on}],"2026-01-01","2024-12-31"),null);
  }
  assert.equal(chartValue(-26056n,4),"-2.6056");
  assert.equal(chartValue(0n,4),"0");
  console.log("PASS chart date choices include leap days and reject impossible activity dates");
}
{
  const source={groups:[{account:"매출",kinds:new Set(["sale","sale_return"])}],
    lines:[{account:"매출",dr:32570n,cr:0n,balance:32570n},{account:"외상매출",dr:0n,cr:1000n,balance:31570n},
      {account:"매출",dr:0n,cr:6514n,balance:25056n}]};
  const selected=inOutDetail(source,"매출");
  assert.deepEqual(selected.lines,[source.lines[0],source.lines[2]]);
  assert.equal(selected.lines.at(-1).balance,25056n);
  assert.deepEqual([selected.increase,selected.decrease],[32570n,6514n]);
  assert.equal(inOutDetail(source,"").decrease,7514n);
  assert.equal(inOutDetail(source,"이전 장부"),null);
  assert.deepEqual(inOutDetail({groups:[],lines:[]},""),{lines:[],increase:0n,decrease:0n});
  const opts={cash:false,book:{id:1},from:"2026-03-02",verify:true};
  const row={state:"posted",party_id:1,kind:"sale",tax:10,credit_amount:0,factor:1,gross:110,ar:110,ap:0,cash:0,effective_on:opts.from};
  const invalid={...row,ar:111,effective_on:"2026-03-01"};
  assert.equal(inOutRows([row,invalid],opts),null);
  assert.equal(inOutRows([row,invalid],{...opts,carry:false}).balance,110n);
  assert.equal(inOutRows([row,{...invalid,party_id:2}],opts).balance,110n);
  console.log("PASS selected status subtotals exclude other groups while retaining book-wide running balances");
}

{
  const first={effective_on:"2026-12-23",serial:"10",factor:1,reference:"A"};
  const second={...first,serial:"2",reference:"Z"};
  const later={...first,effective_on:"2026-12-24",serial:"9007199254740993"};
  const earlier={...later,serial:"9007199254740992"};
  const cancel={...first,factor:-1};
  const rows=[cancel,first,second,later,earlier];
  assert.deepEqual(orderDayRows(rows,"asc"),[second,first,cancel,earlier,later]);
  assert.deepEqual(orderDayRows(rows,"desc"),[earlier,later,second,first,cancel]);
  assert.deepEqual(orderDayRows(rows,""),[cancel,first,second,later,earlier]);
  console.log("PASS date sort keeps original before cancellation and preserves default order");
}

{
  const base={state:"posted",gross:1100,credit_amount:0,factor:1,book:"보통예금",ar:0,ap:0,cash:0,tax:0};
  for(const [kind,ar,ap,cash,tax,carry,mode,dr,cr] of [
    ["sale",1100,0,0,100,0,null,[1100],[1000,100]],
    ["purchase",0,1100,0,100,0,null,[1000,100],[1100]],
    ["sale_return",-1100,0,0,100,0,null,[1000,100],[1100]],
    ["purchase_return",0,-1100,0,100,0,null,[1100],[1000,100]],
    ["sale_return",-300,0,0,100,800,"carry",[1000,100],[300,800]],
    ["purchase_return",0,-300,0,100,800,"refund",[300,800],[1000,100]],
    ["sale_return",0,0,0,100,1100,"refund",[1000,100],[1100]],
    ["receipt",-1100,0,1100,0,0,null,[1100],[1100]],
    ["payment",0,-1100,-1100,0,0,null,[1100],[1100]],
    ["income",0,0,1100,0,0,null,[1100],[1100]],
    ["expense",0,0,-1100,0,0,null,[1100],[1100]],
    ["sale_credit",-1100,0,0,0,0,null,[1100],[1100]],
    ["purchase_credit",0,-1100,0,0,0,null,[1100],[1100]],
    ["sale_refund",0,0,-1100,0,0,null,[1100],[1100]],
    ["purchase_refund",0,0,1100,0,0,null,[1100],[1100]]
  ]){
    const row=Object.freeze({...base,kind,ar,ap,cash,tax,credit_amount:carry,return_mode:mode});
    const result=journalSides(row);
    assert.deepEqual(result.debit.map(x=>Number(x.amount)),dr,kind);
    assert.deepEqual(result.credit.map(x=>Number(x.amount)),cr,kind);
    const reversed=journalSides({...row,factor:-1,ar:-ar,ap:-ap,cash:-cash});
    assert.deepEqual(reversed.debit,result.credit);
    assert.deepEqual(reversed.credit,result.debit);
    assert.equal(result.total,1100n);
    assert.equal(journalSides({...row,cash:cash+1}),null);
  }
  const sale={...base,kind:"sale",ar:1100};
  for(const invalid of [{state:"draft"},{kind:"other"},{ar:null},{credit_amount:5},{tax:1101},{factor:0},{gross:Number.MAX_SAFE_INTEGER+1}]){
    assert.equal(journalSides({...sale,...invalid}),null);
  }
  assert.equal(journalSides({...sale,ar:"999999999999999999",gross:"999999999999999999"}).total,999999999999999999n);
  console.log("PASS journal preview uses signed ledger movements, splits returns and reverses once");
}
{
  const sale={id:"src",state:"posted",party_id:1,sku_id:2,reference:"FROM",kind:"sale",factor:1,
    gross:32570,tax:2960,ar:32570,ap:0,cash:0,credit_amount:0};
  const ret={...sale,id:"ret",kind:"sale_return",reference:"PRIOR",target_id:"src",target:"FROM",
    gross:6514,tax:592,ar:-6514};
  const links=(row,rows)=>journalLinks(row,new Map(rows.map(e=>[e.id,e])),rows);
  assert.deepEqual(links(sale,[sale]),[]);
  const other={...sale,id:"other"};
  assert.deepEqual(links(ret,[other,sale,ret]).map(l=>[l.row.id,l.sides.total]),[["src",32570n]]);
  for(const change of [{party_id:3},{sku_id:3},{tax:99999},{state:"draft"},{ar:32571},{reference:"WRONG"},{kind:"purchase"}]){
    assert.equal(links(ret,[other,{...sale,...change},ret])[0].row,undefined);
  }
  assert.equal(links(ret,[other,ret])[0].row,undefined);
  assert.equal(links(ret,[sale,sale,ret])[0].row,undefined);
  const canceled={...sale,reversal_id:"r1"};
  const reverse={...canceled,factor:-1,ar:-32570};
  assert.equal(links(reverse,[reverse,canceled])[0].row.factor,1);
  assert.equal(links(canceled,[reverse,canceled])[0].row.factor,-1);
  assert.equal(links(reverse,[reverse])[0].row,undefined);
  const carry={...ret,return_mode:"carry",credit_amount:6514,ar:0};
  const apply={...ret,id:"apply",kind:"sale_credit",credit_source_id:"ret",tax:0,reference:"APPLY"};
  assert.deepEqual(links(apply,[sale,carry,apply]).map(l=>l.row.id),["src","ret"]);
  assert.equal(links(apply,[sale,ret,apply])[1].row,undefined);
  console.log("PASS F6 resolves distinct original, return credit and reversal activities without replacing the selection");
}
{
  const base={state:"posted",factor:1,gross:3260,credit_amount:0,tax:299,ar:3260,ap:0,cash:0};
  const sale={...base,kind:"sale"};
  const reverse={...sale,factor:-1,ar:-3260};
  const paid={...base,kind:"receipt",tax:0,ar:-3260,cash:3260,book:"외상매출",book_id:"b"};
  const zero={...sale,tax:0};
  const back={...base,kind:"sale_return",ar:-2260,credit_amount:1000,return_mode:"carry"};
  const expense={...base,kind:"expense",tax:0,ar:0,cash:-3260,book:"외상매출",book_id:"c"};
  const rows=[sale,reverse,paid,zero,back,expense];
  const links=slipAccountIndex(rows);
  assert.deepEqual(links.match(rows,"account:외상매출"),[sale,reverse,paid,zero,back]);
  assert.deepEqual(links.match(rows,"account:매출 세액"),[sale,reverse]);
  assert.deepEqual(links.match(rows,"account:반입 세액"),[back]);
  assert.deepEqual(links.match(rows,"account:반품 이월"),[back]);
  assert.deepEqual(links.match(rows,"book:b"),[paid]);
  assert.deepEqual(links.match(rows,"book:c"),[expense]);
  assert.deepEqual(links.match([paid],"account:매출 공급가액"),[]);
  assert.deepEqual(links.match(rows,"account:매출"),[]);
  assert.equal(links.match(rows,""),rows);
  for(const bad of [{...paid,book_id:null},{...paid,cash:3290},{...sale,ar:0},{...sale,state:"draft"}]){
    const index=slipAccountIndex([sale,bad]);
    assert.equal(index.match([sale,bad],"account:외상매출"),null);
    assert.deepEqual(index.match([sale],"account:외상매출"),[sale]);
  }
  console.log("PASS linked account lookup uses verified nonzero lines and separates cash books from accounts");
}

const base={gross:132000,effective_on:"2026-12-23",memo:"출고",party:"가상 거래처",book:"테스트 장부"};
for(const [kind,credit,debit] of [
  ["sale","","132,000"], ["purchase","132,000",""], ["sale_return","-132,000",""],
  ["purchase_return","","-132,000"], ["receipt","132,000",""], ["payment","","132,000"],
  ["income","132,000",""], ["expense","","132,000"]
]){
  const row=journalRow({...base,kind});
  assert.deepEqual(row.slice(6,8),[credit,debit]);
  const reverse=journalRow({...base,kind,factor:-1});
  assert.ok(reverse[2].startsWith("취소"));
  const amount=r=>Number((r[6]||r[7]).replaceAll(",",""));
  assert.equal(amount(row)+amount(reverse),0);
}
{
  const row={id:"a",kind:"sale",factor:1,gross:3260,voucher_ref:"S",voucher_count:2,manual_group:"a",manual_count:2,voucher_line:1,sku_id:"pan",serial:1};
  const other={...row,id:"b",gross:3300,voucher_line:2,sku_id:"lid",serial:2};
  const cancel={...other,factor:-1};
  const grouped=voucherListRows([row,other,{...row,factor:-1},cancel]);
  assert.match(journalMenuAmounts(other,grouped),/선택 품목.*>3,300원<.*전표 합계.*>6,560원</);
  assert.match(journalMenuAmounts(cancel,grouped),/negative">-3,300원<.*negative">-6,560원</);
  assert.doesNotMatch(journalMenuAmounts(row,voucherListRows([row])),/합계/);
  assert.match(journalMenuAmounts({kind:"sale_return",gross:3260},[]),/negative">-3,260원</);
  assert.match(journalMenuAmounts({kind:"sale_return",gross:3260,factor:-1},[]),/positive">3,260원</);
  assert.match(journalMenuAmounts({kind:"income",gross:0},[]),/zero">0원</);
  const line={kind:"receipt",settlement_group:"p",book_id:"cash",id:"p",target_id:"a",serial:3,gross:1000,settlement_count:2};
  const rest={...line,id:"q",target_id:"b",gross:450,serial:4};
  assert.match(journalMenuAmounts(rest,voucherListRows([line,rest])),/선택 배정.*>450원<.*결제 합계.*>1,450원</);
}
const values=journalRow({...base,kind:"sale"});
assert.ok(matchesColumns(values,{1:"거래처",2:"매출",7:"132000"}));
assert.ok(!matchesColumns(values,{1:"거래처",2:"매입"}));
assert.ok(!columnRow(["품목"],{0:'"><script>'}).includes("<script>"));
const state={query:"지난 검색",filters:{1:"test"}};
setPeriod(state,"0");
assert.match(state.from,/^\d{4}-\d{2}-\d{2}$/);
assert.equal(state.from,state.to);
for(const period of ["0","1"]){
  setPeriod(state,period,"2026-12-23");
  assert.deepEqual([state.period,state.from,state.to],[period,"2026-12-23","2026-12-23"]);
}
console.log("PASS journal today and single-day filters use the snapshot date");
setPeriod(state,"2","2026-12-23");
assert.deepEqual([state.from,state.to,state.query,state.filters],["","","",{}]);
console.log("PASS journal directions, reversals, column filters, escaping and periods");
