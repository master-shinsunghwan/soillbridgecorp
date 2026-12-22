import assert from "node:assert/strict";
import {parseBank,matchBank,openTrades} from "../static/erp/bank.js";

const head="거래일\t거래번호\t거래처\t입금\t출금\r\n";
const line="2026-02-02\tabc-123\t다온유통\t10,000\t";
const parse=s=>parseBank(head+s,"2026-02-28");
const rows=parse(line+"\n2026-02-03\tout-01\tC01\t0\t5000");
assert.equal(rows[0].ref,"ABC-123");
assert.equal(rows[1].kind,"payment");
for(const bad of [line+"1",line.replace("10,000","0"),line.replace("10,000","10,00"),
  line.replace("02-02","02-30"),line.replace("02-02","03-01"),line.replace("abc-123","=A1"),
  line.replace("10,000","-80"),line.replace("10,000","1000000000000"),"1\t2",Array(501).fill(line).join("\n")])
  assert.throws(()=>parse(bad));

const book={id:"b",opening_date:"2026-02-01"};
const party={id:"p",code:"C01",name:"다온유통"};
const sale={id:"s",kind:"sale",state:"posted",party_id:"p",remaining:10000,reference:"S",trade_date:"2026-02-01"};
const purchase={...sale,id:"p1",kind:"purchase",remaining:12000,reference:"P"};
const db={asOf:"2026-02-28",finance:{entries:[sale,purchase]},parties:[party]};
const check=(items=rows)=>matchBank(items,db,book);
assert.equal(check()[0].recommended.id,"s");
assert.equal(check()[1].status,"일부 배정");
assert.equal(check()[1].candidates[0].id,"p1");
assert.ok(check([rows[0],rows[0]]).every(r=>!r.candidates));
assert.ok(check([rows[0],{...rows[0],ref:"NEW"}]).every(r=>!r.recommended&&r.candidates.length===1));
db.parties.push({...party,id:"d",code:"C02"});
assert.match(check()[0].status,/동명/);
assert.equal(check()[1].candidates.length,1);
db.parties.pop();
const entries=db.finance.entries;
entries.push({...sale,id:"s2",reference:"S2"});
assert.equal(check()[0].recommended,null);
entries.pop();
entries.push({id:"r",kind:"receipt",target_id:"s",state:"draft",party_id:"p",gross:10000,
  book_id:"b",trade_date:"2026-02-02",reference:"M"});
assert.equal(openTrades(entries,db.asOf)[0].age,27);
assert.equal(openTrades(entries,db.asOf).find(e=>e.id==="s").free,0n);
assert.match(check()[0].status,/수기/);
entries[2].bank_ref="ABC-123";
assert.equal(check()[0].saved,true);
assert.match(check([{...rows[0],amount:50}])[0].status,/다름/);
entries[2].state="posted";
entries[2].reversal_id="t";
assert.equal(check()[0].recommended.id,"s");
assert.equal(check([{...rows[0],amount:10001}])[0].candidates,undefined);
assert.equal(check([{...rows[0],date:"2026-01-30"}])[0].candidates,undefined);
console.log("PASS bank input, exact, partial, duplicate, ambiguous, drafts, reversal and age");
