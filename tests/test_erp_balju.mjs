import {audit} from "../static/erp/balju.js";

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
