const fmt=n=>n.toLocaleString("ko-KR");
const title={orders:"주문 내역",prices:"매입·매출 단가",settlement:"정산서",sale:"매출",purchase:"매입"};
const el=id=>document.getElementById(id);
function add(parent,tag,value){
  const node=document.createElement(tag);
  node.textContent=value;
  parent.append(node);
  return node;
}
function group(list,key){
  const map=new Map();
  for(const row of list){
    const k=key(row);
    if(!map.has(k))map.set(k,[]);
    map.get(k).push(row);
  }
  return map;
}
const identity=s=>String(s||"").trim().toUpperCase();

// File amounts already include quantity. Shipping is reconciled separately.
export function audit(report,db,partyId){
  const side=report.side;
  const entries=new Map(db.finance.entries.map(e=>[e.id,e]));
  const events=[];
  for(const a of db.finance.activity){
    if(a.effective_on<report.start||a.effective_on>report.end)continue;
    const e=entries.get(a.id);
    if(e.party_id!==partyId||![side,side+"_return"].includes(e.kind))continue;
    const parent=e.target_id?entries.get(e.target_id):e;
    const sign=(e.kind===side?1:-1)*a.factor;
    events.push({ref:e.reference,uid:parent?.balju_line,order:parent?.balju_order,
      credit:sign<0,qty:sign*e.quantity,goods:sign*e.gross});
  }
  const key=r=>JSON.stringify([r.uid,r.order,r.credit]);
  const remaining=group(events,key);
  const issues=[...report.issues];
  const rows=report.items.map(r=>{
    const checks=[...r.issues];
    const k=key({...r,credit:r.event==="반품/취소"});
    const candidates=remaining.get(k);
    if(!checks.length&&r.uid){
      if(!candidates)checks.push("원장 연결 없음");
      else if(candidates.length!==1)checks.push("원장 여러 건 · 확인 필요");
      else{
        const [e]=candidates;
        remaining.delete(k);
        if(r.qty!==e.qty)checks.push("원장 수량 "+fmt(e.qty));
        if(r.goods!==e.goods)checks.push("상품 차액 "+fmt(r.goods-e.goods)+"원");
      }
    }
    return [r.row,r.event,r.uid||"—",r.order||"—",fmt(r.qty),fmt(r.goods),fmt(r.shipping),
      fmt(r.total),checks.join(" · ")||"상품 일치"];
  });
  for(const list of remaining.values()){
    for(const e of list)rows.push(["ERP",e.ref,e.uid||"—",e.order||"—",fmt(e.qty),fmt(e.goods),"—","—",
      e.uid?"미대조 원장":"외부 번호 없는 전표"]);
  }
  const ledger=events.reduce((sum,e)=>sum+BigInt(e.goods),0n);
  return {rows,issues,ledger,diff:BigInt(report.goods)-ledger,review:rows.filter(r=>r.at(-1)!=="상품 일치").length};
}

