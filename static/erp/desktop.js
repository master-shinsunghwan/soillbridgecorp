// Desktop navigation and read-only journal over the existing ERP snapshot.
const $ = id => document.getElementById(id);
const esc = value => String(value ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;")
  .replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const fmt = value => BigInt(value ?? 0).toLocaleString("ko-KR");
const dateKst = () => new Date(Date.now()+32400000).toISOString().slice(0,10);
const kinds = {sale:"매출",purchase:"매입",sale_return:"반입",purchase_return:"반출",
  sale_refund:"환불 출금",purchase_refund:"환불 입금",sale_credit:"매출 차감",purchase_credit:"매입 차감",
  receipt:"입금",payment:"출금",income:"입금",expense:"출금"};
const accounts = {sale:"매출",purchase:"매입",sale_return:"매출",purchase_return:"매입",
  sale_refund:"반품 환불",purchase_refund:"반품 환불",sale_credit:"반품 이월",purchase_credit:"반품 이월",
  receipt:"외상매출",payment:"외상매입",income:"기타 입금",expense:"기타 출금"};
const route = (text,tab,action="") => `<button data-route="${tab}" data-task="${action}">${esc(text)}</button>`;

export function menus(labels, navigate, refresh) {
  const groups = [
    ["기초관리",["거래처","parties"],["품목관리 대장","products"],["장부 추가","cash","book"]],
    ["회계관리",["입출내역 관리","journal"],["입출금 장부","cash"],["거래처 원장","ledger"],["통장 대조","cash","bank"]],
    ["재무보고",["미수·미지급","ledger","outstanding"],["매입·매출 분석","ledger","profit"]],
    ["회계보고",["정산 대조","ledger","compare"],["거래명세서·안내장","ledger","documents"]],
    ["재고물류",["물류관리대장","moves"],["품목관리 대장","products"],["재고관리","stock"],["업체별 홀딩","holds"],["주문·출고","orders"]],
    ["물류보고",["재고 수불부","moves"],["전체 재고 보고","stock","report"],["정기 보고","stock","scheduled"]],
    ["영업관리",["발주모아 연동","ledger","balju"],["주문·출고","orders"],["거래처 원장","ledger"]]
  ];
  const bar=$("menuBar");
  bar.innerHTML=groups.map(([group,...links])=>{
    const buttons=links.filter(([,tab,task])=>labels[tab] && (task!=="book"||labels.canWrite)).map(args=>route(...args)).join("");
    return buttons?`<details><summary>${group}</summary><div>${buttons}</div></details>`:"";
  }).join("");
  const close=except=>bar.querySelectorAll("details[open]").forEach(d=>{if(d!==except)d.open=false;});
  document.addEventListener("click",e=>{
    close(e.target.closest("summary")?.parentElement);
    const b=e.target.closest("[data-route]");
    if(b)navigate(b.dataset.route,b.dataset.task,b.dataset.value);
  });
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"){bar.querySelector("details[open] summary")?.focus();close();}
  });
  $("treeReload").onclick=()=>{ $("treeSearch").value=""; filterTree(); refresh(); };
  $("treeSearch").oninput=filterTree;
}
function filterTree(){
  const q=$("treeSearch").value.trim().toLowerCase();
  for (const el of $("tree").querySelectorAll("button")) el.hidden=!el.textContent.toLowerCase().includes(q);
  for (const d of $("tree").querySelectorAll("details")){
    if(q) d.open=!!d.querySelector("button:not([hidden])");
  }
}

