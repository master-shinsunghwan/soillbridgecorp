const fmt=n=>n.toLocaleString("ko-KR");
function preview(title,caption,headers,rows,total,note){
  const dialog=document.getElementById("reportDialog");
  dialog.replaceChildren();
  function add(parent,tag,value){
    const el=document.createElement(tag);
    if(value!=null)el.textContent=value;
    parent.append(el);
    return el;
  }
  const heading=add(dialog,"h2",title);
  heading.id="reportTitle";
  const content=add(dialog,"section");
  add(content,"strong",caption);
  add(content,"p",note);
  const table=add(content,"table");
  const head=add(add(table,"thead"),"tr");
  headers.forEach(h=>add(head,"th",h));
  const body=add(table,"tbody");
  for(const row of rows){
    const tr=add(body,"tr");
    row.forEach((value,i)=>{
      const numeric=typeof value==="number"||typeof value==="bigint";
      const td=add(tr,"td",numeric?fmt(value):value);
      td.dataset.label=headers[i];
      if(numeric)td.className="num";
    });
  }
  if(!rows.length)add(content,"p","등록된 품목이 없습니다.");
  add(content,"h3",total);
  const actions=add(dialog,"div");
  actions.className="buttons";
  add(actions,"button","닫기").onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.replaceChildren();
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
  return {dialog,actions,content,add};
}

// A saved revision only preserves the original statement lines, not current receivables.
export function statementOptions(sale,lines,entries,archived){
  if(archived||sale.kind!=="sale"||sale.state!=="posted"||sale.reversal_id)return {};
  const pending=entries.some(r=>r.target_id===sale.id&&r.state==="draft");
  const netQty=lines.reduce((n,r)=>n+(r.kind==="sale"?1:-1)*r.quantity,0);
  const gross=lines.reduce((n,r)=>n+(r.kind==="sale"?1n:-1n)*BigInt(r.gross),0n);
  const billable=!pending&&Number.isSafeInteger(sale.remaining)&&sale.remaining>0&&BigInt(sale.remaining)<=gross;
  return {
    bill:billable?sale.remaining:null,
    logistics:!pending&&sale.sku_id&&!sale.cost_type&&netQty>0?netQty:null
  };
}

function printStatement({party,rows,subtotal,tax,revision,canceled,add,options}){
  if(document.getElementById("statementPrint"))return;
  const modal=document.createElement("dialog");
  modal.id="statementPrint";
  modal.setAttribute("aria-label","거래명세서 인쇄 메뉴");
  modal.innerHTML=`<div class="buttons">
    <select aria-label="출력 문서" name="document">
      <option value="statement">거래명세서</option>
      ${options.bill?'<option value="bill">청구서</option>':""}
      ${options.logistics?'<option value="dispatch">출고지시서</option><option value="receipt">인수증</option>':""}
    </select>
    <select aria-label="인쇄 구분" name="copies">
      <option value="buyer">공급받는자만 인쇄</option>
      <option value="both">공급자와 공급받는자 인쇄</option>
      <option value="seller">공급자 보관용</option>
    </select>
    <label>인쇄 매수<select name="sets"><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></label>
    <label><input type="checkbox" name="amounts" checked>거래금액 포함</label>
    <label><input type="checkbox" name="total" checked>합계금액 포함</label>
    <button type="button" data-close>닫기</button><button type="button" class="primary" data-print>인쇄</button>
    </div><div class="statementPages"></div>`;
  const pages=modal.querySelector(".statementPages");
  const type=modal.querySelector("[name=document]");
  const showAmounts=modal.querySelector("[name=amounts]"),showTotal=modal.querySelector("[name=total]");
  type.onchange=()=>{
    const priced=type.value==="statement"||type.value==="bill";
    showAmounts.checked=showTotal.checked=priced;
    showTotal.disabled=type.value==="bill";
    modal.querySelector("[name=copies]").value=type.value==="dispatch"?"seller":"buyer";
  };
  function draw(){
    const doc=type.value,sets=Number(modal.querySelector("[name=sets]").value);
    const which=modal.querySelector("[name=copies]").value;
    const amounts=showAmounts.checked,total=showTotal.checked;
    const headers=["거래일","전표번호","구분","품목","수량",...(amounts?["단가","공급가액","세액","합계"]:[])];
    pages.replaceChildren();
    for(let set=1;set<=sets;set++)for(const role of which==="both"?["seller","buyer"]:[which]){
      const page=add(pages,"section");
      add(page,"h2",type.selectedOptions[0].text+" · "+(role==="buyer"?"공급받는자용":"공급자 보관용")+
        (sets>1?"　"+set+" / "+sets:""));
      add(page,"p","공급자　소일브릿지　　 공급받는자　"+party+" 귀중");
      const state=add(page,"p",(canceled?"취소된 원전표 · ":"")+(revision?"보관본 "+revision+"차":"현재 내역"));
      if(canceled)state.className="canceled";
      if(doc!=="statement")add(page,"p","베타 검토용 · 실제 발행, 발송 및 재고 처리는 하지 않습니다.");
      const table=add(page,"table");
      const head=add(add(table,"thead"),"tr");
      for(const name of headers)add(head,"th",name);
      const body=add(table,"tbody");
      for(const values of rows){
        const tr=add(body,"tr");
        headers.forEach((name,i)=>{
          const value=values[i];
          const td=add(tr,"td",typeof value==="number"?fmt(value):value);
          td.dataset.label=name;
        });
      }
      if(total)add(page,"h3",(amounts?"공급가액 "+fmt(subtotal)+"원　세액 "+fmt(tax)+"원　":"")+"합계 "+fmt(subtotal+tax)+"원");
      if(doc==="bill"){
        add(page,"p","조회 시점 반영된 수금·차감　"+fmt(subtotal+tax-BigInt(options.bill))+"원");
        add(page,"h3","청구 잔액　"+fmt(options.bill)+"원");
      }
      if(doc==="receipt"||doc==="dispatch"){
        add(page,"p","반품 반영 거래 수량　"+fmt(options.logistics)+" · 실제 출고·인수 수량은 별도로 확인하세요.");
        const signatures=add(page,"div");
        signatures.className="signLines";
        add(signatures,"span",doc==="receipt"?"인수일":"출고 예정일");
        add(signatures,"span",doc==="receipt"?"인수자 (서명)":"확인자 (서명)");
      }
    }
  }
  modal.onchange=draw;
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.querySelector("[data-print]").onclick=()=>window.print();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  draw();
  modal.showModal();
}

