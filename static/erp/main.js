import {planEditor} from "./receivables.js";
import * as lucide from "/lucide/dist/esm/lucide.js";
import {orderInputLimit,checkedInventoryHolds,ledgerUI,setParentVouchers,ledgerEntryShortcut,copySelectedSlips,journalCopyBook,recordedPriceBasis,balanceCheck,partyInfo,showEntryHistory,discardedPreview,movementTradeDefaults,movementStatementLookup,movementCopySource,movementCopyError,slipMemos,privateSlipAction,warehouseKitCapacity,voucherStockLabels} from "./ledger.js";
import {alignLedgerSelection,menus,tree,daybook,journalActionKey,focusJournalTree,setPeriod,bindSearchInput,bindColumns,columnRow,matchesColumns,slipSearch,sameProductHistoryScope,productPrint,productTypeMatch,itemReport,checkedPartyBalances,productAliasIndex,productAliases,productBrandMatch,productCatalogMatch,compareCatalogCodes,openBookFavorites,ledgerMatcher,bindLookupSteps} from "./desktop.js";
import {bindShippingDay,readInitialCategory,componentPreview,componentFulfilment,orderVouchers,voucherReview,journalVoucherReview,sortVoucherReview,voucherAmounts,shippingState,orderMatches,orderCategoryNames,orderRowSearch,holdRowSearch,transferRowSearch,orderStatus,orderStateMarkup,orderReturnLimit,reviewedOrderReturn,sortOrderRows,copyOrder,
  movementPostingTone,movementPreferences,movementScope,reportMovement,movementPrintRows,movementFields,movementField,movementSortFields,movementSort,isMovementPrice,movementMeasure} from "./stock.js";
import {rankPreview,gradeSettingsDialog,suggestedGrades,productLeadFields,productColumnOrder,movementItemsDialog,findMovementDate,movementColumnOrder,bindMovementColumns} from "./desktop.js";
import {stockReport,journalReceipt,journalStatements,statement,statementStatusLookup,compareStatements} from "./reports.js";
import {orderImport} from "./order-import.js";
import {stockBalanced,holdRetry, openReports, signals, signalMatch, holdLabel, levelLabel, updateTime, downloadStockSheet, openingDialog, openingBatch, warehouseDialog, warehouseReport, categoryDialog, forecastDialog, productDisplayFields} from "./stock.js";

const $ = id => document.getElementById(id);
const escapeHTML = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const fmt = n => n.toLocaleString("ko-KR");
const kst = date => new Date(new Date(date).getTime() + 32400000).toISOString().slice(0,16);
const stamp = date => kst(date).slice(5).replace("T"," ");
const inventoryLabels = {stock:"재고관리", products:"품목대장", parties:"거래처", holds:"업체별 홀딩",
  orders:"주문 · 출고", moves:"재고 수불부"};
const financeLabels = {ledger:"거래처원장", cash:"입출금 장부"};
const labels = {};
const icons = {stock:"warehouse",products:"package",parties:"briefcase-business",holds:"calendar-days",
  orders:"truck",moves:"clipboard-list",ledger:"file-spreadsheet",cash:"circle-dollar-sign"};
const short = {stock:"재고",products:"품목",parties:"거래처",holds:"홀딩",orders:"주문",moves:"수불",ledger:"원장",cash:"입출금"};
const inFinance = () => Object.hasOwn(financeLabels,active);
const ledger = ledgerUI({refresh,api,navigate,openPickerItem,openParty:()=>openEntry("party"),
  onLedgerReady:state=>{
    if(journalDestination===state&&view()===state)offerJournalReturn();
    if(lookupReturn?.destination===state&&view()===state)offerLookupReturn();
    if(movementReturn?.destination===state&&view()===state)offerMovementReturn();
  },
  showJournalDraft:(tab,state)=>{
    if(active!=="journal")return;
    const previous=tabs.get(tab);
    tabs.set(tab,state);
    go(tab);
    offerJournalReturn();
    return previous;
  }});
const tradeLabel=r=>({purchase:"매입처",sale:"매출처"})[r.trade_side]||"기존·미분류";
const operations = {item_profile:"품목 기본정보",post:"전표 확정",reverse:"전표 취소",party:"거래처 추가",sku:"품목 추가",stock_policy:"재고 기준 설정",receive:"입고 등록",hold:"홀딩 요청",
  transfer:"창고 이동 출고",transfer_in:"창고 이동 입고",
  loss:"분실",dispose:"폐기",opening_adjust:"기초재고 수정",
  approve:"홀딩 승인",release:"홀딩 해제",reserve:"주문예약",cancel:"예약 취소",
  order_due:"출고요망일",assign_order_category:"주문분류 지정",order_memo:"수주 비고 수정",ship:"출고 확정",return:"반품 입고",inspect:"양품 전환"};
const dueLabels={late:"기한 경과",today:"오늘 출고",upcoming:"출고 예정",unset:"날짜 미지정",closed:"예약 잔량 없음"};
const shippingLabel=r=>dueLabels[shippingState(r,kst(db.asOf).slice(0,10))];
const states = {pending:"승인 대기",approved:"확정",expired:"만료",released:"해제",used:"전환 완료"};
const mobile = matchMedia("(max-width: 760px)");
let stockPartyCodes=new Map();
const stockPartyLabel=row=>[row.party,stockPartyCodes.get(row.party_id)].filter(Boolean).join(" · ");
let approvedHoldCounts=new Map();
let db, stockById, movementStatement, records, selected, active = "stock", version = 0, request;
let balances=new Map();
let aliasIndex;
let profiles=new Map();
let categories=new Map(),orderNames=new Map();
const profileOf=r=>profiles.get(r.code)||{};
const partyOrder=order=>!balances&&["ar","ap"].includes(order)?"name":order||"name";
const partyAmounts=r=>[balances.get(r.id)?.ar??0n,balances.get(r.id)?.ap??0n];
const tabs = new Map();
const view = () => tabs.get(active);
function setupShortcuts(){
  const links=[
    ["입출내역관리",labels.journal?"journal":"cash","circle-dollar-sign"],["거래처원장","ledger","clipboard-list"],
    ["품목대장","products","package"],["발주모아 연동","ledger","file-spreadsheet","balju"],
    ["재고관리","stock","warehouse"],["재고 홀딩","holds","calendar-days"],
    ["통장관리","cash","briefcase-business","bank"],["정산검증","ledger","clipboard-check","compare"],
    ["거래명세서","ledger","file-text","documents"],["보고서","stock","bar-chart-3","report"]
  ];
  const grid=$("shortcutGrid"), edit=$("editShortcuts"), hint=$("shortcutHint");
  const recent=$("recentToggle");
  recent.hidden=!labels.ledger;
  recent.onclick=()=>{
    const show=$("recentGrid").hidden;
    recent.setAttribute("aria-pressed",String(show));
    recent.textContent=show?"업무 메뉴":"최근 거래처";
    $("recentGrid").hidden=!show;
    grid.hidden=edit.hidden=show;
  };
  const key="erp.shortcuts."+db.actor;
  let order=links.map((_,i)=>i), editing=false, first=null;
  try{
    const saved=JSON.parse(localStorage.getItem(key));
    if(Array.isArray(saved)&&saved.length===order.length&&order.every(i=>saved.includes(i)))order=saved;
  }catch{}
  function drawLinks(){
    grid.innerHTML=order.map(i=>{
      const [name,tab,icon]=links[i];
      return `<button data-quick="${i}" class="${first===i?"active":""}" ${!editing&&!labels[tab]?"disabled":""}><i data-lucide="${icon}"></i>${name}</button>`;
    }).join("");
    lucide.createIcons({icons:lucide});
  }
  grid.onclick=e=>{
    const node=e.target.closest("[data-quick]");
    if(!node)return;
    const i=Number(node.dataset.quick);
    if(editing){
      if(first===null)first=i;
      else{
        const a=order.indexOf(first),b=order.indexOf(i);
        [order[a],order[b]]=[order[b],order[a]];
        first=null;
      }
      drawLinks();
      return;
    }
    const [,tab,,action]=links[i];
    if(!labels[tab])return;
    go(tab);
    if(action==="report")stockReport(db);
    else if(action)ledger.open(action);
  };
  edit.onclick=()=>{
    editing=!editing;first=null;
    recent.disabled=editing;
    edit.textContent=editing?"완료":"편집";
    edit.setAttribute("aria-pressed",String(editing));
    hint.textContent=editing?"위치를 맞바꿀 두 항목을 선택하세요.":"";
    if(!editing){
      try{localStorage.setItem(key,JSON.stringify(order));}
      catch{hint.textContent="이 창에서만 순서가 유지됩니다.";}
    }
    drawLinks();
  };
  drawLinks();
}
const can = op => db.holds===null&&["hold","approve","release"].includes(op) ? false :
  op==="item_profile" ? db.finance && db.permissions.includes("erp_finance_write") && db.permissions.includes("erp_manage") :
  (op==="party" && db.finance && db.permissions.includes("erp_finance_write")) ||
  db.permissions.includes(op === "hold" ? "erp_hold" : "erp_manage");
