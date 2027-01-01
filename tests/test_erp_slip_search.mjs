import {componentNeeds,movementScope,movementPrintRows,movementFields,movementField,movementSortFields,movementSort,movementMeasure} from "../static/erp/stock.js";
import assert from "node:assert/strict";
import {slipOpeningStocks,slipOpeningLines} from "../static/erp/desktop.js";
{
  const permissions=["erp_view","erp_finance_view"];
  const item={id:"p",code:"PAN",name:"팬",unit:"개"};
  const stock=["가","나"].map((warehouse,i)=>({...item,id:"s"+i,warehouse,actual:87,available:50}));
  const db={actor:8,permissions,finance:{products:[item]},stock:[...stock,{code:"PAN2"}],
    itemProfiles:[{code:"PAN",opening_price:3257,specification:"유광"}]};
  const q={code:" pan ",product:"팬",currentSpec:"유"};
  assert.deepEqual(slipOpeningStocks(db,q),stock);
  assert.deepEqual(slipOpeningStocks(db,{...q,historyUnit:"개"}),stock);
  assert.deepEqual(slipOpeningStocks(db,q,item),stock);
  for(const pinned of [{...item,id:"other"},{...item,code:"pan"},{code:"PAN"}])
    assert.deepEqual(slipOpeningStocks(db,q,pinned),[]);
  for(const invalid of [{historyUnit:"세트"},{code:""},{code:"PA"},{product:"냄비"},{currentSpec:"무광"}])
    assert.deepEqual(slipOpeningStocks(db,{...q,...invalid}),[]);
  assert.deepEqual(slipOpeningStocks({...db,finance:{products:[item,{...item,code:"pan"}]}},q),[]);
  const balances=stock.map((s,i)=>({...s,opening:i*1234}));
  const result={actor:8,permissions,balances};
  assert.deepEqual(slipOpeningLines(db,stock,result),[
    "가 · 기초재고 0개","나 · 기초재고 1,234개","품목대장 조회 당시 기초재고가 3,257원"]);
  const kitView={...db,componentRecipes:{s1:{parts:[{stock:"part",qty:2}]}}};
  const lines=slipOpeningLines(kitView,stock,result);
  assert.equal(lines[0],"가 · 기초재고 0개");
  assert.match(lines[1],/^나 · 기초재고 1,234개 .*세트 본품 기준/);
  assert.equal(slipOpeningLines(db,stock,result,false).length,2);
  assert.equal(slipOpeningLines({...db,itemProfiles:[...db.itemProfiles,...db.itemProfiles]},stock,result).length,2);
  assert.equal(slipOpeningLines({...db,itemProfiles:[]},stock,result).length,2);
  for(const right of permissions){
    assert.deepEqual(slipOpeningStocks({...db,permissions:[right]},q),[]);
    assert.equal(slipOpeningLines(db,stock,{...result,permissions:[right]}),null);
  }
  for(const invalid of [{actor:7},{balances:balances.slice(1)},{balances:balances.slice().reverse()}])
    assert.equal(slipOpeningLines(db,stock,{...result,...invalid}),null);
  for(const change of [{id:"s0"},{code:"PAN2"},{name:"변경된 품목"},{warehouse:"가"},{unit:"세트"},{opening:null},
    {opening:-1},{opening:1.5},{opening:"1234"},{opening:100000000},{opening:2**53}])
    assert.equal(slipOpeningLines(db,stock,{...result,balances:[balances[0],{...balances[1],...change}]}),null);
  console.log("PASS item search opening quantities require the exact product, warehouse, unit and viewer");
}

import {manualMemoSummary,manualActionDetail,manualPreviewCategories,manualPreviewMarks,manualPreviewNote,manualPreviewPayment,quickVoucherSummary,manualListShortcut,hasQuickItemInput,quickItemShortcut,quickItemHint,quickItemQuery,quickCashChange,quickCashSplit,manualLineBlocker,manualAppendInvalid} from "../static/erp/ledger.js";
import {historyStockDetails,journalEntryIndex,checkedPartyBalances,ledgerSelectionTop,alignLedgerSelection} from "../static/erp/desktop.js";
{
  const media=globalThis.matchMedia,style=globalThis.getComputedStyle;
  let mobile=false;
  globalThis.matchMedia=()=>({matches:mobile});
  globalThis.getComputedStyle=el=>el;
  try{
    const rect=top=>({top:100+top});
    const row={offsetHeight:24,getBoundingClientRect:()=>rect(80)};
    const card={offsetHeight:75,getBoundingClientRect:()=>rect(111)};
    const head={position:"sticky",offsetHeight:50};
    const list={clientTop:1,clientHeight:240,scrollTop:600,getBoundingClientRect:()=>rect(0),
      querySelector:s=>({"tr.selected":row,".cards .active":card,thead:head})[s]};
    const anchor=ledgerSelectionTop(list);
    assert.equal(anchor,80);
    row.getBoundingClientRect=()=>rect(410);
    assert.equal(ledgerSelectionTop(list),undefined);
    alignLedgerSelection(list,anchor);
    assert.equal(list.scrollTop,930);
    row.getBoundingClientRect=()=>rect(25);
    assert.equal(ledgerSelectionTop(list),undefined);
    alignLedgerSelection(list,0);
    assert.equal(list.scrollTop,904);
    mobile=true;
    assert.equal(ledgerSelectionTop(list),111);
    alignLedgerSelection(list,210);
    assert.equal(list.scrollTop,850);
    card.offsetHeight=0;
    assert.equal(ledgerSelectionTop(list),undefined);
    assert.equal(ledgerSelectionTop(null),undefined);
  }finally{
    if(media===undefined)delete globalThis.matchMedia;else globalThis.matchMedia=media;
    if(style===undefined)delete globalThis.getComputedStyle;else globalThis.getComputedStyle=style;
  }
  console.log("PASS journal and ledger keep visible selection offsets across sticky headers and mobile cards");
}
import {dueDraftKey,dueLineDetails,voucherStockLabels} from "../static/erp/ledger.js";
import {matchesPartyProfile,partyProfileBalance,partyPrivateSummary,statementCopySource,statementCopyError,copyTradeParties,manualLinkSummary,fileDraftNumber,usedReferences,referenceConflict,referenceDirection,voucherBookPreview,voucherDecisionPreview} from "../static/erp/ledger.js";
{
  const row={party_id:"A",side:"sale",active:true};
  const finance={privateBooks:[{party_id:"A",side:"purchase",enabled:false}],
    privateItems:[row,{...row,active:false},{...row,suspended:true},{...row,side:"purchase"},{...row,party_id:"B"}]
      .map((r,i)=>({...r,id:"q"+i,sku_id:"sku"+i}))};
  assert.match(partyPrivateSummary(finance,"A","sale"),/사용 중 · 등록 3개 · 선택 가능 1개/);
  assert.match(partyPrivateSummary(finance,"A","purchase"),/사용 해제 · 등록 1개 · 선택 가능 0개/);
  assert.match(partyPrivateSummary(finance,"B","sale"),/사용 중 · 등록 1개 · 선택 가능 1개/);
  assert.match(partyPrivateSummary(finance,"C","sale"),/등록 0개 · 선택 가능 0개/);
  assert.equal(partyPrivateSummary(finance,"A",""),"");
  assert.equal(partyPrivateSummary({},"A","sale"),"");
  console.log("PASS party profiles count selectable private items by book and trade side");
}
{
  const party={id:"A",code:"P1",trade_side:"purchase",name:"같은 상호"};
  const info={code:"P1",name:party.name,trade_side:"purchase",revision:0,ar:"0",ap:"25056",
    contact:Object.fromEntries("business ceo industry sector manager phone mobile fax postal email address workplace".split(" ").map(key=>[key,""]))};
  assert.equal(matchesPartyProfile(party,info),true);
  assert.equal(matchesPartyProfile(undefined,info),false);
  assert.equal(matchesPartyProfile(party,null),false);
  for(const invalid of [{code:"P2"},{trade_side:"sale"},{name:"바뀐 상호"},{revision:-1},{contact:null},{contact:{}}]){
    assert.equal(matchesPartyProfile(party,{...info,...invalid}),false);
  }
  assert.deepEqual(partyProfileBalance(info),{ar:0n,ap:25056n,net:-25056n});
  assert.deepEqual(partyProfileBalance({ar:"100000000000000001",ap:"2"}),
    {ar:100000000000000001n,ap:2n,net:99999999999999999n});
  assert.equal(partyProfileBalance({ar:0,ap:0}).net,0n);
  assert.equal(partyProfileBalance({ar:"-100",ap:"-10"}).net,-90n);
  for(const invalid of [null,undefined,""," ","1,000",1.1,false,Number.MAX_SAFE_INTEGER+1]){
    assert.equal(partyProfileBalance({...info,ar:invalid}),null);
    assert.equal(partyProfileBalance({...info,ap:invalid}),null);
  }
  console.log("PASS party profiles bind contacts to the selected code and side and retain exact signed balances");
}
{
  for(const [from,to] of [["income","expense"],["expense","income"],["sale","purchase"],["purchase","sale"]]){
    const {basis,warning}=referenceDirection(null,from,"  NEW-3  ",true);
    assert.equal(warning,"");
    assert.match(referenceDirection(basis,to,"NEW-3",true).warning,/자동 부여/);
    assert.doesNotMatch(referenceDirection(basis,to,"NEW-3",false).warning,/자동 부여/);
    assert.equal(referenceDirection(basis,from,"NEW-3",true).warning,"");
    assert.equal(referenceDirection(basis,to,"NEW-4",true).warning,"");
    assert.equal(referenceDirection(basis,to," ",true).basis,null);
    assert.equal(referenceDirection(basis,"sale_return","NEW-3",true).basis,null);
  }
  console.log("PASS a manually typed voucher number retains its side until changed or cleared");
}
{
  const used=usedReferences([
    {reference:"Cash-1",state:"posted",reversal_id:"undo"},
    {reference:"Batch-02",state:"draft"},
    {reference:"Long-10",state:"posted"},
    {reference:"Batch",state:"discarded"},
    {reference:"Cash-10",state:"discarded"}
  ]);
  const fileSource={side:"purchase",row:{order:"SO",uid:"U"},party:"P",sku:{id:"SKU"}};
  const priorFile={state:"posted",reference:"BM-P-U",balju_line:"U",balju_order:"SO",kind:"purchase",
    party_id:"P",sku_id:"SKU",reversal_id:"cancel"};
  assert.equal(fileDraftNumber([priorFile],fileSource),"BM-P-U-R2");
  assert.equal(fileDraftNumber([priorFile,{reference:"bm-p-u-r2",state:"posted"}],fileSource),"BM-P-U-R3");
  for(const change of [{reversal_id:null},{party_id:"X"},{sku_id:"other"},{balju_order:"other"},{balju_line:"other"},
      {kind:"sale"},{balju_link:"link"},{state:"discarded"}])
    assert.equal(fileDraftNumber([{...priorFile,...change}],fileSource),"BM-P-U");
  assert.equal(referenceConflict(used," batch ",1),"");
  assert.equal(referenceConflict(used," bAtCh ",2),"bAtCh-02");
  assert.equal(referenceConflict(used," cash-1 ",1),"cash-1");
  assert.equal(referenceConflict(used,"  CASH-1 ",1),"CASH-1");
  assert.equal(referenceConflict(used," ",10),"");
  assert.equal(referenceConflict(used,"Batch",1),"");
  assert.equal(referenceConflict(used,"Batch",2),"Batch-02");
  assert.equal(referenceConflict(used,"Long",10),"Long-10");
  assert.equal(referenceConflict(used,"CASH-10",1),"");
  console.log("PASS manual number preview checks the base and generated voucher rows");
}
{
  const book={id:"b",balance:"4200"};
  const parts=[{target:"x",amount:2200},{target:"y",amount:3300}];
  const rows=parts.map(({target,amount},i)=>({id:i?"d2":"d1",settlement_group:"d1",book_id:"b",
    party_id:"p",target_id:target,gross:amount,state:"draft",kind:"payment"}));
  assert.match(voucherBookPreview(book,"receipt",parts,5500),/예상 9,700원 · 배정 2건 합계 5,500원/);
  assert.equal(voucherBookPreview(book,"receipt",parts,2200),"");
  assert.match(voucherDecisionPreview([book],rows,"post"),/예상 -1,300원/);
  assert.match(voucherDecisionPreview([book],rows.map(r=>({...r,state:"posted"})),"reverse"),/예상 9,700원/);
  assert.equal(voucherDecisionPreview([book],rows,"discard"),"");
  const split=rows.map(({settlement_group,...r})=>({...r,kind:"receipt",receipt_group:"d1",bank_ref:"QA"})).reverse();
  assert.match(voucherDecisionPreview([book],split,"post"),/예상 9,700원/);
  assert.equal(voucherDecisionPreview([book],split.slice(1),"post"),"");
  assert.equal(voucherDecisionPreview([book],[{...split[0],bank_ref:"other"},split[1]],"post"),"");
  assert.equal(voucherDecisionPreview([book],[{...rows[0],settlement_count:3},rows[1]],"post"),"");
  for(const edit of [{id:"d1"},{target_id:"x"},{party_id:"q"},{settlement_group:"other"},
    {kind:"receipt"},{book_id:"c"},{state:"posted"},{reversal_id:"z"},{gross:-5}]){
    assert.equal(voucherDecisionPreview([book],[rows[0],{...rows[1],...edit}],"post"),"");
  }
  console.log("PASS whole voucher cash preview validates allocations and book");
}
import {plannedBookPreview,previewTradeRow} from "../static/erp/ledger.js";
{
  const source=Object.freeze({sku:"A",qty:"1",price:"2961",tax:"296",supplyReview:"2961"});
  const taxable=new Set(),book={balance:10000};
  const up=previewTradeRow(source,taxable);
  const down=previewTradeRow({...source,sku:"B",tax:"301"},taxable);
  assert.deepEqual(up,{...source,tax:"299"});
  assert.equal(down.tax,"299");
  const taxBasis=Object.freeze({price:"2966",qty:"1",tax:"296"});
  const repriced=previewTradeRow({...source,taxBasis},taxable);
  assert.deepEqual(repriced.taxBasis,{...taxBasis,tax:"299"});
  assert.equal(taxBasis.tax,"296");
  assert.equal(previewTradeRow({...source,taxBasis:{tax:"301"}},taxable).taxBasis.tax,"301");
  assert.equal(source.tax,"296");
  assert.match(plannedBookPreview(book,"sale",[up,down]),/6,520원 전액 수금 시 예상 16,520원/);
  assert.match(plannedBookPreview(book,"purchase",[up,down]),/6,520원 전액 지급 시 예상 3,480원/);
  assert.equal(previewTradeRow(source,null),source);
  assert.equal(previewTradeRow(up,taxable),up);
  for(const row of [{...source,tax:""},{...source,tax:"0"},{...source,price:"3007",tax:"0"}])
    assert.equal(previewTradeRow(row,new Set(["A"])),row);
  assert.deepEqual(previewTradeRow(source,taxable,true),up);
  for(const row of [{...source,tax:"0"},{...source,price:"3007",tax:"0"}]){
    const check=previewTradeRow(row,new Set(["A"]),true);
    assert.equal(check.tax,"");
    assert.equal(check.price,row.price);
    assert.equal(row.tax,"0");
    assert.equal(previewTradeRow(row,null,true),row);
  }
  console.log("PASS live payment totals use each adjusted item tax without mutating the input or rounding charges");
}
{
  const book={balance:200},row={sku:"A",qty:"2",price:"150",tax:"30"};
  assert.match(plannedBookPreview(book,"purchase",[row]),/330원 전액 지급 시 예상 -130원 · 결제 미반영/);
  assert.match(plannedBookPreview(book,"sale",[row,{...row,sku:"B",tax:"0"}]),/630원 전액 수금 시 예상 830원/);
  for(const tax of ["","-1","1000000000000"])assert.equal(plannedBookPreview(book,"sale",[{...row,tax}]),"");
  assert.equal(plannedBookPreview(book,"sale",[row,{...row,sku:""}]),"");
  assert.equal(plannedBookPreview(book,"receipt",[row]),"");
  assert.equal(plannedBookPreview(null,"purchase",[row]),"");
  const pending=plannedBookPreview(book,"purchase",[row],false);
  assert.match(pending,/장부 잔액 200원 .*원본 금액 대조/);
  assert.doesNotMatch(pending,/전액 지급|예상 -130원/);
  assert.equal(book.balance,200);
  console.log("PASS hypothetical settlement uses full valid trade only");
}
import {manualBookCaption,roundItemGross,roundedManualAmounts,lineRoundingBasis,retainedRoundingBasis,manualLineAdjustment,taxForRepricedLine,taxBeforeRounding} from "../static/erp/ledger.js";
{
  const shared={id:"hidden",name:"같은 상호",code:"S1"};
  assert.equal(manualBookCaption(shared,false),"S1 · 같은 상호");
  assert.equal(manualBookCaption({...shared,code:"P1"},false),"P1 · 같은 상호");
  assert.equal(manualBookCaption(shared,true),"같은 상호");
  assert.equal(manualBookCaption({...shared,profile:{book_no:"101"}},true),"101 · 같은 상호");
}
{
  const row={party:"S1",kind:"sale",sku:"PAN",qty:"1",price:"2961",tax:"299"};
  const up=lineRoundingBasis(row,null,roundItemGross(1,2961,296));
  const down=lineRoundingBasis(row,null,roundItemGross(1,2961,301));
  assert.equal(lineRoundingBasis(row,up).change.delta,3);
  assert.equal(lineRoundingBasis(row,down).change.delta,-2);
  const projected=(patch={},exempt=new Set())=>manualLineAdjustment({...row,roundingBasis:up,...patch},"S1","sale",exempt);
  assert.equal(projected().delta,3);
  assert.equal(projected({tax:"301"}).delta,-2);
  assert.equal(projected({tax:"301"}).tax,299);
  assert.equal(projected({roundingBasis:down}).delta,-2);
  assert.equal(projected({tax:""}),null);
  assert.equal(projected({tax:"0"}),null);
  assert.equal(projected({price:"2966",tax:"0"},new Set(["PAN"])),null);
  assert.equal(projected({sku:"LID"}),null);
  assert.equal(projected({},null),null);
  assert.equal(manualLineAdjustment({...row,roundingBasis:up},"S2","sale",new Set()),null);
  assert.equal(manualLineAdjustment({...row,roundingBasis:up},"S1","purchase",new Set()),null);
  console.log("PASS item list distinguishes typed tax from the last adjustment and drops stale line origins");
  assert.equal(lineRoundingBasis(row,null),null);
  assert.equal(lineRoundingBasis(row,up,{error:"invalid"}),null);
  for(const key of Object.keys(row))assert.equal(lineRoundingBasis({...row,[key]:""},up),null);
  console.log("PASS manual tax adjustment text belongs to one line and its original trade context");
  // Same displayed tax, two different inputs. Never round a previous adjustment again.
  const edited={...row,price:"2966"};
  assert.equal(taxForRepricedLine(row,up),"299");
  for(const [basis,raw,delta] of [[up,"296","+3"],[down,"301","-2"]]){
    const tax=taxBeforeRounding(row,basis);
    assert.equal(tax,raw);
    assert.equal(taxBeforeRounding(edited,basis),raw);
    const text=calculatorTradePreview(row.kind,"",row.qty,tax,Number(row.price));
    assert.ok(text.includes("조정 세액 299원")&&text.includes("세액 "+delta+"원"),text);
    assert.equal(taxBeforeRounding({...row,tax:"300"},basis),"300");
    for(const key of ["party","kind","sku"])assert.equal(taxBeforeRounding({...row,[key]:"other"},basis),"299");
  }
  console.log("PASS calculator reopens a rounded product with its own entered tax and exact adjustment");
  assert.equal(taxForRepricedLine(edited,up),"296");
  assert.equal(taxForRepricedLine(edited,down),"301");
  assert.equal(taxForRepricedLine({...row,qty:"6"},up),"296");
  assert.equal(taxForRepricedLine({...edited,tax:"310"},up),"310");
  assert.equal(taxForRepricedLine(edited,null),"299");
  for(const key of ["party","kind","sku"])assert.equal(taxForRepricedLine({...edited,[key]:"other"},up),"299");
  for(const [basis,expected] of [[up,3260],[down,3270]]){
    const adjusted=roundItemGross(edited.qty,edited.price,taxForRepricedLine(edited,basis));
    assert.equal(adjusted.gross,expected);
    const next=lineRoundingBasis({...edited,tax:String(adjusted.tax)},null,adjusted);
    const restored=taxForRepricedLine({...row,tax:next.tax},next);
    assert.deepEqual(roundItemGross(row.qty,row.price,restored),basis.change);
  }
  console.log("PASS quantity and price edits reapply rounding to the original line tax without drift");
  const next={...row,party:"S2"};
  for(const [basis,raw] of [[up,"296"],[down,"301"]]){
    const pending=retainedRoundingBasis({...row,party:""},basis);
    const same=retainedRoundingBasis(next,pending);
    assert.equal(same.party,"S2");
    assert.equal(basis.party,"S1");
    assert.equal(taxForRepricedLine({...next,price:"2966"},same),raw);
    for(const change of [{price:"2962"},{qty:"2"},{tax:"300"},{sku:"LID"},{kind:"purchase"}])
      assert.equal(retainedRoundingBasis({...next,...change},basis),null);
  }
  console.log("PASS changing only the party on a retained manual item never compounds the displayed adjustment");
}
{
  assert.deepEqual(roundItemGross("1","2961","296"),{before:3257,gross:3260,tax:299,delta:3});
  assert.deepEqual(roundItemGross("3","1001","300"),{before:3303,gross:3300,tax:297,delta:-3});
  assert.equal(roundItemGross(1,3000,255).gross,3260);
  assert.equal(roundItemGross(1,3000,254).gross,3250);
  assert.equal(roundItemGross(1,3000,250),null);
  assert.equal(roundItemGross(1,3000,""),null);
  assert.match(roundItemGross(1,3003,0).error,/음수/);
  assert.match(roundItemGross(1,3007,0,true).error,/면세/);
  assert.match(roundItemGross(1,999999999999,0).error,/12자리/);
  for(let i=0;i<10;i++){
    const change=roundItemGross(1,3000,250+i);
    const amount=change?.gross??3250;
    assert.equal(amount,i<5?3250:3260);
    assert.equal(amount,3000+(change?.tax??250));
    assert.equal(roundItemGross(1,3000,amount-3000),null);
  }
  const entry=roundedManualAmounts(manualAmounts("3","335","","round"));
  assert.deepEqual([entry.price,entry.supply,entry.tax,entry.gross],[335,1005,105,1110]);
  console.log("PASS item gross rounds half up to ten won once per row and only changes tax");
}
import {calculatorBookPreview,calculatorTradePreview,cashBookPreview,cashReportHint} from "../static/erp/ledger.js";
{
  const review=calculatorTradePreview;
  assert.equal(review("sale","shipping","1","290",3500),"배송비 · 공급가액 3,500원 · 기존 세액 290원 · 예상 합계 3,790원");
  assert.equal(review("purchase","fee","1","0",3500),"수수료 · 공급가액 3,500원 · 기존 세액 0원 · 예상 합계 3,500원");
  assert.equal(review("sale","","12","3000",2500),"수량 12 · 공급가액 30,000원 · 기존 세액 3,000원 · 예상 합계 33,000원");
  assert.match(review("sale","shipping","2","0",300),/수량을 확인/);
  assert.match(review("sale","other","1","0",300),/비용 항목/);
  assert.match(review("sale","","1","",300),/세액을 입력/);
  assert.match(review("purchase","","2","1",500000000000),/1조/);
  assert.match(review("purchase","","1","1",999999999999),/1조/);
  for(const kind of ["expense","receipt","sale_return"])assert.equal(review(kind,"","1","1",20),"");
  for(const price of [undefined,0,-1,0.5])assert.equal(review("sale","","1","1",price),"");
  console.log("PASS manual calculator separates charge or quantity, retained tax and projected total for the current line");
}
{
  const book={name:"본사 현금",balance:"500"};
  assert.equal(calculatorBookPreview(book,"expense",700),"본사 현금 · 출금 · 장부 잔액 500원 → 확정 후 예상 -200원 · 이 전표만 반영");
  assert.equal(calculatorBookPreview(book,"income",700),"본사 현금 · 입금 · 장부 잔액 500원 → 확정 후 예상 1,200원 · 이 전표만 반영");
  for(const kind of ["receipt","payment","sale","purchase"])assert.equal(calculatorBookPreview(book,kind,700),"");
  assert.equal(calculatorBookPreview(null,"income",500),"");
  assert.equal(calculatorBookPreview(book,"income",undefined),"");
  assert.equal(calculatorBookPreview({...book,balance:null},"expense",700),"");
  console.log("PASS calculator previews a valid direct cash amount against its selected book only");
}
{
  const book={name:"<b>9,876원 & 현금</b>",balance:"1500"};
  const preview=(kind,value)=>calculatorBookPreview(book,kind,value,true);
  const income=preview("income",1200);
  assert.ok(income.startsWith("&lt;b&gt;9,876원 &amp; 현금&lt;/b&gt; · "));
  assert.match(income,/<span data-trade-tone="income">입금<\/span>/);
  assert.equal(income.match(/data-amount=/g).length,2);
  assert.match(income,/<span data-amount="positive">2,700원<\/span>/);
  assert.match(preview("expense",1500),/<span data-amount="zero">0원<\/span>/);
  assert.match(preview("expense",2500),/<span data-amount="negative">-1,000원<\/span>/);
  assert.equal(preview("sale",2500),"");
  assert.equal(preview("income","2+2"),"");
  console.log("PASS calculator separates the book name and direction from signed won amounts");
}
{
  const books=[{id:"1",name:"예금",feed:true}];
  assert.equal(cashReportHint(books,"1"),"");
  books.push({id:"2",name:"현금",profile:{report_class:"deposit"}});
  assert.equal(cashReportHint(books,"2"),"일일 보고 구분 · 예금");
  assert.equal(cashReportHint(books,"1"),"일일 보고 구분 · 미분류");
  assert.equal(cashReportHint(books,"missing"),"");
  assert.equal(cashReportHint(books,""),"");
}
{
  for(const kind of ["income","receipt","purchase_refund","expense","payment","sale_refund"]){
    const incoming=["income","receipt","purchase_refund"].includes(kind);
    assert.ok(cashBookPreview({balance:-500},kind,"1100").includes(incoming?"예상 600원":"예상 -1,600원"));
    assert.ok(cashBookPreview({balance:-500},kind,1100,"reverse").includes(incoming?"예상 -1,600원":"예상 600원"));
  }
  for(const value of ["","-1","1.5","1e3","0","1000000000000"])
    assert.equal(cashBookPreview({balance:0},"income",value),"");
  assert.equal(cashBookPreview({balance:0},"sale_credit",100),"");
  assert.equal(cashBookPreview(null,"receipt",100),"");
  assert.equal(cashBookPreview({balance:0},"income",100,"discard"),"");
}
import {returnOutstandingPreview,returnSourceLabel,returnReleasePreview,returnPendingPreview} from "../static/erp/ledger.js";
{
  const row={kind:"sale",remaining:1700};
  assert.equal(returnPendingPreview(row,1100n,0n),"");
  assert.match(returnPendingPreview(row,1100n,400n),/추가 수금 가능 200원/);
  assert.match(returnPendingPreview({...row,kind:"purchase"},1100n,600n),/추가 지급 가능 0원/);
  assert.match(returnPendingPreview(row,1100n,800n),/200원 초과/);
  assert.match(returnPendingPreview(row,2200n,800n),/800원 초과/);
  assert.equal(returnPendingPreview(row,1100,1100n,0),"");
  assert.equal(returnPendingPreview(row,1100,1500n,0),returnPendingPreview(row,1100,400n));
  assert.equal(returnPendingPreview(row,2200,2500n,500),returnPendingPreview(row,2200,800n));
  assert.equal(returnPendingPreview(row,2200,2500n,400),"");
  assert.equal(returnPendingPreview({...row,reversal_id:"cancel"},1100n,400n),"");
  console.log("PASS pending allocations affect post-return capacity without adding to paid credit");
}
{
  const source={kind:"sale",id:"s",reference:"A-2",voucher_ref:"A",party_id:"S",trade_date:"2026-12-26"};
  const row={kind:"sale_return",target_id:"s",party_id:"S"};
  assert.equal(returnSourceLabel(source,row),"원전표 A · A-2 · 2026-12-26");
  const grouped={...source,reference:"A",manual_group:"g",voucher_line:2,sku_id:"pan"};
  const linkedReturn={...row,sku_id:"pan"};
  assert.equal(returnSourceLabel(grouped,linkedReturn),"원전표 A · 2행 · 2026-12-26");
  assert.equal(returnSourceLabel({...grouped,voucher_line:"2"},linkedReturn),"원전표 A · 2행 · 2026-12-26");
  for(const change of [{voucher_line:0},{voucher_line:1.5},{sku_id:"lid"},{manual_group:null},{balju_order:"B"}])
    assert.equal(returnSourceLabel({...grouped,...change},linkedReturn),"원전표 A · 2026-12-26");
  assert.equal(returnSourceLabel(grouped,{...linkedReturn,movement_id:"m"}),"원전표 A · 2026-12-26");
  console.log("PASS manual return source identifies the voucher line for matching products only");
  assert.equal(returnSourceLabel({...source,kind:"purchase",voucher_ref:"A-2"},{...row,kind:"purchase_return"}),
    "원전표 A-2 · 2026-12-26");
  for(const change of [{target_id:"other"},{party_id:"P"},{kind:"receipt"},{kind:"purchase_return"}])
    assert.equal(returnSourceLabel(source,{...row,...change}),"");
  assert.equal(returnSourceLabel(null,row),"");
  const sale={...source,state:"posted",quantity:6,sku_id:"pan"};
  const draft={...row,id:"d",sku_id:"pan",state:"draft",quantity:3,tax:0};
  const other={...draft,id:"o",state:"posted",quantity:1};
  assert.match(returnReleasePreview(sale,draft,"discard",[draft,other]),/원전표 잔여 2 → 5/);
  assert.match(returnReleasePreview(sale,other,"reverse",[draft,other]),/원전표 잔여 2 → 3/);
  const catalog={finance:{products:[{id:"lid",unit:"개"},{id:"pan",unit:"세트"}]}};
  assert.match(returnReleasePreview(sale,other,"reverse",[draft,other],catalog),/원전표 잔여 2세트 → 3세트/);
  assert.match(returnReleasePreview(sale,draft,"discard",[draft,other],catalog),/원전표 잔여 2세트 → 5세트/);
  const partial={...draft,tax:101};
  const original={...sale,tax:300,remaining:2200};
  const rows=[partial,{...other,tax:49},{...other,id:"void",reversal_id:"x",tax:50}];
  assert.match(returnReleasePreview(original,partial,"discard",rows),/반품 가능 세액 150원 → 251원 · 원전표 미수금 2,200원 변동 없음/);
  const outbound={...partial,kind:"purchase_return"};
  assert.match(returnReleasePreview({...original,kind:"purchase",remaining:0},outbound,"discard",[outbound]),/미지급금 0원 변동 없음/);
  assert.doesNotMatch(returnReleasePreview({...original,tax:10},partial,"discard",rows),/반품 가능 세액/);
  assert.doesNotMatch(returnReleasePreview(original,rows[1],"reverse",rows),/변동 없음/);
  assert.equal(returnReleasePreview(sale,other,"discard",[draft,other]),"");
  assert.equal(returnReleasePreview(sale,draft,"discard",[other]),"");
  assert.equal(returnReleasePreview({...sale,movement_id:"ship"},draft,"discard",[draft]),"");
  const ship={operation:"ship",action_id:"ship",reservation_id:"r",sku_id:"pan",party_id:"S",created_at:"09"};
  const back={...ship,operation:"return",action_id:"m",quantity:4,created_at:"10"};
  const linked={...draft,movement_id:"m"};
  const shipped={...sale,movement_id:"ship",tax:0};
  const outboundMove={...ship,quantity:6,line_ref:"line"};
  const receipt={...back,line_ref:"line"};
  const stock={id:"W",code:"PAN"};
  const order={id:"r",party_id:"S",stock_id:"W",line_ref:"line",quantity:6,shipped:6,remaining:0,returned:4};
  const release=(moves,rows=[shipped,linked],entry=linked,permissions=["erp_view"],origin=shipped,orders=[order])=>
    returnReleasePreview(origin,entry,entry.state==="posted"?"reverse":"discard",rows,{
      permissions,stock:[stock],orders,fulfilment:moves,finance:{entries:rows,products:[{id:"pan",code:"PAN"}]}});
  const preview=m=>release([outboundMove,{...m,line_ref:"line"}]);
  assert.match(preview(back),/회수분 중 반입 가능 1 → 4/);
  assert.equal(preview({...back,party_id:"other"}),"");
  assert.equal(preview({...back,created_at:"08"}),"");
  const next={...receipt,action_id:"next",quantity:1};
  const first={...receipt,quantity:3};
  const moves=[outboundMove,first,next];
  assert.match(release(moves),/회수분 중 반입 가능 1 → 4 · 해당 회수 건 0 → 3 · 물류 재고 변동 없음/);
  const committed={...linked,state:"posted"};
  assert.match(release(moves,[shipped,committed],committed),/전표 취소 후 예상.*해당 회수 건 0 → 3/);
  for(const bad of [[...moves,next],[outboundMove,first],[outboundMove,next],[]])
    assert.equal(release(bad),"");
  assert.equal(release(moves,undefined,undefined,[]),"");
  assert.equal(release(moves,undefined,undefined,undefined,undefined,[{...order,returned:5}]),"");
  assert.equal(release(moves,[shipped,linked],{...linked,quantity:1}),"");
  assert.equal(release(moves,[shipped,linked],{...linked,movement_id:"next"}),"");
  assert.equal(release(moves,[shipped,linked],linked,undefined,{...shipped,quantity:8}),"");
  const unrelated={...other,id:"bad",movement_id:"next",party_id:"X"};
  assert.equal(release(moves,[shipped,linked,unrelated]),"");
  for(const change of [{quantity:-1},{quantity:0},{quantity:"1"},{id:""},{party_id:"Q"},{kind:"purchase_return"},{sku_id:"lid"}])
    assert.equal(returnReleasePreview(sale,draft,"discard",[draft,{...other,...change}]),"");
  assert.equal(returnReleasePreview(sale,draft,"discard",[draft,other,other]),"");
  assert.equal(returnReleasePreview(sale,{...draft,quantity:4},"discard",[draft,other]),"");
  console.log("PASS a released return restores only its own receipt in a verified movement snapshot");
  assert.equal(returnReleasePreview(sale,draft,"discard",[draft,{...draft,state:"discarded"}]),"");
  const freight={...sale,sku_id:null,cost_type:"shipping",quantity:1,price:2961,tax:296,gross:3257,remaining:3257};
  const reduction={...draft,sku_id:null,quantity:1,price:2961,tax:296,gross:3257};
  const released=(original,row,op="discard")=>returnReleasePreview(original,row,op,[original,row]);
  const feeNote=released(freight,reduction);
  assert.match(feeNote,/택배비 감액 가능액 0원 → 3,257원 · 상품 수량 변동 없음/);
  assert.match(feeNote,/원전표 미수금 3,257원 변동 없음/);
  assert.doesNotMatch(feeNote,/잔여 0 → 1|3,260/);
  assert.match(released({...freight,kind:"purchase",cost_type:"fee"},
    {...reduction,state:"posted",kind:"purchase_return"},"reverse"),/수수료 감액 가능액 0원 → 3,257원/);
  for(const patch of [{tax:295},{price:2962},{gross:3260},{manual_stock_id:"W"}])
    assert.equal(released(freight,{...reduction,...patch}),"");
  console.log("PASS freight and fee releases use the original gross without implying a product return");
  console.log("PASS return source uses the exact original entry and matching party and direction");
}
{
  const sale={kind:"sale",remaining:3300};
  assert.equal(returnOutstandingPreview(sale,1100n),"원전표 미수금 3,300원 → 확정 후 예상 2,200원");
  assert.equal(returnOutstandingPreview({...sale,kind:"purchase"},4400,1100),"원전표 미지급금 3,300원 → 확정 후 예상 0원");
  assert.match(returnOutstandingPreview({...sale,remaining:0},1100,1100),/미수금 0원 → 확정 후 예상 0원/);
  assert.match(returnOutstandingPreview(sale,4400,0),/다시 확인/);
  for(const invalid of [null,{kind:"sale"},{...sale,reversal_id:"x"},{...sale,kind:"payment"}])
    assert.equal(returnOutstandingPreview(invalid,100),"");
}
import {expiredDraftPlan,reviewDueDecision} from "../static/erp/ledger.js";
{
  const option={disabled:false},note={};
  const select={value:"register",dataset:{planned:"2026-12-31"},focus(){this.focused=true;},
    querySelector:()=>option,closest:()=>({querySelector:()=>note})};
  assert.equal(reviewDueDecision(select,"2026-12-31"),true);
  assert.equal(select.value,"register");
  assert.equal(reviewDueDecision(select,"2027-01-01"),false);
  assert.equal(select.value,"");
  assert.equal(option.disabled,true);
  assert.equal(select.focused,true);
  assert.match(note.textContent,/예정일이 지났습니다/);
  select.value="skip";
  assert.equal(reviewDueDecision(select,"2027-01-01"),true);
  console.log("PASS an expired payment plan never silently switches to skipping it at posting");
}
{
  const draft={op:"draft",request:"first",duePlan:{planned:"2026-12-31",amount:1200,note:"검토"}};
  const sent=JSON.stringify(draft),next="2027-01-01";
  assert.equal(expiredDraftPlan(draft,"2026-12-31"),false);
  assert.equal(expiredDraftPlan(draft,next),true);
  assert.equal(expiredDraftPlan({...draft,duePlan:null},next),false);
  assert.equal(expiredDraftPlan({...draft,op:"post"},next),false);
  assert.equal(expiredDraftPlan(draft,next,sent),false);
  assert.equal(expiredDraftPlan({...draft,request:"other"},next,sent),true);
  assert.equal(expiredDraftPlan({...draft,memo:"변경"},next,sent),true);
  console.log("PASS midnight rechecks the applied plan but preserves an exact unacknowledged retry");
}
import {returnPickerReview,recoveryRegistration,shipmentRegistration,shipmentDateWarning,shipmentSourceWarning,fileSupplyPrice,fileDraftCandidates,fileCandidateComparison,fileReviewTokens,shipmentRefreshError,originConflictText} from "../static/erp/ledger.js";
{
  const row={uid:"L",order:"A",qty:2,sale:{amount:2400}};
  const file={row,side:"sale",sku:{id:"S"}};
  const entry={kind:"sale",party_id:"P",sku_id:"S",state:"posted",quantity:2,gross:2400,trade_date:"2026-12-16",reference:"V"};
  assert.equal(fileSupplyPrice(3257,"1","3257",""),null);
  assert.equal(fileSupplyPrice(3257,"1","2961","299"),null);
  assert.equal(fileSupplyPrice(3257,"1","2961","296"),2961);
  assert.equal(fileSupplyPrice(3257,"1","3257","0"),3257);
  const matches=patch=>fileDraftCandidates([{...entry,...patch}],file,"P","2026-12-23").length;
  assert.equal(matches({}),1);
  assert.equal(matches({trade_date:"2026-12-30",state:"draft",movement_id:"M"}),1);
  for(const patch of [{balju_link:"K"},{balju_line:"Q"},{reversal_id:"R"},{state:"discarded"},
      {quantity:3},{gross:2401},{trade_date:"2026-12-31"},{kind:"purchase"},{sku_id:"T"},{party_id:"X"}])
    assert.equal(matches(patch),0);
  const odd={...file,row:{...file.row,sale:{...file.row.sale,amount:2397}}};
  assert.equal(fileDraftCandidates([{...entry,gross:2400}],odd,"P","2026-12-23").length,1);
  assert.equal(fileDraftCandidates([{...entry,gross:2401}],odd,"P","2026-12-23").length,0);
  console.log("PASS file draft candidates respect the seven-day window, amount and linkage");
  for(const side of ["purchase","sale"]){
    const source={side,row:{qty:3,[side]:{ok:true,price:3257,amount:9771}}};
    const describe=(quantity,gross)=>fileCandidateComparison(source,{quantity,gross});
    assert.equal(describe(3,9770),"전체 수량 · 같은 수량 원본 9,771원 대비 -1원 · 10원 반올림 계산과 일치");
    assert.equal(describe(1,3260),"일부 수량 · 같은 수량 원본 3,257원 대비 +3원 · 10원 반올림 계산과 일치");
    assert.equal(describe(2,6510),"일부 수량 · 같은 수량 원본 6,514원 대비 -4원 · 10원 반올림 계산과 일치");
    assert.equal(describe(2,6599),"일부 수량 · 같은 수량 원본 6,514원 대비 +85원");
    assert.equal(describe(3,9771),"전체 수량 · 같은 수량의 원본 금액과 일치");
    assert.equal(describe(1,3257),"일부 수량 · 같은 수량의 원본 금액과 일치");
    for(const qty of [0,4,null,1.5])assert.match(describe(qty,3260),/확인 필요/);
    source.row[side].amount=9772;
    assert.match(describe(1,3260),/확인 필요/);
  }
  console.log("PASS file candidate review compares partial and full quantities separately before attributing differences");
  const prior=[{id:"b",state:"draft"},{id:"a",state:"posted"}];
  assert.deepEqual(fileReviewTokens(prior),["a:posted","b:draft"]);
  assert.deepEqual(fileReviewTokens(prior),fileReviewTokens([...prior].reverse()));
  assert.notDeepEqual(fileReviewTokens(prior),fileReviewTokens([prior[1],{id:"b",state:"posted"}]));
  assert.notDeepEqual(fileReviewTokens(prior),fileReviewTokens([prior[1],{id:"c",state:"draft"}]));
  console.log("PASS file draft reason follows candidate identity and state regardless of display order");
  const move={operation:"ship",action_id:"M",reservation_id:"O",party_id:"P",sku_id:"S",quantity:2,line_ref:"child",moved_on:"2026-12-15"};
  const order={id:"O",line_ref:"child",party_id:"P",stock_id:"W",component_line:"L",balju_order:"A",
    quantity:5,remaining:2,shipped:2,returned:0};
  const db={permissions:["erp_view"],orders:[order],fulfilment:[move],stock:[{id:"W",code:"PAN"}],
    finance:{products:[{id:"S",code:"PAN"}]}};
  const warn=patch=>shipmentRefreshError(db,{...db,...patch},move);
  assert.equal(warn({}),"");
  for(const patch of [{permissions:[]},{fulfilment:[]},{orders:[]},{orders:[{...order,stock_id:"Z"}]},
      {fulfilment:[{...move,quantity:1}]},{fulfilment:[{...move,action_id:"M2"}]}])assert.ok(warn(patch));
  const returned={...move,action_id:"R",operation:"return",quantity:1};
  const partial={...move,action_id:"M2",quantity:1};
  const shipments={orders:[{...order,quantity:5,remaining:1,shipped:3,returned:1}],fulfilment:[move,partial,returned]};
  assert.equal(warn(shipments),"");
  for(const patch of [{permissions:"erp_view"},{stock:[...db.stock,...db.stock]},{stock:[]},
      {orders:[order,order]},{orders:[{...order,shipped:1}]},{orders:[{...order,returned:1}]},
      {fulfilment:[move,move]},{fulfilment:[move,{...move,action_id:"Z",reservation_id:"?"}]},
      {fulfilment:[move,{...partial,quantity:0}]},{fulfilment:[null]},
      {...shipments,fulfilment:[move,returned]},{...shipments,fulfilment:[move,partial]},
      {...shipments,fulfilment:[move,partial,{...returned,party_id:"other"}]},
      {...shipments,fulfilment:[move,partial,{...returned,sku_id:"another"}]}])assert.ok(warn(patch));
  console.log("PASS shipment refresh reconciles unique warehouse, reservation, split shipment and return rows before use");
  const check=(patch,viaFile=true)=>originConflictText({...db,finance:{entries:[{...entry,...patch}]}},
    viaFile?file:null,viaFile?null:move,"P");
  const linked={balju_line:"L",balju_order:"A"};
  assert.match(check(linked),/확정 V/);
  assert.match(check({movement_id:"M",state:"draft"},false),/초안 V/);
  assert.match(check({movement_id:"M"}),/확정 V/);
  assert.equal(check({movement_id:"M2"},false),"");
  const recovered={...db,...shipments,finance:{products:[{id:"S",unit:"개"}],entries:[]}};
  assert.match(originConflictText(recovered,null,move,"P"),/회수 1개.*출고.*확인/);
  assert.doesNotMatch(originConflictText({...recovered,finance:{entries:[{...entry,movement_id:"M"}]}},null,move,"P"),/회수 1개/);
  assert.equal(check({...linked,reversal_id:"R"}),"");
  assert.equal(check({...linked,kind:"purchase"}),"");
  for(const patch of [{...linked,party_id:"Q"},{...linked,balju_order:"B"},{movement_id:"M",sku_id:"part"}]){
    assert.match(check(patch),/확인/);
    assert.doesNotMatch(check(patch),/V/);
  }
  console.log("PASS refresh verifies the exact shipment and detects kit parent billing without revealing mismatched vouchers");
}
{
  const original={line_ref:"L01",stock_id:"A"};
  const check=change=>shipmentSourceWarning({...original,...change},original,"A");
  assert.equal(check({}),"");
  assert.match(check({line_ref:"L1"}),/주문행/);
  assert.match(check({stock_id:"B"}),/창고/);
  assert.match(check({balju_order:"001"}),/발주모아/);
  for(const field of ["component_parent","component_line","component_id"])
    assert.match(check({[field]:"K"}),/세트/);
  assert.match(shipmentSourceWarning(undefined,original,"A"),/수주/);
  console.log("PASS shipment source changes");
}
{
  const ship="2026-12-20",sale="2026-12-21";
  const closed={party:"S",side:"sale",start:sale,end:sale};
  const check=(periods,date=sale,min=ship)=>shipmentDateWarning(periods,"S",date,min);
  for(const invalid of [undefined,null,{},[{}],[{...closed,end:ship}]])
    assert.match(check(invalid),/마감 기간을 확인/);
  assert.match(check([],sale,""),/출고일을 확인/);
  assert.match(check([],"2026-12-19"),/출고일/);
  assert.match(check([closed]),/정산 마감/);
  assert.equal(check([closed],ship),"");
  assert.equal(check([{...closed,side:"purchase"}]),"");
  assert.equal(check([{...closed,party:"T"}]),"");
  const move={moved_on:ship,action_id:"A"};
  const reg=(entries=[],closedPeriods=[],asOf="2026-12-22T15:00:00Z")=>
    shipmentRegistration({asOf,finance:{closedPeriods,entries}},"S",move);
  assert.equal(reg().today,"2026-12-23");
  assert.equal(reg().warning(ship),"");
  assert.equal(reg().warning(sale),"");
  assert.match(reg().warning(""),/등록일자/);
  assert.match(reg().warning("2026-12-19"),/출고일/);
  assert.match(reg().warning("2026-12-24"),/오늘/);
  assert.match(reg([],[closed]).warning(sale),/정산 마감/);
  assert.equal(reg().priceThrough(sale),sale);
  assert.equal(reg([],[closed]).priceThrough(sale),"");
  assert.equal(reg().priceThrough("2026-12-24"),"");
  assert.equal(reg().priceThrough(""),"");
  assert.match(reg([],[],"").warning(ship),/다시 조회/);
  const reversal={movement_id:"A",reversal_id:"R",state:"posted",reversed_on:sale};
  assert.equal(reg([{...reversal,movement_id:"B"}]).min,ship);
  assert.equal(reg([{...reversal,state:"discarded"}]).min,ship);
  const reapply=reg([{...reversal,reversed_on:"2026-12-22"},reversal]);
  assert.equal(reapply.min,"2026-12-22");
  assert.match(reapply.warning(sale),/취소한/);
  assert.equal(reapply.warning(reapply.min),"");
  assert.match(reg([{...reversal,reversed_on:null}]).warning(sale),/취소일/);
  for(const reversed_on of ["2026-12-19","2026-12-24",null])
    assert.match(reg([{...reversal,reversed_on}]).issue,/취소일/);
  assert.equal(reapply.issue,"");
  const snapshot={asOf:"2026-12-22T15:00:00Z",finance:{entries:[],closedPeriods:[]}};
  for(const moved_on of ["0001-01-01","9999-12-31","2026-12-24","2026-02-29"])
    assert.match(shipmentRegistration(snapshot,"S",{...move,moved_on}).issue,/출고일/);
  assert.match(tradeDateReview([],"S","sale",sale,reapply.min,false,move).warning,/취소일 2026-12-22/);
  assert.equal(tradeDateReview([],"S","sale",reapply.min,reapply.min,false,move).warning,"");
  const returned={...move,operation:"return",party_id:"S",sku_id:"P",moved_on:sale};
  const credit=(entries,trade_date=ship,m=returned)=>recoveryRegistration(
    {...snapshot,finance:{entries}},{party_id:"S",sku_id:"P",trade_date},m);
  const last={...reversal,reversed_on:"2026-12-22"};
  assert.equal(credit([last]).min,last.reversed_on);
  assert.equal(credit([last]).relinked,true);
  assert.equal(credit([last],last.reversed_on).reason,"원전표 거래일");
  assert.equal(credit([last],"2026-12-23").min,"2026-12-23");
  assert.equal(credit([last],ship,{...returned,action_id:"B"}).min,sale);
  assert.equal(credit([{...last,state:"discarded"}]).reason,"회수일");
  assert.match(credit([{...last,reversed_on:null}]).issue,/취소일/);
  assert.match(credit([],ship,{...returned,sku_id:"Q"}).issue,/원매출/);
  assert.match(credit([],ship,{...returned,moved_on:"9999-12-31"}).issue,/회수일/);
  console.log("PASS exact recovery reversal, original sale, sibling and invalid date");
  console.log("PASS sale registration uses server day and exact shipment reversal and closing limits");
  console.log("PASS shipment sale date needs a known shipping day and validated closing periods");
}
{
  const sale={kind:"sale",id:"origin",party_id:"S",sku_id:"pan",trade_date:"2026-12-20"};
  const day="2026-12-21",today="2026-12-23",early="2026-12-19";
  const linked={...sale,movement_id:"ship"};
  const ship={operation:"ship",action_id:"ship",reservation_id:"r",party_id:"S",sku_id:"pan",created_at:"01"};
  const first={...ship,operation:"return",action_id:"first",created_at:"02",moved_on:day,quantity:2};
  const second={...first,action_id:"second",created_at:"03"};
  const reversal={state:"posted",movement_id:"second",reversal_id:"undo",reversed_on:today};
  const closed={party:"S",side:"purchase",start:day,end:day};
  const review=(quick,journal,preferred,entries=[reversal])=>returnPickerReview(
    {asOf:"2026-12-22T15:00:00Z",finance:{entries,closedPeriods:[closed]}},
    quick,journal,today,()=>recoveryIndex([ship,first,second],entries),preferred);
  assert.match(review(null,early)(sale),/원전표 거래일 2026-12-20/);
  assert.equal(review(day,early)(sale),"");
  assert.equal(review(sale.trade_date,null)(sale),"");
  assert.equal(review(null,early)(linked),"");
  assert.equal(review(null,early)({...sale,balju_line:"order-item"}),"");
  assert.match(review(early,null)({...sale,balju_link:"order"}),/원전표 거래일/);
  assert.match(review(day,null)({...sale,kind:"purchase"}),/매입 정산 마감/);
  assert.equal(review(day,null)({...sale,kind:"purchase",party_id:"T"}),"");
  assert.match(review(sale.trade_date,null)(linked),/회수일 2026-12-21/);
  assert.equal(review(day,null)(linked),"");
  const keep={original:"origin",action:"second"};
  assert.match(review(day,null,keep)(linked),/기존 전표 취소일 2026-12-23/);
  assert.equal(review(day,null,{...keep,original:"other"})(linked),"");
  assert.equal(review(today,null,keep)(linked),"");
  assert.match(review(day,null,keep,[{...reversal,reversed_on:null}])(linked),/취소일을 확인/);
  assert.equal(review(day,null,keep,[{...reversal,state:"discarded"}])(linked),"");
  console.log("PASS return picker reviews initial dates by source, recovery and closed trade period");
}
import {draftReturnReview,saleLookupAvailable,parentSaleBalance,linkedLedgerReturns,linkedReturnRoom,purchaseNet,saleLookupOrder,saleLookupDates,saleLookupMatcher,saleLookupQuery,saleOrderPeriod,saleOrderBounds,saleMovementDay,orderDetailIndex,orderDetailPrice,orderPriceNotes,saleOrderIdentityMatcher,saleOrderVouchers,saleLookupTotals,saleReturnableUnits,saleReturnableText} from "../static/erp/ledger.js";
{
  const sale={id:"s",kind:"sale",state:"posted",party_id:"A",sku_id:"SKU",quantity:10,gross:11000,balju_order:"O",balju_line:"L"};
  const ret={id:"r",target_id:"s",kind:"sale_return",state:"posted",party_id:"A",sku_id:"SKU",quantity:2,gross:2200};
  const pending={...ret,id:"r2",state:"draft",quantity:1,gross:1100};
  const entries=[sale,ret,pending,...[{movement_id:"move"},{reversal_id:"void"},{state:"discarded"},
    {party_id:"B"},{sku_id:"P"},{target_id:"other"},{kind:"purchase_return"}].map((edit,i)=>({...ret,id:"e"+i,...edit}))];
  const lookup=linkedLedgerReturns(entries);
  const review=rows=>draftReturnReview({entries:rows,products:[{id:sale.sku_id,unit:"개"}]});
  const current=review(entries);
  assert.match(current.linked(sale),/반입 확정 2 − 초안 1 = 장부상 반입 가능 7개 · 재고 수불과 별도/);
  assert.equal(current.linked({...sale,id:"other"}),"");
  assert.equal(current.linked({...sale,balju_line:"other"}),"");
  assert.equal(current.priceIssue(sale),"");
  assert.match(current.priceIssue({...sale,balju_line:"other"}),/원전표 내용/);
  assert.match(review([{...sale,reversal_id:"rev"}]).priceIssue(sale),/취소/);
  assert.match(review([sale,sale]).priceIssue(sale),/전표 식별자/);
  assert.equal(current.linked({...sale,movement_id:"ship"}),"");
  assert.equal(current.price({...sale,quantity:9}),"");
  const partial=review([sale,ret,pending]);
  assert.equal(partial.price(sale),"반입 확정 2 · 반입 초안 1");
  assert.equal(partial.price(sale,true),"반입 확정 2 · 반입 초안 1 · 장부상 반입 가능 7개");
  assert.equal(partial.price({...sale,balju_line:"other"},true),"");
  assert.equal(review([sale,{...ret,reversal_id:"cancel"}]).price(sale,true),"");
  assert.equal(review([sale,{...ret,quantity:10}]).price(sale,true),"전량 반입 완료 · 장부상 반입 가능 0개");
  assert.equal(review([sale,{...pending,quantity:10}]).price(sale,true),"반입 초안 10 · 장부상 반입 가능 0개");
  for(const patch of [{sku_id:"Q"},{quantity:11},{quantity:-1},{quantity:0},{party_id:"other"}])
    assert.equal(review([sale,{...ret,...patch}]).price(sale,true),"반품 수량 확인 필요");
  assert.equal(partial.priceRoom(sale),"원전표 10 − 반입 확정 2 − 초안 1 = 장부상 반입 가능 7개 (조회 기준)");
  assert.equal(partial.priceRoom({...sale,balju_line:"changed"}),"");
  assert.equal(review([sale]).priceRoom(sale),"");
  assert.equal(review([sale,{...ret,reversal_id:"cancel"}]).priceRoom(sale),"");
  assert.match(review([sale,{...ret,movement_id:"physical"},pending]).priceRoom(sale),/가능 7개/);
  // Two sales may compete for the same received goods. The ledger balance
  // belongs to a sale, but recovery allocations span the whole order line.
  const shipped={...sale,movement_id:"ship"};
  const credit={...ret,movement_id:"receive"};
  const second={...shipped,id:"s2",movement_id:"ship2",quantity:3};
  const shared={...credit,id:"r3",target_id:"s2",state:"draft",quantity:1};
  const ship={operation:"ship",action_id:"ship",reservation_id:"O",party_id:"A",sku_id:"SKU",
    line_ref:"L",quantity:10,created_at:"01"};
  const receipt={...ship,operation:"return",action_id:"receive",quantity:4,created_at:"03"};
  const moves=[ship,{...ship,action_id:"ship2",quantity:3,created_at:"02"},receipt];
  const snapshot={permissions:["erp_view","erp_finance_view"],stock:[{id:"W",code:"PAN"}],
    orders:[{id:"O",line_ref:"L",stock_id:"W",party_id:"A",quantity:13,remaining:0,shipped:13,returned:4}],
    fulfilment:moves};
  const inspect=(extra=shared,changes={})=>{
    const finance={entries:[shipped,credit,second,extra],products:[{id:"SKU",unit:"개",code:"PAN"}]};
    return draftReturnReview(finance,{...snapshot,finance,...changes});
  };
  const checked=inspect();
  assert.match(checked.priceRoom(shipped),/장부상 반입 가능 8개 · 회수분 중 반입 가능 1개/);
  assert.match(checked.price(shipped,true),/장부상 반입 가능 8개 · 회수분 중 반입 가능 1개/);
  assert.equal(checked.price(shipped,false),"반입 확정 2");
  assert.match(checked.priceRoom(second),/장부상 반입 가능 2개 · 회수분 중 반입 가능 1개/);
  assert.match(inspect({...shared,quantity:2}).priceRoom(shipped),/회수분 중 반입 가능 0개/);
  for(const change of [{reversal_id:"X"},{state:"discarded"}]){
    assert.match(inspect({...shared,...change}).priceRoom(shipped),/회수분 중 반입 가능 2개/);
  }
  for(const invalid of [{permissions:[]},{fulfilment:null},{fulfilment:[...moves,receipt]},
      {fulfilment:moves.slice(0,2)},{fulfilment:[...moves.slice(0,2),{...receipt,created_at:"00"}]},
      {fulfilment:[...moves.slice(0,2),{...receipt,party_id:"B"}]},{finance:{}}]){
    assert.match(inspect(shared,invalid).priceRoom(shipped),/장부상 반입 가능 8개 · 회수 수량 별도 확인/);
  }
  for(const invalid of [{quantity:3},{quantity:-1},{movement_id:"missing"},{party_id:"B"},{target_id:"unknown"}])
    assert.match(inspect({...shared,...invalid}).price(shipped,true),/회수 수량 별도 확인/);
  assert.match(review([shipped,credit]).priceRoom(shipped),/회수 수량 별도 확인/);
  console.log("PASS price lookup separates original sale balances from shared warehouse recovery limits");
  const open=inspect({...shared,reversal_id:"cancel"});
  const awaiting="이 원전표 반입 미배정 · 회수분 중 반입 가능 2개";
  assert.equal(open.price(second,true),awaiting);
  assert.equal(open.priceRoom(second,false),awaiting);
  assert.equal(open.price(second,false),"");
  assert.equal(inspect({...shared,state:"discarded"},{fulfilment:undefined}).priceRoom(second),"");
  const unallocated=inspect({...shared,state:"discarded"},{
    orders:[{...snapshot.orders[0],returned:8}],fulfilment:[...moves.slice(0,2),{...receipt,quantity:8}]});
  assert.equal(unallocated.priceRoom(second,false),"이 원전표 반입 미배정 · 회수분 중 반입 가능 3개");
  const reserved=inspect({...shared,state:"discarded"},{
    orders:[{...snapshot.orders[0],returned:2}],fulfilment:[...moves.slice(0,2),{...receipt,quantity:2}]});
  assert.equal(reserved.priceRoom(second),"");
  console.log("PASS verified unassigned recoveries are capped by that sale and stay out of comparisons");
  for(const change of [{quantity:0},{quantity:11},{quantity:-2},{party_id:"other"},{sku_id:"other"},{kind:"purchase_return"}])
    assert.equal(review([sale,{...ret,...change}]).priceRoom(sale),"반품 수량 확인 필요");
  const purchaseSource={...sale,kind:"purchase"};
  const purchaseReview=review([purchaseSource,{...pending,kind:"purchase_return"}]);
  assert.match(purchaseReview.priceRoom(purchaseSource),/반출 확정 0 − 초안 1 = 장부상 반출 가능 9개/);
  assert.equal(purchaseReview.price(purchaseSource,true),"반출 초안 1 · 장부상 반출 가능 9개");
  console.log("PASS current party price history includes exact remaining quantities without changing comparison labels");
  assert.match(review([sale,ret,ret]).priceRoom(sale),/확인 필요/);
  const canceled=review([sale,{...ret,reversal_id:"x"},pending]);
  assert.equal(canceled.price(sale),"반입 초안 1");
  assert.match(canceled.linked(sale),/장부상 반입 가능 9개/);
  assert.equal(review([sale]).linked(sale),"");
  assert.equal(review([sale,ret,{...ret,quantity:1}]).linked(sale),"반품 수량 확인 필요");
  assert.match(review([sale,{...ret,quantity:11}]).linked(sale),/확인 필요 · 재고/);
  const next={...sale,id:"two",reference:"동일품목"};
  const first=manualLinkSummary([sale,next],null,partial.linked);
  assert.match(first.label,/반입 가능 7개.*외 1건/);
  assert.doesNotMatch(manualLinkSummary([next,sale],null,partial.linked).label,/반입 가능/);
  const linked=lookup(sale);
  assert.deepEqual(linked,[ret,pending]);
  for(const edit of [{movement_id:"move"},{reversal_id:"x"},{state:"draft"},{balju_line:null}])
    assert.deepEqual(lookup({...sale,...edit}),[]);
  assert.match(linkedReturnRoom(sale,linked),/반입 확정 2 − 초안 1 = 장부상 반입 가능 7/);
  assert.match(linkedReturnRoom(sale,[{...ret,quantity:11}]),/확인 필요/);
  const parent={bills:[sale],quantity:10,gross:11000n};
  assert.equal(parentSaleBalance(parent,linked),"본품 매출 확정 10세트 · 반입 확정 2세트 · 반입 초안 1세트 · 순매출 8세트 8,800원");
  assert.match(parentSaleBalance({...parent,bills:[{...sale,state:"draft"}]},[]),/초안 · 순매출 미반영/);
  assert.match(parentSaleBalance(parent,[ret,{...pending,quantity:9}]),/확인 필요/);
  assert.match(parentSaleBalance(parent,[{...ret,target_id:"x"}]),/확인 필요/);
  assert.match(parentSaleBalance(parent,[{...ret,quantity:10,gross:11000}]),/순매출 0세트 0원/);
  assert.match(parentSaleBalance({...parent,gross:9007199254740993n},[ret]),/9,007,199,254,738,793원/);
  console.log("PASS parent sale net quantity and value exclude unposted credits and reject excessive credits per bill");
  const component={setSale:{bills:[sale]},imported:[],events:[],ledgerReturns:linked};
  assert.equal(saleLookupTotals([component,component]),"연결 전표 3건 · 확정 매출 11,000원 · 반입 2,200원 · 순매출 8,800원 · 초안 매출 0원 · 반입 1,100원");
  const buy={...sale,kind:"purchase"};
  const returns=linkedLedgerReturns([buy,...linked.map(r=>({...r,kind:"purchase_return"}))])(buy);
  assert.match(review([buy,...returns]).linked(buy),/반출 확정 2 − 초안 1 = 장부상 반출 가능 7개/);
  assert.equal(purchaseNet([{entry:buy,state:"확정",returns},{entry:buy,state:"취소",returns:[]}]),
    "확정 반출 2,200원 · 순매입 8,800원 · 반출 초안 1,100원");
  console.log("PASS linked ledger returns use only their original line, exclude movement allocations and count a kit once");
}
{
  const order={quantity:9,shipped:6,returned:1,remaining:3};
  const pan={order,sku:{unit:"개"},composition:{lots:3,per:3,open:1,back:1}};
  assert.equal(saleReturnableUnits(pan),5);
  assert.equal(saleReturnableText(pan),"품목 반품 가능 5개 · 1세트 반품 시 2개 남음");
  const lid={order:{quantity:3,shipped:2,returned:0,remaining:1},sku:{unit:"개"},
    composition:{lots:3,per:1,open:1,back:1}};
  assert.equal(saleReturnableText(lid),"품목 반품 가능 2개 · 1세트 반품 시 1개 남음");
  const loose={...pan,order:{...order,returned:4},composition:{...pan.composition,back:0}};
  assert.equal(saleReturnableText(loose),"품목 반품 가능 2개 · 세트 반품 불가");
  assert.equal(saleReturnableText({...loose,order:{...order,returned:6}}),"품목 반품 가능 0개");
  const ordinary={order:{quantity:1010,shipped:1010,returned:10,remaining:0},sku:{unit:"박스"}};
  assert.equal(saleReturnableText(ordinary),"반품 가능 1,000박스");
  assert.equal(saleReturnableUnits({...pan,composition:null}),null);
  for(const change of [{returned:7},{remaining:4},{quantity:0},{returned:-1},{shipped:2.5},{shipped:null}]){
    assert.equal(saleReturnableUnits({...ordinary,order:{...order,...change}}),null);
  }
  const list=[loose,{...pan,composition:null},ordinary,lid,pan];
  for(const key of ["returnable","-returnable"]){
    const sorted=[...list].sort(saleLookupOrder(key).compare).map(saleReturnableUnits);
    assert.deepEqual(sorted,key==="returnable"?[2,2,5,1000,null]:[1000,5,2,2,null]);
  }
  console.log("PASS sale lookup separates item and whole kit returns and excludes unverified quantities");
}
{
  const before={created_at:"2026-12-31T14:59:59Z",ship_by:"2027-01-01"};
  const after={created_at:"2026-12-31T15:00:00Z",ship_by:"2026-12-31"};
  const missing={created_at:null,ship_by:"2027-01-01"};
  const one=saleOrderPeriod("2027-01-01","2027-01-01");
  assert.equal(one.label,"2027-01-01");
  assert.deepEqual([before,after,missing].filter(one.includes),[after]);
  assert.ok(saleOrderPeriod("2026-12-31","2027-01-01").includes(before));
  assert.ok(saleOrderPeriod("2027-01-01","").includes(after));
  assert.ok(saleOrderPeriod("","2026-12-31").includes(before));
  assert.ok(saleOrderPeriod("","").includes(missing));
  assert.match(saleOrderPeriod("2026-02-29","").error,/수주일/);
  assert.match(saleOrderPeriod("2027-01-01","2026-12-31").error,/시작일/);
  assert.deepEqual(saleOrderBounds([after,missing,before,after].map(order=>({order}))),
    {min:"2026-12-31",max:"2027-01-01",unknown:1});
  assert.deepEqual(saleOrderBounds([{order:missing}]),{min:"",max:"",unknown:1});
  assert.deepEqual(saleOrderBounds([]),{min:"",max:"",unknown:0});
  console.log("PASS order day bounds ignore unknown dates and use all eligible rows before paging");
  console.log("PASS order date filter uses inclusive KST order days, not due dates or unknown stamps");
  const dates=created_at=>saleLookupDates({order:{created_at},events:[]});
  assert.equal(dates("2026-12-31T14:59:59Z")[0],"수주일2026-12-31");
  assert.equal(dates("2026-12-31T15:00:00Z")[0],"수주일2027-01-01");
  for(const stamp of [null,undefined,"","bad","2026-02-29T00:00:00Z"]){
    assert.deepEqual(dates(stamp),[]);
    const ship={operation:"ship",created_at:stamp,moved_on:"2026-12-31"};
    assert.equal(saleMovementDay(ship,"2027-01-01").different,true);
    assert.equal(saleMovementDay(ship,"2026-12-31").recorded,"기록 시각 미확인");
    assert.deepEqual(saleLookupDates({order:{created_at:stamp},events:[{move:{...ship,moved_on:stamp}}]}),[]);
  }
  console.log("PASS KST order midnight and unknown timestamps stay separate from effective movement dates");
}
{
  const sale={id:"parent",kind:"sale",state:"posted",gross:12000};
  const pending={...sale,id:"draft",state:"draft",gross:2500};
  const back={...sale,id:"return",kind:"sale_return",gross:3000};
  const row={setSale:{bills:[sale]},imported:[],events:[]};
  const linked={imported:[pending],events:[{bills:[back,{...sale,id:"void",reversal_id:"x"}]}]};
  assert.deepEqual(saleOrderVouchers([row,row,linked,linked]).map(x=>x.bill.id),["parent","draft","return"]);
  assert.equal(saleOrderVouchers([row,{...linked,imported:[{...sale,gross:12001}]}]),null);
  assert.equal(saleOrderVouchers([{...row,order:{component_line:"KIT",line_ref:"PART"}}])[0].line,"KIT");
  const result=saleLookupTotals([row,row,linked,linked]);
  assert.equal(result,"연결 전표 3건 · 확정 매출 12,000원 · 반입 3,000원 · 순매출 9,000원 · 초안 매출 2,500원 · 반입 0원");
  assert.equal(saleLookupTotals([]),"");
  assert.equal(saleLookupTotals([{...row,imported:[{...sale,id:"other",gross:null}]}]),"연결 전표 금액 확인 필요");
  assert.match(saleLookupTotals([{...row,imported:[{...back,state:"draft"}]}]),/순매출 12,000원 · 초안 매출 0원 · 반입 3,000원/);
  console.log("PASS sale lookup counts each linked entry once and excludes draft returns from posted totals");
}
{
  const linked={balju_order:"B1",line_ref:"ROW-1"};
  const part={...linked,component_id:"kit",component_line:"ROW-1",line_ref:"internal"};
  const priced={order:{quantity:7},imported:[{quantity:7,state:"posted",price:2961}]};
  const basePrice={sku_id:"sku",kind:"sale",party_id:"p",state:"posted",trade_date:"2026-12-20",price_order:1,price:850,reference:"earlier"};
  const currentQuote={side:"sale",party_id:"p",sku_id:"sku",price:980,active:true};
  const history={entries:[basePrice,...[{party_id:"q"},{kind:"purchase"},{state:"draft"},{reversal_id:"v"},
    {balju_order:"A"},{trade_date:"2026-12-22"},{cost_type:"shipping"}].map((row,i)=>({...basePrice,price:999,price_order:i+2,...row}))],
    privateItems:[currentQuote]};
  const readNote=()=>orderPriceNotes(history,"p","sale","2026-12-21","A")("sku");
  assert.match(readNote(),/850원.*earlier.*980원/);
  assert.doesNotMatch(readNote(),/999원/);
  history.privateItems.push({...currentQuote});
  assert.doesNotMatch(readNote(),/980원/);
  history.entries.push({...basePrice,price:880});
  assert.equal(readNote(),"");
  assert.equal(orderDetailPrice(priced),"매출 확정 단가 2,961원");
  for(const sample of [{...priced,order:{quantity:3}},{...priced,order:{quantity:7,component_id:"kit"}},
      {...priced,imported:[...priced.imported,...priced.imported]},{...priced,imported:[]},
      {...priced,imported:[{...priced.imported[0],cost_type:"shipping"}]}]){
    assert.doesNotMatch(orderDetailPrice(sample),/2,961/);
  }
  const groupItems=["B1","B10","B1"," ","B1"].map((balju_order,i)=>({order:{balju_order,party_id:i===4?"other":"seller",id:i}}));
  const groups=orderDetailIndex(groupItems,"seller");
  assert.deepEqual([...groups.keys()],["B1","B10"]);
  assert.deepEqual(groups.get("B1"),[groupItems[0],groupItems[2]]);
  assert.equal(orderDetailIndex(groupItems,"").size,0);
  const purchases=groupItems.map(({order})=>({entry:order}));
  const complete=orderDetailIndex(purchases,"seller","entry").get("B1");
  const filtered=orderDetailIndex(purchases.slice(0,1),"seller","entry").get("B1");
  assert.deepEqual(complete.filter(row=>!filtered.includes(row)),[purchases[2]]);
  const matches=saleOrderIdentityMatcher({baljuOrder:" B1 ",baljuLine:" ROW-1 "});
  assert.ok(matches(linked)&&matches(part));
  // The first kit reservation keeps the original line. Later parts use internal suffixes.
  const kit=[part.component_line,part.component_line+"#2"].map(line_ref=>({...part,line_ref}));
  assert.ok(kit.every(matches));
  assert.equal(kit.some(saleOrderIdentityMatcher({baljuOrder:"B1",baljuLine:"ROW-1#2"})),false);
  for(const row of [{line_ref:"ROW-1"},{...linked,balju_order:"B10"},{...linked,line_ref:"ROW-10"},
    {...linked,component_id:"missing"},{...part,component_line:"row-1"}])assert.equal(matches(row),false);
  assert.equal(saleOrderIdentityMatcher({baljuLine:"internal"})(part),false);
  assert.equal(saleOrderIdentityMatcher({baljuLine:"ROW-1"})({line_ref:"ROW-1"}),false);
  assert.equal(saleOrderIdentityMatcher({baljuOrder:" "})({line_ref:"ROW-1"}),true);
}
import {baljuIdentityMatcher} from "../static/erp/desktop.js";
{
  const order={created_at:"2026-12-24T15:00:00Z",ship_by:"2026-12-26"};
  const events=[{move:{operation:"ship",moved_on:"2026-12-27"}},{move:{operation:"return",moved_on:"2026-12-28"}}];
  assert.deepEqual(saleLookupDates({order,events}),["수주일2026-12-25","수주일20261225","요망일2026-12-26","요망일20261226",
    "출고일2026-12-27","출고일20261227","회수일2026-12-28","회수일20261228"]);
  const matches=query=>saleLookupMatcher(query)({order,events},["입력","수주일20261226","2026-12-25"]);
  assert.ok(matches("수주일자 2026-12-25 예정일자:20261226 입력"));
  assert.ok(matches("출고요망일20261226 출고일：20261227 회수일 20261228"));
  for(const q of ["수주일 20261226","수주일20261226","예정일자 2026-12-25","출고일 20261228","회수일 20261227","수주일20260229"])assert.ok(!matches(q));
  assert.ok(matches("입력 2026-12-25"));
  const split={order,events:[...events,{move:{operation:"ship",moved_on:"2026-12-28"}}]};
  const select=query=>saleLookupQuery(query).select(split,["ORD-1"]);
  assert.equal(select("ORD-1"),split);
  assert.deepEqual(select("출고일:20261227 ORD-1").events,[events[0]]);
  assert.deepEqual(select("회수일 2026-12-28").events,[events[1]]);
  assert.deepEqual(select("출고일20261228 회수일20261228").events,split.events.slice(1));
  assert.deepEqual(select("출고일20261227 출고일:2026-12-27").events,[events[0]]);
  assert.equal(select("출고일20261227 출고일20261229"),null);
  assert.equal(split.events.length,3);
  const row={order:{...order,line_ref:"ROW-1",shipped:5,quantity:9,remaining:4,returned:1},
    stock:{warehouse:"본창고"},sku:{name:"팬",unit:"개",code:"PAN"},search:["기존 적요"],
    ledgerReturns:[],imported:[],events:split.events.map(({move},i)=>({move,
      bills:[{kind:i===1?"sale_return":"sale",id:"B"+i,reference:"BILL-"+i,
        state:"posted",gross:[3260,1100,2000][i],memo:i===0?"기존 적요":"다른 적요"}]}))};
  assert.equal(saleLookupQuery("출고일20261228 기존").select(row),null);
  assert.equal(saleLookupQuery("출고일20261228 BILL-1").select(row),null);
  const scoped=saleLookupQuery("출고일20261228 회수일20261228 PAN").select(row);
  assert.equal(saleReturnableUnits(scoped),4);
  assert.match(saleLookupTotals([scoped]),/2건 · 확정 매출 2,000원 · 반입 1,100원 · 순매출 900원/);
  assert.match(saleLookupTotals([row]),/3건 · 확정 매출 5,260원/);
  console.log("PASS split source text and sums stay within the date while the full return limit survives");
  console.log("PASS movement searches keep each matching ship or recovery once without altering the full order");
  console.log("PASS labeled order dates cannot match a different field or memo");
  assert.equal(saleLookupDates({order:{...order,ship_by:null},events:[]}).length,2);
  const recovery={...events[1].move,created_at:"2026-12-28T15:00:00Z"};
  assert.deepEqual(saleMovementDay(recovery,"2026-12-29"),
    {different:true,text:"회수일 2026-12-28 · 거래일과 다름",recorded:"2026-12-29 00:00"});
  assert.equal(saleMovementDay(recovery,"2026-12-28").different,false);
  assert.equal(saleMovementDay({...recovery,moved_on:""},"2026-12-29").text,"회수일 미확인");
  assert.equal(saleMovementDay({...recovery,operation:"ship"},"").text,"출고일 2026-12-28");
  console.log("PASS sale entry separates Korean order day, due, shipment and recovery dates");
}
{
  const row=(line,due,qty,stock,product)=>({
    order:{line_ref:line,created_at:"2026-12-20T00:00:00Z",ship_by:due,quantity:qty,
      remaining:qty-3,shipped:3,returned:0},stock:{warehouse:stock},sku:{name:product}
  });
  const rows=[row("L-10","2026-12-25",12,"물류10","팬 10cm"),
    row("L-2",null,4,"물류2","팬 8cm"),row("L-5","2026-12-24",7,"물류5","팬 9cm")];
  const sorted=key=>[...rows].sort(saleLookupOrder(key).compare).map(r=>r.order.line_ref);
  for(const key of ["line","warehouse","name","quantity","remaining"]){
    assert.deepEqual(sorted(key),["L-2","L-5","L-10"]);
    assert.deepEqual(sorted("-"+key),["L-10","L-5","L-2"]);
  }
  assert.deepEqual(sorted("due"),["L-5","L-10","L-2"]);
  assert.deepEqual(sorted("-due"),["L-10","L-5","L-2"]);
  rows[2].order.remaining-=2;
  assert.deepEqual(sorted("-cancelled"),["L-5","L-10","L-2"]);
  for(const key of ["day","shipped","returned","-day"])
    assert.deepEqual(sorted(key),["L-10","L-2","L-5"]);
  for(const key of ["","--day","gross",null,"__proto__","-"])
    assert.deepEqual(saleLookupOrder(key),{key:"",compare:null});
  console.log("PASS sale lookup sorts before paging, keeps missing dates last, stable ties and natural order");
}
import {movementPreferences,reportMovement} from "../static/erp/stock.js";
{
  const stock={id:"w2",code:"P",warehouse:"2창고"};
  const party={id:"buy",code:"P1",name:"가상"};
  const move={action_id:"B",created_at:"2026-12-30T15:01:02.999Z",stock_id:"w2",party_id:"buy",party_code:"P1",delta:-3};
  const db={moves:[{...move,action_id:"A"},move],stock:[{...stock,id:"w1",warehouse:"1창고"},stock],
    parties:[{id:"sell",code:"S1",name:"가상"},party]};
  const report={headers:["품목코드","일시 (한국)","실물 증감","창고","거래처코드"],
    rows:Array.from({length:2},()=>["P","2026-12-31 00:01:02",-3,"2창고","P1"]),movement_ids:["B","A"]};
  assert.deepEqual(reportMovement(db,report,0),{id:"B",stock,party,time:"2026-12-31 00:01:02"});
  assert.equal(reportMovement(db,report,1).id,"A");
  assert.equal(reportMovement({...db,parties:db.parties.slice(0,1)},report,0).party,null);
  for(const movement_ids of [null,["B"],["B","B"],["missing","A"]])
    assert.equal(reportMovement(db,{...report,movement_ids},0),null);
  for(const diff of [{delta:3},{stock_id:"w1"},{party_code:"S1"},{created_at:"2026-12-30T15:01:03Z"},{created_at:""}])
    assert.equal(reportMovement({...db,moves:[{...move,...diff}]},report,0),null);
  assert.equal(reportMovement({...db,moves:[move,move]},report,0),null);
  assert.equal(reportMovement(db,report,2),null);
  const noParty={...move,party_id:null,party_code:null};
  const intake={...report,rows:[[...report.rows[0].slice(0,4),""]],movement_ids:["B"]};
  assert.equal(reportMovement({...db,moves:[noParty]},intake,0).party,null);
  console.log("PASS movement report resolves exact posting, warehouse, party code and KST second");
}
{
  const defaults={remember:false,scope:"all",rowLimit:2000};
  assert.deepEqual(movementPreferences(null),defaults);
  assert.deepEqual(movementPreferences({scope:"out",remember:false,rowLimit:10}),{...defaults,rowLimit:10});
  assert.deepEqual(movementPreferences({scope:"price",remember:true,rowLimit:2001}),{...defaults,remember:true});
  for(const rowLimit of [1,9,Infinity,10.5,"10",null])assert.deepEqual(movementPreferences({rowLimit}),defaults);
  for(const scope of ["in","out","losses","transfer"]){
    const valid={remember:true,scope,rowLimit:50};
    assert.deepEqual(movementPreferences({...valid,order:"price",party:"secret",note:"secret"}),valid);
  }
  console.log("PASS movement preferences keep only validated scope and row count");
}
import {slipResultWindow} from "../static/erp/desktop.js";
{
  const recent={id:1,effective_on:"2025-01-05",price:30,journalNote:"S-101",balju_line:"A-1"};
  const returned={id:2,effective_on:"2025-01-04",price:20,item_note:"확인 2"};
  const sameDay={id:3,effective_on:"2025-01-04",price:40,item_note:"확인 12"};
  const old={id:4,effective_on:"2024-01-01",price:1};
  const found=[recent,returned,sameDay,old];
  for(const mode of ["productHistory","pickerHistory"]){
    const windowOf=(order,count="3")=>slipResultWindow(found,{[mode]:true,count,order});
    assert.deepEqual(windowOf("priceAsc","1"),[recent]);
    assert.deepEqual(windowOf("priceAsc"),[returned,recent,sameDay]);
    assert.deepEqual(windowOf("priceAsc","0"),[old,returned,recent,sameDay]);
    assert.deepEqual(windowOf("first"),[returned,sameDay,recent]);
    assert.deepEqual(windowOf("last"),[recent,returned,sameDay]);
    assert.deepEqual(windowOf("note"),[returned,sameDay,recent]);
    assert.deepEqual(windowOf("noteDesc"),[sameDay,returned,recent]);
  }
  assert.deepEqual(slipResultWindow(found,{count:"1",order:"first"}),[recent]);
  assert.deepEqual(found,[recent,returned,sameDay,old]);
  console.log("PASS F8 orders only recent eligible rows and ignores order IDs in the internal note column");
}
import {emptyProductHistory,emptySelectedHistory,selectedKitHint} from "../static/erp/desktop.js";
{
  const kit={id:"k",code:"KIT",name:"주방 세트"},other={id:"other",code:"kit",name:"단품"};
  const db={permissions:["erp_view"],finance:{products:[kit,other]},
    stock:[{id:"a",code:"KIT"},{id:"b",code:"KIT"},{id:"k",code:"kit"}],
    componentRecipes:{b:{parts:[{qty:1}]}}};
  assert.match(selectedKitHint(db,kit),/구성품별 수불/);
  assert.equal(selectedKitHint(db,other),"");
  assert.equal(selectedKitHint({...db,permissions:[]},kit),"");
  assert.equal(selectedKitHint({...db,finance:{products:[kit,{...kit,id:"dup"}]}},kit),"");
  const party={id:"seller",side:"sale"},rows=[{kind:"sale_return",party_id:"seller"}];
  assert.match(emptySelectedHistory(kit,[],party),/주방 세트.*없습니다/);
  assert.match(emptySelectedHistory(kit,rows,party),/검색 조건/);
  assert.match(emptySelectedHistory(kit,rows),/검색 조건/);
  assert.match(emptySelectedHistory(kit,rows,{...party,side:"purchase"}),/현재 매입처.*전체 거래처/);
  assert.match(emptySelectedHistory(kit,rows,{...party,id:"second"}),/현재 매출처.*전체 거래처/);
  console.log("PASS F8 separates no postings, party scope and hidden rows without guessing a kit by name");
}
{
  const db={stock:[{id:1,code:"A",name:"모음"},{id:2,code:"A",name:"모음"},{id:3,code:"AB",name:"단품"}],
    componentRecipes:{2:{parts:[{qty:1}]},3:{parts:[]}}};
  assert.match(emptyProductHistory(db,[{code:"AB"}]," a "),/모음.*구성품/);
  assert.equal(emptyProductHistory(db,[],"AB"),"[단품]의 확정 거래내역이 없습니다.");
  assert.equal(emptyProductHistory(db,[{code:"A"}],"A"),"");
  assert.equal(emptyProductHistory(db,[],""),"");
  assert.equal(emptyProductHistory(db,[],"Z"),"");
  console.log("PASS empty product history distinguishes kits and filtered results");
}
import {bulkSupplyReview,bulkItemError,bulkItemCaption,bulkSlipLines,productPrintSelection,setPrintSelection,pickerPrintRows,productTypeMatch,productPrintPrices,printPriceHistory} from "../static/erp/desktop.js";
{
  const entries=new Map([["A",{qty:"3",price:"2961",itemNote:"private text"}],
    ["B",{qty:"2",price:"1501",reference:{price:70000}}]]);
  const before=structuredClone(entries);
  const amounts=bulkSupplyReview(entries);
  assert.equal(amounts.total,11885n);
  assert.equal(amounts.ready,2);
  assert.equal(amounts.details.get("A"),8883n);
  assert.equal(amounts.details.get("B"),3002n);
  assert.deepEqual(entries,before);
  assert.equal(bulkSupplyReview(new Map([...entries].reverse())).total,11885n);
  entries.set("C",{qty:"1",price:"",reference:{price:5000}});
  entries.set("D",{qty:"0",price:"1"});
  entries.set("E",{qty:"2",price:"500000000000"});
  entries.set("F",{qty:"1",price:"0"});
  const partial=bulkSupplyReview(entries);
  assert.equal(partial.total,11885n);
  assert.equal(partial.ready,2);
  assert.equal(partial.blank,1);
  assert.equal(partial.invalid,3);
  assert.deepEqual([...partial.details.values()],[8883n,3002n,"blank","qty","price","price"]);
  assert.equal(bulkSupplyReview(new Map()).ready,0);
  const large=new Map(Array.from({length:10},(_,id)=>[id,{qty:"1",price:"999999999999"}]));
  assert.equal(bulkSupplyReview(large).total,9999999999990n);
  console.log("PASS selected item supplies use entered quantities and prices across the full selection, excluding blank and invalid rows");
}
{
  const row={id:"A",kind:"purchase",party_id:"P",sku_id:"item",factor:1,trade_date:"2026-12-01",state:"posted"};
  const basis={side:"purchase",party:"P",sku:"item",through:row.trade_date,entry:"A"};
  const prior={...row,id:"B"},other={...row,id:"C",party_id:"Q"};
  const rows=[prior,row,other,{...row,factor:-1},{...row,reversal_id:"R"},{...row,kind:"sale"},
    {...row,sku_id:"other"},{...row,trade_date:"2026-12-02"},{...row,state:"draft"}];
  assert.deepEqual(printPriceHistory(rows,basis,"source"),[row]);
  assert.deepEqual(printPriceHistory(rows,{...basis,entry:null},"source"),[]);
  assert.deepEqual(printPriceHistory(rows,basis,"eligible"),[prior,row]);
  assert.deepEqual(printPriceHistory(rows,{...basis,party:""},"eligible"),[prior,row,other]);
  assert.equal(printPriceHistory(rows,basis,"all"),rows);
  assert.equal(printPriceHistory(rows,null),rows);
  const invalid=[{...row,party_id:null},{...row,cost_type:"shipping"},{...row,factor:-1}];
  const anyParty={...basis,party:""};
  assert.deepEqual(printPriceHistory(invalid,anyParty,"eligible"),[]);
  assert.equal(productPrintPrices(invalid,row.kind,"",basis.through).size,0);
  assert.equal(printPriceHistory(invalid,anyParty,"all"),invalid);
  console.log("PASS product print F8 price source and eligible history");
}
{
  const row={kind:"sale",party_id:"S",sku_id:"item",trade_date:"2026-12-01",state:"posted",price_order:1};
  const other={...row,party_id:"T",price_order:3},second={...row,price_order:2};
  const history=[other,second,row,{...row,reversal_id:"R",price_order:4},{...row,state:"draft",price_order:5},
    {...row,kind:"purchase",price_order:6},{...row,trade_date:"2026-12-02",price_order:7}];
  const pick=(party,date=row.trade_date)=>productPrintPrices(history,"sale",party,date).get("item");
  assert.equal(pick("S"),second);
  assert.equal(pick(""),other);
  assert.equal(pick("U"),undefined);
  assert.equal(pick("S",""),undefined);
  assert.equal(pick("S","2026-11-30"),undefined);
  const newer={...second,id:"next",trade_date:"2026-12-02",price_order:6,price:1090};
  const entries=[newer,{...second,id:"base",price:0},{...other,id:"different"}];
  for(const [through,id] of [["2026-12-01","base"],["2026-12-02","next"]]){
    const current=productPrintPrices(entries,"sale","S",through).get("item");
    assert.equal(current.id,id);
    const basis={side:"sale",sku:"item",party:"S",through,entry:current.id};
    const hits=printPriceHistory(entries.map(e=>({...e,factor:1})),basis,"source");
    assert.deepEqual(hits.map(e=>e.id),[id]);
    assert.equal(hits[0].price,id==="base"?0:1090);
  }
  console.log("PASS product list print price scope, same-day order and cutoff");
  console.log("PASS F8 and printed prices share the same eligible lines including a confirmed zero");
}
{
  const recipes={first:{parts:[{qty:2}]},empty:{parts:[]}};
  assert.ok(productTypeMatch("kit","제품",recipes,"first"));
  assert.ok(productTypeMatch("제품","제품",recipes,"first"));
  assert.ok(productTypeMatch("none",null,recipes,"first"));
  assert.ok(!productTypeMatch("kit","제품",recipes,"second"));
  assert.ok(!productTypeMatch("kit","제품",recipes,"empty"));
  assert.ok(!productTypeMatch("kit",null,null,"first"));
  console.log("PASS warehouse kit filters keep independent registered product types");
}
{
  assert.deepEqual(bulkItemCaption({qty:"1200",price:""}),{qty:"수량 1,200",price:"단가 미입력"});
  assert.deepEqual(bulkItemCaption({qty:"0",price:"7000"}),{qty:"수량 확인 필요",price:"단가 7,000원"});
  assert.equal(bulkItemCaption({qty:"2",price:"500000000000"}).price,"단가 확인 필요");
  for(const value of ["-1","0","<img>","1.2","1,000","9".repeat(1024)]){
    assert.deepEqual(bulkItemCaption({qty:value,price:value}),{qty:"수량 확인 필요",price:"단가 확인 필요"});
  }
  console.log("PASS bulk search editing links show only validated current values and preserve blank prices");
}
{
  const picks=new Map();
  const pan={qty:"3",price:"90",edited:true,reference:{label:"기준"},catalogTerms:{price:"90"}};
  picks.set("PAN",pan);
  picks.set("LID",{qty:"1",price:"",catalogTerms:{},option:["LID","뚜껑"]});
  picks.get("PAN").qty="5";
  picks.delete("PAN");
  picks.set("PAN",pan);
  const lines=bulkSlipLines(picks);
  assert.deepEqual(lines,[{sku:"LID",qty:"1",price:""},{sku:"PAN",qty:"5",price:"90",catalogTerms:{price:"90"}}]);
  pan.catalogTerms.price="100";
  assert.equal(lines[1].catalogTerms.price,"90");
  assert.deepEqual(bulkSlipLines(new Map()),[]);
  pan.itemNote="  내부 <포장>  ";
  picks.get("LID").itemNote="　 ";
  const noted=bulkSlipLines(picks);
  assert.equal(noted[1].itemNote,"내부 <포장>");
  assert.ok(!("itemNote" in noted[0]));
  assert.deepEqual(noted[1].catalogTerms,{price:"100"});
  console.log("PASS paired bulk lists register each SKU once in selection order and omit UI data");
}
{
  for(const qty of ["","0","1.5","-1","100000000","1e2"])assert.equal(bulkItemError({qty,price:""}),"qty");
  for(const price of ["0","1.5","1000000000000","1,500","-450","1e3"])assert.equal(bulkItemError({qty:"1",price}),"price");
  assert.equal(bulkItemError({qty:"2",price:"500000000000"}),"price");
  assert.equal(bulkItemError({qty:"99999999",price:""}),"");
  assert.equal(bulkItemError({qty:"1",price:"999999999999"}),"");
  console.log("PASS bulk edits validate quantity and optional price with a per-line supply limit");
}
{
  const rows=[{id:7,code:"P1",name:"팬"},{id:8,code:"P1",name:"팬"},{id:9,code:"P2",name:"냄비"}];
  const option=["s1","P2 · 팬",["P1","팬","개"]];
  assert.deepEqual(pickerPrintRows(rows,[option,option]),rows.slice(0,2));
  const other=["s2","냄비",["P2","냄비","개"]];
  assert.deepEqual(pickerPrintRows(rows,[other,option,other]),[rows[2],rows[0],rows[1]]);
  assert.deepEqual(pickerPrintRows(rows,[]),[]);
  console.log("PASS voucher print scope uses matching codes once across all warehouses");
  const selected=new Set([7,9,10]);
  const preview=new Set([7,8,9]);
  const visible=r=>r.id===8;
  setPrintSelection(rows,preview,visible,false);
  assert.deepEqual([...preview],[7,9]);
  setPrintSelection(rows,preview,visible,true);
  assert.deepEqual([...preview],[7,9,8]);
  const picker=productPrintSelection(rows,selected);
  assert.equal(picker.size,3);
  assert.deepEqual([...picker.checked],[7,9]);
  assert.deepEqual(rows.filter(r=>picker.matches(r,"p1","팬")).map(r=>r.id),[7,8]);
  assert.ok(!picker.matches({...rows[0],id:10},"P1",""));
  picker.checked.delete(7);
  picker.checked.add(8);
  picker.checked.add(11);
  assert.deepEqual([...selected],[7,9,10]);
  picker.apply();
  assert.deepEqual([...selected].sort((a,b)=>a-b),[8,9,10]);
  console.log("PASS print selection stays scoped by warehouse row and does not affect other groups");
}
import {productBrandMatch,productCatalogMatch} from "../static/erp/desktop.js";
{
  const row={code:"S-009",name:"볼 22cm",barcode:"제외코드"};
  const profile={alias:"공용대접",brand:"MuI",private_alias:"전용대접"};
  for(const term of ["s-00","볼 22","공용"," mui ","식기".normalize("NFD"),""])
    assert.ok(productCatalogMatch(row,profile,"식기",term));
  for(const term of ["전용대접","제외코드","대접MuI"])
    assert.ok(!productCatalogMatch(row,profile,"식기",term));
  assert.ok(!productCatalogMatch(row,undefined,undefined,"undefined"));
  console.log("PASS product catalog matches shared fields independently");
}
{
  assert.ok(productBrandMatch("무이",""));
  assert.ok(productBrandMatch(undefined,"empty"));
  assert.ok(productBrandMatch("   ","empty"));
  assert.ok(!productBrandMatch(null,"assigned"));
  assert.ok(productBrandMatch("무이 플러스","assigned"));
  assert.ok(productBrandMatch(" 무이 ","brand:무이"));
  assert.ok(!productBrandMatch("무이 플러스","brand:무이"));
  assert.ok(!productBrandMatch("empty","empty"));
  assert.ok(productBrandMatch("empty","brand:empty"));
  console.log("PASS exact brand filter and unassigned items");
}
import {movementItemRows,productColumnOrder,movementColumnOrder,moveColumn,columnRow} from "../static/erp/desktop.js";
{
  const data={stock:[
    {id:"a1",code:"PAN",name:"팬",warehouse:"본창고"},
    {id:"a2",code:"PAN",name:"팬",warehouse:"외부"},
    {id:"b",code:"PAN-2",name:"팬",warehouse:"본창고"}
  ],itemProfiles:[{code:"PAN",alias:"출고용 <팬>",brand:"브랜드",purchase_price:12345},
    {code:"PAN-2",alias:" ",brand:"",purchase_price:56789}]};
  const rows=movementItemRows(data,"alias");
  assert.deepEqual(rows.map(r=>r.id),["a1","a2","b"]);
  assert.deepEqual(rows.map(r=>r.text),["PAN · 출고용 <팬> · 본창고","PAN · 출고용 <팬> · 외부","PAN-2 · 팬 · 본창고"]);
  assert.deepEqual(movementItemRows(data,"only").map(r=>r.text),["PAN · 팬 · 본창고","팬 · 외부","PAN-2 · 팬 · 본창고"]);
  assert.equal(movementItemRows(data,"brand")[0].text,"PAN · 브랜드 · 본창고");
  assert.equal(movementItemRows(data,"purchase_price")[0].text,"PAN · 팬 · 본창고");
  assert.ok(rows[1].search.includes("브랜드")&&rows[1].search.includes("pan"));
  assert.doesNotMatch(JSON.stringify(rows),/12345|56789/);
  assert.deepEqual(movementItemRows({stock:[]},"name"),[]);
  console.log("PASS movement item labels preserve stock IDs and distinguish same-name products");
}
{
  const base=Object.freeze([0,1,2,3]);
  const locked=Object.freeze([1]);
  assert.deepEqual(moveColumn(base,locked,3,0),[3,1,0,2]);
  assert.deepEqual(moveColumn(base,locked,0,3),[2,1,3,0]);
  for(const [a,b] of [[1,2],[0,1],[3,3],[23,0],[0,-1]])assert.equal(moveColumn(base,locked,a,b),base);
  assert.deepEqual(movementColumnOrder(4,[2,0,1]),[2,0,1,3]);
  assert.deepEqual(movementColumnOrder(3,[3,2,0,1]),[2,0,1]);
  assert.deepEqual(movementColumnOrder(4,[2,2,1]),base);
  assert.deepEqual(movementColumnOrder(4),base);
  const row=columnRow([">처리량","창고"],{0:"본사",1:"2"},[1,0]);
  assert.match(row,/data-column="1" aria-label="처리량 검색"[^>]*value="2".*data-column="0" aria-label="창고 검색"[^>]*value="본사"/);
  console.log("PASS movement column locks, optional measure and filter identity");
}
{
  for(const headers of [
    ["품목코드","품목명","단위","창고","품목별칭","브랜드명","품목분류"],
    ["품목코드","품목명","품목별칭","브랜드명","품목분류",">매입단가","창고"]
  ]){
    for(const [key,label] of Object.entries({alias:"품목별칭",brand:"브랜드명",category:"품목분류",name:"품목명",code:"품목코드"})){
      const pos=headers.indexOf(label),order=productColumnOrder(headers,key);
      assert.deepEqual(order.map(i=>headers[i]),[label,...headers.filter(h=>h!==label)]);
      const search=columnRow(order.map(i=>headers[i]),{[pos]:"원본"},order);
      assert.ok(search.includes('data-column="'+pos+'" aria-label="'+label+' 검색" placeholder="'+label+' 검색" value="원본"'));
    }
    for(const key of ["","purchase","__proto__",null])assert.equal(productColumnOrder(headers,key),null);
  }
  console.log("PASS product column choices preserve values and filter IDs across layouts");
}
import {tradeBasisDetails,tradeBasisNotice} from "../static/erp/ledger.js";
{
  const scope={party_id:"P",sku_id:"SKU",kind:"purchase",trade_date:"2026-12-28"};
  const old={...scope,id:"B",price_order:1,state:"posted"};
  const next={...old,id:"A",price_order:2};
  const entries=[old];
  assert.equal(tradeBasisNotice(entries,entries,scope),"");
  assert.match(tradeBasisNotice(entries,null,scope),/대조 불가/);
  for(const patch of [{sku_id:"X"},{kind:"sale"},{party_id:"S"},{trade_date:"2026-12-29"},{state:"draft"},{reversal_id:"C"}])
    assert.doesNotMatch(tradeBasisNotice(entries,[old,{...next,...patch}],scope),/바뀌었습니다/);
  assert.match(tradeBasisNotice(entries,[old,next],scope),/근거 전표가 바뀌었습니다/);
  assert.match(tradeBasisNotice(entries,[{...old,reversal_id:"C"}],scope),/근거 전표가 바뀌었습니다/);
  assert.match(tradeBasisNotice([],entries,scope),/근거 전표가 바뀌었습니다/);
  for(const change of [{reviewed_amount:3258},{price:2962},{voucher_line:2},{balju_line:"other"},{factor:-1}]){
    assert.match(tradeBasisNotice(entries,[{...old,...change}],scope),/근거 전표가 바뀌었습니다/);
  }
  assert.doesNotMatch(tradeBasisNotice(entries,[{...old,balance:0}],scope),/바뀌었습니다/);
  const first={...old,quantity:10,balju_order:"A-10",balju_line:"A-1"};
  const second={...first,id:"other",price_order:0,balju_line:"A-2"};
  const credit={...first,id:"ret",target_id:"B",kind:"purchase_return",quantity:2};
  const draft={...credit,id:"pending",state:"draft",quantity:1};
  const initial=[first,second,credit,{...draft,id:"other-return",target_id:"other",quantity:9}];
  const check=linked=>{
    const review=linked&&draftReturnReview({entries:linked,products:[{id:"SKU",unit:"개"}]});
    return tradeBasisDetails(initial,linked,scope,row=>review.priceRoom(row,false));
  };
  assert.equal(check(initial).entry,"B");
  assert.match(check(initial).room,/반출 가능 8개$/);
  assert.match(check([...initial,draft]).room,/반출 가능 7개/);
  assert.match(check([...initial,{...draft,quantity:12}]).room,/수량 확인 필요/);
  assert.equal(check([first,second,{...credit,reversal_id:"void"}]).room,"");
  for(const linked of [null,[],[...initial,next],[{...first,balju_line:"A-3"},credit],[{...first,reversal_id:"X"},credit]]){
    const result=tradeBasisDetails(initial,linked,scope,()=>assert.fail("unverified previous line"));
    assert.equal(result.entry,"B");
    assert.ok(result.notice);
    assert.equal(result.room,"");
  }
  console.log("PASS F8 prior price keeps its original identity and only reviews returns for that verified line");
}
import {linkedTradeButton,linkedTradeRows,dispatchEvidence,dispatchDiscardNote,dispatchPostNote,bookingAdjustment,tradeRoundingDifference} from "../static/erp/ledger.js";
import {dispatchDates,dispatchProduct,dispatchPostingDates} from "../static/erp/booking.js";
import {audit as auditRoundedSale} from "../static/erp/balju.js";

{
  const midnight=Date.parse("2026-12-29T15:00:00Z");
  const rows=[{shipped:"2026-12-28"},{shipped:"2026-12-29"},{shipped:"2026-12-28"},{}];
  assert.equal(dispatchDates(rows,undefined,midnight-1).value,"2026-12-29");
  assert.deepEqual(dispatchDates(rows,undefined,midnight),{
    value:"2026-12-30",dates:["2026-12-30","2026-12-29","2026-12-28"]});
  assert.equal(dispatchDates(rows,"",midnight).value,"");
  assert.deepEqual(dispatchDates([],"2026-12-28",midnight),{
    value:"2026-12-28",dates:["2026-12-30","2026-12-28"]});
  console.log("PASS shipment review defaults to today in Korea and retains explicit filters across previews");
}

{
  const first={date:"2026-12-31"},later={date:"2027-01-02"};
  assert.equal(dispatchPostingDates(first,first,false),"매입·매출 2026-12-31");
  assert.equal(dispatchPostingDates(first,later,false),"매입 2026-12-31 · 매출 2027-01-02");
  assert.equal(dispatchPostingDates(first,later,true),"매출 2027-01-02");
  assert.equal(dispatchPostingDates(first,{shipped:first.date},true),"매출 미확인");
  console.log("PASS shipment review keeps original shipment and per-side posting dates separate");
}

// Round dispatch gross after quantity, keeping the reviewed price separate.
{
  const base={unit:7700,price:7000};
  const line=dispatchProduct(base,3,3257);
  assert.equal(line.price,2961);
  assert.equal(line.tax,887);
  assert.equal(line.gross,9770);
  assert.match(line.text,/9,771원 → ERP 9,770원 .*세액 -1원/);
  assert.equal(dispatchProduct(base,1,3255).gross,3260);
  assert.match(dispatchProduct(base,1,999999999999).error,/12자리/);
  assert.match(dispatchProduct(base,1,1).error,/음수/);
  assert.match(dispatchProduct({unit:100,price:100,exempt:true},1,3257).error,/면세/);
  const row={balju_line:"U1",reviewed_amount:9771,gross:9770};
  assert.match(bookingAdjustment(row),/9,771.*9,770.*-1/);
  assert.match(bookingAdjustment(row,true),/^<small data-booking-round>.*9,771.*9,770.*-1.*<\/small>$/);
  assert.equal(bookingAdjustment({...row,reviewed_amount:9770},true),"");
  assert.equal(bookingAdjustment({...row,reviewed_amount:null}),"");
  assert.equal(bookingAdjustment({...row,balju_line:null}),"");
  const result=auditRoundedSale({side:"sale",start:"2026-02-01",end:"2026-02-01",goods:9771,issues:[],
    items:[{uid:"U1",order:"O",goods:9771,qty:3,shipping:0,total:9771,issues:[]}]},{finance:{
    entries:[{...row,id:"S",kind:"sale",party_id:"P",balju_order:"O",quantity:3}],
    activity:[{id:"S",effective_on:"2026-02-01",factor:1}]}}, "P");
  assert.equal(result.diff,1n);
  assert.match(result.rows[0].at(-1),/상품 차액 1원.*10원 반올림 세액 -1원/);
}
{
  const base={kind:"sale",sku_id:"P",balju_order:"O",balju_line:"L",reviewed_amount:3257,gross:3260,tax:299};
  assert.match(bookingAdjustment(base,true),/3,257.*3,260.*\+3원/);
  assert.match(bookingAdjustment({...base,kind:"purchase",factor:-1},true),/-3,257.*-3,260.*-3원/);
  assert.match(bookingAdjustment({...base,factor:-1,reviewed_amount:3264}),/-3,264.*-3,260.*\+4원/);
  for(const patch of [{kind:"purchase_return"},{kind:"sale_return"},{cost_type:"shipping"},{balju_line:""},{reviewed_amount:null}])
    assert.equal(bookingAdjustment({...base,...patch}),"");
  for(const patch of [{reviewed_amount:3254},{reviewed_amount:3265},{tax:2},{tax:-1},{tax:3261},{reviewed_amount:"3257"},{gross:3259}]){
    const bad=bookingAdjustment({...base,...patch},true);
    assert.match(bad,/검토액 확인 필요/);
    assert.doesNotMatch(bad,/10원 반올림/);
  }
}
{
  const item={id:"i",sku_id:"p",kind:"sale",party_id:"A",freight_key:"K",booking_batch:"B",state:"draft",reviewed_freight:3200,
    source_shipped:"2026-12-28",combined_approved:true,exclusive_delivery:false,
    original_booking:{fee:3100},balju_order:"O",balju_line:"1"};
  const fee={...item,id:"f",sku_id:null,gross:3200,price:3200,tax:0,quantity:1,cost_type:"shipping",
    reference:"K",exclusive_delivery:null,original_booking:null,balju_order:null,balju_line:null};
  const other=[{party_id:"P"},{kind:"purchase"},{booking_batch:"C"},{state:"discarded"},
    {freight_key:"Z"}].map(o=>({...fee,...o}));
  assert.equal(dispatchEvidence(item,other).missing,true);
  assert.deepEqual(dispatchEvidence(item,[...other,fee]).links,[fee]);
  const next={...item,id:"j",balju_line:"2",state:"posted"};
  const siblingView=dispatchEvidence(item,[item,next,fee,...other.map(e=>({...next,party_id:e.party_id,kind:e.kind,
    booking_batch:e.booking_batch,state:e.state,freight_key:e.freight_key}))]);
  assert.deepEqual(siblingView.links,[fee]);
  assert.deepEqual(siblingView.siblings,[next]);
  assert.deepEqual(dispatchEvidence(fee,[item,next]).siblings,[]);
  assert.match(dispatchDiscardNote(siblingView),/상품 1건, 택배비 1건.*초안 1건, 확정 1건/);
  assert.match(dispatchDiscardNote(dispatchEvidence(fee,[item,next])),/상품 2건.*택배비를 다시/);
  assert.equal(dispatchDiscardNote(dispatchEvidence(next,[item,fee])),"");
  assert.equal(dispatchDiscardNote(null),"");
  assert.match(dispatchDiscardNote(dispatchEvidence(item,[fee,{...fee,id:"duplicate"}])),/연결을 확인/);
  assert.match(dispatchDiscardNote(dispatchEvidence(item,[{...next,reversal_id:"rev"}])),/양쪽/);
  console.log("PASS dispatch draft discard preserves related vouchers");
  assert.match(dispatchPostNote(siblingView),/3,200원 전표는 초안/);
  assert.match(dispatchPostNote(dispatchEvidence(item,[next])),/전표가 없습니다/);
  assert.match(dispatchPostNote(dispatchEvidence(item,[{...fee,state:"posted",reversal_id:"r"}])),/취소/);
  assert.equal(dispatchPostNote(dispatchEvidence(item,[{...fee,state:"posted"}])),"");
  assert.equal(dispatchPostNote(dispatchEvidence({...item,reviewed_freight:0},[])),"");
  assert.equal(dispatchPostNote(dispatchEvidence(fee,[item])),"");
  assert.equal(dispatchPostNote(null),"");
  console.log("PASS dispatch product confirmation differentiates missing and zero freight");
  assert.deepEqual(dispatchEvidence(item,[item,next].map(e=>({...e,reviewed_freight:0}))).conflict,true);
  assert.deepEqual(dispatchEvidence({...item,reviewed_freight:0},[{...next,reviewed_freight:0}]).siblings,[{...next,reviewed_freight:0}]);
  assert.deepEqual(dispatchEvidence(fee,[item,next,...other]).links,[item,next]);
  assert.equal(dispatchEvidence({...item,exclusive_delivery:true,kind:"purchase"},[]).fee,null);
  assert.equal(dispatchEvidence({...item,exclusive_delivery:true},[]).fee,3200);
  assert.equal(dispatchEvidence({...item,reviewed_freight:0},[]).missing,false);
  assert.equal(dispatchEvidence({...item,booking_batch:null},[fee]),null);
  console.log("PASS dispatch links isolate company, side, batch, freight and exclusive purchase");
  const product={...item,id:"item",state:"posted"},charge={...fee,id:"fee",state:"posted",gross:3200};
  const ret={id:"ret",target_id:"fee",kind:"sale_return",state:"draft",gross:3200,party_id:"A"};
  const rows=[product,charge,ret,{...ret,id:"cancel",reversal_id:"undo",state:"posted"},
    {...ret,id:"itemret",target_id:"item"},{...ret,id:"buy",kind:"purchase_return"},
    {...ret,id:"credit",kind:"sale_credit"},{...ret,id:"else",party_id:"B"}];
  assert.deepEqual(dispatchEvidence(product,rows).adjustment,{posted:0,draft:3200,net:3200});
  ret.state="posted";
  assert.deepEqual(dispatchEvidence(charge,rows).adjustment,{posted:3200,draft:0,net:0});
  ret.reversal_id="undo-2";
  assert.equal(dispatchEvidence(product,rows).adjustment,null);
  console.log("PASS dispatch freight shows active fee returns only, separate from item returns and payments");
}
{
  const sale={id:"S",party_id:"A",kind:"sale"};
  const receipt={id:"R",target_id:"S",party_id:"A",kind:"receipt",state:"posted"};
  const credit={...receipt,id:"C",kind:"sale_credit",credit_source_id:"T"};
  const ret={...receipt,id:"T",kind:"sale_return"};
  const refund={...receipt,id:"F",kind:"sale_refund",credit_source_id:"T",target_id:null};
  const draft={...receipt,id:"D",state:"draft"},cancel={...receipt,id:"X",reversal_id:"rev"};
  const rows=[receipt,draft,cancel,credit,ret,refund,{...receipt,kind:"payment"},
    {...receipt,party_id:"B"},{...receipt,target_id:"S2"},{...receipt,state:"discarded"}];
  assert.deepEqual(linkedTradeRows(sale,rows),[receipt,draft,cancel,credit,ret]);
  assert.deepEqual(linkedTradeRows(ret,rows),[credit,refund]);
  assert.deepEqual(linkedTradeRows(receipt,rows),[]);
  console.log("PASS linked payments, reversals, return credits and refunds stay on the correct trade");
}
{
  const link=(kind,extra={})=>linkedTradeButton({kind,reference:"<A-1>",trade_date:"2026-12-30",gross:6514,state:"posted",...extra},2);
  for(const kind of ["sale_return","purchase_return"]){
    assert.match(link(kind),/data-linked-history="2"[^>]*>\s*확정 .*&lt;A-1&gt;.*data-amount="negative">-6,514원/);
    assert.match(link(kind,{state:"draft"}),/초안 .*data-amount="negative">-6,514원/);
    assert.match(link(kind,{reversal_id:"rev",gross:-6514}),/취소 .*data-amount="negative">-6,514원/);
    assert.match(link(kind,{gross:0}),/data-amount="zero">0원/);
    assert.doesNotMatch(link(kind,{gross:null}),/data-amount/);
  }
  for(const kind of ["payment","receipt","sale_credit","purchase_credit","sale_refund","purchase_refund"])
    assert.match(link(kind),/data-amount="positive">6,514원/);
  console.log("PASS linked merchandise returns match history signs without changing cash, credit or refund amounts");
}
import {plannedTrade,selectedReturn,tradeTarget,returnSource,returnReferenceLookup} from "../static/erp/desktop.js";
{
  const parent={id:"r",party_id:"P",kind:"sale_return",return_mode:"carry",state:"posted",reference:"RET"};
  const resolve=(kind,changes={},factor=1)=>returnSource({kind,credit_source_id:"r",target_id:"s",party_id:"P"},
    new Map([["r",{...parent,...changes}]]),[{id:"r",factor}]);
  assert.deepEqual(resolve("sale_credit"),{id:"r",label:"원반입 · RET"});
  assert.equal(resolve("purchase_refund",{kind:"purchase_return",return_mode:"refund",reversal_id:"v"}).label,"원반출 · RET (취소)");
  for(const kind of ["purchase_credit","sale_refund","payment"])assert.equal(resolve(kind),undefined);
  for(const change of [{party_id:"P2"},{id:"other"},{state:"draft"},{reference:""}])
    assert.equal(resolve("sale_credit",change),undefined);
  assert.equal(resolve("sale_credit",{},-1),undefined);
  console.log("PASS credit origin respects return direction, mode, posted activity and party");
}
{
  const parent={id:"s",party_id:"P",kind:"sale",state:"posted",reference:"S-02"};
  const rows=[{id:"s",factor:1}];
  const resolve=(kind,changes={},activity=rows)=>tradeTarget({kind,target_id:"s",party_id:"P",factor:-1},
    new Map([["s",{...parent,...changes}]]),activity);
  assert.deepEqual(resolve("receipt"),{id:"s",label:"원매출 · S-02"});
  assert.equal(resolve("sale_return",{reversal_id:"rev"}).label,"원매출 · S-02 (취소)");
  assert.equal(resolve("sale_credit").label,"차감 대상 · S-02");
  for(const kind of ["payment","purchase_return","purchase_credit"]){
    assert.equal(resolve(kind),undefined);
    assert.equal(resolve(kind,{kind:"purchase"}).id,"s");
  }
  for(const change of [{party_id:"P2"},{id:"another"},{state:"draft"}])
    assert.equal(resolve("receipt",change),undefined);
  assert.equal(resolve("income"),undefined);
  assert.equal(resolve("receipt",{},[{id:"s",factor:-1}]),undefined);
  console.log("PASS trade navigation respects original allocation, direction and party");
}
{
  const sale={id:"s",party_id:"p",kind:"sale",quantity:5,state:"posted",factor:1};
  const ret={target_id:"s",kind:"sale_return",state:"draft",quantity:2};
  const rest={...ret,state:"posted",quantity:3};
  assert.equal(selectedReturn([ret],sale),"sale_return");
  assert.equal(selectedReturn([ret,rest],sale),undefined);
  assert.equal(selectedReturn([ret,{...rest,reversal_id:"cancel"}],sale),"sale_return");
  assert.equal(selectedReturn([rest,{...ret,state:"discarded"}],sale),"sale_return");
  assert.equal(selectedReturn([ret,rest],{...sale,id:"p",kind:"purchase"}),"purchase_return");
  for(const blocked of [{state:"draft"},{factor:-1},{kind:"sale_return"},{reversal_id:"undo"},
    {balju_order:"order"},{balju_line:"uid"},{balju_link:"import"},{movement_id:"ship"},
    {cost_type:"shipping"},{voucher_ref:"incomplete"},{party_id:null}]){
    assert.equal(selectedReturn([],{...sale,...blocked}),undefined);
  }
  const sibling={...sale,id:"line2"};
  assert.equal(selectedReturn([rest],sale,{lines:[sale,sibling]}),"sale_return");
  assert.equal(selectedReturn([],sale,{lines:[sale,{...sibling,movement_id:"ship"}]}),undefined);
  console.log("PASS selected return for a posted trade rejects linked, exhausted, incomplete or reversed sources");
  for(const [kind,cost_type] of [["sale","fee"],["purchase","shipping"]]){
    const base={...sale,kind,cost_type,quantity:1,price:2961,tax:296,gross:3257,reference:"A"};
    const back={target_id:base.id,kind:kind+"_return",quantity:1,state:"draft"};
    assert.equal(selectedReturn([base],base),kind+"_return");
    assert.equal(selectedReturn([base,back],base),undefined);
    assert.equal(selectedReturn([base,{...back,quantity:0}],base),undefined);
    assert.equal(selectedReturn([base,{...back,state:"posted"}],base),undefined);
    assert.equal(selectedReturn([base,{...back,state:"posted",reversal_id:"undo"}],base),kind+"_return");
    assert.equal(selectedReturn([base,{...back,state:"discarded"}],base),kind+"_return");
    for(const change of [{sku_id:"item"},{quantity:2},{price:2960},{tax:295},{manual_group:"m"},
       {booking_batch:"b"},{freight_key:"f"},{reviewed_freight:3257},{source_shipped:"2026-12-25"},
       {original_booking:{}},{balju_link:"l"},{manual_stock_id:"stock"},{book_id:"cash"},{movement_id:"m"},
       {state:"draft"},{factor:-1},{reversal_id:"undo"},{cost_type:"unknown"},{reference:""}])
      assert.equal(selectedReturn([],{...base,...change}),undefined);
    assert.equal(selectedReturn([],base,{lines:[base]}),undefined);
  }
  console.log("PASS journal accepts only verified standalone charges with no active credit");
}
import {statementPriorBalance,statementPrintError} from "../static/erp/reports.js";
{
  const sale={id:1,kind:"sale",state:"posted",trade_date:"2026-12-23",sku_id:3,party_code:"S",remaining:8800};
  const ret={...sale,id:2,target_id:1,kind:"sale_return",quantity:2};
  const db={actor:1,permissions:["erp_finance_write"],finance:{entries:[sale,ret],products:[{id:3,unit:"개"}],revisions:[]}};
  const check=(edits,scope={ids:[1]})=>statementPrintError(db,{...db,finance:{...db.finance,...edits}},scope);
  assert.equal(check({entries:[ret,{...sale,price_order:23},{...sale,id:4}]}),"");
  assert.match(check({entries:[sale,{...ret,reversal_id:4}]}),/중단/);
  assert.match(check({entries:[sale,ret,{...ret,id:4}]}),/중단/);
  for(const field of ["target","balju_order","balju_line"]){
    assert.match(check({entries:[sale,{...ret,[field]:"different"}]}),/중단/);
  }
  assert.match(check({entries:[{...sale,remaining:0},ret]}),/중단/);
  assert.match(check({products:[{id:3,unit:"박스"}]}),/중단/);
  assert.match(check({revisions:[{id:1,sale_id:1,revision:1}]}),/중단/);
  assert.match(statementPrintError(db,{...db,permissions:[]},{ids:[1]}),/권한/);
  const period={period:{from:sale.trade_date,to:sale.trade_date,codes:["S"]}};
  assert.equal(check({entries:[sale,ret,{...sale,id:4,party_code:"P"}]},period),"");
  assert.match(check({entries:[sale,ret,{...sale,id:4}]},period),/중단/);
  console.log("PASS statement print rechecks selected sales, returns, units, balance, revisions and period membership");
}
{
  const sale={id:"s",party_id:"p",kind:"sale",state:"posted",trade_date:"2026-12-03"};
  const finance={entries:[sale,{id:"a",party_id:"p"},{id:"b",party_id:"q"}],
    activity:[{id:"s",effective_on:"2026-12-03",ar_balance:"999"},
      {id:"b",effective_on:"2026-12-02",ar_balance:"222"},
      {id:"a",effective_on:"2026-12-02",ar_balance:"9007199254740993"}]};
  assert.equal(statementPriorBalance(sale,finance),9007199254740993n);
  assert.equal(statementPriorBalance({...sale,trade_date:"2026-12-02"},finance),0n);
  assert.equal(statementPriorBalance({...sale,reversal_id:"r"},finance),null);
}
import {needsSlipDateReview,needsSlipItemReview} from "../static/erp/ledger.js";
{
  const sku={required:true,value:""};
  for(const name of ["qty","price","tax"]){
    assert.ok(needsSlipItemReview(name,{sku}));
    for(const state of [{required:false},{value:"PAN"},{hidden:true},{disabled:true}]){
      assert.equal(needsSlipItemReview(name,{sku:{...sku,...state}}),false);
    }
    assert.equal(needsSlipItemReview(name,{sku,costType:{value:"shipping"}}),false);
    assert.equal(needsSlipItemReview(name,{}),false);
  }
  assert.equal(needsSlipItemReview("sku",{sku}),false);
  for(const value of ["sale","purchase"]){
    const form={sku,kind:{value},party:{value:"P"},date:{validity:{valid:false}}};
    assert.ok(needsSlipItemReview("memo",form,true));
    assert.ok(needsSlipDateReview("memo",form,true));
    assert.ok(!needsSlipItemReview("memo",form,false));
    assert.ok(!needsSlipDateReview("memo",form,false));
    assert.ok(!needsSlipItemReview("memo",{...form,sku:{required:false}},true));
    assert.ok(!needsSlipItemReview("memo",{...form,costType:{value:"fee"}},true));
  }
  for(const value of ["sale","purchase"])for(const name of ["slipCategory","paymentMethod","planBook","manualStock"]){
    const form={sku,kind:{value}};
    for(const direct of [false,true]){
      assert.ok(needsSlipItemReview(name,form,direct));
      for(const state of [{required:false},{value:"PAN"},{hidden:true},{disabled:true},{readOnly:true}]){
        assert.equal(needsSlipItemReview(name,{...form,sku:{...sku,...state}},direct),false);
      }
      assert.equal(needsSlipItemReview(name,{...form,costType:{value:"shipping"}},direct),false);
      assert.equal(needsSlipItemReview(name,{...form,kind:{value:value+"_return"}},direct),false);
    }
  }
  console.log("PASS multi-line payment and category jumps check the required item");
  console.log("PASS require registered items only on multi-line amount jumps");
}
{
  for(const value of ["sale","purchase","sale_return","purchase_return","income","expense"]){
    const returns=value.endsWith("_return"),cash=["income","expense"].includes(value);
    const selected=returns?{returnMode:{}}:cash?{book:{value:"B"}}:{party:{value:"P"}};
    const fields={...selected,kind:{value},date:{validity:{valid:false}}};
    for(const key of cash?["price"]:returns?["qty","tax","movement"]:["qty","price","tax"]){
      assert.ok(needsSlipDateReview(key,fields));
      assert.equal(needsSlipDateReview(key,{...fields,date:{validity:{valid:true}}}),false);
      assert.equal(needsSlipDateReview(key,{...fields,date:{...fields.date,disabled:true}}),false);
    }
  }
  console.log("PASS missing dates after jumping to amounts on six entry types");
}
{
  for(const value of ["sale","purchase","sale_return","purchase_return","income","expense"]){
    const linked=value.endsWith("_return"),cash=["income","expense"].includes(value);
    const selected=linked?{returnMode:{}}:cash?{book:{value:"B"}}:{party:{value:"P"}};
    const form={...selected,kind:{value},memo:{value:"직접 입력"},price:{value:""},date:{validity:{valid:false}}};
    if(!cash)form.qty={value:""};
    assert.ok(needsSlipDateReview("memo",form,true));
    form.date.validity.valid=true;
    assert.equal(needsSlipDateReview("memo",form,true),false);
    assert.equal(quickSlipStep({key:"Enter"},"memo",form,linked),cash?"price":"qty");
  }
  console.log("PASS F9 memo date review preserves the next empty amount across six entry types");
}
{
  for(const value of ["receipt","payment"]){
    const fields={kind:{value},book:{value:"b"},price:{value:"150"},date:{validity:{valid:false}}};
    for(const quick of [true,false]){
      for(const key of ["reference","memo","slipCategory","price"]){
        assert.ok(needsSlipDateReview(key,fields,quick));
        assert.equal(needsSlipDateReview(key,{...fields,book:{value:""}},quick),false);
        assert.equal(needsSlipDateReview(key,{...fields,price:{readOnly:true}},quick),false);
        assert.equal(needsSlipDateReview(key,{...fields,date:{validity:{valid:true}}},quick),false);
      }
      assert.equal(needsSlipDateReview("date",fields,quick),false);
    }
  }
  console.log("PASS linked receipt and payment field jumps recheck the selected date");
}
{
  const fields={date:{validity:{valid:false}},book:{value:"B"}};
  for(const name of ["reference","memo"]){
    assert.ok(needsSlipDateReview(name,fields,false,true));
    assert.ok(!needsSlipDateReview(name,fields));
    for(const book of [{value:""},{value:"B",disabled:true}]){
      assert.ok(!needsSlipDateReview(name,{...fields,book},false,true));
    }
    for(const date of [{validity:{valid:true}},{disabled:true},{readOnly:true},{hidden:true}]){
      assert.ok(!needsSlipDateReview(name,{...fields,date},false,true));
    }
  }
  assert.ok(!needsSlipDateReview("date",fields,false,true));
  console.log("PASS whole-voucher settlements recheck dates without a separate amount or kind input");
}
{
  const date={validity:{valid:false}};
  for(const value of ["purchase","sale","purchase_return","sale_return","income","expense"]){
    const cash=["income","expense"].includes(value),returns=value.endsWith("_return");
    const context=returns?{returnMode:{}}:cash?{book:{value:"B"}}:{party:{value:"P"}};
    const names=returns?["returnMode","manualStock"]:cash?[]:["paymentMethod","planBook","manualStock"];
    for(const name of ["slipCategory",...names]){
      const fields={date,kind:{value},...context,[name]:{value:name==="planBook"?"":"chosen"}};
      assert.ok(needsSlipDateReview(name,fields));
      assert.ok(!needsSlipDateReview(name,{...fields,date:{validity:{valid:true}}}));
      for(const flag of ["disabled","hidden","readOnly"])
        assert.ok(!needsSlipDateReview(name,{...fields,[name]:{[flag]:true}}));
      if(!returns)assert.ok(!needsSlipDateReview(name,{...fields,[cash?"book":"party"]:{value:""}}));
    }
  }
  console.log("PASS trade category, settlement plan and return choices respect the slip date");
}
{
  const fields={date:{validity:{valid:false}},party:{value:"P"},kind:{value:"purchase"}};
  assert.equal(needsSlipDateReview("party",fields),true);
  assert.equal(needsSlipDateReview("kind",fields),true);
  assert.equal(needsSlipDateReview("sku",fields),false);
  for(const value of ["purchase","sale"]){
    for(const [name,choice] of [["sku","A"],["costType",""],["costType","shipping"]]){
      const form={...fields,kind:{value},[name]:{value:choice}};
      assert.equal(needsSlipDateReview(name,form),true);
      assert.equal(needsSlipDateReview(name,{...form,party:{value:""}}),false);
      assert.equal(needsSlipDateReview(name,{...form,[name]:{value:choice,disabled:true}}),false);
      assert.equal(needsSlipDateReview(name,{...form,date:{validity:{valid:true}}}),false);
    }
  }
  assert.equal(needsSlipDateReview("party",{...fields,date:{...fields.date,readOnly:true}}),false);
  assert.equal(needsSlipDateReview("party",{...fields,kind:{value:"income"}}),false);
  assert.equal(needsSlipDateReview("party",{...fields,date:{validity:{valid:true}}}),false);
  for(const value of ["income","expense"]){
    const cash={book:{value:"B"},kind:{value}};
    const invalid={...cash,date:{validity:{valid:false}}};
    assert.equal(needsSlipDateReview("memo",invalid,true),true);
    assert.equal(needsSlipDateReview("memo",invalid,false),false);
    assert.equal(needsSlipDateReview("memo",{...invalid,book:{value:""}},true),false);
    for(const name of ["book","kind"]){
      for(const reason of ["valueMissing","badInput","rangeOverflow","rangeUnderflow"]){
        const date={validity:{valid:false,[reason]:true}};
        assert.equal(needsSlipDateReview(name,{...cash,date}),true);
        assert.equal(needsSlipDateReview(name,{...cash,date,book:{value:""}}),false);
        assert.equal(needsSlipDateReview(name,{...cash,date:{...date,disabled:true}}),false);
      }
      assert.equal(needsSlipDateReview(name,{...cash,date:{validity:{valid:true}}}),false);
    }
  }
}
import {allocationDecisionText,allocationScopeText,allocationBreakdown,groupAmountTotal,manualLineAmounts,shipmentPriceNote,copyPriceNote,previousPriceHTML,recordedPriceBasis,previousTradeAmounts} from "../static/erp/ledger.js";
{
  const shippingQuote={side:"sale",active:true,suspended:false,price:3100,quantity:8};
  assert.match(shipmentPriceNote(shippingQuote,"2961",3),/3,100원.*단가 -139원.*공급가액 -417원/);
  for(const patch of [{active:false},{side:"purchase"},{suspended:true},{price:0}])
    assert.equal(shipmentPriceNote({...shippingQuote,...patch},"2961",3),"");
  const original={id:"src",state:"posted",party_id:"A",sku_id:"pan",kind:"sale",price:1200,quantity:2,gross:2640,tax:240};
  const copied={...original,id:"dst",state:"draft",copy_origin_id:"src",price:1000,quantity:1,gross:1100,tax:100};
  assert.match(copyPriceNote(copied,original),/1,200원 → 1,000원 · 단가 차이 -200원/);
  assert.match(copyPriceNote(copied,{...original,reversal_id:"void"}),/원본 취소/);
  for(const change of [{party_id:"B"},{kind:"purchase"},{sku_id:"lid"},{balju_line:"uid"},{movement_id:"m"},
      {state:"draft"},{id:"wrong"},{cost_type:"shipping"},{gross:2000}])
    assert.equal(copyPriceNote(copied,{...original,...change}),"");
  const row={state:"posted",id:"now",price_basis_id:"old",kind:"sale",trade_date:"2026-12-23",sku_id:1,party_id:2};
  const old={...row,id:"old",price_basis_id:null,reversal_id:"later"};
  const check=(change={},current=row)=>recordedPriceBasis(new Map([["old",{...old,...change}]]),current);
  assert.deepEqual(check(),old);
  for(const change of [{party_id:4},{kind:"purchase"},{sku_id:3},{trade_date:"2026-12-24"},{state:"draft"},{cost_type:"shipping"}])
    assert.equal(check(change),undefined);
  assert.equal(check({},{...row,id:"old"}),undefined);
  assert.equal(check({},{...row,state:"draft"}),undefined);
  const basis={trade_date:"2026-12-23",reference:"<b>1,000원</b>",price:1100};
  const lower=previousPriceHTML(basis,1000);
  assert.ok(lower.includes("&lt;b&gt;1,000원&lt;/b&gt;"));
  assert.equal(lower.match(/data-amount=/g).length,2);
  assert.ok(lower.includes('data-amount="negative">-100원'));
  assert.match(previousPriceHTML(basis,2100),/positive">\+1,000원/);
  assert.match(previousPriceHTML({...basis,reversal_id:"r"},1100),/동일 단가.*이후 취소/);
  assert.equal(previousPriceHTML(null,1100),"이전 확정 거래 없음");
  const trade={...basis,quantity:3,price:2961,tax:887,gross:9770};
  assert.match(previousTradeAmounts(trade),/수량 3.*공급단가.*2,961원.*세액.*887원.*품목 합계.*9,770원/);
  assert.equal(previousTradeAmounts({...trade,gross:9771}),"");
  assert.equal(previousTradeAmounts({...trade,quantity:0}),"");
  assert.equal(previousTradeAmounts(null),"");
  assert.match(previousPriceHTML(null,1100,"missing"),/근거 전표 미확인/);
  console.log("PASS prior price and signed difference ignore currency-like references");
}
{
  const total=groupAmountTotal("수금 합계",9007199254740993n);
  assert.match(total,/data-decision-total><strong>수금 합계 <span data-amount="positive">9,007,199,254,740,993원/);
  assert.match(groupAmountTotal("합계",-1200n),/data-amount="negative">-1,200원/);
  assert.match(groupAmountTotal("지급 합계",0),/data-amount="zero">0원/);
  const line=manualLineAmounts({quantity:1200,price:2500,tax:0,memo:"적요 123원"});
  assert.match(line,/1,200 × <span data-amount="positive">2,500원<\/span> \+ 세액 <span data-amount="zero">0원/);
  assert.equal(line.match(/data-amount=/g).length,2);
  assert.ok(!line.includes("123원"));
  console.log("PASS grouped voucher amounts keep full precision and never tag quantities or notes as money");
}
{
  const group=[{id:"a",gross:2200},{id:"b",gross:3300}];
  const parts=group.map(e=>({...e,target:e.id.toUpperCase()}));
  assert.equal(allocationBreakdown(parts,{id:"b",factor:-1}),"-5,500원 · A -2,200원 · 선택 B -3,300원");
  assert.equal(allocationBreakdown(parts,{id:"a",factor:1,reversal_id:"rev"}),"5,500원 · 선택 A 2,200원 · B 3,300원");
  assert.equal(allocationBreakdown(parts.slice(0,1),{id:"a"}),"2,200원 · A 2,200원");
  console.log("PASS settlement breakdown retains selected allocation and reversal sign");
  assert.equal(allocationDecisionText(group,"b"),"선택 2번 3,300원 · 나머지 1건 2,200원 · 전체 처리 금액 5,500원");
  assert.equal(allocationDecisionText(group,"c"),"");
  assert.equal(allocationScopeText([]),"");
  assert.match(allocationScopeText(group.slice(0,1)),/1건\(2,200원\)/);
  assert.match(allocationScopeText(group),/2건\(5,500원\)/);
  assert.equal(allocationDecisionText(group.slice(1),"b"),"");
}
import {decisionSelection,draftDecisionIncludes,submitLedgerAction,settlementHistory,movementDraftResult,manualDraftResult,manualDecisionResult} from "../static/erp/ledger.js";
{
  const reviewed=["A","B"].map((id,i)=>({id,manual_group:"A",manual_count:i?null:2,serial:i+1,
    state:"draft",kind:"purchase",party_id:"P",author:3,trade_date:"2026-12-22",sku_id:"S"+i,
    memo:"item",price:1000,tax:100,quantity:1,gross:1100,manual_stock_id:"W"}));
  const posted=reviewed.map((e,i)=>({...e,state:"posted",decision_id:"P"+i,reviewer:4}));
  const reversed=posted.map((e,i)=>({...e,reversal_id:"R"+i,reversed_by:4,reversed_on:"2026-12-24",reason:"정정"}));
  for(const reverse of [false,true]){
    const data={manualGroup:"A",manualTotal:2200,actor:4,manualLines:reviewed.map(({id})=>({id})),
      request:reverse?"R0":"P0",op:reverse?"reverse":"post",date:"2026-12-24",reason:"정정"};
    const rows=reverse?reversed:posted;
    const activity=posted.map(e=>({id:e.id,factor:1}));
    if(reverse)activity.push(...posted.map(e=>({id:e.id,factor:-1})));
    const run=(patch={},ack={saved:true,count:2},entries=[{...rows[1],...patch},rows[0]],records=activity,change={})=>
      manualDecisionResult({finance:{entries,activity:records}},{...data,...change},ack,reverse?posted:reviewed);
    assert.equal(run().ok,true);
    assert.match(run({},{duplicate:true}).message,/추가 처리 없음/);
    for(const ack of [{saved:true,count:1},{duplicate:true,count:1},{saved:true},{}])
      assert.equal(run({},ack).ok,false);
    for(const patch of [{state:"draft"},{manual_group:"Z"},{serial:4},{gross:1200},{tax:200},
        {manual_stock_id:"W2"},{sku_id:"X"},{party_id:"Q"},{movement_id:"M"},{balju_order:"Y"},
        {decision_id:"P0"},...(reverse?[{reversal_id:"R0"},{reason:"다른 사유"},{reversed_by:5},
        {reversed_on:"2026-12-23"}]:[{reviewer:1},{reversal_id:"R1"}])])
      assert.equal(run(patch).ok,false);
    assert.equal(run({},undefined,[rows[0]],activity.filter(e=>e.id==="A")).ok,false);
    assert.equal(run({},undefined,rows,activity.slice(1)).ok,false);
    for(const change of [{manualTotal:1200},{request:"X"},{manualLines:[{id:"B"},{id:"A"}]}])
      assert.equal(run({},undefined,rows,activity,change).ok,false);
  }
  console.log("PASS manual decisions verify reviewed lines, action IDs, journal effects and counts");
  const drafts=reviewed.map(r=>({...r,reference:"SB-"+r.id,party_code:"ABC"}));
  const discard={op:"discard",request:"D",actor:4,manualGroup:"A",manualTotal:2200,
    manualLines:drafts.map(({id})=>({id}))};
  const book={entries:[],activity:[],products:drafts.map(r=>({id:r.sku_id,code:r.sku_id+"-code"}))};
  const items=drafts.map(r=>({...r,sku_code:r.sku_id+"-code",discarded_at:"2026-12-24",
    discard_method:"manual",reviewer:4})).reverse();
  const check=(change={},finance=book,ack={saved:true,count:2},rows=drafts)=>
    manualDecisionResult({finance},discard,ack,rows,{manualDiscard:"D",dateBasis:"trade",more:false,items,...change});
  assert.equal(check().ok,true);
  assert.match(check({},book,{duplicate:true}).message,/추가 처리 없음/);
  assert.equal(check({},book,{saved:true,count:1}).ok,false);
  assert.equal(check({},{...book,entries:[drafts[1]]}).ok,false);
  assert.equal(check({},{...book,activity:[{id:"A",factor:1}]}).ok,false);
  assert.equal(check({},book,undefined,[drafts[0],{...drafts[1],balju_line:"Q"}]).ok,false);
  for(const change of [{manualDiscard:"OTHER"},{dateBasis:"discarded"},{more:true},{items:[]},
      {items:[items[0],items[0]]},{items:[items[0]]}])assert.equal(check(change).ok,false);
  for(const patch of [{reviewer:1},{discard_method:"single"},{discarded_at:null},{serial:22},
      {trade_date:"2026-12-23"},{sku_code:"other"},{party_code:"Z"},{price:1090},{tax:10},
      {quantity:2},{author:4},{reference:"another"},{memo:"changed"}])
    assert.equal(check({items:[{...items[0],...patch},items[1]]}).ok,false);
  console.log("PASS manual discard verifies original rows in the request-specific register and active ledger");
}
{
  const first={sku:"S",qty:3,price:2961,tax:897,memo:" 첫째 "};
  const last={sku:"T",qty:10,price:1000,tax:1000,manualStock:"W",memo:"둘째"};
  const base={...first,request:"A",actor:3,kind:"sale",date:"2026-12-22",party:"P",reference:"SB",extraItems:[last]};
  const saved={saved:true,count:2},retry={duplicate:true};
  const head={id:"A",manual_group:"A",manual_count:2,reference:"SB",kind:"sale",trade_date:base.date,
    party_id:"P",author:3,sku_id:"S",state:"draft",quantity:3,price:2961,tax:897,gross:9780,memo:"첫째"};
  const child={...head,id:"B",manual_count:null,reference:"SB-02",sku_id:"T",manual_stock_id:"W",
    quantity:10,price:1000,tax:1000,gross:11000,memo:"둘째"};
  for(const oneVoucher of [true,false]){
    const lines=[head,child].map((e,i)=>oneVoucher?{...e,voucher_line:String(i+1),voucher_count:2,voucher_ref:"SB"}:e);
    const other={...child,id:"C",manual_group:"C"};
    const check=(patch={},result=saved,entries=[other,{...lines[1],...patch},lines[0]])=>
      manualDraftResult({finance:{entries}},{...base,oneVoucher},result);
    assert.equal(check().ok,true);
    assert.match(check({},retry).message,/추가 저장 없음/);
    for(const result of [{saved:true},{saved:true,count:1},{saved:true,count:"2"},{...retry,count:3}])
      assert.equal(check({},result).ok,false);
    for(const patch of [{id:"A"},{manual_group:"C"},{manual_count:2},{author:5},{party_id:"Q"},
        {trade_date:"2026-12-21"},{sku_id:"S"},{manual_stock_id:null},{quantity:9},{price:999},
        {gross:11001},{tax:1001},{memo:"다름"},{state:"posted"},{state:"discarded"},{reversal_id:"x"},
        {kind:"purchase"},{reference:"SB"},{reference:"SB-03"},{voucher_line:"1"},{voucher_ref:"X"},
        {voucher_count:3},{balju_order:"SO"},{balju_link:"X"},{balju_line:"L"},{movement_id:"D"}])
      assert.equal(check(patch,retry).ok,false);
    for(const entries of [[lines[0],other],[...lines,{...other,manual_group:"A"}],[{...lines[0],id:"X"},lines[1]]])
      assert.equal(check({},saved,entries).ok,false);
  }
  console.log("PASS multi-item save checks exact group, amounts, stock, voucher positions and acknowledgement");
}
{
  const order={id:"R",party_id:"P",stock_id:"W",line_ref:"line",balju_order:"O",component_line:"group"};
  const move={action_id:"ship",reservation_id:"R",party_id:"P",sku_id:"S",quantity:3,
    moved_on:"2026-12-20",operation:"ship",line_ref:"line"};
  const data={kind:"sale",request:"A",actor:7,party:"P",sku:"S",price:2961,tax:897,qty:3,
    date:"2026-12-21",movement:"ship"};
  const row={kind:"sale",id:"A",author:7,party_id:"P",sku_id:"S",price:2961,tax:897,quantity:3,
    trade_date:data.date,movement_id:"ship",gross:9780,state:"draft"};
  const snapshot={finance:{entries:[row]},orders:[order],fulfilment:[move]};
  const check=(patch={},extra={},retry=false)=>movementDraftResult({...snapshot,finance:{entries:[{...row,...patch}]},...extra},
    data,{order,move},retry);
  assert.match(check().message,/출고 1건 · 매출 초안 1건 저장 완료/);
  assert.match(check({},{},true).message,/기존 요청.*추가 저장 없음/);
  for(const patch of [{author:9},{kind:"purchase"},{id:"B"},{movement_id:"T"},{sku_id:"B"},{party_id:"B"},
      {quantity:2},{price:2999},{gross:9776},{tax:893},{trade_date:move.moved_on},{target_id:"x"}])
    assert.equal(check(patch).ok,false);
  for(const extra of [{finance:{entries:[row,row]}},{orders:[{...order,balju_order:"Z"}]},
      {orders:[{...order,component_line:"other"}]},{fulfilment:[{...move,line_ref:"new"}]},
      {orders:[]},{fulfilment:[move,move]},{fulfilment:[]},{finance:{entries:[]}}])
    assert.equal(check({},extra).ok,false);
  assert.match(check({state:"posted"}).message,/이미 확정/);
  assert.match(check({state:"posted",reversal_id:"rev"}).message,/이미 취소/);
  assert.match(check({state:"discarded"}).message,/이미 폐기/);
  const back={...move,operation:"return",action_id:"back"};
  const request={...data,kind:"sale_return",request:"B",movement:"back",target:"A",sku:undefined,qty:1,tax:299};
  const credit={...row,id:"B",kind:"sale_return",movement_id:"back",target_id:"A",quantity:1,tax:299,gross:3260};
  const verify=(ship=move,entry=credit)=>movementDraftResult({...snapshot,fulfilment:[ship,back],
    finance:{entries:[{...row,state:"posted"},entry]}},request,{move:back,order});
  assert.match(verify().message,/회수 1건 · 반입 초안 1건/);
  assert.equal(verify({...move,reservation_id:"other"}).ok,false);
  assert.equal(verify(move,{...credit,target_id:"x"}).ok,false);
  console.log("PASS movement drafts verify order, source sale, amounts, retry and changed state");
}
{
  const read=api=>settlementHistory(api,7,"request");
  const discarded={events:[{label:"전표 등록"},{label:"초안 폐기"}]};
  assert.equal(await read(async query=>{
    assert.deepEqual(query,{op:"entry_history",actor:7,entry:"request"});
    return discarded;
  }),discarded);
  const missing="대상 자료를 찾을 수 없습니다. 새로고침 후 다시 선택하세요.";
  const rejected=(status,message)=>async()=>{throw Object.assign(new Error(message),{status});};
  assert.equal(await read(rejected(409,missing)),null);
  await assert.rejects(read(rejected(409,"로그인 계정이 변경되었습니다.")));
  await assert.rejects(read(rejected(503,missing)));
  await assert.rejects(read(async()=>({events:[]})));
  console.log("PASS a missing settlement draft can be rechecked only after ruling out discarded history");
}
{
  for(const op of ["post","reverse","discard","voucher_settlement"]){
    const data=op==="voucher_settlement"?{op,voucher:"source",request:"selected"}:{op,entry:"selected",request:"original"};
    assert.equal(decisionSelection(data,"source"),"selected");
    for(const error of [new TypeError(),new SyntaxError(),Object.assign(new Error(),{status:502}),null]){
      let calls=0;
      await assert.rejects(submitLedgerAction(async sent=>{
        assert.equal(sent,data);
        calls++;
        if(error)throw error;
        return {};
      },data,"selected"),e=>e.changedEntry==="selected"&&e.uncertainDecision===op&&/다시 조회/.test(e.message));
      assert.equal(calls,1);
    }
    const conflict=Object.assign(new Error("상태 변경"),{status:409,changedEntry:"other"});
    await assert.rejects(submitLedgerAction(async()=>{throw conflict;},data,"selected"),e=>e===conflict);
    for(const result of [{saved:true},{duplicate:true}])
      assert.equal(await submitLedgerAction(async()=>result,data,"selected"),result);
  }
  const draft={op:"draft",request:"same-request",quickEntry:true};
  for(const result of [null,undefined,{},false,{saved:false},{duplicate:false},{saved:"true"},{duplicate:1},{count:1}]){
    let calls=0;
    await assert.rejects(submitLedgerAction(async sent=>{
      calls++;
      assert.equal(sent,draft);
      return result;
    },draft),/초안 저장 결과/);
    assert.equal(calls,1);
  }
  for(const result of [{saved:true},{saved:true,count:2},{duplicate:true}])
    assert.equal(await submitLedgerAction(async()=>result,draft),result);
  for(const error of [new TypeError(),new SyntaxError(),{status:502},{status:408},{name:"AbortError"}])
    await assert.rejects(submitLedgerAction(async()=>{throw error;},draft),
      err=>err.uncertainDraft===true&&/초안 저장 결과/.test(err.message));
  const conflict=Object.assign(new Error("번호 중복"),{status:409,referenceConflict:true});
  await assert.rejects(submitLedgerAction(async()=>{throw conflict;},draft),error=>error===conflict);
  console.log("PASS an unacknowledged draft cannot advance continuous entry or resend itself");
  console.log("PASS ledger decisions require readback after an uncertain response");
}
{
  const data={op:"post",manualGroup:"first",manualLines:[{id:"first"},{id:"second"}]};
  assert.equal(decisionSelection(data,"second"),"second");
  for(const op of ["post","discard"]){
    const decision={...data,op};
    assert.ok(draftDecisionIncludes(decision,"second","first"));
    assert.ok(!draftDecisionIncludes(decision,"other","first"));
    assert.ok(!draftDecisionIncludes(decision,"second","other"));
    assert.ok(!draftDecisionIncludes({op,entry:"second"},"second","first"));
    assert.ok(draftDecisionIncludes({op,entry:"first"},"first","first"));
  }
  assert.ok(!draftDecisionIncludes({...data,op:"reverse"},"second","first"));
  assert.equal(decisionSelection({...data,op:"reverse"},"second"),"second");
  assert.equal(decisionSelection(data,"elsewhere"),"first");
  assert.equal(decisionSelection({op:"draft",request:"new"},"second"),"new");
  assert.equal(decisionSelection({op:"post",entry:"single"},"second"),"single");
}
import {partyPeriodBalances,partyRowEffect,cashRowEffect,cashPeriodBalances,printablePartyPeriod,printableCashPeriod} from "../static/erp/ledger.js";
{
  const book={id:"B",opening:30,opening_date:"2026-12-02"};
  const view={scope:"B",from:"2026-12-01",to:"2026-12-03",query:""};
  const row={book_id:"B",book_balance:0,effective_on:view.to};
  const period=printableCashPeriod([row],view,[row],book);
  assert.deepEqual(period,{opening:30n,closing:0n,change:-30n,openedDuring:true});
  assert.equal(printableCashPeriod([row],{...view,from:book.opening_date},[row],book).openedDuring,true);
  assert.equal(printableCashPeriod([row],{...view,from:view.to},[row],book).openedDuring,false);
  assert.equal(printableCashPeriod([row],{...view,filters:{memo:"X"}},[row],book),null);
  assert.equal(printableCashPeriod([row],view,[row],{...book,id:"C"}),null);
  assert.equal(printableCashPeriod([row,row],view,[row],book),null);
  console.log("PASS cash period preview excludes filtered, incomplete and other books");
}
{
  const view={scope:"S",from:"2026-12-02",to:"2026-12-02",query:""};
  const sale={party_id:"S",effective_on:view.from,ar:100,ap:0};
  const reversal={...sale,ar:-100},prior={...sale,effective_on:"2026-12-01",ar:80};
  const activity=[reversal,sale,prior],rows=[sale,reversal];
  assert.equal(printablePartyPeriod(activity,view,rows).ar.closing,80n);
  for(const filters of [{scope:""},{query:"S"},{filters:{memo:"S"}},{from:""},{to:""}])
    assert.equal(printablePartyPeriod(activity,{...view,...filters},rows),null);
  assert.equal(printablePartyPeriod(activity,view,[sale]),null);
  assert.equal(printablePartyPeriod(activity,view,[sale,sale]),null);
  console.log("PASS restrict printed balances to a complete single-party ledger period");
}
{
  const book={id:"A",opening:50,opening_date:"2026-12-01"};
  const day="2026-12-02",prior=book.opening_date;
  const rows=[["A","2026-12-03",80],["B",day,100],["A",day,0],["A",day,20],["A",prior,70]]
    .map(([book_id,effective_on,book_balance])=>({book_id,effective_on,book_balance}));
  assert.deepEqual(cashPeriodBalances(rows,book,day,day),{opening:70n,change:-70n,closing:0n});
  assert.deepEqual(cashPeriodBalances(rows,book,prior,""),{opening:50n,change:30n,closing:80n});
  assert.equal(cashPeriodBalances(rows,book,day,prior),null);
  assert.ok(cashPeriodBalances(rows,book,"","2026-11-30").beforeOpening);
  console.log("PASS cash opening and net change by book with same-day closing and zero balance");
}
{
  const row={party_id:"P",factor:-1,effective_on:"2026-12-02",ap:100,ap_balance:"330"};
  assert.equal(partyRowEffect(row),"2026-12-02 취소 · 미지급 230원 → 330원 (+100원)");
  assert.match(partyRowEffect({...row,factor:1,ap:-100}),/확정 · 미지급 430원 → 330원 \(−100원\)/);
  assert.equal(partyRowEffect({...row,state:"draft"}),"");
  assert.equal(partyRowEffect({...row,ap:0}),"");
}
{
  const row={book_id:"B",effective_on:"2026-12-02",factor:1,cash:-550,book_balance:"0",reversal_id:"R"};
  assert.equal(cashRowEffect(row),"2026-12-02 확정 · 장부 잔액 550원 → 0원 (−550원)");
  assert.equal(cashRowEffect({...row,factor:-1,cash:550,book_balance:"550"}),"2026-12-02 취소 · 장부 잔액 0원 → 550원 (+550원)");
  assert.match(cashRowEffect({...row,book_balance:"9007199254740993"}),/9,007,199,254,741,543원 → 9,007,199,254,740,993원/);
  for(const patch of [{state:"draft"},{book_id:null},{cash:0},{book_balance:null},{effective_on:null}])
    assert.equal(cashRowEffect({...row,...patch}),"");
  console.log("PASS cash activity selected line and signed reversal balances");
}
{
  const row={party_id:"S",effective_on:"2026-12-02",ar:300,ap:0};
  const rows=[{...row,effective_on:"2026-12-01"},row,{...row,ar:-100},
    {...row,party_id:"P",ar:0,ap:400},{...row,effective_on:"2026-12-03"}];
  assert.deepEqual(partyPeriodBalances(rows,"S","2026-12-02","2026-12-02").ar,{opening:300n,change:200n,closing:500n});
  assert.equal(partyPeriodBalances(rows,"S","","").ap.closing,0n);
  assert.equal(partyPeriodBalances(rows,"","","").ap.closing,400n);
  assert.equal(partyPeriodBalances(rows,"S","2026-12-03","2026-12-01"),null);
}
import {amountHTML,guardNumberWheel} from "../static/erp/amounts.js";
{
  function wheel(field={},modifiers={},focused=true){
    const target={type:"number",...field};
    target.ownerDocument={activeElement:focused?target:null};
    let stopped=false;
    guardNumberWheel({target,...modifiers,preventDefault(){stopped=true;}});
    return stopped;
  }
  assert.equal(wheel(),true);
  assert.equal(wheel({},{},false),false);
  for(const field of [{type:"text"},{type:"date"},{disabled:true},{readOnly:true}])
    assert.equal(wheel(field),false);
  for(const key of ["ctrlKey","metaKey"])assert.equal(wheel({},{[key]:true}),false);
  console.log("PASS wheel protects editable amounts and quantities without blocking zoom or unrelated scrolling");
}
import {pickedTradeTaxes} from "../static/erp/ledger.js";
{
  const line=(price,qty="1",sku="A",tax="")=>({sku,qty,price,tax});
  const plan=(items,mode="round")=>pickedTradeTaxes(items,new Set(["EX"]),mode);
  const items=[line("2961"),line("2961","3"),line("2500","2","EX"),line(""),line("2500","1","A","0")];
  for(const mode of ["","zero","invalid"])assert.deepEqual(plan(items,mode),[]);
  const result=plan(items);
  assert.deepEqual(result.map(r=>[r.index,r.tax,r.mode,r.change?.delta]),[
    [0,"299","round",3],[1,"887","round",-1],[2,"0","zero",undefined]]);
  assert.deepEqual(items.map(r=>r.tax),["","","","","0"]);
  assert.equal(plan([line("2966")])[0].change.before,3263);
  assert.equal(plan([line("2966")],"truncate")[0].change.before,3262);
  for(const [bad,reason] of [[line("1"),/음수/],[line("2961","1","EX"),/면세/],
    [line("999999999999","2"),/12자리/],[line("3000","0"),/수량/]]){
    const blocked=plan([items[0],bad,items[2]]);
    assert.equal(blocked.length,1);
    assert.equal(blocked[0].index,1);
    assert.match(blocked[0].error,reason);
  }
  console.log("PASS inventory bulk VAT is opt-in, per line and atomic on exempt, negative and overflow errors");
}
import {voucherTaxComparison,lineTaxComparison,blankTradeTaxes,blankTaxButtonHTML,adjustedLineTaxes} from "../static/erp/ledger.js";
{
  const row=(price,tax="")=>({sku:"A",qty:"1",price,tax});
  const label=(items,mode="round")=>blankTaxButtonHTML(mode,blankTradeTaxes(items,new Set(),mode));
  const editable=[row("2966"),row("3000","0"),row("2961","299")];
  for(const [mode,amount,delta] of [["round",297,-3],["truncate",296,-2]]){
    const html=label(editable,mode);
    assert.match(html,/1건 .*positive">294원/);
    assert.ok(html.includes("조정 전 "+amountHTML(amount,true)));
    assert.ok(html.includes(amountHTML(delta,true)));
  }
  assert.match(label([row("2961"),row("3000")]),/1건 조정 .*positive">\+3원/);
  assert.match(label([row("2961"),row("2966")]),/2건 조정 .*zero">0원/);
  assert.doesNotMatch(label([row("3000")]),/조정 전/);
  assert.doesNotMatch(label([row("2966"),row("3")]),/원|조정 전/);
  assert.match(label([row("2966"),row("3")]),/보류 · 2번 품목 확인/);
  assert.equal(label([row("3000","0")]),"");
  assert.match(blankTaxButtonHTML("zero",[{index:0,tax:"0"}]),/면세 빈 세액 일괄 입력.*zero">0원/);
  console.log("PASS preview original and adjusted VAT for blank rows only without hiding net-zero adjustments");
}
{
  const row=(sku,price,tax="")=>({sku,qty:"1",price,tax});
  const exempt=new Set(["B"]);
  const lines=[row("A","2961"),row("B","3007"),row("C","3"),row("D","909090909090"),row("E","4000","0")];
  const targets=blankTradeTaxes(lines,exempt,"round");
  assert.deepEqual(targets[0],{index:0,tax:"299",change:{before:3257,gross:3260,tax:299,delta:3}});
  const pair=[row("A","2961"),{...row("C","1501"),qty:"2"}];
  for(const mode of ["round","truncate"]){
    const batch=blankTradeTaxes(pair,exempt,mode);
    assert.deepEqual(batch[1],{index:1,tax:"298",change:{before:3302,gross:3300,tax:298,delta:-2}});
    const sorted=batch.map(({index,tax,change})=>{
      const line={...pair[index],party:"P",kind:"sale",tax};
      return {...line,roundingBasis:lineRoundingBasis(line,null,change)};
    }).reverse();
    assert.deepEqual(sorted.map(line=>lineRoundingBasis(line,line.roundingBasis).change.delta),[-2,3]);
    assert.equal(lineRoundingBasis({...sorted[0],qty:"1"},sorted[0].roundingBasis),null);
    assert.deepEqual(blankTradeTaxes(sorted,exempt,mode),[]);
  }
  assert.equal(targets.length,3);
  assert.match(targets[1].error,/음수/);
  assert.match(targets[2].error,/12자리/);
  assert.ok(targets.slice(1).every(t=>!("tax" in t)));
  assert.match(blankTradeTaxes(lines,exempt,"zero")[0].error,/면세/);
  assert.deepEqual(blankTradeTaxes([row("B","3000")],exempt,"zero"),[{index:0,tax:"0"}]);
  assert.ok(lines.slice(0,4).every(t=>t.tax===""));
  assert.deepEqual(adjustedLineTaxes([2961n,2961n],598n,"round"),{tax:598n,difference:0n});
  assert.deepEqual(adjustedLineTaxes([2961n,3003n],596n,"truncate"),{tax:596n,difference:0n});
  assert.deepEqual(adjustedLineTaxes([95n],10n,"round"),{tax:15n,difference:-5n});
  assert.deepEqual(adjustedLineTaxes([95n],10n,"truncate"),{tax:5n,difference:5n});
  assert.match(adjustedLineTaxes([2961n,3n],299n,"truncate").error,/음수/);
  assert.match(adjustedLineTaxes([999999999999n],0n,"round").error,/12자리/);
  console.log("PASS blank tax batches flag impossible adjustments and voucher comparisons use each adjusted item gross");
}
{
  const amounts=[1005n,2005n];
  assert.deepEqual(lineTaxComparison(amounts,301n),{truncate:300n,round:302n,vsTruncate:1n,vsRound:-1n});
  assert.equal(voucherTaxComparison(3010n,301n).vsRound,0n);
  assert.deepEqual(lineTaxComparison([999999999995n],0n),voucherTaxComparison(999999999995n,0n));
}
{
  assert.deepEqual(voucherTaxComparison(1005n,100n),{truncate:100n,round:101n,vsTruncate:0n,vsRound:-1n});
  assert.deepEqual(voucherTaxComparison(1004n,101n),{truncate:100n,round:100n,vsTruncate:1n,vsRound:1n});
  assert.equal(voucherTaxComparison(999999999995n,0n).vsRound,-100000000000n);
}
import {reviewedTradeRow,manualResetSummary,manualReviewCounts,manualReviewIndices,nextManualReviewIndex,manualReviewSummary,manualReviewTotals,previewTaxEnabled,quickTaxReview,quickCardRemainder,manualLineBreakdown,manualOrderRows,sortManualOrder,manualQuantityReview,manualQuantityParts,manualWarehouseSplits,manualStockProjections,manualLineHoldHints} from "../static/erp/ledger.js";
{
  const product=new Map([["pan",{code:"PAN",name:"팬"}]]);
  const item=Object.freeze({sku:"pan",memo:"거래",qty:"1",price:"2961",tax:"296"});
  const stale=Object.freeze({...item,qty:"2",taxBasis:{...item,calcMode:"round"}});
  assert.equal(reviewedTradeRow(stale,new Set(),staleQuantityTax).tax,"");
  assert.equal(reviewedTradeRow(stale,new Set(),staleQuantityTax).pendingTaxBasis,"수량 변경 전 세액");
  const repriced={...stale,qty:"1",price:"2962"};
  assert.equal(reviewedTradeRow(repriced,new Set(),row=>staleQuantityTax(row,true)).pendingTaxBasis,"단가 변경 전 세액");
  const pendingRows=manualOrderRows([stale,item,repriced],product,new Set(),null,row=>staleQuantityTax(row,true));
  assert.deepEqual(pendingRows.map(r=>r.tax),[null,296n,null]);
  assert.match(pendingRows[0].quantityTaxIssue.message,/수량 변경/);
  assert.match(pendingRows[2].quantityTaxIssue.message,/단가 변경/);
  for(const desc of [false,true])assert.deepEqual(sortManualOrder(pendingRows,"tax",desc).map(r=>r.line),[item,stale,repriced]);
  assert.equal(stale.tax,"296");
  console.log("PASS tax sorting keeps pending recalculations last without changing draft lines");
  assert.equal(reviewedTradeRow(item,new Set(),staleQuantityTax).pendingTaxBasis,undefined);
  assert.equal(reviewedTradeRow(item,new Set(),staleQuantityTax).tax,"299");
  assert.match(manualResetSummary([item,stale],1,product,new Set(),staleQuantityTax),/1건만 합산 3,260원/);
  const summary=other=>manualResetSummary([item,other],1,product,new Set());
  assert.equal(summary(item),"편집 중 2번 · PAN · 팬\n세액 포함 합계 6,520원");
  for(const change of [{price:""},{sku:""},{memo:""},{tax:""},{price:"1001",tax:"0"}])
    assert.match(summary({...item,...change}),/입력 완료 1건만 합산 3,260원 · 입력 중 1건/);
  const row=(price,entered)=>{
    const adjustment=roundItemGross(1,price,entered);
    return {amount:BigInt(price),tax:BigInt(adjustment?.tax??entered),adjustment};
  };
  const up=row(2961,296),down=row(2961,301);
  const check=manualReviewTotals([up,down]);
  const changed={qty:"1",price:"500",tax:"50"};
  const mixed=[{line:{...changed,taxBasis:{...changed,scopeChanged:true}},priceReminder:"이전 단가"},
    {line:changed,priceReminder:"단가 재확인",qtyReminder:"단위 확인"},{line:changed,taxFree:true,tax:50n}];
  assert.equal(nextManualReviewIndex(mixed,0),1);
  assert.equal(nextManualReviewIndex(mixed,2),0);
  assert.equal(nextManualReviewIndex([mixed[1],{line:changed}],0),0);
  assert.equal(nextManualReviewIndex([{line:changed}]),-1);
  assert.deepEqual(manualReviewIndices(mixed),[0,1,2]);
  assert.deepEqual(manualReviewIndices([{line:changed},mixed[2]]),[1]);
  assert.deepEqual(manualReviewIndices([{line:changed}]),[]);
  assert.deepEqual(manualReviewCounts(mixed),{quantity:1,price:2,tax:2});
  assert.equal(manualReviewSummary(mixed),"수량 재확인 1건 · 단가 재확인 2건 · 세액 재확인 2건");
  assert.equal(manualReviewSummary([{line:changed}]),"");
  mixed[0].priceReminder="";
  assert.deepEqual(manualReviewCounts(mixed.reverse()),{quantity:1,price:1,tax:2});
  for(const kind of ["sale","purchase"]){
    assert.ok(previewTaxEnabled(kind,"",true));
    assert.equal(previewTaxEnabled(kind,"shipping",true),false);
    assert.equal(previewTaxEnabled(kind,"",false),false);
    assert.equal(previewTaxEnabled(kind+"_return","",true),false);
  }
  console.log("PASS manual product previews offer tax checks independently of cash settlement");
  const upTax=quickTaxReview([up]);
  assert.deepEqual(upTax,{before:296n,delta:3n,after:299n,exempt:0n});
  assert.deepEqual(quickTaxReview([down]),{before:301n,delta:-2n,after:299n,exempt:0n});
  const exempt={...row(4000,0),taxFree:true};
  assert.deepEqual(quickTaxReview([up,down,exempt]),{before:597n,delta:1n,after:598n,exempt:4000n});
  assert.deepEqual(quickTaxReview([up,row(2961,302)]),{before:598n,delta:0n,after:598n,exempt:0n});
  assert.deepEqual(quickTaxReview([row(2961,294)]),{before:294n,delta:5n,after:299n,exempt:0n});
  for(const item of [{...up,tax:null},{...up,tax:-1n},{...up,amount:null},{...up,tax:296n},
      {...up,taxFree:true},{...up,adjustment:{...up.adjustment,delta:5}},
      {...up,adjustment:{...up.adjustment,gross:3261}},{...up,adjustment:{...up.adjustment,before:3254}},
      {...exempt,tax:10n},{...exempt,amount:4001n}]){
    assert.equal(quickTaxReview([up,item]),null);
  }
  assert.equal(quickTaxReview([]),null);
  console.log("PASS F9 tax review retains item-level changes, exempts and invalid rows without re-rounding totals");
  assert.equal(check.gross,6520n);
  assert.deepEqual(manualReviewTotals([down,up]),check);
  assert.match(check.html,/5,922원.*598원.*6,520원/);
  assert.match(check.html,/data-adjustment-total data-internal-note.*반올림 2건.*positive">\+1원/);
  assert.match(manualReviewTotals([down]).html,/negative">-2원/);
  assert.match(manualReviewTotals([down,row(2961,297)]).html,/반올림 2건.*zero">0원/);
  const mixedTax=manualReviewTotals([up,exempt,row(2961,302)]);
  assert.equal(mixedTax.gross,10520n);
  assert.match(mixedTax.html,/반올림 2건.*zero">0원.*증가 1건.*positive">\+3원.*감소 1건.*negative">-3원/);
  assert.match(manualReviewTotals([up,up,down]).html,/증가 2건.*positive">\+6원.*감소 1건.*negative">-2원/);
  assert.doesNotMatch(manualReviewTotals([up]).html,/감소|증가/);
  console.log("PASS opposing rounded tax changes remain visible when net zero and exclude exempt rows");
  const untouched=manualReviewTotals([row(3000,0)]);
  assert.doesNotMatch(untouched.html,/data-adjustment-total/);
  assert.match(untouched.html,/세액 .*zero">0원/);
  assert.equal(manualReviewTotals([]).gross,0n);
  assert.equal(manualReviewTotals([{amount:9007199254740992n,tax:1n}]).gross,9007199254740993n);
  console.log("PASS manual order and preview share exact totals and signed per-line adjustments even when net zero");
}
{
  const show=(patch,ready=false)=>manualLineBreakdown(manualOrderRows([
    {sku:"p",memo:"팬",qty:"6",price:"2345",tax:"",...patch}
  ],new Map())[0],ready).replace(/<[^>]*>/g,"");
  assert.equal(show({}),"6 × 2,345원 · 세액 입력 필요");
  assert.equal(show({price:""}),"6 · 단가 입력 필요");
  assert.equal(show({tax:"0"},true),"6 × 2,345원 + 세액 0원");
  for(const change of [{qty:""},{price:"<b>"},{sku:""},{tax:"-1"},{price:"999999999999"}])
    assert.equal(show(change),"");
  console.log("PASS pending batch rows show the entered quantity and price without assuming zero tax");
}
{
  const catalog=new Map([["a",{code:"A",unit:"개"}],["b",{code:"B",unit:"통"}]]);
  const stocks=new Map([["one",{warehouse:"본창고"}],["two",{warehouse:"제2창고"}]]);
  const row=(sku_id,manual_stock_id,quantity)=>({sku_id,manual_stock_id,quantity});
  const split=(...rows)=>manualWarehouseSplits(rows,catalog,stocks);
  const a=row("a","one","1000");
  assert.deepEqual(split(a,row("b","one","3")),[]);
  assert.deepEqual(split(a,a),[]);
  assert.deepEqual(split(a,row("a","two","2"),row("a","","3")),["A · 합계 1,005개 · 본창고 1,000개 / 제2창고 2개 / 장부만 3개"]);
  console.log("PASS per-SKU warehouse totals keep ledger-only quantities separate");
}
{
  const catalog=new Map([["p",{unit:" 개 "}],["q",{unit:"묶음"}]]);
  const lines=[{sku_id:"p",quantity:2,manual_stock_id:"wh"},{sku_id:"q",quantity:4},
    {sku_id:"p",quantity:3}];
  const review=(kind,rows=lines)=>manualQuantityParts(rows,catalog,kind);
  assert.deepEqual(review("sale"),{subtotal:"수량 5개 · 4묶음",movement:"출고 예정 2개 / 장부만 4묶음 · 3개"});
  assert.equal(review("purchase").movement,"입고 예정 2개 / 장부만 4묶음 · 3개");
  assert.equal(review("sale",[{...lines[0],balju_order:"BM"},lines[1]]),null);
  assert.equal(review("sale",lines.slice(1)).movement,"장부만");
  assert.equal(review("sale",[]),null);
  assert.equal(review("sale_return"),null);
  for(const change of [{balju_line:"line"},{movement_id:"move"},{balju_link:"group"},{sku_id:"unknown"}]){
    assert.equal(review("sale",[lines[0],{...lines[1],...change}]),null);
  }
  console.log("PASS hides only quantity subtotals while keeping stock impact separate from ledger rows and linked sources");
}
{
  const catalog=new Map([["A",{unit:"개"}],["B",{unit:"세트"}],["C",{unit:"개"}]]);
  const a={sku_id:"A",quantity:3,manual_stock_id:"main"};
  const b={sku_id:"B",quantity:2};
  const c={sku_id:"C",quantity:4,manual_stock_id:"other"};
  const review=(op,kind="sale",rows=[a,b,c])=>manualQuantityReview(rows,catalog,kind,op);
  assert.equal(review("post"),"수량 7개 · 2세트 / 출고 예정 7개 / 장부만 2세트");
  assert.equal(review("reverse"),"수량 7개 · 2세트 / 취소 시 입고 7개 / 장부만 2세트");
  assert.equal(review("post","purchase"),"수량 7개 · 2세트 / 입고 예정 7개 / 장부만 2세트");
  assert.equal(review("reverse","purchase"),"수량 7개 · 2세트 / 취소 시 출고 7개 / 장부만 2세트");
  assert.equal(review("post","sale",[b]),"수량 2세트 / 장부만");
  assert.equal(review("post","sale",[a,{...b,manual_stock_id:"kit"}]),"수량 3개 · 2세트 / 출고 예정 3개 · 2세트");
  assert.equal(review("discard"),"수량 7개 · 2세트 / 재고 변동 없음");
  assert.equal(review("post","sale",[a,{...b,sku_id:"unknown"}]),"");
  assert.equal(review("post","sale",[]),"");
  assert.equal(review("post","sale",[{...a,balju_line:"linked"}]),"");
  console.log("PASS manual grouped quantity and warehouse changes by unit and operation");
}
{
  const items=new Map([
    ["A",{code:"T10",name:"팬 10",unit:"개"}],["B",{code:"T2",name:"팬 2",unit:"개"}]
  ]);
  const a={sku:"A",qty:"2",price:"900",tax:"180",memo:"팬",manualStock:"w1",privateBasis:"q1"};
  const b={sku:"B",qty:"10",price:"100",tax:"0",memo:"세트",manualStock:"w2"};
  const c={...a,qty:"2",price:"500",tax:"",manualStock:"w3",privateBasis:"q2"};
  const blank={sku:"",qty:"",price:"",tax:"",memo:""};
  const lines=[a,blank,b,c].map(Object.freeze);
  const specDb={permissions:["erp_view"],finance:{products:[...items].map(([id,p])=>({id,...p,name:"팬"}))},
    itemProfiles:[{code:"T10",specification:"28cm"},{code:"T2",specification:"30cm"}]};
  const specRows=db=>manualOrderRows(lines,items,undefined,currentProductSpecs(db));
  assert.deepEqual(specRows(specDb).map(r=>r.spec),["28cm",undefined,"30cm","28cm"]);
  assert.deepEqual(specRows({...specDb,permissions:[]}).map(r=>r.spec),Array(4).fill(undefined));
  assert.deepEqual(sortManualOrder(specRows(specDb),"code").map(r=>r.spec),["30cm","28cm","28cm",undefined]);
  assert.ok(lines.every(line=>!("spec" in line)));
  console.log("PASS manual review specs follow item IDs through sorting and never enter saved lines");
  const plan={planned:"2026-12-31",amount:6600,note:"비공개"},book={name:"본점",balance:50000};
  assert.equal(manualPreviewPayment("sale",true,"credit",plan,book),"외상 · 수금 예정 2026-12-31 · 6,600원 · 일정 미등록");
  assert.equal(manualPreviewPayment("purchase",true,"credit"),"외상 · 지급 일정 미지정");
  assert.equal(manualPreviewPayment("purchase",true,"bank",plan,book),"결제 예정 · 은행 · 본점 · 장부 미반영");
  assert.equal(manualPreviewPayment("sale",true,"cash",plan),"결제 예정 · 현금 · 장부 선택 필요");
  assert.equal(manualPreviewPayment("sale",false,"cash",plan,book),"결제는 전표별로 등록합니다.");
  assert.equal(manualPreviewPayment("sale",true,undefined,plan,book),"");
  console.log("PASS manual preview limits draft payment to current method without notes or book balances");
  const pan={name:"팬 <28> & 30",code:"P",line:{memo:"내부 메모"}},pot={name:"냄비",code:"K"};
  assert.equal(quickVoucherSummary([]),"");
  assert.match(quickVoucherSummary([pan]),/data-preview-summary>팬 &lt;28&gt; &amp; 30<\/strong>/);
  assert.match(quickVoucherSummary([pot,pan,pan],true),/data-preview-summary data-cash-items>냄비 외 2건</);
  assert.match(quickVoucherSummary([{name:" ",code:"K"},pan]),/>K 외 1건</);
  assert.doesNotMatch(quickVoucherSummary([pan,pot]),/data-cash-items|내부 메모|냄비/);
  assert.equal(pan.line.memo,"내부 메모");
  console.log("PASS quick voucher preview separates representative item from line memos in current row order");
  const categories=[
    {id:"a",category:"c",kind:"memo",name:"배송",note:"메모 비공개"},
    {id:"b",category:"d",kind:"budget",name:"배송"},
    {id:"e",category:"f",kind:"memo",name:"사용중지",retired:true}
  ];
  assert.equal(manualPreviewCategories(categories,"a",["b"],true),
    "한 전표 · 대표 거래범주 적요범주 · 배송 · 추가 1건　예산범주 · 배송");
  assert.equal(manualPreviewCategories(categories,"b",["a"],false),
    "분리 전표 공통 · 대표 거래범주 예산범주 · 배송 · 추가 1건　적요범주 · 배송");
  assert.equal(manualPreviewCategories(categories,"a",[],true),"한 전표 · 대표 거래범주 적요범주 · 배송");
  assert.equal(manualPreviewCategories(categories,"",[],true),"거래범주 미지정");
  for(const key of ["c","e","missing"])
    assert.equal(manualPreviewCategories(categories,"a",[key],true),"거래범주를 다시 확인하세요.");
  console.log("PASS internal voucher review follows selected category revisions and scope without disclosing notes");
  assert.equal(manualMemoSummary({itemNote:"비고"}),"");
  const slots=manualMemoSummary({itemMemos:["","<내부>","","","별도"]});
  assert.match(slots,/data-internal-note.*품목 메모 2.*&lt;내부&gt;.*품목 메모 5.*별도/);
  assert.doesNotMatch(slots,/메모 [134]|<내부>/);
  assert.equal(manualPreviewNote(undefined,true),"");
  assert.equal(manualPreviewNote("  \n ",false),"");
  const internal=manualPreviewNote("  내부\n작업 <b>&</b>  ",true);
  assert.match(internal,/한 전표 · 참고사항 · 내부용/);
  assert.match(internal,/data-internal-note/);
  assert.match(internal,/내부\n작업 &lt;b&gt;&amp;&lt;\/b&gt;<\/p>/);
  assert.match(manualPreviewNote("공통",false),/분리 전표 공통 · 참고사항/);
  console.log("PASS review keeps optional internal notes separate, multiline and escaped for both save modes");
  assert.equal(manualPreviewMarks("normal",false,false,true),"");
  assert.equal(manualPreviewMarks("<b>",false,false,false),"");
  assert.match(manualPreviewMarks("important",false,false,true),/자료중요도 · 중요/);
  assert.doesNotMatch(manualPreviewMarks("important",false,false,true),/증빙없음/);
  const branchMarks=manualPreviewMarks("very_important",true,true,false);
  assert.match(branchMarks,/분리 전표 공통 · 내부용/);
  assert.match(branchMarks,/매우중요/);
  assert.match(branchMarks,/증빙없음 \(본지사 기본값\)/);
  assert.match(manualPreviewMarks("normal",false,true,true),/증빙없음 해제/);
  assert.doesNotMatch(manualPreviewMarks("normal",true,false,true),/본지사|해제|자료중요도/);
  console.log("PASS F9 differentiates internal priority and proof overrides from a branch default");
  const stockMap=new Map([["w1",{code:"T10",warehouse:"본창고",available:77}],["w2",{code:"T10",warehouse:"다른 창고"}]]);
  const detail=(line,gross,recipes)=>manualActionDetail(manualOrderRows([line],items)[0],gross,items,stockMap,recipes);
  assert.equal(detail({...a,warehouse:"본창고 · 판매가능 77개"},1980n),"본창고 · 2개 · 합계 1,980원");
  assert.equal(detail({...a,manualStock:""},1980n),"장부만 · 2개 · 합계 1,980원");
  assert.equal(detail(b,1000n),"창고 확인 필요 · 10개 · 합계 1,000원");
  assert.match(detail(a,1980n,{w1:{parts:[{}]}}),/^창고 확인 필요/);
  assert.equal(detail({...a,qty:""},null),"본창고 · 수량 확인 필요 · 입력 중");
  assert.equal(detail(c,null),"창고 확인 필요 · 2개 · 입력 중");
  assert.equal(detail(blank,null),"품목 미선택");
  console.log("PASS manual action details distinguish matching warehouse, ledger only and incomplete lines without balances");
  const notes=manualOrderRows([{...a,itemNote:"나",memo:"가"},{...b,itemNote:"가",memo:"나"}],items);
  assert.deepEqual(sortManualOrder(notes,"note").map(r=>r.line.itemNote),["가","나"]);
  assert.equal(sortManualOrder(notes,"note")[0].line.sku,"B");
  console.log("PASS internal item notes follow the line when sorting");
  const stockLines=[{...a,itemMemos:["","","<본창고>","",""]},{...b,itemMemos:["","","","","예비"]}];
  const sortedMemos=sortManualOrder(manualOrderRows(stockLines,items),"qty",true)
    .map(row=>manualMemoSummary(row.line,{stacked:true}));
  assert.match(sortedMemos[0],/data-internal-note>품목 메모 5 · 내부용.*예비/);
  assert.match(sortedMemos[1],/data-internal-note>품목 메모 3 · 내부용.*&lt;본창고&gt;/);
  assert.doesNotMatch(sortedMemos[0],/본창고/);
  assert.deepEqual(stockLines.map(line=>line.manualStock),["w1","w2"]);
  console.log("PASS reordered memo labels and escaped contents stay with their own warehouse line");
  const units=manualOrderRows([a,blank,b,c],new Map([...items,["B",{unit:"묶음"}]]));
  assert.deepEqual(sortManualOrder(units,"unit").map(r=>r.line),[a,c,b,blank]);
  assert.deepEqual(sortManualOrder(units,"unit",true).map(r=>r.line),[b,a,c,blank]);
  const changed=manualOrderRows([a,{...b,qty:"13",qtyBasis:{qty:"13",unit:"개"}}],
    new Map([...items,["B",{unit:"묶음"}]]));
  assert.deepEqual(sortManualOrder(changed,"unit",true).map(r=>r.qtyReminder),["수량 재확인 · 개 → 묶음 · 13 묶음",""]);
  console.log("PASS quantity unit reminder follows the changed item after reorder");
  console.log("PASS unit ordering preserves ties and puts missing units last");
  const rows=manualOrderRows(lines,items,new Set(["B"]));
  assert.equal(rows[0].amount,1800n);
  assert.equal(rows[2].tax,0n);
  assert.equal(rows[3].tax,null);
  assert.equal(rows[1].amount,null);
  assert.equal(rows[2].taxFree,true);
  assert.equal(rows[0].taxFree,false);
  assert.equal(rows[0].label,"");
  assert.equal(rows[2].label,"면세 품목");
  const revised=manualOrderRows([{...b,tax:"300"},{...b,tax:""}],items,new Set(["B"]));
  assert.deepEqual(revised.map(row=>row.label),["면세 품목 · 세액 확인","면세 품목"]);
  assert.equal(revised[0].line.memo,"세트");
  console.log("PASS manual item list and sorting share tax labels without changing the memo");
  const by=(key,desc=false)=>sortManualOrder(rows,key,desc).map(row=>row.line);
  assert.deepEqual(by("code"),[b,a,c,blank]);
  assert.deepEqual(by("name",true),[a,c,b,blank]);
  assert.deepEqual(by("qty",true),[b,a,c,blank]);
  assert.deepEqual(by("price"),[b,c,a,blank]);
  assert.deepEqual(by("amount"),[b,c,a,blank]);
  assert.deepEqual(by("tax",true),[a,b,blank,c]);
  assert.deepEqual(by("tax"),[b,a,blank,c]);
  assert.equal(by("amount")[1],c);
  assert.deepEqual(rows.map(row=>row.line),lines);
  assert.deepEqual(by("unknown"),lines);
  const [big,bad]=manualOrderRows([{...a,qty:"99999999",price:"999999999999"},{...a,price:"1e5"}],items);
  assert.equal(big.amount,99999999n*999999999999n);
  assert.equal(bad.amount,null);
  console.log("PASS manual item order keeps original rows, units, stock, quotes, stable ties and missing tax apart from zero");
}

import {returnPostingIssue,quickHistoryItem,quickHistoryItemLabel,quickItemBreakdown,quickHistoryStock,quickPrivateReview,quickHistoryOrigin,quickHistoryOriginStatus,quickHistoryPayment,quickHistoryError,quickReversalDate,quickHistoryMonth,quickMonthDrafts,quickHistoryPeriods,quickHistoryShifts,quickRevisionTaxBasis,quickRevisionArrow,quickRevisionMatch,quickRevisionField,quickRevisionData,quickRevisionPayment,quickRevisionBalanceError,quickRevisionBookError,quickDraftReviewError,quickDiscardError,quickReviewHolds,quickReviewStops,quickHeldLine,revisionDescriptionError,reportRow} from "../static/erp/ledger.js";
{
  const data={request:"ab".repeat(16),replacesQuick:"old",actor:3,kind:"sale",date:"2024-02-29",
    reference:"Q",memo:"팬",price:2961,party:"p",sku:"s",qty:3,tax:893,paymentPlan:{method:"cash",book:"B"}};
  const row={id:"abababab-abab-abab-abab-abababababab",state:"draft",quick_entry:true,quick_editable:true,
    author:3,kind:"sale",trade_date:data.date,party_id:"p",sku_id:"s",reference:"Q",memo:"팬",
    quantity:3,price:2961,tax:897,gross:9780,payment_plan:data.paymentPlan};
  const match=(...entries)=>quickRevisionMatch(entries,{data,adjusted:897,gross:9780});
  assert.equal(match(row),row);
  const primary={category:"A",name:"영업",kind:"memo"},extra={category:"B",name:"정기",kind:"budget"};
  const categories=[{...primary,id:"A2",revision:2,retired:false},{...extra,id:"B1",revision:1,retired:false}];
  const assigned={...row,quick_category_version:["A2","B1"],slip_category:primary,slip_categories:[primary,extra]};
  const verify=(entry,slipCategories)=>quickRevisionMatch([entry],{data:{...data,slipCategory:["A2","B1"]},
    adjusted:897,gross:9780},{slipCategories});
  assert.equal(verify(assigned,categories),assigned);
  assert.equal(verify(assigned),undefined);
  assert.equal(verify(assigned,[categories[0]]),undefined);
  assert.equal(verify({...assigned,slip_categories:[primary,{...extra,name:"변경"}]},categories),undefined);
  assert.equal(verify(assigned,[categories[0],{...categories[1],retired:true}]),undefined);
  assert.equal(match(row,{id:"old",state:"discarded"}),row);
  assert.equal(match(row,{id:"old",state:"draft"}),undefined);
  assert.equal(match(row,{...row,id:data.request}),undefined);
  assert.equal(match(),undefined);
  for(const diff of [{id:"other"},{author:4},{state:"posted"},{quick_editable:false},{quick_entry:false},
      {party_id:"other"},{book_id:"B"},{sku_id:"other"},{trade_date:"2024-02-23"},{kind:"purchase"},
      {reference:"X"},{memo:"다름"},{price:2962,tax:894},{quantity:1},{gross:9776},{tax:893},
      {payment_plan:{method:"cash",book:"C"}},{balju_line:"1"},{movement_id:"M"},{bank_ref:"K"},
      {no_proof:true},{slip_note:"변경"},{copy_origin_id:"another"}])
    assert.equal(match({...row,...diff}),undefined);
  console.log("PASS quick replacement requires the exact reviewed draft, adjusted tax and absence of the retired source");
}
{
  const numeric=name=>({name,value:"12",selectionStart:0,selectionEnd:2});
  const fields=Object.fromEntries(["day","qty","price","tax","memo","revisionBook"].map(name=>[name,numeric(name)]));
  const move=(name,key="ArrowRight",extra={})=>quickRevisionArrow({key,target:fields[name],...extra},fields);
  const left=name=>move(name,"ArrowLeft");
  assert.equal(left("day"),undefined);
  assert.equal(move("day"),"qty");
  assert.equal(move("qty"),"price");
  assert.equal(left("price"),"qty");
  assert.equal(move("price"),"tax");
  assert.equal(move("tax"),"memo");
  assert.equal(left("revisionBook"),"memo");
  assert.equal(move("revisionBook"),undefined);
  assert.equal(move("memo"),undefined);
  fields.memo.selectionStart=2;
  assert.equal(move("memo"),"revisionBook");
  fields.memo.selectionStart=fields.memo.selectionEnd=0;
  assert.equal(left("memo"),"tax");
  fields.tax.readOnly=true;
  assert.equal(left("memo"),"price");
  assert.equal(move("price"),"memo");
  fields.memo.value="?찾기";
  assert.equal(left("memo"),undefined);
  delete fields.qty;
  delete fields.tax;
  delete fields.revisionBook;
  assert.equal(move("day"),"price");
  assert.equal(left("price"),"day");
  assert.equal(move("price"),"memo");
  for(const extra of [{isComposing:true},{keyCode:229},{repeat:true},{ctrlKey:true},{altKey:true},
      {shiftKey:true},{metaKey:true},{defaultPrevented:true},{target:numeric("price")}])
    assert.equal(move("price","ArrowRight",extra),undefined);
  fields.price.selectionEnd=1;
  assert.equal(move("price"),undefined);
  fields.price.selectionEnd=0;
  assert.equal(left("price"),undefined);
  console.log("PASS F9 revision arrows keep caret edits and skip absent, fixed and unsafe targets");
}
{
  const book={id:"b",name:"본사 금고",balance:"10000",opening_date:"2026-01-01"};
  const source={id:"s",quick_entry:true,quick_editable:true,state:"draft",author:5,kind:"sale",trade_date:"2026-12-30",
    quantity:1,price:2961,tax:299,gross:3260,memo:"원거래",sku_id:"pan",payment_plan:{method:"cash",book:"b"}};
  const result=quickRevisionData(source,{qty:"2",price:"2993",tax:"599",memo:"검토"},5,"next");
  const pay=(row=source,books=[book],input=result)=>quickRevisionPayment(row,books,input);
  const nextBook={...book,id:"other",name:"지점 금고",balance:9900,opening_date:"2026-12-15"};
  const choose=(revisionBook,day="30",row=source)=>quickRevisionData(row,
    {qty:"1",price:"2961",tax:"296",memo:source.memo,revisionBook,day},5,"next",false,"2026-12-31");
  const moved=choose("other"),target=moved.data.paymentPlan;
  assert.equal(moved.data.previousQuickBook,"b");
  assert.deepEqual(target,{book:"other",method:"cash"});
  assert.equal(source.payment_plan.book,"b");
  assert.equal(moved.gross,3260);
  assert.equal(quickRevisionField(source,5,"결제장부"),"revisionBook");
  assert.equal(quickRevisionField({...source,payment_plan:null},5,"결제장부"),"qty");
  assert.equal(choose("b").unchanged,true);
  assert.ok(choose("other","30",{...source,payment_plan:null}).error);
  for(const invalid of [""," other","other ",null,1])assert.ok(choose(invalid).error);
  const withBooks=(r=moved,b=nextBook)=>pay(source,[book,b],r);
  assert.match(withBooks().label,/본사 금고 → 지점 금고/);
  assert.match(withBooks().preview,/13,160원/);
  assert.equal(withBooks(choose("other","14")).field,"day");
  assert.match(withBooks(choose("other","15")).preview,/13,160원/);
  assert.ok(pay(source,[book],moved).error);
  assert.ok(pay(source,[book,nextBook,nextBook],moved).error);
  for(const wrong of [{balance:"?"},{feed:{bank:"B"}},{opening_date:"2026-12-31"}])
    assert.ok(withBooks(moved,{...nextBook,...wrong}).error);
  const checkBook=(current,strict)=>quickRevisionBookError([book,nextBook],current,target,strict);
  assert.equal(checkBook([{...nextBook,balance:"9900"}]),"");
  assert.ok(checkBook([{...nextBook,balance:10100}]));
  assert.equal(checkBook([{...nextBook,balance:10100}],false),"");
  for(const invalid of [[],[nextBook,nextBook],[{...nextBook,feed:{bank:"B"}}],[{...nextBook,name:"다른 장부"}]])
    assert.ok(checkBook(invalid,false));
  console.log("PASS F9 planned book revision keeps method, verifies identity and previews one adjusted total");
  assert.match(pay().label,/현금 · 본사 금고/);
  assert.match(pay().preview,/전액 수금 시 예상 16,590원 · 결제 미반영/);
  assert.match(pay({...source,kind:"purchase"}).preview,/전액 지급 시 예상 3,410원/);
  assert.match(pay(source,[book],{unchanged:true}).preview,/예상 13,260원/);
  assert.equal(pay(source,[book],{error:"금액 확인"}).preview,"");
  assert.match(pay({...source,payment_plan:null}).label,/외상 · 수금 일정 미지정/);
  for(const books of [[],[book,book],[{...book,opening_date:"2026-12-31"}],[{...book,feed:{bank:"A"}}]])
    assert.ok(pay(source,books).error);
  assert.match(pay(source,[{...book,balance:"n/a"}]).preview,/잔액 확인/);
  const cash={kind:"expense",book_id:"b",trade_date:source.trade_date};
  assert.match(pay(cash,[book],{data:{price:3257},gross:3257}).preview,/확정 후 예상 6,743원/);
  const db={actor:5,permissions:["erp_finance_view","erp_finance_write"],asOf:source.trade_date,
    finance:{entries:[source],books:[book],products:[{id:"pan",code:"P",unit:"개",name:"팬"}]}};
  const own={...source,reference:"F9-1",party_id:"a",party_code:"A",party:"가상"};
  const reviewed={...db,asOf:"2026-12-30T09:00:00+09:00",parties:[{id:"a",name:"가상",code:"A",trade_side:"sale"}],
    finance:{...db.finance,entries:[own],activity:[],closedPeriods:[]}};
  const discard=(entries,options={})=>quickDiscardError(reviewed,{...reviewed,finance:{...reviewed.finance,entries},...options},own);
  assert.equal(discard([own]),"");
  for(const changed of [{author:2},{state:"posted"},{reference:"changed"},{quick_entry:false},
    {trade_date:"2026-12-29"},{balju_line:"U1"},{booking_batch:"T"},{movement_id:"M"},{receipt_group:"G"},
    {price:2962,tax:298},{memo:"다른 입력"},{manual_stock_id:"X"},{target_id:"X"},{quick_editable:false},
    {slip_note:"변경"},{private_basis:"X"},{cost_type:"X"},{due_plan:"X"},{item_note:"변경"}]){
    assert.ok(discard([{...own,...changed}]));
    assert.ok(quickDiscardError(reviewed,reviewed,{...own,...changed}));
  }
  assert.ok(discard([]));
  assert.ok(discard([own,own]));
  assert.ok(discard([own],{permissions:["erp_finance_view"]}));
  assert.ok(discard([own],{actor:6}));
  assert.ok(discard([own],{asOf:""}));
  assert.ok(quickDiscardError(reviewed,reviewed,{...own,kind:"sale_return",target_id:"s1"}));
  console.log("PASS F9 discard rechecks actor, access, status, origin and exact draft before submitting");
  const check=(entries,books=[book])=>quickRevisionBalanceError(db,{...db,finance:{...db.finance,entries,books}},source);
  assert.equal(check([source],[{...book,balance:"9007199254740993"}]),"");
  for(const field of ["no_proof","proof_basis","slip_priority","slip_note","item_note"])
    assert.match(check([{...source,[field]:field.endsWith("note")?"추가 메모":field==="slip_priority"?"important":false}]),/초안이 변경/);
  const primary={category:"A",name:"영업",kind:"memo"},other={category:"B",name:"정기",kind:"budget"};
  const selected={...source,quick_category_version:["A2","B1"],slip_category:primary,slip_categories:[primary,other]};
  const categories=[{...primary,id:"A2",revision:2,retired:false},{...other,id:"B1",revision:1,retired:false}];
  const verify=(entry,slipCategories=categories)=>quickRevisionBalanceError(db,
    {...db,finance:{...db.finance,entries:[entry],slipCategories}},selected);
  const edit=entry=>quickRevisionData(entry,{qty:"2",price:"2993",tax:"599",memo:"검토"},5,"next");
  assert.equal(verify(selected),"");
  assert.deepEqual(edit(selected).data.slipCategory,["A2","B1"]);
  assert.equal(edit({...source,slip_category:primary,quick_category_version:"A2"}).data.slipCategory,"A2");
  for(const patch of [{quick_category_version:["A2","A2"]},{quick_category_version:undefined},
    {slip_category:other},{slip_categories:[primary]},{quick_category_stale:true}]){
    assert.ok(!edit({...selected,...patch}).data);
    assert.match(verify({...selected,...patch}),/범주/);
  }
  assert.match(verify({...selected,quick_category_version:["B1","A2"],slip_category:other,slip_categories:[other,primary]}),/범주/);
  for(const changed of [[],[...categories,categories[0]],[categories[0],{...categories[1],retired:true}],
    [{...categories[0],id:"A3",revision:3},categories[1]]])
    assert.match(verify(selected,changed),/범주/);
  console.log("PASS F9 revisions preserve primary and secondary category versions and detect stale reloads");
  assert.match(check([{...source,party_code:"another"}]),/초안/);
  assert.match(quickRevisionBalanceError(db,{...db,finance:{...db.finance,products:[]}},source),/품목/);
  for(const entries of [[],[source,source],[{...source,author:6}],[{...source,state:"posted"}],
                         [{...source,payment_plan:{method:"bank",book:"b"}}],[{...source,quick_editable:false}]])
    assert.match(check(entries),/초안/);
  for(const books of [[book,book],[{...book,profile:{book_no:"801"}}],[{...book,balance:null}],
                       [{...book,feed:{mode:"query"}}],[]])assert.match(check([source],books),/장부/);
  console.log("PASS quick draft balance uses the entire adjusted line once, preserving author, draft and book identity");
  const credit={...source,party_id:"p",party_code:"C",payment_plan:null};
  const party={id:"p",code:"C",trade_side:"sale"};
  const inspect=(current=credit,closedPeriods=[],parties=[party])=>quickDraftReviewError(db,
    {...db,parties,finance:{...db.finance,entries:[current],activity:[],closedPeriods}},credit);
  const hold=(row,extra={})=>quickReviewHolds([{entry:row,status:"draft"}],
    {...db,parties:[party],finance:{...db.finance,entries:[row],closedPeriods:[],...extra}}).get(row.id);
  assert.equal(hold(credit),undefined);
  assert.equal(hold({...source,party_id:"p",party_code:"C"}),undefined);
  assert.match(hold(credit,{closedPeriods:null}),/마감/);
  assert.match(hold(credit,{closedPeriods:[{party:"p",side:"sale",start:credit.trade_date,end:credit.trade_date}]}),/매출 정산 마감/);
  assert.equal(hold(credit,{closedPeriods:[{party:"p",side:"purchase",start:credit.trade_date,end:credit.trade_date}]}),undefined);
  for(const [change,match] of [[{author:7},/작성자/],[{state:"posted"},/초안/],[{state:"discarded"},/초안/],
      [{balju_line:"A-1"},/발주모아/],[{manual_stock_id:"s"},/재고/],[{bank_ref:"b"},/통장/],[{receipt_group:"r"},/연결/],
      [{party_code:"other"},/거래처/],[{sku_id:"bad"},/품목/],[{payment_plan:{book:"missing",method:"cash"}},/장부/]]){
    assert.match(hold({...credit,...change}),match);
    assert.ok(inspect({...credit,...change}));
  }
  assert.match(hold({...credit,manual_group:"m",voucher_ref:"M"}),/전체 품목/);
  assert.match(hold({...credit,manual_group:"m"}),/함께 입력/);
  console.log("PASS quick review holds separate closed, linked and unverifiable drafts before fresh individual review");
  const visible=["draft","posted","draft","draft","draft","reversed","draft"].map((status,i)=>
    ({entry:{id:"row"+i,reference:"same"},status}));
  const holds=new Map([["row1","skip"],["row3","장부"],["row2","마감"],["row6","마감"],["absent","skip"]]);
  const stops=quickReviewStops(visible,holds);
  const shared={trade_date:"2024-02-29",reference:"R-1",voucher_ref:"<공통>",voucher_line:2,voucher_count:3,
    kind:"sale_return",gross:3257,tax:296};
  const heldLine=quickHeldLine(shared,"<유통>","반입","<연결 확인>");
  assert.match(heldLine,/2024-02-29.*반입/);
  assert.match(heldLine,/&lt;공통&gt; · 2\/3/);
  assert.match(heldLine,/&lt;유통&gt;/);
  assert.match(heldLine,/&lt;연결 확인&gt;/);
  assert.doesNotMatch(heldLine,/<공통>|<유통>|<연결 확인>/);
  assert.match(heldLine,/-3,257원/);
  const incoming=quickHeldLine({...shared,kind:"purchase",gross:3260},"매입처","매입","정산 마감");
  assert.match(incoming,/3,260원/);
  assert.doesNotMatch(incoming,/-3,260원/);
  console.log("PASS held lines keep signed stored amounts, escaped identifiers and shared voucher positions");
  assert.deepEqual(stops.candidates,[0,4]);
  assert.deepEqual(stops.choices,[["보류 전체",[2,3,6]],["마감",[2,6]],["장부",[3]]]);
  assert.equal(stops.next("row2"),4);
  assert.equal(stops.next("row4"),0);
  assert.equal(stops.next("row5",stops.choices[0][1]),6);
  assert.equal(stops.next("row3",stops.choices[1][1]),6);
  assert.equal(stops.next("row6",stops.choices[1][1]),2);
  assert.equal(stops.next("absent",stops.choices[2][1]),3);
  assert.deepEqual(quickReviewStops([visible[2],visible[6]],holds).choices,[["마감",[0,1]]]);
  assert.equal(quickReviewStops([visible[2]],holds).next("row2"),undefined);
  assert.deepEqual(quickReviewStops([],holds).choices,[]);
  console.log("PASS quick review jumps follow visible draft order across held reasons without merging same-reference lines");
  const serialRows=visible.map(({status,entry},i)=>({status,entry:{...entry,serial:[9,3,5,6,2,7,4][i]}}));
  const bySerial=quickReviewStops(serialRows,holds);
  assert.equal(bySerial.nextSerial(),4);
  assert.equal(bySerial.nextSerial("row4"),0);
  assert.equal(bySerial.nextSerial("row0"),4);
  assert.equal(bySerial.nextSerial("row6"),0);
  assert.equal(bySerial.nextSerial("row1"),0);
  assert.equal(bySerial.nextSerial("removed"),4);
  assert.deepEqual(bySerial.candidates,[0,4]);
  assert.equal(bySerial.next("row1"),4);
  assert.deepEqual(bySerial.choices,stops.choices);
  assert.deepEqual(serialRows.map(({entry})=>entry.serial),[9,3,5,6,2,7,4]);
  for(const serial of [0,-1,3,2,NaN,1.5,"1",Number.MAX_SAFE_INTEGER+1,null]){
    const invalid=[{...serialRows[0],entry:{id:"row0",serial}},...serialRows.slice(1)];
    assert.equal(quickReviewStops(invalid,holds).nextSerial,null);
  }
  assert.equal(quickReviewStops([],holds).nextSerial,null);
  console.log("PASS F9 input order excludes held and posted rows while keeping display order and print totals");
  assert.equal(inspect(),"");
  for(const gross of [3257,0,null]){
    const entry={...credit,gross};
    const fresh={...db,parties:[party],finance:{...db.finance,entries:[entry],activity:[],closedPeriods:[]}};
    assert.match(quickDraftReviewError(db,fresh,entry),/합계/);
  }
  assert.match(inspect(credit,[{party:"p",side:"sale",start:"2026-12-30",end:"2026-12-31"}]),/마감/);
  assert.equal(inspect(credit,[{party:"p",side:"purchase",start:"2026-12-30",end:"2026-12-31"}]),"");
  assert.match(inspect(credit,null),/마감/);
  assert.match(inspect(credit,[],[{...party,trade_side:"purchase"}]),/거래처/);
  for(const change of [{state:"posted"},{state:"discarded"},{id:"s2"},{balju_line:"A-1"},{manual_stock_id:"w"},{author:8}])
    assert.ok(inspect({...credit,...change}));
  console.log("PASS quick draft review validates current author, exact row, party side, unlinked source and closing");
}
{
  const sale={id:"s",party_id:"p",party_code:"C",kind:"sale",trade_date:"2026-12-18",reference:"S",
    sku_id:"pan",quantity:10,price:2961,tax:2960,gross:32570,remaining:26056,state:"posted",
    balju_order:"S-101",balju_line:"A-1",reviewed_amount:32571};
  const prior={id:"r",party_id:"p",party_code:"C",state:"posted",trade_date:"2026-12-19",
    kind:"sale_return",sku_id:"pan",target_id:"s",quantity:2,price:2961,tax:592,gross:6514};
  const ret={...prior,id:"d",author:5,quick_entry:true,quick_editable:false,state:"draft",quantity:8,tax:2368,gross:26056};
  const receipt={...ret,kind:"receipt",book_id:"b",sku_id:null,quantity:1,price:26056,tax:0};
  const snapshot=(entries,extra={})=>({actor:5,permissions:["erp_finance_view","erp_finance_write"],
    parties:[{id:"p",code:"C",trade_side:"sale"}],asOf:"2026-12-20",
    finance:{books:[{id:"b",name:"금고",opening_date:"2026-01-01",balance:0}],
      products:[{id:"pan",code:"P",name:"팬",unit:"개"}],plans:[],closedPeriods:[],entries,
      activity:entries.filter(e=>e.state==="posted").flatMap(e=>[
        {id:e.id,factor:1},...e.reversal_id?[{id:e.id,factor:-1}]:[]]),...extra}});
  const check=(draft=ret,entries=[sale,prior,draft],before=entries)=>
    quickDraftReviewError(snapshot(before),snapshot(entries),draft);
  assert.equal(check(),"");
  assert.equal(check(receipt),"");
  assert.match(check(receipt,[sale,prior,{...receipt,book:"다른 금고"}]),/장부|초안/);
  for(const change of [{balju_line:"A-2"},{reviewed_amount:32570},{remaining:0},{party_code:"X"},
                       {reversal_id:"cancel",reversed_on:"2026-12-20"}])
    assert.ok(check(ret,[{...sale,...change},prior,ret],[sale,prior,ret]));
  for(const change of [{target_id:"other"},{receipt_group:"group"},{movement_id:"move"},{bank_ref:"auto"},
                       {author:6},{gross:26055},{return_mode:"refund"}])assert.ok(check({...ret,...change}));
  const rows=[sale,prior,ret];
  for(const change of [{plans:[{entry_id:"s",amount:10,planned_on:"2026-12-20",revision:1}]},
      {closedPeriods:[{party:"p",side:"sale",start:"2026-12-19",end:"2026-12-19"}]}])
    assert.ok(quickDraftReviewError(snapshot(rows),snapshot(rows,change),ret));
  const preflight=(draft,source=sale,extra={})=>quickReviewHolds([{entry:draft,status:"draft"}],
    snapshot([source,prior,draft],extra)).get(draft.id);
  const closed={closedPeriods:[{party:"p",side:"sale",start:ret.trade_date,end:ret.trade_date}]};
  assert.equal(preflight(ret),undefined);
  assert.equal(preflight(receipt,sale,closed),undefined);
  for(const linked of [ret,receipt]){
    const wrong={...linked,target:"OTHER"};
    assert.match(preflight(wrong),/원전표/);
    assert.match(check(wrong),/원전표/);
  }
  for(const draft of [receipt,ret]){
    const inconsistent={...sale,reviewed_amount:32564};
    assert.match(preflight(draft,inconsistent),/검토액/);
    assert.match(check(draft,[inconsistent,prior,draft]),/원전표/);
  }
  const canceledPay={...receipt,id:"c",state:"posted",reversal_id:"void",reversed_on:"2026-12-20"};
  for(const row of [receipt,ret]){
    const held=quickReviewHolds([{entry:row,status:"draft"}],snapshot([sale,prior,canceledPay,row]));
    assert.match(held.get(row.id),/미결.*0원/);
  }
  assert.match(preflight(ret,sale,closed),/매출 정산 마감/);
  for(const change of [{reversal_id:"v"},{party_id:"another"},{sku_id:"other"},{state:"draft"},{price:1}])
    assert.match(preflight(ret,{...sale,...change}),/원전표/);
  console.log("PASS quick review keeps posted order sources eligible for linked returns and separately checks settlement books");
  const waiting={...receipt,id:"w",price:1000,gross:1000};
  const partial={...receipt,price:25056,gross:25056};
  assert.equal(check(partial,[sale,prior,waiting,partial]),"");
  assert.match(check(receipt,[sale,prior,waiting,receipt]),/미결/);
  assert.match(check({...ret,quantity:9,gross:29017,credit_amount:2961,return_mode:"refund"}),/수량/);
  assert.match(check({...ret,tax:2367,gross:26055}),/세액/);
  const paid={...receipt,id:"paid",state:"posted"};
  const refund={...ret,credit_amount:26056,return_mode:"refund"};
  assert.equal(check(refund,[{...sale,remaining:0},prior,paid,refund]),"");
  const voided={...prior,id:"void",reversal_id:"v",reversed_on:"2026-12-20",credit_amount:6514,return_mode:"carry"};
  assert.match(check(ret,[sale,prior,voided,ret]),/수량/);
  const later={...ret,trade_date:"2026-12-20"};
  assert.equal(check(later,[sale,prior,voided,later]),"");
  console.log("PASS quick linked draft review checks order identity, pending payments, closing and dated return limits");
  const inspect=(entry,entries=[sale,prior,entry],extra={})=>quickItemBreakdown(entry,snapshot(entries,extra).finance);
  const linked=inspect(ret);
  const noted={...sale,slip_note:"공통",item_note:"별도",item_memos:["","<상차>","","",""]};
  const sibling={...noted,id:"s2",balju_line:"A-2",item_memos:["다른행","","","",""]};
  for(const draft of [ret,receipt]){
    const view=(patch={},entries=[sibling,noted])=>{
      const selected={...draft,balju_line:"A-1",item_note:"새전표",...patch};
      return inspect(selected,[...entries,prior,selected]);
    };
    const detail=view();
    assert.match(detail,/data-original-notes data-internal-note[\s\S]*공통[\s\S]*별도[\s\S]*품목 메모 2.*&lt;상차&gt;/);
    assert.doesNotMatch(detail,/다른행|새전표|<상차>|<input|<textarea|<select/);
    for(const change of [{target_id:"s2"},{party_id:"other"},{balju_line:"A-2"},{sku_id:"other"}])
      assert.doesNotMatch(view(change),/data-original-notes|상차|다른행/);
    for(const rows of [[noted,noted],[sibling],[{...noted,state:"draft"}],[sale]])
      assert.doesNotMatch(view({},rows),/data-original-notes|상차|다른행/);
  }
  console.log("PASS quick payment and return detail reads only the validated target line's internal notes");
  for(const text of ["S-101","A-1","-26,056원","32,571원","품목별 10원 반올림","-1원","가능 0개","초안 배정"])
    assert.ok(linked.includes(text),text);
  assert.match(linked,/잔여 수량 8개 → 0개 · 잔여 세액 2,368원 → 0원/);
  const part={...ret,quantity:3,tax:888,gross:9771};
  const other={...ret,id:"o",author:7,quantity:2,tax:592,gross:6514,quick_entry:false};
  const excluded={...other,id:"x",state:"discarded"};
  const sameDay={...voided,reversed_on:voided.trade_date};
  const combined=[sale,prior,part,other,sameDay,excluded,waiting];
  const split=inspect(part,combined);
  assert.match(split,/다른 초안 2개 · 선택 초안 3개/);
  assert.match(split,/잔여 수량 6개 → 3개 · 잔여 세액 1,776원 → 888원/);
  const held=(draft,all)=>quickReviewHolds([{entry:draft,status:"draft"}],snapshot(all)).get(draft.id);
  assert.equal(held(part,combined),undefined);
  assert.match(held(part,[sale,prior,part,{...other,quantity:"2"}]),/수량/);
  assert.match(held(part,[sale,prior,part,{...sameDay,reversed_on:"2026-12-18"}]),/취소일/);
  assert.equal(check(part,combined),"");
  assert.match(held(ret,[sale,prior,ret,other]),/수량/);
  assert.match(held(ret,[sale,prior,ret,voided]),/수량/);
  assert.equal(held(later,[sale,prior,later,voided]),undefined);
  const timeline=[prior,voided,other,{...prior,target_id:"another"},sameDay];
  assert.match(returnPostingIssue(sale,timeline,ret),/한도 6/);
  assert.equal(returnPostingIssue(sale,timeline,later),"");
  assert.equal(returnPostingIssue(sale,timeline,{...ret,quantity:6,tax:1776}),"");
  for(const tax of [1775,1777])
    assert.match(returnPostingIssue(sale,timeline,{...ret,quantity:6,tax}),/세액/);
  assert.match(preflight({...ret,tax:2367,gross:26055}),/세액/);
  for(const bad of [other,{...other,party_id:"wrong"},{...other,id:prior.id},{...other,reversed_on:ret.trade_date}]){
    const entries=[sale,prior,ret,bad];
    assert.ok(held(ret,entries));
    assert.doesNotMatch(inspect(ret,entries),/잔여 수량|가능 0개/);
  }
  assert.doesNotMatch(inspect(receipt),/선택 초안 반영 전후/);
  console.log("PASS quick return review separates the selected draft from other reservations and checks historical limits");
  assert.match(inspect(receipt),/수금액.*26,056원/s);
  assert.match(inspect(refund,[{...sale,remaining:0},prior,paid,refund]),/환불 대상.*26,056원/s);
  const invalid=[{...sale,reviewed_amount:1234},prior,ret];
  assert.match(inspect(ret,invalid),/검토액 확인 필요/);
  assert.ok(check(ret,invalid));
  assert.doesNotMatch(inspect(receipt),/data-quick-voucher/);
  for(const change of [{party_id:"other"},{sku_id:"bad"},{target_id:"bad"},{price:2960},{balju_line:"other"},
                       {gross:26055},{kind:"purchase_return"}])assert.match(inspect({...ret,...change}),/다시 조회/);
  assert.match(inspect(ret,[sale,sale,prior,ret]),/다시 조회/);
  assert.match(inspect(ret,undefined,{products:[]}),/다시 조회/);
  assert.match(inspect(ret,[{...sale,remaining:null},prior,ret]),/원장 확인 필요/);
  assert.match(inspect(ret,[{...sale,remaining:25000},prior,ret]),/원장 확인 필요/);
  const reversed={...prior,reversal_id:"v",reversed_on:"2026-12-20"};
  const canceled=inspect(reversed,[{...sale,remaining:32570},reversed]);
  assert.match(canceled,/취소 · 원래 금액/);
  assert.match(canceled,/<dt>취소일<\/dt><dd>2026-12-20<\/dd>/);
  const sourceVoid={...sale,reversal_id:"vs",reversed_on:"2026-12-21"};
  const both=inspect(reversed,[sourceVoid,reversed]);
  assert.match(both,/취소일.*2026-12-20.*원전표.*취소일.*2026-12-21/s);
  assert.match(inspect(reversed,[{...sale,reversed_on:"2026-12-21"},reversed]),/다시 조회/);
  console.log("PASS quick history separates reversal dates for returns and their original trades");
  assert.doesNotMatch(canceled,/가능 8/);
  console.log("PASS quick item drilldown distinguishes return, settlement, reviewed amount, canceled row and exact order line");
}
{
  const head={kind:"sale",trade_date:"2026-12-12",state:"draft",id:"a",party_id:"p",party:"<본사>",author:5,
    quick_entry:true,manual_group:"a",voucher_ref:"V",voucher_count:2,voucher_line:1,sku_id:"x",quantity:1,
    price:2961,tax:299,gross:3260,memo:"<i>팬</i>"};
  const line={...head,id:"b",sku_id:"y",voucher_line:2,quantity:2,price:2993,tax:604,gross:6590};
  const products=[{id:"x",code:"X",name:"팬",unit:"개"},{id:"y",code:"Y",name:"뚜껑",unit:"개"}];
  const inspect=(entries=[line,head],catalog=products)=>quickItemBreakdown(head,{products:catalog,entries,books:[]});
  const html=inspect();
  assert.ok(html.includes("전표 전체 · 2행"));
  for(const text of ["8,947원","903원","9,850원","&lt;본사&gt;","&lt;i&gt;팬&lt;/i&gt;"])assert.ok(html.includes(text));
  assert.match(html,/aria-current="true"><span>X · 팬.*aria-current="false"><span>Y · 뚜껑/s);
  for(const change of [{voucher_line:1},{manual_group:"other"},{party_id:"q"},{voucher_count:3},
      {author:6},{state:"posted"},{gross:6589},{quick_entry:false},{voucher_ref:"other"},{sku_id:"missing"}])
    assert.match(inspect([head,{...line,...change}]),/다시 조회/);
  assert.match(inspect([head]),/다시 조회/);
  assert.match(inspect(undefined,[...products,products[1]]),/다시 조회/);
  const single={...head,voucher_ref:null,voucher_line:null,voucher_count:null};
  assert.doesNotMatch(quickItemBreakdown(single,{products,entries:[single,line],books:[]}),/전표 전체|9,850원|뚜껑/);
  console.log("PASS quick item detail totals only complete single vouchers after per-line tax adjustment");
  const jump=(rows,entries=[head,line])=>quickItemBreakdown(head,{products,entries,books:[]},
    new Map(rows.map((r,i)=>[r,i])));
  assert.doesNotMatch(html,/data-voucher-item/);
  const other={...line,id:"outside",manual_group:"outside"};
  const choices=jump([line,other,head],[head,other,line]);
  assert.match(choices,/data-voucher-item="2" disabled[^>]*>.*X · 팬.*data-voucher-item="0"[^>]*>.*Y · 뚜껑/s);
  assert.doesNotMatch(choices,/data-voucher-item="1"/);
  const figures=markup=>[...markup.matchAll(/<span data-voucher-amounts>([\s\S]*?)<\/span>\s*<\/button>/g)]
    .map(([,cells])=>cells.replace(/<[^>]+>|\s/g,""));
  assert.deepEqual(figures(choices),["공급가액2,961원세액299원합계3,260원","공급가액5,986원세액604원합계6,590원"]);
  const historical={...line,manual_stock_id:"wh",tax:0,gross:5986};
  const original=jump([head,historical],[historical,head]);
  assert.equal(figures(original)[1],"공급가액5,986원세액0원합계5,986원");
  assert.match(original,/세액<\/small><span data-amount="zero">0원/);
  for(const link of [{balju_line:"A-1"},{balju_order:"S-101"},{movement_id:"m"},{booking_batch:"b"},
    {bank_ref:"x"},{cost_type:"freight"},{target_id:"sale"},{book_id:"cash"},{quick_entry:"true"}]){
    const mixed={...line,...link};
    assert.match(jump([head,mixed],[head,mixed]),/다시 조회/);
  }
  console.log("PASS quick voucher rows compare stored supply, tax and total without repricing or mixing linked entries");
  for(const rows of [[head],[head,other],[head,{...line}]])
    assert.doesNotMatch(jump(rows),/data-voucher-item/);
  const same={...line,sku_id:head.sku_id};
  assert.match(jump([same,head],[head,same]),/data-voucher-item="1" disabled.*X · 팬.*data-voucher-item="0".*X · 팬/s);
  for(const change of [{voucher_line:1},{manual_group:"other"},{state:"posted"},{voucher_ref:"wrong"},
      {quick_entry:false},{gross:6591},{author:7},{party_id:"other"},{id:"a"}]){
    const broken={...line,...change};
    assert.doesNotMatch(jump([head,broken],[head,broken]),/data-voucher-item/);
  }
  console.log("PASS quick voucher selection is scoped to verified report lines, even with repeated SKUs or reordered results");
  const quoted={...single,private_basis:"basis-1",private_alias:"전용 <별칭>",private_revision:1};
  const savedAlias=change=>{
    const r={...quoted,...change};
    return quickItemBreakdown(r,{entries:[r],products,books:[],privateItems:[{alias:"현재 별칭"}]});
  };
  assert.match(savedAlias({}),/적용 별칭.*전용 &lt;별칭&gt; · 1차/);
  assert.doesNotMatch(savedAlias({}),/현재 별칭|<별칭>/);
  for(const missing of [{private_basis:null},{private_alias:null},{private_revision:null},{private_revision:0},
      {balju_order:"S-101"},{balju_line:"A-1"},{balju_link:"A"},{movement_id:"M"}])
    assert.doesNotMatch(savedAlias(missing),/적용 별칭|전용 &lt;별칭&gt;|현재 별칭/);
  console.log("PASS quick detail shows only the saved manual alias revision, never a current or external match");
}
{
  const product={id:"sku",code:"PAN",unit:"개"};
  const stock={id:"w",code:"PAN",warehouse:"본창고"};
  const context={permissions:["erp_finance_view","erp_view"],stock:[stock],componentRecipes:{}};
  const row={kind:"sale",state:"draft",quantity:2,sku_id:"sku",manual_stock_id:"w"};
  const inspect=(change={},overrides={})=>quickHistoryStock({...context,...overrides})?.({...row,...change},product);
  assert.equal(inspect({},{permissions:["erp_finance_view"]}),undefined);
  const parent={...row,id:"original",manual_stock_id:null,balju_line:"A-1",balju_order:"S-101"};
  const returned={...row,kind:"sale_return",target_id:parent.id};
  assert.match(quickHistoryStock(context)(returned,product,parent),/확인 필요/);
  assert.match(quickHistoryStock(context)({...returned,manual_stock_id:null},product,parent),/연동 재고는 물류에서 확인/);
  assert.match(quickHistoryStock(context)({...returned,manual_stock_id:null,movement_id:"m"},product,parent),/물류 연동/);
  assert.match(quickHistoryStock(context)({...returned,manual_stock_id:null},product,{...parent,movement_id:"m"}),/확인 필요/);
  assert.match(inspect(),/본창고.*출고 예정 2개.*재고 미반영/);
  assert.match(inspect({kind:"purchase"}),/입고 예정 2개/);
  assert.match(inspect({manual_stock_id:null}),/장부만/);
  assert.match(inspect({manual_stock_id:null,movement_id:"m"}),/물류 연동/);
  assert.match(inspect({manual_stock_id:null,balju_order:"S-101",balju_line:"A-1"}),/발주모아/);
  assert.match(inspect({state:"posted",decision_id:"a",kind:"sale_return"}),/입고 확정 2개.*검수 대기/);
  assert.match(inspect({state:"posted",decision_id:"a",kind:"purchase_return"}),/출고 확정 2개/);
  assert.match(inspect({state:"posted",decision_id:"a",reversal_id:"r"}),/출고 취소/);
  for(const options of [{stock:[]},{stock:[stock,stock]},{stock:[{...stock,code:"LID"}]},
      {componentRecipes:{w:{parts:[{}]}}},{componentRecipes:null}]){
    assert.match(inspect({},options),/확인 필요/);
    assert.doesNotMatch(inspect({},options),/본창고|출고 예정/);
  }
  for(const change of [{balju_order:"S-101"},{balju_link:"x"},{movement_id:"m"},
      {state:"posted"},{sku_id:"other"},{reversal_id:"r"}])
    assert.match(inspect(change),/확인 필요/);
  console.log("PASS quick item warehouse labels respect permission, stock identity, direction, links and reversals");
}
{
  const row={kind:"purchase",state:"draft",id:"r",party_id:"p",party_code:"P1",author:5,quick_entry:true,sku_id:"x",
    price:2993,quantity:2,tax:604,gross:6590,private_basis:"q1",private_alias:"구형",private_revision:1};
  const quote={id:"q2",party_id:"p",side:"purchase",sku_id:"x",alias:"신형",revision:2,quantity:8,price:7711,active:true,suspended:false};
  const party={id:"p",trade_side:"purchase",code:"P1"},product={id:"x",code:"LID",unit:"개"};
  const compare=(changes={},items=[quote],finance={},report={})=>{
    const r={...row,...changes};
    return quickPrivateReview(r,{actor:5,parties:[party],finance:{privateItems:items,privateBooks:[],
      entries:[r],products:[product],...finance},...report});
  };
  const info=compare();
  assert.equal(info.change.label,"인상");
  assert.equal(info.delta,9436n);
  assert.equal(compare({state:"posted"},[{...quote,price:1910}]).delta,-2166n);
  assert.equal(compare({},[{...quote,price:2993}]).change.label,"동결");
  assert.equal(compare({},[{...quote,revision:1,id:"q1",quantity:2,price:2993,alias:"구형"}]).unchanged,true);
  for(const changes of [{private_basis:null},{balju_order:"B"},{balju_line:"L"},{movement_id:"m"},{balju_link:"x"},
      {kind:"purchase_return"},{kind:"payment"},{reversal_id:"c"},{quick_entry:false},{author:9}])
    assert.equal(compare(changes),null);
  for(const changes of [{party_id:"q"},{side:"sale"},{sku_id:"z"},{quantity:0},{price:0},{revision:1},
      {id:"q1"},{suspended:true},{active:false},{price:1.2},{quantity:100000000}]){
    const invalid=compare({},[{...quote,...changes}]);
    assert.ok(invalid.issue);
    assert.equal(invalid.quote,undefined);
  }
  for(const invalid of [compare({},[quote,quote]),compare({},[quote,{...quote,id:"q3"}]),
      compare({},[quote,{...quote,party_id:"q"}]),compare({},[quote],{products:[product,product]}),
      compare({},[quote],{privateBooks:[{party_id:"p",side:"purchase",enabled:false}]}),
      compare({},[quote],{privateBooks:null}),compare({party_code:"P2"}),compare({private_revision:3}),
      compare({},[quote],{privateBooks:[{party_id:"p",side:"purchase",enabled:null}]}),
      compare({},[quote,{...quote,party_id:"other",id:"q1"}]),compare({},[quote,null]),
      compare({},[quote],{},{parties:[{...party,trade_side:"sale"}]})])
    assert.ok(invalid.issue&&!invalid.quote);
  console.log("PASS quick private comparison preserves original quantity and rejects cross-book or ambiguous terms");
}
{
  const db={actor:5,permissions:["erp_finance_view","erp_finance_write"],finance:{}};
  const source={template:"T",kind:"sale",name:"판매",body:"출고 완료",retired:false};
  const check=(rows,actor=5)=>revisionDescriptionError(db,async()=>({...db,actor,finance:{slipDescriptions:rows}}),source);
  assert.equal(await check([{...source,keywords:"신규"}]),"");
  for(const change of [{kind:"purchase"},{retired:true},{template:"U"},{body:"대기"},{name:"변경"}])
    assert.match(await check([{...source,...change}]),/다시 선택/);
  for(const rows of [[],[source,source]])assert.match(await check(rows),/다시 선택/);
  assert.match(await check([source],6),/권한/);
  assert.match(await check(null),/다시 시도/);
  const retry=entries=>revisionDescriptionError(db,async()=>({...db,finance:{entries,slipDescriptions:[]}}),source,"ab-cd");
  const saved={author:5,id:"abcd",quick_entry:true};
  assert.equal(await retry([saved]),"");
  for(const rows of [[],[{...saved,id:"other"}],[{...saved,author:2}],[{...saved,quick_entry:false}]])
    assert.match(await retry(rows),/다시 선택/);
  console.log("PASS quick revision checks the selected memo identity and content independently of its search keywords");
  const ordinary={...saved,quick_entry:false};
  const copied=entries=>revisionDescriptionError(db,async()=>({...db,finance:{entries,slipDescriptions:[]}}),source,"ab-cd",false);
  assert.equal(await copied([ordinary]),"");
  for(const rows of [[],[saved],[ordinary,ordinary],[{...ordinary,author:7}],[{...ordinary,id:"other"}]])
    assert.match(await copied(rows),/다시 선택/);
  assert.match(await retry([saved,saved]),/다시 선택/);
  console.log("PASS copied memo retries require one matching saved draft from the same author and entry path");
}
{
  const row={id:"first",author:3,quick_editable:true,quick_entry:true,state:"draft",kind:"purchase",
    sku_id:"pan",party_id:"P1",quantity:1,price:2961,tax:299,memo:"기존",trade_date:"2026-12-29",
    reference:"AP-1",no_proof:false,proof_basis:false,slip_note:"메모",payment_plan:{book:"B",method:"cash"}};
  const values={qty:"2",price:"2993",tax:"599",memo:" 수정 "};
  const change=(entry=row,edits=values)=>quickRevisionData(entry,edits,3,"new");
  assert.equal(change({...row,copy_origin_id:"source"}).data.favoriteOrigin,"source");
  console.log("PASS quick revisions retain the saved favorite source");
  const onlyDay=(day,original="2024-02-23",today="2026-12-29")=>
    quickRevisionData({...row,trade_date:original},{day,qty:"1",price:"2961",tax:"299",memo:"기존"},3,"new",false,today);
  assert.equal(quickRevisionField(row,3,"날짜"),"day");
  assert.equal(onlyDay("23").unchanged,true);
  assert.equal(onlyDay("02").data.date,"2024-02-02");
  assert.equal(onlyDay("2").data.date,"2024-02-02");
  const leap=onlyDay("29");
  assert.equal(leap.data.previousQuickDate,"2024-02-23");
  assert.equal(leap.data.date,"2024-02-29");
  assert.equal(leap.gross,3260);
  for(const day of ["00","0","30","31","01-01","20240212","", "-2","3.5"," 2","2 "])
    assert.equal(onlyDay(day).field,"day");
  assert.equal(onlyDay("29","2025-02-23").field,"day");
  assert.equal(onlyDay("30","2026-12-23").field,"day");
  assert.equal(onlyDay("1","1900-01-02").field,"day");
  const book={id:"B",name:"현금",opening_date:"2024-02-10"};
  assert.equal(quickRevisionPayment({...row,trade_date:"2024-02-23"},[book],onlyDay("9")).field,"day");
  console.log("PASS quick draft day changes stay in the original month and respect opening and future limits");
  const {data,gross,supply,adjusted}=change();
  assert.deepEqual([gross,supply,adjusted],[6590,5986,604]);
  assert.deepEqual(data,{op:"draft",actor:3,request:"new",quickEntry:true,replacesQuick:"first",kind:"purchase",
    sku:"pan",party:"P1",reference:"AP-1",date:"2026-12-29",qty:2,price:2993,tax:599,memo:"수정",
    noProof:false,proofBasis:false,slipNote:"메모",paymentPlan:row.payment_plan});
  assert.match(change(row,{qty:"1",price:"2961",tax:"296",memo:"기존"}).error,/변경한/);
  const same=change(row,{qty:"1",price:"2,961",tax:"296",memo:"기존"});
  assert.ok(same.unchanged&&!same.data);
  assert.deepEqual(same.rounding,{before:3257,gross:3260,tax:299,delta:3});
  const grouped=change(row,{...values,price:"12,345",tax:"1,234"});
  assert.deepEqual(grouped,change(row,{...values,price:"12345",tax:"1234"}));
  assert.deepEqual([grouped.data.price,grouped.data.tax,grouped.adjusted,grouped.gross],[12345,1234,1230,25920]);
  assert.equal(grouped.rounding.delta,-4);
  for(const field of ["price","tax"]){
    for(const raw of ["","1,2","1,,200","1,000.0","12,345,678,901,234","1234567890123","-100","+100","1e3","2,993원"]){
      const check=change(row,{...values,[field]:raw});
      assert.ok(check.error&&!check.data);
      assert.equal(check.field,field);
    }
  }
  assert.equal(change(row,{...values,qty:"123456789"}).field,"qty");
  console.log("PASS quick revisions validate grouped won and preview the actual adjustment before saving");
  assert.match(change(row,{...values,tax:"0",price:"101"}).error,/음수/);
  assert.match(quickRevisionData(row,values,3,"new",true).error,/면세/);
  for(const kind of ["purchase","sale"]){
    const exempt=(price,tax="0",prior=0)=>quickRevisionData({...row,kind,tax:prior},{...values,price,tax},3,"new",true);
    assert.equal(exempt("3257").field,"price");
    assert.equal(exempt("3257").data,undefined);
    assert.equal(exempt("3250","299",299).field,"tax");
    const adjusted=exempt("3250","0",299);
    assert.equal(adjusted.gross,6500);
    assert.equal(adjusted.data.tax,0);
    assert.equal(exempt("3255").gross,6510);
  }
  console.log("PASS exempt quick revisions keep zero tax and route non-ten-won supplies to the price field");
  for(const kind of ["purchase","sale"]){
    const trade={...row,kind};
    assert.equal(quickRevisionField(trade,3),"qty");
    assert.equal(quickRevisionField(trade,3,"적요"),"memo");
    assert.equal(quickRevisionField(trade,3,"금액"),"price");
    assert.equal(quickRevisionField(trade,3,"세액"),"tax");
    assert.equal(quickRevisionField(trade,3,"합계"),"qty");
    assert.equal(quickRevisionField({...trade,quantity:2},3,"금액"),"qty");
  }
  for(const invalid of [{quick_editable:false},{author:1},{quick_entry:false},{state:"posted"},{sku_id:null},
                         {kind:"purchase_return"},{kind:"receipt"},{balju_order:"B"},{balju_link:"L"},{balju_line:"A-1"},
                         {booking_batch:"BB"},{movement_id:"M"},{private_basis:"P"},{manual_group:"G"},
                         {receipt_group:"R"},{settlement_group:"S"},{credit_source_id:"C"},{reversal_id:"R"},{cost_type:"freight"},
                         {manual_stock_id:"S"},{due_plan:{}},{target_id:"T"},{bank_ref:"ABC"}]){
    assert.equal(quickRevisionField({...row,...invalid},3,"적요"),"");
    assert.ok(change({...row,...invalid}).error);
  }
  const expense={id:"cash",author:3,quick_editable:true,quick_entry:true,state:"draft",kind:"expense",
    quantity:1,book_id:"safe",price:500,tax:0,memo:"택시비",trade_date:"2026-12-29",reference:"E-1"};
  const cash=change(expense);
  console.log("PASS quick draft editor maps clicked columns and rejects linked or non-editable rows");
  for(const kind of ["income","expense"]){
    assert.equal(quickRevisionField({...expense,kind},3,"적요"),"memo");
    assert.equal(quickRevisionField({...expense,kind},3,"세액"),"price");
    const revise=price=>change({...expense,kind},{price,memo:"수정"});
    const result=revise("3,257");
    assert.equal(result.gross,3257);
    assert.equal(result.data.price,3257);
    assert.equal(result.rounding,null);
    assert.equal(revise("999,999,999,999").gross,999999999999);
    assert.match(revise("1,000,000,000,000").error,/금액/);
    assert.match(revise("3,25").error,/쉼표/);
  }
  console.log("PASS quick receipt and expense corrections preserve exact won without merchandise rounding");
  assert.equal(cash.gross,2993);
  assert.equal(cash.data.book,"safe");
  assert.equal("tax" in cash.data,false);
  assert.equal(row.tax,299);
  console.log("PASS quick draft corrections preserve source identity, reject links and preview adjusted product tax only");
}
{
  const today="2026-12-30";
  assert.deepEqual(quickHistoryMonth("2024-02-13",today),{from:"2024-02-01",to:"2024-02-29"});
  assert.deepEqual(quickHistoryMonth("2025-12-06",today),{from:"2025-12-01",to:"2025-12-31"});
  assert.deepEqual(quickHistoryMonth("2026-12-03",today),{from:"2026-12-01",to:today});
  for(const bad of ["",null,"2026-02-29","2026-12-31","2027-01-01"])
    assert.equal(quickHistoryMonth(bad,today),null);
  console.log("PASS quick history month uses its start date and stops at today");
}
{
  const today="2026-12-30",source="2026-12-12",target="2026-11-12";
  const row={id:"a",quick_entry:true,state:"draft",author:7,trade_date:today};
  const omitted=[{state:"posted"},{state:"discarded"},{author:8},{quick_entry:false},
    {reversal_id:"x"},{trade_date:"2026-11-30"},{trade_date:"2026-12-31"},{trade_date:"invalid"}]
    .map((change,i)=>({...row,id:String(i),...change}));
  const entries=[row,{...row,id:"b",trade_date:"2026-12-01"},...omitted];
  assert.deepEqual(quickMonthDrafts(entries,7,source,target,today),{from:"2026-12-01",to:today,count:2});
  assert.equal(quickMonthDrafts(omitted,7,source,target,today),null);
  for(const date of [source,today,"2026-11-31","2027-01-01"])
    assert.equal(quickMonthDrafts(entries,7,source,date,today),null);
  const leap=[{...row,trade_date:"2024-02-29"}];
  assert.deepEqual(quickMonthDrafts(leap,7,"2024-02-01","2025-02-01",today),
    {from:"2024-02-01",to:"2024-02-29",count:1});
  assert.equal(quickMonthDrafts(entries,0,source,target,today),null);
  console.log("PASS quick month changes review only my saved pending drafts in the month being left");
  assert.deepEqual(quickMonthDrafts(null,7,source,target,today),{from:"2026-12-01",to:today,count:null});
  assert.equal(quickMonthDrafts(null,7,source,today,today),null);
  assert.equal(quickMonthDrafts([],7,source,target,today),null);
  console.log("PASS an unverified month is never displayed as a known draft count");
}
{
  const periods=(day,prior)=>Object.fromEntries(quickHistoryPeriods(day,prior).map(({key,from,to})=>[key,[from,to]]));
  assert.deepEqual(periods("2026-02-29"),{});
  const jan=periods("2026-01-01");
  assert.deepEqual(jan.yesterday,["2025-12-31","2025-12-31"]);
  assert.deepEqual(jan.week,["2025-12-28","2026-01-01"]);
  assert.deepEqual(jan.lastWeek,["2025-12-21","2025-12-27"]);
  assert.deepEqual(jan.lastMonth,["2025-12-01","2025-12-31"]);
  assert.deepEqual(jan.lastYear,["2025-01-01","2025-12-31"]);
  assert.equal(jan.q2,undefined);
  assert.equal(jan.h2,undefined);
  const leap=periods("2024-03-03");
  assert.deepEqual(leap.lastWeek,["2024-02-25","2024-03-02"]);
  assert.deepEqual(leap.week,["2024-03-03","2024-03-03"]);
  assert.deepEqual(leap.lastMonth,["2024-02-01","2024-02-29"]);
  const prior={from:"2025-11-25",to:"2025-12-01"};
  const ranges=periods("2026-12-30",prior);
  assert.deepEqual(ranges.previous,[prior.from,prior.to]);
  assert.deepEqual(ranges.q3,["2026-07-01","2026-09-30"]);
  assert.deepEqual(ranges.q4,["2026-10-01","2026-12-30"]);
  assert.deepEqual(ranges.h1,["2026-01-01","2026-06-30"]);
  assert.deepEqual(ranges.h2,["2026-07-01","2026-12-30"]);
  assert.deepEqual(ranges.year,["2026-01-01","2026-12-30"]);
  for(const bad of [null,{from:"",to:""},{...prior,to:"2026-12-31"},{...prior,to:"2024-12-31"}])
    assert.equal(periods("2026-12-30",bad).previous,undefined);
  for(const day of ["2024-02-29","2026-01-01","2026-06-30","2026-07-01","2026-12-30"]){
    for(const [from,to] of Object.values(periods(day)))assert.ok(from<=to&&to<=day);
  }
  assert.deepEqual(ranges.p2,["2026-05-01","2026-08-31"]);
  console.log("PASS quick history periods honor Sunday weeks, year and leap boundaries, and explicit preview recall");
  const shift=(from,to,limit="2026-12-30")=>Object.fromEntries(quickHistoryShifts(from,to,limit).map(r=>[r.key,[r.from,r.to]]));
  const mar=shift("2024-03-31","2024-04-05");
  assert.deepEqual(mar.backDay,["2024-03-30","2024-04-04"]);
  assert.deepEqual(mar.forwardDay,["2024-04-01","2024-04-06"]);
  assert.deepEqual(mar.backWeek,["2024-03-24","2024-03-30"]);
  assert.deepEqual(mar.forwardWeek,["2024-04-07","2024-04-13"]);
  assert.deepEqual(mar.backMonth,["2024-02-01","2024-02-29"]);
  assert.deepEqual(mar.forwardYear,["2025-01-01","2025-12-31"]);
  const dec=shift("2026-12-26","2026-12-30");
  assert.deepEqual(dec.forwardWeek,["2026-12-27","2026-12-30"]);
  for(const k of ["forwardDay","forwardMonth","forwardYear"])assert.equal(dec[k],undefined);
  assert.deepEqual(shift("2026-11-30","2026-11-30").forwardMonth,["2026-12-01","2026-12-30"]);
  for(const invalid of ["","2024-02-30","2026-12-31"])assert.deepEqual(shift(invalid,"2026-12-30"),{});
  assert.deepEqual(shift("2026-06-21","2026-06-20"),{});
  console.log("PASS F9 day shifts preserve spans and calendar shifts use the start period without future entries");
}
{
  const permissions=["erp_finance_view","erp_finance_write"];
  const db={actor:1,permissions,asOf:"2026-12-30T08:52:11+09:00",finance:{entries:[],products:[],books:[]}};
  assert.equal(quickHistoryError(db,{...db}),"");
  const view={...db,permissions:permissions.slice(0,1)};
  assert.equal(quickHistoryError(view,view),"");
  for(const fresh of [null,view,{...db,actor:2},{...db,permissions:permissions.slice(1)},{...db,permissions:null}])
    assert.match(quickHistoryError(db,fresh),/권한/);
  for(const key of ["entries","products","books"])
    assert.match(quickHistoryError(db,{...db,finance:{...db.finance,[key]:null}}),/자료/);
  console.log("PASS quick history refresh requires matching user, finance access and report collections");
  const check=entries=>quickHistoryError(db,{...db,finance:{...db.finance,entries}});
  const pair=[{id:"a",reference:"S-101",sku_id:"p"},{id:"b",reference:"S-101",sku_id:"p"}];
  assert.equal(check(pair),"");
  for(const extra of [{},{id:""},{id:"b",reference:"other"},null])
    assert.match(check([...pair,extra]),/누락되거나 중복/);
  console.log("PASS quick history rejects missing or duplicate row identities before totals and focus restoration");
  for(const asOf of ["2026-12-30","2026-12-30T08:00:00","2026-02-29T08:00:00Z","2026-12-30T24:00:00Z","not-a-date"])
    assert.match(quickHistoryError(db,{...db,asOf}),/조회 시각/);
  assert.equal(quickHistoryError(db,{...db,asOf:"2026-12-29T23:52:11Z"}),"");
  const row={id:"quick",kind:"sale",author:1,quick_entry:true,state:"posted",trade_date:"2026-12-30",
    quantity:1,price:2961,tax:299,gross:3260};
  assert.equal(check([row]),"");
  assert.equal(check([{...row,kind:"sale_return",reversal_id:"C"}]),"");
  const voided={...row,reversal_id:"C",reversed_on:"2027-01-02"};
  assert.equal(quickReversalDate(voided),"2027-01-02");
  assert.equal(quickReversalDate({...voided,reversed_on:row.trade_date}),row.trade_date);
  for(const reversed_on of [null,undefined,"2026-12-29","2027-02-29",["2027-01-02"]]){
    const legacy={...voided,reversed_on};
    assert.equal(check([legacy]),"");
    assert.equal(quickReversalDate(legacy),"");
    assert.equal(quickHistoryRows([legacy],1,row.trade_date,row.trade_date,"reversed").length,1);
  }
  for(const reversal_id of [undefined,null,"","  ",false,1,{}]){
    const broken={...voided,reversal_id};
    assert.match(check([broken]),/빠른전표/);
    assert.equal(quickReversalDate(broken),"");
    assert.deepEqual(quickHistoryRows([broken],1,row.trade_date,row.trade_date,""),[]);
  }
  assert.equal(check([{...row,kind:"income",price:3257,tax:0,gross:3257}]),"");
  for(const change of [{tax:null},{gross:3257},{price:0},{quantity:2},{gross:"3260"},{kind:"income"},
      {state:"unknown"},{kind:"unknown"},{trade_date:"2026-02-30"},{state:"draft",reversal_id:"C"}])
    assert.match(check([{...row,...change}]),/빠른전표/);
  for(const change of [{author:2},{state:"discarded"},{quick_entry:false}])
    assert.equal(check([{...row,...change,gross:null}]),"");
  console.log("PASS quick history validates dated totals in the active author scope before printing");
}
{
  const book={id:"cash",name:"매장금고",opening_date:"2026-12-23",balance:54321};
  const row={id:"t",party_id:"p",sku_id:"sku",kind:"sale",quantity:1,price:2961,tax:299,gross:3260,
    trade_date:"2026-12-23",payment_plan:{book:"cash",method:"cash"}};
  const label=(entry,b)=>quickHistoryPayment(entry,new Map([["cash",b]]));
  const detail=books=>quickItemBreakdown(row,{books,entries:[row],products:[{id:"sku",code:"SKU",name:"팬"}]});
  assert.equal(label(row,book),"입력 시 예정 · 현금 · 매장금고");
  assert.match(detail([book]),/현금 · 매장금고/);
  assert.match(detail([book,{...book,name:"다른 장부"}]),/장부 재확인/);
  assert.doesNotMatch(detail([book,book]),/매장금고|54,321/);
  for(const bad of [null,{...book,opening_date:"2026-12-24"},{...book,opening_date:"미확인"},
                    {...book,name:" "},{...book,feed:{bank:"테스트"}}]){
    assert.equal(label(row,bad),"입력 시 예정 · 현금 · 장부 재확인");
    assert.ok(quickRevisionPayment(row,[bad],{}).error);
    assert.match(detail([bad]),/장부 재확인/);
    assert.doesNotMatch(detail([bad]),/매장금고|54,321/);
  }
  assert.match(label({...row,payment_plan:{book:"cash",method:"bank"}},{...book,feed:{}}),/은행 · 매장금고/);
  assert.equal(label({...row,payment_plan:{book:"cash",method:"other"}},book),"입력 시 예정 · 방법 재확인 · 장부 재확인");
  for(const kind of ["receipt","payment"]){
    const entry={kind,party_id:"p",trade_date:row.trade_date,book_id:book.id,book:book.name};
    assert.equal(label(entry,book),book.name);
    assert.equal(label(entry,null),"장부 재확인");
    assert.equal(label(entry,{...book,name:"두번째장부"}),"장부 재확인");
    assert.equal(label(entry,{...book,opening_date:"2026-12-24"}),"장부 재확인");
  }
  console.log("PASS quick history and detail verify the same unique book, transaction day and settlement method");
}
{
  const books=new Map([["b1",{id:"b1",name:"본점",opening_date:"2026-01-01",profile:{book_no:"102"},balance:987654}],
    ["b2",{id:"b2",name:"금고",opening_date:"2026-01-01"}]]);
  const trade={kind:"sale",party_id:"a",trade_date:"2026-12-23",payment_plan:{method:"bank",book:"b1"}};
  for(const kind of ["sale","purchase"]){
    for(const state of ["posted","draft"])
      assert.equal(quickHistoryPayment({...trade,kind,state},books),"입력 시 예정 · 은행 · 본점 · 102");
    assert.equal(quickHistoryPayment({kind},books),"");
    assert.equal(manualPreviewPayment(kind,true,"bank",null,books.get("b1")),"결제 예정 · 은행 · 본점 · 102 · 장부 미반영");
  }
  assert.equal(quickHistoryPayment(trade,new Map()),"입력 시 예정 · 은행 · 장부 재확인");
  assert.equal(quickHistoryPayment({...trade,kind:"receipt",book_id:"b2",book:"금고"},books),"금고");
  assert.equal(quickHistoryPayment({...trade,kind:"sale_return"},books),"");
  assert.equal(quickHistoryPayment({kind:"income",book_id:"b2",book:"금고"},books),"");
  console.log("PASS quick history labels planned books separately from actual settlement entries");
}
{
  const entry={id:"id",state:"posted",price:2200,sku_id:"sku",party_code:"S1",party_id:"S",kind:"sale",trade_date:"2026-12-23",reference:"ROW-02",voucher_ref:"A",
    voucher_line:2,voucher_count:3,balju_order:"SO-01",balju_line:"L-2"};
  const entries=new Map([["id",entry]]);
  for(const kind of ["sale_return","receipt"]){
    const row={kind,target_id:"id",party_id:"S",target:"ROW-02",party_code:"S1",trade_date:"2026-12-24",
      ...kind==="receipt"?{price:777,sku_id:null}:{price:2200,sku_id:"sku"}};
    assert.equal(quickHistoryOrigin(row,entries),"원전표 · 2026-12-23 · A · 2/3 (ROW-02) · 발주모아 SO-01 · 주문행 L-2");
    assert.equal(quickHistoryOrigin(row,new Map()),"원전표 ROW-02");
    assert.equal(quickHistoryOrigin({...row,party_id:"P"},entries),"원전표 연결 확인 필요");
    assert.equal(quickHistoryOrigin({...row,kind:"payment"},entries),"원전표 연결 확인 필요");
    assert.equal(quickHistoryOrigin({...row,kind:"income"},entries),"");
    const warn="원전표 연결 확인 필요";
    for(const patch of [{party_code:"OTHER"},{target:"ROW-01"},{balju_order:"OTHER"},{balju_line:"L-1"},
        {trade_date:"2026-12-22"},{sku_id:"other"},...kind==="sale_return"?[{price:2201}]:[]])
      assert.equal(quickHistoryOrigin({...row,...patch},entries),warn);
    for(const change of [{id:"other"},{state:"draft"},{reversed_on:"2026-12-23"}])
      assert.equal(quickHistoryOrigin(row,new Map([["id",{...entry,...change}]])),warn);
    assert.match(quickHistoryOrigin({...row,balju_order:"SO-01",balju_line:"L-2"},entries),/주문행 L-2/);
  }
  console.log("PASS quick entry history traces the source voucher line and order by target ID");
}
{
  for(const [kind,original] of [["sale_return","sale"],["purchase_return","purchase"],["receipt","sale"],["payment","purchase"]]){
    const source={id:"a",kind:original,state:"posted",trade_date:"2026-12-20",party_id:"p",party_code:"P",
      sku_id:"sku",price:2961,reference:"PRIVATE",balju_order:"SO-01",balju_line:"L-2"};
    const linked={kind,party_id:"p",party_code:"P",target_id:"a",target:"PRIVATE",trade_date:"2026-12-21",
      state:"posted",reversal_id:"back",reversed_on:"2026-12-22",
      ...kind.endsWith("_return")?{sku_id:"sku",price:2961}:{price:1250}};
    const status=(patch={},changes={})=>quickHistoryOriginStatus({...linked,...changes},
      new Map([["a",{...source,reversal_id:"cancel",reversed_on:"2026-12-23",...patch}]]));
    assert.equal(status(),"원전표 취소일 2026-12-23");
    assert.equal(status({reversed_on:null}),"원전표 취소일 미확인");
    assert.equal(status({reversed_on:"2026-12-19"}),"원전표 취소일 미확인");
    assert.equal(status({reversal_id:null,reversed_on:null}),"");
    assert.equal(status({party_id:"x"}),"원전표 연결 확인 필요");
    assert.equal(status({},{balju_line:"L-1"}),"원전표 연결 확인 필요");
    assert.equal(quickHistoryOriginStatus(linked,new Map()),"원전표 연결 확인 필요");
    assert.equal(quickHistoryOriginStatus(source,new Map()),"");
  }
  console.log("PASS quick history separates original cancellation dates from return and payment status without printing private references");
}
{
  const basis=(qty="3",price="2,961",tax="893")=>quickRevisionTaxBasis({qty,price,tax});
  const previous=basis();
  assert.equal(previous("03","2961"),"893");
  assert.equal(previous(3,2961),"893");
  for(const [qty,price] of [["1","8,883"],["3","2960"],["3","29,61"],["3",""],["","2961"],["3.0","2961"]])
    assert.equal(previous(qty,price),"");
  assert.equal(basis("1","3,000","0")("1","3000"),"0");
  assert.equal(basis("3","2,961","1,000")("3","2961"),"1,000");
  for(const bad of ["","-3","1,00","3.1","12x"])assert.equal(basis("3","2961",bad)("3","2961"),"");
  assert.equal(basis("0","2961","299")("0","2961"),"");
  console.log("PASS F9 revision tax stays with the exact quantity and unit price, never just the same supply amount");
}
{
  const entry={kind:"purchase",sku_id:"sku",quantity:3,price:2200},item={code:"A",name:"팬",unit:"개",purchase_price:9999};
  assert.equal(quickHistoryItem(entry,item),"A · 팬 · 수량 3개 · 단가 2,200원");
  assert.match(quickHistoryItem({...entry,kind:"sale_return"},item),/수량 -3개/);
  assert.equal(quickHistoryItem({...entry,kind:"income"},item),"");
  assert.equal(quickHistoryItem({...entry,sku_id:null},item),"");
  console.log("PASS quick history uses recorded price and signed quantity");
  for(const kind of ["sale","purchase","sale_return","purchase_return"]){
    const label=quickHistoryItemLabel({...entry,kind,balju_order:"SO",target:"private"},item);
    assert.equal(label,"A · 팬 · 수량 "+(kind.endsWith("_return")?"-":"")+"3개");
  }
  for(const kind of ["receipt","payment","income","expense"])
    assert.equal(quickHistoryItemLabel({...entry,kind},item),"");
  for(const product of [null,undefined,{...item,id:"other"}])
    assert.equal(quickHistoryItemLabel(entry,product),"품목 정보 없음 · 수량 3");
  console.log("PASS optional quick history print label excludes price, source order and settlement items");
}
import {settlementBalancePreview,creditBalancePreview,creditReloadHTML} from "../static/erp/ledger.js";
import {creditOriginLabel,linkedCreditCharge} from "../static/erp/desktop.js";
{
  for(const side of ["sale","purchase"])for(const refund of [true,false])for(const cost of ["shipping","fee"]){
    const base={party_id:"P",quantity:1,price:2961,tax:296,gross:3257,state:"posted"};
    const original={...base,id:"src",kind:side,reference:"ORIG",cost_type:cost};
    const credit={...base,id:"ret",kind:side+"_return",reference:"RET",target_id:"src",
      credit_amount:3257,return_mode:refund?"refund":"carry"};
    const part={id:"part",party_id:"P",kind:side+(refund?"_refund":"_credit"),state:"draft",
      credit_source_id:"ret",gross:1257,target_id:refund?null:"next"};
    const next={...original,id:"next",cost_type:cost==="fee"?"shipping":"fee"};
    const entries=new Map([original,credit,next].map(e=>[e.id,e]));
    const label=cost==="fee"?"수수료 감액":"택배비 감액";
    assert.equal(creditOriginLabel(credit,entries),label);
    assert.equal(creditOriginLabel(part,entries),label);
    const posted=[{id:"ret",factor:1}];
    const lookup=returnReferenceLookup(entries,posted);
    const charge=(change={},index=lookup)=>linkedCreditCharge({...part,...change},entries,new Map(),index);
    assert.equal(charge(),label);
    assert.equal(charge({state:"posted",factor:-1}),label);
    assert.equal(charge({},returnReferenceLookup(entries,[{id:"ret",factor:-1}])),"");
    const match=query=>journalLineMatcher(query,new Map(),new Map(),()=>[],[],lookup)({...part,creditCharge:charge()});
    assert.ok(match("원반품번호:RET "+label));
    const payment={...part,state:"posted",reference:"CASH",memo:"정산"};
    const index=slipIndex({entries:[...entries.values(),payment],products:[],
      activity:[...posted,{id:"part",factor:1},{id:"part",factor:-1}]});
    const found=findSlips(index,{ref:"CASH",refMode:"voucher",product:label.replace("택배비","배송비")});
    assert.equal(found.length,2);
    assert.ok(found.every(r=>r.creditCharge===label&&!r.reportCharge&&!r.product&&!r.code&&!r.returnSource));
    assert.deepEqual(found.map(r=>r.amount),[1257,-1257]);
    for(const row of found){
      const report=journalReportRows([row],new Map(),{},null,new Set(),false,entries)[0];
      assert.ok(report.line[2].endsWith(" · "+label));
      assert.equal(report.charge,"");
      assert.equal(report.detail,null);
      const cells=ledgerReportLine(row,entries,null,"fallback",false);
      assert.ok(cells[0].endsWith(" · "+label));
      assert.deepEqual(cells.slice(2),["","",""]);
    }
    assert.equal(findSlips(index,{product:label,ref:"CASH",baljuLine:"U1"}).length,0);
    assert.ok(match('원반품번호:"RET" '+label.replace("택배비","배송비")));
    assert.ok(!match("원반품번호:RET "+(cost==="fee"?"배송비":"수수료")));
    for(const change of [{gross:0},{gross:3258},{movement_id:"M"},{sku_id:"S"},{party_id:"other"},{credit_source_id:"missing"}])
      assert.equal(charge(change),"");
    entries.set("src",{...original,booking_batch:"incomplete"});
    assert.equal(charge(),"");
    entries.set("src",original);
    assert.equal(returnSource(part,entries,posted).label,
      (side==="sale"?"원반입":"원반출")+" · "+label+" · RET");
    assert.equal(creditOriginLabel({...part,state:"posted",reversal_id:"undo"},entries),label);
    assert.ok(creditReloadHTML({free:3257},2000,null,label).includes(label+" 처리 가능"));
    for(const change of [{party_id:"other"},{kind:side+(refund?"_credit":"_refund")},{credit_source_id:"missing"}])
      assert.equal(creditOriginLabel({...part,...change},entries),"반품");
    for(const change of [{quantity:2},{sku_id:"goods"},{movement_id:"move"},{price:2962},{tax:299},{party_id:"other"}])
      assert.equal(creditOriginLabel({...credit,...change},entries),"반품");
    entries.set("src",{...original,cost_type:null,memo:"수수료 및 택배비"});
    assert.equal(creditOriginLabel(part,entries),"반품");
    assert.equal(charge(),"");
    entries.delete("src");
    assert.equal(creditOriginLabel(part,entries),"반품");
  }
  console.log("PASS fee and freight labels follow the credited trade across partial refunds and carries");
}
import {reviewedCreditPreview} from "../static/erp/ledger.js";
{
  const party={id:"p",code:"P",trade_side:"sale"};
  const db={parties:[party],finance:{products:[{id:"sku",code:"A",unit:"개"}],books:[]}};
  const order={id:"order",state:"posted",party_id:"p",kind:"sale",sku_id:"sku",balju_order:"SO",balju_line:"L1"};
  const source={...order,id:"source",target_id:"order",kind:"sale_return",return_mode:"carry",credit_amount:200};
  const target={...order,id:"next",balju_line:"L2",remaining:860};
  const draft={id:"draft",state:"draft",credit_source_id:"source",target_id:"next",party_id:"p",kind:"sale_credit",gross:80};
  const before=new Map([order,source,target,draft].map(r=>[r.id,r]));
  const review=(changed,after=db,op="post")=>{
    const latest=new Map(before);
    for(const row of changed)latest.set(row.id,row);
    const checked=reviewedCashRows([draft],Array.from(latest.values()),op);
    return checked?reviewedCreditPreview(checked[0],op,db,after,before,latest):"";
  };
  const pending={...draft,id:"pending",gross:50};
  const posted={...draft,id:"posted",state:"posted",gross:20};
  const moved=[posted,pending,{...target,remaining:840},{...posted,id:"void",reversal_id:"cancel"}];
  assert.match(review(moved),/180원 → 확정 후 예상 100원 · 다른 초안 50원 · 추가 처리 가능 50원/);
  assert.match(review(moved,db,"discard"),/폐기 후 예상 180원.*130원/);
  for(const row of [{...source,return_mode:"refund"},{...source,credit_amount:150},{...source,target_id:"next"},
    {...order,balju_line:"L2"},{...target,balju_order:"other"},{...target,reversal_id:"r"},
    {...draft,credit_source_id:"another"},{...draft,state:"posted"},{...draft,bank_ref:"bank"},
    {...pending,gross:121}])assert.equal(review([row]),"");
  assert.equal(review([],{...db,parties:[{...party,trade_side:"purchase"}]}),"");
  assert.equal(review([],{...db,finance:{...db.finance,products:[{id:"sku",code:"A",unit:"박스"}]}}),"");
  console.log("PASS credit decision refresh checks original, return, target, net pending, units and order line");
}
{
  const prior={free:1500,available:2100n,query:"999원 <b>"};
  const carry=creditReloadHTML(prior,1300,1900n);
  assert.equal(carry.match(/data-amount=/g).length,4);
  assert.match(carry.replace(/<[^>]*>/g,""),/반품 처리 가능 1,500원 → 1,300원 · 후속 전표 차감 가능 2,100원 → 1,900원/);
  assert.doesNotMatch(carry,/999원|<b>/);
  const refund=creditReloadHTML(prior,0);
  assert.equal(refund.match(/data-amount=/g).length,2);
  assert.match(refund,/data-amount="zero">0원/);
  assert.doesNotMatch(refund,/후속 전표/);
  console.log("PASS credit refresh isolates amounts from query text and distinguishes refunds from offsets");
}
{
  for(const side of ["sale","purchase"])for(const refund of [true,false]){
    const source={id:"ret",kind:side+"_return",party_id:"p",state:"posted",
      return_mode:refund?"refund":"carry",credit_amount:1210};
    const row={credit_source_id:"ret",kind:side+(refund?"_refund":"_credit"),party_id:"p",state:"draft",gross:800};
    const balance={left:1210,pending:1000},posted={...row,state:"posted"};
    const label=refund?"환불":"차감";
    assert.equal(creditBalancePreview(row,source,balance,"post"),
      label+" 미처리 잔액 1,210원 → 확정 후 예상 410원 · 다른 초안 200원 · 추가 처리 가능 210원");
    assert.match(creditBalancePreview(row,source,balance,"discard"),/폐기 후 예상 1,210원.*추가 처리 가능 1,010원/);
    assert.match(creditBalancePreview(posted,source,{left:410,pending:200},"reverse"),/취소 후 예상 1,210원.*1,010원/);
    assert.match(creditBalancePreview(row,source,{left:800,pending:800},"post"),/추가 처리 가능 0원/);
    for(const pending of [700,1211])assert.match(creditBalancePreview(row,source,{left:1210,pending},"post"),/다시 확인/);
    for(const patch of [{party_id:"other"},{credit_source_id:"other"},{kind:"receipt"},{state:"posted"},{reversal_id:"r"}])
      assert.equal(creditBalancePreview({...row,...patch},source,balance,"post"),"");
  }
  console.log("PASS refund and carry review separates other pending drafts from available return credit");
}
{
  const target={id:"s",kind:"sale",party_id:"p",state:"posted",gross:8000,remaining:3000};
  const row={target_id:"s",kind:"receipt",party_id:"p",state:"draft",gross:1200};
  assert.equal(settlementBalancePreview(row,target,"post"),"미수 잔액 3,000원 → 확정 후 예상 1,800원");
  const carry={...row,kind:"sale_credit",credit_source_id:"return"};
  assert.match(settlementBalancePreview(carry,target,"post"),/후속 전표 · 미수 잔액 3,000원 → 확정 후 예상 1,800원/);
  assert.equal(settlementBalancePreview({...carry,credit_source_id:null},target,"post"),"");
  assert.equal(settlementBalancePreview({...carry,kind:"purchase_credit"},target,"post"),"");
  assert.equal(settlementBalancePreview({...carry,kind:"sale_refund"},target,"post"),"");
  assert.equal(settlementBalancePreview({...row,kind:"payment",state:"posted"},{...target,kind:"purchase"},"reverse"),
    "미지급 잔액 3,000원 → 취소 후 예상 4,200원");
  assert.match(settlementBalancePreview({...row,gross:3001},target,"post"),/재확인/);
  for(const edit of [{kind:"purchase"},{party_id:"other"},{reversal_id:"r"},{remaining:null}])
    assert.equal(settlementBalancePreview(row,{...target,...edit},"post"),"");
  assert.equal(settlementBalancePreview(row,target,"discard"),"");
  const plan={entry_id:"s",planned_on:"2026-12-26",amount:1200,remaining:3000,pending:0};
  assert.match(settlementBalancePreview(row,target,"post",plan,1200n),/수금 예정.*일정 재확인 필요/);
  assert.match(settlementBalancePreview(row,target,"post",plan,1500n),/다른 초안 300원/);
  assert.match(settlementBalancePreview({...row,gross:3000},target,"post",plan,3000n),/완납/);
  const paid={...row,state:"posted"},reduced={...target,remaining:1800};
  assert.match(settlementBalancePreview(paid,reduced,"reverse",plan,0n),/일정 등록 당시 잔액과 일치/);
  assert.match(settlementBalancePreview(paid,reduced,"reverse",plan,300n),/일정 재확인 필요/);
  assert.doesNotMatch(settlementBalancePreview(row,target,"post",{...plan,entry_id:"other"},1200n),/예정/);
  console.log("PASS schedule checks remove only the posted allocation and preserve other pending drafts");
  console.log("PASS preview only the selected settlement effect on its original balance");
}
import {inconsistentPosting,returnDecisionChanged,returnBalanceChange,sameVoucherSource} from "../static/erp/ledger.js";
{
  const day="2026-12-23";
  for(const side of ["sale","purchase"]){
    const kind=side==="sale"?"receipt":"payment",ret=side+"_return";
    const row={id:"v",reference:"FROM",state:"posted",party_id:"p",sku_id:"s",kind:side,
      quantity:1,price:2961,tax:299,gross:3260,remaining:3260,trade_date:day,
      balju_order:"S-101",balju_line:"A-1",reviewed_amount:3257};
    const good={...row,id:"ok",reference:"OK",balju_line:"A-2"};
    for(const reviewed_amount of [3254,2950,0,NaN,"3257"]){
      const bad={...row,reviewed_amount},finance={entries:[bad],plans:[]};
      assert.equal(hasReturnSource({finance},ret,"p"),false);
      assert.deepEqual(quickSettlementRows([bad],kind,day,"p"),[]);
      assert.match(settlementSourceBlock(finance,kind,"p",day,bad.id),/검토액/);
      assert.match(voucherSettlementBlock([bad,good],[bad,good]),/검토액/);
      const index=new Map([[bad.id,bad],[good.id,good],["ret",{target_id:bad.id}]]);
      assert.equal(inconsistentPosting(bad,index),true);
      assert.equal(inconsistentPosting({target_id:bad.id},index),true);
      assert.equal(inconsistentPosting({target_id:good.id,credit_source_id:"ret"},index),true);
      assert.equal(inconsistentPosting({target_id:good.id},index),false);
      const mixed={...finance,entries:[bad,good]};
      assert.equal(hasReturnSource({finance:mixed},ret,"p"),true);
      assert.equal(settlementSourceBlock(mixed,kind,"p",day,good.id),"");
      const review=quickSettlementReview(mixed.entries,kind,day,"p");
      assert.deepEqual(review.rows.map(r=>r.id),["ok"]);
      assert.deepEqual(review.unverified.map(r=>r.id),["v"]);
      assert.match(review.reason,/검토액 확인 필요 1건 제외/);
    }
    for(const fields of [{},{reviewed_amount:3260},{reviewed_amount:undefined},{reviewed_amount:null},
      {balju_line:null,reviewed_amount:3254},{cost_type:"shipping",reviewed_amount:3254}]){
      const r={...row,...fields},finance={entries:[r],plans:[]};
      assert.ok(hasReturnSource({finance},ret,"p"));
      assert.equal(quickSettlementRows([r],kind,day,"p").length,1);
      assert.equal(settlementSourceBlock(finance,kind,"p",day,r.id),"");
      assert.equal(voucherSettlementBlock([r],[r]),"");
    }
  }
  console.log("PASS inconsistent reviewed amounts exclude only affected return and settlement sources");
}
{
  const line={id:"id",state:"posted",kind:"sale",reference:"R-1",voucher_ref:"R",voucher_line:"1",
    balju_order:"SO",balju_line:"L",balju_link:"link",remaining:1100,price:1000,tax:100,gross:1100};
  assert.ok(sameVoucherSource(line,{...line,remaining:0}));
  assert.ok(sameVoucherSource({...line,draft:100n,free:1000n},{...line,draft:500n,free:600n}));
  for(const key of [...Object.keys(line).filter(k=>k!=="remaining"),"reversal_id","manual_stock_id","movement_id","sku_id","party_id"])
    assert.equal(sameVoucherSource(line,{...line,[key]:"changed"}),false,key);
  assert.equal(sameVoucherSource(line,null),false);
  const basis={qty:1,unit:3257,amount:3257,fee:3001};
  const booked={...line,quantity:1,price:2961,tax:299,gross:3260,reviewed_amount:3257,original_booking:basis};
  assert.ok(sameVoucherSource(booked,{...booked,remaining:0,original_booking:{...basis}}));
  for(const patch of [{reviewed_amount:3258},{reviewed_amount:null},{original_booking:null},
                     ...Object.keys(basis).map(k=>({original_booking:{...basis,[k]:basis[k]+1}}))])
    assert.equal(sameVoucherSource(booked,{...booked,...patch}),false);
  console.log("PASS voucher identity distinguishes raw booking and reviewed amounts despite identical rounded totals");
  for(const key of ["booking_batch","freight_key","reviewed_freight","combined_approved","exclusive_delivery","source_shipped","cost_type"])
    assert.equal(sameVoucherSource(line,{...line,[key]:"changed"}),false,key);
}
{
  const original={id:"S",kind:"sale",remaining:1500};
  assert.equal(returnBalanceChange(original,{id:"S",remaining:"1500"}),"");
  assert.equal(returnBalanceChange(original,{id:"X",remaining:0}),"");
  assert.equal(returnBalanceChange(original,{id:"S",remaining:0}),"원전표 미수금 변경 · 1,500원 → 0원");
  assert.equal(returnBalanceChange({...original,kind:"purchase"},{id:"S",remaining:2000}),"원전표 미지급금 변경 · 1,500원 → 2,000원");
  console.log("PASS return refresh compares only the selected original balance");
}
for(const mode of ["refund","carry"]){
  assert.equal(returnDecisionChanged(1100,2200,mode),true);
  assert.equal(returnDecisionChanged(undefined,2200,mode),true);
  assert.equal(returnDecisionChanged(1100,1100,mode),false);
  assert.equal(returnDecisionChanged(1100,1100,mode,"r1","r2"),true);
  assert.equal(returnDecisionChanged(1100,1100,mode,"r2","r2"),false);
  assert.equal(returnDecisionChanged(1100,1100,"","r1","r2"),false);
  assert.equal(returnDecisionChanged(1100,2200,""),false);
}
console.log("PASS reselect paid return method when credit changes");
import {tradeAllocationCheck} from "../static/erp/ledger.js";
{
  for(const kind of ["sale","purchase"]){
    const source={id:"S",kind,party_id:"P",trade_date:"2026-12-01",remaining:26056,gross:32570};
    const prior={id:"R",target_id:"S",party_id:"P",kind:kind+"_return",trade_date:"2026-12-02",state:"posted",gross:6514};
    const paid={...prior,id:"C",kind:kind==="sale"?"receipt":"payment",gross:15000,trade_date:"2026-12-03",reversal_id:"X",reversed_on:"2026-12-07"};
    const day="2026-12-02",cancel=paid.reversed_on;
    const history=[prior,paid,{...paid,id:"other",target_id:"O"}];
    const check=tradeAllocationCheck(source,history);
    assert.match(check(day,19542n),/11,056원.*8,486원/);
    assert.equal(check(day,11056n),"");
    assert.equal(check(cancel,19542n),"");
    assert.equal(check(cancel,32570n),"");
    assert.equal(tradeAllocationCheck(source,[prior,{...paid,trade_date:cancel}])(day,19542n),"");
    const pending={...paid,id:"W",state:"draft",reversal_id:null,reversed_on:null,gross:10000};
    const draft={...prior,id:"D",state:"draft",gross:19542,trade_date:cancel};
    assert.equal(tradeAllocationCheck(source,[...history,pending])(cancel,19542n),"");
    for(const key of ["bank_ref","receipt_group","settlement_group","credit_source_id"]){
      const held=tradeAllocationCheck(source,[...history,{...pending,[key]:"link"}]);
      assert.match(held(cancel,19542n),/초안.*16,056원/);
      assert.equal(held(cancel,16056n),"");
    }
    const review=tradeAllocationCheck(source,[...history,draft,pending]);
    assert.match(review(cancel,19542n,draft),/초안.*16,056원/);
    assert.equal(tradeAllocationCheck(source,[...history,draft])(cancel,19542n,draft),"");
    const refunded={...draft,gross:32570,credit_amount:6514,return_mode:"refund"};
    assert.equal(tradeAllocationCheck(source,[...history,refunded])(cancel,32570n,refunded),"");
    for(const bad of [{reversed_on:null},{gross:null},{party_id:"another"},{credit_amount:1}]){
      assert.match(tradeAllocationCheck(source,[prior,{...paid,...bad}])(day,1n),/확인/);
    }
  }
  console.log("PASS return amount checks separate dated balances, reserved drafts and already paid credit");
}
import {settlementDateLimit,settlementDateReview} from "../static/erp/ledger.js";
{
  const source={id:"A",trade_date:"2026-12-01",remaining:550,free:450};
  const payment={target_id:"A",trade_date:"2026-12-10",reversed_on:"2026-12-20",gross:900,state:"posted"};
  const refund={...payment,trade_date:"2026-12-28",reversed_on:null,gross:700,credit_amount:150};
  const limit=settlementDateLimit(source,[payment,refund,{...payment,state:"draft"},{...payment,target_id:"B"}]);
  assert.equal(limit("2026-12-01"),200n);
  assert.equal(limit("2026-12-19"),200n);
  assert.equal(limit("2026-12-20"),450n);
  assert.equal(settlementDateLimit(source,[{...payment,trade_date:payment.reversed_on}])("2026-12-01"),450n);
  assert.equal(settlementDateLimit(source,[payment])("2026-12-01"),0n);
  const review=settlementDateReview(source,[payment,refund,{...payment,state:"draft"},{...payment,target_id:"B"}]);
  assert.deepEqual(review("2026-12-19"),{limit:200n,reversalDay:"2026-12-20"});
  assert.deepEqual(review("2026-12-20"),{limit:450n,reversalDay:""});
  assert.deepEqual(settlementDateReview(source,[{...payment,trade_date:payment.reversed_on}])("2026-12-01"),
    {limit:450n,reversalDay:""});
  console.log("PASS backdated allocations respect intermediate end-of-day balances");
}
import {settlementPickerStatus} from "../static/erp/ledger.js";
{
  const trade={id:"original",trade_date:"2026-12-01",remaining:1320,free:1320};
  const paid={target_id:trade.id,state:"posted",trade_date:"2026-12-10",reversed_on:"2026-12-20",gross:1320};
  const row=(day,gross)=>({amounts:{가능:settlementDateLimit(trade,[{...paid,gross}])(day)}});
  const full=row("2026-12-19",1320),partial=row("2026-12-19",1200),restored=row("2026-12-20",1320);
  const blocked={blocked:"연동 확인",amounts:{}},all=[full,partial,restored,blocked];
  assert.equal(settlementPickerStatus(all,all),"배정 가능 2건 · 거래일 확인 1건 · 연동 확인 1건");
  assert.match(settlementPickerStatus([full],all),/^배정 가능 0건 · 거래일 확인 1건/);
  assert.match(settlementPickerStatus([partial,restored],all),/^배정 가능 2건 · 미확정/);
  assert.equal(settlementPickerStatus([blocked],all),"배정 가능 0건 · 연동 확인 1건");
  assert.match(settlementPickerStatus([],all),/^검색 결과가 없습니다.*배정 가능 2건 · 거래일 확인 1건 · 연동 확인 1건$/);
  assert.match(settlementPickerStatus([],[]),/거래처 조건/);
  console.log("PASS settlement picker counts only positive dated limits within the filtered party");
}
import {voucherSettlementDate} from "../static/erp/ledger.js";
{
  const lines=[{id:"x",trade_date:"2026-12-01",remaining:0},{id:"y",trade_date:"2026-12-01",remaining:500}];
  const row={target_id:"x",trade_date:"2026-12-03",reversed_on:"2026-12-05",state:"posted"};
  assert.equal(voucherSettlementDate(lines,[row]).min,"2026-12-05");
  assert.equal(voucherSettlementDate(lines,[{...row,reversed_on:null}]).min,"2026-12-03");
  assert.equal(voucherSettlementDate(lines,[{...row,state:"discarded"},{...row,target_id:"z"}]).min,"2026-12-01");
  console.log("PASS full settlement date includes latest linked reversal on fully paid lines");
}
import {voucherScheduleText,voucherSchedules,voucherAppliedDetails,voucherDraftSummary,voucherSettlementBlock,settlementSourceBlock,settlementBooksMatch,cashBalanceSnapshot,copyPaymentSnapshot,allocationRecovery,allocationDecisionResult,reviewedCashRows} from "../static/erp/ledger.js";
{
  const sources=["a","b"].map(id=>({id,kind:"sale",party_id:"S",state:"posted",reference:id,gross:300,remaining:300}));
  const rows=sources.map((s,i)=>({id:"r"+i,target_id:s.id,target:s.reference,party_id:"S",book_id:"B",
    receipt_group:"G",kind:"receipt",state:"draft",gross:i?100:200}));
  const posted=rows.map((row,i)=>({...row,state:"posted",decision_id:i?"request":"other",reviewer:1}));
  const index=new Map(rows.map(r=>[r.id,r]));
  const selected={entry:"r1",group:"G",op:"post"};
  assert.equal(allocationRecovery(selected,"r0",index),"r1");
  assert.equal(allocationRecovery(selected,"outside",index),"outside");
  assert.equal(allocationRecovery({...selected,group:"other"},"r0",index),"r0");
  const data={group:"G",entry:"r0",actor:1,op:"post",request:"request"};
  const run=(parts,targets=sources,input=data,prior=rows)=>allocationDecisionResult(
    {actor:1,finance:{entries:[...parts,...targets]}},input,{saved:true},[...prior,...sources]).ok;
  assert.equal(run(posted.slice().reverse()),true);
  assert.equal(run(posted.slice(1)),false);
  assert.equal(run(posted,sources.slice(1)),false);
  for(const change of [{state:"draft"},{reviewer:2},{receipt_group:null},{gross:101},{target_id:"a"},
      {decision_id:"other"},{decision_id:"unexpected"},{reversal_id:"reversed"}])
    assert.equal(run([posted[0],{...posted[1],...change}]),false);
  const undo={...data,op:"reverse",request:"undo",date:"2026-12-30",reason:"오입력"};
  const reversed=posted.map((row,i)=>({...row,reversal_id:i?"child":"undo",reversed_by:1,reversed_on:undo.date,reason:undo.reason}));
  assert.equal(run(reversed,sources,undo,posted),true);
  assert.equal(run([reversed[0],posted[1]],sources,undo,posted),false);
  console.log("PASS grouped receipts require the complete allocation and decision set even when bank rows reorder");
}
{
  const b={id:"b",name:"현금",balance:"0",opening_date:"2026-01-01"};
  const plan={...b,id:"p",name:"예금"};
  const check=books=>settlementBooksMatch({books:[b,plan]},{books},"S",["b","p"]);
  assert.ok(check([plan,{...b,balance:"-500"}]));
  assert.ok(!settlementBooksMatch({books:[b,{...b,name:"다른 장부"}]},{books:[b]},"S",["b"]));
  const finance={books:[b,plan],partyPrimaryBooks:{S:"b"}};
  assert.ok(!settlementBooksMatch(finance,{...finance,partyPrimaryBooks:{S:"p"}},"S",[]));
  assert.ok(settlementBooksMatch(finance,{...finance,partyPrimaryBooks:{S:"b",P:"p"}},"S",["b"]));
  const bank={...b,feed:{book_id:"b",bank:"가상",suffix:"0123",mode:"test",balance:"100"}};
  const changedFeed=patch=>settlementBooksMatch({books:[bank]},
    {books:[{...bank,feed:{...bank.feed,...patch}}]},"S",["b"]);
  assert.ok(changedFeed({balance:"200",observed:"2026-12-27"}));
  assert.ok(!changedFeed({suffix:"4567"}));
  assert.ok(!check([b]));
  for(const patch of [{name:"새 장부"},{opening_date:"2026-01-02"},{feed:true},{balance:null},{balance:"1.1"}])
    assert.ok(!check([b,{...plan,...patch}]));
  const original={finance:{books:[bank,plan]}};
  const refreshed=cashBalanceSnapshot(original,[{...plan,balance:120},{...bank,balance:"-50",feed:{...bank.feed,balance:"450"}},
    {...plan,id:"extra",balance:550}]);
  assert.deepEqual(refreshed.finance.books,[{...bank,balance:"-50"},{...plan,balance:120}]);
  assert.equal(original.finance.books[0].balance,"0");
  for(const patch of [{name:"다른 장부"},{opening_date:"2026-02-01"},{feed:null},{balance:"1.2"},{balance:1e20}]){
    const snapshot=cashBalanceSnapshot(original,[{...bank,...patch},plan]);
    assert.deepEqual(snapshot.finance.books.map(b=>b.balance),[null,"0"]);
  }
  for(const current of [null,[],[bank,bank],[{...bank,id:"other"}]]){
    assert.deepEqual(cashBalanceSnapshot(original,current).finance.books.map(b=>b.balance),[null,null]);
  }
  const initial={finance:{books:[bank,plan],partyPrimaryBooks:{S:"b",P:plan.id}}};
  const checked={books:[{...bank,balance:"-1"},{...plan,balance:800},{...plan,id:"new"}],
    partyPrimaryBooks:{S:"b",P:"b",X:"new"}};
  const next=copyPaymentSnapshot(initial,checked).finance;
  assert.deepEqual(next.books,[{...bank,balance:"-1"},{...plan,balance:800}]);
  assert.deepEqual(next.partyPrimaryBooks,{S:"b"});
  assert.equal(initial.finance.books[0].balance,"0");
  for(const rows of [[bank,bank],[{...bank,feed:null}],[{...bank,name:"changed"}],[{...bank,balance:null}],[],null]){
    const invalid=copyPaymentSnapshot(initial,{...checked,books:rows}).finance;
    assert.deepEqual(invalid.books,[]);
    assert.deepEqual(invalid.partyPrimaryBooks,{});
  }
  assert.deepEqual(copyPaymentSnapshot({finance:{books:[bank,bank]}},checked).finance.books,[]);
  console.log("PASS copied trade plans use matching fresh balances and suppress ambiguous books or changed primary suggestions");
  console.log("PASS cash picker and preview use matching book balances only, without overwriting the source or bank feed");
  console.log("PASS selected and planned book identity on voucher balance refresh");
}
{
  const base={id:"d1",book_id:"book",kind:"income",state:"draft",gross:700,reference:"A",trade_date:"2026-12-22"};
  const match=latest=>reviewedCashRows([base],latest,"post");
  assert.deepEqual(match([{...base,id:"other"},base]),[base]);
  for(const edit of [{id:"other"},{state:"posted"},{gross:600},{book_id:"other"},{kind:"expense"},
      {reference:"B"},{reversal_id:"rv"},{trade_date:"2026-12-23"},{bank_ref:"new"}])
    assert.equal(match([{...base,...edit}]),null);
  assert.equal(match([base,base]),null);
  assert.equal(reviewedCashRows([base],[base],"reverse"),null);
  for(const key of ["receipt_group","settlement_group"]){
    const first={...base,kind:"receipt",state:"posted",party_id:"S1",target_id:"S-1",[key]:base.id};
    const last={...first,id:"d2",target_id:"S-2",reference:"B"};
    const check=latest=>reviewedCashRows([first,last],latest,"reverse");
    assert.deepEqual(check([last,first]),[first,last]);
    for(const edit of [{target_id:"S-1"},{party_id:"S2"},{[key]:"other"},{payment_method:"bank"}])
      assert.equal(check([first,{...last,...edit}]),null);
    assert.equal(check([first,last,{...last,id:"d3"}]),null);
    assert.equal(check([first,first]),null);
  }
  console.log("PASS posting and reversal refresh verifies exact cash rows and group membership before resuming");
}
{
  const posted={id:"line",state:"posted",gross:3300};
  const undone={...posted,reversal_id:"void"};
  const activity={id:"line",factor:1},reverse={...activity,factor:-1};
  const index=(entries,...rows)=>journalEntryIndex({entries,activity:rows});
  assert.equal(index([undone,{id:"other",state:"draft"}],reverse,activity).get("line"),undone);
  assert.equal(index([posted],activity).get("line"),posted);
  for(const value of [index([posted]),index([posted,posted],activity),index([],activity),
      index([posted],activity,activity),index([undone],activity),index([posted],activity,reverse),
      index([{...posted,gross:null}],activity),index([{...posted,state:"draft"}],activity)])assert.equal(value,null);
  console.log("PASS journal rejects missing, duplicate and unpaired posting or reversal rows");
}
{
  const a={id:"a",kind:"sale",party_id:"p",state:"posted",gross:500,remaining:500,balju_line:"order1"};
  const b={...a,id:"b",gross:200,remaining:200,balju_line:null};
  const review=rows=>voucherSettlementBlock([a,b],rows);
  const draft={id:"r",state:"draft",kind:"sale_return",party_id:"p",target_id:"b",gross:150};
  assert.equal(review([b,a,{...draft,target_id:"other"}]),"");
  assert.match(review([a,b,draft]),/초안 1건/);
  assert.match(review([{...b,remaining:50},a,b]),/전표 식별자/);
  assert.match(review([a,b,{...draft,id:null}]),/전표 식별자/);
  const returned={...draft,state:"posted",credit_amount:50};
  const partial={...b,remaining:100};
  assert.equal(voucherSettlementBlock([a,partial],[partial,a,returned]),"");
  const single=(entries,plans=[],party="p",id)=>settlementSourceBlock({entries,plans},"receipt",party,"2026-12-30",id);
  const reserved={...draft,id:"pending",gross:40};
  assert.equal(single([partial,a,returned,reserved]),"");
  assert.match(single([partial,partial,returned]),/전표 식별자/);
  assert.match(single([partial,a,reserved]),/결제·반품 내역/);
  assert.match(single([a],[{entry_id:a.id},{entry_id:a.id}]),/예정 내역/);
  assert.match(single([{...partial,remaining:null}]),/미결 잔액/);
  assert.equal(single([partial,a],[],"p",a.id),"");
  assert.equal(single([partial,a],[],"other"),"");
  assert.equal(single([a,{...partial,trade_date:"2026-12-31"}]),"");
  assert.equal(single([a,{...partial,kind:"purchase"}]),"");
  assert.match(single([partial,a,{...returned,party_id:"other"}]),/결제·반품 내역/);
  assert.equal(single([a,b,{...returned,reversal_id:"cancel"}]),"");
  assert.equal(review([a,b,{...returned,reversal_id:"cancel"}]),"");
  assert.equal(review([a,b,{...returned,credit_amount:150}]),"");
  assert.match(voucherSettlementBlock([a,partial],[a,partial]),/결제·반품 내역/);
  for(const patch of [{party_id:"other"},{kind:"purchase_return"},{kind:"receipt"},{gross:100},{credit_amount:151},{state:"unknown"}])
    assert.match(voucherSettlementBlock([a,partial],[a,partial,{...returned,...patch}]),/결제·반품 내역/);
  const pair=[a,b].map(row=>({...row,voucher_ref:"ref",manual_group:"a",voucher_count:2}));
  assert.equal(voucherSettlementBlock(pair,[...pair].reverse()),"");
  assert.match(voucherSettlementBlock(pair,[...pair,{...pair[1],id:"extra"}]),/품목 구성/);
  assert.match(voucherSettlementBlock(pair,[pair[0],{...pair[1],voucher_count:1}]),/원전표가 변경/);
  assert.match(review([{...a,remaining:400},{...b,remaining:300}]),/품목별 미결/);
  for(const change of [{balju_line:"order2"},{reversal_id:"R"},{payment_plan:{book:"B"}}])
    assert.match(review([{...a,...change},b]),/원전표가 변경/);
  assert.match(review([b]),/원전표가 변경/);
  console.log("PASS recheck voucher allocations before settlement");
}
{
  const lines=[{id:"a",remaining:500},{id:"b",remaining:200}];
  const entry={state:"draft",target_id:"a",gross:800,credit_amount:400};
  assert.equal(voucherDraftSummary(lines,[entry,{...entry,state:"posted"},{...entry,target_id:"other"}]),
    "전표 미결 700원 · 초안 차감액 400원 · 모두 확정 시 예상 미결 300원");
  assert.match(voucherDraftSummary(lines,[{...entry,credit_amount:200}]),/다시 확인/);
}
{
  const row={id:"a",kind:"sale",state:"posted",remaining:3300};
  const plan={entry_id:"a",planned_on:"2026-12-28",amount:2200,remaining:3300,pending:0};
  assert.match(voucherScheduleText(row,plan),/수금 예정 .*2,200원.*1,100원 많음/);
  assert.match(voucherScheduleText({...row,kind:"purchase",remaining:1200},plan),/지급 예정 .*잔액 재확인.*1,000원 적음/);
  assert.equal(voucherScheduleText({...row,remaining:0},plan),"");
  assert.equal(voucherScheduleText({...row,id:"b"},plan),"");
  assert.equal(voucherScheduleText(row,undefined),"");
  const lines=[row,{...row,id:"b"},{...row,id:"c"}];
  const initial=voucherSchedules(lines,new Map([["a",plan],["b",{...plan,entry_id:"b"}]]));
  const fresh=new Map([["c",{...plan,entry_id:"c"}],["b",{...plan,entry_id:"b",amount:0}],
    ["a",{...plan,planned_on:"2027-01-04",amount:1300}]]);
  const review=voucherSchedules(lines,fresh,initial.texts);
  assert.equal(review.changed,3);
  assert.match(review.texts.get("a"),/2027-01-04.*1,300원.*2,000원 많음/);
  assert.equal(review.texts.get("b"),"");
  assert.match(review.texts.get("c"),/2,200원/);
  assert.equal(voucherSchedules([...lines].reverse(),fresh,review.texts).changed,0);
  assert.match(initial.texts.get("a"),/2026-12-28/);
  const sources=lines.map(e=>({...e,gross:4400}));
  const receipt={target_id:"a",kind:"receipt",state:"posted",gross:1100};
  const returned={target_id:"b",kind:"sale_return",state:"posted",gross:1300,credit_amount:200};
  const prior=voucherAppliedDetails(sources,[returned,receipt]);
  assert.equal(prior.get("b"),"반입 (매출 반품) 1,100원");
  const paid=voucherAppliedDetails(sources,[{...returned,reversal_id:"undo"},receipt,
    {...receipt,target_id:"b"},{...receipt,target_id:"c",state:"draft"},{...receipt,target_id:"other"}]);
  assert.deepEqual([...paid],[["a","수금 1,100원"],["b","수금 1,100원"]]);
  console.log("PASS equal voucher totals can change from returned credit to payment without mixing lines");
}
import {voucherSettlementStep,returnCreditStep} from "../static/erp/ledger.js";
{
  for(const key of ["book","target"]){
    const fields={[key]:{}},order=["date",key,"price","reference","memo","review"];
    for(const [i,name] of order.slice(0,-1).entries()){
      assert.equal(returnCreditStep({key:"Enter"},name,fields),order[i+1]);
      for(const mod of ["repeat","isComposing","ctrlKey","defaultPrevented"])assert.equal(
        returnCreditStep({key:"Enter",[mod]:true},name,fields),undefined);
    }
    assert.equal(returnCreditStep({key:"Enter"},"slipNote",fields),undefined);
    fields.memo={readOnly:true,value:"환불"};
    assert.equal(returnCreditStep({key:"Enter"},"reference",fields),"review");
    fields.price={validity:{valid:false}};
    assert.equal(returnCreditStep({key:"Enter"},"reference",fields),"price");
  }
  assert.equal(cashDateLimit("2026-01-02","2026-01-01","반품일").reason,"장부 기초 기준일");
  assert.equal(cashDateLimit("2026-01-02","2026-01-02","반품일").reason,"장부 기초 기준일과 반품일");
  console.log("PASS refund and carry keyboard review, note newline and return date limits");
}
{
  for(const name of ["target","book"]){
    const date={validity:{valid:false}},fields={date,[name]:{value:"chosen"}};
    const enter=field=>returnCreditStep({key:"Enter"},field,fields);
    for(const field of [name,"price","reference","memo"])assert.equal(enter(field),"date");
    assert.equal(enter("slipNote"),undefined);
    assert.equal(enter("date"),name);
    date.readOnly=true;
    assert.equal(enter("price"),"reference");
    date.readOnly=false;
    date.validity.valid=true;
    assert.equal(enter(name),"price");
    assert.equal(enter("memo"),"review");
  }
  console.log("PASS refund and carry recheck the processing date after a manual field jump");
}
{
  for(const key of ["book","target"]){
    const fields={[key]:{value:"chosen"},price:{validity:{valid:false}},date:{validity:{valid:true}}};
    const enter=name=>returnCreditStep({key:"Enter"},name,fields);
    assert.equal(enter("reference"),"price");
    assert.equal(enter("memo"),"price");
    fields.date.validity.valid=false;
    assert.equal(enter("reference"),"date");
    fields.date.validity.valid=true;
    fields.price.validity.valid=true;
    assert.equal(enter("reference"),"memo");
    assert.equal(enter("memo"),"review");
  }
  console.log("PASS refund and carry review revisits an invalid amount before the reference or memo");
}
{
  for(const planned of [true,false]){
    const keys=["date",...(planned?["paymentMethod"]:[]),"book","reference","memo","review"];
    const fields=planned?{paymentMethod:{}}:{};
    for(const [i,key] of keys.slice(0,-1).entries()){
      assert.equal(voucherSettlementStep({key:"Enter"},key,fields),keys[i+1]);
      for(const mod of ["defaultPrevented","ctrlKey","shiftKey","altKey","repeat","isComposing"]){
        assert.equal(voucherSettlementStep({key:"Enter",[mod]:true},key,fields),undefined);
      }
    }
  }
  const single={book:{},price:{}};
  for(const [field,next] of [["date","book"],["book","reference"],["reference","memo"],["memo","price"],["price","review"]]){
    assert.equal(voucherSettlementStep({key:"Enter"},field,single),next);
    assert.equal(voucherSettlementStep({key:"Enter",ctrlKey:true},field,single),undefined);
  }
  console.log("PASS individual receipts and payments review the amount before saving");
  console.log("PASS voucher settlement walks payment fields to review without intercepting shortcuts");
}
import {quickQuantityEdit,canUndoQuickQuantity,quickQuantityAmounts,staleQuantityTax,amountShortcut,changedTaxBasis,manualTaxBasis,enteredTaxBasis,reviewTaxDate,manualTaxReminder} from "../static/erp/ledger.js";
{
  const fields={date:"2026-12-30",party:"S",kind:"sale",sku:"PAN",costType:"",qty:"1",price:"2961",tax:"299"};
  const form=changes=>Object.fromEntries(Object.entries({...fields,...changes}).map(([k,value])=>[k,{value}]));
  const terms={current:{catalogPair:true},qtyBasis:{qty:"1",unit:"개"},taxBasis:{calcMode:"round"},
    roundingBasis:{tax:"299",change:{tax:299,delta:3}}};
  const edit=quickQuantityEdit(form(),2,terms,"quote");
  assert.deepEqual(edit.terms,terms);
  assert.equal(edit.privateBasis,"quote");
  assert.equal(edit.qty,"1");
  assert.equal(edit.tax,"299");
  for(const patch of [{qty:""},{qty:"2",tax:"296"},{qty:"0"}])
    assert.equal(canUndoQuickQuantity(form(patch),2,edit),true);
  for(const patch of [{date:"2026-12-29"},{kind:"purchase"},{party:"B"},{sku:"LID"},{costType:"shipping"},{price:"2"},{tax:"0"}])
    assert.equal(canUndoQuickQuantity(form(patch),2,edit),false);
  assert.equal(canUndoQuickQuantity(form(),1,edit),false);
  assert.equal(canUndoQuickQuantity(form(),2,null),false);
  assert.equal(canUndoQuickQuantity(form({tax:"296"}),2,quickQuantityEdit(form(),2,{})),false);
  const reviewed={...edit,reviewedTax:"588",reviewedBasis:{tax:"588",change:{tax:588,delta:-4}}};
  for(const tax of ["588","592"])assert.ok(canUndoQuickQuantity(form({qty:"3",tax}),2,reviewed));
  for(const tax of ["589","296","299"])assert.equal(canUndoQuickQuantity(form({tax}),2,reviewed),false);
  assert.equal(canUndoQuickQuantity(form({tax:"588",sku:"LID"}),2,reviewed),false);
  assert.equal(canUndoQuickQuantity(form({tax:"588"}),1,reviewed),false);
  assert.equal(canUndoQuickQuantity(form({tax:"296"}),2,{...edit,reviewedTax:"300"}),false);
  console.log("PASS quick quantity undo after preview accepts only the reviewed row and its own pre-rounding tax");
  console.log("PASS F9 divide cancels only the original line quantity edit with its own VAT and terms");
}
{
  const fields={party:"S",kind:"sale",sku:"PAN",costType:"",qty:"2",price:"2961",tax:"296"};
  const basis={scope:JSON.stringify(["S","sale","PAN",""]),qty:"1",price:"2961",tax:"296",calcMode:"round"};
  const calc=(change={},patch={})=>quickQuantityAmounts(
    Object.fromEntries(Object.entries({...fields,...change}).map(([k,value])=>[k,{value}])),{...basis,...patch});
  assert.deepEqual([calc().supply,calc().tax,calc().gross],[5922,588,6510]);
  assert.equal(calc({qty:"3"}).gross,9770);
  // Return to the original quantity after a verified keypad edit.
  const back=calc({qty:"1",tax:"588"},{qty:"2",tax:"588"});
  assert.deepEqual([back.supply,back.tax,back.gross],[2961,299,3260]);
  for(const [mode,tax] of [["round",1485],["truncate",1475]]){
    const result=calc({price:"2959",qty:"5",tax:"300"},{price:"2959",tax:"300",calcMode:mode});
    assert.equal(result.tax,tax);
    assert.equal(result.supply,14795);
  }
  for(const patch of [{calcMode:undefined},{calcMode:"zero"},{scopeChanged:true},{price:"1"},{early:true},{later:true}])
    assert.equal(calc({},patch),null);
  for(const patch of [{qty:"1"},{sku:"LID"},{kind:"purchase"},{party:"other"},{tax:"297"},{costType:"shipping"}])
    assert.equal(calc(patch),null);
  assert.match(calc({price:"1"},{price:"1"}).error,/음수/);
  assert.ok(calc({qty:"99999999",price:"999999999999"},{price:"999999999999"}).error);
  console.log("PASS quick quantity edits preserve the selected VAT method and adjust only the current product tax");
  const stale=(patch={},override={})=>staleQuantityTax({...fields,taxBasis:{...basis,...patch},...override});
  assert.ok(stale());
  assert.ok(stale({calcMode:"truncate"}));
  assert.equal(stale({calcMode:undefined}),false);
  assert.equal(stale({qty:"2"}),false);
  assert.equal(stale({}, {sku:""}),false);
  assert.equal(stale({}, {tax:"588"}),false);
  assert.equal(staleQuantityTax(fields),false);
  const repriced={...fields,qty:basis.qty,price:"3061",taxBasis:basis};
  assert.equal(staleQuantityTax(repriced),false);
  assert.ok(staleQuantityTax(repriced,true));
  assert.equal(staleQuantityTax({...repriced,tax:"306"},true),false);
  assert.equal(staleQuantityTax({...repriced,taxBasis:{...basis,calcMode:undefined}},true),false);
  for(const kind of ["sale","purchase"]){
    for(const row of [{...fields,taxBasis:basis},repriced]){
      assert.ok(pendingProductTax(row,kind,""));
      assert.equal(pendingProductTax(row,kind,"shipping"),false);
      assert.equal(pendingProductTax(row,kind+"_return",""),false);
      assert.equal(pendingProductTax({...row,taxBasis:null},kind,""),false);
      assert.equal(pendingProductTax({...row,tax:"588"},kind,""),false);
      assert.equal(reviewedTradeRow(row,new Set(),r=>pendingProductTax(r,kind,"")).tax,"");
    }
  }
  console.log("PASS all purchase and sale entry paths exclude stale calculated tax from totals");
  console.log("PASS quick save identifies stale calculated quantity taxes without reinterpreting entered taxes");
}
{
  const basis={qty:"4",price:"1800",tax:"720"};
  const message=(changes,extra={})=>manualTaxReminder({...basis,...changes,taxBasis:{...basis,...extra}});
  assert.equal(message({}),"");
  assert.equal(message({qty:"7",tax:"1260"}),"");
  assert.equal(message({price:"1650"}),"세액 재확인 · 이전 수량 4 × 단가 1,800원");
  assert.equal(message({qty:"7"},{later:true,sourceDay:"2026-12-26"}),
    "세액 재확인 · 기준 거래일 2026-12-26 · 이전 수량 4 × 단가 1,800원");
  assert.equal(message({},{early:true,price:""}),"세액 재확인 · 품목·수량·단가 입력 전 세액");
  console.log("PASS line VAT review identifies the earlier values without inventing an incomplete basis");
}
{
  const values={qty:"2",price:"500",tax:"100"};
  const source={...values,sourceDay:"2026-12-26"};
  const early=reviewTaxDate(source,"2026-12-25");
  assert.ok(changedTaxBasis({...values,taxBasis:early}));
  assert.equal(source.later,undefined);
  for(const day of ["","2026-12-26","2026-12-27"]){
    const taxBasis=reviewTaxDate(early,day);
    assert.ok(!changedTaxBasis({...values,taxBasis}));
    assert.ok(changedTaxBasis({...values,qty:"3",taxBasis}));
  }
  assert.equal(reviewTaxDate(values,"2026-12-25"),values);
  assert.ok(!changedTaxBasis({...values,tax:"0",taxBasis:early}));
  console.log("PASS historical VAT review follows date without losing independent quantity checks");
}
{
  const key={key:"F4",target:{name:"price"}};
  for(const name of ["qty","price","tax"])assert.ok(amountShortcut({...key,target:{name}}));
  for(const extra of [{key:"F8"},{target:{name:"sku"}},{altKey:true},{ctrlKey:true},{shiftKey:true},
    {isComposing:true},{keyCode:229},{defaultPrevented:true}])assert.ok(!amountShortcut({...key,...extra}));
  console.log("PASS manual amount shortcut only on numeric trade fields");
}
{
  const fields={party:"P",sku:"A",kind:"purchase",costType:"",qty:"2",price:"500",tax:"0"};
  const basis=patch=>manualTaxBasis(Object.fromEntries(Object.entries({...fields,...patch}).map(([k,value])=>[k,{value}])));
  assert.equal(changedTaxBasis({...fields,taxBasis:basis(),qty:"3"}),true);
  assert.equal(changedTaxBasis({...fields,taxBasis:basis(),price:"600"}),true);
  assert.equal(changedTaxBasis({...fields,taxBasis:basis()}),false);
  assert.equal(basis({kind:"sale",tax:"100"}).tax,"100");
  for(const patch of [{tax:""},{price:"0"},{qty:""},{sku:""},{party:""},{costType:"fee"},{kind:"sale_return"}])
    assert.equal(basis(patch),null);
  console.log("PASS explicit manual VAT basis for completed trade quantities and prices only");
  const entered=patch=>enteredTaxBasis(Object.fromEntries(Object.entries({...fields,...patch}).map(([k,value])=>[k,{value}])));
  for(const patch of [{qty:""},{price:""},{price:"0"}]){
    const taxBasis=entered(patch);
    assert.ok(taxBasis.early);
    assert.ok(changedTaxBasis({...fields,taxBasis}));
  }
  assert.ok(entered({sku:"",tax:"100"}).early);
  const copied=patch=>Object.fromEntries(Object.entries({...fields,sku:"",tax:"296",...patch}).map(([k,value])=>[k,{value}]));
  const unassigned=manualTaxBasis(copied(),true);
  assert.deepEqual(unassigned,enteredTaxBasis(copied(),true));
  assert.equal(unassigned.scope,JSON.stringify(["P","purchase","",""]));
  assert.equal(changedTaxBasis({...unassigned,taxBasis:unassigned}),false);
  assert.equal(changedTaxBasis({...unassigned,qty:"3",taxBasis:unassigned}),true);
  assert.notEqual(manualTaxBasis(copied({sku:"A"}),true).scope,unassigned.scope);
  for(const patch of [{price:"0"},{qty:""},{party:""},{kind:"income"},{costType:"shipping"},{costType:"unknown",qty:"1"}])
    assert.equal(manualTaxBasis(copied(patch),true),null);
  console.log("PASS copies without item codes retain a VAT basis while manual entry still waits for the item");
  assert.deepEqual(entered(),basis());
  for(const costType of ["shipping","fee"]){
    const charge={costType,sku:"",qty:"1"};
    const vat=basis(charge);
    assert.equal(vat.scope,JSON.stringify(["P","purchase","",costType]));
    assert.equal(vat.tax,"0");
    assert.deepEqual(entered(charge),vat);
    assert.equal(entered({...charge,price:""}).early,true);
    assert.equal(changedTaxBasis({...fields,qty:"1",price:"600",taxBasis:vat}),true);
    for(const invalid of [{qty:"2"},{sku:"X"},{costType:"unknown"}]){
      assert.equal(entered({...charge,...invalid}),null);
      assert.equal(basis({...charge,...invalid}),null);
    }
  }
  for(const patch of [{party:""},{tax:""},{costType:"fee"},{kind:"sale_return"}])
    assert.equal(entered(patch),null);
  console.log("PASS explicit VAT entered before the trade fields are complete");
}
import {calculatorAmount,calculatorKey,categoryPrefix,categoryPickerRevision,categoryRevisionPlan,entryListError,checkCategories,saveCategory,itemDescription,manualAmounts,reviewAmountCell,slipNumberPaste,manualBatchRoom,matchingDescriptions,linkedDescriptionKind,numberedDescription,paymentBooks,plannedBookChoices,firstPaymentDay,bookCategoryVersion,descriptionSearchTerm} from "../static/erp/ledger.js";
{
  const c={category:"M",id:"v1",name:"영업",kind:"memo",revision:1,retired:false};
  const t={template:"T",revision:1,kind:"sale",name:"배송",body:"문구",retired:false};
  const before={slipCategories:[c],slipDescriptions:[t],partyAutoCategories:{P:"M"},partyInactiveCategories:[]};
  const check=patch=>entryListError(before,{...before,...patch},{automatic:true,numbered:true});
  const updated={...c,id:"v2",revision:2,name:"거래"};
  const more={...c,category:"N",id:"other"};
  const retired={...updated,retired:true};
  assert.equal(check({}),"");
  assert.equal(check({slipCategories:[updated,more],partyAutoCategories:{P:"N"}}),"");
  assert.equal(check({slipCategories:[retired],partyAutoCategories:{},partyInactiveCategories:["P"]}),"");
  assert.equal(check({partyAutoCategories:{}}),"");
  for(const slipCategories of [null,[],[c,c],[{...c,name:"변경"}],[{...updated,id:c.id}],[c,{...more,id:c.id}]])
    assert.match(check({slipCategories}),/거래범주/);
  for(const patch of [{partyAutoCategories:null},{partyAutoCategories:{P:"N"}},{partyInactiveCategories:["P"]},
    {slipCategories:[retired]},{slipCategories:[c,{...more,kind:"budget"}],partyAutoCategories:{P:"N"}}])
    assert.match(check(patch),/자동범주/);
  assert.equal(entryListError(before,{slipCategories:[updated]}),"");
  console.log("PASS entry preflight keeps category versions, party defaults and retired keys consistent");
  const next={...t,revision:2,body:"새 문구"};
  assert.equal(check({slipDescriptions:[next,{...t,template:"new"}]}),"");
  assert.equal(check({slipDescriptions:[{...next,retired:true}]}),"");
  for(const slipDescriptions of [null,[],[t,t],[{...next,kind:"purchase"}],[{...next,revision:1}],
    [{...next,body:" "}],[t,{...t,template:42}],[{...t,keywords:"변경"}],[{...t,revision:0}]])
    assert.match(check({slipDescriptions}),/적요/);
  assert.match(entryListError({...before,slipDescriptions:[next]},before,{numbered:true}),/적요/);
  console.log("PASS numbered descriptions accept new revisions and reject incomplete, stale or ambiguous lists");
}
{
  assert.equal(descriptionSearchTerm(" ? ",true,true,false),"?");
  assert.equal(descriptionSearchTerm("? 택배 ",false,false,false),"택배");
  assert.equal(descriptionSearchTerm("?기존 메모",true,false,false,false),"?기존 메모");
  assert.equal(descriptionSearchTerm("?기존 메모",false,false,false,false),"");
  assert.equal(descriptionSearchTerm("?기존 메모",true,false,false,true),"기존 메모");
  assert.equal(descriptionSearchTerm("팬",true,false,true),"");
  assert.equal(descriptionSearchTerm("팬",true,true,true),"팬");
  assert.equal(descriptionSearchTerm("팬",false,true,true),"");
  assert.equal(descriptionSearchTerm(" 수기 ",true,false,false),"수기");
  console.log("PASS locked memo F12 searches the held value while the lookup button opens the full list");
}
{
  const memo={id:"revision",category:"M",kind:"memo",name:"일반"};
  const items=[{...memo,id:"other",category:"B",kind:"budget"},memo];
  assert.equal(bookCategoryVersion(items,"M"),"revision");
  assert.equal(bookCategoryVersion(items,"B"),"");
  assert.equal(bookCategoryVersion(items,"absent"),"");
  assert.equal(bookCategoryVersion(items,undefined),"");
  assert.equal(bookCategoryVersion([{...memo,retired:true}],"M"),"");
  assert.equal(bookCategoryVersion([...items,{...memo,id:"another"}],"M"),"");
  assert.equal(bookCategoryVersion([...items,{...memo,category:"third"}],"M"),"");
  assert.equal(bookCategoryVersion([{...memo,id:""}],"M"),"");
  console.log("PASS automatic category rejects ambiguous category keys and duplicate revision IDs");
  console.log("PASS automatic category uses active memo ID across revisions and ignores same-name budget categories");
}
{
  const blank={sku:"",qty:"1",price:"",tax:"0",memo:""};
  const full=Array.from({length:10},(_,i)=>({...blank,sku:"sku"+i,price:"700",memo:"팬"}));
  const missing=()=>({willValidate:true,value:"",validity:{valid:false,valueMissing:true}});
  const reference=missing(),planBook=missing(),price=missing();
  const fields=Object.assign([reference,planBook,price],{reference,planBook});
  assert.equal(manualAppendInvalid(fields,false),reference);
  assert.equal(manualAppendInvalid(fields,true),price);
  price.validity.valid=true;
  assert.equal(manualAppendInvalid(fields,true),undefined);
  assert.equal(planBook.validity.valueMissing,true);
  planBook.validity.customError=true;
  assert.equal(manualAppendInvalid(fields,true),planBook);
  planBook.willValidate=false;
  assert.equal(manualAppendInvalid(fields,true),undefined);
  console.log("PASS adding a line defers a missing payment book without bypassing item validation");
  const line={memo:{value:"?검토"},qty:missing(),price:missing(),tax:missing()};
  assert.equal(manualLineBlocker(line),line.memo);
  line.memo.value="?";
  assert.equal(manualLineBlocker(line),line.memo);
  for(const value of ["","반품?","정상"]){
    line.memo.value=value;
    assert.equal(manualLineBlocker(line),undefined);
  }
  for(const name of ["qty","price","tax"]){
    line[name].validity.badInput=true;
    assert.equal(manualLineBlocker(line),line[name]);
    line[name].validity.badInput=false;
  }
  console.log("PASS a pending description search stays on its line, while incomplete numbers remain protected");
  assert.deepEqual(manualBatchRoom([blank],0),{existing:new Set(),replace:true,limit:10});
  assert.deepEqual(manualBatchRoom([full[0],{...blank,tax:""}],1),
    {existing:new Set(["sku0"]),replace:true,limit:9});
  assert.equal(manualBatchRoom(full,3).limit,0);
  assert.equal(manualBatchRoom(full.slice(0,6),1).limit,4);
  assert.equal(manualBatchRoom(full.slice(0,6),1).replace,false);
  for(const change of [{memo:"적요"},{memoLocked:true},{tax:"200"},{qty:"4"},{price:"1500"},{manualStock:"w"}]){
    assert.equal(manualBatchRoom([{...blank,...change}],0),null);
  }
  console.log("PASS bulk item selection caps new rows at ten and preserves partial manual input");
}
import {taxFreeProductIds,singleExemptActions,emptyExemptNotes} from "../static/erp/ledger.js";
{
  const field=value=>({value});
  const f={kind:field("purchase"),party:field("B"),sku:field("PAN"),costType:field(""),
    qty:field("3"),price:field("3000"),tax:{value:"",validity:{badInput:false}}};
  const check=(fields={},note="")=>singleExemptActions({...f,...fields},field(note),new Set(["PAN"]));
  const neither={zero:false,annotate:false};
  assert.deepEqual(check(),{zero:true,annotate:true});
  assert.deepEqual(check({kind:field("sale")},"창고 비고"),{zero:true,annotate:false});
  assert.deepEqual(check({qty:field("")}),{zero:false,annotate:true});
  for(const changed of [{sku:field("LID")},{costType:field("fee")},{party:field("")},
    {kind:field("sale_return")},{tax:{value:"",validity:{badInput:true}}}])
    assert.deepEqual(check(changed),neither);
  f.tax.value="0";
  assert.deepEqual(check(),{zero:false,annotate:true});
  assert.deepEqual(check({},"면세"),neither);
  f.tax.value="100";
  assert.deepEqual(check(),neither);
  console.log("PASS single exempt item edits preserve existing tax and private notes independently");
}
{
  const rows=[{sku:"a",tax:""},{sku:"a",tax:"0"},{sku:"a",tax:"15"},
    {sku:"a",tax:"0",itemNote:"직접 입력"},{sku:"b",tax:"0"},{sku:"a",tax:"-1"}];
  const exempt=new Set(["a"]);
  assert.deepEqual(emptyExemptNotes(rows,exempt),[0,1]);
  assert.deepEqual(emptyExemptNotes(rows,new Set()),[]);
  assert.deepEqual(emptyExemptNotes(rows,exempt,0),[1]);
  console.log("PASS exempt notes only target blank notes without positive or invalid tax");
}
{
  const db={permissions:[],itemProfiles:[{code:"A",tax_free:true},{code:"B",tax_free:false}],
    finance:{products:[{id:"a",code:"A"},{id:"b",code:"B"},{id:"c",code:"C"}]}};
  assert.equal(taxFreeProductIds(db).size,0);
  db.permissions.push("erp_view");
  assert.deepEqual([...taxFreeProductIds(db)],["a"]);
  db.itemProfiles=[];
  assert.equal(taxFreeProductIds(db).size,0);
}
import {lineDiscountLimits} from "../static/erp/ledger.js";
{
  assert.deepEqual(lineDiscountLimits(1000,"3"),{before:3000n,step:3n,min:3n,max:2997n});
  assert.deepEqual(lineDiscountLimits(500000000001,"2"),{before:1000000000002n,step:2n,min:4n,max:999999999998n});
  assert.equal(lineDiscountLimits(1,"3"),null);
  assert.equal(lineDiscountLimits(1000,"0"),null);
  assert.equal(lineDiscountLimits(999999999999,"99999999"),null);
  console.log("PASS fixed line discount range respects unit divisibility and both amount caps");
}
import {blankItemTaxes,manualTaxSourceError} from "../static/erp/ledger.js";
{
  const products=[{id:"a",code:"PAN",name:"팬",unit:"개"},{id:"b",code:"LID",name:"뚜껑",unit:"개"}];
  const db={actor:3,permissions:["erp_finance_view","erp_finance_write","erp_view"],
    parties:[{id:"S",trade_side:"sale"},{id:"B",trade_side:"purchase"}],
    finance:{products},itemProfiles:[{code:"PAN",tax_free:true},{code:"LID",tax_free:false}]};
  const first={index:0,sku:"a"},second={index:2,sku:"b"};
  const check=(fresh,rows=[first,second])=>manualTaxSourceError(db,fresh,"S","sale",rows);
  assert.equal(check(db),"");
  assert.equal(manualTaxSourceError(db,db,"B","purchase",[first]),"");
  assert.match(manualTaxSourceError(db,db,"B","sale",[first]),/거래처/);
  assert.match(check({...db,actor:4}),/사용자/);
  assert.match(check({...db,permissions:["erp_finance_view","erp_finance_write"]}),/권한/);
  assert.match(check({...db,permissions:["erp_finance_view","erp_view"]}),/권한/);
  const changed={...db,itemProfiles:[...db.itemProfiles,{code:"LID",tax_free:true}]};
  assert.match(check(changed),/3번째 품목 · LID .*과세/);
  assert.equal(check(changed,[first]),"");
  assert.match(check({...db,itemProfiles:[]}),/PAN .*과세/);
  assert.match(check({...db,finance:{products:[products[0]]}}),/LID .*품목/);
  assert.match(check({...db,finance:{products:[{...products[0],unit:"상자"},products[1]]}}),/PAN .*단위/);
  assert.equal(check({...db,itemProfiles:db.itemProfiles.map(p=>({...p,purchase_price:4000}))}),"");
  console.log("PASS tax and exempt notes recheck only selected items, tax flags, units, access and party side");
}
{
  const line={sku:"A",qty:"3",price:"105",tax:""};
  const rows=[line,{...line,tax:"0"},{...line,tax:"5"},{...line,sku:"B"},{...line,qty:""},{...line,price:"999999999999"}];
  const exempt=new Set(["B"]);
  assert.deepEqual(blankItemTaxes(rows,exempt,"round"),[{index:0,tax:"32"}]);
  assert.deepEqual(blankItemTaxes(rows,exempt,"truncate"),[{index:0,tax:"31"}]);
  assert.deepEqual(blankItemTaxes(rows,exempt,"round",0),[]);
  assert.deepEqual(blankItemTaxes(rows,exempt,""),[]);
  assert.deepEqual(blankItemTaxes(rows,exempt,"zero"),[{index:3,tax:"0"}]);
  assert.deepEqual(blankItemTaxes(rows,new Set(["A"]),"zero"),[{index:0,tax:"0"}]);
  assert.deepEqual(blankItemTaxes(rows,exempt,"zero",3),[]);
  assert.deepEqual(blankItemTaxes(rows,new Set(),"zero"),[]);
}
console.log("PASS fill only empty eligible line taxes with explicit rounding");
import {adjustedUnitPrice,batchPriceOrigin,discountedLinePrice,ledgerItemAmounts,ledgerReportLine} from "../static/erp/ledger.js";
{
  const ref={label:"매입",price:1500},discount={percent:"10",direction:"subtract"};
  assert.equal(batchPriceOrigin(ref,"1350",discount),"매입 · 1,500원 → 1,350원 (10% 할인)");
  assert.equal(batchPriceOrigin(ref,"1650",{...discount,direction:"add"}),"매입 · 1,500원 → 1,650원 (10% 할증)");
  assert.equal(batchPriceOrigin(ref,"1351",discount),"");
  assert.equal(batchPriceOrigin(ref,"1350"),"");
  assert.equal(batchPriceOrigin(ref,"1500"),"매입");
}
console.log("PASS batch reference provenance requires the original rate and matching rounded price");
{
  const line=(kind,gross,tax,factor=1)=>({kind,gross,tax,factor});
  const totals=ledgerItemAmounts([line("sale",2200,200),line("sale_return",1100,100),
    line("purchase",500,0),line("purchase_return",200,0),line("purchase_return",200,0,-1),
    line("receipt",900,0),line("payment",200,0)]);
  assert.deepEqual(totals.sale,{count:2,net:1000n,tax:100n,gross:1100n});
  assert.deepEqual(totals.purchase,{count:3,net:500n,tax:0n,gross:500n});
  assert.equal(ledgerItemAmounts([line("sale",100,0,-1)]).sale.gross,-100n);
}
{
  assert.deepEqual(discountedLinePrice("990+10","3","300"),{base:1000,result:900,supply:2700});
  for(const discount of ["", "0","1","3000","3001","-3","3.0","3e2"])
    assert.ok(discountedLinePrice("1000","3",discount).error);
  assert.ok(discountedLinePrice("999999999999","99999999","99999999").error);
  assert.ok(discountedLinePrice("100","0","1").error);
}
{
  assert.deepEqual(adjustedUnitPrice("100+5","10"),{result:116,base:105});
  assert.equal(adjustedUnitPrice("105","10","subtract").result,95);
  assert.equal(adjustedUnitPrice("5000","0.01").result,5001);
  assert.equal(adjustedUnitPrice("10000","99.99","subtract").result,1);
  assert.equal(adjustedUnitPrice("1","99.99","subtract").result,undefined);
  assert.ok(adjustedUnitPrice("999999999999","1").error);
  assert.ok(adjustedUnitPrice("1/2","50").error);
  for(const rate of ["100","10.001","-1","1e1","1."])assert.ok(adjustedUnitPrice("100",rate).error);
}
{
  const amount=value=>calculatorAmount(value).result;
  for(const key of ["Enter","="]){
    assert.equal(calculatorKey({key},"1000+50*4"),"equals");
    assert.equal(calculatorKey({key},"1200"),key==="Enter"?"apply":"equals");
    for(const flag of ["repeat","ctrlKey","altKey","metaKey","shiftKey","defaultPrevented","isComposing"])
      assert.equal(calculatorKey({key,[flag]:true},"1200"),"ignore");
    assert.equal(calculatorKey({key,keyCode:229},"1200"),"ignore");
  }
  assert.equal(calculatorKey({key:"Escape"},"1200"),undefined);
  console.log("PASS calculator checks arithmetic before Enter applies and ignores repeated confirmation");
  assert.equal(amount("1200+30×4−160÷2"),1240);
  assert.equal(amount("1,200+3,000×4−160÷2"),13120);
  assert.equal(amount("999,999,999,999"),999999999999);
  for(const value of ["1,00+10","1,2,300","1,000,000,000,000","1,000/3,00","10,,000","1+".repeat(15)+"3".repeat(67)])
    assert.ok(calculatorAmount(value).error);
  const max="10000000000+".repeat(7)+"100000000000";
  assert.equal(max.length,96);
  assert.equal(amount(max),170000000000);
  assert.match(calculatorAmount(max+"+1").error,/96/);
  console.log("PASS calculator checks every grouped operand and rejects long expressions without applying a prefix");
  assert.equal(amount("1000/3*3"),1000);
  assert.equal(amount("1/2+1/2"),1);
  assert.equal(amount("999999999999*999999999999/999999999999"),999999999999);
  assert.equal(amount("8-10+3"),1);
  for(const value of ["0","2-3","1/0","0÷0","1000/3","","12+","1*+3","1e4","1,00","0.5+0.5","2**3",
    "999999999999+1","1+".repeat(16)+"1","alert(1)","1\n2","1234567890123"]){
    assert.ok(calculatorAmount(value).error,value);
  }
  console.log("PASS integer-won calculator retains exact fractions and rejects unsafe or incomplete input");
}
import {previousItemMemo,memoNeedsItemReview,manualMemoReviewAction} from "../static/erp/ledger.js";
{
  const row={memo:"팬 별도 포장",itemMemoBasis:{name:"팬",body:"팬 별도 포장"}};
  assert.equal(memoNeedsItemReview(row,{name:"뚜껑"}),true);
  assert.equal(memoNeedsItemReview(row,{name:"팬"}),false);
  assert.equal(memoNeedsItemReview({...row,memo:"팬과 함께 포장"},{name:"뚜껑"}),false);
  assert.equal(memoNeedsItemReview(row,undefined),false);
  assert.match(manualMemoReviewAction(row,{name:"뚜껑"},1),/data-preview-old-memo="1".*2번 이전 품목명 확인 · 품목 적요 수정/s);
  assert.match(manualMemoReviewAction({...row,memoLocked:true},{name:"뚜껑"},0),/적요 고정 해제 버튼으로 이동/);
  assert.equal(manualMemoReviewAction(row,{name:"팬"},1),"");
  assert.equal(manualMemoReviewAction({...row,memo:"확인"},{name:"뚜껑"},1),"");
  console.log("PASS retained product memos offer correction or focus the lock without changing the memo");
}
assert.equal(previousItemMemo(" 팬 28cm 별도 포장","팬 28cm","뚜껑"),true);
assert.equal(previousItemMemo("팬 28cm","팬","팬 28cm"),false);
assert.equal(previousItemMemo("별도 포장","팬","뚜껑"),false);
assert.equal(itemDescription("   ","",false,"뚜껑"),"뚜껑");
assert.equal(itemDescription("   ","",true,"뚜껑"),null);
{
  assert.equal(itemDescription("",undefined,false," 팬 28cm "),"팬 28cm");
  assert.equal(itemDescription("팬","팬",false,"전용 뚜껑"),"전용 뚜껑");
  assert.equal(itemDescription("팬","팬",false,undefined),"");
  assert.equal(itemDescription("팬","팬",true,"뚜껑"),null);
  assert.equal(itemDescription("팬","",false,"뚜껑"),null);
  assert.equal(itemDescription("별도 적요","팬",false,"뚜껑"),null);
  assert.equal(itemDescription("?검색","",false,"뚜껑"),null);
  assert.equal(itemDescription("","",false," ?검색"),"");
  assert.equal(itemDescription("팬","팬",false,"가".repeat(161)),"");
  assert.equal(itemDescription("","",false,"나".repeat(160)),"나".repeat(160));
  console.log("PASS SKU changes only replace automatic descriptions and skip query text");
}
{
  const active={kind:"purchase",name:"배송A",body:"묶음 출고",retired:false};
  const stopped={...active,retired:true,name:"과거"};
  const other={...active,kind:"sale"};
  const rows=[stopped,other,active];
  assert.deepEqual(matchingDescriptions(rows,"purchase","배송a 묶음"),[active]);
  const tagged={...active,keywords:"합포장 당일"};
  for(const [scope,term] of [["name","배송"],["body","묶음"],["keywords","당일"]]){
    assert.deepEqual(matchingDescriptions([tagged,other,stopped],"purchase",term,false,null,scope),[tagged]);
    assert.deepEqual(matchingDescriptions([tagged],"purchase","1",false,[tagged],scope),[]);
    assert.deepEqual(matchingDescriptions([tagged],"purchase","배송 당일",false,null,scope),[]);
  }
  assert.deepEqual(matchingDescriptions(rows,"purchase","과거",true,null,"name"),[stopped]);
  assert.deepEqual(matchingDescriptions(rows,"purchase","과거",true,null,"body"),[]);
  assert.deepEqual(matchingDescriptions([tagged,other],"purchase","배송a 당일 출고"),[tagged]);
  assert.deepEqual(matchingDescriptions([tagged],"sale","합포장"),[]);
  assert.deepEqual(matchingDescriptions([{...tagged,retired:true}],"purchase","당일"),[]);
  assert.deepEqual(matchingDescriptions(rows,"sale","출고"),[other]);
  assert.deepEqual(matchingDescriptions(rows,"purchase","과거"),[]);
  assert.deepEqual(matchingDescriptions(rows,"purchase","",true),[active,stopped]);
  assert.deepEqual(matchingDescriptions(rows,"purchase_return",""),[]);
  assert.deepEqual(matchingDescriptions(rows,"unknown",""),[]);
  const cash=[{kind:"income",name:"입금",body:"수령"},{kind:"expense",name:"출금",body:"송금"}];
  const shared=[...cash,{...cash[0],retired:true},...rows];
  assert.deepEqual(matchingDescriptions(shared,linkedDescriptionKind("receipt"),""),[cash[0]]);
  assert.deepEqual(matchingDescriptions(shared,linkedDescriptionKind("payment"),""),[cash[1]]);
  assert.deepEqual(matchingDescriptions(shared,linkedDescriptionKind("purchase_refund"),""),[cash[0]]);
  assert.deepEqual(matchingDescriptions(shared,linkedDescriptionKind("sale_refund"),""),[cash[1]]);
  assert.equal(linkedDescriptionKind("purchase_credit"),null);
  console.log("PASS refund descriptions follow cash direction without treating carry credits as cash");
  const returns=["sale_return","purchase_return"].map(kind=>({kind,name:"회수",body:"반품"}));
  const mixed=[...shared,...returns,{...returns[0],retired:true}];
  for(const row of returns)
    assert.deepEqual(matchingDescriptions(mixed,linkedDescriptionKind(row.kind),"회수"),[row]);
  for(const kind of ["income","expense","sale","purchase","sale_credit",null])
    assert.equal(linkedDescriptionKind(kind),null);
  console.log("PASS linked returns use only active descriptions for their own return direction");
  console.log("PASS linked receipt and payment descriptions reference only the corresponding active cash texts");
  assert.equal(rows[0],stopped);
  console.log("PASS explicit description library filters by transaction kind and active state");
}
{
  const entry=(id,category,name,revision=1,retired=false)=>({id,category,name,revision,retired,kind:"memo"});
  const old=[entry("a","1","배송"),entry("b","2","포장"),entry("c","3","기타")];
  const latest=[entry("x","1","운송",2),entry("y","2","포장",2,true),old[2],entry("z","4","배송")];
  const plan=categoryRevisionPlan(old,["b","c","a"],latest);
  assert.deepEqual(plan.ids,["c","x"]);
  assert.match(plan.changes[0],/포장.*사용 중지/);
  assert.match(plan.changes[1],/배송.*운송/);
  assert.deepEqual(categoryRevisionPlan(old,["b"],latest).ids,[]);
  for(const invalid of [null,[],latest.slice(1),latest.slice(0,2),[...latest,old[0]],
      ...[{kind:"budget"},{revision:0},{retired:null},{revision:1},{id:"a"},{id:2}].map(change=>
        [{...latest[0],...change},...latest.slice(1)])])
    assert.equal(categoryRevisionPlan(old,["a"],invalid),null);
  console.log("PASS stale category review preserves order and stable identities without replacing a retired selection by name");
  const fresh=categoryPickerRevision(old,["c","b","a"],old,["a","b"],latest);
  assert.deepEqual(fresh.ids,["c","x"]);
  assert.deepEqual(fresh.selected,["x"]);
  assert.equal(fresh.changes.length,2);
  const again=[entry("new","1","운임",3),...latest.slice(1)];
  const revised=categoryPickerRevision(latest,["z","x"],old,["a","b"],again);
  assert.deepEqual(revised.ids,["z","new"]);
  assert.deepEqual(revised.selected,["new"]);
  assert.equal(categoryPickerRevision(again,[],old,[],latest),null);
  assert.equal(categoryPickerRevision(old,["missing"],old,[],latest),null);
  assert.deepEqual(categoryPickerRevision([],[],[],[],old),{ids:[],selected:[],changes:[]});
  console.log("PASS category refresh keeps checked and restore lists distinct through renames and retirements");
  const reader={actor:1,permissions:["erp_finance_view"],finance:{slipCategories:old}};
  const writer={...reader,permissions:[...reader.permissions,"erp_finance_write"]};
  const load=(user,rows=latest)=>async()=>({...user,finance:{slipCategories:rows}});
  assert.deepEqual(await checkCategories(reader,load(reader),true),{rows:latest});
  assert.deepEqual(await checkCategories(writer,load(writer)),{rows:latest});
  assert.match((await checkCategories(reader,load(reader))).error,/권한/);
  for(const user of [reader,{...writer,actor:2},{...writer,permissions:["erp_finance_write"]}])
    assert.match((await checkCategories(writer,load(user),true)).error,/권한/);
  for(const patch of [{name:"교체"},{note:"변조"},{note:123},{retired:true}]){
    const rows=old.map((row,i)=>i===0?{...row,...patch}:row);
    assert.match((await checkCategories(writer,load(writer,rows))).error,/다시 시도/);
  }
  assert.match((await checkCategories(writer,async()=>{throw Error();})).error,/다시 시도/);
  assert.match((await checkCategories({...writer,finance:{slipCategories:again}},load(writer))).error,/다시 시도/);
  console.log("PASS category management checks permissions, complete revisions and immutable details before replacing rows");
  const data={op:"slip_category",request:"unchanged",kind:"memo",name:"운임",revision:0};
  let calls=0;
  for(const response of [new SyntaxError(),new TypeError(),null,{}, {saved:1},{duplicate:false}]){
    await assert.rejects(saveCategory(async sent=>{
      assert.equal(sent,data);
      calls++;
      if(response instanceof Error)throw response;
      return response;
    },data),/거래범주 저장 결과.*다시 조회/);
  }
  assert.equal(calls,6);
  const conflict=Error("다른 사용자가 범주를 수정했습니다.");
  await assert.rejects(saveCategory(async()=>{throw conflict;},data),e=>e===conflict);
  assert.match(await saveCategory(async()=>({duplicate:true}),data),/이미 저장/);
  assert.match(await saveCategory(async()=>({saved:true}),data),/저장 완료/);
  console.log("PASS category editor requires a positive save acknowledgement without retrying unknown outcomes");
}
{
  const rows=[
    {kind:"sale",name:"택배",body:"묶음 출고"},
    {kind:"sale",name:"가상",body:"중지됨",retired:true},
    {kind:"purchase",name:"구매",body:"매입 전용"},
    {kind:"sale",name:"방문",body:"방문 수령"}
  ];
  const sale=matchingDescriptions(rows,"sale","");
  assert.equal(numberedDescription(" 01 ",sale),"방문 수령");
  assert.equal(numberedDescription("2",sale),"묶음 출고");
  assert.deepEqual(matchingDescriptions(rows,"sale","02",true,sale),[sale[1]]);
  assert.deepEqual(matchingDescriptions(rows,"sale","2"),[]);
  assert.deepEqual(matchingDescriptions(rows,"sale","3",true,sale),[]);
  assert.deepEqual(matchingDescriptions(rows,"purchase","2",false,sale),[]);
  const literal={kind:"sale",name:"2호",body:"표준"};
  assert.deepEqual(matchingDescriptions([...rows,literal],"sale","2",false,sale),[sale[1],literal]);
  const tagged=sale.map(row=>({...row,keywords:"02"}));
  assert.deepEqual(matchingDescriptions([...tagged,{...tagged[0],retired:true}],"sale","02",false,tagged),
    [tagged[1],tagged[0]]);
  assert.equal(numberedDescription("02",tagged),"묶음 출고");
  assert.equal(numberedDescription("1",matchingDescriptions(rows,"purchase","")),"매입 전용");
  assert.equal(numberedDescription("2",rows),undefined);
  for(const text of ["0","-1","3","+2","1e0","1.0","?1","1번","","9".repeat(160)])
    assert.equal(numberedDescription(text,sale),undefined);
  console.log("PASS quick voucher memo numbers use the active, sorted list of one transaction kind");
}
{
  for(const field of ["qty","price","tax"]){
    for(const text of ["2961","2,961","2,961\n","2961\r","2,961\r\n"])
      assert.equal(slipNumberPaste(field,text),"2961");
    for(const text of [null,undefined,"","\n","1,23","1234,567","1,2,3","-4","+4","0.1","1e2","10원","1 000",
        "12\n34","12\t34","12\r\n34","12\n\n","1234567890123","1,000,000,000,000"])
      assert.equal(slipNumberPaste(field,text),null);
  }
  for(const kind of ["cash","total","vat"]){
    assert.equal(reviewAmountCell("3,257\r\n",kind),"3,257");
    assert.equal(reviewAmountCell(" 3257 ",kind),"3257");
    for(const raw of ["3\n257","3\r257","3257\t","3,257\r\n\r\n","2E3","-123","3.25","1,00","12345678901234"," ",null])
      assert.equal(reviewAmountCell(raw,kind),"");
    assert.equal(reviewAmountCell("0",kind),kind==="total"?"":"0");
    const large="1,000,000,000,001";
    assert.equal(reviewAmountCell(large,kind),kind==="cash"?"":large);
  }
  console.log("PASS original references accept 13 digits and cash 12 without merging spreadsheet rows");
  assert.equal(slipNumberPaste("qty","99,999,999"),"99999999");
  assert.equal(slipNumberPaste("qty","100,000,000"),null);
  assert.equal(slipNumberPaste("qty","0"),null);
  assert.equal(slipNumberPaste("price","999,999,999,999"),"999999999999");
  assert.equal(slipNumberPaste("price","0"),null);
  assert.equal(slipNumberPaste("tax","0"),"0");
  assert.equal(slipNumberPaste("reference","1001"),null);
  console.log("PASS manual entry accepts one whole grouped number and never joins spreadsheet rows or columns");
}
{
  assert.deepEqual(manualAmounts("3","","3300",""),{price:1000,supply:3000,tax:300,gross:3300});
  assert.deepEqual(manualAmounts("3","","3,300",""),manualAmounts("3","","3300",""));
  assert.deepEqual(manualAmounts("3","","3,300","zero"),manualAmounts("3","","3300","zero"));
  assert.equal(manualAmounts("1","","999,999,999,999","").gross,999999999999);
  for(const total of ["3300000000000","3,300,000,000,000","3,30","3,,300",",300","33,00","3,300원"])
    assert.ok(manualAmounts("1","",total,"").error);
  console.log("PASS inclusive amount accepts thousands separators and rejects overlong totals without clipping");
  const zeroTax={price:1100,supply:3300,tax:0,gross:3300};
  assert.deepEqual(manualAmounts("3","","3300","zero"),zeroTax);
  assert.deepEqual(manualAmounts("3","1100","","zero"),zeroTax);
  assert.ok(manualAmounts("3","","3301","zero").error);
  assert.ok(manualAmounts("2","500000000000","","zero").error);
  assert.ok(manualAmounts("0","500","","zero").error);
  console.log("PASS explicit zero tax keeps whole-won totals and rejects indivisible prices and overflow");
  const taxBasis={qty:"3",price:"1000",tax:"300"};
  assert.equal(changedTaxBasis({...taxBasis,taxBasis}),false);
  const moved={...taxBasis,scopeChanged:true};
  assert.equal(changedTaxBasis({...taxBasis,taxBasis:moved}),true);
  assert.equal(changedTaxBasis({...taxBasis,taxBasis:moved,price:"2000"}),true);
  assert.equal(changedTaxBasis({...taxBasis,taxBasis:moved,tax:"600"}),false);
  assert.equal(changedTaxBasis({...taxBasis,taxBasis:{...moved,scopeChanged:false}}),false);
  console.log("PASS retained tax stays flagged across scope changes until reviewed");
  assert.equal(changedTaxBasis({...taxBasis,taxBasis,qty:"4"}),true);
  assert.equal(changedTaxBasis({...taxBasis,taxBasis,price:"1100"}),true);
  assert.equal(changedTaxBasis({...taxBasis,taxBasis,qty:"4",tax:"0"}),false);
  assert.equal(changedTaxBasis({...taxBasis,price:"1100"}),false);
  console.log("PASS manual tax review compares only the explicitly calculated line and preserves manual changes");
  assert.deepEqual(manualAmounts("1","0","1000",""),{price:909,supply:909,tax:91,gross:1000});
  assert.deepEqual(manualAmounts("1","","6",""),{price:5,supply:5,tax:1,gross:6});
  assert.deepEqual(manualAmounts("3","335","","round"),{price:335,supply:1005,tax:101,gross:1106});
  assert.deepEqual(manualAmounts("3","335","","truncate"),{price:335,supply:1005,tax:100,gross:1105});
  assert.deepEqual(manualAmounts("1","","999999999999",""),{price:909090909090,supply:909090909090,tax:90909090909,gross:999999999999});
  for(const args of [["0","1","","round"],["1","10","",""],["1","1e2","","round"],["3","","1100",""],
    ["1","","",""],["1","","-1",""],["1","","2.1",""],["1","999999999999","","round"],
    ["100000000","1","","round"],["99999999","999999999999","","truncate"]]){
    assert.ok(manualAmounts(...args).error);
  }
  console.log("PASS explicit whole-won line calculation, inclusive total and indivisible quantity");
}
{
  const memo={kind:"memo",name:"택배",id:"m"},budget={kind:"budget",name:"택배",id:"b"};
  const more={...memo,name:"택배비",id:"m2"},other={...budget,name:"택배비",id:"b2"};
  const items=[budget,memo,{...more,retired:true}];
  assert.equal(categoryPrefix(items," 택 "),memo);
  assert.equal(categoryPrefix(items,"택배"),memo);
  assert.equal(categoryPrefix([budget,memo,more],"택배"),budget);
  assert.equal(categoryPrefix([budget,memo,more,other],"택배"),null);
  assert.equal(categoryPrefix([memo,more],"택배"),null);
  assert.equal(categoryPrefix(items,"배"),null);
  assert.equal(categoryPrefix(items,"택배비"),null);
  assert.equal(categoryPrefix([budget],"  "),null);
  assert.equal(categoryPrefix([budget],"택"),budget);
  console.log("PASS voucher category prefix uses one active memo first, then one budget");
}
import {paymentBookOptions,paymentBookIssue,paymentBookReset,plannedBookLookup} from "../static/erp/ledger.js";
{
  for(const planBook of ["","B1"]){
    const values={kind:"sale",party:"P1",date:"2026-12-01",paymentMethod:"cash",planBook,memo:"note"};
    const fields=Object.fromEntries(Object.entries(values).map(([key,value])=>[key,{value}]));
    fields.date.validity={valid:true};
    const current=plannedBookLookup(fields);
    fields.memo.value="changed";
    assert.equal(current(),true);
    for(const key of ["kind","party","date","paymentMethod","planBook"]){
      fields[key].value="other";
      assert.equal(current(),false,key);
      fields[key].value=values[key];
    }
    for(const key of ["planBook","paymentMethod"]){
      fields[key].disabled=true;
      assert.equal(current(),false,key);
      fields[key].disabled=false;
    }
    fields.date.validity.valid=false;
    assert.equal(current(),false);
  }
  console.log("PASS payment selection and clearing require the same trade context and current book");
}
{
  const books=[{id:"a",feed:"linked",opening_date:"2026-01-05"},{id:"b",feed:"linked",opening_date:"2026-01-02"}];
  assert.equal(paymentBookIssue([],"credit","2026-01-01"),null);
  assert.match(paymentBookIssue([],"bank","2026-01-01").message,/장부 추가/);
  assert.equal(paymentBookIssue(books,"cash","2026-01-01").target,"paymentMethod");
  assert.match(paymentBookIssue(books,"cash","2026-01-01").message,/현금/);
  assert.equal(paymentBookIssue(books,"bank","2026-01-01").target,"date");
  assert.match(paymentBookIssue(books,"bank","2026-01-01").message,/2026-01-02/);
  assert.equal(paymentBookIssue(books,"bank","2026-01-02"),null);
  console.log("PASS payment recovery distinguishes missing book, incompatible method and opening day");
  const selected={name:"사내장부",profile:{book_no:712},opening_date:"2026-12-02"};
  assert.match(paymentBookReset(selected,"2026-12-01"),/사내장부 · 712.*기초일 2026-12-02.*선택을 해제/);
  for(const day of ["","2026-12-02","2026-12-03"])assert.equal(paymentBookReset(selected,day),"");
  assert.equal(paymentBookReset(null,"2026-12-01"),"");
  console.log("PASS a payment book cleared by an early date identifies the affected book and opening day");
}
{
  const books=[{id:"a",name:"현금"},{id:"b",name:"통장",profile:{book_no:2}}];
  const primary={sale:"b",purchase:"a"};
  assert.deepEqual(paymentBookOptions(books,primary,"sale"),[["a","현금"],["b","통장 · 2 · 주결제 장부"]]);
  assert.deepEqual(paymentBookOptions(books,primary,"purchase"),[["a","현금 · 주결제 장부"],["b","통장 · 2"]]);
  assert.deepEqual(paymentBookOptions(books.slice(0,1),primary,"sale"),[["a","현금"]]);
  assert.deepEqual(paymentBookOptions(books,primary,null),[["a","현금"],["b","통장 · 2"]]);
  console.log("PASS primary payment marker follows party and eligible books without changing order");
}
{
  const valid={id:"v",opening_date:"2026-02-28"};
  const duplicate={id:"d",opening_date:"2026-01-01"};
  const invalid=[duplicate,{...duplicate,feed:"linked",opening_date:"2027-01-01"},
    {id:"empty",opening_date:""},{id:"bad",opening_date:"2026-02-29"},{opening_date:"2026-02-01"},
    {...valid,id:" v "},{...valid,id:""},{id:"unknown"}];
  for(const method of ["bank","cash"]){
    for(const rows of [invalid,[...invalid].reverse()]){
      assert.deepEqual(paymentBooks(rows,method,""),[]);
      assert.deepEqual(paymentBooks([...rows,valid],method,"2026-03-01"),[valid]);
      assert.equal(firstPaymentDay([valid,...rows],method),"2026-02-28");
      assert.match(paymentBookIssue(rows,method,"2026-03-01").message,/다시 조회/);
      assert.equal(paymentBookIssue([valid,...rows],method,"2026-02-27").target,"date");
      assert.equal(paymentBookIssue([valid,...rows],method,"2026-02-28"),null);
    }
  }
  console.log("PASS payment choices reject duplicate IDs before method and date filters and skip invalid opening days");
}
{
  const plain={id:"a",opening_date:"2026-01-01"},bank={...plain,id:"b",feed:"linked"};
  const books=[plain,bank,{...plain,id:"c",opening_date:"2026-01-02"}];
  assert.deepEqual(paymentBooks(books,"credit","2026-01-01"),[]);
  assert.deepEqual(paymentBooks(books,"cash","2026-01-01"),[plain]);
  assert.deepEqual(paymentBooks(books,"bank","2026-01-01"),[plain,bank]);
  assert.deepEqual(paymentBooks(books,"bank","2025-12-31"),[]);
  for(const day of ["","2026-02-30","2026-0","invalid"]){
    assert.deepEqual(plannedBookChoices(books,"bank",day,""),[]);
    assert.deepEqual(plannedBookChoices(books,"bank",day,plain.id),[plain]);
  }
  assert.deepEqual(plannedBookChoices(books,"bank","",bank.id),[bank]);
  assert.deepEqual(plannedBookChoices(books,"bank","","unknown"),[]);
  assert.deepEqual(plannedBookChoices(books,"cash","",bank.id),[]);
  assert.deepEqual(plannedBookChoices([...books,plain],"bank","",plain.id),[]);
  assert.deepEqual(plannedBookChoices(books,"bank","2025-12-31",bank.id),[]);
  assert.deepEqual(plannedBookChoices(books,"bank","2026-01-01",bank.id),[plain,bank]);
  assert.deepEqual(plannedBookChoices(books,"bank","2026-01-02",bank.id),books);
  console.log("PASS planned book lookup preserves only the selected eligible identity during date entry");
  const earlier={...bank,id:"earlier",opening_date:"2025-12-01"};
  assert.equal(firstPaymentDay([...books,earlier],"bank"),"2025-12-01");
  assert.equal(firstPaymentDay([earlier,...books],"cash"),"2026-01-01");
  assert.equal(firstPaymentDay([bank],"cash"),"");
  assert.equal(firstPaymentDay([],"bank"),"");
  console.log("PASS earliest eligible payment date respects method, missing books and unsorted rows");
  const sale={kind:"sale",payment_plan:{method:"cash",book:"a"},remaining:3300,state:"posted"};
  assert.equal(plannedTrade(sale),true);
  assert.equal(plannedTrade({...sale,kind:"purchase",payment_plan:{method:"bank",book:"b"}}),true);
  for(const patch of [{kind:"receipt"},{payment_plan:null},{remaining:0},{factor:-1},{reversal_id:"r"},
    {manual_group:"g"},{state:"draft"},{movement_id:"m"},{balju_line:"b"},{balju_link:"l"}]){
    assert.equal(plannedTrade({...sale,...patch}),false);
  }
  assert.equal(plannedTrade(null),false);
  console.log("PASS settlement book availability and single planned trade eligibility");
}
import {slipLineTable,slipQuantities,slipColumns,slipPrintTitle,slipWindowDetail,singlePrintItem,itemSearchOptions,slipLimitKey,slipSelection,resumeSlip,slipPeriodError,manualPrintRows,settlementPrintRows,statementVoucherRows,voucherDetails,voucherNumber,printedVoucherNumber,
  voucherListRows,rowLines,rowContains,journalCounterpart,listMemo} from "../static/erp/desktop.js";
{
  const a={id:"a",manual_group:"a",manual_count:2,voucher_ref:"S-10",reference:"S-10",party_id:"s",
    voucher_line:"1",voucher_count:2,serial:10,kind:"sale",state:"posted",factor:1,sku_id:"sku-a",
    effective_on:"2026-02-01",trade_date:"2026-02-01",gross:3960,tax:360,ar:3960,ar_balance:"4960",memo:"팬"};
  const b={...a,id:"b",sku_id:"sku-b",manual_count:null,reference:"S-10-02",voucher_line:"2",
    serial:11,gross:1650,tax:150,ar:1650,ar_balance:"6610",memo:"뚜껑"};
  const other={...a,id:"other",manual_group:null,voucher_ref:null,serial:12};
  const source=[b,a,other];
  const grouped=voucherListRows(source,true);
  assert.equal(grouped.length,2);
  const [row]=grouped;
  assert.deepEqual([row.gross,row.tax,row.ar,row.ar_balance],[5610,510,5610,"6610"]);
  assert.equal(voucherNumber(row),"S-10");
  assert.match(listMemo(row).memo,/팬\n2\. 뚜껑/);
  const selectedMemo=slipMemoLines(listMemo(row),b);
  assert.deepEqual(selectedMemo.map(e=>[e.reference,e.memo,e.current]),[["S-10","팬",false],["S-10-02","뚜껑",true]]);
  assert.ok(slipMemoLines(listMemo(row),{...b,factor:-1}).every(e=>!e.current));
  assert.match(slipMemoCell(listMemo(row),row.memo),/data-slip-memo/);
  assert.equal(slipMemoCell(b),"뚜껑");
  const payment={...row,settlement_group:"a",displayLines:[{...a,memo:"수금"},{...b,memo:"수금 2"}]};
  assert.deepEqual(slipMemoLines(listMemo(payment),b).map(e=>e.memo),["수금","수금 2"]);
  assert.match(slipMemoCell(listMemo(payment),""),/전체 적요/);
  console.log("PASS grouped voucher memos keep original references and highlight only the selected signed line");
  assert.ok(rowContains(row,"b",1)&&!rowContains(row,"b",-1));
  const cancelled={...b,reversed_on:"2026-02-02"},undo={...cancelled,factor:-1};
  assert.equal(journalCounterpart([row,undo],cancelled),1);
  assert.equal(journalCounterpart([row,undo],undo),0);
  assert.equal(journalCounterpart([row,{...undo,id:"other"}],cancelled),-1);
  assert.equal(journalCounterpart([row,undo],b),-1);
  assert.equal(journalCounterpart([],null),-1);
  assert.deepEqual(grouped.flatMap(rowLines),[a,b,other]);
  assert.equal(source[0],b);
  assert.equal(a.gross,3960);
  assert.equal(voucherListRows([b,other,a],true).length,3);
  assert.equal(voucherListRows([b,other,a]).length,2);
  assert.deepEqual(voucherListRows([b]),[b]);
  for(const invalid of [{party_id:"s2"},{kind:"purchase"},{balju_line:"line"},
    {movement_id:"m"},{balju_link:"link"},{voucher_line:"1"},{manual_group:null},
    {effective_on:"2026-02-02"},{factor:-1},{state:"draft"},{reversal_id:"undo"},{id:"a"}]){
    assert.equal(voucherListRows([a,{...b,...invalid}]).length,2);
  }
  const undone=[a,b].map((r,i)=>({...r,reversal_id:"u"+i,reversed_on:"2026-02-03"}));
  const history=[...undone,...undone.map(r=>({...r,factor:-1,ar:-r.ar,effective_on:r.reversed_on}))];
  assert.deepEqual(voucherListRows(history).map(e=>e.ar),[5610,-5610]);
  const matchSecond=journalLineMatcher("전표번호:S-10 전표행:2",new Map(),new Map(),()=>[]);
  for(const [query,ids] of [["전표행번호:S-10-02",["b"]],["전표행번호:S-10-0",[]],
    ["전표행번호:s-10-02",[]],["전표행번호:S-10-02 전표행:1",[]],["전표행번호:",[]]]){
    assert.deepEqual([a,b].filter(journalLineMatcher(query,new Map(),new Map(),()=>[])).map(r=>r.id),ids);
  }
  assert.deepEqual(voucherListRows(history).flatMap(rowLines).filter(matchSecond).map(e=>[e.id,e.factor]),
    [["b",1],["b",-1]]);
  const drafts=[a,b].map(e=>({...e,factor:undefined,state:"draft"}));
  assert.ok(rowContains(voucherListRows(drafts)[0],"b",undefined));
  console.log("PASS grouped voucher totals, balances, drafts, reversals, detached and linked trade rows");
  const first={id:"r1",serial:25,kind:"receipt",party_id:"s",target_id:"a",settlement_group:"r1",
    settlement_count:2,gross:3960,cash:3960,ar:-3960,book_id:"cash",book_balance:"3960",factor:1,state:"posted"};
  const second={...first,id:"r2",target_id:"b",serial:26,settlement_count:null,gross:1650,cash:1650,ar:-1650,book_balance:"5610"};
  const [cash]=voucherListRows([second,first],true);
  assert.deepEqual([cash.cash,cash.ar,cash.book_balance],[5610,-5610,"5610"]);
  assert.deepEqual(settlementPrintRows(cash,second),[first,second]);
  assert.deepEqual(settlementPrintRows(cash,{...second}),[]);
  assert.deepEqual(settlementPrintRows(second,second),[]);
  for(const change of [{party_id:"other"},{factor:-1},{balju_order:"SO-2"},{booking_batch:"batch"},{target_id:"b"}])
    assert.deepEqual(settlementPrintRows({displayLines:[{...first,...change},second]},second),[]);
  console.log("PASS settlement print only expands validated visible allocations");
  for(const invalid of [{target_id:"a"},{book_id:"other"},{bank_ref:"BANK"},{receipt_group:"g"},{kind:"payment"}])
    assert.equal(voucherListRows([first,{...second,...invalid}]).length,2);
  assert.equal(voucherListRows([{...first,settlement_count:3},second]).length,2);
  console.log("PASS full cash allocation grouping excludes bank, duplicate, incomplete and mixed payments");
}
{
  const a={id:"h",serial:3,manual_count:2,manual_group:"h",kind:"sale",state:"posted",factor:1,
    party_id:"P",trade_date:"2026-12-24",sku_id:"pan",reference:"S-1"};
  const b={...a,id:"b",manual_count:null,serial:7,sku_id:"lid",reference:"S-1-02"};
  const first={...a,voucher_ref:"V1",voucher_count:2,voucher_line:"1"};
  const last={...b,voucher_ref:"V1",voucher_count:2,voucher_line:"2"};
  const copy=(rows,entries=rows)=>statementCopySource({parties:[{id:"P",trade_side:"sale"}],
    finance:{entries,products:[{id:"pan"},{id:"lid"}]}},rows);
  assert.deepEqual(copy([last,first]),[first,last]);
  assert.equal(copy([first],[first,last]),null);
  assert.equal(copy([first,first]),null);
  assert.equal(copy([a,b]),null);
  for(const bad of [{state:"draft"},{reversal_id:"r"},{manual_group:"g"},{voucher_line:"1"},{voucher_ref:"other"},
      {party_id:"Q"},{sku_id:"missing"},{balju_line:"line"},{balju_link:"linked"},{balju_order:"order"},
      {movement_id:"m"},{cost_type:"fee"},{bank_ref:"bank"}])
    assert.equal(copy([first,{...last,...bad}]),null);
  for(const state of ["draft","posted"])
    assert.equal(copy([first,last],[first,last,{kind:"sale_return",target_id:"b",state}]),null);
  console.log("PASS statement copy requires exactly one complete unlinked sale voucher in original line order");
  const snapshot={actor:7,permissions:["erp_finance_view","erp_finance_write"],parties:[{id:"P",trade_side:"sale"}],
    finance:{entries:[first,last],products:[{id:"pan"},{id:"lid",code:"L",unit:"개"}]}};
  const verify=(entries,fields={})=>statementCopyError(snapshot,{...snapshot,finance:{...snapshot.finance,entries},...fields},[first,last]);
  assert.equal(verify([last,first]),"");
  const originals=[first,last].map(line=>({...line,price:2000,quantity:1,gross:2200,tax:200,credit_amount:0}));
  const register={...snapshot,asOf:"2026-12-28T08:00:00+09:00",finance:{...snapshot.finance,entries:originals,closedPeriods:[],
    activity:originals.map(({id})=>({id,factor:1}))}};
  const partial={op:"draft",kind:"sale",date:"2026-12-28",party:"P",sku:"pan",qty:2,price:3000,tax:600,
    statementSources:[first.id,last.id]};
  const verifyDraft=prepareDraftTermsCheck(register,partial,null);
  const refreshed=patch=>({...register,finance:{...register.finance,...patch}});
  assert.equal(verifyDraft(register),"");
  assert.match(verifyDraft({...register,asOf:null}),/서버 기준일/);
  assert.match(verifyDraft({...register,asOf:"2026-12-27T14:59:59Z"}),/2026-12-27/);
  for(const parties of [null,[null],[]])assert.match(verifyDraft({...register,parties}),/원전표|매출처/);
  assert.match(verifyDraft(refreshed({entries:[...originals,null]})),/원전표|식별자/);
  assert.match(verifyDraft(refreshed({products:[{id:"pan"},{id:"lid",code:"L",unit:"박스"}]})),/단위/);
  assert.match(verifyDraft(refreshed({entries:[originals[0]]})),/찾지 못/);
  assert.match(verifyDraft(refreshed({entries:[...originals,{id:"r",kind:"sale_return",state:"draft",target_id:last.id}]})),/반입/);
  for(const ids of [[last.id,first.id],[first.id,first.id],[first.id],[],["missing"]])
    assert.match(prepareDraftTermsCheck(register,{...partial,statementSources:ids},null)(register),/원전표/);
  console.log("PASS statement drafts recheck every selected source even after removing lines in the editor");
  const s={id:"S",trade_side:"sale",name:"예시",code:"S1"},p={id:"P",trade_side:"purchase",name:"예시",code:"P1"};
  const copyParties=(fresh,side="sale")=>copyTradeParties([s,p],fresh,side);
  assert.deepEqual(copyParties([p,{...s}]),[s]);
  assert.deepEqual(copyParties([s,p],"purchase"),[p]);
  for(const list of [[{...s,code:"S2"}],[{...s,name:"변경"}],[{...s,trade_side:"purchase"}],[s,s],
      [s,{...s,id:"X"}],[],[p]])assert.deepEqual(copyParties(list),[]);
  assert.match(verify([last,first],{parties:[{...snapshot.parties[0],code:"changed"}]}),/매출처/);
  console.log("PASS statement copy and party lookup reject changed or duplicate party identities");
  const returned={kind:"sale_return",target_id:last.id,state:"posted"};
  for(const state of ["draft","posted"])assert.match(verify([first,last,{...returned,state}]),/반입/);
  assert.equal(verify([first,last,{...returned,reversal_id:"void"}]),"");
  assert.match(verify([first]),/찾지 못/);
  assert.match(verify([first,{...last,balju_order:"order"}]),/발주모아/);
  assert.match(verify([first,{...last,voucher_count:3}]),/변경/);
  assert.match(verify([first,{...last,party_code:"P2"}]),/변경/);
  assert.match(verify([first,last],{actor:8}),/사용자/);
  assert.match(verify([first,last],{finance:{entries:[first,last],products:[{id:"pan"},{id:"lid",code:"L",unit:"박스"}]}}),/품목 정보/);
  console.log("PASS statement copy rechecks all source lines, sales identity, current products and return status");
  assert.deepEqual(manualPrintRows([b,{...b,manual_group:null,id:"unrelated"},a],b),[a,b]);
  for(const bad of [{state:"draft"},{factor:-1},{party_id:"Q"},{trade_date:"2026-12-23"},
    {kind:"sale_return"},{balju_link:"x"},{movement_id:"m"},{balju_line:"bm"},{reversal_id:"r"},{id:"h"}])
    assert.deepEqual(manualPrintRows([a,{...b,...bad}],a),[]);
  assert.deepEqual(manualPrintRows([a],a),[]);
  assert.deepEqual(manualPrintRows([a,b],null),[]);
  assert.deepEqual(manualPrintRows([a,b,{...b,factor:-1}],a),[]);
  assert.deepEqual(manualPrintRows([last,first],last),[first,last]);
  for(const bad of [{voucher_ref:"V2"},{voucher_line:2},{voucher_count:3},{voucher_ref:null},{balju_order:"BM-1"}])
    assert.deepEqual(manualPrintRows([{...first,...bad},last],last),[]);
  assert.deepEqual(manualPrintRows([first,b],b),[]);
  const back={kind:"sale_return",id:"ret",target_id:last.id,sku_id:last.sku_id,party_id:"P",
    trade_date:"2026-12-25",state:"posted",factor:1};
  const source=[back,last,first];
  assert.deepEqual(statementVoucherRows(source,back),[first,last]);
  assert.deepEqual(statementVoucherRows(source,last),[first,last]);
  for(const bad of [{target_id:"missing"},{sku_id:"pan"},{party_id:"Q"},{state:"draft"},{factor:-1},
      {reversal_id:"r"},{movement_id:"m"},{balju_order:"BM"},{balju_line:"L"},{balju_link:"x"}])
    assert.deepEqual(statementVoucherRows(source,{...back,...bad}),[]);
  assert.deepEqual(statementVoucherRows([last],back),[]);
  console.log("PASS return statement resolves only the complete matching original manual sales voucher");
  console.log("PASS whole voucher printing rejects mixed references, duplicate positions and linked orders");
  console.log("PASS manual sibling print preserves saved order and excludes partial, reversed and linked groups");
}
{
  const row=Object.freeze({note:"검수",line_ref:"P1",party_code:"S-1"});
  const stock=Object.freeze({code:"A-028",unit:"개",actual:13});
  const profile=Object.freeze({specification:"28cm × 2",purchase_price:1200,alias:"팬"});
  assert.deepEqual(movementFields.map(field=>field.read(row,stock,profile)),["검수","28cm × 2","개","A-028"]);
  assert.equal(movementField("specification").read(row,stock,{}),"");
  assert.equal(movementField("purchase_price").read(row,stock,profile),"검수");
  assert.equal(movementField(null).key,"note");
  console.log("PASS movement display offers only the selected stock field and never infers missing specifications");
}
{
  const move={operation:"post",entry_id:"A",action_id:"posted",stock_id:"W"};
  const entry={id:"A",decision_id:"posted",manual_stock_id:"W",state:"posted",tax:500};
  const db={finance:{entries:[entry]},permissions:["erp_finance_view"]};
  assert.equal(movementMeasure(db,"actual").read(move,{actual:0}),0);
  assert.equal(movementMeasure(db,"purchase_price"),null);
  assert.equal(movementMeasure({...db,permissions:["erp_view"]},"tax"),null);
  assert.equal(movementMeasure({...db,finance:null},"tax"),null);
  const tax=movementMeasure(db,"tax");
  assert.equal(tax.read(move),500);
  for(const invalid of [{operation:"reverse"},{action_id:"other"},{stock_id:"X"},{entry_id:"B"}])
    assert.equal(tax.read({...move,...invalid}),"");
  for(const invalid of [{state:"draft"},{reversal_id:"cancelled"},{manual_stock_id:null}]){
    const finance={entries:[{...entry,...invalid}]};
    assert.equal(movementMeasure({...db,finance},"tax").read(move),"");
  }
  const finance={entries:[{...entry,tax:0}]};
  assert.equal(movementMeasure({...db,finance},"tax").read(move),0);
  const journal={entries:[{...entry,price:1600},{...entry,id:"B",decision_id:"B1",price:0},
    {...entry,id:"C",decision_id:"C1",price:150},{...entry,id:"D",decision_id:"D1",price:10,reversal_id:"void"}]};
  const source={...db,finance:journal};
  const list=[{...move,operation:"ship"},move,...["B","C","D"].map(id=>({...move,entry_id:id,action_id:id+"1"}))];
  const price=movementMeasure(source,"priceAsc");
  assert.deepEqual([...list].sort(price.compare).map(price.read),[0,150,1600,"",""]);
  assert.deepEqual(list.map(movementMeasure(source,"price").read),["",1600,0,150,""]);
  const desc=movementMeasure(source,"priceDesc");
  assert.equal(price.sort,"ascending");
  assert.equal(desc.sort,"descending");
  assert.equal(movementMeasure(source,"price").sort,null);
  assert.deepEqual([...list].sort(desc.compare).map(desc.read),[1600,150,0,"",""]);
  assert.equal(desc.compare(move,{...move}),0);
  assert.equal(desc.compare(list[0],list[4]),0);
  const fields=movementSortFields("note","priceDesc");
  const rows=[{quantity:12,delta:-12,party:"상사10",note:"",created_at:"2026-12-02T00:30:00+09:00"},
    {quantity:2,delta:0,party:"상사2",note:"나",created_at:"2026-12-01T17:00:00Z"},
    {quantity:2,delta:2,party:"",note:"가",created_at:"2026-11-03T10:00:00Z"}];
  for(const [key,indices] of [["qtyAsc",[1,2,0]],["qtyDesc",[0,1,2]],["partyAsc",[1,0,2]],
    ["directionAsc",[2,0,1]],["directionDesc",[0,2,1]],["partyDesc",[0,1,2]],["noteDesc",[1,2,0]],["timeDesc",[1,0,2]]]){
    assert.deepEqual([...rows].sort(movementSort(fields,key).compare),indices.map(i=>rows[i]));
  }
  const sameParty=[{party:"동일",party_code:"S1"},{party:"동일",party_code:"P1"}];
  assert.deepEqual([...sameParty].sort(movementSort(fields,"partyAsc").compare),[sameParty[1],sameParty[0]]);
  assert.equal(movementSort(fields,"priceDesc",desc).compare,desc.compare);
  assert.equal(movementSort(fields,"priceDesc",price),null);
  assert.equal(movementSort(movementSortFields("code","tax"),"noteAsc"),null);
  assert.equal(movementSort(movementSortFields("code","tax"),"priceDesc",desc),null);
  for(const key of ["price","priceAsc","priceDesc"]){
    assert.equal(movementMeasure({...source,permissions:["erp_view"]},key),null);
    assert.equal(movementMeasure({...source,finance:null},key),null);
    for(const invalid of [{operation:"reverse"},{action_id:"other"},{stock_id:"X"},{entry_id:null}])
      assert.equal(movementMeasure(source,key).read({...move,...invalid}),"");
  }
  console.log("PASS stock prices use only linked postings and keep blanks after a true zero");
  console.log("PASS movement tax requires finance view and a matching active manual posting, preserving a true zero");
}
{
  const range={from:"2026-12-20",to:"2026-12-23",order:"desc",display:"alias"};
  const query=Object.freeze({...range,scope:"out",warehouse:"본창고",note:"매출",code:"A",party:"S-1"});
  const all={...range,scope:"all",warehouse:"",note:""};
  assert.deepEqual(movementScope(query,"party","P-1"),{...all,party:"P-1",code:""});
  assert.deepEqual(movementScope(query,"code","A"),{...all,party:"",code:"A"});
  assert.equal(movementScope(query,"party",""),null);
  assert.equal(movementScope(query,"note","매출"),null);
  console.log("PASS movement links preserve period and order, and isolate exact party or SKU");
  const rows=[["2026-12-23 23:59:59"],["2026-12-23 23:59:59"],["2026-12-20 00:00:00"]];
  const select=(from,to)=>movementPrintRows(query,rows,from,to);
  assert.deepEqual(select(range.from,range.to),rows);
  assert.deepEqual(select(range.to,range.to),rows.slice(0,2));
  assert.equal(select(range.to,range.to)[1],rows[1]);
  assert.deepEqual(select("2026-12-21","2026-12-22"),[]);
  assert.equal(select(range.to,range.from),null);
  assert.equal(select("2026-12-19",range.to),null);
  assert.equal(select(range.from,"2026-12-24"),null);
  assert.equal(select(range.from,""),null);
  console.log("PASS movement print period includes both Korea date boundaries without modifying results");
}
{
  const defaults={count:"10",limit:"10",direction:null};
  assert.deepEqual(itemSearchOptions(null),defaults);
  for(const limit of ["0","09","10000","1e3","-40","21.5"])
    assert.deepEqual(itemSearchOptions({count:"unknown",limit,direction:"other"}),defaults);
  const valid={count:"custom",limit:"9999",direction:"out"};
  assert.deepEqual(itemSearchOptions({...valid,code:"P-1",memo:"내역",ref:"B"}),valid);
  assert.deepEqual(itemSearchOptions({count:"0",direction:""}),{...defaults,count:"0",direction:""});
  for(const direction of ["sale","purchase"]){
    assert.equal(itemSearchOptions({direction},true).direction,direction);
    assert.equal(itemSearchOptions({direction}).direction,null);
  }
  assert.equal(itemSearchOptions({direction:"credit"},true).direction,null);
  console.log("PASS item search preferences allow only valid count and opt-in directions");
}
{
  assert.equal(slipLimitKey({key:"Enter"}),"apply");
  assert.equal(slipLimitKey({key:"Enter",repeat:true}),"keep");
  assert.equal(slipLimitKey({key:"ArrowUp",repeat:true}),"more");
  assert.equal(slipLimitKey({key:"ArrowDown"}),"less");
  for(const key of ["Enter","ArrowUp","ArrowDown"]){
    for(const flag of ["isComposing","defaultPrevented","altKey","ctrlKey","shiftKey","metaKey"])
      assert.equal(slipLimitKey({key,[flag]:true}),undefined);
    assert.equal(slipLimitKey({key,keyCode:229}),undefined);
    assert.equal(slipLimitKey({key,getModifierState:k=>k==="AltGraph"}),undefined);
  }
  for(const key of ["Tab","Escape","1"])assert.equal(slipLimitKey({key}),undefined);
  console.log("PASS slip result limit handles Enter and stepping without taking over modified or composing keys");
}
{
  const date=(value="",badInput=false)=>({value,validity:{badInput}});
  const day=date("2026-12-23"),next=date("2026-12-24");
  for(const [from,to] of [[date(),date()],[day,date()],[date(),day],[day,day],[day,next]])
    assert.equal(slipPeriodError(from,to),undefined);
  assert.equal(slipPeriodError(next,day).field,"to");
  assert.equal(slipPeriodError(date("",true),day).field,"from");
  assert.equal(slipPeriodError(day,date("",true)).field,"to");
  assert.equal(slipPeriodError(date("10000-01-01"),date()).field,"from");
  assert.equal(slipPeriodError(date(),day,day.value),undefined);
  assert.equal(slipPeriodError(day,date(),day.value),undefined);
  assert.equal(slipPeriodError(next,day,day.value).field,"from");
  assert.equal(slipPeriodError(day,next,day.value).field,"to");
  assert.match(slipPeriodError(date(),next,day.value).message,/인쇄 단가 기준일 2026-12-23/);
  assert.equal(slipPeriodError(day,next,""),undefined);
  console.log("PASS F8 price date bounds apply only to a scoped history");
  console.log("PASS voucher search distinguishes open-ended, unfinished and reversed dates");
}
{
  const sale={direction:"out"},purchase={direction:"in"};
  for(const rows of [[],[purchase]]){
    assert.equal(slipSelection(sale,"in",rows).reason,"direction");
    assert.equal(slipSelection(null,"in",rows).reason,undefined);
  }
  assert.equal(slipSelection(sale,"",[purchase]).reason,"limit");
  assert.equal(slipSelection(sale,"out",[{direction:"out"}]).reason,"limit");
  assert.deepEqual(slipSelection(sale,"out",[{direction:"out"},sale]),{index:1});
  assert.equal(slipSelection(sale,"",[]).reason,undefined);
  console.log("PASS hidden voucher reason reflects active direction after count or sort changes");
  const original={id:71,ref:"SETTLE-1",direction:"credit",factor:1};
  const reversal={...original,factor:-1};
  for(const [selected,other] of [[original,reversal],[reversal,original]]){
    assert.deepEqual(slipSelection(selected,"credit",[other,selected]),{index:1});
    assert.equal(slipSelection(selected,"",[other]).index,-1);
    assert.deepEqual(slipSelection(selected,"",[selected,other]),{index:0});
  }
  const recent={...original,id:72};
  const retained=resumeSlip([recent,original,reversal],{id:71,factor:-1});
  assert.equal(slipSelection(retained,"",[recent]).reason,"limit");
  assert.equal(slipSelection(retained,"",[recent,original,reversal]).index,2);
  for(const rows of [[recent,original],[recent,reversal,{...reversal}]]){
    assert.deepEqual(slipSelection(resumeSlip(rows,reversal),"",rows),{index:-1,reason:"missing"});
  }
  console.log("PASS same-number settlement and reversal remain distinct when filtering and restoring rows");
}
{
  const rows=[{code:"A",product:"팬",slip_note:"내부"},{code:"B",product:"팬"}];
  const one=rows.slice(0,1), repeated=[...one,...one];
  assert.equal(slipPrintTitle("trade",rows,[...rows,...one]),"거래검색 결과 · 검색 3건 중 2건 출력");
  assert.equal(slipPrintTitle("item",one,repeated),"[A 팬] 거래내역리스트 · 검색 2건 중 1건 출력");
  assert.equal(slipPrintTitle("item",one,rows),"[2개 품목] 거래내역리스트 · 검색 2건 중 1건 출력");
  assert.equal(slipPrintTitle("item",repeated,[...repeated,rows[1]]),"[2개 품목] 거래내역리스트 · 검색 3건 중 2건 출력");
  assert.equal(slipPrintConditions({code:"PRIVATE-SKU"},""),"전체 기간 · 입출 전체 · 추가 검색 조건 적용");
  for(const product of ["팬","다른 팬"]){
    const collision=[{...one[0],sku_id:1},{...one[0],sku_id:2,product}];
    assert.equal(slipPrintTitle("item",one,collision),"[2개 품목] 거래내역리스트 · 검색 2건 중 1건 출력");
    assert.equal(singlePrintItem("item",collision),false);
  }
  assert.match(slipPrintTitle("item",rows,rows),/2개 품목/);
  assert.equal(slipPrintTitle("item",[],[]),"");
  assert.equal(singlePrintItem("item",repeated),true);
  assert.equal(singlePrintItem("item",rows),false);
  assert.equal(singlePrintItem("item",[...one,{code:"A",product:"새 이름"}]),false);
  assert.equal(singlePrintItem("item",[...one,{...one[0],sku_id:2}]),false);
  assert.equal(singlePrintItem("all",one),false);
  assert.equal(singlePrintItem("item",[]),false);
  assert.equal(slipPrintTitle("all",rows,rows),"");
  assert.equal(slipPrintTitle("all",one,rows,true),"통합검색 결과 · 검색 2건 중 1건 출력");
  assert.equal(slipPrintTitle("all",[],[],true),"");
  console.log("PASS print scopes show limited row counts without mixing item codes or internal notes");
}
{
  const trade=slipColumns("trade",false),item=slipColumns("item",false);
  assert.equal(trade.at(-1),"금액");
  assert.ok(!trade.includes("단가")&&!trade.includes("수량")&&!trade.includes("참고사항 · 내부용"));
  assert.deepEqual(item.slice(0,6),["날짜","장부명 · 코드","구분","수량","단가","참고사항 · 내부용"]);
  assert.ok(!item.includes("금액"));
  assert.deepEqual(slipColumns("all",true),["날짜","장부명 · 코드","구분","참고사항 · 내부용",
    "계정과목","품목코드 · 품목명","수량","단가","적요","금액"]);
  console.log("PASS journal search separates trade amounts and item quantities while preserving combined lookup");
}
{
  const line={quantity:3,gross:3300,tax:300,price:1000,memo:"<내부>"};
  const item={name:"팬",code:"P",unit:"개&세트"};
  const table=slipLineTable(line,item);
  for(const html of [table,slipLineTable(line,null),slipLineTable({book_id:"C"},null,null,null,{cashBook:true})]){
    assert.deepEqual([...html.matchAll(/<th class="num">([^<]+)<\/th>/g)].map(m=>m[1]),["수량","단가","금액","세액"]);
  }
  for(const [kind,charge] of [["sale","수수료"],["purchase_return","택배비 감액"]]){
    const row={quantity:1,gross:3257,tax:296,price:2961,kind,factor:1};
    const fees=slipLineTable(row,null,null,null,{charge});
    assert.ok(fees.includes(charge));
    assert.match(fees,/<td class="num"><\/td><td class="num"><\/td>/);
    assert.match(fees,/<td>소계<\/td>\s*<td class="num"><\/td>/);
    assert.equal(fees.match(/>[-]?2,961<\/td>/g)?.length,2);
    assert.equal(fees.match(/>[-]?296<\/td>/g)?.length,2);
    assert.doesNotMatch(fees,/>1<\/td>/);
    assert.match(slipLineTable(row,null),/>1<\/td>/);
  }
  console.log("PASS fee-only ledger and journal cells preserve signed amounts without phantom quantity or unit price");
  for(const kind of ["sale_return","purchase_return","sale","purchase"]){
    for(const factor of [1,-1]){
      const row={...line,kind,factor};
      const negative=kind.endsWith("_return")!==(factor===-1);
      const sign=negative?"-":"",tone=negative?"negative":"positive";
      const amounts=text=>Array.from(text.matchAll(/data-amount="(\w+)">([^<]+)/g),m=>m.slice(1));
      const net=[tone,sign+"3,000"],vat=[tone,sign+"300"];
      assert.deepEqual(amounts(slipLineTable(row,item)),[["positive","1,000"],net,vat,net,vat]);
      assert.deepEqual(amounts(slipLineTable({...row,tax:0,gross:3000},item)).at(-1),["zero","0"]);
      assert.equal(row.gross,3300);
    }
  }
  console.log("PASS return and reversal details sign net and tax once while preserving unit price");
  const stored={...line,manual_stock_id:"s",item_note:"<검수>",item_memos:["","","","<검사&결과>",""]};
  const detailDb={permissions:["erp_view"],stock:[{id:"s",code:"P",warehouse:"본&창고"}]};
  const details=slipLineTable(stored,item,null,null,{detailDb});
  assert.match(details,/창고 · 본&amp;창고/);
  assert.match(details,/품목 비고 · 내부용 · &lt;검수&gt;/);
  assert.match(details,/data-internal-note>품목 메모 4 · 내부용 · &lt;검사&amp;결과&gt;/);
  assert.doesNotMatch(slipLineTable(stored,item),/검수|검사|창고/);
  const first={...stored,id:"first",sku_id:"a"},second={...line,id:"second",sku_id:"b"};
  const reversal=slipLineTable({...second,kind:"sale",factor:-1},item,{lines:[first,second],gross:6600n,tax:600n},
    new Map([["a",item],["b",item]]));
  assert.equal(reversal.match(/data-amount="negative">-3,000/g).length,2);
  assert.match(reversal,/<tfoot[^]*data-amount="negative">-6,000[^]*data-amount="negative">-600/);
  assert.equal(reversal.match(/data-amount="positive">1,000/g).length,2);
  const mixed=slipLineTable(second,item,{lines:[first,second],gross:6600n,tax:600n},
    new Map([["a",item],["b",item]]),{detailDb});
  assert.match(mixed,/data-line-id="first"[^]*본&amp;창고[^]*검수[^]*data-line-id="second"/);
  assert.doesNotMatch(mixed.split('data-line-id="second"')[1],/검수|창고/);
  const split=(edit={},db=detailDb,p=item)=>slipLineTable(first,p,
    {lines:[first,{...second,sku_id:"a",...edit}],gross:6600n,tax:600n},new Map([["a",p]]),{detailDb:db});
  assert.match(split(),/본&amp;창고[^]*data-line-id="second"[^]*data-internal-note>재고 · 장부만/);
  for(const edit of [{movement_id:"M"},{balju_line:"B"},{balju_order:"SO"},{balju_link:"ID"},{manual_stock_id:"T"}]){
    assert.doesNotMatch(split(edit),/장부만/);
  }
  assert.doesNotMatch(split({},{...detailDb,permissions:["erp_finance_view"]}),/창고|장부만/);
  assert.doesNotMatch(split({},null),/창고|장부만|검수/);
  const mismatch=split({},detailDb,{...item,code:"Q"});
  assert.match(mismatch,/창고 확인 필요/);
  assert.doesNotMatch(mismatch,/본&amp;창고/);
  console.log("PASS internal split lines separate ledger-only items from warehouses with stock permission and matching codes");
  const originals=[first,second,{...first,id:"third",manual_stock_id:"s2"}].map((e,i)=>({
    ...e,sku_id:"a",kind:"purchase",party_id:"P1",state:"posted",trade_date:"2026-01-01",
    voucher_count:3,voucher_line:i+1,voucher_ref:"V",manual_group:first.id
  }));
  const history=(patch={},permissions=["erp_view"])=>historyStockDetails({
    permissions,stock:[...detailDb.stock,{id:"s2",code:"P",warehouse:"외부<2>"}],
    finance:{products:[{...item,id:"a"}],entries:originals.map((e,i)=>i===1?{...e,...patch}:e)}
  });
  assert.deepEqual([...history()],[["first","창고 · 본&창고"],["second","재고 · 장부만"],["third","창고 · 외부<2>"]]);
  assert.equal(history({sku_id:"b"}).has("second"),false);
  assert.equal(history({},["erp_finance_view"]).size,0);
  for(const edit of [{party_id:"P2"},{state:"draft"},{kind:"sale"},{voucher_line:3},{movement_id:"M"},{balju_order:"SO"},{balju_line:"B"},{balju_link:"ID"}]){
    assert.equal(history(edit).size,0);
  }
  console.log("PASS F8 stock details use complete manual vouchers and exclude linked or unrelated lines");
  assert.doesNotMatch(slipLineTable(stored,item,null,null,{detailDb:{...detailDb,permissions:[]}}),/창고/);
  assert.match(table,/품목명<\/th><th data-line-unit>단위/);
  assert.match(table,/개&amp;세트/);
  assert.match(table,/&lt;내부&gt;/);
  assert.match(table,/<tfoot[^]*소계[^]*>3<[^]*>3,000<[^]*>300</);
  const noTax=slipLineTable({...line,tax:0},null);
  assert.doesNotMatch(noTax,/data-line-unit/);
  assert.match(noTax.split("<tfoot")[1],/data-amount="zero">0<\/td>/);
  for(const r of [null,{book_id:"C"},{credit_source_id:"R"}])
    assert.doesNotMatch(slipLineTable(r,item),/data-line-unit|소계/);
  const cash={book_id:"C",kind:"expense"};
  assert.doesNotMatch(slipLineTable(cash,null,null,null,{cashBook:true}),/품목번호/);
  assert.match(slipLineTable(cash,null),/품목번호/);
  assert.match(slipLineTable(line,item),/품목번호/);
  console.log("PASS cash book omits unused item number and the mixed journal retains its columns");
  console.log("PASS voucher details separate units and sum quantity, net and tax only");
}
import {internalMarks,proofText} from "../static/erp/desktop.js";
import {proofSelection,proofListError,rejectedProof,quickRevisionMarks,quickRevisionProofError} from "../static/erp/ledger.js";
{
  const party={id:"P1",code:"A",name:"본사"};
  const row={kind:"purchase",party_id:"P1",party_code:"A",party:"본사",no_proof:false,proof_basis:true,slip_priority:"very_important"};
  const issue=(r,partyBranches=["P1"],parties=[party])=>quickRevisionProofError({finance:{partyBranches},parties},r);
  assert.match(quickRevisionMarks(row),/매우중요.*증빙없음 해제.*본지사/);
  assert.equal(issue(row),"");
  assert.match(issue(row,[]),/본지사간거래 설정이 변경/);
  const selected={...row,kind:"sale",proof_basis:false,no_proof:true};
  assert.match(quickRevisionMarks(selected),/증빙없음 선택/);
  assert.equal(issue(selected,[]),"");
  assert.match(issue(selected),/본지사간거래 설정이 변경/);
  for(const invalid of [null,["P1","P1"],["누락"]])assert.ok(issue(row,invalid));
  for(const parties of [[],[party,party],[{...party,code:"B"}],[{...party,name:"다른 업체"}]])
    assert.ok(issue(selected,[],parties));
  for(const invalid of [{proof_basis:null},{no_proof:null},{proof_basis:"true"},{no_proof:1}])
    assert.ok(issue({...row,...invalid}));
  for(const kind of ["income","expense"]){
    const cash={kind,no_proof:true,slip_priority:"important"};
    assert.match(quickRevisionMarks(cash),/중요.*증빙없음 선택/);
    assert.equal(issue(cash,null,[]),"");
    assert.ok(issue({...cash,proof_basis:false}));
  }
  assert.equal(issue({kind:"sale"},null,[]),"");
  assert.equal(quickRevisionMarks({kind:"sale"}),"");
}
{
  const db={parties:[{id:"A"},{id:"B"}],finance:{partyBranches:["B"]}};
  assert.equal(proofListError(db),"");
  assert.equal(proofListError({...db,finance:{partyBranches:[]}}),"");
  for(const partyBranches of [null,undefined,["B","B"],["unknown"],[1],{},[" "]]){
    assert.match(proofListError({...db,finance:{partyBranches}}),/본지사간거래/);
  }
  assert.match(proofListError({...db,parties:[{id:"B"},{id:"B"}]}),/본지사간거래/);
  const data={op:"draft",party:"A",proofBasis:false};
  const error={status:409,message:"본지사간거래 설정이 변경되었습니다. 새로고침 후 증빙없음을 다시 확인하세요."};
  assert.equal(rejectedProof(error,data),true);
  assert.equal(rejectedProof({...error,message:"2번째 품목 · "+error.message},{...data,proofBasis:true}),true);
  for(const patch of [{status:500},{uncertainDraft:true},{uncertainDecision:true},{message:"정산 마감 기간입니다."}])
    assert.equal(rejectedProof({...error,...patch},data),false);
  for(const patch of [{op:"post"},{party:""},{proofBasis:undefined},{proofBasis:"false"}])
    assert.equal(rejectedProof(error,{...data,...patch}),false);
  console.log("PASS only confirmed branch conflicts prompt a proof recheck with an unambiguous party list");
}
{
  const branches=["A"];
  const start=proofSelection(null,"sale","A",branches);
  assert.equal(start.basis,true);
  assert.equal(start.checked,true);
  const manual=proofSelection({...start,checked:false},"sale","A",branches);
  assert.equal(manual.checked,false);
  assert.equal(manual.basis,true);
  assert.equal(proofSelection(manual,"sale_return","A",branches).checked,true);
  assert.equal(proofSelection(start,"sale","B",branches).checked,false);
  assert.equal(proofSelection(start,"income","A",branches).checked,false);
  assert.equal(proofSelection(null,"expense","",branches).checked,false);
  assert.equal(proofText({no_proof:"false"}),"");
  assert.equal(internalMarks({no_proof:false}),"");
  assert.match(internalMarks({no_proof:true,slip_priority:"very_important"}),/매우중요.*증빙없음/);
  console.log("PASS proof flags reset by book and kind without overwriting user decisions or implying issuance");
}
import {journalAccount,priorityMark,priorityText,slipMemoCell,slipMemoLines} from "../static/erp/desktop.js";
{
  for(const [side,account,party,other] of [["purchase","매입","P","sale"],["sale","매출","S","purchase"]]){
    const branches=[party];
    const initial=proofSelection(null,side,party,branches);
    const edited={...initial,checked:false,edited:true};
    assert.equal(journalAccount(side),account);
    assert.equal(proofSelection(edited,side,party,branches),edited);
    const cleared=proofSelection(edited,other,"",branches);
    assert.equal(cleared.checked,false);
    assert.equal(cleared.basis,false);
    assert.deepEqual(proofSelection(cleared,side,party,branches),initial);
    assert.deepEqual(proofSelection(null,side,party,[]),{kind:side,account:party,basis:false,checked:false});
  }
  console.log("PASS stock ledger trade sides use automatic accounts and reset slip-only proof choices after switching parties");
}
{
  const normal={memo:"검산",slip_priority:"normal"};
  assert.equal(slipMemoCell(normal),"검산");
  assert.equal(priorityMark({}),"");
  assert.equal(priorityMark({slip_priority:"<b>중요</b>"}),"");
  const marked={memo:"<확인>",slip_priority:"important"};
  assert.equal(priorityText(marked),"중요");
  assert.match(slipMemoCell(marked),/중요<\/span>&lt;확인&gt;/);
  assert.match(slipMemoCell({memo:"가".repeat(100),slip_priority:"very_important"}),/매우중요.*data-slip-memo/);
  console.log("PASS internal priority labels preserve normal rows, escaping and long memo controls");
}
import {statementComparisonRows,filterStatementComparison,comparisonPrintError} from "../static/erp/reports.js";
{
  const sale={id:"s",state:"posted",party_id:"A",party:"판매처",party_code:"매출01",sku_id:"p",kind:"sale",
    reference:"S1",quantity:3,price:1000,gross:3300,tax:300,trade_date:"2026-12-20",balju_order:"주문01",balju_line:"uid1"};
  const returned={...sale,id:"r",target_id:"s",kind:"sale_return",quantity:1,gross:1100,tax:100,reference:"R1",trade_date:"2026-12-23"};
  const sku={id:"p",name:"팬",code:"P-01",unit:"개"};
  const revision=(lines,version=1,extra={})=>({sale_id:"s",revision:version,
    document:{party:sale.party,name:sku.name,unit:sku.unit,lines,...extra}});
  const compare=(entries,revisions)=>statementComparisonRows({entries,products:[sku],revisions});
  const snapshot=revision([sale,returned],2);
  const rows=compare([sale,returned,{...sale,id:"other",party_id:"B",balju_line:"uid2"},
    {...sale,id:"excluded",state:"draft"},{...sale,id:"pay",kind:"income"},{...sale,id:"p",kind:"purchase"}],
    [snapshot,revision([sale])]);
  const filter=(source,options={})=>filterStatementComparison(rows,{source,...options});
  assert.equal(rows.length,3);
  assert.equal(filter("saved",{status:"equal"}).length,2);
  assert.equal(filter("live",{status:"different"})[0].difference,3300n);
  assert.equal(filter("live",{query:"매출01 주문01 uid1 팬"}).length,2);
  for(const source of ["live","saved"]){
    assert.equal(filter(source,{query:"주문번호:주문01 주문행：uid1 팬"}).length,2);
    assert.equal(filter(source,{query:"전표번호:S1 전표행번호:S1 주문행:uid1"}).length,2);
    for(const query of ["전표번호:S","전표행번호:R1","전표번호:s1","전표번호:"])
      assert.equal(filter(source,{query}).length,0);
    for(const query of ["주문행:uid","주문행:UID1","주문번호:주문0","주문행:","주문행:uid1 주문행:uid2"])
      assert.equal(filter(source,{query}).length,0);
  }
  console.log("PASS statement comparison checks exact original order and line on sales and returns");
  const grouped=compare([{...sale,voucher_ref:"AA 1"},returned],[snapshot]);
  assert.equal(filterStatementComparison(grouped,{source:"live",query:'전표번호:"AA 1" 전표행번호:S1'}).length,2);
  assert.equal(filterStatementComparison(grouped,{source:"live",query:"전표번호:S1"}).length,0);
  console.log("PASS statement original voucher and row reference filters");
  assert.equal(filter("saved",{query:"uid2"}).length,0);
  assert.equal(filter("saved",{party:"B"}).length,0);
  const [credit]=filter("live",{from:"2026-12-23",to:"2026-12-23"});
  assert.equal(credit.saved.subtotal,-1000n);
  assert.equal(credit.live.tax,-100n);
  assert.equal(credit.difference,0n);
  const before=compare([sale,returned],[revision([sale])]);
  {
    const db={actor:3,permissions:["erp_finance_view","erp_finance_write"],parties:[{id:"A",name:sale.party,code:sale.party_code}],
      finance:{entries:[sale,returned],products:[sku],revisions:[revision([sale])]}};
    const fields={source:"live",party:"A",query:"주문번호:주문01 주문행:uid1"};
    const check=(edits,filters=fields)=>comparisonPrintError(db,{...db,finance:{...db.finance,...edits}},
      filters,filterStatementComparison(before,filters));
    const another={...returned,id:"r2",reference:"R2"};
    assert.equal(check({entries:[sale,returned,{...sale,id:"s2",balju_line:"uid2"}]}),"");
    assert.equal(check({entries:[sale,returned,another]},{...fields,kind:"sale"}),"");
    assert.match(check({entries:[sale,returned,another]}),/중단/);
    assert.match(check({entries:[sale,{...returned,reversal_id:"void"}]}),/중단/);
    assert.match(check({entries:[sale,{...returned,id:"r3"}]}),/중단/);
    assert.match(check({entries:[{...sale,balju_line:"uid2"},returned]}),/중단/);
    assert.match(check({revisions:[snapshot]},{...fields,source:"saved"}),/중단/);
    assert.match(check({products:[{...sku,unit:"박스"}]}),/중단/);
    assert.match(check({revisions:[revision([sale,sale])]}),/중단/);
    assert.match(comparisonPrintError(db,{...db,actor:5},fields,before),/권한/);
    assert.match(comparisonPrintError(db,{...db,permissions:["erp_finance_view"]},fields,before),/권한/);
    assert.match(comparisonPrintError(db,{...db,parties:[]},fields,before),/중단/);
    for(const [key,value] of [["balju_line","uid2"],["balju_order","주문02"],["target","S2"],["party_code","S02"]]){
      assert.match(check({entries:[sale,{...returned,[key]:value}]}),/중단/);
    }
    const manual={...returned,balju_line:null,balju_order:null,target:sale.reference};
    const manualRows=compare([sale,manual],[snapshot]);
    assert.equal(filterStatementComparison(manualRows,{source:"saved",status:"equal"}).length,2);
    assert.match(check({entries:[sale,manual]}),/중단/);
    const independent={...sale,id:"other",balju_line:"uid2"};
    for(const [change,issue] of [[{balju_line:"uid2"},"주문행"],[{balju_order:"주문02"},"주문번호"],
      [{target:"S2"},"원전표"],[{party_code:"S02"},"거래처"],[{party_id:"B"},"거래처"],
      [{sku_id:"p2"},"품목"],[{trade_date:"2026-12-19"},"거래일"],[{price:999,gross:1099},"단가"],
      [{quantity:4,gross:4100},"반입 수량"],[{tax:301,gross:1301},"반입 세액"],[{quantity:3,gross:3100},"전량 반입 세액"]]){
      const damaged=compare([sale,{...returned,...change},independent],[snapshot]);
      for(const source of ["live","saved"]){
        const scoped={...fields,source};
        const review=filterStatementComparison(damaged,{...scoped,status:"review"});
        assert.deepEqual(review.map(r=>r.issue),[issue,issue]);
        assert.equal(filterStatementComparison(damaged,{...scoped,status:"equal"}).length,0);
        assert.equal(filterStatementComparison(damaged,{...scoped,status:"different",reason:"확인 필요"}).length,2);
        assert.match(comparisonPrintError(db,db,scoped,review),/확인/);
      }
      assert.equal(filterStatementComparison(damaged,{source:"live",query:"주문행:uid2"})[0].issue,"");
    }
    for(const value of [null,undefined,1.2,"",Number.MAX_SAFE_INTEGER+1]){
      const missing=compare([sale,{...returned,tax:value},independent],[snapshot]);
      const line=missing.find(r=>r.live?.kind==="sale_return");
      assert.equal(line.difference,null);
      assert.equal(line.live.quantity,-1n);
      assert.equal(line.live.tax,null);
      assert.equal(line.live.subtotal,null);
      assert.deepEqual(line.reasons,["원매출·반입 세액 확인 필요"]);
      assert.equal(filterStatementComparison(missing,{source:"live",status:"review",kind:"sale_return",liveTax:"0"}).length,0);
      assert.equal(filterStatementComparison(missing,{source:"live",status:"review",kind:"sale_return",difference:"0"}).length,0);
      assert.equal(filterStatementComparison(missing,{source:"live",query:"주문행:uid2"})[0].issue,"");
    }
    const duplicate=compare([sale,returned,{...returned,reversal_id:"void"}],[snapshot]);
    assert.equal(duplicate[1].issue,"전표 식별번호");
    assert.equal(duplicate[1].difference,0n);
    const over=compare([sale,returned,{...returned,id:"r2",quantity:3,gross:3100}],[snapshot]);
    assert.equal(filterStatementComparison(over,{source:"saved",to:sale.trade_date})[0].issue,"반입 수량");
    assert.equal(compare([sale,returned,{...returned,id:"r2",state:"draft",quantity:3}],[snapshot])[0].issue,"");
    assert.equal(compare([sale,{...returned,reversal_id:"void",balju_line:"other"}],[snapshot])[0].issue,"");
    console.log("PASS reconciliation separates source conflicts from ordinary archive changes, even with zero difference");
    console.log("PASS statement comparison print replays filters, rejects replaced or missing lines and checks the actor");
  }
  assert.deepEqual(before[1].reasons,["반입 미반영"]);
  assert.equal(before[1].difference,-1100n);
  const canceled=compare([sale,{...returned,reversal_id:"rev"}],[snapshot]);
  assert.equal(filterStatementComparison(canceled,{source:"live"}).length,1);
  assert.equal(canceled[1].difference,1100n);
  assert.deepEqual(canceled[1].reasons,["전표 취소"]);
  assert.deepEqual(compare([],[snapshot])[0].reasons,["전표 없음"]);
  const drift=compare([sale],[revision([{...sale,tax:250,trade_date:"2026-11-30"}],3,{code:"P-02",party:"이전 상호"})]);
  assert.equal(drift[0].difference,0n);
  assert.deepEqual(drift[0].reasons,["거래일","거래처명","공급가액","세액","품목코드"]);
  assert.equal(filterStatementComparison(drift,{source:"live",from:"2026-12-01",query:"이전 P-02"}).length,1);
  assert.equal(filterStatementComparison(drift,{source:"saved",from:"2026-12-01"}).length,0);
  assert.throws(()=>compare([sale],[revision([sale,sale])]),/거래 행/);
  console.log("PASS statement checks keep latest lines and separate sales, cancellations, returns, tax and party differences");
  assert.equal(filter("live",{kind:"sale_return",savedSubtotal:"-1,000",liveTax:"-100",difference:"0"}).length,1);
  assert.equal(filter("saved",{kind:"sale_return",liveSubtotal:"-1,00"}).length,0);
  assert.equal(filter("live",{reason:"미보관",savedTax:"0"}).length,0);
  assert.equal(filter("live",{reason:"미보관",difference:"3,300",liveSubtotal:"3,000"}).length,1);
  assert.equal(filterStatementComparison(drift,{source:"saved",reason:"공급 거래처",liveTax:"300",savedTax:"250",difference:"0"}).length,1);
  assert.equal(filterStatementComparison(drift,{source:"saved",savedTax:"300"}).length,0);
  const noTax={...sale,tax:0,memo:"직접 회수"};
  const zero=compare([noTax],[revision([{...noTax,memo:"도매 출고"}])]);
  assert.equal(filterStatementComparison(zero,{source:"saved",savedTax:"0",memo:"도매 출고"}).length,1);
  assert.equal(filterStatementComparison(zero,{source:"live",memo:"도매"}).length,0);
  console.log("PASS side-specific statement amounts, source memo, original sale vs return, real zero vs missing and invalid amount filters");
}

import {matchingTradeSource,matchingTradeSources,purchaseLineReview,saleLineReview,purchaseSnapshotMatches,tradeLinkSnapshotMatches,tradeRefreshError,tradeOpeningHistory,purchaseLinkTotals,purchaseAuthorOptions,purchaseLinkPeriod,purchaseLookupOrder,purchaseLinkMatcher,purchasePrintTable,purchasePrintBounds,purchaseCheckedRows} from "../static/erp/ledger.js";
{
  for(const kind of ["purchase","sale"]){
    const sku={id:"s",code:"PAN",unit:"개",name:"팬"};
    const party={id:"p",code:"01",trade_side:kind,name:"상사"};
    const scope={kind,party_id:party.id,sku_id:sku.id,trade_date:"2026-12-29"};
    const old={...scope,id:"old",state:"posted",quantity:1,price:2961,tax:299,gross:3260,price_order:1};
    const db={actor:7,permissions:["erp_view","erp_finance_view","erp_finance_write"],parties:[party],
      finance:{products:[sku],entries:[old],activity:[{id:"old",factor:1}],closedPeriods:[]}};
    const ledger=new Map([[old.id,old]]);
    assert.equal(tradeOpeningHistory(db,ledger).priceEntries,ledger);
    const active={...old,id:"new",price:3300,tax:330,gross:3630,price_order:2,balju_order:"S-101",balju_line:"A-1"};
    const future={...active,id:"later",price_order:3,trade_date:"2026-12-30"};
    const finance={...db.finance,entries:[{...old,reversal_id:"void"},active,future],
      activity:[...db.finance.activity,{id:"old",factor:-1},{id:"new",factor:1},{id:"later",factor:1}]};
    const fresh={...db,finance};
    const {priceEntries,historyDb}=tradeOpeningHistory(db,ledger,fresh);
    assert.equal(historyDb,fresh);
    assert.equal(priceEntries.get("new"),active);
    assert.deepEqual(recentPrices(priceEntries.values(),scope),[active]);
    assert.deepEqual(recentPrices(ledger.values(),scope),[old]);
    for(const patch of [{actor:8},{permissions:db.permissions.slice(1)},{itemProfiles:[{code:sku.code,tax_free:true}]},
      {parties:[party,party]},{finance:{...finance,products:[{...sku,unit:"박스"}]}},
      {finance:{...finance,activity:db.finance.activity}},{finance:{...finance,entries:[active,active]}}]){
      const result=tradeOpeningHistory(db,ledger,{...fresh,...patch});
      assert.ok(result.error);
      assert.equal(result.priceEntries,undefined);
    }
  }
  console.log("PASS copy and recent-party history share a checked price baseline without replacing the parent ledger");
}
{
  const line=(state,gross)=>({state,entry:{gross}});
  const matches=Array.from({length:51},()=>line("확정",1100));
  matches.push(line("초안",500),line("취소",2000));
  assert.equal(purchaseLinkTotals(matches),"확정 56,100원 · 초안 500원 · 취소 2,000원");
  assert.equal(purchaseLinkTotals([]),"확정 0원 · 초안 0원 · 취소 0원");
  console.log("PASS linked purchase gross totals span all pages and isolate voids and drafts");
  const records=[12,2,2,null,"7",0,-1,NaN,3].map(author=>({entry:{author,reviewer:4}}));
  assert.deepEqual(purchaseAuthorOptions(records,3),[
    ["","전체 입력자"],["3","내 입력 · #3"],["2","입력자 #2"],["12","입력자 #12"],["unknown","입력자 미확인"]
  ]);
  assert.deepEqual(purchaseAuthorOptions([],3,"12").map(([id])=>id),["","3","12"]);
  assert.deepEqual(purchaseAuthorOptions([],null,"unknown").map(([id])=>id),["","unknown"]);
  assert.deepEqual(purchaseAuthorOptions([],null,"-3"),[["","전체 입력자"]]);
  console.log("PASS purchase author choices distinguish original login from reviewer and retain missing selections");
  const days=purchaseLinkPeriod("2026-12-22","2026-12-23");
  for(const date of ["2026-12-22","2026-12-23"])assert.equal(days.includes(date),true);
  for(const date of ["2026-12-21","2026-12-24","",null])assert.equal(days.includes(date),false);
  assert.equal(purchaseLinkPeriod("","2026-12-22").includes("2026-12-21"),true);
  assert.equal(purchaseLinkPeriod("2026-12-22","").includes("2026-12-23"),true);
  assert.equal(purchaseLinkPeriod("","").includes(null),true);
  assert.match(purchaseLinkPeriod("2026-02-29","").error,/전표일/);
  assert.match(purchaseLinkPeriod("2026-12-24","2026-12-23").error,/시작일/);
  console.log("PASS purchase entry dates use inclusive bounds and reject malformed or reversed periods");
  const entries=[
    {serial:11,reference:"V-1",balju_order:"SO-20",balju_line:"ROW-2"},
    {serial:"9007199254740993",reference:"V-11",balju_order:"SO-03",balju_line:"ROW-02"},
    {serial:2,reference:"V-3",balju_order:"SO-3",balju_line:"ROW-12"},
    {serial:"9007199254740992",reference:"V-2",balju_order:null,balju_line:"ROW-2"},
    {serial:0,reference:"V-5",balju_order:"SO-10",balju_line:null}
  ].map((entry,i)=>({entry,i}));
  const orderBy=value=>[...entries].sort(purchaseLookupOrder(value).compare).map(r=>r.i);
  assert.deepEqual(orderBy("serial"),[2,0,3,1,4]);
  assert.deepEqual(orderBy("-serial"),[1,3,0,2,4]);
  assert.deepEqual(orderBy("reference"),[0,3,2,4,1]);
  assert.deepEqual(orderBy("-reference"),[1,4,2,3,0]);
  assert.deepEqual(orderBy("order"),[1,2,4,0,3]);
  assert.deepEqual(orderBy("-order"),[0,4,2,1,3]);
  assert.deepEqual(orderBy("line"),[1,0,3,2,4]);
  assert.deepEqual(orderBy("-line"),[2,0,3,1,4]);
  for(const key of ["","other","--line"])assert.equal(purchaseLookupOrder(key).compare,null);
  assert.equal(entries[1].entry.balju_line,"ROW-02");
  console.log("PASS purchase serial, reference, order and line sorts keep distinct identities, stable ties and missing values last");
  const entry={serial:123,reference:"BUY 10",balju_order:"SO-01",balju_line:"ROW-02"};
  const find=(query,source=entry)=>purchaseLinkMatcher(query)(source,["매입 대조","BUY 10","반출전표"]);
  assert.ok(find('일련번호:123 전표번호:"BUY 10" 주문행:ROW-02 주문번호:SO-01 매입'));
  assert.ok(find("일련번호：9007199254740993",{...entry,serial:"9007199254740993"}));
  for(const query of ['전표번호:"BUY 1"',"전표번호:반출전표","일련번호:12","일련번호:123 주문행:ROW-2",
    "일련번호:123 일련번호:124","주문번호:so-01","주문행:ROW-020"])assert.equal(find(query),false);
  assert.equal(find("일련번호:123",{...entry,serial:null}),false);
  console.log("PASS purchase search intersects the ERP serial and quoted voucher with exact source order and line");
  const printable=[
    {entry:{reference:"<BUY>",trade_date:"2026-12-01",serial:9,balju_order:"SO&01",balju_line:"R-2",quantity:3,price:2961,tax:897,gross:9780,memo:"내부메모"},state:"확정",productLabel:"팬 <20>"},
    {entry:{reference:"B",trade_date:"2026-12-02",serial:11,balju_order:"SO2",balju_line:"R-3",quantity:1,price:2961,tax:296,gross:3257},state:"취소",productLabel:"뚜껑"}
  ];
  assert.deepEqual(purchasePrintBounds([...printable].reverse().concat({entry:{trade_date:"2026-02-29"}})),
    {min:"2026-12-01",max:"2026-12-02"});
  assert.deepEqual(purchasePrintBounds([]),{min:"",max:""});
  console.log("PASS purchase print bounds use only valid dates regardless of result order");
  const paper=purchasePrintTable(printable);
  assert.match(paper,/검색 전체 2건/);
  assert.match(paper,/수량/);
  assert.match(paper,/&lt;BUY&gt;[\s\S]*SO&amp;01[\s\S]*팬 &lt;20&gt;/);
  assert.doesNotMatch(paper,/단가|세액|합계|공급가액|원|내부메모|<BUY>/);
  const prices=purchasePrintTable(printable,{amounts:true,qty:false});
  assert.doesNotMatch(prices,/수량|내부메모/);
  assert.match(prices,/확정 9,780원 · 초안 0원 · 취소 3,257원/);
  assert.match(prices,/8,883원[\s\S]*897원[\s\S]*9,780원/);
  assert.equal((purchasePrintTable(Array(53).fill(printable[0])).match(/<td>팬/g)||[]).length,53);
  const focused=purchasePrintTable([printable[1]],{focused:true,limited:true});
  assert.match(focused,/선택 전표 1건/);
  assert.match(focused,/SO2/);
  assert.doesNotMatch(focused,/SO&amp;01|검색 전체|선택 기간|3,257/);
  assert.doesNotMatch(purchasePrintTable(printable,{focused:true,amounts:true}),/table|취소|BUY|SO2/);
  const repeated={...printable[0]};
  const selection=new Set([repeated,printable[1]]);
  const subset=purchaseCheckedRows([...printable,repeated],selection);
  assert.equal(subset.length,2);
  assert.equal(subset[0],printable[1]);
  assert.equal(subset[1],repeated);
  assert.deepEqual(purchaseCheckedRows(printable,selection),[]);
  assert.deepEqual(purchaseCheckedRows(printable,new Set()),[]);
  assert.match(purchasePrintTable(subset,{checked:true}),/체크한 전표 2건/);
  console.log("PASS checked purchase rows match exact objects across repeated numbers and reject stale selections");
  console.log("PASS a focused purchase print cannot expand to multiple records");
  for(const empty of [null,[]]){
    const blocked=purchasePrintTable(empty,{amounts:true});
    assert.match(blocked,/인쇄할 내역이 없습니다/);
    assert.doesNotMatch(blocked,/table|금액|합계|원|수량/);
  }
  console.log("PASS empty and pending purchase print does not expose a prior selection");
  console.log("PASS internal purchase print covers all matched pages and omits hidden amounts, quantities and notes");
}
{
  const party={id:"P",code:"P1",name:"예시",trade_side:"purchase"};
  const sku={id:"S",code:"S1",name:"예시",unit:"개"};
  const db={actor:1,permissions:["erp_finance_view","erp_finance_write"],parties:[party],finance:{products:[sku]}};
  const matches=fresh=>purchaseSnapshotMatches(db,fresh,"P","S");
  assert.ok(matches(db));
  assert.ok(purchaseSnapshotMatches(db,db,"P",""));
  for(const change of [{actor:2},{permissions:["erp_finance_view"]},{finance:null},
      {parties:[{...party,trade_side:"sale"}]},{parties:[{...party,code:"P2"}]},
      {finance:{products:[{...sku,unit:"박스"}]}}])assert.equal(matches({...db,...change}),false);
  assert.equal(matches(null),false);
  console.log("PASS refreshed purchase checks respect actor, permissions, party and item units");
  const sale={...party,trade_side:"sale"};
  const sales={...db,parties:[sale]};
  const snapshot={...sales,permissions:[...sales.permissions,"erp_view"],stock:[],orders:[],fulfilment:[],
    finance:{products:[sku],entries:[]}};
  assert.equal(saleLookupAvailable(snapshot),true);
  for(const patch of [{permissions:sales.permissions},{permissions:["erp_view"]},{permissions:"erp_view erp_finance_view"},{stock:null},
    {orders:null},{fulfilment:null},{finance:{products:[]}},{finance:{entries:[]}}])
    assert.equal(saleLookupAvailable({...snapshot,...patch}),false);
  assert.equal(saleLookupAvailable(null),false);
  const linked=(patch,kind="sale")=>tradeLinkSnapshotMatches(sales,{...sales,...patch},"P","S",kind);
  const period={party:"P",side:"sale",start:"2026-01-01",end:"2026-01-30"};
  const refresh=(closedPeriods,rows=[{sku:"S"}])=>tradeRefreshError(sales,
    {...sales,finance:{products:[sku],entries:[],activity:[],closedPeriods}},"P","sale",rows);
  assert.equal(refresh([period]),"");
  for(const entries of [undefined,[{}],[{id:"one"},{id:"one"}]]){
    const changed={...snapshot,finance:{...snapshot.finance,closedPeriods:[period],entries}};
    assert.match(tradeRefreshError(sales,changed,"P","sale",[{sku:"S"}]),/전표 식별자/);
  }
  assert.equal(refresh([],[{sku:""}]),"");
  for(const periods of [undefined,null,[{...period,side:"income"}],[{...period,start:"2026-02-01"}]])
    assert.match(refresh(periods),/정산 마감/);
  for(const rows of [[],[{sku:"S"},{sku:"other"}]])assert.match(refresh([],rows),/품목/);
  for(const kind of ["sale","purchase"]){
    const base={...snapshot,parties:[{...party,trade_side:kind}],itemProfiles:[{code:sku.code,tax_free:false}]};
    const posted={id:"orig",state:"posted",gross:3260},effect={id:"orig",factor:1};
    const finance={products:[sku],closedPeriods:[],entries:[posted],activity:[effect]};
    const check=(patch={},data={})=>tradeRefreshError(base,{...base,...data,finance:{...finance,...patch}},"P",kind,[{sku:"S"}]);
    assert.equal(check(),"");
    const reversed={entries:[{...posted,reversal_id:"cancel"}]};
    assert.equal(check({...reversed,activity:[effect,{...effect,factor:-1}]}),"");
    for(const patch of [reversed,{activity:null},{activity:[]},{activity:[effect,effect]},
        {activity:[effect,{id:"orphan",factor:1}]},{activity:[effect,{...effect,factor:-1}]}])
      assert.match(check(patch),/장부/);
    const other={...base.parties[0],id:"other"};
    for(const data of [{permissions:base.permissions.join(" ")},{parties:[...base.parties,other]},
        {parties:[...base.parties,{...other,trade_side:null}]},{itemProfiles:[{code:sku.code,tax_free:true}]},
        {itemProfiles:[...base.itemProfiles,...base.itemProfiles]},{itemProfiles:{}},{itemProfiles:[null]}])
      assert.match(check({},data),/권한·거래처·품목/);
    assert.equal(check({},{parties:[...base.parties,{...other,trade_side:kind==="sale"?"purchase":"sale"}]}),"");
    for(const products of [null,[null,sku],[sku,{...sku,id:"another"}],[sku,{...sku,code:"other"}]])
      assert.match(check({products}),/품목/);
  }
  console.log("PASS trade reload preserves the original party, item and tax basis and verifies posted and reversed journal activity");
  assert.ok(linked({}));
  assert.equal(linked({},"purchase"),false);
  assert.equal(linked({},"sale_return"),false);
  for(const patch of [{actor:2},{permissions:null},{permissions:["erp_finance_write"]},
      {parties:[party]},{parties:[{...sale,name:"다른 업체"}]},{parties:[{...sale,trade_side:null}]},
      {finance:{products:[]}},{finance:{products:[{...sku,code:"S2"}]}}])assert.equal(linked(patch),false);
  console.log("PASS manual sales duplicate refresh requires unchanged party side, item and finance access");
}
{
  const row={kind:"sale",party_id:"S",sku_id:"KIT",state:"posted",balju_line:"UID",quantity:2,price:1000,tax:2,gross:2002};
  const draft={party:"S",sku:"KIT",qty:"2",price:"1000",tax:"2"};
  assert.equal(saleLineReview(row,draft).same,true);
  assert.deepEqual(saleLineReview({...row,balju_line:null,movement_id:"M"},{...draft,price:"999",tax:"4"}),
    {price:-1n,tax:2n,gross:0n,same:false});
  for(const change of [{reversal_id:"X"},{party_id:"B"},{sku_id:"part"},{quantity:1},{state:"void"},{kind:"sale_return"},{kind:"purchase"},{balju_line:null}])
    assert.equal(saleLineReview({...row,...change},draft),undefined);
  console.log("PASS sales review isolates parties, quantities, returns and kit components");
}
{
  const row={kind:"purchase",party_id:"P",sku_id:"A",state:"posted",balju_line:"UID",quantity:2,price:1000,tax:2,gross:2002};
  const draft={party:"P",sku:"A",qty:"2",price:"1000",tax:"2"};
  const review=(change={},input={})=>purchaseLineReview({...row,...change},{...draft,...input});
  assert.equal(review().same,true);
  assert.deepEqual(review({state:"draft"},{price:"1001",tax:"0"}),{price:1n,tax:-2n,gross:0n,same:false});
  assert.equal(review({},{price:"999"}).gross,-2n);
  for(const change of [{reversal_id:"x"},{party_id:"P2"},{sku_id:"B"},{quantity:3},{state:"discarded"},{kind:"sale"},{balju_line:""}])
    assert.equal(review(change),undefined);
  for(const input of [{tax:""},{qty:"0"},{price:""},{price:"0"},{qty:"1.5"}])assert.equal(review({},input),undefined);
  console.log("PASS purchase review separates linked rows, tax and price even at equal gross");
}
{
  const scope={kind:"purchase",party_id:"P1",sku_id:"pan",trade_date:"2026-12-25"};
  const row={...scope,state:"draft",quantity:2,price:1000,tax:0,balju_line:"A"};
  const find=(changes={},fromShipment=false)=>matchingTradeSource([{...row,...changes}],scope,"2","1000","0",fromShipment);
  assert.equal(find().balju_line,"A");
  const candidates=[row,{...row,state:"posted",balju_line:"B"},{...row,trade_date:"2026-12-24"},
    {...row,price:999,tax:2},{...row,reversal_id:"R"}];
  assert.deepEqual(candidates.filter(e=>matchingTradeSource([e],scope,"2","1000","0")).map(e=>e.balju_line),["A","B"]);
  assert.deepEqual(Array.from(matchingTradeSources(candidates.values(),scope,"2","1000","0"),e=>e.balju_line),["A","B"]);
  const linked=[{...row,reference:"IN-7",balju_order:"ORDER-7"},...candidates.slice(1)];
  const summary=manualLinkSummary(matchingTradeSources(linked,scope,"2","1000","0"));
  assert.deepEqual(summary,{reference:"IN-7",label:"발주모아 · 초안 IN-7 · 주문 ORDER-7 · 주문행 A · 외 1건"});
  assert.equal(manualLinkSummary(matchingTradeSources(linked,scope,"2","1001","0")),undefined);
  assert.equal(manualLinkSummary([{movement_id:"X",reference:"OUT-1",state:"posted"}]).label,"물류 · 확정 OUT-1");
  console.log("PASS internal line conflict labels identify the first matching order and count only exact matches");
  assert.equal(matchingTradeSource(candidates,scope,"2","1000","0"),row);
  assert.deepEqual([...matchingTradeSources(candidates,scope,"2","1000","")],[]);
  assert.equal(find({state:"posted",balju_line:null,balju_link:"B"}).balju_link,"B");
  assert.equal(find({},true),undefined);
  for(const change of [{kind:"sale"},{party_id:"P2"},{sku_id:"lid"},{trade_date:"2026-12-24"},
    {balju_line:null},{reversal_id:"R"},{state:"discarded"},{quantity:1},{price:999},{tax:5}])
    assert.equal(find(change),undefined);
  assert.equal(find({tax:1}).balju_line,"A");
  assert.equal(matchingTradeSource([{...row,quantity:1,price:2961,tax:296}],scope,"1","2961","299").balju_line,"A");
  console.log("PASS manual purchase hints catch exact and ten-won rounded linked purchases");
  for(const kind of ["sale","purchase"]){
    const draft={...scope,kind};
    for(const [tax,gap] of [[296,"+3"],[301,"-2"],[299,""]]){
      const original={...row,kind,quantity:1,price:2961,tax,reference:"OLD"};
      const match=matchingTradeSource([original],draft,"1","2961","299");
      const delta=tradeRoundingDifference(match,"299");
      const label=manualLinkSummary([original],"299").label;
      if(gap){
        assert.ok(delta.includes("세액 "+gap+"원"));
        assert.ok(label.includes(delta));
      }else{
        assert.equal(delta,"");
        assert.doesNotMatch(label,/반올림/);
      }
      assert.equal(matchingTradeSource([original],{...draft,trade_date:"2026-12-26"},"1","2961","299"),undefined);
    }
  }
  console.log("PASS linked sale and purchase warnings separate equal tax from rounding adjustments");
}
{
  const scope={kind:"sale",party_id:"s",sku_id:"pan",trade_date:"2026-12-25"};
  const manual={...scope,state:"draft",quantity:2,price:1000,tax:0};
  const find=(entries,fromShip=true,tax="0")=>matchingTradeSource(entries,scope,"2","1000",tax,fromShip);
  assert.equal(find([manual]),manual);
  assert.equal(find([manual],false),undefined);
  assert.equal(find([manual],true,""),undefined);
  const prior={...manual,price:1001,quantity:3,tax:300};
  assert.equal(matchingTradeSource([prior],scope,"3","1001","297",true),prior);
  const billed={...prior,tax:297,movement_id:"shipment"};
  assert.equal(matchingTradeSource([billed],scope,"3","1001","300",false),billed);
  for(const key of ["movement_id","balju_line","balju_link"]){
    const linked={...manual,state:"posted",[key]:"linked"};
    assert.equal(find([linked],false),linked);
    assert.equal(find([linked]),undefined);
  }
  for(const change of [{reversal_id:"r"},{state:"discarded"},{kind:"purchase"},{party_id:"other"},
    {trade_date:"2026-12-24"},{quantity:1},{sku_id:"lid"},{price:2000},{tax:10}])
    assert.equal(find([{...manual,...change}]),undefined);
  console.log("PASS sale collision hints compare exact terms across sources and distinguish zero tax from incomplete input");
}

import {matchingSlipMemos,saveSlipMemo,savedSlipMemo,slipMemoChanges,ledgerEntryShortcut,ledgerPeriodError,memoDateReview} from "../static/erp/ledger.js";
{
  const day="2026-01-01",before="2025-12-31",after="2026-01-02";
  const finance={books:[{id:"1",opening_date:day}],closedPeriods:[{party:"1",side:"purchase",start:before,end:day}]};
  assert.match(memoDateReview(finance,"book:1",before).warning,/기초 기준일 2026-01-01/);
  assert.deepEqual(memoDateReview(finance,"book:1",day),{min:day,warning:""});
  assert.match(memoDateReview(finance,"party:1",day).warning,/매입 정산 마감/);
  assert.match(memoDateReview(finance,"party:1",after,before).warning,/기존 거래일/);
  assert.equal(memoDateReview(finance,"party:2",before).warning,"");
  assert.equal(memoDateReview(finance,"party:1",after).warning,"");
  assert.equal(memoDateReview(finance,"",before).min,"");
  console.log("PASS memo dates distinguish book opening from party closure on both new and previous dates");
}
{
  const date=(value,badInput=false)=>({value,validity:{badInput}});
  const a=date("2026-12-23"),b=date("2026-12-24"),empty=date("");
  for(const op of ["refresh","memos","add","purchase","sale","purchase_return","sale_return","expense","income","quickTrade",
      "printLedger","printCash","cashPeriod","inOutStatus","bookSummary","itemReport","profit","register","documents","compare"]){
    assert.equal(ledgerPeriodError(op,b,a).field,"to");
    assert.equal(ledgerPeriodError(op,date("",true),b).field,"from");
    assert.equal(ledgerPeriodError(op,a,date("10000-12-24")).field,"to");
    for(const [from,to] of [[a,a],[a,b],[empty,b],[a,empty],[empty,empty]])
      assert.equal(ledgerPeriodError(op,from,to),undefined);
  }
  for(const op of ["reset","findDate","book","categories","descriptions","partyInfo","history","balju","bank","manualPrint"])
    assert.equal(ledgerPeriodError(op,b,a),undefined);
  console.log("PASS ledger period checks protect entry and reports while allowing date repair and independent lookups");
  assert.equal(ledgerEntryShortcut({key:"F2"},true),"add");
  assert.equal(ledgerEntryShortcut({key:"F9"}),"quickTrade");
  assert.equal(ledgerEntryShortcut({key:"F9"},true),undefined);
  for(const key of ["F2","F9"]){
    for(const flag of ["repeat","defaultPrevented","isComposing","altKey","ctrlKey","metaKey","shiftKey"])
      assert.equal(ledgerEntryShortcut({key,[flag]:true}),undefined);
    assert.equal(ledgerEntryShortcut({key,keyCode:229}),undefined);
    assert.equal(ledgerEntryShortcut({key,getModifierState:()=>true}),undefined);
  }
  console.log("PASS ledger F2 and F9 avoid modified keys, held keys and composition");
}
{
  const first={id:"m",party:"P",book:null,date:"2026-12-23",body:"첫 줄",fixed:true,revision:1};
  const next={...first,revision:2,body:"두 번째\n<b>"};
  assert.equal(savedSlipMemo(first,[first]),first);
  assert.deepEqual(slipMemoChanges(first,{...first,revision:3}),[]);
  assert.deepEqual(slipMemoChanges(first,next),["메모 내용"]);
  assert.deepEqual(slipMemoChanges(first,{...next,date:"2026-12-22",fixed:false}),["거래일자","고정 여부","메모 내용"]);
  assert.deepEqual(slipMemoChanges(next,{...next,body:next.body+" "}),["메모 내용"]);
  assert.equal(savedSlipMemo(first,[{...next,id:"other"},next]),next);
  for(const rows of [null,{},[],[null],[next,next],...[
    {id:"other"},{party:"X"},{book:"P"},{party:null,book:"P"},{fixed:1},{body:" "},{body:1},
    {body:"장".repeat(1001)},{date:"2026-02-29"},{date:"2026-12-22"},{revision:1},{revision:0},{revision:1.5}
  ].map(patch=>[{...next,...patch}])])assert.equal(savedSlipMemo(first,rows),null);
  assert.equal(savedSlipMemo(next,[first]),null);
  const released={...next,fixed:false,date:"2026-12-22"};
  assert.equal(savedSlipMemo(first,[released]),released);
  const repinned={...released,revision:3,fixed:true};
  assert.equal(savedSlipMemo(first,[repinned]),repinned);
  const cash={...first,book:"P",party:null};
  assert.equal(savedSlipMemo(cash,[{...cash,revision:2,body:"입금"}]).body,"입금");
  assert.equal(savedSlipMemo(cash,[next]),null);
  console.log("PASS memo comparison follows only a unique revision in the same book and respects pinning");
}
{
  const data={op:"slip_memo",request:"same-id",body:"고정",fixed:true,revision:1};
  let calls=0;
  for(const problem of [new TypeError("offline"),new SyntaxError("gateway"),null,{}, {saved:false}]){
    await assert.rejects(saveSlipMemo(async sent=>{
      assert.equal(sent,data);
      calls++;
      if(problem instanceof Error)throw problem;
      return problem;
    },data),/메모 저장 결과.*Ctrl\+Enter.*목록/);
  }
  assert.equal(calls,5);
  const conflict=new Error("메모가 변경되었습니다.");
  await assert.rejects(saveSlipMemo(async()=>{throw conflict;},data),err=>err===conflict);
  assert.match(await saveSlipMemo(async()=>({duplicate:true}),data),/이미 처리/);
  assert.match(await saveSlipMemo(async()=>({saved:true}),data),/저장했습니다/);
  console.log("PASS memo saves require acknowledgement, preserve conflicts and never retry a lost reply implicitly");
}
{
  const accounts=new Map([["party:p","같은 상호 · S-01 · 매출처"],["party:q","같은 상호 · P-01 · 매입처"],["book:p","입출금 · 현금"]]);
  const rows=[
    {date:"2026-12-24",party:"p",body:"매출",fixed:false},
    {date:"2026-12-23",party:"q",body:"매입",fixed:true},
    {date:"2026-12-22",book:"p",body:"입출금\n내부용",fixed:false},
    {date:"2026-12-24",party:"other",body:"장부 외",fixed:true}
  ];
  const found=options=>matchingSlipMemos(rows,accounts,{query:"",...options}).map(r=>r.body);
  assert.deepEqual(found(),["매입","매출","입출금\n내부용"]);
  assert.deepEqual(found({query:" s-01 "}),["매출"]);
  assert.deepEqual(found({query:"내부용"}),["입출금\n내부용"]);
  assert.deepEqual(found({query:"현금 내부용 입출금"}),["입출금\n내부용"]);
  assert.deepEqual(found({query:"매출   s-01",from:"2026-12-24",account:"party:p"}),["매출"]);
  assert.deepEqual(found({query:"매입 s-01"}),[]);
  assert.deepEqual(found({query:"s-01 매출",account:"party:q"}),[]);
  assert.deepEqual(found({query:"p-01 매입",from:"2026-12-24"}),[]);
  assert.deepEqual(found({account:"party:p"}),["매출"]);
  assert.deepEqual(found({from:"2026-12-24"}),["매출"]);
  assert.deepEqual(found({from:"2026-12-24",fixedMode:"include"}),["매입","매출"]);
  assert.deepEqual(found({to:"2026-12-21",fixedMode:"only"}),["매입"]);
  assert.deepEqual(found({from:"2026-12-24",fixedMode:"include",account:"party:p"}),["매출"]);
  assert.deepEqual(found({fixedMode:"only",query:"s-01"}),[]);
  assert.deepEqual(found({from:"2026-12-24",to:"2026-12-22",fixedMode:"include"}),[]);
  console.log("PASS fixed memos can span dates without bypassing account and text filters");
  assert.deepEqual(found({to:"2026-12-23",query:"같은 상호"}),["매입"]);
  assert.deepEqual(found({from:"2026-12-24",to:"2026-12-23"}),[]);
  assert.equal(rows[0].body,"매출");
  console.log("PASS internal book memos preserve party roles, pinned order, dates and multiline search");
}
import {activeClosingPeriods,isClosingDraft,closingSelection} from "../static/erp/closing.js";
{
  const report={party:"테스트",side:"sale",start:"2026-12-01",end:"2026-12-30",goods:7700,shipping:3257,total:10957};
  const selected={index:1,report,partyId:"S1"};
  const row={...report,name:report.party,party:"S1"};
  const records=[{...row,name:"다른 업체"},row];
  assert.equal(closingSelection(records),0);
  assert.equal(closingSelection(records,selected),1);
  assert.equal(closingSelection(records,{...selected,partyId:""}),1);
  assert.throws(()=>closingSelection(records,{...selected,partyId:"P1"}),/거래처 코드/);
  assert.throws(()=>closingSelection(records.slice(0,1),selected),/마감 대상/);
  assert.throws(()=>closingSelection([...records].reverse(),selected),/마감 대상/);
  for(const k of ["name","side","start","end","goods","shipping","total"])
    assert.throws(()=>closingSelection([row,{...row,[k]:null}],selected),/마감 대상/);
  console.log("PASS closing retains the selected settlement in a ZIP and rejects a different ledger or report");
}
assert.equal(isClosingDraft({label:"초안",issues:["미확정 전표"]}),true);
assert.equal(isClosingDraft({label:"초안",issues:["연결 누락"]}),false);
assert.equal(isClosingDraft({label:"상품",issues:["미확정 전표"]}),false);
import {priceReturnNote,recentLineSource,privateLineSource} from "../static/erp/ledger.js";
{
  const q={id:"Q",alias:"팬",side:"sale",active:true,party_id:"S",sku_id:"A",quantity:2,price:1000};
  const label=(change={},quote=q)=>privateLineSource({privateBasis:"Q",sku:"A",qty:"2",price:"1000",...change},[quote],"sale","S");
  assert.equal(label(),"전용 적용 중 · 팬");
  const current={...q,revision:2};
  assert.equal(label({},current),"전용 적용 중 · 팬 · 2차");
  assert.equal(label({privateBasis:"old"},current),"비교 기준 · 팬 · 2차 · 전용가격과 동일 · 전용 조건 미적용");
  assert.equal(label({price:"900"},current),"비교 기준 · 팬 · 2차 · 전용가격 대비 단가 -100원 · 공급가액 -200원");
  for(const change of [{qty:"3"},{privateBasis:undefined},{privateBasis:"old"}])
    assert.match(label(change),/전용 조건 미적용/);
  assert.equal(label({qty:"4",price:"999"}),"전용가격 대비 단가 -1원 · 공급가액 -4원");
  for(const change of [{active:false},{suspended:true},{side:"purchase"},{party_id:"X"},{sku_id:"B"}])
    assert.equal(label({},{...q,...change}),"");
  console.log("PASS per-line private price labels distinguish explicit selection and manual equality");
}
{
  const source={state:"posted",party_id:"A",sku_id:"sku",kind:"sale",price:1000,trade_date:"2026-12-20",reference:"S1"};
  const a={sku:"sku",price:"1000",appliedTerms:{recentId:"a"}},b={...a,appliedTerms:{recentId:"b"}};
  const entries=new Map([["a",source],["b",{...source,reference:"S2"}]]);
  const label=(row,day="2026-12-20")=>recentLineSource(row,entries,"sale","A",day);
  assert.match(label(a),/S1$/);
  assert.match(label(b),/S2$/);
  assert.match(label(b,"2026-12-19"),/거래일 확인/);
  entries.set("a",{...source,quantity:4});
  const pair={...a,qty:"4",appliedTerms:{...a.appliedTerms,qty:"4",recentPair:true}};
  assert.match(label(pair),/수량·단가/);
  assert.match(label({...pair,qty:"5"}),/단가만/);
  assert.match(label({...pair,appliedTerms:{...pair.appliedTerms,recentPair:false}}),/단가만/);
  const previous={...source,private_basis:"v1",private_alias:"이전 팬",private_revision:1};
  entries.set("a",previous);
  assert.match(label(a),/S1 · 당시 전용 조건 · 이전 팬 · 1차$/);
  for(const linked of ["balju_order","balju_line","balju_link","movement_id"]){
    entries.set("a",{...previous,[linked]:"linked"});
    assert.doesNotMatch(label(a),/이전 팬/);
  }
  entries.set("a",source);
  console.log("PASS recent manual item distinguishes historical private alias from current terms");
  for(const change of [{sku:"other"},{price:"1001"},{appliedTerms:null}])assert.equal(label({...a,...change}),"");
  for(const change of [{party_id:"B"},{kind:"purchase"},{state:"draft"},{reversal_id:"cancel"}]){
    entries.set("a",{...source,...change});
    assert.equal(label(a),"");
  }
  console.log("PASS manual line price labels follow selected source IDs even for identical prices");
}
{
  const sale={kind:"sale",state:"posted",quantity:5};
  const used={quantity:5,pending:2};
  assert.equal(priceReturnNote(sale,used),"반입 확정 3 · 반입 초안 2");
  assert.equal(priceReturnNote(sale,{...used,pending:5}),"반입 초안 5");
  assert.equal(priceReturnNote({...sale,kind:"purchase"},{...used,pending:0}),"전량 반출 완료");
  assert.equal(priceReturnNote({...sale,reversal_id:"cancel"},used),"");
  assert.equal(priceReturnNote(sale,undefined),"");
  assert.equal(priceReturnNote(sale,{quantity:3,pending:1},"상자"),"반입 확정 2 · 반입 초안 1 · 장부상 반입 가능 2상자");
  for(const invalid of [{pending:-1},{pending:6},{pending:1.5},{quantity:NaN},{quantity:6},{quantity:-1}])
    assert.equal(priceReturnNote(sale,{...used,...invalid},"개"),"반품 수량 확인 필요");
  console.log("PASS price references distinguish posted and pending returns without replacing original terms");
}

import {returnBalanceText,returnRemainderText,originalReturns,originalReturnHistory} from "../static/erp/ledger.js";

{
  const line={quantity:5,price:1100,tax:550,remaining:0};
  const used={quantity:2,tax:219,pending:1};
  assert.equal(returnRemainderText(line,used,"2","222"),"반품 후 원전표 잔여 수량 1 · 잔여 공급가액 1,100원 · 잔여 세액 109원 · 잔여 합계 1,209원");
  assert.match(returnRemainderText(line,used,"3","331"),/전량 반품/);
  for(const [cost_type,name,kind] of [["shipping","택배비","sale"],["fee","수수료","purchase"]]){
    const original={cost_type,kind,quantity:1,price:2961,tax:296,gross:3257};
    assert.equal(returnRemainderText(original,null,"1","296"),name+" 감액 후 잔여 0원 · 상품 수량 변동 없음");
    const source={...original,state:"posted",id:"fee"};
    const row={...original,cost_type:null,target_id:"fee",kind:kind+"_return",state:"draft"};
    assert.equal(returnReselectNotice(source,1,[source,row]),name+" 감액 가능액 0원 · 감액 초안 있음");
    assert.equal(returnReselectNotice(source,0,[source]),name+" 감액 가능액 3,257원");
    assert.match(returnReselectNotice(source,1,[source,{...row,tax:299}]),/확인하세요/);
    const history=originalReturnHistory([{row,state:"초안"}],null,source);
    assert.ok(history.includes(name+" 감액 내역"));
    assert.doesNotMatch(history,/수량|단가/);
    assert.match(history,/공급가액 2,961원 · 세액 296원 · 합계 3,257원/);
    for(const invalid of [{sku_id:1},{movement_id:2},{quantity:2},{gross:3260},{cost_type:"unknown"}])
      assert.equal(returnRemainderText({...original,...invalid},null,"1","296"),"");
    assert.equal(returnRemainderText(original,null,"1","299"),"");
    assert.equal(returnRemainderText(original,{quantity:1,tax:296},"1","0"),"");
    for(const undo of [true,false]){
      const amount=returnImpactHTML(kind+"_return",3257,296,undo,1,"",original);
      assert.ok(amount.total.includes((undo?"+":"-")+"3,257원"));
      assert.ok(amount.detail.startsWith(name+" · 공급가액 "));
      assert.doesNotMatch(amount.detail,/수량|3,260/);
      assert.deepEqual(returnImpactHTML(kind+"_return",3257n,296n,undo,1n,"",original),amount);
      for(const [gross,tax,qty] of [[3260n,296n,1n],[3257n,299n,1n],[3257n,296n,2n],[3257n,296n,"1"]])
        assert.match(returnImpactHTML(kind+"_return",gross,tax,undo,qty,"",original).detail,/확인 필요/);
    }
  }
  console.log("PASS single-charge returns use the exact original amount without merchandise counts");
  for(const [qty,tax] of [["4","331"],["3","330"],["2","332"],["2",""],["0","0"]])
    assert.equal(returnRemainderText(line,used,qty,tax),"");
  console.log("PASS return preview subtracts pending quantities and actual VAT, never cash payments");
}
{
  const a={id:"a",kind:"sale",party_id:"p",sku_id:"S",voucher_ref:"V"};
  const b={...a,id:"b"};
  const r={...a,id:"r",target_id:"a",kind:"sale_return",state:"posted",reference:"<RET>",trade_date:"2026-12-22",
    quantity:2,price:1000,tax:200,gross:2200};
  const data=[a,b,r,{...r,id:"c",reversal_id:"void",reversed_on:"2026-12-24"},{...r,id:"d",state:"draft"},
    {...r,id:"e",target_id:"b",reference:"NEXT"},{...r,id:"f",state:"discarded"},{...r,id:"g",party_id:"q"},
    {...r,id:"h",sku_id:"T"},{...r,id:"i",kind:"purchase_return"}];
  const history=originalReturns(new Map(data.map(row=>[row.id,row])));
  assert.deepEqual(history.get("a").map(e=>e.state),["확정","취소","초안"]);
  const html=originalReturnHistory(history.get("a"));
  assert.match(html,/&lt;RET&gt;.*취소 2026-12-24/);
  assert.match(html,/수량 2 · 단가 1,000원 · 세액 200원 · 합계 2,200원/);
  assert.doesNotMatch(html,/NEXT|<RET>/);
  assert.match(originalReturnHistory(history.get("b")),/NEXT/);
  assert.equal(originalReturnHistory(history.get("unknown")),"");
  const split={...r,credit_amount:1500,return_mode:"refund"};
  const summary=(attrs={},left=1100,pending=300)=>originalReturnHistory(
    [{row:{...split,...attrs},state:"확정"}],new Map([["r",{left,pending}]]));
  assert.match(summary(),/미결 감액 700원 · 환불 출금 대상 1,500원 · 처리 확정 400원 · 처리 초안 300원 · 추가 처리 가능 800원/);
  assert.match(summary({kind:"purchase_return"}),/환불 입금 대상/);
  assert.match(summary({return_mode:"carry"}),/다음 거래 차감 대상/);
  assert.match(summary({},100,300),/처리 잔액 재확인/);
  assert.doesNotMatch(summary({reversal_id:"void"}),/추가 처리 가능/);
  assert.doesNotMatch(summary({state:"draft"}),/처리 확정/);
  console.log("PASS original return history isolates same-product voucher lines, void dates and draft status");
}
// Returnable amounts exclude posted and pending units regardless of the unpaid balance.
{
  const original={kind:"sale",quantity:5,price:100,tax:7,remaining:0};
  const used={quantity:3,pending:2,tax:4};
  assert.equal(returnBalanceText(original,used),"반입 확정 1 · 반품 초안 2 제외 · 원전표 잔여 2 · 공급가액 200원 · 잔여 세액 3원 · 잔여 합계 203원");
  assert.match(returnBalanceText({...original,kind:"purchase"},{...used,pending:0}),/^반출 확정 3 · 원전표 잔여 2/);
  assert.match(returnBalanceText({...original,movement_id:"ship"},used),/회수 수량 별도 확인/);
  assert.equal(returnBalanceText(original), "");
  assert.equal(returnBalanceText(original,null,true),"원전표 잔여 5 · 공급가액 500원 · 잔여 세액 7원 · 잔여 합계 507원");
  assert.equal(returnBalanceText({...original,cost_type:"shipping"},null,true),"");
  assert.equal(returnBalanceText(original,used,true),returnBalanceText(original,used));
  assert.match(returnBalanceText({...original,kind:"purchase",movement_id:"x"},null,true),/잔여 합계 507원.*회수 수량 별도 확인/);
  assert.equal(returnBalanceText(original,{...used,quantity:5}), "");
}

import {historyLineContext} from "../static/erp/ledger.js";
{
  const result={reference:"Q",serial:1,date:"2026-12-30"};
  const row={id:"e",reference:"Q",serial:1,trade_date:result.date,kind:"sale",quick_entry:true,
    quantity:2,price:2993,tax:604,gross:6590,sku_id:"p",party_id:"A",memo:"내부",slip_note:"비공개"};
  const product={id:"p",code:"P",name:"팬 <테스트>",unit:"개"};
  const show=(patch={},products=[product],html=false)=>historyLineContext({entries:[{...row,...patch}],products},"e",result,html);
  {
    const source={id:"original",kind:"sale",state:"posted",trade_date:"2026-02-01",party:"예시 <거래처>",reference:"A&B"};
    const copied={...row,copy_origin_id:source.id};
    const label=(entries,html=false)=>historyLineContext({entries:[copied,...entries]},"e",result,html);
    assert.equal(label([source]),"복사 원본 · 2026-02-01 · 매출 · 예시 <거래처> · A&B");
    assert.match(label([source],true),/예시 &lt;거래처&gt; · A&amp;B/);
    const favorite={...copied,quick_favorite:true};
    const html=historyLineContext({entries:[favorite,source],products:[product]},"e",result,true);
    assert.match(html,/복사 원본.*A&amp;B<br>P · 팬 &lt;테스트&gt; · 수량 2개 · 단가 .*2,993원.*세액 .*604원.*합계 .*6,590원/);
    assert.doesNotMatch(html,/비공개|내부/);
    console.log("PASS favorite copy history keeps quick item amounts and original together");
    const voucher={...source,voucher_ref:"V<1>",voucher_line:"2",voucher_count:3};
    assert.equal(label([voucher]),"복사 원본 · 2026-02-01 · 매출 · 예시 <거래처> · V<1> · 2/3 (A&B)");
    assert.ok(label([voucher],true).endsWith("V&lt;1&gt; · 2/3 (A&amp;B)"));
    assert.ok(label([{...voucher,voucher_line:"1",reference:"V<1>"}]).endsWith("V<1> · 1/3"));
    console.log("PASS copy history preserves voucher number and original item position");
    assert.match(label([{...source,reversal_id:"later"}]),/원본 취소$/);
    const current=copyOrigin=>historyLineContext({entries:[copied,source]},"e",{...result,copyOrigin});
    assert.match(current({id:source.id,canceled:true}),/원본 취소$/);
    assert.doesNotMatch(current({id:source.id,canceled:false}),/원본 취소|확인 필요/);
    for(const status of [null,{id:source.id,canceled:null},{id:"other",canceled:true}])
      assert.match(current(status),/원전표 확인 필요$/);
    assert.match(label([{...source,id:"other"}]),/원전표 확인 필요$/);
    assert.match(label([source,source]),/원전표 확인 필요$/);
    console.log("PASS direct copy history resolves the original ID and escapes internal labels");
  }
  for(const kind of ["purchase","sale"]){
    assert.equal(show({kind}),"P · 팬 <테스트> · 수량 2개 · 단가 2,993원 · 공급가액 5,986원 · 세액 604원 · 합계 6,590원");
    assert.match(show({kind},[product],true),/&lt;테스트&gt;.*data-amount="positive">2,993원.*6,590원/);
  }
  for(const patch of [{serial:2},{kind:"expense"},{kind:"sale_return"},{quick_entry:false},{target_id:"s"},
      {gross:6591},{quantity:0},{sku_id:null},{manual_group:"m"},{balju_link:"m"}])assert.equal(show(patch),"");
  assert.doesNotMatch(show({},[product,product]),/테스트/);
  assert.doesNotMatch(show({},[]),/테스트/);
  assert.match(show({tax:0,gross:5986},[product],true),/data-amount="zero">0원/);
  console.log("PASS F9 history identifies the selected standalone trade and displays stored amounts");
}
{
  const result={reference:"A",serial:2,date:"2026-12-22"};
  const line={id:"2",serial:2,reference:"A",trade_date:result.date,sku_id:"P",gross:9000,balju_order:"SO",balju_line:"10"};
  const finance={entries:[line],products:[{id:"P",code:"P1",name:"팬"}]};
  assert.equal(historyLineContext(finance,"2",result),"P1 · 팬 · 9,000원 · 발주모아 SO · 주문행 10");
  assert.equal(historyLineContext(finance,"1",result),"");
  for(const patch of [{serial:1},{reference:"B"},{date:"2026-12-23"}])
    assert.equal(historyLineContext(finance,"2",{...result,...patch}),"");
  const parent={...line,id:"orig",reference:"<원매출>",kind:"sale",party_id:"S"};
  const back={...line,kind:"sale_return",target_id:parent.id,party_id:"S",balju_line:null,balju_order:null,quantity:2};
  const history=(change={},html=false)=>historyLineContext({entries:[parent,{...back,...change}],
    products:[{...finance.products[0],unit:"개"}]},"2",result,html);
  assert.equal(history(),"원매출 <원매출> · P1 · 팬 · 반품 수량 2개 · -9,000원 · 발주모아 SO · 주문행 10");
  assert.match(history({},true),/&lt;원매출&gt;.*data-amount="negative">-9,000원/);
  assert.equal(history({gross:-9000}),history());
  for(const change of [{party_id:"other"},{sku_id:"other"},{kind:"purchase_return"},{target_id:"other"}])
    assert.equal(history(change),"");
  assert.doesNotMatch(history({balju_line:"11"}),/원매출|주문행 10/);
  const trade={...parent,state:"posted",price:2961,party_code:"S1"};
  const quick={...back,quick_entry:true,price:2961,party_code:"S1",target:trade.reference};
  const context=(change={},entries=[trade],products=finance.products)=>
    historyLineContext({entries:[...entries,{...quick,...change}],products},"2",result);
  assert.match(context(),/원매출.*발주모아 SO · 주문행 10/);
  assert.doesNotMatch(context({},[trade],[...finance.products,...finance.products]),/P1|팬/);
  for(const patch of [{price:2960},{target:"other"},{balju_line:"11"},{party_code:"S2"},{sku_id:"Q"}])
    assert.equal(context(patch),"원전표 연결 확인 필요");
  assert.equal(context({},[trade,trade]),"원전표 연결 확인 필요");
  assert.match(context({},[{...trade,reversal_id:"r",reversed_on:trade.trade_date}]),/원전표 취소일 2026-/);
  console.log("PASS quick returns suppress ambiguous order and origin references in voucher history");
}
{
  const result={reference:"PAY",serial:9,date:"2026-12-30"};
  for(const [kind,side,label] of [["sale","receipt","수금액"],["purchase","payment","지급액"]]){
    const source={kind,id:"src",trade_date:"2026-12-27",party_id:"A",party_code:"P",reference:"<SRC>",state:"posted",
      balju_order:"<SO>",balju_line:"B-3",reversal_id:"rev",reversed_on:"2026-12-31"};
    const payment={id:"p",reference:"PAY",serial:9,kind:side,party_id:"A",party_code:"P",target_id:"src",target:"<SRC>",
      quick_entry:true,state:"posted",trade_date:result.date,quantity:1,price:3257,tax:0,gross:3257,book_id:"b",book:"금고<1>"};
    const book={id:"b",opening_date:"2026-12-25",name:"금고<1>"};
    const context=(patch={},entries=[source],books=[book],html=false)=>
      historyLineContext({entries:[...entries,{...payment,...patch}],books},"p",result,html);
    const text=context();
    assert.ok(text.includes(label+" 3,257원"));
    assert.match(text,/금고<1>/);
    assert.match(text,/원전표 취소일 2026-12-31/);
    assert.match(text,/발주모아 <SO> · 주문행 B-3/);
    assert.ok(context({state:"draft"}).includes("초안 "+label));
    const escaped=context({reversal_id:"c",reversed_on:result.date},[source],[book],true);
    assert.match(escaped,/&lt;SRC&gt;.*취소 전 .*3,257원.*금고&lt;1&gt;/);
    assert.doesNotMatch(escaped,/<SO>|<SRC>|<1>|세액|3,260/);
    assert.match(context({},[source],[book,book]),/장부 재확인/);
    assert.match(context({book:"다름"}),/장부 재확인/);
    for(const patch of [{party_id:"p"},{target:"mismatch"},{balju_line:"B-2"},{target_id:"missing"},
        {quantity:2},{price:3256,tax:1},{gross:3258},{sku_id:"SKU"}])
      assert.equal(context(patch),"원전표 연결 확인 필요");
    assert.equal(context({},[source,source]),"원전표 연결 확인 필요");
    assert.equal(context({serial:10}),"");
    assert.equal(context({quick_entry:false}),"");
  }
  console.log("PASS quick settlement audit isolates payment amounts, verifies books and identifies only the matching canceled original");
  console.log("PASS history order context matches the same entry, date, reference and serial");
}
{
  const result={reference:"R",date:"2026-12-30",serial:7};
  const original={id:"1",kind:"purchase",party_id:"P",sku_id:"A",reference:"<WH>",manual_stock_id:"W"};
  const back={id:"2",reference:"R",trade_date:result.date,serial:7,party_id:"P",sku_id:"A",target_id:"1",
    kind:"purchase_return",quantity:1,gross:3260,tax:299,state:"draft"};
  const history=(change={},source={},html=false)=>historyLineContext({entries:[{...original,...source},{...back,...change}],
    products:[{id:"A",code:"A",unit:"개"}]},"2",result,html);
  assert.equal(history(),"원매입 <WH> · A · 반품 수량 1개 · 초안 공급가액 -2,961원 · 세액 -299원 · 합계 -3,260원");
  assert.match(history({state:"posted",reversal_id:"x"},{},true),/&lt;WH&gt;.*취소 전 공급가액 .*negative">-2,961원.*negative">-299원.*negative">-3,260원/);
  assert.match(history({tax:0,state:"posted"}),/공급가액 -3,260원 · 세액 0원 · 합계 -3,260원/);
  for(const patch of [{sku_id:"B"},{party_id:"Q"},{kind:"sale"},{balju_order:"O"},{balju_line:"L"},{movement_id:"M"},{balju_link:"X"}])
    assert.equal(history({},patch),"");
  assert.equal(history({balju_link:"X"}),"");
  assert.equal(history({target_id:null}),"");
  console.log("PASS manual return history shows signed supply, tax and total only for the matched source");
}
{
  const result={reference:"R",date:"2026-12-30",serial:3};
  for(const [kind,side,cost_type,label,action] of [["sale","매출","shipping","택배비","반입"],["purchase","매입","fee","수수료","반출"]]){
    const base={id:"src",reference:"<C>",trade_date:"2026-12-28",state:"posted",party_id:"p",party_code:"P",
      kind,cost_type,quantity:1,price:2961,tax:296,gross:3257};
    const credit={...base,id:"back",serial:3,trade_date:result.date,kind:kind+"_return",reference:"R",quick_entry:true,
      target_id:base.id,target:base.reference,cost_type:null};
    const entries=new Map([[base.id,base],[credit.id,credit]]);
    const context=(changes={},source=base,html=false)=>historyLineContext({entries:[source,{...credit,...changes}]},credit.id,result,html);
    assert.equal(context(),label+" 감액 · 원"+side+" <C> · 공급가액 -2,961원 · 세액 -296원 · 합계 -3,257원");
    assert.match(context({},{...base,reversal_id:"r",reversed_on:result.date}),/원전표 취소일 2026-12-30/);
    assert.match(context({state:"draft"}),/초안 공급가액 -2,961원/);
    assert.match(context({reversal_id:"rev",reversed_on:result.date},base,true),/&lt;C&gt;.*취소 전 공급가액 .*negative">-2,961원.*negative">-296원.*negative">-3,257원/);
    assert.doesNotMatch(context(),/수량|미지정|단가/);
    assert.ok(linkedTradeButton(credit,0,entries).includes(action+" · "+label+" 감액"));
    assert.ok(quickHistoryOrigin(credit,entries).includes(label+" 감액"));
    const held=(change={},source=base)=>{
      const entry={...credit,author:3,state:"draft",...change};
      return quickReviewHolds([{entry,status:"draft"}],{actor:3,parties:[],
        finance:{books:[],products:[],entries:[source,entry]}}).get(entry.id);
    };
    assert.equal(held(),label+" 감액 · 장부에서 원전표와 감액 내역 확인 필요");
    assert.equal(held({tax:300}),"원전표 연결 확인 필요");
    assert.equal(held({author:4}),"작성자와 초안 상태 확인 필요");
    assert.equal(held({bank_ref:"b"}),"통장 연결 내역 확인 필요");
    for(const change of [{tax:295},{gross:3260},{party_code:"X"},{party_id:"wrong"},{movement_id:"m"},{quantity:2},{target:"unknown"}]){
      assert.equal(context(change),"원전표 연결 확인 필요");
      assert.equal(quickHistoryOrigin({...credit,...change},entries),"원전표 연결 확인 필요");
    }
    const original=historyLineContext({entries:[base]},base.id,{reference:base.reference,serial:base.serial,date:base.trade_date});
    assert.equal(original,label+" · 공급가액 2,961원 · 세액 296원 · 합계 3,257원");
  }
  console.log("PASS quick and linked charge histories verify exact source and separate credit amounts from stock units");
}
import {ledgerReferenceIndex,ledgerLineLookup} from "../static/erp/ledger.js";
{
  const parent={id:"r",reference:"RT  02",kind:"sale_return",party_id:"P",state:"posted",return_mode:"carry"};
  const entry={kind:"sale_credit",credit_source_id:"r",party_id:"P",target_id:"t",target:"T",balju_line:"L1"};
  const query='원반품번호："RT  02" 원전표행번호:T 주문행:L1';
  const check=(q,changes={},factor=1)=>{
    const get=returnReferenceLookup(new Map([["r",{...parent,...changes}]]),[{id:"r",factor}]);
    return ledgerLineLookup(q,[],get)({entry,search:[q]});
  };
  assert.ok(check(query));
  assert.ok(check(query,{reversal_id:"rev"}));
  for(const changes of [{party_id:"other"},{kind:"purchase_return"},{state:"draft"},{return_mode:"refund"}])
    assert.ok(!check(query,changes));
  for(const bad of ['원반품번호:"RT 02"','원반품번호:"rt  02"','원반품번호:T','원반품번호:""',query+" 주문행:L2"])
    assert.ok(!check(bad));
  assert.ok(!check(query,{},-1));
  for(const kind of ["sale","purchase"]){
    const source={kind,id:"s",party_id:"A",sku_id:"P",state:"posted",reference:"S",balju_order:"SO  1",balju_line:"U 1"};
    const ret={id:"t",kind:kind+"_return",party_id:"A",sku_id:"P",target_id:"s",state:"posted",quantity:2};
    const q='원주문번호:"SO  1" 원주문행："U 1"';
    const get=returnReferenceLookup(new Map([["s",source]]),[{id:"s",factor:1}]);
    for(const test of [(text,e)=>journalLineMatcher(text,new Map(),new Map(),()=>[],[],get)(e),
        (text,e)=>partyLedgerLookup(text,[],new Map(),[],get)({entry:e,search:[]})]){
      assert.ok(test(q,ret));
      assert.ok(test(q,{...ret,reversal_id:"cancel",factor:-1}));
      for(const change of [{party_id:"B"},{sku_id:"X"},{target_id:"other"},{kind},{state:"draft"},{balju_line:"U 10"}])
        assert.ok(!test(q,{...ret,...change}));
      for(const wrong of [q.replace("U 1","U 10"),q.replace("SO  ","SO "),q.replaceAll("원주문","주문"),'원주문행:""'])
        assert.ok(!test(wrong,ret));
    }
  }
  console.log("PASS explicit original order filters isolate linked item returns including cancellation history");
  console.log("PASS refund source references stay distinct from the credit target and order line");
}
{
  const entry={target_id:"parent",target:"QA  S-02",reference:"RET-01",balju_line:"L1"};
  const match=(q,patch={})=>ledgerLineLookup(q)({entry:{...entry,...patch},search:[q]});
  assert.ok(match('원전표행번호："QA  S-02" 전표행번호:RET-01 주문행:L1'));
  assert.ok(match("원전표행번호:S-02",{target:"S-02"}));
  assert.ok(!match('원전표행번호:"QA  S-02"',{target_id:null}));
  for(const q of ['원전표행번호:"QA S-02"','원전표행번호:"QA  s-02"','원전표행번호:"QA  S-02" 주문행:L2',
      '원전표행번호:"QA  S-02','원전표행번호:RET-01','원전표행번호:','원전표행번호:""'])
    assert.ok(!match(q));
  console.log("PASS exact original line references in linked ledger rows preserve spaces and respect order lines");
}
{
  const rows=[{reference:"USE-A",memo:"RET-A"},{reference:"RET-A"}];
  assert.equal(ledgerReferenceIndex(rows," RET-A "),1);
  assert.equal(ledgerReferenceIndex(rows,"ret-a"),-1);
  assert.equal(ledgerReferenceIndex([...rows,{...rows[1],factor:-1}],"RET-A"),-1);
  assert.equal(ledgerReferenceIndex([{displayLines:[{voucher_ref:"X"},{voucher_ref:"X"}]}],"X"),0);
  assert.equal(ledgerReferenceIndex(rows,""),-1);
  const entry={bank_ref:"TX-01",reference:"R1",party_code:"S1"};
  const books=[{id:"cash",profile:{book_no:731}},{id:"other",profile:{book_no:7310}}];
  const lookup=ledgerLineLookup("장부번호：731 통장거래번호:TX-01 거래처코드:S1",books);
  assert.ok(lookup({entry:{...entry,book_id:"cash"},search:[]}));
  for(const book_id of ["other",null,undefined])
    assert.ok(!lookup({entry:{...entry,book_id},search:["장부번호:731"]}));
  for(const q of ["장부번호:","장부번호:73","장부번호:731 장부번호:7310"])
    assert.ok(!ledgerLineLookup(q,books)({entry:{...entry,book_id:"cash"},search:[q]}));
  const match=q=>ledgerLineLookup(q)({entry,search:["메모 TX-01"]});
  assert.ok(match("통장거래번호：TX-01 거래처코드:S1 전표번호:R1 메모"));
  for(const q of ["통장거래번호:","통장거래번호:tx-01","통장거래번호:TX-0","통장거래번호:TX-01 전표번호:TX-01",
    "통장거래번호:TX-01 통장거래번호:TX-02"])assert.equal(match(q),false);
  assert.equal(ledgerReferenceIndex([...rows,entry],"TX-01"),2);
  assert.equal(ledgerReferenceIndex([entry,{reference:"TX-01"}],"TX-01"),1);
  assert.equal(ledgerReferenceIndex([entry,entry,entry],"TX-01"),-1);
}
import {returnReversalLimits,lastReturnActivity} from "../static/erp/ledger.js";
{
  const trade={id:"T",kind:"sale",party_id:"P",trade_date:"2026-12-01"};
  const receipt={id:"R",kind:"receipt",target_id:"T",party_id:"P",state:"posted",trade_date:"2026-12-05"};
  assert.equal(lastReturnActivity(trade,[receipt]),"2026-12-05");
  assert.equal(lastReturnActivity(trade,[{...receipt,reversed_on:"2026-12-06"},
    {...receipt,state:"draft",trade_date:"2026-12-07"},{...receipt,target_id:"Z",trade_date:"2026-12-08"}]),"2026-12-06");
}
import {returnExclusions,returnPickerStatus,originalChargeTerms} from "../static/erp/ledger.js";
{
  const shipping={kind:"sale",id:"freight",cost_type:"shipping",quantity:1,price:2961,tax:296,gross:3257,
    party_id:"S",trade_date:"2026-12-20",reference:"PORT",freightOrder:"SO-1"};
  const candidate=entry=>({entry,search:originalChargeTerms(entry),amounts:{합계:entry.gross},quantities:{원합계:entry.gross}});
  const charge=candidate(shipping),fee=candidate({...shipping,id:"fee",cost_type:"fee",freightOrder:null});
  const product=candidate({...shipping,id:"item",sku_id:"pan",cost_type:null,freightOrder:null,balju_line:"U1"});
  for(const lookup of [returnLookup,settlementLookup]){
    for(const label of ["배송비","택배비"]){
      assert.ok(lookup("주문번호:SO-1 "+label)(charge));
      assert.ok(lookup("전표번호:PORT "+label)(candidate({...shipping,freightOrder:null})));
      assert.ok(!lookup("주문행:U1 "+label)(charge));
      assert.ok(!lookup(label)(product));
      assert.ok(!lookup(label)(fee));
      assert.ok(!lookup(label)(candidate({...shipping,gross:3260})));
    }
  }
  assert.ok(returnLookup("택배비 원합계:3257")(charge));
  assert.ok(settlementLookup("배송비 합계:3257")(charge));
  assert.ok(!returnLookup("원수량:1")(charge));
  const status=rows=>returnPickerStatus(rows,rows);
  assert.equal(status([charge]),"감액 가능 1건 · 완납 전표도 선택할 수 있습니다.");
  assert.equal(status([product,fee]),"반품 가능 1건 · 감액 가능 1건 · 완납 전표도 선택할 수 있습니다.");
  assert.equal(status([{...fee,dateIssue:"마감"}]),"감액일 확인 1건");
  const blocked={...charge,blocked:"택배비 감액 가능액 0원 · 감액 초안 있음"};
  assert.equal(status([blocked]),blocked.blocked+" 1건");
  assert.equal(status([product,{...fee,dateIssue:"마감"},blocked]),"반품 가능 1건 · 감액일 확인 1건 · "+blocked.blocked+" 1건");
  const check=returnPickerReview({finance:{entries:[]}},"2026-12-19",null,"2026-12-21");
  assert.match(check(shipping),/^택배비 감액일 2026-12-19 입력 불가 · 원전표 거래일 2026-12-20/);
  assert.match(check(fee.entry),/^수수료 감액일/);
  assert.match(check(product.entry),/^반품일/);
  console.log("PASS source pickers match verified shipping aliases without treating charge credits as returned units");
}
import {settlementPlanChange} from "../static/erp/ledger.js";
{
  const plan={method:"bank",book:"a"};
  const row={id:"source",state:"posted",kind:"purchase",payment_plan:plan,trade_date:"2026-12-23",balju_line:"line1"};
  const book={id:"a",name:"사업",profile:{book_no:21},balance:500,opening_date:"2026-12-01"};
  const check=(patch={},books=[book])=>settlementPlanChange(row,{...row,...patch},[book],books);
  assert.equal(check({remaining:40},[{...book,balance:600}]),"");
  assert.equal(check({balju_line:"line2",payment_plan:null}),"");
  for(const payment_plan of [null,{...plan,book:"b"},{...plan,method:"cash"}])
    assert.match(check({payment_plan}),/결제 예정/);
  for(const books of [[],[{...book,name:"개인"}],[{...book,profile:{book_no:22}}]])
    assert.match(check({},books),/이름 또는 번호/);
  assert.match(settlementPlanChange({...row,payment_plan:null},row,[book],[book]),/결제 예정/);
  console.log("PASS settlement reselection detects planned book and method changes independently of cash balance");
  for(const other of [{...book,name:"중복"},book]){
    assert.match(check({},[book,other]),/결제 예정/);
    assert.match(settlementPlanChange(row,row,[book,other],[book]),/결제 예정/);
  }
  for(const patch of [{opening_date:"2026-11-30"},{opening_date:"2026-12-24"},{feed:{bank:"가상"}}])
    assert.match(check({},[{...book,...patch}]),/결제 예정/);
  const feed={...book,feed:{bank:"가상",suffix:"1234",mode:"test"}};
  assert.equal(settlementPlanChange(row,row,[feed],[{...feed,feed:{...feed.feed,balance:999}}]),"");
  assert.match(settlementPlanChange(row,row,[feed],[{...feed,feed:{...feed.feed,suffix:"4567"}}]),/결제 예정/);
  const cash={...row,payment_plan:{...plan,method:"cash"}};
  assert.match(settlementPlanChange(cash,cash,[feed],[feed]),/결제 예정/);
  assert.equal(check({},[{...book,id:"b"},book]),"");
  console.log("PASS a planned book must be unique and eligible on both reads even when the actual payment uses another book");
}
import {voucherCatalogChange} from "../static/erp/ledger.js";
{
  const row={party_id:"p",sku_id:"s"};
  const catalog=(party={},sku={})=>({parties:[{id:"p",code:"P",trade_side:"sale",...party}],
    finance:{products:[{id:"s",code:"A",unit:"개",...sku}]}});
  const check=(after,line=row)=>voucherCatalogChange(line,catalog(),after);
  assert.equal(check(catalog({name:"새 이름"},{name:"새 품명"})),"");
  for(const party of [{code:"Q"},{trade_side:"purchase"},{id:"other"}])
    assert.match(check(catalog(party)),/거래처/);
  for(const sku of [{code:"B"},{unit:"세트"},{id:"other"}])
    assert.match(check(catalog({},sku)),/품목코드/);
  assert.equal(check(catalog({},{id:"other"}),{party_id:"p"}),"");
  for(const side of ["party","sku"]){
    const dup=catalog();
    const rows=side==="party"?dup.parties:dup.finance.products;
    rows.push({...rows[0],code:"겹침"});
    const reason=side==="party"?/거래처/:/품목코드/;
    assert.match(check(dup),reason);
    assert.match(voucherCatalogChange(row,dup,catalog()),reason);
  }
  console.log("PASS reselect checks party role, partner and item codes and sales unit independently of IDs");
}
import {settlementReviewBlock} from "../static/erp/ledger.js";
{
  const base={id:"s",kind:"sale",state:"posted",balju_line:"01",free:500n,remaining:700};
  const check=(...rows)=>settlementReviewBlock(base,{rows});
  assert.equal(check({...base}),"");
  assert.match(check({...base,free:100n}),/500원 → 100원/);
  assert.match(check({...base,remaining:500}),/잔액/);
  for(const patch of [{balju_line:"02"},{id:"other"},{reversal_id:"r"},{party_id:"P"}])
    assert.match(check({...base,...patch}),/원전표/);
  assert.ok(check());
  console.log("PASS settlement stale original and balance block on cancelled reselection");
}
import {quickSettlementReview,settlementAvailabilityChange,settlementReselectNotice,returnReselectNotice} from "../static/erp/ledger.js";
{
  const base={id:"a",state:"posted",kind:"sale",quantity:2};
  const line={target_id:"a",kind:"sale_return",quantity:1,tax:0,state:"draft"};
  assert.match(returnReselectNotice(base,2,[base,line]),/2 → 1/);
  assert.match(returnReselectNotice(base,1,[base,{...line,state:"discarded"}]),/1 → 2/);
  assert.match(returnReselectNotice(base,2,[base,{...line,quantity:2}]),/2 → 0/);
  assert.equal(returnReselectNotice(base,2,[base,{...line,target_id:"b"}]),"");
  assert.match(returnReselectNotice(base,2,[{...base,reversal_id:"cancel"}]),/취소/);
  const taxed={...base,tax:200,balju_line:"A"};
  const notice=rows=>returnReselectNotice(taxed,1,[taxed,...rows],null,[],102);
  const prior={...line,tax:98},replacement={...line,tax:101};
  assert.equal(notice([prior,{...replacement,target_id:"b"}]),"");
  assert.equal(notice([{...prior,state:"discarded"},replacement]),"잔여 세액 변경 · 102원 → 99원");
  assert.equal(notice([{...replacement,state:"posted"}]),"잔여 세액 변경 · 102원 → 99원");
  assert.match(notice([]),/1 → 2.*102원 → 200원/);
  console.log("PASS return reselection detects a replacement tax on the same quantity and original line");
  const linked={...base,movement_id:"ship"};
  const ship={action_id:"ship",operation:"ship",reservation_id:"r",party_id:"p",sku_id:"s",created_at:"2026-01-01"};
  const back={...ship,operation:"return",action_id:"back",quantity:3,created_at:"2026-01-02"};
  assert.equal(returnReselectNotice(linked,2,[linked],1,[ship,back]),"회수분 중 반입 가능 변경 · 1 → 2");
  assert.equal(returnReselectNotice(linked,2,[linked],3,[ship,back]),"");
  assert.match(returnReselectNotice(linked,2,[linked],1,[ship,{...back,sku_id:"other"}]),/1 → 0/);
  console.log("PASS linked returns cap refreshed recoveries by original room");
  console.log("PASS return reselection compares remaining units on the original row only");
}
{
  const original={kind:"sale",id:"original",party_id:"S",state:"posted",remaining:1100,free:1100n,trade_date:"2026-12-01"};
  const notice=entries=>settlementReselectNotice(original,entries,
    quickSettlementReview(entries,"receipt","2026-12-27","S",original.id));
  for(const remaining of [0,"0"])
    assert.equal(notice([{...original,remaining}]),"확정 내역 반영 후 미결 잔액이 0원입니다.");
  for(const patch of [{remaining:null},{remaining:0,reversal_id:"X"},{remaining:0,party_id:"other"}])
    assert.equal(notice([{...original,...patch}]),"");
  assert.equal(notice([original,{target_id:"original",state:"draft",gross:1100}]),"기존 원전표는 초안에 잔액이 모두 배정되어 제외했습니다.");
  console.log("PASS fully applied settlement originals stay distinct from draft allocations and reversals");
  const payment={state:"posted",target_id:original.id,trade_date:"2026-12-10",reversed_on:"2026-12-20",gross:1100};
  const review={rows:[original]};
  const check=(before,after,date)=>settlementReselectNotice(original,after,review,date,before);
  assert.equal(check([original],[original,payment],"2026-12-02"),"2026-12-02 배정 한도 변경 · 1,100원 → 0원");
  assert.equal(check([original,payment],[original],"2026-12-19"),"2026-12-19 배정 한도 변경 · 0원 → 1,100원");
  assert.equal(check([original],[original,payment],"2026-12-20"),"");
  const partial={...payment,gross:2000};
  const trade={...original,free:3800n,remaining:5000};
  const history=[partial];
  const limit=settlementDateLimit(trade,history);
  assert.equal(limit("2026-12-20"),3800n);
  assert.equal(limit("2026-12-10"),3000n);
  assert.equal(settlementReselectNotice(trade,[trade,partial],{rows:[trade]},"2026-12-10",history),"");
  console.log("PASS settlement reselection detects a changed date limit even at unchanged current balance");
}
{
  const line={id:"S",state:"posted",kind:"sale",free:1100n};
  const buy={...line,kind:"purchase",free:750n};
  assert.equal(settlementAvailabilityChange(line,{...line,free:750n}),"수금 가능 금액 변경 · 1,100원 → 750원");
  assert.equal(settlementAvailabilityChange(buy,{...buy,free:1100n}),"지급 가능 금액 변경 · 750원 → 1,100원");
  for(const next of [undefined,line,buy,{...line,free:0n},{...line,id:"X",free:200n},{...line,reversal_id:"R",free:200n}])
    assert.equal(settlementAvailabilityChange(line,next),"");
  console.log("PASS settlement reselect compares availability only for the same open original");
}
import {journalReturnDateChoice} from "../static/erp/ledger.js";
import {repeatedTradeReview,repeatedChargeWarning,previousTradeState,refreshedCashDraft} from "../static/erp/ledger.js";
{
  const a={id:"a",reference:"CONT",state:"draft",kind:"sale",party_id:"P",sku_id:"S",
    trade_date:"2026-12-23",quantity:1,price:2961,tax:299,gross:3260};
  const post={...a,state:"posted",remaining:0};
  assert.equal(previousTradeState([a],[a]),"draft");
  assert.equal(previousTradeState([a],[post]),"posted");
  assert.equal(previousTradeState([{...a,no_proof:true}],[{...post,no_proof:false}]),"unknown");
  assert.equal(previousTradeState([a],[{...post,slip_note:"변경"}]),"unknown");
  assert.equal(previousTradeState([a],[{...post,reversal_id:"R"}]),"reversed");
  assert.equal(previousTradeState([a],[{...post,id:"other"}]),"missing");
  for(const changed of [{tax:296},{manual_stock_id:"W"},{memo:"변경"},{party_id:"Q"},
    {balju_line:"1"},{manual_group:"a"},{state:"draft",reversal_id:"R"}]){
    assert.equal(previousTradeState([a],[{...post,...changed}]),"unknown");
  }
  const first={...a,manual_group:"a",voucher_ref:"CONT",voucher_count:2,voucher_line:1};
  const second={...first,id:"b",voucher_line:2,sku_id:"S2"};
  const group=[first,second],one={...first,state:"posted"},two={...second,state:"posted"};
  assert.equal(previousTradeState(group,[two,one]),"posted");
  for(const rows of [[one],[two,first],[one,one],[one,{...two,voucher_count:1}],
    [one,{...two,reversal_id:"R"}],[one,{...two,price:2960}]])
    assert.equal(previousTradeState(group,rows),"unknown");
  assert.equal(previousTradeState(group,[]),"missing");
  assert.equal(previousTradeState([{...a,balju_order:"A"}],[]),"unknown");
  console.log("PASS continued trades refresh the status of the exact saved manual voucher only");
}
{
  const entry={kind:"sale",state:"draft",party_id:"P",trade_date:"2026-12-23",memo:"배송",cost_type:"shipping",price:3000,tax:300,quantity:1};
  const fields={kind:{value:"sale"},party:{value:"P"},date:{value:entry.trade_date},memo:{value:" 배송 "},
    costType:{value:"shipping"},price:{value:"3000"},tax:{value:"300"}};
  assert.match(repeatedChargeWarning(entry,fields),/배송비.*3,300원/);
  for(const change of [{kind:"purchase"},{party_id:"Q"},{trade_date:"2026-12-24"},{memo:"별도"},
      {cost_type:"fee"},{price:3010},{tax:0},{balju_link:"A"},{balju_line:"B"},{balju_order:"SO"},{movement_id:"C"},
      {state:"posted"},{reversal_id:"D"},{sku_id:"X"},{manual_stock_id:"W"}])
    assert.equal(repeatedChargeWarning({...entry,...change},fields),"");
  for(const price of ["","3e3","3000.0"])assert.equal(repeatedChargeWarning(entry,{...fields,price:{value:price}}),"");
  console.log("PASS repeat shipping or fee warnings stay within the same manual charge");
}
import {repeatedCashWarning,repeatedCategoryChange} from "../static/erp/ledger.js";
{
  const memo={category:"old",name:"배송",kind:"memo"},budget={category:"budget",name:"배송",kind:"budget"};
  const seasonal={category:"season",name:"기획",kind:"memo"};
  const active=[{...memo,name:"운송",id:"a"},{...budget,id:"b"},{...seasonal,id:"c"},{...memo,id:"d",retired:true}];
  const previous={slip_category:memo,slip_categories:[memo,budget,seasonal]};
  assert.equal(repeatedCategoryChange(previous,active,["a","c","b"]),"");
  assert.equal(repeatedCategoryChange({slip_category:memo},active,["a"]),"");
  assert.equal(repeatedCategoryChange({},active,[]),"");
  assert.equal(repeatedCategoryChange(previous,active,["d"]),"");
  assert.equal(repeatedCategoryChange(previous,active,["missing"]),"");
  assert.equal(repeatedCategoryChange(previous,active,["b","a","c"]),
    "대표 거래범주 변경 · 직전 적요범주 · 배송 외 2건 → 현재 예산범주 · 배송 외 2건");
  assert.equal(repeatedCategoryChange(previous,active,["a","c"]),"거래범주 해제 · 예산범주 · 배송");
  assert.equal(repeatedCategoryChange({slip_categories:[memo,budget]},active,["a","c"]),
    "거래범주 추가 · 적요범주 · 기획 / 거래범주 해제 · 예산범주 · 배송");
  assert.equal(repeatedCategoryChange({},active,["a"]),"대표 거래범주 변경 · 직전 미지정 → 현재 적요범주 · 운송");
  assert.equal(repeatedCategoryChange({slip_category:memo},active,[]),"대표 거래범주 변경 · 직전 적요범주 · 배송 → 현재 미지정");
  console.log("PASS repeated voucher compares category identities across versions and keeps secondary order irrelevant");
}
import {closedDateChoice,copiedTradeDateChoice,rejectedTradeDay,tradeDateReview,reversalArchiveReview,lockDraftEditor,singleDraftResult,fastDraftResult,cashEntryResult,nextDraftFocus,previousDraftReview,repeatedCashDraft,repeatedTradeLines,entryHistoryTable,manualLineIssue,dueAmountReview} from "../static/erp/ledger.js";
{
  const data={actor:3,request:"new",copyOrigin:"original",kind:"purchase",party:"A",sku:"pan",
    qty:1,price:2961,tax:299,date:"2026-12-29",reference:" COPY ",memo:" 수정 ",manualStock:"stock",noProof:false};
  const row={id:"new",author:3,copy_origin_id:"original",state:"draft",kind:data.kind,party_id:"A",sku_id:"pan",
    trade_date:data.date,quantity:1,price:2961,tax:299,gross:3260,reference:"COPY",memo:"수정",manual_stock_id:"stock",no_proof:false};
  const check=(changes={},input={},actor=3)=>singleDraftResult({actor,finance:{entries:[{...row,...changes}]}},{...data,...input}).ok;
  assert.equal(check(),true);
  const manual={copyOrigin:null,itemNote:"규격",quickEntry:true,proofBasis:false};
  const line={copy_origin_id:null,item_note:"규격",quick_entry:true,quick_editable:true,proof_basis:false};
  assert.equal(check(line,manual),true);
  for(const change of [{copy_origin_id:"old"},{item_note:"다른 규격"},{proof_basis:true},{quick_entry:false},
      {quantity:2},{party_id:"other"},{tax:296,gross:3257},{balju_line:"L1"}])
    assert.equal(check({...line,...change},manual),false);
  assert.equal(check({...line,quick_favorite:true,copy_origin_id:"old"},{...manual,favoriteOrigin:"old"}),true);
  assert.equal(check({...line,cost_type:"shipping",sku_id:null,manual_stock_id:null,tax:296,gross:3257},
    {...manual,costType:"shipping",sku:"",manualStock:"",tax:296}),true);
  console.log("PASS manual trade results keep the rounded tax, chosen party and item details separate from shipping");
  assert.equal(check({}, {},4),false);
  assert.equal(check({reference:"SB-00000008"},{reference:"",autoReference:true}),true);
  for(const bad of [{state:"posted"},{copy_origin_id:null},{author:4},{trade_date:"2026-12-28"},{party_id:"B"},
      {manual_stock_id:null},{movement_id:"m"},{balju_order:"o"},{quantity:2},{tax:296,gross:3257},
      {price:3000},{gross:3257},{memo:"전표"},{no_proof:true},{slip_category:{category:"c"}}])
    assert.equal(check(bad),false);
  const cash={kind:"expense",party:null,sku:null,manualStock:null,book:"B",price:3257};
  const saved={kind:"expense",party_id:null,sku_id:null,manual_stock_id:null,book_id:"B",price:3257,tax:0,gross:3257};
  assert.equal(check(saved,cash),true);
  assert.equal(check({...saved,book_id:"C"},cash),false);
  console.log("PASS single copies verify edited amounts, author, stock choice and exact origin");
}
{
  const data={op:"draft",actor:3,request:"req",favoriteOrigin:"old",book:"B",kind:"expense",
    date:"2024-02-23",price:3257,reference:" FAST ",memo:" 배송비 "};
  const row={id:"req",state:"draft",quick_entry:true,quick_favorite:true,quick_editable:true,
    author:3,kind:"expense",trade_date:data.date,book_id:"B",reference:"FAST",memo:"배송비",quantity:1,
    price:3257,tax:0,gross:3257,copy_origin_id:"old"};
  const manual={...data,quickEntry:true,favoriteOrigin:undefined,noProof:true,slipPriority:"important",slipNote:"검토"};
  const saved={...row,quick_favorite:false,copy_origin_id:null,no_proof:true,slip_priority:"important",slip_note:"검토"};
  const verify=changes=>cashEntryResult({actor:3,finance:{entries:[{...saved,...changes}]}},manual).ok;
  assert.equal(verify({}),true);
  const auto=reference=>cashEntryResult({actor:3,finance:{entries:[{...saved,reference}]}},{...manual,autoReference:true,reference:""}).ok;
  assert.equal(auto("SB-00000012"),true);
  assert.equal(auto("SB-00000012-02"),false);
  assert.equal(auto("FAST"),false);
  for(const changes of [{no_proof:null},{no_proof:false},{proof_basis:true},{slip_priority:null},{slip_note:"수정"},{gross:3260},{bank_ref:"B"}])
    assert.equal(verify(changes),false);
  const check=(...entries)=>fastDraftResult({actor:3,finance:{entries}},data).ok;
  assert.ok(check(row));
  assert.equal(check(row,row),false);
  assert.equal(check(),false);
  for(const diff of [{author:4},{state:"posted"},{id:"other"},{quick_favorite:false},{quick_entry:false},
      {kind:"income"},{trade_date:"2024-02-22"},{copy_origin_id:"x"},{price:3260},{gross:3260},
      {book_id:"x"},{memo:"변경"},{reference:"other"},{quantity:2},{tax:3},{balju_order:"O"},{bank_ref:"A"}])
    assert.equal(check({...row,...diff}),false);
  const repeat={checked:false,hasAttribute:k=>k==="data-fast-repeat"};
  assert.equal(nextDraftFocus(data,repeat),undefined);
  assert.equal(nextDraftFocus(data,repeat,true),"fast");
  repeat.checked=true;
  assert.equal(nextDraftFocus(data,repeat),"fast");
  assert.equal(nextDraftFocus(data,repeat,false),undefined);
  console.log("PASS lightning reentry checks the exact favorite and unrounded cash draft and requires explicit continuation");
}
{
  const error={status:409,message:"정산 마감 기간입니다. 마감 이력에서 해제 사유를 기록한 뒤 수정하세요."};
  const draft={op:"draft",party:"P1",date:"2026-12-01",kind:"sale"};
  for(const kind of ["sale","purchase","sale_return","purchase_return"]){
    const side=kind.replace(/_return$/,"");
    const data={...draft,kind};
    const day=rejectedTradeDay(error,data);
    assert.deepEqual(day,{party:"P1",side,start:data.date,end:data.date,rejected:true});
    assert.match(tradeDateReview([day],"P1",kind,data.date).warning,/정산 마감.*2026-12-01.*다시 확인/);
    assert.equal(tradeDateReview([day],"P1",kind,"2026-12-02").warning,"");
    assert.equal(tradeDateReview([day],"P2",kind,data.date).warning,"");
    assert.equal(tradeDateReview([day],"P1",side==="sale"?"purchase":"sale",data.date).warning,"");
    assert.equal(tradeDateReview([],"P1",kind,data.date).warning,"");
    assert.deepEqual(rejectedTradeDay({...error,message:"1번째 품목 · "+error.message},data),day);
  }
  for(const patch of [{op:"post"},{op:"reverse"},{party:""},{date:"2026-02-30"},{kind:"payment"},{kind:"receipt"}])
    assert.equal(rejectedTradeDay(error,{...draft,...patch}),undefined);
  for(const patch of [{status:500},{status:403},{uncertainDraft:true},{message:"품목 마감 여부를 확인하세요."}])
    assert.equal(rejectedTradeDay({...error,...patch},draft),undefined);
  const entries=new Map([["orig",{party_id:"P2",kind:"purchase_return"}]]);
  for(const target of [{entry:"orig"},{manualGroup:"orig"}]){
    const reversal={op:"reverse",date:draft.date,...target};
    const period=rejectedTradeDay(error,reversal,entries);
    assert.equal(period.side,"purchase");
    assert.equal(period.party,"P2");
    assert.match(tradeDateReview([period],"P2","purchase_return",draft.date,"",true).warning,/취소되지 않았습니다/);
    assert.equal(rejectedTradeDay(error,reversal,new Map()),undefined);
    assert.equal(rejectedTradeDay({...error,uncertainDecision:"reverse"},reversal,entries),undefined);
  }
  console.log("PASS settlement rejection binds only the reported entry or reversal day, side and party until rechecked");
}
{
  const line={kind:"purchase",party_id:"P",trade_date:"2026-12-23",state:"draft",sku_id:"X",quantity:2,price:500,tax:0};
  const fields={party:{value:"P"},date:{value:line.trade_date},kind:{value:"purchase"}};
  const row={sku:"X",qty:"2",price:"500",tax:"0"};
  assert.deepEqual(repeatedTradeLines([line,line],fields,[{...row,qty:"1"},row,row]),[2,3]);
  const stocked={...line,manual_stock_id:"W1"};
  const current=[row,{...row,manualStock:"W1"},{...row,manualStock:"W2"}];
  assert.deepEqual(repeatedTradeReview([stocked,{...line,balju_line:"UID"}],fields,current),
    {matches:[1,2,3],changedStock:[1,3],sameStockRows:[]});
  const split=[{...stocked,voucher_line:1},{...line,voucher_line:2},{...stocked,voucher_line:3,manual_stock_id:"W2"}];
  assert.deepEqual(repeatedTradeReview(split,fields,current).sameStockRows,[[1,2],[2,1],[3,3]]);
  assert.deepEqual(repeatedTradeReview([split[0],split[0]],fields,current).sameStockRows,[]);
  assert.deepEqual(repeatedTradeLines([{...line,balju_order:"SO"}],fields,[row]),[]);
  console.log("PASS repeat checks map equal split amounts to distinct original lines and exclude order-only links");
  assert.deepEqual(repeatedTradeReview([stocked,line],fields,current).changedStock,[3]);
  for(const change of [{kind:"sale"},{party_id:"Q"},{sku_id:"Y"},{trade_date:"2026-12-22"},{tax:1},
      {state:"posted"},{movement_id:"a"},{balju_line:"b"},{balju_link:"c"},{reversal_id:"d"}])
    assert.deepEqual(repeatedTradeLines([{...line,...change}],fields,[row]),[]);
  for(const change of [{qty:""},{price:"5e2"},{tax:""},{price:"501"}])
    assert.deepEqual(repeatedTradeLines([line],fields,[{...row,...change}]),[]);
  console.log("PASS repeat warnings match complete manual trade lines only");
}
{
  const row={sku:"A",memo:"팬",qty:"2",price:"1000",tax:"0"};
  assert.equal(manualLineIssue(row),null);
  for(const [key,value] of [["sku",""],["memo"," "],["memo","?검색"],["qty","0"],["price","0"],["tax",""],["tax","-1"]])
    assert.equal(manualLineIssue({...row,[key]:value}).field,key);
  assert.equal(manualLineIssue({...row,price:"500000000000"}).field,"price");
  assert.equal(manualLineIssue({...row,price:"499999999999",tax:"2"}).field,"tax");
  console.log("PASS manual line validation identifies the first field to correct before adding an item");
}
{
  const user={actor:7,name:"가상 <직원>"};
  const row={actor:7,time:"2026-12-24T15:05:09Z",label:"장부 확정",note:"<b>테스트</b>"};
  const html=entryHistoryTable(user,[row,{...row,actor:8,note:""}]);
  assert.match(html,/2026-12-25 00:05:09/);
  assert.match(html,/&lt;b&gt;테스트&lt;\/b&gt;/);
  for(const label of ["빠른전표 수정","초안 수정 대체"]){
    const note="이전 일련번호 9 · 합계 동일 3,260원\n세액 0원 → 299원\n<검산>";
    const result=entryHistoryTable(user,[{...row,label,note}]);
    assert.match(result,/<strong>이전 일련번호 9 · 합계 동일 <span data-amount="positive">3,260원<\/span><\/strong>/);
    assert.match(result,/세액 <span data-amount="zero">0원<\/span> → .*299원.*\n&lt;검산&gt;/);
    assert.doesNotMatch(entryHistoryTable(user,[{...row,note}]),/data-amount/);
  }
  assert.equal(html.split("가상 &lt;직원&gt;").length,2);
  assert.match(html,/8<\/td><td[^>]*>미확인/);
  assert.doesNotMatch(entryHistoryTable(user,[]),/<table/);
  assert.match(entryHistoryTable(user,[{...row,actor:9,actorName:"검증 <담당자>"}]),/검증 &lt;담당자&gt;/);
  console.log("PASS ledger history shows Korean time, session name and authorized event names only");
}
{
  const a={id:"a",reference:"A1",state:"draft",trade_date:"2026-12-23",kind:"sale",party_id:"P",gross:1100};
  assert.match(previousDraftReview([a],a),/A1.*1,100원/);
  const stockSlip={...a,sku_id:"S",manual_stock_id:"W",memo:"거래 적요",quantity:1,price:1000,tax:100,
    item_note:"<창고 검수>",slip_note:"공통 사항",payment_plan:{method:"cash",book:"B"}};
  const prior=previousDraftReview([stockSlip],stockSlip,new Map(),()=>"본창고",()=>"현금 장부");
  assert.match(prior,/직전 품목 비고.*&lt;창고 검수&gt;/);
  assert.match(prior,/직전 전표 참고사항.*공통 사항/);
  assert.match(prior,/결제 예정.*현금 장부/);
  assert.equal(prior.split("&lt;창고 검수&gt;").length,2);
  assert.ok(!prior.includes("<창고 검수>"));
  console.log("PASS stock slip review keeps item notes separate from voucher notes and planned payment");
  const withMemos={...stockSlip,item_memos:["<포장 확인>","","청구 보류","","끝"]};
  const memoReview=previousDraftReview([withMemos],withMemos);
  assert.match(memoReview,/data-internal-note[^>]*>.*품목 메모 1.*&lt;포장 확인&gt;/);
  assert.match(memoReview,/품목 메모 3.*청구 보류/);
  assert.match(memoReview,/품목 메모 5.*끝/);
  assert.doesNotMatch(memoReview,/품목 메모 [24]|<포장 확인>/);
  for(const bad of [["x"],["a",4,"c","d","e"],"hello",null]){
    const malformed={...stockSlip,item_memos:bad};
    assert.doesNotMatch(previousDraftReview([malformed],malformed),/품목 메모 1/);
  }
  console.log("PASS previous movement reviews retain five indexed internal memo positions without raw markup");
  assert.equal(previousDraftReview([a],{...a,state:"posted"}),"");
  const cash={...a,kind:"income",book_id:"B",book:"<장부>",memo:"<배송비>"};
  const fields={book:{value:"B"},kind:{value:"income"},date:{value:a.trade_date},price:{value:"1100"},memo:{value:" <배송비> "}};
  assert.match(previousDraftReview([cash],cash),/&lt;장부&gt;.*&lt;배송비&gt;/);
  assert.equal(repeatedCashDraft(cash,fields),true);
  const books=[{id:"C",balance:100},{id:"B",balance:"-500"}];
  assert.match(repeatedCashWarning(cash,fields,books),/입금 합계 2,200원 · 예상 장부 잔액 1,700원/);
  assert.match(repeatedCashWarning({...cash,kind:"expense"},{...fields,kind:{value:"expense"}},books),
    /출금 합계 2,200원 · 예상 장부 잔액 -2,700원/);
  assert.doesNotMatch(repeatedCashWarning(cash,fields,[]),/예상 장부 잔액/);
  const posted={...cash,state:"posted"};
  assert.match(previousDraftReview([cash],cash),/data-previous-status role="status"/);
  assert.equal(refreshedCashDraft(cash,[cash]),cash);
  const cat={category:"1",kind:"memo",name:"운송"};
  const marked={...cash,no_proof:true,slip_category:cat,quick_category_version:"v1"};
  const confirmed={...marked,state:"posted",quick_category_version:undefined};
  assert.equal(refreshedCashDraft(marked,[confirmed]),confirmed);
  for(const diff of [{no_proof:false},{slip_priority:"important"},{slip_note:"변경"},
      {price:3257},{slip_category:{...cat,name:"변경"}},{slip_categories:[cat,cat]},{slip_categories:[null]}])
    assert.equal(refreshedCashDraft(marked,[{...confirmed,...diff}]).state,"unknown");
  assert.equal(refreshedCashDraft(cash,[{...posted,id:"other"}]),null);
  assert.equal(refreshedCashDraft(cash,[posted]),posted);
  assert.equal(refreshedCashDraft(cash,[{...posted,reversal_id:"R"}]).reversal_id,"R");
  for(const rows of [undefined,[cash,posted],...[{book_id:"C"},{trade_date:"2026-12-22"},
    {reference:"other"},{memo:"수정"},{kind:"expense"},{gross:900},{bank_ref:"import"},
    {state:"draft",reversal_id:"R"},{state:"invalid"}].map(change=>[{...posted,...change}])]){
    const current=refreshedCashDraft(cash,rows);
    assert.equal(current.state,"unknown");
    const note=repeatedCashWarning(cash,fields,books,current);
    assert.match(note,/잔액을 다시 갱신/);
    assert.doesNotMatch(note,/예상 장부 잔액|두 건|이미 확정/);
  }
  assert.match(repeatedCashWarning(cash,fields,books,posted),/이미 확정/);
  assert.doesNotMatch(repeatedCashWarning(cash,fields,books,posted),/두 건|예상 장부 잔액/);
  assert.equal(repeatedCashWarning(cash,fields,books,null),"");
  assert.equal(repeatedCashWarning(cash,fields,books,{...posted,reversal_id:"R"}),"");
  assert.equal(repeatedCashWarning(cash,{...fields,price:{value:"0000000001100"}},books),"");
  assert.equal(repeatedCashWarning(cash,{...fields,book:{value:"C"}},books),"");
  for(const change of [{kind:"expense"},{book_id:"C"},{trade_date:"2026-12-22"},{memo:"기타"},{gross:1101},
      {state:"posted"},{reversal_id:"c"}])assert.equal(repeatedCashDraft({...cash,...change},fields),false);
  assert.equal(repeatedCashDraft(cash,{...fields,price:{value:"11e2"}}),false);
  console.log("PASS cash repeat warning requires same active draft, book, direction, day, amount and description");
  const first={...a,manual_group:"a",voucher_ref:"<A>",voucher_line:1,voucher_count:2};
  const last={...first,id:"b",reference:"A2",voucher_line:2,gross:2200};
  assert.equal(previousDraftReview([first],first),"");
  assert.equal(previousDraftReview([first,{...last,party_id:"Q"}],first),"");
  const html=previousDraftReview([last,first],first);
  const withNotes=[{...last,slip_note:"확인\n<공통>",item_note:"둘 & 셋"},
    {...first,slip_note:"확인\n<공통>",item_note:"<하나>"}];
  const annotated=previousDraftReview(withNotes,withNotes[0]);
  assert.equal(annotated.match(/확인\n&lt;공통&gt;/g)?.length,1);
  assert.equal(annotated.match(/data-internal-note/g)?.length,3);
  assert.match(annotated,/직전 1행 품목 비고.*&lt;하나&gt;[\s\S]*직전 2행 품목 비고.*둘 &amp; 셋/);
  assert.doesNotMatch(html,/data-internal-note/);
  const distinct=previousDraftReview([first,withNotes[0]],first);
  assert.doesNotMatch(distinct,/직전 전표 참고사항|직전 1행 참고사항/);
  assert.match(distinct,/직전 2행 참고사항/);
  const internalCash={...cash,slip_note:"장부 <참고>",item_note:"표시 금지"};
  assert.match(previousDraftReview([internalCash],internalCash),/직전 전표 참고사항.*장부 &lt;참고&gt;/);
  assert.doesNotMatch(previousDraftReview([internalCash],internalCash),/표시 금지/);
  assert.equal(previousDraftReview([withNotes[0]],withNotes[0]),"");
  console.log("PASS continued drafts distinguish shared notes and line-specific notes in saved order");
  const flagged=withNotes.map(line=>({...line,no_proof:true,slip_priority:"very_important"}));
  const commonFlags=previousDraftReview(flagged,flagged[0]);
  assert.equal(commonFlags.match(/증빙없음/g)?.length,1);
  assert.equal(commonFlags.match(/매우중요/g)?.length,1);
  assert.doesNotMatch(commonFlags.split("</summary>")[0],/매우중요|증빙없음/);
  const separateFlags=previousDraftReview([flagged[0],first],first).split("data-previous-line");
  assert.doesNotMatch(separateFlags[0]+separateFlags[1],/매우중요|증빙없음/);
  assert.match(separateFlags[2],/매우중요.*증빙없음/);
  console.log("PASS continued drafts keep internal flags scoped to the previous voucher or its marked line");
  const group=[{...last,tax:200},{...first,tax:100}];
  const due_plan={planned:"2026-12-31",amount:3300,note:"private-note"};
  const planned=[group[0],{...group[1],due_plan}];
  const previousText=html=>html.replace(/<[^>]+>/g,"");
  assert.match(previousText(previousDraftReview(planned,planned[0])),/수금 예정 · 2026-12-31 · 3,300원 · 미등록/);
  assert.doesNotMatch(previousDraftReview(planned,planned[1]),/private-note/);
  assert.doesNotMatch(previousDraftReview([{...planned[0],balju_line:"UID"},planned[1]],planned[1]),/data-previous-due/);
  const part={...a,kind:"purchase",due_plan:{...due_plan,amount:700}};
  const partReview=previousDraftReview([part],part);
  assert.match(partReview,/data-previous-due>.*data-amount="positive">700원.*data-amount="positive">400원/);
  assert.match(previousText(partReview),/지급 예정 · 2026-12-31 · 700원 · 일정 미지정 400원/);
  assert.doesNotMatch(previousDraftReview([],{...a,due_plan}),/data-previous-due/);
  const bank={...a,payment_plan:{method:"bank",book:"b"}};
  const bankReview=row=>previousDraftReview([row],row,new Map(),null,()=>"은행 · <테스트>");
  assert.match(bankReview(bank),/결제 예정 · 은행 · &lt;테스트&gt; · 장부 미반영/);
  assert.doesNotMatch(bankReview({...bank,balju_order:"B"}),/data-previous-payment/);
  assert.doesNotMatch(bankReview({...bank,due_plan:part.due_plan}),/data-previous-payment/);
  console.log("PASS continued drafts show only previous due date, amount and unscheduled balance");
  const byLine=group.map(row=>({...row,slip_category:{kind:"memo",name:"구분"+row.voucher_line}}));
  const priorReview=previousDraftReview(byLine,byLine[0]);
  assert.deepEqual([...priorReview.matchAll(/data-previous-categories>직전 거래범주 · 적요범주 · (구분\d)/g)].map(m=>m[1]),["구분1","구분2"]);
  assert.match(previousText(previousDraftReview(group,group[0])),/직전 전표 공급가 3,000원 · 세액 300원/);
  assert.doesNotMatch(previousDraftReview([last,{...first,tax:null}],first),/data-previous-amounts/);
  assert.doesNotMatch(previousDraftReview([cash],cash),/data-previous-categories/);
  const categorized={...cash,slip_categories:[{kind:"memo",name:"<운임>"},{kind:"budget",name:"포장"}]};
  assert.match(previousDraftReview([categorized],categorized),/직전 거래범주 · 적요범주 · &lt;운임&gt; \/ 예산범주 · 포장/);
  assert.doesNotMatch(previousDraftReview([cash],cash),/data-previous-amounts/);
  assert.match(html,/&lt;A&gt;.*2개 품목.*3,300원/);
  assert.equal((html.match(/data-review-history=/g)||[]).length,2);
  console.log("PASS previous draft review excludes incomplete groups and shows the whole saved voucher");
  const trade={...a,sku_id:"X",quantity:2,price:500,tax:100,memo:"<메모>",party_code:"<S1>"};
  const singleCategory={...trade,slip_category:{kind:"memo",name:"배달"}};
  assert.match(previousDraftReview([singleCategory],singleCategory),/직전 거래범주 · 적요범주 · 배달/);
  const detail=previousDraftReview([trade],trade,new Map([["X","<제품>"]]));
  assert.match(previousText(detail),/직전 전표 공급가 1,000원 · 세액 100원/);
  for(const [costType,label] of [["shipping","배송비"],["fee","수수료"]]){
    const review=previousDraftReview([],{...trade,sku_id:null,cost_type:costType,quantity:1});
    assert.ok(review.split("</summary>")[0].includes(label));
    assert.ok(review.includes(label+" · &lt;메모&gt; · 장부만"));
    const data={op:"draft",kind:"purchase",costType,autoReference:true};
    assert.equal(nextDraftFocus(data,{hasAttribute:()=>false},true),"costType");
    assert.equal(nextDraftFocus(data,{hasAttribute:()=>true},true),"date");
  }
  assert.match(detail,/&lt;S1&gt;[\s\S]*&lt;제품&gt; · &lt;메모&gt; · 장부만/);
  assert.match(detail,/<summary>.*<strong><span data-amount="positive">1,100원<\/span><\/strong>/);
  assert.match(detail,/data-previous-line>.*2 × <span data-amount="positive">500원.*합계 <strong><span data-amount="positive">1,100원/);
  const untaxed=previousDraftReview([],{...trade,tax:0,gross:1000,memo:"품목 메모 700원"});
  assert.equal(untaxed.match(/data-amount="zero">0원/g)?.length,2);
  assert.match(untaxed,/품목 메모 700원/);
  assert.match(previousDraftReview([cash],cash),/<summary>.*<strong><span data-amount="positive">1,100원/);
  console.log("PASS saved drafts style only monetary fields including zero tax, line and voucher totals");
  assert.match(previousText(detail),/2 × 500원 · 세액 100원 · 합계 1,100원/);
  assert.match(previousDraftReview([],{...trade,manual_stock_id:"s"}),/확정 시 재고 반영/);
  assert.match(previousDraftReview([],{...trade,manual_stock_id:"s"},new Map(),()=>"<본창고> · −2개"),
    /확정 시 재고 반영 · &lt;본창고&gt; · −2개/);
  assert.doesNotMatch(previousDraftReview([],{...trade,manual_stock_id:"s",balju_link:"B"},new Map(),()=>"본창고"),
    /본창고|확정 시 재고 반영/);
  const linked=previousDraftReview([],{...trade,balju_order:"PO-1",balju_line:"<10>"});
  assert.match(linked,/발주모아 PO-1 · 주문행 &lt;10&gt;/);
  assert.doesNotMatch(linked,/장부만|확정 시 재고 반영/);
  console.log("PASS previous trade details distinguish linked and manual lines");
}
{
  const draft={op:"draft"},repeat={checked:false,hasAttribute:()=>false};
  const quick={...repeat,checked:true,hasAttribute:key=>key==="data-quick-repeat"};
  assert.equal(nextDraftFocus(draft,repeat),undefined);
  assert.equal(nextDraftFocus(draft,repeat,true),"reference");
  assert.equal(nextDraftFocus({...draft,kind:"sale",autoReference:true},repeat,true),"sku");
  assert.equal(nextDraftFocus({...draft,kind:"expense",autoReference:true},repeat,true),"price");
  for(const kind of ["income","expense","sale","purchase"]){
    const once={...draft,kind,reference:"CUSTOM"};
    assert.equal(nextDraftFocus(once,repeat,true,true),["income","expense"].includes(kind)?"price":"sku");
    assert.equal(nextDraftFocus(once,repeat,true,false),"reference");
    assert.equal(nextDraftFocus(once,quick,true,true),"date");
  }
  console.log("PASS one typed reference preserves automatic focus on the next full or quick slip");
  assert.equal(nextDraftFocus({...draft,kind:"purchase",autoReference:true},quick,true),"date");
  assert.equal(nextDraftFocus(draft,quick,null),"date");
  assert.equal(nextDraftFocus(draft,quick,false),undefined);
  assert.equal(nextDraftFocus(draft,{...quick,disabled:true},true),undefined);
  assert.equal(nextDraftFocus({...draft,extraItems:[{}]},quick,true),undefined);
  const voucher={...draft,kind:"sale",oneVoucher:true,extraItems:[{}]};
  const combined={checked:true,hasAttribute:key=>key==="data-repeat-voucher"};
  assert.equal(nextDraftFocus(voucher,combined,true),"reference");
  assert.equal(nextDraftFocus(voucher,combined,null),undefined);
  assert.equal(nextDraftFocus(voucher,combined,false),undefined);
  assert.equal(nextDraftFocus(voucher,quick,true),undefined);
  assert.equal(nextDraftFocus({...voucher,oneVoucher:false},combined,true),undefined);
  assert.equal(nextDraftFocus(draft,null,true),undefined);
  assert.equal(nextDraftFocus({op:"post"},quick,true),undefined);
  console.log("PASS quick continuation starts with date, single save wins, no repeat on batches or confirmation");
}
{
  const range={party:"S",side:"sale",start:"2026-02-01",end:"2026-02-28"};
  const review=(kind,date,min="2026-01-14",undo=true)=>tradeDateReview([range],"S",kind,date,min,undo);
  assert.match(review("sale","2026-01-13").warning,/원전표 거래일 2026-01-14/);
  assert.equal(review("sale","2026-01-14").warning,"");
  assert.equal(review("sale",range.start).period,range);
  assert.match(review("sale_return",range.end).warning,/매출 정산 마감.*취소/);
  for(const kind of ["receipt","payment","income","expense","purchase","purchase_return"])
    assert.equal(review(kind,range.start).warning,"");
  assert.equal(review("sale_return",range.start,range.end).period,undefined);
  assert.match(review("sale_return",range.start,range.end,false).warning,/원거래와 회수/);
  assert.match(review("sale",range.start,range.end,false).warning,/출고일/);
  assert.equal(review("sale","2026-03-01").warning,"");
  const today="2026-03-01",closedToday={...range,start:today,end:today};
  const suggest=(periods,kind="sale_return",day=range.start,min=range.end)=>
    journalReturnDateChoice(periods,"S",kind,day,min,today);
  assert.equal(suggest([]).value,range.end);
  assert.match(suggest([]).text,/실제 반품일이/);
  assert.equal(journalReturnDateChoice([],"S","sale_return",range.start,range.end,today,range.end,false,"수수료 감액일").text,
    "실제 수수료 감액일이 "+range.end+"인 경우에만 변경하세요.");
  assert.equal(journalReturnDateChoice([range],"S","sale_return",range.start,range.end,today,range.end,false,"택배비 감액일"),null);
  assert.equal(journalReturnDateChoice([],"S","sale_return",range.start,range.end,today,range.start,true).label,"기존 전표 취소일로 변경");
  assert.equal(journalReturnDateChoice([],"S","sale_return",range.start,range.end,today,range.start).label,"회수일로 변경");
  assert.equal(journalReturnDateChoice([range],"S","sale_return",range.start,range.end,today,range.start),null);
  assert.equal(suggest([],"purchase_return").label,"원전표 거래일로 변경");
  assert.equal(suggest([range]),null);
  assert.equal(suggest([range],"purchase_return").value,range.end);
  assert.equal(suggest([closedToday],"sale_return",range.end),null);
  assert.equal(suggest([],"sale_return",range.end).value,today);
  assert.equal(suggest([],"sale_return",range.start,""),null);
  assert.equal(suggest([],"sale_return",range.start,"2026-03-02"),null);
  assert.equal(suggest([],"sale"),null);
  assert.equal(closedDateChoice([range],"S","sale",range.end,today).value,today);
  assert.equal(closedDateChoice([range,closedToday],"S","sale",range.end,today),null);
  assert.equal(closedDateChoice([closedToday],"S","sale",range.start,today),null);
  assert.equal(closedDateChoice([],"S","sale",range.start,today),undefined);
  assert.equal(closedDateChoice([range],"S","sale",range.start,range.start),null);
  assert.equal(closedDateChoice([range],"S","sale_return",range.start,today),undefined);
  assert.equal(closedDateChoice([range],"S","purchase",range.start,today),undefined);
  assert.equal(closedDateChoice([range],"B","sale",range.start,today),undefined);
  const original={party_id:"S",kind:"sale",trade_date:range.start};
  const copy=(periods,day=today,party="S",kind="sale")=>copiedTradeDateChoice(periods,original,party,kind,day,today);
  assert.equal(copy([]).value,range.start);
  assert.equal(copy([],range.start).value,today);
  assert.equal(copy([range]),undefined);
  assert.equal(copy([closedToday],range.start),undefined);
  assert.equal(copy([],today,"B"),undefined);
  assert.equal(copy([],today,"S","purchase"),undefined);
  assert.equal(copy([],range.end),undefined);
  console.log("PASS copied trade offers only open original and current days for the original party and side");
  console.log("PASS closed manual trade suggests today only for the same party and side when today is open");
  console.log("PASS cancellation dates honor the original date and active settlement side independently of cash");
}
import {appendItemShortcut,tradeWeekday,journalEntryDay,ledgerEntryDay,slipBookBalance,settlementPartyBalance,validateSlipAmounts,voucherConflict,closedTradePeriod,dueTotal,dueDraftIssue,slipShortcut,movementTradeDefaults,recentPriceCount,movementDateChoice,bookLookupKey,compareEntryTotal,returnAllocations,returnLineTax,returnTaxIssue,recoveryIndex,returnImpact,returnImpactHTML,returnScheduleText,returnReversalSchedule,originalSchedule,settlementInputPreview} from "../static/erp/ledger.js";
{
  const row={id:"s",kind:"sale",state:"posted",remaining:3300,draft:500n,free:2800n};
  const plan={entry_id:"s",amount:2200,pending:500,remaining:3300,planned_on:"2026-12-26"};
  const check=settlementInputPreview(row,plan,"2200");
  assert.equal(check.suggested,2200);
  const invalidDay=settlementInputPreview(row,plan,"2200",null);
  assert.equal(invalidDay.suggested,null);
  assert.match(invalidDay.text,/거래일/);
  assert.doesNotMatch(invalidDay.text,/원|예정액과 일치/);
  assert.match(settlementInputPreview(row,plan,"2200",0n).text,/한도 0원/);
  const disputed=settlementInputPreview({...row,balju_line:"A-1",gross:3300,reviewed_amount:3254},plan,"2200");
  assert.equal(disputed.suggested,null);
  assert.match(disputed.text,/검토액/);
  assert.match(check.text,/예정액과 일치.*미수 1,100원.*배정 가능 600원/);
  assert.match(settlementInputPreview(row,plan,"2200",2300n).text,/선택일 추가 배정 가능 100원/);
  assert.match(settlementInputPreview(row,plan,"2300",2300n).text,/선택일 추가 배정 가능 0원/);
  for(const value of ["","0","-1","1.5","2801","1e3"])
    assert.match(settlementInputPreview(row,plan,value).text,/2,800원까지/);
  for(const other of [null,{...plan,entry_id:"x"},{...plan,pending:0},{...plan,amount:3000}])
    assert.equal(settlementInputPreview(row,other,"100").suggested,null);
  console.log("PASS scheduled payment suggestions respect open and draft balances");
}
{
  const sale={kind:"sale",state:"posted",remaining:3300,id:"s"};
  const plan={entry_id:"s",planned_on:"2026-12-26",amount:1200,remaining:3300,pending:0,note:"내부"};
  const result=originalSchedule(sale,plan,500n);
  assert.match(originalSchedule({...sale,balju_line:"A-1",gross:3300,reviewed_amount:3254},plan).schedule,/검토액/);
  assert.match(originalSchedule({...sale,remaining:2500},plan,300n).schedule,/미결 3,300원 → 2,500원.*초안 0원 → 300원/);
  assert.doesNotMatch(originalSchedule(sale,plan).schedule,/재확인|→/);
  assert.doesNotMatch(result.schedule,/미결|내부/);
  assert.match(result.text,/확정 미결 3,300원 · 미확정 차감 500원 · 수금 예정 2026-12-26 · 1,200원 · 잔액 재확인/);
  for(const term of ["3300","500","1200","1,200원"])assert.ok(result.terms.includes(term));
  assert.ok(!result.terms.join("").includes("내부"));
  assert.equal(originalSchedule({...sale,remaining:0},plan).text,"완납");
  assert.equal(originalSchedule({...sale,reversal_id:"r"},plan).text,"");
  assert.equal(originalSchedule(sale,{...plan,entry_id:"x"}).text,"확정 미결 3,300원");
  assert.equal(originalSchedule(sale,{...plan,amount:0}).text,"확정 미결 3,300원");
  console.log("PASS original picker separates pending reductions, confirmed balance and matching schedules");
}
{
  const sale={kind:"sale",remaining:0,gross:3300,id:"s",party_id:"p"};
  const plan={entry_id:"s",amount:1200,planned_on:"2026-12-26",remaining:2200,pending:0};
  const row={kind:"sale_return",target_id:"s",gross:3300,credit_amount:1100,party_id:"p",state:"posted"};
  const preview=(overrides={},entries=[])=>returnReversalSchedule(sale,null,{...row,id:"r",...overrides},entries);
  assert.match(preview(),/미수금 0원 → 취소 후 예상 2,200원.*결제분 1,100원/);
  assert.match(preview({credit_amount:3300}),/취소 후 예상 0원/);
  assert.equal(preview({credit_amount:3400}),"");
  for(const kind of ["sale_credit","sale_refund"]){
    const use={id:"u",reference:"RF-01",credit_source_id:"r",party_id:"p",state:"posted",kind};
    assert.match(preview({},[use]),/먼저 정리.*확정 RF-01/);
    const pending={...use,id:"d",state:"draft"};
    const limits=returnReversalLimits({...row,id:"r"},[use,pending,{...use,id:"x",party_id:"other"},
      {...use,id:"v",reversal_id:"rev"},{...use,id:"w",state:"discarded"}]);
    assert.deepEqual(limits.active.map(e=>e.id),["u","d"]);
    assert.match(preview({},[{...use,state:"draft"}]),/먼저 정리.*초안 RF-01/);
    assert.match(preview({},[{...use,state:"discarded"}]),/예상 2,200원/);
    assert.match(preview({},[{...use,credit_source_id:"other"}]),/예상 2,200원/);
    assert.match(preview({},[{...use,reversal_id:"rev"}]),/예상 2,200원/);
    assert.match(preview({},[{...use,reversal_id:"rev",reversed_on:"2026-12-24"},
      {...use,id:"v",reversal_id:"other",reversed_on:"2026-12-21"}]),/마지막 취소일\(2026-12-24\)/);
  }
  const draft={...row,kind:"receipt",id:"d",state:"draft",gross:400,credit_amount:0};
  assert.match(returnReversalSchedule(sale,plan,row,[]),/미결 0원 → 취소 후 예상 2,200원.*일치/);
  assert.match(returnReversalSchedule(sale,plan,row,[draft]),/재확인/);
  assert.match(returnReversalSchedule(sale,{...plan,pending:400},row,[draft]),/일치/);
  const other={...draft,id:"d2",kind:"sale_return",gross:500,credit_amount:200};
  const pending=[draft,other,{...draft,id:"d3",target_id:"another"},{...draft,id:"d4",state:"discarded"}];
  for(const schedule of [null,plan])
    assert.match(returnReversalSchedule(sale,schedule,row,pending),/결제분 1,100원.*기존 초안 700원.*수금 가능 1,500원/);
  assert.match(preview({},[{...draft,gross:2300}]),/예상 미결액을 100원 초과/);
  assert.doesNotMatch(preview({},[{...draft,reversal_id:"rev"}]),/기존 초안/);
  console.log("PASS return cancellation shows net draft capacity on the same trade with or without a schedule");
  for(const change of [{state:"draft"},{credit_amount:3300},{kind:"purchase_return"},{target_id:"x"},{party_id:"x"},{reversal_id:"x"}])
    assert.equal(returnReversalSchedule(sale,plan,{...row,...change},[]),"");
  console.log("PASS return reversal restores only net credit against the original schedule and checks pending drafts");
}
{
  const sale={kind:"sale",remaining:3300,id:"s"};
  const plan={entry_id:"s",amount:2200,planned_on:"2026-12-26"};
  assert.match(returnScheduleText(sale,plan,2200n),/수금 예정.*확정 후 예상 1,100원.*1,100원 큽니다/);
  assert.match(returnScheduleText({...sale,kind:"purchase"},plan,1100),/지급 예정.*예상 2,200원 · 확정 후 일정을 재확인/);
  assert.match(returnScheduleText(sale,plan,4500),/예상 0원.*제외/);
  assert.match(returnScheduleText(sale,plan,4500,1200),/예상 0원.*제외/);
  assert.match(returnScheduleText(sale,plan,4500,0),/감액이 맞지 않습니다/);
  assert.match(returnScheduleText(sale,plan,4500,1300),/감액이 맞지 않습니다/);
  for(const override of [{id:"other"},{remaining:0},{reversal_id:"x"},{kind:"receipt"}])
    assert.equal(returnScheduleText({...sale,...override},plan,100),"");
  assert.equal(returnScheduleText(sale,null,100),"");
  assert.equal(returnScheduleText(sale,{...plan,amount:0},100),"");
  console.log("PASS scheduled return preview uses only the original open balance and matching plan");
}
{
  const item={quantity:5,tax:7},used={quantity:2,tax:3,pending:2};
  assert.equal(returnTaxIssue(item,used,"1","2"),null);
  assert.equal(returnTaxIssue(item,used,"2","4"),null);
  assert.equal(returnTaxIssue(item,used,"1","5").suggested,1);
  assert.equal(returnTaxIssue(item,used,"3","3").suggested,4);
  assert.equal(returnTaxIssue(item,used,"3","5").suggested,4);
  assert.equal(returnTaxIssue(item,used,"3","4"),null);
  assert.equal(returnTaxIssue(item,undefined,"5","0").suggested,7);
  assert.equal(returnTaxIssue(item,{quantity:3,tax:7},"2","1").suggested,0);
  assert.equal(returnTaxIssue(item,{quantity:3,tax:7},"2","0"),null);
  for(const [qty,tax] of [["4","1"],["-1","1"],["2",""],["2","1e1"]])
    assert.equal(returnTaxIssue(item,used,qty,tax),null);
  console.log("PASS remaining return tax includes pending quantities, allows partial edits and requires the exact final remainder");
}
{
  const a={sku:"A",qty:"1",price:"600000000000",tax:"0"};
  const b={sku:"B",qty:"2",price:"199999999999",tax:"1"};
  assert.equal(voucherConflict([a,b],true),null);
  const plus={...b,tax:"2"};
  assert.match(voucherConflict([a,plus],true).message,/1조원 미만/);
  assert.equal(voucherConflict([a,plus],false),null);
  assert.equal(voucherConflict([a,{...plus,tax:""}],true),null);
  for(const single of [true,false]){
    const row={...b,sku:"A",manualStock:"first"};
    assert.equal(voucherConflict([a,row],single),null);
    assert.equal(voucherConflict([row,{...row,manualStock:"second"}],single),null);
    const issue=voucherConflict([a,b,{...a,manualStock:""}],single);
    assert.equal(issue.index,2);
    assert.match(issue.message,/1번째.*3번째.*중복/);
    assert.equal(voucherConflict([row,{...row}],single).index,1);
    const stock=new Map([["first",{warehouse:"제2창고",unit:"개",available:3}]]);
    const duplicate=voucherConflict([row,b,row],single,"sale",stock);
    assert.equal(duplicate.first,0);
    assert.match(duplicate.message,/제2창고 · 두 줄 합계 4개 · 판매가능 3개 · 1개 부족/);
    const triple=[row,{...row,manualStock:"second"},row,{...row,qty:"4"}];
    const repeated=voucherConflict(triple,single,"sale",stock);
    assert.deepEqual(repeated.indices,[0,2,3]);
    const multiple=voucherConflict([row,b,b,row,row],single,"sale",stock);
    assert.deepEqual(multiple.groups,[[1,2],[0,3,4]]);
    assert.deepEqual(multiple.indices,[0,1,2,3,4]);
    assert.equal(multiple.index,2);
    assert.match(multiple.message,/2번째와 3번째.*1번째, 4번째, 5번째/);
    assert.match(repeated.message,/3줄 합계 8개 · 판매가능 3개 · 5개 부족/);
    assert.doesNotMatch(voucherConflict([...triple,{...row,qty:""}],single,"sale",stock).message,/합계|부족/);
    const lines=[row,{...b,qty:"1"},{...row,qty:"3"}].map(r=>({...r,memo:""}));
    const preview=manualOrderRows(lines,new Map());
    const ordered=sortManualOrder(preview,"qty");
    const checkOrder=list=>voucherConflict(list.map(r=>r.line),false,"sale",stock).message;
    assert.match(checkOrder(ordered),/2번째와 3번째.*5개.*2개 부족/);
    assert.match(checkOrder(preview),/1번째와 3번째.*5개.*2개 부족/);
    assert.doesNotMatch(voucherConflict([row,row],single,"purchase",stock).message,/판매가능|부족/);
    assert.match(voucherConflict([a,a],single,"sale",stock).message,/장부만 처리/);
    assert.doesNotMatch(voucherConflict([row,{...row,qty:""}],single,"sale",stock).message,/합계/);
    assert.equal(voucherConflict([{},{}],single),null);
  }
  console.log("PASS voucher sum cap applies only to a single voucher and duplicate checks keep stock locations separate");
}
{
  const field=value=>({value,validity:{valid:true},setCustomValidity(message){
    this.error=message;
    this.validity.valid=!message&&!this.bad;
  }});
  const f={qty:field("2"),price:field("1e3"),tax:field("500")};
  const cash={price:field("0")};
  cash.price.min="1";
  cash.price.max="999999999999";
  cash.price.validity.rangeUnderflow=true;
  assert.match(validateSlipAmounts(cash,0n),/1원부터/);
  cash.price.validity.rangeUnderflow=false;
  cash.price.validity.rangeOverflow=true;
  cash.price.value="1000000000000";
  assert.match(validateSlipAmounts(cash,1000000000000n),/999,999,999,999원까지/);
  cash.price.validity.rangeOverflow=false;
  cash.price.value="";
  cash.price.validity.valueMissing=true;
  assert.match(validateSlipAmounts(cash,0n),/금액을 입력/);
  cash.price.validity.badInput=true;
  assert.match(validateSlipAmounts(cash,0n),/정수/);
  cash.price.validity.badInput=cash.price.validity.valueMissing=false;
  assert.equal(validateSlipAmounts(cash,0n),"");
  for(const value of ["1.5","1e3"]){
    cash.price.value=value;
    assert.match(validateSlipAmounts(cash,0n),/정수/);
  }
  cash.price.disabled=true;
  assert.equal(validateSlipAmounts(cash,0n),"");
  cash.price.disabled=false;
  cash.price.value="1";
  assert.equal(validateSlipAmounts(cash,1n),"");
  console.log("PASS direct cash entry explains both amount bounds and clears errors");
  const qty=Object.assign(field("0"),{min:"1",max:"99999999"});
  qty.validity.rangeUnderflow=true;
  assert.match(validateSlipAmounts({qty},0n),/수량은 1 이상/);
  qty.validity.rangeUnderflow=false;
  for(const value of ["1.5","1e0"]){
    qty.value=value;
    assert.match(validateSlipAmounts({qty},0n),/수량은 정수/);
  }
  qty.value="100000000";
  qty.validity.rangeOverflow=true;
  assert.match(validateSlipAmounts({qty},0n),/최대 99,999,999/);
  qty.max="0";
  assert.match(validateSlipAmounts({qty},0n),/가능한 수량이 없습니다/);
  qty.max=qty.value="1";
  qty.validity.rangeOverflow=false;
  assert.equal(validateSlipAmounts({qty},0n),"");
  console.log("PASS quantity bounds, numeric notation and recovery after correction");
  assert.match(validateSlipAmounts(f,500n),/단가/);
  assert.ok(f.price.error);
  f.price.value="1000";
  assert.equal(validateSlipAmounts(f,2500n),"");
  assert.equal(f.price.error,"");
  f.qty.value="000000002";
  assert.match(validateSlipAmounts(f,2500n),/수량/);
  f.qty.readOnly=true;
  f.qty.value="1";
  assert.equal(validateSlipAmounts(f,1500n),"");
  assert.equal(f.qty.error,"");
  f.qty.readOnly=false;
  f.price.value="999999999499";
  assert.equal(validateSlipAmounts(f,999999999999n),"");
  f.tax.value="501";
  assert.match(validateSlipAmounts(f,1000000000000n),/세액.*12자리/);
  assert.ok(!f.price.error&&f.tax.error);
  f.qty.value="2";
  assert.match(validateSlipAmounts(f,1999999999499n),/12자리/);
  assert.ok(f.price.error&&!f.tax.error);
  f.price.readOnly=true;
  assert.match(validateSlipAmounts(f,1999999999499n),/12자리/);
  assert.ok(f.qty.error&&!f.price.error&&!f.tax.error);
  f.qty.value="1";
  assert.match(validateSlipAmounts(f,1000000000000n),/12자리/);
  assert.ok(!f.price.error&&f.tax.error);
  f.tax.value="0";
  assert.equal(validateSlipAmounts(f,999999999499n),"");
  assert.equal(f.tax.error,"");
  f.tax.value="";
  f.tax.bad=true;
  assert.match(validateSlipAmounts(f,999999999499n),/세액/);
  assert.match(validateSlipAmounts({price:field("1.5")},0n),/금액/);
  const datedPrice=field("510");
  datedPrice.max="0";
  assert.match(validateSlipAmounts({price:datedPrice},510n),/배정 가능한 금액이 없습니다/);
  datedPrice.max="1320";
  assert.equal(validateSlipAmounts({price:datedPrice},510n),"");
  console.log("PASS full and quick slips reject non-integer input and overflow, clear errors on edit and keep fixed prices locked");
}
{
  const entries=new Map([["s",{party_id:"sale"}],["p",{party_id:"purchase"}],["draft",{party_id:"sale"}]]);
  const finance={books:[{id:"cash",balance:"-300"}],activity:[
    {id:"p",ar_balance:"0",ap_balance:"9007199254740993"},
    {id:"s",factor:-1,ar_balance:"12000",ap_balance:"500"},
    {id:"s",factor:1,ar_balance:"13000",ap_balance:"500"}
  ]};
  assert.equal(slipBookBalance(finance,entries,"sale",false),"미수 12,000원 · 미지급 500원");
  assert.equal(slipBookBalance(finance,entries,"purchase",false),"미수 0원 · 미지급 9,007,199,254,740,993원");
  assert.equal(slipBookBalance(finance,entries,"new",false),"미수 0원 · 미지급 0원");
  assert.equal(slipBookBalance(finance,entries,"cash",true),"장부 잔액 -300원");
  assert.equal(slipBookBalance(finance,entries,"unknown",true),"");
  assert.equal(slipBookBalance(finance,entries,"",false),"");
  assert.equal(slipBookBalance(finance,new Map(),"sale",false),"");
  const latest={entries:[{id:"receipt",party_id:"sale"}],activity:[{id:"receipt",ar_balance:8820,ap_balance:0}]};
  assert.equal(slipBookBalance(latest,null,"sale",false),"미수 8,820원 · 미지급 0원");
  assert.equal(slipBookBalance({...latest,activity:null},null,"sale",false),"");
  assert.equal(slipBookBalance({...latest,entries:[]},null,"sale",false),"");
  console.log("PASS return balance refresh uses the new payment activity and matching snapshot");
  assert.equal(settlementPartyBalance(finance,"sale",entries),"거래처 전체 · 미수 12,000원 · 미지급 500원 · 확정 기준");
  assert.equal(settlementPartyBalance(latest,"sale"),"거래처 전체 · 미수 8,820원 · 미지급 0원 · 확정 기준");
  assert.equal(settlementPartyBalance(null,"sale"),"");
  assert.equal(settlementPartyBalance({...latest,entries:[]},"sale"),"");
  assert.equal(settlementPartyBalance({...latest,activity:null},"sale"),"");
  console.log("PASS settlement party balance follows unrelated postings and clears on unavailable snapshots");
  finance.activity[1].ar_balance=null;
  assert.equal(slipBookBalance(finance,entries,"sale",false),"");
  console.log("PASS draft balance hint follows selected book and latest posted balances without netting or rounding");
}
{
  const sale={party:"S",side:"sale",start:"2026-02-01",end:"2026-02-28"};
  const purchase={...sale,party:"P",side:"purchase"};
  const periods=activeClosingPeriods([{active:true,payload:{...sale,reason:"QA"}},
    {active:false,payload:purchase},{active:false,payload:{closed:"old"}}]);
  assert.deepEqual(periods,[sale]);
  assert.deepEqual(closedTradePeriod(periods,"S","sale_return",sale.end),sale);
  for(const kind of ["sale_credit","sale_refund","receipt","payment","purchase_return"])
    assert.equal(closedTradePeriod(periods,"S",kind,sale.start),undefined);
  assert.deepEqual(activeClosingPeriods([{active:false,payload:sale}]),[]);
  for(const bad of [null,{...sale,party:" "},{...sale,side:"receipt"},{...sale,end:"2026-02-29"},
    {...sale,end:"2026-01-31"},{...sale,start:undefined}])
    assert.throws(()=>activeClosingPeriods([{active:true,payload:sale},{active:true,payload:bad}]),/마감 거래처/);
  assert.throws(()=>activeClosingPeriods([{payload:sale}]),/마감 이력/);
  assert.deepEqual(activeClosingPeriods([]),[]);
  console.log("PASS draft recheck keeps only active closing periods and excludes payments and credits");
}
{
  assert.deepEqual(returnImpact("sale_return",3300n,300n),{total:"매출 감액 합계 -3,300원",detail:"공급가액 -3,000원 · 세액 -300원"});
  assert.deepEqual(returnImpact("purchase_return",700,0),{total:"매입 감액 합계 -700원",detail:"공급가액 -700원 · 세액 0원"});
  assert.deepEqual(returnImpact("sale_return",101,1,true),{total:"매출 감액 취소 합계 +101원",detail:"공급가액 +100원 · 세액 +1원"});
  assert.equal(returnImpact("purchase",110,10),null);
  const impact=returnImpactHTML("sale_return",3300,300,false,3,"<b>100원권</b>");
  assert.equal(impact.total,'매출 감액 합계 <span data-amount="negative">-3,300원</span>');
  assert.equal(impact.detail,'매출수량 -3&lt;b&gt;100원권&lt;/b&gt; · 공급가액 <span data-amount="negative">-3,000원</span> · 세액 <span data-amount="negative">-300원</span>');
  const undo=returnImpactHTML("purchase_return",1300,0,true,2,"개");
  assert.equal(undo.total,'매입 감액 취소 합계 <span data-amount="positive">+1,300원</span>');
  assert.match(undo.detail,/공급가액 <span data-amount="positive">\+1,300원<\/span> · 세액 <span data-amount="zero">0원/);
  assert.equal(returnImpactHTML("purchase",110,10),null);
  console.log("PASS return decisions only style actual amounts, escape unit text and preserve unsigned zero");
  assert.equal(returnImpact("sale_refund",110,10),null);
  assert.equal(returnImpact("sale_return",3300,300,false,3,"개").detail,"매출수량 -3개 · 공급가액 -3,000원 · 세액 -300원");
  assert.equal(returnImpact("purchase_return",1000,0,true,2,"묶음").detail,"매입수량 +2묶음 · 공급가액 +1,000원 · 세액 0원");
  assert.equal(returnImpact("sale_return",1000,0,false,0).detail,"공급가액 -1,000원 · 세액 0원");
  console.log("PASS return previews use a negative amount and tax while reversals restore the amount");
}
{
  const ship={action_id:"s",operation:"ship",reservation_id:"r",sku_id:"p",party_id:"b",created_at:"09"};
  const move={...ship,operation:"return",action_id:"m1",quantity:3,created_at:"10"};
  const used={movement_id:"m1",quantity:2,kind:"sale_return",state:"draft"};
  const list=[ship,move,{...move,action_id:"early",created_at:"08"},
    {...move,action_id:"other",reservation_id:"x"},{...move,action_id:"wrong",sku_id:"q"},
    {...move,action_id:"wrong-party",party_id:"a"},{...ship,action_id:"s2",created_at:"11"},
    {...move,action_id:"m2",created_at:"11"},{...move,action_id:"full",created_at:"13"}];
  const index=recoveryIndex(list,[used,{...used,state:"discarded"},{...used,reversal_id:"u",state:"posted"},
    {...used,movement_id:"full",quantity:3,state:"posted"}]);
  assert.equal(index.available("s"),4);
  assert.equal(index.available("s2"),3);
  assert.equal(index.available("missing"),0);
  assert.equal(index.unavailableReason("s"),"");
  assert.equal(index.unavailableReason("missing"),"연결 출고 내역 확인 필요");
  const full={...used,quantity:3};
  const allocated=recoveryIndex([ship,move,{...ship,action_id:"later",created_at:"11"}],[full]);
  assert.equal(allocated.unavailableReason("s"),"회수분 전량 배정");
  assert.equal(allocated.unavailableReason("later"),"출고 후 회수 내역 없음");
  assert.equal(recoveryIndex([ship,move],[{...full,reversal_id:"rev"}]).unavailableReason("s"),"");
  assert.equal(recoveryIndex([ship,{...move,party_id:"other"}],[full]).unavailableReason("s"),"출고 후 회수 내역 없음");
  assert.deepEqual(index.choices("s").map(x=>[x.action_id,x.free]),[["m1",1],["m2",3]]);
  assert.deepEqual(index.choices("s2").map(x=>x.action_id),["m2"]);
  assert.deepEqual(index.choices("s","m2").map(x=>x.free),[3]);
  assert.deepEqual(index.choices("s2","m1"),[]);
  assert.deepEqual(recoveryIndex(null,[]).choices("s"),[]);
  console.log("PASS original return choices follow free recoveries by reservation, SKU, party and shipment time");
}
{
  const row={state:"draft",kind:"sale_return",quantity:2,tax:3,target_id:"a"};
  const list=returnAllocations([row,{...row,kind:"purchase_return",target_id:"b"},
    {...row,state:"posted",quantity:1,tax:1},{...row,kind:"receipt"},{...row,state:"discarded"},
    {...row,state:"posted",reversal_id:"undo"}]);
  assert.deepEqual(list.get("a"),{quantity:3,pending:2,tax:4,pendingTax:3});
  assert.deepEqual(list.get("b"),{quantity:2,pending:2,tax:3,pendingTax:3});
  assert.match(returnTaxBasis({quantity:5,tax:7},list.get("a"),"2","3"),/확정 세액 1원 − 초안 세액 3원 = 3원/);
  const original={quantity:5,tax:7};
  assert.equal(returnLineTax(original,list.get("a"),"1"),1);
  assert.equal(returnLineTax(original,list.get("a"),"2"),3);
  assert.equal(returnLineTax(original,list.get("a"),"3"),"");
  assert.equal(returnLineTax(original,list.get("a"),""),"");
  assert.equal(returnLineTax({quantity:2,tax:1},undefined,"1"),1);
  assert.equal(returnLineTax({quantity:5,tax:5},{quantity:1,tax:5},"2"),0);
  console.log("PASS draft and posted returns share original quantity and allocate residual tax only once");
}
import {returnTaxBasis} from "../static/erp/ledger.js";
{
  const row={quantity:3,tax:301},used={quantity:1,pending:1,tax:100};
  assert.equal(returnTaxBasis(row,used,"1","100"),"원세액 301원 × 1 / 3 · 반올림 100원");
  assert.match(returnTaxBasis(row,used,"2","201"),/기존 반품 세액 100원 = 201원/);
  assert.match(returnTaxBasis(row,{quantity:1,tax:300},"1","1"),/잔여 세액 한도 1원/);
  for(const [q,t] of [["1","99"],["2","200"],["3","301"],["",""]])
    assert.equal(returnTaxBasis(row,used,q,t),"");
  console.log("PASS return tax explanation distinguishes rounded, capped, manual and final amounts");
}
{
  const row={qty:"2",price:"2500",tax:"500"},extra={qty:"1",price:"100",tax:"10"};
  const compare=(amount,lines=[row,extra])=>compareEntryTotal(amount,lines);
  assert.equal(compare("").state,"idle");
  assert.equal(compare("  5,610 ").state,"match");
  assert.equal(compare("5600").difference,10n);
  assert.equal(compare("5700").difference,-90n);
  assert.equal(compare("5500",[row]).state,"match");
  for(const invalid of ["0","1e3","55,00","-1","0.1","1 200","12345678901234"])
    assert.equal(compare(invalid).state,"invalid");
  for(const changes of [{price:""},{tax:""},{qty:"0"},{price:"3e2"},{tax:"-1"},{price:"500000000000"}])
    assert.equal(compare("110",[extra,{...row,...changes}]).state,"incomplete");
  const big={qty:"1",price:"999999999999",tax:"0"};
  assert.equal(compare("1,999,999,999,998",[big,big]).state,"match");
  assert.equal(dueTotal([big,big]),0);
  console.log("PASS compare all item amounts and taxes in won without matching partially entered lines");
}
import {recoveryRemainder,recoverySummary,initialRecoveryFor} from "../static/erp/ledger.js";
{
  const rows=[{action_id:"A",free:3},{action_id:"B",free:1}];
  const preference={original:"sale",action:"B"};
  assert.equal(initialRecoveryFor(rows,"sale",preference),rows[1]);
  assert.equal(initialRecoveryFor(rows,"other",preference),rows[0]);
  assert.equal(initialRecoveryFor(rows,"sale"),rows[0]);
  assert.equal(initialRecoveryFor(rows.slice(0,1),"sale",preference),rows[0]);
  assert.equal(initialRecoveryFor([],"sale",preference),undefined);
  assert.match(recoverySummary(rows,4,rows[1],"개"),/반입 가능 합계 4 · 한 번에 최대 3\n다음 화면 · 회수 2\/2 · 입력 한도 1개/);
  assert.match(recoverySummary(rows,2,rows[0],"세트"),/회수 1\/2 · 입력 한도 2세트/);
  assert.doesNotMatch(recoverySummary([rows[0]],3,rows[0],"개"),/입력 한도/);
  console.log("PASS return preview distinguishes the selected recovery from both aggregate and largest allowance");
}
{
  const rows=[{free:2},{free:5}];
  assert.match(recoverySummary(rows,10),/회수 2건 · 반입 가능 합계 7 · 한 번에 최대 5/);
  assert.match(recoverySummary(rows,3),/합계 3 · 한 번에 최대 3/);
  assert.equal(recoverySummary([],2),"");
  assert.equal(recoverySummary(rows,0),"");
  console.log("PASS original picker separates all returns from one recovery limit");
}
{
  const rows=[{action_id:"first",free:3},{action_id:"last",free:3}];
  assert.match(recoveryRemainder(rows,"last",6,"2"),/선택 회수 2\/2 잔여 1 · 원매출 잔여 4$/);
  assert.match(recoveryRemainder(rows,"first",2,"2"),/선택 회수 1\/2 잔여 1 · 원매출 잔여 0$/);
  for(const qty of ["","0","3","1e0"])assert.equal(recoveryRemainder(rows,"first",2,qty),"");
  assert.equal(recoveryRemainder(rows,"last",6,"4"),"");
  assert.equal(recoveryRemainder(rows,"missing",6,"1"),"");
  console.log("PASS separate projected recovery and sale quantities");
}
import {ledgerRecordStep,ledgerSearchStep} from "../static/erp/ledger.js";
{
  assert.equal(ledgerSearchStep({key:"ArrowDown"},4,2),0);
  assert.equal(ledgerSearchStep({key:"ArrowUp"},4,2),3);
  assert.equal(ledgerSearchStep({key:"Enter"},4,2),2);
  assert.equal(ledgerSearchStep({key:"Enter"},0,0),undefined);
  for(const key of ["Tab","Home","End","Escape"])assert.equal(ledgerSearchStep({key},4,1),undefined);
  for(const guard of ["repeat","shiftKey","ctrlKey","isComposing","defaultPrevented"])
    assert.equal(ledgerSearchStep({key:"Enter",[guard]:true},4,1),undefined);
  console.log("PASS ledger search navigation respects text editing and composition");
}
{
  for(const [key,expected] of [["ArrowUp",2],["ArrowDown",4],["Home",0],["End",9],["PageUp",0],["PageDown",7]])
    assert.equal(ledgerRecordStep({key},3,10,4.7),expected);
  for(const guard of ["repeat","ctrlKey","shiftKey","isComposing","defaultPrevented"])
    assert.equal(ledgerRecordStep({key:"PageDown",[guard]:true},0,4,3),undefined);
  assert.equal(ledgerRecordStep({key:"PageDown"},0,0),undefined);
  assert.equal(ledgerRecordStep({key:"Tab"},0,2),undefined);
  console.log("PASS keyboard ledger navigation stays within filtered records");
}
import {ledgerProductStock} from "../static/erp/ledger.js";
{
  const row={kind:"sale",movement_id:"a",party_id:"s",sku_id:"pan"};
  const move={action_id:"a",reservation_id:"part",party_id:"s",sku_id:"pan",operation:"ship"};
  const order={id:"part",party_id:"s",stock_id:"pan2",component_parent:"kit",component_line:"B"};
  const db={orders:[{...order,id:"other",stock_id:"pan1"},order],fulfilment:[move]};
  assert.equal(ledgerProductStock(row,db),"pan2");
  assert.equal(ledgerProductStock({...row,kind:"sale_return"},{...db,fulfilment:[{...move,operation:"return"}]}),"pan2");
  for(const edit of [{kind:"sale_return"},{sku_id:"kit"},{party_id:"other"},{movement_id:"other"},{manual_stock_id:"pan1"}])
    assert.equal(ledgerProductStock({...row,...edit},db),undefined);
  assert.equal(ledgerProductStock(row,{...db,orders:[{...order,party_id:"other"}]}),undefined);
  assert.equal(ledgerProductStock({manual_stock_id:"pan1"},db),"pan1");
  assert.equal(ledgerProductStock({balju_line:"B"},db),undefined);
  console.log("PASS ledger warehouse follows the component reservation for shipments and recoveries");
}
import {ledgerHistorySide} from "../static/erp/ledger.js";
{
  const row={party_id:"s",sku_id:"pan",balju_line:"L"};
  for(const side of ["sale","purchase"]){
    assert.equal(ledgerHistorySide({...row,kind:side}),side);
    assert.equal(ledgerHistorySide({...row,kind:side+"_return"}),side);
    assert.equal(ledgerHistorySide({...row,kind:side,cost_type:"fee"}),undefined);
  }
  assert.equal(ledgerHistorySide({...row,kind:"receipt"}),undefined);
  assert.equal(ledgerHistorySide({kind:"sale"}),undefined);
  console.log("PASS ledger item history uses the original trade side");
}
import {retainedReturnTax} from "../static/erp/ledger.js";
{
  const original={quantity:19,tax:2983},used={quantity:2,tax:314};
  assert.equal(retainedReturnTax(original,used,"8","1255",null),1256);
  assert.equal(retainedReturnTax(original,used,"8","1257",{quantity:1,tax:140}),1256);
  assert.equal(retainedReturnTax({quantity:5,tax:1},null,"1","1",null),0);
  const current={quantity:8,tax:1255};
  assert.equal(retainedReturnTax(original,used,"8","1255",current),null);
  for(const [qty,tax] of [["8","1256"],["17","2668"],["18","1"],["8","2670"],["","0"],["8","1e3"],["8",""]])
    assert.equal(retainedReturnTax(original,used,qty,tax,null),null);
  console.log("PASS return refresh offers a new partial VAT without replacing deliberate overrides or required corrections");
}
import {manualReturnTax,returnTaxHistory} from "../static/erp/ledger.js";
{
  const manual={quantity:1,tax:97};
  const retained=returnTaxHistory(manual,"3","302",299);
  assert.match(retained,/현재 입력 세액 302원 · 수량 기준 299원.*수기 세액 97원/);
  assert.doesNotMatch(retained,/재계산/);
  assert.match(returnTaxHistory(manual,"3","302",302),/302원으로 재계산/);
  assert.match(returnTaxHistory(manual,"1","97",100),/직접 입력한 세액 적용 중/);
  assert.match(returnTaxHistory(manual,"2","0",0),/0원으로 재계산/);
  assert.equal(returnTaxHistory(manual,"3","302",""),"");
  assert.equal(returnTaxHistory(null,"1","100",100),"");
  console.log("PASS refreshed return tax distinguishes a retained entry from the new suggestion");
}
import {warehouseOption} from "../static/erp/ledger.js";
{
  const stock={warehouse:"본창고",available:87,unit:"세트"};
  assert.equal(warehouseOption(stock,"sale_return"),"본창고 · 반품 입고");
  assert.equal(warehouseOption(stock,"purchase_return"),"본창고 · 반출용 판매가능 87세트");
  assert.equal(warehouseOption(stock,"sale"),"본창고 · 판매가능 87세트");
}
import {excessReturnLimit,returnQuantityExcessText,returnQuantityLabel,exhaustedReturnBalance} from "../static/erp/ledger.js";
{
  const item={quantity:5,tax:7},used={quantity:2,tax:3,pending:2};
  assert.deepEqual(manualReturnTax(item,used,"1","2"),{quantity:1,tax:2});
  assert.deepEqual(manualReturnTax(item,used,"1","0"),{quantity:1,tax:0});
  for(const [qty,tax] of [["1","1"],["1","5"],["1","1e0"],["1",""],["3","3"],["4","0"]])
    assert.equal(manualReturnTax(item,used,qty,tax),null);
  console.log("PASS valid partial return tax overrides only");
}
{
  const item={quantity:3,tax:330},pending={quantity:1,tax:110,pending:1};
  assert.deepEqual(manualReturnTax(item,null,"2","222"),{quantity:2,tax:222});
  assert.equal(manualReturnTax(item,pending,"2","222"),null);
  assert.deepEqual(manualReturnTax(item,pending,"1","112"),{quantity:1,tax:112});
  console.log("PASS concurrent return invalidates only stale VAT overrides");
}
{
  const sale={kind:"sale",quantity:19};
  assert.deepEqual(exhaustedReturnBalance(sale,{quantity:19,pending:17},"개"),
    {label:"반품 가능 수량 0개",detail:"원전표 19개 · 반입 확정 2개 · 반품 초안 17개 제외"});
  assert.equal(exhaustedReturnBalance({kind:"purchase",quantity:1250},{quantity:1250,pending:0},"세트").detail,
    "원전표 1,250세트 · 반출 확정 1,250세트");
  assert.equal(exhaustedReturnBalance(sale,{quantity:19,pending:19}).detail,"원전표 19 · 반입 확정 0 · 반품 초안 19 제외");
  for(const used of [null,{quantity:18,pending:0},{quantity:20,pending:0},{quantity:19},
      {quantity:19,pending:-1},{quantity:19,pending:20},{quantity:19,pending:0.5}])
    assert.equal(exhaustedReturnBalance(sale,used),null);
  console.log("PASS verified zero return balances distinguish drafts and posted returns from unknown limits");
}
assert.equal(returnQuantityLabel("8","개"),"반품 수량 · 최대 8개");
assert.equal(returnQuantityLabel("1","세트"),"반품 수량 · 최대 1세트");
assert.equal(returnQuantityLabel("4200"),"반품 수량 · 최대 4,200");
for(const cap of ["","0","-1","1.5","100000000",undefined])
  assert.equal(returnQuantityLabel(cap,"개"),"반품 수량 · 한도 확인 필요");
console.log("PASS return quantity label shows the current input limit and omits unverified limits");
assert.equal(excessReturnLimit("4","3"),"3");
for(const [qty,max] of [["3","3"],["2","3"],["4","0"],["4",""],["4.5","3"],["1e2","3"],["100000000","3"]])
  assert.equal(excessReturnLimit(qty,max),"");
console.log("PASS return adjustment uses the active positive quantity limit only");
assert.equal(returnQuantityExcessText("9","8",8,"개"),"원전표 잔여 8개 · 1개 초과");
assert.equal(returnQuantityExcessText("3","1",8,"세트"),"선택한 회수분 잔여 1세트 · 2세트 초과");
assert.equal(returnQuantityExcessText("2500","1000",1000),"원전표 잔여 1,000 · 1,500 초과");
for(const value of ["8","7","0","", "1e2","9.5"])
  assert.equal(returnQuantityExcessText(value,"8",8,"개"),"");
assert.equal(returnQuantityExcessText("9","0",0,"개"),"");
console.log("PASS quantity warning distinguishes the original line from a smaller selected recovery and ignores warehouse availability");
import {supplyAlternatives} from "../static/erp/ledger.js";
{
  const hint=(expected,qty="2",price="1000",state="mismatch")=>supplyAlternatives({state,expected},{qty,price});
  assert.match(hint(3000n),/단가 1,500원 또는 단가 유지 시 수량 3$/);
  assert.match(hint(2101n),/단가 산출 불가/);
  assert.match(hint(1000n,"","500","incomplete"),/수량 2$/);
  assert.equal(hint(100000000n,"","1"),"");
  assert.equal(hint(1000000000000n),"");
  assert.equal(hint(2000n,"2","1000","match"),"");
  assert.equal(hint(0n,"0","0","invalid"),"");
  console.log("PASS exact supply comparison alternatives respect both input limits");
}
import {originalRoundingNote,calculatedAmountReview,compareDraftAmounts,slipDifferenceLabel,slipSaveKeys,manualAmountsHTML,reviewMoneyHTML,previewReferenceCheck} from "../static/erp/ledger.js";
{
  const a={qty:"1",price:"2961",tax:"299"},b={qty:"3",price:"1001",tax:"297"};
  assert.equal(previewReferenceCheck([a,b],"",""),null);
  const comparison=previewReferenceCheck([{...a,supplyReview:"2,960"},{...b,supplyReview:"3004"}],"6560","596");
  assert.equal(comparison.target,"supply");
  assert.equal(comparison.cashNotice,"입력 합계 기준 · 1번째 품목 공급가 확인 필요");
  assert.match(previewReferenceCheck([a,{...b,supplyReview:"3004"}],"","").cashNotice,/2번째 품목 공급가/);
  assert.match(comparison.text,/합계 일치.*세액 일치.*공급가 확인 · 1, 2번 품목/);
  assert.deepEqual(comparison.notes,["원본 2,960원 · 공급가 1원 초과","원본 3,004원 · 공급가 1원 부족"]);
  const partial=previewReferenceCheck([a,{...b,supplyReview:"3003"}],"","");
  assert.match(partial.text,/2건 중 1건 대조 · 1건 일치/);
  assert.equal(partial.target,"");
  assert.equal(partial.cashNotice,"");
  assert.deepEqual(partial.notes,["",""]);
  assert.equal(previewReferenceCheck([a,b],"6561","596").target,"total");
  assert.equal(previewReferenceCheck([a,b],"6560","597").target,"vat");
  assert.match(previewReferenceCheck([a,b],"100","101").text,/원본 세액이 총액보다/);
  assert.match(previewReferenceCheck([{...a,supplyReview:"?"},b],"","").notes[0],/정수/);
  console.log("PASS internal item preview keeps offsetting supply differences visible and optional references separate");
}
{
  const review=reviewMoneyHTML("원본 총액 9,000원 · 입력 합계 8,000원 · 원본보다 1,000원 부족");
  assert.equal(review.match(/<strong>/g).length,2);
  assert.equal(review.match(/data-amount=/g).length,3);
  assert.match(review,/1,000원<\/span> 부족/);
  assert.match(reviewMoneyHTML("세액 일치 · 0원"),/data-amount="zero">0원/);
  assert.match(reviewMoneyHTML("합계 일치 · 2,400원"),/strong><span data-amount="positive">2,400원/);
  assert.equal(reviewMoneyHTML("원본 세액은 0원 이상, 13자리 이내로 입력하세요."),"원본 세액은 0원 이상, 13자리 이내로 입력하세요.");
  const hint=reviewMoneyHTML("2번째 품목 <확인> · 수량 유지 시 단가 1,200원 또는 단가 유지 시 수량 1,200");
  assert.equal(hint.match(/data-amount=/g).length,1);
  assert.ok(hint.includes("&lt;확인&gt;"));
  console.log("PASS voucher review keeps comparison amounts distinct from quantities and thresholds");
}
{
  const zero=manualAmounts("3","","3,300","zero");
  const text=manualAmountsHTML(zero,"1200");
  assert.match(text,/세액 <span data-amount="zero">0원<\/span>/);
  assert.match(text,/<b>합계 <span data-amount="positive">3,300원<\/span><\/b>/);
  assert.match(text,/data-amount="negative">-1,200원<\/span> 감소/);
  assert.match(manualAmountsHTML(zero,"0"),/기존 세액과 동일/);
  assert.doesNotMatch(manualAmountsHTML(zero,""),/data-tax-difference/);
  assert.match(manualAmountsHTML(manualAmounts("3","335","","round"),"0"),/data-amount="positive">101원<\/span> 증가/);
  assert.equal(manualAmountsHTML({error:"<금액>"},"0"),"&lt;금액&gt;");
  console.log("PASS manual VAT preview keeps signed differences distinct from zero and missing tax");
}
{
  const rows=[{qty:"1",price:"500",tax:"50",supplyReview:"500"},{qty:"3",price:"",tax:"0",supplyReview:"3000"}];
  const original=structuredClone(rows);
  const calc=manualAmounts("3","","3,300","");
  const review=(total,vat)=>calculatedAmountReview(rows,1,calc,total,vat);
  assert.match(review("3,850","350"),/합계 일치 · 3,850원 · 세액 일치 · 350원 · 2번째 품목 공급가 일치/);
  assert.match(review("3,850","349"),/1원 초과/);
  assert.match(review("3,850","3850"),/원본 총액과 세액이 같습니다/);
  assert.match(review("3,851","350"),/1원 부족/);
  assert.deepEqual(rows,original);
  rows[0].supplyReview="501";
  assert.match(review("3850","350"),/1번째 품목 공급가 1원 부족/);
  rows[0].price="";
  assert.match(review("3850","350"),/모든 품목의 수량/);
  assert.equal(calculatedAmountReview([{qty:"3"}],0,calc,"",""),"");
  assert.equal(calculatedAmountReview(rows,1,{error:"확인"},"3850","350"),"");
  console.log("PASS calculated price and tax compare the proposed whole voucher without changing any source line");
}
{
  const row={qty:"1",price:"100",tax:"10"},rows=[row,row];
  assert.ok(compareDraftAmounts("221",rows).reviewLines);
  assert.ok(compareDraftAmounts("220",rows,"19").reviewLines);
  assert.ok(!compareDraftAmounts("220",rows,"20").reviewLines);
  assert.ok(!compareDraftAmounts("221",[row]).reviewLines);
  assert.ok(!compareDraftAmounts("221",[row,{...row,supplyReview:"101"}]).reviewLines);
  assert.ok(!compareDraftAmounts("221",rows,"222").reviewLines);
  console.log("PASS review the list for unattributed multi-line total or tax differences");
}
{
  const row={qty:"1",price:"2961",tax:"299",supplyReview:"2961"};
  for(const [gross,tax,delta] of [["3257","296","+3"],["3262","301","-2"]]){
    const change=roundItemGross(1,2961,Number(tax));
    const check=compareDraftAmounts(gross,[row],tax);
    assert.ok(originalRoundingNote(check,change).includes("세액 "+delta+"원"));
    assert.equal(check.state,"mismatch");
    assert.equal(check.target,"total");
    assert.ok(originalRoundingNote(compareDraftAmounts(gross,[row]),change));
    for(const invalid of [compareDraftAmounts("3260",[row],tax),compareDraftAmounts(gross,[row],"298"),
      compareDraftAmounts(gross,[{...row,supplyReview:"2960"}],tax),compareDraftAmounts(gross,[row,row]),
      compareDraftAmounts(gross,[row],"bad")])assert.equal(originalRoundingNote(invalid,change),"");
    for(const lost of [null,{error:"금액 확인"},{...change,before:3259}])assert.equal(originalRoundingNote(check,lost),"");
  }
  console.log("PASS only explain verified pre-rounding references without accepting a mismatched draft");
}
{
  const line=(sku,tax)=>({sku,qty:"1",price:"2961",tax:"299",supplyReview:"2961",
    adjustment:roundItemGross(1,2961,tax)});
  const up=line("A",296),down=line("B",301);
  const explain=(rows,total="6519",vat="597")=>previewReferenceCheck(rows,total,vat);
  for(const rows of [[up,down],[down,up]]){
    const check=explain(rows);
    assert.equal(check.cashNotice,"반올림 +1원 · 원본 총액 확인 필요");
    assert.ok(check.text.includes("원본 총액과 세액은 반올림 전 합계와 같습니다. 품목별 10원 반올림 2건 · 세액 조정 합계 +1원"));
    assert.equal(check.target,"total");
    assert.deepEqual(check.notes,["",""]);
  }
  const exact={sku:"C",qty:"2",price:"1500",supplyReview:"3000",tax:"300"};
  assert.equal(explain([down,exact],"6562","601").cashNotice,"반올림 -2원 · 원본 총액 확인 필요");
  assert.doesNotMatch(explain([up,{...down,supplyReview:""}]).cashNotice,/반올림/);
  assert.match(explain([down,exact],"6562","601").text,/반올림 1건 · 세액 조정 합계 -2원/);
  for(const diff of [{sku:""},{tax:""},{taxFree:true},{supplyReview:""},{supplyReview:"2960"},
    {adjustment:null},{adjustment:{error:"금액 확인"}},{adjustment:{...up.adjustment,before:3256}},
    {adjustment:{...up.adjustment,tax:298}},{adjustment:{...up.adjustment,delta:2}}])
    assert.doesNotMatch(explain([{...up,...diff},down]).text,/반올림/);
  for(const [total,vat] of [["6519",""],["","597"],["6519","598"],["6520","597"],["6518","596"],["6519","bad"]])
    assert.doesNotMatch(explain([up,down],total,vat).text,/반올림/);
  assert.doesNotMatch(explain([{...up,supplyReview:"2962"},{...down,supplyReview:"2960"}]).text,/반올림/);
  assert.doesNotMatch(explain([line("A",297),down],"6520","598").text,/반올림/);
  console.log("PASS explain multi-item VAT differences only with full matching supplies and verified line changes");
  const proposed=roundedManualAmounts(manualAmounts("1","2961","","round"));
  const before=structuredClone(down);
  assert.match(calculatedAmountReview([down,down],0,proposed,"6519","597"),/세액 조정 합계 \+1원/);
  assert.doesNotMatch(calculatedAmountReview([down,down],0,proposed,"6524","602"),/반올림/);
  assert.match(calculatedAmountReview([down],0,proposed,"3257","296"),/세액 \+3원/);
  assert.match(explain([down],"3262","301").text,/세액 -2원/);
  assert.deepEqual(down,before);
  console.log("PASS tax calculation uses the proposed adjustment without reusing a previous tax for the same final amount");
}
{
  for(const [label,more] of [["초안 저장",{disabled:false}],["전체 초안 저장",{disabled:true}],["반입 초안 저장",null]]){
    const fields={inert:false},save={textContent:label},previous=more?.disabled;
    const unlock=lockDraftEditor(fields,save,more);
    assert.equal(fields.inert,true);
    assert.equal(save.textContent,"저장 중…");
    if(more)assert.equal(more.disabled,true);
    unlock();
    assert.equal(fields.inert,false);
    assert.equal(save.textContent,label);
    assert.equal(more?.disabled,previous);
  }
  console.log("PASS draft fields and continuous save stay locked only while the submitted values are pending");
}
assert.match(slipSaveKeys(false,false),/Shift\+Enter 저장 버튼으로 이동.*Ctrl\+Enter 한 건 저장.*Alt\+Enter 연속 저장/);
assert.match(slipSaveKeys(false,false),/Alt\+Enter 연속 저장.*Ctrl\+Alt\+Enter/);
assert.match(slipSaveKeys(true,true),/전체 초안 저장.*Ctrl\+Alt\+Enter 연속 저장/);
assert.doesNotMatch(slipSaveKeys(true,false),/연속 저장/);
assert.match(slipSaveKeys(true,false),/Ctrl\+Enter 품목별 분리 저장 · 연속 입력 불가/);
{
  const label=(amount,tax)=>{
    const {total,vat}=compareDraftAmounts(amount,[{qty:"2",price:"1000",tax:"200"}],tax);
    return slipDifferenceLabel(total,vat);
  };
  assert.equal(label("2201","199"),"총액 1원 부족");
  assert.equal(label("2200","199"),"세액 1원 초과");
  assert.equal(label("2200","200"),"");
  assert.equal(label("",""),"");
}
{
  const row={qty:"2",price:"10",tax:"2"};
  const rows=[row,{...row,supplyReview:"19"}];
  assert.equal(compareDraftAmounts("45",rows,"5").target,"supply");
  assert.equal(compareDraftAmounts("45",rows,"5").entryField,"price");
  assert.equal(compareDraftAmounts("23",[row]).entryField,"price");
  assert.equal(compareDraftAmounts("22",[row],"3").entryField,"tax");
  assert.equal(compareDraftAmounts("23",[row],"3").entryField,"tax");
  assert.deepEqual(compareDraftAmounts("22",[row],"3").supply,{expected:19n,actual:20n,difference:1n});
  assert.equal(compareDraftAmounts("22",[row],"").supply,null);
  assert.equal(compareDraftAmounts("22",[row],"0").supply.difference,-2n);
  assert.equal(compareDraftAmounts("23",[row],"2").entryField,"price");
  const equal=compareDraftAmounts("1,100",[{qty:"",price:"",tax:""}],"1100");
  assert.equal(equal.state,"invalid");
  assert.match(equal.conflict,/같습니다/);
  assert.equal(equal.entryField,"");
  const reversed=compareDraftAmounts("1",[row],"2");
  assert.equal(reversed.target,"total");
  assert.match(reversed.conflict,/1원 큽니다/);
  assert.equal(compareDraftAmounts("22",[row],"23").target,"vat");
  assert.equal(compareDraftAmounts("1",[],"0").state,"incomplete");
  assert.equal(compareDraftAmounts("x",[row]).entryField,"");
  rows[1].supplyReview="20";
  assert.equal(compareDraftAmounts("45",rows,"5").entryField,"");
  assert.equal(compareDraftAmounts("44",rows,"5").entryField,"");
  assert.equal(compareDraftAmounts("45",rows,"5").target,"total");
  assert.equal(compareDraftAmounts("44",rows,"5").target,"vat");
  assert.equal(compareDraftAmounts("44",rows,"4").target,"");
  console.log("PASS review shortcut prioritizes the affected item then total and VAT");
}
{
  const rows=[{qty:"2",price:"1000",tax:"200",supplyReview:"2,000"},
    {qty:"3",price:"1000",tax:"300",supplyReview:"3001"}];
  const check=()=>compareDraftAmounts("5500",rows,"500");
  assert.match(check().referenceGap,/5,001원.*5,000원.*1원 초과/);
  assert.equal(check().target,"supply");
  rows[1].supplyReview="2999";
  assert.match(check().referenceGap,/1원 부족/);
  assert.equal(compareDraftAmounts("5500",rows).referenceGap,"");
  for(const value of ["","x","3000"]){
    rows[1].supplyReview=value;
    assert.equal(check().referenceGap,"");
  }
  assert.equal(check().state,"match");
  console.log("PASS cross-check complete original line amounts against gross less VAT");
}
{
  const row={qty:"2",price:"1000",tax:"200",supplyReview:"2000"};
  const check=(total,tax)=>compareDraftAmounts(total,[row],tax);
  assert.match(check("2201","200").referenceGap,/원본 공급가 2,000원.*2,001원.*1원 부족/);
  assert.match(check("2199","200").referenceGap,/1원 초과/);
  assert.equal(check("2200","200").referenceGap,"");
  assert.equal(check("2201","").referenceGap,"");
  assert.equal(check("2000","0").referenceGap,"");
  console.log("PASS single-item source supply is cross-checked independently of entered amounts");
}
{
  const rows=[{qty:"2",price:"1000",tax:"200"},{qty:"1",price:"3000",tax:"300"}];
  const check=compareDraftAmounts("5,500",rows,"501");
  assert.equal(check.total.state,"match");
  assert.equal(check.state,"mismatch");
  assert.equal(check.vat.difference,-1n);
  assert.equal(compareDraftAmounts("",rows,"500").state,"match");
  assert.equal(compareDraftAmounts("5501",rows,"500").state,"mismatch");
  assert.equal(compareDraftAmounts("",rows,"0.00").state,"invalid");
  assert.equal(compareDraftAmounts("",rows,"-1").state,"invalid");
  rows[0].tax=rows[1].tax="0";
  assert.equal(compareDraftAmounts("5000",rows,"0").state,"match");
  assert.equal(compareDraftAmounts("0",rows,"0").state,"invalid");
  rows[1].tax="";
  assert.equal(compareDraftAmounts("",rows,"0").state,"incomplete");
}
{
  const first={qty:"2",price:"1000",tax:"200",supplyReview:"2,001"};
  const last={qty:"3",price:"1000",tax:"300",supplyReview:"2999"};
  const check=compareDraftAmounts("5,500",[first,last]);
  assert.equal(check.total.state,"match");
  assert.equal(check.state,"mismatch");
  assert.equal(check.first,0);
  assert.deepEqual(check.items.map(r=>r.difference),[-1n,1n]);
  first.supplyReview="2000";
  assert.equal(compareDraftAmounts("",[first,last]).first,1);
  delete last.supplyReview;
  assert.equal(compareDraftAmounts("",[first,last]).matched,1);
  assert.equal(compareDraftAmounts("5501",[first,last]).state,"mismatch");
  assert.equal(compareDraftAmounts("5500",[first,last]).state,"match");
  assert.equal(compareDraftAmounts("",[last]).state,"idle");
  first.tax="";
  assert.equal(compareDraftAmounts("",[first]).state,"match");
  assert.equal(compareDraftAmounts("2200",[first]).state,"incomplete");
  first.price="";
  assert.equal(compareDraftAmounts("",[first]).state,"incomplete");
  first.supplyReview="2,00";
  assert.equal(compareDraftAmounts("",[first]).state,"invalid");
  console.log("PASS optional line supplies exclude tax and catch offsetting errors under a matching gross");
}
{
  const lookup=(key,state={},extra={})=>bookLookupKey({key,...extra},{empty:true,prompt:true,...state});
  const plan={target:{name:"planBook"}};
  assert.equal(lookup("1",{payment:true},plan),"typeSearch");
  assert.equal(lookup("b",{payment:true,empty:false},plan),"typeSearch");
  assert.equal(lookup("1",{payment:true},{...plan,isComposing:true}),undefined);
  assert.equal(lookup("b",{payment:true},{...plan,ctrlKey:true}),undefined);
  assert.equal(lookup("1",{payment:true},{target:{name:"book"}}),undefined);
  for(const name of ["book","party"]){
    const target={name};
    assert.equal(lookup("S",{typed:true,empty:false},{target,shiftKey:true}),"typeSearch");
    assert.equal(lookup("0",{typed:true},{target}),"typeSearch");
    assert.equal(lookup("s",{typed:false},{target}),undefined);
    for(const flag of ["isComposing","ctrlKey","altKey","metaKey","defaultPrevented"]){
      assert.equal(lookup("s",{typed:true},{target,[flag]:true}),undefined);
    }
  }
  assert.equal(lookup("Tab"),"search");
  assert.equal(lookup("Tab",{asked:true}),undefined);
  assert.equal(lookup("Enter",{asked:true}),"search");
  for(const key of ["Enter","Tab"]){
    for(const state of [{empty:false},{prompt:false}])assert.equal(lookup(key,state),undefined);
    for(const flag of ["shiftKey","altKey","ctrlKey","metaKey","isComposing","defaultPrevented"])
      assert.equal(lookup(key,{},{[flag]:true}),undefined);
    assert.equal(lookup(key,{},{keyCode:229}),undefined);
  }
  assert.equal(lookup("Enter",{payment:true,prompt:false}),"search");
  assert.equal(lookup("F12",{empty:false,prompt:false}),"search");
  assert.equal(lookup("ㅋ",{empty:false},{ctrlKey:true,code:"KeyZ"}),"favorites");
  console.log("PASS prompt for a missing book on the first forward Tab only and retain explicit search keys");
}
{
  const line={qty:"2",price:"1000",tax:"200"};
  assert.equal(dueTotal([line]),2200);
  const a={...line,sku:"A"};
  assert.equal(dueDraftIssue([line]),"");
  const date={validity:{valueMissing:true},max:"2026-12-28"};
  assert.equal(dueDraftIssue([line],date),"거래일을 입력하세요.");
  date.validity={rangeOverflow:true};
  assert.equal(dueDraftIssue([a,line],date),"거래일은 2026-12-28까지 입력할 수 있습니다.");
  date.validity={badInput:true,valueMissing:true};
  assert.match(dueDraftIssue([a],date),/연도와 월/);
  date.validity={};
  assert.match(dueDraftIssue([a,line],date),/2번째 줄의 품목/);
  assert.equal(dueDraftIssue([a],date),"");
  console.log("PASS Ctrl+M checks the trade date before reviewing due amounts or multiple items");
  assert.match(dueDraftIssue([a,line]),/2번째 줄의 품목/);
  assert.match(dueDraftIssue([a,a]),/중복/);
  assert.equal(dueDraftIssue([a,{...a,manualStock:"W1"}]),"");
  assert.equal(dueDraftIssue([a,{...a,sku:"B"}]),"");
  console.log("PASS multi-item due drafts reject missing items and duplicate SKU and stock pairs");
  const db={finance:{products:[{id:"A",code:"PAN",name:"<팬>",unit:"개"}]},
    stock:[{id:"W1",code:"PAN",warehouse:"본&점"},{id:"W2",code:"PAN",warehouse:"제2창고"},
      {id:"W3",code:"B",warehouse:"다른 품목"}]};
  const split=[{...a,manualStock:"W1"},a,{sku:"A",qty:2,manualStock:"W2",gross:2200}];
  assert.equal(dueLineDetails(db,[a]),"");
  const key=(rows,party="S1",day="2026-12-29",kind="sale",cost="")=>dueDraftKey(kind,party,day,cost,rows);
  const pan={...a,qty:"1",price:"2961",tax:"299",manualStock:"W1"};
  const lid={...a,qty:"1",price:"1001",tax:"99",manualStock:"W2"};
  const pair=[pan,lid];
  assert.equal(key(pair),key([lid,pan]));
  assert.equal(pair[0],pan);
  for(const changed of [[pan],[lid],[pan,lid,lid],[{...pan,price:"2960",tax:"300"},lid],
      [{...pan,manualStock:"W2"},{...lid,manualStock:"W1"}],[{...pan,sku:"B"},lid],
      [{...pan,tax:"309"},{...lid,tax:"89"}]])assert.notEqual(key(pair),key(changed));
  assert.notEqual(key(pair),key(pair,"S2"));
  assert.notEqual(key(pair),key(pair,"S1","2026-12-28"));
  assert.notEqual(key(pair),key(pair,"S1","2026-12-29","purchase"));
  assert.notEqual(key(pair),key(pair,"S1","2026-12-29","sale","freight"));
  const scope={party:"S1",kind:"sale"};
  const adjusted={...pan,roundingBasis:lineRoundingBasis({...scope,...pan},null,roundItemGross(1,2961,296))};
  assert.match(dueLineDetails(db,[adjusted],scope),/data-due-adjustment data-internal-note.*3,257원.*3,260원.*\+3원/);
  assert.match(dueLineDetails(db,[lid,adjusted],scope),/제2창고.*1,100원.*본&amp;점.*3,260원.*data-due-adjustment/);
  assert.equal(dueLineDetails(db,[adjusted],{...scope,party:"S2"}),"");
  assert.equal(dueLineDetails(db,[{...adjusted,tax:"309"}],scope),"");
  assert.equal(dueLineDetails(db,[{...adjusted,gross:3260}],scope),"");
  assert.equal(dueLineDetails(db,[adjusted]),"");
  console.log("PASS due drafts survive pure reordering and report only current row adjustments");
  const details=dueLineDetails(db,split);
  assert.match(details,/PAN &lt;팬&gt; · 본&amp;점 · 2개.*장부만 · 2개.*제2창고 · 2개/);
  assert.equal(details.match(/2,200원/g).length,3);
  assert.equal(details.match(/data-amount="positive"/g).length,3);
  assert.doesNotMatch(details,/판매가능|<팬>/);
  assert.match(dueLineDetails(db,[a,{...a,manualStock:"W3"}]),/창고 확인 필요/);
  assert.equal(dueLineDetails({finance:db.finance},split).match(/창고 확인 필요/g).length,2);
  const specDb={...db,itemProfiles:[{code:"PAN",specification:"<28cm>"}]};
  assert.equal(dueLineDetails(specDb,split),details);
  const authorized=dueLineDetails({...specDb,permissions:["erp_view"]},split);
  assert.equal(authorized.match(/현재 규격 · &lt;28cm&gt;/g).length,3);
  assert.doesNotMatch(authorized,/<28cm>|manualSpec/);
  console.log("PASS due row specs require inventory access and are escaped without shared element IDs");
  const single=(source,row=a)=>dueLineDetails(source,[row],{...scope,singleItem:true});
  const visible={...specDb,permissions:["erp_finance_view","erp_view"]};
  const one=single(visible,adjusted);
  assert.match(one,/data-due-item.*PAN &lt;팬&gt;.*현재 규격 · &lt;28cm&gt;.*본&amp;점 · 1개/);
  assert.match(one,/data-due-adjustment.*3,257원.*3,260원/);
  assert.doesNotMatch(one,/판매가능|매입가|<팬>|<28cm>|manualSpec|data-due-lines/);
  assert.match(single(visible),/장부만 · 2개/);
  assert.equal(single(visible,line),"");
  assert.equal(single(visible,{...a,sku:""}),"");
  const financeOnly={...visible,permissions:["erp_finance_view"]};
  assert.match(single(financeOnly,adjusted),/PAN &lt;팬&gt;.*창고 확인 필요 · 1개/);
  assert.doesNotMatch(single(financeOnly,adjusted),/본&amp;점|28cm/);
  assert.doesNotMatch(single({...visible,itemProfiles:[...visible.itemProfiles,...visible.itemProfiles]}),/28cm/);
  for(const malformed of [{...visible,stock:[...db.stock,db.stock[0]]},{...visible,stock:[]},
      {...visible,componentRecipes:{W1:{parts:[{}]}}},{...visible,stock:[{...db.stock[2],id:"W1"}]}]){
    assert.match(single(malformed,adjusted),/창고 확인 필요/);
    assert.doesNotMatch(single(malformed,adjusted),/본&amp;점|다른 품목/);
  }
  for(const product of [{...db.finance.products[0],id:"X"},{...db.finance.products[0],code:"X"}]){
    const ambiguous=single({...visible,finance:{products:[...db.finance.products,product]}},adjusted);
    assert.match(ambiguous,/품목 확인 필요/);
    assert.doesNotMatch(ambiguous,/PAN|본&amp;점|28cm/);
  }
  console.log("PASS single schedule identifies the item, quantity and warehouse only from unambiguous permitted records");
  console.log("PASS due proposal and confirmation distinguish equal splits without exposing balances");
  const describe=voucherStockLabels(db);
  const source={id:"L2",party_id:"S1",kind:"sale",sku_id:"A",voucher_ref:"V",reference:"V-02",quantity:2,manual_stock_id:"W1"};
  const allocation={target_id:"L2",target:"V-02",party_id:"S1",kind:"receipt",gross:1100,quantity:1};
  assert.equal(describe(source,allocation),"본&점 · 2개");
  assert.match(describe({...source,kind:"purchase",manual_stock_id:null},{...allocation,kind:"payment"}),/장부만 · 2개/);
  assert.equal(describe(null,allocation),"");
  for(const patch of [{voucher_ref:""},{quantity:0},{id:"L1"},{party_id:"S2"},{kind:"purchase"},{reference:"V"}]){
    assert.equal(describe({...source,...patch},allocation),"");
  }
  console.log("PASS settlement allocations use matching source lines and original quantities after partial payments");
  assert.deepEqual(dueAmountReview(" 1,200 ",2200),{amount:1200,left:1000});
  assert.deepEqual(dueAmountReview("2200",2200,true),{amount:2200,left:0});
  assert.deepEqual(dueAmountReview("999,999,999,999",999999999999),{amount:999999999999,left:0});
  for(const value of ["","0","22,00","1.5","-1","1e3","1234567890123","2,201"])
    assert.ok(dueAmountReview(value,2200).error);
  assert.ok(dueAmountReview("1200",2200,true).error);
  console.log("PASS planned amount accepts grouped won, checks limits and full multi-line totals");
  assert.equal(dueTotal([line,{qty:"3",price:"500",tax:"150"}]),3850);
  for(const change of [{qty:"0"},{qty:"0.1"},{price:"0"},{price:"999999999999"},{tax:""},{tax:"-1"}]){
    assert.equal(dueTotal([line,{...line,...change}]),0);
  }
  for(const [event,action] of [
    [{key:"F11"},"payment"],[{key:"F9"},"preview"],
    [{key:"ㅌ",code:"KeyX",altKey:true},"confirmClose"],[{key:"x",altKey:true},"confirmClose"],
    [{key:"ㅜ",code:"KeyN",altKey:true},"clear"],[{key:"N",altKey:true},"clear"]
  ]){
    assert.equal(manualListShortcut(event),action);
    assert.equal(manualListShortcut(event,false),action==="preview"?action:undefined);
    assert.equal(manualListShortcut({...event,repeat:true}),action); // consumed without repeating the action
    for(const stop of [{altKey:!event.altKey},{ctrlKey:true},{shiftKey:true},{metaKey:true},
      {isComposing:true},{keyCode:229},{defaultPrevented:true},{getModifierState:k=>k==="AltGraph"}])
      assert.equal(manualListShortcut({...event,...stop}),undefined);
  }
  for(const stop of [{ctrlKey:true},{isComposing:true},{keyCode:229},{defaultPrevented:true}])
    assert.equal(manualListShortcut({key:"F9",...stop},false),undefined);
  console.log("PASS one-item F9 review preserves regular payment and close shortcuts");
  for(const key of [{key:"ㅜ",code:"KeyN",altKey:true},{key:"N",altKey:true}]){
    assert.equal(manualListShortcut(key,false,true),"clear");
    assert.equal(manualListShortcut({...key,repeat:true},false,true),"clear");
    for(const stop of [{ctrlKey:true},{shiftKey:true},{metaKey:true},{isComposing:true},
        {keyCode:229},{defaultPrevented:true},{getModifierState:k=>k==="AltGraph"}]){
      assert.equal(manualListShortcut({...key,...stop},false,true),undefined);
    }
  }
  assert.equal(manualListShortcut({key:"F11"},false,true),undefined);
  assert.equal(manualListShortcut({key:"x",altKey:true},false,true),undefined);
  assert.equal(manualListShortcut({key:"F9"},false,true),"preview");
  console.log("PASS one-item quick product reset only extends Alt+N");
  const canReset=overrides=>hasQuickItemInput(Object.fromEntries(Object.entries({
    kind:"sale",party:"p",costType:"",sku:"",memo:"",qty:"1",price:"",tax:"0",...overrides
  }).map(([key,value])=>[key,{value,validity:{badInput:false}}])));
  for(const example of [{},{tax:""},{memo:" "},{kind:"income",price:"1200"},{party:"",sku:"p"},
      {costType:"shipping",price:"3257",memo:"배송비"}])assert.equal(canReset(example),false);
  for(const example of [{sku:"p"},{memo:"수기 입력"},{qty:"2"},{qty:""},{price:"0"},{tax:"1"},
      {kind:"purchase",sku:"p"}])assert.equal(canReset(example),true);
  console.log("PASS quick item reset excludes default zero VAT, charges, missing parties and cash entries");
  for(const [key,action] of [["F6","date"],["F7","party"]]){
    assert.equal(quickItemShortcut({key},true),action);
    assert.equal(quickItemShortcut({key,repeat:true},true),action);
    assert.equal(quickItemShortcut({key},false),undefined);
    for(const guard of ["isComposing","defaultPrevented","altKey","ctrlKey","metaKey","shiftKey"])
      assert.equal(quickItemShortcut({key,[guard]:true},true),undefined);
    assert.equal(quickItemShortcut({key,keyCode:229},true),undefined);
    assert.equal(quickItemShortcut({key,getModifierState:k=>k==="AltGraph"},true),undefined);
  }
  for(const key of ["F5","F8","F9","F12","Enter","Escape"])assert.equal(quickItemShortcut({key},true),undefined);
  console.log("PASS F9 product editor owns plain F6 and F7 only while active");
  {
    const query=(key,value="",event={})=>quickItemQuery({key,target:{name:"sku",value},...event});
    assert.equal(query("Enter"),"");
    assert.equal(query("Enter","LID"),undefined);
    for(const key of ["1","0","p","P","판"]){
      assert.equal(query(key),key);
      assert.equal(query(key,"LID"),key);
    }
    assert.equal(query("P","LID",{shiftKey:true}),"P");
    for(const key of [" ","Enter","0","!","/","F12","F8","Tab","ArrowDown","Escape","Process","ㄱ"])
      assert.equal(query(key,"",{shiftKey:true}),undefined);
    for(const key of [" ","/","F12","F8","Tab","ArrowDown","Escape","Process","ㄱ"])
      assert.equal(query(key),undefined);
    for(const key of ["Enter","a","3"])for(const guard of [{isComposing:true},{keyCode:229},{ctrlKey:true},
        {metaKey:true},{altKey:true},{getModifierState:n=>n==="AltGraph"},{defaultPrevented:true},
        {target:{name:"memo"}},{target:{name:"qty"}}])
      assert.equal(query(key,"",guard),undefined);
    console.log("PASS quick item lookup keeps first code key and leaves selected Enter and IME alone");
  }
  const add={code:"NumpadAdd",key:"+",target:{name:"qty"}};
  for(const name of ["sku","price","qty","tax"])
    assert.equal(quickItemShortcut({...add,target:{name}},true),"preview");
  for(const name of ["memo","reference","slipNote","date","party"])
    assert.equal(quickItemShortcut({...add,target:{name}},true),undefined);
  for(const change of [{code:"Equal"},{shiftKey:true},{altKey:true},{ctrlKey:true},{isComposing:true}])
    assert.equal(quickItemShortcut({...add,...change},true),undefined);
  assert.equal(quickItemShortcut(add,false),undefined);
  for(const multi of [true,false]){
    const hint=quickItemHint(multi,true);
    if(multi){
      assert.match(hint,/거래 구분·거래처 고정/);
      assert.doesNotMatch(hint,/F7|F8/);
    }else assert.match(hint,/F7 거래처 찾기.*거래 구분 칸에서 F8/);
    assert.match(hint,/F9 명세 미리보기.*품목·수량·단가·세액.*키패드 \+/);
    assert.doesNotMatch(quickItemHint(multi,false),/F9|키패드|명세 미리보기/);
  }
  console.log("PASS quick product keys distinguish locked multi-line controls and available preview shortcuts");
  assert.match(quickCashChange(3260n,""),/계산/);
  for(const value of ["1.60","-20","10,20","1e5","<img>","1000000000000"])assert.match(quickCashChange(3260n,value),/정수/);
  assert.match(quickCashChange(3260n,"3,257"),/부족액 .*3원/);
  assert.match(quickCashChange(3260n,"3260"),/거스름돈 .*zero.*0원/);
  assert.match(quickCashChange(3260n,"5000"),/거스름돈 .*1,740원/);
  assert.match(quickCashChange(9850n,"10,000"),/거스름돈 .*150원/);
  console.log("PASS quick cash preview keeps keypad addition out of free text and compares exact tender to rounded total");
  {
    const creditReview=(cash,card,credit)=>quickCashSplit(13030n,cash,"",card,credit);
    assert.deepEqual(creditReview("20000","2000","3,030"),{minimum:6970n,tender:20000n,change:12000n,cash:8000n,card:2000n,credit:3030n,balance:0n});
    assert.equal(creditReview("0","","13030").cash,0n);
    assert.equal(creditReview("0","13030","0").credit,0n);
    assert.equal(creditReview("0","13031","0").field,"card");
    assert.equal(creditReview("3000","","10000").field,"credit");
    for(const bad of ["-1","1.5","1,00","11031"])assert.equal(creditReview("20000","2000",bad).field,"credit");
    assert.equal(quickCardRemainder(creditReview("20000","","3030")),null);
    const splitTender=(received,change,card)=>quickCashSplit(3260n,received,change,card);
    const allocation=splitTender("5,000","2,000","100");
    assert.equal(allocation.minimum,1740n);
    assert.equal(allocation.cash,3000n);
    assert.equal(allocation.card,100n);
    assert.equal(allocation.balance,160n);
    assert.equal(quickCardRemainder(allocation),260n);
    assert.equal(quickCardRemainder(splitTender("3,257")),3n);
    assert.equal(quickCardRemainder(splitTender("5000","5000")),3260n);
    assert.equal(quickCardRemainder(quickCashSplit(1000000000000n,"1")),999999999999n);
    for(const state of [splitTender("5000","2000","260"),splitTender("0"),splitTender(""),
        splitTender("5000","1739"),splitTender("5000","2000","261"),quickCashSplit(1000000000010n,"1")]){
      assert.equal(quickCardRemainder(state),null);
    }
    console.log("PASS F9 card preview uses only the outstanding balance and an eligible cash amount");
    assert.equal(splitTender("5000","1740").balance,0n);
    assert.equal(splitTender("5000","5000").cash,0n);
    assert.equal(splitTender("5000","5000","3260").balance,0n);
    assert.equal(splitTender("3257","","3").balance,0n);
    assert.equal(splitTender("3257","1","3").balance,1n);
    assert.equal(splitTender("0").balance,3260n);
    assert.equal(splitTender("999,999,999,999").change,999999996739n);
    for(const value of ["-1","5,00","2e2","10.5","<img>","9999999999999"]){
      assert.equal(splitTender(value).field,"tender");
      assert.equal(splitTender("5000",value).field,"change");
      assert.equal(splitTender("5000","2400",value).field,"card");
    }
    assert.equal(splitTender("","0","0").field,"tender");
    for(const value of ["0","1739","5001"])assert.equal(splitTender("5000",value).field,"change");
    for(const value of ["261","3261"])assert.equal(splitTender("5000","2000",value).field,"card");
    for(let tender=0;tender<6600;tender+=13){
      const auto=splitTender(String(tender));
      assert.equal(auto.change,BigInt(Math.max(0,tender-3260)));
      for(const change of [auto.minimum,(auto.minimum+BigInt(tender))/2n,BigInt(tender)]){
        const original=splitTender(String(tender),String(change));
        const {cash,card,balance}=splitTender(String(tender),String(change),String(original.balance/2n));
        assert.equal(cash+change,BigInt(tender));
        assert.equal(cash+card+balance,3260n);
        assert.ok(cash>=0n&&card>=0n&&balance>=0n);
      }
    }
    console.log("PASS manual change bounds and split amounts reconcile exactly without negative or rounded tender");
  }
  assert.equal(manualListShortcut({key:"F5"}),undefined);
  assert.equal(manualListShortcut({key:"c",altKey:true}),undefined);
  const combined=(code,change={},multi=false)=>manualListShortcut({code,target:{name:"sku"},...change},multi,false,true);
  assert.equal(combined("NumpadAdd"),"saveDraft");
  assert.equal(combined("NumpadSubtract"),"continueDraft");
  assert.equal(combined("F11",{key:"F11"}),"payment");
  assert.equal(combined("KeyX",{altKey:true}),"confirmClose");
  const listRow={target:{matches:()=>true}};
  assert.equal(combined("NumpadAdd",listRow,true),"saveDraft");
  for(const code of ["NumpadAdd","NumpadSubtract"]){
    assert.equal(manualListShortcut({code,target:{name:"sku"}}),undefined);
    for(const change of [listRow,{ctrlKey:true},{shiftKey:true},{altKey:true},{metaKey:true},
        {defaultPrevented:true},{isComposing:true},{keyCode:229},{target:{name:"price"}},
        {target:{name:"qty"}},{target:{name:"memo"}},{target:{name:"tax"}}])
      assert.equal(combined(code,change),undefined);
  }
  console.log("PASS combined trade keypad and close shortcuts leave numeric editing and other forms alone");
  console.log("PASS multi-line F11 payment focus and Alt+X close honor IME and shortcut boundaries");
  const closeKey={key:"ㅊ",code:"KeyC",altKey:true};
  assert.equal(slipShortcut(closeKey,true),"confirmClose");
  assert.equal(slipShortcut({...closeKey,repeat:true},true),"keepEntry");
  assert.equal(slipShortcut(closeKey),undefined);
  for(const stop of [{ctrlKey:true},{shiftKey:true},{isComposing:true},{keyCode:229},{metaKey:true},
      {defaultPrevented:true},{getModifierState:key=>key==="AltGraph"}])
    assert.equal(slipShortcut({...closeKey,...stop},true),undefined);
  console.log("PASS Alt+C asks before closing a manual entry and ignores IME and modifier chords");
  assert.equal(slipShortcut({ctrlKey:true,key:"m"}),"due");
  assert.equal(slipShortcut({ctrlKey:true,key:"ㅡ",code:"KeyM"}),"due");
  const reorder={ctrlKey:true,key:"Backspace",target:{closest:s=>s.includes("#manualItemList")}};
  assert.equal(slipShortcut(reorder),"reorderManualLines");
  for(const stop of [{keyCode:229},{isComposing:true},{defaultPrevented:true},{target:{closest:()=>null}},
    {getModifierState:k=>k==="AltGraph"},{metaKey:true},{shiftKey:true},{altKey:true},{ctrlKey:false}]){
    assert.equal(slipShortcut({...reorder,...stop}),undefined);
  }
  for(const stop of [{ctrlKey:false},{shiftKey:true},{altKey:true},{isComposing:true},{metaKey:true},{defaultPrevented:true}]){
    assert.equal(slipShortcut({ctrlKey:true,key:"m",...stop}),undefined);
  }
  console.log("PASS due shortcut and complete positive trade lines including tax");
}
{
  for(const n of [null,undefined,"0","-5","1.5","2e3","9007199254740992"])assert.equal(recentPriceCount(n),10);
  for(const n of ["1","5","30"])assert.equal(recentPriceCount(n),Number(n));
  console.log("PASS recent trade count defaults to ten and accepts positive integers");
}
import {recentStockRows,recentStockSelection,recentStockTerms} from "../static/erp/ledger.js";
{
  const scope={party:"s",kind:"sale",sku:"p"};
  const party={id:"s",code:"S",name:"공통",trade_side:"sale"};
  const move={action_id:"a",entry_id:"e",operation:"post",stock_id:"w",party_id:"s",party:"공통",party_code:"S",
    created_at:"2026-12-23T03:30:00Z",delta:-3};
  const entry={id:"e",decision_id:"a",manual_stock_id:"w",sku_id:"p",party_id:"s",state:"posted",quantity:3,price:2961};
  const db={actor:1,permissions:["erp_finance_view","erp_finance_write","erp_view"],parties:[party],
    stock:[{id:"w",code:"P",warehouse:"본창고",unit:"개"},{id:"b",code:"B"}],
    finance:{products:[{id:"p",code:"P",unit:"개"}],entries:[entry]},
    moves:[{...move,delta:0},{...move,stock_id:"b"},move,{...move,operation:"reverse",delta:3,created_at:"2026-12-24T00:00:00Z"},
      {...move,operation:"dispose",delta:-1,party_id:null}]};
  const rows=recentStockRows(db,db,scope);
  assert.deepEqual(rows.map(r=>r.price),["",2961,""]);
  assert.equal(recentStockSelection(rows,{scope:"in",party:"s"}).length,1);
  assert.equal(recentStockSelection(rows,{scope:"out",party:"s"}).length,1);
  assert.equal(recentStockSelection(rows,{scope:"losses",warehouse:"본창고"}).length,1);
  assert.equal(recentStockSelection(rows,{scope:"all",warehouse:"다른창고"}).length,0);
  for(const patch of [{actor:2},{permissions:["erp_finance_view","erp_finance_write"]},{parties:[{...party,code:"changed"}]},
      {parties:[party,party]},{moves:null},{finance:null}]){
    assert.equal(recentStockRows(db,{...db,...patch},scope),null);
  }
  for(const patch of [{reversal_id:"r"},{manual_stock_id:"other"},{decision_id:"z"},{party_id:"b"},{sku_id:"b"},
      {quantity:1},{balju_line:"uid"},{movement_id:"m"},{state:"draft"}]){
    const changed={...db,finance:{...db.finance,entries:[{...entry,...patch}]}};
    assert.equal(recentStockRows(db,changed,scope)[1].price,"");
  }
  console.log("PASS recent movements isolate physical changes by exact SKU and party, with only verified posted prices");
  const original={...entry,kind:"sale",trade_date:"2026-12-23",tax:896,gross:9779,party_code:"S"};
  // Posting at midnight KST doesn't change the business day of the voucher.
  const postedMove={...move,created_at:"2026-12-30T15:00:00Z"};
  const details=(patch={},movement={},data={})=>{
    const source={...original,...patch};
    return recentStockRows(db,{...db,moves:[{...postedMove,...movement}],
      finance:{...db.finance,entries:[source]},...data},scope)[0];
  };
  for(const [kind,delta] of [["sale",-3],["sale_return",3],["purchase",3],["purchase_return",-3]]){
    const code=kind.startsWith("sale")?"S2":"P2";
    const account={...party,code,trade_side:kind.split("_")[0],id:code};
    const row=details({kind,party_id:code,party_code:code},{delta,party_id:code,party_code:code},
      {parties:[party,account]});
    assert.equal(row.tradeDate,"2026-12-23");
    assert.equal(row.tradeKind,kind);
    assert.equal(row.time,Date.parse(postedMove.created_at));
  }
  for(const [patch,movement] of [[{trade_date:"2026-02-29"}],[{trade_date:""}],[{party_code:"P"}],
    [{kind:"purchase"}],[{kind:"receipt"}],[{reversal_id:"undo"}],[{balju_order:"O"}],[{balju_line:"L"}],
    [{movement_id:"m"}],[{cost_type:"fee"}],[{}, {operation:"ship"}],[{}, {operation:"reverse"}],
    [{},{action_id:"other"}],[{},{party_code:"P"}]]){
    const row=details(patch,movement);
    assert.equal(row.tradeDate,"");
    assert.equal(row.tradeKind,"");
  }
  const pending={...original,id:"credit",kind:"sale_return",target_id:"e",state:"draft",quantity:1};
  const room=(...credits)=>details({},{},{finance:{...db.finance,entries:[original,...credits]}}).room;
  assert.equal(room(),"");
  assert.match(room(pending),/반입 확정 0 − 초안 1 = 장부상 반입 가능 2개/);
  assert.match(room(pending,{...pending,id:"second",state:"posted"}),/반입 확정 1 − 초안 1 = 장부상 반입 가능 1개/);
  assert.equal(room({...pending,reversal_id:"cancel"}),"");
  for(const patch of [{sku_id:"Q"},{party_id:"other"},{quantity:4},{quantity:0}])
    assert.equal(room({...pending,...patch}),"반품 수량 확인 필요");
  console.log("PASS recent stock preserves posted trade dates and distinguishes returns from physical movement times");
  const options={...scope,stock:"w",date:"2026-12-23"};
  const allowed=(patch={},selection={},extra=[],changes={},prior=original)=>{
    const source={...original,...patch};
    const fresh={...db,finance:{...db.finance,entries:[source,...extra]},moves:[move],...changes};
    const rows=recentStockRows(db,fresh,scope);
    return recentStockTerms(rows,fresh,{...options,...selection},new Map([["e",prior]])).size;
  };
  assert.equal(allowed(),1);
  const invalidDay={...original,trade_date:"2026-02-29"};
  assert.equal(allowed(invalidDay,{},[],{},invalidDay),0);
  for(const patch of [{tax:897,gross:9780},{gross:9778},{state:"draft"},{balju_order:"o"},{movement_id:"m"},
      {reversal_id:"r"},{manual_stock_id:"b"},{decision_id:"b"},{kind:"purchase"},{cost_type:"fee"}])
    assert.equal(allowed(patch),0);
  for(const selection of [{party:"b"},{kind:"purchase"},{stock:""},{stock:"b"},{sku:"p2"},{date:"2026-12-22"}])
    assert.equal(allowed({},selection),0);
  for(const moves of [[move,move],[{...move,delta:3}],[{...move,operation:"reverse"}]])
    assert.equal(allowed({}, {}, [],{moves}),0);
  for(const state of ["draft","posted"]){
    const credit={...original,id:"r",kind:"sale_return",target_id:"e",quantity:1,tax:299,gross:3260,state};
    assert.equal(allowed({}, {},[credit]),0);
  }
  for(const patch of [{tax:0,gross:8883},{tax:-3,gross:8880},{price:0,gross:896},{gross:9780},
      {balju_order:"SO"},{booking_batch:"A"},{freight_key:"F"},{source_shipped:true},{original_booking:{}}])
    assert.equal(allowed(patch,{},[],{},{...original,...patch}),0);
  assert.equal(allowed({}, {}, [],{itemProfiles:[{code:"P",tax_free:true}]}),0);
  assert.equal(allowed({}, {}, [{...original,id:"r",target_id:"e",kind:"sale_return",reversal_id:"x"}]),1);
  console.log("PASS stock terms require a unique same-warehouse manual posting without credits or order links");
}
import {recentStockKey,recentStockPreferences} from "../static/erp/ledger.js";
{
  const first=recentStockKey(7,"sale");
  assert.ok(first);
  assert.notEqual(first,recentBookKey(7,"sale"));
  assert.notEqual(first,recentStockKey(7,"purchase"));
  assert.notEqual(first,recentStockKey(8,"sale"));
  for(const actor of [0,-1,1.5,"7",undefined,NaN])assert.equal(recentStockKey(actor,"sale"),null);
  for(const kind of ["sale_return","payment","",null])assert.equal(recentStockKey(7,kind),null);
  for(const limit of [1,10,500]){
    assert.deepEqual(recentStockPreferences({book:"all",limit,scope:"losses",party:"s",warehouse:"w",price:2961}),
      {book:"all",limit});
  }
  for(const limit of [null,0,-1,true,1.5,501,NaN,Infinity,"17","1e2"]){
    assert.deepEqual(recentStockPreferences({book:"unknown",limit}),{book:"current",limit:10});
  }
  assert.deepEqual(recentStockPreferences(null),{book:"current",limit:10});
  assert.deepEqual(recentStockPreferences({book:"current",limit:42}),{book:"current",limit:42});
  console.log("PASS recent stock preferences isolate accounts and trade directions and contain only a scope and valid count");
}
{
  const db={finance:{},permissions:["erp_finance_write"],parties:[{id:"s",name:"유통"},{id:"p",name:"유통"}]};
  const v=Object.freeze({moveParty:"p",from:"2026-12-17",to:"2026-12-17",id:"movement-id",exactStock:"sku1",
    query:"유통",balju_line:"row1",manualStock:"w",quantity:5});
  assert.deepEqual(movementTradeDefaults(db,v),{party:"p",day:v.from});
  assert.deepEqual(movementTradeDefaults(db,{...v,moveParty:"s",to:"2026-12-18"}),{party:"s",day:""});
  assert.deepEqual(movementTradeDefaults(db,{...v,moveParty:"",to:""}),{party:"",day:""});
  for(const invalid of [{moveParty:"missing"},{transfers:true},{losses:true},{to:"2026-12-16"}])
    assert.equal(movementTradeDefaults(db,{...v,...invalid}),null);
  const sale={id:"s",name:"유통",trade_side:"sale",code:"S1"};
  const purchase={id:"p",name:"유통",trade_side:"purchase",code:"P1"};
  assert.deepEqual(movementTradeDefaults({...db,parties:[sale,purchase]},v),{party:"p",day:v.from});
  for(const conflict of [{...sale,id:"p"},{...purchase,id:"another"}])
    assert.equal(movementTradeDefaults({...db,parties:[sale,purchase,conflict]},v),null);
  console.log("PASS a stock filter cannot seed a manual trade with an ambiguous partner ID or code");
  assert.equal(movementTradeDefaults({...db,permissions:["erp_manage"]},v),null);
  assert.equal(movementTradeDefaults({...db,finance:null},v),null);
  console.log("PASS manual entry from stock keeps only the explicit party and single day, with write access");
}
import {movementCopySource,movementCopyError,movementStatementLookup} from "../static/erp/ledger.js";
{
  const move={action_id:"post1",entry_id:"e",stock_id:"w",operation:"post",quantity:3,delta:3,blocked_delta:0,
    actor:2,created_at:"2026-12-25T10:00:00+09:00",party_id:"p",party:"유통",party_code:"P",line_ref:"P-1"};
  const product={id:"i",code:"F",name:"팬",unit:"개"};
  const stock={...product,id:"w",warehouse:"본창고"};
  const party={id:"p",name:"유통",code:"P",trade_side:"purchase"};
  const row={id:"e",decision_id:"post1",manual_stock_id:"w",state:"posted",reference:"P-1",party_id:"p",
    party_code:"P",party:"유통",trade_date:"2026-12-25",kind:"purchase",sku_id:"i",quantity:3,
    price:1000,tax:300,gross:3300,credit_amount:0};
  const db={actor:5,permissions:["erp_view","erp_finance_view","erp_finance_write"],moves:[move],
    parties:[party],stock:[stock],finance:{products:[product],entries:[row]},componentRecipes:{}};
  const source=(changes={},data=db)=>movementCopySource({...data,finance:{...data.finance,entries:[{...row,...changes}]}},move);
  assert.deepEqual(source(),row);
  const sale={...row,kind:"sale",party_id:"s",party_code:"S"};
  const sold={...move,delta:-3,party_id:"s",party_code:"S"};
  const other={...db,parties:[party,{...party,id:"s",trade_side:"sale",code:"S"}],
    moves:[sold],finance:{...db.finance,entries:[sale]}};
  assert.equal(movementCopySource(other,sold),sale);
  const ret={...sale,id:"ret",kind:"sale_return",target_id:"e",decision_id:"post2",reference:"R-1",
    quantity:1,gross:1100,tax:100};
  const received={...sold,entry_id:"ret",action_id:"post2",delta:1,blocked_delta:1,quantity:1,line_ref:"R-1"};
  const version={sale_id:sale.id,revision:1,document:{party:sale.party,name:product.name,unit:product.unit,lines:[sale]}};
  const viewer={...other,moves:[sold,received],permissions:["erp_view","erp_finance_view"],
    finance:{...other.finance,entries:[sale,ret],revisions:[version]}};
  const status=movementStatementLookup(viewer);
  assert.equal(status(sold),"1차 보관 후 변경");
  assert.equal(status(received),"원매출 1차 보관 후 변경 · 반입 미반영");
  assert.equal(status({...received,entry_id:"e"}),"");
  assert.equal(movementStatementLookup({...viewer,permissions:["erp_view"]})(sold),"");
  assert.equal(movementStatementLookup({...viewer,moves:[sold,sold]})(sold),"");
  assert.equal(movementStatementLookup({...viewer,finance:{...viewer.finance,revisions:[]}})(sold),"미보관");
  assert.equal(movementCopySource(viewer,sold),null);
  assert.equal(movementCopySource({...viewer,permissions:db.permissions},received),null);
  console.log("PASS movement status distinguishes individual archived sales from subsequent returns without write access");
  for(const patch of [{state:"draft"},{reversal_id:"rev"},{kind:"purchase_return"},{kind:"sale"},{manual_stock_id:"z"},
      {sku_id:"x"},{reference:"P-2"},{decision_id:"post2"},{gross:3301},{quantity:4},{party_code:"S"},{party_id:"s"},
      ...["balju_order","balju_line","balju_link","freight_key","booking_batch","movement_id","target_id",
        "original_booking","source_shipped","manual_group","voucher_ref","bank_ref","cost_type"].map(key=>({[key]:"link"}))])
    assert.equal(source(patch),null,JSON.stringify(patch));
  for(const patch of [{operation:"reverse"},{operation:"receive"},{delta:-3},{delta:"3"},{quantity:4},
      {reservation_id:"r"},{blocked_delta:1},{stock_id:"other"},{entry_id:"other"},{party_code:"S"}]){
    const changed={...move,...patch};
    assert.equal(movementCopySource({...db,moves:[changed]},changed),null,JSON.stringify(patch));
  }
  for(const patch of [{moves:[]},{moves:[move,move]},{moves:[move,{...move,action_id:"other"}]},
      {stock:[stock,stock]},{stock:[{...stock,unit:"박스"}]},{stock:[{...stock,warehouse:"별도"}]},
      {componentRecipes:{w:{parts:[{id:"x"}]}}},{parties:[party,party]},{finance:null},{actor:6},
      {finance:{...db.finance,entries:[row,{...row,id:"other"}]}},
      ...db.permissions.map(key=>({permissions:db.permissions.filter(p=>p!==key)}))])
    assert.match(movementCopyError(db,{...db,...patch},move),/수불 내역/);
  console.log("PASS movement copy accepts only unique posted manual sales and purchases with matching inventory and account");
}
import {continuedMovementDefaults} from "../static/erp/ledger.js";
{
  const party={id:"p",code:"P1",name:"유통",trade_side:"purchase"};
  const db={actor:1,finance:{},permissions:["erp_finance_view","erp_finance_write"],parties:[party]};
  const data={op:"draft",date:"2026-12-17",party:"p",kind:"purchase",request:"r",sku:"x",manualStock:"w"};
  const row={id:"r",state:"draft",kind:data.kind,trade_date:data.date,party_id:"p",manual_stock_id:"w"};
  assert.deepEqual(continuedMovementDefaults(db,db,data,row),{party:"p",day:data.date});
  const inventory={...db,permissions:[...db.permissions,"erp_view"]};
  const initial={moveParty:"p",from:data.date,to:data.date,action_id:"post",stock_id:"w",sku_id:"x",
    balju_order:"PO",balju_line:"L",reference:"prior",manual_group:"group",price:2000};
  const expected={party:"p",day:data.date,totalDeal:true};
  assert.deepEqual(movementTradeDefaults(inventory,initial,true),expected);
  assert.deepEqual(movementTradeDefaults(inventory,{...initial,to:"2026-12-20"},true),{...expected,day:""});
  assert.deepEqual(movementTradeDefaults(inventory,{...initial,moveParty:""},true),{...expected,party:""});
  assert.deepEqual(continuedMovementDefaults(inventory,inventory,data,row,true),expected);
  assert.equal(continuedMovementDefaults(inventory,db,data,row,true),null);
  for(const change of [{transfers:true},{losses:true},{moveParty:"other"},{from:"2026-12-30"},
      {from:"2026-02-30",to:"2026-02-30"}])
    assert.equal(movementTradeDefaults(inventory,{...initial,...change},true),null);
  for(const change of [{actor:null},{parties:[{...party,trade_side:null}]},{parties:[{...party,code:""}]},
      {parties:[party,{...party,id:"other"}]},...inventory.permissions.map(p=>({permissions:inventory.permissions.filter(k=>k!==p)}))])
    assert.equal(movementTradeDefaults({...inventory,...change},initial,true),null);
  console.log("PASS inventory combined entry retains only explicit scope and day, including verified continuation");
  for(const patch of [{actor:2},{permissions:["erp_finance_view"]},{parties:[]},{finance:null},
      {parties:[{...party,code:"P2"}]},{parties:[party,{...party,id:"p2"}]},{parties:[{...party,trade_side:"sale"}]}])
    assert.equal(continuedMovementDefaults(db,{...db,...patch},data,row),null);
  for(const patch of [{state:"posted"},{id:"other"},{kind:"sale"},{party_id:"q"},{trade_date:"2026-12-18"},
      {movement_id:"m"},{balju_line:"line"},{balju_order:"order"},{balju_link:"link"},{reversal_id:"rev"}])
    assert.equal(continuedMovementDefaults(db,db,data,{...row,...patch}),null);
  assert.equal(continuedMovementDefaults(db,db,data,undefined),null);
  console.log("PASS only the same unlinked stock draft and unchanged partner can seed the next manual stock slip");
}
{
  for(const shiftKey of [false,true]){
    const esc={key:"Escape",shiftKey};
    assert.equal(slipShortcut(esc),undefined);
    assert.equal(slipShortcut(esc,true),shiftKey?"closeEntry":"keepEntry");
    assert.equal(slipShortcut({...esc,repeat:true},true),"keepEntry");
    for(const ignore of [{ctrlKey:true},{altKey:true},{metaKey:true},{isComposing:true},
      {defaultPrevented:true},{keyCode:229},{getModifierState:key=>key==="AltGraph"}])
      assert.equal(slipShortcut({...esc,...ignore},true),undefined);
  }
  console.log("PASS Escape preserves manual input and only an explicit Shift+Esc closes it");
}
{
  const enter=options=>slipShortcut({key:"Enter",...options});
  assert.equal(enter({ctrlKey:true}),"single");
  assert.equal(enter({shiftKey:true}),"focus");
  assert.equal(enter({altKey:true}),"continue");
  assert.equal(enter({altKey:true,ctrlKey:true}),"continue");
  assert.equal(enter({}),undefined);
  for(const ignore of [{metaKey:true},{isComposing:true},{keyCode:229},{defaultPrevented:true},
    {shiftKey:true},{getModifierState:key=>key==="AltGraph"}])
    assert.equal(enter({ctrlKey:true,...ignore}),undefined);
  for(const name of ["sku","qty","price","tax"]){
    const key={key:"F8",target:{name}};
    assert.equal(slipShortcut(key,true),"itemHistory");
    const lookup={...key,shiftKey:true};
    assert.equal(slipShortcut(lookup,true,false,false,true),"recentPrice");
    assert.equal(slipShortcut(lookup,true,true,false,true),undefined);
    for(const flag of ["ctrlKey","altKey","metaKey","isComposing","defaultPrevented"])
      assert.equal(slipShortcut({...lookup,[flag]:true},true,false,false,true),undefined);
    assert.equal(slipShortcut(key,true,true),undefined);
    assert.equal(slipShortcut(key,false),undefined);
    for(const flag of ["ctrlKey","altKey","shiftKey","metaKey","isComposing","defaultPrevented"])
      assert.equal(slipShortcut({...key,[flag]:true},true),undefined);
  }
  assert.equal(slipShortcut({key:"F8",target:{name:"reference"}},true),undefined);
  console.log("PASS voucher item history F8 stays in product fields and respects modifiers");
  assert.equal(slipShortcut({key:"F12",target:{type:"date"}}),"calendar");
  assert.equal(slipShortcut({key:"F12",target:{type:"text"}}),undefined);
  const noteKey={key:"F12",target:{name:"slipNote"}};
  assert.equal(slipShortcut(noteKey,true,false,false,false,true),"pickItem");
  assert.equal(slipShortcut(noteKey,true,true,false,false,true),"pickBook");
  assert.equal(slipShortcut(noteKey,true,false,true),undefined);
  assert.equal(slipShortcut(noteKey,false,false,false,false,true),undefined);
  for(const flag of ["ctrlKey","shiftKey","altKey","metaKey","isComposing","defaultPrevented"])
    assert.equal(slipShortcut({...noteKey,[flag]:true},true,false,false,false,true),undefined);
  for(const name of ["sku","qty"]){
    const e={key:"F12",target:{name}};
    assert.equal(slipShortcut(e,true),"pickItem");
    assert.equal(slipShortcut(e,false),undefined);
    for(const stop of [{ctrlKey:true},{shiftKey:true},{altKey:true},{metaKey:true},
      {isComposing:true},{keyCode:229},{defaultPrevented:true}]){
      assert.equal(slipShortcut({...e,...stop},true),undefined);
    }
  }
  for(const name of ["book","party","memo","price","reference","tax"]){
    assert.equal(slipShortcut({key:"F12",target:{name}},true),undefined);
  }
  for(const name of ["price","tax"]){
    const e={key:"F12",target:{name}};
    assert.equal(slipShortcut(e,true,false,true),"pickItem");
    assert.equal(slipShortcut(e,true,true,true),"pickBook");
    assert.equal(slipShortcut(e,false,false,true),undefined);
    for(const stop of ["ctrlKey","shiftKey","altKey","metaKey","isComposing","defaultPrevented"])
      assert.equal(slipShortcut({...e,[stop]:true},true,false,true),undefined);
  }
  console.log("PASS F12 item lookup stays scoped to the product or quantity of a direct trade");
  console.log("PASS F12 from price or tax requires an appendable item and a selected book");
  for(const name of ["kind","reference","price","tax","qty","sku"]){
    const key={key:"F12",target:{name}};
    assert.equal(slipShortcut(key,true,true),"pickBook");
    assert.equal(slipShortcut(key,false,true),undefined);
    for(const stop of ["defaultPrevented","isComposing","ctrlKey","altKey","metaKey","shiftKey"])
      assert.equal(slipShortcut({...key,[stop]:true},true,true),undefined);
  }
  assert.equal(slipShortcut({key:"F12",target:{type:"date"}},true,true),"calendar");
  console.log("PASS F12 resolves a missing book without taking over the calendar or an existing picker");
  for(const key of ["F2","F5"]){
    assert.equal(slipShortcut({key}),"pickItem");
    assert.equal(slipShortcut({key},true,true),"pickBook");
    assert.equal(slipShortcut({key},true,false),"pickItem");
    assert.equal(slipShortcut({key},false,true),"pickItem");
    for(const flag of ["shiftKey","altKey","ctrlKey","metaKey","isComposing"])
      assert.equal(slipShortcut({key,[flag]:true},true,true),undefined);
    for(const ignore of [{ctrlKey:true},{shiftKey:true},{altKey:true},{metaKey:true},
      {isComposing:true},{keyCode:229},{defaultPrevented:true}]){
      assert.equal(slipShortcut({key,...ignore}),undefined);
    }
  }
  console.log("PASS manual item shortcuts preserve modifiers and IME composition");
  for(const name of ["date","party","kind","slipCategory","memo","reference","slipNote","paymentMethod","planBook","slipPriority","noProof"]){
    for(const key of ["F2","F5"])assert.equal(appendItemShortcut(key,name),true);
    assert.equal(appendItemShortcut("F12",name),false);
  }
  for(const key of ["F2","F5","F12"]){
    // Unnamed controls include the line list, automatic numbering and repeat-entry options.
    assert.equal(appendItemShortcut(key,""),key!=="F12");
    assert.equal(appendItemShortcut(key,"",true),false);
    for(const name of ["sku","qty","manualStock"])assert.equal(appendItemShortcut(key,name),false);
    for(const name of ["price","tax"])assert.equal(appendItemShortcut(key,name),true);
  }
  console.log("PASS voucher header shortcuts add an item without replacing the current SKU or taking over F12");
  assert.equal(appendItemShortcut("F8",""),false);
  console.log("PASS voucher options and list shortcuts keep the active line while the item picker can replace it");
  console.log("PASS voucher keyboard commands and IME exclusions");
}
{
  const period={party:"A",side:"sale",start:"2026-02-01",end:"2026-02-28"};
  const second={...period,party:"B",side:"purchase"};
  const match=(party,kind,date)=>closedTradePeriod([period,second],party,kind,date);
  assert.equal(match("A","sale","2026-02-01"),period);
  assert.equal(match("A","sale_return","2026-02-28"),period);
  assert.equal(match("B","purchase_return","2026-02-13"),second);
  for(const kind of ["receipt","payment","expense","income","purchase","purchase_return"])
    assert.equal(match("A",kind,"2026-02-12"),undefined);
  for(const date of ["","2026-01-31","2026-03-01","2026-02-1"])
    assert.equal(match("A","sale",date),undefined);
  assert.equal(match("B","sale","2026-02-12"),undefined);
  assert.equal(closedTradePeriod([],"A","sale","2026-02-12"),undefined);
  console.log("PASS settlement warnings follow active dates, party and return side");
}
{
  for(const [day,expected] of Object.entries({
    "2026-12-22":"화요일","2026-12-24":"목요일","2024-02-29":"목요일",
    "2023-12-31":"일요일","2024-01-01":"월요일","2024-01-03":"수요일",
    "2024-01-05":"금요일","2024-01-06":"토요일"
  }))assert.equal(tradeWeekday(day),expected);
  for(const day of ["",null,undefined,"0000-01-01","2026-12","2025-02-29","2026-04-31","2026-13-01"])
    assert.equal(tradeWeekday(day),"");
  console.log("PASS Korean trade weekdays and invalid calendar dates");
}
{
  const catalog=new Map([["a",{unit:"개"}],["b",{unit:"개 "}],["c",{unit:"세트"}]]);
  const lines=[{sku_id:"a",quantity:2},{sku_id:"b",quantity:"1000"},{sku_id:"c",quantity:4}];
  assert.deepEqual(slipQuantities(lines.slice(0,2),catalog),{single:1002n,text:"1,002개"});
  assert.deepEqual(slipQuantities(lines,catalog),{single:null,text:"1,002개 · 4세트"});
  assert.equal(slipQuantities([],catalog),null);
  assert.equal(slipQuantities(lines,new Map([["a",{unit:"개"}]])),null);
  assert.equal(slipQuantities([{sku_id:"a",quantity:""}],catalog),null);
  const voucher={lines:lines.map((r,i)=>({...r,id:i,gross:Number(r.quantity),tax:0})),gross:1006n,tax:0n};
  const footer=()=>slipLineTable(lines[0],catalog.get("a"),voucher,catalog).split("<tfoot")[1];
  assert.match(footer(),/1,002개 · 4세트/);
  assert.doesNotMatch(footer(),/>1,006<\/td><td><\/td>/);
  catalog.set("c",{unit:"<묶음>"});
  assert.match(footer(),/4&lt;묶음&gt;/);
  catalog.set("c",{unit:"개"});
  assert.match(footer(),/>1,006<\/td><td><\/td>/);
  catalog.set("a",{unit:" "});
  const partial=slipLineTable(lines[0],catalog.get("a"),voucher,catalog);
  assert.match(partial,/<th data-line-unit>단위/);
  assert.match(partial,/<td data-line-unit>미등록/);
  assert.match(footer(),/단위 미등록/);
  assert.doesNotMatch(footer(),/>1,006<\/td><td><\/td>/);
  catalog.clear();
  assert.match(footer(),/단위 미등록/);
  assert.doesNotMatch(footer(),/data-line-unit|>1,006<\/td><td><\/td>/);
  console.log("PASS line quantity totals combine like units only and preserve escaped unit labels");
}
{
  const today="2026-03-01";
  const daily={period:"1",from:"2024-02-29",to:"2024-02-29"};
  assert.equal(journalEntryDay(daily,today),daily.from);
  for(const period of ["0","2",undefined])assert.equal(journalEntryDay({...daily,period},today),"");
  for(const date of [today,"2026-03-02","2026-02-29","",undefined])
    assert.equal(journalEntryDay({...daily,from:date,to:date},today),"");
  assert.equal(journalEntryDay({...daily,to:today},today),"");
  assert.equal(journalEntryDay(undefined,today),"");
  console.log("PASS only a valid past daily journal view supplies a new manual slip date");
}
{
  const row={author:5,kind:"sale",party_id:"S",state:"draft",trade_date:"2026-02-17"};
  const read=(updates={},scope="S",kind="sale",periods=[])=>ledgerEntryDay({...row,...updates},scope,kind,5,periods,"2026-02-18");
  assert.equal(read(),row.trade_date);
  assert.equal(read({state:"posted"}),row.trade_date);
  assert.equal(read({kind:"expense",book_id:"A"},"A","income"),row.trade_date);
  assert.equal(read({kind:"purchase",party_id:"P"},"P","purchase"),row.trade_date);
  for(const updates of [{state:"discarded"},{author:6},{trade_date:"2026-02-30"},{trade_date:"2026-02-18"},
    {trade_date:"2026-02-19"},{reversal_id:"v"},{quick_entry:true},{movement_id:"m"},{target:"s"},
    {balju_link:"line"},{balju_line:"id"},{bank_ref:"b"},{kind:"purchase"},{kind:"sale_return"}])
    assert.equal(read(updates),"");
  assert.equal(read({},""),"");
  assert.equal(read({},"P"),"");
  assert.equal(read({},"S","sale",[{side:"sale",party:"S",start:row.trade_date,end:row.trade_date}]),"");
  console.log("PASS prior manual dates respect the visible account, author, draft state, origin and closing period");
}
{
  const original="2026-12-21",today="2026-12-24";
  const ship={operation:"ship",moved_on:original},recovery={...ship,operation:"return"};
  assert.equal(movementDateChoice({...ship,moved_on:today},today,today,today),null);
  const choose=(date,min=original)=>movementDateChoice(recovery,date,min,today);
  assert.equal(choose(today).value,original);
  assert.match(choose(today).label,/회수일/);
  assert.match(movementDateChoice(ship,"",original,today).label,/출고일/);
  assert.equal(choose(original).value,today);
  const later="2026-12-23";
  assert.equal(choose(today,later).value,later);
  assert.match(choose(today,later).text,/원매출일/);
  assert.equal(choose(later,later).value,today);
  assert.equal(movementDateChoice(recovery,today,later,today,[],"S","sale_return",true).label,"기존 전표 취소일 적용");
  const relink=movementDateChoice(ship,today,later,today);
  assert.equal(relink.value,later);
  assert.match(relink.text,/출고일 2026-12-21 · 기존 전표 취소일 2026-12-23/);
  assert.equal(relink.label,"기존 전표 취소일 적용");
  assert.equal(movementDateChoice(ship,later,later,today).value,today);
  assert.equal(choose(today,today).value,"");
  assert.equal(choose("", "2026-12-25").value,"");
  assert.equal(movementDateChoice({...ship,moved_on:"2026-02-29"},today,original,today),null);
  console.log("PASS movement date choices respect the source sale, movement and today");
  const closed=[{party:"S",side:"sale",start:original,end:later}];
  const hint=(move,date,min=original,party="S",kind="sale")=>
    movementDateChoice(move,date,min,today,closed,party,kind);
  assert.equal(hint(ship,today).value,"");
  assert.equal(hint(ship,today,later).value,"");
  assert.match(hint(ship,today,later).text,/취소일.*마감/);
  assert.match(hint(ship,today).text,/정산 마감/);
  assert.equal(hint(ship,original).value,today);
  assert.equal(hint(recovery,today,later,"S","sale_return").value,"");
  assert.equal(hint(ship,today,original,"B").value,original);
  assert.equal(hint(ship,today,original,"S","purchase").value,original);
  console.log("PASS shipment and recovery shortcuts exclude closed settlement dates by party and side");
}
{
  const rows=[{qty:2,available:4,price:1200},{qty:3,available:-2,price:0}];
  const {parts,total}=componentNeeds(rows,3);
  assert.deepEqual(parts.map(p=>[p.need,p.missing]),[[6n,2n],[9n,9n]]);
  assert.equal(total,7200n);
  assert.equal(componentNeeds([...rows,{qty:1}],1).total,null);
  assert.equal(componentNeeds([{qty:4,available:null}],1).parts[0].missing,null);
  assert.equal(componentNeeds([{qty:99999999,price:999999999999}],99999999).total,99999999n**2n*999999999999n);
  assert.throws(()=>componentNeeds(rows,0),RangeError);
  assert.throws(()=>componentNeeds([{qty:0}],1),RangeError);
  console.log("PASS component requirements, unknown price/warehouse, shortages and exact products");
}
import {statementEmailCheck,revisionSummary,revisionBlock} from "../static/erp/documents.js";
{
  const doc={stamp:"first",note:"안내",total:"5000"},previous={document:doc};
  assert.equal(revisionBlock(null,doc,""),"");
  assert.match(revisionBlock(previous,{...doc,note:" 안내 "},"정정"),/최근 보관본/);
  assert.match(revisionBlock(previous,{...doc,note:"새 문구"},"  "),/사유/);
  assert.equal(revisionBlock(previous,{...doc,note:""},"문구 삭제"),"");
  assert.equal(revisionBlock(previous,{...doc,stamp:"second"},"합계 동일, 품목 변경"),"");
  console.log("PASS period revision requires changed content and nonblank reason");
}
{
  const doc={stamp:"aaa",total:"9007199254740993",note:""};
  const previous={revision:1,document:doc,reason:"내부 사유"};
  assert.equal(revisionSummary(null,doc),"");
  assert.equal(revisionSummary(previous,doc),"1차 대비 동일한 내용");
  assert.equal(revisionSummary(previous,{...doc,note:"   "}),"1차 대비 동일한 내용");
  assert.equal(revisionSummary(previous,{...doc,note:"변경"}),"1차 대비 표시 문구만 변경");
  const updated={...doc,stamp:"bbb"};
  assert.equal(revisionSummary(previous,updated),"1차 대비 내역 변경 · 합계 동일");
  assert.equal(revisionSummary(previous,{...updated,total:"9007199254740994"}),"1차 대비 내역 변경 · 합계 +1원");
  assert.equal(revisionSummary(previous,{...updated,total:"9007199254740992",note:"변경"}),"1차 대비 내역 변경 · 합계 -1원 · 표시 문구 변경");
  const sale={label:"매출"},returned={label:"반품"};
  const prior={revision:2,document:{...doc,kind:"sales",lines:[sale,returned]}};
  const current={...updated,kind:"sales",lines:[sale,returned,returned,{label:"반품 취소"}]};
  assert.equal(revisionSummary(prior,current),"2차 대비 내역 변경 · 합계 동일 · 반품 +1행 · 반품 취소 +1행");
  assert.match(revisionSummary(prior,{...current,lines:[sale,{label:"매출 취소"}]}),/반품 -1행 · 매출 취소 \+1행/);
  console.log("PASS statement revision summary distinguishes notes and exact amount changes");
}
{
  const from="sender@example.test",to="buyer@example.test";
  assert.equal(statementEmailCheck(""," ",to,false).field,0);
  assert.equal(statementEmailCheck(from,""," ",false).field,1);
  assert.ok(statementEmailCheck(from,"",to,false).message);
  assert.equal(statementEmailCheck(from,"",to,true).field,1);
  assert.equal(statementEmailCheck(from,to,"invalid",false).field,2);
  assert.ok(statementEmailCheck(from,to,"invalid",true).message);
  assert.equal(statementEmailCheck(from,"invalid",to,true).field,1);
  assert.ok(statementEmailCheck(from,to,"second@example.test",false).message);
  console.log("PASS statement email preflight separates initial recipient alternatives from primary-only resend");
}
import {slipIndex,findSlips,itemSlipTotals,renderItemSlipTotals,itemReportGroups,historyBookSummary,itemReportPeriod,averageUnitPrice,journalReportRows,partyBalances,productAliases,productAliasIndex,productPrintMatch} from "../static/erp/desktop.js";
import {latestTradePair} from "../static/erp/ledger.js";
{
  const scope={kind:"sale",party_id:"S",sku_id:"A",trade_date:"2026-12-31"};
  const row={...scope,id:"posted",state:"posted",trade_date:"2026-12-30",quantity:3,price:2961,
    tax:887,balju_order:"SO-1",balju_line:"L1",manual_stock_id:"warehouse",private_basis:"quote"};
  const pair={qty:"3",price:"2961"};
  assert.deepEqual(latestTradePair(row,scope),pair);
  assert.deepEqual(latestTradePair({...row,kind:"purchase"},{...scope,kind:"purchase"}),pair);
  for(const patch of [{party_id:"B"},{sku_id:"B"},{kind:"purchase"},{state:"draft"},{reversal_id:"void"},
    {factor:-1},{cost_type:"shipping"},{id:""},{trade_date:"2027-01-01"},{trade_date:"2026-02-30"},
    {price:0},{price:1.1},{quantity:0},{quantity:100000000},{price:400000000000}])
    assert.equal(latestTradePair({...row,...patch},scope),null);
  assert.equal(latestTradePair(row,{...scope,trade_date:""}),null);
  assert.equal(latestTradePair(null,scope),null);
  console.log("PASS combined input copies only quantity and unit price for an eligible previous trade");
}
import {historyFavoriteIssue,copyableSlip,bookReportRows,labelPages,labelLayout,partyLedgerGroups,ledgerPrintCount,ledgerPrintPhones,ledgerPrintAddresses,ledgerDescription,ledgerRollup,ledgerSubtotals,ledgerVoucherCount,recentPrices,priceSourceError,privateQuote,renewalCandidates,favoriteKey,activePrivateParties,quickTradeDate,quickFavoriteSlot,quickFavoritePaste,quickFavoriteIssue,releaseQuickFavorite,quickFavoriteChanged,quickDescriptionChanged,descriptionChanged,checkDescriptions,quickCashAmount,quickFavoriteRows,quickFavoriteStep,moveFavoriteSlot} from "../static/erp/ledger.js";
{
  const key=n=>favoriteKey(3,true,n);
  const data=new Map([[key("7"),"original"],[key("1"),"occupied"],[favoriteKey(3,false,"2"),"trade"],[favoriteKey(4,true,"2"),"other"]]);
  const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const preview=(value,original=null)=>quickFavoriteIssue(storage,3,true,value,original);
  const source={slot:"7",id:"original"};
  const initial=new Map(data);
  assert.equal(preview("02"),null);
  assert.equal(preview("02",source),null);
  assert.match(preview("01").error,/이미 등록/);
  assert.equal(preview("01",source).restore,"07");
  assert.match(preview("07",source).error,/현재 번호/);
  assert.match(preview("01",{...source,id:"replaced"}).error,/다시 선택/);
  assert.deepEqual(data,initial);
  data.set(key("2"),"");
  assert.match(preview("02").error,/이미 등록/);
  data.delete(key("2"));
  assert.equal(preview("02"),null);
  console.log("PASS shortcut previews validate both ends without writes and ignore other accounts and books");
  const release=(confirm,row=source)=>releaseQuickFavorite(storage,3,true,row,confirm);
  assert.equal(release(()=>false),"cancelled");
  assert.equal(release(()=>assert.fail(),{...source,id:"other"}),"stale");
  assert.equal(release(()=>assert.fail(),{...source,slot:"07"}),"stale");
  assert.equal(data.get(key("7")),"original");
  assert.equal(release(()=>{data.set(key("7"),"replaced");return true;}),"stale");
  assert.equal(data.get(key("7")),"replaced");
  assert.equal(release(()=>true,{...source,id:"replaced"}),"removed");
  assert.equal(data.has(key("7")),false);
  data.set(key("7"),"original");
  assert.deepEqual(data,initial);
  console.log("PASS shortcut release rechecks the original after confirmation and leaves other shortcuts unchanged");
  const move=(value,id="original")=>moveFavoriteSlot(storage,3,true,{slot:"7",id},value);
  const before=new Map(data);
  for(const n of ["0","07","01","1","000","0.1","1000"," 4","no"])assert.ok(move(n).error);
  assert.ok(move("2","stale").error);
  assert.equal(move("01").restore,"07");
  assert.equal(move("1","stale").restore,undefined);
  assert.equal(move("1000").restore,undefined);
  data.set(key("123"),"existing");
  assert.equal(moveFavoriteSlot(storage,3,true,{slot:"123",id:"existing"},"01").restore,"123");
  data.delete(key("123"));
  const set=storage.setItem;
  storage.setItem=()=>{throw Error("quota");};
  assert.throws(()=>move("2"),/quota/);
  assert.deepEqual(data,before);
  storage.setItem=(k,v)=>{set(k,v);data.set(key("7"),"replaced");};
  assert.ok(move("2").error);
  assert.equal(data.get(key("7")),"replaced");
  assert.ok(!data.has(key("2")));
  storage.setItem=set;
  assert.deepEqual(move("02","replaced"),{next:"2"});
  before.delete(key("7"));
  before.set(key("2"),"replaced");
  assert.deepEqual(data,before);
  console.log("PASS change quick voucher number keeps actor and book separate and rejects stale, duplicate or failed writes");
}
{
  const trade={kind:"purchase",state:"posted",party_id:"p",party_code:"P-001",party:"가맹점",sku_id:"p1",
    memo:"첫 매입",gross:"22000",tax:2000,reference:"X11",trade_date:"2026-01-01"};
  const cash={kind:"expense",state:"posted",book_id:"bk",book:"현금검증",memo:"가방",gross:10800};
  const saved=[{slot:"1",id:"T",row:trade},{slot:"31",id:"S",row:trade},{slot:"7",id:"C",row:cash},
    {slot:"8",id:"missing"},{slot:"9",id:"ban",row:{...trade,balju_line:"ext",memo:"비공개"}}];
  const search=(q,isCash=false)=>quickFavoriteRows(saved,q,isCash,new Map([["p1","PAN · 프라이팬"]]));
  const rows=search("01번 pan p-001 매입 가맹점 22000 2,000 x11");
  assert.equal(rows.length,1);
  assert.equal(rows[0].slot,"1");
  assert.deepEqual([rows[0].amount,rows[0].tax,rows[0].total],["20,000","2,000","22,000"]);
  assert.equal(rows[0].kindCode,"purchase");
  assert.equal(search("7번",true)[0].kindCode,"expense");
  assert.deepEqual(search("9번"),[{slot:"9",usable:false}]);
  assert.deepEqual(search("8번"),[{slot:"8",usable:false}]);
  assert.deepEqual(search("현금검증"),[]);
  assert.deepEqual(search("비공개"),[]);
  assert.deepEqual(search("pan",true),[]);
  assert.equal(search("현금검증 10800",true)[0].total,"10,800");
  assert.equal(search("가방 10,800",true)[0].slot,"7");
  console.log("PASS favorite review matches exact slots and only indexes reusable manual vouchers in the current book");
}
{
  const rows=[{slot:"7",usable:true},{slot:"8",usable:false},{slot:"9",usable:true}];
  const step=(key,action="slot",slot="7",extra={})=>quickFavoriteStep({key,...extra},rows,action,slot);
  assert.deepEqual(step("ArrowDown","search"),{action:"slot",slot:"7"});
  assert.equal(step("End","search"),undefined);
  assert.deepEqual(step("ArrowRight"),{action:"change",slot:"7"});
  assert.deepEqual(step("ArrowRight","change"),{action:"release",slot:"7"});
  assert.deepEqual(step("ArrowLeft","release"),{action:"change",slot:"7"});
  assert.deepEqual(step("ArrowDown","change"),{action:"change",slot:"9"});
  assert.deepEqual(step("ArrowDown","release"),{action:"release",slot:"8"});
  assert.equal(step("ArrowLeft","release","8"),undefined);
  assert.equal(step("ArrowRight","slot","8"),undefined);
  assert.deepEqual(step("ArrowUp","slot","9"),{action:"slot",slot:"7"});
  assert.deepEqual(step("ArrowUp","release"),{action:"search"});
  assert.deepEqual(step("End","release"),{action:"release",slot:"9"});
  assert.equal(step("Home","change","99"),undefined);
  assert.equal(quickFavoriteStep({key:"ArrowDown"},[rows[1]],"search"),undefined);
  for(const key of ["Delete","Enter","Escape","Tab"])assert.equal(step(key),undefined);
  for(const guard of ["isComposing","altKey","ctrlKey","metaKey","shiftKey","repeat","defaultPrevented"])
    assert.equal(step("ArrowRight","slot","7",{[guard]:true}),undefined);
  assert.equal(step("ArrowDown","release","7",{keyCode:229}),undefined);
  console.log("PASS favorite arrows keep action columns and skip unusable sources without invoking release");
}
{
  const rows=[{slot:"1",usable:false},{slot:"2",usable:true},{slot:"3",usable:false},{slot:"4",usable:true}];
  const step=(key,action,slot,list=rows)=>quickFavoriteStep({key},list,action,slot,["slot","release"]);
  assert.deepEqual(step("ArrowDown","search"),{action:"slot",slot:"2"});
  assert.deepEqual(step("ArrowRight","slot","2"),{action:"release",slot:"2"});
  assert.deepEqual(step("ArrowLeft","release","4"),{action:"slot",slot:"4"});
  assert.equal(step("ArrowLeft","release","3"),undefined);
  assert.equal(step("ArrowRight","change","4"),undefined);
  assert.deepEqual(step("ArrowUp","slot","4"),{action:"slot",slot:"2"});
  assert.deepEqual(step("ArrowUp","release","4"),{action:"release",slot:"3"});
  assert.deepEqual(step("ArrowUp","slot","2"),{action:"search"});
  const registration=rows.map(row=>({...row,usable:false}));
  assert.equal(step("ArrowDown","search",null,registration),undefined);
  assert.equal(step("ArrowLeft","release","2",registration),undefined);
  assert.deepEqual(step("End","release","2",registration),{action:"release",slot:"4"});
  console.log("PASS compact favorite steps skip disabled selections and never target a hidden action");
}
{
  for(const [key,expected] of [["01","1"],["9","9"],["09","9"],["17","17"],["999","999"]])
    assert.equal(quickFavoriteSlot(key),expected);
  for(const key of ["","0","000","001","00","0a","1000","1.2"," 1"])assert.equal(quickFavoriteSlot(key),"");
  for(const [raw,value] of [["1","1"],["01\r\n","01"],["09\n","09"],["12\r","12"],["123","123"],["999","999"]])
    assert.equal(quickFavoritePaste(raw),value);
  for(const bad of [undefined,"","0","000","001","1234","1\t2","1\n2","12\r\n\r\n","12\t"," 1","1.2","1e2","+1","1번"])
    assert.equal(quickFavoritePaste(bad),"");
  console.log("PASS quick favorite paste keeps one complete shortcut, never a truncated prefix or merged cells");
  assert.equal(quickCashAmount("12,340"),12340);
  assert.equal(quickCashAmount("999999999999"),999999999999);
  for(const amount of ["0","-9","+100","1e2","1.2","11,0000","0,001","1000000000000","123/1","10+20",""])
    assert.equal(quickCashAmount(amount),null);
  console.log("PASS short favorite aliases keep canonical slots and lightning amounts require whole won");
}
import {originalNotes} from "../static/erp/ledger.js";
{
  assert.equal(originalNotes(null),"");
  assert.equal(originalNotes({memo:"상품"}),"");
  const memoOnly=originalNotes({item_memos:["","<상차>","","검수 & 수량",""]});
  assert.match(memoOnly,/data-original-notes data-internal-note/);
  assert.match(memoOnly,/품목 메모 2.*&lt;상차&gt;[\s\S]*품목 메모 4.*검수 &amp; 수량/);
  assert.doesNotMatch(memoOnly,/품목 메모 [135]|<상차>|<input|<textarea|<select/);
  for(const item_memos of [null,[],["노출 금지"],["","","","",""],["","",false,"","오류"]])
    assert.equal(originalNotes({item_memos}),"");
  console.log("PASS original memo slots stay numbered, read-only and hidden from form data");
  const markup=originalNotes({slip_note:"첫 줄\n<검수>",item_note:"수량 & 단위",memo:"별도 적요"});
  assert.match(markup,/첫 줄\n&lt;검수&gt;/);
  assert.match(markup,/수량 &amp; 단위/);
  assert.doesNotMatch(markup,/별도 적요|<input|<textarea|<검수>/);
  assert.doesNotMatch(originalNotes({slip_note:"전표만"}),/품목 비고/);
  console.log("PASS original internal notes are escaped read-only text outside form submission");
  const source={voucher_ref:"V1",manual_group:"group",sku_id:"s1",voucher_line:"2",
    slip_priority:"very_important",no_proof:true};
  const flagged=originalNotes(source);
  assert.match(flagged,/data-internal-note/);
  assert.match(flagged,/원전표 참고사항 · 2행 · 내부용/);
  assert.match(flagged,/원전표 표시.*매우중요.*증빙없음/);
  assert.doesNotMatch(flagged,/<input|<select|<textarea/);
  for(const changed of [{movement_id:"m"},{balju_line:"uid"},{balju_link:"link"},{balju_order:"order"},
      {voucher_line:"0"},{voucher_line:"<b>"},{manual_group:null},{sku_id:null}]){
    assert.doesNotMatch(originalNotes({...source,...changed}),/\d행|<b>/);
  }
  assert.equal(originalNotes({no_proof:false,slip_priority:"normal"}),"");
  console.log("PASS source notes show saved flags without exposing linked records as manual voucher lines");
}
import {historyPrintScope,slipPrintConditions} from "../static/erp/desktop.js";
{
  const scope=slipPrintConditions({to:"2026-12-24",direction:"in",baljuOrder:"SO-XYZ",baljuLine:"L-22",
    includeReturns:true,ref:"REF-88",memo:"주소",internalNote:"담당자",amount:"188888"},"최근자료부터");
  assert.match(scope,/처음 ~ 2026-12-24 · 입고·입금 · 최근자료부터/);
  assert.match(scope,/발주모아 번호 조건 적용 · 원전표 연결 반품 포함/);
  assert.doesNotMatch(scope,/SO-XYZ|L-22|REF-88|주소|담당자|188888/);
  console.log("PASS voucher print conditions omit private search terms and order identifiers");
}
{
  const rows=[{code:"A",product:"팬"},{code:"B",product:"냄비"}];
  const query={from:"2026-12-01",direction:"out",internalNote:"사내원가",memo:"주소"};
  const text=historyPrintScope(rows,rows.slice(0,1),query,"거래단가 내림순");
  assert.match(text,/2개 품목.*2건 중 1건 출력/);
  assert.match(text,/2026-12-01 ~ 끝 · 출고·출금 · 거래단가 내림순 · 추가 검색 조건 적용/);
  assert.doesNotMatch(text,/사내원가|주소|팬/);
  for(const [direction,label] of [["out","출고"],["in","입고"]]){
    const printed=historyPrintScope(rows,rows,{direction,productHistory:true},"최근자료부터");
    assert.ok(printed.includes(" · "+label+" · 최근자료부터"));
    assert.doesNotMatch(printed,/입금|출금/);
  }
  console.log("PASS F8 product history print uses stock direction labels");
  const scoped=historyPrintScope(rows,rows,{historyUnit:"개",currentSpec:"내부 규격값"},"");
  assert.match(scoped,/현재 품목 단위 개 · 현재 규격 조건 적용/);
  assert.doesNotMatch(scoped,/내부 규격값/);
  assert.deepEqual(findSlips([{unit:"개"},{unit:"낱개"},{unit:"박스"}],{historyUnit:"개"}),[{unit:"개"}]);
  assert.match(historyPrintScope(rows.slice(0,1),rows.slice(0,1),{},""),/A 팬/);
  assert.equal(historyPrintScope([],[],{},""),"");
  console.log("PASS item history print uses full match scope without private query text");
  const past={kind:"sale",private_basis:"p1",private_alias:"내부 팬",private_revision:2};
  const aliasQuery={historyAlias:"내부 팬 · 2차"};
  assert.deepEqual(findSlips([past,{...past,private_revision:3},{...past,private_basis:null},
    {...past,balju_line:"L"},{...past,balju_link:"B"},{...past,movement_id:"M"},
    {...past,kind:"sale_return"}],aliasQuery),[past]);
  const filtered=historyPrintScope(rows,rows,aliasQuery,"");
  assert.match(filtered,/전용 별칭 조건 적용/);
  assert.doesNotMatch(filtered,/내부 팬/);
  console.log("PASS item history uses the applied private revision and keeps alias text out of print scope");
}
import {slipHeaderOrder,itemHistoryOrder,resetSlipDisplayOrders} from "../static/erp/desktop.js";
{
  const orders=new Map([["trade","last"],["all","party"],["item","price"]]);
  for(const mode of ["trade","all","item"]){
    const copy=new Map(orders);
    resetSlipDisplayOrders(copy,mode);
    assert.deepEqual([...copy],mode==="item"?[["trade","last"],["all","party"]]:[["item","price"]]);
  }
  console.log("PASS slip search order changes preserve the independent tab's display order");
}
{
  for(const key of [null,"","unknown","__proto__"]){
    assert.equal(itemHistoryOrder(key,true),"first");
    assert.equal(itemHistoryOrder(key,false),"last");
  }
  for(const key of ["last","first","price","quantityAsc","noteDesc"])
    assert.equal(itemHistoryOrder(key,true),key);
  console.log("PASS F8 ascending default respects saved order and isolates other searches");
}
{
  const cols=slipColumns("productHistory",false);
  assert.deepEqual(cols,["거래일자","거래처명","구분","수량","단가","참고사항 · 내부용","계정과목","품목코드 · 품목명","적요","금액"]);
  assert.deepEqual(slipColumns("productHistory",true),cols);
  assert.deepEqual(cols.slice(0,6).map(t=>slipHeaderOrder(t,"").next),["first","party","type","quantityAsc","priceAsc","note"]);
  assert.deepEqual(cols.slice(0,6).map(t=>slipHeaderOrder(t,slipHeaderOrder(t,"").next).next),
    ["last","partyDesc","typeDesc","quantity","price","noteDesc"]);
  console.log("PASS product F8 six leading columns preserve both sort directions without notes");
}
{
  for(const key of ["first","last","party","partyDesc","type","typeDesc","price","priceAsc","quantity","quantityAsc","note","noteDesc"])
    assert.equal(itemHistoryOrder(key),key);
  for(const bad of [null,"unknown","__proto__","price ",["price"],{order:"note"}])
    assert.equal(itemHistoryOrder(bad),"last");
  console.log("PASS item history remembers only known order keys");
}
{
  for(const [title,asc,desc] of [["날짜","first","last"],["장부명 · 코드","party","partyDesc"],
    ["구분","type","typeDesc"],["수량","quantityAsc","quantity"],["단가","priceAsc","price"],["참고사항 · 내부용","note","noteDesc"]]){
    assert.deepEqual(slipHeaderOrder(title,""),{next:asc,direction:null});
    assert.deepEqual(slipHeaderOrder(title,asc),{next:desc,direction:"ascending"});
    assert.deepEqual(slipHeaderOrder(title,desc),{next:asc,direction:"descending"});
  }
  assert.equal(slipHeaderOrder("적요","first"),null);
  console.log("PASS item history header order pairs and active column");
}
import {originalOptions,returnLookup,settlementLookup,originalPartyOptions} from "../static/erp/ledger.js";
{
  const parties=["S1","P1","S2"].map(code=>({id:code,code,name:"동일상호",trade_side:code[0]==="S"?"sale":"purchase"}));
  const line=(party_id,blocked="")=>({entry:{party_id},blocked});
  const eligible=originalPartyOptions(parties,[line("S2","소진"),line("S1"),line("S1"),line("missing")]);
  assert.deepEqual(eligible,[["S1","동일상호 · S1 · 매출처"]]);
  assert.deepEqual(originalPartyOptions(parties,[line("S2","소진"),line("S2")]),[["S2","동일상호 · S2 · 매출처"]]);
  assert.deepEqual(originalPartyOptions(parties,[line("P1","회수 대기")]),[]);
  console.log("PASS original book choices stay in scope and exclude exhausted or missing parties");
}
{
  const row={entry:{reference:"A",balju_line:"B"},movementLine:"L-10",warehouse:"두 번째 창고",quantities:{가능:2},search:["물류행:L"]};
  assert.ok(returnLookup('창고:"두 번째 창고" 물류행：L-10 주문행:B 가능:2 전표번호:A')(row));
  for(const q of ["물류행:L","물류행:l-10","물류행:","물류행:L-10 가능:1","물류행:L-10 주문행:L-10"])
    assert.ok(!returnLookup(q)(row));
  assert.ok(!returnLookup("물류행:L-10")({...row,movementLine:undefined}));
  const due={...row,amounts:{가능:1200}};
  assert.ok(settlementLookup("주문행:B 가능:1,200원 물류행:L-10")(due));
  for(const lookup of [returnLookup,settlementLookup]){
    const source={...due,entry:{...row.entry,slip_priority:"very_important",no_proof:true,bank_ref:"BANK1",
      target_id:"t",target:"T1"},search:["중요도:중요 증빙:미표시"]};
    assert.ok(lookup("주문행:B 중요도：매우중요 증빙:없음")(source));
    assert.ok(lookup("중요도:보통 증빙：미표시")(due));
    assert.ok(lookup("중요도:중요")({...source,entry:{slip_priority:"important"}}));
    for(const query of ["중요도:중요","증빙:미표시","중요도:","증빙:있음","중요도:매우중요 주문행:C",
        "통장거래번호:BANK1","원전표행번호:T1","증빙:없음 증빙:미표시"])
      assert.ok(!lookup(query)(source),query);
  }
  console.log("PASS return and settlement pickers match original flags on the same order line without bank fields");
  for(const q of ["물류행:L","물류행:l-10","물류행:L-10 가능:1","물류행:B"])
    assert.ok(!settlementLookup(q)(due));
  console.log("PASS return picker matches verified movement lines separately from Balju and warehouse filters");
}
{
  const entry={balju_order:"SO-01",balju_line:"ROW-10"};
  const row={entry,search:["팬 SO-01 ROW-10"],amounts:{가능:8000n},quantities:{가능:3}};
  const credit={...row,quantities:{가능:3,잔여공급가:4000n,잔여세액:399,잔여합계:4399n}};
  const partial={...credit,quantities:{...credit.quantities,원단가:1000,원공급가:6000,원세액:599,원합계:6599}};
  assert.ok(returnLookup("주문행:ROW-10 원단가:1,000원 원공급가:6000 원세액：599 원합계:6599 잔여세액:399")(partial));
  for(const q of ["원단가:100","원공급가:6,00","원세액:399","원합계:4399","원합계::6599","원단가:","원단가:1000 주문행:ROW-1"])
    assert.ok(!returnLookup(q)(partial));
  console.log("PASS return lookup separates original line prices and amounts from return balances");
  assert.ok(returnLookup("주문행:ROW-10 가능:3 잔여공급가:4,000원 잔여세액：399 잔여합계:4399")(credit));
  for(const q of ["주문행:ROW-1 잔여합계:4399","잔여합계:439","잔여세액:400","잔여공급가:40,00","잔여합계:"])
    assert.ok(!returnLookup(q)(credit));
  for(const [lookup,n] of [[returnLookup,3],[settlementLookup,8000]]){
    assert.ok(lookup("팬 주문번호:SO-01 주문행：ROW-10 가능:"+n)(row));
    assert.ok(lookup("so-0 row-1")(row));
    for(const q of ["주문번호:SO-0","주문행:ROW-1","주문행:row-10","주문행:ROW-10 주문행:X","주문행:"])
      assert.ok(!lookup(q)(row));
    assert.ok(!lookup("주문행:ROW-10")({...row,entry:{}}));
  }
  console.log("PASS exact Balju identifiers in return and settlement previews");
  for(const lookup of [returnLookup,settlementLookup]){
    const slip={...row,entry:{...entry,party_code:"S10",reference:"SB-10"}};
    const grouped={...row,entry:{...slip.entry,voucher_ref:"SB-1",voucher_line:10}};
    assert.ok(lookup("거래처코드:S10 전표번호：SB-10 주문행:ROW-10")(slip));
    assert.ok(lookup("전표번호:SB-1 전표행:10 팬 주문번호:SO-01")(grouped));
    for(const query of ["거래처코드:S1","거래처코드:s10","전표번호:","전표행:1","전표행:0","전표행:","전표번호:SB-1 전표번호:SB-10"]){
      assert.ok(!lookup(query)(slip));
      assert.ok(!lookup(query)(grouped));
    }
    assert.ok(!lookup("전표번호:SB-10")(grouped));
    assert.ok(!lookup("전표행:10")(slip));
  }
  console.log("PASS exact party and visible voucher with independent line and Balju filters");
  const spaced={...row,warehouse:"제2 창고",entry:{...entry,voucher_ref:"A  창고:외부",reference:"A  창고:외부-02",voucher_line:2}};
  for(const lookup of [returnLookup,settlementLookup]){
    assert.ok(lookup('전표번호:"A  창고:외부" 전표행:2')(spaced));
    assert.ok(lookup('전표행번호："A  창고:외부-02"')(spaced));
    assert.ok(!lookup('전표번호:"A 창고:외부"')(spaced));
  }
  assert.ok(returnLookup('전표번호:"A  창고:외부" 창고:"제2 창고"')(spaced));
  assert.ok(!returnLookup('전표번호:"A  창고:외부" 창고:외부')(spaced));
  console.log("PASS quoted references keep warehouse-like words inside return and payment lookup values");
  for(const lookup of [returnLookup,settlementLookup]){
    const item={...spaced,skuCode:"PAN",entry:{...spaced.entry,party_code:"S1",balju_order:"SO-01",balju_line:"L-2"}};
    const query='품목코드：PAN 거래처코드:S1 주문번호:SO-01 주문행:L-2 전표행:2';
    assert.ok(lookup(query)(item));
    for(const extra of ["품목코드:","품목코드:PA","품목코드:pan","주문행:L-1","거래처코드:S2"])
      assert.ok(!lookup(query+" "+extra)(item));
    assert.ok(!lookup("품목코드:PAN")({...item,skuCode:null,search:["품목코드:PAN"]}));
  }
  console.log("PASS exact item, partner and Balju line must match the same source");
}
{
  const row={search:["S1 팬 주문행 ABC"],amounts:{합계:12000,미결:9000,초안:1000n,가능:8000n}};
  assert.ok(settlementLookup("팬 abc 합계:12,000원 미결:9000 초안:01000 가능：8000")(row));
  for(const q of ["가능:9000","미결:8000","합계:1200","초안:0","가능:8,00","P1 가능:8000"])
    assert.ok(!settlementLookup(q)(row));
  assert.ok(settlementLookup("S1 주문행")(row));
  console.log("PASS settlement lookup matches exact gross, remaining, reserved and available won");
}
{
  const row={search:["SB-006 팬", "주문행 123"],quantities:{원수량:1200,잔여:16,가능:6}};
  assert.ok(returnLookup("원수량:1,200 sb-006 잔여:16 가능：6 팬")(row));
  const partial={...row,quantities:{...row.quantities,확정:1180,초안:4}};
  assert.ok(returnLookup("확정:1,180 초안：4 잔여:16 가능:6")(partial));
  assert.ok(returnLookup("확정:0 초안:0")({search:[],quantities:{확정:0,초안:0}}));
  for(const query of ["확정:1184","초안:0","확정:4 초안:1180","초안:4원"])
    assert.ok(!returnLookup(query)(partial));
  const waiting={blocked:"출고 후 회수 내역 없음"};
  assert.equal(returnExclusions([waiting,{blocked:""},{blocked:"전량 반품 완료"},waiting]),
    "출고 후 회수 내역 없음 2건 · 전량 반품 완료 1건");
  assert.equal(returnExclusions([{blocked:""}]),"");
  for(const q of ["가능:16","잔여:6","원수량:12","가능:6 가능:1","잔여:16 뚜껑","가능:6,0"])
    assert.ok(!returnLookup(q)(row));
  assert.ok(returnLookup("팬 123")(row));
  const manual={...row,warehouse:"본창고 A1",entry:{reference:"SB-006",party_code:"S1"}};
  assert.ok(returnLookup('전표번호:SB-006 창고："본창고 A1" 원수량:1200 팬 거래처코드:S1')(manual));
  assert.ok(returnLookup("창고:본창고")({...manual,warehouse:"본창고"}));
  for(const q of ['창고:','창고:"본창고 A1','창고:"본창고 A1"0','창고:"본창고 a1"','창고:본창고',
                  '창고:"본창고 A1" 창고:본창고','창고:"본창고 A1" 잔여:1'])
    assert.ok(!returnLookup(q)(manual));
  assert.ok(!returnLookup("창고:본창고")({...row,search:["창고:본창고"]}));
  console.log("PASS exact return warehouse is independent from memo, quantities and order terms");
  assert.ok(returnLookup('재고처리：창고 창고:"본창고 A1"')({...manual,stockSource:"창고"}));
  assert.ok(!returnLookup("재고처리:장부만")({...row,search:["재고처리:장부만"]}));
  assert.ok(!returnLookup("재고처리:연동 재고처리:창고")({...row,stockSource:"창고"}));
  console.log("PASS return search separates exact original, remaining and recoverable quantities");
}
{
  const options=[["x","X"],["y","Y"],["z","Z"]];
  const rows=new Map([["x",{party:"팬",party_code:"S10",trade_date:"2026-01-01",quantity:2,price:1200}],
    ["y",{party:"팬",party_code:"S2",trade_date:"2026-01-02",quantity:10,price:90}],
    ["z",{party:"팬",party_code:"S11",trade_date:"2026-01-02",quantity:null,price:null}]]);
  for(const [order,ids] of Object.entries({latest:"yzx",oldest:"xyz",party:"yxz",price:"xyz",
    priceAsc:"yxz",quantity:"yxz",quantityAsc:"xyz",default:"xyz"}))
    assert.equal(originalOptions(options,rows,order).map(o=>o[0]).join(""),ids);
  assert.equal(originalOptions(options,rows,"price")[0][1],"원단가 1,200원 · X");
  assert.equal(options[0][1],"X");
  console.log("PASS original filters retain source order, numeric comparisons, missing values last");
}
import {currentProductSpecs,slipProductChoices} from "../static/erp/desktop.js";
import {currentSlipSpecs} from "../static/erp/ledger.js";
{
  const db={permissions:["erp_view"],finance:{products:[{id:"a",name:"팬",code:"A"},{id:"b",name:"팬",code:"B"}]},
    itemProfiles:[{code:"B",specification:"2개입"},{code:"A",specification:""},{code:"C",specification:"별도"}]};
  assert.deepEqual([...currentSlipSpecs(db)],[["b","현재 품목대장 규격 2개입"]]);
  assert.equal(currentSlipSpecs({...db,permissions:[]}).size,0);
  assert.equal(currentSlipSpecs({...db,itemProfiles:null}).size,0);
  const rows=[{sku_id:"a",product:"팬"},{sku_id:"b",product:"팬",item_note:"특별"}];
  const q={currentSpec:" 2개입 ",internalNote:"특별"};
  assert.deepEqual(findSlips(rows,q,currentProductSpecs(db)),[rows[1]]);
  assert.deepEqual(findSlips(rows,q,currentProductSpecs({...db,permissions:[]})),[]);
  assert.deepEqual(findSlips(rows,{currentSpec:"별도"},currentProductSpecs(db)),[]);
  const products=db.finance.products.map(p=>({...p,unit:"세트",purchase_price:7800}));
  const options=slipProductChoices(products,currentProductSpecs(db));
  assert.deepEqual(options[1],["b","B · 팬 (세트)",["B","팬","세트","2개입"],
    {labels:["현재 품목대장 규격 2개입"],inventory:[]}]);
  assert.deepEqual(options[0][2],["A","팬","세트"]);
  assert.ok(!JSON.stringify(slipProductChoices(products,currentProductSpecs({...db,permissions:[]}))).includes("2개입"));
  console.log("PASS original slip search uses current authorized specifications by SKU, never name");
}
import {settlementBasis,settlementBreakdown,settlementDraftLines,settlementHistoryHTML,originalMoneyHTML,originalAmountTerms,returnDraftHint} from "../static/erp/ledger.js";
import {missingTradeParty} from "../static/erp/ledger.js";
{
  const purchase={code:"P-001",trade_side:"purchase"};
  const sale={code:"S-001",trade_side:"sale"};
  assert.match(missingTradeParty("purchase",sale),/매출처 코드\(S-001\).*매입처 코드/);
  assert.match(missingTradeParty("sale",purchase),/매입처 코드\(P-001\).*매출처 코드/);
  assert.equal(missingTradeParty("sale",sale),missingTradeParty("sale",null));
  assert.equal(missingTradeParty("purchase",{code:"OLD"}),missingTradeParty("purchase",purchase));
  assert.match(missingTradeParty("purchase",sale,false),/매입처 코드가 없습니다.*매입처 코드를 따로 등록/);
  assert.match(missingTradeParty("sale",null,false),/매출처 코드가 없습니다.*매출처 코드를 따로 등록/);
  assert.doesNotMatch(missingTradeParty("sale",null,true),/등록/);
  console.log("PASS ledger party prompt separates codes without assuming legacy roles");
}
import {recentQuickParty,quickCashEntry,revealQuickDescription,quickDescriptionStep,quickEntryKey,quickFavoriteEnter,quickSettlementRows,manualKindKey,cashDateLimit,quickHistoryRows,quickHistoryTotals,quickHistoryAmounts,quickBookAmountReview,quickSlipStep,directSlipStep,slipDateDigits,slipDatePreview,quickFavoriteNumbers,quickFavoritePrefix,registerQuickFavorite,slipArrow,recentPriceMove,selectSlipZero} from "../static/erp/ledger.js";
{
  const go=(key,index=-1,active=0,extra={})=>quickDescriptionStep({key,...extra},index,25,active);
  assert.equal(go("ArrowUp"),24);
  assert.equal(go("ArrowDown"),0);
  assert.equal(go("ArrowDown",-1,9),8);
  assert.equal(go("ArrowUp",8,9),7);
  assert.equal(go("Home",12),0);
  assert.equal(go("End",12),24);
  assert.equal(go("Escape",8),-1);
  assert.equal(go("Escape"),undefined);
  assert.equal(go("Enter",8),undefined);
  assert.equal(go("Home"),undefined);
  for(const extra of [{ctrlKey:true},{altKey:true},{repeat:true},{shiftKey:true},{isComposing:true},{keyCode:229}])
    assert.equal(go("ArrowDown",-1,0,extra),undefined);
  console.log("PASS lightning memo arrows enter at the selected number, browse without editing and Escape returns");
}
{
  const saved=["8","83","834","835","836","837"].map(slot=>({slot,usable:slot!=="835"}));
  const hint=value=>quickFavoritePrefix(value,saved);
  assert.match(hint(""),/번호를 입력/);
  assert.match(hint("0"),/01~09/);
  assert.match(hint("8"),/^83번, 834번, 836번 외 1건/);
  assert.match(hint("83"),/^834번, 836번, 837번 · 번호를 계속 입력/);
  for(const input of ["08","834","9"," 8","00","008","abc"])assert.equal(hint(input),"");
  assert.equal(quickFavoritePrefix("83",[{slot:"834",usable:false}]),"");
  console.log("PASS fast favorite prefixes only suggest longer usable numbers, never a padded or exact selection");
}
{
  const up={key:"ArrowUp"},down={key:"ArrowDown"},enter={key:"Enter"};
  assert.equal(recentPriceMove(up,-1,3),2);
  assert.equal(recentPriceMove(down,-1,3),0);
  assert.equal(recentPriceMove(down,-1,0),-1);
  assert.equal(recentPriceMove(enter,-1,0),-1);
  assert.equal(recentPriceMove(enter,-1,3),0);
  assert.equal(recentPriceMove(enter,1,3),undefined);
  assert.equal(recentPriceMove({...enter,repeat:true},1,3),-1);
  assert.equal(recentPriceMove(up,0,3),0);
  assert.equal(recentPriceMove(up,1,3),0);
  assert.equal(recentPriceMove(down,1,3),2);
  assert.equal(recentPriceMove(down,2,3),2);
  for(const guard of ["isComposing","defaultPrevented","altKey","metaKey","ctrlKey","shiftKey"])
    assert.equal(recentPriceMove({...down,[guard]:true},0,3),undefined);
  for(const key of ["Tab","Escape","ArrowLeft","ArrowRight"])
    assert.equal(recentPriceMove({key},0,3),undefined);
  console.log("PASS recent price arrows keep the result limit unchanged and Enter only accepts an explicit row");
}
{
  const fields=Object.fromEntries(["date","party","kind","sku","memo","qty","price","tax","paymentMethod","planBook","reference"]
    .map(name=>[name,{name,value:"",selectionStart:0,selectionEnd:0}]));
  const move=(key,name,selected=false,extra={})=>slipArrow({key,target:fields[name],...extra},fields,{quick:true,selected});
  for(const name of ["qty","price","tax"]){
    for(const key of ["ArrowUp","ArrowDown"]){
      assert.equal(move(key,name),"stay");
      assert.equal(move(key,name,false,{repeat:true}),"stay");
      for(const guard of ["altKey","ctrlKey","shiftKey","metaKey","isComposing","defaultPrevented"])
        assert.equal(move(key,name,true,{[guard]:true}),undefined);
      assert.equal(move(key,name,true,{keyCode:229}),undefined);
    }
  }
  assert.equal(move("ArrowLeft","qty"),"memo");
  assert.equal(move("ArrowRight","qty"),"price");
  fields.price.value="100";
  assert.equal(move("ArrowRight","price"),undefined);
  assert.equal(move("ArrowRight","price",true),"tax");
  fields.price.readOnly=true;
  assert.equal(move("ArrowRight","qty"),"tax");
  assert.equal(move("ArrowLeft","tax"),"qty");
  fields.planBook.disabled=true;
  assert.equal(move("ArrowLeft","reference"),"paymentMethod");
  assert.equal(move("ArrowRight","reference"),undefined);
  fields.memo.value="품목";
  assert.equal(move("ArrowRight","memo"),undefined);
  fields.memo.selectionEnd=2;
  assert.equal(move("ArrowRight","memo"),undefined);
  fields.memo.selectionStart=2;
  assert.equal(move("ArrowRight","memo"),"qty");
  assert.equal(move("ArrowRight","memo",false,{shiftKey:true}),undefined);
  for(const control of ["date","kind","party","paymentMethod","sku"])
    for(const key of ["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"])
      assert.equal(move(key,control),undefined);
  console.log("PASS quick voucher arrow keys keep prices stable and honor caret boundaries, readonly fields, select controls and IME");
}
{
  for(const [kind,detail,amount] of [["receipt","book","price"],["payment","book","price"],
      ["sale_return","movement","qty"],["sale","costType","price"],["purchase","costType","price"],
      ["income","kind","price"],["expense","kind","price"],["sale","sku","qty"]]){
    const fields={kind:{value:kind},book:{value:"B"},memo:{name:"memo",value:"기존",selectionStart:0,selectionEnd:0},
      [amount]:{name:amount,value:"1200"}};
    if(detail!=="kind")fields[detail]={value:detail==="costType"?"shipping":"A"};
    const back=(name,selected=false)=>slipArrow({key:"ArrowLeft",target:fields[name]},fields,{quick:true,selected});
    assert.equal(back("memo"),detail);
    fields.memo.selectionStart=fields.memo.selectionEnd=1;
    assert.equal(back("memo"),undefined);
    assert.equal(back(amount,true),"memo");
    fields.memo.readOnly=true;
    assert.equal(back(amount),undefined);
    assert.equal(back(amount,true),detail);
    assert.equal(slipArrow({key:"ArrowLeft",target:fields[amount]},fields,{selected:true}),undefined);
    fields[detail].disabled=true;
    assert.equal(back(amount,true),detail==="kind"?undefined:"kind");
  }
  console.log("PASS F9 left arrow returns to the payment book, recovery, charge or item without changing editable amounts");
}
{
  const fields=Object.fromEntries(["qty","price","tax","day","book","memo","sku","reference"]
    .map(name=>[name,{name,value:""}]));
  for(const target of Object.values(fields)){
    const move=(key,extra={})=>slipArrow({key,target,...extra},fields);
    for(const key of ["ArrowUp","ArrowDown"]){
      const expected=["qty","price","tax"].includes(target.name)?"stay":undefined;
      assert.equal(move(key),expected);
      assert.equal(move(key,{repeat:true}),expected);
      for(const guard of ["altKey","ctrlKey","shiftKey","metaKey","isComposing","defaultPrevented"])
        assert.equal(move(key,{[guard]:true}),undefined);
      assert.equal(move(key,{keyCode:229}),undefined);
      assert.equal(move(key,{target:{name:target.name}}),undefined);
    }
    for(const key of ["ArrowLeft","ArrowRight","Enter"])assert.equal(move(key),undefined);
  }
  fields.qty.disabled=fields.price.readOnly=true;
  for(const target of [fields.qty,fields.price])assert.equal(slipArrow({key:"ArrowUp",target},fields),undefined);
  console.log("PASS ordinary draft amounts ignore vertical arrows without changing unrelated fields");
}
{
  const date={name:"date",type:"date",value:"2026-12-23"};
  const fields={date,kind:{dataset:{}}};
  for(const quick of [false,true]){
    const move=(key,extra={})=>slipArrow({target:date,key,...extra},fields,{quick});
    for(const key of ["ArrowUp","ArrowDown"]){
      assert.equal(move(key),"stay");
      assert.equal(move(key,{repeat:true}),"stay");
      for(const flag of ["altKey","ctrlKey","shiftKey","metaKey","isComposing","defaultPrevented"])
        assert.equal(move(key,{[flag]:true}),undefined);
      assert.equal(move(key,{keyCode:229}),undefined);
      assert.equal(move(key,{target:{...date}}),undefined);
      fields.kind.dataset.movementEntry="true";
      assert.equal(move(key),undefined);
      delete fields.kind.dataset.movementEntry;
    }
    for(const key of ["ArrowLeft","ArrowRight","F12","Enter"])assert.equal(move(key),undefined);
    for(const flag of ["disabled","readOnly"]){
      date[flag]=true;
      assert.equal(move("ArrowUp"),undefined);
      delete date[flag];
    }
  }
  console.log("PASS accounting dates ignore plain vertical arrows while movement dates and calendar keys stay native");
}
{
  let selected=0;
  const click=(value,event={},field={})=>selectSlipZero({button:0,...event,
    currentTarget:{value,select(){selected++;},...field}});
  click("0");
  click("00");
  assert.equal(selected,2);
  for(const value of ["","10","0.0","-0","00e1","0 "])click(value);
  for(const key of ["altKey","ctrlKey","shiftKey","metaKey","defaultPrevented"])click("0",{[key]:true});
  for(const button of [1,2])click("0",{button});
  click("0",{},{readOnly:true});
  click("0",{},{disabled:true});
  assert.equal(selected,2);
  console.log("PASS plain click selects only editable integer zero without changing the value");
}
import {exemptRoundingField,slipButtonStep} from "../static/erp/ledger.js";
{
  const step=(id,key,extra={})=>slipButtonStep({target:{id},key,...extra});
  assert.equal(step("moneySubmit","ArrowLeft"),"moneyContinue");
  assert.equal(step("moneySubmit","ArrowRight"),"moneyClose");
  assert.equal(step("moneyContinue","ArrowRight"),"moneySubmit");
  assert.equal(step("moneyClose","ArrowLeft"),"moneySubmit");
  assert.equal(step("moneyClose","ArrowRight"),undefined);
  assert.equal(step("moneyContinue","ArrowLeft"),undefined);
  assert.equal(step("moneySubmit","Enter"),undefined);
  assert.equal(step("pricePad","ArrowRight"),undefined);
  for(const key of ["repeat","defaultPrevented","isComposing","ctrlKey","altKey","metaKey","shiftKey"])
    assert.equal(step("moneySubmit","ArrowRight",{[key]:true}),undefined);
  assert.equal(step("moneySubmit","ArrowRight",{keyCode:229}),undefined);
  assert.equal(step("moneySubmit","ArrowLeft",{target:{id:"moneySubmit",disabled:true}}),undefined);
  console.log("PASS full slip save and close button navigation ignores repeats, modifiers and unrelated controls");
}
{
  const changed=key=>quickFavoriteChanged(3,true,key);
  assert.equal(changed(null),true);
  assert.equal(changed(favoriteKey(3,true,"31")),true);
  assert.equal(changed(favoriteKey(3,false,"31")),false);
  assert.equal(changed(favoriteKey(30,true,"31")),false);
  assert.equal(quickFavoriteChanged(null,true,null),false);
  for(const suffix of ["","0","01","1000","1:extra"])assert.equal(changed("erp:quickTrade:3:cash:"+suffix),false);
  console.log("PASS quick picker storage refresh is limited to valid keys for the current user and book or a storage clear");
}
{
  const storage={getItem(k){return this[k]??null;},setItem(k,v){this[k]=v;}};
  const row={id:"src",state:"posted",book_id:"b",kind:"expense"};
  const add=(v,r=row)=>registerQuickFavorite(storage,3,true,r,v);
  const slots=()=>quickFavoriteNumbers(storage,3,true);
  storage[favoriteKey(4,true,"257")]="other";
  storage[favoriteKey(3,false,"953")]="other-book";
  storage["erp:quickTrade:3:cash:09"]="bad-key";
  assert.deepEqual(slots(),{slots:[],next:"01"});
  for(const prop of [{state:"draft"},{reversal_id:"X"},{balju_line:"L"},{balju_link:"O"},{bank_ref:"B"},
    {movement_id:"M"},{target_id:"T"},{receipt_group:"R"},{credit_source_id:"C"},{id:null}]){
    assert.ok(add("01",{...row,...prop}).error);
  }
  for(const n of ["0","00","000","-1","1.1","1000",""])assert.ok(add(n).error);
  assert.deepEqual(add("01"),{slot:"1"});
  assert.ok(add("1",{...row,id:"other"}).error);
  assert.equal(storage[favoriteKey(3,true,"1")],"src");
  assert.equal(slots().next,"02");
  add("09");add("05");
  assert.deepEqual(slots(),{slots:["1","5","9"],next:"10"});
  add("105");
  assert.equal(slots().next,"106");
  add("999");
  assert.equal(slots().next,"");
  assert.deepEqual(add("02"),{slot:"2"});
  assert.ok(registerQuickFavorite(storage,null,true,row,"3").error);
  console.log("PASS quick favorite suggestions use max plus one per actor and book, canonicalize and reject ineligible or occupied slots");
  const check=value=>historyFavoriteIssue(storage,3,true,"second",value);
  assert.equal(check("08"),null);
  assert.match(check("01").error,/이미 등록/);
  storage[favoriteKey(4,true,"6")]="second";
  storage[favoriteKey(3,false,"7")]="second";
  assert.equal(check("08"),null);
  storage[favoriteKey(3,true,"4")]="second";
  assert.match(check("08").error,/04번으로 등록/);
  assert.match(check("04").error,/04번으로 등록/);
  const rename=(value,from="4")=>historyFavoriteIssue(storage,3,true,"second",value,from);
  assert.equal(rename("08"),null);
  assert.match(rename("04").error,/현재 번호/);
  assert.equal(rename("01").restore,"04");
  assert.match(rename("08","3").error,/변경/);
  storage[favoriteKey(3,true,"9")]="second";
  assert.match(rename("08").error,/여러 개/);
  assert.match(check("08").error,/여러 개/);
  delete storage[favoriteKey(3,true,"9")];
  delete storage[favoriteKey(3,true,"4")];
  assert.match(rename("08").error,/변경/);
  assert.equal(check("08"),null);
  console.log("PASS history rechecks the source and destination independently within one actor and book");
}
{
  const base="2024-11-30";
  for(const [text,date] of [["7","2024-11-07"],["09","2024-11-09"],["0229","2024-02-29"],
        ["2025","2025-11-30"],["1/2","2024-01-02"],["12-30","2024-12-30"],
        ["2022/2/3","2022-02-03"],["24-1-1","2024-01-01"],[" 240229 ","2024-02-29"],
        ["20230228","2023-02-28"]])assert.equal(slipDateDigits(text,base),date,text);
  for(const text of ["","0","31","0200","0231","32","13/1","1-32","240230","20231131","2024/11-2",
    "2024-02","12 31","a3","11/22/33","12345","202402291","1.2","1e2","00000000"])
    assert.equal(slipDateDigits(text,base),"",text);
  assert.equal(slipDateDigits("2023","2024-02-29"),"");
  assert.equal(slipDateDigits("0229",""),"");
  assert.equal(slipDateDigits("20240229",""),"2024-02-29");
  const earliest="1900-01-02";
  const directDate=value=>slipDatePreview(value,base,{min:"",max:base},()=>"");
  assert.equal(directDate("19000101").day,"");
  assert.equal(directDate("19000102").day,earliest);
  assert.equal(tradeDateReview([],"S","sale","1900-01-01",earliest).warning,
    "거래일은 1900-01-02부터 입력할 수 있습니다.");
  assert.equal(tradeDateReview([],"S","sale",earliest,earliest).warning,"");
  const field={min:"2024-11-02",max:base};
  const periods=[{side:"sale",party:"S",start:"2024-11-05",end:"2024-11-08"}];
  const check=(value,kind="sale_return")=>slipDatePreview(value,base,field,
    day=>tradeDateReview(periods,"S",kind,day,field.min,true).warning);
  assert.equal(check("2").day,field.min);
  assert.equal(check("30").day,field.max);
  assert.equal(check("31").day,"");
  assert.match(check("1201").warning,/오늘 이후/);
  assert.match(check("5").warning,/매출 정산 마감.*취소/);
  assert.equal(check("5","receipt").day,"2024-11-05");
  assert.equal(check("8","purchase_return").day,"2024-11-08");
  field.min="2024-11-10";
  assert.equal(check("9","receipt").day,"");
  assert.equal(check("10","receipt").day,field.min);
  console.log("PASS numeric entry uses current payment limits and the original side for reversals");
  console.log("PASS slip date shorthand uses the selected year and month and never rolls a missing date forward");
}
{
  const key={key:"Enter"};
  const fields=names=>Object.fromEntries(names.split(" ").map(name=>[name,{name}]));
  const exempt=new Set(["LID"]);
  for(const kind of ["sale","purchase"]){
    const f={kind:{value:kind},sku:{value:"LID"},qty:{value:"1"},price:{value:"3007"},
      tax:{value:"0",validity:{customError:true},hasAttribute:k=>k==="data-round-trade"}};
    assert.equal(exemptRoundingField(f,exempt),"price");
    assert.equal(exemptRoundingField(f,new Set()),undefined);
    for(const patch of [{price:{value:"3000"}},{costType:{value:"shipping"}},{kind:{value:kind+"_return"}},
        {tax:{...f.tax,value:"1"}},{tax:{...f.tax,hasAttribute:()=>false}}])
      assert.equal(exemptRoundingField({...f,...patch},exempt),undefined);
    f.price.readOnly=true;
    assert.equal(exemptRoundingField(f,exempt),"qty");
    f.qty.disabled=true;
    assert.equal(exemptRoundingField(f,exempt),undefined);
  }
  const sale=fields("date party memo qty price tax paymentMethod reference");
  const cash=fields("date book memo price reference");
  const ret={...fields("date memo qty price tax reference returnMode"),price:{readOnly:true},returnMode:{disabled:true}};
  for(const [form,order] of [[sale,"qty price tax memo paymentMethod"],[cash,"price memo reference"],[ret,"qty tax memo reference"]]){
    const names=order.split(" ");
    for(const [i,name] of names.slice(0,-1).entries())assert.equal(directSlipStep(key,name,form),names[i+1]);
    assert.equal(directSlipStep(key,"reference",form),"review");
  }
  const recovery={...ret,kind:{value:"sale_return"},movement:{value:"M1"}};
  const fixedReturn={...recovery,memo:{value:"고정 반품",readOnly:true}};
  assert.equal(quickSlipStep(key,"date",fixedReturn,true),"movement");
  assert.equal(quickSlipStep(key,"movement",fixedReturn,true),"qty");
  assert.equal(quickSlipStep(key,"movement",{...fixedReturn,qty:{disabled:true}},true),undefined);
  assert.equal(quickSlipStep(key,"movement",{...fixedReturn,movement:{value:""}},true),undefined);
  for(const value of ["sale_return","purchase_return"]){
    const base={...ret,kind:{value}};
    assert.equal(quickSlipStep(key,"date",base,true),"memo");
    assert.equal(quickSlipStep(key,"date",{...base,memo:fixedReturn.memo},true),"qty");
    assert.equal(quickSlipStep(key,"date",{...base,memo:fixedReturn.memo,qty:{disabled:true}},true),undefined);
  }
  for(const [step,next] of [[directSlipStep,"qty"],[quickSlipStep,"memo"]]){
    assert.equal(step(key,"movement",recovery),next);
    for(const change of [{movement:{value:""}},{movement:{value:"M1",disabled:true}},
        {kind:{value:"purchase_return"}},{[next]:{readOnly:true}},{[next]:{disabled:true}},{[next]:{hidden:true}}])
      assert.equal(step(key,"movement",{...recovery,...change}),undefined);
    for(const event of [{key:" "},{key:"ArrowDown"},{...key,repeat:true},{...key,isComposing:true},{...key,ctrlKey:true}])
      assert.equal(step(event,"movement",recovery),undefined);
  }
  console.log("PASS selected recovery advances to quantity or quick description without saving");
  const picked={...sale,sku:{value:"A-028"}};
  for(const value of ["purchase","sale"]){
    const goods={...picked,party:{value:"P"},kind:{value},costType:{value:""}};
    const charge={...goods,costType:{value:"fee"},sku:{disabled:true}};
    assert.equal(directSlipStep(key,"party",goods),"sku");
    assert.equal(quickSlipStep(key,"sku",goods),"memo");
    const movement={...picked,kind:{value,dataset:{movementEntry:"true"}},party:{value:"P"},manualStock:{value:""}};
    for(const [from,to] of [["kind","party"],["party","sku"],["slipCategory","manualStock"],["manualStock","reference"]])
      assert.equal(directSlipStep(key,from,movement),to);
    assert.equal(directSlipStep(key,"slipCategory",{...movement,manualStock:{disabled:true}}),"reference");
    assert.equal(directSlipStep(key,"party",{...movement,party:{value:""}}),undefined);
    assert.equal(directSlipStep(key,"memo",{...movement,slipCategory:null,paymentMethod:null}),"manualStock");
    const stockTrade={...movement,slipCategory:null,paymentMethod:null,memo:{value:"수불 적요"}};
    assert.equal(directSlipStep(key,"tax",stockTrade),"memo");
    stockTrade.memo.readOnly=true;
    assert.equal(directSlipStep(key,"tax",stockTrade),"manualStock");
    assert.equal(directSlipStep(key,"tax",{...stockTrade,manualStock:{disabled:true}}),"reference");
    const planned={...stockTrade,paymentMethod:{value:"credit"},planBook:{value:"",disabled:true}};
    assert.equal(directSlipStep(key,"tax",planned),"manualStock");
    assert.equal(directSlipStep(key,"manualStock",planned),"reference");
    planned.paymentMethod.value="cash";
    planned.planBook.disabled=false;
    assert.equal(directSlipStep(key,"manualStock",planned),"planBook");
    assert.equal(directSlipStep(key,"slipCategory",{...planned,manualStock:{disabled:true}}),"planBook");
    assert.equal(directSlipStep(key,"tax",{...planned,manualStock:null}),"planBook");
    planned.planBook.value="cash-1";
    assert.equal(directSlipStep(key,"manualStock",planned),"reference");
    if(value==="sale")console.log("PASS stock selection precedes a missing payment book, credit keeps the original path");
    const locked={...goods,memo:{value:"고정 적요",readOnly:true}};
    assert.equal(quickSlipStep(key,"sku",locked),"qty");
    assert.equal(quickSlipStep(key,"date",{...locked,party:{value:"P",disabled:true}}),"qty");
    for(const qty of [{disabled:true},{hidden:true},{readOnly:true}])
      assert.equal(quickSlipStep(key,"sku",{...locked,qty}),undefined);
    assert.equal(quickSlipStep(key,"sku",{...goods,party:{value:"P",disabled:true}}),"memo");
    assert.equal(quickSlipStep(key,"sku",goods,true),undefined);
    for(const change of [{party:{value:""}},{sku:{value:""}},{sku:{value:"A",disabled:true}},
        {sku:{value:"A",hidden:true}},{costType:{value:"fee"}},{memo:{disabled:true}},
        {memo:{readOnly:true}},{memo:{hidden:true}},{kind:{value:"sale_return"}}])
      assert.equal(quickSlipStep(key,"sku",{...goods,...change}),undefined);
    for(const event of [{key:"ArrowDown"},{key:" "},{...key,shiftKey:true},{...key,repeat:true},{...key,isComposing:true},{...key,keyCode:229}])
      assert.equal(quickSlipStep(event,"sku",goods),undefined);
    assert.equal(directSlipStep(key,"party",charge),"price");
    for(const step of [directSlipStep,quickSlipStep]){
      assert.equal(step(key,"costType",goods),"sku");
      for(const cost of ["shipping","fee"]){
        const form={...charge,costType:{value:cost}};
        assert.equal(step(key,"costType",form),step===quickSlipStep?"memo":"price");
        assert.equal(step(key,"costType",{...form,memo:{readOnly:true}}),"price");
        for(const event of [{key:" "},{key:"ArrowDown"},{...key,repeat:true},{...key,isComposing:true},{...key,ctrlKey:true}])
          assert.equal(step(event,"costType",form),undefined);
      }
      for(const change of [{party:{value:""}},{costType:{disabled:true}},{sku:{hidden:true}},{kind:{value:"sale_return"}}])
        assert.equal(step(key,"costType",{...goods,...change}),undefined);
    }
    assert.equal(quickSlipStep(key,"costType",goods,true),undefined);
    for(const [form,target] of [[goods,"sku"],[charge,"price"]]){
      assert.equal(quickSlipStep(key,"party",form),undefined);
      for(const change of [{party:{value:""}},{party:{value:"P",disabled:true}},{kind:{value:"sale_return"}},
          {costType:null},{costType:{disabled:true}},{[target]:{hidden:true}},{[target]:{disabled:true}},{[target]:{readOnly:true}}])
        assert.equal(directSlipStep(key,"party",{...form,...change}),undefined);
      for(const event of [{key:"Tab"},{key:"F12"},{...key,repeat:true},{...key,isComposing:true},{...key,shiftKey:true}])
        assert.equal(directSlipStep(event,"party",form),undefined);
    }
  }
  console.log("PASS selected manual party advances to item or charge amount without changing linked forms");
  for(const value of ["income","expense"]){
    const selected={...cash,book:{value:"B"},kind:{value}};
    assert.equal(directSlipStep(key,"book",selected),"price");
    assert.equal(quickSlipStep(key,"book",selected),undefined);
    for(const change of [{book:{value:""}},{book:{value:"B",disabled:true}},{kind:{value:"receipt"}},
        {price:{readOnly:true}},{price:{hidden:true}},{price:{disabled:true}}])
      assert.equal(directSlipStep(key,"book",{...selected,...change}),undefined);
    for(const event of [{key:"Tab"},{key:"F12"},{...key,repeat:true},{...key,isComposing:true},{...key,shiftKey:true}])
      assert.equal(directSlipStep(event,"book",selected),undefined);
  }
  console.log("PASS direct cash book Enter advances only to an editable income or expense amount");
  for(const value of ["income","expense","purchase","sale"]){
    const isCash=["income","expense"].includes(value),book=isCash?"book":"party";
    const kind={value,options:[1,2]};
    const form={kind,[book]:{value:"B"},price:{},sku:{},costType:{value:""}};
    assert.equal(directSlipStep(key,"kind",form),isCash?"price":"sku");
    if(!isCash)assert.equal(directSlipStep(key,"kind",{...form,costType:{value:"fee"}}),"price");
    assert.equal(directSlipStep(key,"kind",{...form,[book]:{value:""}}),book);
    for(const change of [{kind:{...kind,disabled:true}},{kind:{...kind,options:[1]}},
        {[book]:{disabled:true}},{kind:{...kind,value:"receipt"}}])
      assert.equal(directSlipStep(key,"kind",{...form,...change}),undefined);
    for(const event of [{key:" "},{...key,repeat:true},{...key,ctrlKey:true},{...key,isComposing:true}])
      assert.equal(directSlipStep(event,"kind",form),undefined);
  }
  console.log("PASS direct kind confirmation resumes the selected book path");
  assert.equal(directSlipStep(key,"sku",picked),"qty");
  for(const change of [{sku:{value:""}},{sku:{value:"A",disabled:true}},{qty:{readOnly:true}},{qty:{disabled:true}},{qty:{hidden:true}}])
    assert.equal(directSlipStep(key,"sku",{...picked,...change}),undefined);
  for(const event of [{key:"ArrowDown"},{key:"Tab"},{...key,repeat:true},{...key,isComposing:true},{...key,keyCode:229}])
    assert.equal(directSlipStep(event,"sku",picked),undefined);
  assert.equal(quickSlipStep(key,"sku",picked),undefined);
  for(const value of ["sale","purchase","income","expense"]){
    const book=["sale","purchase"].includes(value)?"party":"book";
    const form={kind:{value,options:[1,2]},[book]:{value:"B"},sku:{},memo:{}};
    assert.equal(quickSlipStep(key,book,form),"kind");
    assert.equal(quickSlipStep(key,"kind",form),book==="party"?"sku":"memo");
    if(book==="book"){
      const locked={...form,memo:{value:"고정 적요",readOnly:true},price:{}};
      assert.equal(quickSlipStep(key,"kind",locked),"price");
      assert.equal(quickSlipStep(key,"kind",{...locked,price:{disabled:true}}),undefined);
    }
    assert.equal(quickSlipStep(key,"kind",{...form,costType:{value:"fee"}}),"memo");
    if(book==="party")
      assert.equal(quickSlipStep(key,"kind",{...form,costType:{value:"fee"},memo:{readOnly:true},price:{}}),"price");
    for(const change of [{[book]:{value:""}},{[book]:{value:"B",disabled:true}},
        {kind:{value,options:[1]}},{kind:{...form.kind,disabled:true}}]){
      assert.equal(quickSlipStep(key,book,{...form,...change}),undefined);
      assert.equal(quickSlipStep(key,"kind",{...form,...change}),undefined);
    }
    for(const event of [{key:" "},{key:"ArrowUp"},{...key,repeat:true},{...key,shiftKey:true},{...key,keyCode:229}])
      assert.equal(quickSlipStep(event,"kind",form),undefined);
  }
  console.log("PASS selected manual item advances to editable quantity only on explicit Enter");
  assert.equal(directSlipStep(key,"price",{...cash,memo:{readOnly:true}}),"reference");
  for(const value of ["income","expense"]){
    const price={validity:{valid:false}};
    const form={kind:{value},memo:{},price,reference:{}};
    assert.equal(directSlipStep(key,"memo",form),"price");
    for(const flag of ["disabled","readOnly","hidden"])
      assert.equal(directSlipStep(key,"memo",{...form,price:{...price,[flag]:true}}),"reference");
    assert.equal(directSlipStep(key,"memo",{...form,price:{validity:{valid:true}}}),"reference");
  }
  assert.equal(directSlipStep(key,"reference",{...sale,separateReason:{disabled:true}}),"review");
  assert.equal(directSlipStep(key,"reference",{...sale,separateReason:{required:true}}),"separateReason");
  assert.equal(directSlipStep(key,"separateReason",sale),"review");
  assert.equal(directSlipStep(key,"memo",{...sale,slipCategory:{}}),"slipCategory");
  assert.equal(directSlipStep(key,"memo",{...sale,slipCategory:{hidden:true},paymentMethod:{disabled:true}}),"reference");
  for(const name of ["slipNote","date","book","kind","sku","paymentMethod","manualStock","returnMode",""])
    assert.equal(directSlipStep(key,name,sale),undefined);
  for(const guard of ["repeat","isComposing","defaultPrevented","altKey","metaKey","ctrlKey","shiftKey"])
    assert.equal(directSlipStep({...key,[guard]:true},"qty",sale),undefined);
  assert.equal(directSlipStep({...key,keyCode:229},"memo",cash),undefined);
  assert.equal(directSlipStep({key:"Tab"},"reference",sale),undefined);
  console.log("PASS full entry Enter follows amounts then description, skips locked fields and reviews without saving");
  for(const [form,order] of [[sale,"date party memo qty price tax paymentMethod"],[cash,"date book memo price reference"],
    [ret,"date memo qty tax reference"]]){
    const names=order.split(" ");
    for(const [index,name] of names.entries()){
      if(!["date","memo","qty","price","tax"].includes(name))continue;
      assert.equal(quickSlipStep(key,name,form),names[index+1]);
    }
    assert.equal(quickSlipStep(key,"reference",form),"review");
    assert.equal(quickSlipStep(key,"kind",form),undefined);
  }
  assert.equal(quickSlipStep(key,"tax",{...ret,returnMode:{}}),"returnMode");
  {
    const manual={...ret,manualStock:{name:"manualStock",value:""}};
    const paid={...manual,returnMode:{value:"carry"}};
    for(const [step,start] of [[quickSlipStep,"tax"],[directSlipStep,"memo"]]){
      assert.equal(step(key,start,manual),"manualStock");
      assert.equal(step(key,start,paid),"returnMode");
      assert.equal(step(key,"returnMode",paid),"manualStock");
      assert.equal(step(key,"returnMode",{...paid,returnMode:{value:""}}),undefined);
      assert.equal(step(key,"manualStock",manual),"reference");
      assert.equal(step({...key,altKey:true},"manualStock",manual),undefined);
      assert.equal(step(key,start,{...manual,manualStock:{disabled:true}}),"reference");
      assert.equal(step(key,"manualStock",{...sale,manualStock:{}}),undefined);
    }
    assert.equal(slipArrow({key:"ArrowRight",target:ret.tax},manual,{quick:true}),"manualStock");
    const reference={name:"reference",selectionStart:0,selectionEnd:0,value:""};
    assert.equal(slipArrow({key:"ArrowLeft",target:reference},{...manual,reference},{quick:true}),"manualStock");
    console.log("PASS manual returns review stock before reference, keeping settlement and linked paths separate");
    const slipCategory={value:"memo"};
    for(const step of [quickSlipStep,directSlipStep]){
      assert.equal(step(key,"slipCategory",{...paid,slipCategory}),"returnMode");
      assert.equal(step(key,"slipCategory",{...manual,slipCategory}),"manualStock");
      assert.equal(step(key,"slipCategory",{...ret,slipCategory}),"reference");
      assert.equal(step(key,"slipCategory",{...sale,slipCategory}),undefined);
      assert.equal(step(key,"slipCategory",{...manual,slipCategory:{value:""}}),undefined);
      assert.equal(step({...key,isComposing:true},"slipCategory",{...manual,slipCategory}),undefined);
    }
    console.log("PASS selected return category Enter respects payment and warehouse choices");
  }
  {
    const form={...ret,returnMode:{disabled:true},qty:{value:"2",validity:{valid:false}}};
    const dated={...form,date:{validity:{valid:false}}};
    assert.ok(needsSlipDateReview("memo",dated,true));
    assert.ok(!needsSlipDateReview("memo",dated,false));
    assert.equal(directSlipStep(key,"memo",form),"qty");
    const invalidTax={...form,qty:{value:"1"},price:{readOnly:true,validity:{valid:false}},tax:{validity:{valid:false}}};
    assert.equal(directSlipStep(key,"memo",invalidTax),"tax");
    assert.equal(directSlipStep({...key,isComposing:true},"memo",invalidTax),undefined);
    for(const step of [directSlipStep,quickSlipStep])assert.equal(step(key,"tax",form),"qty");
    assert.equal(slipArrow({key:"ArrowRight",target:form.tax},form,{quick:true}),"qty");
    form.qty={value:"1"};
    assert.equal(directSlipStep(key,"tax",form),"memo");
    assert.equal(directSlipStep(key,"memo",form),"reference");
    form.returnMode.disabled=false;
    assert.equal(directSlipStep(key,"memo",form),"returnMode");
    console.log("PASS returns revisit invalid quantity before tax and respect refund choice");
  }
  assert.equal(quickSlipStep(key,"memo",{...sale,qty:{readOnly:true}}),"price");
  assert.equal(quickSlipStep(key,"price",{...cash,slipCategory:{}}),"slipCategory");
  for(const step of [quickSlipStep,directSlipStep])for(const value of ["income","expense"]){
    const form={...cash,kind:{value},book:{value:"cash1"},slipCategory:{value:"memo"}};
    assert.equal(step(key,"slipCategory",form),"reference");
    for(const patch of [{kind:{value:"receipt"}},{kind:{value:"payment"}},{book:{value:""}},
      {slipCategory:{value:""}},{slipCategory:{value:"memo",disabled:true}},{reference:{readOnly:true}}])
      assert.equal(step(key,"slipCategory",{...form,...patch}),undefined);
    for(const flag of ["repeat","altKey","isComposing","ctrlKey","shiftKey"])
      assert.equal(step({...key,[flag]:true},"slipCategory",form),undefined);
  }
  console.log("PASS cash category Enter advances to reference without changing linked settlements");
  for(const value of ["receipt","payment"]){
    const form={...cash,kind:{value},book:{value:"cash1"},slipCategory:{value:"memo"}};
    assert.equal(quickSlipStep(key,"book",form,true),"memo");
    const pinned={...form,memo:{value:"고정 적요",readOnly:true}};
    assert.equal(quickSlipStep(key,"book",pinned,true),"price");
    assert.equal(quickSlipStep(key,"book",{...pinned,price:{disabled:true}},true),undefined);
    assert.equal(quickSlipStep(key,"book",{...pinned,book:{value:""}},true),undefined);
    assert.equal(quickSlipStep(key,"slipCategory",form,true),"reference");
    assert.equal(quickSlipStep(key,"book",form),undefined);
    assert.equal(quickSlipStep(key,"book",{...form,book:{value:""}},true),undefined);
    assert.equal(voucherSettlementStep(key,"reference",form),"memo");
    assert.equal(voucherSettlementStep(key,"reference",pinned),"slipCategory");
    assert.equal(voucherSettlementStep(key,"reference",{...pinned,slipCategory:null}),"price");
    assert.equal(voucherSettlementStep(key,"reference",{memo:pinned.memo}),"review");
    assert.equal(voucherSettlementStep(key,"memo",form),"slipCategory");
    assert.equal(voucherSettlementStep(key,"slipCategory",form),"price");
    assert.equal(voucherSettlementStep(key,"memo",{...form,slipCategory:null}),"price");
    for(const step of [quickSlipStep,voucherSettlementStep]){
      assert.equal(step(key,"slipCategory",{...form,slipCategory:{value:""}},true),undefined);
      for(const flag of ["repeat","altKey","isComposing","ctrlKey","shiftKey"])
        assert.equal(step({...key,[flag]:true},"slipCategory",form,true),undefined);
    }
  }
  console.log("PASS linked receipts and payments follow quick and full field order without saving");
  for(const skip of [{hidden:true},{disabled:true},{readOnly:true}]){
    assert.equal(quickSlipStep(key,"price",{...cash,slipCategory:skip}),"reference");
    assert.equal(quickSlipStep(key,"tax",{...sale,slipCategory:skip}),"paymentMethod");
  }
  console.log("PASS quick amounts skip unavailable category fields before payment or reference");
  const paid={...sale,planBook:{value:"cash1"}};
  const missing={...sale,qty:{value:"2"},price:{value:"0"}};
  assert.equal(quickSlipStep(key,"tax",missing),"price");
  const newLine={party:{disabled:true},sku:{required:true,value:""},memo:{}};
  assert.equal(quickSlipStep(key,"date",newLine),"sku");
  assert.equal(quickSlipStep(key,"date",{...newLine,party:{}}),"party");
  assert.equal(quickSlipStep(key,"date",{...newLine,movement:{}}),"movement");
  for(const override of [{value:"PAN"},{hidden:true},{disabled:true},{readOnly:true},{required:false}]){
    assert.equal(quickSlipStep(key,"date",{...newLine,sku:{...newLine.sku,...override}}),"memo");
  }
  assert.equal(quickSlipStep(key,"tax",{...missing,qty:{value:""}}),"qty");
  assert.equal(quickSlipStep(key,"tax",{...missing,price:{value:"1"}}),"paymentMethod");
  assert.equal(slipArrow({key:"ArrowRight",target:missing.tax},missing,{quick:true}),"price");
  assert.equal(directSlipStep(key,"tax",missing),"memo");
  for(const value of ["sale","purchase"]){
    const invalid={value:"-1",validity:{valid:false}};
    const full={...sale,kind:{value},qty:invalid,price:invalid};
    assert.equal(directSlipStep(key,"price",full),"qty");
    assert.equal(directSlipStep(key,"tax",full),"qty");
    assert.equal(directSlipStep(key,"memo",full),"qty");
    assert.equal(directSlipStep(key,"memo",{...full,qty:{readOnly:true}}),"price");
    assert.equal(directSlipStep(key,"memo",{...full,qty:{},price:{},tax:invalid}),"tax");
    for(const attr of ["hidden","disabled","readOnly"]){
      const qty={...invalid,[attr]:true};
      assert.equal(directSlipStep(key,"tax",{...full,qty}),"price");
      assert.equal(directSlipStep(key,"tax",{...full,qty,price:qty}),"memo");
    }
    assert.equal(directSlipStep({...key,isComposing:true},"tax",full),undefined);
  }
  console.log("PASS full trade Enter reviews skipped invalid quantities and prices");
  assert.equal(quickSlipStep(key,"planBook",paid),"reference");
  const skipped={...paid,qty:{value:""},price:{value:"0"},tax:{value:""}};
  assert.equal(quickSlipStep(key,"planBook",skipped),"qty");
  skipped.qty.value="1";
  assert.equal(quickSlipStep(key,"planBook",skipped),"price");
  skipped.price.value="150";
  assert.equal(quickSlipStep(key,"planBook",skipped),"tax");
  skipped.tax.value="0";
  assert.equal(quickSlipStep(key,"planBook",skipped),"reference");
  skipped.price.validity={valid:false};
  assert.equal(quickSlipStep(key,"planBook",skipped),"price");
  assert.equal(directSlipStep(key,"planBook",skipped),"reference");
  assert.equal(quickSlipStep(key,"planBook",{...skipped,planBook:{value:""}}),undefined);
  console.log("PASS quick payment book checks skipped amounts in order without changing ordinary slips");
  for(const value of ["sale","purchase"])for(const method of ["cash","bank"]){
    const trade={...paid,kind:{value},paymentMethod:{value:method},qty:{value:"2"},price:{value:"1100"},tax:{value:"0"}};
    const advance=(fields)=>quickSlipStep(key,"paymentMethod",fields);
    for(const planBook of [{value:""},{value:"B"}]){
      const row={...trade,planBook};
      assert.equal(advance(row),"planBook");
      for(const name of ["qty","price","tax"]){
        const empty={...row,[name]:{value:""}};
        assert.equal(advance(empty),name);
        assert.equal(advance({...row,[name]:{value:"1.5",validity:{valid:false}}}),name);
        assert.equal(directSlipStep(key,"paymentMethod",empty),"planBook");
        assert.equal(advance({...empty,paymentMethod:{value:"credit"}}),"reference");
        for(const flag of ["disabled","readOnly","hidden"])
          assert.equal(advance({...row,[name]:{value:"",[flag]:true}}),"planBook");
      }
      const missing={...row,qty:{value:"000"},price:{value:"0"},tax:{value:""}};
      assert.equal(advance(missing),"qty");
      assert.equal(advance({...missing,qty:row.qty}),"price");
      assert.equal(advance({...missing,planBook:{disabled:true}}),undefined);
    }
  }
  console.log("PASS quick cash and bank plans check amounts before entering the payment book");
  for(const value of ["sale","purchase"])for(const method of ["cash","bank"]){
    const form={kind:{value},paymentMethod:{value:method},planBook:{value:""},
      qty:{value:"1"},price:{value:"2961"},tax:{value:"0"}};
    assert.equal(quickBookAmountReview(form),undefined);
    for(const name of ["qty","price","tax"]){
      for(const bad of [{value:""},{value:"1.5",validity:{valid:false}}]){
        assert.equal(quickBookAmountReview({...form,[name]:bad}),name);
        for(const ignored of ["hidden","readOnly","disabled"])
          assert.equal(quickBookAmountReview({...form,[name]:{...bad,[ignored]:true}}),undefined);
      }
    }
    const missing={...form,qty:{value:"0"},price:{value:"000"},tax:{value:""}};
    assert.equal(quickBookAmountReview(missing),"qty");
    assert.equal(quickBookAmountReview({...missing,qty:form.qty}),"price");
    for(const patch of [{planBook:{value:"a"}},{planBook:{disabled:true}},{planBook:{hidden:true}},
      {paymentMethod:{value:"credit"}},{paymentMethod:{value:method,disabled:true}},{kind:{value:"receipt"}}])
      assert.equal(quickBookAmountReview({...missing,...patch}),undefined);
  }
  console.log("PASS blank quick payment book Enter reviews skipped amounts before opening the selector");
  assert.equal(quickSlipStep(key,"planBook",{...sale,planBook:{value:""}}),undefined);
  assert.equal(quickSlipStep(key,"planBook",{...sale,planBook:{value:"cash1",disabled:true}}),undefined);
  assert.equal(directSlipStep(key,"planBook",paid),"reference");
  for(const planBook of [{value:""},{value:"cash1",disabled:true}])
    assert.equal(directSlipStep(key,"planBook",{...sale,planBook}),undefined);
  for(const flag of ["repeat","isComposing","defaultPrevented","ctrlKey","altKey","shiftKey","metaKey"])
    assert.equal(directSlipStep({...key,[flag]:true},"planBook",paid),undefined);
  assert.equal(directSlipStep(key,"planBook",{...paid,reference:{disabled:true}}),undefined);
  console.log("PASS payment book Enter follows a selected book only in full and quick slips");
  assert.equal(quickSlipStep({...key,repeat:true},"planBook",paid),undefined);
  assert.equal(quickSlipStep({...key,ctrlKey:true},"planBook",paid),undefined);
  assert.equal(quickSlipStep(key,"paymentMethod",paid),undefined);
  for(const step of [quickSlipStep,directSlipStep])for(const value of ["sale","purchase"]){
    const form={...paid,kind:{value},slipCategory:{value:"memo"},paymentMethod:{value:"cash"}};
    const warehouse={...form,manualStock:{value:"w1"}};
    assert.equal(step(key,"manualStock",warehouse),"reference");
    assert.equal(step(key,"manualStock",{...form,manualStock:{value:""}}),undefined);
    assert.equal(step(key,"manualStock",{...form,manualStock:{value:"w1",disabled:true}}),undefined);
    assert.equal(step({...key,altKey:true},"manualStock",warehouse),undefined);
    assert.equal(step(key,"slipCategory",form),"paymentMethod");
    assert.equal(step(key,"slipCategory",{...form,slipCategory:{value:""}}),undefined);
    assert.equal(step(key,"paymentMethod",form),"planBook");
    assert.equal(step(key,"paymentMethod",{...form,paymentMethod:{value:"credit"}}),"reference");
    assert.equal(step(key,"paymentMethod",{...form,planBook:{disabled:true}}),undefined);
    assert.equal(step(key,"paymentMethod",{...form,paymentMethod:{disabled:true,value:"credit"}}),undefined);
    assert.equal(step(key,"paymentMethod",{...form,kind:{value:"income"}}),undefined);
    for(const flag of ["altKey","isComposing","repeat","ctrlKey","shiftKey"])
      assert.equal(step({...key,[flag]:true},"paymentMethod",form),undefined);
  }
  console.log("PASS manual trade category and payment selection Enter keeps credit separate from paid books");
  for(const guard of ["ctrlKey","shiftKey","altKey","metaKey","isComposing","defaultPrevented","repeat"])
    assert.equal(quickSlipStep({...key,[guard]:true},"price",sale),undefined);
  assert.equal(quickSlipStep({key:"Tab"},"memo",sale),undefined);
  assert.equal(quickSlipStep({...key,keyCode:229},"memo",sale),undefined);
  console.log("PASS quick entry advances without implicit submit, skipping fixed quantities and linked return prices");
}
{
  const from="2026-01-01",to="2026-01-31";
  const party={id:"s",code:"S1",name:"가상",trade_side:"sale"};
  const buyer={...party,id:"b",code:"B1",trade_side:"purchase"};
  const first={author:3,id:"one",serial:1,trade_date:to,state:"posted",kind:"sale",quick_entry:true,
    party_id:"s",party:"가상",party_code:"S1",sku_id:"A",price:2961,qty:7,tax:2073};
  const last={...first,id:"two",serial:2,trade_date:from,state:"draft",kind:"purchase",party_id:"b",party_code:"B1"};
  const recent=(entries,parties=[party,buyer],actor=3)=>recentQuickParty({actor,finance:{entries},parties});
  assert.deepEqual(recent([last,first]),{kind:"purchase",partyId:"b",code:"B1",name:"가상"});
  for(const change of [{author:2},{quick_entry:false},{state:"discarded"},{kind:"sale_return"},{reversal_id:"x"},
    {factor:-1},{credit_source_id:"c"},{receipt_group:"g"},{cost_type:"fee"},
    {target_id:"t"},{balju_line:"A-1"},{balju_link:"l"},{booking_batch:"m"},{movement_id:"m"},{bank_ref:"ref"}])
    assert.deepEqual(recent([first,{...last,...change}]),{kind:"sale",partyId:"s",code:"S1",name:"가상"});
  for(const change of [{id:"one"},{serial:1},{serial:null},{sku_id:""},{party_code:"S1"},{party:"다른 이름"},{party_id:"s"}])
    assert.equal(recent([first,{...last,...change}]),null);
  for(const list of [[party],[buyer,buyer],[buyer,{...buyer,id:"dup"}],[{...buyer,trade_side:null}]])
    assert.equal(recent([first,last],list),null);
  assert.equal(recent([first,last],[party,buyer],0),null);
  const initial={actor:3,finance:{entries:[first,last]},parties:[party,buyer]};
  const updated={...initial,finance:{entries:[first]}};
  assert.deepEqual(recentQuickParty(initial,updated),recent([first]));
  for(const delta of [{actor:4},{error:"조회 실패"},{printIssue:"다시 조회"},{parties:[buyer]},{finance:{entries:[]}}])
    assert.equal(recentQuickParty(initial,{...updated,...delta}),null);
  console.log("PASS journal quick entry offers only the current actor's verified last product party and side");
}
{
  const from="2026-01-01",to="2026-01-31";
  const sample={author:3,trade_date:from,quick_entry:true,state:"draft",serial:5,reference:"CP-123"};
  const posted={...sample,state:"posted",trade_date:to,serial:2};
  const canceled={...posted,serial:1,reversal_id:"x"};
  const entries=[posted,{...sample,author:4},{...sample,quick_entry:false},{...sample,quick_entry:undefined},
    {...sample,state:"discarded"},{...sample,trade_date:"2025-12-31"},{...sample,trade_date:"2026-02-01"},
    canceled,sample];
  const results=state=>quickHistoryRows(entries,3,from,to,state).map(r=>r.entry);
  assert.deepEqual(results(""),[sample,canceled,posted]);
  assert.deepEqual(results("reversed"),[canceled]);
  assert.deepEqual(results("posted"),[posted]);
  assert.deepEqual(results("draft"),[sample]);
  assert.deepEqual(quickHistoryRows(entries,3,to,from,""),[]);
  assert.deepEqual(quickHistoryRows(entries,null,from,to,""),[]);
  for(const trade_date of [undefined,null,"","2026-01-10 00:00","2026-01-00","2026-02-29"]){
    const invalid=[{...sample,trade_date}];
    assert.deepEqual(quickHistoryRows(invalid,3,from,"2026-03-01",""),[]);
    assert.deepEqual(quickHistoryRows(entries,3,from,trade_date,""),[]);
  }
  assert.deepEqual(quickHistoryRows(entries,3,from,from,"draft").map(r=>r.entry),[sample]);
  console.log("PASS quick history excludes invalid trade dates and can restore the exact entry day");
  console.log("PASS quick voucher history requires recorded origin and author, separates statuses and checks both dates");
}
{
  const day="2026-12-29";
  const a={id:"a",author:1,quick_entry:true,state:"draft",kind:"sale",party_id:"S",trade_date:day,
    reference:"R",voucher_ref:"V",manual_group:"a",voucher_line:1,voucher_count:2,gross:3260,tax:299};
  const b={...a,id:"b",voucher_line:2,gross:6590,tax:604};
  const back={...a,id:"r",state:"posted",kind:"sale_return",manual_group:null,voucher_ref:null,gross:6514,tax:592};
  const voided={...back,id:"v",reversal_id:"void",gross:9771,tax:888};
  const summary=(entries,state="")=>quickHistoryTotals(quickHistoryRows(entries,1,day,"2026-12-30",state));
  const rows=[a,b,back,voided,{...b,author:2},{...a,state:"discarded"}];
  const {count,totals}=summary(rows);
  assert.equal(count,3);
  assert.deepEqual(totals.get("draft"),{vouchers:1,lines:2,gross:9850n,tax:903n});
  assert.deepEqual(totals.get("posted"),{vouchers:1,lines:1,gross:-6514n,tax:-592n});
  assert.deepEqual(totals.get("reversed"),{vouchers:1,lines:1,gross:-9771n,tax:-888n});
  assert.equal(summary(rows,"draft").count,1);
  const visible=quickHistoryRows([a,{...b,quick_entry:false}],1,day,day,"draft");
  assert.equal(journalPartialNote(visible),"묶음 전표 1건은 일부 품목만 출력");
  assert.deepEqual(quickHistoryTotals(visible).totals.get("draft"),{vouchers:1,lines:1,gross:3260n,tax:299n});
  for(const change of [{manual_group:"b"},{voucher_ref:null},{party_id:"T"},{trade_date:"2026-12-30"},
      {kind:"purchase"},{state:"posted"}])assert.equal(summary([a,{...b,...change}]).count,2);
  const standalone=[a,b].map(e=>({...e,manual_group:null,voucher_ref:null,balju_order:"SO",balju_line:e.id}));
  assert.equal(summary(standalone).count,2);
  assert.equal(summary(standalone.map(e=>({...e,kind:"receipt",settlement_group:"pay"}))).count,1);
  assert.deepEqual(summary([]),{count:0,totals:new Map()});
  console.log("PASS quick history separates voucher counts from line amounts by status and trade date");
}
{
  const gross="9007199254740993";
  for(const kind of ["sale_return","purchase_return"]){
    const original=Object.freeze({kind,gross,tax:30});
    const expected={gross:-9007199254740993n,tax:-30n};
    assert.deepEqual(quickHistoryAmounts(original),expected);
    assert.deepEqual(quickHistoryAmounts({...original,reversal_id:"r"}),expected);
    assert.deepEqual(quickHistoryAmounts({kind,...expected}),expected);
    assert.deepEqual(quickHistoryAmounts({kind,gross:600}),{gross:-600n,tax:0n});
  }
  for(const kind of ["sale","purchase","income","expense","receipt","payment"])
    assert.deepEqual(quickHistoryAmounts({kind,gross:500,tax:50}),{gross:500n,tax:50n});
  console.log("PASS quick voucher history signs returns once and preserves original signs in canceled history");
}
{
  const columns=["구분","전표번호","적요","금액","세액","합계"];
  const row=reportRow(["반입","00042","<반품> 500원",-1000n,-100n,-1100n],columns,"sale_return");
  assert.match(row,/data-trade-tone="return">반입</);
  assert.match(row,/data-label="전표번호">00042</);
  assert.match(row,/data-label="적요">&lt;반품&gt; 500원</);
  assert.equal(row.match(/data-amount="negative"/g).length,3);
  assert.match(row,/data-label="금액" data-amount="negative">-1,000</);
  const incoming=reportRow(["입금","1","1000",1000n,0n,1000n],columns,"income");
  assert.match(incoming,/data-trade-tone="income">입금</);
  assert.match(incoming,/data-label="세액" data-amount="zero">0</);
  assert.equal(incoming.match(/data-amount="positive"/g).length,2);
  assert.doesNotMatch(reportRow(["매출",""],["구분","금액"]),/data-trade-tone|data-amount/);
}
{
  const titles=["품목코드","전용 별칭","기준수량","기준단가","실재고","판매가능"];
  const row=reportRow(["001","-1,000","12","987,654,321,090","-12,450",-5n],titles);
  assert.match(row,/data-label="기준단가" data-amount="positive">987,654,321,090</);
  assert.equal(row.match(/data-amount=/g).length,1);
  assert.equal(row.match(/data-negative-stock/g).length,2);
  assert.match(row,/data-label="실재고" data-negative-stock>-12,450</);
  assert.match(reportRow(["0"],["기준단가"]),/data-amount="zero">0</);
  assert.doesNotMatch(reportRow(["—","0","본창고 · 구성 가능 1세트"],titles.slice(3)),/data-negative-stock|data-amount/);
  console.log("PASS private item preview distinguishes monetary prices from negative stock and numeric aliases");
  console.log("PASS quick history keeps the trade kind independent of three signed amount columns and plain references");
}
{
  const a="2026-06-01",b="2026-07-15";
  assert.deepEqual(cashDateLimit(),{min:"",reason:""});
  assert.deepEqual(cashDateLimit(a,a,"반품일",b),{min:b,reason:"이전 환불·차감 취소일"});
  assert.deepEqual(cashDateLimit("",a,"후속 전표 거래일",b),{min:b,reason:"이전 환불·차감 취소일"});
  assert.deepEqual(cashDateLimit(b,a,"반품일",a),{min:b,reason:"장부 기초 기준일"});
  assert.deepEqual(cashDateLimit("",b,"후속 전표 거래일",a),{min:b,reason:"후속 전표 거래일"});
  assert.deepEqual(cashDateLimit(a),{min:a,reason:"장부 기초 기준일"});
  assert.deepEqual(cashDateLimit(a,b),{min:b,reason:"원거래일"});
  assert.deepEqual(cashDateLimit(b,a),{min:b,reason:"장부 기초 기준일"});
  assert.deepEqual(cashDateLimit(undefined,b),{min:b,reason:"원거래일"});
  assert.deepEqual(cashDateLimit(b,b),{min:b,reason:"장부 기초 기준일과 원거래일"});
  console.log("PASS cash date validation uses the later of the book opening and the original transaction");
}
{
  for(const key of ["2","x","매"])assert.equal(manualKindKey({key}),"choose");
  assert.equal(manualKindKey({key:"Delete"}),"keep");
  for(const choices of [["sale","purchase"],["expense","income"]]){
    const enter={key:"Enter"},blank={value:""};
    assert.equal(manualKindKey(enter,choices,blank),"lookup");
    for(const book of [{value:"selected"},{hidden:true},{disabled:true},null])
      assert.equal(manualKindKey(enter,choices,book),undefined);
    for(const flag of ["repeat","ctrlKey","shiftKey","altKey","metaKey","isComposing","defaultPrevented"])
      assert.equal(manualKindKey({...enter,[flag]:true},choices,blank),undefined);
    assert.equal(manualKindKey({...enter,keyCode:229},choices,blank),undefined);
  }
  for(const key of ["Enter","Tab","Escape","Alt","ArrowDown","F12","Backspace"])
    assert.equal(manualKindKey({key}),undefined);
  for(const key of ["a","3","Delete"]){
    for(const flag of ["defaultPrevented","isComposing","ctrlKey","altKey","metaKey","shiftKey","repeat"])
      assert.equal(manualKindKey({key,[flag]:true}),undefined);
    assert.equal(manualKindKey({key,keyCode:229}),undefined);
  }
  console.log("PASS manual transaction kind opens a choice on printable input and preserves keyboard controls");
}
{
  const cash=["income","expense"],trade=["sale","purchase"];
  for(const [key,kind] of Object.entries({1:"expense",2:"income",3:"purchase",4:"sale"})){
    const allowed=cash.includes(kind)?cash:trade;
    assert.equal(manualKindKey({key},allowed),kind);
    assert.equal(manualKindKey({key},allowed===cash?trade:cash),"choose");
    for(const flag of ["defaultPrevented","isComposing","ctrlKey","altKey","metaKey","shiftKey","repeat"])
      assert.equal(manualKindKey({key,[flag]:true},allowed),undefined);
  }
  for(const key of ["5","6","7","0","ㄱ"])assert.equal(manualKindKey({key},trade),"choose");
  console.log("PASS quick voucher editor digits only select available directions, never switch into a linked return");
  for(const value of trade){
    const target={name:"kind",value,dataset:{movementEntry:"true"}},blank={value:""};
    assert.equal(manualKindKey({key:"Enter",target},trade,blank),undefined);
    assert.equal(directSlipStep({key:"Enter",target},"kind",{kind:target,party:blank}),"party");
    assert.equal(manualKindKey({key:"F8",target},trade,blank),undefined);
    assert.equal(manualKindKey({key:"3",target},trade,blank),"purchase");
    assert.equal(manualKindKey({key:"4",target},trade,blank),"sale");
    const event={key:"F8",target:{name:"kind",value}};
    assert.equal(manualKindKey(event,trade,null,true),value==="sale"?"purchase":"sale");
    assert.equal(manualKindKey(event,trade),undefined);
    for(const choices of [[value],cash,["sale_return","purchase_return"]])
      assert.equal(manualKindKey(event,choices,null,true),undefined);
    for(const name of ["sku","qty","price","tax","party","memo"])
      assert.equal(manualKindKey({...event,target:{name,value}},trade,null,true),undefined);
    for(const flag of ["defaultPrevented","isComposing","ctrlKey","altKey","metaKey","shiftKey","repeat"])
      assert.equal(manualKindKey({...event,[flag]:true},trade,null,true),undefined);
  }
  console.log("PASS stock trade direction uses digits while Enter reviews even a blank partner");
  console.log("PASS only F9 product direction accepts F8 toggling between available sale and purchase");
}
{
  const sale={id:"s1",party_id:"s",kind:"sale",trade_date:"2026-10-03",reference:"S1",state:"posted",
    remaining:8800,balju_order:"QA-282",balju_line:"123456",sku_id:"pan",party:"한곳"};
  const party={...sale,id:"p1",kind:"purchase",reference:"P1",party_id:"p",remaining:14000};
  const all=[sale,party,{...sale,id:"closed",remaining:0},{...sale,id:"void",reversal_id:"c"},
    {...sale,id:"next",trade_date:"2026-10-05"},{...sale,id:"other",party_id:"s2"},
    {...sale,id:"draft",state:"draft"},{...sale,id:"reserved"},
    {kind:"receipt",target_id:"reserved",gross:8800,state:"draft",bank_ref:"test"},
    {kind:"receipt",target_id:"s1",gross:2200,state:"draft",bank_ref:"test"},
    {kind:"sale_return",target_id:"s1",gross:3300,credit_amount:1100,state:"draft"},
    {kind:"receipt",target_id:"s1",gross:2200,state:"discarded"},
    {kind:"payment",target_id:"p1",gross:500,state:"draft"}];
  const candidates=(kind,scope)=>quickSettlementRows(all,kind,"2026-10-04",scope);
  const review=(kind,scope,day="2026-10-04")=>quickSettlementReview(all,kind,day,scope);
  const excluded=(id,scope="s")=>!!quickSettlementReview(all,"receipt","2026-10-04",scope,id).previousReserved;
  assert.equal(excluded("reserved"),true);
  assert.equal(excluded("reserved","s2"),false);
  for(const id of ["s1","closed","void","next"])assert.equal(excluded(id),false);
  assert.equal(review("receipt","s").reason,"선택일 이후 거래 1건 제외 · 초안에 잔액이 모두 배정된 거래 1건 제외");
  assert.equal(review("receipt","s","2026-10-01").reason,"선택일 이후 거래 3건 제외");
  assert.equal(review("receipt","s2").reason,"");
  assert.equal(review("payment","s").reason,"");
  assert.equal(review("payment","p","2026-10-01").reason,"선택일 이후 거래 1건 제외");
  assert.deepEqual(candidates("receipt","s").map(e=>[e.id,e.free,e.draft,e.balju_order,e.balju_line]),
    [["s1",4400n,4400n,"QA-282","123456"]]);
  assert.deepEqual(candidates("payment").map(e=>[e.id,e.free]),[["p1",13500n]]);
  assert.deepEqual(candidates("payment","s"),[]);
  assert.deepEqual(candidates("receipt","p"),[]);
  assert.equal(candidates("receipt").length,2);
  assert.deepEqual(candidates("expense"),[]);
  assert.deepEqual(candidates("sale"),[]);
  assert.equal(sale.remaining,8800);
  const basis={...candidates("receipt","s")[0],gross:12100};
  const paid={target_id:"s1",state:"posted",kind:"receipt",gross:1100};
  const back={...paid,kind:"sale_return",gross:3300,credit_amount:1100};
  const children=[...all,paid,back,{...paid,reversal_id:"void"},{...paid,target_id:"s2"}];
  const result=settlementBreakdown(basis,children);
  const draft={...paid,state:"draft",party_id:"s",reference:"RC1",book_id:"b",trade_date:"2026-12-26"};
  const partial={...back,state:"draft",party_id:"s",reference:"RET1"};
  const details=[draft,partial,paid,{...draft,party_id:"other"},{...draft,reversal_id:"void"},
    {...draft,target_id:"s2"},{...draft,kind:"payment"},{...partial,credit_amount:3300}];
  const read=draft=>settlementDraftLines({...basis,party_id:"s",draft},details,[{id:"b",name:"본사"}]);
  assert.deepEqual(read(3300n),["2026-12-26 · 수금 · RC1 · 본사 · 미결 차감 1,100원","반입 (매출 반품) · RET1 · 미결 차감 2,200원"]);
  assert.deepEqual(read(3400n),[]);
  console.log("PASS settlement draft detail reconciles only the target party and net allocation");
  for(const [kind,cost_type,title] of [["sale","shipping","택배비 감액"],["purchase","fee","수수료 감액"]]){
    const base={kind,cost_type,id:"original",state:"posted",reference:"ORIG",party_id:"c",trade_date:"2026-12-28",
      price:2961,quantity:1,tax:296,gross:3257,remaining:3257,draft:3257n};
    const entry={...base,id:"adjust",kind:kind+"_return",reference:"ADJ",cost_type:null,state:"draft",target_id:base.id};
    assert.ok(returnDraftHint(base,[entry].values(),3257n).startsWith(title+" 3,257원 · "));
    assert.deepEqual(settlementDraftLines(base,[entry],[]),["2026-12-28 · "+title+" · ADJ · 미결 차감 3,257원"]);
    assert.equal(settlementBreakdown(base,[entry]).text,"원전표 합계 3,257원 · 초안 제외 내역 "+title+" 3,257원");
    const done={...base,remaining:0,draft:0n},approved={...entry,state:"posted"};
    assert.equal(settlementBreakdown(done,[approved]).text,"원전표 합계 3,257원 · 확정 "+title+" 3,257원");
    assert.equal(voucherAppliedDetails([done],[approved]).get(base.id),title+" 3,257원");
    for(const change of [{target_id:"other"},{party_id:"other"},{tax:295},{quantity:2},{sku_id:"S"},{movement_id:"M"},{reversal_id:"REV"}]){
      assert.ok(returnDraftHint(base,[{...entry,...change}],3257n).startsWith("미확정 차감"));
      assert.deepEqual(settlementDraftLines(base,[{...entry,...change}],[]),[]);
    }
  }
  console.log("PASS pending and applied charge credits show amounts without a merchandise return label");
  const plain="반입 확정 2 · 공급가액 1,000원 · 잔여 세액 0원 · 잔여 합계 1,000원";
  const display=originalMoneyHTML(plain);
  assert.equal(display.replace(/<[^>]+>/g,""),plain);
  assert.equal(display.match(/data-amount=/g).length,3);
  assert.match(display,/data-amount="zero">0원/);
  assert.match(display,/<strong data-original-total>잔여 합계 <span data-amount="positive">1,000원/);
  assert.match(originalMoneyHTML("차이 -2,000원"),/data-amount="negative">-2,000원/);
  const html=settlementDraftLines({...basis,party_id:"s",draft:3300n},details,[{id:"b",name:"<b>999원</b>"}],true);
  assert.ok(html.some(line=>line.includes("&lt;b&gt;999원&lt;/b&gt;")));
  assert.ok(html.every(line=>line.match(/data-amount=/g)?.length===1));
  const original={...basis,party_id:"s",draft:1100n};
  const before=settlementHistoryHTML(original,[draft,back,paid],[]);
  const after=settlementHistoryHTML(original,[{...draft,reference:"R2",gross:500},
    {...draft,reference:"R3",gross:600},{...paid,gross:3300}],[{id:"b",name:"<b>999원</b>"}],true);
  assert.match(before,/확정 반입 .*제외된 초안 1건 확인/s);
  assert.match(after,/확정 수금 .*data-settlement-drafts open.*제외된 초안 2건 확인.*R2.*500원.*R3.*600원/s);
  assert.doesNotMatch(after,/RC1|확정 반입|<b>999원/);
  assert.doesNotMatch(settlementHistoryHTML(original,[],[],true),/data-settlement-drafts/);
  console.log("PASS refreshed settlement history keeps equal totals distinct by source and draft");
  console.log("PASS original voucher amounts preserve quantities and keep draft book names as text");
  assert.equal(returnDraftHint(basis,children,4400n),"수금 2,200원 / 반입 (매출 반품) 2,200원 · 기존 초안 제외 후 수금 가능 4,400원");
  assert.equal(returnDraftHint(basis,children,0n),"");
  assert.match(returnDraftHint(basis,children,9000n),/초안이 미결액을 200원 초과/);
  assert.equal(result.text,"원전표 합계 12,100원 · 확정 수금 1,100원 · 확정 반입 (매출 반품) 2,200원 · 초안 제외 내역 수금 2,200원 / 반입 (매출 반품) 2,200원");
  for(const term of ["1100","2,200원","4400","3,300원"])assert.ok(result.terms.includes(term));
  assert.ok(!settlementBreakdown({...basis,draft:4500n},children).text.includes("초안 제외 내역"));
  assert.equal(settlementBasis(basis,[paid]),"원전표 합계 12,100원 · 확정 차감 합계 3,300원");
  assert.equal(settlementBasis({...basis,voucher_ref:"V1",voucher_line:2,voucher_count:3},[paid]),
    "원전표 선택 행 합계 12,100원 · 확정 차감 합계 3,300원");
  assert.equal(settlementBasis({...party,gross:16000},[{...paid,target_id:"p1",kind:"payment",gross:2000}]),
    "원전표 합계 16,000원 · 확정 지급 2,000원");
  assert.equal(basis.free,4400n);
  assert.deepEqual(originalAmountTerms(basis.gross,basis.remaining,basis.free),
    ["12100","12,100원","8800","8,800원","4400","4,400원"]);
  console.log("PASS settlement basis separates posted allocations, reversals and unassigned return credits from drafts");
  console.log("PASS quick settlement separates supplier and customer, pending bank drafts, returns, cancellations and trade date");
}
{
  const list={scrollTop:0,clientTop:1,clientHeight:100,getBoundingClientRect:()=>({top:45}),
    querySelector(){return this.children.find(row=>row.current)||null;}};
  list.children=[0,40,80,120,160].map((offset,i)=>({
    getBoundingClientRect:()=>({top:46+offset-list.scrollTop,height:i===4?135:40}),
    removeAttribute(key){assert.equal(key,"aria-current");this.current=false;},
    setAttribute(key,v){assert.equal(key,"aria-current");this.current=v==="true";}
  }));
  for(const [number,scroll] of [[1,0],[4,60],[3,60],[2,40],[5,160],[1,0],[3,20],[0,0]]){
    revealQuickDescription(list,number);
    assert.equal(list.scrollTop,scroll);
    assert.deepEqual(list.children.filter(row=>row.current),number?[list.children[number-1]]:[]);
  }
  revealQuickDescription(list,5,list.children[0]);
  assert.equal(list.scrollTop,0);
  assert.equal(list.children[4].current,true);
  revealQuickDescription(list,5);
  assert.equal(list.scrollTop,160);
  console.log("PASS numbered cash descriptions keep the selected row visible, align tall rows and reset on free text");
}
{
  assert.equal(quickFavoriteEnter({key:"Enter"},true),"amount");
  assert.equal(quickFavoriteEnter({key:"Enter"},false),undefined);
  for(const key of ["Insert","Tab","Escape","Process"])assert.equal(quickFavoriteEnter({key},true),undefined);
  for(const fastNumber of [true,false]){
    for(const guard of ["defaultPrevented","repeat","isComposing","altKey","shiftKey","metaKey","ctrlKey"])
      assert.equal(quickFavoriteEnter({key:"Enter",[guard]:true},fastNumber),"block");
    assert.equal(quickFavoriteEnter({key:"Enter",keyCode:229},fastNumber),"block");
    assert.equal(quickFavoriteEnter({key:"Enter",getModifierState:mod=>mod==="AltGraph"},fastNumber),"block");
  }
  console.log("PASS favorite number Enter advances to amount without submitting and blocks repeats, composition and modifiers");
}
{
  assert.equal(quickEntryKey({key:"Insert"},false),"day");
  assert.equal(quickEntryKey({key:"Enter"},true),"kinds");
  assert.equal(quickEntryKey({key:"Enter"},false),undefined);
  for(const key of ["Insert","Enter"]){
    for(const guard of ["defaultPrevented","repeat","isComposing","altKey","shiftKey","metaKey","ctrlKey"])
      assert.equal(quickEntryKey({key,[guard]:true},true),undefined);
    assert.equal(quickEntryKey({key,keyCode:229},true),undefined);
    assert.equal(quickEntryKey({key,getModifierState:mod=>mod==="AltGraph"},true),undefined);
  }
  for(const key of ["Tab","End","Escape","1","5","F2","Delete"])
    assert.equal(quickEntryKey({key},true),undefined);
  console.log("PASS quick entry Insert and day navigation leave IME and other keyboard actions alone");
}
{
  assert.deepEqual(quickCashEntry("12,340"),{price:12340});
  assert.deepEqual(quickCashEntry(" 12,340 / 포장용 테이프 2개 "),{price:12340,memo:"포장용 테이프 2개"});
  assert.equal(quickCashEntry("100/"+"나".repeat(160)).memo.length,160);
  for(const value of ["100/","100/  ","100/5","100/00","100/배송/반품","100/택배\n발송","100/심야+택시","100/공제+","100+","100+/기타",
    "100/?택시","100/"+"나".repeat(161),"0/교통비","-20/교통비","1e3/교통비","100.1/수수료","1,00/택배","/없는금액"]){
    const result=quickCashEntry(value);
    assert.ok(result.error,value);
    assert.equal(result.price,undefined);
  }
  console.log("PASS lightning entry accepts a new literal memo without silently applying tax or an unknown index");
}
{
  const library=[
    {kind:"expense",name:"Z",body:"포장/택배 + 부자재",retired:false},
    {kind:"expense",name:"A",body:"출장 교통비",retired:false},
    {kind:"expense",name:"B",body:"폐기",retired:true},
    {kind:"income",name:"A",body:"정기 입금",retired:false}
  ];
  const expenses=matchingDescriptions(library,"expense","");
  const shown={...expenses[0],template:"id1"};
  assert.equal(descriptionChanged(shown,{...shown,keywords:"다른 검색어"}),false);
  for(const change of [{kind:"income"},{template:"id2"},{name:"변경"},{body:"새 문구"},{retired:true}])
    assert.equal(descriptionChanged(shown,{...shown,...change}),true);
  assert.equal(descriptionChanged(shown,undefined),true);
  console.log("PASS numbered memos recheck the active template, side and text before expansion");
  const reader={actor:1,permissions:["erp_finance_view"]};
  const author={...reader,permissions:[...reader.permissions,"erp_finance_write"]};
  const lookup=(actor,rows=[shown])=>async()=>({...actor,finance:{slipDescriptions:rows}});
  assert.deepEqual(await checkDescriptions(reader,lookup(reader),true),{rows:[shown]});
  assert.deepEqual(await checkDescriptions(author,lookup(author,[])),{rows:[]});
  assert.match((await checkDescriptions(reader,lookup(reader))).error,/권한/);
  assert.match((await checkDescriptions(author,lookup(reader),true)).error,/권한/);
  for(const changed of [{...reader,actor:2},{...reader,permissions:[]}]){
    assert.match((await checkDescriptions(reader,lookup(changed),true)).error,/권한/);
  }
  for(const bad of [null,{...shown,keywords:42},{...shown,retired:null},{...shown,kind:"unknown"}]){
    assert.match((await checkDescriptions(author,lookup(author,[bad]))).error,/다시 시도/);
  }
  console.log("PASS description refresh checks the current reader, permissions and response before replacing rows");
  assert.equal(quickDescriptionChanged("7,100/01",expenses,[...expenses]),false);
  assert.equal(quickDescriptionChanged("7,100/1",expenses,[...expenses].reverse()),true);
  assert.equal(quickDescriptionChanged("7,100/2",expenses,expenses.slice(0,1)),true);
  for(const change of [{template:"new"},{name:"새 제목"},{body:"수정"}])
    assert.equal(quickDescriptionChanged("7100/1",expenses,[{...expenses[0],...change}]),true);
  for(const value of ["7100","7100/직접 입력"])assert.equal(quickDescriptionChanged(value,expenses,[]),false);
  assert.deepEqual(quickCashEntry("7,100/01",expenses),{price:7100,memo:"출장 교통비"});
  assert.deepEqual(quickCashEntry("7100/2",expenses),{price:7100,memo:"포장/택배 + 부자재"});
  assert.deepEqual(quickCashEntry("7100/1",matchingDescriptions(library,"income","")),{price:7100,memo:"정기 입금"});
  assert.deepEqual(quickCashEntry("7100/수기",expenses),{price:7100,memo:"수기"});
  for(const value of ["7100/0","7100/3","7100/2/1","7100+/2","7100/9999999999999999999"])
    assert.ok(quickCashEntry(value,expenses).error);
  assert.ok(quickCashEntry("7100/1",[library[2]]).error);
  console.log("PASS lightning memo numbers resolve against the displayed active cash descriptions only");
}
{
  const today="2026-03-31";
  assert.deepEqual(quickTradeDate(today),{year:2026,month:3,day:31,maxMonth:3,maxDay:31,date:today});
  assert.equal(quickTradeDate(today,2024,2).date,"2024-02-29");
  assert.equal(quickTradeDate(today,2025,2).date,"2025-02-28");
  assert.equal(quickTradeDate(today,2025,4,31).date,"2025-04-30");
  assert.equal(quickTradeDate(today,2025,2,17).date,"2025-02-17");
  assert.equal(quickTradeDate(today,2021,1,1).date,"2021-01-01");
  assert.equal(quickTradeDate(today,2020,12,31),null);
  assert.equal(quickTradeDate(today,2027,1,1),null);
  assert.equal(quickTradeDate(today,2025,13,1),null);
  assert.equal(quickTradeDate(today,2025,1,0),null);
  assert.equal(quickTradeDate("2025-02-29"),null);
  assert.deepEqual(quickTradeDate("2026-03-08",2026,12,31),
    {year:2026,month:3,day:8,maxMonth:3,maxDay:8,date:"2026-03-08"});
  assert.equal(quickTradeDate("2026-01-01",2025,12,31).date,"2025-12-31");
  console.log("PASS quick entry uses a separate calendar, respects leap days and never suggests a future day");
}
import {quickDateSelection,reselectDay} from "../static/erp/ledger.js";
{
  const today="2027-01-01",chosen="2026-12-31";
  assert.equal(reselectDay("credit",today,chosen,today),chosen);
  assert.equal(reselectDay("credit",undefined,chosen,today),undefined);
  assert.equal(reselectDay("settle",undefined,chosen,today),chosen);
  for(const invalid of ["","1900-01-01","2026-02-29","2027-01-02"])
    for(const op of ["settle","credit"])assert.equal(reselectDay(op,today,invalid,today),null);
  console.log("PASS return source reselection uses the edited F9 date and keeps direct returns source-specific");
}
{
  const today="2027-01-01";
  const old=quickDateSelection(today,"2021-12-23");
  assert.equal(old.choice.date,today);
  assert.match(old.notice,/2021-12-23.*2027-01-01/);
  assert.deepEqual(quickDateSelection(today,old.choice.date,old.notice),old);
  assert.equal(quickDateSelection(today,"2022-01-01").notice,"");
  assert.equal(quickDateSelection(today,[2024,2,29]).notice,"");
  assert.match(quickDateSelection(today,[2025,2,29]).notice,/2025-02-28/);
  assert.match(quickDateSelection(today,[2027,12,23]).notice,/2027-01-01/);
  assert.deepEqual(quickDateSelection(today,null),{choice:quickTradeDate(today),notice:""});
  console.log("PASS quick date adjustments identify the entry day and survive a book switch");
}
{
  for(const [kind,cost_type,label,action] of [["sale","shipping","택배비","반입"],["purchase","fee","수수료","반출"]]){
    const charge={kind,cost_type,state:"posted",party_id:"p",reference:"cost",id:"c",quantity:1,
      price:2961,tax:296,gross:3257,factor:1,memo:"원본 비용"};
    const row={...charge,kind:kind+"_return",id:"r",target_id:"c",reference:"reduce",cost_type:null};
    const entries=new Map([["c",charge]]);
    const print=(record,period=true,mode="fallback")=>ledgerReportLine(record,entries,undefined,mode,period);
    const credit=action+" · "+label+" 감액";
    assert.deepEqual(print(row),[credit,"원본 비용","","","-2,961","-296","-3,257"]);
    assert.deepEqual(print(row,false,"hide"),[credit,"","","","296"]);
    const mismatch={...row,tax:299,gross:3260};
    assert.deepEqual(print(mismatch),[action+" · 원전표 확인 필요","원본 비용","","","-2,961","-299","-3,260"]);
    assert.deepEqual(print({...row,factor:-1}),["취소 · "+credit,"원본 비용","","","2,961","296","3,257"]);
    assert.deepEqual(print({...row,factor:-1},false).slice(2),["","","-296"]);
    assert.deepEqual(print(charge).slice(2),["","","2,961","296","3,257"]);
    assert.deepEqual(print({...row,kind:"receipt",book_id:"B"},false),["수금","원본 비용","","",""]);
    assert.deepEqual(print({...charge,cost_type:null,memo:"택배비 포함"}).slice(1,4),["코드 미지정 / 택배비 포함","1","2,961"]);
    for(const invalid of [{target_id:"other"},{party_id:"other"},{sku_id:"p"},{tax:295},{quantity:2},{movement_id:"m"}])
      assert.doesNotMatch(print({...row,...invalid})[0],/감액/);
    const journal=(entry,opts={})=>journalReportRows([entry],new Map(),opts,null,new Set(),false,entries)[0];
    assert.equal(journal(row).line[2],credit);
    assert.equal(journal({...row,factor:-1}).line[2],"취소 "+credit);
    assert.equal(journal(charge).line[2],(kind==="sale"?"매출":"매입")+" · "+label);
    assert.equal(journal(row).detail,null);
    assert.equal(journal(row,{itemSides:[kind]}),undefined);
    assert.equal(journal({...row,kind:"payment",book_id:"b"}).line[2],"출금");
    assert.equal(journal({...charge,cost_type:null,memo:"택배비 포함"}).charge,"");
    assert.equal(journal(row).charge,label);
    const indexed=slipIndex({products:[],entries:[charge,row],activity:[{id:"r",factor:1},{id:"c",factor:1}]});
    assert.deepEqual(indexed.map(r=>r.reportCharge),[label,label]);
    const search=(source,back,extra={})=>{
      const activity=[{id:"r",factor:-1},{id:"r",factor:1},{id:"c",factor:1}];
      const records=slipIndex({products:[],entries:[source,{...back,reversal_id:"undo"}],activity});
      return findSlips(records,{ref:"cost",refMode:"voucher",includeReturns:true,...extra});
    };
    assert.deepEqual(search(charge,row).map(r=>r.amount),[3257,-3257,3257]);
    assert.deepEqual(search(charge,row,{refMode:"line",kind:row.kind}).map(r=>r.returnSource),["cost","cost"]);
    assert.equal(search(charge,row,{includeReturns:false}).length,1);
    assert.equal(search(charge,row,{baljuOrder:"cost"}).length,0);
    assert.equal(search(charge,row,{baljuLine:"cost"}).length,0);
    const uncoded={...charge,cost_type:null,memo:"택배비 포함",quantity:3,tax:887,gross:9770};
    const partial={...row,tax:295,gross:3256};
    const manual=search(uncoded,partial);
    assert.deepEqual(manual.map(r=>[r.amount,r.reportCharge]),[[3256,""],[-3256,""],[9770,""]]);
    assert.equal(search(uncoded,partial,{baljuOrder:"cost"}).length,0);
    assert.equal(search(uncoded,partial,{product:"택배비"}).length,0);
    assert.equal(search(uncoded,{...partial,quantity:3,tax:887,gross:9770}).length,3);
    for(const change of [{price:2960,gross:3255},{quantity:4,gross:12139},{quantity:3,gross:9178},
        {tax:888,gross:3849},{tax:295,gross:3255},{sku_id:"p"},{party_id:"other"},{cost_type:"fee"},
        {movement_id:"m"},{manual_stock_id:"stock"},{balju_link:"x"},{booking_batch:"partial"}])
      assert.equal(search(uncoded,{...partial,...change}).length,1);
    for(const change of [{cost_type:"other"},{state:"draft"},{booking_batch:"orphan"},
        {freight_key:"unverified"},{balju_order:"SO-1",balju_line:"UID"},{balju_link:"link"},
        {original_booking:{}},{movement_id:"m"},{price:2960},{quantity:2},{manual_stock_id:"stock"}])
      assert.equal(search({...charge,...change},row).length,1);
    for(const change of [{target_id:"other"},{party_id:"q"},{sku_id:"p"},{tax:295},{gross:3258},{quantity:2},
        {movement_id:"m"},{balju_order:"SO-1"},{freight_key:"unknown"},{kind:"payment"},{state:"draft"}])
      assert.equal(search(charge,{...row,...change}).length,1);
    for(const invalid of [{target_id:"other"},{party_id:"other"},{sku_id:"p"},{tax:295},{quantity:2},{movement_id:"m"}])
      assert.equal(journal({...row,...invalid}).line[2],invalid.target_id?action:action+" · 원전표 확인 필요");
  }
  console.log("PASS ledger reports keep charge amounts but omit bookkeeping quantity and unit price, including reversals");
  console.log("PASS journal print identifies validated fee and shipping credits outside the selection without adding merchandise");
  const desc=(mode,item="팬",memo="시연",missing="")=>ledgerDescription(mode,item,memo,missing);
  assert.equal(desc("fallback"),"팬");
  assert.equal(desc("fallback",null),"시연");
  assert.equal(desc("hide",null),"");
  assert.equal(desc("hide",null,"시연","코드 미지정"),"코드 미지정");
  assert.equal(desc("both"),"팬 / 시연");
  assert.equal(desc("lines"),"팬\n시연");
  assert.equal(desc("lines","팬",""),"팬");
  assert.equal(desc("lines",null,"시연","코드 미지정"),"코드 미지정\n시연");
  console.log("PASS separate item and memo lines respect missing codes, hidden memos and empty values");
}
{
  const targets=new Map(Array.from({length:101},(_,i)=>["id"+i,"code"+i]));
  const requests=[];
  const api=async({actor,op,parties})=>{
    assert.equal(actor,3);
    assert.equal(op,"ledger_phones");
    requests.push(parties.length);
    return Object.fromEntries([...parties].reverse().map(id=>[id,{
      code:targets.get(id),phone:id==="id0"?"02-000-1111":"",fax:id==="id100"?"02-000-2222":"",note:"비공개"
    }]));
  };
  const contacts=await ledgerPrintPhones(targets,3,api,()=>true);
  assert.deepEqual(requests,[100,1]);
  assert.deepEqual([...contacts],[["id0","전화 02-000-1111"],["id100","팩스 02-000-2222"]]);
  requests.length=0;
  assert.equal(await ledgerPrintPhones(targets,3,api,()=>false),null);
  assert.deepEqual(requests,[100]);
  for(const bad of [{},{id0:{code:"code1",phone:"1",fax:""}},{id0:{code:"code0",phone:null,fax:""}}]){
    await assert.rejects(ledgerPrintPhones(new Map([["id0","code0"]]),3,async()=>bad,()=>true));
  }
  console.log("PASS print phone batches match both party ID and code, stop on stale results, omit unrelated fields");
  const addressApi=async({actor,op,parties})=>{
    assert.equal(actor,3);
    assert.equal(op,"ledger_addresses");
    requests.push(parties.length);
    return Object.fromEntries([...parties].reverse().map(id=>[id,{
      code:targets.get(id),address:"주소 "+id,postal:"01234",phone:"금지"
    }]));
  };
  requests.length=0;
  const addresses=await ledgerPrintAddresses(targets,3,addressApi,()=>true);
  assert.deepEqual(requests,[100,1]);
  assert.deepEqual([...addresses.keys()],[...targets.keys()]);
  assert.deepEqual(addresses.get("id100"),{postal:"01234",address:"주소 id100"});
  assert.equal(await ledgerPrintAddresses(targets,3,addressApi,()=>false),null);
  for(const bad of [{},{id0:{code:"code1",address:"주소",postal:""}},{id0:{code:"code0",address:123,postal:""}}]){
    await assert.rejects(ledgerPrintAddresses(new Map([["id0","code0"]]),3,async()=>bad,()=>true));
  }
  console.log("PASS label address fields only, stale pages ignored, party order and code validated");
}
import {statementLookupFields} from "../static/erp/reports.js";
import {statementLineScope,statementReturnNote,statementArchiveNote,statementChangeNote} from "../static/erp/reports.js";
import {statementPrintScope,statementDateFor} from "../static/erp/reports.js";
{
  const first={id:"s1"},second={id:"s2"};
  const initial="2026-12-23";
  const scope=statementDateFor(null,[first,second],initial);
  scope.value="2026-12-25";
  assert.equal(statementDateFor(scope,[second,first],initial).value,"2026-12-25");
  assert.equal(statementDateFor(null,[first,second],initial).value,initial);
  assert.equal(statementDateFor(scope,[first,second],"2026-12-28").value,"2026-12-28");
  assert.equal(statementDateFor(scope,[first,{...second}],initial).value,initial);
  const subset=statementDateFor(scope,[first],initial);
  assert.equal(subset.value,initial);
  assert.equal(statementDateFor(subset,[first,second],initial).value,initial);
  scope.value="";
  assert.equal(statementDateFor(scope,[first,second],initial).value,"");
  assert.equal(statementDateFor(scope,[],initial),null);
  assert.equal(statementDateFor(null,[first]).value,"");
  console.log("PASS statement dates follow the exact open selection including explicit blanks and reset on a scope change");
}
import {statementMemoCount,statementOrderRefCount,statementOptions,statementStatusLookup,statementRegisterRows,statementLookupLines,statementLookupOrder,registerColumnMatch,printForms,registerTotals,groupedStatements,journalReceipt,journalStatementRows,journalStatementScope,statementSelectionNote,selectedBill,tradePeriodStatements,journalSalesOnly} from "../static/erp/reports.js";
{
  const rows=[["B10",2n,12,2],["B2",100n,5,3],["B1",12n,null,null]].map(([reference,subtotal,due,day])=>({
    sale:{reference,remaining:due},sheet:{subtotal,tax:0n},last:day?{saved_at:"2026-12-0"+day+"T09:00:00Z"}:null
  }));
  const sorted=key=>[...rows].sort(statementLookupOrder(key).compare).map(r=>r.sale.reference);
  assert.deepEqual(sorted("number"),["B1","B2","B10"]);
  assert.deepEqual(sorted("-gross"),["B2","B1","B10"]);
  assert.deepEqual(sorted("due"),["B2","B10","B1"]);
  assert.deepEqual(sorted("-due"),["B10","B2","B1"]);
  assert.deepEqual(sorted("-saved"),["B2","B10","B1"]);
  assert.deepEqual(sorted("saved"),["B10","B2","B1"]);
  for(const value of ["--gross","party","constructor","S1",undefined,null]){
    assert.deepEqual(statementLookupOrder(value),{key:"",compare:null});
  }
  console.log("PASS sales statement sort keys, numeric reference and amount sorting with missing values last");
}
import {statementPrintOptions,journalArchive,journalBalances} from "../static/erp/reports.js";
{
  assert.deepEqual(statementPrintOptions(null),{copies:"buyer",amounts:true,total:true});
  for(const copies of ["seller","buyer","both"]){
    const saved={copies,amounts:false,total:true};
    assert.deepEqual(statementPrintOptions({...saved,sets:4,party:"P",written:"2026-01-01",rows:[1]}),saved);
  }
  assert.deepEqual(statementPrintOptions({copies:"all",amounts:"true",total:false}),
    {copies:"buyer",amounts:true,total:false});
  for(const billItems of ["codeName","dateName","date","party",false,{},["dateName"]]){
    const prefs={copies:"seller",amounts:false,total:true};
    const expected=["codeName","dateName"].includes(billItems)?{...prefs,billItems}:prefs;
    assert.deepEqual(statementPrintOptions({...prefs,billItems,billDate:"2026-01-01",party:"P",items:["PAN"]}),expected);
  }
  for(const hideQuantity of [true,false,"true",1,null,{},[true]]){
    const prefs={copies:"both",amounts:true,total:false,billItems:"codeName"};
    const expected=hideQuantity===true?{...prefs,hideQuantity:true}:prefs;
    assert.deepEqual(statementPrintOptions({...prefs,hideQuantity,quantity:4,order:"ORD"}),expected);
    assert.deepEqual(statementPrintOptions({...expected,hideQuantity:false}),prefs);
    assert.deepEqual(statementPrintOptions({...prefs,itemLines:hideQuantity,hideQuantity:true}),
      hideQuantity===true?{...prefs,itemLines:true,hideQuantity:true}:{...prefs,hideQuantity:true});
  }
  console.log("PASS statement quantity omission requires explicit true and can be reset independently");
  console.log("PASS bill preferences retain only known item modes without dates or transaction data");
  console.log("PASS statement print preferences validate copy type and independent amount flags without document data");
}
import {rankQuote,gradeChanges,suggestedGrades,inOutColumns,inOutRows,inOutGroupName,inOutCell,slipBounds,slipRangeLabel,cashPrintRows,ledgerReportIssue,activityDateIssue,dayComparison,dayMessage,periodCashRows,cashReportStart,reportBookClass} from "../static/erp/desktop.js";
{
  assert.equal(reportBookClass({name:"현금"}),"unclassified");
  assert.equal(reportBookClass({name:"현금",profile:{report_class:"deposit"}}),"deposit");
  assert.equal(reportBookClass({name:"예금",profile:{report_class:"cash"}}),"cash");
  assert.equal(reportBookClass({profile:{report_class:"other"}}),"unclassified");
  console.log("PASS book lookup and daily totals use explicit report classification only");
}
import {openingPreview,warehouseRows,forecastQuantities,productDisplayFields} from "../static/erp/stock.js";
import {sharedAliasSkus} from "../static/erp/ledger.js";
{
  const item={sku_id:"a",active:true,alias:"Pan  28"};
  const other={...item,sku_id:"b",alias:" pan 28 "};
  assert.deepEqual([...sharedAliasSkus([item,other])],["a","b"]);
  for(const change of [{active:false},{suspended:true},{alias:" "},{sku_id:"a"},{alias:"Pan 26"}])
    assert.equal(sharedAliasSkus([item,{...other,...change}]).size,0);
  console.log("PASS private book marks shared aliases only for distinct enabled items");
}
import {cashEntryReview} from "../static/erp/ledger.js";
{
  const initial=cashEntryReview(null,"income","","1000");
  const {basis,warning}=cashEntryReview(initial.basis,"income","A","1000");
  assert.equal(warning,"");
  assert.equal(initial.basis.book,"");
  assert.match(cashEntryReview(basis,"expense","B","1000").warning,/입금 → 기타 출금.*장부 변경.*1,000원/);
  assert.equal(cashEntryReview(basis,"expense","B","2000").warning,"");
  const blank=cashEntryReview(basis,"income","","1000");
  assert.equal(blank.warning,"");
  assert.match(cashEntryReview(blank.basis,"income","B","1000").warning,/장부 변경/);
  assert.equal(cashEntryReview(blank.basis,"income","A","1000").warning,"");
  assert.equal(cashEntryReview(basis,"expense","B","").basis,null);
  assert.equal(cashEntryReview(basis,"payment","B","1000").basis,null);
  console.log("PASS cash amount reminder tracks changes of direction and book until edited");
}
import {copiedStatementItem,retainedPriceBasis,quantityUnitReminder,statementRoundingReview} from "../static/erp/ledger.js";
{
  const rows=[{sku_id:"a",quantity:1,price:2961,tax:296},{sku_id:"b",quantity:2,price:500,tax:100},
    {sku_id:"c",quantity:3,price:1001,tax:300}];
  const review=statementRoundingReview(rows,new Set());
  assert.equal(review.adjusted,2);
  assert.equal(review.blocked,0);
  assert.deepEqual(review.lines.map(l=>l.index),[0,2]);
  assert.match(review.lines[0].text,/세액 \+3원/);
  assert.match(review.lines[1].text,/세액 -3원/);
  assert.deepEqual(rows.map(r=>r.tax),[296,100,300]);
  const blocked=statementRoundingReview([{sku_id:"d",quantity:1,price:3257,tax:0}],new Set(["d"]));
  assert.equal(blocked.blocked,1);
  assert.equal(blocked.adjusted,0);
  assert.match(blocked.lines[0].text,/면세/);
  console.log("PASS copied statement shows offsetting rounding changes and preserves original line numbers");
}
{
  const basis={qty:"1300",unit:"개"};
  assert.equal(quantityUnitReminder(basis,"상자","1300"),"수량 재확인 · 개 → 상자 · 1,300 상자");
  assert.equal(quantityUnitReminder(basis,"개","1300"),"");
  assert.equal(quantityUnitReminder(basis,"상자","2"),"");
  assert.equal(quantityUnitReminder(basis,"","1300"),"");
  assert.equal(quantityUnitReminder(null,"상자","1300"),"");
  const source={sku_id:"A",quantity:2,price:500,tax:100,trade_date:"2026-12-24",
    memo:"이전 적요",manual_stock_id:"warehouse",private_basis:"old",item_note:"내부",balju_order:"order"};
  const item=copiedStatementItem(source,{name:"팬",unit:"개"},"scope");
  assert.equal(item.memo,"팬");
  assert.equal(item.priceBasis.scope,"scope");
  assert.equal(manualTaxReminder(item),"");
  assert.match(manualTaxReminder({...item,qty:"4"}),/이전 수량 2 × 단가 500원/);
  assert.match(quantityUnitReminder(item.qtyBasis,"상자",item.qty),/개 → 상자/);
  for(const key of ["manual_stock_id","manualStock","privateBasis","private_basis","item_note","itemNote","balju_order"])
    assert.equal(Object.hasOwn(item,key),false);
  console.log("PASS copied statement lines retain quantity, price and tax checks without posting metadata");
}
{
  const start=retainedPriceBasis(null,"sale:S1:A","1250");
  assert.equal(retainedPriceBasis(start,null,"1250"),start);
  assert.equal(retainedPriceBasis(start,"purchase:P1:A","1250"),start);
  assert.deepEqual(retainedPriceBasis(start,"purchase:P1:A","1300"),{scope:"purchase:P1:A",price:"1300"});
  assert.equal(retainedPriceBasis(start,"purchase:P1:A",""),null);
  assert.equal(retainedPriceBasis(null,null,"1250"),null);
  console.log("PASS retained manual price keeps its scope across party reselection until edited");
}
import {voucherProducts,privateStockTotals,privateItemOrder,privateItemSort,privateItemDefaults,privateBatchQuotes,tradedProductScope,checkAppliedTerms} from "../static/erp/ledger.js";
{
  const parent={id:"K",code:"KIT",warehouse:"본창고",actual:12,available:11};
  const pan={id:"P",code:"PAN",warehouse:"본창고",actual:14,available:8};
  const lid={id:"L",code:"LID",warehouse:"본창고",actual:3,available:1};
  const parts=[{stock:"P",qty:3},{stock:"L",qty:1}];
  const db={permissions:["erp_view"],stock:[parent,pan,lid],componentRecipes:{K:{parts}}};
  const sale=()=>privateStockTotals(db,"sale");
  assert.equal(privateStockTotals({...db,permissions:[],stock:null},"sale").size,0);
  assert.deepEqual(privateStockTotals(db,"purchase").get("KIT"),[12n,11n]);
  assert.deepEqual(sale().get("PAN"),[14n,8n]);
  assert.deepEqual(sale().get("KIT"),[12n,1n,"본창고 · 구성 가능 1세트"]);
  lid.available=0;
  assert.deepEqual(sale().get("KIT"),[12n,0n,"본창고 · 구성 가능 0세트"]);
  db.stock.push({...parent,id:"K2",warehouse:"보조",actual:2,available:2});
  db.stock.push({...pan,id:"P2",warehouse:"보조",actual:9,available:7});
  assert.deepEqual(sale().get("PAN"),[23n,15n]);
  assert.deepEqual(sale().get("KIT"),[14n,2n,"본창고 · 구성 가능 0세트 / 보조 · 판매가능 2"]);
  db.componentRecipes.K2={parts:[{stock:"P2",qty:2}]};
  lid.available=2;
  assert.deepEqual(sale().get("KIT"),[14n,3n,"본창고 · 구성 가능 2세트 / 보조 · 구성 가능 3세트"]);
  const products=new Map([["KIT",{code:"KIT"}],["LID",{code:"LID"}]]);
  const order=field=>[{sku_id:"KIT"},{sku_id:"LID"}].sort(privateItemOrder(products,new Map(),sale(),field))[0].sku_id;
  assert.equal(order("-available"),"KIT");
  pan.warehouse="외부";
  assert.equal(sale().get("KIT")[1],null);
  assert.match(sale().get("KIT")[2],/본창고 · 구성 가능 수량 확인 필요/);
  assert.equal(order("-available"),"LID");
  assert.equal(order("available"),"LID");
  db.componentRecipes.K.parts=[];
  db.componentRecipes.K2.parts=[];
  assert.deepEqual(sale().get("KIT"),[14n,13n]);
  console.log("PASS private sales stock separates kit capacities by warehouse and excludes parent balances from availability");
}
{
  const basic=privateItemSort(false,false),full=privateItemSort(true,true);
  assert.equal(basic.columns.length,6);
  assert.equal(full.columns.length,9);
  for(const [key] of full.columns){
    assert.equal(full.read(key),key);
    assert.equal(full.read("-"+key),"-"+key);
    assert.equal(full.next(key,key),"-"+key);
    assert.equal(full.next("-"+key,key),key);
  }
  for(const value of ["-actual","available","brand","-brand","--price","party","constructor","",null])
    assert.equal(basic.read(value),"code");
  assert.equal(basic.read("-alias"),"-alias");
  assert.equal(basic.next("-alias","price"),"price");
  assert.equal(basic.next("quantity","actual"),"code");
  assert.equal(new Set(full.options.map(([key])=>key)).size,18);
  console.log("PASS private book sort uses only visible fields and reverses both numeric and text columns");
  assert.equal(full.storageKey(4,false),"erp.privateItem.sort.4");
  assert.equal(full.storageKey(4,true),"erp.privatePicker.sort.4");
  assert.notEqual(full.storageKey(4,true),full.storageKey(5,true));
  for(const actor of [null,undefined,"4",0,-1,1.5])assert.equal(basic.storageKey(actor,true),null);
  console.log("PASS private picker order is independent of management print order and other users");
}
{
  const line={kind:"sale",party:"S1",sku:"PAN",qty:"4",price:"1710"};
  const calculation={base:1810,price:"1710",qty:"4",direction:"lineDiscount",value:"400"};
  const before={...line,qtyOrigin:"전용품목",privatePriceOrigin:true,price:"1810",calculation};
  const {keep}=checkAppliedTerms(before,line);
  const show=(row,terms)=>recentLineSource({...row,appliedTerms:terms},new Map(),row.kind,row.party,"2026-12-30");
  assert.match(show(line,keep),/전용품목 수량 4.*단가 계산기.*1,810원 → 1,710원.*400원 할인$/);
  assert.equal(keep.privatePriceOrigin,undefined);
  const changed={...line,qty:"6"},rechecked=checkAppliedTerms(keep,changed).keep;
  assert.match(show(changed,rechecked),/400원 할인.*변경 후 할인액 600원 · 할인액 재확인/);
  assert.doesNotMatch(show(changed,rechecked),/전용품목/);
  const action=(scope,values=changed)=>manualActionDetail({
    line:{...values,appliedTerms:rechecked},qty:Number(values.qty),unit:"개"
  },11290n,new Map(),new Map(),{},scope);
  assert.match(action(line),/장부만 · 6개 · 합계 11,290원 · 단가 계산기.*400원 할인.*변경 후 할인액 600원/);
  assert.doesNotMatch(action(line,line),/할인액 재확인/);
  for(const scope of [undefined,{...line,party:"S2"},{...line,kind:"purchase"}])
    assert.doesNotMatch(action(scope),/할인|계산기/);
  assert.doesNotMatch(action(line,{...changed,sku:"OTHER"}),/할인|계산기/);
  assert.doesNotMatch(action(line,{...changed,price:"1711"}),/할인|계산기/);
  console.log("PASS row actions and delete confirmation retain the selected discount only for its current item and party");
  assert.doesNotMatch(show(line,rechecked),/재확인/);
  assert.match(show({...changed,qty:""},rechecked),/변경 수량 확인 필요/);
  assert.equal(checkAppliedTerms(rechecked,{...changed,price:"1711"}).keep,null);
  for(const change of [{party:"S2"},{kind:"purchase"},{sku:"LID"}]){
    assert.equal(show({...changed,...change},rechecked),"");
    const reset=checkAppliedTerms(rechecked,{...changed,...change});
    assert.equal(reset.keep,null);
    assert.equal(reset.resetPrice,false);
  }
  for(const [direction,price,caption] of [["add","1991","10% 할증"],["subtract","1629","10% 할인"]]){
    const item={...line,price,kind:"purchase"};
    const terms={...item,price:null,calculation:{base:1810,price,direction,value:"10"}};
    assert.ok(show(item,checkAppliedTerms(terms,item).keep).includes(caption));
  }
  console.log("PASS manual calculator adjustments retain quantity provenance and recheck a fixed discount after quantity edits");
}
{
  const applied={kind:"sale",party:"S-1",sku:"A",qty:"3",price:"1200"};
  const input={...applied,tax:"360",memo:"납품",manualStock:"WH"};
  assert.deepEqual(checkAppliedTerms(applied,input),{keep:applied});
  const catalog={...applied,catalogLabel:"매출 1등급",catalogPair:true};
  const selectedLabel=fields=>recentLineSource({...fields,appliedTerms:checkAppliedTerms(catalog,fields).keep},
    new Map(),fields.kind,fields.party,"2026-12-01");
  assert.match(selectedLabel(input),/매출 1등급 · 수량·단가/);
  assert.match(selectedLabel({...input,qty:"1"}),/매출 1등급 · 단가만/);
  for(const edit of [{party:"S2"},{kind:"purchase"},{price:"1"},{sku:"B"}])
    assert.equal(selectedLabel({...input,...edit}),"");
  assert.equal(recentLineSource(input,new Map(),input.kind,input.party,"2026-12-01"),"");
  const recent={...applied,recentId:"older",recentPair:true};
  assert.deepEqual(checkAppliedTerms(recent,input),{keep:recent});
  const revised=checkAppliedTerms(recent,{...input,qty:"7.5"}).keep;
  assert.equal(revised.recentId,"older");
  assert.equal(revised.recentPair,false);
  assert.equal(checkAppliedTerms(revised,input).keep.recentPair,false);
  assert.equal(checkAppliedTerms(recent,{...input,price:"999999"}).keep.recentId,undefined);
  const editedPrice={...input,price:"888"};
  const qtyOnly=checkAppliedTerms(recent,editedPrice).keep;
  const src={kind:"sale",party_id:"S-1",sku_id:"A",quantity:3,price:1200,state:"posted",trade_date:"2026-12-01",reference:"Q-3"};
  const show=(terms,source=src)=>recentLineSource({...editedPrice,appliedTerms:terms},new Map([["older",source]]),"sale","S-1","2026-11-30");
  assert.match(show(qtyOnly),/선택 수량 3.*Q-3.*거래일 확인/);
  assert.doesNotMatch(show(qtyOnly),/단가/);
  assert.equal(show(qtyOnly,{...src,reversal_id:"void"}),"");
  assert.equal(show(qtyOnly,{...src,sku_id:"B"}),"");
  assert.equal(show(checkAppliedTerms(qtyOnly,{...editedPrice,qty:"5"}).keep),"");
  assert.equal(checkAppliedTerms(qtyOnly,{...editedPrice,sku:"B"}).resetQty,true);
  const split={...qtyOnly,price:"888",recentId:"quote",recentPair:false};
  const sources=new Map([["older",src],["quote",{...src,quantity:7,price:888,trade_date:"2026-11-28",reference:"R-7"}]]);
  const label=recentLineSource({...editedPrice,appliedTerms:split},sources,"sale","S-1","2026-11-30");
  assert.match(label,/선택 수량 3.*Q-3.*거래일 확인.*선택 단가.*단가만.*R-7/);
  assert.equal(label.split("거래일 확인").length,2);
  const flagged=ref=>recentLineSource({...editedPrice,appliedTerms:split},sources,"sale","S-1","2026-12-03",
    row=>row.reference===ref?"원전표 취소":"");
  assert.match(flagged("Q-3"),/Q-3 · 원전표 취소 \/ 선택 단가.*R-7$/);
  assert.match(flagged("R-7"),/Q-3 \/ 선택 단가.*R-7 · 원전표 취소$/);
  const noCutoff=recentLineSource({...editedPrice,appliedTerms:split},sources,"sale","S-1","");
  assert.match(noCutoff,/Q-3.*거래일 확인.*R-7.*거래일 확인/);
  assert.equal(recentLineSource({...editedPrice,appliedTerms:split},sources,"purchase","S-1","2026-11-30"),"");
  sources.set("older",{...src,balju_order:"ORDER-A",balju_line:"ROW1"});
  sources.set("quote",{...sources.get("quote"),balju_order:"ORDER-B",balju_line:"ROW2"});
  const linked=recentLineSource({...editedPrice,appliedTerms:split},sources,"sale","S-1","2026-12-03");
  const [qtyNote,priceNote]=linked.split(" / ");
  assert.match(qtyNote,/Q-3 · 참고 원거래 · 발주모아 ORDER-A · 주문행 ROW1$/);
  assert.match(priceNote,/R-7 · 참고 원거래 · 발주모아 ORDER-B · 주문행 ROW2$/);
  assert.doesNotMatch(qtyNote,/ORDER-B|ROW2/);
  assert.doesNotMatch(priceNote,/ORDER-A|ROW1/);
  assert.equal(recentLineSource({...editedPrice,appliedTerms:split},sources,"sale","S-2","2026-12-03"),"");
  console.log("PASS recent quantity retains its own source after a manual price edit");
  assert.equal(checkAppliedTerms(recent,{...input,sku:"OTHER"}).keep,null);
  console.log("PASS explicit recent price and paired tax eligibility track independent amount edits");
  for(const qtyOrigin of ["전용품목","품목대장"]){
    const basis={...applied,qtyOrigin};
    const changes={...input,price:"1800"};
    const selected=checkAppliedTerms(basis,changes).keep;
    const source=values=>recentLineSource({...values,appliedTerms:selected},new Map(),input.kind,input.party,"2026-12-01");
    assert.equal(source(changes),qtyOrigin+" 수량 3 · 수량만 유지");
    assert.equal(source({...changes,sku:"B"}),"");
    assert.equal(source({...changes,qty:"4"}),"");
    assert.equal(source({...changes,privateBasis:"applied"}),"");
    assert.equal(checkAppliedTerms(selected,{...changes,qty:"4"}).keep,null);
  }
  console.log("PASS retained quantity references are separate from private and catalog pricing");
  {
    const quote={...applied,qtyOrigin:"전용품목",privatePriceOrigin:true};
    const changed={...input,qty:"7"};
    const terms=checkAppliedTerms(quote,changed).keep;
    const label=(row,appliedTerms=terms)=>recentLineSource({...row,appliedTerms},new Map(),row.kind,row.party,"2026-12-01");
    assert.equal(label(input),"전용품목 단가 1,200원 · 단가만 유지");
    assert.equal(label({...input,privateBasis:"applied"},quote),"");
    assert.equal(label(changed),"전용품목 단가 1,200원 · 단가만 유지");
    for(const patch of [{sku:"B"},{party:"S-2"},{kind:"purchase"},{price:"777"}])
      assert.equal(label({...changed,...patch}),"");
    assert.equal(checkAppliedTerms(terms,{...changed,price:"777"}).keep,null);
    assert.equal(label(changed,applied),"");
    console.log("PASS explicit private price provenance survives quantity edits without reapplying a quote");
  }
  for(const change of [{kind:"purchase"},{party:"S-2"},{sku:"C"},{party:""},{sku:""}]){
    assert.deepEqual(checkAppliedTerms(applied,{...input,...change}),{keep:null,resetQty:true,resetPrice:true});
  }
  const edited={...input,qty:"8"};
  const {keep}=checkAppliedTerms(applied,edited);
  assert.deepEqual(checkAppliedTerms(keep,{...edited,qty:"3",sku:"B"}),{keep:null,resetQty:false,resetPrice:true});
  const priceEdit=checkAppliedTerms(applied,{...input,price:"2000"}).keep;
  assert.deepEqual(checkAppliedTerms(priceEdit,{...input,party:"S-2"}),{keep:null,resetQty:true,resetPrice:false});
  assert.deepEqual(checkAppliedTerms(applied,{...edited,price:"400"}),{keep:null});
  assert.deepEqual(checkAppliedTerms(null,input),{keep:null});
  console.log("PASS applied quantities and prices stay within their trade, party and SKU while manual edits survive");
}
{
  const item={id:"active",party_id:"s",side:"sale",sku_id:"a",active:true,quantity:2,price:1000};
  const second={...item,id:"other",sku_id:"b",quantity:3,price:600};
  const finance={privateItems:[item,second,{...item,id:"qc",sku_id:"c",active:false},{...item,id:"qd",sku_id:"d",suspended:true},
    {...item,id:"qe",party_id:"t",sku_id:"e"},{...item,id:"qf",side:"purchase",sku_id:"f"}]};
  assert.deepEqual(privateBatchQuotes(finance,"s","sale",new Set(["a"])),[second]);
  assert.deepEqual(privateBatchQuotes(finance,"s","sale"),[item,second]);
  assert.deepEqual(privateBatchQuotes(finance,"s","sale_return"),[]);
  assert.deepEqual(privateBatchQuotes(finance,"","sale"),[]);
  finance.privateBooks=[{party_id:"s",side:"sale",enabled:false}];
  assert.deepEqual(privateBatchQuotes(finance,"s","sale"),[]);
  assert.deepEqual(privateBatchQuotes(finance,"s","purchase").map(i=>i.sku_id),["f"]);
  assert.deepEqual(privateBatchQuotes(finance,"t","sale").map(i=>i.sku_id),["e"]);
  console.log("PASS private multi-select restricts rows to this active book, direction and unused SKUs");
}
{
  const book={party_id:"S",side:"sale",enabled:false,revision:3};
  const line={party_id:"S",kind:"sale",sku_id:"X",quantity:1,state:"posted"};
  const entries=[line,{...line,balju_line:"A-1"},{...line,sku_id:"Y",balju_line:"A-2"},
    ...[{reversal_id:"R"},{state:"draft"},{state:"discarded"},{cost_type:"fee"},{party_id:"P"},
      {kind:"purchase"},{kind:"sale_return"},{quantity:0},{sku_id:null}].map(ch=>({...line,sku_id:"Z",...ch}))];
  const finance={entries,privateBooks:[book]};
  const scope=tradedProductScope(finance,"sale","S");
  assert.deepEqual([...scope.ids],["X","Y"]);
  assert.equal(scope.revision,3);
  assert.equal(tradedProductScope(finance,"purchase","S").locked,true);
  assert.equal(tradedProductScope(finance,"sale","P").locked,true);
  assert.equal(tradedProductScope(finance,"sale",""),null);
  assert.equal(tradedProductScope(finance,"sale_return","S"),null);
  assert.equal(tradedProductScope({entries,privateBooks:[{...book,enabled:true}]},"sale","S").locked,true);
  assert.equal(tradedProductScope({...finance,entries:[]},"sale","S").ids.size,0);
  console.log("PASS traded items deduplicate posted order and manual lines in one party and side with private book off");
}
{
  const p={id:"1",code:"P1",unit:"갑"};
  const db={permissions:["erp_view"],parties:[{id:"S",trade_side:"sale"},{id:"P",trade_side:"purchase"}],
    finance:{products:[p],partyGrades:{S:2}},
    itemProfiles:[{code:"P1",purchase_price:500,quantity:6,grades:[{price:1000,qty:1},{price:900,qty:3}]}]};
  const defaults=(party,side)=>privateItemDefaults(db,party,side,p);
  assert.equal(defaults("S","sale").price,900);
  assert.equal(defaults("S","sale").qty,3);
  assert.equal(defaults("P","purchase").price,500);
  assert.equal(defaults("P","purchase").qty,6);
  assert.equal(defaults("S","purchase"),null);
  const sale=db.itemProfiles[0].grades[1];
  sale.price=null;
  assert.deepEqual(defaults("S","sale"),{label:"2등급",qty:3,price:null,unit:"갑"});
  assert.equal(gradeReference(db,{party_id:"S",sku_id:"1",kind:"sale"}),null);
  sale.price=0;
  assert.equal(defaults("S","sale").price,0);
  assert.equal(defaults("S","sale").qty,3);
  sale.price=null;sale.qty=null;
  assert.equal(defaults("S","sale"),null);
  console.log("PASS private item quantity-only default keeps missing price distinct from zero and price-only lookup");
  db.finance.partyGrades.S=8;
  assert.equal(defaults("S","sale"),null);
  db.permissions=[];
  assert.equal(defaults("P","purchase"),null);
  console.log("PASS private catalog suggestions use purchase standard or assigned sales grade without crossing sides");
}
{
  const products=new Map([["a",{code:"A10",unit:"개"}],["b",{code:"A2",unit:"박스"}],["c",{code:"B",unit:"개"}]]);
  const stock=new Map([["A10",[10n,-2n]],["A2",[0n,0n]]]);
  const rows=[{sku_id:"a",price:190,quantity:10},{sku_id:"b",price:0,quantity:2},{sku_id:"c",price:55,quantity:2}];
  const order=field=>rows.slice().sort(privateItemOrder(products,new Map(),stock,field)).map(r=>r.sku_id).join("");
  assert.equal(order(),"bac");
  assert.equal(order("price"),"bca");
  assert.equal(order("-quantity"),"abc");
  assert.equal(order("unit"),"acb");
  assert.equal(order("-unit"),"bac");
  assert.equal(order("-code"),"cab");
  assert.equal(order("-available"),"bac");
  assert.equal(order("actual"),"bac");
  assert.equal(order("-actual"),"abc");
  console.log("PASS private item sort by price, quantity, unit, missing stock last, negative available and code reset");
}
{
  const product={id:"a",code:"A",name:"팬",unit:"개"};
  const db={permissions:["erp_view"],parties:[{id:"S1",trade_side:"sale"}],
    finance:{products:[product],partyGrades:{S1:2}},
    stock:[{code:"B",warehouse:"외부",actual:10,available:4},{code:"A",warehouse:"본사",actual:8,available:2},
      {code:"A",warehouse:"지점",actual:2,available:0}],
    itemProfiles:[{code:"A",alias:"별칭",brand:"브랜드",purchase_price:0,grades:[{price:500},{price:800}]}]};
  const [sale]=voucherProducts(db,"sale","S1");
  assert.deepEqual(sale[2],["A","팬","개","별칭","브랜드"]);
  assert.deepEqual(voucherProducts(db,"purchase","P1")[0][2],sale[2]);
  db.itemProfiles[0].specification="28cm × 2개입";
  const [detail]=voucherProducts(db,"sale","S1","a");
  assert.equal(detail[2].at(-1),"28cm × 2개입");
  assert.ok(detail[3].labels.includes("규격 28cm × 2개입"));
  assert.deepEqual(voucherProducts(db,"sale","S1","missing"),[]);
  assert.ok(!detail[3].labels.some(t=>t.includes("매입")));
  console.log("PASS slip product selection and specification search respect stock and price scope");
  assert.deepEqual(sale[3].inventory,["본사 · 현재고 8 · 판매가능 2개","지점 · 현재고 2 · 판매가능 0개"]);
  db.stock[1].id="main";
  db.stock[2].id="branch";
  db.holds=[{stock_id:"main",party_id:"S1",status:"approved",remaining:4},
    {stock_id:"branch",party_id:"S1",status:"pending",remaining:2},
    {stock_id:"main",party_id:"S2",status:"approved",remaining:1}];
  db.holds=db.holds.map((h,i)=>({...h,id:"H"+i,state:h.status,quantity:h.remaining}));
  const picker=voucherProducts(db,"sale","S1")[0];
  assert.deepEqual(picker[3].inventory,["본사 · 현재고 8 · 판매가능 2개 · 선택 매출처 확정 홀딩 4개 (판매가능에서 제외)",
    "지점 · 현재고 2 · 판매가능 0개 · 선택 매출처 승인 대기 2개 (미차감)"]);
  assert.deepEqual(picker,voucherProducts(db,"sale","S1","a")[0]);
  assert.deepEqual(picker[2],detail[2]);
  assert.deepEqual(voucherProducts(db,"purchase","S1")[0][3].inventory,sale[3].inventory);
  assert.deepEqual(voucherProducts(db,"sale","")[0][3].inventory,sale[3].inventory);
  const splitStock={...db,stock:db.stock.map(s=>s.id==="main"?{...s,held:5,reserved:"1"}:
    {...s,held:0,reserved:"0",blocked:1,safety:1})};
  const [main,branch]=voucherProducts(splitStock,"sale","S1")[0][3].inventory;
  assert.match(main,/창고 전체 홀딩 5개 \/ 출고예약 1개 · 홀딩 중 선택 매출처 확정 홀딩 4개/);
  for(const holds of [[...db.holds,db.holds[0]],db.holds.slice(0,2)]){
    const [label]=voucherProducts({...splitStock,holds},"sale","S1")[0][3].inventory;
    assert.match(label,/홀딩 확인 필요/);
    assert.doesNotMatch(label,/확정 홀딩/);
  }
  assert.match(branch,/검수 대기 1개 \/ 안전재고 1개 · 선택 매출처 승인 대기 2개/);
  assert.doesNotMatch(branch,/창고 전체 홀딩|출고예약/);
  const purchaseStock=voucherProducts(splitStock,"purchase","P1")[0][3].inventory.join(" ");
  assert.match(purchaseStock,/창고 전체 홀딩 5개/);
  assert.doesNotMatch(purchaseStock,/선택 매출처|승인 대기/);
  assert.deepEqual(voucherProducts({...splitStock,permissions:[]},"sale","S1")[0][3].inventory,[]);
  const selectedStock=(source,kind,party)=>voucherProducts(source,kind,party,"a")[0][3].inventory;
  assert.deepEqual(selectedStock(splitStock,"sale","S1"),[main,branch]);
  assert.equal(selectedStock(splitStock,"purchase","P1").join(" "),purchaseStock);
  assert.deepEqual(selectedStock({...splitStock,permissions:[]},"sale","S1"),[]);
  const refreshed={...splitStock,stock:splitStock.stock.map(s=>s.id==="main"?{...s,actual:10,available:4}:s)};
  assert.match(selectedStock(refreshed,"sale","S1")[0],/현재고 10 · 판매가능 4개 .*선택 매출처 확정 홀딩 4개/);
  assert.equal(selectedStock(refreshed,"sale","S1")[1],branch);
  console.log("PASS selected stock ledger item refresh keeps warehouse and customer hold visibility scoped");
  console.log("PASS item selection isolates holds by customer and warehouse without changing search terms");
  assert.ok(sale[3].labels.includes("2등급 매출단가 800원"));
  assert.ok(voucherProducts(db,"purchase","P1")[0][3].labels.includes("매입단가 0원"));
  assert.ok(!sale[3].labels.includes("면세 품목"));
  db.itemProfiles[0].tax_free=true;
  assert.ok(voucherProducts(db,"purchase","P1")[0][3].labels.includes("면세 품목"));
  assert.ok(voucherProducts(db,"sale","S1")[0][3].labels.includes("면세 품목"));
  assert.deepEqual(voucherProducts({...db,permissions:[]},"sale","S1")[0].slice(2),[["A","팬","개"],{labels:[],inventory:[]}]);
  console.log("PASS voucher picker by sale grade or purchase, warehouse identity and stock permissions");
}
{
  const db={permissions:["erp_view"],parties:[],finance:{products:["A","B","C","D"].map(code=>({code,id:code,name:code,unit:"개"}))},
    stock:[{code:"A",warehouse:"본사",actual:5,available:0},{code:"A",warehouse:"지점",actual:0,available:0},
      {code:"B",warehouse:"본사",actual:0,available:0},{code:"C",warehouse:"지점",actual:3,available:1}]};
  for(const kind of ["purchase","sale"]){
    assert.deepEqual(voucherProducts(db,kind,"").map(r=>r[3].hasStock),[true,false,true,false]);
    assert.ok(voucherProducts({...db,permissions:[]},kind,"").every(r=>!("hasStock" in r[3])));
  }
  console.log("PASS item search uses actual stock across warehouses even when fully reserved, without exposing hidden stock");
  db.stock.push({code:"C",warehouse:"본사",actual:0,available:-2});
  assert.deepEqual(voucherProducts(db,"sale","").map(r=>r[3].hasAvailable),[false,false,true,false]);
  assert.ok(voucherProducts(db,"purchase","").every(r=>!("hasAvailable" in r[3])));
  assert.ok(voucherProducts({...db,permissions:[]},"sale","").every(r=>!("hasAvailable" in r[3])));
  console.log("PASS sales availability uses individual warehouses and respects inventory access");
}
{
  const parent={id:"kit",warehouse:"본창고",code:"K",actual:0,available:0};
  const pan={id:"pan",warehouse:"본창고",code:"P",available:14};
  const lid={id:"lid",warehouse:"본창고",code:"L",available:3};
  const parts=[{stock:"pan",qty:3},{stock:"lid",qty:1}];
  const db={permissions:["erp_view"],parties:[],finance:{products:[{code:"K",id:"k",name:"선물",unit:"개"}]},
    stock:[parent,pan,lid],componentRecipes:{kit:{parts}}};
  const info=(kind="sale")=>voucherProducts(db,kind,"","k")[0][3];
  assert.equal(info().hasStock,false);
  assert.equal(info().hasAvailable,true);
  assert.match(info().inventory[0],/세트 본품.*구성 가능 3세트/);
  assert.doesNotMatch(info().inventory[0],/판매가능 0개/);
  assert.doesNotMatch(info("purchase").inventory[0],/구성 가능/);
  pan.available=5;
  assert.match(info().inventory[0],/구성 가능 1세트/);
  parent.actual=parent.available=8;
  lid.available=0;
  assert.equal(info().hasStock,true);
  assert.equal(info().hasAvailable,false);
  assert.match(info().inventory[0],/구성 가능 0세트/);
  lid.available=3;
  for(const invalid of [[parts[0],parts[0]],null,[{stock:"kit",qty:1}],[{stock:"absent",qty:1}]]){
    db.componentRecipes.kit.parts=invalid;
    assert.equal(info().hasAvailable,false);
    assert.match(info().inventory[0],/구성 가능 수량 확인 필요/);
  }
  db.componentRecipes.kit.parts=parts;
  pan.warehouse="다른 창고";
  assert.equal(info().hasAvailable,false);
  pan.warehouse="본창고";
  db.componentRecipes.pan={parts:[parts[1]]};
  assert.equal(info().hasAvailable,false);
  db.stock.push({...parent,id:"other",warehouse:"보조",actual:1,available:1});
  assert.equal(info().hasAvailable,true);
  db.componentRecipes.kit.parts=[];
  assert.match(info().inventory[0],/판매가능 8개/);
  db.permissions=[];
  assert.deepEqual(info(),{labels:[],inventory:[]});
  console.log("PASS sales picker uses same-warehouse component capacity for kits without adding parent stock");
}
{
  assert.deepEqual(productDisplayFields(null),[]);
  const fields=productDisplayFields({gradeSettings:{ranks:[{label:"테스트"}]}});
  assert.equal(fields.filter(f=>!f.second).length,9);
  assert.equal(fields[0].name,"매출단가 1 · 테스트");
  const p={grades:[{price:0},null,null,null,null,null,null,{price:800}],purchase_price:400};
  const values=fields.map(f=>f.read({safety:10,actual:4},p));
  assert.deepEqual(values,[0,"","","","","","",800,400,4,6]);
  assert.equal(fields.at(-1).read({actual:20,safety:12}),0);
  console.log("PASS product display field choices, zero price, missing grade, shortfall and stock-only permissions");
}
{
  assert.deepEqual(forecastQuantities(16,5,20),{shortage:-11,expected:9});
  assert.deepEqual(forecastQuantities(16,5,11),{shortage:-11,expected:0});
  assert.deepEqual(forecastQuantities(4,8,2),{shortage:4,expected:6});
  assert.deepEqual(forecastQuantities(16,0,0),{shortage:-16,expected:0});
  for(const bad of [-1,NaN,1.5,"",Number.MAX_SAFE_INTEGER+1])assert.equal(forecastQuantities(0,5,bad),null);
  assert.equal(forecastQuantities(0,5,Number.MAX_SAFE_INTEGER),null);
  console.log("PASS worksheet reorder estimates with shortage, excess, zero and invalid input");
}
import {ledgerMatcher} from "../static/erp/desktop.js";
import {planEnter,markPlanInput,bindPlanInput} from "../static/erp/receivables.js";
{
  for(const [raw,shown] of [["15000","15,000"],["-1200","-1,200"],["999999999999","999,999,999,999"],
    ["001234","001,234"],["1,23","1,23"],["12.50","12.50"],["",""],["1000000000000","1000000000000"]]){
    const field={value:raw,select(){this.selected=this.value;}};
    bindPlanInput(field);
    assert.equal(field.value,shown);
    field.onfocus();
    assert.equal(field.value,raw);
    assert.equal(field.selected,raw===shown?undefined:raw);
    field.onblur();
    assert.equal(field.value,shown);
    field.readOnly=true;
    field.onfocus();
    assert.equal(field.value,shown);
  }
  console.log("PASS plan fields group display digits, preserve malformed input and keep locked sums formatted");
}
{
  const input={dataset:{}};
  for(const [value,tone] of [[" 1,230 ","positive"],["0","zero"],["-1,000","negative"],["0012","positive"],
    ["1,23",undefined],["100원",undefined],["",undefined],["9".repeat(999),undefined]]){
    input.value=value;
    markPlanInput(input);
    assert.equal(input.dataset.amount,tone);
    assert.equal(input.value,value);
  }
  input.value="1300";
  markPlanInput(input);
  input.disabled=true;
  markPlanInput(input);
  assert.equal(input.dataset.amount,undefined);
  console.log("PASS scheduled amounts use signed tones without editing entered digits or accepting malformed grouping");
}
import {entryDateWarning,plannedDateIssue,dueEntryIssue} from "../static/erp/ledger.js";
{
  const step=(name,options={},check={})=>{
    let result="native";
    const field=key=>({focus:()=>{result=key;}});
    const planned=field("planned"),amount=field("amount"),note=field("note"),apply=field("apply");
    const fields={planned,amount,note,apply};
    amount.readOnly=options.multiple;
    planned.disabled=amount.disabled=options.remove;
    note.value=options.note??"수금 예정";
    apply.disabled=options.busy;
    planEnter({key:"Enter",target:fields[name],preventDefault(){result="stay";},...options.event},
      fields,apply,()=>check);
    return result;
  };
  assert.equal(step("planned"),"amount");
  assert.equal(step("planned",{multiple:true}),"note");
  assert.equal(step("amount"),"note");
  assert.equal(step("note",{note:" "}),"note");
  assert.equal(step("note",{},{error:"금액"}),"amount");
  assert.equal(step("note",{},{dateIssue:true,error:"금액"}),"planned");
  assert.equal(step("note"),"apply");
  assert.equal(step("note",{busy:true}),"stay");
  assert.equal(step("note",{remove:true},{dateIssue:true,error:"금액"}),"apply");
  assert.equal(step("note",{event:{isComposing:true}}),"native");
  assert.equal(step("apply",{event:{repeat:true}}),"stay");
  assert.equal(step("apply"),"native");
  console.log("PASS due plan Enter skips locked inputs and requires explicit confirmation for draft, update and removal");
}
{
  const row={qty:"1",price:"1200",tax:"0"},a={...row,sku:"A"},b={...row,sku:"B"};
  assert.equal(dueEntryIssue([row]),null);
  const tradeIssue=rows=>dueEntryIssue(rows,null,null,new Set(["B"]));
  assert.equal(tradeIssue([{...a,price:"2961",tax:"296"}]),null);
  assert.equal(tradeIssue([{...a,price:"2961",tax:"299"}]),null);
  assert.match(tradeIssue([a,{...b,price:"3007"}]).message,/2번째 줄.*면세/);
  assert.equal(tradeIssue([a,{...b,price:"3007"}]).field,"price");
  assert.match(tradeIssue([{...a,price:"3"}]).message,/음수/);
  assert.match(tradeIssue([{...a,price:"999999999999"}]).message,/12자리/);
  assert.equal(dueEntryIssue([{...a,price:"3003"}]),null);
  console.log("PASS planned payments reject impossible tax adjustments only on new product lines");
  assert.equal(dueEntryIssue([row],null,{value:""}).field,"party");
  assert.equal(dueEntryIssue([row],{validity:{valueMissing:true}},{value:""}).field,"date");
  for(const [field,value] of [["qty","0"],["qty","1.5"],["price","0"],["tax",""],["tax","-1"]]){
    const issue=dueEntryIssue([a,{...b,[field]:value}]);
    assert.equal(issue.field,field);
    assert.equal(issue.index,1);
    assert.match(issue.message,/2번째 줄/);
  }
  assert.equal(dueEntryIssue([a,row]).field,"sku");
  assert.equal(dueEntryIssue([{...row,price:"500000000000",qty:"2"}]).field,"price");
  assert.equal(dueEntryIssue([{...row,price:"999999999999",tax:"1"}]).field,"tax");
  assert.match(dueDraftIssue([a,{...b,price:"999999999999"}]),/1조원/);
  assert.equal(dueTotal([{...row,price:"999999999999"}]),999999999999);
  console.log("PASS Ctrl+M targets missing book, item or amount without requiring a single item or memo");
}
import {movementDueEditor} from "../static/erp/ledger.js";
{
  const field=value=>({value,validity:{}});
  const f={party:field("S1"),sku:field("A"),qty:field("3"),price:field("2961"),tax:field("893"),
    costType:field(""),memo:field("품목"),manualStock:field("W1")};
  let finished=0;
  const terms={};
  f.kind=field("sale");
  const due=movementDueEditor(f,terms,new Set(["B"]),()=>finished++);
  assert.equal(dueTotal(due.dueRows()),9780);
  assert.equal(f.tax.value,"893");
  assert.equal(due.dueIssue(),null);
  assert.equal(due.canLeaveManualLine(),true);
  assert.equal(finished,1);
  terms.taxBasis={qty:"2",price:"2961",tax:"893",calcMode:"round"};
  assert.match(due.dueIssue().message,/수량 변경 전 세액/);
  terms.taxBasis={qty:"3",price:"2960",tax:"893",calcMode:"truncate"};
  f.kind.value="purchase";
  assert.match(due.dueIssue().message,/단가 변경 전 세액/);
  terms.taxBasis={method:"세액 유지 확인"};
  assert.equal(due.dueIssue(),null);
  console.log("PASS stock schedule waits for stale quantity and price VAT checks");
  f.manualStock.value="W2";
  assert.equal(due.dueRows()[0].manualStock,"W2");
  f.party.value="";
  assert.equal(due.dueIssue().field,"party");
  f.party.value="S1";
  f.sku.value="B";
  f.tax.value="0";
  assert.equal(due.dueIssue().field,"price");
  f.costType.value="shipping";
  assert.equal(dueTotal(due.dueRows()),8883);
  assert.equal(due.dueIssue(),null);
  console.log("PASS stock-ledger schedules read the current warehouse and rounded item without changing freight");
}
{
  const check=(value,validity={})=>plannedDateIssue({value,validity},"2026-12-28");
  assert.match(check(""),/예정일자를 입력/);
  assert.match(check("",{badInput:true}),/연도와 월/);
  assert.match(check("2026-12-27"),/2026-12-28부터/);
  assert.match(check("10000-01-01"),/네 자리/);
  assert.equal(check("2026-12-28"),"");
  assert.equal(check("2027-01-02"),"");
  console.log("PASS proposed due dates cannot precede the current Korean business date");
}
{
  const max="2026-12-26";
  assert.equal(entryDateWarning({valueMissing:true},max),"거래일을 입력하세요.");
  assert.match(entryDateWarning({badInput:true,valueMissing:true},max,"반품일"),/반품일의 연도/);
  assert.equal(entryDateWarning({rangeOverflow:true},max,"취소일"),"취소일은 2026-12-26까지 입력할 수 있습니다.");
  assert.equal(entryDateWarning({rangeUnderflow:true},max),"");
  assert.equal(entryDateWarning({},max),"");
  console.log("PASS missing and future trade dates retain context-specific lower limits");
}
import {returnStockSource} from "../static/erp/ledger.js";
{
  assert.equal(returnStockSource({}),"장부만");
  assert.equal(returnStockSource({manual_stock_id:"w"}),"창고");
  for(const link of ["movement_id","balju_line","balju_order","balju_link"])
    assert.equal(returnStockSource({[link]:"x"}),"연동");
}
import {warehouseStockAlert,manualWarehouseHint,unselectedStockHint,manualWarehouseReset,manualWarehouseResetText,returnWarehouseHint,returnStockDecision,returnSplitRows} from "../static/erp/ledger.js";
{
  const s={id:"A",warehouse:"본창고",unit:"개",actual:14,available:5,reserved:9,held:0,blocked:0,safety:0};
  const view=(qty,kind="sale",stock=s)=>unselectedStockHint([stock],kind,qty);
  assert.match(view("8").text,/본창고.*실재고 14개.*판매가능 5개.*별도 출고 시 3개 부족/);
  assert.equal(view("8").warning,true);
  assert.equal(view("5").warning,false);
  for(const qty of ["","0","-1","2.5","100000000"])assert.doesNotMatch(view(qty).text,/출고 시/);
  assert.equal(view("8","purchase").warning,false);
  assert.match(view("8","purchase",{...s,available:-1}).text,/판매가능 -1개/);
  assert.equal(view("8","sale",{...s,actual:-1}).warning,true);
  assert.equal(view("8","sale",{...s,available:null}),null);
  for(const side of ["sale_return","purchase_return","receipt"])assert.equal(view("8",side),null);
  for(const stocks of [[],[s,s]])assert.equal(unselectedStockHint(stocks,"sale","8"),null);
  console.log("PASS single warehouse stock is advisory before selection and excludes returns and invalid quantities");
}
{
  const lines=[{qty:"3",memo:"",warehouseReset:"party"},{qty:"2",memo:"",warehouseReset:"sku"},{qty:"1",memo:""}];
  const rows=sortManualOrder(manualOrderRows(lines,new Map()),"qty");
  assert.deepEqual(rows.map(row=>manualWarehouseResetText(row.line.warehouseReset)),
    ["","품목 변경으로 창고 선택 해제","거래처 변경으로 창고 선택 해제"]);
  assert.deepEqual(rows.map(row=>row.note),["","",""]);
  console.log("PASS sorted manual items retain separate reset reasons outside voucher memos");
}
{
  assert.equal(manualWarehouseReset("w","a","a","p1","p1"),"");
  assert.equal(manualWarehouseReset("w","a","a","p1","p2"),"party");
  assert.equal(manualWarehouseReset("w","a","a","p1",""),"party");
  assert.equal(manualWarehouseReset("w","a","b","p1","p2"),"sku");
  assert.equal(manualWarehouseReset("","a","a","p1","p2"),"");
  assert.equal(manualWarehouseReset("w","a","","p1","p2"),"");
  console.log("PASS manual warehouse choice belongs to its item and counterparty");
}
{
  const first={id:"a",manual_group:"group",voucher_ref:"V",voucher_line:1,kind:"sale",party_id:"p",
    trade_date:"2026-12-01",state:"posted",sku_id:"s",quantity:3,manual_stock_id:"w"};
  const second={...first,id:"b",voucher_line:2,quantity:2,manual_stock_id:null};
  const data={permissions:["erp_view","erp_manage"],stock:[{id:"w",code:"A",warehouse:"본창고"}],
    finance:{products:[{id:"s",code:"A",unit:"개"}],entries:[second,first,{...first,id:"c",manual_group:"other"}]}};
  const used=new Map([["a",{quantity:2,pending:1}],["b",{quantity:2,pending:0}]]);
  assert.deepEqual(returnSplitRows(first,data,used),[
    "선택 1행 · 본창고 · 잔여 1개 / 원수량 3개 · 초안 1개 제외","2행 · 장부만 · 잔여 0개 / 원수량 2개"]);
  assert.equal(data.finance.entries[0],second);
  for(const permission of data.permissions)
    assert.deepEqual(returnSplitRows(first,{...data,permissions:[permission]},used),[]);
  for(const key of ["balju_order","balju_line","balju_link","movement_id","reversal_id","sku_id","party_id","trade_date","voucher_ref","voucher_line","kind"]){
    const finance={...data.finance,entries:[first,{...second,[key]:"other"}]};
    assert.deepEqual(returnSplitRows(first,{...data,finance},used),[]);
  }
  console.log("PASS return warehouse balances stay scoped to the selected manual voucher and exclude pending returns");
}
{
  const o={id:"o",kind:"sale",reference:"S",party_id:"A",sku_id:"P",manual_stock_id:"w"};
  const r={target_id:"o",kind:"sale_return",party_id:"A",sku_id:"P"};
  const stocks=[{id:"w",warehouse:"본창고"}];
  assert.match(returnStockDecision(o,r,"post",stocks),/본창고.*장부만/);
  assert.match(returnStockDecision(o,{...r,manual_stock_id:"w"},"discard",stocks),/폐기 시 재고 변동 없음/);
  assert.match(returnStockDecision({...o,manual_stock_id:null},{...r,manual_stock_id:"w"},"reverse",stocks),/재고 취소/);
  for(const key of ["balju_line","balju_link","movement_id"])
    assert.equal(returnStockDecision({...o,[key]:"linked"},r,"discard",stocks),"");
}
{
  const sale={manual_stock_id:"w1"};
  assert.equal(returnWarehouseHint(sale,"본창고",""),"원전표 창고 본창고");
  assert.equal(returnWarehouseHint(sale,"본창고","w1"),"원전표 창고 본창고");
  assert.match(returnWarehouseHint(sale,"본창고","w2"),/원전표와 다른 창고/);
  assert.equal(returnWarehouseHint(sale,null,"w2"),"");
  assert.match(returnWarehouseHint(sale,null,"",false),/원전표 창고를 선택할 수 없습니다.*장부만/);
  assert.match(returnWarehouseHint(sale,null,"w2",false),/다른 창고/);
  assert.equal(returnWarehouseHint({...sale,balju_line:"line"},null,"",false),"");
  assert.equal(returnWarehouseHint({},null,"",false),"");
  assert.equal(returnWarehouseHint({},"본창고","w2"),"");
  for(const link of ["balju_line","balju_link","movement_id"])
    assert.equal(returnWarehouseHint({...sale,[link]:"source"},"본창고","w2"),"");
  console.log("PASS manual return warehouse comparison skips linked and missing sources");
}
{
  const rows=Array.from({length:5},(_,i)=>({id:String(i),warehouse:"창고"+i,actual:1000+i,available:i,unit:"개"}));
  assert.equal(manualWarehouseHint(rows.slice(0,1),""),"");
  assert.equal(manualWarehouseHint(rows,"0",false),"");
  assert.match(manualWarehouseHint(rows,""),/창고0 · 실재고 1,000개 · 판매가능 0개[\s\S]*외 2곳/);
  const warning=manualWarehouseHint(rows,"0",true);
  assert.doesNotMatch(warning,/창고0/);
  assert.match(warning,/창고1 · 실재고 1,001개 · 판매가능 1개[\s\S]*외 1곳/);
  assert.equal(rows[0].id,"0");
  console.log("PASS manual warehouse comparison excludes selected shortage and keeps stock order");
}
{
  const base={id:"a",warehouse:"본창고",unit:"개",actual:11,available:1,reserved:10,held:0,blocked:0,safety:0};
  const other={...base,id:"b",warehouse:"보조",available:2,actual:12};
  const safety={...other,id:"c",warehouse:"제3창고",available:-1,safety:3};
  const negative={...base,id:"d",warehouse:"제4창고",actual:-1,available:-1,reserved:0};
  const list=[base,other,safety,negative];
  const alert=(id="",qty="",kind="sale")=>warehouseStockAlert(list,id,kind,qty);
  assert.match(alert(),/실재고 음수.*제4창고 · 실재고 -1개/);
  assert.match(alert("d","","purchase"),/실재고 음수/);
  assert.equal(alert("b","2"),"");
  assert.equal(alert("a","3","purchase"),"");
  assert.equal(alert("a","1"),"");
  assert.match(alert("a","3"),/판매가능 1개.*2개 부족/);
  assert.match(alert("c"),/판매가능 음수/);
  assert.doesNotMatch(alert("c"),/실재고 음수/);
  assert.match(alert("c","3"),/판매가능 -1개.*4개 부족/);
  assert.equal(alert("c","3","purchase_return"),"");
  for(const qty of ["","0","0.2","e","100000000","-2","2"])assert.equal(warehouseStockAlert([base,other],"","sale",qty),"");
  assert.match(warehouseStockAlert([base,other],"","sale","3"),/한 창고.*3개.*최대 2개/);
  assert.equal(warehouseStockAlert([base,other],"","purchase","3"),"");
  assert.equal(warehouseStockAlert([],"","sale","3"),"");
  assert.match(warehouseStockAlert([{...base,available:null}],"a","sale","3"),/재고 수량 확인/);
  assert.match(warehouseStockAlert([{...base,available:5}],"a","sale","3"),/재고 수량 확인/);
  assert.deepEqual(list.map(w=>w.id),["a","b","c","d"]);
  console.log("PASS manual stock warnings distinguish actual negatives, safety deficits and unsplit warehouse quantities");
}
import {manualKitAvailability,warehouseKitCapacity,manualKitRequirements,manualSharedParts} from "../static/erp/ledger.js";
{
  const stock=(id,warehouse="본창고",code=id)=>({id,code,warehouse,unit:"개",available:14});
  const stocks=new Map([stock("KIT"),stock("SET"),stock("PAN"),stock("LID"),stock("P2","보조","PAN")].map(s=>[s.id,s]));
  const recipes={KIT:{parts:[{stock:"PAN",qty:3},{stock:"LID",qty:1}]},SET:{parts:[{stock:"PAN",qty:1}]}};
  const kit={code:"KIT",line:{qty:"3"},unit:"개",kitLines:["소요량"]};
  const pan={code:"PAN",line:{qty:"6",manualStock:"PAN"},unit:"개"};
  const set={...kit,code:"SET"};
  const check=(items,db=stocks,rules=recipes)=>manualSharedParts(items,db,rules);
  const [short]=check([pan,kit]);
  assert.deepEqual(short.uses,[{index:0,kit:false,qty:6n},{index:1,kit:true,qty:9n}]);
  assert.equal(short.need,15n);
  assert.equal(short.missing,1n);
  assert.equal(check([kit,set])[0].need,12n);
  assert.equal(check([kit,set])[0].missing,0n);
  assert.equal(check([kit,set,pan])[0].missing,4n);
  assert.equal(check([kit,{...pan,line:{qty:"5",manualStock:"PAN"}}])[0].missing,0n);
  assert.equal(stocks.get("PAN").available,14);
  for(const other of [{...pan,line:{qty:"6"}},{...pan,line:{qty:"6",manualStock:"P2"}},
      {...pan,unit:"박스"},{...pan,warning:"중복"},{...pan,line:{qty:"0",manualStock:"PAN"}}])
    assert.deepEqual(check([kit,other]),[]);
  for(const parts of [[{stock:"P2",qty:1}], [...recipes.KIT.parts,...recipes.KIT.parts], [null], []])
    assert.deepEqual(check([kit,pan],stocks,{KIT:{parts}}),[]);
  assert.deepEqual(check([kit,pan],new Map(stocks).set("k2",stock("k2","보조","KIT"))),[]);
  assert.deepEqual(check([kit,pan],new Map(stocks).set("PAN",{...stock("PAN"),available:null})),[]);
  assert.deepEqual(check([kit,pan],stocks,{...recipes,PAN:recipes.SET}),[]);
  assert.deepEqual(check([kit,pan],stocks,{}),[]);
  console.log("PASS manual preview shares component demand only across unambiguous kit and selected warehouse rows");
}
{
  const parents=[{id:"p",warehouse:"본창고"},{id:"q",warehouse:"보조"}];
  const stocks=new Map([["a",{warehouse:"본창고",code:"PAN",name:"팬",unit:"개",available:8}],
    ["b",{warehouse:"보조",code:"PAN",name:"팬",unit:"개",available:5}]]);
  const parts=[{stock:"a",qty:3}];
  const recipes={p:{parts},q:{parts:[{stock:"b",qty:1}]}};
  const review=(rules=recipes,qty="4",kind="sale")=>manualKitRequirements(stocks,rules,parents,qty,kind).join("\n");
  assert.match(review(),/한 곳.*\n본창고 · 4세트\n.*구성 가능 2세트.*2세트 부족\n.*3 × 4 = 12개.*부족 4개/);
  assert.match(review(),/보조 · 4세트\n.*구성 가능 5세트.*요청 수량 충족\n.*1 × 4 = 4개/);
  assert.doesNotMatch(review(recipes,"4","purchase"),/판매가능|구성 가능/);
  assert.equal(review({p:{parts:[]}}),"");
  assert.equal(review(recipes,"0"),"세트 수량을 확인하세요.");
  for(const invalid of [[...parts,...parts],[{stock:"a",qty:0}],[{stock:"b",qty:1}],[{stock:"missing",qty:2}]]){
    const text=review({p:{parts:invalid}});
    assert.match(text,/구성품 창고와 수량을 확인/);
    assert.doesNotMatch(text,/×|구성 가능|판매가능/);
  }
  assert.doesNotMatch(review({p:{parts},a:{parts:[{stock:"b",qty:1}]}}),/×/);
  console.log("PASS manual kit preview separates warehouses and excludes cleared, nested and mismatched components");
}
{
  const parent={id:"kit",warehouse:"본",available:99};
  const stocks=new Map([["a",{warehouse:"본",code:"A",unit:"개",available:8}],
                        ["b",{warehouse:"본",code:"B",unit:"개",available:"2"}]]);
  const parts=[{stock:"a",qty:3},{stock:"b",qty:1}];
  assert.deepEqual(warehouseKitCapacity(stocks,parent,parts),{capacity:2n,limiting:[
    {code:"A",unit:"개",missing:1n},{code:"B",unit:"개",missing:1n}]});
  assert.equal(warehouseKitCapacity(stocks,parent,[...parts,parts[0]]),null);
  stocks.get("a").available=-2;
  assert.equal(warehouseKitCapacity(stocks,parent,parts).limiting[0].missing,5n);
  stocks.get("b").warehouse="보조";
  assert.equal(warehouseKitCapacity(stocks,parent,parts),null);
  console.log("PASS warehouse kit capacity and next lot shortages exclude parent stock");
}
{
  const stocks=new Map([["a",{available:"8"}],["b",{available:3}]]);
  const parts=[{stock:"a",qty:3},{stock:"b",qty:1}];
  const result=manualKitAvailability(stocks,parts,"4");
  assert.equal(result.capacity,2n);
  assert.deepEqual(result.shortages,[4n,1n]);
  assert.deepEqual(manualKitAvailability(stocks,parts,"2").shortages,[0n,0n]);
  assert.equal(manualKitAvailability(stocks,[...parts,parts[0]],"4"),null);
  assert.equal(manualKitAvailability(stocks,parts,"0"),null);
  stocks.get("a").available=-2;
  assert.equal(manualKitAvailability(stocks,parts,"1").capacity,0n);
  stocks.delete("b");
  assert.equal(manualKitAvailability(stocks,parts,"4"),null);
  console.log("PASS manual kit capacity uses only available units by component warehouse");
}
import {orderInputLimit,checkedInventoryHolds,gradeReference,manualItemReference,manualPriceError,batchItemReference,batchCatalogError,batchSelectionError,batchDraftLine,draftTermsError,prepareDraftTermsCheck,draftStockError,manualDecisionStockError,manualStockPreview,manualStockWarnings,manualHoldHint,returnStockLimit,returnQuantityOptions} from "../static/erp/ledger.js";
{
  const stock={id:"W",actual:23,held:6,reserved:8,blocked:1,safety:1,available:7};
  const hold={id:"H",stock_id:"W",status:"approved",quantity:6,remaining:4};
  const order={id:"O",stock_id:"W",quantity:7,shipped:2,remaining:4,returned:1};
  const second={...order,id:"O2"};
  const db={stock:[stock],holds:[hold],orders:[order,second]};
  const limit=(op,fields={},patch={})=>orderInputLimit({...db,...patch},{op,stock:"W",...fields});
  assert.equal(limit("reserve"),7);
  for(const orders of [null,[],[order],[order,order],[order,{...second,remaining:2}]])
    assert.equal(limit("reserve",{},{orders}),null);
  assert.equal(limit("reserve",{},{orders:[order,second,{...second,id:"other",stock_id:"other"}]}),7);
  assert.equal(limit("reserve",{},{holds:null}),null);
  assert.equal(limit("reserve",{},{stock:[stock,stock]}),null);
  assert.equal(limit("reserve",{},{stock:[{...stock,available:8}]}),null);
  assert.equal(limit("reserve",{},{stock:[{...stock,available:"7"}]}),7);
  assert.equal(limit("reserve",{},{stock:[{...stock,actual:100000020,available:100000004}]}),99999999);
  const empty={stock:[{...stock,safety:9,available:-1}]};
  assert.equal(limit("reserve",{},empty),0);
  assert.equal(limit("reserve",{hold:"H"},empty),4);
  for(const holds of [[],[hold,hold],[{...hold,status:"expired"}],[{...hold,stock_id:"other"}]])
    assert.equal(limit("reserve",{hold:"H"},{holds}),null);
  for(const op of ["ship","cancel"]){
    const row={order:"O"};
    assert.equal(limit(op,row,empty),4);
    assert.equal(limit(op,row,{stock:[{...stock,reserved:4}],orders:[{...order,remaining:0},second]}),0);
    for(const orders of [[],[order,order],[{...order,stock_id:"other"}],[{...order,remaining:6}],
        [{...order,remaining:-1}],[{...order,returned:3}],[{...order,shipped:"2"}]])
      assert.equal(limit(op,row,{orders:[...orders,second]}),null);
  }
  console.log("PASS new orders, hold conversions and fulfilment use separate warehouse and line balances");
}
{
  const asOf="2026-12-30T13:00:00+09:00",parties=[{id:"A",name:"거래처"},{id:"B",name:"다른 업체"}];
  const hold={id:"H",party_id:"A",party:"거래처",stock_id:"W",quantity:5,remaining:3,state:"approved",
    status:"approved",expires_at:"2026-12-31 13:00:00+09:00",soon:true,recent:false,autoReleased:false};
  const pending={...hold,id:"P",state:"pending",status:"pending",remaining:5,soon:false};
  const list=[hold,pending];
  const check=(holds,held=3,previous=list,patch={})=>checkedInventoryHolds({
    asOf,holds,stock:[{id:"W",held}],parties,...patch},previous);
  assert.deepEqual(check([],0,[]),[]);
  assert.equal(check(list),list);
  for(const rows of [null,undefined,{},[],[null],[hold],[hold,hold,pending],[pending]])
    assert.equal(check(rows),null);
  for(const patch of [{quantity:6},{party_id:"B",party:"다른 업체"},{party:"오류"},{soon:1},{recent:true},
      {autoReleased:true},{expires_at:"?"},{soon:false},{expires_at:"2027-01-01T13:00:00+09:00"}])
    assert.equal(check([{...hold,...patch},pending]),null);
  assert.equal(check(list,4),null);
  assert.equal(check(list,3,list,{parties:[...parties,parties[0]]}),null);
  assert.equal(check(list,3,list,{stock:[{id:"W",held:3},{id:"W",held:3}]}),null);
  const expired={...hold,expires_at:"2026-12-30T12:59:00+09:00",status:"expired",soon:false,autoReleased:true,recent:true};
  assert.ok(check([expired,pending],0));
  assert.equal(check([{...expired,recent:false},pending],0),null);
  assert.ok(check([{...expired,expires_at:"2026-12-29T13:00:00+09:00",recent:false},pending],0));
  assert.ok(check([{...hold,remaining:0,status:"used",soon:false},{...pending,state:"released",status:"released"}],0));
  assert.ok(check([hold,{...hold,id:"P",remaining:5}],8));
  assert.ok(check([{...hold,expires_at:"2026-12-31T13:00:00.500+09:00",soon:false},pending]));
  assert.ok(check(list));
}
{
  const stock={warehouse:"본창고",unit:"개",available:3};
  const check=(qty,max="8",s=stock,kind="purchase_return")=>returnQuantityOptions(kind,s,qty,max);
  assert.deepEqual(check("9"),{suggested:"3",draft:"8",notice:"본창고 · 재고 반영 시 최대 3개까지 반출할 수 있습니다."});
  assert.deepEqual(check("8"),{suggested:"3",draft:"",notice:"본창고 · 재고 반영 시 최대 3개까지 반출할 수 있습니다."});
  assert.deepEqual(check("9","8",{...stock,available:0}),
    {suggested:"",draft:"8",notice:"본창고 · 현재 반출할 수 있는 재고가 없습니다."});
  assert.deepEqual(check("2","8",{...stock,available:-2}),
    {suggested:"",draft:"",notice:"본창고 · 현재 반출할 수 있는 재고가 없습니다."});
  for(const q of ["","0","-1","1.2","3","100000000"])assert.deepEqual(check(q),{suggested:"",draft:"",notice:""});
  for(const max of ["","0","bad"])assert.deepEqual(check("9",max),{suggested:"",draft:"",notice:""});
  const source={suggested:"8",draft:"",notice:""};
  assert.deepEqual(check("9","8",null),source);
  assert.deepEqual(check("9","8",stock,"sale_return"),source);
  assert.deepEqual(check("9","8",{...stock,available:12}),source);
  assert.deepEqual(check("9","8",{...stock,available:8}),source);
  assert.equal(check("2000","1500",{...stock,available:1000,unit:"박스"}).notice,
    "본창고 · 재고 반영 시 최대 1,000박스까지 반출할 수 있습니다.");
  console.log("PASS purchase return separates draft correction and stock adjustment, including zero and stale limits");
}
{
  assert.equal(returnStockLimit("purchase_return",{available:3},"9"),3);
  assert.equal(returnStockLimit("purchase_return",{available:"11"},"9"),9);
  assert.equal(returnStockLimit("purchase_return",{available:-1},"9"),0);
  assert.equal(returnStockLimit("sale_return",{available:3},"9"),null);
  assert.equal(returnStockLimit("purchase_return",null,"9"),null);
  assert.equal(returnStockLimit("purchase_return",{available:3},""),null);
  console.log("PASS purchase return ceiling respects available stock and unreturned quantity");
}
{
  const stock={id:"warehouse-a",unit:"개",held:10};
  const hold={stock_id:stock.id,party_id:"s1",status:"approved",remaining:4,quantity:20};
  const holds=[hold,{...hold,remaining:2},{...hold,status:"pending",remaining:3},
    {...hold,party_id:"s2"},{...hold,stock_id:"warehouse-b"},
    ...["expired","used","released"].map(status=>({...hold,status}))]
    .map((h,i)=>({...h,id:"H"+i,state:["expired","used"].includes(h.status)?"approved":h.status,
      remaining:h.status==="used"?0:h.remaining}));
  for(const kind of ["sale","sale_return"]){
    assert.match(manualHoldHint(stock,kind,"s1",holds),/확정 홀딩 6개.*승인 대기 3개/);
    assert.equal(manualHoldHint(stock,kind,"s3",holds),"");
    assert.equal(manualHoldHint(stock,kind,null,holds),"");
  }
  assert.equal(manualHoldHint(stock,"purchase","s1",holds),"");
  for(const invalid of [[],null,[null],holds.slice(1),[...holds,holds[0]]]){
    const hint=manualHoldHint(stock,"sale","s1",invalid);
    assert.match(hint,/홀딩 확인 필요/);
    assert.doesNotMatch(hint,/확정 홀딩/);
  }
  console.log("PASS manual sales show only the current stock and party's active hold balances");
  const catalog=new Map([["pan",{code:"PAN"}]]);
  const stocks=new Map([[stock.id,{...stock,code:"PAN"}],["warehouse-b",{id:"warehouse-b",code:"PAN",unit:"개",held:4}]]);
  const a={sku:"pan",manualStock:stock.id},b={sku:"pan",manualStock:"warehouse-b"},book={sku:"pan"};
  assert.match(manualLineHoldHints([a],"sale","s1",catalog,stocks,{},[]).get(a),/홀딩 확인 필요/);
  const review=(rows,kind="sale",party="s1",kits)=>manualLineHoldHints(rows,kind,party,catalog,stocks,kits,holds);
  const hints=review([b,book,a]);
  assert.equal(hints.size,2);
  assert.match(hints.get(a),/확정 홀딩 6개.*승인 대기 3개/);
  assert.match(hints.get(b),/확정 홀딩 4개/);
  assert.doesNotMatch(hints.get(b),/승인 대기/);
  assert.equal(review([a,b],"purchase").size,0);
  assert.equal(review([a,b],"sale","s3").size,0);
  assert.equal(review([a],"sale","s1",{[stock.id]:{parts:[{}]}}).size,0);
  assert.equal(review([{...a,sku:"missing"},book]).size,0);
  assert.deepEqual([...review([a,b,{...a},{...a}]).keys()],[b]);
  console.log("PASS internal sale reviews keep hold balances tied to unique warehouse lines after sorting");
}
{
  const item={id:"p",code:"PAN",name:"팬",unit:"개"},lid={...item,id:"l",code:"LID"};
  const a={id:"a",code:"PAN",warehouse:"본창고",actual:12,available:12,held:0,reserved:0,blocked:0,safety:0,unit:"개"};
  const b={...a,id:"b",code:"LID"};
  const db={actor:4,permissions:["erp_view","erp_manage","erp_finance_view","erp_finance_write"],
    parties:[{id:"S",trade_side:"sale"}],finance:{products:[item,lid]},stock:[a,b],holds:[],componentRecipes:{}};
  const rows=[{sku:"p",manualStock:"a"},{sku:"l",manualStock:"b"}];
  const check=(patch,lines=rows)=>draftStockError(db,{...db,...patch},"S","sale",lines);
  const draft={op:"draft",kind:"sale",party:"S",...rows[0],qty:1,price:1000,tax:100};
  const checkWarehouse=prepareDraftTermsCheck(db,draft,null);
  assert.equal(checkWarehouse(db),"");
  assert.match(checkWarehouse({...db,stock:[b]}),/창고/);
  assert.match(checkWarehouse({...db,stock:[{...a,warehouse:"다른창고"},b]}),/창고/);
  assert.equal(checkWarehouse({...db,stock:[{...a,actual:4,available:4},b]}),"");
  const updated={...db,stock:[{...a,warehouse:"별관"},b]};
  const refreshed=prepareDraftTermsCheck(db,draft,null,{stock:updated});
  assert.equal(refreshed(updated),"");
  assert.match(refreshed(db),/창고/);
  const warehouseSplit=prepareDraftTermsCheck(db,{...draft,manualStock:"",extraItems:[rows[1]]},null);
  assert.match(warehouseSplit({...db,stock:[a]}),/2번째 품목 · LID 창고/);
  assert.equal(prepareDraftTermsCheck(db,{...draft,manualStock:""},null),undefined);
  const typed={...draft,manualStock:"",extraItems:[{sku:"l",qty:3,price:2961,tax:887}]};
  const verifyCombined=prepareDraftTermsCheck(db,typed,null,{totalDeal:true});
  assert.equal(verifyCombined(db),"");
  assert.match(verifyCombined({...db,permissions:["erp_finance_write","erp_finance_view"]}),/권한/);
  assert.match(verifyCombined({...db,parties:[{id:"S",trade_side:"purchase"}]}),/거래처/);
  assert.match(verifyCombined({...db,finance:{products:[item,{...lid,unit:"박스"}]}}),/2번째 품목 · LID/);
  assert.match(verifyCombined({...db,finance:{products:[item,lid,{...lid,id:"other"}]}}),/2번째 품목 · LID/);
  console.log("PASS typed inventory combined drafts check every item and party even without warehouse selection");
  console.log("PASS warehouse drafts recheck identity using the most recent stock review and preserve line numbers");
  const hold={id:"h1",stock_id:"a",party_id:"S",state:"approved",status:"approved",quantity:8,remaining:6};
  const stock=[{...a,held:6,available:6},b];
  assert.equal(check({stock,holds:[hold]}),"");
  const pending={...hold,id:"h2",status:"pending",state:"pending",remaining:8};
  const parties=[...db.parties,{id:"other",trade_side:"sale"}];
  const split=[{...hold,remaining:4},{...hold,id:"h3",party_id:"other",remaining:2},pending];
  assert.equal(check({stock,parties,holds:[...split,{...hold,id:"h4",status:"expired"},
    {...hold,id:"h5",status:"used",remaining:0},{...pending,id:"h6",state:"released",status:"released"}]}),"");
  for(const holds of [[],[null],[hold,hold],[hold,pending,pending],split.slice(1),
      ...[{id:""},{stock_id:"unknown"},{party_id:"unknown"},{quantity:5},{remaining:5},{remaining:-1},
        {remaining:6.5},{state:"pending"},{status:"unknown"},{status:"used"},{status:"pending"}]
        .map(change=>[{...hold,...change}])])
    assert.match(check({stock,parties,holds}),/홀딩/);
  const initial={...db,stock,parties,holds:split};

  const decisionRow={id:"posted",state:"posted",gross:3260,party_id:"S",sku_id:"p",kind:"sale",manual_stock_id:"a"};
  const finance={...initial.finance,entries:[decisionRow],activity:[{id:"posted",factor:1}],closedPeriods:[]};
  const review=(fields={},kind="sale")=>manualDecisionStockError(initial,{...initial,finance,...fields},[{...decisionRow,kind}]);
  assert.equal(review(),"");
  assert.equal(review({},"sale_return"),"");
  assert.match(review({finance:{...finance,entries:[decisionRow,decisionRow]}}),/식별자/);
  assert.match(review({finance:{...finance,activity:[]}}),/장부/);
  assert.match(review({holds:split.slice(1)}),/홀딩/);
  assert.match(review({stock:[{...stock[0],available:87},b]}),/재고/);
  assert.match(review({permissions:db.permissions.join(" ")}),/권한/);
  assert.match(review({parties:[{...parties[0],trade_side:"purchase"},parties[1]]}),/거래처/);
  console.log("PASS manual posting and reversal refresh validate stock, holds and unique journal rows before replacing previews");
  const update=patch=>draftStockError(initial,{...initial,...patch},"S","sale",rows);
  assert.equal(update({holds:[...split].reverse()}),"");
  assert.equal(update({holds:[...split.slice(0,2),{...pending,state:"approved",status:"approved"}],
    stock:[{...a,held:14,available:-2},b]}),"");
  assert.equal(update({holds:[{...split[0],remaining:2},...split.slice(1)],
    stock:[{...a,held:4,reserved:2,available:6},b]}),"");
  for(const holds of [split.slice(0,2),[...split.slice(0,2),{...pending,stock_id:"b"}],
      [{...split[0],party_id:"other"},...split.slice(1)],[{...split[0],quantity:9},...split.slice(1)]])
    assert.match(update({holds}),/홀딩/);
  assert.equal(draftStockError({...initial,holds:[...split,pending]},initial,"S","sale",rows),"");
  console.log("PASS manual stock reload matches active hold remainders across parties and excludes pending, used, expired and released holds");
  assert.match(check({stock:[a]}),/2번째 품목 · LID/);
  for(const change of [{warehouse:"외부"},{unit:"박스"},{code:"PAN"},{available:null}])
    assert.match(check({stock:[a,{...b,...change}]}),/2번째 품목/);
  const kit={componentRecipes:{b:{parts:[{stock:"a",qty:2}]}}};
  assert.match(check(kit),/세트 본품/);
  assert.equal(check(kit,[rows[0],{sku:"l"}]),"");
  const refreshKit=patch=>draftStockError({...db,...kit},{...db,...kit,...patch},"S","sale",[{sku:"l"}]);
  assert.equal(refreshKit({stock:[{...a,held:4,available:8},b],holds:[{...hold,remaining:4}]}),"");
  assert.match(refreshKit({stock:[{...a,held:4,available:8},b],holds:[]}),/홀딩/);
  assert.equal(refreshKit({componentRecipes:{b:{parts:[]}}}),"");
  assert.equal(refreshKit({componentRecipes:{b:{parts:[{stock:"a",qty:4}]}}}),"");
  for(const patch of [{stock:[a]},{stock:[b]},{stock:[{...a,available:null},b]},{stock:[{...a,warehouse:"외부"},b]},
      {stock:[{...a,unit:""},b]},{componentRecipes:{}},{componentRecipes:{b:{}}},
      {componentRecipes:{b:{parts:[{stock:"a",qty:0}]}}},{componentRecipes:{b:{parts:[null]}}},
      {componentRecipes:{b:{parts:[{stock:"a",qty:1},{stock:"a",qty:2}]}}}])
    assert.match(refreshKit(patch),/1번째 품목 · LID 창고 재고와 구성품/);
  assert.match(check({finance:{products:[item]}}),/품목 정보/);
  assert.match(check({holds:null}),/홀딩/);
  assert.match(check({actor:7}),/사용자/);
  assert.match(check({permissions:db.permissions.filter(p=>p!=="erp_manage")}),/권한/);
  assert.match(check({parties:[]}),/거래처/);
  for(const patch of [{stock:[a,b,a]},{stock:[a,b,{...b,id:"other"}]},{stock:[a,b,null]},
      {stock:[a,{...b,held:-1,available:13}]},{stock:[a,{...b,available:999}]},
      {finance:{products:[item,lid,{...item,id:"other"}]}},{itemProfiles:[{code:"PAN",tax_free:true}]},
      {parties:[...db.parties,...db.parties]},{parties:[{...db.parties[0],code:"other"}]}])
    assert.ok(check(patch));
  assert.equal(check({stock:[a,{...b,safety:13,available:-1}]}),"");
  assert.equal(check({stock:[a,b,{...a,id:"new",warehouse:"제2창고"}]}),"");
  assert.match(refreshKit({stock:[{...a,blocked:1},b]}),/구성품/);
  console.log("PASS stock reload verifies party, item tax, warehouse uniqueness and saleable stock including kit components");
  console.log("PASS draft stock refresh validates all selected warehouses and preserves ledger-only kits");
}
{
  const stock={actual:25,available:11,held:5,reserved:4,blocked:3,safety:2,unit:"개"};
  const view=(kind,qty,undo=false)=>manualStockPreview(stock,kind,qty,undo);
  const warehouses=new Map([["A",stock],["B",{...stock,available:1}]]);
  const manual=[{manualStock:"A",qty:"2"},{manualStock:"B",qty:"2"},{qty:"100"}];
  assert.deepEqual(manualStockWarnings(manual,"sale",warehouses),[1]);
  const reordered=[manual[1],manual[0],manual[2]];
  assert.deepEqual(manualStockWarnings(reordered,"sale",warehouses),[0]);
  assert.deepEqual(manualStockWarnings(reordered.slice(1),"sale",warehouses),[]);
  assert.deepEqual(manualStockWarnings(manual,"sale",warehouses),[1]);
  assert.deepEqual(manualStockWarnings(manual.slice(1),"sale",warehouses),[0]);
  assert.deepEqual(manualStockWarnings(manual,"purchase",warehouses),[]);
  console.log("PASS manual lines flag warehouse shortages independently of ledger-only rows");
  const catalog=new Map([["pan",{code:"PAN"}]]);
  const stocks=new Map([["A",{...stock,code:"PAN"}],["B",{...stock,code:"PAN",available:1,actual:15}]]);
  const line={sku:"pan",memo:"팬",qty:"2",price:"1000",tax:"200",manualStock:"A"};
  const other={...line,manualStock:"B"},book={...line,manualStock:""};
  const project=(lines,kind="sale",recipes)=>manualStockProjections(lines,kind,true,catalog,stocks,recipes);
  const sale=project([line,other,book]);
  assert.equal(sale.size,1);
  assert.match(sale.get(line),/실재고 25 → 23개.*판매가능 11 → 9개/);
  const buy=project([book,other,line],"purchase");
  assert.equal(buy.size,2);
  assert.match(buy.get(other),/실재고 15 → 17개.*판매가능 1 → 3개/);
  assert.equal(project([line,book],"sale",{A:{parts:[{}]}}).size,0);
  assert.equal(project([line,{...line}]).size,0);
  assert.equal(project([line,{...book,tax:""}]).size,0);
  assert.equal(project([{...line,sku:"unknown"},book]).size,0);
  assert.equal(project([line,book],"sale_return").size,0);
  assert.equal(project([line,{...book,qty:"1",price:"999999999000",tax:"0"}]).size,0);
  console.log("PASS warehouse projections follow the editable line and exclude kits, ledger-only, blocked and incomplete rows");
  for(const [kind,undo] of [["sale",false],["purchase_return",false],["purchase",true]]){
    const allowed=view(kind,"11",undo),short=view(kind,12,undo);
    assert.match(allowed.text,/실재고 25 → 14개.*판매가능 11 → 0개/);
    assert.equal(allowed.warning,false);
    assert.equal(short.warning,true);
    assert.match(short.text,/판매가능 1개 부족/);
    assert.match(short.text,/홀딩 5.*예약 4.*검수 대기 3.*안전재고 2/);
    assert.ok(!short.text.includes("→"));
  }
  for(const [kind,undo] of [["sale",true],["purchase_return",true],["purchase",false]]){
    assert.match(view(kind,2,undo).text,/실재고 25 → 27개.*판매가능 11 → 13개/);
  }
  assert.match(view("sale_return",4).text,/실재고 25 → 29개.*판매가능 11 → 11개.*검수 대기 3 → 7개/);
  assert.match(view("sale_return",3,true).text,/실재고 25 → 22개.*판매가능 11 → 11개.*검수 대기 3 → 0개/);
  assert.match(view("sale_return",4,true).text,/검수 대기 1개 부족/);
  assert.match(view("sale_return",4,true).text,/반입 취소 불가[\s\S]*검수 대기 4개를 판매가능 재고로 대체할 수 없습니다/);
  assert.doesNotMatch(view("sale_return",3,true).text,/취소 불가/);
  assert.match(view("sale_return",3,true).text,/검수·폐기/);
  assert.doesNotMatch(view("sale_return",3).text,/검수·폐기/);
  for(const qty of ["",0,"1e2","1.5","-10","100000000"])assert.equal(view("sale",qty),null);
  assert.equal(view("income",3),null);
  assert.equal(manualStockPreview(null,"sale",3),null);
  assert.equal(manualStockPreview({...stock,available:undefined},"sale",3),null);
  assert.equal(stock.available,11);
  console.log("PASS manual inventory preview checks available vs inspection stock, exact quantities and reverse effects");
}
import {batchReferenceValues,batchPriceOnly,batchAdjustmentTotals,normalizePriceRate} from "../static/erp/desktop.js";
{
  const apply=(value,mode)=>{
    const rate={value},direction={value:mode};
    normalizePriceRate(rate,direction);
    return [rate.value,direction.value];
  };
  assert.deepEqual(apply("-10","add"),["10","subtract"]);
  assert.deepEqual(apply("−0.25","subtract"),["0.25","subtract"]);
  assert.deepEqual(apply("+99.99","subtract"),["99.99","add"]);
  assert.deepEqual(apply("-10","lineDiscount"),["-10","lineDiscount"]);
  for(const invalid of ["10","-","--2","1-2","-100","-1e2","-1.234"])
    assert.deepEqual(apply(invalid,"add"),[invalid,"add"]);
  console.log("PASS signed rates select a single markup or discount without changing fixed amounts");
}
{
  const rows=[{reference:{qty:3,price:1500}},{reference:{qty:2,price:105}}];
  const totals=direction=>batchAdjustmentTotals(rows,row=>({
    qty:String(row.reference.qty),price:String(adjustedUnitPrice(String(row.reference.price),"10",direction).result)
  }));
  assert.deepEqual(totals("subtract"),{before:4710n,after:4240n,difference:-470n});
  assert.deepEqual(totals("add"),{before:4710n,after:5182n,difference:472n});
  assert.equal(batchAdjustmentTotals(rows,()=>null),null);
  console.log("PASS selected catalog totals use adjusted integer prices before multiplication");
}
{
  const line={qty:"7",price:"",edited:true,reference:{price:1500,qty:3}};
  assert.deepEqual(batchPriceOnly(line),{price:"1500"});
  for(const change of [{qty:"0"},{price:"1900"},{reference:null},{reference:{price:0}},{reference:{price:200000000000}}])
    assert.equal(batchPriceOnly({...line,...change}),null);
  assert.equal(batchPriceOnly(line,"5"),null);
  const untouched={qty:"1",price:"",reference:{price:1500,qty:null}};
  assert.deepEqual(batchPriceOnly(untouched),{price:"1500"});
  assert.equal(batchPriceOnly({...untouched,reference:line.reference}),null);
  assert.equal(batchReferenceValues(untouched,untouched.reference),null);
  assert.equal(batchPriceOnly(untouched,"5"),null);
  console.log("PASS price-only catalog choice preserves manual quantity and never overwrites price");
}
{
  const profile={code:"K",purchase_price:1500,quantity:3,grades:[{price:1000,qty:1},{price:2300,qty:5}]};
  const db={permissions:["erp_view"],parties:[{id:"P",trade_side:"purchase"},{id:"S",trade_side:"sale"}],
    finance:{products:[{id:"k",code:"K",unit:"개"}],partyGrades:{S:2}},itemProfiles:[profile]};
  const ref=(party_id="S",kind="sale")=>batchItemReference(db,{party_id,kind,sku_id:"k"});
  const row={qty:"1",price:""};
  assert.deepEqual(batchReferenceValues(row,ref()),{qty:"5",price:"2300"});
  assert.deepEqual(batchReferenceValues(row,ref("P","purchase")),{qty:"3",price:"1500"});
  assert.equal(ref("P"),null);
  assert.equal(ref("S","sale_return"),null);
  for(const edit of [{edited:true},{qty:"6"},{price:"50"},{qty:""}]){
    assert.equal(batchReferenceValues({...row,...edit},ref()),null);
  }
  db.finance.privateItems=[{party_id:"S",side:"sale",sku_id:"k",active:true}];
  assert.equal(ref(),null);
  assert.equal(ref("P","purchase").price,1500);
  db.finance.privateItems[0].suspended=true;
  assert.equal(ref().qty,5);
  profile.grades[1]={qty:null,price:2300};
  profile.quantity=null;
  for(const [reference,price] of [[ref(),"2300"],[ref("P","purchase"),"1500"]]){
    assert.equal(reference.qty,null);
    assert.equal(batchReferenceValues(row,reference),null);
    assert.deepEqual(batchPriceOnly({...row,qty:"4",edited:true,reference}),{price});
  }
  db.finance.privateItems[0].suspended=false;
  assert.equal(ref(),null);
  db.finance.privateItems[0].suspended=true;
  for(const entry of [{price:0,qty:2},{price:450,qty:null},{qty:2,price:null},{qty:2,price:5e11}]){
    profile.grades[1]=entry;
    assert.equal(batchReferenceValues(row,ref()),null);
  }
  db.permissions=[];
  assert.equal(ref("P","purchase"),null);
  console.log("PASS bulk references pair catalog or matching sales grade only on untouched rows without private prices");
}
{
  const item={id:"p",code:"P",unit:"개"};
  const profile={code:"P",purchase_price:1500,quantity:3,grades:[{price:1000,qty:4},{price:2300,qty:5}]};
  const db={permissions:["erp_view"],parties:[{id:"B",trade_side:"purchase"},{id:"S",trade_side:"sale"}],
    finance:{products:[item],partyGrades:{S:2}},itemProfiles:[profile]};
  const ref=(party_id,kind)=>manualItemReference(db,{party_id,kind,sku_id:"p"});
  assert.deepEqual(ref("B","purchase"),{label:"품목대장 매입",price:1500,qty:3,unit:"개"});
  assert.deepEqual(ref("S","sale"),{label:"2등급",price:2300,qty:5,unit:"개"});
  assert.equal(ref("S","purchase"),null);
  assert.equal(ref("B","sale"),null);
  assert.equal(ref("S","sale_return"),null);
  profile.grades[1].qty=0;
  assert.equal(ref("S","sale").qty,null);
  profile.grades[1].price=null;
  assert.equal(ref("S","sale").warning,"단가 미등록");
  profile.purchase_price=0;
  assert.equal(ref("B","purchase").warning,"등록 단가 0원");
  profile.purchase_price=null;
  assert.equal(ref("B","purchase").warning,"단가 미등록");
  db.permissions=[];
  assert.equal(ref("S","sale"),null);
  assert.equal(ref("B","purchase"),null);
  console.log("PASS manual reference separates purchase and sales grade, missing and zero prices, scope and permission");
}
{
  const product={id:"k",code:"K",name:"냄비",unit:"개"};
  const p={code:"K",quantity:3,purchase_price:3000,grades:[{qty:4,price:4000}]};
  const other={code:"K",quantity:7,purchase_price:5000,grades:[{qty:6,price:6400}]};
  for(const kind of ["purchase","sale"]){
    const scope={party_id:"P",kind,sku_id:"k"};
    const db={permissions:["erp_view"],stock:[],finance:{products:[product],privateItems:[]},
      parties:[{id:"P",code:"A",trade_side:kind}],itemProfiles:[p]};
    for(const itemProfiles of [[p,other],[other,p]]){
      const invalid={...db,itemProfiles};
      assert.equal(manualItemReference(invalid,scope).warning,"품목대장 확인 필요");
      assert.equal(batchItemReference(invalid,scope),null);
      assert.equal(gradeReference(invalid,scope),null);
      for(const selection of [null,"k"]){
        const [entry]=voucherProducts(invalid,kind,"P",selection);
        assert.deepEqual(entry[3].labels,["품목대장 확인 필요 · 동일 품목코드 중복"]);
      }
    }
    const unrelated={...db,itemProfiles:[p,{...p,code:"X"},{...other,code:"X"}]};
    assert.equal(batchItemReference(unrelated,scope).price,kind==="purchase"?3000:4000);
    assert.equal(batchItemReference({...db,parties:[...db.parties,...db.parties]},scope),null);
    const duplicate={...db,finance:{...db.finance,products:[product,{...product,id:"other"}]}};
    assert.equal(batchItemReference(duplicate,scope),null);
  }
  console.log("PASS conflicting catalogue rows cannot supply the picker, single or batch trade prices");
}
{
  const item={id:"p",code:"PAN",name:"팬",unit:"개"};
  const profile={code:"PAN",purchase_price:1500,quantity:3,grades:[{price:1800,qty:5},{price:1800,qty:5}]};
  const db={actor:1,permissions:["erp_view","erp_finance_view","erp_finance_write"],
    parties:[{id:"S",trade_side:"sale"},{id:"B",trade_side:"purchase"}],itemProfiles:[profile],
    finance:{products:[item],partyGrades:{S:1},privateItems:[],privateBooks:[]}};
  const fresh=fields=>({...db,itemProfiles:[{...profile,...fields}]});
  const finance=fields=>({...db,finance:{...db.finance,...fields}});
  const pair={sku:"p",qty:"3",price:"1500",catalogTerms:{qty:"3",price:"1500"}};
  const manual={sku:"other",qty:"1",price:"1500"};
  const check=(data,line=pair)=>batchCatalogError(db,data,"B","purchase",[manual,line]);
  assert.equal(check(db),"");
  assert.match(check(fresh({quantity:5})),/2번째 품목 · PAN · 기준 수량/);
  assert.match(check(fresh({purchase_price:1600})),/기준 단가/);
  const qtyOnly={...pair,price:"890",catalogTerms:{qty:"3"}};
  const priceOnly={...pair,qty:"8",catalogTerms:{price:"1500"}};
  assert.equal(check(fresh({purchase_price:null}),qtyOnly),"");
  assert.equal(check(fresh({quantity:null}),priceOnly),"");
  assert.match(check(fresh({quantity:6}),qtyOnly),/기준 수량/);
  assert.match(check(fresh({purchase_price:0}),priceOnly),/기준 단가/);
  assert.equal(check(fresh({purchase_price:1400,quantity:5}),{...pair,catalogTerms:undefined}),"");
  const adjusted={...pair,price:"1350",catalogTerms:{qty:"3",price:"1350",adjustment:{percent:"10",direction:"subtract"}}};
  assert.equal(check(db,adjusted),"");
  assert.match(check(fresh({purchase_price:1499}),adjusted),/기준 단가/);
  assert.match(check(db,{...adjusted,price:"1500"}),/기준 단가/);
  console.log("PASS batch registration checks only retained quantity, original price and its chosen adjustment");
  const scope={kind:"purchase",party:"B"};
  const selected={...scope,sku:"p",qty:"3",price:"1350",catalogLabel:"품목대장 매입 · 10% 할인",
    qtyOrigin:"품목대장",catalogPair:true,adjustment:adjusted.catalogTerms.adjustment};
  const live=(line,terms)=>batchDraftLine(scope,line,terms);
  const retained=checkAppliedTerms(selected,{...selected,qty:"8"}).keep;
  const edited=live({sku:"p",qty:8,price:1350},retained);
  assert.deepEqual(edited.catalogTerms,{price:"1350",adjustment:selected.adjustment});
  assert.equal(check(fresh({quantity:42}),edited),"");
  assert.match(check(fresh({purchase_price:1499}),edited),/기준 단가/);
  const typed=checkAppliedTerms(selected,{...selected,price:"875"}).keep;
  assert.equal(typed.adjustment,undefined);
  assert.deepEqual(live(adjusted,typed).catalogTerms,{qty:"3"});
  assert.equal(check(fresh({purchase_price:1600}),live(adjusted,typed)),"");
  assert.match(check(fresh({quantity:42}),live(adjusted,typed)),/기준 수량/);
  const applied={...scope,sku:"p",price:"1500",catalogLabel:"품목대장 매입"};
  assert.deepEqual(live(pair,applied).catalogTerms,{price:"1500"});
  assert.match(check(fresh({purchase_price:1600}),live(pair,applied)),/기준 단가/);
  for(const changed of [{kind:"sale"},{party:"S"},{sku:"other"},{price:"1350"}, {catalogLabel:null}]){
    assert.equal(live(pair,{...applied,...changed}).catalogTerms,undefined);
  }
  console.log("PASS draft catalogue checks follow retained line terms after edits and explicit re-selection");
  const sale={sku:"p",qty:"5",price:"1800",catalogTerms:{qty:"5",price:"1800"}};
  assert.equal(batchCatalogError(db,db,"S","sale",[sale]),"");
  assert.match(batchCatalogError(db,finance({partyGrades:{S:2}}),"S","sale",[sale]),/등급/);
  const quote={id:"buy-q",sku_id:"p",party_id:"B",side:"purchase",active:true,suspended:false};
  assert.match(check(finance({privateItems:[quote]})),/전용품목/);
  const privateRow={...quote,revision:1,alias:"전용팬",quantity:2,price:2100};
  const withQuote=finance({privateItems:[privateRow]});
  const concurrent=(data,rows=[live(pair,applied)])=>batchCatalogError(withQuote,data,"B","purchase",rows,{draft:true});
  assert.equal(concurrent(withQuote),"");
  assert.match(batchCatalogError(withQuote,withQuote,"B","purchase",[pair]),/전용품목/);
  assert.match(concurrent(finance({privateItems:[{...privateRow,revision:2}]})),/전용품목/);
  assert.match(concurrent(db),/전용품목/);
  const reprice={...withQuote,itemProfiles:[{...profile,purchase_price:1600}]};
  assert.match(concurrent(reprice,[live(adjusted,typed),live(pair,applied)]),/2번째 품목 · PAN · 기준 단가/);
  assert.match(concurrent({...withQuote,itemProfiles:[{...profile,quantity:42}]},[live(pair,applied),live(adjusted,typed)]),/2번째 품목 · PAN · 기준 수량/);
  console.log("PASS split lines keep distinct checks and explicit catalogue choices still verify competing private quotes");
  const privateTerms={...scope,sku:"p",qty:"2",price:"2100",qtyOrigin:"전용품목",privatePriceOrigin:true};
  const direct=(changed,values)=>draftTermsError(withQuote,changed,scope,[live({sku:"p",...values},privateTerms)]);
  for(const row of [{qty:2,price:1600},{qty:1,price:2100},{qty:2,price:2100}]){
    assert.equal(direct(withQuote,row),"");
    assert.match(direct(db,row),/전용품목/);
  }
  assert.equal(direct(db,{qty:1,price:1600}),"");
  assert.match(draftTermsError(db,fresh({purchase_price:1600}),scope,[live(pair,applied)]),/기준 단가/);
  assert.equal(draftTermsError(db,fresh({quantity:9}),scope,[live(pair,applied)]),"");
  console.log("PASS explicit non-bulk prices and private quantities are verified until manually replaced");
  assert.equal(check(finance({privateItems:[{...quote,suspended:true}]})),"");
  assert.equal(check(finance({privateItems:[{...quote,party_id:"S",side:"sale"}]})),"");
  assert.match(check(finance({products:[{...item,unit:"세트"}]})),/단위/);
  assert.match(check(fresh({tax_free:true})),/과세/);
  assert.match(check({...db,actor:2}),/사용자/);
  assert.match(check({...db,permissions:[]}),/권한/);
  assert.match(check({...db,parties:[]}),/거래처/);
  for(const change of [{code:"renamed"},{name:"변경"}]){
    const parties=db.parties.map(p=>p.id==="B"?{...p,...change}:p);
    assert.match(check({...db,parties}),/2번째 품목 · PAN · 거래처/);
    assert.equal(check({...db,parties},manual),"");
  }
  assert.match(check(finance({privateItems:undefined})),/전용품목/);
  assert.match(check(finance({privateBooks:undefined})),/2번째 품목 · PAN · 전용품목/);
  assert.equal(check(finance({privateBooks:undefined}),manual),"");
  assert.match(check(finance({products:[item,{...item,unit:"다른 단위"}]})),/품목 정보/);
  assert.match(check({...db,itemProfiles:[profile,{...profile,price:1}]}),/품목 정보/);
  console.log("PASS batch registration rechecks item identity, grade, private eligibility and user scope");
}
{
  const lid={id:"l",code:"LID",name:"뚜껑",unit:"개"},pan={id:"p",code:"PAN",name:"팬",unit:"개"};
  const profile={code:"PAN",purchase_price:3000,quantity:3};
  const party={id:"A",trade_side:"purchase",code:"B1",name:"매입처"};
  const db={actor:7,permissions:["erp_view","erp_finance_view","erp_finance_write"],parties:[party],
    finance:{products:[pan,lid],privateItems:[],privateBooks:[]},itemProfiles:[profile]};
  const basis={sku:"p",qty:"5",price:"3000",catalogTerms:{price:"3000"}};
  const manual={sku:"l",qty:"6",price:"2345",itemNote:"비고"};
  const check=(fields,lines=[basis,manual])=>batchSelectionError(db,{...db,...fields},"A","purchase",lines);
  const changed=items=>({finance:{...db.finance,products:items}});
  for(const lines of [[basis,manual],[manual]]){
    const prefix=lines.length+"번째 품목 · LID";
    for(const items of [[pan],[pan,lid,lid],[pan,{...lid,unit:"박스"}],[pan,{...lid,code:"LID2"}]])
      assert.ok(check(changed(items),lines).startsWith(prefix));
    assert.match(check({itemProfiles:[profile,{code:"LID",tax_free:true}]},lines),/과세/);
    assert.match(check({parties:[{...party,trade_side:"sale"}]},lines),/거래처/);
    assert.match(check({actor:8},lines),/사용자/);
    assert.equal(check({itemProfiles:[{...profile,quantity:9},{code:"LID",purchase_price:4500,quantity:3}]},lines),"");
  }
  assert.match(check({},[manual,manual]),/중복/);
  assert.match(check({itemProfiles:[{...profile,purchase_price:3200}]}),/기준 단가/);
  assert.equal(check({itemProfiles:[{...profile,purchase_price:3200}]},[manual]),"");
  console.log("PASS typed and mixed bulk selections retain manual values but recheck identity, tax and units");
  const quote={id:"q",revision:1,alias:"뚜껑",party_id:"A",side:"purchase",sku_id:"l",
    quantity:2,price:2100,active:true,suspended:false};
  const current={...db,finance:{...db.finance,privateItems:[quote]}};
  const recheck=items=>batchSelectionError(current,{...current,finance:{...current.finance,privateItems:items}},
    "A","purchase",[basis,manual]);
  assert.equal(recheck([quote]),"");
  for(const update of [{revision:2},{alias:"다른 명칭"},{price:2400},{quantity:1},{suspended:true},{active:false}]){
    assert.match(recheck([{...quote,...update}]),/2번째 품목 · LID · 전용품목/);
  }
  for(const items of [[],[quote,quote],undefined])assert.match(recheck(items),/전용품목/);
  assert.match(check({finance:current.finance}),/2번째 품목 · LID · 전용품목/);
  assert.equal(recheck([quote,{...quote,id:"q2",side:"sale",price:999}]),"");
  assert.equal(recheck([quote,{...quote,id:"q3",party_id:"B",price:999}]),"");
  assert.equal(recheck([quote,{...quote,id:"q4",sku_id:"other",price:999}]),"");
  console.log("PASS a manual bulk override keeps its typed price only against the comparison actually reviewed");
}
{
  const item={id:"p",code:"P",unit:"개",name:"팬"};
  const profile={code:"P",purchase_price:1500,quantity:3,grades:[{price:1700,qty:2},{price:1700,qty:2}]};
  const sale={party_id:"S",sku_id:"p",kind:"sale"},buy={party_id:"B",sku_id:"p",kind:"purchase"};
  const quote={id:"q",revision:2,alias:"전용",party_id:"S",sku_id:"p",side:"sale",price:1800,quantity:4,active:true,suspended:false};
  const db={actor:3,permissions:["erp_view","erp_finance_view","erp_finance_write"],
    parties:[{id:"B",trade_side:"purchase"},{id:"S",trade_side:"sale"}],
    finance:{products:[item],partyGrades:{S:1},privateItems:[quote],privateBooks:[]},itemProfiles:[profile]};
  const withFinance=updates=>({...db,finance:{...db.finance,...updates}});
  const catalog=(scope,fresh)=>manualPriceError(db,fresh,scope,{reference:manualItemReference(db,scope)});
  assert.equal(catalog(sale,db),"");
  assert.equal(catalog(buy,db),"");
  const offer={...quote,party_id:"B",side:"purchase",id:"buy-offer"};
  assert.match(catalog(buy,withFinance({privateItems:[offer]})),/전용품목/);
  assert.equal(catalog(buy,withFinance({privateItems:[{...offer,suspended:true}]})),"");
  assert.equal(catalog(sale,withFinance({privateItems:[quote,offer]})),"");
  assert.match(catalog(sale,withFinance({privateItems:[]})),/전용품목/);
  for(const patch of [{revision:3},{price:1801},{quantity:5},{alias:"변경"},{suspended:true}])
    assert.match(catalog(sale,withFinance({privateItems:[{...quote,...patch}]})),/전용품목/);
  console.log("PASS manual catalog rechecks private terms for the same party, side and item only");
  assert.match(catalog(sale,withFinance({partyGrades:{S:2}})),/품목대장/);
  for(const change of [{quantity:1},{purchase_price:1530},{purchase_price:0}]){
    const fresh={...db,itemProfiles:[{...profile,...change}]};
    assert.match(catalog(buy,fresh),/품목대장/);
    assert.equal(catalog(sale,fresh),"");
  }
  assert.match(catalog(sale,{...db,actor:4}),/사용자/);
  assert.match(catalog(buy,{...db,permissions:["erp_view"]}),/권한/);
  assert.match(catalog(buy,withFinance({products:[{...item,unit:"세트"}]})),/단위/);
  assert.match(catalog(sale,{...db,itemProfiles:[{...profile,tax_free:true}]}),/과세/);
  console.log("PASS recheck catalogue defaults by party grade or purchase price without crossing sides");
  const selected=(fresh,scope=sale)=>manualPriceError(db,fresh,scope,{quote});
  assert.equal(selected(db),"");
  assert.equal(selected(db,{...sale,sku_id:"previous"}),"");
  assert.match(selected(db,buy),/전용품목/);
  for(const patch of [{active:false},{suspended:true},{side:"purchase"},{party_id:"X"},{sku_id:"X"},
      {id:"new"},{revision:3},{alias:"변경"},{quantity:5},{price:1850}])
    assert.match(selected(withFinance({privateItems:[{...quote,...patch}]})),/전용품목/);
  assert.match(selected(withFinance({privateItems:[]})),/전용품목/);
  assert.match(selected(withFinance({products:[]})),/품목 정보/);
  assert.match(selected({...db,parties:[...db.parties,{...db.parties[1],code:"other"}]}),/거래처/);
  assert.match(selected(withFinance({privateItems:[quote,{...quote,id:"second"}]})),/전용품목/);
  assert.match(selected(withFinance({privateItems:[quote,{...offer,id:quote.id}]})),/전용품목/);
  assert.match(selected(withFinance({privateBooks:[{party_id:"S",side:"sale",enabled:false}]})),/전용품목/);
  const enabled={party_id:"S",side:"sale",enabled:true};
  for(const privateBooks of [[enabled,enabled],[{...enabled,enabled:null}],[null],null])
    assert.match(selected(withFinance({privateBooks})),/전용품목/);
  assert.equal(selected(withFinance({privateItems:[offer,quote]})),"");
  for(const patch of [{privateBooks:undefined},{privateItems:[{...quote,suspended:undefined}]}]){
    assert.match(selected(withFinance(patch)),/전용품목/);
    assert.match(catalog(sale,withFinance(patch)),/전용품목/);
  }
  assert.equal(selected(withFinance({privateItems:[quote,{...offer,suspended:undefined}]})),"");
  assert.equal(selected(withFinance({privateItems:[quote,{...quote,id:"other",sku_id:"k",suspended:undefined}]})),"");
  assert.equal(selected(db),"");
  console.log("PASS recheck requires the private book list and the chosen item suspension flag");
  assert.match(catalog(sale,withFinance({products:[item,{...item,id:"different"}]})),/품목 정보/);
  assert.match(catalog(buy,withFinance({privateItems:null})),/전용품목/);
  console.log("PASS private item picker verifies the chosen SKU, party, side, revision and availability");
}
import {settlementPlanReview,paymentSelectionReview} from "../static/erp/ledger.js";
{
  const trade={kind:"sale",party_id:"s",id:"A",payment_plan:{method:"cash",book:"1"}};
  const receipt={kind:"receipt",target_id:"A",party_id:"s",book_id:"1",payment_method:"cash"};
  assert.equal(settlementPlanReview(receipt,trade),"방법 일치 · 장부 일치");
  assert.equal(paymentSelectionReview(trade.payment_plan,"cash","",true),"방법 일치 · 장부 미선택");
  assert.equal(paymentSelectionReview(trade.payment_plan,"cash","2",true),"방법 일치 · 장부 다름");
  assert.equal(paymentSelectionReview(trade.payment_plan,"bank","1",true),"방법 다름 · 장부 일치");
  assert.equal(settlementPlanReview({...receipt,book_id:"2",payment_method:"bank"},trade),"방법 다름 · 장부 다름");
  assert.equal(settlementPlanReview({...receipt,payment_method:null},trade),"방법 비교 불가 · 장부 일치");
  for(const change of [{party_id:"p"},{kind:"payment"},{target_id:"B"},{kind:"sale_refund"}])
    assert.equal(settlementPlanReview({...receipt,...change},trade),"");
  console.log("PASS settlement comparison requires matching trade, direction and party");
}
import {partyLedgerLookup} from "../static/erp/ledger.js";
{
  const row={entry:{trade_date:"2026-12-01",effective_on:"2026-12-03",reference:"QB1"},
    skuCode:"A-028",search:["거래일:20261203 품목코드:A-02 가상"]};
  const hit=q=>partyLedgerLookup(q,[])(row);
  assert.ok(hit("거래일:20261201 반영일：2026-12-03 품목코드:A-028 전표번호:QB1 가상"));
  for(const q of ["거래일:20261203","반영일:20261201","품목코드:A-02","품목코드:","품목코드:a-028","거래일:2026-12"])
    assert.equal(hit(q),false);
}
{
  const entry={kind:"purchase",sku_id:"a",quantity:20,price:1000,gross:22000,tax:2000,factor:-1};
  const hit=(q,edit={})=>ledgerLineLookup(q)({entry:{...entry,...edit},search:["수량:2 단가:1,00원 세액:0"]});
  assert.ok(hit("수량:020 단가：1,000원 공급가:20000 세액:2,000 합계:22000"));
  assert.ok(hit("세액:0",{tax:0,state:"draft"}));
  assert.ok(hit("합계:22000",{kind:"receipt",sku_id:null}));
  for(const q of ["수량:2","수량:20원","단가:1,00원","세액:0","공급가:22000","합계:20000","합계:"])
    assert.equal(hit(q),false);
  assert.equal(hit("수량:20",{kind:"receipt",sku_id:null}),false);
  assert.equal(hit("공급가:20000",{tax:null}),false);
  assert.ok(hit("합계:20,000원±10% 공급가:20000+-0% 단가:999+/-1%"));
  assert.ok(hit("합계:20000±10%",{gross:18000}));
  for(const q of ["합계:20000±9.9999%","수량:20±10%","합계:20000±%","합계:20,00±10%","합계:20000±101%","합계:20000±10"])
    assert.equal(hit(q),false);
  assert.equal(hit("세액:100±100%",{tax:null}),false);
  assert.ok(hit("세액:100±100%",{tax:0}));
  assert.equal(hit("단가:500±0.1%",{price:501}),false);
}
console.log("PASS exact ledger line amounts distinguish supply, tax and gross even for reversals");
console.log("PASS exact item and source or posting date filters ignore incidental memo matches");
{
  const moves=new Map([["M",{operation:"return",party_id:"S",sku_id:"P",line_ref:"R1"}]]);
  const entry={party_id:"S",party_code:"S1",sku_id:"P",movement_id:"M",kind:"sale_return",reference:"A1",balju_line:"B1"};
  const hit=(q,edit={})=>partyLedgerLookup(q,[],moves)({entry:{...entry,...edit},search:["물류행:R1"]});
  assert.ok(hit("물류행：R1 주문행:B1 전표번호:A1 거래처코드:S1",{factor:-1}));
  for(const token of ["물류행:","물류행:r1","물류행:R","물류행:R1 물류행:R2","주문행:R1"])assert.ok(!hit(token));
  for(const edit of [{sku_id:"I"},{party_id:"T"},{movement_id:null},{kind:"sale"}])assert.ok(!hit("물류행:R1",edit));
  console.log("PASS party ledger distinguishes logistics and Balju lines including reversals");
}
{
  const parties=[{id:"p",trade_side:"purchase"},{id:"s",trade_side:"sale"}];
  const base={party_id:"p",party_code:"P1",kind:"purchase",remaining:10000,state:"posted",balju_order:"A1"};
  const hit=(q,edit={})=>partyLedgerLookup(q,parties)({entry:{...base,...edit},search:["동명"]});
  assert.ok(hit("동명 거래처구분:매입처 현재미결：10,000원 거래처코드:P1 주문번호:A1"));
  for(const q of ["거래처구분:매출처","현재미결:10,00","현재미결:","현재미결:있음 주문번호:A2","거래처구분:기타"])assert.ok(!hit(q));
  for(const edit of [{remaining:0},{remaining:null},{kind:"payment"},{reversal_id:"r"},{state:"draft"}])
    assert.ok(!hit("현재미결:있음",edit));
  assert.ok(hit("현재미결:0",{remaining:0}));
  assert.ok(hit("거래처구분:매출처 현재미결:있음",{party_id:"s",kind:"sale"}));
  assert.ok(hit("거래처구분:매입처",{kind:"payment"}));
  const paid={kind:"payment",payment_method:"cash",payment_plan:{method:"bank"}};
  assert.ok(hit("결제구분:지급 결제방법：현금 거래처코드:P1 주문번호:A1",paid));
  assert.ok(hit("결제구분:수금 결제방법:은행",{kind:"receipt",payment_method:"bank"}));
  assert.ok(hit("결제방법:미기록",{kind:"receipt",book:"현금"}));
  assert.ok(hit("결제예정:은행",{payment_plan:{method:"bank"}}));
  for(const q of ["결제예정:은행","결제방법:은행","결제방법:미기록","결제구분:수금","결제구분:","결제방법:카드"])
    assert.ok(!hit(q,paid));
  assert.ok(!hit("결제방법:현금",{kind:"receipt",book:"현금",payment_plan:{method:"cash"}}));
  assert.ok(!hit("결제방법:미기록",{kind:"sale_refund"}));
  assert.ok(!hit("결제예정:미기록"));
  console.log("PASS party ledger separates payment directions, recorded methods and plans");
}
import {ledgerScopeRows} from "../static/erp/ledger.js";
import {verifyBalances} from "../static/erp/ledger.js";
import {ledgerCategoryOptions,filterLedgerCategories,primaryCategoryOrder} from "../static/erp/desktop.js";
{
  const selected=new Set(["a","b","c","d"]);
  assert.deepEqual(primaryCategoryOrder(selected,"c"),["c","a","b","d"]);
  assert.deepEqual(primaryCategoryOrder(selected,"a"),["a","b","c","d"]);
  assert.deepEqual(primaryCategoryOrder(selected,"unknown"),["a","b","c","d"]);
  assert.deepEqual([...selected],["a","b","c","d"]);
  assert.deepEqual(primaryCategoryOrder([],"a"),[]);
  console.log("PASS primary voucher category moves first without losing filtered selections or editing the original set");
}
{
  const a={category:"1",kind:"memo",name:"가을"},b={category:"2",kind:"budget",name:"가을"};
  const other={category:"3",kind:"memo",name:"행사"};
  const rows=[{slip_category:a},{slip_categories:[b,{...a,name:"겨울"}]},
    {slip_categories:[a,b,other]},{}];
  const options=ledgerCategoryOptions(rows);
  assert.equal(options.length,3);
  assert.equal(options[0].label,"적요범주 · 가을 → 적요범주 · 겨울");
  assert.deepEqual(filterLedgerCategories(rows,["1","2"],"all"),rows.slice(1,3));
  assert.deepEqual(filterLedgerCategories(rows,["1","2"],"any"),rows.slice(0,3));
  assert.deepEqual(filterLedgerCategories(rows,["1","2"],"exact"),[rows[1]]);
  assert.deepEqual(filterLedgerCategories(rows,["2","1"],"exact"),[rows[1]]);
  assert.deepEqual(filterLedgerCategories(rows,["1"],"exact"),[rows[0]]);
  assert.deepEqual(filterLedgerCategories(rows,[],"all"),rows);
  console.log("PASS ledger print category selection, identity across renames, distinct names and no double counts");
}
{
  const entries=[{balju_order:"O1",balju_line:"UID-01",code:"A",item_note:"메모"},
    {balju_order:"O1",balju_line:"UID-010",code:"B"},{balju_order:"O2",balju_line:"UID-02"},
    {memo:"O1 UID-01"}];
  const query={baljuOrder:" O1 ",baljuLine:"UID-01 "};
  assert.deepEqual(entries.filter(baljuIdentityMatcher(query)),[entries[0]]);
  assert.deepEqual(entries.filter(baljuIdentityMatcher({baljuOrder:"O1"})),entries.slice(0,2));
  assert.deepEqual(entries.filter(baljuIdentityMatcher({baljuLine:"UID-01"})),[entries[0]]);
  assert.deepEqual(entries.filter(baljuIdentityMatcher({baljuOrder:"  "})),entries);
  assert.deepEqual(findSlips(entries,{...query,code:"A",internalNote:"메모"}),[entries[0]]);
  assert.deepEqual(findSlips(entries,{...query,code:"B"}),[]);
  assert.deepEqual(findSlips(entries,{...query,baljuLine:"UID-02"}),[]);
  assert.deepEqual(findSlips(entries,{...query,baljuLine:"uid-01"}),[]);
  console.log("PASS exact Balju order and UID must match the same slip line");
}
{
  const shared=["sale","sale_return","purchase","purchase_return"].map(kind=>({kind,party:"동명",party_id:"A"}));
  const rows=[...shared,{...shared[0],party_id:"AB"}];
  for(const side of ["sale","purchase"]){
    const query={voucherParty:{id:"A",side},book:"동명"};
    assert.deepEqual(findSlips(rows,query),shared.filter(r=>r.kind.startsWith(side)));
    assert.deepEqual(findSlips(rows,{...query,book:"다른 업체"}),[]);
  }
  console.log("PASS voucher history separates party identity and side including returns");
}
{
  const sample=[{memo:"적요 A",slip_category:{kind:"memo",name:"봄 배송"}},
    {memo:"적요 B",slip_category:{kind:"budget",name:"봄 배송"}},{memo:"봄 배송"}];
  assert.deepEqual(findSlips(sample,{category:" 배송 "}),sample.slice(0,2));
  assert.deepEqual(findSlips(sample,{category:"봄",categoryKind:"budget"}),[sample[1]]);
  assert.deepEqual(findSlips(sample,{categoryKind:"memo",memo:"적요 b"}),[]);
  assert.deepEqual(findSlips(sample,{categoryKind:"none"}),[sample[2]]);
  assert.deepEqual(findSlips(sample,{memo:"배송"}),[sample[2]]);
  const multi=[{slip_categories:[{kind:"budget",name:"기획"},{kind:"memo",name:"국내운송"}]}];
  assert.deepEqual(findSlips(multi,{category:"운송",categoryKind:"memo"}),multi);
  assert.deepEqual(findSlips(multi,{category:"운송",categoryKind:"budget"}),[]);
  assert.deepEqual(findSlips(multi,{categoryKind:"none"}),[]);
  assert.deepEqual(findSlips(multi,{categoryKind:"budget"}),multi);
  console.log("PASS voucher search distinguishes category type, archived labels and freeform memo");
}
{
  const day="2026-12-01",next="2026-12-02";
  const entries=[],activity=[];
  function add(kind,gross,party_id,book_id,values,credit_amount=0,reverse=false){
    const id=entries.length;
    entries.push({id:"e"+id,reference:"V"+id,kind,gross,quantity:1,price:gross,tax:0,party_id,book_id,state:"posted",trade_date:day,credit_amount,
      reversal_id:reverse?"rev":null,reversed_on:reverse?next:null});
    const [ar,ar_balance,ap,ap_balance,cash,book_balance]=values;
    activity.unshift({id:"e"+id,ar,ar_balance,ap,ap_balance,cash,book_balance,factor:1,effective_on:day});
  }
  add("sale",1000,"S",null,[1000,"1000",0,"0"]);
  add("receipt",700,"S","B",[-700,"300",0,"0",700,"550"]);
  add("sale_return",500,"S",null,[-300,"0",0,"0"],200);
  add("sale_refund",100,"S","B",[0,0,0,0,-100,450]);
  add("purchase",1000,"P",null,[0,0,1000,1000]);
  add("payment",200,"P","B",[0,0,-200,800,-200,250]);
  add("purchase_return",300,"P",null,[0,0,-300,500]);
  add("purchase_credit",100,"P",null,[0,0,-100,400]);
  add("income",200,null,"B",[0,0,0,0,200,450]);
  add("expense",250,null,"B",[0,0,0,0,-250,200],0,true);
  activity.unshift({...activity[0],factor:-1,cash:250,book_balance:"450",effective_on:next});
  entries.push({id:"d",state:"draft",book_id:"B",gross:1500});
  const db={parties:[{id:"S"},{id:"P"}],finance:{books:[{id:"B",opening:-150,opening_date:day,balance:"450"},
    {id:"empty",opening:23,opening_date:day,balance:"23"}],entries,activity}};
  const [cash,empty]=verifyBalances(db,true);
  assert.deepEqual([cash.balance,cash.count,cash.issues,empty.count,empty.balance],[450n,6,[],0,23n]);
  assert.deepEqual(verifyBalances(db,false).map(r=>[r.ar,r.ap,r.issues]),[[0n,0n,[]],[0n,400n,[]]]);
  const audit=(patch={},cash=true,scope="")=>verifyBalances({...db,finance:{...db.finance,...patch}},cash,scope);
  assert.throws(()=>audit({},true,"missing"),/선택한 장부/);
  assert.throws(()=>audit({entries:[...entries,entries[0]]}),/중복/);
  assert.throws(()=>audit({books:[...db.finance.books,db.finance.books[0]]}),/중복/);
  assert.throws(()=>audit({books:[db.finance.books[1]]}),/입출금 장부 연결/);
  assert.throws(()=>verifyBalances({...db,parties:[db.parties[0]]},false),/거래처 코드/);
  const original=(i,change)=>entries.map((e,n)=>n===i?{...e,...change}:e);
  for(const change of [{tax:null},{price:999},{gross:1.25},{credit_amount:1001},{credit_amount:-1},
                        {reversed_on:day},{trade_date:"2026-02-30"},{state:"unknown"}])
    assert.throws(()=>audit({entries:original(0,change)},false));
  for(const opening of ["",null,"1.0",false,Number.MAX_SAFE_INTEGER+1])
    assert.throws(()=>audit({books:[{...db.finance.books[0],opening}]}),/기초잔액/);
  for(const factor of [null,true,0,"1",2])
    assert.throws(()=>audit({activity:[{...activity[0],factor},...activity.slice(1)]}),/확정·취소/);
  assert.throws(()=>audit({activity:[...activity].reverse()}),/반영일 순서/);
  assert.match(audit({books:[{...db.finance.books[0],balance:"9007199254740993"}]})[0].issues[0],
    /조회 9,007,199,254,740,993원.*\+9,007,199,254,740,543원/);
  assert.match(audit({activity:[{...activity[0],book_balance:""},...activity.slice(1)]})[0].issues[0],/조회값 확인/);
  assert.match(audit({books:[{...db.finance.books[0],opening_date:next}]})[0].issues.join(),/기초일 이전/);
  console.log("PASS recalculation rejects lost scopes, ambiguous sources, malformed amounts, keys and date order");
  for(const omitted of [0,1,2]){
    const [row]=audit({activity:activity.filter((a,i)=>i!==omitted)});
    assert.deepEqual([row.balance,row.count],[450n,6]);
    assert.match(row.issues.join(),/반영 누락/);
  }
  const [absent]=audit({activity:[]},false,"P");
  assert.deepEqual([absent.ap,absent.count,absent.issues.length],[400n,4,4]);
  console.log("PASS missing posted or reversed activity still counts exactly once in the independent voucher total");
  activity[1].book_balance="201";
  assert.match(verifyBalances(db,true,"B")[0].issues[0],/V9.*200.*201/);
  activity.pop();
  assert.match(verifyBalances(db,false,"S")[0].issues.join(),/V0 확정 반영 누락/);
  activity.unshift(activity[0]);
  assert.match(verifyBalances(db,true)[0].issues.join(),/중복 반영/);
  assert.equal(verifyBalances(db,true,"empty")[0].issues.length,0);
  console.log("PASS independent ledger recalculation, opening, credits, refunds, missing and duplicate events");
}
{
  const both={book_id:"B",party_id:"S",effective_on:"2026-12-21"};
  const reversal={...both,effective_on:"2026-12-22",factor:-1};
  const activity=[both,reversal,{book_id:"C"},{party_id:"P"}];
  const entries=[{party_id:"P",state:"draft",trade_date:"2026-12-20"},{party_id:"S",state:"posted"}];
  assert.deepEqual(ledgerScopeRows(activity,entries,{scope:"B"},true),[both,reversal]);
  assert.deepEqual(ledgerScopeRows(activity,entries,{scope:"S"},false),[both,reversal]);
  assert.equal(ledgerScopeRows(activity,entries,{},false).length,3);
  assert.equal(ledgerScopeRows(activity,entries,{drafts:true},true).length,0);
  assert.deepEqual(ledgerScopeRows(activity,entries,{drafts:true},false).map(r=>r.effective_on),["2026-12-20"]);
  console.log("PASS ledger date pickers include reversal dates, split cash, party and draft rows");
}
{
  const grades=Array(8).fill(null);
  grades[0]={price:0,qty:null};
  grades[7]={price:1013,qty:12};
  const db={finance:{products:[{id:"sku",code:"P",unit:"개"}],partyGrades:{s:8},
    gradeSettings:{ranks:[...Array(7),{label:"가상"}]}},
    parties:[{id:"s",trade_side:"sale"},{id:"p",trade_side:"purchase"},{id:"legacy"}],
    itemProfiles:[{code:"P",grades}]};
  const scope={kind:"sale",party_id:"s",sku_id:"sku"};
  assert.deepEqual(gradeReference(db,scope),{price:1013,qty:12,label:"8등급 · 가상",unit:"개"});
  for(const change of [{kind:"purchase"},{kind:"sale_return"},{party_id:"p"},{party_id:"legacy"},{sku_id:"missing"}])
    assert.equal(gradeReference(db,{...scope,...change}),null);
  assert.equal(gradeReference({...db,itemProfiles:undefined},scope),null);
  db.finance.partyGrades.s=3;
  assert.equal(gradeReference(db,scope),null);
  delete db.finance.partyGrades.s;
  assert.equal(gradeReference(db,scope).price,0);
  console.log("PASS sales ledger grade reference, exact SKU and grade, missing rates and permissions");
}
{
  const scope={kind:"sale",party_id:"s",sku_id:"a"};
  const db={permissions:["erp_view"],parties:[{id:"s",trade_side:"sale"},{id:"b",trade_side:"purchase"}],
    stock:[],finance:{partyGrades:{s:3},products:[{id:"a",code:"A",name:"품목",unit:"개"}]},
    itemProfiles:[{code:"A",grades:[{price:9990,qty:2},null,{price:null,qty:null}]}]};
  const labels=(id="s")=>voucherProducts(db,"sale",id)[0][3].labels;
  assert.deepEqual(labels(),["3등급 매출단가 미등록"]);
  assert.deepEqual(manualItemReference(db,scope),{label:"3등급",warning:"단가 미등록"});
  assert.equal(batchItemReference(db,scope),null);
  db.itemProfiles[0].grades[2].price=0;
  assert.deepEqual(labels(),["3등급 매출단가 0원"]);
  assert.equal(batchItemReference(db,scope),null);
  assert.deepEqual(labels("b"),[]);
  db.finance.partyGrades.s=9;
  assert.deepEqual(labels(),[]);
  delete db.finance.partyGrades.s;
  assert.ok(labels().includes("1등급 매출단가 9,990원"));
  db.permissions=[];
  assert.deepEqual(labels(),[]);
  console.log("PASS missing grade rates keep the assigned grade and never borrow a different rate");
}
import {bookPickerMatcher,itemPickerMatcher,itemPickerRetry} from "../static/erp/desktop.js";
{
  const options=[["a","PAN · 팬",["PAN","팬","전용팬"]],["b","LID · 유리 뚜껑"],["c","PAN2 · 팬 세트"]];
  assert.equal(itemPickerRetry([],"팬","contains",true),null);
  assert.equal(itemPickerRetry(options,"  ","prefix",false),null);
  assert.deepEqual(itemPickerRetry(options,"","contains",true),{kind:"filters",count:3});
  assert.deepEqual(itemPickerRetry(options,"품목코드:PAN","prefix",true),{kind:"filters",count:1});
  assert.deepEqual(itemPickerRetry(options,"품목코드:pan","prefix",true),{kind:"list",count:3});
  assert.deepEqual(itemPickerRetry(options,"품목코드：PAN 용팬","prefix",true),{kind:"contains",count:1});
  assert.deepEqual(itemPickerRetry(options,"뚜껑","prefix",false),{kind:"contains",count:1});
  assert.deepEqual(itemPickerRetry(options,"재고없음","contains",true),{kind:"list",count:3});
  console.log("PASS picker distinguishes hidden items, partial matches and missing codes within eligible options");
}
{
  for(const mode of ["prefix","contains"]){
    const match=itemPickerMatcher("품목코드：GL1 유리 28cm",mode);
    assert.ok(match(["GL1","유리뚜껑","28cm"]));
    assert.ok(!match(["GL10","유리뚜껑","28cm","GL1"]));
    assert.ok(!match(["GL1","유리뚜껑","30cm"]));
    assert.ok(itemPickerMatcher("GL1",mode)(["GL10"]));
    for(const q of ["품목코드:","품목코드:gl1","품목코드:GL1 품목코드:GL10"])
      assert.ok(!itemPickerMatcher(q,mode)(["GL1"]));
  }
  console.log("PASS exact picker SKU matches code only and combines with specification");
}
{
  const codes=id=>({a:"S1",b:"S10",c:"P1"})[id];
  const fields=["예시 유통","매출처","S1"];
  for(const mode of ["prefix","contains"]){
    const match=bookPickerMatcher("예시 거래처코드：S1 매출처",mode,codes);
    assert.equal(match(fields,"a"),true);
    for(const id of ["b","c","cash:a"])assert.equal(match(fields,id),false);
    for(const q of ["거래처코드:s1","거래처코드:","거래처코드:S1 거래처코드:P1","매입처 거래처코드:S1"])
      assert.equal(bookPickerMatcher(q,mode,codes)(fields,"a"),false);
    assert.equal(bookPickerMatcher("S1",mode,codes)(["S10"],"b"),true);
  }
  console.log("PASS party codes in book pickers are exact and stay inside the existing choices");
}
{
  const numbers=id=>({"cash:a":731,"cash:b":7310})[id];
  for(const mode of ["prefix","contains"]){
    const match=q=>bookPickerMatcher(q,mode,id=>id==="ledger:a"?"731":null,numbers);
    assert.ok(match("시험 장부번호：731")(["시험 통장"],"cash:a"));
    assert.ok(!match("장부번호:731")(["7310"],"cash:b"));
    assert.ok(!match("장부번호:731")(["731"],"ledger:a"));
    assert.ok(match("거래처코드:731")(["731"],"ledger:a"));
    for(const q of ["장부번호:","장부번호:731 장부번호:7310","장부번호:731 거래처코드:731"])
      assert.ok(!match(q)(["731"],"cash:a"));
  }
  console.log("PASS cash book number filters exclude longer numbers and party codes");
}
{
  const fields=["A-028","팬 28cm","특판용 프라이팬"];
  assert.equal(ledgerMatcher(" 028 ","prefix")(fields),false);
  assert.equal(ledgerMatcher(" 028 ","contains")(fields),true);
  assert.equal(ledgerMatcher("a- 팬","prefix")(fields),true);
  assert.equal(ledgerMatcher("팬 28C","prefix")(fields),true);
  assert.equal(ledgerMatcher("프라이팬","prefix")(fields),false);
  assert.equal(ledgerMatcher("프라이팬 028","contains")(fields),true);
  assert.equal(ledgerMatcher("매입처 P-","prefix")(["상사","S-001","매출처"]),false);
  assert.equal(ledgerMatcher("매입처 P-","prefix")(["상사","P-001","매입처"]),true);
  assert.equal(ledgerMatcher(" ","prefix")([]),true);
  console.log("PASS book and item field prefixes, aliases and multi-term searches");
}
{
  const slips=[
    ["주문 SO-DEMO · 주문행 LINE-1 · S1 · PAN","BM-001","가상 매출"],
    ["주문 SO-DEMO · 주문행 LINE-2 · S1 · LID","BM-002","가상 매출"],
    ["주문 SO-DEMO · 주문행 LINE-1 · P1 · PAN","PM-001","가상 매입"]
  ];
  const find=q=>slips.filter(ledgerMatcher(q,"contains")).map(s=>s[1]);
  assert.deepEqual(find(" line-1  s1 PAN so-demo "),["BM-001"]);
  assert.deepEqual(find("S1 LINE-2 PAN"),[]);
  assert.deepEqual(find("가상 매입 line-1 PM-001"),["PM-001"]);
  console.log("PASS all original voucher search terms must match one row, not separate order lines or books");
}
{
  const before=["100","200","300","400","500","600","700",""];
  const result=gradeChanges("1000",["10","0","","-60","-100","0","  ","1.25"],before);
  assert.deepEqual(result.changes,[{index:0,before:"100",after:"1100"},{index:4,before:"500",after:"0"},
    {index:7,before:"",after:"1013"}]);
  assert.deepEqual(gradeChanges("1000",["10","0","","-101"],before).changes,[]);
  assert.match(gradeChanges("1000",["10","0","","bad"],before).error,/4등급/);
  assert.equal(before[0],"100");
  console.log("PASS draft grade review skips unchanged prices and rejects partial invalid edits");
}

{
  const ranks=["0","20","","","","","","1.25"].map(rate=>({rate}));
  const settings={enabled:true,ranks},before=["300","1200","","","","","",""];
  for(const cost of ["", "0", "000", "0900", "9.5", "1e4", "1000000000000"]){
    assert.deepEqual(suggestedGrades(cost,"900",settings,before),[]);
  }
  assert.deepEqual(suggestedGrades("1000","900",{...settings,enabled:false},before),[]);
  assert.deepEqual(suggestedGrades("1000","900",null,before),[]);
  assert.deepEqual(suggestedGrades("1000","900",settings,before),[{index:7,before:"",after:"1013"}]);
  assert.deepEqual(suggestedGrades("1000","",settings,[...before.slice(0,7),"1013"]),[]);
  assert.equal(before[7],"");
  console.log("PASS changed purchase cost suggests configured grades without mutating draft or zero prices");
}

import {matchedCostSummary} from "../static/erp/desktop.js";

{
  const make=(trade_date,subtotal,tax,canceled=false)=>({sale:{trade_date},sheet:{subtotal,tax,canceled}});
  const records=[make("2026-12-20",4000n,400n),make("2026-12-10",3000n,300n),make("2026-11-01",888n,88n,true)];
  const result=registerTotals(records);
  assert.deepEqual(result,{valid:records.slice(0,2),from:"2026-12-10",to:"2026-12-20",subtotal:7000n,tax:700n,gross:7700n});
  assert.equal(registerTotals(records.slice(2)).gross,0n);
  console.log("PASS selected statement register dates, taxes and canceled exclusions");
}

{
  const base={state:"posted",trade_date:"2026-01-31",balju_order:"SO",balju_line:"1",sku_id:"pan",quantity:2,tax:100};
  const sale={...base,id:"s",kind:"sale",party_id:"S1",gross:2100};
  const buy={...base,id:"p",kind:"purchase",party_id:"P1",gross:1600};
  const extra=[{...sale,id:"otherS",party_id:"S2",balju_line:"2",sku_id:"lid",gross:4100},
    {...buy,id:"otherP",party_id:"P2",balju_line:"2",sku_id:"lid",gross:4600}];
  const rows=[sale,buy,...extra];
  const summary=(filter,entries=rows)=>matchedCostSummary({entries,products:[],
    activity:entries.map(e=>({id:e.id,effective_on:e.trade_date,factor:1}))},"","",filter);
  for(const party of ["S1","P1"]){
    assert.match(summary({party}),/대조 완료 1건/);
    assert.match(summary({party}),/25.00%/);
    assert.doesNotMatch(summary({party}),/4,500원/);
  }
  assert.match(summary({sku:"lid"}),/data-amount="negative">-500원/);
  assert.match(summary({party:"S1",sku:"lid"}),/계산할 수 없습니다/);
  assert.match(summary({party:"S1"},[sale,{...buy,quantity:1}]),/계산할 수 없습니다/);
  assert.match(summary({party:"S1"},[sale,{...buy,balju_order:"other"}]),/계산할 수 없습니다/);
  assert.match(summary({party:"P1"},[sale,{...buy,balju_line:"B"}]),/계산할 수 없습니다/);
  const returned=(e,id,amount)=>({...e,id,target_id:e.id,kind:e.kind+"_return",quantity:1,gross:amount,tax:50,
    balju_line:null,balju_order:null});
  assert.match(summary({party:"S1"},[sale,buy,returned(sale,"r",1050),returned(buy,"b",800)]),/250원/);
  assert.match(summary({party:"S1"},[sale,buy,returned(sale,"r",1050)]),/계산할 수 없습니다/);
  console.log("PASS item profit matches both sides before applying supplier, buyer and SKU filters");
}

{
  const base={balju_line:"L",balju_order:"O",state:"posted",trade_date:"2026-12-01",sku_id:1,quantity:2,tax:100};
  const entries=[{...base,id:1,kind:"sale",gross:2100},{...base,id:2,kind:"purchase",gross:1600},
    {...base,id:3,kind:"sale",balju_line:null,gross:99000}];
  const f={entries,products:[],activity:entries.map(e=>({id:e.id,factor:1,effective_on:e.trade_date}))};
  const summary=matchedCostSummary(f,"","");
  for(const term of ["2,000원","1,500원","500원","75.00%","25.00%","확인 필요 1건"])assert.ok(summary.includes(term),term);
  assert.ok(!summary.includes("98,900"));
  assert.match(matchedCostSummary(f,"2026-12-02",""),/계산할 수 없습니다/);
  entries[1].quantity=1;
  assert.match(matchedCostSummary(f,"",""),/계산할 수 없습니다/);
  console.log("PASS period cost summary only counts matched quantities, net of tax");
}

{
  const a={warehouse:"본창고",code:3,manager:"테스트 A",printable:true};
  const b={warehouse:"2창고",code:4,manager:"테스트 B",printable:false};
  assert.deepEqual(warehouseRows([a,b],"",false),[a]);
  assert.deepEqual(warehouseRows([a,b],"창고 b",true),[b]);
  assert.deepEqual(warehouseRows([a,b],"3 테스트",true),[a]);
  assert.deepEqual(warehouseRows([a,b],"4",false),[]);
  console.log("PASS warehouse number, manager and print visibility filters");
}

{
  const balance={opening:20,actual:130,available:10};
  assert.deepEqual(openingPreview(balance,120),{delta:-10,opening:10,available:0});
  assert.deepEqual(openingPreview(balance,150),{delta:20,opening:40,available:30});
  for(const desired of [-1,119,130,0,3.1,NaN,100000000])assert.ok(openingPreview(balance,desired).error);
  assert.ok(openingPreview({...balance,opening:0},129).error);
  assert.ok(openingPreview({...balance,available:-1},131).available===0);
  console.log("PASS opening stock reverse calculation, integer limits and protected balances");
}

import {openingHistoryRows,openingBatchMatches,openingPrintRows} from "../static/erp/stock.js";
{
  const viewer={actor:3,permissions:["erp_view","erp_manage","erp_finance_view"]};
  const balance={id:"a",code:"PAN",warehouse:"본창고",unit:"개",opening:14,actual:38,
    available:34,held:1,reserved:2,blocked:0,safety:1,revision:5};
  const second={...balance,id:"b",warehouse:"다른 창고"};
  const db={...viewer,stock:[balance,second]};
  const created_at="2026-12-31T15:01:02Z";
  const changes=[
    {created_at,opening:17,actual:41,delta:-3,actor:1,actorName:"가상 직원",note:"일괄 정정"},
    {created_at,opening:0,actual:14,delta:17,actor:2,note:"기초 등록"}
  ];
  const result={...viewer,balance,changes};
  const history=(change={})=>openingHistoryRows(db,"a",{...result,...change});
  const batch=(change={})=>openingBatchMatches(db,["a","b"],{...viewer,balances:db.stock,...change});
  assert.deepEqual(history(),[
    ["2027-01-01 00:01:02",17,41,14,38,"가상 직원 (#1)",-3,"일괄 정정"],
    ["2027-01-01 00:01:02",0,14,17,31,"#2",17,"기초 등록"]
  ]);
  assert.equal(batch(),true);
  for(const permissions of [["erp_view"],["erp_view","erp_finance_view"],["erp_view","erp_manage"]]){
    assert.equal(history({permissions})[0][5],"#1");
    assert.equal(batch({permissions}),permissions.includes("erp_manage"));
    assert.equal(openingHistoryRows({...db,permissions},"a",result)[0][5],"#1");
  }
  for(const update of [{actor:4},{permissions:["erp_manage"]},{permissions:null}]){
    assert.equal(history(update),null);
    assert.equal(batch(update),false);
  }
  for(const altered of [{code:"PAN2"},{id:"b"},{unit:"세트"},{warehouse:"외부"},{safety:null},{opening:-1}]){
    const bad={...balance,...altered};
    assert.equal(history({balance:bad}),null);
    assert.equal(batch({balances:[bad,second]}),false);
  }
  assert.equal(batch({balances:[second,balance]}),false);
  assert.equal(batch({balances:[balance]}),false);
  assert.equal(openingBatchMatches(db,["a","a"],{...viewer,balances:[balance,balance]}),false);
  for(const invalid of [[],changes.slice(0,1),changes.slice().reverse(),
    [changes[0],{...changes[1],delta:16}],[{...changes[0],actual:null},changes[1]]]){
    assert.equal(history({changes:invalid}),null);
  }
  assert.deepEqual(history({changes:[],balance:{...balance,opening:0}}),[]);
  const recent=Array.from({length:200},(_,i)=>({...changes[0],opening:200-i,delta:1}));
  assert.equal(history({changes:recent,balance:{...balance,opening:201}}).length,200);
  console.log("PASS opening history separates physical movements, latest 200 revisions, actor scope and warehouse identity");

  const visible={...balance,name:"팬",warehouse_printable:true,exclude_report:false,
    desired:880,price:77771,note:"저장 전 입력"};
  const hidden={...visible,id:"b",code:"LID",name:"뚜껑",warehouse:"다른 창고",exclude_report:true};
  const blocked={...visible,id:"c",warehouse:"미출력 창고",warehouse_printable:false};
  const stock=[visible,hidden,blocked],ids=stock.map(r=>r.id);
  const list=(includeHidden,change={})=>openingPrintRows({...db,stock},ids,
    {...viewer,balances:stock,observed:created_at,...change},includeHidden);
  const printed=["PAN","팬","본창고","개",14,38,34];
  assert.deepEqual(list(false),{rows:[printed],products:1,warehouses:1});
  assert.deepEqual(list(true),{rows:[["LID","뚜껑","다른 창고","개",14,38,34],printed],products:0,warehouses:1});
  assert.deepEqual(list(true,{balances:stock.map(b=>({...b,warehouse_printable:false}))}).rows,[]);
  for(const invalid of [{exclude_report:null},{warehouse_printable:1},{name:""},{revision:null},{code:"오류"}]){
    assert.equal(list(true,{balances:[visible,{...hidden,...invalid},blocked]}),null);
  }
  assert.equal(list(false,{observed:""}),null);
  assert.equal(list(true,{permissions:["erp_view"]}),null);
  assert.equal(list(true,{actor:4}),null);
  assert.equal(list(false,{balances:[blocked,hidden,visible]}),null);
  assert.equal(stock[0].desired,880);
  console.log("PASS opening list prints saved warehouse balances only, in code order with both exclusion rules");
}

{
  const key=favoriteKey(3,true,"14");
  assert.ok(key);
  assert.notEqual(key,favoriteKey(3,false,"14"));
  assert.notEqual(key,favoriteKey(4,true,"14"));
  assert.notEqual(key,favoriteKey(3,true,"15"));
  for(const invalid of ["","0","01","-1","1.5","9999","15:1","abc"])assert.equal(favoriteKey(1,false,invalid),null);
  assert.equal(favoriteKey(null,true,"14"),null);
  console.log("PASS quick trade slot format, actor and ledger isolation");
}

{
  const entry={id:1,state:"posted",gross:250,trade_date:"2026-12-22",book_id:2,reversal_id:3,reversed_on:"2026-12-23"};
  const books=[{id:2,opening_date:entry.trade_date}];
  const posted={id:1,factor:1,effective_on:entry.trade_date,cash:250};
  const undo={id:1,factor:-1,effective_on:entry.reversed_on,cash:-250};
  assert.deepEqual(cashPrintRows([posted,undo],entry.reversed_on,entry.reversed_on),[undo]);
  assert.deepEqual(cashPrintRows([posted,undo],"",entry.trade_date),[posted]);
  assert.deepEqual(cashPrintRows([posted,undo],"2026-12-24",""),[]);
  const check=(e={},a={},b=books)=>ledgerReportIssue({entries:[{...entry,...e}],activity:[posted,{...undo,...a}],books:b});
  assert.equal(check(),"");
  const invoiceIndex=new Map([[entry.id,entry]]);
  assert.equal(activityDateIssue([posted,undo],invoiceIndex),"");
  assert.match(activityDateIssue([posted,{...undo,effective_on:posted.effective_on}],invoiceIndex),/취소일/);
  assert.match(activityDateIssue([posted],null),/확정·취소/);
  for(const sign of [1,-1]){
    const finance={entries:[{...entry,kind:sign===1?"receipt":"payment"}],
      books:[{...books[0],opening:50000,name:"검증 장부"}],
      activity:[posted,undo].map(a=>({...a,ar:0,ap:0,cash:a.cash*sign}))};
    const prior=50000n+BigInt(sign)*250n;
    const period=periodCashRows(finance,entry.trade_date,entry.reversed_on,2);
    assert.deepEqual(period.dates.map(r=>[r[0],r[1],r[5]]),[[entry.trade_date,0n,prior],[entry.reversed_on,prior,50000n]]);
    assert.deepEqual(dayComparison(finance,entry.reversed_on).books[0].slice(1),[prior,50000n]);
    assert.deepEqual(periodCashRows(finance,entry.reversed_on,entry.reversed_on).summary.slice(1,3),[prior,0n]);
  }
  assert.equal(check({reversed_on:entry.trade_date},{effective_on:entry.trade_date}),"");
  assert.match(check({},{effective_on:entry.trade_date}),/취소일/);
  assert.match(check({trade_date:"2026-12-21"}),/거래일/);
  const saleReport=activity=>ledgerReportIssue({entries:[{...entry,kind:"sale",book_id:null}],books:[],
    activity:activity.map(a=>({...a,cash:0}))});
  assert.equal(saleReport([posted,undo]),"");
  assert.match(saleReport([posted,{...undo,effective_on:entry.trade_date}]),/취소일/);
  assert.match(saleReport([{...posted,effective_on:"2001-02-03"},undo]),/반영일/);
  for(const date of ["2026-12-21","2026-12-32","2027-02-29",""])
    assert.match(check({reversed_on:date},{effective_on:date}),/취소일/);
  assert.match(check({book_id:7}),/장부/);
  assert.match(check({},{},books.concat(books)),/장부/);
  assert.match(check({},{},[{id:2,opening_date:entry.reversed_on}]),/개설일/);
}

{
  const entries=[{id:"a",state:"posted",kind:"sale",gross:1005},{id:"b",state:"posted",kind:"expense",book_id:"1"},
    {id:"c",state:"draft",kind:"purchase",gross:3000},{id:"d",state:"posted",kind:"purchase_return",gross:500}];
  const books=["2024-02-27","2024-03-01","2024-03-02"].map((opening_date,i)=>({opening_date,name:"장부"+i,id:String(i),opening:5000}));
  const row=(id,effective_on,ar,ap=0,cash=0,factor=1)=>({id,effective_on,ar,ap,cash,factor});
  const activity=[row("a","2024-02-29",1005),row("a","2024-03-01",-1005,0,0,-1),row("b","2024-03-01",0,0,-1500),
    row("c","2024-02-29",0,3000),row("d","2024-03-01",0,-500),row("a","2024-03-02",1005)];
  const r=dayComparison({entries,books,activity},"2024-03-01");
  assert.deepEqual(r.bookGroups,[["미분류",5000n,8500n]]);
  const classified=books.map((b,i)=>({...b,profile:{report_class:i?"deposit":"cash"}}));
  const daily=dayComparison({entries,books:classified,activity},"2024-03-01");
  assert.deepEqual(daily.bookGroups,[["현금합계",5000n,5000n],["예금합계",0n,3500n]]);
  assert.deepEqual(daily.books,r.books);
  const split={books:true,splitBooks:true};
  assert.equal(dayMessage(daily,"2024-03-01",split),"03-01결산\n현금합계 5,000\n예금합계 3,500　증감 3,500");
  assert.equal(dayMessage(r,"2024-03-01",split),"03-01결산\n미분류 8,500　증감 3,500");
  assert.equal(dayMessage(daily,"2024-03-01",{splitBooks:true}),"");
  const grouped={bookGroups:[["현금합계",0n,-15000n],["예금합계",10000n,10000n],["미분류",0n,10001n]]};
  assert.equal(dayMessage(grouped,"2024-03-01",{...split,compact:true}),
    "03-01결산\n현금합계 -2만　증감 -2만\n예금합계 10,000\n미분류 1만　증감 1만");
  console.log("PASS optional daily book breakdown keeps unclassified balances without repeating totals");
  assert.equal(r.prior,"2024-02-29");
  assert.deepEqual(r.trades.map(line=>line.slice(1)),[[1005n,-1005n],[0n,0n],[0n,0n],[0n,500n]]);
  assert.deepEqual(r.balances.map(line=>line.slice(1)),[[1005n,0n],[0n,-500n]]);
  assert.deepEqual(r.books.map(line=>line.slice(1)),[[5000n,5000n],[0n,3500n],[5000n,8500n]]);
  console.log("PASS daily report as-of balances, opening, leap day, returns and reversal dates");
  const msg=opts=>dayMessage(r,"2024-03-01",opts);
  assert.equal(msg({}),"");
  assert.equal(msg({books:true}),"03-01결산\n장부 합계 8,500　증감 3,500");
  assert.equal(msg({balances:true}),"03-01결산\n미수 0　증감 -1,005\n미지급 -500　증감 -500");
  const large={trades:[["매출합계",10000n,10000n],["반입합계",25001n,10001n],["반출합계",0n,-10000n]]};
  assert.equal(dayMessage(large,"2024-03-01",{trades:true,compact:true}),
    "03-01결산\n매출 10,000\n반입 1만　증감 -2만\n반출 -10,000　증감 -10,000");
  console.log("PASS daily text selection, full amounts, unchanged balances and signed rounding");
  const cashEntries=[...entries,{id:"e",state:"posted",book_id:"0"},{id:"f",state:"draft",book_id:"0"}];
  const cashActivity=[row("e","2024-02-28",0,0,250),row("e","2024-02-29",0,0,-250,-1),
    row("b","2024-03-01",0,0,-1500),row("f","2024-03-01",0,0,123),row("e","2024-03-02",0,0,1)];
  const finance={entries:cashEntries,activity:cashActivity,books};
  assert.equal(cashReportStart("","2024-02-29","2024-03-01"),"2024-02-29");
  assert.equal(cashReportStart("","2024-03-02","2024-03-01"),"2024-03-01");
  assert.equal(cashReportStart("2024-02-28","2024-02-29","2024-03-01"),"2024-02-28");
  console.log("PASS cash reports preserve explicit periods and avoid reversed defaults before opening");
  const period=periodCashRows(finance,"2024-02-29","2024-03-01");
  assert.deepEqual(period.summary,["합계",5250n,5000n,0n,1750n,8500n]);
  assert.deepEqual(period.dates,[["2024-02-29",5250n,0n,0n,250n,5000n],["2024-03-01",5000n,5000n,0n,1500n,8500n]]);
  assert.equal(periodCashRows(finance,"2024-02-27","2024-03-01","0").summary[3],250n);
  assert.equal(periodCashRows(finance,"2024-02-29","2024-03-01","2").books.length,0);
  const overdrawn=periodCashRows({...finance,activity:[row("e","2024-02-29",0,0,-6800)]},"2024-02-29","2024-02-29","0");
  assert.equal(overdrawn.summary[5],-1800n);
  assert.equal(inOutCell("마감잔액",overdrawn.dates[0][5]),'<td data-label="마감잔액" data-amount="negative">-1,800</td>');
  assert.equal(inOutCell("일자",overdrawn.dates[0][0]),'<td data-label="일자">2024-02-29</td>');
  console.log("PASS period cash carry, opening, reversal, selected book and daily closing");
}

{
  const sample=[899,900,1000,1100,1101].map(gross=>({gross}));
  assert.deepEqual(findSlips(sample,{amount:"1,000",percent:"10"}).map(r=>r.gross),[900,1000,1100]);
  assert.deepEqual(slipBounds("1,005","10"),{low:905,high:1105});
  assert.equal(slipRangeLabel(slipBounds("1,005","10")),"905~1,105원 (세액 포함, 절댓값)");
  assert.equal(slipRangeLabel(slipBounds("0","0")),"0~0원 (세액 포함, 절댓값)");
  assert.equal(slipRangeLabel(slipBounds("","10")),"");
  assert.deepEqual(slipBounds("999999999999","100"),{low:0,high:1999999999998});
  assert.deepEqual(slipBounds("1000000","0.0001"),{low:999999,high:1000001});
  assert.deepEqual(slipBounds("0","30"),{low:0,high:0});
  for(const percent of ["-1","100.01","0.00001","2e1","11%"]){
    assert.ok(slipBounds("1000",percent).error);
    assert.equal(findSlips(sample,{amount:"1000",percent}).length,0);
  }
  assert.ok(slipBounds("","1").error);
  assert.ok(slipBounds("1,00","10").error);
  console.log("PASS slip percent ranges, inclusive boundaries and invalid filters");
}

{
  const opts={cash:false,book:{id:"p"},from:"2026-03-02",to:"2026-03-03",verify:true};
  for(const [kind,side,column] of [["sale","매출","ar"],["purchase","매입","ap"]]){
    const factor=kind==="sale"?1n:-1n;
    const charge={id:"a",reference:"A",party_id:"p",state:"posted",kind,effective_on:"2026-03-01",
      ar:0,ap:0,cash:0,credit_amount:0,quantity:1,price:2961,tax:296,gross:3257,factor:1,[column]:3257,cost_type:"shipping"};
    const fee={...charge,id:"b",reference:"B",cost_type:"fee"};
    const item={...charge,id:"c",reference:"C",price:500,tax:50,gross:550,[column]:550,cost_type:null,sku_id:"sku",memo:"택배비"};
    const entries=new Map([charge,fee,item].map(r=>[r.id,r]));
    const returned=r=>({...r,id:r.id+"-rt",target_id:r.id,kind:kind+"_return",effective_on:opts.from,cost_type:null,[column]:-r.gross});
    const back=returned(charge),undo={...back,factor:-1,[column]:3257,effective_on:opts.to};
    const rows=[undo,returned(item),returned(fee),back,item,fee,charge];
    const report=inOutRows(rows,{...opts,entries});
    const key=back.kind;
    assert.equal(report.opening,7064n*factor);
    assert.equal(report.balance,3257n*factor);
    assert.deepEqual(report.trades.get(key),{net:3461n,tax:346n});
    assert.deepEqual(report.displayTrades.get(key),{net:500n,tax:50n});
    assert.deepEqual(report.displayTrades.get(key+":shipping"),{net:0n,tax:0n});
    assert.deepEqual(report.displayTrades.get(key+":fee"),{net:2961n,tax:296n});
    assert.deepEqual(report[kind==="sale"?"sales":"purchases"],{net:-3461n,tax:-346n});
    assert.equal(inOutGroupName(report.groups[0],false),(kind==="sale"?"반입":"반출")+" · "+side+" 택배비 감액 · "+side+" 수수료 감액");
    assert.equal(inOutGroupName(report.groups[0],true),side);
    assert.ok(inOutCell("거래 구분",report.lines[0].displayKind,true).includes(side+" 택배비 감액"));
    const period=inOutRows(rows,{...opts,entries,carry:false,to:opts.from});
    assert.equal(period.balance,-7064n*factor);
    assert.equal(period.displayTrades.get(key+":shipping").net,2961n);
    const daily=dayComparison({entries:[...entries.values(),returned(item),back,returned(fee)],books:[],activity:rows},opts.to);
    const credit=side+" 택배비 감액";
    const byLabel=name=>daily.trades.find(row=>row[0]===name);
    assert.deepEqual(byLabel(credit),[credit,3257n,-3257n]);
    assert.deepEqual(byLabel(side+" 수수료 감액"),[side+" 수수료 감액",3257n,0n]);
    assert.deepEqual(byLabel(kind==="sale"?"반입합계":"반출합계").slice(1),[550n,0n]);
    const message=dayMessage(daily,opts.to,{trades:true});
    assert.ok(message.includes(credit+" -3,257　증감 -6,514"));
    assert.ok(message.includes(side+" 수수료 감액 0　증감 -3,257"));
    assert.equal(dayMessage(daily,opts.to,{balances:true}).includes("감액"),false);
    for(const wrong of [{party_id:"other"},{state:"draft"},{sku_id:"sku"},{quantity:2},{gross:3258},{cost_type:null}]){
      const other=inOutRows([back],{...opts,entries:new Map([["a",{...charge,...wrong}]])});
      assert.equal(other.displayTrades.has(key+":shipping"),false);
      assert.equal(other.displayTrades.get(key).net,2961n);
    }
  }
  console.log("PASS status splits linked freight and fee credits, preserving net signs, opening and reversal amounts");
}

{
  const options={book:{id:"p"},cash:false,from:"2026-03-01",to:"2026-03-31"};
  const sale={party_id:"p",state:"posted",kind:"sale",effective_on:"2026-03-02",
    ar:1100,ap:0,cash:0,tax:100,gross:1100,factor:1};
  const rows=[{...sale,effective_on:"2026-04-01"},{...sale,state:"draft"},{...sale,party_id:"p2"},
    {...sale,kind:"receipt",cash:700,ar:-700,book_id:"c"},
    {...sale,kind:"sale_return",ar:-110,factor:1,gross:220,tax:20,credit_amount:110},
    {...sale,kind:"sale_credit",ar:-110,cash:0},sale,{...sale,effective_on:"2026-02-28"}];
  const report=inOutRows(rows,options);
  assert.deepEqual([report.opening,report.debit,report.credit,report.balance],[1100n,1100n,920n,1280n]);
  assert.deepEqual(report.lines.map(l=>l.balance),[2200n,2090n,1980n,1280n]);
  const sales=report.groups.find(g=>g.account==="매출");
  assert.equal(sales.count,2);
  assert.equal(inOutGroupName(sales,false),"매출 · 반입");
  assert.equal(inOutGroupName(sales,true),"매출");
  const returnsOnly=inOutRows(rows.filter(r=>r.kind==="sale_return"),options).groups[0];
  assert.equal(inOutGroupName(returnsOnly,false),"반입");
  assert.equal(inOutGroupName(returnsOnly,true),"매출");
  assert.equal(inOutGroupName(undefined,false),"전체");
  assert.equal(inOutGroupName(report.groups.find(g=>g.account==="외상매출"),false),"거래처 입금");
  assert.equal(inOutGroupName({kinds:new Set(["income"])},false),"입금");
  assert.match(inOutCell("거래 구분","sale_return",true),/data-trade-tone="return">반입</);
  assert.match(inOutCell("거래 구분","receipt",true),/data-trade-tone="income">거래처 입금</);
  assert.match(inOutCell("증감",-2200n),/data-amount="negative">-2,200</);
  assert.match(inOutCell("공급가액",9007199254740993n),/data-amount="positive">9,007,199,254,740,993</);
  assert.match(inOutCell("세액",0n),/data-amount="zero">0</);
  assert.equal(inOutCell("전표번호","000100"),'<td data-label="전표번호">000100</td>');
  assert.equal(inOutCell("건수",2),'<td data-label="건수">2</td>');
  assert.equal(inOutCell("적요","<sale>"),'<td data-label="적요">&lt;sale&gt;</td>');
  console.log("PASS transaction status distinguishes returns from posting accounts and tones monetary cells only");
  assert.deepEqual(report.trades.get("sale_return"),{net:200n,tax:20n});
  assert.deepEqual(report.trades.get("sale"),{net:1000n,tax:100n});
  assert.deepEqual(report.sales,{net:800n,tax:80n});
  assert.deepEqual(report.purchases,{net:0n,tax:0n});
  const returned={...sale,ar:0,kind:"purchase_return",ap:-330,gross:330,tax:30};
  const reversal={...returned,ap:330,factor:-1};
  assert.deepEqual(inOutRows([returned],options).purchases,{net:-300n,tax:-30n});
  assert.deepEqual(inOutRows([reversal,returned],options).purchases,{net:0n,tax:0n});
  console.log("PASS independent VAT-inclusive party subtotals after returns, reversal and credit handling");
  assert.equal(inOutRows(rows,{...options,carry:false}).balance,180n);
  const purchase={...sale,kind:"purchase",ap:1100,ar:0};
  const paid=inOutRows([{...purchase,kind:"payment",ap:-550,cash:-550},purchase],options);
  assert.equal(paid.balance,-550n);
  assert.equal(paid.expense,550n);
  const neutral=inOutRows([{...purchase,ap:-1100,factor:-1},purchase],options);
  assert.deepEqual(neutral.trades.get("purchase"),{net:0n,tax:0n});
  assert.equal(neutral.balance,0n);
  const book={id:"c",opening:300,opening_date:"2026-02-01"};
  const cash={...options,cash:true,book};
  const expense={...sale,book_id:"c",kind:"expense",ar:0,cash:-500};
  const transactions=[expense,...rows,{...expense,effective_on:"2026-02-28"}];
  const money=inOutRows(transactions,cash);
  assert.deepEqual([money.opening,money.income,money.expense,money.balance],[-200n,700n,500n,0n]);
  assert.equal(inOutRows(transactions,{...cash,carry:false}).balance,200n);
  assert.equal(inOutRows([],{...cash,to:"2026-01-31"}).opening,0n);
  assert.equal(inOutRows([],{...cash,book:{...book,opening:"9007199254740993"}}).balance,9007199254740993n);
  console.log("PASS single-book status, period carry, split credits, VAT, cash and reversal totals");
  for(const isCash of [false,true]){
    const normal=inOutColumns(isCash);
    assert.doesNotMatch(Object.values(normal).join(" "),/차변|대변/);
    assert.deepEqual([normal.increase,normal.decrease],isCash?["입금액","출금액"]:["증가액","감소액"]);
    const accounting=inOutColumns(isCash,true);
    assert.deepEqual([accounting.increase,accounting.decrease],["차변","대변"]);
    assert.deepEqual(inOutColumns(isCash),normal);
  }
  // Paying a supplier increases the net party balance but decreases the cash balance.
  assert.deepEqual([paid.lines[1].dr,paid.lines[1].cr],[550n,0n]);
  assert.deepEqual([money.lines.at(-1).dr,money.lines.at(-1).cr],[0n,500n]);
  console.log("PASS book status uses cash flow or net balance with opt-in debit and credit labels");
}

{
  assert.deepEqual(rankQuote(1005,"10"),{price:1106n});
  assert.deepEqual(rankQuote("1005","-10"),{price:905n});
  assert.deepEqual(rankQuote("300","0.5"),{price:302n});
  assert.deepEqual(rankQuote(1000000,"0.0001"),{price:1000001n});
  assert.deepEqual(rankQuote(0,"11.25"),{price:0n});
  assert.deepEqual(rankQuote(325,"-100"),{price:0n});
  assert.deepEqual(rankQuote(0,"0.0000"),{skip:true});
  assert.deepEqual(rankQuote(1700,""),{});
  for(const rate of ["-100.0001","1e3","3.25678","5%","<b>"])assert.ok(rankQuote(1234,rate).error);
  for(const price of ["",null,"-1","1.5",1000000000000])assert.ok(rankQuote(price,"10").error);
  assert.ok(rankQuote(999999999999,"1").error);
  console.log("PASS rank preview won rounding, zero skips, reductions, precision and overflow");
}

{
  const item={party_id:"s",sku_id:"a",side:"sale",alias:"공동 A호",active:true};
  const parties=[{id:"s",code:"S01",name:"동명",trade_side:"sale"},{id:"p",code:"P01",name:"동명",trade_side:"purchase"}];
  const finance={products:[{id:"a",code:"SKU-1"}],privateItems:[item,
    {...item,party_id:"p",side:"purchase",alias:"공동 B호"},{...item,alias:"중지",active:false},
    {...item,party_id:"p",alias:"방향오류"},{...item,sku_id:"없음"}]};
  const index=productAliasIndex({finance,parties});
  assert.equal(index.scopes.size,2);
  assert.equal(productAliases(index,"SKU-1","","공동").length,2);
  assert.deepEqual(productAliases(index,"SKU-1","purchase/p","a호"),[]);
  assert.equal(productAliases(index,"SKU-1","purchase/p","sku")[0].alias,"공동 B호");
  assert.equal(productAliases(index,"SKU-1","","  a호 ")[0].label,"동명 · S01 · 매출처");
  assert.equal(productAliases(index,"SKU-1","","").length,2);
  assert.equal(productAliasIndex({parties}).byCode.size,0);
  item.suspended=true;
  const suspended=productAliasIndex({finance,parties});
  assert.equal(suspended.scopes.size,1);
  assert.equal(productAliases(suspended,"SKU-1","","")[0].alias,"공동 B호");
  console.log("PASS private alias index boundaries, code, alias and ledger scope");
}

{
  const entry={party_id:"p",kind:"sale",state:"posted",sku_id:"a",price:1200,quantity:7,serial:20,trade_date:"2026-01-03"};
  const current={party_id:"p",side:"sale",active:true,sku_id:"a",price:1100,quantity:2};
  const finance={
    products:["a","b","c","d","e"].map(id=>({id,code:id})),
    entries:[entry,{...entry,serial:22,trade_date:"2026-01-01",price:1300},{...entry,serial:23,state:"draft"},
      {...entry,serial:24,reversal_id:"rev"},{...entry,serial:25,party_id:"x"},{...entry,serial:26,kind:"purchase"},
      {...entry,serial:27,kind:"sale_return"},{...entry,sku_id:"b"},{...entry,sku_id:"c"},{...entry,sku_id:"d"},
      {...entry,sku_id:"e",price:999999999999,quantity:1}],
    privateItems:[current,{...current,sku_id:"c",active:false},{...current,sku_id:"d",price:1200,quantity:7},
      {...current,sku_id:"e"}]
  };
  const preview=(includeNew,priceOnly)=>renewalCandidates(finance,{side:"sale",party:"p",includeNew,priceOnly});
  const {rows,inactive,unchanged,skipped,exceeded}=preview(false,true);
  assert.deepEqual([inactive,unchanged,skipped,exceeded],[1,1,1,1]);
  assert.equal(rows[0].source.price,1300);
  assert.deepEqual(rows.map(r=>r.qty),[2]);
  assert.deepEqual(preview(true,true).rows.map(r=>r.qty),[2,1]);
  assert.deepEqual(preview(false,false).rows.map(r=>r.qty),[7,1]);
  assert.deepEqual(preview(true,false).rows.map(r=>r.qty),[7,7,1]);
  console.log("PASS private item renewal by serial, four modes, skipped and inactive products");
}

import {privateReportRow,privatePrintSelection} from "../static/erp/ledger.js";
{
  const pan={sku_id:"pan",id:"1",price:2500},lid={sku_id:"lid",id:"2",price:1200};
  const marks=privatePrintSelection(),rows=[pan,lid];
  const order=(a,b)=>a.price-b.price;
  marks.set([pan],true);
  assert.deepEqual(marks.summary([lid]),{count:1,hidden:1,all:false});
  marks.set(rows,true);
  assert.deepEqual(marks.summary([lid]),{count:2,hidden:1,all:true});
  assert.deepEqual(marks.rows(order),[lid,pan]);
  assert.deepEqual(rows,[pan,lid]);
  marks.set([lid],false);
  assert.ok(marks.has(pan)&&!marks.has(lid));
  assert.deepEqual(marks.summary([]),{count:1,hidden:1,all:false});
  marks.retain([lid,{...pan,id:"3"}]);
  assert.deepEqual(marks.rows(order),[]);
  marks.set(rows,true);
  marks.retain([{...pan,party_id:"other"}]);
  assert.equal(marks.summary([]).count,0);
  marks.set(rows,true);
  marks.clear();
  assert.equal(marks.rows(order).length,0);
  console.log("PASS private print selection keeps filtered marks, sorts independently and drops stale book rows");
}
{
  const row={sku_id:"k",alias:"판매용 팬",quantity:3,price:3150,active:true};
  const product={code:"KIT",name:"세트",unit:"개"};
  const opts={brands:new Map([["KIT","가상"]]),shared:new Set(["k"]),taxFree:new Set(["k"]),
    stock:new Map([["KIT",[0n,3n,"본창고 · 구성 가능 3개"]]])};
  const project=(brand,inventory,extra={})=>privateReportRow(row,product,
    {...opts,columns:privateItemSort(brand,inventory).columns,...extra});
  assert.deepEqual(project(false,false),["KIT","세트","판매용 팬","개","3","3,150","사용 중 · 동일 별칭 · 면세 품목"]);
  assert.deepEqual(project(true,true,{stopped:true}),["KIT","세트","판매용 팬","가상","개","3","3,150","0",
    "본창고 · 구성 가능 3개","전용품목장 해제 · 동일 별칭 · 면세 품목"]);
  assert.deepEqual(project(false,true,{stock:new Map()}).slice(-3,-1),["—","—"]);
  row.active=false;
  assert.deepEqual(project(false,true,{stock:new Map([["KIT",[1100n,-2n]]]),shared:new Set(),taxFree:new Set()}).slice(-3),
    ["1,100","-2","사용 중지"]);
  console.log("PASS internal private book reports keep item fields intact across dynamic columns and kit stock");
}

import {tradePrivateAliases} from "../static/erp/ledger.js";
{
  const owner={id:"s",trade_side:"sale",code:"S1"},other={...owner,id:"b",trade_side:"purchase"};
  const pan={id:"p",code:"PAN",name:"팬",unit:"개"},lid={id:"l",code:"LID",name:"뚜껑",unit:"개"};
  const quote={id:"q",party_id:"s",side:"sale",sku_id:"p",alias:"전용팬",quantity:3,price:2961,revision:1,active:true,suspended:false};
  const lidQuote={...quote,id:"ql",sku_id:"l",alias:"전용뚜껑"};
  const sample=(products=[pan,lid],parties=[owner,other])=>({permissions:["erp_finance_view"],parties,
    finance:{privateBooks:[],products,privateItems:[quote,lidQuote]}});
  const aliases=db=>[...tradePrivateAliases(db,"sale","s").keys()];
  const summary=db=>partyPrivateSummary(db.finance,"s","sale",db.parties);
  assert.deepEqual(aliases(sample()),["p","l"]);
  assert.match(summary(sample()),/등록 2개 · 선택 가능 2개/);
  for(const parties of [[owner,owner],[owner,{...owner,id:"s2"}],[{...owner,code:""}],[other]]){
    const db=sample(undefined,parties);
    assert.deepEqual(aliases(db),[]);
    assert.equal(privateEntryOffers(db,"s","sale").offers.size,0);
    assert.match(summary(db),/등록 2개 · 선택 가능 0개/);
    assert.ok(voucherProducts(db,"sale","s").every(row=>!row[3].privateAlias));
  }
  for(const products of [[lid],[pan,lid,{...pan,id:"x"}],[pan,lid,{...pan,code:"X"}],
      [pan,lid,{code:"PAN"}],[{...pan,code:""},lid],[{...pan,code:" "},lid]]){
    const db=sample(products);
    assert.deepEqual(aliases(db),["l"]);
    assert.match(summary(db),/등록 2개 · 선택 가능 1개/);
    assert.deepEqual([...privateEntryOffers(db,"s","sale").offers.keys()],["l"]);
    const rows=voucherProducts(db,"sale","s");
    assert.equal(rows.length,products.length);
    for(const [id,,fields,info] of rows){
      assert.equal(info.privateAlias,id==="l"?"전용뚜껑":undefined);
      assert.equal(fields.includes("전용팬"),false);
    }
  }
  const collision=sample();
  collision.finance.privateItems=[{...quote,alias:"팬  blue"},{...lidQuote,alias:" 팬 Blue "}];
  const marked=()=>voucherProducts(collision,"sale","s").filter(row=>row[3].labels.some(label=>label.includes("동일 별칭")));
  assert.equal(marked().length,2);
  assert.ok(marked().every(row=>row[2].every(field=>!field.includes("동일 별칭"))));
  assert.ok(!voucherProducts(collision,"sale","s","p")[0][3].privateAlias);
  collision.finance.privateItems[1].suspended=true;
  assert.equal(marked().length,0);
  const partial=sample();
  partial.finance.privateItems=[{...quote,price:0},lidQuote];
  assert.deepEqual(aliases(partial),["p","l"]);
  assert.match(summary(partial),/등록 2개 · 선택 가능 1개/);
  assert.deepEqual([...privateEntryOffers(partial,"s","sale").offers.keys()],["l"]);
  assert.equal(tradePrivateAliases(sample(null),"sale","s").size,0);
  console.log("PASS quick search excludes ambiguous private aliases without hiding other SKUs or applying unverified prices");
}
{
  const row={party_id:"s",side:"sale",sku_id:"p",alias:"전용 팬",active:true};
  const db={parties:[{id:"s",trade_side:"sale",code:"S1"},{id:"b",trade_side:"purchase",code:"P1"}],permissions:["erp_finance_view"],
    finance:{products:["p","k","hidden","suspended"].map(id=>({id,code:id})),
      privateBooks:[],privateItems:[row,{...row,party_id:"b",side:"purchase",alias:"매입용"},
      {...row,sku_id:"k"},{...row,sku_id:"hidden",active:false},{...row,sku_id:"suspended",suspended:true}]
        .map((entry,i)=>({...entry,id:"alias-"+i}))}};
  assert.deepEqual([...tradePrivateAliases(db,"sale","s")],[["p","전용 팬"],["k","전용 팬"]]);
  assert.deepEqual([...tradePrivateAliases(db,"purchase","b")],[["p","매입용"]]);
  assert.equal(tradePrivateAliases(db,"sale","b").size,0);
  assert.equal(tradePrivateAliases({...db,permissions:[]},"sale","s").size,0);
  db.finance.privateItems.push({...row,id:"dup",alias:"충돌"});
  assert.deepEqual([...tradePrivateAliases(db,"sale","s")],[["k","전용 팬"]]);
  db.finance.privateBooks.push({party_id:"s",side:"sale",enabled:false});
  assert.equal(tradePrivateAliases(db,"sale","s").size,0);
  console.log("PASS quick item aliases belong only to active unambiguous rows of the selected trade book");
}

import {clearedTermsNotice} from "../static/erp/ledger.js";
{
  const db={parties:[{id:"src",code:"S1",name:"예시"},{id:"dest",code:"S2",name:"예시"},
    {id:"buyer",code:"P1",name:"예시"}],finance:{products:[{id:"pan",code:"PAN"},{id:"kit",code:"KIT"}]}};
  const terms={kind:"sale",party:"src",sku:"pan",qty:"4",price:"1810",qtyOrigin:"전용품목",
    privatePriceOrigin:true,resetQty:true,resetPrice:true};
  const notice=(override={},scope=["dest","sale","pan",""])=>clearedTermsNotice(db,{...terms,...override},JSON.stringify(scope));
  assert.match(notice(),/매출 · S1 · PAN → 매출 · S2 · PAN .*전용품목 수량·단가 적용 해제/);
  assert.match(notice({resetQty:false}),/전용품목 단가 적용 해제. 단가를 비웠습니다/);
  assert.match(notice({resetPrice:false}),/전용품목 수량 적용 해제. 수량을 1로 되돌렸습니다/);
  assert.match(notice({},["","purchase","pan",""]),/매입 · PAN · 거래처 미선택/);
  assert.match(notice({},["buyer","purchase","kit",""]),/매입 · P1 · KIT/);
  assert.match(notice({},["dest","sale","","shipping"]),/매출 · S2 · 배송비/);
  const mixed=notice({privatePriceOrigin:false,recentId:"S-101",recentQtyId:null});
  assert.match(mixed,/전용품목 수량 · 최근 거래 단가/);
  assert.doesNotMatch(mixed,/1810|S-101|src|dest|예시/);
  assert.match(notice({qtyOrigin:"품목대장",privatePriceOrigin:false,catalogLabel:"1등급"}),/품목대장 수량·단가/);
  assert.match(notice({qtyOrigin:null,recentQtyId:"A-1",privatePriceOrigin:false,catalogLabel:"기준"}),/최근 거래 수량 · 품목대장 단가/);
  console.log("PASS quick trade names cleared terms by side and code without exposing previous amounts or references");
}

import {savedPrivateItem} from "../static/erp/ledger.js";
{
  const data={party:"s",side:"sale",sku:"p",request:"00000000-1111-2222-3333-444444444444",revision:1,
    alias:"  전용 팬 ",active:true,price:2961,qty:10};
  const row={id:data.request,party_id:"s",side:"sale",sku_id:"p",revision:2,alias:"전용 팬",
    quantity:10,price:2961,active:true,suspended:false};
  const db={actor:1,permissions:["erp_finance_view","erp_finance_write"],
    parties:[{id:"s",code:"S1",name:"동명",trade_side:"sale"}],
    finance:{privateItems:[{...row,id:"prior",price:1810,revision:1}],privateBooks:[],
      products:[{id:"p",code:"PAN",name:"팬",unit:"개"}]}};
  const fresh=structuredClone(db);
  fresh.finance.privateItems=[row];
  assert.equal(savedPrivateItem(db,fresh,data),row);
  assert.equal(savedPrivateItem(db,fresh,{...data,request:data.request.replaceAll("-","")}),row);
  assert.equal(savedPrivateItem(db,undefined,data),null);
  for(const change of [{revision:3},{alias:"다른 팬"},{id:"another"},{quantity:1},{price:1800},
      {suspended:true},{suspended:undefined},{active:false},{party_id:"other"},{side:"purchase"},{sku_id:"other"}]){
    const altered=structuredClone(fresh);
    Object.assign(altered.finance.privateItems[0],change);
    assert.equal(savedPrivateItem(db,altered,data),null);
  }
  for(const mutation of [d=>d.actor++,d=>d.permissions.pop(),d=>d.finance.products[0].unit="박스",
    d=>d.parties[0].code="S2",d=>d.finance.privateItems.push(row),
    d=>d.finance.privateBooks.push({party_id:"s",side:"sale",enabled:false})]){
    const altered=structuredClone(fresh);
    mutation(altered);
    assert.equal(savedPrivateItem(db,altered,data),null);
  }
  console.log("PASS private book return verifies the submitted action and exact saved revision before focusing");
}

import {privateSwitchError} from "../static/erp/ledger.js";
{
  const options={party:"s",side:"sale",enabled:false,revision:0};
  const row={id:"i",party_id:"s",side:"sale",sku_id:"k",price:3000,quantity:1,alias:"세트",revision:1,active:true,suspended:false};
  const setting={party_id:"s",side:"sale",revision:1,enabled:false};
  const db={actor:1,permissions:["erp_finance_view","erp_finance_write"],
    parties:[{id:"s",code:"S1",name:"동명",trade_side:"sale"}],
    finance:{privateItems:[row,{...row,id:"j",sku_id:"p",active:false}],privateBooks:[]}};
  const check=(change,expected,opts={})=>{
    const fresh=structuredClone(db);
    change(fresh.finance,fresh);
    assert.match(privateSwitchError(db,fresh,{...options,...opts}),expected);
  };
  check(f=>f.privateItems.reverse(),/^$/);
  check(f=>f.privateItems.push({...row,party_id:"other",id:"x"}),/^$/);
  check(f=>f.privateBooks.push({...setting,side:"purchase"}),/^$/);
  check((f,d)=>d.actor++,/권한/);
  check((f,d)=>d.permissions.pop(),/권한/);
  check((f,d)=>d.parties[0].code="S2",/거래처/);
  check(f=>delete f.privateBooks,/설정/);
  check(f=>f.privateBooks.push(null),/설정/);
  check(f=>f.privateItems.push(null),/사용 상태/);
  check(f=>f.privateBooks.push(setting),/설정/);
  check(f=>f.privateItems.pop(),/사용 상태/);
  check(f=>f.privateItems[1].active=true,/사용 상태/);
  check(f=>f.privateItems[0].price++,/사용 상태/);
  check(f=>f.privateItems[0].suspended=true,/사용 상태/);
  check(f=>f.privateItems.push({...row,id:"another"}),/사용 상태/);
  check(f=>f.privateItems[0].id="j",/사용 상태/);
  db.finance.privateBooks=[setting];
  db.finance.privateItems.forEach(item=>item.suspended=true);
  const resume={enabled:true,revision:1};
  check(()=>{},/^$/,resume);
  check(()=>{},/설정/);
  check(f=>f.privateBooks.push(setting),/설정/,resume);
  check(f=>f.privateBooks[0].revision++,/설정/,resume);
  check(f=>f.privateItems[0].suspended=false,/사용 상태/,resume);
  console.log("PASS private book switches verify the full selected book including hidden and stopped items");
}

import {privateCopyError,privateEditError,privateItemStamp} from "../static/erp/ledger.js";
{
  assert.equal(privateItemStamp({created_at:"2026-12-30T16:12:59Z",revision:3,actor:7}),"2026-12-31 01:12 · 3차 · #7");
  for(const created_at of [null,undefined,"invalid",""])
    assert.equal(privateItemStamp({created_at,revision:1}),"일시 미확인 · 1차 · 입력자 미확인");
  console.log("PASS incomplete display dates do not prevent opening a private item picker");
}
{
  const options={party:"dest",sourceParty:"src",side:"purchase",sources:["orig"]};
  const source={id:"orig",party_id:"src",sku_id:"kit",side:"purchase",price:1760,quantity:3,active:true,suspended:false,alias:"전용 세트",revision:1};
  const db={actor:"1",permissions:["erp_finance_view","erp_finance_write"],
    parties:["src","dest"].map((id,i)=>({id,code:"P"+i,name:"동명상사",trade_side:"purchase"})),
    finance:{products:[{id:"kit",code:"KIT",name:"세트",unit:"개"}],privateBooks:[],privateItems:[source]}};
  const check=(change,expected,opts={})=>{
    const fresh=structuredClone(db);
    change(fresh);
    assert.match(privateCopyError(db,fresh,{...options,...opts}),expected);
  };
  check(d=>d.finance.privateItems.push({...source,id:"other",party_id:"dest",side:"sale"}),/^$/);
  check(d=>d.actor="2",/권한/);
  check(d=>d.permissions.pop(),/권한/);
  check(()=>{},/중복/,{sources:["orig","orig"]});
  check(()=>{},/거래처/,{sourceParty:"dest"});
  check(()=>{},/거래처/,{side:"sale"});
  check(d=>d.parties[0].code="P1",/거래처/);
  check(d=>d.parties[1].trade_side="sale",/거래처/);
  check(d=>d.finance.products[0].unit="박스",/품목 정보/);
  check(d=>d.finance.products.push({...d.finance.products[0],id:"second"}),/품목 정보/);
  check(d=>delete d.finance.privateBooks,/전용품목장/);
  check(d=>d.finance.privateBooks.push(null),/전용품목장/);
  const settingFor=party_id=>({party_id,side:"purchase",enabled:true,revision:2});
  for(const id of ["src","dest"]){
    const book=settingFor(id);
    const role=id==="src"?/가져올 전용품목장/:/받는 전용품목장/;
    check(d=>d.finance.privateBooks.push(book),role);
    check(d=>d.finance.privateBooks.push({...book,side:"sale"}),/^$/);
    check(d=>d.finance.privateBooks.push({...book,party_id:"other"}),/^$/);
    for(const diff of [{enabled:"false"},{enabled:1},{revision:0},{revision:undefined}])
      check(d=>d.finance.privateBooks.push({...book,...diff}),role);
    db.finance.privateBooks=[book];
    check(()=>{},/^$/);
    check(d=>d.finance.privateBooks.push(book),role);
    check(d=>d.finance.privateBooks.pop(),role);
    check(d=>d.finance.privateBooks[0].revision+=2,role);
    db.finance.privateBooks=[];
  }
  check(d=>delete d.finance.privateItems[0].suspended,/원본/);
  for(const party_id of ["src","dest"])
    check(d=>d.finance.privateBooks.push({party_id,side:"purchase",enabled:false}),/중지/);
  for(const active of [true,false])
    check(d=>d.finance.privateItems.push({...source,id:"new",party_id:"dest",active}),/받는 장부/);
  for(const change of [{active:false},{suspended:true},{quantity:2},{price:1},{alias:"새 이름"},{revision:2},{id:"next"},{party_id:"other"}])
    check(d=>Object.assign(d.finance.privateItems[0],change),/원본/);
  check(d=>d.finance.privateItems.push({...source,id:"other"}),/원본/);
  check(d=>d.finance.privateItems.push({...source,party_id:"else"}),/원본/);
  assert.equal(activePrivateParties({privateItems:[{...source,suspended:true}]},"purchase").size,0);
  console.log("PASS private copy rechecks both ledgers, source revisions, units and stopped destinations");
  const edit={party:"src",side:"purchase",sku:"kit"};
  const verify=(change,expected)=>{
    const fresh=structuredClone(db);
    change(fresh);
    assert.match(privateEditError(db,fresh,edit),expected);
  };
  verify(()=>{},/^$/);
  verify(d=>d.finance.privateBooks.push(settingFor("src")),/전용품목장/);
  verify(d=>d.finance.privateBooks.push(settingFor("dest")),/^$/);
  verify(d=>d.finance.privateItems[0].revision++,/기존 전용품목/);
  verify(d=>delete d.finance.privateItems[0].suspended,/기존 전용품목/);
  verify(d=>d.finance.privateItems.push(null),/전용품목장/);
  verify(d=>d.finance.privateItems[0].active=false,/기존 전용품목/);
  verify(d=>d.finance.products[0].unit="박스",/품목 정보/);
  verify(d=>d.finance.privateBooks.push({party_id:"src",side:"purchase",enabled:false}),/중지/);
  db.permissions.push("erp_view");
  db.itemProfiles=[{code:"KIT",quantity:3,purchase_price:1700}];
  verify(d=>d.itemProfiles[0].purchase_price++,/^$/);
  db.finance.privateItems=[];
  verify(d=>d.itemProfiles[0].purchase_price++,/기준 수량·단가/);
  verify(d=>d.itemProfiles[0].quantity++,/기준 수량·단가/);
  verify(d=>d.finance.privateItems.push(source),/기존 전용품목/);
  verify(d=>d.finance.privateItems.push({...source,party_id:"dest"}),/^$/);
  console.log("PASS private edits compare the original terms and only new items recheck catalogue defaults");
}

import {renewalPreview,renewalChange,renewalSourceError,filterRenewals} from "../static/erp/ledger.js";
{
  assert.deepEqual(renewalChange({price:1810},2961),{label:"인상",detail:"+1,151원 · +63.59%"});
  assert.deepEqual(renewalChange({price:3000},2961),{label:"인하",detail:"-39원 · -1.30%"});
  assert.equal(renewalChange({price:20000},20001).detail,"+1원 · +0.01%");
  assert.equal(renewalChange({price:90000},89999).detail,"-1원 · 0.01% 미만");
  assert.equal(renewalChange({price:1000},1000).label,"동결");
  assert.deepEqual(renewalChange(undefined,1000),{label:"신규"});
  assert.deepEqual(renewalChange({price:0},1000),{label:"비교 불가"});
  assert.equal(renewalChange({price:1000},0).label,"단가 미확인");
  const opts={party:"s",side:"sale",priceOnly:true,includeNew:true};
  const item={id:"i",sku_id:"p",party_id:"s",side:"sale",price:1810,quantity:4,active:true,suspended:false,alias:"전용팬",revision:1};
  const entry={id:"e",sku_id:"p",party_id:"s",party_code:"S1",kind:"sale",state:"posted",quantity:10,serial:44,
    price:2961,gross:32570,tax:2960,reviewed_amount:32571,reference:"V-1",balju_order:"S-101",balju_line:"A-1"};
  const extra={...entry,id:"e2",sku_id:"k",serial:42,reference:"V-2",balju_order:"S-1010",balju_line:"A-10"};
  const ret={...entry,id:"r",target_id:"e",kind:"sale_return",quantity:2};
  const pending={...ret,id:"d",state:"draft",quantity:1};
  const finance={privateItems:[item],privateBooks:[],products:[{id:"p",code:"PAN",name:"팬",unit:"개"},{id:"k",code:"KIT",unit:"개"}],
    entries:[entry,extra,ret,pending,{...entry,id:"rev",serial:45,reversal_id:"void"}]};
  const db={actor:1,permissions:["erp_finance_view","erp_finance_write"],parties:[{id:"s",trade_side:"sale",name:"A",code:"S1"}],finance};
  const {rows}=renewalPreview(finance,opts);
  const pane=filterRenewals(rows,"주문번호:S-101 주문행:A-1 팬 인상");
  assert.equal(pane.length,1);
  assert.equal(pane[0].source,entry);
  assert.equal(pane[0].qty,4);
  assert.match(pane[0].room,/가능 7개/);
  assert.equal(filterRenewals(rows,"전표번호:V-1 전용팬")[0].source,entry);
  assert.equal(filterRenewals(rows,"주문번호:S-101 주문행:A-10").length,0);
  const verify=(patch,chosen=pane)=>renewalSourceError(db,{...db,finance:{...finance,...patch}},opts,chosen);
  assert.equal(verify({}),"");
  assert.match(verify({entries:[entry,extra,ret]}),/반품/);
  assert.match(verify({entries:[entry,extra,ret,pending,{...entry,id:"e3",serial:46}]}),/최근 전표/);
  assert.match(verify({entries:[entry,{...entry,id:"twin"}]}),/순번/);
  assert.match(verify({entries:[entry,entry]}),/식별자/);
  assert.match(verify({entries:[{...entry,serial:"?"}]}),/순번/);
  assert.match(verify({entries:[{...entry,price:undefined}]}),/수량과 단가/);
  assert.match(verify({entries:[{...entry,balju_line:"A-10"},extra,ret,pending]}),/최근 전표/);
  assert.match(verify({privateItems:[item,{...item,id:"second"}]}),/중복/);
  assert.match(verify({privateItems:[{...item,revision:2}]}),/전용 조건/);
  assert.match(verify({privateBooks:[{party_id:"s",side:"sale",enabled:false}]}),/중지/);
  const book={party_id:"s",side:"sale",enabled:true,revision:2};
  const checked={...finance,privateBooks:[book]};
  const apply=privateBooks=>renewalSourceError({...db,finance:checked},
    {...db,finance:{...finance,privateBooks}},opts,pane);
  assert.equal(apply([book]),"");
  for(const books of [[null],[book,book],[{...book,enabled:1}],[{...book,revision:0}],
      [{...book,revision:undefined}],[],[{...book,revision:4}]])
    assert.match(apply(books),/전용품목장/);
  assert.match(verify({privateBooks:[book]}),/전용품목장/);
  assert.equal(verify({privateBooks:[{...book,side:"purchase",enabled:false}]}),"");
  for(const change of [{suspended:undefined},{suspended:null},{active:undefined},{active:1},
      {suspended:true},{revision:0},{quantity:0},{sku_id:""},{alias:" "},{price:undefined}]){
    const patch={privateItems:[{...item,...change}]};
    const result=renewalPreview({...finance,...patch},opts);
    assert.equal(result.rows.length,0);
    assert.match(result.error,/전용품목/);
    assert.match(verify(patch),/전용품목/);
  }
  assert.equal(verify({privateItems:[item,{...item,id:"b",side:"purchase",suspended:undefined}]}),"");
  assert.equal(verify({privateItems:[item,{...item,id:"c",party_id:"other",suspended:true}]}),"");
  assert.match(verify({products:[...finance.products,{id:"dup",code:"PAN"}]}),/품목 정보/);
  for(const code of [undefined,"",null," ",5])
    assert.match(verify({products:[finance.products[0],{...finance.products[1],code}]}),/품목 정보/);
  assert.match(verify({entries:[{...entry,reviewed_amount:32570},extra,ret,pending]}),/최근 전표/);
  console.log("PASS private renewal rejects missing availability and changed book revisions within the selected ledger");
  assert.match(renewalSourceError(db,{...db,actor:2},opts,pane),/사용자/);
  assert.match(renewalSourceError(db,{...db,parties:[{...db.parties[0],code:"S2"}]},opts,pane),/거래처/);
  for(const problem of [[{...entry,reviewed_amount:99},extra],[entry,extra,{...ret,quantity:11}]]){
    const result=renewalPreview({...finance,entries:problem},opts);
    assert.deepEqual(result.excluded,["PAN"]);
    assert.deepEqual(result.rows.map(row=>row.product.code),["KIT"]);
    assert.equal(verify({entries:problem},filterRenewals(rows,"KIT")),"");
  }
  console.log("PASS private renewals explain per-unit deltas and recheck the selected original, party, returns and prior terms");
}

import {postedPrivateComparison,postedPrivateNotice} from "../static/erp/ledger.js";
{
  const row={state:"posted",kind:"sale",sku_id:"A",party_id:"S",quantity:3,price:1000,private_basis:"old"};
  const quote={active:true,id:"new",sku_id:"A",party_id:"S",side:"sale",quantity:7,price:1100,alias:"팬",revision:2};
  assert.match(postedPrivateNotice(row,[quote]),/팬 · 2차 · 7 × 1,100원.*단가 -100원 · 공급가액 -300원/);
  assert.match(postedPrivateNotice(row,[{...quote,price:1000}]),/전용가격과 동일/);
  assert.match(postedPrivateNotice(row,[{...quote,side:"purchase"}]),/조건 없음/);
  assert.equal(postedPrivateNotice(row,[{...quote,id:"old"}]),"");
  for(const patch of [{state:"draft"},{reversal_id:"x"},{movement_id:"x"},{balju_link:true},{balju_line:"x"},{private_basis:null}])
    assert.equal(postedPrivateNotice({...row,...patch},[quote]),"");
  console.log("PASS posted private comparisons preserve the booked quantity across revisions");
  for(const [patch,label] of [
    [{},"전용단가·수량 차이"],[{quantity:3},"전용단가 차이"],[{price:1000},"전용수량 차이"],
    [{price:1000,quantity:3},"전용조건 갱신"],[{active:false},"전용품목 사용 중지"],
    [{suspended:true},"거래처 전용대장 사용 중지"],[{side:"purchase"},"현재 조건 확인 불가"]
  ]){
    const items=[{...quote,...patch}];
    assert.deepEqual(postedPrivateComparison(row,items),{label,notice:postedPrivateNotice(row,items)});
  }
  assert.equal(postedPrivateComparison(row,undefined),null);
  assert.equal(postedPrivateComparison({...row,balju_line:"line"},[quote]),null);
  console.log("PASS posted voucher flags distinguish quantity, price, revision and inactive terms");
}
import {privateSlipAction,privateSlipError,privatePriceComparison,privatePickerStep,privateChoiceScroll,privateDraftChange,privateDraftNotice,slipFocusScroll} from "../static/erp/ledger.js";
{
  const scroll=(top,bottom)=>slipFocusScroll({top,bottom},77,602);
  assert.equal(scroll(584,628),26);
  assert.equal(scroll(584,628.5),27);
  assert.equal(scroll(59,104),-18);
  assert.equal(scroll(78,600),0);
  assert.equal(scroll(124,824),47);
  assert.equal(scroll(77,777),0);
  assert.equal(scroll(0,0),0);
  assert.equal(slipFocusScroll({top:10,bottom:50},110,110),0);
  console.log("PASS voucher keyboard focus clears wrapped buttons and keeps tall items at the top");
}
{
  const row={state:"draft",kind:"sale",sku_id:"A",party_id:"P",private_basis:"old",price:1200,quantity:3};
  const quote={id:"new",active:true,side:"sale",sku_id:"A",party_id:"P",quantity:9,price:1300};
  const notice=privateDraftNotice(row,[{...quote,id:"purchase-q",side:"purchase",price:700},quote]);
  assert.match(notice,/수량 3 → 9.*초안 수량 기준.*단가 -100원.*공급가액 -300원/);
  assert.match(privateDraftNotice(row,[{...quote,suspended:true}]),/사용할 수 없게/);
  assert.match(privateDraftNotice(row,[{...quote,suspended:true}]),/거래처 전용대장 사용 중지/);
  assert.match(privateDraftNotice(row,[{...quote,active:false}]),/전용품목 사용 중지/);
  assert.match(privateDraftNotice(row,[{...quote,alias:"변경",revision:3}]),/변경 · 3차/);
  assert.match(privateDraftNotice(row,[{...quote,party_id:"other",active:false}]),/현재 조건 확인 불가/);
  assert.equal(privateDraftNotice(row,[{...quote,id:"old"}]),"");
  for(const patch of [{state:"posted"},{private_basis:null},{balju_line:"1"},{balju_link:"2"},{movement_id:"3"}])
    assert.equal(privateDraftNotice({...row,...patch},[quote]),"");
  console.log("PASS private draft notices compare only the matched quote at the entered quantity");
}
{
  const row={private_basis:"old",quantity:3,price:1000};
  const updated={id:"new",quantity:3,price:1000};
  assert.equal(privateDraftChange(row,{...updated,id:"old"}),"");
  assert.equal(privateDraftChange({...row,private_basis:null},updated),"");
  assert.match(privateDraftChange(row,null),/사용할 수 없게/);
  assert.match(privateDraftChange(row,updated),/수량과 단가는 초안과 같습니다/);
  assert.match(privateDraftChange(row,{...updated,quantity:4}),/수량 3 → 4 · 단가 동일/);
  assert.match(privateDraftChange(row,{...updated,price:900}),/수량 동일 · 단가 1,000원 → 900원/);
  console.log("PASS private item draft review separates revised quantities, prices, equal terms and inactive items");
}
{
  const scroll=(top,bottom)=>privateChoiceScroll({top,bottom},10,510);
  assert.equal(scroll(12,509),0);
  assert.equal(scroll(212,560.5),51);
  assert.equal(scroll(-30.5,280),-41);
  assert.equal(scroll(-240,480),-30);
  assert.equal(scroll(-210,510),0);
  assert.equal(privateChoiceScroll({top:30,bottom:600},100,100),0);
  console.log("PASS private bulk picker keeps the active choice clear of the sticky footer even on tall cards");
}
{
  const step=(key,i=-1,n=3,event={})=>privatePickerStep({key,...event},i,n);
  assert.equal(step("Enter"),0);
  assert.equal(step("ArrowDown"),0);
  assert.equal(step("ArrowUp"),2);
  assert.equal(step("ArrowUp",0),-1);
  assert.equal(step("ArrowDown",1),2);
  assert.equal(step("ArrowDown",2),2);
  assert.equal(step("/",2),-1);
  assert.equal(step("Enter",1),undefined);
  assert.equal(step(" ",1),undefined);
  assert.equal(step("ArrowDown",-1,0),undefined);
  for(const flags of [{ctrlKey:true},{altKey:true},{repeat:true},{metaKey:true},{isComposing:true},{keyCode:229}])
    assert.equal(step("Enter",-1,2,flags),undefined);
  console.log("PASS private picker arrows and search Enter move focus without applying a price");
}
import {appliedPrivateName,matchingSlipLine,journalLineMatcher,journalMovementLine} from "../static/erp/desktop.js";
{
  const entry={reference:"QA  10-02",voucher_ref:"QA  10",voucher_line:2,party_code:"S1",balju_line:"UID1",balju_order:"SO7"};
  const match=q=>journalLineMatcher(q,new Map(),new Map(),()=>[])(entry);
  assert.ok(match('전표번호:"QA  10" 전표행:2 전표행번호："QA  10-02" 주문행:UID1'));
  for(const q of ['전표번호:"QA 10"','전표번호:"QA  10','전표번호:""','전표번호:"qa  10"',
    '전표행번호:"QA  10"','전표번호:"QA  10" 주문행:UID2','전표번호:"QA  10" 전표행:1'])
    assert.equal(match(q),false);
  const imported={...entry,balju_order:"SO  1",balju_line:"U 1"};
  const orderQuery='주문번호:"SO  1" 주문행："U 1" 전표번호:"QA  10" 전표행:2 거래처코드:S1';
  for(const accepts of [q=>journalLineMatcher(q,new Map(),new Map(),()=>[])(imported),
      q=>partyLedgerLookup(q,[])({entry:imported,search:[]})]){
    assert.ok(accepts(orderQuery));
    for(const q of [orderQuery.replace("SO  1","SO 1"),orderQuery.replace("U 1","U 10"),
        orderQuery.replace("U 1","u 1"),'주문번호:"  "','주문행:""','주문행:"U 1','주문번호:" SO  1"'])
      assert.equal(accepts(q),false);
  }
  console.log("PASS quoted voucher and line references preserve spaces and exact case");
}
{
  const entry={movement_id:"M",party_id:"S",sku_id:"P",kind:"sale_return",reference:"RT1"};
  const moves=new Map([["M",{operation:"return",party_id:"S",sku_id:"P",line_ref:"L-12"}]]);
  const movementLine=journalMovementLine(entry,moves);
  assert.equal(movementLine,"L-12");
  for(const patch of [{party_id:"B"},{sku_id:"Q"},{kind:"sale"},{movement_id:null}])
    assert.equal(journalMovementLine({...entry,...patch},moves),"");
  const match=q=>journalLineMatcher(q,new Map(),new Map(),()=>[])({...entry,movementLine});
  assert.ok(match("전표번호:RT1 물류행：L-12"));
  for(const q of ["물류행:","물류행:L-1","물류행:l-12","주문행:L-12","물류행:L-12 전표번호:RT2"])assert.equal(match(q),false);
  console.log("PASS daybook matches exact logistics lines independently of Balju order lines");
}
{
  const rows=[{id:"A",no_proof:true,balju_line:"L1"},{id:"B",no_proof:false,balju_line:"L2"},{id:"C"}];
  const ids=q=>rows.filter(journalLineMatcher(q,new Map(),new Map(),()=>["증빙:없음 증빙:미표시"])).map(r=>r.id);
  assert.deepEqual(ids("증빙:없음"),["A"]);
  assert.deepEqual(ids("증빙：미표시"),["B","C"]);
  assert.deepEqual(ids("증빙:미표시 주문행:L2"),["B"]);
  for(const q of ["증빙:","증빙:있음","증빙:없음 증빙:미표시","증빙:없음 주문행:L2"])assert.deepEqual(ids(q),[]);
  console.log("PASS proof marking filters never infer evidence from memo or another order line");
}
{
  const rows=[{id:1,slip_priority:"important",balju_line:"A"},{id:2,slip_priority:"very_important",no_proof:true},
    {id:3,slip_priority:"normal"},{id:4,slip_priority:null}];
  const ids=q=>rows.filter(journalLineMatcher(q,new Map(),new Map(),()=>["중요도:중요"])).map(r=>r.id);
  assert.deepEqual(ids("중요도:중요"),[1]);
  assert.deepEqual(ids("중요도：매우중요 증빙:없음"),[2]);
  assert.deepEqual(ids("중요도:보통"),[3,4]);
  for(const q of ["중요도:","중요도:상","중요도:중요 중요도:보통","중요도:매우중요 주문행:A"])assert.deepEqual(ids(q),[]);
  console.log("PASS exact ledger priority distinguishes important from very important on a single line");
}
{
  const displayLines=[{id:"A",sku_id:"1",balju_order:"SO-1",balju_line:501,memo:"서울 배송"},
    {id:"B",sku_id:"2",balju_order:"SO-2",balju_line:502,memo:"부산 배송"}];
  const products=new Map([["1",{code:"PAN"}],["2",{code:"LID"}]]);
  const find=query=>matchingSlipLine({displayLines},"A",journalLineMatcher(query,products,new Map(),e=>[e.memo]))?.id;
  assert.equal(find("서울 배송"),"A");
  assert.equal(find("so-2  502 lid 부산"),"B");
  assert.equal(find("SO-1 502"),undefined);
  assert.equal(find("PAN 부산"),undefined);
  Object.assign(displayLines[1],{voucher_ref:"V2",voucher_line:2,balju_line:"UID2",bank_ref:"TX-2",party_code:"P2"});
  assert.equal(find("전표번호:V2 전표행:2 통장거래번호:TX-2 거래처코드:P2 부산"),"B");
  assert.equal(find("주문번호:SO-2 주문행:UID2"),"B");
  assert.equal(find("주문번호:SO-1 주문행:UID2"),undefined);
  assert.equal(find("전표번호:v2"),undefined);
  assert.equal(find("통장거래번호:TX-2 서울"),undefined);
  const status=e=>({state:e.id==="A"?"보관 일치":"보관 후 변경"});
  const archived=query=>matchingSlipLine({displayLines},"A",journalLineMatcher(query,products,new Map(),
    e=>[e.memo,"개별명세서:발송"],[],undefined,status))?.id;
  assert.equal(archived("개별명세서:변경 주문행:UID2 품목코드:LID"),"B");
  assert.equal(archived("개별명세서：일치 주문번호:SO-1"),"A");
  assert.equal(archived("개별명세서:일치 주문행:UID2"),undefined);
  assert.equal(archived("개별명세서:변경 품목코드:PAN"),undefined);
  assert.equal(archived("개별명세서:발송"),undefined);
  console.log("PASS individual statement state, order and SKU resolve to a single journal line");
  console.log("PASS compound journal searches match order, line and SKU on one member only");
  displayLines[0].item_memos=["상자","","","",""];
  displayLines[1].item_memos=["","검품","AA-09","","<포장>"];
  assert.equal(find("품목코드:LID aa-09 검품"),"B");
  assert.equal(find("주문행:UID2 <포장>"),"B");
  assert.equal(find("상자 검품"),undefined);
  assert.equal(find("품목코드:PAN 검품"),undefined);
  assert.equal(find("주문행:501 AA-09"),undefined);
  console.log("PASS memo slots and typed order filters stay on the same journal line");
}
{
  const lines=[{id:"a",reference:"B-1"},{id:"b",reference:"B-1-02"}];
  const search=(id,q)=>matchingSlipLine({displayLines:lines},id,e=>e.reference.includes(q));
  assert.equal(search("b","B-1"),lines[1]);
  assert.equal(search("a","02"),lines[1]);
  assert.equal(search("c","B-1"),lines[0]);
  assert.equal(search("b","B-2"),undefined);
  console.log("PASS selected member survives a shared reference search while narrower hits still navigate");
}
{
  const applied={private_basis:"old",private_alias:"기존 매입처 별칭",private_revision:2,
    quantity:3,price:1000,tax:300,gross:3300,memo:"정상 거래"};
  assert.equal(appliedPrivateName(applied),"기존 매입처 별칭 · 2차");
  for(const key of ["balju_line","balju_link","movement_id"])
    assert.equal(appliedPrivateName({...applied,[key]:"linked"}),"");
  const bundle={displayLines:[{...applied,id:"a",private_alias:"다른 별칭"},{...applied,id:"b"}]};
  assert.equal(matchingSlipLine(bundle,"a",e=>appliedPrivateName(e).includes("기존 매입처")).id,"b");
  console.log("PASS applied alias search targets the matching manual voucher line only");
  for(const missing of ["private_basis","private_alias","private_revision"])
    assert.equal(appliedPrivateName({...applied,[missing]:null}),"");
  assert.doesNotMatch(slipLineTable(applied,{name:"팬",unit:"개"}),/매입처 별칭/);
  console.log("PASS applied party item name stays separate from trade memo and printed line table");
}
{
  const trade={id:"e",state:"posted",factor:1,kind:"sale",party_id:"ps",sku_id:"a",quantity:3,
    price:1200,tax:360,gross:3960,private_item_source:true};
  const db={permissions:["erp_finance_write"],parties:[{id:"ps",trade_side:"sale"},{id:"pp",trade_side:"purchase"}],
    finance:{products:[{id:"a",code:"A",name:"팬",unit:"개"}],privateBooks:[],privateItems:[]}};
  const action=(overrides={})=>privateSlipAction(db,{...trade,...overrides});
  assert.equal(typeof action(),"function");
  assert.equal(action({displayLines:[trade]}),null);
  assert.equal(typeof action({voucher_ref:"P-1",voucher_count:2,voucher_line:"2"}),"function");
  assert.equal(typeof action({kind:"purchase",party_id:"pp"}),"function");
  for(const bad of [{state:"draft"},{factor:-1},{reversal_id:"x"},{movement_id:"x"},{balju_link:"x"},
    {balju_line:"x"},{private_item_source:false},{private_item_source:undefined},{kind:"sale_return"},
    {party_id:"pp"},{sku_id:"b"},{quantity:0},{price:0},{kind:"income"}])assert.equal(action(bad),null);
  db.permissions=[];
  assert.equal(action(),null);
  db.permissions.push("erp_finance_write");
  const item={party_id:"ps",side:"sale",sku_id:"a"};
  db.finance.privateBooks=[{...item,enabled:false}];
  assert.equal(action(),null);
  db.finance.privateBooks[0].enabled=true;
  for(const active of [true,false]){
    db.finance.privateItems=[{...item,active}];
    assert.equal(action(),null);
    assert.equal(typeof action({party_id:"pp",kind:"purchase"}),"function");
  }
  console.log("PASS private registration is explicit, new only and scoped to the posted manual trade");
}
{
  const row={id:"e2",state:"posted",kind:"purchase",party_id:"p",sku_id:"a",quantity:1,
    price:2961,gross:3260,tax:299,private_item_source:true,voucher_ref:"V",voucher_line:2,voucher_count:2};
  const db={actor:1,permissions:["erp_finance_view","erp_finance_write","erp_view"],
    parties:[{id:"p",name:"공통",code:"P",trade_side:"purchase"},{id:"s",name:"공통",code:"S",trade_side:"sale"}],
    finance:{entries:[{...row,id:"e1",voucher_line:1},row],products:[{id:"a",code:"A",name:"팬",unit:"개"}],
      privateBooks:[],privateItems:[{party_id:"s",side:"sale",sku_id:"a"}]}};
  const check=change=>{
    const fresh=structuredClone(db);
    change(fresh,fresh.finance,fresh.finance.entries[1]);
    return privateSlipError(db,fresh,{...row});
  };
  assert.equal(check((_,f,r)=>{f.entries.reverse();r.remaining=0;f.products[0].price=3000;}),"");
  for(const diff of [{private_item_source:false},{reversal_id:"r"},{state:"draft"},{balju_order:"S-101"},
    {balju_line:"A-1"},{movement_id:"m"},{quick_entry:true},{private_basis:"q"},{voucher_line:1},
    {quantity:2},{price:2962},{gross:3257},{tax:296},{party_id:"s"},{sku_id:"b"},{reference:"V2"}])
    assert.match(check((_,f,r)=>Object.assign(r,diff)),/확정 전표/);
  assert.match(check((_,f,r)=>f.entries.push(r)),/확정 전표/);
  assert.match(check((_,f)=>f.entries.pop()),/확정 전표/);
  assert.match(check(d=>d.actor++),/권한/);
  assert.match(check(d=>d.parties[0].code="P2"),/거래처/);
  assert.match(check(d=>d.itemProfiles=[{code:"A",tax_free:true}]),/품목 정보/);
  assert.match(check((_,f)=>f.privateBooks=null),/전용품목장/);
  const scope={party_id:"p",side:"purchase",sku_id:"a"};
  assert.match(check((_,f)=>f.privateBooks.push({...scope,enabled:false})),/중지/);
  assert.match(check((_,f)=>f.privateBooks.push({...scope,enabled:true,revision:2})),/전용품목장/);
  for(const active of [true,false])
    assert.match(check((_,f)=>f.privateItems.push({...scope,active})),/이미 등록/);
  console.log("PASS private registration rechecks the exact posted voucher line and new-only scope");
}
{
  const quote={quantity:4,price:1450};
  const compare=(price,qty="3")=>privatePriceComparison(quote,price,qty);
  assert.deepEqual(compare(1450),{text:"전용가격과 동일",different:false});
  assert.deepEqual(compare("1500"),{text:"전용가격 대비 단가 +50원 · 공급가액 +150원",different:true});
  assert.equal(compare("1350",7).text,"전용가격 대비 단가 -100원 · 공급가액 -700원");
  assert.equal(compare("1500","1e2").text,"전용가격 대비 단가 +50원");
  assert.ok(!compare("999999999999",2).text.includes("공급가액"));
  for(const price of [0,"","1.5",-1,"1e3","1000000000000",null])assert.equal(compare(price),null);
  assert.equal(privatePriceComparison(null,1000,3),null);
  assert.equal(privatePriceComparison({...quote,price:0},1000,3),null);
  assert.equal(privatePriceComparison({...quote,price:999999999999},1,3).text,"전용가격 대비 단가 -999,999,999,998원");
  console.log("PASS per-party quote comparison uses entered quantity on both sides and skips invalid or oversized totals");
}

{
  const item={party_id:"s",sku_id:"p",side:"sale",active:true,price:4200};
  const scope={party_id:"s",sku_id:"p",kind:"sale"};
  const quotes=[{...item,side:"purchase",price:2000},{...item,party_id:"t"},item];
  assert.equal(privateQuote(quotes,scope),item);
  assert.equal(privateQuote(quotes,{...scope,kind:"purchase"}).price,2000);
  assert.equal(privateQuote(quotes,{...scope,kind:"sale_return"}),null);
  assert.equal(privateQuote(quotes,{...scope,sku_id:"x"}),null);
  assert.equal(privateQuote([{...item,active:false}],scope),null);
  assert.equal(privateQuote([{...item,suspended:true}],scope),null);
  console.log("PASS active private item by exact party, trade side and SKU");
}

import {privateEntryOffers} from "../static/erp/ledger.js";
{
  const q={id:"q",party_id:"s",side:"sale",sku_id:"x",active:true,suspended:false,alias:"팬",quantity:3,price:1100,revision:1};
  const lid={...q,id:"lid",sku_id:"z",alias:"뚜껑"};
  const party={id:"s",trade_side:"sale",code:"S"};
  const products=[{id:"x",code:"PAN"},{id:"z",code:"LID"}];
  const scope={kind:"sale",party_id:"s",sku_id:"x"};
  const check=(items,patch={},parties=[party])=>privateEntryOffers({
    parties,finance:{privateBooks:[],products,privateItems:[...items,lid],...patch}},"s","sale");
  const dup={...q,id:"q2",price:1400};
  for(const items of [[dup,q],[q,dup],[q,{...dup,active:false}],[q,{...q,party_id:"other"}]]){
    assert.equal(privateQuote(items,scope),null);
    const selection=check(items);
    assert.ok(selection.issue("x"));
    assert.deepEqual([...selection.offers.values()],[lid]);
    assert.deepEqual(privateBatchQuotes({privateItems:[...items,lid]},"s","sale"),[lid]);
  }
  const book={party_id:"s",side:"sale",enabled:true};
  for(const privateBooks of [[book,book],[{...book,enabled:null}],null,[null]]){
    const result=check([q],{privateBooks});
    assert.ok(result.issue("x")&&!result.offers.size);
  }
  for(const selection of [check([q],{products:[...products,{id:"y",code:"PAN"}]}),
      check([q],{},[party,party]),check([q],{},[party,{...party,id:"s2"}]),check([null]),
      ...[{alias:""},{price:0},{quantity:1.5},{suspended:null},{active:null},{revision:-1}].map(change=>check([{...q,...change}]))])
    assert.ok(selection.issue("x")&&!selection.offers.has("x"));
  assert.equal(check([q,{...dup,party_id:"b",side:"purchase"}]).offers.get("x"),q);
  const stopped=check([],{privateItems:[{...q,suspended:true}],
    privateBooks:[{...book,enabled:false}]});
  assert.ok(!stopped.issue("x")&&!stopped.offers.size);
  console.log("PASS single, bulk and preview reject ambiguous private terms without dropping unrelated products");
}

import {filterRecentPrices,recentVoucherLabel,recentSupplyPreview,recentBookKey,recentBookScope,recentPriceColumns,manualPriceModes,manualPriceTarget} from "../static/erp/ledger.js";
{
  const edited={sku:"LID",manualStock:"main",qty:"7",price:"3200",tax:"2240"};
  const focused={...edited,manualStock:"second",qty:"2",price:"2961",tax:"588"};
  const lines=[edited,focused];
  const target=manualPriceTarget(lines,0,1);
  assert.equal(target.qty,"2");
  assert.equal(target.matches(lines,0),true);
  assert.equal(target.matches(lines,1),false);
  assert.equal(target.matches([focused,edited],0),false);
  assert.equal(target.matches([edited,{...focused}],0),false);
  for(const [field,value] of Object.entries({sku:"PAN",manualStock:"main",qty:"1",price:"3200",tax:"592"})){
    const old=focused[field];
    focused[field]=value;
    assert.equal(target.matches(lines,0),false);
    focused[field]=old;
  }
  assert.equal(manualPriceTarget(lines,0,2),undefined);
  assert.equal(manualPriceTarget([{}],0,0),undefined);
  console.log("PASS recent price application stays bound to the focused draft line and warehouse");
}
{
  const labels=compare=>recentPriceColumns(compare).map(([key,title])=>title);
  assert.deepEqual(labels(false),["일자","전표번호","수량","단가","세액","적용"]);
  assert.deepEqual(labels(true),["일자","전표번호","장부명 · 코드","수량","단가","세액","조회"]);
  assert.deepEqual(recentPriceColumns(true).filter(([key])=>key!=="book").map(([key])=>key),
    recentPriceColumns(false).map(([key])=>key));
  console.log("PASS recent price comparison has a dedicated book column without shifting quantity, price and tax labels");
}
{
  assert.equal(recentBookKey(7,"purchase"),"erp.recentPriceBook.7.purchase");
  assert.notEqual(recentBookKey(7,"sale"),recentBookKey(7,"purchase"));
  assert.notEqual(recentBookKey(7,"sale"),recentBookKey(8,"sale"));
  for(const actor of [0,-1,"1",undefined,Number.MAX_SAFE_INTEGER+1])
    assert.equal(recentBookKey(actor,"sale"),null);
  for(const side of ["sale_return","receipt","",null])assert.equal(recentBookKey(7,side),null);
  for(const saved of [null,"","current","ALL","unknown",undefined]){
    assert.equal(recentBookScope(saved,true,true),"current");
    assert.equal(recentBookScope(saved,false,true),"all");
  }
  assert.equal(recentBookScope("all",true,false),"current");
  assert.equal(recentBookScope("all",true,true),"all");
  console.log("PASS recent book preference separates user and trade side and only restores available scopes");
}
{
  for(const qty of ["","0","-1","1e2","1.2","123456789"])
    assert.equal(recentSupplyPreview(qty,500),"이번 수량 입력 후 공급가 확인");
  assert.equal(recentSupplyPreview("3",500),"이번 수량 3 × 500원 · 공급가 1,500원 · 적용 시 세액 초기화 후 재입력");
  assert.match(recentSupplyPreview("2",500000000000),/한도 초과/);
  assert.match(recentSupplyPreview("1",999999999999),/999,999,999,999원/);
  console.log("PASS recent price-only supply preview respects current quantity and ledger limit");
}
{
  const line={reference:"A",quantity:12,price:2300,tax:0,trade_date:"2026-12-01",balju_line:"X1"};
  const rows=[line,{...line,price:23000},{...line,quantity:1},{...line,tax:230}];
  const reviewed={...line,kind:"sale",price:2961,quantity:1,balju_order:"S-101",tax:299,gross:3260,reviewed_amount:3257};
  const exact={...reviewed,reviewed_amount:3260};
  const wrong=[{tax:2},{gross:3261},{kind:"sale_return"},{cost_type:"shipping"},{balju_line:null},
    {reviewed_amount:null},{reviewed_amount:"3257"},{price:2960},{quantity:2}].map(p=>({...reviewed,...p}));
  const history=[reviewed,exact,...wrong];
  assert.deepEqual(filterRecentPrices(history,"검토액：3,257원 합계:3260 세액:299 주문번호:S-101 주문행:X1"),[reviewed]);
  assert.deepEqual(filterRecentPrices(history,"검토액:3260"),[exact]);
  assert.deepEqual(filterRecentPrices(history,"검토액:3257",true),[]);
  assert.deepEqual(filterRecentPrices(history,"검토액:3257 합계:3257"),[]);
  assert.deepEqual(filterRecentPrices(history,"검토액:32,57"),[]);
  assert.equal(filterRecentPrices([{...reviewed,reviewed_amount:3264}],"검토액:3264 합계:3260").length,1);
  console.log("PASS recent price lookup keeps the reviewed amount separate from posted gross and private to the current book");
  for(const compare of [true,false]){
    assert.deepEqual(filterRecentPrices(rows,"수량:12 단가：2,300원 세액:0 주문행:X1",compare),[line]);
    assert.deepEqual(filterRecentPrices(rows,"단가:2300 세액:230",compare),[rows[3]]);
    assert.deepEqual(filterRecentPrices(rows,"수량:12원",compare),[]);
    assert.deepEqual(filterRecentPrices(rows,"공급가:27,600원 합계：27830 주문행:X1",compare),[rows[3]]);
    assert.deepEqual(filterRecentPrices(rows,"합계:27600 세액:230",compare),[]);
    assert.deepEqual(filterRecentPrices(rows,"합계:27,83",compare),[]);
    const large={...line,quantity:99999999,price:99999999,tax:2};
    assert.deepEqual(filterRecentPrices([large],"합계:9999999800000003",compare),[large]);
  }
  console.log("PASS exact recent quantity, unit price and tax on the same order line");
}
{
  const line={reference:"ROW-002",voucher_ref:"M-01",voucher_line:2,voucher_count:3,trade_date:"2026-12-26"};
  assert.equal(recentVoucherLabel(line),"M-01 · 2/3 (ROW-002)");
  assert.equal(recentVoucherLabel({...line,reference:"M-01",voucher_line:1}),"M-01 · 1/3");
  for(const compare of [true,false]){
    for(const query of ["ROW-002","M-01","전표번호:M-01 전표행:2"])
      assert.deepEqual(filterRecentPrices([line],query,compare),[line]);
    assert.deepEqual(filterRecentPrices([line],"전표번호:M-01 전표행:1",compare),[]);
  }
  console.log("PASS recent prices show both the shared voucher and its original line");
}
{
  const scope={kind:"sale",sku_id:"item",party_id:"S01",trade_date:"2026-12-23"};
  const sale={...scope,state:"posted",price_order:4,quantity:7,price:1500};
  const older={...sale,price_order:3,quantity:5,price:1400};
  const entries=[older,{...sale,reversal_id:"rev"},{...sale,state:"draft"},{...sale,trade_date:"2026-12-24"},
    {...sale,party_id:"S02"},{...sale,sku_id:"other"},{...sale,kind:"sale_return"},sale,{...sale,kind:"purchase"}];
  const rows=[{reference:"A-10",trade_date:"2026-12-23"},{reference:"A-11",trade_date:"2026-12-22"}];
  assert.deepEqual(filterRecentPrices(rows,"a- 20261222"),[rows[1]]);
  assert.deepEqual(filterRecentPrices(rows,"A-10 12-22"),[]);
  assert.deepEqual(filterRecentPrices(rows,"2026-12"),rows);
  assert.equal(filterRecentPrices(rows," "),rows);
  console.log("PASS recent price search by date and reference");
  const manual={...rows[0],memo:"낱개 포장",private_basis:"p",private_alias:"전용팬",private_revision:2};
  const linked={...manual,...rows[1],memo:"세트 포장",balju_order:"BM-716",balju_line:"L-522"};
  const history=[manual,linked];
  assert.deepEqual(filterRecentPrices(history,"전용팬 포장 20261223"),[manual]);
  assert.deepEqual(filterRecentPrices(history,"bm-716 l-522 세트"),[linked]);
  const similar={...linked,balju_line:"L-5220"};
  const candidates=[manual,linked,similar];
  assert.deepEqual(filterRecentPrices(candidates,"주문번호:BM-716 주문행：L-522 세트"),[linked]);
  assert.deepEqual(filterRecentPrices(candidates,"주문행:L-5220"),[similar]);
  for(const term of ["주문번호:BM-71","주문행:","주문행:l-522","주문행:L-522 주문행:L-5220"])
    assert.deepEqual(filterRecentPrices(candidates,term),[]);
  assert.deepEqual(filterRecentPrices(candidates,"l-522"),[linked,similar]);
  assert.deepEqual(filterRecentPrices(history,"낱개 bm-716"),[]);
  assert.deepEqual(filterRecentPrices(history,"전용팬 L-522"),[]);
  assert.deepEqual(filterRecentPrices([{...manual,balju_order:"BM-716"}],"전용팬"),[]);
  console.log("PASS recent prices match memo, applied alias and order details on the same entry");
  const privateLine={...linked,item_memos:["검수완료","","","<내부>",""],item_note:"행비고",slip_note:"전표참고"};
  const another={...similar,item_memos:["","","다른행","",""]};
  const lookup=[privateLine,another];
  assert.deepEqual(filterRecentPrices(lookup,"검수완료 <내부> 행비고 전표참고 주문행:L-522"),[privateLine]);
  assert.deepEqual(filterRecentPrices(lookup,"행비고 다른행"),[]);
  assert.deepEqual(filterRecentPrices(lookup,"주문행:L-5220 검수완료"),[]);
  assert.deepEqual(filterRecentPrices([{...linked,item_memos:["불완전"]}],"불완전"),[]);
  for(const term of ["<내부>","다른행","검수완료","행비고","전표참고"])
    assert.deepEqual(filterRecentPrices(lookup,term,true),[]);
  assert.deepEqual(filterRecentPrices(lookup,"주문번호:BM-716 주문행:L-522",true),[privateLine]);
  console.log("PASS recent prices restrict private note searches to a single current book line");
  assert.deepEqual(recentPrices(entries.values(),scope),[sale,older]);
  const original={...sale,id:"line",tax:1050,reference:"A",balju_order:"SO-1",balju_line:"UID-1",movement_id:"M"};
  const product={id:"item",code:"PAN",unit:"개",name:"팬"};
  const db={actor:7,permissions:["erp_view","erp_finance_view","erp_finance_write"],
    finance:{products:[product],entries:[original]}};
  const fresh=(changes={})=>({...db,finance:{...db.finance,...changes}});
  const check=(data,latest=false)=>priceSourceError(db,data,original,scope,latest);
  const party={id:scope.party_id,name:"거래처",code:"S-01",trade_side:scope.kind};
  const scoped={...db,parties:[party]};
  assert.equal(priceSourceError(scoped,scoped,original,scope),"");
  for(const changed of [[],[{...party,code:"S-02"}],[{...party,trade_side:"purchase"}]]){
    assert.match(priceSourceError(scoped,{...db,parties:changed},original,scope),/거래처 정보/);
  }
  const inconsistent={...original,quantity:1,price:3260,tax:0,gross:3260,reviewed_amount:3257};
  assert.match(priceSourceError(db,fresh({entries:[inconsistent]}),inconsistent,scope),/기장 전 검토액/);
  assert.equal(check(db,true),"");
  assert.match(check({...db,actor:8}),/사용자/);
  assert.match(check({...db,permissions:["erp_finance_view"]}),/권한/);
  assert.match(check(fresh({entries:[]})),/취소/);
  for(const entries of [null,[original,{}],[original,{...original,tax:0}]]){
    assert.match(check(fresh({entries})),/전표 식별자/);
  }
  for(const change of [{state:"draft"},{reversal_id:"void"},{factor:-1}])
    assert.match(check(fresh({entries:[{...original,...change}]})),/취소/);
  for(const change of [{kind:"purchase"},{sku_id:"p"},{party_id:"S02"},{trade_date:"2026-12-22"},
      {quantity:6},{price:1200},{tax:0},{gross:4000},{reviewed_amount:3997},{balju_order:"SO-2"},{balju_line:"UID-2"},{movement_id:"X"}])
    assert.match(check(fresh({entries:[{...original,...change}]})),/원전표 내용/);
  for(const change of [{unit:"박스"},{name:"다른 팬"},{code:"P2"}])
    assert.match(check(fresh({products:[{...product,...change}]})),/품목 정보/);
  assert.match(check({...db,itemProfiles:[{code:"PAN",tax_free:true}]}),/과세/);
  console.log("PASS recent price reuse verifies the posted source, order line, item unit, tax and access");
  const newRow={...sale,id:"new",price_order:5};
  const withNew=(change={})=>fresh({entries:[original,{...newRow,...change}]});
  assert.equal(check(withNew()),"");
  assert.match(check(withNew(),true),/최근/);
  for(const change of [{trade_date:"2026-12-24"},{party_id:"S02"},{kind:"purchase"},{sku_id:"p"},{reversal_id:"rev"}])
    assert.equal(check(withNew(change),true),"");
  console.log("PASS latest button rechecks the newest eligible line while explicit historical prices remain selectable");
  {
    const draft={kind:scope.kind,party:scope.party_id,date:scope.trade_date};
    const line={...draft,sku:scope.sku_id,qty:"7",price:"1500"};
    const pair={...line,recentId:original.id,recentPair:true};
    const second={...original,id:"second",quantity:3,price:2500,tax:750,balju_line:"UID-2"};
    const history={...scoped,finance:{...db.finance,entries:[original,second]}};
    const verify=(terms,entries,values=line)=>draftTermsError(history,
      {...history,finance:{...history.finance,entries}},draft,[batchDraftLine(draft,values,terms)]);
    assert.equal(verify(pair,[original,newRow]),"");
    assert.match(verify(pair,[{...original,balju_line:"UID-2"}]),/원전표 내용/);
    const manual={...line,price:"2500"};
    const qtyOnly=checkAppliedTerms(pair,manual).keep;
    assert.match(verify(qtyOnly,[second],manual),/취소/);
    assert.equal(verify(qtyOnly,[original],manual),"");
    const mixed={...manual,recentQtyId:original.id,recentId:second.id,recentPair:false};
    assert.equal(verify(mixed,[original,second],manual),"");
    assert.match(verify(mixed,[second],manual),/취소/);
    assert.match(verify(mixed,[original],manual),/취소/);
    assert.equal(verify(mixed,[],{...line,qty:"9",price:"500"}),"");
    assert.match(verify({...pair,qty:"6"},[original],{...line,qty:"6"}),/수량·단가/);
    console.log("PASS manual drafts verify both retained historical receipts without requiring the latest price");
    const single={...line,op:"draft",request:"req-1",qty:7,price:1500,tax:1050,manualStock:"main"};
    for(const change of [{op:"post"},{kind:"sale_return"},{sku:""},{costType:"delivery"},{party:"other"}])
      assert.equal(prepareDraftTermsCheck(history,{...single,manualStock:"",...change},pair),undefined);
    assert.equal(prepareDraftTermsCheck(history,{...single,manualStock:""},null),undefined);
    assert.equal(prepareDraftTermsCheck(history,{...single,manualStock:"",qty:1,price:1000},pair),undefined);
    const stale={...original,reversal_id:"cancelled"};
    const saved={id:single.request,author:history.actor,kind:single.kind,party_id:single.party,sku_id:single.sku,
      quantity:7,price:1500,tax:1050,trade_date:single.date,manual_stock_id:"main",quick_entry:false};
    const snapshot=(...rows)=>({...history,finance:{...history.finance,entries:[stale,...rows]}});
    const verifyStock=prepareDraftTermsCheck(history,single,pair);
    assert.equal(prepareDraftTermsCheck(history,{...single,manualStock:""},pair)(history),"");
    assert.match(verifyStock(snapshot(saved)),/취소/);
    assert.equal(verifyStock(snapshot(saved),single.request),"");
    assert.match(verifyStock(snapshot({...saved,manual_stock_id:"other"}),single.request),/취소/);
    assert.match(verifyStock(snapshot(saved,saved),single.request),/전표 식별자/);
    assert.match(verifyStock(snapshot({...saved,id:"other"}),"other"),/취소/);
    for(const key of ["copyOrigin","favoriteOrigin"]){
      const copy=prepareDraftTermsCheck(history,{...single,manualStock:"",[key]:original.id},pair);
      const record={...saved,manual_stock_id:null,copy_origin_id:original.id};
      assert.equal(copy(snapshot(record),single.request),"");
      assert.match(copy(snapshot({...record,copy_origin_id:"other"}),single.request),/취소/);
    }
    console.log("PASS single stock and copy drafts verify live terms and scope lost replies to the original request");
  }
  const compare={...sale,sku_id:"comparison",party_id:"S02",balju_order:"SO-1",balju_line:"ROW-2"};
  const historyRows=[...entries,compare,{...sale,sku_id:"fee",cost_type:"shipping"},
    {...sale,sku_id:"later",trade_date:"2026-12-24"},{...sale,sku_id:"void",reversal_id:"r"},
    {...sale,sku_id:"draft",state:"draft"},{...sale,sku_id:"return",kind:"sale_return"}];
  const expected=new Map([["item","current"],["other","current"],["comparison","compare"]]);
  assert.deepEqual(manualPriceModes(historyRows.values(),scope),expected);
  assert.deepEqual(manualPriceModes(historyRows.slice().reverse(),scope),expected);
  assert.deepEqual(manualPriceModes(historyRows,{...scope,kind:"purchase"}),new Map([["item","current"]]));
  assert.deepEqual(manualPriceModes([compare],{...scope,party_id:"S02"}),new Map([["comparison","current"]]));
  for(const change of [{kind:"sale_return"},{party_id:""},{trade_date:""},{trade_date:"2026-12-21"}])
    assert.equal(manualPriceModes(historyRows,{...scope,...change}).size,0);
  console.log("PASS manual line price lookup distinguishes other-party comparisons from same-book prices without changing the SKU");
  assert.deepEqual(recentPrices(entries.values(),scope,true),[entries[4],sale,older]);
  assert.deepEqual(recentPrices(entries,{...scope,party_id:null},true),[]);
  assert.deepEqual(recentPrices(entries,{...scope,kind:"purchase"}),[entries.at(-1)]);
  assert.deepEqual(recentPrices(entries,{...scope,kind:"sale_return"}),[]);
  assert.deepEqual(recentPrices(entries,{...scope,sku_id:null}),[]);
  assert.deepEqual(recentPrices(entries,{...scope,trade_date:"2026-12-22"}),[]);
  console.log("PASS recent quantity and price by party, SKU, direction and day with posted entries only");
}

{
  const sale={id:"s",reference:"A1",state:"posted",kind:"sale",party_id:"s1",party_code:"S01",party:"가게",sku_id:"p",
    gross:1100,tax:100,quantity:5,price:200,price_order:1};
  const returned={id:"r",reference:"RET",kind:"sale_return",target_id:"s",sku_id:"p",party_id:"s1",party_code:"S01",price:200,state:"posted",gross:220,tax:20,quantity:1,price_order:2};
  const entries=[sale,returned,{...returned,id:"d",state:"draft"},{...returned,id:"c",reversal_id:"rev"},
    {...returned,id:"a",kind:"receipt"},{...sale,id:"other",kind:"purchase"},{...sale,id:"void",reversal_id:"v"},
    {...sale,id:"two",price_order:5,party_code:"S02",reference:"A2",reversal_id:"rev2"}];
  const products=[{id:"p",name:"팬",code:"SKU1",unit:"개"}];
  const document={party:sale.party,name:"팬",unit:"개",lines:[sale]};
  const first={sale_id:"s",revision:1,document};
  const register=(...revisions)=>statementRegisterRows({entries,products,revisions});
  {
    const original={...sale,reference:"BM-S-ORDERLINE-R2",trade_date:"2026-02-01"};
    const saved={...first,document:{...document,lines:[original]}};
    const [entry]=statementRegisterRows({entries:[original],products,revisions:[saved]});
    assert.equal(statementOrderRefCount([journalArchive(entry).sheet]),1);
    assert.equal(statementOrderRefCount(groupedStatements([entry])),1);
    assert.equal(statementOrderRefCount([{rows:[["","BM-F-100"],["","REG","BM-S-100"],["","BM-S-"]]}]),0);
    assert.equal(entry.sheet.rows[0][1],original.reference);
    console.log("PASS preprint check for order-line references without changing the voucher number");
  }
  {
    const raw={...sale,sku_id:null,memo:"별도 포장",item_note:"PRIVATE",trade_date:"2026-02-01"};
    const [manual]=statementRegisterRows({entries:[raw],products,revisions:[]});
    assert.equal(statementMemoCount([manual.sheet]),1);
    assert.equal(statementMemoCount(groupedStatements([manual])),1);
    assert.equal(manual.sheet.rows[0][3],"별도 포장");
    assert.doesNotMatch(JSON.stringify(manual.sheet.rows),/PRIVATE/);
    assert.equal(statementMemoCount(register().map(row=>row.sheet)),0);
    assert.equal(statementMemoCount([{rows:[["2026-02-01","A"]]}]),0);
  }
  {
    const original={...sale,trade_date:"2026-02-01",memo:"PRIVATE-MEMO",item_note:"PRIVATE-NOTE",
      balju_order:"PRIVATE-ORDER",balju_line:"PRIVATE-LINE",quantity:3,price:2961,tax:887,gross:9770};
    const other={...original,id:"second",reference:"A2",quantity:8,price:880,tax:700,gross:7740,price_order:2};
    const credit={...original,id:"credit",kind:"sale_return",target_id:original.id,reference:"RET",
      quantity:1,tax:296,gross:3257,price_order:3};
    const current=statementRegisterRows({entries:[other,credit,original],products,revisions:[]});
    const [group]=groupedStatements(current);
    assert.deepEqual(group.rows.map(r=>[r[1],r[4],r[7],r[8]]),[["A1",3,887,9770],["RET",-1,-296,-3257],["A2",8,700,7740]]);
    assert.doesNotMatch(JSON.stringify(group.rows),/PRIVATE-/);
    assert.deepEqual(current.map(r=>r.sale.id),["second","s"]);
  }
  {
    const status=(rows,revisions)=>{
      const lookup=statementStatusLookup({entries:rows,products,revisions});
      return row=>lookup(row)?.label??"";
    };
    const selected={...sale,voucher_ref:"V",voucher_line:2,balju_order:"PO",balju_line:"L2"};
    const sibling={...selected,id:"sibling",reference:"A0",voucher_line:1,balju_line:"L1"};
    const credit={...returned,balju_order:"PO",balju_line:"L2"};
    const posted=[sibling,selected,credit];
    const second={...first,revision:2,document:{...document,lines:[sale,returned]}};
    const changed=status(posted,[first]);
    assert.equal(changed(sibling),"선택 품목 미보관");
    assert.equal(changed(selected),"선택 품목 1차 보관 후 변경");
    assert.equal(changed(credit),"원매출 1차 보관 후 변경 · 반입 미반영");
    const updated=status(posted,[second,first]);
    assert.equal(updated(selected),"선택 품목 2차 보관 일치");
    assert.equal(updated(credit),"원매출 2차 보관 일치 · 반입 포함");
    const reversed={...credit,reversal_id:"reverse"};
    const canceled=status([selected,reversed],[first,second]);
    for(const factor of [1,-1])
      assert.equal(canceled({...reversed,factor}),"원매출 2차 보관 후 변경 · 취소된 반입 포함");
    const voidSale={...sale,reversal_id:"cancel"};
    assert.equal(status([voidSale],[first])(voidSale),"1차 취소 · 보관본");
    assert.equal(status([voidSale],[])(voidSale),"취소 · 미보관");
    assert.equal(status(entries,[first])(entries[2]),"");
    assert.equal(status(entries,[first])(entries[5]),"");
    assert.equal(status([sale,sale],[first])(sale),"확인 필요");
    assert.equal(status([sale],[{...first,document:null}])(sale),"확인 필요");
    assert.equal(status([sale],[{...first,document:{...document,lines:[sibling]}}])(sale),"확인 필요");
    for(const mismatch of [{balju_line:"L1"},{party_id:"s2"},{sku_id:"other"},{quantity:6,gross:1220}]){
      const invalid={...credit,...mismatch};
      const inspect=status([selected,invalid],[second]);
      assert.equal(inspect(invalid),"확인 필요");
      assert.equal(inspect(selected),"확인 필요");
    }
    const finds=(query,entries,revisions,entry)=>partyLedgerLookup(query,[],new Map(),undefined,undefined,
      statementStatusLookup({entries,revisions,products}))({entry,search:["개별명세서:미보관"]});
    assert.ok(finds("개별명세서:미보관",[sale],[],sale));
    assert.ok(finds("개별명세서:일치",posted,[second,first],credit));
    assert.ok(finds("개별명세서:변경",posted,[first],selected));
    assert.ok(finds("개별명세서:취소보관",[voidSale],[first],voidSale));
    assert.ok(finds("개별명세서:취소미보관",[voidSale],[],voidSale));
    assert.ok(finds("개별명세서:확인필요",[sale],[{...first,document:null}],sale));
    for(const query of ["개별명세서:미보관","개별명세서:발송","개별명세서:","개별명세서:일치 개별명세서:변경"])
      assert.equal(finds(query,posted,[second,first],selected),false);
    assert.equal(finds("개별명세서:미보관",[voidSale],[],voidSale),false);
    assert.equal(finds("개별명세서:미보관",entries,[],entries[2]),false);
    console.log("PASS individual archive status follows selected sale, active and canceled returns, order identity and versions");
  }
  for(const [cost_type,label] of [["shipping","택배비"],["fee","수수료"]]){
    const original={...sale,trade_date:"2026-12-01",cost_type,sku_id:null,quantity:1,price:2961,tax:296,gross:3257,memo:"배송비 포함"};
    const credit={...returned,party:sale.party,trade_date:"2026-12-02",sku_id:null,price:2961,tax:296,gross:3257,memo:"감액"};
    const lines=[original,credit].map(({id,reference,trade_date,kind,quantity,price,tax,gross,memo})=>
      ({id,reference,trade_date,kind,quantity,price,tax,gross,memo}));
    if(cost_type==="shipping"){
      const memo="발주모아 택배비 PRIVATE-ORDER · 합포 확인";
      const freight={...original,booking_batch:"B1",reference:"BM-F-"+"c".repeat(40),memo};
      const snapshot={...first,document:{party:sale.party,cost_type,lines:[{...lines[0],reference:freight.reference,memo},lines[1]]}};
      for(const entry of [freight,{...freight,booking_batch:null}]){
        const register=statementRegisterRows({entries:[entry,credit],products,revisions:[snapshot]});
        for(const sheet of [register[0].sheet,journalArchive(register[0]).sheet,...groupedStatements(register)]){
          assert.deepEqual(sheet.rows.map(r=>r[3]),["택배비","감액"]);
          assert.equal(statementMemoCount([sheet]),1);
          assert.doesNotMatch(JSON.stringify(sheet.rows),/PRIVATE-ORDER|합포 확인/);
        }
        assert.equal(register[0].sheet.lines[0].memo,memo);
      }
      assert.equal(snapshot.document.lines[0].memo,memo);
      console.log("PASS generated freight memo stays internal across live, saved and grouped statements");
    }
    const archive={...first,document:{party:sale.party,name:null,unit:null,code:null,cost_type,lines}};
    const data={entries:[original,credit],products,revisions:[archive]};
    const [row]=statementRegisterRows(data);
    assert.equal(statementMemoCount([row.sheet]),2);
    assert.equal(statementMemoCount([journalArchive(row).sheet]),2);
    assert.equal(statementStatusLookup(data)(credit).label,"원매출 1차 보관 일치 · "+label+" 감액 포함");
    assert.equal(statementReturnNote(row.sheet,[credit]),"현재 확정 "+label+" 감액 1건");
    const beforeCredit={...data,revisions:[{...first,document:{...archive.document,lines:lines.slice(0,1)}}]};
    assert.equal(statementStatusLookup(beforeCredit)(credit).label,"원매출 1차 보관 후 변경 · "+label+" 감액 미반영");
    assert.deepEqual(statementComparisonRows(beforeCredit).find(r=>r.live.id===credit.id).reasons,[label+" 감액 미반영"]);
    assert.equal(row.state,"보관 일치");
    const display=statementLookupLines(row.sheet);
    assert.deepEqual(display.map(r=>r[2]),[label+" 매출",label+" 감액"]);
    assert.deepEqual(display.map(r=>r.slice(5)),[[null,null,2961,296,3257],[null,null,-2961,-296,-3257]]);
    assert.equal(row.sheet.lines[0].quantity,1);
    assert.equal(row.sheet.lines[1].price,2961);
    assert.deepEqual(journalArchive(row).sheet.rows,row.sheet.rows);
    assert.equal(statementOptions(original,row.sheet.lines,data.entries,false).logistics,null);
    const compare=statementComparisonRows(data);
    assert.ok(compare.every(r=>r.live.charge===label&&r.saved.charge===label&&!r.reasons.length&&r.difference===0n));
    const period=tradePeriodStatements(data,{from:credit.trade_date,to:credit.trade_date});
    assert.deepEqual(period.documents[0].rows,[row.sheet.rows[1]]);
    assert.equal(period.documents[0].period.adjustments,1);
    const hiddenCredit=tradePeriodStatements(data,{from:credit.trade_date,to:credit.trade_date,excludeSaved:true});
    assert.equal(hiddenCredit.excludedGross,-3257n);
    assert.equal(hiddenCredit.documents.length,0);
    assert.match(statementArchiveNote(statementRegisterRows(beforeCredit)),/보관 후 추가 비용 감액 1건/);
    const reversedCredit={...data,entries:[original,{...credit,reversal_id:"void"}]};
    assert.match(statementArchiveNote(statementRegisterRows(reversedCredit)),/현재 제외된 비용 감액 1건/);
    const zero=tradePeriodStatements(data,{from:original.trade_date,to:credit.trade_date,excludeSaved:true});
    assert.equal(zero.excludedGross,0n);
    assert.equal(zero.excluded,2);
    const other={...original,id:"other",reference:"UNLISTED",cost_type:null,price:3000,tax:300,gross:3300};
    const combined=groupedStatements(statementRegisterRows({...data,entries:[...data.entries,other]}))[0];
    assert.equal(combined.subtotal+combined.tax,3300n);
    assert.deepEqual(combined.rows.find(r=>r[1]===other.reference).slice(4),[1,3000,3000,300,3300]);
    const legacy={...archive,document:{...archive.document}};
    delete legacy.document.cost_type;
    const [historic]=statementRegisterRows({...data,revisions:[legacy]});
    assert.equal(historic.state,"보관 일치");
    assert.deepEqual(journalArchive(historic).sheet.rows[1].slice(4),[-1,2961,-2961,-296,-3257]);
    assert.ok(statementComparisonRows({...data,revisions:[legacy]}).every(r=>!r.saved.charge&&!r.reasons.length));
    const changed={...archive,document:{...archive.document,cost_type:cost_type==="fee"?"shipping":"fee"}};
    assert.ok(statementComparisonRows({...data,revisions:[changed]}).every(r=>r.reasons.includes("비용 구분")));
    for(const invalid of [{quantity:2,gross:6218},{sku_id:"p"},{cost_type:"unknown"},{movement_id:"move"}])
      assert.ok(statementRegisterRows({...data,entries:[{...original,...invalid}]})[0].sheet.blocked);
  }
  console.log("PASS statements separate verified charges from products without changing raw or legacy snapshots");
  const sameName={entries:[{...sale,party_id:"s1"},{...sale,id:"b",party_id:"s2",party_code:"S02"},
    {...sale,id:"p",party_id:"p1",kind:"purchase"},{...sale,id:"d",party_id:"s1",state:"draft"},returned],
    products,revisions:[first]};
  const lookup=statementRegisterRows(sameName,"s1");
  assert.deepEqual(lookup.map(r=>r.sale.id),["s"]);
  assert.equal(lookup[0].sheet.subtotal,800n);
  assert.equal(lookup[0].state,"보관 후 변경");
  assert.equal(statementArchiveNote(statementRegisterRows(sameName)),
    "보관 이력 있는 매출 1건 · 보관 후 추가 반입 1건 · 발행 여부 별도 확인");
  assert.equal(statementArchiveNote(statementRegisterRows(sameName,"s2")),"");
  assert.equal(statementArchiveNote([]),"");
  const swapped={...first,document:{...document,lines:[sale,{...returned,id:"prior"}]}};
  assert.match(statementArchiveNote(register(swapped)),/추가 반입 1건 · 현재 제외된 반입 1건/);
  assert.equal(statementArchiveNote(register({...first,document:{...document,lines:[sale,returned]}})),
    "보관 이력 있는 매출 1건 · 발행 여부 별도 확인");
  assert.deepEqual(statementRegisterRows(sameName,"s2").map(r=>r.sale.id),["b"]);
  for(const id of [null,"","p1","missing"])assert.deepEqual(statementRegisterRows(sameName,id),[]);
  assert.equal(statementRegisterRows(sameName).length,2);
  console.log("PASS statement lookup filters the selected sales book by ID, preserving posted returns and revisions");
  assert.equal(register().length,1);
  assert.equal(register()[0].state,"미보관");
  const [rev,active]=register(first,{sale_id:"two",revision:1,document:{...document,lines:[entries.at(-1)]}});
  assert.equal(rev.state,"취소 · 보관본");
  assert.equal(rev.sheet.canceled,true);
  assert.equal(statementLookupLines(rev.sheet)[0][3],"—");
  const visibleLines=statementLookupLines(active.sheet);
  assert.deepEqual(visibleLines.map(row=>row.slice(1,4)),[["A1","매출","SKU1"],["RET","반품","SKU1"]]);
  assert.deepEqual(visibleLines[1].slice(5),[-1,200,-200,-20,-220]);
  const legacy=statementRegisterRows({entries:[{...sale,reversal_id:"v"}],products,
    revisions:[{...first,document:{...document,lines:[sale,{...returned,price:undefined}]}}]})[0];
  assert.deepEqual(statementLookupLines(legacy.sheet)[1].slice(5),[-1,undefined,-200,-20,-220]);
  assert.equal(visibleLines.reduce((total,line)=>total+line[9],0),880);
  const zeroVat=statementRegisterRows({entries:[sale,{...returned,tax:0,gross:200}],products,revisions:[]})[0];
  assert.equal(zeroVat.sheet.rows[1][7],0);
  assert.equal(statementLookupLines(zeroVat.sheet)[1][8],0);
  const [lookupRow]=statementRegisterRows({entries:[{...sale,memo:"첫 매출",slip_note:"내부 전용",item_note:"비공개 품목비고"},
    {...returned,memo:"파손 반입"}],products,revisions:[]});
  const fields=statementLookupFields(lookupRow);
  assert.ok(!JSON.stringify([fields,statementLookupLines(lookupRow.sheet)],(_,v)=>typeof v==="bigint"?String(v):v).includes("비공개 품목비고"));
  assert.ok(fields.includes("첫 매출")&&fields.includes("파손 반입")&&!fields.includes("내부 전용"));
  assert.deepEqual(statementLookupLines(lookupRow.sheet)[1].slice(5),[-1,200,-200,-20,-220]);
  const [oldIssue]=register({sale_id:"two",revision:1,document:{...document,code:"OLD",unit:"박스",
    lines:[{...sale,memo:"보관 시 적요"}]}});
  assert.ok(statementLookupFields(oldIssue).includes("보관 시 적요"));
  assert.ok(statementLookupFields(oldIssue).includes("팬 · 박스"));
  assert.ok(statementLookupFields(oldIssue).includes("OLD"));
  console.log("PASS sale lookup searches line memos and archived labels without internal notes");
  console.log("PASS focused statement lines preserve archived codes and negative return quantities and amounts");
  for(const change of [{sku_id:"p2"},{party_code:"S02"},{balju_line:"OTHER"},{price:190,gross:210},
    {tax:101,gross:301},{quantity:6,gross:1220},{tax:NaN},{gross:undefined}]){
    const broken={...returned,...change};
    const unrelated={...sale,id:"standalone",reference:"B1",price_order:3};
    const [valid,blocked]=statementRegisterRows({entries:[sale,broken,unrelated],products,revisions:[first]});
    assert.equal(blocked.state,"확인 필요");
    assert.equal(blocked.last,first);
    assert.ok(blocked.search.includes("ret"));
    assert.deepEqual(statementLookupLines(blocked.sheet),[]);
    assert.equal(registerColumnMatch(blocked,{amount:"0"}),false);
    assert.equal(registerColumnMatch(blocked,{number:"A1"}),true);
    assert.equal(registerTotals([valid,blocked]).gross,1100n);
    assert.deepEqual(groupedStatements([valid,blocked]),[]);
    const [saved]=statementRegisterRows({entries:[{...sale,reversal_id:"v"},broken],products,revisions:[first]});
    assert.equal(saved.state,"취소 · 보관본");
    assert.equal(saved.sheet.subtotal,1000n);
  }
  console.log("PASS register isolates unverified returns from totals, lookup and grouping while keeping archived evidence");
  assert.equal(rev.sheet.tax,100n);
  assert.equal(active.state,"보관 후 변경");
  assert.equal(active.sheet.subtotal,800n);
  assert.equal(active.sheet.tax,80n);
  assert.equal(active.sheet.lines.length,2);
  assert.ok(active.search.includes("s01")&&active.search.includes("ret")&&!active.search.includes("s02"));
  const second={sale_id:"s",revision:2,document:{...document,lines:[sale,returned]}};
  assert.equal(register(second,first)[0].state,"보관 일치");
  for(const changed of [{price:300},{quantity:6},{tax:101},{gross:1200},{reference:"A9"},{trade_date:"2026-12-02"}]){
    const revision={...second,document:{...document,lines:[{...sale,...changed},returned]}};
    assert.equal(register(revision)[0].state,"보관 후 변경");
  }
  {
    const selection=[{id:"s"},{id:"r"}];
    const matched=register(second).filter(r=>r.sale.id==="s");
    assert.equal(journalStatementScope(matched,selection).count,2);
    assert.equal(journalStatementScope(matched,selection,"",true).excluded,1);
    assert.deepEqual(journalStatementScope(matched,selection,"",true).reviewIds,matched.map(r=>r.sale.id));
    assert.equal(journalStatementScope(matched,selection,"",true).excludedGross,registerTotals(matched).gross);
    assert.equal(journalStatementScope(matched,selection,"none",true).excludedGross,0n);
    assert.equal(journalStatementScope(matched,selection).excludedGross,0n);
    assert.equal(journalStatementScope(matched,selection,"",true).count,0);
    assert.equal(journalStatementScope(register(first),selection,"",true).count,2);
    console.log("PASS archived statement exclusion keeps changed amounts and later returns");
  }
  const range={savedFrom:"2026-12-24",savedTo:"2026-12-24"};
  const before={...first,saved_at:"2026-12-23T14:59:59Z"};
  const midnight={...second,saved_at:"2026-12-23T15:00:00Z"};
  assert.equal(registerColumnMatch(register()[0],range),false);
  assert.equal(registerColumnMatch(register(before)[0],range),false);
  assert.equal(registerColumnMatch(register(midnight,before)[0],range),true);
  assert.equal(registerColumnMatch(register(before,midnight)[0],{savedTo:"2026-12-23"}),false);
  assert.equal(registerColumnMatch(register(before,midnight)[0],{savedFrom:"2026-12-24"}),true);
  console.log("PASS statement archive date range on latest revision at Korean midnight");
  assert.equal(register({...second,document:{...second.document,code:"SKU1"}})[0].state,"보관 일치");
  assert.equal(register({...second,document:{...second.document,code:"SKU2"}})[0].state,"보관 후 변경");
  assert.equal(register({...second,document:{...second.document,name:"옛 품명"}})[0].state,"보관 후 변경");
  assert.equal(register({...second,document:{...second.document,party:"옛 이름"}})[0].state,"보관 후 변경");
  console.log("PASS sale register, latest revision, changed headings, canceled archives and net returns");
  const early={...active,sale:{...sale,party_id:"p1",trade_date:"2026-01-04"}};
  const late={...active,sale:{...early.sale,id:"s2",trade_date:"2026-01-09"},
    sheet:{...active.sheet,rows:[["later"]],subtotal:300n,tax:30n}};
  const other={...early,sale:{...early.sale,id:"s3",party_id:"p2",party_code:"S02"}};
  const groups=groupedStatements([late,other,early,rev]);
  assert.equal(groups.length,2);
  assert.deepEqual(groups[0].period,{code:"S01",count:2,from:"2026-01-04",to:"2026-01-09"});
  assert.deepEqual(groups[0].rows,[...active.sheet.rows,["later"]]);
  assert.deepEqual(groups[0].rows.map(row=>groups[0].codes.get(row)),["SKU1","SKU1",undefined]);
  assert.equal(rev.sheet.codes.get(rev.sheet.rows[0]),undefined);
  const multiple=statementRegisterRows({entries:[sale,returned,{...sale,id:"second",sku_id:"p2",price_order:3}],
    products:[...products,{id:"p2",code:"SKU2",name:"팬 · 28 cm",unit:"세트"}],revisions:[]});
  const [mixed]=groupedStatements(multiple.map(row=>({...row,sale:{...row.sale,party_id:"a",trade_date:"2026-01-01"}})));
  assert.deepEqual(mixed.rows.slice().reverse().map(row=>mixed.codes.get(row)),["SKU2","SKU1","SKU1"]);
  assert.deepEqual(mixed.rows.slice().reverse().map(row=>mixed.itemLabels.get(row)),
    [{name:"팬 · 28 cm",unit:"세트"},{name:"팬",unit:"개"},{name:"팬",unit:"개"}]);
  assert.equal(mixed.rows.at(-1)[3],"팬 · 28 cm · 세트");
  {
    const head={...sale,manual_group:"s",manual_count:2,voucher_ref:"A1",voucher_count:2,voucher_line:"1",
      serial:12,price_order:9,price:200,party_id:"p1",trade_date:"2026-01-04",remaining:880};
    const child={...head,id:"b",sku_id:"p2",manual_count:null,reference:"A1-02",
      voucher_line:"2",serial:14,price_order:3,remaining:500};
    const catalog=[...products,{id:"p2",name:"뚜껑",code:"SKU2",unit:"쌍"}];
    const sales=[child,head];
    const voucher=voucherDetails(sales,child);
    assert.deepEqual(voucher.lines,[head,child]);
    assert.equal(voucher.gross,2200n);
    assert.equal(voucher.tax,200n);
    assert.equal(voucher.remaining,1380n);
    assert.equal(voucherNumber(child),"A1 · 2/2");
    assert.equal(printedVoucherNumber(child),"A1 · 2/2 · A1-02");
    const distinct={...child,reference:"ROW-X",voucher_ref:"M-12"};
    const sibling={...distinct,reference:"ROW-Y",voucher_line:1};
    const group=[distinct,sibling];
    assert.equal(findSlips(group,{ref:"M-12"}).length,2);
    assert.deepEqual(findSlips(group,{ref:"ROW-X"}),[distinct]);
    assert.deepEqual(findSlips(group,{ref:"M-12",baljuLine:"unrelated"}),[]);
    assert.equal(printedVoucherNumber({reference:"S1"}),"S1");
    assert.equal(voucherDetails([child],child),null);
    assert.equal(voucherDetails([head,{...child,party_id:"other"}],head),null);
    assert.equal(voucherDetails([head,{...child,reversal_id:"r"}],head),null);
    const table=slipLineTable(child,catalog[1],voucher,new Map(catalog.map(item=>[item.id,item])));
    assert.ok(table.indexOf("SKU1")<table.indexOf("SKU2"));
    assert.match(table,/voucherCurrent.*SKU2/);
    assert.match(table,/2,000/);
    assert.doesNotMatch(table,/>10</);
    const finance={entries:[...sales,{...returned,party_id:"p1"}],products:catalog,revisions:[]};
    const picked=journalStatementRows(finance,sales.map(e=>({id:e.id,factor:1})));
    assert.deepEqual(picked.map(item=>item.sale.id),["s","b"]);
    const [unified]=groupedStatements([...picked].reverse());
    assert.equal(unified.period.voucher,"A1");
    assert.deepEqual(unified.rows.map(r=>r[1]),["A1","RET","A1"]);
    assert.deepEqual(unified.rows.map(r=>unified.codes.get(r)),["SKU1","SKU1","SKU2"]);
    assert.equal(unified.itemLabels.get(unified.rows[2]).unit,"쌍");
    assert.equal(unified.subtotal+unified.tax,1980n);
    const paid={kind:"receipt",target_id:"b",state:"posted",party_id:"p1",book_id:"bank",gross:600};
    const receipts=[paid,{...paid,reversal_id:"c"}];
    const balances=journalBalances(picked,receipts,[unified]);
    assert.deepEqual(balances.get(unified.rows),{received:600n,remaining:1380n});
    assert.deepEqual(balances.get(picked[0].sheet.rows),{received:0n,remaining:880});
    assert.deepEqual(balances.get(picked[1].sheet.rows),{received:600n,remaining:500});
    assert.equal(journalBalances(picked,[]),null);
    const another={...head,id:"another",party_id:"p2",party_code:"S02",remaining:1100};
    const multi=journalStatementRows({...finance,entries:[...finance.entries,another]},
      [...sales,another].map(e=>({id:e.id,factor:1})));
    const reversedGroups=groupedStatements(multi).reverse();
    const perParty=journalBalances(multi,receipts,reversedGroups);
    for(const doc of reversedGroups)assert.equal(perParty.get(doc.rows).remaining,doc.partyId==="p2"?1100n:1380n);
    assert.equal(journalBalances(picked,[paid,{...paid,state:"draft"}]),null);
    assert.equal(journalBalances([...picked,picked[0]],receipts),null);
    console.log("PASS journal statement balances reconcile per item and voucher after returns and voided payments");
    assert.equal(picked[1].sheet.rows[0][1],"A1-02");
    assert.equal(groupedStatements([picked[1]])[0].period.voucher,undefined);
    const secondOnly=journalStatementScope([picked[1]],[{id:"b"}]);
    assert.equal(secondOnly.focused,child);
    assert.equal(secondOnly.partial.get("s"),1);
    const full=journalStatementScope(picked,sales);
    assert.equal(full.focused,undefined);
    assert.equal(full.partial.size,0);
    assert.equal(statementSelectionNote([]),"");
    assert.equal(statementLineScope({}),"");
    assert.equal(statementLineScope({voucher_ref:"A1",voucher_count:1,voucher_line:1}),"");
    assert.equal(statementLineScope({...child,voucher_line:"2"}),"전체 2개 중 2번 품목만");
    assert.equal(statementLineScope({...child,voucher_line:0}),"선택 품목만");
    assert.equal(statementSelectionNote(picked),"");
    assert.match(statementSelectionNote([picked[1]]),/A1 전체 2개 중 1개/);
    assert.doesNotMatch(statementPrintScope(picked),/일부 품목/);
    assert.match(statementPrintScope([{...picked[1],last:{}}]),/^일부 품목만 선택 · A1 전체 2개 중 1개 · 보관본/);
    console.log("PASS print scope preserves partial voucher and archive warnings together");
    const other={sale:{...picked[1].sale,manual_group:"another",voucher_ref:"A2"}};
    assert.match(statementSelectionNote([picked[0],other]),/외 1건/);
    assert.match(statementSelectionNote([...picked,other]),/A2 전체 2개 중 1개/);
    console.log("PASS statement selection flags partial vouchers without adding hidden lines");
    console.log("PASS one voucher keeps original item order, partial returns, common reference and independent history");
  }
  const [archived]=statementRegisterRows({entries:[{...sale,reversal_id:"c"}],products,
    revisions:[{...first,document:{...document,name:"옛 명칭",unit:"상자"}}]});
  assert.deepEqual(archived.sheet.itemLabels.get(archived.sheet.rows[0]),{name:"옛 명칭",unit:"상자"});
  console.log("PASS multiline statement labels preserve archived units, item punctuation and row order");
  console.log("PASS statement codes follow reordered rows and returns without rewriting archived data");
  assert.equal(groups[0].subtotal+groups[0].tax,1210n);
  assert.equal(groups[1].subtotal+groups[1].tax,880n);
  const owed=(r,remaining)=>({...r,sale:{...r.sale,remaining}});
  const toBill=[owed(early,450),owed(late,330)];
  assert.deepEqual(selectedBill(toBill,[]),{due:780n,party:"가게",code:"S01"});
  for(const bad of [[],[...toBill,rev],[...toBill,toBill[0]],[...toBill,owed(other,100)],
    [owed(early,0)],[owed(early,881)],[owed(early,null)],[owed(early,-1)]])assert.ok(selectedBill(bad,[]).error);
  assert.ok(selectedBill(toBill,[{target_id:"s",state:"draft"}]).error);
  assert.equal(selectedBill(toBill,[{target_id:"s",state:"discarded"}]).due,780n);
  console.log("PASS selected bills use remaining receivables and reject mixed parties and unsettled drafts");
  assert.deepEqual(groupedStatements([early,early]),[]);
  assert.deepEqual(groupedStatements([early,{...late,sale:{...late.sale,party_code:"S02"}}]),[]);
  assert.deepEqual(groupedStatements([rev,{...early,sale:{...early.sale,state:"draft"}}]),[]);
  console.log("PASS statement consolidation by party ID, chronological rows, net returns and invalid selections");
  const finance={products,revisions:[first],entries:entries.map(e=>({...e,party_id:"p1"}))};
  const pick=(...ids)=>journalStatementRows(finance,ids.map(id=>({id,factor:1})));
  assert.equal(pick("s","r").length,1);
  {
    const source={...finance.entries[0],trade_date:"2026-12-01",balju_order:"O",balju_line:"L1"};
    const ret={...finance.entries[1],trade_date:"2026-12-03",target:source.reference};
    const other={...source,id:"b",balju_line:"L2"};
    const selected=(entries,id="s")=>journalStatementRows({...finance,entries},[{id,factor:1}]);
    const period=entries=>tradePeriodStatements({...finance,entries},{from:ret.trade_date,to:ret.trade_date});
    assert.equal(selected([source,ret,other],"r")[0].sheet.subtotal,800n);
    assert.equal(selected([source,{...ret,balju_order:"O",balju_line:"L1"}]).length,1);
    for(const change of [{sku_id:"p2"},{party_code:"S02"},{target:"A2"},{balju_order:"X"},{balju_line:"L2"},
      {price:190,gross:210},{quantity:6,gross:1220},{tax:101,gross:301},{quantity:5,gross:1020},
      {tax:-1,gross:199},{gross:221},{quantity:0,gross:20},{price:null},{id:""}]){
      const entries=[source,{...ret,...change},other];
      assert.deepEqual(selected(entries),[]);
      assert.ok(period(entries).error);
      assert.equal(selected(entries,"b").length,1);
    }
    for(const extra of [ret,source,{...ret,kind:"receipt"},{...ret,id:"r2",quantity:5,gross:1020},
      {...ret,id:"r2",tax:81,gross:281},{...ret,id:"r2",quantity:4,gross:820}]){
      assert.deepEqual(selected([source,ret,extra]),[]);
      assert.ok(period([source,ret,extra]).error);
    }
    assert.deepEqual(selected([source,{...ret,trade_date:"2026-11-30"}]),[]);
    const complete=[source,ret,{...ret,id:"r2",quantity:4,gross:880,tax:80}];
    assert.equal(selected(complete)[0].sheet.tax,0n);
    assert.equal(period(complete).documents[0].subtotal,-1000n);
    const historical={...source,quantity:3,price:987,tax:296,gross:3257};
    const partial={...ret,price:987,tax:99,gross:1086};
    assert.equal(selected([historical,partial])[0].sheet.tax,197n);
    assert.equal(period([historical,partial]).documents[0].tax,-99n);
    console.log("PASS selected and period statements reject conflicting return links and excess totals without repricing history");
  }
  const mixedFinance={...finance,entries:[...finance.entries,
    {id:"buy",state:"posted",kind:"purchase"},{id:"back",state:"posted",kind:"purchase_return"},
    {id:"income1",state:"posted",kind:"income"}]};
  const pickMixed=(...ids)=>journalSalesOnly(mixedFinance,ids.map(id=>({id,factor:1})));
  assert.deepEqual(pickMixed("buy","s","back","r"),{selection:[{id:"s",factor:1},{id:"r",factor:1}],purchases:1,returns:1});
  for(const ids of [["buy","back"],["s","r"],["buy","s","income1"],["s","buy","missing"]])
    assert.equal(pickMixed(...ids),null);
  assert.equal(journalSalesOnly(mixedFinance,[{id:"s",factor:1},{id:"buy",factor:-1}]),null);
  assert.equal(pick("r")[0].sheet.subtotal,800n);
  assert.equal(pick("s")[0].state,"보관 후 변경");
  const [row]=pick("r","s");
  const combined=statementRegisterRows(sameName);
  const choice=[{id:"s"},{id:"r"},{id:"b"}];
  assert.equal(journalStatementScope(combined,choice).count,3);
  const scoped=journalStatementScope(combined,choice,"s1");
  assert.equal(scoped.count,2);
  assert.equal(scoped.selected[0].sale.party_code,"S01");
  assert.equal(scoped.focused,undefined);
  assert.equal(journalStatementScope(combined,choice,"s2").focused.id,"b");
  assert.equal(journalStatementScope(pick("r"),[{id:"r"}]).focused,pick("r")[0].sheet.lines[1]);
  assert.equal(journalStatementScope(combined,choice,"none").count,0);
  const linked=journalStatementScope(pick("s"),[{id:"s"}]);
  assert.deepEqual(linked.linkedReturns.map(e=>e.id),["r"]);
  assert.equal(linked.linkedGross,BigInt(linked.linkedReturns[0].gross));
  assert.equal(journalStatementScope(combined,choice,"s1").linkedGross,0n);
  assert.equal(journalStatementScope(pick("s"),[{id:"s"}],"none").linkedReturns.length,0);
  assert.equal(journalStatementScope(pick("r"),[{id:"r"}]).linkedReturns.length,0);
  console.log("PASS journal statements keep the selected source date, party scope and partial voucher count");
  {
    const original={...sale,trade_date:"2026-12-01",party_id:"p1",price:200};
    const back={...returned,trade_date:"2026-12-02",party_id:"p1",sku_id:"p",price:200};
    const another={...original,party_id:"p2",id:"otherSale",party_code:"S02",reference:"B1",trade_date:back.trade_date};
    const db={products,entries:[back,another,original,{...back,id:"d",state:"draft"},
      {...back,id:"cancel",reversal_id:"undo"},{...back,id:"p",kind:"purchase_return"}],revisions:[first]};
    const range=(start,end,extra={})=>tradePeriodStatements(db,{from:start,to:end,...extra});
    const solo=range(back.trade_date,back.trade_date,{party:"p1"}).documents;
    assert.equal(solo.length,1);
    assert.deepEqual(solo[0].rows.map(row=>row[1]),["RET"]);
    assert.equal(solo[0].subtotal,-200n);
    assert.equal(solo[0].tax,-20n);
    assert.equal(solo[0].codes.get(solo[0].rows[0]),"SKU1");
    assert.equal(solo[0].period.sales,0);
    assert.equal(solo[0].period.returns,1);
    const firstDay=range(original.trade_date,original.trade_date).documents;
    assert.equal(firstDay[0].subtotal,1000n);
    assert.equal(firstDay[0].period.archived,1);
    const both=range(original.trade_date,back.trade_date).documents;
    assert.equal(both.length,2);
    assert.equal(both[0].party,both[1].party);
    const s1=both.find(d=>d.period.code==="S01");
    assert.deepEqual(s1.rows.map(row=>row[1]),["A1","RET"]);
    assert.equal(s1.subtotal+s1.tax,880n);
    assert.equal(s1.period.archived,1);
    assert.deepEqual([...s1.period.archivedRows],[s1.rows[0]]);
    assert.equal(s1.period.archivedRows.has(s1.rows[1]),false);
    for(const lines of [[another],[original,back,back],[original,another],[]]){
      const broken=tradePeriodStatements({...db,revisions:[{...first,document:{lines}}]},
        {from:original.trade_date,to:back.trade_date,excludeSaved:true});
      assert.match(broken.error,/보관본/);
      assert.equal(broken.documents.length,0);
    }
    assert.equal(s1.period.last,back.trade_date);
    const fresh=range(original.trade_date,back.trade_date,{party:"p1",excludeSaved:true});
    assert.equal(fresh.excluded,1);
    assert.equal(fresh.excludedGross,1100n);
    const recent={...first,document:{...document,lines:[original,back]}};
    const allSaved=tradePeriodStatements({...db,revisions:[recent]},
      {party:"p1",from:original.trade_date,to:back.trade_date,excludeSaved:true});
    assert.deepEqual(allSaved.documents,[]);
    assert.equal(allSaved.excludedGross,880n);
    assert.equal(allSaved.excluded,2);
    const onlySavedReturn=tradePeriodStatements({...db,revisions:[recent]},
      {party:"p1",from:back.trade_date,to:back.trade_date,excludeSaved:true});
    assert.equal(onlySavedReturn.excludedGross,-220n);
    assert.equal(onlySavedReturn.excluded,1);
    const later={...back,id:"later",reference:"LATE",trade_date:"2026-12-03",quantity:4,tax:80,gross:880};
    const justLater=(entry,earlier=back)=>tradePeriodStatements({...db,entries:[original,earlier,entry]},
      {from:later.trade_date,to:later.trade_date,party:"p1"});
    assert.deepEqual(justLater(later).documents[0].rows.map(r=>r[1]),["LATE"]);
    for(const changed of [{quantity:5,gross:1080},{tax:81,gross:881},{tax:79,gross:879}]){
      assert.ok(justLater({...later,...changed}).error);
    }
    assert.match(justLater(later,{...back,party_id:"p2"}).error,/거래처/);
    assert.match(justLater({...later,quantity:5,gross:1080}).error,/누적 반입 수량/);
    assert.match(justLater({...later,tax:81,gross:881}).error,/누적 반입 세액/);
    assert.match(justLater({...later,tax:79,gross:879}).error,/전량 반입 세액/);
    const full={...later,quantity:5,gross:1100,tax:100};
    assert.equal(justLater(full,{...back,reversal_id:"void"}).documents[0].tax,-100n);
    assert.equal(justLater(full,{...back,state:"draft"}).documents[0].subtotal,-1000n);
    assert.equal(justLater(full,{...back,target_id:"unrelated"}).documents.length,1);
    console.log("PASS statement period checks cumulative returns outside date filters and sums signed exclusions");
    assert.equal(fresh.documents[0].period.archivedRows.size,0);
    assert.deepEqual(fresh.documents[0].rows,solo[0].rows);
    assert.equal(range(original.trade_date,original.trade_date,{excludeSaved:true}).documents.length,0);
    assert.equal(range(back.trade_date,original.trade_date).documents.length,0);
    assert.ok(range("","").error);
    for(const data of [[back],[original,back,back],[original,{...back,party_id:"p2"}],
      [original,{...back,sku_id:"other"}],[original,{...original,id:"s3",party_code:"S02"}]]){
      const invalid=tradePeriodStatements({...db,entries:data},{from:original.trade_date,to:back.trade_date});
      assert.ok(invalid.error);
      assert.equal(invalid.documents.length,0);
    }
    assert.equal(db.entries[0].kind,"sale_return");
    assert.deepEqual(first.document.lines,[sale]);
    console.log("PASS statement period uses each posted sale and return date, isolates parties and checks saved line IDs");
  }
  const saved=journalArchive(row);
  assert.equal(saved.gross,1100n);
  assert.equal(saved.difference,-220n);
  assert.match(statementChangeNote(row),/최근 1차 1,100원 → 현재 880원 · 차액 -220원 .*보관 후 추가 반입 1건/);
  assert.equal(statementChangeNote({...row,last:null}),"");
  assert.equal(statementChangeNote(rev),"");
  assert.equal(statementChangeNote({...row,last:{...first,sale_id:"other"}}),"");
  console.log("PASS current sales statement compares the matching prior revision only");
  assert.equal(statementReturnNote(row.sheet,[returned]),"현재 확정 반입 1건");
  assert.equal(statementReturnNote(saved.sheet,[returned]),"보관 당시 확정 반입 0건 · 현재 확정 반입 1건 · 반입 내역 변경 (현재 합계 − 보관본 -220원)");
  assert.equal(statementReturnNote({...saved.sheet,canceled:true},[returned]),"보관 당시 확정 반입 0건");
  const snapshotWithReturn={...saved.sheet,lines:[sale,returned]};
  assert.equal(statementReturnNote(snapshotWithReturn,[returned]),"보관 당시 확정 반입 1건");
  assert.match(statementReturnNote(snapshotWithReturn,[]),/보관본 220원/);
  assert.match(statementReturnNote(snapshotWithReturn,[{...returned,id:"new"}]),/반입 내역 변경 .*보관본 0원/);
  assert.equal(saved.sheet.revision,1);
  assert.deepEqual(saved.sheet.lines,[sale]);
  assert.equal(journalArchive({...row,last:null}),null);
  assert.equal(journalArchive({...row,last:{...first,sale_id:"other"}}),null);
  assert.equal(journalArchive({...row,last:{...first,document:{...document,lines:[returned]}}}),null);
  assert.equal(journalArchive(rev),null);
  const notice=(...ids)=>reversalArchiveReview(finance,finance.entries.filter(e=>ids.includes(e.id))).notice;
  const totals=html=>Array.from(html.matchAll(/data-amount="(\w+)">([^<]+)<\/span>/g),m=>[m[1],m[2]]);
  assert.match(notice("r"),/1차<\/strong> · 이번 반입 미포함/);
  assert.deepEqual(totals(notice("r")),[["positive","1,100원"],["positive","880원"],["positive","1,100원"],["zero","0원"]]);
  const otherReturn={...returned,id:"another",price_order:3,party_id:"p1"};
  const several=reversalArchiveReview({...finance,entries:[...finance.entries,otherReturn]},[returned]);
  assert.deepEqual(several.returnIds,["another","r"]);
  assert.deepEqual(totals(several.notice),[["positive","1,100원"],["positive","660원"],["positive","880원"],["negative","-220원"]]);
  const justSale=reversalArchiveReview({...finance,entries:[finance.entries[0]]},[sale]);
  assert.deepEqual(totals(justSale.notice),[["positive","1,100원"],["positive","1,100원"],["zero","0원"],["negative","-1,100원"]]);
  assert.doesNotMatch(notice("s"),/취소 후 예상/);
  assert.equal(justSale.returnIds,undefined);
  const pendingReceipt={id:"payment",party_id:"p1",kind:"receipt",state:"draft",target_id:"s"};
  assert.doesNotMatch(reversalArchiveReview({...finance,entries:[finance.entries[0],pendingReceipt]},[sale]).notice,/취소 후 예상/);
  const pendingRefund={...pendingReceipt,kind:"sale_refund",credit_source_id:"r"};
  const blockedReturn=reversalArchiveReview({...finance,entries:[...finance.entries,pendingRefund]},[finance.entries[1]]);
  assert.doesNotMatch(blockedReturn.notice,/취소 후 예상/);
  assert.equal(blockedReturn.returnIds,undefined);
  console.log("PASS reversal separates archived and current amounts from the selected return projection");
  assert.equal(notice("a"),"");
  assert.equal(notice("s","d"),"");
  assert.equal(notice("void"),"");
  const latest={...first,revision:2,document:{...document,lines:[sale,returned]}};
  finance.revisions.unshift(latest);
  assert.match(notice("r"),/2차<\/strong> · 이번 반입 포함/);
  assert.deepEqual(totals(notice("r")),[["positive","880원"],["positive","880원"],["positive","1,100원"],["positive","220원"]]);
  assert.doesNotMatch(notice("s"),/이번 반입|1차/);
  assert.equal(notice("s","r").match(/2차/g).length,1);
  const {versions,notice:html}=reversalArchiveReview(finance,[returned]);
  assert.match(html,/data-review-archive="s"/);
  assert.deepEqual(versions,{s:2});
  assert.deepEqual(reversalArchiveReview(finance,[]),{versions:{},notice:""});
  console.log("PASS reversal highlights only matching archived sales, current return membership and latest saved amounts");
  assert.equal(journalArchive(pick("s")[0]).difference,0n);
  assert.equal(journalArchive(pick("s")[0]).sheet.revision,2);
  finance.revisions.shift();
  console.log("PASS journal compares only the latest archive of the same sale, with returns counted once");
  for(const bad of ["c","d","a","other","void","two","absent"])assert.deepEqual(pick("s",bad),[]);
  assert.deepEqual(journalStatementRows(finance,[{id:"s",factor:-1}]),[]);
  finance.entries[1].party_id="p2";
  assert.deepEqual(pick("r"),[]);
  assert.deepEqual(pick("s"),[]);
  console.log("PASS journal to statements links returns once and rejects mixed or invalid selections");
}

{
  const parties=[{id:"a",code:"S1",name:"동명",trade_side:"sale"},{id:"b",code:"P1",name:"동명",trade_side:"purchase"},
    {id:"c",code:"S2",name:"잔액 없음",trade_side:"sale"}];
  const books=[{id:"k",name:"금고",opening_date:"2026-01-01",opening:"9007199254740993"},
    {id:"z",name:"새 장부",opening_date:"2026-01-03",opening:100}];
  const records=[
    {party_id:"a",kind:"sale",ar:100,ap:0,cash:0,gross:100,effective_on:"2026-01-01"},
    {party_id:"b",kind:"purchase",ar:0,ap:80,cash:0,gross:80,effective_on:"2026-01-01"},
    {party_id:"a",kind:"receipt",book_id:"k",cash:40,ar:-40,ap:0,gross:40,effective_on:"2026-01-02"},
    {party_id:"a",kind:"receipt",book_id:"k",cash:-40,ar:40,ap:0,gross:40,factor:-1,effective_on:"2026-01-03"}];
  assert.deepEqual(labelPages(14,3,false),[{skip:13,count:1},{skip:0,count:2}]);
  assert.deepEqual(labelPages(15,16,true),[{skip:14,count:1},{skip:0,count:15}]);
  assert.deepEqual(labelPages(14,2,false,2),[{skip:13,count:1},{skip:0,count:3}]);
  assert.deepEqual(labelPages(1,1,true,0),[]);
  assert.equal(labelPages(5,2,true,101).reduce((n,p)=>n+p.count,0),202);
  for(const [start,copies] of [[15,1],[1,0],[0,1],[1,101],[NaN,1],[1,1.2]]){
    assert.deepEqual(labelPages(start,copies,false),[]);
  }
  for(const wide of [true,false])for(let pos=1;pos<=(wide?15:14);pos++)for(let n=1;n<=100;n++){
    const pages=labelPages(pos,n,wide);
    assert.equal(pages.reduce((s,p)=>s+p.count,0),n);
    assert.equal(pages[0].skip,pos-1);
    assert.ok(pages.every(p=>p.count>0&&p.skip+p.count<=(wide?15:14)));
  }
  console.log("PASS party label start position, copies and page boundaries");
  const paper={paperW:210,paperH:297,cellW:95,cellH:39,left:10,top:10,font:9};
  assert.deepEqual(labelLayout(paper,false),{cols:2,rows:7,size:14});
  assert.deepEqual(labelLayout(paper,true),{cols:1,rows:1,size:1});
  assert.equal(labelLayout({...paper,cellW:100.1},false).size,7);
  assert.equal(labelLayout({...paper,cellW:66.6},false).cols,3);
  assert.equal(labelLayout({...paper,font:6},true).size,1);
  assert.equal(labelLayout({...paper,font:12},true).size,1);
  for(const bad of [{paperW:0},{paperH:NaN},{cellW:0},{cellH:12.25},{cellW:201},{cellH:288},
    {left:-1},{top:300},{font:13},{font:5},{font:8.5},{paperW:1001}]){
    assert.equal(labelLayout({...paper,...bad},false),null);
  }
  assert.deepEqual(labelPages(1,2,false,2,1),Array(4).fill({skip:0,count:1}));
  assert.deepEqual(labelPages(4,2,false,2,4),[{skip:3,count:1},{skip:0,count:3}]);
  assert.deepEqual(labelPages(5,2,false,2,4),[]);
  console.log("PASS metric sheet measurements, envelope page breaks, print bounds and font sizes");
  const sameName=["a","b","a","c","b"].map((party_id,i)=>({party_id,party:"유통",i}));
  assert.deepEqual(partyLedgerGroups(sameName,new Set(["b","a"])).map(a=>a.map(r=>r.i)),[[0,2],[1,4]]);
  assert.deepEqual(partyLedgerGroups(sameName,new Set()),[]);
  console.log("PASS separate selected ledgers retain date order within each party ID");
  const privateFixture={privateItems:[
    {party_id:"p",side:"purchase",active:true},{party_id:"s",side:"sale",active:true},
    {party_id:"p",side:"sale",active:true},{party_id:"t",side:"sale",active:false}
  ],privateBooks:[{party_id:"p",side:"sale",enabled:false}]};
  assert.deepEqual([...activePrivateParties(privateFixture,"sale")],["s"]);
  assert.deepEqual([...activePrivateParties(privateFixture,"purchase")],["p"]);
  console.log("PASS active private price books respect the side, pause switch and item activity");
  const report=(mode,extra={})=>bookReportRows({books,parties,records},{mode,day:"2026-01-02",...extra});
  assert.deepEqual(report("party",{selected:new Set(["a"])}).totals,[60n,0n]);
  assert.deepEqual(report("party",{selected:new Set(["a"]),scope:"b"}).totals,[0n,80n]);
  assert.deepEqual(report("directory",{selected:new Set(["b"]),query:"동명"}).directoryParties.map(p=>p.id),["b"]);
  assert.deepEqual(report("cash",{selected:new Set()}).rows,[]);
  assert.deepEqual(report("cash",{day:"2026-01-03",selected:new Set(["z"])}).totals,[100n,0n,0n,100n]);
  assert.deepEqual(report("directory",{query:"동명"}).directoryParties.map(p=>p.id),["a","b"]);
  assert.deepEqual(report("directory",{side:"sale",order:"desc"}).directoryParties.map(p=>p.id),["c","a"]);
  {
    const book={id:"test",name:"모의 장부",opening_date:"2026-12-21",opening:50000};
    const events=[{book_id:book.id,effective_on:"2026-12-22",cash:250},
      {book_id:book.id,effective_on:"2026-12-23",cash:-250}];
    const balance=day=>bookReportRows({books:[book],records:events},{mode:"cash",day}).rows[0]?.at(-1);
    assert.deepEqual([20,21,22,23].map(day=>balance("2026-12-"+day)),[undefined,50000n,50250n,50000n]);
  }
  assert.deepEqual(report("cash").rows,[["금고","2026-01-01",9007199254740993n,40n,0n,9007199254741033n]]);
  books[0].profile={book_no:307,manager:"비공개",note:"참고사항"};
  assert.equal(report("cash").rows[0][0],"금고 · 307");
  assert.deepEqual(report("cash",{query:"307 금고"}).totals,report("cash").totals);
  assert.deepEqual(report("cash",{query:"비공개"}).rows,[]);
  assert.deepEqual(report("cash",{query:"새"}).rows,[]);
  assert.deepEqual(report("cash",{day:"2026-01-03",order:"desc"}).rows.map(r=>r[0]),["새 장부","금고 · 307"]);
  assert.equal(books[0].id,"k");
  delete books[0].profile;
  assert.deepEqual(report("cash",{day:"2026-01-03"}).totals,[9007199254741093n,40n,40n,9007199254741093n]);
  assert.deepEqual(report("cash",{scope:"z"}).rows,[]);
  assert.deepEqual(report("party",{nonzero:true}).totals,[60n,80n]);
  assert.deepEqual(report("party",{nonzero:true}).rowTargets.map(p=>p.id),["a","b"]);
  assert.deepEqual(report("cash",{day:"2026-01-03",selected:new Set(["z"])}).rowTargets.map(p=>p.id),["z"]);
  assert.equal(report("party",{nonzero:true}).rows.length,2);
  assert.deepEqual(report("party",{scope:"a",day:"2026-01-03"}).totals,[100n,0n]);
  assert.deepEqual(report("directory",{side:"purchase"}).rows,[["P1","동명","매입처"]]);
  assert.deepEqual(report("directory",{side:"sale",scope:"b"}).rows,[]);
  assert.deepEqual(report("directory",{query:" 동명  p1 "}).rows,[["P1","동명","매입처"]]);
  assert.deepEqual(report("party",{query:"동명",side:"sale"}).totals,[60n,0n]);
  assert.deepEqual(report("party",{query:"동명",scope:"b"}).totals,[0n,80n]);
  assert.deepEqual(report("party",{query:"S2",nonzero:true}).rows,[]);
  assert.deepEqual(report("party",{query:"p1",scope:"a"}).totals,[0n,0n]);
  assert.deepEqual(report("party",{order:"desc"}).rows.map(r=>r[0]),["S2","S1","P1"]);
  assert.deepEqual(report("party",{order:"asc"}).rows.map(r=>r[0]),["S1","P1","S2"]);
  assert.deepEqual(parties.map(p=>p.code),["S1","P1","S2"]);
  console.log("PASS report search and name order only total visible books and preserve source order");
  assert.deepEqual(ledgerRollup(records,"running").at(-1),["2026-01-03",100n,80n]);
  assert.deepEqual(ledgerRollup(records,"type").at(-1),["수금",2,0n,0n,0n]);
  console.log("PASS as-of book balances, separated party lists, sign, category and cumulative movement");
}

{
  const head={id:"a",manual_group:"a",voucher_ref:"M-1",kind:"sale",party_id:"s",factor:1,
    effective_on:"2026-01-31",gross:3630,ar:3630,ap:0};
  const child={...head,id:"b",gross:1100,ar:1100};
  const extra={...head,id:"c",manual_group:null,gross:2750,ar:2750};
  const records=[head,child,extra];
  assert.deepEqual(ledgerRollup(records,"type"),[["매출",2,7480n,7480n,0n]]);
  assert.deepEqual(ledgerRollup([child],"type"),[["매출",1,1100n,1100n,0n]]);
  const reversed=[head,child].map(r=>({...r,factor:-1,ar:-r.ar}));
  assert.deepEqual(ledgerRollup([...records,...reversed],"type"),[["매출",3,2750n,2750n,0n]]);
  assert.equal(ledgerVoucherCount([head,{...child,party_id:"t"}]),2);
  assert.equal(ledgerVoucherCount([head,{...child,manual_group:"b"}]),2);
  assert.equal(ledgerVoucherCount([head,child].map(r=>({...r,voucher_ref:null}))),2);
  assert.equal(ledgerVoucherCount([head,child].map(r=>({...r,kind:"receipt",settlement_group:"a",voucher_ref:null}))),1);
  assert.equal(ledgerVoucherCount([{balju_order:"A",balju_line:1},{balju_order:"A",balju_line:2}]),2);
  assert.match(reportRow(["수금",1],["거래구분","전표 수"],"receipt"),/data-trade-tone="income"/);
  assert.match(reportRow(["반입",1],["거래구분","전표 수"],"sale_return"),/data-trade-tone="return"/);
  console.log("PASS ledger print counts shared vouchers once and keeps every filtered posting and reversal");
}

{
  const rows=[["2025-12-31","9007199254740993",10],["2025-12-31",-10,40],["2026-01-01",70,-10],["2026-01-20",15,30]]
    .map(([effective_on,ar,ap])=>({effective_on,ar,ap}));
  assert.equal(ledgerSubtotals(rows,{}).size,0);
  const all=ledgerSubtotals(rows,{daily:true,monthly:true,running:true});
  assert.deepEqual([...all.keys()],[1,2,3]);
  assert.deepEqual(all.get(1)[0],["2025-12-31 일계",9007199254740983n,50n]);
  assert.equal(all.get(2).length,2);
  assert.deepEqual(all.get(3)[1],["2026-01 월계",85n,20n]);
  assert.deepEqual(all.get(3)[2],["2026-01-20 누계",9007199254741068n,70n]);
  assert.deepEqual([...ledgerSubtotals(rows,{monthly:true}).keys()],[1,3]);
  console.log("PASS independent daily, monthly and running ledger subtotals across a year boundary");
}

{
  const totals=partyBalances({
    entries:[{id:"1",party_id:"S",party:"동명"},{id:"2",party_id:"P",party:"동명"},
      {id:"3",party_id:"S"},{id:"4",party_id:"S",state:"draft"},{id:"5",book_id:"C"}],
    activity:[{id:"1",ar:150,ap:0},{id:"1",ar:-150,ap:0},{id:"2",ar:0,ap:"9007199254740993"},
      {id:"3",ar:60,ap:0},{id:"3",ar:-10,ap:0},{id:"5",ar:0,ap:0}]
  });
  assert.deepEqual(totals.get("S"),{ar:50n,ap:0n});
  assert.deepEqual(totals.get("P"),{ar:0n,ap:9007199254740993n});
  assert.equal(totals.size,2);
  assert.equal(partyBalances(null).size,0);
  console.log("PASS party balances by ID, signed movements, cash exclusion and finance visibility");
}

const sale={id:"s",kind:"sale",party:"검증 업체",party_code:"S-01",reference:"TEST-01",memo:"주문 확인",gross:11000,sku_id:"p"};
const finance={
  entries:[sale,{...sale,id:"r",kind:"sale_return",gross:2200,reference:"TEST-02"},
    {...sale,id:"d",state:"draft"}],
  products:[{id:"p",code:"A-01",name:"팬",unit:"개"}],
  activity:[{id:"r",factor:-1,effective_on:"2026-12-23"},{id:"r",factor:1,effective_on:"2026-12-22"},
    {id:"s",factor:1,effective_on:"2026-12-21"}]
};
const data=slipIndex(finance);
{
  const entries=finance.entries.map(r=>r.state?r:{...r,state:"posted",reversal_id:r.id==="r"?"void":null});
  const complete={...finance,entries};
  const party={...complete,entries:entries.map(r=>({...r,party_id:"party"})),
    activity:complete.activity.map(a=>({...a,ar:(a.id==="s"?11000:-2200)*a.factor,ap:0}))};
  assert.deepEqual(checkedPartyBalances(party).get("party"),{ar:11000n,ap:0n});
  assert.equal(checkedPartyBalances({...party,activity:party.activity.slice(1)}),null);
  assert.equal(checkedPartyBalances({...party,activity:[...party.activity,party.activity[0]]}),null);
  assert.equal(checkedPartyBalances({...party,entries:party.entries.slice(1)}),null);
  assert.equal(checkedPartyBalances(null).size,0);
  const valid=journalEntryIndex(complete);
  assert.ok(valid);
  assert.deepEqual(slipIndex(complete,valid),slipIndex(complete));
  assert.equal(journalEntryIndex({...complete,activity:finance.activity.slice(1)}),null);
  assert.equal(journalEntryIndex({...complete,activity:[...finance.activity,finance.activity[0]]}),null);
  assert.equal(journalEntryIndex({...complete,entries:entries.slice(1)}),null);
  assert.deepEqual(slipIndex({...finance,entries:[],activity:[]},new Map()),[]);
  console.log("PASS indexed slip search accepts a reversed return and detects incomplete ledger inputs");
}
import {ledgerClosingNote} from "../static/erp/ledger.js";
{
  const periods=[{party:"P1",side:"purchase",start:"2026-12-30",end:"2026-12-31"}];
  const r={kind:"purchase",party_id:"P1",state:"posted",factor:1,trade_date:"2026-12-30",
    source_shipped:"2026-12-26",effective_on:"2026-12-30",balju_order:"SO-2",cost_type:"shipping"};
  assert.match(ledgerClosingNote(periods,r),/^거래일 2026-12-30 · 매입 정산 마감/);
  assert.equal(ledgerClosingNote(periods,{...r,effective_on:"2027-01-01",factor:-1}),"");
  assert.match(ledgerClosingNote(periods,{...r,kind:"purchase_return",effective_on:"2026-12-31",factor:-1}),/^취소일 2026-12-31/);
  assert.match(ledgerClosingNote(periods,{...r,state:"draft",factor:null,effective_on:null}),/^초안 거래일 2026-12-30/);
  assert.equal(ledgerClosingNote(periods,{...r,state:"draft",trade_date:"2027-01-01"}),"");
  assert.equal(ledgerClosingNote(periods,{...r,party_id:"P2"}),"");
  console.log("PASS ledger settlement period follows draft, posted and canceled trade dates");
}
import {journalClosingNote} from "../static/erp/desktop.js";
{
  const p={party:"A",side:"sale",start:"2026-12-28",end:"2026-12-31"};
  const row={party_id:"A",kind:"sale",factor:1,effective_on:p.start,trade_date:p.start,balju_order:"SO-2"};
  const note=(change,periods=[p])=>journalClosingNote(periods,{...row,...change});
  assert.match(note({}),/^거래일 2026-12-28 · 매출 정산 마감/);
  assert.match(note({kind:"sale_return",factor:-1,effective_on:p.end}),/^취소일 2026-12-31 · 매출/);
  assert.match(note({kind:"purchase_return"},[{...p,side:"purchase"}]),/매입 정산 마감/);
  for(const change of [{party_id:"B"},{kind:"purchase"},{kind:"receipt"},{kind:"payment"},
    {factor:-1,effective_on:"2027-01-01"},{effective_on:"2026-12-27"}])assert.equal(note(change),"");
  for(const periods of [null,[p,p],[{...p,end:"2026-12-32"}]])assert.match(note({},periods),/확인 필요/);
  assert.equal(note({},[]),"");
  assert.equal(journalClosingNote([p],null),"");
  console.log("PASS daybook settlement indicator follows party, side and reversal date");
}
import {dispatchFreightIndex,slipOrigin,currentJournalContext} from "../static/erp/desktop.js";
{
  const item={...sale,party_id:"A",state:"posted",booking_batch:"B",balju_order:"SO-2",balju_line:"U2",
    source_shipped:"2026-12-28",combined_approved:true,exclusive_delivery:false,
    freight_key:"F2",original_booking:{fee:3100},reviewed_freight:3900};
  const other={...item,id:"s2",balju_line:"U3",reference:"TEST-03"};
  const fee={id:"f",party_id:"A",kind:"sale",state:"posted",booking_batch:"B",reference:"F2",
    source_shipped:item.source_shipped,combined_approved:true,
    freight_key:"F2",cost_type:"shipping",reviewed_freight:3900,gross:3900,quantity:1,price:3900,tax:0,memo:"별도 비용"};
  const refund={id:"refund",party_id:"A",kind:"sale_return",state:"posted",reference:"R",target_id:"f",quantity:1,price:3900,tax:0,gross:3900};
  const rows=[item,other,fee,refund];
  const search=dispatchFreightIndex(rows);
  assert.equal(search.get("f").freightOrder,"SO-2");
  const entries=new Map(rows.map(e=>[e.id,e]));
  const origin=r=>slipOrigin(r,entries,search);
  assert.deepEqual(origin(fee),{charge:"주문 택배비",order:"SO-2",line:""});
  const printContext=(selection,entries=rows,detail=true,factor=1)=>{
    const activity=entries.filter(e=>e.state==="posted").flatMap(e=>(e.reversal_id?[1,-1]:[1])
      .map(sign=>({id:e.id,factor:sign,effective_on:sign===1?e.trade_date:e.reversed_on})));
    return currentJournalContext({entries,activity,products:[{id:item.sku_id,unit:"개"}]},
      {...selection,factor,effective_on:factor===1?selection.trade_date:selection.reversed_on},detail);
  };
  const costContext="주문 택배비 · 공급가액 3,900원 · 세액 0원 · 발주모아 SO-2";
  assert.equal(printContext(fee),costContext+" · 택배비 감액 확정 3,900원 · 감액 전 금액");
  assert.equal(printContext(fee,rows,false),"");
  assert.equal(printContext(fee,[item,other,fee,{...refund,state:"draft"}]),costContext);
  assert.equal(printContext(fee,[item,other,fee,{...refund,reversal_id:"rev"}]),costContext);
  assert.equal(printContext(fee,[...rows,{...refund,id:"duplicate"}]),costContext+" · 비용 감액 내역 확인 필요");
  for(const change of [{party_id:"B"},{kind:"purchase_return"},{quantity:2},{sku_id:"sku"},{tax:1},{price:3800}]){
    const context=printContext(fee,[item,other,fee,{...refund,...change}]);
    assert.match(context,/감액 내역 확인 필요/);
    assert.doesNotMatch(context,/감액 확정/);
  }
  assert.equal(printContext(fee,[item,other,fee,{...refund,target_id:"unrelated"}]),costContext);
  console.log("PASS focused charge print flags confirmed credits outside selection without including drafts or reversals");
  assert.equal(printContext(item),"발주모아 SO-2 · 주문행 U2");
  assert.match(printContext(refund),/원매출 · F2 · 택배비 감액 · 공급가액 -3,900원 · 세액 0원 · 발주모아 SO-2/);
  const withoutTax={...refund,tax:undefined};
  assert.match(printContext(withoutTax,[item,other,fee,withoutTax]),/원매출 · F2 · 택배비 감액 · 발주모아 SO-2/);
  assert.doesNotMatch(printContext(fee,[...rows,{...fee,id:"duplicate"}]),/SO-2/);
  assert.equal(printContext(item,rows,false),"");
  const source={...item,quantity:10,price:1000,trade_date:"2026-12-28"};
  const back={...refund,target_id:item.id,sku_id:item.sku_id,quantity:2,price:1000,gross:2200};
  const pending={...back,id:"d",state:"draft",quantity:4};
  const revoked={...back,id:"v",reversal_id:"rev",reversed_on:"2026-12-30",quantity:3};
  const events=[source,back,pending,revoked];
  assert.match(printContext(source,events),/반입 확정 2개 · 반품 전 금액/);
  assert.match(printContext(back,events),/원매출 · TEST-01 · 발주모아 SO-2 · 주문행 U2/);
  assert.doesNotMatch(printContext(back,[source,{...back,party_id:"B"}]),/TEST-01|SO-2/);
  for(const change of [{quantity:11},{sku_id:"wrong"},{price:99},{party_id:"other"},{kind:"purchase_return"}])
    assert.match(printContext(source,[source,{...back,...change}]),/반품 수량 확인 필요/);
  const canceled={...source,reversal_id:"rev",reversed_on:"2026-12-30"};
  assert.equal(printContext(canceled,[canceled],false),"취소된 원거래 · 취소일 2026-12-30 · 취소 전 금액");
  assert.equal(printContext(canceled,[canceled],false,-1),"취소분 · 원거래일 2026-12-28");
  const copied={...source,id:"c",copy_origin_id:source.id,balju_order:null,balju_line:null};
  assert.equal(printContext(copied,[canceled,copied]),"복사 원본 TEST-01 (취소)");
  assert.equal(printContext(copied,[copied]),"");
  assert.equal(printContext(source,[source,source]),"원전표 확인 필요");
  console.log("PASS current voucher distinguishes canceled and copied rows, posted returns and shared freight without summing drafts");
  assert.deepEqual(origin(refund),{charge:"택배비 감액",order:"SO-2",line:""});
  const emptyOrigin={charge:"",order:"",line:""};
  for(const change of [{tax:1,gross:3901},{price:3899,tax:1},{quantity:2},{gross:3901},{movement_id:"M"},
      {manual_stock_id:"W"},{book_id:"bank"},{target:"other"},{booking_batch:"other"}]){
    const mismatch={...refund,...change};
    assert.deepEqual(origin(mismatch),emptyOrigin);
    assert.equal(tradeTarget(mismatch,entries,[{id:fee.id,factor:1}]),undefined);
    const finance={entries:[item,other,fee,mismatch],products:[],activity:[{id:mismatch.id,factor:1}]};
    const indexed=slipIndex(finance);
    assert.equal(indexed[0].returnSource,"");
    assert.equal(indexed[0].reportCharge,"");
    assert.equal(indexed[0].chargeIssue,true);
    for(const product of ["배송비 감액","택배비 감액"])assert.deepEqual(findSlips(indexed,{product}),[]);
    assert.deepEqual(findSlips(indexed,{includeReturns:true,baljuOrder:"SO-2"}),[]);
    assert.equal(findSlips(indexed,{ref:"R"})[0].id,mismatch.id);
    assert.equal(printContext(mismatch,finance.entries),"원전표 확인 필요");
  }
  assert.deepEqual(origin(withoutTax),emptyOrigin);
  assert.deepEqual(origin({...refund,state:"draft"}),origin(refund));
  assert.deepEqual(origin({...refund,factor:-1,reversal_id:"undo"}),origin(refund));
  assert.equal(origin({...refund,tax:1,balju_order:"DIRECT"}).order,"DIRECT");
  assert.equal(origin({...refund,kind:"receipt",gross:1000}).order,"SO-2");
  console.log("PASS charge credit searches, navigation and print reject contradictory source amounts without hiding direct references");
  assert.deepEqual(origin(item),{charge:"",order:"SO-2",line:"U2"});
  assert.deepEqual(origin({...refund,target_id:item.id,sku_id:item.sku_id}),origin(item));
  assert.deepEqual(origin({...refund,kind:"receipt",target_id:item.id}),origin(item));
  assert.equal(origin({...refund,kind:"receipt"}).order,"SO-2");
  assert.equal(origin({...refund,kind:"receipt"}).charge,"");
  for(const change of [{party_id:"B"},{kind:"payment"},{sku_id:"foreign"},{target_id:"unknown"}])
    assert.equal(origin({...refund,...change}).order,"");
  assert.equal(origin({...refund,balju_order:"DIRECT"}).order,"DIRECT");
  assert.equal(origin({...refund,balju_line:"different"}).order,"");
  assert.equal(origin({...fee,id:"other",booking_batch:null}).charge,"배송비");
  assert.equal(origin({...fee,id:"other",cost_type:"fee",booking_batch:null}).charge,"수수료");
  assert.equal(slipOrigin(fee,entries,new Map()).order,"");
  assert.equal(slipOrigin(refund,entries,new Map()).charge,"");
  assert.equal(origin({...refund,kind:"receipt",sku_id:"unrelated"}).order,"");
  for(const [cost_type,label] of [["fee","수수료 감액"],["shipping","배송비 감액"]]){
    const manual=new Map([["f",{...fee,cost_type,booking_batch:null,freight_key:null}]]);
    assert.deepEqual(slipOrigin(refund,manual,new Map()),{charge:label,order:"",line:""});
    const mismatch={...refund,gross:3901,tax:1};
    assert.deepEqual(slipOrigin(mismatch,manual,new Map()),emptyOrigin);
    assert.ok(!findSlips(slipIndex({entries:[manual.get("f"),mismatch],activity:[{id:"refund",factor:1}],products:[]}),{product:label}).length);
    assert.equal(slipOrigin({...refund,party_id:"B"},manual,new Map()).charge,"");
    assert.equal(slipOrigin({...refund,kind:"receipt"},manual,new Map()).charge,"");
  }
  assert.equal(origin({...item,cost_type:"shipping"}).charge,"");
  assert.match(slipLineTable(fee,null,null,null,{charge:origin(fee).charge}),/주문 택배비/);
  assert.doesNotMatch(slipLineTable(fee,null,null,null,{charge:origin(fee).charge}),/미지정/);
  console.log("PASS charge names and linked order labels without manufacturing item codes or inheriting across parties");
  assert.equal(fee.freightOrder,undefined);
  assert.equal(fee.balju_order,undefined);
  assert.equal(copyableSlip(fee,false),false);
  assert.equal(journalCopyBook(fee),"");
  assert.equal(copyableSlip({...fee,booking_batch:null,freight_key:null},false),true);
  const pick={entry:search.get("f"),search:[fee.memo]};
  for(const lookup of [returnLookup,settlementLookup,ledgerLineLookup]){
    assert.ok(lookup("주문번호:SO-2")(pick));
    assert.ok(!lookup("주문번호:SO-2 주문행:U2")(pick));
    assert.ok(!lookup("주문번호:so-2")(pick));
  }
  const activity=rows.map(e=>({id:e.id,factor:1,effective_on:"2026-12-28"}));
  const ix=slipIndex({...finance,entries:rows,activity});
  const ids=q=>findSlips(ix,{baljuOrder:"SO-2",...q}).map(e=>e.id).sort();
  assert.deepEqual(ids({product:"주문 택배비"}),["f"]);
  assert.deepEqual(ids({product:"배송비"}),["f"]);
  assert.deepEqual(ids({product:"주문 배송비"}),["f"]);
  assert.deepEqual(ids({product:"배송비 감액",includeReturns:true}),["refund"]);
  assert.deepEqual(ids({product:"배송비",code:"PAN",includeReturns:true}),[]);
  assert.deepEqual(ids({memo:"주문 배송비"}),[]);
  assert.deepEqual(findSlips([{product:"배송비 포함 팬"}],{product:"택배비"}),[]);
  assert.deepEqual(ids({product:"택배비 감액",includeReturns:true}),["refund"]);
  assert.deepEqual(ids({product:"택배비 감액"}),[]);
  assert.deepEqual(ids({product:"택배비",code:"PAN",includeReturns:true}),[]);
  assert.deepEqual(ids({memo:"주문 택배비"}),[]);
  assert.deepEqual(ids({}),["f","s","s2"]);
  assert.deepEqual(ids({baljuLine:"U2"}),["s"]);
  assert.deepEqual(ids({includeReturns:true}),["f","refund","s","s2"]);
  for(const change of [{price:3800},{gross:3901},{tax:1},{quantity:2},{party_id:"other"},{movement_id:"bad"}]){
    const damaged=slipIndex({...finance,entries:[item,other,fee,{...refund,...change}],activity});
    assert.equal(findSlips(damaged,{ref:"F2",includeReturns:true}).length,1);
    assert.equal(findSlips(damaged,{baljuOrder:"SO-2",includeReturns:true}).length,3);
  }
  for(const change of [{party_id:"B"},{kind:"purchase"},{booking_batch:"Z"},{reference:"X"},{gross:3200},
      {freight_key:null},{state:"discarded"},{sku_id:"p"},{balju_order:"edited"}]){
    assert.equal(dispatchFreightIndex([item,{...fee,...change}]).size,0);
  }
  assert.equal(dispatchFreightIndex([item,fee,{...other,balju_order:"SO-3"}]).size,0);
  assert.equal(dispatchFreightIndex([item,fee,{...fee,id:"dup"}]).size,0);
  assert.equal(dispatchFreightIndex([fee]).size,0);
  const blocked=group=>{
    assert.equal(dispatchFreightIndex(group).size,0);
    for(const row of group){
      const detail=dispatchEvidence(row,group);
      assert.equal(detail.conflict,true);
      assert.deepEqual(detail.links,[]);
    }
  };
  for(const patch of [{balju_line:"U2"},{balju_line:"u2"},{balju_line:" "},{id:item.id},
      {source_shipped:"2026-12-27"},{source_shipped:null},{combined_approved:false},
      {combined_approved:1},{exclusive_delivery:true},{exclusive_delivery:undefined}])
    blocked([item,{...other,...patch},fee]);
  for(const patch of [{source_shipped:null},{combined_approved:undefined},{price:3000},{quantity:2},{tax:1}])
    blocked([item,other,{...fee,...patch}]);
  const free=[item,other].map(e=>({...e,reviewed_freight:0}));
  for(const row of free){
    const detail=dispatchEvidence(row,free);
    assert.equal(detail.fee,0);
    assert.equal(detail.missing,false);
    assert.deepEqual(detail.links,[]);
    assert.equal(dispatchEvidence(row,[...free,{...fee,state:"discarded"}]).fee,0);
  }
  for(const patch of [{reviewed_freight:3900},{reviewed_freight:null},{reviewed_freight:-1},
      {combined_approved:false},{source_shipped:"2026-12-27"},{balju_line:"u2"},{exclusive_delivery:true}]){
    const parcel=[free[0],{...free[1],...patch}];
    blocked(parcel);
    blocked(parcel.reverse());
  }
  blocked([...free,{...fee,price:0,gross:0,reviewed_freight:0}]);
  const ownBuy=[item,other].map(e=>({...e,exclusive_delivery:true,kind:"purchase"}));
  assert.equal(dispatchEvidence(ownBuy[0],ownBuy).fee,null);
  assert.equal(dispatchEvidence(ownBuy[1],ownBuy).missing,false);
  blocked([...ownBuy,{...fee,kind:"purchase"}]);
  assert.equal(dispatchEvidence(item,[item,other]).missing,true);
  console.log("PASS free parcels validate every line and distinguish missing fees from own purchase freight");
  const single=[item,fee].map(r=>({...r,combined_approved:false}));
  assert.equal(dispatchFreightIndex(single).get("f").freightOrder,"SO-2");
  blocked([...single,{...other,combined_approved:false}]);
  blocked(single.map(r=>({...r,source_shipped:"2026-02-30"})));
  for(const patch of [{state:"draft"},{reversal_id:"rev"},{state:"discarded"}]){
    const parcel=[fee,item,{...other,...patch}];
    assert.equal(dispatchFreightIndex(parcel).get("f").freightOrder,"SO-2");
    assert.equal(dispatchEvidence(fee,parcel).links.length,patch.state==="discarded"?1:2);
  }
  console.log("PASS freight links require unique order lines, a common shipment date and matching parcel approval");
  for(const group of [[item,fee,{...other,balju_order:"SO-3"}],[item,fee,{...fee,id:"dup"}],
      [item,{...fee,gross:3200}],[item,{...fee,reference:"X"}],[fee],[item,{...fee,reviewed_freight:3200}]]){
    for(const row of group){
      const info=dispatchEvidence(row,[...group,refund]);
      assert.equal(info.conflict,true);
      assert.deepEqual(info.links,[]);
      assert.equal(info.adjustment,null);
      assert.equal(info.order,row.balju_order);
    }
  }
  const sourceCatalog=entries=>({parties:[{id:"A",code:"A1",trade_side:"sale"}],
    finance:{products:[{id:item.sku_id,code:"P",unit:"개"}],entries}});
  const recheck=next=>voucherCatalogChange(fee,sourceCatalog(rows),sourceCatalog(next));
  assert.equal(recheck([fee,other,{...item,remaining:3},refund]),"");
  assert.match(recheck([fee,item,{...other,id:item.id}]),/택배비 연결/);
  for(const patch of [{quantity:77},{price:123456},{tax:789},{state:"draft"},{reference:"other-ref"},
      {movement_id:"changed"},{source_shipped:"2026-12-29"}])
    assert.match(recheck([fee,item,{...other,...patch}]),/택배비 연결/);
  assert.match(recheck([fee,item,{...other,original_booking:{...other.original_booking,fee:1111}}]),/택배비 연결/);
  assert.match(recheck([fee,item,other,{...fee,booking_batch:"other"}]),/택배비 연결/);
  assert.equal(recheck([item,other,fee,{...other,booking_batch:"new",id:"s3"}]),"");
  for(const next of [[fee,item],[fee],[fee,item,{...other,balju_line:"changed"}],
      [fee,item,{...other,sku_id:"new"}],[fee,item,{...other,reversal_id:"void"}],
      [fee,...[item,other].map(e=>({...e,balju_order:"SO-9"}))]])
    assert.match(recheck(next),/택배비 연결/);
  console.log("PASS reselect verifies the order and package lines behind freight without invalidating balance changes");
  const cancelled={...fee,reversal_id:"undo"};
  const evidence=dispatchEvidence(item,[item,cancelled,refund]);
  assert.deepEqual(evidence.links,[cancelled]);
  assert.equal(evidence.adjustment,null);
  console.log("PASS dispatch evidence rejects ambiguous or missing origins and keeps cancelled freight history");
  console.log("PASS one verified charge per dispatch order, no line alias, manual copy or cross-party lookup");
}
import {historyOriginalId,returnHistoryScope} from "../static/erp/desktop.js";
import {returnHistoryRecovery} from "../static/erp/ledger.js";
{
  for(const side of ["sale","purchase"]){
    const source={...sale,kind:side,state:"posted",party_id:"A",reference:"V-02",voucher_ref:"V",quantity:19,tax:2983};
    const sibling={...source,id:"other",reference:"V-03",balju_order:"SO",balju_line:"3"};
    const ret={...source,kind:side+"_return",id:"rt",reference:"RT",target_id:"s",quantity:2,tax:314};
    const pending={...ret,id:"pending",state:"draft",quantity:9,tax:1414};
    const entries=[source,sibling,ret,pending,{...pending,id:"discard",state:"discarded"},
      {...ret,id:"cancel",reversal_id:"rv"},{...ret,id:"else",target_id:"other"}];
    const index=new Map(entries.map(e=>[e.id,e]));
    assert.equal(historyOriginalId(source,index),source.id);
    assert.equal(historyOriginalId(ret,index),source.id);
    assert.equal(historyOriginalId({...ret,reversal_id:"void",factor:-1},index),source.id);
    for(const edit of [{party_id:"B"},{sku_id:"q"},{kind:side+"_credit"},{target_id:"unknown"},
        {balju_order:"other"},{balju_line:"other"},{state:"draft"},{cost_type:"fee"}])
      assert.equal(historyOriginalId({...ret,...edit},index),undefined);
    const scope=returnHistoryScope(entries,"s","A",side,finance.products[0]);
    assert.equal(scope.reference,"V-02");
    assert.match(scope.summary,/확정 2개.*초안 9개.*잔여 8개.*잔여 세액 1,255원/);
    const query={voucherParty:{id:"A",side},returnOrigin:scope};
    const activity=entries.filter(e=>e.state==="posted").map(e=>({id:e.id,factor:1,effective_on:"2026-12-20"}));
    activity.push({id:"cancel",factor:-1,effective_on:"2026-12-23"});
    const rows=slipIndex({...finance,entries,activity});
    assert.deepEqual(findSlips(rows,query).map(r=>r.id).sort(),["cancel","cancel","rt","s"]);
    const linked={...source,balju_order:"SO",balju_line:"2"};
    const direct={...ret,balju_order:"SO",balju_line:"2"};
    assert.deepEqual(returnHistoryScope([linked,direct],"s","A",side,finance.products[0]),
      returnHistoryScope([linked,ret],"s","A",side,finance.products[0]));
    for(const mismatch of [{balju_order:"SO-2"},{balju_line:"20"},{cost_type:"shipping"}]){
      for(const state of ["posted","draft"])
        assert.equal(returnHistoryScope([linked,{...direct,...mismatch,state}],"s","A",side,finance.products[0]),undefined);
      const broken=entries.map(r=>r.id==="s"?linked:r.id==="cancel"?{...r,...mismatch}:r);
      const scoped=returnHistoryScope(broken,"s","A",side,finance.products[0]);
      assert.deepEqual(scoped,scope);
      const result=findSlips(slipIndex({...finance,entries:broken,activity}),{...query,returnOrigin:scoped});
      assert.deepEqual(result.map(r=>r.id).sort(),["rt","s"]);
    }
    assert.deepEqual(findSlips(rows,{...query,from:"2026-12-21"}).map(r=>r.factor),[-1]);
    assert.equal(findSlips(rows,{...query,baljuLine:"3",includeReturns:true}).length,0);
    assert.equal(findSlips(rows,{...query,voucherParty:{id:"B",side}}).length,0);
    assert.equal(findSlips(rows,{...query,ref:"V-03",includeReturns:true}).length,0);
    assert.equal(findSlips(rows,{voucherParty:query.voucherParty}).length,6);
    for(const change of [{state:"draft"},{reversal_id:"rv"},{party_id:"B"},{sku_id:"q"},{kind:side+"_return"}])
      assert.ok(!returnHistoryScope([{...source,...change}],"s","A",side,finance.products[0]));
    assert.ok(!returnHistoryScope([...entries,{...ret,sku_id:"q"}],"s","A",side,finance.products[0]));
    // A wrong-side or negative return can leave an apparently valid net sum.
    // Reject the broken link before computing the remaining tax and quantity.
    const wrong=side==="purchase"?"sale_return":"purchase_return";
    for(const change of [{kind:wrong},{quantity:0},{quantity:-1},{quantity:"1"},{tax:-1},{tax:null},{tax:"50"}]){
      const additional={...pending,id:"broken",quantity:1,tax:50,...change};
      assert.equal(returnHistoryScope([...entries,additional],"s","A",side,finance.products[0]),undefined);
      assert.deepEqual(returnHistoryScope([...entries,{...additional,reversal_id:"x"}],"s","A",side,finance.products[0]),scope);
    }
    for(const change of [{quantity:0},{quantity:"19"},{tax:null},{tax:"2983"}])
      assert.equal(returnHistoryScope([{...source,...change}],"s","A",side,finance.products[0]),undefined);
    assert.deepEqual(returnHistoryScope([...entries,{...pending,id:"collection",kind:"receipt"}],"s","A",side,finance.products[0]),scope);
    assert.match(returnHistoryScope([...entries,{...pending,id:"last",quantity:8,tax:1255}],"s","A",side,finance.products[0]).summary,/잔여 0개.*잔여 세액 0원/);
    for(const state of ["draft","posted"])
      assert.equal(returnHistoryScope([...entries,{...pending,id:"last",state,quantity:8,tax:1254}],"s","A",side,finance.products[0]),undefined);
  }
  console.log("PASS return F8 scopes one source line, its posted returns and cancellations while accounting for pending drafts separately");
  const source={id:"source",kind:"sale",reference:"S-01",state:"posted",quantity:10,tax:1200,
    party_id:"A",sku_id:"p",movement_id:"out"};
  const ret={...source,id:"posted",target_id:"source",kind:"sale_return",movement_id:"early",quantity:2,tax:240};
  const pending={...ret,id:"draft",state:"draft",movement_id:"late",quantity:1,tax:120};
  const sku={id:"p",unit:"개",code:"PAN"};
  const ship={action_id:"out",operation:"ship",created_at:"01",reservation_id:"O",quantity:10,
    sku_id:"p",line_ref:"L",party_id:"A"};
  const early={...ship,operation:"return",action_id:"early",quantity:3,created_at:"02"};
  const late={...early,action_id:"late",quantity:4,created_at:"03"};
  const db={permissions:["erp_view","erp_finance_view"],stock:[{id:"W",code:"PAN"}],
    finance:{entries:[source,ret,pending],products:[sku]},fulfilment:[ship,early,late],
    orders:[{id:"O",line_ref:"L",party_id:"A",stock_id:"W",quantity:10,shipped:10,returned:7,remaining:0}]};
  const review=(selected,changes={})=>returnHistoryScope(db.finance.entries,"source","A","sale",sku,
    row=>returnHistoryRecovery({...db,...changes},row,selected)).summary;
  assert.match(review(),/원전표 잔여 7개 · 잔여 세액 840원 · 회수분 중 반입 가능 합계 4개$/);
  assert.match(review({...early,free:1}),/합계 4개 · 선택 회수 건 한도 1개$/);
  assert.match(review({...late,free:3}),/합계 4개 · 선택 회수 건 한도 3개$/);
  for(const selected of [null,{...late,free:4},{...late,free:3,line_ref:"other"},{...late,action_id:"x"}])
    assert.match(review(selected),/합계 4개 · 선택 회수 건 재확인 필요$/);
  for(const change of [{permissions:[]},{fulfilment:[ship,early]},{fulfilment:[ship,early,late,late]},
      {finance:{...db.finance,entries:[{...source},ret,pending]}}])
    assert.match(review(undefined,change),/회수 수량 별도 확인$/);
  const scope=rows=>returnHistoryScope(rows,"source","A","sale",sku,()=>assert.fail("duplicate line"));
  for(const extra of [source,ret,pending,{...pending,id:""}])
    assert.equal(scope([...db.finance.entries,extra]),undefined);
  assert.match(returnHistoryScope(db.finance.entries,"source","A","sale",sku,
    ()=>({available:20,selected:10})).summary,/합계 7개 · 선택 회수 건 한도 7개$/);
  console.log("PASS F8 validates warehouse availability across receipts and the chosen receipt independently");
  assert.ok(hasReturnSource(db,"sale_return","A"));
  for(const change of [{permissions:[]},{fulfilment:[ship,early]},{fulfilment:[ship,early,late,late]},
      {orders:[{...db.orders[0],returned:6}]},{finance:{...db.finance,entries:[source,ret,pending,pending]}}]){
    assert.equal(hasReturnSource({...db,...change},"sale_return","A"),false);
  }
  const manual={...source,id:"manual",movement_id:null};
  assert.ok(hasReturnSource({...db,orders:[],finance:{...db.finance,entries:[source,manual]}},"sale_return","A"));
  console.log("PASS incomplete recoveries cannot reopen linked returns and do not block independent manual sales");
}
{
  const linked=(party,source={})=>slipIndex({...finance,entries:[
    {...sale,party_id:"A",...source},{...finance.entries[1],target_id:"s",party_id:party}
  ]});
  const query={ref:"TEST-01",includeReturns:true};
  assert.equal(findSlips(linked("A"),{ref:query.ref}).length,1);
  assert.equal(findSlips(linked("B"),query).length,1);
  assert.equal(findSlips(linked("A"),query).length,3);
  const second={voucher_ref:"TEST-01",reference:"TEST-01-02"};
  const byLine={...query,ref:second.reference};
  assert.equal(findSlips(linked("A",second),query).length,3);
  assert.equal(findSlips(linked("A",second),byLine).length,3);
  assert.equal(findSlips(linked("B",second),byLine).length,1);
  assert.equal(findSlips(linked("A",{...second,sku_id:"other"}),byLine).length,1);
  assert.equal(findSlips(linked("A",second),{...byLine,includeReturns:false}).length,1);
  assert.deepEqual(findSlips(linked("A"),{...query,from:"2026-12-23"}).map(r=>r.amount),[2200]);
  const source={balju_order:"SO-1",balju_line:"UID-1"};
  const filters={baljuOrder:"SO-1",baljuLine:" UID-1 ",includeReturns:true};
  const indexed=linked("A",source);
  assert.equal(findSlips(indexed,{...filters,includeReturns:false}).length,1);
  assert.equal(findSlips(indexed,filters).length,3);
  const scoped={...filters,voucherParty:{id:"A",side:"sale"}};
  const hits=findSlips(indexed,scoped);
  assert.deepEqual(hits.map(r=>[r.type,r.amount]),[["취소 반입",2200],["반입",-2200],["매출",11000]]);
  const heading=historyPrintScope(hits,hits,scoped,"");
  assert.match(heading,/현재 매출처/);
  assert.doesNotMatch(heading,/UID-1|SO-1/);
  assert.match(historyPrintScope(hits,hits,{partyScope:""},""),/전체 거래처/);
  assert.match(historyPrintScope(hits,hits,{voucherParty:{side:"purchase"}},""),/현재 매입처/);
  assert.equal(findSlips(indexed,{...scoped,voucherParty:{id:"B",side:"sale"}}).length,0);
  assert.equal(findSlips(indexed,{...filters,baljuLine:"UID-10"}).length,0);
  assert.equal(findSlips(linked("B",source),filters).length,1);
  assert.equal(findSlips(linked("A",{...source,sku_id:"wrong"}),filters).length,1);
  const purchaseReturn=extra=>slipIndex({...finance,entries:[
    {...sale,kind:"purchase",party_id:"P",...source},
    {...finance.entries[1],kind:"purchase_return",target_id:"s",party_id:"P",...extra}
  ]});
  assert.equal(findSlips(purchaseReturn({}),filters).length,3);
  assert.equal(findSlips(purchaseReturn({balju_line:"other"}),filters).length,1);
  assert.equal(findSlips(purchaseReturn({balju_order:"other"}),filters).length,1);
  assert.equal(findSlips(purchaseReturn({kind:"sale_return"}),filters).length,1);
  assert.deepEqual(findSlips(indexed,{...filters,ref:"TEST-01",from:"2026-12-23"}).map(r=>r.amount),[2200]);
  const pair=linked("A",{...source,...second});
  const voucher={...filters,ref:"  TEST-01  ",refMode:"voucher"};
  const line={...filters,ref:"TEST-01-02",refMode:"line"};
  assert.deepEqual(findSlips(pair,voucher).map(r=>r.amount),[2200,-2200,11000]);
  assert.deepEqual(findSlips(pair,line).map(r=>r.amount),[2200,-2200,11000]);
  assert.equal(findSlips(pair,{...line,includeReturns:false}).length,1);
  assert.equal(findSlips(pair,{...line,ref:"TEST-01"}).length,0);
  assert.equal(findSlips(pair,{...voucher,ref:"TEST-01-02"}).length,0);
  assert.equal(findSlips(pair,{...line,ref:"test-01-02"}).length,0);
  assert.equal(findSlips(pair,{...voucher,ref:"TEST-0"}).length,0);
  assert.equal(findSlips(pair,{...line,baljuLine:"UID-10"}).length,0);
  assert.equal(findSlips(pair,{...line,baljuOrder:"SO-10"}).length,0);
  assert.equal(findSlips(pair,{...line,refMode:"unknown"}).length,0);
  assert.equal(findSlips(pair,{...line,refMode:"contains",ref:"test-0"}).length,3);
  assert.equal(findSlips(pair,{...line,ref:" "}).length,3);
  assert.equal(findSlips(pair,{...line,from:"2026-12-23"})[0].amount,2200);
  assert.equal(findSlips(linked("B",{...source,...second}),line).length,1);
  assert.equal(findSlips(linked("A",{...source,...second,sku_id:"wrong"}),voucher).length,1);
  assert.equal(findSlips(indexed,{...voucher,refMode:"line"}).length,3);
  for(const q of [line,voucher]){
    const heading=slipPrintConditions(q,"");
    assert.match(heading,q===line?/행번호 전체 일치/:/전표번호 전체 일치/);
    assert.doesNotMatch(heading,/TEST-01|UID-1|SO-1/);
  }
  console.log("PASS exact voucher and line identifiers keep order, original return and reversal filters isolated");
  const printed=historyPrintScope(indexed,indexed,filters,"");
  assert.match(printed,/원전표 연결 반품 포함/);
  assert.doesNotMatch(printed,/UID-1|SO-1/);
}
assert.equal(data.length,3);
assert.equal(findSlips(data,{ref:"test",amount:"11,000",book:"S-01",memo:"주문",product:"팬",code:"a-01",account:"매출"})[0].id,"s");
assert.equal(findSlips(data,{code:"A-0"}).length,0);
{
  const sameCode=[1,2].map(sku_id=>({...data[0],sku_id,code:"PAN"}));
  assert.equal(findSlips(sameCode,{code:"pan"}).length,2);
  assert.deepEqual(findSlips(sameCode,{code:"PAN",pickedSku:2}),[sameCode[1]]);
  assert.deepEqual(findSlips(sameCode,{code:"PAN",pickedSku:3}),[]);
}
assert.equal(findSlips(data,{direction:"out"}).length,1);
assert.deepEqual(findSlips(data,{direction:"in",from:"2026-12-22",order:"first"}).map(r=>r.amount),[-2200,2200]);
assert.equal(findSlips(data,{kind:"sale_return",to:"2026-12-22"}).length,1);
assert.equal(data[0].factor,-1);
const amounts=[{quantity:2,price:3400,party:"하나"},{quantity:9,price:1500,party:"가온"}];
assert.equal(findSlips(amounts,{order:"party"})[0].party,"가온");
assert.equal(findSlips(amounts,{order:"quantity"})[0].quantity,9);
assert.equal(findSlips(amounts,{order:"price"})[0].price,3400);
{
  const records=[{...amounts[0],direction:"in",journalNote:"주문 10"},{...amounts[1],direction:"out",journalNote:"주문 2"}];
  for(const [asc,desc,index] of [["party","partyDesc",1],["type","typeDesc",0],
    ["quantityAsc","quantity",0],["priceAsc","price",1],["note","noteDesc",1]]){
    assert.equal(findSlips(records,{order:asc})[0],records[index]);
    assert.equal(findSlips(records,{order:desc})[0],records[1-index]);
  }
  const fee={reportCharge:"수수료",quantity:1,price:11000};
  for(const order of ["price","priceAsc","quantity","quantityAsc"])
    assert.equal(findSlips([fee,...records],{order}).at(-1),fee);
  const goods=["sale","purchase","sale_return","purchase_return"].map((kind,i)=>({
    kind,sku_id:"sku",direction:i===0||i===3?"out":"in",factor:1
  }));
  for(const [direction,label,i] of [["sale","매출·반입",0],["purchase","매입·반출",1]]){
    const match=[goods[i],goods[i+2],{...goods[i+2],factor:-1}];
    const rows=[...goods,match[2],{...goods[i],cost_type:"shipping"},{...goods[i],sku_id:null}];
    assert.deepEqual(findSlips(rows,{direction}),match);
    assert.deepEqual(findSlips(rows,{direction,kind:goods[i+2].kind}),match.slice(1));
    assert.deepEqual(slipSelection(match[2],direction,match),{index:2});
    assert.equal(slipSelection(goods[1-i],direction,match).reason,"direction");
    assert.equal(slipSelection(match[2],direction,match.slice(0,1)).reason,"limit");
    assert.ok(slipPrintConditions({direction,itemTab:true},"").includes(label));
  }
  for(const [direction,label,bank] of [["in","입고","입금"],["out","출고","출금"]]){
    assert.ok(slipPrintConditions({direction},"").includes(bank));
    const item=slipPrintConditions({direction,itemTab:true},"");
    assert.ok(item.includes(label)&&!item.includes(bank));
  }
  console.log("PASS item history groups each return with its own side and sorts empty charge cells last");
  const cash={book_id:"A",quantity:1,price:10000};
  for(const order of ["note","noteDesc","priceAsc","price","quantityAsc","quantity"]){
    assert.equal(findSlips([cash,...records],{order}).at(-1),cash);
  }
  assert.equal(slipIndex({...finance,entries:finance.entries.map(e=>({...e,reason:"취소 확인"}))})[0].journalNote,"취소 확인");
  const notes=records.map((r,i)=>({...r,slip_note:i?"확인 12":"확인 2"}));
  assert.equal(findSlips(notes,{order:"note"})[0],notes[0]);
  assert.equal(findSlips(notes,{order:"noteDesc"})[0],notes[1]);
  assert.equal(findSlips(notes,{memo:"확인 12"}).length,0);
  const marked=notes.map((row,i)=>({...row,item_note:i?"B-12":"A-2"}));
  assert.deepEqual(findSlips(marked,{internalNote:" b-12 "}),[marked[1]]);
  assert.deepEqual(findSlips(marked,{internalNote:"확인 12"}),[marked[1]]);
  assert.deepEqual(findSlips(marked,{internalNote:"A-2",ref:"미등록"}),[]);
  assert.deepEqual(findSlips(marked,{order:"note"}),marked);
  assert.deepEqual(findSlips(marked,{memo:"B-12"}),[]);
  const withSlots=records.map((row,i)=>({...row,item_memos:i?["","검토 B-12","","","대상"]:["작업","","","",""]}));
  assert.deepEqual(findSlips(withSlots,{internalNote:" b-12 "}),[withSlots[1]]);
  assert.deepEqual(findSlips(withSlots,{internalNote:"대상"}),[withSlots[1]]);
  assert.deepEqual(findSlips(withSlots,{internalNote:"B-12 대상"}),[]);
  assert.deepEqual(findSlips(withSlots,{memo:"B-12"}),[]);
  assert.deepEqual(findSlips([{item_memos:["검토"]}],{internalNote:"검토"}),[]);
  console.log("PASS internal note filter includes item and slip notes separately from memo");
  console.log("PASS both sort directions on F8 results, natural note order and empty numeric cells last");
}
console.log("PASS slip filters, exact item code, amount, date, direction and reversal order");
const posted={...sale,party_id:"S1",factor:1,state:"posted",manual_stock_id:"warehouse-one"};
import {copyBlockReason,copiedChargeSummary,copySourceError,copiedCashLabel,journalCopyBook,discardedValues,discardedHistoryContext,matchDiscarded,discardedLookupMatches,discardedInPeriod,discardedDateIndex} from "../static/erp/ledger.js";
{
  const a={id:"a",name:"본사",opening_date:"2026-01-01",balance:0},b={...a,id:"b",name:"지점",profile:{book_no:"02"}};
  const books=[a,b],row={id:"entry",kind:"income",state:"posted",book_id:"a",gross:2700,price:2700};
  const db={actor:1,finance:{books}};
  const review=latest=>copySourceError({actor:1,permissions:["erp_finance_view","erp_finance_write"],
    finance:{entries:[row],books:latest}},db,row,true);
  assert.equal(review([b,{...a,balance:5000}]),"");
  const entry={...row,trade_date:"2026-12-28",quantity:1,tax:0,credit_amount:0};
  const ledger={...db,asOf:"2026-12-30T12:00:00+09:00",permissions:["erp_finance_view","erp_finance_write"],
    finance:{books,entries:[entry],activity:[{id:row.id,factor:1}],closedPeriods:[]}};
  const transfer={op:"draft",kind:"expense",date:"2026-12-30",book:b.id,price:999,request:"retry"};
  for(const origin of ["copyOrigin","favoriteOrigin"]){
    const data={...transfer,[origin]:row.id,quickEntry:origin==="favoriteOrigin"};
    const checkCopy=prepareDraftTermsCheck(ledger,data,null);
    const latest=(change={})=>({...ledger,finance:{...ledger.finance,...change}});
    assert.equal(checkCopy(latest({books:[{...a,balance:777},b]})),"");
    assert.match(checkCopy(latest({books:[a]})),/초안의 입출금/);
    assert.match(checkCopy(latest({books:[a,{...b,name:"변경"}]})),/초안의 입출금/);
    assert.match(checkCopy(latest({books:[b]})),/입출금 장부/);
    assert.match(checkCopy(latest({entries:[{...entry,bank_ref:"linked"}]})),/통장 거래/);
    for(const change of [{no_proof:true},{slip_priority:"important"},{slip_note:"정정"},{author:4},
        {slip_category:{category:"1",kind:"income",name:"변경"}}])
      assert.match(checkCopy(latest({entries:[{...entry,...change}]})),/원전표 내용/);
    const categories=[{category:"a",kind:"income",name:"주말"},{category:"b",kind:"income",name:"본사"}];
    const source={...entry,slip_category:categories[0],slip_categories:categories};
    const verify=prepareDraftTermsCheck(latest({entries:[source]}),data,null);
    assert.equal(verify(latest({entries:[structuredClone(source)]})),"");
    assert.match(verify(latest({entries:[{...source,slip_category:categories[1]}]})),/원전표 내용/);
    assert.match(verify(latest({entries:[{...source,slip_categories:[categories[0],{...categories[1],name:"지사"}]}]})),/원전표 내용/);
    assert.match(checkCopy(latest({entries:[entry,entry]})),/전표 식별자/);
    assert.match(checkCopy({...ledger,actor:2}),/사용자/);
    const saved={...entry,id:data.request,kind:data.kind,book_id:data.book,price:999,gross:999,author:1,
      quick_entry:data.quickEntry,trade_date:data.date,state:"draft",copy_origin_id:row.id};
    const retry=overrides=>checkCopy(latest({entries:[{...entry,reversal_id:"rev"},{...saved,...overrides}]}),data.request);
    assert.equal(retry({}),"");
    for(const change of [{book_id:a.id},{copy_origin_id:"other"},{author:2},{tax:1},{quick_entry:!data.quickEntry}])
      assert.match(retry(change),/취소/);
  }
  assert.equal(prepareDraftTermsCheck(ledger,transfer,null),undefined);
  console.log("PASS single and favorite cash copies recheck source and destination, retaining exact retry identity");
  for(const latest of [[b],undefined,[a,a],[{...a,name:"폐쇄"}],[{...a,opening_date:"2026-01-03"}],[{...a,balance:null}]])
    assert.match(review(latest),/입출금 장부 정보가 변경/);
  assert.equal(copiedCashLabel(books,"","a","a"),"초안 장부 · 본사");
  assert.equal(copiedCashLabel(books,"b","a","a"),"조회 장부 · 지점 · 02 / 원전표 장부 · 본사 / 초안 장부 · 본사");
  assert.equal(copiedCashLabel(books,"a","a","b"),"원전표 장부 · 본사 / 초안 장부 · 지점 · 02");
  assert.match(copiedCashLabel(books,"a","a",""),/선택 필요/);
  console.log("PASS copied cash distinguishes selected, original and draft books and checks identity separately from balances");
}
{
  for(const [kind,cost_type,label] of [["purchase","fee","수수료"],["sale","shipping","배송비"]]){
    const source={id:"C",party_id:"P",kind,cost_type,state:"posted",quantity:1,price:2900,tax:290,gross:3190};
    assert.equal(copiedChargeSummary(source),label+" · 공급가액 2,900원 · 세액 290원 · 합계 3,190원");
    assert.match(copiedChargeSummary({...source,tax:0,gross:2900}),/세액 0원/);
    for(const patch of [{sku_id:"S"},{quantity:2},{cost_type:"other"},{manual_stock_id:"W"},
        {booking_batch:"B"},{balju_order:"SO"},{target_id:"ORIGINAL"},{state:"draft"},{reversal_id:"void"}]){
      assert.equal(copiedChargeSummary({...source,...patch}),"");
      assert.equal(copyableSlip({...source,...patch},false),false);
    }
    assert.equal(copiedChargeSummary({...source,cost_type:null}),"");
    const favorites=[{row:source,slot:"1",id:"C"}];
    assert.equal(quickFavoriteRows(favorites,label,false,new Map())[0].usable,true);
    const freightSearch=(entry,q="택배비")=>quickFavoriteRows([{...favorites[0],row:entry}],q,false,new Map());
    if(cost_type==="shipping"){
      assert.deepEqual(freightSearch(source,"1번 택배비 3190"),quickFavoriteRows(favorites,label,false,new Map()));
      for(const change of [{balju_order:"SO"},{target_id:"orig"},{reversal_id:"void"},{cost_type:null,memo:"배송비"}])
        assert.deepEqual(freightSearch({...source,...change}),[]);
    }else assert.deepEqual(freightSearch(source),[]);
    assert.equal(recentPrices([source],source).length,0);
    const sku={...source,trade_date:"2026-12-29",sku_id:"S",cost_type:null};
    assert.deepEqual(recentPrices([sku,{...sku,cost_type}],sku),[sku]);
  }
  console.log("PASS copied charges preserve cost labels, exclude stock and dispatch records and never set item prices");
}
{
  const dates=["2026-12-22","2026-12-20","2026-12-23","2026-12-22"];
  assert.equal(discardedDateIndex(dates,"2026-12-21"),0);
  assert.equal(discardedDateIndex(dates,"2026-12-22"),0);
  assert.equal(discardedDateIndex(dates,"2026-12-19"),1);
  assert.equal(discardedDateIndex(dates,"2026-12-23"),2);
  assert.equal(discardedDateIndex(dates,"2026-12-24"),-1);
  assert.equal(discardedDateIndex(dates,""),-1);
  assert.equal(discardedDateIndex([],"2026-12-23"),-1);
  console.log("PASS find the earliest visible discarded trade date on or after the requested date, keeping ties in original order");
}
{
  const row={discarded_at:"2026-12-24T18:05:07Z",trade_date:"2026-12-23",reference:"DROP-008",
    serial:23,party:"동일상사",party_code:"S-023",kind:"sale",memo:"품목 <표시>",gross:11000,tax:1000,author:7,reviewer:10};
  const values=discardedValues(row);
  assert.equal(values[0],"2026-12-25 03:05:07");
  const includes=(dateBasis,day,item=row)=>discardedInPeriod(item,{dateBasis,from:day,to:day});
  assert.ok(includes("trade","2026-12-23"));
  assert.ok(!includes("discarded","2026-12-23"));
  assert.ok(includes("discarded","2026-12-25"));
  assert.ok(!includes("trade","2026-12-25"));
  assert.ok(!includes("discarded","2026-12-24"));
  assert.ok(!includes("trade","2026-12-23",{...row,discarded_at:null}));
  assert.ok(!includes("discarded","2026-12-25",{...row,trade_date:"2026-11-31"}));
  console.log("PASS discarded draft period uses the selected trade day or Korean discard day");
  const exact={...row,book_no:67,sku_code:"Lid-23",sku_name:"유리 뚜껑",memo:"23 67 S-023 Lid-23"};
  for(const [field,query,key] of [["serial","23","serial"],["book","67","book_no"],
      ["party","s-023","party_code"],["sku","LID-23","sku_code"]]){
    const found=(q,item=exact)=>discardedLookupMatches(item,{field,query:q});
    assert.ok(found(" "+query+" "));
    for(const term of ["",query.slice(1),"0"+query,query+" "+query])assert.ok(!found(term));
    for(const wrong of [null,undefined,"","other",95])assert.ok(!found(query,{...exact,[key]:wrong}));
  }
  assert.ok(!discardedLookupMatches({...exact,kind:"payment"},{field:"sku",query:"Lid-23"}));
  assert.ok(discardedLookupMatches(exact,{field:"all",query:"유리"}));
  console.log("PASS discarded draft lookup confirms exact serial, book, party and SKU before displaying any row");
  assert.equal(values[12],"미확인");
  const roles=["erp_finance_view","erp_view","erp_manage"],self={actor:7,name:"내 <계정>",permissions:roles};
  const named={...row,authorName:"과거명",reviewerName:"검증 A · 팀 7"};
  const staff=discardedValues(named,self);
  assert.deepEqual(staff.slice(10,12),["#7 · 내 <계정>","#10 · 검증 A · 팀 7"]);
  assert.ok(matchDiscarded(staff,{10:"#7",11:"10"}));
  assert.ok(matchDiscarded(staff,{10:"계정",11:"a · 팀"}));
  for(const term of ["#1","1","7","#7","010","##10","과거명"])
    assert.equal(matchDiscarded(staff,{11:term}),false);
  assert.equal(matchDiscarded(staff,{10:"과거명"}),false);
  for(const role of roles){
    const limited=discardedValues(named,{...self,permissions:roles.filter(r=>r!==role)});
    assert.deepEqual(limited.slice(10,12),["#7 · 내 <계정>","#10"]);
    assert.equal(matchDiscarded(limited,{11:"검증"}),false);
    assert.ok(matchDiscarded(limited,{11:"#10"}));
  }
  assert.deepEqual(discardedValues(named).slice(10,12),["#7","#10"]);
  assert.deepEqual(discardedValues({...named,author:10,reviewer:7},self).slice(10,12),["#10 · 과거명","#7 · 내 <계정>"]);
  assert.deepEqual(discardedValues({...row,author:1002},self).slice(10,12),["#1002","#10"]);
  assert.ok(matchDiscarded(discardedValues({...row,author:1002},self),{10:"#1,002"}));
  console.log("PASS discarded staff filters use visible names and exact IDs without exposing hidden staff");
  assert.ok(matchDiscarded(discardedValues({...row,discard_method:"single",copied:true}),{12:"선택 복사"}));
  assert.equal(discardedValues({...row,discard_method:"manual"})[12],"품목 일괄");
  assert.equal(discardedValues({...row,discard_method:"settlement"})[12],"전표 전체 수금·지급");
  assert.equal(discardedValues({...row,discard_method:"receipt"})[12],"일괄 수금");
  assert.ok(matchDiscarded(values,{0:"12-25",1:"12-23",2:"drop",4:"s-023",6:"매출",7:"<표시>",8:"11,000",9:"1000",10:"7",11:"#10"}));
  for(const [key,query] of Object.entries({1:"12-25",3:"2",4:"P-023",5:"0",7:"수정",8:"1000",9:"0",11:"1"})){
    assert.equal(matchDiscarded(values,{[key]:query}),false);
  }
  const zero=discardedValues({...row,tax:0,book:"현금",book_no:731927});
  assert.ok(matchDiscarded(zero,{5:"731927",9:"0"}));
  assert.equal(matchDiscarded(zero,{5:"731"}),false);
  assert.equal(matchDiscarded(zero,{8:","}),false);
  assert.ok(matchDiscarded(zero,{}));
  const sale={...row,id:"d",gross:3257,tax:296};
  const event={reference:sale.reference,date:sale.trade_date,serial:23,events:[{label:"초안 폐기"}]};
  const context=(r,changes={})=>discardedHistoryContext(r,"d",{...event,...changes});
  const original={id:"original",state:"posted",trade_date:"2026-02-02",reference:"V<2>",kind:"sale",reversal_id:"reversed"};
  const discardedCopy={...sale,copied:true,copy_origin_id:original.id};
  const copiedLabel=entries=>discardedHistoryContext(discardedCopy,"d",event,{entries});
  assert.match(copiedLabel([original]),/복사 원본 · 2026-02-02 · 매출 · V&lt;2&gt; · 원본 취소/);
  assert.match(copiedLabel([original,original]),/원전표 확인 필요/);
  assert.match(copiedLabel([]),/원전표 확인 필요/);
  const fresh=(copyOrigin,entry)=>discardedHistoryContext(discardedCopy,"d",{...event,copyOrigin},{entries:[entry]});
  assert.match(fresh({id:original.id,canceled:true},{...original,reversal_id:null}),/원본 취소/);
  assert.match(fresh({id:original.id,canceled:false},original),/원전표 확인 필요/);
  assert.match(fresh({id:"other",canceled:true},original),/원전표 확인 필요/);
  assert.doesNotMatch(context({...sale,copied:true}),/복사 원본/);
  console.log("PASS discarded copies show only a verified original");
  const product={...sale,sku_code:"LID",sku_name:"뚜껑 <28>",unit:"개",price:2961,quantity:1};
  for(const kind of ["sale","purchase","sale_return","purchase_return"]){
    const item={...product,kind},v=discardedValues(item);
    assert.equal(v[13],"LID · 뚜껑 <28>");
    assert.ok(matchDiscarded(v,{13:"lid",7:"표시"}));
    assert.ok(matchDiscarded(v,{13:"뚜껑",8:"3,257"}));
    assert.equal(matchDiscarded(v,{13:"뚜껑",7:"뚜껑"}),false);
    assert.match(context(item),/LID · 뚜껑 &lt;28&gt; · .*수량 1개 · 단가 .*2,961원.*세액 .*-?296원.*합계 .*-?3,257원/);
    if(kind.endsWith("_return"))assert.match(context(item),/반품 수량 1개.*data-amount="negative">-3,257원/);
  }
  for(const patch of [{price:2960},{price:0},{quantity:2},{quantity:null},{unit:""}]){
    assert.match(context({...product,...patch}),/수량·단가 확인 필요/);
    assert.doesNotMatch(context({...product,...patch}),/수량 [12]개/);
  }
  assert.doesNotMatch(context({...product,kind:"expense",tax:0}),/LID|수량|단가/);
  assert.equal(discardedValues({...product,kind:"income",tax:0})[13],"");
  assert.doesNotMatch(context(sale),/확인 필요|수량|단가/);
  console.log("PASS discarded product filter and source quantity respect historical tax and signed returns");
  const replaced={...sale,discard_method:"revision"};
  const decision={label:"초안 수정 대체",actor:row.reviewer,time:row.discarded_at};
  assert.match(context(replaced,{events:[decision]}),/합계/);
  const detail=context({...replaced,party:"동일 <거래처>",memo:"<b>폐기</b> & 확인"},{events:[decision]});
  assert.match(detail,/빠른전표 수정 대체.*거래처 · 동일 &lt;거래처&gt; · S-023.*적요 · &lt;b&gt;폐기&lt;\/b&gt; &amp; 확인/);
  assert.doesNotMatch(detail,/<b>|<거래처>/);
  const cash=context({...sale,kind:"expense",tax:0,book:"운영비",book_no:67,party:null,party_code:null,memo:"",copied:true});
  assert.match(cash,/선택 복사 초안.*장부 · 운영비 · 67.*합계/);
  assert.doesNotMatch(cash,/적요 ·|거래처 ·/);
  console.log("PASS discarded history retains the selected party or cash book, method and escaped memo");
  for(const change of [{label:"초안 폐기"},{actor:3},{time:"2026-12-24T18:05:08Z"}])
    assert.throws(()=>context(replaced,{events:[{...decision,...change}]}),/일치하지/);
  assert.throws(()=>context(replaced,{events:[decision,decision]}),/일치하지/);
  console.log("PASS discarded draft history requires one matching decision, operator and timestamp");
  assert.deepEqual(discardedValues(sale).slice(8,10),["3,257","296"]);
  assert.match(context(sale),/data-trade-tone="sale".*공급가액 .*2,961원.*세액 .*296원.*합계 .*3,257원/);
  for(const kind of ["sale_return","purchase_return"]){
    const r={...sale,kind},v=discardedValues(r);
    assert.deepEqual(v.slice(8,10),["-3,257","-296"]);
    assert.match(context(r,{events:[{label:"초안 수정 대체"}]}),/공급가액 .*-2,961원.*세액 .*-296원.*합계 .*-3,257원/);
    assert.ok(matchDiscarded(v,{8:"3257",9:"296"}));
    assert.ok(matchDiscarded(v,{8:"−3,257",9:"-296"}));
    for(const query of ["+3257","-32,57","325","--3257","-","3,257,"])
      assert.equal(matchDiscarded(v,{8:query}),false);
  }
  assert.ok(!matchDiscarded(values,{8:"-11000"}));
  for(const change of [{serial:25},{reference:"other"},{date:"2026-12-21"},{events:[{label:"장부 확정"}]}])
    assert.throws(()=>context(sale,change),/일치하지/);
  for(const change of [{gross:null},{tax:null},{tax:3257},{tax:4000},{tax:-1},{gross:1.2},{kind:"income"},{kind:"invalid"}]){
    assert.deepEqual(discardedValues({...sale,...change}).slice(8,10),["확인 필요","확인 필요"]);
    assert.doesNotMatch(context({...sale,...change}),/data-amount/);
  }
  for(const kind of ["receipt","payment","income","expense"]){
    const cash=context({...sale,kind,tax:0});
    assert.match(cash,/합계 .*3,257원/);
    assert.doesNotMatch(cash,/공급가액|세액/);
  }
  console.log("PASS discarded drafts preserve historical totals, signed return searches and verified history identity");
  console.log("PASS discarded draft filters distinguish Korean timestamps, partner roles, literal text, exact numbers and zero tax");
}
assert.equal(copyBlockReason(posted,false),"");
{
  const original={...posted,id:"favorite-source"};
  const item={id:original.sku_id,name:"팬",code:"PAN",unit:"개"};
  const db={actor:3,permissions:["erp_view"],finance:{products:[item]}};
  const check=(changes={},overrides={},products=[item])=>copySourceError({actor:3,permissions:["erp_finance_view","erp_finance_write"],
    finance:{entries:[{...original,...changes}],products},...overrides},db,original,false);
  assert.equal(check(),"");
  assert.match(check({},{},[]),/품목 정보/);
  const exempt={permissions:["erp_finance_view","erp_finance_write","erp_view"],itemProfiles:[{code:"PAN",tax_free:true}]};
  assert.match(check({},exempt),/과세 구분/);
  assert.equal(check({},{...exempt,itemProfiles:[{code:"LID",tax_free:true}]}),"");
  console.log("PASS copy rechecks the selected product tax classification without blocking unrelated changes");
  for(const field of ["name","code","unit"])assert.match(check({},{},[{...item,[field]:"changed"}]),/품목 정보/);
  console.log("PASS ledger and F9 copies require unchanged product identity and selling unit");
  assert.match(check({state:"draft"}),/확정/);
  assert.match(check({movement_id:"new"}),/물류/);
  assert.match(check({bank_ref:"new"}),/통장/);
  assert.match(check({reversal_id:"cancel"}),/취소/);
  for(const field of ["balju_order","balju_line","balju_link"])assert.match(check({[field]:"new"}),/발주모아/);
  for(const field of ["party_id","sku_id","price","memo","trade_date","manual_group","voucher_ref","voucher_line"])assert.match(check({[field]:"changed"}),/내용이 변경/);
  assert.match(check({id:"other"}),/찾지 못/);
  const linkedTwin={...original,balju_order:"S-101",balju_line:"A-1"};
  for(const entries of [[original,linkedTwin],[linkedTwin,original],[original,original]]){
    assert.match(check({},{finance:{entries,products:[item]}}),/중복/);
  }
  const other={...linkedTwin,id:"other"};
  assert.equal(check({},{finance:{entries:[other,original,other],products:[item]}}),"");
  console.log("PASS favorite copies reject duplicate selected IDs even when only one row is order-linked");
  assert.match(check({},{actor:4}),/사용자/);
  assert.match(check({},{permissions:["erp_finance_view"]}),/권한/);
  console.log("PASS direct and favorite copies validate the current actor, source, linked order and exact party before copying");
}
import {pendingProductTax,ledgerServerDay,copyServerDay,copyDateError} from "../static/erp/ledger.js";
assert.deepEqual(quickHistoryMonth("2028-02-01",ledgerServerDay("2028-02-28T15:00:00Z")),{from:"2028-02-01",to:"2028-02-29"});
console.log("PASS quick history caps month at Korean snapshot day");
{
  assert.equal(copyDateError("2026-12-31T15:00:00Z","2027-01-01"),"");
  assert.equal(copyDateError("2026-12-31T15:00:00Z","2026-12-30"),"");
  assert.match(copyDateError("2026-12-31T14:59:59Z","2027-01-01"),/2026-12-31/);
  assert.match(copyDateError(null,"2027-01-01"),/서버/);
  console.log("PASS single slip and statement copies recheck server date");
  const prior={author:5,kind:"sale",party_id:"S",state:"draft",trade_date:"2026-12-31"};
  for(const [stamp,expected] of [["2026-12-31T14:59:59Z",""],["2026-12-31T15:00:00Z",prior.trade_date]]){
    const day=ledgerServerDay(stamp);
    assert.equal(journalEntryDay({period:"1",from:prior.trade_date,to:prior.trade_date},day),expected);
    assert.equal(ledgerEntryDay(prior,"S","sale",5,[],day),expected);
  }
  console.log("PASS daily and carried manual dates turn over at Korean midnight");
  for(const kind of ["credit","settle"]){
    const day=ledgerServerDay("2026-12-31T15:00:00Z");
    assert.equal(reselectDay(kind,day,day,day),"2027-01-01");
    assert.equal(reselectDay(kind,day,"2027-01-02",day),null);
  }
  console.log("PASS F9 return and settlement reselection use the snapshot cutoff");
  const cutoff=ledgerServerDay("2026-12-31T15:00:00Z");
  assert.equal(quickDateSelection(cutoff).choice.date,"2027-01-01");
  assert.equal(quickDateSelection(cutoff,"2026-12-23").choice.date,"2026-12-23");
  console.log("PASS quick picker honors server rollover and explicit journal date");
  assert.equal(copyServerDay("2026-12-31T14:59:59Z"),"2026-12-31");
  assert.equal(copyServerDay("2026-12-31T15:00:00Z"),"2027-01-01");
  assert.equal(copyServerDay("2027-01-01T00:00:00+09:00"),"2027-01-01");
  for(const stamp of [null,"2026-02-30T01:00:00Z","2026-01-01T12:00:00","invalid"])
    assert.equal(copyServerDay(stamp),"");
  console.log("PASS selected copy uses server time at the Korean day boundary");
}
import {copyClosingConflict,copyReviewError,copyLineHTML} from "../static/erp/ledger.js";
{
  const row={id:"trade",kind:"sale",sku_id:"pan",trade_date:"2026-12-21",party_id:"s",state:"posted",
    price:2961,quantity:10,tax:2960,gross:32570,credit_amount:0,party:"<업체>",party_code:"S1"};
  const ret={...row,id:"return",target_id:row.id,kind:"sale_return",quantity:2,tax:592,gross:6514};
  const draft={...ret,id:"draft",state:"draft",quantity:8,tax:2368,gross:26056};
  const party={id:"s",name:row.party,code:row.party_code,trade_side:"sale"};
  const db={parties:[party]};
  const check=(entries,parties=db.parties,closedPeriods=[])=>{
    const all=[row,...entries];
    const activity=all.filter(r=>r.state==="posted").map(r=>({id:r.id,factor:1}));
    return copyReviewError(db,{parties,finance:{entries:all,closedPeriods,activity}},[row]);
  };
  assert.match(copyReviewError(db,{...db,finance:{entries:[row],closedPeriods:[],activity:[]}},[row]),/장부/);
  assert.equal(check([ret,draft]),"");
  const period={party:"s",side:"sale",start:"2026-12-01",end:"2026-12-21"};
  const later={...period,start:period.end,end:"2026-12-31"};
  assert.ok(copyClosingConflict([period,later],row,period.end));
  assert.ok(copyClosingConflict([period,period],{...row,cost_type:"shipping",sku_id:null},period.start));
  assert.ok(!copyClosingConflict([period,later],row,later.end));
  for(const diff of [{party:"other"},{side:"purchase"}])
    assert.ok(!copyClosingConflict([period,{...period,...diff}],row,period.end));
  assert.ok(!copyClosingConflict([period,period],{...row,kind:"income"},period.end));
  console.log("PASS selected copy isolates overlapping close dates by party and side");
  const pan={id:row.sku_id,code:"P",unit:"개",name:"팬"},other={...pan,id:"lid",code:"L"};
  const base={actor:3,permissions:["erp_finance_view","erp_finance_write"],parties:[party],
    finance:{products:[pan,other],entries:[row],closedPeriods:[],activity:[{id:row.id,factor:1}]}};
  const copy={op:"draft",kind:"sale",party:party.id,sku:other.id,qty:1,price:5000,tax:500,copyOrigin:row.id};
  const verify=prepareDraftTermsCheck(base,copy,null);
  const updated=changes=>({...base,finance:{...base.finance,...changes}});
  assert.equal(verify(base),"");
  assert.match(verify(updated({products:[pan,{...other,unit:"묶음"}]})),/단위/);
  assert.match(verify(updated({products:[other]})),/품목/);
  assert.match(verify(updated({entries:[{...row,balju_line:"order-line"}]})),/발주모아/);
  assert.match(verify(updated({entries:[{...row,movement_id:"stock"}]})),/물류/);
  assert.match(verify(updated({entries:[{...row,price:3999}]})),/원전표 내용/);
  assert.match(verify(updated({entries:[row,{...draft,quantity:11,gross:35539}]})),/반품/);
  assert.match(verify({...base,parties:[]}),/거래처/);
  assert.equal(prepareDraftTermsCheck(base,{...copy,replacesQuick:row.id},null),undefined);
  console.log("PASS single copy without retained terms allows edits and blocks stale origins, products and returns");
  assert.equal(check([ret,{...draft,reversal_id:"x"}]),"");
  assert.match(check([ret,ret]),/중복/);
  assert.match(check([ret],[{...party,code:"S2"}]),/거래처/);
  assert.match(check([ret],[{...party,trade_side:"purchase"}]),/매입/);
  assert.match(check([ret],db.parties,[{party:"s",start:"2026-02-30"}]),/마감/);
  for(const change of [{quantity:-1},{tax:590},{sku_id:"wrong"},{price:3000},{party_id:"p"},{kind:"purchase_return"}])
    assert.match(check([{...ret,...change}]),/반품/);
  assert.match(check([ret,{...draft,quantity:9,gross:29017}]),/반품/);
  assert.match(check([ret,{...draft,tax:2367,gross:26055}]),/반품/);
  console.log("PASS selected copy rechecks closing data and remaining return quantities and tax for the original party and line");
  const product={name:"<img>",code:"A&1",unit:"개"};
  const html=copyLineHTML(ret,product);
  assert.doesNotMatch(html,/<img>|<업체>/);
  assert.match(html,/수량 -2개/);
  assert.match(html,/data-amount="positive">2,961원/);
  assert.match(html,/data-amount="negative">-592원/);
  assert.match(html,/data-amount="negative">-6,514원/);
  assert.match(copyLineHTML({...ret,factor:-1},product),/data-amount="positive">6,514원/);
  assert.match(copyLineHTML({...row,factor:-1},product),/data-amount="negative">-32,570원/);
  assert.match(copyLineHTML({...row,gross:0},product),/확인 필요/);
  console.log("PASS selected copy distinguishes return, cancellation and original money without changing unit price");
}
import {copyVoucherScope,copySourceTotals,copyResultMatches,copiedDraftsMatch,copyChargeGroups,compareCopySettlement} from "../static/erp/ledger.js";
{
  const item={kind:"sale",party_id:"s",party:"같은 상호",sku_id:"sku",state:"posted",gross:11000,tax:1000};
  const freight={...item,sku_id:null,quantity:1,cost_type:"shipping",gross:3190,tax:290};
  const fee={...freight,cost_type:"fee",gross:500,tax:0};
  const rows=[item,freight,fee,{...fee,party_id:"s2"},{...freight,kind:"purchase"},
    {kind:"income",book_id:"cash",state:"posted",gross:300}];
  const groups=copyChargeGroups(rows);
  assert.deepEqual(groups.map(g=>[g.kind,g.partyId,g.gross,g.tax]),
    [["sale","s",14690n,1290n],["sale","s2",500n,0n],["purchase","s",3190n,290n]]);
  assert.deepEqual([...groups[0].parts],[["상품",{gross:11000n,tax:1000n}],
    ["배송비",{gross:3190n,tax:290n}],["수수료",{gross:500n,tax:0n}]]);
  assert.equal(copyChargeGroups([fee,{...item,sku_id:null}])[0].parts.has("품목 미지정"),true);
  for(const bad of [{booking_batch:"dispatch"},{balju_order:"O"},{movement_id:"M"},{cost_type:"unknown"},
    {state:"draft"},{quantity:2},{reversal_id:"R"}])
    assert.deepEqual(copyChargeGroups([...rows,{...freight,...bad}]),[]);
  assert.deepEqual(copyChargeGroups([item]),[]);
  const up={...item,gross:3257,tax:296},down={...item,gross:3303,tax:300};
  const changes=[roundItemGross(1,2961,296),roundItemGross(3,1001,300)];
  const postage={...freight,gross:3191};
  const split=copyChargeGroups([up,postage,{...down,party_id:"s2"},{...up,kind:"purchase"}],
    [changes[0],null,changes[1],changes[0]]);
  assert.deepEqual(split.map(g=>[g.kind,g.partyId,g.gross,g.tax,g.delta,g.changed]),
    [["sale","s",6448n,586n,3n,1],["sale","s2",3303n,300n,-3n,1],["purchase","s",3257n,296n,3n,1]]);
  const [offset]=copyChargeGroups([up,down],changes);
  assert.equal(offset.changed,2);
  assert.equal(offset.delta,0n);
  assert.equal(copyChargeGroups([up,postage,down],[changes[0],null,{error:"면세"}])[0].changed,undefined);
  assert.deepEqual(copyChargeGroups([up,{...down,balju_line:"L"}],changes),[]);
  assert.deepEqual(compareCopySettlement("6,448",6448n,3n),{error:false,message:"원본 합계 일치 · 6,448원"});
  for(const [value,source,delta,diff] of [["6451",6448n,3n,"3원 부족"],["3300",3303n,-3n,"3원 초과"]]){
    const result=compareCopySettlement(value,source,delta);
    assert.equal(result.error,true);
    assert.equal(result.message,"복사 초안과 일치 · 정산서보다 선택 원본이 "+diff);
  }
  console.log("PASS selected settlement checks keep source amounts distinct from rounded drafts by party and side");
  assert.deepEqual(copyChargeGroups(Array(51).fill(freight)),[]);
  assert.deepEqual(compareCopySettlement(" ",14690n),{error:false,message:""});
  assert.deepEqual(compareCopySettlement("14,690",14690n),{error:false,message:"합계 일치 · 14,690원"});
  assert.match(compareCopySettlement("0",14690n).message,/14,690원 초과/);
  assert.match(compareCopySettlement("15000",14690n).message,/310원 부족/);
  for(const bad of ["1.0","-1","1e3","14,69","100000000000000"])assert.equal(compareCopySettlement(bad,1n).error,true);
  assert.equal(compareCopySettlement("49,999,999,999,950",49999999999950n).error,false);
  console.log("PASS manual copy splits goods, shipping, fee and tax by party and trade direction before optional settlement checks");
}
{
  const id="a0123456-bcde-4567-89ab-0123456789ab",day="2026-12-23",prefix="CP-20261223-a0123456bc-";
  for(const result of [{saved:true,prefix},{duplicate:true,prefix}])
    assert.equal(copyResultMatches(result,id,day),true);
  for(const result of [undefined,null,{}, {prefix},{saved:true},{saved:"true",prefix},{duplicate:1,prefix},
    {duplicate:true,prefix:prefix+"01"},{saved:true,prefix:prefix.replace("23-","24-")},
    {saved:true,prefix:prefix.replace("bc-","bd-")}])
    assert.equal(copyResultMatches(result,id,day),false);
  const source={id:"old",kind:"sale",quantity:1,price:2961,tax:296,gross:3257};
  const cash={id:"cash",kind:"income",price:3257,quantity:1,tax:0,gross:3257,book_id:"a"};
  const saved={state:"draft",trade_date:day,author:1};
  const a={...source,...saved,id:"a",reference:prefix+"01",copy_origin_id:"old",tax:299,gross:3260};
  const b={...cash,...saved,id:"b",reference:prefix+"02",copy_origin_id:"cash"};
  const matches=entries=>copiedDraftsMatch(entries,prefix,day,[source,cash],[{tax:299,gross:3260},null],1);
  assert.equal(matches([b,source,a,cash]),true);
  for(const entries of [[a],[a,a],[a,b,{...a,id:"c"}],[a,{...b,reference:a.reference}]])
    assert.equal(matches(entries),false);
  for(const change of [{author:2},{trade_date:"2026-12-24"},{copy_origin_id:"cash"},{gross:3257},
      {state:"posted"},{balju_line:"1"},{movement_id:"2"},{tax:296},{quantity:2}])
    assert.equal(matches([{...a,...change},b]),false);
  console.log("PASS copied draft numbers require an acknowledgement for the same date and request");
}
{
  const line={kind:"sale",party_id:"s",state:"posted",gross:1100,tax:100};
  const cash={kind:"expense",state:"posted",book_id:"cash",gross:300};
  const rows=[line,{...line,gross:550,tax:50},cash,{...cash,kind:"income",gross:500}];
  assert.deepEqual(copySourceTotals(rows),[
    "매출 2건 · 1,650원 (공급가 1,500원 · 세액 150원)","기타 입금 1건 · 500원","기타 출금 1건 · 300원"
  ]);
  for(const bad of [{...line,balju_line:"L"},{...line,reversal_id:"R"},{...cash,bank_ref:"T"}])
    assert.deepEqual(copySourceTotals([...rows,bad]),[]);
  assert.deepEqual(copySourceTotals(Array(51).fill(line)),[]);
  console.log("PASS copy totals separate trade taxes and cash directions and omit blocked selections");
}
{
  const line={...posted,id:"A",manual_group:"g",voucher_ref:"V1",voucher_count:2};
  assert.match(copyVoucherScope([line,line])[0],/전체 2행 중 1행 선택/);
  assert.match(copyVoucherScope([line,{...line,id:"B"}])[0],/2행 선택 · 행마다 별도 초안/);
  assert.deepEqual(copyVoucherScope([{...line,factor:-1},{...line,balju_line:"ROW-1"}]),[]);
  console.log("PASS copy scope identifies partial vouchers without counting cancellations or linked orders");
}
for(const [field,reason] of Object.entries({balju_line:"발주모아",balju_link:"발주모아",movement_id:"물류",
  target_id:"원전표",bank_ref:"통장",receipt_group:"일괄 수금",credit_source_id:"반품",reversal_id:"취소"})){
  assert.ok(copyBlockReason({...posted,[field]:"linked"},false).includes(reason));
}
console.log("PASS linked slip copy refusal explains the source without showing identifiers");
assert.equal(copyableSlip(posted,false),true);
assert.equal(copyableSlip(posted,true),false);
for(const field of ["reversal_id","balju_line","balju_link","movement_id","target_id","bank_ref","receipt_group","credit_source_id"]){
  assert.equal(copyableSlip({...posted,[field]:"linked"},false),false,field);
}
for(const change of [{kind:"sale_return"},{factor:-1},{state:"draft"},{kind:"payment"}]){
  assert.equal(copyableSlip({...posted,...change},false),false);
}
const expense={state:"posted",kind:"expense",book_id:"cash"};
assert.equal(copyableSlip(expense,true),true);
assert.equal(copyableSlip({...expense,bank_ref:"BANK"},true),false);
console.log("PASS copy eligibility for posted manual vouchers and exclusions");
{
  for(const kind of ["purchase","sale"]){
    assert.equal(journalCopyBook({...posted,kind,voucher_ref:"BATCH"}),"ledger");
  }
  for(const kind of ["income","expense"])assert.equal(journalCopyBook({...expense,kind}),"cash");
  for(const field of ["balju_line","balju_link","movement_id","reversal_id","target_id","credit_source_id"]){
    assert.equal(journalCopyBook({...posted,[field]:"linked"}),"",field);
  }
  for(const row of [undefined,null,{...posted,factor:-1},{...posted,state:"draft"},{...posted,kind:"sale_return"},
    {...expense,kind:"receipt"},{...expense,bank_ref:"BANK"},{...expense,receipt_group:"PAY"}]){
    assert.equal(journalCopyBook(row),"");
  }
  console.log("PASS focused journal copy selects the original book and rejects linked, draft or reversed rows");
}
const item={...posted,quantity:10,tax:1000,unit:"개"};
const returned={...item,kind:"sale_return",quantity:2,gross:2200,tax:200};
const purchase={...item,kind:"purchase",unit:"박스",quantity:5,tax:500,gross:5500};
const items=[item,returned,purchase,{...returned,kind:"purchase_return",quantity:1,unit:"박스"},
  {...item,quantity:1,unit:"세트",tax:0,gross:3000,manual_stock_id:null},
  {...item,state:"draft"},{...item,sku_id:null},{...item,kind:"receipt"},{...item,cost_type:"shipping"}];
const summary=itemSlipTotals(items);
{
  const shared={...item,voucher_ref:"M",manual_group:"M",party_id:1};
  const second={...shared,sku_id:"LID",quantity:1,unit:"<세트>",gross:3000,tax:0};
  const view=renderItemSlipTotals([shared,second,returned,...items.slice(5)],true);
  assert.deepEqual([view.vouchers,view.count],[2,3]);
  assert.match(view.html,/기간 전체 · 품목 전표 2건 · 상세 3행/);
  assert.match(view.html,/상세행 수/);
  assert.match(view.html,/data-trade-tone="sale">매출/);
  assert.match(view.html,/data-trade-tone="return">반입/);
  assert.match(view.html,/data-label="공급가액" data-amount="negative">-2,000</);
  assert.match(view.html,/data-label="합계" data-amount="positive">11,800</);
  assert.match(view.html,/data-label="세액" data-amount="zero">0</);
  assert.match(view.html,/8 개 \/ 1 &lt;세트&gt;/);
  assert.doesNotMatch(view.html,/<세트>|data-label="거래 수량" data-amount/);
  assert.equal(renderItemSlipTotals(items.slice(5)).html,"");
  assert.equal(renderItemSlipTotals([second]).vouchers,1);
  assert.doesNotMatch(view.html,/입력창 한도/);
  const history=renderItemSlipTotals([item,returned,{...returned,state:"draft"}],false,true);
  assert.match(history.html,/확정 전표만 집계합니다.*입력창 한도/);
  assert.match(history.html,/8 개/);
  assert.equal(history.count,2);
  const undo=renderItemSlipTotals([shared,second,{...shared,factor:-1},{...second,factor:-1}]);
  assert.match(undo.html,/품목 전표 2건 · 상세 4행 · 취소 2행 포함/);
  assert.match(undo.html,/순매출 <span data-amount="zero">0원/);
  console.log("PASS item summary separates confirmed voucher events and detail rows from non-item or draft entries");
}
{
  const order={...item,reference:"123",balju_order:"123",party_id:"S",balju_line:1};
  const group=renderItemSlipTotals([order,{...order,balju_line:2},{...purchase,balju_order:"123",balju_line:1}]);
  assert.equal(group.vouchers,3);
  assert.match(group.html,/검색 결과 전체/);
  const big=renderItemSlipTotals(Array(10000).fill({...item,gross:999999999999}));
  assert.match(big.html,/data-label="합계" data-amount="positive">9,999,999,999,990,000</);
  console.log("PASS item summary preserves distinct Balju lines and high precision money");
}
{
  const q={productHistory:true,count:"custom",limit:"1234"};
  const partial=historyPrintScope(items,[item,returned,purchase],q,"");
  assert.match(partial,/자료 수 1,234건/);
  assert.match(partial,/출력분 합계\(세액 포함\) · 순매출 8,800원 · 순매입 5,500원/);
  assert.match(partial,/순매출 수량 8 개 · 공급가액 8,000원 · 세액 800원/);
  assert.match(partial,/순매입 수량 5 박스 · 공급가액 5,000원 · 세액 500원/);
  const rounded={...item,quantity:2,tax:588,gross:6510,kind:"purchase"};
  const ret={...rounded,kind:"purchase_return",quantity:1,tax:294,gross:3255};
  const subset=[rounded,ret,{...ret,factor:-1},ret,{...ret,state:"draft"}];
  assert.match(historyPrintScope(subset,subset,q,""),/순매입 3,255원\n순매입 수량 1 개 · 공급가액 2,961원 · 세액 294원/);
  assert.match(historyPrintScope(subset,[ret],q,""),/순매입 수량 -1 개 · 공급가액 -2,961원 · 세액 -294원/);
  assert.match(historyPrintScope(items,[item,items[4]],q,""),/10 개 \/ 1 세트/);
  const reversal=historyPrintScope(items,[item,{...item,factor:-1}],{...q,count:"0"},"");
  assert.match(reversal,/자료 수 모두/);
  assert.match(reversal,/순매출 0원\n순매출 수량 0 개 · 공급가액 0원 · 세액 0원/);
  assert.doesNotMatch(reversal,/순매입/);
  assert.doesNotMatch(historyPrintScope(items,[item],{count:"1"},""),/출력분 합계/);
  const picker=historyPrintScope(items,[purchase],{pickerHistory:true,count:"1",voucherParty:{side:"purchase"},
    internalNote:"메모 원문",baljuLine:"private-id"},"거래일 내림순");
  assert.match(picker,/^내부용 · .*거래내역/);
  assert.match(picker,/현재 매입처.*발주모아 번호 조건 적용.*자료 수 1건/);
  assert.match(picker,/순매입 5,500원/);
  assert.doesNotMatch(picker,/순매출|메모 원문|private-id/);
  console.log("PASS F8 printed amount uses only shown rows and separates net sales and purchases");
}
assert.equal(summary.count,5);
assert.deepEqual([...summary.sales.quantities],[["개",8n],["세트",1n]]);
assert.equal(summary.groups.get("sale_return").net,-2000n);
assert.deepEqual([summary.sales.net,summary.sales.tax,summary.sales.gross],[11000n,800n,11800n]);
assert.deepEqual([summary.purchases.net,summary.purchases.tax,summary.purchases.gross],[3000n,300n,3300n]);
const restored=itemSlipTotals([item,returned,{...returned,factor:-1}]);
assert.equal(restored.sales.quantities.get("개"),10n);
assert.equal(restored.sales.tax,1000n);
const canceled=itemSlipTotals([item,{...item,factor:-1}]);
assert.equal(canceled.sales.gross,0n);
assert.equal(canceled.sales.net,0n);
assert.equal(itemSlipTotals(Array(10000).fill({...item,gross:999999999999})).sales.gross,9999999999990000n);
console.log("PASS SKU totals, mixed units, VAT, book-only entries, returns, reversals and large totals");
const line={...item,code:"A",party_code:"S1",product:"팬",effective_on:"2026-12-01"};
const labelSku={code:"A-026",name:"팬 26cm"};
assert.ok(productPrintMatch(labelSku," a-0 ","팬 26CM".normalize("NFD")));
assert.ok(productPrintMatch(labelSku,"",""));
assert.ok(!productPrintMatch(labelSku,"28","팬"));
assert.ok(!productPrintMatch(labelSku,"026","28cm"));
console.log("PASS product print filters combine Korean names and codes");
const month={from:"2026-12-01",to:"2026-12-31"};
const records=[line,{...line,effective_on:month.to},{...line,effective_on:"2027-01-01"},
  {...line,party_code:"S2",party_id:"S2"},{...line,code:"B",sku_id:"b"},
  {...line,party_id:"P1",party_code:"P1",kind:"purchase"},
  {...line,kind:"sale_return",quantity:2,gross:2200,tax:200},
  {...line,factor:-1},{...line,state:"draft"}];
const report=itemReportGroups(records,month);
{
  const first="2024-01-02",last="2026-12-23",today="2027-01-05";
  const bounds=initial=>itemReportPeriod(initial,first,last,today);
  assert.deepEqual(bounds({party:"S1",from:"",to:""}),{from:first,to:last});
  assert.deepEqual(bounds({from:"",to:last}),{from:first,to:last});
  assert.deepEqual(bounds({from:first,to:""}),{from:first,to:last});
  assert.deepEqual(bounds({from:last,to:last}),{from:last,to:last});
  assert.deepEqual(bounds({from:today,to:""}),{from:today,to:today});
  assert.deepEqual(bounds({movement:true,to:"2023-12-31"}),{from:"2023-12-31",to:"2023-12-31"});
  assert.deepEqual(bounds({}),{from:"2027-01-01",to:today});
  assert.deepEqual(itemReportPeriod({from:"",to:""},"","",today),bounds({}));
  console.log("PASS item report preserves ledger dates and fills open bounds from posted history");
}
const byBook=historyBookSummary([{...line,party:"<업체>"},{...line,party_id:"P1",party_code:"P1",kind:"purchase"},
  {...line,kind:"sale_return"},{...line,state:"draft"},{...line,cost_type:"shipping"}],{from:month.from,count:"1"});
assert.match(byBook,/검색 전체 3행/);
assert.match(byBook,/&lt;업체&gt;/);
assert.match(byBook,/P1/);
assert.match(byBook,/-10,000/);
assert.equal(historyBookSummary([{...line,state:"draft"}],{}),"");
assert.equal(report.count,7);
assert.equal(report.lines.length,5);
assert.equal(report.sales.net,28000n);
assert.equal(report.purchases.net,10000n);
const only=itemReportGroups(records,{...month,party:"S1",sku:"p"});
assert.deepEqual(only.lines.map(r=>[r.kind,r.quantity,r.net]),[["sale",10n,10000n],["sale_return",-2n,-2000n]]);
assert.equal(only.purchases.count,0);
const daily=itemReportGroups(records,{...month,party:"S1",sku:"p",mode:"daily"});
assert.deepEqual(daily.lines.map(r=>r.day),[month.from,month.from,month.to]);
assert.equal(daily.sales.gross,only.sales.gross);
assert.equal(itemReportGroups(records,{...month,party:"missing"}).count,0);
console.log("PASS daily and period reports, party-code separation, product and dates");
const byVoucher=itemReportGroups(records,{...month,party:"S1",sku:"p",mode:"dayTransactions"});
assert.equal(byVoucher.lines.length,4);
assert.equal(byVoucher.lines.at(-1).day,month.to);
assert.equal(byVoucher.lines.find(r=>r.canceled).net,-10000n);
assert.equal(byVoucher.lines.reduce((s,r)=>s+r.gross,0n),only.sales.gross);
const exportPair=itemReportGroups([{...line,id:"same",factor:-1},{...line,id:"same",factor:1}],{...month,mode:"transactions"});
assert.deepEqual(exportPair.lines.map(r=>[r.id,r.factor]),[["same",1],["same",-1]]);
console.log("PASS item report preserves posting and reversal keys in workbook order");
const paid={...expense,id:"out",gross:1500,cash:-1500,book:"금고",factor:1};
const reversePaid={...paid,factor:-1,cash:1500};
const journal=[line,{...line,factor:-1},paid,reversePaid,{...paid,state:"draft",id:"draft"}];
const skus=new Map([["p",{code:"A",name:"팬",unit:"개"}]]);
const selection=new Set(["s:-1","out:1","draft:1"]);
const voucherRows=(vouchers,scope="period",kind="")=>journalReportRows(journal,skus,{vouchers,scope,kind},line,selection).map(r=>r.entry);
assert.deepEqual(voucherRows([]),[]);
assert.deepEqual(voucherRows(["out"]),[paid]);
assert.deepEqual(voucherRows(["in"]),[reversePaid]);
assert.deepEqual(voucherRows(["transfer"],"current"),[line]);
assert.deepEqual(voucherRows(["transfer","out"],"selected"),[journal[1],paid]);
assert.deepEqual(voucherRows(["transfer","out"],"period","in"),[]);
assert.deepEqual(voucherRows(["transfer","out","in"]),journal.slice(0,4));
console.log("PASS journal voucher combinations and scopes");
import {journalPrintCells,journalPrintCount,journalPartialNote,journalFormatKey,journalPrintFormat,journalItemFormat,journalKindTotals,checkedJournalTotals,journalCreditTotals} from "../static/erp/desktop.js";
{
  const first={id:"one",manual_group:"one",voucher_ref:"shared",voucher_count:2,kind:"sale",party_id:"P",factor:1};
  const second={...first,id:"two"};
  const pay={id:"pay",kind:"receipt",settlement_group:"pay",settlement_count:2,party_id:"P",factor:1};
  const note=(...entries)=>journalPartialNote(entries.map(entry=>({entry})));
  assert.equal(note(first,second,pay,{...pay,id:"pay2"}),"");
  const heads=new Map([[pay.id,pay]]);
  const child={entry:{...pay,id:"pay2",settlement_count:null}};
  assert.equal(journalPartialNote([child],heads),"결제 전표 1건은 일부 배정만 출력");
  const manual=[{...first,gross:3630},{...second,gross:1100}];
  const voided=manual.map(r=>({...r,factor:-1}));
  const fee={id:"fee",kind:"sale",factor:1,gross:3257,reportCharge:"택배비"};
  const returned={kind:"sale_return",factor:1,gross:550};
  const scope=(...rows)=>slipWindowDetail("trade",rows,heads).replace(/<[^>]*>/g,"");
  assert.equal(scope(fee,returned),"");
  assert.equal(scope({...fee,balju_order:"A"},{...fee,balju_order:"A"}),"");
  assert.match(scope(...manual),/전표 1건 · 상세 2행 · 매출 4,730원/);
  assert.match(scope(...manual,fee,returned),/전표 3건 · 상세 4행 · 매출 7,987원 · 반입 -550원/);
  assert.match(scope(...manual,...voided),/전표 2건 · 상세 4행 · 매출 0원/);
  assert.match(scope(voided[1]),/일부 품목만 포함 · 매출 -1,100원/);
  assert.match(scope({...child.entry,gross:2000}),/일부 배정만 포함 · 입금 2,000원/);
  assert.match(scope(...manual.map(r=>({...r,gross:Number.MAX_SAFE_INTEGER}))),/18,014,398,509,481,982원/);
  assert.match(slipWindowDetail("item",[manual[1]],heads),/일부 품목만 포함/);
  assert.doesNotMatch(slipWindowDetail("item",[manual[1]],heads),/1,100|4,730/);
  assert.match(slipPrintTitle("trade",[manual[1]],manual),/검색 2행 중 1행 출력/);
  const history=historyPrintScope(manual,[manual[1]],{voucherParty:{side:"sale"}},"");
  assert.match(history,/검색 2행 중 1행 출력/);
  for(const key of ["productHistory","pickerHistory"]){
    const recent=historyPrintScope(manual,[manual[1]],{[key]:true,count:"1"},"단가 오름순");
    assert.match(recent,/자료 수 1행 · 최근 거래 기준/);
    assert.doesNotMatch(recent,/자료 수 1건|4,730/);
  }
  assert.match(history,/출력분 · 전표 1건 · 상세 1행 · 묶음 전표 1건은 일부 품목만 포함/);
  console.log("PASS search print separates voucher events from visible lines, hidden allocations and cancellations");
  assert.equal(journalPartialNote([child,{entry:pay}],heads),"");
  for(const change of [{book_id:"other"},{party_id:"Q"},{trade_date:"other"},{kind:"payment"}]){
    assert.equal(journalPartialNote([{entry:{...child.entry,...change}}],heads),"");
  }
  assert.equal(note(second),"묶음 전표 1건은 일부 품목만 출력");
  assert.equal(note(first,first,pay),"묶음 전표 1건은 일부 품목만 출력 · 결제 전표 1건은 일부 배정만 출력");
  for(const change of [{factor:-1},{party_id:"Q"},{kind:"purchase"},{effective_on:"2026-01-07"}]){
    assert.equal(note(first,{...second,...change}),"묶음 전표 2건은 일부 품목만 출력");
  }
  assert.equal(note({...first,voucher_count:undefined},{...pay,settlement_count:null}),"");
  assert.equal(note({balju_order:"S-101",balju_line:"A-1",voucher_count:2}),"");
  assert.equal(ledgerPrintCount([first,second],heads),"전표 1건 · 상세 2행");
  assert.equal(ledgerPrintCount([second],heads),"전표 1건 · 상세 1행 · 묶음 전표 1건은 일부 품목만 출력");
  assert.equal(ledgerPrintCount([child.entry],heads),"전표 1건 · 상세 1행 · 결제 전표 1건은 일부 배정만 출력");
  assert.equal(ledgerPrintCount([pay,child.entry],heads),"전표 1건 · 상세 2행");
  assert.equal(ledgerPrintCount([second,child.entry],heads),
    "전표 2건 · 상세 2행 · 묶음 전표 1건은 일부 품목만 출력 · 결제 전표 1건은 일부 배정만 출력");
  assert.equal(ledgerPrintCount([first,second,{...second,factor:-1}],heads),
    "전표 2건 · 상세 3행 · 묶음 전표 1건은 일부 품목만 출력");
  assert.equal(ledgerPrintCount(["A","B"].map(balju_line=>({balju_order:"SO-1",balju_line})),heads),
    "전표 2건 · 상세 2행");
  console.log("PASS ledger preview counts only visible rows and flags partial manual and settlement vouchers");
  console.log("PASS print scope distinguishes filtered voucher lines and allocations without grouping order references");
}
{
  const headers=["날짜","전표번호","구분","적요","입금액","출금액","잔액"];
  const cells=journalPrintCells(headers,["2026-12-23","00100","입금","<검산> 2,000원","1,000","","-2,000"],"receipt");
  assert.match(cells,/data-trade-tone="income">입금/);
  assert.match(journalPrintCells(["비고"],["350원 · 장부 차감"],"sale_credit"),/data-amount="positive">350원/);
  assert.doesNotMatch(journalPrintCells(["비고"],["배송료 350원"],"sale"),/data-amount/);
  assert.match(cells,/data-label="전표번호">00100</);
  assert.match(cells,/data-label="적요">&lt;검산&gt; 2,000원</);
  assert.match(cells,/data-label="입금액" data-amount="positive">1,000</);
  assert.match(cells,/data-label="출금액"><\/td>/);
  assert.match(cells,/data-label="잔액" data-amount="negative">-2,000</);
  assert.equal(cells.match(/data-amount=/g).length,2);
  for(const label of ["입고입금액","출고출금액","입금·매입액","출금·매출액","장부 차감액","단가","공급가액","세액","합계"])
    assert.match(journalPrintCells([label],["0"],"sale"),/data-amount="zero">0</);
  const group={kind:"sale",manual_group:"m",voucher_ref:"00100",factor:1};
  assert.equal(journalPrintCount([{entry:group},{entry:{...group}},{entry:{...group,factor:-1}}]),"전표 2건 · 상세 3행");
  assert.equal(journalPrintCount([{entry:{balju_order:"A"}},{entry:{balju_order:"A"}}]),"2건");
  console.log("PASS cash and journal print columns preserve codes, empty amounts and grouped counts");
}
{
  const detail={entry:{price:1200},sku:{code:"A<2",name:"<img> 500원",unit:"개"},detail:{quantity:-2,net:-2400n,tax:-240n}};
  const markup=journalPrintCells(["구분","적요","순수량"],["반입","<b> 99원","-2"],"sale_return",detail);
  assert.match(markup,/data-trade-tone="return">반입/);
  assert.match(markup,/&lt;b&gt; 99원 · A&lt;2 · &lt;img&gt; 500원/);
  assert.match(markup,/data-label="순수량">-2</);
  assert.equal(markup.match(/data-amount="negative"/g).length,2);
  assert.equal(markup.match(/data-amount="positive"/g).length,1);
  assert.doesNotMatch(markup,/<img>|<b>/);
  console.log("PASS inline item details escape labels and tone only immutable amount fields");
}
{
  const row=(kind,gross,factor=1)=>({entry:{kind,gross,factor}});
  const data=[row("income",2000),row("receipt",500),row("purchase_refund",750),
    row("expense",25),row("payment",270),row("sale_refund",100),row("payment",270,-1),
    row("sale",1000),row("sale",1000,-1),row("sale",125),row("sale_return",50),
    row("purchase",3000),row("purchase_return",20),row("purchase_return",20,-1),
    row("sale_credit",2500),row("purchase_credit",1700)];
  assert.deepEqual(journalKindTotals(data),
    {income:3250n,purchase:3000n,sale_return:50n,expense:125n,sale:125n,purchase_return:0n});
  assert.equal(journalKindTotals([row("sale_return",77,-1)]).sale_return,-77n);
  assert.equal(checkedJournalTotals(data.map(r=>r.entry)),
    "입금 3,250원　매입 3,000원　반입 50원　출금 125원　매출 125원　반출 0원　매출 차감 2,500원　매입 차감 1,700원");
  assert.equal(checkedJournalTotals([row("sale",100,-1).entry]),"매출 -100원");
  assert.equal(checkedJournalTotals([]),"");
  assert.equal(journalCreditTotals(data.map(r=>r.entry)),"매출 차감 2,500원　매입 차감 1,700원");
  assert.equal(journalCreditTotals([row("sale_refund",140).entry]),"");
  assert.equal(journalCreditTotals([row("purchase_credit",350,-1).entry]),"매입 차감 -350원");
  const emptyMovements="입금 0원　매입 0원　반입 0원　출금 0원　매출 0원　반출 0원";
  assert.equal(checkedJournalTotals([],true),emptyMovements);
  assert.equal(checkedJournalTotals([row("purchase_credit",350).entry,row("sale_credit",150).entry,
    row("sale_credit",150,-1).entry],true),emptyMovements+"　매출 차감 0원　매입 차감 350원");
  assert.equal(journalFormatKey(1,{}),"erp.journal.format.v1.1");
  assert.equal(journalFormatKey(1,{currentOnly:true}),"erp.journal.current.v1.1");
  assert.equal(journalFormatKey(1,{settlement:true}),"erp.journal.settlement.v1.1");
  assert.notEqual(journalFormatKey(2,{settlement:true}),journalFormatKey(1,{settlement:true}));
  for(const opts of [{cash:true},{manual:true}])assert.equal(journalFormatKey(1,opts),null);
  console.log("PASS journal export layout per user and settlement view");
  assert.equal(journalPrintFormat({layout:"compact",balanceDate:"end"}).layout,"list");
  console.log("PASS compact journal keeps returns and cash separate, reverses original totals and ignores credit carryovers");
}
{
  const chosen={order:"sku",total:false,scope:"current",itemSides:["sale"],reference:"hidden"};
  assert.deepEqual(journalItemFormat(chosen,true),{order:"sku",total:false});
  assert.deepEqual(journalItemFormat(chosen,false),{order:"sku"});
  for(const bad of [null,{},false,{order:"partyName",total:"false"}])
    assert.deepEqual(journalItemFormat(bad,true),{order:"",total:true});
  console.log("PASS daily and period item order preferences never include selected slips, party data or filters");
}
{
  const flagged=[{...line,no_proof:true},{...line,no_proof:true,factor:-1},paid,{...reversePaid,no_proof:false}];
  const filtered=(options,cash)=>journalReportRows(flagged,skus,options,line,selection,cash).map(r=>r.entry);
  assert.deepEqual(filtered({}),flagged);
  assert.deepEqual(filtered({excludeNoProof:"on"}),flagged.slice(2));
  assert.deepEqual(filtered({excludeNoProof:true,scope:"selected"}),[paid]);
  assert.deepEqual(filtered({excludeNoProof:true,scope:"current"}),[]);
  assert.deepEqual(filtered({excludeNoProof:true,itemSides:["sale"]}),flagged.slice(0,2));
  const cashRow={...paid,no_proof:true,book_id:"book"};
  const cashProofRows=[cashRow,{...cashRow,no_proof:false},{...cashRow,no_proof:null}];
  const cashPrint=options=>journalReportRows(cashProofRows,skus,options,null,selection,true).map(row=>row.entry);
  assert.deepEqual(cashPrint({cashProof:"exclude"}),cashProofRows.slice(1));
  assert.deepEqual(cashPrint({cashProof:""}),cashProofRows);
  assert.equal(journalReportRows([cashRow],skus,{excludeNoProof:true},null,selection,true).length,1);
  assert.deepEqual(journalPrintFormat({layout:"single",detail:false,excludeNoProof:true,scope:"selected"}),
    {layout:"single",detail:false});
  for(const bad of [null,{},true,{layout:"items",detail:"false"}])
    assert.deepEqual(journalPrintFormat(bad),{layout:"list",detail:true});
  console.log("PASS journal remembers layout and detail only, optional proof flag excludes both posting and reversal");
}
const journalItems=(...itemSides)=>journalReportRows([...journal,
  {...line,kind:"sale_return"},{...line,kind:"purchase_return",factor:-1},
  {...line,kind:"purchase"},{...line,cost_type:"shipping"},{...line,sku_id:"missing"}],
  skus,{itemSides},line,selection).map(r=>r.detail.net);
assert.deepEqual(journalItems(),[]);
assert.deepEqual(journalItems("sale"),[10000n,-10000n,-10000n]);
assert.deepEqual(journalItems("purchase"),[10000n,10000n]);
assert.deepEqual(journalItems("sale","purchase"),[10000n,-10000n,-10000n,10000n,10000n]);
console.log("PASS journal item report sides, missing products, returns, charges and reversals");
const checked=journalReportRows(journal,skus,{scope:"selected"},line,selection);
assert.equal(checked.length,2);
assert.equal(checked[0].outgoing,-11000n);
assert.equal(checked[0].detail.quantity,-10n);
assert.equal(checked[1].outgoing,1500n);
assert.equal(journalReportRows(journal,skus,{scope:"current"},line,selection).length,1);
assert.equal(journalReportRows(journal,skus,{scope:"selected"},line,new Set()).length,0);
const cashIn=journalReportRows(journal,skus,{kind:"in"},null,selection,true);
assert.equal(cashIn.length,1);
assert.equal(cashIn[0].incoming,1500n);
assert.equal(cashIn[0].entry.factor,-1);
console.log("PASS journal print selection, same-ID reversal, draft exclusion, cash direction");
{
  const products=new Map([["a",{code:"A2",category:10,brand:"다"}],["b",{code:"A10",category:2,brand:"나"}],
    ["c",{code:"A3",category:2,brand:"다"}]]);
  const sample=["d","a","b","c"].map(sku_id=>({...line,sku_id}));
  const ordered=order=>journalReportRows(sample,products,{order}).map(r=>r.entry.sku_id);
  assert.deepEqual(ordered("category"),["c","b","a","d"]);
  assert.deepEqual(ordered("brand"),["b","a","c","d"]);
  assert.deepEqual(ordered(""),["d","a","b","c"]);
  console.log("PASS journal group and brand ordering, numeric SKU tie-break, missing profiles last");
  products.get("a").itemType="제품";
  products.get("b").itemType=products.get("c").itemType="부품";
  assert.deepEqual(ordered("itemType"),["c","b","a","d"]);
  console.log("PASS journal item type ordering independent of brand and category");
}
const due={...item,remaining:6200};
{
  assert.equal(averageUnitPrice(1n,8n),"0.13");
  assert.equal(averageUnitPrice(-100n,-3n),"33.33");
  assert.equal(averageUnitPrice(12n,0n),"—");
  const a={...item,party_id:"a",quantity:1,gross:1100,tax:100,effective_on:"2026-01-01"};
  const b={...a,quantity:2,gross:4400,tax:400,effective_on:"2026-01-02"};
  const summary=mode=>itemReportGroups([b,a],{mode,average:true}).lines.map(r=>r.average);
  assert.deepEqual(summary("period"),["1,666.67"]);
  assert.deepEqual(summary("daily"),["1,000","2,000"]);
  assert.deepEqual(summary("transactions"),["1,666.67","1,666.67"]);
  assert.deepEqual(summary("dayTransactions"),["1,000","2,000"]);
  assert.equal(itemReportGroups([a,{...a,factor:-1}],{average:true}).lines[0].average,"—");
  console.log("PASS weighted unit prices by day and period, two decimals and zero quantity");
}
{
  for(const [value,tone] of [["1,666.67","positive"],["0.01","positive"],["-0.01","negative"],["0","zero"]]){
    const html=journalPrintCells(["평균단가","전표번호"],[value,value],"sale");
    assert.ok(html.includes('data-amount="'+tone+'">'+value+'</td>'));
    assert.equal(html.match(/data-amount=/g).length,1);
  }
  assert.doesNotMatch(journalPrintCells(["평균단가"],["—"],"sale"),/data-amount/);
  const common={...line,manual_group:"head",voucher_ref:"M1",voucher_count:2};
  const first={...common,id:"head",voucher_line:1,reference:"M1"};
  const second={...common,id:"row2",voucher_line:2,reference:"M1-02",sku_id:"b"};
  const rows=[first,second,...[first,second].map(r=>({...r,factor:-1,effective_on:month.to}))];
  for(const mode of ["daily","period","transactions","dayTransactions"]){
    const report=itemReportGroups(rows,{...month,mode,average:true});
    assert.equal(report.count,4);
    assert.equal(report.vouchers,2);
    assert.equal(report.reversals,2);
    assert.equal(report.sales.gross,0n);
    if(mode==="transactions"){
      const row=report.lines.find(r=>r.id==="row2");
      assert.equal(row.reference,"M1-02");
      assert.equal(row.printedReference,"M1 · 2/2 · M1-02");
      assert.equal(row.average,"—");
    }
  }
  console.log("PASS item previews keep fractional prices, neutral empty averages and explicit posting identities");
}
const lines=[due,returned];
{
  const sheet={party:"테스트",subtotal:4000n,tax:400n,rows:[["","","","팬 28cm"]]};
  const r={sale:{reference:"S1",party_code:"B-1",remaining:0},sheet};
  assert.ok(registerColumnMatch(r,{number:"s1",description:"28CM",buyer:"b-1",amount:"4,000",vat:"400",due:"0"}));
  for(const fields of [{amount:"400"},{vat:"0"},{due:"400"},{number:"S2"},{buyer:"A-1"},{description:"26cm"}]){
    assert.ok(!registerColumnMatch(r,fields));
  }
  assert.ok(!registerColumnMatch({...r,sale:{...r.sale,remaining:null}},{due:"0"}));
  console.log("PASS statement register column searches, exact amounts and missing balances");
}
assert.deepEqual(statementOptions(due,lines,[],false),{bill:6200,logistics:8});
assert.deepEqual(statementOptions(due,lines,[],true),{});
assert.deepEqual(statementOptions({...due,reversal_id:"c"},lines,[],false),{});
assert.equal(statementOptions({...due,remaining:0},lines,[],false).bill,null);
assert.equal(statementOptions({...due,remaining:11000},lines,[],false).bill,null);
assert.equal(statementOptions({...due,cost_type:"shipping"},lines,[],false).logistics,null);
assert.deepEqual(statementOptions(due,lines,[{target_id:due.id,state:"draft"}],false),{bill:null,logistics:null});
{
  const choices={statement:{sets:2,which:"both"},bill:{sets:1,which:"buyer"},
    dispatch:{sets:3,which:"seller"},receipt:{sets:1,which:"buyer"}};
  const live=statementOptions(due,lines,[],false);
  const forms=printForms(live,choices,false,true);
  assert.deepEqual(forms.map(f=>[f.doc,f.amounts,f.total]),[
    ["statement",false,true],["bill",true,true],["dispatch",false,false],["receipt",false,false]]);
  assert.equal(forms.reduce((n,f)=>n+f.sets*(f.which==="both"?2:1),0),9);
  assert.deepEqual(printForms({},choices,true,true).map(f=>f.doc),["statement"]);
  assert.deepEqual(printForms(live,{dispatch:{sets:0,which:"seller"},receipt:{sets:6,which:"buyer"},
    bill:{sets:1,which:"other"}},true,true),[]);
  console.log("PASS multiple statement forms, per-form quantities, permitted forms and amount isolation");
}
{
  const custom={sets:2,which:"both",title:"  창고 확인서  "};
  const render=(title=custom.title,options={logistics:4})=>printForms(options,{custom:{...custom,title}},true,true);
  assert.deepEqual(render(),[{doc:"custom",title:"창고 확인서",sets:2,which:"both",amounts:false,total:false}]);
  assert.equal(render("  ")[0].title,"사용자정의");
  assert.equal(render("A".repeat(41))[0].title.length,40);
  assert.deepEqual(render("보류",{}),[]);
  assert.deepEqual(printForms({logistics:4},{custom:{...custom,sets:0}},false,false),[]);
  console.log("PASS multi-print custom titles, blank fallback, per-form counts and no price columns");
}
console.log("PASS statement options for outstanding, settled, reversed, archived, pending and fees");
{
  const sale={...due,id:"sale-id",party_id:"S",remaining:0};
  const paid={kind:"receipt",state:"posted",target_id:sale.id,party_id:"S",book_id:"book",
    gross:3000,price_order:5,trade_date:"2026-01-15",reference:"R2",receipt_group:"group",bank_ref:"hidden"};
  const entries=[paid,{...paid,gross:5800,price_order:1,reference:"R1",receipt_group:null},
    ...[{target_id:"other"},{party_id:"P"},{kind:"sale_credit"},{kind:"sale_return"},
      {reversal_id:"reverse"},{kind:"income"},{book_id:null},{gross:-1}].map(p=>({...paid,...p}))];
  const options=statementOptions(sale,lines,entries,false);
  assert.deepEqual(options.balance,{received:8800n,remaining:0});
  assert.deepEqual(statementOptions({...sale,remaining:5800},lines,[paid],false).balance,
    {received:3000n,remaining:5800});
  for(const invalid of [statementOptions(sale,lines,[paid],false),statementOptions(sale,lines,entries,true),
    statementOptions(sale,lines,[...entries,{...paid,state:"draft"}],false),
    statementOptions({...sale,remaining:-1},lines,entries,false)])assert.equal(invalid.balance,undefined);
  const delivery={delivery:{sets:1,which:"buyer"}};
  assert.deepEqual(printForms(options,delivery,true,true),[{doc:"delivery",sets:1,which:"buyer",amounts:false,total:false}]);
  assert.deepEqual(printForms({},delivery,true,true),[]);
  console.log("PASS reconciled statement payments and amount-free delivery form");
  assert.deepEqual(options.payments,[["2026-01-15","R1","수금",5800],["2026-01-15","R2","일괄 수금 배정",3000]]);
  const choice={paymentProof:{which:"both",sets:2}};
  assert.deepEqual(printForms(options,choice,false,false),[{doc:"paymentProof",sets:2,which:"both",amounts:true,total:true}]);
  for(const hidden of [statementOptions(sale,lines,entries,true),statementOptions({...sale,reversal_id:"r"},lines,entries,false),
    statementOptions(sale,lines,[...entries,{...paid,state:"draft"}],false),statementOptions(sale,lines,[],false)])
    assert.deepEqual(printForms(hidden,choice,true,true),[]);
  console.log("PASS payment proof includes only confirmed linked receipts, without unrelated allocations or bank metadata");
  const db={permissions:["erp_finance_write"]},row={id:"paid",factor:1};
  const index=new Map([[sale.id,sale],[row.id,paid]]);
  assert.equal(typeof journalReceipt(db,row,index),"function");
  assert.equal(journalReceipt({permissions:[]},row,index),undefined);
  assert.equal(journalReceipt(db,{...row,factor:-1},index),undefined);
  index.set(row.id,{...paid,reversal_id:"cancel"});
  assert.equal(journalReceipt(db,row,index),undefined);
  console.log("PASS journal payment slip requires an active receipt and print access");
  const whole={...sale,manual_group:sale.id,voucher_ref:"R",voucher_line:"1"};
  const second={...whole,id:"other",voucher_line:"2"};
  const first={...paid,id:"r1",serial:1,settlement_group:"r1",settlement_count:2,receipt_group:null,bank_ref:null};
  const last={...first,id:"r2",serial:2,target_id:second.id,settlement_count:null};
  const receipt=overrides=>journalReceipt(db,{id:last.id,factor:1},
    new Map([whole,second,{...first,...overrides},last].map(r=>[r.id,r])));
  assert.equal(typeof receipt({}),"function");
  for(const bad of [{party_id:"wrong"},{book_id:"other"},{reversal_id:"undo"},{state:"draft"},
    {target_id:"unknown"},{settlement_group:"different"},{target_id:second.id},
    {settlement_count:null},{settlement_count:3},{settlement_count:1}])assert.equal(receipt(bad),undefined);
  const firstOnly=entries=>journalReceipt(db,{id:first.id,factor:1},new Map(entries.map(r=>[r.id,r])));
  assert.equal(firstOnly([whole,first]),undefined);
  const planned={...sale,payment_plan:true},single={...first,settlement_count:1};
  assert.equal(typeof firstOnly([planned,single]),"function");
  assert.equal(firstOnly([planned,single,last]),undefined);
  assert.equal(firstOnly([planned,{...single,settlement_group:"missing"}]),undefined);
  console.log("PASS whole voucher receipt rejects missing, mixed or reversed allocations");
}

import {hasReturnSource,sameRecoverySource} from "../static/erp/ledger.js";
{
  const prior={action_id:"R1",line_ref:"L1",party_id:"P",sku_id:"I",reservation_id:"O",moved_on:"2026-12-26",quantity:3,free:3};
  assert.ok(sameRecoverySource(prior,{...prior,free:1}));
  for(const patch of [{action_id:"R2"},{line_ref:"L2"},{sku_id:"J"},{party_id:"Q"},{reservation_id:"B"},
    {quantity:4},{moved_on:"2026-12-27"},{free:0}])assert.equal(sameRecoverySource(prior,{...prior,...patch}),false);
  assert.equal(sameRecoverySource(prior,undefined),false);
  console.log("PASS another recovery from the same shipment cannot replace the selected return");
}
{
  const sale={id:"S",kind:"sale",state:"posted",party_id:"P",quantity:3};
  const held={kind:"sale_return",target_id:"S",state:"draft",quantity:3,tax:0};
  const can=(entries,fulfilment)=>hasReturnSource({finance:{entries},fulfilment},"sale_return","P");
  assert.equal(can([sale,held,{...sale,id:"X",party_id:"Q"}]),false);
  assert.equal(can([sale,{...held,quantity:2}]),true);
  assert.equal(can([sale,{...held,reversal_id:"U"}]),true);
  assert.equal(can([{...sale,reversal_id:"U"}]),false);
  assert.equal(can([{...sale,kind:"purchase"}]),false);
  assert.equal(can([{...sale,movement_id:"missing"}],[]),false);
  for(const kind of ["sale","purchase"]){
    const source={...sale,kind},cancelled={...source,reversal_id:"U"};
    const available=entries=>hasReturnSource({finance:{entries}},kind+"_return","P");
    assert.equal(available([source]),true);
    assert.equal(available([cancelled]),false);
    assert.equal(available([cancelled,{...source,id:"other"}]),true);
    assert.equal(sameVoucherSource(source,cancelled),false);
  }
  console.log("PASS a reversed original cannot be restored even when another return source remains");
}
import {previousScopeLabel,changedScopeLabel,retainedPriceReminder} from "../static/erp/ledger.js";
{
  const db={parties:[{id:"p",name:"동명",code:"P1"},{id:"s",name:"동명",code:"S1"}],
    finance:{products:[{id:"a",name:"팬",code:"PAN"},{id:"b",name:"뚜껑",code:"LID"}]}};
  const purchase=JSON.stringify(["p","purchase","a",""]);
  assert.equal(previousScopeLabel(db,purchase),"매입 · 동명 · P1 · PAN · 팬");
  assert.equal(previousScopeLabel(db,purchase,true),"매입 · P1 · PAN");
  assert.equal(previousScopeLabel(db,JSON.stringify(["s","sale","b",""]),true),"매출 · S1 · LID");
  assert.equal(previousScopeLabel(db,JSON.stringify(["p","purchase","",""]),true),"매입 · P1");
  assert.equal(previousScopeLabel(db,JSON.stringify(["p","purchase","","shipping"])),"매입 · 동명 · P1 · 배송비");
  assert.equal(previousScopeLabel(db,JSON.stringify(["s","sale","b","fee"]),true),"매출 · S1 · 수수료");
  const sale=JSON.stringify(["s","sale","b",""]);
  const retained={scope:purchase,price:"12500"};
  const priceNote=retainedPriceReminder(db,retained,sale);
  assert.match(priceNote,/단가 12,500원.*P1.*현재 매출 · S1/);
  assert.doesNotMatch(priceNote,/세액/);
  assert.match(retainedPriceReminder(db,retained,JSON.stringify(["s","sale","","shipping"])),/공급가액 12,500원/);
  const line={qty:"2",price:"100",tax:"20"};
  assert.match(manualTaxReminder({...line,taxBasis:{...line,scopeChanged:true,scope:purchase}},db,sale),
    /이전 매입 · P1 · PAN → 현재 매출 · S1 · LID/);
  assert.equal(changedScopeLabel(db,purchase,sale),"매입 · 동명 · P1 · PAN · 팬 → 현재 매출 · S1 · LID");
  assert.equal(changedScopeLabel(db,sale,purchase,true),"매출 · S1 · LID → 현재 매입 · P1 · PAN");
  assert.equal(changedScopeLabel(db,purchase,JSON.stringify(["","sale","","shipping"]),true),
    "매입 · P1 · PAN → 현재 매출 · 배송비 · 거래처 미선택");
  console.log("PASS voucher review identifies the previous side and codes without internal IDs");
}
