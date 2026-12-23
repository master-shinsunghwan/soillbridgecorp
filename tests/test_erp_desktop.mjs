import assert from "node:assert/strict";
import {journalRow, matchesColumns, columnRow, setPeriod} from "../static/erp/desktop.js";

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