export function baljuUI(getDb,openDraft){
  const dialog=el("baljuDialog"), files=el("baljuFiles"), picker=el("baljuPicker");
  const out=el("baljuResult"), note=el("baljuStatus"), party=el("baljuParty");
  let reports=[],generation=0;
  function clear(){
    generation++;
    reports=[];out.replaceChildren();note.textContent="";
    picker.replaceChildren();party.replaceChildren();
    el("baljuChoices").hidden=true;
  }
  function table(headers,rows){
    const pager=add(out,"div","");
    pager.className="period";
    const wrapper=add(out,"div","");
    wrapper.className="baljuScroll";
    const t=add(wrapper,"table",""),h=add(add(t,"thead",""),"tr","");
    for(const label of headers)add(h,"th",label);
    const body=add(t,"tbody","");
    function page(offset){
      body.replaceChildren();pager.replaceChildren();wrapper.scrollTop=0;
      if(rows.length>100){
        const prev=add(pager,"button","이전");
        prev.disabled=offset===0;prev.onclick=()=>page(offset-100);
        add(pager,"span",(offset+1)+"–"+Math.min(rows.length,offset+100)+" / "+rows.length);
        const next=add(pager,"button","다음");
        next.disabled=offset+100>=rows.length;next.onclick=()=>page(offset+100);
      }
      for(const row of rows.slice(offset,offset+100)){
      const tr=add(body,"tr","");
      for(const [i,value] of row.entries()){
        const td=add(tr,"td",typeof value==="object"?"":value);
        td.dataset.label=headers[i];
        if(typeof value==="object")td.append(value);
      }
      }
    }
    page(0);
  }
  function render(){
    const db=getDb(),report=reports[Number(picker.value)];
    out.replaceChildren();
    if(!report)return;
    const settle=report.type==="settlement";
    party.parentElement.hidden=!settle;
    if(settle){
      add(out,"h3",report.party+" · "+title[report.side]+"　"+report.start+" ~ "+report.end);
      const summary="상품 "+fmt(report.goods)+"원　배송비 "+fmt(report.shipping)+"원　정산 총액 "+fmt(report.total)+"원";
      add(out,"p",summary);
      if(!party.value){
        add(out,"p",report.issues.join(" · ")||"원본 합계 검산 통과");
        add(out,"p","원장 대조를 위해 ERP 거래처를 선택하세요.");
        table(["행","구분","고유번호","주문번호","수량","상품","배송비","합계","확인"],report.items.map(r=>
          [r.row,r.event,r.uid||"—",r.order||"—",fmt(r.qty),fmt(r.goods),fmt(r.shipping),fmt(r.total),r.issues.join(" · ")||"미대조"]));
        return;
      }
      const result=audit(report,db,party.value);
      const status=add(out,"p","ERP 상품 "+fmt(result.ledger)+"원　원본 − ERP "+fmt(result.diff)+
        "원　확인할 행 "+result.review+"건　"+(result.issues.join(" · ")||"원본 합계 검산 통과"));
      status.className=result.issues.length||result.review?"baljuWarning":"priceNote";
      add(out,"small","정산기간 내 확정 전표 기준 · 상품은 세액 포함 금액으로 비교합니다. 배송비는 원본 안에서만 검산합니다.");
      table(["행","구분","고유번호","주문번호","수량","상품","배송비","합계","확인"],result.rows);
      return;
    }
    if(report.type==="orders"){
      add(out,"p","단가 파일과 함께 선택하면 같은 주문상품고유번호의 거래처와 수량을 확인합니다.");
      table(["행","고유번호","주문번호","상품코드","수량","매입처","매출처","거래구분","확인"],
        report.items.map(r=>[r.row,r.uid,r.order,r.sku,r.qty,r.purchaseName,r.saleName,r.trade,r.issues.join(" · ")||"주문 내역"]));
      return;
    }
    const orders=group(reports.filter(f=>f.type==="orders").flatMap(f=>f.items),r=>r.uid);
    const prices=group(reports.filter(f=>f.type==="prices").flatMap(f=>f.items),r=>r.uid);
    const skus=new Map(db.finance.products.map(p=>[identity(p.code),p]));
    const names=group(db.parties,p=>identity(p.name));
    const existing=new Map(db.finance.entries.filter(e=>e.balju_line&&!e.reversal_id).map(e=>[e.kind+":"+e.balju_line,e]));
    const canWrite=db.permissions.includes("erp_finance_write");
    add(out,"p","기존 수기 전표와 중복되지 않는지 확인하세요. 주문 내역과 단가를 함께 선택하면 거래처를 불러옵니다.");
    const rows=report.items.map(r=>{
      const matches=orders.get(r.uid)||[],order=matches[0],sku=skus.get(identity(r.sku));
      const checks=[...r.issues];
      if(!sku)checks.push("품목 미등록");
      if(orders.size&&!order)checks.push("주문 내역 없음");
      if(matches.length>1||prices.get(r.uid).length>1)checks.push("고유번호 중복");
      if(order)checks.push(...order.issues);
      if(order&&(order.order!==r.order||identity(order.sku)!==identity(r.sku)||order.qty!==r.qty))
        checks.push("주문 정보 불일치");
      const action=side=>{
        const old=existing.get(side+":"+r.uid);
        if(old)return (old.state==="draft"?"초안 ":"확정 ")+old.reference;
        if(!r[side].ok)return "단가·수량 확인";
        if(!canWrite||checks.length)return "—";
        const company=order?.[side+"Name"]||(side==="sale"?r.seller:"");
        const candidates=names.get(identity(company))||[];
        const button=document.createElement("button");
        button.textContent=title[side]+" 초안";
        button.onclick=()=>openDraft({row:r,side,sku,company,party:candidates.length===1?candidates[0].id:"",
          date:order?.shipped||order?.ordered||""});
        return button;
      };
      return [r.row,r.uid,r.order,r.sku+" "+(sku?.name||""),r.qty,fmt(r.purchase.price),fmt(r.sale.price),
        checks.join(" · ")||(order?"주문 일치":"거래처 확인"),action("purchase"),action("sale")];
    });
    table(["행","고유번호","주문번호","품목","수량","매입단가","매출단가","확인","매입","매출"],rows);
  }
  picker.onchange=()=>{
    const report=reports[Number(picker.value)];
    const possible=getDb().parties.filter(p=>identity(p.name)===identity(report.party));
    party.value=possible.length===1?possible[0].id:"";
    render();
  };
  party.onchange=render;
  files.onchange=async()=>{
    clear();
    const token=generation,db=getDb(),batch=[];
    const selected=Array.from(files.files);
    if(!selected.length)return;
    if(selected.length>10||selected.reduce((s,f)=>s+f.size,0)>8*1024*1024){
      note.textContent="한 번에 10개, 합계 8MB 이하로 선택하세요.";return;
    }
    try{
      let count=0;
      for(const [i,file] of selected.entries()){
        note.textContent=(i+1)+" / "+selected.length+"　"+file.name+" 읽는 중";
        const response=await fetch("/api/erp/balju",{method:"POST",body:file,redirect:"error",
          headers:{"Content-Type":"application/octet-stream","X-Workhub-ERP":"1","X-Workhub-Actor":String(db.actor)}});
        const result=await response.json();
        if(token!==generation)return;
        if(!response.ok)throw Error(file.name+" · "+result.error);
        for(const report of result){
          count+=report.items.length;
          if(count>15000)throw Error("한 번에 상세 15,000행까지 확인할 수 있습니다.");
          batch.push({...report,file:file.name});
        }
      }
      reports=batch;
      reports.forEach((r,i)=>add(picker,"option",(i+1)+". "+title[r.type]+" · "+(r.party||"")+
        " "+r.items.length+"행 · "+r.file).value=i);
      add(party,"option","선택").value="";
      db.parties.forEach(p=>add(party,"option",p.name+" · "+p.code).value=p.id);
      el("baljuChoices").hidden=false;
      note.textContent="원본 "+reports.length+"개 · "+count+"행　확정 전표와 재고는 변경되지 않습니다.";
      picker.onchange();
    }catch(error){if(token===generation){clear();note.textContent=error.message;}}
  };
  el("baljuClose").onclick=()=>dialog.close();
  dialog.onclose=()=>{clear();files.value="";};
  return {open:()=>dialog.showModal(),redraw:()=>{if(dialog.open&&reports.length)render();}};
}