function button(label, attr, cls="") {
  return `<button type="button" ${attr} class="${cls}">${escapeHTML(label)}</button>`;
}
function command(op, primary=false, label=operations[op]) {
  return can(op) ? button(label,`data-op="${op}"`,primary ? "primary" : "") : "";
}
// Retain the return path across data refreshes, only for this visit to the ledger.
let journalDestination=null;
let lookupReturn=null;
let movementReturn=null;
function offerMovementReturn(){
  const search=$("finSearch"),context=movementReturn;
  if(!search||!context||$("ledgerMovementBack")||tabs.get("moves")!==context.source)return;
  const back=document.createElement("button");
  back.id="ledgerMovementBack";
  back.type="button";
  back.textContent="입출구분별 집계로 돌아가기";
  back.title="빈 검색창에서 Esc · 이전 조회가 있으면 먼저 복귀";
  back.onclick=()=>{
    if(context!==movementReturn||tabs.get("moves")!==context.source||db.actor!==context.actor||
       !db.finance||!db.permissions.includes("erp_view")||document.querySelector("dialog[open]"))return;
    go("moves");
    $("commands").querySelector("[data-slip-find]")?.focus({preventScroll:true});
    openMovementSlips(context.resume);
  };
  search.after(back);
}
function movementSlipScopeError(resume,source,party,code){
  if(source.moveParty&&!party)return "거래처";
  if(source.exactStock&&!code)return "품목";
  if(!resume)return "";
  // Only a bound counterparty is exact. A manually edited book term remains a partial search.
  if(resume.party&&(resume.party.id!==party?.id||resume.party.code!==party.code||
     resume.party.side!==party.trade_side))return "거래처";
  const term=resume.query.code?.trim().toLowerCase();
  if(term){
    const matches=db.finance.products.filter(p=>p.code?.trim().toLowerCase()===term);
    if(matches.length!==1||matches[0].id!==resume.skuId)return "품목";
    if(resume.stockId&&(resume.stockId!==source.exactStock||code.trim().toLowerCase()!==term))return "품목";
  }
  return "";
}
function openMovementSlips(resume=null){
  const source=view(),actor=db.actor;
  const party=db.parties.find(p=>p.id===source.moveParty);
  const code=stockById.get(source.exactStock)?.code||"";
  const changed=movementSlipScopeError(resume,source,party,code);
  if(changed){
    $("notice").classList.remove("success");
    $("notice").textContent=changed+" 정보가 변경되었거나 코드를 구분할 수 없습니다. 수불부에서 다시 선택하세요.";
    return;
  }
  slipSearch(db,(row,target,selection)=>{
    const {book,code:skuCode}=selection.query;
    const bound=party&&book?.trim()&&book.trim().toLowerCase()===party.code.trim().toLowerCase();
    selection.party=bound?{id:party.id,code:party.code,side:party.trade_side}:null;
    selection.skuId=row.sku_id;
    selection.stockId=code&&skuCode?.trim().toLowerCase()===code.trim().toLowerCase()?source.exactStock:null;
    go(target??(row.book_id&&!row.party_id?"cash":"ledger"));
    ledger.focusEntry(row.id,row.factor,{fromSearch:true});
    movementReturn={source,actor,destination:view(),resume:selection};
    offerMovementReturn();
  },code,{from:source.from,to:source.to,moveParty:source.moveParty,partyCode:party?.code,resume},
  null,source,null,"moves",api);
}
function openSlipLookup(resume=null){
  const origin=active;
  if(origin==="moves")return openMovementSlips();
  const [side,partyId]=(origin==="products"&&view().searchBy==="alias"?view().aliasScope||"":"").split("/");
  const party=partyId&&db.parties.find(p=>p.id===partyId);
  const source=view(),actor=db.actor;
  const product=origin==="products"&&selected?item(selected):null;
  const productScope=product&&{stockId:product.id,code:product.code,side,partyId,partyCode:party?.code};
  if(origin==="products"&&resume){
    if(!sameProductHistoryScope(productScope,resume,db.finance)){
      $("notice").classList.remove("success");
      $("notice").textContent="품목·창고 또는 거래처 조건이 변경되었습니다. 품목대장에서 다시 조회하세요.";
      return;
    }
  }
  const restored=slipSearch(db,(r,target,search)=>{
    if(productScope&&search)search.productScope=productScope;
    go(target??(r.book_id&&(origin==="cash"||!r.party_id)?"cash":"ledger"));
    ledger.focusEntry(r.id,r.factor,{fromSearch:true});
    if((origin!==active||search)&&["journal","products","ledger","cash"].includes(origin)){
      lookupReturn={origin,source,actor,search,destination:view()};
      offerLookupReturn();
    }
    },product?.code||"",null,party?{side,party}:null,view(),null,origin,api,resume);
  if(restored===false){
    $("notice").classList.remove("success");
    $("notice").textContent=origin==="products"?"기존 품목 거래내역 검색 조건을 복원할 수 없습니다. 다시 조회하세요.":
      "전표 검색 조건을 복원할 수 없습니다. 품목과 연결 계정 등 검색 조건을 다시 확인하세요.";
  }
}
function offerLookupReturn(){
  const context=lookupReturn;
  if(!context||tabs.get(context.origin)!==context.source)return;
  const {origin}=context;
  const products=origin==="products";
  if(context.source===context.destination){
    const search=$("finSearch");
    if(search&&!$("ledgerSearchBack"))offerSearchResults(search,context);
    return;
  }
  if(origin==="journal"){
    offerJournalReturn();
    const back=$("journalBack");
    if(back&&!$("ledgerSearchBack"))offerSearchResults(back,context);
    return;
  }
  const id=products?"ledgerProductBack":"ledgerSourceBack";
  const search=$("finSearch");
  if(!search||$(id))return;

  const back=document.createElement("button");
  back.id=id;
  back.type="button";
  back.textContent=(products?"품목대장으로":origin==="cash"?"입출금 장부로":"거래처원장으로")+" 돌아가기";
  if(!products)back.title="빈 검색창에서 Esc · 이전 조회가 있으면 먼저 복귀";
  back.onclick=()=>{
    if(context!==lookupReturn||tabs.get(origin)!==context.source||context.actor!==db.actor||
       (products?!db.permissions.includes("erp_view"):!db.finance))return;
    go(origin);
    const target=$(products?"detail":"finance")?.querySelector("[data-slip-find]")||$(products?"search":"finSearch");
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:"nearest",inline:"nearest"});
  };
  search.after(back);
  offerSearchResults(back,context);
}
function offerSearchResults(back,context){
  const {origin}=context,products=origin==="products";
  if(context.search){
    const results=document.createElement("button");
    results.type="button";
    results.id="ledgerSearchBack";
    results.textContent=products?"품목 거래내역으로":"전표 검색 결과로";
    results.onclick=()=>{
      if(context!==lookupReturn||tabs.get(origin)!==context.source||context.actor!==db.actor||
        !db.finance||products&&!db.permissions.includes("erp_view")||document.querySelector("dialog[open]"))return;
      go(origin);
      if(products)$("detail")?.querySelector("[data-slip-find]")?.focus({preventScroll:true});
      openSlipLookup(context.search);
    };
    back.after(results);
  }
}
function offerJournalReturn(){
  const search=$("finSearch");
  if(!search||!tabs.has("journal")||$("journalBack"))return;
  journalDestination=view();
  const back=document.createElement("button");
  back.id="journalBack";
  back.type="button";
  back.textContent="입출내역으로 돌아가기";
  back.title="빈 검색창에서 Esc · 이전 조회가 있으면 먼저 복귀";
  back.onclick=()=>{
    if(!tabs.has("journal"))return;
    go("journal");
    const target=$("dayList")?.querySelector("tr.selected")||$("daySearch");
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:"nearest",inline:"nearest"});
  };
  search.after(back);
}
function navigate(tab,task,value,factor=1,ledgerStockId=null){
  if(!Object.hasOwn(labels,tab))return;
  if(tab==="products"&&task==="ledgerProduct"){
    const product=db.finance?.products.find(p=>p.id===value);
    if(!product?.code||!db.stock.some(row=>row.code===product.code))return;
    const origin=ledgerStockId&&stockById.get(ledgerStockId);
    const selectedStock=origin?.code===product.code?origin.id:null;
    const ledgerTab=active==="ledger"?view():null;
    const fromJournal=ledgerTab&&journalDestination===ledgerTab;
    go(tab,product.code,"allMoves","exact",selectedStock);
    if(ledgerTab){
      const back=document.createElement("button");
      back.id="productLedgerBack";
      back.type="button";
      back.textContent="거래처원장으로 돌아가기";
      back.onclick=()=>{
        if(tabs.get("ledger")!==ledgerTab||!db.permissions.includes("erp_finance_view"))return;
        go("ledger");
        if(fromJournal)offerJournalReturn();
        const target=$("finDetail")?.querySelector("[data-ledger-product]")||$("finSearch");
        target?.focus({preventScroll:true});
        target?.scrollIntoView({block:"nearest",inline:"nearest"});
      };
      $("bar").append(back);
    }
    if(selectedStock)$("list").querySelector(matchMedia("(min-width:761px)").matches?
      "tr.selected":".cards .active")?.scrollIntoView({block:"nearest"});
    if(matchMedia("(min-width:761px)").matches)$("search").focus({preventScroll:true});
    return;
  }
  if(task==="discarded"&&tab==="ledger"&&db.finance&&db.permissions.includes("erp_finance_view")){
    return discardedPreview(db,api);
  }
  if(!tabs.has(tab))tabs.set(tab,{query:"",warehouse:"",id:null,scroll:0});
  const state=tabs.get(tab);
  if(task==="copyDrafts"){
    Object.assign(state,{scope:"",drafts:true,query:value,filters:{},id:null,factor:undefined,from:"",to:"",scroll:0});
    return go(tab);
  }
  if(tab==="moves"&&["transfers","losses","allMoves"].includes(task))return go(tab,"",task);
  if(task==="date"){
    setPeriod(state,value,db.asOf.slice(0,10));
    state.warehouse="";state.exactStock=null;state.moveParty="";
  }
  if(tab==="moves"&&(task==="moveParty"||task==="moveSku")){
    const keep=active==="moves"&&!state.transfers&&!state.losses;
    const stock=stockById.get(task==="moveSku"?value:keep?state.exactStock:null);
    if(task==="moveSku"&&value&&!stock)return;
    if(!keep)setPeriod(state,"2");
    // Re-selecting the same warehouse SKU must not jump to a newer return for the same order.
    const sameStock=keep&&task==="moveSku"&&stock&&stock.id===state.exactStock;
    Object.assign(state,{transfers:false,losses:false,filters:{},id:sameStock?state.id:null,
      scroll:sameStock?state.scroll:0,printSelection:null,
      moveParty:task==="moveParty"?value:keep?state.moveParty:"",
      exactStock:stock?.id||null,warehouse:stock?.warehouse||"",
      query:stock?.code||(task==="moveParty"?db.parties.find(p=>p.id===value)?.code||"":"")});
  }
  if(task==="scope"||task==="drafts"){
    Object.assign(state,{scope:value||"",query:"",drafts:task==="drafts",filters:{},from:"",to:"",scroll:0});
  }
  const fromJournal=active==="journal"||Boolean(journalDestination&&journalDestination===view());
  go(tab);
  if(task==="entry"){
    ledger.focusEntry(value,factor);
    if(fromJournal)offerJournalReturn();
  }
  else if(task==="report")stockReport(db);
  else if(task==="scheduled")openReports(db,api,escapeHTML);
  else if(task==="warehouses")showWarehouses();
  else if(task==="warehouseReport")warehouseReport(db,api,escapeHTML,state.warehouse);
  else if(task&&!["date","scope","drafts","moveParty","moveSku"].includes(task))ledger.open(task);
  if(task==="date"&&value==="1")$(tab==="moves"?"moveFrom":"dayFrom")?.focus();
}
function showWarehouses(){
  warehouseDialog(db,api,escapeHTML,name=>{
    go("stock","");
    view().warehouse=name;
    view().id=null;
    draw();
  });
}
function go(key, query, movementScope="allMoves",productSearch="both",selectedStock=null) {
  if (!Object.hasOwn(labels,key)) return;
  journalDestination=null;
  lookupReturn=null;
  $("ledgerSourceBack")?.remove();
  $("ledgerSearchBack")?.remove();
  movementReturn=null;
  $("ledgerMovementBack")?.remove();
  $("ledgerProductBack")?.remove();
  $("journalBack")?.remove();
  $("productLedgerBack")?.remove();
  active = key;
  if (!tabs.has(key)) tabs.set(key,{query:"",warehouse:"",id:null,scroll:0});
  if (query !== undefined) Object.assign(view(),{query,warehouse:"",id:null,scroll:0,signal:"",filters:{},from:"",to:"",period:"2",exactStock:null,moveParty:""});
  if(key==="products"&&query!==undefined)view().registrationOrigin=null;
  if(key==="products"&&query!==undefined)Object.assign(view(),{id:selectedStock,searchBy:productSearch,aliasScope:"",category:"",brandFilter:"",itemType:"",hasStock:false,limit:0,reportFilter:"",showItemDetail:false});
  if(key==="parties"&&query!==undefined)Object.assign(view(),{partySide:"",partySort:"name"});
  if(key==="orders"&&query!==undefined)Object.assign(view(),{shipping:"",mineOnly:"",orderSort:"",orderCategory:"",reviewSelection:null});
  if(key==="moves"&&query!==undefined)Object.assign(view(),{transfers:movementScope==="transfers",losses:movementScope==="losses",showHiddenTransfers:false,printSelection:null,movementOrigin:null});
  $("search").value = view().query;
  $("title").textContent = labels[active];
  $("tabs").innerHTML = [...tabs.keys()].map(k => "<div>" +
    button(labels[k],`data-tab="${k}"`,k===active?"active":"") +
    (tabs.size>1 ? button("×",`data-close="${k}" aria-label="${labels[k]} 닫기"`,"close") : "")+"</div>").join("");
  $("tabs").querySelector(".active")?.scrollIntoView({block:"nearest",inline:"nearest"});
  $("tools").querySelectorAll("button").forEach(b=>b.classList.toggle("active",b.dataset.tab===active));
  if (db) drawFilteredList();
}
function movementPostingLabel(row,text){
  const tone=movementPostingTone(row);
  return tone?'<span data-move-tone="'+tone+'">'+escapeHTML(text)+'</span>':escapeHTML(text);
}
function table(headers, rows, withSelection=false, order=null) {
  const arrange=cells=>order?order.map(id=>cells[id]):cells;
  const titles=arrange(headers);
  const th = titles.map(h=>`<th class="${h.startsWith(">")?"num":""}">${escapeHTML(h.replace(/^>/,""))}</th>`).join("");
  const body = rows.map((r,i)=>{
    const tr = withSelection ? `data-row="${i}" tabindex="0" class="${records[i]===selected?"selected":""}"` : "";
    return `<tr ${tr}>`+arrange(r).map((v,j)=>{
      const color = titles[j]===">판매가능" ? (v>0?"good":"low") :
        titles[j]==="상태" && ["판매 불가","보충 필요","만료 임박"].includes(v)?"low":"";
      const content=active==="orders"&&titles[j]==="처리 상태"?orderStateMarkup(v,escapeHTML):
        withSelection&&active==="moves"&&titles[j]==="처리"?movementPostingLabel(records[i],v):
        escapeHTML(typeof v==="number"?fmt(v):v);
      return `<td class="${titles[j].startsWith(">")?"num":""} ${color}">${content}</td>`;
    }).join("")+"</tr>";
  }).join("");
  return `<table><thead><tr>${th}</tr>${withSelection?columnRow(titles,view().filters,order):""}</thead><tbody>${body}</tbody></table>`;
}
const keyOf = r => r.id || r.action_id;
const item = r => stockById.get(r.stock_id || r.id);
function transferDestination(row){
  if(row?.operation!=="transfer")return;
  const source=item(row),target=stockById.get(row.transfer_target);
  if(source&&target&&source.code===target.code&&source.id!==target.id)return target;
}
const nameOf = r => item(r)?.name || r.name;
const stockView = () => ["stock","products"].includes(active);
// Preserve the original per-user keys for the default (code) view.
const productSorts=["code","name","brand","category","type"];
function productLayoutKey(field,sort){
  return "erp.product"+field+"."+db.actor+(sort&&sort!=="code"?"."+sort:"");
}
function bindProductWidths(v){
  const grid=$("list").querySelector("table");
  const heads=Array.from(grid.tHead.rows[0].cells);
  const key=productLayoutKey("Widths",v.sort);
  const min=64,max=640;
  const clamp=n=>Math.max(min,Math.min(max,Math.round(n)));
  const widths=new Map();
  if(db.actor!=null)try{
    const saved=JSON.parse(localStorage.getItem(key));
    if(Array.isArray(saved))for(const pair of saved){
      if(Array.isArray(pair)&&typeof pair[0]==="string"&&Number.isInteger(pair[1])&&pair[1]===clamp(pair[1]))
        widths.set(pair[0],pair[1]);
    }
  }catch{}
  const reset=document.createElement("button");
  reset.type="button";
  reset.dataset.productWidthReset="";
  reset.textContent="열 너비 초기화";
  reset.title="현재 정렬의 열 너비만 원래대로";
  $("commands").querySelector("[data-reset-list]").before(reset);
  const save=()=>{
    if(db.actor==null)return;
    try{
      if(widths.size)localStorage.setItem(key,JSON.stringify([...widths]));
      else localStorage.removeItem(key);
    }catch{}
  };
  const labels=heads.map(th=>th.textContent);
  const measure=()=>heads.map(th=>clamp(th.getBoundingClientRect().width||120));
  function apply(sizes){
    grid.style.tableLayout="fixed";
    grid.style.width=sizes.reduce((sum,w)=>sum+w,0)+"px";
    heads.forEach((th,i)=>{
      th.style.width=sizes[i]+"px";
      th.querySelector("[data-product-grip]")?.setAttribute("aria-valuenow",sizes[i]);
    });
    reset.disabled=false;
  }
  reset.onclick=()=>{
    widths.clear();
    save();
    grid.style.tableLayout=grid.style.width="";
    for(const th of heads)th.style.width="";
    const sizes=measure();
    heads.forEach((th,i)=>th.querySelector("[data-product-grip]").setAttribute("aria-valuenow",sizes[i]));
    reset.disabled=true;
    $("search").focus({preventScroll:true});
  };
  reset.disabled=true;
  if(labels.some(label=>widths.has(label))){
    const sizes=measure();
    apply(labels.map((label,i)=>widths.get(label)??sizes[i]));
  }
  const initial=measure();
  heads.forEach((th,i)=>{
    const handle=document.createElement("span");
    handle.dataset.productGrip="";
    handle.tabIndex=0;
    handle.setAttribute("role","separator");
    handle.setAttribute("aria-orientation","vertical");
    handle.setAttribute("aria-valuemin",min);
    handle.setAttribute("aria-valuemax",max);
    handle.setAttribute("aria-valuenow",initial[i]);
    handle.setAttribute("aria-label",labels[i]+" 열 너비 조절");
    handle.title="끌기 또는 ← → 8px · Enter 현재 정렬의 모든 열 너비 복원";
    th.append(handle);
    function resize(sizes,value){
      sizes[i]=clamp(value);
      apply(sizes);
    }
    function commit(){
      widths.set(labels[i],clamp(th.getBoundingClientRect().width));
      save();
    }
    handle.onkeydown=e=>{
      if(e.key==="Enter"){e.preventDefault();reset.click();return;}
      if(!["ArrowLeft","ArrowRight"].includes(e.key)||e.altKey||e.ctrlKey||e.metaKey)return;
      e.preventDefault();
      e.stopPropagation();
      const sizes=measure();
      resize(sizes,sizes[i]+(e.key==="ArrowLeft"?-8:8));
      commit();
    };
    handle.onpointerdown=e=>{
      if(!e.isPrimary||e.button!==0)return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      const sizes=measure(),start=sizes[i];
      let moved=false;
      handle.onpointermove=move=>{
        if(move.pointerId!==e.pointerId)return;
        moved=true;
        resize(sizes,start+move.clientX-e.clientX);
      };
      handle.onlostpointercapture=()=>{
        handle.onpointermove=null;
        if(moved&&handle.isConnected)commit();
      };
    };
  });
}
function loadProductLayout(v){
  Object.assign(v,{productLead:"",itemFirst:"1",itemSecond:"purchase"});
  if(db.actor==null)return;
  try{
    const lead=localStorage.getItem(productLayoutKey("Lead",v.sort));
    if(productLeadFields.has(lead))v.productLead=lead;
    if(!db.finance)return;
    const keys=JSON.parse(localStorage.getItem(productLayoutKey("Columns",v.sort)));
    const fields=productDisplayFields(db.finance);
    if(Array.isArray(keys)&&keys.length===2&&keys[0]!==keys[1]&&
        fields.some(f=>!f.second&&f.key===keys[0])&&fields.some(f=>f.key===keys[1]))
      [v.itemFirst,v.itemSecond]=keys;
  }catch{}
}
function resetProductLayout(){
  Object.assign(view(),{sort:"code",productLead:"",itemFirst:"1",itemSecond:"purchase"});
  if(db.actor==null)return;
  try{
    localStorage.removeItem(productLayoutKey("Detail"));
    localStorage.removeItem(productLayoutKey("Sort"));
    for(const sort of productSorts){
      localStorage.removeItem(productLayoutKey("Columns",sort));
      localStorage.removeItem(productLayoutKey("Widths",sort));
      localStorage.removeItem(productLayoutKey("Lead",sort));
    }
  }catch{}
}
function rememberProductDetail(enabled){
  if(db.actor==null)return;
  try{
    const key=productLayoutKey("Detail");
    if(enabled){
      if(db.finance)localStorage.setItem(productLayoutKey("Columns",view().sort),JSON.stringify(displayFields().map(f=>f.key)));
      localStorage.setItem(key,"1");
    }else localStorage.removeItem(key);
  }catch{}
}
function setProductLead(key){
  view().productLead=productLeadFields.has(key)?key:"";
  if(db.actor==null)return;
  try{
    const pref=productLayoutKey("Lead",view().sort);
    if(view().productLead)localStorage.setItem(pref,key);
    else localStorage.removeItem(pref);
  }catch{}
}
function displayFields(){
  const fields=productDisplayFields(db.finance);
  if(!fields.length||!view().showItemDetail)return [];
  const first=fields.find(f=>!f.second&&f.key===view().itemFirst)||fields[0];
  const second=fields.find(f=>f.key===(view().itemSecond||"purchase")&&f!==first)||
    fields.find(f=>f!==first);
  return [first,second];
}
const itemTypes=["일반","제품","부품","반제품"];
function productColumns(detailed,fields=displayFields()){
  const goods=["품목코드","품목명","단위","창고"];
  const stock=[">안전재고",">목표가용",">실재고",">판매가능",">권장발주"];
  const extra=["품목별칭","브랜드명",">표준수량","품목 규격"];
  if(!detailed)return [...goods,...stock,...extra,...(db.finance?[">매입단가"]:[]),"품목분류"];
  return [...new Set(["품목코드","품목명","품목별칭","브랜드명","품목분류","단위",
    ...fields.map(f=>">"+f.name),"품목구분","보고서 출력","창고",">표준수량",...stock,"품목 규격"])];
}
function grid(measure) {
  const rows = records;
  if(active==="moves"&&view().losses){
    return [["거래일자 (한국)","구분","창고","품목코드","품목명","차감 대상",">수량","단위","참고사항","담당자"],rows.map(r=>{
      const s=item(r);
      return [kst(r.created_at).replace("T"," "),operations[r.operation],s.warehouse,s.code,s.name,
        r.blocked_delta?"검수 대기":"판매가능",r.quantity,s.unit,r.note,"#"+r.actor];
    })];
  }
  if(active==="moves"&&view().transfers){
    return [["이동일자 (한국)","기존창고","이동창고","품목코드","품목명",">수량","단위"],rows.map(r=>{
      const s=item(r);
      if(r.unlinked_transfer_in)return [kst(r.created_at).replace("T"," "),"출고 미연결",s.warehouse,s.code,s.name,r.quantity,s.unit];
      return [kst(r.created_at).replace("T"," "),s.warehouse,transferDestination(r)?.warehouse,s.code,s.name,r.quantity,s.unit];
    })];
  }
  switch(active) {
    case "parties": return [["거래처코드","거래처명","거래 구분",...(db.finance?[">외상미수금",">외상미지급금"]:[]),">홀딩 건수",">미출고 주문행"],rows.map(r=>[
      r.code,r.name,tradeLabel(r),...(db.finance?(balances?partyAmounts(r).map(fmt):["확인 필요","확인 필요"]):[]),approvedHoldCounts?(approvedHoldCounts.get(r.id)||0):"확인 필요",
      db.orders.filter(o=>o.party_id===r.id&&o.remaining).length])];
    case "holds": return [["거래처","품목명","창고",">요청",">확정 잔량",">자동 해제","만료 (한국)","상태"],rows.map(r=>[
      stockPartyLabel(r),nameOf(r),item(r).warehouse,r.quantity,r.status==="approved"?r.remaining:0,r.autoReleased?r.remaining:0,stamp(r.expires_at),holdLabel(r,states)])];
    case "orders": return [["주문행 번호","거래처","품목명","창고","출고요망일","출고 일정",">주문",">출고",">예약",">취소",">반품","처리 상태","예약 등록일","주문번호","최근 출고일",...(orderNames.size?["주문분류"]:[])],rows.map(r=>[
      r.line_ref,stockPartyLabel(r),nameOf(r),item(r).warehouse,r.ship_by||"—",shippingLabel(r),
      r.quantity,r.shipped,r.remaining,r.quantity-r.shipped-r.remaining,r.returned,orderStatus(r),kst(r.created_at).slice(0,10),r.balju_order||"",r.last_shipped||"—",...(orderNames.size?[orderNames.get(r.order_category)||"—"]:[])])];
    case "moves": {
      const field=movementField(view().moveField);
      const headings=["일시 (한국)","처리","창고","품목명","거래처",">처리량",">실물 증감",">검수 증감","주문행 · 전표번호",field.label];
      if(measure)headings.push(">"+measure.label);
      return [headings,rows.map(r=>{
        const stock=item(r);
        const cells=[stamp(r.created_at),["post","reverse"].includes(r.operation)?r.note:operations[r.operation],
          stock.warehouse,nameOf(r),r.party?r.party+" · "+r.party_code:"",r.quantity,r.delta,r.blocked_delta,
          r.line_ref,field.read(r,stock,profileOf(stock))];
        if(measure)cells.push(measure.read(r,stock));
        return cells;
      })];
    }
    case "products": {
      const fields=displayFields(),columns=productColumns(view().showItemDetail,fields);
      return [columns,rows.map(r=>{
        const p=profileOf(r),balanced=stockBalanced(r);
        const values={"품목코드":r.code,"품목명":r.name,"단위":r.unit,"창고":r.warehouse,
          ">안전재고":r.safety,">목표가용":r.target,">실재고":r.actual,">판매가능":balanced?r.available:"확인 필요",">권장발주":balanced?r.recommended:"—",
          "품목별칭":p.alias||"","브랜드명":p.brand||"","품목 규격":p.specification||"",">표준수량":p.quantity??"",
          ">매입단가":p.purchase_price??"","품목구분":p.item_type||"미지정",
          "품목분류":categories.get(p.category)?.name||"미분류","보고서 출력":p.exclude_report?"미출력":"포함"};
        for(const field of fields)values[">"+field.name]=field.read(r,p);
        return columns.map(c=>values[c]);
      })];
    }
    default: return [["품목코드","품목명","창고","단위",">실재고",">확정 홀딩",">출고예약",">검수",">안전",">판매가능",">권장발주","상태"],
      rows.map(r=>{
        const balanced=stockBalanced(r);
        return [r.code,r.name,r.warehouse,r.unit,r.actual,r.held,r.reserved,r.blocked,r.safety,
          balanced?r.available:"확인 필요",balanced?r.recommended:"—",balanced?levelLabel[r.level]:"재조회 필요"];
      })];
  }
}
function kitCapacityText(stock,detail=false){
  const parts=db.componentRecipes?.[stock.id]?.parts;
  if(!parts?.length)return "";
  const review=warehouseKitCapacity(stockById,stock,parts);
  if(!review)return "구성 가능 수량 확인 필요";
  const label="구성 가능 "+fmt(review.capacity)+"세트";
  if(!detail)return label;
  return label+" · "+fmt(review.capacity+1n)+"세트 기준 부족 "+review.limiting.map(
    part=>part.code+" "+fmt(part.missing)+part.unit).join(", ")+" · 구성품 판매가능 기준, 본품과 합산하지 않음";
}
function remainingHoldText(r,unit){
  return r.status==="approved"?" · 확정 잔량 "+fmt(r.remaining)+unit:"";
}
function card(r,i,fields,measure,lead) {
  const s = item(r);
  const posting=active==="moves"&&movementPostingTone(r);
  let title = nameOf(r), sub = "", value = "";
  if (stockView()) {
    const key=active==="products"?view().productLead:"";
    const identity=key==="code"?r.name:key&&key!=="name"?r.name+" · "+r.code:r.code;
    sub = `${identity} · ${r.warehouse} · 실물 ${fmt(r.actual)} · 홀딩 ${fmt(r.held)}`;
    const kit=kitCapacityText(r);
    if(kit)sub+=" · "+kit;
    const balanced=stockBalanced(r);
    value = (kit?"본품 가용 ":"가용 ")+(balanced?fmt(r.available)+r.unit:"확인 필요");
    if(balanced&&r.level!=="ok")sub+=" · "+levelLabel[r.level]+" · 권장발주 "+fmt(r.recommended);
    if(active==="products"){
      const p=profileOf(r);
      if(key)title=productLeadFields.get(key)+" "+(lead||"미등록");
      if(p.alias&&key!=="alias")sub+=" · "+p.alias;
      if(p.brand&&key!=="brand")sub+=" · "+p.brand;
      if(p.specification)sub+=" · 규격 "+p.specification;
      if(key!=="category"&&categories.has(p.category))sub+=" · "+categories.get(p.category).name;
      if(view().showItemDetail){
        sub+=" · 품목구분 "+(p.item_type||"미지정");
        sub+=p.exclude_report?" · 보고서 미출력":" · 보고서 포함";
        if(p.quantity!=null)sub+=" · 표준수량 "+fmt(p.quantity)+r.unit;
        for(const field of fields){
          const n=field.read(r,p);
          sub+=" · "+field.name+" "+(n===""?"—":fmt(n)+(field.unit||r.unit));
        }
      }
    }
  } else if (active==="parties") {
    sub=tradeLabel(r)+" · "+r.code;
    if(db.permissions.includes("erp_view"))sub+=approvedHoldCounts?
      " · 확정 홀딩 "+fmt(approvedHoldCounts.get(r.id)||0)+"건":" · 홀딩 확인 필요";
    if(!balances)value="잔액 확인 필요";
    else if(db.finance){
      const [ar,ap]=partyAmounts(r).map(fmt);
      const purchase=r.trade_side==="purchase";
      value=(purchase?"미지급 "+ap:"미수 "+ar)+"원";
      if(purchase?ar!=="0":ap!=="0")sub+=" · "+(purchase?"미수 "+ar:"미지급 "+ap)+"원";
    }
  } else if (active==="holds") {
    sub=`${stockPartyLabel(r)} · ${s.warehouse} · 요청 ${fmt(r.quantity)}${s.unit}${remainingHoldText(r,s.unit)} · ${stamp(r.expires_at)}`;
    value=holdLabel(r,states);
    if(r.autoReleased)sub+=" · 해제 "+fmt(r.remaining)+s.unit;
  } else if (active==="orders") {
    sub=`${stockPartyLabel(r)} · ${r.balju_order?r.balju_order+" · ":""}${r.line_ref} · 출고 ${r.shipped}${s.unit}`;
    if(r.last_shipped)sub+=" · 최근 출고일 "+r.last_shipped;
    if(orderNames.has(r.order_category))sub+=" · 주문분류 "+orderNames.get(r.order_category);
    if(r.remaining)sub+=" · "+(r.ship_by?r.ship_by+" ":"")+shippingLabel(r);
    value=r.remaining?"예약 "+r.remaining+s.unit:orderStatus(r);
  } else {
    const dest=view().transfers&&transferDestination(r);
    sub=stamp(r.created_at)+" · "+s.warehouse+(dest?" → "+dest.warehouse:"");
    value=(dest?"창고 이동":operations[r.operation])+" "+r.quantity+s.unit;
    if(view().transfers&&r.unlinked_transfer_in)sub=stamp(r.created_at)+" · 출고 미연결 → "+s.warehouse;
    if(!view().transfers&&!view().losses){
      const field=movementField(view().moveField);
      if(view().moveOrder?.startsWith("party"))sub+=" · "+(r.party?[r.party,r.party_code].filter(Boolean).join(" · "):"거래처 없음");
      if(view().moveOrder?.startsWith("direction"))sub+=" · 실물 "+(r.delta>0?"입고":r.delta<0?"출고":"변동 없음");
      if(posting&&field.key==="note"){
        if(r.line_ref)sub+=" · "+r.line_ref;
      }else sub+=" · "+field.label+" "+(field.read(r,s,profileOf(s))||"—");
      if(measure){
        const amount=measure.read(r,s);
        sub+=" · "+measure.label+" "+(amount===""?"—":fmt(amount));
      }
    }
  }
  const order=active==="orders";
  const state=order?orderStateMarkup(orderStatus(r),escapeHTML):"";
  const amount=posting?
    movementPostingLabel(r,r.note)+" "+escapeHTML(r.quantity+s.unit):escapeHTML(value);
  return `<button data-row="${i}" class="${selected===r?"active":""} ${r.level==="empty"?"shortage":""}"><span>${escapeHTML(title)}
    <small>${escapeHTML(sub)}</small>${order&&r.remaining?`<small>${state}</small>`:""}</span>
    <b>${order&&!r.remaining?state:amount}</b></button>`;
}
function detail(r) {
  const s=item(r), info=t=>"<p>"+escapeHTML(t)+"</p>";
  let desc="", actions="";
  if(stockView()){
    const holds=db.holds?.filter(h=>h.stock_id===s.id && ["pending","approved"].includes(h.status));
    desc=!holds?holdRetry:holds.length ? table(["업체별 홀딩",">요청",">확정 잔량","만료","상태"],holds.map(h=>
      [stockPartyLabel(h),h.quantity,h.status==="approved"?h.remaining:0,stamp(h.expires_at),holdLabel(h,states)])) :
      info("이 창고에 유효한 홀딩 요청이 없습니다.");
    const balanced=stockBalanced(s);
    desc=`<div class="stockPolicy" data-level="${balanced?s.level:"empty"}"><strong>${balanced?levelLabel[s.level]:"재조회 필요"}</strong>
      목표가용 ${fmt(s.target)} · 권장발주 ${balanced?fmt(s.recommended)+escapeHTML(s.unit):"—"} ${command("stock_policy")}
      ${button("기초재고 관리",'data-opening="'+s.id+'"')}</div>`+desc;
    if(active==="products"){
      const p=profileOf(r);
      if(p.revision)desc=info(["품목별칭 "+(p.alias||"—"),"브랜드명 "+(p.brand||"—"),
        "품목 규격 "+(p.specification||"—"),
        "품목분류 "+(categories.get(p.category)?.name||"미분류"),
        "품목구분 "+(p.item_type||"미지정"),
        ...(p.tax_free?["면세 품목"]:[]),
        "표준수량 "+(p.quantity==null?"—":fmt(p.quantity)+s.unit),...(p.exclude_report?["품목리스트 미출력"]:[]),
        ...(db.finance?["매입단가 "+(p.purchase_price==null?"—":fmt(p.purchase_price)+"원"),
          "기초재고가 "+(p.opening_price==null?"—":fmt(p.opening_price)+"원")]:[])].join("　·　"))+desc;
      const edit=can("sku")?button("품목 복사",'data-sku-mode="copy"')+button("창고 추가",'data-sku-mode="warehouse"'):"";
      const compare=db.finance?button("등급가 비교","data-rank-preview"):"";
      const components=button(db.componentRecipes?.[s.id]?.parts.length?"세트 구성 변경":"구성품 소요량","data-components");
      desc=`<div class="skuTools">${command("item_profile")}${compare}${components}${edit}</div>`+desc;
    }
    if(active==="products"&&db.finance&&view().searchBy==="alias"){
      const matches=productAliases(aliasIndex,r.code,view().aliasScope,view().query);
      desc='<div class="aliasHits">'+matches.map(a=>`<button data-alias-book="${escapeHTML(a.key)}"><b>${escapeHTML(a.alias)}</b> · ${escapeHTML(a.label)}</button>`).join("")+"</div>"+desc;
    }
    actions=(active==="products"&&db.finance?button("거래내역 조회 (F8)","data-slip-find"):"")+
      button(active==="products"&&!db.finance?"수불내역 (F8)":"수불내역",'data-jump="moves"')+command("receive")+(s.blocked?command("inspect"):"")+
      command("transfer",false,"창고 이동")+command("loss",false,"분실·폐기")+
      (db.componentRecipes?.[s.id]?.parts.length?button(can("reserve")?"세트 주문예약":"세트 구성 조회","data-components","primary"):command("reserve")+command("hold",true));
    if(holds?.length)actions+=button("업체별 홀딩",'data-jump="holds"');
  } else if(active==="parties"){
    desc=info(tradeLabel(r)+"　"+r.code+"　"+r.name);
    if(!balances)desc+=info("전표와 확정·취소 내역이 일치하지 않습니다. 잔액을 다시 조회하세요.");
    else if(db.finance){
      const [ar,ap]=partyAmounts(r).map(fmt);
      desc+=info("확정 원장 기준　외상미수금 "+ar+"원　·　외상미지급금 "+ap+"원");
    }
    const related=db.holds?.filter(h=>h.party_id===r.id);
    desc+=!related?holdRetry:related.length?table(["품목","창고",">요청",">확정 잔량","상태"],related.map(h=>
      [nameOf(h),item(h).warehouse,h.quantity,h.status==="approved"?h.remaining:0,holdLabel(h,states)])):info("홀딩 내역 없음");
    actions=(db.finance?button("거래처 정보",`data-party-info="${r.id}"`)+button("거래처 원장",`data-route="ledger" data-task="scope" data-value="${r.id}"`):"")+
      (db.finance&&r.trade_side?button("전용품목장",`data-party-book="private" data-id="${r.id}"`):"")+
      (db.finance&&balances?button("거래내역 인쇄",`data-party-book="print" data-id="${r.id}"`):"")+
      (r.trade_side==="purchase"?"":button("홀딩 조회",'data-jump="holds"')+button("주문 조회",'data-jump="orders"'));
  } else if(active==="holds"){
    desc=info(`${stockPartyLabel(r)}　·　${holdLabel(r,states)}　·　요청량 ${fmt(r.quantity)}${s.unit}${remainingHoldText(r,s.unit)}　·　${kst(r.expires_at).replace("T"," ")} 만료　·　${r.reason}`);
    if(r.autoReleased)desc+=info("미사용 잔량 "+fmt(r.remaining)+s.unit+" 자동 해제 · 전환된 주문예약은 유지됩니다.");
    if(["pending","approved"].includes(r.status)) actions+=command("release");
    if(r.status==="pending") {
      if(r.requester!==db.actor) actions+=command("approve",true);
      else desc+=info("다른 물류 관리자의 승인이 필요합니다.");
    }
    if(r.status==="approved") actions+=command("reserve",true,"주문 전환");
    actions+=button("품목 재고",'data-jump="stock"');
  } else if(active==="orders"){
    const partyCode=stockPartyCodes.get(r.party_id);
    desc=info([r.party,partyCode&&"거래처코드 "+partyCode,s.name,"품목코드 "+s.code,s.warehouse].filter(Boolean).join(" · "));
    desc+=info([r.balju_order&&"발주모아 주문번호 "+r.balju_order,"주문행 "+(r.component_line||r.line_ref),
      r.component_line&&"예약행 "+r.line_ref].filter(Boolean).join(" · "));
    const qty=n=>fmt(n)+(s.unit||"");
    desc+=info([r.component_note|| (r.hold_id?"홀딩에서 전환":"일반 예약"),
      "최초 예약 "+qty(r.quantity),"미출고 "+qty(r.remaining),"반품 가능 "+qty(orderReturnLimit(r))].join(" · "));
    desc+="<p>"+escapeHTML("출고요망일 "+(r.ship_by||"미지정")+" · "+shippingLabel(r))+" · "+
      orderStateMarkup(orderStatus(r),escapeHTML)+"</p>";
    if(r.last_shipped)desc+=info("최근 출고일 "+r.last_shipped+
      (orderMatches(r,"shipped")?" · 전량 출고 이력":" · 일부 출고 이력")+" · 품목별 물류 기준");
    if(r.order_category){
      const name=orderNames.get(r.order_category);
      desc+='<p data-order-category>주문분류 · '+escapeHTML(name||String(r.order_category))+'</p>';
    }
    if(r.order_memo)desc+='<p class="orderMemo"><b>수주 비고 (내부용)</b>\n'+escapeHTML(r.order_memo)+"</p>";
    actions+=button("처리 이력","data-order-history")+button("수주서 인쇄","data-order-slip");
    if(can("reserve"))actions+=button("자료복사","data-copy-order");
    if(r.remaining)actions+=command("order_due");
    if(r.remaining&&r.balju_order==null){
      actions+=command("order_memo");
      if(db.orderCategories?.rows.length)actions+=command("assign_order_category");
    }
    if(r.component_id){
      const parent=stockById.get(r.component_parent);
      const per=Number.isSafeInteger(r.component_per)&&r.component_per>0&&r.component_per*r.component_lots===r.quantity
        ?"세트당 "+qty(r.component_per):"세트당 수량 미확인";
      desc+=info(["세트 "+(parent?.name||r.component_line),parent?.code&&"세트코드 "+parent.code,
        "최초 "+r.component_lots+"세트",per,"아래 개별 버튼은 선택한 구성품에만 적용됩니다."].filter(Boolean).join(" · "));
      actions+=button(can("ship")?"세트 단위 처리":"세트 현황","data-fulfil-components","primary");
    }
    if(orderReturnLimit(r)>0) actions+=command("return");
    if(r.remaining) actions+=command("cancel")+command("ship",true);
    if(db.fulfilment){
      for(const {move,linked,free:rest,recover,imported,status,sourceConflict} of orderVouchers(db,r)||[]){
        const sale=move.operation==="ship";
        const links=[...linked,...imported].map(e=>button((e.state==="draft"?"초안 ":"확정 ")+e.reference,
          'data-bill="'+e.id+'"')).join("");
        const write=db.permissions.includes("erp_finance_write");
        const add=status==="sale"&&write?
          button("매출 초안 작성",'data-ship="'+move.action_id+'"',"primary"):
          !sale&&rest&&write?recover.map(e=>button("반품 감액 · "+e.reference,
            'data-credit-sale="'+e.id+'" data-recovery="'+move.action_id+'"')).join(""):"";
        desc+='<div class="finlines">'+stamp(move.created_at)+" "+(sale?"출고":"회수")+" "+move.quantity+
          (sourceConflict?"　"+sourceMismatch:imported.length?"　발주모아 매출 등록됨 · 수불 연결 확인":"　미배정 "+rest)+links+add+
          (!sale&&rest&&!recover.length?"　원매출 확정 상태와 반품 잔량을 확인하세요.":"")+"</div>";
      }
    }
  } else {
    desc="<p>"+escapeHTML(`${operations[r.operation]}　·　담당자 #${r.actor}　·　`)+movementPostingLabel(r,r.note||"별도 메모 없음")+"</p>";
    if(["loss","dispose"].includes(r.operation))desc+=info(`${r.blocked_delta?"검수 대기":"판매가능"} 차감　·　실재고 ${fmt(r.delta)}${s.unit}　·　검수 ${fmt(r.blocked_delta)}${s.unit}`);
    const destination=transferDestination(r);
    actions=button(destination?"기존창고 재고":"품목 재고",'data-jump="stock"');
    if(active==="moves"&&!view().transfers&&!view().losses)
      actions+=button("수불 작업",'data-move-menu aria-haspopup="dialog"');
    if(destination)actions+=button("이동창고 재고",'data-jump="transferTarget"');
    if(r.entry_id&&db.finance){
      const status=movementStatement?.(r);
      if(status)desc+='<p data-movement-statement>개별 명세서 · '+escapeHTML(status)+'</p>';
      actions+=button("원전표 보기",`data-bill="${r.entry_id}"`);
    }
  }
  const kit=s&&stockView()?kitCapacityText(s,true):"";
  const summary = s ? `<div class="summary"><strong>${active==="products"?escapeHTML(s.code)+" · ":""}${escapeHTML(s.name)} · ${escapeHTML(s.warehouse)}</strong>
    <span>실물 ${fmt(s.actual)} − 홀딩 ${fmt(s.held)} − 예약 ${fmt(s.reserved)} − 검수 ${fmt(s.blocked)} − 안전 ${fmt(s.safety)}</span>
    ${stockBalanced(s)?`<b class="${s.available<=0?"shortage":""}">${kit?"본품 ":""}판매가능 ${fmt(s.available)}${escapeHTML(s.unit)}</b>`:'<b class="shortage">판매가능 수량 확인 필요 · 다시 조회하세요.</b>'}
    ${kit?`<span data-kit-capacity>${escapeHTML(kit)}</span>`:""}</div>` : "";
  return summary+desc+(actions?'<div class="buttons">'+actions+"</div>":"");
}
function bindMovementSort(v,fields,sorting,columns,order){
  const picker=document.createElement("select");
  picker.id="moveSort";
  picker.setAttribute("aria-label","수불부 정렬");
  picker.add(new Option("기본 순서",""));
  $("moveScope").after(picker);
  for(const {key,label,column,options} of fields){
    const asc=key+"Asc",desc=key+"Desc";
    picker.add(new Option(options?.[0]||label+" ↑",asc));
    picker.add(new Option(options?.[1]||label+" ↓",desc));
    const heading=columns[order.indexOf(column)];
    if(!heading)continue;
    const direction=sorting?.key===key?sorting.sort:null;
    if(direction)heading.setAttribute("aria-sort",direction);
    const toggle=document.createElement("button");
    toggle.type="button";
    toggle.dataset.moveSort=key;
    if(key==="price")toggle.dataset.movePriceSort="";
    toggle.textContent=heading.textContent;
    const next=direction==="ascending"?1:0;
    toggle.setAttribute("aria-label",(options?.[next]||label+(next?" 내림차순":" 오름차순"))+" 정렬");
    toggle.onclick=()=>{
      picker.value=direction==="ascending"?desc:asc;
      picker.dispatchEvent(new Event("change"));
      $("list").querySelector('[data-move-sort="'+key+'"]')?.focus({preventScroll:true});
    };
    heading.replaceChildren(toggle);
  }
  picker.value=sorting?sorting.key+(sorting.sort==="ascending"?"Asc":"Desc"):"";
  picker.onchange=()=>{
    const price=isMovementPrice(picker.value);
    if(price)v.moveMeasure=picker.value;
    else if(isMovementPrice(v.moveMeasure))v.moveMeasure="price";
    v.moveOrder=price?"":picker.value;
    v.scroll=0;
    draw();
    $("moveSort").focus({preventScroll:true});
  };
}
function prepareMovementFields(v){
  $("moveField")?.remove();
  $("moveMeasure")?.remove();
  if(active!=="moves"||v.transfers||v.losses)return {};
  const key="erp.moveField."+db.actor;
  if(v.moveFieldOwner!==db.actor){
    v.moveFieldOwner=db.actor;
    v.columnOrder=[];
    v.columnLocks=[];
    v.moveField="note";
    v.moveMeasure="";
    v.moveOrder="";
    try{v.moveField=movementField(localStorage.getItem(key)).key;}catch{}
  }
  const select=document.createElement("select");
  select.id="moveField";
  select.setAttribute("aria-label","수불부 표시 열");
  select.title="수불 비고 또는 현재 품목대장 정보 표시";
  for(const field of movementFields)select.add(new Option(field.label,field.key));
  select.value=v.moveField;
  const numbers=document.createElement("select");
  numbers.id="moveMeasure";
  numbers.setAttribute("aria-label","수불부 추가 수치");
  numbers.add(new Option("추가 열 없음",""));
  numbers.add(new Option("창고 현재고","actual"));
  if(db.finance&&db.permissions.includes("erp_finance_view")){
    numbers.add(new Option("원전표 세액","tax"));
    numbers.add(new Option("원전표 단가","price"));
    numbers.add(new Option("거래단가순 ↑","priceAsc"));
    numbers.add(new Option("거래단가순 ↓","priceDesc"));
  }
  const measure=movementMeasure(db,v.moveMeasure);
  if(!measure)v.moveMeasure="";
  numbers.value=v.moveMeasure;
  numbers.title=measure?.hint||"수불부에 추가로 표시할 값";
  $("reload").before(select,numbers);
  return {fieldSelect:select,measureSelect:numbers,measure};
}
function focusProductRow(retained=true){
  const target=retained?$("list").querySelector(mobile.matches?".cards .active":"tr.selected"):$("search");
  target?.focus({preventScroll:true});
  target?.scrollIntoView({block:"nearest",inline:"nearest"});
}
function drawFilteredList(){
  draw();
  if(stockView()||(active==="holds"&&view().exactStock)){
    const list=$("list");
    alignLedgerSelection(list);
    view().scroll=list.scrollTop;
  }
}
function bindMovementHeading(v){
  const title=$("title");
  title.textContent=labels.moves;
  if(v.transfers||v.losses)return;
  const stock=stockById.get(v.exactStock),party=db.parties.find(p=>p.id===v.moveParty);
  const profile=stock&&profileOf(stock);
  const product=stock?[stock.code,stock.name,profile.alias,profile.brand].filter(Boolean).join(" · "):"";
  const partner=party?tradeLabel(party)+" · "+party.code+" · "+party.name:"";
  const period=v.from&&v.from===v.to?v.from:v.from||v.to?(v.from||"처음")+" ~ "+(v.to||"현재"):"전체 기간";
  const heading=document.createElement("button");
  heading.id="moveHeading";
  const base=document.createElement("span");
  base.className="moveBase";
  base.textContent=labels.moves+" · ";
  const scope=[product,v.warehouse,partner].filter(Boolean).join(" · ");
  const query=v.query.trim();
  const searched=query&&query!==stock?.code&&query!==party?.code;
  const summary=[scope,period,searched?"검색어 적용":""].filter(Boolean).join("　|　");
  heading.append(base,summary);
  heading.title=heading.textContent+" · "+(stock?"품목 선택":party?"거래처 선택":"자료일자 찾기");
  heading.setAttribute("aria-label",heading.title);
  title.replaceChildren(heading);
  const dates=$("moveDatePick");
  dates.onclick=()=>{
    const counts=new Map();
    for(const row of db.moves){
      if(v.exactStock&&row.stock_id!==v.exactStock)continue;
      if(v.warehouse&&stockById.get(row.stock_id)?.warehouse!==v.warehouse)continue;
      if(v.moveParty&&row.party_id!==v.moveParty)continue;
      const day=kst(row.created_at).slice(0,10);
      counts.set(day,(counts.get(day)||0)+1);
    }
    const dateScope=scope||"전체 수불";
    findMovementDate(v,counts,selected&&kst(selected.created_at).slice(0,10),dateScope,(from,to,period)=>{
      Object.assign(v,{from,to,period,scroll:0,id:null,filters:{},query:stock?.code||"",printSelection:null});
      draw();
      $("moveDatePick")?.focus({preventScroll:true});
    },db.asOf.slice(0,10));
  };
  heading.onclick=()=>{
    const select=$("movePartner");
    if(stock)$("moveItemOpen").click();
    else if(party&&select){
      select.focus();
      try{select.showPicker?.();}catch{}
    }else dates.click();
  };
  return summary;
}
function draw(){
  const v=view(), warehouses=[...new Set(db.stock.map(s=>s.warehouse))];
  if(active==="products"&&v.productLead===undefined){
    v.sort="code";
    if(db.actor!=null){
      try{
        const sort=localStorage.getItem(productLayoutKey("Sort"));
        if(productSorts.includes(sort))v.sort=sort;
        v.reportFilter??=localStorage.getItem(productLayoutKey("ShowNotPrint"))==="0"?"included":"";
        v.showItemDetail??=localStorage.getItem(productLayoutKey("Detail"))==="1";
      }catch{}
    }
    v.showItemDetail??=false;
    loadProductLayout(v);
  }
  const {fieldSelect,measureSelect,measure}=prepareMovementFields(v);
  if(v.category&&v.category!=="none"&&!categories.has(Number(v.category)))v.category="";
  if(active==="journal"&&v.period===undefined)setPeriod(v,"0",db.asOf.slice(0,10));
  $("finance").hidden=!inFinance();
  $("stockSignals").hidden=!(active==="stock"||active==="holds");
  if(!$("stockSignals").hidden)signals(db,v.signal,lastStockCheck);
  const journal=active==="journal";
  document.querySelector("article").classList.toggle("accounting",inFinance()||journal);
  $("daybook").hidden=!journal;
  if(!journal)$("daybook").replaceChildren();
  tree(db,active,v,labels,warehouses,itemTypes,navigate);
  if(journal)return daybook(db,v,navigate,refresh,rows=>copySelectedSlips(db,rows,api,refresh,navigate),
    {recordedPriceBasis,receipt:(data,row,entries)=>journalReceipt(data,row,entries,api),
      statementStatus:statementStatusLookup(db.finance),
      openArchive:({sale,last})=>statement(db,sale,api,refresh,last,id=>showEntryHistory(db,api,id)),
      statements:(data,rows)=>journalStatements(data,rows,api),history:entry=>showEntryHistory(db,api,entry),
      enterTrade:(kind,id)=>ledger.openJournal(db,kind,id,v),
      openPlan:entry=>planEditor(db,entry,api,refresh),
      journalCopyBook,checkBalance:(cash,id)=>balanceCheck(db,api,cash,id),compareStatements:(data,filters)=>compareStatements(data,filters,api),sourceStock:voucherStockLabels(db),
      privateItem:row=>privateSlipAction(db,row,api,refresh),
      reviewMoves:db.permissions.includes("erp_view")&&db.permissions.includes("erp_finance_view")&&
        db.orders&&db.fulfilment?()=>reviewOrderVouchers(v):null,
      openMemos:current=>slipMemos(db,api,v,"",current),
      readParty:party=>api({op:"party_info",actor:db.actor,party})});
  $("search").value=v.query;
  if(inFinance()){
    $("list").replaceChildren();
    $("detail").replaceChildren();
    return ledger.start(db,active,v);
  }
  $("warehouse").hidden=active==="parties";
  $("warehouse").innerHTML='<option value="">전체 창고</option>'+warehouses.map(w=>`<option>${escapeHTML(w)}</option>`).join("");
  $("warehouse").value=v.warehouse;
  const q=v.query.trim().toLowerCase();
  $("search").placeholder=active==="products"?({exact:"품목코드 전체 일치",name:"품목명 검색",code:"품목코드 검색",alias:"품목코드 · 전용 별칭 검색",
    catalog:"품목코드 · 품목명 · 품목별칭 · 브랜드 · 분류명 검색",
    unit:"품목코드 · 단위 검색",
    nickname:"품목코드 · 품목별칭 검색",brand:"품목코드 · 브랜드명 검색",specification:"품목코드 · 품목 규격 검색"}[v.searchBy]||"품목코드 · 품목명 검색"):"품목명 · 코드 · 거래처 검색";
  if(active==="moves"&&v.transfers)$("search").placeholder="품목명 · 코드 · 창고 검색";
  if(active==="moves"&&v.losses)$("search").placeholder="품목명 · 코드 · 분실 · 폐기 · 참고사항";
  if(active==="orders")$("search").placeholder="주문번호 · 품목 · 거래처 · 주문분류 · 상태 · 날짜";
  const matchOrder=active==="orders"&&q?orderRowSearch(v.query,db.parties,orderNames):null;
  const matchHold=active==="holds"&&q?holdRowSearch(v.query):null;
  const matchTransfer=active==="moves"&&v.transfers&&q?transferRowSearch(v.query):null;
  if(active==="orders")$("search").title="수주 비고 검색 가능 · 공백으로 조건 조합 · 정확히 찾기 예시 예약등록일:20261221 출고요망일:20261223 최근출고일:20261223 또는 전량출고일:2026-12-23 · 주문분류:\"기관 전용\" 거래처코드:S1 품목코드:P1 창고:본창고 주문번호:SO-1 주문행:UID-1 · 예약행별 주문수량:10 출고수량:7 미출고:2 취소수량:1 회수수량:2 반품잔량:5 (출고−회수) · 세트코드:SET1 예약행:UID-1#2 (대소문자 구분)";
  else if(active==="holds")$("search").title='조건 조합 예시 거래처코드:S1 품목코드:PAN 창고:"제2 창고" 요청수량:10 확정잔량:8 만료일:20261223 (한국 시간)';
  else if(active==="moves"&&v.transfers)$("search").title='조건 조합 예시 기존창고:본창고 이동창고:"제2 창고" 품목코드:PAN';
  else $("search").removeAttribute("title");
  if(active==="orders"&&v.orderCategory&&v.orderCategory!=="none"&&
      !db.orderCategories?.rows.some(row=>String(row.code)===v.orderCategory)){
    v.orderCategory="";
    v.id=null;
    v.scroll=0;
    $("notice").textContent="선택한 주문분류가 목록에서 제외되어 전체 분류를 조회합니다.";
  }
  const missingHolds=active==="holds"&&db.holds===null;
  records=(stockView()?db.stock:missingHolds?[]:db[active]).filter(r=>{
    const s=item(r);
    if((active==="holds"||active==="stock")&&v.exactStock&&s?.id!==v.exactStock)return false;
    if(active==="parties"&&v.partySide&&v.partySide!==(r.trade_side||"legacy"))return false;
    if(active==="products"){
      if((v.hasStock&&r.actual<=0)||(v.warehouse&&r.warehouse!==v.warehouse))return false;
      if(v.reportFilter&&!!profileOf(r).exclude_report!==(v.reportFilter==="excluded"))return false;
      if(v.category&&String(profileOf(r).category??"none")!==v.category)return false;
      if(!productBrandMatch(profileOf(r).brand,v.brandFilter))return false;
      if(v.itemType&&!productTypeMatch(v.itemType,profileOf(r).item_type,db.componentRecipes,r.id))return false;
      if(v.searchBy==="catalog"){
        const profile=profileOf(r);
        return productCatalogMatch(r,profile,categories.get(profile.category)?.name,q);
      }
      if(v.searchBy==="exact")return !q||r.code.trim().toLowerCase()===q;
      if(v.searchBy==="alias")return db.finance&&productAliases(aliasIndex,r.code,v.aliasScope,q).length>0;
      if(v.searchBy==="unit")return [r.code,r.unit||""].some(x=>x.toLowerCase().includes(q));
      if(["nickname","brand","specification"].includes(v.searchBy)){
        const field=v.searchBy==="nickname"?"alias":v.searchBy;
        return [r.code,profileOf(r)[field]||""].some(x=>x.toLowerCase().includes(q));
      }
      const target=v.searchBy==="name"?r.name:v.searchBy==="code"?r.code:r.code+" "+r.name;
      return target.toLowerCase().includes(q);
    }
    if(active==="moves"){
      if(v.losses&&!["loss","dispose"].includes(r.operation))return false;
      if(v.transfers){
        if(r.operation!=="transfer"&&!(v.showHiddenTransfers&&r.operation==="transfer_in"&&r.unlinked_transfer_in))return false;
        const dest=transferDestination(r);
        if(v.warehouse&&v.warehouse!==s.warehouse&&v.warehouse!==dest?.warehouse)return false;
      }
      if(v.moveParty&&v.moveParty!==r.party_id)return false;
      const day=kst(r.created_at).slice(0,10);
      if((v.from&&day<v.from)||(v.to&&day>v.to)||(v.exactStock&&v.exactStock!==r.stock_id))return false;
    }
    if((active==="orders"||active==="holds")&&v.moveParty&&r.party_id!==v.moveParty)return false;
    if(active==="orders"&&v.mineOnly==="1"&&r.reserved_by_me!==true)return false;
    if(active==="orders"&&v.orderCategory&&String(r.order_category??"none")!==v.orderCategory)return false;
    if(active==="orders"&&v.shipping&&!orderMatches(r,v.shipping,kst(db.asOf).slice(0,10)))return false;
    const displayed=fieldSelect?movementField(v.moveField).read(r,s,profileOf(s)):"";
    if(!signalMatch(r,v.signal)||(!v.transfers&&v.warehouse&&s&&s.warehouse!==v.warehouse))return false;
    const fields=[r.name,r.code,r.party,r.party_code,r.line_ref,r.balju_order,r.note,r.component_line,r.ship_by,
        displayed,
        active==="orders"?orderStatus(r):"",active==="orders"?kst(r.created_at).slice(0,10):"",
        stockById.get(r.component_parent)?.name,stockById.get(r.component_parent)?.code,
        s?.code,s?.name,operations[r.operation],active==="parties"?tradeLabel(r):""];
    if(matchHold)return matchHold(r,s,stockPartyCodes.get(r.party_id),[...fields,holdLabel(r,states)]);
    if(matchTransfer)return matchTransfer(r,s,transferDestination(r),fields);
    return matchOrder?matchOrder(r,s,stockById.get(r.component_parent),fields):fields.some(x=>x?.toLowerCase().includes(q));
  });
  if(active==="products"){
    const compare=new Intl.Collator("ko",{numeric:true}).compare;
    const typeRank=r=>itemTypes.indexOf(profileOf(r).item_type);
    const categoryName=r=>categories.get(profileOf(r).category)?.name||"";
    const order=r=>v.sort==="brand"?profileOf(r).brand||"":v.sort==="name"?r.name:r.code;
    records.sort((a,b)=>{
      if(!v.sort||v.sort==="code")return compareCatalogCodes(a.code,b.code);
      if(v.sort==="category"){
        const left=categoryName(a),right=categoryName(b);
        return Number(!left)-Number(!right)||compare(left,right)||compare(a.code,b.code);
      }
      if(v.sort==="type"){
        const left=typeRank(a),right=typeRank(b);
        return Number(left<0)-Number(right<0)||left-right||compare(a.code,b.code);
      }
      return compare(order(a),order(b))||compare(a.code,b.code);
    });
  }
  if(active==="parties"){
    const sort=partyOrder(v.partySort);
    const cmp=(a,b)=>a.localeCompare(b,"ko",{numeric:true});
    records.sort((a,b)=>{
      if(sort==="ar"||sort==="ap"){
        const diff=(balances.get(b.id)?.[sort]??0n)-(balances.get(a.id)?.[sort]??0n);
        if(diff)return diff>0n?1:-1;
      }
      return (sort==="code"?0:cmp(a.name,b.name))||cmp(a.code,b.code);
    });
  }
  if(active==="orders")sortOrderRows(records,v.orderSort,v.shipping);
  const sortFields=fieldSelect?movementSortFields(v.moveField,v.moveMeasure):[];
  const sorting=movementSort(sortFields,measure?.sort?v.moveMeasure:v.moveOrder,measure);
  if(sorting)records.sort(sorting.compare);
  const [headers,rawRows]=grid(measure);
  const rows=[];
  records=records.filter((r,i)=>{
    if(!matchesColumns(rawRows[i],v.filters))return false;
    rows.push(rawRows[i]);return true;
  });
  const matchedCount=records.length;
  if(active==="products"&&v.limit&&records.length>v.limit){
    records=records.slice(0,v.limit);
    rows.length=v.limit;
  }
  selected=records.find(r=>keyOf(r)===v.id)||records[0];
  if(!missingHolds)v.id=selected?keyOf(selected):null;
  $("commands").innerHTML=active==="parties"?command("party",true):
    stockView()?command("party")+command("sku",true):button("재고 선택",'data-tab="stock"');
  if(active==="parties"){
    $("commands").insertAdjacentHTML("afterbegin",`<select id="partySide" aria-label="거래처 구분">
        <option value="">전체 거래처</option><option value="purchase">매입처</option><option value="sale">매출처</option>
        <option value="legacy">기존·미분류</option></select>
      <select id="partySort" aria-label="거래처 정렬"><option value="name">장부명순</option><option value="code">번호순</option>
        ${db.finance&&balances?'<option value="ar">외상미수금 큰 순</option><option value="ap">외상미지급금 큰 순</option>':""}</select>`);
    if(!balances){
      $("commands").insertAdjacentHTML("beforeend",'<button type="button" id="partyRetry">잔액 다시 조회</button>');
      $("partyRetry").onclick=()=>refresh();
    }
    for(const key of ["partySide","partySort"]){
      $(key).value=key==="partySort"?partyOrder(v[key]):v[key]||"";
      $(key).onchange=e=>{v[key]=e.target.value;v.scroll=0;v.id=null;draw();};
    }
  }
  if(active==="stock")$("commands").insertAdjacentHTML("afterbegin",button("전체 재고 보고",'data-report="stock"')+button("정기 보고",'data-report="scheduled"'));
  if(active==="stock"){
    $("commands").insertAdjacentHTML("beforeend",button("창고관리",'id="warehouses"'));
    $("warehouses").onclick=showWarehouses;
    $("commands").insertAdjacentHTML("beforeend",button("창고별 보고서",'id="warehouseReport"'));
    $("warehouseReport").onclick=()=>warehouseReport(db,api,escapeHTML,v.warehouse);
    $("commands").insertAdjacentHTML("beforeend",button("발주예측",'id="forecastOpen"'));
    $("forecastOpen").disabled=!records.length;
    $("forecastOpen").onclick=()=>forecastDialog(records,db.asOf,escapeHTML);
  }
  if(active==="stock"&&can("opening_batch")){
    $("commands").insertAdjacentHTML("beforeend",button("기초재고 일괄수정",'id="openingBatch"'));
    $("openingBatch").disabled=!records.length;
    $("openingBatch").onclick=()=>openingBatch(db,api,records.map(r=>r.id),refresh,escapeHTML);
  }
  if(active==="moves"||active==="stock"){
    $("commands").insertAdjacentHTML("beforeend",button("재고 재계산",'id="stockRecalculate"'));
    $("stockRecalculate").onclick=()=>recalculateStock((selected&&item(selected)?.code)||stockById.get(v.exactStock)?.code);
  }
  if(active==="orders"){
    $("commands").insertAdjacentHTML("afterbegin",`<select id="orderShipping" aria-label="출고 일정과 처리 상태 조회">
      <option value="">전체 주문</option><optgroup label="출고 일정"><option value="open">미출고 전체</option>
      <option value="late">기한 경과</option><option value="today">오늘 출고</option>
      <option value="upcoming">출고 예정</option><option value="unset">날짜 미지정</option></optgroup>
      <optgroup label="처리 상태"><option value="received">접수 · 출고 전</option><option value="partial">부분 출고</option>
      <option value="shipped">전량 출고 이력</option><option value="cancelled">취소 포함</option>
      <option value="returned">반품 포함</option></optgroup></select>
      <select id="orderOwner" aria-label="최초 예약 입력자 조회" title="최초 예약 입력자 기준입니다. 발주모아 출고 검토 담당자와는 별개입니다.">
        <option value="">전체 입력자</option><option value="1">내가 예약한 수주</option></select>
      <select id="orderSort" aria-label="주문 정렬"><option value="">기본 정렬</option>
      <option value="newest">최근 등록순</option><option value="oldest">등록일순</option>
      <option value="lastShip">최근 출고일순</option><option value="due">출고요망일순</option><option value="line">주문행 번호순</option>
      <option value="party">거래처명순</option></select>`);
    if(db.orderCategories?.rows.length){
      const filter=document.createElement("select");
      filter.id="orderCategoryFilter";
      filter.setAttribute("aria-label","주문분류 조회");
      filter.add(new Option("전체 주문분류",""));
      filter.add(new Option("분류 미지정","none"));
      for(const row of db.orderCategories.rows)filter.add(new Option(row.name,String(row.code)));
      filter.value=v.orderCategory||"";
      filter.onchange=()=>{v.orderCategory=filter.value;v.scroll=0;v.id=null;draw();};
      $("orderSort").before(filter);
    }
    $("orderSort").value=v.orderSort||"";
    $("orderSort").onchange=e=>{v.orderSort=e.target.value;v.scroll=0;v.id=null;draw();};
    $("orderOwner").value=v.mineOnly||"";
    $("orderOwner").onchange=e=>{v.mineOnly=e.target.value;v.scroll=0;v.id=null;draw();};
    $("orderShipping").value=v.shipping||"";
    $("orderShipping").onchange=e=>{v.shipping=e.target.value;v.scroll=0;v.id=null;draw();};
    $("commands").insertAdjacentHTML("beforeend",button("수주내역 인쇄",'id="printOrders"'));
    $("printOrders").onclick=()=>orderReport(v,warehouses);
    if(db.finance&&db.fulfilment){
      $("commands").insertAdjacentHTML("beforeend",button("전표 대조",'id="voucherReview"'));
      $("voucherReview").onclick=()=>reviewOrderVouchers(v);
    }
    if(can("order_category")&&db.orderCategories){
      $("commands").insertAdjacentHTML("beforeend",button("주문분류 관리",'id="orderCategories"'));
      $("orderCategories").onclick=()=>categoryDialog(db,api,escapeHTML,refresh,null,true);
    }
    if(can("reserve"))$("commands").insertAdjacentHTML("beforeend",button("발주모아 주문 대조","data-import-orders"));
  }
  if(active==="products"){
    $("commands").insertAdjacentHTML("afterbegin",`<label><input type="checkbox" id="onlyStock" ${v.hasStock?"checked":""}> 재고 품목만</label>
      <label><input type="checkbox" id="showItemDetail" title="이 브라우저에서 사용자별로 기억합니다. 초기화하면 기본 보기로 돌아갑니다." ${v.showItemDetail?"checked":""}> 품목명칭 상세히</label>
      <select id="productType" aria-label="품목구분 조회"><option value="">전체 구분</option><option value="none">미지정</option>
        ${itemTypes.map(type=>`<option>${type}</option>`).join("")}<option value="kit">세트 · 구성 등록</option></select>
      <select id="reportFilter" aria-keyshortcuts="Control+Alt+S" title="Ctrl+Alt+S 미출력 품목 포함 전환 · 미출력만 조회는 현재 탭에만 적용" aria-label="보고서 출력 설정 조회"><option value="">미출력 포함 전체</option>
        <option value="included">보고서 출력 품목만</option><option value="excluded">미출력 품목만</option></select>
      <select id="productLead" aria-label="품목대장 첫 표시 항목" title="목록의 첫 열과 모바일 카드 제목만 바꿉니다. 검색·정렬·인쇄는 유지됩니다."><option value="">기본 배치</option></select>
      <select id="productSort" aria-label="품목 정렬" title="정렬별로 첫 칸과 상세 표시 열을 기억합니다. 초기화하면 모든 정렬이 기본 배치로 돌아갑니다."><option value="code">품목코드순</option><option value="name">품목명순</option><option value="brand">브랜드순</option>
        <option value="category">품목분류별</option><option value="type">품목구분별</option></select>
      <select id="productSearchBy" aria-label="품목 검색 범위"><option value="both">품목코드+품목명</option><option value="name">품목명만</option><option value="code">품목코드만</option></select>
      <select id="productLimit" aria-label="품목 최대 건수"><option value="0">전체 건수</option><option value="50">최대 50건</option><option value="100">최대 100건</option><option value="500">최대 500건</option></select>
      <button id="productPrint" ${records.length?"":"disabled"}>품목리스트 인쇄${matchedCount>records.length?" ("+records.length+"건)":""}</button>`);
    if(db.finance){
      $("productSearchBy").add(new Option("품목코드+전용별칭","alias"));
      if(v.searchBy==="alias"){
        const party=document.createElement("select");
        party.id="aliasScope";
        party.setAttribute("aria-label","전용 별칭 거래처");
        party.add(new Option("전체 전용품목장",""));
        for(const [id,label] of [...aliasIndex.scopes].sort((a,b)=>a[1].localeCompare(b[1],"ko"))){
          party.add(new Option(label,id));
        }
        if(v.aliasScope&&!aliasIndex.scopes.has(v.aliasScope))party.add(new Option("사용 중인 별칭 없음",v.aliasScope));
        party.value=v.aliasScope||"";
        party.onchange=()=>{v.aliasScope=party.value;v.scroll=0;drawFilteredList();};
        $("productSearchBy").after(party);
      }
    }
    $("productType").value=v.itemType||"";
    $("productType").onchange=e=>{v.itemType=e.target.value;v.scroll=0;drawFilteredList();};
    const category=document.createElement("select");
    category.id="productCategory";
    category.setAttribute("aria-label","품목분류 조회");
    category.add(new Option("전체 분류",""));
    category.add(new Option("미분류","none"));
    for(const row of categories.values())category.add(new Option(row.name,String(row.code)));
    category.value=v.category||"";
    category.onchange=()=>{v.category=category.value;v.scroll=0;drawFilteredList();};
    $("productSort").before(category);
    const brand=document.createElement("select");
    brand.id="productBrand";
    brand.setAttribute("aria-label","품목 브랜드 조회");
    brand.add(new Option("전체 브랜드",""));
    brand.add(new Option("브랜드 등록 품목","assigned"));
    brand.add(new Option("브랜드 미등록 품목","empty"));
    const brands=new Set(db.stock.map(row=>profileOf(row).brand?.trim()).filter(Boolean));
    for(const name of [...brands].sort((a,b)=>a.localeCompare(b,"ko"))){
      brand.add(new Option("브랜드 · "+name,"brand:"+name));
    }
    if(v.brandFilter?.startsWith("brand:")&&!brands.has(v.brandFilter.slice(6))){
      brand.add(new Option("현재 품목 없음 · "+v.brandFilter.slice(6),v.brandFilter));
    }
    brand.value=v.brandFilter||"";
    brand.onchange=()=>{v.brandFilter=brand.value;v.scroll=0;drawFilteredList();};
    $("productSort").before(brand);
    if(can("item_category")){
      category.insertAdjacentHTML("afterend",button("품목분류 관리",'id="itemCategories"'));
      $("itemCategories").onclick=()=>categoryDialog(db,api,escapeHTML,refresh,code=>{
        go("products","");view().category=String(code);draw();
      });
    }
    $("productSearchBy").add(new Option("품목 통합검색","catalog"));
    $("productSearchBy").add(new Option("품목코드+품목별칭","nickname"));
    $("productSearchBy").add(new Option("품목코드+브랜드명","brand"));
    $("productSearchBy").add(new Option("품목코드+품목 규격","specification"));
    $("productSearchBy").add(new Option("품목코드+단위","unit"));
    $("productSearchBy").add(new Option("품목코드 전체 일치","exact"));
    $("productSearchBy").value=v.searchBy||"both";
    $("productSearchBy").onchange=e=>{v.searchBy=e.target.value;v.aliasScope="";v.scroll=0;drawFilteredList();$("search").focus();};
    $("productLimit").value=String(v.limit||0);
    $("productLimit").onchange=e=>{v.limit=Number(e.target.value);v.scroll=0;drawFilteredList();};
    $("productPrint").onclick=()=>{
      // Keep the selected rows and component quantities on the same preview snapshot.
      const capacities=new Map();
      for(const row of records){
        const parts=db.componentRecipes?.[row.id]?.parts;
        if(parts?.length)capacities.set(row.id,warehouseKitCapacity(stockById,row,parts)?.capacity??null);
      }
      productPrint(db,records,v,null,capacities);
    };
    if(v.registrationOrigin){
      $("productPrint").insertAdjacentHTML("beforebegin",button("이전 조회로",'id="productRegistrationBack"'));
      $("productRegistrationBack").onclick=()=>{
        tabs.set("products",v.registrationOrigin);
        $("search").value=view().query;
        drawFilteredList();
        focusProductRow(!!selected);
      };
    }
    if(can("item_profile")&&db.finance.gradeSettings){
      $("productPrint").insertAdjacentHTML("beforebegin",button("매출등급가 설정",'id="openGradeSettings"'));
      $("openGradeSettings").onclick=()=>gradeSettingsDialog(db,api,refresh);
    }
    $("onlyStock").onchange=e=>{v.hasStock=e.target.checked;drawFilteredList();};
    $("reportFilter").value=v.reportFilter||"";
    $("reportFilter").onchange=e=>{
      v.reportFilter=e.target.value;
      if(db.actor!=null&&v.reportFilter!=="excluded"){
        try{localStorage.setItem(productLayoutKey("ShowNotPrint"),v.reportFilter==="included"?"0":"1");}catch{}
      }
      v.scroll=0;
      drawFilteredList();
    };
    function changeProductColumns(){
      const next=productColumns(v.showItemDetail),filters={};
      for(const [index,value] of Object.entries(v.filters||{})){
        const col=next.indexOf(headers[index]);
        if(col>=0)filters[col]=value;
      }
      v.filters=filters;
      drawFilteredList();
      $("list").scrollLeft=0;
    }
    const lead=$("productLead");
    for(const [key,label] of productLeadFields)lead.add(new Option("첫 칸 · "+label,key));
    lead.value=v.productLead;
    lead.onchange=()=>{
      setProductLead(lead.value);
      drawFilteredList();
      $("list").scrollLeft=0;
      $("productLead").focus({preventScroll:true});
    };
    $("showItemDetail").onchange=e=>{
      v.showItemDetail=e.target.checked;
      rememberProductDetail(v.showItemDetail);
      changeProductColumns();
    };
    if(v.showItemDetail&&db.finance){
      const chosen=displayFields();
      for(const [i,key] of ["itemFirst","itemSecond"].entries()){
        const select=document.createElement("select");
        select.id=key;
        select.setAttribute("aria-label","상세 표시 열 "+(i+1));
        for(const f of productDisplayFields(db.finance)){
          if(!i&&f.second)continue;
          const option=new Option((i+1)+"열 · "+f.name,f.key);
          option.disabled=f.key===chosen[1-i].key;
          select.add(option);
        }
        select.value=chosen[i].key;
        select.onchange=()=>{v[key]=select.value;rememberProductDetail(true);changeProductColumns();};
        $("reportFilter").before(select);
      }
    }
    $("productSort").value=v.sort||"code";
    $("productSort").onchange=e=>{
      v.sort=e.target.value;
      if(db.actor!=null){
        try{localStorage.setItem(productLayoutKey("Sort"),v.sort);}catch{}
      }
      loadProductLayout(v);
      changeProductColumns();
      $("productSort").focus({preventScroll:true});
    };
  }
  if(active==="moves"){
    $("commands").insertAdjacentHTML("afterbegin",`<input type="date" id="moveFrom" aria-label="수불 시작일" value="${v.from||""}"> ~
      <input type="date" id="moveTo" aria-label="수불 종료일" value="${v.to||""}">`);
    $("moveFrom").onchange=e=>{v.from=e.target.value;if(v.period==="1"||v.period==="0"){v.period="1";v.to=v.from;}draw();};
    $("moveTo").onchange=e=>{v.to=e.target.value;v.period="2";draw();};
    $("commands").insertAdjacentHTML("afterbegin",`<select id="moveScope" aria-label="수불 구분"><option value="all">전체 수불</option><option value="transfer">창고이동내역</option><option value="losses">분실폐기장</option></select>`);
    $("moveScope").value=v.transfers?"transfer":v.losses?"losses":"all";
    if(!v.transfers&&!v.losses){
      $("commands").insertAdjacentHTML("beforeend",button("품목별 조회",'id="moveItemOpen" aria-haspopup="dialog"'));
      $("moveItemOpen").onclick=()=>movementItemsDialog(db,v,navigate);
      $("commands").insertAdjacentHTML("beforeend",button("자료일자 찾기",'id="moveDatePick" aria-haspopup="dialog"'));
    }
    const movementScope=bindMovementHeading(v);
    $("commands").insertAdjacentHTML("beforeend",button("물류거래내역",'id="movementReport"'));
    $("movementReport").onclick=()=>movementReport(v,warehouses);
    if(v.movementOrigin&&v.movementOrigin.actor===db.actor){
      $("commands").insertAdjacentHTML("beforeend",button("물류 조회로 복귀",'id="backToMovementReport"'));
      $("backToMovementReport").onclick=()=>movementReport(v,warehouses,v.movementOrigin);
    }
    $("moveScope").onchange=e=>{
      Object.assign(v,{transfers:e.target.value==="transfer",losses:e.target.value==="losses",showHiddenTransfers:false,filters:{},moveParty:"",exactStock:null,scroll:0,id:null,printSelection:null});
      draw();
    };
    if(v.transfers){
      $("commands").insertAdjacentHTML("beforeend",`<label><input type="checkbox" id="showHiddenTransfers" ${v.showHiddenTransfers?"checked":""}> 숨김자료 표시 (출고 미연결)</label>`);
      $("showHiddenTransfers").onchange=e=>{v.showHiddenTransfers=e.target.checked;v.scroll=0;v.id=null;draw();};
      $("commands").insertAdjacentHTML("beforeend",button("이동내역 인쇄",'id="printTransfers"'));
      $("commands").insertAdjacentHTML("beforeend",button("엑셀 출력",'id="exportTransfers"'));
      $("printTransfers").disabled=!rows.length;
      $("printTransfers").onclick=()=>printMovements("창고이동내역",headers,rows);
      $("exportTransfers").disabled=!rows.length;
      $("exportTransfers").onclick=async e=>{
        const btn=e.currentTarget;
        btn.disabled=true;
        try{
          await downloadStockSheet({op:"transfer_xlsx",actor:db.actor,includeHidden:!!v.showHiddenTransfers,ids:records.map(r=>r.action_id)});
        }catch(err){
          $("notice").classList.remove("success");
          $("notice").textContent=err.message;
        }finally{btn.disabled=false;}
      };
    }else if(v.losses){
      $("commands").insertAdjacentHTML("beforeend",button("분실폐기장 인쇄",'id="printLosses"'));
      $("printLosses").disabled=!rows.length;
      $("printLosses").onclick=()=>printMovements("분실폐기장",headers,rows);
    }else{
      $("commands").insertAdjacentHTML("beforeend",button("열 설정",'id="moveLayout" aria-haspopup="dialog"')+button("수불부 인쇄",'id="printMoves"'));
      $("printMoves").disabled=!rows.length;
      $("printMoves").onclick=()=>{
        const printable=rows.map((row,i)=>{
          const copy=[...row];
          copy[0]=kst(records[i].created_at).replace("T"," ");
          copy[3]=item(records[i]).code+" · "+row[3];
          return copy;
        });
        const filtered=Object.values(v.filters||{}).some(value=>value?.trim());
        const hints=[movementScope,filtered?"열 검색 적용":"",v.moveField==="specification"?"규격은 현재 품목대장 기준입니다.":"",measure?.hint,sorting?.hint];
        printMovements("재고 수불부",headers,printable,records.indexOf(selected),hints.filter(Boolean).join(" "),v.printSelection);
      };
    }
    if(!v.transfers&&!v.losses&&db.finance){
      const options=db.parties.map(p=>`<option value="${escapeHTML(p.id)}">${escapeHTML(tradeLabel(p)+" · "+p.code+" · "+p.name)}</option>`);
      $("movementReport").insertAdjacentHTML("beforebegin",`<select id="movePartner" aria-label="수불 거래처">
        <option value="">전체 거래처</option>${options.join("")}</select>`);
      $("movePartner").value=v.moveParty||"";
      $("movePartner").onchange=e=>{
        Object.assign(v,{moveParty:e.target.value,query:"",scroll:0,id:null});
        draw();
      };
      if(db.permissions.includes("erp_finance_write")){
        $("movementReport").insertAdjacentHTML("beforebegin",
          button("거래 입력 (F2)",'id="moveTrade"',"primary")+
          button("종합거래",'id="moveTotalDeal" title="여러 품목을 한 전표로 입력" aria-haspopup="dialog"'));
        const openTrade=totalDeal=>{
          const defaults=movementTradeDefaults(db,v,totalDeal);
          if(!defaults){
            $("notice").classList.remove("success");
            $("notice").textContent="수불 거래처와 조회 기간을 다시 확인하세요.";
            return;
          }
          go("ledger");
          ledger.openMovement(defaults);
        };
        $("moveTrade").onclick=()=>openTrade(false);
        $("moveTotalDeal").onclick=()=>openTrade(true);
      }
      $("commands").insertAdjacentHTML("beforeend",button("입출구분별 집계","data-slip-find")+button("입출품목 집계표","data-item-report"));
    }
  }
  if(active==="products")$("commands").insertAdjacentHTML("beforeend",
    button("검색 지우기",'data-product-clear title="검색어와 열 검색만 지웁니다. 분류·브랜드·정렬·표시 설정 유지 · ↓ 목록 이동"'));
  $("commands").insertAdjacentHTML("beforeend",button("초기화","data-reset-list"));
  const cardFields=active==="products"?displayFields():[];
  const order=fieldSelect?movementColumnOrder(headers.length,v.columnOrder):
    active==="products"?productColumnOrder(headers,v.productLead):null;
  $("list").innerHTML=table(headers,rows,true,order)+(records.length?'<div class="cards">'+records.map((r,i)=>card(r,i,cardFields,measure,order&&rows[i][order[0]])).join("")+"</div>":
    '<div class="empty">'+(missingHolds?"업체별 홀딩 확인 필요":db.stock.length||!stockView()?"조건에 맞는 자료가 없습니다.":"품목과 창고를 등록한 뒤 입고 수량을 입력하세요.")+"</div>");
  bindColumns($("list"),v,drawFilteredList);
  if(active==="products"){
    for(const row of $("list").querySelectorAll("[data-row]")){
      row.setAttribute("aria-keyshortcuts","Shift+F10 F5");
      row.title="품목 작업 · 오른쪽 클릭 또는 Shift+F10 · F5 목록 새로고침";
    }
    bindProductWidths(v);
    const names=new Set(productLeadFields.values());
    for(const th of $("list").querySelectorAll("thead tr:first-child th")){
      if(!names.has(th.textContent))continue;
      th.title="우클릭으로 첫 칸 선택";
      th.oncontextmenu=e=>{
        e.preventDefault();
        const select=$("productLead");
        select.focus();
        try{select.showPicker?.();}catch{} // Keyboard selection remains available.
      };
    }
  }
  if(fieldSelect){
    bindMovementSelection(v);
    const columns=$("list").querySelectorAll("thead tr:first-child th");
    bindMovementSort(v,sortFields,sorting,columns,order);
    const first=headers.length-(measure?2:1);
    for(const [offset,control] of [fieldSelect,measureSelect].entries()){
      const column=first+offset,heading=columns[order.indexOf(column)];
      if(heading){
        heading.title=control.title+" · 오른쪽 버튼으로 변경";
        heading.oncontextmenu=event=>{
          event.preventDefault();
          control.focus();
          try{control.showPicker?.();}catch{}
        };
      }
      control.onchange=()=>{
        const keepPriceFilter=control===measureSelect&&isMovementPrice(v.moveMeasure)&&isMovementPrice(control.value);
        v[control.id]=control.value;
        if(control===measureSelect&&isMovementPrice(control.value)&&control.value!=="price")v.moveOrder="";
        if(control===fieldSelect&&v.moveOrder?.startsWith("note"))v.moveOrder="";
        if(control===fieldSelect){
          try{localStorage.setItem("erp.moveField."+db.actor,v.moveField);}catch{}
        }
        if(v.filters&&!keepPriceFilter)delete v.filters[column];
        v.scroll=0;
        draw();
        const updated=$("list").querySelector('input[data-column="'+column+'"]');
        updated?.scrollIntoView({block:"nearest",inline:"nearest"});
        $(control.id).focus({preventScroll:true});
      };
    }
    bindMovementColumns(columns,headers,order,v,draw);
  }
  $("list").scrollTop=v.scroll;
  $("detail").hidden=!selected;
  $("detail").innerHTML=selected?detail(selected):"";
  const exactWarehouse=["stock","holds","moves"].includes(active)&&v.exactStock;
  $("clock").textContent=`한국 시간 ${kst(db.asOf).replace("T"," ")} 기준　·　${missingHolds?"홀딩 확인 필요":records.length+"건"}`+
    (exactWarehouse?" · 선택 품목·창고만 조회 · 초기화로 전체 보기":"")+
    (active==="moves"?"　·　최근 500건 범위":matchedCount>records.length?" 표시 / 전체 "+matchedCount+"건":"");
}
function recalculateStock(code){
  if(document.querySelector("dialog[open]"))return;
  const actor=db.actor,modal=document.createElement("dialog");
  modal.id="tradePreview";
  modal.className="ioReport";
  modal.setAttribute("aria-label","재고 재계산");
  modal.innerHTML=`<form class="buttons">
    <label>계산 범위<select name="scope">
      ${code?`<option value="item">해당품목 재고재계산 · ${escapeHTML(code)}</option>`:""}
      <option value="all">전체품목 재고재계산</option></select></label>
    <div><button type="button" data-close>닫기</button><button class="primary">다시 계산</button></div>
    </form><section><h2>재고 재계산</h2>
    <p>모든 창고의 전체 기간 수불을 계산해 현재 재고와 비교합니다. 저장된 수량과 금액은 유지됩니다.</p>
    <p>실재고 = 기초 + 입고 − 출고　·　판매가능 = 실재고 − 검수 − 홀딩 − 예약 − 안전</p>
    <p role="status"></p><div data-results></div></section>`;
  document.body.append(modal);
  const form=modal.querySelector("form"),scope=form.elements.scope;
  const results=modal.querySelector("[data-results]"),status=modal.querySelector("[role=status]");
  let turn=0;
  async function calculate(){
    const serial=++turn;
    status.textContent="수불내역을 합산하고 있습니다.";
    results.replaceChildren();
    try{
      const {rows}=await api({op:"stock_recalculate",actor,scope:scope.value,code:scope.value==="item"?code:""});
      if(turn!==serial||!modal.open)return;
      const headers=["품목코드 · 품목명","창고","단위","기초","입고","출고","실재고","검수","홀딩","예약","안전","판매가능","대조"];
      let diff=0;
      const data=rows.map(r=>{
        const match=r.calculated===r.actual&&r.sellable===r.available;
        if(!match)diff++;
        const check=match?"일치":"현재 실재고 "+fmt(r.actual)+" / 판매가능 "+fmt(r.available);
        return [r.code+" · "+r.name,r.warehouse,r.unit,r.opening,r.incoming,r.outgoing,r.calculated,
          r.blocked,r.held,r.reserved,r.safety,r.sellable,check];
      });
      status.textContent="품목·창고 "+fmt(rows.length)+"건 · 차이 "+fmt(diff)+"건";
      results.innerHTML=table(headers.map((h,i)=>i>=3&&i<=11?">"+h:h),data);
      for(const td of results.querySelectorAll("td"))td.dataset.label=headers[td.cellIndex];
    }catch(err){if(serial===turn)status.textContent=err.message;}
  }
  scope.onchange=calculate;
  form.onsubmit=e=>{e.preventDefault();calculate();};
  form.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  modal.showModal();
  calculate();
}

