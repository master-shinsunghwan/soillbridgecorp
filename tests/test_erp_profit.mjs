import assert from "node:assert/strict";
import {analyze,groupsFor,ledgerTotals,margins,ranked,rate} from "../static/erp/profit.js";

const sale={id:"s",party_id:"a",party:"한결",party_code:"A",kind:"sale",reference:"S-01",
  sku_id:"p",state:"posted",trade_date:"2026-01-10",quantity:10,gross:1100,tax:100,
  balju_line:"1",balju_order:"ORD"};
const buy={...sale,id:"p",party_id:"b",kind:"purchase",party_code:"B",gross:660,tax:60};
function run(entries,from="2026-01-01",to="2026-01-31"){
  const activity=entries.flatMap(e=>[
    {id:e.id,effective_on:e.trade_date,factor:1},
    ...(e.reversed_on?[{id:e.id,effective_on:e.reversed_on,factor:-1}]:[])
  ]);
  return analyze({entries,activity,products:[{id:"p",name:"팬",code:"01"}]},from,to);
}
const rs={...sale,id:"rs",kind:"sale_return",quantity:2,target_id:"s",gross:220,tax:20,balju_line:null};
const rp={...buy,id:"rp",kind:"purchase_return",quantity:2,target_id:"p",gross:132,tax:12,balju_line:null};
const goods=[sale,buy,rs,rp];
const fee={...buy,id:"f",quantity:1,sku_id:null,balju_line:null,cost_type:"fee",gross:33,tax:3};
const extra=[fee,{...sale,id:"ship",balju_line:null,sku_id:null,cost_type:"shipping",gross:22,tax:2},
  {...fee,id:"fr",cost_type:null,target_id:"f",kind:"purchase_return",gross:11,tax:1},
  {...sale,id:"cash",kind:"receipt"},{...buy,id:"draft",state:"draft"}];
const report=run([...goods,...extra]);
assert.deepEqual(ledgerTotals(report.events),{sale:820n,purchase:500n,saleCharge:20n,purchaseCharge:20n,shipping:20n,fee:-20n});
assert.equal(report.lines.length,1);
assert.equal(report.lines[0].units,8n);
assert.equal(report.lines[0].profit,320n);
assert.equal(margins(report.lines).rate,"40.00%");
assert.equal(run([sale,buy,rs]).lines[0].reason,"수량 불일치");
assert.equal(run([sale,{...buy,quantity:9}]).lines[0].profit,null);
assert.equal(run([sale,buy,{...rs,quantity:10,gross:1100,tax:100},{...rp,quantity:10,gross:660,tax:60}]).lines[0].state,"closed");
assert.equal(run([sale]).lines[0].reason,"매입 미확인");
assert.equal(run([buy]).lines[0].reason,"매출 미확인");
assert.equal(run([{...sale,balju_line:null},buy]).lines[0].reason,"주문 미연결");
for(const bad of [{sku_id:"wrong"},{balju_order:"wrong"}]){
  const result=run([sale,{...buy,...bad}]);
  assert.equal(result.lines.length,2);
  assert.ok(result.lines.every(r=>r.reason==="주문·품목 불일치"));
}
const split=[{...sale,quantity:3,gross:330,tax:30},{...sale,id:"s2",quantity:7,gross:770,tax:70},buy];
assert.equal(run(split).lines[0].profit,400n);
assert.equal(run([...split,{...sale,id:"s3",trade_date:"2025-12-25"}]).lines[0].reason,"기간 밖 전표");
assert.equal(run([sale,{...buy,trade_date:"2025-12-30"}]).lines[0].reason,"기간 밖 전표");
const reversed=[{...sale,reversed_on:"2026-02-01"},{...buy,reversed_on:"2026-02-01"}];
assert.equal(run(reversed).lines[0].profit,400n);
const feb=run(reversed,"2026-02-01","2026-02-28");
assert.equal(ledgerTotals(feb.events).sale,-1000n);
assert.equal(feb.lines[0].profit,null);
assert.equal(run(reversed,"2026-01-01","2026-02-28").lines[0].state,"closed");
assert.equal(run([sale,buy,{...rs,reversed_on:"2026-01-20"}]).lines[0].profit,400n);
const mix=run([sale,buy,{...sale,id:"s2",party_id:"c",party_code:"C",balju_line:"2",gross:500,tax:0},
  {...buy,id:"p2",balju_line:"2"},{...sale,id:"s3",balju_line:"3"}]);
