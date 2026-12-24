import assert from "node:assert/strict";
import {journalRow, journalSides, orderDayRows, matchesColumns, columnRow, setPeriod} from "../static/erp/desktop.js";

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
const values=journalRow({...base,kind:"sale"});
assert.ok(matchesColumns(values,{1:"거래처",2:"매출",7:"132000"}));
assert.ok(!matchesColumns(values,{1:"거래처",2:"매입"}));
assert.ok(!columnRow(["품목"],{0:'"><script>'}).includes("<script>"));
const state={query:"지난 검색",filters:{1:"test"}};
setPeriod(state,"0");
assert.match(state.from,/^\d{4}-\d{2}-\d{2}$/);
assert.equal(state.from,state.to);
setPeriod(state,"2");
assert.deepEqual([state.from,state.to,state.query,state.filters],["","","",{}]);
console.log("PASS journal directions, reversals, column filters, escaping and periods");
