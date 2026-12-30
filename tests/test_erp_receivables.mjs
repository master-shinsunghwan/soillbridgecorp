import {comparePlans,planWriter,planSourceCurrent,plannedDateIssue} from "../static/erp/receivables.js";
import assert from "node:assert/strict";
import {dueBand,filterSchedule,grouped,schedule,summarize,planAmountReview} from "../static/erp/receivables.js";
{
  const data={request:"midnight",planned:"2026-12-28",amount:150,note:"수금"};
  const field={value:data.planned,validity:{}},tomorrow="2026-12-29";
  let calls=0;
  const write=planWriter(async()=>++calls===1?null:{duplicate:true});
  assert.match(plannedDateIssue(field,write.minimumDate(tomorrow)),/2026-12-29부터/);
  await assert.rejects(write(data),/저장 결과/);
  assert.equal(plannedDateIssue(field,write.minimumDate(tomorrow)),"");
  assert.equal(write.minimumDate("2026-12-27"),"2026-12-27");
  await assert.rejects(write({...data,planned:tomorrow}),/원래대로/);
  assert.match(await write({...data}),/이미 처리/);
  assert.equal(calls,2);
  const rejected=planWriter(async()=>{throw new Error("저장 거절");});
  await assert.rejects(rejected(data),/저장 거절/);
  assert.equal(rejected.minimumDate(tomorrow),tomorrow);
  console.log("PASS business date rolls over except for exact retries of unacknowledged plans");
}
{
  const data={request:"one",amount:1200,note:"약속"};
  for(const result of [null,{},new SyntaxError(),new TypeError()]){
    let calls=0;
    const send=planWriter(async payload=>{
      assert.deepEqual(payload,data);
      if(++calls>1)return {duplicate:true};
      if(result instanceof Error)throw result;
      return result;
    });
    await assert.rejects(send(data),/저장 결과/);
    await assert.rejects(send({...data,amount:0}),/원래대로/);
    assert.equal(calls,1);
    assert.match(await send({...data}),/이미 처리/);
    assert.equal(calls,2);
  }
  const conflict=Object.assign(new Error("변경"),{changedEntry:"old"});
  await assert.rejects(planWriter(async()=>{throw conflict;})(data),e=>e===conflict);
  const send=planWriter(async()=>({saved:true}));
  assert.match(await send(data),/저장 완료/);
  assert.match(await send({...data,amount:0}),/해제 완료/);
  console.log("PASS schedule retries preserve the original request and never resend changed data after a lost reply");
}
{
  assert.deepEqual(planAmountReview("1,200",1500n),{amount:1200,left:300});
  assert.deepEqual(planAmountReview("1500",1500n),{amount:1500,left:0});
  assert.match(planAmountReview("1501",1500n).error,/배정 가능 금액.*1원/);
  for(const input of ["1,20","1.0","0","-1","", "1000000000000"])assert.ok(planAmountReview(input,1500n).error);
  assert.ok(planAmountReview("1",0n).error);
  console.log("PASS plan changes use allocatable balance net of pending drafts");
}

for(const [gap,band] of [[null,"unset"],[-91,"late4"],[-90,"late3"],[-61,"late3"],[-60,"late2"],
  [-31,"late2"],[-30,"late1"],[-1,"late1"],[0,"today"],[1,"soon"],[7,"soon"],[8,"month"],
  [30,"month"],[31,"later"]])assert.equal(dueBand(gap),band);
const sale={id:"s",party_id:"1",party:"한결",party_code:"A",reference:"S-1",balju_order:"WEB-11",
  state:"posted",kind:"sale",trade_date:"2024-01-31",remaining:1000};
const entries=[sale,{...sale,id:"p",reference:"P-1",kind:"purchase",trade_date:"2024-03-01",remaining:700},
  {...sale,id:"s2",party_id:"2",party_code:"B",reference:"S-2",remaining:300},
  {...sale,id:"paid",remaining:0},{...sale,id:"reversed",reversal_id:"x"},
  {state:"draft",kind:"receipt",target_id:"s",gross:200}];
const terms=[{party_id:"1",side:"sale",rule:"next",value:31},{party_id:"1",side:"purchase",rule:"days",value:7}];
const plans=[{entry_id:"s",remaining:1000,pending:200,planned_on:"2024-02-29",amount:800},
  {entry_id:"p",remaining:700,pending:0,planned_on:"2024-03-01",amount:300}];
const db={asOf:"2024-03-01",finance:{entries,terms,plans}};
const trades=schedule(db),total=summarize(trades);
{
  const first={...sale,plan:{amount:80,note:"잔금 Abc",planned_on:"2024-03-01"}};
  const later={...sale,party:"가람",status:"check",plan:{planned_on:"2024-04-01"}};
  const removed={...sale,plan:{amount:0,note:"잔금 ABC"}};
  assert.deepEqual(filterSchedule([first,later,removed],{query:"abc"}),[first]);
  assert.ok(comparePlans(first,later,"")>0);
  assert.ok(comparePlans(first,later,"date")<0);
  assert.ok(comparePlans(first,later,"party")>0);
  assert.ok(comparePlans(first,removed,"date")<0);
  console.log("PASS active plan notes, date, party and review ordering");
}
assert.equal(trades.length,3);
assert.equal(total.sale.total,1300n);
assert.equal(total.sale.late,1000n);
assert.equal(total.sale.missed,800n);
assert.equal(total.sale.unset,300n);
assert.equal(total.purchase.soon,700n);
assert.equal(total.purchase.promised,300n);
assert.equal(filterSchedule(trades,{plan:"today"})[0].id,"p");
assert.equal(filterSchedule(trades,{due:"alert"}).length,2);
assert.equal(filterSchedule([{...trades[0],age:-1}],{age:"0"}).length,1);
assert.equal(filterSchedule(trades,{due:"late1",query:"web-11"})[0].due,"2024-02-29");
assert.equal(filterSchedule(trades,{side:"sale",age:30}).length,2);
assert.equal(filterSchedule(trades,{due:"unset"})[0].party_code,"B");
const parties=grouped(trades,"party");
assert.equal(parties.length,2);
assert.equal(parties[0].sale.total,1000n);
assert.equal(parties[0].purchase.total,700n);
assert.deepEqual(grouped(trades,"date").map(g=>g.key),["2024-02-29","2024-03-08",""]);
sale.remaining=800;
const changed=schedule(db);
assert.equal(filterSchedule(changed,{plan:"check"})[0].id,"s");
assert.equal(summarize(changed).sale.promised,0n);
assert.equal(summarize(changed).sale.late,800n);
assert.equal(summarize(Array(10000).fill({...trades[0],remaining:999999999999})).sale.total,9999999999990000n);
console.log("PASS aging, separate balances, leap month, due dates, draft handling, changed promise and exact sums");