export function tree(data,mode,v,labels,warehouses){
  const box=$("tree");
  if(box.dataset.mode!==mode)$("treeSearch").value="";
  box.dataset.mode=mode;
  const finance=["journal","cash","ledger"].includes(mode);
  if(data.finance){
    const partyById=new Map(data.parties.map(p=>[p.id,p.name+" · "+p.code]));
    const byEntry=new Map(data.finance.entries.map(r=>[r.id,r.party_id]));
    const ids=[...new Set(data.finance.activity.map(r=>byEntry.get(r.id)).filter(id=>partyById.has(id)))].slice(0,10);
    $("recentGrid").innerHTML=ids.map(id=>`<button data-route="ledger" data-task="scope" data-value="${esc(id)}" title="${esc(partyById.get(id))}">${esc(partyById.get(id))}</button>`).join("")||"<small>확정된 거래가 없습니다.</small>";
  }
  document.querySelector("aside h3").textContent=finance?"입출내역관리 메뉴":mode==="products"?"품목관리 대장":"물류관리대장";
  const branch=(title,tab,list)=>!labels[tab]?"":`<details ${mode===tab?"open":""}><summary>${title}</summary>`+
    [["","전체 "+title],...list].map(([id,name])=>`<button data-route="${tab}" data-task="scope" data-value="${esc(id)}" class="${mode===tab&&(v.scope||"")===id?"active":""}">${esc(name)}</button>`).join("")+"</details>";
  const dates=tab=>["오늘 거래내역","일일 거래내역","기간 거래내역"].map((label,i)=>
    `<button data-route="${tab}" data-task="date" data-value="${i}" class="${mode===tab&&v.period===String(i)?"active":""}">${label}</button>`).join("");
  if(finance){
    box.innerHTML=(labels.journal?dates("journal"):"")+branch("입출금 장부","cash",data.finance.books.map(b=>[b.id,b.name]))+
      branch("거래처 원장","ledger",data.parties.map(p=>[p.id,
        (p.trade_side==="sale"?"매출처":p.trade_side==="purchase"?"매입처":"기존")+" · "+p.name+" · "+p.code]))+
      route("미확정 초안","ledger","drafts")+route("통장 대조","cash","bank")+route("정산 대조","ledger","compare");
  }else{
    const movementBranch=(title,task,options)=>`<details><summary>${title}</summary>`+
      options.map(([key,label])=>`<button data-route="moves" data-task="${task}" data-value="${esc(key)}">${esc(label)}</button>`).join("")+
      (options.length?"":"<small>최근 수불내역 없음</small>")+"</details>";
    const parties=[...new Set(data.moves.map(m=>m.party).filter(Boolean))];
    box.innerHTML=(labels.moves?dates("moves")+
      movementBranch("품목별 물류내역","moveSku",data.stock.map(s=>[s.id,s.code+" · "+s.name+" · "+s.warehouse]))+
      movementBranch("거래처별 물류내역","moveParty",parties.map(p=>[p,p])):"")+
      [["products","품목관리 대장"],["stock","재고관리"],["holds","업체별 홀딩"],["orders","주문·출고"]]
      .filter(([tab])=>labels[tab]).map(([tab,title])=>`<button data-route="${tab}" class="${tab===mode?"active":""}">${title}</button>`).join("")+
      (labels.stock?"<h3>창고별 조회</h3>"+["",...warehouses].map(w=>`<button data-wh="${esc(w)}" class="${v.warehouse===w?"active":""}">${esc(w||"전체 창고")}</button>`).join(""):"");
  }
  filterTree();
}

export function matchesColumns(values, filters={}) {
  return Object.entries(filters).every(([i,q])=>!q||String(values[i]??"").toLowerCase().replaceAll(",","").includes(q.trim().toLowerCase().replaceAll(",","")));
}
export function columnRow(headings, filters={}){
  return '<tr class="colSearch">'+headings.map((h,i)=>{
    const title=esc(h.replace(/^>/,""));
    return `<th><input type="search" data-column="${i}" aria-label="${title} 검색" placeholder="${title} 검색" value="${esc(filters[i])}"></th>`;
  }).join("")+"</tr>";
}
export function bindColumns(container,state,draw){
  container.oninput=e=>{
    if(e.target.dataset.column===undefined||e.isComposing)return;
    const input=e.target, col=input.dataset.column;
    (state.filters??={})[col]=input.value;
    const pos=input.selectionStart, left=container.scrollLeft;
    state.scroll=0;
    draw();
    const next=container.querySelector(`[data-column="${col}"]`);
    next?.focus({preventScroll:true});
    next?.setSelectionRange(pos,pos);
    container.scrollLeft=left;
  };
  container.oncompositionend=e=>{
    if(e.target.dataset.column!==undefined)e.target.dispatchEvent(new Event("input",{bubbles:true}));
  };
}

export function setPeriod(state,period){
  const today=dateKst();
  Object.assign(state,{period,from:period==="2"?"":today,to:period==="2"?"":today,scroll:0,query:"",filters:{}});
}
export function journalRow(r){
  const factor=r.factor===-1?-1:1;
  const amount=BigInt(r.gross)*BigInt(factor)*BigInt(r.kind.endsWith("_return")?-1:1);
  const incoming=["purchase","sale_return","receipt","income","purchase_refund"].includes(r.kind);
  if(r.kind.endsWith("_credit"))return [r.effective_on,r.party,(factor<0?"취소 ":"")+kinds[r.kind],
    accounts[r.kind],r.memo,fmt(amount)+"원 · 장부 차감","","",r.reference];
  return [r.effective_on,r.party||r.book,(factor<0?"취소 ":"")+kinds[r.kind],accounts[r.kind],r.memo,
    r.party&&r.book?r.book:r.reason||r.balju_order||"",incoming?fmt(amount):"",incoming?"":fmt(amount),r.reference];
}

