import {compare,columns} from "../static/erp/reconcile.js";

const options={party:{id:"a",code:"A"},from:"2026-01-01",to:"2026-01-31",side:"sale",stated:"1,100"};
const sale={reference:"S",effective_on:"2026-01-11",kind:"sale",party_id:"a",factor:1,
  quantity:2,price:500,tax:100,gross:1100,sku_id:"p"};
const line="2026-01-11\tS\t매출\tA\tP\t2\t500\t100\t1,100";
const run=(rows,activity=[sale],overrides={})=>compare({
  ...options,...overrides,source:[columns.join("\t"),...rows].join("\r\n")
},activity,new Map([["p","P"]]));
function check(ok,message){if(!ok)throw Error(message);}
check(run([line],[sale,{...sale,party_id:"b"},{...sale,kind:"receipt"}]).ok,"party and side scope");
check(!run([line],[sale],{stated:"1099"}).ok,"independent statement total");
const offset=run([line.replace("2\t500","1\t1000")]);
check(!offset.ok&&offset.internal===offset.external&&offset.issues[0].reason.includes("단가"),"offset");
const twice=run([line,line],[sale,{...sale,reference:"S2"}],{stated:"2200"});
check(!twice.ok&&twice.issues.length===2&&twice.issues[0].line===3&&twice.issues[1].ref==="S2","duplicate and missing");
check(run([line.replace("01-11","01-12")]).issues[0].reason.includes("일자"),"shift");
check(run([line.replace("100\t1,100","101\t1,100")]).issues[0].reason.includes("계산 오류"),"arithmetic");
check(run([line,line.replace("매출","매출 취소")],[sale,{...sale,factor:-1}],{stated:"0"}).ok,"reversal");
check(run([line.replace("매출","매입 반품")],[{...sale,kind:"purchase_return"}],
  {stated:"-1100",side:"purchase"}).ok,"purchase return");
for(const invalid of ["",line.replace("1,100","1,10"),line.replace("01-11","02-31"),line.replace("매출","매입")]){
  let failed=false;
  try{run([invalid]);}catch{failed=true;}
  check(failed,"invalid statement accepted");
}
console.log("PASS settlement totals, exceptions, reversals and input validation");