function orderHistory(row){
  if(!db.permissions.includes("erp_view")||document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog");
  const actor=db.actor;
  modal.id="tradePreview";
  modal.className="ioReport orderHistory";
  modal.setAttribute("aria-label","주문 처리 이력");
  modal.innerHTML=`<h2>주문 처리 이력</h2><div class="buttons">
    <label>처리 구분<select name="kind"><option value="">전체 이력</option>
      <option value="reserve">예약</option><option value="due">출고요망일 변경</option>
      <option value="memo">수주 비고 이력</option>
      <option value="category">주문분류 이력</option>
      <option value="ship">출고 확정</option><option value="cancel">예약 취소</option><option value="return">반품 입고</option>
    </select></label>
    <label>결과 검색<input type="search" name="query" placeholder="품목 · 날짜 · 처리 내용"></label>
    <div><button data-again>다시 조회</button><button data-print disabled>인쇄</button><button data-exit>닫기</button></div>
    </div>
    <section><p data-order></p><p data-dates></p><p role="status"></p><div data-results></div></section>`;
  document.body.append(modal);
  const find=q=>modal.querySelector(q);
  const kind=find("[name=kind]"),query=find("[name=query]"),results=find("[data-results]");
  const status=find("[role=status]"),print=find("[data-print]"),again=find("[data-again]");
  const when=value=>new Date(new Date(value).getTime()+32400000).toISOString().slice(0,19).replace("T"," ");
  let report=null;
  function render(){
    if(!report)return;
    const term=query.value.trim().toLowerCase();
    const headers=["처리 일시 (한국)","구분","품목코드 · 품목명","수량","실재고 증감","처리 내용"];
    if(report.finance)headers.push("전표번호");
    const rows=[],events=[];
    for(const e of report.events){
      if(kind.value&&e.kind!==kind.value)continue;
      const record=[when(e.at),e.label,[e.code,e.name].filter(Boolean).join(" · "),
        e.quantity==null?"":fmt(e.quantity)+e.unit,e.delta==null?"":(e.delta>0?"+":"")+fmt(e.delta),e.detail];
      if(report.finance)record.push(e.reference||"");
      if(!record.join(" ").toLowerCase().includes(term))continue;
      rows.push(record);events.push(e);
    }
    status.textContent=[kind.selectedOptions[0].text,term&&"검색 "+query.value.trim(),`${fmt(rows.length)}건 / 전체 ${fmt(report.events.length)}건`,
      report.finance?"배정 여부는 현재 기준 · 초안 포함":"물류 이력 기준"].filter(Boolean).join("　·　");
    print.disabled=!rows.length;
    if(!rows.length){results.textContent="조건에 맞는 이력이 없습니다.";return;}
    results.innerHTML=table(headers,rows);
    results.querySelectorAll("tbody tr").forEach((tr,i)=>{
      const event=events[i];
      for(const cell of tr.cells)cell.dataset.label=headers[cell.cellIndex];
      tr.dataset.kind=event.kind;
      if(report.finance&&event.entry){
        const link=document.createElement("button");
        link.type="button";
        link.textContent=event.reference;
        link.setAttribute("aria-label",event.reference+" 전표 이력");
        link.onclick=()=>showEntryHistory(db,api,event.entry);
        tr.cells[6].replaceChildren(link);
      }
    });
  }
  async function load(){
    if(again.disabled)return;
    report=null;
    again.disabled=print.disabled=true;
    results.replaceChildren();
    find("[data-order]").textContent=find("[data-dates]").textContent="";
    status.textContent="주문 처리 이력을 확인하고 있습니다.";
    try{
      const data=await api({op:"order_history",actor,order:row.id});
      if(!modal.open)return;
      const financeOption=kind.querySelector('[value="ledger"]');
      if(data.finance&&!financeOption)kind.add(new Option("전표 처리","ledger"));
      if(!data.finance&&financeOption){kind.value="";financeOption.remove();}
      query.placeholder=data.finance?"품목 · 날짜 · 전표번호 · 처리자":"품목 · 날짜 · 처리 내용 · 처리자";
      report=data;
      find("[data-order]").textContent=[data.line,data.party+" ("+data.partyCode+")",data.warehouse,
        data.parent&&data.parent+" · 전체 구성품","출고요망일 "+(data.shipBy||"미지정")].filter(Boolean).join("　/　");
      const last=(kind,label)=>{
        const match=data.events.filter(e=>e.kind===kind).at(-1);
        return match?label+" "+when(match.at).slice(0,10):"";
      };
      find("[data-dates]").textContent=[last("reserve","예약"),last("ship","최근 출고"),last("cancel","최근 예약 취소"),
        last("return","최근 회수"),last("memo","최근 수주 비고 처리"),last("ledger","최근 전표 처리")].filter(Boolean).join("　·　");
      render();
    }catch(err){status.textContent=err.message;}
    finally{again.disabled=false;}
  }
  kind.onchange=query.oninput=render;
  print.onclick=()=>window.print();
  again.onclick=load;
  find("[data-exit]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  modal.showModal();
  load();
}

const sourceMismatch="발주모아 주문행의 주문번호·거래처·품목을 확인하세요.";

function reviewOrderVouchers(v){
  const origin=active,journal=origin==="journal";
  if((!journal&&origin!=="orders")||document.querySelector("dialog[open]"))return;
  const initial=journal?journalVoucherReview(db,v):voucherReview(db,records);
  if(!initial)return;
  const modal=document.createElement("dialog");
  const checks=v.reviewSelection??=new Set();
  const labels={sale:"매출 작성 가능",return:"반품 감액 가능",check:"연결 확인",imported:"발주모아 매출 있음",
    draft:"초안 배정",posted:"확정 연결"};
  const write=db.permissions.includes("erp_finance_write");
  const pageSize=80;
  let page=0,busy=false;
  modal.id="tradePreview";
  modal.className="ioReport voucherReview";
  modal.setAttribute("aria-label","출고 · 회수 전표 대조");
  modal.innerHTML=`<h2>출고 · 회수 전표 대조</h2>
    <div class="buttons">
      <label>전표 상태<select name="status">
        <option value="pending">미배정 · 확인 필요</option><option value="all">전체 수불</option>
        ${Object.entries(labels).map(([key,name])=>`<option value="${key}">${name}</option>`).join("")}
      </select></label>
      <label>정렬<select name="sort"><option value="">기본 정렬</option></select></label>
      <label>결과 검색<input type="search" name="keyword" maxlength="140" placeholder="주문번호 · 주문행 · 거래처 · 품목 · 전표번호"></label>
      <div><button data-only aria-pressed="false">선택만 보기</button><button data-clear>선택 해제</button>
        <button data-exit>닫기</button></div>
    </div>
    <section><p>${journal?"입출내역 수불일 기준 · "+escapeHTML(v.from||"처음")+" ~ "+escapeHTML(v.to||"오늘"):"현재 주문 목록 기준"} · 초안도 배정 수량에 포함합니다. 발주모아 매출이 있으면 미배정 수량이 남아도 새 매출을 만들 수 없습니다.</p>
      <p role="status"></p><div data-results></div>
      <div class="pager"><button data-prev>이전</button><span></span><button data-next>다음</button></div>
    </section>`;
  document.body.append(modal);
  const find=q=>modal.querySelector(q);
  const scope=find("[name=status]"),keyword=find("[name=keyword]"),only=find("[data-only]");
  const results=find("[data-results]"),status=find("[role=status]");
  const headers=["선택","수불일","구분","주문행","거래처","품목명","처리량","미배정","전표 상태","연결 전표 · 작성"];
  const sort=find("[name=sort]"),key="erp.voucherSort."+db.actor+"."+origin;
  const fields=new Map([[1,"date"],[3,"line"],[4,"party"],[5,"item"],[6,"quantity"],[7,"free"]]);
  for(const [index,field] of fields){
    sort.add(new Option(headers[index]+" ↑",field+":asc"));
    sort.add(new Option(headers[index]+" ↓",field+":desc"));
  }
  try{
    sort.value=localStorage.getItem(key)||"";
    if(sort.selectedIndex<0)sort.value="";
  }catch{}
  const partyCodes=new Map(db.parties.map(p=>[p.id,p.code]));
  const items=initial.reverse().map((entry,index)=>{
    const {order,move,linked,imported,recover}=entry;
    const stock=item(order),partyCode=partyCodes.get(order.party_id)||"";
    const search=[order.party,partyCode,order.line_ref,order.component_line,order.balju_order,stock.code,stock.name,
      stock.warehouse,move.moved_on,move.operation==="ship"?"출고":"회수",labels[entry.status],
      ...[...linked,...imported,...recover].map(e=>e.reference)];
    return {...entry,index,stock,partyCode,search};
  });
  let detailId=null,clickedRow=null;
  const visibleIds=new Set(items.map(x=>x.move.action_id));
  const count=()=>[...checks].filter(id=>visibleIds.has(id)).length;
  const selectedOnly=()=>only.getAttribute("aria-pressed")==="true";
  function actions(x){
    const make=(label,op,id="")=>button(label,`data-review="${op}" data-at="${x.index}" data-ref="${escapeHTML(id)}"`);
    const links=[...x.linked,...x.imported].map(e=>make((e.state==="draft"?"초안 ":"확정 ")+e.reference,"bill",e.id));
    if(x.status==="check")links.push(x.sourceConflict?sourceMismatch:x.move.operation==="return"?"원매출과 회수 잔량 확인":"배정 수량 확인");
    if(write&&x.status==="sale")links.push(make("매출 초안","sale"));
    if(write&&x.status==="return")links.push(...x.recover.map(e=>make("반품 감액 · "+e.reference,"return",e.id)));
    return links.join(" ");
  }
  function detailRow(tr,x){
    const {stock,order,move}=x;
    const detail=document.createElement("tr");
    detail.className="voucherDetail";
    const cell=detail.insertCell();
    cell.colSpan=headers.length;
    const title=document.createElement("strong");
    title.textContent=[stock.code,stock.name,stock.warehouse,order.balju_order&&"발주모아 "+order.balju_order,
      order.component_line&&"세트 주문행 "+order.component_line,
      (move.operation==="ship"?"출고 ":"회수 ")+fmt(move.quantity)+(stock.unit||"")].filter(Boolean).join(" · ");
    cell.append(title);
    const amounts=voucherAmounts(x);
    if(!amounts.length&&!x.sourceConflict){
      const note=document.createElement("div");
      note.textContent=move.operation==="ship"?"연결된 전표가 없습니다. 매출 작성 시 단가와 세액을 확인하세요.":
        "회수에 배정할 원매출을 확인하세요.";
      cell.append(note);
    }
    for(const {source,entry,supply} of amounts){
      const line=document.createElement("div");
      line.className="voucherAmounts";
      if(!entry){
        line.textContent=source+" · "+(order.component_line?"구성품 단가는 세트 전표에서 배분하지 않습니다.":"연결 정보는 원전표에서 확인하세요.");
      }else{
        const state=entry.state==="draft"?"초안":"확정";
        const info=[source+" · "+state+" "+entry.reference,"수량 "+fmt(entry.quantity),
          "단가 "+fmt(entry.price)+"원","공급가액 "+fmt(supply)+"원","세액 "+fmt(entry.tax)+"원","합계 "+fmt(entry.gross)+"원"];
        for(const value of info){
          const span=document.createElement("span");
          span.textContent=value;
          line.append(span);
        }
      }
      cell.append(line);
    }
    if(x.recover.length||amounts.some(a=>a.source==="발주모아 매출"&&a.entry)){
      const note=document.createElement("small");
      note.textContent=x.recover.length?"원매출은 전표 전체 금액입니다. 이번 반입 금액은 회수 수량으로 계산합니다.":
        "발주모아 매출은 주문행 전표 전체 금액입니다. 부분 출고별로 합산하지 마세요.";
      cell.append(note);
    }
    tr.after(detail);
  }
  function render(){
    const matches=ledgerMatcher(keyword.value);
    const rows=sortVoucherReview(items.filter(x=>(!selectedOnly()||checks.has(x.move.action_id))&&matches(x.search)&&
      (scope.value==="all"||scope.value===x.status||scope.value==="pending"&&x.free!==0)),sort.value);
    const pages=Math.max(1,Math.ceil(rows.length/pageSize));
    page=Math.min(page,pages-1);
    const shown=rows.slice(page*pageSize,(page+1)*pageSize);
    status.textContent=`수불 ${fmt(items.length)}건 · 조회 ${fmt(rows.length)}건 · 선택 ${fmt(count())}건 · 한 건씩 전표 열기`;
    find(".pager").hidden=pages===1;
    find(".pager span").textContent=`${page+1} / ${pages}`;
    find("[data-prev]").disabled=!page;
    find("[data-next]").disabled=page+1===pages;
    only.textContent=selectedOnly()?"전체 보기":"선택만 보기";
    if(!shown.length){
      results.textContent=journal&&!items.length?"이 기간의 출고·회수가 없습니다. 입출내역에서 조회 기간을 변경하세요.":"조건에 맞는 수불이 없습니다.";
      return;
    }
    results.innerHTML=table(headers,shown.map(x=>["",kst(x.move.created_at).replace("T"," "),x.move.operation==="ship"?"출고":"회수",
      x.order.line_ref,[x.order.party,x.partyCode].filter(Boolean).join(" · "),x.stock.name,x.move.quantity,x.free,labels[x.status],""]));
    for(const [column,field] of fields){
      const th=results.querySelectorAll("th")[column],label=headers[column];
      const direction=sort.value===field+":asc"?"ascending":sort.value===field+":desc"?"descending":"";
      if(direction)th.setAttribute("aria-sort",direction);
      th.dataset.heading=label;
      const header=document.createElement("button");
      header.type="button";
      header.dataset.voucherSort=field;
      header.textContent=label+(direction==="ascending"?" ↑":direction?" ↓":"");
      header.setAttribute("aria-label",label+(direction==="ascending"?" 내림차순":" 오름차순"));
      header.onclick=()=>{
        sort.value=field+(direction==="ascending"?":desc":":asc");
        sort.onchange();
        results.querySelector(`[data-voucher-sort="${field}"]`)?.focus({preventScroll:true});
      };
      th.replaceChildren(header);
    }
    for(const [i,tr] of [...results.querySelectorAll("tbody tr")].entries()){
      const x=shown[i],id=x.move.action_id;
      for(const td of tr.cells)td.dataset.label=headers[td.cellIndex];
      const box=document.createElement("input");
      box.type="checkbox";
      box.checked=checks.has(id);
      box.setAttribute("aria-label",x.order.line_ref+" "+x.move.moved_on+" 대조 선택");
      box.onchange=()=>{
        if(box.checked)checks.add(id);else checks.delete(id);
        render();
        results.querySelectorAll("input")[i]?.focus({preventScroll:true});
      };
      tr.cells[0].append(box);
      const trigger=document.createElement("button");
      trigger.type="button";
      trigger.dataset.moveDetail="";
      trigger.textContent=x.order.line_ref;
      trigger.setAttribute("aria-label",x.order.line_ref+" "+(x.move.operation==="ship"?"출고":"회수")+" 상세");
      trigger.setAttribute("aria-expanded",String(detailId===id));
      tr.cells[3].replaceChildren(trigger);
      if(detailId===id)detailRow(tr,x);
      tr.onclick=event=>{
        if(event.detail>1)return;
        clickedRow=event.detail===1&&!event.target.closest("input,button")?tr:null;
        if(event.target.closest("input,[data-review]"))return;
        results.querySelector(".voucherDetail")?.remove();
        results.querySelector('[data-move-detail][aria-expanded="true"]')?.setAttribute("aria-expanded","false");
        detailId=detailId===id?null:id;
        trigger.setAttribute("aria-expanded",String(detailId===id));
        if(detailId)detailRow(tr,x);
      };
      tr.cells[9].innerHTML=actions(x);
      // Multiple original sales can cover one return. Never guess which to use.
      const candidates=tr.cells[9].querySelectorAll("[data-review]");
      if(candidates.length===1&&["sale","return"].includes(candidates[0].dataset.review)){
        tr.title="행을 두 번 클릭하면 거래 입력 창이 열립니다.";
        tr.ondblclick=e=>{
          if(clickedRow===tr&&e.button===0&&!e.target.closest("button,input")&&!matchMedia("(max-width:760px)").matches)
            candidates[0].click();
        };
      }
    }
  }
  bindLookupSteps(keyword,results,"[data-move-detail]",()=>busy);
  scope.onchange=()=>{page=0;render();};
  bindSearchInput(keyword,scope.onchange);
  sort.onchange=()=>{
    try{localStorage.setItem(key,sort.value);}catch{}
    page=0;render();
  };
  only.onclick=()=>{
    if(!selectedOnly()&&!count()){status.textContent="대조할 수불을 먼저 선택하세요.";return;}
    if(!selectedOnly()){scope.value="all";keyword.value="";}
    only.setAttribute("aria-pressed",String(!selectedOnly()));page=0;render();
  };
  find("[data-clear]").onclick=()=>{checks.clear();only.setAttribute("aria-pressed","false");page=0;render();};
  find("[data-prev]").onclick=()=>{page--;render();};
  find("[data-next]").onclick=()=>{page++;render();};
  find("[data-exit]").onclick=()=>modal.close();
  results.onclick=async event=>{
    const action=event.target.closest("[data-review]")?.dataset;
    if(!action||busy)return;
    const target=items[Number(action.at)];
    busy=true;
    status.textContent="전표 연결 상태를 다시 확인하고 있습니다.";
    const ok=await refresh();
    busy=false;
    if(!modal.open)return;
    if(active!==origin||view()!==v){modal.close();return;}
    if(!ok){status.textContent="새로고침에 실패했습니다. 다시 시도하세요.";return;}
    const order=(journal?db.orders:records).find(o=>o.id===target.order.id);
    const row=order&&orderVouchers(db,order)?.find(x=>x.move.action_id===target.move.action_id);
    const bill=row&&[...row.linked,...row.imported].find(e=>e.id===action.ref);
    const sale=row?.recover.find(e=>e.id===action.ref);
    if(!row||target.free!==row.free||target.status!==row.status||
       (action.review==="bill"?!bill:!write||action.review!==row.status||action.review==="return"&&!sale)){
      modal.close();
      $("notice").textContent="전표 연결 상태가 달라졌습니다. 전표 대조를 다시 열어 확인하세요.";
      return;
    }
    modal.close();
    if(journal&&!bill)return ledger.openJournalMovement(db,row,sale);
    go("ledger");
    if(bill)return ledger.focusEntry(bill.id);
    if(sale){
      ledger.focusEntry(sale.id);
      return ledger.open("credit",null,null,sale,row.move.action_id);
    }
    ledger.open("add",row.move);
  };
  modal.onclose=()=>modal.remove();
  render();
  modal.showModal();
}

function orderSlip(r){
  if(document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog");
  modal.id="tradePreview";
  modal.className="ioReport movementReport orderReport";
  modal.setAttribute("aria-label","수주서 인쇄");
  modal.innerHTML=`<form class="buttons">
    <label>출력 범위<select name="scope"><option value="line">선택한 주문행</option>
      ${r.balju_order?'<option value="source">같은 거래처 · 같은 발주모아 주문번호 전체</option>':""}</select></label>
    <label>품목 표시<select name="mode"><option value="original">주문 품목 (세트 본품)</option>
      <option value="parts">구성품별 출고 내역</option></select></label>
    <label>수량 표시<select name="display"><option value="qty">수량 출력</option>
      <option value="hidden">수량 출력 안함</option></select></label>
    <div><button type="button" data-close>닫기</button><button class="primary">조회</button>
      <button type="button" data-xlsx disabled>엑셀</button><button type="button" data-print disabled>인쇄</button></div>
    <input type="hidden" name="order" value="${escapeHTML(r.id)}">
    </form><section><h2>수주서</h2>
    <p>소일브릿지 · 최초 예약 기준 · 취소와 반품은 처리 상태에 표시 · 단가·금액·세액 제외</p>
    <p role="status"></p><div data-results></div></section>`;
  const print=modal.querySelector("[data-print]");
  print.title="수주서 변경 확인 후 인쇄 (Ctrl+P)";
  function printShortcut(event){
    if(!modal.open||event.defaultPrevented||event.isComposing||event.keyCode===229||
        event.altKey||event.shiftKey||!(event.ctrlKey||event.metaKey)||
        !(event.code==="KeyP"||event.key==="p"||event.key==="P"))return;
    event.preventDefault();
    if(!event.repeat&&!print.disabled)print.click();
  }
  document.addEventListener("keydown",printShortcut);
  modal.addEventListener("close",()=>document.removeEventListener("keydown",printShortcut),{once:true});
  const key="erp.orderSlip.quantity."+db.actor;
  const display=modal.querySelector('[name="display"]');
  try{if(localStorage.getItem(key)==="hidden")display.value="hidden";}catch{}
  display.onchange=()=>{try{localStorage.setItem(key,display.value);}catch{}};
  bindStockReport(modal,db.actor,"order_slip",(q,range,report)=>{
    modal.querySelector("h2").textContent=report.title;
    return [report.party+" ("+report.partyCode+")",report.source&&"주문번호 "+report.source,
      q.scope==="line"?"주문행 "+(r.component_line||r.line_ref):"주문번호 전체",
      q.display==="hidden"&&"수량 출력 안함",fmt(report.rows.length)+"행"];
  });
}

function orderReport(v,warehouses){
  if(document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog"),today=kst(db.asOf).slice(0,10);
  modal.id="tradePreview";
  modal.className="ioReport movementReport orderReport";
  modal.setAttribute("aria-label","수주내역 인쇄");
  modal.innerHTML=`<form class="buttons">
    <label>수주내역 인쇄<select name="scope"><option value="open">기간 미출고 내역서</option>
      <option value="daily">일일 수주 내역서</option><option value="party">거래처별 수주내역</option>
      <option value="category">분류별 수주 내역서 (내부용)</option>
      <option value="author">예약 입력자별 수주내역 (내부용)</option>
      <option value="mine">내가 입력한 수주내역 (내부용)</option></select></label>
    <label>최초 예약 입력자<select name="mineOnly"><option value="">전체 입력자</option><option value="1">내가 예약한 수주</option></select></label>
    <label hidden>주문분류<select name="orderCategory" disabled><option value="">전체 주문분류</option>
      <option value="none">분류 미지정</option>
      ${(db.orderCategories?.rows||[]).map(r=>`<option value="${r.code}">${escapeHTML(r.name)}</option>`).join("")}
    </select></label>
    <label>시작일<input type="date" name="from" required></label>
    <label>종료일<input type="date" name="to" required></label>
    <label>날짜 기준<select name="basis"><option value="created">예약 등록일</option>
      <option value="due">출고요망일 (미지정 제외)</option><option value="last_ship">최근 출고일 (출고 이력 필수)</option></select></label>
    <label>창고<select name="warehouse"><option value="">전체 창고</option>${warehouses.map(w=>`<option>${escapeHTML(w)}</option>`).join("")}</select></label>
    <label>거래처코드<input name="party" maxlength="32" placeholder="전체 또는 정확한 코드"></label>
      <label>품목코드<input name="itemCode" maxlength="32" placeholder="단품 또는 구성품 코드"></label>
      <label>세트코드<input name="setCode" maxlength="32" placeholder="세트 본품 코드"></label>
      <label>주문번호<input name="orderNumber" maxlength="100" placeholder="정확한 번호"></label>
      <label>주문행<input name="orderLine" maxlength="64" placeholder="대소문자 구분"></label>
    <label>수량 표시<select name="display"><option value="qty">수량 출력</option><option value="hidden">수량 출력 안함</option></select></label>
    <div><button type="button" data-close>닫기</button><button class="primary">조회</button>
      <button type="button" data-xlsx disabled>엑셀</button><button type="button" data-print disabled>인쇄</button></div>
    </form><section><h2>수주내역 인쇄</h2>
    <p data-category-hint hidden>분류별 수주 내역서에서만 목록의 주문분류가 적용됩니다.</p>
    <p>ERP 예약 기준 · 조회 시점의 잔량 · 세트는 구성품별 표시 · 한국 시간 · 최대 366일, 2,000행</p>
    <p>최근 출고일은 주문행별 마지막 출고 확정일입니다. 기간 미출고 내역서에서 이 기준을 고르면 일부 출고 후 잔량이 있는 행만 나옵니다. 잔량을 취소해도 출고 종료로 표시될 수 있으며 매출 기장 여부는 별도로 확인하세요.</p>
    <p role="status"></p><div data-results></div></section>`;
  const fields=modal.querySelector("form").elements;
  fields.from.value=today.slice(0,8)+"01";
  fields.to.value=today;
  fields.warehouse.value=v.warehouse||"";
  fields.party.value=db.parties.find(p=>p.id===v.moveParty)?.code||"";
  fields.mineOnly.value=v.mineOnly||"";
  if(v.orderCategory){
    fields.scope.value="category";
    fields.orderCategory.value=v.orderCategory;
  }
  function syncReportFields(){
    const mine=fields.scope.value==="mine";
    fields.mineOnly.disabled=mine;
    fields.mineOnly.parentElement.hidden=mine;
    const enabled=fields.scope.value==="category";
    fields.orderCategory.disabled=!enabled;
    fields.orderCategory.parentElement.hidden=!enabled;
    modal.querySelector("[data-category-hint]").hidden=enabled||!v.orderCategory;
  }
  fields.scope.onchange=syncReportFields;
  syncReportFields();
  bindStockReport(modal,db.actor,"order",(q,range,report)=>{
    modal.querySelector("h2").textContent=report.title;
    return [fields.basis.selectedOptions[0].text,range,
      q.mineOnly==="1"&&"내가 예약한 수주만",
      q.scope==="category"&&"주문분류 "+fields.orderCategory.selectedOptions[0].text,
      ["author","mine"].includes(q.scope)&&`최초 예약 입력자 기준 · 내 계정 #${db.actor}`,
      q.warehouse||"전체 창고",q.party&&"거래처 "+q.party,
      q.itemCode.trim()&&"품목 "+q.itemCode.trim(),q.setCode.trim()&&"세트 "+q.setCode.trim(),
      q.orderNumber.trim()&&"주문번호 "+q.orderNumber.trim(),q.orderLine.trim()&&"주문행 "+q.orderLine.trim(),
      fields.display.selectedOptions[0].text,`거래처 ${fmt(report.parties)}곳 · 주문행 ${fmt(report.lines)}건 · 품목 ${fmt(report.rows.length)}행`];
  });
}

function movementReport(v,warehouses,resume=null){
  if(document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog"),today=kst(db.asOf).slice(0,10);
  const actor=db.actor;
  modal.id="tradePreview";
  modal.className="ioReport movementReport";
  modal.setAttribute("aria-label","물류거래내역");
  modal.innerHTML=`<form class="buttons">
    <label>시작일<input type="date" name="from" required></label>
    <label>종료일<input type="date" name="to" required></label>
    <label>입출구분<select name="scope"><option value="all">모두</option><option value="in">입고</option>
      <option value="out">출고</option><option value="losses">분실폐기</option><option value="transfer">창고 이동 양쪽</option></select></label>
    <label>창고<select name="warehouse"><option value="">전체 창고</option>${warehouses.map(w=>`<option>${escapeHTML(w)}</option>`).join("")}</select></label>
    <label>품목코드<input name="code" maxlength="32" placeholder="전체 또는 정확한 코드"></label>
    <label>거래처코드<input name="party" maxlength="32" placeholder="매입처·매출처 별도"></label>
    <label>비고 검색<input name="note" maxlength="180" placeholder="포함하는 내용"></label>
    <label>정렬순서<select name="order"><option value="asc">거래일오름순</option><option value="desc">거래일내림순</option>
      <option value="party">거래처명오름순</option><option value="party_desc">거래처명내림순</option>
      <option value="direction">입출구분순 (입고 먼저)</option><option value="out_first">입출구분순 (출고 먼저)</option>
      <option value="qty">거래량오름순 (절댓값)</option><option value="qty_desc">거래량내림순 (절댓값)</option>
      <option value="note">비고오름순</option><option value="note_desc">비고내림순</option></select></label>
    <label>품목 표시<select name="display"><option value="name">품목코드 · 품목명</option>
      <option value="alias">품목코드 · 현재 별칭</option><option value="code">품목코드만</option></select></label>
    <div class="movementPrefs">
      <label>자료수 · 최근 순<input name="rowLimit" type="number" inputmode="numeric" min="10" max="2000" step="1" required></label>
      <label><input type="checkbox" data-remember-scope>입출구분 저장</label>
    </div>
    <div><button type="button" data-back hidden>이전 조회로</button>
      <button type="button" data-close>닫기</button><button class="primary">조회</button>
      <button type="button" data-xlsx disabled>엑셀</button><button type="button" data-print disabled>인쇄</button>
      <button type="button" data-period disabled>기간 인쇄</button></div>
    </form>
    <form class="buttons movementDates" hidden aria-label="물류거래내역 기간 인쇄">
      <label>인쇄 시작일<input type="date" name="start" required></label>
      <label>인쇄 종료일<input type="date" name="end" required></label>
      <div><button type="button" data-restore>조회로 복귀</button><button class="primary">선택 기간 인쇄</button></div>
    </form>
    <section><h2>물류거래내역</h2><p>실물 증감일 기준 · 한국 시간 · 최대 366일, 2,000건 · 이동은 출고·입고 각각 표시</p>
    <p class="movementHint">일시를 누르면 재고 수불부로 이동할 수 있습니다. 품목코드·거래처코드는 이 창에서 다시 조회합니다.</p>
    <p role="status"></p><div data-results></div></section>`;
  const fields=modal.querySelector("form").elements;
  fields.from.value=v.from||v.to||today;
  fields.to.value=v.to||today;
  const remember=modal.querySelector("[data-remember-scope]");
  const key="erp.movementReport."+actor;
  let saved;
  try{saved=JSON.parse(localStorage.getItem(key));}catch{}
  const prefs=movementPreferences(saved);
  fields.scope.value=v.losses?"losses":v.transfers?"transfer":prefs.scope;
  fields.rowLimit.value=String(prefs.rowLimit);
  remember.checked=prefs.remember;
  function savePreferences(){
    try{localStorage.setItem(key,JSON.stringify(prefs));}catch{}
  }
  remember.oninput=event=>{
    event.stopPropagation();
    prefs.remember=remember.checked;
    prefs.scope=remember.checked?fields.scope.value:"all";
    savePreferences();
  };
  fields.scope.onchange=()=>{
    if(remember.checked){
      prefs.scope=fields.scope.value;
      savePreferences();
    }
  };
  fields.rowLimit.onchange=()=>{
    if(!fields.rowLimit.validity.valid)return;
    prefs.rowLimit=fields.rowLimit.valueAsNumber;
    fields.rowLimit.value=String(prefs.rowLimit);
    savePreferences();
  };
  if(db.finance&&db.permissions.includes("erp_finance_view")){
    fields.order.add(new Option("거래단가오름순 · 내부용","price"));
    fields.order.add(new Option("거래단가내림순 · 내부용","price_desc"));
  }
  fields.warehouse.value=v.warehouse||"";
  fields.code.value=stockById.get(v.exactStock)?.code||"";
  fields.party.value=db.parties.find(p=>p.id===v.moveParty)?.code||"";
  if(resume){
    for(const [name,value] of Object.entries(resume.query))fields.namedItem(name).value=value;
  }
  bindStockReport(modal,actor,"movement",(q,range,{rows,total_count:total})=>
    [range,fields.scope.selectedOptions[0].text,fields.order.selectedOptions[0].text,q.warehouse||"전체 창고",
      total>Number(q.rowLimit)&&("전체 "+fmt(total)+"건 중 최근 "+fmt(q.rowLimit)+"건 기준"),
      q.code&&"품목 "+q.code,q.party&&"거래처 "+q.party,q.note&&"비고 "+q.note,fmt(rows.length)+"건",
      ["price","price_desc"].includes(q.order)&&"내부용 · 확정 수기전표 단가만 표시 · 미연결 및 취소는 공란"],resume);
}

function movementPrintDates(modal,form,results,status,query,report,describe){
  const dates=modal.querySelector(".movementDates"),open=form.querySelector("[data-period]");
  const {start,end}=dates.elements,submit=dates.querySelector(".primary");
  const original=status.textContent,rows=results.querySelector("tbody").rows;
  function preview(){
    const from=start.value,to=end.value;
    const selected=movementPrintRows(query,report.rows,from,to);
    const visible=new Set(selected);
    report.rows.forEach((row,i)=>{rows[i].hidden=!visible.has(row);});
    submit.disabled=!selected?.length;
    status.textContent=!selected?"조회 기간 안에서 인쇄 시작일과 종료일을 확인하세요.":
      !selected.length?"선택한 인쇄 기간에 수불 내역이 없습니다.":
      describe(query,from===to?from:from+" ~ "+to,{rows:selected,total_count:report.total_count}).filter(Boolean).join("　·　");
  }
  open.disabled=false;
  open.onclick=()=>{
    for(const field of [start,end]){
      field.min=query.from;
      field.max=query.to;
    }
    start.value=query.from;
    end.value=query.to;
    form.hidden=true;
    for(const link of results.querySelectorAll("button"))link.disabled=true;
    dates.hidden=false;
    preview();
    start.focus();
  };
  dates.oninput=preview;
  dates.onsubmit=event=>{
    event.preventDefault();
    preview();
    if(!submit.disabled)window.print();
  };
  dates.querySelector("[data-restore]").onclick=()=>{
    dates.hidden=true;
    form.hidden=false;
    for(const row of rows)row.hidden=false;
    for(const link of results.querySelectorAll("button"))link.disabled=false;
    status.textContent=original;
    open.focus();
  };
}

function chooseMovementDestination(form,button,report,query,history){
  const parent=form.closest("dialog"),index=button.closest("tr").sectionRowIndex;
  if(form.hidden||!parent.open||active!=="moves"||$("movementDestination"))return;
  const v=view(),actor=db.actor,target=reportMovement(db,report,index);
  const dialog=document.createElement("dialog");
  dialog.id="movementDestination";
  dialog.setAttribute("aria-labelledby","movementDestinationTitle");
  dialog.innerHTML='<h2 id="movementDestinationTitle">재고 수불부에서 열기</h2><p></p><p role="status"></p>'+
    '<div class="buttons"><button data-destination="stock">품목별 수불부</button>'+
    '<button data-destination="party">거래처별 수불부</button><button data-cancel>닫기</button></div>';
  const byStock=dialog.querySelector("[data-destination=stock]"),byParty=dialog.querySelector("[data-destination=party]");
  const status=dialog.querySelector("[role=status]");
  byStock.disabled=!target;
  byParty.disabled=!target?.party;
  if(target){
    const {time,stock,party}=target;
    dialog.querySelector("p").textContent=[time,stock.code,stock.name,stock.warehouse,party?.code,party?.name].filter(Boolean).join(" · ");
    status.textContent="조회 기간을 유지합니다. 품목별은 선택 창고, 거래처별은 전체 창고로 이동합니다."+
      (party?"":" 연결된 거래처를 확인할 수 없습니다.");
  }else status.textContent="최근 수불 500건에서 일치하는 행을 확인할 수 없습니다. 물류거래내역에서 확인하세요.";
  function open(by){
    const match=reportMovement(db,report,index);
    if(!target||!match||view()!==v||db.actor!==actor||!parent.open||match.id!==target.id||
        match.stock.id!==target.stock.id||(by==="party"&&(!match.party||match.party.id!==target.party?.id))){
      status.textContent="선택한 내역이 변경되었습니다. 다시 조회하세요.";
      return;
    }
    const {id,stock,party}=match;
    Object.assign(v,{transfers:false,losses:false,showHiddenTransfers:false,signal:"",filters:{},printSelection:null,
      id,scroll:0,from:query.from,to:query.to,period:query.from===query.to?"1":"2",
      exactStock:by==="stock"?stock.id:null,warehouse:by==="stock"?stock.warehouse:"",
      moveParty:by==="party"?party.id:"",query:by==="stock"?stock.code:party.code,
      movementOrigin:{actor,query,anchor:{id,key:"time"},history:history.slice()}});
    dialog.close();
    parent.close();
    draw();
    const list=$("list");
    const row=list.querySelector(matchMedia("(max-width:760px)").matches?".cards button.active":"tbody tr.selected");
    if(row&&selected?.action_id===id){
      row.focus({preventScroll:true});
      row.scrollIntoView({block:"nearest"});
      v.scroll=list.scrollTop;
    }
  }
  byStock.onclick=()=>open("stock");
  byParty.onclick=()=>open("party");
  dialog.querySelector("[data-cancel]").onclick=()=>dialog.close();
  dialog.onclose=()=>{
    dialog.remove();
    if(parent.open&&button.isConnected)button.focus({preventScroll:true});
  };
  document.body.append(dialog);
  dialog.showModal();
}

function movementDisplayMenu(select,apply){
  const dialog=document.createElement("dialog");
  dialog.id="movementDisplay";
  dialog.setAttribute("aria-label","물류거래내역 품목 표시");
  dialog.innerHTML="<h2>품목 표시</h2><p>선택한 형식으로 다시 조회합니다. 인쇄와 엑셀에도 적용됩니다.</p>";
  for(const option of select.options){
    const button=document.createElement("button");
    button.dataset.display=option.value;
    button.textContent=option.text;
    button.setAttribute("aria-pressed",String(option.selected));
    button.autofocus=option.selected;
    button.onclick=()=>{
      dialog.close();
      if(select.value!==option.value)apply(option.value);
    };
    dialog.append(button);
  }
  const close=document.createElement("button");
  close.textContent="닫기";
  close.onclick=()=>dialog.close();
  dialog.append(close);
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

// Sort on the server to keep the recent-row limit, posting IDs and exports in sync.
function bindMovementHeaders(form,results,query,navigate){
  const sorts=new Map([
    ["일시 (한국)",["asc","desc"]],["거래처명",["party","party_desc"]],
    ["실물 증감",["qty","qty_desc"]],["구분",["direction","out_first"]],
    ["비고",["note","note_desc"]],["원전표 단가 (내부용)",["price","price_desc"]]
  ]);
  for(const cell of results.querySelectorAll("thead th")){
    const name=cell.textContent,orders=sorts.get(name);
    const display=["품목코드","품목명","품목별칭 (없으면 품목명)"].includes(name);
    if(!orders&&!display)continue;
    const button=document.createElement("button");
    button.textContent=name;
    if(display){
      button.dataset.moveDisplay="";
      button.title="품목 표시 변경";
      button.setAttribute("aria-haspopup","dialog");
      button.onclick=()=>movementDisplayMenu(form.elements.display,value=>
        navigate({...query,display:value},{header:"[data-move-display]"}));
    }else{
      const [first,second]=orders,next=query.order===first?second:first;
      const option=Array.from(form.elements.order.options).find(o=>o.value===next);
      if(!option)continue;
      if(orders.includes(query.order))cell.setAttribute("aria-sort",next===second?"ascending":"descending");
      button.dataset.moveOrder=first;
      button.title=option.text;
      button.onclick=()=>navigate({...query,order:next},{header:'[data-move-order="'+first+'"]'});
    }
    cell.replaceChildren(button);
  }
}

function movementNavigation(form,results,resume){
  const back=form.querySelector("[data-back]"),history=resume?.history.slice()||[];
  let target=resume?.anchor||null;
  back.hidden=!history.length;
  function navigate(query,anchor){
    for(const [name,value] of Object.entries(query))form.elements.namedItem(name).value=value;
    back.hidden=!history.length;
    target=anchor;
    form.requestSubmit();
  }
  back.onclick=()=>{
    const previous=history.pop();
    if(previous)navigate(previous.query,previous.anchor);
  };
  return ()=>{
    const anchor=target;
    target=null;
    return report=>{
      const {rows,headers,movement_ids:ids}=report;
      if(!rows.length||ids?.length!==rows.length)return;
      const body=results.querySelector("tbody"),query=Object.fromEntries(new FormData(form));
      bindMovementHeaders(form,results,query,navigate);
      const time=headers.indexOf("일시 (한국)");
      const links=[["code","품목코드","품목별"],["party","거래처코드","거래처별"]]
        .map(([key,title,label])=>[key,headers.indexOf(title),label]);
      for(const row of body.rows){
        if(time>=0){
          const cell=row.cells[time],open=document.createElement("button");
          open.type="button";
          open.dataset.moveOpen="";
          open.textContent=cell.textContent;
          open.setAttribute("aria-label",open.textContent+" 수불부 열기");
          open.setAttribute("aria-haspopup","dialog");
          cell.replaceChildren(open);
        }
        for(const [key,column,label] of links){
          const cell=row.cells[column],code=cell?.textContent;
          if(!code)continue;
          const link=document.createElement("button");
          link.type="button";
          link.dataset.moveScope=key;
          link.textContent=code;
          link.setAttribute("aria-label",code+" "+label+" 물류 조회");
          cell.replaceChildren(link);
        }
      }
      body.oncontextmenu=event=>{
        const button=event.target.closest("tr")?.querySelector("[data-move-open]");
        if(!button||button.disabled)return;
        event.preventDefault();
        button.click();
      };
      body.onclick=event=>{
        const open=event.target.closest("[data-move-open]");
        if(open)return chooseMovementDestination(form,open,report,query,history);
        const button=event.target.closest("[data-move-scope]");
        if(!button)return;
        const row=button.closest("tr"),key=button.dataset.moveScope;
        const anchor={id:ids[row.sectionRowIndex],key};
        const next=movementScope(query,key,button.textContent);
        if(!next)return;
        if(Object.keys(next).some(k=>next[k]!==query[k]))history.push({query,anchor});
        navigate(next,anchor);
      };
      if(!anchor)return;
      if(anchor.header){
        results.querySelector(anchor.header)?.focus({preventScroll:true});
        return;
      }
      const row=body.rows[ids.indexOf(anchor.id)];
      if(!row){
        results.closest("dialog").querySelector(".movementHint").textContent=
          "이전 선택 행이 현재 조회 범위에 없습니다. 자료수를 늘리거나 이전 조회로 돌아가세요.";
        return;
      }
      row.classList.add("movementOrigin");
      row.querySelector(anchor.key==="time"?"[data-move-open]":'[data-move-scope="'+anchor.key+'"]')?.focus({preventScroll:true});
      row.scrollIntoView({block:"center",inline:"nearest"});
    };
  };
}

// Output order belongs only to this preview. Never change the reservation or
// infer identity from item codes, which may repeat in the same order.
function bindSlipOrder(form,results){
  const body=results.querySelector("tbody"),original=Array.from(body.rows);
  if(original.length<2)return;
  const positions=new Map(original.map((row,i)=>[row,i]));
  const tools=document.createElement("div");
  tools.dataset.slipOrder="";
  tools.innerHTML=`<span aria-live="polite" title="행 선택 ↑↓ · 출력 순서 변경 Alt+↑↓ · 다시 조회하면 원래 순서로 돌아갑니다."></span>
    <button type="button" data-slip-up aria-keyshortcuts="Alt+ArrowUp">위로 ↑</button>
    <button type="button" data-slip-down aria-keyshortcuts="Alt+ArrowDown">아래로 ↓</button>
    <button type="button" data-slip-reset>원래 순서</button>`;
  form.append(tools);
  const [up,down,reset]=tools.querySelectorAll("button");
  let current;
  function select(row,focus=false){
    if(current){
      current.tabIndex=-1;
      current.removeAttribute("data-slip-selected");
    }
    current=row;
    row.tabIndex=0;
    row.dataset.slipSelected="";
    up.disabled=!row.previousElementSibling;
    down.disabled=!row.nextElementSibling;
    const code=row.querySelector('[data-label="품목코드"]')?.textContent;
    tools.firstElementChild.textContent="출력 순서 · "+(row.sectionRowIndex+1)+" / "+original.length+"행"+(code?" · "+code:"");
    if(focus){
      row.focus({preventScroll:true});
      row.scrollIntoView({block:"nearest",inline:"nearest"});
    }
  }
  function move(offset,focus=false){
    const other=body.rows[current.sectionRowIndex+offset];
    if(!other)return;
    if(offset<0)other.before(current);
    else other.after(current);
    reset.disabled=original.every((row,i)=>body.rows[i]===row);
    select(current,focus);
  }
  body.onclick=e=>{
    const row=e.target.closest("tr");
    if(positions.has(row))select(row,true);
  };
  body.onkeydown=e=>{
    if(e.target!==current||e.isComposing||e.ctrlKey||e.metaKey||e.shiftKey)return;
    const offset=e.key==="ArrowUp"?-1:e.key==="ArrowDown"?1:0;
    if(!offset||e.isComposing||e.keyCode===229)return;
    e.preventDefault();
    if(e.altKey)move(offset,true);
    else select(body.rows[current.sectionRowIndex+offset]||current,true);
  };
  up.onclick=()=>move(-1);
  down.onclick=()=>move(1);
  reset.onclick=()=>{
    body.replaceChildren(...original);
    reset.disabled=true;
    select(original[0]);
  };
  reset.disabled=true;
  select(original[0]);
  return ()=>Array.from(body.rows,row=>positions.get(row));
}

function bindStockReport(modal,actor,type,describe,resume=null){
  document.body.append(modal);
  const form=modal.querySelector("form");
  const status=modal.querySelector("[role=status]"),results=modal.querySelector("[data-results]");
  const print=modal.querySelector("[data-print]"),xlsx=modal.querySelector("[data-xlsx]");
  const prepareLinks=type==="movement"?movementNavigation(form,results,resume):null;
  const hint=modal.querySelector(".movementHint"),initialHint=hint?.textContent;
  const period=form.querySelector("[data-period]");
  let serial=0;
  function clear(){
    ++serial;
    form.querySelector("[data-slip-order]")?.remove();
    if(period){
      hint.textContent=initialHint;
      const priced=["price","price_desc"].includes(form.elements.order.value);
      xlsx.textContent=priced?"내부용 엑셀":"엑셀";
      print.textContent=priced?"내부용 인쇄":"인쇄";
      period.disabled=true;
      form.hidden=false;
      modal.querySelector(".movementDates").hidden=true;
    }
    results.replaceChildren();
    status.textContent="조건을 확인하고 조회하세요.";
    print.disabled=xlsx.disabled=true;
  }
  form.oninput=clear;
  form.onsubmit=async event=>{
    event.preventDefault();
    clear();
    const turn=serial,q={actor,...Object.fromEntries(new FormData(form))};
    const addLinks=prepareLinks?.();
    status.textContent="조회 중…";
    try{
      const report=await api({...q,op:type+"_report"});
      if(turn!==serial||!modal.open)return;
      const {rows,headers,revision}=report;
      const range=q.from===q.to?q.from:q.from+" ~ "+q.to;
      status.textContent=describe(q,range,report).filter(Boolean).join("　·　");
      if(!rows.length)return;
      results.innerHTML=table(headers.map((h,i)=>typeof rows[0][i]==="number"?">"+h:h),rows);
      for(const cell of results.querySelectorAll("td"))cell.dataset.label=headers[cell.cellIndex];
      addLinks?.(report);
      const rowOrder=type==="order_slip"&&bindSlipOrder(form,results);
      if(period)movementPrintDates(modal,form,results,status,q,report,describe);
      print.disabled=xlsx.disabled=false;
      if(type==="order_slip")print.onclick=async()=>{
        print.disabled=true;
        try{
          const latest=await api({...q,op:"order_slip_report"});
          if(turn!==serial||!modal.open)return;
          if(!revision||latest.revision!==revision){
            clear();
            status.textContent="수주서 내용이 변경되었습니다. 다시 조회하세요.";
            return;
          }
          window.print();
        }catch(err){
          if(turn===serial&&modal.open){
            clear();
            status.textContent=err.message+" · 인쇄 전 다시 조회하세요.";
          }
        }finally{
          if(turn===serial&&modal.open)print.disabled=false;
        }
      };
      xlsx.onclick=async()=>{
        xlsx.disabled=true;
        try{await downloadStockSheet({...q,op:type+"_xlsx",revision,...(rowOrder?{rowOrder:rowOrder()}:{})});}
        catch(err){if(turn===serial){clear();status.textContent=err.message;}}
        finally{if(turn===serial)xlsx.disabled=false;}
      };
    }catch(err){if(turn===serial)status.textContent=err.message;}
  };
  print.onclick=()=>window.print();
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  modal.showModal();
  form.requestSubmit();
}
// Route the row menu through the same permission-checked controls as the toolbar.
function showProductActions(row){
  if(active!=="products"||!row.isConnected||document.querySelector("dialog[open]"))return;
  const product=records[Number(row.dataset.row)];
  if(!product)return;
  row.focus({preventScroll:true});
  if(selected!==product)row.click();
  if(selected!==product)return;
  const stock=item(product),dialog=document.createElement("dialog");
  dialog.id="productActions";
  dialog.setAttribute("aria-labelledby","productActionTitle");
  dialog.innerHTML='<h2 id="productActionTitle">품목 작업</h2><p></p>';
  dialog.querySelector("p").textContent=[stock.code,stock.name,stock.warehouse].join(" · ");
  for(const selector of ["#commands [data-op=sku]","#detail [data-op=item_profile]",
      "#detail [data-sku-mode=copy]","#detail [data-sku-mode=warehouse]","#detail [data-slip-find]",
      "#detail [data-jump=moves]","#productPrint"]){
    const action=document.querySelector(selector);
    if(!action||action.disabled||action.hidden)continue;
    const button=document.createElement("button");
    button.type="button";
    button.textContent=action.textContent;
    button.onclick=()=>{
      dialog.close();
      if(active==="products"&&product===selected&&row.isConnected&&action.isConnected&&!action.disabled)action.click();
    };
    dialog.append(button);
  }
  const close=document.createElement("button");
  close.textContent="닫기";
  close.onclick=()=>dialog.close();
  dialog.append(close);
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

function showMovementActions(){
  if(active!=="moves"||!selected||view().transfers||view().losses||document.querySelector("dialog[open]"))return;
  const movement=selected,stock=item(movement);
  const dialog=document.createElement("dialog");
  dialog.id="movementActions";
  dialog.setAttribute("aria-labelledby","movementActionTitle");
  dialog.innerHTML='<h2 id="movementActionTitle">수불 작업</h2><p></p>';
  dialog.querySelector("p").textContent=[stock.code,stock.name,stock.warehouse,stamp(movement.created_at)].join(" · ");
  // Only offer the existing toolbar actions available for this user and view.
  for(const selector of ["#moveTrade","#moveTotalDeal","[data-slip-find]","#printMoves","#stockRecalculate"]){
    const action=$("commands").querySelector(selector);
    if(!action||action.disabled||action.hidden)continue;
    const link=document.createElement("button");
    link.textContent=action.textContent;
    link.onclick=()=>{
      dialog.close();
      if(selected===movement&&action.isConnected&&!action.disabled)action.click();
    };
    dialog.append(link);
  }
  const snapshot=db,original=movementCopySource(snapshot,movement);
  if(original){
    const copy=document.createElement("button"),status=document.createElement("p");
    copy.textContent="전표 복사";
    status.setAttribute("role","status");
    status.textContent=original.reference+" · 새 초안으로 복사합니다. 재고 반영은 다시 선택하세요.";
    copy.onclick=async()=>{
      copy.disabled=true;
      status.textContent="수불 내역과 원전표 확인 중…";
      let fresh;
      try{fresh=await api();}catch{ /* Keep the menu open for retry. */ }
      if(!dialog.open)return;
      copy.disabled=false;
      if(db!==snapshot||active!=="moves"||selected!==movement){
        status.textContent="선택이 바뀌었습니다. 수불 내역을 다시 선택하세요.";
        return;
      }
      const error=movementCopyError(snapshot,fresh,movement);
      if(error){status.textContent=error;return;}
      dialog.close();
      go("ledger");
      ledger.copyMovement(original,fresh,movement);
    };
    dialog.append(copy,status);
  }
  const close=document.createElement("button");
  close.textContent="닫기";
  close.onclick=()=>dialog.close();
  dialog.append(close);
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
function bindMovementSelection(v){
  const visible=new Set(records.map(r=>r.action_id));
  const selectedIds=v.printSelection=new Set([...(v.printSelection||[])].filter(id=>visible.has(id)));
  const print=$("printMoves");
  const update=()=>{print.textContent="수불부 인쇄"+(selectedIds.size?" ("+selectedIds.size+"건)":"");};
  const cards=$("list").querySelectorAll(".cards button[data-row]");
  for(const row of $("list").querySelectorAll("tbody tr[data-row]")){
    const index=Number(row.dataset.row),record=records[index],id=record.action_id;
    const check=document.createElement("input");
    check.type="checkbox";
    check.className="moveCheck";
    check.checked=selectedIds.has(id);
    check.setAttribute("aria-label",(index+1)+"행 "+nameOf(record)+" 인쇄 선택");
    check.title="인쇄 선택 · 행에서 Space";
    const mobileCheck=check.cloneNode();
    const wrapper=document.createElement("div");
    wrapper.className="moveCheckCard";
    cards[index].before(wrapper);
    wrapper.append(mobileCheck,cards[index]);
    row.cells[0].prepend(check);
    check.onclick=event=>event.stopPropagation();
    check.onchange=mobileCheck.onchange=event=>{
      const checked=event.target.checked;
      check.checked=mobileCheck.checked=checked;
      if(checked)selectedIds.add(id);
      else selectedIds.delete(id);
      update();
    };
    row.title="수불 작업 · 오른쪽 클릭 또는 Shift+F10";
    row.setAttribute("aria-keyshortcuts","Shift+F10");
    row.oncontextmenu=event=>{
      if(event.target===check)return;
      event.preventDefault();
      row.focus({preventScroll:true});
      if(record!==selected)row.click();
      showMovementActions();
    };
    row.onkeydown=event=>{
      if(event.target===row&&(event.key==="ContextMenu"||event.key==="F10"&&event.shiftKey)){
        event.preventDefault();
        if(!event.repeat){
          if(record!==selected)row.click();
          showMovementActions();
        }
        return;
      }
      if(event.target!==row||event.key!==" "||event.ctrlKey||event.altKey||event.shiftKey||event.metaKey)return;
      event.preventDefault();
      if(!event.repeat)check.click();
    };
  }
  update();
}
function printMovements(title,headers,rows,focused=-1,hint="",selection=null){
  if(!rows.length||document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog");
  modal.id="tradePreview";
  modal.setAttribute("aria-label",title);
  modal.innerHTML=`<div class="buttons"><button data-close>닫기</button><button class="primary" data-print>인쇄</button></div>
    <section><h2>${escapeHTML(title)}</h2><p>소일브릿지　·　${escapeHTML(kst(db.asOf).replace("T"," "))} 기준　·　최근 수불 500건 중 조회된 ${rows.length}건</p>
    <div>${table(headers,rows)}</div></section>`;
  if(focused>=0)selectMovementPrintRows(modal,headers,focused,selection);
  if(hint){
    const note=document.createElement("p");
    note.textContent=hint;
    modal.querySelector("section>div").before(note);
  }
  document.body.append(modal);
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.querySelector("[data-print]").onclick=()=>window.print();
  modal.onclose=()=>modal.remove();
  modal.showModal();
}
function renderMovementTotals(box,mode,moves){
  box.replaceChildren();
  box.hidden=!mode||!moves.length;
  if(box.hidden)return;
  const daily=mode==="day",groups=new Map();
  for(const {stock,day,delta} of moves){
    if(!stock?.id||!Number.isSafeInteger(delta)){
      box.textContent="품목 또는 실물 증감을 확인할 수 없어 합계를 표시하지 않습니다.";
      return;
    }
    const key=JSON.stringify([daily?day:null,stock.id]);
    if(!groups.has(key))groups.set(key,{stock,day,count:0,incoming:0n,outgoing:0n});
    const group=groups.get(key);
    group.count++;
    if(delta>0)group.incoming+=BigInt(delta);
    if(delta<0)group.outgoing-=BigInt(delta);
  }
  const ordered=[...groups.values()];
  if(daily)ordered.sort((a,b)=>a.day.localeCompare(b.day));
  const columns=[...(daily?["일자 (한국)"]:[]),"창고","품목","단위",">건수",">실물 입고",">실물 출고",">순증감"];
  const values=ordered.map(({stock,day,count,incoming,outgoing})=>[
    ...(daily?[day]:[]),stock.warehouse,stock.code+" · "+stock.name,stock.unit,count,
    ...[incoming,outgoing,incoming-outgoing].map(n=>n.toLocaleString("ko-KR"))
  ]);
  box.innerHTML=table(columns,values);
  box.querySelector("table").createCaption().textContent=(daily?"일자별":"기간")+" 품목 합계 · 선택한 수불의 실물 증감 기준";
  for(const cell of box.querySelectorAll("td"))cell.dataset.label=columns[cell.cellIndex].replace(/^>/,"");
}
function selectMovementPrintRows(modal,headers,focused,selection){
  modal.className="ioReport movementPrint";
  const print=modal.querySelector("[data-print]"),status=modal.querySelector("p");
  const summary=status.textContent;
  status.setAttribute("role","status");
  print.insertAdjacentHTML("beforebegin",button("전체 선택","data-all")+button("선택 해제","data-none")+
    button("현재 행만","data-current")+
    button("기간 품목 합계",'data-total-mode="period" aria-pressed="false"')+
    button("일자별 품목 합계",'data-total-mode="day" aria-pressed="false"'));
  // Snapshot the same rows as the preview before any background refresh.
  const moves=records.map(r=>({stock:item(r),day:kst(r.created_at).slice(0,10),delta:r.delta}));
  const totals=document.createElement("div");
  totals.dataset.moveTotals="";
  modal.querySelector("section").append(totals);
  let mode="";
  const modes=modal.querySelectorAll("[data-total-mode]");
  for(const option of modes)option.onclick=()=>{
    mode=mode===option.dataset.totalMode?"":option.dataset.totalMode;
    for(const choice of modes)choice.setAttribute("aria-pressed",String(choice.dataset.totalMode===mode));
    update();
  };
  const rows=Array.from(modal.querySelectorAll("tbody tr"));
  const checks=rows.map((row,i)=>{
    for(const cell of row.cells)cell.dataset.label=headers[cell.cellIndex].replace(/^>/,"");
    const check=document.createElement("input");
    check.type="checkbox";
    check.checked=!selection?.size||selection.has(records[i].action_id);
    check.setAttribute("aria-label",(i+1)+"행 "+row.cells[3].textContent+" 인쇄");
    row.cells[0].prepend(check);
    if(i===focused)row.classList.add("current");
    return check;
  });
  function update(){
    let count=0;
    checks.forEach((check,i)=>{
      rows[i].classList.toggle("omitted",!check.checked);
      if(check.checked)count++;
    });
    print.disabled=!count;
    renderMovementTotals(totals,mode,mode?moves.filter((_,i)=>checks[i].checked):[]);
    status.textContent=summary+"　·　인쇄 대상 "+count+"건";
  }
  function choose(match){
    checks.forEach((check,i)=>{check.checked=match(i);});
    update();
  }
  modal.querySelector("[data-current]").onclick=()=>choose(i=>i===focused);
  modal.querySelector("[data-all]").onclick=()=>choose(()=>true);
  modal.querySelector("[data-none]").onclick=()=>choose(()=>false);
  modal.querySelector("tbody").onchange=update;
  update();
}
function bindOrderQuantity(data,unit){
  const limit=orderInputLimit(db,data),qty=$("entry").elements.qty;
  const reserve=data.op==="reserve";
  const balance=$("orderBalance");
  if(limit===null)balance.textContent="수량 확인 필요";
  const warning=$(data.hold?"holdWarning":reserve?"reserveWarning":"orderWarning");
  const basis=data.hold?"홀딩 잔량":reserve?"판매가능 수량":"미출고 수량";
  const action=data.hold?"주문으로 전환":reserve?"예약":data.op==="ship"?"출고":"예약을 취소";
  qty.max=String(limit??0);
  qty.setAttribute("aria-describedby",warning.id);
  const check=()=>{
    const message=limit===null?"수량 확인 필요 · 창을 닫고 다시 조회하세요.":
      !limit?(reserve?"예약할 수 있는 판매가능 수량이 없습니다.":"미출고 수량이 없습니다."):
      qty.validity.rangeOverflow?basis+" "+fmt(limit)+unit+"까지 "+action+"할 수 있습니다.":"";
    warning.hidden=!message;
    if(warning.textContent!==message)warning.textContent=message;
    qty.setCustomValidity(message);
    qty.setAttribute("aria-invalid",String(!!message));
  };
  qty.oninput=qty.onblur=check;
  check();
  $("save").disabled=!limit;
}
function showOrderReturnBalance(row,unit){
  const qty=$("entry").elements.qty,warning=$("returnWarning"),limit=orderReturnLimit(row);
  const count=n=>fmt(n)+escapeHTML(unit);
  $("returnBalance").innerHTML=`출고 ${count(row.shipped)} · 기존 반품 ${count(row.returned)}<br>
    <strong>반품 가능 ${count(limit)}</strong>`;
  qty.max=String(Math.min(99999999,limit));
  qty.setAttribute("aria-describedby","returnBalance returnWarning");
  const check=()=>{
    const message=!limit?"이 주문행은 출고분이 모두 반품되었습니다.":qty.valueAsNumber>limit?
      "반품 가능 수량 초과 · 최대 "+fmt(limit)+unit:"";
    qty.setCustomValidity(message);
    qty.setAttribute("aria-invalid",String(!qty.validity.valid));
    warning.hidden=!message;
    if(warning.textContent!==message)warning.textContent=message;
  };
  qty.onblur=check;
  qty.oninput=()=>{
    check();
    if(qty.validity.valid)$("error").textContent="";
  };
  check();
}

// Keep the opened row independent of refreshed selections and the POST payload.
let returnSource;
// A manual check or rejection can follow another operator's receipt. Review only
// the submitted reservation, even if the refreshed order list selects another.
async function recheckOrderReturn(data){
  const retry=$("retryReturn"),qty=$("entry").elements.qty;
  if(!retry||!$("dialog").open||request.request!==data.request||retry.disabled)return;
  retry.disabled=$("save").disabled=true;
  retry.textContent="조회 중…";
  qty.oninput=qty.onblur=null;
  qty.removeAttribute("max");
  qty.setCustomValidity("반품 가능 수량을 다시 확인하세요.");
  qty.setAttribute("aria-invalid","true");
  $("returnBalance").textContent="반품 가능 수량 확인 중…";
  $("returnWarning").hidden=true;
  const fresh=await refresh();
  if(!retry.isConnected||!$("dialog").open||request.request!==data.request)return;
  const row=fresh&&reviewedOrderReturn(db.orders,data,returnSource);
  const stock=row&&stockById.get(data.stock);
  retry.disabled=false;
  retry.textContent="반품 가능 수량 다시 조회";
  if(!stock){
    $("returnBalance").textContent="해당 주문행의 반품 가능 수량을 확인하지 못했습니다.";
    retry.focus();
    return;
  }
  showOrderReturnBalance(row,stock.unit);
  const exhausted=orderReturnLimit(row)===0;
  $("save").disabled=exhausted;
  if(exhausted)retry.focus();
  else qty.focus();
}
const pickerRegistrations=new WeakMap();
function openPickerItem(code,complete){
  if(!can("item_profile")||!db.permissions.includes("erp_view")||$("dialog").open)return;
  openEntry("sku");
  if(!$("dialog").open)return;
  pickerRegistrations.set(request,complete);
  const fields=$("entry").elements;
  $("caption").textContent="새 품목 등록";
  fields.name.closest("label").insertAdjacentHTML("afterend",`<label>과세구분<select name="taxFree" required>
    <option value="taxable">과세</option><option value="exempt">면세</option></select></label>`);
  const terms=[["salePrice","매출 1등급 단가 (원)"],["saleQty","매출 1등급 표준수량"],
    ["purchasePrice","매입단가 (원)"],["purchaseQty","매입 표준수량"]];
  fields.unit.closest("label").insertAdjacentHTML("afterend",terms.map(([key,label])=>{
    const quantity=key.endsWith("Qty");
    return `<label>${label}<input name="${key}" data-picker-term type="number" inputmode="numeric"
      step="1" min="${quantity?1:0}" max="${quantity?99999999:999999999999}" placeholder="선택" enterkeyhint="next"></label>`;
  }).join(""));
  for(const [key] of terms){
    const field=fields.namedItem(key);
    field.addEventListener("mouseup",event=>{
      if(event.button===0&&field.value!==""&&document.activeElement===field)field.select();
    });
  }
  $("fields").insertAdjacentHTML("beforeend","<p>단가와 수량은 품목대장 기준입니다. 거래처 전용단가는 변경하지 않습니다.</p>");
  $("fields").insertAdjacentHTML("beforeend","<p>저장하면 품목대장에 바로 등록됩니다. 입력 중인 거래는 저장되지 않습니다.</p>");
  bindRegistrationIdentity(fields,"품목");
  fields.code.value=code;
  fields.code.dispatchEvent(new Event("input",{bubbles:true}));
  if(code&&!registrationCode().blocked)fields.name.focus();
}
// Validate in field order even when the next required field is still empty.
function bindRegistrationIdentity(fields,label){
  for(const key of ["code","name"]){
    const field=fields.namedItem(key);
    const validate=()=>{
      const hint=key==="code"?registrationCode():null;
      const message=!field.value.trim()?label+(key==="code"?"코드를 입력하세요.":"명을 입력하세요."):
        hint?.blocked?hint.message:"";
      field.setCustomValidity(message);
    };
    field.addEventListener("invalid",()=>{
      if($("entry").querySelector(":invalid")===field)$("error").textContent=field.validationMessage;
    });
    field.addEventListener("input",()=>{
      if(field.validationMessage&&$("error").textContent===field.validationMessage)$("error").textContent="";
      validate();
    });
    validate();
  }
}
function openEntry(op,skuMode){
  if(!db||!can(op)||$("dialog").open) return;
  const r=selected, s=r&&item(r);
  const input=(k,title,val="",type="text",max=80,required=true)=>
    `<label>${title}<input name="${k}" type="${type}" value="${escapeHTML(val)}" maxlength="${max}"
      ${type==="number"?'step="1" min="'+(k==="qty"?1:0)+'" max="'+(["price","openingPrice"].includes(k)?999999999999:99999999)+'"':""} ${required?"required":""}></label>`;
  let html="";
  const requestKey=crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
  request={op,request:requestKey,actor:db.actor};
  if(op==="party") html='<label>거래 구분<select name="tradeSide" required><option value="">선택</option><option value="purchase">매입처</option><option value="sale">매출처</option></select></label>'+
    input("code","거래처코드","","text",32)+input("name","거래처명")+"<p>같은 업체와 매입·매출을 모두 거래하면 구분별로 다른 코드를 등록하세요.</p>";
  else if(op==="assign_order_category"){
    if(active!=="orders"||!r?.remaining||r.balju_order!=null||!db.orderCategories?.rows.length)return;
    Object.assign(request,{order:r.id,anchor:r.component_id||r.id,version:r.category_version||""});
    html="<p>"+escapeHTML(stockPartyLabel(r)+" · "+(r.component_line||r.line_ref))+"</p>"+
      '<label>주문분류<select name="code"><option value="">미지정</option>'+
      db.orderCategories.rows.map(row=>`<option value="${row.code}" data-revision="${row.revision}" ${row.code===r.order_category?"selected":""}>${escapeHTML(row.name)}</option>`).join("")+
      "</select></label><p>"+(r.component_id?"세트 구성품 전체":"선택한 수주행")+"에 적용합니다. 재고 및 기장 내역은 바뀌지 않습니다.</p>";
  }
  else if(op==="order_memo"){
    if(active!=="orders"||!r?.remaining||r.balju_order!=null)return;
    Object.assign(request,{order:r.id,anchor:r.component_id||r.id,version:r.memo_version||""});
    html="<p>"+escapeHTML(stockPartyLabel(r)+" · "+(r.component_line||r.line_ref))+"</p>"+
      '<label>수주 비고 (내부용)<textarea name="orderMemo" rows="4" maxlength="180"></textarea></label>'+
      "<p>"+(r.component_id?"세트 구성품 전체에 적용합니다. ":"")+
      "180자 이내 · 수주서와 엑셀에는 표시되지 않습니다. 비워서 저장하면 비고가 삭제됩니다.</p>";
  }
  else if(op==="order_due"){
    if(active!=="orders"||!r?.remaining)return;
    Object.assign(request,{order:r.id,anchor:r.component_id||r.id,version:r.due_version||""});
    html="<p>"+escapeHTML(stockPartyLabel(r)+" · "+(r.component_line||r.line_ref))+"</p>"+
      input("shipBy","출고요망일",r.ship_by||"","date",10,false)+
      "<p>"+(r.component_id?"세트 구성품 전체에 같은 날짜를 적용합니다. ":"")+
      "예약 수량과 실재고는 변경되지 않습니다.</p>";
  }
  else if(op==="item_profile"){
    if(active!=="products"||!s)return;
    const p=profileOf(s), sku=db.finance.products.find(row=>row.code===s.code);
    if(!sku)return;
    Object.assign(request,{sku:sku.id,revision:p.revision||0});
    html="<p>"+escapeHTML(s.code+" · "+s.name+" / "+s.unit)+"</p>"+
      input("alias","품목별칭",p.alias,"text",80,false)+input("brand","브랜드명",p.brand,"text",80,false)+
      input("specification","품목 규격",p.specification,"text",80,false)+
      `<label>품목구분<select name="itemType"><option value="">미지정</option>${
        itemTypes.map(type=>`<option ${p.item_type===type?"selected":""}>${type}</option>`).join("")}</select></label>`+
      `<label>품목분류<select name="category"><option value="">미분류</option>${
        Array.from(categories.values(),r=>`<option value="${r.code}" data-revision="${r.revision}" ${p.category===r.code?"selected":""}>${escapeHTML(r.name)}</option>`).join("")}</select></label>`+
      input("qty","표준수량",p.quantity,"number",8,false)+input("price","매입단가 (원)",p.purchase_price,"number",12,false)+
      input("openingPrice","기초재고가 (원)",p.opening_price,"number",12,false)+
      '<p data-opening-preview aria-live="polite">기초재고량 조회 중…</p>'+
      `<label class="lossConfirm"><input type="checkbox" name="taxFree" ${p.tax_free?"checked":""}>면세 품목으로 표시</label>`+
      '<small>매입·매출 입력 시 참고용입니다. 전표의 세액은 자동으로 바뀌지 않습니다.</small>'+
      `<label class="lossConfirm"><input type="checkbox" name="excludeReport" ${p.exclude_report?"checked":""}>품목리스트 인쇄 시 기본 제외</label>`+
      button("매출 1~8등급가 비교","data-rank-all")+
      button("설정 비율로 비교","data-rank-suggest hidden")+
      `<details class="gradeFields"><summary>거래처 등급별 매출단가 및 수량</summary>
      <p>참고용 기준값입니다. 기존 전표와 거래처 단가에 자동 적용되지 않습니다.</p>
      <div><span>등급</span><span>매출단가 (원)</span><span>수량 (${escapeHTML(s.unit)})</span></div>
      ${Array.from({length:8},(_,i)=>{
        const g=p.grades?.[i];
        return `<div data-grade="${i+1}"><span>${i+1}등급</span>
          <input type="number" aria-label="${i+1}등급 매출단가" min="0" max="999999999999" step="1" inputmode="numeric" value="${escapeHTML(g?.price??"")}">
          <input type="number" aria-label="${i+1}등급 수량" min="1" max="99999999" step="1" inputmode="numeric" value="${escapeHTML(g?.qty??"")}"></div>`;
      }).join("")}</details>`+
      "<p>전 창고 공통 기준입니다. 비운 항목은 지워집니다. 전용품목장과 기존 전표, 실재고에는 영향을 주지 않습니다.</p>";
  }
  else if(op==="sku"){
    if(skuMode){
      if(!s||active!=="products"||!["copy","warehouse"].includes(skuMode))return;
      Object.assign(request,{skuMode,sourceStock:s.id,oldSafety:s.safety});
      html="<p>기준 품목　"+escapeHTML(s.code+" · "+s.name+" / "+s.warehouse)+"</p>";
    }
    const warehouse=skuMode==="warehouse";
    html+=input("code",skuMode==="copy"?"새 품목코드":"품목코드",warehouse?s.code:"","text",32)+
      input("name","품목명",skuMode?s.name:"")+input("unit","기본단위",skuMode?s.unit:"개","text",10)+
      input("warehouse",warehouse?"추가할 창고":"창고",warehouse?"":skuMode?s.warehouse:view().warehouse||"본창고","text",40)+
      input("safety","안전재고",skuMode?s.safety:0,"number");
    if(skuMode)html+="<p>"+(warehouse?"같은 코드의 규격·거래처 전용단가·안전재고·목표가용 기준을 공유합니다.":"새 코드로 등록합니다. 규격·거래처 전용단가는 복사되지 않으며 목표가용은 초기값을 사용합니다.")+
      " 실재고는 0으로 시작합니다. 기존 입출고·홀딩·예약·거래는 복사되지 않습니다.</p>";
    const recipe=skuMode==="copy"?db.componentRecipes?.[s.id]:null;
    if(recipe?.parts?.length&&can("component_recipe")){
      const summary=recipe.parts.map(part=>{
        const item=stockById.get(part.stock);
        return item?item.code+" "+item.name+" × "+part.qty+item.unit:"";
      });
      if(summary.every(Boolean))html+='<label><input type="checkbox" name="copyRecipeVersion" value="'+
        escapeHTML(recipe.version)+'"> 세트 구성품·수량도 복사</label><p data-copy-parts>같은 창고·기본단위에서만 가능합니다. '+
        escapeHTML(summary.join(" / "))+"</p>";
    }
  }
  else if(op==="loss"){
    if(!stockView()||!s)return;
    Object.assign(request,{stock:s.id,actual:s.actual,blocked:s.blocked,available:s.available});
    html=`<p>${escapeHTML(s.code+" · "+s.name+" / "+s.warehouse)}<br>판매가능 ${fmt(s.available)}　·　검수 대기 ${fmt(s.blocked)}${escapeHTML(s.unit)}</p>
      <label>거래일자<input type="date" name="date" value="${kst(db.asOf).slice(0,10)}" readonly></label>
      <label>입출구분<select name="kind" required><option value="">구분 선택</option><option value="loss">분실</option><option value="dispose">폐기</option></select></label>
      <label>차감 대상<select name="bucket" required><option value="available">판매가능</option><option value="blocked" disabled>검수 대기 (폐기만)</option></select></label>`+
      input("qty","처리 수량","","number")+input("note","참고사항 (사유)","","text",180)+
      '<p id="lossPreview" aria-live="polite"></p>'+
      '<label class="lossConfirm"><input type="checkbox" name="confirmed" required>재고 차감을 확인했습니다. 원장·금액은 변경되지 않습니다.</label>';
  }
  else if(op==="transfer"){
    if(!stockView()||!s)return;
    const targets=db.stock.filter(t=>t.code===s.code&&t.id!==s.id);
    if(!targets.length||s.available<=0){
      $("notice").classList.remove("success");
      $("notice").textContent=!targets.length?"품목대장에서 이 품목의 창고를 먼저 추가하세요.":"기준창고에 이동할 판매가능 재고가 없습니다.";
      if(mobile.matches)$("notice").scrollIntoView({block:"nearest"});
      return;
    }
    request.stock=s.id;
    html=`<p>${escapeHTML(s.code+" · "+s.name)}<br>기준창고　${escapeHTML(s.warehouse)}　·　판매가능 ${fmt(s.available)}${escapeHTML(s.unit)}</p>
      <label>이동일자<input type="date" name="date" value="${kst(db.asOf).slice(0,10)}" readonly></label>
      <label>이동창고<select name="targetStock" required><option value="">창고 선택</option>
        ${targets.map(t=>`<option value="${t.id}">${escapeHTML(t.warehouse)} · 실재고 ${fmt(t.actual)}</option>`).join("")}</select></label>`+
      input("qty","이동 수량","","number")+input("note","적요","","text",180,false)+
      '<p id="transferPreview" aria-live="polite">이동창고와 수량을 입력하면 이동 후 실재고를 표시합니다.</p>'+
      "<p>오늘 재고에 즉시 반영하며 거래처원장과 매입·매출은 변경하지 않습니다.</p>";
  }
  else if(op==="stock_policy"){
    Object.assign(request,{stock:s.id,oldSafety:s.safety,oldTarget:s.target});
    html=`<p>${escapeHTML(s.code+" · "+s.name)}　모든 창고에 공통 적용</p>`+
      input("safety","안전재고",s.safety,"number")+input("target","목표가용",s.target,"number")+
      "<p>안전재고는 판매에서 제외합니다. 권장발주는 창고별로 목표가용에 부족한 수량입니다. 실제 발주나 입출고는 발생하지 않습니다.</p>";
  }
  else {
    request.stock=s.id;
    const itemLabel=escapeHTML(s.name+" · "+s.warehouse);
    if(op==="return"){
      html=`<p>${itemLabel}</p><p id="returnBalance" role="status"></p>
        <button type="button" id="retryReturn">반품 가능 수량 다시 조회</button>`;
    }else if(["reserve","ship","cancel"].includes(op)){
      if(active==="holds"&&(r.status!=="approved"||db.holds===null))return;
      const label=active==="holds"?"확정 잔량":op==="reserve"?"판매가능":"미출고";
      const count=active==="holds"||op!=="reserve"?r.remaining:s.available;
      html=`<p>${itemLabel} · <span id="orderBalance">${label} ${fmt(count)}${escapeHTML(s.unit)}</span></p>`;
    }else html=`<p>${itemLabel} · 판매가능 ${fmt(s.available)}${escapeHTML(s.unit)}</p>`;
    if(active==="holds") request.hold=r.id;
    if(active==="orders") request.order=r.id;
    if(r.party)html+="<p>"+escapeHTML(stockPartyLabel(r)+(op==="reserve"&&request.hold?"":"　"+(r.line_ref||"홀딩 잔여 "+r.remaining)))+"</p>";
    if(op==="hold"||op==="reserve"){
      if(request.hold) request.party=r.party_id;
      else {
        if(!db.parties.length){$("notice").textContent="거래처를 먼저 등록하세요.";return;}
        html+='<label>거래처<select name="party" required><option value="">선택</option>'+
          db.parties.filter(p=>p.trade_side!=="purchase").map(p=>`<option value="${p.id}">${escapeHTML(p.name)} · ${escapeHTML(p.code)}</option>`).join("")+"</select></label>";
      }
    }
    if(op==="reserve") html+=input("line","주문행 번호","","text",64)+input("shipBy","출고요망일 (선택)","","date",10,false);
    if(!["approve","release"].includes(op)) html+=input("qty","수량 ("+escapeHTML(s.unit)+")","","number");
    if(["reserve","ship","cancel"].includes(op)){
      const id=request.hold?"holdWarning":op==="reserve"?"reserveWarning":"orderWarning";
      html+=`<div id="${id}" class="baljuWarning" role="alert" hidden></div>`;
    }
    if(op==="return")html+='<div id="returnWarning" class="baljuWarning" role="alert" hidden></div>';
    if(op==="hold") html+=input("expiry","만료 (한국)",kst(Date.now()+86400000).slice(0,10)+"T17:00","datetime-local");
    const required=["hold","receive","return"].includes(op);
    html+=input("note",required?"필수 사유":op==="reserve"?"수불 메모":"메모","","text",180,required);
    const help={return:"회수 수량은 검수 대기로 입고됩니다.",inspect:"검수 대기 수량을 판매가능 재고로 전환합니다.",
      cancel:"기한 내 유효한 원홀딩에서 전환한 예약은 해당 홀딩으로 돌아갑니다.",
      approve:"승인하면 판매가능 재고에서 차감됩니다.",hold:"승인 전까지 판매가능 재고는 유지됩니다.",
      reserve:request.hold?"이 업체의 홀딩 잔량에서 전환합니다.":"일반 판매가능 재고에서 예약합니다. 홀딩 전환은 업체별 홀딩에서 처리하세요."};
    if(help[op]) html+="<p>"+help[op]+"</p>";
  }
  $("caption").textContent=skuMode==="copy"?"품목 복사":skuMode==="warehouse"?"창고 추가":operations[op];
  $("fields").innerHTML=html;
  if(op==="reserve"||op==="order_due")bindShippingDay($("entry").elements.shipBy,op==="order_due"?r:null,db.orderCategories?.rows);
  $("fields").oninput=op==="sku"||op==="party"?()=>{$("error").textContent="";}:null;
  if(op==="sku"||op==="party"){
    const addingWarehouse=skuMode==="warehouse";
    const {code,warehouse}=$("entry").elements;
    function bindHint(field,id,read,watch){
      const hint=document.createElement("p");
      hint.id=id;
      hint.setAttribute("role","status");
      field.setAttribute("aria-describedby",id);
      field.closest("label").after(hint);
      const update=()=>{
        const {message,blocked}=read();
        if(id==="recipeCopyHint"&&hint.textContent&&$("error").textContent===hint.textContent)
          $("error").textContent="";
        hint.hidden=!message;
        hint.textContent=message;
        hint.classList.toggle("baljuWarning",blocked);
      };
      for(const input of watch){
        input.addEventListener("input",e=>{if(!e.isComposing)update();});
        input.addEventListener("compositionend",update);
      }
      update();
    }
    if(op==="party")bindRegistrationIdentity($("entry").elements,"거래처");
    if(!addingWarehouse)bindHint(code,"registrationCodeHint",registrationCode,[code]);
    if(op==="sku"&&skuMode!=="copy")bindHint(warehouse,"registrationWarehouseHint",
      ()=>warehouseRegistration(code.value,warehouse.value),[code,warehouse]);
    const recipe=$("entry").elements.copyRecipeVersion;
    if(recipe){
      const unit=$("entry").elements.unit;
      bindHint(recipe,"recipeCopyHint",recipeCopyCheck,[recipe,unit,warehouse]);
      for(const field of [unit,warehouse])field.setAttribute("aria-describedby","recipeCopyHint");
    }
  }
  if(op==="item_profile"){
    const {price,openingPrice}=$("entry").elements;
    const preview=$("fields").querySelector("[data-opening-preview]");
    let balance,manual=false;
    function showOpening(){
      if(!balance)return;
      const value=openingPrice.value&&openingPrice.validity.valid?
        fmt(BigInt(balance.opening)*BigInt(openingPrice.valueAsNumber))+"원":"—";
      preview.textContent=balance.warehouse+" · 현재고 "+fmt(balance.actual)+" · 최소구비량 "+fmt(balance.safety)+
        " · 기초재고량 "+fmt(balance.opening)+balance.unit+" · 기초금액 "+value+" (참고용)";
    }
    api({op:"opening_list",actor:db.actor,ids:[s.id]}).then(({balances})=>{
      balance=balances[0];
      showOpening();
    }).catch(()=>{preview.textContent="기초재고량 조회 실패 · 기초재고 관리에서 다시 확인하세요.";});
    openingPrice.oninput=()=>{manual=true;showOpening();};
    if(!request.revision){
      openingPrice.title="처음 기본정보를 등록할 때 매입단가를 따라갑니다. 직접 수정할 수 있습니다.";
      price.oninput=()=>{
        if(manual)return;
        openingPrice.value=price.validity.valid?price.value:"";
        showOpening();
      };
    }
    price.title="두 번 클릭하면 1~4등급가를 비교합니다.";
    const fields=$("fields").querySelector(".gradeFields");
    const inputs=Array.from(fields.querySelectorAll("[data-grade]"),row=>row.querySelector("input"));
    const suggest=$("fields").querySelector("[data-rank-suggest]");
    const values=()=>inputs.map(input=>input.value);
    const updateSuggestion=()=>{
      const changes=suggestedGrades(price.value,price.defaultValue,db.finance.gradeSettings,values());
      suggest.hidden=!changes.length;
      if(changes.length)suggest.textContent="설정 비율로 비교 · "+changes.length+"개 등급";
    };
    const compare=(count,useRates=false)=>{
      rankPreview(s,price.value,count,{
        values:values(),useRates,
        apply:changes=>{
          if(!fields.isConnected||!$("dialog").open)return;
          for(const {index,after} of changes)inputs[index].value=after;
          updateSuggestion();
          fields.open=true;
          inputs[changes[0].index].focus();
        }
      },db.finance.gradeSettings);
    };
    price.ondblclick=()=>compare(4);
    price.addEventListener("input",updateSuggestion);
    fields.oninput=updateSuggestion;
    suggest.onclick=()=>compare(8,true);
    $("fields").querySelector("[data-rank-all]").onclick=()=>compare(8);
  }
  if(op==="loss"){
    const form=$("entry").elements;
    $("caption").textContent="분실·폐기 등록";
    const preview=e=>{
      if(e?.target===form.confirmed)return;
      $("error").textContent="";
      form.confirmed.checked=false;
      const dispose=form.kind.value==="dispose";
      form.bucket.options[1].disabled=!dispose||!s.blocked;
      if(!dispose)form.bucket.value="available";
      const limit=s[form.bucket.value],q=form.qty.valueAsNumber;
      form.qty.max=String(Math.min(99999999,Math.max(limit,0)));
      form.confirmed.disabled=!form.kind.value||!form.qty.validity.valid||!form.note.value.trim();
      $("lossPreview").textContent=limit<=0?"선택한 재고에서 차감할 수량이 없습니다.":!form.qty.validity.valid?
        `1~${fmt(Number(form.qty.max))} 사이의 정수로 입력하세요.`:
        `실재고 ${fmt(s.actual)} → ${fmt(s.actual-q)}　·　판매가능 ${fmt(s.available)} → ${fmt(s.available-(form.bucket.value==="blocked"?0:q))}`;
    };
    $("fields").oninput=preview;
    preview();
  }
  if(op==="transfer"){
    const form=$("entry").elements;
    $("caption").textContent="창고 이동";
    form.qty.max=String(Math.min(99999999,s.available));
    $("fields").oninput=()=>{
      $("error").textContent="";
      const dest=stockById.get(form.targetStock.value),q=form.qty.valueAsNumber;
      $("transferPreview").textContent=!dest?"이동창고를 선택하세요.":!form.qty.validity.valid?
        "판매가능 수량 안에서 1개 단위로 입력하세요.":
        `실재고　${s.warehouse} ${fmt(s.actual)} → ${fmt(s.actual-q)}　·　${dest.warehouse} ${fmt(dest.actual)} → ${fmt(dest.actual+q)}`;
    };
  }
  if(op==="return"){
    returnSource=r;
    showOrderReturnBalance(r,s.unit);
    const original=request;
    $("retryReturn").onclick=()=>recheckOrderReturn(original);
  }
  if(skuMode==="warehouse"){
    for(const el of $("fields").querySelectorAll("input"))el.readOnly=el.name!=="warehouse";
  }
  $("save").textContent=["sku","party"].includes(op)?"등록":operations[op];
  if(op==="transfer")$("save").textContent="이동 확정";
  if(op==="order_due")$("save").textContent="일정 저장";
  if(op==="order_memo"){
    $("entry").elements.orderMemo.value=r.order_memo||"";
    $("save").textContent="비고 저장";
  }
  if(op==="loss")$("save").textContent="차감 확정";
  if(op==="item_profile")$("save").textContent="기본정보 저장";
  $("error").textContent="";
  $("save").disabled=false;
  if(["reserve","ship","cancel"].includes(op))bindOrderQuantity(request,s.unit);
  $("dialog").showModal();
  if(op==="sku"||op==="party"||op==="item_profile"){
    const fields=registrationFields();
    for(const field of fields)field.enterKeyHint="next";
    fields[0].focus();
  }
  if(op==="transfer")$("entry").elements.targetStock.focus();
  if(op==="assign_order_category")$("entry").elements.code.focus();
  if(op==="order_memo")$("entry").elements.orderMemo.focus();
}
async function api(data){
  const res=await fetch("/api/erp",data?{method:"POST",headers:{"Content-Type":"application/json","X-Workhub-ERP":"1"},body:JSON.stringify(data)}:{cache:"no-store"});
  if(res.status===401||res.status===403&& !data){
    location.replace("/");throw new Error("접근 권한을 확인하세요.");
  }
  const result=await res.json();
  if(!res.ok){
    const error=new Error(result?.error||"처리 결과를 확인하세요.");
    error.status=res.status;
    if(res.status===409&&data?.op==="return")error.returnRejected=true;
    if(res.status===409&&data?.op==="fulfil_components")error.componentRejected=true;
    if(res.status===409&&typeof result?.changedEntry==="string")error.changedEntry=result.changedEntry;
    if(res.status===409&&["draft","voucher_settlement"].includes(data?.op)&&result?.referenceConflict===true)
      error.referenceConflict=true;
    if(data?.op==="party_profile"&&Array.isArray(result?.matchingParties))error.matchingParties=result.matchingParties;
    throw error;
  }
  return result;
}
let refreshing=false, polling=false, lastStockCheck, verifiedHolds=[];
async function refresh(message="",resultMode,acceptSnapshot){
  const current=++version;
  refreshing=true;
  try{
    const result=await api();
    if(version!==current)return;
    if(db && (db.actor!==result.actor||String(db.permissions)!==String(result.permissions))){location.reload();return;}
    // A cancelled or invalid draft review must leave the underlying journal intact.
    if(!Array.isArray(result.permissions))throw new Error("권한을 다시 조회하세요.");
    if(result.permissions.includes("erp_view"))result.holds=checkedInventoryHolds(result,verifiedHolds);
    if(resultMode==="snapshot"&&acceptSnapshot&&!acceptSnapshot(result))return;
    $("user").textContent=result.name;
    if(result.holds)verifiedHolds=result.holds;
    lastStockCheck=result.holds===null?null:result.asOf;
    $("notice").classList.toggle("success",Boolean(message));
    $("notice").textContent=message;
    if(db&&db.asOf.slice(0,10)===result.asOf.slice(0,10)&&
       JSON.stringify({...db,asOf:null})===JSON.stringify({...result,asOf:null})) {
      db=result;
      updateTime(lastStockCheck);
      $("clock").textContent=$("clock").textContent.replace(/^한국 시간 .* 기준/,"한국 시간 "+kst(db.asOf).replace("T"," ")+" 기준");
      return resultMode==="snapshot"?db:true;
    }
    const initial=!db;
    db=result;
    stockPartyCodes=new Map(db.parties.map(p=>[p.id,p.code]));
    approvedHoldCounts=db.holds?new Map():null;
    for(const h of db.holds||[])if(h.status==="approved")
      approvedHoldCounts.set(h.party_id,(approvedHoldCounts.get(h.party_id)||0)+1);
    balances=checkedPartyBalances(db.finance);
    aliasIndex=productAliasIndex(db);
    profiles=new Map((db.itemProfiles||[]).map(p=>[p.code,p]));
    categories=new Map((db.itemCategories?.rows||[]).map(r=>[r.code,r]));
    orderNames=orderCategoryNames(db);
    movementStatement=db.finance?movementStatementLookup(db):null;
    stockById=new Map(db.stock.map(r=>[r.id,r]));
    if(initial){
      if(db.permissions.includes("erp_view"))Object.assign(labels,inventoryLabels);
      if(db.finance)Object.assign(labels,financeLabels);
      if(db.finance&&labels.stock)labels.journal="입출내역 관리";
      const order=["journal","cash","ledger","parties","moves","products","stock","holds","orders"];
      const desktop={journal:"회계",cash:"입출금",ledger:"장부",parties:"거래처",moves:"물류",products:"품목",stock:"재고관리",holds:"홀딩",orders:"주문·출고"};
      $("tools").innerHTML=order.filter(key=>labels[key]).map(key=>
        `<button data-tab="${key}" title="${labels[key]}"><i data-lucide="${icons[key]||"clipboard-check"}"></i><span class="wide">${desktop[key]}</span><span class="narrow">${short[key]||"내역"}</span></button>`).join("");
      menus({...labels,canWrite:db.permissions.includes("erp_finance_write")},navigate,refresh);
      setupShortcuts();
      return go(labels.journal&&!mobile.matches?"journal":Object.keys(labels)[0]);
    }
    // A delayed save refresh can redraw the journal while the next query is being edited.
    const search=active==="journal"&&document.activeElement===$("daySearch")?document.activeElement:null;
    const range=search&&[search.selectionStart,search.selectionEnd,search.selectionDirection];
    draw();
    const next=search&&$("daySearch");
    if(next&&next.value===search.value&&document.activeElement===document.body&&!document.querySelector("dialog[open]")){
      next.focus({preventScroll:true});
      next.setSelectionRange(...range);
    }
    return resultMode==="snapshot"?db:true;
  }catch(err){
    if(version===current){
      $("notice").classList.remove("success");
      $("notice").textContent=(message?message+"　":"")+"조회 지연 · "+err.message;
      updateTime(lastStockCheck=null);
    }
  }finally{
    if(current===version)refreshing=false;
  }
}
function registrationFields(){
  return [...$("fields").querySelectorAll("input,select")].filter(field=>!field.disabled&&!field.readOnly);
}
function registrationCode(){
  const code=$("entry").elements.code.value.trim().toUpperCase();
  if(!code)return {message:"",blocked:false};
  if(request.op==="party"){
    const party=db.parties.find(p=>p.code===code);
    if(party)return {message:`이미 등록된 거래처코드입니다. ${tradeLabel(party)} · ${party.name} · 다른 코드를 입력하세요.`,blocked:true};
  }else{
    const row=db.stock.find(r=>r.code===code);
    if(row&&pickerRegistrations.has(request))return {message:"이미 등록된 품목코드입니다. 다른 코드를 입력하세요.",blocked:true};
    if(row&&request.skuMode==="copy")return {message:"이미 등록된 품목코드입니다. 새 코드를 입력하거나 창고 추가를 사용하세요.",blocked:true};
    if(row)return {message:`기존 품목 · ${row.name} · ${row.unit} · 안전재고 ${row.safety}. 같은 품목은 다른 창고에만 추가할 수 있습니다.`,blocked:false};
  }
  return {message:"",blocked:false};
}
function warehouseRegistration(code,value){
  const key=code.trim().toUpperCase();
  const names=db.stock.filter(r=>r.code===key).map(r=>r.warehouse);
  if(!names.length)return {blocked:false,message:""};
  if(names.includes(value.trim()))return {blocked:true,message:"이 품목이 등록된 창고입니다. 다른 창고를 입력하세요."};
  return {blocked:false,message:"등록된 창고 "+names.length+"곳 · "+names.slice(0,4).join(", ")+(names.length>4?" 외 "+(names.length-4)+"곳":"")};
}
async function compareProfileRevision(data){
  const form=$("fields");
  form.querySelector("[data-profile-conflict]")?.remove();
  const sku=db.finance?.products.find(p=>p.id===data.sku);
  if(!sku||!can("item_profile"))return;
  const original=profileOf(sku);
  if((original.revision||0)!==data.revision)return;
  const fresh=await api();
  if(!$("dialog").open||request.request!==data.request||fresh.actor!==data.actor||
      String(fresh.permissions)!==String(db.permissions)||
      !fresh.finance?.products.some(p=>p.id===data.sku&&p.code===sku.code))return;
  const latest=fresh.itemProfiles?.find(p=>p.code===sku.code);
  if(!latest||!(latest.revision>data.revision))return;
  const panel=document.createElement("section"),list=document.createElement("ul");
  panel.dataset.profileConflict="";
  panel.tabIndex=-1;
  panel.setAttribute("role","status");
  panel.style.overflowWrap="anywhere";
  const add=text=>{
    const li=document.createElement("li");
    li.textContent=text;
    list.append(li);
  };
  const show=v=>v==null||v===""?"미입력":String(v);
  for(const [key,label] of Object.entries({alias:"품목별칭",brand:"브랜드명",specification:"품목 규격",
    item_type:"품목구분",category:"품목분류 코드",quantity:"표준수량"})){
    if((original[key]??"")!==(latest[key]??""))add(label+" · "+show(original[key])+" → "+show(latest[key]));
  }
  for(const [key,label] of [["tax_free","면세 표시"],["exclude_report","보고 제외"]]){
    if(!!original[key]!==!!latest[key])add(label+" · "+(latest[key]?"설정":"해제"));
  }
  for(const [key,label] of [["purchase_price","매입단가"],["opening_price","기초재고가"]]){
    if((original[key]??null)!==(latest[key]??null))add(label+" 변경");
  }
  for(let i=0;i<8;i++){
    const fields=["price","qty"].filter(k=>(original.grades?.[i]?.[k]??null)!==(latest.grades?.[i]?.[k]??null));
    if(fields.length)add((i+1)+"등급 "+fields.map(k=>k==="price"?"단가":"수량").join("·")+" 변경");
  }
  panel.textContent="저장되지 않았습니다. 창을 열었을 때와 최신 등록값을 비교했습니다.";
  if(!list.children.length)add("등록 이력이 갱신되었습니다.");
  panel.append(list,"입력값은 유지됩니다. 필요한 내용을 확인한 뒤 창을 닫고 새로고침해 주세요.");
  form.prepend(panel);
  panel.focus();
}
async function compareCopyRecipe(data){
  const box=$("entry").elements.copyRecipeVersion;
  const summary=$("fields").querySelector("[data-copy-parts]");
  if(!box||!summary||box.value!==data.copyRecipeVersion)return;
  $("fields").querySelector("[data-copy-compare]")?.remove();
  const fresh=await api();
  if(!box.isConnected||!$("dialog").open||request.request!==data.request||
      db.actor!==fresh.actor||String(db.permissions)!==String(fresh.permissions))return;
  const latest=fresh.componentRecipes?.[data.sourceStock];
  if(!latest?.parts?.length){
    $("error").textContent="기준 세트 구성이 해제되었습니다. 일반 품목으로 등록하려면 구성품 복사를 해제하세요.";
    return;
  }
  if(!latest.version||latest.version===box.value)return;
  const items=new Map(fresh.stock.map(s=>[s.id,s]));
  const parts=latest.parts.map(part=>{
    const item=items.get(part.stock);
    return item&&item.code+" "+item.name+" × "+part.qty+item.unit;
  });
  if(!parts.every(Boolean))return;
  const panel=document.createElement("div"),apply=document.createElement("button");
  panel.dataset.copyCompare="";
  panel.hidden=!box.checked;
  box.onchange=()=>{panel.hidden=!box.checked;};
  panel.setAttribute("role","status");
  panel.textContent="변경된 구성 · "+parts.join(" / ")+" ";
  apply.type="button";
  apply.textContent="변경된 구성으로 교체";
  apply.onclick=()=>{
    if(!box.checked){box.focus();return;}
    box.value=latest.version;
    summary.textContent="같은 창고·기본단위에서만 가능합니다. "+parts.join(" / ");
    panel.remove();
    $("error").textContent="";
    box.focus();
  };
  panel.append(apply);
  summary.after(panel);
  $("error").textContent="기준 세트가 변경되어 등록하지 않았습니다. 구성을 확인하고 교체한 다음 다시 등록하세요.";
  if(box.checked)apply.focus();
}
function recipeCopyCheck(){
  const f=$("entry").elements;
  if(!f.copyRecipeVersion?.checked)return {blocked:false,message:""};
  const source=stockById.get(request.sourceStock);
  if(!source)return {blocked:true,field:f.code,message:"기준 품목을 다시 조회하세요."};
  const mismatch=[f.unit,f.warehouse].filter(field=>field.value.trim()!==source[field.name]);
  if(!mismatch.length)return {blocked:false,message:""};
  const fields=mismatch.map(field=>field.name==="unit"?"기본단위 "+source.unit:"창고 "+source.warehouse);
  return {blocked:true,field:mismatch[0],message:"세트 구성을 복사하려면 "+fields.join(" · ")+
    " 조건을 맞추거나 구성품 복사를 해제하세요."};
}
function checkRegistration(){
  const fields=registrationFields(),f=$("entry").elements;
  const fail=(field,message)=>{
    $("error").textContent=message;
    field.focus();
    if(field.type==="text")field.select();
    return false;
  };
  for(const field of fields){
    if(!field.reportValidity())return false;
    if(field.hasAttribute("data-picker-term")&&!field.value)continue;
    if(!field.value.trim())return fail(field,"공백만 입력할 수 없습니다.");
  }
  if(registrationCode().blocked)return fail(f.code,"이미 등록된 코드로는 저장할 수 없습니다.");
  if(request.op==="sku"){
    const code=f.code.value.trim().toUpperCase();
    const existing=db.stock.filter(r=>r.code===code);
    if(!request.skuMode&&existing.some(r=>r.name!==f.name.value.trim()||r.unit!==f.unit.value.trim()||
        Number(r.safety)!==f.safety.valueAsNumber))
      return fail(f.code,"기존 품목코드입니다. 새 품목에는 다른 코드를 사용하세요. 같은 품목은 품목명·단위·안전재고가 일치해야 합니다.");
    const warehouse=warehouseRegistration(code,f.warehouse.value);
    if(warehouse.blocked)return fail(f.warehouse,warehouse.message);
    const recipe=recipeCopyCheck();
    if(recipe.blocked)return fail(recipe.field,recipe.message);
  }
  $("error").textContent="";
  return true;
}
$("entry").addEventListener("keydown",e=>{
  if(!["party","sku","item_profile"].includes(request?.op)||e.key!=="Enter"||e.isComposing||e.keyCode===229||e.defaultPrevented)return;
  if(e.repeat){e.preventDefault();return;}
  const fields=registrationFields().filter(field=>!field.closest("details:not([open])"));
  const index=fields.indexOf(e.target);
  if(index<0)return;
  e.preventDefault();
  if(e.ctrlKey||e.shiftKey||e.altKey||e.metaKey||$("save").disabled||!e.target.reportValidity())return;
  if(e.target.name==="code"){
    if(!e.target.value.trim()){$("error").textContent="공백만 입력할 수 없습니다.";return;}
    if(registrationCode().blocked){e.target.select();return;}
  }
  if(request.op==="sku"&&request.skuMode!=="copy"&&e.target.name==="warehouse"&&
      warehouseRegistration($("entry").elements.code.value,e.target.value).blocked){
    e.target.select();
    return;
  }
  if(request.op==="sku"&&request.skuMode==="copy"&&recipeCopyCheck().field===e.target){
    e.target.select();
    return;
  }
  if(fields[index+1])fields[index+1].focus();
  else if(request.op==="item_profile"||checkRegistration())$("save").focus();
});
$("entry").onsubmit=async e=>{
  e.preventDefault();
  if($("save").disabled)return;
  if(["party","sku"].includes(request.op)&&!checkRegistration())return;
  const data={...request,...Object.fromEntries(new FormData(e.target))};
  if(data.op==="reserve")readInitialCategory(e.target,data);
  if(data.op==="reserve"&&!data.orderMemo?.trim())delete data.orderMemo;
  if(data.op==="assign_order_category"){
    if(data.code){
      data.code=Number(data.code);
      data.revision=Number(e.target.elements.code.selectedOptions[0].dataset.revision);
    }else{
      if(!confirm("주문분류 지정을 해제할까요?"))return;
      data.code=null;
      data.clear=true;
    }
  }
  if(data.op==="order_memo"&&!data.orderMemo.trim()){
    if(!confirm("기존 수주 비고를 삭제할까요?"))return;
    data.orderMemo="";
    data.clear=true;
  }
  const profileRow=data.op==="item_profile"&&active==="products"?selected:null;
  if(data.op==="order_due"&&!data.shipBy){
    if(!confirm("출고요망일을 해제할까요?"))return;
    data.clear=true;
  }
  if(data.op==="loss"){
    if(!["loss","dispose"].includes(data.kind)||!e.target.elements.confirmed.checked){
      $("error").textContent="구분·수량·사유를 입력하고 재고 차감을 확인하세요.";return;
    }
    data.op=data.kind;
    delete data.kind;
    data.confirmed=true;
  }
  if(data.skuMode){
    data.code=data.code.trim().toUpperCase();
    data.warehouse=data.warehouse.trim();
  }
  if(data.op==="item_profile"){
    data.excludeReport=e.target.elements.excludeReport.checked;
    data.taxFree=e.target.elements.taxFree.checked;
    data.specification=data.specification.trim();
    data.itemType=data.itemType||null;
    data.category=data.category?Number(data.category):null;
    if(data.category)data.categoryRevision=Number(e.target.elements.category.selectedOptions[0].dataset.revision);
    const grades=Array.from(e.target.querySelectorAll(".gradeFields [data-grade]"),row=>{
      const [price,qty]=[...row.querySelectorAll("input")].map(el=>el.value===""?null:el.valueAsNumber);
      return {price,qty};
    });
    if(grades.length!==8){$("error").textContent="등급별 단가 입력란을 다시 확인하세요.";return;}
    data.grades=grades.some(g=>g.price!==null||g.qty!==null)?grades:null;
    for(const k of ["qty","price","openingPrice"])data[k]=data[k]===""?null:Number(data[k]);
  }else for(const k of ["safety","qty","target"]) if(k in data)data[k]=Number(data[k]);
  const retryReturn=data.op==="return"?$("retryReturn"):null;
  if(retryReturn)retryReturn.disabled=true;
  $("save").disabled=$("dismiss").disabled=true;
  try{
    const complete=pickerRegistrations.get(request);
    if(complete){
      if(!["taxable","exempt"].includes(data.taxFree))throw new Error("새 품목의 과세구분을 확인하세요.");
      data.skuMode="new";
      data.taxFree=data.taxFree==="exempt";
      const terms={};
      for(const field of e.target.querySelectorAll("[data-picker-term]")){
        terms[field.name]=field.value===""?null:field.valueAsNumber;
        delete data[field.name];
      }
      if(Object.values(terms).some(v=>v!==null))data.pickerTerms=terms;
    }
    const result=await api(data);
    if(complete){
      // Keep the open trade and its unsubmitted fields in place.
      let fresh;
      try{fresh=await api();}catch{}
      $("dialog").close();
      complete(data,result,fresh);
      return;
    }
    if(data.op!=="item_profile")$("dialog").close();
    const next={party:"parties",sku:"products",hold:"holds",reserve:"orders",return:"stock"}[data.op];
    let registration=null;
    if(next==="products"&&!inFinance()){
      const prior=tabs.get("products");
      const origin=prior?{...prior,registrationOrigin:null,filters:{...prior.filters}}:null;
      go("products",data.code.trim().toUpperCase(),"allMoves","exact");
      registration=view();
      Object.assign(registration,{warehouse:data.warehouse.trim(),id:result.stock||null,registrationOrigin:origin});
    }else if(next && !inFinance()) go(next,data.code||data.line||"");
    if(data.op==="hold") view().id=null;
    if(data.op==="return") view().id=data.stock;
    const action=data.skuMode==="copy"?"품목 복사":data.skuMode==="warehouse"?"창고 추가":data.op==="transfer"?"창고 이동":operations[data.op];
    const refreshed=await refresh(result.duplicate?"이미 처리한 요청입니다.":action+" 완료");
    if(refreshed&&registration&&view()===registration&&!document.querySelector("dialog[open]")&&
       selected?.code===data.code.trim().toUpperCase()&&selected.warehouse===data.warehouse.trim())focusProductRow();
    if(data.op==="item_profile"){
      $("dialog").close();
      if(refreshed&&profileRow&&active==="products"&&!document.querySelector("dialog[open]")){
        // A shared alias or category edit can remove every warehouse of this SKU from the results.
        const retained=selected?.id===profileRow.id;
        if(!retained)$("notice").textContent+=" · 현재 조회 목록에서 제외됨 · "+profileRow.code+" / "+profileRow.warehouse;
        focusProductRow(retained);
      }
    }
  }catch(err){
    $("error").textContent=err.message;
    if(data.op==="return"&&err.returnRejected){
      $("error").textContent="반품 입고가 저장되지 않았습니다. "+err.message;
      retryReturn.disabled=false;
      await recheckOrderReturn(data);
    }else if(data.op==="item_profile"&&err.message==="다른 사용자가 품목 기본정보를 변경했습니다. 다시 조회하세요."){
      try{await compareProfileRevision(data);}
      catch(readError){$("error").textContent=err.message+" "+readError.message;}
    }else if(data.copyRecipeVersion&&err.message==="세트 구성이 변경되었습니다. 다시 조회하세요."){
      try{await compareCopyRecipe(data);}
      catch(readError){$("error").textContent=err.message+" "+readError.message;}
    }
  }
  finally{
    $("dismiss").disabled=false;
    if(retryReturn)retryReturn.disabled=false;
    $("save").disabled=!!retryReturn&&!(Number($("entry").elements.qty.max)>0);
  }
};
$("dialog").oncancel=e=>{if($("dismiss").disabled)e.preventDefault();};
$("dismiss").onclick=()=>$("dialog").close();
$("home").onclick=()=>{
  if(window.opener&&!window.opener.closed){window.opener.focus();window.close();}
  else location.assign(location.search.includes("mobile=1")?"/?layout=mobile":"/");
};
async function reloadProductList(row){
  if(refreshing||!db)return;
  // Keyboard focus can be on a different product from the detail pane.
  // Select before fetching, including when the snapshot is unchanged.
  if(row&&records[Number(row.dataset.row)]!==selected)row.click();
  const listView=view(),id=listView.id,origin=document.activeElement;
  const current=()=>active==="products"&&view()===listView&&listView.id===id&&
    document.activeElement===origin&&!document.querySelector("dialog[open]");
  if(!await refresh("","snapshot",current)||active!=="products"||view()!==listView)return;
  if(id!=null&&listView.id!==id){
    $("notice").textContent="새로 조회한 목록에 선택했던 품목이 없습니다. 조회 조건과 창고를 확인하세요.";
    return;
  }
  if(row&&document.activeElement===document.body&&!document.querySelector("dialog[open]")){
    const target=$("list").querySelector(mobile.matches?".cards [data-row].active":"tr[data-row].selected");
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:"nearest",inline:"nearest"});
  }
}
$("reload").onclick=()=>active==="products"?reloadProductList():refresh();
$("list").onscroll=()=>{if(view()&&!inFinance())view().scroll=$("list").scrollTop;};
bindSearchInput($("search"),e=>{
  if(!view())return;
  view().exactStock=null;
  if(active!=="moves"||!$("movePartner"))view().moveParty="";
  view().query=e.target.value;
  view().scroll=0;
  drawFilteredList();
});
function filterWarehouse(w){
  if(!view())return;
  if(active==="parties"||inFinance()||active==="journal")go("stock");
  view().exactStock=null;
  view().warehouse=w;view().scroll=0;if(db)drawFilteredList();
}
$("warehouse").onchange=e=>filterWarehouse(e.target.value);
function productMenuEvent(event){
  if(active!=="products"||event.defaultPrevented)return;
  const row=event.target.closest("[data-row]");
  if(!row)return;
  if(event.type==="keydown"&&(event.target!==row||!(event.key==="ContextMenu"||event.key==="F10"&&event.shiftKey)))return;
  event.preventDefault();
  showProductActions(row);
}
$("list").addEventListener("contextmenu",productMenuEvent);
$("list").addEventListener("keydown",productMenuEvent);
document.addEventListener("click",e=>{
  const el=e.target.closest("button,[data-row]");
  if(!el)return;
  const d=el.dataset;
  if(el.hasAttribute("data-book-favorites")&&db.finance)return openBookFavorites(db,navigate);
  if(d.partyInfo&&db.finance)return partyInfo(db,api,d.partyInfo,refresh);
  if(d.partyBook&&active==="parties"&&db.finance&&selected?.id===d.id){
    const party=selected;
    navigate("ledger","scope",party.id);
    if(d.partyBook==="print")ledger.open("printLedger");
    else if(party.trade_side)ledger.open("privateItems",null,{scope:party.id,side:party.trade_side});
    return;
  }
  if(d.moveMenu!==undefined)return showMovementActions();
  if(active==="products"&&d.productClear!==undefined){
    Object.assign(view(),{query:"",filters:{},scroll:0});
    drawFilteredList();
    $("commands").querySelector("[data-product-clear]")?.focus({preventScroll:true});
    return;
  }
  if(d.resetList!==undefined){
    if(active==="products")resetProductLayout();
    view().hasStock=false;go(active,"");return;
  }
  if(active==="products"&&["itemType","category"].includes(d.productFilter)){
    const select=$(d.productFilter==="itemType"?"productType":"productCategory");
    select.value=d.value;
    select.dispatchEvent(new Event("change"));
    return;
  }
  if(d.tab)go(d.tab);
    if(d.itemReport!==undefined&&active==="moves"&&db.finance){
      const v=view();
      const code=stockById.get(v.exactStock)?.code;
      const products=code?db.finance.products.filter(p=>p.code===code):[];
      itemReport(db,{movement:true,from:v.from,to:v.to,daily:v.period==="0"||v.period==="1",
        sku:v.exactStock?(products.length===1?products[0].id:"choose"):"",
        party:v.moveParty||""});
      return;
    }
  if(d.aliasBook&&db.finance&&active==="products"&&selected){
    const [side,scope]=d.aliasBook.split("/");
    const code=selected.code;
    go("ledger");
    ledger.open("privateItems",null,{side,scope,code});
    return;
  }
  if(d.slipFind!==undefined&&db.finance){
    openSlipLookup();
    return;
  }
  if(d.creditSale&&d.recovery&&active==="orders"&&selected&&db.permissions.includes("erp_finance_write")){
    const candidate=orderVouchers(db,selected)?.find(p=>p.move.action_id===d.recovery);
    const sale=candidate?.recover.find(e=>e.id===d.creditSale);
    if(!sale)return;
    go("ledger");
    ledger.focusEntry(sale.id);
    ledger.open("credit",null,null,sale,d.recovery);
    return;
  }
  if(d.ship||d.bill){
    const shipment=d.ship&&active==="orders"&&selected&&orderVouchers(db,selected)
      ?.find(row=>row.move.action_id===d.ship&&row.status==="sale");
    if(d.ship&&(!shipment||!db.permissions.includes("erp_finance_write")))return;
    go("ledger");
    if(d.ship)ledger.open("add",shipment.move);
    else ledger.focusEntry(d.bill);
    return;
  }
  if(d.report==="stock"&&db.permissions.includes("erp_view"))stockReport(db);
  if(d.report==="scheduled")openReports(db,api,escapeHTML);
  if(d.opening&&stockView()&&selected?.id===d.opening)return openingDialog(db,api,d.opening,refresh,escapeHTML);
  if(d.importOrders!==undefined&&active==="orders"&&can("reserve"))orderImport(db,view().warehouse,refresh);
  if(d.orderSlip!==undefined&&active==="orders"&&selected)return orderSlip(selected);
  if(d.orderHistory!==undefined&&active==="orders"&&selected)return orderHistory(selected);
  if(d.copyOrder!==undefined&&active==="orders"&&selected&&can("reserve")){
    return copyOrder(db,selected,api,refresh,line=>{
      go("orders",line);
      view().id=db.orders.find(o=>o.line_ref===line)?.id;
      draw();
    });
  }
  if(d.fulfilComponents!==undefined&&active==="orders"&&selected?.component_id)
    return componentFulfilment(db,selected,api,async message=>await refresh(message)?db:null,id=>{go("ledger");ledger.focusEntry(id);},setParentVouchers);
  if(d.retryHolds!==undefined)return refresh();
  if(d.signal!==undefined){
    const filter=view().signal===d.signal?"":d.signal;
    go(filter?["soon","recent"].includes(filter)?"holds":"stock":active,"");
    view().signal=filter;
    draw();
  }
  if(d.close){
    tabs.delete(d.close);
    go(active===d.close?[...tabs.keys()].at(-1):active);
  }
  if(d.wh!==undefined)filterWarehouse(d.wh);
  if(d.row!==undefined){
    selected=records[Number(d.row)];view().id=keyOf(selected);
    $("list").querySelectorAll("[data-row]").forEach(a=>a.classList.toggle(a.tagName==="TR"?"selected":"active",a.dataset.row===d.row));
    $("detail").innerHTML=detail(selected);
    if(mobile.matches)$("detail").scrollIntoView({block:"nearest"});
  }
  if(d.jump==="moves"&&stockView()){
    const s=item(selected);
    go("moves",s.code);
    view().exactStock=s.id;view().warehouse=s.warehouse;draw();
  }else if((d.jump==="holds"&&stockView())||(d.jump==="stock"&&["holds","moves"].includes(active))||
      (d.jump==="transferTarget"&&active==="moves")){
    const s=d.jump==="transferTarget"?transferDestination(selected):item(selected);
    if(!s)return;
    const tab=d.jump==="holds"?"holds":"stock";
    const target=tab==="stock"?s.id:db.holds?.find(h=>h.stock_id===s.id&&["pending","approved"].includes(h.status))?.id;
    go(tab,s.code);
    Object.assign(view(),{exactStock:s.id,warehouse:s.warehouse,id:target});
    drawFilteredList();
  }else if(d.jump&&active==="parties"){
    const party=selected;
    go(d.jump,party.name);view().moveParty=party.id;draw();
  }else if(d.jump)go(d.jump,item(selected).code);
  if(d.skuMode)return openEntry("sku",d.skuMode);
  if("components" in d&&stockView()&&selected)return componentPreview(db,selected,api,refresh);
  if("rankPreview" in d&&db.finance&&active==="products"&&selected)return rankPreview(selected,profileOf(selected).purchase_price,8,null,db.finance.gradeSettings);
  if(d.op)openEntry(d.op);
});
document.addEventListener("keydown",e=>{
  // A child control or the Korean IME owns these keystrokes.
  if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.getModifierState?.("AltGraph")||
      document.querySelector("dialog[open]"))return;
  if(active==="products"&&e.key==="F5"&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&!e.metaKey){
    e.preventDefault();
    if(!e.repeat)reloadProductList(e.target.closest("#list [data-row]"));
    return;
  }
  if(active==="products"&&e.ctrlKey&&e.altKey&&!e.shiftKey&&!e.metaKey&&
      (e.code==="KeyS"||e.key==="s"||e.key==="S")&&$("reportFilter")&&
      !e.target.closest("input,textarea,[contenteditable]")){
    e.preventDefault();
    if(e.repeat)return;
    const filter=$("reportFilter");
    filter.value=filter.value===""?"included":"";
    filter.dispatchEvent(new Event("change",{bubbles:true}));
    return;
  }
  if(active==="journal"){
    const editing=!!e.target.closest("input:not([type=checkbox]),textarea,select,[contenteditable]");
    const plain=!e.shiftKey&&!e.altKey&&!e.metaKey&&!editing;
    const action=journalActionKey(e,editing);
    if(action&&$(action)){
      e.preventDefault();
      if(action==="daySearch")$(action).focus();
      else if(action==="dayList")($(action).querySelector("tr.selected")||$("daySearch")).focus();
      else $(action).click();
      return;
    }
    // Only an explicit F6 should expose the accounting preview in trade view.
    if(plain&&!e.ctrlKey&&e.key==="F6"&&$("dayCheckJournal")){
      e.preventDefault();
      if(e.repeat)return;
      e.target.closest("#dayList tr[data-day]")?.click();
      $("dayCheckJournal")?.click();
      return;
    }
    if(plain&&!e.ctrlKey&&(e.key==="F5"||e.key==="Insert")&&$("dayList")&&matchMedia("(min-width:761px)").matches){
      const toTree=e.key==="F5"&&e.target.closest("#dayList");
      e.preventDefault();
      if(e.repeat)return;
      if(toTree)focusJournalTree(db,navigate);
      else ($("dayList").querySelector("tr.selected")||$("daySearch")).focus();
      return;
    }
    if(plain&&e.ctrlKey){
      const action=e.code==="KeyG"?$("dayChart"):e.key==="Backspace"?$("dayArrange"):null;
      if(action){
        e.preventDefault();
        if(!e.repeat)action.click();
        return;
      }
    }
    return;
  }
  if((active==="products"&&e.key==="F8")||(stockView()&&e.key==="F2")){
    if(e.altKey||e.metaKey||e.ctrlKey||e.shiftKey)return;
    e.preventDefault();
    if(e.repeat)return;
    const row=e.target.closest("#list [data-row]");
    if(row&&row!==e.target)return;
    if(row&&records[Number(row.dataset.row)]!==selected)row.click();
    if(e.key==="F8"){
      document.querySelector("#detail [data-slip-find],#detail [data-jump=moves]")?.click();
      return;
    }
  }
  if(active==="products"&&!e.isComposing&&!e.altKey&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&
      matchMedia("(min-width:761px)").matches){
    const row=e.target.closest("#list tbody tr[data-row]");
    let target;
    if(e.key==="ArrowDown"&&(e.target===$("search")||e.target.matches("#commands [data-reset-list],#commands [data-product-clear]"))){
      target=$("list").querySelector("tbody tr.selected")||$("list").querySelector("tbody tr[data-row]");
    }else if(row&&e.target===row){
      if(e.key==="Tab")target=$("search");
      if(e.key==="ArrowDown")target=row.nextElementSibling;
      if(e.key==="ArrowUp")target=row.previousElementSibling||$("search");
    }
    if(target){e.preventDefault();target.focus();return;}
  }
  if(inFinance()){
    const action=ledgerEntryShortcut(e,!!e.target.closest("input,textarea,select,[contenteditable]"));
    if(action){
      const button=$("finance").querySelector('[data-fin="'+action+'"]');
      if(button){e.preventDefault();button.click();}
    }
    if(e.key==="F12"){e.preventDefault();($("finSearch")||$("finRetry"))?.focus();}
    return;
  }
  if(e.key==="Enter"&&e.target.matches("tr[data-row]"))e.target.click();
  if(e.key==="F12"){e.preventDefault();$("search").focus();}
  if(e.key==="F2"){
    e.preventDefault();
    (document.querySelector("#detail:not([hidden]) .primary")||document.querySelector("#commands .primary"))?.click();
  }
});
refresh();
function refreshVisible(){
  if(!document.hidden&&!document.querySelector("dialog[open]")&&!document.activeElement.closest("main input,main select"))refresh();
}
async function pollInventory(){
  const visible=()=>db&&!document.hidden&&(stockView()||active==="holds")&&!document.querySelector("dialog[open]");
  if(polling||refreshing||!visible())return;
  const current=version;
  polling=true;
  try{
    const result=await api({op:"stock_live",actor:db.actor});
    if(version!==current||!visible())return;
    if(result.actor!==db.actor||String(result.permissions)!==String(db.permissions)){location.reload();return;}
    if(db.holds===null||["stock","holds"].some(k=>JSON.stringify(result[k])!==JSON.stringify(db[k]))){
      await refresh();
    }else{
      lastStockCheck=result.asOf;
      updateTime(lastStockCheck);
    }
  }catch{
    if(version===current&&visible())updateTime(lastStockCheck=null);
  }finally{polling=false;}
}
setInterval(pollInventory,5000);
setInterval(refreshVisible,30000);
document.addEventListener("visibilitychange",refreshVisible);
