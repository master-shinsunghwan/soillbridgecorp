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
  dialog.showModal();
  dialog.scrollTop=0;
}

export function statement(db,sale){
  if(sale?.kind!=="sale"||sale.state!=="posted"||sale.reversal_id)return;
  const product=db.finance.products.find(p=>p.id===sale.sku_id);
  const returns=db.finance.entries.filter(e=>e.kind==="sale_return"&&e.target_id===sale.id&&
    e.state==="posted"&&!e.reversal_id).sort((a,b)=>a.price_order-b.price_order);
  let subtotal=0n,tax=0n;
  const rows=[sale,...returns].map(e=>{
    const sign=e.kind==="sale"?1:-1, base=sign*(e.gross-e.tax);
    subtotal+=BigInt(base);
    tax+=BigInt(sign*e.tax);
    return [e.trade_date,e.reference,sign===1?"매출":"반품",product?product.name+" · "+product.unit:e.memo,
      sign*e.quantity,e.price,base,sign*e.tax,sign*e.gross];
  });
  preview("거래명세서 미리보기","소일브릿지　→　"+sale.party+" 귀중",
    ["거래일","전표번호","구분","품목","수량","단가","공급가액","세액","합계"],rows,
    "공급가액 "+fmt(subtotal)+"원　세액 "+fmt(tax)+"원　합계 "+fmt(subtotal+tax)+"원",
    "원전표 "+sale.reference+" · 확정 반품 반영 · 수금 제외 · 미발송");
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