{
  const rows=[{...sale,id:"head",remaining:3960},{...sale,id:"child",remaining:1650}];
  const due=rows.map(({id,remaining})=>({entry_id:id,planned_on:"2024-03-04",amount:remaining,remaining,pending:0}));
  const active=()=>summarize(schedule({...db,finance:{terms,entries:rows,plans:due}})).sale.promised;
  assert.equal(active(),5610n);
  rows.push({...sale,id:"draft",state:"draft",remaining:null,due_plan:{amount:5610}});
  assert.equal(active(),5610n);
  rows[0].remaining=3000;
  assert.equal(active(),1650n);
  rows[1].reversal_id="cancelled";
  assert.equal(active(),0n);
  console.log("PASS per-line scheduled totals exclude draft proposals, changed balances and reversals");
}
{
  for(const kind of ["sale","purchase"]){
    const row={...sale,kind,balju_order:"S-101",balju_line:"A-1",sku_id:"pan",quantity:1,price:2961,
      gross:3260,tax:299,remaining:3260,reviewed_amount:3257};
    const other={...row,id:"other",reference:"S2",balju_line:"A-2"};
    const plan={entry_id:row.id,planned_on:db.asOf,amount:3260,revision:1,remaining:3260,pending:0};
    const fresh=(change={},extra=[],due=[plan])=>({...db,actor:5,permissions:["erp_finance_view","erp_finance_write"],
      finance:{terms,entries:[{...row,...change},...extra],plans:due}});
    const current=fresh();
    const source=schedule(current)[0];
    for(const reviewed_amount of [3254,2950,0,"3257"]){
      const sample=fresh({reviewed_amount},[other],[plan,{...plan,entry_id:other.id}]);
      const result=schedule(sample);
      const total=summarize(result)[kind];
      assert.equal(total.total,6520n);
      assert.equal(total.promised,3260n);
      assert.equal(total.check,1);
      assert.deepEqual(filterSchedule(result,{plan:"check",query:"A-1"}).map(e=>e.id),[row.id]);
      assert.deepEqual(filterSchedule(result,{plan:"active",query:"S-101"}).map(e=>e.id),[other.id]);
      assert.equal(result.find(e=>e.id===row.id).plan,plan);
      const unplanned=schedule(fresh({reviewed_amount},[],[]))[0];
      assert.equal(unplanned.status,"none");
      assert.ok(unplanned.reviewBlocked);
    }
    for(const change of [{},{reviewed_amount:null},{reviewed_amount:undefined},
        {balju_line:null,reviewed_amount:3254},{cost_type:"shipping",reviewed_amount:3254}]){
      const active=schedule(fresh(change))[0];
      assert.equal(active.promised,3260n);
      assert.ok(!active.reviewBlocked);
    }
    assert.ok(planSourceCurrent(current,fresh(),source));
    for(const change of [{balju_line:"A-2"},{balju_order:"S-102"},{reviewed_amount:3258},
        {reviewed_amount:3254},{party_id:"another"},{sku_id:"other"},{state:"draft"},{reversal_id:"rev"},{remaining:123},
        {original_booking:{fee:3000}},{combined_approved:true},{reviewed_freight:0}])
      assert.ok(!planSourceCurrent(current,fresh(change),source));
    assert.ok(!planSourceCurrent(current,{...fresh(),actor:9},source));
    assert.ok(!planSourceCurrent(current,{...fresh(),permissions:["erp_finance_view"]},source));
    assert.ok(!planSourceCurrent(current,fresh({},[row]),source));
    assert.ok(!planSourceCurrent(current,fresh({},[],[plan,plan]),source));
    assert.ok(!planSourceCurrent(current,fresh({},[],[{...plan,revision:2}]),source));
    assert.ok(!planSourceCurrent(current,fresh({},[{state:"draft",target_id:row.id,gross:10}]),source));
  }
  console.log("PASS schedule holds inconsistent imports, keeps posted balances, and rechecks the actual order line");
}
{
  const data={request:"retry",amount:3260};
  let reads=0,writes=0;
  const send=planWriter(async()=>++writes===1?null:{duplicate:true},async()=>{
    if(++reads===1)throw new TypeError("재조회 실패");
  });
  await assert.rejects(send(data),/재조회 실패/);
  assert.equal(writes,0);
  await assert.rejects(send(data),/저장 결과/);
  await assert.rejects(send({...data,amount:2000}),/원래대로/);
  assert.match(await send({...data}),/이미 처리/);
  assert.equal(reads,2);
  assert.equal(writes,2);
  console.log("PASS plan preflight failure is not a lost write and exact retries retain their original request");
}
