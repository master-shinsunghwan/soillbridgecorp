import assert from "node:assert/strict";
import {parseBank,matchBank,openTrades} from "../static/erp/bank.js";
import {dueDate,reminders,distribute} from "../static/erp/collections.js";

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
for(const row of rows){
  const settlement=[1000,row.amount-1000].map((gross,i)=>({id:"c"+i,book_id:book.id,party_id:party.id,
    settlement_group:"c0",kind:row.kind,trade_date:row.date,state:"draft",reference:"C"+i,gross}));
  const match=(r,items)=>matchBank([r],{...db,finance:{entries:[...db.finance.entries,...items]}},book)[0];
  assert.match(match(row,settlement).status,/수기 중복/);
  assert.doesNotMatch(match({...row,amount:1000},settlement).status,/수기 중복/);
  assert.doesNotMatch(match(row,settlement.map(e=>({...e,reversal_id:"undo"}))).status,/수기 중복/);
}
console.log("PASS combined manual receipt and payment totals, individual allocations and cancellations");
assert.equal(check()[0].recommended.id,"s");
assert.equal(check()[1].status,"일부 배정");
assert.equal(check()[1].candidates[0].id,"p1");
const separated={...db,parties:[{...party,trade_side:"sale"},
  {...party,id:"supplier",code:"P01",trade_side:"purchase"}],
  finance:{entries:[sale,{...purchase,party_id:"supplier"}]}};
const both=matchBank([rows[0],{...rows[1],name:party.name,amount:12000}],separated,book);
assert.deepEqual(both.map(m=>m.recommended.id),["s","p1"]);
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

const next={party_id:"p",side:"sale",rule:"next",value:31};
assert.equal(dueDate("2024-01-30",next),"2024-02-29");
assert.equal(dueDate("2026-01-31",next),"2026-02-28");
assert.equal(dueDate("2026-12-31",next),"2027-01-31");
assert.equal(dueDate("2026-12-31",{rule:"days",value:1}),"2027-01-01");
assert.equal(dueDate("2026-12-31",{rule:"none",value:0}),"");
const alerts=reminders(["01","02","09","10"].map(d=>({...sale,trade_date:"2026-02-"+d})).concat(purchase),
  [{...next,rule:"days",value:0}],"2026-02-02");
assert.deepEqual(alerts.map(e=>e.state),["late","today","soon","later","unset"]);
entries.push({...sale,id:"s3",reference:"S3",remaining:5000});
const combined={...rows[0],amount:13000};
const group=check([combined])[0];
assert.equal(group.split.length,2);
assert.deepEqual(distribute(group.split,13000),[10000,3000]);
assert.equal(check([{...combined,amount:15001}])[0].split,undefined);
entries.push(...[10000,3000].map(gross=>({...entries[2],gross,receipt_group:"g",reversal_id:null})));
assert.equal(check([combined])[0].saved,true);
assert.equal(check()[0].saved,undefined);
console.log("PASS month ends, reminder boundaries, combined deposit, split and reimport");
const transfer={...rows[0],ref:"REF-NEW",name:"(주) 다 온 유통"};
assert.equal(check([transfer])[0].recommended.id,"s");
db.parties.push({id:"p3",name:"주식회사 다온유통",code:"C03"});
assert.equal(check([transfer])[0].assign,true);
assert.equal(check([{...transfer,manualCode:"C01"}])[0].recommended.id,"s");
assert.equal(check([{...transfer,name:"다온"}])[0].assign,true);
assert.equal(check([{...transfer,name:""}])[0].assign,true);
console.log("PASS company normalization, collisions and explicit partner code");
db.parties.pop();
assert.match(check([{...combined,ref:"PB18-123"}])[0].status,/다른 경로/);
