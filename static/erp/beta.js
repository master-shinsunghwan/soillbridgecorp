// Loaded only by the isolated beta. Candidate values are rendered as text.
import {candidateStock} from "./stock.js";
const byId = id => document.getElementById(id);
byId("home").onclick = null;
const modal = document.createElement("dialog");
modal.id = "feed";
modal.setAttribute("aria-labelledby", "feedTitle");
modal.innerHTML = `
  <div class="feedHeading"><h2 id="feedTitle">발주모아 주문 후보</h2>
  <button id="feedClose">닫기</button></div>
  <p>업로드일 기준 · 실제 주문 조회 전용 · 출고 초안은 주문·단가 파일에서 작성</p>
  <div class="feedFilters">
    <select id="feedDay" aria-label="업로드일"><option value="0">오늘</option><option value="1">어제</option><option value="">이틀 전체</option></select>
    <select id="feedState" aria-label="조회 구분"><option value="candidate">주문 후보</option><option value="check">금액·매칭 확인</option><option value="special">개별단가 적용</option><option value="invoice">송장번호 미확인</option><option value="split">정산 상태 다름</option><option value="excluded">제외 내역</option><option value="all">전체 상태</option></select>
    <input type="search" id="feedQuery" aria-label="발주모아 검색" placeholder="주문 · 품목 · 판매사:코드 · 공급사:코드">
    <button id="feedRefresh">다시 보기</button>
  </div>
  <div class="feedStock"><select id="feedWarehouse" aria-label="재고 대조 창고"></select>
    <small id="feedStockInfo"></small></div>
  <p id="feedStatus" role="status"></p><b id="feedCount"></b>
  <div id="feedRows"></div>
  <small>한국 시간 · 약 5분마다 조회 · 송장 변경일은 출고일과 다를 수 있습니다. 금액은 API 원값이며 재고와 장부에는 반영하지 않습니다.</small>`;
document.body.append(modal);
let data = null;
let inventory=null;
function setInventory(snapshot){
  const picker=byId("feedWarehouse"),previous=picker.value;
  inventory=snapshot?.permissions?.includes("erp_view")&&Array.isArray(snapshot.stock)&&Array.isArray(snapshot.orders)?snapshot:null;
  picker.replaceChildren(new Option("재고 대조 창고 선택",""));
  picker.disabled=!inventory;
  if(!inventory)return;
  const warehouses=[...new Set(inventory.stock.map(r=>r.warehouse))].sort((a,b)=>a.localeCompare(b,"ko"));
  for(const name of warehouses)picker.add(new Option(name,name));
  picker.value=warehouses.includes(previous)?previous:!previous&&warehouses.length===1?warehouses[0]:"";
}
const day = offset => new Date(Date.now() + (9 - 24 * offset)*3600000).toISOString().slice(0,10);
const money = n => n == null ? "확인 필요" : n.toLocaleString("ko-KR")+"원";
const stamp = s => s ? s.slice(0,16).replace("T"," ") : "없음";
const check = r => !r.matched || r.saleSupplyAmt == null || r.supplyAmt == null || r.saleAmt == null;
const split = r => typeof r.sellerSettled==="boolean" && typeof r.supplierSettled==="boolean" &&
  r.sellerSettled!==r.supplierSettled;
