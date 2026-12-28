import {markAmount} from "./amounts.js";
const $=id=>document.getElementById(id);
const won=n=>n==null?"—":n.toLocaleString("ko-KR")+"원";
const sides={purchase:"매입",sale:"매출"};
const titles=["선택","주문 · 고유번호","구분 · 거래처","품목 · 수량","전표일","원본 단가","최근 단가","상품금액","검토 결과"];
const cell=(parent,tag,value)=>{
  const el=document.createElement(tag);
  el.textContent=value;
  parent.append(el);
  return el;
};

export function bookingReview(db,files,refresh,showDrafts){
  const dialog=$("batchDialog"),out=$("batchRows"),status=$("batchStatus"),save=$("batchSave");
  const source=$("batchSource"),day=$("batchDate"),filter=$("batchFilter"),kind=$("batchKind"),query=$("batchQuery");
  const canWrite=db.permissions.includes("erp_finance_write");
  let rows=[],visible=[],version="",busy=false,saved="";
  const chosen=new Set();
  function message(value,error=false){
    status.setAttribute("role",error?"alert":"status");
    status.textContent=value;
  }
  function totals(){
    const sums={purchase:0,sale:0};
    for(const index of chosen)sums[rows[index].kind]+=rows[index].amount;
    $("batchAmounts").textContent=chosen.size?
      `선택 ${chosen.size}건　매입 ${won(sums.purchase)} · 매출 ${won(sums.sale)}`:"";
    save.textContent=saved?"저장한 초안 보기":"선택 초안 저장";
    save.hidden=!canWrite;
    save.disabled=busy||(!saved&&!chosen.size);
    $("batchSelect").hidden=$("batchClear").hidden=!canWrite||!!saved;
  }
  function paint(){
    out.replaceChildren();
    chosen.clear();
    totals();
    const q=query.value.toLowerCase().trim();
    visible=rows.map((_,i)=>i).filter(i=>{
      const r=rows[i];
      return (!filter.value||r.state===filter.value)&&(!kind.value||r.kind===kind.value)&&
        [r.uid,r.order,r.code,r.name,r.product,r.reference,...r.reasons].some(v=>v?.toLowerCase().includes(q));
    });
    const count=s=>rows.filter(r=>r.state===s).length;
    $("batchSummary").textContent=rows.length?
      `전표 후보 ${rows.length}건　작성 가능 ${count("ready")}건 · 확인 필요 ${count("check")}건 · 기존 전표 ${count("existing")}건　/　표시 ${visible.length}건`:"";
    if(!visible.length)return;
    const table=cell(out,"table",""),head=table.createTHead().insertRow(),body=table.createTBody();
    for(const t of titles)cell(head,"th",t);
    for(const i of visible){
      const r=rows[i],tr=body.insertRow();
      const add=(value,detail)=>{
        const td=cell(tr,"td",value);
        td.dataset.label=titles[td.cellIndex];
        if(detail)cell(td,"small",detail);
        return td;
      };
      const choice=add("");
      if(canWrite&&r.state==="ready"&&!saved){
        const box=cell(choice,"input","");
        box.type="checkbox";box.dataset.index=i;
        box.setAttribute("aria-label",r.uid+" "+sides[r.kind]+" 선택");
        box.onchange=()=>{
          if(box.checked&&chosen.size>=100){box.checked=false;message("한 번에 100건까지 저장할 수 있습니다.",true);return;}
          if(box.checked)chosen.add(i);else chosen.delete(i);
          totals();
        };
      }
      add(r.order,r.uid);
      add(sides[r.kind],r.name||"거래처 확인");
      add(r.code+" · "+r.qty+"개",r.product);
      add(r.date||"—",r.shipped!==r.date?"원본 "+r.shipped:"");
      markAmount(add(won(r.unit)),r.unit);
      const prior=r.priorQty?r.priorAmount/r.priorQty:null;
      markAmount(add(won(prior),r.priorDate),prior);
      markAmount(add(won(r.amount),r.tax!=null?"세액 "+won(r.tax):""),r.amount);
      const result=add(r.reasons.join(" · ")||"작성 가능",r.state==="existing"?r.reference:
        r.movement?"ERP 출고 연결":r.price!=null?"공급단가 "+won(r.price):"");
      result.className=r.state;
    }
  }
  function reset(){
    rows=[];saved=version="";
    filter.value=kind.value=query.value="";
    message("");paint();
  }
  async function review(apply=false){
    if(busy)return;
    if(!apply)reset();
    busy=true;
    dialog.querySelectorAll("button,input,select").forEach(el=>el.disabled=true);
    message(apply?"선택한 초안을 저장하고 있습니다.":"원본과 출고·원장 이력을 대조하고 있습니다.");
    try{
      const headers={"Content-Type":"application/octet-stream","X-Workhub-ERP":"1","X-Workhub-Actor":String(db.actor),
        "X-Workhub-Books":apply?"apply":"preview","X-Workhub-Source":source.value,
        "X-Workhub-Movement-Day":day.checked?"1":"0","X-Workhub-Split":String(files[0].size)};
      if(apply){
        headers["X-Workhub-Review"]=version;
        headers["X-Workhub-Rows"]=JSON.stringify([...chosen]);
      }
      const res=await fetch("/api/erp/balju",{method:"POST",headers,body:new Blob(files),redirect:"error"});
      const result=await res.json();
      if(!res.ok)throw Error(result.error||"대조 결과를 확인하세요.");
      if(!apply){
        version=result.version;
        rows=result.rows;
        paint();
        message(canWrite?"최근 단가는 같은 거래처·품목·방향의 확정 금액을 수량으로 나눈 값입니다. 필터 변경 시 선택이 해제됩니다.":"조회 전용입니다.");
      }else{
        const count=result.count;
        reset();
        const fresh=await refresh();
        if(fresh)saved=result.batch;
        message(count+"건의 미확정 초안을 저장했습니다. "+(fresh?"원장에서 검토 후 확정하세요.":"창을 닫고 원장을 새로고침하세요."));
      }
    }catch(e){
      reset();
      message(e.message+(apply?" 미확정 초안을 확인하고 다시 대조하세요.":""),true);
    }finally{
      busy=false;
      dialog.querySelectorAll("button,input,select").forEach(el=>el.disabled=false);
      totals();
    }
  }
  $("batchSelect").onclick=()=>{
    const available=Array.from(out.querySelectorAll("input"));
    for(const box of available){
      if(chosen.size>=100)break;
      chosen.add(Number(box.dataset.index));box.checked=true;
    }
    message(available.length>100?"앞에서부터 최대 100건을 선택했습니다.":"선택한 금액을 확인한 뒤 초안을 저장하세요.");
    totals();
  };
  $("batchClear").onclick=paint;
  query.oninput=filter.onchange=kind.onchange=paint;
  source.value="warehouse";
  day.checked=false;
  $("batchDateOption").hidden=false;
  source.onchange=()=>{
    day.checked=false;
    $("batchDateOption").hidden=source.value==="direct";
    review();
  };
  day.onchange=$("batchReview").onclick=()=>review();
  save.onclick=()=>{
    if(saved){dialog.close();showDrafts(saved);}
    else if(canWrite&&chosen.size)review(true);
  };
  $("batchClose").onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  dialog.onclose=()=>{files=[];reset();};
  dialog.showModal();
  review();
}
