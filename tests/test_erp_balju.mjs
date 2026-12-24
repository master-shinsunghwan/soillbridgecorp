import {audit} from "../static/erp/balju.js";
import assert from "node:assert/strict";
import {candidateStock} from "../static/erp/stock.js";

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