const flag = (v,yes,no) => v===true ? yes : v===false ? no : "미확인";
const account = (v,date) => flag(v,"정산","미정산")+(date?" ("+date+")":"");
function accepts(r,filter){
  if(filter==="all")return true;
  if(filter==="excluded")return !r.eligible;
  if(!r.eligible)return false;
  if(filter==="special")return r.special===true;
  if(filter==="invoice")return r.hasInvoice!==true;
  if(filter==="split")return split(r);
  return filter==="candidate"||filter==="check"&&check(r);
}
function matchesOrder(query){
  const code=/^(판매사|공급사)[:：](.*)$/.exec(query);
  if(code){
    const id=code[2].trim(),key=code[1]==="판매사"?"seller_idx":"supply_idx";
    return r=>!!id&&r[key]===id;
  }
  return r=>[r.order_num,r.order_num_id,r.mg_code,r.mg_name,r.opt_name,r.opt_code]
    .some(x=>x.toLowerCase().includes(query));
}
function render() {
  if (!data) return;
  const d = byId("feedDay").value, filter = byId("feedState").value;
  const query = byId("feedQuery").value.trim().toLowerCase();
  const period=data.rows.filter(r=>d===""||r.day===day(Number(d)));
  const matches=matchesOrder(query);
  const rows=period.filter(r=>accepts(r,filter)&&matches(r));
  const stale = data.error || !Number.isFinite(Date.parse(data.success)) || Date.now()-Date.parse(data.success)>720000;
  const warehouse=byId("feedWarehouse").value;
  const plans=!stale&&warehouse&&inventory?candidateStock(period,inventory,warehouse):null;
  byId("feedStockInfo").textContent=stale?"최신 주문 조회 후 재고를 대조합니다.":
    !inventory?"재고 조회 불가 · 주문만 표시":!warehouse?"창고를 선택하면 구성품별 소요량을 확인할 수 있습니다.":
    "선택 기간 전체 후보 기준 · 검색과 무관 · 기존 주문행 및 매칭 미확인 제외 · 홀딩 전환 전";
  byId("feedStatus").classList.toggle("warn", stale);
  byId("feedStatus").textContent = (stale ? "최신 조회 확인 필요 · " : "")+"마지막 성공 "+stamp(data.success)+" KST";
  byId("feedCount").textContent = "주문 "+new Set(rows.map(r=>r.order_num)).size+"건 · 상품 "+rows.length+"행 · 수량 "+rows.reduce((s,r)=>s+r.qty,0).toLocaleString("ko-KR");
  const container = byId("feedRows");
  container.replaceChildren();
  if (!rows.length) container.textContent = stale ? "조회 상태와 선택 조건을 확인해 주세요." : "조건에 맞는 주문이 없습니다.";
  for (const r of rows) {
    const row = document.createElement("div");
    const cell = (tag,text,warn=false) => {
      const node = document.createElement(tag);
      node.textContent = text;
      if(warn) node.className = "warn";
      row.append(node);
    };
    cell("strong", (r.mg_name || "상품명 없음") + (r.opt_name ? " / "+r.opt_name : ""));
    cell("b", r.qty+"개 · "+r.state+(r.eligible ? "" : " · 제외"), !r.eligible);
    cell("span", "주문 "+r.order_num+" · 고유번호 "+r.order_num_id);
    cell("span", "상품 "+(r.mg_code||"미확인")+" · 옵션 "+(r.opt_code||"없음")+(r.matched?"":" · 매칭 확인"), !r.matched);
    cell("small", "업로드 "+r.day+" · 주문일 "+(r.ordered||"미확인"));
    cell("small", "송장번호 "+flag(r.hasInvoice,"있음","없음")+(r.invoiceChanged?" · 등록/수정 "+r.invoiceChanged:""));
    cell("small", "판매사 "+(r.seller_idx||"미확인")+" · "+account(r.sellerSettled,r.sellerDate),split(r));
    cell("small", "공급사 "+(r.supply_idx||"미확인")+" · "+account(r.supplierSettled,r.supplierDate),split(r));
    cell("small", "소비자금액 "+money(r.saleAmt)+" · 개별단가 "+flag(r.special,"적용","미적용"),r.saleAmt==null);
    cell("small", "판매공급가 "+money(r.saleSupplyAmt)+" · 공급가 "+money(r.supplyAmt),check(r));
    const plan=plans?.get(r);
    if(plan){
      const block=document.createElement("div");
      block.className="feedNeeds";
      if(plan.reason){
        block.textContent=plan.reason;
        block.classList.add("warn");
      }else{
        const label=document.createElement("b");
        label.textContent=plan.set?"세트 구성품 "+plan.items.length+"종":"일반 품목";
        block.append(label);
        for(const {item,need,total,short} of plan.items){
          const detail=document.createElement("span");
          const qty=n=>n.toLocaleString("ko-KR")+item.unit;
          detail.className="feedPart";
          const fields=[item.code+" · "+item.name,"이 주문 "+qty(need),"전체 필요 "+qty(total),
            "판매가능 "+qty(item.available),"부족 "+qty(short)];
          for(const text of fields){
            const field=document.createElement("span");
            field.textContent=text;
            detail.append(field);
          }
          if(short>0n)detail.lastElementChild.className="warn";
          block.append(detail);
        }
      }
      row.append(block);
    }
    container.append(row);
  }
}
let fetching = false;
async function refresh() {
  if (fetching) return;
  fetching = true;
  try {
    const res = await fetch("/api/beta/orders", {cache:"no-store"});
    if (res.status === 401) { location.replace("/login"); return; }
    if (!res.ok) throw Error();
    const next = await res.json();
    try{
      const response=await fetch("/api/erp",{cache:"no-store"});
      if(response.status===401){location.replace("/login");return;}
      const db=response.ok?await response.json():null;
      setInventory(db&&{stock:db.stock,orders:db.orders?.map(r=>({line_ref:r.line_ref})),
        permissions:db.permissions,componentRecipes:db.componentRecipes});
    }catch{setInventory(null);}
    data=next;
    render();
  } catch {
    if(data) { data.error=true; render(); }
    byId("feedStatus").textContent = "연결 실패 · 최신 자료를 확인할 수 없습니다.";
  } finally { fetching = false; }
}
byId("liveOrders").onclick = () => { modal.showModal(); refresh(); };
byId("feedClose").onclick = () => modal.close();
byId("feedRefresh").onclick = refresh;
for (const id of ["feedDay","feedState","feedQuery","feedWarehouse"]) byId(id).oninput = render;
setInterval(()=>{ if(modal.open && !document.hidden) refresh(); }, 30000);
window.addEventListener("pageshow", e=>{ if(e.persisted) location.reload(); });