const summary=margins(mix.lines);
assert.equal(summary.rate,"20.00%");
assert.equal(summary.check,1);
assert.equal(summary.loss,1);
assert.equal(summary.sale,2500n);
assert.equal(summary.matched,1500n);
assert.equal(summary.cost,1200n);
assert.equal(groupsFor(mix.lines,"sku").length,1);
const sellers=groupsFor(mix.lines,"seller");
assert.equal(sellers.length,2);
assert.equal(ranked(sellers,"low")[0].rate,"−20.00%");
assert.equal(ranked(mix.lines,"high")[0].profit,400n);
assert.equal(ranked(mix.lines,"low").at(-1).profit,null);
assert.equal(rate(1n,32n),"3.13%");
assert.equal(rate(1n,0n),"—");
const huge=margins(Array(10000).fill({...mix.lines[0],sale:999999999999n,purchase:1n,profit:999999999998n}));
assert.equal(huge.profit,9999999999980000n);
console.log("PASS matched profit, fees, tax, partial returns, cancellations, mismatches, splits, ranking and weighted totals");
{
  const sold={...sale,quantity:1,price:2961,gross:3260,tax:299,reviewed_amount:3257};
  const bought={...buy,quantity:1,price:1000,gross:1100,tax:100,reviewed_amount:1100};
  const clean=run([sold,bought]);
  assert.equal(clean.lines[0].profit,1961n);
  assert.equal(run([{...sold,reviewed_amount:null},bought]).lines[0].profit,1961n);
  assert.equal(run([{...sold,reviewed_amount:3264},bought]).lines[0].profit,1961n);
  for(const [s,p] of [[{...sold,reviewed_amount:3254},bought],[sold,{...bought,reviewed_amount:1105}],
                      [{...sold,reviewed_amount:"3257"},bought],[sold,{...bought,price:999}]]){
    const flagged=run([s,p]);
    assert.equal(flagged.lines[0].state,"check");
    assert.match(flagged.lines[0].reason,/검토액 확인 필요/);
    assert.equal(flagged.lines[0].profit,null);
    assert.deepEqual(ledgerTotals(flagged.events),ledgerTotals(clean.events));
    const both=[...clean.lines,...flagged.lines];
    for(const totals of [margins(both),groupsFor(both,"sku")[0],groupsFor(both,"seller")[0]]){
      assert.equal(totals.count,1);
      assert.equal(totals.check,1);
      assert.equal(totals.sale,5922n);
      assert.equal(totals.matched,2961n);
      assert.equal(totals.profit,1961n);
      assert.equal(totals.rate,margins(clean.lines).rate);
    }
  }
  const bad={...sold,id:"bad",reviewed_amount:3254};
  assert.equal(run([sold,bought,{...bad,reversed_on:"2026-01-20"}]).lines[0].profit,1961n);
  assert.equal(run([sold,bought,{...bad,state:"draft"}]).lines[0].profit,1961n);
  assert.equal(run([sold,bought,{...fee,reviewed_amount:17}]).lines[0].profit,1961n);
  assert.equal(run([{...sale,reviewed_amount:1094},buy,rs,rp]).lines[0].profit,null);
  assert.equal(run([{...sale,reviewed_amount:1097},buy,rs,rp]).lines[0].profit,320n);
  assert.equal(run([{...split[0],reviewed_amount:324},...split.slice(1)]).lines[0].profit,null);
  console.log("PASS reviewed gross checked per active posting without changing ledger totals or tax-exclusive margins");
}
