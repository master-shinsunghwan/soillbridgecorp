const $=id=>document.getElementById(id);
const columns=["선택","주문번호","상품 고유번호","매출처","품목","수량","출고일","처리 예정 · 확인 사유"];

export function orderImport(db,warehouse,refresh){
  const dialog=$("orderImport"), wh=$("importWarehouse"), file=$("importFile");
  const check=$("importCheck"), close=$("importClose"), save=$("importSave");
  const rows=$("importRows"), all=$("importAll"), confirm=$("importConfirm");
  let version="", busy=false;
  const inputs=()=>Array.from(rows.querySelectorAll("input"));
  const selected=()=>inputs().filter(el=>el.checked).map(el=>Number(el.value));
  function status(message,error=false){
    $("importStatus").setAttribute("role",error?"alert":"status");
    $("importStatus").textContent=message;
  }
  function sync(){
    const count=selected().length;
    all.checked=!!count&&count===inputs().length;
    all.indeterminate=count>0&&!all.checked;
    save.textContent=count+"건 선택 반영";
    save.disabled=busy||count===0||count>100||!confirm.checked;
    check.disabled=busy||!wh.value||!file.files.length;
  }
  function clear(){
    rows.replaceChildren();
    rows.hidden=$("importReview").hidden=true;
    version="";
    confirm.checked=false;
    status("");
    sync();
  }
  function render(result){
    clear();
    version=result.version;
    const table=document.createElement("table"), head=table.createTHead().insertRow();
    for(const label of columns){
      const th=document.createElement("th");
      th.textContent=label;
      head.append(th);
    }
    const body=table.createTBody();
    for(const r of result.rows){
      const tr=body.insertRow();
      const values=["",r.order,r.uid,r.saleName,r.sku+(r.name?" · "+r.name:""),r.qty,r.shipped||"—",r.label||r.reason];
      values.forEach((value,i)=>{
        const cell=tr.insertCell();
        cell.dataset.label=columns[i];
        cell.textContent=value;
        if(!i&&r.action){
          const box=document.createElement("input");
          box.type="checkbox";
          box.value=r.row;
          box.setAttribute("aria-label",r.uid+" 선택");
          cell.append(box);
        }
      });
      if(r.parts?.length){
        for(const part of r.parts){
          const detail=document.createElement("div");
          const source=part.holdCount?"홀딩 잔량 "+part.held:"판매가능 "+part.available;
          detail.textContent=part.code+" · "+part.name+"　필요 "+part.qty+part.unit+" / "+source+part.unit+
            (part.holdCount>1?" · 복수 홀딩":part.hold&&r.action?" · 홀딩 전환":"");
          tr.lastElementChild.append(detail);
        }
      }
      if(!r.action)tr.lastElementChild.className="skip";
    }
    rows.append(table);
    rows.hidden=false;
    const n=inputs().length;
    $("importReview").hidden=!n;
    status("전체 "+result.rows.length+"건 · 반영 가능 "+n+"건 · 확인 필요 "+(result.rows.length-n)+"건");
  }
  async function send(mode){
    if(busy||!wh.value||!file.files.length)return;
    const applying=mode==="apply";
    if(applying&&(!version||save.disabled))return;
    if(!applying)clear();
    busy=true;
    dialog.querySelectorAll("button,input,select").forEach(el=>el.disabled=true);
    status(applying?"선택한 재고를 반영하고 있습니다.":"주문과 재고를 대조하고 있습니다.");
    try{
      const headers={"Content-Type":"application/octet-stream","X-Workhub-ERP":"1",
        "X-Workhub-Actor":String(db.actor),"X-Workhub-Inventory":mode,
        "X-Workhub-Warehouse":encodeURIComponent(wh.value)};
      if(applying){
        headers["X-Workhub-Review"]=version;
        headers["X-Workhub-Rows"]=JSON.stringify(selected());
      }
      const res=await fetch("/api/erp/balju",{method:"POST",headers,body:file.files[0]});
      const result=await res.json();
      if(!res.ok)throw new Error(result.error||"주문을 다시 확인하세요.");
      if(!applying)return render(result);
      clear();
      file.value="";
      const message="발주모아 주문 "+result.applied+"건 재고 반영 완료";
      status(message);
      await refresh(message);
    }catch(e){
      clear();
      status(e.message+(applying?" 처리 내역을 확인한 뒤 다시 대조하세요.":""),true);
    }finally{
      busy=false;
      dialog.querySelectorAll("button,input,select").forEach(el=>el.disabled=false);
      sync();
    }
  }
  wh.replaceChildren(new Option("창고 선택",""));
  for(const name of new Set(db.stock.map(s=>s.warehouse)))wh.add(new Option(name,name));
  wh.value=warehouse||"";
  file.value="";
  wh.onchange=file.onchange=clear;
  rows.onchange=()=>{confirm.checked=false;sync();};
  all.onchange=()=>{
    inputs().forEach((el,i)=>el.checked=all.checked&&i<100);
    confirm.checked=false;
    sync();
  };
  confirm.onchange=sync;
  check.onclick=()=>send("preview");
  save.onclick=()=>send("apply");
  close.onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  dialog.onclose=()=>{file.value="";clear();wh.replaceChildren();};
  clear();
  dialog.showModal();
}