export function statement(db,sale,api,refresh,revision=null){
  if(sale?.kind!=="sale"||sale.state!=="posted")return;
  const history=db.finance.revisions.filter(v=>v.sale_id===sale.id);
  if(sale.reversal_id&&!revision)revision=history[0];
  if(sale.reversal_id&&!revision)return;
  const saved=revision?.document;
  const product=saved||db.finance.products.find(p=>p.id===sale.sku_id);
  const returns=db.finance.entries.filter(e=>e.kind==="sale_return"&&e.target_id===sale.id&&
    e.state==="posted"&&!e.reversal_id).sort((a,b)=>a.price_order-b.price_order);
  let subtotal=0n,tax=0n;
  const lines=saved?.lines||[sale,...returns];
  const rows=lines.map(e=>{
    const sign=e.kind==="sale"?1:-1, base=sign*(e.gross-e.tax);
    subtotal+=BigInt(base);
    tax+=BigInt(sign*e.tax);
    return [e.trade_date,e.reference,sign===1?"매출":"반품",product?.name?product.name+" · "+product.unit:e.memo,
      sign*e.quantity,e.price,base,sign*e.tax,sign*e.gross];
  });
  const {dialog,actions,content,add}=preview(saved?"거래명세서 보관본 "+revision.revision+"차":"거래명세서 미리보기",
    "소일브릿지　→　"+(saved?.party||sale.party)+" 귀중",
    ["거래일","전표번호","구분","품목","수량","단가","공급가액","세액","합계"],rows,
    "공급가액 "+fmt(subtotal)+"원　세액 "+fmt(tax)+"원　합계 "+fmt(subtotal+tax)+"원",
    (sale.reversal_id?"취소된 원전표 ":"원전표 ")+sale.reference+" · 확정 반품 반영 · 수금 제외 · 미발송");
  if(history.length){
    const picker=add(add(content,"label","보관 이력"),"select");
    if(!sale.reversal_id)add(picker,"option","현재 내역").value="";
    for(const v of history){
      const stamp=new Date(Date.parse(v.saved_at)+32400000).toISOString().slice(0,16).replace("T"," ");
      add(picker,"option",v.revision+"차 · "+stamp+" · 담당자 #"+v.actor).value=v.id;
    }
    picker.value=revision?.id||"";
    picker.onchange=()=>statement(db,sale,api,refresh,history.find(v=>v.id===picker.value));
  }
  if(db.permissions.includes("erp_finance_write")){
    add(actions,"button","인쇄 메뉴").onclick=()=>printStatement({
      party:saved?.party||sale.party,rows,subtotal,tax,revision:revision?.revision,canceled:!!sale.reversal_id,add,
      options:statementOptions(sale,lines,db.finance.entries,!!saved)
    });
  }
  if(saved){
    add(content,"p","보관 사유　"+revision.reason);
    return;
  }
  if(!db.permissions.includes("erp_finance_write"))return;
  const ids=lines.map(e=>e.id);
  if(history.length&&JSON.stringify(history[0].document.lines.map(e=>e.id))===JSON.stringify(ids)){
    add(content,"p","최근 보관본과 동일합니다.");
    return;
  }
  const reason=history.length?add(add(content,"label","정정 사유"),"input"):null;
  if(reason){reason.required=true;reason.maxLength=160;}
  const status=add(content,"p");
  status.setAttribute("role","alert");
  const save=add(actions,"button",reason?"정정본 보관":"최초본 보관");
  save.className="primary";
  const request=crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
  save.onclick=async()=>{
    if(save.disabled||reason&&!reason.reportValidity())return;
    const controls=dialog.querySelectorAll("input,select,button");
    controls.forEach(el=>el.disabled=true);
    dialog.oncancel=e=>e.preventDefault();
    try{
      await api({op:"archive_statement",entry:sale.id,actor:db.actor,request,lines:ids,
        version:history[0]?.revision||0,reason:reason?.value||""});
      dialog.close();
      await refresh("거래명세서를 보관했습니다. 외부 발송은 하지 않았습니다.");
    }catch(err){status.textContent=err.message;}
    finally{
      dialog.oncancel=null;
      controls.forEach(el=>el.disabled=false);
    }
  };
}

export function stockReport(db){
  const rows=db.stock.map(s=>[s.warehouse,s.code,s.name,s.unit,s.actual,s.held,s.reserved,
    s.blocked,s.safety,s.available]);
  const low=rows.filter(r=>r.at(-1)<=0).length;
  preview("자체 물류 전체 재고 미리보기","소일브릿지　"+db.asOf.slice(0,16).replace("T"," ")+" 한국 시간 기준",
    ["창고","품목코드","품목","단위","실재고","확정 홀딩","출고예약","검수 대기","안전재고","판매가능"],rows,
    "창고별 품목 "+fmt(rows.length)+"건　판매가능 수량 0 이하 "+fmt(low)+"건",
    "전체 창고 · 검색 조건 제외 · 보고 예정 시각 09:00 / 17:00 · 미발송");
}
