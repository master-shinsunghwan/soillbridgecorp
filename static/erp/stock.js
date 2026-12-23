const $=id=>document.getElementById(id);
const local=t=>new Date(new Date(t).getTime()+32400000).toISOString().slice(0,19).replace("T"," ");
export const levelLabel={empty:"판매 불가",low:"보충 필요",ok:"정상"};
export const holdLabel=(r,states)=>r.autoReleased?"자동 해제":r.soon?"만료 임박":states[r.status];
export const signalMatch=(r,key)=>!key||(["soon","recent"].includes(key)?r[key]:r.level===key);

export async function downloadStockSheet(data){
  const res=await fetch("/api/erp",{method:"POST",headers:{"Content-Type":"application/json","X-Workhub-ERP":"1"},
    body:JSON.stringify(data)});
  if(!res.ok)throw new Error((await res.json()).error||"보고서를 내려받을 수 없습니다.");
  if(!res.headers.get("Content-Type")?.includes("spreadsheetml"))throw new Error("로그인 상태를 확인하세요.");
  const url=URL.createObjectURL(await res.blob()), link=document.createElement("a");
  link.download=decodeURIComponent(res.headers.get("Content-Disposition")?.split("''")[1]||"재고보고.xlsx");
  link.href=url;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

export function updateTime(t){
  const el=$("stockTime");
  if(el){
    el.textContent=t?"한국 "+local(t).slice(11)+" · 5초 갱신":"조회 지연 · 새로고침 필요";
    el.classList.toggle("stale",!t);
  }
}
export function signals(db,selected,lastStockCheck){
  const groups=[
    ["empty","판매 불가",db.stock],["low","보충 필요",db.stock],
    ["soon","만료 임박",db.holds],["recent","자동 해제",db.holds]
  ];
  $("stockSignals").innerHTML=groups.map(([key,title,rows])=>{
    const count=rows.filter(r=>signalMatch(r,key)).length;
    return `<button data-signal="${key}" aria-pressed="${selected===key}" class="${count?"counted":""}">${title} <b>${count}</b></button>`;
  }).join("")+'<small>전체 창고 · 만료 전후 24시간</small><small id="stockTime"></small>';
  updateTime(lastStockCheck);
}

export async function openReports(db,api,escapeHTML){
  const dialog=$("stockDialog"), body=$("stockBody"), error=$("stockError"), download=$("stockDownload");
  if(dialog.open)return;
  const actor=db.actor;
  let busy=false;
  const lock=value=>{
    busy=value;
    $("stockClose").disabled=value;
    download.disabled=value;
    body.querySelectorAll("input,select,button").forEach(el=>el.disabled=value);
  };
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  $("stockClose").onclick=()=>dialog.close();
  dialog.onclose=()=>{body.replaceChildren();download.onclick=null;};
  body.textContent="전체 창고 재고를 불러오고 있습니다.";
  error.textContent="";
  dialog.showModal();
  lock(true);
  let result;
  try{
    result=await api({op:"stock_reports",actor});
    if(result.actor!==actor||String(db.permissions)!==String(result.permissions)){location.reload();return;}
  }catch(e){
    error.textContent=e.message;
    lock(false);
    download.disabled=true;
    return;
  }
  const {current,history,scheduled,recipients}=result;
  const reports=[current,...history];
  body.innerHTML=`<div class="scheduleLine">매일 09:00 · 17:00 (한국) <b>${scheduled?"자동 생성 설정 켜짐":"자동 생성 꺼짐"}</b></div>
    <label>보고 기준<select id="stockSlot"><option value="0">현재 재고 · 전체 창고</option>${history.map((r,i)=>
      `<option value="${i+1}">${local(r.slot).slice(0,16)} 정기 보고</option>`).join("")}</select></label>
    <div id="stockStats"></div>
    ${recipients?`<h3>카카오톡 개별 미리보기</h3><div id="stockStaff">${recipients.staff.map(u=>
      `<label><input type="checkbox" value="${u.id}" ${u.selected?"checked":""}>${escapeHTML(u.name)} #${u.id}</label>`).join("")}</div>
    <div class="staffLine"><span id="staffStatus" role="status"></span><button id="staffSave">직원 지정 저장</button></div>
    <div id="stockMessages"></div>`:""}
    <small>엑셀은 전체 창고 기준입니다. 현재 재고는 내려받는 시점에 다시 조회합니다. 실제 카카오톡 발송은 하지 않습니다.</small>`;
  const report=()=>reports[Number($("stockSlot").value)];
  const checked=()=>Array.from(body.querySelectorAll("input:checked"),el=>Number(el.value));
  function render(){
    const {summary:s,observed_at,filename}=report();
    const time=local(observed_at);
    const message=`${time} 기준 · 창고별 품목 ${s.total}건\n판매 불가 ${s.empty}건 · 보충 필요 ${s.low}건\n홀딩 만료 임박 ${s.soon}건 · 자동 해제 ${s.released}건`;
    $("stockStats").textContent=message;
    if(!recipients)return;
    const ids=checked();
    $("staffStatus").textContent=ids.length+"명 선택";
    $("stockMessages").replaceChildren();
    for(const u of recipients.staff.filter(user=>ids.includes(user.id))){
      const preview=document.createElement("p");
      preview.textContent=`${u.name} 님 · 소일브릿지 재고 보고\n${message}\n첨부 예정  ${filename||"전체 재고 엑셀"}`;
      $("stockMessages").append(preview);
    }
  }
  body.onchange=render;
  render();
  if(recipients)$("staffSave").onclick=async()=>{
    const staff=checked();
    lock(true);
    error.textContent="";
    try{
      const request=crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
      const saved=await api({op:"stock_recipients",actor,request,staff,version:recipients.version});
      recipients.version=saved.version;
      $("staffStatus").textContent=staff.length+"명 저장 완료 · 미발송";
    }catch(e){error.textContent=e.message;}
    finally{lock(false);}
  };
  download.onclick=async()=>{
    lock(true);
    error.textContent="";
    try{
      await downloadStockSheet({op:"stock_xlsx",actor,slot:report().slot||"now"});
    }catch(e){error.textContent=e.message;}
    finally{lock(false);}
  };
  lock(false);
}
