import assert from "node:assert/strict";
import {slipIndex,findSlips} from "../static/erp/desktop.js";
const sale={id:"s",kind:"sale",party:"검증 업체",party_code:"S-01",reference:"TEST-01",memo:"주문 확인",gross:11000,sku_id:"p"};
const finance={
  entries:[sale,{...sale,id:"r",kind:"sale_return",gross:2200,reference:"TEST-02"},
    {...sale,id:"d",state:"draft"}],
  products:[{id:"p",code:"A-01",name:"팬",unit:"개"}],
  activity:[{id:"r",factor:-1,effective_on:"2026-12-23"},{id:"r",factor:1,effective_on:"2026-12-22"},
    {id:"s",factor:1,effective_on:"2026-12-21"}]
};
const data=slipIndex(finance);
assert.equal(data.length,3);
assert.equal(findSlips(data,{ref:"test",amount:"11,000",book:"S-01",memo:"주문",product:"팬",code:"a-01",account:"매출"})[0].id,"s");
assert.equal(findSlips(data,{code:"A-0"}).length,0);
assert.equal(findSlips(data,{direction:"out"}).length,1);
assert.deepEqual(findSlips(data,{direction:"in",from:"2026-12-22",order:"first"}).map(r=>r.amount),[-2200,2200]);
assert.equal(findSlips(data,{kind:"sale_return",to:"2026-12-22"}).length,1);
assert.equal(data[0].factor,-1);
const amounts=[{quantity:2,price:3400,party:"하나"},{quantity:9,price:1500,party:"가온"}];
assert.equal(findSlips(amounts,{order:"party"})[0].party,"가온");
assert.equal(findSlips(amounts,{order:"quantity"})[0].quantity,9);
assert.equal(findSlips(amounts,{order:"price"})[0].price,3400);
console.log("PASS slip filters, exact item code, amount, date, direction and reversal order");
