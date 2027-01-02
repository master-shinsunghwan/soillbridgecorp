// Desktop navigation and read-only journal over the existing ERP snapshot.
import {amountHTML,amountTone,highlightWon,bookingReviewAmount,entryAmountIssue} from "./amounts.js";
export {bookingReviewAmount};
import {openTrades} from "./bank.js";
import {downloadStockSheet as downloadSheet} from "./stock.js";
import {validClosingPeriods} from "./closing.js";
import {analyze,margins,rate} from "./profit.js";
const $ = id => document.getElementById(id);
const esc = value => String(value ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;")
  .replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const fmt = value => BigInt(value ?? 0).toLocaleString("ko-KR");
const dateKst = () => new Date(Date.now()+32400000).toISOString().slice(0,10);
const kinds = {sale:"매출",purchase:"매입",sale_return:"반입",purchase_return:"반출",
  sale_refund:"환불 출금",purchase_refund:"환불 입금",sale_credit:"매출 차감",purchase_credit:"매입 차감",
  receipt:"입금",payment:"출금",income:"입금",expense:"출금"};
// Keep the transaction type independent of money signs, status and translated labels.
export function tradeTone(kind){
  if(kind==="sale")return "sale";
  if(kind==="income"||kind==="receipt")return "income";
  if(kind==="sale_return")return "return";
  return "";
}

export function tradeAttribute(kind){
  const tone=tradeTone(kind);
  return tone?' data-trade-tone="'+tone+'"':"";
}

export function tradeLabel(kind,text){
  const attr=tradeAttribute(kind);
  return attr?"<span"+attr+">"+esc(text)+"</span>":esc(text);
}

const accounts = {sale:"매출",purchase:"매입",sale_return:"매출",purchase_return:"매입",
  sale_refund:"반품 환불",purchase_refund:"반품 환불",sale_credit:"반품 이월",purchase_credit:"반품 이월",
  receipt:"외상매출",payment:"외상매입",income:"기타 입금",expense:"기타 출금"};
const route = (text,tab,action="") => `<button data-route="${tab}" data-task="${action}">${esc(text)}</button>`;

const numberedTrades=["expense","income","purchase","sale","sale_return","purchase_return"];
const tradePurpose={
  expense:"입출금 장부 · 기타 출금",income:"입출금 장부 · 기타 입금",
  payment:"미결 매입 전표 선택 · 지급",receipt:"미결 매출 전표 선택 · 수금",
  purchase:"매입처 거래 입력",sale:"매출처 거래 입력",
  sale_return:"매출 반품 · 원전표 선택",purchase_return:"매입 반품 · 원전표 선택"
};
export function tradeNumber(kind){
  return numberedTrades.indexOf(kind)+1;
}
function plainTradeKey(e,allowRepeat=false){
  return !e.defaultPrevented&&(allowRepeat||!e.repeat)&&!e.isComposing&&e.keyCode!==229&&
    !e.altKey&&!e.ctrlKey&&!e.shiftKey&&!e.metaKey&&!e.getModifierState?.("AltGraph");
}
export function discardedLookupKey(e){
  return e.code==="KeyF"&&!!e.ctrlKey&&!e.shiftKey&&!e.altKey&&!e.metaKey&&
    !e.repeat&&!e.defaultPrevented&&!e.isComposing&&e.keyCode!==229&&!e.getModifierState?.("AltGraph");
}

function bindDiscardedLookup(root){
  const button=root.querySelector('[data-route="ledger"][data-task="discarded"]');
  if(!button)return;
  button.title="휴지통 · 이 버튼에서 Ctrl+F로 폐기 초안 조회";
  button.setAttribute("aria-keyshortcuts","Control+F");
  button.setAttribute("aria-haspopup","dialog");
  button.onkeydown=e=>{
    if(!discardedLookupKey(e))return;
    e.preventDefault();
    button.click();
  };
}

export function journalActionKey(e,editing=false){
  if(!editing&&e.code==="KeyZ"&&e.ctrlKey&&e.altKey&&!e.shiftKey&&!e.metaKey&&!e.getModifierState?.("AltGraph")&&
      !e.defaultPrevented&&!e.repeat&&!e.isComposing&&e.keyCode!==229)return "dayCompare";
  if(!plainTradeKey(e))return;
  if(e.key==="F2")return "dayList";
  // Retain the existing search shortcut while typing in the journal's filters.
  if(editing)return e.key==="F12"?"daySearch":undefined;
  switch(e.key){
    case "F9":return "dayQuickTrade";
    case "F11":return "dayPick";
    case "F12":return "dayFindBook";
    case "/":return "daySearch";
  }
}
export function tradeNumberKey(e){
  if(!plainTradeKey(e))return;
  if(/^[1-6]$/.test(e.key))return numberedTrades[Number(e.key)-1];
}

export function journalOpenKey(e){
  return e.key==="Enter"&&plainTradeKey(e);
}

export function journalMenuKey(e){
  return !e.defaultPrevented&&!e.repeat&&!e.isComposing&&e.keyCode!==229&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&
    (e.key==="F10"&&!!e.shiftKey||e.key==="ContextMenu"&&!e.shiftKey);
}

export function journalDescriptionKey(e){
  return e.code==="KeyD"&&!!e.ctrlKey&&!!e.altKey&&!e.shiftKey&&!e.metaKey&&!e.getModifierState?.("AltGraph")&&
    !e.defaultPrevented&&!e.repeat&&!e.isComposing&&e.keyCode!==229;
}

export function ledgerSearchStep(e,count,selected){
  if(!count||!plainTradeKey(e))return;
  if(e.key==="ArrowDown")return 0;
  if(e.key==="ArrowUp")return count-1;
  if(e.key==="Enter")return Number.isInteger(selected)&&selected>=0&&selected<count?selected:0;
}

export function journalRowStep(e,index,count){
  if(!plainTradeKey(e)||!count)return;
  switch(e.key){
    case "Home":return 0;
    case "End":return count-1;
    case "ArrowUp":return Math.max(0,index-1);
    case "ArrowDown":return Math.min(count-1,index+1);
  }
}

// The journal's F5 path is temporary. Ordinary browser Tab navigation stays
// available when users enter the sidebar by mouse or keyboard on their own.
export function journalPanelStep(e,inSearch,changed){
  if(!plainTradeKey(e))return;
  if(e.key==="F5")return "list";
  if(e.key==="Tab")return inSearch?(changed?"find":"list"):"search";
}

export function focusJournalTree(db,navigate){
  const search=$("treeSearch"),initial=search.value;
  function visit(control){
    control.focus();
    if(document.activeElement!==control)return;
    const move=e=>{
      const step=journalPanelStep(e,control===search,search.value!==initial&&!!search.value.trim());
      if(!step||!$("dayList")||!matchMedia("(min-width:761px)").matches)return;
      e.preventDefault();
      e.stopPropagation();
      if(step==="search")visit(search);
      else if(step==="find")findAcrossBooks(db,navigate,search.value.trim());
      else ($("dayList").querySelector("tr.selected")||$("daySearch")).focus();
    };
    control.addEventListener("keydown",move);
    control.addEventListener("blur",()=>control.removeEventListener("keydown",move),{once:true});
  }
  visit($("tree").querySelector("button.active:not([hidden])")||search);
}

// Bind to just the visible trade buttons. Favorite slots and amount fields
// in the same dialog must keep all their numeric input.
export function bindTradeNumbers(buttons){
  const byKind=new Map();
  for(const button of buttons){
    const kind=button.dataset.quickKind||button.dataset.kind;
    // The same two keys pay a supplier or collect a receivable in the party ledger.
    const keyKind=kind==="payment"?"expense":kind==="receipt"?"income":kind;
    const number=tradeNumber(keyKind);
    if(!number)continue;
    byKind.set(keyKind,button);
    button.setAttribute("aria-keyshortcuts",String(number));
    const purpose=button.title||tradePurpose[kind]||kinds[kind];
    button.setAttribute("aria-description",purpose);
    button.title=purpose+" · 거래 버튼에 초점이 있을 때 "+number+"번";
    button.addEventListener("keydown",e=>{
      const target=byKind.get(tradeNumberKey(e));
      if(!target||target.disabled||target.hidden)return;
      e.preventDefault();
      e.stopPropagation();
      // Native dialogs return focus to the active opener, not the target of a synthetic click.
      target.focus();
      target.click();
    });
  }
}

export function menus(labels, navigate, refresh) {
  const groups = [
    ["기초관리",["거래처","parties"],["품목관리 대장","products"],["전용품목대장","ledger","privateItems"],["장부 추가","cash","book"]],
    ["회계관리",["입출내역 관리","journal"],["입출금 장부","cash"],["거래처 원장","ledger"],["폐기 초안 조회","ledger","discarded"],["통장 대조","cash","bank"]],
    ["재무보고",["미수·미지급","ledger","outstanding"],["매입·매출 분석","ledger","profit"]],
    ["회계보고",["정산 대조","ledger","compare"],["거래명세서 대장","ledger","register"],["거래명세서·안내장","ledger","documents"]],
    ["재고물류",["물류관리대장","moves","allMoves"],["품목관리 대장","products"],["재고관리","stock"],["창고관리","stock","warehouses"],["창고이동내역","moves","transfers"],["분실폐기장","moves","losses"],["업체별 홀딩","holds"],["주문·출고","orders"]],
    ["물류보고",["재고 수불부","moves","allMoves"],["창고별 보고서","stock","warehouseReport"],["전체 재고 보고","stock","report"],["정기 보고","stock","scheduled"]],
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
  $("treeReload").onclick=async event=>{
    const trigger=event.currentTarget,box=$("tree"),search=$("treeSearch");
    const mode=box.dataset.mode;
    if(!["journal","cash","ledger"].includes(mode)){
      search.value="";
      filterTree();
      return refresh();
    }
    // Only return focus while this refresh still owns the active panel.
    if(!await refresh()||box.dataset.mode!==mode||document.activeElement!==trigger)return;
    const active=box.querySelector("button.active:not([hidden])");
    if(active?.getClientRects().length){
      active.focus({preventScroll:true});
      active.scrollIntoView({block:"nearest"});
    }else search.focus();
  };
  bindSearchInput($("treeSearch"),filterTree);
  if(labels.ledger&&!$("treeFindBook")){
    const find=document.createElement("button");
    find.id="treeFindBook";
    find.type="button";
    find.title="장부 통합 찾기";
    find.textContent="찾기";
    find.hidden=true;
    $("treeSearch").after(find);
  }
}
function filterTree(){
  const q=$("treeSearch").value.trim().toLowerCase();
  for (const el of $("tree").querySelectorAll("button"))
    el.hidden=!!q&&!el.textContent.toLowerCase().includes(q)&&!el.dataset.match?.includes(q);
  for (const d of $("tree").querySelectorAll("details")){
    if(q) d.open=!!d.querySelector("button:not([hidden])");
  }
}

export const bookLabel=b=>b.profile?b.name+" · "+b.profile.book_no:b.name;

// Sort by the book itself, not by the transaction type or favorite slot in its label.
export function orderBookChoices(rows,order,names){
  if(order!=="asc"&&order!=="desc")return rows;
  const direction=order==="asc"?1:-1;
  return [...rows].sort(([a],[b])=>{
    const left=names.get(a),right=names.get(b);
    if(left==null||right==null)return Number(left==null)-Number(right==null);
    return direction*(left<right?-1:left>right?1:0);
  });
}

// F9 and regular cash slips use the same date limit, even when their
// Enter keys have different rules for reviewing the current selection.
export function cashPickerDate(field){
  const fields=field?.form?.elements;
  if(field?.name!=="book")return "";
  // Linked payments and refunds share the cash date check, sometimes without a kind selector.
  if(!["income","expense"].includes(fields?.kind?.value)&&!field.form?.querySelector?.("[data-cash-date]"))return "";
  return fields.date?.value||"";
}

export function cashOpeningHint(tradeDate,openingDate){
  const iso=/^\d{4}-\d{2}-\d{2}$/;
  return iso.test(tradeDate)&&iso.test(openingDate)&&tradeDate<openingDate?
    "거래일이 장부 기초일 "+openingDate+"보다 이릅니다.":"";
}

// Activity is newest first. Keep the latest posted balance per code, even on reversal rows.
export function lookupBalances(finance,type,parties=[],index){
  const balances=new Map();
  if(!finance)return balances;
  if(type!=="party")for(const book of finance.books){
    if(book.balance!=null)balances.set("cash:"+book.id,"장부 잔액 "+fmt(book.balance)+"원");
  }
  if(type==="cash"||index===null)return balances;
  const entries=index||new Map(finance.entries.map(e=>[e.id,e]));
  for(const row of finance.activity){
    const entry=entries.get(row.id);
    if(!entry)return balances;
    const key="ledger:"+entry.party_id;
    if(!entry.party_id||balances.has(key))continue;
    balances.set(key,row.ar_balance==null||row.ap_balance==null?"":
      "미수 "+fmt(row.ar_balance)+"원 · 미지급 "+fmt(row.ap_balance)+"원");
  }
  for(const party of parties){
    const key="ledger:"+party.id;
    if(!balances.has(key))balances.set(key,"미수 0원 · 미지급 0원");
  }
  return balances;
}

// Store references only. Resolve names, codes and availability from the
// signed-in user's current finance snapshot on each opening.
export function reportBookClass(book){
  const key=book?.profile?.report_class;
  return key==="cash"||key==="deposit"?key:"unclassified";
}

export function favoriteBooks(db){
  const targets=new Map();
  if(!db.finance)return targets;
  for(const b of db.finance.books){
    targets.set("cash:"+b.id,{tab:"cash",id:b.id,type:"입출금",label:bookLabel(b),bookNo:b.profile?.book_no});
  }
  for(const p of db.parties){
    const type=p.trade_side==="purchase"?"매입처":p.trade_side==="sale"?"매출처":"기존 거래처";
    targets.set("ledger:"+p.id,{tab:"ledger",id:p.id,type,code:p.code,label:p.name+" · "+p.code});
  }
  return targets;
}

export function matchingFavoriteBooks(targets,kind,query){
  const match=bookPickerMatcher(query,"contains",id=>targets.get(id)?.code,id=>targets.get(id)?.bookNo);
  return Array.from(targets).filter(([id,t])=>(!kind||kind===t.type)&&match([t.type,t.label],id));
}

export function bookSlots(raw){
  let ids;
  try{ids=JSON.parse(raw);}catch{}
  return Array.from({length:10},(_,i)=>{
    const id=Array.isArray(ids)&&ids[i];
    return typeof id==="string"&&/^(cash|ledger):[a-zA-Z0-9_-]{1,80}$/.test(id)?id:"";
  });
}

// Only the current transaction's selector can grant access to a bookmarked ID.
export function bookSlotOptions(options,raw,cash){
  const prefix=cash?"cash:":"ledger:";
  const remaining=new Map(options.map(([id,label])=>[prefix+id,[id,label]]));
  const found=[];
  bookSlots(raw).forEach((key,i)=>{
    const row=remaining.get(key);
    if(!row)return;
    remaining.delete(key);
    found.push([row[0],String(i+1).padStart(2,"0")+" · "+row[1]]);
  });
  return found;
}

// A shortcut can be edited from another ERP window while this picker is open.
// Keep keyboard focus on the same book, never on its replacement in the slot.
export function favoriteRowChange(before,after,focusedId){
  const changed=before.length!==after.length||after.some(([id],i)=>before[i][0]!==id);
  if(!changed&&after.every(([,label],i)=>before[i][1]===label))return null;
  return {changed,focusIndex:after.findIndex(([id])=>id===focusedId)};
}

function visitBook(target,navigate,fromSlot=false){
  if(!target)return;
  $("treeSearch").value="";
  navigate(target.tab,"scope",target.id);
  if(fromSlot){
    const book=$("tree").querySelector("button.active[data-task=scope]:not([hidden])");
    if(book?.dataset.route===target.tab&&book.dataset.value===String(target.id)&&book.getClientRects().length){
      book.focus({preventScroll:true});
      book.scrollIntoView({block:"nearest"});
      return;
    }
  }
  $("finScope")?.focus();
}

function findAcrossBooks(db,navigate,query="",showChoices=false,current=null){
  const targets=favoriteBooks(db);
  const options=Array.from(targets,([key,t])=>[key,t.type+" · "+t.label]);
  // Match the primary ledger link on the selected voucher, never a label or a row number.
  const key=current?.party_id?"ledger:"+current.party_id:current?.book_id?"cash:"+current.book_id:"";
  const scope=targets.has(key)?key:"";
  findLedgerRow(options,scope,"books",db.actor,id=>visitBook(targets.get(id),navigate),db,null,null,
    {initialQuery:query,showChoices,reviewCurrent:!!scope});
}

export function openBookFavorites(db,navigate){
  if(!db.finance||db.actor==null||document.querySelector("dialog[open]"))return;
  const key="erp.bookmarks.v1."+db.actor,targets=favoriteBooks(db);
  const modal=document.createElement("dialog");
  modal.id="bookFavorites";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-label","장부 즐겨찾기");
  modal.innerHTML=`<h2>장부 즐겨찾기</h2>
    <div data-board>
      <p>장부를 누르면 바로 열립니다. 변경은 편집 또는 오른쪽 클릭으로 할 수 있습니다.</p>
      <div class="bookSlots"></div>
      <div class="buttons"><small>이 브라우저의 내 계정에만 저장</small>
        <button data-search-books>장부 통합 찾기</button><button data-close>닫기</button>
        <button data-edit aria-pressed="false">편집</button></div>
    </div>
    <div data-editor hidden>
      <div class="pickerFields">
        <label>장부 구분<select name="kind"><option value="">전체</option><option>매입처</option><option>매출처</option><option>입출금</option><option>기존 거래처</option></select></label>
        <label>장부명 · 코드 · 번호<input type="search" name="query" autocomplete="off" placeholder="장부번호:101 또는 거래처코드:S1" title="공백으로 구분 · 장부번호:101 또는 거래처코드:S1로 정확히 찾기 · 거래처코드는 대소문자 구분" aria-keyshortcuts="ArrowDown Enter"></label>
      </div>
      <p data-preview></p><div class="pickerList"></div>
      <div class="buttons"><button data-empty>지정 해제</button><button data-cancel>취소</button>
        <button data-save class="primary">저장</button></div>
    </div><p role="status" hidden></p>`;
  const get=selector=>modal.querySelector(selector);
  const board=get("[data-board]"),editor=get("[data-editor]"),grid=get(".bookSlots"),list=get(".pickerList");
  const status=get("[role=status]"),kind=get("select"),query=get("input"),edit=get("[data-edit]");
  let slots=Array(10).fill(""),index=0,chosen="",editing=false;
  const notice=message=>{status.hidden=!message;status.textContent=message;};
  function draw(){
    edit.textContent=editing?"편집 마침":"편집";
    edit.setAttribute("aria-pressed",String(editing));
    grid.innerHTML=slots.map((id,i)=>{
      const target=targets.get(id);
      const label=target?.label||(id?"다시 지정":"미지정");
      return `<button data-slot="${i}" title="${esc(label)}">
        <small>${String(i+1).padStart(2,"0")}　${editing?"변경 · ":""}${target?.type||"장부"}</small>
        <span>${esc(label)}</span></button>`;
    }).join("");
  }
  function selection(){
    const t=targets.get(chosen);
    get("[data-preview]").textContent=(index+1)+"번　"+(t?t.type+" · "+t.label:chosen?"다시 지정":"미지정");
    get("[data-save]").disabled=chosen===slots[index]||!!(chosen&&!t);
    get("[data-empty]").disabled=!chosen;
    for(const b of list.querySelectorAll("button"))b.setAttribute("aria-pressed",String(b.dataset.book===chosen));
  }
  function options(){
    const visible=matchingFavoriteBooks(targets,kind.value,query.value);
    // A filtered-out pending choice must not replace the saved slot.
    if(!visible.some(([id])=>id===chosen))chosen=slots[index];
    const matches=[];
    for(const [id,t] of visible){
      matches.push(`<button data-book="${esc(id)}"><span>${esc(t.label)}</span><small>${t.type}</small></button>`);
    }
    list.innerHTML=matches.join("")||'<div class="empty">일치하는 장부가 없습니다.</div>';
    list.scrollTop=0;
    selection();
  }
  function change(i){
    index=i;
    chosen=slots[i];
    board.hidden=true;
    editor.hidden=false;
    query.value=kind.value="";
    notice("");
    options();
    query.focus();
  }
  function back(message=""){
    editor.hidden=true;
    board.hidden=false;
    editing=false;
    draw();
    notice(message);
    grid.children[index].focus();
  }
  function activate(event){
    const button=event.target.closest("button[data-slot]");
    if(!button)return;
    event.preventDefault();
    const i=Number(button.dataset.slot),target=targets.get(slots[i]);
    if(!target||editing||event.type==="contextmenu")return change(i);
    modal.close();
    visitBook(target,navigate,true);
  }
  grid.onclick=grid.oncontextmenu=activate;
  get("[data-search-books]").onclick=()=>{modal.close();findAcrossBooks(db,navigate);};
  edit.onclick=()=>{editing=!editing;draw();notice("");};
  get("[data-close]").onclick=()=>modal.close();
  kind.onchange=options;
  bindSearchInput(query,options);
  bindLookupSteps(query,list,"button[data-book]",()=>editor.hidden);
  editor.addEventListener("keydown",e=>{
    if(editor.hidden||e.isComposing||e.keyCode===229)return;
    if(e.target===query&&e.key==="Escape"&&plainTradeKey(e)){
      e.preventDefault();
      e.stopPropagation();
      back();
      return;
    }
    if(e.key!=="Enter")return;
    if(e.target!==query&&!list.contains(e.target))return;
    if(!plainTradeKey(e)){e.preventDefault();return;}
    if(e.target===query){
      e.preventDefault();
      list.querySelector("button[data-book]")?.focus();
    }
  });
  list.onclick=e=>{
    const button=e.target.closest("button[data-book]");
    if(button){chosen=button.dataset.book;selection();}
  };
  get("[data-empty]").onclick=()=>{chosen="";selection();};
  get("[data-cancel]").onclick=()=>back();
  get("[data-save]").onclick=()=>{
    if(chosen&&!targets.has(chosen))return;
    try{
      const latest=bookSlots(localStorage.getItem(key));
      if(latest[index]!==slots[index]){
        slots=latest;
        return back("다른 창에서 이 칸을 변경했습니다. 최신 내용을 확인하세요.");
      }
      latest[index]=chosen;
      localStorage.setItem(key,JSON.stringify(latest));
      slots=latest;
    }catch{notice("브라우저 저장소를 사용할 수 없어 저장하지 못했습니다.");return;}
    back((index+1)+"번 장부 지정을 "+(chosen?"저장":"해제")+"했습니다.");
  };
  modal.oncancel=e=>{if(!editor.hidden){e.preventDefault();back();}};
  modal.onclose=()=>modal.remove();
  try{slots=bookSlots(localStorage.getItem(key));}catch{notice("브라우저 저장소를 읽지 못했습니다.");}
  document.body.append(modal);
  draw();
  modal.showModal();
}

// A kit is defined per warehouse, independently of the item's registered type.
export function productTypeMatch(type,registered,recipes,stockId){
  if(type==="kit")return !!recipes?.[stockId]?.parts?.length;
  return !type||type===(registered||"none");
}

function productTypeTree(data,v,types){
  const closed=new Set([...$("tree").querySelectorAll("details[data-product-group]:not([open])")].map(d=>d.dataset.productGroup));
  const group=(field,title,options)=>
    `<details data-product-group="${field}" ${closed.has(field)?"":"open"}><summary>${title}</summary>`+options.map(([id,name])=>{
      const active=(v[field]||"")===id;
      return `<button data-product-filter="${field}" data-value="${esc(id)}" class="${active?"active":""}" aria-pressed="${active}" title="${esc(name)}">${esc(name)}</button>`;
    }).join("")+"</details>";
  return group("itemType","품목구분별",[["","전체 구분"],["none","미지정"],...types.map(t=>[t,t]),["kit","세트 · 구성 등록"]])+
    group("category","품목분류별",[["","전체 분류"],["none","미분류"],
      ...(data.itemCategories?.rows||[]).map(c=>[String(c.code),c.name])]);
}

const moveLabels=[["name","코드 + 품목명"],["alias","코드 + 품목별칭"],["brand","코드 + 브랜드명"],["only","품목명만"]];
const moveLabelSelect='<select data-move-label aria-label="물류내역 품목 표시">'+
  moveLabels.map(([key,label])=>`<option value="${key}">${label}</option>`).join("")+"</select>";

// Display names are never lookup keys. Retain a warehouse on every row and
// disambiguate homonyms in the same warehouse even in the compact view.
export function movementItemRows(data,mode){
  const profiles=new Map((data.itemProfiles||[]).map(p=>[p.code,p]));
  const names=new Set(),duplicates=new Set();
  const key=s=>s.name+"\0"+s.warehouse;
  if(mode==="only")for(const s of data.stock){
    if(names.has(key(s)))duplicates.add(key(s));
    names.add(key(s));
  }
  return data.stock.map(s=>{
    const p=profiles.get(s.code),alias=p?.alias?.trim(),brand=p?.brand?.trim();
    const value=(mode==="alias"?alias:mode==="brand"?brand:"")||s.name;
    const label=mode==="only"&&!duplicates.has(key(s))?value:s.code+" · "+value;
    const title=s.code+" · "+s.name+" · "+s.warehouse;
    return {id:s.id,text:label+" · "+s.warehouse,title,
      search:[title,alias,brand].filter(Boolean).join(" ").toLowerCase()};
  });
}

function bindMovementItems(box,data,v){
  const select=box.querySelector("[data-move-label]");
  select.value=v.moveLabel||"name";
  const render=()=>{
    box.querySelector("[data-move-rows]").innerHTML=movementItemRows(data,select.value).map(row=>
      `<button data-route="moves" data-task="moveSku" data-value="${esc(row.id)}" data-match="${esc(row.search)}"
        title="${esc(row.title)}" ${v.exactStock===row.id?'class="active" aria-current="true"':""}>${esc(row.text)}</button>`
    ).join("")||"<small>등록된 품목 없음</small>";
  };
  render();
  select.onchange=()=>{v.moveLabel=select.value;render();filterTree();};
}

export function movementItemsDialog(data,v,navigate){
  const modal=document.createElement("dialog");
  modal.id="movementItems";
  modal.setAttribute("aria-labelledby","movementItemsTitle");
  modal.innerHTML='<h2 id="movementItemsTitle">품목별 물류내역</h2>'+
    '<input type="search" placeholder="코드 · 품목명 · 품목별칭 · 브랜드 · 창고" aria-label="물류 품목 검색">'+
    moveLabelSelect+'<div data-move-rows></div>'+
    '<div class="buttons"><button data-all>전체 품목</button><button data-close-items>닫기</button></div>';
  const search=modal.querySelector("input"),select=modal.querySelector("select"),list=modal.querySelector("[data-move-rows]");
  select.value=v.moveLabel||"name";
  let rows=movementItemRows(data,select.value);
  function render(){
    const q=search.value.trim().toLowerCase();
    list.innerHTML=rows.filter(r=>r.search.includes(q)||r.text.toLowerCase().includes(q)).map(row=>
      `<button data-pick="${esc(row.id)}" title="${esc(row.title)}" ${row.id===v.exactStock?'aria-current="true"':""}>${esc(row.text)}</button>`
    ).join("")||"<p>일치하는 품목이 없습니다.</p>";
    list.scrollTop=0;
    if(modal.open)revealCurrent();
  }
  function revealCurrent(){
    if(search.value.trim())return;
    const current=list.querySelector("[aria-current]");
    if(!current)return;
    const offset=current.getBoundingClientRect().top-list.getBoundingClientRect().top-list.clientTop;
    list.scrollTop+=offset-Math.max(0,(list.clientHeight-current.offsetHeight)/2);
  }
  function pick(id){
    v.moveLabel=select.value;
    modal.close();
    navigate("moves","moveSku",id);
    $("moveItemOpen")?.focus({preventScroll:true});
  }
  list.onclick=e=>{
    const button=e.target.closest("[data-pick]");
    if(button)pick(button.dataset.pick);
  };
  select.onchange=()=>{rows=movementItemRows(data,select.value);render();};
  bindSearchInput(search,render);
  bindLookupSteps(search,list,"[data-pick]",()=>false);
  modal.addEventListener("keydown",e=>{
    if(e.isComposing||e.keyCode===229||e.repeat)return;
    if(e.key==="Escape"){
      e.preventDefault();
      modal.close();
      return;
    }
    if(e.target!==search||e.key!=="Enter")return;
    e.preventDefault();
    render();
    const hits=list.querySelectorAll("button");
    if(hits.length===1)pick(hits[0].dataset.pick);
    else{
      const current=search.value.trim()?null:list.querySelector("[aria-current]");
      (current||hits[0])?.focus();
    }
  });
  modal.querySelector("[data-all]").onclick=()=>pick("");
  modal.querySelector("[data-close-items]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  render();
  document.body.append(modal);
  modal.showModal();
  search.focus();
  revealCurrent();
}

export function tree(data,mode,v,labels,warehouses,types=[],navigate){
  const box=$("tree");
  if(box.dataset.mode!==mode)$("treeSearch").value="";
  box.dataset.mode=mode;
  const finance=["journal","cash","ledger"].includes(mode);
  const search=$("treeSearch");
  search.placeholder=finance?"장부명 · 코드":"목록 검색";
  search.title=finance?"장부명이나 코드를 입력하고 Enter로 찾기":"목록 검색";
  const find=$("treeFindBook");
  if(find){
    find.hidden=!finance;
    // An explicit lookup opens the list even when the filter leaves just one book.
    find.onclick=finance?()=>findAcrossBooks(data,navigate,search.value.trim(),true):null;
  }
  search.onkeydown=finance&&navigate?e=>{
    if(e.key!=="Enter"||e.repeat||e.isComposing||e.keyCode===229)return;
    e.preventDefault();
    const query=search.value.trim();
    if(!query){
      (box.querySelector("button.active:not([hidden])")||box.querySelector("button:not([hidden])"))?.focus();
      return;
    }
    findAcrossBooks(data,navigate,query);
  }:null;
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
    box.innerHTML=(labels.journal?dates("journal"):"")+branch("입출금 장부","cash",data.finance.books.map(b=>[b.id,bookLabel(b)]))+
      branch("거래처 원장","ledger",data.parties.map(p=>[p.id,
        (p.trade_side==="sale"?"매출처":p.trade_side==="purchase"?"매입처":"기존")+" · "+p.name+" · "+p.code]))+
      route("미확정 초안","ledger","drafts")+route("휴지통 · 폐기 초안 조회","ledger","discarded")+
      route("통장 대조","cash","bank")+route("정산 대조","ledger","compare");
    bindDiscardedLookup(box);
  }else{
    const itemBranch=mode==="moves"&&!v.losses&&!v.transfers;
    const movementBranch=(title,task,options)=>`<details><summary>${title}</summary>`+
      options.map(([key,label])=>`<button data-route="moves" data-task="${task}" data-value="${esc(key)}">${esc(label)}</button>`).join("")+
      (options.length?"":"<small>최근 수불내역 없음</small>")+"</details>";
    const parties=new Map(data.moves.filter(m=>m.party_id).map(m=>[m.party_id,m.party+" · "+m.party_code]));
    box.innerHTML=(mode==="products"?productTypeTree(data,v,types):"")+(labels.moves?dates("moves")+
      (itemBranch?`<details ${v.exactStock?"open":""}><summary>품목별 물류내역</summary>`+
        moveLabelSelect+'<div data-move-rows></div></details>':
      movementBranch("품목별 물류내역","moveSku",data.stock.map(s=>[s.id,s.code+" · "+s.name+" · "+s.warehouse])))+
      movementBranch("거래처별 물류내역","moveParty",[...parties])+
      '<button data-route="moves" data-task="losses">분실폐기장</button>':"")+
      [["products","품목관리 대장"],["stock","재고관리"],["holds","업체별 홀딩"],["orders","주문·출고"]]
      .filter(([tab])=>labels[tab]).map(([tab,title])=>`<button data-route="${tab}" class="${tab===mode?"active":""}">${title}</button>`).join("")+
      (labels.stock?"<h3>창고별 조회</h3>"+["",...warehouses].map(w=>`<button data-wh="${esc(w)}" class="${v.warehouse===w?"active":""}">${esc(w||"전체 창고")}</button>`).join(""):"");
    if(itemBranch&&labels.moves)bindMovementItems(box,data,v);
  }
  filterTree();
}

export function matchesColumns(values, filters={}) {
  return Object.entries(filters).every(([i,q])=>!q||String(values[i]??"").toLowerCase().replaceAll(",","").includes(q.trim().toLowerCase().replaceAll(",","")));
}
// Keep the original column IDs for filters and printing, including when the
// detail view changes the number of price columns.
export const productLeadFields=new Map([
  ["code","품목코드"],["name","품목명"],["alias","품목별칭"],["brand","브랜드명"],["category","품목분류"]
]);
export function productColumnOrder(headers,key){
  const lead=headers.indexOf(productLeadFields.get(key));
  return lead<0?null:movementColumnOrder(headers.length,[lead]);
}

// Layout only affects the PC grid. Filters, row data and print use original column ids.
export function movementColumnOrder(count,saved=[]){
  const ids=Array.from({length:count},(_,i)=>i);
  const kept=saved.filter(id=>ids.includes(id));
  if(new Set(kept).size!==kept.length)return ids;
  return kept.concat(ids.filter(id=>!kept.includes(id)));
}
export function moveColumn(order,locks,from,to){
  const free=order.filter(id=>!locks.includes(id));
  const a=free.indexOf(from),b=free.indexOf(to);
  if(a<0||b<0||a===b)return order;
  free.splice(b,0,...free.splice(a,1));
  let i=0;
  return order.map(id=>locks.includes(id)?id:free[i++]);
}
export function bindMovementColumns(columns,headers,order,v,draw){
  const button=$("moveLayout");
  const locks=v.columnLocks;
  function apply(next,locked){
    v.columnOrder=next;
    v.columnLocks=locked;
    draw();
    $("moveLayout")?.focus({preventScroll:true});
  }
  function edit(id){
    const dialog=document.createElement("dialog");
    dialog.id="moveLayoutDialog";
    dialog.setAttribute("aria-labelledby","moveLayoutTitle");
    dialog.innerHTML='<h2 id="moveLayoutTitle">수불부 열 설정</h2>'+
      '<p>현재 탭의 PC 목록에 적용됩니다. 모바일과 인쇄는 기본 순서입니다.</p>'+
      '<select size="'+order.length+'" aria-label="열 순서"></select>'+
      '<div class="buttons"><button data-left>왼쪽으로</button><button data-right>오른쪽으로</button>'+
      '<label><input type="checkbox"> 이동 잠금</label></div>'+
      '<p>잠근 열은 다른 열을 옮길 때도 자리를 유지합니다.</p>'+
      '<div class="buttons"><button data-default>기본 순서·잠금 해제</button><button data-cancel>취소</button><button class="primary" data-apply>적용</button></div>';
    const list=dialog.querySelector("select"), lock=dialog.querySelector("input");
    const left=dialog.querySelector("[data-left]"), right=dialog.querySelector("[data-right]");
    let draft=order,locked=locks;
    function render(){
      list.replaceChildren(...draft.map((n,i)=>new Option(
        (i+1)+". "+headers[n].replace(/^>/,"")+(locked.includes(n)?"  · 잠금":""),String(n))));
      list.value=String(id);
      lock.checked=locked.includes(id);
      const free=draft.filter(n=>!locked.includes(n));
      const index=free.indexOf(id);
      for(const [arrow,step] of [[left,-1],[right,1]]){
        const target=free[index+step];
        arrow.disabled=index<0||target===undefined;
        arrow.onclick=()=>{draft=moveColumn(draft,locked,id,target);render();};
      }
    }
    list.onchange=()=>{id=Number(list.value);render();};
    lock.onchange=()=>{locked=lock.checked?[...locked,id]:locked.filter(n=>n!==id);render();};
    dialog.querySelector("[data-default]").onclick=()=>{draft=movementColumnOrder(headers.length);locked=[];render();};
    dialog.querySelector("[data-cancel]").onclick=()=>dialog.close();
    dialog.querySelector("[data-apply]").onclick=()=>{dialog.close();apply(draft,locked);};
    dialog.onclose=()=>dialog.remove();
    render();
    document.body.append(dialog);
    dialog.showModal();
    list.focus();
  }
  button.onclick=()=>edit(order[0]);
  let source=null;
  columns.forEach((heading,pos)=>{
    const id=order[pos];
    heading.draggable=!locks.includes(id);
    heading.classList.toggle("columnLocked",!heading.draggable);
    if(!heading.oncontextmenu){
      heading.title="오른쪽 버튼으로 열 설정";
      heading.oncontextmenu=event=>{event.preventDefault();edit(id);};
    }
    heading.title+=" · "+(heading.draggable?"끌어서 이동":"이동 잠금");
    if(!heading.draggable)return;
    heading.ondragstart=event=>{
      source=id;
      event.dataTransfer.effectAllowed="move";
      event.dataTransfer.setData("application/x-erp-movement-column",String(id));
    };
    heading.ondragover=event=>{if(source!==null&&source!==id)event.preventDefault();};
    heading.ondragend=()=>{source=null;};
    heading.ondrop=event=>{
      if(source===null)return;
      event.preventDefault();
      const next=moveColumn(order,locks,source,id);
      source=null;
      if(next!==order)apply(next,locks);
    };
  });
}
export function columnRow(headings, filters={}, order=null){
  return '<tr class="colSearch">'+headings.map((h,pos)=>{
    const i=order?.[pos]??pos;
    const title=esc(h.replace(/^>/,""));
    return `<th><input type="search" data-column="${i}" aria-label="${title} 검색" placeholder="${title} 검색" value="${esc(filters[i])}"></th>`;
  }).join("")+"</tr>";
}
// A shared list is rebound when tabs change. Ignore incomplete IME syllables:
// a transient empty result would otherwise discard the user's checked rows.
const searchHandlers=new WeakMap();
function applySearch(event){
  if(!event.isComposing)searchHandlers.get(event.currentTarget)(event);
}
// Skip checkboxes, table headings and secondary actions. The search field
// keeps its text editing keys and only Down enters the current result list.
export function bindLookupSteps(query,list,selector,busy){
  query.onkeydown=list.onkeydown=e=>{
    if(busy()||(e.target===query?e.key!=="ArrowDown":!e.target.matches(selector)))return;
    const buttons=Array.from(list.querySelectorAll(selector));
    const index=buttons.indexOf(e.target);
    const next=journalRowStep(e,index,buttons.length);
    if(next==null)return;
    e.preventDefault();
    if(index===0&&e.key==="ArrowUp")query.focus();
    else buttons[next].focus();
  };
}

export function bindSearchInput(target,handler){
  searchHandlers.set(target,handler);
  target.addEventListener("input",applySearch);
  target.addEventListener("compositionend",applySearch);
}
export function bindColumns(container,state,draw){
  bindSearchInput(container,e=>{
    if(e.target.dataset.column===undefined)return;
    const input=e.target, col=input.dataset.column;
    (state.filters??={})[col]=input.value;
    const pos=input.selectionStart, left=container.scrollLeft;
    state.scroll=0;
    draw();
    const next=container.querySelector(`[data-column="${col}"]`);
    next?.focus({preventScroll:true});
    next?.setSelectionRange(pos,pos);
    container.scrollLeft=left;
  });
}

export function setPeriod(state,period,today=dateKst()){
  Object.assign(state,{period,from:period==="2"?"":today,to:period==="2"?"":today,scroll:0,query:"",filters:{}});
}
// null means the party list must withhold balances, including apparent zeroes.
export function checkedPartyBalances(finance){
  if(!finance)return new Map();
  const index=journalEntryIndex(finance);
  return index?partyBalances(finance,index):null;
}

export function partyBalances(finance,index){
  const balances=new Map();
  if(!finance)return balances;
  const entries=index||new Map(finance.entries.map(e=>[e.id,e]));
  for(const a of finance.activity){
    const id=entries.get(a.id)?.party_id;
    if(!id)continue;
    const sum=balances.get(id)||{ar:0n,ap:0n};
    // Activity already includes the sign of returns, receipts and reversals.
    sum.ar+=BigInt(a.ar);
    sum.ap+=BigInt(a.ap);
    balances.set(id,sum);
  }
  return balances;
}
// Draft returns consume room on the original trade, never physical stock.
export function returnAllocations(entries){
  const byOriginal=new Map();
  let sources=entries instanceof Map?entries:null;
  for(const e of sources?.values()??entries){
    if(e.reversal_id||!e.target_id||!["draft","posted"].includes(e.state)||
        !["sale_return","purchase_return"].includes(e.kind))continue;
    const totals=byOriginal.get(e.target_id)||{quantity:0,pending:0,tax:0,pendingTax:0};
    // Keep the allocation reserved even when its order identity needs review.
    if(e.balju_order||e.balju_line){
      if(!sources&&Array.isArray(entries))sources=new Map(entries.map(row=>[row.id,row]));
      const original=sources?.get(e.target_id);
      if(original?.sku_id&&!linkedReturnLine(e,original))totals.orderWarning="반품 원주문 연결 확인 필요";
    }
    totals.quantity+=e.quantity;
    totals.tax+=e.tax;
    if(e.state==="draft"){
      totals.pending+=e.quantity;
      totals.pendingTax+=e.tax;
    }
    byOriginal.set(e.target_id,totals);
  }
  return byOriginal;
}

function chargeProgress(row,used,entries){
  if(!entries)return "";
  const label=returnCharge(row);
  const active=Array.from(entries.values()).filter(e=>e.target_id===row.id&&!e.reversal_id&&
    ["draft","posted"].includes(e.state)&&["sale_return","purchase_return"].includes(e.kind));
  const draft=active[0]?.state==="draft";
  const verified=label&&active.length===1&&ledgerReportCharge(active[0],entries)===label&&
    used.quantity===1&&used.tax===row.tax&&used.pending===(draft?1:0)&&used.pendingTax===(draft?row.tax:0);
  const note=verified?label+(draft?" 감액 초안 ":" 감액 확정 ")+amountHTML(row.gross,true)+
    " · 감액 가능액 "+amountHTML(0,true):"비용 원전표와 감액 내역 확인 필요";
  return '<div data-return-progress data-charge-progress class="dayNoteHit priceNote">'+note+'</div>';
}

export function returnProgress(row,used,unit="",entries=null,sibling=false){
  if(!row||row.state!=="posted"||row.reversal_id||row.factor===-1||
    !["sale","purchase"].includes(row.kind)||!used)return "";
  if(row.cost_type)return sibling?"":chargeProgress(row,used,entries);
  const note=(html,warning=false)=>sibling?
    '<small data-slip-row-detail data-sibling-return data-internal-note'+(warning?' class="baljuWarning"':'')+'>'+html+'</small>':
    '<div data-return-progress class="dayNoteHit '+(warning?'baljuWarning':'priceNote')+'">'+html+'</div>';
  if(used.orderWarning)return note(esc(used.orderWarning),true);
  if(!used.quantity)return "";
  const left=row.quantity-used.quantity,posted=used.quantity-used.pending;
  const side=row.kind==="sale"?"반입":"반출";
  const amount=n=>fmt(n)+esc(unit);
  if(left<0||posted<0)return note("반품 수량 확인 필요");
  // Use the recorded tax after line rounding, including draft allocations.
  const hasTax=row.tax!=null;
  const vat=row.tax-used.tax;
  if(hasTax&&(![row.tax,used.tax,vat].every(n=>Number.isSafeInteger(n)&&n>=0)||(!left&&vat)))
    return note("반품 세액 확인 필요");
  return note((sibling?"":`선택 행 · 원수량 ${amount(row.quantity)} · `)+`${side} 확정 ${amount(posted)}`+
    (used.pending?` · 초안 ${amount(used.pending)} 제외`:"")+
    ` · 원전표 잔여 ${amount(left)}`+
    (left===0?(used.pending?" · 초안 처리 대기":" · 전량 "+side+" 완료"):"")+
    (hasTax?" · 잔여 세액 "+fmt(vat)+"원":"")+
    (row.movement_id?" · 회수 수량 별도 확인":""));
}

// Orders and warehouse moves have their own lookup/recovery path.
export function selectedReturn(entries,r,voucher=voucherDetails(entries,r)){
  if(!r?.id||!r.party_id||!["sale","purchase"].includes(r.kind)||r.factor===-1||
      r.voucher_ref&&!voucher)return;
  if(r.cost_type&&(!r.reference||voucher||r.manual_group||r.target_id||!standaloneLine(r)||
      r.reviewed_freight!=null||r.source_shipped||!returnCharge(r)))return;
  const linked=e=>e.state!=="posted"||e.reversal_id||e.movement_id||e.balju_order||e.balju_line||e.balju_link;
  if(linked(r)||voucher?.lines.some(linked))return;
  const kind=r.kind+"_return";
  const active=e=>e.target_id===r.id&&e.kind===kind&&!e.reversal_id&&["draft","posted"].includes(e.state);
  // A fee is credited as one whole amount. Any active credit reserves it.
  if(r.cost_type)return entries.some(active)?undefined:kind;
  const used=entries.reduce((n,e)=>active(e)?n+Number(e.quantity):n,0);
  if(r.quantity>used)return kind;
}

// Use the selected allocation's actual target, never a shared voucher number.
export function allocationLabel(row,entries,products,factor=row.factor){
  const target=entries.get(row.target_id);
  const side=row.kind==="receipt"?"sale":row.kind==="payment"?"purchase":null;
  const product=side&&row.party_id&&target?.kind===side&&target.party_id===row.party_id&&
    target.reference===row.target&&products.get(target.sku_id);
  const label=typeof product==="string"?product:product&&[product.code,product.name].filter(Boolean).join(" · ");
  const amount=BigInt(row.gross??0)*(factor===-1?-1n:1n);
  return [row.target,fmt(amount)+"원",label].filter(Boolean).join(" · ");
}

function returnParent(row,entries){
  if(!row?.credit_source_id||!row.party_id)return;
  const match=/^(sale|purchase)_(credit|refund)$/.exec(row.kind);
  const parent=entries.get(row.credit_source_id);
  if(!match||!parent||parent.id!==row.credit_source_id||parent.party_id!==row.party_id||
      parent.kind!==match[1]+"_return"||parent.return_mode!==(match[2]==="credit"?"carry":"refund")||
      parent.state!=="posted"||!parent.reference)return;
  return parent;
}

// A carry targets the next trade. Its cost type belongs to the original
// behind the credit, never the target, the free-text memo or the cash book.
export function creditOriginLabel(row,entries){
  const source=row?.credit_source_id?returnParent(row,entries):row;
  const charge=source?.kind?.endsWith("_return")&&ledgerReportCharge(source,entries);
  return charge?charge+" 감액":"반품";
}

export function returnReferenceLookup(entries,activity){
  let posted;
  const lookup=row=>{
    const parent=returnParent(row,entries);
    if(!parent)return;
    posted??=new Set(activity.filter(e=>e.factor===1).map(e=>e.id));
    if(posted.has(parent.id))return parent.reference;
  };
  lookup.originalOrder=row=>{
    if(!row?.target_id||!row.sku_id||row.state!=="posted"||row.cost_type)return;
    const source=entries.get(row.target_id);
    if(!source?.balju_order||!source.balju_line||source.state!=="posted"||source.cost_type||
        source.id!==row.target_id||!linkedReturnLine(row,source))return;
    posted??=new Set(activity.filter(e=>e.factor===1).map(e=>e.id));
    if(posted.has(source.id))return source;
  };
  return lookup;
}

export function returnSource(row,entries,activity){
  const parent=returnParent(row,entries);
  if(!parent||!activity.some(e=>e.id===parent.id&&e.factor===1))return;
  const label=parent.kind==="sale_return"?"원반입":"원반출";
  const origin=creditOriginLabel(parent,entries);
  return {id:parent.id,label:label+(origin==="반품"?"":" · "+origin)+" · "+parent.reference+(parent.reversal_id?" (취소)":"")};
}

export function tradeTarget(row,entries,activity){
  if(!row?.target_id||!row.party_id)return;
  const side=["receipt","sale_return","sale_credit"].includes(row.kind)?"sale":
    ["payment","purchase_return","purchase_credit"].includes(row.kind)?"purchase":null;
  const parent=entries.get(row.target_id);
  if(!side||!parent||parent.id!==row.target_id||parent.party_id!==row.party_id||
      parent.kind!==side||parent.state!=="posted"||!parent.reference||
      !activity.some(e=>e.id===parent.id&&e.factor===1))return;
  if(row.kind.endsWith("_return")){
    if((row.sku_id||parent.sku_id)&&!linkedReturnLine(row,parent))return;
    if(parent.cost_type&&!ledgerReportCharge(row,entries))return;
  }
  const label=row.kind.endsWith("_credit")?"차감 대상":side==="sale"?"원매출":"원매입";
  return {id:parent.id,label:label+" · "+parent.reference+(parent.reversal_id?" (취소)":"")};
}

export function plannedTrade(r){
  return !!(r?.payment_plan&&["sale","purchase"].includes(r.kind)&&!r.manual_group&&r.state==="posted"&&
    r.factor!==-1&&!r.reversal_id&&!r.movement_id&&!r.balju_line&&!r.balju_link&&r.remaining>0);
}
export function voucherNumber(r){
  if(r.displayLines)return r.reference;
  return r.voucher_ref?r.voucher_ref+" · "+r.voucher_line+"/"+r.voucher_count:r.reference;
}

// Excel uses the posted line reference. Keep it visible alongside the shared voucher.
export function printedVoucherNumber(r){
  return r.voucher_ref&&r.reference!==r.voucher_ref?
    voucherNumber(r)+" · "+r.reference:voucherNumber(r);
}

// Count only explicit shared vouchers, even when a filter hides their first line.
// A reversal is a separate event. Never merge rows by a displayed reference alone.
function journalGroupKey(r){
  const group=r.settlement_group||(r.voucher_ref&&r.manual_group);
  return group&&JSON.stringify([r.settlement_group?"settlement":"manual",group,r.party_id,r.kind,r.effective_on,r.factor===-1?-1:1]);
}
export function ledgerVoucherCount(rows){
  const seen=new Set();
  let singles=0;
  for(const r of rows){
    const key=journalGroupKey(r);
    if(!key){singles++;continue;}
    seen.add(key);
  }
  return singles+seen.size;
}

// Count the whole print run before splitting it into single-line pages.
export function journalPartialNote(data,settlementHeads=new Map(),action="출력"){
  const groups=new Map();
  for(const {entry:r} of data){
    const key=journalGroupKey(r);
    if(!key)continue;
    // Only the head stores the allocation count, and it can be outside the filter.
    const head=settlementHeads.get(r.settlement_group);
    const same=head&&head.settlement_group===r.settlement_group&&head.party_id===r.party_id&&
      head.book_id===r.book_id&&head.kind===r.kind&&head.trade_date===r.trade_date;
    const total=r.settlement_group?(same?head.settlement_count:r.settlement_count):r.voucher_count;
    const group=groups.get(key)||{payment:!!r.settlement_group,total,ids:new Set()};
    if(total!==group.total)group.total=null;
    group.ids.add(r.id);
    groups.set(key,group);
  }
  let vouchers=0,payments=0;
  for(const {total,ids,payment} of groups.values()){
    if(!Number.isSafeInteger(total)||total<=ids.size)continue;
    if(payment)payments++;
    else vouchers++;
  }
  return [vouchers&&"묶음 전표 "+fmt(vouchers)+"건은 일부 품목만 "+action,
    payments&&"결제 전표 "+fmt(payments)+"건은 일부 배정만 "+action].filter(Boolean).join(" · ");
}
export function journalPrintCount(data){
  const count=ledgerVoucherCount(data.map(row=>row.entry));
  return count===data.length?fmt(count)+"건":"전표 "+fmt(count)+"건 · 상세 "+fmt(data.length)+"행";
}

// These rows exist only in the list. Decisions, history, print and copying always use original IDs.
export const rowLines=r=>r?.displayLines||(r?[r]:[]);
// More than one line may match the same voucher number. Keep the selected line
// across a refresh, but switch to a different line when only it matches.
export function matchingSlipLine(row,selected,match){
  const lines=rowLines(row);
  const current=selected&&lines.find(e=>e.id===selected);
  return current&&match(current)?current:lines.find(match);
}
export const rowContains=(r,id,factor)=>r.factor===factor&&rowLines(r).some(e=>e.id===id);
// The two rows share an entry ID. Never jump by reference or outside the filtered journal.
export function journalCounterpart(rows,line){
  if(!line?.id||![1,-1].includes(line.factor)||line.factor===1&&!line.reversed_on)return -1;
  return rows.findIndex(row=>rowContains(row,line.id,-line.factor));
}
export function compareEntrySerial(a,b){
  const x=String(a.serial),y=String(b.serial);
  if(!/^\d+$/.test(x)||!/^\d+$/.test(y))return 0;
  const left=BigInt(x),right=BigInt(y);
  return left<right?-1:left>right?1:0;
}

export function voucherListRows(source,ledger=false){
  const buckets=new Map(),byRow=new Map();
  for(const [index,r] of source.entries()){
    const group=r.settlement_group||(r.voucher_ref&&r.manual_group);
    if(!group)continue;
    const key=group+":"+r.factor;
    if(!buckets.has(key))buckets.set(key,{group,first:index,lines:[]});
    const bucket=buckets.get(key);
    bucket.last=index;
    bucket.lines.push(r);
  }
  for(const {group,first,last,lines} of buckets.values()){
    // The ledger is newest first. Never collapse across an intervening balance.
    if(lines.length<2||ledger&&last-first+1!==lines.length)continue;
    const recent=lines[0];
    lines.sort(compareEntrySerial);
    const head=lines[0],payment=!!head.settlement_group;
    if(head.id!==group||new Set(lines.map(e=>e.id)).size!==lines.length||
        lines.some(e=>e.effective_on!==head.effective_on||e.trade_date!==head.trade_date||
          e.kind!==head.kind||e.state!==head.state||e.party_id!==head.party_id||e.book_id!==head.book_id||
          Boolean(e.reversal_id)!==Boolean(head.reversal_id)||e.reversed_on!==head.reversed_on||
          e.booking_batch||e.balju_order||e.balju_link||e.balju_line||e.movement_id||e.receipt_group||e.bank_ref))continue;
    if(payment){
      if(!["receipt","payment"].includes(head.kind)||head.settlement_count!==lines.length||!head.book_id||
          lines.some(e=>e.settlement_group!==group||!e.target_id)||new Set(lines.map(e=>e.target_id)).size!==lines.length)continue;
    }else if(!["sale","purchase"].includes(head.kind)||head.manual_count!==lines.length||
        !voucherDetails(lines,head)||lines.some((e,i)=>!e.sku_id||Number(e.voucher_line)!==i+1))continue;
    const summary={...head,displayLines:lines,reference:head.voucher_ref||head.reference,
      memo:payment?head.memo:head.memo+" 외 "+(lines.length-1)+"건"};
    for(const field of ["gross","tax","ar","ap","cash","remaining"]){
      if(lines.every(e=>Number.isSafeInteger(e[field])))summary[field]=lines.reduce((n,e)=>n+e[field],0);
    }
    if(!Number.isSafeInteger(summary.gross)||lines.some(e=>!Number.isSafeInteger(e.gross)))continue;
    if(ledger)for(const k of ["book_balance","ar_balance","ap_balance"])summary[k]=recent[k];
    for(const e of lines)byRow.set(e,summary);
  }
  const shown=new Set(),result=[];
  for(const r of source){
    const entry=byRow.get(r)||r;
    if(!shown.has(entry))result.push(entry);
    shown.add(entry);
  }
  return result;
}

export function listMemo(r){
  if(!r?.displayLines||r.settlement_group)return r;
  return {...r,memo:r.displayLines.map((line,i)=>(i+1)+". "+line.memo).join("\n")};
}

export function journalAccount(kind){
  return accounts[kind];
}

// Use the filtered activity lines, including reversals on their effective day.
export function journalReturnSummary(rows,products,entries=null){
  return journalReturnLines(rows,products,false,entries);
}

function journalReturnLines(rows,products,html,entries){
  const groups=new Map();
  for(const row of rows){
    if(row.kind!=="sale_return"&&row.kind!=="purchase_return")continue;
    if(row.state==="draft"||row.state==="discarded")continue;
    const key=chargeCreditIssue(row,entries)?row.kind+":review":statusTradeKind(row,entries,true);
    const bucket=groups.get(key)??{units:new Map(),net:0n,tax:0n,gross:0n};
    const {quantity,net,tax,gross}=signedItem(row);
    // An unresolved cost credit also has no verified stock quantity.
    if(key===row.kind){
      const unit=products.get(row.sku_id)?.unit||"단위 미지정";
      bucket.units.set(unit,(bucket.units.get(unit)??0n)+quantity);
    }
    bucket.net+=net;
    bucket.tax+=tax;
    bucket.gross+=gross;
    groups.set(key,bucket);
  }
  return ["sale_return","purchase_return",...journalAdjustments,"sale_return:review","purchase_return:review"].filter(k=>groups.has(k)).map(k=>{
    const b=groups.get(k);
    const quantities=Array.from(b.units,([unit,n])=>fmt(n)+" "+unit).join(" / ");
    const won=n=>html?amountHTML(n,true):fmt(n)+"원";
    const side=k.split(":")[0];
    const text=k.endsWith(":review")?kinds[side]+" · 원전표 확인 필요":statusKinds[k];
    const label=html?tradeLabel(side,text):text;
    const heading=label+(quantities?" · "+(html?esc(quantities):quantities):"");
    return heading+" · 공급가액 "+won(b.net)+" · 세액 "+won(b.tax)+" · 합계 "+won(b.gross);
  });
}

function journalSign(r){
  return (r.factor===-1?-1:1)*(r.kind.endsWith("_return")?-1:1);
}

// Reuse the validated list groups even when a search shows just one item.
// Original and reversing entries share IDs, so match the actual activity row.
export function journalMenuAmounts(row,grouped){
  const selected=amountHTML(BigInt(row.gross)*BigInt(journalSign(row)),true);
  const group=(row.voucher_ref||row.settlement_group)&&grouped.find(g=>g.displayLines?.includes(row));
  if(!group)return "<b>"+selected+"</b>";
  const total=amountHTML(BigInt(group.gross)*BigInt(journalSign(group)),true);
  const [lineLabel,totalLabel]=row.settlement_group?["선택 배정","결제 합계"]:["선택 품목","전표 합계"];
  return `<div class="menuAmount">${lineLabel}${selected}</div><b class="menuAmount">${totalLabel}${total}</b>`;
}

function journalChargeSuffix(r,charge){
  return charge?" · "+charge+(r.kind.endsWith("_return")?" 감액":""):"";
}

function journalKindLabel(r,entries){
  return kinds[r.kind]+(chargeCreditIssue(r,entries)?" · 원전표 확인 필요":journalChargeSuffix(r,entries&&ledgerReportCharge(r,entries)));
}

export function journalRow(r,entries=null){
  const factor=r.factor===-1?-1:1;
  const amount=BigInt(r.gross)*BigInt(journalSign(r));
  const incoming=["purchase","sale_return","receipt","income","purchase_refund"].includes(r.kind);
  if(r.kind.endsWith("_credit"))return [r.effective_on,r.party,(factor<0?"취소 ":"")+kinds[r.kind],
    journalAccount(r.kind),r.memo,fmt(amount)+"원 · 장부 차감","","",r.reference];
  return [r.effective_on,r.party||r.book,(factor<0?"취소 ":"")+journalKindLabel(r,entries),journalAccount(r.kind),r.memo,
    r.party&&r.book?r.book:r.reason||r.balju_order||"",incoming?fmt(amount):"",incoming?"":fmt(amount),voucherNumber(r)];
}

// Free shipments and exclusive purchases still have a reviewed parcel,
// even though there is no separate freight voucher.
export function dispatchParcels(rows){
  const groups=new Map();
  for(const e of rows){
    if(!e.id||!e.booking_batch||!e.freight_key||!e.party_id||!["sale","purchase"].includes(e.kind)||
        !["draft","posted"].includes(e.state))continue;
    const key=JSON.stringify([e.booking_batch,e.party_id,e.kind,e.freight_key]);
    let group=groups.get(key);
    if(!group){
      const day=e.source_shipped;
      const date=typeof day==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(day)?Date.parse(day):NaN;
      group={day,combined:e.combined_approved,lines:new Set(),ids:new Set(),
        conflict:!Number.isFinite(date)||new Date(date).toISOString().slice(0,10)!==day||
          typeof e.combined_approved!=="boolean"};
      groups.set(key,group);
    }
    if(group.ids.has(e.id)||group.day!==e.source_shipped||group.combined!==e.combined_approved)
      group.conflict=true;
    group.ids.add(e.id);
    if(!Number.isSafeInteger(e.reviewed_freight)||e.reviewed_freight<0||
        group.amount!==undefined&&group.amount!==e.reviewed_freight)group.conflict=true;
    group.amount=e.reviewed_freight;
    if(e.cost_type==="shipping"){
      if(group.charge||!group.amount||e.reference!==e.freight_key||e.sku_id||e.balju_order||e.balju_line||
          e.quantity!==1||e.tax!==0||e.price!==e.reviewed_freight||e.gross!==e.reviewed_freight)group.conflict=true;
      group.charge=e;
    }else if(e.original_booking&&e.balju_line&&e.balju_order&&e.sku_id&&!e.cost_type){
      // Match the importer's case-insensitive line check. One product may
      // have several order lines, but each line can identify only one voucher.
      const line=typeof e.balju_line==="string"?e.balju_line.trim().toLowerCase():"";
      if(!line||group.lines.has(line)||typeof e.balju_order!=="string"||!e.balju_order.trim()||
          typeof e.exclusive_delivery!=="boolean"||
          group.lines.size&&(!group.combined||group.order!==e.balju_order||group.own!==e.exclusive_delivery))
        group.conflict=true;
      group.lines.add(line);
      group.order=e.balju_order;
      group.own=e.exclusive_delivery;
      group.noCharge=e.kind==="purchase"&&group.own;
    }else group.conflict=true;
  }
  for(const group of groups.values()){
    if(!group.order||group.noCharge&&group.charge)group.conflict=true;
  }
  return groups.values();
}

// Keep the order on a search copy. Freight is never a product line.
export function dispatchFreightIndex(rows){
  const index=new Map();
  for(const {order,charge,conflict} of dispatchParcels(rows)){
    if(order&&charge&&!conflict)index.set(charge.id,{...charge,freightOrder:order});
  }
  return index;
}

// Display metadata only. A payment or return can point to a posted trade
// without owning its order line, stock movement or searchable item code.
export function slipOrigin(row,entries,freight){
  const result={charge:"",order:row?.balju_order||"",line:row?.balju_line||""};
  if(!row)return result;
  const returned=["sale_return","purchase_return"].includes(row.kind);
  if(!row.sku_id&&["sale","purchase"].includes(row.kind)){
    if(row.cost_type==="fee")result.charge="수수료";
    if(row.cost_type==="shipping"){
      const order=freight.get(row.id)?.freightOrder;
      result.charge=order?"주문 택배비":"배송비";
      if(order&&!result.order&&!result.line)result.order=order;
    }
  }
  if(result.order||result.line||!row.target_id||!row.party_id)return result;
  const source=entries.get(row.target_id);
  if(source?.state!=="posted"||source.party_id!==row.party_id||!["sale","purchase"].includes(source.kind))return result;
  if(returned){
    if(row.kind!==source.kind+"_return"||(row.sku_id||null)!==(source.sku_id||null))return result;
    if(source.cost_type&&!ledgerReportCharge(row,entries))return result;
  }else if(row.kind!==(source.kind==="sale"?"receipt":"payment")||row.sku_id&&row.sku_id!==source.sku_id)return result;
  const order=freight.get(source.id)?.freightOrder;
  if(order){
    result.order=order;
    if(returned)result.charge="택배비 감액";
  }else if(returned&&!source.sku_id&&!source.booking_batch&&!source.freight_key){
    if(source.cost_type==="shipping")result.charge="배송비 감액";
    if(source.cost_type==="fee")result.charge="수수료 감액";
  }else if(source.sku_id&&source.balju_order&&source.balju_line){
    result.order=source.balju_order;
    result.line=source.balju_line;
  }
  return result;
}

// A reversal negates the original line. A return has its own amount and never inherits this comparison.
export function bookingAdjustment(row,compact=false){
  const before=bookingReviewAmount(row);
  if(before===undefined||before!==null&&before===row.gross)return "";
  const {gross}=row;
  const sign=row.factor===-1?-1:1;
  let detail="기장 전 검토액 확인 필요";
  if(before!==null){
    const delta=sign*(gross-before);
    detail="품목별 10원 반올림 · 검토 "+amountHTML(sign*before,true)+" → ERP "+amountHTML(sign*gross,true)+
      " · 세액 "+amountHTML((delta>0?"+":"")+delta,true);
  }
  return compact?'<small data-booking-round>'+detail+'</small>':
    '<div class="finlines linkedTrades" data-booking-round><span>'+detail+'</span></div>';
}

function orderDetail(info){
  return [info.order&&"발주모아 "+info.order,info.line&&"주문행 "+info.line].filter(Boolean).join(" · ");
}

// A manual voucher is never a fallback for an incomplete dispatch.
function standaloneLine(row){
  return !row.sku_id&&!row.movement_id&&!row.manual_stock_id&&!row.book_id&&!row.credit_source_id&&
    !row.booking_batch&&!row.freight_key&&!row.original_booking&&!row.balju_order&&
    !row.balju_line&&!row.balju_link&&!row.freightOrder;
}

function linkedReturnLine(row,source,freight,charge){
  if(!source?.reference||!["sale","purchase"].includes(source.kind)||row.kind!==source.kind+"_return"||
      !row.party_id||source.party_id!==row.party_id)return false;
  if(row.sku_id)return row.sku_id===source.sku_id&&!row.cost_type&&!source.cost_type&&
    (!row.balju_order||row.balju_order===source.balju_order)&&
    (!row.balju_line||row.balju_line===source.balju_line);
  if(row.state!=="posted"||source.state!=="posted"||!source.id||row.target_id!==source.id||
      !standaloneLine(row)||row.cost_type)return false;
  if(source.cost_type)return !!charge&&(freight?.state==="posted"||standaloneLine(source));

  // A sale without a catalogue code may be returned in parts. Keep its own
  // recorded tax, including any residual won on a partial return.
  if(!standaloneLine(source)||row.price!==source.price||row.quantity>source.quantity||
      row.tax>source.tax||row.quantity===source.quantity&&row.tax!==source.tax)return false;
  return [source,row].every(({quantity,price,tax,gross})=>
    [quantity,price,tax,gross].every(Number.isSafeInteger)&&
    !entryAmountIssue({qty:quantity,price,tax})&&quantity*price+tax===gross);
}

// The search index only contains posted activities exposed to this finance user.
export function slipIndex(finance,entries=new Map(finance.entries.map(r=>[r.id,r]))){
  const freight=dispatchFreightIndex(finance.entries);
  const returnReference=returnReferenceLookup(entries,finance.activity);
  const sku=new Map(finance.products.map(p=>[p.id,p]));
  return finance.activity.map(a=>{
    const r={...(freight.get(a.id)||entries.get(a.id)),...a};
    const product=sku.get(r.sku_id);
    const line=journalRow(r);
    const source=entries.get(r.target_id);
    const feeSource=freight.get(r.target_id);
    const reportCharge=ledgerReportCharge(r,entries);
    const returnSource=linkedReturnLine(r,source,feeSource,reportCharge)?source.voucher_ref||source.reference:"";
    const returnLineRef=returnSource&&source.reference!==returnSource?source.reference:"";
    // Preserve direct links. A return may inherit a search match only from its own verified source.
    const returnIdentity=!returnSource||r.balju_order||r.balju_line?null:
      feeSource?{freightOrder:feeSource.freightOrder}:
      source.balju_order&&source.balju_line?{balju_order:source.balju_order,balju_line:source.balju_line}:null;
    const direction=line[6]?"in":line[7]?"out":"credit";
    return {...r,code:product?.code||"",product:product?.name||"",unit:product?.unit||"",
      originInfo:slipOrigin(r,entries,freight),creditCharge:linkedCreditCharge(r,entries,freight,returnReference),
      reportCharge,chargeIssue:chargeCreditIssue(r,entries),
      direction,account:line[3],type:line[2],journalNote:line[5],returnSource,returnLineRef,returnIdentity,
      amount:(r.factor===-1?-1:1)*(r.kind.endsWith("_return")?-1:1)*r.gross};
  });
}

// Compare positive face amounts in whole won. Do not round a fractional boundary outwards.
export function slipBounds(amount,percent){
  const raw=String(amount??"").trim(),rate=String(percent??"").trim();
  if(!raw&&!rate)return {};
  if(!raw)return {error:"허용률을 적용할 금액을 입력하세요."};
  if(!/^(?:\d{1,12}|\d{1,3}(?:,\d{3}){1,3})$/.test(raw))return {error:"금액은 원 단위 정수로 입력하세요."};
  const match=/^(\d{1,3})(?:\.(\d{1,4}))?$/.exec(rate||"0");
  const scale=1000000n,units=match?BigInt(match[1]+(match[2]||"").padEnd(4,"0")):null;
  if(units===null||units>scale)return {error:"허용률은 0~100% 사이 소수점 네 자리까지 입력하세요."};
  const target=BigInt(raw.replaceAll(",","")),margin=target*units/scale;
  return {low:Number(target-margin),high:Number(target+margin)};
}

export function slipRangeLabel(bounds){
  return bounds.low==null?"":fmt(bounds.low)+"~"+fmt(bounds.high)+"원 (세액 포함, 절댓값)";
}

export const voucherCategories=r=>r.slip_categories??(r.slip_category?[r.slip_category]:[]);
export const categoryKind=kind=>kind==="budget"?"예산범주":"적요범주";
export const categoryLabel=r=>r?categoryKind(r.kind)+" · "+r.name:"";
export const voucherLabels=r=>voucherCategories(r).map(categoryLabel).join(" / ");

export function ledgerCategoryOptions(rows){
  const grouped=new Map();
  for(const row of rows)for(const c of voucherCategories(row)){
    if(!grouped.has(c.category))grouped.set(c.category,new Set());
    grouped.get(c.category).add(categoryLabel(c));
  }
  return [...grouped].map(([value,names])=>({value,label:[...names].join(" → ")}));
}

export function filterLedgerCategories(rows,selected,mode){
  if(!selected.length)return rows;
  const target=new Set(selected);
  return rows.filter(row=>{
    const assigned=new Set(voucherCategories(row).map(c=>c.category));
    if(mode==="any")return selected.some(id=>assigned.has(id));
    if(mode==="exact"&&target.size!==assigned.size)return false;
    return selected.every(id=>assigned.has(id));
  });
}

export function primaryCategoryOrder(selected,value){
  const ids=[...selected];
  const index=ids.indexOf(value);
  if(index>0)ids.unshift(...ids.splice(index,1));
  return ids;
}

export function chooseCategories(options,selected,onApply,initialQuery="",{allowPrimary=false,notice="",refresh}={}){
  const old=$("categoryChoice");
  if(old?.open)return;
  old?.remove();
  const modal=document.createElement("dialog"),ids=new Set(selected);
  modal.className="ledgerPicker";
  modal.id="categoryChoice";
  modal.setAttribute("aria-label","거래범주 자료선택");
  modal.innerHTML=`<h2>거래범주 자료선택</h2><div class="pickerFields">
    <input type="search" aria-label="범주명 검색" placeholder="범주명 · 비고 검색" aria-keyshortcuts="Enter ArrowDown ArrowUp F12" title="Enter 또는 ↓ 목록 이동 · ↑ 마지막 항목 · F12 검색어로 복귀">
    <button type="button" data-clear>전체 해제</button></div>
    <div class="buttons"><button type="button" data-select-results>검색 결과 선택</button>
    <button type="button" data-clear-results>검색 결과 해제</button>
    <button type="button" data-restore>처음 선택 복원</button></div>
    <p role="status"></p>
    ${allowPrimary?'<div data-primary-panel hidden><div class="pickerFields"><label>대표 거래범주<select data-primary-category></select></label></div></div>':""}
    <div class="pickerList"></div>
    <div class="buttons"><button type="button" data-cancel>취소</button>
    <button class="primary" type="button" data-apply>선택 적용</button></div>`;
  const input=modal.querySelector("input"),list=modal.querySelector(".pickerList");
  const apply=modal.querySelector("[data-apply]");
  const message=document.createElement("p");
  message.className="baljuWarning";
  message.textContent=notice;
  message.setAttribute("aria-live","polite");
  if(notice||refresh){
    message.hidden=!notice;
    modal.querySelector("h2").after(message);
  }
  const primary=modal.querySelector("[data-primary-category]");
  const labels=new Map(options.map(o=>[o.value,o.label]));
  const status=modal.querySelector("[role=status]");
  const firstChoice=()=>list.querySelector("input:checked")||list.querySelector("input");
  if(refresh){
    const reload=document.createElement("button");
    reload.type="button";
    reload.textContent="다시 조회 (F5)";
    reload.setAttribute("aria-keyshortcuts","F5");
    modal.querySelector("[data-restore]").after(reload);
    reload.onclick=async()=>{
      if(reload.disabled||!modal.open)return;
      reload.disabled=apply.disabled=true;
      message.hidden=false;
      message.textContent="거래범주 확인 중…";
      try{
        // Read the choices at response time. Search and selection remain editable during the request.
        const result=await refresh(()=>[...ids]);
        if(!modal.open||!modal.isConnected)return;
        if(!result)throw Error();
        const focused=list.contains(document.activeElement)||document.activeElement===primary||
          document.activeElement===document.body;
        ({options,selected,notice}=result);
        labels.clear();
        for(const o of options)labels.set(o.value,o.label);
        ids.clear();
        for(const id of result.ids)ids.add(id);
        message.textContent=notice;
        draw();
        if(focused)input.focus();
      }catch{
        if(modal.open){
          message.textContent=[notice,"목록을 갱신하지 못했습니다. 연결과 권한을 확인하고 다시 조회하세요."].filter(Boolean).join(" · ");
          if(document.activeElement===document.body)input.focus();
        }
      }finally{
        reload.disabled=apply.disabled=false;
      }
    };
    modal.addEventListener("keydown",e=>{
      if(e.key!=="F5"||!plainTradeKey(e,true))return;
      e.preventDefault();
      e.stopPropagation();
      if(!e.repeat)reload.click();
    });
  }
  const addResults=modal.querySelector("[data-select-results]");
  const clearResults=modal.querySelector("[data-clear-results]");
  const restore=modal.querySelector("[data-restore]");
  const updateRestore=order=>{
    restore.disabled=selected.length===order.length&&order.every((id,i)=>id===selected[i]);
  };
  restore.onclick=()=>{
    ids.clear();
    for(const id of selected)ids.add(id);
    draw();
    input.focus();
  };
  function include(box,previous=[]){
    // A native double click toggles twice. Keep the original primary category first.
    const order=[...previous.filter(id=>ids.has(id)||id===box.value),...ids,box.value];
    ids.clear();
    for(const id of order)ids.add(id);
    box.checked=true;
    box.dispatchEvent(new Event("change",{bubbles:true}));
    box.focus();
  }
  function draw(){
    input.placeholder=options.some(option=>option.note)?"범주명 · 비고 검색":"범주명 검색";
    const match=ledgerMatcher(input.value,"contains");
    const found=options.filter(o=>match([o.label,o.note]));
    const shown=new Set(found.map(o=>o.value));
    const count=()=>{
      const ordered=[...ids];
      const visible=ordered.filter(id=>shown.has(id)).length;
      const hidden=ids.size-visible;
      status.textContent="검색 "+found.length+"건 · 전체 선택 "+ids.size+"건 · 현재 목록 선택 "+visible+"건"+
        (hidden?" · 검색 밖 선택 "+hidden+"건":"");
      if(primary){
        primary.closest("[data-primary-panel]").hidden=ids.size<2&&!hidden;
        primary.disabled=ids.size<2;
        primary.replaceChildren(...ordered.map(id=>new Option((shown.has(id)?"":"[검색 밖] ")+labels.get(id),id)));
        primary.onchange=()=>{
          // Keep the option positions stable while the user navigates with arrow keys.
          const order=primaryCategoryOrder(ordered,primary.value);
          ids.clear();
          for(const id of order)ids.add(id);
          updateRestore(order);
        };
      }
      addResults.disabled=visible===found.length;
      clearResults.disabled=!visible;
      updateRestore(ordered);
    };
    addResults.onclick=()=>{
      for(const option of found)ids.add(option.value);
      draw();
      input.focus();
    };
    clearResults.onclick=()=>{
      for(const option of found)ids.delete(option.value);
      draw();
      input.focus();
    };
    count();
    list.innerHTML=found.map(o=>`<label><input type="checkbox" value="${esc(o.value)}" ${ids.has(o.value)?"checked":""}>
      <span>${esc(o.label)}<small>${esc(o.note)}</small></span></label>`).join("");
    let before;
    list.onmousedown=e=>{
      if(e.detail===1)before=[...ids];
    };
    list.ondblclick=e=>{
      const box=e.target.closest("label")?.querySelector("input");
      if(!box||!plainTradeKey(e))return;
      e.preventDefault();
      include(box,before);
    };
    list.onchange=e=>{
      if(e.target.checked)ids.add(e.target.value);
      else ids.delete(e.target.value);
      count();
    };
  }
  input.value=initialQuery;
  bindSearchInput(input,draw);
  list.onkeydown=e=>{
    if(!e.target.matches("input")||!plainTradeKey(e))return;
    if(e.key==="F12"){
      e.preventDefault();
      e.stopPropagation();
      input.focus();
      input.select();
      return;
    }
    const row=e.target.closest("label");
    if(e.key==="Enter"){
      e.preventDefault();
      include(e.target);
    }else if(e.key==="Home"||e.key==="End"){
      e.preventDefault();
      (e.key==="Home"?list.firstElementChild:list.lastElementChild)?.querySelector("input")?.focus();
    }else if(e.key==="ArrowUp"||e.key==="ArrowDown"){
      e.preventDefault();
      const up=e.key==="ArrowUp",next=up?row.previousElementSibling:row.nextElementSibling;
      (next?.querySelector("input")||(up?input:e.target)).focus();
    }
  };
  input.onkeydown=e=>{
    if(plainTradeKey(e)&&["ArrowDown","ArrowUp","Enter"].includes(e.key)){
      e.preventDefault();
      (e.key==="ArrowUp"?list.lastElementChild?.querySelector("input"):firstChoice())?.focus();
    }
  };
  modal.querySelector("[data-clear]").onclick=()=>{ids.clear();draw();};
  modal.querySelector("[data-cancel]").onclick=()=>modal.close();
  apply.onclick=()=>{modal.close();onApply([...ids]);};
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  draw();
  modal.showModal();
  (initialQuery?input:list.querySelector("input:checked")||input).focus();
}

export function reportCategoryFilter(controls,current,draw){
  const options=ledgerCategoryOptions(current);
  const labels=new Map(options.map(o=>[o.value,o.label]));
  let selection=[],categoryMode,clear;
  if(options.length){
    controls.insertAdjacentHTML("beforeend",`<button type="button" data-categories>거래범주검색</button>
      <label>범주 조건<select name="categoryMode" disabled>
      <option value="all">모두 포함된 자료</option><option value="any">각각 포함</option>
      <option value="exact">정확히 일치</option></select></label>
      <button type="button" data-clear disabled>범주 해제</button>`);
    categoryMode=controls.querySelector("[name=categoryMode]");
    clear=controls.querySelector("[data-clear]");
    controls.querySelector("[data-categories]").onclick=()=>chooseCategories(options,selection,next=>{
      selection=next;
      draw();
    });
    clear.onclick=()=>{selection=[];draw();};
    categoryMode.onchange=draw;
  }
  return ()=>{
    if(categoryMode)categoryMode.disabled=clear.disabled=!selection.length;
    const filtered=filterLedgerCategories(current,selection,categoryMode?.value);
    const condition=selection.length?"<br>거래범주 · "+esc(categoryMode.selectedOptions[0].text)+
      "　"+esc(selection.map(id=>labels.get(id)).join(" / ")):"";
    return {filtered,condition};
  };
}

function listOffset(list,row){
  return row.getBoundingClientRect().top-list.getBoundingClientRect().top;
}
function selectedLedgerRow(list){
  return list.querySelector(matchMedia("(max-width:760px)").matches?".cards .active":"tr.selected")||list.querySelector("tr.selected");
}
function ledgerListInset(list){
  const head=list.querySelector("thead");
  return list.clientTop+(head&&getComputedStyle(head).position==="sticky"?head.offsetHeight:0);
}
// On refresh, do not pull someone back to a selection they scrolled away from.
export function ledgerSelectionTop(list){
  const row=list&&selectedLedgerRow(list);
  if(!row||!row.offsetHeight)return;
  const top=listOffset(list,row);
  if(top<list.clientHeight&&top+row.offsetHeight>ledgerListInset(list))return top;
}
export function alignLedgerSelection(list,top){
  const row=selectedLedgerRow(list);
  if(!row)return;
  const inset=ledgerListInset(list);
  const current=listOffset(list,row);
  const desired=Math.max(inset,Math.min(top??current,list.clientHeight-row.offsetHeight));
  list.scrollTop+=current-desired;
}

export function ledgerReferenceIndex(rows,query){
  const ref=query.trim();
  if(!ref)return -1;
  let index=-1,bank=-1;
  for(let i=0;i<rows.length;i++){
    const lines=rowLines(rows[i]);
    if(lines.some(e=>e.bank_ref===ref))bank=bank===-1?i:-2;
    if(!lines.some(e=>(e.voucher_ref||e.reference)===ref))continue;
    if(index!==-1)return -1;
    index=i;
  }
  return index>=0?index:Math.max(-1,bank);
}

const identityToken=/^(주문번호|주문행|거래처코드|전표번호|전표행|전표행번호|원전표행번호|통장거래번호)[:：](.*)$/;
const proofToken=/^증빙[:：](.*)$/;
const priorityToken=/^중요도[:：](.*)$/;
const lineFieldToken=/^(개별명세서|원반품번호|원주문번호|원주문행|거래일|반영일|품목코드|장부번호|수량|단가|공급가|세액|합계)[:：](.*)$/;
function ledgerLineValue(entry,key){
  if(!entry)return;
  if(key==="합계")return entry.gross;
  if(!itemKinds.includes(entry.kind))return;
  if(key==="세액")return entry.tax;
  if(key==="공급가"){
    if(/^\d+$/.test(entry.gross)&&/^\d+$/.test(entry.tax))return BigInt(entry.gross)-BigInt(entry.tax);
    return;
  }
  if(entry.sku_id&&!entry.cost_type)return key==="수량"?entry.quantity:entry.price;
}
// Keep quoted document numbers intact through the movement and line filters.
function slipSearchTokens(query){
  return query.match(/(?:원?주문번호|원?주문행|원반품번호|전표번호|원?전표행번호)[:：]"[^"]*"(?=\s|$)|\S+/g)||[];
}
const statementStates=new Map([["일치","보관 일치"],["변경","보관 후 변경"],["미보관","미보관"],
  ["취소보관","취소 · 보관본"],["취소미보관","취소 · 미보관"],["확인필요","확인 필요"]]);

export function ledgerLineLookup(query,books=[],returnReference,statementStatus){
  const terms=[],checks=[];
  for(const token of slipSearchTokens(query)){
    const field=lineFieldToken.exec(token);
    if(!field){terms.push(token);continue;}
    const [,key,value]=field;
    if(!value)return ()=>false;
    if(key==="개별명세서"){
      const state=statementStates.get(value);
      if(!state||!statementStatus)return ()=>false;
      checks.push(row=>statementStatus(row.entry)?.state===state);
      continue;
    }
    if(key==="원주문번호"||key==="원주문행"){
      const ref=value.startsWith('"')?/^"([^"]+)"$/.exec(value)?.[1]:value;
      if(!ref||ref.trim()!==ref||!returnReference?.originalOrder)return ()=>false;
      const fieldName=key==="원주문번호"?"balju_order":"balju_line";
      checks.push(row=>returnReference.originalOrder(row.entry)?.[fieldName]===ref);
      continue;
    }
    if(key==="원반품번호"){
      const ref=value.startsWith('"')?/^"([^"]+)"$/.exec(value)?.[1]:value;
      if(!ref||!returnReference)return ()=>false;
      checks.push(row=>returnReference(row.entry)===ref);
      continue;
    }
    if(key==="장부번호"){
      const book=books.find(b=>b.profile?.book_no!=null&&String(b.profile.book_no)===value);
      if(!book?.id)return ()=>false;
      checks.push(row=>row.entry?.book_id===book.id);
      continue;
    }
    if(key==="품목코드"){
      checks.push(row=>row.skuCode===value);
      continue;
    }
    if(key!=="거래일"&&key!=="반영일"){
      const range=/^([\d,]+)원?(?:±|\+\/?-)([\d.]+)%$/.exec(value);
      if(range){
        const bounds=slipBounds(range[1],range[2]);
        if(key==="수량"||bounds.error)return ()=>false;
        checks.push(row=>{
          const actual=ledgerLineValue(row.entry,key);
          return /^\d+$/.test(actual)&&actual>=bounds.low&&actual<=bounds.high;
        });
        continue;
      }
      if(!/^(\d+|\d{1,3}(?:,\d{3})+)원?$/.test(value)||key==="수량"&&value.endsWith("원"))return ()=>false;
      const amount=value.replace(/[,원]/g,"").replace(/^0+(?=\d)/,"");
      checks.push(row=>String(ledgerLineValue(row.entry,key))===amount);
      continue;
    }
    const day=value.replace(/^(\d{4})(\d\d)(\d\d)$/,"$1-$2-$3");
    if(!/^\d{4}-\d\d-\d\d$/.test(day))return ()=>false;
    checks.push(row=>row.entry?.[key==="거래일"?"trade_date":"effective_on"]===day);
  }
  const match=originalLookup(terms.join(" "),undefined,undefined,true);
  return row=>checks.every(test=>test(row))&&match(row);
}

export function originalLookup(query,{amountKeys=[],countKeys=[]}={},values,ledgerFields=false,includeMarks=ledgerFields){
  const terms=[],limits=[],identities=[];
  for(const token of slipSearchTokens(query)){
    const priority=includeMarks&&priorityToken.exec(token);
    if(priority){
      if(!["보통","중요","매우중요"].includes(priority[1]))return ()=>false;
      identities.push(r=>(priorityText(r)||"보통")===priority[1]);
      continue;
    }
    const proof=includeMarks&&proofToken.exec(token);
    if(proof){
      if(!["없음","미표시"].includes(proof[1]))return ()=>false;
      identities.push(r=>(r.no_proof===true)===(proof[1]==="없음"));
      continue;
    }
    const exact=identityToken.exec(token);
    if(exact&&(ledgerFields||!["통장거래번호","원전표행번호"].includes(exact[1]))){
      const [,key,raw]=exact;
      const quoted=["전표번호","전표행번호","원전표행번호","주문번호","주문행"].includes(key)&&raw.startsWith('"');
      if(quoted&&!/^"[^"]+"$/.test(raw))return ()=>false;
      const value=quoted?raw.slice(1,-1):raw;
      // The order matcher trims optional form fields. An explicit blank must never become a wildcard.
      if(!value||(key==="주문번호"||key==="주문행")&&value.trim()!==value)return ()=>false;
      if(key==="통장거래번호")identities.push(r=>r.bank_ref===value);
      else if(key==="거래처코드")identities.push(r=>r.party_code===value);
      else if(key==="전표번호")identities.push(r=>(r.voucher_ref||r.reference)===value);
      else if(key==="전표행번호")identities.push(r=>r.reference===value);
      else if(key==="원전표행번호")identities.push(r=>!!r.target_id&&r.target===value);
      else if(key==="전표행")identities.push(r=>!!r.voucher_ref&&r.voucher_line>0&&String(r.voucher_line)===value);
      else identities.push(baljuIdentityMatcher(key==="주문번호"?{baljuOrder:value}:{baljuLine:value}));
      continue;
    }
    // Invalid numeric conditions must not fall back to a memo or return reference.
    const key=/^([^:：]+)[:：]/.exec(token)?.[1];
    if(amountKeys.includes(key)||countKeys.includes(key)){
      const raw=token.slice(key.length+1);
      const digits=amountKeys.includes(key)?raw.replace(/원$/,""):raw;
      if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(digits))return ()=>false;
      limits.push([key,digits.replaceAll(",","").replace(/^0+(?=\d)/,"")]);
      continue;
    }
    terms.push(token);
  }
  const match=ledgerMatcher(terms.join(" "),"contains");
  return row=>identities.every(matches=>row.entry&&matches(row.entry))&&
    limits.every(([key,n])=>String(values(row)?.[key])===n)&&match(row.search);
}

// Manual freight and verified shipment charges use different captions. Limit
// the alternate search spelling to those labels, never to product text or IDs.
export function tradeSearchNames(product,charge){
  if(product||!charge)return [product||charge||""];
  if(charge.includes("택배비"))return [charge,charge.replace("택배비","배송비")];
  if(charge.includes("배송비"))return [charge,charge.replace("배송비","택배비")];
  return [charge];
}

// Only label verified credits in search and reports. A refund or a carry
// never becomes an item, a shipment line or a freight charge in its own right.
export function linkedCreditCharge(row,entries,freight,returnReference){
  if(!row.credit_source_id||row.sku_id||row.movement_id||row.manual_stock_id||
      !Number.isSafeInteger(row.gross)||row.gross<=0||!returnReference(row))return "";
  const parent=entries.get(row.credit_source_id);
  if(!Number.isSafeInteger(parent?.credit_amount)||parent.credit_amount<row.gross||
      parent.credit_amount>parent.gross)return "";
  const source=entries.get(parent.target_id);
  const charge=ledgerReportCharge(parent,entries);
  return charge&&linkedReturnLine(parent,source,freight.get(parent.target_id),charge)?charge+" 감액":"";
}

function journalSearchFields(e,products,specs,columns){
  const product=products.get(e.sku_id);
  return [...columns(e),e.reversed_on?e.reason:"",e.reference,priorityText(e),proofText(e),e.target,e.party_code,e.balju_order||e.freightOrder,
    e.balju_line,e.bank_ref,appliedPrivateName(e,false),...tradeSearchNames(product?.name,e.creditCharge||e.originInfo?.charge),product?.code,specs.get(e.sku_id)]
    .map(value=>String(value??""));
}

export function journalMovementLine(row,moves){
  const m=row.movement_id&&moves.get(row.movement_id);
  const operation=row.kind==="sale"?"ship":row.kind==="sale_return"?"return":null;
  if(!operation||!m?.line_ref||m.operation!==operation||!row.sku_id||!row.party_id||
     row.sku_id!==m.sku_id||row.party_id!==m.party_id)return "";
  return m.line_ref;
}
const movementToken=/^물류행[:：](.*)$/;
const exactDayToken=t=>identityToken.test(t)||movementToken.test(t)||proofToken.test(t)||priorityToken.test(t)||lineFieldToken.test(t);

export function movementLineLookup(query){
  const lines=[],terms=[];
  for(const token of slipSearchTokens(query)){
    const line=movementToken.exec(token);
    if(line)lines.push(line[1]);
    else terms.push(token);
  }
  return {terms,match:line=>lines.every(value=>value&&value===line)};
}

// Keep internal values separate from printable descriptions and order identifiers.
function itemMemoFields(row){
  const slots=row.item_memos;
  if(!Array.isArray(slots)||slots.length!==5||!slots.every(value=>typeof value==="string"))return [];
  return slots.flatMap((value,i)=>value?[[`품목 메모 ${i+1}`,value]]:[]);
}

function internalFields(row){
  const fields=itemMemoFields(row);
  if(row.item_note)fields.unshift(["품목 비고",row.item_note]);
  if(row.slip_note)fields.push(["전표 참고사항",row.slip_note]);
  return fields;
}

export const internalSearchValues=row=>internalFields(row).map(([,value])=>value);

// Evaluate all terms on the same source line before highlighting a grouped voucher.
export function journalLineMatcher(query,products,specs,columns,books,returnReference,statementStatus){
  const movement=movementLineLookup(query);
  const match=ledgerLineLookup(movement.terms.join(" "),books,returnReference,statementStatus);
  return e=>movement.match(e.movementLine)&&
    match({entry:e,skuCode:products.get(e.sku_id)?.code,search:[...journalSearchFields(e,products,specs,columns),...internalSearchValues(e)]});
}

export function journalNoteHit(row,query,fields=[]){
  const q=slipSearchTokens(query).filter(t=>!exactDayToken(t)).join(" ").toLowerCase();
  if(!q||!row)return "";
  const notes=internalFields(row);
  if(!notes.length)return "";
  const values=fields.map(s=>s.toLowerCase());
  const needed=q.split(/\s+/).filter(term=>!values.some(value=>value.includes(term)));
  const has=(text,term)=>text.toLowerCase().includes(term);
  if(needed.some(term=>!notes.some(([,value])=>has(value,term))))return "";
  return notes.filter(([,value])=>has(value,q)||needed.some(term=>has(value,term)))
    .map(([label,value])=>label+" · "+value).join("\n");
}

function internalSlipNotes(row){
  return internalFields(row).map(([label,value])=>label==="전표 참고사항"?value:label+" · "+value).join("\n");
}

// Keep today's catalogue separate from historical rows and print/export data.
export function currentProductSpecs(db){
  const specs=new Map();
  if(!db.permissions?.includes("erp_view"))return specs;
  const byCode=new Map((db.itemProfiles||[]).filter(p=>p.specification).map(p=>[p.code,p.specification]));
  for(const p of db.finance.products){
    const spec=byCode.get(p.code);
    if(spec)specs.set(p.id,spec);
  }
  return specs;
}

export function slipProductChoices(products,specs){
  return products.map(({id,code,name,unit})=>{
    const spec=specs.get(id);
    return [id,code+" · "+name+(unit?" ("+unit+")":""),[code,name,unit,spec].filter(Boolean),
      {labels:spec?["현재 품목대장 규격 "+spec]:[],inventory:[]}];
  });
}

export function baljuIdentityMatcher(query){
  const order=query.baljuOrder?.trim(),line=query.baljuLine?.trim();
  return r=>(!order||(r.balju_order||r.freightOrder)===order)&&(!line||r.balju_line===line);
}

export function historyOriginalId(row,entries){
  if(!row?.id||!row.sku_id||!row.party_id||row.cost_type||row.state!=="posted")return;
  if(["sale","purchase"].includes(row.kind))return row.id;
  if(!row.target_id||!["sale_return","purchase_return"].includes(row.kind))return;
  const source=entries.get(row.target_id);
  if(source?.id===row.target_id&&linkedReturnLine(row,source))return source.id;
}

// The history filter is tied to one original item row. Other rows can share
// its printed voucher number, party, SKU and even the same order number.
export function returnHistoryScope(entries,id,party,side,product,recoveryInfo){
  if(!id||!party||!product?.id||!["sale","purchase"].includes(side))return;
  const source=entries.find(r=>r.id===id);
  const validAmounts=r=>Number.isSafeInteger(r.quantity)&&r.quantity>0&&Number.isSafeInteger(r.tax)&&r.tax>=0;
  if(!source||source.state!=="posted"||source.reversal_id||source.cost_type||source.kind!==side||
      source.party_id!==party||source.sku_id!==product.id||!source.reference||!validAmounts(source))return;
  const returns=entries.filter(r=>r.target_id===id&&["sale_return","purchase_return"].includes(r.kind)&&
    !r.reversal_id&&["posted","draft"].includes(r.state));
  if(returns.some(r=>!r.id||!r.sku_id||!linkedReturnLine(r,source)||!validAmounts(r)))return;
  const ids=new Set([id,...returns.map(row=>row.id)]);
  if(ids.size!==returns.length+1||entries.filter(row=>ids.has(row.id)).length!==ids.size)return;
  const {quantity,pending,tax}=returnAllocations(returns).get(id)||{quantity:0,pending:0,tax:0};
  const left=source.quantity-quantity,vat=source.tax-tax;
  // The final return must also exhaust the original tax, including pending drafts.
  if(![left,vat,quantity-pending,pending].every(n=>Number.isSafeInteger(n)&&n>=0)||(left===0&&vat!==0))return;
  const count=n=>fmt(n)+(product.unit||"");
  let summary="원전표 전체 기준 · "+kinds[side+"_return"]+" 확정 "+count(quantity-pending)+
    (pending?" · 초안 "+count(pending)+" 제외":"")+" · 원전표 잔여 "+count(left)+
    " · 잔여 세액 "+fmt(vat)+"원";
  if(source.movement_id){
    const info=side==="sale"&&recoveryInfo?.(source);
    if(!Number.isSafeInteger(info?.available)||info.available<0)summary+=" · 회수 수량 별도 확인";
    else{
      summary+=" · 회수분 중 반입 가능 합계 "+count(Math.min(left,info.available));
      if(info.selected!==undefined)summary+=Number.isSafeInteger(info.selected)&&info.selected>0&&info.selected<=info.available?
        " · 선택 회수 건 한도 "+count(Math.min(left,info.selected)):" · 선택 회수 건 재확인 필요";
    }
  }
  return {id,side,party,sku:product.id,reference:source.reference,summary};
}

const slipReferenceLabels=new Map([
  ["contains","번호 부분 일치"],["voucher","전표번호 전체 일치"],["line","행번호 전체 일치"]
]);

function slipReferenceLabel(query){
  return query.ref?.trim()?slipReferenceLabels.get(query.refMode||"contains"):"";
}

// Compare the two identifiers separately. A single-line slip uses one number
// for both. Never match the decorated print label or inherit another line's ID.
function slipReferenceMatcher({ref,refMode="contains",includeReturns}){
  const value=ref?.trim();
  if(!value)return ()=>true;
  const term=value.toLowerCase();
  function matches(voucher,line){
    if(refMode==="voucher")return voucher===value;
    if(refMode==="line")return line===value;
    return refMode==="contains"&&(line?.toLowerCase().includes(term)||voucher?.toLowerCase().includes(term));
  }
  return row=>matches(row.voucher_ref||row.reference,row.reference)||
    (includeReturns&&row.returnSource&&matches(row.returnSource,row.returnLineRef||row.returnSource));
}

const itemDirections=new Map([
  ["","모두"],["sale","출고(매출·반입)"],["purchase","입고(매입·반출)"],
  ["out","출고 방향"],["in","입고 방향"]
]);

// A returned item moves in the opposite stock direction but stays on its original book side.
function slipDirectionMatches(row,direction){
  if(direction==="sale"||direction==="purchase")
    return isItemSlip(row)&&(row.kind===direction||row.kind===direction+"_return");
  return !direction||row.direction===direction;
}

const hasSlipGoods=row=>!row.book_id&&!row.credit_source_id&&!row.reportCharge&&!row.chargeIssue;

function matchesVoucherParty(row,party){
  return row.party_id===party.id&&(row.kind===party.side||row.kind===party.side+"_return");
}

function slipPartyCode(book){
  return /^거래처코드[:：](.*)$/u.exec(book?.trim()||"")?.[1].trim();
}

export function findSlips(index,query,specs){
  const exactParty=slipPartyCode(query.book);
  if(exactParty==="")return [];
  const origin=query.returnOrigin;
  const identity=baljuIdentityMatcher(query);
  const reference=slipReferenceMatcher(query);
  const limits=slipBounds(query.amount,query.percent);
  if(limits.error)return [];
  const clean=s=>String(s??"").trim().toLowerCase();
  const has=(s,term)=>!term||clean(s).includes(clean(term));
  function categoryMatch(row){
    const {category,categoryKind}=query;
    if(!categoryKind&&!category)return true;
    const labels=voucherCategories(row);
    if(!labels.length)return !clean(category)&&(!categoryKind||categoryKind==="none");
    return labels.some(c=>(!categoryKind||categoryKind===c.kind)&&has(c.name,category));
  }
  const rows=index.filter(r=>
    (!origin||r.party_id===origin.party&&r.sku_id===origin.sku&&
      (r.kind===origin.side&&r.id===origin.id||r.kind===origin.side+"_return"&&r.target_id===origin.id&&r.returnSource))&&
    (!query.historyUnit||r.unit===query.historyUnit)&&
    (!query.historyAlias?.trim()||has(historyAlias(r),query.historyAlias))&&
    has(specs?.get(r.sku_id),query.currentSpec)&&
    (identity(r)||(query.includeReturns&&r.returnIdentity&&identity(r.returnIdentity)))&&
    (!query.voucherParty||matchesVoucherParty(r,query.voucherParty))&&
    (!query.from||r.effective_on>=query.from)&&(!query.to||r.effective_on<=query.to)&&
    slipDirectionMatches(r,query.direction)&&(!query.kind||r.kind===query.kind)&&
    (limits.low==null||r.gross>=limits.low&&r.gross<=limits.high)&&
    reference(r)&&
    has(r.account,query.account)&&has(r.memo,query.memo)&&
    (!clean(query.internalNote)||internalSearchValues(r).some(value=>has(value,query.internalNote)))&&
    categoryMatch(r)&&
    (exactParty!==undefined?r.party_code===exactParty:has([r.party,r.party_code,r.book].join(" "),query.book))&&
    (query.pickedSku==null||r.sku_id===query.pickedSku)&&
    (!query.code||clean(r.code)===clean(query.code))&&
    (!query.product||tradeSearchNames(r.product,r.creditCharge||r.originInfo?.charge).some(name=>has(name,query.product))));
  // Activity arrives newest first, including the posting sequence within each day.
  if(query.order==="first")return rows.reverse();
  return sortSlipRows(rows,query.order);
}

function sortSlipRows(rows,order,noteValue=row=>internalSearchValues(row)[0]||row.journalNote){
  const compare=(a,b)=>String(a??"").localeCompare(String(b??""),"ko",{numeric:true});
  const party=(a,b)=>compare(a.party||a.book,b.party||b.book)||compare(a.party_code,b.party_code);
  const direction={in:0,out:1,credit:2};
  const type=(a,b)=>direction[a.direction]-direction[b.direction]||compare(a.type,b.type);
  const note=sign=>(a,b)=>{
    const first=noteValue(a),second=noteValue(b);
    return Number(!first)-Number(!second)||sign*compare(first,second);
  };
  const goods=(key,sign)=>(a,b)=>{
    const missing=row=>!hasSlipGoods(row)||row[key]==null;
    if(missing(a)||missing(b))return Number(missing(a))-Number(missing(b));
    return sign*(a[key]-b[key]);
  };
  const sorts={
    party,partyDesc:(a,b)=>party(b,a),type,typeDesc:(a,b)=>type(b,a),
    quantity:goods("quantity",-1),quantityAsc:goods("quantity",1),
    // The displayed amount already includes the signs for returns and reversals.
    amountAsc:(a,b)=>a.amount-b.amount,amountDesc:(a,b)=>b.amount-a.amount,
    price:goods("price",-1),priceAsc:goods("price",1),note:note(1),noteDesc:note(-1)
  };
  return Object.hasOwn(sorts,order)?rows.sort(sorts[order]):rows;
}

// Select the requested window before ordering its rows for display and print.
// Keep the existing order within a date, including same-day cancellation pairs.
function sortSlipWindow(rows,order,noteValue){
  if(order!=="first"&&order!=="last")return sortSlipRows(rows,order,noteValue);
  const sign=order==="first"?1:-1;
  return rows.sort((a,b)=>a.effective_on===b.effective_on?0:a.effective_on<b.effective_on?-sign:sign);
}

// After filtering, F8 takes the most recent postings before applying column
// order. Only text shown in the internal note cell may determine its sort.
export function slipResultWindow(found,query){
  const limit=Number(query.count==="custom"?query.limit:query.count)||found.length;
  const shown=found.slice(0,limit);
  if(query.productHistory||query.pickerHistory)
    return sortSlipWindow(shown,query.order,row=>internalSearchValues(row)[0]);
  return shown;
}

// Ledger quantities use the business date of each posting or reversal.
// Count each SKU voucher once even if inventory came from a separate shipment.
const itemKinds=["sale","purchase","sale_return","purchase_return"];
const isItemSlip=r=>r.sku_id&&itemKinds.includes(r.kind)&&!r.cost_type&&!r.chargeIssue&&r.state!=="draft"&&r.state!=="discarded";
// The selected row carries the reversal direction, even if its voucher lines
// are the original records. Never use the outstanding balance as the gross.
export function tradeDirection(row){
  const returned=row?.kind==="sale_return"||row?.kind==="purchase_return";
  return (row?.factor===-1?-1n:1n)*(returned?-1n:1n);
}
function signedAmounts(row,direction){
  const gross=direction*BigInt(row.gross),tax=direction*BigInt(row.tax??0);
  return {net:gross-tax,tax,gross};
}
function signedItem(r){
  const sign=tradeDirection(r);
  return {quantity:sign*BigInt(r.quantity),...signedAmounts(r,sign)};
}
export function itemHistoryNet(row){
  if(!isItemSlip(row))return "";
  const {quantity,net,tax}=signedItem(row);
  return "순수량 "+esc(fmt(quantity)+(row.unit||""))+"<br>공급가액 "+amountHTML(net,true)+"<br>세액 "+amountHTML(tax,true);
}
export function itemSlipTotals(rows){
  const bucket=()=>({count:0,quantities:new Map(),net:0n,tax:0n,gross:0n});
  const groups=new Map(itemKinds.map(kind=>[kind,bucket()]));
  const sales=bucket(),purchases=bucket();
  for(const r of rows){
    if(!isItemSlip(r))continue;
    const {gross,tax,quantity}=signedItem(r);
    const unit=r.unit||"단위 미지정";
    for(const b of [groups.get(r.kind),r.kind.startsWith("sale")?sales:purchases]){
      b.count++;
      b.quantities.set(unit,(b.quantities.get(unit)??0n)+quantity);
      b.net+=gross-tax;
      b.tax+=tax;
      b.gross+=gross;
    }
  }
  return {groups,sales,purchases,count:sales.count+purchases.count};
}

// Keep party accounts and SKU identifiers separate even if display names coincide.
export function averageUnitPrice(net,quantity){
  if(quantity===0n)return "—";
  const amount=net<0n?-net:net,units=quantity<0n?-quantity:quantity;
  const cents=(amount*100n+units/2n)/units;
  const sign=cents>0n&&(net<0n)!==(quantity<0n)?"-":"";
  return sign+fmt(cents/100n)+(cents%100n?"."+String(cents%100n).padStart(2,"0").replace(/0$/,""):"");
}

export function itemReportGroups(index,{from,to,party,sku,mode,average}){
  const rows=index.filter(r=>isItemSlip(r)&&(!from||r.effective_on>=from)&&(!to||r.effective_on<=to)&&
    (!party||r.party_id===party)&&(!sku||r.sku_id===sku));
  const transactions=mode==="transactions"||mode==="dayTransactions";
  const date=r=>mode==="daily"||mode==="dayTransactions"?r.effective_on:"";
  const groupKey=r=>JSON.stringify([date(r),r.party_id,r.sku_id,r.unit,r.kind]);
  const groups=new Map();
  if(!transactions||average)for(const r of rows){
    const day=date(r),key=groupKey(r);
    if(!groups.has(key))groups.set(key,{day,party:r.party,partyCode:r.party_code,code:r.code,
      product:r.product,unit:r.unit,kind:r.kind,count:0,quantity:0n,net:0n,tax:0n,gross:0n});
    const line=groups.get(key);
    const {quantity,net,tax,gross}=signedItem(r);
    line.count++;line.quantity+=quantity;line.net+=net;line.tax+=tax;line.gross+=gross;
  }
  if(average)for(const group of groups.values())group.average=averageUnitPrice(group.net,group.quantity);
  const totals=itemReportTotals(rows);
  if(transactions){
    const lines=rows.reverse().map(r=>({id:r.id,factor:r.factor,day:r.effective_on,party:r.party,partyCode:r.party_code,
      code:r.code,product:r.product,unit:r.unit,kind:r.kind,reference:r.reference,printedReference:printedVoucherNumber(r),price:r.price,
      ...(average?{average:groups.get(groupKey(r)).average}:{}),
      canceled:r.factor===-1,...signedItem(r)})).sort((a,b)=>a.day.localeCompare(b.day));
    return {lines,...totals};
  }
  const compare=(a,b)=>String(a??"").localeCompare(String(b??""),"ko",{numeric:true});
  const lines=[...groups.values()].sort((a,b)=>compare(a.day,b.day)||compare(a.partyCode,b.partyCode)||
    compare(a.code,b.code)||itemKinds.indexOf(a.kind)-itemKinds.indexOf(b.kind));
  return {lines,...totals};
}

// Use the already filtered history, before the detail display limit is applied.
export function historyBookSummary(found,q,aliasScope=""){
  const {lines,count,vouchers,reversals}=itemReportGroups(found,{mode:"period"});
  if(!count)return "";
  const cols=["거래처 · 코드","품목 · 구분","수량","공급가액","세액","합계"];
  return `<summary>품목 거래내역 · 거래처별 집계 · 검색 전체 ${fmt(count)}행<span> · 펼치면 집계만 인쇄</span></summary>
    <section class="ioSheet"><small>${esc([slipPrintConditions(q,"거래처 코드순"),aliasScope].filter(Boolean).join(" · "))} · 전표 ${fmt(vouchers)}건 · 취소 ${fmt(reversals)}행 · 반품과 취소 차감 · 원</small>
    <div class="ioLine ioHead">${cols.map(c=>"<span>"+c+"</span>").join("")}</div>
    ${lines.map(r=>`<div class="ioLine"><span data-label="거래처">${esc([r.party,r.partyCode].filter(Boolean).join(" · "))}</span>
      <span data-label="품목">${esc([r.code,r.product].filter(Boolean).join(" "))} · ${tradeLabel(r.kind,kinds[r.kind])}</span>
      <span data-label="수량">${fmt(r.quantity)} ${esc(r.unit||"")}</span>
      ${[r.net,r.tax,r.gross].map((v,i)=>`<span data-label="${cols[i+3]}" data-amount="${amountTone(fmt(v))}">${fmt(v)}</span>`).join("")}</div>`).join("")}</section>`;
}

function checkedSlipIndex(finance){
  const entries=journalEntryIndex(finance);
  const issue=activityDateIssue(finance.activity,entries);
  if(!issue)return slipIndex(finance,entries);
  // A lookup can also open over an unsaved entry. Keep the editor and its focus.
  const warning=document.createElement("dialog");
  warning.setAttribute("aria-label","거래내역 확인 필요");
  warning.innerHTML='<p role="alert">'+esc(issue)+'</p><p>입력 중인 내용을 확인한 뒤 장부를 다시 조회하세요.</p><form method="dialog"><button autofocus>닫기</button></form>';
  warning.onclose=()=>warning.remove();
  document.body.append(warning);
  warning.showModal();
  return null;
}

// An empty ledger or movement boundary means all available dates, not this month.
export function itemReportPeriod(initial,first,last,today){
  const {from,to}=initial;
  const month=today.slice(0,8)+"01";
  if(initial.movement||"from" in initial||"to" in initial){
    return {
      from:from||(first&&(!to||first<=to)?first:to||month),
      to:to||(last&&(!from||last>=from)?last:from||today)
    };
  }
  return {from:month,to:today};
}

export function itemReport(db,initial={}){
  if(!db.finance||document.querySelector("dialog[open]"))return;
  const today=db.asOf.slice(0,10),index=checkedSlipIndex(db.finance);
  if(!index)return;
  const modal=document.createElement("dialog");
  modal.id="tradePreview";
  modal.className="ioReport itemReport";
  modal.setAttribute("aria-label","입출품목 집계표");
  const options=(rows,label)=>rows.map(r=>`<option value="${esc(r.id)}">${esc(label(r))}</option>`).join("");
  modal.innerHTML=`<form class="buttons">
    <label>보고서<select name="mode"><option value="period">기간 거래 및 품목집계</option><option value="daily">일일 거래 및 품목집계</option>
      <option value="transactions">기간거래 내역서</option><option value="dayTransactions">일일거래 내역서</option></select></label>
    <label>시작일<input type="date" required name="from"></label><label>종료일<input type="date" required name="to"></label>
    <label>거래처 장부<select name="party"><option value="">전체 거래처</option>${options(db.parties,p=>
      p.name+" · "+p.code+" · "+({sale:"매출처",purchase:"매입처"}[p.trade_side]||"미분류"))}</select></label>
    <label>품목<select name="sku"><option value="">전체 품목</option>${options(db.finance.products,p=>p.code+" · "+p.name)}</select></label>
    <label>평균단가보고<select name="average"><option value="">표시 안 함</option><option value="yes">평균단가 표시</option></select></label>
    ${db.permissions.includes("erp_finance_view")?'<label>매출이익보고<select name="profit"><option value="">표시 안 함</option><option value="yes">발주모아 대조분 · 화면 전용</option></select></label>':""}
    <div><button type="button" data-today>오늘</button><button type="button" data-month>이번 달</button>
      <button type="button" data-all-dates title="조회 가능한 전체 확정 품목 전표의 첫날부터 마지막 날까지">전체 기간</button>
      <button type="button" data-item-xlsx title="거래내역 엑셀" hidden disabled>엑셀</button>
      <button type="submit" class="primary">인쇄</button><button type="button" data-close>닫기</button></div>
    <small data-item-note role="status" hidden></small>
    </form><section></section>`;
  const form=modal.querySelector("form"),f=form.elements,body=modal.querySelector("section");
  const print=modal.querySelector("[type=submit]");
  const month=today.slice(0,8)+"01";
  const excel=form.querySelector("[data-item-xlsx]"),note=form.querySelector("[data-item-note]");
  // An open ledger or movement range must include historical slips, even across months.
  let first="",last="";
  for(const row of index){
    if(!isItemSlip(row)||!row.effective_on)continue;
    if(!first||row.effective_on<first)first=row.effective_on;
    if(row.effective_on>last)last=row.effective_on;
  }
  const period=itemReportPeriod(initial,first,last,today);
  f.from.value=period.from;
  f.to.value=period.to;
  const allDates=form.querySelector("[data-all-dates]");
  allDates.disabled=!first;
  allDates.onclick=()=>{f.from.value=first;f.to.value=last;draw();};

  if(initial.party==="choose")f.party.add(new Option("거래처 코드 선택","choose"),0);
  if(initial.sku==="choose")f.sku.add(new Option("품목 코드 선택","choose"),0);
  f.party.value=initial.party||"";
  f.sku.value=initial.sku||"";
  f.mode.value=initial.daily?"daily":"period";
  // Only the display option follows the signed-in user on this browser.
  const optionKey=name=>"erp.itemReport."+name+".v1."+db.actor;
  const preferences=[f.average,f.profit].filter(Boolean);
  if(db.actor)for(const field of preferences)try{
    field.value=localStorage.getItem(optionKey(field.name))==="yes"?"yes":"";
  }catch{}
  function draw(){
    const q=Object.fromEntries(new FormData(form));
    print.disabled=true;
    excel.hidden=note.hidden=true;
    excel.disabled=true;
    excel.onclick=null;
    if(q.party==="choose"||q.sku==="choose"){
      body.textContent="장부를 구분할 수 있도록 거래처와 품목 코드를 선택하세요.";
      return;
    }
    const error=slipPeriodError(f.from,f.to);
    if(error||!q.from||!q.to||q.party===undefined||q.sku===undefined){
      body.textContent=error?.message||"조회할 날짜와 거래처·품목을 확인하세요.";
      return;
    }
    const {lines,count,sales,purchases,vouchers,reversals}=itemReportGroups(index,q);
    const transactions=q.mode==="transactions"||q.mode==="dayTransactions",dated=transactions||q.mode==="daily";
    if(transactions&&count&&db.permissions.includes("erp_finance_write")){
      excel.hidden=note.hidden=false;
      excel.disabled=count>300;
      note.textContent=count>300?"엑셀은 최대 300행입니다. 조회 범위를 줄이세요.":"엑셀은 거래별 원본 단가와 수량·금액만 출력합니다. 평균단가·소계 제외";
      excel.onclick=async()=>{
        const inputs=[...form.querySelectorAll(":enabled:not(option)")];
        for(const el of inputs)el.disabled=true;
        note.textContent="엑셀 준비 중";
        try{
          await downloadSheet({op:"ledger_xlsx",itemReport:"lines",memoMode:"hide",detail:true,
            actor:db.actor,rows:lines.map(r=>[r.id,r.factor])});
          note.textContent="거래내역 "+fmt(count)+"행 · 평균단가·소계 제외";
        }catch(err){note.textContent=err.message;}
        finally{for(const el of inputs)el.disabled=false;}
      };
    }
    const columns=[...(dated?["일자"]:[]),"거래처 · 코드","품목코드 · 품목명","구분",...(transactions?["전표번호","단가"]:["상세행 수"]),...(q.average?["평균단가"]:[]),"수량","공급가액","세액","합계"];
    const tr=(cells,kind)=>"<tr>"+journalPrintCells(columns,cells,kind)+"</tr>";
    const closing=(name,t)=>tr([...(dated?[""]:[]),transactions?name+" · "+fmt(t.count)+"행":name,"","",...(transactions?["",""]:[fmt(t.count)]),
      ...(q.average?[""]:[]),
      Array.from(t.quantities,([unit,qty])=>fmt(qty)+" "+unit).join(" / ")||"—",fmt(t.net),fmt(t.tax),fmt(t.gross)]);
    body.innerHTML=`<h2>${transactions?f.mode.selectedOptions[0].text:"입출품목 집계표 · "+(dated?"일일":"기간")}</h2>
      <p>${esc(q.from)} ~ ${esc(q.to)}　${esc(f.party.selectedOptions[0].text)}　${esc(f.sku.selectedOptions[0].text)}　전표 ${fmt(vouchers)}건 · 상세 ${fmt(count)}행${reversals?" · 취소 "+fmt(reversals)+"행 포함":""}</p>
      <p>전 창고 장부 기준 · 장부에만 반영한 품목 포함 · 취소와 반품은 차감 · 금액 단위 원</p>`;
    if(q.average)body.insertAdjacentHTML("beforeend","<p>평균단가 · "+(q.mode==="daily"||q.mode==="dayTransactions"?"일별":"기간 전체")+
      " 거래처·품목·단위·거래구분별 공급가액 합계 ÷ 수량 합계 · 소수 둘째 자리까지 반올림 · 수량 0은 —</p>");
    if(!count){
      body.insertAdjacentHTML("beforeend",'<p role="status">선택한 기간에 해당하는 확정 품목 전표가 없습니다.</p>');
      return;
    }
    if(q.profit==="yes"&&db.permissions.includes("erp_finance_view")){
      body.insertAdjacentHTML("beforeend",`<aside data-item-profit>
        <strong>매출이익보고 · 조회 기간 합계</strong>
        <p>내부 조회용 · 인쇄 및 엑셀 제외 · 선택한 거래처와 품목에 연결된 발주모아 매입·매출을 대조합니다.</p>
        ${matchedCostSummary(db.finance,q.from,q.to,q)}</aside>`);
    }
    body.insertAdjacentHTML("beforeend","<div><table><thead><tr>"+columns.map(h=>"<th>"+esc(h)+"</th>").join("")+"</tr></thead><tbody>"+
      lines.map((r,i)=>(q.mode==="dayTransactions"&&lines[i-1]?.day!==r.day?
        '<tr class="ioDay"><th colspan="'+columns.length+'">'+esc(r.day)+' 거래내역</th></tr>':"")+
        tr([...(dated?[r.day]:[]),[r.party,r.partyCode].filter(Boolean).join(" · "),r.code+" · "+r.product,
        (r.canceled?"취소 · ":"")+kinds[r.kind],...(transactions?[r.printedReference,fmt(r.price)]:[fmt(r.count)]),
        ...(q.average?[r.average]:[]),
        fmt(r.quantity)+" "+(r.unit||"단위 미지정"),fmt(r.net),fmt(r.tax),fmt(r.gross)],r.kind)).join("")+
      '</tbody><tbody class="ioFoot">'+closing("순매출",sales)+closing("순매입",purchases)+"</tbody></table></div>");
    print.disabled=false;
  }
  form.onchange=e=>{
    if(db.actor&&preferences.includes(e.target))try{
      const key=optionKey(e.target.name);
      if(e.target.value==="yes")localStorage.setItem(key,"yes");
      else localStorage.removeItem(key);
    }catch{}
    draw();
  };
  form.oninput=e=>{if(e.target.type==="date")draw();};
  form.onsubmit=e=>{e.preventDefault();draw();if(!print.disabled)window.print();};
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.querySelector("[data-today]").onclick=()=>{f.from.value=f.to.value=today;draw();};
  modal.querySelector("[data-month]").onclick=()=>{f.from.value=month;f.to.value=today;draw();};
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  draw();
  modal.showModal();
}

export function matchedCostSummary(finance,from,to,{party,sku}={}){
  // Match full order lines first. Filtering raw postings by one party would hide the other side.
  const {lines}=analyze(finance,from||"0001-01-01",to||"9999-12-31");
  const t=margins(lines.filter(line=>line.base.sku_id&&(!sku||line.base.sku_id===sku)&&
    (!party||line.seller?.party_id===party||line.supplier?.party_id===party)));
  if(!t.count)return "매입과 매출이 일치하는 품목 주문이 없어 원가를 계산할 수 없습니다. 확인 필요 "+fmt(t.check)+"건";
  return `대조 완료 ${fmt(t.count)}건 · 확인 필요 ${fmt(t.check)}건 제외 · 공급가 기준 (배송비·수수료 제외)
    <div class="ioLine costRow"><span>매출총액</span><span data-label="금액" data-amount="${amountTone(t.matched)}">${fmt(t.matched)}원</span><span data-label="비율">100.00%</span></div>
    <div class="ioLine costRow"><span>매출원가</span><span data-label="금액" data-amount="${amountTone(t.cost)}">${fmt(t.cost)}원</span><span data-label="비율">${rate(t.cost,t.matched)}</span></div>
    <div class="ioLine costRow"><span>매출차익</span><span data-label="금액" data-amount="${amountTone(t.profit)}">${fmt(t.profit)}원</span><span data-label="비율">${t.rate}</span></div>`;
}

function itemReportTotals(items){
  return {...itemSlipTotals(items),vouchers:ledgerVoucherCount(items),reversals:items.filter(r=>r.factor===-1).length};
}

export function renderItemSlipTotals(rows,periodOnly=false,returnHistory=false){
  const {groups,sales,purchases,count,vouchers,reversals}=itemReportTotals(rows.filter(isItemSlip));
  if(!count)return {html:"",vouchers,count};
  const labels=["구분","상세행 수","거래 수량","공급가액","세액","합계"];
  const line=(label,b,kind="")=>{
    const quantities=Array.from(b.quantities,([unit,q])=>fmt(q)+" "+unit);
    const cells=[tradeLabel(kind,label),fmt(b.count),esc(quantities.join(" / ")||"—"),fmt(b.net),fmt(b.tax),fmt(b.gross)];
    return `<div class="ioLine${kind?"":" ioTotal"}">${cells.map((v,i)=>
      `<span data-label="${labels[i]}"${i>=3?' data-amount="'+amountTone(v)+'"':""}>${v}</span>`).join("")}</div>`;
  };
  const html=`<summary>입출구분별 집계 · ${periodOnly?"기간 전체 · ":""}품목 전표 ${fmt(vouchers)}건 · 상세 ${fmt(count)}행${reversals?" · 취소 "+fmt(reversals)+"행 포함":""}　순매출 ${amountHTML(sales.net,true)} · 순매입 ${amountHTML(purchases.net,true)} (세액 별도)</summary>
    <div class="ioSheet"><small>${periodOnly?"기간 전체 · 품목 및 거래처 조건 제외":"검색 결과 전체"} · ${returnHistory?"확정 전표만 집계합니다. 반품 가능 수량은 초안과 회수 내역을 반영한 입력창 한도를 확인하세요.":"품목 없는 거래와 입출금 제외 · 장부만 처리한 품목 포함"} · 반품과 취소는 차감</small>
    <div class="ioLine ioHead">${labels.map(h=>"<span>"+h+"</span>").join("")}</div>
    ${Array.from(groups,([kind,b])=>line(kinds[kind],b,kind)).join("")}
    ${line("순매출",sales)}${line("순매입",purchases)}
    <small>매출 부가세 ${amountHTML(sales.tax,true)}　매입 부가세 ${amountHTML(purchases.tax,true)} · 거래 수량은 실재고 증감과 다를 수 있습니다.</small></div>`;
  return {html,vouchers,count};
}

// An unfinished native date can have an empty value without being an open-ended filter.
export function slipPeriodError(from,to,priceThrough=""){
  for(const [field,input,label] of [["from",from,"시작일"],["to",to,"종료일"]]){
    if(input.validity.badInput||input.value&&input.value.length!==10)
      return {field,message:label+"의 연도와 월, 일을 확인하세요."};
  }
  if(priceThrough&&(from.value>priceThrough||to.value>priceThrough))
    return {field:from.value>priceThrough?"from":"to",
      message:"인쇄 단가 기준일 "+priceThrough+"까지 조회할 수 있습니다. 이후 거래는 전체 거래내역을 선택하세요."};
  if(from.value&&to.value&&from.value>to.value)
    return {field:"to",message:"시작일과 종료일을 확인하세요. 종료일이 시작일보다 빠릅니다."};
}

// A direction can hide the current voucher across several redraws, even with no rows.
const missingSlip=Symbol("missing signed slip");
export function resumeSlip(index,{id,factor}){
  // Keep the signed entry from the full current index when newer rows push it out of view.
  const matches=index.filter(row=>row.id===id&&row.factor===factor);
  return matches.length===1?matches[0]:missingSlip;
}

export function slipSelection(entry,direction,shown){
  if(entry===missingSlip)return {index:-1,reason:"missing"};
  const index=shown.indexOf(entry);
  if(!entry||index>=0)return {index};
  if(!slipDirectionMatches(entry,direction))return {index,reason:"direction"};
  return shown.length?{index,reason:"limit"}:{index};
}

// Enter applies the display limit, not the form's default search or row selection.
export function slipLimitKey(e){
  if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.altKey||e.ctrlKey||
    e.shiftKey||e.metaKey||e.getModifierState?.("AltGraph"))return;
  if(e.key==="Enter")return e.repeat?"keep":"apply";
  if(e.key==="ArrowUp")return "more";
  if(e.key==="ArrowDown")return "less";
}

// Keep only the display options. Search terms and the selected product stay in the dialog.
export function itemSearchOptions(value,itemTab=false){
  const count=["1","10","50","100","500","0","custom"].includes(value?.count)?value.count:"10";
  const limit=String(value?.limit??"");
  const allowed=itemTab?itemDirections.has(value?.direction):["","in","out","credit"].includes(value?.direction);
  const direction=allowed?value.direction:null;
  return {count,limit:/^[1-9]\d{1,3}$/.test(limit)?limit:"10",direction};
}

// Describe the full result, even when the display limit leaves only one product on paper.
export function historyPrintScope(found,shown,query,orderLabel){
  if(!shown.length)return "";
  const products=new Map(found.filter(r=>r.code).map(r=>[r.code,r.product]));
  const single=products.size===1&&found.every(r=>r.code);
  const title=single?[found[0].code,found[0].product].filter(Boolean).join(" "):
    products.size?fmt(products.size)+"개 품목"+(found.some(r=>!r.code)?" 외":""):"전표";
  const detail=slipVoucherScope(shown);
  const heading="["+title+"] 거래내역 · 검색 "+slipWindowRange(shown,found)+" 출력\n"+
    slipPrintConditions(query,orderLabel)+(detail?"\n출력분 · "+detail:"");
  if(!(query.productHistory||query.pickerHistory)||!query.count)return heading;
  const limit=query.count==="custom"?query.limit:query.count;
  const {sales,purchases}=itemSlipTotals(shown);
  const amounts=[],details=[];
  for(const [label,group] of [["순매출",sales],["순매입",purchases]]){
    if(!group.count)continue;
    const units=Array.from(group.quantities,([unit,qty])=>fmt(qty)+" "+unit).join(" / ");
    amounts.push(label+" "+fmt(group.gross)+"원");
    details.push(label+" 수량 "+units+" · 공급가액 "+fmt(group.net)+"원 · 세액 "+fmt(group.tax)+"원");
  }
  return (query.pickerHistory?"내부용 · ":"")+heading+" · 자료 수 "+(limit==="0"?"모두":fmt(Number(limit))+slipWindowUnit(found))+
    (shown.length<found.length?" · 최근 거래 기준":"")+
    (amounts.length?"\n출력분 합계(세액 포함) · "+amounts.join(" · ")+"\n"+details.join("\n"):"");
}

export function slipPrintConditions(query,orderLabel){
  const period=query.from||query.to?(query.from||"처음")+" ~ "+(query.to||"끝"):"전체 기간";
  const labels=query.productHistory||query.pickerHistory?{out:"출고",in:"입고"}:{in:"입고·입금",out:"출고·출금",credit:"이월 차감"};
  const direction=(query.direction&&(query.itemTab?itemDirections.get(query.direction):labels[query.direction]))||"입출 전체";
  const filtered=["book","ref","memo","account","internalNote","category","categoryKind","amount","product","code"]
    .some(key=>query[key]?.trim());
  const scope=[period,direction,kinds[query.kind],orderLabel,filtered?"추가 검색 조건 적용":""].filter(Boolean);
  if(query.pickedSku!=null)scope.push("선택 품목만");
  const exactParty=slipPartyCode(query.book);
  if(exactParty)scope.push("거래처코드 전체 일치");
  if(query.voucherParty?.side==="sale")scope.push("현재 매출처");
  else if(query.voucherParty?.side==="purchase")scope.push("현재 매입처");
  else if(query.partyScope===""&&!exactParty)scope.push("전체 거래처");
  const reference=slipReferenceLabel(query);
  if(reference)scope.push(reference);
  if(query.linkedAccount)scope.push("연결 계정 조건 적용 · 금액은 전표 행 합계");
  if(query.historyUnit)scope.push("현재 품목 단위 "+query.historyUnit);
  if(query.currentSpec?.trim())scope.push("현재 규격 조건 적용");
  if(query.historyAlias?.trim())scope.push("전용 별칭 조건 적용");
  if(query.baljuOrder?.trim()||query.baljuLine?.trim())scope.push("발주모아 번호 조건 적용");
  if(includesLinkedReturns(query))scope.push(query.linkedCharge?"원전표 연결 반품·비용 감액 포함":"원전표 연결 반품 포함");
  return scope.join(" · ");
}

function includesLinkedReturns(query){
  return query.includeReturns&&(query.ref?.trim()||query.baljuOrder?.trim()||query.baljuLine?.trim());
}

export function singlePrintItem(mode,found){
  const first=found[0];
  return mode==="item"&&!!first?.code&&found.every(row=>
    row.code===first.code&&row.product===first.product&&row.sku_id===first.sku_id);
}

const groupedSlip=r=>r.settlement_group||r.voucher_ref&&r.manual_group;

const slipWindowUnit=found=>found.some(groupedSlip)?"행":"건";

function slipWindowRange(rows,found){
  const unit=slipWindowUnit(found);
  return fmt(found.length)+unit+" 중 "+fmt(rows.length)+unit;
}

// Search and print show individual lines, even for a shared voucher.
// Never pull a hidden amount from its head or merge a refund into a sale.
function slipVoucherScope(rows,settlementHeads){
  if(!rows.some(groupedSlip))return "";
  const count="전표 "+fmt(ledgerVoucherCount(rows))+"건 · 상세 "+fmt(rows.length)+"행";
  const partial=journalPartialNote(rows.map(entry=>({entry})),settlementHeads,"포함");
  return partial?count+" · "+partial:count;
}

export function slipWindowDetail(mode,rows,settlementHeads){
  const scope=slipVoucherScope(rows,settlementHeads);
  if(!scope)return "";
  const parts=[esc(scope)];

  if(mode!=="item"){
    const sums=new Map();
    for(const row of rows){
      const label=kinds[row.kind];
      const signed=BigInt(row.gross)*BigInt(journalSign(row));
      sums.set(label,(sums.get(label)??0n)+signed);
    }
    for(const [label,sum] of sums)parts.push(esc(label)+" "+amountHTML(sum,true));
  }
  return parts.join(" · ");
}

export function slipPrintTitle(mode,rows,found,tabbed=false){
  if((mode==="all"&&!tabbed)||!rows.length)return "";
  let title=mode==="all"?"통합검색 결과":"거래검색 결과";
  if(mode==="item"){
    const products=new Set(found.map(row=>JSON.stringify([row.sku_id,row.code,row.product])));
    const first=found[0];
    const item=singlePrintItem(mode,found)?[first.code,first.product].filter(Boolean).join(" "):fmt(products.size)+"개 품목";
    title=`[${item}] 거래내역리스트`;
  }
  return `${title} · 검색 ${slipWindowRange(rows,found)} 출력`;
}

const slipOrders=new Map([
  ["날짜",["first","last"]],["장부명 · 코드",["party","partyDesc"]],
  ["구분",["type","typeDesc"]],["수량",["quantityAsc","quantity"]],
  ["단가",["priceAsc","price"]],["금액",["amountAsc","amountDesc"]],["참고사항 · 내부용",["note","noteDesc"]]
]);

export function itemHistoryOrder(value,productHistory=false){
  for(const pair of slipOrders.values())if(pair.includes(value))return value;
  return productHistory?"first":"last";
}

// Trade and combined searches share their retrieval order. Item search has its own.
export function resetSlipDisplayOrders(orders,mode){
  if(mode==="item")orders.delete("item");
  else{
    orders.delete("trade");
    orders.delete("all");
  }
}

export function slipHeaderOrder(title,order){
  const choices=slipOrders.get(title==="거래일자"?"날짜":title==="거래처명"?"장부명 · 코드":title);
  if(!choices)return null;
  const [asc,desc]=choices;
  return {next:order===asc?desc:asc,direction:order===asc?"ascending":order===desc?"descending":null};
}

export function slipColumns(mode,showNotes){
  const head=["날짜","장부명 · 코드","구분"];
  const notes=showNotes||mode==="item"?["참고사항 · 내부용"]:[];
  const detail=["계정과목","품목코드 · 품목명"];
  const prices=["수량","단가"];
  if(mode==="productHistory")return ["거래일자","거래처명","구분",...prices,"참고사항 · 내부용",...detail,"적요","금액"];
  return mode==="item"?[...head,...prices,...notes,...detail,"적요"]:
    [...head,...notes,...detail,...(mode==="trade"?[]:prices),"적요","금액"];
}

// F8 pins a finance product by ID. Stock IDs belong to warehouses, so only
// a unique, case-exact catalog code may connect it to a current recipe.
export function selectedKitHint(db,item){
  if(!item?.code||!item.id||!db.permissions?.includes("erp_view"))return "";
  const products=db.finance.products.filter(p=>p.code===item.code);
  if(products.length!==1||products[0].id!==item.id)return "";
  const kit=db.stock?.some(s=>s.code===item.code&&db.componentRecipes?.[s.id]?.parts?.length);
  return kit?"세트 구성 창고의 출고는 구성품별 수불내역에서 확인하세요.":"";
}

// Use the unfiltered, ID-pinned index, never the visible page of results.
export function emptySelectedHistory(item,index,party){
  if(!index.length)return "["+item.name+"]의 확정 거래내역이 없습니다.";
  if(party&&!index.some(row=>matchesVoucherParty(row,party))){
    const side=party.side==="sale"?"매출처":"매입처";
    return "현재 "+side+"에 이 품목의 확정 거래내역이 없습니다. 조회 거래처를 전체 거래처로 바꿔 확인하세요.";
  }
  return "조건에 맞는 확정 전표가 없습니다. 이 품목의 거래내역은 있습니다. 기간과 검색 조건을 확인하세요.";
}

export function sameProductHistoryScope(scope,resume,finance){
  if(!scope||!resume.productScope||!scope.stockId||!scope.code)return false;
  if(["stockId","code","side","partyId","partyCode"].some(k=>scope[k]!==resume.productScope[k]))return false;
  const term=resume.query.code?.trim().toLowerCase();
  if(term){
    const matches=finance.products.filter(p=>p.code?.trim().toLowerCase()===term);
    if(matches.length!==1||!resume.skuId||matches[0].id!==resume.skuId)return false;
  }
  // A missing signed posting is handled by resumeSlip. A reassigned item
  // cannot be used to resume a search for the former item.
  return !finance.entries.some(row=>row.id===resume.id&&row.sku_id!==resume.skuId);
}

export function emptyProductHistory(db,index,code){
  const key=code?.trim().toLowerCase();
  if(!key)return "";
  const same=row=>row.code?.trim().toLowerCase()===key;
  const stock=(db.stock||[]).filter(same);
  if(!stock.length||index.some(same))return "";
  const kit=stock.some(row=>db.componentRecipes?.[row.id]?.parts?.length);
  return "["+stock[0].name+"]의 확정 거래내역이 없습니다."+
    (kit?" 세트 출고는 구성품별 수불내역에서 확인하세요.":"");
}

// The print preview and its F8 source must agree on the party, item and cutoff.
function eligiblePrintPrice(r,side,party,through){
  return r.kind===side&&r.sku_id&&r.party_id&&!r.cost_type&&r.state==="posted"&&!r.reversal_id&&
    r.factor!==-1&&r.trade_date&&r.trade_date<=through&&(!party||r.party_id===party);
}
export function printPriceHistory(rows,basis,scope){
  if(!basis||scope==="all")return rows;
  return rows.filter(r=>r.factor===1&&r.sku_id===basis.sku&&eligiblePrintPrice(r,basis.side,basis.party,basis.through)&&
    (scope==="eligible"||!!basis.entry&&r.id===basis.entry));
}

// Use verified postings from the same snapshot as the search, without
// copying the original transaction's accounts onto a return or a payment.
export function slipAccountIndex(rows){
  const options=new Map(),byRow=new Map();
  for(const row of rows){
    const sides=journalSides(row);
    if(!sides)continue;
    const lines=[...sides.debit,...sides.credit];
    if(lines.some(line=>!line.key))continue;
    byRow.set(row,lines.map(line=>line.key));
    for(const {key,label} of lines)options.set(key,key.startsWith("book:")?"장부 · "+label:label);
  }
  return {
    options,
    incomplete:byRow.size!==rows.length,
    match(candidates,key){
      if(!key)return candidates;
      // Never present a partial list as a complete account lookup.
      if(candidates.some(row=>!byRow.has(row)))return null;
      return candidates.filter(row=>byRow.get(row).includes(key));
    }
  };
}

// An opening balance is a warehouse reference, never a posted voucher.
// Keep it outside the results, selection, item totals and print data.
function openingViewer(data){
  return data?.actor!=null&&Array.isArray(data.permissions)&&
    data.permissions.includes("erp_view")&&data.permissions.includes("erp_finance_view");
}

export function slipOpeningStocks(db,q,pinned=null){
  const code=q.code?.trim().toLowerCase();
  if(!code||!openingViewer(db)||!Array.isArray(db.stock))return [];
  const products=db.finance.products.filter(p=>p.code.toLowerCase()===code);
  if(products.length!==1)return [];
  const p=products[0],profile=db.itemProfiles?.find(i=>i.code===p.code);
  if(pinned&&(!pinned.id||p.id!==pinned.id||p.code!==pinned.code))return [];
  if((q.historyUnit&&p.unit!==q.historyUnit)||
    !p.name.toLowerCase().includes(q.product?.trim().toLowerCase()||"")||
    !(profile?.specification||"").toLowerCase().includes(q.currentSpec?.trim().toLowerCase()||""))return [];
  return db.stock.filter(s=>s.code===p.code);
}

export function slipOpeningLines(db,stocks,result,showOpeningPrice=true){
  const rows=result?.balances;
  if(!stocks.length||!openingViewer(db)||!openingViewer(result)||result.actor!==db.actor||
    !Array.isArray(rows)||rows.length!==stocks.length)return null;
  const seen=new Set(),lines=[];
  for(const [i,s] of stocks.entries()){
    const b=rows[i];
    if(!b||!s.id||seen.has(s.id)||b.id!==s.id||b.code!==s.code||b.name!==s.name||b.warehouse!==s.warehouse||
      b.unit!==s.unit||!Number.isSafeInteger(b.opening)||b.opening<0||b.opening>99999999)return null;
    seen.add(s.id);
    const kit=db.componentRecipes?.[s.id]?.parts?.length;
    lines.push(b.warehouse+" · 기초재고 "+fmt(b.opening)+b.unit+
      (kit?" (세트 본품 기준 · 구성품으로 만들 수 있는 수량 제외)":""));
  }
  // A catalogue opening value is not a trade price in the item picker.
  const profiles=showOpeningPrice?db.itemProfiles?.filter(i=>i.code===stocks[0].code):null;
  const price=profiles?.length===1?profiles[0].opening_price:null;
  if(Number.isSafeInteger(price)&&price>=0)lines.push("품목대장 조회 당시 기초재고가 "+fmt(price)+"원");
  return lines;
}

function openingReference(db,api,stocks,showOpeningPrice){
  const panel=document.createElement("p"),button=document.createElement("button"),note=document.createElement("span");
  panel.dataset.openingInfo="";
  panel.dataset.internalNote="";
  button.type="button";
  button.dataset.slipOpening="";
  button.textContent="기초재고 조회";
  note.setAttribute("aria-live","polite");
  panel.style.overflowWrap="anywhere";
  panel.append(button," ",stocks[0].code+" · 기간·거래처와 관계없이 창고별 기초재고를 조회합니다. 전표 합계와 인쇄에서 제외됩니다.",note);
  button.onclick=async()=>{
    if(stocks.length>100){
      note.textContent=" 창고 100곳을 초과합니다. 재고관리에서 창고별로 확인하세요.";
      return;
    }
    button.disabled=true;
    note.textContent=" 조회 중…";
    try{
      const result=await api({op:"opening_list",actor:db.actor,ids:stocks.map(s=>s.id)});
      if(!panel.isConnected)return;
      const lines=slipOpeningLines(db,stocks,result,showOpeningPrice);
      if(!lines)throw new Error();
      note.replaceChildren();
      for(const line of lines)note.append(document.createElement("br"),line);
    }catch{
      note.textContent=" 기초재고를 확인할 수 없습니다. 목록을 새로고침해 주세요.";
    }finally{
      button.disabled=false;
    }
  };
  return panel;
}

export function slipFiltersRestored(query,restored){
  return Object.entries(query).every(([key,value])=>!value||restored.get(key)===value);
}

export function restoreSlipProduct(products,id,code){
  const matches=products.filter(product=>product.id===id);
  return matches.length===1&&code&&matches[0].code===code?matches[0]:null;
}

export function slipSearch(db,pick,code="",moves=null,alias=null,view={},pickerItem=null,origin="",api=null,ledgerResume=null){
  const printPicker=pickerItem&&view.fromPrint&&document.querySelector("#productPreview.choosingItems[open]:modal");
  const priceBasis=printPicker&&view.priceBasis;
  const privatePicker=pickerItem&&view.fromPrivateEditor&&view.fromItemPicker&&
    document.querySelector("#itemPicker[open]:modal")&&
    document.querySelector("#privateItemBook[open] .privateEdit:not([hidden]) select[name=sku]:enabled");
  if(!db.finance||document.querySelector(printPicker?"dialog[open]:not(#productPreview)":
    view.fromFile&&pickerItem&&view.fromVoucher?"dialog[open]:not(#moneyDialog):not(#baljuDialog)":
    privatePicker?"dialog[open]:not(#privateItemBook,#itemPicker)":pickerItem?
    "dialog[open]:not(#moneyDialog):not(#itemPicker)":"dialog[open]"))return;
  const tabbed=!code&&!moves&&!alias&&!pickerItem;
  const itemHistory=!!code&&!moves;
  let stockDetails;
  const specs=tabbed||itemHistory?currentProductSpecs(db):null;
  let mode=tabbed?"trade":"all";
  const all=checkedSlipIndex(db.finance);
  if(!all)return;
  const modal=document.createElement("dialog");
  const index=pickerItem?all.filter(r=>r.sku_id===pickerItem.id&&isItemSlip(r)):
    code&&!moves?all.filter(isItemSlip):all;
  const party=pickerItem&&(view.fromVoucher||view.fromItemPicker)&&["sale","purchase"].includes(view.side)&&view.voucherParty;
  const tradeBasis=party&&view.fromVoucher&&view.tradeBasis;
  const fixedItem=view.fromShipment||view.fromFile;
  const fixedPrior=fixedItem&&tradeBasis&&!tradeBasis.notice;
  const returnOrigin=party&&view.returnEntry&&returnHistoryScope(db.finance.entries,view.returnEntry,party.id,view.side,pickerItem,view.recoveryInfo);
  const productHistory=itemHistory&&!pickerItem;
  const kitHint=selectedKitHint(db,pickerItem);
  const pickerHistory=!!(pickerItem&&view.fromItemPicker&&db.permissions?.includes("erp_finance_view"));
  const linkedAccounts=tabbed?slipAccountIndex(index):null;
  const settlementHeads=new Map();
  if(tabbed)for(const r of db.finance.entries)if(r.settlement_group===r.id)settlementHeads.set(r.id,r);
  const linkedSearch=(tabbed||view.fromLedger||productHistory||printPicker||party||(pickerItem&&view.fromVoucher))&&
    index.some(r=>r.balju_order||r.freightOrder||r.balju_line||r.returnIdentity);
  modal.id="slipSearch";
  modal.setAttribute("aria-labelledby","slipTitle");
  const field=(name,title,type="search",attr="")=>`<label>${title}<input name="${name}" type="${type}" ${attr}></label>`;
  modal.innerHTML=`<h2 id="slipTitle">전표 검색</h2>
    <form>${tabbed?`<div class="slipModes" role="group" aria-label="전표 검색 방식">
      <button type="button" data-slip-mode="trade">거래검색</button>
      <button type="button" data-slip-mode="item">내역검색</button>
      <button type="button" data-slip-mode="all">통합검색</button>
      <button type="button" data-find-sku hidden>품목 찾기</button></div>`:""}<div class="slipFields">
      ${priceBasis?`<label>단가 조회 범위<select name="priceScope"><option value="source">인쇄 단가 근거 전표</option>
        <option value="eligible">같은 기준의 확정 이력</option><option value="all">전체 거래내역</option></select></label>`:""}
      ${field("from","시작일","date")}${field("to","종료일","date")}
      ${party?`<label>조회 거래처<select name="partyScope"><option value="">전체 거래처</option>
        <option value="current"${view.fromLedger||view.fromJournal||view.fromReturn||fixedItem&&!fixedPrior?" selected":""}>현재 ${view.side==="sale"?"매출처":"매입처"} · ${esc(party.code)} · ${esc(party.name)}</option>
        ${tradeBasis?`<option value="previous"${fixedPrior?" selected":""}>이전 단가 근거 · ${esc(party.code)} · ${esc(tradeBasis.through)} 기준</option>`:""}
        ${returnOrigin?`<option value="original">이 원전표와 반품 · ${esc(returnOrigin.reference)}</option>`:""}</select></label>`:""}
      ${field("book","장부·거래처","search",'placeholder="상호 또는 거래처코드:S1" title="거래처코드:S1로 정확히 찾기 · 대소문자 구분"')}${field("ref","전표번호","search",'placeholder="전표번호 또는 개별 행 번호"')}
      <label>번호 검색<select name="refMode" title="전체 일치는 대소문자를 구분합니다">
        ${Array.from(slipReferenceLabels,([key,label])=>`<option value="${key}">${label}</option>`).join("")}
      </select></label>
      ${(code||tabbed)&&!moves?`<label class="saveDirection"><input type="checkbox" name="includeReturns">${linkedSearch?"원전표·주문번호":"원전표 번호"}로 ${tabbed?"반품·감액 찾기":"반품도 찾기"}</label>`:""}
      ${linkedSearch?
        field("baljuOrder","발주모아 주문번호","search",'placeholder="전체 번호 일치" autocomplete="off"')+
        field("baljuLine","발주모아 주문행","search",'placeholder="고유번호 전체 일치" autocomplete="off"'):""}
      ${field("memo","적요검색어")}${field("account",tabbed?"대표 계정":"계정과목")}
      ${tabbed?`<label>연결 계정<select name="linkedAccount" title="해당 계정이 포함된 확정·취소 전표를 찾습니다">
        <option value="">전체</option>
        ${Array.from(linkedAccounts.options).sort((a,b)=>a[1].localeCompare(b[1],"ko"))
          .map(([key,label])=>`<option value="${esc(key)}">${esc(label)}</option>`).join("")}
        ${linkedAccounts.incomplete?'<option disabled>대조 필요 내역 있음</option>':""}
      </select></label>`:""}
      ${field("internalNote","내부 비고","search",'placeholder="품목 비고 · 품목 메모 · 전표 참고사항" autocomplete="off"')}
      ${field("category","적요범주명","search",'maxlength="40" placeholder="등록 당시 범주명"')}
      <label>적요구분<select name="categoryKind"><option value="">전체</option><option value="memo">적요범주</option>
        <option value="budget">예산범주</option><option value="none">미지정</option></select></label>
      ${field("code","품목코드")}${field("product",tabbed?'<span data-product-label>품목명</span>':"품목명")}
      ${itemHistory&&!pickerItem?'<label>현재 품목 단위<select name="historyUnit"><option value="">전체 단위</option></select></label>':""}
      ${itemHistory&&index.some(r=>historyAlias(r))?field("historyAlias","거래 당시 전용 별칭","search",'placeholder="적용 별칭 또는 차수"'):""}
      ${specs?.size&&!pickerItem?field("currentSpec","현재 품목대장 규격","search",'placeholder="현재 등록 규격 일부"'):""}
      ${field("amount","찾을 금액","text",'inputmode="numeric" placeholder="원 · 세액 포함"')}
      ${field("percent","허용률 ±%","text",'inputmode="decimal" placeholder="0 · 정확히 일치"')}
      <label>입출구분<select name="direction"><option value="">모두</option><option value="in">입고·입금</option>
        <option value="out">출고·출금</option><option value="credit">이월 차감</option></select></label>
      <label>거래 구분<select name="kind"><option value="">모두</option>${Object.entries(kinds).map(([k,v])=>
        `<option value="${k}">${k==="income"||k==="expense"?"기타 ":""}${v}</option>`).join("")}</select></label>
      <label>검색순서<select name="order"><option value="last">최근자료부터</option><option value="first">처음부터</option>
        ${tabbed?'<option value="newest">최근자료 · 최신순 표시</option>':""}
        <option value="party">거래처명 오름순</option><option value="partyDesc">거래처명 내림순</option>
        <option value="type">입출구분 오름순</option><option value="typeDesc">입출구분 내림순</option>
        <option value="quantityAsc">거래량 오름순</option><option value="quantity">거래량 내림순</option>
        <option value="priceAsc">거래단가 오름순</option><option value="price">거래단가 내림순</option>
        <option value="amountAsc">금액 오름순</option><option value="amountDesc">금액 내림순</option>
        <option value="note">비고 오름순</option><option value="noteDesc">비고 내림순</option></select></label>
      <label>자료 수<select name="count"><option>1</option><option selected>10</option><option>50</option><option>100</option><option>500</option><option value="0">모두</option><option value="custom">직접 입력</option></select></label>
      <label hidden>직접 입력<input type="number" name="limit" inputmode="numeric" min="10" max="9999" step="1" value="10" disabled></label>
      <label class="saveDirection"><input type="checkbox" name="remember">입출구분 저장</label>
    </div><div class="buttons"><button type="reset">초기화</button><button type="submit" class="primary">검색</button>
      <button type="button" data-select-slip disabled>선택</button>
      <button type="button" data-other-book hidden></button>
      <button type="button" data-print>인쇄</button><button type="button" data-close>닫기</button></div></form>
    <p role="status"></p><details class="ioStats" hidden></details><section></section>`;
  document.body.append(modal);
  const form=modal.querySelector("form"),out=modal.querySelector("section"),summary=modal.querySelector("p");
  const print=modal.querySelector("[data-print]");
  const stats=modal.querySelector(".ioStats");
  const selectSlip=form.querySelector("[data-select-slip]");
  const otherBook=form.querySelector("[data-other-book]");
  const otherTab=origin==="cash"?"ledger":"cash";
  otherBook.textContent=otherTab==="cash"?"입출금 장부에서 열기":"거래처원장에서 열기";
  let retainedEntry=null;
  function highlight(hit){
    retainedEntry=hit?shown[Number(hit.dataset.hit)]:null;
    out.querySelector("[aria-selected=true]")?.removeAttribute("aria-selected");
    hit?.setAttribute("aria-selected","true");
    selectSlip.disabled=!hit;
    otherBook.hidden=!(pick&&!pickerItem&&retainedEntry?.party_id&&retainedEntry.book_id);
    selectSlip.title=retainedEntry?printedVoucherNumber(retainedEntry):"";
  }
  function clearResults(){
    modal.querySelector("[data-book-summary]")?.remove();
    modal.querySelector("[data-opening-info]")?.remove();
    if(printScope)printScope.textContent="";
    out.replaceChildren();shown=[];print.disabled=true;
    if(lineAmounts)lineAmounts.disabled=true;
    highlight(null);
    stats.hidden=true;stats.replaceChildren();
  }
  if(code){
    modal.querySelector("h2").textContent="품목 거래내역 조회";
    form.elements.order.options[0].textContent="거래일 내림순";
    form.elements.order.options[1].textContent="거래일 오름순";
  }
  form.elements.code.defaultValue=code;
  if(pickerItem){
    modal.querySelector("h2").textContent=printPicker?
      pickerItem.code+" · "+pickerItem.name+" · 전 창고 거래내역":pickerItem.name+" · 품목 거래내역";
    if(view.fromVoucher&&view.lineContext){
      const note=document.createElement("small");
      note.dataset.manualContext="";
      note.textContent=view.lineContext;
      form.prepend(note);
    }
    form.elements.code.readOnly=true;
    form.elements.remember.closest("label").hidden=!pickerHistory;
    selectSlip.hidden=true;
    print.hidden=!pickerHistory;
    if(pickerHistory){
      modal.dataset.pickerHistory="";
      print.textContent="내부 인쇄";
      print.title="화면에 표시된 품목 거래내역과 단가를 내부 확인용으로 인쇄합니다.";
    }
  }
  if(alias)form.elements.book.defaultValue=alias.party.code;
  if(code||moves){
    for(const option of [...form.elements.kind.options]){
      if(option.value&&!itemKinds.includes(option.value))option.remove();
    }
    form.elements.direction.querySelector('[value="credit"]').remove();
  }
  if(moves){
    modal.querySelector("h2").textContent="입출구분별 집계 · 품목 전표";
    form.elements.from.defaultValue=moves.from||"";
    form.elements.to.defaultValue=moves.to||"";
    form.elements.book.defaultValue=moves.partyCode||"";
    stats.open=true;
    form.querySelector(".slipFields").insertAdjacentHTML("beforeend",
      '<label>집계 범위<select name="scope"><option value="period">기간 전체</option><option value="filtered">검색 결과만</option></select></label>');
    const note=document.createElement("small");
    note.className="ioScope";
    note.textContent="전 창고 장부의 거래일 기준입니다. 기간 전체는 날짜만 반영합니다. 아래 전표 목록은 품목·거래처 등 검색 조건도 적용합니다.";
    form.before(note);
  }
  const fields=form.elements;
  // Start an over-limit investigation on the exact source, not every order for the SKU.
  if(returnOrigin&&view.focusReturn)fields.partyScope.value="original";
  // Keep an explicitly typed end date when changing scope. Only the suggested cutoff follows the selector.
  let followCutoff=true;
  if(priceBasis||tradeBasis){
    fields.to.defaultValue=priceBasis?.through||"";
    fields.to.addEventListener("input",()=>{followCutoff=false;});
  }
  function priceCutoff(){
    return priceBasis&&fields.priceScope.value!=="all"?priceBasis.through:"";
  }
  function checkPeriod(submit=false){
    const error=slipPeriodError(fields.from,fields.to,priceCutoff());
    for(const input of [fields.from,fields.to])input.removeAttribute("aria-invalid");
    if(!error)return true;
    clearResults();
    summary.textContent=error.message;
    const input=fields[error.field];
    input.setAttribute("aria-invalid","true");
    if(submit)input.focus();
    return false;
  }
  // Partial date edits may not fire input when the serialized value stays empty.
  for(const input of [fields.from,fields.to]){
    const review=()=>{
      const invalid=input.hasAttribute("aria-invalid");
      if(checkPeriod()&&invalid)summary.textContent="조건을 변경했습니다. 검색을 눌러 주세요.";
    };
    input.addEventListener("keyup",review);
    input.addEventListener("blur",review);
    input.addEventListener("invalid",review);
  }
  function checkAmount(amount,percent,submit=false){
    const bounds=slipBounds(amount,percent);
    for(const input of [fields.amount,fields.percent])input.removeAttribute("aria-invalid");
    if(bounds.error){
      const invalid=!amount?.trim()||slipBounds(amount,"").error?fields.amount:fields.percent;
      invalid.setAttribute("aria-invalid","true");
      if(submit){invalid.focus();invalid.select();}
    }
    return bounds;
  }
  const firstField=(code||moves)&&!pickerItem?fields.code:fields.ref;
  firstField.autofocus=true;
  if(productHistory)fields.code.addEventListener("keydown",e=>{
    // Escape should return to the product, not erase its prefilled filter.
    if(e.key!=="Escape"||!plainTradeKey(e)||fields.code.value!==code)return;
    e.preventDefault();
    modal.close();
  });
  const validLimit=()=>fields.limit.validity.valid&&/^\d+$/.test(fields.limit.value);
  const limitMode=()=>{
    const manual=fields.count.value==="custom";
    if(!manual&&!validLimit()){
      fields.limit.value=(mode==="item"||historyFilters?savedItem.limit:view.slipCount?.limit)||fields.limit.defaultValue;
    }
    fields.limit.disabled=fields.limit.parentElement.hidden=!manual;
    fields.limit.required=manual;
  };
  const orderKey="erp.slipSearch.historyOrder."+db.actor;
  const displayOrders=new Map();
  // Only windows with a visible opt-in may restore a direction. Keep a picker
  // preference out of price checks, returns and the independent product ledger.
  const historyFilters=productHistory||pickerHistory;
  const lineAmounts=historyFilters?document.createElement("button"):null;
  function showLineAmounts(){
    if(!lineAmounts)return;
    const enabled=lineAmounts.getAttribute("aria-pressed")==="true";
    if(!enabled)for(const cell of out.querySelectorAll("[data-line-net]"))cell.remove();
    if(!enabled)return;
    for(const tr of out.querySelectorAll("tr[data-hit]")){
      const info=itemHistoryNet(shown[Number(tr.dataset.hit)]);
      if(info)tr.querySelector('td[data-label="금액"]').insertAdjacentHTML("beforeend",'<span data-line-net><br>'+info+'</span>');
    }
  }
  if(lineAmounts){
    lineAmounts.type="button";
    lineAmounts.dataset.lineAmounts="";
    lineAmounts.textContent="행별 검산";
    lineAmounts.title="원수량은 유지하고 반품·취소를 반영한 순수량과 공급가액·세액을 화면과 내부 인쇄에 표시합니다.";
    lineAmounts.disabled=true;
    lineAmounts.setAttribute("aria-pressed","false");
    lineAmounts.onclick=()=>{
      const enabled=lineAmounts.getAttribute("aria-pressed")!=="true";
      lineAmounts.setAttribute("aria-pressed",String(enabled));
      lineAmounts.textContent=enabled?"검산 숨기기":"행별 검산";
      showLineAmounts();
    };
    print.before(lineAmounts);
  }
  if(historyFilters){
    fields.order.querySelector('[value="note"]').textContent="참고사항 오름순";
    fields.order.querySelector('[value="noteDesc"]').textContent="참고사항 내림순";
    fields.direction.replaceChildren(new Option("모두","",true,true),new Option("출고","out"),new Option("입고","in"));
  }
  if(productHistory){
    const units=new Set(index.map(row=>row.unit).filter(Boolean));
    for(const unit of [...units].sort((a,b)=>a.localeCompare(b,"ko"))){
      fields.historyUnit.add(new Option(unit,unit));
    }
  }
  const printScope=historyFilters||moves||party?document.createElement("div"):null;
  if(printScope){
    printScope.className="historyPrintScope";
    summary.after(printScope);
  }
  const itemKey=(pickerHistory?"erp.slipSearch.pickerHistory.":
    productHistory?"erp.slipSearch.historyFilters.":"erp.slipSearch.item.")+db.actor;
  const generalKey=tabbed&&db.actor?"erp.slipSearch.trade."+origin+"."+db.actor:null;
  const generalHint=generalKey?"이 브라우저에서 내 계정의 같은 장부 화면에 적용합니다.":"현재 탭의 다음 검색에 적용합니다.";
  if(generalKey){
    try{
      const raw=localStorage.getItem(generalKey);
      if(raw){
        const saved=itemSearchOptions(JSON.parse(raw));
        view.slipCount={mode:saved.count,limit:saved.limit};
        view.slipDirection=saved.direction;
      }
    }catch{}
  }
  if(historyFilters)fields.order.querySelector('[value="first"]').defaultSelected=true;
  let itemOrder=itemHistoryOrder(null,historyFilters),generalOrder=fields.order.value;
  if(db.actor&&(tabbed||itemHistory)){
    try{itemOrder=itemHistoryOrder(localStorage.getItem(orderKey),historyFilters);}catch{}
  }
  if(itemHistory)fields.order.value=itemOrder;
  function saveHistoryOrder(reset=false){
    if(!itemHistory&&mode!=="item")return;
    if(tabbed&&fields.order.value==="newest"){
      // This choice belongs to the search window. F8 has its own date labels.
      itemOrder="newest";
      return;
    }
    itemOrder=itemHistoryOrder(fields.order.value);
    if(!db.actor)return;
    try{
      if(reset)localStorage.removeItem(orderKey);
      else localStorage.setItem(orderKey,itemOrder);
    }catch{}
  }
  const optionSlot=historyFilters?"historyFilters":"itemSearch";
  let savedItem=itemSearchOptions(view[optionSlot],tabbed);
  if((tabbed||historyFilters)&&db.actor){
    try{
      const raw=localStorage.getItem(itemKey);
      if(raw)savedItem=itemSearchOptions(JSON.parse(raw),tabbed);
    }catch{}
  }
  if(historyFilters){
    fields.count.value=savedItem.count;
    fields.limit.value=savedItem.limit;
    fields.direction.value=savedItem.direction==="credit"?"":savedItem.direction??"";
    fields.remember.checked=savedItem.direction!=null;
  }else if(view.slipCount){
    fields.count.value=view.slipCount.mode;
    fields.limit.value=view.slipCount.limit;
  }
  limitMode();
  if(!historyFilters&&view.slipDirection!=null&&[...fields.direction.options].some(o=>o.value===view.slipDirection)){
    fields.direction.value=view.slipDirection;
    fields.remember.checked=true;
  }
  fields.remember.title=pickerHistory?"이 브라우저에서 내 계정의 품목 선택창 F8에만 적용합니다.":
    productHistory?"이 브라우저에서 내 계정의 다음 품목 거래내역 조회에 적용합니다.":generalHint;
  const readControls=()=>({count:fields.count.value,limit:fields.limit.value,
    direction:fields.direction.value,remember:fields.remember.checked});
  let generalControls=readControls();
  function saveGeneralOptions(){
    if(!generalKey||mode==="item")return;
    const current=readControls();
    const counts=validLimit()?current:{count:view.slipCount?.mode,limit:view.slipCount?.limit};
    const saved=itemSearchOptions({...counts,direction:current.remember?current.direction:null});
    view.slipCount={mode:saved.count,limit:saved.limit};
    view.slipDirection=saved.direction;
    try{localStorage.setItem(generalKey,JSON.stringify(saved));}catch{}
  }
  let itemControls={...savedItem,direction:savedItem.direction??"",remember:savedItem.direction!=null};
  function saveItemOptions(){
    const current=readControls();
    const counts=validLimit()?{...current,limit:String(Number(current.limit))}:savedItem;
    savedItem=itemSearchOptions({...counts,direction:current.remember?current.direction:null},tabbed);
    view[optionSlot]=savedItem;
    try{if(db.actor)localStorage.setItem(itemKey,JSON.stringify(savedItem));}catch{}
  }
  let shown=[];
  let pickedProduct=null;
  function chooseProduct(origin){
    const {code,product,currentSpec}=fields;
    const field=origin||(currentSpec?.value.trim()?currentSpec:product.value.trim()?product:code);
    const typed=field.value.trim();
    const key=code.value.trim().toLowerCase();
    const products=db.finance.products;
    const options=slipProductChoices(products,specs);
    const matches=key?products.filter(p=>p.code.trim().toLowerCase()===key):[];
    const selected=matches.find(p=>p.id===pickedProduct?.id)?.id??(matches.length===1?matches[0].id:null);
    const initialQuery=field===code&&selected?"":typed;
    findLedgerRow(options,selected,"sku",db.actor,id=>{
      const product=products.find(p=>p.id===id);
      if(!product||!modal.open)return;
      pickedProduct=product;
      fields.code.value=product.code;
      fields.product.value="";
      if(fields.currentSpec)fields.currentSpec.value="";
      draw();
      fields.code.focus();
    },null,field,null,{initialQuery});
  }
  const generalDirections=[...fields.direction.options];
  function setMode(next){
    if((mode==="item")!==(next==="item")){
      if(mode==="item")itemControls=readControls();
      else{
        generalControls=readControls();
        generalOrder=fields.order.value;
      }
      fields.order.value=next==="item"?itemOrder:generalOrder;
      const options=next==="item"?itemControls:generalControls;
      fields.count.value=options.count;
      fields.limit.value=options.limit;
      fields.direction.replaceChildren(...(next==="item"?
        Array.from(itemDirections,([value,label])=>new Option(label,value,value==="")):generalDirections));
      fields.direction.value=options.direction;
      fields.remember.checked=options.remember;
      fields.remember.title=next==="item"?"이 브라우저에서 내 계정의 다음 내역검색에 적용합니다.":generalHint;
    }
    mode=next;
    limitMode();
    for(const button of form.querySelectorAll("[data-slip-mode]")){
      button.setAttribute("aria-pressed",String(button.dataset.slipMode===mode));
    }
    form.querySelector("[data-find-sku]").hidden=mode!=="item";
    form.querySelector("[data-product-label]").textContent=mode==="all"?"품목명 · 비용":"품목명";
    if(fields.currentSpec)fields.currentSpec.disabled=fields.currentSpec.parentElement.hidden=mode==="trade";
    for(const key of ["code","product","ref","refMode","memo","account","linkedAccount","category","categoryKind","amount","percent"]){
      const item=key==="code"||key==="product";
      fields[key].disabled=fields[key].parentElement.hidden=mode===(item?"trade":"item");
    }
    // All three tabs share the same index. Preserve the exact line and posting
    // (including a distinct reversal), never a position in a newly sorted list.
    redrawList();
    const focus=mode==="item"?fields.code:fields.ref;
    focus.focus();focus.select();
  }
  function draw(submit=false){
    if(priceBasis){
      const label=fields.priceScope.value==="all"?"전체 거래내역":priceBasis.label;
      modal.querySelector("h2").textContent=pickerItem.code+" · "+pickerItem.name+" · 전 창고 · "+label;
      if(followCutoff)fields.to.value=priceCutoff();
    }
    const previous=tradeBasis&&fields.partyScope.value==="previous"?tradeBasis:null;
    if(tradeBasis&&followCutoff)fields.to.value=previous?.through||"";
    const q=Object.fromEntries(new FormData(form));
    if(pickedProduct&&q.code===pickedProduct.code)q.pickedSku=pickedProduct.id;
    if(productHistory)q.productHistory=true;
    if(pickerHistory)q.pickerHistory=true;
    const directionHint=pickerHistory&&q.direction?
      " · "+(q.remember?"저장된 입출구분":"입출구분")+" "+fields.direction.selectedOptions[0].text:"";
    if(mode==="item")q.itemTab=true;
    q.amount=(q.amount||"").trim();
    if(!checkPeriod(submit))return;
    clearResults();
    if(!fields.limit.disabled&&!validLimit()){
      summary.textContent="자료 수는 10~9,999 사이의 정수로 입력하세요.";return;
    }
    const bounds=checkAmount(q.amount,q.percent,submit);
    if(bounds.error){summary.textContent=bounds.error;return;}
    const range=bounds.low==null?"":" · "+slipRangeLabel(bounds);
    // Presets disable the custom input and omit it from FormData.
    if(mode!=="item"&&!historyFilters){
      view.slipCount={mode:q.count,limit:fields.limit.value};
      view.slipDirection=q.remember?q.direction:null;
    }
    if(mode==="item"&&!q.code.trim()&&!q.product.trim()&&!q.currentSpec?.trim()){
      summary.textContent=fields.currentSpec?"품목코드, 품목명 또는 현재 규격을 입력하거나 품목 찾기에서 선택하세요.":
        "품목코드 또는 품목명을 입력하거나 품목 찾기에서 선택하세요.";
      if(submit)chooseProduct();
      return;
    }
    if((mode==="item"||historyFilters)&&api){
      const stocks=slipOpeningStocks(db,q,pickerItem);
      if(stocks.length)summary.after(openingReference(db,api,stocks,!pickerHistory));
    }
    if(returnOrigin&&q.partyScope==="original")q.returnOrigin=returnOrigin;
    const basis=(view.fromLedger||view.fromJournal)&&q.partyScope==="current"&&party&&view.recordedBasis;
    const isBasis=r=>!!basis&&r.factor===1&&r.id===basis.id;
    function showHistoryScope(visible){
      if(basis&&!visible.some(isBasis)){
        const hint=document.createElement("strong");
        hint.dataset.internalNote="";
        hint.textContent=" · 확정 당시 이전 단가 근거가 "+(found.some(isBasis)?
          "표시 범위 밖에 있습니다. 자료 수를 늘리세요.":
          index.some(isBasis)?"검색 조건 밖에 있습니다. 기간과 검색 조건을 확인하세요.":"조회 자료에 없습니다.");
        summary.append(hint);
      }
      if(!q.returnOrigin)return;
      const balance=document.createElement("strong");
      balance.dataset.returnScope="";
      balance.dataset.internalNote="";
      balance.textContent=returnOrigin.reference+" · "+returnOrigin.summary;
      summary.prepend(balance);
    }
    if(party&&(q.partyScope==="current"||q.returnOrigin))q.voucherParty={id:party.id,side:view.side};
    const candidates=mode==="item"?index.filter(isItemSlip):
      printPriceHistory(index,previous||priceBasis,previous?"source":q.priceScope);
    const filtered=findSlips(candidates,historyFilters?{...q,order:"last"}:q,specs);
    const matches=q.linkedAccount?linkedAccounts.match(filtered,q.linkedAccount):filtered;
    if(!matches){
      summary.textContent="연결 계정을 확인할 수 없는 전표가 있습니다. 검색 범위를 좁히거나 연결 계정을 전체로 바꿔 원전표를 확인하세요.";
      return;
    }
    // Match the normalization used by findSlips before deciding whether to pin the party ID.
    const bookCode=q.book?.trim().toLowerCase(),exactParty=slipPartyCode(q.book);
    const sameCode=code=>exactParty!==undefined?!!exactParty&&code===exactParty:!!bookCode&&bookCode===code?.trim().toLowerCase();
    const scoped=alias&&sameCode(alias.party.code);
    const scopedMove=moves?.moveParty&&sameCode(moves.partyCode);
    const aliasScope=alias?(scoped?
      "전용 별칭 · "+alias.party.code+" · "+(alias.side==="sale"?"매출·반입":"매입·반출")+"만 표시":
      "전용 별칭의 거래처 제한 해제 · "+(exactParty?"거래처코드 전체 일치":bookCode?"장부 부분 검색":"전체 거래처")):"";
    const found=moves?matches.filter(r=>isItemSlip(r)&&
      (!scopedMove||r.party_id===moves.moveParty)):
      scoped?matches.filter(r=>r.party_id===alias.party.id&&[alias.side,alias.side+"_return"].includes(r.kind)):matches;
    const periodOnly=moves&&q.scope==="period";
    const totals=periodOnly?findSlips(index,{from:q.from,to:q.to}).filter(isItemSlip):found;
    const statsView=renderItemSlipTotals(totals,periodOnly,view.fromReturn||!!q.returnOrigin);
    stats.innerHTML=statsView.html;
    stats.hidden=!stats.firstChild;
    if(periodOnly&&!stats.hidden){
      const box=document.createElement("div");
      box.className="costSummary";
      box.innerHTML='<button type="button" data-cost>매출원가 계산</button> 기간 전체 · 발주모아 매입·매출 대조분만 계산';
      box.querySelector("button").onclick=()=>{box.innerHTML=matchedCostSummary(db.finance,q.from,q.to);};
      stats.append(box);
    }
    if(moves&&!stats.hidden){
      const period=q.from||q.to?(q.from||"처음")+" ~ "+(q.to||"끝"):"전체 기간";
      printScope.textContent="입출구분별 집계 · "+period+"\n"+
        (periodOnly?"기간 전체 (날짜만 적용)":"검색 결과 전체")+" · 집계 대상 "+fmt(statsView.vouchers)+"건 · 상세 "+fmt(statsView.count)+"행";
    }
    const refLabel=slipReferenceLabel(q);
    const refHint=(q.pickedSku!=null?" · 선택 품목만 · "+pickedProduct.name:"")+(refLabel?" · "+refLabel+(q.refMode==="contains"?"":" (대소문자 구분)"):"");
    const accountHint=q.linkedAccount?" · 연결 계정 "+linkedAccounts.options.get(q.linkedAccount)+" · 금액은 전표 행 합계":"";
    if(!found.length){
      if(moves&&!stats.hidden)printScope.textContent+=" · 검색 전표 0건";
      const empty=previous&&!previous.entry?"거래일 기준으로 이 거래처와 품목의 이전 확정 단가가 없습니다.":
        pickerItem&&!previous&&!q.returnOrigin&&(!priceBasis||q.priceScope==="all")?
          emptySelectedHistory(pickerItem,index,q.voucherParty):
        productHistory&&emptyProductHistory(db,index,q.code);
      summary.textContent=(empty||"조건에 맞는 확정 전표가 없습니다.")+range+refHint+accountHint+(stats.hidden?"":" 아래 집계는 기간 전체입니다.");
      if(directionHint)summary.textContent+=directionHint;
      if(kitHint)summary.textContent+=" · "+kitHint;
      if(tradeBasis?.notice)summary.textContent="기존 조회 결과 · "+summary.textContent+" · "+tradeBasis.notice;
      showHistoryScope([]);
      print.disabled=stats.hidden;
      if(submit&&(mode==="item"||itemHistory))focusSlipCount();
      else if(submit&&mode==="trade"&&document.activeElement===form.querySelector("[type=submit]"))fields.ref.focus();
      return;
    }
    shown=slipResultWindow(found,q);
    let displayOrder=q.order,orderLabel=fields.order.selectedOptions[0].text;
    if(tabbed){
      const dateOrders={first:"first",last:"first",newest:"last"};
      displayOrder=displayOrders.get(mode)??dateOrders[q.order]??q.order;
      sortSlipWindow(shown,displayOrder);
      if(q.order==="newest")orderLabel="최근자료부터";
      if(displayOrder!==q.order||dateOrders[q.order]){
        const label=displayOrder==="first"?"날짜 오름차순":displayOrder==="last"?"날짜 내림차순":
          fields.order.querySelector(`option[value="${displayOrder}"]`).text;
        orderLabel+=" · 표시 "+label;
      }
    }
    if(moves){
      printScope.textContent+="\n전표 목록 · 상세행 기준 · 검색 "+fmt(found.length)+"건 중 "+fmt(shown.length)+"건 출력"+
        (scopedMove?" · 선택한 거래처코드만 표시":"")+" · "+fields.order.selectedOptions[0].text;
    }else if(printScope)printScope.textContent=historyPrintScope(found,shown,q,fields.order.selectedOptions[0].text)+
      (aliasScope?" · "+aliasScope:"");
    const titles=slipColumns(historyFilters?"productHistory":mode,shown.some(r=>internalFields(r).length));
    const showStocks=itemHistory||(tabbed&&mode!=="trade");
    if(showStocks)stockDetails??=historyStockDetails(db);
    const noteClass=t=>t==="참고사항 · 내부용"?' class="slipNote"':"";
    const header=t=>{
      const sort=slipHeaderOrder(t,displayOrder);
      const aria=sort?.direction?` aria-sort="${sort.direction}"`:"";
      const body=sort?`<button type="button" data-slip-sort="${sort.next}" title="${tabbed||historyFilters?"표시된 내역만 ":""}${t} 정렬">${t}</button>`:t;
      return `<th data-label="${t}"${noteClass(t)}${aria}>${body}</th>`;
    };
    const groupDetail=tabbed?slipWindowDetail(mode,shown,settlementHeads):itemHistory?esc(slipVoucherScope(shown)):"";
    summary.textContent=`확정 내역 ${slipWindowRange(shown,found)} 표시${range}${refHint}${accountHint} · ${orderLabel}`+
      (pickerItem?` · 조회 전용 · 닫으면 ${view.fromJournal?"입출내역관리":view.fromLedger?"거래처원장":view.fromVoucher?"전표 입력":"품목 선택"}으로 돌아갑니다.`:" · ↑↓ 이동 · Enter 또는 전표번호로 원장 열기");
    if(itemHistory||tabbed)summary.textContent+=itemHistory||mode==="item"?" · 결과 행에서 Tab → 자료 수":" · 결과 행에서 Tab → 선택";
    if(directionHint)summary.textContent+=directionHint;
    if(kitHint)summary.textContent+=" · "+kitHint;
    if(historyFilters&&shown.length<found.length)
      summary.textContent+=" · 최근 "+fmt(shown.length)+slipWindowUnit(found)+"을 먼저 골라 정렬했습니다.";
    if(scopedMove)summary.textContent+=" · 선택한 거래처코드만 표시합니다.";
    if(includesLinkedReturns(q)){
      q.linkedCharge=shown.some(r=>r.reportCharge&&r.returnSource);
      summary.textContent+=q.linkedCharge?" · 반품·비용 감액과 취소는 각 처리일 기준입니다.":" · 연결 반품과 취소는 각 처리일 기준입니다.";
    }
    if(q.currentSpec?.trim())summary.textContent+=" · 현재 품목대장 규격으로 검색했습니다.";
    if(aliasScope)summary.textContent+=" · "+aliasScope;
    if(previous?.room&&shown.length===1&&shown[0].id===previous.entry){
      const note=document.createElement("strong");
      note.dataset.returnScope="price";
      note.dataset.internalNote="";
      note.textContent=(previous.refreshed?"반품 · 연결 거래 재조회 기준":"반품 · 전표 조회 기준")+" · "+previous.room;
      summary.prepend(note," ");
      if(previous.refreshed)summary.append(" · 이전 단가와 전표 목록은 기존 조회 기준입니다.");
    }else if(tradeBasis?.notice)summary.textContent+=" · "+tradeBasis.notice;
    showHistoryScope(shown);
    if(groupDetail)summary.insertAdjacentHTML("beforeend","<br><strong>표시분 · "+groupDetail+"</strong>");
    const heading=slipPrintTitle(mode,shown,found,tabbed);
    const caption=heading?`<caption>${esc(heading)}<br><small data-print-conditions>${esc(slipPrintConditions(q,orderLabel))}</small>${groupDetail?"<br><strong>출력분 · "+groupDetail+"</strong>":""}</caption>`:"";
    const single=singlePrintItem(mode,found)?" data-single-print-item":"";
    out.innerHTML=`<table data-slip-layout="${mode}"${single}>${caption}<thead><tr>`+
      titles.map(header).join("")+header("전표번호")+"</tr></thead><tbody>"+
      shown.map((r,i)=>{
        const extra=r.chargeIssue?"원전표 확인 필요":r.creditCharge||(r.reportCharge?r.reportCharge+(r.kind.endsWith("_return")?" 감액":""):"");
        const goods=hasSlipGoods(r);
        const cells={[historyFilters?"거래일자":"날짜"]:r.effective_on,
          [historyFilters?"거래처명":"장부명 · 코드"]:[r.party,r.party_code,r.book].filter(Boolean).join(" · "),
          "구분":extra?r.type+" · "+extra:r.type,
          "계정과목":r.account,"참고사항 · 내부용":internalSlipNotes(r),"품목코드 · 품목명":r.code+" "+r.product,
          "수량":goods?fmt(r.quantity)+r.unit:"","단가":goods?fmt(r.price):"","적요":r.memo,"금액":fmt(r.amount)};
        const tag=voucherCategories(r).map(category=>
          `<small>${category.kind==="budget"?"예산범주":"적요범주"} · ${esc(category.name)}</small>`).join("");
        const autoOrder=r.balju_order&&!r.reason&&r.memo==="발주모아 "+r.balju_order;
        const note=(r.journalNote&&!(autoOrder&&r.journalNote===r.balju_order)?`<small>비고 · ${esc(r.journalNote)}</small>`:"")+
          (q.includeReturns&&r.returnSource?`<small data-return-source>원전표 · ${esc(r.returnSource)}`+
            (r.returnLineRef?" · 품목행 "+esc(r.returnLineRef):"")+"</small>":"");
        const spec=itemHistory&&specs.get(r.sku_id);
        const applied=itemHistory&&historyAlias(r);
        const stock=showStocks&&stockDetails.get(r.id);
        const info=r.originInfo;
        const details=[info.charge,autoOrder?orderDetail({...info,order:""}):orderDetail(info)].filter(Boolean).join(" · ");
        const adjustment=r.sku_id?bookingAdjustment(r,true):"";
        const recorded=isBasis(r);
        const current=(recorded?'<small data-internal-note data-recorded-price>확정 당시 이전 단가 근거'+
          (view.recordedBasis.reversal_id?" · 이후 취소":"")+'</small>':"")+(details?`<small data-order-detail data-internal-note>${esc(details)}</small>`:"")+
          (adjustment?`<span data-internal-note>${adjustment}</span>`:"")+
          (stock?`<small data-internal-note data-history-stock>${esc(stock)}</small>`:"")+
          (spec?`<small data-internal-note data-history-spec>현재 규격 · ${esc(spec)}</small>`:"")+
          (applied?`<small data-internal-note data-history-alias>거래 당시 전용 별칭 · ${esc(applied)}</small>`:"");
        return `<tr data-hit="${i}" tabindex="-1">`+titles.map(t=>
          `<td data-label="${t}"${noteClass(t)}${(t==="금액"||t==="단가")&&cells[t]?' data-amount="'+amountTone(cells[t])+'"':""}>${t==="구분"?tradeLabel(r.kind,cells[t]):esc(cells[t])}${t==="적요"?tag+note:t==="품목코드 · 품목명"?current:""}</td>`).join("")+
          (pickerItem?`<td data-label="전표번호">${esc(printedVoucherNumber(r))}</td></tr>`:`<td data-label="전표번호"><button type="button">${esc(printedVoucherNumber(r))}</button></td></tr>`);
      }).join("")+"</tbody></table>";
    if(productHistory){
      const html=historyBookSummary(found,q,aliasScope);
      if(html){
        const books=document.createElement("details");
        books.dataset.bookSummary="";
        books.className="ioStats";
        books.innerHTML=html;
        stats.after(books);
      }
    }
    out.scrollTop=out.scrollLeft=0;print.disabled=false;
    if(lineAmounts){
      lineAmounts.disabled=!shown.length;
      showLineAmounts();
    }
    highlight(out.querySelector("[data-hit]"));
    return found;
  }
  function focusSlipCount(){
    (fields.limit.disabled?fields.count:fields.limit).focus();
  }
  function focusHit(hit){
    if(!hit)return;
    const left=out.scrollLeft;
    hit.focus();
    out.scrollLeft=left;
    // A sticky header may cover a focused row even when the browser considers it visible.
    const header=hit.closest("table").tHead;
    if(header.offsetHeight){
      const overlap=header.getBoundingClientRect().bottom-hit.getBoundingClientRect().top;
      if(overlap>0)out.scrollTop-=overlap;
    }
    const title=modal.querySelector("h2");
    if(getComputedStyle(title).position==="sticky"){
      const overlap=title.getBoundingClientRect().bottom-hit.getBoundingClientRect().top;
      if(overlap>0)modal.scrollTop-=overlap;
    }
  }
  form.onsubmit=e=>{
    e.preventDefault();
    // SlipDataFindForm.FindData returns to the number field on an empty
    // trade search. Keep the initial list available, but don't focus a row
    // that another Enter could open. ERP date and order filters also count.
    if(mode==="trade"&&(fields.limit.disabled||validLimit())){
      if(!checkPeriod(true))return;
      const terms=["ref","memo","category","categoryKind","account","linkedAccount","amount","percent",
        "from","to","book","internalNote","direction","kind","baljuOrder","baljuLine"];
      if(!terms.some(key=>fields[key]?.value.trim())){
        if(!shown.length)summary.textContent="전표번호, 기간 등 검색 조건을 입력하세요.";
        fields.ref.focus();
        return;
      }
    }
    redrawList(true);
    focusHit(out.querySelector("[data-hit][aria-selected=true]"));
  };
  // An open partner summary selects summary-only printing. Keep that choice
  // across sorting and count edits, even while a custom count is incomplete.
  let printByBook=false;
  function redrawList(submit=false){
    const books=productHistory&&modal.querySelector("[data-book-summary]");
    if(books)printByBook=books.open;
    const entry=retainedEntry;
    const left=out.scrollLeft;
    const found=draw(submit);
    if(printByBook){
      const refreshed=modal.querySelector("[data-book-summary]");
      if(refreshed){
        refreshed.open=true;
        printByBook=false;
      }
    }
    // An empty tab or unfinished limit has no selection to open. Remember the prior
    // line until the user edits a query, resets or chooses another row.
    if(!shown.length){
      retainedEntry=entry;
      return;
    }
    const {index,reason}=slipSelection(entry,fields.direction.value,shown);
    if(index>=0){
      const hit=out.querySelector(`[data-hit="${index}"]`);
      highlight(hit);
      // Scroll only the result pane. Mobile cards scroll with the dialog containing the filters.
      if(hit&&out.scrollHeight>out.clientHeight){
        const rowTop=hit.getBoundingClientRect().top-out.getBoundingClientRect().top-out.clientTop;
        const headerHeight=hit.closest("table").tHead.offsetHeight;
        if(rowTop+hit.offsetHeight>out.clientHeight)
          out.scrollTop+=Math.min(rowTop-headerHeight,rowTop+hit.offsetHeight-out.clientHeight);
      }
    }else if(reason){
      highlight(null);
      retainedEntry=entry;
      summary.append(reason==="missing"?" · 기존 전표를 찾을 수 없습니다. 다시 선택하세요.":
        reason==="direction"?" · 선택한 전표가 현재 입출구분에 없습니다. 입출구분을 바꾸거나 다른 전표를 선택하세요.":
        !found.includes(entry)?" · 선택한 전표가 현재 검색 조건에 없습니다. 조건을 바꾸거나 다른 전표를 선택하세요.":
        " · 선택한 전표가 표시 범위를 벗어났습니다. 자료 수를 늘리거나 다시 선택하세요.");
    }
    out.scrollLeft=left;
  }
  // Native controls fire input before change. Keep the selected line alive
  // for the redraw, including when the filter temporarily hides a reversal.
  const refreshOnChange=new Set([fields.order,fields.count,fields.remember,fields.scope,
    fields.linkedAccount,fields.refMode,fields.direction,fields.partyScope,
    fields.priceScope,fields.includeReturns,fields.historyUnit]);
  form.oninput=e=>{
    if(!checkPeriod())return;
    if(historyFilters&&e.target===fields.limit&&!e.isComposing){
      if(validLimit())saveItemOptions();
      redrawList();
      return;
    }
    if(refreshOnChange.has(e.target))return;
    const entry=e.target===fields.limit?retainedEntry:null;
    clearResults();
    retainedEntry=entry;
    summary.textContent="조건을 변경했습니다. 검색을 눌러 주세요.";
    if(e.target===fields.amount||e.target===fields.percent){
      const bounds=checkAmount(fields.amount.value,fields.percent.value);
      if(bounds.error)summary.textContent=bounds.error;
      else if(bounds.low!=null)summary.textContent="검색 예정 범위 "+slipRangeLabel(bounds)+" · 검색을 눌러 주세요.";
    }
  };
  function refreshLimit(){
    if(validLimit()){
      fields.limit.value=String(fields.limit.valueAsNumber);
      if(mode==="item"||historyFilters)saveItemOptions();
      else saveGeneralOptions();
    }
    redrawList();
  }
  form.onchange=e=>{
    const field=e.target;
    if(field===fields.limit)return refreshLimit();
    if(field===fields.count)limitMode();
    if(field===fields.order){
      resetSlipDisplayOrders(displayOrders,mode);
      saveHistoryOrder();
    }
    if([fields.count,fields.direction,fields.remember].includes(field)){
      if(mode==="item"||historyFilters)saveItemOptions();
      else saveGeneralOptions();
    }
    if(refreshOnChange.has(field))redrawList();
    if(field===fields.count&&!fields.limit.disabled)fields.limit.focus();
  };
  fields.limit.onkeydown=e=>{
    const action=slipLimitKey(e);
    if(!action)return;
    e.preventDefault();
    if(action==="keep")return;
    if(action!=="apply"){
      const step=action==="more"?10:-10;
      fields.limit.value=Math.max(10,Math.min(9999,(Number(fields.limit.value)||0)+step));
    }
    refreshLimit();
  };
  form.onreset=()=>setTimeout(()=>{
    pickedProduct=null;
    printByBook=false;
    followCutoff=true;
    resetSlipDisplayOrders(displayOrders,mode);
    limitMode();
    saveHistoryOrder(true);
    if(mode==="item"||historyFilters)saveItemOptions();
    else saveGeneralOptions();
    draw();
  },0);
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  print.onclick=()=>{if(!shown.length&&!stats.hidden)stats.open=true;window.print();};
  if(itemHistory){
    if(!print.hidden)print.setAttribute("aria-keyshortcuts","Control+P Meta+P");
    modal.addEventListener("keydown",e=>{
      if(e.defaultPrevented||!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey||e.code!=="KeyP")return;
      e.preventDefault();
      if(e.repeat||e.isComposing||e.keyCode===229||print.hidden||!checkPeriod()||print.disabled)return;
      print.click();
    });
  }
  function openSelected(alternate){
    if(pickerItem)return;
    const hit=out.querySelector("[data-hit][aria-selected=true]");
    if(!hit)return;
    const r=shown[Number(hit.dataset.hit)];
    if(!r||alternate&&(!r.party_id||!r.book_id))return;
    modal.close();
    const ledgerJump=tabbed&&["journal","ledger","cash"].includes(origin);
    const productJump=productHistory&&origin==="products";
    const resume=moves||ledgerJump||productJump?{query:Object.fromEntries(new FormData(form)),id:r.id,factor:r.factor,open:stats.open}:null;
    if(productJump){
      resume.skuId=r.sku_id;
      resume.byBook=!!modal.querySelector("[data-book-summary][open]");
    }
    if(ledgerJump)Object.assign(resume,{mode,sort:displayOrders.get(mode),sku:fields.code.disabled?undefined:pickedProduct?.id});
    pick(r,alternate?otherTab:undefined,resume);
  }
  selectSlip.onclick=()=>openSelected(false);
  otherBook.onclick=()=>openSelected(true);
  out.onclick=e=>{
    const sort=e.target.closest("[data-slip-sort]")||
      (historyFilters&&e.target.closest("th")?.querySelector("[data-slip-sort]"));
    if(sort){
      if(tabbed)displayOrders.set(mode,sort.dataset.slipSort);
      else{
        fields.order.value=sort.dataset.slipSort;
        saveHistoryOrder();
      }
      redrawList();
      out.querySelector("th[aria-sort] button")?.focus({preventScroll:true});
      return;
    }
    const hit=e.target.closest("[data-hit]");
    if(!hit)return;
    highlight(hit);
    if(!pickerItem&&(e.target.closest("button")||e.detail===2))selectSlip.click();
    else hit.focus({preventScroll:true});
  };
  out.addEventListener("focusin",e=>{
    const hit=e.target.closest("[data-hit]");
    if(hit)highlight(hit);
  });
  out.onkeydown=e=>{
    if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
    const hit=e.target.closest("[data-hit]");
    if(!hit)return;
    if(e.key==="Tab"&&(tabbed||itemHistory)){
      e.preventDefault();
      if(itemHistory||mode==="item")focusSlipCount();
      else selectSlip.focus();
      return;
    }
    if(e.key==="Enter"&&!pickerItem){
      e.preventDefault();
      if(!e.repeat)selectSlip.click();
      return;
    }
    if(!["ArrowDown","ArrowUp","Home","End","PageDown","PageUp"].includes(e.key))return;
    e.preventDefault();
    let target=hit;
    if(e.key==="Home")target=hit.parentElement.firstElementChild;
    else if(e.key==="End")target=hit.parentElement.lastElementChild;
    else{
      const step=e.key.endsWith("Down")?"nextElementSibling":"previousElementSibling";
      target=hit[step]||hit;
      if(e.key.startsWith("Page")){
        // Wrapped notes make the number of visible rows vary from page to page.
        // Mobile cards scroll with the dialog, so the section may span every result.
        const height=Math.min(out.clientHeight,modal.clientHeight)-hit.closest("table").tHead.offsetHeight;
        const top=hit.offsetTop;
        while(target[step]&&Math.abs(target[step].offsetTop-top)<height)target=target[step];
      }
    }
    if(target!==hit)focusHit(target);
  };
  modal.onclose=()=>modal.remove();
  const resume=moves?.resume??(tabbed||productHistory?ledgerResume:null);
  if(tabbed){
    for(const button of form.querySelectorAll("[data-slip-mode]"))button.onclick=()=>setMode(button.dataset.slipMode);
    const find=form.querySelector("[data-find-sku]");
    find.onclick=()=>chooseProduct();
    find.title="품목코드·품목명·현재 규격 칸에서 F2";
    find.setAttribute("aria-keyshortcuts","F2");
    for(const field of [fields.code,fields.product,fields.currentSpec].filter(Boolean)){
      field.addEventListener("input",()=>{pickedProduct=null;});
      field.addEventListener("keydown",e=>{
        if(mode!=="item"||e.key!=="F2"||!plainTradeKey(e))return;
        e.preventDefault();
        e.stopPropagation();
        chooseProduct(field);
      });
    }
    setMode(resume?.mode??mode);
    if(resume?.sort)displayOrders.set(mode,resume.sort);
    if(resume?.sku!=null){
      pickedProduct=restoreSlipProduct(db.finance.products,resume.sku,resume.query.code);
      if(!pickedProduct){
        modal.remove();
        return false;
      }
    }
  }
  let resumedMatches;
  if(resume){
    const {query,open}=resume;
    for(const field of form.elements){
      if(!field.name)continue;
      if(field.type==="checkbox")field.checked=Object.hasOwn(query,field.name);
      else if(Object.hasOwn(query,field.name))field.value=query[field.name];
    }
    limitMode();
    // A refresh can remove a unit, order filter or other option. Never
    // silently broaden a voucher or item history search on return.
    if((productHistory||tabbed)&&!slipFiltersRestored(query,new FormData(form))){
      modal.remove();
      return false;
    }
    resumedMatches=draw();
    stats.open=open;
    // This expansion also controls which report prints. Restore the choice
    // only for the same search, with freshly calculated groups.
    if(productHistory&&resume.byBook){
      const books=modal.querySelector("[data-book-summary]");
      if(books)books.open=true;
    }
  }else if(!tabbed)draw();
  modal.showModal();
  if(resume){
    // A refresh can reorder or remove the original posting. Never fall back to a different slip.
    const entry=resumeSlip(index,resume);
    const position=shown.indexOf(entry);
    if(position>=0){
      const hit=out.querySelector(`[data-hit="${position}"]`);
      highlight(hit);
      focusHit(hit);
    }else{
      highlight(null);
      retainedEntry=entry;
      summary.append(resumedMatches?.includes(entry)?
        " · 기존 전표가 표시 범위에 없습니다. 자료 수를 늘리거나 다시 선택하세요.":
        " · 현재 검색 조건에서 기존 전표를 찾을 수 없습니다. 다시 선택하세요.");
      firstField.focus();
    }
    return;
  }
  if(firstField.value&&document.activeElement===firstField)firstField.select();
}

export function productAliasIndex(db){
  const byCode=new Map(),scopes=new Map();
  if(!db.finance)return {byCode,scopes};
  const parties=new Map(db.parties.map(p=>[p.id,p]));
  const codes=new Map(db.finance.products.map(p=>[p.id,p.code]));
  for(const row of db.finance.privateItems||[]){
    const code=codes.get(row.sku_id),party=parties.get(row.party_id);
    if(!row.active||row.suspended||!code||!party||party.trade_side&&party.trade_side!==row.side)continue;
    const key=row.side+"/"+party.id;
    const label=party.name+" · "+party.code+" · "+(row.side==="sale"?"매출처":"매입처");
    scopes.set(key,label);
    if(!byCode.has(code))byCode.set(code,[]);
    byCode.get(code).push({key,label,alias:row.alias});
  }
  return {byCode,scopes};
}

export function productAliases(index,code,scope,query){
  const q=query.trim().toLowerCase(),byCode=code.toLowerCase().includes(q);
  return (index.byCode.get(code)||[]).filter(r=>(!scope||scope===r.key)&&(byCode||r.alias.toLowerCase().includes(q)));
}

// Item master manual comparison only. Prices are won, rates may carry 4 decimal places.
export function rankQuote(cost,rate){
  const base=String(cost??"").trim(), value=String(rate??"").trim();
  if(!/^\d{1,12}$/.test(base))return {error:"매입단가 확인"};
  if(!value)return {};
  const match=/^([+-]?)(\d{1,9})(?:\.(\d{1,4}))?$/.exec(value);
  if(!match)return {error:"비율 확인"};
  const scale=1000000n;
  const units=BigInt(match[2]+(match[3]||"").padEnd(4,"0"))*(match[1]==="-"?-1n:1n);
  if(units===0n)return {skip:true};
  if(units < -scale)return {error:"−100% 미만"};
  const price=(BigInt(base)*(scale+units)+scale/2n)/scale;
  return price>999999999999n?{error:"단가 한도 초과"}:{price};
}

export function gradeChanges(cost,rates,previous){
  const changes=[];
  for(const [index,rate] of rates.entries()){
    if(!String(rate??"").trim())continue;
    const result=rankQuote(cost,rate);
    if(result.error)return {error:(index+1)+"등급 · "+result.error,changes:[]};
    if(result.skip||result.price==null)continue;
    const before=previous[index]??"",after=String(result.price);
    if(before!==""&&!/^\d{1,12}$/.test(String(before)))return {error:(index+1)+"등급 기존 단가 확인",changes:[]};
    if(String(before)!==after)changes.push({index,before,after});
  }
  return {changes};
}

export function suggestedGrades(cost,original,settings,previous){
  if(!settings?.enabled||!/^\d{1,12}$/.test(cost)||Number(cost)===0||
    Number(cost)===Number(original))return [];
  return gradeChanges(cost,settings.ranks.map(rank=>rank.rate),previous).changes;
}

function gradeEntryKeys(modal,entries,invalidField,finish){
  for(const field of entries)field.enterKeyHint="next";
  modal.addEventListener("keydown",e=>{
    if(e.key!=="Enter"||e.defaultPrevented||e.isComposing||e.keyCode===229)return;
    if(e.repeat){e.preventDefault();return;}
    const index=entries.indexOf(e.target);
    if(index<0)return;
    e.preventDefault();
    if(e.ctrlKey||e.altKey||e.shiftKey||e.metaKey)return;
    const invalid=entries.slice(0,index+1).find(invalidField);
    if(invalid){
      invalid.focus();
      invalid.select();
      return;
    }
    (entries[index+1]||finish()).focus();
  });
}

export function gradeSettingsDialog(db,api,refresh){
  if(document.querySelector("dialog[open]")||!db.finance?.gradeSettings||
    !["erp_view","erp_manage","erp_finance_write"].every(p=>db.permissions.includes(p)))return;
  const modal=document.createElement("dialog"),settings=db.finance.gradeSettings;
  modal.id="gradeSettings";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-label","매출등급가 설정");
  modal.innerHTML=`<h2>매출등급가 설정</h2>
    <form autocomplete="off">
      <label class="gradeMode">매출등급가 비율조정<select name="mode">
        <option value="off">사용안함</option><option value="on">사용함</option></select></label>
      <div class="gradeSettingRow"><span>등급</span><span>매출등급 라벨</span><span>등급별 비율 (%)</span></div>
      ${settings.ranks.map((r,i)=>`<div class="gradeSettingRow" data-rank="${i+1}">
        <span>${i+1}등급</span>
        <input aria-label="${i+1}등급 라벨" maxlength="16" value="${esc(r.label)}">
        <input aria-label="${i+1}등급 비율" maxlength="15" inputmode="decimal" value="${esc(r.rate)}"></div>`).join("")}
      <p>직원 공통 설정입니다. 사용함을 선택하면 등급가 비교창에서 비율을 불러올 수 있습니다. 기존 단가는 그대로 유지됩니다.</p>
      <p role="alert"></p><div class="buttons"><button type="button" data-close>닫기</button>
        <button type="submit" class="primary">설정 저장</button></div>
    </form>`;
  const form=modal.querySelector("form"),error=form.querySelector("[role=alert]");
  form.elements.mode.value=settings.enabled?"on":"off";
  const rates=[...form.querySelectorAll("[data-rank] input:last-child")];
  const validateRate=field=>{
    const rank=rates.indexOf(field);
    if(rank<0||!rankQuote(1,field.value).error)return false;
    error.textContent=(rank+1)+"등급 비율을 확인하세요. −100% 이상, 소수점 넷째 자리까지 입력하세요.";
    return true;
  };
  gradeEntryKeys(modal,[...form.querySelectorAll("select,input")],validateRate,()=>form.querySelector("[type=submit]"));
  form.oninput=()=>{error.textContent="";};
  let busy=false;
  form.onsubmit=async e=>{
    e.preventDefault();
    if(busy)return;
    const ranks=Array.from(form.querySelectorAll("[data-rank]"),row=>{
      const [label,rate]=Array.from(row.querySelectorAll("input"),el=>el.value.trim());
      return {label,rate};
    });
    const bad=rates.find(validateRate);
    if(bad){bad.focus();return;}
    const request=crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
    const payload={op:"grade_settings",actor:db.actor,request,ranks,enabled:form.elements.mode.value==="on",revision:settings.revision};
    busy=true;
    for(const el of form.elements)el.disabled=true;
    try{
      await api(payload);
      await refresh("매출등급가 설정 저장 완료");
      modal.close();
    }catch(err){
      busy=false;
      for(const el of form.elements)el.disabled=false;
      error.textContent=err.message;
    }
  };
  modal.oncancel=e=>{if(busy)e.preventDefault();};
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
}

export function rankPreview(sku,cost,count=8,editor=null,settings=null){
  if($("rankPreview"))return;
  const modal=document.createElement("dialog");
  modal.id="rankPreview";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-label","매출 등급가 비교");
  modal.innerHTML=`<h2>매출 등급가 비교</h2>
    <p>${esc(sku.code)} · ${esc(sku.name)}</p>
    <label class="rankBase">매입단가 (원)<input inputmode="numeric" maxlength="12" value="${esc(cost)}"></label>
    <div class="rankRow rankHead"><span>등급</span><span>가산율 (%)</span><span>매출단가 (원)</span></div>
    ${Array.from({length:count},(_,i)=>`<label class="rankRow"><span>${i+1}등급${settings?.ranks[i].label?" · "+esc(settings.ranks[i].label):""}</span>
       <input aria-label="${i+1}등급 가산율 (%)" inputmode="decimal" maxlength="15">
       <output aria-live="polite"></output></label>`).join("")}
    <small>매입단가에 입력한 비율만큼 더한 뒤 원 단위로 반올림합니다. 비율은 소수점 네 자리까지 입력하세요. 공란과 0%는 기존 단가를 유지합니다.
      ${editor?"단가만 입력란에 반영하며 기본정보 저장 시 확정됩니다.":"비교값은 저장되지 않습니다."}</small>
    ${editor?'<div data-changes role="status"></div>':""}
    <div class="buttons">${settings?.enabled?"<button data-load>설정 비율 불러오기</button>":""}<button data-reset>비율 지우기</button><button data-close>닫기</button>
    ${editor?'<button class="primary" data-apply disabled>변경 확인</button>':""}</div>`;
  document.body.append(modal);
  const base=modal.querySelector(".rankBase input"), rows=[...modal.querySelectorAll("label.rankRow")];
  const apply=modal.querySelector("[data-apply]"),review=modal.querySelector("[data-changes]");
  const entries=[base,...rows.map(row=>row.querySelector("input"))];
  gradeEntryKeys(modal,entries,field=>rankQuote(base.value,field===base?"":field.value).error,
    ()=>apply&&!apply.disabled?apply:modal.querySelector("[data-close]"));
  const collect=()=>gradeChanges(base.value,rows.map(row=>row.querySelector("input").value),editor.values);
  let pending=null;
  const draw=()=>{
    for(const row of rows){
      const result=rankQuote(base.value,row.querySelector("input").value), out=row.querySelector("output");
      out.textContent=result.error||(result.skip?"유지":result.price==null?"—":fmt(result.price));
      out.classList.toggle("invalid",Boolean(result.error));
    }
    if(apply){
      pending=null;
      const {changes,error}=collect();
      const mismatch=base.value!==String(cost??"");
      apply.disabled=mismatch||!changes.length;
      apply.textContent="변경 확인";
      review.textContent=mismatch?"매입단가는 품목 기본정보에서 먼저 수정하세요.":error||
        (changes.length?changes.length+"개 등급 변경 예정":"변경할 등급이 없습니다.");
    }
  };
  if(apply)apply.onclick=()=>{
    const {changes}=collect();
    if(!changes.length||base.value!==String(cost??""))return draw();
    if(pending===JSON.stringify(changes)){
      modal.close();
      editor.apply(changes);
      return;
    }
    pending=JSON.stringify(changes);
    review.textContent=changes.map(({index,before,after})=>
      (index+1)+"등급　"+(before===""?"미등록":fmt(before)+"원")+" → "+fmt(after)+"원").join("\n");
    apply.textContent="입력란에 반영";
    review.scrollIntoView({block:"nearest"});
  };
  modal.oninput=draw;
  const loadRates=()=>{
    rows.forEach((row,i)=>{row.querySelector("input").value=settings.ranks[i].rate;});
    draw();
  };
  if(settings?.enabled)modal.querySelector("[data-load]").onclick=loadRates;
  modal.querySelector("[data-reset]").onclick=()=>{
    for(const row of rows)row.querySelector("input").value="";
    draw();
  };
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  if(settings?.enabled&&editor?.useRates)loadRates();
  else draw();
  modal.showModal();
  (base.value?rows[0].querySelector("input"):base).focus();
}

// Item numbers sort as text. The hyphen marker belongs only to the comparison.
const compareItemText=new Intl.Collator("ko",{numeric:false}).compare;
export function compareCatalogCodes(left,right){
  return compareItemText(left.replaceAll("-","<<->>"),right.replaceAll("-","<<->>"))||
    compareItemText(left,right);
}

// Only shared product fields belong here. Party-specific aliases use their own scope.
export function productCatalogMatch(row,profile,categoryName,query){
  const key=query.trim().normalize("NFC").toLowerCase();
  return !key||[row.code,row.name,profile?.alias,profile?.brand,categoryName]
    .some(value=>value?.normalize("NFC").toLowerCase().includes(key));
}

export function productBrandMatch(brand,filter){
  if(!filter)return true;
  const name=(brand??"").trim();
  if(filter==="assigned")return !!name;
  if(filter==="empty")return !name;
  return !!name&&filter==="brand:"+name;
}
export function productPrintMatch(record,code,name){
  const norm=text=>String(text??"").normalize("NFC").trim().toLowerCase();
  return norm(record.code).includes(norm(code))&&norm(record.name).includes(norm(name));
}

// Both bulk actions operate on the current preview, including its exclusion rule.
export function setPrintSelection(records,selected,visible,include){
  for(const row of records){
    if(!visible(row))continue;
    if(include)selected.add(row.id);
    else selected.delete(row.id);
  }
}

// The picker can narrow the current preview, never widen its print scope.
export function productPrintSelection(rows,selected){
  const scope=new Set(rows.map(row=>row.id));
  const checked=new Set([...scope].filter(id=>selected.has(id)));
  return {
    checked,
    matches:(row,code,name)=>scope.has(row.id)&&productPrintMatch(row,code,name),
    get size(){return scope.size;},
    apply(){
      for(const id of scope){
        if(checked.has(id))selected.add(id);
        else selected.delete(id);
      }
    }
  };
}

export function pickerPrintRows(stock,options){
  const grouped=new Map(options.map(([,,fields])=>[fields[0],[]]));
  for(const row of stock)grouped.get(row.code)?.push(row);
  return [...grouped.values()].flat();
}

export function productPrintPrices(entries,side,party,through){
  const prices=new Map();
  if(!through||!["purchase","sale"].includes(side))return prices;
  for(const e of entries){
    if(!eligiblePrintPrice(e,side,party,through))continue;
    if(!prices.has(e.sku_id)||prices.get(e.sku_id).price_order<e.price_order)prices.set(e.sku_id,e);
  }
  return prices;
}

export function productPrint(db,records,view={},source=null,capacities=new Map()){
  if(!records.length)return;
  if(source){
    if(!source.matches("#itemPicker[open]:modal")||document.querySelector("#productPreview[open]"))return;
  }else if(document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog");
  modal.id="productPreview";
  modal.setAttribute("aria-labelledby","productPreviewTitle");
  modal.innerHTML=`<h2 id="productPreviewTitle">품목리스트 인쇄옵션</h2>
    <form><div class="printOptions">
      <label>보고서 제목<input name="title" value="품목 현황" maxlength="60"></label>
      <label>보고서 유형<select name="format"><option value="simple">간단히</option>
        <option value="inventory">자세히 · 재고 전용</option><option value="detail">자세히 · 항목 선택</option></select></label>
      <label>표시 항목<select name="column"><option value="empty">공란으로</option><option value="stock">재고 수량</option>
       ${capacities.size?'<option value="kitCapacity">세트 구성 가능 수량</option>':""}
       ${db.finance?'<option value="sale">출고 단가 · 최근 매출</option><option value="purchase">입고 단가 · 최근 매입</option><option value="base">입고 단가 · 품목대장 기준</option>':""}
      </select></label>
      <label>인쇄 방향<select name="orientation"><option value="portrait">세로인쇄</option><option value="landscape">가로인쇄</option></select></label>
      <label>품목구분<select name="printItemType"></select></label>
      <label>품목코드 검색<input type="search" name="filterCode" autocomplete="off" placeholder="코드 일부"></label>
      <label>품목명 검색<input type="search" name="filterName" autocomplete="off" placeholder="품목명 일부"></label>
      <button type="button" data-clear-search>코드·품목명 초기화</button>
      <label class="excludeReport"><input name="excludeReport" type="checkbox" checked>보고서 미출력 품목 제외</label><small data-print-exclusions role="status" hidden></small>
    </div><div class="buttons"><button type="button" data-pick-items>품목 선택</button>
      <button type="button" data-all>전체 선택</button><button type="button" data-none>전체 해제</button>
      <button type="button" data-pick-cancel>선택 취소</button><button type="button" data-pick-apply class="primary">선택 적용</button>
      <button type="button" data-close>닫기</button><button type="submit" class="primary">인쇄</button></div></form>
    <section><h3></h3><p></p><div></div></section>`;
  document.body.append(modal);
  const form=modal.querySelector("form"),f=form.elements,body=modal.querySelector("section");
  const previous=view.productPrintOptions;
  const category=view.category==="none"?"미분류":db.itemCategories?.rows.find(r=>String(r.code)===view.category)?.name;
  const brand=view.brandFilter==="assigned"?"등록 품목":view.brandFilter==="empty"?"미등록 품목":
    view.brandFilter?.startsWith("brand:")?"「"+view.brandFilter.slice(6)+"」":"";
  if(previous){
    f.title.value=previous.title;
    if([...f.column.options].some(o=>o.value===previous.column))f.column.value=previous.column;
  }
  let customColumn=f.column.value;
  const selected=new Set(records.map(r=>r.id)),prices=new Map();
  const historyProducts=new Map();
  const types=new Map((db.itemProfiles||[]).map(p=>[p.code,p.item_type]));
  const typeOf=r=>types.get(r.code)||"none";
  if(!view.itemType)f.printItemType.add(new Option("조회한 구분 전체",""));
  if(view.itemType!=="kit"){
    for(const type of new Set(records.map(typeOf)))f.printItemType.add(new Option(type==="none"?"미지정":type,type));
  }
  if(view.itemType==="kit"||!view.itemType&&records.some(r=>productTypeMatch("kit",null,db.componentRecipes,r.id)))
    f.printItemType.add(new Option("세트 · 구성 등록","kit"));
  f.printItemType.disabled=!!view.itemType;
  const inScope=r=>productTypeMatch(f.printItemType.value,typeOf(r),db.componentRecipes,r.id)&&
    productPrintMatch(r,f.filterCode.value,f.filterName.value);
  const hiddenCodes=new Set((db.itemProfiles||[]).filter(p=>p.exclude_report).map(p=>p.code));
  let picker=null;
  const visible=r=>picker?picker.matches(r,f.filterCode.value,f.filterName.value):
    inScope(r)&&(!f.excludeReport.checked||!hiddenCodes.has(r.code));
  const checked=()=>picker?.checked??selected;
  const pick=form.querySelector("[data-pick-items]");
  const submit=form.querySelector("button[type=submit]");
  const partyLabel=document.createElement("label"),dateLabel=document.createElement("label");
  partyLabel.innerHTML='단가 거래처<select name="priceParty"></select>';
  dateLabel.innerHTML='거래일 기준<input type="date" name="priceThrough" required>';
  const party=partyLabel.querySelector("select"),through=dateLabel.querySelector("input");
  // Use the same KST snapshot as the rows even if the browser crosses midnight.
  through.max=through.value=db.asOf.slice(0,10);
  through.oninput=draw;
  const selectedParties=new Map();
  let priceSide="",lastPriceScope="";
  party.onchange=()=>selectedParties.set(priceSide,party.value);
  if(db.finance){
    for(const row of db.itemProfiles||[])prices.set("base:"+row.code,{price:row.purchase_price});
    if(!source)for(const p of db.finance.products)historyProducts.set(p.code,p);
  }
  function syncPrices(key){
    if(!db.finance||!["sale","purchase"].includes(key)){
      partyLabel.remove();
      dateLabel.remove();
      return;
    }
    if(priceSide!==key){
      priceSide=key;
      party.replaceChildren(new Option("전체 거래처",""));
      for(const p of db.parties||[])if(!p.trade_side||p.trade_side===key)
        party.add(new Option(p.name+" · "+p.code,p.id));
      party.value=selectedParties.get(key)||"";
    }
    if(!partyLabel.isConnected)f.column.closest("label").after(partyLabel,dateLabel);
    const cutoff=through.validity.valid?through.value:"";
    const scope=[key,party.value,cutoff].join("/");
    if(scope===lastPriceScope)return;
    lastPriceScope=scope;
    const recent=productPrintPrices(db.finance.entries,key,party.value,cutoff);
    for(const p of db.finance.products)prices.set(key+":"+p.code,recent.get(p.id));
  }
  function summary(){
    const exclusions=form.querySelector("[data-print-exclusions]");
    exclusions.hidden=true;
    if(picker){
      body.querySelector("h3").textContent="인쇄할 품목 선택";
      body.querySelector("p").textContent=`현재 대상 ${picker.size}건 · 검색 결과 ${records.filter(visible).length}건 · 총 선택 ${picker.checked.size}건`;
      submit.disabled=true;
      return;
    }
    body.querySelector("h3").textContent=f.title.value.trim()||"품목 현황";
    const chosen=records.filter(r=>visible(r)&&selected.has(r.id));
    const count=chosen.length;
    const hasKits=chosen.some(r=>capacities.has(r.id));
    const omitted=records.filter(r=>inScope(r)&&hiddenCodes.has(r.code));
    const excluded=omitted.length;
    if(excluded){
      const retained=omitted.filter(row=>selected.has(row.id)).length;
      exclusions.textContent=f.excludeReport.checked?"제외 "+excluded+"건 · 해제 시 "+retained+"건 선택 복원":
        "미출력 지정 "+excluded+"건 중 "+retained+"건 출력";
      exclusions.hidden=false;
    }
    body.querySelector("p").textContent="조회 시각 "+db.asOf.slice(0,16).replace("T"," ")+" · "+count+"개 품목·창고"+
      (f.filterCode.value.trim()||f.filterName.value.trim()?" · 검색 결과 중 선택한 행만 출력":"")+
      (category?" · 품목분류 "+category:"")+
      (brand?" · 브랜드 "+brand:"")+
      (f.format.value==="inventory"?" · 재고 전용":"")+
      (hasKits&&(f.format.value!=="simple"||f.column.value==="stock")?" · 세트의 실재고·판매가능 등은 본품 기준":"")+
      (f.column.value==="kitCapacity"?" · 창고별 단독 구성 기준 · 공유 구성품이 있으면 합산 불가 · 구성 미등록은 공란":"")+
      (f.printItemType.value?" · 품목구분 "+f.printItemType.selectedOptions[0].text:"")+
      (excluded&&f.excludeReport.checked?" · 미출력 제외 "+excluded+"건":"")+
      (f.column.value==="base"?" · 품목대장 기준 매입단가 (미등록은 공란)":
        partyLabel.isConnected?through.validity.valid?
          " · "+party.selectedOptions[0].text+" · 단가 기준일 "+through.value+"까지 전 창고 최근 확정 단가 (취소 제외, 세액 별도, 이력 없으면 공란)":
          " · 단가 기준일을 확인하세요. "+through.max+"까지 조회할 수 있습니다.":"");
    const invalid=partyLabel.isConnected&&!through.validity.valid;
    submit.disabled=!count||invalid;
    pick.disabled=invalid||!records.some(visible);
  }
  function draw(){
    const inventory=f.format.value==="inventory";
    f.column.disabled=inventory;
    f.column.value=inventory?"stock":customColumn;
    const detail=!picker&&(inventory||f.format.value==="detail"),key=picker?"stock":f.column.value;
    syncPrices(key);
    const scope=f.filterCode.value.trim()||f.filterName.value.trim()?"검색분":picker?"대상":f.printItemType.value?"구분":f.excludeReport.checked&&hiddenCodes.size?"표시분":"전체";
    form.querySelector("[data-all]").textContent=scope+" 선택";
    form.querySelector("[data-none]").textContent=scope+" 해제";
    modal.classList.toggle("landscape",f.orientation.value==="landscape");
    const showPrice=["purchase","sale","base"].includes(key);
    const headings=["선택","품목코드","품목명","단위","창고",...(detail?["안전재고","확정 홀딩","출고예약","검수 대기","판매가능"]:[]),
      {sale:"출고 단가",purchase:"입고 단가",base:"기준 매입단가",stock:"실재고",kitCapacity:"구성 가능(세트)",empty:"기록란"}[key]];
    body.querySelector("div").innerHTML="<table><thead><tr>"+headings.map(h=>"<th>"+h+"</th>").join("")+"</tr></thead><tbody>"+
      records.map((r,i)=>{
        if(!visible(r))return "";
        const amount=key==="stock"?r.actual:key==="kitCapacity"?capacities.get(r.id):prices.get(key+":"+r.code)?.price;
        const cells=[r.code,r.name,r.unit,r.warehouse,...(detail?[r.safety,r.held,r.reserved,r.blocked,r.available].map(fmt):[]),
          key==="kitCapacity"&&amount===null?"확인 필요":amount==null?"":fmt(amount)];
        const history=picker&&historyProducts.has(r.code)?
          `<button type="button" data-print-history aria-keyshortcuts="F8" aria-label="${esc(r.code)} 전 창고 거래내역 조회 (F8)">거래내역 (F8)</button>`:"";
        return `<tr><td><input aria-label="${esc(r.name)} ${esc(r.warehouse)} 선택" type="checkbox" data-index="${i}" ${checked().has(r.id)?"checked":""}>${history}</td>`+
          cells.map((c,index)=>showPrice&&index===cells.length-1&&amount!=null?
            `<td data-amount="${amountTone(amount)}">${esc(c)}</td>`:"<td>"+esc(c)+"</td>").join("")+"</tr>";
      }).join("")+"</tbody></table>";
    summary();
  }
  body.onchange=e=>{
    const id=records[Number(e.target.dataset.index)].id;
    if(e.target.checked)checked().add(id);else checked().delete(id);
    summary();
  };
  function showPrintHistory(target){
    const box=target.closest("tbody tr")?.querySelector("input[data-index]");
    if(!picker||!box)return;
    const product=historyProducts.get(records[Number(box.dataset.index)].code);
    if(!product)return;
    const side=f.column.value;
    const priceBasis=["purchase","sale"].includes(side)?{
      side,sku:product.id,party:party.value,through:through.validity.valid?through.value:"",
      entry:prices.get(side+":"+product.code)?.id,
      label:(side==="purchase"?"매입":"매출")+" · "+party.selectedOptions[0].text+" · "+
        (through.validity.valid?through.value+"까지":"단가 기준일 확인 필요")
    }:null;
    slipSearch(db,null,product.code,null,null,{fromPrint:true,priceBasis},product);
  }
  body.onclick=e=>{
    if(e.target.closest("[data-print-history]"))showPrintHistory(e.target);
  };
  let lastFilter=f.filterCode;
  body.onkeydown=e=>{
    const row=e.target.closest("tbody tr");
    if(!row||!plainTradeKey(e))return;
    if(e.key==="F8"&&row.querySelector("[data-print-history]")){
      e.preventDefault();
      showPrintHistory(e.target);
      return;
    }
    if(!picker)return;
    if(e.key==="Escape"){
      e.preventDefault();
      lastFilter.focus();
      return;
    }
    const rows=row.parentElement.rows;
    const next=journalRowStep(e,row.sectionRowIndex,rows.length);
    if(next===undefined)return;
    e.preventDefault();
    rows[next].querySelector("input[data-index]").focus();
  };
  body.ondblclick=e=>{
    if(!picker||e.target.closest("input,button"))return;
    const box=e.target.closest("tbody tr")?.querySelector("input[data-index]");
    if(!box)return;
    box.focus({preventScroll:true});
    box.click();
  };
  f.title.oninput=summary;
  for(const field of [f.filterCode,f.filterName]){
    field.onfocus=()=>{lastFilter=field;};
    field.oninput=draw;
    field.onkeydown=e=>{
      if(e.isComposing||e.keyCode===229)return;
      const move=picker&&plainTradeKey(e)&&["Enter","ArrowDown","ArrowUp"].includes(e.key);
      if(move||e.key==="Enter")e.preventDefault();
      if(!move)return;
      const rows=body.querySelector("tbody").rows;
      rows[e.key==="ArrowUp"?rows.length-1:0]?.querySelector("input[data-index]").focus();
    };
  }
  form.querySelector("[data-clear-search]").onclick=()=>{
    f.filterCode.value=f.filterName.value="";
    draw();
    f.filterCode.focus();
  };
  form.onchange=e=>{
    if(e.target===f.column&&!f.column.disabled)customColumn=f.column.value;
    if(![f.title,f.filterCode,f.filterName].includes(e.target))draw();
  };
  form.onsubmit=e=>{
    e.preventDefault();
    if(picker||submit.disabled||!records.some(r=>visible(r)&&selected.has(r.id)))return;
    const scoped=partyLabel.isConnected&&(party.value||through.value!==through.max);
    view.productPrintOptions={title:f.title.value.trim()||"품목 현황",column:scoped?"empty":f.column.value};
    window.print();
  };
  form.querySelector("[data-all]").onclick=()=>{setPrintSelection(records,checked(),visible,true);draw();};
  form.querySelector("[data-none]").onclick=()=>{setPrintSelection(records,checked(),visible,false);draw();};
  pick.onclick=()=>{
    picker=productPrintSelection(records.filter(visible),selected);
    picker.previous=[f.filterCode.value,f.filterName.value];
    for(const field of [f.filterCode,f.filterName]){
      field.setAttribute("aria-keyshortcuts","Enter ArrowUp ArrowDown");
      field.title="Enter·↓ 첫 행 · ↑ 마지막 행 · Space 선택 · Esc 검색 복귀";
    }
    f.filterCode.value=f.filterName.value="";
    f.excludeReport.disabled=true;
    modal.classList.add("choosingItems");
    draw();
    f.filterCode.focus();
  };
  function finishPick(apply){
    if(apply)picker.apply();
    for(const field of [f.filterCode,f.filterName]){
      field.removeAttribute("aria-keyshortcuts");
      field.removeAttribute("title");
    }
    [f.filterCode.value,f.filterName.value]=picker.previous;
    picker=null;
    f.excludeReport.disabled=false;
    modal.classList.remove("choosingItems");
    draw();
    pick.focus();
  }
  form.querySelector("[data-pick-apply]").onclick=()=>finishPick(true);
  form.querySelector("[data-pick-cancel]").onclick=()=>finishPick(false);
  modal.oncancel=e=>{if(picker){e.preventDefault();finishPick(false);}};
  form.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  draw();modal.showModal();
}

const slipKey=r=>r.id+":"+r.factor;
// Checks belong to this open list only. A new snapshot may reorder its rows,
// add transactions or cancel an original without removing its posted row.
const journalChecks=new WeakMap();
function journalCheckScope(v){
  return JSON.stringify([v.period,v.from,v.to,v.query,v.filters,v.itemView,v.split]);
}
function journalCheckValue(r){
  return JSON.stringify([r.effective_on,r.kind,r.reference,r.party_id,r.book_id,r.sku_id,r.quantity,
    r.price,r.tax,r.gross,r.reversal_id,r.manual_group,r.voucher_line,r.settlement_group,r.target_id,
    r.balju_order,r.balju_line,r.memo,r.voucher_ref,r.voucher_count,r.settlement_count,r.cost_type,
    r.booking_batch,r.freight_key,r.balju_link,r.movement_id,r.copy_origin_id,r.no_proof]);
}
// The same search can show a whole voucher in trade view but only its
// matching line in journal view. Never use a partial selection for actions.
export function journalCheckVisibility(rows,selection){
  if(!selection.size)return {checked:selection,pending:null};
  const visible=new Set(rows.map(slipKey));
  let missing=0;
  for(const key of selection)if(!visible.has(key))missing++;
  return missing?{checked:new Set(),pending:{selection,missing}}:{checked:selection,pending:null};
}
// F8 reads the focused item without changing the selected or checked lines.
// The detail panel can include a sibling excluded from the current result.
export function journalListLine(row,preferredId){
  const lines=rowLines(row);
  return lines.find(e=>e.id===preferredId)||lines[0];
}
export function journalHistoryLine(rows,current,voucher,id){
  if(!current)return;
  if(id==null||id===current.id)return current;
  if(!voucher?.lines.some(line=>line.id===id))return;
  return rows.find(line=>line.id===id&&line.factor===current.factor);
}
export function journalCheckSnapshot(rows,checked){
  return new Map(rows.filter(r=>checked.has(slipKey(r))).map(r=>[slipKey(r),journalCheckValue(r)]));
}
export function restoreJournalChecks(rows,saved){
  const checked=new Set();
  if(!saved?.size)return checked;
  for(const r of rows){
    const key=slipKey(r);
    if(saved.has(key)&&saved.get(key)===journalCheckValue(r))checked.add(key);
  }
  return checked.size===saved.size?checked:null;
}

export const priorityText=r=>r.slip_priority==="very_important"?"매우중요":r.slip_priority==="important"?"중요":"";
export function priorityMark(r){
  const label=priorityText(r);
  return label?`<span class="entryPriority" data-level="${r.slip_priority}">${label}</span>`:"";
}

export const proofText=r=>r.no_proof===true?"증빙없음":"";
export function internalMarks(r){
  return priorityMark(r)+(proofText(r)?'<span class="entryProof">증빙없음</span>':"");
}

// displayLines has already been validated by voucherListRows. Keep each
// original reference even if the listing shows a common voucher number.
export function slipMemoLines(r,selected){
  return rowLines(r).map(line=>({
    reference:line.reference,memo:line.memo||"",sku:line.sku_id,
    current:!!selected&&line.id===selected.id&&line.factor===selected.factor
  }));
}

export function slipMemoCell(r,value=r.memo){
  const mark=internalMarks(r);
  if(!r.displayLines&&!(r.memo?.length>=18))return mark+esc(value);
  return mark+`<button type="button" data-slip-memo title="적요 전체 보기" aria-haspopup="dialog">${esc(value||"전체 적요")}</button>`;
}

export function showSlipMemo(r,selected,products=[]){
  if(!(r?.displayLines||r?.memo?.length>=18)||document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog");
  modal.id="slipMemo";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-label","적요 전체 보기");
  modal.innerHTML=`<h2>적요 전체 보기</h2>
    <p>${[r.effective_on||r.trade_date,r.factor===-1?"취소":"",r.reference,r.party||r.book,r.party_code].filter(Boolean).map(esc).join(" · ")}</p>
    <div class="memoText"></div><div class="buttons"><button type="button" autofocus>닫기</button></div>`;
  const body=modal.querySelector(".memoText");
  if(r.displayLines){
    const catalog=new Map(products.map(p=>[p.id,p]));
    const label=r.settlement_group?"배정":"품목";
    body.classList.add("groupMemos");
    body.innerHTML=slipMemoLines(r,selected).map((line,i)=>{
      const product=catalog.get(line.sku);
      const heading=[label+" "+(i+1),line.reference,product?.code,product?.name].filter(Boolean).join(" · ");
      return `<div data-memo-line${line.current?' aria-current="true"':""}>
        <strong>${line.current?"선택 행 · ":""}${esc(heading)}</strong><span>${esc(line.memo||"—")}</span></div>`;
    }).join("");
  }else{
    body.textContent=r.memo;
    const order=orderDetail({order:r.balju_order,line:r.balju_line});
    if(order){
      const source=document.createElement("p");
      source.textContent=order;
      body.before(source);
    }
  }
  modal.querySelector("button").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
  body.querySelector("[aria-current]")?.scrollIntoView({block:"nearest"});
}

export function dayPrintScope(rows,current,checked){
  return current?rows.filter(r=>r.effective_on===current.effective_on&&(!checked.size||checked.has(slipKey(r)))):[];
}

const journalVoucherLabels={in:"입금전표",out:"출금전표",transfer:"대체전표"};
// Shipping and fee lines carry a bookkeeping quantity of one, never a product unit.
export function returnCharge(original){
  if(!["shipping","fee"].includes(original?.cost_type)||original.quantity!==1||
      original.sku_id||original.movement_id||original.manual_stock_id||
      entryAmountIssue({qty:1,price:original.price,tax:original.tax})||
      original.price+original.tax!==original.gross)return "";
  return original.cost_type==="shipping"?"택배비":"수수료";
}

export function ledgerReportCharge(r,entries){
  if(["sale","purchase"].includes(r.kind))return returnCharge(r);
  if(!["sale_return","purchase_return"].includes(r.kind))return "";
  const source=entries?.get(r.target_id);
  // A filtered report can contain only the credit or its reversal. Resolve its
  // immutable source, never a similar memo, order number or cash settlement.
  if(source?.state!=="posted"||!source.id||source.id!==r.target_id||!source.reference||
      !source.party_id||source.party_id!==r.party_id||r.kind!==source.kind+"_return"||
      !standaloneLine(r)||r.cost_type||r.target!=null&&r.target!==source.reference||
      r.party_code&&source.party_code&&r.party_code!==source.party_code||
      r.trade_date&&source.trade_date&&r.trade_date<source.trade_date||
      r.quantity!==1||r.price!==source.price||r.tax!==source.tax||r.gross!==source.gross)return "";
  return returnCharge(source);
}

export function chargeCreditIssue(row,entries){
  return !!(row?.kind?.endsWith("_return")&&entries?.get(row.target_id)?.cost_type&&!ledgerReportCharge(row,entries));
}

export function journalReportRows(rows,products,{scope,order,kind,vouchers,itemSides,excludeNoProof,cashProof},current,checked,cash=false,entries=null){
  const output=[];
  for(const r of rows){
    if(r.state!=="posted"||cash&&!r.book_id)continue;
    if((cash?cashProof==="exclude":!itemSides&&excludeNoProof)&&r.no_proof===true)continue;
    if(!cash&&vouchers&&!vouchers.includes(r.cash>0?"in":r.cash<0?"out":"transfer"))continue;
    if(scope==="selected"&&!checked.has(slipKey(r))||scope==="current"&&(!current||slipKey(current)!==slipKey(r)))continue;
    const line=journalRow(r),sku=products.get(r.sku_id);
    if(!cash&&itemSides&&(!sku||!isItemSlip(r)||!itemSides.includes(r.kind.split("_")[0])))continue;
    const incoming=cash?(r.cash>0?BigInt(r.cash):0n):BigInt(line[6].replaceAll(",","")||0);
    const outgoing=cash?(r.cash<0?-BigInt(r.cash):0n):BigInt(line[7].replaceAll(",","")||0);
    if(kind==="in"&&!incoming||kind==="out"&&!outgoing)continue;
    const label=cash?r.book:[r.party||r.book,r.party_code].filter(Boolean).join(" · ");
    const detail=sku&&isItemSlip(r)?signedItem(r):null;
    const charge=cash?"":ledgerReportCharge(r,entries);
    if(charge)line[2]+=journalChargeSuffix(r,charge);
    else if(!cash&&chargeCreditIssue(r,entries))line[2]+=" · 원전표 확인 필요";
    else if(r.credit_source_id&&r.creditCharge)line[2]+=" · "+r.creditCharge;
    output.push({line,sku,label,incoming,outgoing,detail,charge,entry:r});
  }
  const cmp=(a,b)=>String(a??"").localeCompare(String(b??""),"ko",{numeric:true});
  if(order==="party")output.sort((a,b)=>cmp(a.entry.party,b.entry.party)||cmp(a.entry.party_code,b.entry.party_code));
  if(order==="sku")output.sort((a,b)=>cmp(a.sku?.code,b.sku?.code));
  if(!cash&&(order==="category"||order==="brand"||order==="itemType")){
    const group=r=>r.sku?.[order]??"";
    output.sort((a,b)=>Number(group(a)==="")-Number(group(b)==="")||
      cmp(group(a),group(b))||cmp(a.sku?.code,b.sku?.code));
  }
  return output;
}

// Keep charges in the original sale/purchase total. Only verified credits
// have separate summary rows, even when the source predates the report.
function statusTradeKind(r,entries,summary=false){
  if(summary&&!r.kind.endsWith("_return"))return r.kind;
  const charge=ledgerReportCharge(r,entries);
  return charge?r.kind+":"+(charge==="택배비"?"shipping":"fee"):r.kind;
}

// The activity stream is already in effective date / decision order (newest first).
// One book at a time: cash, or receivables less payables for a single party code.
export function inOutRows(records,{cash,book,from="",to="",carry=true,verify=false,entries=null}){
  const totals=()=>new Map(itemKinds.map(kind=>[kind,{net:0n,tax:0n}]));
  const trades=totals(),displayTrades=totals();
  const groups=new Map(),lines=[];
  let opening=carry&&cash&&(!to||book.opening_date<=to)?BigInt(book.opening):0n;
  let debit=0n,credit=0n,income=0n,expense=0n;
  for(let i=records.length-1;i>=0;i--){
    const r=records[i];
    if(r.state!=="posted"||(cash?r.book_id:r.party_id)!==book.id||to&&r.effective_on>to)continue;
    if(!carry&&from&&r.effective_on<from)continue;
    if(verify&&!journalSides(r))return null;
    const change=cash?BigInt(r.cash):BigInt(r.ar)-BigInt(r.ap);
    if(from&&r.effective_on<from){
      opening+=change;
      continue;
    }
    const account=accounts[r.kind]||"기타";
    const group=groups.get(account)||{account,kinds:new Set(),debit:0n,credit:0n,count:0};
    const displayKind=cash?r.kind:statusTradeKind(r,entries);
    const summaryKind=r.kind.endsWith("_return")?displayKind:r.kind;
    group.kinds.add(summaryKind);
    const dr=change>0n?change:0n,cr=change<0n?-change:0n;
    group.count++;
    group.debit+=dr;
    group.credit+=cr;
    groups.set(account,group);
    debit+=dr;
    credit+=cr;
    const flow=BigInt(r.cash);
    if(flow>0n)income+=flow;
    else expense-=flow;
    if(trades.has(r.kind)){
      const sign=BigInt(r.factor),tax=sign*BigInt(r.tax||0),net=sign*BigInt(r.gross)-tax;
      if(!displayTrades.has(summaryKind))displayTrades.set(summaryKind,{net:0n,tax:0n});
      for(const amounts of [trades.get(r.kind),displayTrades.get(summaryKind)]){
        amounts.net+=net;
        amounts.tax+=tax;
      }
    }
    lines.push({r,displayKind,account,dr,cr,balance:opening+debit-credit});
  }
  // Returns retain their own sign in the account activity. Deduct them once,
  // independently of the credit or cash used to settle the return.
  const afterReturns=kind=>{
    const original=trades.get(kind),returned=trades.get(kind+"_return");
    return {net:original.net-returned.net,tax:original.tax-returned.tax};
  };
  return {trades,displayTrades,sales:afterReturns("sale"),purchases:afterReturns("purchase"),
    groups:[...groups.values()],lines,opening,debit,credit,income,expense,balance:opening+debit-credit};
}

// Only cash books measure actual money flow. Party rows track receivables less payables.
export function inOutColumns(cash,accounting=false){
  if(accounting)return {group:"계정과목",increase:"차변",decrease:"대변",
    note:cash?"입금은 차변, 출금은 대변입니다.":"미수 증가·미지급 감소는 차변, 미수 감소·미지급 증가는 대변입니다."};
  return cash?{group:"거래 구분",increase:"입금액",decrease:"출금액",
    note:"입금액만큼 잔액이 늘고 출금액만큼 줄어듭니다."}:
    {group:"거래 구분",increase:"증가액",decrease:"감소액",
      note:"잔액은 받을 돈에서 줄 돈을 뺀 금액입니다. 외상 매출과 대금 지급은 증가, 외상 매입과 수금은 감소로 표시합니다."};
}

const statusKinds={...kinds,receipt:"거래처 입금",payment:"거래처 출금",
  "sale:shipping":"매출 택배비","sale:fee":"매출 수수료",
  "purchase:shipping":"매입 택배비","purchase:fee":"매입 수수료",
  "sale_return:shipping":"매출 택배비 감액","sale_return:fee":"매출 수수료 감액",
  "purchase_return:shipping":"매입 택배비 감액","purchase_return:fee":"매입 수수료 감액"};

// Preserve the account filter across views, but name the transactions actually
// present in this period. A return can be the only entry in the sales account.
export function inOutGroupName(group,accounting){
  if(!group)return "전체";
  if(accounting)return group.account;
  return Object.keys(statusKinds).filter(key=>group.kinds.has(key)).map(key=>statusKinds[key]).join(" · ")||group.account;
}

export function inOutCell(title,value,trade=false){
  // Monetary columns are BigInt. Counts, references and dates must remain plain.
  const money=typeof value==="bigint";
  const attr=money?' data-amount="'+amountTone(value)+'"':"";
  const text=money?fmt(value):trade&&Object.hasOwn(statusKinds,value)?tradeLabel(value.split(":")[0],statusKinds[value]):esc(value);
  return `<td data-label="${esc(title)}"${attr}>${text}</td>`;
}

// A group restricts the printed details, never the book's running balance.
export function inOutDetail(report,group){
  if(group&&!report.groups.some(g=>g.account===group))return null;
  const lines=group?report.lines.filter(x=>x.account===group):report.lines;
  let increase=0n,decrease=0n;
  for(const line of lines){
    increase+=line.dr;
    decrease+=line.cr;
  }
  return {lines,increase,decrease};
}

export function inOutStatus(db,view,source,focused){
  if(!db.finance||document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog");
  modal.id="tradePreview";
  modal.className="ioReport inOutStatus";
  modal.setAttribute("aria-label","입출현황");
  const books=db.finance.books,parties=db.parties,today=db.asOf.slice(0,10);
  const issue=ledgerReportIssue(db.finance);
  const entries=issue?new Map():new Map(db.finance.entries.map(r=>[r.id,r]));
  const records=issue?[]:db.finance.activity.map(a=>({...entries.get(a.id),...a}));
  const cash=source==="cash"||source==="journal"&&(focused?.book_id||!parties.length);
  const remembered={party:focused?.party_id,cash:focused?.book_id};
  if(source!=="journal")remembered[source]=view.scope||remembered[source]||"";
  modal.innerHTML=`<form class="buttons">
    <label>장부 구분<select name="mode"><option value="party">거래처원장</option><option value="cash">입출금 장부</option></select></label>
    <label>조회 장부<select name="scope"></select></label>
    <label class="carry"><input type="checkbox" name="carry" checked>이월기초잔액 포함</label>
    <label>시작일<input name="from" type="date" max="${today}" value="${esc(view.from)}"></label>
    <label>종료일<input name="to" type="date" max="${today}" value="${esc(view.to)}"></label>
    <div><button type="button" data-accounting aria-controls="ioResults">회계보기</button>
      <button type="button" data-close>닫기</button>
      <select name="printScope" aria-label="인쇄 범위">
        <option value="all">집계 + 내역</option><option value="summary">집계만</option><option value="detail">거래내역만</option>
      </select><button class="primary" type="submit">인쇄</button></div>
    </form><section id="ioResults"></section>`;
  document.body.append(modal);
  const form=modal.querySelector("form"),f=form.elements,body=modal.querySelector("section");
  const print=form.querySelector("[type=submit]");
  const toggle=form.querySelector("[data-accounting]");
  f.mode.value=cash?"cash":"party";
  f.carry.checked=view.inOutCarry??true;
  let group="",accounting=false;
  function directory(){
    const id=remembered[f.mode.value];
    const money=f.mode.value==="cash",items=money?books:parties;
    f.scope.replaceChildren();
    for(const p of items){
      const side=({purchase:"매입처",sale:"매출처"})[p.trade_side]||"미분류";
      f.scope.add(new Option(money?p.name:p.name+" · "+p.code+" · "+side,p.id));
    }
    if(id!=null){
      const exists=items.some(p=>p.id===id);
      if(!exists)f.scope.add(new Option("조회 장부 선택",""));
      f.scope.value=exists?id:"";
    }
    remembered[f.mode.value]=f.scope.value;
  }
  const table=(titles,rows,cls,tradeColumn=-1)=>`<div><table class="${cls}"><thead><tr>${titles.map(h=>"<th>"+h+"</th>").join("")}</tr></thead>
    <tbody>${rows.map(row=>"<tr>"+row.map((v,i)=>inOutCell(titles[i],v,i===tradeColumn)).join("")+"</tr>").join("")}</tbody></table></div>`;
  const amount=value=>`<strong data-amount="${amountTone(value)}">${fmt(value)}</strong>`;
  function draw(){
    print.disabled=true;
    if(issue){body.textContent=issue+" 새로고침 후 입출현황을 다시 여세요.";return;}
    const cash=f.mode.value==="cash",book=(cash?books:parties).find(p=>p.id===f.scope.value);
    if(!book){body.textContent=f.scope.options.length>1?"조회할 장부를 선택하세요.":"조회할 장부가 없습니다.";return;}
    const from=f.from.value,to=f.to.value,carry=f.carry.checked;
    if(!form.checkValidity()||from&&to&&from>to){body.textContent="오늘까지의 조회 기간을 확인하세요.";return;}
    if(cash&&to&&book.opening_date>to){body.textContent="장부 개설일 이전입니다.";return;}
    const s=inOutRows(records,{cash,book,from,to,carry,entries,verify:true});
    if(!s){body.textContent="장부 증감과 전표 금액이 일치하지 않습니다. 선택 기간과 이월 거래를 확인하세요.";return;}
    const selected=inOutDetail(s,group);
    if(!selected){body.textContent="선택한 구분을 다시 확인하세요.";return;}
    const {lines:detail,increase,decrease}=selected;
    modal.dataset.ioPrint=f.printScope.value;
    const summary=[["전체",s.lines.length,s.debit,s.credit,s.debit-s.credit],
      ...s.groups.map(g=>[inOutGroupName(g,accounting),g.count,g.debit,g.credit,g.debit-g.credit])];
    const groupName=inOutGroupName(s.groups.find(g=>g.account===group),accounting);
    const columns=inOutColumns(cash,accounting);
    const title=f.scope.selectedOptions[0].text;
    body.innerHTML=`<h2>${esc(title)} 입출현황</h2>
      <p>${esc(from||"처음")} ~ ${esc(to||today)}　·　${carry?"이월·기초 포함":"이월·기초 제외"}　·　확정 거래 기준 (검색어·열 필터 제외)　·　원</p>
      <div class="ioSummaryBlock">
      <div class="ioBalance"><span>${carry?"이월·기초":"이월 제외"}　${amount(s.opening)}</span>
        <span>입금합계　${amount(s.income)}</span><span>출금합계　${amount(s.expense)}</span>
        <b>${carry?(cash?"장부 잔액":"미수 − 미지급"):"기간 증감"}　${amount(s.balance)}</b></div>
      ${cash?"":`<h3>입출구분 집계 · 장부 금액</h3>
        ${table(["구분","공급가액","세액","부가세 포함금액"],[
          ...s.displayTrades,["순매출",s.sales],["순매입",s.purchases]
        ].map(([label,t])=>[label,t.net,t.tax,t.net+t.tax]),"ioTrades",0)}
        <p>순매출은 매출에서 반입과 매출 비용 감액을, 순매입은 매입에서 반출과 매입 비용 감액을 뺀 금액입니다. 환불·이월 정산은 중복 차감하지 않습니다.</p>`}
      <p>${columns.note} 취소는 반대 방향으로 반영합니다.</p>
      ${table([columns.group,"건수",columns.increase,columns.decrease,"증감"],summary,"ioAccounts")}
      </div>
      <div class="ioDetailBlock">
      <h3>${esc(groupName)} 거래내역 · ${detail.length}건</h3>
      <p class="ioDetailSum">내역 합계　${columns.increase} ${amount(increase)}　${columns.decrease} ${amount(decrease)}　증감 ${amount(increase-decrease)}</p>
      ${detail.length?table(["거래일",columns.group,"적요","전표번호",columns.increase,columns.decrease,carry?"장부 잔액":"누적 증감"],
        detail.map(({r,displayKind,account,dr,cr,balance})=>[r.effective_on,accounting?account:displayKind,
          (r.factor<0?"취소 ":"")+(accounting?(statusKinds[displayKind]||kinds[r.kind])+" · ":"")+(r.memo||""),
          r.reference,dr,cr,balance]),"ioDetails",accounting?-1:1):"<p>해당 기간의 확정 거래가 없습니다.</p>"}
      <p>${carry?"장부 잔액":"누적 증감"}은 선택한 장부 전체 기준입니다. 내역 합계는 위에 표시된 거래만 포함합니다.</p>
      </div>
      <p class="ioHelp">${columns.group}을 선택하면 해당 내역만 표시합니다. 집계는 선택한 장부 전체 기준입니다.</p>`;
    body.querySelectorAll(".ioAccounts tbody tr").forEach((tr,i)=>{
      const key=i?s.groups[i-1].account:"";
      const button=document.createElement("button");
      button.type="button";
      button.textContent=summary[i][0];
      button.setAttribute("aria-pressed",String(key===group));
      tr.cells[0].replaceChildren(button);
      tr.onclick=()=>{
        group=key;
        draw();
        body.querySelector(".ioAccounts button[aria-pressed=true]").focus({preventScroll:true});
      };
    });
    print.disabled=false;
  }
  toggle.onclick=()=>{
    accounting=!accounting;
    toggle.textContent=accounting?"거래보기":"회계보기";
    draw();
  };
  form.oninput=e=>{
    if(e.target!==f.from&&e.target!==f.to)return;
    group="";
    draw();
  };
  form.onchange=e=>{
    if(e.target===f.mode)directory();
    if(e.target===f.scope)remembered[f.mode.value]=f.scope.value;
    if(e.target===f.carry)view.inOutCarry=f.carry.checked;
    if(e.target!==f.carry&&e.target!==f.printScope)group="";
    draw();
  };
  form.onsubmit=e=>{e.preventDefault();draw();if(!print.disabled)window.print();};
  form.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  directory();
  draw();
  modal.showModal();
}

export function journalOrderRow({entry:r,label,line,detail,sku}){
  const {gross,tax}=signedAmounts(r,tradeDirection(r));
  const book=r.book&&r.party?" · "+esc(r.book):"";
  const product=detail?"<br> "+esc([sku.code,sku.name,"순수량 "+fmt(detail.quantity)+" "+(sku.unit||"")].join(" · "))+" · 단가 "+amountHTML(r.price,true):"";
  const supply=detail?" 공급가액 "+amountHTML(detail.net,true):"";
  const credit=r.kind.endsWith("_credit")?" · 장부 차감":"";
  return `<span>${esc(line[0])} · ${esc(label)}${book} · ${tradeLabel(r.kind,line[2])}${credit}<br>
    ${esc(printedVoucherNumber(r))}　${esc(line[4])}${product}</span>
    <span class="orderAmounts">${detail?"합계":"금액"} ${amountHTML(gross,true)}${supply} 세액 ${amountHTML(tax,true)}</span>`;
}

function arrangeJournal(data,current,apply){
  arrangePrintRows(data,apply,{
    id:"journalOrder",title:"거래내역 출력순서 바꾸기",
    note:"이번 인쇄와 엑셀에만 적용합니다. 조회 조건이나 정렬을 바꾸면 초기화됩니다.",
    initial:current?data.findIndex(row=>slipKey(row.entry)===slipKey(current)):0,
    reference:row=>printedVoucherNumber(row.entry),
    render:journalOrderRow
  });
}

export function arrangePrintRows(data,apply,{id,title,note,reference,describe,render,initial=0}){
  if(data.length<2||$(id))return;
  const modal=document.createElement("dialog"),rows=data.slice();
  modal.className="ledgerPicker";
  modal.id=id;
  modal.setAttribute("aria-label",title);
  modal.innerHTML=`<h2>${esc(title)}</h2>
    <p>${esc(note)}</p>
    <div class="pickerList"></div><p role="status" aria-live="polite"></p>
    <div class="buttons"><button data-up>↑ 위로</button><button data-down>↓ 아래로</button>
    <button data-cancel>닫기</button><button data-apply class="primary">확인</button></div>`;
  const list=modal.querySelector(".pickerList"),up=modal.querySelector("[data-up]"),down=modal.querySelector("[data-down]");
  const footer=modal.querySelector(".buttons");
  list.innerHTML=rows.map(row=>
    `<button type="button" tabindex="-1" aria-pressed="false">${render?render(row):"<span>"+describe(row).map(esc).join("<br>")+"</span>"}</button>`).join("");
  let index=initial>=0&&initial<rows.length?initial:0;
  function select(next){
    const previous=list.children[index];
    previous.setAttribute("aria-pressed","false");
    previous.tabIndex=-1;
    index=next;
    const active=list.children[index];
    active.tabIndex=0;
    active.setAttribute("aria-pressed","true");
    up.disabled=index===0;
    down.disabled=index===rows.length-1;
    modal.querySelector("[role=status]").textContent=`${rows.length}건 중 ${index+1}번째 · ${reference(rows[index])}`;
    // On narrow screens the dialog scrolls behind the sticky action buttons.
    modal.style.scrollPaddingBottom=getComputedStyle(footer).position==="sticky"?footer.offsetHeight+"px":"";
    active.scrollIntoView({block:"nearest"});
  }
  function move(step){
    const next=index+step;
    if(next<0||next>=rows.length)return;
    const active=list.children[index],other=list.children[next];
    [rows[index],rows[next]]=[rows[next],rows[index]];
    if(step<0)other.before(active);
    else other.after(active);
    select(next);
    if(step<0?up.disabled:down.disabled)active.focus({preventScroll:true});
  }
  function selectButton(e){
    const button=e.target.closest("button");
    if(button&&button!==list.children[index])select([...list.children].indexOf(button));
  }
  list.addEventListener("click",selectButton);
  list.addEventListener("focusin",selectButton);
  list.onkeydown=e=>{
    const next=journalRowStep(e,index,rows.length);
    if(next===undefined)return;
    e.preventDefault();
    list.children[next].focus({preventScroll:true});
  };
  up.onclick=()=>move(-1);
  down.onclick=()=>move(1);
  modal.querySelector("[data-cancel]").onclick=()=>modal.close();
  modal.querySelector("[data-apply]").onclick=()=>{modal.close();apply(rows,rows[index]);};
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  list.children[index].autofocus=true;
  modal.showModal();
  select(index);
}

// Reconstruct only a fully posted batch from its original lines. Never infer membership
// from a common reference prefix, or combine an unrelated posting or a return.
// Only expand a verified, visible payment group. A search match, order number
// or shared reference on its own never selects other vouchers for printing.
export function settlementPrintRows(summary,current){
  const lines=summary?.displayLines;
  if(!current?.settlement_group||current.state!=="posted"||!lines?.includes(current)||
      lines.some(e=>e.balju_order||e.booking_batch))return [];
  const grouped=voucherListRows(lines);
  return grouped.length===1&&grouped[0].displayLines?.length===lines.length?grouped[0].displayLines:[];
}

export function manualPrintRows(source,current){
  if(!current?.manual_group||current.factor!==1||current.reversal_id||
      !["sale","purchase"].includes(current.kind))return [];
  const rows=source.filter(e=>e.manual_group===current.manual_group).sort(compareEntrySerial);
  if(rows.length<2||rows[0].manual_count!==rows.length||rows[0].id!==current.manual_group||
      !rows.some(e=>e.id===current.id)||new Set(rows.map(e=>e.id)).size!==rows.length||
      rows.some(e=>e.kind!==current.kind||e.party_id!==current.party_id||e.trade_date!==current.trade_date||
        e.state!=="posted"||e.factor!==1||e.reversal_id||!e.sku_id||e.movement_id||e.booking_batch||e.balju_link||e.balju_line||e.balju_order))return [];
  // A partial voucher must never fall back to a batch of unrelated manual lines.
  if(rows.some(e=>e.voucher_ref||e.voucher_line||e.voucher_count)||current.voucher_ref){
    if(rows.some(e=>e.voucher_count!==rows.length))return [];
    return voucherDetails(rows,current)?.lines||[];
  }
  return rows;
}

// A return can point to one line of a multi-item sale outside the current dates.
export function statementVoucherRows(source,row){
  if(!row||row.factor!==1||row.reversal_id||row.state!=="posted")return [];
  let sale=row;
  if(row.kind==="sale_return"){
    if(!row.target_id||row.balju_link||row.balju_order||row.balju_line||row.movement_id)return [];
    sale=source.find(e=>e.id===row.target_id&&e.factor===1);
    if(!sale||!sale.party_id||sale.party_id!==row.party_id||sale.sku_id!==row.sku_id)return [];
  }
  return sale.kind==="sale"&&sale.voucher_ref?manualPrintRows(source,sale):[];
}

// Classify by the column, never by matching digits in a reference, unit or memo.
const printAmounts=new Set(["입금액","출금액","잔액","입고입금액","출고출금액","입금·매입액","출금·매출액","장부 차감액","단가","평균단가","공급가액","세액","합계"]);
export function journalPrintCells(headers,cells,kind,inline=null){
  return cells.map((value,i)=>{
    const label=headers[i];
    // Weighted averages are already rounded to hundredths. Preserve the displayed sign without parsing a float.
    const amount=label==="평균단가"&&typeof value==="string"&&/^-?[\d,]+\.\d{1,2}$/.test(value)?
      value.replace(/[,.]/g,""):value;
    const tone=printAmounts.has(label)&&amountTone(amount);
    const attr=tone?' data-amount="'+tone+'"':"";
    let text=label==="구분"?tradeLabel(kind,value):esc(value);
    if(label==="적요"&&inline)text=[text,journalItemNote(inline)].filter(Boolean).join(" · ");
    if(label==="비고"&&journalCredits.includes(kind))text=highlightWon(text);
    return '<td data-label="'+esc(label)+'"'+attr+'>'+text+'</td>';
  }).join("");
}

function journalItemNote({sku,detail,entry,charge}){
  const values=charge?signedAmounts(entry,tradeDirection(entry)):detail;
  const product=charge?"":esc(sku.code+" · "+sku.name+"　"+fmt(detail.quantity)+" "+sku.unit)+
    " × "+amountHTML(entry.price,true)+"　";
  return product+"공급가액 "+amountHTML(values.net,true)+" · 세액 "+amountHTML(values.tax,true);
}

function journalItemsSheet(data,title,scope,total,manual=false,returns=""){
  const headers=["날짜","거래처","구분","전표번호","품목","순수량","단가","공급가액","세액","합계"];
  const body=data.map(({entry:r,sku,line,label,detail:d})=>{
    const cells=[line[0],label,line[2],printedVoucherNumber(r),sku.code+" · "+sku.name,
      fmt(d.quantity)+" "+sku.unit,fmt(r.price),fmt(d.net),fmt(d.tax),fmt(d.gross)];
    return "<tbody><tr>"+journalPrintCells(headers,cells,r.kind)+"</tr>"+
      (r.memo?`<tr class="printNote"><td colspan="${headers.length}">${esc(r.memo)}</td></tr>`:"")+"</tbody>";
  }).join("");
  const {purchases,sales}=itemSlipTotals(data.map(row=>row.entry));
  const sum=(label,b)=>!total||!b.count?"":`<p class="printSum">${label} ${b.count}건　공급가액 ${amountHTML(b.net,true)}　세액 ${amountHTML(b.tax,true)}　합계 ${amountHTML(b.gross,true)}</p>`;
  return `<section><h2>${title}</h2><p>${scope}　출력 ${journalPrintCount(data)} · 원</p>
    <div><table><thead><tr>${headers.map(h=>"<th>"+h+"</th>").join("")}</tr></thead>${body}</table></div>
    ${sum("순매입",purchases)}${sum("순매출",sales)}${returns}
    <small>${manual?"함께 입력한 원거래 기준입니다. 반품·결제는 별도 전표입니다.":
      "반입과 반출은 차감하고 취소는 원거래와 반대로 계산합니다. 결제 전표는 제외합니다."}</small></section>`;
}

// The six movement totals are based on the included activities. A cancellation
// offsets its own kind. Return credits reduce the ledger without moving cash.
function journalTotalKind(kind){
  return ["receipt","purchase_refund"].includes(kind)?"income":
    ["payment","sale_refund"].includes(kind)?"expense":kind;
}
const journalMovements=["income","purchase","sale_return","expense","sale","purchase_return"];
const journalAdjustments=Object.keys(statusKinds).filter(key=>key.includes("_return:"));
function journalAmounts(rows,entries){
  const sums=new Map();
  for(const row of rows){
    const key=journalTotalKind(statusTradeKind(row,entries,true));
    sums.set(key,(sums.get(key)??0n)+BigInt(row.gross)*BigInt(row.factor));
  }
  return sums;
}
export function journalKindTotals(data){
  const sums=journalAmounts(data.map(r=>r.entry));
  return Object.fromEntries(journalMovements.map(key=>[key,sums.get(key)??0n]));
}
const journalCredits=["sale_credit","purchase_credit"];
export function journalCreditTotals(rows){
  return checkedJournalTotals(rows.filter(row=>journalCredits.includes(row.kind)));
}
export function checkedJournalTotals(rows,showAllMovements=false,entries=null){
  return journalTotals(rows,showAllMovements,false,entries);
}
function journalTotals(rows,showAllMovements,html,entries){
  const sums=journalAmounts(rows,entries);
  if(showAllMovements)for(const key of journalMovements)if(!sums.has(key))sums.set(key,0n);
  return [...journalMovements,...journalAdjustments,...journalCredits]
    .filter(key=>sums.has(key)).map(key=>html?
      tradeLabel(key.split(":")[0],statusKinds[key])+" "+amountHTML(sums.get(key),true):
      statusKinds[key]+" "+fmt(sums.get(key))+"원").join("　");
}

function compactJournalSheet(data,title,scope,total,finance,balanceDay,returns,entries){
  const headers=["거래일자","장부명","구분","전표번호","적요/품목명","입금·매입액","출금·매출액","장부 차감액"];
  const rows=data.map(({entry:r,line,sku,label})=>{
    const memo=[...new Set([r.memo,sku?.name].filter(Boolean))].join(" · ");
    const credit=r.kind.endsWith("_credit")?fmt(BigInt(r.gross)*BigInt(r.factor)):"";
    const cells=[line[0],label,line[2],printedVoucherNumber(r),memo,line[6],line[7],credit];
    return "<tbody><tr>"+journalPrintCells(headers,cells,r.kind)+"</tr></tbody>";
  }).join("");
  let totals="",balances="";
  if(total){
    totals=`<p class="printSum">${journalTotals(data.map(r=>r.entry),true,true,entries)}</p>`;
  }
  if(balanceDay){
    const report=dayComparison(finance,balanceDay);
    const amounts=[report.books.at(-1),...report.balances];
    balances=`<p class="journalBalances">전체 장부 · ${esc(balanceDay)} 기준　${amounts.map(([label,,v])=>esc(label)+" "+amountHTML(v,true)).join("　")}<br>
      잔액은 검색·출력 조건과 관계없이 해당 날짜까지의 확정 내역과 장부 기초잔액을 포함합니다.</p>`;
  }
  return `<section class="journalCompact"><h2>${title} · 간단히</h2>
    <p>${scope}　${journalPrintCount(data)} · 원</p>
    <div><table><thead><tr>${headers.map(h=>"<th>"+h+"</th>").join("")}</tr></thead>${rows}</table></div>
    ${totals}${returns}<small>반입·반출과 비용 감액은 해당 매출·매입에서 뺍니다. 취소는 해당 구분에서 빼고, 이월 차감은 입출금에 포함하지 않습니다.</small>
    ${balances}</section>`;
}

// A single posting can have related activity outside the search period.
export function currentJournalContext(finance,row,detail=true){
  const index=journalEntryIndex(finance);
  const entry=index?.get(row.id);
  if(!entry||entry.state!=="posted"||entry.kind!==row.kind||entry.gross!==row.gross||
      !finance.activity.some(a=>a.id===entry.id&&a.factor===row.factor&&a.effective_on===row.effective_on))
    return "원전표 확인 필요";
  const notes=[];
  if(row.factor===-1)notes.push("취소분 · 원거래일 "+(entry.trade_date||"확인 필요"));
  else if(entry.reversal_id)notes.push("취소된 원거래 · 취소일 "+(entry.reversed_on||"확인 필요")+" · 취소 전 금액");
  if(!detail)return notes.join(" · ");
  // Older print snapshots can omit zero tax. Match only an exact, untaxed
  // original for the caption. Do not fill in the printed amounts or search data.
  const parent=index.get(entry.target_id);
  const identity=parent?.cost_type&&entry.kind===parent.kind+"_return"&&entry.tax===undefined&&
    parent.tax===0&&entry.price===entry.gross?{...entry,tax:0}:entry;
  const target=tradeTarget(identity,index,finance.activity);
  const returned=returnSource(entry,index,finance.activity);
  const isReturn=["sale_return","purchase_return"].includes(entry.kind);
  if(target&&(!isReturn||index.get(target.id).sku_id===entry.sku_id))notes.push(target.label);
  else if(isReturn)notes.push("원전표 확인 필요");
  if(returned)notes.push(returned.label);
  if(entry.copy_origin_id){
    const original=index.get(entry.copy_origin_id);
    if(original?.state==="posted"&&original.id!==entry.id&&original.reference)
      notes.push("복사 원본 "+printedVoucherNumber(original)+(original.reversal_id?" (취소)":""));
  }
  const origin=slipOrigin(identity,index,entry.freight_key||entry.target_id?
    dispatchFreightIndex(finance.entries):new Map());
  if(origin.charge){
    notes.push(origin.charge);
    if(!entry.sku_id&&itemKinds.includes(entry.kind)&&Number.isSafeInteger(entry.tax)){
      const amounts=signedAmounts(entry,tradeDirection(row));
      notes.push("공급가액 "+fmt(amounts.net)+"원 · 세액 "+fmt(amounts.tax)+"원");
    }
  }
  if(origin.order||origin.line)notes.push(orderDetail(origin));
  if(!entry.reversal_id&&entry.cost_type&&["sale","purchase"].includes(entry.kind)){
    // A focused original still prints its face amount. Only a posted, active
    // credit merits a note, independently of date, search and checkbox filters.
    const credits=finance.entries.filter(other=>other.target_id===entry.id&&other.state==="posted"&&
      !other.reversal_id&&["sale_return","purchase_return"].includes(other.kind));
    if(credits.length){
      const label=credits.length===1&&ledgerReportCharge(credits[0],index);
      notes.push(label?label+" 감액 확정 "+fmt(entry.gross)+"원 · 감액 전 금액":"비용 감액 내역 확인 필요");
    }
  }
  if(!entry.reversal_id&&entry.sku_id&&["sale","purchase"].includes(entry.kind)){
    let quantity=0;
    for(const other of finance.entries){
      if(other.target_id!==entry.id||other.state!=="posted"||other.reversal_id||
          !["sale_return","purchase_return"].includes(other.kind))continue;
      if(other.kind!==entry.kind+"_return"||other.party_id!==entry.party_id||other.sku_id!==entry.sku_id||
          other.price!==entry.price||!Number.isSafeInteger(other.quantity)||other.quantity<1||
          !Number.isSafeInteger(entry.quantity)||quantity+other.quantity>entry.quantity){
        quantity=-1;
        break;
      }
      quantity+=other.quantity;
    }
    if(quantity<0)notes.push("반품 수량 확인 필요");
    else if(quantity){
      const unit=finance.products.find(p=>p.id===entry.sku_id)?.unit||"";
      notes.push((entry.kind==="sale"?"반입":"반출")+" 확정 "+fmt(quantity)+unit+" · 반품 전 금액");
    }
  }
  return notes.join(" · ");
}

// Only appearance is remembered. Never carry a row filter across print sessions.
export function journalFormatKey(actor,{cash,manual,currentOnly,settlement}){
  if(!actor||cash||manual)return null;
  const scope=settlement?"settlement":currentOnly?"current":"format";
  return "erp.journal."+scope+".v1."+actor;
}

export function journalPrintFormat(value){
  return {layout:value?.layout==="single"?"single":"list",detail:value?.detail!==false};
}
export function journalItemFormat(value,daily){
  const order=["party","sku","brand","category","itemType"].includes(value?.order)?value.order:"";
  return daily?{order,total:value?.total!==false}:{order};
}
function bindJournalItemFormat(f,key,daily){
  let list=null,items=null;
  const read=()=>({order:f.order.value,total:f.total.checked});
  const apply=value=>{
    f.order.value=Array.from(f.order.options).some(o=>o.value===value.order)?value.order:"";
    f.total.checked=value.total;
  };
  try{
    const saved=JSON.parse(localStorage.getItem(key));
    if(saved)items=journalItemFormat(saved,daily);
  }catch{}
  return target=>{
    if(target===f.layout){
      if(f.layout.value==="items"){
        list=read();
        if(items)apply({...list,...items});
      }else if(list){
        apply(list);
        list=null;
      }
    }else if(list&&(target===f.order||target===f.total)){
      items=read();
      try{localStorage.setItem(key,JSON.stringify(journalItemFormat(items,daily)));}catch{}
    }
  };
}
export function cashPrintRows(rows,from,to){
  return rows.filter(row=>(!from||row.effective_on>=from)&&(!to||row.effective_on<=to));
}

// Page-local only. The browser does not report whether printing succeeded.
const singlePrintRequests=new Map();

export function journalPrint(db,rows,current,{cash=false,cashPeriod=null,cashSearch=false,checked=new Set(),from,to,currentOnly=false,arrangeNow=false,manual=false,settlement=false}={}){
  if(!db.finance||!rows.length||document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog"),profiles=new Map((db.itemProfiles||[]).map(p=>[p.code,p]));
  const products=new Map(db.finance.products.map(p=>{
    const profile=profiles.get(p.code);
    return [p.id,{...p,brand:profile?.brand,category:profile?.category,itemType:profile?.item_type}];
  }));
  const entries=cash?null:journalEntryIndex(db.finance);
  modal.id="tradePreview";
  modal.className="journalPrint";
  const title=cash?"입출금 장부":"입출내역관리";
  const itemTitle=manual?"함께 입력한 품목내역서":(from&&from===to?"일일":"기간")+"거래 품목내역서";
  const daily=!!from&&from===to,canCompact=!cash&&!manual&&!currentOnly;
  const compactTitle=(daily?"일일":"기간")+"거래 내역서";
  const today=db.asOf.slice(0,10);
  modal.setAttribute("aria-label",title+" 인쇄 메뉴");
  const selected=rows.filter(r=>checked.has(slipKey(r))).length;
  const settlementHeads=new Map();
  if(rows.some(r=>r.settlement_group)){
    for(const e of db.finance.entries)if(e.settlement_group===e.id)settlementHeads.set(e.id,e);
  }
  modal.innerHTML=`<form class="buttons">
    <label>인쇄자료<select name="scope"><option value="all">조회 결과 전체</option>
      ${cash?"":'<option value="selected">선택자료 ('+fmt(selected)+'행)</option>'}
      <option value="current">해당전표 · ${current?esc(printedVoucherNumber(current)):""}</option></select></label>
    ${cash?["시작","종료"].map((label,i)=>`<label>출력 ${label}일<input type="date" name="${i?"cashTo":"cashFrom"}"
      min="${esc(from||"0001-01-01")}" max="${esc(to||"9999-12-31")}" value="${esc((i?to:from)||"")}" ${(i?to:from)?"required":""}></label>`).join(""):""}
    <label>구분<select name="kind"><option value="">모든자료</option>
      <option value="in">${cash?"입금":"입고·입금"}</option><option value="out">${cash?"출금":"출고·출금"}</option></select></label>
    <label>정렬순서<select name="order"><option value="">거래별</option><option value="party">거래처순</option>
      ${cash?"":'<option value="sku">품목코드순</option>'}
      ${cash||!db.itemProfiles?"":'<option value="category">품목분류순</option><option value="brand">브랜드순</option><option value="itemType">품목구분순</option>'}</select></label>
    <label>인쇄 양식<select name="layout"><option value="list">한장에 모아서</option><option value="single">한장에 하나씩</option>
      ${cash?'<option value="cashSimple">입출금 장부 · 간단히</option>':""}
      ${canCompact?`<option value="compact">${compactTitle} · 간단히</option>`:""}
      ${cash||settlement?"":`<option value="items">${itemTitle}</option>`}</select></label>
    ${canCompact?`<label hidden>전체 장부 잔액 기준일<select name="balanceDate">
      <option value="">표시 안 함</option>
      ${!daily&&from&&from<=today?`<option value="start">시작일 · ${esc(from)}</option>`:""}
      ${to&&to<=today?`<option value="end">${daily?"당일":"종료일"} · ${esc(to)}</option>`:""}
    </select></label>`:""}
    ${cash?"":`<fieldset class="itemSideFilter" hidden><legend>품목 거래 구분</legend>
      <label><input type="checkbox" name="itemSide" value="purchase" checked>매입·반출</label>
      <label><input type="checkbox" name="itemSide" value="sale" checked>매출·반입</label></fieldset>`}
    ${cash?"":`<fieldset class="voucherFilter"><legend>장부 입출금 기준 · 입출금이 없으면 대체</legend>
      ${Object.entries(journalVoucherLabels).map(([key,label])=>`<label><input type="checkbox" name="voucher" value="${key}" checked>${label}</label>`).join("")}
      <label title="수기 입력에서 증빙없음을 선택한 전표만 제외합니다."><input name="excludeNoProof" type="checkbox">증빙없음 표시 제외</label></fieldset>`}
    ${cash?`<label title="수기 전표에 표시한 증빙없음만 제외합니다. 증빙 발급 여부는 확인하지 않습니다.">증빙 구분<select name="cashProof">
      <option value="">모든자료</option><option value="exclude">증빙없음 표시 제외</option></select></label>`:""}
    <label><input name="detail" type="checkbox" checked>세부내역</label>
    ${cash?"":'<label><input name="inlineDetail" type="checkbox">적요 및 거래내역 한줄 인쇄</label>'}
    ${cash?"":'<label>인쇄 방향<select name="orientation"><option value="">기본 설정</option><option value="portrait">A4 세로인쇄</option><option value="landscape">A4 가로인쇄</option></select></label>'}
    <label><input name="total" type="checkbox" checked>소계함</label>
    ${cash?"":'<button type="button" data-arrange>출력순서 변경</button><button type="button" data-reset-order disabled>순서 초기화</button>'}
    <button type="button" data-xlsx>엑셀 출력</button><small data-sheet-status role="status"></small>
    ${currentOnly?'<small hidden data-request-note role="status"></small>':""}
    <button type="button" data-close>닫기</button><button type="submit" class="primary">인쇄</button>
    </form><div class="sheets"></div>`;
  const form=modal.querySelector("form"),sheets=modal.querySelector(".sheets"),f=form.elements;
  const print=form.querySelector("[type=submit]");
  // Printing a single voucher has its own detail preference, initially on.
  const formatKey=journalFormatKey(db.actor,{cash,manual,currentOnly,settlement});

  const updateItems=formatKey&&!currentOnly&&!settlement?
    bindJournalItemFormat(f,formatKey+(daily?".daily":".period"),daily):null;
  let format=journalPrintFormat();
  if(formatKey){
    try{format=journalPrintFormat(JSON.parse(localStorage.getItem(formatKey)));}catch{}
    if(!currentOnly)f.layout.value=format.layout;
    f.detail.checked=format.detail;
  }
  if(settlement){
    f.scope.options[0].text="결제 전표 전체 배정";
    f.scope.querySelector('[value="current"]').textContent="선택 배정 · "+printedVoucherNumber(current);
    f.scope.querySelector('[value="selected"]').remove();
    f.order.closest("label").hidden=true;
  }
  if(manual){
    f.scope.options[0].text="함께 입력한 원거래";
    f.layout.value="items";
  }
  if(currentOnly){
    f.scope.value="current";
    for(const option of [...f.scope.options])if(!option.selected)option.remove();
  }else if(selected)f.scope.value="selected";
  let custom=null,orderEntry=current;
  function resetOrder(){custom=null;orderEntry=current;draw();}
  const categories=reportCategoryFilter(form,rows,resetOrder);
  const reportIssue=cash?ledgerReportIssue(db.finance):
    activityDateIssue(db.finance.activity,entries);
  if(cash)f.cashFrom.oninput=f.cashTo.oninput=draw;
  const periodLabel=cash&&cashPeriod&&!cashSearch?document.createElement("label"):null;
  if(periodLabel)periodLabel.innerHTML='기간 잔액<select name="cashPeriodBalance"><option value="">표시 안 함</option><option value="show">이월·종료 잔액 표시</option></select>';
  function draw(){
    const options=new FormData(form),q=Object.fromEntries(options);
    const dateRange=cash&&q.scope==="all";
    if(cash)for(const field of [f.cashFrom,f.cashTo]){
      field.disabled=!dateRange;
      field.parentElement.hidden=!dateRange;
    }
    const start=dateRange?f.cashFrom.value:from,end=dateRange?f.cashTo.value:to;
    if(reportIssue||dateRange&&(!f.cashFrom.validity.valid||!f.cashTo.validity.valid||start&&end&&start>end)){
      print.disabled=true;
      form.querySelector("[data-xlsx]").disabled=true;
      sheets.textContent=!reportIssue?"장부 조회 기간 안에서 출력 시작일과 종료일을 확인하세요.":reportIssue+" 새로고침 후 장부 인쇄를 다시 여세요.";
      return;
    }
    const simpleCash=cash&&q.layout==="cashSimple";
    if(cash){
      f.detail.parentElement.hidden=simpleCash;
      // Use the same columns for preview and Excel, keeping the user's detailed layout setting.
      if(simpleCash)delete q.detail;
    }
    const items=!cash&&q.layout==="items";
    const compact=canCompact&&q.layout==="compact";
    if(canCompact){
      const available=compact&&q.scope==="all"&&f.balanceDate.options.length>1;
      f.balanceDate.parentElement.hidden=!available;
      if(!available)f.balanceDate.value="";
    }
    if(!cash){
      form.querySelector(".itemSideFilter").hidden=!items;
      form.querySelector(".voucherFilter").hidden=items;
      f.detail.parentElement.hidden=items||compact;
      f.inlineDetail.parentElement.hidden=items||compact||!q.detail;
      modal.classList.toggle("portrait",q.orientation==="portrait");
      modal.classList.toggle("landscape",q.orientation==="landscape");
      if(items)q.itemSides=options.getAll("itemSide");
      else q.vouchers=options.getAll("voucher");
    }
    const voucherNote=(q.vouchers&&q.vouchers.length<Object.keys(journalVoucherLabels).length?
      " · "+(q.vouchers.map(v=>journalVoucherLabels[v]).join(" · ")||"전표 구분 미선택"):"")+
      ((cash?q.cashProof==="exclude":q.vouchers&&q.excludeNoProof)?" · 증빙없음 표시 제외":"");
    const {filtered,condition}=categories();
    const source=dateRange?cashPrintRows(filtered,start,end):filtered;
    const data=custom??journalReportRows(source,products,q,current,checked,cash,entries);
    const before=q.scope==="selected"?selected:q.scope==="current"?(current?1:0):rows.length;
    const range=before!==data.length?fmt(before)+"행 중 "+fmt(data.length)+"행 출력":"";
    const scopeLabel=range&&q.scope==="selected"?"선택자료":f.scope.selectedOptions[0].text;
    const direction=q.kind?f.kind.selectedOptions[0].text:"";
    const sorting=custom?"수동순서":(items||f.order.value)?f.order.selectedOptions[0].text:"";
    const scopeNote=[scopeLabel,range,direction,sorting,journalPartialNote(data,settlementHeads)].filter(Boolean).map(esc).join(" · ");
    let scope=esc(start||"처음")+" ~ "+esc(end||"현재")+"　"+scopeNote+voucherNote+condition;
    if(q.scope==="current"&&data.length===1){
      const note=currentJournalContext(db.finance,data[0].entry,!!q.detail||items);
      const time=db.asOf?.slice(0,16).replace("T"," ");
      if(note||time)scope+='<span data-current-context>'+
        esc([note,time&&"조회 "+time+" 기준"].filter(Boolean).join(" · "))+"</span>";
    }
    let periodNote="";
    if(periodLabel){
      const balance=dateRange&&!q.cashProof&&!condition&&!q.kind&&(q.layout==="list"||simpleCash)&&data.length===source.length&&cashPeriod(start,end,source);
      if(!balance){
        periodLabel.querySelector("select").value="";
        periodLabel.remove();
      }else{
        if(!periodLabel.isConnected)f.layout.closest("label").after(periodLabel);
        if(q.cashPeriodBalance==="show")periodNote=`<p data-cash-period>${balance.openedDuring?"기간 중 개설잔액":"이월"} ${amountHTML(balance.opening,true)}　종료일 잔액 ${amountHTML(balance.closing,true)}</p>`;
      }
    }
    if(!cash){
      const arrange=form.querySelector("[data-arrange]"),reset=form.querySelector("[data-reset-order]");
      arrange.disabled=data.length<2;
      arrange.textContent=custom?"수동순서 변경":"출력순서 변경";
      arrange.onclick=()=>arrangeJournal(data,orderEntry,(next,focused)=>{
        custom=next;
        orderEntry=focused.entry;
        draw();
      });
      reset.disabled=!custom;
      reset.onclick=resetOrder;
    }
    {
      const download=form.querySelector("[data-xlsx]"),status=form.querySelector("[data-sheet-status]");
      const tooMany=data.length>300;
      const allocationNote=settlement&&data.length?(data.length===rows.length?"결제 전체":"결제 일부")+" · "+fmt(data.length)+"/"+fmt(rows.length)+"행 · ":"";
      status.textContent=allocationNote+(tooMany?"엑셀은 상세 300행까지 지원합니다. 기간이나 선택 범위를 줄이세요.":
        cash?"엑셀은 조회 행과 거래 직후 잔액만 저장 · 소계·기간 잔액 제외 · 최대 300행":
        compact?"엑셀은 거래행만 저장 · 소계와 잔액 제외":"엑셀은 소계 제외 · 최대 300행");
      download.disabled=!data.length||tooMany;
      download.onclick=async()=>{
        const inputs=[...form.querySelectorAll("select:enabled,input:enabled,button:enabled")];
        for(const control of inputs)control.disabled=true;
        status.textContent="엑셀 준비 중";
        try{
          const sheet=cash?{op:"journal_xlsx",cashBook:true,detail:!!q.detail,
            expectedBalances:data.map(({entry})=>String(entry.book_balance))}:
            items?{op:"ledger_xlsx",detail:true,itemReport:"lines",memoMode:"both"}:
            compact?{op:"journal_xlsx",compact:true,detail:false}:
            {op:"journal_xlsx",detail:!!q.detail};
          await downloadSheet({...sheet,actor:db.actor,
            rows:data.map(({entry})=>[entry.id,entry.factor])});
          status.textContent=allocationNote+"엑셀 "+fmt(data.length)+"행 · 소계 제외";
        }catch(err){status.textContent=err.message;}
        finally{for(const control of inputs)control.disabled=false;}
      };
    }
    print.disabled=!data.length;
    sheets.replaceChildren();
    if(!data.length){
      const reason=cash&&(condition||q.cashProof)?"출력 기간·증빙 구분·거래범주·입출금 조건에 맞는 전표가 없습니다.":
        items&&!q.itemSides.length?"매입·반출 또는 매출·반입을 선택하세요.":
        q.vouchers&&!q.vouchers.length?"입금전표, 출금전표, 대체전표 중 하나 이상을 선택하세요.":
        q.scope==="selected"&&!selected?"선택된 전표가 없습니다.":
        items&&q.kind?"품목 거래 구분과 입출 구분에 모두 맞는 전표가 없습니다. 구분을 모든자료로 바꿔 보세요.":
        "구분에 맞는 전표가 없습니다.";
      sheets.innerHTML='<p role="status">'+scope+"<br>"+reason+"</p>";
      return;
    }
    const returnTotals=part=>q.total&&!cash&&!manual?
      journalReturnLines(part.map(row=>row.entry),products,true,entries)
        .map(html=>`<p class="printSum" data-print-return>장부 반영 · ${html}</p>`).join(""):"";
    if(items||compact){
      if(items){
        const sides=q.itemSides.map(side=>manual?kinds[side]:side==="purchase"?"매입·반출":"매출·반입").join(" / ");
        sheets.innerHTML=journalItemsSheet(data,itemTitle,scope+" · "+sides,q.total,manual,returnTotals(data));
      }else{
        const balance=f.balanceDate.value;
        sheets.innerHTML=compactJournalSheet(data,compactTitle,scope,q.total,db.finance,
          balance==="start"?from:balance==="end"?to:null,returnTotals(data),entries);
      }
      return;
    }
    const headers=["날짜","장부명","구분","전표번호",...(q.detail?["계정과목","적요",cash?"거래처":"비고"]:[]),
      ...(cash?["입금액","출금액","잔액"]:["입고입금액","출고출금액"])];
    function sheet(part,index){
      const position=q.layout==="single"&&data.length>1?" · "+fmt(index+1)+"/"+fmt(data.length)+"행":"";
      let plus=0n,minus=0n;
      const body=part.map(({entry:r,line,label,detail,sku,charge,incoming,outgoing})=>{
        plus+=incoming;minus+=outgoing;
        const cells=[line[0],label,line[2],printedVoucherNumber(r),...(q.detail?[line[3],line[4],cash?[r.party,r.party_code].filter(Boolean).join(" · "):line[5]]:[]),
          incoming?fmt(incoming):"",outgoing?fmt(outgoing):"",...(cash?[fmt(r.book_balance)]:[])];
        const item=q.detail&&(detail||charge)?{sku,detail,charge,entry:r}:null;
        const inline=!cash&&q.inlineDetail?item:null;
        const note=item&&!inline?journalItemNote(item):!q.detail&&r.kind.endsWith("_credit")?highlightWon(esc(line[5])):"";
        return "<tbody><tr>"+journalPrintCells(headers,cells,r.kind,inline)+"</tr>"+
          (note?`<tr class="printNote"><td colspan="${headers.length}">${note}</td></tr>`:"")+"</tbody>";
      }).join("");
      const credits=q.total&&!cash?journalCreditTotals(part.map(row=>row.entry)):"";
      return `<section><h2>${title} · ${q.scope==="current"||q.layout==="single"?"전표":"거래내역서"}${simpleCash?" · 간단히":""}</h2>
        <p>${scope}　${journalPrintCount(part)}${position} · 원</p>
        <div><table><thead><tr>${headers.map(h=>"<th>"+h+"</th>").join("")}</tr></thead>${body}</table></div>
        ${q.total?`<p class="printSum">${cash?"입금":"입고입금"} ${amountHTML(plus,true)}　${cash?"출금":"출고출금"} ${amountHTML(minus,true)}${cash?"　증감 "+amountHTML(plus-minus,true):credits?"　"+highlightWon(esc(credits)):""}</p>`:""}
        ${returnTotals(part)}
        ${periodNote}
        <small>${cash?(q.cashProof?"수기 증빙없음 표시만 제외 · 증빙 발급 여부는 확인하지 않습니다. ":condition?"거래범주 적용 · 조회분만 집계. ":cashSearch?"검색 조건 적용 · 조회분만 집계. ":"")+(q.kind==="out"?"출금만 집계. ":q.kind==="in"?"입금만 집계. ":"")+"잔액은 각 거래 직후의 장부 잔액입니다.":"거래와 결제를 함께 표시합니다. 통장 잔액과 구분하세요."}</small></section>`;
    }
    sheets.innerHTML=q.layout==="single"?data.map((r,i)=>sheet([r],i)).join(""):sheet(data);
  }
  form.onchange=e=>{
    updateItems?.(e.target);
    if(formatKey&&["single","list"].includes(f.layout.value)&&[f.layout,f.detail].includes(e.target)){
      format=journalPrintFormat({layout:e.target===f.layout?f.layout.value:format.layout,detail:f.detail.checked});
      try{localStorage.setItem(formatKey,JSON.stringify(format));}catch{}
    }
    if(["scope","kind","order","voucher","itemSide","layout","excludeNoProof"].includes(e.target.name))resetOrder();
    else if(e.target.name!=="categoryMode")draw();
  };
  const requestKey=currentOnly&&db.actor!=null&&current?.id&&rows.length===1&&rows[0]===current?
    JSON.stringify([db.actor,current.id,current.factor,current.effective_on]):null;
  function showRequest(record){
    if(!record)return;
    const note=form.querySelector("[data-request-note]");
    note.textContent="이 화면에서 선택 행 인쇄 요청 "+fmt(record.count)+"회 · 최근 "+record.time+" (한국 시간) · 완료 여부 미확인";
    note.hidden=false;
  }
  if(requestKey)showRequest(singlePrintRequests.get(requestKey));
  form.onsubmit=e=>{
    e.preventDefault();
    if(print.disabled)return;
    const time=new Date();
    window.print();
    if(!requestKey)return;
    const record={count:(singlePrintRequests.get(requestKey)?.count??0)+1,
      time:time.toLocaleString("ko-KR",{timeZone:"Asia/Seoul"})};
    singlePrintRequests.set(requestKey,record);
    showRequest(record);
  };
  form.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  draw();
  modal.showModal();
  if(arrangeNow)form.querySelector("[data-arrange]")?.click();
}

export function journalDateCounts(source,ledger){
  const counts=new Map();
  for(const row of voucherListRows(source,ledger)){
    const count=counts.get(row.effective_on)??{vouchers:0,lines:0};
    count.vouchers++;
    count.lines+=row.displayLines?.length??1;
    counts.set(row.effective_on,count);
  }
  return counts;
}

export function adjacentTradeDates(dates,from,to){
  let previous="",next="";
  if(from&&to&&from>to)return {previous,next};
  for(const date of dates){
    if(from&&date<from&&date>previous)previous=date;
    if(to&&date>to&&(!next||date<next))next=date;
  }
  return {previous,next};
}

// A reversal shares its voucher ID with the original, even on the same day.
export function journalDateRow(source,view){
  if(!view.id)return null;
  let current=null;
  for(const row of source){
    if(row.id!==view.id||row.factor!==view.factor)continue;
    if(current||!row.effective_on)return null;
    current=row;
  }
  return current;
}

export function journalDateTarget(source,current,from,to){
  if(current&&(!from||current.effective_on>=from)&&(!to||current.effective_on<=to))return current;
  if(!from||from!==to)return null;
  // Jump by entry serial without reordering the ledger or its running balances.
  let first=null;
  for(const row of source){
    if(row.effective_on!==from)continue;
    if(!/^[1-9]\d*$/.test(row.serial))return null;
    if(!first||BigInt(row.serial)<BigInt(first.serial)||
       row.id===first.id&&row.factor===1&&first.factor===-1)first=row;
  }
  return first;
}

export function findJournalDate(v,source,apply,scope="",today,journalBook=""){
  const listId=scope?"finList":"dayList";
  // An empty filtered ledger may still remember a previous ID.
  const current=$(listId)?.querySelector("tr.selected,.cards .active")?journalDateRow(source,v):null;
  const counts=journalDateCounts(source,Boolean(scope));
  const status=scope&&v.drafts?"초안":"확정";
  let message=scope?scope+" · 날짜를 선택하면 검색 조건을 초기화합니다.":"확정 거래일을 선택하면 해당 날짜로 이동합니다.";
  if(journalBook)message=journalBook+" · 선택 장부의 확정 거래일입니다. 날짜를 고르면 전체 장부에서 해당 일자로 이동합니다.";
  if(!scope&&(v.query||Object.values(v.filters||{}).some(Boolean)))message+=" · 조회하면 검색 조건을 초기화합니다.";
  openDateSearch(v,counts,current?.effective_on,message,count=>
    status+" "+fmt(count.vouchers)+"건"+(count.lines!==count.vouchers?" · 상세 "+fmt(count.lines)+"행":""),
    status+" 거래가 없습니다.",selectDate,today);
  function selectDate(from,to,period){
    const selected=journalDateTarget(source,current,from,to);
    Object.assign(v,{from,to,scroll:0,query:"",filters:{},id:selected?.id??null,factor:selected?.factor});
    if(!scope)v.period=period;
    apply();
    // Applying a date replaces the dialog opener and both lists. Keep arrow
    // navigation on the rendered row (a card on narrow ledgers).
    const target=$(listId);
    const row=target&&selectedLedgerRow(target);
    if(row&&(!selected||v.id===selected.id&&v.factor===selected.factor)){
      row.focus({preventScroll:true});
      alignLedgerSelection(target);
      v.scroll=target.scrollTop;
    }else{
      (scope?document.querySelector('[data-fin="findDate"]'):$("dayPick"))?.focus();
    }
  }
}

export function findMovementDate(v,counts,anchor,scope,apply,today){
  openDateSearch(v,counts,anchor,scope+" · 최근 수불 500건 범위 · 품목·창고와 거래처는 유지하고 검색어와 열 필터는 초기화합니다.",
    count=>"수불 "+fmt(count)+"건","해당 조건의 수불내역이 없습니다.",apply,today);
}

function openDateSearch(v,counts,selectedDate,message,formatCount,empty,apply,today=dateKst()){
  if(document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog");
  modal.className="ledgerPicker";
  modal.id="dayPicker";
  modal.setAttribute("aria-label","자료일자 찾기");
  modal.innerHTML=`<h2>자료일자 찾기</h2><form novalidate>
    <div class="pickerFields">
      <label>시작일<input name="start" type="date"></label><label>종료일<input name="end" type="date"></label>
    </div>
    <div class="buttons" role="group" aria-label="입력 기간 이동">
      <button type="button" data-shift="-1" disabled>기간 하루 전</button>
      <button type="button" data-shift="1" disabled>기간 하루 뒤</button></div>
    <div class="buttons"><button type="button" data-period="yesterday">어제</button><button type="button" data-period="today">오늘</button>
      <button type="button" data-period="tomorrow">내일</button><button type="button" data-period="last">지난달</button>
      <button type="button" data-period="month">이번 달</button><button type="button" data-period="all">전체 기간</button></div>
    <p role="status">${esc(message)}</p>
    <div class="pickerList"></div>
    <div class="buttons"><button type="button" data-close>닫기</button><button type="submit" class="primary">기간 조회</button></div>
    </form>`;
  const form=modal.querySelector("form"),f=form.elements;
  f.start.value=v.from||"";f.end.value=v.to||"";
  modal.querySelector(".pickerList").innerHTML=[...counts].sort(([a],[b])=>b.localeCompare(a)).map(([date,count])=>
    `<button type="button" data-date="${esc(date)}">${esc(date)}<span>${esc(formatCount(count))}</span></button>`).join("")||esc(empty);
  const list=modal.querySelector(".pickerList");
  const days=Array.from(list.querySelectorAll("button[data-date]"));
  if(days.length){
    const links=document.createElement("div");
    links.className="buttons";
    list.before(links);
    const updateLinks=()=>{
      links.replaceChildren();
      if(slipPeriodError(f.start,f.end)){
        links.hidden=true;
        return;
      }
      const dates=adjacentTradeDates(counts.keys(),f.start.value,f.end.value);
      for(const [direction,label] of [["previous","이전 거래일"],["next","다음 거래일"]]){
        if(!dates[direction])continue;
        const button=document.createElement("button");
        button.type="button";
        button.dataset.adjacent=direction;
        button.onclick=()=>choose(dates[direction],dates[direction],"1");
        button.textContent=label+" · "+dates[direction];
        links.append(button);
      }
      links.hidden=!links.childElementCount;
    };
    form.addEventListener("input",updateLinks);
    updateLinks();
  }
  if(days.length){
    const anchor=selectedDate||(v.from===v.to?v.from:null);
    let active=days.find(button=>button.dataset.date===anchor)||days[0];
    for(const button of days)button.tabIndex=button===active?0:-1;
    active.autofocus=true;
    // Jump within the loaded results only. A month change never applies a period.
    const months=new Map();
    for(const button of days){
      const key=button.dataset.date.slice(0,7);
      if(!months.has(key))months.set(key,[]);
      months.get(key).push(button);
    }
    if(months.size>1){
      const bar=document.createElement("div");
      bar.className="buttons";
      bar.innerHTML='<select data-trade-month aria-label="자료가 있는 연월"></select><button type="button" data-month-jump>해당 월로 이동</button>';
      const month=bar.querySelector("select");
      for(const [key,rows] of months)month.add(new Option(key+" · "+rows.length+"일",key));
      month.value=active.dataset.date.slice(0,7);
      bar.querySelector("button").onclick=()=>months.get(month.value)[0].focus();
      list.before(bar);
      list.addEventListener("focusin",e=>{
        if(e.target.dataset.date)month.value=e.target.dataset.date.slice(0,7);
      });
      const keys=[...months.keys()];
      list.addEventListener("keydown",e=>{
        if(!plainTradeKey(e)||!["PageUp","PageDown"].includes(e.key))return;
        e.preventDefault();
        const index=keys.indexOf(active.dataset.date.slice(0,7));
        const rows=months.get(keys[index+(e.key==="PageUp"?-1:1)]);
        if(rows)rows[0].focus();
      });
      modal.querySelector("[role=status]").textContent+=" 목록에서 PgUp·PgDn 월 이동.";
    }
    list.addEventListener("focusin",e=>{
      if(!days.includes(e.target))return;
      active.tabIndex=-1;
      active=e.target;
      active.tabIndex=0;
    });
    list.onkeydown=e=>{
      const next=journalRowStep(e,days.indexOf(e.target),days.length);
      if(next==null)return;
      e.preventDefault();
      days[next].focus();
    };
    modal.querySelector("[role=status]").textContent+=" ↑↓ 이동 · Home 최신 · End 가장 오래된 날 · Enter 선택";
  }
  const hint=modal.querySelector("[role=status]");
  const instruction=hint.textContent;
  const shifts=form.querySelectorAll("[data-shift]");
  function updateShifts(){
    const start=f.start.value,end=f.end.value;
    for(const button of shifts){
      button.disabled=start.length!==10||end.length!==10||start>end||
        (button.dataset.shift==="-1"?start==="0001-01-01":end==="9999-12-31");
    }
  }
  for(const button of shifts)button.onclick=()=>{
    if(button.disabled)return;
    const offset=Number(button.dataset.shift);
    for(const input of [f.start,f.end]){
      const date=input.valueAsDate;
      date.setUTCDate(date.getUTCDate()+offset);
      input.valueAsDate=date;
    }
    // Both endpoints must be updated before recalculating nearby trade dates.
    form.dispatchEvent(new Event("input"));
  };
  form.addEventListener("input",updateShifts);
  updateShifts();
  form.addEventListener("input",()=>{
    for(const input of [f.start,f.end])if(input.hasAttribute("aria-invalid")){
      input.removeAttribute("aria-invalid");
      hint.textContent=instruction;
    }
  });
  function choose(from,to,period){
    modal.close();
    apply(from,to,period);
  }
  form.onclick=e=>{
    const button=e.target.closest("button");
    if(!button)return;
    const {period,date,close}=button.dataset;
    if(close!==undefined)return modal.close();
    if(date)return choose(date,date,"1");
    if(period==="yesterday"||period==="tomorrow"){
      const d=new Date(today+"T00:00:00Z");
      d.setUTCDate(d.getUTCDate()+(period==="yesterday"?-1:1));
      const day=d.toISOString().slice(0,10);
      return choose(day,day,"1");
    }
    if(period==="today")return choose(today,today,"0");
    if(period==="all")return choose("","","2");
    if(period==="month")return choose(today.slice(0,8)+"01",today,"2");
    if(period==="last"){
      const d=new Date(today.slice(0,8)+"01T00:00:00Z");
      d.setUTCDate(0);
      const end=d.toISOString().slice(0,10);
      choose(end.slice(0,8)+"01",end,"2");
    }
  };
  form.onsubmit=e=>{
    e.preventDefault();
    const error=slipPeriodError(f.start,f.end);
    if(error){
      const input=error.field==="from"?f.start:f.end;
      hint.textContent=error.message;
      input.setAttribute("aria-invalid","true");
      input.focus();
      return;
    }
    choose(f.start.value,f.end.value,f.start.value&&f.start.value===f.end.value?"1":"2");
  };
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
}

// Sort the filtered lookup before paging. Unknown preferences preserve the
// incoming row order, and empty dates/amounts stay last in either direction.
export function lookupOrder(fields,value){
  const field=fields.find(f=>f&&(value===f[0]||value==="-"+f[0]));
  if(!field)return {key:"",compare:null};
  const direction=value===field[0]?1:-1,read=field[1];
  const collate=new Intl.Collator("ko",{numeric:true}).compare;
  return {key:value,compare:(a,b)=>{
    const x=read(a),y=read(b);
    if(x==null||y==null)return Number(x==null)-Number(y==null);
    return direction*(typeof x==="string"?collate(x,y):x<y?-1:x>y?1:0);
  }};
}

export function bookPickerMatcher(query,mode,partyCodeFor,bookNumberFor){
  if(bookNumberFor&&/(?:^|\s)장부번호[:：]/.test(query)){
    if(/(?:^|\s)거래처코드[:：]/.test(query))return ()=>false;
    return pickerCodeMatcher(query,mode,/^장부번호[:：](.*)$/,(_,id)=>{
      const number=bookNumberFor(id);
      return number==null?null:String(number);
    });
  }
  if(!partyCodeFor)return ledgerMatcher(query,mode);
  return pickerCodeMatcher(query,mode,/^거래처코드[:：](.*)$/,(_,id)=>partyCodeFor(id));
}

// Registration uppercases codes, while an exact picker search remains case sensitive.
export function itemRegistrationCandidate(options,query){
  const text=query.trim();
  const match=/^품목코드[:：]([가-힣A-Za-z0-9._-]{1,32})$/.exec(text)||/^([A-Za-z0-9._-]{1,32})$/.exec(text);
  const code=match?match[1].toUpperCase():"";
  const existing=!!code&&options.some(([,label,fields])=>(fields||label.split(" · "))[0]===code);
  return {code,existing};
}

export function itemPickerMatcher(query,mode){
  // Both voucherProducts and slipProductChoices put the registered code first.
  return pickerCodeMatcher(query,mode,/^품목코드[:：](.*)$/,fields=>fields[0]);
}

// Retry only inside the choices supplied by this picker. A hidden row is not
// evidence of a missing product, and an explicit code must still match exactly.
export function itemPickerRetry(options,query,mode,filtered){
  if(!options.length)return null;
  const count=method=>{
    const match=itemPickerMatcher(query,method);
    let n=0;
    for(const [id,label,fields] of options)if(match(fields||label.split(" · "),id))n++;
    return n;
  };
  if(filtered){
    const matches=count(mode);
    if(matches)return {kind:"filters",count:matches};
  }
  if(!query.trim())return null;
  if(mode==="prefix"){
    const matches=count("contains");
    if(matches)return {kind:"contains",count:matches};
  }
  return {kind:"list",count:options.length};
}

function pickerCodeMatcher(query,mode,token,codeFor){
  const codes=[],words=[];
  for(const term of query.trim().split(/\s+/)){
    const exact=token.exec(term);
    if(exact)codes.push(exact[1]);
    else words.push(term);
  }
  const match=ledgerMatcher(words.join(" "),mode);
  return (fields,id)=>codes.every(code=>code!==""&&codeFor(fields,id)===code)&&match(fields);
}

export function ledgerMatcher(query,mode){
  const q=query.trim().toLowerCase(),terms=q.split(/\s+/);
  return fields=>{
    if(!q)return true;
    const values=fields.map(s=>(s||"").trim().toLowerCase());
    if(mode==="prefix")return values.some(s=>s.startsWith(q))||
      terms.every(t=>values.some(s=>s.startsWith(t)));
    return terms.every(t=>values.some(s=>s.includes(t)));
  };
}

export function searchMode(actor,redraw,remember=()=>true){
  const mode=document.createElement("select"),key="erp.findMode."+actor;
  mode.setAttribute("aria-label","품목/장부 검색방식");
  mode.add(new Option("글자포함찾기","contains"));
  mode.add(new Option("첫글자찾기","prefix"));
  try{if(actor&&sessionStorage.getItem(key)==="prefix")mode.value="prefix";}catch{}
  mode.onchange=()=>{
    try{if(actor&&remember())sessionStorage.setItem(key,mode.value);}catch{}
    redraw();
  };
  return mode;
}

export function bulkItemError({qty,price}){
  if(!/^[1-9]\d{0,7}$/.test(qty))return "qty";
  if(price!==""&&(!/^[1-9]\d{0,11}$/.test(price)||BigInt(qty)*BigInt(price)>=1000000000000n))return "price";
  return "";
}

// Review the ordered selection, including items outside the current search.
// Catalog suggestions and tax estimates are not entered supply amounts.
export function bulkSupplyReview(picks){
  const details=new Map();
  let total=0n,ready=0,blank=0,invalid=0;
  for(const [id,line] of picks){
    const issue=bulkItemError(line);
    if(issue){
      invalid++;
      details.set(id,issue);
    }else if(line.price===""){
      blank++;
      details.set(id,"blank");
    }else{
      const amount=BigInt(line.qty)*BigInt(line.price);
      details.set(id,amount);
      total+=amount;
      ready++;
    }
  }
  return {details,total,ready,blank,invalid};
}

export function bulkItemCaption({qty,price}){
  const validQty=bulkItemError({qty,price:""})==="";
  const validPrice=bulkItemError({qty:validQty?qty:"1",price})==="";
  return {
    qty:validQty?"수량 "+fmt(qty):"수량 확인 필요",
    price:!validPrice?"단가 확인 필요":price===""?"단가 미입력":"단가 "+fmt(price)+"원"
  };
}

// A sign explicitly selects a direction, never a second multiplier. Leave
// unsigned input, incomplete values and the fixed-amount discount alone.
export function normalizePriceRate(input,direction){
  if(!["add","subtract"].includes(direction.value)||!/^[-−+]\d{1,2}(?:\.\d{1,2})?$/.test(input.value))return;
  const caret=input.selectionStart;
  direction.value=input.value[0]==="+"?"add":"subtract";
  input.value=input.value.slice(1);
  if(caret!=null)input.setSelectionRange(Math.max(0,caret-1),Math.max(0,caret-1));
}

export function batchAdjustmentTotals(ready,valuesFor){
  let before=0n,after=0n;
  for(const line of ready){
    const values=valuesFor(line);
    if(!values)return null;
    before+=BigInt(values.qty)*BigInt(line.reference.price);
    after+=BigInt(values.qty)*BigInt(values.price);
  }
  return {before,after,difference:after-before};
}

export function batchPriceOnly(line,rate=""){
  if(!line?.reference||(!line.edited&&line.reference.qty!=null)||line.price!==""||rate)return null;
  const price=String(line.reference.price);
  return bulkItemError({qty:line.qty,price})||!price?null:{price};
}

export function batchReferenceValues(line,ref){
  if(ref?.qty==null||line.edited||line.qty!=="1"||line.price!=="")return null;
  const values={qty:String(ref.qty),price:String(ref.price)};
  return !values.price||bulkItemError(values)?null:values;
}

// The two panels share one ordered selection. Only slip fields leave the picker.
export function bulkSlipLines(picks){
  return [...picks].map(([sku,{qty,price,catalogTerms,itemNote}])=>({sku,qty,price,
    ...(itemNote?.trim()?{itemNote:itemNote.trim()}:{}),
    ...(catalogTerms&&Object.keys(catalogTerms).length?{catalogTerms:{...catalogTerms}}:{})}));
}

// The search box is -1. Tab returns there only for rows reached by grid navigation.
export function itemPickerStep(e,index,count,fromGrid=false){
  if(!plainTradeKey(e)||!count)return;
  if(index<0){
    if(e.key==="ArrowUp")return count-1;
    if(e.key==="ArrowDown"||e.key==="Enter"&&count>1)return 0;
    return;
  }
  if(e.key==="Tab"&&fromGrid||e.key==="ArrowUp"&&index===0)return -1;
  return journalRowStep(e,index,count);
}

// Keep selection errors beside the fixed actions even when the search
// summary has scrolled out of view. Do not overwrite the current totals.
export function batchLimitAlert(footer,limit){
  const warning=document.createElement("strong");
  warning.hidden=true;
  warning.dataset.batchLimit="";
  warning.setAttribute("role","alert");
  warning.textContent=`최대 ${limit}개 선택 · 추가하려면 먼저 1개를 해제하세요.`;
  footer.prepend(warning);
  return {
    clear(){warning.hidden=true;},
    show(button){
      warning.hidden=false;
      // The extra footer line shrinks the scrollable results. Focusing an
      // already active button won't reveal it again on desktop.
      button.scrollIntoView({block:"nearest",inline:"nearest"});
    }
  };
}

export function findLedgerRow(options,scope,type,actor,choose,db=null,field=null,traded=null,{initialQuery="",fromPrivate=false,showChoices=false,favoritesOnly=false,reviewCurrent=false,batchLimit=0,batchReference,verifyCatalog,stockSide,historyPartyId,openingApi,adjustPrice,privateNotice,registerItem}={}){
  const item=type==="sku",cash=type==="cash",combined=type==="books";
  const search=item&&field?.closest("#slipSearch[open]");
  // A file preview stays open under its draft. Allow only its party field to
  // open this third dialog, keeping the existing guard for all other windows.
  const fileParty=type==="party"&&field?.name==="party"&&
    field.closest("#moneyDialog[open]")?.querySelector("[data-source-check]");
  const bulk=item&&!search&&batchLimit>0;
  const picks=new Map();
  let removedPick=null;
  let searchIds=new Set(),selectionNotice;
  let selectedOnly=false,split=false;
  const bulkHint=`최대 ${batchLimit}개 선택 · 선택목록에서 수량·단가·내부 비고를 입력할 수 있습니다. 등록 후 세액과 재고 반영 여부를 확인하세요.`;
  const privateSku=item&&!bulk&&field?.matches("#privateItemBook[open] .privateEdit:not([hidden]) select[name=sku]:enabled");
  const revision=cash&&field?.matches("#quickRevision[open] button[data-revision-book]:enabled");
  const blocking=revision?"dialog[open]:not(#quickTrade,#tradePreview,#quickRevision)":
    search?"dialog[open]:not(#slipSearch)":
    privateSku?"dialog[open]:not(#privateItemBook)":
    fileParty?"dialog[open]:not(#moneyDialog):not(#baljuDialog)":
    item||field?"dialog[open]:not(#moneyDialog)":"dialog[open]";
  if(document.querySelector(blocking))return;
  const modal=document.createElement("dialog");
  modal.id=item?"itemPicker":"bookPicker";
  modal.className="ledgerPicker";
  const title=bulk?"일괄등록 품목선택":item?"품목 선택":combined?"장부 통합 찾기":cash?"입출금장부 선택":"거래처원장 선택";
  const requiredBook=!scope&&field?.closest("#moneyDialog[open]")&&
    (cash&&field.name==="book"||type==="party"&&field.name==="party");
  modal.setAttribute("aria-label",title);
  modal.innerHTML=`<h2>${title}</h2>
    ${requiredBook?'<p class="priceNote" id="bookRequired">'+(cash?"입출금 장부":"거래처")+'를 먼저 선택하세요.</p>':""}
    <div class="pickerFields"><input type="search" placeholder="${item?"품목코드 · 품목명":cash?"장부명 · 장부번호":"거래처명 · 코드 · 매입처 · 매출처"}" aria-label="${item?"품목":"장부"} 찾기"></div>
    <p role="status"></p><div class="pickerList"></div>
    <div class="buttons">${item||field||combined?"":`<button type="button" data-all>${cash?"전체 장부":"전체 거래처"}</button>`}
    ${bulk?'<div data-bulk-supply data-internal-note aria-live="polite" aria-atomic="true" hidden></div>':""}
    ${bulk?'<button type="button" data-split hidden>나란히 보기</button><button type="button" data-selected>선택목록</button>':""}
    <button type="button" data-close>닫기</button>
    ${bulk?'<button type="button" class="primary" data-register disabled>등록</button>':""}</div>`;
  const input=modal.querySelector("input"),list=modal.querySelector(".pickerList");
  if(requiredBook)input.setAttribute("aria-describedby","bookRequired");
  if(!item)input.title="↑ 마지막 · ↓ 첫 결과 · PageUp/PageDown 페이지 이동 · 결과에서 F12 다시 검색";
  const selectedButton=modal.querySelector("[data-selected]"),register=modal.querySelector("[data-register]");
  const limitAlert=bulk?batchLimitAlert(register.parentElement,batchLimit):null;
  const restorePick=bulk?document.createElement("button"):null;
  if(restorePick){
    restorePick.type="button";
    restorePick.hidden=true;
    restorePick.textContent="선택 해제 취소";
    restorePick.dataset.restorePick="";
    register.before(restorePick);
    restorePick.onclick=()=>{
      if(!removedPick||picks.size>=batchLimit||picks.has(removedPick.id))return;
      const {index,id,line}=removedPick;
      const ordered=[...picks];
      ordered.splice(index,0,[id,line]);
      picks.clear();
      for(const [key,value] of ordered)picks.set(key,value);
      removedPick=null;
      show();
      modal.querySelector("[role=status]").textContent=`${index+1}번째 품목 복원 · ${line.option[1]}`;
      const restored=editList().querySelector(`[data-id="${CSS.escape(id)}"]`);
      (restored||selectedButton).focus();
    };
  }
  const splitButton=modal.querySelector("[data-split]");
  let panel,selectedList,selectedTitle;
  const editList=()=>split?selectedList:list;
  let fillCatalog,rateBox,rate,direction;
  function catalogOrigin(values,keep=false){
    return !keep&&rate?.value?{...values,adjustment:{percent:rate.value,direction:direction.value}}:values;
  }
  function catalogValues(line){
    const basis=batchReferenceValues(line,line.reference);
    if(!basis||!rate?.value)return basis;
    const {result}=adjustPrice(basis.price,rate.value,direction.value);
    const values={qty:basis.qty,price:String(result)};
    return result&&!bulkItemError(values)?values:null;
  }
  if(combined)input.placeholder="장부명 · 장부번호 · 거래처 코드";
  input.value=initialQuery;
  if(cash)input.placeholder="장부명 · 장부번호";
  let previousSearch=null;
  const mode=searchMode(actor,show,()=>!previousSearch);
  // Retry the private alias substring against the catalog without rewriting saved preferences.
  if(fromPrivate&&initialQuery)mode.value="contains";
  input.after(mode);
  const history=item&&db?.finance;
  const balances=item?null:lookupBalances(db?.finance,type,db?.parties,
    !cash&&db?.finance?journalEntryIndex(db.finance):undefined);
  const bookOrder=!item&&db?.finance?document.createElement("select"):null;
  const bookClasses=new Map(),classLabels={cash:"현금",deposit:"예금",unclassified:"미분류"};
  const bookNumbers=new Map();
  const openingHints=new Map();
  const tradeDate=cash?cashPickerDate(field):"";
  let classFilter;
  if(bookOrder&&(combined||cash)){
    // Payment lookups can exclude books by opening date or payment method.
    const eligibleBookIds=new Set(options.map(([id])=>id));
    for(const b of db.finance.books){
      const id=combined?"cash:"+b.id:b.id;
      if(eligibleBookIds.has(id)&&b.profile?.book_no!=null)bookNumbers.set(id,b.profile.book_no);
      if(eligibleBookIds.has(id))bookClasses.set(id,reportBookClass(b));
      if(tradeDate&&eligibleBookIds.has(id))openingHints.set(id,cashOpeningHint(tradeDate,b.opening_date));
    }
    if([...bookClasses.values()].some(key=>key!=="unclassified")){
      classFilter=document.createElement("select");
      classFilter.setAttribute("aria-label","일일 보고 구분");
      classFilter.add(new Option(combined?"전체 장부·거래처":"전체 장부",""));
      for(const [key,label] of Object.entries(classLabels))classFilter.add(new Option("장부 · "+label,key));
      classFilter.onchange=show;
      modal.querySelector(".buttons").prepend(classFilter);
    }
  }
  const names=new Map();
  if(bookOrder){
    bookOrder.setAttribute("aria-label","장부 정렬");
    bookOrder.add(new Option("기본 순서",""));
    bookOrder.add(new Option("장부명 오름차순","asc"));
    bookOrder.add(new Option("장부명 내림차순","desc"));
    if(combined||cash)for(const b of db.finance.books)
      names.set(combined?"cash:"+b.id:b.id,b.name.toUpperCase());
    if(!cash)for(const p of db.parties)
      names.set(combined?"ledger:"+p.id:p.id,p.name.toUpperCase());
    modal.querySelector(".buttons").prepend(bookOrder);
    bookOrder.onchange=show;
  }
  const canFilter=(cash||type==="party")&&actor!=null;
  let favorites=[],bookToggle,reviewFavorites=false;
  if(canFilter){
    const key="erp.bookmarks.v1."+actor;
    const readFavorites=()=>{
      try{return bookSlotOptions(options,localStorage.getItem(key),cash);}catch{return [];}
    };
    favorites=readFavorites();
    const syncFavorites=event=>{
      if(!modal.open||event.key!==null&&event.key!==key)return;
      const before=favoritesOnly?matchingOptions():null;
      favorites=readFavorites();
      if(!before)return;
      const active=list.contains(document.activeElement)?document.activeElement.dataset.id:null;
      const change=favoriteRowChange(before,matchingOptions(),active);
      if(!change)return;
      if(change.changed)reviewFavorites=true;
      show();
      if(active)(list.children[change.focusIndex]||input).focus();
    };
    window.addEventListener("storage",syncFavorites);
    modal.addEventListener("close",()=>window.removeEventListener("storage",syncFavorites),{once:true});
    bookToggle=document.createElement("button");
    bookToggle.type="button";
    bookToggle.dataset.bookFilter="";
    bookToggle.textContent="즐겨찾기만";
    bookToggle.onclick=()=>{favoritesOnly=!favoritesOnly;reviewFavorites=false;show();input.focus();};
    modal.querySelector(".buttons").prepend(bookToggle);
  }
  let tradedOnly=false,stockFilter,availableFilter,printItems,printSelected,updateTradeFilter;
  if(item){
    input.placeholder=search?"품목코드 · 품목명 · 단위"+(search.querySelector("[name=currentSpec]")?" · 현재 규격":""):
      "품목코드 · 품목명 · 별칭 · 브랜드";
    if(stockSide)input.placeholder="품목코드 · 품목명 · 단위"+(db?.permissions.includes("erp_view")?" · 규격 · 별칭 · 브랜드":"");
    const guide=document.createElement("small");
    guide.className="skuNote";
    guide.textContent=search?"선택한 품목코드로 확정 내역을 검색합니다.":
      bulk?"등록하면 선택한 순서대로 전표에 추가됩니다.":"품목만 선택합니다. 품목대장 기준 단가와 수량은 참고용입니다.";
    if(options.some(option=>option[3]?.privateAlias))guide.textContent+=" 선택한 거래처의 전용 별칭으로도 찾을 수 있습니다.";
    if(fromPrivate&&db?.permissions?.includes("erp_view"))guide.textContent+=" 전체 품목을 찾을 수 있도록 재고 필터를 끄고 열었습니다.";
    else if(traded?.locked)guide.textContent+=" 전용품목장 사용 중에는 거래품목 검색을 함께 사용할 수 없습니다.";
    list.before(guide);
    if(bulk){
      const note=document.createElement("small");
      note.className="skuNote bulkNote";
      note.textContent=bulkHint;
      selectionNotice=document.createElement("strong");
      selectionNotice.setAttribute("aria-live","polite");
      selectionNotice.dataset.outsideSearch="";
      guide.after(selectionNotice);
      selectionNotice.className="skuNote";
      selectionNotice.hidden=true;
      list.before(note);
      if(batchReference){
        if(adjustPrice){
          rateBox=document.createElement("div");
          rateBox.className="pickerFields";
          rateBox.hidden=true;
          rateBox.innerHTML='<select aria-label="기준 단가 조정 방향"><option value="add">할증 (+%)</option><option value="subtract">할인 (−%)</option></select>'+
            '<input aria-label="기준 단가 조정률 (%)" placeholder="선택 · 0~99.99" inputmode="decimal" autocomplete="off">';
          direction=rateBox.firstElementChild;
          rate=rateBox.lastElementChild;
          rate.title="−10은 10% 할인, +10은 10% 할증";
          rate.oninput=()=>{normalizePriceRate(rate,direction);show();};
          direction.onchange=show;
          note.before(rateBox);
        }
        fillCatalog=document.createElement("button");
        fillCatalog.type="button";
        fillCatalog.dataset.fillCatalog="";
        fillCatalog.onclick=()=>{
          let filled=0;
          for(const line of picks.values()){
            const values=catalogValues(line);
            if(!values)continue;
            Object.assign(line,values,{catalogTerms:catalogOrigin(values)});
            filled++;
          }
          show();
          modal.querySelector("[role=status]").textContent=`기준 수량·단가 ${filled}개 적용 · 나머지 ${picks.size-filled}개 유지 · 등록 후 세액을 확인하세요.`;
          editList().querySelector('[data-value="qty"]')?.focus();
        };
        note.before(fillCatalog);
      }
    }
    if(["sale","purchase"].includes(stockSide)&&db?.permissions?.includes("erp_view")){
      printItems=document.createElement("button");
      printItems.type="button";
      printItems.dataset.printItems="";
      printItems.textContent="품목리스트 인쇄";
      const preview=options=>{
        const rows=pickerPrintRows(db.stock,options);
        if(!rows.length){
          modal.querySelector("[role=status]").textContent="인쇄할 품목·창고가 없습니다.";
          return;
        }
        // Keep voucher prices and party terms out of the picker printout.
        productPrint({asOf:db.asOf,itemProfiles:db.itemProfiles},rows,{},modal);
      };
      printItems.onclick=()=>preview(matchingOptions());
      guide.before(printItems);
      if(bulk){
        printItems.textContent="검색 결과 인쇄";
        printSelected=document.createElement("button");
        printSelected.type="button";
        printSelected.dataset.printSelected="";
        printSelected.title="검색 결과 밖의 선택 품목도 포함합니다. 입력 중인 수량·단가·내부 비고는 출력하지 않습니다.";
        printSelected.onclick=()=>preview([...picks.values()].map(line=>line.option));
        guide.before(printSelected);
      }
      let anchor=modal.querySelector(".pickerFields");
      const addFilter=(name,title,help)=>{
        const label=document.createElement("label"),box=document.createElement("input"),note=document.createElement("small");
        label.className="pickerStock";
        box.type="checkbox";
        box.dataset[name]="";
        note.textContent=help;
        label.append(box,title,note);
        const key="erp.picker."+name+"."+actor+"."+stockSide;
        try{box.checked=!fromPrivate&&actor!=null&&localStorage.getItem(key)==="1";}catch{}
        box.onchange=()=>{
          try{
            if(actor!=null&&!previousSearch){
              if(box.checked)localStorage.setItem(key,"1");
              else localStorage.removeItem(key);
            }
          }catch{}
          show();
        };
        anchor.after(label);
        anchor=label;
        return box;
      };
      stockFilter=addFilter("stockOnly","재고 품목만","전체 창고 실재고 합계가 0보다 큰 품목");
      if(stockSide==="sale")availableFilter=addFilter("availableOnly","판매가능 품목만","판매가능 수량이 1개 이상인 창고가 있는 품목");
    }
    if(traded?.ids){
      const toggle=document.createElement("button");
      toggle.type="button";
      toggle.className="tradedOnly";
      const key=`erp.traded.${actor}.${traded.party}.${traded.side}`;
      const revision=String(traded.revision);
      try{tradedOnly=Boolean(actor&&localStorage.getItem(key)===revision);}catch{}
      const generalGuide=guide.textContent;
      updateTradeFilter=()=>{
        toggle.setAttribute("aria-pressed",String(tradedOnly));
        toggle.textContent=`거래품목 검색 사용 · ${tradedOnly?"켜짐":"꺼짐"}`;
        guide.textContent=tradedOnly?`이 거래처의 확정 ${traded.side==="sale"?"매출":"매입"} 품목만 찾을 수 있습니다. 취소 전표는 제외합니다. 수량과 단가는 참고용입니다.`:generalGuide;
      };
      toggle.onclick=()=>{
        tradedOnly=!tradedOnly;
        try{
          if(actor&&!previousSearch){
            if(tradedOnly)localStorage.setItem(key,revision);
            else localStorage.removeItem(key);
          }
        }catch{}
        updateTradeFilter();show();input.focus();
      };
      updateTradeFilter();
      guide.before(toggle);
    }
  }
  const candidate=()=>itemRegistrationCandidate(options,input.value);
  const addItem=item&&registerItem&&!bulk?document.createElement("button"):null;
  if(addItem){
    addItem.type="button";
    addItem.dataset.registerItem="";
    addItem.textContent="새로 등록";
    addItem.setAttribute("aria-haspopup","dialog");
    modal.querySelector("[data-close]").before(addItem);
    addItem.onclick=()=>{
      const {code,existing}=candidate();
      if(addItem.hidden||existing)return;
      registerItem(code,(savedCode,snapshot,apply)=>{
        if(!modal.open)return;
        const id=apply(snapshot);
        if(id)return select(id);
        // Registration has committed. This action must never repeat that write.
        const status=modal.querySelector("[role=status]");
        status.textContent="품목 등록 완료 · 다시 조회해 등록한 품목을 확인하세요.";
        addItem.removeAttribute("aria-haspopup");
        delete addItem.dataset.registerItem;
        addItem.dataset.reloadRegistration=savedCode;
        addItem.textContent=savedCode+" 다시 조회 후 선택";
        addItem.onclick=async()=>{
          if(addItem.disabled||!modal.open)return;
          addItem.disabled=true;
          const query=input.value;
          status.textContent="등록한 품목을 확인하고 있습니다.";
          let fresh;
          try{fresh=await openingApi();}catch{}
          if(!modal.open)return;
          addItem.disabled=false;
          if(input.value!==query||!modal.matches(":modal")||document.querySelector("#slipSearch[open]"))return;
          const verified=apply(fresh);
          if(verified)return select(verified);
          status.textContent="등록한 품목과 창고를 확인하지 못했습니다. 다시 조회하세요.";
          addItem.focus();
        };
        addItem.focus();
      });
    };
  }
  // One temporary view. Never persist relaxed filters or touch the ordered picks.
  const retry=item&&["sale","purchase"].includes(stockSide)?document.createElement("button"):null;
  if(retry){
    retry.type="button";
    retry.dataset.retryItems="";
    retry.hidden=true;
    modal.querySelector("[role=status]").after(retry);
    retry.onclick=()=>{
      if(selectedOnly||retry.hidden)return;
      if(previousSearch){
        input.value=previousSearch.query;
        mode.value=previousSearch.mode;
        tradedOnly=previousSearch.traded;
        if(stockFilter)stockFilter.checked=previousSearch.stock;
        if(availableFilter)availableFilter.checked=previousSearch.available;
        previousSearch=null;
      }else{
        previousSearch={query:input.value,mode:mode.value,traded:tradedOnly,
          stock:stockFilter?.checked,available:availableFilter?.checked};
        if(retry.dataset.existingCode)input.value="품목코드:"+retry.dataset.existingCode;
        if(retry.dataset.retryItems==="list")input.value="";
        if(retry.dataset.retryItems==="contains")mode.value="contains";
        tradedOnly=false;
        if(stockFilter)stockFilter.checked=false;
        if(availableFilter)availableFilter.checked=false;
      }
      updateTradeFilter?.();
      show();
      input.focus();
      input.select();
    };
  }
  function showRetry(found){
    if(!retry)return;
    retry.hidden=true;
    delete retry.dataset.existingCode;
    const entry=addItem&&!found.length?candidate():null;
    const existing=entry?.existing?entry.code:"";
    if(addItem&&!addItem.dataset.reloadRegistration)addItem.hidden=found.length>0||!input.value.trim()||!!existing;
    if(selectedOnly)return;
    const status=modal.querySelector("[role=status]");
    if(previousSearch){
      retry.dataset.retryItems="restore";
      retry.textContent="이전 검색어·조건 복원";
      if(!found.length)status.textContent="현재 조건에 맞는 품목이 없습니다.";
      status.textContent+=" · 이번 창에서만 변경";
    }else if(existing&&input.value.trim()!=="품목코드:"+existing){
      retry.dataset.retryItems="existing";
      retry.dataset.existingCode=existing;
      retry.textContent="기존 코드 "+existing+" 보기";
      status.textContent="등록된 품목코드가 있습니다. 검색 조건을 변경해 확인하세요.";
    }else if(found.length){
      if(found.length===options.length)return;
      retry.dataset.retryItems="list";
      retry.textContent="전체 품목 보기 ("+fmt(options.length)+"건)";
    }else{
      const filtered=tradedOnly||stockFilter?.checked||availableFilter?.checked;
      const alternative=itemPickerRetry(options,input.value,mode.value,filtered);
      if(!alternative){status.textContent="조회 가능한 품목이 없습니다.";return;}
      const {kind,count}=alternative;
      retry.dataset.retryItems=kind;
      if(kind==="filters"){
        status.textContent="검색 조건으로 제외된 품목이 있습니다.";
        retry.textContent="필터 없이 다시 찾기";
      }else if(kind==="contains"){
        status.textContent="첫 글자가 일치하는 품목이 없습니다.";
        retry.textContent=filtered?"필터 없이 글자포함찾기":"글자포함찾기";
      }else{
        status.textContent="조회 가능한 품목 중 검색어와 일치하는 품목이 없습니다.";
        retry.textContent="전체 품목 보기";
      }
      retry.textContent+=" ("+fmt(count)+"건)";
    }
    retry.hidden=false;
  }
  const partyCodes=type==="party"||combined?
    new Map((db?.parties||[]).map(p=>[combined?"ledger:"+p.id:p.id,p.code])):null;
  if(partyCodes){
    input.placeholder=combined?"장부명 · 거래처코드:S1":"거래처명 · 매입처 · 매출처 · 거래처코드:S1";
  }
  function matchingOptions(){
    if(selectedOnly)return [...picks.values()].map(p=>p.option);
    const matches=item?itemPickerMatcher(input.value,mode.value):
      bookPickerMatcher(input.value,mode.value,partyCodes&&(id=>partyCodes.get(id)),
        (cash||combined)&&(id=>bookNumbers.get(id)));
    const choices=bookToggle&&favoritesOnly?favorites:options;
    const found=choices.filter(([id,label,fields,info])=>(!stockFilter?.checked||info?.hasStock)&&
      (!classFilter?.value||bookClasses.get(id)===classFilter.value)&&
      (!availableFilter?.checked||info?.hasAvailable)&&
      (!tradedOnly||traded.ids.has(id))&&matches(fields||label.split(" · "),id));
    return bookOrder?orderBookChoices(found,bookOrder.value,names):found;
  }
  function showPickCount(){
    modal.querySelector("[role=status]").textContent=picks.size?
      `선택한 순서 · ${picks.size}개　품목명을 누르면 선택이 해제됩니다.`:"선택한 품목이 없습니다.";
  }
  const supplyBox=modal.querySelector("[data-bulk-supply]");
  function syncSupply(){
    supplyBox.hidden=!picks.size;
    const {details,total,ready,blank,invalid}=bulkSupplyReview(picks);
    const parts=[];
    if(blank)parts.push("단가 미입력 "+blank+"건");
    if(invalid)parts.push("입력 확인 "+invalid+"건");
    if(ready)parts.push((ready===picks.size?"공급가 합계 ":"입력 완료 "+ready+"건 공급가 ")+
      "<strong>"+amountHTML(total,true)+"</strong>");
    const summary=parts.join(" · ");
    if(supplyBox.innerHTML!==summary)supplyBox.innerHTML=summary;
    for(const cell of editList().querySelectorAll("[data-line-supply]")){
      const amount=details.get(cell.dataset.lineSupply);
      const html=typeof amount==="bigint"?"공급가 "+amountHTML(amount,true):
        amount==="blank"?"단가 미입력":amount==="qty"?"수량 확인 필요":"단가 확인 필요";
      if(cell.innerHTML!==html)cell.innerHTML=html;
    }
  }
  function syncCatalog(){
    if(!fillCatalog)return;
    const ready=selectedOnly||split?[...picks.values()].filter(line=>batchReferenceValues(line,line.reference)):[];
    fillCatalog.hidden=!ready.length;
    if(rateBox){
      rateBox.hidden=!ready.length;
      if(![...picks.values()].some(line=>batchReferenceValues(line,line.reference))){
        rate.value="";
        direction.value="add";
      }
    }
    const totals=batchAdjustmentTotals(ready,catalogValues);
    const invalid=!totals;
    for(const button of editList().querySelectorAll("[data-price-only]")){
      const line=picks.get(button.closest(".skuChoice").querySelector("[data-id]").dataset.id);
      button.hidden=!batchPriceOnly(line,rate?.value);
    }
    fillCatalog.disabled=invalid;
    const adjustment=rate?.value&&!invalid?" · "+rate.value+"% "+(direction.value==="add"?"할증":"할인"):"";
    if(ready.length)fillCatalog.textContent=ready[0].reference.label+" 기준 수량·단가 채우기 ("+ready.length+"개)"+adjustment;
    const hint=!selectedOnly&&!split?bulkHint:ready.length?
      "직접 편집한 품목과 전용가격이 있는 품목은 건너뜁니다.":
      "단가를 비워 두면 등록 후 입력할 수 있습니다. 세액과 재고 반영 여부도 확인하세요.";
    const note=modal.querySelector(".bulkNote");
    const message=invalid?"조정률과 각 품목의 금액 범위를 확인하세요. 조정률은 0~99.99%입니다.":
      adjustment&&ready.length?`조정 대상 ${ready.length}개 공급가 · ${fmt(totals.before)}원 → ${fmt(totals.after)}원 (차액 ${totals.difference>0n?"+":""}${fmt(totals.difference)}원) · 단가 원 단위 반올림 · 입력한 단가와 전용가격 유지`:hint;
    if(note.textContent!==message)note.textContent=message;
  }
  function syncSearchValues(id){
    if(privateNotice){
      const notice=privateNotice(id,picks.get(id));
      for(const el of modal.querySelectorAll(`[data-id="${CSS.escape(id)}"] [data-private-not-applied]`))
        el.textContent=notice;
    }
    if(selectedOnly)return;
    const row=list.querySelector(`[data-id="${CSS.escape(id)}"]`)?.closest(".skuChoice");
    if(!row)return;
    let bar=row.querySelector(".bulkEditLinks");
    const line=picks.get(id);
    if(!line){bar?.remove();return;}
    if(!bar){
      bar=document.createElement("div");
      bar.className="bulkEditLinks";
      bar.innerHTML='<button type="button" data-edit-bulk="qty"></button><button type="button" data-edit-bulk="price"></button><button type="button" data-edit-bulk="itemNote"></button>';
      row.append(bar);
    }
    const caption=bulkItemCaption(line);
    for(const link of bar.children){
      if(link.dataset.editBulk==="itemNote"){
        const action=line.itemNote?.trim()?"내부 비고 있음 · 수정":"내부 비고 추가";
        link.textContent=action;
        link.setAttribute("aria-label",line.option[1]+" "+action);
        continue;
      }
      const value=caption[link.dataset.editBulk];
      link.textContent=value+" · 수정";
      link.setAttribute("aria-label",line.option[1]+" "+value+" 수정");
    }
  }
  function syncPicks(){
    limitAlert.clear();
    restorePick.hidden=!removedPick;
    restorePick.title=removedPick?`${removedPick.index+1}번째 품목 복원 · ${removedPick.line.option[1]}`:"";
    syncCatalog();
    if(printSelected){
      printSelected.disabled=!picks.size;
      printSelected.textContent=`선택목록 인쇄 (${picks.size})`;
    }
    const outside=[...picks.keys()].filter(id=>!searchIds.has(id)).length;
    selectionNotice.hidden=!outside||selectedOnly||split;
    selectionNotice.textContent=selectionNotice.hidden?"":`선택 ${picks.size}개 중 검색 결과에 없는 ${outside}개도 등록됩니다. 선택목록에서 확인하세요.`;
    selectedButton.hidden=split;
    if(split){
      selectedTitle.textContent=`선택목록 (${picks.size} / ${batchLimit}) · 선택 순서`;
      selectedList.innerHTML=picks.size?renderRows([...picks.values()].map(p=>p.option),true):
        '<small class="skuNote">왼쪽에서 품목을 선택하세요.</small>';
    }
    syncSupply();
    selectedButton.textContent=selectedOnly?"검색 결과 (F12)":`선택목록 (${picks.size})`;
    register.disabled=!picks.size;
    register.textContent=picks.size?`${picks.size}개 등록`:"등록";
    modal.querySelector(".pickerFields").hidden=selectedOnly;
    if(stockFilter)stockFilter.parentElement.hidden=selectedOnly;
    if(availableFilter)availableFilter.parentElement.hidden=selectedOnly;
    const tradeFilter=modal.querySelector(".tradedOnly");
    if(tradeFilter)tradeFilter.hidden=selectedOnly;
    modal.querySelector(".skuNote:not(.bulkNote):not([data-outside-search])").hidden=selectedOnly;
    for(const [i,[id,{option}]] of [...picks].entries()){
      syncSearchValues(id);
      for(const target of split?[list,selectedList]:[list]){
        const button=target.querySelector(`[data-id="${CSS.escape(id)}"]`);
        if(button)button.querySelector("strong").textContent=`${i+1}. ${option[1]}`;
      }
    }
  }
  // Keep typing available while showing the current ledger in a long list.
  function currentBook(){
    if(item||(field&&!reviewCurrent)||!scope||input.value.trim())return null;
    return list.querySelector('[data-id][aria-pressed="true"]');
  }
  function revealBook(){
    if(!modal.open||item)return;
    // On rotation keep the keyboard cursor visible without choosing a different book.
    const row=list.contains(document.activeElement)?document.activeElement.closest("[data-id]"):currentBook();
    if(row)list.scrollTop=row.getBoundingClientRect().top-list.getBoundingClientRect().top+
      list.scrollTop-Math.max(0,(list.clientHeight-row.offsetHeight)/2);
  }
  function show(){
    const found=matchingOptions();
    if(printItems){
      printItems.hidden=selectedOnly;
      printItems.disabled=!found.length;
    }
    if(bulk&&!selectedOnly)searchIds=new Set(found.map(([id])=>id));
    if(bookToggle)bookToggle.setAttribute("aria-pressed",String(favoritesOnly));
    modal.querySelector("[role=status]").textContent=found.length?(tradedOnly?"거래품목 ":favoritesOnly?"즐겨찾기 ":"검색 결과 ")+fmt(found.length)+"건":
      availableFilter?.checked?"검색 조건에 맞는 품목이 없습니다. ‘판매가능 품목만’을 해제해 보세요.":
      stockFilter?.checked?"조건에 맞는 재고 품목이 없습니다. ‘재고 품목만’을 해제해 보세요.":
      favoritesOnly?"일치하는 즐겨찾기가 없습니다. ‘즐겨찾기만’을 끄면 전체에서 찾을 수 있습니다.":
      tradedOnly?"일치하는 거래품목이 없습니다. 거래품목 검색을 끄면 전체 품목을 볼 수 있습니다.":
        item?"일치하는 품목이 없습니다.":"일치하는 장부가 없습니다.";
    if(reviewFavorites&&found.length)
      modal.querySelector("[role=status]").textContent+=" · 즐겨찾기가 변경되었습니다. 목록에서 장부를 확인한 뒤 선택하세요.";

    showRetry(found);
    if(selectedOnly)showPickCount();
    list.innerHTML=renderRows(found,selectedOnly);
    if(bulk)syncPicks();
    list.scrollTop=0;
    if(modal.open)revealBook();
  }
  function renderRows(found,editing){
    return found.map(([id,label,,info])=>{
      const notice=bulk&&privateNotice?.(id,picks.get(id));
      const text=item&&info?`<strong>${esc(label)}</strong>
        ${info.privateAlias?'<span data-private-alias>전용 별칭 · '+esc(info.privateAlias)+'</span>':""}
        ${notice?'<span data-private-not-applied>'+esc(notice)+'</span>':""}
        ${info.labels.length?"<span>"+esc(info.labels.join(" · "))+"</span>":""}
        ${info.inventory.map(line=>"<span class='skuStock'>"+esc(line)+"</span>").join("")}`:esc(label);
      const balance=balances?.get(combined?id:(cash?"cash:":"ledger:")+id);
      const group=classFilter&&bookClasses.has(id)?" · 보고 구분 "+classLabels[bookClasses.get(id)]:"";
      const hint=openingHints.get(id);
      const opening=hint?`<br><small data-opening-hint>${esc(hint)}</small>`:"";
      const summary=balance?`<br><small data-lookup-balance>확정 기준 · ${esc(balance)}${group}</small>`:group;
      const content=balance||hint?`<span>${text}${summary}${opening}</span>`:text+group;
      const outside=bulk&&editing&&!searchIds.has(id)?'<small data-outside-item>현재 검색 결과에 없음</small>':"";
      const button=`<button type="button" data-id="${esc(id)}" aria-pressed="${bulk?picks.has(id):id===scope}">${content}${outside}</button>`;
      const line=editing?picks.get(id):null;
      const basis=line&&catalogValues(line);
      const before=basis&&rate?.value?fmt(line.reference.price)+"원 → ":"";
      const editor=line?`<div class="bulkValues">
        <label>수량<input data-value="qty" aria-label="${esc(label)} 수량" inputmode="numeric" value="${esc(line.qty)}"></label>
        <label>단가 (세별도)<input data-value="price" aria-label="${esc(label)} 단가" inputmode="numeric" placeholder="나중에 입력" value="${esc(line.price)}"></label>
        <small data-line-supply="${esc(id)}" data-internal-note></small>
        <label class="bulkItemNote">내부 비고 (Alt+N)<input data-value="itemNote" maxlength="160" aria-label="${esc(label)} 내부 비고" aria-keyshortcuts="Alt+N" placeholder="선택 입력 · 명세서 제외" autocomplete="off" value="${esc(line.itemNote||"")}"></label>
        ${basis?`<button type="button" data-apply-basis>${esc(line.reference.label)} · 수량 ${fmt(basis.qty)} × ${before}${fmt(basis.price)}원 적용</button>`:""}
        ${basis&&rate?.value&&String(line.reference.price)!==basis.price?`<button type="button" data-keep-basis>조정 제외 · 기준 수량 ${fmt(basis.qty)} × ${fmt(line.reference.price)}원 적용</button>`:""}
        ${line.reference?`<button type="button" data-price-only ${batchPriceOnly(line,rate?.value)?"":"hidden"}>${esc(line.reference.label)} · 단가만 ${fmt(line.reference.price)}원 적용</button>`:""}
      </div>`:"";
      return history?`<div class="skuChoice">${button}<button type="button" data-history="${esc(id)}" aria-label="${esc(label)} 거래내역">거래내역 (F8)</button>${editor}</div>`:button;
    }).join("");
  }
  function select(id){
    modal.close();
    if(bookToggle&&favoritesOnly)choose(id,{favorite:true});
    else choose(id);
  }
  if(cash&&field?.name==="planBook"&&scope){
    const clear=document.createElement("button");
    clear.type="button";
    clear.dataset.clearPlanBook="";
    clear.textContent="결제장부 선택 해제";
    clear.onclick=()=>select("");
    modal.querySelector("[data-close]").before(clear);
  }
  if(bulk){
    modal.classList.add("bulkPicker");
    const wide=matchMedia("(min-width:960px)");
    const splitKey="erp.bulkItem.split."+actor;
    let preferSplit=false;
    try{preferSplit=actor!=null&&localStorage.getItem(splitKey)==="1";}catch{}
    panel=document.createElement("div");
    panel.className="bulkPanels";
    list.before(panel);
    panel.innerHTML='<section><h3>검색 결과</h3></section><section><h3></h3><div class="pickerList"></div></section>';
    panel.firstElementChild.append(list);
    selectedList=panel.lastElementChild.querySelector(".pickerList");
    selectedTitle=panel.lastElementChild.querySelector("h3");
    function layout(){
      const editing=panel.querySelector(".skuChoice:focus-within");
      const active=document.activeElement;
      const field=editing&&active.dataset.value;
      const id=field&&editing.querySelector("[data-id]").dataset.id;
      // Both layouts rebuild the editor. Preserve the caret and selection direction.
      const range=field&&[active.selectionStart,active.selectionEnd,active.selectionDirection];
      splitButton.hidden=!wide.matches;
      split=preferSplit&&wide.matches;
      if(split)selectedOnly=false;
      else if(field)selectedOnly=true;
      modal.classList.toggle("splitPicker",split);
      splitButton.setAttribute("aria-pressed",String(split));
      splitButton.textContent=split?"한 목록만 보기":"나란히 보기";
      panel.firstElementChild.querySelector("h3").hidden=!split;
      panel.lastElementChild.hidden=!split;
      if(!split)selectedList.replaceChildren();
      show();
      if(id){
        const row=editList().querySelector(`[data-id="${CSS.escape(id)}"]`)?.closest(".skuChoice");
        const control=row?.querySelector(`[data-value="${field}"]`);
        focusItem(control);
        control?.setSelectionRange(...range);
      }
    }
    splitButton.onclick=()=>{
      preferSplit=!split;
      try{
        if(actor!=null){
          if(preferSplit)localStorage.setItem(splitKey,"1");
          else localStorage.removeItem(splitKey);
        }
      }catch{}
      layout();
      input.focus();
    };
    layout();
    function resizePicker(){
      if(!modal.open||splitButton.hidden===!wide.matches)return;
      // Printing F8 history can briefly change the viewport to paper width.
      // Keep the original controls alive for focus restoration, then check
      // the screen width again in case the user actually resized the window.
      const historyDialog=document.querySelector("#slipSearch[open]");
      if(historyDialog)historyDialog.addEventListener("close",resizePicker,{once:true});
      else layout();
    }
    wide.addEventListener("change",resizePicker);
    modal.addEventListener("close",()=>wide.removeEventListener("change",resizePicker),{once:true});
    selectedButton.onclick=()=>{
      selectedOnly=!selectedOnly;
      show();
      if(!selectedOnly)input.focus();
    };
    panel.oninput=e=>{
      const field=e.target.dataset.value;
      if(!field)return;
      const id=e.target.closest(".skuChoice").querySelector("[data-id]").dataset.id;
      // An in-flight check belongs to the old values, including the internal note.
      modal.querySelector("[data-price-check]")?.remove();
      const line=picks.get(id);
      line[field]=e.target.value;
      syncSearchValues(id);
      if(field==="itemNote")return;
      if(!line.edited){
        line.edited=true;
        e.target.closest(".bulkValues").querySelectorAll("[data-apply-basis],[data-keep-basis]").forEach(b=>b.remove());
      }
      syncCatalog();
      syncSupply();
      if(line.catalogTerms){
        delete line.catalogTerms[field];
        if(field==="price")delete line.catalogTerms.adjustment;
      }
      if(e.target.hasAttribute("aria-invalid")&&bulkItemError(line)!==field){
        e.target.removeAttribute("aria-invalid");
        showPickCount();
      }
    };
    register.onclick=async()=>{
      if(!picks.size||!modal.open)return;
      if(rate?.value){
        if(!selectedOnly&&!split)selectedButton.click();
        modal.querySelector("[role=status]").textContent="남은 기준 단가를 채우거나 조정률을 지운 뒤 등록하세요.";
        rate.focus();
        return;
      }
      const lines=bulkSlipLines(picks);
      for(const [i,line] of lines.entries()){
        const field=bulkItemError(line);
        if(!field)continue;
        if(!selectedOnly&&!split)selectedButton.click();
        const control=editList().children[i].querySelector(`[data-value="${field}"]`);
        modal.querySelector("[role=status]").textContent=(i+1)+"번째 품목 · "+(field==="qty"?
          "수량은 1부터 99,999,999까지 정수로 입력하세요.":"단가는 양의 정수로 입력하거나 비워 두세요. 공급가액은 1조 원 미만입니다.");
        control.setAttribute("aria-invalid","true");
        control.focus();
        return;
      }
      if(verifyCatalog&&!await verifyCatalog(register,lines,modal.querySelector("[role=status]")))return;
      select(lines);
    };
  }
  const singleItem=(history||search)&&!bulk;
  if(bulk){
    input.title="품목 목록에서 Home / End로 처음·끝 이동 · F12 검색어로 복귀";
    input.setAttribute("aria-keyshortcuts","F12");
  }
  let gridFocus;
  function focusItem(control){
    if(!control)return;
    if(singleItem)gridFocus=control;
    control.focus();
    // Mobile browsers consider rows behind the sticky action bar visible.
    // Move just the dialog, without changing the search or the chosen item.
    const row=control.getBoundingClientRect();
    const top=modal.getBoundingClientRect().top;
    const bottom=modal.querySelector(".buttons").getBoundingClientRect().top;
    if(row.bottom>bottom&&row.top>top)
      modal.scrollTop+=Math.ceil(Math.min(row.bottom-bottom,row.top-top));
  }
  function moveItem(e,row){
    const index=row?Array.prototype.indexOf.call(list.children,row):-1;
    const next=itemPickerStep(e,index,list.childElementCount,e.target===gridFocus);
    if(next===undefined)return false;
    e.preventDefault();
    if(next<0)input.focus();
    else{
      const target=list.children[next];
      focusItem(target.matches("[data-id]")?target:target.querySelector("[data-id]"));
    }
    return true;
  }
  if(singleItem){
    input.title="검색 결과가 여러 건이면 Enter로 목록 이동 · 방향키로 이동 · Tab으로 검색 복귀";
    modal.addEventListener("pointerdown",()=>{gridFocus=null;});
    modal.addEventListener("focusin",e=>{if(e.target!==gridFocus)gridFocus=null;});
  }
  bindSearchInput(input,()=>{reviewFavorites=false;show();});
  if(!item||singleItem){
    if(!item)input.title="Enter · 한 건이면 선택, 여러 건이면 목록으로 이동 · 목록에서 Home / End"+
      (reviewCurrent&&scope?" · 검색어가 없으면 현재 선택한 장부로 이동":"");
    input.title+=" · F12 검색어로 복귀";
    input.setAttribute("aria-keyshortcuts","F12");
    modal.addEventListener("keydown",function returnToPickerSearch(e){
      if(e.key!=="F12"||!plainTradeKey(e))return;
      e.preventDefault();
      input.focus();
      input.select();
    });
  }
  if(cash||combined){
    input.placeholder=combined?"장부번호:101 · 거래처코드:S1":"장부명 · 장부번호:101";
    input.title+=" · 장부번호:101처럼 입력하면 등록한 장부번호로 정확히 찾습니다.";
  }
  if(item||partyCodes){
    const example=item?"품목코드:A-028":"거래처코드:S1";
    input.title+=(input.title?" · ":"")+example+"처럼 입력하면 대소문자를 구분해 정확히 찾습니다.";
  }
  input.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229)return;
    // A voucher shortcut must not toggle the last matching item in the batch.
    if(item&&e.key==="Enter"&&!plainTradeKey(e)){e.preventDefault();return;}
    if(singleItem&&["ArrowUp","ArrowDown","Enter"].includes(e.key)){
      if(!plainTradeKey(e)||moveItem(e,null))return;
    }
    if(e.key==="Escape"&&plainTradeKey(e)){
      // A search input otherwise consumes the first Escape to clear the query.
      e.preventDefault();
      modal.close();
      return;
    }
    if(!item&&e.key==="Enter"){
      if(!plainTradeKey(e)){e.preventDefault();return;}
      e.preventDefault();
      const first=list.querySelector("[data-id]");
      if(list.childElementCount===1&&!reviewFavorites)first?.click();
      else (currentBook()||first)?.focus();
      return;
    }
    if(!item&&["ArrowDown","ArrowUp"].includes(e.key)){
      if(!plainTradeKey(e))return;
      e.preventDefault();
      (e.key==="ArrowUp"?list.lastElementChild:list.firstElementChild)?.focus();
      return;
    }
    if(e.key==="Enter"&&list.childElementCount===1){
      e.preventDefault();
      if(!e.repeat)list.querySelector("[data-id]").click();
    }
    if(e.key==="ArrowDown"){e.preventDefault();focusItem(list.querySelector("[data-id]"));}
  };
  function inspect(id){
    const product=db.finance.products.find(p=>p.id===id);
    if(!product)return;
    // F8 opens history over this picker. Never apply a pending selection underneath it.
    if(register?.hasAttribute("data-price-checking"))modal.querySelector("[data-price-check]")?.remove();
    const voucherParty=historyPartyId&&db.parties.find(p=>p.id===historyPartyId);
    slipSearch(db,null,product.code,null,null,{fromItemPicker:true,fromPrivateEditor:privateSku,side:stockSide,voucherParty},product,"",openingApi);
  }
  (panel||list).onclick=e=>{
    const priceOnly=e.target.closest("[data-price-only]");
    if(bulk&&priceOnly){
      const row=priceOnly.closest(".skuChoice"),id=row.querySelector("[data-id]").dataset.id;
      const line=picks.get(id),values=batchPriceOnly(line,rate?.value);
      if(!values)return;
      line.price=values.price;
      line.catalogTerms={...line.catalogTerms,...values};
      const price=row.querySelector('[data-value="price"]');
      price.value=values.price;
      price.removeAttribute("aria-invalid");
      syncSearchValues(id);
      syncCatalog();
      syncSupply();
      modal.querySelector("[role=status]").textContent=line.option[1]+" 기준 단가만 적용 · 수량 유지 · 등록 후 세액을 확인하세요.";
      price.focus();
      price.select();
      return;
    }
    const apply=e.target.closest("[data-apply-basis],[data-keep-basis]");
    if(bulk&&apply){
      const row=apply.closest(".skuChoice"),id=row.querySelector("[data-id]").dataset.id;
      const line=picks.get(id),keep=apply.hasAttribute("data-keep-basis");
      const values=line&&(keep?batchReferenceValues(line,line.reference):catalogValues(line));
      if(!values)return;
      Object.assign(line,values,{catalogTerms:catalogOrigin(values,keep)});
      for(const [key,value] of Object.entries(values))row.querySelector(`[data-value="${key}"]`).value=value;
      row.querySelectorAll("[data-apply-basis],[data-keep-basis]").forEach(b=>b.remove());
      syncSearchValues(id);
      syncCatalog();
      syncSupply();
      modal.querySelector("[role=status]").textContent=line.option[1]+(keep?" 조정 제외 ·":"")+" 기준 수량·단가 적용 · 등록 후 세액을 확인하세요.";
      const qty=row.querySelector('[data-value="qty"]');
      qty.focus();
      qty.select();
      return;
    }
    const edit=e.target.closest("[data-edit-bulk]");
    if(bulk&&edit){
      const id=edit.closest(".skuChoice").querySelector("[data-id]").dataset.id;
      if(!picks.has(id))return;
      if(!split)selectedButton.click();
      const row=editList().querySelector(`[data-id="${CSS.escape(id)}"]`)?.closest(".skuChoice");
      const target=row?.querySelector(`[data-value="${edit.dataset.editBulk}"]`);
      target?.focus();
      target?.select();
      return;
    }
    const b=e.target.closest("[data-id],[data-history]");
    if(!b)return;
    if(b.dataset.history)inspect(b.dataset.history);
    else if(!bulk)select(b.dataset.id);
    else{
      const id=b.dataset.id;
      const option=options.find(row=>row[0]===id);
      if(!option)return;
      if(!picks.has(id)){
        if(picks.size>=batchLimit){
          limitAlert.show(b);
          focusItem(b);
          return;
        }
        removedPick=null;
        picks.set(id,{option,qty:"1",price:"",reference:batchReference?.(id)});
      }else{
        removedPick={id,index:[...picks.keys()].indexOf(id),line:picks.get(id)};
        picks.delete(id);
        syncSearchValues(id);
      }
      if(selectedOnly||selectedList.contains(b)){
        const index=[...editList().querySelectorAll("[data-id]")].indexOf(b);
        if(split){
          const match=list.querySelector(`[data-id="${CSS.escape(id)}"]`);
          if(match){
            match.setAttribute("aria-pressed","false");
            match.querySelector("strong").textContent=option[1];
          }
          syncPicks();
          showPickCount();
        }else show();
        const remaining=editList().querySelectorAll("[data-id]");
        (remaining[index]||remaining[index-1]||(split?input:selectedButton)).focus();
      }else{
        b.setAttribute("aria-pressed",String(picks.has(id)));
        if(!picks.has(id))b.querySelector("strong").textContent=option[1];
        modal.querySelector("[role=status]").textContent=`선택 ${picks.size} / ${batchLimit}개 · 검색 결과 ${fmt(list.childElementCount)}건`;
        syncPicks();
        if(split&&picks.has(id))selectedList.scrollTop=selectedList.scrollHeight;
      }
    }
  };
  if(history)modal.onkeydown=e=>{
    const row=e.target.closest(".skuChoice");
    if(e.isComposing||e.keyCode===229)return;
    if(bulk&&row&&e.key==="F12"&&plainTradeKey(e)){
      e.preventDefault();
      if(selectedOnly)selectedButton.click();
      input.focus();
      input.select();
      return;
    }
    if(bulk&&row&&e.target.hasAttribute("data-id")){
      if(e.key==="Enter"&&!plainTradeKey(e)){e.preventDefault();return;}
      if(["Home","End"].includes(e.key)&&plainTradeKey(e)){
        e.preventDefault();
        const batchRows=row.parentElement.querySelectorAll(".skuChoice [data-id]");
        focusItem(batchRows[e.key==="Home"?0:batchRows.length-1]);
        return;
      }
    }
    if(singleItem&&row&&e.target.hasAttribute("data-id")){
      if(e.key==="Enter"&&!plainTradeKey(e)){e.preventDefault();return;}
      if(["ArrowUp","ArrowDown","Home","End","Tab"].includes(e.key)){
        moveItem(e,row);
        return;
      }
    }
    if((selectedOnly||split)&&e.target.dataset.value&&e.key!=="F8"){
      if(e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&e.code==="KeyN"){
        e.preventDefault();
        if(!e.repeat)focusItem(row.querySelector('[data-value="itemNote"]'));
        return;
      }
      if(e.ctrlKey||e.altKey||e.metaKey||e.shiftKey)return;
      const qty=e.target.dataset.value==="qty";
      if(e.key==="Enter"||(!qty&&e.key==="Tab")){
        e.preventDefault();
        if(e.repeat)return;
        const next=qty?row.querySelector('[data-value="price"]'):row.nextElementSibling?.querySelector('[data-value="qty"]');
        if(next){focusItem(next);next.select();}else register.focus();
      }
      return;
    }
    if(e.key==="F8"){
      if(!plainTradeKey(e))return;
      e.preventDefault();
      // A focused row is explicit. Outside a row, never guess between picks.
      const selected=row?null:list.querySelectorAll("[data-id][aria-pressed=true]");
      const target=row||(selected.length===1?selected[0].closest(".skuChoice"):
        list.childElementCount===1?list.firstElementChild:null);
      if(target)inspect(target.querySelector("[data-id]").dataset.id);
      else modal.querySelector("[role=status]").textContent="조회할 품목에 초점을 맞추거나 거래내역 버튼을 누르세요.";
    }else if(row&&["ArrowUp","ArrowDown"].includes(e.key)){
      e.preventDefault();
      focusItem((e.key==="ArrowUp"?row.previousElementSibling:row.nextElementSibling)?.querySelector("[data-id]"));
    }
  };
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  if(!item&&!field&&!combined)modal.querySelector("[data-all]").onclick=()=>select("");
  if(!item||field)list.onkeydown=e=>{
    // Slip search renders direct buttons without the trade history wrapper.
    if(search&&e.target.hasAttribute("data-id")){
      if(e.key==="Enter"&&!plainTradeKey(e))e.preventDefault();
      moveItem(e,e.target);
      return;
    }
    if(!item){
      if(e.isComposing||e.keyCode===229)return;
      if(e.key==="Enter"&&!plainTradeKey(e)){e.preventDefault();return;}
      if(!plainTradeKey(e))return;
      if(e.key==="PageUp"||e.key==="PageDown"){
        e.preventDefault();
        const step=e.key==="PageUp"?"previousElementSibling":"nextElementSibling";
        const row=e.target.closest("[data-id]");
        if(!row)return;
        const height=Math.min(list.clientHeight,modal.clientHeight);
        let next=row[step]||row;
        while(next[step]&&Math.abs(next[step].offsetTop-row.offsetTop)<height)next=next[step];
        next.focus();
        return;
      }
      if(e.key==="Home"||e.key==="End"){
        e.preventDefault();
        (e.key==="Home"?list.firstElementChild:list.lastElementChild)?.focus();
        return;
      }
    }
    if(e.isComposing||!["ArrowUp","ArrowDown"].includes(e.key))return;
    e.preventDefault();
    (e.key==="ArrowUp"?e.target.previousElementSibling||input:e.target.nextElementSibling)?.focus();
  };
  const opener=document.activeElement;
  modal.onclose=()=>{
    if(!modal.isConnected)return;
    modal.remove();
    // A queued close must not steal focus from the next field during rapid entry.
    if(field?.isConnected&&field.closest("dialog[open]")&&
        (document.activeElement===opener||document.activeElement===document.body))field.focus();
  };
  if(combined&&initialQuery&&!showChoices){
    const results=matchingOptions();
    if(results.length===1)return choose(results[0][0]);
  }
  // The previous dialog's close event may still be queued on a rapid reopen.
  document.querySelector("dialog#"+modal.id+":not([open])")?.remove();
  document.body.append(modal);
  if(!bulk)show();
  modal.showModal();
  const current=singleItem&&scope&&!initialQuery&&list.querySelector('[data-id][aria-pressed="true"]');
  if(current)focusItem(current);
  else input.focus();
  revealBook();
  if(!item){
    window.addEventListener("resize",revealBook);
    modal.addEventListener("close",()=>window.removeEventListener("resize",revealBook),{once:true});
  }
}

export function periodCashRows(finance,from,to,bookId=""){
  const entries=new Map(finance.entries.map(r=>[r.id,r]));
  const totals=new Map(),days=new Map();
  const zero=()=>[0n,0n,0n,0n];
  const daily=day=>{
    if(!days.has(day))days.set(day,zero());
    return days.get(day);
  };
  for(const book of finance.books){
    if(bookId&&book.id!==bookId||book.opening_date>to)continue;
    const values=zero(),amount=BigInt(book.opening);
    if(book.opening_date<from)values[0]=amount;
    else{
      values[1]=amount;
      daily(book.opening_date)[1]+=amount;
    }
    totals.set(book.id,{book,values});
  }
  for(const a of finance.activity){
    const entry=entries.get(a.id),date=a.effective_on;
    if(entry?.state!=="posted"||!totals.has(entry.book_id)||date>to)continue;
    const {book,values}=totals.get(entry.book_id);
    if(date<book.opening_date)continue;
    const n=BigInt(a.cash);
    if(date<from)values[0]+=n;
    else if(n!==0n){
      const i=n>0n?2:3,positive=n>0n?n:-n;
      values[i]+=positive;
      daily(date)[i]+=positive;
    }
  }
  const end=([opening,added,plus,minus])=>opening+added+plus-minus;
  const sum=zero(),books=[];
  for(const {book,values} of totals.values()){
    values.forEach((v,i)=>sum[i]+=v);
    books.push([bookLabel(book),...values,end(values)]);
  }
  let running=sum[0];
  const dates=[...days.keys()].sort().map(day=>{
    const values=days.get(day);
    values[0]=running;
    running=end(values);
    return [day,...values,running];
  });
  return {books,dates,summary:["합계",...sum,end(sum)]};
}

export function cashReportStart(from,end,first){
  // Before any book opens, show the empty result for the selected day.
  return from||(first>end?end:first);
}

export function periodCashReport(db,view,scope=""){
  if(!db.finance||document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog"),today=db.asOf.slice(0,10);
  const first=db.finance.books.reduce((day,b)=>b.opening_date<day?b.opening_date:day,today);
  modal.id="tradePreview";
  modal.className="ioReport periodCash";
  modal.setAttribute("aria-label","기간별 출납보고");
  modal.innerHTML=`<form class="buttons">
    <label>장부<select name="book"><option value="">입출금 장부 전체</option></select></label>
    <label>보고 시작일<input type="date" name="from" required max="${today}"></label>
    <label>보고 종료일<input type="date" name="to" required max="${today}"></label>
    <div><button type="button" data-close>닫기</button><button type="submit" class="primary">인쇄</button></div>
    </form><section></section>`;
  const form=modal.querySelector("form"),f=form.elements,body=modal.querySelector("section");
  const print=form.querySelector("[type=submit]");
  const issue=ledgerReportIssue(db.finance);
  for(const b of db.finance.books)f.book.add(new Option(bookLabel(b),b.id));
  f.book.value=scope;
  f.to.value=view.to||today;
  f.from.value=cashReportStart(view.from,f.to.value,first);
  function table(label,rows){
    const columns=[label,"이월","기간 중 개설잔액","입금","출금","마감잔액"];
    return `<div><table><thead><tr>${columns.map(c=>"<th>"+c+"</th>").join("")}</tr></thead>
      <tbody>${rows.map(row=>"<tr>"+row.map((v,i)=>inOutCell(columns[i],v)).join("")+"</tr>").join("")}</tbody></table></div>`;
  }
  function draw(){
    print.disabled=true;
    if(issue){body.textContent=issue+" 새로고침 후 기간별 출납보고를 다시 여세요.";return;}
    if(!form.checkValidity()||f.from.value>f.to.value||f.book.selectedIndex<0){
      body.textContent="장부와 보고 기간을 확인하세요. 오늘까지 조회할 수 있습니다.";return;
    }
    const {books,dates,summary}=periodCashRows(db.finance,f.from.value,f.to.value,f.book.value);
    if(!books.length){body.textContent="보고 종료일까지 개설한 장부가 없습니다.";return;}
    body.innerHTML=`<h2>소일브릿지 · 기간별 출납보고</h2>
      <p>${esc(f.book.selectedOptions[0].text)}　${esc(f.from.value)} ~ ${esc(f.to.value)}　·　원</p>
      <p>장부별 전체 확정 내역 기준입니다. 검색 조건은 제외하며 취소는 취소일에 반영합니다.</p>
      ${table("장부명",[...books,summary])}
      <h3>일자별 출납 · 개설일과 입출금 발생일</h3>
      ${dates.length?table("일자",dates):"<p>기간 중 장부 개설과 입출금이 없습니다.</p>"}`;
    print.disabled=false;
  }
  form.oninput=draw;
  form.onsubmit=e=>{e.preventDefault();draw();if(!print.disabled)window.print();};
  form.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  draw();modal.showModal();
}

const dailyTradeKinds=["sale","purchase","sale_return","purchase_return"];

export function dayComparison(finance,day){
  const date=new Date(day+"T00:00:00Z");
  date.setUTCDate(date.getUTCDate()-1);
  const prior=date.toISOString().slice(0,10);
  const entries=new Map(finance.entries.map(r=>[r.id,r]));
  const books=new Map(finance.books.filter(b=>b.opening_date<=day).map(b=>[b.id,
    [b.name,b.opening_date<=prior?BigInt(b.opening):0n,BigInt(b.opening)]]));
  const amounts=new Map(dailyTradeKinds.map(kind=>[kind,[kinds[kind]+"합계",0n,0n]]));
  const taxes=new Map();
  let taxComplete=true;
  const ar=["미수잔액",0n,0n],ap=["미지급잔액",0n,0n],cash=["장부 합계",0n,0n];
  for(const a of finance.activity){
    const r=entries.get(a.id);
    if(!r||r.state!=="posted"||a.effective_on>day)continue;
    const book=books.get(r.book_id);
    if(a.effective_on>=prior&&dailyTradeKinds.includes(r.kind)){
      const key=statusTradeKind(r,entries,true);
      if(!amounts.has(key))amounts.set(key,[statusKinds[key],0n,0n]);
      const column=a.effective_on===day?2:1;
      amounts.get(key)[column]+=BigInt(a.factor)*BigInt(r.gross);
      // Use posted line tax, including exact freight, on the same day as the gross.
      if(!Number.isSafeInteger(r.tax)||r.tax<0||r.tax>r.gross)taxComplete=false;
      else{
        if(!taxes.has(key))taxes.set(key,[0n,0n,0n]);
        taxes.get(key)[column]+=BigInt(a.factor)*BigInt(r.tax);
      }
    }
    for(let i=a.effective_on===day?2:1;i<=2;i++){
      ar[i]+=BigInt(a.ar);
      ap[i]+=BigInt(a.ap);
      if(book)book[i]+=BigInt(a.cash);
    }
  }
  const groups=new Map([["cash",["현금합계",0n,0n]],["deposit",["예금합계",0n,0n]],["",["미분류",0n,0n]]]);
  const classes=new Map(finance.books.map(b=>[b.id,reportBookClass(b)]));
  const used=new Set();
  for(const [id,book] of books){
    const subtotal=groups.get(classes.get(id))||groups.get("");
    used.add(subtotal);
    subtotal[1]+=book[1];
    subtotal[2]+=book[2];
    cash[1]+=book[1];
    cash[2]+=book[2];
  }
  const bookGroups=[...groups.values()].filter(row=>used.has(row));
  const taxRows=taxComplete?[...amounts].flatMap(([key,[label,a,b]])=>{
    const [,prev,current]=taxes.get(key)||[0n,0n,0n];
    return [[label+" · 공급가액",a-prev,b-current],[label+" · 세액",prev,current]];
  }):null;
  return {prior,trades:[...amounts.values()],tradeKinds:[...amounts.keys()],taxRows,balances:[ar,ap],books:[...books.values(),cash],bookGroups};
}

export function dayMessage(report,day,{trades,books,balances,compact,splitBooks}){
  const rows=[];
  if(trades)for(const [label,a,b] of report.trades)rows.push([label.replace(/합계$/,""),a,b]);
  // The ledger does not classify a book as a bank account based on its name.
  if(books){
    if(splitBooks&&report.bookGroups?.length)rows.push(...report.bookGroups);
    else rows.push(report.books[report.books.length-1]);
  }
  if(balances)for(const [label,a,b] of report.balances)rows.push([label.replace(/잔액$/,""),a,b]);
  if(!rows.length)return "";
  const amount=n=>{
    const abs=n<0n?-n:n;
    if(!compact||abs<=10000n)return fmt(n);
    return (n<0n?"-":"")+fmt((abs+5000n)/10000n)+"만";
  };
  return [day.slice(5)+"결산",...rows.map(([label,a,b])=>
    label+" "+amount(b)+(b===a?"":"　증감 "+amount(b-a)))].join("\n");
}

// Work from posted activity dates so a cancellation falls in its own period.
// The chart is company-wide and does not depend on the visible daybook filter.
export function tradePeriods(finance,year,group,month){
  const jan=Date.UTC(year,0,1),weekday=new Date(jan).getUTCDay();
  const week=ms=>Math.floor(((ms-jan)/86400000+weekday)/7);
  const count=group==="day"?new Date(Date.UTC(year,month,0)).getUTCDate():
    group==="week"?week(Date.UTC(year,11,31))+1:12;
  const md=day=>new Date(jan+86400000*day).toISOString().slice(5,10).replace("-","/");
  const periods=Array.from({length:count},(_,i)=>{
    const start=i*7-weekday;
    const label=group==="week"?`${i+1}주 (${md(Math.max(start,0))}~${i===count-1?"12/31":md(start+6)})`:
      (i+1)+(group==="day"?"일":"월");
    return {label,purchase:0n,sale:0n,payment:0n,receipt:0n};
  });
  const entries=new Map(finance.entries.map(r=>[r.id,r]));
  for(const a of finance.activity){
    const r=entries.get(a.id);
    if(r?.state!=="posted"||!a.effective_on.startsWith(year+"-"))continue;
    const m=Number(a.effective_on.slice(5,7)),d=Number(a.effective_on.slice(8,10));
    if(group==="day"&&m!==month)continue;
    const row=periods[group==="week"?week(Date.UTC(year,m-1,d)):group==="day"?d-1:m-1];
    const amount=BigInt(r.gross)*BigInt(a.factor);
    if(r.kind==="sale_return")row.sale-=amount;
    else if(r.kind==="purchase_return")row.purchase-=amount;
    else if(["sale","purchase","receipt","payment"].includes(r.kind))row[r.kind]+=amount;
  }
  return periods;
}

export function chartValue(amount,digits){
  const unit=10n**BigInt(digits),abs=amount<0n?-amount:amount;
  const tail=String(abs%unit).padStart(digits,"0").replace(/0+$/,"");
  return (amount<0n?"-":"")+fmt(abs/unit)+(tail?"."+tail:"");
}

export function tradeChartYears(activity,current,day){
  const years=new Set();
  for(const date of [current,day,...activity.map(r=>r.effective_on)]){
    if(typeof date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
    const when=new Date(date+"T00:00:00Z");
    if(!Number.isFinite(when.getTime())||when.toISOString().slice(0,10)!==date)return null;
    years.add(date.slice(0,4));
  }
  return [...years].sort().reverse();
}

function tradeChart(db,v){
  if(!db.finance||document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog");
  const current=db.asOf.slice(0,10),day=v.from||current;
  const years=tradeChartYears(db.finance.activity,current,day);
  if(!years){
    window.alert("집계 기준일 또는 전표 처리일이 올바르지 않아 매입·매출 집계를 열 수 없습니다.");
    return;
  }
  modal.id="tradePreview";
  modal.className="ioReport tradeChart";
  modal.setAttribute("aria-label","매입 매출 집계");
  modal.innerHTML=`<form class="buttons">
    <label>집계유형<select name="pair"><option value="trade">매입 · 매출</option><option value="buy">매입 · 매입결제</option><option value="sell">매출 · 매출수금</option></select></label>
    <label>집계기간<select name="period"><option value="month">월별 (연간)</option><option value="week">주별 (연간)</option><option value="day">일자별 (월간)</option></select></label>
    <label>연도<select name="year">${years.map(y=>`<option value="${esc(y)}">${esc(y)}년</option>`).join("")}</select></label>
    <label>월<select name="month">${Array.from({length:12},(_,i)=>`<option value="${i+1}">${i+1}월</option>`).join("")}</select></label>
    <label>단위<select name="digits"><option value="0">원</option><option value="3">천 원</option><option value="4">만 원</option></select></label>
    <div><button type="button" data-close>닫기</button><button type="submit" class="primary">인쇄</button></div>
    </form><section></section>`;
  const form=modal.querySelector("form"),f=form.elements,body=modal.querySelector("section");
  f.year.value=day.slice(0,4);
  f.month.value=Number(day.slice(5,7));
  const labels={purchase:"매입",sale:"매출",payment:"매입결제",receipt:"매출수금"};
  const pairs={trade:["purchase","sale"],buy:["purchase","payment"],sell:["sale","receipt"]};
  let active=0,expanded=false;
  function draw(){
    const pair=pairs[f.pair.value],period=f.period.value,digits=Number(f.digits.value);
    f.month.disabled=period!=="day";
    const rows=tradePeriods(db.finance,Number(f.year.value),period,Number(f.month.value));
    const title=f.year.value+"년 "+(period==="day"?f.month.value+"월 일자별":period==="week"?"주별":"월별");
    let max=0n,min=0n;
    for(const row of rows)for(const key of pair){
      if(row[key]>max)max=row[key];
      if(row[key]<min)min=row[key];
    }
    const pct=n=>Number(n*10000n/(max-min||1n))/100;
    const cell=(n,bar)=>`<span data-amount="${amountTone(n)}" title="${fmt(n)}원">${chartValue(n,digits)}${bar?
      `<i aria-hidden="true" style="--zero:${pct(-min)}%;--offset:${pct((n<0n?n:0n)-min)}%;--length:${pct(n<0n?-n:n)}%"></i>`:""}</span>`;
    const totals={label:"합계"};
    for(const key of pair)totals[key]=rows.reduce((s,r)=>s+r[key],0n);
    const line=(row,i)=>{
      const label=pair.map(k=>labels[k]+" "+fmt(row[k])+"원").join(", ");
      return `<button type="button" class="chartLine ${i?"chartRow":"chartSum"}" tabindex="${i===active?0:-1}"
        aria-expanded="${i===active&&expanded}" aria-label="${esc(title)} ${row.label}, ${label}">
        <span>${row.label}</span>${pair.map(k=>cell(row[k],i!==0)).join("")}
        <span class="chartExact">${pair.map(k=>labels[k]+" "+amountHTML(row[k],true)).join(" · ")}</span></button>`;
    };
    body.innerHTML=`<h2>${esc(title)}　${pair.map(k=>labels[k]).join(" · ")}</h2>
      <p>전체 확정 전표 기준 · 세액 포함 · 단위 ${f.digits.selectedOptions[0].textContent}${period==="week"?" · 일요일 시작, 1월 1일부터 1주":""}</p>
      <p>매입은 반출을, 매출은 반입을 뺀 금액입니다. 취소는 취소일에 반영합니다.${f.pair.value==="trade"?"":" 결제·수금은 지급·수금 전표만 포함하며 이월·환불은 제외합니다."}</p>
      <p class="chartHelp">합계나 기간을 선택하면 원 단위 금액이 표시됩니다. ↑↓ 이동 · Enter 열기/닫기</p>
      <div class="chartLine chartHead"><strong>기간</strong>${pair.map(k=>`<strong>${labels[k]}</strong>`).join("")}</div>
      ${[totals,...rows].map(line).join("")}`;
    modal.scrollTop=0;
  }
  function selectRow(button,open){
    const previous=body.querySelector("button[tabindex='0']");
    previous.tabIndex=-1;
    previous.setAttribute("aria-expanded","false");
    active=Array.prototype.indexOf.call(body.querySelectorAll("button"),button);
    expanded=open;
    button.tabIndex=0;
    button.setAttribute("aria-expanded",String(open));
    button.focus({preventScroll:true});
    button.scrollIntoView({block:"nearest"});
    const overlap=form.getBoundingClientRect().bottom-button.getBoundingClientRect().top;
    if(overlap>0)modal.scrollTop-=overlap;
  }
  body.onclick=e=>{
    const button=e.target.closest("button.chartLine");
    if(button)selectRow(button,button.getAttribute("aria-expanded")!=="true");
  };
  body.onkeydown=e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
    const buttons=body.querySelectorAll("button"),last=buttons.length-1;
    const index={ArrowUp:Math.max(active-1,0),ArrowDown:Math.min(active+1,last),Home:0,End:last}[e.key];
    if(index===undefined)return;
    e.preventDefault();
    selectRow(buttons[index],expanded);
  };
  modal.oncancel=e=>{
    if(!expanded)return;
    e.preventDefault();
    selectRow(body.querySelector("button[tabindex='0']"),false);
  };
  form.onchange=e=>{
    if(["year","period","month"].includes(e.target.name)){active=0;expanded=false;}
    draw();
  };
  form.querySelector("[data-close]").onclick=()=>modal.close();
  form.onsubmit=e=>{e.preventDefault();window.print();};
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  draw();modal.showModal();
}

export function dailyReportDate({period,from,to},today){
  const selected=period==="1"?from:period==="2"&&(!from||from<=to)?to:null;
  return selected&&selected>="0001-01-02"&&selected<=today?selected:today;
}

export function dailyReportOrigin({period,from,to},today){
  const selected=period==="1"?from:period==="2"?to:null;
  if(!selected)return period==="2"&&from?"조회 종료일이 없어 오늘 기준으로 표시합니다.":"";
  if(selected>today)return "미래 날짜("+selected+")를 선택해 오늘 기준으로 표시합니다.";
  if(selected<"0001-01-02")return "전일과 비교할 수 없는 날짜여서 오늘 기준으로 표시합니다.";
  return period==="2"&&from!==to?"조회 종료일 "+to+" 하루의 보고입니다.":"";
}

const dailyColumns=["구분","전일","당일","증감"];
export function dailyReportRows(rows,section,tradeKinds=dailyTradeKinds){
  return rows.map(([name,a,b],index)=>{
    // A user-defined book name may coincide with a trade caption or a total.
    const kind=section==="trades"?tradeKinds[index]?.split(":")[0]:
      section==="taxRows"?tradeKinds[Math.floor(index/2)]?.split(":")[0]:null;
    const total=section!=="books"||index===rows.length-1;
    const cells=[a,b,b-a].map((value,i)=>{
      const text=fmt(value);
      return `<td data-label="${dailyColumns[i+1]}" data-amount="${amountTone(value)}">${total?"<strong>"+text+"</strong>":text}</td>`;
    }).join("");
    return `<tr><td data-label="구분">${tradeLabel(kind,name)}</td>${cells}</tr>`;
  }).join("");
}

// The selected activity date does not decide whether a later reversal can be saved.
function closingMatch(periods,row){
  if(!row||!["sale","purchase","sale_return","purchase_return"].includes(row.kind))return "대상 외";
  const side=row.kind.replace(/_return$/,""),day=row.effective_on;
  const unknown="확인 필요";
  if(!row.party_id||!validReportDay(day)||![1,-1].includes(row.factor)||!periods)return unknown;
  const matches=periods.filter(p=>p.party===row.party_id&&p.side===side&&p.start<=day&&day<=p.end);
  if(matches.length>1)return unknown;
  return matches[0]||"미마감";
}

export function journalClosingSummary(periods,rows){
  const counts={"마감":0,"미마감":0,"대상 외":0,"확인 필요":0};
  const byParty=new Map(),valid=validClosingPeriods(periods);
  if(valid)for(const p of periods){
    if(!byParty.has(p.party))byParty.set(p.party,[]);
    byParty.get(p.party).push(p);
  }
  for(const row of rows){
    const match=closingMatch(valid?(byParty.get(row.party_id)||[]):null,row);
    counts[typeof match==="string"?match:"마감"]++;
  }
  return Object.entries(counts).filter(([,n])=>n).map(([label,n])=>label+" "+fmt(n)+"행").join(" · ");
}

export function journalClosingNote(periods,row){
  const match=closingMatch(validClosingPeriods(periods)?periods:null,row);
  if(match==="확인 필요")return "정산 마감 기간 확인 필요 · 다시 조회하세요.";
  if(typeof match==="string")return "";
  const {start,end,side}=match,day=row.effective_on;
  return (row.factor===-1?"취소일 ":"거래일 ")+day+" · "+kinds[side]+" 정산 마감 ("+start+" ~ "+end+")";
}

function validReportDay(day){
  return typeof day==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(day)&&day>="0001-01-01"&&
    Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day;
}

// Check both sides before date filtering can hide a misplaced reversal.
export function activityDateIssue(activity,entries){
  if(!entries||!Array.isArray(activity))return journalMismatch;
  for(const a of activity){
    const entry=entries.get(a?.id);
    if(!entry)return journalMismatch;
    if(!validReportDay(a.effective_on)||a.effective_on!==(a.factor===1?entry.trade_date:entry.reversed_on)||
        a.effective_on<entry.trade_date||Boolean(entry.reversal_id)!==Boolean(entry.reversed_on))
      return "전표 거래일·취소일과 장부 반영일을 확인하세요.";
  }
  return "";
}

export function ledgerReportIssue(finance){
  const entries=journalEntryIndex(finance);
  if(!entries||!Array.isArray(finance.books))return "전표 또는 장부 목록이 불완전합니다.";
  const issue=activityDateIssue(finance.activity,entries);
  if(issue)return issue;
  const books=new Map();
  for(const b of finance.books){
    if(!b?.id||books.has(b.id)||!validReportDay(b.opening_date))return "장부 번호 또는 개설일을 확인하세요.";
    books.set(b.id,b.opening_date);
  }
  for(const a of finance.activity){
    const entry=entries.get(a.id);
    if(a.cash!==0&&(!books.has(entry.book_id)||a.effective_on<books.get(entry.book_id)))
      return "입출금 장부 연결과 개설일을 확인하세요.";
  }
  return "";
}

function dayReport(db,v){
  if(!db.finance||document.querySelector("dialog[open]"))return;
  const today=db.asOf.slice(0,10),modal=document.createElement("dialog");
  const initial=dailyReportDate(v,today),issue=ledgerReportIssue(db.finance);
  const origin=dailyReportOrigin(v,today);
  modal.id="tradePreview";
  modal.className="ioReport dailyReport";
  modal.setAttribute("aria-label","일일 거래 보고");
  modal.innerHTML=`<form class="buttons">
    <label>보고 기준일<input type="date" name="day" min="0001-01-02" max="${today}" value="${esc(initial)}" required></label>
    <div><button type="button" data-yesterday>전일</button><button type="button" data-today>오늘</button></div>
    <div><button type="button" data-close>닫기</button><button type="submit" class="primary">인쇄</button></div>
    </form><details class="dayMessage">
      <summary>결산 문구 미리보기</summary>
      <div><label><input type="checkbox" name="trades" checked>매입매출</label>
        <label><input type="checkbox" name="books" checked>장부 합계</label>
        <label><input type="checkbox" name="splitBooks">현금·예금·미분류로 나눠 표시</label>
        <label><input type="checkbox" name="balances" checked>미수·미지급</label>
        <label><input type="checkbox" name="compact">만 단위 반올림</label></div>
      <textarea aria-label="결산 문구" readonly rows="8"></textarea>
      <div><button type="button" data-select>문구 전체 선택</button><span role="status"></span></div>
    </details><section></section>`;
  document.body.append(modal);
  const form=modal.querySelector("form"),day=form.elements.day,body=modal.querySelector("section");
  const preview=modal.querySelector(".dayMessage"),message=preview.querySelector("textarea");
  const select=preview.querySelector("button"),hint=preview.querySelector("[role=status]");
  let current=null;
  function updateMessage(){
    const options=Object.fromEntries([...preview.querySelectorAll("input")].map(el=>[el.name,el.checked]));
    preview.querySelector("[name=splitBooks]").disabled=!options.books||!current?.bookGroups.length;
    message.value=current?dayMessage(current,day.value,options):"";
    select.disabled=!message.value;
    hint.textContent=issue?issue:!current?"보고 기준일을 확인하세요.":!message.value?"항목을 선택하세요.":
      options.compact?"절댓값 1만 원 초과 시 반올림 · 발송 안 함":"원 단위 · 발송 안 함";
  }
  preview.onchange=updateMessage;
  select.onclick=()=>{message.focus();message.select();hint.textContent="선택한 문구를 복사하세요. 발송되지 않습니다.";};
  const print=form.querySelector("[type=submit]"),back=form.querySelector("[data-yesterday]");
  const group=(title,section)=>`<h3>${title}</h3><div><table><thead><tr>${dailyColumns.map(h=>"<th>"+h+"</th>").join("")}</tr></thead>
      <tbody>${dailyReportRows(current[section],section,current.tradeKinds)}</tbody></table></div>`;
  function draw(){
    print.disabled=back.disabled=true;
    current=!issue&&day.validity.valid?dayComparison(db.finance,day.value):null;
    updateMessage();
    if(!current){body.textContent=issue?issue+" 새로고침 후 일일 보고를 다시 여세요.":"오늘까지의 보고 기준일을 입력하세요.";return;}
    const report=current;
    const expanded=body.querySelector("[data-daily-tax]")?.open;
    body.innerHTML=`<h2>일일 거래 보고　${esc(day.value)}</h2>
      ${origin&&day.value===initial?`<p data-report-origin data-internal-note>${esc(origin)}</p>`:""}
      <p>전일 ${esc(report.prior)}　·　당일 ${esc(day.value)}　·　전체 확정 전표 기준　·　원</p>
      ${group("매입매출 현황 · 세액 포함","trades")}
      <p>반입·반출과 택배비·수수료 감액은 매출·매입과 별도 집계하고 취소 금액은 취소일에 차감합니다.</p>
      <details data-daily-tax data-internal-note ${expanded?"open":""}>
        <summary>공급가액·세액 대조 (내부용)</summary>
        ${report.taxRows?group("확정 전표 기준 · 취소일 차감","taxRows"):"<p>세액을 확인할 수 없는 전표가 있어 대조표를 표시할 수 없습니다.</p>"}
      </details>
      ${group("현금 및 예금 잔액 · 입출금 장부별","books")}
      ${group("장부 합계 내역 · 현재 일일 보고 구분","bookGroups")}
      <p>입출금 장부의 장부 정보에서 현금·예금을 지정합니다. 미분류도 장부 합계에 포함됩니다.</p>
      <p>장부 개설일부터 기초잔액과 입출금을 합산합니다. 은행 조회 잔액과 차이가 있을 수 있습니다.</p>
      ${group("거래처 미수금 및 미지급 잔액","balances")}
      <p>해당 날짜까지의 미수금과 미지급금을 구분해 합산합니다.</p>`;
    back.disabled=report.prior<day.min;
    back.onclick=()=>{day.value=report.prior;draw();};
    print.disabled=false;
  }
  day.oninput=draw;
  form.querySelector("[data-today]").onclick=()=>{day.value=today;draw();};
  form.querySelector("[data-close]").onclick=()=>modal.close();
  form.onsubmit=e=>{e.preventDefault();draw();if(!print.disabled)window.print();};
  modal.onclose=()=>modal.remove();
  draw();
  modal.showModal();
}

// Show only the field the user asks to display for the current partner.
// Never carry a previous row's contact details or choice to another book.
function chooseBookDescription(field){
  if(!field?.isConnected||document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog");
  modal.id="dayDescription";
  modal.setAttribute("aria-labelledby","dayDescriptionTitle");
  modal.innerHTML=`<h2 id="dayDescriptionTitle">장부 설명 표시</h2>
    <div class="descriptionChoices"></div>
    <div class="buttons"><small>현재 거래처에만 표시합니다.</small><button type="button" data-close>닫기</button></div>`;
  for(const option of field.options){
    const button=document.createElement("button");
    button.type="button";
    button.textContent=option.text;
    button.autofocus=option.selected;
    button.setAttribute("aria-pressed",String(option.selected));
    button.onclick=()=>{
      modal.close();
      if(!field.isConnected)return;
      field.value=option.value;
      field.dispatchEvent(new Event("change",{bubbles:true}));
      field.focus();
    };
    modal.querySelector(".descriptionChoices").append(button);
  }
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
}

function bookDescription(row,readParty){
  const panel=document.createElement("div");
  panel.className="bookDescription";
  panel.innerHTML=`<select aria-label="장부설명 표시 설정">
    <option value="">거래처 장부명만</option><option value="ceo">대표자 포함</option>
    <option value="manager">담당자 포함</option><option value="business">사업자번호 포함</option>
    </select><span role="status"></span>`;
  const select=panel.querySelector("select"),status=panel.querySelector("span");
  const title=[row.party,row.party_code].filter(Boolean).join(" · ");
  const labels={ceo:"대표자",manager:"담당자",business:"사업자번호"};
  let serial=0;
  status.textContent=title;
  select.onchange=async()=>{
    const key=select.value,turn=++serial;
    status.textContent=title;
    if(!key)return;
    status.textContent+=" · 조회 중";
    try{
      const result=await readParty(row.party_id);
      if(turn!==serial||!panel.isConnected)return;
      if(result.code!==row.party_code)throw new Error();
      status.textContent=title+" · "+labels[key]+" "+(result.contact[key]||"미등록");
    }catch{
      if(turn===serial&&panel.isConnected)status.textContent=title+" · 등록정보 조회 실패";
    }
  };
  return panel;
}

// Assemble the full voucher from the finance snapshot, even when a search only matched one item.
export function voucherDetails(entries,r){
  if(!r?.voucher_ref||!r.manual_group)return null;
  const lines=entries.filter(e=>e.manual_group===r.manual_group).sort((a,b)=>a.voucher_line-b.voucher_line);
  if(lines.length!==r.voucher_count||lines[0]?.id!==r.manual_group||!lines.some(e=>e.id===r.id)||
      lines.some((e,i)=>Number(e.voucher_line)!==i+1||e.voucher_ref!==r.voucher_ref||
        e.kind!==r.kind||e.party_id!==r.party_id||e.trade_date!==r.trade_date||e.state!==r.state||
        Boolean(e.reversal_id)!==Boolean(r.reversal_id)))return null;
  const sum=k=>lines.reduce((n,e)=>n+BigInt(e[k]??0),0n);
  return {lines,gross:sum("gross"),tax:sum("tax"),remaining:sum("remaining")};
}

// Unit labels belong to the catalog. Never interpret a case as a number of
// pieces, or show a partial quantity as the total when a product is missing.
export function slipQuantities(lines,products){
  const units=new Map();
  for(const line of lines){
    const unit=products?.get(line.sku_id)?.unit?.trim();
    if(!unit||!/^\d+$/.test(line.quantity))return null;
    units.set(unit,(units.get(unit)||0n)+BigInt(line.quantity));
  }
  if(!units.size)return null;
  return {single:units.size===1?units.values().next().value:null,
    text:Array.from(units,([unit,qty])=>fmt(qty)+unit).join(" · ")};
}

function voucherUnitState(product,voucher,products){
  const selected=product?.unit?.trim();
  const units=voucher?.lines.map(line=>products?.get(line.sku_id)?.unit?.trim());
  const visible=units?units.some(Boolean):!!selected;
  return {selected,visible,incomplete:!!units?.some(unit=>!unit)};
}

// Hiding the unit column must not hide the quantity or imply that unlike units add up.
function voucherQuantityLabel(grouped,units,compact=false){
  if(units.incomplete)return "단위 미등록";
  if(!grouped)return "수량 확인 필요";
  const mixed=grouped.single===null;
  if(!compact&&!mixed)return fmt(grouped.single);
  const fallback=mixed?"단위 혼합":"수량 "+fmt(grouped.single);
  return `<span data-line-unit>${compact?"수량 ":""}${esc(grouped.text)}</span>`+
    `<span data-no-unit hidden>${fallback}</span>`;
}

// Index original lines before filtering. A reversal reuses its source ID and
// must not turn one line into two warehouse allocations.
export function historyStockDetails(db){
  const labels=new Map();
  if(!db.permissions?.includes("erp_view"))return labels;
  const groups=new Map();
  for(const row of db.finance.entries){
    if(!row.manual_group||!row.voucher_ref||row.state!=="posted"||!["sale","purchase"].includes(row.kind))continue;
    if(!groups.has(row.manual_group))groups.set(row.manual_group,[]);
    groups.get(row.manual_group).push(row);
  }
  if(!groups.size)return labels;
  const products=new Map(db.finance.products.map(p=>[p.id,p]));
  const stocks=new Map((db.stock||[]).map(s=>[s.id,s]));
  for(const lines of groups.values()){
    if(!lines.some(e=>e.manual_stock_id)||lines.some(e=>e.balju_order||e.balju_line||e.balju_link||e.movement_id))continue;
    if(!voucherDetails(lines,lines[0]))continue;
    for(const row of lines){
      if(!row.sku_id||!lines.some(e=>e.id!==row.id&&e.sku_id===row.sku_id))continue;
      const label=slipStockDetail(row,products.get(row.sku_id),lines,db,stocks);
      if(label)labels.set(row.id,label);
    }
  }
  return labels;
}

export function slipStockDetail(row,product,lines,db,stocks){
  if(!db?.permissions?.includes("erp_view"))return "";
  if(row.manual_stock_id){
    const stock=stocks?stocks.get(row.manual_stock_id):db.stock?.find(s=>s.id===row.manual_stock_id);
    return product?.code&&stock?.code===product.code&&stock.warehouse?
      "창고 · "+stock.warehouse:"창고 확인 필요";
  }
  if(!row.sku_id||row.movement_id||row.balju_line||row.balju_link||row.balju_order)return "";
  return lines.some(e=>e.sku_id===row.sku_id&&e.manual_stock_id)?"재고 · 장부만":"";
}

export function slipLineTable(r,product,voucher=null,products=null,{cashBook=false,detailDb=null,returns=null,charge=""}={}){
  const item=r&&!r.book_id&&!r.credit_source_id;
  const lines=voucher?.lines||(item?[r]:[]);
  // Only identified, standalone charges use a bookkeeping quantity of one.
  // Keep unregistered merchandise visible even when it has no SKU.
  const chargeOnly=item&&!voucher&&!r.sku_id&&!product&&!!charge;
  const direction=tradeDirection(r);
  const {net:amount,tax}=item?signedAmounts(voucher||r,direction):{};
  const subtotal=v=>BigInt(v||0)===0n?"":fmt(v);
  const units=voucherUnitState(product,voucher,products);
  const unit=item&&units.visible;
  const grouped=voucher&&slipQuantities(lines,products);
  const quantityText=voucher?voucherQuantityLabel(grouped,units):subtotal(r?.quantity);
  // The mixed daybook keeps a stable header, even when a payment is selected.
  const codeHeader=cashBook&&!item?"":"<th>품목번호</th>";
  return `<thead><tr>${codeHeader}<th>품목명</th>${unit?"<th data-line-unit>단위</th>":""}
    <th class="num">수량</th><th class="num">단가</th><th class="num">금액</th><th class="num">세액</th><th>품목 적요</th></tr></thead>`+
    (item?`<tbody${chargeOnly?" data-charge-line":""}>${lines.map(e=>{
      const p=voucher?products.get(e.sku_id):product;
      const {tax:vat,net}=signedAmounts(e,direction);
      const extra=detailDb?[
        slipStockDetail(e,p,lines,detailDb),e.item_note&&"품목 비고 · 내부용 · "+e.item_note,
        ...itemMemoFields(e).map(([label,value])=>label+" · 내부용 · "+value)
      ].filter(Boolean).map(value=>`<small data-slip-row-detail data-internal-note>${esc(value)}</small>`).join(""):"";
      const sibling=detailDb&&returns&&voucher&&r.factor!==-1&&e.id!==r.id?
        returnProgress(e,returns.get(e.id),p?.unit,null,true):"";
      return `<tr${voucher?' data-line-id="'+esc(e.id)+'" tabindex="0" aria-selected="'+(e.id===r.id)+'"':""}${voucher&&e.id===r.id?' class="voucherCurrent"':""}><td>${esc(p?.code)}</td><td>${esc(p?.name||charge||"미지정")}</td>
        ${unit?`<td data-line-unit>${esc(p?.unit?.trim()||"미등록")}</td>`:""}
        ${chargeOnly?'<td class="num"></td><td class="num"></td>':`<td class="num">${fmt(e.quantity)}</td><td class="num" data-amount="${amountTone(e.price)}">${fmt(e.price)}</td>`}
        <td class="num" data-amount="${amountTone(net)}">${fmt(net)}</td><td class="num" data-amount="${amountTone(vat)}">${fmt(vat)}</td><td>${esc(e.memo)}${extra}${sibling}</td></tr>`;
    }).join("")}</tbody>
      <tfoot data-line-total><tr><td></td><td>소계</td>${unit?"<td data-line-unit></td>":""}
      <td class="num">${chargeOnly?"":quantityText}</td><td></td><td class="num" data-amount="${amountTone(amount)}">${fmt(amount)}</td>
      <td class="num" data-amount="${amountTone(tax)}">${fmt(tax)}</td><td></td></tr></tfoot>`:"<tbody></tbody>");
}

// Keep the applied revision in the internal UI, separate from printable item names and memos.
function historyAlias(row){
  return (row.kind==="sale"||row.kind==="purchase")?appliedPrivateName(row):"";
}

export function appliedPrivateName(r,withRevision=true){
  if(!r?.private_basis||!r.private_alias||!(r.private_revision>0)||r.balju_line||r.balju_link||r.movement_id)return "";
  return withRevision?r.private_alias+" · "+r.private_revision+"차":r.private_alias;
}

// A full voucher can include items outside the filtered result. Keep the
// existing navigation, but show its effect before the user leaves the list.
export function markOutsideLine(row,action){
  const note=document.createElement("small");
  note.dataset.outsideLine="";
  note.style.display="block";
  note.style.whiteSpace="normal";
  note.textContent="조회 범위 밖 · 선택 시 "+action;
  row.title=note.textContent;
  row.cells[1].append(note);
}
export function bindSlipDisplay(root,actor,r,product,voucher=null,onSelect=null,products=null){
  if(!r||r.book_id||r.credit_source_id)return;
  const applied=appliedPrivateName(r);
  if(applied){
    const mark=document.createElement("span");
    mark.dataset.appliedPrivate="";
    mark.textContent=(voucher?"선택 품목 · ":"")+"적용한 전용 별칭　"+applied;
    root.querySelector(".finlines,.lineTotal")?.prepend(mark);
  }
  if(voucher&&onSelect){
    const hint=document.createElement("small");
    hint.dataset.lineFocusHint="";
    hint.setAttribute("role","status");
    hint.style.display="block";
    hint.textContent="현재 선택 "+r.voucher_line+"번"+(product?.code?" · "+product.code:"")+" · Enter로 이 행 선택";
    for(const row of root.querySelectorAll("tr[data-line-id]")){
      if(row.dataset.lineId!==r.id){
        // Keep narrow rows still between pointer down and click.
        row.onfocus=()=>{
          if(row.matches(":focus-visible")&&!row.querySelector("[data-outside-line]"))row.cells[1].append(hint);
        };
        row.onblur=()=>hint.remove();
      }
      row.onclick=()=>onSelect(row.dataset.lineId);
      row.onkeydown=e=>{
        if(e.target!==row||e.isComposing||e.keyCode===229||e.altKey||e.ctrlKey||e.shiftKey||e.metaKey)return;
        if(e.key==="ArrowUp"||e.key==="ArrowDown"){
          e.preventDefault();
          const next=e.key==="ArrowUp"?row.previousElementSibling:row.nextElementSibling;
          if(next?.dataset.lineId)next.focus();
          return;
        }
        if(e.key!=="Enter"&&e.key!==" ")return;
        e.preventDefault();
        if(!e.repeat){
          row.click();
          Array.from(root.querySelectorAll("tr[data-line-id]")).find(el=>el.dataset.lineId===row.dataset.lineId)?.focus();
        }
      };
    }
  }
  const controls=root.querySelector("[data-slip-display]");
  const units=voucherUnitState(product,voucher,products);
  const unit=units.visible?(units.selected||"미등록"):"";
  // The mobile ledger uses a compact summary in place of its desktop table.
  if(root.querySelector(".lineItems")){
    const compact=document.createElement("small");
    compact.className="slipCompact";
    const {net,tax}=signedAmounts(voucher||r,tradeDirection(r));
    const grouped=voucher&&slipQuantities(voucher.lines,products);
    const quantities=voucher?voucherQuantityLabel(grouped,units,true)+" · ":"";
    compact.innerHTML=(unit?`<span data-line-unit>${voucher?"선택 품목 ":""}단위 ${esc(unit)}</span>`:"")+
      (voucher?`<span data-line-total>${voucher.lines.length}개 품목 · ${quantities}공급가 ${amountHTML(net,true)} · 세액 ${amountHTML(tax,true)}</span>`:
        `<span data-line-total>소계${root.querySelector(".lineItems [data-charge-line]")?"":" "+fmt(r.quantity)} · 금액 ${amountHTML(net,true)} · 세액 ${amountHTML(tax,true)}</span>`);
    controls.before(compact);
  }
  bindLineVisibility(root,controls,actor,!!unit);
}

// A slip can cover an already rendered ledger. Refresh only its display
// controls so changing preferences never re-creates an in-progress draft.
const lineVisibilityUpdates=new WeakMap();
function syncLineVisibility(storage,visible){
  for(const button of document.querySelectorAll("[data-slip-display] button[data-display]")){
    lineVisibilityUpdates.get(button)?.(storage,visible);
  }
}
if(typeof window!=="undefined")window.addEventListener("storage",event=>{
  if(!event.key?.startsWith("erp.slipDetail.")||!["0","1"].includes(event.newValue))return;
  try{
    if(event.storageArea!==localStorage||localStorage.getItem(event.key)!==event.newValue)return;
  }catch{return;}
  syncLineVisibility(event.key,event.newValue==="1");
});

// A second window may change a preference while a row menu is open.
// Follow the actual toolbar button without retaining the closed dialog.
export function mirrorSlipDisplay(menu,source,toggle){
  const sync=()=>{
    toggle.textContent=source.textContent;
    toggle.setAttribute("aria-pressed",source.getAttribute("aria-pressed"));
  };
  const observer=new MutationObserver(sync);
  observer.observe(source,{attributeFilter:["aria-pressed"]});
  menu.addEventListener("close",()=>observer.disconnect(),{once:true});
  sync();
}

// The draft editor replaces its rows on each edit. Keep its buttons and
// display state alive even when the browser cannot persist preferences.
export function bindLineVisibility(root,controls,actor,hasUnit=true){
  const redraw=[];
  function toggle(key,label,visible){
    const storage="erp.slipDetail."+actor+"."+key;
    try{
      const value=actor&&localStorage.getItem(storage);
      if(value==="1"||value==="0")visible=value==="1";
    }catch{}
    const button=document.createElement("button");
    button.type="button";
    button.dataset.display=key;
    const draw=()=>{
      button.textContent=label+(visible?"숨기기":"보기");
      button.setAttribute("aria-pressed",String(visible));
      root.querySelectorAll("[data-line-"+key+"]").forEach(el=>el.hidden=!visible);
      if(key==="unit")root.querySelectorAll("[data-no-unit]").forEach(el=>el.hidden=visible);
    };
    if(actor)lineVisibilityUpdates.set(button,(name,next)=>{
      if(name!==storage||visible===next)return;
      visible=next;
      draw();
    });
    button.onclick=()=>{
      visible=!visible;
      draw();
      if(!actor)return;
      try{localStorage.setItem(storage,visible?"1":"0");}catch{}
      syncLineVisibility(storage,visible);
    };
    controls.append(button);
    draw();
    redraw.push(draw);
  }
  if(hasUnit)toggle("unit","단위",false);
  toggle("total","소계",true);
  return ()=>redraw.forEach(draw=>draw());
}

// Display the two sides of one immutable activity, not a new posting. The SQL
// ledger_activity view has already reversed ar, ap and cash for cancellations.
export function journalSides(r){
  const integer=n=>Number.isSafeInteger(n)||(typeof n==="string"&&/^-?\d+$/.test(n));
  const amounts=[r.gross,r.tax,r.credit_amount,r.ar,r.ap,r.cash];
  if(!amounts.every(integer)||![1,-1].includes(r.factor)||r.state!=="posted")return null;
  const [gross,tax,carry,ar,ap,cash]=amounts.map(BigInt);
  if(gross<=0n||tax<0n||tax>gross||carry<0n||carry>gross)return null;
  const {kind}=r,sign=BigInt(r.factor);
  const returned=kind==="sale_return"||kind==="purchase_return";
  if(carry&&(!returned||!["refund","carry"].includes(r.return_mode)))return null;
  const outstanding=gross-carry;
  const effects={
    sale:[gross,0n,0n],purchase:[0n,gross,0n],
    sale_return:[-outstanding,0n,0n],purchase_return:[0n,-outstanding,0n],
    receipt:[-gross,0n,gross],payment:[0n,-gross,-gross],
    income:[0n,0n,gross],expense:[0n,0n,-gross],
    sale_credit:[-gross,0n,0n],purchase_credit:[0n,-gross,0n],
    sale_refund:[0n,0n,-gross],purchase_refund:[0n,0n,gross]
  };
  if(!Object.hasOwn(effects,kind)||[ar,ap,cash].some((n,i)=>n!==effects[kind][i]*sign))return null;
  const debit=[],credit=[];
  function add(label,value,key="account:"+label){
    if(value>0n)debit.push({label,amount:value,key});
    if(value<0n)credit.push({label,amount:-value,key});
  }
  add("외상매출",ar);
  add("외상매입",-ap);
  add(r.book||"입출금 장부",cash,r.book_id&&r.book?"book:"+r.book_id:null);
  if(itemKinds.includes(kind)){
    const side=sign*(kind==="purchase"||kind==="sale_return"?1n:-1n);
    add(kinds[kind]+" 공급가액",side*(gross-tax));
    add(kinds[kind]+" 세액",side*tax);
    if(carry)add(r.return_mode==="refund"?"반품 환불 대기":"반품 이월",-side*carry);
  }else if(["sale_credit","purchase_credit","sale_refund","purchase_refund"].includes(kind)){
    add(kind.endsWith("_refund")?"반품 환불 대기":"반품 이월",kind.startsWith("sale")?sign*gross:-sign*gross);
  }else if(kind==="income"||kind==="expense"){
    add(accounts[kind],-cash);
  }
  if([debit,credit].some(side=>side.reduce((sum,line)=>sum+line.amount,0n)!==gross))return null;
  return {debit,credit,total:gross};
}

function splitRow(r,sides,entries){
  const trade=journalRow(r,entries);
  if(r.party_code)trade[1]+=" · "+r.party_code;
  const cells=lines=>[lines.map(l=>l.label).join("\n"),lines.map(l=>fmt(l.amount)).join("\n")];
  return [...trade.slice(0,3),r.memo,...(sides?[...cells(sides.debit),...cells(sides.credit)]:["대조 필요","","",""]),r.reference];
}

// A partial return or reversal keeps its own amounts. A linked voucher is a reference only.
function journalDetail(sides){
  if(!sides)return '<p role="alert">대조 필요 · 금액과 장부 증감이 일치하는지 원전표를 확인하세요.</p>';
  const side=(key,label)=>`<section data-side="${key}"><h3>${label}계정</h3>
    ${sides[key].map(line=>`<div><span>${esc(line.label)}</span><b>${amountHTML(line.amount)}</b></div>`).join("")}
    <div class="sideTotal"><span>${label} 합계</span><b>${amountHTML(sides.total,true)}</b></div></section>`;
  return `<div class="checkSides">${side("debit","차변")}${side("credit","대변")}</div>`;
}
// Resolve a single immutable activity for each comparison. A common reference
// or order number alone cannot identify an allocation, return or reversal.
export function journalLinks(r,entries,activity){
  const links=[];
  function compare(label,id,factor,valid){
    const matches=id?activity.filter(a=>a.id===id&&a.factor===factor):[];
    const row=matches.length===1?matches[0]:null;
    const sides=row&&journalSides(row);
    links.push(sides&&valid(row)?{label,row,sides}:{label});
  }
  if(r.factor===-1||r.reversal_id){
    compare(r.factor===-1?"취소 전 거래":"취소 거래",r.id,-r.factor,
      row=>row.kind===r.kind&&row.reference===r.reference&&row.party_id===r.party_id&&
        row.book_id===r.book_id&&row.sku_id===r.sku_id&&row.reversal_id===r.reversal_id&&
        row.gross===r.gross&&row.tax===r.tax&&row.credit_amount===r.credit_amount);
  }
  if(["receipt","payment","sale_credit","purchase_credit","sale_return","purchase_return"].includes(r.kind)){
    const target=tradeTarget(r,entries,activity);
    const label=r.kind.endsWith("_credit")?"차감 대상":
      r.kind==="receipt"||r.kind==="sale_return"?"원매출":"원매입";
    compare(label,target?.id,1,row=>row.reference===r.target&&
      (!r.kind.endsWith("_return")||(row.sku_id??null)===(r.sku_id??null)));
  }
  if(/^(sale|purchase)_(credit|refund)$/.test(r.kind)){
    const parent=returnSource(r,entries,activity);
    compare(r.kind.startsWith("sale_")?"원반입":"원반출",parent?.id,1,
      row=>row.credit_amount>0&&BigInt(row.credit_amount)>=BigInt(r.gross));
  }
  return links;
}

function journalCheckAmounts(r,sides){
  if(!sides)return "";
  const sign=BigInt(journalSign(r)),tax=BigInt(r.tax);
  const amounts=itemKinds.includes(r.kind)?
    `공급가액 ${amountHTML(sign*(sides.total-tax),true)}　세액 ${amountHTML(sign*tax,true)}　`:"";
  return `<div>${amounts}<strong>합계 ${amountHTML(sign*sides.total,true)}</strong></div>`+
    (r.sku_id?bookingAdjustment(r,true):"");
}

function journalComparison({label,row,sides}){
  if(!row)return `<p role="alert">${label} 대조 필요 · 연결 전표와 금액을 확인하세요.</p>`;
  const source=[orderDetail(row.originInfo),row.originInfo.charge].filter(Boolean).join(" · ");
  return `<details class="journalCompare"><summary>${label} · ${esc(row.reference)} · ${esc(row.effective_on)}${row.factor===1&&row.reversal_id?" (취소됨)":""}</summary>
    <div class="comparisonInfo">${esc(journalRow(row)[2])} · ${esc(row.party||row.book)}
      ${source?`<div>${esc(source)}</div>`:""}
      <div>적요　${esc(row.memo)||"—"}</div>
      ${journalCheckAmounts(row,sides)}
    </div>${journalDetail(sides)}</details>`;
}

function showJournalCheck(r,sides,readParty,info,links){
  if(document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog");
  modal.id="journalCheck";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-labelledby","journalCheckTitle");
  const source=r.target_id&&links.some(link=>!link.row)?"":
    [orderDetail(info),info.charge].filter(Boolean).join(" · ");
  const hasParty=r.party_id&&readParty;
  modal.innerHTML=`<h2 id="journalCheckTitle">분개 확인 · 미리보기</h2>
    <p>${esc(r.effective_on)}　${esc(journalRow(r)[2])}　${esc(r.reference)}</p>
    <div class="checkDetail">
      ${hasParty?"":`<div>장부　${esc(r.party||r.book)}</div>`}
      ${source?`<div>${esc(source)}</div>`:""}
      <div>적요　${esc(r.memo)||"—"}</div>
      ${journalCheckAmounts(r,sides)}
    </div>
    ${journalDetail(sides)}
    ${sides?links.map(journalComparison).join(""):""}
    <div class="buttons"><small>${sides&&links.length?"연결 전표는 비교용이며 합계에 포함되지 않습니다.":"선택한 거래의 장부 증감 기준입니다."}</small>
      <button class="primary" type="button" autofocus>확인</button></div>`;
  if(hasParty)modal.querySelector(".checkDetail").before(bookDescription(r,readParty));
  modal.querySelector("button").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
}

// Keep the ledger's posting order available. Date sorts use the immutable
// entry serial, never a customer-supplied reference, to break same-day ties.
export function orderDayRows(rows,order){
  if(order!=="asc"&&order!=="desc")return rows;
  return rows.slice().sort((a,b)=>{
    if(a.effective_on!==b.effective_on)
      return (a.effective_on<b.effective_on?-1:1)*(order==="desc"?-1:1);
    const left=BigInt(a.serial),right=BigInt(b.serial);
    return left===right?b.factor-a.factor:left<right?-1:1;
  });
}

export function journalPlanLabel(entry,factor,plan,write,free){
  if(!entry||!["sale","purchase"].includes(entry.kind)||entry.state!=="posted")return "";
  if(write&&factor===1&&!entry.reversal_id&&entry.remaining>0&&bookingReviewAmount(entry)===null)return "일정 이력";
  if(write&&factor===1&&!entry.reversal_id&&entry.remaining>0&&(free>0n||plan?.amount))
    return entry.kind==="sale"?"수금 약속":"지급 예정";
  return plan?"일정 이력":"";
}
const journalMismatch="전표와 확정·취소 내역이 일치하지 않아 거래내역을 표시할 수 없습니다.";

export function showJournalRetry(area,id,refresh){
  area.innerHTML='<div class="journalBar"><span role="alert">'+journalMismatch+'</span><button type="button">다시 조회</button></div>';
  const retry=area.querySelector("button");
  retry.id=id;
  retry.onclick=()=>refresh();
}

// Each posted entry contributes one activity and, if reversed, one cancellation.
// Never print or sum a partial journal when the two lists disagree.
export function journalEntryIndex({entries,activity}){
  if(!Array.isArray(entries)||!Array.isArray(activity))return null;
  const index=new Map(),posted=new Set(),reversed=new Set();
  for(const row of entries){
    if(!row?.id||index.has(row.id))return null;
    index.set(row.id,row);
    if(row.state!=="posted")continue;
    if(!Number.isSafeInteger(row.gross))return null;
    posted.add(row.id);
    if(row.reversal_id)reversed.add(row.id);
  }
  for(const row of activity){
    const expected=row?.factor===1?posted:row?.factor===-1?reversed:null;
    if(!expected?.delete(row.id))return null;
  }
  return posted.size||reversed.size?null:index;
}

export function daybook(db,v,navigate,refresh,copySelection,{recordedPriceBasis,receipt,statements,statementStatus,openArchive,readParty,history,openPlan,enterTrade,openMemos,reviewMoves,privateItem,journalCopyBook,checkBalance,compareStatements,sourceStock}={}){
  const area=$("daybook");
  const previousTop=ledgerSelectionTop($("dayList"));
  let previousChecks=journalChecks.get($("dayList"));
  const entries=journalEntryIndex(db.finance);
  if(!entries){
    area.onkeydown=null;
    return showJournalRetry(area,"dayReload",refresh);
  }
  const plans=new Map((db.finance.plans||[]).map(p=>[p.entry_id,p]));
  const available=new Map(openTrades(db.finance.entries,db.asOf.slice(0,10)).map(e=>[e.id,e.free]));
  const detailKey="erp.journal.detail."+db.actor;
  let detailOpen=true;
  try{detailOpen=localStorage.getItem(detailKey)!=="closed";}catch{}
  const journalToday=db.asOf.slice(0,10);
  if(v.period===undefined||(v.period==="0"&&(v.from!==journalToday||v.to!==journalToday)))setPeriod(v,"0",journalToday);
  const products=new Map(db.finance.products.map(r=>[r.id,r]));
  const currentSpecs=currentProductSpecs(db);
  const moves=new Map((db.fulfilment||[]).map(m=>[m.action_id,m]));
  const freight=dispatchFreightIndex(db.finance.entries);
  const returnReference=returnReferenceLookup(entries,db.finance.activity);
  const source=db.finance.activity.map(a=>{
    const row={...(freight.get(a.id)||entries.get(a.id)),...a};
    row.movementLine=journalMovementLine(row,moves);
    row.originInfo=slipOrigin(row,entries,freight);
    row.creditCharge=linkedCreditCharge(row,entries,freight,returnReference);
    return row;
  }).reverse();
  const returns=returnAllocations(entries);
  const grouped=voucherListRows(source);

  const tradeHeaders=["일자","장부명","구분","계정과목","적요","비고","입고입금액","출고출금액","전표번호"];
  const splitHeaders=["일자","장부명","구분","적요","차변계정","차변금액","대변계정","대변금액","전표번호"];
  function setSplit(split){
    if(!!v.split===split)return;
    const before=split?tradeHeaders:splitHeaders,after=split?splitHeaders:tradeHeaders;
    const filters={};
    for(const [index,value] of Object.entries(v.filters||{})){
      const column=after.indexOf(before[index]);
      if(column>=0)filters[column]=value;
    }
    v.filters=filters;
    v.split=split;
  }
  // Leaving the daybook clears its contents. A refresh within it keeps the selected view.
  if(!area.childElementCount)setSplit(false);
  const splits=new Map();
  const breakdown=r=>{
    if(!splits.has(r))splits.set(r,journalSides(r));
    return splits.get(r);
  };
  area.innerHTML=`<div class="journalBar"><strong><button id="dayPick" aria-haspopup="dialog" aria-keyshortcuts="F11" title="자료일자 찾기 (F11)"></button></strong>
    <input type="date" aria-label="시작일" id="dayFrom" value="${esc(v.from)}"><input type="date" aria-label="종료일" id="dayTo" value="${esc(v.to)}">
    <button id="dayAll">전체 기간</button><button id="dayToday">오늘</button><button id="dayReload">조회</button>
    <input type="search" id="daySearch" placeholder="거래·비고·주문행${currentSpecs.size?"·현재 규격":""} 검색 (/)" title="공백으로 구분하면 같은 행의 검색어를 함께 찾습니다. 품목 메모, 적용한 전용 별칭과 발주모아 주문번호·주문행 고유번호도 검색합니다." aria-label="거래 검색" aria-keyshortcuts="/" value="${esc(v.query)}">
    <button type="button" id="dayFindBook" aria-haspopup="dialog" aria-keyshortcuts="F12" title="거래처·입출금 장부 통합 찾기 (F12)">장부 찾기</button>
    <select id="dayOrder" aria-label="입출내역 정렬" title="일자 정렬 시 같은 날은 전표 등록순"><option value="">기본 정렬</option><option value="asc">일자 ↑</option><option value="desc">일자 ↓</option></select>
    ${db.permissions.includes("erp_finance_write")?`<div id="dayEntry" role="group" aria-label="거래 입력">
      <button type="button" data-kind="expense">출금</button>
      <button type="button" data-kind="income"${tradeAttribute("income")}>입금</button>
      <button type="button" data-kind="purchase">매입</button>
      <button type="button" data-kind="sale"${tradeAttribute("sale")}>매출</button>
      <button type="button" data-kind="sale_return"${tradeAttribute("sale_return")}>반입</button>
      <button type="button" data-kind="purchase_return">반출</button>
    </div>${db.finance.books.length===0?'<button type="button" id="dayFirstBook" aria-haspopup="dialog">입출금 장부 등록</button>':""}
    ${db.finance.books.length?`<button type="button" id="daySaleReceipt" aria-haspopup="dialog" title="미결 매출 전표를 선택해 입금 기록">매출 수금</button>
    <button type="button" id="dayPayment" aria-haspopup="dialog" title="미결 매입 전표를 선택해 출금 기록">매입 지급</button>`:""}
    <button type="button" id="dayQuickTrade" aria-haspopup="dialog" aria-keyshortcuts="F9">빠른전표입력 (F9)</button>`:""}
    ${reviewMoves?`<button type="button" id="dayLoadMoves" aria-haspopup="dialog" title="조회 기간에 출고·회수한 자료와 기존 전표 확인">${db.permissions.includes("erp_finance_write")?"출고·회수 불러오기":"출고·회수 대조"}</button>`:""}
    <button data-slip-find>전표 검색</button>${route("폐기 초안 조회","ledger","discarded")}
    <button id="dayMemos" aria-haspopup="dialog">거래 메모</button><button data-book-favorites>장부 즐겨찾기</button><button id="dayLines" aria-controls="dayList"></button><button id="dayMode" aria-controls="dayList">분개보기</button><button id="dayStatus">입출현황</button><button id="dayReport">일일 보고</button>
    <button id="dayCompare" title="전체 매출처 · 거래명세서 대조 (Ctrl+Alt+Z)" aria-haspopup="dialog" aria-keyshortcuts="Control+Alt+Z">명세서 대조</button>
    <button id="dayChart" title="전체 확정 전표 집계 (Ctrl+G)" aria-keyshortcuts="Control+G">매입 매출 집계</button>
    <button id="cashPeriod">기간별 출납보고</button><button id="dayPrint">인쇄</button>
    <button id="dayArrange" aria-keyshortcuts="Control+Backspace" disabled>일자별 출력순서</button>
    ${db.permissions.includes("erp_finance_write")?'<button id="dayStatement" disabled>거래명세서</button><button id="dayCopy" disabled>선택 복사</button>':""}</div>
    <div id="dayList" aria-keyshortcuts="F2"></div><div id="daySum"></div><div id="dayItems"></div>`;
  const list=$("dayList");
  $("dayFindBook").onclick=()=>{
    if(document.querySelector("dialog[open]"))return;
    const current=rows.find(r=>r.id===v.id&&r.factor===v.factor);
    findAcrossBooks(db,navigate,"",true,current);
    const picker=$("bookPicker");
    if(!picker?.open||!current)return;
    const shortcuts=document.createElement("div");
    shortcuts.className="buttons";
    for(const [id,label] of [["sourceEntry",current.party_id?"거래처원장":"입출금 장부"],["dayCashEntry","입출금 장부"]]){
      const source=$(id);
      if(!source||source.disabled||source.hidden)continue;
      const button=document.createElement("button");
      button.type="button";
      button.dataset.selectedEntry=id;
      button.textContent=label+" · 선택 전표 "+voucherNumber(current);
      button.onclick=()=>{
        if(!source.isConnected||v.id!==current.id||v.factor!==current.factor)return;
        picker.close();
        source.click();
      };
      shortcuts.append(button);
    }
    if(shortcuts.childElementCount)picker.querySelector(".pickerFields").after(shortcuts);
  };
  bindDiscardedLookup(area);
  $("dayMemos").onclick=()=>{
    if(!validJournalPeriod())return;
    const current=rows.find(r=>r.id===v.id&&r.factor===v.factor);
    prepareTradeView();
    openMemos(current);
  };
  function validJournalPeriod(){
    const from=$("dayFrom"),to=$("dayTo");
    const error=slipPeriodError(from,to);
    if(!error)return true;
    const input=error.field==="from"?from:to;
    input.setCustomValidity(error.message);
    input.reportValidity();
    input.setCustomValidity("");
    return false;
  }
  $("dayCompare").onclick=()=>validJournalPeriod()&&compareStatements(db,{from:$("dayFrom").value,to:$("dayTo").value});
  if($("dayLoadMoves"))$("dayLoadMoves").onclick=()=>{
    if(!validJournalPeriod())return;
    if(db.permissions.includes("erp_finance_write"))prepareTradeView();
    reviewMoves();
  };
  function switchJournalView(split){
    setSplit(split);
    redisplaySelection();
  }
  function prepareTradeView(){
    // Regrouping can change the visible row. Keep the original line for the editor.
    if(v.split){
      const opener=document.activeElement;
      switchJournalView(false);
      // The editor restores focus to the active element on close. Row menus and
      // detail actions lose their opener when the trade list is rebuilt.
      if(!opener?.isConnected){
        const target=list.querySelector("tr.selected")||$("daySearch");
        target.focus({preventScroll:true});
      }
    }
  }
  function startTrade(kind,entryId){
    // An invalid filter must not silently fall back to today's entry date.
    if(kind!=="book"&&!validJournalPeriod())return false;
    prepareTradeView();
    enterTrade(kind,entryId);
    return true;
  }
  if($("dayEntry")){
    const firstBook=$("dayFirstBook");
    if(firstBook)firstBook.onclick=()=>startTrade("book");
    if($("daySaleReceipt"))$("daySaleReceipt").onclick=()=>startTrade("receipt");
    if($("dayPayment"))$("dayPayment").onclick=()=>startTrade("payment");
    $("dayQuickTrade").onclick=()=>startTrade("quickTrade");
    bindTradeNumbers($("dayEntry").querySelectorAll("button[data-kind]"));
    $("dayEntry").onclick=e=>{
      const button=e.target.closest("button[data-kind]");
      if(!button)return;
      if(!startTrade(button.dataset.kind))return;
      if(firstBook&&["income","expense"].includes(button.dataset.kind))firstBook.focus();
    };
  }
  function syncPeriodLabel(){
    const label=["오늘 거래내역","일일 거래내역","기간 거래내역"][v.period];
    $("dayPick").textContent=label+" ▾";
    for(const button of $("tree").querySelectorAll('[data-route="journal"][data-task="date"]')){
      const current=button.dataset.value===v.period;
      button.classList.toggle("active",current);
      if(current)button.title="목록에서 F5 후 Tab으로 장부 검색 · F2 또는 Insert 선택 행으로 이동";
      else button.removeAttribute("title");
    }
  }
  syncPeriodLabel();
  $("dayOrder").value=v.order||"";
  $("dayOrder").onchange=e=>{v.order=e.target.value;redisplaySelection();};
  let checked=new Set(),reviewChecks=false,pendingChecks=null;
  function syncArrange(){
    const current=rows.find(r=>r.id===v.id&&r.factor===v.factor);
    const button=$("dayArrange");
    if(reviewChecks){
      button.disabled=true;
      button.title="체크한 전표를 다시 확인하세요.";
      button.textContent="일자별 출력순서";
      return;
    }
    const count=dayPrintScope(rows,current,checked).length;
    button.disabled=count<2;
    button.title=(current?current.effective_on+" · ":"")+(checked.size?"체크한 전표 ":"조회 전표 ")+count+"건 · 같은 날 2건 이상 (Ctrl+Backspace)";
    button.textContent="일자별 출력순서 ("+count+")";
    if(rows.length!==listRows.length)button.title+=" · 출력은 품목별 상세 기준";
  }
  function syncItemChecks(){
    for(const input of $("dayItems").querySelectorAll("[data-check-item]")){
      input.checked=checked.has(input.dataset.checkItem);
    }
  }
  const syncChecks=()=>{
    if(!reviewChecks)pendingChecks=null;
    const saved=pendingChecks?journalCheckSnapshot(source,pendingChecks.selection):journalCheckSnapshot(rows,checked);
    journalChecks.set(list,{scope:journalCheckScope(v),saved,reviewChecks:reviewChecks&&!pendingChecks});
    syncItemChecks();
    const boxes=list.querySelectorAll("[data-print-day]");
    const master=list.querySelector("[data-check-page]");
    let count=0;
    for(const el of boxes){
      const lines=rowLines(listRows[Number(el.dataset.printDay)]);
      const n=lines.filter(e=>checked.has(slipKey(e))).length;
      el.checked=n===lines.length;
      el.indeterminate=n>0&&!el.checked;
      count+=n;
    }
    master.checked=!!count&&count===rows.length;
    master.indeterminate=count>0&&count<rows.length;
    master.disabled=!rows.length;
    $("dayPrint").disabled=reviewChecks||!rows.length;
    const label=(rows.length!==listRows.length?"상세 ":"")+count;
    $("dayPrint").textContent=(v.split?"거래 ":"")+(count?"선택 인쇄 ("+label+")":"인쇄");
    const summary=$("daySum");
    summary.querySelector("[data-selected-totals]")?.remove();
    summary.querySelector("[data-check-review]")?.remove();
    if(reviewChecks||count){
      const line=document.createElement("div"),reset=document.createElement("button");
      reset.type="button";
      reset.dataset.clearChecks="";
      reset.textContent=reviewChecks?"선택 초기화":"전체 체크 해제";
      reset.onclick=()=>{
        reviewChecks=false;
        checked.clear();
        syncChecks();
        (list.querySelector("tr.selected")||$("daySearch")).focus({preventScroll:true});
      };
      if(reviewChecks){
        line.dataset.checkReview="";
        line.setAttribute("role","alert");
        line.textContent=pendingChecks?
          "체크한 "+fmt(pendingChecks.selection.size)+"행 중 "+fmt(pendingChecks.missing)+"행이 숨겨졌습니다. 이전 보기나 검색 조건으로 돌아가거나 새로 체크하세요.":
          "체크한 전표가 변경되거나 조회에서 빠졌습니다. 다시 체크하거나 선택을 초기화하세요.";
        summary.prepend(line);
      }else{
        line.dataset.selectedTotals="";
        line.setAttribute("role","status");
        const selected=rows.filter(r=>checked.has(slipKey(r)));
        line.innerHTML="선택 "+fmt(count)+"행"+(v.split?"":" 합계 · "+journalTotals(selected,false,true,entries));
        const closing=document.createElement("span");
        closing.dataset.selectedClosing="";
        closing.textContent="　정산 기준 · "+journalClosingSummary(db.finance.closedPeriods,selected);
        closing.title="거래일·취소일 기준입니다. 관리자 확인 또는 수정 가능 여부와 별개입니다.";
        line.append(closing);
        summary.append(line);
      }
      line.append(" ",reset);
    }
    syncArrange();
    if($("dayCopy")){
      $("dayStatement").disabled=reviewChecks||!rows.length;
      $("dayStatement").textContent=count?"선택 명세서 ("+label+")":"거래명세서";
      $("dayCopy").disabled=reviewChecks||!count;
      $("dayCopy").textContent=count?"선택 복사 ("+label+")":"선택 복사";
    }
  };
  let rows=[],listRows=[],currentList;
  const hits=new Map();
  const columns=r=>v.split?splitRow(r,breakdown(r),entries):journalRow(r,entries);
  const descriptionField=()=>$("dayItems")?.querySelector(".bookDescription select");
  area.onkeydown=e=>{
    if(!journalDescriptionKey(e)||e.target.closest("input,textarea,select,[contenteditable]"))return;
    const field=descriptionField();
    if(!field)return;
    e.preventDefault();
    chooseBookDescription(field);
  };
  function openRowMenu(anchor,point){
    if(document.querySelector("dialog[open]"))return;
    const tr=anchor.closest("tr[data-day]")||list.querySelector("tr.selected");
    if(!tr)return;
    const index=Number(tr.dataset.day);
    if(listRows[index]!==currentList)choose(index);
    const row=rowLines(currentList).find(e=>e.id===v.id&&e.factor===v.factor);
    if(!row)return;
    anchor.focus({preventScroll:true});
    const menu=document.createElement("dialog");
    menu.id="dayRowMenu";
    menu.setAttribute("aria-labelledby","dayRowTitle");
    menu.setAttribute("aria-describedby","dayRowInfo");
    const [date,book,kind]=journalRow(row,entries);
    menu.innerHTML=`<h2 id="dayRowTitle">${tradeLabel(row.kind,kind)} · ${esc(voucherNumber(row))}</h2>
      <div id="dayRowInfo">${esc(date)} · ${esc(book)}<br>${esc(row.memo)}${journalMenuAmounts(row,grouped)}</div>
      <div class="rowActions"></div>
      <div class="buttons"><button type="button" data-close>닫기</button></div>`;
    const actions=menu.querySelector(".rowActions");
    const add=(label,run,group=actions)=>{
      const button=document.createElement("button");
      button.type="button";
      button.textContent=label;
      button.onclick=()=>{
        menu.close();
        // A refresh can replace the list while the dialog is open.
        if(tr.isConnected&&v.id===row.id&&v.factor===row.factor)run();
      };
      group.append(button);
      return button;
    };
    // Reuse only actions enabled for this row. Batch buttons use a separate
    // checked set and must never apply to a right-clicked line by accident.
    for(const id of ["sourceEntry","dayCashEntry","dayPartyBalance","dayCashBalance","dayPartyDates","dayCashDates","dayTradeTarget","dayReturnSource","dayCounterpart","dayHistory","dayItemHistory","dayPlan","dayCopyCurrent","dayReturn","daySettle","dayReceipt","daySingle","daySettlementPrint","dayManualItems","dayCheckJournal","dayMode"]){
      const target=$(id);
      if(!target||target.disabled||target.hidden)continue;
      const action=add(target.textContent,()=>{
        target.click();
        if(id==="dayMode")list.querySelector("tr.selected")?.focus({preventScroll:true});
      });
      if(id==="dayItemHistory"){
        action.setAttribute("aria-keyshortcuts","F8");
        menu.onkeydown=e=>{
          if(e.key!=="F8"||!plainTradeKey(e))return;
          e.preventDefault();
          action.click();
        };
      }
    }
    const archive=statementStatus?.(row);
    if($("dayStatement")&&openArchive&&archive?.last){
      const subject=row.kind==="sale_return"?"원매출":row.voucher_ref?"선택 품목":"명세서";
      add(subject+" 최근 보관본 · "+archive.last.revision+"차",()=>openArchive(archive));
    }
    if($("dayStatement")&&statements&&row.factor===1&&!row.reversal_id&&["sale","sale_return"].includes(row.kind)){
      add(row.voucher_ref?"선택 품목 명세서":"거래명세서",()=>statements(db,[row]));
      const voucherRows=statementVoucherRows(source,row);
      if(voucherRows.length)add(row.kind==="sale_return"?"원매출 전표 전체 명세서 (매출일 기준)":"전표 전체 명세서",
        ()=>statements(db,voucherRows));
    }
    const description=descriptionField();
    if(description)add("장부 설명 표시",()=>chooseBookDescription(description));
    for(const source of $("dayItems").querySelectorAll("[data-slip-display] button[data-display]")){
      const toggle=add(source.textContent,()=>{if(source.isConnected)source.click();});
      toggle.dataset.detailDisplay=source.dataset.display;
      mirrorSlipDisplay(menu,source,toggle);
    }
    const buttons=area.querySelectorAll("#dayEntry button[data-kind]");
    if(buttons.length){
      const group=document.createElement("fieldset");
      group.innerHTML="<legend>새 거래 입력</legend>";
      for(const button of buttons){
        const key=button.dataset.kind;
        const choice=add(tradeNumber(key)+". "+button.textContent,()=>button.click(),group);
        choice.dataset.kind=key;
        choice.title=button.getAttribute("aria-description")||"";
        if(button.dataset.tradeTone)choice.dataset.tradeTone=button.dataset.tradeTone;
      }
      bindTradeNumbers(group.querySelectorAll("button"));
      actions.after(group);
    }
    menu.querySelector("[data-close]").onclick=()=>menu.close();
    menu.onclick=e=>{
      e.stopPropagation();
      if(e.target!==menu)return;
      const box=menu.getBoundingClientRect();
      if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)menu.close();
    };
    menu.onclose=()=>menu.remove();
    document.body.append(menu);
    menu.showModal();
    if(point&&matchMedia("(min-width:761px)").matches){
      menu.style.margin="0";
      menu.style.left=Math.max(6,Math.min(point.clientX,innerWidth-menu.offsetWidth-6))+"px";
      menu.style.top=Math.max(6,Math.min(point.clientY,innerHeight-menu.offsetHeight-6))+"px";
    }
  }
  const historyParties=new Map(db.parties.map(p=>[p.id,p]));
  const historyItem=line=>line?.party_id&&historyParties.has(line.party_id)&&isItemSlip(line)&&products.get(line.sku_id);
  function openItemHistory(line){
    const item=historyItem(line);
    if(!item)return;
    const voucherParty=historyParties.get(line.party_id);
    slipSearch(db,null,item.code,null,null,{fromVoucher:true,fromJournal:true,returnEntry:historyOriginalId(line,entries),voucherParty,
      recordedBasis:line.factor===1?recordedPriceBasis?.(entries,line):undefined,side:line.kind.split("_")[0]},item);
  }
  function choose(i,id){
    currentList=listRows[i];
    const lines=rowLines(currentList);
    const r=journalListLine(currentList,id||hits.get(currentList)||v.id),product=products.get(r?.sku_id);
    v.id=r?.id;v.factor=r?.factor;
    syncArrange();
    list.querySelectorAll("[data-day]").forEach(el=>el.classList.toggle("selected",Number(el.dataset.day)===i));
    const showReceipt=r&&receipt?.(db,r,entries);
    const entry=entries.get(r?.id);
    const planLabel=openPlan&&entry&&journalPlanLabel(entry,r.factor,plans.get(entry.id),
      db.permissions.includes("erp_finance_write"),available.get(entry.id));
    const register=r&&!v.split&&privateItem?.(r);
    const copyCurrent=enterTrade&&db.permissions.includes("erp_finance_write")&&r?.factor===1&&journalCopyBook?.(r);
    const manual=manualPrintRows(source,r);
    const allocations=settlementPrintRows(currentList,r);
    const bothBooks=r?.party_id&&r.book_id;
    const target=tradeTarget(r,entries,source);
    const origin=returnSource(r,entries,source);
    const counterpart=journalCounterpart(listRows,r);
    const voucher=voucherDetails(db.finance.entries,r);
    const editable=enterTrade&&db.permissions.includes("erp_finance_write")&&r?.factor===1&&
      voucher&&voucher.lines.every(e=>e.state==="posted"&&!e.reversal_id&&!e.movement_id&&!e.balju_line&&!e.balju_link);
    const singlePlan=enterTrade&&db.permissions.includes("erp_finance_write")&&r?.factor===1&&plannedTrade(r);
    const canSettle=singlePlan||editable&&voucher.remaining>0n;
    const returnKind=enterTrade&&db.permissions.includes("erp_finance_write")&&r?.factor===1&&
      selectedReturn(db.finance.entries,r,voucher);
    const sign=r?.factor===-1?-1n:1n;
    const noteHit=journalNoteHit(r,v.query,r&&v.query?journalSearchFields(r,products,currentSpecs,columns):[]);
    const allocationStock=r?.settlement_group&&sourceStock?.(entries.get(r.target_id),r);
    const info=r?.originInfo||slipOrigin(r,entries,freight),detail=r?.creditCharge||orderDetail(info);
    const archive=statementStatus?.(r);
    const closingNote=journalClosingNote(db.finance.closedPeriods,r);
    const adjustment=r?.sku_id?bookingAdjustment(r,true):"";
    $("dayItems").innerHTML=`<table>${slipLineTable(r,product,voucher,products,{detailDb:db,returns,charge:chargeCreditIssue(r,entries)?"원전표 확인 필요":info.charge})}</table>
      ${closingNote?`<div class="dayNoteHit" data-day-closing data-internal-note>${esc(closingNote)}</div>`:""}
      ${detail?`<div class="dayNoteHit" data-order-detail data-internal-note>${esc(detail)}</div>`:""}
      ${adjustment?`<div class="dayNoteHit" data-internal-note>${adjustment}</div>`:""}
      ${returnProgress(r,returns.get(r?.id),product?.unit,entries)}
      ${allocationStock?`<div class="dayNoteHit" data-allocation-stock>배정 원전표 창고·수량 · ${esc(allocationStock)}</div>`:""}
      ${r?.reversed_on&&r.reason?`<div class="dayNoteHit">${esc(r.reversed_on)} · 취소 사유 · ${esc(r.reason)}</div>`:""}
      ${r?.movementLine?`<div class="dayNoteHit">${r.kind==="sale"?"출고":"회수"} · 물류행 ${esc(r.movementLine)}</div>`:""}
      ${noteHit?`<div class="dayNoteHit" data-internal-note>내부용 · ${esc(noteHit)}</div>`:""}
      <div class="lineTotal">${r?esc(voucherNumber(r))+"　"+tradeLabel(r.kind,journalKindLabel(r,entries))+(r.factor<0?" · 취소행":r.reversed_on?" · 취소된 원전표":"")+"　":" "}
      ${voucher?"선택 품목 "+esc(product?.code)+" · 전표 합계 "+amountHTML(sign*voucher.gross,true):""}${archive?`<span data-internal-note data-statement-status title="매출 한 행의 최신 보관본 기준 · 합산 명세서와 발송 여부 제외">개별 명세서 · ${esc(archive.label)}</span>`:""}<span data-slip-display></span>
      ${currentList?.displayLines&&r.settlement_group?`결제 합계 ${amountHTML(sign*BigInt(currentList.gross),true)}
        <select id="dayAllocation" aria-label="품목별 결제 내역">${lines.map(e=>`<option value="${esc(e.id)}" ${e.id===r.id?"selected":""}>${esc(allocationLabel(e,entries,products))}</option>`).join("")}</select>`:""}
      ${r?.party_id?`<button data-party-info="${esc(r.party_id)}">거래처 정보</button>`:""}
      ${r?'<button type="button" id="dayMenu" aria-haspopup="dialog" title="목록에서 마우스 오른쪽 버튼 또는 Shift+F10">전표 메뉴</button>':""}
      ${register?'<button type="button" data-private-slip aria-haspopup="dialog">전용품목 등록</button>':""}
      ${copyCurrent?`<button type="button" id="dayCopyCurrent" aria-haspopup="dialog" title="현재 행만 새 번호로 불러와 수정 후 초안 저장">${voucher?"선택 품목 복사":"거래 복사"}</button>`:""}
      ${canSettle?`<button id="daySettle">전표 전체 ${r.kind==="sale"?"수금":"지급"} ${fmt(singlePlan?r.remaining:voucher.remaining)}원</button>`:""}
      ${returnKind?`<button id="dayReturn">${r.cost_type?returnCharge(r)+" 감액":"선택 "+(voucher?"품목":"전표")+" "+(r.kind==="sale"?"반입":"반출")}</button>`:""}
      ${showReceipt?'<button id="dayReceipt">'+(r.settlement_group?"전표 전체 입금표":"입금표")+'</button>':""}
      ${r?'<button id="dayCheckJournal" aria-haspopup="dialog" aria-keyshortcuts="F6" title="선택 전표 분개 확인 (F6)">분개 확인</button>':""}
      ${planLabel?`<button id="dayPlan" aria-haspopup="dialog">${voucher?"선택 품목 ":""}${planLabel}</button>`:""}
      ${r&&history?'<button id="dayHistory">전표 이력</button>':""}
      ${historyItem(r)?'<button id="dayItemHistory" aria-keyshortcuts="F8" aria-haspopup="dialog">품목 거래내역 (F8)</button>':""}
      ${r?'<button id="daySingle">'+(voucher?"선택 품목 출력":currentList.displayLines?"선택 배정 출력":"해당전표 출력")+'</button>':""}
      ${allocations.length?'<button id="daySettlementPrint">결제 전체 출력 ('+allocations.length+'건)</button>':""}
      ${manual.length?'<button id="dayManualItems">'+(voucher?"전표 전체 출력":"함께 입력한 품목 "+manual.length+"건")+'</button>':""}
      ${r?`<button id="sourceEntry">${bothBooks||target?"거래처원장":"원전표 보기"}</button>`:""}
      ${r?.party_id?'<button type="button" id="dayPartyDates" aria-haspopup="dialog">거래처 거래일</button>':""}
      ${r?.book_id?'<button type="button" id="dayCashDates" aria-haspopup="dialog">입출금 장부 거래일</button>':""}
      ${checkBalance&&r?.party_id?'<button type="button" id="dayPartyBalance" aria-haspopup="dialog">거래처 잔액 계산</button>':""}
      ${checkBalance&&r?.book_id?'<button type="button" id="dayCashBalance" aria-haspopup="dialog">입출금 잔액 계산</button>':""}
      ${bothBooks?`<button type="button" id="dayCashEntry" title="${esc(r.book||"입출금 장부")}에서 선택 전표 보기">입출금 장부</button>`:""}
      ${counterpart>=0?`<button type="button" id="dayCounterpart">${r.factor<0?"취소된 원전표 보기":"취소행 보기"}</button>`:""}
      ${origin?`<button type="button" id="dayReturnSource">${esc(origin.label)}</button>`:""}
      ${target?`<button type="button" id="dayTradeTarget">${esc(target.label)}</button>`:""}</div>`;
    if(v.split&&r){
      const detail=document.createElement("details");
      detail.id="dayJournalDetail";
      detail.open=detailOpen;
      detail.innerHTML=`<summary>분개 상세 · ${esc(r.reference)}</summary>${journalDetail(breakdown(r))}`;
      detail.ontoggle=()=>{
        if(!detail.isConnected||detailOpen===detail.open)return;
        detailOpen=detail.open;
        try{localStorage.setItem(detailKey,detailOpen?"open":"closed");}catch{}
      };
      $("dayItems").prepend(detail);
      $("dayItems").scrollTop=0;
    }
    bindSlipDisplay($("dayItems"),db.actor,r,product,voucher,id=>{
      const at=listRows.findIndex(e=>rowContains(e,id,r.factor));
      if(at<0)return navigate("ledger","entry",id,r.factor);
      choose(at,id);
      list.querySelector("tr.selected")?.scrollIntoView({block:"nearest"});
    },products);
    if($("dayAllocation"))$("dayAllocation").onchange=e=>{
      choose(i,e.target.value);
      $("dayAllocation")?.focus({preventScroll:true});
    };
    $("dayPick").title="자료일자 찾기 (F11)"+(r?.party_id?" · 오른쪽 클릭으로 선택 전표 거래처 정보":"");
    if(r?.party_id&&readParty){
      $("dayItems").prepend(bookDescription(r,readParty));
      const field=descriptionField();
      field.title="장부 설명 표시 (Ctrl+Alt+D)";
      field.setAttribute("aria-keyshortcuts","Control+Alt+D");
    }
    if(r)$("dayCheckJournal").onclick=()=>{
      const sides=breakdown(r);
      showJournalCheck(r,sides,readParty,info,sides?journalLinks(r,entries,source):[]);
    };
    if(r)$("dayMenu").onclick=e=>openRowMenu(e.currentTarget);
    if(planLabel)$("dayPlan").onclick=()=>{
      prepareTradeView();
      openPlan(entry);
    };
    if(r&&history)$("dayHistory").onclick=()=>history(r.id);
    if($("dayItemHistory"))$("dayItemHistory").onclick=()=>openItemHistory(r);
    for(const detail of $("dayItems").querySelectorAll("table tbody tr")){
      if(!r)continue;
      const id=detail.dataset.lineId||r.id;
      const at=id===r.id?i:listRows.findIndex(entry=>rowContains(entry,id,r.factor));
      // A filtered-out sibling cannot borrow the selected voucher's actions.
      if(voucher&&detail.dataset.lineId){
        const line=voucher.lines.find(e=>e.id===id);
        const input=document.createElement("input");
        input.type="checkbox";
        input.dataset.checkItem=slipKey({id,factor:r.factor});
        input.disabled=at<0;
        input.checked=checked.has(input.dataset.checkItem);
        input.title=at<0?"현재 조회에서 제외된 품목":line.reference+" · "+line.voucher_line+"번 품목 체크";
        input.setAttribute("aria-label",input.title);
        input.onclick=e=>e.stopPropagation();
        input.onchange=()=>{
          reviewChecks=false;
          if(input.checked)checked.add(input.dataset.checkItem);
          else checked.delete(input.dataset.checkItem);
          syncChecks();
        };
        detail.cells[0].prepend(input);
        if(at<0)markOutsideLine(detail,"거래처원장 열기");
        // Keyboard focus can move independently from the current line.
        // Consume F6 even for an excluded sibling so the list cannot open
        // the journal of a different item.
        detail.addEventListener("keydown",e=>{
          if(e.key!=="F6"||!plainTradeKey(e,true))return;
          e.preventDefault();
          if(e.repeat||at<0||!detail.isConnected||document.querySelector("dialog[open]")||
              !rowContains(listRows[at],id,r.factor))return;
          if(id!==r.id){
            choose(at,id);
            const current=$("dayItems").querySelector("tr.voucherCurrent");
            (e.target===input?current?.querySelector("[data-check-item]"):current)?.focus({preventScroll:true});
          }
          if(v.id===id&&v.factor===r.factor)$("dayCheckJournal")?.click();
        });
      }
      if(at<0)continue;
      detail.tabIndex=0;
      const hasHistory=historyItem(id===r.id?r:voucher?.lines.find(line=>line.id===id));
      detail.setAttribute("aria-keyshortcuts","Shift+F10 F6"+(hasHistory?" F8":""));
      detail.title="전표 메뉴 · 오른쪽 클릭 또는 Shift+F10 · 분개 확인 F6"+(hasHistory?" · 품목 거래내역 F8":"");
      function openDetailMenu(point){
        if(!detail.isConnected||!rowContains(listRows[at],id,r.factor))return;
        if(id!==r.id)choose(at,id);
        if(v.id===id&&v.factor===r.factor&&$("dayMenu"))openRowMenu($("dayMenu"),point);
      }
      detail.oncontextmenu=e=>{
        if(e.defaultPrevented||e.shiftKey||e.ctrlKey||e.altKey||e.metaKey||!window.getSelection()?.isCollapsed)return;
        e.preventDefault();
        openDetailMenu(e);
      };
      detail.addEventListener("keydown",e=>{
        if(!journalMenuKey(e))return;
        e.preventDefault();
        openDetailMenu();
      });
    }
    $("dayItems").onkeydown=e=>{
      if(e.key!=="F8"||!plainTradeKey(e)||e.target.closest("input:not([data-check-item]),select,textarea,[contenteditable]"))return;
      const id=e.target.closest("tr[data-line-id]")?.dataset.lineId;
      const line=journalHistoryLine(rows,r,voucher,id);
      if(!historyItem(line))return;
      e.preventDefault();
      openItemHistory(line);
    };
    if(r)$("daySingle").onclick=()=>journalPrint(db,[r],r,{from:r.effective_on,to:r.effective_on,currentOnly:true});
    if(allocations.length)$("daySettlementPrint").onclick=()=>journalPrint(db,allocations,r,
      {from:r.effective_on,to:r.effective_on,settlement:true});
    if(manual.length)$("dayManualItems").onclick=()=>journalPrint(db,manual,r,
      {from:r.trade_date,to:r.trade_date,manual:true});
    if(canSettle)$("daySettle").onclick=()=>startTrade("voucherSettle",r.id);
    if(returnKind)$("dayReturn").onclick=()=>startTrade(returnKind,r.id);
    if(showReceipt)$("dayReceipt").onclick=showReceipt;
    if(register)$("dayItems").querySelector("[data-private-slip]").onclick=register;
    if(copyCurrent)$("dayCopyCurrent").onclick=()=>startTrade("copySlip",r.id);
    const openLedgerRow=(tab,id,factor)=>{
      // An explicitly selected item or allocation can differ from the search hit.
      if(currentList?.displayLines)
        v.returnJournalLine={id:r.id,factor:r.factor,query:v.query};
      navigate(tab,"entry",id,factor);
      const active=$("finList")?.querySelector(matchMedia("(max-width:760px)").matches?".cards .active":"tr.selected");
      active?.focus({preventScroll:true});
    };
    if(r)$("sourceEntry").onclick=()=>openLedgerRow(r.party_id?"ledger":"cash",r.id,r.factor);
    if(r?.party_id)$("dayPartyDates").onclick=()=>bookDates("party_id",r.party_id,[r.party||"거래처",r.party_code].filter(Boolean).join(" · "));
    if(r?.book_id)$("dayCashDates").onclick=()=>bookDates("book_id",r.book_id,r.book||"입출금 장부");
    if(checkBalance&&r?.party_id)$("dayPartyBalance").onclick=()=>checkBalance(false,r.party_id);
    if(checkBalance&&r?.book_id)$("dayCashBalance").onclick=()=>checkBalance(true,r.book_id);
    if(bothBooks)$("dayCashEntry").onclick=()=>openLedgerRow("cash",r.id,r.factor);
    if(target)$("dayTradeTarget").onclick=()=>openLedgerRow("ledger",target.id,1);
    if(counterpart>=0)$("dayCounterpart").onclick=()=>{
      choose(counterpart,r.id);
      const tr=list.querySelector("tr.selected");
      tr?.focus({preventScroll:true});
      tr?.scrollIntoView({block:"nearest",inline:"nearest"});
    };
    if(origin)$("dayReturnSource").onclick=()=>openLedgerRow("ledger",origin.id,1);
  }
  function redisplaySelection(){
    display(false,ledgerSelectionTop(list)??0);
  }
  let invalidPeriodSelection=null;
  function display(searchChanged=false,anchor){
    if(searchChanged)invalidPeriodSelection=null;
    const q=v.query.trim();
    const exactFilter=slipSearchTokens(q).some(exactDayToken);
    const headers=v.split?splitHeaders:tradeHeaders;
    const matchLine=journalLineMatcher(q,products,currentSpecs,columns,db.finance.books,returnReference,statementStatus);
    list.classList.toggle("splitDay",!!v.split);
    $("dayMode").textContent=v.split?"거래보기":"분개보기";
    const compact=!v.split&&!v.itemView;
    $("dayLines").hidden=v.split||grouped.length===source.length;
    $("dayLines").textContent=compact?"상세행 보기":"전표별 보기";
    hits.clear();
    listRows=orderDayRows((compact?grouped:source).filter(r=>{
      if((v.from&&r.effective_on<v.from)||(v.to&&r.effective_on>v.to))return false;
      const visible=columns(r),cells=r.displayLines?[...visible]:visible;
      if(r.displayLines){
        cells[4]+=" "+r.displayLines.map(e=>e.memo).join(" ");
        cells[8]+=" "+r.displayLines.map(e=>e.reference).join(" ");
      }
      if(!matchesColumns(cells,v.filters))return false;
      if(!q)return true;
      const hit=matchingSlipLine(r,v.id,matchLine);
      if(hit)hits.set(r,hit.id);
      return !!hit||!exactFilter&&visible.some(s=>String(s||"").toLowerCase().includes(q.toLowerCase()));
    }),v.order);
    rows=listRows.flatMap(rowLines);
    const sum=i=>fmt(rows.reduce((n,r)=>n+BigInt(journalRow(r)[i].replaceAll(",","")||0),0n));
    const cellClass=j=>j===(v.split?5:6)?"num incoming":j===7?"num outgoing":"";
    list.innerHTML=`<table><thead><tr>${headers.map((h,i)=>"<th>"+(i?"":'<input type="checkbox" data-check-page aria-label="조회 전표 전체 선택">')+h+"</th>").join("")}</tr>${columnRow(headers,v.filters)}</thead><tbody>`+
      listRows.map((r,i)=>`<tr tabindex="0" data-day="${i}" aria-keyshortcuts="Enter Escape Shift+F10 ContextMenu">`+columns(r).map((s,j)=>{
        const check=j?"":`<input type="checkbox" data-print-day="${i}" aria-label="${esc(r.reference)} ${r.factor===-1?"취소 ":""}전표 선택"><button type="button" data-row-menu aria-haspopup="dialog" aria-label="${esc(r.reference)} ${r.factor===-1?"취소 ":""}전표 메뉴"></button>`;
        const numeric=cellClass(j);
        const content=numeric?String(s).split("\n").map(value=>amountHTML(value)||esc(value)).join("\n"):
          j===(v.split?3:4)?slipMemoCell(listMemo(r),s):esc(s);
        return `<td class="${numeric}"${j===2?tradeAttribute(r.kind):""}>${check}${content}</td>`;
      }).join("")+"</tr>").join("")+
      "</tbody></table>"+(rows.length?"":'<div class="empty">'+(v.from>v.to&&v.to?"조회 기간을 확인하세요.":"해당 조건의 확정 거래가 없습니다. 전체 기간을 선택해 보세요.")+"</div>");
    if(v.split){
      const pending=rows.filter(r=>!breakdown(r)).length;
      const total=fmt(rows.reduce((n,r)=>n+(breakdown(r)?.total??0n),0n));
      $("daySum").innerHTML=`분개 미리보기 · ${rows.length}건　차변 ${amountHTML(total)}　대변 ${amountHTML(total)}　· 취소분 역분개 포함`+
        (pending?`　· 대조 필요 ${pending}건 합계 제외`:"");
    }else $("daySum").innerHTML=`${listRows.length}건${listRows.length!==rows.length?" · 상세 "+rows.length+"행":""}　 입고입금액　${amountHTML(sum(6))}　 출고출금액　${amountHTML(sum(7))}　 ·　거래·결제 합산, 통장 잔액과 구분`;
    if(!v.split){
      for(const html of journalReturnLines(rows,products,true,entries)){
        const line=document.createElement("div");
        line.dataset.dayReturnTotal="";
        line.innerHTML=html;
        $("daySum").append(line);
      }
    }
    if(compact&&exactFilter&&rows.length>listRows.length){
      const matched=rows.filter(matchLine);
      if(matched.length&&matched.length<rows.length){
        const select=document.createElement("button");
        select.type="button";
        select.id="daySelectMatches";
        select.textContent="검색 일치 "+matched.length+"행만 선택";
        select.title="기존 체크를 바꾸고 일치한 상세행만 선택합니다. 합계는 전표 전체 기준입니다.";
        select.onclick=()=>{
          reviewChecks=false;
          checked.clear();
          for(const r of matched)checked.add(slipKey(r));
          syncChecks();
        };
        $("daySum").prepend(select,"　전표 전체 ");
      }
    }
    if(previousChecks?.scope===journalCheckScope(v)){
      // Revalidate hidden rows against the complete refreshed activity set.
      const restored=restoreJournalChecks(source,previousChecks.saved);
      reviewChecks=previousChecks.reviewChecks||!restored;
      checked=restored??new Set();
    }
    previousChecks=null;
    if(pendingChecks||checked.size){
      ({checked,pending:pendingChecks}=journalCheckVisibility(rows,pendingChecks?.selection??checked));
      reviewChecks=!!pendingChecks;
    }
    syncChecks();
    const exact=searchChanged===true?ledgerReferenceIndex(listRows,q):-1;
    if(invalidPeriodSelection&&!(v.from&&v.to&&v.from>v.to)){
      // Restore only a still-visible line on the same side of a reversal.
      const {id,factor}=invalidPeriodSelection;
      invalidPeriodSelection=null;
      if(!v.id&&listRows.some(r=>rowContains(r,id,factor)))Object.assign(v,{id,factor});
    }
    const index=exact>=0?exact:Math.max(0,listRows.findIndex(r=>rowContains(r,v.id,v.factor)));
    const back=v.returnJournalLine;
    delete v.returnJournalLine;
    const restore=back&&!searchChanged&&back.query===v.query&&back.id===v.id&&back.factor===v.factor&&
      listRows[index]?.displayLines&&rowContains(listRows[index],back.id,back.factor);
    const keep=anchor!=null&&listRows[index]&&rowContains(listRows[index],v.id,v.factor);
    choose(index,restore||keep?v.id:null);
    list.scrollTop=v.scroll;
    if(searchChanged||anchor!==undefined)alignLedgerSelection(list,anchor);
    v.scroll=list.scrollTop;
    $("clock").textContent="한국 시간 "+db.asOf.slice(0,16).replace("T"," ")+" 기준　·　확정 거래 "+listRows.length+"건";
  }
  $("dayLines").onclick=()=>{
    v.itemView=!v.itemView;
    redisplaySelection();
  };
  function changeJournalDate(e){
    // Native date controls fire change while stepping a segment with arrows.
    // Replacing the toolbar here loses that segment and interrupts keyboard input.
    const input=e.target;
    if(input.validity.badInput||input.value&&input.value.length!==10)return;
    const before=journalCheckScope(v);
    if(input===$("dayFrom")){
      v.from=input.value;
      if(v.period!=="2"){
        v.period="1";
        v.to=v.from;
        $("dayTo").value=v.to;
      }
    }else{
      v.to=input.value;
      v.period="2";
    }
    if(v.from&&v.to&&v.from>v.to&&v.id)invalidPeriodSelection={id:v.id,factor:v.factor};
    if(before!==journalCheckScope(v)){
      checked.clear();
      pendingChecks=null;
      reviewChecks=false;
    }
    syncPeriodLabel();
    redisplaySelection();
  }
  $("dayFrom").onchange=$("dayTo").onchange=changeJournalDate;
  $("dayMode").onclick=()=>switchJournalView(!v.split);
  $("daySearch").title+=" · 거래일:20261201 반영일:2026-12-02 품목코드:A-028 장부번호:101 (조회 기간 내 같은 행)";
  $("daySearch").title+=" · 수량:2 단가:1,000 공급가:2000 세액:200 합계:2200 (품목 행 기준, 취소도 원금액)";
  $("daySearch").title+=" · 금액 허용률 예시 합계:20000±10% 또는 합계:20000+-10%";
  $("daySearch").title+=" · 정확히 찾기 예시 전표번호:SB-01 전표행:2 전표행번호:SB-01-02 거래처코드:S1 통장거래번호:TX-01 주문번호:SO-01 주문행:ROW-10 (대소문자 구분)";
  $("daySearch").title+=' · 공백 포함 예시 전표번호:"QA 123" 전표행번호:"QA 123-02" 주문번호:"SO 01" 주문행:"ROW 10"';
  $("daySearch").title+=' · 원전표행번호:"QA 123-02"로 해당 행에 연결된 수금·지급·반품·차감 검색';
  $("daySearch").title+=' · 원반품번호:RET-01로 환불·차감 검색 · 원주문번호:"SO 01" 원주문행:"ROW 10"으로 상품 반입·반출 검색';
  $("daySearch").title+=" · 개별명세서:일치, 변경, 미보관, 취소보관, 취소미보관, 확인필요 (반입은 원매출 기준 · 기간 명세서 및 실제 발송과 별개)";
  $("daySearch").title+=" · 증빙:없음 또는 증빙:미표시 (증빙없음 체크 기준)";
  $("daySearch").title+=" · 중요도:보통, 중요도:중요, 중요도:매우중요";
  $("daySearch").title+=" · 출고·회수 물류행:SB-TEST-001";
  bindSearchInput($("daySearch"),e=>{v.query=e.target.value;display(true);});
  $("daySearch").setAttribute("aria-controls","dayList");
  $("daySearch").setAttribute("aria-keyshortcuts","/ F12 ArrowDown ArrowUp Enter");
  $("daySearch").title+=" · ↓ 첫 행 · ↑ 마지막 행 · Enter 선택 행으로 이동 · 행에서 Esc 검색창 복귀";
  $("daySearch").onkeydown=e=>{
    const index=ledgerSearchStep(e,listRows.length,Number(list.querySelector("tr.selected")?.dataset.day));
    if(index===undefined)return;
    e.preventDefault();
    focusDayRow(index);
  };
  function bookDates(field,id,label){
    findJournalDate(v,source.filter(row=>row[field]===id),()=>navigate("journal"),"",journalToday,label);
  }
  $("dayPick").onclick=()=>findJournalDate(v,source,()=>navigate("journal"),"",journalToday);
  $("dayPick").oncontextmenu=event=>{
    const party=$("dayItems").querySelector("[data-party-info]");
    if(!party)return;
    event.preventDefault();
    party.click();
  };
  $("dayAll").onclick=()=>navigate("journal","date","2");
  $("dayToday").onclick=()=>navigate("journal","date","0");
  $("dayStatus").onclick=()=>validJournalPeriod()&&inOutStatus(db,v,"journal",rows.find(r=>r.id===v.id&&r.factor===v.factor));
  $("dayReport").onclick=()=>validJournalPeriod()&&dayReport(db,v);
  $("dayChart").onclick=()=>validJournalPeriod()&&tradeChart(db,v);
  $("cashPeriod").onclick=()=>validJournalPeriod()&&periodCashReport(db,v);
  if($("dayCopy"))$("dayCopy").onclick=()=>{
    // Capture individual lines before trade view regroups the voucher.
    const selected=rows.filter(r=>checked.has(slipKey(r)));
    prepareTradeView();
    copySelection(selected);
  };
  if($("dayStatement"))$("dayStatement").onclick=()=>statements(db,
    checked.size?rows.filter(r=>checked.has(slipKey(r))):rowLines(currentList));
  $("dayPrint").onclick=()=>validJournalPeriod()&&journalPrint(db,rows,rows.find(r=>r.id===v.id&&r.factor===v.factor),
    {checked,from:v.from,to:v.to});
  $("dayArrange").onclick=()=>{
    if(!validJournalPeriod())return;
    const current=rows.find(r=>r.id===v.id&&r.factor===v.factor);
    if(!current)return;
    const day=current.effective_on;
    journalPrint(db,rows.filter(r=>r.effective_on===day),current,{checked,from:day,to:day,arrangeNow:true});
  };
  $("dayReload").onclick=()=>validJournalPeriod()&&refresh();
  list.onscroll=()=>{v.scroll=list.scrollTop;};
  list.oncontextmenu=e=>{
    const tr=e.target.closest("[data-day]");
    if(!tr||e.target.closest("input,button")||e.shiftKey||e.ctrlKey||e.altKey||e.metaKey)return;
    e.preventDefault();
    openRowMenu(tr,e);
  };
  list.onclick=e=>{
    const tr=e.target.closest("[data-day]");
    if(!tr)return;
    const menu=e.target.closest("[data-row-menu]");
    if(menu)return openRowMenu(menu);
    const index=Number(tr.dataset.day);
    choose(index,rowContains(listRows[index],v.id,v.factor)?v.id:null);
    if(e.target.closest("[data-slip-memo]"))showSlipMemo(listMemo(listRows[index]),v,db.finance.products);
  };
  list.onchange=e=>{
    if(e.target.matches("[data-check-page]")){
      checked.clear();
      if(e.target.checked)for(const r of rows)checked.add(slipKey(r));
    }else if(e.target.matches("[data-print-day]")){
      for(const r of rowLines(listRows[Number(e.target.dataset.printDay)])){
        if(e.target.checked)checked.add(slipKey(r));else checked.delete(slipKey(r));
      }
    }else return;
    reviewChecks=false;
    syncChecks();
  };
  list.ondblclick=e=>{if(!e.target.closest("input,button")&&e.target.closest("[data-day]"))$("sourceEntry")?.click();};
  list.addEventListener("focusin",e=>{
    if(!e.target.matches("[data-day]"))return;
    const index=Number(e.target.dataset.day);
    if(listRows[index]!==currentList)choose(index);
  });
  function focusDayRow(index){
    const target=list.querySelector('[data-day="'+index+'"]');
    if(!target)return;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:"nearest",inline:"nearest"});
    alignLedgerSelection(list);
  }
  list.onkeydown=e=>{
    if(e.key==="Escape"&&plainTradeKey(e)&&e.target.matches("[data-day],[data-day] [data-slip-memo]")){
      e.preventDefault();
      e.stopPropagation();
      if(e.target.matches("[data-slip-memo]"))focusDayRow(Number(e.target.closest("[data-day]").dataset.day));
      else $("daySearch").focus();
      return;
    }
    if(e.key==="F8"&&plainTradeKey(e)&&e.target.matches("[data-day],[data-print-day],[data-row-menu],[data-slip-memo]")){
      const index=Number(e.target.closest("tr[data-day]").dataset.day);
      const row=listRows[index];
      const line=journalListLine(row,row===currentList?v.id:hits.get(row));
      if(!historyItem(line))return;
      e.preventDefault();
      openItemHistory(line);
      return;
    }
    if(!e.target.matches("[data-day]"))return;
    const next=journalRowStep(e,Number(e.target.dataset.day),listRows.length);
    if(next!==undefined){
      e.preventDefault();
      focusDayRow(next);
    }else if(journalMenuKey(e)){
      e.preventDefault();
      openRowMenu(e.target);
    }else if(journalOpenKey(e)){
      e.preventDefault();
      e.target.click();
      $("sourceEntry")?.click();
    }
  };
  bindColumns(list,v,()=>display(false,null));
  display(false,previousTop);
}
