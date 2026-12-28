import assert from "node:assert/strict";
import {amountHTML,amountTone,highlightWon,markAmount} from "../static/erp/amounts.js";

assert.equal(amountHTML(12345678901234567891n,true),'<span data-amount="positive">12,345,678,901,234,567,891원</span>');
assert.equal(amountHTML("−1,200원"),'<span data-amount="negative">-1,200원</span>');
assert.equal(amountHTML(-7),'<span data-amount="negative">-7</span>');
assert.equal(amountHTML("+7000원"),'<span data-amount="positive">+7,000원</span>');
assert.equal(amountHTML("-0원"),'<span data-amount="zero">0원</span>');
assert.equal(amountHTML(0),'<span data-amount="zero">0</span>');
for(const raw of [null,undefined,"","—","P-12","1,0","<b>5</b>","2024-01-01","5%"]){
  assert.equal(amountTone(raw),"");assert.equal(amountHTML(raw),"");
}
const field={dataset:{}};
markAmount(field,-5);
assert.equal(field.dataset.amount,"negative");
markAmount(field,0);
assert.equal(field.dataset.amount,"zero");
markAmount(field,null);
assert.equal(field.dataset.amount,undefined);
assert.equal(highlightWon("2024-01-01 확정 · 미지급 7,700원 → 0원 (−7,700원)"),
  '2024-01-01 확정 · 미지급 <span data-amount="positive">7,700원</span> → <span data-amount="zero">0원</span> (<span data-amount="negative">-7,700원</span>)');
console.log("PASS signed integer amounts, grouped digits, zero vs missing, change and reset");