export function daybook(db,v,navigate,refresh){
  const area=$("daybook");
  if(v.period===undefined||(v.period==="0"&&v.from!==dateKst()))setPeriod(v,"0");
  const entries=new Map(db.finance.entries.map(r=>[r.id,r]));
  const products=new Map(db.finance.products.map(r=>[r.id,r]));
  const source=db.finance.activity.map(a=>({...entries.get(a.id),...a})).reverse();
  const headers=["일자","장부명","구분","계정과목","적요","비고","입고입금액","출고출금액","전표번호"];
  area.innerHTML=`<div class="journalBar"><strong>${["오늘 거래내역","일일 거래내역","기간 거래내역"][v.period]}</strong>
    <input type="date" aria-label="시작일" id="dayFrom" value="${esc(v.from)}"><input type="date" aria-label="종료일" id="dayTo" value="${esc(v.to)}">
    <button id="dayAll">전체 기간</button><button id="dayToday">오늘</button><button id="dayReload">조회</button>
    <input type="search" id="daySearch" placeholder="검색" aria-label="거래 검색" value="${esc(v.query)}">
    ${db.permissions.includes("erp_finance_write")?route("매입·매출 (F2)","ledger","add")+route("입출금 추가","cash","add"):""}
    <button id="dayPrint">인쇄</button></div>
    <div id="dayList"></div><div id="daySum"></div><div id="dayItems"></div>`;
  const list=$("dayList");
  let rows=[];
  function choose(i){
    const r=rows[i], product=products.get(r?.sku_id);
    v.id=r?.id;v.factor=r?.factor;
    list.querySelectorAll("[data-day]").forEach(el=>el.classList.toggle("selected",Number(el.dataset.day)===i));
    const item=r&&!r.book_id&&!r.credit_source_id;
    const amount=item?BigInt(r.gross)-BigInt(r.tax||0):0n;
    $("dayItems").innerHTML=`<table><thead><tr>${["품목번호","품목명","수량","단가","금액","세액","참고사항"].map(h=>"<th>"+h+"</th>").join("")}</tr></thead>
      <tbody>${item?`<tr><td>${esc(product?.code)}</td><td>${esc(product?.name||"미지정")}</td><td>${fmt(r.quantity)}</td><td>${fmt(r.price)}</td><td>${fmt(amount)}</td><td>${fmt(r.tax)}</td><td>${esc(r.memo)}</td></tr>`:""}</tbody></table>
      <div class="lineTotal">${r?esc(r.reference)+"　"+esc(kinds[r.kind])+(r.factor<0?" 취소":"")+"　":" "}소계　${item?fmt(amount)+"원　세액 "+fmt(r.tax)+"원":"—"}
      ${r?'<button id="sourceEntry">원전표 보기</button>':""}</div>`;
    if(r)$("sourceEntry").onclick=()=>navigate(r.party_id?"ledger":"cash","entry",r.id);
  }
  function display(){
    const q=v.query.trim().toLowerCase();
    rows=source.filter(r=>(!v.from||r.effective_on>=v.from)&&(!v.to||r.effective_on<=v.to)&&
      matchesColumns(journalRow(r),v.filters)&&[...journalRow(r),products.get(r.sku_id)?.name].some(s=>String(s||"").toLowerCase().includes(q)));
    const sum=i=>fmt(rows.reduce((n,r)=>n+BigInt(journalRow(r)[i].replaceAll(",","")||0),0n));
    list.innerHTML=`<table><thead><tr>${headers.map(h=>"<th>"+h+"</th>").join("")}</tr>${columnRow(headers,v.filters)}</thead><tbody>`+
      rows.map((r,i)=>`<tr tabindex="0" data-day="${i}">`+journalRow(r).map((s,j)=>`<td class="${j===6?"num incoming":j===7?"num outgoing":""}">${esc(s)}</td>`).join("")+"</tr>").join("")+
      "</tbody></table>"+(rows.length?"":'<div class="empty">'+(v.from>v.to&&v.to?"조회 기간을 확인하세요.":"해당 조건의 확정 거래가 없습니다. 전체 기간을 선택해 보세요.")+"</div>");
    $("daySum").textContent=`${rows.length}건　 입고입금액　${sum(6)}　 출고출금액　${sum(7)}　 ·　거래·결제 합산, 통장 잔액과 구분`;
    choose(Math.max(0,rows.findIndex(r=>r.id===v.id&&r.factor===v.factor)));
    list.scrollTop=v.scroll;
    $("clock").textContent="한국 시간 "+db.asOf.slice(0,16).replace("T"," ")+" 기준　·　확정 거래 "+rows.length+"건";
  }
  $("dayFrom").onchange=e=>{
    v.from=e.target.value;
    if(v.period!=="2"){v.period="1";v.to=v.from;}
    navigate("journal");
  };
  $("dayTo").onchange=e=>{v.to=e.target.value;v.period="2";navigate("journal");};
  $("daySearch").oninput=e=>{v.query=e.target.value;display();};
  $("dayAll").onclick=()=>navigate("journal","date","2");
  $("dayToday").onclick=()=>navigate("journal","date","0");
  $("dayPrint").onclick=()=>window.print();
  $("dayReload").onclick=()=>refresh();
  list.onscroll=()=>{v.scroll=list.scrollTop;};
  list.onclick=e=>{const tr=e.target.closest("[data-day]");if(tr)choose(Number(tr.dataset.day));};
  list.ondblclick=e=>{if(e.target.closest("[data-day]"))$("sourceEntry")?.click();};
  list.onkeydown=e=>{if(e.key==="Enter"&&e.target.matches("[data-day]")){e.target.click();$("sourceEntry")?.click();}};
  bindColumns(list,v,display);
  display();
}
