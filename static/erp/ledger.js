import {amountHTML,amountTone,highlightWon,markAmount,entryAmountIssue,roundItemGross} from "./amounts.js";
export {roundItemGross};
import {bookingAdjustment,bookingReviewAmount,dispatchFreightIndex,slipOrigin,ledgerVoucherCount,tradeTone,tradeAttribute,tradeLabel,slipPeriodError,cashOpeningHint,reportBookClass,alignLedgerSelection,ledgerSearchStep,ledgerReferenceIndex,ledgerLineLookup,originalLookup,journalMovementLine,movementLineLookup} from "./desktop.js";
export {bookingAdjustment,ledgerVoucherCount,ledgerSearchStep,ledgerReferenceIndex,ledgerLineLookup};
import {normalizePriceRate,returnAllocations,returnProgress,slipSearch,currentProductSpecs,journalAccount,baljuIdentityMatcher,bookSlotOptions,slipStockDetail} from "./desktop.js";
import {columns,compare,renderComparison} from "./reconcile.js";
import {batchLimitAlert,bindSearchInput,bindLookupSteps,journalRowStep,lookupOrder,bindLineVisibility,mirrorSlipDisplay,tradeTarget,returnSource,returnReferenceLookup,allocationLabel} from "./desktop.js";
import {downloadStockSheet as downloadSheet,orderMatches,orderStatus,orderReturnLimit,saleOrderRows} from "./stock.js";
import {journalEntryIndex,showJournalRetry,tradeDirection,bindTradeNumbers,tradeNumber,tradeNumberKey,bindColumns,columnRow,matchesColumns,itemReport,journalPrint,manualPrintRows,statementVoucherRows,periodCashReport,findJournalDate,findLedgerRow,ledgerMatcher,searchMode,inOutStatus,bookLabel,categoryKind,categoryLabel,voucherCategories,voucherLabels,chooseCategories,reportCategoryFilter,slipLineTable,slipQuantities,bindSlipDisplay,appliedPrivateName,priorityText,proofText,internalMarks,slipMemoCell,showSlipMemo,voucherDetails,selectedReturn,voucherNumber,printedVoucherNumber,plannedTrade,voucherListRows,rowLines,matchingSlipLine,rowContains,listMemo} from "./desktop.js";
import {activeClosingPeriods,validClosingPeriods,openClosing} from "./closing.js";
import {statement,statementRegister,journalStatementRows,journalStatements,journalArchive,showTradePeriod} from "./reports.js";
import {profitReport} from "./profit.js";
import {documents} from "./documents.js";
import {baljuUI} from "./balju.js";
import {bankUI,openTrades} from "./bank.js";
import {kstDate,plannedDateIssue,needsReview,outstanding,planEditor,planAmountReview,planEnter,bindPlanInput,markPlanInput,planMoney,appendPlanPreview} from "./receivables.js";
import {paymentTerms,reminders} from "./collections.js";

const kinds = {
  sale_refund:"환불 출금",purchase_refund:"환불 입금",sale_credit:"매출 차감",purchase_credit:"매입 차감",
  sale:"매출", purchase:"매입", receipt:"수금", payment:"지급",
  sale_return:"반입 (매출 반품)", purchase_return:"반출 (매입 반품)", income:"기타 입금", expense:"기타 출금"
};
const trades = ["sale","purchase"];
function usablePriceDay(date){
  return !!date.value&&!date.validity.badInput&&!date.validity.rangeUnderflow&&!date.validity.rangeOverflow;
}

function priceCutoff(date){
  return usablePriceDay(date)?date.value:"";
}

function samePriceScope(e,r,allBooks=false){
  return e.state==="posted"&&!e.reversal_id&&!e.cost_type&&!r.cost_type&&e.kind===r.kind&&e.sku_id===r.sku_id&&
    (allBooks?!!e.party_id:e.party_id===r.party_id)&&e.trade_date<=r.trade_date;
}

// Mirror check_manual_source for both sides. Only sales can start from a shipment.
// Equal amounts on two distinct shipments (or two manual rows) do not link them.
export function* matchingTradeSources(entries,scope,qty,price,tax,shipment=false){
  if(!trades.includes(scope.kind)||(shipment&&scope.kind!=="sale")||!scope.party_id||!scope.sku_id||!scope.trade_date||
      !/^[1-9]\d{0,7}$/.test(qty)||!/^\d{1,12}$/.test(price)||!Number(price)||!/^\d{1,12}$/.test(tax))return;
  for(const e of entries){
    if(e.kind!==scope.kind||e.reversal_id||!["draft","posted"].includes(e.state)||
       e.party_id!==scope.party_id||e.sku_id!==scope.sku_id||e.trade_date!==scope.trade_date)continue;
    const linked=Boolean(e.movement_id||e.balju_line||e.balju_link);
    if(linked===shipment||e.quantity!==Number(qty)||e.price!==Number(price))continue;
    // Either side may predate the rounding rule. Keep separate deliveries distinct.
    const sourceTax=shipment?Number(tax):e.tax,manualTax=shipment?e.tax:Number(tax);
    if(sourceTax===manualTax||roundItemGross(qty,price,sourceTax)?.tax===manualTax||
       roundItemGross(qty,price,manualTax)?.tax===sourceTax)yield e;
  }
}

export function matchingTradeSource(...args){
  return matchingTradeSources(...args).next().value;
}

function moreConflictHistory(parent,matches,data,api,returnNote){
  if(matches.length<2)return;
  const details=document.createElement("details"),summary=document.createElement("summary");
  details.dataset.moreConflicts="";
  summary.textContent="추가 일치 전표 "+(matches.length-1)+"건";
  details.append(summary);
  details.ontoggle=()=>{
    if(!details.open||details.childElementCount>1)return;
    for(const row of matches.slice(1)){
      const button=document.createElement("button");
      button.type="button";
      button.setAttribute("aria-haspopup","dialog");
      const source=orderReference(row)||(row.balju_link?"발주모아":row.movement_id?"물류":"수기");
      button.textContent=source+" · "+(row.state==="draft"?"초안 ":"확정 ")+row.reference+" 이력 보기";
      button.onclick=()=>showEntryHistory(data,api,row.id);
      details.append(button);
      const note=returnNote?.(row);
      if(note){
        const text=document.createElement("div");
        text.textContent=note;
        details.append(text);
      }
    }
  };
  parent.append(details);
}

function linkedEntriesBySku(entries){
  const bySku=new Map();
  for(const entry of entries){
    if(!entry.sku_id||!(entry.movement_id||entry.balju_line||entry.balju_link))continue;
    if(!bySku.has(entry.sku_id))bySku.set(entry.sku_id,[]);
    bySku.get(entry.sku_id).push(entry);
  }
  return bySku;
}

export function recentPrices(entries,r,allBooks=false){
  if(!r.party_id||!r.sku_id||!r.trade_date||!trades.includes(r.kind))return [];
  return Array.from(entries).filter(e=>samePriceScope(e,r,allBooks)).sort((a,b)=>b.price_order-a.price_order);
}

function latestPrice(entries,scope){
  let best;
  for(const e of entries){
    if(samePriceScope(e,scope)&&(!best||e.price_order>best.price_order))best=e;
  }
  return best;
}

function uniqueRecord(rows,id){
  if(!id||!Array.isArray(rows))return null;
  let match=null;
  for(const row of rows){
    if(row?.id!==id)continue;
    if(match)return null;
    match=row;
  }
  return match;
}

function productChanged(db,fresh,id){
  const item=uniqueRecord(db.finance.products,id);
  const current=uniqueRecord(fresh.finance.products,id);
  return !item||!current||["code","name","unit"].some(key=>item[key]!==current[key]);
}

function priceAccessError(db,fresh){
  if(!fresh||fresh.actor!==db.actor||!["erp_finance_view","erp_finance_write"].every(p=>fresh.permissions?.includes(p)))
    return "사용자 또는 권한이 변경되었습니다. 다시 로그인해 주세요.";
  return "";
}

function priceProductError(db,fresh,id){
  const code=db.finance.products.find(row=>row.id===id)?.code;
  if(productChanged(db,fresh,id)||[db,fresh].some(data=>
      data.finance.products.some(item=>item.code===code&&item.id!==id)||
      data.itemProfiles?.filter(profile=>profile.code===code).length>1)||
      taxFreeProductIds(db).has(id)!==taxFreeProductIds(fresh).has(id))
    return "품목 정보가 변경되었습니다. 단위와 과세 구분을 다시 확인하세요.";
  return "";
}

// The API returns one current record per party, side and SKU. A missing book
// cannot be interpreted as permission to use the regular catalogue price.
function privateScopeIssue(finance,party,kind,sku){
  if(!Array.isArray(finance.privateItems))return true;
  const matches=finance.privateItems.filter(row=>row.party_id===party&&row.side===kind&&row.sku_id===sku);
  if(matches.length>1)return true;
  const row=matches[0];
  if(row?.id&&!uniqueRecord(finance.privateItems,row.id))return true;
  return row?.active&&!row.suspended&&finance.privateBooks?.some(book=>
    book.party_id===party&&book.side===kind&&book.enabled===false);
}

// Explicit catalogue prices and private quotes have different sources.
// The private picker may replace the SKU, but never the party or trade side.
export function manualPriceError(db,fresh,scope,{reference,quote}){
  const access=priceAccessError(db,fresh);
  if(access)return access;
  const sku_id=quote?quote.sku_id:scope.sku_id;
  if(!fresh.finance||!sku_id||!tradePartyMatches(db,fresh,scope.party_id,scope.kind,true))
    return "거래처 코드·상호·거래 구분과 품목을 다시 확인하세요.";
  if([db,fresh].some(data=>privateScopeIssue(data.finance,scope.party_id,scope.kind,sku_id)))
    return "전용품목 조건을 확인할 수 없습니다. 장부를 다시 조회하세요.";
  const product=priceProductError(db,fresh,sku_id);
  if(product)return product;
  // The operator may choose the catalog alongside a private quote, but
  // only while the competing terms still match what was shown.
  const prior=quote||privateQuote(db.finance.privateItems,scope);
  const active=privateQuote(fresh.finance.privateItems,{...scope,sku_id});
  if((prior||active)&&(!prior||!active||
      ["id","revision","alias","party_id","side","sku_id","price","quantity"].some(k=>active[k]!==prior[k])))
    return "전용품목 조건이 변경되었습니다. 장부를 다시 조회하세요.";
  if(!quote){
    const current=manualItemReference(fresh,scope);
    if(!current||current.warning||["label","qty","price","unit"].some(k=>current[k]!==reference[k]))
      return "품목대장 단가 또는 기준 수량이 변경되었습니다. 장부를 다시 조회하세요.";
  }
  return "";
}

// A matching ID alone does not prove that the amount still belongs to this line.
function priceLineIssue(source,row){
  if(!row||row.state!=="posted"||row.reversal_id||row.factor===-1)
    return "원전표가 취소되었거나 확정 내역에서 제외되었습니다. 장부를 다시 조회하세요.";
  if(!sameVoucherSource(source,row)||source.party_code!==row.party_code||source.reviewed_amount!==row.reviewed_amount)
    return "거래처·품목·거래일 또는 원전표 내용이 달라졌습니다. 장부를 다시 조회하세요.";
  return "";
}

// A linked sale can supply a historical price, never a copied order identity.
// An explicitly selected older line may still be used after a newer posting.
export function priceSourceError(db,fresh,source,scope,latest=false){
  const access=priceAccessError(db,fresh);
  if(access)return access;
  if(!uniqueEntryIds(fresh.finance?.entries))return invalidEntryIds;
  if(db.parties&&!tradePartyMatches(db,fresh,scope.party_id,scope.kind))
    return "거래처 정보가 변경되었습니다. 장부를 다시 조회하세요.";
  const row=fresh.finance.entries.find(e=>e.id===source.id);
  const issue=priceLineIssue(source,row);
  if(issue)return issue;
  if(!trades.includes(scope.kind)||!scope.sku_id||!scope.party_id||!samePriceScope(row,scope))
    return "거래처·품목·거래일 또는 원전표 내용이 달라졌습니다. 장부를 다시 조회하세요.";
  if(bookingReviewAmount(row)===null)return "원전표의 기장 전 검토액과 공급가·세액을 확인하세요.";
  const product=priceProductError(db,fresh,row.sku_id);
  if(product)return product;
  if(latest&&latestPrice(fresh.finance.entries,scope)?.id!==source.id)
    return "더 최근에 확정된 거래가 있습니다. 이전 단가를 다시 조회하세요.";
  return "";
}

export function recentBookKey(actor,kind){
  return Number.isSafeInteger(actor)&&actor>0&&trades.includes(kind)?"erp.recentPriceBook."+actor+"."+kind:null;
}

export function recentBookScope(saved,hasCurrent,hasOther){
  return hasOther&&(!hasCurrent||saved==="all")?"all":"current";
}

export function recentPriceCount(value){
  return /^[1-9]\d*$/.test(value)&&Number.isSafeInteger(Number(value))?Number(value):10;
}

function orderReference(r){
  return [r.balju_order&&"발주모아 "+r.balju_order,r.balju_line&&"주문행 "+r.balju_line].filter(Boolean).join(" · ");
}

// Match the first history button and make additional matches visible without
// adding order identifiers to the draft or its printable description.
export function manualLinkSummary(matches,tax,returnNote){
  let first,count=0;
  for(const row of matches){
    first??=row;
    count++;
  }
  if(!first)return;
  const source=first.movement_id?"물류":"발주모아";
  const state=first.state==="draft"?"초안":"확정";
  const order=[first.balju_order&&"주문 "+first.balju_order,first.balju_line&&"주문행 "+first.balju_line];
  const label=[source,state+" "+first.reference,...order,tradeRoundingDifference(first,tax),
    returnNote?.(first),count>1?"외 "+(count-1)+"건":""].filter(Boolean).join(" · ");
  return {reference:first.reference,label};
}

function historicalPrivateLabel(row){
  const alias=!row.balju_order&&appliedPrivateName(row);
  return alias?"당시 전용 조건 · "+alias:"";
}

export function recentVoucherLabel(row){
  const number=voucherNumber(row);
  return row.voucher_ref&&row.reference&&row.reference!==row.voucher_ref?number+" ("+row.reference+")":number;
}

function recentPriceDetails(row){
  return [row.memo,historicalPrivateLabel(row),orderReference(row)].filter(Boolean);
}

function comparisonDetails(row){
  return [row.party+" · "+row.party_code,orderReference(row)].filter(Boolean);
}

export function recentSupplyPreview(quantity,price){
  if(!/^\d{1,8}$/.test(quantity)||!Number(quantity))return "이번 수량 입력 후 공급가 확인";
  const supply=BigInt(quantity)*BigInt(price);
  if(supply>=1000000000000n)return "이번 공급가 한도 초과 · 수량 확인";
  return "이번 수량 "+money(quantity)+" × "+money(price)+"원 · 공급가 "+money(supply)+"원 (세액 별도)";
}
function recentLineAmounts(entry){
  if(entry.quantity==null||entry.price==null||entry.tax==null)return {};
  const supply=BigInt(entry.quantity)*BigInt(entry.price);
  return {공급가:supply,합계:supply+BigInt(entry.tax)};
}
export function filterRecentPrices(rows,query,compare=false){
  if(!query.trim())return rows;
  const match=originalLookup(query,/^(?!수량.*원$)(수량|단가|세액|공급가|합계|검토액)[:：](\d+|\d{1,3}(?:,\d{3})+)원?$/,
    ({entry})=>({수량:entry.quantity,단가:entry.price,세액:entry.tax,...recentLineAmounts(entry),
      검토액:compare?undefined:bookingReviewAmount(entry)}));
  return rows.filter(entry=>match({entry,search:[
    recentVoucherLabel(entry),entry.trade_date,entry.trade_date.replaceAll("-",""),...(compare?comparisonDetails(entry):recentPriceDetails(entry))
  ]}));
}

// Index -1 is a filter field. Only a focused row's own button applies it.
export function recentPriceMove(e,index,length){
  if(!plainEntryKey(e,true))return;
  if(e.key==="Enter"){
    if(e.repeat)return -1;
    if(index<0)return length?0:-1;
    return;
  }
  if(e.key!=="ArrowDown"&&e.key!=="ArrowUp")return;
  if(!length)return -1;
  if(index<0)return e.key==="ArrowUp"?length-1:0;
  return Math.max(0,Math.min(length-1,index+(e.key==="ArrowUp"?-1:1)));
}

export function priceReturnNote(source,used){
  if(!source||source.state!=="posted"||source.reversal_id||!trades.includes(source.kind)||!used?.quantity)return "";
  const done=used.quantity-used.pending;
  const side=source.kind==="sale"?"반입":"반출";
  if(done<0||used.quantity>source.quantity)return "반품 수량 확인 필요";
  return [done===source.quantity?"전량 "+side+" 완료":done&&side+" 확정 "+money(done),
    used.pending&&side+" 초안 "+money(used.pending)].filter(Boolean).join(" · ");
}

export function recentPriceColumns(compare){
  return [["day","일자"],["voucher","전표번호"],...(compare?[["book","장부명 · 코드"]]:[]),
    ["qty","수량"],["price","단가"],["tax","세액"],["action",compare?"조회":"적용"]];
}

function chooseRecentPrice(allRows,product,form,actor,rememberTerms,marked,{returnNote,priceIssue,refreshed},checkPrice){
  const rows=allRows.filter(r=>r.party_id===form.elements.party.value);
  const previous=document.getElementById("recentPrice");
  if(!allRows.length||previous?.open)return;
  previous?.remove(); // The close event can still be queued on a quick reopen.
  const modal=document.createElement("dialog");
  modal.id="recentPrice";
  modal.setAttribute("aria-label","최근 거래 단가");
  modal.innerHTML=`<h2>최근 거래 단가</h2><p></p>
    <section><label>최근 자료 수 <input type="number" required min="1" step="1" inputmode="numeric" aria-describedby="recentPriceHelp"></label>
      <label>적용 범위<select data-price-scope><option value="both">수량·단가</option><option value="price">단가만</option></select></label>
      <label>표시 순서<select data-price-sort><option value="">최근순</option><option value="asc">단가 낮은 순</option><option value="desc">단가 높은 순</option></select></label>
      <label>검색<input type="search" placeholder="전표 · 일자 · 적요 · 주문" aria-label="전표번호 또는 일자, 적요, 전용 별칭, 주문번호, 주문행" autocomplete="off"></label>
      <span role="status"></span></section>
    <div class="recentRows"><table><thead><tr></tr></thead>
    <tbody></tbody></table></div>
    <div class="buttons"><span id="recentPriceHelp">↑ ↓로 이동 후 Enter 또는 적용을 누르세요. 단가만 적용하면 입력 수량을 유지합니다. 두 방식 모두 세액은 비워 둡니다. 수량·단가를 함께 가져오면 이전 세액도 따로 적용할 수 있습니다.</span>
    <button type="button" data-close>닫기</button></div>`;
  const top=rows[0],body=modal.querySelector("tbody");
  const scope=modal.querySelector("[data-price-scope]");
  const book=document.createElement("select");
  const bookKey=recentBookKey(actor,form.elements.kind.value);
  const hasOther=allRows.length!==rows.length;
  let savedBook;
  if(bookKey&&rows.length&&hasOther){
    try{savedBook=localStorage.getItem(bookKey);}catch{}
  }
  const initialBook=recentBookScope(savedBook,rows.length>0,hasOther);
  if(hasOther){
    const label=document.createElement("label");
    label.textContent="조회 장부";
    book.dataset.priceBook="";
    book.add(new Option("현거래처","current"));
    book.add(new Option("전체 거래처 · 조회 전용","all"));
    book.value=initialBook;
    book.disabled=!rows.length;
    scope.disabled=initialBook==="all";
    label.append(book);
    scope.closest("label").before(label);
    book.onchange=()=>{
      if(book.disabled)return;
      scope.disabled=book.value==="all";
      render();
      // A forced comparison for a new party must not replace the user's choice.
      if(bookKey)try{localStorage.setItem(bookKey,book.value);}
      catch{status.textContent+=" · 조회 장부는 이번 창만 적용";}
    };
  }
  const priceOnly=()=>scope.value==="price";
  scope.onchange=render;
  const caption=modal.querySelector("p");
  const currentLabel=top?kinds[top.kind]+" · "+top.party+" · "+top.party_code+"　"+product:"";
  const comparisonLabel=kinds[form.elements.kind.value]+" · 전체 거래처 · 조회 전용　"+product+
    (top?"":" · 현거래처 확정 내역 없음");
  if(marked){
    const note=document.createElement("p");
    note.className="baljuWarning";
    note.textContent="현재 품목대장에서는 면세 품목입니다. 목록의 세액은 이전 거래 기준입니다.";
    modal.querySelector("p").after(note);
  }
  function addRow(source){
    const tr=body.insertRow();
    const voucher=recentVoucherLabel(source);
    const compare=book.value==="all";
    const values={day:source.trade_date,voucher,book:source.party+" · "+source.party_code,
      qty:money(source.quantity),price:money(source.price),tax:money(source.tax)};
    const cells={};
    for(const [key,title] of columns){
      const cell=cells[key]=tr.insertCell();
      cell.dataset.recent=key;
      cell.dataset.label=title;
      if(key!=="action")cell.textContent=values[key];
      if(key==="price"||key==="tax")cell.dataset.amount=amountTone(source[key]);
    }
    const details=compare?[orderReference(source)].filter(Boolean):recentPriceDetails(source);
    const amounts=recentLineAmounts(source);
    if(details.length){
      const note=document.createElement("small");
      note.textContent=details.join(" · ");
      cells.voucher.append(document.createElement("br"),note);
    }
    if(amounts.합계!=null)cells.voucher.insertAdjacentHTML("beforeend",
      '<small class="recentAmounts">원거래 행 공급가 '+amountHTML(amounts.공급가,true)+' · <strong>합계 '+amountHTML(amounts.합계,true)+'</strong></small>');
    if(!compare){
      const adjustment=bookingAdjustment(source,true);
      if(adjustment)cells.voucher.insertAdjacentHTML("beforeend",adjustment);
    }
    const issue=priceIssue(source);
    const progress=issue?"":returnNote(source);
    if(progress){
      const detail=document.createElement("small");
      detail.dataset.priceReturn="";
      detail.textContent=progress;
      cells.voucher.append(document.createElement("br"),detail);
    }
    const use=document.createElement("button");
    use.type="button";
    if(issue){
      const warning=document.createElement("small");
      warning.className="baljuWarning";
      warning.dataset.priceIssue="";
      warning.textContent=issue;
      cells.voucher.append(document.createElement("br"),warning);
    }
    if(compare||issue){
      use.textContent="조회 전용";
      use.setAttribute("aria-disabled","true");
      use.setAttribute("aria-label",source.party_code+" "+voucher+" 조회 전용");
      cells.action.append(use);
      return;
    }
    if(priceOnly()){
      const preview=document.createElement("small");
      preview.id="recentSupply-"+tr.sectionRowIndex;
      preview.textContent=recentSupplyPreview(form.elements.qty.value,source.price);
      cells.voucher.append(document.createElement("br"),preview);
      use.setAttribute("aria-describedby",preview.id);
    }
    use.textContent=priceOnly()?"단가만":"적용";
    use.setAttribute("aria-label",voucher+(priceOnly()?" 단가만 적용":" 수량과 단가 적용"));
    cells.action.append(use);
    const apply=async()=>{
      if(!modal.open||book.value==="all"||!await checkPrice(use,source,false,status))return;
      const f=form.elements;
      if(f.qty.readOnly||f.price.readOnly||!samePriceScope(source,{
          kind:f.kind.value,party_id:f.party.value,sku_id:f.sku.value,trade_date:f.date.value
        }))return;
      if(!priceOnly())f.qty.value=source.quantity;
      f.price.value=source.price;
      rememberTerms(!priceOnly(),null,source.id);
      f.tax.value="";
      f.tax.placeholder="이번 세액 입력 · 면세는 0";
      modal.close();
      form.oninput();
      if(priceOnly()){
        (f.qty.value&&f.qty.validity.valid?f.tax:f.qty).focus();
        return;
      }
      f.tax.focus();
    };
    tr.ondblclick=use.onclick=apply;
  }
  const count=modal.querySelector("input[type=number]"),status=modal.querySelector("[role=status]");
  const search=modal.querySelector("input[type=search]");
  const help=modal.querySelector("#recentPriceHelp"),applyHelp=help.textContent;
  if(window.matchMedia("(max-width:760px), (max-height:560px)").matches){
    const details=document.createElement("details"),summary=document.createElement("summary");
    summary.textContent="검색·적용 도움말";
    help.before(details);
    details.append(summary,help);
  }
  let columns;
  const sort=modal.querySelector("[data-price-sort]");
  sort.onchange=render;
  const normalLabel=search.getAttribute("aria-label"),normalHint=search.placeholder;
  const orderHelp=allRows.some(r=>r.balju_order||r.balju_line)?
    " 발주모아 번호는 주문번호:SO-01 주문행:ROW-1 형식으로 대소문자까지 정확히 찾을 수 있습니다.":"";
  search.setAttribute("aria-describedby","recentPriceHelp");
  const syncMode=()=>{
    const compare=book.value==="all";
    caption.textContent=(compare?comparisonLabel:currentLabel)+(refreshed?" · 단가는 기존 조회 기준":"");
    help.textContent=(compare?"같은 품목과 거래 구분의 확정 내역입니다. 수량과 단가 적용은 현거래처에서만 가능합니다.":applyHelp)+orderHelp;
    help.textContent+=" 검색 예시 단가:2,300 세액:230 수량:1 공급가:2300 합계:2530";
    if(!compare&&rows.some(r=>r.reviewed_amount!=null))help.textContent+=" · 기장 전후 비교 예시 검토액:3257 합계:3260";
    search.placeholder=compare?"거래처 · 전표 · 일자 · 주문":normalHint;
    search.setAttribute("aria-label",compare?search.placeholder:normalLabel);
    columns=recentPriceColumns(compare);
    modal.querySelector("thead tr").innerHTML=columns.map(([key,title])=>
      `<th scope="col" data-recent="${key}">${title}</th>`).join("");
  };
  bindSearchInput(search,render);
  modal.onkeydown=e=>{
    const row=e.target.closest("tbody tr");
    if(e.target!==count&&e.target!==search&&!row)return;
    const index=recentPriceMove(e,row?.sectionRowIndex??-1,body.rows.length);
    if(index===undefined)return;
    e.preventDefault();
    if(index>=0)body.rows[index].querySelector("button").focus();
  };
  const key="erp.recentPriceCount."+actor;
  let saved;
  try{saved=localStorage.getItem(key);}catch{}
  count.value=recentPriceCount(saved);
  function render(){
    syncMode();
    body.replaceChildren();
    const limit=recentPriceCount(count.value);
    if(!count.validity.valid||String(limit)!==count.value){
      status.textContent="1 이상의 정수를 입력하세요.";
      return false;
    }
    const compare=book.value==="all";
    const matches=filterRecentPrices(compare?allRows:rows,search.value,compare);
    const visible=matches.slice(0,limit);
    if(sort.value)visible.sort((a,b)=>sort.value==="asc"?a.price-b.price:b.price-a.price);
    for(const source of visible)addRow(source);
    status.textContent=(compare?"전체 거래처 · 조회 전용 ":search.value.trim()?"검색 결과 ":"동일 거래처 ")+money(matches.length)+"건 중 "+money(body.rows.length)+"건";
    if(sort.value)status.textContent+=" · 최근 "+money(visible.length)+"건 안에서 정렬";
    if(body.querySelector("[data-price-return]"))status.textContent+=" · 반품은 조회 시점 기준입니다."+(compare?"":" 수량·단가 적용 시 반품 전 원수량을 사용합니다.");
    return true;
  }
  count.oninput=()=>{
    if(!render())return;
    try{localStorage.setItem(key,count.value);}catch{status.textContent+=" · 이번 창만 적용";}
  };
  render();
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
}

const cash = ["receipt","payment","income","expense"];
const $ = id => document.getElementById(id);
const esc = value => String(value ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;")
  .replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const money = n => BigInt(n ?? 0).toLocaleString("ko-KR");

// A stock report is not a source voucher. Only explicit filters can seed a new manual entry.
export function movementTradeDefaults(db,view){
  if(!db.finance||!db.permissions.includes("erp_finance_write")||view.transfers||view.losses)return null;
  const party=view.moveParty||"";
  if(party&&!db.parties.some(p=>p.id===party))return null;
  if(view.from&&view.to&&view.from>view.to)return null;
  return {party,day:view.from&&view.from===view.to?view.from:""};
}
const slipNoteInput = '<label class="slipNote"><span>참고사항<br><small>내부용</small></span>'+
  '<textarea name="slipNote" rows="2" maxlength="1000" placeholder="거래명세서에 표시되지 않습니다"></textarea></label>';
const itemNoteSummary=r=>r.item_note?`<div class="priceNote slipNote">품목 비고 · 내부용　${esc(r.item_note)}</div>`:"";
const slipNoteSummary = r => internalMarks(r)+(r.slip_note?
  `<div class="slipNote finlines"><span>전표 참고사항 · 내부용</span><strong>${esc(r.slip_note)}</strong></div>`:"");
export function proofSelection(previous,kind,account,branches){
  if(previous?.kind===kind&&previous.account===account)return previous;
  const basis=!!account&&!["income","expense"].includes(kind)&&branches.includes(account);
  return {kind,account,basis,checked:basis};
}
export function tradeWeekday(day){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||day.startsWith("0000"))return "";
  const date=new Date(day+"T00:00:00Z");
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==day)return "";
  return "일월화수목금토"[date.getUTCDay()]+"요일";
}

// Only a single daily view supplies a past date. A range is not an instruction
// to backdate new slips, even if it happens to span a single day.
export function journalEntryDay({period,from,to}={},today=kstDate()){
  return period==="1"&&from===to&&tradeWeekday(from)&&from<today?from:"";
}

// Resolve the last successful manual save in this tab, not the selected or
// most recent row (which may have been imported or written by somebody else).
export function ledgerEntryDay(row,scope,kind,actor,periods,today=kstDate()){
  if(!scope||!row||!actor||row.author!==actor||!["draft","posted"].includes(row.state)||
      row.reversal_id||row.quick_entry||row.target||row.balju_line||row.balju_link||row.movement_id||row.bank_ref)return "";
  const cash=kind==="expense"||kind==="income";
  if(cash?row.book_id!==scope||!["expense","income"].includes(row.kind):
      row.party_id!==scope||!trades.includes(kind)||row.kind!==kind)return "";
  const day=row.trade_date;
  return tradeWeekday(day)&&day<today&&!closedTradePeriod(periods,scope,kind,day)?day:"";
}

// Relative dates use the open slip, even when it belongs to an earlier month.
export function slipDateDigits(value,base){
  const text=value.trim();
  let [year,month,day]=tradeWeekday(base)?base.split("-"):[];
  if(/^\d{1,2}$/.test(text))day=text;
  else if(/^\d{4}$/.test(text)){
    if(Number(text)>=1900)year=text;
    else [month,day]=[text.slice(0,2),text.slice(2)];
  }else if(/^(?:\d{6}|\d{8})$/.test(text)){
    [year,month,day]=[text.slice(0,-4),text.slice(-4,-2),text.slice(-2)];
  }else if(/^\d{1,2}[-/]\d{1,2}$/.test(text)){
    [month,day]=text.split(/[-/]/);
  }else if(/^(?:\d{2}|\d{4})([-/])\d{1,2}\1\d{1,2}$/.test(text)){
    [year,month,day]=text.split(/[-/]/);
  }else return "";
  if(!year||!month||!day)return "";
  const date=[year.length===2?"20"+year:year,month.padStart(2,"0"),day.padStart(2,"0")].join("-");
  return tradeWeekday(date)?date:"";
}

function slipDateField(label,value){
  return field("date",`<span>${esc(label)} <span data-trade-weekday aria-live="polite"></span></span>`,"date",value);
}

function syncSlipWeekday(date){
  const weekday=date.closest("label").querySelector("[data-trade-weekday]");
  const day=tradeWeekday(date.value);
  if(weekday.textContent!==day)weekday.textContent=day;
}

function slipDateEntry(date,label="거래일"){
  return `<div class="slipDateEntry"><button type="button" data-date-digits aria-label="${label} 숫자 입력" aria-haspopup="dialog" title="${label} 숫자 입력">숫자</button>${date}</div>`;
}

export function slipDatePreview(value,base,{min,max},review){
  const day=slipDateDigits(value,base);
  const first=min>"1900-01-02"?min:"1900-01-02";
  const warning=!day?"올바른 날짜를 입력하세요.":day<first?first+" 당일 또는 이후로 선택하세요.":
    day>max?"오늘 이후 날짜는 사용할 수 없습니다.":review(day);
  return {day:warning?"":day,warning};
}

function editSlipDate(date,review,label){
  if($("slipDateDigits")||date.disabled||date.readOnly)return;
  const base=date.value,modal=document.createElement("dialog");
  modal.id="slipDateDigits";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-labelledby","slipDateTitle");
  modal.innerHTML=`<h2 id="slipDateTitle">${label} 숫자 입력</h2>
    <form><div class="amountBody">
      <p>기준일　${esc(base||"전체 날짜를 입력하세요")}</p>
      <label>날짜<input inputmode="numeric" autocomplete="off" required placeholder="일 또는 월일" aria-describedby="dateExamples dateResult"></label>
      <small id="dateExamples">7은 기준월 7일, 1202는 12월 2일입니다.<br>연도까지 입력하려면 241202 또는 20241202처럼 적으세요.</small>
      <p role="status" id="dateResult"></p></div>
      <div class="buttons"><button type="button" data-close>취소</button><button class="primary" type="submit" disabled>${label} 적용</button></div>
    </form>`;
  const editor=modal.querySelector("form"),input=editor.querySelector("input");
  const apply=editor.querySelector("[type=submit]"),status=editor.querySelector("[role=status]");
  function preview(){
    const {day,warning}=slipDatePreview(input.value,base,date,review);
    apply.disabled=!!warning;
    status.textContent=!input.value?"":warning||day+" "+tradeWeekday(day);
    status.classList.toggle("invalid",!!warning);
    return day;
  }
  input.oninput=preview;
  editor.onsubmit=e=>{
    e.preventDefault();
    const candidate=preview();
    if(!candidate||!date.isConnected||date.disabled||date.readOnly||date.value!==base)return;
    if(candidate!==base){
      date.value=candidate;
      date.dispatchEvent(new Event("input",{bubbles:true}));
      date.dispatchEvent(new Event("change",{bubbles:true}));
    }
    modal.close();
  };
  editor.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>{modal.remove();date.focus();};
  document.body.append(modal);
  modal.showModal();input.focus();
}
// Draft returns consume room on the original trade, never physical stock.
export {returnAllocations};

// The user enters positive units and tax. Only the displayed effect on the
// original purchase or sale changes sign. Never negate a stored amount.
// The paid portion belongs to refund or carry, not the original open balance.
function validVoucherLine(line){
  return /^[1-9]\d*$/.test(String(line))&&Number.isSafeInteger(Number(line));
}

export function returnSourceLabel(original,row){
  if(!original?.id||!original.reference||original.id!==row?.target_id||
     !["sale","purchase"].includes(original.kind)||row.kind!==original.kind+"_return"||
     !original.party_id||original.party_id!==row.party_id)return "";
  const voucher=original.voucher_ref;
  const line=voucher&&original.manual_group&&validVoucherLine(original.voucher_line)&&
    original.sku_id&&original.sku_id===row.sku_id&&![original,row].some(e=>returnStockSource(e)==="연동")
    ?" · "+original.voucher_line+"행":"";
  return "원전표 "+(voucher&&voucher!==original.reference?voucher+" · ":"")+original.reference+
    line+" · "+original.trade_date;
}

export function returnReleasePreview(original,row,op,entries,moves){
  if(!returnSourceLabel(original,row)||original.state!=="posted"||original.reversal_id||
      !row.id||row.reversal_id||row.sku_id!==original.sku_id||!(row.quantity>0)||
      !(op==="discard"&&row.state==="draft"||op==="reverse"&&row.state==="posted"))return "";
  const others=entries.filter(e=>e.id!==row.id);
  if(others.length!==entries.length-1)return "";
  const used=returnAllocations(others).get(original.id);
  const after=original.quantity-(used?.quantity||0);
  const before=after-row.quantity;
  if(!(before>=0))return "";
  let text=(op==="discard"?"초안 폐기":"전표 취소")+" 후 예상 · 원전표 잔여 "+money(before)+" → "+money(after);
  const otherTax=used?used.tax:0;
  if([original.tax,row.tax,otherTax].every(n=>Number.isSafeInteger(n)&&n>=0)){
    const taxLeft=original.tax-otherTax;
    if(taxLeft>=row.tax)text+=" · 반품 가능 세액 "+money(taxLeft-row.tax)+"원 → "+money(taxLeft)+"원";
  }
  if(op==="discard"&&Number.isSafeInteger(original.remaining)&&original.remaining>=0){
    const label=original.kind==="sale"?"미수금":"미지급금";
    text+=" · 원전표 "+label+" "+money(original.remaining)+"원 변동 없음";
  }
  if(original.movement_id||row.movement_id){
    if(!original.movement_id||!row.movement_id||!moves)return "";
    const index=recoveryIndex(moves,others);
    const restored=index.choices(original.movement_id,row.movement_id)[0];
    if(!restored||restored.free<row.quantity)return "";
    const free=index.available(original.movement_id);
    text+=" · 회수분 중 반입 가능 "+money(Math.min(before,free-row.quantity))+" → "+
      money(Math.min(after,free))+" · 물류 재고 변동 없음";
  }
  return text;
}

export function returnOutstandingPreview(original,gross,credit=null){
  if(!original||original.reversal_id||!["sale","purchase"].includes(original.kind)||
     original.remaining==null||original.remaining<0||!(gross>0))return "";
  const balance=BigInt(original.remaining),amount=BigInt(gross);
  const reduction=amount>balance?balance:amount;
  if(credit!=null&&amount-BigInt(credit)!==reduction)
    return "원전표 미결 잔액이 변경되었습니다. 반품 감액과 결제분을 다시 확인하세요.";
  const label=original.kind==="sale"?"미수금":"미지급금";
  return "원전표 "+label+" "+money(balance)+"원 → 확정 후 예상 "+money(balance-reduction)+"원";
}

// Pending allocations reserve capacity but do not create a refundable payment.
export function returnPendingPreview(original,gross,pending,currentCredit=null){
  if(!original||original.reversal_id||!trades.includes(original.kind)||original.remaining==null||
     original.remaining<0||!(gross>0)||!(pending>0))return "";
  const remaining=BigInt(original.remaining);
  const after=gross>=remaining?0n:remaining-BigInt(gross);
  let reserved=BigInt(pending);
  if(currentCredit!=null){
    const reduction=BigInt(gross)-BigInt(currentCredit);
    if(reduction!==remaining-after)return "";
    reserved-=reduction;
  }
  return pendingCapacityText(original,after,reserved);
}

function pendingCapacityText(original,after,reserved){
  if(reserved<=0n)return "";
  if(reserved>after)return "기존 초안이 예상 미결액을 "+money(reserved-after)+"원 초과합니다. 확정 순서와 초안 금액을 확인하세요.";
  return "기존 초안 "+money(reserved)+"원 제외 후 추가 "+(original.kind==="sale"?"수금":"지급")+
    " 가능 "+money(after-reserved)+"원";
}

export function returnScheduleText(original,plan,gross,credit=null){
  if(!original||!plan?.amount||plan.entry_id!==original.id||original.reversal_id||
      !["sale","purchase"].includes(original.kind)||!(original.remaining>0)||!(gross>0))return "";
  const balance=BigInt(original.remaining),after=gross>=balance?0n:balance-BigInt(gross);
  const label=original.kind==="sale"?"수금":"지급";
  if(credit!=null&&BigInt(gross)-BigInt(credit)!==balance-after)
    return "원전표 미결 잔액과 반품 초안의 감액이 맞지 않습니다. "+label+" 예정과 결제분 처리를 다시 확인하세요.";
  const action=after===0n?"미결이 없어 진행 일정에서 제외됩니다.":
    (BigInt(plan.amount)>after?"예정액이 예상 잔액보다 "+money(BigInt(plan.amount)-after)+"원 큽니다. ":"")+
    "확정 후 일정을 재확인하세요.";
  return "기존 "+label+" 예정 "+plan.planned_on+" · "+money(plan.amount)+"원 · 미결 "+money(balance)+
    "원 → 확정 후 예상 "+money(after)+"원 · "+action;
}

export function lastReturnActivity(row,entries){
  return linkedTradeRows(row,entries).reduce((last,line)=>{
    const day=line.reversed_on||line.trade_date;
    return line.state==="posted"&&day>last?day:last;
  },row.trade_date);
}

export function returnReversalLimits(row,entries){
  if(!["sale_return","purchase_return"].includes(row?.kind))return {};
  const uses=linkedTradeRows(row,entries);
  const active=uses.filter(e=>!e.reversal_id);
  const latest=uses.map(e=>e.reversed_on).filter(Boolean).sort().at(-1);
  const blocked=active.length?"연결된 환불·차감 초안이나 확정 전표를 먼저 정리하세요. "+
    active.slice(0,3).map(e=>(e.state==="draft"?"초안 ":"확정 ")+e.reference).join(" · ")+
    (active.length>3?" 외 "+(active.length-3)+"건":""):"";
  return {latest,blocked,active};
}

export function returnReversalSchedule(original,plan,row,entries){
  if(!original?.id||original.reversal_id||original.remaining<0||original.gross==null||
      original.remaining==null||!["purchase","sale"].includes(original.kind)||
      row.kind!==original.kind+"_return"||row.target_id!==original.id||
      row.party_id!==original.party_id||row.state!=="posted"||row.reversal_id)return "";
  const {latest,blocked}=returnReversalLimits(row,entries);
  if(blocked)return blocked;
  const dateHint=latest?" · 연결된 환불·차감의 마지막 취소일("+latest+")부터 반품을 취소할 수 있습니다.":"";
  const restored=BigInt(row.gross)-BigInt(row.credit_amount||0);
  if(restored<0n||row.credit_amount<0)return "";
  const after=BigInt(original.remaining)+restored;
  if(after>BigInt(original.gross))return "";
  const pending=linkedTradeRows(original,entries).reduce((sum,e)=>e.state==="draft"?
    sum+BigInt(e.gross)-BigInt(e.credit_amount||0):sum,0n);
  const capacity=pendingCapacityText(original,after,pending);
  const details=(row.credit_amount>0?" · 결제분 "+money(row.credit_amount)+"원은 복원액에서 제외됩니다.":"")+
    (capacity?" · "+capacity:"")+dateHint;
  if(!plan?.amount){
    const label=original.kind==="sale"?"미수금":"미지급금";
    return "원전표 "+label+" "+money(original.remaining)+"원 → 취소 후 예상 "+money(after)+"원"+details;
  }
  if(plan.entry_id!==original.id||restored===0n)return "";
  const action=needsReview(plan,Number(after),pending)?"취소 후 일정을 재확인하세요.":
    "취소 후 미결 잔액과 초안 금액이 일정 등록 당시와 일치합니다.";
  return "기존 "+(original.kind==="sale"?"수금":"지급")+" 예정 "+plan.planned_on+" · "+money(plan.amount)+
    "원 · 미결 "+money(original.remaining)+"원 → 취소 후 예상 "+money(after)+"원 · "+action+details;
}

export function returnImpact(kind,gross,tax,undo=false,quantity,unit=""){
  return formatReturnImpact(kind,gross,tax,undo,quantity,unit,text=>text);
}

// Keep units (including text such as "100원권") outside monetary markup.
export function returnImpactHTML(kind,gross,tax,undo=false,quantity,unit=""){
  return formatReturnImpact(kind,gross,tax,undo,quantity,esc(unit),text=>amountHTML(text,true));
}

function formatReturnImpact(kind,gross,tax,undo,quantity,unit,format){
  if(kind!=="sale_return"&&kind!=="purchase_return")return null;
  const side=kind==="sale_return"?"매출":"매입";
  const amount=value=>format((value===0n?"":undo?"+":"-")+money(value)+"원");
  const sum=BigInt(gross),vat=BigInt(tax);
  const change=/^[1-9]\d*$/.test(String(quantity))?
    side+"수량 "+(undo?"+":"-")+money(quantity)+unit+" · ":"";
  return {
    total:side+(undo?" 감액 취소":" 감액")+" 합계 "+amount(sum),
    detail:change+"공급가액 "+amount(sum-vat)+" · 세액 "+amount(vat)
  };
}

// This is the unallocated portion of the original line, independent of cash settlements.
function returnBalance(original,used){
  const left=original.quantity-(used?.quantity||0);
  const tax=original.tax-(used?.tax||0);
  if(!Number.isSafeInteger(left)||left<0||tax<0)return;
  const supply=BigInt(original.price)*BigInt(left);
  return {left,tax,supply,total:supply+BigInt(tax)};
}

function returnTaxSplit(used,separator){
  if(!used?.pending||!Number.isSafeInteger(used.pendingTax))return "";
  return "확정 세액 "+money(used.tax-used.pendingTax)+"원"+separator+"초안 세액 "+money(used.pendingTax)+"원";
}

export function returnBalanceText(original,used){
  if(!used?.quantity)return "";
  const balance=returnBalance(original,used);
  if(!balance?.left)return "";
  const {left,tax,supply,total}=balance;
  const side=original.kind==="sale"?"반입":"반출";
  const split=returnTaxSplit(used," · ");
  return side+" 확정 "+money(used.quantity-used.pending)+(used.pending?" · 반품 초안 "+money(used.pending)+" 제외":"")+
    (split?" · "+split:"")+
    " · 원전표 잔여 "+money(left)+" · 공급가액 "+money(supply)+"원 · 잔여 세액 "+money(tax)+
    "원 · 잔여 합계 "+money(total)+"원"+(original.movement_id?" (회수 수량 별도 확인)":"");
}

// Project the unused original line, not the cash balance or a warehouse receipt.
export function returnRemainderText(original,used,quantity,tax){
  if(returnLineTax(original,used,quantity)===""||!/^\d{1,12}$/.test(tax)||
    returnTaxIssue(original,used,quantity,tax))return "";
  const next=returnBalance(original,{
    quantity:(used?.quantity||0)+Number(quantity),tax:(used?.tax||0)+Number(tax)
  });
  return next?.left?"반품 후 원전표 잔여 수량 "+money(next.left)+" · 잔여 공급가액 "+money(next.supply)+"원 · 잔여 세액 "+money(next.tax)+
    "원 · 잔여 합계 "+money(next.total)+"원":"반품 후 원전표 잔여 수량 0 · 전량 반품";
}

function returnTaxCalculation(original,used,quantity){
  const left=original.quantity-(used?.quantity||0);
  const tax=original.tax-(used?.tax||0);
  if(!/^\d{1,8}$/.test(quantity)||!Number(quantity)||Number(quantity)>left||tax<0)return null;
  if(Number(quantity)===left)return {value:tax,final:true};
  const count=BigInt(original.quantity);
  const rounded=Number((BigInt(original.tax)*BigInt(quantity)+count/2n)/count);
  return {value:Math.min(tax,rounded),rounded};
}

export function returnLineTax(original,used,quantity){
  return returnTaxCalculation(original,used,quantity)?.value??"";
}

export function returnTaxBasis(original,used,quantity,entered){
  const calc=returnTaxCalculation(original,used,quantity);
  if(!calc||entered!==String(calc.value)||!original.tax)return "";
  const base="원세액 "+money(original.tax)+"원";
  if(calc.final){
    if(!used?.quantity)return "";
    const previous=returnTaxSplit(used," − ")||"기존 반품 세액 "+money(used.tax)+"원";
    return "마지막 수량 · "+base+" − "+previous+" = "+money(calc.value)+"원";
  }
  return base+" × "+money(quantity)+" / "+money(original.quantity)+" · 반올림 "+money(calc.rounded)+"원"+
    (calc.rounded>calc.value?" · 잔여 세액 한도 "+money(calc.value)+"원":"");
}

// Keep only the last valid override, scoped to this dialog and recovery.
export function manualReturnTax(original,used,qty,tax){
  const calculated=returnLineTax(original,used,qty);
  if(calculated===""||!/^\d{1,12}$/.test(tax)||Number(tax)===calculated||
    returnTaxIssue(original,used,qty,tax))return null;
  return {quantity:Number(qty),tax:Number(tax)};
}

// A refresh can turn the last return into a partial one. Keep the valid
// amount in place and offer the new basis only for a retained calculation.
export function retainedReturnTax(original,used,quantity,entered,manual){
  if(manual&&manual.quantity===Number(quantity)&&manual.tax===Number(entered))return null;
  if(!manualReturnTax(original,used,quantity,entered))return null;
  return returnLineTax(original,used,quantity);
}

export function returnTaxHistory(manual,quantity,entered,calculated){
  if(!manual||calculated===""||!/^\d{1,12}$/.test(entered))return "";
  if(manual.quantity===Number(quantity)&&manual.tax===Number(entered))
    return "직접 입력한 세액 적용 중 · 수량 기준 "+money(calculated)+"원";
  // Refresh preserves the input. A new balance may change only the suggested tax.
  const status=Number(entered)===calculated?"수량 기준 세액 "+money(calculated)+"원으로 재계산":
    "현재 입력 세액 "+money(entered)+"원 · 수량 기준 "+money(calculated)+"원";
  return status+" · 이전 수량 "+money(manual.quantity)+" · 수기 세액 "+money(manual.tax)+"원";
}

export function excessReturnLimit(quantity,max){
  if(!/^\d{1,8}$/.test(quantity)||!/^\d{1,8}$/.test(max)||Number(max)<1||Number(quantity)<=Number(max))return "";
  return String(Number(max));
}

// A zero maximum alone can also mean a failed recovery lookup. Only show a
// zero balance after reconciling the original line with every active return.
export function exhaustedReturnBalance(original,used,unit=""){
  if(!["sale","purchase"].includes(original?.kind)||!Number.isSafeInteger(original.quantity)||
      original.quantity<1||used?.quantity!==original.quantity||!Number.isSafeInteger(used.pending)||
      used.pending<0||used.pending>used.quantity)return null;
  const side=original.kind==="sale"?"반입":"반출";
  const parts=["원전표 "+money(original.quantity)+unit,side+" 확정 "+money(used.quantity-used.pending)+unit];
  if(used.pending)parts.push("반품 초안 "+money(used.pending)+unit+" 제외");
  return {label:"반품 가능 수량 0"+unit,detail:parts.join(" · ")};
}

// Label the input with its effective cap, which can be smaller than the
// original line balance. A pending or failed refresh invalidates the old cap.
export function returnQuantityLabel(max,unit=""){
  return "반품 수량 · "+(/^[1-9]\d{0,7}$/.test(max)?"최대 "+money(max)+unit:"한도 확인 필요");
}

// Only a selected recovery can further restrict the original line's draft limit.
// Warehouse availability affects the suggested adjustment, never this warning.
export function returnQuantityExcessText(quantity,max,remaining,unit=""){
  const limit=excessReturnLimit(quantity,max);
  if(!limit)return "";
  const source=Number(limit)<remaining?"선택한 회수분":"원전표";
  return source+" 잔여 "+money(limit)+unit+" · "+money(Number(quantity)-Number(limit))+unit+" 초과";
}

// The last return closes the original line, not just the selected recovery.
// Earlier partial returns may have had a manually adjusted tax amount.
export function returnTaxIssue(original,used,quantity,tax){
  const suggested=returnLineTax(original,used,quantity);
  if(suggested===""||!/^\d{1,12}$/.test(tax))return null;
  const left=original.quantity-(used?.quantity||0),available=original.tax-(used?.tax||0);
  if(Number(quantity)===left&&Number(tax)!==available){
    return {suggested,message:"남은 수량을 모두 반품하려면 세액 "+money(available)+"원을 입력하세요."};
  }
  if(Number(tax)>available){
    return {suggested,message:"반품 세액이 원전표의 잔여 세액 "+money(available)+"원을 초과합니다."};
  }
  return null;
}

// Picking the same original again should keep the selected recovery, not the largest one.
export function initialRecoveryFor(rows,original,preferred){
  if(preferred?.original===original){
    const match=rows.find(row=>row.action_id===preferred.action);
    if(match)return match;
  }
  return rows[0];
}

export function recoverySummary(rows,remaining,selected=rows[0],unit=""){
  if(!rows.length||!Number.isSafeInteger(remaining)||remaining<=0)return "";
  let total=0,largest=0;
  for(const {free} of rows){
    if(!Number.isSafeInteger(free)||free<=0)return "";
    total+=free;
    largest=Math.max(largest,free);
  }
  const summary="회수 "+money(rows.length)+"건 · 반입 가능 합계 "+money(Math.min(remaining,total))+
    " · 한 번에 최대 "+money(Math.min(remaining,largest));
  const index=rows.indexOf(selected);
  if(rows.length===1||index<0)return summary;
  return summary+"\n다음 화면 · 회수 "+(index+1)+"/"+rows.length+
    " · 입력 한도 "+money(Math.min(remaining,selected.free))+unit;
}

export function recoveryRemainder(rows,id,remaining,quantity){
  const index=rows.findIndex(row=>row.action_id===id);
  if(index<0||!/^\d{1,8}$/.test(quantity)||Number(quantity)<1)return "";
  const free=rows[index].free;
  if(!Number.isSafeInteger(free)||!Number.isSafeInteger(remaining)||quantity>Math.min(free,remaining))return "";
  const selected=rows.length>1?"선택 회수 "+(index+1)+"/"+rows.length:"선택 회수";
  return "초안 저장 후 예상 · "+selected+" 잔여 "+money(free-quantity)+" · 원매출 잔여 "+money(remaining-quantity);
}

function returnSourceMatches(r,kind,scope,moves){
  return r&&r.kind+"_return"===kind&&trades.includes(r.kind)&&r.state==="posted"&&
    !r.reversal_id&&r.quantity>0&&(!r.movement_id||moves)&&(!scope||scope===r.party_id);
}

export function hasReturnSource(data,kind,scope){
  const rows=data.finance.entries,used=returnAllocations(rows);
  let recoveries;
  return rows.some(r=>returnSourceMatches(r,kind,scope,data.fulfilment)&&
    r.quantity>(used.get(r.id)?.quantity||0)&&
    (!r.movement_id||(recoveries??=recoveryIndex(data.fulfilment,rows)).available(r.movement_id)>0));
}

// A recovery can serve several earlier shipments. Count its free units once
// per candidate, and leave the actual assignment to the locked server check.
export function recoveryIndex(moves,entries){
  const used=new Map(),ships=new Map(),groups=new Map();
  const lastAllocated=new Map();
  for(const e of entries){
    if(e.movement_id&&!e.reversal_id&&["draft","posted"].includes(e.state))
      used.set(e.movement_id,(used.get(e.movement_id)||0)+e.quantity);
  }
  const key=m=>[m.reservation_id,m.party_id,m.sku_id].join("/");
  for(const m of moves||[]){
    if(!m.action_id||!m.reservation_id||!m.party_id||!m.sku_id||!m.created_at)continue;
    if(m.operation==="ship")ships.set(m.action_id,m);
    if(m.operation!=="return")continue;
    const free=m.quantity-(used.get(m.action_id)||0);
    const group=key(m);
    if(free<=0){
      if(m.quantity>0&&(!lastAllocated.has(group)||lastAllocated.get(group)<m.created_at))
        lastAllocated.set(group,m.created_at);
      continue;
    }
    if(!groups.has(group))groups.set(group,[]);
    groups.get(group).push({...m,free});
  }
  // Keep the original chronological order in the picker, including equal timestamps.
  for(const rows of groups.values()){
    rows.sort((a,b)=>a.created_at===b.created_at?0:a.created_at<b.created_at?-1:1);
    let sum=0;
    for(let i=rows.length-1;i>=0;i--){
      sum+=rows[i].free;
      rows[i].total=sum;
    }
  }
  function match(id){
    const ship=ships.get(id);
    const rows=ship?groups.get(key(ship))||[]:[];
    let first=0,end=rows.length;
    while(first<end){
      const i=Math.floor((first+end)/2);
      if(rows[i].created_at<ship.created_at)first=i+1;
      else end=i;
    }
    return {rows,first};
  }
  return {
    line:id=>ships.get(id)?.line_ref,
    unavailableReason(id){
      const ship=ships.get(id);
      if(!ship)return "연결 출고 내역 확인 필요";
      const {rows,first}=match(id);
      if(rows[first])return "";
      const latest=lastAllocated.get(key(ship));
      return latest&&latest>=ship.created_at?"회수분 전량 배정":"출고 후 회수 내역 없음";
    },
    available(id){
      const {rows,first}=match(id);
      return rows[first]?.total||0;
    },
    choices(id,only){
      const {rows,first}=match(id);
      const matches=rows.slice(first);
      return only?matches.filter(m=>m.action_id===only):matches;
    }
  };
}

export function movementDateChoice(move,date,min,today,periods,party,kind){
  const day=move?.moved_on;
  if(!tradeWeekday(day)||!tradeWeekday(min)||!tradeWeekday(today))return null;
  const label=move.operation==="ship"?"출고일":"회수일";
  const earliest=day>min?day:min;
  if(date===day&&day===today&&min<=day)return null;
  const later=earliest>day;
  const text=label+" "+day+(later?" · 원매출일 "+earliest+"부터 입력 가능":
    date&&date!==day?" · 거래일과 다릅니다.":"");
  if(earliest>today||date===earliest&&earliest===today)return {text,label:"",value:""};
  const value=date===earliest?today:earliest;
  if(closedTradePeriod(periods,party,kind,value))
    return {text:text+" · "+value+" 정산 마감으로 적용 불가",label:"",value:""};
  return {text,label:(date===earliest?"오늘":later?"원매출일":label)+" 적용",value};
}
export function closedTradePeriod(periods,party,kind,day){
  const side=kind?.replace(/_return$/,"");
  if(!party||!trades.includes(side)||!tradeWeekday(day))return;
  return periods?.find(p=>p.party===party&&p.side===side&&p.start<=day&&day<=p.end);
}
export function journalReturnDateChoice(periods,party,kind,day,min,today,original=min){
  if(!["sale_return","purchase_return"].includes(kind)||!party||
      ![day,min,today].every(value=>tradeWeekday(value))||min>today)return null;
  const target=day<min?min:today;
  if(target===day||closedTradePeriod(periods,party,kind,target))return null;
  return {text:"실제 반품일이 "+target+"인 경우에만 변경하세요.",
    label:target===today?"오늘로 변경":min>original?"회수일로 변경":"원전표 거래일로 변경",value:target};
}
export function closedDateChoice(periods,party,kind,day,today){
  if(!trades.includes(kind))return;
  // null suppresses even a carried date shortcut. undefined keeps the normal date hint.
  if(!tradeWeekday(today)||closedTradePeriod(periods,party,kind,today))return null;
  if(!closedTradePeriod(periods,party,kind,day))return;
  if(day>=today)return null;
  return {text:"마감된 거래일입니다. 실제 거래일이 오늘인 경우에만 변경하세요.",label:"오늘로 변경",value:today};
}

export function copiedTradeDateChoice(periods,original,party,kind,day,today){
  if(!original||original.party_id!==party||original.kind!==kind||!["purchase","sale"].includes(kind))return;
  const source=original.trade_date;
  if(!tradeWeekday(source)||!tradeWeekday(today)||source>=today)return;
  const target=day===today?source:day===source?today:null;
  if(!target||closedTradePeriod(periods,party,kind,target))return;
  return {text:"원전표 거래일 "+source+" · 복사 일자 "+day,
    label:target===today?"오늘로 변경":"원전표 거래일로 변경",value:target};
}
export function entryDateWarning(validity,max,label="거래일"){
  if(validity.badInput)return label+"의 연도와 월, 일을 확인하세요.";
  if(validity.valueMissing)return label+"을 입력하세요.";
  if(validity.rangeOverflow)return label+"은 "+max+"까지 입력할 수 있습니다.";
  return "";
}

export function needsSlipItemReview(name,{sku,costType,kind},direct=false){
  const tradeStep=trades.includes(kind?.value)&&(direct&&name==="memo"||
    ["slipCategory","paymentMethod","planBook","manualStock"].includes(name));
  return (["qty","price","tax"].includes(name)||tradeStep)&&!!pendingSlipItem(sku)&&!costType?.value;
}

const slipDateChoices=["slipCategory","paymentMethod","planBook","returnMode","manualStock"];

export function needsSlipDateReview(name,fields,reviewMemo=false,wholeSettlement=false){
  const date=fields.date;
  if(!date||date.disabled||date.readOnly||date.hidden)return false;
  // A pointer or F11 can skip the date and jump straight to a payment or stock choice.
  const choice=slipDateChoices.includes(name)&&fields[name];
  const detailStep=["qty","price","tax"].includes(name)||(reviewMemo&&name==="memo")||
    (choice&&!choice.disabled&&!choice.hidden&&!choice.readOnly);
  // Enter can start from a selected item or charge after a pointer jump.
  if(name==="sku"||name==="costType"){
    const field=fields[name];
    return !!field&&!field.disabled&&!field.hidden&&!field.readOnly&&
      (name==="costType"||!!field.value)&&!!fields.party?.value&&
      trades.includes(fields.kind?.value)&&!date.validity.valid;
  }
  if(fields.returnMode&&(detailStep||name==="movement"))return !date.validity.valid;
  // Whole vouchers display the allocated total without an editable price or kind.
  if(wholeSettlement&&fields.book?.value&&!fields.book.disabled&&["reference","memo"].includes(name))
    return !date.validity.valid;
  // Linked receipts and payments have different full and quick field orders.
  // Neither path may skip the original trade or book opening date limit.
  if(linkedPaymentFields(fields)&&["reference","memo","slipCategory","price"].includes(name))
    return !date.validity.valid;
  if(detailStep){
    const kind=fields.kind?.value;
    if(trades.includes(kind))return !!fields.party?.value&&!date.validity.valid;
    if(["income","expense"].includes(kind))return !!fields.book?.value&&!date.validity.valid;
  }
  if(name==="book"||name==="kind"&&["income","expense"].includes(fields.kind?.value))
    return !!fields.book?.value&&!date.validity.valid;
  return (name==="party"||name==="kind")&&!!fields.party?.value&&
    trades.includes(fields.kind?.value)&&!date.validity.valid;
}

export function tradeDateReview(periods,party,kind,day,min,reversal=false){
  if(min&&tradeWeekday(day)&&day<min){
    const label=reversal?"취소일은 원전표 거래일 ":kind?.endsWith("_return")?
      "원거래와 회수 일자를 확인하세요. ":"출고일을 확인하세요. ";
    return {warning:label+min+" 당일 또는 이후로 선택하세요."};
  }
  const period=closedTradePeriod(periods,party,kind,day);
  const warning=period?(period.side==="sale"?"매출":"매입")+" 정산 마감 ("+
    period.start+" ~ "+period.end+")으로 "+(reversal?"취소":"저장")+"할 수 없습니다.":"";
  return {period,warning};
}
const periodReviewFields='<p class="baljuWarning" data-closed-period role="status" hidden><span></span> <button type="button">마감 다시 확인</button> <small></small></p>';
const field = (key,label,type="text",value="",max=64) =>
  `<label>${label}<input required name="${key}" type="${type}" value="${esc(value)}" maxlength="${max}"
  ${type==="date"?'max="'+kstDate()+'"':""} ${type==="number"?
    'step="1" min="'+(key==="opening"?-999999999999:key==="tax"?0:1)+'" max="'+(key==="qty"?99999999:999999999999)+'"':""}></label>`;
export function reversalArchiveReview(finance,group){
  const versions={},details=[];
  let returnIds;
  if(!finance.revisions.length||!group.some(e=>e.kind==="sale"||e.kind==="sale_return"))return {versions,notice:""};
  const rows=journalStatementRows(finance,group.map(e=>({id:e.id,factor:1})));
  for(const row of rows){
    const saved=journalArchive(row);
    if(!saved)continue;
    versions[row.sale.id]=saved.sheet.revision;
    const live=row.sheet.lines.slice(1);
    const current=saved.gross+saved.difference;
    const returned=group.find(e=>e.kind==="sale_return"&&e.target_id===row.sale.id);
    const included=returned?(saved.sheet.lines.some(e=>e.id===returned.id)?" · 이번 반입 포함":" · 이번 반입 미포함"):"";
    // Statement totals include tax. Cash settlements and remaining credit do not change them.
    let projected=null;
    if(returned&&group.length===1&&!returnReversalLimits(returned,finance.entries).blocked){
      const target=live.find(e=>e.id===returned.id);
      if(target){
        projected=current+BigInt(target.gross);
        returnIds=live.map(e=>e.id).sort();
      }
    }else if(!returned&&!live.length&&group.some(e=>e.id===row.sale.id)&&
        !linkedTradeRows(row.sale,finance.entries).some(e=>!e.reversal_id)){
      projected=0n;
    }
    const total=(label,value)=>`<div><span>${label}</span><b>${amountHTML(value,true)}</b></div>`;
    details.push(`<section data-archive-review>
      <div><strong>${esc(row.sale.reference)} · ${saved.sheet.revision}차</strong>${included}
        <button type="button" data-review-archive="${esc(row.sale.id)}" aria-haspopup="dialog"
          aria-label="${esc(row.sale.reference)} 명세서 최근 보관본 보기">보관본 보기</button></div>
      ${total("보관 합계",saved.gross)}${total("현재 전표 합계",current)}
      ${projected===null?"":total("취소 후 예상",projected)+total("예상 − 보관",projected-saved.gross)}
    </section>`);
  }
  const notice=details.length?`<div class="baljuWarning" data-archived-sales>
    <strong>취소해도 거래명세서 보관본은 남습니다.</strong>${details.join("")}
    재발행 전 거래명세서 대장에서 보관 이력을 확인하세요.</div>`:"";
  return {versions,notice,returnIds};
}
function reversalFields(finance,group,decision){
  const {notice,versions,returnIds}=reversalArchiveReview(finance,group);
  if(notice)decision.statementVersions=versions;
  if(returnIds)decision.statementReturns=returnIds;
  return notice+slipDateEntry(slipDateField("취소일",kstDate()),"취소일")+periodReviewFields+field("reason","취소 사유","text","",160);
}
const opts = (items,id) => items.map(([k,v]) =>
  `<option value="${esc(k)}" ${id===k?"selected":""}>${esc(v)}</option>`).join("");
const select = (key,label,items,id) => `<label>${label}<select required name="${key}">
  <option value="">선택</option>${opts(items,id)}</select></label>`;
const btn = (key,label,primary=false) =>
  `<button type="button" data-fin="${key}"${tradeAttribute(key)} class="${primary?"primary":""}">${label}</button>`;
const partyLabel = p => p.name+" · "+p.code+" · "+({sale:"매출처",purchase:"매입처"}[p.trade_side]||"기존·미분류");
const costs = {shipping:"배송비",fee:"수수료"};
const paymentNames={cash:"현금",bank:"은행"};
// The API orders activity newest first and calculates running balances after
// reversals. Read the full snapshot here, never the filtered ledger or drafts.
function cashChange(kind,amount){
  return ["receipt","income","purchase_refund"].includes(kind)?amount:
    ["payment","expense","sale_refund"].includes(kind)?-amount:null;
}

// A manual cash amount can survive both a direction switch and a book search.
export function cashEntryReview(previous,kind,book,value){
  if(!["income","expense"].includes(kind)||!/^\d{1,12}$/.test(value)||!Number(value))
    return {basis:null,warning:""};
  const amount=Number(value);
  const basis=previous?.amount===amount?{...previous,book:previous.book||book}:{amount,kind,book};
  const changes=[];
  if(basis.kind!==kind)changes.push(kinds[basis.kind]+" → "+kinds[kind]);
  if(book&&basis.book!==book)changes.push("입출금 장부 변경");
  return {basis,warning:changes.length?changes.join(" · ")+" · 이전 금액 "+money(amount)+"원과 적요를 확인하세요.":""};
}

export function cashReportHint(books,id){
  const book=id&&books.find(b=>b.id===id);
  if(!book||!books.some(b=>reportBookClass(b)!=="unclassified"))return "";
  return "일일 보고 구분 · "+({cash:"현금",deposit:"예금",unclassified:"미분류"})[reportBookClass(book)];
}

export function cashBookPreview(book,kind,value,op="post",scope="이 전표만"){
  if(book?.balance==null||!["post","reverse"].includes(op)||!/^\d{1,12}$/.test(String(value)))return "";
  const amount=BigInt(value);
  if(!amount)return "";
  const delta=cashChange(kind,op==="reverse"?-amount:amount);
  if(delta===null)return "";
  return "장부 잔액 "+money(book.balance)+"원 → "+(op==="reverse"?"취소":"확정")+
    " 후 예상 "+money(BigInt(book.balance)+delta)+"원 · "+scope+" 반영";
}

export function plannedBookPreview(book,kind,rows,totalsReady=true){
  if(book?.balance==null||!["purchase","sale"].includes(kind))return "";
  if(!totalsReady)return "장부 잔액 "+money(book.balance)+"원 · 전체 기간 확정 기준 · 원본 금액 대조 후 예상 잔액을 표시합니다.";
  if(dueDraftIssue(rows))return "";
  const total=BigInt(dueTotal(rows));
  if(!total)return "";
  const incoming=kind==="sale";
  const after=BigInt(book.balance)+(incoming?total:-total);
  return "장부 잔액 "+money(book.balance)+"원 · 전체 기간 확정 기준 · 이 전표 "+money(total)+
    "원 전액 "+(incoming?"수금":"지급")+" 시 예상 "+money(after)+"원 · 결제 미반영";
}

export function voucherBookPreview(book,kind,parts,total,op="post"){
  if(!book?.id||!["receipt","payment"].includes(kind)||!parts.length)return "";
  const targets=new Set();
  let sum=0n;
  for(const {target,amount} of parts){
    if(!target||targets.has(target)||!Number.isSafeInteger(amount)||amount<=0)return "";
    targets.add(target);
    sum+=BigInt(amount);
  }
  if(String(sum)!==String(total))return "";
  return cashBookPreview(book,kind,sum,op,"배정 "+parts.length+"건 합계 "+money(sum)+"원");
}

export function voucherDecisionPreview(books,rows,op){
  const split=!!rows[0]?.receipt_group;
  const key=split?"receipt_group":"settlement_group";
  const head=rows.find(r=>r.id===rows[0][key]);
  if(!head?.id||!head.party_id||
    (split&&(rows.length<2||rows.length>50||head.kind!=="receipt"||!head.bank_ref))||
    (!split&&head.settlement_count!=null&&head.settlement_count!==rows.length)||
    new Set(rows.map(r=>r.id)).size!==rows.length||
    rows.some(r=>!r.id||r[key]!==head.id||r.party_id!==head.party_id||r.trade_date!==head.trade_date||
      (split&&(r.settlement_group||r.bank_ref!==head.bank_ref))||
      !Number.isSafeInteger(r.gross)||r.kind!==head.kind||r.book_id!==head.book_id||r.reversal_id||
      r.state!==(op==="post"?"draft":"posted")))return "";
  return voucherBookPreview(books.find(b=>b.id===head.book_id),head.kind,
    rows.map(r=>({target:r.target_id,amount:r.gross})),settlementTotal(rows),op);
}

const settlementTotal=group=>group.reduce((n,e)=>n+BigInt(e.gross),0n);
export function allocationScopeText(outside){
  if(!outside.length)return "";
  return "조회 범위 밖의 배정 "+outside.length+"건("+money(settlementTotal(outside))+
    "원)도 전체 처리 금액에 포함됩니다.";
}

export function allocationBreakdown(group,row){
  const amount=value=>money(BigInt(sign(row))*BigInt(value))+"원";
  return [amount(settlementTotal(group)),...group.map(e=>
    (group.length>1&&e.id===row.id?"선택 ":"")+e.target+" "+amount(e.gross))].join(" · ");
}

// Review values are the face amounts of the selected documents. The balance
// preview below them carries the direction of a posting or reversal.
export function groupAmountTotal(label,total){
  return `<p id="gross" data-decision-total><strong>${esc(label)} ${amountHTML(total,true)}</strong></p>`;
}

export function previousPriceHTML(basis,price){
  if(!basis)return "이전 확정 거래 없음";
  const gap=price-basis.price;
  return esc(basis.trade_date+" "+basis.reference)+" · "+amountHTML(basis.price,true)+
    (!price?"":gap?" · 차이 "+amountHTML((gap>0?"+":"")+gap,true):" · 동일 단가")+
    (basis.reversal_id?" (이후 취소)":"");
}

export function manualLineAmounts(row){
  return `<div data-group-breakdown>${money(row.quantity)} × ${amountHTML(row.price,true)} + 세액 ${amountHTML(row.tax,true)}</div>`;
}

export function allocationDecisionText(group,id){
  const index=group.findIndex(e=>e.id===id);
  if(index<0||group.length<2)return "";
  const selected=BigInt(group[index].gross),total=settlementTotal(group);
  return "선택 "+(index+1)+"번 "+money(selected)+"원 · 나머지 "+(group.length-1)+"건 "+
    money(total-selected)+"원 · 전체 처리 금액 "+money(total)+"원";
}

export function slipBookBalance(finance,entries,id,cash){
  if(!id)return "";
  if(cash){
    const balance=finance.books.find(b=>b.id===id)?.balance;
    return balance==null?"":"장부 잔액 "+money(balance)+"원";
  }
  // A return refresh can include a new receipt/payment that is absent from
  // the opening entry index. Resolve activity against the same snapshot.
  if(!Array.isArray(finance.activity))return "";
  if(!entries){
    if(!Array.isArray(finance.entries))return "";
    entries=new Map(finance.entries.map(entry=>[entry.id,entry]));
  }
  for(const row of finance.activity){
    const entry=entries.get(row.id);
    if(!entry)return "";
    if(entry.party_id!==id)continue;
    if(row.ar_balance==null||row.ap_balance==null)return "";
    return "미수 "+money(row.ar_balance)+"원 · 미지급 "+money(row.ap_balance)+"원";
  }
  return "미수 0원 · 미지급 0원";
}

// Annotate only the books already eligible for this transaction, without changing order or selection.
export function paymentBookOptions(books,primaryBooks,party){
  const primary=party&&primaryBooks?.[party];
  return books.map(b=>[b.id,bookLabel(b)+(primary&&b.id===primary?" · 주결제 장부":"")]);
}

export function paymentBooks(books,method,date){
  return books.filter(b=>(!date||b.opening_date<=date)&&(method==="bank"||method==="cash"&&!b.feed));
}

// A book's opening date is a limit, never a replacement for the entered date.
export function paymentBookReset(book,day){
  const reason=cashOpeningHint(day,book?.opening_date);
  return reason?bookLabel(book)+" · "+reason+" 결제장부 선택을 해제했습니다.":"";
}

export function firstPaymentDay(books,method){
  return paymentBooks(books,method,"").reduce((first,b)=>
    b.opening_date&&(!first||b.opening_date<first)?b.opening_date:first,"");
}
export function paymentBookIssue(books,method,date){
  if(method==="credit"||paymentBooks(books,method,date).length)return null;
  const first=firstPaymentDay(books,method);
  const name=paymentNames[method];
  if(first)return {target:"date",message:`${name} 장부의 가장 이른 기초일은 ${first}입니다. 거래일이 맞으면 결제방법을 다시 선택하세요.`};
  const message=books.length?
    `사용 가능한 ${name} 장부가 없습니다. 결제방법을 확인하거나 입출금 장부에서 장부를 추가하세요.`:
    "등록된 입출금 장부가 없습니다. 기초관리 → 장부 추가에서 장부를 등록한 뒤 다시 입력하세요.";
  return {target:"paymentMethod",message};
}
const caption = r => (r.factor === -1 ? "취소 · " : "") + kinds[r.kind]+(r.cost_type?" · "+costs[r.cost_type]:"");
const sign = r => r.factor===-1 ? -1 : 1;
// Reuse editable fields only. Posting and inventory choices always start fresh.
export function copyBlockReason(r,cashView){
  if(r?.state!=="posted")return "확정 전표만 가능";
  if(r.factor===-1||r.reversal_id)return "취소 전표";
  if(r.booking_batch||r.balju_order||r.balju_line||r.balju_link)return "발주모아 연결";
  if(r.movement_id)return "물류 수불 연결";
  if(r.bank_ref)return "통장 거래 연결";
  if(r.receipt_group)return "일괄 수금 연결";
  if(r.credit_source_id)return "반품 잔액 연결";
  if(r.target_id)return "원전표 연결";
  if(r.cost_type&&(!Object.hasOwn(costs,r.cost_type)||r.sku_id||r.manual_stock_id||
      r.quantity!==1||!trades.includes(r.kind)))return "비용 항목과 수량 확인 필요";
  const manual=cashView?["income","expense"].includes(r.kind)&&!!r.book_id:
    trades.includes(r.kind)&&!!r.party_id&&!r.book_id;
  return manual?"":"수기 매입·매출 또는 기타 입출금만 가능";
}

export function copyableSlip(r,cashView){
  return !copyBlockReason(r,cashView);
}

export function copiedChargeSummary(row){
  if(!row?.cost_type||!copyableSlip(row,false))return "";
  return costs[row.cost_type]+" · 공급가액 "+money(row.price)+"원 · 세액 "+money(row.tax)+"원 · 합계 "+money(row.gross)+"원";
}

// A statement register lists individual sale lines. Only one complete voucher
// may seed a new draft, even when the list is filtered or sorted differently.
export function statementCopySource(db,sales){
  if(!sales.length||sales.length>10)return null;
  const first=sales[0],ids=new Set(sales.map(e=>e.id));
  if(ids.size!==sales.length||!db.parties.some(p=>p.id===first.party_id&&p.trade_side==="sale"))return null;
  if(sales.some(e=>!copyableSlip(e,false)||e.kind!=="sale"||e.balju_order||e.cost_type||
      e.party_id!==first.party_id||e.trade_date!==first.trade_date||!e.sku_id||
      !db.finance.products.some(p=>p.id===e.sku_id)))return null;
  if(db.finance.entries.some(e=>e.kind==="sale_return"&&ids.has(e.target_id)&&
      (e.state==="draft"||e.state==="posted"&&!e.reversal_id&&e.factor!==-1)))return null;
  if(sales.length===1)return first.manual_group||first.voucher_ref?null:sales;
  if(!first.manual_group||!first.voucher_ref)return null;
  const ordered=voucherDetails(db.finance.entries,first)?.lines;
  return ordered?.length===sales.length&&ordered.every(e=>ids.has(e.id)&&e.voucher_count===sales.length)?ordered:null;
}

// Every selected line must still belong to the same complete sale. The register
// may have been open when another operator entered a return or canceled a sale.
export function statementCopyError(db,fresh,lines){
  for(const line of lines){
    const error=copySourceError(fresh,db,line,false);
    if(error)return error;
  }
  if(!statementCopySource(fresh,lines))
    return "반입 내역이나 원전표 구성을 확인하세요. 장부를 다시 조회하세요.";
  return "";
}

export function journalCopyBook(row){
  const cash=!!row?.book_id;
  return copyableSlip(row,cash)?(cash?"cash":"ledger"):"";
}
function cashBookInfo(db,scope,api,refresh,fromSlip=false){
  if(document.querySelector(fromSlip?"dialog[open]:not(#moneyDialog)":"dialog[open]"))return;
  const books=db.finance.books,write=!fromSlip&&db.permissions.includes("erp_finance_write");
  if(fromSlip&&(!$("moneyDialog")?.open||!books.some(b=>b.id===scope)))return;
  const modal=document.createElement("dialog");
  modal.id="cashBookInfo";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-label","입출금 장부 정보");
  modal.innerHTML=`<h2>입출금 장부 정보</h2>
    <form autocomplete="off"><div class="bookFields">
    <label>장부명<select name="book">${opts(books.map(b=>[b.id,bookLabel(b)]),scope)}</select></label>
    <p data-balance></p>
    <label>장부 번호<input name="bookNo" inputmode="numeric" min="1" max="99999999" step="1" type="number" required></label>
    <label>담당자<input name="manager" maxlength="40"></label>
    <label>일일 보고 구분<select name="reportClass"><option value="">미분류</option><option value="cash">현금</option><option value="deposit">예금</option></select></label>
    <label class="bookMemo">참고사항<input name="note" maxlength="1000"></label>
    <small>장부 번호는 내부 관리용입니다. 계좌번호나 인증정보는 입력하지 마세요.</small>
    <small role="alert"></small></div>
    <div class="buttons"><button type="button" data-close>닫기</button>
      ${write&&books.length?'<button class="primary" type="submit">정보 저장</button>':""}</div></form>`;
  const form=modal.querySelector("form"),f=form.elements,error=modal.querySelector("[role=alert]");
  const selected=()=>books.find(b=>b.id===f.book.value);
  const categories=(db.finance.slipCategories||[]).filter(c=>c.kind==="memo"&&!c.retired);
  const line=document.createElement("label"),choice=document.createElement("select");
  choice.name="autoCategory";
  line.append("자동범주",choice);
  let busy=false;
  function show(){
    const book=selected(),p=book?.profile;
    f.reportClass.value=p?.report_class||"";
    f.reportClass.disabled=!write||!book;
    if(categories.length||p?.auto_category)f.manager.closest("label").after(line);
    else line.remove();
    choice.replaceChildren(new Option("지정 안 함",""),...categories.map(c=>new Option(c.name,c.category)));
    if(p?.auto_category&&!categories.some(c=>c.category===p.auto_category)){
      const inactive=new Option("사용 중지 · 적용 안 함",p.auto_category);
      inactive.disabled=true;
      choice.add(inactive);
    }
    choice.value=p?.auto_category||"";
    choice.disabled=!write||!book;
    error.textContent="";
    f.book.disabled=fromSlip||!book;
    const multiline=!!book?.feed||!!p?.note?.includes("\n");
    if(multiline!==(f.note.tagName==="TEXTAREA")){
      const note=document.createElement(multiline?"textarea":"input");
      note.name="note";
      note.maxLength=1000;
      if(multiline)note.rows=3;
      f.note.replaceWith(note);
    }
    f.note.placeholder=!write?"—":multiline?"여러 줄 입력 · 최대 1,000자":"한 줄 입력 · 최대 1,000자";
    for(const el of [f.bookNo,f.manager,f.note])el.readOnly=!write||!book;
    f.bookNo.value=p?.book_no??"";
    f.manager.value=p?.manager||"";
    f.note.value=p?.note||"";
    modal.querySelector("[data-balance]").textContent=book?
      `기초 ${book.opening_date} · ${money(book.opening)}원　장부 잔액 ${money(book.balance)}원`+
      (p?"　수정일 "+new Date(Date.parse(p.modified)+32400000).toISOString().slice(0,16).replace("T"," ")+" (한국)":""):
      "먼저 입출금 장부를 추가하세요.";
  }
  f.book.onchange=show;
  form.onsubmit=async e=>{
    e.preventDefault();
    const b=selected();
    if(!b||!write||busy)return;
    const data={op:"book_profile",actor:db.actor,request:requestKey(),book:b.id,revision:b.profile?.revision||0,
      bookNo:f.bookNo.valueAsNumber,manager:f.manager.value.trim(),note:f.note.value.trim()};
    if(f.note.tagName==="TEXTAREA")data.multiline=true;
    if(f.reportClass.value||b.profile?.report_class)data.reportClass=f.reportClass.value;
    if(choice.value||b.profile?.auto_category)data.autoCategory=choice.value;
    busy=true;
    for(const el of f)el.disabled=true;
    try{
      await api(data);
      await refresh("입출금 장부 정보 저장 완료");
      modal.close();
    }catch(err){
      busy=false;
      for(const el of f)el.disabled=false;
      error.textContent=err.message;
    }
  };
  modal.oncancel=e=>{if(busy)e.preventDefault();};
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  show();modal.showModal();
}

const requestKey=()=>crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");

export function favoriteKey(actor,cash,slot){
  return Number.isSafeInteger(actor)&&actor>0&&/^[1-9]\d{0,2}$/.test(slot)?
    `erp:quickTrade:${actor}:${cash?"cash":"trade"}:${slot}`:null;
}

// This calendar belongs to one quick entry. Ledger searches and imported
// movement dates have separate scopes and must not set the default here.
export function quickTradeDate(today,year,month,day){
  if(!tradeWeekday(today))return null;
  const [y,m,d]=today.split("-").map(Number);
  year??=y;month??=m;day??=d;
  if(![year,month,day].every(Number.isInteger)||year<y-5||year>y||
      month<1||month>12||day<1||day>31)return null;
  const maxMonth=year===y?m:12;
  month=Math.min(month,maxMonth);
  const maxDay=year===y&&month===m?d:new Date(Date.UTC(year,month,0)).getUTCDate();
  day=Math.min(day,maxDay);
  const date=[year,month,day].map(value=>String(value).padStart(2,"0")).join("-");
  return {year,month,day,maxMonth,maxDay,date};
}

export function cashDateLimit(opening="",original="",label="원거래일",lastUndo=""){
  if(lastUndo>opening&&lastUndo>original)return {min:lastUndo,reason:"이전 환불·차감 취소일"};
  if(!opening&&!original)return {min:"",reason:""};
  if(original>opening)return {min:original,reason:label};
  return {min:opening,reason:opening===original?"장부 기초 기준일과 "+label:"장부 기초 기준일"};
}

// remaining already reflects every posted allocation. Explain it without
// counting a return's unallocated credit or a pending draft twice.
function settlementParts(row,entries,state,expected){
  const sale=row.kind==="sale",cash=sale?"receipt":"payment";
  const parts=new Map([[cash,0n],[row.kind+"_return",0n],[row.kind+"_credit",0n]]);
  for(const e of entries){
    if(e.target_id!==row.id||e.state!==state||e.reversal_id||!parts.has(e.kind))continue;
    parts.set(e.kind,parts.get(e.kind)+BigInt(e.gross)-BigInt(e.credit_amount||0));
  }
  if([...parts.values()].reduce((a,b)=>a+b,0n)!==expected)return [];
  return [...parts].filter(([,amount])=>amount>0n);
}

function draftAllocations(rows){
  const pending=new Map();
  for(const row of rows){
    if(row.state!=="draft"||!row.target_id||row.reversal_id)continue;
    const net=BigInt(row.gross)-BigInt(row.credit_amount||0);
    pending.set(row.target_id,(pending.get(row.target_id)||0n)+net);
  }
  return pending;
}

export function returnDraftHint(row,entries,pending){
  if(!(pending>0n)||row.remaining==null)return "";
  const amount=BigInt(pending),free=BigInt(row.remaining)-amount;
  const parts=settlementParts(row,entries,"draft",amount);
  const detail=parts.map(([kind,value])=>kinds[kind]+" "+money(value)+"원").join(" / ");
  const action=row.kind==="sale"?"수금":"지급";
  return (detail||"미확정 차감 "+money(amount)+"원")+" · "+(free<0n?
    "초안이 미결액을 "+money(-free)+"원 초과합니다. 초안을 확인하세요.":
    "기존 초안 제외 후 "+action+" 가능 "+money(free)+"원");
}

// Only system-generated monetary descriptions. Keep party names, references,
// product names, units and notes outside this formatter.
export function originalMoneyHTML(text){
  return text.split(" · ").map(part=>{
    const display=highlightWon(esc(part));
    return /(?:합계|가능) [+-]?[\d,]+원/.test(part)?'<strong data-original-total>'+display+'</strong>':display;
  }).join(" · ");
}

function availableSettlement(kind,limit,draft){
  return (draft>0n?"초안 "+money(draft)+"원 제외 · ":"")+kinds[kind]+" 가능 "+money(limit)+"원 · 실제 이체는 없습니다.";
}

export function settlementDraftLines(row,entries,books,html=false){
  if(!row.id||!row.party_id||!(row.draft>0n)||!trades.includes(row.kind))return [];
  const allowed=[row.kind==="sale"?"receipt":"payment",row.kind+"_return",row.kind+"_credit"];
  const pending=entries.filter(e=>e.target_id===row.id&&e.party_id===row.party_id&&
    e.state==="draft"&&!e.reversal_id&&allowed.includes(e.kind));
  const lines=[];
  let total=0n;
  for(const e of pending){
    const net=BigInt(e.gross)-BigInt(e.credit_amount||0);
    if(net<0n)return [];
    if(!net)continue;
    total+=net;
    const book=e.book_id&&(books.find(b=>b.id===e.book_id)?.name||"장부 확인 필요");
    const label=[e.trade_date,kinds[e.kind],recentVoucherLabel(e),book].filter(Boolean).join(" · ");
    lines.push((html?esc(label):label)+" · 미결 차감 "+(html?amountHTML(net,true):money(net)+"원"));
  }
  return total===BigInt(row.draft)?lines:[];
}

export function settlementHistoryHTML(row,entries,books,expanded=false){
  const drafts=settlementDraftLines(row,entries,books,true);
  const basis=originalMoneyHTML(settlementBasis(row,entries));
  return `<p class="priceNote" data-settlement-basis>${basis}</p>`+
    (drafts.length?`<details class="priceNote" data-settlement-drafts${expanded?" open":""}><summary>제외된 초안 ${drafts.length}건 확인</summary>
      ${drafts.map(line=>"<div>"+line+"</div>").join("")}</details>`:"");
}

export function settlementBreakdown(row,entries){
  const applied=BigInt(row.gross)-BigInt(row.remaining);
  const posted=settlementParts(row,entries,"posted",applied);
  const pending=row.draft>0n?settlementParts(row,entries,"draft",BigInt(row.draft)):[];
  const text=[originalTotalLabel(row)];
  if(applied&&!posted.length)text.push("확정 차감 합계 "+money(applied)+"원");
  for(const [kind,value] of posted)text.push("확정 "+kinds[kind]+" "+money(value)+"원");
  if(pending.length)text.push("초안 제외 내역 "+pending.map(([kind,value])=>kinds[kind]+" "+money(value)+"원").join(" / "));
  const amounts=[row.gross,row.remaining,row.free,row.draft||null,applied||null,
    ...posted.map(([,amount])=>amount),...pending.map(([,amount])=>amount)];
  return {text:text.join(" · "),terms:originalAmountTerms(...amounts)};
}

function carrySettlement(row){
  return !!row.credit_source_id&&["sale_credit","purchase_credit"].includes(row.kind);
}

function returnCreditBalances(entries){
  const balances=new Map();
  for(const row of entries.values()){
    if(!row.reversal_id&&row.state==="posted"&&row.credit_amount)
      balances.set(row.id,{left:row.credit_amount,pending:0});
  }
  for(const row of entries.values()){
    const balance=balances.get(row.credit_source_id);
    if(!balance||row.reversal_id)continue;
    if(row.state==="posted")balance.left-=row.gross;
    if(row.state==="draft")balance.pending+=row.gross;
  }
  return balances;
}

export function creditBalancePreview(row,source,balance,op,invalid="반품 잔액과 미확정 초안을 다시 확인하세요."){
  const reverse=op==="reverse",refund=source?.return_mode==="refund";
  if(!["post","reverse","discard"].includes(op)||!balance||!source?.id||
    !["sale_return","purchase_return"].includes(source.kind)||!["refund","carry"].includes(source.return_mode)||
    source.id!==row.credit_source_id||!row.party_id||source.party_id!==row.party_id||
    row.kind!==source.kind.split("_")[0]+(refund?"_refund":"_credit")||
    source.state!=="posted"||source.reversal_id||row.reversal_id||row.state!==(reverse?"posted":"draft"))return "";
  const {left,pending}=balance;
  // Draft amounts are reserved until posting or discard. Reversal only restores the posted amount.
  const other=pending-(reverse?0:row.gross);
  const next=left+(reverse?row.gross:op==="post"?-row.gross:0);
  if(![source.credit_amount,row.gross,left,pending,next].every(Number.isSafeInteger)||
    row.gross<=0||left<0||left>source.credit_amount||other<0||pending>left||next>source.credit_amount)
    return invalid;
  const action=reverse?"취소":op==="post"?"확정":"폐기";
  return creditBalanceText(refund,left,next,other,action);
}

export function creditReloadHTML(prior,current,targetFree){
  const text="조회 완료 · 반품 처리 가능 "+money(prior.free)+"원 → "+money(current)+"원"+
    (targetFree!=null?" · 후속 전표 차감 가능 "+money(prior.available)+"원 → "+money(targetFree)+"원":"")+
    " · 입력 금액을 확인한 뒤 직접 저장하세요.";
  return originalMoneyHTML(text);
}

function creditBalanceText(refund,left,next,other,action){
  return (refund?"환불":"차감")+" 미처리 잔액 "+money(left)+"원 → "+action+" 후 예상 "+money(next)+"원"+
    (other?" · 다른 초안 "+money(other)+"원":"")+" · 추가 처리 가능 "+money(next-other)+"원";
}

export function settlementBalancePreview(row,target,op,plan,pending=0n){
  const carry=carrySettlement(row),sale=row.kind==="receipt"||row.kind==="sale_credit";
  if(!["post","reverse"].includes(op)||(!carry&&!["receipt","payment"].includes(row.kind))||
    !target||target.id!==row.target_id||target.kind!==(sale?"sale":"purchase")||
    !row.party_id||target.party_id!==row.party_id||target.state!=="posted"||target.reversal_id||
    row.reversal_id||row.state!==(op==="post"?"draft":"posted")||
    !Number.isSafeInteger(row.gross)||row.gross<=0||!Number.isSafeInteger(target.remaining)||
    target.remaining<0||!Number.isSafeInteger(target.gross)||target.remaining>target.gross)return "";
  const next=target.remaining+(op==="post"?-row.gross:row.gross);
  if(next<0||next>target.gross)return "원전표 잔액 재확인 필요";
  const text=(carry?"후속 전표 · ":"")+(sale?"미수":"미지급")+" 잔액 "+money(target.remaining)+"원 → "+
    (op==="post"?"확정":"취소")+" 후 예상 "+money(next)+"원";
  if(!plan?.amount||plan.entry_id!==target.id)return text;
  // The current draft leaves the pending pool on posting. A reversal has no draft to remove.
  const other=pending-(op==="post"?BigInt(row.gross):0n);
  if(other<0n)return text+" · 초안 잔액 재확인 필요";
  const status=!next?"완납으로 진행 일정에서 제외":
    needsReview(plan,next,other)?"일정 재확인 필요":"일정 등록 당시 잔액과 일치";
  return text+" · 기존 "+(sale?"수금":"지급")+" 예정 "+plan.planned_on+" "+money(plan.amount)+"원"+
    (other?" · 다른 초안 "+money(other)+"원":"")+" · "+status;
}

export function settlementBasis(row,entries){
  return settlementBreakdown(row,entries).text;
}

const originalOrders=[["default","기본 순서"],["latest","거래일 내림순"],["oldest","거래일 오름순"],
  ["party","거래처명순"],["quantity","원수량 내림순"],["quantityAsc","원수량 오름순"],
  ["price","원단가 내림순"],["priceAsc","원단가 오름순"]];

// Restrict the book picker to parties with selectable originals. An exhausted
// return still participates in the explanation, never in the choice list.
export function originalPartyOptions(parties,candidates){
  const ids=new Set(candidates.filter(c=>!c.blocked).map(c=>c.entry.party_id));
  return parties.filter(p=>ids.has(p.id)).map(p=>[p.id,partyLabel(p)]);
}

export function originalOptions(options,entries,order){
  if(order==="default"||!originalOrders.some(([key])=>key===order))return options;
  const field=order.startsWith("price")?"price":order.startsWith("quantity")?"quantity":null;
  const ascending=order.endsWith("Asc");
  const rows=options.map(([id,label])=>{
    const row=entries.get(id);
    const value=field?row[field]:null;
    const prefix=value==null?"":field==="price"?"원단가 "+money(value)+"원 · ":"원수량 "+money(value)+" · ";
    return {row,value,option:[id,prefix+label]};
  });
  return rows.sort((a,b)=>{
    if(order==="party")return a.row.party.localeCompare(b.row.party,"ko",{numeric:true})||
      a.row.party_code.localeCompare(b.row.party_code,"ko",{numeric:true});
    if(!field)return (order==="latest"?-1:1)*a.row.trade_date.localeCompare(b.row.trade_date);
    if(a.value==null||b.value==null)return Number(a.value==null)-Number(b.value==null);
    return (ascending?1:-1)*(Number(a.value)-Number(b.value));
  }).map(r=>r.option);
}

// Keep canceled documents searchable without counting them against remaining units.
export function originalReturns(entries,inconsistent=null){
  const byLine=new Map();
  for(const row of entries.values()){
    if(!["sale_return","purchase_return"].includes(row.kind)||!["draft","posted"].includes(row.state))continue;
    const sale=entries.get(row.target_id);
    const matches=sale?.party_id&&row.kind===sale.kind+"_return"&&row.party_id===sale.party_id&&row.sku_id===sale.sku_id;
    if(inconsistent&&sale&&!row.reversal_id&&(!matches||!Number.isSafeInteger(row.quantity)||row.quantity<1))
      inconsistent.add(sale.id);
    if(!matches)continue;
    const state=row.reversal_id?"취소":row.state==="draft"?"초안":"확정";
    if(!byLine.has(row.target_id))byLine.set(row.target_id,[]);
    byLine.get(row.target_id).push({row,state});
  }
  return byLine;
}

function returnCreditSummary(row,balance){
  if(!(row.credit_amount>0)||!["carry","refund"].includes(row.return_mode))return "";
  const credit=BigInt(row.credit_amount);
  const method=row.return_mode==="carry"?"다음 거래 차감":row.kind==="sale_return"?"환불 출금":"환불 입금";
  const parts=["미결 감액 "+money(BigInt(row.gross)-credit)+"원",method+" 대상 "+money(credit)+"원"];
  if(row.reversal_id)parts.push("취소로 반영 제외");
  else if(row.state==="draft")parts.push("반품 확정 전");
  else if(balance){
    const left=BigInt(balance.left),pending=BigInt(balance.pending);
    if(left>credit||left<pending||pending<0n)parts.push("처리 잔액 재확인");
    else parts.push("처리 확정 "+money(credit-left)+"원","처리 초안 "+money(pending)+"원",
      "추가 처리 가능 "+money(left-pending)+"원");
  }
  return `<br><span data-return-credit>${esc(parts.join(" · "))}</span>`;
}

export function originalReturnHistory(records,balances){
  if(!records?.length)return "";
  const title=records[0].row.kind==="sale_return"?"반입":"반출";
  return `<details class="priceNote slipNote" data-original-returns style="overflow-wrap:anywhere">
    <summary>선택 행 ${title} 내역 · ${records.length}건 (취소 포함)</summary>
    <div>확정과 초안만 잔여 수량에서 뺍니다.</div>
    ${records.map(({row,state})=>`<p>${esc(row.trade_date)} · ${esc(row.reference)} · <strong>${esc(state)}${row.reversal_id&&row.reversed_on?" "+esc(row.reversed_on):""}</strong><br>
      수량 ${money(row.quantity)} · 단가 ${money(row.price)}원 · 세액 ${money(row.tax)}원 · 합계 ${money(row.gross)}원${returnCreditSummary(row,balances?.get(row.id))}</p>`).join("")}
  </details>`;
}

export function originalNotes(row){
  if(!row)return "";
  const marks=internalMarks(row);
  if(!row.slip_note&&!row.item_note&&!marks)return "";
  const line=row.voucher_ref&&row.manual_group&&row.sku_id&&validVoucherLine(row.voucher_line)&&returnStockSource(row)!=="연동"
    ?" · "+row.voucher_line+"행":"";
  return `<details class="priceNote slipNote" data-original-notes data-internal-note>
    <summary>원전표 참고사항${line} · 내부용</summary>
    ${marks?`<div>원전표 표시　${marks}</div>`:""}
    ${row.slip_note?`<div>전표 참고사항　<strong>${esc(row.slip_note)}</strong></div>`:""}
    ${row.item_note?`<div>품목 비고　<strong>${esc(row.item_note)}</strong></div>`:""}
  </details>`;
}

export function originalSchedule(row,plan,draft=0n){
  if(!row?.id||!["sale","purchase"].includes(row.kind)||row.state!=="posted"||row.reversal_id||
      row.remaining==null)return {text:"",terms:[]};
  const amount=row.remaining>0&&plan?.entry_id===row.id&&plan.amount>0?plan.amount:null;
  const parts=[row.remaining>0?"확정 미결 "+money(row.remaining)+"원":"완납"];
  if(draft>0n)parts.push("미확정 차감 "+money(draft)+"원");
  const schedule=[];
  if(amount){
    schedule.push((row.kind==="sale"?"수금":"지급")+" 예정 "+plan.planned_on+" · "+money(amount)+"원");
    if(needsReview(plan,row.remaining,draft)){
      schedule.push("잔액 재확인");
      if(plan.remaining!=null&&plan.remaining!==row.remaining)
        schedule.push("미결 "+money(plan.remaining)+"원 → "+money(row.remaining)+"원");
      if(plan.pending!=null&&BigInt(plan.pending)!==draft)
        schedule.push("초안 "+money(plan.pending)+"원 → "+money(draft)+"원");
    }
  }
  const text=parts.concat(schedule).join(" · ");
  return {text,schedule:schedule.join(" · "),terms:[text,...originalAmountTerms(row.remaining||null,draft||null,amount)]};
}

function sameCashBook(old,book){
  return old&&book&&bookLabel(old)===bookLabel(book)&&old.opening_date===book.opening_date&&
    !!old.feed===!!book.feed&&["book_id","bank","suffix","mode"].every(k=>old.feed?.[k]===book.feed?.[k])&&
    reportBookClass(old)===reportBookClass(book)&&
    (typeof book.balance==="string"||Number.isSafeInteger(book.balance))&&/^-?\d+$/.test(book.balance);
}

function uniqueCashBooks(rows){
  const books=new Map();
  for(const book of rows||[])books.set(book.id,books.has(book.id)?null:book);
  return books;
}

// A balance refresh must not change the available choices, account metadata
// or bank feed. Clear old amounts while waiting or if a match is ambiguous.
export function cashBalanceSnapshot(db,rows){
  const current=uniqueCashBooks(rows);
  const books=db.finance.books.map(old=>{
    const book=current.get(old.id);
    return {...old,balance:sameCashBook(old,book)?book.balance:null};
  });
  return {...db,finance:{...db.finance,books}};
}

function sameCashFields(row,entry){
  const keys=["kind","party_id","target_id","book_id","gross","reference","trade_date","payment_method",
    "receipt_group","settlement_group","bank_ref","credit_source_id","credit_amount","balju_order","balju_line","balju_link"];
  return keys.every(key=>entry[key]===row[key]);
}

// Preserve the order of the displayed allocations even if another user
// inserted a transaction while the confirmation dialog was open.
export function reviewedCashRows(rows,latest,op){
  const expected=op==="post"||op==="discard"?"draft":op==="reverse"?"posted":null;
  if(!expected||!rows.length)return null;
  const head=rows[0],group=head.receipt_group?"receipt_group":head.settlement_group?"settlement_group":null;
  const matches=latest.filter(e=>group?e[group]===head[group]:e.id===head.id);
  if(matches.length!==rows.length||new Set(rows.map(e=>e.id)).size!==rows.length)return null;
  const byId=new Map(matches.map(e=>[e.id,e]));
  const current=rows.map(row=>byId.get(row.id));
  if(rows.some((row,i)=>{
    const entry=current[i];
    return !row.id||!entry||row.state!==expected||entry.state!==expected||entry.reversal_id||
      !sameCashFields(row,entry);
  }))return null;
  return current;
}

// A credit decision links the return, its original trade, and either a cash
// book or a subsequent trade. Refresh these together without replacing the form.
export function reviewedCreditPreview(row,op,before,after,previous,latest){
  const source=latest.get(row.credit_source_id),prior=previous.get(row.credit_source_id);
  const unchanged=(old,now)=>sameVoucherSource(old,now)&&now.party_id===row.party_id&&
    !voucherCatalogChange(old,before,after);
  if(!unchanged(prior,source)||source.return_mode!==prior.return_mode||
      source.credit_amount!==prior.credit_amount||source.target_id!==prior.target_id)return "";
  const original=latest.get(source.target_id);
  if(!unchanged(previous.get(source.target_id),original)||original.kind+"_return"!==source.kind)return "";
  if(source.return_mode==="carry"){
    const target=latest.get(row.target_id),old=previous.get(row.target_id);
    if(row.book_id||!unchanged(old,target)||target.kind!==original.kind||
        settlementPlanChange(old,target,before.finance.books,after.finance.books))return "";
  }else if(!row.book_id||row.target_id)return "";
  return creditBalancePreview(row,source,returnCreditBalances(latest).get(source.id),op,"");
}

// A new transaction on another voucher can change the party balance while
// all selected lines stay payable. Use activity and entries from the same read.
export function settlementPartyBalance(finance,party,index=null){
  if(!finance)return "";
  const balance=slipBookBalance(finance,index,party,false);
  return balance?"거래처 전체 · "+balance+" · 확정 기준":"";
}

export function settlementBooksMatch(previous,current,party,ids){
  if(previous.partyPrimaryBooks?.[party]!==current.partyPrimaryBooks?.[party])return false;
  const latest=uniqueCashBooks(current.books);
  return ids.filter(Boolean).every(id=>sameCashBook(previous.books.find(b=>b.id===id),latest.get(id)));
}

// Mirror settlement_parts across every source line, including fully paid items.
export function voucherSettlementDate(lines,entries){
  const ids=new Set(lines.map(line=>line.id));
  const original=lines.reduce((last,line)=>line.trade_date>last?line.trade_date:last,"");
  let min=original;
  for(const e of entries){
    if(e.state!=="posted"||!ids.has(e.target_id))continue;
    const day=e.reversed_on||e.trade_date;
    if(day>min)min=day;
  }
  return {min,label:min>original?"마지막 결제·반품·취소일":"원거래일"};
}

function voucherPlanBlock(plans){
  return uniqueEntryIds(plans,"entry_id")?"":"예정 내역을 확인할 수 없습니다. 다시 조회하세요.";
}

export function voucherSettlementBlock(lines,entries){
  if(!uniqueEntryIds(lines)||!lines.length||!uniqueEntryIds(entries))return invalidEntryIds;
  const byId=new Map(entries.map(e=>[e.id,e]));
  const sources=new Map(lines.map(e=>[e.id,e]));
  const head=lines[0];
  if(head.manual_group&&entries.some(e=>e.manual_group===head.manual_group&&!sources.has(e.id)))
    return "원전표의 품목 구성이 변경되었습니다. 장부를 다시 조회하세요.";
  for(const line of lines){
    const now=byId.get(line.id);
    if(!sameVoucherSource(line,now)||now.manual_group!==line.manual_group||
        now.manual_count!==line.manual_count||now.voucher_count!==line.voucher_count||
        now.payment_plan?.book!==line.payment_plan?.book||now.payment_plan?.method!==line.payment_plan?.method)
      return "원전표가 변경되었습니다. 장부를 다시 조회하세요.";
    if(!Number.isSafeInteger(now.remaining)||now.remaining<0||now.remaining!==line.remaining)
      return "품목별 미결 잔액이 변경되었습니다. 장부를 다시 조회하세요.";
  }
  const pending=[];
  const mismatch=settlementLinkBlock(sources,entries,pending);
  if(mismatch)return mismatch;
  return pending.length?"연결된 초안 "+pending.length+"건 · "+voucherDraftSummary(lines,pending)+
    " · 연결된 초안을 먼저 확정하거나 폐기하세요.":"";
}

// Individual payments can use the unreserved balance alongside a pending draft.
// Only check the chosen side and party, without requiring an entire multi-line voucher.
export function settlementSourceBlock(finance,kind,scope,day,onlyId){
  if(!uniqueEntryIds(finance.entries))return invalidEntryIds;
  const plans=voucherPlanBlock(finance.plans);
  if(plans)return plans;
  const side=kind==="payment"?"purchase":"sale",sources=new Map();
  for(const row of finance.entries){
    if(row.kind!==side||row.state!=="posted"||row.reversal_id||row.trade_date>day||
       (scope&&row.party_id!==scope)||(onlyId&&row.id!==onlyId))continue;
    if(!Number.isSafeInteger(row.remaining)||row.remaining<0)return "미결 잔액을 확인할 수 없습니다. 다시 조회하세요.";
    if(row.remaining>0)sources.set(row.id,row);
  }
  return settlementLinkBlock(sources,finance.entries);
}

function settlementLinkBlock(sources,entries,pending){
  // Count each posted net allocation once, excluding canceled rows and unused credit.
  const applied=new Map();
  const mismatch="품목별 결제·반품 내역과 미결 잔액을 확인하지 못했습니다. 다시 조회하세요.";
  for(const e of entries){
    const source=sources.get(e.target_id);
    if(!source||e.reversal_id||e.state==="discarded")continue;
    const cash=source.kind==="sale"?"receipt":"payment";
    const credit=e.credit_amount??0;
    if(e.party_id!==source.party_id||![cash,source.kind+"_return",source.kind+"_credit"].includes(e.kind)||
       !Number.isSafeInteger(e.gross)||e.gross<=0||!Number.isSafeInteger(credit)||credit<0||credit>e.gross||
       (credit&&e.kind!==source.kind+"_return"))return mismatch;
    if(e.state==="draft")pending?.push(e);
    else if(e.state==="posted")applied.set(source.id,(applied.get(source.id)||0n)+BigInt(e.gross-credit));
    else return mismatch;
  }
  for(const line of sources.values()){
    if(!Number.isSafeInteger(line.gross)||BigInt(line.gross)-BigInt(line.remaining)!==(applied.get(line.id)||0n))return mismatch;
  }
  return "";
}

export function voucherDraftSummary(lines,pending){
  const allocations=draftAllocations(pending);
  let balance=0n,used=0n;
  for(const line of lines){
    const remaining=BigInt(line.remaining),net=allocations.get(line.id)||0n;
    if(net<0n||net>remaining)return "초안 배정액과 각 품목의 미결 잔액을 다시 확인하세요.";
    balance+=remaining;
    used+=net;
  }
  return "전표 미결 "+money(balance)+"원 · 초안 차감액 "+money(used)+"원 · 모두 확정 시 예상 미결 "+money(balance-used)+"원";
}

export function voucherScheduleText(row,plan){
  const {schedule}=originalSchedule(row,plan);
  if(!schedule)return "";
  const difference=BigInt(row.remaining)-BigInt(plan.amount);
  if(!difference)return schedule;
  return schedule+" · 전액 처리 시 예정액보다 "+money(difference>0n?difference:-difference)+"원 "+(difference>0n?"많음":"적음");
}

export function voucherAppliedDetails(lines,entries){
  const byTarget=new Map(lines.map(line=>[line.id,[]]));
  for(const entry of entries)byTarget.get(entry.target_id)?.push(entry);
  const details=new Map();
  for(const line of lines){
    const applied=BigInt(line.gross)-BigInt(line.remaining);
    if(!applied)continue;
    const parts=settlementParts(line,byTarget.get(line.id),"posted",applied);
    if(parts.length)details.set(line.id,parts.map(([kind,value])=>kinds[kind]+" "+money(value)+"원").join(" / "));
  }
  return details;
}

export function voucherSchedules(lines,planByEntry,previous){
  const texts=new Map();
  let changed=0;
  for(const line of lines){
    const text=voucherScheduleText(line,planByEntry.get(line.id));
    if(previous&&previous.get(line.id)!==text)changed++;
    texts.set(line.id,text);
  }
  return {texts,changed};
}

// Walk backwards from today's confirmed balance, undoing whole days together.
// Drafts reduce the current free amount but have no historical posting date.
export function settlementDateLimit(row,entries){
  const changes=new Map();
  const add=(day,value)=>changes.set(day,(changes.get(day)||0n)+value);
  for(const e of entries){
    if(e.target_id!==row.id||e.state!=="posted")continue;
    const net=BigInt(e.gross)-BigInt(e.credit_amount||0);
    add(e.trade_date,net);
    if(e.reversed_on)add(e.reversed_on,-net);
  }
  const days=[...changes.keys()].sort().reverse();
  return day=>{
    let limit=BigInt(row.free),balance=BigInt(row.remaining);
    if(day&&day>=row.trade_date)for(const date of days){
      if(date<=day)break;
      balance+=changes.get(date);
      if(balance<limit)limit=balance;
    }
    return limit<0n?0n:limit;
  };
}

export function settlementInputPreview(row,plan,value,limit=BigInt(row.free)){
  const {schedule}=originalSchedule(row,plan,row.draft);
  const available=BigInt(row.free);
  const suggested=schedule&&!needsReview(plan,row.remaining,row.draft)&&
    BigInt(plan.amount)<=limit?plan.amount:null;
  const parts=schedule?[schedule]:[];
  if(limit<available)parts.push("선택일 이후 미결 잔액 기준 한도 "+money(limit)+"원");
  if(!/^[1-9]\d{0,11}$/.test(value)||BigInt(value)>limit){
    parts.push(limit?"1원부터 "+money(limit)+"원까지 입력하세요.":"다른 결제일을 확인하세요.");
  }else{
    const amount=BigInt(value);
    if(suggested){
      const gap=amount-BigInt(suggested);
      parts.push(gap===0n?"예정액과 일치":"예정액보다 "+money(gap<0n?-gap:gap)+"원 "+(gap<0n?"적음":"많음"));
    }
    parts.push("이번 건 확정 후 예상 "+(row.kind==="sale"?"미수":"미지급")+" "+money(BigInt(row.remaining)-amount)+"원");
    if(limit<available)parts.push("확정 후 선택일 추가 배정 가능 "+money(limit-amount)+"원");
    else if(row.draft>0n)parts.push("다른 초안 제외 후 배정 가능 "+money(available-amount)+"원");
  }
  return {text:parts.join(" · "),suggested};
}

export function originalAmountTerms(...amounts){
  return amounts.filter(value=>value!=null).flatMap(value=>[String(value),money(value)+"원"]);
}


export function returnExclusions(candidates){
  const counts=new Map();
  for(const {blocked} of candidates)if(blocked)counts.set(blocked,(counts.get(blocked)||0)+1);
  return Array.from(counts,([label,count])=>label+" "+count+"건").join(" · ");
}
export function returnStockSource(e){
  if(e.movement_id||e.balju_line||e.balju_link||e.balju_order)return "연동";
  return e.manual_stock_id?"창고":"장부만";
}

function sourceLineLookup(query,pattern,values){
  const movement=movementLineLookup(query),terms=[];
  let code;
  for(const token of movement.terms){
    if(!/^품목코드[:：]/.test(token)){terms.push(token);continue;}
    const value=token.slice(5);
    if(!value||code&&code!==value)return ()=>false;
    code=value;
  }
  // Pickers can filter the source's internal marks, but not journal-only bank or target fields.
  const match=originalLookup(terms.join(" "),pattern,values,false,true);
  return row=>(!code||row.skuCode===code)&&movement.match(row.movementLine)&&match(row);
}

export function returnLookup(query){
  const terms=[];
  let warehouse,stockSource;
  for(const token of query.match(/(?:창고|전표번호|전표행번호)[:：]"[^"]*"(?=\s|$)|\S+/g)||[]){
    if(/^재고처리[:：]/.test(token)){
      const value=token.slice(5);
      if(!["창고","장부만","연동"].includes(value)||stockSource&&stockSource!==value)return ()=>false;
      stockSource=value;
      continue;
    }
    const amountKey=/^(?:원단가|(?:원|잔여)(?:공급가|세액|합계))[:：]/.exec(token);
    if(amountKey){
      if(!/^(\d+|\d{1,3}(?:,\d{3})+)원?$/.test(token.slice(amountKey[0].length)))return ()=>false;
      terms.push(token.replace(/원$/,""));
      continue;
    }
    if(!/^창고[:：]/.test(token)){terms.push(token);continue;}
    const name=/^창고[:：](?:"([^"]+)"|([^\s"]+))$/.exec(token);
    if(!name)return ()=>false;
    const value=name[1]||name[2];
    if(warehouse&&warehouse!==value)return ()=>false;
    warehouse=value;
  }
  const match=sourceLineLookup(terms.join(" "),/^(원수량|확정|초안|잔여|가능|원단가|원공급가|원세액|원합계|잔여공급가|잔여세액|잔여합계)[:：](\d+|\d{1,3}(?:,\d{3})+)$/,row=>row.quantities);
  return row=>(!stockSource||row.stockSource===stockSource)&&(!warehouse||row.warehouse===warehouse)&&match(row);
}

export function settlementLookup(query){
  return sourceLineLookup(query,/^(합계|미결|초안|가능)[:：](\d+|\d{1,3}(?:,\d{3})+)원?$/,row=>row.amounts);
}

export function settlementAvailabilityChange(previous,current){
  if(!sameVoucherSource(previous,current)||previous.free==null||current.free==null||
     previous.free===current.free||current.free<=0n)return "";
  const label=previous.kind==="sale"?"수금":previous.kind==="purchase"?"지급":"";
  return label?label+" 가능 금액 변경 · "+money(previous.free)+"원 → "+money(current.free)+"원":"";
}

export function returnReselectNotice(original,previousRoom,entries,previousRecovery,moves,previousTax){
  const current=entries.find(e=>e.id===original.id);
  if(!sameVoucherSource(original,current))return "이전 원전표가 변경되었거나 취소되었습니다.";
  const allocated=returnAllocations(entries).get(current.id);
  const left=current.quantity-(allocated?.quantity||0);
  if(left<0)return "원전표 반품 수량을 다시 확인하세요.";
  const changes=[];
  if(left!==previousRoom)changes.push("원전표 잔여 수량 변경 · "+money(previousRoom)+" → "+money(left));
  // Replacing an unposted return can change the final tax without changing units.
  const tax=current.tax-(allocated?.tax??0);
  if(Number.isSafeInteger(previousTax)&&previousTax>=0&&Number.isSafeInteger(tax)&&tax>=0&&tax!==previousTax)
    changes.push("잔여 세액 변경 · "+money(previousTax)+"원 → "+money(tax)+"원");
  if(original.movement_id&&previousRecovery!=null&&Array.isArray(moves)){
    const before=Math.min(previousRoom,previousRecovery);
    const after=Math.min(left,recoveryIndex(moves,entries).available(original.movement_id));
    if(before!==after)changes.push("회수분 중 반입 가능 변경 · "+money(before)+" → "+money(after));
  }
  return changes.join(" / ");
}

export function settlementReviewBlock(previous,review){
  const row=review.rows.find(entry=>entry.id===previous.id);
  if(!sameVoucherSource(previous,row))return "기존 원전표를 다시 확인해야 합니다.";
  if(previous.free!==row.free||previous.remaining!==row.remaining)
    return settlementAvailabilityChange(previous,row)||"미결 잔액 또는 초안 배정액이 변경되었습니다.";
  return "";
}

export function settlementPlanChange(previous,current,beforeBooks,afterBooks){
  if(!sameVoucherSource(previous,current))return "";
  const before=previous.payment_plan,after=current.payment_plan;
  if(!before&&!after)return "";
  if(!before||!after||before.book!==after.book||before.method!==after.method)
    return "원전표의 결제 예정 방법 또는 장부가 변경되었습니다.";
  if(!before.book)return "";
  const old=beforeBooks.find(b=>b.id===before.book),next=afterBooks.find(b=>b.id===after.book);
  return !old||!next||bookLabel(old)!==bookLabel(next)?"원전표의 결제 예정 장부 이름 또는 번호를 다시 확인하세요.":"";
}

export function settlementReselectNotice(previous,entries,review,day,priorEntries){
  const current=entries.find(row=>row.id===previous.id);
  if(!sameVoucherSource(previous,current))return "";
  // Returns and credits can also close a balance, without a cash payment.
  if(current.remaining===0||current.remaining==="0")return "확정 내역 반영 후 미결 잔액이 0원입니다.";
  if(review.previousReserved)return "기존 원전표는 초안에 잔액이 모두 배정되어 제외했습니다.";
  const candidate=review.rows.find(row=>row.id===previous.id);
  const change=settlementAvailabilityChange(previous,candidate);
  if(!day||!priorEntries||!candidate)return change;
  const before=settlementDateLimit(previous,priorEntries)(day);
  const after=settlementDateLimit(candidate,entries)(day);
  if(before===after||before===previous.free&&after===candidate.free)return change;
  return [change,day+" 배정 한도 변경 · "+money(before)+"원 → "+money(after)+"원"].filter(Boolean).join(" · ");
}

export function quickSettlementReview(entries,kind,day,scope,previousId){
  const side=kind==="payment"?"purchase":kind==="receipt"?"sale":null;
  const rows=[];
  if(!side||!tradeWeekday(day))return {rows,reason:"거래 구분과 날짜를 확인하세요."};
  let later=0,reserved=0,previousReserved=false;
  for(const r of openTrades(entries,day)){
    if(r.kind!==side||!r.party_id||scope&&r.party_id!==scope)continue;
    if(r.trade_date>day)later++;
    else if(r.trade_date<=day){
      if(r.free>0n)rows.push(r);
      else{
        reserved++;
        if(r.id===previousId)previousReserved=true;
      }
    }
  }
  const reason=[later&&"선택일 이후 거래 "+later+"건 제외",
    reserved&&"초안에 잔액이 모두 배정된 거래 "+reserved+"건 제외"].filter(Boolean).join(" · ");
  return previousReserved?{rows,reason,previousReserved}:{rows,reason};
}
export function quickSettlementRows(entries,kind,day,scope){
  return quickSettlementReview(entries,kind,day,scope).rows;
}

function plainEntryKey(e,allowRepeat=false){
  return !e.defaultPrevented&&(allowRepeat||!e.repeat)&&!e.isComposing&&e.keyCode!==229&&
    !e.altKey&&!e.ctrlKey&&!e.shiftKey&&!e.metaKey&&!e.getModifierState?.("AltGraph");
}

export function ledgerEntryShortcut(e,editing=false){
  if(!plainEntryKey(e))return;
  if(e.key==="F2")return "add";
  if(e.key==="F9"&&!editing)return "quickTrade";
}

// Preserve the date picker and reset controls so an invalid period is always repairable.
const ledgerPeriodActions=new Set([
  "refresh","memos","add","purchase","sale","purchase_return","sale_return","income","expense","quickTrade",
  "printCash","cashPeriod","printLedger","itemReport","inOutStatus","bookSummary","profit","register","documents","compare"
]);
export function ledgerPeriodError(op,from,to){
  if(ledgerPeriodActions.has(op))return slipPeriodError(from,to);
}

export function ledgerRecordStep(e,index,count,pageSize=1){
  if(!plainEntryKey(e)||index<0||index>=count)return;
  const step=Math.max(1,Math.floor(pageSize)||1);
  if(e.key==="PageDown")return Math.min(count-1,index+step);
  if(e.key==="PageUp")return Math.max(0,index-step);
  return journalRowStep(e,index,count);
}

function acceptsTradeParty(party,side){
  return !party.trade_side||party.trade_side===side;
}
export function missingTradeParty(side,scope,available=true){
  const role=side==="sale"?"매출처":"매입처";
  if(!available)return `선택할 ${role} 코드가 없습니다. 기초관리 → 거래처에서 ${role} 코드를 따로 등록하세요.`;
  if(["sale","purchase"].includes(scope?.trade_side)&&scope.trade_side!==side){
    const previous=scope.trade_side==="sale"?"매출처":"매입처";
    return `현재 원장의 ${previous} 코드(${scope.code})는 사용할 수 없습니다. 같은 업체라도 ${role} 코드를 따로 선택하세요.`;
  }
  return `${role}를 선택하면 품목과 금액을 입력할 수 있습니다.`;
}

export function manualKindKey(e,quickChoices=[],book){
  if(!plainEntryKey(e))return;
  if(e.key==="Enter"&&book&&!book.value&&!book.disabled&&!book.hidden)return "lookup";
  if(e.key==="Delete")return "keep";
  const kind=tradeNumberKey(e);
  if(kind&&quickChoices.includes(kind))return kind;
  if(e.key?.length===1)return "choose";
}

export function quickEntryKey(e,onDay){
  if(!plainEntryKey(e))return;
  if(e.key==="Insert")return "day";
  if(onDay&&e.key==="Enter")return "kinds";
}

// A shortcut number and its amount share one form. Native Enter would submit
// both when returning to the number with a previously entered amount.
export function quickFavoriteEnter(e,fastNumber){
  if(e.key!=="Enter")return;
  if(!plainEntryKey(e))return "block";
  if(fastNumber)return "amount";
}

// Match the detail editor's zero-only selection without rewriting the input.
export function selectSlipZero(e){
  const field=e.currentTarget;
  if(e.button===0&&plainEntryKey(e)&&!field.disabled&&!field.readOnly&&/^0+$/.test(field.value))field.select();
}

// The full slip's save button is the keyboard anchor for Continue and Close.
// Return focus with the opposite key. Navigation never activates a button.
export function slipButtonStep(e){
  if(!plainEntryKey(e)||e.target.disabled)return;
  const id=e.target.id;
  if(e.key==="ArrowLeft"){
    if(id==="moneySubmit")return "moneyContinue";
    if(id==="moneyClose")return "moneySubmit";
  }
  if(e.key==="ArrowRight"){
    if(id==="moneySubmit")return "moneyClose";
    if(id==="moneyContinue")return "moneySubmit";
  }
}

// Quick trades split the original amount column into quantity, price and tax.
// Return to the missing amount before advancing, without changing the tax.
function quickAmountStep(fields,name,next){
  const paymentBookStep=name==="planBook"||name==="paymentMethod"&&next==="planBook";
  if((name==="tax"||paymentBookStep)&&(fields.returnMode||fields.paymentMethod&&!fields.paymentMethod.disabled)){
    for(const key of paymentBookStep?["qty","price","tax"]:["qty","price"]){
      const field=fields[key];
      if(field&&!field.disabled&&!field.hidden&&!field.readOnly&&
        (field.validity?.valid===false||field.value===""||key!=="tax"&&/^0+$/.test(field.value)))return key;
    }
  }
  return next;
}

// A native number editor has no reliable caret offsets. Navigate across a filled
// amount only when we selected it on entry. A click or edit restores caret keys.
export function slipArrow(e,fields,{quick=false,selected=false}={}){
  if(!plainEntryKey(e,true))return;
  // Full slips keep their own field order and native horizontal caret navigation.
  if(!quick&&e.key!=="ArrowUp"&&e.key!=="ArrowDown")return;
  const input=e.target,name=input.name;
  if(!name||fields[name]!==input||input.disabled||input.readOnly)return;
  if(["qty","price","tax"].includes(name)){
    if(e.key==="ArrowUp"||e.key==="ArrowDown")return "stay";
    if(!selected&&(input.value||input.validity?.badInput))return;
  }else if(name==="memo"||name==="reference"){
    if(input.selectionStart!==input.selectionEnd||name==="memo"&&input.value.startsWith("?"))return;
    if(input.selectionStart!==(e.key==="ArrowLeft"?0:input.value.length))return;
  }else return;
  if(e.key!=="ArrowLeft"&&e.key!=="ArrowRight"||e.repeat)return;
  // Back up to the same detail that leads into the memo or amount with Enter.
  const kind=fields.kind?.value;
  const detail=kind==="receipt"||kind==="payment"?"book":
    kind==="sale_return"&&fields.movement?"movement":fields.costType?.value?"costType":"sku";
  const order=["kind",detail,"memo","qty","price","tax","slipCategory","paymentMethod","planBook",...returnReviewFields(fields),"reference"];
  const step=e.key==="ArrowLeft"?-1:1;
  for(let i=order.indexOf(name)+step;i>=0&&i<order.length;i+=step){
    const field=fields[order[i]];
    if(field&&!field.disabled&&!field.readOnly&&!field.hidden){
      return step>0?quickAmountStep(fields,name,order[i]):order[i];
    }
  }
}

// Keep native select keys, description lookup and the explicit save shortcuts.
function afterPaymentBook(fields){
  if(fields.planBook?.value&&!fields.planBook.disabled&&fields.reference&&!fields.reference.disabled)return "reference";
}

export function sameRecoverySource(prior,current){
  return Boolean(prior?.action_id&&current?.free>0&&
    ["action_id","line_ref","party_id","sku_id","reservation_id","moved_on","quantity"].every(k=>prior[k]===current[k]));
}

// An unchanged voucher ID does not guarantee an unchanged item unit or trading partner code.
export function voucherCatalogChange(row,before,after){
  const matches=(id,oldRows,newRows,keys)=>{
    if(!id)return true;
    const old=oldRows.find(r=>r.id===id),next=newRows.find(r=>r.id===id);
    return old&&next&&keys.every(key=>old[key]===next[key]);
  };
  if(!matches(row.party_id,before.parties,after.parties,["code","trade_side"]))
    return "원전표의 거래처 코드 또는 매입·매출 구분이 변경되었습니다.";
  if(!matches(row.sku_id,before.finance.products,after.finance.products,["code","unit"]))
    return "원전표의 품목코드 또는 단위가 변경되었습니다.";
  // The freight voucher itself has no order/line fields. Compare its reviewed
  // parcel before restoring a selection, even if the fee ID and amount match.
  if(row.booking_batch&&row.cost_type==="shipping"){
    const previous=dispatchEvidence(row,before.finance.entries);
    const next=after.finance.entries.find(e=>e.id===row.id);
    const current=next&&dispatchEvidence(next,after.finance.entries);
    const lines=new Map(previous?.links.map(e=>[e.id,e]));
    if(!previous?.order||previous.order!==current?.order||lines.size!==current.links.length||
        current.links.some(e=>{
          const old=lines.get(e.id);
          return !old||old.balju_line!==e.balju_line||old.sku_id!==e.sku_id||
            old.reversal_id!==e.reversal_id||!matches(e.sku_id,before.finance.products,after.finance.products,["code","unit"]);
        }))return "원전표의 주문 또는 택배비 연결 내역이 변경되었거나 확인되지 않습니다.";
  }
  return "";
}

export function sameVoucherSource(original,current){
  if(!original?.id||current?.state!=="posted"||current.reversal_id)return false;
  return sameVoucherFields(original,current);
}

function sameVoucherFields(original,current){
  // Payments and other returns may change the balance, never the selected line.
  return ["id","kind","party_id","sku_id","trade_date","quantity","price","tax","gross",
    "reference","voucher_ref","voucher_line","balju_order","balju_line","balju_link",
    "movement_id","manual_stock_id","cost_type","booking_batch","source_shipped","freight_key",
    "reviewed_freight","combined_approved","exclusive_delivery"].every(key=>current[key]===original[key]);
}

function originalTotalLabel(row){
  return (row.voucher_ref?"원전표 선택 행 합계 ":"원전표 합계 ")+money(row.gross)+"원";
}

function returnOriginalAmounts(row){
  return ["원단가 "+money(row.price)+"원","공급가액 "+money(row.gross-row.tax)+"원",
    "세액 "+money(row.tax)+"원",originalTotalLabel(row)].join(" · ");
}

export function returnBalanceChange(original,current){
  if(!original||original.id!==current?.id||original.remaining==null||current.remaining==null||
      BigInt(original.remaining)===BigInt(current.remaining))return "";
  const label=original.kind==="sale"?"미수금":"미지급금";
  return "원전표 "+label+" 변경 · "+money(original.remaining)+"원 → "+money(current.remaining)+"원";
}

export function returnDecisionChanged(previous,amount,mode,previousRecovery,recovery){
  return Boolean(mode)&&(previous!==amount||previousRecovery!==recovery);
}

export function returnCreditStep(e,name,fields){
  if(e.key!=="Enter"||!plainEntryKey(e))return;
  if(name==="date")return fields.book?"book":"target";
  const date=fields.date;
  if(["book","target","price","reference","memo"].includes(name)&&
      (fields.book||fields.target)?.value&&date&&!date.disabled&&!date.readOnly&&!date.hidden&&
      date.validity.valid===false)return "date";
  if(name==="book"||name==="target")return "price";
  // A different carry target can lower the limit after the amount was typed.
  const price=fields.price;
  if((name==="reference"||name==="memo")&&price&&!price.hidden&&!price.disabled&&
      !price.readOnly&&price.validity?.valid===false)return "price";
  if(name==="price")return "reference";
  if(name==="reference")return fields.memo?.readOnly&&fields.memo.value?.trim()?"review":"memo";
  if(name==="memo")return "review";
}

export function voucherSettlementStep(e,name,fields){
  if(e.key!=="Enter"||!plainEntryKey(e))return;
  if(name==="reference"&&fields.memo?.readOnly&&fields.memo.value?.trim())name="memo";
  if(linkedPaymentFields(fields)&&fields.slipCategory&&!fields.slipCategory.disabled&&!fields.slipCategory.hidden){
    if(name==="memo")return "slipCategory";
    if(name==="slipCategory"&&fields.slipCategory.value)return "price";
  }
  if(name==="date")return fields.paymentMethod?"paymentMethod":"book";
  if(name==="paymentMethod")return "book";
  if(name==="book")return "reference";
  if(name==="reference")return "memo";
  if(name==="memo")return fields.price?"price":"review";
  if(name==="price")return "review";
}

// Only a return with a manual warehouse choice needs a stock review stop.
function returnReviewFields(fields){
  return fields.returnMode&&fields.manualStock&&!fields.manualStock.disabled&&!fields.manualStock.hidden?
    ["returnMode","manualStock"]:["returnMode"];
}

function returnSelectionStep(name,fields){
  if(name==="returnMode"&&fields.returnMode?.value&&!fields.returnMode.disabled)
    return returnReviewFields(fields)[1]||"reference";
  if(name==="manualStock"&&returnReviewFields(fields).includes(name))return "reference";
  if(name==="manualStock"&&tradePlan(fields)&&!fields.returnMode&&fields.manualStock?.value&&
      !fields.manualStock.disabled&&!fields.manualStock.hidden&&fields.reference&&
      !fields.reference.disabled&&!fields.reference.hidden&&!fields.reference.readOnly)return "reference";
}

function tradePlan(fields){
  return fields.paymentMethod&&fields.planBook&&["purchase","sale"].includes(fields.kind?.value);
}

function selectedTradeCategory(name,fields){
  const category=fields.slipCategory;
  if(name!=="slipCategory"||!category?.value||category.disabled||category.hidden)return false;
  if(fields.returnMode||tradePlan(fields))return true;
  return ["income","expense"].includes(fields.kind?.value)&&fields.book?.value&&!fields.book.disabled&&
    fields.reference&&!fields.reference.disabled&&!fields.reference.hidden&&!fields.reference.readOnly;
}

function afterTradeMethod(fields){
  if(!tradePlan(fields))return;
  const method=fields.paymentMethod;
  if(!method.value||method.disabled||method.hidden)return;
  const next=method.value==="credit"?"reference":"planBook";
  if(fields[next]&&!fields[next].disabled&&!fields[next].hidden)return next;
}

function linkedPaymentFields(fields){
  return ["receipt","payment"].includes(fields.kind?.value)&&fields.book?.value&&!fields.book.disabled&&
    fields.price&&!fields.price.disabled&&!fields.price.readOnly;
}

function afterRecoveryChoice(fields,next){
  const movement=fields.movement,field=fields[next];
  if(fields.kind?.value==="sale_return"&&movement?.value&&!movement.disabled&&!movement.hidden&&
      field&&!field.disabled&&!field.readOnly&&!field.hidden)return next;
}

function pendingSlipItem(sku){
  return sku?.required&&!sku.value&&!sku.hidden&&!sku.disabled&&!sku.readOnly;
}

function afterTradeItem(fields,quick){
  const {party,kind,costType}=fields;
  if(!party?.value||party.disabled||!trades.includes(kind?.value)||!costType||costType.disabled||costType.hidden)return;
  if(costType.value&&!Object.hasOwn(costs,costType.value))return;
  const next=!costType.value?"sku":quick&&!fields.memo?.readOnly?"memo":"price";
  const field=fields[next];
  if(field&&!field.disabled&&!field.readOnly&&!field.hidden)return next;
}

function quickMemoStep(fields,amount){
  const memo=fields.memo;
  if(!memo||memo.disabled||memo.hidden)return;
  if(!memo.readOnly)return "memo";
  const field=fields[amount];
  if(memo.value?.trim()&&field&&!field.disabled&&!field.readOnly&&!field.hidden)return amount;
}

export function quickSlipStep(e,name,fields,linked=false){
  if(e.key!=="Enter"||!plainEntryKey(e))return;
  if(name==="costType"&&!linked)return afterTradeItem(fields,true);
  const kind=fields.kind;
  if(!linked&&kind?.options?.length>1&&!kind.disabled&&!kind.hidden){
    const book=["sale","purchase"].includes(kind.value)?"party":
      ["income","expense"].includes(kind.value)?"book":null;
    if(book&&fields[book]?.value&&!fields[book].disabled&&!fields[book].hidden){
      if(name===book)return "kind";
      if(name==="kind"){
        if(book==="party"&&fields.costType)return afterTradeItem(fields,true);
        if(book==="book")return quickMemoStep(fields,"price");
        const field=fields.sku;
        if(field&&!field.disabled&&!field.hidden&&!field.readOnly)return "sku";
      }
    }
  }
  if(name==="sku"&&!linked&&["sale","purchase"].includes(fields.kind?.value)&&
      fields.party?.value&&!fields.costType?.value&&fields.sku?.value&&!fields.sku.disabled&&
      !fields.sku.hidden)return quickMemoStep(fields,"qty");
  if(name==="movement"){
    const next=quickMemoStep(fields,"qty");
    return next&&afterRecoveryChoice(fields,next);
  }
  if(linked&&linkedPaymentFields(fields)){
    if(name==="book")return quickMemoStep(fields,"price");
    if(name==="slipCategory"&&fields.slipCategory?.value&&!fields.slipCategory.disabled&&
      !fields.slipCategory.hidden&&fields.reference&&!fields.reference.disabled&&!fields.reference.readOnly)return "reference";
  }
  if(name==="returnMode"||name==="manualStock")return returnSelectionStep(name,fields);
  if(name==="reference")return "review";
  if(name==="paymentMethod"||name==="planBook"){
    const next=name==="paymentMethod"?afterTradeMethod(fields):afterPaymentBook(fields);
    return next&&quickAmountStep(fields,name,next);
  }
  if(name==="date"){
    const first=["book","party","movement"].find(key=>fields[key]&&!fields[key].disabled);
    if(first)return first;
    if(pendingSlipItem(fields.sku))return "sku";
    if(["sale_return","purchase_return"].includes(kind?.value))return quickMemoStep(fields,"qty");
    if(!linked&&fields.sku?.value&&trades.includes(kind?.value))return quickMemoStep(fields,"qty");
    if(fields.memo&&!fields.memo.disabled)return "memo";
    return;
  }
  const order=["memo","qty","price","tax","slipCategory","paymentMethod",...returnReviewFields(fields),"reference"];
  const index=order.indexOf(name);
  if(index<0||(index>3&&!selectedTradeCategory(name,fields)))return;
  const next=order.slice(index+1).find(key=>fields[key]&&!fields[key].disabled&&!fields[key].readOnly&&!fields[key].hidden);
  return quickAmountStep(fields,name,next);
}

// The full slip puts the amounts before the description. A plain Enter in
// these inputs must never trigger the browser's implicit form submission.
export function directSlipStep(e,name,fields){
  if(e.key!=="Enter"||!plainEntryKey(e))return;
  // Esc from the book returns to the trade selector. Resume the same
  // path as Enter on the book, without accepting an empty selection.
  if(name==="kind"){
    const kind=fields.kind;
    if(!kind||kind.disabled||kind.hidden||!(kind.options?.length>1))return;
    const next=trades.includes(kind.value)?"party":["income","expense"].includes(kind.value)?"book":null;
    if(!next||!fields[next]||fields[next].disabled||fields[next].hidden)return;
    if(!fields[next].value)return next;
    name=next;
  }
  if(name==="movement")return afterRecoveryChoice(fields,"qty");
  if(name==="paymentMethod")return afterTradeMethod(fields);
  if(name==="returnMode"||name==="manualStock")return returnSelectionStep(name,fields);
  // Only manual purchases and sales offer a goods/charge selector.
  if(name==="party"||name==="costType")return afterTradeItem(fields,false);
  // Keep the native list available while browsing. Confirm a selected item only.
  if(name==="book"&&fields.book?.value&&!fields.book.disabled&&
      ["income","expense"].includes(fields.kind?.value)&&fields.price&&
      !fields.price.disabled&&!fields.price.readOnly&&!fields.price.hidden)return "price";
  if(name==="sku"&&fields.sku?.value&&!fields.sku.disabled&&fields.qty&&
      !fields.qty.disabled&&!fields.qty.readOnly&&!fields.qty.hidden)return "qty";
  if(name==="planBook")return afterPaymentBook(fields);
  // Direct cash entry puts the amount before the memo. Quick entry reverses that order.
  if(name==="memo"&&["income","expense"].includes(fields.kind?.value)){
    const price=fields.price;
    if(price&&!price.disabled&&!price.readOnly&&!price.hidden&&price.validity?.valid===false)return "price";
  }
  if(name==="reference"&&fields.separateReason?.required&&!fields.separateReason.disabled)return "separateReason";
  if(name==="reference"||name==="separateReason")return "review";
  if(name==="tax"&&fields.returnMode&&quickAmountStep(fields,name)==="qty")return "qty";
  // A touch or mouse can skip required amounts on the full trade slip.
  const amountIndex=["qty","price","tax","memo"].indexOf(name);
  const returnMemo=name==="memo"&&fields.returnMode;
  if(amountIndex>0&&(trades.includes(fields.kind?.value)||returnMemo)){
    for(const key of ["qty","price","tax"].slice(0,amountIndex)){
      const field=fields[key];
      if(field&&!field.disabled&&!field.readOnly&&!field.hidden&&field.validity?.valid===false)return key;
    }
  }
  const order=["qty","price","tax","memo","slipCategory","paymentMethod",...returnReviewFields(fields),"reference"];
  const index=order.indexOf(name);
  if(index<0||(index>3&&!selectedTradeCategory(name,fields)))return;
  return order.slice(index+1).find(key=>{
    const next=fields[key];
    return next&&!next.disabled&&!next.readOnly&&!next.hidden;
  })||"review";
}

// The browser accepts exponent notation, but the ledger accepts whole won only.
export function validateSlipAmounts(f,gross){
  let warning="";
  const price=f.qty?"단가":"금액";
  for(const [input,label,digits] of [[f.qty,"수량",8],[f.price,price,12],[f.tax,"세액",12]]){
    if(!input)continue;
    // A row, cost type or book switch can change which fields are editable.
    const editable=!input.disabled&&!input.readOnly;
    const invalid=editable&&input.value&&(!/^\d+$/.test(input.value)||input.value.length>digits);
    const amount=editable&&!f.qty&&input===f.price;
    const quantity=editable&&input===f.qty;
    const message=quantity&&input.max==="0"?"입력 가능한 수량이 없습니다. 원전표와 처리 내역을 확인하세요.":
      quantity&&input.validity.rangeUnderflow?"수량은 "+money(input.min)+" 이상으로 입력하세요.":
      quantity&&input.value&&!/^\d+$/.test(input.value)?"수량은 정수로 입력하세요. 소수점이나 지수 표기는 사용할 수 없습니다.":
      quantity&&input.validity.rangeOverflow?"수량은 최대 "+money(input.max)+"까지 입력하세요.":
      amount&&input.validity.rangeUnderflow?"금액은 "+money(input.min)+"원부터 입력하세요.":
      amount&&input.validity.rangeOverflow?"금액은 "+money(input.max)+"원까지 입력하세요.":
      amount&&(input.validity.badInput||input.value&&!/^\d+$/.test(input.value))?"금액은 원 단위 정수로 입력하세요. 소수점이나 지수 표기는 사용할 수 없습니다.":
      amount&&input.validity.valueMissing?"금액을 입력하세요.":
      invalid?label+"에 숫자만 "+digits+"자리까지 입력하세요.":"";
    input.setCustomValidity(message);
    if(editable&&!input.validity.valid&&!warning){
      warning=message||label+(!input.value&&!input.validity.badInput?
        " 입력 후 합계를 확인하세요.":" 값을 확인하세요.");
    }
  }
  if(warning)return warning;
  if(gross>=1000000000000n){
    // Match manualLineIssue: don't send the operator back to an already valid unit price.
    const taxOnly=/^\d{1,12}$/.test(f.tax?.value)&&gross-BigInt(f.tax.value)<1000000000000n;
    const message=taxOnly?"세액을 포함한 합계는 12자리까지 입력하세요.":"합계는 12자리까지 입력하세요.";
    const fields=taxOnly?[f.tax,f.price,f.qty]:[f.price,f.qty,f.tax];
    const target=fields.find(input=>input&&!input.disabled&&!input.readOnly);
    target?.setCustomValidity(message);
    return message;
  }
  return "";
}

function bindQuickDate(root,initial,notice){
  const year=root.querySelector("[name=quickYear]"),month=root.querySelector("[name=quickMonth]");
  const day=root.querySelector("[name=quickDay]"),weekday=root.querySelector("small");
  const options=(count,label,start=1)=>Array.from({length:count},(_,i)=>[start+i,(start+i)+label]);
  let choice,today;
  function draw(reset,previous){
    // An open picker can cross midnight. Refresh its entire range together.
    if(reset)today=kstDate();
    if(reset){
      const parts=previous?previous.split("-").map(Number):[];
      choice=quickTradeDate(today,...parts)||quickTradeDate(today);
    }else choice=quickTradeDate(today,Number(year.value),Number(month.value),Number(day.value));
    const y=Number(today.slice(0,4));
    if(reset)year.innerHTML=opts(options(6,"년",y-5),choice.year);
    month.innerHTML=opts(options(choice.maxMonth,"월"),choice.month);
    day.innerHTML=opts(options(choice.maxDay,"일"),choice.day);
    weekday.textContent=tradeWeekday(choice.date);
  }
  const warning=document.createElement("p");
  warning.setAttribute("role","alert");
  function warn(message){
    if(!message)return warning.remove();
    warning.textContent=message;
    root.before(warning);
  }
  root.onchange=()=>{
    const requestedMonth=Number(month.value),requestedDay=Number(day.value);
    draw(false);
    warn(choice.month!==requestedMonth||choice.day!==requestedDay?
      "선택한 월이나 일이 입력 범위를 벗어나 거래일을 "+choice.date+"로 조정했습니다.":"");
  };
  root.querySelector("[data-today]").onclick=()=>{draw(true);warn("");};
  draw(true,initial);
  warn(initial&&choice.date!==initial?
    "조회일 "+initial+"은 빠른전표입력 범위 밖입니다. 거래일이 "+choice.date+"로 설정되었습니다. 조회일로 입력하려면 일반 거래 입력을 이용하세요.":notice);
  const read=()=>choice.date;
  read.notice=()=>warning.isConnected?warning.textContent:"";
  return read;
}

export function quickFavoriteSlot(value){
  if(/^0[1-9]$/.test(value))return value.slice(1);
  return /^[1-9]\d{0,2}$/.test(value)?value:"";
}

// A storage event with a null key means that the entire origin was cleared.
export function quickFavoriteChanged(actor,cash,key){
  const first=favoriteKey(actor,cash,"1");
  if(!first)return false;
  if(key===null)return true;
  const prefix=first.slice(0,-1);
  return key.startsWith(prefix)&&favoriteKey(actor,cash,key.slice(prefix.length))===key;
}

// Display 01…09 but keep the original unpadded storage keys. Never recycle a
// shortcut behind the user's back, even when the original is unavailable.
export function quickFavoriteNumbers(storage,actor,cash){
  const first=favoriteKey(actor,cash,"1");
  if(!first)return {slots:[],next:""};
  const prefix=first.slice(0,-1);
  const slots=Object.keys(storage).filter(k=>k.startsWith(prefix)&&favoriteKey(actor,cash,k.slice(prefix.length))===k)
    .map(k=>k.slice(prefix.length)).sort((a,b)=>Number(a)-Number(b));
  const max=Number(slots.at(-1)||0);
  return {slots,next:max<999?String(max+1).padStart(2,"0"):""};
}

export function registerQuickFavorite(storage,actor,cash,row,value){
  const slot=quickFavoriteSlot(value),key=favoriteKey(actor,cash,slot);
  if(!key)return {error:"1~999 사이의 번호를 입력하세요."};
  if(!row?.id||!copyableSlip(row,cash))return {error:"원전표를 다시 확인하세요."};
  if(storage.getItem(key)!==null)return {error:"이미 등록된 번호입니다. 다른 번호를 입력하세요."};
  storage.setItem(key,row.id);
  if(storage.getItem(key)!==row.id)return {error:"목록이 변경되었습니다. 다시 확인하세요."};
  return {slot};
}

export function quickCashAmount(value){
  const text=value.trim();
  if(!/^(?:[1-9]\d{0,11}|[1-9]\d{0,2}(?:,\d{3}){1,3})$/.test(text))return null;
  return Number(text.replaceAll(",",""));
}

// Index the complete active list for one direction, never a filtered search result.
function descriptionAtNumber(value,rows){
  const text=value.trim();
  if(!/^\d+$/.test(text))return;
  const index=Number(text)-1;
  if(index>=0&&index<rows.length&&!rows[index].retired)return rows[index];
}

export function numberedDescription(value,rows){
  return descriptionAtNumber(value,rows)?.body;
}

// Reveal the row inside its own list without scrolling the page or changing focus.
export function revealQuickDescription(list,number){
  const previous=list.querySelector('[aria-current="true"]');
  const selected=number?list.children[number-1]:null;
  if(previous!==selected){
    previous?.removeAttribute("aria-current");
    selected?.setAttribute("aria-current","true");
  }
  if(!selected){
    if(number===0)list.scrollTop=0;
    return;
  }
  const rect=selected.getBoundingClientRect();
  const top=rect.top-list.getBoundingClientRect().top-list.clientTop;
  const overflow=top+rect.height-list.clientHeight;
  if(top<0||rect.height>list.clientHeight)list.scrollTop+=top;
  else if(overflow>0)list.scrollTop+=overflow;
}

// Numbers address the visible, one-based list for this cash direction only.
// Tax shortcuts are kept separate from the saved text of a description.
export function quickCashEntry(value,descriptions=[]){
  if(value.includes("+"))return {error:"번개입력에서는 + 기호로 세액을 계산할 수 없습니다."};
  const [raw,description,extra]=value.split("/");
  const price=quickCashAmount(raw);
  if(!price)return {error:"금액은 1원 이상 12자리 이내 정수로 입력하세요."};
  if(description===undefined)return {price};
  const memo=description.trim();
  if(extra!==undefined||!memo||memo.length>160||memo.startsWith("?")||/[\x00-\x1f]/.test(description))
    return {error:"/ 뒤에 새 적요를 한 줄로 입력하세요. 최대 160자이며 /와 첫 글자 ?는 사용할 수 없습니다."};
  if(/^\d+$/.test(memo)){
    const body=numberedDescription(memo,descriptions);
    if(!body)return {error:"목록에 없는 적요 번호입니다. 번호를 확인하거나 내용을 입력하세요."};
    return {price,memo:body};
  }
  return {price,memo};
}

export function quickFavoriteRows(saved,query,cash,products){
  const terms=query.trim().split(/\s+/),number=t=>/^\d+번$/.test(t);
  const slots=terms.filter(number).map(t=>quickFavoriteSlot(t.slice(0,-1)));
  const matches=ledgerMatcher(terms.filter(t=>!number(t)).join(" "),"contains");
  const results=[];
  for(const {slot,id,row:r} of saved){
    if(slots.some(n=>n!==slot))continue;
    if(!copyableSlip(r,cash)){
      if(matches([slot,"사용 불가"]))results.push({slot,usable:false});
      continue;
    }
    const book=cash?r.book:[r.party_code,r.party].filter(Boolean).join(" · ");
    const memo=[products.get(r.sku_id),r.memo].filter(Boolean).join(" · ");
    const base=BigInt(r.gross)-BigInt(r.tax??0);
    const amount=money(base),tax=money(r.tax),total=money(r.gross);
    const kind=caption(r),date=r.trade_date,ref=r.reference;
    const amounts=cash?[total]:[amount,tax,total];
    if(matches([slot,book,kind,date,ref,memo,...amounts,...amounts.map(n=>n.replaceAll(",",""))]))
      results.push({slot,id,usable:true,book,kind,kindCode:r.kind,date,ref,memo,amount,tax,total});
  }
  return results;
}

// Only the browser shortcut changes. Never write or copy the underlying voucher.
export function moveFavoriteSlot(storage,actor,cash,{slot,id},value){
  const next=quickFavoriteSlot(value);
  const from=favoriteKey(actor,cash,slot),to=favoriteKey(actor,cash,next);
  const stale={error:"목록이 변경되었습니다. 다시 선택하세요."};
  if(!from||!id||storage.getItem(from)!==id)return stale;
  if(!to)return {error:"1~999 사이의 번호를 입력하세요."};
  if(from===to)return {error:"현재 번호와 같습니다. 다른 번호를 입력하세요."};
  if(storage.getItem(to)!==null)return {
    error:next.padStart(2,"0")+"번은 이미 등록된 번호입니다. 기존 번호를 유지합니다.",
    restore:slot.padStart(2,"0")
  };
  // Leave the old shortcut intact if writing fails or another tab changed it.
  storage.setItem(to,id);
  if(storage.getItem(to)!==id)return stale;
  if(storage.getItem(from)!==id){
    if(storage.getItem(to)===id)storage.removeItem(to);
    return stale;
  }
  storage.removeItem(from);
  return {next};
}

function changeFavoriteNumber(row,change,registration){
  const modal=document.createElement("dialog");
  modal.id="quickFavoriteChange";
  modal.className="ledgerPicker";
  const title=registration?"즐겨찾기 등록":"즐겨찾기 번호 변경";
  modal.setAttribute("aria-label",title);
  modal.innerHTML=`<h2>${title} · ${registration?registration.scope:row.slot+"번"}</h2>
    <p>${esc([row.kind,row.book,row.ref,row.total+"원"].filter(Boolean).join(" · "))}</p>
    <form autocomplete="off">
      <div class="pickerFields"><label>새 번호<input name="number" type="text" inputmode="numeric" placeholder="1~999" required></label></div>
      <p role="status">${registration?"현재 계정의 이 브라우저에만 등록합니다. 원전표와 재고는 그대로 유지됩니다.":"이 브라우저에서 사용하는 번호만 변경됩니다."}</p>
      <div class="buttons"><button type="button" data-close>취소</button><button type="submit" class="primary">${registration?"등록":"번호 변경"}</button></div>
    </form>`;
  const input=modal.querySelector("input"),status=modal.querySelector("[role=status]");
  const form=modal.querySelector("form");
  form.onkeydown=e=>{
    if(quickFavoriteEnter(e,false)==="block")e.preventDefault();
  };
  form.onsubmit=e=>{
    e.preventDefault();
    try{
      const result=change(input.value);
      if(!result?.error){modal.close();return;}
      if(result.restore)input.value=result.restore;
      status.textContent=result.error;
    }catch{status.textContent="즐겨찾기 목록을 다시 열어 번호를 확인하세요.";}
    input.focus();input.select();
  };
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
  const hint=status.textContent;
  input.oninput=()=>{status.textContent=hint;};
  if(registration){
    input.value=registration.next;
    input.select();
    if(!input.value)status.textContent="마지막 번호가 999입니다. 사용하지 않는 번호를 입력하세요.";
  }else{
    input.value=row.slot.padStart(2,"0");
    input.select();
  }
  return modal;
}

function watchFavoriteChanges(modal,actor,cash,refresh){
  function changed(e){
    if(modal.open&&e.storageArea===localStorage&&quickFavoriteChanged(actor,cash,e.key))refresh();
  }
  window.addEventListener("storage",changed);
  modal.addEventListener("close",()=>window.removeEventListener("storage",changed),{once:true});
}

function reviewFavorites(readFavorites,actor,cash,products,select,move){
  const modal=document.createElement("dialog");
  modal.id="quickFavoriteReview";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-label","즐겨찾기 확인");
  const columns=[["date","거래일"],["book",cash?"장부":"거래처"],["kind","구분"],
    ["memo",cash?"적요":"품목 · 적요"],["ref","전표번호"],
    ...(cash?[]:[["amount","공급가액"],["tax","세액"]]),["total","합계"]];
  const numeric=field=>["amount","tax","total"].includes(field);
  modal.innerHTML=`<h2>즐겨찾기 확인 · ${cash?"입출금":"매입·매출"}</h2>
    <div class="pickerFields"><input type="search" aria-label="즐겨찾기 검색" placeholder="번호(1번) · ${cash?"장부":"거래처 · 품목"} · 적요 · 금액" autocomplete="off"></div>
    <p role="status"></p>
    <div class="favoriteTable"><table aria-label="원전표 목록"><thead><tr><th>번호</th>
      ${columns.map(([field,title])=>`<th class="${numeric(field)?"num":""}">${title}</th>`).join("")}
    </tr></thead><tbody></tbody></table></div>
    <div class="buttons"><small>번호 클릭 또는 행 더블클릭으로 선택합니다.</small><button type="button" data-close>닫기</button></div>`;
  const query=modal.querySelector("input"),body=modal.querySelector("tbody"),status=modal.querySelector("[role=status]");
  const table=modal.querySelector(".favoriteTable");
  let rows=[],saved=readFavorites();
  function render(){
    rows=quickFavoriteRows(saved,query.value,cash,products);
    status.textContent=rows.length?`원전표 ${rows.length}건 · 금액 단위 원`:
      saved.length?"검색 결과가 없습니다.":"등록된 즐겨찾기가 없습니다.";
    body.innerHTML=rows.map(r=>r.usable?
      `<tr><td><button type="button" data-slot="${r.slot}">${r.slot}번</button>
        <button type="button" data-change="${r.slot}" aria-label="${r.slot}번 즐겨찾기 번호 변경">변경</button></td>
        ${columns.map(([field,title])=>{
          const value=r[field]||"—";
          const tone=numeric(field)&&amountTone(value);
          const attr=tone?' data-amount="'+tone+'"':"";
          const content=field==="kind"?tradeLabel(r.kindCode,value):esc(value);
          return `<td data-label="${title}" class="${numeric(field)?"num":""} ${field}"${attr}>${content}</td>`;
        }).join("")}</tr>`:
      `<tr><td>${r.slot}번</td><td colspan="${columns.length}">사용 불가 · 원전표 확인</td></tr>`).join("");
    table.scrollTop=0;
  }
  function choose(row){
    if(!row?.usable)return;
    modal.close();
    select(row);
  }
  body.ondblclick=e=>{
    if(!modal.open||e.target.closest("button"))return;
    const slot=e.target.closest("tr")?.querySelector("[data-slot]")?.dataset.slot;
    if(slot)choose(rows.find(r=>r.slot===slot));
  };
  body.onclick=e=>{
    const slot=e.target.closest("[data-slot]")?.dataset.slot;
    if(slot)choose(rows.find(r=>r.slot===slot));
    const number=e.target.closest("[data-change]")?.dataset.change;
    if(!number)return;
    const row=rows.find(r=>r.slot===number);
    if(!row?.usable)return;
    const editor=changeFavoriteNumber(row,value=>{
      const result=move(row,value);
      if(result.error)return result;
      const {next}=result;
      saved=readFavorites();
      query.value="";
      render();
      status.textContent=number+"번을 "+next+"번으로 변경했습니다.";
      editor.addEventListener("close",()=>body.querySelector(`[data-slot="${next}"]`)?.focus());
    });
  };
  watchFavoriteChanges(modal,actor,cash,()=>{
    // Keep the filter and any open number editor. Its submit rechecks the original ID.
    const inList=body.contains(document.activeElement);
    try{
      saved=readFavorites();
      render();
      status.textContent="다른 창에서 목록이 변경되었습니다. "+status.textContent;
    }catch{
      saved=[];
      render();
      status.textContent="즐겨찾기 목록을 다시 열어 번호를 확인하세요.";
    }
    if(inList)query.focus();
  });
  query.oninput=render;
  query.onkeydown=e=>{
    if(e.key==="Enter"&&plainEntryKey(e)&&rows.length===1){
      e.preventDefault();
      choose(rows[0]);
    }
  };
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  render();modal.showModal();
}

// Show the original slip direction even in the separate canceled group.
// Refunds and payments are independent entries, not merchandise returns.
export function quickHistoryAmounts({kind,gross,tax}){
  const returned=kind==="sale_return"||kind==="purchase_return";
  const signed=value=>returned&&value>0n?-value:value;
  return {gross:signed(BigInt(gross)),tax:signed(BigInt(tax??0))};
}

export function quickHistoryRows(entries,actor,from,to,state){
  if(!Number.isSafeInteger(actor)||actor<=0||!from||!to||from>to)return [];
  const rows=[];
  for(const entry of entries){
    if(entry.quick_entry!==true||entry.author!==actor||!["draft","posted"].includes(entry.state)||
        entry.trade_date<from||entry.trade_date>to)continue;
    const status=entry.reversal_id?"reversed":entry.state;
    if(state&&state!==status)continue;
    rows.push({entry,status});
  }
  return rows.sort((a,b)=>a.entry.trade_date.localeCompare(b.entry.trade_date)||a.entry.serial-b.entry.serial);
}

// History can span both books. Resolve the shortcut in the row's own book,
// independent of the tab that opened the report.
function historyFavorites(section,rows,actor,onSaved,originals){
  const numbers=cash=>quickFavoriteNumbers(localStorage,actor,cash);
  const assigned=(cash,slots)=>new Map(slots.map(slot=>[localStorage.getItem(favoriteKey(actor,cash,slot)),slot]));
  const buttons=[];
  for(const [i,cell] of section.querySelectorAll("tbody tr td:last-child").entries()){
    const {entry:r}=rows[i],cash=!!r.book_id;
    if(!copyableSlip(r,cash))continue;
    // A newly posted source isn't available to the still-open picker.
    if(originals&&!copyableSlip(originals.get(r.id),cash)){
      const hint=document.createElement("small");
      hint.dataset.historyHint="";
      hint.textContent="즐겨찾기는 장부 재조회 후 등록하세요.";
      cell.append(hint);
      continue;
    }
    const button=document.createElement("button");
    button.type="button";
    button.dataset.historyFavorite="";
    cell.append(button);
    const mark=slot=>{
      button.textContent=slot.padStart(2,"0")+"번 등록됨";
      button.disabled=true;
      button.removeAttribute("aria-label");
      button.removeAttribute("aria-haspopup");
    };
    const fail=()=>{button.textContent="저장소 확인 필요";button.disabled=true;};
    buttons.push({cash,id:r.id,mark,fail,reset:()=>{
      button.disabled=false;
      button.textContent="즐겨찾기";
      button.setAttribute("aria-haspopup","dialog");
      button.setAttribute("aria-label",r.reference+" 즐겨찾기 등록");
    }});
    cell.closest("tr").oncontextmenu=e=>{
      if(button.disabled||e.defaultPrevented||e.shiftKey||!window.getSelection()?.isCollapsed)return;
      e.preventDefault();
      button.click();
    };
    button.onclick=()=>{
      try{
        const {slots,next}=numbers(cash);
        const present=assigned(cash,slots).get(r.id);
        if(present)return mark(present);
        const info={kind:caption(r),book:r.party||r.book,ref:r.reference,total:money(r.gross)};
        changeFavoriteNumber(info,value=>{
          const existing=assigned(cash,numbers(cash).slots).get(r.id);
          if(existing){mark(existing);return;}
          const result=registerQuickFavorite(localStorage,actor,cash,r,value);
          if(result.error)return result;
          mark(result.slot);
          onSaved(cash);
        },{scope:cash?"입출금":"거래처원장",next});
      }catch{fail();}
    };
  }
  function refresh(){
    const index=new Map();
    for(const {cash,id,mark,reset,fail} of buttons){
      try{
        if(!index.has(cash))index.set(cash,assigned(cash,numbers(cash).slots));
        const slot=index.get(cash).get(id);
        if(slot)mark(slot);
        else reset();
      }catch{fail();}
    }
  }
  refresh();
  return refresh;
}

export function quickHistoryOrigin(row,entries){
  const expected={sale_return:"sale",receipt:"sale",purchase_return:"purchase",payment:"purchase"}[row.kind];
  if(!expected||!row.target_id)return "";
  const source=entries.get(row.target_id);
  if(!source)return row.target?"원전표 "+row.target:"원전표 정보 없음";
  if(source.kind!==expected||!row.party_id||source.party_id!==row.party_id)return "원전표 연결 확인 필요";
  return ["원전표",source.trade_date,recentVoucherLabel(source),orderReference(source)].filter(Boolean).join(" · ");
}

export function quickHistoryItem(row,product){
  if(!row.sku_id||!["sale","purchase","sale_return","purchase_return"].includes(row.kind))return "";
  const name=product?[product.code,product.name].filter(Boolean).join(" · "):"품목 정보 없음";
  const sign=row.kind.endsWith("_return")?"-":"";
  return name+" · 수량 "+sign+money(row.quantity)+(product?.unit||"")+" · 단가 "+money(row.price)+"원";
}

// The trade records the intended book. Only a separate receipt or payment
// entry records a settlement, even when the trade is already posted.
export function quickHistoryPayment(row,books){
  if(!trades.includes(row.kind))return row.party_id&&row.book_id?row.book||"장부 재확인":"";
  const plan=row.payment_plan;
  if(!plan)return "";
  const method=Object.hasOwn(paymentNames,plan.method)?paymentNames[plan.method]:"방법 재확인";
  const book=books.get(plan.book);
  return "입력 시 예정 · "+method+" · "+(book?.name?bookLabel(book):"장부 재확인");
}

export function quickHistoryMonth(start,today){
  if(!tradeWeekday(start)||!tradeWeekday(today)||start>today)return null;
  const from=start.slice(0,8)+"01";
  const last=new Date(from+"T00:00:00Z");
  last.setUTCMonth(last.getUTCMonth()+1,0);
  const end=last.toISOString().slice(0,10);
  return {from,to:end<today?end:today};
}

export function quickHistoryError(db,fresh){
  if(!Number.isSafeInteger(db.actor)||db.actor<=0||fresh?.actor!==db.actor||
      !Array.isArray(fresh.permissions)||!fresh.permissions.includes("erp_finance_view")||
      fresh.permissions.includes("erp_finance_write")!==db.permissions.includes("erp_finance_write"))
    return "사용자 또는 권한이 변경되었습니다. 다시 로그인해 주세요.";
  if(!fresh.asOf||!["entries","products","books"].every(key=>Array.isArray(fresh.finance?.[key])))
    return "거래 자료를 확인할 수 없습니다. 다시 조회하세요.";
  return "";
}

// Keep the refreshed report across openings without replacing in-progress form data.
function quickHistoryLauncher(db,api,day,onSaved){
  const report={finance:db.finance,asOf:db.asOf};
  return ()=>quickHistory(db,day(),onSaved,api,report);
}
function quickTodayButton(db,api){
  const button=document.createElement("button");
  button.type="button";
  button.dataset.quickToday="";
  button.setAttribute("aria-haspopup","dialog");
  button.title="오늘 내가 저장한 빠른전표 조회";
  button.textContent="오늘거래 내역 · 내 빠른전표";
  button.onclick=quickHistoryLauncher(db,api,kstDate);
  return button;
}
function quickHistory(db,day,onSaved,api,report){
  if($("tradePreview"))return;
  const modal=document.createElement("dialog"),today=kstDate();
  modal.id="tradePreview";
  modal.className="journalPrint quickHistory";
  modal.setAttribute("aria-label","빠른전표 발행내역");
  const labels={draft:"초안",posted:"확정",reversed:"취소"};
  const columns=["날짜","장부명","구분","전표번호","적요","금액","세액","합계","결제장부","상태"];
  let loading=false,selected=null;
  modal.innerHTML=`<form class="buttons">
    <label>시작일<input type="date" name="from" value="${day}" max="${today}" required></label>
    <label>종료일<input type="date" name="to" value="${day}" max="${today}" required></label>
    <label>상태<select name="state"><option value="">전체</option>${opts(Object.entries(labels))}</select></label>
    <button type="button" data-history-today title="상태를 유지하고 거래일을 오늘로 설정">오늘 거래</button>
    <button type="button" data-history-month title="시작일이 속한 달의 첫날부터 말일까지 선택합니다. 이번 달은 오늘까지입니다.">시작일 기준 월 선택</button>
    <button type="button" data-history-refresh>다시 조회</button>
    <small role="status" data-history-status></small>
    <button type="button" data-close>닫기</button><button type="submit" class="primary">인쇄</button>
  </form><section class="quickRows"></section>`;
  const form=modal.querySelector("form"),f=form.elements,section=modal.querySelector("section");
  const print=form.querySelector("[type=submit]");
  const reload=form.querySelector("[data-history-refresh]"),status=form.querySelector("[data-history-status]");
  const month=form.querySelector("[data-history-month]");
  let refreshFavorites;
  function draw(restore=false){
    refreshFavorites=null;
    const from=f.from.value,to=f.to.value;
    print.disabled=true;
    month.disabled=!f.from.validity.valid;
    reload.disabled=loading||!form.checkValidity()||from>to;
    status.textContent=loading?"다시 조회 중…":report.error||String(report.asOf).slice(0,19).replace("T"," ")+" 기준";
    if(loading||report.error){
      section.replaceChildren();
      return;
    }
    if(reload.disabled){
      section.textContent="거래일 범위를 확인하세요. 오늘까지 조회할 수 있습니다.";
      return;
    }
    const {entries,products:items,books:accounts}=report.finance;
    const rows=quickHistoryRows(entries,db.actor,from,to,f.state.value);
    const origins=new Map(entries.map(entry=>[entry.id,entry]));
    const products=new Map(items.map(p=>[p.id,p]));
    const books=new Map(accounts.map(book=>[book.id,book]));
    const totals=new Map();
    const body=rows.map(({entry:r,status})=>{
      const {gross,tax}=quickHistoryAmounts(r);
      const sum=totals.get(status)||{count:0,tax:0n,gross:0n};
      sum.count++;sum.tax+=tax;sum.gross+=gross;
      totals.set(status,sum);
      const label=[r.party||r.book,r.party_code].filter(Boolean).join(" · ");
      const values=[r.trade_date,label,caption(r),voucherNumber(r),r.memo,gross-tax,tax,gross,
        quickHistoryPayment(r,books),labels[status]];
      return "<tbody>"+reportRow(values,columns,r.kind)+"</tbody>";
    }).join("");
    const sums=Array.from(totals,([key,t])=>`<p class="printSum"><span>${labels[key]} ${t.count}건</span>
      <span>금액 ${amountHTML(t.gross-t.tax,true)}</span>
      <span>세액 ${amountHTML(t.tax,true)}</span>
      <span>합계 ${amountHTML(t.gross,true)}</span></p>`).join("");
    section.innerHTML=`<h2>빠른전표 발행내역</h2>
      <p>${esc(from)} ~ ${esc(to)}　내 입력 · ${esc(labels[f.state.value]||"전체")}　${rows.length}건</p>
      ${body?`<div><table><thead><tr>${columns.map(c=>"<th>"+c+"</th>").join("")}</tr></thead>${body}</table></div>${sums}`:
        '<p role="status">조건에 맞는 빠른전표가 없습니다.</p>'}
      <small>빠른전표로 저장한 거래만 원래 거래일과 현재 상태로 표시합니다. 경로 기록 전 자료와 폐기 건은 제외합니다.<br>
      반입·반출은 감액으로 표시합니다. 취소 건은 원래 금액으로 따로 합산합니다.<br>
      ‘입력 시 예정’은 매입·매출 입력 당시 지정한 결제방법과 장부입니다. 실제 수금·지급은 별도 행이며 잔액은 원장에서 확인하세요.</small>`;
    const links=[];
    for(const [i,cell] of section.querySelectorAll("tbody tr td:nth-child(5)").entries()){
      const r=rows[i].entry,item=quickHistoryItem(r,products.get(r.sku_id));
      const number=cell.previousElementSibling,link=document.createElement("button");
      const printed=document.createElement("span");
      printed.textContent=link.textContent=number.textContent;
      link.type="button";
      link.dataset.historyEntry=r.id;
      link.title="전표 이력 보기";
      link.setAttribute("aria-haspopup","dialog");
      link.setAttribute("aria-label",voucherNumber(r)+" 전표 이력");
      link.onclick=()=>{
        selected=r.id;
        showEntryHistory({...db,finance:report.finance},api,r.id);
      };
      link.onkeydown=e=>{
        const next=journalRowStep(e,i,links.length);
        if(next===undefined)return;
        e.preventDefault();
        links[next].focus();
      };
      links.push(link);
      number.replaceChildren(printed,link);
      const origin=quickHistoryOrigin(r,origins);
      const account=journalAccount(r.kind);
      const accountNote=account&&account!==kinds[r.kind]?"계정과목 · "+account:"";
      if(!item&&!origin&&!accountNote)continue;
      const detail=document.createElement("small");
      detail.dataset.historyItem="";
      detail.textContent=[accountNote,item,origin].filter(Boolean).join(" · ");
      cell.append(detail);
    }
    if(onSaved&&rows.length&&db.permissions.includes("erp_finance_write")){
      const originals=entries===db.finance.entries?null:new Map(db.finance.entries.map(entry=>[entry.id,entry]));
      refreshFavorites=historyFavorites(section,rows,db.actor,onSaved,originals);
    }
    print.disabled=!rows.length;
    const current=selected&&links.find(link=>link.dataset.historyEntry===selected);
    if(!current)selected=null;
    if(restore)(current||reload).focus();
  }
  reload.onclick=async()=>{
    if(reload.disabled)return;
    loading=true;
    draw();
    try{
      const fresh=await api();
      if(!modal.open)return;
      report.error=quickHistoryError(db,fresh);
      if(!report.error){
        report.finance=fresh.finance;
        report.asOf=fresh.asOf;
      }
    }catch{
      if(!modal.open)return;
      report.error="거래 자료를 불러오지 못했습니다. 다시 조회하세요.";
    }
    loading=false;
    const restore=!modal.contains(document.activeElement)||document.activeElement===reload;
    draw(restore);
    if(restore&&report.error)reload.focus();
  };
  const sync=e=>{
    if(!modal.open||e.storageArea!==localStorage)return;
    // The parent picker handles its own storage events. onSaved covers local writes.
    if(quickFavoriteChanged(db.actor,true,e.key)||quickFavoriteChanged(db.actor,false,e.key))refreshFavorites?.();
  };
  form.oninput=()=>draw();
  month.onclick=()=>{
    const limit=kstDate(),range=quickHistoryMonth(f.from.value,limit);
    if(!range)return;
    f.from.max=f.to.max=limit;
    f.from.value=range.from;
    f.to.value=range.to;
    draw();
  };
  form.querySelector("[data-history-today]").onclick=()=>{
    f.from.value=f.to.value=f.from.max=f.to.max=kstDate();
    draw();
  };
  form.onsubmit=e=>{e.preventDefault();draw();if(!print.disabled)window.print();};
  form.querySelector("[data-close]").onclick=()=>modal.close();
  if(onSaved)window.addEventListener("storage",sync);
  else{
    print.hidden=true;
    form.onsubmit=e=>e.preventDefault();
  }
  modal.onclose=()=>{window.removeEventListener("storage",sync);modal.remove();};
  document.body.append(modal);
  draw();modal.showModal();
}

// Both direct and favorite copies resolve the posted source by ID, even in a different ledger.
export function copySourceError(fresh,db,original,cash,byId=null){
  if(!fresh||fresh.actor!==db.actor||!["erp_finance_view","erp_finance_write"].every(p=>fresh.permissions?.includes(p)))
    return "사용자 또는 권한이 변경되었습니다. 다시 로그인해 주세요.";
  const row=byId?byId.get(original.id):fresh.finance?.entries?.find(r=>r.id===original.id);
  if(!row)return "원전표를 찾지 못했습니다. 장부를 다시 조회하세요.";
  const reason=copyBlockReason(row,cash);
  if(reason)return reason+" · 이 원전표는 사용할 수 없습니다.";
  if(["kind","party_id","book_id","sku_id","cost_type","quantity","price","tax","memo","reference",
      "trade_date","manual_group","voucher_ref","voucher_line","voucher_count","party_code","party","gross"]
    .some(key=>row[key]!==original[key]))return "원전표 내용이 변경되었습니다. 장부를 다시 조회하세요.";
  if(cash){
    const previous=uniqueCashBooks(db.finance.books).get(row.book_id);
    const current=uniqueCashBooks(fresh.finance.books).get(row.book_id);
    if(!sameCashBook(previous,current))return "입출금 장부 정보가 변경되었습니다. 장부를 다시 조회하세요.";
  }
  return row.sku_id?priceProductError(db,fresh,row.sku_id):"";
}

// A number refers to the displayed description, not a new row that took its place.
export function quickDescriptionChanged(value,shown,latest){
  const number=value.split("/")[1]?.trim();
  if(!number||!/^\d+$/.test(number))return false;
  return descriptionChanged(descriptionAtNumber(number,shown),descriptionAtNumber(number,latest));
}

export function descriptionChanged(previous,current){
  return !previous||!current||previous.retired||current.retired||previous.kind!==current.kind||previous.template!==current.template||
    previous.name!==current.name||previous.body!==current.body;
}

export function copiedCashLabel(books,scope,source,target){
  const selected=books.find(b=>b.id===scope),original=books.find(b=>b.id===source);
  const draft=books.find(b=>b.id===target);
  if(!original)return "";
  const parts=[];
  if(selected&&scope!==source)parts.push("조회 장부 · "+bookLabel(selected));
  if(source!==target||parts.length)parts.push("원전표 장부 · "+bookLabel(original));
  parts.push("초안 장부 · "+(draft?bookLabel(draft):"선택 필요"));
  return parts.join(" / ");
}

function quickTrade(db,cash,source,getEntry,choose,startNew,products,{switchBook,date,dateNotice,scopeId,api}={}){
  if(document.querySelector("dialog[open]"))return;
  const actor=db.actor,unavailable=new Set();
  const lookup=id=>unavailable.has(id)?null:getEntry(id);
  let descriptions=db.finance.slipDescriptions;
  const modal=document.createElement("dialog");
  modal.id="quickTrade";
  modal.className="ledgerPicker";
  const heading=source?"즐겨찾기 등록":"빠른전표입력";
  modal.setAttribute("aria-label",heading);
  const ledger=!source&&!cash&&scopeId&&db.parties.find(p=>p.id===scopeId);
  const book=!source&&cash&&scopeId&&db.finance.books.find(b=>b.id===scopeId);
  const label=r=>[ledger&&r.party_id!==ledger.id?"다른 거래처":book&&r.book_id!==book.id?"다른 장부":"",caption(r),r.trade_date,r.party_code,r.party||r.book,r.reference,r.memo,
    r.gross==null?"":"합계 "+money(r.gross)+"원"].filter(Boolean).join(" · ");
  const io=cash?[["expense","1. 출금"],["income","2. 입금"]]:
    [["payment","1. 출금 · 지급"],["receipt","2. 입금 · 수금"],["purchase","3. 매입"],
      ["sale","4. 매출"],["sale_return","5. 반입"],["purchase_return","6. 반출"]];
  modal.innerHTML=`<h2>${heading} · ${cash?"입출금":"거래처원장"}
    ${switchBook?`<button type="button" data-quick-switch>${cash?"거래처원장으로 전환":"입출금 장부로 전환"}</button>`:""}</h2>
    <p>${source?esc(label(source)):"자료입력(Insert)으로 거래일을 선택하세요. 일자에서 Enter를 누르면 거래 구분을 숫자로 고를 수 있습니다. 장부와 재고는 확정할 때 반영됩니다."}</p>
    ${source?"":`<div class="quickDate" role="group" aria-label="거래일">
      <span><button type="button" data-quick-insert aria-keyshortcuts="Insert" title="거래일 입력 (Insert)">자료입력</button><span hidden>거래일</span></span>
      <select name="quickYear" aria-label="거래 연도"></select>
      <select name="quickMonth" aria-label="거래 월"></select>
      <select name="quickDay" aria-label="거래 일"></select>
      <small aria-live="polite"></small>
      <button type="button" data-today>오늘</button>
    </div>
    <div class="quickKinds${cash?"":" partyKinds"}" role="group" aria-label="새 전표 구분">${io.map(([kind,title])=>
      `<button type="button" data-quick-kind="${kind}"${tradeAttribute(kind)}>${title}</button>`).join("")}</div>`}
    <form class="pickerFields" autocomplete="off"><label>즐겨찾기 번호<input name="slot" type="text" inputmode="numeric" maxlength="3" pattern="0[1-9]|[1-9][0-9]{0,2}" placeholder="1~999" required></label>
      ${cash&&!source?`<label hidden>새 금액 (원)<input name="fastAmount" inputmode="numeric" placeholder="금액 입력" disabled></label>
        <button type="button" data-fast-memo hidden disabled>적요 입력</button>`:""}
      <button type="submit" class="primary">${source?"등록":"불러오기"}</button></form>
    <p role="status"></p>
    ${cash&&!source?'<div data-fast-descriptions hidden><small></small><div class="pickerList"></div></div>':""}
    <div class="pickerList" data-saved></div>
    <div class="buttons"><small>이 브라우저의 현재 계정에만 저장합니다.</small>
      ${source?"":'<button type="button" data-favorite-review aria-haspopup="dialog">즐겨찾기 확인</button><button type="button" data-quick-report aria-haspopup="dialog">발행내역</button>'}
      ${cash&&!source?'<button type="button" data-fast-toggle aria-pressed="false">번개입력</button>':""}
      <button type="button" data-close>닫기</button></div>`;
  const form=modal.querySelector("form"),input=form.elements.slot;
  const day=source?null:bindQuickDate(modal.querySelector(".quickDate"),date,dateNotice);
  const changeBook=modal.querySelector("[data-quick-switch]");
  if(changeBook)changeBook.onclick=()=>{
    const chosen=day(),notice=day.notice();
    modal.close();
    modal.remove();
    switchBook(chosen,notice);
  };
  if(!source)modal.querySelector("[data-quick-report]").onclick=quickHistoryLauncher(db,api,day,syncFavorites);
  function syncFavorites(book){
    if(book!==cash)return;
    render();
    if(!preview)return;
    try{
      if(localStorage.getItem(key(preview.slot))!==preview.id){
        clearPreview();
        status.textContent="목록이 변경되었습니다. 다시 선택하세요.";
      }else if(fast)previewAmount();
      else status.textContent=preview.label;
    }catch{clearPreview();fail();}
  }
  const buttons=modal.querySelectorAll("[data-quick-kind]");
  bindTradeNumbers(buttons);
  const side=ledger?.trade_side;
  const preferred=Array.from(buttons).find(button=>button.dataset.quickKind===side);
  if(preferred){
    modal.querySelector("h2 + p").textContent="일자에서 Enter를 누르면 "+preferred.textContent.trim()+
      "에 초점이 이동합니다. Enter로 열거나 다른 거래 번호를 누르세요. 장부와 재고는 확정할 때 반영됩니다.";
  }
  if(ledger||book){
    const scope=document.createElement("strong");
    scope.dataset[book?"quickBook":"quickParty"]="";
    scope.textContent=book?"조회 장부 · "+bookLabel(book):"선택 원장 · "+partyLabel(ledger);
    modal.querySelector("h2 + p").prepend(scope,document.createElement("br"));
  }
  // Keep the chosen date and the other trade buttons available when setup is incomplete.
  function missingSetup(button,message,register){
    modal.querySelector("[data-quick-missing]")?.remove();
    const hint=document.createElement("p");
    hint.dataset.quickMissing="";
    hint.setAttribute("role","alert");
    hint.textContent=message;
    if(register){
      const add=document.createElement("button");
      add.type="button";
      add.dataset.quickRegister="";
      add.textContent="입출금 장부 등록";
      add.onclick=()=>{
        modal.close();
        register.focus();
        register.click();
      };
      hint.append(" ",add);
    }
    button.parentElement.after(hint);
    hint.scrollIntoView({block:"nearest"});
  }
  for(const button of buttons){
    button.onclick=()=>{
      const kind=button.dataset.quickKind;
      if((cash||kind==="payment"||kind==="receipt")&&!db.finance.books.length){
        const register=switchBook&&$("dayFirstBook");
        return missingSetup(button,register?"입출금 장부를 먼저 등록하세요.":"기초관리 → 장부 추가에서 입출금 장부를 등록하세요.",register);
      }
      if(!cash&&!db.parties.length)return missingSetup(button,"기초관리 → 거래처에서 거래처를 먼저 등록하세요.");
      if((kind==="sale"||kind==="purchase")&&!db.parties.some(p=>acceptsTradeParty(p,kind))){
        return missingSetup(button,missingTradeParty(kind,null,false));
      }
      // The source selector can decline to open. Keep the date and shortcuts until it accepts.
      startNew(kind,day(),{
        close:()=>modal.close(),
        missing:message=>missingSetup(button,message)
      });
    };
  }
  const list=modal.querySelector("[data-saved]"),status=modal.querySelector("[role=status]");
  const menu=modal.querySelector("[data-fast-descriptions]");
  const key=slot=>favoriteKey(actor,cash,slot);
  const fail=()=>{status.textContent="이 브라우저에서 즐겨찾기를 저장하거나 불러올 수 없습니다.";};
  const toggle=modal.querySelector("[data-fast-toggle]"),amount=form.elements.fastAmount;
  const memoButton=modal.querySelector("[data-fast-memo]");
  const hint=modal.querySelector("p"),menuHint=hint.textContent;
  let fast=false,preview=null;
  const insert=modal.querySelector("[data-quick-insert]");
  if(insert){
    const dateField=modal.querySelector("[name=quickDay]");
    insert.onclick=()=>dateField.focus();
    const clearMissing=()=>modal.querySelector("[data-quick-missing]")?.remove();
    modal.querySelector(".quickDate").addEventListener("change",clearMissing);
    modal.querySelector("[data-today]").addEventListener("click",clearMissing);
    modal.onkeydown=e=>{
      if(fast)return;
      // Holding Enter while moving to the first choice must not start a trade.
      if(e.repeat&&e.key==="Enter"&&e.target.matches("[data-quick-kind]")){
        e.preventDefault();
        return;
      }
      const action=quickEntryKey(e,e.target===dateField);
      if(!action)return;
      e.preventDefault();
      e.stopPropagation();
      if(action==="day")insert.click();
      else (preferred||buttons[0]).focus();
    };
  }
  function clearPreview(){
    preview=null;
    if(menu){menu.hidden=true;menu.querySelector(".pickerList").replaceChildren();}
    if(amount){amount.value="";amount.inputMode="numeric";amount.disabled=true;memoButton.disabled=true;}
  }
  function prepareDescriptions(kind){
    const rows=matchingDescriptions(descriptions||[],kind,"");
    preview.descriptions=rows;
    menu.querySelector("small").textContent=kinds[kind]+" · 이 목록의 적요 번호를 입력하거나 선택하세요.";
    const options=menu.querySelector(".pickerList");
    options.replaceChildren();
    rows.forEach(({name,body},i)=>{
      const button=document.createElement("button");
      button.type="button";
      button.dataset.fastDescription=String(i+1);
      button.textContent=`${i+1}. ${name} · ${body}`;
      button.onclick=()=>{
        const raw=amount.value.split("/")[0].trim();
        if(preview?.descriptions!==rows||!quickCashAmount(raw))return;
        amount.value=raw+"/"+(i+1);
        previewAmount();
        amount.focus();
      };
      options.append(button);
    });
  }
  function previewAmount(){
    if(!preview)return;
    const next=quickCashEntry(amount.value,preview.descriptions);
    const [raw,memo,extra]=amount.value.split("/"),withMemo=memo!==undefined;
    menu.hidden=!withMemo||extra!==undefined||!preview.descriptions.length||!quickCashAmount(raw);
    memoButton.disabled=withMemo||!next.price;
    amount.inputMode=withMemo?"text":"numeric";
    const message=!amount.value?"새 금액을 입력하세요.":
      !menu.hidden&&!memo.trim()?
      "적요 내용을 입력하거나 아래에서 선택하세요.":next.error||
      "새 금액 "+money(next.price)+"원"+(next.memo?" · 새 적요 "+next.memo:"");
    status.textContent=preview.label+" · "+message;
    if(menu.hidden)return;
    const active=next.price&&/^\d+$/.test(memo.trim())?Number(memo):0;
    revealQuickDescription(menu.querySelector(".pickerList"),active);
    // On short screens the sticky footer can cover the selected row. Make room
    // inside the dialog after the status wraps, keeping the amount label visible.
    if((active||!memo.trim())&&modal.scrollHeight>modal.clientHeight){
      const top=Math.max(modal.getBoundingClientRect().top,modal.querySelector("h2").getBoundingClientRect().bottom);
      const room=amount.closest("label").getBoundingClientRect().top-top-4;
      const overlap=menu.getBoundingClientRect().bottom-modal.querySelector(".buttons").getBoundingClientRect().top;
      modal.scrollTop+=Math.min(room,Math.max(0,overlap));
    }
  }
  function previewSlot(advance){
    const slot=quickFavoriteSlot(input.value);
    // Replacing the number with the same shortcut (e.g. 1 → 01) is not a new draft.
    const previous=fast&&preview?.slot===slot?{id:preview.id,value:amount.value}:null;
    clearPreview();
    const k=key(slot);
    try{
      if(!k){status.textContent="1~999 사이의 번호를 입력하세요.";return;}
      const id=localStorage.getItem(k);
      if(source){
        status.textContent=id?"이미 등록된 번호입니다. 다른 번호를 입력하세요.":"등록할 수 있는 번호입니다.";
        return;
      }
      if(!id){status.textContent="등록되지 않은 번호입니다.";return;}
      const row=lookup(id);
      if(!copyableSlip(row,cash)){status.textContent="사용 불가 · 원전표를 확인하세요.";return;}
      preview={slot,id,label:slot+"번 · 원전표 "+label(row)};
      if(!fast){status.textContent=preview.label;return;}
      amount.disabled=false;
      if(previous?.id===id)amount.value=previous.value;
      prepareDescriptions(row.kind);
      previewAmount();
      // Keep 12 editable when e.g. 123 is also a registered favorite.
      const longer=input.value.length===2&&slot.length===2&&
        Array.from({length:10},(_,i)=>slot+i).some(n=>localStorage.getItem(key(n))!==null);
      if(advance&&input.value.length>=2&&!longer)amount.focus();
    }catch{fail();}
  }
  input.oninput=e=>previewSlot(!e.isComposing);
  form.onkeydown=e=>{
    const action=quickFavoriteEnter(e,fast&&e.target===input);
    if(!action)return;
    e.preventDefault();
    if(action==="amount"){
      previewSlot(false);
      if(preview)amount.focus();
    }
  };
  if(toggle){
    amount.oninput=previewAmount;
    memoButton.onclick=()=>{
      if(!preview||!quickCashAmount(amount.value))return;
      amount.value=amount.value.trim()+"/";
      previewAmount();
      amount.focus();
      amount.setSelectionRange(amount.value.length,amount.value.length);
    };
    toggle.onclick=()=>{
      fast=!fast;
      if(changeBook)changeBook.disabled=fast;
      toggle.setAttribute("aria-pressed",String(fast));
      toggle.textContent=fast?"메뉴보기":"번개입력";
      hint.textContent=fast?"한 자리 번호는 01처럼 쓰거나 숫자 뒤에 Enter를 누르세요. 금액만 쓰면 원래 적요가 유지됩니다. 새 적요는 12000/택배비 또는 12000/2처럼 현재 목록의 번호로 입력하세요.":menuHint;
      modal.querySelector(".quickKinds").hidden=fast;
      insert.hidden=fast;
      insert.nextElementSibling.hidden=!fast;
      amount.closest("label").hidden=!fast;
      memoButton.hidden=!fast;
      form.querySelector("[type=submit]").textContent=fast?"전표 검토":"불러오기";
      form.classList.toggle("quickCash",fast);
      previewSlot(false);
      input.focus();
      input.select();
    };
  }
  let checking=false;
  async function pick(slot,id,fastEntry){
    if(checking)return;
    if(!id){status.textContent="등록되지 않은 번호입니다.";return;}
    const r=lookup(id);
    if(!copyableSlip(r,cash)){status.textContent="원전표를 다시 확인하세요. 취소·연결된 전표는 사용할 수 없습니다.";return;}
    const current=()=>{
      try{if(localStorage.getItem(key(slot))===id&&(!fastEntry||preview?.id===id))return true;}
      catch{fail();return false;}
      clearPreview();
      render();
      status.textContent="목록이 변경되었습니다. 다시 선택하세요.";
      return false;
    };
    if(!current())return;
    let restore=document.activeElement,copyReturns,copyBooks;
    const controls=modal.querySelectorAll(":scope > :not(.buttons):not([role=status]), :scope > .buttons button:not([data-close])");
    checking=true;
    status.textContent="원전표를 확인하고 있습니다.";
    status.tabIndex=-1;
    status.focus();
    for(const el of controls)el.inert=true;
    try{
      const fresh=await api();
      if(!modal.open||!current())return;
      const error=copySourceError(fresh,db,r,cash);
      if(error){
        if(fresh?.actor===actor&&fresh.finance?.entries?.some(row=>row.id===id&&!copyableSlip(row,cash))){
          unavailable.add(id);
          render();
        }
        status.textContent=error;
        return;
      }
      if(cash)copyBooks=fresh.finance.books;
      else if(r.sku_id)copyReturns=returnAllocations(fresh.finance.entries);
      if(fastEntry){
        descriptions=fresh.finance.slipDescriptions||[];
        if(quickDescriptionChanged(amount.value,preview.descriptions,matchingDescriptions(descriptions,r.kind,""))){
          amount.value=amount.value.split("/")[0]+"/";
          prepareDescriptions(r.kind);
          previewAmount();
          status.textContent="적요 목록이 변경되었습니다. 금액은 유지했습니다. 적요를 다시 선택하거나 직접 입력하세요.";
          restore=amount;
          return;
        }
      }
    }catch{
      if(modal.open&&current())status.textContent="원전표 조회에 실패했습니다. 입력을 유지했습니다. 다시 시도하세요.";
      return;
    }finally{
      checking=false;
      for(const el of controls)el.inert=false;
      if(modal.open&&document.activeElement===status)
        (restore?.isConnected&&modal.contains(restore)&&!restore.disabled?restore:input).focus();
    }
    modal.close();
    choose(r,day(),fastEntry,{copyReturns,copyBooks});
  }
  function readFavorites(){
    return quickFavoriteNumbers(localStorage,actor,cash).slots.map(slot=>{
      const id=localStorage.getItem(key(slot));
      return {slot,id,row:lookup(id)};
    });
  }
  function selectFavorite({slot,id}){
    try{
      if(localStorage.getItem(key(slot))!==id||!copyableSlip(lookup(id),cash)){
        if(preview?.slot===slot)clearPreview();
        render();status.textContent="목록이 변경되었습니다. 다시 선택하세요.";
        return;
      }
      input.value=slot;
      if(preview?.slot!==slot||preview.id!==id)previewSlot(false);
      (fast&&preview?amount:input).focus();
    }catch{fail();}
  }
  function moveFavorite(row,value){
    const voucher=lookup(row.id);
    if(!copyableSlip(voucher,cash))return {error:"사용 불가 · 원전표를 확인하세요."};
    const result=moveFavoriteSlot(localStorage,actor,cash,row,value);
    if(result.next){
      render();
      if(preview?.slot===row.slot&&preview.id===row.id){
        input.value=result.next;
        preview={...preview,slot:result.next,label:result.next+"번 · 원전표 "+label(voucher)};
      }
      if(preview){
        if(fast)previewAmount();
        else status.textContent=preview.label;
      }
    }
    return result;
  }
  if(!source)modal.querySelector("[data-favorite-review]").onclick=()=>{
    try{reviewFavorites(readFavorites,actor,cash,products,selectFavorite,moveFavorite);}catch{fail();}
  };
  function render(){
    list.replaceChildren();
    try{
      const saved=readFavorites();
      status.textContent=saved.length?"즐겨찾기 "+saved.length+"건":"등록된 즐겨찾기가 없습니다.";
      for(const {slot,id,row:r} of saved){
        const row=document.createElement("div"),use=document.createElement("button"),remove=document.createElement("button");
        use.textContent=slot+"번　"+(copyableSlip(r,cash)?label(r):"사용 불가 · 원전표 확인");
        use.disabled=!!source||!copyableSlip(r,cash);
        use.onclick=()=>{
          if(fast)return selectFavorite({slot,id});
          try{pick(slot,id);}catch{fail();}
        };
        remove.textContent="해제";
        remove.setAttribute("aria-label",slot+"번 즐겨찾기 해제");
        row.onkeydown=e=>{
          if(e.key!=="Delete"||!plainEntryKey(e,true))return;
          e.preventDefault();
          e.stopPropagation();
          if(!e.repeat&&window.confirm(slot+"번 즐겨찾기를 해제할까요? 원전표는 그대로 유지됩니다."))remove.click();
        };
        remove.onclick=()=>{
          try{
            const changed=localStorage.getItem(key(slot))!==id;
            if(!changed)localStorage.removeItem(key(slot));
            if(preview?.slot===slot)clearPreview();
            render();
            if(changed)status.textContent="목록이 변경되었습니다. 다시 선택하세요.";
            else if(preview&&fast)previewAmount();
            else status.textContent=slot+"번 즐겨찾기를 해제했습니다. 원전표는 유지됩니다.";
            input.focus();
          }catch{fail();}
        };
        row.append(use,remove);list.append(row);
      }
    }catch{fail();}
  }
  form.onsubmit=e=>{
    e.preventDefault();
    const slot=quickFavoriteSlot(input.value),k=key(slot);
    if(!k)return;
    try{
      if(!source){
        if(!preview||preview.slot!==slot){previewSlot(false);return;}
        if(!fast)return pick(slot,preview.id);
        const value=quickCashEntry(amount.value,preview.descriptions);
        if(value.error){previewAmount();amount.focus();return;}
        return pick(slot,preview.id,value);
      }
      const result=registerQuickFavorite(localStorage,actor,cash,lookup(source.id),slot);
      if(result.error){status.textContent=result.error;return;}
      render();
      status.textContent=slot+"번으로 등록했습니다.";
      input.value="";
    }catch{fail();}
  };
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  if(!source)watchFavoriteChanges(modal,actor,cash,()=>syncFavorites(cash));
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  render();modal.showModal();
  if(switchBook)modal.querySelector("[name=quickDay]").focus();
  else if(source||!matchMedia("(max-width:760px)").matches)input.focus();
  if(source){
    try{
      input.value=quickFavoriteNumbers(localStorage,actor,cash).next;
      input.select();
      status.textContent=input.value?"번호를 확인하거나 바꾼 뒤 등록하세요.":
        "마지막 번호가 999입니다. 사용하지 않는 번호를 입력하세요.";
    }catch{fail();}
  }
}

function gradeLabel(finance,grade){
  const label=finance.gradeSettings?.ranks?.[grade-1]?.label;
  return grade+"등급"+(label?" · "+label:"");
}

// The ledger assigns grade 1 by default. A blank item rate does not
// authorize looking up the price of a different grade.
function customerGrade(db,party){
  if(!party||!db.parties.some(p=>p.id===party&&p.trade_side==="sale"))return null;
  const grade=db.finance.partyGrades?.[party]??1;
  return Number.isInteger(grade)&&grade>=1&&grade<=8?grade:null;
}

// Restrict only the manual picker, never the voucher, price lookup or order mapping.
export function tradedProductScope(finance,side,party){
  if(!party||!trades.includes(side))return null;
  const book=finance.privateBooks?.find(b=>b.party_id===party&&b.side===side);
  if(book?.enabled!==false)return {locked:true};
  const ids=new Set();
  for(const row of finance.entries){
    if(row.party_id===party&&row.kind===side&&row.sku_id&&row.state==="posted"&&
      !row.reversal_id&&!row.cost_type&&row.quantity>0)ids.add(row.sku_id);
  }
  return {ids,party,side,revision:book.revision};
}

// Alias matches identify products, never a price or a warehouse. Keep the
// registered code first so an exact code query cannot hit another alias.
export function tradePrivateAliases(db,kind,partyId){
  const aliases=new Map();
  if(!partyId||!trades.includes(kind)||!db.permissions.includes("erp_finance_view")||
      uniqueRecord(db.parties,partyId)?.trade_side!==kind||!Array.isArray(db.finance.privateItems)||
      !Array.isArray(db.finance.privateBooks)||db.finance.privateBooks.some(b=>
        b.party_id===partyId&&b.side===kind&&!b.enabled))return aliases;
  const seen=new Set();
  for(const row of db.finance.privateItems){
    if(row.party_id!==partyId||row.side!==kind)continue;
    if(seen.has(row.sku_id)){aliases.delete(row.sku_id);continue;}
    seen.add(row.sku_id);
    if(row.active&&!row.suspended&&row.alias?.trim())aliases.set(row.sku_id,row.alias.trim());
  }
  return aliases;
}

// Reference information only. Selecting a product never selects a warehouse or a price.
// Specifications belong to today's catalog. Never treat them as a historical slip value.
export function currentSlipSpecs(db,raw=currentProductSpecs(db)){
  return new Map([...raw].map(([id,spec])=>[id,"현재 품목대장 규격 "+spec]));
}

// Use the same per-warehouse recipe and snapshot in the general and private pickers.
function saleKitLookup(db){
  let byStockId;
  return stock=>{
    const recipe=db.componentRecipes?.[stock.id];
    if(!recipe||Array.isArray(recipe.parts)&&!recipe.parts.length)return null;
    byStockId??=new Map(db.stock.map(row=>[row.id,row]));
    const review=validManualParts(byStockId,db.componentRecipes,stock,recipe.parts)
      ?manualKitAvailability(byStockId,recipe.parts,"1"):null;
    return {capacity:review?.capacity??null,
      text:review?"구성 가능 "+money(review.capacity)+"세트":"구성 가능 수량 확인 필요"};
  };
}

export function voucherProducts(db,kind,partyId,selectedId=null){
  const visible=db.permissions.includes("erp_view");
  const holds=visible&&kind==="sale"&&partyId?partyHoldBalances(db.holds,partyId):null;
  const profiles=new Map(visible?(db.itemProfiles||[]).map(p=>[p.code,p]):[]);
  const stock=new Map();
  if(visible)for(const s of db.stock){
    if(!stock.has(s.code))stock.set(s.code,[]);
    stock.get(s.code).push(s);
  }
  const grade=visible&&kind==="sale"&&Array.isArray(db.itemProfiles)?customerGrade(db,partyId):null;
  const gradeName=grade&&gradeLabel(db.finance,grade);
  const kitFor=saleKitLookup(db);
  const privateAliases=selectedId?null:tradePrivateAliases(db,kind,partyId);
  const products=selectedId?db.finance.products.filter(p=>p.id===selectedId):db.finance.products;
  return products.map(product=>{
    const {id,code,name,unit}=product;
    const p=profiles.get(code),locations=stock.get(code);
    const fields=[code,name,unit,p?.alias,p?.brand,p?.specification].filter(Boolean);
    const labels=[];
    if(p?.specification)labels.push("규격 "+p.specification);
    if(p?.item_type)labels.push(p.item_type);
    if(p?.tax_free)labels.push("면세 품목");
    if(p?.alias)labels.push("별칭 "+p.alias);
    if(p?.brand)labels.push("브랜드 "+p.brand);
    if(p?.quantity!=null)labels.push("표준수량 "+money(p.quantity)+unit);
    const rank=grade?p?.grades?.[grade-1]:null;
    if(rank?.qty!=null)labels.push(gradeName+" 수량 "+money(rank.qty)+unit);
    if(grade)labels.push(gradeName+" 매출단가 "+(rank?.price==null?"미등록":money(rank.price)+"원"));
    if(kind==="purchase"&&p?.purchase_price!=null)labels.push("매입단가 "+money(p.purchase_price)+"원");
    let hasAvailable=false;
    const inventory=locations?.map(s=>{
      // A kit is reserved by its components, even if the parent has an old balance.
      const kit=kind==="sale"&&kitFor(s);
      let availability;
      if(kit){
        if(kit.capacity>0n)hasAvailable=true;
        availability="세트 본품 · "+kit.text;
      }else{
        if(s.available>0)hasAvailable=true;
        availability="판매가능 "+money(s.available)+unit;
      }
      const balance=holds?.get(s.id);
      const exclusions=[["창고 전체 홀딩",s.held],["출고예약",s.reserved],["검수 대기",s.blocked],["안전재고",s.safety]]
        .filter(([,qty])=>qty>0).map(([label,qty])=>label+" "+money(qty)+unit);
      return s.warehouse+" · 현재고 "+money(s.actual)+" · "+availability+
        (exclusions.length?" · 판매가능 제외 · "+exclusions.join(" / "):"")+
        (balance?(balance.approved&&s.held>0?" · 홀딩 중 선택 매출처 ":" · 선택 매출처 ")+holdBalanceText(balance,unit):"");
    })||[];
    const info={labels,inventory};
    const alias=privateAliases?.get(id);
    if(alias){
      fields.push(alias);
      info.privateAlias=alias;
    }
    if(visible)info.hasStock=(locations||[]).reduce((sum,s)=>sum+BigInt(s.actual),0n)>0n;
    if(visible&&kind==="sale")info.hasAvailable=hasAvailable;
    return [id,code+" · "+name+" ("+unit+")",fields,info];
  });
}

export function gradeReference(db,{party_id,sku_id,kind},allowQuantityOnly=false){
  if(kind!=="sale"||!sku_id||!db.itemProfiles)return null;
  const grade=customerGrade(db,party_id);
  const item=db.finance.products.find(p=>p.id===sku_id);
  if(!item||!grade)return null;
  const row=db.itemProfiles.find(p=>p.code===item.code)?.grades?.[grade-1];
  if(!row||row.price==null&&(!allowQuantityOnly||row.qty==null))return null;
  return {label:gradeLabel(db.finance,grade),price:row.price,qty:row.qty,unit:item.unit};
}

export function privateDraftChange(row,quote){
  if(!row.private_basis||row.private_basis===quote?.id)return "";
  if(!quote)return "초안 작성 후 전용품목을 사용할 수 없게 되었습니다.";
  const qty=row.quantity!==quote.quantity,price=row.price!==quote.price;
  if(!qty&&!price)return "전용품목이 갱신됐지만 수량과 단가는 초안과 같습니다.";
  return "초안 작성 후 조건이 바뀌었습니다. "+
    (qty?"수량 "+money(row.quantity)+" → "+money(quote.quantity):"수량 동일")+" · "+
    (price?"단가 "+money(row.price)+"원 → "+money(quote.price)+"원":"단가 동일");
}

export function postedPrivateComparison(row,items){
  if(row.state!=="posted"||!row.private_basis||row.reversal_id||row.movement_id||row.balju_line||
      row.balju_link||!trades.includes(row.kind)||!Array.isArray(items))return null;
  const quote=privateQuote(items,row);
  if(quote?.id===row.private_basis)return null;
  const applied="확정 전표 "+money(row.quantity)+" × "+money(row.price)+"원";
  if(!quote)return {label:privateUnavailable(items,row),notice:applied+" · 현재 사용 가능한 전용 조건 없음"};
  const qty=row.quantity!==quote.quantity,price=row.price!==quote.price;
  const label=qty&&price?"전용단가·수량 차이":price?"전용단가 차이":qty?"전용수량 차이":"전용조건 갱신";
  const current="현재 전용 조건 "+quote.alias+" · "+quote.revision+"차 · "+money(quote.quantity)+" × "+money(quote.price)+"원";
  const gap=privatePriceComparison(quote,row.price,row.quantity);
  return {label,notice:applied+" / "+current+(gap?" · "+gap.text:"")+" (전표 수량 기준 비교)"};
}

export function postedPrivateNotice(row,items){
  return postedPrivateComparison(row,items)?.notice||"";
}

export function privateDraftNotice(row,items){
  if(row.state!=="draft"||!row.private_basis||row.balju_line||row.balju_link||row.movement_id)return "";
  const quote=privateQuote(items,row);
  const change=privateDraftChange(row,quote);
  if(!change)return "";
  const difference=privatePriceComparison(quote,row.price,row.quantity);
  const gap=difference?.different?" · 초안 수량 기준 "+difference.text:"";
  const status=quote?privateQuoteName(quote):privateUnavailable(items,row);
  return (status?status+" · ":"")+change+gap+" · 확정 시 초안의 수량과 금액을 유지합니다.";
}

function privateRecord(items,scope,activeOnly=false){
  if(!scope.sku_id||!scope.party_id||!trades.includes(scope.kind))return null;
  return items?.find(i=>(!activeOnly||i.active&&!i.suspended)&&
    i.side===scope.kind&&i.party_id===scope.party_id&&i.sku_id===scope.sku_id)||null;
}

function privateUnavailable(items,scope){
  const item=privateRecord(items,scope);
  if(item?.suspended)return "거래처 전용대장 사용 중지";
  if(item?.active===false)return "전용품목 사용 중지";
  return "현재 조건 확인 불가";
}

export function privateQuote(items,scope){
  return privateRecord(items,scope,true);
}

// Compare two tax-exclusive prices at the entered quantity, never at the
// private item's default quantity. This is informational, not a posting basis.
export function privatePriceComparison(quote,price,qty){
  if(!Number.isSafeInteger(quote?.price)||quote.price<1||quote.price>999999999999||
      !/^\d{1,12}$/.test(price)||!Number(price))return null;
  const unit=BigInt(price),reference=BigInt(quote.price),gap=unit-reference;
  if(!gap)return {text:"전용가격과 동일",different:false};
  const signed=n=>(n>0n?"+":"")+money(n)+"원";
  let text="전용가격 대비 단가 "+signed(gap);
  const count=/^\d{1,8}$/.test(qty)?BigInt(qty):0n;
  if(count&&count*unit<1000000000000n&&count*reference<1000000000000n)
    text+=" · 공급가액 "+signed(count*gap);
  return {text,different:true};
}

// A manually retained price is a reminder only, never a new catalogue quote.
export function retainedPriceBasis(previous,scope,price){
  if(!price||!Number(price))return null;
  if(previous?.price===price)return previous;
  return scope?{scope,price}:null;
}

// Only values explicitly taken from a price lookup belong to its original scope.
// Stop tracking each field independently as soon as the operator overrides it.
export function checkAppliedTerms(applied,{kind,party,sku,qty,price}){
  if(!applied)return {keep:null};
  const resetQty=applied.qty!=null&&applied.qty===qty;
  const resetPrice=applied.price!=null&&applied.price===price;
  // A calculator result is a manual price. Losing the calculation note must
  // never turn that value into a quoted price that resets on a party change.
  const calculation=applied.calculation?.price===price?applied.calculation:null;
  if(!resetQty&&!resetPrice&&!calculation)return {keep:null};
  if(kind!==applied.kind||party!==applied.party||sku!==applied.sku)return {keep:null,resetQty,resetPrice};
  const keep={kind,party,sku,qty:resetQty?qty:null,price:resetPrice?price:null};
  const qtySource=applied.recentQtyId||(applied.recentPair&&!resetPrice&&applied.recentId);
  if(calculation)keep.calculation=calculation;
  if(resetQty&&qtySource)keep.recentQtyId=qtySource;
  if(resetQty&&applied.qtyOrigin)keep.qtyOrigin=applied.qtyOrigin;
  if(resetPrice&&applied.privatePriceOrigin)keep.privatePriceOrigin=true;
  if(resetPrice&&applied.catalogLabel){
    keep.catalogLabel=applied.catalogLabel;
    keep.catalogPair=resetQty&&!!applied.catalogPair;
  }
  if(resetPrice&&applied.recentId){
    keep.recentId=applied.recentId;
    keep.recentPair=resetQty&&applied.recentPair;
  }
  return {keep};
}

export function privateBatchQuotes(finance,party,side,existing=new Set()){
  if(!party||!trades.includes(side)||finance.privateBooks?.some(b=>
    b.party_id===party&&b.side===side&&!b.enabled))return [];
  return (finance.privateItems||[]).filter(row=>row.party_id===party&&row.side===side&&
    row.active&&!row.suspended&&!existing.has(row.sku_id));
}

// The latest registered detail can predate another line's trade date.
export function renewalCandidates(finance,{party,side,includeNew,priceOnly}){
  const empty={rows:[],inactive:0,unchanged:0,skipped:0,exceeded:0};
  if(finance.privateBooks?.some(b=>b.party_id===party&&b.side===side&&!b.enabled))
    return {...empty,error:"사용 중지된 전용품목장입니다."};
  const current=new Map(finance.privateItems.filter(v=>v.party_id===party&&v.side===side).map(v=>[v.sku_id,v]));
  const products=new Map(finance.products.map(p=>[p.id,p]));
  const latest=new Map(),rows=[];
  let inactive=0,unchanged=0,skipped=0,exceeded=0;
  for(const e of finance.entries){
    if(e.kind!==side||e.party_id!==party||e.state!=="posted"||e.reversal_id||e.factor===-1||e.cost_type||
      !e.sku_id||e.quantity<=0||e.price<=0||!products.has(e.sku_id))continue;
    if(!Number.isSafeInteger(e.price)||!Number.isSafeInteger(e.quantity))
      return {...empty,error:"원전표의 수량과 단가를 확인할 수 없습니다. 장부를 다시 조회하세요."};
    if(!/^[1-9]\d*$/.test(e.serial)||typeof e.serial==="number"&&!Number.isSafeInteger(e.serial))
      return {...empty,error:"원전표 등록 순번을 확인할 수 없습니다. 장부를 다시 조회하세요."};
    const earlier=latest.get(e.sku_id);
    if(earlier&&BigInt(e.serial)===BigInt(earlier.serial))
      return {...empty,error:"같은 품목의 전표 등록 순번이 중복됩니다. 장부를 다시 조회하세요."};
    if(!earlier||BigInt(e.serial)>BigInt(earlier.serial))latest.set(e.sku_id,e);
  }
  for(const [sku,source] of latest){
    const item=current.get(sku),product=products.get(sku);
    if(item&&!item.active){inactive++;continue;}
    if(!item&&!includeNew){skipped++;continue;}
    const qty=priceOnly?(item?.quantity??1):source.quantity;
    if(item&&item.price===source.price&&item.quantity===qty){unchanged++;continue;}
    if(BigInt(qty)*BigInt(source.price)>999999999999n){exceeded++;continue;}
    rows.push({source,product,item,qty});
  }
  rows.sort((a,b)=>a.product.code.localeCompare(b.product.code,"ko",{numeric:true}));
  return {rows,inactive,unchanged,skipped,exceeded};
}

// Internal, tax-exclusive unit prices only. Quantity and freight are separate.
export function renewalChange(item,price){
  if(!Number.isSafeInteger(price)||price<1)return {label:"단가 미확인"};
  if(!item)return {label:"신규"};
  if(!Number.isSafeInteger(item.price)||item.price<1)return {label:"비교 불가"};
  const delta=BigInt(price)-BigInt(item.price);
  if(!delta)return {label:"동결",detail:"0원 · 0.00%"};
  const prior=BigInt(item.price),positive=delta>0n,sign=positive?"+":"-";
  const rate=((positive?delta:-delta)*10000n+prior/2n)/prior;
  const percent=rate?sign+money(rate/100n)+"."+String(rate%100n).padStart(2,"0")+"%":"0.01% 미만";
  return {label:positive?"인상":"인하",detail:(positive?"+":"")+money(delta)+"원 · "+percent};
}

export function renewalPreview(finance,options){
  const invalid=error=>({rows:[],error});
  if(!uniqueEntryIds(finance?.entries))return invalid(invalidEntryIds);
  if(!uniqueEntryIds(finance.products)||!uniqueEntryIds(finance.privateItems)||!Array.isArray(finance.privateBooks))
    return invalid("품목대장과 전용품목장 정보를 확인할 수 없습니다. 다시 조회하세요.");
  const existing=new Set();
  for(const item of finance.privateItems){
    if(item.party_id!==options.party||item.side!==options.side)continue;
    if(existing.has(item.sku_id)||item.suspended)
      return invalid("전용품목이 중복되거나 사용 중지되었습니다. 장부를 다시 조회하세요.");
    if(item.active&&(!Number.isSafeInteger(item.quantity)||item.quantity<=0||!Number.isSafeInteger(item.revision)))
      return invalid("기존 전용품목의 수량과 변경 차수를 확인하세요.");
    existing.add(item.sku_id);
  }
  const result=renewalCandidates(finance,options);
  if(!result.rows.length)return result;
  const review=draftReturnReview(finance);
  // Do not fall back to an older price if the most recent line is incomplete.
  result.excluded=[];
  result.rows=result.rows.filter(row=>{
    const {source,item,product}=row;
    row.room=review.priceRoom(source);
    if(bookingReviewAmount(source)===null||row.room==="반품 수량 확인 필요"){
      result.excluded.push(product.code);
      return false;
    }
    row.change=renewalChange(item,source.price);
    return true;
  });
  return result;
}

export function filterRenewals(rows,query){
  if(!query.trim())return rows;
  const match=originalLookup(query);
  return rows.filter(({item,product,source,change})=>match({entry:source,search:[
    product.code,product.name,item?.alias,source.trade_date,recentVoucherLabel(source),
    source.balju_order,source.balju_line,change.label
  ]}));
}

export function renewalSourceError(db,fresh,options,selected){
  const access=priceAccessError(db,fresh);
  if(access)return access;
  const {party,side}=options;
  if(!tradePartyMatches(db,fresh,party,side))return "거래처 정보가 변경되었습니다. 장부를 다시 조회하세요.";
  const review=renewalPreview(fresh.finance,options);
  if(review.error)return review.error;
  const current=new Map(review.rows.map(row=>[row.product.id,row]));
  for(const row of selected){
    const {product,source,item}=row,next=current.get(product.id);
    const issue=priceProductError(db,fresh,product.id);
    if(issue)return product.code+" · "+issue;
    if(!next||priceLineIssue(source,next.source)||source.serial!==next.source.serial||
        row.room!==next.room||row.qty!==next.qty||
        ["id","revision","quantity","price","alias"].some(key=>item?.[key]!==next.item?.[key]))
      return product.code+" · 최근 전표·반품 또는 전용 조건이 변경되었습니다. 장부를 다시 조회하세요.";
  }
  return "";
}

function priceChangeLabel({label,detail}){
  const diff=document.createElement("b");
  diff.dataset.priceChange=label;
  diff.textContent=[label,detail].filter(Boolean).join(" · ");
  if(label==="인상")diff.style.color="#a32a2a";
  if(label==="인하")diff.style.color="#184b92";
  return diff;
}

function renewPrivateItems(db,party,side,partyLabel,api,refresh){
  const modal=document.createElement("dialog");
  modal.id="privateRenew";
  modal.setAttribute("aria-label","전용품목 갱신");
  modal.innerHTML=`<h2>전용품목 갱신</h2><strong></strong>
    <div class="renewOptions">
      <label>갱신 방식<select name="mode">
        <option value="price">단가만 갱신</option>
        <option value="both">수량·단가 갱신</option>
        <option value="addPrice">새 품목 + 단가만 갱신</option>
        <option value="addBoth">새 품목 + 수량·단가 갱신</option>
      </select></label>
      <label>품목 · 별칭 · 전표 · 주문<input name="query" type="search" maxlength="120" placeholder="주문번호:S-101 주문행:A-1"></label>
      <button type="button" data-all>조회분 전체 선택</button>
    </div>
    <p data-rule></p><p data-count></p>
    <section><table><thead><tr><th>선택</th><th>구분</th><th>품목코드</th><th>품목명 · 단위</th>
      <th>근거 전표 · 단가 비교</th><th>기존 수량</th><th>적용 수량</th><th>기존 단가</th><th>적용 단가</th>
    </tr></thead><tbody></tbody></table></section>
    <div class="buttons"><span role="alert"></span><button type="button" data-close>닫기</button>
      <button type="button" class="primary" data-apply>선택 갱신</button></div>`;
  const $r=q=>modal.querySelector(q),mode=$r("[name=mode]"),search=$r("[name=query]");
  const body=$r("tbody"),all=$r("[data-all]"),apply=$r("[data-apply]"),message=$r("[role=alert]");
  const headers=Array.from(modal.querySelectorAll("th"),th=>th.textContent);
  $r("strong").textContent=partyLabel+" · "+kinds[side]+" · 세액 별도";
  let options,visible=[],busy=false,request,preview;
  function summary(rows){
    let up=0,down=0;
    for(const row of rows){
      if(row.change.label==="인상")up++;
      if(row.change.label==="인하")down++;
    }
    return "인상 "+up+"건 · 인하 "+down+"건";
  }
  const chosen=new Set();
  function counts(){
    request=requestKey();
    const count=chosen.size;
    apply.textContent="선택 "+count+"건 갱신";
    apply.disabled=!count||count>50;
    all.disabled=!visible.length||visible.length>50;
    all.textContent=count&&count===visible.length?"전체 해제":"조회분 전체 선택";
    message.textContent=count>50?"한 번에 최대 50건까지 선택하세요.":
      visible.length>50?"전체 선택은 검색으로 50건 이하로 좁힌 후 사용하세요.":"";
  }
  function render(){
    options={party,side,includeNew:mode.value.startsWith("add"),priceOnly:["price","addPrice"].includes(mode.value)};
    preview??=renewalPreview(db.finance,options);
    const {rows,inactive,unchanged,skipped,exceeded,excluded=[]}=preview;
    visible=filterRenewals(rows,search.value);
    $r("[data-rule]").textContent="거래일과 관계없이 품목별로 등록 순번이 가장 큰 미취소 확정 전표를 사용합니다. "+
      (options.priceOnly?"기존 수량은 유지합니다."+(options.includeNew?" 신규 수량은 1입니다.":""):"전표 수량과 단가를 함께 적용합니다.")+
      " 단위는 품목대장 기준입니다.";
    $r("[data-count]").textContent=preview.error||"표시 "+visible.length+" / 변경 후보 "+rows.length+"건 · "+summary(visible)+" · 동일 "+unchanged+
      " · 신규 제외 "+skipped+" · 중지 "+inactive+" · 한도 초과 "+exceeded+
      (excluded.length?" · 검토액·반품 확인 필요로 제외 "+excluded.length+"건 ("+excluded.slice(0,5).join(", ")+(excluded.length>5?" 외":"")+")":"");
    chosen.clear();
    body.replaceChildren();
    for(const row of visible){
      const {item,source,product,qty}=row,tr=body.insertRow();
      function cell(value){
        const td=tr.insertCell();
        td.dataset.label=headers[td.cellIndex];
        td.textContent=value;
        return td;
      }
      const check=document.createElement("input");
      check.type="checkbox";
      check.setAttribute("aria-label",product.code+" 선택");
      check.onchange=()=>{if(check.checked)chosen.add(row);else chosen.delete(row);counts();};
      cell("").append(check);
      cell(item?"수정":"신규");
      cell(product.code);
      cell((item?.alias||product.name)+" · "+product.unit);
      const basis=cell(source.trade_date+" · "+recentVoucherLabel(source));
      const details=document.createElement("small");
      details.style.display="block";
      details.textContent=[orderReference(source),row.room||"전표 수량 "+money(source.quantity)+product.unit].filter(Boolean).join(" · ");
      basis.append(details,priceChangeLabel(row.change));
      for(const value of [item?.quantity,qty])cell(value==null?"—":money(value)).className="num";
      for(const price of [item?.price,source.price])
        markAmount(cell(price==null?"—":money(price)),price).className="num";
    }
    if(!visible.length){
      const td=body.insertRow().insertCell();
      td.colSpan=headers.length;
      td.textContent=preview.error?"장부를 다시 조회한 뒤 갱신하세요.":"조건에 맞는 갱신 후보가 없습니다.";
    }
    counts();
  }
  all.onclick=()=>{
    const select=chosen.size!==visible.length;
    chosen.clear();
    if(select)visible.forEach(row=>chosen.add(row));
    body.querySelectorAll("input").forEach(c=>c.checked=select);
    counts();
  };
  mode.onchange=()=>{preview=null;render();};
  search.oninput=render;
  $r("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  apply.onclick=async()=>{
    if(busy||apply.disabled||!chosen.size)return;
    if(!confirm(partyLabel+" · "+kinds[side]+" · "+mode.selectedOptions[0].text+"\n선택 "+chosen.size+"건 · "+summary(chosen)+
        "\n전용품목을 갱신할까요? 기존 전표와 재고 수량은 유지됩니다."))return;
    const sources=Array.from(chosen,r=>({entry:r.source.id,revision:r.item?.revision||0}));
    busy=true;
    const controls=modal.querySelectorAll(":enabled");
    controls.forEach(c=>c.disabled=true);
    modal.oncancel=e=>e.preventDefault();
    try{
      message.textContent="선택한 거래처와 전표를 확인하고 있습니다.";
      const issue=renewalSourceError(db,await api(),options,chosen);
      if(!modal.open)return;
      if(issue){message.textContent=issue;return;}
      await api({op:"renew_items",actor:db.actor,request,...options,sources});
      modal.close();
      $("privateItemBook")?.close();
      await refresh("전용품목 "+sources.length+"건 갱신 완료 · "+summary(chosen)+" · 전표와 재고는 유지됩니다.");
    }catch(err){message.textContent=err.message;}
    finally{busy=false;controls.forEach(c=>c.disabled=false);modal.oncancel=null;}
  };
  document.body.append(modal);
  render();
  modal.showModal();
}

export function activePrivateParties(finance,side){
  const ids=new Set(finance.privateItems.filter(row=>row.side===side&&row.active&&!row.suspended).map(row=>row.party_id));
  for(const book of finance.privateBooks||[])if(book.side===side&&!book.enabled)ids.delete(book.party_id);
  return ids;
}

function privateItemState(row,stopped){
  return !row.active?"사용 중지":stopped?"전용품목장 해제":"사용 중";
}

// Use the selected rows in their on-screen order. Hints and edit controls are
// not part of a product's registered name or party-specific alias.
export function privateReportRow(row,product,{columns,brands,stock,shared,taxFree,stopped}){
  const [actual,available,detail]=stock.get(product.code)||[];
  const values={code:product.code,name:product.name,alias:row.alias,brand:brands.get(product.code)||"",
    unit:product.unit,quantity:row.quantity,price:row.price,actual,available:detail||available};
  const cells=columns.map(([key,,numeric])=>{
    const value=values[key];
    if(value==null)return "—";
    return numeric&&!(key==="available"&&detail)?money(value):value;
  });
  const flags=[privateItemState(row,stopped)];
  if(shared.has(row.sku_id))flags.push("동일 별칭");
  if(taxFree.has(row.sku_id))flags.push("면세 품목");
  return [...cells,flags.join(" · ")];
}

function printPrivateBook(party,columns,rows,stopped,scope){
  if(!rows.length||document.getElementById("tradePreview"))return;
  const dialog=document.createElement("dialog");
  dialog.id="tradePreview";
  dialog.className="ioReport privatePriceReport";
  dialog.setAttribute("aria-label","전용품목대장 인쇄");
  dialog.innerHTML=`<div class="buttons"><div><button type="button" data-close>닫기</button>
    <button type="button" class="primary">인쇄</button></div></div>
    <section><h2>전용품목대장 · ${esc(party)}</h2>
      <p>내부용 · ${stopped?"사용 해제 장부 · ":""}조회 결과 ${rows.length}품목 · 기준단가 원, 세액 별도</p>
      <p>${esc(scope)}</p>
      <div><table><thead><tr>${columns.map(h=>"<th>"+esc(h)+"</th>").join("")}</tr></thead>
      <tbody>${rows.map(row=>reportRow(row,columns)).join("")}</tbody></table></div></section>`;
  dialog.querySelector("[data-close]").onclick=()=>dialog.close();
  dialog.querySelector(".primary").onclick=()=>window.print();
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

function privateBooksError(db,fresh,parties,side){
  for(const {finance} of [db,fresh]){
    if(!Array.isArray(finance?.privateBooks)||!Array.isArray(finance.privateItems)||!Array.isArray(finance.products))
      return "전용품목장 정보를 확인할 수 없습니다. 다시 조회하세요.";
    for(const id of parties){
      const books=finance.privateBooks.filter(b=>b.party_id===id&&b.side===side);
      if(books.length>1||books.some(b=>!b.enabled))return "전용품목장이 중복되거나 사용 중지되었습니다.";
    }
  }
  return "";
}

// A book switch affects the entire party/side, including rows outside the current search.
export function privateSwitchError(db,fresh,{party,side,enabled,revision}){
  const access=priceAccessError(db,fresh);
  if(access)return access;
  if(!trades.includes(side)||!tradePartyMatches(db,fresh,party,side))
    return "거래처 코드·거래 구분이 변경되었습니다. 장부를 다시 조회하세요.";
  const belongs=row=>row.party_id===party&&row.side===side;
  const changed="전용품목장 설정이 변경되었습니다. 장부를 다시 조회하세요.";
  const itemIssue="전용품목 또는 사용 상태가 변경되었습니다. 전체 장부를 다시 조회하세요.";
  let previous;
  for(const {finance} of [db,fresh]){
    if(!Array.isArray(finance?.privateBooks)||!Array.isArray(finance.privateItems))return changed;
    const books=finance.privateBooks.filter(belongs);
    const current=books[0]||{enabled:true,revision:0};
    if(books.length>1||typeof current.enabled!=="boolean"||enabled!==(!current.enabled)||
        !Number.isSafeInteger(revision)||revision<(books.length?1:0)||revision!==current.revision)return changed;
    const items=finance.privateItems.filter(belongs);
    if(!uniqueEntryIds(items)||!uniqueEntryIds(items,"sku_id")||previous&&items.length!==previous.size)return itemIssue;
    for(const item of items){
      if(typeof item.active!=="boolean"||item.suspended!==(!current.enabled))return itemIssue;
      const prior=previous?.get(item.sku_id);
      if(previous&&(!prior||["id","revision","active","alias","quantity","price"].some(key=>item[key]!==prior[key])))
        return itemIssue;
    }
    if(!previous)previous=new Map(items.map(item=>[item.sku_id,item]));
  }
  return "";
}

export function privateEditError(db,fresh,{party,side,sku}){
  const access=priceAccessError(db,fresh);
  if(access)return access;
  if(!trades.includes(side)||!tradePartyMatches(db,fresh,party,side))
    return "거래처 코드·거래 구분이 변경되었습니다. 장부를 다시 조회하세요.";
  const issue=privateBooksError(db,fresh,[party],side)||priceProductError(db,fresh,sku);
  if(issue)return issue;
  const scope={party_id:party,kind:side,sku_id:sku};
  const previous=privateRecord(db.finance.privateItems,scope),current=privateRecord(fresh.finance.privateItems,scope);
  if([db,fresh].some(data=>privateScopeIssue(data.finance,party,side,sku))||
      previous?.suspended||current?.suspended||!!previous!==!!current||
      ["id","revision","quantity","price","alias","active"].some(key=>previous?.[key]!==current?.[key]))
    return "기존 전용품목이 변경되었습니다. 장부를 다시 조회하세요.";
  if(!previous){
    const product=uniqueRecord(db.finance.products,sku);
    const prior=privateItemDefaults(db,party,side,product),now=privateItemDefaults(fresh,party,side,product);
    if(["label","price","qty"].some(key=>prior?.[key]!==now?.[key]))
      return "품목대장 또는 거래처 등급의 기준 수량·단가가 변경되었습니다. 장부를 다시 조회하세요.";
  }
  return "";
}

// Only resume the exact revision just written. A later edit can already have
// replaced it by the time the ledger finishes refreshing.
export function savedPrivateItem(db,fresh,data){
  const {party,side,sku,request}=data;
  if(priceAccessError(db,fresh)||!trades.includes(side)||!tradePartyMatches(db,fresh,party,side)||
      privateBooksError(db,fresh,[party],side)||priceProductError(db,fresh,sku)||
      privateScopeIssue(fresh.finance,party,side,sku))return null;
  const row=privateRecord(fresh.finance.privateItems,{party_id:party,kind:side,sku_id:sku});
  if(!row?.id||!request||row.id.replaceAll("-","")!==request.replaceAll("-","")||
      row.revision!==data.revision+1||row.suspended||row.active!==data.active||
      row.quantity!==data.qty||row.price!==data.price||row.alias!==data.alias.trim())return null;
  return row;
}

export function privateCopyError(db,fresh,{party,sourceParty,side,sources}){
  const access=priceAccessError(db,fresh);
  if(access)return access;
  const parties=[sourceParty,party];
  if(!trades.includes(side)||party===sourceParty||parties.some(id=>!tradePartyMatches(db,fresh,id,side))||
      uniqueRecord(db.parties,party).code===uniqueRecord(db.parties,sourceParty).code)
    return "가져올 거래처와 받는 거래처의 코드·거래 구분을 다시 확인하세요.";
  if(!Array.isArray(sources)||!sources.length||sources.length>50||new Set(sources).size!==sources.length)
    return "중복 없이 1~50건을 선택하세요.";
  const invalid=privateBooksError(db,fresh,parties,side);
  if(invalid)return invalid;
  for(const id of sources){
    const item=uniqueRecord(db.finance.privateItems,id),sku=item?.sku_id;
    const scope={party_id:sourceParty,kind:side,sku_id:sku};
    if(!sku||!Number.isSafeInteger(item.quantity)||item.quantity<1||!Number.isSafeInteger(item.price)||item.price<1)
      return "원본 전용품목의 수량과 단가를 확인하세요.";
    const issue=priceProductError(db,fresh,sku);
    if(issue)return issue;
    for(const {finance} of [db,fresh]){
      const current=privateQuote(finance.privateItems,scope);
      if(privateScopeIssue(finance,sourceParty,side,sku)||!current||
          ["id","revision","quantity","price","alias"].some(key=>item[key]!==current[key]))
        return "원본 전용품목이 변경되거나 중지되었습니다. 장부를 다시 조회하세요.";
      if(privateRecord(finance.privateItems,{...scope,party_id:party}))
        return "받는 장부에 이미 등록된 품목입니다. 중지된 품목도 복사할 수 없습니다.";
    }
  }
  return "";
}

function copyPrivateBook(db,party,side,destination,api,refresh){
  const modal=document.createElement("dialog");
  modal.id="privateCopy";
  modal.setAttribute("aria-label","전용품목장 복사");
  modal.innerHTML=`<h2>전용품목장 복사</h2><strong>받는 장부　${esc(destination)}</strong>
    <form class="renewOptions"><label>가져올 장부<select name="sourceParty">
      <option value="">거래처 선택</option></select></label>
      <label>품목코드 · 품목명 · 별칭<input name="query" type="search" maxlength="80"></label>
      <button type="button" data-all>조회분 전체 선택</button>
    </form>
    <p>같은 거래 구분에서 별칭·수량·단가만 복사합니다. 중지된 품목을 포함해 받는 장부에 이미 있는 품목은 제외합니다.</p>
    <p data-count></p>
    <section><table><thead><tr><th>선택</th><th>구분</th><th>품목코드</th><th>품목명 · 단위</th>
      <th>전용 별칭</th><th>수량</th><th>단가 (세액 별도)</th></tr></thead><tbody></tbody></table></section>
    <div class="buttons"><span role="alert"></span><button type="button" data-close>취소</button>
      <button type="submit" form="privateCopyForm" class="primary">선택 복사</button></div>`;
  const form=modal.querySelector("form"),f=form.elements,body=modal.querySelector("tbody");
  form.id="privateCopyForm";
  const all=modal.querySelector("[data-all]"),apply=modal.querySelector("[type=submit]");
  const message=modal.querySelector("[role=alert]"),count=modal.querySelector("[data-count]");
  const eligible=activePrivateParties(db.finance,side);
  const choices=db.parties.filter(p=>p.id!==party&&eligible.has(p.id)&&(!p.trade_side||p.trade_side===side));
  for(const p of choices)f.sourceParty.add(new Option(partyLabel(p),p.id));
  const items=db.finance.privateItems.filter(i=>i.side===side);
  const existing=new Map(items.filter(i=>i.party_id===party).map(i=>[i.sku_id,i]));
  const products=new Map(db.finance.products.map(p=>[p.id,p]));
  const headers=Array.from(modal.querySelectorAll("th"),th=>th.textContent);
  let request,busy=false;
  function update(){
    request=requestKey();
    const available=body.querySelectorAll("input:enabled").length;
    const n=body.querySelectorAll("input:checked").length;
    apply.disabled=!n||n>50;
    all.disabled=!available||available>50;
    all.textContent=available&&n===available?"전체 해제":"조회분 전체 선택";
    count.textContent=!choices.length?"가져올 수 있는 같은 구분의 전용품목장이 없습니다.":
      !f.sourceParty.value?"가져올 장부를 선택하세요.":
      `복사 가능 ${available}건 · 선택 ${n}건 (최대 50건) · 검색을 변경하면 선택이 초기화됩니다.`;
    message.textContent="";
  }
  function draw(){
    body.replaceChildren();
    const matches=ledgerMatcher(f.query.value,"contains");
    for(const r of items){
      if(!r.active||r.suspended||r.party_id!==f.sourceParty.value)continue;
      const sku=products.get(r.sku_id);
      if(!sku||!matches([sku.code,sku.name,r.alias]))continue;
      const target=existing.get(r.sku_id);
      const row=body.insertRow();
      const status=!target?"신규":target.active?"등록됨":"등록됨 · 사용 중지";
      const cells=["",status,sku.code,sku.name+" · "+sku.unit,r.alias,money(r.quantity),money(r.price)];
      cells.forEach((value,i)=>{
        const td=row.insertCell();
        td.dataset.label=headers[i];
        td.textContent=value;
        if(i>=5)td.className="num";
        if(i===6)markAmount(td,r.price);
      });
      const check=document.createElement("input");
      check.type="checkbox";check.value=r.id;check.disabled=!!target;
      check.setAttribute("aria-label",sku.code+" 복사");
      row.cells[0].append(check);
    }
    update();
  }
  all.onclick=()=>{
    const checks=[...body.querySelectorAll("input:enabled")],select=checks.some(c=>!c.checked);
    for(const check of checks)check.checked=select;
    update();
  };
  f.sourceParty.onchange=f.query.oninput=draw;
  body.onchange=update;
  form.onsubmit=async e=>{
    e.preventDefault();
    if(busy||apply.disabled)return;
    const sources=Array.from(body.querySelectorAll("input:checked"),c=>c.value);
    if(!confirm(f.sourceParty.selectedOptions[0].text+" → "+destination+"\n선택한 "+sources.length+"개 품목을 새로 등록할까요?"))return;
    const options={party,side,sourceParty:f.sourceParty.value,sources};
    busy=modal.inert=true;
    try{
      message.textContent="가져올 장부와 받는 장부를 확인하고 있습니다.";
      const issue=privateCopyError(db,await api(),options);
      if(!modal.open)return;
      if(issue){message.textContent=issue;return;}
      await api({op:"copy_private",actor:db.actor,request,...options});
    }catch(err){message.textContent=err.message;return;}
    finally{busy=modal.inert=false;}
    modal.close();
    $("privateItemBook")?.close();
    await refresh("전용품목 "+sources.length+"건 복사 완료 · 전표와 재고는 유지됩니다.");
  };
  modal.oncancel=e=>{if(busy)e.preventDefault();};
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  draw();
  modal.showModal();
}

// Offer a separate registration after posting. Never write terms on a trade save.
function privateSlipEligible(row){
  return row?.private_item_source===true&&!row.displayLines&&!row.quick_entry&&!row.private_basis&&
    copyableSlip(row,false)&&row.sku_id&&row.quantity>0&&row.price>0;
}

// The selected line supplies the terms, even if the catalogue price has since changed.
export function privateSlipError(db,fresh,row){
  const access=priceAccessError(db,fresh);
  if(access)return access;
  const {party_id:party,kind:side,sku_id:sku}=row;
  if(!tradePartyMatches(db,fresh,party,side,true))
    return "거래처 코드·상호·거래 구분이 변경되었습니다. 전표를 다시 조회하세요.";
  const issue=privateBooksError(db,fresh,[party],side)||priceProductError(db,fresh,sku);
  if(issue)return issue;
  for(const {finance} of [db,fresh]){
    const source=uniqueRecord(finance.entries,row.id);
    if(!privateSlipEligible(source)||["kind","party_id","sku_id","trade_date","reference","voucher_ref",
        "voucher_line","voucher_count","quantity","price","gross","tax"].some(key=>source[key]!==row[key]))
      return "확정 전표의 선택 품목이나 연결 상태가 변경되었습니다. 전표를 다시 조회하세요.";
    if(finance.privateItems.some(i=>i.party_id===party&&i.side===side&&i.sku_id===sku))
      return "이미 등록된 전용품목입니다. 전용품목대장에서 사용 상태와 단가를 확인하세요.";
  }
  return "";
}

export function privateSlipAction(db,row,api,refresh){
  if(!privateSlipEligible(row)||!db.permissions.includes("erp_finance_write"))return null;
  const party=uniqueRecord(db.parties,row.party_id);
  const product=uniqueRecord(db.finance.products,row.sku_id);
  const matches=i=>i.party_id===row.party_id&&i.side===row.kind;
  if(party?.trade_side!==row.kind||!product||db.finance.privateBooks?.some(b=>matches(b)&&!b.enabled)||
    !db.finance.privateItems||db.finance.privateItems.some(i=>matches(i)&&i.sku_id===row.sku_id))return null;
  return ()=>registerSlipItem(db,row,party,product,api,refresh);
}

function registerSlipItem(db,row,party,product,api,refresh){
  if(document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog"),request=requestKey();
  modal.id="slipPrivate";
  modal.setAttribute("aria-labelledby","slipPrivateTitle");
  modal.innerHTML=`<h2 id="slipPrivateTitle">전용품목 등록</h2>
    <form autocomplete="off">
      <section>
        <strong>${esc(partyLabel(party))}</strong>
        <small>${esc(row.trade_date)} · ${esc(voucherNumber(row))}</small>
        <b>${esc(product.name)} · ${esc(product.code)}</b>
        <dl>
          <dt>기준수량</dt><dd>${money(row.quantity)} ${esc(product.unit)}</dd>
          <dt>기준단가 (세액 별도)</dt><dd>${amountHTML(row.price,true)}</dd>
        </dl>
        <small>${row.voucher_ref?"선택 품목":"전표"} 공급가 ${amountHTML(row.gross-row.tax,true)} · 세액 ${amountHTML(row.tax,true)}</small>
        ${field("alias","전용 별칭","text",product.name,80)}
        <small>이 거래처의 전용품목대장에만 추가합니다. 기존 전표와 재고는 그대로 유지됩니다.</small>
        <div role="alert"></div>
      </section>
      <div class="buttons"><button type="button">취소</button>
        <button type="submit" class="primary">전용품목 등록</button></div>
    </form>`;
  const form=modal.querySelector("form"),alias=form.elements.alias,error=form.querySelector("[role=alert]");
  const cancel=form.querySelector("[type=button]"),save=form.querySelector("[type=submit]");
  cancel.onclick=()=>modal.close();
  alias.oninput=()=>{error.textContent="";};
  alias.onkeydown=e=>{
    if(e.key==="Enter"&&!e.isComposing){e.preventDefault();save.focus();}
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if(save.disabled)return;
    if(!alias.value.trim()){error.textContent="전용 별칭을 입력하세요.";alias.focus();return;}
    save.disabled=cancel.disabled=alias.disabled=true;
    modal.oncancel=event=>event.preventDefault();
    try{
      const issue=privateSlipError(db,await api(),row);
      if(!modal.open||!modal.isConnected)return;
      if(issue)throw new Error(issue);
      await api({op:"private_item",request,actor:db.actor,fromSlip:row.id,party:party.id,side:row.kind,sku:product.id,
        revision:0,active:true,alias:alias.value.trim(),qty:row.quantity,price:row.price});
    }catch(err){
      error.textContent=err.message;
      save.disabled=cancel.disabled=alias.disabled=false;
      modal.oncancel=null;
      return;
    }
    modal.close();
    await refresh(party.code+" · "+product.code+" 전용품목 등록 완료");
  };
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
  alias.select();
}

export function privateItemDefaults(db,party,side,product){
  if(!product||!db.permissions.includes("erp_view"))return null;
  if(side==="sale")return gradeReference(db,{party_id:party,sku_id:product.id,kind:side},true);
  if(side!=="purchase"||!db.parties.some(p=>p.id===party&&p.trade_side===side))return null;
  const profile=db.itemProfiles?.find(p=>p.code===product.code);
  return profile?{label:"품목대장 매입",qty:profile.quantity,price:profile.purchase_price,unit:product.unit}:null;
}

// Manual trade references are opt-in. Never infer a supplier's price from a different ledger.
export function manualItemReference(db,{party_id,sku_id,kind}){
  if(!trades.includes(kind)||!party_id||!sku_id||!db.permissions.includes("erp_view")||
      !db.parties.some(p=>p.id===party_id&&p.trade_side===kind))return null;
  const product=db.finance.products.find(p=>p.id===sku_id);
  if(!product)return null;
  const ref=privateItemDefaults(db,party_id,kind,product);
  const grade=!ref&&kind==="sale"?customerGrade(db,party_id):null;
  const label=ref?.label||(kind==="purchase"?"품목대장 매입":grade?gradeLabel(db.finance,grade):"매출 등급");
  if(ref?.price==null)return {label,warning:"단가 미등록"};
  if(ref.price===0)return {label,warning:"등록 단가 0원"};
  if(!Number.isSafeInteger(ref.price)||ref.price<1||ref.price>999999999999)return {label,warning:"단가 확인 필요"};
  const qty=Number.isInteger(ref.qty)&&ref.qty>0&&ref.qty<=99999999?ref.qty:null;
  return {...ref,qty};
}

// A private quote must be selected through its own picker so its ID survives validation.
export function batchItemReference(db,scope){
  if(privateQuote(db.finance.privateItems,scope))return null;
  const ref=manualItemReference(db,scope);
  // A price without a standard quantity can still be chosen explicitly.
  // Only a complete pair participates in bulk quantity/price fills.
  return ref?.price?ref:null;
}

// The picker drops each catalogue field as soon as the operator edits it.
// Recheck only the remaining source values, before inserting any of the lines.
export function batchCatalogError(db,fresh,party,kind,lines){
  const access=priceAccessError(db,fresh);
  if(access)return access;
  for(const [index,line] of lines.entries()){
    const {sku,qty,price,catalogTerms:terms}=line;
    if(!terms)continue;
    const scope={party_id:party,kind,sku_id:sku};
    const product=db.finance.products.find(item=>item.id===sku);
    const label=(index+1)+"번째 품목 · "+(product?.code||"미확인")+" · ";
    if(!fresh.finance||!tradePartyMatches(db,fresh,party,kind,true))
      return label+"거래처 코드·상호·거래 구분과 품목을 다시 확인하세요.";
    if([db,fresh].some(data=>privateScopeIssue(data.finance,party,kind,sku)))
      return label+"전용품목 조건을 확인할 수 없습니다. 장부를 다시 조회하세요.";
    const error=priceProductError(db,fresh,sku);
    if(error)return label+error;
    if(privateQuote(fresh.finance.privateItems,scope))
      return label+"전용품목으로 변경되었습니다. 전용품목장을 다시 조회하세요.";
    const basis=batchItemReference(db,scope);
    const current=privateItemDefaults(fresh,party,kind,product);
    if(!basis||!current||current.label!==basis.label)
      return label+"품목대장 또는 거래처 등급이 변경되었습니다. 장부를 다시 조회하세요.";
    if(terms.qty!=null&&(current.qty!==basis.qty||terms.qty!==qty||qty!==String(current.qty)))
      return label+"기준 수량이 변경되었습니다. 수량을 직접 입력하거나 장부를 다시 조회하세요.";
    if(terms.price!=null&&(current.price!==basis.price||terms.price!==price||!batchPriceOrigin(current,price,terms.adjustment)))
      return label+"기준 단가가 변경되었습니다. 단가를 직접 입력하거나 장부를 다시 조회하세요.";
  }
  return "";
}

export function privateItemSort(brand,inventory){
  const columns=[["code","품목코드"],["name","품목명"],["alias","전용 별칭"],
    ...(brand?[["brand","브랜드명"]]:[]),["unit","단위"],["quantity","기준수량",true],["price","기준단가",true],
    ...(inventory?[["actual","실재고",true],["available","판매가능",true]]:[])];
  const options=columns.flatMap(([key,label,numeric])=>[
    [key,label+(numeric?" 낮은순":" 오름차순")],["-"+key,label+(numeric?" 높은순":" 내림차순")]]);
  const read=value=>options.some(([key])=>key===value)?value:"code";
  return {columns,options,read,next:(current,key)=>read(current===key?"-"+key:key)};
}

// Call with the complete party/side book so filtering by code cannot hide a conflict.
export function sharedAliasSkus(book){
  const first=new Map(),shared=new Set();
  for(const row of book){
    const alias=row.alias?.trim().replace(/\s+/g," ").toLowerCase();
    if(!alias||!row.active||row.suspended)continue;
    if(!first.has(alias))first.set(alias,row.sku_id);
    else if(first.get(alias)!==row.sku_id){
      shared.add(first.get(alias));
      shared.add(row.sku_id);
    }
  }
  return shared;
}

export function privateStockTotals(db,side){
  const totals=new Map();
  if(!db.permissions.includes("erp_view"))return totals;
  const locations=new Map(),kitFor=saleKitLookup(db);
  for(const row of db.stock){
    if(!locations.has(row.code))locations.set(row.code,[]);
    locations.get(row.code).push(row);
  }
  for(const [code,rows] of locations){
    const actual=rows.reduce((sum,row)=>sum+BigInt(row.actual),0n);
    const kits=side==="sale"?rows.map(kitFor):[];
    if(!kits.some(Boolean)){
      totals.set(code,[actual,rows.reduce((sum,row)=>sum+BigInt(row.available),0n)]);
      continue;
    }
    // Sort kits by what a single warehouse can supply. Never pool components
    // across warehouses or count a kit parent's own balance as components.
    const quantities=rows.map((row,i)=>kits[i]?kits[i].capacity:BigInt(row.available));
    const best=quantities.includes(null)?null:quantities.reduce((a,b)=>a>b?a:b);
    const detail=rows.map((row,i)=>row.warehouse+" · "+
      (kits[i]?.text??"판매가능 "+money(quantities[i]))).join(" / ");
    totals.set(code,[actual,best,detail]);
  }
  return totals;
}

export function privateItemOrder(products,brands,stock,field="code"){
  const desc=field.startsWith("-"),key=desc?field.slice(1):field;
  function value(row,sku){
    switch(key){
      case "quantity":return BigInt(row.quantity);
      case "price":return BigInt(row.price);
      case "actual":return stock.get(sku.code)?.[0];
      case "available":return stock.get(sku.code)?.[1];
      case "unit":return sku.unit;
      case "name":return sku.name;
      case "alias":return row.alias;
      case "brand":return brands.get(sku.code);
      default:return sku.code;
    }
  }
  const compare=new Intl.Collator("ko",{numeric:true}).compare;
  return (a,b)=>{
    const p=products.get(a.sku_id),q=products.get(b.sku_id);
    const x=value(a,p),y=value(b,q);
    if((x==null)!==(y==null))return x==null?1:-1;
    const delta=typeof x==="bigint"?(x<y?-1:x>y?1:0):compare(x,y);
    return delta*(desc?-1:1)||compare(p.code,q.code);
  };
}

// -1 denotes the search box. Enter on a result is handled by its own button.
// Keep the entire mobile product card visible when it fits. On a short screen
// give priority to the choice button at its bottom, above the fixed actions.
export function privateChoiceScroll(row,top,bottom){
  if(bottom<=top)return 0;
  if(row.bottom>bottom)return Math.ceil(row.bottom-bottom);
  if(row.top<top)return Math.floor(Math.max(row.top-top,row.bottom-bottom));
  return 0;
}

export function privatePickerStep(e,index,count){
  if(!count||!plainEntryKey(e))return;
  if(e.key==="ArrowDown")return Math.min(index+1,count-1);
  if(e.key==="ArrowUp")return index<0?count-1:index-1;
  if(e.key==="Enter"&&index<0)return 0;
  if(e.key==="/"&&index>=0)return -1;
}

const emptyOrZeroTax=value=>value===""||/^0{1,12}$/.test(value);
export function emptyExemptNotes(rows,exempt,invalidIndex=-1){
  return rows.flatMap((row,i)=>i!==invalidIndex&&exempt.has(row.sku)&&!row.itemNote&&
    emptyOrZeroTax(row.tax)?[i]:[]);
}

export function taxFreeProductIds(db){
  if(!db.permissions.includes("erp_view"))return new Set();
  const codes=new Set((db.itemProfiles||[]).filter(p=>p.tax_free).map(p=>p.code));
  return new Set(db.finance.products.filter(p=>codes.has(p.code)).map(p=>p.id));
}

function privateItemBook(db,view,api,refresh,pick=null,multi=null){
  if(document.getElementById("privateItemBook")||(!pick&&document.querySelector("dialog[open]")))return;
  const modal=document.createElement("dialog"),write=!pick&&db.permissions.includes("erp_finance_write");
  modal.id="privateItemBook";
  modal.setAttribute("aria-label","전용품목대장");
  const brands=new Map((db.itemProfiles||[]).map(p=>[p.code,p.brand]));
  const products=new Map(db.finance.products.map(p=>[p.id,p]));
  const stockBySide=new Map();
  const sort=privateItemSort(brands.size>0,db.permissions.includes("erp_view"));
  const taxFree=taxFreeProductIds(db);
  const sortKey=!pick&&db.actor?"erp.privateItem.sort."+db.actor:null;
  modal.innerHTML=`<h2>전용품목대장</h2><form class="privateFilter">
    <label>장부 구분<select name="side"><option value="sale">매출처</option><option value="purchase">매입처</option></select></label>
    <label>거래처 · 코드<select name="party"></select></label>
    <label>품목코드 · 품목명 · 별칭${brands.size?" · 브랜드":""}<input name="query" type="search" maxlength="80"></label>
    <label>상태<select name="state"><option value="active">사용 중</option><option value="all">전체</option><option value="stopped">사용 중지</option></select></label>
    ${pick?"":`<label class="privateOnly"><input name="privateOnly" type="checkbox">전용품목장 사용 거래처만</label>
      <label>정렬<select name="sortBy">${opts(sort.options,"code")}</select></label>
      <button type="button" data-reset-private-sort>정렬 초기화</button>`}
    ${write?'<button type="button" data-renew>전용품목 갱신</button><button type="button" class="primary" data-new>품목 추가</button><button type="button" data-print-private>인쇄</button>':""}
    ${write?'<button type="button" data-copy-private>전용품목장 복사</button>':""}
    <button type="button" data-close>닫기</button></form>
    <div class="privateState" hidden><span></span>${write?'<button type="button" data-switch></button><button type="button" data-switch-back hidden>취소</button>':""}</div>
    <p role="status"></p><section></section><form class="privateEdit" hidden></form>`;
  const filter=modal.querySelector(".privateFilter"),f=filter.elements;
  if(sortKey){
    try{f.sortBy.value=sort.read(localStorage.getItem(sortKey));}catch{}
  }
  function saveSort(value){
    f.sortBy.value=sort.read(value);
    let stored=false;
    try{
      if(sortKey){
        if(f.sortBy.value==="code")localStorage.removeItem(sortKey);
        else localStorage.setItem(sortKey,f.sortBy.value);
        stored=true;
      }
    }catch{}
    draw();
    status.textContent+=stored?"":" · 이번 창에만 정렬 적용";
  }
  const mode=searchMode(db.actor,draw);
  f.state.parentElement.after(mode);
  const editor=modal.querySelector(".privateEdit"),status=modal.querySelector("[role=status]");
  const printBook=filter.querySelector("[data-print-private]");
  const list=modal.querySelector("section"),create=modal.querySelector("[data-new]");
  const chosen=new Map();
  let selectionSummary="";
  const privateSupply=row=>BigInt(row.quantity)*BigInt(row.price);
  function checkSelection(button,selected){
    const scope={party_id:view.scope,kind:view.side};
    return view.verifyPrice(button,fresh=>{
      for(const quote of selected){
        const error=manualPriceError(db,fresh,scope,{quote});
        if(error)return selected.length===1?error:products.get(quote.sku_id).code+" · "+error+" 선택한 품목은 모두 적용하지 않았습니다.";
      }
      return "";
    },status);
  }
  let chosenOnly=false,review,apply,retry,all,limitAlert;
  function focusChoice(target){
    target.focus();
    if(!multi||!target.hasAttribute("data-choose")||!matchMedia("(max-width:760px)").matches)return;
    const row=target.closest("tr").getBoundingClientRect();
    modal.scrollTop+=privateChoiceScroll(row,modal.getBoundingClientRect().top,review.parentElement.getBoundingClientRect().top);
  }
  if(multi){
    modal.classList.add("privateBatch");
    modal.setAttribute("aria-label","전용품목 일괄등록");
    const footer=document.createElement("div");
    footer.className="buttons";
    footer.innerHTML='<button type="button" data-review></button><button type="button" data-apply class="primary"></button>';
    modal.append(footer);
    limitAlert=batchLimitAlert(footer,multi.limit);
    review=footer.querySelector("[data-review]");
    apply=footer.querySelector("[data-apply]");
    review.onclick=()=>{
      chosenOnly=!chosenOnly;
      draw();
      focusChoice(chosenOnly?list.querySelector("[data-choose]")||review:f.query);
    };
    apply.onclick=async()=>{
      if(!modal.open||!chosen.size||chosen.size>multi.limit)return;
      const selected=[...chosen.values()];
      if(!await checkSelection(apply,selected))return;
      modal.close();
      pick(selected);
    };
  }
  f.side.value=view.side||db.parties.find(p=>p.id===view.scope)?.trade_side||"sale";
  if(pick){
    modal.querySelector("h2").textContent=multi?"전용품목 일괄등록":"전용품목 선택 · 수량과 단가 적용";
    f.side.disabled=f.party.disabled=f.state.disabled=true;
    f.state.parentElement.hidden=true;
    all=document.createElement("button");
    all.type="button";
    all.textContent="전체 품목 (Alt+A)";
    all.setAttribute("aria-keyshortcuts","Alt+A");
    filter.querySelector("[data-close]").before(all);
    const showAll=query=>{
      if(!modal.open)return;
      if(chosen.size&&!confirm(selectionSummary+"\n전용품목 선택을 모두 해제하고 전체 품목으로 이동할까요?"))return;
      modal.close();
      view.showAll(query,true);
    };
    all.onclick=()=>showAll("");
    retry=document.createElement("button");
    retry.type="button";
    retry.textContent="전체 품목에서 다시 찾기";
    retry.dataset.retryItems="";
    retry.onclick=()=>showAll(f.query.value.trim());
  }
  if(pick||write){
    f.query.setAttribute("aria-keyshortcuts","ArrowDown ArrowUp Enter");
    f.query.title="↑↓ 또는 Enter 목록 이동 · 목록에서 / 검색 복귀";
    modal.onkeydown=e=>{
      if(all&&e.altKey&&!e.ctrlKey&&!e.shiftKey&&!e.metaKey&&e.code==="KeyA"){
        e.preventDefault();
        e.stopPropagation();
        if(!e.repeat&&!e.isComposing&&e.keyCode!==229)all.click();
        return;
      }
      const search=e.target===f.query;
      const selector=pick?"[data-private-option]":"[data-edit-private]:enabled";
      if(!search&&!e.target.matches(selector))return;
      // The browser otherwise clears a populated search on the first Escape.
      // Leave pending batch choices and the management editor untouched.
      if(pick&&!chosen.size&&e.key==="Escape"&&plainEntryKey(e)){
        e.preventDefault();
        e.stopPropagation();
        filter.querySelector("[data-close]").click();
        return;
      }
      if(e.key==="Enter"&&search&&retry?.isConnected&&plainEntryKey(e)){
        e.preventDefault();
        retry.click();
        return;
      }
      if(!search&&(e.key==="Enter"||e.key===" ")&&!plainEntryKey(e)){
        e.preventDefault();
        return;
      }
      if(!["ArrowDown","ArrowUp","Enter","/"].includes(e.key))return;
      const buttons=[...list.querySelectorAll(selector)];
      const next=privatePickerStep(e,buttons.indexOf(e.target),buttons.length);
      if(next!==undefined){
        e.preventDefault();
        e.stopPropagation();
        focusChoice(next===-1?(f.query.disabled?review:f.query):buttons[next]);
      }
    };
  }
  function setParties(value){
    const active=f.privateOnly?.checked?activePrivateParties(db.finance,f.side.value):null;
    const choices=db.parties.filter(p=>(!p.trade_side||p.trade_side===f.side.value)&&(!active||active.has(p.id)));
    f.party.innerHTML='<option value="">거래처 선택</option>'+opts(choices.map(p=>[p.id,partyLabel(p)]),value);
  }
  const items=()=>db.finance.privateItems.filter(i=>i.party_id===f.party.value&&i.side===f.side.value);
  const setting=()=>db.finance.privateBooks?.find(b=>b.party_id===f.party.value&&b.side===f.side.value);
  const bar=modal.querySelector(".privateState"),label=bar.querySelector("span");
  const toggle=bar.querySelector("[data-switch]"),back=bar.querySelector("[data-switch-back]");
  let switching=false,savingItem=false,pendingSwitch;
  function selectedBookLabel(){
    const party=db.parties.find(p=>p.id===f.party.value);
    return f.party.selectedOptions[0].text+(party?.trade_side?"":" · "+kinds[f.side.value]+" 장부");
  }
  function resetSwitch(){
    const stopped=setting()?.enabled===false;
    pendingSwitch=null;
    if(toggle){
      back.hidden=true;
      toggle.textContent=stopped?"전용품목장 사용":"전용품목장 해제";
    }
    label.textContent=stopped?"전용품목장 사용 해제 · 보관 내역만 조회합니다.":"전용품목장 사용 중";
  }
  if(toggle){
    filter.addEventListener("click",event=>{
      if(pendingSwitch&&event.target.closest("button"))resetSwitch();
    },true);
    function cancelSwitch(){
      resetSwitch();
      toggle.focus();
    }
    back.onclick=cancelSwitch;
    toggle.onkeydown=e=>{
      if(e.repeat&&(e.key==="Enter"||e.key===" "))e.preventDefault();
    };
    toggle.onclick=async event=>{
      if(switching||!f.party.value||event.detail>1)return;
      const party=f.party.value,side=f.side.value;
      if(!pendingSwitch){
        const previous=setting(),enabled=previous?.enabled===false;
        pendingSwitch={party,side,enabled,revision:previous?.revision||0};
        const rows=items(),active=rows.filter(row=>row.active).length;
        label.textContent=selectedBookLabel()+" · 장부 전체 "+rows.length+"건 중 "+active+"건 "+
          (enabled?"다시 사용":"해제")+" · 개별 중지 "+(rows.length-active)+"건 유지. "+
          "검색 조건과 관계없이 적용합니다. 품목과 기존 전표는 유지됩니다.";
        back.hidden=false;
        toggle.textContent=enabled?"사용 확인":"해제 확인";
        return;
      }
      const selected=pendingSwitch;
      if(selected.party!==party||selected.side!==side)return cancelSwitch();
      switching=true;
      filter.inert=list.inert=toggle.disabled=back.disabled=true;
      try{
        status.textContent="거래처와 전용품목장 전체를 확인하고 있습니다.";
        const issue=privateSwitchError(db,await api(),selected);
        if(!modal.open||pendingSwitch!==selected||party!==f.party.value||side!==f.side.value)return;
        if(issue)throw new Error(issue);
        await api({op:"private_book",actor:db.actor,request:requestKey(),...selected});
        await refresh(selected.enabled?"전용품목장 사용 설정 완료":"전용품목장 사용 해제 완료");
        modal.close();
      }catch(err){
        draw();
        status.textContent=err.message;
      }finally{
        filter.inert=list.inert=toggle.disabled=back.disabled=switching=false;
      }
    };
    modal.oncancel=e=>{
      if(switching||savingItem||!editor.hidden||pendingSwitch)e.preventDefault();
      if(switching||savingItem)return;
      if(!editor.hidden)editor.querySelector("[data-back]").click();
      else if(pendingSwitch)cancelSwitch();
    };
  }
  function draw(){
    list.replaceChildren();
    if(printBook){printBook.disabled=true;printBook.onclick=null;}
    const stopped=setting()?.enabled===false;
    if(write)filter.querySelector("[data-copy-private]").disabled=stopped||!f.party.value;
    bar.hidden=!f.party.value||!!pick;
    resetSwitch();
    if(create)create.disabled=filter.querySelector("[data-renew]").disabled=stopped||!f.party.value||!products.size;
    if(!f.party.value){status.textContent="조회할 거래처를 선택하세요. 매입처와 매출처는 따로 관리합니다.";return;}
    if(stopped&&pick){status.textContent="이 거래처는 일반 품목을 선택하세요.";return;}
    if(!products.size){status.textContent="먼저 품목관리 대장에 상품을 등록하세요.";return;}
    const matches=ledgerMatcher(f.query.value,mode.value);
    const book=items();
    const shared=stopped?new Set():sharedAliasSkus(book);
    const side=f.side.value;
    if(!stockBySide.has(side))stockBySide.set(side,privateStockTotals(db,side));
    const stock=stockBySide.get(side);
    const result=chosenOnly?[...chosen.values()]:(multi?multi.quotes:book).filter(row=>{
      const p=products.get(row.sku_id);
      return p&&(f.state.value==="all"||(f.state.value==="active")===row.active)&&
        matches([p.code,p.name,row.alias,brands.get(p.code)||""]);
    }).sort(privateItemOrder(products,brands,stock,f.sortBy?.value));
    status.textContent=result.length+"품목 · 기준단가는 세액 별도 · 수량과 단가는 수기 전표에서 선택 적용합니다.";
    if(multi){
      limitAlert.clear();
      f.query.disabled=mode.disabled=chosenOnly;
      review.disabled=!chosen.size&&!chosenOnly;
      review.textContent=chosenOnly?"검색 결과":`선택목록 (${chosen.size})`;
      apply.disabled=!chosen.size;
      apply.textContent=chosen.size?`${chosen.size}개 적용`:"선택 적용";
      status.textContent=chosenOnly?"선택한 순서입니다. 선택 버튼을 다시 누르면 해제됩니다.":
        `검색 결과 ${result.length}개 · 최대 ${multi.limit}개 선택 · 기준수량과 세액 별도 단가를 적용합니다.`;
    }
    if(stopped)status.textContent=result.length+"품목 · 개별 상태는 재사용 시에만 적용됩니다.";
    if(pick&&!multi)status.textContent=result.length+"품목 · 선택하면 품목과 수량·단가가 변경됩니다. 세액과 재고 반영을 확인하세요.";
    if(pick&&result.some(row=>taxFree.has(row.sku_id)))status.textContent+=" 면세 표시는 현재 품목대장 기준입니다.";
    if(result.some(row=>stock.get(products.get(row.sku_id).code)?.[2]))
      status.textContent+=" 세트는 창고별 구성 가능 수량입니다."+(pick?"":" 판매가능 정렬은 세트의 경우 창고 한 곳의 최대 수량 기준입니다.");
    if(pick&&result.length)status.textContent+=multi?"　↑↓ 이동 · Space 선택/해제 · / 검색":"　↑↓ 이동 · Enter 선택 · / 검색";
    if(result.some(row=>shared.has(row.sku_id)))status.textContent+=" 같은 별칭을 쓰는 품목이 있습니다. 품목코드를 확인하세요.";
    if(pick&&!chosenOnly&&!result.length&&f.query.value.trim()){
      status.textContent="선택할 수 있는 전용품목 중 검색 결과가 없습니다. ";
      status.append(retry);
    }
    if(multi&&chosen.size){
      const visible=new Set(result.map(row=>row.sku_id));
      let hidden=0,total=0n;
      for(const row of chosen.values()){
        if(!visible.has(row.sku_id))hidden++;
        total+=privateSupply(row);
      }
      selectionSummary="선택 "+chosen.size+"개 · 기준 공급가액 "+money(total)+"원 (세액 별도)"+
        (hidden?" · 검색 결과 밖 "+hidden+"개 포함":"");
      status.insertAdjacentHTML("beforeend","　"+highlightWon(esc(selectionSummary)));
    }
    if(!result.length)return;
    const table=document.createElement("table");
    const headers=[...sort.columns.map(([,label])=>label),...(multi?[]:["상태","최근 변경 (한국)"]),
      ...(write?["관리"]:pick?["적용"]:[])];
    const head=table.createTHead().insertRow(),body=table.createTBody();
    for(const [index,label] of headers.entries()){
      const th=document.createElement("th");
      th.scope="col";
      const key=sort.columns[index]?.[0];
      if(key&&f.sortBy){
        const direction=f.sortBy.value===key?"ascending":f.sortBy.value==="-"+key?"descending":"";
        if(direction)th.setAttribute("aria-sort",direction);
        const button=document.createElement("button");
        button.type="button";
        button.dataset.privateSort=key;
        button.textContent=label;
        button.title=label+(direction==="ascending"?" 내림차순":" 오름차순");
        button.onclick=()=>{
          const left=list.scrollLeft;
          saveSort(sort.next(f.sortBy.value,key));
          list.scrollLeft=left;
          list.querySelector(`[data-private-sort="${key}"]`)?.focus({preventScroll:true});
        };
        th.append(button);
      }else th.textContent=label;
      head.append(th);
    }
    for(const row of result){
      const p=products.get(row.sku_id),totals=stock.get(p.code);
      const tr=body.insertRow();
      function cell(value){
        const td=tr.insertCell();
        td.dataset.label=headers[td.cellIndex];
        td.textContent=value;
        return td;
      }
      for(const value of [p.code,p.name,row.alias,...(brands.size?[brands.get(p.code)||""]:[]),p.unit])cell(value);
      const descriptions=[];
      if(shared.has(row.sku_id)){
        const hint=document.createElement("small");
        hint.dataset.sharedAlias="";
        hint.id="sharedAliasHint"+tr.rowIndex;
        descriptions.push(hint.id);
        hint.textContent=" · 동일 별칭";
        tr.cells[2].append(hint);
      }
      const taxHint=taxFree.has(row.sku_id)?"privateTaxHint"+tr.rowIndex:"";
      if(taxHint){
        const flag=document.createElement("small");
        flag.id=taxHint;
        flag.textContent=" · 면세 품목";
        tr.cells[1].append(flag);
        descriptions.push(taxHint);
      }
      function numberCell(n){
        const td=cell(n==null?"—":money(n));
        td.className="num";
        return td;
      }
      numberCell(row.quantity);
      markAmount(numberCell(row.price),row.price);
      if(db.permissions.includes("erp_view")){
        const [actual,available,detail]=totals||[];
        function stockCell(n){
          const td=numberCell(n);
          if(n<0n)td.dataset.negativeStock="";
        }
        stockCell(actual);
        if(detail){
          const td=cell(detail);
          td.id="privateCapacity"+tr.rowIndex;
          descriptions.push(td.id);
        }else stockCell(available);
      }
      if(!multi){
        cell(privateItemState(row,stopped));
        cell(new Date(Date.parse(row.created_at)+32400000).toISOString().slice(0,16).replace("T"," ")+
          " · "+row.revision+"차 · #"+row.actor);
      }
      if(multi){
        const button=document.createElement("button"),index=[...chosen.keys()].indexOf(row.sku_id);
        if(index>=0){
          const amount=document.createElement("small");
          amount.dataset.privateAmount="";
          amount.id="privateAmount"+tr.rowIndex;
          amount.innerHTML=" · 기준 공급가 "+amountHTML(privateSupply(row),true);
          tr.cells[1].append(amount);
          descriptions.push(amount.id);
        }
        button.type="button";
        button.dataset.choose=row.sku_id;
        button.dataset.privateOption=row.sku_id;
        button.setAttribute("aria-pressed",String(index>=0));
        if(descriptions.length)button.setAttribute("aria-describedby",descriptions.join(" "));
        button.setAttribute("aria-label",p.code+" "+p.name+" 선택");
        button.textContent=index>=0?`${index+1}번 선택`:"선택";
        button.onclick=()=>{
          if(!chosen.delete(row.sku_id)){
            if(chosen.size>=multi.limit){
              limitAlert.show(button);
              focusChoice(button);
              return;
            }
            chosen.set(row.sku_id,row);
          }
          const top=list.scrollTop;
          draw();
          list.scrollTop=top;
          // A removed row disappears only in the selected list. Follow the
          // next choice in order, or the preceding choice at the end.
          const target=chosenOnly?list.querySelectorAll("[data-choose]")[Math.min(index,chosen.size-1)]:
            list.querySelector(`[data-choose="${CSS.escape(row.sku_id)}"]`);
          focusChoice(target||review);
        };
        cell("").append(button);
      }else if(pick){
        const button=document.createElement("button");
        button.type="button";
        button.dataset.privateOption=row.sku_id;
        if(descriptions.length)button.setAttribute("aria-describedby",descriptions.join(" "));
        button.setAttribute("aria-label",p.code+" "+p.name+" 선택");
        button.textContent="선택";
        button.onclick=tr.ondblclick=async()=>{
          if(!modal.open||!await checkSelection(button,[row]))return;
          modal.close();
          pick(row);
        };
        cell("").append(button);
      }else if(write){
        const button=document.createElement("button");
        button.textContent=row.active?"수정":"다시 사용";
        button.dataset.editPrivate=row.sku_id;
        button.disabled=stopped;
        button.onclick=()=>edit(row);
        cell("").append(button);
      }
    }
    list.append(table);
    if(printBook){
      printBook.disabled=false;
      printBook.onclick=()=>{
        const columns=headers.slice(0,headers.indexOf("상태")+1);
        const context={columns:sort.columns,brands,stock,shared,taxFree,stopped};
        const rows=result.map(row=>privateReportRow(row,products.get(row.sku_id),context));
        const asOf=Number.isFinite(Date.parse(db.asOf))?historyTime(db.asOf)+" (한국) 조회 기준":"조회 시각 미확인";
        const scope=[asOf,"개별 상태 "+f.state.selectedOptions[0].text,f.sortBy.selectedOptions[0].text];
        if(f.query.value.trim())scope.push(mode.selectedOptions[0].text+" "+f.query.value.trim());
        printPrivateBook(selectedBookLabel(),columns,rows,stopped,scope.join(" · "));
      };
    }
  }
  function closeEditor(original){
    editor.hidden=true;
    editor.replaceChildren();
    list.hidden=filter.hidden=false;
    draw();
    const target=original?list.querySelector(`[data-edit-private="${CSS.escape(original.sku_id)}"]`):create;
    (target||f.query).focus();
  }
  function edit(original){
    if(!write||!f.party.value||setting()?.enabled===false)return;
    bar.hidden=true;
    const request=requestKey(),party=f.party.value,side=f.side.value;
    let current;
    list.hidden=filter.hidden=true;
    editor.hidden=false;
    status.textContent=f.party.selectedOptions[0].text+" · "+kinds[side];
    editor.innerHTML=select("sku","품목코드 · 품목명",Array.from(products,([id,p])=>
      [id,p.code+" · "+p.name+" ("+p.unit+")"]),original?.sku_id)+
      field("alias","전용 별칭","text","",80)+field("qty","기준수량","number",1)+field("price","기준단가 (세액 별도)","number")+
      `<p data-tip></p><p data-compare aria-live="polite"></p>
      <label class="privateOnly"><input type="checkbox" name="returnToList">저장 후 목록에서 보기</label>
      <p role="alert"></p><div class="buttons">
      <button type="button" data-back>목록</button><button type="button" data-stop>사용 중지</button>
      <button type="submit" class="primary">등록</button></div>`;
    const e=editor.elements,save=editor.querySelector("[type=submit]"),stop=editor.querySelector("[data-stop]");
    const error=editor.querySelector("[role=alert]"),tip=editor.querySelector("[data-tip]");
    e.qty.max=99999999;
    e.sku.disabled=!!original;
    function chooseProduct(){
      if(!modal.open||savingItem||editor.hidden||e.sku.disabled)return;
      e.sku.focus();
      const options=voucherProducts(db,side,party);
      findLedgerRow(options,e.sku.value,"sku",db.actor,id=>{
        if(!modal.open||editor.hidden||savingItem||e.sku.disabled||!products.has(id))return;
        if(e.sku.value!==id){
          e.sku.value=id;
          if(!load())return;
        }
        e.qty.focus();
      },db,e.sku,tradedProductScope(db.finance,side,party),{stockSide:side,historyPartyId:party});
    }
    if(!original){
      const control=document.createElement("div"),find=document.createElement("button");
      control.className="privateSku";
      const label=e.sku.closest('label');
      label.before(control);
      e.sku.setAttribute("aria-keyshortcuts","F12");
      find.type="button";
      find.textContent="찾기";
      find.title="품목 찾기 (F12)";
      find.setAttribute("aria-label","품목 찾기");
      find.setAttribute("aria-haspopup","dialog");
      find.onclick=chooseProduct;
      control.append(label,find);
    }
    function validateQuote(){
      const amount=/^\d{1,8}$/.test(e.qty.value)&&/^\d{1,12}$/.test(e.price.value)?
        BigInt(e.qty.value)*BigInt(e.price.value):0n;
      validateSlipAmounts(e,amount);
      e.alias.setCustomValidity(e.alias.value.trim()?"":"전용 별칭을 입력하세요.");
      const comparison=editor.querySelector("[data-compare]");
      comparison.replaceChildren();
      if(e.sku.value){
        const price=Number(e.price.value),change=renewalChange(current,price);
        const previous=current?"직전 "+money(current.price)+"원 → ":"";
        const next=change.label==="단가 미확인"?"미확인":money(price)+"원";
        comparison.append("세액 별도 · "+previous+"입력 "+next+" · ",priceChangeLabel(change));
      }
    }
    editor.oninput=validateQuote;
    editor.onkeydown=event=>{
      if(!original&&event.target===e.sku&&(event.key==="F12"||event.key==="Enter"&&!e.sku.value)){
        const open=plainEntryKey(event);
        event.preventDefault();
        event.stopPropagation();
        if(open)chooseProduct();
        return;
      }
      if(event.key!=="Enter"||event.isComposing||event.keyCode===229)return;
      if(event.repeat){event.preventDefault();return;}
      const next=event.target===e.alias?e.qty:event.target===e.qty?e.price:event.target===e.price?save:null;
      if(!next)return;
      const advance=plainEntryKey(event);
      event.preventDefault();
      if(!advance||save.disabled)return;
      validateQuote();
      if(next===save?editor.reportValidity():event.target.reportValidity())next.focus();
    };
    let loadedSku="";
    function load(){
      const sku=e.sku.value,product=products.get(sku);
      const existing=items().find(row=>row.sku_id===sku);
      if(!original&&existing&&sku!==loadedSku){
        const action=existing.active?"수정":"다시 사용";
        if(!confirm(f.party.selectedOptions[0].text+" · "+kinds[side]+"\n"+
          "이미 등록된 전용품목입니다. ["+product.code+"] "+existing.alias+"\n"+
          "기존 수량과 단가를 불러와 "+action+"하시겠습니까? 저장 전에는 변경되지 않습니다.")){
          e.sku.value=loadedSku;
          e.sku.focus();
          return false;
        }
      }
      loadedSku=sku;
      current=existing;
      const basis=current?null:privateItemDefaults(db,party,side,product);
      e.alias.value=current?.alias||product?.name||"";
      e.qty.value=current?.quantity||basis?.qty||1;
      e.price.value=current?.price??(basis?.price>0?basis.price:"");
      validateQuote();
      stop.hidden=!current?.active;
      save.disabled=!product;
      save.textContent=current?(current.active?"수정 저장":"다시 사용"):"등록";
      tip.textContent=current?"기존 "+current.revision+"차 전용품목입니다. 저장해도 과거 전표는 바뀌지 않습니다.":
        "전체 품목대장에 등록된 품목을 선택하세요.";
      if(!current&&product){
        const hint=db.permissions.includes("erp_view")?
          (basis?.price===0?"등록 단가 0원":basis?.price==null?"단가 미등록":""):"단가 직접 입력";
        const grade=!basis&&side==="sale"&&db.permissions.includes("erp_view")?customerGrade(db,party):null;
        const label=basis?.label||(grade?gradeLabel(db.finance,grade):"");
        tip.textContent=(label?label+" 기준 · ":"")+"단위 "+product.unit+" · "+
          (hint?hint+" · 세액 별도 단가를 1원 이상 입력하세요.":"수량과 세액 별도 단가를 확인하세요.");
      }
      error.textContent="";
      return true;
    }
    async function submit(active){
      if(save.disabled||e.sku.value!==loadedSku)return;
      if(active){
        validateQuote();
        if(!editor.reportValidity())return;
      }
      if(!active&&!confirm("이 거래처의 전용품목 사용을 중지할까요? 기존 단가와 전표는 보존됩니다."))return;
      const data={op:"private_item",request,actor:db.actor,party,side,sku:e.sku.value,active,
        revision:current?.revision||0,alias:active?e.alias.value:current.alias,
        qty:active?Number(e.qty.value):current.quantity,price:active?Number(e.price.value):current.price};
      const controls=editor.querySelectorAll(":enabled");
      controls.forEach(c=>c.disabled=true);
      savingItem=true;
      try{
        error.textContent="거래처와 전용품목을 확인하고 있습니다.";
        const issue=privateEditError(db,await api(),data);
        if(!modal.open)return;
        if(issue){error.textContent=issue;return;}
        const resume=e.returnToList.checked;
        await api(data);
        const message=active?"전용품목 저장 완료 · 기존 전표는 유지됩니다.":"전용품목 사용 중지 완료";
        if(!resume||!modal.open){
          modal.close();
          await refresh(message);
          return;
        }
        // A failed read after a successful write must not leave a save button to retry.
        const fresh=await refresh(message,"snapshot");
        if(!modal.open)return;
        modal.close();
        if(!fresh)return;
        const saved=savedPrivateItem(db,fresh,data);
        if(!saved){
          $("notice").classList.remove("success");
          $("notice").textContent=message+" · 저장한 행을 확인할 수 없습니다. 장부를 다시 조회하세요.";
          return;
        }
        modal.remove();
        privateItemBook(fresh,{scope:party,side,code:f.query.value,resumeItem:{
          saved,state:f.state.value,only:f.privateOnly.checked,sortBy:f.sortBy.value,mode:mode.value
        }},api,refresh);
      }catch(err){error.textContent=err.message;}
      finally{controls.forEach(c=>c.disabled=false);savingItem=false;}
    }
    editor.querySelector("[data-back]").onclick=()=>closeEditor(original);
    stop.onclick=()=>submit(false);
    editor.onsubmit=event=>{event.preventDefault();submit(true);};
    e.sku.onchange=()=>{
      if(load()&&e.sku.value)e.qty.focus();
    };
    load();
    (original?e.alias:e.sku).focus();
  }
  if(f.sortBy)filter.querySelector("[data-reset-private-sort]").onclick=()=>saveSort("code");
  filter.onsubmit=e=>e.preventDefault();
  bindSearchInput(filter,event=>{
    if(event.target===mode)return;
    if(event.target===f.sortBy)return saveSort(f.sortBy.value);
    if(event.target===f.side)setParties("");
    if(event.target===f.privateOnly)setParties(f.party.value);
    draw();
  });
  if(create){
    create.onclick=()=>edit(null);
    filter.querySelector("[data-copy-private]").onclick=()=>copyPrivateBook(db,f.party.value,f.side.value,
      f.party.selectedOptions[0].text,api,refresh);
    filter.querySelector("[data-renew]").onclick=()=>renewPrivateItems(db,f.party.value,f.side.value,
      f.party.selectedOptions[0].text,api,refresh);
  }
  filter.querySelector("[data-close]").onclick=()=>{
    modal.close();
    if(pick)$("moneyFields").querySelector("[name=sku]").focus();
  };
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  const resume=write&&view.resumeItem;
  let adjusted=false;
  f.query.value=view.code||"";
  if(resume){
    const {saved,state,only}=resume,product=products.get(saved.sku_id);
    f.sortBy.value=sort.read(resume.sortBy);
    mode.value=resume.mode;
    f.privateOnly.checked=only&&activePrivateParties(db.finance,view.side).has(view.scope);
    f.state.value=state==="all"||(state==="active")===saved.active?state:"all";
    if(!ledgerMatcher(f.query.value,mode.value)([product.code,product.name,saved.alias,brands.get(product.code)||""]))
      f.query.value="";
    adjusted=f.privateOnly.checked!==only||f.state.value!==state||f.query.value!==view.code;
  }
  setParties(view.scope);
  draw();
  modal.showModal();
  if(resume){
    const sku=resume.saved.sku_id;
    const button=list.querySelector(`[data-edit-private="${CSS.escape(sku)}"]`);
    status.textContent=products.get(sku).code+" · "+resume.saved.revision+"차 저장 완료"+
      (adjusted?" · 저장한 품목을 보이도록 조회 조건을 조정했습니다.":"")+" · "+status.textContent;
    (button||f.query).focus();
    button?.scrollIntoView({block:"nearest",inline:"nearest"});
  }
  if(pick){
    const current=!multi&&view.sku&&list.querySelector(`[data-private-option="${CSS.escape(view.sku)}"]`);
    (current||f.query).focus();
  }
}

// records is the same posted activity stream used for the journal, including reversal rows.
export function bookReportRows({books,parties,records},{mode,day,scope="",side="",nonzero=false,query="",order="",selected}){
  const cashView=mode==="cash",directory=mode==="directory",sums=new Map();
  const matches=ledgerMatcher(query,"contains");
  const targets=(cashView?books:parties).filter(p=>{
    if(scope?scope!==p.id:selected&&!selected.has(p.id))return false;
    if(cashView)return p.opening_date<=day&&matches([p.name,String(p.profile?.book_no??"")]);
    return (!side||side===(p.trade_side||"legacy"))&&matches([p.name,p.code]);
  });
  if(order==="asc"||order==="desc"){
    const direction=order==="asc"?1:-1;
    targets.sort((a,b)=>direction*a.name.localeCompare(b.name,"ko",{sensitivity:"accent"}));
  }
  if(!directory){
    for(const r of records){
      const id=cashView?r.book_id:r.party_id;
      if(!id||r.effective_on>day)continue;
      const pair=sums.get(id)||[0n,0n];
      if(cashView){
        const change=BigInt(r.cash);
        if(change>=0n)pair[0]+=change;
        else pair[1]-=change;
      }else{
        pair[0]+=BigInt(r.ar);
        pair[1]+=BigInt(r.ap);
      }
      sums.set(id,pair);
    }
  }
  const columns=cashView?["장부명","개설일","기초잔액","입금 합계","출금 합계","장부 잔액"]:
    ["거래처코드","거래처명","거래 구분",...(directory?[]:["외상미수금","외상미지급금"])];
  const totals=Array(cashView?4:directory?0:2).fill(0n),rows=[],rowTargets=[];
  for(const p of targets){
    const [a,b]=sums.get(p.id)||[0n,0n];
    if(cashView){
      const opening=BigInt(p.opening),balance=opening+a-b;
      if(nonzero&&balance===0n)continue;
      rows.push([bookLabel(p),p.opening_date,opening,a,b,balance]);
    }else{
      if(!directory&&nonzero&&a===0n&&b===0n)continue;
      rows.push([p.code,p.name,({purchase:"매입처",sale:"매출처"})[p.trade_side]||"기존·미분류",...(directory?[]:[a,b])]);
    }
    rowTargets.push({id:p.id,code:p.code});
    const row=rows.at(-1);
    totals.forEach((_,i)=>{totals[i]+=row[row.length-totals.length+i];});
  }
  return {columns,rows,totals,rowTargets,directoryParties:directory?targets:[]};
}

export function partyLedgerGroups(records,selected){
  const groups=new Map();
  for(const r of records){
    if(!selected.has(r.party_id))continue;
    if(!groups.has(r.party_id))groups.set(r.party_id,[]);
    groups.get(r.party_id).push(r);
  }
  return [...groups.values()];
}

// A later selection invalidates the whole print request, including earlier batches.
async function ledgerPrintFields(targets,actor,api,active,op,fields,format){
  const result=new Map(),ids=[...targets.keys()];
  for(let start=0;start<ids.length;start+=100){
    const parties=ids.slice(start,start+100);
    const rows=await api({op,actor,parties});
    if(!active())return null;
    for(const id of parties){
      const entry=rows[id];
      if(!entry||entry.code!==targets.get(id)||fields.some(key=>typeof entry[key]!=="string")){
        throw new Error("거래처 정보를 확인할 수 없습니다.");
      }
      const value=format(entry);
      if(value)result.set(id,value);
    }
  }
  return result;
}

export function ledgerPrintPhones(targets,actor,api,active){
  return ledgerPrintFields(targets,actor,api,active,"ledger_phones",["phone","fax"],
    ({phone,fax})=>[phone&&"전화 "+phone,fax&&"팩스 "+fax].filter(Boolean).join("　"));
}

export function ledgerPrintAddresses(targets,actor,api,active){
  return ledgerPrintFields(targets,actor,api,active,"ledger_addresses",["postal","address"],
    ({postal,address})=>({postal,address}));
}

function ledgerPartyPicker(controls,records,redraw){
  const choices=new Map(records.map(r=>[r.party_id,r.party+" · "+r.party_code]));
  return printBookPicker(controls,choices,redraw);
}

function printBookPicker(controls,choices,redraw,summaryMode=false,cash=false){
  if(choices.size<2)return null;
  const noun=cash?"장부":"거래처";
  const selected=new Set(choices.keys());
  const menu=document.createElement("details");
  menu.className="ledgerParties";
  menu.innerHTML=`<summary></summary><div><input type="search" placeholder="${cash?"장부명 · 번호":"거래처명 · 코드"} 검색" aria-label="인쇄 ${noun} 검색">
    <button type="button" data-only>검색분만 선택</button><button type="button" data-add>검색분 추가</button><button type="button" data-clear-picks>전체 해제</button></div>
    <label><input type="checkbox" data-visible-picks>표시된 ${noun} 전체 선택 · 해제 <span data-visible-count></span></label>
    <small>↑↓ 이동 · Space 선택 전환 · / 검색으로 이동</small>
    <div class="partyChoices">${Array.from(choices,([id,name])=>`<label><input type="checkbox" value="${esc(id)}" checked>${esc(name)}</label>`).join("")}</div>
    <label><input type="checkbox" name="separateBooks">거래처별 새 페이지 · 자세히와 간단히에 적용</label>`;
  const boxes=[...menu.querySelectorAll(".partyChoices input")],search=menu.querySelector("[type=search]");
  const separate=menu.querySelector("[name=separateBooks]");
  if(summaryMode)separate.parentElement.remove();
  const only=menu.querySelector("[data-only]"),add=menu.querySelector("[data-add]");
  const toggle=menu.querySelector("[data-visible-picks]"),count=menu.querySelector("[data-visible-count]");
  const shown=()=>boxes.filter(box=>!box.parentElement.hidden);
  const summary=menu.querySelector("summary");
  summary.setAttribute("aria-live","polite");
  function update(){
    const visible=shown(),checked=visible.filter(box=>box.checked).length;
    const outside=selected.size-checked;
    toggle.disabled=!visible.length;
    toggle.checked=!!visible.length&&checked===visible.length;
    toggle.indeterminate=checked>0&&checked<visible.length;
    count.textContent="("+checked+" / "+visible.length+")";
    only.disabled=add.disabled=!visible.length;
    const filtered=search.value.trim()?` · 검색 ${visible.length}곳`+(outside?` · 검색 외 ${outside}곳 포함`:""):"";
    summary.textContent=`인쇄 ${noun} ${selected.size} / ${choices.size}곳${separate.checked&&!separate.disabled?" · 장부별":""}${filtered}`;
  }
  search.oninput=()=>{
    const matches=ledgerMatcher(search.value,"contains");
    for(const box of boxes)box.parentElement.hidden=!matches([choices.get(box.value)]);
    update();
  };
  function applySelection(){
    selected.clear();
    for(const box of boxes)if(box.checked)selected.add(box.value);
    update();
    redraw();
  }
  menu.onchange=e=>{
    if(e.target===search)return;
    if(e.target===toggle)for(const box of shown())box.checked=toggle.checked;
    applySelection();
  };
  menu.onkeydown=e=>{
    if(e.target!==search&&!boxes.includes(e.target))return;
    const visible=shown();
    const next=privatePickerStep(e,visible.indexOf(e.target),visible.length);
    if(e.target===search&&e.key==="Enter")e.preventDefault();
    if(next===undefined)return;
    e.preventDefault();
    (next<0?search:visible[next]).focus();
  };
  function pick(mode){
    for(const box of boxes){
      if(mode==="add"&&box.parentElement.hidden)continue;
      box.checked=mode!=="clear"&&!box.parentElement.hidden;
    }
    applySelection();
  }
  only.onclick=()=>pick("only");
  add.onclick=()=>pick("add");
  menu.querySelector("[data-clear-picks]").onclick=()=>pick("clear");
  controls.append(menu);
  update();
  return {selected,menu,split(allowed){
    separate.disabled=!allowed;
    update();
    return allowed&&separate.checked;
  }};
}

export function ledgerDescription(mode,item,memo,missing=""){
  const label=item||missing;
  if(mode==="hide"||mode==="fallback"&&item)return label;
  return [label,memo].filter(Boolean).join(mode==="lines"?"\n":" / ");
}

// Period item details also include uncoded lines. Sum exactly the rows in the preview.
export function ledgerItemAmounts(records){
  const bucket=()=>({count:0,net:0n,tax:0n,gross:0n});
  const totals={purchase:bucket(),sale:bucket()};
  for(const row of records){
    if(!["purchase","sale","purchase_return","sale_return"].includes(row.kind))continue;
    const side=totals[row.kind.startsWith("sale")?"sale":"purchase"];
    const direction=tradeDirection(row),gross=direction*BigInt(row.gross),tax=direction*BigInt(row.tax);
    side.count++;
    side.net+=gross-tax;
    side.tax+=tax;
    side.gross+=gross;
  }
  return totals;
}

function ledgerTypeTotals(records){
  const groups=new Map();
  for(const r of records){
    const label=kinds[r.kind]+(r.cost_type?" · "+costs[r.cost_type]:"");
    if(!groups.has(label))groups.set(label,{kind:r.kind,rows:[],gross:0n,ar:0n,ap:0n});
    const g=groups.get(label);
    g.rows.push(r);
    g.gross+=BigInt(sign(r))*BigInt(r.gross);
    g.ar+=BigInt(r.ar);
    g.ap+=BigInt(r.ap);
  }
  return Array.from(groups,([label,g])=>({
    kind:g.kind,values:[label,ledgerVoucherCount(g.rows),g.gross,g.ar,g.ap]
  }));
}

export function ledgerRollup(records,mode){
  if(mode==="type")return ledgerTypeTotals(records).map(group=>group.values);
  const groups=new Map();
  for(const r of records){
    const values=groups.get(r.effective_on)||[0n,0n];
    values[0]+=BigInt(r.ar);
    values[1]+=BigInt(r.ap);
    groups.set(r.effective_on,values);
  }
  let ar=0n,ap=0n;
  return [...groups.keys()].sort().map(day=>{
    const changes=groups.get(day);
    ar+=changes[0];ap+=changes[1];
    return [day,ar,ap];
  });
}

// Rows in the print preview are in effective-date order. Subtotals use filtered changes only.
export function ledgerSubtotals(rows,{daily,monthly,running}){
  const after=new Map();
  if(!daily&&!monthly&&!running)return after;
  let dayAr=0n,dayAp=0n,monthAr=0n,monthAp=0n,ar=0n,ap=0n;
  rows.forEach((r,i)=>{
    dayAr+=BigInt(r.ar);
    dayAp+=BigInt(r.ap);
    const day=r.effective_on,next=rows[i+1]?.effective_on;
    if(day===next)return;
    monthAr+=dayAr;monthAp+=dayAp;
    ar+=dayAr;ap+=dayAp;
    const lines=[];
    if(daily)lines.push([day+" 일계",dayAr,dayAp]);
    if(day.slice(0,7)!==next?.slice(0,7)){
      if(monthly)lines.push([day.slice(0,7)+" 월계",monthAr,monthAp]);
      monthAr=monthAp=0n;
    }
    if(running)lines.push([day+" 누계",ar,ap]);
    if(lines.length)after.set(i,lines);
    dayAr=dayAp=0n;
  });
  return after;
}

export function reportRow(values,columns,tradeKind){
  return "<tr>"+values.map((v,i)=>{
    const title=columns[i],currency=/증감$|^전표액|^(단가|기준단가|공급가액|금액|세액|합계)$/.test(title);
    const tone=currency&&amountTone(v);
    const negativeStock=(title==="실재고"||title==="판매가능")&&amountTone(v)==="negative";
    const attr=tone?' data-amount="'+tone+'"':negativeStock?" data-negative-stock":"";
    const text=typeof v==="bigint"?money(v):v;
    const content=tradeKind&&(title==="구분"||title==="거래구분")?tradeLabel(tradeKind,text):esc(text);
    return `<td data-label="${esc(title)}"${attr}>${content}</td>`;
  }).join("")+"</tr>";
}

// A grouped decision includes all submitted lines even when focus moved off the draft head.
export function draftDecisionIncludes(data,current,original){
  if(!current||!original)return false;
  if(current===original)return true;
  return !!data.manualGroup&&["post","discard"].includes(data.op)&&
    [current,original].every(id=>data.manualLines?.some(line=>line.id===id));
}

// The API acts on the group head, but the ledger should stay on the selected line.
export function decisionSelection(data,current){
  if(data.manualGroup&&["post","reverse"].includes(data.op)&&
      data.manualLines?.some(line=>line.id===current))return current;
  return data.entry||data.manualGroup||data.request;
}

const decisionLabels={post:"확정",reverse:"취소",discard:"초안 폐기",voucher_settlement:"결제 초안 저장"};

// entry_history also includes discarded drafts. Other 409s (e.g. a changed
// login) must not unlock a retry. Fail closed if the response format changes.
export async function settlementHistory(api,actor,entry){
  let history;
  try{
    history=await api({op:"entry_history",actor,entry});
  }catch(error){
    if(error.status===409&&error.message==="대상 자료를 찾을 수 없습니다. 새로고침 후 다시 선택하세요.")return null;
    throw error;
  }
  if(!Array.isArray(history?.events)||!history.events.length)throw new Error("전표 이력을 확인할 수 없습니다.");
  return history;
}

function uncertainResponse(error){
  return error instanceof SyntaxError||error instanceof TypeError||error?.name==="AbortError"||
    error?.status>=500||error?.status===408;
}

// A dropped response cannot tell us whether the server committed the decision.
// Read back the selected entry without issuing another write.
export async function submitLedgerAction(api,data,selection){
  const action=decisionLabels[data.op];
  if(!action&&data.op!=="draft")return api(data);
  try{
    const result=await api(data);
    if(result?.saved===true||result?.duplicate===true)return result;
  }catch(error){
    if(!uncertainResponse(error))throw error;
  }
  // An HTTP success with no acknowledgement is just as uncertain as a lost response.
  if(data.op==="draft"){
    const error=new Error("초안 저장 결과를 확인하지 못했습니다. 연결이 복구되면 이 창에서 입력을 바꾸지 않고 다시 저장하세요. 새 전표를 만들기 전에 초안 목록을 확인하세요.");
    error.uncertainDraft=true;
    throw error;
  }
  const review=new Error(action+" 결과를 확인하지 못했습니다. 장부를 다시 조회해 전표 상태를 확인하세요.");
  review.changedEntry=selection;
  review.uncertainDecision=data.op;
  throw review;
}

// Activity already includes signed reversals. Search filters only affect the list.
export function partyRowEffect(row){
  return row.party_id?rowBalanceEffect(row,[["ar","미수","ar_balance"],["ap","미지급","ap_balance"]]):"";
}
export function cashRowEffect(row){
  return row.book_id?rowBalanceEffect(row,[["cash","장부 잔액","book_balance"]]):"";
}
function rowBalanceEffect(row,fields){
  if(!row.effective_on||row.state==="draft")return "";
  const effects=[];
  for(const [key,label,balance] of fields){
    if(!row[key]||row[balance]==null)continue;
    const delta=BigInt(row[key]),after=BigInt(row[balance]);
    if(!delta)continue;
    effects.push(label+" "+money(after-delta)+"원 → "+money(after)+"원 ("+
      (delta>0n?"+":"−")+money(delta>0n?delta:-delta)+"원)");
  }
  return effects.length?[row.effective_on+(row.factor===-1?" 취소":" 확정"),...effects].join(" · "):"";
}

// Activity is newest first. Same-day entries belong to the period, including reversals.
export function cashPeriodBalances(activity,book,from,to){
  if(from&&to&&from>to)return null;
  if(to&&to<book.opening_date)return {beforeOpening:true};
  const balanceAt=accept=>BigInt(activity.find(row=>row.book_id===book.id&&accept(row.effective_on))?.book_balance??book.opening);
  const opening=from?balanceAt(day=>day<from):BigInt(book.opening);
  const closing=balanceAt(day=>!to||day<=to);
  return {opening,change:closing-opening,closing};
}

function completePrintPeriod(activity,view,rows,key){
  const {scope,from,to}=view;
  if(!scope||!from||!to||from>to||!rows.length||view.query.trim()||Object.values(view.filters||{}).some(Boolean))return false;
  const period=activity.filter(r=>r[key]===scope&&r.effective_on>=from&&r.effective_on<=to);
  // The preview is chronological and activity is newest first. Include cancellations separately.
  return period.length===rows.length&&period.every((r,i)=>r===rows[rows.length-1-i]);
}

export function printablePartyPeriod(activity,view,rows){
  return completePrintPeriod(activity,view,rows,"party_id")?
    partyPeriodBalances(activity,view.scope,view.from,view.to):null;
}

export function printableCashPeriod(activity,view,rows,book){
  if(!book||book.id!==view.scope||!completePrintPeriod(activity,view,rows,"book_id")||view.to<book.opening_date)return null;
  return {...cashPeriodBalances(activity,book,view.from,view.to),openedDuring:view.from<book.opening_date};
}

export function partyPeriodBalances(activity,party,from,to){
  if(from&&to&&from>to)return null;
  const result={ar:{opening:0n,change:0n,closing:0n},ap:{opening:0n,change:0n,closing:0n}};
  for(const row of activity){
    if(!row.party_id||(party&&row.party_id!==party)||(to&&row.effective_on>to))continue;
    const part=from&&row.effective_on<from?"opening":"change";
    for(const key of ["ar","ap"]){
      const amount=BigInt(row[key]);
      result[key][part]+=amount;
      result[key].closing+=amount;
    }
  }
  return result;
}

// Rebuild from original vouchers, independently of the server's running totals.
// Activity is newest-first, with the server's exact tie order for same-day edits.
export function verifyBalances(db,cash,scope=""){
  const {books,entries,activity}=db.finance;
  const key=cash?"book_id":"party_id";
  const groups=new Map(),pending=new Map(),seen=new Set();
  for(const item of cash?books:db.parties){
    if(scope&&item.id!==scope)continue;
    groups.set(item.id,{item,count:0,opening:cash?BigInt(item.opening):0n,
      balance:cash?BigInt(item.opening):0n,ar:0n,ap:0n,issues:[]});
  }
  const ledger=new Map(entries.map(e=>[e.id,e]));
  for(const e of entries){
    if(e.state!=="posted"||!groups.has(e[key]))continue;
    pending.set(e.id+"/1",e);
    if(e.reversal_id)pending.set(e.id+"/-1",e);
  }
  for(let i=activity.length-1;i>=0;i--){
    const a=activity[i],e=ledger.get(a.id);
    if(!e)throw new Error("전표 원본을 확인할 수 없습니다. 다시 조회하세요.");
    const row=groups.get(e[key]);
    if(!row)continue;
    const id=e.id+"/"+a.factor,ref=a.effective_on+" · "+e.reference;
    if(!pending.delete(id)){
      row.issues.push(ref+(seen.has(id)?" 중복 반영":" 반영 대상 확인"));
      continue;
    }
    seen.add(id);
    row.count++;
    const factor=BigInt(a.factor),amount=BigInt(e.gross)*factor;
    const net=amount-BigInt(e.credit_amount??0)*factor;
    if((a.factor===1?e.trade_date:e.reversed_on)!==a.effective_on)row.issues.push(ref+" 반영일 확인");
    function check(label,value,expected){
      if(value==null||BigInt(value)!==expected)
        row.issues.push(ref+" "+label+" · 계산 "+money(expected)+"원 / 조회 "+(value==null?"없음":money(value)+"원"));
    }
    if(cash){
      const change=cashChange(e.kind,amount);
      if(change===null){row.issues.push(ref+" 입출금 구분 확인");continue;}
      row.balance+=change;
      check("입출금액",a.cash,change);
      check("장부 잔액",a.book_balance,row.balance);
    }else{
      const ar=e.kind==="sale"?amount:["sale_return","receipt","sale_credit"].includes(e.kind)?-net:0n;
      const ap=e.kind==="purchase"?amount:["purchase_return","payment","purchase_credit"].includes(e.kind)?-net:0n;
      row.ar+=ar;
      row.ap+=ap;
      check("미수 증감",a.ar,ar);
      check("미지급 증감",a.ap,ap);
      check("미수 잔액",a.ar_balance,row.ar);
      check("미지급 잔액",a.ap_balance,row.ap);
    }
  }
  for(const [id,e] of pending)groups.get(e[key]).issues.push(e.reference+(id.endsWith("/1")?" 확정":" 취소")+" 반영 누락");
  if(cash)for(const row of groups.values()){
    if(row.item.balance==null||BigInt(row.item.balance)!==row.balance)row.issues.push("최종 장부 잔액 확인");
  }
  return Array.from(groups.values());
}

function balanceCheck(db,api,cash,scope){
  if(document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog");
  modal.id="balanceCheck";
  modal.className="ledgerPicker";
  const title=(cash?"입출금장부":"거래처원장")+" 잔액 계산";
  modal.setAttribute("aria-label",title);
  modal.innerHTML=`<h2>${title}</h2>
    <div class="pickerFields"><select aria-label="계산할 장부"></select>
    <button type="button" data-calc>계산</button><button type="button" data-all>전체계산</button></div>
    <p role="status"></p><section></section>
    <div class="buttons"><small>전 기간 확정·취소 내역 기준 · 전표와 잔액은 변경되지 않습니다.</small>
    <button type="button" data-close>닫기</button></div>`;
  const pick=modal.querySelector("select"),calc=modal.querySelector("[data-calc]"),all=modal.querySelector("[data-all]");
  const status=modal.querySelector("[role=status]"),list=modal.querySelector("section");
  const label=cash?bookLabel:partyLabel;
  function choices(result,id){
    const items=cash?result.finance.books:result.parties;
    pick.innerHTML='<option value="">'+(cash?"전체 장부":"전체 거래처")+'</option>'+opts(items.map(r=>[r.id,label(r)]),id);
  }
  async function run(id){
    pick.disabled=calc.disabled=all.disabled=true;
    list.replaceChildren();
    status.textContent="최신 확정 전표를 조회하고 있습니다.";
    try{
      const result=await api();
      if(!modal.open)return;
      if(result.actor!==db.actor||!result.finance)throw new Error("장부 조회 권한을 확인하세요.");
      choices(result,id);
      const rows=verifyBalances(result,cash,id);
      const failed=rows.filter(r=>r.issues.length).length;
      const count=rows.reduce((n,r)=>n+r.count,0);
      status.textContent=historyTime(result.asOf)+" 기준 · "+rows.length+"개 장부 · "+money(count)+"건 · "+
        (failed?"차이 "+failed+"개 장부":rows.length?"차이 없음":"계산할 장부 없음");
      const columns=[cash?"장부":"거래처 · 코드","건수",...(cash?["기초잔액","계산 잔액"]:["미수 잔액","미지급 잔액"]),"결과"];
      if(rows.length)list.innerHTML=`<table><thead><tr>${columns.map(v=>"<th>"+v+"</th>").join("")}</tr></thead>
        <tbody>${rows.map(r=>reportRow([label(r.item),money(r.count),...(cash?[r.opening,r.balance]:[r.ar,r.ap]),
          r.issues.length?"확인 "+r.issues.length+"건":r.count?"일치":"거래 없음"],columns)+
          (r.issues.length?`<tr class="differences"><td colspan="5">${r.issues.map(esc).join("<br>")}</td></tr>`:"")).join("")}</tbody></table>`;
    }catch(err){status.textContent=err.message;}
    finally{pick.disabled=all.disabled=false;calc.disabled=!pick.value;}
  }
  choices(db,scope);
  pick.onchange=()=>run(pick.value);
  calc.onclick=()=>run(pick.value);
  all.onclick=()=>run("");
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
  run(pick.value);
}

// Positive, whole-won manual item only. No rate is applied while typing a voucher.
// Validate only the rows the operator chose to fill. A different item with
// an existing tax amount or note never becomes a new target after the lookup.
export function manualTaxSourceError(db,fresh,party,kind,targets){
  const access=priceAccessError(db,fresh);
  if(access)return access;
  if(!fresh.finance||db.permissions.includes("erp_view")!==fresh.permissions.includes("erp_view"))
    return "품목 조회 권한이 변경되었습니다. 장부를 다시 조회하세요.";
  if(!trades.includes(kind)||party&&!tradePartyMatches(db,fresh,party,kind,true))
    return "거래처와 거래 구분을 다시 확인하세요.";
  for(const {index,sku} of targets){
    const error=priceProductError(db,fresh,sku);
    if(error){
      const code=db.finance.products.find(p=>p.id===sku)?.code;
      return (index+1)+"번째 품목 · "+(code||"미확인")+" · "+error;
    }
  }
  return "";
}

export function blankItemTaxes(lines,exempt,mode,skip=-1){
  if(!["round","truncate","zero"].includes(mode))return [];
  return lines.flatMap(({sku,qty,price,tax},index)=>{
    if(index===skip||!sku||exempt.has(sku)!==(mode==="zero")||tax!=="")return [];
    const result=manualAmounts(qty,price,"",mode);
    return result.error?[]:[{index,tax:String(result.tax)}];
  });
}

// A failed ten-won adjustment must never fall back to the pre-adjustment tax.
export function blankTradeTaxes(lines,exempt,mode,skip=-1){
  return blankItemTaxes(lines,exempt,mode,skip).map(({index,tax})=>{
    const row=lines[index];
    const change=roundItemGross(row.qty,row.price,tax,exempt.has(row.sku));
    if(change?.error)return {index,error:change.error};
    return change?{index,tax:String(change.tax),change}:{index,tax};
  });
}

function wholeWonInput(value){
  return /^(?:\d{1,12}|\d{1,3}(?:,\d{3}){1,3})$/.test(value);
}

// A displayed adjustment belongs to the edited line, even when two lines
// have the same item and the same final tax. It is never part of the draft API.
export function lineRoundingBasis(row,previous,change){
  const {party,kind,sku,qty,price,tax}=row;
  if(change)return !change.error&&String(change.tax)===tax?{party,kind,sku,qty,price,tax,change}:null;
  return previous&&previous.party===party&&previous.kind===kind&&previous.sku===sku&&
    previous.qty===qty&&previous.price===price&&previous.tax===tax?previous:null;
}

// If the operator changes only the party on a retained manual line, its
// displayed tax is still adjusted. Preserve the arithmetic, not price approval.
export function retainedRoundingBasis(row,basis){
  if(!basis||!row.sku||basis.party===row.party)return basis;
  return lineRoundingBasis({...row,party:basis.party},basis)?{...basis,party:row.party}:null;
}

// The displayed tax already includes the last ten-won adjustment. Repricing
// the same item must start from the entered tax, even after several edits.
export function taxForRepricedLine(row,basis){
  if(!basis||basis.party!==row.party||basis.kind!==row.kind||basis.sku!==row.sku||
      basis.tax!==row.tax||(basis.qty===row.qty&&basis.price===row.price))return row.tax;
  return String(basis.change.tax-basis.change.delta);
}

// While typing, use the projected change. After blur, use only the basis saved for this row.
export function manualLineAdjustment(row,party,kind,exempt){
  if(!exempt||!row.sku||!party||!trades.includes(kind))return null;
  const pending=roundItemGross(row.qty,row.price,row.tax,exempt.has(row.sku));
  if(pending)return pending.error?null:pending;
  return lineRoundingBasis({...row,party,kind},row.roundingBasis)?.change??null;
}

function itemRoundingText(result){
  if(result.error)return result.error;
  return "품목별 10원 반올림 · 합계 "+money(result.before)+"원 → "+money(result.gross)+
    "원 · 세액 "+(result.delta>0?"+":"")+money(result.delta)+"원";
}

export function roundedManualAmounts(result,exempt=false){
  if(result.error)return result;
  const change=roundItemGross(1,result.supply,result.tax,exempt);
  if(!change)return result;
  if(change.error)return change;
  return {...result,tax:change.tax,gross:change.gross,adjustment:change};
}

export function manualAmounts(quantity,price,total,rounding){
  if(!/^\d{1,8}$/.test(quantity)||BigInt(quantity)===0n)return {error:"수량을 먼저 입력하세요."};
  const qty=BigInt(quantity),fromTotal=!price||/^0+$/.test(price);
  if(fromTotal&&total&&!wholeWonInput(total))
    return {error:"세액 포함 합계는 12자리 이내 정수로 입력하세요. 쉼표는 천 단위로만 사용할 수 있습니다."};
  const amount=fromTotal?String(total).replaceAll(",",""):price;
  if(!/^\d{1,12}$/.test(amount)||BigInt(amount)===0n)
    return {error:(fromTotal?"세액 포함 합계":"단가")+"를 1원 이상 입력하세요."};
  let supply,tax;
  if(rounding==="zero"){
    supply=BigInt(amount)*(fromTotal?1n:qty);
    if(supply%qty)return {error:"합계가 수량으로 나누어지지 않습니다. 단가를 직접 입력하세요."};
    tax=0n;
  }else if(fromTotal){
    // Round the supply once per line, then take the difference as tax.
    const gross=BigInt(amount);
    supply=(gross*10n+5n)/11n;
    if(supply%qty)return {error:"공급가액이 수량으로 나누어지지 않습니다. 단가와 세액을 직접 입력하세요."};
    tax=gross-supply;
  }else{
    if(!["round","truncate"].includes(rounding))return {error:"세액의 원 미만 처리 방식을 선택하세요."};
    supply=qty*BigInt(price);
    tax=(supply+(rounding==="round"?5n:0n))/10n;
  }
  if(supply+tax>=1000000000000n)return {error:"합계는 12자리까지 입력하세요."};
  return {price:Number(supply/qty),supply:Number(supply),tax:Number(tax),gross:Number(supply+tax)};
}

// Parse only four basic operators. Keep exact fractions until the final won amount.
export function calculatorAmount(value){
  const expression=value.trim().replaceAll("×","*").replaceAll("÷","/").replaceAll("−","-");
  if(expression.length>96)return {error:"계산식은 96자까지 입력하세요."};
  const tokens=expression.split(/([+*/-])/);
  if(tokens.length>31||tokens.some((token,i)=>i%2===0&&!wholeWonInput(token))){
    return {error:"숫자와 사칙연산 기호로 식을 완성하세요."};
  }
  for(let i=0;i<tokens.length;i+=2)tokens[i]=tokens[i].replaceAll(",","");
  let total=0n,base=1n,part=BigInt(tokens[0]),divisor=1n;
  for(let i=1;i<tokens.length;i+=2){
    const op=tokens[i],n=BigInt(tokens[i+1]);
    if(op==="*")part*=n;
    else if(op==="/"){
      if(!n)return {error:"0으로 나눌 수 없습니다."};
      divisor*=n;
    }else{
      total=total*divisor+part*base;
      base*=divisor;
      part=op==="+"?n:-n;
      divisor=1n;
    }
  }
  total=total*divisor+part*base;
  base*=divisor;
  if(total%base)return {error:"원 미만의 금액이 남습니다. 계산식을 확인하세요."};
  const result=total/base;
  if(result<1n||result>=1000000000000n)return {error:"결과는 1원 이상 1조원 미만이어야 합니다."};
  return {result:Number(result)};
}

export function calculatorKey(e,value){
  if(e.key!=="Enter"&&e.key!=="=")return;
  if(!plainEntryKey(e))return "ignore";
  // Keep direct amount entry fast. Arithmetic needs a result check first.
  return e.key==="Enter"&&/^\d+$/.test(value)?"apply":"equals";
}

export function adjustedUnitPrice(expression,percent="",direction="add"){
  const amount=calculatorAmount(expression);
  if(!percent||amount.error)return amount;
  if(!/^\d{1,2}(?:\.\d{1,2})?$/.test(percent)||!["add","subtract"].includes(direction)){
    return {error:"조정률은 0부터 99.99까지 소수 둘째 자리 이내로 입력하세요."};
  }
  const [whole,fraction=""]=percent.split(".");
  const points=BigInt(whole+fraction.padEnd(2,"0"));
  const factor=direction==="add"?10000n+points:10000n-points;
  const result=(BigInt(amount.result)*factor+5000n)/10000n;
  if(result<1n||result>=1000000000000n)return {error:"조정 단가는 1원 이상 1조원 미만이어야 합니다."};
  return {result:Number(result),base:amount.result};
}

export function batchPriceOrigin(ref,price,adjustment){
  if(!ref)return "";
  if(!adjustment)return String(ref.price)===price?ref.label:"";
  const {percent,direction}=adjustment;
  const {result}=adjustedUnitPrice(String(ref.price),percent,direction);
  if(!result||String(result)!==price)return "";
  if(!Number(percent))return ref.label;
  return ref.label+" · "+money(ref.price)+"원 → "+money(result)+"원 ("+percent+"% "+(direction==="add"?"할증":"할인")+")";
}

// Whole-won unit prices require a discount divisible by the quantity.
export function lineDiscountLimits(base,qty){
  if(!Number.isSafeInteger(base)||base<1||!/^\d{1,8}$/.test(qty)||!Number(qty))return null;
  const step=BigInt(qty),before=BigInt(base)*step;
  const cap=999999999999n;
  const min=before>cap?((before-cap+step-1n)/step)*step:step;
  const max=before-step<cap?before-step:cap/step*step;
  return min<=max?{before,step,min,max}:null;
}

export function discountedLinePrice(expression,qty,discount){
  const amount=calculatorAmount(expression);
  if(amount.error)return amount;
  if(!/^\d{1,8}$/.test(qty)||!Number(qty))return {error:"수량을 확인하세요."};
  if(!/^\d{1,12}$/.test(discount)||!Number(discount))return {error:"할인액을 1원 이상 입력하세요."};
  const count=BigInt(qty),supply=BigInt(amount.result)*count-BigInt(discount);
  if(supply<=0n)return {error:"할인액은 이 품목의 공급가액보다 작아야 합니다."};
  if(supply%count)return {error:"원 단위로 나눌 수 없습니다. 할인액 또는 수량을 확인하세요."};
  if(supply>=1000000000000n)return {error:"할인 후 공급가액은 1조원 미만이어야 합니다."};
  return {result:Number(supply/count),base:amount.result,supply:Number(supply)};
}

export function calculatorBookPreview(book,kind,value,html=false){
  if(!book?.name||!["income","expense"].includes(kind))return "";
  const text=cashBookPreview(book,kind,value);
  if(!text)return "";
  const label=kind==="income"?"입금":"출금";
  if(html)return esc(book.name)+" · "+tradeLabel(kind,label)+" · "+highlightWon(esc(text));
  return `${book.name} · ${label} · ${text}`;
}

// This is a preview of one manual line. The calculator only writes price,
// so show the entered tax explicitly instead of deriving or replacing it.
export function calculatorTradePreview(kind,charge,qty,tax,price,exempt=false){
  if(!trades.includes(kind)||!Number.isSafeInteger(price)||price<=0)return "";
  if(charge&&(!Object.hasOwn(costs,charge)||qty!=="1"))return "비용 항목과 수량을 확인하세요.";
  const issue=entryAmountIssue({qty,price,tax});
  if(issue)return issue.message;
  const supply=BigInt(qty)*BigInt(price);
  const basis=charge?costs[charge]:"수량 "+money(qty);
  const rounded=!charge&&roundItemGross(qty,price,tax,exempt);
  if(rounded?.error)return rounded.error;
  if(rounded)return basis+" · 공급가액 "+money(supply)+"원 · 조정 세액 "+money(rounded.tax)+"원 · "+itemRoundingText(rounded);
  return basis+" · 공급가액 "+money(supply)+"원 · 기존 세액 "+money(tax)+"원 · 예상 합계 "+money(supply+BigInt(tax))+"원";
}

function calculatorPriceNote(terms,kind,party,sku,qty,price){
  const calc=terms?.calculation;
  if(!calc||terms.kind!==kind||terms.party!==party||terms.sku!==sku||calc.price!==price)return "";
  const {base,direction,value}=calc;
  if(direction!=="lineDiscount")
    return batchPriceOrigin({label:"단가 계산기",price:base},price,{direction,percent:value});
  const label="단가 계산기 · "+money(base)+"원 → "+money(price)+"원 · 수량 "+money(calc.qty)+
    " 기준 공급가액 "+money(value)+"원 할인";
  if(!/^\d{1,8}$/.test(qty)||!Number(qty))return label+" · 변경 수량 확인 필요";
  if(Number(qty)===Number(calc.qty))return label;
  const now=(BigInt(base)-BigInt(price))*BigInt(qty);
  return label+" · 수량 변경 후 할인액 "+money(now)+"원 · 할인액 재확인";
}

function openPriceCalculator(form,manualSale,cashBook,exempt,roundingBasis,manualTerms){
  const f=form.elements,price=f.price;
  if(!form.closest("dialog[open]")||!price||price.disabled||price.readOnly||$("moneySubmit").disabled||$("priceCalculator")?.open)return;
  $("priceCalculator")?.remove();
  const modal=document.createElement("dialog");
  modal.id="priceCalculator";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-labelledby","calculatorTitle");
  const kind=f.kind?.value,charge=f.costType?.value;
  const adjust=f.qty&&trades.includes(kind);
  const title=adjust&&Object.hasOwn(costs,charge)?costs[charge]+" 공급가액":f.qty?"단가":"금액";
  modal.innerHTML=`<h2 id="calculatorTitle">${title} 계산기</h2>
    <form><div class="calcBody">
      <input type="text" name="expression" aria-label="계산식" inputmode="none" autocomplete="off" spellcheck="false">
      ${adjust?`<label>단가 조정 · 선택
        <select name="direction" aria-label="단가 조정 방향"><option value="add">할증 (+%)</option><option value="subtract">할인 (−%)</option>
          ${manualSale?'<option value="lineDiscount">이 품목 공급가액 할인 (원)</option>':""}</select>
        <input type="text" name="percent" inputmode="decimal" autocomplete="off" placeholder="0.00" aria-label="단가 조정률 (%)">
      </label><small data-adjust-note>원 단위 반올림 · 이번 단가만 적용</small>`:""}
      <p role="status"></p>
      ${adjust?'<small data-calculator-trade aria-live="polite" hidden></small>':""}
      ${cashBook?'<small data-calculator-balance aria-live="polite" hidden></small>':""}
      <div class="calcKeys">${["7","8","9","÷","4","5","6","×","1","2","3","−","0","00","000","+"].map(key=>
        '<button type="button" data-key="'+key+'">'+key+'</button>').join("")}
        <button type="button" data-key="clear">전체 지움</button><button type="button" data-key="back">한 글자 지움</button>
        <button type="button" data-key="equals" aria-label="계산 결과 확인" title="계산 결과 확인 (=)">=</button>
      </div>
      <small>계산식은 Enter 또는 = 로 결과를 확인한 뒤 한 번 더 눌러 적용합니다. 곱셈과 나눗셈을 먼저 계산합니다. ${f.qty?charge?"수량과 세액은 그대로입니다. 적용 후 세액을 확인하세요.":"공급가액과 세액의 합계를 품목별로 10원 단위로 반올림하고 세액을 조정합니다.":"적용한 금액은 전표 입력창에서 확인할 수 있습니다."}</small>
    </div><div class="buttons"><button type="button" data-close>취소</button>
    <button class="primary" type="submit">${title} 적용</button></div></form>`;
  const editor=modal.querySelector("form"),input=editor.elements.expression;
  const output=modal.querySelector("[role=status]"),apply=modal.querySelector("[type=submit]");
  const balance=modal.querySelector("[data-calculator-balance]");
  const trade=modal.querySelector("[data-calculator-trade]"),tax=f.tax?.value;
  const initial=price.value;
  const original=["kind","date","party","book","costType","sku","qty","price","tax"].map(name=>[name,f[name]?.value]);
  input.value=initial;
  const {percent,direction}=editor.elements;
  const fixed=()=>direction?.value==="lineDiscount";
  const quantity=f.qty?.value;
  const calculate=()=>fixed()?discountedLinePrice(input.value,quantity,percent.value):
    adjustedUnitPrice(input.value,percent?.value,direction?.value);
  let preview="";
  function correctCalculatorEntry(){
    display();
    const unit=calculatorAmount(input.value).result;
    const field=unit&&percent&&(!fixed()||lineDiscountLimits(unit,quantity))?percent:input;
    output.id="priceCalculatorIssue";
    field.setAttribute("aria-invalid","true");
    field.setAttribute("aria-describedby",output.id);
    field.focus();
    if(field===percent)field.select();
  }
  function display(){
    preview="";
    for(const field of [input,percent]){
      field?.removeAttribute("aria-invalid");
      field?.removeAttribute("aria-describedby");
    }
    const {result,error,base,supply}=calculate();
    apply.disabled=!result;
    if(!input.value||error)output.textContent=input.value?error:"계산할 금액을 입력하세요.";
    else output.innerHTML=(base?amountHTML(base,true)+" → ":"")+amountHTML(result,true);
    output.classList.toggle("calcError",!!input.value&&!!error);
    if(trade){
      const baseTax=charge?tax:taxForRepricedLine({party:f.party.value,kind,sku:f.sku.value,
        qty:quantity,price:String(result),tax},roundingBasis);
      const text=calculatorTradePreview(kind,charge,quantity,baseTax,result,exempt);
      trade.hidden=!text;
      trade.innerHTML=highlightWon(esc(text));
    }
    if(balance){
      balance.innerHTML=calculatorBookPreview(cashBook,f.kind.value,result,true);
      balance.hidden=!balance.textContent;
    }
    if(fixed()){
      const unit=calculatorAmount(input.value).result;
      const limits=lineDiscountLimits(unit,quantity);
      const guide=editor.querySelector("[data-adjust-note]");
      guide.innerHTML=limits?
        `수량 ${esc(quantity)} · 할인액 ${amountHTML(limits.step,true)} 단위 · ${amountHTML(limits.min)}~${amountHTML(limits.max,true)}. 할인 후 단가로 품목 합계와 세액을 다시 확인하세요.`:
        "수량과 계산식의 단가로 적용 가능한 정액 할인이 없습니다.";
      if(supply)output.insertAdjacentHTML("beforeend",
        ` · 공급가액 ${amountHTML(limits.before,true)} − 할인 ${amountHTML(percent.value,true)} = ${amountHTML(supply,true)}`);
    }
  }
  input.oninput=display;
  if(adjust){
    percent.title="−10은 10% 할인, +10은 10% 할증";
    percent.oninput=()=>{normalizePriceRate(percent,direction);display();};
    let wasFixed=false;
    direction.onchange=()=>{
      if(fixed()!==wasFixed)percent.value="";
      wasFixed=fixed();
      percent.inputMode=fixed()?"numeric":"decimal";
      percent.title=fixed()?"공급가액에서 차감할 금액":"−10은 10% 할인, +10은 10% 할증";
      percent.placeholder=fixed()?"할인액 (원)":"0.00";
      percent.setAttribute("aria-label",fixed()?"품목 할인액 (원)":"단가 조정률 (%)");
      if(!fixed())editor.querySelector("[data-adjust-note]").textContent="원 단위 반올림 · 이번 단가만 적용";
      display();
    };
    percent.onkeydown=e=>{
      const action=calculatorKey(e,"");
      if(!action)return;
      e.preventDefault();
      if(action==="equals")equals();
    };
  }
  function equals(){
    if(fixed()||percent?.value){
      const {result}=calculate();
      if(!result)return correctCalculatorEntry();
      if(preview===input.value)return editor.requestSubmit(apply);
      display();
      preview=input.value;
      output.append(" · 한 번 더 누르면 적용");
      return;
    }
    const {result}=calculatorAmount(input.value);
    if(!result)return correctCalculatorEntry();
    if(preview===input.value&&preview===String(result))return editor.requestSubmit(apply);
    input.value=String(result);
    input.focus();
    input.setSelectionRange(input.value.length,input.value.length);
    display();
    preview=input.value;
    output.append(" · Enter 또는 = 한 번 더 누르면 적용");
  }
  function append(key){
    if(key==="equals")return equals();
    let start=input.selectionStart,end=input.selectionEnd;
    if(key==="clear"){
      input.value="";
      if(adjust){percent.value="";direction.value="add";direction.onchange();}
    }
    else if(key==="back"){
      if(start===end)start=Math.max(0,start-1);
      input.setRangeText("",start,end,"end");
    }else{
      if(/^[+×÷−*/-]$/.test(key)&&initial&&initial===input.value&&start===0&&end===input.value.length)start=end;
      input.setRangeText(key,start,end,"end");
    }
    input.focus();display();
  }
  input.onkeydown=e=>{
    const action=calculatorKey(e,fixed()||percent?.value?"":input.value);
    if(action){
      e.preventDefault();
      if(action==="equals")equals();
      if(action==="apply"){
        if(apply.disabled)correctCalculatorEntry();
        else editor.requestSubmit(apply);
      }
      return;
    }
    if(!e.isComposing&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&/^[+*/-]$/.test(e.key)){
      e.preventDefault();append(e.key);
    }
  };
  modal.querySelector(".calcKeys").onclick=e=>{
    const key=e.target.closest("[data-key]")?.dataset.key;
    if(key)append(key);
  };
  function closeCalculator(){
    modal.close();
    if(price.isConnected&&!price.disabled&&form.closest("dialog[open]"))price.focus();
  }
  modal.querySelector("[data-close]").onclick=closeCalculator;
  modal.oncancel=e=>{e.preventDefault();closeCalculator();};
  editor.onsubmit=e=>{
    e.preventDefault();
    const {result,base}=calculate();
    if(!result||!price.isConnected)return;
    if(price.disabled||price.readOnly||original.some(([name,value])=>f[name]?.value!==value)){
      output.textContent="전표 입력 내용이 변경되었습니다. 계산기를 닫고 다시 확인하세요.";
      output.classList.add("calcError");
      if(trade)trade.hidden=true;
      if(balance)balance.hidden=true;
      for(const element of editor.elements)if(!element.hasAttribute("data-close"))element.disabled=true;
      modal.querySelector("[data-close]").focus();
      return;
    }
    if(fixed()&&(!manualSale||kind!=="sale"||charge))return;
    if(manualTerms&&adjust&&!charge&&f.party.value&&f.sku.value&&base&&base!==result&&initial!==String(result)){
      const scope={kind,party:f.party.value,sku:f.sku.value};
      manualTerms.current={...manualTerms.current,...scope,
        calculation:{base,price:String(result),qty:quantity,direction:direction.value,value:percent.value}};
    }
    price.value=String(result);
    price.dispatchEvent(new Event("input",{bubbles:true}));
    closeCalculator();
  };
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  display();modal.showModal();input.select();
}

export function reviewTaxDate(basis,day){
  if(!basis?.sourceDay)return basis;
  const later=!!day&&basis.sourceDay>day;
  return Boolean(basis.later)===later?basis:{...basis,later};
}

export function changedTaxBasis({taxBasis,qty,price,tax}){
  return !!taxBasis&&taxBasis.tax===tax&&(taxBasis.later===true||taxBasis.scopeChanged===true||
    taxBasis.qty!==qty||taxBasis.price!==price);
}

export function manualTaxReminder(row,db){
  if(!changedTaxBasis(row))return "";
  const b=row.taxBasis;
  const parts=["세액 재확인"];
  if(b.scopeChanged)parts.push("이전 "+previousScopeLabel(db,b.scope,true));
  if(b.later)parts.push("기준 거래일 "+b.sourceDay);
  if(b.early)parts.push("품목·수량·단가 입력 전 세액");
  else if((b.qty!==row.qty||b.price!==row.price)&&/^\d+$/.test(b.qty)&&/^\d+$/.test(b.price))
    parts.push("이전 수량 "+money(b.qty)+" × 단가 "+money(b.price)+"원");
  return parts.join(" · ");
}

function singleCharge(f){
  return Object.hasOwn(costs,f.costType.value)&&!f.sku.value&&f.qty.value==="1";
}

// A copied single trade can start with a posted amount and no item code.
export function manualTaxBasis(f,allowUnassigned=false){
  const qty=f.qty.value,price=f.price.value,tax=f.tax.value;
  const validItem=f.costType.value?singleCharge(f):!!f.sku.value||allowUnassigned;
  if(!f.party.value||!validItem||!trades.includes(f.kind.value)||
      !/^\d+$/.test(qty)||!Number(qty)||!/^\d+$/.test(price)||!Number(price)||!/^\d+$/.test(tax))return null;
  return {scope:taxScope(f),qty,price,tax,method:"직접 입력"};
}

function taxScope(f,sku=f.sku.value){
  return JSON.stringify([f.party.value,f.kind.value,sku,f.costType.value]);
}

// Price and tax may have been confirmed for different rows. Resolve each
// original scope independently, without putting internal IDs on the slip.
export function previousScopeLabel(db,scope,compact=false){
  const [party,kind,sku,cost]=JSON.parse(scope);
  const partner=db.parties.find(p=>p.id===party);
  const item=!cost&&db.finance.products.find(p=>p.id===sku);
  if(cost&&Object.hasOwn(costs,cost))
    return [kinds[kind],!compact&&partner?.name,partner?.code,costs[cost]].filter(Boolean).join(" · ");
  if(compact)return [kinds[kind],partner?.code,item?.code].filter(Boolean).join(" · ");
  return [kinds[kind],partner?.name,partner?.code,item?.code,item?.name].filter(Boolean).join(" · ");
}

// Only show codes and the source of cleared values. Never carry another
// party's private alias, amounts or order references into the current slip.
export function clearedTermsNotice(db,previous,scope){
  const {kind,party,sku,resetQty,resetPrice,qtyOrigin,recentQtyId,recentPair,recentId,privatePriceOrigin,catalogLabel}=previous;
  const before=previousScopeLabel(db,JSON.stringify([party,kind,sku,""]),true);
  const after=previousScopeLabel(db,scope,true);
  const [partner]=JSON.parse(scope);
  const quantity=resetQty&&(qtyOrigin||(recentQtyId||recentPair&&recentId?"최근 거래":"선택"));
  const price=resetPrice&&(privatePriceOrigin?"전용품목":recentId?"최근 거래":catalogLabel?"품목대장":"선택");
  const source=quantity&&quantity===price?quantity+" 수량·단가":
    [quantity&&quantity+" 수량",price&&price+" 단가"].filter(Boolean).join(" · ");
  const change=resetQty&&resetPrice?"수량을 1로 되돌리고 단가를 비웠습니다.":
    resetQty?"수량을 1로 되돌렸습니다.":"단가를 비웠습니다.";
  return before+" → "+after+(partner?"":" · 거래처 미선택")+" / "+source+" 적용 해제. "+
    change+" 세액과 재고 반영을 다시 확인하세요.";
}

// An explicit VAT amount may precede the item or price. Do not infer a
// confirmed basis from fields completed later, or from untouched defaults.
export function enteredTaxBasis(f,allowUnassigned=false){
  const basis=manualTaxBasis(f,allowUnassigned);
  if(basis)return basis;
  const tax=f.tax.value;
  if(!f.party.value||(f.costType.value&&!singleCharge(f))||!trades.includes(f.kind.value)||!/^\d{1,12}$/.test(tax))return null;
  return {scope:taxScope(f),qty:f.qty.value,price:f.price.value,tax,early:true};
}

export function amountShortcut(e){
  return e.key==="F4"&&plainEntryKey(e,true)&&["qty","price","tax"].includes(e.target?.name);
}

export function manualAmountsHTML(r,tax){
  if(r.error)return esc(r.error);
  let html=`단가 ${amountHTML(r.price,true)}<br>공급가액 ${amountHTML(r.supply,true)} · 세액 ${amountHTML(r.tax,true)}<br><b>합계 ${amountHTML(r.gross,true)}</b>`;
  if(r.adjustment)html+="<div>"+highlightWon(esc(itemRoundingText(r.adjustment)))+"</div>";
  if(/^\d{1,12}$/.test(tax)){
    const difference=BigInt(r.tax)-BigInt(tax);
    const change=difference?"기존 세액 대비 "+amountHTML(difference,true)+(difference>0n?" 증가":" 감소"):"기존 세액과 동일";
    html+='<div data-tax-difference>'+change+'</div>';
  }
  return html;
}

function openManualAmounts(form,terms,marked,batch,verifyTax){
  const f=form.elements;
  const old=$("manualAmounts");
  if(f.price.disabled||f.costType.value||!f.party.value||old?.open)return;
  old?.remove();
  const qty=f.qty.value,price=f.price.value,tax=f.tax.value;
  const scope=taxScope(f);
  const fromTotal=!price||/^0+$/.test(price);
  if(!f.qty.reportValidity()||((!fromTotal||f.price.validity.badInput)&&!f.price.reportValidity()))return;
  const invalid=[f.qty,f.price,f.tax].find(field=>field.validity.badInput||
    (field.value&&!/^\d{1,12}$/.test(field.value)));
  if(invalid){
    $("moneyError").textContent="수량과 금액은 정수로 입력하세요.";
    invalid.focus();
    return;
  }
  $("moneyError").textContent="";
  const modal=document.createElement("dialog");
  modal.id="manualAmounts";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-label","단가와 세액 계산");
  modal.innerHTML=`<h2>${fromTotal?"합계로 입력":"세액 계산"}${marked?"":" · 10% 기준"}</h2>
    <div class="amountBody">
      <p>${esc(f.party.selectedOptions[0].text)}<br>${esc(f.sku.value?f.sku.selectedOptions[0].text:f.memo.value||"수기 품목")}</p>
      <p data-calculation-basis>수량 ${money(qty)}${fromTotal?"":" × 단가 "+amountHTML(price,true)}　기존 세액 ${tax===""?"미입력":amountHTML(tax,true)}</p>
      ${marked?`<p class="baljuWarning">품목대장 · 면세 품목입니다. 이번 거래의 계산 기준을 확인하세요.</p>
        <label>계산 기준<select data-tax-mode><option value="">선택</option><option value="zero">세액 0원</option><option value="standard">10% 계산</option></select></label>`:""}
      ${fromTotal?'<label>세액 포함 합계 (원)<input type="text" inputmode="numeric" enterkeyhint="next" autocomplete="off" placeholder="3,300"></label>':
        '<label>세액 원 미만 처리<select><option value="">선택</option><option value="round">반올림</option><option value="truncate">버림</option></select></label>'}
      <section role="status"></section>
      <small>${fromTotal?"합계를 1.1로 나눠 공급가액을 원 단위로 반올림하고 차액을 세액으로 계산합니다.":
        "수량과 단가를 곱한 공급가액의 10%를 계산합니다. 합계에서 계산하려면 기존 단가를 비우세요."}
        품목별 합계를 10원 단위로 반올림하고 차액은 세액에 반영합니다.</small>
    </div>
    <div class="buttons"><button type="button" data-close>취소</button>
    <button type="button" data-apply class="primary">${fromTotal?"단가·세액 적용":"세액 적용"}</button></div>`;
  const field=modal.querySelector("input,select:not([data-tax-mode])"),result=modal.querySelector("[role=status]");
  const use=modal.querySelector("[data-apply]");
  const mode=modal.querySelector("[data-tax-mode]");
  const review=form.querySelector("details.totalCheck");
  const originalTotal=review?.querySelector("[data-slip-review]").value;
  const originalVat=review?.querySelector("[data-vat-review]").value;
  const rows=review?batch?.reviewRows()||[{qty,supplyReview:review.querySelector("[data-supply-review]").value}]:[];
  const active=batch?.currentIndex()??0;
  const sku=f.sku.value;
  if(mode)mode.oninput=()=>{
    // A hidden rounding choice must not apply when returning to the standard rate.
    if(!fromTotal&&mode.value!=="standard")field.value="";
    calculate();
  };
  function calculate(){
    const zero=mode?.value==="zero";
    if(mode){
      if(!fromTotal)field.closest("label").hidden=mode.value!=="standard";
      modal.querySelector("small").hidden=mode.value!=="standard";
    }
    const r=mode&&!mode.value?{error:"이번 거래에 적용할 계산 기준을 선택하세요."}:
      roundedManualAmounts(manualAmounts(qty,price,fromTotal?field.value.trim():"",zero?"zero":fromTotal?"":field.value),zero);
    use.disabled=!!r.error;
    result.innerHTML=manualAmountsHTML(r,tax);
    if(!r.error&&review){
      const text=calculatedAmountReview(rows,active,r,originalTotal,originalVat);
      if(text){
        const note=document.createElement("div");
        note.dataset.calculatedReview="";
        note.innerHTML=reviewMoneyHTML(text);
        result.append(note);
      }
    }
    return r;
  }
  field.oninput=calculate;
  modal.onkeydown=e=>{
    if(e.key!=="Enter"||e.isComposing||e.keyCode===229)return;
    if(!plainEntryKey(e)){e.preventDefault();return;}
    if(e.target!==mode&&e.target!==field)return;
    if(e.target.tagName==="SELECT"&&!e.target.value)return;
    e.preventDefault();
    const r=calculate();
    if(mode&&!mode.value)mode.focus();
    else if(e.target===mode&&!field.closest("label").hidden)field.focus();
    else if(!r.error)use.focus();
  };
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  use.onclick=async()=>{
    if(!modal.open||use.hasAttribute("data-price-checking"))return;
    const r=calculate();
    if(r.error)return;
    if(sku&&!await verifyTax(use,[{index:active,sku}],result))return;
    modal.close();
    if(!form.isConnected||!form.closest("dialog[open]")||taxScope(f)!==scope||
        (batch?.currentIndex()??0)!==active||f.qty.value!==qty||f.price.value!==price||f.tax.value!==tax)return;
    if(fromTotal)f.price.value=r.price;
    f.tax.value=r.tax;
    terms.roundingBasis=lineRoundingBasis({party:f.party.value,kind:f.kind.value,sku,qty,
      price:f.price.value,tax:f.tax.value},null,r.adjustment);
    terms.taxBasis={scope,qty,price:f.price.value,tax:f.tax.value,
      method:mode?.value==="zero"?"세액 0원":fromTotal?"합계 역산":field.value==="truncate"?"버림":"반올림"};
    form.oninput();
    f.tax.focus();
  };
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  calculate();
  modal.showModal();
  (mode||field).focus();
}

// SlipForm tests for one prefix match within each group, in this order.
export function categoryPrefix(items,text){
  const prefix=text.trim();
  if(!prefix)return null;
  const matches=items.filter(c=>!c.retired&&c.name.startsWith(prefix));
  for(const kind of ["memo","budget"]){
    const group=matches.filter(c=>c.kind===kind);
    if(group.length===1)return group[0];
  }
  return null;
}

export function bookCategoryVersion(items,key){
  if(!key)return "";
  return items.find(c=>c.category===key&&c.kind==="memo"&&!c.retired)?.id||"";
}

// A picker can briefly restore focus to the search box before advancing to a line.
function withPendingCategory(action){
  const target=document.activeElement;
  if(!target?.matches(".categoryLookup input"))return action();
  target.dataset.itemShortcut="";
  try{return action();}finally{delete target.dataset.itemShortcut;}
}

// A draft stores revision IDs. Match a renamed category by its stable key, never by its label.
export function categoryRevisionPlan(items,selected,latest){
  if(!Array.isArray(latest)||!latest.every(c=>typeof c?.id==="string"&&c.id&&typeof c.category==="string"&&
      c.category&&typeof c.name==="string"&&c.name.trim()&&["memo","budget"].includes(c.kind)&&
      (c.note==null||typeof c.note==="string")&&typeof c.retired==="boolean"&&Number.isSafeInteger(c.revision)&&c.revision>0))return null;
  const byKey=new Map(latest.map(c=>[c.category,c]));
  if(byKey.size!==latest.length||new Set(latest.map(c=>c.id)).size!==latest.length)return null;
  // The API keeps retired categories. A missing or older row means this is not a complete refresh.
  for(const old of items){
    const next=byKey.get(old.category);
    if(!next||old.kind!==next.kind||next.revision<old.revision||
        (next.revision===old.revision)!==(next.id===old.id))return null;
    if(next.id===old.id&&(next.name!==old.name||next.retired!==old.retired||(next.note??"")!==(old.note??"")))return null;
  }
  const ids=[],changes=[];
  for(const id of selected){
    const old=items.find(c=>c.id===id);
    if(!old)return null;
    const next=byKey.get(old.category);
    if(next.id!==id){
      const label=categoryLabel(old),change=next.retired?"사용 중지 (선택 제외)":
        old.name===next.name?"등록 정보 변경":next.name;
      changes.push(label+" → "+change);
    }
    if(!next.retired)ids.push(next.id);
  }
  return {ids,changes};
}

// Map the in-progress choices and the restore button independently, including after repeated refreshes.
export function categoryPickerRevision(current,checked,original,initial,latest){
  const next=categoryRevisionPlan(current,checked,latest);
  const reset=next&&categoryRevisionPlan(original,initial,latest);
  if(!reset)return null;
  return {ids:next.ids,selected:reset.ids,changes:[...new Set([...next.changes,...reset.changes])]};
}

// The server attaches a row number to the same shared category conflict for multi-line drafts.
function staleCategoryMessage(message){
  return message.replace(/^\d+번째 품목 · /,"")==="거래범주가 변경되었습니다. 다시 조회하세요.";
}

function categoryOptions(items){
  return items.filter(c=>!c.retired).map(c=>({value:c.id,label:categoryLabel(c),note:c.note}));
}

function bindVoucherCategories(pick,finance,onSelection,loadCategories){
  let groups,options,labels;
  function setList(items){
    groups=items.filter(c=>!c.retired);
    options=categoryOptions(items);
    labels=new Map(options.map(o=>[o.value,o.label]));
    more.textContent=groups.length<=1?"자료선택":"여러 범주 선택";
  }
  let edited=false,lastBook,editedBook,bookHint="";
  const extra=document.createElement("div"),more=document.createElement("button");
  const row=document.createElement("div"),hint=document.createElement("small");
  row.className="categoryLookup";
  row.innerHTML='<input type="text" maxlength="40" aria-label="거래범주 앞글자 검색" placeholder="범주명 앞글자 · Enter" enterkeyhint="search" autocomplete="off">';
  const query=row.querySelector("input");
  query.title="앞글자를 입력하고 Tab으로 선택 후 다음 입력칸 이동 · Enter로 선택 확인";
  hint.setAttribute("role","status");
  more.type="button";
  setList(finance.slipCategories||[]);
  extra.className="extraCategories";
  row.append(more);
  pick.parentElement.after(extra,row,hint);
  const reload=document.createElement("button");
  reload.type="button";
  const categoryField=pick.parentElement;
  reload.hidden=!!groups.length;
  reload.dataset.refreshCategory="";
  reload.textContent=groups.length?"거래범주 다시 조회":"거래범주 조회";
  hint.after(reload);
  // Until the first category exists, keep the original entry order and omit the field from submission.
  if(!groups.length){
    categoryField.remove();
    extra.remove();
    row.remove();
  }
  const active=()=>reload.isConnected&&reload.closest("dialog[open]");
  reload.onclick=async()=>{
    if(reload.disabled||!active())return;
    if(query.value.trim()){
      query.focus();
      hint.textContent="검색어를 지운 후 거래범주를 다시 조회하세요.";
      return;
    }
    const restoreFocus=()=>{
      reload.disabled=false;
      if(active()&&document.activeElement===document.body)reload.focus();
    };
    reload.focus();
    reload.disabled=true;
    hint.textContent="거래범주 확인 중…";
    try{
      const latest=await loadCategories();
      if(!active())return;
      restoreFocus();
      if(query.value.trim()||document.activeElement!==reload||document.querySelector("dialog[open]:not(#moneyDialog)")){
        hint.textContent="현재 선택을 마친 후 거래범주를 다시 조회하세요.";
        return;
      }
      const selected=[pick.value,...remaining()].filter(Boolean);
      const plan=categoryRevisionPlan(finance.slipCategories||[],selected,latest);
      if(!plan)throw Error();
      if(!categoryField.isConnected&&!latest.some(c=>!c.retired)){
        hint.textContent="사용할 수 있는 거래범주가 없습니다. 등록 후 다시 조회하세요.";
        return;
      }
      hint.textContent="선택 적용 전까지 기존 범주가 유지됩니다.";
      choose(latest,plan.ids,"",plan.changes);
    }catch{
      hint.textContent="거래범주를 확인할 수 없습니다. 연결과 권한을 확인하고 다시 조회하세요.";
    }finally{
      if(reload.disabled)restoreFocus();
    }
  };
  const remaining=()=>Array.from(extra.children,b=>b.dataset.extra);
  function clearQuery(){
    query.value="";
    query.setCustomValidity("");
    hint.textContent=bookHint;
  }
  function update(ids){
    edited=true;
    editedBook=lastBook;
    bookHint="";
    clearQuery();
    pick.value=ids[0]||"";
    extra.replaceChildren();
    for(const id of ids.slice(1)){
      const remove=document.createElement("button");
      remove.type="button";
      remove.dataset.extra=id;
      remove.textContent=labels.get(id)+" ×";
      remove.setAttribute("aria-label",labels.get(id)+" 해제");
      remove.onclick=()=>{
        remove.remove();
        editedBook=lastBook;
        bookHint="";
        if(!query.value.trim())hint.textContent="";
        onSelection();
      };
      extra.append(remove);
    }
    onSelection();
  }
  function replacePrimary(id){
    update(id?[id,...remaining().filter(other=>other!==id)]:[]);
  }
  function focusNext(){
    // A copied slip may put the amounts after the category. Follow the
    // actual form order, skipping optional search and multi-select tools.
    const next=Array.from(query.form.elements).find(field=>
      field.name&&field.matches("input,select,textarea")&&!field.disabled&&!field.readOnly&&
      field.tabIndex>=0&&field.getClientRects().length&&
      (query.compareDocumentPosition(field)&Node.DOCUMENT_POSITION_FOLLOWING));
    (next||pick).focus();
  }
  function choose(items,initial,term,changes,onConfirm){
    // Keep refreshed revisions local to the picker until the user explicitly applies them.
    const original=finance.slipCategories||[],saved=[pick.value,...remaining()].filter(Boolean);
    let current=items,refreshed=!!changes;
    const notice=changes=>[...changes,"대표 범주와 선택 내역을 확인한 뒤 적용하세요."].join(" · ");
    async function refresh(selection){
      const latest=await loadCategories();
      if(!active())return;
      const plan=categoryPickerRevision(current,selection(),original,saved,latest);
      if(!plan)return;
      current=latest;
      refreshed=true;
      return {...plan,options:categoryOptions(latest),notice:notice(plan.changes)};
    }
    chooseCategories(categoryOptions(items),initial,ids=>{
      if(!active())return;
      if(refreshed){
        finance.slipCategories=current;
        setList(current);
        pick.replaceChildren(new Option("지정 안 함",""),...options.map(o=>new Option(o.label,o.value)));
        if(!categoryField.isConnected)hint.before(categoryField,extra,row);
        reload.hidden=true;
        reload.textContent="거래범주 다시 조회";
        if(staleCategoryMessage($("moneyError").textContent))$("moneyError").textContent="";
      }
      update(ids);
      if(refreshed){
        hint.textContent="거래범주를 갱신했습니다. 전표를 확인하고 저장하세요.";
        pick.focus();
      }
      onConfirm?.();
    },term,{allowPrimary:true,notice:changes?notice(changes):"",refresh});
  }
  function browse(onConfirm){
    const term=query.value.trim();
    clearQuery();
    choose(finance.slipCategories||[],[pick.value,...remaining()].filter(Boolean),term,null,onConfirm);
  }
  function resolve(){
    const match=categoryPrefix(groups,query.value);
    if(!match)return false;
    replacePrimary(match.id);
    return true;
  }
  pick.onchange=()=>replacePrimary(pick.value);
  more.onclick=()=>browse();
  for(const field of [pick,query]){
    field.setAttribute("aria-keyshortcuts","F12");
    field.title=[field.title,"거래범주 자료선택 (F12)"].filter(Boolean).join(" · ");
    field.addEventListener("keydown",e=>{
      if(e.key!=="F12"||!plainEntryKey(e,true))return;
      e.preventDefault();
      e.stopPropagation();
      if(!e.repeat&&!pick.disabled)browse(()=>pick.focus());
    });
  }
  bindSearchInput(query,()=>{
    const term=query.value.trim(),match=categoryPrefix(groups,term);
    hint.textContent=!term?bookHint:match?"선택 예정 · "+categoryLabel(match):"Enter로 거래범주 자료선택을 여세요.";
    query.setCustomValidity(term?"검색한 거래범주를 선택하거나 검색어를 지우세요.":"");
  });
  query.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229)return;
    if(e.key==="Escape"&&query.value&&!e.shiftKey){
      e.preventDefault();
      e.stopPropagation();
      clearQuery();
    }else if(e.key==="Enter"){
      if(e.ctrlKey||e.altKey||e.shiftKey){
        resolve();
        return;
      }
      e.preventDefault();
      if(e.repeat)return;
      if(resolve())pick.focus();
      else browse(()=>pick.focus());
    }else if(e.key==="Tab"&&plainEntryKey(e,true)&&query.value.trim()){
      e.preventDefault();
      if(e.repeat)return;
      if(!resolve())return browse(focusNext);
      focusNext();
    }
  };
  query.onblur=e=>{
    // Preview and item shortcuts may focus a dialog, a line or an invalid field.
    if(e.relatedTarget===more||e.relatedTarget===reload||e.relatedTarget?.id==="previewManualItems"||
        $("manualPreview")||query.hasAttribute("data-item-shortcut"))return;
    resolve();
  };
  query.oninvalid=e=>{
    if(query.form.querySelector(":invalid")!==query)return;
    e.preventDefault();
    if(query.isConnected)browse();
  };
  return (book,key,label="거래처",inactive=false)=>{
    if(book===lastBook)return;
    lastBook=book;
    const defaultId=bookCategoryVersion(groups,key);
    if(edited){
      if(!editedBook&&book)editedBook=book;
      const conflict=book&&book!==editedBook&&pick.value&&defaultId&&
        defaultId!==pick.value&&!remaining().includes(defaultId);
      bookHint=conflict?label+" 변경 · 수동 선택 범주 유지 · 새 기본범주 "+labels.get(defaultId):"";
    }else{
      pick.value=defaultId;
      bookHint=pick.value?label+" 자동범주 · 이 전표에서 변경하거나 해제할 수 있습니다.":
        key||inactive?inactiveCategoryMessage(label):"";
    }
    if(!query.value.trim())hint.textContent=bookHint;
  };
}

function inactiveCategoryMessage(label){
  return label+" 자동범주가 사용 중지되었거나 목록에 없어 적용되지 않았습니다. 장부 정보를 확인하세요.";
}

const descriptionKinds=["expense","income","purchase","sale","sale_return","purchase_return"];
export function matchingDescriptions(rows,kind,query,includeRetired=false,numbers=null,scope="all"){
  if(!descriptionKinds.includes(kind))return [];
  const matches=ledgerMatcher(query,"contains");
  const single=["name","body","keywords"].includes(scope);
  const result=rows.filter(row=>row.kind===kind&&(includeRetired||!row.retired)&&
    matches(single?[row[scope]]:[row.name,row.body,row.keywords]))
    .sort((a,b)=>Number(a.retired)-Number(b.retired)||a.name.localeCompare(b.name,"ko"));
  const hit=!single&&numbers&&descriptionAtNumber(query,numbers);
  return hit&&hit.kind===kind?[hit,...result.filter(row=>row!==hit)]:result;
}

function memoAccount(row){
  return row.party?"party:"+row.party:"book:"+row.book;
}

// The server checks both trade sides and the previous date on a memo edit.
// Closing periods can reopen, so a snapshot is advisory only.
export function memoDateReview(finance,account,day,original){
  const [type,id]=account.split(":");
  if(type==="book"){
    const min=finance.books.find(b=>b.id===id)?.opening_date||"";
    return {min,warning:min&&day&&day<min?"장부 기초 기준일 "+min+"부터 메모를 등록할 수 있습니다.":""};
  }
  if(type==="party"&&id){
    for(const date of new Set([original,day])){
      if(!date)continue;
      for(const side of trades){
        const closed=closedTradePeriod(finance.closedPeriods,id,side,date);
        if(closed)return {min:"",warning:(date===original&&day!==original?"기존 거래일 ":"거래일 ")+date+
          " · 조회 당시 "+kinds[side]+" 정산 마감 기간("+closed.start+" ~ "+closed.end+")입니다. 저장할 때 마감 여부를 다시 확인합니다."};
      }
    }
  }
  return {min:"",warning:""};
}

export function matchingSlipMemos(rows,accounts,{from,to,account,query,fixedMode="period"}){
  if(from&&to&&from>to)return [];
  const matches=ledgerMatcher(query,"contains");
  return rows.filter(row=>{
    const key=memoAccount(row);
    const inPeriod=(!from||row.date>=from)&&(!to||row.date<=to);
    const visible=fixedMode==="only"?row.fixed:inPeriod||(fixedMode==="include"&&row.fixed);
    return visible&&accounts.has(key)&&(!account||key===account)&&matches([accounts.get(key),row.body]);
  }).sort((a,b)=>Number(b.fixed)-Number(a.fixed)||b.date.localeCompare(a.date));
}

// Memo IDs are stable across edits. A comparison must never change the selected book.
export function savedSlipMemo(previous,rows){
  if(!previous?.id||!Array.isArray(rows))return null;
  const matches=rows.filter(r=>r?.id===previous.id);
  if(matches.length!==1)return null;
  const row=matches[0];
  if(!!row.party===!!row.book||row.party!==previous.party||row.book!==previous.book||
      !Number.isSafeInteger(row.revision)||row.revision<previous.revision||
      typeof row.fixed!=="boolean"||typeof row.date!=="string"||!tradeWeekday(row.date)||
      typeof row.body!=="string"||!row.body.trim()||[...row.body].length>1000)return null;
  if(row.revision===previous.revision&&
      (row.date!==previous.date||row.fixed!==previous.fixed||row.body!==previous.body))return null;
  // A fixed memo must be unpinned first before its date can change.
  if(row.revision===previous.revision+1&&row.fixed&&previous.fixed&&row.date!==previous.date)return null;
  return row;
}

// Compare values only after the response passes savedSlipMemo's identity checks.
export function slipMemoChanges(before,after){
  return [["date","거래일자"],["fixed","고정 여부"],["body","메모 내용"]]
    .filter(([key])=>before[key]!==after[key]).map(([,label])=>label);
}

// A lost response may follow a commit. Never retry a memo automatically or
// treat an unrelated JSON response as a successful save.
export async function saveSlipMemo(api,data){
  try{
    const result=await api(data);
    if(result?.duplicate===true)return "이미 처리된 요청입니다. 최신 목록을 확인하세요. ";
    if(result?.saved===true)return "저장했습니다. ";
  }catch(err){
    if(!(err instanceof SyntaxError||err instanceof TypeError))throw err;
  }
  throw new Error("메모 저장 결과를 확인하지 못했습니다. 연결이 복구되면 내용을 그대로 두고 저장 버튼을 다시 누르거나(Ctrl+Enter) 목록에서 확인하세요.");
}

// Book notes have no amounts, lines or journal entries. Fetch only for this internal dialog.
export function slipMemos(db,api,view,scope="",focused=null,entry=null){
  if(!db.permissions.includes("erp_finance_view"))return;
  const write=db.permissions.includes("erp_finance_write"),accounts=new Map();
  // Only a new manual slip can open the editor directly. Its date and book
  // stay fixed, and the memo is never a line of the underlying voucher.
  const dialogs=document.querySelectorAll("dialog[open]");
  if(entry){
    if(!write||dialogs.length!==1||dialogs[0].id!=="moneyDialog"||!entry.active())return;
  }else if(dialogs.length)return;
  if(scope!=="book")for(const p of db.parties)accounts.set("party:"+p.id,partyLabel(p));
  if(scope!=="party")for(const b of db.finance.books)accounts.set("book:"+b.id,"입출금 · "+bookLabel(b));
  if(entry&&!accounts.has(scope+":"+view.scope))return;
  const options=opts([...accounts]),modal=document.createElement("dialog");
  modal.className="ledgerPicker";
  modal.id="slipMemos";
  modal.setAttribute("aria-labelledby","memoTitle");
  modal.innerHTML=`<h2 id="memoTitle">거래 메모</h2>
    <section>
      <div class="memoFilters">
        <input type="date" aria-label="메모 시작일" data-from><input type="date" aria-label="메모 종료일" data-to>
        <select aria-label="조회 장부"><option value="">전체 장부</option>${options}</select>
        <input type="search" aria-label="메모 검색" aria-keyshortcuts="ArrowDown ArrowUp Enter" placeholder="장부명 · 코드 · 메모 (공백으로 구분)">
        <select aria-label="고정메모 조회 범위" data-fixed-mode>
          <option value="period">조회 기간 내 메모</option>
          <option value="include">기간 밖 고정메모 포함</option>
          <option value="only">고정메모만 · 전체 기간</option>
        </select>
      </div>
      <p role="status"></p><div class="pickerList"></div>
      <div class="buttons"><button type="button" data-close>닫기</button>
        <button type="button" data-reload aria-keyshortcuts="F5">다시 조회 (F5)</button>
        ${write?'<button type="button" class="primary" data-add>메모 추가</button>':""}</div>
    </section>
    <form hidden>
      <div class="memoEdit">
        <label>거래일자<input type="date" name="date" required max="${kstDate()}"></label>
        <label>장부명<select name="account" required><option value="">선택</option>${options}</select></label>
        <div data-memo-date-warning class="baljuWarning" aria-live="polite" hidden></div>
        <label class="priceCheck"><input type="checkbox" name="fixed">고정메모</label>
        <small>고정하면 날짜가 잠기고 목록 위에 표시됩니다. 조회 범위에서 기간 밖 고정메모도 볼 수 있습니다.</small>
        <label>메모<textarea name="body" rows="6" maxlength="1000" required></textarea></label>
        <small>내부용 메모입니다. 잔액·재고에 반영되지 않으며 거래명세서에도 표시되지 않습니다.</small>
        ${write?'<small class="slipKeys">Ctrl+Enter 저장　·　Shift+Esc 저장하지 않고 목록으로</small>':""}
        <strong role="alert" tabindex="-1"></strong>
        ${write?'<small data-saved-memo data-internal-note aria-live="polite" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:10em;overflow:auto" tabindex="0" hidden></small>':""}
      </div>
      <div class="buttons"><button type="button" data-back>목록으로</button>
        ${write?`<button type="button" data-compare-memo aria-keyshortcuts="F5" hidden>저장본 확인 (F5)</button>
        <button type="button" data-use-saved hidden>저장본 불러오기</button>
        <button type="submit" aria-keyshortcuts="Control+Enter" class="primary">저장</button>`:""}</div>
    </form>`;
  const el=s=>modal.querySelector(s),section=el("section"),form=el("form"),f=form.elements,
    title=el("h2"),status=el("[role=status]"),list=el(".pickerList"),error=el("[role=alert]"),
    from=el("[data-from]"),to=el("[data-to]"),account=el("select"),search=el("input[type=search]"),
    fixedMode=el("[data-fixed-mode]");
  from.value=view.from||"";
  to.value=view.to||"";
  if(scope&&accounts.has(scope+":"+view.scope))account.value=scope+":"+view.scope;
  const shortcuts=[];
  for(const [type,id] of [["party",focused?.party_id],["book",focused?.book_id]]){
    const key=type+":"+id;
    if(!id||!accounts.has(key))continue;
    const button=document.createElement("button");
    button.type="button";
    button.dataset.memoAccount=key;
    button.textContent="선택 전표 · "+accounts.get(key);
    button.onclick=()=>{
      account.value=account.value===key?"":key;
      draw();
    };
    el(".memoFilters").append(button);
    shortcuts.push(button);
  }
  const compare=el("[data-compare-memo]"),saved=el("[data-saved-memo]"),restore=el("[data-use-saved]");
  const save=el("button[type=submit]");
  let rows=[],current,request,busy=false,needsReload=false,latest,stale=false;
  const addMemo=el("[data-add]");
  function updateAdd(){
    if(addMemo)addMemo.disabled=busy||!accounts.size||needsReload||!!slipPeriodError(from,to);
  }
  function draw(message=""){
    for(const button of shortcuts)button.setAttribute("aria-pressed",String(account.value===button.dataset.memoAccount));
    updateAdd();
    if(!rows)return; // Keep loading and retry messages visible when changing books.
    const invalid=slipPeriodError(from,to);
    list.replaceChildren();
    if(invalid){
      status.textContent=message+invalid.message;
      return;
    }
    const matches=matchingSlipMemos(rows,accounts,{from:from.value,to:to.value,account:account.value,query:search.value,fixedMode:fixedMode.value});
    status.textContent=message+(matches.length?matches.length+"건 · "+(fixedMode.value==="period"?"기간 내 고정메모 우선":fixedMode.selectedOptions[0].text):"조회된 메모가 없습니다.");
    for(const row of matches){
      const button=document.createElement("button");
      button.type="button";
      const outside=(from.value&&row.date<from.value)||(to.value&&row.date>to.value);
      button.innerHTML=`<strong>${outside?"기간 밖 · ":""}${row.fixed?"고정 · ":""}${esc(row.date)}　${esc(accounts.get(memoAccount(row)))}</strong>
        <span>${esc(row.body)}</span>`;
      button.onclick=()=>edit(row);
      list.append(button);
    }
  }
  for(const input of [from,to,account,fixedMode])input.oninput=()=>draw();
  bindSearchInput(search,()=>draw());
  modal.onkeydown=e=>{
    if(e.key!=="F5"||!plainEntryKey(e,true))return;
    e.preventDefault();
    e.stopPropagation();
    if(busy||e.repeat)return;
    if(form.hidden){
      if(list.contains(document.activeElement))search.focus();
      reload();
    }else if(write&&current)compare.click();
  };
  section.onkeydown=e=>{
    if(busy||section.hidden||!["ArrowDown","ArrowUp","Enter","/"].includes(e.key))return;
    if(e.target!==search&&!list.contains(e.target))return;
    if(e.key==="Enter"&&e.repeat){e.preventDefault();return;}
    const buttons=[...list.children];
    const next=privatePickerStep(e,buttons.indexOf(e.target),buttons.length);
    if(next===undefined)return;
    e.preventDefault();
    e.stopPropagation();
    (next===-1?search:buttons[next]).focus();
  };
  async function reload(message=""){
    if(busy)return;
    busy=true;
    rows=null;
    list.replaceChildren();
    status.textContent=message+"조회 중…";
    draw();
    el("[data-reload]").disabled=true;
    try{
      const result=await api({op:"slip_memos",actor:db.actor});
      if(!Array.isArray(result))throw new TypeError();
      rows=result;
      draw(message);
      needsReload=false;
    }catch(e){
      rows=null;
      status.textContent=message+(e instanceof SyntaxError||e instanceof TypeError?
        "메모 목록을 불러오지 못했습니다. 다시 조회하세요.":e.message);
    }finally{
      el("[data-reload]").disabled=busy=false;
      updateAdd();
    }
  }
  const dateWarning=el("[data-memo-date-warning]");
  function reviewDate(){
    if(!write)return;
    const {min,warning}=memoDateReview(db.finance,f.account.value,f.date.value,current?.date);
    f.date.min=min;
    dateWarning.hidden=!warning;
    dateWarning.textContent=warning;
    return min&&f.date.value&&f.date.value<min;
  }
  function edit(row){
    if(busy)return;
    current=latest=row;
    request=requestKey();
    stale=false;
    if(write){
      compare.hidden=!row;
      compare.removeAttribute("aria-disabled");
      saved.hidden=restore.hidden=true;
      saved.textContent="";
      save.disabled=false;
    }
    title.textContent=write?(row?"거래 메모 수정":"거래 메모 추가"):"거래 메모 조회";
    error.textContent="";
    section.hidden=true;
    form.hidden=false;
    f.account.value=row?memoAccount(row):account.value;
    f.date.value=row?.date||(to.value&&to.value<kstDate()?to.value:kstDate());
    f.fixed.checked=!!row?.fixed;
    f.body.value=row?.body||"";
    f.account.disabled=!write||!!row||!!entry;
    f.date.disabled=!write||f.fixed.checked||!!entry;
    f.fixed.disabled=f.body.readOnly=!write;
    reviewDate();
    (f.account.value?f.body:f.account).focus();
  }
  function back(message=""){
    if(entry){
      modal.close();
      if(entry.active())entry.resume(message,accounts.get(account.value));
      return;
    }
    title.textContent="거래 메모";
    form.hidden=true;
    section.hidden=false;
    search.focus();
    if(needsReload)reload(message);
  }
  form.oninput=e=>{
    if(!stale)error.textContent="";
    if(e.target===f.date||e.target===f.account)reviewDate();
  };
  if(write){
    const draft=()=>({date:f.date.value,fixed:f.fixed.checked,body:f.body.value});
    async function checkSaved(replace){
      if(!current||busy||form.hidden||compare.hasAttribute("aria-disabled"))return;
      if(replace&&(!stale||restore.hidden||!latest))return;
      const editing=request,shown=latest,typed=draft();
      compare.setAttribute("aria-disabled","true");
      save.disabled=true;
      restore.hidden=true;
      saved.hidden=false;
      saved.textContent="저장된 메모 확인 중…";
      let result;
      try{
        result=await api({op:"slip_memos",actor:db.actor});
      }catch{
        // Retain the draft, including its original request ID, after a failed check.
      }
      if(!modal.open||form.hidden||editing!==request)return;
      compare.removeAttribute("aria-disabled");
      const row=savedSlipMemo(shown,result);
      if(!row||row.revision===current.revision){
        save.disabled=stale;
        saved.textContent=!row||stale?"최신 메모를 확인하지 못했습니다. 다시 조회하세요.":
          "편집을 시작한 뒤 저장본이 바뀌지 않았습니다.";
        return;
      }
      latest=row;
      stale=needsReload=true;
      const changed=slipMemoChanges(current,row);
      saved.textContent="저장본 · "+row.date+" · "+(row.fixed?"고정메모":"일반메모")+"\n"+
        (changed.length?"편집 시작 후 변경 · "+changed.join(", "):"다시 저장됨 · 편집 시작 시점과 내용 동일")+"\n"+row.body;
      restore.hidden=false;
      error.textContent="저장된 메모가 변경되었습니다. 현재 입력을 유지했습니다. 저장본을 불러온 뒤 수정하세요.";
      if(!replace)return;
      // Never discard a draft for a version the operator hasn't seen, or after
      // more typing while the server was checking the displayed revision.
      const changedDuringCheck=slipMemoChanges(typed,draft()).length>0;
      if(row.revision!==shown.revision){
        error.textContent="저장본이 다시 변경되었습니다. 현재 입력을 유지했습니다. 새 저장본을 확인하세요.";
        if(!changedDuringCheck)saved.focus();
        return;
      }
      if(changedDuringCheck){
        error.textContent="조회 중 입력한 내용을 유지했습니다. 바꾸려면 저장본 불러오기를 다시 누르세요.";
        return;
      }
      if(confirm("작성 중인 내용을 확인한 저장본으로 바꿀까요? 변경하려면 불러온 뒤 별도로 저장하세요."))edit(row);
      else restore.focus();
    }
    compare.onclick=()=>checkSaved(false);
    restore.onclick=()=>checkSaved(true);
  }
  f.fixed.onchange=()=>{
    if(f.fixed.checked&&(!f.date.validity.valid||current?.fixed&&f.date.value!==current.date)){
      f.fixed.checked=false;
      error.textContent=!f.date.validity.valid?"고정하기 전에 오늘까지의 유효한 거래일자를 입력하세요.":
        "고정을 유지하려면 기존 거래일자("+current.date+")로 되돌리세요.";
      f.date.focus();
      return;
    }
    f.date.disabled=!!entry||f.fixed.checked;
  };
  el("[data-back]").onclick=()=>back();
  el("[data-close]").onclick=()=>modal.close();
  el("[data-reload]").onclick=()=>reload();
  if(addMemo)addMemo.onclick=()=>edit(null);
  form.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229||e.altKey||e.metaKey)return;
    if(e.key==="Escape"&&!e.ctrlKey){
      e.preventDefault();
      if((!write||e.shiftKey)&&!busy&&!e.repeat)back();
      return;
    }
    if(e.key!=="Enter"||!write)return;
    if(e.target===f.date||e.target===f.fixed){
      e.preventDefault();
      if(!e.ctrlKey&&!e.shiftKey&&!busy&&!e.repeat&&e.target.reportValidity())f.body.focus();
    }
    if(e.ctrlKey&&!e.shiftKey){
      e.preventDefault();
      if(!busy&&!e.repeat&&!save.disabled)form.requestSubmit();
    }
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if(!write||busy||form.hidden||save.disabled)return;
    if(reviewDate()){
      error.textContent=entry?"전표로 돌아가 거래일을 확인하세요.":f.date.disabled?"고정메모를 해제하고 거래일을 확인하세요.":"거래일을 확인하세요.";
      error.focus();
      return;
    }
    if(!f.body.value.trim()){error.textContent="메모를 입력하세요.";f.body.focus();return;}
    const [type,id]=f.account.value.split(":");
    if(!accounts.has(f.account.value)){error.textContent="장부를 선택하세요.";return;}
    if(entry&&(!entry.active()||f.account.value!==scope+":"+view.scope||f.date.value!==view.to)){
      error.textContent="전표의 장부와 거래일을 다시 확인하세요.";
      return;
    }
    const data={op:"slip_memo",actor:db.actor,request,[type]:id,date:f.date.value,
      fixed:f.fixed.checked,body:f.body.value,revision:current?.revision||0};
    if(current)data.memoId=current.id;
    busy=needsReload=true;
    error.textContent="";
    const controls=Array.from(f).filter(c=>!c.disabled);
    for(const c of controls)c.disabled=true;
    let message;
    try{message=await saveSlipMemo(api,data);}
    catch(err){
      error.textContent=err.message;
      if(current&&err.message?.includes("메모가 변경되었습니다")){
        stale=true;
        saved.hidden=restore.hidden=true;
        error.textContent="메모가 변경되었습니다. 입력은 유지됩니다. 저장본 확인(F5)을 눌러 주세요.";
      }
      error.focus();
      return;
    }finally{
      for(const c of controls)c.disabled=false;
      save.disabled=stale;
      busy=false;
    }
    if(!data.fixed&&fixedMode.value==="only")fixedMode.value="period";
    if(!data.fixed||fixedMode.value==="period"){
      if(from.value>data.date)from.value=data.date;
      if(to.value&&to.value<data.date)to.value=data.date;
    }
    if(account.value)account.value=f.account.value;
    search.value="";
    back(message);
  };
  modal.oncancel=e=>{if(!form.hidden&&write)e.preventDefault();};
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
  if(entry){
    el("[data-back]").textContent="전표로 돌아가기";
    el(".slipKeys").textContent="Ctrl+Enter 메모만 저장　·　Shift+Esc 저장하지 않고 전표로";
    save.textContent="메모만 저장";
    edit(null);
  }else reload();
}

// Linked entries copy text only. Returns must never offer the original sale or purchase descriptions.
export function linkedDescriptionKind(kind){
  if(kind==="sale_return"||kind==="purchase_return")return kind;
  if(kind==="purchase_refund"||kind==="receipt")return "income";
  if(kind==="sale_refund"||kind==="payment")return "expense";
  return null;
}

// Only a management list opened read-only may refresh without write access.
function sharedListAccessError(db,fresh,viewOnly){
  const reader=viewOnly&&db.permissions.includes("erp_finance_view")&&!db.permissions.includes("erp_finance_write");
  if(!reader)return priceAccessError(db,fresh);
  return fresh?.actor===db.actor&&fresh?.permissions?.includes("erp_finance_view")?
    "":"사용자 또는 권한이 변경되었습니다. 다시 로그인해 주세요.";
}

export async function checkDescriptions(db,api,viewOnly=false){
  try{
    const fresh=await api();
    const error=sharedListAccessError(db,fresh,viewOnly);
    if(error)return {error};
    const rows=fresh.finance?.slipDescriptions;
    if(Array.isArray(rows)&&rows.every(r=>r?.template&&descriptionKinds.includes(r.kind)&&
        typeof r.name==="string"&&typeof r.body==="string"&&typeof r.retired==="boolean"&&
        (r.keywords==null||typeof r.keywords==="string")))return {rows};
  }catch{}
  return {error:"적요를 확인하지 못했습니다. 다시 시도하세요."};
}

function descriptionBook(db,api,kind,choose=null,initial="",numbered=false,locked=false,currentMemo="",referenceFor=""){
  const old=$("descriptionBook");
  if(old?.open||document.querySelector(choose?"dialog[open]:not(#moneyDialog)":"dialog[open]"))return;
  old?.remove();
  const modal=document.createElement("dialog"),write=!locked&&!referenceFor&&db.permissions.includes("erp_finance_write");
  modal.id="descriptionBook";
  modal.className="ledgerPicker";
  const title=referenceFor?kinds[referenceFor]+" · 적요 찾기":choose?kinds[kind]+" · 적요 찾기":"적요 관리";
  modal.setAttribute("aria-label",title);
  modal.innerHTML=`<h2>${title}</h2>
    <div data-library>
      ${referenceFor?`<p class="priceNote" data-settlement-reference>${kinds[kind]} ${locked?"적요를 조회합니다.":"적요에서 문구만 복사합니다."}</p>`:""}
      ${locked?'<p class="priceNote">고정한 적요는 바뀌지 않습니다. 항목을 선택하면 입력 화면으로 돌아갑니다.</p>':""}
      <div class="pickerFields">
        ${choose?"":'<select aria-label="거래 구분">'+opts(descriptionKinds.map(k=>[k,kinds[k]]),kind)+'</select>'}
        <select data-description-field aria-label="적요 검색 범위">
          <option value="all">전체</option><option value="name">적요</option>
          <option value="body">거래내역</option><option value="keywords">검색어</option>
        </select>
        <input type="search" aria-label="적요·거래내역·검색어 찾기" placeholder="적요 · 거래내역 · 검색어">
        ${choose&&currentMemo?'<button type="button" data-current-description>현재 적요로 찾기</button>':""}
      </div>
      <div class="descriptionCount"><span role="status"></span>
        <label><input type="checkbox" data-all>사용 중지 포함</label></div>
      <div class="pickerList"></div>
      <div class="buttons"><button type="button" data-reload-descriptions aria-keyshortcuts="F5">다시 조회 (F5)</button>
      <button type="button" data-close>닫기</button>
      ${write?'<button type="button" class="primary" data-add>적요 추가</button>':""}</div>
    </div>
    <form hidden>
      <small>같은 거래구분을 사용하는 직원과 공유합니다. 거래내역은 전표의 품목·적요에 들어갑니다.</small>
      <label>거래내역<input name="body" required maxlength="50" enterkeyhint="next" placeholder="전표에 입력할 문구"></label>
      <label>적요<input name="titleText" required maxlength="50" enterkeyhint="next" placeholder="찾을 이름"></label>
      <label data-internal-note>검색어<input name="keywords" maxlength="100" enterkeyhint="next" placeholder="선택 · 전표에는 입력되지 않습니다"></label>
      <label data-stop><input type="checkbox" name="retired">사용 중지</label>
      <small>기존 전표는 그대로 유지됩니다. 개인정보나 계좌번호는 등록하지 마세요.</small>
      <div role="alert"></div>
      <small data-saved-description data-internal-note aria-live="polite" style="overflow-wrap:anywhere" hidden></small>
      <div class="buttons"><button type="button" data-compare-description aria-keyshortcuts="F5">저장본 확인 (F5)</button>
        <button type="button" data-use-saved hidden>저장본 불러오기</button>
        <button type="button" data-back>취소</button>
        <button type="submit" class="primary">적요 저장</button></div>
    </form>`;
  const library=modal.querySelector("[data-library]"),list=library.querySelector(".pickerList");
  const search=library.querySelector("[type=search]"),all=library.querySelector("[data-all]");
  if(numbered)search.placeholder="번호 · 적요 · 거래내역 · 검색어";
  const scope=library.querySelector("[data-description-field]"),defaultHint=search.placeholder;
  function updateScope(){
    search.placeholder=scope.value==="all"?defaultHint:scope.selectedOptions[0].text+" 찾기";
    draw();
    search.focus();
  }
  scope.onchange=updateScope;
  const currentFilter=library.querySelector("[data-current-description]");
  const usingMemo=()=>scope.value==="all"&&search.value===currentMemo;
  if(currentFilter)currentFilter.onclick=()=>{
    search.value=usingMemo()?"":currentMemo;
    scope.value="all";
    updateScope();
    search.select();
  };
  search.setAttribute("aria-keyshortcuts","F12 / ArrowDown ArrowUp Enter");
  search.title="↑ 마지막 항목 · ↓ 첫 항목 · 목록에서 Home / End, PageUp / PageDown 이동 · F12 또는 / 검색어로 복귀"+
    (choose?" · Enter 한 건 선택, 여러 건이면 목록 이동":write?" · Enter 목록 이동 후 다시 Enter로 수정":"");
  const status=library.querySelector("[role=status]"),edit=modal.querySelector("form");
  const f=edit.elements,error=edit.querySelector("[role=alert]");
  const reload=library.querySelector("[data-reload-descriptions]"),add=library.querySelector("[data-add]");
  const compare=edit.querySelector("[data-compare-description]"),useSaved=edit.querySelector("[data-use-saved]");
  const saved=edit.querySelector("[data-saved-description]"),save=edit.querySelector("[type=submit]");
  let current,request,busy=false,checking=null,reloading=false;
  const steps=[f.body,f.titleText,f.keywords,edit.querySelector("[type=submit]")];
  function validateDescription(){
    const body=f.body.value.trim();
    f.body.setCustomValidity(!body?"거래내역을 입력하세요.":body.startsWith("?")?"거래내역 첫 글자 ?는 검색용입니다.":"");
    f.titleText.setCustomValidity(f.titleText.value.trim()?"":"적요를 입력하세요.");
  }
  edit.oninput=()=>{if(!save.disabled)error.textContent="";validateDescription();};
  edit.onkeydown=e=>{
    if(e.key==="F5"&&plainEntryKey(e,true)){
      e.preventDefault();
      e.stopPropagation();
      if(!e.repeat&&current)compare.click();
      return;
    }
    if(e.key!=="Enter"||e.isComposing||e.keyCode===229||e.defaultPrevented)return;
    const index=steps.indexOf(e.target);
    if(index<0||index===steps.length-1&&!e.repeat)return;
    const advance=plainEntryKey(e);
    e.preventDefault();
    if(!busy&&advance&&e.target.reportValidity())steps[index+1].focus();
  };
  function openEditor(row){
    if(!write||busy||reloading)return;
    current=row;
    request=requestKey();
    compare.hidden=!row;
    compare.removeAttribute("aria-disabled");
    save.disabled=false;
    saved.hidden=useSaved.hidden=true;
    f.titleText.value=row?.name||"";
    f.body.value=row?.body||"";
    f.keywords.value=row?.keywords||"";
    f.retired.checked=!!row?.retired;
    edit.querySelector("[data-stop]").hidden=!row;
    error.textContent="";
    library.hidden=true;
    edit.hidden=false;
    modal.querySelector("h2").textContent=kinds[kind]+(row?" · 적요 수정":" · 적요 추가");
    validateDescription();
    f.body.focus();
  }
  compare.onclick=async()=>{
    if(!current||busy||edit.hidden||compare.hasAttribute("aria-disabled"))return;
    const editing=request;
    const blocked=save.disabled;
    compare.setAttribute("aria-disabled","true");
    save.disabled=true;
    useSaved.hidden=true;
    saved.hidden=false;
    saved.textContent="저장된 적요 확인 중…";
    const result=await checkDescriptions(db,api);
    if(!modal.open||edit.hidden||editing!==request)return;
    compare.removeAttribute("aria-disabled");
    const row=result.rows?.find(r=>r.template===current.template&&r.kind===kind);
    if(!row){
      save.disabled=blocked;
      saved.textContent=result.error||"저장된 적요를 찾을 수 없습니다. 목록에서 다시 조회하세요.";
      return;
    }
    db.finance.slipDescriptions=result.rows;
    if(row.revision===current.revision){
      save.disabled=false;
      saved.textContent="편집을 시작한 뒤 저장본이 바뀌지 않았습니다.";
      return;
    }
    // Never attach an updated revision to the user's old edits.
    error.textContent="저장본이 변경되어 현재 입력을 유지했습니다. 저장본을 불러온 뒤 수정하세요.";
    saved.innerHTML=`<b>저장본 · ${row.retired?"사용 중지":"사용 중"}</b><br>거래내역　${esc(row.body)}<br>적요　${esc(row.name)}<br>검색어　${esc(row.keywords||"없음")}`;
    useSaved.hidden=false;
    useSaved.onclick=()=>{
      if(editing!==request||edit.hidden||busy||compare.hasAttribute("aria-disabled"))return;
      if(confirm("편집 중인 내용을 저장본으로 바꿀까요? 기존 전표는 그대로 유지됩니다."))openEditor(row);
    };
  };
  async function reloadDescriptions(){
    if(reloading||busy||library.hidden||!modal.open)return;
    checking=null;
    reloading=true;
    if(list.contains(document.activeElement))search.focus();
    reload.setAttribute("aria-disabled","true");
    if(add)add.disabled=true;
    list.inert=true;
    list.setAttribute("aria-busy","true");
    status.textContent="적요 목록 조회 중…";
    const result=await checkDescriptions(db,api,!choose);
    reloading=false;
    reload.removeAttribute("aria-disabled");
    if(add)add.disabled=false;
    list.inert=false;
    list.removeAttribute("aria-busy");
    if(!modal.open||!modal.isConnected||library.hidden)return;
    if(result.error){
      draw();
      status.textContent=result.error+" 기존 목록을 유지했습니다.";
      return;
    }
    db.finance.slipDescriptions=result.rows;
    // Use the live query and filters, including edits made during the request.
    draw();
    status.textContent="다시 조회 완료 · "+status.textContent;
    if(document.activeElement===reload)search.focus();
  }
  reload.onclick=reloadDescriptions;
  async function chooseDescription(row,number,use){
    if(reloading)return;
    if(locked)return modal.close();
    if(checking===use)return;
    checking=use;
    const focused=document.activeElement;
    use.setAttribute("aria-busy","true");
    status.textContent="적요 확인 중…";
    const result=await checkDescriptions(db,api);
    use.removeAttribute("aria-busy");
    if(checking!==use||!modal.open||library.hidden||!use.isConnected)return;
    checking=null;
    if(document.activeElement!==focused){
      status.textContent="적용할 적요를 다시 선택하세요.";
      return;
    }
    if(result.error){status.textContent=result.error;return;}
    const {rows}=result;
    db.finance.slipDescriptions=rows;
    const latest=number?descriptionAtNumber(String(number),matchingDescriptions(rows,kind,"")):
      rows.find(r=>r.template===row.template);
    if(descriptionChanged(row,latest)){
      draw();
      status.textContent="적요 목록이 변경되었습니다. "+status.textContent+" · 문구를 확인하고 다시 선택하세요.";
      search.focus();
      return;
    }
    modal.close();
    choose(row.body);
  }
  function draw(){
    checking=null;
    if(reloading)return;
    if(currentFilter)currentFilter.textContent=usingMemo()?"전체 보기":"현재 적요로 찾기";
    const descriptions=db.finance.slipDescriptions||[];
    const active=numbered?matchingDescriptions(descriptions,kind,""):null;
    const rows=matchingDescriptions(descriptions,kind,search.value,all.checked,active,scope.value);
    const numbers=active&&new Map(active.map((row,i)=>[row,i+1]));
    status.textContent=rows.length?"검색 "+rows.length+"건":"일치하는 적요가 없습니다.";
    if(choose&&all.checked&&rows.some(row=>row.retired))
      status.textContent+=" · 선택 가능 "+rows.filter(row=>!row.retired).length+"건";
    list.replaceChildren();
    for(const row of rows){
      const line=document.createElement("div"),use=document.createElement("button");
      use.type="button";
      use.disabled=choose?row.retired:!write;
      const prefix=row.retired?"[사용 중지] ":numbers?numbers.get(row)+". ":"";
      use.innerHTML=`<strong>${prefix}${esc(row.name)}</strong><span>${esc(row.body)}</span>`;
      if(row.keywords)use.querySelector("span").insertAdjacentHTML("beforeend",
        `<small data-internal-note> · 검색어 ${esc(row.keywords)}</small>`);
      use.onclick=()=>{
        if(!choose)return openEditor(row);
        if(!row.retired)chooseDescription(row,numbers?.get(row),use);
      };
      line.append(use);
      if(choose&&write){
        const change=document.createElement("button");
        change.type="button";
        change.textContent="수정";
        change.setAttribute("aria-label",row.name+" 수정");
        change.onclick=()=>openEditor(row);
        line.append(change);
      }
      list.append(line);
    }
    list.scrollTop=0;
  }
  function back(){
    edit.hidden=true;
    library.hidden=false;
    modal.querySelector("h2").textContent=title;
    draw();
    search.focus();
  }
  edit.onsubmit=async e=>{
    e.preventDefault();
    if(!write||busy||edit.hidden||save.disabled)return;
    let conflict=false;
    const data={op:"slip_description",request,actor:db.actor,kind,name:f.titleText.value.trim(),
      body:f.body.value.trim(),keywords:f.keywords.value.trim(),revision:current?.revision||0,retired:f.retired.checked};
    if(current)data.template=current.template;
    validateDescription();
    if(!edit.reportValidity())return;
    busy=true;
    for(const el of f)el.disabled=true;
    try{
      const result=await api(data);
      db.finance.slipDescriptions=result.slipDescriptions;
      scope.value="all";
      search.placeholder=defaultHint;
      search.value=data.name;
      all.checked=data.retired;
      back();
      status.textContent=data.retired?"사용 중지 완료":choose?"저장 완료 · 적용할 적요를 선택하세요.":"적요 저장 완료";
    }catch(err){
      error.textContent=err.message;
      if(current&&err.message?.includes("다른 사용자가 적요를 변경")){
        error.textContent="다른 사용자가 적요를 변경했습니다. 입력은 유지됩니다. 저장본 확인(F5)을 눌러 주세요.";
        saved.hidden=useSaved.hidden=true;
        conflict=true;
      }
    }finally{
      for(const el of f)el.disabled=false;
      busy=false;
      if(conflict){
        save.disabled=true;
        compare.focus();
      }
    }
  };
  search.value=initial;
  bindSearchInput(search,draw);
  all.onchange=draw;
  if(!choose)library.querySelector("select:not([data-description-field])").onchange=e=>{kind=e.target.value;search.value="";draw();};
  search.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229)return;
    const targets=list.querySelectorAll("div>button:first-child:not(:disabled)");
    if(choose&&e.key==="Escape"&&plainEntryKey(e)){e.preventDefault();modal.close();return;}
    if(e.key==="ArrowUp"&&plainEntryKey(e,true)){
      e.preventDefault();
      targets[targets.length-1]?.focus();
      return;
    }
    if(e.key==="ArrowDown"&&plainEntryKey(e,true)){e.preventDefault();targets[0]?.focus();}
    if(e.key==="Enter"&&(choose||write)){
      const activate=plainEntryKey(e);
      e.preventDefault();
      if(!activate)return;
      if(choose&&targets.length===1)targets[0].click();
      else targets[0]?.focus();
    }
  };
  library.onkeydown=e=>{
    if(e.key==="F5"&&plainEntryKey(e,true)){
      e.preventDefault();
      e.stopPropagation();
      if(!e.repeat)reloadDescriptions();
      return;
    }
    if(!plainEntryKey(e,true)||!(e.key==="F12"||e.key==="/"&&e.target!==search))return;
    e.preventDefault();
    e.stopPropagation();
    if(!e.repeat){search.focus();search.select();}
  };
  list.onkeydown=e=>{
    if(e.key==="Enter"&&!plainEntryKey(e)){e.preventDefault();return;}
    if(!plainEntryKey(e,true))return;
    if(!["ArrowUp","ArrowDown","Home","End","PageUp","PageDown"].includes(e.key))return;
    const column=e.target.matches("button:nth-child(2)")?"nth-child(2)":"first-child";
    const targets=Array.from(list.querySelectorAll("div>button:"+column+":not(:disabled)"));
    const index=targets.indexOf(e.target);
    if(index<0)return;
    e.preventDefault();
    if(e.key==="PageUp"||e.key==="PageDown"){
      const step=Math.max(1,Math.floor(list.clientHeight/Math.max(1,e.target.parentElement.offsetHeight)));
      targets[Math.max(0,Math.min(targets.length-1,index+(e.key==="PageUp"?-step:step)))].focus();
    }else if(e.key==="Home")targets[0].focus();
    else if(e.key==="End")targets[targets.length-1].focus();
    else if(index===0&&e.key==="ArrowUp")search.focus();
    else targets[index+(e.key==="ArrowUp"?-1:1)]?.focus();
  };
  if(add)add.onclick=()=>openEditor(null);
  library.querySelector("[data-close]").onclick=()=>modal.close();
  edit.querySelector("[data-back]").onclick=back;
  modal.oncancel=e=>{
    if(busy||!edit.hidden)e.preventDefault();
    if(!busy&&!edit.hidden)back();
  };
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  draw();
  modal.showModal();
  search.focus();
}

// Only an empty memo or a suggestion still owned by this row may follow a new SKU.
export function itemDescription(value,automatic,locked,name){
  if(locked||value?.trim()&&value!==automatic)return null;
  const next=(name||"").trim();
  return next.startsWith("?")||next.length>160?"":next;
}

export function memoNeedsItemReview(row,product){
  const basis=row.itemMemoBasis;
  return !!basis&&basis.body===row.memo&&previousItemMemo(row.memo,basis.name,product?.name);
}

export function previousItemMemo(value,oldName,newName){
  const old=oldName?.trim(),current=newName?.trim(),text=value.trimStart();
  return !!(old&&current&&old!==current&&text.startsWith(old)&&!text.startsWith(current));
}

export function descriptionSearchTerm(value,useValue,locked,suggested,query=value.startsWith("?")){
  if(query)return value.slice(1).trim();
  if(!useValue||!locked&&suggested)return "";
  return value.trim();
}

function syncDescriptionLock(lock,memo,searching){
  lock.textContent=memo.readOnly?"해제":"고정";
  lock.setAttribute("aria-label",memo.readOnly?"적요 고정 해제":"적요 고정");
  lock.setAttribute("aria-pressed",String(memo.readOnly));
  lock.disabled=!memo.value.trim()||searching;
}

// Only a newly typed F9 number can expand. Once the field loses focus, a
// late response must not reapply the choice, even if the same digits return.
const memoExpansions=new WeakMap();
function bindDescription(form,db,api,terms,reviewSide){
  const {memo,sku,costType}=form.elements,lock=$("lockDescription"),find=$("findDescription");
  const preview=form.querySelector("#memoNumber");
  let choice=null,pending=null;
  let review,itemReview;
  function trackDescription(kind,number="",fromLock=false){
    if(!["income","expense","sale","purchase"].includes(kind))return;
    terms.descriptionBasis={kind,number,body:memo.value,fromLock};
  }
  function clearNumber(){
    choice=null;
    memoExpansions.delete(memo);
    if(preview)preview.hidden=true;
  }
  function previewNumber(){
    clearNumber();
    // A new edit can be checked without waiting for a superseded request.
    pending=null;
    preview?.removeAttribute("aria-busy");
    if(!preview||memo.readOnly||!/^\d+$/.test(memo.value.trim()))return;
    const kind=form.elements.kind.value;
    const rows=matchingDescriptions(db.finance.slipDescriptions||[],kind,"");
    const hit=descriptionAtNumber(memo.value,rows);
    if(!hit)return;
    const alternatives=matchingDescriptions(rows,kind,memo.value.trim(),false,rows).length-1;
    const label=`${Number(memo.value)}번 · ${hit.body} 적용 (Enter) · 숫자 유지 (Tab)`+
      (alternatives?` · 다른 검색 결과 ${alternatives}건 (F12)`:"");
    choice={kind,value:memo.value,hit,alternatives,label};
    memoExpansions.set(memo,applyNumber);
    preview.textContent=label;
    preview.hidden=false;
  }
  async function applyNumber(){
    const picked=choice;
    const current=()=>picked&&choice===picked&&memo.isConnected&&form.closest("dialog[open]")&&
      !memo.readOnly&&!memo.disabled&&memo.value===picked.value&&form.elements.kind.value===picked.kind&&
      !$("moneySubmit").disabled&&!document.querySelector("dialog[open]:not(#moneyDialog)");
    if(!current()||pending)return false;
    pending=picked;
    preview.setAttribute("aria-busy","true");
    preview.textContent="적요 확인 중…";
    const {rows,error}=await checkDescriptions(db,api);
    if(pending!==picked)return false;
    pending=null;
    preview.removeAttribute("aria-busy");
    if(!current()){
      if(choice===picked)preview.textContent=picked.label;
      return false;
    }
    if(error){preview.textContent=error+" "+picked.label;return false;}
    const latest=descriptionAtNumber(picked.value,matchingDescriptions(rows,picked.kind,""));
    db.finance.slipDescriptions=rows;
    if(descriptionChanged(picked.hit,latest)){
      previewNumber();
      if(latest)preview.textContent="적요가 변경되었습니다. ‘"+latest.name+"’ 확인 후 다시 선택하세요. "+preview.textContent;
      else{
        choice={kind:picked.kind,value:picked.value};
        preview.hidden=false;
        preview.textContent="해당 번호의 적요가 없습니다. 적요 찾기 (F12) · 숫자 유지 (Tab)";
        memoExpansions.set(memo,()=>{lookup(false);return false;});
      }
      return false;
    }
    memo.value=picked.hit.body;
    trackDescription(picked.kind,Number(picked.value)+"번 ");
    clearNumber();
    remember();
    form.oninput();
    return true;
  }
  if(preview){
    memo.setAttribute("aria-describedby",preview.id);
    preview.onpointerdown=e=>e.preventDefault();
    preview.onclick=()=>{memo.focus();memoExpansions.get(memo)?.();};
    preview.onblur=e=>{if(e.relatedTarget!==memo)clearNumber();};
  }
  let previous=memo.value,previousAuto="";
  // A return can inherit a literal question mark from the original voucher.
  // Only a user edit turns that text into a query. Escape restores the literal.
  const inherited=["sale_return","purchase_return"].includes(form.elements.kind.value)?memo.value:null;
  let edited=false;
  const searching=()=>memo.value.startsWith("?")&&(edited||memo.value!==inherited);
  function remember(){
    previous=memo.value;
    previousAuto=memo.dataset.autoMemo||"";
  }
  function restore(){
    memo.value=previous;
    edited=false;
    memo.dataset.autoMemo=previousAuto;
    form.oninput();
  }
  const sync=()=>{
    if(choice&&(memo.readOnly||memo.value!==choice.value||form.elements.kind.value!==choice.kind))clearNumber();
    if(terms.descriptionBasis&&!searching()&&memo.value!==terms.descriptionBasis.body)terms.descriptionBasis=null;
    const applied=terms.descriptionBasis;
    if(applied&&!searching()&&applied.kind!==form.elements.kind.value){
      if(!review){
        review=document.createElement("small");
        review.className="baljuWarning";
        review.dataset.descriptionReview="";
        review.setAttribute("role","status");
        memo.closest(".memoEntry").after(review);
      }
      const message=kinds[applied.kind]+(applied.fromLock?"에서 고정한 ":"에서 선택한 "+applied.number)+
        "적요를 유지했습니다. F12로 현재 구분의 적요를 확인하세요."+
        (memo.readOnly?" 변경하려면 고정을 해제하세요.":"");
      if(review.textContent!==message)review.textContent=message;
      review.hidden=false;
    }else if(review)review.hidden=true;
    if(costType&&sku&&memo.dataset.lastSku!==sku.value){
      clearNumber();
      const last=memo.dataset.lastSku;
      if(last&&!terms.itemMemoBasis){
        const old=db.finance.products.find(p=>p.id===last)?.name;
        if(old&&memo.value.trimStart().startsWith(old))terms.itemMemoBasis={name:old,body:memo.value};
      }
      memo.dataset.lastSku=sku.value;
      const name=sku.value&&db.finance.products.find(p=>p.id===sku.value)?.name;
      const suggestion=itemDescription(memo.value,memo.dataset.autoMemo,memo.readOnly,name);
      memo.dataset.autoMemo=suggestion||"";
      if(suggestion!==null)memo.value=suggestion;
      if(!searching())remember();
    }
    if(terms.itemMemoBasis&&!searching()&&memo.value!==terms.itemMemoBasis.body)terms.itemMemoBasis=null;
    if(terms.itemMemoBasis&&sku?.value&&!searching()&&
        previousItemMemo(memo.value,terms.itemMemoBasis.name,db.finance.products.find(p=>p.id===sku.value)?.name)){
      if(!itemReview){
        itemReview=document.createElement("small");
        itemReview.className="baljuWarning";
        itemReview.dataset.itemMemoReview="";
        itemReview.setAttribute("role","status");
        memo.closest(".memoEntry").after(itemReview);
      }
      itemReview.hidden=false;
      const message="적요에 이전 품목명 ‘"+terms.itemMemoBasis.name+"’이 남아 있습니다."+
        (memo.readOnly?" 변경하려면 고정을 해제하세요.":" 현재 품목과 맞는지 확인하세요.");
      if(itemReview.textContent!==message)itemReview.textContent=message;
    }else if(itemReview)itemReview.hidden=true;
    memo.setCustomValidity(searching()?"적요를 선택하거나 검색을 취소하세요.":
      memo.required&&memo.value&&!memo.value.trim()?"공백을 제외한 적요를 입력하세요.":"");
    syncDescriptionLock(lock,memo,searching());
    find.title=memo.readOnly?"고정한 적요를 유지하고 조회 (F12)":"적요 찾기 (F12)";
  };
  function lookup(useValue){
    // A book or item picker can win the focus change before the deferred blur.
    // Leave the query intact until the description dialog can actually open.
    if(!memo.isConnected||!form.closest("dialog[open]")||$("moneySubmit").disabled||
        document.querySelector("dialog[open]:not(#moneyDialog)"))return;
    const kind=form.elements.kind.value;
    const term=choice?.alternatives?choice.value.trim():
      descriptionSearchTerm(memo.value,useValue,memo.readOnly,choice||memo.dataset.autoMemo,searching());
    if(searching())restore();
    memo.focus();
    descriptionBook(db,api,kind,body=>{
      if(!memo.isConnected||memo.readOnly||form.elements.kind.value!==kind)return;
      memo.value=body;
      trackDescription(kind);
      memo.dataset.autoMemo="";
      remember();
      form.oninput();
      memo.focus();
    },term,!!preview,memo.readOnly,memo.value.trim());
  }
  memo.setAttribute("aria-keyshortcuts","F12 Alt+L");
  memo.placeholder=preview?"번호 + Enter · ?검색어 · F12":"?검색어 또는 F12";
  memo.onfocus=()=>{if(!searching())remember();};
  memo.oninput=()=>{
    edited=true;
    memo.dataset.autoMemo="";
    // A replacement search may start without the memo ever losing focus.
    if(!searching())remember();
    previewNumber();
  };
  memo.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229)return;
    // Esc cancels a pending description search. Shift+Esc belongs to the voucher.
    if(e.key==="Escape"&&e.shiftKey&&!e.ctrlKey&&!e.altKey&&!e.metaKey)return;
    const toggle=e.altKey&&e.code==="KeyL"&&!e.ctrlKey&&!e.shiftKey&&!e.metaKey;
    if(!toggle&&!(e.key==="F12"&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&!e.metaKey)&&
       !(searching()&&["Enter","Tab","Escape"].includes(e.key)))return;
    e.preventDefault();
    e.stopPropagation();
    if(e.repeat)return;
    if(toggle)lock.click();
    else if(e.key==="Escape")restore();
    else lookup(true);
  };
  memo.onblur=e=>{
    if(!preview||e.relatedTarget!==preview)clearNumber();
    if(!searching()||e.relatedTarget===find||e.relatedTarget===$("moneyClose"))return;
    setTimeout(()=>{if(searching())lookup(true);},0);
  };
  memo.oninvalid=e=>{
    if(!searching())return;
    e.preventDefault();
    lookup(true);
  };
  // Keep the numeric preview until a tap on 찾기 has opened the same results as F12.
  find.onpointerdown=e=>{if(choice?.alternatives)e.preventDefault();};
  find.onclick=()=>lookup(false);
  lock.onclick=()=>{
    if(!memo.value.trim()||searching())return;
    memo.readOnly=!memo.readOnly;
    if(reviewSide&&memo.readOnly&&!terms.descriptionBasis&&!memo.dataset.autoMemo)
      trackDescription(form.elements.kind.value,"",true);
    form.oninput();
    memo.focus();
  };
  return sync;
}

export async function checkCategories(db,api,viewOnly=false){
  try{
    const fresh=await api();
    const error=sharedListAccessError(db,fresh,viewOnly);
    if(error)return {error};
    const rows=fresh.finance?.slipCategories;
    if(categoryRevisionPlan(db.finance.slipCategories||[],[],rows))return {rows};
  }catch{}
  return {error:"거래범주를 확인하지 못했습니다. 다시 시도하세요."};
}

// Retain the same request ID after an uncertain response. Only the user may retry.
export async function saveCategory(api,data){
  try{
    const result=await api(data);
    if(result?.duplicate===true)return "이미 저장된 거래범주입니다. 최신 목록을 확인하세요.";
    if(result?.saved===true)return "거래범주 저장 완료";
  }catch(error){
    if(!(error instanceof SyntaxError||error instanceof TypeError))throw error;
  }
  throw new Error("거래범주 저장 결과를 확인하지 못했습니다. 입력을 유지했습니다. 내용을 바꾸지 않고 저장을 다시 누르거나 목록에서 다시 조회하세요.");
}

function categoryRegister(db,api,refresh){
  if(document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog"),write=db.permissions.includes("erp_finance_write");
  modal.id="slipCategories";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-label","거래범주");
  modal.innerHTML=`<h2>거래범주</h2>
    <div class="pickerFields"><select aria-label="적요구분"><option value="memo">적요범주</option>
    <option value="budget">예산범주</option></select><input type="search" aria-label="범주 검색" aria-keyshortcuts="F12 Enter ArrowDown ArrowUp" placeholder="범주명 · 비고 검색" title="Enter 또는 ↓ 목록 이동 · ↑ 마지막 항목 · F12 검색어로 복귀"></div>
    <p role="status"></p><div class="pickerList"></div>
    <div class="buttons"><button type="button" data-close>닫기</button>
    <button type="button" data-reload-categories aria-keyshortcuts="F5">다시 조회 (F5)</button>
    ${write?'<button type="button" data-add class="primary">범주 추가</button>':""}</div>
    <form hidden><label>적요구분<select name="kind"><option value="memo">적요범주</option>
      <option value="budget">예산범주</option></select></label>
    <label>범주명<input name="name" required maxlength="40"></label>
    <label>범주비고<input name="note" maxlength="160"></label>
    <label data-retire><input type="checkbox" name="retired">사용 중지</label>
    <small>변경 전 전표에는 등록 당시 범주명이 유지됩니다.</small>
    <div role="alert" tabindex="-1"></div>
    <small data-saved-category data-internal-note aria-live="polite" style="overflow-wrap:anywhere" hidden></small>
    <div class="buttons">
    <button type="button" data-compare-category aria-keyshortcuts="F5">저장본 확인 (F5)</button>
    <button type="button" data-use-saved hidden>저장본 불러오기</button>
    <button type="button" data-back>취소</button>
    <button type="submit" class="primary">저장</button></div></form>`;
  const filter=modal.querySelector(".pickerFields"),type=filter.querySelector("select"),query=filter.querySelector("input");
  const list=modal.querySelector(".pickerList"),status=modal.querySelector("[role=status]");
  const buttons=modal.querySelector(".buttons"),form=modal.querySelector("form"),f=form.elements;
  const error=form.querySelector("[role=alert]"),back=form.querySelector("[data-back]");
  const reload=buttons.querySelector("[data-reload-categories]"),add=buttons.querySelector("[data-add]");
  const save=form.querySelector("[type=submit]"),compare=form.querySelector("[data-compare-category]");
  const saved=form.querySelector("[data-saved-category]"),restore=form.querySelector("[data-use-saved]");
  let selected,request,saving=false,reloading=false,suggested=false;
  function draw(){
    const matches=ledgerMatcher(query.value,"contains");
    const rows=(db.finance.slipCategories||[]).filter(r=>r.kind===type.value&&matches([r.name,r.note]));
    status.textContent=categoryKind(type.value)+" "+rows.length+"건 · 사용 중인 범주만 전표에서 선택할 수 있습니다.";
    list.replaceChildren();
    for(const row of rows){
      const line=document.createElement("button");
      line.type="button";
      line.innerHTML=`<span><strong>${esc(row.name)}</strong><small>${esc(row.note)}</small></span>
        <span>${row.retired?"사용 중지":"사용 중"}${write?" · 수정":""}</span>`;
      line.disabled=!write;
      if(write)line.onclick=()=>edit(row);
      list.append(line);
    }
  }
  reload.onclick=async()=>{
    if(!modal.open||!form.hidden||reloading)return;
    reloading=true;
    reload.setAttribute("aria-disabled","true");
    if(list.contains(document.activeElement))query.focus();
    if(add)add.disabled=true;
    list.inert=true;
    status.textContent="거래범주 조회 중…";
    const result=await checkCategories(db,api,true);
    if(!modal.open||!modal.isConnected)return;
    reloading=false;
    reload.removeAttribute("aria-disabled");
    if(add)add.disabled=false;
    list.inert=false;
    if(result.rows)db.finance.slipCategories=result.rows;
    draw();
    status.textContent=result.error?result.error+" 기존 목록을 유지했습니다.":"다시 조회 완료 · "+status.textContent;
    if(document.activeElement===reload)query.focus();
  };
  function edit(row){
    if(!write||reloading||saving)return;
    selected=row;
    request=requestKey();
    error.textContent="";
    save.disabled=false;
    compare.hidden=!row;
    compare.removeAttribute("aria-disabled");
    saved.hidden=restore.hidden=true;
    suggested=false;
    filter.hidden=list.hidden=status.hidden=buttons.hidden=true;
    form.hidden=false;
    f.kind.value=type.value;
    f.kind.disabled=!!row;
    f.name.value=row?.name||"";
    f.note.value=row?.note||"";
    f.retired.checked=!!row?.retired;
    f.retired.parentElement.hidden=!row;
    modal.querySelector("h2").textContent=categoryKind(type.value)+(row?" 수정":" 추가");
    f.name.focus();
  }
  compare.onclick=async()=>{
    if(!selected||saving||form.hidden||compare.hasAttribute("aria-disabled"))return;
    const editing=request,blocked=save.disabled;
    compare.setAttribute("aria-disabled","true");
    save.disabled=true;
    restore.hidden=true;
    saved.hidden=false;
    saved.textContent="저장된 거래범주 확인 중…";
    const result=await checkCategories(db,api);
    if(!modal.open||!modal.isConnected||form.hidden||request!==editing)return;
    compare.removeAttribute("aria-disabled");
    const row=result.rows?.find(c=>c.category===selected.category&&c.kind===selected.kind);
    if(!row){
      save.disabled=blocked;
      saved.textContent=result.error||"저장본을 찾을 수 없습니다. 다시 조회하세요.";
      return;
    }
    db.finance.slipCategories=result.rows;
    if(row.id===selected.id){
      save.disabled=blocked;
      saved.textContent=blocked?"최신 저장본이 아직 확인되지 않았습니다. 다시 조회하세요.":"편집을 시작한 뒤 저장본이 바뀌지 않았습니다.";
      return;
    }
    error.textContent="저장본이 변경되어 입력을 유지했습니다. 저장본을 불러온 뒤 수정하세요.";
    saved.innerHTML=`<b>저장본 · ${row.retired?"사용 중지":"사용 중"}</b><br>범주명　${esc(row.name)}<br>범주비고　${esc(row.note||"없음")}`;
    restore.hidden=false;
    restore.onclick=()=>{
      if(request!==editing||form.hidden||saving||restore.hidden)return;
      if(confirm("편집 중인 내용을 저장본으로 바꿀까요? 기존 전표는 그대로 유지됩니다."))edit(row);
    };
  };
  modal.onkeydown=e=>{
    if(e.key==="F5"&&plainEntryKey(e,true)){
      e.preventDefault();
      e.stopPropagation();
      if(!e.repeat){
        if(form.hidden)reload.click();
        else if(selected)compare.click();
      }
      return;
    }
    if(!form.hidden)return;
    if(e.key==="F12"&&plainEntryKey(e,true)){
      e.preventDefault();
      e.stopPropagation();
      if(!e.repeat){query.focus();query.select();}
      return;
    }
    if(!write||reloading||e.target!==query&&!list.contains(e.target))return;
    if(e.key==="Enter"&&e.repeat){e.preventDefault();return;}
    const rows=[...list.children];
    const next=privatePickerStep(e,rows.indexOf(e.target),rows.length);
    if(next===undefined)return;
    e.preventDefault();
    e.stopPropagation();
    (next===-1?query:rows[next]).focus();
  };
  f.kind.onchange=()=>modal.querySelector("h2").textContent=categoryKind(f.kind.value)+" 추가";
  f.name.onchange=()=>{
    if(f.note.value.trim())return;
    f.note.value=f.name.value.trim();
    suggested=!!f.note.value;
  };
  f.note.onfocus=()=>{
    if(suggested)f.note.select();
    suggested=false;
  };
  form.oninput=()=>{if(!save.disabled)error.textContent="";};
  back.onclick=()=>{
    if(saving)return;
    form.hidden=true;
    filter.hidden=list.hidden=status.hidden=buttons.hidden=false;
    modal.querySelector("h2").textContent="거래범주";
    draw();
    query.focus();
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if(saving||!write||form.hidden||save.disabled)return;
    const data={op:"slip_category",actor:db.actor,request,kind:f.kind.value,name:f.name.value.trim(),
      note:f.note.value.trim(),retired:f.retired.checked,revision:selected?.revision||0};
    if(selected)data.category=selected.category;
    if(!data.name){
      error.textContent="범주명을 입력하세요.";
      f.name.focus();
      return;
    }
    saving=true;
    for(const el of f)el.disabled=true;
    try{
      const message=await saveCategory(api,data);
      modal.close();
      await refresh(message);
    }catch(err){
      for(const el of f)el.disabled=false;
      f.kind.disabled=!!selected;
      error.textContent=err.message;
      if(selected&&err.message?.includes("다른 사용자가 범주를 수정")){
        save.disabled=true;
        saved.hidden=restore.hidden=true;
        error.textContent="다른 사용자가 범주를 수정했습니다. 입력은 유지됩니다. 저장본 확인(F5)을 눌러 주세요.";
        compare.focus();
      }else if(err.message?.includes("동일한 범주명")){
        f.name.focus();
        f.name.select();
      }else error.focus();
    }finally{saving=false;}
  };
  bindSearchInput(query,draw);
  type.onchange=draw;
  buttons.querySelector("[data-close]").onclick=()=>modal.close();
  if(add)add.onclick=()=>edit(null);
  modal.oncancel=e=>{if(!form.hidden){e.preventDefault();back.click();}};
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  draw();
  modal.showModal();
  query.focus();
}

export function labelLayout({paperW,paperH,cellW,cellH,left,top,font},envelope){
  const lengths=[paperW,paperH,cellW,cellH,left,top];
  if(lengths.some(n=>!Number.isFinite(n)||!Number.isInteger(n*10)||n<0||n>1000)||
      !Number.isInteger(font)||font<6||font>12||cellW<10||cellH<10)return null;
  // Use tenths of a millimetre to avoid losing a column at a decimal boundary.
  const cols=Math.floor((paperW*10-left*10)/(cellW*10));
  const rows=Math.floor((paperH*10-top*10)/(cellH*10));
  if(cols<1||rows<1)return null;
  return envelope?{cols:1,rows:1,size:1}:{cols,rows,size:cols*rows};
}

export function labelPages(start,copies,wide,partyCount=1,size=wide?15:14){
  if(!Number.isInteger(size)||size<1)return [];
  if(!Number.isInteger(start)||start<1||start>size||!Number.isInteger(copies)||copies<1||copies>100)return [];
  const count=copies*partyCount;
  if(!Number.isSafeInteger(partyCount)||partyCount<1||!Number.isSafeInteger(count))return [];
  const pages=[];
  for(let offset=0;offset<start-1+count;offset+=size){
    const skip=offset?0:start-1;
    pages.push({skip,count:Math.min(size-skip,start-1+count-offset-skip)});
  }
  return pages;
}

function labelMeasurements(fields){
  return Object.fromEntries([...fields.elements].map(el=>[el.name,el.valueAsNumber]));
}

function bindLabelPresets(form,fields,db,draw){
  const f=form.elements,menu=form.querySelector(".paperPresets");
  const key="erp.labelPaper.v1."+db.actor,canEdit=db.permissions.includes("erp_finance_write");
  const select=f.paperPreset,name=f.paperName,notice=menu.querySelector("[role=status]");
  const save=menu.querySelector("[data-save-paper]"),remove=menu.querySelector("[data-remove-paper]");
  let raw,items=[];
  function options(index=-1){
    select.replaceChildren(new Option("직접 입력",""));
    items.forEach(({name},i)=>select.add(new Option(name,String(i))));
    select.value=index<0?"":String(index);
    name.value=items[index]?.name||"";
    remove.disabled=!canEdit||index<0;
  }
  try{
    raw=localStorage.getItem(key);
    const stored=JSON.parse(raw??"[]");
    if(!Array.isArray(stored)||stored.some(item=>typeof item?.name!=="string"||
      !["custom","envelope"].includes(item.mode)||!labelLayout(item.paper,item.mode==="envelope")))throw new Error();
    items=stored;
  }catch{
    notice.textContent="이 브라우저의 규격을 읽을 수 없습니다. 직접 입력은 가능합니다.";
    save.disabled=remove.disabled=true;
    return;
  }
  options();
  name.disabled=save.disabled=!canEdit;
  select.onchange=()=>{
    notice.textContent="";
    const item=items[select.value];
    name.value=item?.name||"";
    remove.disabled=!canEdit||!item;
    if(!item)return;
    f.labelDirection.value=item.mode;
    for(const el of fields.elements)el.value=item.paper[el.name];
    draw();
  };
  name.onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing)e.preventDefault();};
  function change(deleting){
    if(!canEdit)return;
    const index=select.value===""?-1:Number(select.value);
    const next=items.slice(),old=items[index];
    if(deleting){
      if(!old||!confirm(old.name+" 규격을 이 브라우저에서 삭제할까요?"))return;
      next.splice(index,1);
    }else{
      const title=name.value.trim(),mode=f.labelDirection.value,paper=labelMeasurements(fields);
      if(!title){notice.textContent="라벨 종류를 입력하세요.";return;}
      if(items.some((item,i)=>i!==index&&item.name===title)){notice.textContent="이미 등록한 라벨 종류입니다.";return;}
      if(!labelLayout(paper,mode==="envelope")){notice.textContent="용지와 라벨 규격을 확인하세요.";return;}
      if(old&&!confirm(old.name+" 규격을 변경할까요?"))return;
      next[old?index:next.length]={name:title,mode,paper};
    }
    try{
      if(localStorage.getItem(key)!==raw){
        notice.textContent="다른 창에서 규격이 변경되었습니다. 보고서를 다시 여세요.";
        return;
      }
      const encoded=JSON.stringify(next);
      localStorage.setItem(key,encoded);
      raw=encoded;
      items=next;
      options(deleting?-1:old?index:items.length-1);
      notice.textContent=deleting?"규격을 삭제했습니다.":"이 브라우저에 저장했습니다.";
    }catch{notice.textContent="이 브라우저에 저장할 수 없습니다.";}
  }
  save.onclick=()=>change(false);
  remove.onclick=()=>change(true);
}

function balancePreview(db,records,cashView,view,api){
  if(document.querySelector("dialog[open]"))return;
  const modal=document.createElement("dialog");
  modal.id="tradePreview";
  modal.className="ioReport bookSummary";
  modal.setAttribute("aria-label",cashView?"입출금 장부 잔액":"거래처 현황 인쇄");
  const today=kstDate(),list=cashView?db.finance.books:db.parties;
  const choices=list.map(p=>[p.id,cashView?bookLabel(p):partyLabel(p)]);
  modal.innerHTML=`<form class="buttons">
    <label>보고서<select name="mode">${cashView?'<option value="cash">입출금 장부 잔액</option>':
      '<option value="party">거래처 미수·미지급</option><option value="directory">거래처 명단</option><option value="labels">거래처 라벨인쇄</option>'}</select></label>
    <label>조회 대상<select name="scope"><option value="">${cashView?"전체 장부":"전체 거래처"}</option>${opts(choices,view.scope)}</select></label>
    <label>기준일<input name="day" type="date" required max="${today}" value="${view.to&&view.to<today?esc(view.to):today}"></label>
    ${cashView?"":'<label>구분<select name="side"><option value="">전체 구분</option><option value="purchase">매입처</option><option value="sale">매출처</option><option value="legacy">기존·미분류</option></select></label>'}
    <label>잔액 표시<select name="filter"><option value="all">전체 표시</option><option value="nonzero">잔액 있는 장부만</option></select></label>
    <label>${cashView?"장부명 · 장부번호":"거래처명 · 코드"}<input name="query" type="search" autocomplete="off" placeholder="검색" maxlength="100"></label>
    <label>정렬<select name="order"><option value="">기본 순서</option><option value="asc">이름 오름차순</option><option value="desc">이름 내림차순</option></select></label>
    ${cashView?"":`<label hidden>용지 · 인쇄방향<select name="labelDirection"><option value="portrait">A4 세로 · 2열 7행</option><option value="landscape">A4 가로 · 3열 5행</option>
        <option value="custom">라벨 규격 직접 설정</option><option value="envelope">봉투인쇄 · 한 장에 한 개</option></select></label>
      <label hidden>시작라벨<input name="startLabel" type="number" min="1" value="1" required></label>
      <label hidden>거래처당 인쇄매수<input name="copies" type="number" min="1" max="100" value="1" required></label>
      <fieldset hidden disabled class="paperFields"><legend>용지와 라벨 규격 (mm)</legend>
        ${[["paperW","용지 가로",210],["paperH","용지 세로",297],["cellW","라벨 가로",95],["cellH","라벨 세로",39],
          ["left","좌측 여백",10],["top","상부 여백",10]].map(([key,label,value])=>
          `<label>${label}<input name="${key}" type="number" min="${key==="left"||key==="top"?0:10}" max="1000" step="0.1" value="${value}" required></label>`).join("")}
        <label>글자 (pt)<input type="number" name="font" value="9" min="6" max="12" required></label>
      </fieldset>
      <details hidden class="paperPresets"><summary>내 라벨 규격 · 이 브라우저</summary>
        <div><label>등록 규격<select name="paperPreset"></select></label>
          <label>라벨 종류<input name="paperName" maxlength="40" autocomplete="off" placeholder="규격 이름"></label>
          <button type="button" data-save-paper>규격 저장</button><button type="button" data-remove-paper>삭제</button></div>
        <small role="status"></small></details>
      <label hidden>명단 연락처<select name="directoryTel" disabled><option value="">표시 안 함</option><option value="yes">전화·팩스번호 출력</option></select></label>
      <button hidden type="button" data-print-addresses></button>
      <button hidden type="button" data-directory>명단으로 돌아가기</button>`}
    <label>잔액표 추가 항목<select name="balanceExtra"><option value="">표시 안 함</option>
      <option value="yes">${cashView?"장부 담당자":"거래처 전화번호"} 출력</option></select></label>
    <div><button type="button" data-close>닫기</button><button class="primary" type="submit">인쇄</button></div>
  </form><section></section>`;
  document.body.append(modal);
  const form=modal.querySelector("form"),f=form.elements,body=modal.querySelector("section");
  const print=form.querySelector("[type=submit]");
  const launch=form.querySelector("[data-print-addresses]"),back=form.querySelector("[data-directory]");
  const paperFields=form.querySelector(".paperFields"),paperStyle=document.createElement("style");
  if(!cashView)modal.append(paperStyle);
  let directoryRows=[],batch=null,selection=null,addresses=null;
  let reportTargets=[],extraRequest=null;
  function resetExtras(){
    extraRequest=null;
    f.balanceExtra.value="";
    if(!cashView)f.directoryTel.value="";
  }
  async function loadReportExtras(){
    const targets=new Map(reportTargets.map(p=>[p.id,p.code]));
    const request=extraRequest={targets,mode:f.mode.value};
    const active=()=>modal.open&&extraRequest===request;
    if(cashView){
      request.contacts=new Map(list.filter(b=>targets.has(b.id)).map(b=>[b.id,b.profile?.manager]));
      return draw();
    }
    draw();
    try{
      const contacts=request.mode==="directory"?await ledgerPrintPhones(targets,db.actor,api,active):
        await ledgerPrintFields(targets,db.actor,api,active,"ledger_phones",["phone"],entry=>entry.phone);
      if(!active())return;
      request.contacts=contacts;
    }catch{
      if(!active())return;
      request.failed=true;
    }
    draw();
  }
  const picks=printBookPicker(form,new Map(choices),draw,true,cashView);
  if(picks)form.insertBefore(picks.menu,print.parentElement);
  if(!cashView){
    bindLabelPresets(form,paperFields,db,draw);
    launch.onclick=()=>{
      if(!directoryRows.length||f.mode.value!=="directory")return;
      batch=directoryRows;
      f.mode.value="labels";
      draw();
      back.focus();
    };
    back.onclick=()=>{
      f.mode.value="directory";
      draw();
      launch.focus();
    };
  }
  async function loadAddresses(parties){
    selection=parties;
    addresses=null;
    const current=()=>modal.open&&selection===parties;
    body.textContent="등록 주소 조회 중";
    try{
      const targets=new Map(parties.map(p=>[p.id,p.code]));
      const result=await ledgerPrintAddresses(targets,db.actor,api,current);
      if(!current())return;
      addresses=result;
    }catch{
      if(!current())return;
      body.textContent=batch?"주소 조회 실패 · 명단으로 돌아가 다시 시도하세요.":"주소 조회 실패 · 거래처를 다시 선택하세요.";
      return;
    }
    draw();
  }
  function labels(wide,custom,envelope){
    let layout=null,paper=null;
    if(custom){
      paper=labelMeasurements(paperFields);
      layout=labelLayout(paper,envelope);
      f.startLabel.max=String(layout?.size||1);
    }
    if(!selection){
      if(batch)return loadAddresses(batch);
      const party=list.find(p=>p.id===f.scope.value);
      if(party)return loadAddresses([party]);
      body.textContent="조회 대상에서 거래처 한 곳을 선택하세요. 여러 곳은 거래처 명단에서 검색 후 라벨을 선택하세요.";
      return;
    }
    if(!addresses)return;
    const missing=selection.filter(p=>!addresses.get(p.id).address.trim());
    if(missing.length){
      body.textContent="거래처 등록정보에 주소가 없습니다. "+missing.map(partyLabel).join(", ");
      return;
    }
    if(custom&&!layout){
      body.textContent="용지와 라벨은 10~1,000mm, 여백은 0mm 이상, 글자는 6~12pt로 입력하세요. 여백과 라벨을 더한 크기가 용지 안에 들어가야 합니다.";
      return;
    }
    const copies=f.copies.valueAsNumber;
    const pages=labelPages(envelope?1:f.startLabel.valueAsNumber,copies,wide,selection.length,layout?.size);
    if(!pages.length){
      body.textContent=`시작라벨은 1~${f.startLabel.max}, 인쇄매수는 1~100 사이의 정수로 입력하세요.`;
      return;
    }
    const labels=selection.map(party=>{
      const {postal,address}=addresses.get(party.id);
      const compact=address.length+party.name.length>105;
      return `<div class="addressLabel${compact?" compact":""}"><span>${esc(postal)}</span>
        <span>${esc(address)}</span><strong>${esc(party.name)} 귀중</strong></div>`;
    });
    let index=0;
    const target=batch?`명단 ${selection.length}곳`:esc(selection[0].code);
    const info=custom?`${paper.paperW} × ${paper.paperH}mm · ${layout.cols}열 ${layout.rows}행`:"A4";
    if(custom){
      const {paperW,paperH,cellW,cellH,top,left,font}=paper;
      paperStyle.textContent=`@page ledgerLabel{size:${paperW}mm ${paperH}mm;margin:0}
        #tradePreview.customPaper{--columns:${layout.cols};--cell-w:${cellW}mm;--cell-h:${cellH}mm;
          --top-mm:${top}mm;--left-mm:${left}mm;--label-font:${font}pt}`;
      const measure=document.createElement("div");
      measure.className="labelMeasure";
      measure.innerHTML=labels.join("");
      modal.append(measure);
      const overflow=[...measure.children].findIndex(el=>el.scrollHeight>el.clientHeight||el.scrollWidth>el.clientWidth);
      measure.remove();
      if(overflow!==-1){
        body.textContent=partyLabel(selection[overflow])+"의 주소가 라벨에 맞지 않습니다. 라벨을 키우거나 글자를 줄이세요.";
        return;
      }
    }
    body.innerHTML=`<p>${target} · 라벨 ${selection.length*copies}개 · ${pages.length}장　${info} · 인쇄 전 용지와 여백을 확인하세요.</p>`+
      pages.map(({skip,count})=>{
        const content=Array.from({length:count},()=>labels[Math.floor(index++/copies)]).join("");
        return `<div class="labelSheet">${'<div aria-hidden="true"></div>'.repeat(skip)}${content}</div>`;
      }).join("");
    print.disabled=false;
  }
  function draw(){
    const directory=f.mode.value==="directory";
    const labelMode=f.mode.value==="labels",wide=labelMode&&f.labelDirection.value==="landscape";
    if(extraRequest&&extraRequest.mode!==f.mode.value)resetExtras();
    f.balanceExtra.parentElement.hidden=f.balanceExtra.disabled=directory||labelMode;
    if(!cashView)f.directoryTel.parentElement.hidden=f.directoryTel.disabled=!directory;
    if(picks)picks.menu.hidden=labelMode||!!f.scope.value;
    const envelope=labelMode&&f.labelDirection.value==="envelope";
    const custom=envelope||labelMode&&f.labelDirection.value==="custom";
    modal.classList.toggle("customPaper",custom);
    paperStyle.textContent="";
    modal.classList.toggle("addressPrint",labelMode);
    modal.classList.toggle("landscape",wide);
    if(!labelMode)batch=null;
    if(!cashView){
      launch.hidden=!directory;
      back.hidden=!batch;
      f.scope.parentElement.hidden=f.scope.disabled=!!batch;
      for(const input of [f.day,f.side,f.filter,f.query,f.order])input.parentElement.hidden=input.disabled=labelMode;
      for(const input of [f.labelDirection,f.startLabel,f.copies])input.parentElement.hidden=input.disabled=!labelMode;
      paperFields.hidden=paperFields.disabled=!custom;
      form.querySelector(".paperPresets").hidden=!custom;
      f.startLabel.parentElement.hidden=f.startLabel.disabled=!labelMode||envelope;
      f.startLabel.max=wide?"15":"14";
    }
    f.day.disabled=f.filter.disabled=directory||labelMode;
    print.disabled=true;
    if(!labelMode||(!batch&&selection?.[0].id!==f.scope.value)){selection=null;addresses=null;}
    if(labelMode)return labels(wide,custom,envelope);
    if(!directory&&!f.day.validity.valid){
      reportTargets=[];
      resetExtras();
      f.balanceExtra.disabled=true;
      body.textContent="오늘까지의 기준일을 선택하세요.";return;
    }
    const {columns,rows,totals,rowTargets,directoryParties}=bookReportRows({books:db.finance.books,parties:db.parties,records},{
      mode:f.mode.value,scope:f.scope.value,day:f.day.value,side:f.side?.value,nonzero:f.filter.value==="nonzero",
      query:f.query.value,order:f.order.value,selected:picks?.selected
    });
    directoryRows=directoryParties;
    if(directory){
      launch.disabled=!directoryRows.length;
      launch.textContent=`명단 ${directoryRows.length}곳 주소 라벨`;
      f.directoryTel.disabled=!directoryRows.length;
    }else f.balanceExtra.disabled=!rows.length;
    reportTargets=rowTargets;
    if(extraRequest&&(extraRequest.targets.size!==rowTargets.length||
        rowTargets.some(p=>extraRequest.targets.get(p.id)!==p.code)))resetExtras();
    if(extraRequest){
      const {contacts,failed}=extraRequest;
      if(!contacts){
        launch.disabled=true;
        body.textContent=failed?"연락처를 확인하지 못했습니다. 표시 안 함을 선택하거나 다시 조회하세요.":"선택한 거래처 연락처 조회 중";
        return;
      }
      const pos=columns.length-totals.length;
      columns.splice(pos,0,directory?"전화·팩스번호":cashView?"담당자":"전화번호");
      rows.forEach((row,i)=>row.splice(pos,0,contacts.get(rowTargets[i].id)||"—"));
    }
    const note=directory?"현재 등록된 거래처":f.day.value+"까지 확정된 전체 거래 기준 · 원 · 전표 검색 조건 제외"+
      (cashView?" · 개설 전 장부 제외":"");
    const conditions=[f.scope.value&&"개별 조회",f.side?.value&&f.side.selectedOptions[0].text,
      !f.scope.value&&picks&&picks.selected.size<choices.length&&"선택 인쇄",
      !directory&&f.filter.value==="nonzero"&&"잔액 있는 장부만",f.query.value.trim()&&"장부 검색 적용",
      f.order.value&&f.order.selectedOptions[0].text].filter(Boolean);
    body.innerHTML=`<h2>${esc(f.mode.selectedOptions[0].text)}</h2><p>소일브릿지　·　${esc([note,...conditions].join(" · "))}　·　${rows.length}건</p>`;
    if(!rows.length){body.insertAdjacentHTML("beforeend","<p>조건에 맞는 자료가 없습니다.</p>");return;}
    const sum=totals.length?'<tbody class="ioFoot">'+reportRow(["합계",...Array(columns.length-totals.length-1).fill(""),...totals],columns)+"</tbody>":"";
    body.insertAdjacentHTML("beforeend",`<div><table><thead><tr>${columns.map(h=>"<th>"+esc(h)+"</th>").join("")}</tr></thead>
      <tbody>${rows.map(row=>reportRow(row,columns)).join("")}</tbody>${sum}</table></div>`);
    print.disabled=false;
  }
  form.oninput=e=>{
    if(e.target.closest(".paperPresets,.ledgerParties"))return;
    if(e.target===f.directoryTel||e.target===f.balanceExtra){
      if(!e.target.disabled&&reportTargets.length&&e.target.value==="yes")return loadReportExtras();
      resetExtras();
    }
    draw();
  };
  f.query.onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing)e.preventDefault();};
  form.onsubmit=e=>{e.preventDefault();if(!print.disabled)window.print();};
  form.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  draw();
  modal.showModal();
}

export function copyVoucherScope(rows){
  const groups=new Map();
  for(const r of rows){
    if(!r.manual_group||!r.voucher_ref||!(r.voucher_count>1)||copyBlockReason(r,false))continue;
    if(!groups.has(r.manual_group))groups.set(r.manual_group,{row:r,ids:new Set()});
    groups.get(r.manual_group).ids.add(r.id);
  }
  return Array.from(groups.values(),({row,ids})=>
    row.voucher_ref+" · 전체 "+row.voucher_count+"행 중 "+ids.size+"행 선택 · 행마다 별도 초안으로 복사");
}

export function copySourceTotals(rows){
  if(rows.length>50||rows.some(r=>copyBlockReason(r,!!r.book_id)))return [];
  const totals=[];
  for(const kind of ["purchase","sale","income","expense"]){
    const part=rows.filter(r=>r.kind===kind);
    if(!part.length)continue;
    const gross=part.reduce((sum,r)=>sum+BigInt(r.gross),0n);
    let text=kinds[kind]+" "+part.length+"건 · "+money(gross)+"원";
    if(trades.includes(kind)){
      const tax=part.reduce((sum,r)=>sum+BigInt(r.tax??0),0n);
      text+=" (공급가 "+money(gross-tax)+"원 · 세액 "+money(tax)+"원)";
    }
    totals.push(text);
  }
  return totals;
}

// Settlement figures entered here are local checks of the selected originals only.
// Keep both sides and party IDs separate even when their display names coincide.
export function copyChargeGroups(rows,adjustments=[]){
  if(rows.length>50||rows.some(r=>copyBlockReason(r,!!r.book_id)))return [];
  const preview=adjustments.some(a=>a)&&!adjustments.some(a=>a?.error);
  if(!preview&&!rows.some(r=>r.cost_type))return [];
  const groups=new Map();
  for(const [i,row] of rows.entries()){
    if(!trades.includes(row.kind))continue;
    const key=JSON.stringify([row.kind,row.party_id]);
    if(!groups.has(key))groups.set(key,{kind:row.kind,partyId:row.party_id,party:row.party,code:row.party_code,
      parts:new Map(),gross:0n,tax:0n});
    const group=groups.get(key);
    const label=row.cost_type?costs[row.cost_type]:row.sku_id?"상품":"품목 미지정";
    const part=group.parts.get(label)||{gross:0n,tax:0n};
    const gross=BigInt(row.gross),tax=BigInt(row.tax);
    part.gross+=gross;
    part.tax+=tax;
    group.parts.set(label,part);
    group.gross+=gross;
    group.tax+=tax;
    if(preview&&!row.cost_type&&adjustments[i]){
      group.changed=(group.changed||0)+1;
      group.delta=(group.delta??0n)+BigInt(adjustments[i].delta);
    }
  }
  return [...groups.values()];
}

export function compareCopySettlement(value,gross,delta=0n){
  const text=value.trim();
  if(!text)return {error:false,message:""};
  const digits=text.replaceAll(",","");
  if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)||digits.length>14)
    return {error:true,message:"정산서 금액은 14자리 이내의 정수로 입력하세요."};
  const diff=gross-BigInt(digits);
  if(!diff)return {error:false,message:(delta?"원본 합계 일치 · ":"합계 일치 · ")+money(gross)+"원"};
  const draftMatch=diff+delta===0n?"복사 초안과 일치 · ":"";
  return {error:true,message:draftMatch+"정산서보다 "+(delta?"선택 원본이 ":"선택 금액이 ")+
    money(diff<0n?-diff:diff)+"원 "+(diff<0n?"부족":"초과")};
}

function copyChargePanel(group,index){
  const title=[kinds[group.kind],group.party,group.code||group.partyId].filter(Boolean).join(" · ");
  const line=(label,{gross,tax})=>`<div><span>${esc(label)}</span>${amountHTML(gross-tax,true)}${amountHTML(tax,true)}${amountHTML(gross,true)}</div>`;
  return `<section class="copyCharge" aria-label="${esc(title)}">
    <strong>${esc(title)}</strong>
    <div><span>구분</span><span>공급가액</span><span>세액</span><span>합계</span></div>
    ${["상품","품목 미지정",...Object.values(costs)].filter(name=>group.parts.has(name)).map(name=>line(name,group.parts.get(name))).join("")}
    ${line(group.changed?"선택 원본":"선택 합계",group)}
    ${group.changed?`<small>품목 ${group.changed}건 반올림 · 세액 ${group.delta>0n?"+":""}${money(group.delta)}원</small>
      ${line("복사 초안",{tax:group.tax+group.delta,gross:group.gross+group.delta})}`:""}
    <label>${group.changed?"원본 ":""}정산서 금액 대조 (세액 포함)
      <input data-copy-settlement inputmode="numeric" autocomplete="off" placeholder="선택 입력 · 저장 안 함"
        aria-label="${esc(title)} ${group.changed?"원본 ":""}정산서 금액" aria-describedby="copyCheck${index}">
    </label>
    <div id="copyCheck${index}" aria-live="polite"></div>
  </section>`;
}

// Match workhub_ledger.copy_prefix before displaying numbers or linking to the copied drafts.
export function copyResultMatches(result,request,date){
  if(result?.saved!==true&&result?.duplicate!==true)return false;
  const key=request.replaceAll("-","").slice(0,10).toLowerCase();
  return result.prefix==="CP-"+date.replaceAll("-","")+"-"+key+"-";
}

export function copySelectedSlips(db,rows,api,refresh,navigate){
  if(!db.permissions.includes("erp_finance_write")||!rows.length||document.querySelector("dialog[open]"))return;
  const request=requestKey();
  const reasons=rows.map(r=>copyBlockReason(r,!!r.book_id));
  const invalid=reasons.filter(Boolean);
  const products=new Map(db.finance.products.map(p=>[p.id,p]));
  const scope=invalid.length||rows.length>50?[]:copyVoucherScope(rows);
  const totals=copySourceTotals(rows);
  const exempt=taxFreeProductIds(db);
  const adjustments=rows.map(r=>totals.length&&trades.includes(r.kind)&&!r.cost_type?
    roundItemGross(r.quantity,r.price,r.tax,exempt.has(r.sku_id)):null);
  const impossible=adjustments.find(a=>a?.error);
  const groups=copyChargeGroups(rows,adjustments);
  const adjusted=adjustments.some(a=>a)&&!impossible?copySourceTotals(rows.map((row,i)=>
    adjustments[i]?{...row,gross:adjustments[i].gross,tax:adjustments[i].tax}:row)):[];
  const cashCount=rows.filter(r=>r.book_id).length,tradeCount=rows.length-cashCount;
  const modal=document.createElement("dialog");
  modal.id="copySelected";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-labelledby","copyTitle");
  modal.innerHTML=`<form>
    <h2 id="copyTitle">선택 전표 복사 · ${rows.length}건</h2>
    <div class="pickerFields"><label>복사 일자<input type="date" name="date" value="${kstDate()}" max="${kstDate()}" required></label></div>
    <p>거래처원장 ${tradeCount}건　·　입출금 장부 ${cashCount}건</p>
    <div class="pickerList">
    ${totals.length?`<small data-copy-totals><strong>선택 원본 합계</strong><br>${totals.map(esc).join("<br>")}</small>`:""}
    ${adjusted.length?`<small data-copy-totals><strong>복사 초안 합계 · 품목별 10원 반올림</strong><br>${adjusted.map(esc).join("<br>")}</small>`:""}
    ${groups.map(copyChargePanel).join("")}
    ${scope.map(text=>"<small><strong>"+esc(text)+"</strong></small>").join("")}
    ${rows.map((r,i)=>`<div class="copyItem">${esc(r.effective_on)}　${esc(voucherNumber(r))}　${esc(caption(r))}
      ${r.voucher_ref?"<span>원본 행 번호 · "+esc(r.reference)+"</span>":""}
      ${r.sku_id?"<span>"+esc(quickHistoryItem(r,products.get(r.sku_id)))+" · 세액 "+money(r.tax)+"원</span>":""}
      ${r.memo?"<span>적요 · "+esc(r.memo)+"</span>":""}
      <span>${esc([r.party||r.book,r.party_code].filter(Boolean).join(" · "))}　${money(r.gross)}원</span>
      ${adjustments[i]?"<span>"+esc(itemRoundingText(adjustments[i]))+"</span>":""}
      ${reasons[i]?"<b>복사 불가 · "+esc(reasons[i])+"</b>":""}</div>`).join("")}</div>
    <small id="copyNotice">새 전표번호로 수기 초안만 저장합니다. 적요는 유지하며 품목 비고, 전표 참고사항, 증빙, 결제·주문 연결, 재고 반영 여부는 복사하지 않습니다.</small>
    <div class="copyStatus" role="status"></div>
    <div class="buttons"><button type="button" data-close>취소</button><button class="primary" type="submit">초안 복사</button></div>
  </form>`;
  document.body.append(modal);
  const form=modal.querySelector("form"),date=form.elements.date,buttons=form.querySelector(".buttons");
  const submit=form.querySelector("[type=submit]"),cancel=form.querySelector("[data-close]"),status=form.querySelector("[role=status]");
  const blocked=rows.length>50||invalid.length>0||!!impossible;
  submit.setAttribute("aria-describedby","copyNotice");
  (blocked?cancel:submit).autofocus=true;
  form.onkeydown=e=>{
    if(e.key==="Enter"&&e.repeat)e.preventDefault();
  };
  if(blocked){
    status.textContent=impossible?impossible.error:rows.length>50?"한 번에 50건까지 선택하세요.":
      "복사 불가 "+invalid.length+"건의 선택을 해제하세요. 수기 매입·매출과 기타 입출금만 복사할 수 있습니다.";
    submit.disabled=true;
  }
  let busy=false,saved=false,checking=false,verified=true;
  let snapshot=db,linked=blocked?null:linkedEntriesBySku(db.finance.entries);
  const selectedBooks=new Set(rows.map(r=>r.book_id).filter(Boolean));
  const openingDay=books=>books.reduce((latest,b)=>
    selectedBooks.has(b.id)&&b.opening_date>latest?b.opening_date:latest,"");
  let opening=openingDay(db.finance.books);
  const items=form.querySelectorAll(".copyItem");
  const checks=[...form.querySelectorAll("[data-copy-settlement]")];
  let dateWarning="";
  function checkSettlements(){
    if(blocked||busy||saved||!verified)return;
    let errors=0;
    checks.forEach((input,i)=>{
      const result=compareCopySettlement(input.value,groups[i].gross,groups[i].delta);
      input.setAttribute("aria-invalid",String(result.error));
      setReviewText(form.querySelector("#copyCheck"+i),result.message);
      if(result.error)errors++;
    });
    submit.disabled=!!dateWarning||errors>0;
    status.textContent=[dateWarning,errors?"정산서 금액 "+errors+"건을 확인하세요. 대조하지 않으려면 입력값을 지우세요.":""].filter(Boolean).join(" ");
  }
  for(const input of checks){
    input.oninput=checkSettlements;
    input.onkeydown=e=>{if(e.key==="Enter")e.preventDefault();};
  }
  const returnNotice=document.createElement("p");
  returnNotice.className="priceNote";
  returnNotice.textContent="반품 전 원수량과 원금액으로 복사합니다. 반품 후 남은 수량은 참고용입니다.";
  form.querySelector("#copyNotice").before(returnNotice);
  function refreshCopyReturns(entries){
    const used=returnAllocations(entries);
    returnNotice.hidden=true;
    items.forEach((item,i)=>{
      item.querySelector("[data-return-progress]")?.remove();
      if(reasons[i])return;
      const row=rows[i];
      const progress=returnProgress(row,used.get(row.id),products.get(row.sku_id)?.unit);
      if(!progress)return;
      item.insertAdjacentHTML("beforeend",progress);
      returnNotice.hidden=false;
    });
  }
  refreshCopyReturns(db.finance.entries);
  const reload=document.createElement("button");
  reload.type="button";
  reload.textContent="복사 조건 다시 확인";
  if(!blocked)form.querySelector("#copyNotice").append(" ",reload);
  reload.onclick=async()=>{
    if(checking||saved||busy||blocked)return;
    const restore=document.activeElement;
    checking=reload.disabled=submit.disabled=true;
    verified=false;
    for(const input of checks)input.disabled=true;
    status.textContent="원전표와 정산 마감, 연결 내역을 확인하고 있습니다.";
    refreshCopyReturns([]);
    form.querySelectorAll("[data-copy-period],[data-copy-conflict],[data-copy-changed],[data-more-conflicts]").forEach(el=>el.remove());
    try{
      const fresh=await api();
      if(!modal.open)return;
      if(fresh.actor!==db.actor||!["erp_finance_view","erp_finance_write"].every(p=>fresh.permissions?.includes(p))||
         !Array.isArray(fresh.finance?.closedPeriods)||!Array.isArray(fresh.finance.entries)||!Array.isArray(fresh.finance.books))
        throw Error("복사 권한과 장부 자료를 다시 확인하세요.");
      const entries=new Map(fresh.finance.entries.map(r=>[r.id,r]));
      const books=new Set(fresh.finance.books.map(b=>b.id));
      rows.forEach((row,i)=>{
        const reason=copySourceError(fresh,db,row,!!row.book_id,entries);
        if(!reason&&(!row.book_id||books.has(row.book_id)))return;
        const note=document.createElement("b");
        note.dataset.copyChanged="";
        note.textContent="복사 불가 · "+(reason||"원전표 또는 장부 변경");
        items[i].append(note);
      });
      if(form.querySelector("[data-copy-changed]"))throw Error("복사할 수 없는 원전표가 있습니다. 선택 내역을 다시 확인하세요.");
      refreshCopyReturns(fresh.finance.entries);
      snapshot=fresh;
      linked=linkedEntriesBySku(fresh.finance.entries);
      opening=openingDay(fresh.finance.books);
      verified=true;
    }catch(error){
      if(modal.open)status.textContent=error.message;
    }finally{
      checking=reload.disabled=false;
      for(const panel of form.querySelectorAll(".copyCharge,[data-copy-totals]"))panel.hidden=!verified;
      if(modal.open&&verified){
        for(const input of checks)input.disabled=false;
        previewDate();
        if(!status.textContent)status.textContent="복사 조건을 다시 확인했습니다.";
      }
      if(modal.open&&(restore===submit||restore===reload)&&
         [document.body,modal].includes(document.activeElement)){
        (verified&&!submit.disabled?restore:verified?date:reload).focus({preventScroll:true});
      }
    }
  };
  function previewDate(){
    if(blocked||busy||saved||!verified)return;
    let conflicts=0,closed=0;
    items.forEach((item,i)=>{
      item.querySelector("[data-copy-conflict]")?.remove();
      item.querySelector("[data-more-conflicts]")?.remove();
      item.querySelector("[data-copy-period]")?.remove();
      const row=rows[i];
      if(!date.validity.valid)return;
      // Settlement closure applies to the destination date, including fee lines without a SKU.
      const review=tradeDateReview(snapshot.finance.closedPeriods,row.party_id,row.kind,date.value);
      if(review.period){
        closed++;
        const note=document.createElement("b");
        note.dataset.copyPeriod="";
        note.textContent=review.warning;
        item.append(note);
      }
      if(!row.sku_id)return;
      const tax=adjustments[i]?.tax??row.tax;
      const matches=Array.from(matchingTradeSources(linked.get(row.sku_id)||[],{...row,trade_date:date.value},
        row.quantity,row.price,tax));
      const match=matches[0];
      if(!match)return;
      conflicts++;
      const link=document.createElement("button");
      link.type="button";
      link.dataset.copyConflict=String(i);
      link.setAttribute("aria-haspopup","dialog");
      const source=match.balju_line?"발주모아 "+(match.balju_order||"—")+" · 주문행 "+match.balju_line:
        match.balju_link?"발주모아":"물류";
      const difference=tradeRoundingDifference(match,tax);
      link.textContent=source+" · "+(difference?difference+" · ":"")+(match.state==="draft"?"초안 ":"확정 ")+match.reference+" 이력 보기";
      link.onclick=()=>showEntryHistory(snapshot,api,match.id);
      item.append(link);
      moreConflictHistory(item,matches,snapshot,api);
    });
    const tooEarly=date.value&&date.value<opening;
    dateWarning=[
      !date.validity.valid?(date.validity.rangeOverflow?"복사 일자는 오늘까지 선택할 수 있습니다.":"올바른 복사 일자를 입력하세요."):"",
      closed?"복사 일자가 정산 마감 기간에 해당하는 전표가 "+closed+"건 있습니다. 거래일과 선택 내역을 확인하세요.":"",
      tooEarly?"선택한 입출금 장부의 기초잔액 기준일("+opening+")부터 복사할 수 있습니다.":"",
      conflicts?"선택한 "+conflicts+"건은 복사 일자의 연결 전표와 중복됩니다. 품목별 10원 반올림을 포함해 확인했습니다. 해당 행의 이력을 확인하세요.":""
    ].filter(Boolean).join(" ");
    checkSettlements();
  }
  date.oninput=previewDate;
  previewDate();
  if(!blocked&&submit.disabled){submit.autofocus=false;date.autofocus=true;}
  cancel.onclick=()=>modal.close();
  modal.oncancel=e=>{if(busy)e.preventDefault();};
  modal.onclose=()=>modal.remove();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(busy||saved||blocked||!verified||submit.disabled)return;
    previewDate();
    if(submit.disabled)return;
    for(const input of checks)input.disabled=true;
    const unknownCopy="복사 결과를 확인하지 못했습니다. 같은 날짜로 다시 시도하거나 초안 목록을 확인하세요.";
    busy=reload.disabled=submit.disabled=cancel.disabled=date.disabled=true;
    status.textContent="초안을 저장하고 있습니다.";
    try{
      const result=await api({op:"copy_slips",actor:db.actor,request,date:date.value,sources:rows.map(r=>r.id)});
      if(!copyResultMatches(result,request,date.value))throw new Error(unknownCopy);
      saved=true;
      reload.remove();
      submit.remove();
      cancel.textContent="닫기";
      status.classList.add("saved");
      // copy_slips numbers drafts in submitted source order, including mixed books.
      items.forEach((item,index)=>{
        const number=document.createElement("strong");
        number.dataset.copyReference="";
        number.textContent="복사 초안 · "+result.prefix+String(index+1).padStart(2,"0");
        item.append(number);
      });
      status.textContent=(result.duplicate?"이미 저장한 초안입니다.":"초안 "+rows.length+"건을 저장했습니다.")+"　"+result.prefix;
      const updated=await refresh("선택 전표 복사 · 미확정 초안 "+rows.length+"건");
      if(!updated){
        status.textContent+=" 새로고침 후 초안에서 위 번호를 검색하세요.";
        return;
      }
      for(const [target,label,count] of [["ledger","거래처원장",tradeCount],["cash","입출금",cashCount]]){
        if(!count)continue;
        const link=document.createElement("button");
        link.type="button";
        link.className="primary";
        link.textContent=label+" 초안 "+count+"건";
        link.onclick=()=>{modal.close();navigate(target,"copyDrafts",result.prefix);};
        buttons.append(link);
      }
    }catch(err){
      status.textContent=err.message;
      if(!saved){
        if(uncertainResponse(err))status.textContent=unknownCopy;
        status.tabIndex=-1;
        status.focus();
      }
    }finally{
      busy=cancel.disabled=false;
      if(!saved){
        for(const input of checks)input.disabled=false;
        reload.disabled=date.disabled=false;
        submit.disabled=false;
      }
    }
  };
  modal.showModal();
  // Treat opening the dialog like an explicit recheck. A changed item unit
  // or a newly linked order must be visible before the first copy.
  if(!blocked)reload.click();
}

function historyTime(value){
  return new Date(new Date(value).getTime()+32400000).toISOString().slice(0,19).replace("T"," ");
}

const contactFields=[
  ["business","사업자번호",12],["ceo","대표자",60],["industry","업태",80],["sector","종목",80],
  ["manager","담당자",60],["phone","연락번호",24,"tel"],["mobile","휴대폰",24,"tel"],["fax","팩스",24,"tel"],
  ["postal","우편번호",5],["email","이메일",150,"email"],["address","주소",180],["workplace","사업장",180]
];

function copyParty(db,api,source,info,onSaved){
  const modal=document.createElement("dialog"),request=requestKey();
  modal.className="ledgerPicker";
  modal.id="partyCopy";
  modal.setAttribute("aria-label","거래처 복사");
  modal.innerHTML=`<h2>거래처 복사</h2><form autocomplete="off">
    <p>원본　${esc(partyLabel(info))}</p>
    <div class="copyFields">
      ${select("tradeSide","거래 구분",[["purchase","매입처"],["sale","매출처"]],"")}
      ${field("code","새 거래처코드","text","",32)}
      ${field("name","장부명","text",info.name,80)}
      ${info.revision?'<label class="copyContact"><input type="checkbox" name="withContact">같은 사업자번호와 연락처 등 상세 정보도 복사</label>':""}
      <small>별도 코드로 등록합니다. 미수금과 미지급금은 0원으로 시작합니다. 장부 비고, 전표, 결제 조건, 전용품목장과 재고 홀딩은 옮기지 않습니다.</small>
      <span role="status"></span>
    </div>
    <div class="buttons"><button type="button" data-close>취소</button><button class="primary" type="submit">새 장부 등록</button></div>
    </form>`;
  document.body.append(modal);
  const form=modal.querySelector("form"),f=form.elements,status=form.querySelector("[role=status]");
  let busy=false;
  form.oninput=()=>{status.textContent="";};
  modal.oncancel=e=>{if(busy)e.preventDefault();};
  modal.onclose=()=>modal.remove();
  form.querySelector("[data-close]").onclick=()=>modal.close();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(busy)return;
    const data={op:"copy_party",actor:db.actor,request,party:source,revision:info.revision,
      name:f.name.value.trim(),code:f.code.value.trim().toUpperCase(),tradeSide:f.tradeSide.value,
      withContact:Boolean(f.withContact?.checked)};
    if(data.code===info.code){status.textContent="원본과 다른 코드를 입력하세요.";f.code.focus();return;}
    busy=true;
    for(const el of f)el.disabled=true;
    try{
      await api(data);
    }catch(err){
      status.textContent=err.message;
      for(const el of f)el.disabled=false;
      busy=false;
      return;
    }
    modal.close();
    onSaved({id:request,name:data.name,code:data.code,trade_side:data.tradeSide});
  };
  modal.showModal();
}

const businessMask=value=>value.replace(/^(\d{3})(\d{2})(\d{5})$/,"$1-$2-$3");

function bindBusinessFormat(input){
  // Reject overlong pasted numbers instead of silently saving their first 12 characters.
  input.removeAttribute("maxlength");
  input.inputMode="numeric";
  const hint=document.createElement("small");
  hint.id="businessFormatError";
  hint.setAttribute("role","alert");
  hint.textContent="사업자번호는 10자리입니다. 예시 000-00-00000";
  hint.hidden=true;
  input.after(hint);
  input.setAttribute("aria-describedby",hint.id);
  input.oninput=()=>{
    hint.hidden=true;
    input.removeAttribute("aria-invalid");
  };
  function validate(){
    const value=businessMask(input.value.trim());
    if(value&&!/^\d{3}-\d{2}-\d{5}$/.test(value)){
      hint.hidden=false;
      input.setAttribute("aria-invalid","true");
      return false;
    }
    input.value=value;
    hint.hidden=true;
    input.removeAttribute("aria-invalid");
    return true;
  }
  input.onblur=validate;
  return validate;
}

export function partyPrivateSummary(finance,party,side){
  if(!party||!trades.includes(side)||!Array.isArray(finance.privateBooks)||!Array.isArray(finance.privateItems))return "";
  const matches=row=>row.party_id===party&&row.side===side;
  const stopped=finance.privateBooks.some(row=>matches(row)&&!row.enabled);
  const total=finance.privateItems.filter(matches).length;
  const available=privateBatchQuotes(finance,party,side).length;
  return "전용품목장 "+(stopped?"사용 해제":"사용 중")+" · 등록 "+total+"개 · 선택 가능 "+available+"개 (장부 조회 기준)";
}

export function partyInfo(db,api,initial,refresh,fromSlip=false){
  if(!db.finance||document.querySelector(fromSlip?"dialog[open]:not(#moneyDialog)":"dialog[open]"))return;
  if(fromSlip&&(!initial||!$("moneyDialog")?.open))return;
  const modal=document.createElement("dialog");
  modal.id="partyInfo";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-label","거래처 정보");
  const mayEdit=!fromSlip&&db.permissions.includes("erp_finance_write");
  modal.innerHTML=`<h2>거래처 정보</h2><form autocomplete="off">
    <label class="partyPick">장부명<select name="party"><option value="">거래처 선택</option>
      ${opts(db.parties.map(p=>[p.id,partyLabel(p)]),initial)}</select></label>
    <p class="partyDue" hidden></p><div class="profileFields"></div>
    <small class="partyStamp"></small>
    <div class="businessMatch" hidden>
      <strong>동일 사업자번호 등록 내역</strong>
      <select name="matchingParty" aria-label="같은 사업자번호의 거래처"></select>
      <button type="button" data-lookup>정보 확인</button>
      <button type="button" data-reenter>다시 입력</button>
      <div data-match-info aria-live="polite"></div>
      <label class="sameBusiness"><input type="checkbox" name="confirm">동일 사업자번호를 별도 거래처 코드로 등록합니다.</label>
    </div>
    <div role="status"></div>
    <div class="buttons"><button type="button" data-close>닫기</button>
      ${mayEdit?'<button type="button" data-copy hidden>거래처 복사</button><button type="button" data-edit hidden>정보 수정</button><button type="submit" class="primary" hidden>저장</button>':""}
    </div></form>`;
  document.body.append(modal);
  const form=modal.querySelector("form"),f=form.elements,pick=f.party,body=form.querySelector(".profileFields");
  const status=form.querySelector("[role=status]"),balances=form.querySelector(".partyDue"),stamp=form.querySelector(".partyStamp");
  const close=form.querySelector("[data-close]"),edit=form.querySelector("[data-edit]"),save=form.querySelector("[type=submit]");
  const warning=form.querySelector(".businessMatch"),match=f.matchingParty;
  const details=warning.querySelector("[data-match-info]"),lookup=warning.querySelector("[data-lookup]");
  const reenter=warning.querySelector("[data-reenter]");
  const copy=form.querySelector("[data-copy]");
  let info,editing=false,writing=false,request,serial=0,lookupSerial=0,validateBusiness;
  function resetMatch(){
    lookupSerial++;
    details.textContent="";
    match.replaceChildren();
    warning.hidden=true;
    f.confirm.checked=false;
  }
  match.onchange=()=>{lookupSerial++;details.textContent="";};
  reenter.onclick=()=>{
    if(writing||!editing)return;
    resetMatch();
    status.textContent="";
    f.business.value="";
    f.business.focus();
  };
  lookup.onclick=async()=>{
    if(writing||!editing||!match.value)return;
    const n=++lookupSerial;
    details.textContent="기존 거래처를 확인하고 있습니다.";
    try{
      const {contact}=await api({op:"party_info",actor:db.actor,party:match.value});
      if(n!==lookupSerial||!modal.open)return;
      if(contact.business!==f.business.value.trim().replaceAll("-","")){
        resetMatch();
        status.textContent="거래처 정보가 변경되었습니다. 사업자번호를 확인하고 다시 저장하세요.";
        f.business.focus();
        return;
      }
      details.textContent=contactFields.filter(([key])=>["ceo","industry","sector","address","workplace"].includes(key)&&contact[key])
        .map(([key,label])=>label+" "+contact[key]).join(" · ")||"등록된 대표자·업태·종목·주소·사업장이 없습니다.";
    }catch(err){
      if(n===lookupSerial&&modal.open)details.textContent=err.message;
    }
  };
  function show(editingNow){
    editing=editingNow;
    status.textContent="";
    resetMatch();
    pick.disabled=fromSlip||editing;
    close.textContent=editing?"수정 취소":"닫기";
    balances.hidden=!info;
    body.replaceChildren();
    stamp.textContent="";
    if(mayEdit){
      copy.hidden=edit.hidden=!info||editing;
      save.hidden=!editing;
      edit.textContent=info?.revision?"정보 수정":"정보 등록";
    }
    if(!info)return;
    balances.textContent="외상미수금 "+money(info.ar)+"원　 ·　 외상미지급금 "+money(info.ap)+"원";
    body.innerHTML=contactFields.map(([key,label,max,type])=>{
      let value=info.contact[key];
      if(key==="business"&&value)value=businessMask(value);
      return `<label class="${max===180?"wide":""}">${label}
        <input name="${key}" type="${type||"text"}" maxlength="${max}" value="${esc(value)}"
          placeholder="${editing?(key==="business"?"000-00-00000":"선택 입력"):"—"}" ${editing?"":"readonly"}></label>`;
    }).join("");
    const memoLabel=document.createElement("label");
    memoLabel.className="wide bookMemo";
    memoLabel.innerHTML='<span>장부 비고</span><textarea name="bookMemo" maxlength="1000" rows="3" aria-keyshortcuts="Alt+Enter"></textarea>';
    body.append(memoLabel);
    const branch=document.createElement("label");
    branch.innerHTML='본지사간거래<select name="branchTrade"><option value="">미지정</option>'+
      '<option value="yes">예</option><option value="no">아니요</option></select>';
    branch.title="예로 설정하면 새 수기 거래의 증빙없음이 기본 선택됩니다.";
    body.prepend(branch);
    const party=pick.value,side=info.trade_side;
    const summary=partyPrivateSummary(db.finance,party,side);
    if(summary&&db.parties.some(p=>p.id===party&&p.trade_side===side)){
      const line=document.createElement("small");
      line.className="wide";
      line.dataset.partyPrivate="";
      line.textContent=summary;
      if(!fromSlip&&!editing){
        const open=document.createElement("button");
        open.type="button";
        open.dataset.openPrivateBook="";
        open.setAttribute("aria-haspopup","dialog");
        open.textContent="전용품목대장 열기";
        open.onclick=()=>{
          if(!modal.open||!open.isConnected||editing||writing||pick.value!==party)return;
          modal.close();
          privateItemBook(db,{scope:party,side},api,refresh);
        };
        line.append(" ",open);
      }
      branch.after(line);
    }
    f.branchTrade.disabled=!editing;
    f.branchTrade.value=info.branch_trade==null?"":info.branch_trade?"yes":"no";
    const primary=document.createElement("label"),book=document.createElement("select");
    primary.textContent="주결제 장부";
    primary.title="수기 매입·매출의 결제장부 목록에 표시합니다. 결제장부는 직접 선택하세요.";
    book.name="primaryBook";
    book.add(new Option("미지정",""));
    for(const b of db.finance.books)book.add(new Option(bookLabel(b),b.id));
    if(info.primary_book&&!db.finance.books.some(b=>b.id===info.primary_book)){
      book.add(new Option("목록 새로고침 필요",info.primary_book));
    }
    book.value=info.primary_book||"";
    book.disabled=!editing;
    primary.append(book);
    body.prepend(primary);
    const categories=(db.finance.slipCategories||[]).filter(c=>c.kind==="memo"&&!c.retired);
    if(categories.length||info.auto_category){
      const line=document.createElement("label"),choice=document.createElement("select");
      line.textContent="자동범주";
      choice.name="autoCategory";
      choice.add(new Option("지정 안 함",""));
      for(const c of categories)choice.add(new Option(c.name,c.category));
      if(info.auto_category&&!categories.some(c=>c.category===info.auto_category)){
        const inactive=new Option("사용 중지 · 적용 안 함",info.auto_category);
        inactive.disabled=true;
        choice.add(inactive);
      }
      choice.value=info.auto_category||"";
      choice.disabled=!editing;
      line.append(choice);
      branch.after(line);
      if(editing){
        const help=document.createElement("small");
        help.className="wide";
        help.textContent="이 코드로 새 매입·매출을 입력할 때 선택할 적요범주입니다. 전표마다 바꿀 수 있습니다.";
        line.after(help);
      }
    }
    if(editing){
      const hint=document.createElement("small");
      hint.className="wide";
      hint.textContent=branch.title+" 기존 전표는 변경되지 않습니다.";
      branch.after(hint);
    }
    const memo=f.bookMemo;
    memo.readOnly=!editing;
    memo.value=info.bookMemo||"";
    memo.placeholder=editing?"내부 메모 · 최대 1,000자 · Alt+Enter 줄바꿈":"—";
    memo.onfocus=()=>memo.scrollIntoView({block:"nearest"});
    memo.onkeydown=e=>{
      if(memo.readOnly||e.isComposing||e.key!=="Enter"||!e.altKey||e.ctrlKey||e.shiftKey||e.metaKey)return;
      e.preventDefault();
      if(memo.value.length>=memo.maxLength)return;
      memo.setRangeText("\n",memo.selectionStart,memo.selectionStart,"end");
      memo.dispatchEvent(new Event("input",{bubbles:true}));
    };
    if(info.trade_side==="sale"){
      const line=document.createElement("label"),grade=document.createElement("select");
      line.textContent="매출등급";
      grade.name="grade";
      for(let i=1;i<=8;i++)grade.add(new Option(gradeLabel(db.finance,i),String(i)));
      grade.value=String(info.grade??1);
      grade.disabled=!editing;
      line.append(grade);
      body.prepend(line);
    }
    stamp.textContent=editing?"선택한 코드의 정보만 변경합니다. 비운 항목은 지워지며 기존 전표는 유지됩니다.":
      (info.revision?historyTime(info.created_at)+" (한국) · 수정자 #"+info.actor+" · "+info.revision+"차":"등록된 상세 정보가 없습니다.");
    if(editing){
      request=requestKey();
      validateBusiness=bindBusinessFormat(f.business);
      f.ceo.enterKeyHint="next";
      f.ceo.title="Enter로 주소 이동";
      f.business.focus();
    }
  }
  async function load(message=""){
    const n=++serial,party=pick.value;
    info=null;
    show(false);
    if(!party){status.textContent="조회할 거래처를 선택하세요.";return;}
    status.textContent="거래처 정보를 조회하고 있습니다.";
    try{
      const result=await api({op:"party_info",actor:db.actor,party});
      if(n!==serial||!modal.open)return;
      info=result;
      show(false);
      status.textContent=message;
    }catch(err){
      if(n===serial)status.textContent=(message?message+" ":"")+err.message;
    }
  }
  pick.onchange=()=>load();
  if(copy)copy.onclick=()=>copyParty(db,api,pick.value,info,created=>{
    pick.add(new Option(partyLabel(created),created.id));
    pick.value=created.id;
    load("새 장부를 등록했습니다.");
    refresh("거래처 복사 완료");
  });
  if(edit)edit.onclick=()=>show(true);
  form.onkeydown=e=>{
    if(!editing||writing||e.key!=="Enter"||e.isComposing||e.keyCode===229)return;
    if(e.target===f.address&&e.repeat){e.preventDefault();return;}
    if(e.target!==f.ceo)return;
    e.preventDefault();
    if(!e.repeat&&!e.altKey&&!e.ctrlKey&&!e.shiftKey&&!e.metaKey)f.address.focus();
  };
  form.oninput=e=>{
    if(!editing)return;
    if(e.target===f.business)resetMatch();
    status.textContent="";
  };
  close.onclick=()=>editing?show(false):modal.close();
  modal.oncancel=e=>{if(writing||editing){e.preventDefault();if(!writing)show(false);}};
  modal.onclose=()=>modal.remove();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(!mayEdit||!editing||writing||!info)return;
    if(!validateBusiness()){f.business.focus();return;}
    const contact=Object.fromEntries(contactFields.map(([key])=>[key,f[key].value.trim()]));
    const confirmBusiness=f.confirm.checked?contact.business.replaceAll("-",""):"";
    const assignment=f.grade?{grade:Number(f.grade.value)}:{};
    assignment.primaryBook=f.primaryBook.value;
    f.primaryBook.disabled=true;
    if(f.autoCategory){
      assignment.autoCategory=f.autoCategory.value;
      f.autoCategory.disabled=true;
    }
    const branchTrade=f.branchTrade.value?f.branchTrade.value==="yes":null;
    f.branchTrade.disabled=true;
    if(f.grade)f.grade.disabled=true;
    f.bookMemo.readOnly=true;
    lookupSerial++;
    reenter.disabled=match.disabled=lookup.disabled=true;
    writing=save.disabled=close.disabled=f.confirm.disabled=true;
    for(const [key] of contactFields)f[key].readOnly=true;
    try{
      await api({op:"party_profile",party:pick.value,actor:db.actor,request,revision:info.revision,
        contact,bookMemo:f.bookMemo.value,confirmBusiness,branchTrade,...assignment});
      const branchChanged=branchTrade!==info.branch_trade;
      const bookChanged=assignment.primaryBook!==(info.primary_book||"");
      if(bookChanged){
        const choices=db.finance.partyPrimaryBooks??={};
        if(assignment.primaryBook)choices[pick.value]=assignment.primaryBook;
        else delete choices[pick.value];
      }
      const categoryChanged=(assignment.autoCategory||"")!==(info.auto_category||"");
      if(categoryChanged){
        const choices=db.finance.partyAutoCategories??={};
        db.finance.partyInactiveCategories=db.finance.partyInactiveCategories?.filter(id=>id!==pick.value)??[];
        if(assignment.autoCategory)choices[pick.value]=assignment.autoCategory;
        else delete choices[pick.value];
      }
      if(branchChanged){
        const branches=new Set(db.finance.partyBranches);
        if(branchTrade)branches.add(pick.value);
        else branches.delete(pick.value);
        db.finance.partyBranches=[...branches];
      }
      if(assignment.grade&&assignment.grade!==info.grade){
        (db.finance.partyGrades??={})[pick.value]=assignment.grade;
      }
      if(bookChanged||branchChanged||categoryChanged||assignment.grade&&assignment.grade!==info.grade)refresh();
      await load("거래처 정보를 저장했습니다.");
    }catch(err){
      if(f.branchTrade)f.branchTrade.disabled=false;
      if(f.primaryBook)f.primaryBook.disabled=false;
      if(f.autoCategory)f.autoCategory.disabled=false;
      if(f.grade)f.grade.disabled=false;
      f.bookMemo.readOnly=false;
      status.textContent=err.message;
      if(err.matchingParties||err.message.includes("동일한 사업자번호")){
        resetMatch();
        const ids=new Set(err.matchingParties);
        for(const p of db.parties)if(ids.has(p.id))match.add(new Option(partyLabel(p),p.id));
        match.hidden=lookup.hidden=!match.length;
        if(!match.length)details.textContent="새로고침 후 거래처 목록을 확인하세요.";
        warning.hidden=false;
        warning.scrollIntoView({block:"nearest"});
      }
      for(const [key] of contactFields)f[key].readOnly=false;
    }finally{
      reenter.disabled=match.disabled=lookup.disabled=false;
      writing=save.disabled=close.disabled=f.confirm.disabled=false;
    }
  };
  modal.showModal();
  load();
}

function reviewHistoryLink(entry,label="전표 이력"){
  return `<button type="button" data-review-history="${esc(entry.id)}" aria-haspopup="dialog"
    aria-label="${esc(entry.reference)} ${esc(label)}">${esc(label)}</button>`;
}

// Only ledger links already visible to this user. An order can span several
// lines and charges, so each result opens its own entry, never a new draft.
// Across dates the same line may be a different purchase. Compare only, never relink it.
export function purchaseLineReview(entry,draft){
  if(entry.balju_line&&entry.kind==="purchase")return tradeLineReview(entry,draft);
}

export function saleLineReview(entry,draft){
  if((entry.balju_line||entry.movement_id)&&entry.kind==="sale")return tradeLineReview(entry,draft);
}

function tradeLineReview(entry,draft){
  if(entry.reversal_id||!["posted","draft"].includes(entry.state)||
      !draft.party||draft.party!==entry.party_id||!draft.sku||draft.sku!==entry.sku_id||
      !/^[1-9]\d{0,7}$/.test(draft.qty)||entry.quantity!==Number(draft.qty)||
      !/^[1-9]\d{0,11}$/.test(draft.price)||!/^\d{1,12}$/.test(draft.tax)||
      ![entry.price,entry.tax,entry.gross].every(Number.isSafeInteger))return;
  const price=BigInt(draft.price)-BigInt(entry.price),tax=BigInt(draft.tax)-BigInt(entry.tax);
  const gross=BigInt(draft.qty)*BigInt(draft.price)+BigInt(draft.tax)-BigInt(entry.gross);
  return {price,tax,gross,same:price===0n&&tax===0n&&gross===0n};
}

// Only for rows matched by matchingTradeSources. A duplicate can differ
// from a historical slip by the adjustment, even with identical supply.
export function tradeRoundingDifference(entry,tax){
  if(!Number.isSafeInteger(entry.tax)||!/^\d{1,12}$/.test(tax))return "";
  const delta=Number(tax)-entry.tax;
  return delta?"10원 반올림 기준 중복 · 입력값 − 기존 전표 · 세액 "+(delta>0?"+":"")+money(delta)+"원":"";
}

function duplicateReview(entry,tax){
  return (tradeRoundingDifference(entry,tax)||"거래일과 품목·수량·단가·세액 일치")+" · 중복 여부 확인 · 수기 저장 차단";
}

function reviewLabel(review){
  const delta=n=>(n>0n?"+":"")+money(n)+"원";
  return review.same?"동일 품목·수량·단가·세액 · 중복 여부 확인":
    "입력값 − 연결 전표 · 단가 "+delta(review.price)+" · 세액 "+delta(review.tax)+" · 합계 "+delta(review.gross);
}

function tradePartyMatches(db,fresh,partyId,kind,requireSide=false){
  const party=uniqueRecord(db.parties,partyId),now=uniqueRecord(fresh.parties,partyId);
  return !!party&&!!now&&(party.trade_side===kind||(!requireSide&&!party.trade_side))&&
    now.code===party.code&&now.name===party.name&&now.trade_side===party.trade_side;
}

export function tradeLinkSnapshotMatches(db,fresh,partyId,skuId,kind){
  if(priceAccessError(db,fresh)||!fresh.finance||!trades.includes(kind))return false;
  return tradePartyMatches(db,fresh,partyId,kind)&&(!skuId||!productChanged(db,fresh,skuId));
}

function uniqueEntryIds(entries,field="id"){
  if(!Array.isArray(entries))return false;
  const ids=new Set();
  for(const row of entries){
    const id=row?.[field];
    if(!id||ids.has(id))return false;
    ids.add(id);
  }
  return true;
}

const invalidEntryIds="전표 식별자가 누락되거나 중복됐습니다. 다시 조회하세요.";

function linkReviewError(finance){
  if(!uniqueEntryIds(finance.entries))return invalidEntryIds;
  if(!validClosingPeriods(finance.closedPeriods))return "정산 마감 기간을 확인하지 못했습니다. 다시 조회하세요.";
  return "";
}

export function tradeRefreshError(db,fresh,party,kind,rows){
  if(!party)return "거래처를 선택하세요.";
  if(!rows.length||!rows.every(row=>tradeLinkSnapshotMatches(db,fresh,party,row.sku,kind)))
    return "권한·거래처·품목 확인 필요 · 장부를 다시 조회하세요.";
  return linkReviewError(fresh.finance);
}

export function purchaseSnapshotMatches(db,fresh,partyId,skuId){
  return tradeLinkSnapshotMatches(db,fresh,partyId,skuId,"purchase");
}

export function purchaseLinkTotals(records){
  const totals={"확정":0n,"초안":0n,"취소":0n};
  for(const {state,entry} of records)totals[state]+=BigInt(entry.gross);
  return Object.entries(totals).map(([state,value])=>state+" "+money(value)+"원").join(" · ");
}

// Feed-backed returns without a movement belong to the original ledger line.
// Never assign them to a warehouse recovery or infer one from the order number.
export function linkedLedgerReturns(entries){
  const records=originalReturns(new Map(entries.map(e=>[e.id,e])));
  return source=>linkedReturnRows(records,source);
}

function linkedReturnRows(records,source){
  if(!source?.id||source.state!=="posted"||source.reversal_id||source.movement_id||
     !source.balju_order||!source.balju_line||!source.sku_id)return [];
  return (records.get(source.id)||[]).flatMap(({row})=>
    !row.reversal_id&&!row.movement_id?[row]:[]);
}

export function linkedReturnRoom(source,returns){
  if(!returns.length)return "";
  let posted=0,draft=0;
  const invalid="반품 수량 확인 필요";
  if(!Number.isSafeInteger(source.quantity)||source.quantity<=0)return invalid;
  for(const row of returns){
    if(!Number.isSafeInteger(row.quantity)||row.quantity<=0)return invalid;
    if(row.state==="posted")posted+=row.quantity;
    else draft+=row.quantity;
  }
  const left=source.quantity-posted-draft;
  if(left<0)return invalid;
  const kind=source.kind==="sale"?"반입":"반출";
  return "원전표 "+money(source.quantity)+" − "+kind+" 확정 "+money(posted)+
    (draft?" − 초안 "+money(draft):"")+" = 장부상 "+kind+" 가능 "+money(left);
}

function linkedReturnCaption(source,returns,unit){
  const label=linkedReturnRoom(source,returns);
  return label?label+(label.endsWith("필요")?"":unit||"")+" · 재고 수불과 별도":"";
}

// Index once per lookup. A historical price stays fixed, but returns against that exact line may change.
export function draftReturnReview({entries,products}){
  const byId=new Map(entries.map(row=>[row.id,row]));
  if(byId.size!==entries.length||byId.has(null)||byId.has(undefined)||byId.has("")){
    const unknown=()=>"반품 수량 확인 필요";
    return {linked:unknown,price:unknown,priceRoom:unknown,priceIssue:()=>invalidEntryIds};
  }
  const inconsistent=new Set();
  const records=originalReturns(byId,inconsistent);
  const units=new Map(products.map(item=>[item.id,item.unit]));
  // A historical quantity and price can come from different lines. Include
  // credits with stock movements here, unlike the separate ledger-only check.
  function priceRoom(source){
    if(!source||priceLineIssue(source,byId.get(source.id)))return "";
    if(inconsistent.has(source.id))return "반품 수량 확인 필요";
    const active=records.get(source.id)?.filter(item=>!item.row.reversal_id).map(item=>item.row);
    if(!active?.length)return "";
    const room=linkedReturnRoom(source,active);
    return room.endsWith("필요")?room:room+(units.get(source.sku_id)||"")+" (조회 기준)";
  }
  function linked(source){
    if(!sameVoucherSource(source,byId.get(source?.id)))return "";
    return linkedReturnCaption(source,linkedReturnRows(records,source),units.get(source.sku_id));
  }
  function price(source){
    if(!sameVoucherSource(source,byId.get(source?.id)))return "";
    if(inconsistent.has(source.id))return "반품 수량 확인 필요";
    const rows=records.get(source.id);
    if(!rows)return "";
    return priceReturnNote(source,returnAllocations(rows.map(item=>item.row)).get(source.id));
  }
  return {linked,price,priceRoom,priceIssue:source=>priceLineIssue(source,byId.get(source.id))};
}

function linkedReturnDetails(source,returns,unit,openHistory,dialog=true){
  const block=document.createElement("div");
  block.className="linkedReturns";
  block.textContent=linkedReturnCaption(source,returns,unit);
  for(const row of returns){
    const button=document.createElement("button");
    button.type="button";
    if(dialog)button.setAttribute("aria-haspopup","dialog");
    const kind=row.kind==="sale_return"?"반입":"반출";
    button.innerHTML=`<span><span${kind==="반입"?' data-trade-tone="return"':""}>${kind}</span> ${row.state==="posted"?"확정":"초안"} · ${esc(row.reference)} · ${esc(row.trade_date)} · ${money(row.quantity)}${esc(unit||"")}</span>`+
      amountHTML(-BigInt(row.gross),true);
    button.onclick=()=>openHistory(row.id);
    block.append(button);
  }
  return block;
}

export function purchaseNet(records){
  let posted=0n,draft=0n,gross=0n;
  for(const {entry,state,returns} of records){
    if(state!=="확정")continue;
    gross+=BigInt(entry.gross);
    for(const row of returns){
      if(row.state==="posted")posted+=BigInt(row.gross);
      else draft+=BigInt(row.gross);
    }
  }
  return "확정 반출 "+money(posted)+"원 · 순매입 "+money(gross-posted)+"원 · 반출 초안 "+money(draft)+"원";
}

function previewPurchaseLinks(party,records){
  const modal=document.createElement("dialog");
  modal.id="purchasePreview";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-label","매입 전표 대조 미리보기");
  modal.style.overflowWrap="anywhere";
  modal.innerHTML=`<h2>매입 전표 대조 미리보기</h2>
    <p>${esc(partyLabel(party))} · 내부 검토용 · 반출 차감 전 · 발주서 발행 및 전송 없음</p>
    <div class="buttons">
      <label><input type="checkbox" name="hideAmount" checked> 단가·금액·세액 숨김</label>
      <label><input type="checkbox" name="hideQty"> 수량 숨김</label>
    </div>
    <p role="status"></p><div class="pickerList" tabindex="0"></div>
    <div class="buttons"><button type="button" data-prev>이전</button>
      <button type="button" data-next>다음</button><button type="button" data-close>닫기</button></div>`;
  const get=selector=>modal.querySelector(selector);
  const prev=get("[data-prev]"),next=get("[data-next]"),list=get(".pickerList");
  const size=50,totals=purchaseLinkTotals(records);
  let start=0;
  function draw(){
    const amounts=!get("[name=hideAmount]").checked,qty=!get("[name=hideQty]").checked;
    const rows=records.slice(start,start+size);
    prev.disabled=start===0;
    next.disabled=start+size>=records.length;
    prev.hidden=next.hidden=records.length<=size;
    get("[role=status]").innerHTML="검색 전체 "+money(records.length)+"건 · "+(start+1)+"~"+(start+rows.length)+
      "건"+(amounts?" · "+highlightWon(totals):"");
    list.innerHTML=rows.map(({entry:e,state,productLabel})=>
      `<p data-line><strong>${esc(e.trade_date)} · ${esc(e.reference)} · ${state}</strong><br>
        주문 ${esc(e.balju_order||"미확인")} · 주문행 ${esc(e.balju_line)}<br>${esc(productLabel)}
        ${qty?`<span data-qty> · 수량 ${money(e.quantity)}</span>`:""}
        ${amounts?`<br>단가 ${amountHTML(e.price,true)} · 공급가액 ${amountHTML(BigInt(e.gross)-BigInt(e.tax),true)} · 세액 ${amountHTML(e.tax,true)} · 합계 <strong>${amountHTML(e.gross,true)}</strong>`:""}</p>`
    ).join("");
    list.scrollTop=0;
  }
  modal.onchange=draw;
  prev.onclick=()=>{start-=size;draw();list.focus();};
  next.onclick=()=>{start+=size;draw();list.focus();};
  get("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  draw();
  modal.showModal();
}

function purchaseLinks(db,api,fields,snapshot,onRefresh){
  const party=db.parties.find(p=>p.id===fields.party.value);
  if(!party||party.trade_side==="sale"||fields.kind.value!=="purchase"||
      document.querySelector("dialog[open]:not(#moneyDialog)"))return;
  const day=fields.date.value,skuId=fields.sku.value;
  const draft={party:party.id,sku:skuId,qty:fields.qty.value,price:fields.price.value,tax:fields.tax.value};
  const inputScope={kind:"purchase",party_id:party.id,sku_id:skuId,trade_date:day};
  const compareDay=!!tradeWeekday(day);
  function links(data){
    const products=new Map(data.finance.products.map(p=>[p.id,p]));
    const returnsFor=linkedLedgerReturns(data.finance.entries);
    return data.finance.entries.filter(e=>e.party_id===party.id&&e.kind==="purchase"&&
      e.balju_line&&["posted","draft"].includes(e.state)).map(entry=>{
      const sku=products.get(entry.sku_id);
      const state=entry.reversal_id?"취소":entry.state==="draft"?"초안":"확정";
      const item=sku?[sku.code,sku.name,sku.unit].filter(Boolean).join(" · "):entry.memo;
      const text=[entry.trade_date,state,entry.reference,entry.balju_order,entry.balju_line,item,entry.memo];
      const valid=!!tradeWeekday(entry.trade_date);
      if(valid)text.push("전표일"+entry.trade_date,"전표일"+entry.trade_date.replaceAll("-",""));
      const timing=!compareDay||!valid?"":entry.trade_date===day?"sameDay":entry.trade_date<day?"beforeDay":"afterDay";
      const duplicate=Boolean(matchingTradeSource([entry],inputScope,draft.qty,draft.price,draft.tax));
      const returns=returnsFor(entry);
      for(const r of returns)text.push(r.reference,r.trade_date);
      return {entry,state,item,unit:sku?.unit,returns,productLabel:sku?item:"품목 미확인",text,timing,duplicate,review:purchaseLineReview(entry,draft)};
    }).sort((a,b)=>b.entry.trade_date.localeCompare(a.entry.trade_date));
  }
  let data=snapshot,records=data?links(data):[];
  const modal=document.createElement("dialog");
  modal.id="purchaseLinks";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-label","발주모아 매입 연결 내역");
  modal.innerHTML=`<h2>발주모아 매입 연결 내역</h2>
    <p>${esc(partyLabel(party))} · 입력 중인 거래일 ${esc(day||"미입력")}</p>
    <div class="pickerFields"><label>주문번호 · 주문행 · 전표 · 전표일 · 품목 · 단위 · 적요<input type="search" autofocus></label>
      <label>조회 조건<select><option value="">전체</option>
        ${skuId?'<option value="sku">동일 품목</option>':""}
        ${skuId&&day?'<option value="duplicate">중복 저장 차단 대상</option>':""}
        ${skuId?'<option value="compare">동일 품목·수량 대조</option><option value="difference">단가·세액·합계 차이</option>':""}
        ${compareDay?'<option value="day">거래일 다름</option><option value="sameDay">거래일 같음</option><option value="beforeDay">입력 거래일 이전</option><option value="afterDay">입력 거래일 이후</option>':""}
        <option value="returned">반출 연결</option>
        <option>초안</option><option>확정</option><option>취소</option></select></label></div>
    <div class="pickerFields">
      <label>주문번호<input name="baljuOrder" type="search" placeholder="전체 번호 일치" autocomplete="off"></label>
      <label>주문행<input name="baljuLine" type="search" placeholder="고유번호 전체 일치" autocomplete="off"></label>
      <label>전표 합계 (세액 포함)<input name="entryGross" type="search" inputmode="numeric" placeholder="원 단위 정확히 일치" autocomplete="off"></label>
    </div>
    <p role="status"></p><div class="pickerList"></div>
    <div class="buttons"><button type="button" data-refresh>다시 조회</button>
      <button type="button" data-purchase-preview aria-haspopup="dialog" disabled>대조 미리보기</button>
      <button type="button" data-prev>이전</button><button type="button" data-next>다음</button>
      <button type="button" data-close>닫기</button></div>`;
  const query=modal.querySelector("input"),scope=modal.querySelector("select");
  const list=modal.querySelector(".pickerList"),status=modal.querySelector("[role=status]");
  const prev=modal.querySelector("[data-prev]"),next=modal.querySelector("[data-next]");
  const size=50;
  let start=0;
  const refresh=modal.querySelector("[data-refresh]");
  const duplicateOption=scope.querySelector('[value="duplicate"]');
  const gross=modal.querySelector('[name="entryGross"]');
  const preview=modal.querySelector("[data-purchase-preview]");
  const order=modal.querySelector('[name="baljuOrder"]'),line=modal.querySelector('[name="baljuLine"]');
  refresh.onclick=async()=>{
    if(refresh.disabled)return;
    refresh.disabled=query.disabled=scope.disabled=order.disabled=line.disabled=gross.disabled=true;
    preview.disabled=true;
    preview.onclick=null;
    list.replaceChildren();
    prev.hidden=next.hidden=true;
    if(duplicateOption)duplicateOption.textContent="중복 저장 차단 대상";
    status.textContent="연결 전표를 다시 조회하고 있습니다.";
    try{
      const fresh=await api();
      if(!modal.open)return;
      if(!purchaseSnapshotMatches(db,fresh,party.id,skuId))
        throw Error("조회 권한 또는 거래처·품목이 변경되었습니다. 입력 창을 닫고 다시 조회하세요.");
      const issue=linkReviewError(fresh.finance);
      if(issue)throw Error(issue);
      records=links(fresh);
      data=fresh;
      onRefresh(fresh);
      query.disabled=scope.disabled=order.disabled=line.disabled=gross.disabled=false;
      render();
      query.focus();
    }catch(error){
      if(!modal.open)return;
      onRefresh(null);
      records=[];
      status.textContent=error.message;
    }finally{refresh.disabled=false;}
  };
  function render(offset){
    if(query.disabled)return;
    if(duplicateOption)duplicateOption.textContent="중복 저장 차단 대상 ("+records.filter(r=>r.duplicate).length+"건)";
    const matches=ledgerMatcher(query.value);
    const identity=baljuIdentityMatcher({baljuOrder:order.value,baljuLine:line.value});
    const value=gross.value.trim();
    preview.disabled=true;
    preview.onclick=null;
    if(value&&!wholeWonInput(value)){
      list.replaceChildren();
      prev.hidden=next.hidden=true;
      status.textContent="전표 합계는 원 단위 숫자만 입력하세요. 예시 12,500";
      return;
    }
    const amount=value?Number(value.replaceAll(",","")):null;
    const found=records.filter(({entry,state,text,review,duplicate,timing,returns})=>
      (amount===null||entry.gross===amount)&&identity(entry)&&matches(text)&&(!scope.value||
      scope.value==="duplicate"&&duplicate||scope.value==="returned"&&returns.length||
      scope.value==="compare"&&review||scope.value==="difference"&&review&&!review.same||
      scope.value===state||scope.value==="sku"&&entry.sku_id===skuId||
      scope.value===timing||scope.value==="day"&&timing&&timing!=="sameDay"));
    if(found.length){
      preview.disabled=false;
      preview.onclick=()=>previewPurchaseLinks(party,found);
    }
    start=Number.isInteger(offset)&&offset>=0&&offset<found.length?offset:0;
    prev.hidden=next.hidden=found.length<=size;
    prev.disabled=!start;
    next.disabled=start+size>=found.length;
    const range=prev.hidden?"":" 중 "+(start+1)+"~"+Math.min(found.length,start+size)+"건";
    status.textContent=found.length+"건"+range+" · "+historyTime(data.asOf)+" 기준 · 검색 전체 전표액 · ";
    status.insertAdjacentHTML("beforeend",highlightWon(purchaseLinkTotals(found)+" · 반출 차감 전"+
      (found.some(r=>r.returns.length)?" · "+purchaseNet(found):""))+" · 선택하면 이력만 열립니다.");
    list.replaceChildren();
    for(const {entry:e,state,item,review,duplicate,timing,unit,returns} of found.slice(start,start+size)){
      const button=document.createElement("button");
      button.type="button";
      const diff=timing==="beforeDay"?" · 거래일 다름 (이전)":timing==="afterDay"?" · 거래일 다름 (이후)":"";
      button.innerHTML=`<span><strong>${esc(e.reference)} · ${state} · ${amountHTML(e.gross,true)}</strong><br>
        ${esc(e.trade_date)}${diff} · ${esc(item)}<br>주문 ${esc(e.balju_order)} · 주문행 ${esc(e.balju_line)}</span>`;
      const info=button.querySelector("span");
      if(e.memo?.trim()&&item!==e.memo)info.append(document.createElement("br"),"전표 적요 · "+e.memo.trim());
      info.insertAdjacentHTML("beforeend","<br>수량 "+money(e.quantity)+" · 단가 "+amountHTML(e.price,true)+
        " · 세액 "+amountHTML(e.tax,true));
      info.insertAdjacentHTML("beforeend",bookingAdjustment(e,true));
      if(duplicate||review){
        const line=document.createElement("small");
        line.textContent=duplicate?duplicateReview(e,draft.tax):reviewLabel(review);
        line.innerHTML=highlightWon(line.innerHTML);
        info.append(document.createElement("br"),line);
      }
      button.onclick=()=>showEntryHistory(data,api,e.id);
      list.append(button);
      if(returns.length)list.append(linkedReturnDetails(e,returns,unit,id=>showEntryHistory(data,api,id)));
    }
    list.scrollTop=0;
  }
  for(const field of [query,order,line,gross]){
    bindSearchInput(field,render);
    field.onfocus=()=>bindLookupSteps(field,list,"button",()=>false);
    field.addEventListener("keydown",e=>{
      if(e.key==="Escape"&&!e.isComposing&&e.keyCode!==229){e.preventDefault();modal.close();}
    });
  }
  scope.onchange=render;
  prev.onclick=()=>{render(start-size);list.firstElementChild?.focus();};
  next.onclick=()=>{render(start+size);list.firstElementChild?.focus();};
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  if(data)render();
  modal.showModal();
  if(!data)refresh.click();
}

function saleTimestamp(value){
  if(typeof value!=="string"||!tradeWeekday(value.slice(0,10)))return null;
  const time=Date.parse(value);
  return Number.isFinite(time)?time:null;
}
function saleOrderDay(order){
  const stamp=saleTimestamp(order.created_at);
  return stamp===null?"":historyTime(stamp).slice(0,10);
}

// The shipment balance is independent of both warehouse availability and
// the quantity of earlier recoveries still awaiting a ledger entry.
export function saleReturnableUnits({order,composition}){
  const {quantity,shipped,returned,remaining}=order;
  if(composition===null||![quantity,shipped,returned,remaining].every(n=>Number.isSafeInteger(n)&&n>=0)||
    quantity===0||shipped+remaining>quantity||returned>shipped)return null;
  return orderReturnLimit(order);
}

export function saleReturnableText(row){
  const units=saleReturnableUnits(row);
  if(units===null)return "반품 가능 수량 확인 필요";
  const {composition,sku}=row;
  const text=(composition?"품목 ":"")+"반품 가능 "+money(units)+sku.unit;
  if(!composition||!units)return text;
  const {back,per}=composition;
  if(!back)return text+" · 세트 반품 불가";
  const loose=units-back*per;
  return loose?text+" · "+money(back)+"세트 반품 시 "+money(loose)+sku.unit+" 남음":text;
}

const saleLookupFields=[
  ["day",r=>saleTimestamp(r.order.created_at),"수주일"],
  ["due",r=>r.order.ship_by||null,"요망일"],
  ["line",r=>r.order.line_ref,"주문행"],
  ["name",r=>r.sku.name,"품목명"],
  ["warehouse",r=>r.stock.warehouse,"창고"],
  ["quantity",r=>r.order.quantity,"주문 수량"],
  ["shipped",r=>r.order.shipped,"출고 수량"],
  ["remaining",r=>r.order.remaining,"미출고 잔량"],
  ["cancelled",r=>r.order.quantity-r.order.shipped-r.order.remaining,"취소 수량"],
  ["returned",r=>r.order.returned,"회수 수량"],
  ["returnable",saleReturnableUnits,"반품 잔량"]
];
export function saleLookupOrder(value){
  return lookupOrder(saleLookupFields,value);
}

// A kit invoice can appear under several components and a shipment can
// be visible through multiple links. Only count each ERP entry once.
// A kit's parent is billed once. Only posted, original-line credits
// reduce its net sale. Physical return capacity stays on the components.
export function parentSaleBalance({bills,quantity,gross},returns){
  if(bills.some(e=>e.state!=="posted"))return "본품 매출 초안 · 순매출 미반영";
  let credit=0n,posted=0,draft=0;
  const left=new Map(bills.map(e=>[e.id,e.quantity]));
  for(const row of returns){
    const room=left.get(row.target_id);
    if(!room||!Number.isSafeInteger(row.quantity)||row.quantity<=0||row.quantity>room||
       !Number.isSafeInteger(row.gross)||row.gross<0)return "본품 반입 전표 확인 필요";
    left.set(row.target_id,room-row.quantity);
    if(row.state==="draft")draft+=row.quantity;
    else{
      credit+=BigInt(row.gross);
      posted+=row.quantity;
    }
  }
  return "본품 매출 확정 "+money(quantity)+"세트 · 반입 확정 "+money(posted)+"세트"+
    (draft?" · 반입 초안 "+money(draft)+"세트":"")+" · 순매출 "+money(quantity-posted)+"세트 "+
    money(gross-credit)+"원";
}

export function setParentVouchers(db,selected,openEntry){
  if(!selected.balju_order||!selected.component_line)return;
  const item=saleOrderRows(db,selected.party_id).find(({order})=>
    order.id===selected.id&&order.component_id===selected.component_id&&
    order.balju_order===selected.balju_order&&order.component_line===selected.component_line&&
    order.component_parent===selected.component_parent);
  if(!item?.setSale)return;
  const {setSale}=item,returnsFor=linkedLedgerReturns(db.finance.entries);
  const returns=setSale.bills.flatMap(returnsFor);
  const panel=document.createElement("div");
  panel.className="parentVouchers";
  panel.innerHTML="<strong>"+highlightWon(parentSaleBalance(setSale,returns))+"</strong>"+
    "<small>장부 기준 · 구성품 반품 가능 수량과 별도</small>";
  for(const bill of setSale.bills){
    const button=document.createElement("button");
    button.type="button";
    button.innerHTML='<span><span data-trade-tone="sale">매출</span> '+(bill.state==="draft"?"초안":"확정")+
      " · "+esc(bill.reference)+" · "+money(bill.quantity)+"세트</span>"+amountHTML(bill.gross,true);
    button.onclick=()=>openEntry(bill.id);
    panel.append(button);
    const linked=returns.filter(r=>r.target_id===bill.id);
    if(linked.length)panel.append(linkedReturnDetails(bill,linked,"세트",openEntry,false));
  }
  return panel;
}

export function saleLookupTotals(rows){
  const seen=new Set();
  const totals={posted:{sale:0n,sale_return:0n},draft:{sale:0n,sale_return:0n}};
  for(const row of rows){
    const bills=[...row.imported,...(row.setSale?.bills||[]),...(row.ledgerReturns||[]),...row.events.flatMap(event=>event.bills)];
    for(const bill of bills){
      if(bill.reversal_id||!["sale","sale_return"].includes(bill.kind)||!["posted","draft"].includes(bill.state))continue;
      if(!bill.id||!Number.isSafeInteger(bill.gross)||bill.gross<0)return "연결 전표 금액 확인 필요";
      if(seen.has(bill.id))continue;
      seen.add(bill.id);
      totals[bill.state][bill.kind]+=BigInt(bill.gross);
    }
  }
  if(!seen.size)return "";
  const {posted,draft}=totals;
  return "연결 전표 "+money(seen.size)+"건 · 확정 매출 "+money(posted.sale)+"원 · 반입 "+money(posted.sale_return)+
    "원 · 순매출 "+money(posted.sale-posted.sale_return)+"원 · 초안 매출 "+money(draft.sale)+"원 · 반입 "+money(draft.sale_return)+"원";
}

export function saleOrderIdentityMatcher(filters){
  if(!filters.baljuOrder?.trim()&&!filters.baljuLine?.trim())return ()=>true;
  const matches=baljuIdentityMatcher(filters);
  return order=>{
    if(!order.balju_order)return false;
    const component=order.component_id||order.component_line||order.component_parent;
    return matches({balju_order:order.balju_order,balju_line:component?order.component_line:order.line_ref});
  };
}

export function saleMovementDay(move,day){
  const label=move.operation==="ship"?"출고일":"회수일";
  const date=move.moved_on;
  const stamp=saleTimestamp(move.created_at);
  const recorded=stamp===null?"기록 시각 미확인":historyTime(stamp).slice(0,16);
  const valid=!!tradeWeekday(date);
  const different=valid&&!!tradeWeekday(day)&&date!==day;
  const text=label+" "+(valid?date:"미확인")+(different?" · 거래일과 다름":"");
  return {different,text,recorded};
}

export function saleLookupDates({order,events}){
  const fields=[];
  function include(label,day){
    if(typeof day==="string"&&tradeWeekday(day))fields.push(label+day,label+day.replaceAll("-",""));
  }
  include("수주일",saleOrderDay(order));
  include("요망일",order.ship_by);
  for(const {move} of events)
    include(move.operation==="ship"?"출고일":"회수일",move.moved_on);
  return fields;
}

// Keep the seven-day candidate check separate from a definitive order-line or shipment match.
export function fileDraftCandidates(entries,source,party,date){
  const {side,row,sku}=source,day=Date.parse(date);
  if(!party||!Number.isFinite(day))return [];
  // An ERP draft may round up while the file keeps its exact total.
  const limit=Math.max(row[side].amount,Math.round(row[side].amount/10)*10);
  return entries.filter(e=>e.kind===side&&["draft","posted"].includes(e.state)&&
    !e.balju_line&&!e.balju_link&&!e.reversal_id&&e.sku_id===sku.id&&e.party_id===party&&
    e.quantity<=row.qty&&e.gross<=limit&&Math.abs(Date.parse(e.trade_date)-day)<=7*86400000);
}

export function fileReviewTokens(matches){
  return matches.map(e=>e.id+":"+e.state).sort();
}

// Compare one candidate at its own quantity. Candidates are alternatives, not
// allocations, and a rounded match does not prove they came from this order.
export function fileCandidateComparison({row,side},entry){
  const file=row[side],qty=entry.quantity;
  if(!file?.ok||![file.price,file.amount,row.qty,qty,entry.gross].every(n=>Number.isSafeInteger(n)&&n>0)||
     qty>row.qty||BigInt(file.price)*BigInt(row.qty)!==BigInt(file.amount))return "원본 단가와 수량 확인 필요";
  const expected=BigInt(file.price)*BigInt(qty),gross=BigInt(entry.gross);
  const scope=qty===row.qty?"전체 수량":"일부 수량";
  if(expected===gross)return scope+" · 같은 수량의 원본 금액과 일치";
  const delta=gross-expected;
  const rounded=gross===(expected+5n)/10n*10n;
  return scope+" · 같은 수량 원본 "+money(expected)+"원 대비 "+(delta>0n?"+":"")+money(delta)+"원"+
    (rounded?" · 10원 반올림 계산과 일치":"");
}

function bindFileCandidates(form,source,payload){
  const note=form.querySelector("#candidateNote"),reason=form.elements.separateReason;
  const prompt=note.querySelector("[data-reason-prompt]"),confirm=note.querySelector("[data-review-reason]");
  const more=note.querySelector("details"),extra=more.querySelector("div");
  const unit=source.sku.unit||"";
  function renderCandidates(target,rows){
    target.replaceChildren(...rows.map(entry=>{
      const line=document.createElement("div");
      line.dataset.fileCandidate="";
      const label=(entry.state==="posted"?"확정 ":"초안 ")+entry.reference+" · "+entry.trade_date;
      line.innerHTML="<strong>"+esc(label)+"</strong> · "+money(entry.quantity)+esc(unit)+
        " × "+amountHTML(entry.price,true)+" + 세액 "+amountHTML(entry.tax,true)+
        " = <strong>"+amountHTML(entry.gross,true)+"</strong><br><small>"+
        reviewMoneyHTML(fileCandidateComparison(source,entry))+"</small>";
      return line;
    }));
  }
  let previous,context,accepted,lastValue="";
  function validate(){
    const value=reason.value.trim();
    const stale=!reason.disabled&&!!value&&accepted!==context;
    prompt.hidden=!stale;
    if(stale)reason.setAttribute("aria-describedby","reasonPrompt");
    else reason.removeAttribute("aria-describedby");
    reason.setCustomValidity(stale?"변경된 후보를 확인하고 사유를 수정하거나 ‘현재 사유 사용’을 누르세요.":
      !reason.disabled&&!value?"별도 거래 사유를 입력하세요.":"");
  }
  reason.addEventListener("input",()=>{
    const value=reason.value.trim();
    if(!reason.disabled&&value!==lastValue)accepted=context;
    lastValue=value;
    validate();
  });
  confirm.onclick=()=>{
    if(prompt.hidden||reason.disabled)return;
    accepted=context;
    validate();
    reason.focus();
  };
  return (data,party,date)=>{
    if(previous?.data===data&&previous?.party===party&&previous?.date===date)return;
    previous={data,party,date};
    const matches=fileDraftCandidates(data?.finance.entries||[],source,party,date);
    payload.reviewedCandidates=fileReviewTokens(matches);
    context=JSON.stringify([party,date,payload.reviewedCandidates]);
    note.hidden=reason.disabled=!matches.length;
    reason.required=!!matches.length;
    validate();
    more.open=false;
    more.hidden=matches.length<=5;
    extra.textContent="";
    const summary=note.querySelector("p"),list=note.querySelector("[data-file-candidates]");
    summary.textContent="";
    list.replaceChildren();
    if(!matches.length)return;
    summary.textContent="거래일 전후 7일 이내 기존 전표 후보 "+matches.length+"건 · 주문 수량 "+
      money(source.row.qty)+unit+". 같은 거래면 기존 전표를 먼저 확인하세요.";
    renderCandidates(list,matches.slice(0,5));
    if(!more.hidden){
      more.querySelector("summary").textContent="나머지 후보 "+(matches.length-5)+"건 보기";
      more.ontoggle=()=>{
        if(more.open&&!extra.childElementCount)renderCandidates(extra,matches.slice(5));
      };
    }else more.ontoggle=null;
  };
}

export function shipmentRefreshError(db,fresh,target){
  if(!fresh.permissions.includes("erp_view"))return "출고 조회 권한을 확인하세요.";
  const move=fresh.fulfilment?.find(m=>m.action_id===target.action_id);
  const order=fresh.orders?.find(o=>o.id===target.reservation_id);
  const prior=db.orders?.find(o=>o.id===target.reservation_id);
  if(!move||!order||move.operation!=="ship"||order.party_id!==target.party_id||
      order.line_ref!==target.line_ref||["reservation_id","party_id","sku_id","quantity","moved_on","line_ref"]
        .some(key=>move[key]!==target[key])||
      prior&&["stock_id","balju_order","component_id","component_line","component_parent"].some(key=>order[key]!==prior[key]))
    return "출고 정보가 변경되었습니다. 주문행과 창고를 다시 확인하세요.";
  return "";
}

export function originConflictText(data,source,shipment,party){
  const kind=source?.side||"sale",sku=source?.sku.id||shipment.sku_id;
  const row=source?.row,orders=data.orders||[];
  const order=shipment?orders.find(o=>o.id===shipment.reservation_id):null;
  const uid=row?.uid||(order?.balju_order&&(order.component_line||order.line_ref));
  const number=row?.order||order?.balju_order;
  const movements=new Set();
  if(shipment)movements.add(shipment.action_id);
  if(row&&kind==="sale"){
    // A component dispatch belongs to the imported parent, not to the current kit recipe.
    const ids=new Set();
    for(const o of orders){
      if(!o.balju_order||(o.component_line||o.line_ref)!==uid)continue;
      if(o.balju_order!==number)return "예약의 주문번호와 원본 주문행이 다릅니다. 발주모아 연결 내역을 확인하세요.";
      ids.add(o.id);
    }
    for(const m of data.fulfilment||[])if(m.operation==="ship"&&ids.has(m.reservation_id))movements.add(m.action_id);
  }
  const matches=data.finance.entries.filter(e=>e.kind===kind&&!e.reversal_id&&["posted","draft"].includes(e.state)&&
    ((uid&&e.balju_line===uid)||movements.has(e.movement_id)));
  if(!matches.length)return "";
  if(matches.some(e=>e.party_id!==party||e.sku_id!==sku||(e.balju_line&&
      (e.balju_order!==number||e.balju_line!==uid))))
    return "연결된 전표의 거래처·품목 또는 주문 정보가 다릅니다. 기존 연결 내역을 확인하세요.";
  const first=matches[0];
  return (shipment?"선택한 출고":"원본 주문행")+"에 이미 연결된 전표가 있습니다. "+
    (first.state==="draft"?"초안 ":"확정 ")+first.reference+(matches.length>1?" 외 "+(matches.length-1)+"건":"")+
    " · 기존 전표를 확인하세요.";
}

export function shipmentSourceWarning(order,target,stockId){
  if(!order)return "기존 수주를 찾지 못했습니다. 매출처와 품목을 다시 확인하세요.";
  if(order.balju_order)return "발주모아 연동 주문으로 변경되어 조회만 가능합니다. 연동 전표를 확인하세요.";
  if(order.component_id||order.component_line||order.component_parent)
    return "세트 구성품으로 변경되어 조회만 가능합니다. 본품 전표를 확인하세요.";
  if(order.line_ref!==target.line_ref)return "주문행이 변경되었습니다. 주문행과 출고 내역을 다시 확인하세요.";
  if(order.stock_id!==stockId)return "출고 재고가 변경되었습니다. 창고와 품목을 다시 확인하세요.";
  return "";
}

export function shipmentDateWarning(periods,party,date,shipped){
  if(!validClosingPeriods(periods))return "정산 마감 기간을 확인하지 못했습니다. 다시 조회하세요.";
  if(!tradeWeekday(shipped))return "출고일을 확인하지 못했습니다. 다시 조회하세요.";
  return tradeDateReview(periods,party,"sale",date,shipped).warning;
}

export function saleLookupAvailable(data){
  return Array.isArray(data?.permissions)&&data.permissions.includes("erp_view")&&data.permissions.includes("erp_finance_view")&&
    [data.stock,data.orders,data.fulfilment,data.finance?.entries,data.finance?.products].every(Array.isArray);
}

function saleOrderLookup(db,api,context,snapshot,onRefresh,openShipment){
  if(document.getElementById("saleOrderLookup")||!context())return;
  const {partyId,skuId,day,draft}=context();
  const compareDay=!!tradeWeekday(day);
  const party=db.parties.find(p=>p.id===partyId);
  if(!party||party.trade_side==="purchase")return;
  const modal=document.createElement("dialog");
  modal.id="saleOrderLookup";
  modal.setAttribute("aria-label","매출처 수주·출고 내역");
  modal.innerHTML=`<h2>수주·출고 내역</h2>
    <p data-caption></p>
    <div class="pickerFields">
      <label>조회 범위<select name="scope">
        <option value="">전체 수주</option><option value="ready">출고 선택 가능</option>
        <option value="open">미출고 잔량</option><option value="linked">연결 전표 있음</option>
        ${skuId&&compareDay?'<option value="duplicate">중복 저장 차단 대상</option>':""}
        <optgroup label="출고 일정">
          <option value="late">기한 경과</option><option value="today">오늘 출고</option>
          <option value="upcoming">출고 예정</option><option value="unset">날짜 미지정</option>
        </optgroup>
        <optgroup label="처리 상태">
          <option value="received">접수 · 출고 전</option><option value="partial">부분 출고</option>
          <option value="shipped">전량 출고 이력</option>
          <option value="return">회수 포함</option><option value="cancel">취소 포함</option>
          <option value="returnable">품목 반품 가능</option>
          <option value="kitReturnable">세트 반품 가능</option>
          <option value="returnOpen">회수 건 · 반입 미배정 잔량</option>
          <option value="returnLinked">회수 건 · 반입 전표 연결</option>
          <option value="returnDraft">회수 건 · 반입 초안 있음</option>
          <option value="returnPosted">회수 건 · 반입 확정 있음</option>
          <option value="returnReview">회수 건 · 배정 확인 필요</option>
          <option value="ledgerReturn">발주모아 원매출 · 장부 반입</option>
        </optgroup>
        ${compareDay?'<option value="orderDayDiff">수주일 다름</option><option value="shipDayDiff">출고일 다름</option><option value="returnDayDiff">회수일 다름</option><option value="dateDiff">전표일 다름</option>':""}
      </select></label>
      <label>정렬<select name="order"><option value="">기본 정렬</option></select></label>
      <label class="lookupQuery">주문번호 · 주문행 · 품목 · 단위 · 창고 · 전표번호 · 전표일 · 적요<input type="search" maxlength="100" placeholder="수주일·요망일·출고일·회수일 예) 요망일20261226" autofocus></label>
      <button type="button" data-refresh>다시 조회</button>
      <label>발주모아 주문번호<input name="baljuOrder" type="search" placeholder="전체 번호 일치" autocomplete="off"></label>
      <label>원주문행<input name="baljuLine" type="search" placeholder="세트는 본품 번호" autocomplete="off"></label>
    </div>
    <p data-tip></p><p role="status"></p>
    <section aria-label="수주 목록"></section>
    <div data-choice hidden></div>
    <div class="buttons"><button data-prev>이전</button><span></span><button data-next>다음</button>
      <button data-close>닫기</button></div>`;
  const get=selector=>modal.querySelector(selector),list=get("section"),status=get("[role=status]");
  const query=get("input"),scope=get("[name=scope]"),choice=get("[data-choice]"),reload=get("[data-refresh]");
  const sort=get("[name=order]"),sortKey="erp.saleOrder.lookupOrder."+db.actor;
  const exactOrder=get("[name=baljuOrder]"),exactLine=get("[name=baljuLine]");
  for(const [key,,label] of saleLookupFields){
    sort.add(new Option(label+" ↑",key));
    sort.add(new Option(label+" ↓","-"+key));
  }
  try{
    if(db.actor!=null)sort.value=saleLookupOrder(localStorage.getItem(sortKey)).key;
  }catch{}
  const prev=get("[data-prev]"),next=get("[data-next]"),pageLabel=get(".buttons span");
  const pageSize=25;
  let data=saleLookupAvailable(snapshot)?snapshot:null,rows=[],page=0,busy=false,picked=null,lookupFailed=false;
  const add=(parent,tag,text)=>{
    const el=document.createElement(tag);
    el.textContent=text;
    parent.append(el);
    return el;
  };
  const current=()=>{
    const now=context();
    return now&&now.partyId===partyId&&now.skuId===skuId&&now.day===day?now:null;
  };
  const editable=()=>current()?.empty;
  function lookupRows(source){
    const items=saleOrderRows(source,partyId,skuId);
    const returnsFor=linkedLedgerReturns(source.finance.entries);
    for(const item of items){
      item.ledgerReturns=(item.setSale?.bills||item.imported).flatMap(returnsFor);
      item.search=item.search.concat(saleLookupDates(item),
        item.ledgerReturns.flatMap(r=>[r.reference,r.memo,r.trade_date,"전표일"+r.trade_date]));
    }
    return items;
  }
  get("[data-caption]").textContent=partyLabel(party)+"　·　거래일 "+(day||"미입력")+
    (skuId?"　·　선택 품목 "+db.finance.products.find(p=>p.id===skuId)?.name:"");
  get("[data-tip]").textContent=editable()?
    "미배정 출고 한 건을 선택해 매출을 작성합니다. 세트·발주모아 연동 주문과 회수된 주문은 조회만 가능합니다.":
    "작성 중인 내용을 유지합니다. 출고 연결은 새 매출에서 거래처를 선택한 직후, 품목과 금액을 입력하기 전에 가능합니다.";
  function pending(value){
    busy=value;
    reload.disabled=value;
    for(const el of [query,exactOrder,exactLine,scope,sort,prev,next,...modal.querySelectorAll("section button,[data-choice] button")])
      el.disabled=value||lookupFailed;
  }
  function clearChoice(){
    choice.hidden=true;
    choice.replaceChildren();
    picked?.setAttribute("aria-expanded","false");
    picked=null;
  }
  function cancelChoice(){
    const prior=picked;
    clearChoice();
    prior?.focus();
  }
  async function update(target=null,date="",selected=null){
    if(busy)return;
    pending(true);
    status.textContent="출고와 전표 연결 상태를 확인하고 있습니다.";
    try{
      const fresh=await api();
      if(!modal.open)return;
      if(!current()||!saleLookupAvailable(fresh)||
          !tradeLinkSnapshotMatches(db,fresh,partyId,skuId,"sale"))
        throw new Error("조회 권한 또는 거래처·품목이 변경되었습니다. 입력 창을 닫고 다시 조회하세요.");
      const issue=linkReviewError(fresh.finance);
      if(issue)throw new Error(issue);
      data=fresh;
      rows=lookupRows(data);
      onRefresh(fresh);
      lookupFailed=false;
      if(target){
        const item=rows.find(r=>r.order.id===target.reservation_id);
        const sourceWarning=shipmentSourceWarning(item?.order,target,selected.order.stock_id);
        if(sourceWarning){
          render();
          status.textContent=sourceWarning;
          return;
        }
        const match=item?.events.find(e=>e.move.action_id===target.action_id&&e.loadable);
        const original=db.finance.products.find(p=>p.id===target.sku_id);
        if(match&&(!original||[original,selected.sku].some(p=>!p||p.id!==item.sku.id||
            p.code!==item.sku.code||p.unit!==item.sku.unit||p.name!==item.sku.name))){
          render();
          status.textContent="품목 또는 단위가 변경되었습니다. 입력 창을 닫고 다시 조회하세요.";
          return;
        }
        const warning=shipmentDateWarning(data.finance.closedPeriods,partyId,date,target.moved_on);
        if(editable()&&match&&tradeWeekday(date)&&date<=kstDate()&&!warning&&
            ["party_id","sku_id","quantity","moved_on","line_ref"].every(k=>match.move[k]===target[k])){
          modal.close();
          openShipment(match.move,date);
          return;
        }
        render();
        status.textContent=warning||"출고 수량 또는 전표 연결 상태가 달라졌습니다. 내역을 다시 확인하세요.";
        return;
      }
      render();
    }catch(error){
      if(!modal.open)return;
      onRefresh(null);
      lookupFailed=true;
      clearChoice();
      rows=[];
      list.replaceChildren();
      prev.hidden=next.hidden=true;
      pageLabel.textContent="";
      status.textContent="조회 실패 · "+error.message;
    }finally{
      if(modal.open){
        pending(false);
        if(!modal.contains(document.activeElement))(lookupFailed?reload:query).focus();
      }
    }
  }
  function choose(item,move,pick){
    if(!editable()||busy||!list.contains(pick))return;
    clearChoice();
    picked=pick;
    picked.setAttribute("aria-expanded","true");
    choice.hidden=false;
    add(choice,"strong",move.line_ref+" · "+item.sku.name+" · "+money(move.quantity)+item.sku.unit);
    add(choice,"p","수주일 "+(saleOrderDay(item.order)||"미확인")+" · 출고일 "+move.moved_on+
      " · 입력 거래일 "+(day||"미입력"));
    add(choice,"p","출고한 수량 그대로 연결합니다. 재고는 다시 차감하지 않습니다. 단가와 세액은 다음 화면에서 확인하세요.");
    const dates=[...new Set([day,move.moved_on].filter(Boolean))];
    for(const date of dates){
      const warning=shipmentDateWarning(data.finance.closedPeriods,partyId,date,move.moved_on);
      if(warning||!tradeWeekday(date)||date>kstDate()){
        add(choice,"small",date+" · "+(warning||"거래일을 확인하세요."));
        continue;
      }
      const use=add(choice,"button",(day!==move.moved_on?(date===day?"거래일 유지":"출고일 적용"):"매출 작성")+" · "+date);
      use.onclick=()=>update(move,date,item);
    }
    add(choice,"button","선택 취소").onclick=cancelChoice;
    // Enter on the picker must not confirm a second action when held.
    choice.tabIndex=-1;
    choice.focus();
    // Keep the selected quantity visible above the sticky confirmation sheet.
    const bounds=pick.getBoundingClientRect();
    if(bounds.bottom>choice.getBoundingClientRect().top||bounds.top<list.getBoundingClientRect().top)
      pick.scrollIntoView({block:"center"});
  }
  const differs=date=>compareDay&&date!==day&&!!tradeWeekday(date);
  const differentDay=bill=>differs(bill.trade_date);
  const hasBill=(row,test)=>row.imported.some(test)||row.ledgerReturns.some(test)||row.setSale?.bills.some(test)||
    row.events.some(event=>event.bills.some(test));
  const reviewSale=bill=>saleLineReview(bill,draft);
  const inputScope={kind:"sale",party_id:partyId,sku_id:skuId,trade_date:day};
  const duplicateSale=bill=>matchingTradeSource([bill],inputScope,draft.qty,draft.price,draft.tax);
  function addHistory(line,bill,returns=[]){
    const amount=bill.kind==="sale_return"?-bill.gross:bill.gross;
    const history=add(line,"button",(bill.state==="draft"?"초안 ":"확정 ")+bill.reference+" · ");
    history.insertAdjacentHTML("beforeend","<strong>"+amountHTML(amount,true)+"</strong>");
    const unit=data.finance.products.find(p=>p.id===bill.sku_id)?.unit||"";
    if(tradeWeekday(bill.trade_date)){
      const changed=differentDay(bill);
      const date=add(history,"small","전표일 "+bill.trade_date+(changed?" · 거래일과 다름":""));
      date.className=changed?"billDay differentDay":"billDay";
    }
    if(bill.memo?.trim())add(history,"small","전표 적요 · "+bill.memo.trim());
    if(bill.kind==="sale"&&[bill.quantity,bill.price,bill.tax].every(Number.isSafeInteger)){
      add(history,"small","").innerHTML=(unit?"단위 "+esc(unit)+" · ":"")+"수량 "+money(bill.quantity)+
        " · 단가 "+amountHTML(bill.price,true)+" · 세액 "+amountHTML(bill.tax,true);
      history.insertAdjacentHTML("beforeend",bookingAdjustment(bill,true));
      const review=reviewSale(bill);
      if(review)add(history,"small","").innerHTML=highlightWon(esc(duplicateSale(bill)?
        duplicateReview(bill,draft.tax):reviewLabel(review)));
    }
    history.setAttribute("aria-haspopup","dialog");
    history.onclick=()=>showEntryHistory(data,api,bill.id);
    const linked=returns.filter(r=>r.target_id===bill.id);
    if(linked.length)line.append(linkedReturnDetails(bill,linked,unit,id=>showEntryHistory(data,api,id)));
  }
  function showSetSale({order,parent,setSale,composition,ledgerReturns},firstPage){
    const panel=add(list,"div","");
    panel.className="setSale";
    panel.setAttribute("role","group");
    panel.setAttribute("aria-label","세트 본품 전표");
    add(panel,"strong","세트 본품 · "+parent.code+" · "+parent.name);
    add(panel,"small","발주모아 "+order.balju_order+" · 주문행 "+order.component_line);
    if(firstPage!==page){
      const link=add(panel,"button","본품 전표 보기 · "+(firstPage+1)+"쪽");
      link.onclick=()=>{
        page=firstPage;
        render(setSale);
      };
      return;
    }
    const {bills,quantity,gross}=setSale;
    const note=add(panel,"small","최초 주문 "+money(composition.lots)+"세트 · 전표 "+money(quantity)+"세트"+
      (composition.lots===quantity?"":" · 수량 확인"));
    if(composition.lots!==quantity)note.className="componentWarning";
    if(bills.length>1)add(panel,"strong","").innerHTML="확정 "+bills.length+"건 합계 "+amountHTML(gross,true);
    if(ledgerReturns.length)add(panel,"strong","").innerHTML=highlightWon(parentSaleBalance(setSale,ledgerReturns));
    const links=add(panel,"div","");
    for(const bill of bills)addHistory(links,bill,ledgerReturns);
    return panel.querySelector("button");
  }
  function render(focusSale=null){
    if(lookupFailed)return;
    clearChoice();
    const match=ledgerMatcher(query.value);
    const identity=saleOrderIdentityMatcher({baljuOrder:exactOrder.value,baljuLine:exactLine.value});
    if(skuId&&!scope.querySelector('[value="saleDiff"]')&&rows.some(row=>hasBill(row,reviewSale))){
      add(scope,"option","동일 수량 · 금액 차이").value="saleDiff";
      add(scope,"option","동일 수량 · 금액 일치").value="saleSame";
    }
    const today=historyTime(data.asOf).slice(0,10);
    const shown=rows.filter(row=>{
      const {search,order,events,imported,setSale}=row;
      if(!identity(order)||!match(search))return false;
      switch(scope.value){
        case "ready":return events.some(e=>e.loadable);
        case "returnable":return saleReturnableUnits(row)>0;
        case "kitReturnable":return row.composition?.back>0;
        case "returnOpen":return events.some(e=>e.recoveryFree>0);
        case "returnLinked":return events.some(e=>e.move.operation==="return"&&e.bills.length);
        case "returnDraft":return events.some(e=>e.recoveryDraft>0);
        case "returnPosted":return events.some(e=>e.recoveryPosted>0);
        case "returnReview":return events.some(e=>e.recoveryIssue);
        case "ledgerReturn":return row.ledgerReturns.length>0;
        case "linked":return setSale||imported.length||events.some(e=>e.bills.length);
        case "dateDiff":return hasBill(row,differentDay);
        case "orderDayDiff":return differs(saleOrderDay(order));
        case "shipDayDiff":return events.some(e=>e.move.operation==="ship"&&differs(e.move.moved_on));
        case "returnDayDiff":return events.some(e=>e.move.operation==="return"&&differs(e.move.moved_on));
        case "duplicate":return hasBill(row,duplicateSale);
        case "saleDiff":return hasBill(row,bill=>reviewSale(bill)?.same===false);
        case "saleSame":return hasBill(row,bill=>reviewSale(bill)?.same===true);
        case "return":return orderMatches(order,"returned",today);
        case "cancel":return orderMatches(order,"cancelled",today);
        default:return orderMatches(order,scope.value,today);
      }
    });
    const {compare}=saleLookupOrder(sort.value);
    if(compare)shown.sort(compare);
    const pages=Math.max(1,Math.ceil(shown.length/pageSize));
    page=Math.min(pages-1,page);
    prev.hidden=page===0;
    next.hidden=page===pages-1;
    pageLabel.textContent=pages===1?"":(page+1)+" / "+pages;
    status.textContent=shown.length?"주문행 "+money(shown.length)+"건　·　"+historyTime(data.asOf)+" 기준":
      "이 조건에 해당하는 수주가 없습니다.";
    const totals=saleLookupTotals(shown);
    if(totals)add(status,"small","").innerHTML=highlightWon(" · 검색 전체 "+esc(totals)+" (세액 포함)");
    list.replaceChildren();
    list.scrollTop=0;
    const firstPages=new Map(),displayed=new Set();
    shown.forEach(({setSale},i)=>{
      if(setSale&&!firstPages.has(setSale))firstPages.set(setSale,Math.floor(i/pageSize));
    });
    let focusButton;
    for(const item of shown.slice(page*pageSize,(page+1)*pageSize)){
      if(item.setSale&&!displayed.has(item.setSale)){
        displayed.add(item.setSale);
        const first=showSetSale(item,firstPages.get(item.setSale));
        if(item.setSale===focusSale)focusButton=first;
      }
      const {order,events,stock,sku,parent}=item,article=document.createElement("article");
      const top=add(article,"div","");
      top.className="orderTitle";
      add(top,"strong",order.line_ref+" · "+sku.code+" · "+sku.name);
      add(top,"b",orderStatus(order));
      const canceled=order.quantity-order.shipped-order.remaining;
      const ordered=saleOrderDay(order);
      add(article,"small",[stock.warehouse,"수주일 "+(ordered||"미확인")+(differs(ordered)?" (거래일과 다름)":""),
        order.ship_by&&"요망일 "+order.ship_by,order.balju_order&&"발주모아 "+order.balju_order,
        order.component_line&&"세트 "+order.component_line,parent?.name].filter(Boolean).join(" · "));
      if(item.composition){
        const {per,lots,open,back}=item.composition;
        const part=add(article,"p","세트당 "+money(per)+sku.unit+" × 최초 "+money(lots)+"세트 = "+money(order.quantity)+sku.unit);
        part.className="orderComponent";
        add(part,"small","세트 전체 기준 · 출고 가능 "+money(open)+"세트 · 반품 가능 "+money(back)+"세트");
      }else if(item.composition===null){
        add(article,"p","주문 당시 세트 구성을 확인하세요.").className="componentWarning";
      }
      const quantities=add(article,"p",["주문 "+money(order.quantity)+sku.unit,"출고 "+money(order.shipped),
        "미출고 "+money(order.remaining),"취소 "+money(canceled),"회수 "+money(order.returned)].join("　"));
      if(item.composition!==null){
        add(quantities,"br","");
        const returns=add(quantities,"strong",(item.ledgerReturns.length?"물류 ":"")+saleReturnableText(item));
        returns.dataset.returnable="";
        if(saleReturnableUnits(item)===null)returns.className="componentWarning";
      }
      if(item.imported.length){
        const line=add(article,"div","");
        add(line,"span","발주모아 매출 · 주문행 기준");
        for(const bill of item.imported)addHistory(line,bill,item.ledgerReturns);
      }
      for(const {move,status:state,bills,loadable,recoveryFree,recoveryDraft,recoveryPosted,recoveryIssue} of events){
        const line=add(article,"div","");
        const movementDay=saleMovementDay(move,day);
        add(line,"span","등록 "+movementDay.recorded+" · "+(move.operation==="ship"?"출고 ":"회수 ")+money(move.quantity)+sku.unit);
        const dateLine=add(line,"small",movementDay.text);
        if(movementDay.different)dateLine.className="componentWarning";
        if(recoveryIssue){
          const warning=add(line,"small",recoveryIssue);
          warning.className="componentWarning";
          warning.dataset.recoveryIssue="";
        }else if(recoveryFree!=null){
          const hint=add(line,"small","회수 건 기준 · 반입 확정 "+money(recoveryPosted)+sku.unit+
            " · 초안 "+money(recoveryDraft)+sku.unit+" · 미배정 "+money(recoveryFree)+sku.unit+
            (recoveryFree?" · 원매출 및 세트 연결 확인":""));
          hint.dataset.recoveryFree=String(recoveryFree);
        }
        for(const bill of bills)addHistory(line,bill);
        if(loadable&&editable()){
          const pick=add(line,"button","출고 선택");
          pick.dataset.ship=move.action_id;
          pick.setAttribute("aria-expanded","false");
          pick.setAttribute("aria-label",move.line_ref+" · "+money(move.quantity)+sku.unit+" 출고 선택");
          pick.onclick=()=>choose(item,move,pick);
          // Only the exact shipment can be picked, never an entire split order.
          line.className="selectShipment";
          line.title="출고 내역을 두 번 클릭하면 거래일을 확인합니다.";
          line.ondblclick=e=>{
            if(e.button===0&&!e.target.closest("button")&&!matchMedia("(max-width:760px)").matches)
              choose(item,move,pick);
          };
        }else if(!bills.length&&!recoveryIssue)add(line,"small",state==="imported"&&item.setSale?"세트 본품 전표 참조":
          state==="imported"&&item.imported.length?"주문행 전표 참조":loadable?"미배정":"연결 확인");
      }
      list.append(article);
    }
    focusButton?.focus();
  }
  for(const field of [query,exactOrder,exactLine]){
    bindSearchInput(field,()=>{page=0;render();});
    field.onfocus=()=>bindLookupSteps(field,list,"button",()=>busy);
    field.addEventListener("keydown",e=>{
      if(e.key!=="Escape"||busy||!plainEntryKey(e))return;
      // Native search clearing would discard both the filter and the selected shipment.
      e.preventDefault();
      e.stopPropagation();
      if(picked)cancelChoice();
      else modal.close();
    });
  }
  modal.oncancel=e=>{
    if(picked&&!busy){
      e.preventDefault();
      cancelChoice();
    }
  };
  scope.onchange=()=>{page=0;render();};
  sort.onchange=()=>{
    page=0;
    render();
    if(db.actor==null)return;
    try{
      if(sort.value)localStorage.setItem(sortKey,sort.value);
      else localStorage.removeItem(sortKey);
    }catch{status.textContent+=" · 정렬은 이번 창에서만 적용됩니다.";}
  };
  prev.onclick=()=>{page--;render();};
  next.onclick=()=>{page++;render();};
  reload.onclick=()=>update();
  get("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
  if(data){
    rows=lookupRows(data);
    render();
  }else update();
}

export function entryHistoryTable(db,events){
  if(!events.length)return "<p>기록된 이력이 없습니다.</p>";
  const rows=events.map(r=>{
    const name=r.actor!=null&&r.actor===db.actor&&db.name?db.name:r.actorName||"미확인";
    return `<tr class="historyEvent">
      <td data-label="시간 (한국)">${historyTime(r.time)}</td>
      <td data-label="상태">${esc(r.label)}${r.note?"<small>"+esc(r.note)+"</small>":""}</td>
      <td data-label="아이디">${esc(r.actor??"—")}</td><td data-label="사용자">${esc(name)}</td>
    </tr>`;
  });
  return `<table aria-label="전표 처리 내역"><thead><tr><th scope="col">시간 (한국)</th><th scope="col">상태</th>
    <th scope="col">아이디</th><th scope="col">사용자</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

export function historyLineContext(finance,id,result,html=false){
  const line=finance?.entries?.find(e=>e.id===id);
  if(!line||line.reference!==result.reference||line.serial!==result.serial||line.trade_date!==result.date)return "";
  const isReturn=line.kind==="sale_return"||line.kind==="purchase_return";
  const source=isReturn&&line.target_id&&finance.entries.find(e=>e.id===line.target_id);
  const linked=source&&source.kind+"_return"===line.kind&&source.party_id&&line.party_id===source.party_id&&
    source.sku_id&&line.sku_id===source.sku_id&&source.balju_order&&source.balju_line&&
    (!line.balju_order||line.balju_order===source.balju_order)&&(!line.balju_line||line.balju_line===source.balju_line);
  const order=orderReference(linked?source:line);
  if(!line.voucher_ref&&!order)return "";
  const product=finance.products?.find(p=>p.id===line.sku_id);
  const fields=[line.voucher_line&&line.voucher_count?"품목 "+line.voucher_line+"/"+line.voucher_count:"",
    linked&&(line.kind==="sale_return"?"원매출 ":"원매입 ")+source.reference,product?.code,product?.name,
    linked&&product?.unit&&Number.isSafeInteger(line.quantity)&&"수량 "+money(line.quantity)+product.unit];
  const parts=fields.filter(Boolean).map(value=>html?esc(value):value);
  if(line.gross!=null){
    const amount=isReturn?-BigInt(line.gross):BigInt(line.gross);
    parts.push(html?amountHTML(amount,true):money(amount)+"원");
  }
  if(order)parts.push(html?esc(order):order);
  return parts.join(" · ");
}

export async function showEntryHistory(db,api,entry,initial){
  if(document.querySelector("#entryHistory[open]"))return;
  document.querySelector("#entryHistory:not([open])")?.remove();
  const modal=document.createElement("dialog");
  modal.id="entryHistory";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-label","전표 이력");
  modal.innerHTML=`<h2>전표 이력</h2><p role="status">이력을 조회하고 있습니다.</p>
    <div class="pickerList"></div><div class="buttons"><button>닫기</button></div>`;
  document.body.append(modal);
  const close=modal.querySelector("button");
  close.onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  modal.showModal();
  const info=modal.querySelector("p"),body=modal.querySelector(".pickerList");
  async function loadHistory(prefetched){
    info.textContent="이력을 조회하고 있습니다.";
    try{
      const result=prefetched??await api({op:"entry_history",actor:db.actor,entry});
      if(!modal.open)return;
      info.textContent=`${result.reference}　·　자료일자 ${result.date}　·　일련번호 ${result.serial}`;
      const context=historyLineContext(db.finance,entry,result,true);
      if(context)info.insertAdjacentHTML("beforeend","<br>"+context);
      body.innerHTML=entryHistoryTable(db,result.events);
    }catch(err){
      if(!modal.open)return;
      info.textContent=err.message;
      const retry=document.createElement("button");
      retry.type="button";
      retry.textContent="다시 조회";
      retry.onclick=()=>{
        retry.remove();
        close.focus();
        loadHistory();
      };
      close.before(retry);
    }
  }
  await loadHistory(initial);
}

const discardedHeadings=["폐기일시 (한국)","자료일자","전표번호","일련번호","장부명 · 코드","장부번호","구분","적요","금액","세액","최초작성자","폐기자","폐기 방법"];
const discardMethods={receipt:"일괄 수금",settlement:"전표 전체 수금·지급",manual:"품목 일괄",single:"개별"};
const exactDiscarded=new Set([3,5,8,9,10,11]);
export function discardedValues(r){
  const label=[r.party,r.party_code,r.book].filter(Boolean).join(" · ");
  return [historyTime(r.discarded_at),r.trade_date,r.reference,r.serial,label,r.book_no??"—",
    caption(r),r.memo,money(r.gross),money(r.tax),"#"+r.author,"#"+r.reviewer,
    (discardMethods[r.discard_method]||"미확인")+(r.copied?" · 선택 복사 초안":"")];
}
export function matchDiscarded(values,filters){
  return Object.entries(filters).every(([key,raw])=>{
    const index=Number(key),term=raw.trim().toLowerCase();
    if(!term)return true;
    const value=String(values[index]??"").toLowerCase();
    if(!exactDiscarded.has(index))return value.includes(term);
    const normalize=s=>(index>=10?s.replace(/^#/,""):s).replaceAll(",","");
    const number=normalize(term);
    return /^\d+$/.test(number)&&normalize(value)===number;
  });
}

export function discardedDateIndex(dates,start){
  if(!start)return -1;
  let nearest=-1;
  dates.forEach((day,i)=>{
    if(day>=start&&(nearest===-1||day<dates[nearest]))nearest=i;
  });
  return nearest;
}

// Search only the fetched preview, never the entire archive or the active ledger.
function discardedResults(body,items,more){
  const rows=items.map(r=>({id:r.id,values:discardedValues(r)})),filters={};
  const matchHint=i=>exactDiscarded.has(i)?"숫자 전체 입력":"부분 일치";
  body.innerHTML=`<div class="discardFilter">
    <div class="discardMobile">
      <select aria-label="결과 내 검색 항목">${discardedHeadings.map((h,i)=>`<option value="${i}">${h}</option>`).join("")}</select>
      <input type="search" aria-label="결과 내 검색어" maxlength="80">
    </div>
    <span data-count aria-live="polite"></span><button type="button" data-reset>열 검색 초기화</button>
    <div class="discardDate">
      <label>자료일자<input type="date" data-day-target required></label>
      <button type="button" data-find-day title="현재 결과에서 입력일과 같거나 이후인 첫 자료로 이동">이동</button>
    </div>
    <div data-applied></div>
    <small data-position aria-live="polite"></small>
  </div><div class="discardGrid"><table><thead><tr>${discardedHeadings.map(h=>"<th>"+h+"</th>").join("")}</tr>
    ${columnRow(discardedHeadings)}</thead><tbody></tbody></table></div>`;
  const grid=body.querySelector(".discardGrid"),tbody=grid.querySelector("tbody");
  const reset=body.querySelector("[data-reset]"),count=body.querySelector("[data-count]"),applied=body.querySelector("[data-applied]");
  const select=body.querySelector("select"),input=body.querySelector(".discardMobile input");
  const fields=Array.from(grid.querySelectorAll("[data-column]"));
  const target=body.querySelector("[data-day-target]"),find=body.querySelector("[data-find-day]");
  const position=body.querySelector("[data-position]");
  let visible=[];
  function mobileField(){
    const i=Number(select.value);
    input.value=filters[i]||"";
    input.placeholder=matchHint(i);
    input.inputMode=exactDiscarded.has(i)?"numeric":"search";
  }
  function draw(){
    visible=rows.filter(r=>matchDiscarded(r.values,filters));
    position.textContent=visible.length?"전표번호를 누르면 이력이 열립니다.":"열 검색 결과가 없습니다.";
    find.disabled=!visible.length;
    const active=Object.keys(filters);
    count.textContent=(more?"최근 ":"")+"조회 "+rows.length+"건 중 "+visible.length+"건";
    reset.disabled=!active.length;
    applied.replaceChildren();
    for(const index of active){
      const chip=document.createElement("button");
      chip.type="button";
      chip.textContent=discardedHeadings[index]+" · "+filters[index]+" ×";
      chip.setAttribute("aria-label",discardedHeadings[index]+" 검색 해제");
      chip.onclick=()=>{
        delete filters[index];
        fields[index].value="";
        select.value=index;
        mobileField();
        draw();
        (input.getClientRects().length?input:fields[index]).focus();
      };
      applied.append(chip);
    }
    tbody.innerHTML=visible.map(({id,values})=>"<tr>"+values.map((v,i)=>`<td data-label="${discardedHeadings[i]}">${i===2?
      `<button type="button" data-history="${esc(id)}">${esc(v)}</button>`:esc(v)}</td>`).join("")+"</tr>").join("");
    grid.scrollTop=0;
  }
  function bind(field,index){
    const apply=()=>{
      const i=index??Number(select.value),value=field.value;
      if(value.trim())filters[i]=value;
      else delete filters[i];
      if(field!==fields[i])fields[i].value=value;
      if(field!==input&&Number(select.value)===i)input.value=value;
      draw();
    };
    bindSearchInput(field,apply);
  }
  fields.forEach((field,i)=>{
    field.maxLength=80;
    field.title=discardedHeadings[i]+" · "+matchHint(i);
    field.placeholder=exactDiscarded.has(i)?"전체 숫자":"검색";
    bind(field,i);
  });
  select.value="2";
  select.onchange=mobileField;
  reset.onclick=()=>{
    for(const field of fields)field.value="";
    for(const index of Object.keys(filters))delete filters[index];
    mobileField();
    draw();
    (input.getClientRects().length?input:fields[2]).focus();
  };
  bind(input);
  mobileField();
  draw();
  function focusRow(index){
    const button=tbody.rows[index]?.querySelector("[data-history]");
    if(!button)return;
    button.focus({preventScroll:true});
    button.scrollIntoView({block:"center",inline:"nearest"});
  }
  tbody.addEventListener("focusin",e=>{
    const current=e.target.closest("tr");
    if(!current)return;
    tbody.querySelector(".discardCurrent")?.classList.remove("discardCurrent");
    current.classList.add("discardCurrent");
    const index=current.sectionRowIndex;
    position.textContent=(index+1)+" / "+visible.length+"　·　자료일자 "+visible[index].values[1];
  });
  find.onclick=()=>{
    if(!target.reportValidity())return;
    const index=discardedDateIndex(visible.map(r=>r.values[1]),target.value);
    if(index>=0)return focusRow(index);
    tbody.querySelector(".discardCurrent")?.classList.remove("discardCurrent");
    position.textContent="입력일 당일 또는 이후의 자료가 없습니다.";
  };
  target.oninput=()=>{position.textContent="현재 결과에서 자료일자를 찾습니다.";};
  target.onkeydown=e=>{
    if(e.key!=="Enter"||e.isComposing||e.keyCode===229)return;
    e.preventDefault();
    if(!e.repeat)find.click();
  };
  tbody.onkeydown=e=>{
    if(!e.target.matches("[data-history]"))return;
    const next=journalRowStep(e,e.target.closest("tr").sectionRowIndex,visible.length);
    if(next===undefined)return;
    e.preventDefault();
    focusRow(next);
  };
}

export function discardedPreview(db,api){
  if(document.querySelector("dialog[open]"))return;
  const today=kstDate(),modal=document.createElement("dialog");
  modal.id="tradePreview";
  modal.className="ioReport discardedPreview";
  modal.setAttribute("aria-label","폐기 초안 조회");
  modal.innerHTML=`<h2>폐기 초안 조회</h2><form class="buttons">
    <label>검색 항목<select name="field">
      <option value="all">전체 · 부분 일치</option><option value="serial">일련번호 · 일치</option>
      <option value="book">장부번호 · 일치</option><option value="party">거래처 코드 · 일치</option>
    </select></label>
    <label>검색어<input type="search" name="query" maxlength="80" placeholder="번호 · 장부명 · 코드 · 적요"></label>
    <label>폐기 시작일<input name="from" type="date" required max="${today}" value="${today.slice(0,8)}01"></label>
    <label>폐기 종료일<input name="to" type="date" required max="${today}" value="${today}"></label>
    <div><button type="button" data-close>닫기</button><button type="submit" class="primary">조회</button></div>
    </form><section><p role="status"></p><div></div></section>`;
  document.body.append(modal);
  modal.querySelector("[data-close]").onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  modal.showModal();
  const form=modal.querySelector("form"),body=modal.querySelector("section>div"),info=modal.querySelector("[role=status]");
  const {field,query}=form.elements;
  let version=0;
  form.oninput=()=>{
    version++;
    query.required=field.value!=="all";
    query.inputMode=["serial","book"].includes(field.value)?"numeric":"search";
    query.placeholder=query.required?field.selectedOptions[0].textContent.split(" · ")[0]+" 전체 입력":"번호 · 장부명 · 코드 · 적요";
    info.textContent="변경한 조건으로 조회하세요.";
    body.replaceChildren();
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    const filters=Object.fromEntries(new FormData(form)),run=++version;
    body.replaceChildren();
    if(filters.from>filters.to){info.textContent="폐기 시작일과 종료일을 확인하세요.";return;}
    info.textContent="폐기한 초안을 조회하고 있습니다.";
    try{
      const {items,more}=await api({op:"discarded_list",actor:db.actor,...filters});
      if(!modal.open||run!==version)return;
      info.textContent=(more?"최근 200건만 표시합니다. 기간을 좁혀 주세요.":"폐기 초안 "+items.length+"건")+
        "　·　장부번호는 현재 입출금 장부 기준입니다. 확정 후 취소된 전표는 원장에서 확인하세요.";
      if(!items.length)return;
      discardedResults(body,items,more);
    }catch(err){if(run===version)info.textContent=err.message;}
  };
  body.onclick=e=>{
    const button=e.target.closest("[data-history]");
    if(button){
      button.focus({preventScroll:true});
      showEntryHistory(db,api,button.dataset.history);
    }
  };
  form.requestSubmit();
}

export function settlementPlanReview(row,trade){
  const expected=row.kind==="receipt"?"sale":row.kind==="payment"?"purchase":null;
  const plan=trade?.payment_plan;
  if(!expected||!plan||trade.kind!==expected||!row.party_id||row.party_id!==trade.party_id||
     !row.target_id||row.target_id!==trade.id)return "";
  return paymentSelectionReview(plan,row.payment_method,row.book_id);
}

export function paymentSelectionReview(plan,methodId,bookId,editing=false){
  const method=Object.hasOwn(paymentNames,methodId)&&Object.hasOwn(paymentNames,plan.method)?
    (methodId===plan.method?"방법 일치":"방법 다름"):"방법 비교 불가";
  const book=plan.book&&bookId?(plan.book===bookId?"장부 일치":"장부 다름"):
    editing&&!bookId?"장부 미선택":"장부 비교 불가";
  return method+" · "+book;
}

export function partyLedgerLookup(query,parties,moves=new Map(),books,returnReference){
  const terms=[],checks=[];
  let sides;
  const movement=movementLineLookup(query);
  for(const token of movement.terms){
    const field=/^(거래처구분|현재미결|결제구분|결제방법|결제예정)[:：](.*)$/.exec(token);
    if(!field){terms.push(token);continue;}
    const value=field[2];
    if(field[1]==="결제구분"){
      if(!["수금","지급"].includes(value))return ()=>false;
      checks.push(e=>e.kind===(value==="수금"?"receipt":"payment"));
    }else if(field[1]==="결제방법"||field[1]==="결제예정"){
      // Never infer how a payment was made from its book or the trade's original plan.
      const planned=field[1]==="결제예정";
      const method=Object.keys(paymentNames).find(key=>paymentNames[key]===value);
      if(!method&&(planned||value!=="미기록"))return ()=>false;
      checks.push(e=>planned?
        ["sale","purchase"].includes(e.kind)&&e.payment_plan?.method===method:
        ["receipt","payment"].includes(e.kind)&&(method?e.payment_method===method:!e.payment_method));
    }else if(field[1]==="거래처구분"){
      if(!["매입처","매출처"].includes(value))return ()=>false;
      sides??=new Map(parties.map(p=>[p.id,p.trade_side]));
      checks.push(e=>sides.get(e.party_id)===(value==="매입처"?"purchase":"sale"));
    }else{
      if(value!=="있음"&&!/^(\d+|\d{1,3}(?:,\d{3})+)원?$/.test(value))return ()=>false;
      const amount=value.replace(/[,원]/g,"").replace(/^0+(?=\d)/,"");
      checks.push(e=>e.state==="posted"&&!e.reversal_id&&["sale","purchase"].includes(e.kind)&&
        e.remaining!=null&&(value==="있음"?e.remaining>0:String(e.remaining)===amount));
    }
  }
  const match=ledgerLineLookup(terms.join(" "),books,returnReference);
  return row=>checks.every(check=>check(row.entry))&&movement.match(journalMovementLine(row.entry,moves))&&match(row);
}

export function ledgerScopeRows(activity,entries,view,cash){
  const key=cash?"book_id":"party_id";
  const source=view.drafts?entries.filter(e=>e.state==="draft").map(e=>({...e,effective_on:e.trade_date})):activity;
  return source.filter(row=>row[key]&&(!view.scope||row[key]===view.scope));
}

export function bookLookupKey(e,{empty,prompt,asked,payment,typed}){
  if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.altKey||e.metaKey||e.getModifierState?.("AltGraph"))return;
  const name=e.target?.name;
  const canType=name==="planBook"&&payment||typed&&(name==="party"||name==="book");
  if(canType&&!e.ctrlKey&&(!e.shiftKey||/^[a-zA-Z]$/.test(e.key))&&/^[0-9a-zA-Z가-힣]$/.test(e.key))return "typeSearch";
  if(e.shiftKey)return;
  if(e.ctrlKey)return e.code==="KeyZ"||e.key?.toLowerCase()==="z"?"favorites":undefined;
  if(e.key==="F12")return "search";
  if(!empty)return;
  if(e.key==="Enter"&&(prompt||payment))return "search";
  // Let the next Tab pass after a cancelled lookup instead of trapping focus.
  if(e.key==="Tab"&&prompt&&!asked)return "search";
}
function optionalShortcut(field,key,hint){
  const keys=field.getAttribute("aria-keyshortcuts"),title=field.title;
  let active=false;
  return enabled=>{
    if(active===enabled)return;
    active=enabled;
    const shortcuts=enabled?[keys,key].filter(Boolean).join(" "):keys;
    if(shortcuts)field.setAttribute("aria-keyshortcuts",shortcuts);
    else field.removeAttribute("aria-keyshortcuts");
    field.title=enabled?[title,hint+" ("+key+")"].filter(Boolean).join(" · "):title;
  };
}

function manualPaymentTarget(fields,single){
  if(!single||single.parentElement.hidden)return null;
  if(!single.checked)return single;
  return fields.paymentMethod?.value==="credit"?fields.paymentMethod:fields.planBook;
}

export function manualListShortcut(e,multi=true){
  if(!multi&&e.key!=="F9")return;
  if(plainEntryKey(e,true)){
    if(e.key==="F9")return "preview";
    if(e.key==="F11")return "payment";
  }
  if(!e.altKey||e.ctrlKey||e.shiftKey||e.metaKey||e.defaultPrevented||
      e.isComposing||e.keyCode===229||e.getModifierState?.("AltGraph"))return;
  if(e.code==="KeyN"||e.key?.toLowerCase()==="n")return "clear";
  if(e.code==="KeyX"||e.key?.toLowerCase()==="x")return "confirmClose";
}
// A focused list row need not be the line being edited. Only controls for
// selecting the current item should ever open a replacement from F2/F5.
export function appendItemShortcut(key,name,itemPicker=false){
  if(key==="F12")return name==="price"||name==="tax";
  return (key==="F2"||key==="F5")&&!itemPicker&&!["sku","qty","manualStock"].includes(name);
}

export function slipShortcut(e,directEntry=false,emptyBook=false,canAppend=false,hasRecentPrice=false,blankItem=false){
  if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.metaKey||e.getModifierState?.("AltGraph"))return;
  if(directEntry&&e.altKey&&!e.ctrlKey&&!e.shiftKey&&(e.code==="KeyC"||e.key?.toLowerCase()==="c"))
    return e.repeat?"keepEntry":"confirmClose";
  if(directEntry&&e.key==="Escape"&&!e.ctrlKey&&!e.altKey)return e.shiftKey&&!e.repeat?"closeEntry":"keepEntry";
  if(e.ctrlKey&&!e.altKey&&!e.shiftKey&&(e.code==="KeyM"||e.key?.toLowerCase()==="m"))return "due";
  if(e.ctrlKey&&!e.altKey&&!e.shiftKey&&e.key==="Backspace"&&
      e.target?.closest?.("[name=sku],#manualItemList,#sortManualItems"))return "reorderManualLines";
  if((e.key==="F2"||e.key==="F5")&&!e.ctrlKey&&!e.altKey&&!e.shiftKey)return directEntry&&emptyBook?"pickBook":"pickItem";
  if(e.key==="F8"&&directEntry&&!emptyBook&&!e.ctrlKey&&!e.altKey&&
      ["sku","qty","price","tax"].includes(e.target?.name)){
    if(!e.shiftKey)return "itemHistory";
    if(hasRecentPrice)return "recentPrice";
  }
  if(e.key==="F12"&&!e.shiftKey&&!e.ctrlKey&&!e.altKey){
    if(e.target?.type==="date")return "calendar";
    // Dedicated lookup fields handle F12 first. Other inputs need a ledger before item entry.
    if(directEntry&&emptyBook)return "pickBook";
    if(directEntry&&blankItem&&e.target?.name==="slipNote")return "pickItem";
    if(directEntry&&canAppend&&["price","tax"].includes(e.target?.name))return "pickItem";
    if(directEntry&&["sku","qty"].includes(e.target?.name))return "pickItem";
  }
  if(e.key!=="Enter")return;
  if(e.shiftKey)return !e.ctrlKey&&!e.altKey?"focus":undefined;
  if(e.altKey)return "continue";
  if(e.ctrlKey)return "single";
}
function sumEntryRows(rows){
  let total=0n;
  for(const {qty,price,tax} of rows){
    if(entryAmountIssue({qty,price,tax}))return 0n;
    total+=BigInt(qty)*BigInt(price)+BigInt(tax);
  }
  return total;
}
export function dueTotal(rows){
  const total=sumEntryRows(rows);
  return total<1000000000000n?Number(total):0;
}

function dueTradeDateIssue(date){
  return entryDateWarning(date.validity,date.max)||date.validationMessage;
}

// Preview the active line without changing the number being typed, the
// original review amounts, or the draft that still has to pass validation.
export function previewTradeRow(row,exempt,review=false){
  if(!exempt)return row;
  const change=roundItemGross(row.qty,row.price,row.tax,exempt.has(row.sku));
  if(!change)return row;
  // A blocked tax can still match a typed reference arithmetically. Keep the
  // supply comparable but do not mark the gross or tax as reconciled.
  if(change.error)return review?{...row,tax:""}:row;
  const preview={...row,tax:String(change.tax)};
  if(row.taxBasis?.tax===row.tax)preview.taxBasis={...row.taxBasis,tax:preview.tax};
  return preview;
}

function tradeRoundingIssue(row,exempt){
  if(!exempt)return null;
  const taxFree=exempt.has(row.sku);
  const problem=roundItemGross(row.qty,row.price,row.tax,taxFree)?.error;
  return problem?{field:taxFree?"price":"tax",message:problem}:null;
}

// Ctrl+M only needs an amount for a single line, including freight and fees.
// Do not require a memo or SKU until the corresponding entry step.
export function dueEntryIssue(rows,date,party,tradeExempt=null){
  const dateIssue=date&&dueTradeDateIssue(date);
  if(dateIssue)return {field:"date",message:dateIssue};
  if(party&&!party.value)return {field:"party",message:missingItemParty};
  for(const [index,row] of rows.entries()){
    if(rows.length>1&&!row.sku)return {index,field:"sku",message:(index+1)+"번째 줄의 품목을 선택하세요."};
    const issue=entryAmountIssue(row)||tradeRoundingIssue(row,tradeExempt);
    if(issue)return {index,field:issue.field,message:(rows.length>1?(index+1)+"번째 줄 · ":"")+issue.message};
  }
  return rows.length>1?voucherConflict(rows,true):null;
}

export function dueDraftIssue(rows,date){
  return dueEntryIssue(rows,date)?.message||"";
}

export {plannedDateIssue};

export function dueAmountReview(value,total,multiple=false){
  const check=planAmountReview(value,total,"전표 합계");
  if(multiple&&check.left)return {error:"여러 품목은 전표 합계 전액을 지정하세요."};
  return check;
}

export function compareEntryTotal(value,rows,taxOnly=false){
  const text=String(value).trim();
  if(!text)return {state:"idle"};
  if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text))return {state:"invalid"};
  const digits=text.replaceAll(",","");
  if(digits.length>13||(!taxOnly&&!BigInt(digits)))return {state:"invalid"};
  const expected=BigInt(digits),gross=sumEntryRows(rows);
  if(!gross)return {state:"incomplete",expected};
  const actual=taxOnly?rows.reduce((sum,row)=>sum+BigInt(row.tax),0n):gross;
  const difference=actual-expected;
  return {state:difference?"mismatch":"match",expected,actual,difference};
}

export function slipDifferenceLabel(total,vat){
  const result=total.state==="mismatch"?total:vat.state==="mismatch"?vat:null;
  if(!result)return "";
  const diff=result.difference;
  return (result===total?"총액 ":"세액 ")+money(diff<0n?-diff:diff)+"원 "+(diff<0n?"부족":"초과");
}

function totalCheckText(result){
  if(result.state==="invalid")return "원본 합계는 1원 이상, 13자리 이내로 입력하세요.";
  if(result.state==="incomplete")return "모든 품목의 수량·단가·세액을 확인하세요.";
  if(result.state==="match")return "합계 일치 · "+money(result.actual)+"원";
  if(result.state==="mismatch")return "원본 총액 "+money(result.expected)+"원 · 입력 합계 "+money(result.actual)+"원 · 원본보다 "+
    money(result.difference<0n?-result.difference:result.difference)+"원 "+(result.difference<0n?"부족":"초과");
  return "";
}

// Only for generated comparison messages, never for order IDs, item names or input values.
export function reviewMoneyHTML(text){
  return esc(text).replace(/(합계 일치 · |입력 합계 |공급가액 합계 |원본 공급가 합계 |원본 총액 )?([+-]?[\d,]+원)(?! 이상| 이하)/g,
    (match,label,won)=>{
      const amount=amountHTML(won);
      if(!amount)return match;
      return label?label+"<strong>"+amount+"</strong>":amount;
    });
}

function setReviewText(element,text){
  if(element.textContent!==text)element.innerHTML=reviewMoneyHTML(text);
}

// Imported totals are fixed to the file's order line. The server repeats this check.
function bindSourceTotal(form,source,exempt){
  const panel=form.querySelector("[data-source-check]"),f=form.elements;
  const {row,side}=source;
  const expected=row[side].amount;
  panel.querySelector("strong").innerHTML="원본 상품금액 "+amountHTML(expected,true);
  panel.querySelector("small").textContent="주문 "+row.order+" · 주문행 "+row.uid;
  const status=panel.querySelector("[role=status]");
  return (save=false)=>{
    const result=compareEntryTotal(expected,[{qty:f.qty.value,price:f.price.value,tax:f.tax.value}]);
    const text=result.state==="incomplete"?"단가와 세액을 입력하면 원본과 대조합니다.":totalCheckText(result);
    const change=result.state==="match"&&roundItemGross(f.qty.value,f.price.value,f.tax.value,exempt);
    setReviewText(status,text+(change?" · "+itemRoundingText(change)+(change.error?"":" · 저장 세액 "+money(change.tax)+"원"):""));
    panel.dataset.state=change?.error?"invalid":result.state;
    if(!save||result.state==="match"&&!change?.error)return true;
    f.price.focus();
    return false;
  };
}

// A correct gross total can hide offsetting errors in the individual supplies.
// All references belong to this editor only and stay out of ledger data.
export function compareDraftAmounts(value,rows,taxValue=""){
  const total=compareEntryTotal(value,rows);
  const vat=compareEntryTotal(taxValue,rows,true);
  const items=rows.map(row=>compareEntryTotal(row.supplyReview||"",[{qty:row.qty,price:row.price,tax:"0"}]));
  const first=items.findIndex(r=>r.state!=="idle"&&r.state!=="match");
  const matched=items.filter(r=>r.state==="match").length;
  // Every manual line has a positive supply amount, even before its values are entered.
  if(total.expected!=null&&vat.expected!=null&&vat.expected>=total.expected){
    const conflict=vat.expected===total.expected?"원본 총액과 세액이 같습니다.":"원본 세액이 총액보다 "+money(vat.expected-total.expected)+"원 큽니다.";
    return {total,vat,supply:null,items,first,matched,conflict,state:"invalid",
      target:vat.state==="match"?"total":"vat",entryField:""};
  }
  const problem=[items[first],total,vat].find(r=>r&&r.state!=="idle"&&r.state!=="match");
  const checked=matched||total.state==="match"||vat.state==="match";
  const target=!problem?"":first>=0?"supply":problem===total?"total":"vat";
  // A voucher-wide difference cannot identify an individual line.
  const supply=total.actual!=null&&vat.actual!=null?{
    expected:total.expected-vat.expected,actual:total.actual-vat.actual,difference:total.difference-vat.difference
  }:null;
  const taxOnly=target==="total"&&supply?.difference===0n;
  const entryField=problem?.state==="mismatch"&&(first>=0||rows.length===1)?
    (target==="vat"||taxOnly?"tax":"price"):"";
  // Compare the references separately, without guessing any missing line from the draft.
  let referenceGap="";
  if(total.expected!=null&&vat.expected!=null&&items.length&&items.every(item=>item.expected!=null)){
    const sum=items.reduce((n,item)=>n+item.expected,0n);
    const expected=total.expected-vat.expected,diff=sum-expected;
    if(diff)referenceGap=(items.length===1?"원본 공급가 ":"품목별 원본 공급가 합계 ")+money(sum)+"원 · 원본 총액에서 세액을 뺀 "+
      money(expected)+"원보다 "+money(diff<0n?-diff:diff)+"원 "+(diff<0n?"부족":"초과");
  }
  const reviewLines=rows.length>1&&first<0&&problem?.state==="mismatch";
  return {total,vat,supply,items,first,matched,target,entryField,reviewLines,referenceGap,state:problem?.state||(checked?"match":"idle")};
}

function supplyTotalText(check){
  if(!check)return "";
  const {expected,actual,difference}=check;
  return " · 입력 공급가액 합계 "+money(actual)+"원"+(!difference?" 일치":
    " · 원본 총액에서 세액을 뺀 "+money(expected)+"원보다 "+money(difference<0n?-difference:difference)+
    "원 "+(difference<0n?"부족":"초과"));
}

function vatCheckText(result){
  if(result.state==="invalid")return "원본 세액은 0원 이상, 13자리 이내로 입력하세요.";
  if(result.state==="incomplete")return "모든 품목을 입력하면 세액 합계를 대조합니다.";
  if(result.state==="match")return "세액 일치 · "+money(result.actual)+"원";
  if(result.state==="mismatch")return "원본 세액 "+money(result.expected)+"원 · 입력 세액 "+money(result.actual)+"원 · 원본보다 "+
    money(result.difference<0n?-result.difference:result.difference)+"원 "+(result.difference<0n?"부족":"초과");
  return "";
}

// The reference is for comparison only. Show each exact alternative independently.
export function supplyAlternatives({state,expected},{qty,price}){
  if(!["mismatch","incomplete"].includes(state)||!expected||expected>=1000000000000n)return "";
  const hints=[];
  if(/^\d{1,8}$/.test(qty)&&BigInt(qty)>0n){
    const count=BigInt(qty);
    hints.push(expected%count?"현재 수량으로는 원 단위 단가 산출 불가":
      "수량 유지 시 단가 "+money(expected/count)+"원");
  }
  if(/^\d{1,12}$/.test(price)&&BigInt(price)>0n){
    const unit=BigInt(price);
    if(expected%unit===0n&&expected/unit<=99999999n)
      hints.push("단가 유지 시 수량 "+money(expected/unit));
  }
  return hints.length?" · 원본 기준 참고 (자동 변경 없음) · "+hints.join(" 또는 "):"";
}

function supplyCheckText(result){
  if(result.state==="invalid")return "공급가를 1원 이상의 정수로 입력하세요.";
  if(result.state==="incomplete")return "수량과 단가를 확인하세요.";
  if(result.state==="match")return "공급가 일치";
  if(result.state==="mismatch")return "공급가 "+money(result.difference<0n?-result.difference:result.difference)+
    "원 "+(result.difference<0n?"부족":"초과");
  return "";
}

// Review the proposed amounts without changing the active line or the original references.
export function calculatedAmountReview(rows,active,amounts,total,vat){
  if(!rows[active]||amounts.error||(!total&&!vat&&!rows.some(r=>r.supplyReview)))return "";
  const proposed=rows.slice();
  proposed[active]={...rows[active],price:String(amounts.price),tax:String(amounts.tax)};
  const check=compareDraftAmounts(total,proposed,vat);
  const notes=[check.conflict||check.referenceGap,totalCheckText(check.total),vatCheckText(check.vat)];
  const line=check.first<0?active:check.first;
  const item=supplyCheckText(check.items[line]);
  if(item)notes.push((rows.length>1?(line+1)+"번째 품목 ":"")+item);
  const text=notes.filter(Boolean).join(" · ");
  return text?"적용 시 원본 대조 · "+text:"";
}

function bindTotalCheck(form,batch,focusSlipField,taxFreeItems){
  const panel=form.querySelector("details.totalCheck");
  if(!panel)return null;
  const field=panel.querySelector("[data-slip-review]"),status=panel.querySelector("[role=status]");
  const vatField=panel.querySelector("[data-vat-review]"),vatHint=panel.querySelector("[data-vat-result]");
  const supply=panel.querySelector("[data-supply-review]"),hint=panel.querySelector("[data-supply-result]");
  const summary=panel.querySelector("summary span");
  const f=form.elements;
  const jump=document.createElement("button");
  jump.type="button";
  jump.dataset.reviewAmount="";
  jump.hidden=true;
  const entry=document.createElement("button");
  entry.type="button";
  entry.dataset.reviewEntry="";
  entry.hidden=true;
  const lines=document.createElement("button");
  lines.type="button";
  lines.dataset.reviewLines="";
  lines.hidden=true;
  lines.setAttribute("aria-controls","manualItemList");
  lines.onclick=()=>{
    if($("moneySubmit").disabled||lines.hidden)return;
    form.querySelector('#manualItemList [aria-current="true"] button[data-line]:not([data-remove])')?.focus();
  };
  panel.after(jump,entry,lines);
  jump.onclick=entry.onclick=e=>{
    if($("moneySubmit").disabled)return;
    const bad=[f.qty,f.price,f.tax].find(input=>input.validity.badInput);
    if(bad)return bad.reportValidity();
    check(true,e.currentTarget===entry);
  };
  let scope="",cleared=false,copySku="";
  return check;
  function check(focusIssue=false,focusEntry=false){
    const key=[f.kind.value,f.party.value,f.costType.value].join("/");
    if(!batch){
      // A copied line starts a new trade. Never use the old voucher as its control amount.
      supply.disabled=!f.party.value||!f.sku.value||!!f.costType.value;
      supply.parentElement.hidden=supply.disabled;
      if(supply.disabled||scope!==key||copySku!==f.sku.value)supply.value="";
      copySku=f.sku.value;
    }
    if(scope&&scope!==key&&(field.value||vatField.value)){
      field.value=vatField.value="";
      cleared=true;
    }
    scope=key;
    field.disabled=vatField.disabled=!f.party.value;
    if(field.value||vatField.value)cleared=false;
    const rows=batch?batch.reviewRows():[previewTradeRow({sku:f.sku.value,qty:f.qty.value,price:f.price.value,
      tax:f.tax.value,supplyReview:supply.value},f.costType.value?null:taxFreeItems,true)];
    const {total:result,vat,supply:net,items,first,matched,state,target,entryField,reviewLines,conflict,referenceGap}=compareDraftAmounts(field.value,rows,vatField.value);
    // Only a single item can be compared to the entire voucher's net amount.
    const netHint=items.length===1&&items[0].state==="idle"&&net?.difference&&!supply.disabled&&f.sku.value?
      supplyAlternatives({state:"mismatch",expected:net.expected},rows[0]):"";
    const vatText=conflict?conflict+" 공급가액이 1원 이상이 되도록 원본 총액과 세액을 확인하세요.":
      (referenceGap?referenceGap+" · ":"")+vatCheckText(vat)+supplyTotalText(net)+netHint;
    setReviewText(vatHint,vatText);
    vatHint.dataset.review=conflict?"invalid":referenceGap||net?.difference?"mismatch":vat.state;
    const text=cleared?"거래처 또는 거래 구분이 바뀌어 원본 총액과 세액을 비웠습니다.":
      field.disabled?"거래처를 먼저 선택하세요.":totalCheckText(result);
    setReviewText(status,text);
    status.dataset.gross=result.state;
    const active=batch?.currentIndex()??0;
    const line=items[active],label=panel.querySelector("[data-supply-label]");
    label.textContent=(items.length>1?active+1+"번째 품목":"선택 품목")+" 원본 공급가 (세액 제외)";
    const note=supplyCheckText(line)+(line.actual?" · 수량 × 단가 "+money(line.actual)+"원":"")+
      (referenceGap||conflict?"":supplyAlternatives(line,{qty:f.qty.value,price:f.price.value}));
    setReviewText(hint,note);
    hint.dataset.review=line.state;
    batch?.showChecks(items);
    panel.dataset.state=cleared&&state==="idle"?"cleared":state;
    setReviewText(summary,conflict?"원본 금액 확인":first>=0?first+1+"번째 확인":state==="match"?
      (result.state==="match"?"일치":vat.state==="match"?"세액 일치":"품목 "+matched+"건 일치"):
      state==="mismatch"?slipDifferenceLabel(result,vat):state!=="idle"?"확인 필요":cleared?"초기화됨":"선택");
    jump.hidden=!target;
    lines.hidden=!reviewLines;
    if(reviewLines)lines.textContent="품목 "+items.length+"건 목록에서 "+(target==="vat"?"세액":"합계")+" 다시 보기";
    entry.hidden=!entryField||f[entryField].disabled||f[entryField].readOnly;
    if(!entry.hidden)entry.textContent=(first>=0?(first+1)+"번째 품목 ":"입력 ")+(entryField==="tax"?"세액":"단가")+" 다시 보기";
    if(!target)return true;
    jump.textContent=(target==="supply"?(first+1)+"번째 품목 공급가":target==="total"?"원본 총액":"원본 세액")+" 확인하기";
    if(!focusIssue)return false;
    // A review jump can switch items before the pending memo blur opens its lookup.
    if(batch&&!batch.canLeaveManualLine())return false;
    if(focusEntry&&!entry.hidden){
      if(first>=0&&first!==active)batch.edit(first);
      focusSlipField(f[entryField]);
      return false;
    }
    panel.open=true;
    if(target==="supply"){
      if(first!==active)batch.edit(first);
      supply.focus();
    }else (target==="vat"?vatField:field).focus();
    return false;
  }
}

function voucherSourceLine(e){
  return {sku:e.sku_id,qty:e.quantity,manualStock:e.manual_stock_id,gross:e.gross};
}

function voucherLineLabels(db){
  const catalog=new Map(db.finance.products.map(p=>[p.id,p]));
  const stocks=new Map((db.stock||[]).map(s=>[s.id,s]));
  return row=>{
    const item=catalog.get(row.sku);
    const stock=manualLineStock(row,catalog,stocks,db.componentRecipes);
    const warehouse=row.manualStock?stock?.warehouse||"창고 확인 필요":"장부만";
    return {product:item?item.code+" "+item.name:"품목",location:warehouse+" · "+money(row.qty)+(item?.unit||"")};
  };
}

export function voucherStockLabels(db){
  let describe;
  return (source,allocation)=>{
    if(!source?.voucher_ref||!source.sku_id||!Number.isSafeInteger(source.quantity)||source.quantity<=0)return "";
    if(allocation&&(!source.id||source.id!==allocation.target_id||!source.party_id||source.party_id!==allocation.party_id||
        !source.reference||source.reference!==allocation.target||
        !((source.kind==="sale"&&allocation.kind==="receipt")||(source.kind==="purchase"&&allocation.kind==="payment"))))return "";
    describe??=voucherLineLabels(db);
    return describe(voucherSourceLine(source)).location;
  };
}

function sourceStockLine(location){
  return location?`<div data-source-stock>원전표 · ${esc(location)}</div>`:"";
}

// The schedule follows the voucher, not the position of a line in the editor.
// Keep each item's effective amount and warehouse together when comparing drafts.
export function dueDraftKey(kind,party,date,cost,rows){
  const lines=rows.map(r=>JSON.stringify([r.sku,r.manualStock||"",r.qty,r.price,r.tax])).sort();
  return JSON.stringify([kind,party,date,cost,lines]);
}

export function dueLineDetails(db,rows,scope){
  function adjustment(row){
    if(!scope||!row?.sku||row.gross!=null)return "";
    const change=lineRoundingBasis({...row,party:scope.party,kind:scope.kind},row.roundingBasis)?.change;
    return change?`<small data-due-adjustment data-internal-note>${highlightWon(esc(itemRoundingText(change)))}</small>`:"";
  }
  if(rows.length<2)return adjustment(rows[0]);
  const describe=voucherLineLabels(db),specs=currentProductSpecs(db);
  return `<details data-due-lines><summary>품목별 예정 금액 · ${rows.length}건</summary>
    <ol>${rows.map(row=>{
      const {product,location}=describe(row);
      const spec=manualSpecLabel(specs.get(row.sku));
      const note=adjustment(row);
      return `<li>${esc(product)}${spec?" · "+spec:""} · ${esc(location)} · <strong>${amountHTML(row.gross??dueTotal([row]),true)}</strong>${note?"<br>"+note:""}</li>`;
    }).join("")}</ol></details>`;
}

// A draft accepted just before midnight can lose its response. Retrying
// exactly that request lets the server acknowledge it without creating another.
export function expiredDraftPlan(data,today,unacknowledged){
  return data.op==="draft"&&!!data.duePlan&&data.duePlan.planned<today&&
    (!unacknowledged||unacknowledged!==JSON.stringify(data));
}

const expiredPlanNotice="예정일이 지났습니다. 제외하고 확정한 뒤 새로 등록하세요.";
export function reviewDueDecision(select,today){
  if(select?.value!=="register"||!select.dataset.planned||select.dataset.planned>=today)return true;
  select.value="";
  select.querySelector('[value="register"]').disabled=true;
  select.closest(".planReview").querySelector("small").textContent=expiredPlanNotice;
  select.focus();
  return false;
}

function bindDueDraft(form,payload,batch,db){
  const f=form.elements,button=$("setDuePlan"),summary=$("dueSummary");
  const label=()=>f.kind.value==="sale"?"수금 예정":"지급 예정";
  let context="",message="";
  function current(){
    if(f.paymentMethod.disabled||f.paymentMethod.value!=="credit"||!f.party.value||!f.date.value)return;
    const rows=batch.dueRows();
    const total=dueTotal(rows);
    if(!total||batch.dueIssue(rows))return;
    const key=dueDraftKey(f.kind.value,f.party.value,f.date.value,f.costType.value,rows);
    return {key,total,multiple:rows.length>1,rows};
  }
  function sync(){
    const now=current();
    if(payload.duePlan&&context!==now?.key){
      delete payload.duePlan;
      message="거래 조건이 바뀌어 예정 내용을 지웠습니다. 필요하면 다시 지정하세요.";
    }
    const plan=payload.duePlan;
    button.hidden=f.paymentMethod.disabled||f.paymentMethod.value!=="credit";
    button.disabled=!now;
    const issue=!now&&!button.hidden?batch.dueIssue()?.message||"":"";
    if(button.title&&button.title!==issue&&$("moneyError").textContent===button.title)
      $("moneyError").textContent="";
    button.title=issue;
    button.textContent=label()+(plan?" 수정":"")+" (Ctrl+M)";
    const remaining=plan&&now.total-plan.amount;
    if(plan){
      summary.replaceChildren(plan.planned+" · ",planMoney(plan.amount)," · "+plan.note+" (미등록)");
      if(remaining)summary.append(" · 일정 미지정 ",planMoney(remaining));
    }else summary.textContent=message;
    summary.hidden=!summary.textContent;
  }
  button.onclick=()=>{
    if($("moneySubmit").disabled||$("dueDraft")?.open||!batch.canLeaveManualLine())return;
    const now=current();
    if(!now)return;
    $("dueDraft")?.remove();
    $("moneyError").textContent="";
    const {key,total,multiple,rows}=now,plan=payload.duePlan,today=kstDate();
    const name=db.parties.find(p=>p.id===f.party.value)?.name?.trim();
    const noteText=name?name+" "+(f.kind.value==="sale"?"수금예정":"지급예정"):label();
    const modal=document.createElement("dialog");
    modal.id="dueDraft";
    modal.className="ledgerPicker";
    modal.setAttribute("aria-labelledby","dueTitle");
    modal.innerHTML=`<h2 id="dueTitle">${label()}</h2>
      <form><div class="amountBody">
        <p>${esc(f.party.selectedOptions[0].text)}<br>${esc(f.date.value)} · ${esc(kinds[f.kind.value])} 합계 <b>${amountHTML(total,true)}</b></p>
        ${dueLineDetails(db,rows,{party:f.party.value,kind:f.kind.value})}
        <label>예정일자<input name="planned" required type="date" min="${today}" max="9999-12-31" aria-describedby="dueDraftError"></label>
        <label>예정 금액 (원)<input name="amount" type="text" required inputmode="numeric" aria-describedby="dueAmountHint dueDraftError" ${multiple?"readonly":""}></label>
        <p><small id="dueAmountHint" role="status"></small>
          ${multiple?"":'<button type="button" data-full>전액 적용</button>'}</p>
        <label>예정사항<input name="note" maxlength="160" required autocomplete="off" aria-describedby="dueDraftError"></label>
        <small>${multiple?"한 전표의 전액을 품목별 금액으로 나누어 같은 날에 등록합니다.":"합계 중 일부 금액도 지정할 수 있습니다."}
          거래 확정 시 일정을 등록할지 선택합니다. 입출금이나 이체는 실행하지 않습니다.</small>
        <div id="dueDraftError" role="alert"></div></div>
        <div class="buttons">${plan?'<button type="button" data-remove>예정 삭제</button>':""}
          <button type="button" data-close>취소</button><button type="submit" class="primary">전표에 적용</button></div>
      </form>`;
    const editor=modal.querySelector("form"),fields=editor.elements,error=modal.querySelector("[role=alert]");
    fields.planned.value=plan?.planned||today;
    fields.amount.value=plan?.amount||total;
    bindPlanInput(fields.amount);
    fields.note.value=plan?.note||(noteText.length<=fields.note.maxLength?noteText:label());
    const hint=modal.querySelector("#dueAmountHint"),full=modal.querySelector("[data-full]");
    function previewAmount(){
      const check=dueAmountReview(fields.amount.value,total,multiple);
      // Recheck the Korean business date if the dialog stayed open overnight.
      const dateIssue=plannedDateIssue(fields.planned,kstDate());
      fields.planned.setAttribute("aria-invalid",String(!!dateIssue));
      fields.amount.setAttribute("aria-invalid",String(!!check.error));
      const missingNote=!fields.note.value.trim();
      fields.note.setAttribute("aria-invalid",String(missingNote));
      error.textContent=dateIssue||check.error||(missingNote?"예정사항을 입력하세요.":"");
      markPlanInput(fields.amount);
      hint.replaceChildren();
      if(!check.error)appendPlanPreview(hint,check,"전액");
      if(full)full.hidden=check.left===0;
      return {...check,dateIssue};
    }
    fields.planned.oninput=fields.planned.oninvalid=previewAmount;
    fields.amount.oninput=previewAmount;
    if(full)full.onclick=()=>{
      fields.amount.value=total;
      previewAmount();
      fields.amount.focus();
    };
    fields.note.oninput=previewAmount;
    previewAmount();
    const apply=editor.querySelector('[type="submit"]');
    editor.onkeydown=e=>planEnter(e,fields,apply,previewAmount);
    modal.querySelector("[data-close]").onclick=()=>modal.close();
    if(plan)modal.querySelector("[data-remove]").onclick=()=>{
      delete payload.duePlan;
      message="";
      sync();modal.close();
    };
    editor.onsubmit=e=>{
      e.preventDefault();
      const {amount,error:invalid,dateIssue}=previewAmount(),note=fields.note.value.trim();
      if(dateIssue){fields.planned.focus();return;}
      if(invalid){fields.amount.focus();return;}
      if(!note){fields.note.focus();return;}
      if(!button.isConnected||current()?.key!==key){modal.close();return;}
      payload.duePlan={planned:fields.planned.value,amount,note};
      context=key;
      message="";
      sync();modal.close();
    };
    modal.onclose=()=>modal.remove();
    document.body.append(modal);
    modal.showModal();
    fields.planned.focus();
  };
  return sync;
}

// One shared editor keeps item lookup, private terms and stock selection identical on every row.
// Mirror manual_stock for one warehouse at the last refresh. The server rechecks
// under lock at posting time, so a shortage must never prevent saving a draft.
function partyHoldBalances(holds,party,stockId=null){
  const balances=new Map();
  for(const h of holds||[]){
    if(!h.stock_id||(stockId&&h.stock_id!==stockId)||h.party_id!==party||
       !["approved","pending"].includes(h.status)||!/^\d+$/.test(h.remaining)||!BigInt(h.remaining))continue;
    const balance=balances.get(h.stock_id)||{approved:0n,pending:0n};
    balance[h.status]+=BigInt(h.remaining);
    balances.set(h.stock_id,balance);
  }
  return balances;
}

function holdBalanceText({approved,pending},unit=""){
  const parts=[];
  if(approved)parts.push("확정 홀딩 "+money(approved)+unit+" (판매가능에서 제외)");
  if(pending)parts.push("승인 대기 "+money(pending)+unit+" (미차감)");
  return parts.join(" · ");
}

function manualHoldMessage(balance,unit){
  return "선택 매출처 · "+holdBalanceText(balance,unit)+"\n수기 전표로는 홀딩 잔량이 바뀌지 않습니다.";
}

export function manualHoldHint(stock,kind,party,holds){
  if(!stock?.id||!party||!["sale","sale_return"].includes(kind))return "";
  const balance=partyHoldBalances(holds,party,stock.id).get(stock.id);
  return balance?"\n"+manualHoldMessage(balance,stock.unit):"";
}

function hasManualWarehouse(original){
  return original?.manual_stock_id&&!original.balju_line&&!original.balju_link&&!original.movement_id;
}

// The return limit belongs to one source line, even when several warehouses share the SKU.
export function returnSplitRows(original,data,allocations){
  if(!original.manual_group||!original.voucher_ref||!original.sku_id||
     !["erp_view","erp_manage"].every(p=>data.permissions.includes(p)))return [];
  const rows=data.finance.entries.filter(row=>row.manual_group===original.manual_group&&
    row.voucher_ref===original.voucher_ref&&row.sku_id===original.sku_id&&
    row.party_id===original.party_id&&row.kind===original.kind&&row.trade_date===original.trade_date);
  if(rows.length<2||!rows.some(row=>row.id===original.id)||rows.some(row=>!validVoucherLine(row.voucher_line)||
     row.state!=="posted"||row.reversal_id||returnStockSource(row)==="연동"))return [];
  const product=data.finance.products.find(p=>p.id===original.sku_id);
  if(!product)return [];
  const unit=product.unit||"";
  return rows.sort((a,b)=>a.voucher_line-b.voucher_line).map(row=>{
    const stock=row.manual_stock_id&&data.stock.find(s=>s.id===row.manual_stock_id&&s.code===product.code);
    const warehouse=row.manual_stock_id?stock?.warehouse||"창고 확인 필요":"장부만";
    const used=allocations.get(row.id),left=row.quantity-(used?.quantity||0);
    const remaining=Number.isSafeInteger(left)&&left>=0?money(left)+unit:"확인 필요";
    return (row.id===original.id?"선택 ":"")+row.voucher_line+"행 · "+warehouse+
      " · 잔여 "+remaining+" / 원수량 "+money(row.quantity)+unit+
      (used?.pending?" · 초안 "+money(used.pending)+unit+" 제외":"");
  });
}

export function returnWarehouseHint(original,warehouse,selected,selectable=true){
  if(!hasManualWarehouse(original))return "";
  if(!selectable)return "원전표 창고를 선택할 수 없습니다. "+
    (selected?"다른 창고를 선택했습니다. 재고 반영 위치를 확인하세요.":"현재 장부만 반영합니다. 창고 상태를 확인하고 반품 잔여를 다시 조회하세요.");
  if(!warehouse)return "";
  return "원전표 창고 "+warehouse+(selected&&selected!==original.manual_stock_id?" · 원전표와 다른 창고를 선택했습니다.":"");
}

export function returnStockDecision(original,row,op,stocks){
  if(!returnSourceLabel(original,row)||original.sku_id!==row.sku_id||
      [original,row].some(e=>e.balju_line||e.balju_link||e.movement_id))return "";
  const origin=returnWarehouseHint(original,stocks.find(s=>s.id===original.manual_stock_id)?.warehouse);
  const selected=stocks.find(s=>s.id===row.manual_stock_id)?.warehouse;
  if(op==="discard"){
    const target=row.manual_stock_id?"반품 창고 "+(selected||"지정됨"):"장부만";
    return [origin,target,"초안 폐기 시 재고 변동 없음"].filter(Boolean).join(" · ");
  }
  if(!["post","reverse"].includes(op))return "";
  if(!row.manual_stock_id&&origin)return origin+" · 이번 반품은 장부만 처리하므로 창고 재고는 바뀌지 않습니다.";
  if(row.manual_stock_id&&!original.manual_stock_id)
    return "원전표는 장부만 처리했습니다. 이번 반품의 재고 "+(op==="reverse"?"취소":"반영")+" 수량을 확인하세요.";
  return "";
}

export function manualWarehouseReset(stock,previousSku,sku,previousParty,party){
  if(!stock||!sku)return "";
  if(previousSku!==sku)return "sku";
  return previousParty&&previousParty!==party?"party":"";
}

export function manualWarehouseResetText(reason){
  if(reason==="party")return "거래처 변경으로 창고 선택 해제";
  if(reason==="sku")return "품목 변경으로 창고 선택 해제";
  return "";
}

// Before a warehouse is chosen, show a reference only. Orders may already be reserved or shipped.
export function unselectedStockHint(stocks,kind,qty){
  if(stocks.length!==1||!trades.includes(kind))return null;
  const [stock]=stocks;
  if(!manualStockPreview(stock,kind,"1"))return null;
  const {warehouse,unit=""}=stock;
  const actual=BigInt(stock.actual),available=BigInt(stock.available);
  const selling=kind==="sale"&&/^\d{1,8}$/.test(qty)&&Number(qty)>0;
  const short=selling&&BigInt(qty)>available;
  const balance=warehouse+" · 실재고 "+money(actual)+unit+" · 판매가능 "+money(available)+unit;
  const issue=available<0n||actual<0n?" · 재고 확인 필요":
    short?" · 별도 출고 시 "+money(BigInt(qty)-available)+unit+" 부족":"";
  return {text:"\n조회 기준 · "+balance+issue,warning:!!issue};
}

export function manualWarehouseHint(stocks,selected,shortage){
  if(stocks.length<2||selected&&!shortage)return "";
  const others=stocks.filter(s=>s.id!==selected);
  const rows=others.slice(0,3).map(s=>s.warehouse+" · 실재고 "+money(s.actual)+s.unit+
    " · 판매가능 "+money(s.available)+s.unit);
  if(others.length>rows.length)rows.push("외 "+(others.length-rows.length)+"곳 · 창고 목록에서 확인하세요.");
  return "\n"+(selected?"다른 창고 재고 · 자동 대체 없음":"창고별 재고 · 조회 기준")+"\n"+rows.join("\n");
}

function manualStockWarning(row,kind,stocks){
  if(!row.manualStock||!["sale","purchase"].includes(kind))return "";
  const preview=manualStockPreview(stocks.get(row.manualStock),kind,row.qty);
  return preview?.warning?preview.text:"";
}

export function manualStockWarnings(lines,kind,stocks){
  return lines.flatMap((row,i)=>manualStockWarning(row,kind,stocks)?[i]:[]);
}

function manualLineStock(line,catalog,stocks,recipes){
  const id=line.manualStock,stock=stocks.get(id);
  if(id&&stock?.code&&stock.code===catalog.get(line.sku)?.code&&!recipes?.[id]?.parts?.length)return stock;
}

// Holds are already reflected in available stock. Show them once per selected
// warehouse item, separately from the quantity being sold.
export function manualLineHoldHints(lines,kind,party,catalog,stocks,recipes,holds){
  const hints=new Map();
  if(kind!=="sale"||!party||!stocks.size||!holds?.length)return hints;
  const balances=partyHoldBalances(holds,party);
  const seen=new Map();
  for(const line of lines){
    const stock=manualLineStock(line,catalog,stocks,recipes);
    const balance=stock&&balances.get(line.manualStock);
    if(!balance)continue;
    if(seen.has(line.manualStock)){
      hints.delete(seen.get(line.manualStock));
      continue;
    }
    seen.set(line.manualStock,line);
    hints.set(line,manualHoldMessage(balance,stock.unit));
  }
  return hints;
}

// Only show estimates for a complete, non-duplicated input. Key by the line
// itself so that moving two identical SKUs across warehouses cannot swap values.
export function manualStockProjections(lines,kind,single,catalog,stocks,recipes){
  const projections=new Map();
  if(!stocks.size||!trades.includes(kind)||lines.some(manualLineIssue)||voucherConflict(lines,single))return projections;
  for(const line of lines){
    const stock=manualLineStock(line,catalog,stocks,recipes);
    if(!stock)continue;
    const preview=manualStockPreview(stock,kind,line.qty);
    if(preview&&!preview.warning)projections.set(line,"확정 시 "+preview.text);
  }
  return projections;
}

export function returnStockLimit(kind,stock,remaining){
  if(kind!=="purchase_return"||!stock||!/^\d+$/.test(remaining)||!/^-?\d+$/.test(stock.available))return null;
  const room=Number(remaining),available=Number(stock.available);
  if(!Number.isSafeInteger(room)||!Number.isSafeInteger(available))return null;
  return Math.max(0,Math.min(room,available));
}

// Reducing to the source line limit must remain possible when no units
// can leave the warehouse. Neither choice changes the warehouse or posts stock.
export function returnQuantityOptions(kind,stock,quantity,max){
  const source=excessReturnLimit(quantity,max);
  const cap=returnStockLimit(kind,stock,max);
  if(cap===null||cap>=Number(max)||!/^\d{1,8}$/.test(max)||Number(max)<1||
      !/^\d{1,8}$/.test(quantity)||Number(quantity)<=cap)
    return {suggested:source,draft:"",notice:""};
  const notice=stock.warehouse+" · "+(cap?
    "재고 반영 시 최대 "+money(cap)+stock.unit+"까지 반출할 수 있습니다.":
    "현재 반출할 수 있는 재고가 없습니다.");
  return {suggested:cap?String(cap):"",draft:source,notice};
}

function knownStockCount(value){
  return Number.isSafeInteger(value)||typeof value==="string"&&/^-?\d+$/.test(value);
}

export function manualKitAvailability(stocks,parts,qty){
  if(!parts.length||!/^\d{1,8}$/.test(qty)||!Number(qty))return null;
  const seen=new Set(),shortages=[];
  let capacity=null;
  for(const part of parts){
    const value=stocks.get(part.stock)?.available;
    if(seen.has(part.stock)||!Number.isSafeInteger(part.qty)||part.qty<1||!knownStockCount(value))return null;
    seen.add(part.stock);
    const available=BigInt(value),perKit=BigInt(part.qty);
    const possible=available>0n?available/perKit:0n;
    if(capacity===null||possible<capacity)capacity=possible;
    const missing=BigInt(qty)*perKit-available;
    shortages.push(missing>0n?missing:0n);
  }
  return {capacity,shortages};
}

export function warehouseKitCapacity(stocks,parent,parts){
  if(!parent?.warehouse||!Array.isArray(parts)||parts.some(p=>!p?.stock||
      p.stock===parent.id||stocks.get(p.stock)?.warehouse!==parent.warehouse))return null;
  const review=manualKitAvailability(stocks,parts,"1");
  if(!review)return null;
  const limiting=[];
  for(const part of parts){
    const stock=stocks.get(part.stock);
    const missing=(review.capacity+1n)*BigInt(part.qty)-BigInt(stock.available);
    if(missing>0n)limiting.push({code:stock.code,unit:stock.unit,missing});
  }
  return {capacity:review.capacity,limiting};
}

// A stock refresh can replace both availability and the recipe without
// changing the parent ids or typed quantity. Cache only within one snapshot.
const kitPreviewCache=new WeakMap();
function showKitRequirements(panel,data,kits,qty,kind){
  if(!panel)return;
  panel.hidden=!kits.length;
  if(panel.hidden){
    panel.open=false;
    panel.lastElementChild.textContent="";
    kitPreviewCache.delete(panel);
    return;
  }
  const basis=JSON.stringify([kits.map(s=>s.id),qty,kind]);
  const cached=kitPreviewCache.get(panel);
  if(cached?.basis===basis&&cached.stock===data.stock&&cached.recipes===data.componentRecipes)return;
  const stocks=new Map(data.stock.map(s=>[s.id,s]));
  panel.lastElementChild.textContent=manualKitRequirements(stocks,data.componentRecipes,kits,qty,kind).join("\n");
  kitPreviewCache.set(panel,{basis,stock:data.stock,recipes:data.componentRecipes});
}

function validManualParts(stocks,recipes,kit,parts){
  return kit.warehouse&&Array.isArray(parts)&&parts.length&&
    new Set(parts.map(p=>p?.stock)).size===parts.length&&
    parts.every(p=>p?.stock&&p.stock!==kit.id&&stocks.get(p.stock)?.warehouse===kit.warehouse&&
      !recipes[p.stock]?.parts?.length&&Number.isSafeInteger(p.qty)&&p.qty>0);
}

// What-if only. A ledger-only kit may consume the same stock as another kit
// or an explicit warehouse sale. Never allocate a kit to a guessed warehouse.
export function manualSharedParts(items,stocks,recipes){
  if(!items.some(item=>item.kitLines?.length)||items.some(item=>item.warning))return [];
  const demand=new Map(),parents=new Map();
  for(const stock of stocks.values()){
    if(stock.code)parents.set(stock.code,parents.has(stock.code)?null:stock);
  }
  for(const [i,{line,code,unit,kitLines}] of items.entries()){
    if(!line.manualStock&&!kitLines?.length)continue;
    const kit=!line.manualStock;
    const stock=kit?parents.get(code):stocks.get(line.manualStock);
    if(!stock?.warehouse||!code||!unit||stock.code!==code||stock.unit!==unit||
        !/^\d{1,8}$/.test(line.qty)||!Number(line.qty))return [];
    const parts=recipes?.[stock.id]?.parts;
    if(kit&&!validManualParts(stocks,recipes,stock,parts))return [];
    if(!kit&&parts?.length)return [];
    for(const part of kit?parts:[{stock:line.manualStock,qty:1}]){
      if(!demand.has(part.stock))demand.set(part.stock,[]);
      demand.get(part.stock).push({index:i,kit,qty:BigInt(line.qty)*BigInt(part.qty)});
    }
  }
  const shared=[];
  for(const [id,uses] of demand){
    if(uses.length<2||!uses.some(use=>use.kit))continue;
    const stock=stocks.get(id);
    if(!stock.code||!stock.unit||!knownStockCount(stock.available))return [];
    const need=uses.reduce((sum,use)=>sum+use.qty,0n),available=BigInt(stock.available);
    shared.push({stock,uses,need,available,missing:need>available?need-available:0n});
  }
  return shared;
}

function sharedPartPreview(shared){
  if(!shared.length)return "";
  const short=shared.filter(row=>row.missing>0n).length;
  return `<details class="priceNote" data-shared-parts data-internal-note ${short?"open":""}>
    <summary>세트와 함께 출고할 때 · 공통 구성품 ${shared.length}건${short?` · <strong style="color:var(--alert)">부족 ${short}건</strong>`:""}</summary>
    <small>조회 시점 기준 · 세트는 장부만 반영하며 이 계산으로 재고를 예약하거나 차감하지 않습니다.</small>
    ${shared.map(({stock,uses,need,available,missing})=>{
      const qty=n=>money(n)+esc(stock.unit);
      return `<p>${esc(stock.warehouse)} · ${esc(stock.code)} · ${esc(stock.name)}<br>
        ${uses.map(use=>(use.index+1)+"번 "+(use.kit?"세트":"단품")+" "+qty(use.qty)).join(" + ")} = ${qty(need)}<br>
        판매가능 ${qty(available)} · ${missing?`<strong style="color:var(--alert)">${qty(missing)} 부족</strong>`:"잔여 "+qty(available-need)}</p>`;
    }).join("")}
  </details>`;
}

export function manualKitRequirements(stocks,recipes,parents,qty,kind){
  const kits=parents.filter(kit=>recipes?.[kit.id]?.parts?.length);
  if(!kits.length)return [];
  if(!/^\d{1,8}$/.test(qty)||!Number(qty))return ["세트 수량을 확인하세요."];
  const lines=["조회 시점 구성 기준 · 재고 예약·차감 없음"];
  if(kits.length>1)lines.push("세트를 처리할 창고 한 곳의 수량만 확인하세요.");
  for(const kit of kits){
    lines.push(kit.warehouse+" · "+money(qty)+"세트");
    const parts=recipes[kit.id].parts;
    if(!validManualParts(stocks,recipes,kit,parts)){
      lines.push("구성품 창고와 수량을 확인하세요.");
      continue;
    }
    const review=kind==="sale"?manualKitAvailability(stocks,parts,qty):null;
    if(kind==="sale"){
      if(!review)lines.push("구성 가능 수량 확인 필요");
      else{
        const gap=BigInt(qty)-review.capacity;
        lines.push("현재 행만 기준 · 구성 가능 "+money(review.capacity)+"세트"+
          (gap>0n?" · "+money(gap)+"세트 부족":" · 요청 수량 충족"));
      }
    }
    for(const [i,part] of parts.entries()){
      const stock=stocks.get(part.stock);
      lines.push(stock.code+" · "+stock.name+" · "+stock.warehouse+" · "+
        money(part.qty)+" × "+money(qty)+" = "+money(BigInt(part.qty)*BigInt(qty))+stock.unit+
        (review?" · 판매가능 "+money(stock.available)+stock.unit+
          (review.shortages[i]?" · 부족 "+money(review.shortages[i])+stock.unit:""):""));
    }
  }
  return lines;
}

function warehouseOption(stock){
  return stock.warehouse+" · 판매가능 "+money(stock.available)+stock.unit;
}

// Refuse a partial refresh: no chosen warehouse may become ledger-only or
// point at a newly configured kit without the operator changing the line.
export function draftStockError(previous,fresh,party,kind,rows){
  const access=priceAccessError(previous,fresh);
  if(access)return access;
  if(!["erp_view","erp_manage"].every(p=>fresh.permissions.includes(p)))
    return "재고 권한이 변경되었습니다. 장부를 다시 조회하세요.";
  if(!trades.includes(kind)||!fresh.parties?.some(p=>p.id===party&&p.trade_side===kind))
    return "거래처와 거래 구분을 다시 확인하세요.";
  if(!fresh.finance||!Array.isArray(fresh.stock)||!Array.isArray(fresh.holds)||!fresh.componentRecipes)
    return "재고와 홀딩을 모두 조회하지 못했습니다.";
  const stocks=new Map(fresh.stock.map(s=>[s.id,s]));
  for(const [index,row] of rows.entries()){
    if(!row.sku)continue;
    const prefix=(index+1)+"번째 품목 · ";
    if(productChanged(previous,fresh,row.sku))return prefix+"품목 정보가 변경되었습니다. 장부를 다시 조회하세요.";
    const code=previous.finance.products.find(p=>p.id===row.sku).code;
    const invalid=prefix+code+" 창고 재고와 구성품을 확인하세요.";
    // Clearing a kit leaves an explicit empty list. Don't treat a partial
    // refresh as permission to pick the parent as ordinary stock.
    for(const prior of previous.stock){
      if(prior.code!==code||!previous.componentRecipes?.[prior.id]?.parts?.length)continue;
      const parent=stocks.get(prior.id);
      if(parent?.code!==code||parent.warehouse!==prior.warehouse||parent.unit!==prior.unit||
          !fresh.componentRecipes[prior.id])return invalid;
    }
    for(const stock of fresh.stock){
      if(stock.code!==code)continue;
      if(!manualStockPreview(stock,kind,"1"))return invalid;
      const recipe=fresh.componentRecipes[stock.id];
      if(recipe===undefined)continue;
      if(!Array.isArray(recipe?.parts))return invalid;
      if(!recipe.parts.length)continue;
      if(!validManualParts(stocks,fresh.componentRecipes,stock,recipe.parts))return invalid;
      for(const {stock:id} of recipe.parts){
        const part=stocks.get(id);
        if(!part.code||!part.unit||!manualStockPreview(part,kind,"1"))return invalid;
      }
    }
    if(!row.manualStock)continue;
    const before=previous.stock.find(s=>s.id===row.manualStock),now=stocks.get(row.manualStock);
    if(!before||!now||now.code!==code||before.code!==code||before.warehouse!==now.warehouse||
        before.unit!==now.unit)
      return prefix+code+" 창고 또는 단위를 다시 확인하세요.";
    if(fresh.componentRecipes[now.id]?.parts?.length)
      return prefix+code+" 창고가 세트 본품으로 변경되었습니다. 장부만 선택한 뒤 구성품을 확인하세요.";
  }
  return "";
}

export function manualStockPreview(stock,kind,qty,undo=false){
  if(!stock||!["purchase","sale","sale_return","purchase_return"].includes(kind)||
    !/^\d{1,8}$/.test(qty)||!Number(qty))return null;
  const values=[stock.actual,stock.available,stock.blocked,stock.held,stock.reserved,stock.safety];
  if(!values.every(n=>Number.isSafeInteger(n)||typeof n==="string"&&/^-?\d+$/.test(n)))return null;
  const [actual,available,blocked,held,reserved,safety]=values.map(n=>BigInt(n));
  const inspection=kind==="sale_return";
  const delta=(kind==="purchase"||inspection)!==undo?BigInt(qty):-BigInt(qty);
  const unit=stock.unit||"";
  const shortage=-delta-(inspection?blocked:available);
  if(delta<0n&&shortage>0n){
    const balance="실재고 "+money(actual)+unit+" · 판매가능 "+money(available)+unit;
    if(inspection)return {warning:true,text:"조회 기준 검수 대기 "+money(shortage)+unit+" 부족 · 반입 취소 불가\n"+
      balance+" · 검수 대기 "+money(blocked)+unit+"\n취소에 필요한 검수 대기 "+money(-delta)+unit+
      "를 판매가능 재고로 대체할 수 없습니다. 검수 내역을 확인하세요."};
    const detail="홀딩 "+money(held)+" · 예약 "+money(reserved)+" · 검수 대기 "+money(blocked)+" · 안전재고 "+money(safety);
    return {warning:true,text:"조회 기준 판매가능 "+money(shortage)+unit+" 부족 · "+(undo?"취소":"확정")+
      " 전 재고 확인\n"+balance+" · "+detail};
  }
  const change=(name,n,by)=>name+" "+money(n)+" → "+money(n+by)+unit;
  const nextAvailable=available+(inspection?0n:delta);
  return {warning:actual<0n||nextAvailable<0n,text:"조회 기준 예상 · "+change("실재고",actual,delta)+
    " · "+change("판매가능",available,inspection?0n:delta)+(inspection?" · "+change("검수 대기",blocked,delta):"")+
    (inspection&&undo?"\n반입 확정 후 같은 창고·품목의 검수 대기분을 검수·폐기했다면 취소가 제한됩니다.":"")};
}

// A partially typed manual row has no SKU yet. Never overwrite its values on bulk selection.
// The reference and payment book apply to the whole voucher. Only defer their
// missing values between lines. Normal form validation still runs on submit.
export function manualAppendInvalid(fields,autoReference){
  return Array.from(fields).find(field=>{
    if(!field.willValidate||field.validity.valid)return false;
    if(field===fields.reference&&autoReference&&!field.value.trim())return false;
    if(field===fields.planBook&&field.validity.valueMissing&&!field.validity.customError)return false;
    return true;
  });
}

// Neither a transient search term nor an unfinished number can be restored
// safely from a line snapshot after the active editor has changed.
export function manualLineBlocker({memo,qty,price,tax}){
  if(memo.value.startsWith("?"))return memo;
  return [qty,price,tax].find(field=>field.validity.badInput);
}

export function manualBatchRoom(rows,current){
  const row=rows[current];
  const blank=!row.sku&&!row.memo&&!row.memoLocked&&!row.manualStock&&row.qty==="1"&&
    !row.price&&(!row.tax||row.tax==="0");
  if(!row.sku&&!blank)return null;
  const existing=new Set(rows.map(r=>r.sku).filter(Boolean));
  return {existing,replace:blank,limit:10-rows.length+Number(blank)};
}

// Match the server's duplicate scope across both save modes. The overall
// cap applies only when all lines share one voucher.
export function voucherConflict(rows,single,kind,stocks){
  const seen=new Map(),groups=[];
  for(const [i,row] of rows.entries()){
    if(!row.sku)continue;
    const key=row.sku+"/"+(row.manualStock||"");
    if(!seen.has(key))seen.set(key,[]);
    const indices=seen.get(key);
    indices.push(i);
    // Preserve the first blocking row even when two groups are interleaved.
    if(indices.length===2)groups.push(indices);
  }
  if(groups.length){
    const messages=groups.map(indices=>{
      const row=rows[indices[0]],stock=row.manualStock&&stocks?.get(row.manualStock);
      const numbers=indices.map(n=>(n+1)+"번째").join(indices.length===2?"와 ":", ");
      let message=numbers+" 줄의 품목과 재고 처리 방식이 중복됩니다. "+
        (row.manualStock?(stock?.warehouse||"같은 창고"):"장부만 처리");
      const quantities=indices.map(n=>rows[n].qty);
      if(quantities.every(q=>/^\d{1,8}$/.test(q)&&Number(q)>0)){
        const sum=quantities.reduce((total,q)=>total+BigInt(q),0n),unit=stock?.unit||"";
        message+=" · "+(indices.length===2?"두 줄":indices.length+"줄")+" 합계 "+money(sum)+unit;
        if(kind==="sale"&&stock&&/^-?\d+$/.test(stock.available)){
          const left=BigInt(stock.available);
          message+=" · 판매가능 "+money(left)+unit;
          if(sum>left)message+=" · "+money(sum-left)+unit+" 부족";
        }
      }
      return message;
    });
    const [first,index]=groups[0];
    return {first,index,groups,indices:groups.flat().sort((a,b)=>a-b),
      message:messages.join(". ")+". 중복을 해소한 뒤 저장하세요."};
  }
  if(single&&sumEntryRows(rows)>=1000000000000n){
    return {message:"한 전표 합계는 1조원 미만이어야 합니다. 각 품목의 금액과 세액을 확인하세요."};
  }
  return null;
}

// Sale/purchase quantities include ledger-only lines. Only the chosen warehouse
// lines move stock, and only when the user confirms the operation.
export function manualQuantityParts(lines,catalog,kind,op="post"){
  if(!["sale","purchase"].includes(kind)||!["post","reverse","discard"].includes(op)||
    lines.some(e=>e.balju_order||e.balju_line||e.balju_link||e.movement_id))return null;
  const qty=slipQuantities(lines,catalog);
  if(!qty)return null;
  const subtotal="수량 "+qty.text;
  if(op==="discard")return {subtotal,movement:"재고 변동 없음"};
  const moved=slipQuantities(lines.filter(e=>e.manual_stock_id),catalog);
  if(!moved)return {subtotal,movement:"장부만"};
  const reverse=op==="reverse";
  const direction=(kind==="purchase")!==reverse?"입고":"출고";
  const ledgerOnly=slipQuantities(lines.filter(e=>!e.manual_stock_id),catalog);
  return {subtotal,movement:(reverse?"취소 시 "+direction:direction+" 예정")+" "+moved.text+
    (ledgerOnly?" / 장부만 "+ledgerOnly.text:"")};
}

export function manualWarehouseSplits(lines,catalog,stocks){
  const groups=new Map();
  for(const {sku_id:id,manual_stock_id:stock,quantity} of lines){
    if(!groups.has(id))groups.set(id,new Map());
    const group=groups.get(id),key=stock||"";
    if(group.has(key)||!/^\d{1,8}$/.test(quantity)||!Number(quantity))return [];
    group.set(key,Number(quantity));
  }
  const summaries=[];
  for(const [id,group] of groups){
    const product=catalog.get(id);
    if(group.size<2||!product)continue;
    const unit=product.unit||"";
    let total=0;
    const parts=[];
    for(const [key,qty] of group){
      total+=qty;
      const name=key?stocks.get(key)?.warehouse||"창고 확인 필요":"장부만";
      parts.push(name+" "+money(qty)+unit);
    }
    summaries.push(product.code+" · 합계 "+money(total)+unit+" · "+parts.join(" / "));
  }
  return summaries;
}

export function manualQuantityReview(lines,catalog,kind,op="post"){
  const parts=manualQuantityParts(lines,catalog,kind,op);
  return parts?parts.subtotal+" / "+parts.movement:"";
}

const manualOrderColumns={code:"품목번호",name:"품목명",unit:"단위",qty:"수량",price:"단가",amount:"금액",tax:"세액",note:"비고·적요"};

// Keep the original line object. Two rows can have the same SKU in different
// warehouses, or even be unfinished when the operator changes their order.
// Compare once per voucher without changing any line or inferring a tax status.
export function voucherTaxComparison(supply,tax){
  const truncate=supply/10n,round=(supply+5n)/10n;
  return {truncate,round,vsTruncate:tax-truncate,vsRound:tax-round};
}

export function lineTaxComparison(supplies,entered){
  let truncate=0n,round=0n;
  for(const amount of supplies){
    const line=voucherTaxComparison(amount,0n);
    truncate+=line.truncate;
    round+=line.round;
  }
  return {truncate,round,vsTruncate:entered-truncate,vsRound:entered-round};
}

// Match the two empty-tax actions, including the line-level gross adjustment.
export function adjustedLineTaxes(supplies,entered,mode){
  let tax=0n;
  for(const supply of supplies){
    const result=roundedManualAmounts(manualAmounts("1",String(supply),"",mode));
    if(result.error)return {error:result.error};
    tax+=BigInt(result.tax);
  }
  return {tax,difference:entered-tax};
}

export function manualOrderRows(lines,catalog,taxFreeItems=new Set(),specs){
  const number=(raw,zero=false)=>/^\d{1,12}$/.test(raw)&&(zero||Number(raw)>0)?BigInt(raw):null;
  return lines.map(line=>{
    const product=catalog.get(line.sku),taxFree=taxFreeItems.has(line.sku);
    const qty=line.qty?.length>8?null:number(line.qty),price=number(line.price),tax=number(line.tax,true);
    const amount=qty===null||price===null?null:qty*price;
    const label=taxFree?(tax>0n?"면세 품목 · 세액 확인":"면세 품목"):"";
    return {line,code:product?.code,name:product?.name,unit:product?.unit,spec:product&&specs?.get(line.sku),qty,price,amount,tax,taxFree,label,
      qtyReminder:quantityUnitReminder(line.qtyBasis,product?.unit,line.qty),
      note:[line.itemNote?.trim(),label,line.memo.trim()].filter(Boolean).join(" · ")};
  });
}

function manualSpecLabel(spec,index){
  if(!spec)return "";
  const id=index==null?"":` id="manualSpec${index}"`;
  return `<small data-line-spec${id}>현재 규격 · ${esc(spec)}</small>`;
}

export function manualActionDetail({line,qty,unit},gross,catalog,stocks,recipes){
  if(!line.sku)return "품목 미선택";
  const stock=manualLineStock(line,catalog,stocks,recipes);
  const warehouse=line.manualStock?stock?.warehouse||"창고 확인 필요":"장부만";
  const quantity=qty==null?"수량 확인 필요":money(qty)+(unit||"");
  return [warehouse,quantity,gross==null?"입력 중":"합계 "+money(gross)+"원"].join(" · ");
}

export function sortManualOrder(rows,key,desc=false){
  if(!Object.hasOwn(manualOrderColumns,key))return rows.slice();
  const compare=new Intl.Collator("ko",{numeric:true}).compare;
  return rows.slice().sort((a,b)=>{
    const x=a[key],y=b[key];
    const emptyX=x==null||x==="",emptyY=y==null||y==="";
    if(emptyX||emptyY)return Number(emptyX)-Number(emptyY);
    const delta=typeof x==="bigint"?(x<y?-1:x>y?1:0):compare(x,y);
    return desc?-delta:delta;
  });
}

function manualSplitSummary(rows,catalog,stocks){
  return manualWarehouseSplits(rows,catalog,stocks)
    .map(text=>`<p data-warehouse-split>${esc(text)}</p>`).join("");
}

function showManualOrder(initial,current,caption,slipNote,single,valid,kind,catalog,stocks,apply){
  const modal=document.createElement("dialog");
  modal.id="manualSort";
  modal.setAttribute("aria-labelledby","manualSortTitle");
  const columns=Object.entries(manualOrderColumns);
  const completed=initial.filter(r=>valid(r.line));
  const supply=completed.reduce((sum,r)=>sum+r.amount,0n);
  const tax=completed.reduce((sum,r)=>sum+r.tax,0n);
  const reviews=initial.filter(r=>changedTaxBasis(r.line)||(r.taxFree&&r.tax>0n)).length;
  const qtyReviews=initial.filter(r=>r.qtyReminder).length;
  modal.innerHTML=`<h2 id="manualSortTitle">업체 입출내역 순서 변경</h2>
    <p>${esc(caption)}</p>
    ${slipNote?`<details data-order-note>
      <summary>전표 참고사항 · 공통 · 내부용</summary>
      <textarea readonly rows="2" aria-label="전표 참고사항 · 내부용">${esc(slipNote)}</textarea>
    </details>`:""}
    <div class="orderToolbar">
      <span role="status"></span>
      <select aria-label="정렬 기준"><option value="">직접 배치</option>${opts(columns,"")}</select>
      <button type="button" data-direction>오름차순</button>
      <button type="button" data-reset>원래 순서</button>
    </div>
    <div class="orderHeader"><span>순서</span>${columns.map(([key,label])=>
      `<button type="button" data-sort="${key}">${label}</button>`).join("")}</div>
    <div class="manualOrder"></div>
    <p data-order-totals>
      ${completed.length<initial.length?"입력 완료 "+completed.length+"건만 합산 · ":""}
      공급가 ${money(supply)}원 · 세액 ${money(tax)}원 · <strong>합계 ${money(supply+tax)}원</strong>
      ${qtyReviews?" · 수량 재확인 "+qtyReviews+"건":""}
      ${reviews?" · 세액 재확인 "+reviews+"건":""}
      <span data-order-duplicate aria-live="polite" hidden></span>
    </p>
    <div data-order-splits></div>
    <p>↑↓ 선택 · Ctrl+↑↓ 순서 이동 · 확인한 순서대로 ${single?"품목":"전표"} 번호가 붙습니다.</p>
    <div class="buttons"><button type="button" data-up>위로</button><button type="button" data-down>아래로</button>
      <button type="button" data-close>취소</button><button type="button" data-apply class="primary">확인</button></div>`;
  const get=selector=>modal.querySelector(selector);
  const rows=get(".manualOrder"),up=get("[data-up]"),down=get("[data-down]");
  const picker=get("select"),direction=get("[data-direction]"),reset=get("[data-reset]");
  let order=initial.slice(),selected=current,key="",desc=false;
  const displayNumber=n=>n==null?"—":money(n);
  function display(focus=true){
    // Row numbers refer to this preview, not the underlying draft until applied.
    const complete=completed.length===order.length;
    const issue=voucherConflict(order.map(r=>r.line),single&&complete,kind,stocks);
    const splits=get("[data-order-splits]");
    splits.innerHTML=issue||!complete?"":manualSplitSummary(order.map(({line})=>({
      sku_id:line.sku,quantity:line.qty,manual_stock_id:line.manualStock
    })),catalog,stocks);
    const paired=new Map();
    for(const group of issue?.groups||[]){
      for(const i of group)paired.set(i,i===group[0]?group[1]:group[0]);
    }
    const warning=get("[data-order-duplicate]");
    warning.hidden=!issue;
    warning.textContent=issue?" · "+issue.message:"";
    rows.innerHTML=order.map((r,i)=>`<button type="button" data-index="${i}" aria-pressed="${selected===i}">
      <span class="orderNumber">${i+1}</span>
      <span class="orderCode">${esc(r.code||"—")}</span>
      <strong class="orderName">${esc(r.name||"품목 선택")}
        ${manualSpecLabel(r.spec)}
        <small>${esc(r.line.warehouse||"장부만")}</small>
        ${r.projection?`<small data-line-projection>${esc(r.projection)}</small>`:""}</strong>
      <span class="orderUnit">${esc(r.unit||"—")}</span>
      <span data-value="qty">${displayNumber(r.qty)}</span>
      <span data-value="price">${displayNumber(r.price)}</span>
      <span data-value="amount">${displayNumber(r.amount)}</span>
      <span data-value="tax">${displayNumber(r.tax)}</span>
      <span class="orderNote">${valid(r.line)?"":"<b>입력 중</b> "}${r.label?"<b>"+r.label+"</b> ":""}${r.taxReminder?"<b>"+esc(r.taxReminder)+"</b> ":""}
        ${r.adjustment?`<small data-line-adjustment data-internal-note>10원 반올림 · 세액 ${r.adjustment.delta>0?"+":""}${money(r.adjustment.delta)}원</small>`:""}
        ${r.qtyReminder?"<b>"+esc(r.qtyReminder)+"</b> ":""}
        ${r.reviewPrice?"<b>단가 재확인</b> ":""}
        ${paired.has(i)?`<b data-order-pair>${paired.get(i)+1}번과 중복</b>`:""}
        ${r.stockWarning?`<b data-order-stock>${esc(r.stockWarning)}</b>`:""}
        ${r.holdHint?`<small data-line-hold>${esc(r.holdHint)}</small>`:""}
        ${r.unchecked?`<b data-order-conflict>${kind==="sale"?"매출":"매입"} 중복 확인 불가</b>`:""}
        ${r.conflict?`<b data-order-conflict>중복 확인 · ${esc(r.conflict)}</b>`:""}${esc(r.line.memo)}
        ${r.recent?`<small data-line-recent data-internal-note>${esc(r.recent)}</small>`:""}
        ${r.privateLabel?`<small data-line-private>${esc(r.privateLabel)}</small>`:""}
        ${r.line.itemNote?`<small data-internal-note>내부 비고 · ${esc(r.line.itemNote)}</small>`:""}</span>
      </button>`).join("");
    picker.value=key;
    direction.disabled=!key;
    direction.textContent=desc?"내림차순":"오름차순";
    reset.disabled=!key&&order.every((r,i)=>r===initial[i]);
    for(const button of modal.querySelectorAll("[data-sort]")){
      const field=button.dataset.sort,active=key===field;
      button.setAttribute("aria-pressed",String(active));
      button.textContent=manualOrderColumns[field]+(active?(desc?" ↓":" ↑"):"");
    }
    get("[role=status]").textContent=(key?manualOrderColumns[key]+" "+direction.textContent+" · ":"")+
      (selected+1)+" / "+order.length+" 선택";
    up.disabled=selected===0;
    down.disabled=selected===order.length-1;
    const row=rows.children[selected];
    if(focus)row.focus({preventScroll:true});
    row.scrollIntoView({block:"nearest"});
  }
  function sortBy(field,descending){
    const active=order[selected];
    key=field;
    desc=descending;
    order=sortManualOrder(order,key,desc);
    selected=order.indexOf(active);
    display(false);
  }
  for(const button of modal.querySelectorAll("[data-sort]")){
    const field=button.dataset.sort;
    button.onclick=()=>sortBy(field,key===field&&!desc);
  }
  picker.onchange=()=>sortBy(picker.value,false);
  direction.onclick=()=>sortBy(key,!desc);
  reset.onclick=()=>{
    selected=initial.indexOf(order[selected]);
    order=initial.slice();
    key="";desc=false;
    display();
  };
  rows.onclick=e=>{
    const target=e.target.closest("[data-index]");
    if(target){selected=Number(target.dataset.index);display();}
  };
  rows.onkeydown=e=>{
    const target=e.target.closest("button[data-index]");
    if(!target||e.defaultPrevented||e.isComposing||e.keyCode===229||e.altKey||e.shiftKey||e.metaKey||
       !["ArrowUp","ArrowDown"].includes(e.key))return;
    e.preventDefault();
    if(e.repeat&&e.ctrlKey)return;
    const delta=e.key==="ArrowUp"?-1:1;
    selected=Number(target.dataset.index);
    const next=selected+delta;
    if(next>=0&&next<order.length){
      if(e.ctrlKey)return move(delta);
      selected=next;
    }
    display();
  };
  function move(delta){
    const next=selected+delta;
    if(next<0||next>=order.length)return;
    [order[selected],order[next]]=[order[next],order[selected]];
    selected=next;
    key="";desc=false;
    display();
  }
  up.onclick=()=>move(-1);
  down.onclick=()=>move(1);
  get("[data-close]").onclick=()=>modal.close();
  get("[data-apply]").onclick=()=>{
    modal.close();
    // Showing the dialog can blur a tax field and refresh its line object.
    // Return the permutation of the original rows, not stale draft values.
    apply(order.map(item=>initial.indexOf(item)));
  };
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
  display();
}

const missingItemParty="거래처를 먼저 선택하세요.";
const manualItemLimit="한 번에 품목 10개까지 입력할 수 있습니다.";
export function manualLineIssue(row){
  if(!row.sku)return {field:"sku",message:"등록된 품목을 선택하세요."};
  if(!row.memo.trim()||row.memo.startsWith("?"))return {field:"memo",message:"적요를 입력하거나 검색을 완료하세요."};
  return entryAmountIssue(row);
}

function privateQuoteName(quote){
  return quote.alias+(quote.revision>0?" · "+quote.revision+"차":"");
}

function unappliedPrivateComparison(comparison){
  return comparison.text+(comparison.different?"":" · 전용 조건 미적용");
}

export function privateLineSource(line,items,kind,party){
  const quote=privateQuote(items,{kind,party_id:party,sku_id:line.sku});
  const comparison=privatePriceComparison(quote,line.price,line.qty);
  if(!comparison)return "";
  if(!comparison.different&&line.privateBasis===quote.id&&line.privateBasis&&Number(line.qty)===quote.quantity)
    return "전용 적용 중 · "+privateQuoteName(quote);
  const basis=quote.revision>0?"비교 기준 · "+privateQuoteName(quote)+" · ":"";
  return basis+unappliedPrivateComparison(comparison);
}

function recentPriceScope(terms,source,qty){
  if(terms.recentPair==null)return "";
  return terms.recentPair&&terms.qty===qty&&qty===String(source.quantity)?"수량·단가":"단가만";
}

// Only identify the historical order inside the editor. A price lookup
// does not link the new manual line to that order.
function recentSourceReference(source){
  const order=orderReference(source);
  return [recentVoucherLabel(source),order&&"참고 원거래 · "+order].filter(Boolean).join(" · ");
}

function recentQuantitySource(terms,entries,kind,party,sku,qty,day){
  if(!terms?.recentQtyId||terms.qty!==qty)return "";
  const source=entries.get(terms.recentQtyId);
  if(source?.state!=="posted"||source.reversal_id||source.kind!==kind||source.party_id!==party||
      source.sku_id!==sku||String(source.quantity)!==qty)return "";
  return ["선택 수량 "+money(qty),source.trade_date,recentSourceReference(source)].join(" · ")+
    (source.trade_date>day?" · 거래일 확인":"");
}

function retainedQuantityLabel(terms,kind,party,sku,qty,privateBasis){
  if(!terms?.qtyOrigin||terms.kind!==kind||terms.party!==party||terms.sku!==sku||
      terms.qty!==qty||privateBasis||terms.catalogPair||!/^\d{1,8}$/.test(qty))return "";
  return terms.qtyOrigin+" 수량 "+money(qty)+" · 수량만 유지";
}

export function recentLineSource(line,entries,kind,party,day,priceContext){
  const terms=line.appliedTerms;
  const checked=(label,id)=>{
    const note=label&&id&&priceContext?.(entries.get(id));
    return note?label+" · "+note:label;
  };
  return [retainedQuantityLabel(terms,kind,party,line.sku,line.qty,line.privateBasis),
    checked(recentQuantitySource(terms,entries,kind,party,line.sku,line.qty,day),terms?.recentQtyId),
    checked(selectedPriceSource(line,entries,kind,party,day),terms?.recentId)].filter(Boolean).join(" / ");
}

function selectedPriceSource(line,entries,kind,party,day){
  const chosen=line.appliedTerms;
  const note=calculatorPriceNote(chosen,kind,party,line.sku,line.qty,line.price);
  if(note)return note;
  if(chosen?.privatePriceOrigin&&!line.privateBasis&&chosen.kind===kind&&chosen.party===party&&
      chosen.sku===line.sku&&chosen.price===line.price&&/^\d+$/.test(line.price))
    return "전용품목 단가 "+money(line.price)+"원 · 단가만 유지";
  if(chosen?.catalogLabel&&chosen.price!=null&&chosen.price===line.price&&chosen.kind===kind&&
      chosen.party===party&&chosen.sku===line.sku){
    return "선택 기준 · "+chosen.catalogLabel+(chosen.catalogPair&&chosen.qty===line.qty?" · 수량·단가":" · 단가만");
  }
  const id=line.appliedTerms?.recentId;
  if(!id)return "";
  const source=entries.get(id);
  if(source?.state!=="posted"||source.reversal_id||source.kind!==kind||source.party_id!==party||
      source.sku_id!==line.sku||String(source.price)!==line.price)return "";
  return ["선택 단가",recentPriceScope(chosen,source,line.qty),source.trade_date,recentSourceReference(source),historicalPrivateLabel(source)].filter(Boolean).join(" · ")+
    (source.trade_date>day?" · 거래일 확인":"");
}

// The reservation identifies the component warehouse even after a kit recipe changes.
export function ledgerProductStock(row,db){
  if(!row.movement_id)return row.manual_stock_id;
  const operation=row.kind==="sale"?"ship":row.kind==="sale_return"?"return":null;
  if(!operation||!row.party_id||!row.sku_id||row.manual_stock_id)return;
  const move=db.fulfilment?.find(m=>m.action_id===row.movement_id);
  if(!move?.reservation_id||move.operation!==operation||move.party_id!==row.party_id||move.sku_id!==row.sku_id)return;
  const order=db.orders?.find(o=>o.id===move.reservation_id);
  if(order?.party_id===row.party_id)return order.stock_id;
}

export function ledgerHistorySide(row){
  if(!row?.party_id||!row.sku_id||row.cost_type)return;
  if(row.kind==="sale"||row.kind==="sale_return")return "sale";
  if(row.kind==="purchase"||row.kind==="purchase_return")return "purchase";
}

// F8 retains the original ledger. Compare the selected line against the refreshed data.
export function tradeBasisNotice(entries,linked,scope){
  if(entries===linked)return "";
  if(!Array.isArray(linked))return "연결 거래와 대조 불가 · 장부를 다시 조회하세요.";
  const prior=latestPrice(entries,scope),current=latestPrice(linked,scope);
  return (prior?priceLineIssue(prior,current):current)?
    "이전 단가 근거 전표가 바뀌었습니다. 현재 내역은 기존 조회 기준입니다. 장부를 다시 조회한 뒤 확인하세요.":
    "연결 거래 재조회는 이전 단가와 F8 내역에 반영되지 않습니다.";
}

function showVoucherHistory(db,partyId,side,product,{fromLedger=false,returnEntry,through,linked=db}={}){
  const voucherParty=db.parties.find(p=>p.id===partyId);
  // The prior price on an unsaved trade is selected by transaction day and ledger, not row order.
  const tradeBasis=through&&voucherParty&&trades.includes(side)?{
    side,sku:product.id,party:partyId,through,
    entry:latestPrice(db.finance.entries,{sku_id:product.id,kind:side,party_id:partyId,trade_date:through})?.id
  }:null;
  if(tradeBasis&&linked!==db)tradeBasis.notice=tradeBasisNotice(db.finance.entries,linked?.finance?.entries,
    {sku_id:product.id,kind:side,party_id:partyId,trade_date:through});
  slipSearch(db,null,product.code,null,null,{fromVoucher:true,fromLedger,fromReturn:!!returnEntry,returnEntry,voucherParty,side,tradeBasis},product);
}

export function manualPreviewPayment(kind,single,method,plan,book){
  if(!method)return "";
  if(!single)return "결제는 전표별로 등록합니다.";
  if(method==="credit"){
    const action=kind==="sale"?"수금":"지급";
    return "외상 · "+action+(plan?" 예정 "+plan.planned+" · "+money(plan.amount)+"원 · 일정 미등록":" 일정 미지정");
  }
  return paymentNames[method]?"결제 예정 · "+paymentNames[method]+" · "+
    (book?bookLabel(book)+" · 장부 미반영":"장부 선택 필요"):"";
}

function extraCategoryIds(form){
  return Array.from(form.querySelectorAll(".extraCategories [data-extra]"),b=>b.dataset.extra);
}

export function manualPreviewCategories(categories,primary,extras,single){
  if(!primary)return "거래범주 미지정";
  const active=new Map(categories.filter(c=>!c.retired).map(c=>[c.id,categoryLabel(c)]));
  const ordered=[primary,...extras].map(id=>active.get(id));
  if(ordered.some(label=>!label))return "거래범주를 다시 확인하세요.";
  const [first,...rest]=ordered;
  return (single?"한 전표":"분리 전표 공통")+" · 대표 거래범주 "+first+
    (rest.length?" · 추가 "+rest.length+"건　"+rest.join(" / "):"");
}

export function manualPreviewMarks(priority,checked,basis,single){
  const level=priorityText({slip_priority:priority});
  const proof=basis?(checked?"증빙없음 (본지사 기본값)":"증빙없음 해제 (이번 전표)"):(checked?"증빙없음":"");
  if(!level&&!proof)return "";
  return `<p data-preview-marks data-internal-note>${single?"한 전표":"분리 전표 공통"} · 내부용
    ${level?`<button type="button" data-review-priority>자료중요도 · ${level}</button>`:""}
    ${proof?`<button type="button" data-review-proof>${proof}</button>`:""}</p>`;
}

export function manualPreviewNote(value,single){
  const note=value?.trim();
  if(!note)return "";
  return `<details class="priceNote" data-internal-note data-preview-note>
    <summary>${single?"한 전표":"분리 전표 공통"} · 참고사항 · 내부용</summary>
    <p style="white-space:pre-wrap">${esc(note)}</p>
    <button type="button" data-review-note>참고사항 수정</button>
  </details>`;
}

// Reuse the save-time checks, including offsetting differences between items.
// The references are optional and belong only to the current editor.
export function previewReferenceCheck(lines,total,vat){
  const result=compareDraftAmounts(total,lines,vat);
  if(result.state==="idle")return null;
  const summary=[result.conflict||result.referenceGap,totalCheckText(result.total),vatCheckText(result.vat)];
  const problems=[];
  const notes=result.items.map((item,i)=>{
    if(item.state==="idle"||item.state==="match")return "";
    problems.push(i+1);
    return (item.expected==null?"":"원본 "+money(item.expected)+"원 · ")+supplyCheckText(item);
  });
  const checked=result.matched+problems.length;
  if(checked)summary.push("품목별 공급가 "+lines.length+"건 중 "+checked+"건 대조 · "+result.matched+"건 일치");
  if(problems.length)summary.push("공급가 확인 · "+problems.join(", ")+"번 품목");
  return {text:summary.filter(Boolean).join(" · "),notes,target:result.target};
}

function previewManualLines(items,heading,caption,conflict,form,categories,catalog,kind,stocks,recipes,single,edit){
  const {date,slipCategory,slipNote,slipPriority,noProof,paymentMethod,planBook}=form.elements;
  const payment=single&&paymentMethod&&!paymentMethod.disabled?
    (paymentMethod.value!=="credit"&&planBook&&!planBook.disabled?planBook:paymentMethod):null;
  const proof=noProof?.disabled?null:noProof;
  const check=previewReferenceCheck(items.map(item=>item.roundingIssue?{...item.line,tax:""}:item.line),
    form.querySelector("[data-slip-review]")?.value||"",form.querySelector("[data-vat-review]")?.value||"");
  const lookup=form.querySelector(".categoryLookup input");
  const pending=!!lookup?.value.trim();
  const categoryText=slipCategory?manualPreviewCategories(categories,slipCategory.value,extraCategoryIds(form),single):
    form.querySelector("[data-inactive-party-category]")?.textContent;
  const modal=document.createElement("dialog");
  modal.id="manualPreview";
  modal.className="ledgerPicker";
  modal.setAttribute("aria-label",heading);
  modal.style.overflowWrap="anywhere";
  const completed=[];
  let supply=0n,tax=0n;
  const rows=items.map(({line,code,name,unit,spec,qty,price,amount,tax:vat,taxFree,warning,stockLabel,stockWarning,projection,holdHint,recent,privateLabel,kitLines},i)=>{
    const issue=manualLineIssue(line)||items[i].roundingIssue;
    if(!issue){
      supply+=amount;tax+=vat;
      completed.push({sku_id:line.sku,quantity:line.qty,manual_stock_id:line.manualStock});
    }
    const detail=issue?(unit?"단위 "+unit+" · ":"")+issue.message:
      money(qty)+(unit||"")+" × "+money(price)+"원 · 공급가 "+money(amount)+"원 · 세액 "+money(vat)+"원";
    return `<button type="button" data-edit="${i}"><span><strong>${i+1}. ${esc(name||"품목 미선택")}</strong> ${esc(code)}
      ${spec?"<br>"+manualSpecLabel(spec):""}
      ${line.memo.trim()?"<br>적요 · "+esc(line.memo.trim()):""}
      ${line.itemNote?`<small data-internal-note data-preview-item-note><br>품목 비고 · 내부용 · ${esc(line.itemNote)}</small>`:""}
      <br>${esc(detail)}${taxFree?" · 면세 품목":""}${stockLabel?"<br>"+esc(stockLabel):""}
      ${items[i].adjustment?`<br><small data-line-adjustment data-internal-note>${esc(itemRoundingText(items[i].adjustment))}</small>`:""}
      ${check?.notes[i]?`<br><strong data-internal-note data-preview-supply style="color:var(--alert)">${esc(check.notes[i])}</strong>`:""}
      ${projection?`<br><small data-line-projection>${esc(projection)}</small>`:""}
      ${holdHint?`<br><small data-line-hold>${esc(holdHint)}</small>`:""}
      ${recent?`<br><small data-line-recent data-internal-note>${esc(recent)}</small>`:""}
      ${privateLabel?`<br><small data-line-private>${esc(privateLabel)}</small>`:""}
      ${stockWarning?'<br><strong class="lineConflict">'+esc(stockWarning)+'</strong>':""}
      ${warning?"<br>"+esc(warning):""}</span>
      <strong>${issue?"입력 중":money(amount+vat)+"원"}</strong></button>
      ${kitLines?.length?`<details class="priceNote" data-line-kit="${i}"><summary>${i+1}. ${esc(code)} · 세트 구성품별 소요량</summary>
        <small>${kitLines.map(text=>esc(text)).join("<br>")}</small></details>`:""}`;
  }).join("");
  const complete=completed.length,quantities=manualQuantityReview(completed,catalog,kind);
  const dateIssue=entryDateWarning(date.validity,date.max)||date.validationMessage;
  modal.innerHTML=`<h2>${heading}</h2><p>${esc(caption)}</p>
    <p>내부 검토용 · 미저장 · 발행 및 전송 없음</p>
    ${payment?`<button type="button" data-review-payment>${payment===planBook?"결제장부 확인":"결제방법 확인"}</button>`:""}
    ${categoryText?`<p data-preview-category>${esc(categoryText)}
      ${pending?" · 검색 중인 거래범주는 선택되지 않았습니다.":""}
      ${slipCategory&&!slipCategory.disabled?'<button type="button" data-review-category>거래범주 확인</button>':""}</p>`:""}
    ${manualPreviewMarks(slipPriority?.value,proof?.checked,proof?.dataset.basis==="true",single)}
    ${manualPreviewNote(slipNote?.value,single)}
    ${check?`<p data-internal-note data-preview-reference class="${check.target?"baljuWarning":"priceNote"}">
      원본 대조 · ${esc(check.text)}
      ${check.target?'<button type="button" data-review-reference>원본 금액 확인</button>':""}</p>`:""}
    ${kind==="sale"&&!conflict&&complete===items.length?sharedPartPreview(manualSharedParts(items,stocks,recipes)):""}
    ${dateIssue?`<p class="baljuWarning">${esc(dateIssue)} <button type="button" data-review-date>거래일 확인</button></p>`:""}
    <div class="pickerList">${rows}</div>
    <p>${complete===items.length?complete+"건":items.length+"건 중 입력 완료 "+complete+"건만 합산"} · 공급가 ${money(supply)}원 · 세액 ${money(tax)}원 · <strong>합계 ${money(supply+tax)}원</strong></p>
    ${quantities?`<p data-preview-quantity>입력 완료 기준 · ${esc(quantities)}</p>`:""}
    ${conflict||complete!==items.length?"":manualSplitSummary(completed,catalog,stocks)}
    ${conflict?"<p>"+esc(conflict.message)+"</p>":""}
    <div class="buttons"><span>↑ ↓ 품목 이동 · Enter로 선택한 품목 수정</span><button type="button" data-close>닫기</button></div>`;
  const buttons=Array.from(modal.querySelectorAll("[data-edit]"));
  modal.onkeydown=e=>{
    if(!plainEntryKey(e,true)||!["ArrowDown","ArrowUp","Home","End"].includes(e.key))return;
    const index=buttons.indexOf(e.target);
    if(index<0&&!e.target.hasAttribute("data-close"))return;
    e.preventDefault();
    const last=buttons.length-1;
    const next=e.key==="Home"?0:e.key==="End"?last:e.key==="ArrowDown"?Math.min(last,index+1):
      index<0?last:Math.max(0,index-1);
    buttons[next]?.focus();
  };
  modal.onclick=e=>{
    const button=e.target.closest("button");
    if(!button)return;
    modal.close();
    if(button.hasAttribute("data-review-payment"))payment?.focus();
    if(button.hasAttribute("data-review-reference"))form.querySelector("[data-review-amount]")?.click();
    if(button.hasAttribute("data-review-date"))date.focus();
    if(button.hasAttribute("data-review-category"))(pending?lookup:slipCategory).focus();
    if(button.hasAttribute("data-review-note"))slipNote.focus();
    if(button.hasAttribute("data-review-priority"))slipPriority.focus();
    if(button.hasAttribute("data-review-proof"))noProof.focus();
    if(button.hasAttribute("data-edit"))edit(Number(button.dataset.edit));
  };
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
  modal.querySelector("[data-close]").focus();
}

export function quantityUnitReminder(basis,unit,qty){
  if(!basis||!unit||!basis.unit||basis.unit===unit||basis.qty!==qty)return "";
  return "수량 재확인 · "+basis.unit+" → "+unit+" · "+money(qty)+" "+unit;
}

function bindQuantityReview(form,terms,unitFor,focusSlipField,copied=false){
  const f=form.elements,save=$("moneySubmit");
  const qtyHint=document.createElement("p"),keepQty=document.createElement("button");
  qtyHint.className="baljuWarning";
  qtyHint.dataset.retainedQty="";
  qtyHint.setAttribute("role","status");
  qtyHint.hidden=true;
  keepQty.type="button";
  keepQty.textContent="현재 수량 유지";
  qtyHint.append(document.createTextNode(""),keepQty);
  terms.priceHint.before(qtyHint);
  function rememberQuantity(){
    const unit=unitFor(f.sku.value),qty=f.qty.value;
    terms.qtyBasis=unit&&/^[1-9]\d{0,7}$/.test(qty)?{unit,qty}:null;
  }
  f.qty.addEventListener("input",rememberQuantity);
  keepQty.onclick=()=>{
    if(save.disabled||qtyHint.hidden||f.qty.disabled||f.qty.readOnly||!f.qty.reportValidity())return;
    rememberQuantity();
    form.oninput();
    focusSlipField(f.qty);
  };
  if(copied)rememberQuantity();
  return ()=>{
    if(terms.qtyBasis?.qty!==f.qty.value)terms.qtyBasis=null;
    const reminder=f.qty.disabled||f.costType.value?"":quantityUnitReminder(terms.qtyBasis,unitFor(f.sku.value),f.qty.value);
    qtyHint.hidden=!reminder;
    if(qtyHint.firstChild.data!==reminder+" ")qtyHint.firstChild.data=reminder+" ";
  };
}

// Keep the original line numbers and deltas even if the net difference is zero.
// This describes the initial copy, never the operator's subsequent edits.
export function statementRoundingReview(rows,exempt){
  const lines=[];
  let adjusted=0,blocked=0;
  rows.forEach((row,index)=>{
    const result=roundItemGross(row.quantity,row.price,row.tax,exempt.has(row.sku_id));
    if(!result)return;
    if(result.error)blocked++;else adjusted++;
    lines.push({index,sku:row.sku_id,text:itemRoundingText(result)});
  });
  return {lines,adjusted,blocked};
}

export function copiedStatementItem(row,product,scope){
  const memo=product.name.slice(0,160),qty=String(row.quantity),price=String(row.price),tax=String(row.tax);
  return {sku:row.sku_id,memo,autoMemo:memo,qty,price,tax,
    qtyBasis:product.unit?{unit:product.unit,qty}:null,
    priceBasis:retainedPriceBasis(null,scope,price),
    taxBasis:{scope,qty,price,tax,method:"전표 복사",sourceDay:row.trade_date}};
}

function manualItemEditor(form,products,payload,db,terms,taxFreeItems,entries,{linkData,linkedReturnNote,priceContext},focusSlipField,copyExtras,refreshInput,verifyPrice,verifyTax,finishAmount){
  const hasExemptTax=row=>taxFreeItems.has(row.sku)&&/^\d{1,12}$/.test(row.tax)&&Number(row.tax)>0;
  let catalog,lineSpecs;
  // The link lookup can refresh while a different line is being edited.
  let bySku,indexed;
  function linkedMatch(row){
    if(!row.sku)return;
    const data=linkData(f.party.value,row.sku);
    // null means the refreshed data cannot be used, undefined means no match.
    if(!data)return null;
    if(indexed!==data){
      bySku=linkedEntriesBySku(data.finance.entries);
      indexed=data;
    }
    const scope={kind:f.kind.value,party_id:f.party.value,trade_date:f.date.value,sku_id:row.sku};
    return manualLinkSummary(matchingTradeSources(bySku.get(row.sku)||[],scope,row.qty,row.price,row.tax),row.tax,linkedReturnNote);
  }
  const add=$("addManualItem"),list=$("manualItemList"),f=form.elements;
  const unitFor=sku=>{
    if(!sku)return "";
    catalog??=new Map(db.finance.products.map(p=>[p.id,p]));
    return catalog.get(sku)?.unit;
  };
  const quantityReminder=row=>quantityUnitReminder(row.qtyBasis,unitFor(row.sku),row.qty);
  const updateQuantity=bindQuantityReview(form,terms,unitFor,focusSlipField,copyExtras.length>0);
  const recentFor=line=>recentLineSource(line,entries,f.kind.value,f.party.value,priceCutoff(f.date),priceContext);
  const privateFor=line=>privateLineSource(line,db.finance.privateItems,f.kind.value,f.party.value);
  const reviewPrice=row=>row.priceBasis&&row.priceBasis.scope!==taxScope(f,row.sku);
  const priceReminder=row=>"단가 재확인 · 이전 "+previousScopeLabel(db,row.priceBasis.scope,true);
  const taxReminder=row=>manualTaxReminder(row,db);
  let stockById=new Map(f.manualStock?db.stock.map(s=>[s.id,s]):[]);
  function replaceStock(snapshot){
    db=snapshot;
    stockById=new Map(snapshot.stock.map(s=>[s.id,s]));
    for(const row of lines)if(row.manualStock)row.warehouse=warehouseOption(stockById.get(row.manualStock));
  }
  const note=form.querySelector("[data-item-note]");
  const taxNote=form.querySelector("[data-tax-note]");
  const batchNotes=form.querySelector("[data-exempt-notes]");
  const taxButtons=form.querySelectorAll("[data-blank-taxes]");
  function taxTargets(mode){
    if(lines.length<2||!["purchase","sale"].includes(f.kind.value)||!f.party.value||f.costType.value||
        f.tax.disabled||f.tax.readOnly)return [];
    return blankTradeTaxes(lines,taxFreeItems,mode,f.tax.validity.badInput?current:-1);
  }
  // Opening a second dialog invalidates an in-flight tax check. Defer only
  // the last requested review or calculator until the verified edit has landed.
  let pendingTax=null;
  async function checkTaxItems(button,indices){
    if(!indices.length||save.disabled||button.hasAttribute("data-price-checking"))return false;
    const targets=indices.map(index=>({index,sku:index===current?f.sku.value:lines[index].sku}));
    const check=pendingTax={button};
    const ok=await verifyTax(button,targets);
    if(check!==pendingTax)return false;
    if(!ok)pendingTax=null;
    return ok;
  }
  function deferTaxReview(target){
    if(!pendingTax?.button.hasAttribute("data-price-checking"))return false;
    pendingTax.review=target;
    const status=form.querySelector("[data-tax-check]");
    const action=target===preview?"명세 미리보기를":target===sort?"순서 변경을":
      target.id==="pricePad"?"단가 계산기를":"세액 계산을";
    if(status)status.textContent="과세 구분을 확인한 뒤 "+action+" 엽니다.";
    return true;
  }
  function finishTaxReview(){
    const review=pendingTax?.review;
    pendingTax=null;
    if(review?.isConnected&&!review.hidden&&!review.disabled)review.click();
  }
  for(const button of taxButtons)button.onclick=async()=>{
    if(save.disabled)return;
    lines[current]=read();
    const mode=button.dataset.blankTaxes,targets=taxTargets(mode);
    const blocked=targets.find(row=>row.error);
    if(blocked){
      if(blocked.index!==current){
        if(!canLeaveManualLine())return;
        edit(blocked.index);
      }
      focusSlipField(f.price);
      reviewError="세액 일괄 입력 보류 · "+(blocked.index+1)+"번째 품목 · "+blocked.error;
      $("moneyError").textContent=reviewError;
      return;
    }
    if(!await checkTaxItems(button,targets.map(row=>row.index)))return;
    for(const {index,tax,change} of targets){
      const row=lines[index];
      row.tax=tax;
      row.roundingBasis=lineRoundingBasis({...row,party:f.party.value,kind:f.kind.value},null,change);
      row.taxBasis={scope:taxScope(f,row.sku),qty:row.qty,price:row.price,tax,
        method:mode==="zero"?"면세 일괄 0원":mode==="round"?"일괄 반올림":"일괄 버림"};
      if(index===current){
        f.tax.value=tax;
        terms.taxBasis=row.taxBasis;
        terms.roundingBasis=row.roundingBasis;
      }
    }
    form.oninput();
    f.tax.focus();
    finishTaxReview();
  };
  const noteTargets=()=>emptyExemptNotes(lines,taxFreeItems,f.tax.validity.badInput||note.value?current:-1);
  batchNotes.onclick=async()=>{
    if(save.disabled||lines.length<2||!["sale","purchase"].includes(f.kind.value))return;
    lines[current]=read();
    const targets=noteTargets();
    if(!await checkTaxItems(batchNotes,targets))return;
    for(const i of targets){
      if(i===current)note.value="면세";
      else lines[i].itemNote="면세";
    }
    form.oninput();
    finishTaxReview();
  };
  const zeroTax=form.querySelector("[data-zero-exempt]");
  function canEnterZero(){
    return ["purchase","sale"].includes(f.kind.value)&&!!f.party.value&&!f.costType.value&&
      taxFreeItems.has(f.sku.value)&&!f.tax.disabled&&!f.tax.readOnly&&!f.tax.value&&!f.tax.validity.badInput&&
      /^[1-9]\d{0,7}$/.test(f.qty.value)&&/^[1-9]\d{0,11}$/.test(f.price.value);
  }
  zeroTax.onclick=async()=>{
    if(!canEnterZero()||!await checkTaxItems(zeroTax,[current]))return;
    f.tax.value="0";
    f.tax.dispatchEvent(new Event("input",{bubbles:true}));
    f.tax.focus();
    f.tax.select();
    finishTaxReview();
  };
  taxNote.onclick=async()=>{
    if(note.disabled||note.value||!taxFreeItems.has(f.sku.value)||f.tax.validity.badInput||!emptyOrZeroTax(f.tax.value))return;
    if(!await checkTaxItems(taxNote,[current]))return;
    note.value="면세";
    form.oninput();
    note.focus();
    finishTaxReview();
  };
  note.onkeydown=e=>{
    if(e.key==="Enter"&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&!e.isComposing){
      e.preventDefault();
      if(!e.repeat)f.reference.focus();
    }
  };
  const display=$("manualLineDisplay");
  const find=$("findItem"),findTitle=find?.title;
  function inspectLine(button){
    const product=catalog?.get(lines[Number(button.dataset.lineHistory)]?.sku);
    if(product)showVoucherHistory(db,f.party.value,f.kind.value,product,{through:priceCutoff(f.date)});
  }
  let priceKey,priced;
  function pricedItems(){
    const scope={kind:f.kind.value,party_id:f.party.value,trade_date:priceCutoff(f.date)};
    const key=JSON.stringify(scope);
    if(key!==priceKey){
      priced=new Set();
      if(scope.party_id&&scope.trade_date&&trades.includes(scope.kind)){
        for(const entry of entries.values()){
          scope.sku_id=entry.sku_id;
          if(entry.sku_id&&samePriceScope(entry,scope,true))priced.add(entry.sku_id);
        }
      }
      priceKey=key;
    }
    return priced;
  }
  function canLeaveManualLine(){
    const invalid=manualLineBlocker(f);
    if(invalid)invalid.reportValidity();
    else finishAmount();
    return !invalid;
  }
  function priceLine(button){
    if(save.disabled||f.price.readOnly||f.qty.readOnly)return;
    const index=Number(button.dataset.linePrice);
    if(!pricedItems().has(lines[index]?.sku))return;
    if(!canLeaveManualLine())return;
    if(index!==current){
      lines[current]=read();
      edit(index);
    }
    f.price.focus();
    form.querySelector("#priceInfo:not([hidden]) #lookupRecentPrice")?.click();
  }
  function manualActionTitle(row){
    return [row.querySelector("strong").textContent,row.querySelector("[data-line-spec]")?.textContent,
      row.querySelector("[data-action-detail]").textContent].filter(Boolean).join(" · ");
  }
  function manualRowActions(row){
    if(!row||save.disabled||lines.length<2||$("manualRowActions")?.open)return;
    const editButton=row.querySelector("button[data-line]:not([data-remove])");
    const title=manualActionTitle(row);
    const menu=document.createElement("dialog");
    menu.id="manualRowActions";
    menu.dataset.internalNote="";
    menu.setAttribute("aria-labelledby","manualRowTitle");
    menu.innerHTML='<h2 id="manualRowTitle"></h2><div class="rowChoices"></div><div class="buttons"><button type="button">닫기</button></div>';
    menu.querySelector("h2").textContent=title;
    menu.querySelector("button").onclick=()=>menu.close();
    const choices=menu.querySelector(".rowChoices");
    for(const [label,target] of [
      ["품목 수정",editButton],["거래내역",row.querySelector("[data-line-history]")],
      ["최근단가",row.querySelector("[data-line-price]")],["순서 변경",sort],
      ["다음 품목 추가",add],["품목 일괄등록",bulk],["입력 행 삭제",row.querySelector("[data-remove]")]
    ]){
      if(!target||target.disabled||target.hidden)continue;
      const action=document.createElement("button");
      action.type="button";
      action.textContent=label;
      action.onclick=()=>{
        if(save.disabled||!list.contains(row)||target.disabled||target.hidden)return menu.close();
        if(target.hasAttribute("data-remove"))return removeManualLine(target,menu);
        menu.close();
        if(target===sort)editButton.focus({preventScroll:true});
        target.click();
      };
      choices.append(action);
    }
    // Use the same per-user preferences as the list toolbar.
    for(const source of display.querySelectorAll("[data-slip-display] button[data-display]")){
      const toggle=document.createElement("button");
      toggle.type="button";
      toggle.dataset.rowDisplay=source.dataset.display;
      mirrorSlipDisplay(menu,source,toggle);
      toggle.onclick=()=>{
        if(!list.contains(row)||!source.isConnected)return menu.close();
        source.click();
      };
      choices.append(toggle);
    }
    menu.onclose=()=>menu.remove();
    $("manualRowActions")?.remove();
    document.body.append(menu);
    menu.showModal();
  }
  list.oncontextmenu=e=>{
    const row=e.target.closest(".manualLine");
    if(!row||save.disabled||e.defaultPrevented||e.shiftKey||!window.getSelection()?.isCollapsed)return;
    e.preventDefault();
    manualRowActions(row);
  };
  list.onkeydown=e=>{
    if(e.key==="F10"&&e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.isComposing&&!e.defaultPrevented&&e.target.closest(".manualLine")){
      e.preventDefault();
      if(!e.repeat)manualRowActions(e.target.closest(".manualLine"));
      return;
    }
    if(e.key==="F8"&&e.shiftKey&&!e.defaultPrevented&&!e.isComposing&&e.keyCode!==229&&
        !e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.getModifierState?.("AltGraph")){
      const price=e.target.closest(".manualLine")?.querySelector("[data-line-price]");
      if(!price)return;
      e.preventDefault();
      if(!e.repeat)priceLine(price);
      return;
    }
    if(e.key==="F8"&&plainEntryKey(e,true)){
      const history=e.target.closest(".manualLine")?.querySelector("[data-line-history]");
      if(!history)return;
      e.preventDefault();
      if(!e.repeat)inspectLine(history);
      return;
    }
    if(!plainEntryKey(e,true)||!["ArrowUp","ArrowDown"].includes(e.key))return;
    const memo=e.target.matches("button[data-review-memo]");
    if(!memo&&!e.target.matches("button[data-line]:not([data-remove])"))return;
    e.preventDefault();
    const index=Number(memo?e.target.dataset.reviewMemo:e.target.dataset.line)+(e.key==="ArrowUp"?-1:1);
    list.querySelector(memo?`button[data-review-memo="${index}"]`:`button[data-line="${index}"]:not([data-remove])`)?.focus();
  };
  const redraw=bindLineVisibility(list,display.querySelector("[data-slip-display]"),db.actor);
  let renderedList="";
  const bulk=$("bulkManualItems");
  const save=$("moneySubmit"),repeat=form.querySelector("[data-continue-entry]");
  const fields=["sku","memo","qty","price","tax"];
  const supplyField=form.querySelector("[data-supply-review]");
  const supplyKey=()=>JSON.stringify([f.party.value,f.kind.value,f.costType.value,f.sku.value]);
  let supplyScope="";
  // The first item is read from the active form. Never carry stock, settlement,
  // private prices, notes or source references into the other editable lines.
  const lines=[{},...copyExtras.map(row=>{
    const copy=copiedStatementItem(row,db.finance.products.find(p=>p.id===row.sku_id),taxScope(f,row.sku_id));
    const change=roundItemGross(copy.qty,copy.price,copy.tax,taxFreeItems.has(copy.sku));
    if(change&&!change.error){
      copy.tax=copy.taxBasis.tax=String(change.tax);
      copy.roundingBasis=lineRoundingBasis({...copy,party:f.party.value,kind:f.kind.value},null,change);
    }
    return copy;
  })];
  let current=0;
  let reviewError="";
  const read=()=>{
    const line=Object.fromEntries(fields.map(key=>[key,f[key].value]));
    if(note.value.trim()&&line.sku)line.itemNote=note.value.trim();
    line.memoLocked=f.memo.readOnly;
    line.autoMemo=f.memo.dataset.autoMemo;
    if(terms.descriptionBasis)line.descriptionBasis=terms.descriptionBasis;
    if(terms.itemMemoBasis)line.itemMemoBasis=terms.itemMemoBasis;
    if(!supplyField.disabled&&supplyScope===supplyKey()&&supplyField.value)line.supplyReview=supplyField.value;
    if(f.manualStock?.value){
      line.manualStock=f.manualStock.value;
      line.warehouse=f.manualStock.selectedOptions[0].text;
    }else if(line.sku&&f.manualStock?.dataset.resetWarehouse){
      line.warehouseReset=f.manualStock.dataset.resetWarehouse;
      line.warehouse=manualWarehouseResetText(line.warehouseReset)+" · 장부만";
    }
    if(payload.privateBasis)line.privateBasis=payload.privateBasis;
    if(terms.current)line.appliedTerms=terms.current;
    if(terms.priceBasis)line.priceBasis=terms.priceBasis;
    if(terms.qtyBasis)line.qtyBasis=terms.qtyBasis;
    if(terms.taxBasis)line.taxBasis=terms.taxBasis;
    if(terms.roundingBasis)line.roundingBasis=terms.roundingBasis;
    return line;
  };
  const tradeExempt=()=>f.tax.hasAttribute("data-round-trade")&&!f.costType.value?taxFreeItems:null;
  const lineIssue=row=>manualLineIssue(row)||tradeRoundingIssue(row,tradeExempt());
  const valid=row=>!lineIssue(row);
  function requireLine(row,prefix="다음 품목 추가"){
    const issue=lineIssue(row);
    if(!issue)return true;
    const field=f[issue.field];
    field.focus();
    if(field.type==="number")field.select();
    reviewError=prefix+" · "+issue.message;
    $("moneyError").textContent=reviewError;
    return false;
  }
  function edit(index){
    current=index;
    const row=lines[index];
    for(const key of fields)f[key].value=row[key];
    note.value=row.itemNote||"";
    note.dataset.sku=row.sku;
    supplyScope=supplyKey();
    supplyField.value=row.supplyReview||"";
    f.memo.readOnly=!!row.memoLocked;
    f.memo.dataset.lastSku=row.sku;
    f.memo.dataset.autoMemo=row.autoMemo||"";
    terms.descriptionBasis=row.descriptionBasis;
    terms.itemMemoBasis=row.itemMemoBasis;
    f.tax.placeholder="이번 세액 입력 · 면세는 0";
    if(row.privateBasis)payload.privateBasis=row.privateBasis;
    else delete payload.privateBasis;
    terms.current=row.appliedTerms||null;
    terms.priceBasis=row.priceBasis;
    terms.qtyBasis=row.qtyBasis;
    terms.taxBasis=row.taxBasis;
    terms.roundingBasis=row.roundingBasis;
    terms.notice.hidden=true;
    $("moneyError").textContent="";
    // Restore the warehouse in the same pass. A temporary ledger-only line can
    // look like a duplicate and invalidate the whole voucher's payment plan.
    refreshInput(row);
    f.sku.focus();
  }
  const clear=$("clearManualItems");
  clear.onclick=()=>{
    if(save.disabled||lines.length<2||clear.hidden)return;
    if(!confirm("입력 중인 품목 "+lines.length+"건을 모두 지울까요?\n거래일·거래처·전표번호와 원본 대조 금액은 유지됩니다. 품목별 입력과 결제 예정은 초기화됩니다."))return;
    lines.splice(0,lines.length,{sku:"",memo:"",qty:"1",price:"",tax:""});
    edit(0);
  };
  const referenceLimit="여러 품목의 전표번호는 61자까지 입력하세요.";
  f.reference.addEventListener("input",()=>{
    if(f.reference.value.trim().length<=61&&$("moneyError").textContent===referenceLimit)
      $("moneyError").textContent="";
  });
  function checkMultiReference(){
    if(f.reference.value.trim().length<=61)return true;
    f.reference.focus();
    $("moneyError").textContent=referenceLimit;
    return false;
  }
  add.onclick=()=>{
    if(save.disabled||f.costType.value||lines.length>=10)return;
    finishAmount();
    const invalid=manualAppendInvalid(f,!!form.querySelector("[data-auto-reference]"));
    if(invalid){invalid.reportValidity();return;}
    if(!f.sku.value){f.sku.focus();$("moneyError").textContent="등록된 품목을 먼저 선택하세요.";return;}
    if(!checkMultiReference())return;
    lines[current]=read();
    if(!requireLine(lines[current]))return;
    lines.push({sku:"",memo:"",qty:"1",price:"",tax:""});
    edit(lines.length-1);
  };
  bulk.onclick=()=>{
    if(save.disabled||f.costType.value||!f.party.value||f.sku.disabled||!canLeaveManualLine())return;
    if(!checkMultiReference())return;
    lines[current]=read();
    const room=manualBatchRoom(lines,current);
    if(!room){
      $("moneyError").textContent="입력 중인 내용이 있습니다. 현재 줄의 품목을 먼저 선택하세요.";
      f.sku.focus();
      return;
    }
    if(room.limit<1)return;
    const kind=f.kind.value,party=f.party.value;
    $("moneyError").textContent="";
    function append(selected){
      const ids=selected.map(row=>row.sku);
      if(!bulk.isConnected||!form.closest("dialog[open]")||save.disabled||f.costType.value||
          party!==f.party.value||kind!==f.kind.value||!ids.length||ids.length>room.limit||
          new Set(ids).size!==ids.length||ids.some(id=>room.existing.has(id)||!products.has(id)))return;
      const added=selected.map(({sku,qty,price,privateBasis,catalogTerms,itemNote})=>{
        const memo=itemDescription("",null,false,db.finance.products.find(p=>p.id===sku)?.name);
        const applied=privateBasis?{qty,price,qtyOrigin:"전용품목",privatePriceOrigin:true}:catalogTerms;
        if(catalogTerms?.qty!=null&&!privateBasis)applied.qtyOrigin="품목대장";
        if(!privateBasis&&catalogTerms?.price!=null){
          const ref=batchItemReference(db,{party_id:party,kind,sku_id:sku});
          const catalogLabel=batchPriceOrigin(ref,price,catalogTerms.adjustment);
          delete applied.adjustment;
          if(catalogLabel)Object.assign(applied,{catalogLabel,catalogPair:catalogTerms.qty!=null});
        }
        return {sku,memo,autoMemo:memo,qty,price,tax:"",...(itemNote?{itemNote}:{}),
          ...(privateBasis?{privateBasis}:{}),...(applied?{appliedTerms:{sku,party,kind,...applied}}:{})};
      });
      // Fill an empty slot in place, otherwise leave all earlier lines untouched.
      const index=room.replace?current:lines.length;
      lines.splice(index,Number(room.replace),...added);
      withPendingCategory(()=>{
        edit(index);
        (added[0].price?f.tax:f.qty).focus();
      });
    }
    function all(initialQuery="",fromPrivate=false){
      const options=voucherProducts(db,kind,party).filter(([id])=>!room.existing.has(id));
      if(!options.length){$("moneyError").textContent="추가할 수 있는 다른 품목이 없습니다.";return;}
      // A full-catalog pick never carries the private quote's ID or price.
      const privateBySku=new Map(quotes.map(row=>[row.sku_id,row]));
      const traded=tradedProductScope(db.finance,kind,party);
      findLedgerRow(options,"","sku",db.actor,append,db,null,traded,{
        initialQuery,fromPrivate,stockSide:kind,historyPartyId:party,batchLimit:Math.min(room.limit,options.length),
        batchReference:sku_id=>batchItemReference(db,{party_id:party,kind,sku_id}),
        verifyCatalog:(button,lines,status)=>verifyPrice(button,
          fresh=>batchCatalogError(db,fresh,party,kind,lines),status),
        privateNotice:(id,line)=>{
          const quote=privateBySku.get(id);
          if(!quote)return "";
          const gap=line&&privatePriceComparison(quote,line.price,line.qty);
          return "전용단가 미적용 · "+(gap?.text||"전용 수량과 단가를 쓰려면 전용품목 일괄등록에서 선택하세요.");
        },
        adjustPrice:adjustedUnitPrice
      });
    }
    const quotes=privateBatchQuotes(db.finance,party,kind,room.existing).filter(row=>products.has(row.sku_id));
    if(!quotes.length)return all();
    privateItemBook(db,{scope:party,side:kind,showAll:all,verifyPrice},null,null,selected=>append(selected.map(row=>({
      sku:row.sku_id,qty:String(row.quantity),price:String(row.price),privateBasis:row.id
    }))),{quotes,limit:Math.min(room.limit,quotes.length)});
  };
  const sort=$("sortManualItems");
  const single=$("manualVoucher");
  const preview=$("previewManualItems");
  const close=$("moneyClose");
  const closeShortcut=close.getAttribute("aria-keyshortcuts")?.includes("Alt+C")?
    optionalShortcut(close,"Alt+X","확인 후 닫기"):null;
  // The split option is hidden for one item and can retain an earlier unchecked state.
  const oneVoucher=()=>lines.length===1||single.checked;
  function reviewItems(){
    catalog??=new Map(db.finance.products.map(p=>[p.id,p]));
    lineSpecs??=currentProductSpecs(db);
    const projections=manualStockProjections(lines,f.kind.value,oneVoucher(),catalog,stockById,db.componentRecipes);
    const holds=manualLineHoldHints(lines,f.kind.value,f.party.value,catalog,stockById,db.componentRecipes,db.holds);
    const items=manualOrderRows(lines,catalog,taxFreeItems,lineSpecs);
    for(const item of items){
      item.roundingIssue=tradeRoundingIssue(item.line,tradeExempt());
      // The adjustment follows the item through sorting, never its list position.
      if(!item.roundingIssue)item.adjustment=manualLineAdjustment(item.line,f.party.value,f.kind.value,tradeExempt());
      item.recent=recentFor(item.line);
      item.privateLabel=privateFor(item.line);
      item.projection=projections.get(item.line);
      item.holdHint=holds.get(item.line);
      item.stockWarning=manualStockWarning(item.line,f.kind.value,stockById);
    }
    return items;
  }
  preview.onclick=()=>{
    if(save.disabled||preview.hidden||$("manualPreview")?.open||deferTaxReview(preview))return;
    $("manualPreview")?.remove();
    if(!canLeaveManualLine())return;
    lines[current]=read();
    const items=reviewItems();
    const kitsByCode=new Map();
    for(const stock of stockById.values()){
      if(!stock.code||!db.componentRecipes?.[stock.id]?.parts?.length)continue;
      if(!kitsByCode.has(stock.code))kitsByCode.set(stock.code,[]);
      kitsByCode.get(stock.code).push(stock);
    }
    for(const item of items){
      const row=item.line,match=linkedMatch(row);
      if(f.manualStock&&row.sku){
        const stock=stockById.get(row.manualStock);
        if(row.manualStock){
          item.stockLabel=(stock?.warehouse||"창고 확인 필요")+" · 확정 시 "+(f.kind.value==="sale"?"출고":"입고");
        }else{
          item.stockLabel="장부만 · 재고 미반영";
          item.stockWarning=manualWarehouseResetText(row.warehouseReset);
          const kits=kitsByCode.get(item.code);
          if(kits)item.kitLines=manualKitRequirements(stockById,db.componentRecipes,kits,row.qty,f.kind.value);
        }
      }
      item.warning=[match?"발주모아·물류 연결 거래 중복 확인 · "+match.label:match===null?"연결 내역 재조회 필요":"",
        item.qtyReminder,reviewPrice(row)?priceReminder(row):"",
        changedTaxBasis(row)?taxReminder(row):hasExemptTax(row)?"세액 재확인":""
      ].filter(Boolean).join(" / ");
    }
    const heading=f.kind.value==="sale"?"매출 거래명세 미리보기":"매입 내역 미리보기";
    const book=f.planBook?.value&&db.finance.books.find(b=>b.id===f.planBook.value);
    const combined=oneVoucher();
    const payment=manualPreviewPayment(f.kind.value,combined,f.paymentMethod?.value,payload.duePlan,book);
    const caption=[f.date.value,f.party.selectedOptions[0]?.text,f.reference.value,
      combined?"한 전표":"품목별 분리",payment].filter(Boolean).join(" · ");
    previewManualLines(items,heading,caption,voucherConflict(lines,combined,f.kind.value,stockById),form,db.finance.slipCategories,catalog,f.kind.value,stockById,db.componentRecipes,combined,index=>{
      if(!preview.isConnected||save.disabled)return;
      const row=lines[index];
      const issue=lineIssue(row);
      const field=issue?f[issue.field]:quantityReminder(row)?f.qty:reviewPrice(row)?f.price:changedTaxBasis(row)||hasExemptTax(row)?f.tax:
        items[index].stockWarning?f.manualStock:null;
      if(lines.length>1)edit(index);
      else f.sku.focus();
      if(field&&!field.disabled&&!field.readOnly)focusSlipField(field);
    });
  };
  sort.onclick=()=>{
    if(save.disabled||lines.length<2||$("manualSort")?.open||deferTaxReview(sort))return;
    // A rapid reopen can precede the previous dialog's queued close event.
    $("manualSort")?.remove();
    if(!canLeaveManualLine())return;
    lines[current]=read();
    const items=reviewItems();
    // Keep the warning on the displayed item, outside the saved line and sort keys.
    for(const item of items){
      item.reviewPrice=reviewPrice(item.line);
      item.taxReminder=item.roundingIssue?.message||taxReminder(item.line);
      const match=linkedMatch(item.line);
      item.unchecked=match===null;
      if(match)item.conflict=match.label;
    }
    const caption="일자 "+(f.date.value||"미입력")+" · "+f.party.selectedOptions[0].text;
    // F5 and arrows move list focus without changing the line being edited.
    const focusedOrderLine=list.querySelector(".manualLine:focus-within button[data-line]");
    const selected=focusedOrderLine?Number(focusedOrderLine.dataset.line):current;
    showManualOrder(items,selected,caption,f.slipNote?.value.trim(),single.checked,valid,f.kind.value,catalog,stockById,order=>{
      if(!form.isConnected||!sort.isConnected||save.disabled)return;
      const active=order.indexOf(current);
      if(active<0||order.length!==lines.length)return;
      lines.splice(0,lines.length,...order.map(index=>lines[index]));
      edit(active);
      list.scrollIntoView({block:"nearest"});
    });
  };
  list.onclick=e=>{
    if(e.target.closest("[data-row-actions]"))return manualRowActions(e.target.closest(".manualLine"));
    const price=e.target.closest("button[data-line-price]");
    if(price)return priceLine(price);
    const history=e.target.closest("button[data-line-history]");
    if(history)return inspectLine(history);
    const review=e.target.closest("button[data-review-qty-line],button[data-review-tax-line],button[data-review-price-line],button[data-review-source],button[data-review-memo],button[data-review-stock-line]");
    if(review){
      if(save.disabled||!canLeaveManualLine())return;
      const source=review.hasAttribute("data-review-source");
      const index=Number(review.dataset.reviewQtyLine??review.dataset.reviewMemo??review.dataset.reviewSource??review.dataset.reviewTaxLine??review.dataset.reviewPriceLine??review.dataset.reviewStockLine);
      lines[current]=read();
      if(review.hasAttribute("data-review-stock-line")){
        if(!manualStockWarnings(lines,f.kind.value,stockById).includes(index))return;
        if(index!==current)edit(index);
        f.manualStock.focus();
        return;
      }
      if(review.hasAttribute("data-review-memo")){
        if(!lines[index])return;
        if(index!==current)edit(index);
        if(f.memo.readOnly)$("lockDescription").focus();
        else{
          f.memo.focus();
          f.memo.select();
        }
        return;
      }
      if(source){
        if(!lines[index])return;
        if(index!==current)edit(index);
        const purchaseLookup=$("lookupPurchaseLinks");
        const retry=purchaseLookup&&!purchaseLookup.hidden?purchaseLookup:form.querySelector("[data-draft-links]");
        ($("priceInfo")?.querySelector(".baljuWarning button")||retry)?.focus();
        return;
      }
      const price=review.hasAttribute("data-review-price-line");
      const quantity=review.hasAttribute("data-review-qty-line");
      const needsReview=quantity?quantityReminder:price?reviewPrice:row=>changedTaxBasis(row)||hasExemptTax(row);
      if(!lines[index]||!needsReview(lines[index]))return;
      if(index!==current)edit(index);
      const field=quantity?f.qty:price?f.price:f.tax;
      focusSlipField(field);
      return;
    }
    const duplicate=e.target.closest("button[data-duplicate-line]");
    if(duplicate){
      if(save.disabled||!canLeaveManualLine())return;
      lines[current]=read();
      const index=Number(duplicate.dataset.duplicateLine);
      if(index!==current)edit(index);
      f.qty.focus();
      f.qty.select();
      return;
    }
    const button=e.target.closest("button[data-line]");
    if(!button||save.disabled)return;
    const index=Number(button.dataset.line);
    if(button.hasAttribute("data-remove"))return removeManualLine(button);
    if(!canLeaveManualLine())return;
    lines[current]=read();
    edit(index);
  };
  function removeManualLine(button,menu){
    const index=Number(button.dataset.line);
    if(save.disabled||lines.length<2||!lines[index]||!list.contains(button))return;
    const title=manualActionTitle(button.closest(".manualLine"));
    if(!confirm(title+"\n입력 중인 이 품목을 삭제할까요?"))return;
    menu?.close();
    if(index!==current&&!canLeaveManualLine())return;
    lines[current]=read();
    lines.splice(index,1);
    edit(Math.min(lines.length-1,current-(index<current?1:0)));
  }
  function update(){
    const multi=lines.length>1;
    updateQuantity();
    for(const row of lines)if(row.taxBasis)row.taxBasis=reviewTaxDate(row.taxBasis,f.date.value);
    if(note.dataset.sku!==f.sku.value){
      note.value="";
      note.dataset.sku=f.sku.value;
    }
    note.parentElement.hidden=note.disabled=!f.sku.value||!!f.costType.value;
    const exempt=!note.disabled&&taxFreeItems.has(f.sku.value);
    zeroTax.hidden=!canEnterZero();
    taxNote.hidden=!exempt||!!note.value||!emptyOrZeroTax(f.tax.value)||f.tax.validity.badInput;
    note.placeholder=taxNote.hidden?"이 품목에만 저장 · 명세서 제외":"면세 품목 · 내부 비고 선택 입력";
    const key=supplyKey();
    supplyField.disabled=!f.party.value||!f.sku.value||!!f.costType.value;
    supplyField.parentElement.hidden=supplyField.disabled;
    if(supplyScope!==key||supplyField.disabled)supplyField.value="";
    supplyScope=key;
    if(reviewError&&$("moneyError").textContent===reviewError)$("moneyError").textContent="";
    reviewError="";
    single.parentElement.hidden=!multi;
    closeShortcut?.(multi);
    clear.hidden=sort.hidden=!multi;
    preview.hidden=!multi&&(!f.party.value||!f.sku.value||!!f.costType.value);
    add.hidden=!!f.costType.value||!products.size;
    add.disabled=!f.party.value||lines.length>=10;
    if(!add.disabled&&[missingItemParty,manualItemLimit].includes($("moneyError").textContent))
      $("moneyError").textContent="";
    bulk.hidden=add.hidden;
    bulk.disabled=!f.party.value||lines.length>=10&&!!f.sku.value;
    f.kind.disabled=f.party.disabled=f.costType.disabled=multi;
    f.party.closest(".entryBook").querySelectorAll("button").forEach(button=>button.disabled=multi);
    if(f.sku.required!==multi){
      f.sku.required=multi;
      const empty=f.sku.querySelector('option[value=""]');
      if(empty)empty.textContent=multi?"등록 품목 선택 필수":"수기 입력 · 단가 비교 제외";
    }
    // Match checkMultiReference before reserving space for the -02 suffix.
    if(multi&&f.reference.maxLength!==61&&f.reference.value.length>61)
      f.reference.value=f.reference.value.trim();
    f.reference.maxLength=multi?61:64;
    repeat.disabled=multi&&!single.checked;
    repeat.toggleAttribute("data-repeat-voucher",multi&&single.checked);
    if(multi)repeat.checked=false;
    form.querySelector("[data-repeat-options]").hidden=multi;
    if(multi){
      save.textContent=single.checked?"한 전표로 저장":lines.length+"건 초안 저장";
      save.title="Ctrl+Enter 전체 초안 저장 · Shift+Enter 저장 버튼으로 이동";
    }
    syncRepeatButtons(repeat,save);
    display.hidden=list.hidden=!multi;
    if(find){
      find.setAttribute("aria-keyshortcuts",multi?"F2 F12":"F2 F5 F12");
      find.title=multi?"품목 찾기 (F2 또는 품목·수량 칸에서 F12)":findTitle;
    }
    batchNotes.hidden=true;
    for(const button of taxButtons)button.hidden=true;
    if(!multi){renderedList="";list.replaceChildren();return;}
    display.querySelector("strong").textContent="품목 "+lines.length+"건 · 목록 전환 F5";
    lines[current]=read();
    for(const button of taxButtons){
      const mode=button.dataset.blankTaxes,targets=taxTargets(mode);
      if(!targets.length)continue;
      button.hidden=false;
      const action=mode==="zero"?"면세 빈 세액 일괄 입력":"빈 세액 10% "+(mode==="round"?"반올림":"버림");
      const blocked=targets.find(row=>row.error);
      if(blocked){
        button.textContent=action+" 보류 · "+(blocked.index+1)+"번 품목 확인";
        continue;
      }
      const amount=targets.reduce((sum,row)=>sum+Number(row.tax),0);
      button.textContent=action+" · "+targets.length+"건 "+money(amount)+"원";
    }
    const noteCount=noteTargets().length;
    if(noteCount&&["sale","purchase"].includes(f.kind.value)){
      batchNotes.hidden=false;
      batchNotes.textContent="빈 비고에 면세 일괄 입력 ("+noteCount+"건)";
    }
    let supply=0n,tax=0n,missing=0;
    let exemptSupply=0n,exemptTax=0n,exemptCount=0;
    const complete=[],comparisonBases=[];
    catalog??=new Map(db.finance.products.map(p=>[p.id,p]));
    lineSpecs??=currentProductSpecs(db);
    const collisions=[],unchecked=[],memoReviews=[];
    const priceItems=pricedItems();
    const stockWarnings=lines.map(row=>manualStockWarning(row,f.kind.value,stockById));
    const displayRows=dueRows();
    let adjustedCount=0,taxDelta=0;
    const items=manualOrderRows(displayRows,catalog,taxFreeItems,lineSpecs).map((item,i)=>{
      const {line:row,label:taxLabel,tax:lineTax,taxFree}=item;
      const match=linkedMatch(row);
      if(match===null)unchecked.push(`<button type="button" data-review-source="${i}">${i+1}번 · 연결 내역 확인</button>`);
      if(match)collisions.push(`<button type="button" data-review-source="${i}">${i+1}번 · ${esc(match.reference)}</button>`);
      const product=catalog.get(row.sku);
      const retainedMemo=memoNeedsItemReview(row,product);
      if(retainedMemo)memoReviews.push(i+1);
      const label=product?esc(product.code+" · "+product.name):"품목 선택";
      const unit=product?.unit?`<span data-line-unit> (${esc(product.unit)})</span>`:"";
      const roundingIssue=tradeRoundingIssue(row,tradeExempt());
      const ready=!roundingIssue&&!manualLineIssue(row);
      const amount=ready?BigInt(row.qty)*BigInt(row.price):0n;
      if(ready){
        supply+=amount;
        tax+=BigInt(row.tax);
        if(taxFree){
          exemptCount++;
          exemptSupply+=amount;
          exemptTax+=lineTax;
        }else comparisonBases.push(amount);
        complete.push({sku_id:row.sku,quantity:row.qty,manual_stock_id:row.manualStock});
      }else missing++;
      const gross=ready?amount+lineTax:null;
      const total=ready?money(gross)+"원":"입력 중";
      const change=ready&&manualLineAdjustment(lines[i],f.party.value,f.kind.value,tradeExempt());
      if(change){
        adjustedCount++;
        taxDelta+=change.delta;
      }
      const adjustment=change?itemRoundingText(change):"";
      const detail=[manualActionDetail(item,gross,catalog,stockById,db.componentRecipes),adjustment].filter(Boolean).join(" · ");
      const description=`aria-describedby="manualName${i}${item.spec?" manualSpec"+i:""} manualDetail${i}"`;
      const recent=recentFor(row);
      const privateLabel=privateFor(row);
      return `<div class="manualLine" ${total.length>11?"data-long-amount":""} ${i===current?'aria-current="true"':""}>
        <span id="manualDetail${i}" data-action-detail hidden>${esc(detail)}</span>
        <button type="button" data-line="${i}" aria-label="${i+1}번째 품목 수정" ${description}>
          <strong id="manualName${i}">${i+1}. ${label}${unit}${i===current?" · 편집 중":""}</strong>
          ${manualSpecLabel(item.spec,i)}
          ${match?`<small class="lineConflict" data-line-source>중복 확인 · ${esc(match.label)}</small>`:""}
          ${row.itemNote?`<small data-internal-note>내부 비고 · ${esc(row.itemNote)}</small>`:""}
          ${recent?`<small data-line-recent data-internal-note>${esc(recent)}</small>`:""}
          ${privateLabel?`<small data-line-private>${esc(privateLabel)}</small>`:""}
          ${quantityReminder(row)?`<small class="lineConflict">${esc(quantityReminder(row))}</small>`:""}
          ${reviewPrice(row)?`<small class="lineConflict">${esc(priceReminder(row))}</small>`:""}
          ${taxLabel?`<small data-line-tax class="${lineTax>0n?"lineConflict":"priceNote"}">${esc(taxLabel)}</small>`:""}
          <span>${ready?money(row.qty)+" × "+amountHTML(row.price,true)+" + 세액 "+amountHTML(row.tax,true):""}</span>
          ${adjustment?`<small data-line-adjustment data-internal-note>${highlightWon(esc(adjustment))}</small>`:""}
          <small${row.warehouseReset?' class="lineConflict"':""}>${esc(row.warehouse||"장부만")}</small>
          ${stockWarnings[i]?`<small class="lineConflict" data-line-stock-warning>${esc(stockWarnings[i].split("\n")[0])}</small>`:""}
          ${roundingIssue?`<small class="lineConflict" data-line-rounding>${esc(roundingIssue.message)}</small>`:""}
          ${changedTaxBasis(row)?`<small class="lineConflict">${esc(taxReminder(row))}</small>`:""}
          <small data-review hidden></small></button>
        <div><b data-amount="${amountTone(gross)}">${total}</b>
          <button type="button" data-row-actions aria-haspopup="dialog" aria-keyshortcuts="Shift+F10" aria-label="${i+1}번째 품목 메뉴" ${description} title="품목 메뉴 (Shift+F10)">메뉴</button>
          ${product?`<button type="button" data-line-history="${i}" aria-keyshortcuts="F8" aria-label="${i+1}번째 ${label} 거래내역 조회 (F8)">거래내역 (F8)</button>`:""}
          ${product&&priceItems.has(row.sku)?`<button type="button" data-line-price="${i}" aria-haspopup="dialog" aria-keyshortcuts="Shift+F8" aria-label="${i+1}번째 ${label} 최근단가 (Shift+F8)" title="최근 수량·단가 조회 (Shift+F8)">최근단가</button>`:""}
          <button type="button" data-line="${i}" data-remove aria-label="${i+1}번째 품목 삭제" ${description}>삭제</button></div>
        <button type="button" data-review-memo="${i}" title="${i+1}번째 품목 적요${row.memoLocked?" 고정 해제 버튼으로":"로"} 이동" aria-keyshortcuts="ArrowUp ArrowDown">
          ${i+1}번 ${row.memoLocked?"적요 고정":"적요"} · ${esc(row.memo.trim()||"입력하기")}
          ${retainedMemo?'<small class="lineConflict" data-old-item-memo>이전 품목명 확인</small>':""}
        </button>
      </div>`;
    }).join("");
    const quantities=manualQuantityParts(complete,catalog,f.kind.value);
    const qtyReviews=lines.flatMap((row,i)=>quantityReminder(row)?
      [`<button type="button" data-review-qty-line="${i}" aria-label="${i+1}번째 품목 수량 확인">${i+1}번</button>`]:[]);
    const priceReviews=lines.flatMap((row,i)=>reviewPrice(row)?
      [`<button type="button" data-review-price-line="${i}" aria-label="${i+1}번째 품목 단가 확인">${i+1}번</button>`]:[]);
    const reviews=lines.flatMap((row,i)=>changedTaxBasis(row)||hasExemptTax(row)?
      [`<button type="button" data-review-tax-line="${i}" aria-label="${i+1}번째 품목 세액 확인">${i+1}번</button>`]:[]);
    const stockReviews=stockWarnings.flatMap((warning,i)=>warning?
      [`<button type="button" data-review-stock-line="${i}" aria-label="${i+1}번째 품목 재고 확인">${i+1}번</button>`]:[]);
    const issue=voucherConflict(displayRows,single.checked&&!missing,f.kind.value,stockById);
    const splits=issue||missing?[]:manualWarehouseSplits(complete,catalog,stockById);
    const compareTax=single.checked&&!missing&&!issue&&complete.length>exemptCount;
    const base=supply-exemptSupply,entered=tax-exemptTax;
    const comparison=voucherTaxComparison(base,entered);
    const perLine=compareTax&&comparisonBases.length>1?lineTaxComparison(comparisonBases,entered):null;
    const delta=n=>(n>0n?"+":n<0n?"−":"")+money(n<0n?-n:n)+"원";
    const adjustedTax=mode=>{
      const result=adjustedLineTaxes(comparisonBases,entered,mode);
      return result.error?"계산 불가 · "+esc(result.error):money(result.tax)+"원 · 차이 "+delta(result.difference);
    };
    const expanded=list.querySelector("[data-voucher-tax]")?.open;
    const duplicateLinks=(issue?.indices||[]).map(i=>
      `<button type="button" data-duplicate-line="${i}">${i+1}번 수정</button>`).join(" ");
    const markup=items+`<div class="manualSum" role="status">
      ${memoReviews.length?`<div class="lineConflict" data-old-item-summary>적요 재확인 ${memoReviews.length}건 · ${memoReviews.join(", ")}번 품목의 적요에 이전 품목명이 남아 있습니다.</div>`:""}
      ${qtyReviews.length?`<div class="lineConflict">수량 재확인 ${qtyReviews.length}건 · 단위가 바뀐 품목 번호를 누르면 수량 칸으로 이동합니다.<br>${qtyReviews.join(" ")}</div>`:""}
      ${unchecked.length?`<div class="lineConflict">${f.kind.value==="sale"?"매출":"매입"} 중복 확인 불가 ${unchecked.length}건 · 품목 번호를 눌러 다시 조회하세요.<br>${unchecked.join(" ")}</div>`:""}
      ${collisions.length?`<div class="lineConflict">연결 전표와 조건이 같은 품목 ${collisions.length}건 · 번호를 눌러 기존 전표를 확인하세요.<br>${collisions.join(" ")}</div>`:""}
      ${missing?`<small class="lineConflict">미완성 ${missing}건 · 입력 완료분만 합산합니다.</small>`:""}
      ${priceReviews.length?`<div class="lineConflict">단가 재확인 ${priceReviews.length}건 · 품목 번호를 누르면 이전 거래 조건에서 입력한 단가로 이동합니다.<br>${priceReviews.join(" ")}</div>`:""}
      ${reviews.length?`<div class="lineConflict">세액 재확인 ${reviews.length}건 · ${lines.some(hasExemptTax)?"면세 표시 품목에 입력한 세액을 확인하세요. ":""}${lines.some(changedTaxBasis)?"거래 조건 변경 전의 세액입니다. ":""}품목 번호를 누르면 세액 칸으로 이동합니다.<br>${reviews.join(" ")}</div>`:""}
      ${stockReviews.length?`<div class="lineConflict">재고 확인 ${stockReviews.length}건 · 품목 번호를 눌러 창고별 판매가능 수량을 확인하세요.<br>${stockReviews.join(" ")}</div>`:""}
      ${quantities?`<div class="manualQuantities"><span data-line-total>${esc(quantities.subtotal)} / </span>${esc(quantities.movement)}</div>`:""}
      ${splits.map(text=>`<div class="manualQuantities" data-warehouse-split>${esc(text)}</div>`).join("")}
      ${exemptCount&&exemptCount<complete.length?`<div class="manualQuantities" data-tax-breakdown>
        품목대장 면세 표시 ${exemptCount}건 · 공급가 ${money(exemptSupply)}원 · 세액 ${money(exemptTax)}원<br>
        그 외 ${complete.length-exemptCount}건 · 공급가 ${money(supply-exemptSupply)}원 · 세액 ${money(tax-exemptTax)}원
      </div>`:""}
      ${compareTax?`<details class="manualQuantities" data-voucher-tax ${expanded?"open":""}>
        <summary>합산 세액 비교 · 10% 가정</summary>
        품목대장 면세 표시 제외 ${complete.length-exemptCount}건 · 공급가 ${money(base)}원 · 입력 세액 ${money(entered)}원<br>
        원 미만 버림 ${money(comparison.truncate)}원 · 차이 ${delta(comparison.vsTruncate)}<br>
        원 단위 반올림 ${money(comparison.round)}원 · 차이 ${delta(comparison.vsRound)}<br>
        ${perLine?`<div data-line-tax-comparison>품목별 계산 후 합산<br>
          원 미만 버림 ${money(perLine.truncate)}원 · 차이 ${delta(perLine.vsTruncate)}<br>
          원 단위 반올림 ${money(perLine.round)}원 · 차이 ${delta(perLine.vsRound)}
        </div>`:""}
        <div data-adjusted-line-tax><strong>품목별 합계 10원 반올림 후 세액</strong><br>
          세액 원 미만 버림 적용 시 ${adjustedTax("truncate")}<br>
          세액 원 단위 반올림 적용 시 ${adjustedTax("round")}
        </div>
        차이 = 입력 세액 − 각 계산 기준액. 입력값은 유지됩니다.
      </details>`:""}
      ${adjustedCount?`<div class="manualQuantities" data-adjustment-total data-internal-note>품목별 10원 반올림 ${adjustedCount}건 · 세액 조정 합계 ${amountHTML((taxDelta>0?"+":"")+taxDelta,true)}</div>`:""}
      <span data-line-total>공급가 ${amountHTML(supply,true)} · 세액 ${amountHTML(tax,true)}</span>
      <strong>합계 ${amountHTML(supply+tax,true)}</strong>
      ${issue?`<small class="lineConflict">${esc(issue.message)} ${duplicateLinks}</small>`:""}</div>
      <small>여러 품목을 입력할 때 배송비와 수수료는 별도 전표로 입력하세요. F5로 입력란과 목록을 오가고 ↑↓로 이동한 뒤 Enter로 선택하세요. 참고사항과 거래범주는 공통입니다.
      ${single.checked?"전표번호 하나로 저장하고 모든 품목을 함께 확정·취소합니다. 재고 반영은 품목마다 선택합니다.":
        "첫 전표는 입력한 번호, 다음은 -02, -03 순입니다. 전체 또는 품목별 확정이 가능합니다."}</small>`;
    // Blur commits the amount already shown in the preview. Replacing an
    // identical list between pointer down and click would lose the row action.
    if(markup!==renderedList){
      list.innerHTML=markup;
      renderedList=markup;
    }
    redraw();
    $("gross").prepend(current+1+"번째 품목 · ");
  }
  function review(){
    if(lines.length===1)return true;
    lines[current]=read();
    const incomplete=lines.findIndex(row=>!valid(row));
    if(incomplete>=0){
      edit(incomplete);
      requireLine(lines[incomplete],(incomplete+1)+"번째 품목");
      return false;
    }
    const issue=voucherConflict(lines,single.checked);
    if(!issue)return true;
    if(issue.index!=null)edit(issue.index);
    else single.focus();
    form.reportValidity();
    return false;
  }
  function collect(data){
    if(lines.length===1){
      if(!note.disabled&&note.value.trim())data.itemNote=note.value.trim();
      return true;
    }
    if(!review())return false;
    const [first,...extraItems]=lines.map(({warehouse,warehouseReset,memoLocked,autoMemo,descriptionBasis,itemMemoBasis,appliedTerms,supplyReview,taxBasis,roundingBasis,priceBasis,qtyBasis,...row})=>({
      ...row,qty:Number(row.qty),price:Number(row.price),tax:Number(row.tax)
    }));
    delete data.manualStock;
    delete data.privateBasis;
    delete data.costType;
    if(single.checked)data.oneVoucher=true;
    Object.assign(data,first,{extraItems,kind:f.kind.value,party:f.party.value});
    return true;
  }
  function showChecks(items){
    list.querySelectorAll("[data-review]").forEach((badge,i)=>{
      badge.hidden=items[i].state==="idle";
      badge.dataset.review=items[i].state;
      setReviewText(badge,supplyCheckText(items[i]));
    });
  }
  function appendFromShortcut(){
    if(!f.sku.value||bulk.hidden)return false;
    if(bulk.disabled)$("moneyError").textContent=manualItemLimit;
    else if(canLeaveManualLine()&&requireLine(read()))bulk.click();
    return true;
  }
  function dueRows(){
    const rows=lines.length===1?[read()]:lines;
    const row=previewTradeRow(rows[current],tradeExempt());
    return row===rows[current]?rows:rows.map((item,i)=>i===current?row:item);
  }
  const reviewRows=()=>(lines.length===1?[read()]:lines).map(row=>previewTradeRow(row,tradeExempt(),true));
  const dueIssue=(rows=dueRows())=>dueEntryIssue(rows,f.date,f.party,tradeExempt());
  return {update,review,collect,edit,replaceStock,showChecks,canLeaveManualLine,appendFromShortcut,currentIndex:()=>current,dueRows,reviewRows,dueIssue,deferTaxReview};
}

// A different category can explain a repeat but never suppresses the duplicate check.
export function repeatedCategoryChange(entry,categories,selected){
  const before=voucherCategories(entry);
  const versions=new Map(categories.filter(c=>!c.retired).map(c=>[c.id,c]));
  const after=selected.map(id=>versions.get(id));
  if([...before,...after].some(c=>!c?.category))return "";
  const describe=rows=>rows.length?categoryLabel(rows[0])+(rows.length>1?" 외 "+(rows.length-1)+"건":""):"미지정";
  if(before[0]?.category!==after[0]?.category)
    return "대표 거래범주 변경 · 직전 "+describe(before)+" → 현재 "+describe(after);
  const previous=new Set(before.map(c=>c.category)),current=new Set(after.map(c=>c.category));
  const added=after.filter(c=>!previous.has(c.category)),removed=before.filter(c=>!current.has(c.category));
  return [added.length?"거래범주 추가 · "+describe(added):"",removed.length?"거래범주 해제 · "+describe(removed):""]
    .filter(Boolean).join(" / ");
}

export function repeatedCashDraft(entry,fields){
  if(entry?.state!=="draft"||entry.reversal_id||!entry.book_id||!["income","expense"].includes(entry.kind))return false;
  const {book,date,kind,price,memo}=fields;
  return book.value===entry.book_id&&kind.value===entry.kind&&date.value===entry.trade_date&&
    /^\d{1,12}$/.test(price.value)&&entry.gross>0&&Number(price.value)===entry.gross&&!!memo.value.trim()&&
    memo.value.trim()===entry.memo?.trim();
}

// A missing row is different from an incomplete or ambiguous balance response.
export function refreshedCashDraft(previous,entries){
  if(!previous?.id||previous.state!=="draft"||previous.reversal_id||!previous.book_id||
      !["income","expense"].includes(previous.kind)||!Array.isArray(entries))return {state:"unknown"};
  const matches=entries.filter(row=>row.id===previous.id);
  if(!matches.length)return null;
  const [row]=matches;
  if(matches.length!==1||!sameCashFields(previous,row)||previous.memo!==row.memo||
      !(row.state==="posted"||row.state==="draft"&&!row.reversal_id))return {state:"unknown"};
  return row;
}

export function repeatedCashWarning(entry,fields,books,current=entry){
  if(!repeatedCashDraft(entry,fields)||fields.price.validity?.valid===false||fields.date.validity?.valid===false)return "";
  if(!current||current.reversal_id)return "";
  if(current.state==="unknown")return "직전 초안과 같은 입출금입니다. 확정 여부를 확인하려면 장부 잔액을 다시 갱신하세요.";
  if(current.state==="posted")return "직전 초안이 이미 확정되어 잔액에 반영됐습니다. 동일한 입출금을 다시 입력하는지 확인하세요.";
  if(current.state!=="draft")return "";
  const warning="직전 초안과 거래일·장부·구분·금액·적요가 같습니다. 별도 거래인지 확인하세요.";
  const book=books.find(b=>b.id===entry.book_id);
  if(book?.balance==null)return warning;
  const total=BigInt(entry.gross)*2n;
  const projected=BigInt(book.balance)+cashChange(entry.kind,total);
  return warning+" 두 건 모두 확정하면 "+(entry.kind==="income"?"입금":"출금")+" 합계 "+money(total)+
    "원 · 예상 장부 잔액 "+money(projected)+"원 (다른 초안 제외)";
}

export function repeatedChargeWarning(entry,fields){
  const {party,kind,date,costType,price,tax,memo}=fields;
  const charge=costType?.value;
  if(!Object.hasOwn(costs,charge)||entry?.cost_type!==charge||entry.state!=="draft"||
      entry.reversal_id||returnStockSource(entry)!=="장부만"||
      entry.sku_id||entry.quantity!==1||!trades.includes(kind.value)||entry.kind!==kind.value||
      !party.value||entry.party_id!==party.value||entry.trade_date!==date.value||date.validity?.valid===false||
      !memo.value.trim()||memo.value.trim()!==entry.memo?.trim()||
      !/^\d{1,12}$/.test(price.value)||!/^\d{1,12}$/.test(tax.value)||
      price.validity?.valid===false||tax.validity?.valid===false||
      entry.price!==Number(price.value)||entry.tax!==Number(tax.value))return "";
  return "직전 초안과 거래일·거래처·구분·적요가 같고 "+costs[charge]+" 금액과 세액도 같습니다. "+
    "합계 "+money(entry.price+entry.tax)+"원 · 별도 거래인지 확인하세요.";
}

// A continued entry remembers the saved lines. Refresh their status by ID, never by a reusable reference.
export function previousTradeState(previous,entries){
  const head=previous?.[0];
  if(!head?.id||!Array.isArray(entries)||!trades.includes(head.kind))return "unknown";
  const ids=new Set(previous.map(row=>row.id));
  if(ids.size!==previous.length||previous.some(row=>!row.id||row.state!=="draft"||
      row.reversal_id||returnStockSource(row)==="연동"))return "unknown";
  const found=entries.filter(row=>ids.has(row.id));
  if(!found.length)return "missing";
  if(found.length!==previous.length)return "unknown";
  const current=found.find(row=>row.id===head.id);
  if(!current)return "unknown";
  const lines=head.manual_group||head.voucher_ref?voucherDetails(entries,current)?.lines:[current];
  if(lines?.length!==previous.length||lines.some((row,i)=>{
    const old=previous[i];
    return !sameVoucherFields(old,row)||old.manual_group!==row.manual_group||
      old.voucher_count!==row.voucher_count||old.memo!==row.memo;
  }))return "unknown";
  if(current.state==="posted")return current.reversal_id?"reversed":"posted";
  return current.state==="draft"&&!current.reversal_id?"draft":"unknown";
}

export function repeatedTradeLines(previous,fields,rows){
  return repeatedTradeReview(previous,fields,rows).matches;
}

export function repeatedTradeReview(previous,fields,rows){
  const {party,kind,date,costType}=fields;
  const matches=[],changedStock=[],sameStockRows=[];
  const result={matches,changedStock,sameStockRows};
  if(!party?.value||!trades.includes(kind.value)||costType?.value)return result;
  rows.forEach(({sku,qty,price,tax,manualStock},i)=>{
    if(!sku||!/^\d{1,8}$/.test(qty)||!Number(qty)||!/^\d{1,12}$/.test(price)||
        !Number(price)||!/^\d{1,12}$/.test(tax))return;
    const candidates=previous.filter(line=>line.state==="draft"&&!line.reversal_id&&!line.cost_type&&
      returnStockSource(line)!=="연동"&&line.kind===kind.value&&
      line.party_id===party.value&&line.trade_date===date.value&&line.sku_id===sku&&
      line.quantity===Number(qty)&&line.price===Number(price)&&line.tax===Number(tax));
    if(!candidates.length)return;
    matches.push(i+1);
    const same=candidates.filter(line=>(line.manual_stock_id||"")===(manualStock||""));
    if(!same.length)changedStock.push(i+1);
    else if(candidates.length>1&&same.length===1&&validVoucherLine(same[0].voucher_line)){
      sameStockRows.push([i+1,Number(same[0].voucher_line)]);
    }
  });
  return result;
}

function previousPlanReview(lines,total,paymentLabel){
  const head=lines[0],plan=head.due_plan;
  if(!trades.includes(head.kind)||lines.some(e=>returnStockSource(e)==="연동"))return "";
  if(!plan&&head.payment_plan&&paymentLabel){
    return `<div data-previous-payment>결제 예정 · ${esc(paymentLabel(head))} · 장부 미반영 · 다음 전표로 이월하지 않습니다.</div>`;
  }
  if(!plan||!Number.isSafeInteger(plan.amount)||plan.amount<=0||!/^\d{4}-\d{2}-\d{2}$/.test(plan.planned))return "";
  const left=BigInt(total)-BigInt(plan.amount);
  if(left<0n||(lines.length>1&&left!==0n))return "";
  const text=(head.kind==="sale"?"수금":"지급")+" 예정 · "+plan.planned+" · "+money(plan.amount)+"원"+
    (left?" · 일정 미지정 "+money(left)+"원":"")+" · 미등록 · 다음 전표로 이월하지 않습니다.";
  return `<div data-previous-due>${esc(text)}</div>`;
}

function previousDraftNote(label,text){
  if(!text?.trim())return "";
  return `<div class="slipNote" data-internal-note>${label} · 내부용　<strong>${esc(text)}</strong></div>`;
}

export function previousDraftReview(entries,entry,products=new Map(),stockLabel,paymentLabel){
  if(entry?.state!=="draft"||entry.reversal_id)return "";
  const voucher=voucherDetails(entries,entry);
  if((entry.manual_group||entry.voucher_ref)&&!voucher)return "";
  const lines=voucher?.lines||[entry];
  const count=voucher?" · "+lines.length+"개 품목":"";
  const ref=entry.voucher_ref||entry.reference;
  const cash=entry.book_id&&["income","expense"].includes(entry.kind);
  const trade=trades.includes(entry.kind);
  const lastCharge=trade&&!voucher&&Object.hasOwn(costs,entry.cost_type)?costs[entry.cost_type]:"";
  const previousTax=trade&&lines.every(line=>line.tax!=null&&line.gross!=null)
    ?BigInt(voucher?.tax??entry.tax):null;
  const previousSupply=previousTax==null?null:BigInt(voucher?.gross??entry.gross)-previousTax;
  // Saved vouchers usually share one note, but never attribute a line-specific note to the whole voucher.
  const common=lines.every(line=>line.slip_note===lines[0].slip_note)?lines[0].slip_note:null;
  const marks=lines.map(internalMarks);
  const sharedMarks=marks.every(mark=>mark===marks[0])?marks[0]:"";
  const review=lines.map((line,i)=>{
    const link=reviewHistoryLink(line,voucher?(i+1)+"번째 품목 이력":"직전 전표 이력");
    const labels=voucherLabels(line);
    const categories=labels?`<div data-previous-categories>직전 거래범주 · ${esc(labels)}</div>`:"";
    if(!trade)return categories+link;
    const item=products.get(line.sku_id)||lastCharge||(line.cost_type?"부대비용":"");
    const origin=orderReference(line)||(line.balju_link?"발주모아 연결":line.movement_id?"물류 연결":
      line.manual_stock_id?"확정 시 재고 반영"+(stockLabel?" · "+stockLabel(line):""):"장부만");
    const amounts=line.quantity!=null&&line.price!=null&&line.tax!=null?
      money(line.quantity)+" × "+money(line.price)+"원 · 세액 "+money(line.tax)+"원 · 합계 "+money(line.gross)+"원":"";
    const notes=(common?"":previousDraftNote("직전 "+(i+1)+"행 참고사항",line.slip_note))+
      previousDraftNote(voucher?"직전 "+(i+1)+"행 품목 비고":"직전 품목 비고",line.item_note);
    return `<div data-previous-line>${sharedMarks?"":marks[i]}${esc([item,line.memo,origin].filter(Boolean).join(" · "))}<br>${amounts} ${categories}${notes}${link}</div>`;
  }).join("");
  return `<details class="priceNote" data-previous-draft style="overflow-wrap:anywhere">
    <summary>직전 초안 · ${esc(kinds[entry.kind])}${lastCharge?" · "+lastCharge:""} · ${esc(ref)}${count} · ${money(voucher?.gross??entry.gross)}원${trade||cash?'<span data-previous-status role="status"></span>':""}</summary>
    ${sharedMarks}${esc(entry.trade_date)} · 저장 시점 기준 · 확정 잔액에 미반영
    ${previousSupply==null?"":`<div data-previous-amounts>직전 전표 공급가 ${money(previousSupply)}원 · 세액 ${money(previousTax)}원</div>`}
    ${previousPlanReview(lines,voucher?.gross??entry.gross,paymentLabel)}
    ${cash?`<div>장부 · ${esc(entry.book||"")}　적요 · ${esc(entry.memo||"")}</div>`:""}
    ${trade?esc([entry.party,entry.party_code].filter(Boolean).join(" · ")):""}
    ${previousDraftNote("직전 전표 참고사항",common)}
    ${review}
  </details>${lastCharge?'<small>다음 전표도 비용이면 거래 항목에서 배송비 또는 수수료를 선택하세요.</small>':""}${cash?'<p class="baljuWarning" role="status" data-repeat-cash hidden></p>':
    trades.includes(entry.kind)?'<p class="baljuWarning" role="status" data-repeat-trade hidden></p>':""}`;
}
// FormData has already been captured. Keep the visible fields in sync with the pending write.
export function lockDraftEditor(fields,save,more){
  const label=save.textContent,wasInert=fields.inert,wasDisabled=more?.disabled;
  fields.inert=true;
  if(more)more.disabled=true;
  save.textContent="저장 중…";
  return ()=>{
    fields.inert=wasInert;
    if(more)more.disabled=wasDisabled;
    save.textContent=label;
  };
}

export function nextDraftFocus(data,repeat,shortcut,automatic=data.autoReference){
  if(data.op!=="draft"||!repeat||repeat.disabled||!(shortcut??repeat.checked))return;
  if(data.extraItems&&(!data.oneVoucher||!shortcut||!repeat.hasAttribute("data-repeat-voucher")))return;
  if(repeat.hasAttribute("data-quick-repeat"))return "date";
  if(automatic&&trades.includes(data.kind)&&Object.hasOwn(costs,data.costType))return "costType";
  if(automatic)return trades.includes(data.kind)?"sku":"price";
  return "reference";
}
export function referenceConflict(used,value,count){
  const base=value.trim();
  if(!base)return "";
  for(let i=1;i<=count;i++){
    const number=i===1?base:base+"-"+String(i).padStart(2,"0");
    if(used.has(number.toLowerCase()))return number;
  }
  return "";
}

export function referenceDirection(previous,kind,value,automatic){
  const number=value.trim();
  const names={income:"입금",expense:"출금",sale:"매출",purchase:"매입"};
  if(!number||!Object.hasOwn(names,kind))return {basis:null,warning:""};
  const basis=previous?.number===number?previous:{kind,number};
  const warning=basis.kind===kind?"":names[basis.kind]+" → "+names[kind]+
    " · 이전에 직접 입력한 전표번호를 확인하세요."+
    (automatic?" 자동 부여는 번호가 비어 있을 때만 적용됩니다.":"");
  return {basis,warning};
}

// The ledger index excludes discarded drafts, but a reversal still owns its number.
export function usedReferences(entries){
  const used=new Set();
  for(const row of entries){
    if(row.state!=="discarded"&&row.reference)used.add(row.reference.toLowerCase());
  }
  return used;
}

function bindReferenceCheck(input,entries,automatic=false){
  const conflict=document.createElement("small");
  conflict.id="manualReferenceConflict";
  conflict.dataset.referenceConflict="";
  conflict.className="baljuWarning";
  conflict.setAttribute("role","status");
  conflict.hidden=true;
  input.closest("label").after(conflict);
  input.setAttribute("aria-describedby",[input.getAttribute("aria-describedby"),conflict.id].filter(Boolean).join(" "));
  let used=usedReferences(entries);
  return (count=1,fresh)=>{
    if(fresh)used=usedReferences(fresh);
    const duplicate=referenceConflict(used,input.value,count);
    const guidance=automatic?"다른 번호를 입력하거나 번호를 비우고 자동 부여를 선택하세요.":"다른 전표번호를 입력하세요.";
    const message=duplicate?"이미 사용 중인 전표번호입니다. "+duplicate+" · "+guidance:"";
    conflict.hidden=!duplicate;
    if(conflict.textContent!==message)conflict.textContent=message;
  };
}

function bindDraftReference(form,actor,continued,entries,reviewSide){
  const option=form.querySelector("[data-auto-reference]");
  const input=form.elements.reference,key="erp.autoReference."+actor;
  const review=bindReferenceCheck(input,entries,!!option);
  if(!option)return review;
  const hint=document.createElement("small");
  hint.id="manualReferenceHint";
  hint.dataset.referenceHint="";
  hint.className="baljuWarning";
  hint.setAttribute("role","status");
  hint.textContent="전표번호를 입력하거나 자동 부여를 선택하세요.";
  const conflict=form.querySelector("[data-reference-conflict]");
  conflict.before(hint);
  input.setAttribute("aria-describedby",hint.id+" "+conflict.id);
  let direction,basis;
  if(reviewSide){
    direction=document.createElement("small");
    direction.id="manualReferenceDirection";
    direction.dataset.referenceDirection="";
    direction.className="baljuWarning";
    direction.setAttribute("role","status");
    direction.hidden=true;
    conflict.after(direction);
    input.setAttribute("aria-describedby",hint.id+" "+conflict.id+" "+direction.id);
  }
  input.addEventListener("invalid",()=>{
    hint.hidden=option.checked||!!input.value.trim();
  });
  input.addEventListener("input",()=>{if(input.value.trim())hint.hidden=true;});
  const update=()=>{
    hint.hidden=true;
    input.required=!option.checked;
    if(option.checked)input.removeAttribute("pattern");
    else input.pattern=String.raw`.*\S.*`;
    input.placeholder=option.checked?"저장 시 자동 부여":"직접 입력";
  };
  if(continued!==undefined)option.checked=continued;
  else try{option.checked=localStorage.getItem(key)==="1";}catch{}
  update();
  option.onchange=()=>{
    update();
    try{localStorage.setItem(key,option.checked?"1":"0");}catch{}
  };
  return (count,fresh)=>{
    review(count,fresh);
    if(direction){
      const result=referenceDirection(basis,form.elements.kind.value,input.value,option.checked);
      basis=result.basis;
      direction.hidden=!result.warning;
      if(direction.textContent!==result.warning)direction.textContent=result.warning;
    }
  };
}
export function slipSaveKeys(multiple,oneVoucher){
  const save=multiple?"전체 초안 저장":"한 건 저장";
  const more=multiple?(oneVoucher?"　·　Ctrl+Alt+Enter 연속 저장":""):"　·　Alt+Enter 연속 저장 (Ctrl+Alt+Enter도 가능)";
  return "Shift+Enter 저장 버튼으로 이동　·　Ctrl+Enter "+save+more;
}
function syncRepeatButtons(repeat,save){
  const more=$("moneyContinue");
  if(!more)return;
  more.hidden=repeat.disabled||repeat.checked;
  const voucher=repeat.hasAttribute("data-repeat-voucher");
  const keys=repeat.form?.querySelector("[data-slip-save-keys]");
  if(keys)keys.textContent=slipSaveKeys(voucher||repeat.disabled,voucher);
  more.title=voucher?"한 전표로 초안 저장 후 다음 전표 입력 (Ctrl+Alt+Enter)":"초안 저장 후 다음 전표 입력 (Alt+Enter 또는 Ctrl+Alt+Enter)";
  more.setAttribute("aria-keyshortcuts",voucher?"Control+Alt+Enter":"Alt+Enter Control+Alt+Enter");
  if(voucher)return;
  if(repeat.disabled)return;
  save.textContent=repeat.checked?"연속 저장":"초안 저장";
  save.title=(repeat.checked?"초안 저장 후 연속 입력 · ":"")+"Ctrl+Enter 한 건 저장 · Shift+Enter 저장 버튼으로 이동";
}

// Freight is another voucher in this dispatch, never a payment allocation.
export function dispatchEvidence(row,entries){
  if(!row?.booking_batch||!row.freight_key||!row.party_id||!["sale","purchase"].includes(row.kind)||
      !Number.isSafeInteger(row.reviewed_freight))return null;
  const product=e=>!e.cost_type&&e.original_booking&&e.balju_line&&e.balju_order;
  const charge=e=>e.cost_type==="shipping"&&e.reference===row.freight_key;
  if(!product(row)&&row.cost_type!=="shipping")return null;
  const related=entries.filter(e=>e.booking_batch===row.booking_batch&&e.freight_key===row.freight_key&&
    e.kind===row.kind&&e.party_id===row.party_id&&["draft","posted"].includes(e.state));
  // A detail view can supply its current voucher separately from the other rows.
  if(["draft","posted"].includes(row.state)&&!related.some(e=>e.id===row.id))related.push(row);
  const goods=related.filter(product),fees=related.filter(charge);
  if(related.some(e=>e.cost_type==="shipping")&&
      (fees.length!==1||!dispatchFreightIndex(related).has(fees[0].id))){
    return {row,order:row.balju_order,conflict:true,links:[],adjustment:null};
  }
  const own=product(row)?row.exclusive_delivery:goods.some(e=>e.exclusive_delivery);
  const fee=own&&row.kind==="purchase"?null:row.reviewed_freight;
  // Only a return against the fee voucher changes invoiced freight. Payments,
  // item returns, and refunds of money stay out of the calculation.
  const billed=fees.length===1&&fees[0].state==="posted"&&!fees[0].reversal_id?fees[0]:null;
  let posted=0,draft=0;
  if(billed){
    for(const e of linkedTradeRows(billed,entries)){
      if(e.reversal_id||e.kind!==billed.kind+"_return")continue;
      if(e.state==="posted")posted+=e.gross;
      else draft+=e.gross;
    }
  }
  const adjustment=posted||draft?{posted,draft,net:billed.gross-posted}:null;
  return {row,own,fee,adjustment,order:row.balju_order||goods[0]?.balju_order,
    missing:fee>0&&!fees.length,links:charge(row)?goods:fees};
}

function freightAdjustment({adjustment}){
  if(!adjustment)return "";
  const {posted,draft,net}=adjustment;
  return [posted?"택배비 감액 확정 "+amountHTML(posted,true):"",
    draft?"택배비 감액 초안 "+amountHTML(draft,true):"",
    "확정 택배비 순액 "+amountHTML(net,true)].filter(Boolean).join(" · ");
}

const dispatchConflict="택배비 연결 확인 필요 · 주문번호와 택배비 전표를 대조하세요.";

function dispatchReturnHTML(original,entries,showOrder=true){
  const info=dispatchEvidence(original,entries);
  if(!info)return "";
  if(info.conflict)return '<small class="baljuWarning" data-return-dispatch>'+dispatchConflict+'</small>';
  const {order,fee,links,missing}=info;
  const parts=showOrder&&original.balju_line?[esc(orderReference(original))]:[];
  if(original.cost_type==="shipping"){
    parts.push(esc(order),"택배비만 감액 · 상품 수량 변경 없음");
    if(links.length)parts.push("주문행 "+links.map(e=>esc(e.balju_line)).join(", "));
  }else if(fee===null)parts.push("단독상품 · 매입 택배비 없음");
  else if(fee===0)parts.push("검토 택배비 "+amountHTML(0,true));
  else{
    parts.push("상품만 감액 · 택배비는 별도 처리",original.combined_approved?"합포 확인":"",
      "주문당 검토 택배비 "+amountHTML(fee,true));
    if(missing)parts.push("택배비 전표 없음");
    for(const e of links)parts.push("택배비 전표 "+(e.reversal_id?"취소":e.state==="draft"?"초안":"확정"));
  }
  parts.push(freightAdjustment(info));
  return '<small class="'+(missing?"baljuWarning":"priceNote")+'" data-return-dispatch>'+
    parts.filter(Boolean).join(" · ")+"</small>";
}

function dispatchHTML(info,navigate=false){
  if(!info)return "";
  if(info.conflict)return '<div class="finlines linkedTrades" data-dispatch-evidence><strong class="baljuWarning">'+dispatchConflict+'</strong></div>';
  const {row,order,own,fee,missing,links}=info;
  const original=row.original_booking;
  const parts=["출고 검토",esc(row.source_shipped),esc(order),esc(row.balju_line)];
  if(original){
    const reviewed=row.reviewed_amount??row.gross,unit=reviewed/row.quantity,diff=reviewed-original.amount;
    const terms=(qty,price)=>money(qty)+" × "+amountHTML(price,true);
    if(original.qty!==row.quantity||original.unit!==unit){
      parts.push("원본(세포함) "+terms(original.qty,original.unit)+" → 검토 "+terms(row.quantity,unit),
        "상품 차액 "+amountHTML((diff>0?"+":"")+diff,true));
    }else parts.push("원본 일치(세포함) "+terms(row.quantity,unit));
  }
  if(row.combined_approved)parts.push("합포 확인");
  if(fee===null)parts.push("단독상품 · 매출에만 택배비 적용");
  else{
    if(own)parts.push("소일브릿지 단독상품");
    if(Number.isSafeInteger(original?.fee)&&original.fee!==fee)
      parts.push("제품별 택배비 "+amountHTML(original.fee,true));
    parts.push("주문당 검토 택배비 "+amountHTML(fee,true),freightAdjustment(info));
    if(missing)parts.push('<strong class="baljuWarning">택배비 전표 없음</strong>');
  }
  const related=links.map((e,i)=>{
    const label=(e.cost_type?"택배비":"품목 "+esc(e.balju_line))+" "+
      (e.reversal_id?"취소":e.state==="draft"?"초안":"확정")+" "+amountHTML(e.gross,true);
    return navigate?'<button type="button" data-dispatch-link="'+i+'">'+label+' 열기</button>':"<span>"+label+"</span>";
  });
  return '<div class="finlines linkedTrades" data-dispatch-evidence><span>'+
    parts.filter(Boolean).join(" · ")+"</span>"+related.join("")+"</div>";
}

export function linkedTradeRows(parent,entries){
  if(!parent?.id||!parent.party_id)return [];
  const incoming=parent.kind==="sale"||parent.kind==="purchase";
  const returned=parent.kind==="sale_return"||parent.kind==="purchase_return";
  if(!incoming&&!returned)return [];
  const side=returned?parent.kind.split("_")[0]:parent.kind;
  const kinds=returned?[side+"_refund",side+"_credit"]:
    [side==="sale"?"receipt":"payment",side+"_return",side+"_credit"];
  return entries.filter(e=>e.id&&e.party_id===parent.party_id&&
    (returned?e.credit_source_id:e.target_id)===parent.id&&kinds.includes(e.kind)&&
    (e.state==="posted"||e.state==="draft"&&!e.reversal_id));
}

// Use the visible space between the title and the action buttons. On a narrow
// screen the buttons can wrap, and a focused item can be taller than the space.
export function slipFocusScroll(field,top,bottom){
  if(bottom<=top||field.bottom<=field.top)return 0;
  if(field.top<top||field.bottom-field.top>bottom-top)return Math.round(field.top-top);
  return Math.ceil(Math.max(0,field.bottom-bottom));
}

// Keep same-name suppliers and buyers distinguishable even in a narrow title.
export function manualBookCaption(book,cash){
  const code=cash?book.profile?.book_no:book.code;
  return [code,book.name].filter(Boolean).join(" · ");
}

export function ledgerUI({refresh,api,navigate,openParty,showJournalDraft,onLedgerReady}) {
  const area=$("finance"), dialog=$("moneyDialog"), form=$("moneyForm");
  function revealSlipField(){
    const field=document.activeElement;
    if(!dialog.open||!$("moneyFields").contains(field)||dialog.scrollHeight<=dialog.clientHeight)return;
    const title=$("moneyTitle"),actions=$("moneySubmit").closest(".buttons");
    const bounds=dialog.getBoundingClientRect();
    const top=getComputedStyle(title).position==="sticky"?title.getBoundingClientRect().bottom:bounds.top;
    const bottom=getComputedStyle(actions).position==="sticky"?actions.getBoundingClientRect().top:bounds.bottom;
    const delta=slipFocusScroll(field.getBoundingClientRect(),top+4,bottom-4);
    if(delta)dialog.scrollTop+=delta;
  }
  form.addEventListener("focusin",revealSlipField);
  window.addEventListener("resize",revealSlipField);
  window.addEventListener("storage",event=>{
    if(!dialog.open||!db||event.key!==null&&event.key!=="erp.bookmarks.v1."+db.actor)return;
    for(const field of form.querySelectorAll(".entryBook select:not([name=kind]),[data-original-party]"))
      field.dispatchEvent(new Event("bookmarkschange"));
  });
  // F12, typed searches and favorites share the balance snapshot of this field.
  const cashPickerSources=new WeakMap();
  function bindLinkedDescription(kind,saved){
    const source=linkedDescriptionKind(kind),memo=form.elements.memo;
    if(!source||!memo)return;
    const wrapper=document.createElement("div"),button=document.createElement("button");
    const label=memo.closest("label");
    wrapper.className="memoEntry";
    button.type="button";
    button.tabIndex=-1;
    if(source===kind)button.dataset.returnDescription="";
    else button.dataset.settlementDescription="";
    button.title=kinds[kind]+" 적요 찾기 (F12)";
    button.setAttribute("aria-label",button.title);
    button.setAttribute("aria-haspopup","dialog");
    button.textContent="찾기";
    label.before(wrapper);
    const lock=document.createElement("button");
    lock.type="button";
    lock.tabIndex=-1;
    lock.id="lockDescription";
    lock.title="적요 고정·해제 (Alt+L)";
    wrapper.append(label,button,lock);
    memo.setAttribute("aria-keyshortcuts","F12 Alt+L");
    const ready=()=>dialog.open&&form.contains(memo)&&!memo.disabled&&!writing&&!$("moneySubmit").disabled;
    // Only a newly edited question prefix is a query. Leave imported memo text intact.
    // A balance reload recreates the form. Never turn an unfinished query into voucher text.
    let previous=saved?.previous??memo.value,searching=saved?.searching??false;
    if(saved)memo.readOnly=saved.locked;
    const sync=()=>{
      syncDescriptionLock(lock,memo,searching);
      memo.setCustomValidity(searching?"적요를 선택하거나 검색을 취소하세요.":"");
    };
    sync();
    lock.onclick=()=>{
      if(!ready()||searching||!memo.value.trim())return;
      memo.readOnly=!memo.readOnly;
      sync();
      memo.focus();
    };
    memo.placeholder="?검색어 또는 F12";
    memo.addEventListener("input",()=>{
      searching=memo.value.startsWith("?");
      if(!searching)previous=memo.value;
      sync();
    });
    const restore=()=>{
      memo.value=previous;
      searching=false;
      sync();
    };
    const lookup=useValue=>{
      if(!ready()||document.querySelector("dialog[open]:not(#moneyDialog)"))return;
      const term=descriptionSearchTerm(memo.value,useValue,memo.readOnly,false,searching);
      if(searching)restore();
      memo.focus();
      const value=memo.value;
      descriptionBook(db,api,source,body=>{
        if(!ready()||memo.readOnly||memo.value!==value)return;
        memo.value=body;
        memo.dispatchEvent(new Event("input",{bubbles:true}));
        memo.focus();
      },term,false,memo.readOnly,value.trim(),kind);
    };
    button.onclick=()=>lookup(false);
    memo.addEventListener("keydown",e=>{
      if(e.defaultPrevented||e.isComposing||e.keyCode===229)return;
      // A pending recheck or invalid date must not trap Tab inside the memo.
      const queryKey=searching&&(e.key==="Enter"||e.key==="Tab"&&ready()||e.key==="Escape"&&!e.shiftKey);
      const toggle=e.altKey&&e.code==="KeyL"&&!e.ctrlKey&&!e.shiftKey&&!e.metaKey;
      if(!toggle&&!queryKey&&!(e.key==="F12"&&plainEntryKey(e,true)))return;
      e.preventDefault();
      e.stopPropagation();
      if(e.repeat)return;
      if(toggle)lock.click();
      else if(e.key==="Escape")restore();
      else lookup(true);
    });
    memo.addEventListener("blur",e=>{
      if(!searching||[button,$("moneyClose"),$("moneySubmit")].includes(e.relatedTarget))return;
      setTimeout(()=>{if(searching)lookup(true);},0);
    });
    memo.addEventListener("invalid",e=>{
      if(!searching)return;
      e.preventDefault();
      lookup(true);
    });
    return ()=>({previous,searching,locked:memo.readOnly});
  }
  function isLinkedCashEntry(){
    return payload?.op==="voucher_settlement"||
      payload?.op==="draft"&&(payload.target||payload.creditSource)&&form.elements.book&&!payload.quickEntry;
  }
  function bindBookLookup(field,prompt=false,typed=false){
    if(!field||field.disabled)return;
    const cash=field.name==="book"||field.name==="planBook";
    const wrapper=document.createElement("div"),button=document.createElement("button");
    wrapper.className="entryBook";
    button.type="button";
    button.textContent="찾기";
    button.title=(cash?"입출금 장부":"거래처")+" 찾기 (F12) · 즐겨찾기 (Ctrl+Z)";
    if(field.name==="book"&&(protectEntry||isLinkedCashEntry()))button.title+=" · 장부 선택 전 F2 또는 F5";
    if(prompt)button.title+=" · 미선택 시 Enter 또는 첫 Tab으로 검색";
    if(typed)field.title=(cash?"장부번호":"거래처 코드")+" 입력으로 찾기 · F12로 전체 검색";
    if(protectEntry&&field.name==="party"&&!payload?.quickEntry&&form.elements.costType)
      field.title+=(field.title?" · ":"")+"거래처 선택 후 Enter로 품목 또는 비용 금액 입력";
    if(protectEntry&&field.name==="book"&&!payload?.quickEntry&&["income","expense"].includes(form.elements.kind?.value)){
      field.title+=(field.title?" · ":"")+"장부 선택 후 Enter로 금액 입력";
      const amount=form.elements.price;
      if(typed&&amount&&!amount.readOnly&&!amount.disabled){
        amount.title+=(amount.title?" · ":"")+"F12로 입출금 장부 다시 찾기";
        amount.setAttribute("aria-keyshortcuts","F12");
        amount.addEventListener("keydown",e=>{
          if(!field.value||field.disabled||e.key!=="F12"||!plainEntryKey(e,true))return;
          e.preventDefault();
          if(!writing&&!e.repeat)lookup();
        });
      }
    }
    button.setAttribute("aria-label",button.title);
    const backToKind=typed&&protectEntry&&!payload?.quickEntry&&
      (field.name==="party"||field.name==="book")&&form.elements.kind?.options.length>1;
    if(backToKind)field.title+=" · Esc로 거래 구분 이동";
    field.setAttribute("aria-keyshortcuts",backToKind?"F12 Control+Z Escape":"F12 Control+Z");
    const label=field.closest("label");
    label.before(wrapper);
    wrapper.append(label,button);
    const availableBooks=()=>Array.from(field.options).filter(o=>o.value&&!o.disabled).map(o=>[o.value,o.text]);
    let asked=false;
    const lookup=(favoritesOnly=false,initialQuery="")=>{
      if(!field.isConnected||!dialog.open||writing||field.disabled)return;
      if(field.name==="planBook"&&!form.elements.party.value){
        form.elements.party.focus();
        return;
      }
      if(!field.value)asked=true;
      // The current selector already enforces the party side, including imported drafts.
      const options=availableBooks();
      if(cash&&!options.length&&form.elements.paymentMethod){
        const f=form.elements;
        const issue=paymentBookIssue(books,f.paymentMethod.value,f.date.value);
        f[issue?.target||"paymentMethod"].focus();
        return;
      }
      const current=field.value;
      findLedgerRow(options,current,cash?"cash":"party",db.actor,(id,{favorite=false}={})=>{
        const clear=field.name==="planBook"&&id===""&&current&&field.value===current;
        if(!field.isConnected||field.disabled||!dialog.open||writing||(!id&&!clear)||
            !Array.from(field.options).some(o=>o.value===id&&!o.disabled))return;
        field.value=id;
        field.dispatchEvent(new Event("input",{bubbles:true}));
        field.dispatchEvent(new Event("change",{bubbles:true}));
        // Review the current trade side without changing it after quick book selection.
        const kind=form.elements.kind;
        if((favorite||payload?.quickEntry)&&typed&&id&&field.isConnected&&field.value===id&&dialog.open&&
            kind?.options.length>1&&!kind.disabled&&!document.querySelector("dialog[open]:not(#moneyDialog)"))
          kind.focus();
      },cashPickerSources.get(field)||db,field,null,{favoritesOnly,initialQuery,reviewCurrent:cash||(typed&&protectEntry)});
    };
    button.onclick=()=>lookup();
    // Touch equivalent of Ctrl+Z, restricted to the current book side.
    {
      const favorite=document.createElement("button");
      favorite.type="button";
      favorite.dataset.entryFavorite="";
      favorite.textContent="★";
      favorite.title=(cash?"입출금 장부":"거래처")+" 즐겨찾기 열기 (Ctrl+Z)";
      favorite.setAttribute("aria-label",favorite.title);
      favorite.onclick=()=>lookup(true);
      let saved;
      const updateFavorite=()=>{
        if(!saved||!bookSlotOptions(availableBooks(),saved,cash).length){
          if(document.activeElement===favorite)field.focus();
          favorite.remove();
          return;
        }
        favorite.disabled=field.disabled;
        if(!favorite.parentNode)wrapper.append(favorite);
      };
      const refreshFavorite=()=>{
        try{saved=localStorage.getItem("erp.bookmarks.v1."+db.actor);}catch{saved=null;}
        updateFavorite();
      };
      field.addEventListener("bookmarkschange",refreshFavorite);
      refreshFavorite();
      new MutationObserver(updateFavorite).observe(field,{childList:true,subtree:true,attributes:true,attributeFilter:["disabled"]});
    }
    field.onkeydown=e=>{
      if(backToKind&&e.key==="Escape"&&plainEntryKey(e)&&!writing&&!form.elements.kind.disabled){
        e.preventDefault();
        form.elements.kind.focus();
        return;
      }
      const action=bookLookupKey(e,{empty:!field.value,prompt,asked,payment:cash&&form.elements.paymentMethod,typed});
      if(!action)return;
      e.preventDefault();
      if(e.repeat||writing)return;
      // Enter on a blank planned book opens the picker before the dialog's Enter handler.
      if(e.key==="Enter"&&field.name==="planBook"&&form.elements.party?.value){
        const fields=form.elements;
        if(needsSlipDateReview(field.name,fields)){
          rememberDateField(fields.date,field);
          fields.date.focus();
          fields.date.reportValidity();
          return;
        }
        if(needsSlipItemReview(field.name,fields)){
          fields.sku.focus();
          fields.sku.reportValidity();
          return;
        }
      }
      lookup(action==="favorites",action==="typeSearch"?e.key:"");
    };
    field.oninvalid=e=>{
      if(!field.validity.valueMissing||form.querySelector(":invalid")!==field)return;
      e.preventDefault();
      setTimeout(()=>{if(!field.value)lookup();},0);
    };
  }
  let protectEntry=false,manualClose=false,checkTotal=null;
  const dateResume=new WeakMap();
  const uncertainPlans=new WeakMap();
  function rememberDateField(date,target){
    if(target===date||target.form!==form||!target.matches("input,select,textarea"))return;
    dateResume.set(date,target);
    date.addEventListener("blur",()=>dateResume.delete(date),{once:true});
  }
  function resumeAfterDate(date){
    const resume=dateResume.get(date);
    if(!resume||resume.form!==form||!resume.getClientRects().length||
        resume.matches(":disabled")||resume.readOnly)return false;
    focusSlipField(resume);
    return true;
  }
  function bindSlipDateDigits(reversal=null,blocked=""){
    const digits=form.querySelector("[data-date-digits]"),f=form.elements;
    if(!digits)return;
    digits.onclick=()=>{
      if(writing||!dialog.open||!form.contains(digits))return;
      // Read the live minimum after a book, carry target or settlement changes.
      editSlipDate(f.date,day=>blocked||tradeDateReview(db.finance.closedPeriods,
        reversal?.party_id??payload.party??f.party?.value,reversal?.kind??f.kind?.value??payload.kind,
        day,f.date.min,!!reversal).warning,reversal?"취소일":"거래일");
    };
  }
  function bindDraftControls(draft,protect=false,prompt=false,typed=false){
    batch=null;
    checkTotal=null;
    for(const button of form.querySelectorAll("[data-review-history]")){
      button.onclick=()=>{
        if(!writing&&dialog.open)showEntryHistory(db,api,button.dataset.reviewHistory);
      };
    }
    for(const button of form.querySelectorAll("[data-review-archive]")){
      button.onclick=()=>{
        if(writing||!dialog.open||payload.op!=="reverse")return;
        const id=button.dataset.reviewArchive,version=payload.statementVersions[id];
        const saved=db.finance.revisions.find(v=>v.sale_id===id&&v.revision===version);
        if(saved)statement(db,entries.get(id),api,refresh,saved,key=>showEntryHistory(db,api,key));
      };
    }
    $("moneyContinue")?.remove();
    $("moneyReload")?.remove();
    $("moneySubmit").hidden=$("moneySubmit").disabled=false;
    protectEntry=protect;
    manualClose=draft&&protect&&typed&&!payload.quickEntry;
    const close=$("moneyClose");
    if(protect){
      close.setAttribute("aria-keyshortcuts",manualClose?"Shift+Escape Alt+C":"Shift+Escape");
      close.title="저장하지 않고 닫기 (Shift+Esc)"+(manualClose?" · 확인 후 닫기 (Alt+C)":"");
    }else{
      close.removeAttribute("aria-keyshortcuts");
      close.removeAttribute("title");
    }
    const save=$("moneySubmit");
    for(const date of form.querySelectorAll('input[type="date"]')){
      if(!date.showPicker||date.disabled||date.readOnly)continue;
      date.setAttribute("aria-keyshortcuts","F12");
      if(!date.title.includes("F12 달력 열기"))date.title=[date.title,"F12 달력 열기"].filter(Boolean).join(" · ");
    }
    if(!draft){
      save.removeAttribute("aria-keyshortcuts");
      save.removeAttribute("title");
      return;
    }
    bindSlipDateDigits();
    bindBookLookup(form.elements.book||form.elements.party,prompt,typed);
    save.setAttribute("aria-keyshortcuts","Control+Enter Shift+Enter");
    save.title="Ctrl+Enter 한 건 저장 · Shift+Enter 저장 버튼으로 이동";
    const repeat=form.querySelector("[data-continue-entry]");
    if(repeat){
      const more=document.createElement("button");
      more.type="button";
      more.id="moneyContinue";
      more.textContent="연속 저장";
      more.onclick=()=>{
        if(!writing&&!save.disabled&&!more.hidden&&!repeat.disabled)submitDraft(save,true);
      };
      save.before(more);
      repeat.onchange=()=>syncRepeatButtons(repeat,save);
      syncRepeatButtons(repeat,save);
    }
  }
  let db, mode, view, entries, all, rows, selected, writing, books, payload, products, skuCodes, batch;
  let currentSpecs,searchSpecs;
  let taxFreeItems;
  let listRows=[];
  const listHits=new Map();
  const visibleLines=new Map();
  const lineKey=(id,factor)=>factor+":"+id;
  const isCash = () => mode==="cash";
  const canWrite = () => db.permissions.includes("erp_finance_write");
  const canMove = () => ["erp_view","erp_manage"].every(key=>db.permissions.includes(key));
  const partners = side => db.parties.filter(p=>acceptsTradeParty(p,side)).map(p=>[p.id,partyLabel(p)]);
  function movement(r,undo=false,unit="",stocks=db.stock){
    if(!r.manual_stock_id)return r.movement_id||r.balju_line?"물류 연동 · 추가 반영 없음":"장부만";
    const warehouse=stocks.find(s=>s.id===r.manual_stock_id)?.warehouse||"지정 창고";
    const plus=["purchase","sale_return"].includes(r.kind)!==undo;
    return warehouse+" · "+(plus?"+":"−")+money(r.quantity)+unit+(r.kind==="sale_return"?" (검수 대기)":"");
  }
  function decisionSpec(row,specs=searchSpecs){
    const value=specs.get(row.sku_id);
    return '<div class="priceNote" data-decision-spec'+(value?'':' hidden')+'>'+
      (value?'현재 품목대장 규격 · '+esc(value):'')+'</div>';
  }
  function stockReview(r,undo,data=db){
    if(!r.manual_stock_id||!canMove()||r.balju_line||r.balju_link||r.movement_id)return "";
    const stock=data.stock.find(s=>s.id===r.manual_stock_id);
    const preview=manualStockPreview(stock,r.kind,r.quantity,undo);
    if(preview&&undo&&r.kind==="sale_return"&&r.quarantine_used&&Number(stock.blocked)>=r.quantity){
      preview.warning=true;
      preview.text="반입 취소 불가 · 확정 이후 같은 창고·품목의 검수·폐기 내역이 있습니다.\n"+
        "현재 검수 대기 "+money(stock.blocked)+(stock.unit||"")+" 중 이 반입의 수량을 구분할 수 없습니다.";
    }
    const original=r.kind.endsWith("_return")&&entries.get(r.target_id);
    const origin=original?.manual_stock_id&&returnWarehouseHint(original,
      data.stock.find(s=>s.id===original.manual_stock_id)?.warehouse,r.manual_stock_id);
    return preview?'<small class="stockPreview"'+(preview.warning?' data-shortage':'')+'>'+
      esc((origin?origin+"\n":"")+preview.text+manualHoldHint(stock,r.kind,r.party_id,data.holds))+'</small>':"";
  }
  const balju=baljuUI(()=>db,source=>open("add",null,source),api,refresh,batch=>{
    Object.assign(view,{drafts:true,id:null,scope:"",query:batch.slice(0,12),from:"",to:"",scroll:0,filters:{}});
    start(db,mode,view);
  });
  const bank=bankUI(()=>db,api,refresh,scope=>{
    Object.assign(view,{scope,drafts:true,id:null,query:"",from:"",to:"",scroll:0,filters:{}});
    start(db,mode,view);
  });
  function previousPrice(r){
    if(!r.sku_id || !trades.includes(r.kind))return;
    if(r.state==="posted")return entries.get(r.price_basis_id);
    return latestPrice(entries.values(),r);
  }
  function hasComparablePrice(r){
    if(!r.party_id||!r.sku_id||!r.trade_date||!trades.includes(r.kind))return false;
    for(const entry of entries.values())if(samePriceScope(entry,r,true))return true;
    return false;
  }

  let creditBalances,returned,recoveryData;
  const recovery=()=>recoveryData??=recoveryIndex(db.fulfilment,entries.values());
  const returnRoom=r=>r.quantity-(returned.get(r.id)?.quantity||0);
  const pendingLabel=r=>returned.get(r.id)?.pending?"초안 "+money(returned.get(r.id).pending)+" 제외":"";
  const modeName=r=>r.return_mode==="refund"?(r.kind==="sale_return"?"환불 출금":"환불 입금"):"다음 거래 차감";
  const hasRoom=r=>trades.includes(r.kind)&&r.state==="posted"&&!r.reversal_id&&returnRoom(r)>0;
  const eligible=r=>hasRoom(r)&&(!r.movement_id||recovery().available(r.movement_id)>0);
  let plans,pendingByTarget;
  function settlementBalanceLine(row,op){
    if(!["post","reverse"].includes(op)||(!carrySettlement(row)&&!["receipt","payment"].includes(row.kind)))return "";
    const id=row.target_id;
    const text=settlementBalancePreview(row,entries.get(id),op,plans.get(id),pendingByTarget.get(id));
    return `<div class="priceNote" data-allocation-balance>${highlightWon(esc(text||"원전표 잔액 확인 필요"))}</div>`;
  }
  let movementById,returnReference,sourceStock,freight;
  const chargeName=row=>slipOrigin(row,entries,freight).charge;
  const searchEntry=row=>freight.has(row.id)?{...row,freightOrder:freight.get(row.id).freightOrder}:row;
  const lookupOrder=row=>{
    const order=freight.get(row.id)?.freightOrder;
    return order?"발주모아 "+order+" · 주문 택배비"+(row.combined_approved?" · 합포":""):orderReference(row);
  };
  function prepareLedger(data,key,state,index){
    db=data;mode=key;view=state;
    sourceStock=voucherStockLabels(db);
    movementById=new Map((db.fulfilment||[]).map(m=>[m.action_id,m]));
    entries=index||new Map(db.finance.entries.map(e=>[e.id,e]));
    freight=dispatchFreightIndex(db.finance.entries);
    returnReference=returnReferenceLookup(entries,db.finance.activity);
    creditBalances=returnCreditBalances(entries);
    plans=new Map((db.finance.plans||[]).map(p=>[p.entry_id,p]));
    pendingByTarget=draftAllocations(entries.values());
    returned=returnAllocations(entries.values());
    recoveryData=null;
    products=new Map(db.finance.products.map(p=>[p.id,p.code+" · "+p.name+" ("+p.unit+")"]));
    skuCodes=new Map(db.finance.products.map(p=>[p.id,p.code]));
    searchSpecs=currentProductSpecs(db);
    currentSpecs=currentSlipSpecs(db,searchSpecs);
    taxFreeItems=taxFreeProductIds(db);
    books=db.finance.books;
  }

  // Journal entry starts with a blank scope. A previous ledger filter must not
  // select a party or hide valid originals. Only a saved draft opens that ledger.
  function openJournal(data,kind,id,journal){
    if(!data.finance||!data.permissions.includes("erp_finance_write")||writing||document.querySelector("dialog[open]"))return;
    if(kind==="book"&&(id||data.finance.books.length))return;
    const copy=kind==="copySlip",cash=kind==="expense"||kind==="income"||kind==="book";
    const settlement=kind==="receipt"||kind==="payment";
    if(settlement&&(id||!data.finance.books.length))return;
    if(!copy&&!cash&&!settlement&&!trades.includes(kind)&&!["sale_return","purchase_return","voucherSettle","quickTrade"].includes(kind))return;
    const book=copy?journalCopyBook(data.finance.entries.find(row=>row.id===id)):cash?"cash":"ledger";
    if(!book)return;
    prepareLedger(data,book,{journalEntry:true,journalDay:journalEntryDay(journal),
      scope:"",query:"",warehouse:"",scroll:0});
    selected=id?entries.get(id):null;
    if(settlement)return openForm(kind,{quickDay:view.journalDay||kstDate()});
    if(id&&kind.endsWith("_return")){
      if(selectedReturn(data.finance.entries,selected)===kind&&eligible(selected))return open("credit");
      return;
    }
    if(kind==="voucherSettle"&&!selected?.voucher_ref&&!plannedTrade(selected))return;
    open(kind);
  }

  function openJournalMovement(data,row,sale){
    if(!data.finance||!data.permissions.includes("erp_finance_write")||writing||document.querySelector("dialog[open]"))return;
    if(sale?row.status!=="return"||!row.recover.includes(sale):row.status!=="sale")return;
    prepareLedger(data,"ledger",{journalEntry:true,scope:"",query:"",warehouse:"",scroll:0});
    selected=sale||null;
    if(sale)return openForm("credit",{recoveryId:row.move.action_id});
    openForm("add",{shipment:row.move});
  }

  function start(data,key,state){
    const index=journalEntryIndex(data.finance);
    if(!index){
      selected=null;
      return showJournalRetry(area,"finRetry",refresh);
    }
    prepareLedger(data,key,state,index);
    all=db.finance.activity.map(a=>({...entries.get(a.id),...a}));
    const options=isCash()?books.map(b=>[b.id,bookLabel(b)]):db.parties.map(p=>[p.id,partyLabel(p)]);
    view.scope ??= "";
    view.from ??= "";
    view.to ??= "";
    const status=view.drafts?"draft":"posted";
    area.innerHTML=`<div class="finbar">
      <select id="finScope" aria-label="조회 대상"><option value="">${isCash()?"전체 장부":"전체 거래처"}</option>${opts(options,view.scope)}</select>
      <select id="finState" aria-label="처리 상태">${opts([["posted","확정 내역"],["draft","미확정 초안"]],status)}</select>
      <input type="search" id="finSearch" placeholder="전표번호 · 거래처 · 품목${searchSpecs.size?" · 현재 규격":""} · 적요 · 참고사항" aria-label="장부 검색" aria-controls="finList" aria-keyshortcuts="ArrowDown ArrowUp Enter" title="전표에 적용한 전용 별칭도 검색합니다. 공백으로 구분하면 같은 거래 행에 모든 검색어가 포함된 전표를 찾습니다. ↓ 첫 행 · ↑ 마지막 행 · Enter 선택 행 · 목록에서 Esc 검색 복귀" value="${esc(view.query)}">
      <button type="button" data-fin="refresh">새로고침</button>
      <button type="button" id="findBook">장부 찾기</button>
      <button type="button" id="finLines" aria-controls="finList" hidden></button>
      <button type="button" data-book-favorites>장부 즐겨찾기</button>
      ${isCash()?btn("cashInfo","장부 정보"):btn("partyInfo","거래처 정보")}
      <button type="button" data-slip-find>전표 검색</button>
      ${canWrite()?btn("quickTrade","빠른전표입력 (F9)"):""}
      <div class="buttons">${isCash()?btn("bank","통장 대조"):btn("outstanding","미수·미지급")+btn("register","명세서 대장")+btn("documents","명세서·안내장")+btn("balju","발주모아")+btn("compare","정산 대조")}${canWrite()?(isCash()?btn("book","장부 추가"):btn("party","거래처 추가"))+
        (isCash()?(books.length?btn("expense","출금")+btn("income","입금"):""):btn("terms","결제일 설정"))+
        btn("add",isCash()?"입출금 추가 (F2)":"거래 추가 (F2)",true):""}</div>
      </div>
      <div id="ledgerPeriodWarning" role="alert" class="baljuWarning" hidden></div>
      <div class="period"><input type="date" id="from" aria-label="조회 시작일" aria-describedby="ledgerPeriodWarning" value="${view.from}"> ~
        <input type="date" id="to" aria-label="조회 종료일" aria-describedby="ledgerPeriodWarning" value="${view.to}">
        ${btn("findDate","자료일자 찾기")}
        ${btn("balanceCheck","잔액 계산")}${btn("categories","거래범주")}${btn("descriptions","적요 관리")}${btn("memos","거래 메모")}
        ${btn("reset","초기화")}${isCash()?btn("printCash","장부 인쇄")+btn("cashPeriod","기간별 출납보고"):btn("profit","매입·매출 분석")+btn("printLedger","원장 인쇄")+btn("itemReport","입출품목 집계표")}
        ${btn("inOutStatus","입출현황")}${btn("bookSummary",isCash()?"장부 잔액표":"거래처 현황")}${isCash()?"":btn("privateItems","전용품목대장")}${btn("discarded","폐기 초안 조회")}<small>한국 시간 · 원화 · 수기 장부</small></div>
      ${!isCash()&&canWrite()?'<div class="period">'+btn("purchase","매입")+btn("sale","매출")+
        btn("sale_return","반입 · 매출 반품")+btn("purchase_return","반출 · 매입 반품")+"</div>":""}
      <button class="dueAlert" data-fin="alerts" hidden></button>
      <button class="dueAlert" data-fin="payAlerts" hidden></button>
      <div id="creditQueue" hidden></div>
      <div id="totals"></div><div id="finList"></div><section id="finDetail"></section>`;
    if(!isCash()){
      const today=db.asOf.slice(0,10);
      const pending=reminders(openTrades(db.finance.entries,today),db.finance.terms,today);
      for(const [kind,key,name] of [["sale","alerts","미수"],["purchase","payAlerts","미지급"]]){
        const alert=area.querySelector("[data-fin="+key+"]");
        const due=pending.filter(r=>r.kind===kind&&["late","today","soon"].includes(r.state));
        if(!due.length)continue;
        const count=state=>due.filter(r=>r.state===state).length;
        alert.textContent="전체 "+name+" 알림　기한 경과 "+count("late")+"건　오늘 "+count("today")+
          "건　7일 이내 "+count("soon")+"건　합계 "+money(due.reduce((n,r)=>n+BigInt(r.remaining),0n))+"원　내역 보기";
        alert.hidden=false;
      }
    }
    const selectScope=id=>{
      $("finScope").value=id;
      Object.assign(view,{scope:id,scroll:0,id:null,factor:undefined});
      listing();
    };
    $("finScope").onchange=e=>selectScope(e.target.value);
    const openBooks=favoritesOnly=>findLedgerRow(options,view.scope,isCash()?"cash":"party",
      db.actor,selectScope,db,null,null,{favoritesOnly});
    $("findBook").onclick=()=>openBooks(false);
    for(const control of [$("finScope"),$("findBook")]){
      control.title="장부 찾기 (F12) · 즐겨찾기 (Ctrl+Z)";
      control.setAttribute("aria-keyshortcuts","F12 Control+Z");
      control.onkeydown=e=>{
        const action=bookLookupKey(e,{});
        if(!action)return;
        e.preventDefault();
        if(!e.repeat)openBooks(action==="favorites");
      };
    }
    const refreshSelection=(searchChanged=false)=>{
      listing(searchChanged);
      const list=$("finList");
      alignLedgerSelection(list);
      view.scroll=list.scrollTop;
    };
    $("finState").onchange=e=>{view.drafts=e.target.value==="draft";view.filters={};refreshSelection();};
    $("finSearch").title+=" · 정확히 찾기 예시 전표번호:SB-01 전표행:2 전표행번호:SB-01-02 거래처코드:S1 통장거래번호:TX-01 주문번호:SO-01 주문행:ROW-10 (대소문자 구분)";
    $("finSearch").title+=' · 원전표행번호:"QA 123-02"로 해당 행에 연결된 수금·지급·반품·차감 검색';
    $("finSearch").title+=' · 원반품번호:RET-01로 환불·차감 검색';
    $("finSearch").title+=" · 증빙:없음 또는 증빙:미표시 (증빙없음 체크 기준)";
    $("finSearch").title+=" · 중요도:보통, 중요도:중요, 중요도:매우중요";
    if(!isCash()){
      $("finSearch").placeholder+=" · 거래처구분:매출처 · 현재미결:있음";
      $("finSearch").title+=" · 출고·회수 물류행:SB-TEST-001";
      $("finSearch").title+=" · 결제구분:수금 또는 지급 · 결제방법:현금 또는 은행 또는 미기록 (수금·지급 전표 기준) · 결제예정:현금 또는 은행 (매출·매입 입력 시 계획)";
      $("finSearch").placeholder+=" · 결제구분:수금 · 결제방법:은행";
      $("finSearch").title+=" · 거래처구분:매입처 또는 거래처구분:매출처 · 현재미결:있음 또는 현재미결:10,000원 (확정 매입·매출 행별 현재 잔액, 종료일 잔액과 별도)";
    }
    $("finSearch").title+=" · 거래일:20261201 반영일:2026-12-02 품목코드:A-028 장부번호:101 (조회 기간 내 같은 행)";
    $("finSearch").title+=isCash()?" · 합계:2200 (거래 행 기준)":" · 수량:2 단가:1,000 공급가:2000 세액:200 합계:2200 (품목 행 기준, 취소도 원금액)";
    $("finSearch").title+=" · 금액 허용률 예시 합계:20000±10% 또는 합계:20000+-10%";
    bindSearchInput($("finSearch"),e=>{view.query=e.target.value;refreshSelection(true);});
    $("finLines").onclick=()=>{
      view.itemView=!view.itemView;
      listing();
      $("finList").querySelector(matchMedia("(max-width:760px)").matches?".cards .active":"tr.selected")
        ?.scrollIntoView({block:"nearest"});
    };
    area.querySelector('[data-fin="quickTrade"]')?.setAttribute("aria-keyshortcuts","F9");
    area.querySelector('[data-fin="add"]')?.setAttribute("aria-keyshortcuts","F2");
    for(const id of ["from","to"]){
      $(id).oninput=()=>checkPeriod();
      $(id).onchange=e=>{
        checkPeriod();
        if(e.target.validity.badInput)return;
        view[id]=e.target.value;
        refreshSelection();
      };
    }
    checkPeriod();
    $("finList").onscroll=()=>{view.scroll=$("finList").scrollTop;};
    bindColumns($("finList"),view,refreshSelection);
    listing();
    onLedgerReady?.(view);
  }

  function listing(searchChanged=false){
    const acct=isCash(), q=view.query.trim();
    const match=acct?ledgerLineLookup(q,books,returnReference):partyLedgerLookup(q,db.parties,movementById,books,returnReference);
    const cells=r=>[r.effective_on,voucherNumber(r),caption(r),acct?r.book:r.party+" · "+r.party_code,
      r.memo+(r.credit_amount?" · "+modeName(r)+" "+money(r.credit_amount)+"원":""),...(view.drafts?[money(tradeDirection(r)*BigInt(r.gross))]:
      acct?[r.cash>0?money(r.cash):"",r.cash<0?money(-r.cash):"",money(r.book_balance)]:
      [r.ar?money(r.ar):"",r.ap?money(r.ap):"",money(r.ar_balance),money(r.ap_balance)])];
    $("tree").querySelectorAll('[data-task="scope"]').forEach(b=>{
      b.classList.toggle("active",b.dataset.route===mode&&b.dataset.value===view.scope);
    });
    const source=ledgerScopeRows(all,db.finance.entries,view,acct);
    const grouped=voucherListRows(source,true);
    $("finLines").hidden=grouped.length===source.length;
    $("finLines").textContent=view.itemView?"전표별 보기":"상세행 보기";
    listHits.clear();
    listRows=(view.itemView?source:grouped).filter(r=>{
      if(view.from&&r.effective_on<view.from||view.to&&r.effective_on>view.to)return false;
      const values=cells(r);
      if(r.displayLines){
        values[1]+=" "+r.displayLines.map(e=>e.reference).join(" ");
        values[4]+=" "+r.displayLines.map(e=>e.memo).join(" ");
      }
      if(!matchesColumns(values,view.filters))return false;
      if(!q)return true;
      const found=matchingSlipLine(r,view.id,e=>match({entry:searchEntry(e),skuCode:skuCodes?.get(e.sku_id),search:[e.reference,voucherNumber(e),e.memo,e.slip_note,e.item_note,priorityText(e),proofText(e),e.party,e.book,
        e.target,e.party_code,e.reason,e.balju_line,e.balju_order||freight.get(e.id)?.freightOrder,e.bank_ref,e.booking_batch,voucherLabels(e),appliedPrivateName(e,false),products.get(e.sku_id)||chargeName(e),searchSpecs.get(e.sku_id)]}));
      if(found)listHits.set(r,found.id);
      return !!found;
    });
    // Retain the original ledger order and balances for workbooks, summaries and printing.
    visibleLines.clear();
    listRows.forEach((display,index)=>{
      for(const line of rowLines(display))visibleLines.set(lineKey(line.id,line.factor),index);
    });
    rows=source.filter(r=>visibleLines.has(lineKey(r.id,r.factor)));
    const sum=fn=>amountHTML(rows.reduce((s,r)=>s+BigInt(fn(r)),0n));
    const sumBy=(a,b)=>sum(r=>sign(r)*r.gross*(r.kind===a?1:r.kind===b?-1:0));
    const book=books.find(b=>b.id===view.scope);
    const filtered=q||Object.values(view.filters||{}).some(Boolean);
    let summary;
    if(view.drafts) summary="초안 "+listRows.length+"건　·　확정할 때만 장부에 반영됩니다.";
    else if(acct){
      summary=`조회 입금 <b>${sum(r=>Math.max(0,r.cash))}</b>　출금 <b>${sum(r=>Math.max(0,-r.cash))}</b>　`;
      if(!book)summary+="장부를 고르면 잔액을 확인할 수 있습니다.";
      else{
        const period=cashPeriodBalances(all,book,view.from,view.to);
        if(!period)summary+="시작일과 종료일을 확인하세요.";
        else{
          if(filtered)summary+="잔액은 검색 조건 제외　";
          summary+=`기초(${book.opening_date}) ${amountHTML(book.opening)}　`;
          if(view.from&&!period.beforeOpening){
            if(view.from>=book.opening_date)summary+=`이월 ${amountHTML(period.opening)}　`;
            summary+=`기간 증감 ${amountHTML(period.change)}　`;
          }
          summary+=`종료일 잔액 <b>${period.beforeOpening?"개설 전":amountHTML(period.closing)}</b>`;
        }
      }
    } else {
      const balances=partyPeriodBalances(all,view.scope,view.from,view.to);
      summary=`조회 순매출 <b>${sumBy("sale","sale_return")}</b>　순매입 <b>${sumBy("purchase","purchase_return")}</b>　`;
      if(!balances)summary+="시작일과 종료일을 확인하세요.";
      else{
        const {ar,ap}=balances;
        if(filtered)summary+="잔액은 검색 조건 제외　";
        if(view.from&&view.scope)summary+=`<span data-party-opening>이월 미수 ${amountHTML(ar.opening)}　미지급 ${amountHTML(ap.opening)}</span>　기간 증감 미수 ${amountHTML(ar.change)}　미지급 ${amountHTML(ap.change)}　`;
        summary+=`종료일 미수 <b>${amountHTML(ar.closing)}</b>　미지급 <b>${amountHTML(ap.closing)}</b>`;
      }
    }
    $("totals").innerHTML=summary+(rows.length!==listRows.length?"　·　상세 "+rows.length+"행":"");
    const queue=$("creditQueue");
    const pending=acct?[]:[...creditBalances].filter(([id,v])=>v.left>0&&(!view.scope||entries.get(id).party_id===view.scope));
    queue.hidden=!pending.length;
    if(pending.length){
      const options=pending.map(([id,v])=>{
        const r=entries.get(id);
        return [id,modeName(r)+" · "+r.party+" "+r.party_code+" · "+r.reference+" · "+money(v.left)+"원"+
          (v.pending?" (초안 "+money(v.pending)+"원)":"")];
      });
      queue.innerHTML='<select style="width:100%" aria-label="환불 및 차감 대기"><option value="">환불·차감 대기 '+pending.length+
        '건 · 현재 잔액 보기</option>'+opts(options)+"</select>";
      queue.firstChild.onchange=e=>{if(e.target.value)focusEntry(e.target.value);};
    }
    const headings=["일자","전표번호","구분",acct?"장부":"거래처","적요",...(view.drafts?["합계"]:
      acct?["입금","출금","장부 잔액"]:["미수 증감","미지급 증감","미수 잔액","미지급 잔액"])];
    const list=$("finList");
    const top='<table><thead><tr>'+headings.map((v,i)=>`<th class="${i>=5?"num":""}">${v}</th>`).join("")+
      '</tr>'+columnRow(headings,view.filters)+'</thead><tbody>';
    if(!rows.length){
      list.innerHTML=top+'</tbody></table><div class="empty">'+(view.from&&view.to&&view.from>view.to?"조회 기간을 확인하세요.":
        view.drafts?"확인할 초안이 없습니다.":acct&&!books.length?"장부 별칭과 기초잔액을 먼저 등록하세요.":"조회 기간과 조건에 해당하는 거래가 없습니다.")+"</div>";
    }else{
      list.innerHTML=top+listRows.map((r,i)=>`<tr data-record="${i}" tabindex="0">`+
          cells(r).map((v,j)=>`<td class="${j>=5?"num":""}"${j===2?tradeAttribute(r.kind):""}>${j>=5?amountHTML(v)||esc(v):j===4?slipMemoCell(listMemo(r),v):esc(v)}</td>`).join("")+
          "</tr>").join("")+"</tbody></table><div class='cards'>"+
        listRows.map((r,i)=>`<button data-record="${i}"><span>${internalMarks(r)}${tradeLabel(r.kind,caption(r))} · ${esc(r.party?r.party+" · "+r.party_code:r.book)}
          <small>${esc(r.effective_on)} · ${esc(voucherNumber(r))}${r.displayLines?" · "+r.displayLines.length+"행":""}${r.return_mode?" · "+modeName(r):""}</small></span><b>${amountHTML(view.drafts?tradeDirection(r)*BigInt(r.gross):acct?r.cash:r.ar||r.ap||
            (r.credit_amount?-sign(r)*r.credit_amount:r.cash??0),true)}</b></button>`).join("")+"</div>";
    }
    list.scrollTop=view.scroll;
    // Prefer a unique voucher, then a unique bank reference, over incidental memo hits.
    const exact=searchChanged===true?ledgerReferenceIndex(listRows,q):-1;
    choose(exact>=0?exact:Math.max(0,listRows.findIndex(r=>rowContains(r,view.id,view.factor))));
    $("clock").textContent="한국 시간 "+db.asOf.slice(0,16).replace("T"," ")+" 기준　·　"+listRows.length+"건";
  }

  function ledgerSnapshot(row,state=view){
    return {scope:state.scope,query:state.query,from:state.from,to:state.to,
      drafts:state.drafts,itemView:state.itemView,filters:{...state.filters},
      scroll:state===view?$("finList").scrollTop:state.scroll,id:row?.id,factor:row?.factor};
  }
  function filteredLedgerSnapshot(){
    return view.scope||view.query||view.from||view.to||view.drafts||
      Object.values(view.filters||{}).some(Boolean)?ledgerSnapshot(selected):null;
  }
  function focusEntry(id,factor=1,{fromSearch=false}={}){
    if($("finRetry"))return;
    const r=entries.get(id);
    if(!r)return;
    const previous=fromSearch?filteredLedgerSnapshot():null;
    const drafts=r.state==="draft";
    Object.assign(view,{id,drafts,factor:drafts?undefined:factor,scope:(isCash()?r.book_id:r.party_id)||"",query:"",from:"",to:"",scroll:0,filters:{}});
    start(db,mode,view);
    if(fromSearch&&selected?.id===id){
      if(previous)offerLedgerReturn(previous);
      const detail=$("finDetail");
      const target=detail.querySelector("tr.voucherCurrent[data-line-id],select[data-allocation]");
      const focus=target?.getClientRects().length?target:detail;
      if(focus===detail)detail.tabIndex=-1;
      focus.focus({preventScroll:true});
      focus.scrollIntoView({block:"nearest",inline:"nearest"});
      return;
    }
    $("finList").querySelector(matchMedia("(max-width:760px)").matches?".cards .active":"tr.selected")
      ?.scrollIntoView({block:"nearest"});
  }
  function visitEntry(r,target,selector){
    if(isCash())return navigate("ledger","entry",target.id,1);
    const previous=ledgerSnapshot(r);
    focusEntry(target.id,1);
    if(selected?.id!==target.id)return;
    offerLedgerReturn(previous,selector,voucherNumber(r));
  }
  const draftOrigins=new WeakMap();
  // A local return lookup does not refresh the underlying ledger snapshot.
  const recheckReturnSources=new WeakSet();
  function beforeDraftDecision(id,data){
    const origin=draftOrigins.get(area.querySelector("[data-ledger-return]"));
    const prior=origin?.scope===view.scope&&draftDecisionIncludes(data,id,origin?.id)?origin.previous:null;
    const filtered=view.query||view.from||view.to||Object.values(view.filters||{}).some(Boolean);
    if(data.op==="post"&&prior&&!filtered)return prior;
    const previous=filteredLedgerSnapshot();
    const index=visibleLines.get(lineKey(id,selected.factor));
    if(!previous||index==null)return previous;
    const leaving=new Set([id,...(data.manualLines||[]).map(line=>line.id)]);
    const neighbor=step=>{
      for(let i=index+step;i>=0&&i<listRows.length;i+=step){
        const line=rowLines(listRows[i]).find(r=>!leaving.has(r.id));
        if(line)return lineKey(line.id,line.factor);
      }
    };
    // Discard stays on the filtered drafts. Posting visits the posted row first.
    // Both paths keep the original search one step behind the draft list.
    if(prior)previous.earlierSearch=prior;
    return {...previous,neighbors:[neighbor(1),neighbor(-1)].filter(Boolean)};
  }
  function chooseNeighbor(neighbors){
    const next=neighbors.find(key=>visibleLines.has(key));
    if(next)choose(visibleLines.get(next));
  }
  function offerLedgerReturn(previous,selector,reference){
    const back=document.createElement("button");
    back.type="button";
    back.dataset.ledgerReturn="";
    back.textContent="이전 조회로";
    back.title="검색 조건과 선택 행 복귀"+(reference?" · "+reference:"")+" · 빈 검색창에서 Esc";
    back.onclick=()=>{
      const {neighbors=[],earlierSearch,...snapshot}=previous;
      Object.assign(view,snapshot);
      start(db,mode,view);
      if(earlierSearch)offerLedgerReturn(earlierSearch);
      // An explicitly chosen allocation can differ from the first search hit.
      const pos=visibleLines.get(lineKey(previous.id,previous.factor));
      if(pos!=null)choose(pos,previous.id);
      else chooseNeighbor(neighbors);
      const link=selector&&$("finDetail").querySelector(selector);
      (link||$("finSearch")).focus({preventScroll:true});
      (link||$("finSearch")).scrollIntoView({block:"nearest"});
    };
    $("finSearch").after(back);
    return back;
  }
  function linkedStatementSale(row){
    if(!row||row.factor!==1||row.state!=="posted"||row.reversal_id||!["sale","sale_return"].includes(row.kind))return;
    const sale=entries.get(row.kind==="sale"?row.id:row.target_id);
    if(sale?.kind==="sale"&&sale.state==="posted"&&!sale.reversal_id&&sale.party_id===row.party_id)return sale;
  }
  function manualRows(r){
    if(!r?.manual_group)return [];
    return db.finance.entries.filter(e=>e.manual_group===r.manual_group&&
      e.kind===r.kind&&e.party_id===r.party_id&&e.trade_date===r.trade_date)
      .sort((a,b)=>a.serial-b.serial);
  }
  function wholeGroup(group,state){
    return group.length>=2&&group[0].manual_count===group.length&&group.every(e=>
      e.state===state&&!e.reversal_id&&!e.balju_link&&!e.balju_line&&!e.movement_id);
  }
  function settlementRows(r){
    return r?.settlement_group?db.finance.entries.filter(e=>e.settlement_group===r.settlement_group)
      .sort((a,b)=>a.serial-b.serial):[];
  }
  const settlementName=r=>["sale","receipt"].includes(r.kind)?"수금":"지급";
  function manualSiblings(group,catalog,changes,posted){
    if(group.length<2)return "";
    const sum=state=>money(group.reduce((total,e)=>
      e.state===state&&!e.reversal_id?total+BigInt(e.gross):total,0n));
    const voucher=group[0].voucher_ref;
    const count=(changes.size?`<span data-private-flag> · 전용조건 변경 ${changes.size}건</span>`:"")+
      (posted.size?`<span data-private-flag data-posted-flag> · 확정분 전용조건 비교 ${posted.size}건</span>`:"");
    return `<details class="manualSiblings" ${voucher?"open":""}><summary>${voucher?"전표 품목":"함께 입력한 품목"} ${group.length}건 · 초안 ${amountHTML(sum("draft"),true)} · 확정 ${amountHTML(sum("posted"),true)}${count}</summary>
      <small>${voucher?"품목을 선택하면 해당 품목의 거래 내역을 확인할 수 있습니다.":"전체 처리는 모든 품목의 상태가 같을 때 가능합니다."} 취소 금액은 합계에서 제외하며 반품은 별도 전표입니다.</small>
      ${group.map(e=>{
        const product=catalog.get(e.sku_id);
        const unit=product?.unit?`<span data-line-unit> (${esc(product.unit)})</span>`:"";
        const name=product?product.code+" · "+product.name:products.get(e.sku_id);
        const stock=slipStockDetail(e,product,group,db);
        return `<button type="button" data-manual-sibling="${esc(e.id)}" ${e.id===selected.id?"disabled":""}>
        <span>${esc(voucherNumber(e))} · ${esc(name)}${unit}<br>${money(e.quantity)} × ${amountHTML(e.price,true)} + 세액 ${amountHTML(e.tax,true)}
          ${stock?`<small data-slip-row-detail data-internal-note>${esc(stock)}</small>`:""}
          ${changes.has(e.id)?'<strong data-private-flag> · 전용조건 변경</strong>':""}
          ${posted.has(e.id)?'<strong data-private-flag data-posted-flag> · '+esc(posted.get(e.id).label)+'</strong>':""}
          ${e.memo?`<br><span data-item-memo>품목 적요 · ${esc(e.memo)}</span>`:""}</span>
        <b>${e.reversal_id?"취소":e.state==="draft"?"초안":"확정"} ${amountHTML(e.gross,true)}</b>
      </button>`;
      }).join("")}</details>`;
  }
  function choose(index,explicitId){
    const display=listRows[index],members=rowLines(display);
    selected=members.find(e=>e.id===(explicitId||listHits.get(display)||view.id))||members[0];
    const out=$("finDetail");
    out.hidden=!selected;
    if(!selected){out.replaceChildren();return;}
    view.id=selected.id;view.factor=selected.factor;
    area.querySelectorAll("[data-record]").forEach(el=>el.classList.toggle(el.tagName==="TR"?"selected":"active",Number(el.dataset.record)===index));
    const r=selected;
    const product=db.finance.products.find(p=>p.id===r.sku_id);
    const originalTrade=entries.get(r.target_id);
    const review=settlementPlanReview(r,originalTrade);
    const priorPrice=previousPrice(r);
    const lines=[
      ["통장 거래번호",r.bank_ref],
      ["입력 시 결제 예정",planLabel(r)],
      ["결제방법",paymentNames[r.payment_method]||(["receipt","payment"].includes(r.kind)?"미기록":"")],
      ["원전표 결제 예정",review&&planLabel(originalTrade)],
      ["결제 예정 대조",review],
      ["일괄 수금",r.receipt_group&&db.finance.entries.filter(e=>e.receipt_group===r.receipt_group)
        .map(e=>e.target+" "+money(e.gross)+"원").join(" · ")],
      [r.kind==="sale"?"출고 물류행":"회수 물류행",journalMovementLine(r,movementById)],
      ["발주모아",r.balju_line&&r.balju_order+" · "+r.balju_line],
      ["일괄 기장",r.booking_batch?.slice(0,12)],["원본 출고일",r.source_shipped],
      ["별도 거래 사유",r.separate_reason],
      ["연결 전표",r.balju_link&&db.finance.entries.filter(e=>e.balju_link===r.balju_link).map(e=>e.reference).join(", ")],
      ["품목",products.get(r.sku_id)],
      [view.drafts?"확정 시 재고":"재고",!r.book_id&&movement(r,r.factor===-1)],
      ["이전 단가",r.sku_id&&trades.includes(r.kind)],
      ["전용품목",r.private_basis&&!appliedPrivateName(r)&&"초안 작성 시 전용 수량·단가 적용"],
      ["거래일",r.trade_date],["적요",r.memo],["거래범주",voucherLabels(r)],["거래처",r.party&&r.party+" · "+r.party_code],["장부",r.book],
      ["선택 행 반영",!view.drafts&&(isCash()?cashRowEffect(r):partyRowEffect(r))],
      ["원전표",r.target],["입력자","#"+r.author],["확정자",r.reviewer&&"#"+r.reviewer],
      [r.kind.endsWith("_return")||r.factor===-1?"원금액 계산":"공급가 계산",!r.book_id&&!r.credit_source_id&&money(r.quantity)+" × "+money(r.price)+"원 + 세액 "+money(r.tax)+"원"],
      ["반품 처리",r.return_mode&&modeName(r)+" "+money(r.credit_amount)+"원"],
      ["반품 전표",entries.get(r.credit_source_id)?.reference],
      ["현재 미결",r.remaining!=null&&money(r.remaining)+"원"],["취소",r.reversed_on&&r.reversed_on+" · "+r.reason]
    ];
    const balance=creditBalances.get(r.id);
    if(balance)lines.push(["미처리",money(balance.left)+"원 · 초안 "+money(balance.pending)+"원 · 추가 처리 가능 "+money(balance.left-balance.pending)+"원"]);
    const group=manualRows(r);
    const voucher=voucherDetails(group,r);
    const proposed=r.due_plan||(voucher&&group[0]?.due_plan);
    if(proposed){
      const allocation=voucher&&voucher.gross===BigInt(proposed.amount)?
        "전표 전체 "+money(proposed.amount)+"원 · 선택 품목 배정 "+money(r.gross)+"원":
        money(proposed.amount)+"원"+unplannedAmount(r,proposed);
      lines.push([settlementName(r)+" 예정 · 미등록",proposed.planned+" · "+allocation]);
    }
    const settlement=settlementRows(r);
    if(settlement.length){
      lines.unshift(["배정 원전표 창고·수량",sourceStock(originalTrade,r)]);
      lines.unshift(["전표 전체 "+settlementName(r)+(r.factor===-1?" 취소":""),allocationBreakdown(settlement,r)]);
    }
    if(voucher){
      lines.unshift(["선택 품목",[r.voucher_line+"번",product?.code,money(r.gross)+"원"].filter(Boolean).join(" · ")]);
      if(r.remaining!=null)lines.unshift(["전표 미결 합계",money(voucher.remaining)+"원"]);
    }
    let actions="";
    if(manualPrintRows(all,r).length){
      if(voucher)actions+=btn("printVoucherLine","선택 품목 출력");
      actions+=btn("manualPrint",voucher?"전표 전체 출력":"함께 입력한 품목 출력");
      if(canWrite()&&r.kind==="sale")actions+=btn("manualStatement",voucher?"전표 전체 명세서":"함께 입력한 매출 명세서");
    }
    if(canWrite()){
      if(wholeGroup(group,view.drafts?"draft":"posted")){
        const count=voucher?"전표 ":group.length+"건 전체 ";
        if(view.drafts)actions+=btn("manualDiscard",count+"폐기");
        if(canMove()||!group.some(e=>e.manual_stock_id))
          actions+=view.drafts?btn("manualPost",count+"확정",true):btn("manualReverse",count+"취소");
      }
      if(view.drafts){
        if(settlement.length)actions+=btn("discard","전체 초안 폐기")+btn("post","전체 "+settlementName(r)+" 확정",true);
        else if(!r.voucher_ref)actions+=btn("discard",group.length>1?"선택 초안 폐기":"초안 폐기")+
          btn("post",group.length>1?"선택 전표 확정":"장부 확정",!wholeGroup(group,"draft"));
      }else if(!r.reversal_id){
        if(r.balju_link)actions+=btn("unlink_balju","발주모아 연결 해제");
        else if(settlement.length)actions+=btn("reverse","전체 "+settlementName(r)+" 취소");
        else if(!r.voucher_ref)actions+=btn("reverse",group.length>1?"선택 전표 취소":"전표 취소");
        const prefix=voucher?"선택 품목 ":"";
        if(copyableSlip(r,isCash()))actions=btn("copySlip",voucher?"선택 품목 복사":"전표 복사")+btn("favorite",prefix+"즐겨찾기 등록")+actions;
        if(eligible(r))actions+=btn("credit",prefix+"반품 감액");
        const full=plannedTrade(r)||voucher&&voucher.remaining>0n&&wholeGroup(group,"posted");
        if(full)actions+=btn("voucherSettle","전표 전체 "+settlementName(r),true);
        if(r.remaining>0)actions+=btn("settle",prefix+settlementName(r)+" 등록",!full);
        if(balance&&balance.left>balance.pending)actions+=btn("useCredit",modeName(r)+" 등록",true);
      }
    }
    const dispatch=dispatchEvidence(r,db.finance.entries);
    const links=linkedTradeRows(r,db.finance.entries);
    const plan=db.finance.plans?.find(p=>p.entry_id===r.id);
    if(!isCash()&&(r.remaining>0||plan)){
      actions=btn("plan",r.remaining>0&&canWrite()?(r.kind==="sale"?"수금 약속":"지급 예정"):"일정 이력")+actions;
      if(plan?.amount&&r.remaining>0){
        const draft=links.reduce((n,e)=>e.state==="draft"?n+BigInt(e.gross-e.credit_amount):n,0n);
        lines.push(["등록 일정",originalSchedule(r,plan,draft).schedule]);
      }
    }
    if(r.kind==="sale"&&r.state==="posted"&&!r.reversal_id)actions=btn("statement",voucher?"선택 품목 명세서":"거래명세서 보기")+actions;
    if(r.kind==="sale_return"&&linkedStatementSale(r)){
      if(canWrite()&&statementVoucherRows(all,r).length)
        actions=btn("manualStatement","원매출 전표 전체 명세서 (매출일 기준)")+actions;
      actions=btn("originalStatement","원매출 명세서 보기")+actions;
    }
    if(r.reversal_id&&db.finance.revisions.some(v=>v.sale_id===r.id))actions+=btn("statement","보관 이력 보기");
    const register=!isCash()&&privateSlipAction(db,r,api,refresh);
    if(register)actions+='<button type="button" data-private-slip aria-haspopup="dialog">전용품목 등록</button>';
    const otherBook=navigate&&r.party_id&&r.book_id&&(isCash()?"ledger":"cash");
    const target=navigate&&tradeTarget(r,entries,all);
    const origin=navigate&&returnSource(r,entries,all);
    if(origin)actions+='<button type="button" data-return-source>'+esc(origin.label)+'</button>';
    if(target)actions+='<button type="button" data-trade-target>'+esc(target.label)+'</button>';
    if(otherBook)actions+='<button type="button" data-other-book>'+(isCash()?"거래처원장":"입출금 장부")+'</button>';
    if(r.memo?.length>=18)actions+=btn("viewMemo","적요 보기");
    const combinedMemo=display.displayLines&&!display.settlement_group&&listMemo(display);
    if(combinedMemo?.memo?.length>=18)
      actions+='<button type="button" data-voucher-memo aria-haspopup="dialog">전체 품목 적요</button>';
    actions+=btn("history","전표 이력");
    const historySide=!isCash()&&product&&ledgerHistorySide(r);
    if(historySide&&navigate&&db.permissions.includes("erp_view")&&db.stock.some(row=>row.code===product.code))
      actions+='<button type="button" data-ledger-product>품목대장 열기</button>';
    if(historySide&&db.parties.some(p=>p.id===r.party_id))
      actions+='<button type="button" data-ledger-history aria-haspopup="dialog" aria-keyshortcuts="F8">품목 거래내역 (F8)</button>';
    const catalog=voucher||group.length>1?new Map(db.finance.products.map(p=>[p.id,p])):null;
    // A split batch can contain both drafts and posted entries. Only drafts
    // need a pre-posting warning. Posted comparisons are informational.
    const changes=new Map(),posted=new Map();
    for(const line of group.length?group:[r]){
      const notice=privateDraftNotice(line,db.finance.privateItems);
      if(notice)changes.set(line.id,notice);
      if(group.length>1){
        const comparison=postedPrivateComparison(line,db.finance.privateItems);
        if(comparison)posted.set(line.id,comparison);
      }
    }
    const privateNotice=changes.get(r.id);
    const postedNotice=group.length>1?posted.get(r.id)?.notice:postedPrivateNotice(r,db.finance.privateItems);
    const total=tradeDirection(r)*(voucher?voucher.gross:settlement.length?BigInt(settlementTotal(settlement)):BigInt(r.gross));
    function lineValue(title,value){
      if(title==="이전 단가")return previousPriceHTML(priorPrice,r.price);
      return ["선택 행 반영","공급가 계산","원금액 계산","반품 처리","현재 미결","미처리"].includes(title)?
        highlightWon(esc(value)):esc(value);
    }
    out.innerHTML=`<table class="lineItems">${slipLineTable(r,product,voucher,catalog,{cashBook:isCash(),detailDb:voucher?db:null,charge:chargeName(r)})}</table>
      <div class="summary"><strong>${esc(r.voucher_ref||r.reference)}　${tradeLabel(r.kind,caption(r))}　${view.drafts?"초안":r.reversal_id?"취소 이력":"확정"}</strong>
      <span data-slip-display></span>
      <b data-amount="${amountTone(total)}">${voucher?"전표 합계 ":settlement.length?"결제 합계 ":""}${money(total)}원</b></div>
      ${manualSiblings(group,catalog,changes,posted)}
      ${privateNotice?'<p class="baljuWarning" data-private-change>'+esc(privateNotice)+'</p>':""}
      ${postedNotice?'<p class="priceNote" data-posted-private>'+esc(postedNotice)+'</p>':""}
      ${returnProgress(r,returned.get(r.id),product?.unit)}
      ${settlement.length>1?`<label class="allocationPick">품목별 결제
        <select data-allocation>${opts(settlement.map(e=>[e.id,allocationLabel(e,entries,products,r.factor)]),r.id)}</select></label>`:""}
      <div class="finlines">${lines.filter(([,v])=>v).map(([k,v])=>`<span>${k}　<strong>${lineValue(k,v)}</strong></span>`).join("")}</div>
      ${itemNoteSummary(r)}
      ${slipNoteSummary(r)}
      ${dispatchHTML(dispatch,true)}${bookingAdjustment(r)}
      ${returnSourceLabel(originalTrade,r)?dispatchReturnHTML(originalTrade,db.finance.entries):""}
      ${links.length?`<div class="finlines linkedTrades"><strong>연결 내역</strong>
        ${links.map((e,i)=>`<button type="button" data-linked-history="${i}" aria-haspopup="dialog">
          ${e.reversal_id?"취소":e.state==="draft"?"초안":"확정"} · ${esc(e.trade_date)} · ${esc(e.reference)} · ${tradeLabel(e.kind,kinds[e.kind])} ${amountHTML(e.gross,true)} · 이력
        </button>`).join("")}</div>`:""}
      <div class="buttons">${actions}</div>`;
    if(register)out.querySelector("[data-private-slip]").onclick=register;
    const historyButton=out.querySelector("[data-ledger-history]");
    const productButton=out.querySelector("[data-ledger-product]");
    if(productButton)productButton.onclick=()=>navigate("products","ledgerProduct",r.sku_id,1,ledgerProductStock(r,db));
    if(historyButton)historyButton.onclick=()=>showVoucherHistory(db,r.party_id,historySide,product,{fromLedger:true});
    if(otherBook)out.querySelector("[data-other-book]").onclick=()=>navigate(otherBook,"entry",r.id,r.factor);
    if(target)out.querySelector("[data-trade-target]").onclick=()=>visitEntry(r,target,"[data-trade-target]");
    if(origin)out.querySelector("[data-return-source]").onclick=()=>visitEntry(r,origin,"[data-return-source]");
    const memoButton=out.querySelector("[data-voucher-memo]");
    if(memoButton)memoButton.onclick=()=>showSlipMemo(combinedMemo);
    for(const button of out.querySelectorAll("[data-dispatch-link]")){
      const i=Number(button.dataset.dispatchLink);
      button.onclick=()=>visitEntry(r,dispatch.links[i],'[data-dispatch-link="'+i+'"]');
    }
    for(const button of out.querySelectorAll("[data-linked-history]")){
      const link=links[Number(button.dataset.linkedHistory)];
      button.onclick=()=>showEntryHistory(db,api,link.id);
    }
    // Keep the current filters for both a grouped voucher and its visible detail rows.
    // Match the activity direction too, since a reversal shares the original entry ID.
    const visibleIndex=id=>visibleLines.get(lineKey(id,r.factor))??-1;
    const selectLine=id=>{
      const target=visibleIndex(id);
      if(target<0)return focusEntry(id,r.factor);
      choose(target,id);
      if(target!==index)$("finList").querySelector(matchMedia("(max-width:760px)").matches?".cards .active":"tr.selected")
        ?.scrollIntoView({block:"nearest"});
    };
    for(const button of out.querySelectorAll("[data-manual-sibling]")){
      if(!button.disabled&&visibleIndex(button.dataset.manualSibling)<0){
        const hint=document.createElement("small");
        hint.textContent="조회 범위 밖 · 선택 시 조회 조건 초기화";
        button.append(hint);
      }
      button.onclick=()=>{
        const id=button.dataset.manualSibling;
        selectLine(id);
        const current=out.querySelector("[data-manual-sibling]:disabled");
        if(current?.dataset.manualSibling===id){
          current.closest("details").open=true;
          current.scrollIntoView({block:"nearest"});
        }
      };
    }
    const allocation=out.querySelector("[data-allocation]");
    if(allocation)for(const option of allocation.options){
      if(visibleIndex(option.value)<0)option.textContent+=" · 조회 범위 밖 · 선택 시 조회 조건 초기화";
    }
    if(allocation)allocation.onchange=()=>{
      selectLine(allocation.value);
      $("finDetail").querySelector("[data-allocation]")?.focus({preventScroll:true});
    };
    bindSlipDisplay(out,db.actor,r,product,voucher,selectLine,catalog);
    // Arrow keys move focus between voucher lines without selecting a new line.
    // History follows that focus and must leave the selected line untouched.
    if(voucher&&!isCash()&&db.parties.some(p=>p.id===r.party_id)){
      const byId=new Map(voucher.lines.map(line=>[line.id,line]));
      for(const row of out.querySelectorAll("tr[data-line-id]")){
        const line=byId.get(row.dataset.lineId);
        const side=ledgerHistorySide(line);
        const item=side&&catalog.get(line.sku_id);
        if(!item||line.party_id!==r.party_id)continue;
        row.setAttribute("aria-keyshortcuts","F8");
        row.title="F8 · 이 품목 거래내역 조회";
        row.addEventListener("keydown",e=>{
          if(e.target!==row||e.key!=="F8"||!plainEntryKey(e))return;
          e.preventDefault();
          showVoucherHistory(db,line.party_id,side,item,{fromLedger:true});
        });
      }
    }
  }
  function openComparison(){
    $("closingOpen").hidden=!db.permissions.includes("erp_view");
    $("closingOpen").onclick=()=>openClosing(db,api);
    const dialog=$("compareDialog"),form=$("compareForm"),out=$("comparison");
    const controls=form.elements, today=kstDate();
    const snapshot=all, parties=db.parties, codes=new Map(db.finance.products.map(p=>[p.id,p.code]));
    controls.to.value=view.to||today;
    controls.from.value=view.from||controls.to.value.slice(0,8)+"01";
    controls.to.max=controls.from.max=today;
    controls.side.value=parties.find(p=>p.id===view.scope)?.trade_side||
      (selected?.kind.startsWith("purchase")||selected?.kind==="payment"?"purchase":"sale");
    controls.side.onchange=()=>{
      controls.party.innerHTML='<option value="">선택</option>'+opts(partners(controls.side.value),view.scope);
    };
    controls.side.onchange();
    $("columnOrder").textContent=columns.join("　");
    $("compareTime").textContent="한국 시간 "+db.asOf.slice(0,16).replace("T"," ")+" 기준 · 기간 내 확정 거래 전체 · 입력 자료는 저장하지 않습니다.";
    form.oninput=()=>{out.textContent="";};
    form.onsubmit=e=>{
      e.preventDefault();
      const values=Object.fromEntries(new FormData(form));
      values.party=parties.find(p=>p.id===values.party);
      try{
        const result=compare(values,snapshot,codes);
        out.className=result.ok?"match":"";
        out.textContent=renderComparison(result);
      }catch(err){out.className="";out.textContent=err.message;}
      out.scrollIntoView({block:"nearest"});
    };
    $("compareClose").onclick=()=>dialog.close();
    dialog.onclose=()=>{form.reset();out.textContent="";form.onsubmit=null;};
    dialog.showModal();
  }
  function printLedger(){
    if(view.drafts||!rows.length){
      $("notice").classList.remove("success");
      $("notice").textContent="확정 내역에서 인쇄할 거래를 조회하세요.";
      return;
    }
    const preview=document.createElement("dialog");
    preview.id="tradePreview";
    preview.className="ioReport ledgerSummary";
    preview.setAttribute("aria-label","거래처원장 인쇄 미리보기");
    preview.innerHTML='<div class="buttons"><label>인쇄 양식<select aria-label="인쇄 양식">'+
      opts([["detail","자세히"],["simple","간단히"],["day","일계"],["month","월계"],["running","누계"],
        ["type","거래구분 합계"],["item","품목별 거래집계"],["periodItems","기간별 거래품목"]],"detail")+
      '</select></label><label>적요 표시<select name="memoMode"><option value="fallback">품목이 없을 때만</option>'+
      '<option value="both">품목과 적요 한 줄</option><option value="lines">품목과 적요 줄바꿈</option>'+
      '<option value="hide">적요 제외</option></select></label>'+
      '<label>증빙자료<select name="ledgerProof"><option value="">전체</option>'+
      '<option value="exclude">증빙없음 표시 제외</option><option value="marked">증빙없음 표시만</option></select></label>'+
      '<label>인쇄 방향<select name="ledgerOrientation"><option value="portrait">세로인쇄</option><option value="landscape">가로인쇄</option></select></label>'+
      '<div><button>닫기</button><button class="primary">인쇄</button></div></div><section></section>';
    document.body.append(preview);
    const pick=preview.querySelector("select"),body=preview.querySelector("section");
    const current=[...rows].reverse();
    const title=db.parties.find(p=>p.id===view.scope);
    const memoMode=preview.querySelector('[name="memoMode"]');
    const orientation=preview.querySelector("[name=ledgerOrientation]");
    const proofFilter=preview.querySelector("[name=ledgerProof]");
    proofFilter.onchange=draw;
    orientation.onchange=()=>preview.classList.toggle("landscape",orientation.value==="landscape");
    const singleParty=title&&current.every(r=>r.party_id===title.id);
    const searched=view.query.trim()||Object.values(view.filters||{}).some(Boolean);
    const period=singleParty&&printablePartyPeriod(all,view,current);
    const balanceLabel=document.createElement("label");
    balanceLabel.innerHTML='기간 잔액<select name="periodBalance"><option value="">표시 안 함</option><option value="show">이월·종료 잔액 표시</option></select>';
    const balanceChoice=balanceLabel.querySelector("select");
    balanceChoice.onchange=draw;
    const telLabel=document.createElement("label");
    telLabel.innerHTML='연락처 인쇄<select name="printBookTel"><option value="">표시 안 함</option><option value="yes">전화·팩스번호 출력</option></select>';
    const printBookTel=telLabel.querySelector("select");
    let contacts=new Map(),targets=new Map(),pending=false,failed=false,serial=0;
    function setTargets(next){
      if(next.size===targets.size&&[...next].every(([id,code])=>targets.get(id)===code))return;
      targets=next;
      serial++;
      contacts.clear();
      pending=failed=false;
      printBookTel.value="";
      if(!targets.size)telLabel.remove();
      else if(!telLabel.isConnected)memoMode.closest("label").after(telLabel);
    }
    function phoneLine(id){
      return contacts.has(id)?"<p>"+esc(contacts.get(id))+"</p>":"";
    }
    printBookTel.onchange=async()=>{
      const turn=++serial;
      const active=()=>turn===serial&&preview.open;
      contacts.clear();
      failed=false;
      pending=!!printBookTel.value;
      draw();
      if(!pending)return;
      try{
        const result=await ledgerPrintPhones(targets,db.actor,api,active);
        if(!active())return;
        contacts=result;
      }catch{
        if(!active())return;
        failed=true;
      }
      pending=false;
      draw();
    };
    const controls=preview.querySelector(".buttons");
    const close=controls.querySelector("button");
    close.insertAdjacentHTML("afterend",'<button type="button" data-xlsx>엑셀 저장</button>');
    const sums=document.createElement("fieldset");
    sums.className="ledgerSums";
    sums.innerHTML='<legend>원장 합계 표시</legend>'+
      '<label><input type="checkbox" name="daily">일계</label>'+
      '<label><input type="checkbox" name="monthly">월계</label>'+
      '<label><input type="checkbox" name="running">누계</label>'+
      '<label><input type="checkbox" name="typeTotals">거래 구분 합계</label>';
    const typeHeaders=["거래구분","전표 수 (취소 별도)","전표액 (취소 차감)","미수 증감","미지급 증감"];
    const typeLines=part=>ledgerTypeTotals(part).map(({kind,values})=>reportRow(values,typeHeaders,kind));
    const countText=part=>"전표 "+money(ledgerVoucherCount(part))+"건 · 상세 "+money(part.length)+"행";
    function typeTable(part){
      if(sums.hidden||!sums.querySelector("[name=typeTotals]").checked||!part.length)return "";
      return `<div class="ledgerTypes"><h3>거래 구분 합계</h3><table>
        <thead><tr>${typeHeaders.map(t=>"<th>"+esc(t)+"</th>").join("")}</tr></thead>
        <tbody>${typeLines(part).join("")}</tbody>
        </table></div>`;
    }
    sums.onchange=draw;
    controls.insertBefore(sums,close.parentElement);
    const download=controls.querySelector("[data-xlsx]");
    const periodStatements=canWrite()&&(!title||singleParty&&title.trade_side!=="purchase")?document.createElement("button"):null;
    const focused=selected,original=linkedStatementSale(focused);
    const voucherButton=original&&canWrite()&&statementVoucherRows(all,focused).length?
      document.createElement("button"):null;
    const currentStatement=original?document.createElement("button"):null;
    if(currentStatement){
      currentStatement.type="button";
      currentStatement.textContent="해당 거래명세표";
      currentStatement.title=original.reference;
      currentStatement.onclick=()=>{preview.close();statement(db,original,api,refresh);};
      controls.append(currentStatement);
    }
    if(voucherButton){
      voucherButton.type="button";
      voucherButton.textContent=focused.kind==="sale_return"?"원매출 전표 전체 명세서 (매출일 기준)":"전표 전체 명세서";
      voucherButton.onclick=()=>{
        const lines=statementVoucherRows(all,focused);
        if(!canWrite()||!lines.length)return;
        preview.close();
        journalStatements(db,lines,api);
      };
      controls.append(voucherButton);
    }
    const combinedPeriod=periodStatements?.cloneNode();
    if(periodStatements){
      periodStatements.type="button";
      periodStatements.dataset.ledgerStatements="";
      combinedPeriod.type="button";
      combinedPeriod.textContent="기간 내 거래명세표 하나로";
      combinedPeriod.setAttribute("aria-haspopup","dialog");
    }
    const progress=document.createElement("small");
    progress.setAttribute("role","status");
    const categories=reportCategoryFilter(controls,current,draw);
    const parties=title?null:ledgerPartyPicker(controls,current,draw);
    controls.append(progress);
    function draw(){
      const mode=pick.value,item=mode==="item",detail=mode==="detail",simple=mode==="simple";
      const periodItems=mode==="periodItems";
      sums.hidden=!detail&&!simple;
      preview.classList.toggle("ledgerAggregate",sums.hidden&&!periodItems);
      memoMode.disabled=!detail&&!periodItems;
      preview.classList.toggle("wrapMemo",!memoMode.disabled&&memoMode.value==="lines");
      const {filtered:categorized,condition:categoryNote}=categories();
      const proof=proofFilter.value;
      const matches=proof?categorized.filter(r=>(r.no_proof===true)===(proof==="marked")):categorized;
      const condition=(searched?" · 검색 조건 적용 · 조회분만 집계":"")+categoryNote+(proof?" · "+esc(proofFilter.selectedOptions[0].text):"");
      if(!period||proof||categoryNote||!(detail||simple)){
        balanceChoice.value="";
        balanceLabel.remove();
      }else if(!balanceLabel.isConnected)proofFilter.closest("label").after(balanceLabel);
      const balanceNote=balanceChoice.value&&period?
        `<p data-period-balance>이월 미수 ${amountHTML(period.ar.opening,true)}　미지급 ${amountHTML(period.ap.opening,true)}　·　종료일 미수 ${amountHTML(period.ar.closing,true)}　미지급 ${amountHTML(period.ap.closing,true)}</p>`:"";
      const split=parties?.split(detail||simple);
      const groups=split?partyLedgerGroups(matches,parties.selected):null;
      const printable=singleParty?[[title.id,title.code]]:simple&&split?
        groups.map(([first])=>[first.party_id,first.party_code]):[];
      setTargets(new Map(printable));
      const filtered=split?groups.flat():parties?matches.filter(r=>parties.selected.has(r.party_id)):matches;
      const itemReport=item?"summary":periodItems?"lines":null;
      const data=itemReport?filtered.filter(r=>["sale","sale_return","purchase","purchase_return"].includes(r.kind)
        &&(!item||products.has(r.sku_id))):filtered;
      if(currentStatement)currentStatement.disabled=!data.includes(focused)||pending;
      if(voucherButton)voucherButton.disabled=currentStatement.disabled;
      if(periodStatements){
        // A category may leave just one seller visible even when several remain checked.
        const scope=title?.id||(parties?.selected.size===1?[...parties.selected][0]:null);
        const seller=scope&&db.parties.find(p=>p.id===scope&&p.trade_side!=="purchase");
        const sales=seller?data.filter(r=>r.kind==="sale"&&r.factor===1&&r.party_id===scope&&!entries.get(r.id)?.reversal_id):[];
        if(!seller){
          periodStatements.remove();
          combinedPeriod.remove();
        }else if(!periodStatements.parentElement){
          controls.insertBefore(periodStatements,progress);
          controls.insertBefore(combinedPeriod,progress);
        }
        // The period wizard re-queries the entire date range without the proof filter.
        combinedPeriod.disabled=pending||!!proof;
        combinedPeriod.title=proof?"기간 전체 발행은 증빙자료를 전체로 바꾼 후 이용하세요.":"";
        combinedPeriod.onclick=()=>{
          if(!canWrite()||!seller||pending||proof)return;
          preview.close();
          showTradePeriod(db,{from:view.from||current[0].effective_on,to:view.to||current.at(-1).effective_on},seller,api);
        };
        periodStatements.textContent="조회 매출 명세서 "+sales.length+"건";
        periodStatements.disabled=!sales.length||pending;
        periodStatements.onclick=()=>{
          if(!canWrite()||!seller||pending||!sales.length)return;
          const selected=journalStatementRows(db.finance,sales);
          if(!selected.length||selected.some(r=>r.sale.party_id!==scope)){
            progress.textContent="조회한 매출과 거래처를 다시 확인하세요.";
            return;
          }
          preview.close();
          statementRegister(db,{...view,scope},api,refresh,selected);
        };
      }
      download.disabled=pending||!data.length||data.length>300||!(detail||simple||itemReport);
      progress.textContent=!(detail||simple||itemReport)?"엑셀은 자세히·간단히·품목별 거래집계·기간별 거래품목에서 저장할 수 있습니다.":
        data.length>300?"엑셀은 상세 300행까지 지원합니다. 조회 기간이나 범주를 좁혀 주세요.":
        "엑셀은 소계와 거래 구분 합계를 제외하고 상세 300행까지 저장합니다.";
      if(pending)progress.textContent="거래처 연락처 조회 중…";
      else if(failed)progress.textContent="연락처 조회 실패 · 표시 안 함을 선택하거나 다시 조회하세요.";
      else if(printBookTel.value)progress.textContent+=contacts.size?
        ` · 연락처는 인쇄에만 포함됩니다. (${contacts.size}/${targets.size}곳)`:" · 등록된 전화·팩스번호가 없습니다.";
      if(balanceNote&&!pending&&!failed)progress.textContent+=" · 기간 잔액은 인쇄에만 포함됩니다.";
      download.onclick=async()=>{
        const enabled=[...controls.querySelectorAll("select:enabled,button:enabled,input:enabled")];
        for(const el of enabled)el.disabled=true;
        progress.textContent="엑셀 준비 중";
        try{
          // Spreadsheets already keep the item and memo in separate columns.
          await downloadSheet({op:"ledger_xlsx",actor:db.actor,detail:detail||!!itemReport,itemReport,
            memoMode:memoMode.value==="lines"?"both":memoMode.value,
            rows:data.map(r=>[r.id,r.factor])});
          progress.textContent=item?"엑셀 "+lines.length+"품목 · "+countText(data):"엑셀 "+countText(data)+" · 누계 제외";
          if(itemReport)progress.textContent+=" · 순매입·순매출 시트 포함";
          if(item)progress.textContent+=" · 거래처별 검산 포함";
        }catch(err){progress.textContent=err.message;}
        finally{for(const el of enabled)el.disabled=false;}
      };
      preview.querySelector(".primary").disabled=!data.length||pending||failed;
      const totals=data.reduce((t,r)=>[t[0]+BigInt(r.ar),t[1]+BigInt(r.ap)],[0n,0n]);
      let columns,lines=[];
      const row=(values,kind)=>reportRow(values,columns,kind);
      if(periodItems){
        columns=["일자","거래처 · 코드","전표번호","구분",memoMode.value==="hide"?"품목":"품목 · 적요","순수량","단가","공급가액","세액","합계"];
        lines=data.map(r=>{
          const direction=tradeDirection(r);
          const product=products.get(r.sku_id);
          return row([r.effective_on,r.party+" · "+r.party_code,printedVoucherNumber(r),caption(r),
            ledgerDescription(memoMode.value,product,r.memo,"코드 미지정"),
            money(direction*BigInt(r.quantity)),money(r.price),money(direction*BigInt(r.gross-r.tax)),
            money(direction*BigInt(r.tax)),money(direction*BigInt(r.gross))],r.kind);
        });
      }else if(detail||simple){
        const description=r=>ledgerDescription(memoMode.value,products.get(r.sku_id),r.memo);
        columns=["일자","거래처 · 코드","전표번호","구분",...(detail?[memoMode.value==="hide"?"품목":"품목 · 적요","수량","단가","세액"]:[]),"전표액","미수 증감","미지급 증감"];
        function detailLines(part){
          const result=part.map(r=>row([r.effective_on,r.party+" · "+r.party_code,printedVoucherNumber(r),caption(r),
            ...(detail?[description(r),r.book_id||r.credit_source_id?"":money(r.quantity*sign(r)),
              r.book_id||r.credit_source_id?"":money(r.price),r.book_id||r.credit_source_id?"":money(r.tax*sign(r))]:[]),
            money(sign(r)*r.gross),money(r.ar),money(r.ap)],r.kind));
          const subtotals=ledgerSubtotals(part,Object.fromEntries([...sums.querySelectorAll("input")].map(c=>[c.name,c.checked])));
          for(const [i,parts] of subtotals){
            result[i]+=parts.map(([label,ar,ap])=>
              `<tr class="ledgerSubtotal"><td colspan="${columns.length-2}">${esc(label)}</td>`+
              `<td data-label="미수 증감">${amountHTML(ar)}</td><td data-label="미지급 증감">${amountHTML(ap)}</td></tr>`).join("");
          }
          return result;
        }
        if(split){
          body.innerHTML=groups.map(part=>{
            const first=part[0];
            const [ar,ap]=part.reduce(([a,b],r)=>[a+BigInt(r.ar),b+BigInt(r.ap)],[0n,0n]);
            return `<div class="ledgerPage"><h2>거래처원장 · ${esc(first.party)} · ${esc(first.party_code)}</h2>
              ${phoneLine(first.party_id)}
              <p>${esc(view.from||current[0].effective_on)} ~ ${esc(view.to||current.at(-1).effective_on)}　조회 결과 ${countText(part)} · 원${condition}</p>
              <div><table><thead><tr>${columns.map(c=>"<th>"+esc(c)+"</th>").join("")}</tr></thead>
              <tbody>${detailLines(part).join("")}</tbody></table></div>
              <p><b>누계　미수 증감 ${amountHTML(ar,true)}　미지급 증감 ${amountHTML(ap,true)}</b></p>${typeTable(part)}</div>`;
          }).join("")||"<p>선택한 거래처에 해당하는 내역이 없습니다.</p>";
          return;
        }
        lines=detailLines(data);
      }else if(mode==="type"||mode==="running"){
        columns=mode==="type"?typeHeaders:
          ["일자","누적 미수 증감","누적 미지급 증감"];
        lines=mode==="type"?typeLines(data):ledgerRollup(data,mode).map(values=>row(values));
      }else{
        columns=[item?"품목":mode==="day"?"일자":"월",...(item?["순매입 수량","순매출 수량"]:[]),"미수 증감","미지급 증감"];
        const groups=new Map();
        for(const r of data){
          const key=item?products.get(r.sku_id):r.effective_on.slice(0,mode==="month"?7:10);
          if(!groups.has(key))groups.set(key,[0n,0n,0n,0n]);
          const t=groups.get(key);
          if(item)t[r.kind.startsWith("sale")?1:0]+=tradeDirection(r)*BigInt(r.quantity);
          t[2]+=BigInt(r.ar);t[3]+=BigInt(r.ap);
        }
        lines=Array.from(groups,([key,t])=>row([key,...t.slice(item?0:2).map(money)]));
      }
      const amounts=itemReport?Object.entries(ledgerItemAmounts(data)).filter(([,t])=>t.count).map(([side,t])=>
        `<p data-net-trade="${side}">${side==="sale"?"순매출":"순매입"} · 공급가액 ${amountHTML(t.net,true)} · 세액 ${amountHTML(t.tax,true)} · 합계 ${amountHTML(t.gross,true)}</p>`
      ).join(""):"";
      const partyAmounts=item?partyLedgerGroups(data,new Set(data.map(r=>r.party_id))).map(group=>{
        const first=group[0];
        return Object.entries(ledgerItemAmounts(group)).filter(([,t])=>t.count).map(([side,t])=>
          `<p data-party-amount="${esc(first.party_code)}">${esc(first.party)} · ${esc(first.party_code)} · ${side==="sale"?"순매출":"순매입"} ${t.count}행 · 공급가액 ${amountHTML(t.net,true)} · 세액 ${amountHTML(t.tax,true)} · 합계 ${amountHTML(t.gross,true)}</p>`
        ).join("");
      }).join(""):"";
      body.innerHTML="<h2>거래처원장 · "+esc(pick.selectedOptions[0].text)+"</h2><p>"+
        esc(title?partyLabel(title):parties?"선택 거래처 "+parties.selected.size+"곳":"전체 거래처")+"　"+esc(view.from||current[0].effective_on)+" ~ "+
        esc(view.to||current.at(-1).effective_on)+"　조회 결과 "+countText(data)+" · 원"+
        (item?" · 품목코드가 있는 전표만 집계":periodItems?" · 매입·매출 및 반품만 포함 · 반품은 차감, 취소는 반대 부호":mode==="running"?" · 조회 내역만 누적하며 이월 잔액은 제외합니다.":"")+
        condition+"</p>"+phoneLine(title?.id)+"<div><table><thead><tr>"+columns.map(c=>"<th>"+esc(c)+"</th>").join("")+"</tr>"+
        "</thead><tbody>"+lines.join("")+"</tbody></table></div>"+amounts+
        (partyAmounts?"<h3>거래처별 검산</h3>"+partyAmounts:"")+
        "<p><b>누계　미수 증감 "+amountHTML(totals[0],true)+"　미지급 증감 "+amountHTML(totals[1],true)+"</b></p>"+balanceNote+typeTable(data);
    }
    pick.onchange=draw;
    memoMode.onchange=draw;
    preview.oncancel=e=>{if(close.disabled)e.preventDefault();};
    close.onclick=()=>preview.close();
    preview.querySelector(".primary").onclick=()=>window.print();
    preview.onclose=()=>preview.remove();
    draw();
    preview.showModal();
  }

  function showSlipBalance(hint,id,cash,bookField=form.elements.book,preview="",balanceDb=db){
    const balance=slipBookBalance(balanceDb.finance,balanceDb===db?entries:null,id,cash);
    hint.hidden=!balance;
    const summary=preview||(balance?balance+" · 전체 기간 확정 기준":"");
    const method=form.elements.paymentMethod;
    // Standalone settlements have no planned method. Income and expense
    // already display the report class beside the automatic account.
    const report=cash&&balance&&bookField&&!bookField.disabled&&!form.querySelector("[data-cash-account]")?
      cashReportHint(method?paymentBooks(books,method.value,form.elements.date.value):books,id):"";
    const text=report?summary+" · "+report:summary;
    if(hint.textContent!==text)hint.innerHTML=originalMoneyHTML(text);
    if(!cash)return;
    let details=hint.parentElement.querySelector("[data-slip-book-info]");
    if(!details&&balance){
      details=document.createElement("button");
      details.type="button";
      details.dataset.slipBookInfo="";
      details.setAttribute("aria-haspopup","dialog");
      details.textContent="장부 정보";
      hint.after(details);
    }
    if(details){
      details.hidden=!balance;
      details.onclick=()=>cashBookInfo(balanceDb,bookField.value,null,null,true);
    }
  }
  function previewCashEntry(hint,kind,balanceDb=db){
    const {book,price,date}=form.elements;
    cashPickerSources.set(book,balanceDb);
    const text=date.validity.valid&&price.validity.valid?
      cashBookPreview(balanceDb.finance.books.find(b=>b.id===book.value),kind,price.value):"";
    showSlipBalance(hint,book.value,true,book,text,balanceDb);
  }
  function refreshSettlementParty(party,finance){
    const hint=form.querySelector("[data-settlement-party]");
    if(!hint)return;
    const text=settlementPartyBalance(finance,party);
    hint.hidden=!text;
    hint.innerHTML=originalMoneyHTML(text);
  }
  function settlementAccountHint(kind){
    const effect=kind==="receipt"?"매출 수금 확정 시 미수금이 줄어듭니다.":"매입 지급 확정 시 미지급금이 줄어듭니다.";
    return `<small class="priceNote" data-settlement-account>계정과목 · ${esc(journalAccount(kind))} (자동) · ${effect}</small>`;
  }
  function settlementPartyHint(r){
    const text=settlementPartyBalance(db.finance,r.party_id,entries);
    return text?`<small class="priceNote" data-settlement-party>${originalMoneyHTML(text)}</small>`:"";
  }
  function originalScope(scope=view.scope){
    const party=scope&&db.parties.find(p=>p.id===scope);
    return party?"선택 원장 · "+partyLabel(party):"";
  }
  function shipmentLabel(row){
    const line=journalMovementLine(row,movementById);
    return line&&"출고 물류행 "+line;
  }
  function missingSource(message,quickPicker){
    if(quickPicker)return quickPicker.missing(message);
    $("notice").classList.remove("success");
    $("notice").textContent=message;
  }
  function chooseQuickSettlement(kind,day,restore,quickPicker){
    const paying=kind==="payment",name=paying?"출금 · 지급":"입금 · 수금";
    // A direct settlement stays with its source party even in the all-parties ledger.
    const scope=restore?.ledgerParty??view.scope;
    const warning=settlementSourceBlock(db.finance,kind,scope,day);
    if(warning)return missingSource(warning,quickPicker);
    const {rows,reason,previousReserved}=quickSettlementReview(db.finance.entries,kind,day,scope,restore?.id);
    if(!books.length||!rows.length){
      return missingSource(!books.length?"입출금 장부를 먼저 등록하세요.":
        [originalScope(scope),day+" 기준 "+name+" 가능한 미결 "+(paying?"매입":"매출")+" 전표가 없습니다.",
          reason||"거래처 코드와 거래일, 확정 내역을 확인하세요."].filter(Boolean).join(" · "),quickPicker);
    }
    quickPicker?.close();
    const limits=new Map();
    const identity=r=>[r.party_code,r.party,recentVoucherLabel(r),freight.has(r.id)?"":products.get(r.sku_id)||r.memo,
      currentSpecs.get(r.sku_id),lookupOrder(r)||chargeName(r),shipmentLabel(r)].filter(Boolean).join(" · ");
    const summary=r=>["미결 "+money(r.remaining)+"원",r.draft>0n&&"초안 "+money(r.draft)+"원 제외",
      limits.get(r.id)<r.free&&day+" 기준",kinds[kind]+" 가능 "+money(limits.get(r.id))+"원",
      limits.get(r.id)===0n&&"거래일 확인 필요"].filter(Boolean).join(" · ");
    const allocations=new Map();
    for(const entry of db.finance.entries){
      if(!entry.target_id)continue;
      if(!allocations.has(entry.target_id))allocations.set(entry.target_id,[]);
      allocations.get(entry.target_id).push(entry);
    }
    const scheduleFor=r=>originalSchedule(r,plans.get(r.id),r.draft);
    const candidates=rows.map(r=>{
      const linked=allocations.get(r.id)||[];
      const limit=settlementDateLimit(r,linked)(day);
      limits.set(r.id,limit);
      const label=r.trade_date+" · "+identity(r)+" · "+summary(r);
      const basis=settlementBreakdown(r,linked);
      const amounts={합계:r.gross,미결:r.remaining,초안:r.draft??0n,가능:limit};
      return {entry:searchEntry(r),skuCode:skuCodes.get(r.sku_id),option:[r.id,label],amounts,movementLine:journalMovementLine(r,movementById),
        search:[label,r.reference,r.memo,r.slip_note,r.item_note,appliedPrivateName(r,false),basis.text,...basis.terms,...scheduleFor(r).terms]};
    });
    showOriginals({op:"pickSettlement",kind,quickDay:day,ledgerDay:restore?.ledgerDay&&day,ledgerParty:restore?.ledgerParty},name+" · 미결 "+(paying?"매입":"매출")+" 선택",candidates,(f,info,id,scoped)=>{
      const options=scoped.filter(settlementLookup(f.lookup.value)).map(c=>c.option);
      f.original.innerHTML='<option value="">선택</option>'+opts(originalOptions(options,entries,f.originalOrder.value),id);
      const current=rows.find(r=>r.id===f.original.value);
      if(current)info.innerHTML=esc(identity(current))+" · "+originalMoneyHTML(summary(current));
      else info.textContent=!scoped.length?
        "선택한 거래처의 미결 전표가 없습니다. 거래처 조건을 확인하세요.":
        !options.length?"검색 결과가 없습니다. 검색어를 지우면 배정 가능한 "+scoped.length+"건을 볼 수 있습니다.":
        "배정 가능 "+options.length+"건 · 미확정 결제와 반품 초안 금액을 제외했습니다. 실제 이체는 없습니다.";
      if(!current&&previousReserved&&!restore.availabilityChange&&f.lookup.value===restore.query)
        info.textContent="기존 원전표는 초안에 잔액이 모두 배정되어 제외했습니다. "+info.textContent;
      if(restore?.availabilityChange&&(current?current.id===restore.id:f.lookup.value===restore.query))
        info.prepend(restore.availabilityChange+" · ");
      if(current){
        const basis=document.createElement("strong");
        basis.className="originalAmounts";
        basis.innerHTML=originalMoneyHTML(settlementBasis(current,allocations.get(current.id)||[]));
        info.append(basis);
        const schedule=scheduleFor(current).schedule;
        if(schedule){
          const hint=document.createElement("span");
          hint.className="originalAmounts";
          hint.dataset.originalSchedule="";
          hint.innerHTML=originalMoneyHTML(schedule);
          info.append(hint);
        }
      }
    },undefined,undefined,restore);
  }
  function matchesReturnSource(r,kind){
    return returnSourceMatches(r,kind,view.scope,db.fulfilment);
  }
  function chooseOriginal(kind,quickDay,restore,quickPicker){
    // Keep exhausted originals searchable for explanations only, never as selectable rows.
    const originals=db.finance.entries.filter(r=>matchesReturnSource(r,kind));
    const blocked=r=>returnRoom(r)>0?(r.movement_id?recovery().unavailableReason(r.movement_id):""):
      returnRoom(r)<0?"반품 수량 확인 필요":returned.get(r.id)?.pending?"반품 초안 포함 잔여 없음":"전량 반품 완료";
    if(!originals.some(eligible)){
      return missingSource([originalScope(),kinds[kind]+" 가능한 전표가 없습니다.",
        returnExclusions(originals.map(r=>({blocked:blocked(r)})))||"거래처와 원전표를 확인하세요."].filter(Boolean).join(" · "),quickPicker);
    }
    quickPicker?.close();
    const warehouses=new Map(canMove()?db.stock.map(s=>[s.id,s.warehouse]):[]);
    const stockSource=e=>canMove()?returnStockSource(e):"";
    const source=e=>{
      return [lookupOrder(e)||chargeName(e),shipmentLabel(e),
        returnWarehouseHint(e,warehouses.get(e.manual_stock_id))||stockSource(e)].filter(Boolean).join(" · ");
    };
    const room=e=>e.movement_id?"원전표 잔여 "+money(returnRoom(e))+" · 회수분 중 반입 가능 "+
      money(Math.min(returnRoom(e),recovery().available(e.movement_id))):"잔여 "+money(returnRoom(e));
    const returns=originalReturns(entries);
    const scheduleFor=e=>originalSchedule(e,plans.get(e.id),pendingByTarget.get(e.id));
    const candidates=originals.map(e=>{
      const label=[e.trade_date,recentVoucherLabel(e),e.party,e.party_code,freight.has(e.id)?"":products.get(e.sku_id)||e.memo,
        currentSpecs.get(e.sku_id),
        room(e),pendingLabel(e),source(e),e.remaining?"미결 "+money(e.remaining)+"원":"완납"].filter(Boolean).join(" · ");
      const balance=returnBalance(e,returned.get(e.id));
      const left=returnRoom(e);
      const pending=returned.get(e.id)?.pending||0;
      const quantities={원수량:e.quantity,확정:e.quantity-left-pending,초안:pending,
        원단가:e.price,원공급가:e.gross-e.tax,원세액:e.tax,원합계:e.gross,
        잔여:left,가능:e.movement_id?Math.min(left,recovery().available(e.movement_id)):left};
      // The original line balance excludes pending returns, not payments or recovery limits.
      if(balance)Object.assign(quantities,{잔여공급가:balance.supply,잔여세액:balance.tax,잔여합계:balance.total});
      const warehouse=hasManualWarehouse(e)?warehouses.get(e.manual_stock_id):null;
      return {entry:searchEntry(e),skuCode:skuCodes.get(e.sku_id),option:[e.id,label],quantities,warehouse,stockSource:stockSource(e),movementLine:journalMovementLine(e,movementById),
        search:[label,e.reference,e.memo,e.slip_note,e.item_note,appliedPrivateName(e,false),...scheduleFor(e).terms,
        ...(returns.get(e.id)||[]).map(({row})=>row.reference),
        ...originalAmountTerms(e.price,e.gross,left>0&&left<e.quantity?balance?.total:undefined)],blocked:blocked(e)};
    });
    showOriginals({op:"pickOriginal",kind,quickDay,preferredRecovery:restore?.preferredRecovery},kinds[kind]+" · 원전표 선택",candidates,(f,info,id,scoped)=>{
      const matches=scoped.filter(returnLookup(f.lookup.value));
      const options=matches.filter(c=>!c.blocked).map(c=>c.option);
      f.original.innerHTML='<option value="">선택</option>'+opts(originalOptions(options,entries,f.originalOrder.value),id);
      const current=entries.get(f.original.value);
      info.textContent=current?[current.party_code,recentVoucherLabel(current),products.get(current.sku_id),freight.has(current.id)?"":current.memo,
        currentSpecs.get(current.sku_id),
        source(current),"원수량 "+money(current.quantity),room(current),pendingLabel(current)].filter(Boolean).join(" · "):
        !scoped.length?"선택한 거래처의 원전표가 없습니다. 거래처 조건을 확인하세요.":
        !matches.length?"검색 결과가 없습니다. 검색어를 지우면 반품 가능한 전표를 볼 수 있습니다.":
        "반품 가능 "+options.length+"건 · "+(returnExclusions(matches)||"완납 전표도 선택할 수 있습니다.");
      if(current){
        const amounts=document.createElement("strong");
        amounts.className="originalAmounts";
        amounts.innerHTML=originalMoneyHTML(returnOriginalAmounts(current));
        info.append(amounts);
        if(current.movement_id){
          const choices=recovery().choices(current.movement_id);
          const selected=initialRecoveryFor(choices,current.id,restore?.preferredRecovery);
          const unit=db.finance.products.find(p=>p.id===current.sku_id)?.unit||"";
          const text=recoverySummary(choices,returnRoom(current),selected,unit);
          if(text){
            const summary=document.createElement("span");
            summary.className="originalAmounts";
            summary.dataset.recoverySummary="";
            summary.style.whiteSpace="pre-line";
            summary.textContent=text;
            info.append(summary);
          }
        }
        const balance=returnBalanceText(current,returned.get(current.id));
        if(balance){
          const remaining=document.createElement("span");
          remaining.className="originalAmounts";
          remaining.dataset.returnBalance="";
          remaining.innerHTML=originalMoneyHTML(balance);
          info.append(remaining);
        }
        const account=document.createElement("span");
        account.className="originalAmounts";
        account.dataset.originalSchedule="";
        account.innerHTML=originalMoneyHTML(scheduleFor(current).text);
        info.append(account);
        const pending=returnDraftHint(current,entries.values(),pendingByTarget.get(current.id));
        if(pending){
          const hint=document.createElement("small");
          hint.className="originalAmounts";
          hint.dataset.pendingAllocation="";
          hint.innerHTML=originalMoneyHTML(pending);
          info.append(hint);
        }
      }
      if(restore?.availabilityChange&&!restore.sourceChanged&&!restore.recoveryChanged&&
          (current?current.id===restore.id:f.lookup.value===restore.query))
        info.prepend(restore.availabilityChange+" · ");
    },selected?.id,returns,restore);
  }
  function originalSelection(){
    const {lookup,originalOrder,original}=form.elements;
    return {kind:payload.kind,query:lookup.value,order:originalOrder.value,id:original.value,filterParty:original.dataset.filterParty};
  }
  function bindOriginalParty(candidates,f,restore,render){
    const options=originalPartyOptions(db.parties,candidates);
    const bar=document.createElement("div");
    bar.className="originalParty";
    bar.innerHTML='<button type="button" data-original-party aria-haspopup="dialog">거래처 찾기</button>'+
      '<button type="button" data-entry-favorite aria-haspopup="dialog" aria-label="거래처 즐겨찾기 (Ctrl+Z)" title="거래처 즐겨찾기 (Ctrl+Z)">★</button>'+
      '<button type="button" data-clear-party>조건 해제</button><small role="status"></small>';
    const find=bar.querySelector("[data-original-party]"),star=bar.querySelector("[data-entry-favorite]");
    const clear=bar.querySelector("[data-clear-party]"),summary=bar.querySelector("small");
    const field=f.original;
    const change=id=>{
      field.dataset.filterParty=id;
      clear.hidden=!id;
      summary.hidden=!id;
      summary.textContent=id?"선택 거래처 · "+(options.find(row=>row[0]===id)?.[1]||"현재 선택 가능한 전표 없음"):"";
    };
    function apply(id){
      if(!dialog.open||writing||!bar.isConnected||id&&!options.some(row=>row[0]===id))return;
      change(id);
      $("moneyError").textContent="";
      render(field.value);
      f.lookup.focus();
    }
    function openBooks(favoritesOnly){
      if(writing||!dialog.open||!bar.isConnected)return;
      findLedgerRow(options,field.dataset.filterParty,"party",db.actor,apply,db,field,null,{favoritesOnly,reviewCurrent:true});
    }
    find.onclick=()=>openBooks(false);
    star.onclick=()=>openBooks(true);
    clear.onclick=()=>apply("");
    function sync(){
      let saved;
      try{saved=localStorage.getItem("erp.bookmarks.v1."+db.actor);}catch{saved=null;}
      const visible=bookSlotOptions(options,saved,false).length>0;
      if(!visible&&document.activeElement===star)find.focus();
      star.hidden=!visible;
    }
    find.addEventListener("bookmarkschange",sync);
    field.setAttribute("aria-keyshortcuts","Control+Z");
    field.title="거래처 즐겨찾기 (Ctrl+Z)";
    field.addEventListener("keydown",e=>{
      if(bookLookupKey(e,{})!=="favorites")return;
      e.preventDefault();
      if(!e.repeat)openBooks(true);
    });
    change(restore?.filterParty||"");
    sync();
    f.lookup.closest("label").before(bar);
  }
  function showOriginals(request,title,candidates,update,initialId,returns,restore){
    payload=request;
    $("moneyTitle").textContent=title+(request.quickDay?" · "+request.quickDay:"");
    $("moneyFields").innerHTML='<label class="slipNote">원전표 검색 (F12)<input type="search" name="lookup" aria-keyshortcuts="F12" autocomplete="off" placeholder="전표 · 거래처 · 품목 · 주문번호 · 주문행"></label>'+
      '<small>검색어를 띄어 쓰고 Enter 또는 ↓를 누르면 결과로 이동합니다. 한 건이면 선택 후 내용을 보여줍니다.</small>'+
      '<details class="originalHelp"><summary>검색 조건과 예시</summary><small>정확히 찾으려면 대소문자를 구분해 거래처코드:S1 품목코드:PAN 전표번호:SB-01처럼 입력하세요. 다품목은 전표행:2 또는 엑셀의 전표행번호:SB-01-02, 발주모아는 주문번호:SO-01 주문행:ROW-10으로 좁힐 수 있습니다. 주문번호만 입력하면 연결된 택배비도 표시합니다. 주문행을 지정하면 품목만 표시합니다. '+
      '공백을 포함한 번호는 전표번호:"QA 123" 또는 전표행번호:"QA 123-02"처럼 입력하세요. '+
      (["sale_return","receipt"].includes(request.kind)?"출고 물류행은 물류행:SB-TEST-001로 찾을 수 있습니다. ":"")+
      (request.op==="pickOriginal"&&canMove()?"원전표 구분은 재고처리:장부만, 재고처리:창고, 재고처리:연동으로 검색하세요. ":"")+
      '원전표 표시로 찾기　중요도:보통, 중요도:중요, 중요도:매우중요, 증빙:없음, 증빙:미표시 (증빙없음 체크 기준). '+
      '전표 참고사항·품목 비고·원전표에 적용한 전용 별칭·'+
      (currentSpecs.size?"현재 품목대장 규격·":"")+
      (request.op==="pickSettlement"?"원전표 합계·확정 차감·초안 제외액·미결·배정 가능 금액":"원전표 행별 금액(원단가:1000 원공급가:6000 원세액:600 원합계:6600)·잔여 합계")+'·예정일과 예정액도 검색할 수 있습니다.'+
      (request.op==="pickOriginal"?(canMove()?' 원전표 창고를 정확히 찾으려면 창고:본창고 또는 창고:"제2 창고"를 입력하세요.':"")+" 취소된 반품도 전표번호로 찾을 수 있습니다. 반품 수량 검색 예시　원수량:6 확정:1 초안:1 잔여:4 가능:2 (취소 제외, 가능 수량은 회수분 반영) 원전표 행별 잔여 금액 예시　잔여공급가:4000 잔여세액:400 잔여합계:4400 (결제와 무관)":
        " 금액 검색 예시　합계:12000 미결:9000 초안:1000 가능:8000")+'</small></details>'+
      '<label>검색순서<select name="originalOrder">'+opts(originalOrders,"default")+'</select></label>'+
      select("original","확정 전표",[],"")+'<p id="originalInfo" role="status"></p><div id="originalNotes"></div>'+
      '<button type="button" id="originalHistory" data-review-history aria-haspopup="dialog" hidden>원전표 이력</button>'+
      (request.op==="pickOriginal"?' <button type="button" id="originalProductHistory" aria-haspopup="dialog" aria-keyshortcuts="F8" hidden>품목 거래내역 (F8)</button>':"");
    if(request.quickDay)$("moneyFields").append(quickTodayButton(db,api));
    const scopeLabel=originalScope(request.ledgerParty);
    if(scopeLabel){
      const scope=document.createElement("small");
      scope.dataset.originalScope="";
      scope.textContent=scopeLabel+" · 이 거래처의 전표만 검색합니다.";
      $("moneyFields").prepend(scope);
    }
    const f=form.elements,info=$("originalInfo"),history=$("originalHistory");
    const productHistory=$("originalProductHistory");
    if(productHistory){
      productHistory.onclick=()=>{
        const original=entries.get(f.original.value);
        if(!original?.sku_id||writing||!dialog.open||productHistory.hidden)return;
        const product=db.finance.products.find(p=>p.id===original.sku_id);
        if(product)showVoucherHistory(db,original.party_id,original.kind,product,{returnEntry:original.id});
      };
    }
    let fromLookup=false;
    f.original.onkeydown=e=>{
      if(!e.repeat)fromLookup=false;
      if(!plainEntryKey(e,true))return;
      if(fromLookup&&e.key==="ArrowDown")e.preventDefault();
      // Keep the native dropdown when empty. Preview before advancing to the draft.
      if(e.key==="Enter"&&f.original.value){
        e.preventDefault();
        if(!writing&&!e.repeat)$("moneySubmit").focus();
      }
    };
    form.oninput=null;
    if(!scopeLabel)bindOriginalParty(candidates,f,restore,render);
    function render(id){
      const filter=f.original.dataset.filterParty;
      update(f,info,id,filter?candidates.filter(c=>c.entry.party_id===filter):candidates);
      const original=entries.get(f.original.value);
      if(original)info.insertAdjacentHTML("beforeend",settlementPartyHint(original));
      const applied=appliedPrivateName(original);
      if(applied){
        const mark=document.createElement("span");
        mark.className="originalAmounts";
        mark.dataset.appliedPrivate="";
        mark.textContent="원전표 적용 별칭 · "+applied;
        info.append(mark);
      }
      if(history.dataset.reviewHistory!==original?.id)$("originalNotes").innerHTML=
        originalNotes(original)+originalReturnHistory(returns?.get(original?.id),creditBalances);
      history.hidden=history.disabled=!original;
      if(productHistory)productHistory.hidden=!products.has(original?.sku_id);
      history.dataset.reviewHistory=original?.id||"";
    }
    // Only preselect the ledger row when opening, never after clearing or filtering it out.
    const refreshOriginal=()=>render(f.original.value);
    bindSearchInput(f.lookup,refreshOriginal);
    f.lookup.onkeydown=e=>{
      if(e.key==="ArrowDown"&&!plainEntryKey(e,true))return;
      if(!["Enter","ArrowDown"].includes(e.key)||e.isComposing||e.keyCode===229)return;
      const advance=plainEntryKey(e);
      e.preventDefault();
      if(!advance||writing)return;
      refreshOriginal();
      const options=f.original.options;
      if(options.length===1){
        f.lookup.select();
        return;
      }
      // Preview the sole result without submitting or bypassing review.
      if(options.length===2)render(options[1].value);
      fromLookup=e.key==="ArrowDown";
      f.original.focus();
    };
    f.originalOrder.oninput=refreshOriginal;
    f.original.oninput=refreshOriginal;
    if(restore){
      f.lookup.value=restore.query;
      f.originalOrder.value=restore.order;
    }
    render(restore?.id??initialId);
    if(restore?.sourceChanged){
      info.prepend("이전 원전표가 변경되었거나 취소되었습니다. 검색 결과에서 다시 선택하세요. ");
    }else if(restore?.recoveryChanged){
      info.prepend("선택한 회수 건을 다시 확인하세요. 원전표를 다시 선택한 뒤 주문행과 회수일을 확인하세요. ");
    }
    $("moneySubmit").textContent="다음";
    bindDraftControls(false);
    $("moneyError").textContent="";
    dialog.showModal();
    f.lookup.focus();
  }

  function carryTargetLabel(row){
    return [row.trade_date,row.reference,orderReference(row),shipmentLabel(row),products.get(row.sku_id)].filter(Boolean).join(" · ");
  }
  function creditHistory(source,target,picking=false){
    if(!source||!["sale_return","purchase_return"].includes(source.kind))return "";
    const original=entries.get(source.target_id),label=returnSourceLabel(original,source);
    const next=source.return_mode==="carry"&&target?.party_id===source.party_id&&
      target?.kind+"_return"===source.kind?target:null;
    return '<p data-credit-history>'+reviewHistoryLink(source,"반품 이력")+
      (label?" "+esc(label)+" "+reviewHistoryLink(original,"원전표 이력"):"")+
      (next?' <span data-carry-target>후속 전표 · '+esc(carryTargetLabel(next))+"</span> "+reviewHistoryLink(next,"후속 전표 이력"):picking&&source.return_mode==="carry"?
        ' <button type="button" data-review-history data-carry-history aria-haspopup="dialog" hidden>후속 전표 이력</button>':"")+"</p>";
  }
  function markCreditStale(check){
    check.dataset.stale="";
    $("moneySubmit").disabled=true;
    form.querySelector("[data-credit-free]").textContent="잔액 확인 필요";
    form.querySelector("[data-date-digits]").disabled=true;
    const {price,book}=form.elements;
    // F12 and bookmarked books must not reintroduce the pre-conflict balance.
    if(book)cashPickerSources.set(book,cashBalanceSnapshot(cashPickerSources.get(book)||db,null));
    price.removeAttribute("max");
    price.setCustomValidity("");
    for(const hint of form.querySelectorAll("[data-refund-preview],[data-carry-preview],[data-slip-balance],[data-credit-status],[data-settlement-party],[data-carry-target],[data-cash-date]")){
      hint.hidden=true;
      hint.textContent="";
    }
    for(const button of form.querySelectorAll("[data-slip-book-info],[data-carry-history]"))button.hidden=true;
    check.dispatchEvent(new Event("creditstale"));
  }
  function useCredit(r,restore=null){
    const initial=db,source=entries.get(r.id);
    const refund=r.return_mode==="refund",side=r.kind.split("_")[0];
    const candidates=openTrades(db.finance.entries,kstDate()).filter(t=>t.party_id===r.party_id&&
      t.kind===side&&t.trade_date>=r.trade_date&&t.serial>r.serial&&t.free>0n);
    if(restore&&!refund&&restore.choice&&!candidates.some(t=>t.id===restore.choice))
      throw Error("후속 전표에 차감 가능한 잔액이 없습니다. 다른 전표를 선택해 다시 조회하세요.");
    if(refund?!books.length:!candidates.length){
      if(restore)throw Error("처리할 장부 또는 후속 전표가 없습니다. 원장을 확인하세요.");
      $("notice").classList.remove("success");
      $("notice").textContent=refund?"입출금 장부를 먼저 추가하세요.":
        "같은 거래처 코드로 반품 이후에 확정한 "+kinds[side]+" 미결 전표가 있어야 차감할 수 있습니다.";
      $("notice").scrollIntoView({block:"center"});
      return;
    }
    const balance=creditBalances.get(r.id),free=balance.left-balance.pending;
    const kind=side+(refund?"_refund":"_credit");
    const lastUndo=returnReversalLimits(r,db.finance.entries).latest;
    const targets=candidates.map(entry=>{
      const label=carryTargetLabel(entry);
      return {entry,label,skuCode:skuCodes.get(entry.sku_id),option:[entry.id,label+" · 차감 가능 "+money(entry.free)+"원"],movementLine:journalMovementLine(entry,movementById),
        search:[label,entry.memo],amounts:{합계:entry.gross,미결:entry.remaining,초안:entry.draft??0n,가능:entry.free}};
    });
    payload={op:"draft",actor:db.actor,request:restore?.request||requestKey(),kind,party:r.party_id,creditSource:r.id};
    if(refund)payload.refundAvailable=free;
    $("moneyTitle").textContent=kinds[kind]+" 등록";
    $("moneyFields").innerHTML="<p>"+esc(r.party)+" · "+esc(r.party_code)+" · 반품 "+esc(r.reference)+
      '　<span data-credit-free>처리 가능 '+amountHTML(free,true)+"</span></p>"+creditHistory(r,null,true)+settlementPartyHint(r)+
      '<button type="button" data-credit-reload>잔액 다시 조회</button>'+
      '<small class="priceNote" data-credit-status role="status" hidden></small>'+slipDateEntry(slipDateField("처리일",kstDate()))+
      '<p class="baljuWarning" data-cash-date role="status" hidden></p>'+
      (refund?select("book","입출금 장부",paymentBookOptions(books,db.finance.partyPrimaryBooks,r.party_id),"")+
        '<small data-slip-balance aria-live="polite" hidden></small>':
        '<label>후속 전표 검색 (F12)<input type="search" data-carry-search aria-keyshortcuts="F12" autocomplete="off" placeholder="전표 · 품목코드:… · 주문행:… · 가능:…"></label>'+
        select("target","후속 전표",targets.map(t=>t.option),"")+
        '<small class="priceNote" data-carry-target role="status" hidden></small>')+
      field("price","처리 금액","number",free)+field("reference","전표번호")+
      (refund?'<small class="priceNote" data-refund-preview role="status" hidden></small>':
        '<small class="priceNote" data-carry-preview role="status" hidden></small>')+
      field("memo","적요","text",kinds[kind]+" · "+r.reference,160)+slipNoteInput+
      "<p>"+(refund?"실제 입출금 확인 후 장부를 확정하세요. 은행 이체는 실행되지 않습니다.":
        "선택한 전표의 미결 금액만 줄어듭니다. 통장 잔액과 재고는 유지됩니다.")+"</p>";
    const f=form.elements;
    f.price.max=free;
    let amountEdited=!!restore;
    const check=form.querySelector("[data-credit-reload]"),status=form.querySelector("[data-credit-status]");
    const choice=refund?f.book:f.target;
    if(restore){
      choice.value=restore.choice;
      for(const [key,value] of Object.entries(restore.fields))f[key].value=value;
      const target=candidates.find(t=>t.id===choice.value);
      status.hidden=false;
      status.innerHTML=creditReloadHTML(restore,free,refund?null:target?.free);
    }
    if(!refund){
      const search=form.querySelector("[data-carry-search]");
      const render=()=>{
        const id=f.target.value;
        if(check.hasAttribute("data-stale")){
          // Keep the choice editable if the selected voucher has been exhausted.
          // An old amount filter must not imply that another voucher is eligible.
          search.disabled=true;
          f.target.innerHTML='<option value="">선택 후 다시 조회</option>'+
            opts(targets.map(t=>[t.entry.id,t.label]),id);
          return;
        }
        const rows=targets.filter(settlementLookup(search.value));
        f.target.innerHTML='<option value="">'+(rows.length?"선택":"검색 결과 없음")+'</option>'+
          opts(rows.map(t=>t.option),id);
        if(id!==f.target.value)form.oninput({target:f.target});
      };
      check.addEventListener("creditstale",render);
      bindSearchInput(search,render);
      if(restore?.query){
        const matches=settlementLookup(restore.query);
        if(!choice.value||targets.some(t=>t.entry.id===choice.value&&matches(t))){
          search.value=restore.query;
          render();
        }else status.append(" 선택한 전표를 유지하려고 이전 검색 조건을 해제했습니다. 이전 검색어 · "+restore.query);
      }
      // Holding Down to leave search must not assign a credit to the first result.
      let fromCarrySearch=false;
      f.target.onkeydown=e=>{
        if(!e.repeat)fromCarrySearch=false;
        if(fromCarrySearch&&e.key==="ArrowDown"&&plainEntryKey(e,true))e.preventDefault();
      };
      search.onkeydown=e=>{
        // As in the original voucher picker, Enter in search must never save a draft.
        if(e.key==="ArrowDown"&&!plainEntryKey(e,true))return;
        if(!["Enter","ArrowDown"].includes(e.key)||e.isComposing||e.keyCode===229)return;
        const advance=plainEntryKey(e);
        e.preventDefault();
        if(!advance||writing)return;
        render();
        if(f.target.length===1)return search.select();
        if(f.target.length===2){
          f.target.selectedIndex=1;
          form.oninput({target:f.target});
        }
        fromCarrySearch=e.key==="ArrowDown";
        f.target.focus();
      };
    }
    const dateHint=form.querySelector("[data-cash-date]");
    const reviewReference=bindReferenceCheck(f.reference,db.finance.entries);
    const readDescription=refund?bindLinkedDescription(kind,restore?.description):null;
    form.oninput=e=>{
      reviewReference();
      syncSlipWeekday(f.date);
      if(check.hasAttribute("data-stale"))return;
      if(e?.target===choice)status.hidden=true;
      if(refund){
        const balanceHint=form.querySelector("[data-slip-balance]");
        updateCashDate(dateHint,r.trade_date,r.party_id,"반품일",lastUndo);
        const preview=form.querySelector("[data-refund-preview]");
        const warning=checkCreditAmount("환불",free);
        preview.hidden=!warning&&(!f.book.value||!f.date.validity.valid);
        preview.innerHTML=preview.hidden?"":originalMoneyHTML(warning||
          creditBalanceText(true,balance.left,balance.left-Number(f.price.value),balance.pending,"확정"));
        return previewCashEntry(balanceHint,kind);
      }
      const target=candidates.find(t=>t.id===f.target.value);
      // Recheck both displayed balances under lock when saving the draft.
      payload.carryAvailable=free;
      payload.carryTargetAvailable=target?Number(target.free):undefined;
      const selectedTarget=form.querySelector("[data-carry-target]");
      selectedTarget.hidden=!target;
      const description=target?"후속 전표 · "+carryTargetLabel(target):"";
      if(selectedTarget.textContent!==description)selectedTarget.textContent=description;
      const history=form.querySelector("[data-carry-history]");
      history.hidden=!target;
      history.dataset.reviewHistory=target?.id||"";
      history.setAttribute("aria-label",target?target.reference+" 후속 전표 이력":"후속 전표 이력");
      const max=target?Math.min(free,Number(target.free)):free;
      if(e?.target===f.price)amountEdited=true;
      f.price.max=max;
      if(e?.target===f.target&&!amountEdited)f.price.value=max;
      const limit=cashDateLimit("",target?.trade_date||r.trade_date,target?"후속 전표 거래일":"반품일",lastUndo);
      showDateLimit(dateHint,limit.min,limit.reason);
      const warning=checkCreditAmount("차감",max);
      const preview=form.querySelector("[data-carry-preview]");
      preview.hidden=!target||(!warning&&!f.date.validity.valid);
      const amount=Number(f.price.value);
      const label=side==="sale"?"미수":"미지급";
      preview.innerHTML=preview.hidden?"":originalMoneyHTML(warning||
        creditBalanceText(false,balance.left,balance.left-amount,balance.pending,"확정")+
        " · 후속 전표 "+label+" 잔액 "+money(BigInt(target.remaining)-BigInt(amount))+"원"+
        (target.draft?" · 후속 전표의 다른 초안 "+money(target.draft)+"원":"")+
        " · 이 전표에 추가 차감 가능 "+money(max-amount)+"원");
    };
    function checkCreditAmount(label,max){
      const value=f.price.value;
      const valid=/^\d{1,12}$/.test(value)&&Number(value)>0&&Number(value)<=max;
      const warning=valid?"":label+" 금액은 1원부터 "+money(max)+"원까지 원 단위로 입력하세요.";
      f.price.setCustomValidity(warning);
      return warning;
    }
    form.oninput();
    $("moneySubmit").textContent="초안 저장";
    bindDraftControls(true,false,refund);
    $("moneyError").textContent="";
    check.onclick=async()=>{
      if(writing||check.disabled||!dialog.open)return;
      const prior=refund?initial.finance.books.find(b=>b.id===choice.value):candidates.find(t=>t.id===choice.value);
      const saved={choice:choice.value,free,available:prior?.free,request:payload.request,
        description:readDescription?.(),
        query:form.querySelector("[data-carry-search]")?.value,
        fields:Object.fromEntries(["date","price","reference","memo","slipNote"].map(k=>[k,f[k].value]))};
      const fields=$("moneyFields");
      markCreditStale(check);
      writing=fields.inert=check.disabled=$("moneyClose").disabled=true;
      status.hidden=false;
      status.textContent="반품 잔액과 연결 전표 확인 중…";
      try{
        if(!await refresh())throw Error("잔액을 확인하지 못했습니다. 다시 조회하세요.");
        if(!dialog.open||!check.isConnected)return;
        const next=entries.get(source.id),balance=creditBalances.get(source.id);
        if(db.actor!==initial.actor||!canWrite()||!db.permissions.includes("erp_finance_view")||
            !sameVoucherSource(source,next)||next.return_mode!==source.return_mode||
            next.target_id!==source.target_id||next.credit_amount!==source.credit_amount||
            voucherCatalogChange(source,initial,db))
          throw Error("반품 전표 또는 접근 권한이 변경되었습니다. 원장에서 다시 확인하세요.");
        if(!balance||balance.left<=balance.pending)throw Error("추가 처리할 반품 잔액이 없습니다. 초안과 확정 내역을 확인하세요.");
        if(saved.choice){
          const current=refund?books.find(b=>b.id===saved.choice):entries.get(saved.choice);
          const changed=refund?
            !prior||!current||bookLabel(current)!==bookLabel(prior)||current.opening_date!==prior.opening_date:
            !sameVoucherSource(prior,current)||voucherCatalogChange(prior,initial,db);
          if(changed)
            throw Error("선택한 장부 또는 후속 전표가 변경되었습니다. 대상을 다시 확인하세요.");
        }
        useCredit(next,saved);
      }catch(error){
        if(dialog.open&&check.isConnected){
          status.textContent="조회 미완료";
          $("moneyError").textContent=error.message;
          check.disabled=false;
        }
      }finally{
        writing=fields.inert=$("moneyClose").disabled=false;
        if(dialog.open)(check.isConnected?check:form.elements.price).focus();
      }
    };
    if(!dialog.open)dialog.showModal();
    if(!restore)choice.focus();
  }

  // This is a current catalog hint only. Never infer an exemption from zero tax
  // or replace an operator's memo, tax amount or a linked order's terms.
  function taxFreeHint({kind,sku_id,balju_line,balju_link,movement_id},tax){
    if(!trades.includes(kind)||balju_line||balju_link||movement_id||!taxFreeItems.has(sku_id))return "";
    return "품목대장 · 면세 품목"+(Number(tax)>0?" · 입력한 세액을 확인하세요.":"");
  }
  function priceReview(r,decision,index=null){
    const basis=previousPrice(r);
    if(basis)decision.basis=basis.id;
    const quote=privateQuote(db.finance.privateItems,r);
    let html="";
    if(quote||r.private_basis){
      const current=quote?esc(privateQuoteName(quote))+" · "+money(quote.quantity)+" × "+money(quote.price)+"원":
        privateUnavailable(db.finance.privateItems,r);
      const changed=privateDraftChange(r,quote);
      if(changed&&appliedPrivateName(r))html+='<p class="priceNote" data-applied-private>초안에 적용한 전용 별칭　'+
        esc(appliedPrivateName(r))+'</p>';
      const comparison=!r.balju_line&&!r.balju_link&&!r.movement_id&&privatePriceComparison(quote,r.price,r.quantity);
      html+='<p class="'+(changed?"baljuWarning":"priceNote")+'">현재 전용품목　'+current+
        (changed?"<br>"+esc(changed)+"<br>확정하면 초안의 수량과 금액을 그대로 반영합니다.":
         r.private_basis?" · 초안에 적용됨":" · 비교용")+
        (comparison?.different?'<span class="privateGap" data-different>'+esc(comparison.text)+'</span>':"")+"</p>";
    }
    const hint=taxFreeHint(r,r.tax);
    if(hint)html+='<p data-tax-free class="'+(r.tax>0?"baljuWarning":"priceNote")+'">'+esc(hint)+'</p>';
    html+='<p class="priceNote">'+(basis?"이전 단가　":"")+previousPriceHTML(basis,r.price)+'</p>';
    if(basis&&basis.price!==r.price){
      const key=index===null?'name="priceChecked"':'data-price-row="'+index+'"';
      html+='<label class="priceCheck"><input type="checkbox" required '+key+' value="yes">이전 확정 거래와의 단가 차이를 확인했습니다.</label>';
    }
    return html;
  }
  function planLabel(r,catalog=books){
    const plan=r.payment_plan;
    if(!plan)return "";
    const book=catalog.find(b=>b.id===plan.book);
    return paymentNames[plan.method]+" · "+(book?bookLabel(book):"장부 재확인");
  }
  function individualPlanText(row,original,catalog){
    const comparison=settlementPlanReview(row,original);
    if(!comparison)return "";
    const actual=catalog.find(b=>b.id===row.book_id);
    return "원전표 결제 예정 · "+planLabel(original,catalog)+" / 선택 장부 · "+
      (actual?bookLabel(actual):row.book)+" / "+comparison;
  }
  function unplannedAmount(r,plan){
    // A voucher's plan covers all rows. A single row's gross is never the voucher total.
    return !r.voucher_ref&&r.gross>plan.amount?" · 일정 미지정 "+money(r.gross-plan.amount)+"원":"";
  }
  function planReview(r,group=[],total){
    if(r.due_plan){
      const plan=r.due_plan,expired=plan.planned<kstDate();
      const lines=r.voucher_ref&&total===BigInt(plan.amount)?group.map(voucherSourceLine):[];
      return `<div class="planReview"><strong>${settlementName(r)} 예정　${esc(plan.planned)} · ${amountHTML(plan.amount,true)}${highlightWon(esc(unplannedAmount(r,plan)))}</strong>
        <p>${esc(plan.note)}</p>
        ${dueLineDetails(db,lines)}
        <label>일정 처리<select name="dueDecision" data-planned="${esc(plan.planned)}" required><option value="">선택하세요</option>
          <option value="register" ${expired?"disabled":""}>일정도 등록</option><option value="skip">일정 제외</option></select></label>
        <small>${expired?expiredPlanNotice:
          (r.voucher_ref?"각 품목 금액으로 나누어 등록합니다. ":"")+"실제 수금·지급은 별도로 처리하세요."}</small></div>`;
    }
    if(!r.payment_plan)return "";
    return `<div class="planReview"><strong>결제 예정　${esc(planLabel(r))}</strong>
      <label class="priceCheck"><input type="checkbox" data-follow-payment checked>거래 확정 후 ${settlementName(r)} 입력창 열기</label>
      <small>결제는 별도로 확정해야 장부에 반영됩니다. 실제 이체는 없습니다.</small></div>`;
  }
  function methodSelect(value){
    const choices=Object.entries(paymentNames);
    if(!value)choices.unshift(["credit","외상"]);
    return `<label>결제방법<select name="paymentMethod"${value?"":' title="↑ ↓로 결제방법 선택 · Enter로 다음 칸 이동"'}>${opts(choices,value||"credit")}</select></label>`;
  }
  function bindPaymentFields(planning,settlementParty=null){
    const f=form.elements,method=f.paymentMethod,book=planning?f.planBook:f.book;
    if(planning)bindBookLookup(book);
    const row=book.closest(".entryBook"),hint=form.querySelector("[data-payment-hint]");
    hint.setAttribute("role","status");
    hint.id="paymentBookHint";
    book.setAttribute("aria-describedby",hint.id);
    const retry=document.createElement("button");
    retry.type="button";
    retry.dataset.paymentRetry="";
    retry.hidden=true;
    hint.after(retry);
    // Primary books are suggestions only. Keep the explicit selection and settlement review.
    const primary=planning?document.createElement("button"):null;
    if(primary){
      primary.type="button";
      primary.dataset.pickPrimaryBook="";
      primary.hidden=true;
      hint.before(primary);
      primary.onclick=()=>{
        const id=db.finance.partyPrimaryBooks?.[f.party.value];
        if(writing||!dialog.open||primary.hidden||book.disabled||book.value||!id||
           !f.date.value||!f.date.validity.valid||id!==primary.value||!paymentBooks(books,method.value,f.date.value).some(b=>b.id===id)||
           !Array.from(book.options).some(o=>o.value===id&&!o.disabled))return;
        book.value=id;
        book.dispatchEvent(new Event("input",{bubbles:true}));
        book.dispatchEvent(new Event("change",{bubbles:true}));
        book.focus();
      };
    }
    const single=planning&&$("manualVoucher");
    const shortcuts=single?[single,method,book].map(field=>[field,optionalShortcut(field,"F11","결제 설정으로 이동")]):[];
    const readyHint=planning?"결제장부에서 번호·영문 입력 또는 F12로 찾기 · 빈칸에서 Enter로 찾기 · 선택 후 Enter로 "+
      (payload.quickEntry?"금액 확인 후 ":"")+"다음 칸 이동. 거래 확정 후 결제 내역을 검토합니다. 실제 이체는 없습니다.":
      "실제 입출금과 장부를 확인하세요. 이체는 실행되지 않습니다.";
    let previous="",previousParty="";
    return ()=>{
      const focused=row.contains(document.activeElement)||method===document.activeElement;
      const target=manualPaymentTarget(f,single);
      for(const [field,show] of shortcuts)show(field===target);
      const split=single&&target===single;
      if(planning&&previousParty!==f.party.value){
        previousParty=f.party.value;
        previous="";
        book.value="";
      }
      method.disabled=!!split;
      if(split)method.value="credit";
      const unpaid=method.value==="credit";
      if(unpaid&&focused)(split?$("manualVoucher"):method).focus();
      row.hidden=book.disabled=unpaid;
      if(primary&&(unpaid||!f.party.value))primary.hidden=true;
      if(unpaid){
        retry.hidden=true;
        book.value="";
        previous="";
        hint.textContent=split?"분리 저장 시 결제는 전표별로 등록합니다.":
          "외상으로 기록하고 나중에 "+(f.kind.value==="sale"?"수금":"지급")+"합니다.";
        return;
      }
      if(planning&&!f.party.value){
        retry.hidden=true;
        if(previous!=="party")book.innerHTML='<option value="">거래처 먼저 선택</option>';
        previous="party";
        hint.textContent="거래처를 먼저 선택한 뒤 결제장부를 찾으세요.";
        return;
      }
      // An incomplete date is common while typing. Preserve a manual choice
      // but wait for a valid date before suggesting a party's primary book.
      const pendingDate=planning&&(!f.date.value||!f.date.validity.valid);
      const key=method.value+"/"+f.date.value+(pendingDate?"/pending":"");
      if(previous===key){
        if(primary)primary.hidden=pendingDate||!primary.value||!!book.value;
        if(!pendingDate&&book.value&&hint.textContent!==readyHint)hint.textContent=readyHint;
        return;
      }
      const keep=previous&&previous.split("/")[0]!==method.value?"":book.value;
      previous=key;
      const available=paymentBooks(books,method.value,f.date.value);
      const party=pendingDate?null:planning?f.party.value:settlementParty;
      book.innerHTML='<option value="">선택</option>'+opts(paymentBookOptions(available,db.finance.partyPrimaryBooks,party),keep);
      const reset=keep&&!book.value?paymentBookReset(books.find(b=>b.id===keep),f.date.value):"";
      if(primary){
        const preferred=party&&available.find(b=>b.id===db.finance.partyPrimaryBooks?.[party]);
        primary.value=preferred?.id||"";
        primary.textContent=preferred?"주결제 장부 선택 · "+bookLabel(preferred):"";
        primary.hidden=!preferred||!!book.value;
      }
      if(pendingDate){
        hint.textContent=(reset?reset+" ":"")+"거래일을 확인하면 주결제 장부와 결제 후 예상 잔액을 다시 확인할 수 있습니다.";
        retry.hidden=false;
        retry.textContent="거래일 확인";
        retry.onclick=()=>f.date.focus();
        return;
      }
      retry.hidden=available.length>0;
      if(!available.length){
        const issue=paymentBookIssue(books,method.value,f.date.value);
        hint.textContent=reset?reset+" "+issue.message:issue.message;
        retry.textContent=issue.target==="date"?"거래일 확인":"결제방법 다시 선택";
        retry.onclick=()=>f[issue.target].focus();
        return;
      }
      hint.textContent=reset?reset+" 거래일을 확인하거나 다른 장부를 선택하세요.":readyHint;
    };
  }
  function updateCashDate(hint,original,party,label="원거래일",lastUndo){
    if(!hint)return;
    const f=form.elements,book=books.find(b=>b.id===f.book.value);
    const {min,reason}=cashDateLimit(book?.opening_date,original,label,lastUndo);
    showDateLimit(hint,min,reason);
    if(!party)return;
    const id=db.finance.partyPrimaryBooks?.[party];
    const preferred=id&&books.find(b=>b.id===id);
    if(!preferred)return;
    const field=f.book;
    const eligible=()=>!field.value&&!field.disabled&&f.date.value&&f.date.validity.valid&&
      preferred.opening_date<=f.date.value&&db.finance.partyPrimaryBooks?.[party]===id&&
      Array.from(field.options).some(o=>o.value===id&&!o.disabled);
    let shortcut=form.querySelector("[data-settlement-primary]");
    if(!shortcut){
      shortcut=document.createElement("button");
      shortcut.type="button";
      shortcut.dataset.settlementPrimary="";
      shortcut.dataset.pickPrimaryBook="";
      shortcut.textContent="주결제 장부 선택 · "+bookLabel(preferred);
      (field.closest(".entryBook")||field.closest("label")).after(shortcut);
      shortcut.onclick=()=>{
        if(writing||!dialog.open||!field.isConnected||!eligible())return;
        field.value=id;
        field.dispatchEvent(new Event("input",{bubbles:true}));
        field.dispatchEvent(new Event("change",{bubbles:true}));
        field.focus();
      };
    }
    shortcut.hidden=!eligible();
  }
  function showDateLimit(hint,min,reason){
    const f=form.elements;
    f.date.min=min;
    const validity=f.date.validity;
    const warning=entryDateWarning(validity,f.date.max)||
      (validity.rangeUnderflow?reason+"("+min+") 당일 또는 이후로 거래일을 선택하세요.":"");
    if(!hint.id){
      hint.id="cashDateHint";
      f.date.setAttribute("aria-describedby",[f.date.getAttribute("aria-describedby"),hint.id].filter(Boolean).join(" "));
    }
    hint.hidden=!warning;
    if(hint.textContent!==warning)hint.textContent=warning;
    let apply=hint.nextElementSibling;
    if(!apply?.matches("[data-cash-date-apply]"))apply=null;
    const canApply=validity.rangeUnderflow&&!f.date.disabled&&!f.date.readOnly&&
      tradeWeekday(min)&&min<=kstDate()&&(!f.date.max||min<=f.date.max);
    if(!canApply){
      apply?.remove();
      return;
    }
    if(!apply){
      apply=document.createElement("button");
      apply.type="button";
      apply.dataset.cashDateApply="";
      apply.setAttribute("aria-describedby",hint.id);
      hint.after(apply);
    }
    apply.textContent=min+" 적용";
    apply.setAttribute("aria-label","실제 거래일이 "+min+"인 경우에만 "+min+" 적용");
    apply.title="실제 거래일이 "+min+"인 경우에만 변경하세요.";
    apply.onclick=()=>{
      if(writing||!apply.isConnected||f.date.min!==min||!f.date.validity.rangeUnderflow)return;
      f.date.value=min;
      f.date.dispatchEvent(new Event("input",{bubbles:true}));
      f.date.focus();
    };
  }
  const recheckVouchers=new WeakSet();
  function openVoucherSettlement(r=selected,immediate=false){
    const single=plannedTrade(r);
    const voucher=single?{lines:[r],remaining:BigInt(r.remaining)}:voucherDetails(manualRows(r),r);
    if(!canWrite()||dialog.open||writing||!voucher||voucher.remaining<=0n||(!single&&!wholeGroup(voucher.lines,"posted")))return;
    if(!books.length){
      $("notice").classList.remove("success");
      $("notice").textContent="입출금 장부에서 장부를 먼저 등록하세요.";
      return;
    }
    const sources=new Map(voucher.lines.map(t=>[t.id,t]));
    const pending=db.finance.entries.filter(e=>e.state==="draft"&&sources.has(e.target_id));
    if(pending.length){
      $("notice").classList.remove("success");
      $("notice").textContent="연결된 초안 "+pending.length+"건을 먼저 확인하세요.";
      const detail=$("finDetail");
      if(!detail||selected?.id!==r.id||immediate)return;
      detail.querySelector("[data-settlement-block]")?.remove();
      const panel=document.createElement("div");
      panel.className="finlines linkedTrades";
      panel.dataset.settlementBlock="";
      panel.innerHTML="<strong>전체 결제 전에 연결된 초안을 확정하거나 폐기하세요.</strong>";
      const summary=document.createElement("div");
      summary.textContent=voucherDraftSummary(voucher.lines,pending);
      panel.append(summary);
      for(const draft of pending){
        const line=sources.get(draft.target_id);
        const button=document.createElement("button");
        button.type="button";
        button.textContent=[(line.voucher_line||1)+"행",line.reference,products.get(line.sku_id)||line.memo,
          draft.credit_amount>0?"미결 차감 "+money(BigInt(draft.gross)-BigInt(draft.credit_amount))+"원":"",
          kinds[draft.kind]+" "+money(draft.gross)+"원",draft.reference,"초안 보기"].filter(Boolean).join(" · ");
        button.onclick=()=>visitEntry(r,draft,"[data-fin=voucherSettle]");
        panel.append(button);
      }
      detail.append(panel);
      panel.querySelector("button").focus();
      return;
    }
    const invalid=voucherSettlementBlock(voucher.lines,db.finance.entries)||voucherPlanBlock(db.finance.plans);
    if(invalid){
      $("notice").classList.remove("success");
      $("notice").textContent=invalid;
      return;
    }
    const name=settlementName(r),request=requestKey(),plan=r.payment_plan,ref=r.voucher_ref||r.reference;
    payload={op:"voucher_settlement",request,actor:db.actor,kind:r.kind==="sale"?"receipt":"payment",
      party:r.party_id,voucher:r.manual_group||r.id,amount:Number(voucher.remaining),
      parts:voucher.lines.filter(e=>e.remaining>0).map(e=>({target:e.id,amount:e.remaining}))};
    $("moneyTitle").textContent="전표 전체 "+name;
    $("moneyFields").innerHTML=`<p>${esc(r.party)} · ${esc(r.party_code)}　${esc(ref)}</p>
      ${settlementAccountHint(payload.kind)}
      ${settlementPartyHint(r)}
      ${slipDateEntry(slipDateField(name+"일",immediate?r.trade_date:kstDate()))}
      <p class="baljuWarning" data-cash-date role="status" hidden></p>
      ${plan?methodSelect(plan.method):""}
      ${select("book","결제장부",paymentBookOptions(books,db.finance.partyPrimaryBooks,r.party_id),plan?.book||"")}
      <small data-slip-balance aria-live="polite" hidden></small>
      ${plan?'<small data-payment-hint></small><p data-plan-comparison role="status"></p>':""}
      ${field("reference",name+" 전표번호","text",(r.kind==="sale"?"RC-":"PY-")+request.slice(0,8),61)}
      ${field("memo","적요","text",ref+" 전액 "+name,160)}
      ${slipNoteInput}
      <div class="manualReview">${voucher.lines.map(e=>{
        const applied=BigInt(e.gross)-BigInt(e.remaining);
        return `<section>
        <strong>${e.voucher_line||1}. ${esc(products.get(e.sku_id)||e.memo)}</strong>
        ${e.voucher_ref?`<div data-source-line>전표행번호 ${esc(e.reference)}</div>`:""}
        ${single?"":sourceStockLine(sourceStock(e))}
        <div data-group-breakdown>원금 ${amountHTML(e.gross,true)} · 반영액 ${amountHTML(applied,true)}</div>
        <b data-group-amount="${esc(e.id)}">${e.remaining?name+" "+amountHTML(e.remaining,true):"미결 없음"}</b>
      </section>`}).join("")}</div>
      ${groupAmountTotal(name+" 합계",voucher.remaining)}
      <button type="button" data-check-voucher>장부·미결 잔액 다시 조회</button>
      <p data-voucher-result role="status" hidden></p>
      <p>확정한 반품과 결제를 뺀 잔액입니다. 초안은 장부 확정 후에 반영하며 재고 변동과 실제 이체는 없습니다.</p>`;
    bindDraftControls(true,false,true);
    bindLinkedDescription(payload.kind);
    // The server numbers only the rows with a remaining balance, in allocation order.
    const reviewReference=bindReferenceCheck(form.elements.reference,db.finance.entries);
    const updatePayment=plan?bindPaymentFields(false,r.party_id):null;
    // Schedules and the mix of posted payments and returns can change without changing totals.
    let schedules=voucherSchedules(voucher.lines,plans).texts;
    let appliedDetails=voucherAppliedDetails(voucher.lines,db.finance.entries);
    const reviewedAmounts=form.querySelectorAll("[data-group-amount],[data-group-breakdown],[data-decision-total]");
    const clearLineDetails=()=>{
      for(const field of reviewedAmounts)field.style.display="none";
      for(const hint of form.querySelectorAll("[data-voucher-schedule],[data-applied-parts]"))hint.remove();
    };
    const renderLineDetails=()=>{
      for(const field of reviewedAmounts)field.style.display="";
      for(const amount of form.querySelectorAll("[data-group-amount]")){
        const id=amount.dataset.groupAmount;
        const detail=appliedDetails.get(id);
        if(detail)amount.insertAdjacentHTML("beforebegin",`<div data-applied-parts>확정 내역 · ${highlightWon(esc(detail))}</div>`);
        const text=schedules.get(id);
        if(text)amount.insertAdjacentHTML("beforebegin",`<div data-voucher-schedule>${highlightWon(esc(text))}</div>`);
      }
    };
    renderLineDetails();
    const plannedBook=plan&&books.find(b=>b.id===plan.book);
    let offerPlan;
    if(plannedBook&&plannedBook.id!==db.finance.partyPrimaryBooks?.[r.party_id]){
      const button=document.createElement("button"),f=form.elements;
      button.type="button";
      button.dataset.plannedBook="";
      button.textContent="원전표 예정 장부 선택 · "+bookLabel(plannedBook);
      form.querySelector("[data-plan-comparison]").after(button);
      const eligible=()=>!f.book.disabled&&!f.book.value&&f.paymentMethod.value===plan.method&&
        f.date.value&&f.date.validity.valid&&plannedBook.opening_date<=f.date.value&&
        Array.from(f.book.options).some(o=>o.value===plannedBook.id&&!o.disabled);
      offerPlan=()=>{button.hidden=!eligible();};
      button.onclick=()=>{
        if(writing||!dialog.open||!button.isConnected||button.hidden||!eligible())return;
        f.book.value=plannedBook.id;
        f.book.dispatchEvent(new Event("input",{bubbles:true}));
        f.book.dispatchEvent(new Event("change",{bubbles:true}));
        f.book.focus();
      };
    }
    const balanceHint=form.querySelector("[data-slip-balance]");
    const dateHint=form.querySelector("[data-cash-date]");
    // A lost-response readback may replace db while the original form stays open.
    const originalFinance=db.finance;
    let dateLimit=voucherSettlementDate(voucher.lines,db.finance.entries);
    let balanceDb=db;
    const showBalance=()=>{
      const book=form.elements.book;
      if(balanceDb&&balanceDb!==db&&!settlementBooksMatch(originalFinance,balanceDb.finance,r.party_id,[book.value,plan?.book])){
        balanceDb=null;
        refreshSettlementParty(r.party_id,null);
        clearLineDetails();
        cashPickerSources.set(book,cashBalanceSnapshot(db,null));
        result.textContent="결제 장부가 변경되었습니다. 장부를 다시 조회하세요.";
        result.className="baljuWarning";
        $("moneySubmit").disabled=true;
      }
      // Keep empty-book lookup available when only the settlement date blocks saving.
      book.toggleAttribute("data-review-settlement-date",!!balanceDb&&!form.elements.date.validity.valid);
      const preview=balanceDb&&form.elements.date.validity.valid?voucherBookPreview(balanceDb.finance.books.find(b=>b.id===book.value),
        payload.kind,payload.parts,payload.amount):"";
      showSlipBalance(balanceHint,balanceDb?book.value:"",true,book,preview,balanceDb||db);
    };
    form.oninput=()=>{
      reviewReference(payload.parts.length);
      syncSlipWeekday(form.elements.date);
      updatePayment?.();
      const book=form.elements.book;
      updateCashDate(dateHint,dateLimit.min,r.party_id,dateLimit.label);
      offerPlan?.();
      if(plan){
        const comparison=form.querySelector("[data-plan-comparison]");
        const method=form.elements.paymentMethod.value;
        comparison.textContent="원전표 결제 예정 · "+planLabel(r)+" / "+
          paymentSelectionReview(plan,method,book.value,true);
        comparison.className=method!==plan.method||book.value!==plan.book?"baljuWarning":"priceNote";
      }
      showBalance();
      $("moneySubmit").disabled=writing||!balanceDb||!form.elements.date.validity.valid;
    };
    form.oninput();
    $("moneyError").textContent="";
    $("moneySubmit").textContent=name+" 초안 저장";
    const check=form.querySelector("[data-check-voucher]");
    const digits=form.querySelector("[data-date-digits]");
    const result=form.querySelector("[data-voucher-result]");
    const sourceEntry=entries.get(voucher.lines[0].id);
    check.onclick=async()=>{
      if(writing||check.disabled)return;
      if(sourceEntry)recheckVouchers.add(sourceEntry);
      digits.disabled=check.disabled=$("moneySubmit").disabled=true;
      result.hidden=false;
      result.textContent="품목별 미결 잔액과 예정 내역, 연결된 초안 확인 중…";
      clearLineDetails();
      let changes="";
      balanceDb=null;
      refreshSettlementParty(r.party_id,null);
      cashPickerSources.set(form.elements.book,cashBalanceSnapshot(db,null));
      showBalance();
      let warning="미결 잔액을 확인할 수 없습니다. 다시 조회하세요.";
      try{
        const fresh=await api();
        if(!dialog.open||!form.contains(check))return;
        if(fresh.actor===db.actor&&["erp_finance_view","erp_finance_write"].every(p=>fresh.permissions.includes(p))){
          const blocked=voucherSettlementBlock(voucher.lines,fresh.finance.entries)||voucherPlanBlock(fresh.finance.plans);
          if(blocked)warning=blocked;
          else if(settlementBooksMatch(originalFinance,fresh.finance,r.party_id,[form.elements.book.value,plan?.book])){
            const updated=voucherSchedules(voucher.lines,new Map(fresh.finance.plans.map(p=>[p.entry_id,p])),schedules);
            if(updated.changed)changes=" · "+name+" 예정 변경 "+updated.changed+"건";
            const applied=voucherAppliedDetails(voucher.lines,fresh.finance.entries);
            const count=voucher.lines.filter(e=>appliedDetails.get(e.id)!==applied.get(e.id)).length;
            if(count)changes+=" · 확정 내역 변경 "+count+"건";
            dateLimit=voucherSettlementDate(voucher.lines,fresh.finance.entries);
            refreshSettlementParty(r.party_id,fresh.finance);
            reviewReference(payload.parts.length,fresh.finance.entries);
            balanceDb=cashBalanceSnapshot(db,fresh.finance.books);
            cashPickerSources.set(form.elements.book,balanceDb);
            schedules=updated.texts;
            appliedDetails=applied;
            renderLineDetails();
            warning="";
          }else warning="결제 장부가 변경되었습니다. 장부를 다시 조회하세요.";
        }
      }catch{
        // Keep saving blocked until a successful retry.
      }finally{
        if(dialog.open&&form.contains(check)){
          result.textContent=warning||"품목별 미결 잔액 일치 · 연결된 초안 없음 · 장부 잔액 갱신"+changes;
          result.className=warning?"baljuWarning":"priceNote";
          form.oninput();
          digits.disabled=!!warning;
          check.disabled=false;
        }
      }
    };
    dialog.showModal();
    form.elements.book.focus();
    if(sourceEntry&&recheckVouchers.has(sourceEntry))check.click();
  }
  function bindPeriodCheck(reversal=null,refreshDateChoice=null){
    const periodHint=form.querySelector("[data-closed-period]");
    if(!periodHint)return null;
    const f=form.elements;
    const {latest,blocked}=returnReversalLimits(reversal,db.finance.entries);
    const linkedDate=latest>reversal?.trade_date;
    if(reversal){
      f.date.min=linkedDate?latest:reversal.trade_date;
      bindSlipDateDigits(reversal,blocked);
    }
    const reviewPeriod=periodHint.querySelector("button");
    const returnHint=form.querySelector("[data-return-date]");
    periodHint.id="tradePeriodHint";
    f.date.setAttribute("aria-describedby",[f.date.getAttribute("aria-describedby"),periodHint.id].filter(Boolean).join(" "));
    const updatePeriod=()=>{
      if(reversal)syncSlipWeekday(f.date);
      const review=tradeDateReview(db.finance.closedPeriods,
        reversal?.party_id??payload.party??f.party?.value,reversal?.kind??f.kind?.value,
        f.date.value,f.date.min,!!reversal);
      const {period}=review;
      const invalid=entryDateWarning(f.date.validity,f.date.max,reversal?"취소일":"거래일");
      const warning=returnHint&&!returnHint.hidden?"":
        invalid||(linkedDate&&f.date.validity.rangeUnderflow?
        "연결된 환불·차감의 마지막 취소일 "+latest+" 당일 또는 이후로 선택하세요.":review.warning);
      f.date.setCustomValidity(blocked||(period?warning:""));
      periodHint.hidden=!warning;
      reviewPeriod.hidden=!period;
      const message=periodHint.querySelector("span");
      if(message.textContent!==warning){
        message.textContent=warning;
        periodHint.querySelector("small").textContent="";
      }
      return warning;
    };
    reviewPeriod.onclick=async()=>{
      const reload=form.querySelector("[data-return-reload]");
      const links=Array.from(form.querySelectorAll("[data-draft-links],#lookupPurchaseLinks,#lookupSaleOrders"));
      if(writing||reviewPeriod.disabled||reload?.disabled||links.some(button=>button.disabled))return;
      for(const button of links)button.disabled=true;
      const restoreFocus=holdLookupFocus(reviewPeriod);
      if(reload)reload.disabled=true;
      const status=periodHint.querySelector("small"),date=form.elements.date;
      reviewPeriod.disabled=true;
      status.textContent="확인 중…";
      try{
        const records=await api({op:"closing_history",actor:db.actor});
        if(!dialog.open||!form.contains(periodHint)||writing)return;
        db.finance.closedPeriods=activeClosingPeriods(records);
        if(returnHint)form.oninput();
        else{
          updatePeriod();
          refreshDateChoice?.();
        }
        status.textContent=reviewPeriod.hidden?"":"마감 상태가 유지되고 있습니다.";
        restoreFocus(date);
      }catch(err){
        status.textContent="마감을 확인하지 못했습니다. "+err.message;
      }finally{
        reviewPeriod.disabled=false;
        for(const button of links)button.disabled=false;
        if(reload)reload.disabled=false;
        restoreFocus();
      }
    };
    return updatePeriod;
  }
  function bindBalanceRefresh(op,rows,draftHint,updateDraft){
    const head=rows[0];
    const groupField=head?.receipt_group?"receipt_group":head?.settlement_group?"settlement_group":null;
    const allocations=Array.from(form.querySelectorAll("[data-allocation-balance]"));
    const creditHint=head?.credit_source_id&&form.querySelector("[data-credit-balance]");
    const cashHint=["post","reverse"].includes(op)&&(["income","expense"].includes(head?.kind)||allocations.length||creditHint)&&
      form.querySelector("[data-cash-preview]");
    const decisionHint=creditHint||cashHint;
    const refreshHint=decisionHint||draftHint;
    if(refreshHint){
      const reload=document.createElement("button"),status=document.createElement("small");
      reload.type="button";
      reload.dataset.refreshCashBalance="";
      reload.textContent=creditHint?"반품 잔액 갱신":allocations.length?"장부·미결 잔액 갱신":"장부 잔액 갱신";
      status.setAttribute("role","status");
      refreshHint.after(reload,status);
      let staleDecision=false,resumeDecision=false;
      const comparison=decisionHint&&form.querySelector("[data-plan-comparison]");
      reload.onclick=async()=>{
        if(reload.disabled||writing||staleDecision||$("moneyReload"))return;
        const submit=$("moneySubmit");
        if(decisionHint){
          // A failed check must not restore an old forecast or enable a write.
          // Remember whether this check owns the lock across retries.
          if(!submit.disabled)resumeDecision=true;
          submit.disabled=true;
          if(cashHint)cashHint.textContent="장부 잔액 확인 중…";
          if(creditHint)creditHint.textContent="반품 잔액 확인 중…";
          for(const hint of allocations)hint.textContent="원전표 미결 잔액 확인 중…";
          if(comparison)comparison.hidden=true;
        }
        reload.disabled=true;
        status.classList.remove("baljuWarning");
        status.textContent="확정 잔액 조회 중…";
        if(!decisionHint)updateDraft(cashBalanceSnapshot(db,null));
        try{
          const fresh=await api();
          if(!dialog.open||!form.contains(reload))return;
          if(fresh.actor!==db.actor||!["erp_finance_view","erp_finance_write"].every(p=>fresh.permissions.includes(p)))
            throw new Error();
          const snapshot=cashBalanceSnapshot(db,fresh.finance.books);
          const updated=snapshot.finance.books;
          if(decisionHint){
            if((cashHint||head.book_id)&&updated.find(b=>b.id===head.book_id)?.balance==null)throw new Error();
            const byId=new Map(fresh.finance.entries.map(e=>[e.id,e]));
            if(byId.size!==fresh.finance.entries.length)throw new Error();
            const pending=draftAllocations(byId.values());
            const current=reviewedCashRows(rows,fresh.finance.entries,op);
            const balances=allocations.length?rows.map(row=>{
              const target=byId.get(row.target_id),prior=entries.get(row.target_id);
              if(!sameVoucherSource(prior,target)||target.reference!==row.target||
                  settlementPlanChange(prior,target,db.finance.books,fresh.finance.books)||
                  (op==="post"?target.remaining<row.gross:target.remaining+row.gross>target.gross))return "";
              return settlementBalancePreview(row,target,op,
                fresh.finance.plans?.find(p=>p.entry_id===row.target_id),pending.get(row.target_id));
            }):[];
            const credit=creditHint&&current&&reviewedCreditPreview(current[0],op,db,fresh,entries,byId);
            const preview=!current||!cashHint?"":groupField?voucherDecisionPreview(updated,current,op):
              cashBookPreview(updated.find(b=>b.id===head.book_id),head.kind,head.gross,op);
            const original=byId.get(head.target_id);
            if((creditHint&&!credit)||(cashHint&&!preview)||balances.length!==allocations.length||balances.some(value=>!value)){
              if(comparison)comparison.hidden=true;
              staleDecision=true;
              submit.disabled=true;
              for(const hint of allocations)hint.textContent="원전표 미결 잔액 재확인 필요";
              if(cashHint)cashHint.textContent="장부 잔액 재확인 필요";
              decisionHint.textContent="전표가 변경되었습니다. 장부에서 다시 조회하세요.";
              status.textContent="";
              const changedEntry=rows.find(e=>e.id===selected?.id)?.id||head.id;
              $("moneyError").textContent=decisionHint.textContent;
              showChangedDecision({changedEntry,message:decisionHint.textContent});
              return;
            }
            allocations.forEach((hint,i)=>{hint.innerHTML=highlightWon(esc(balances[i]));});
            if(comparison){
              if(!groupField)comparison.textContent=individualPlanText(head,original,fresh.finance.books);
              comparison.hidden=false;
            }
            if(cashHint)cashHint.innerHTML=highlightWon(esc(preview));
            if(creditHint)creditHint.innerHTML=originalMoneyHTML(credit);
            if(resumeDecision&&!$("moneyReload"))submit.disabled=false;
            resumeDecision=false;
          }else{
            const latest=fresh.finance.entries;
            if(updated.some(b=>b.balance==null)||!uniqueEntryIds(latest))throw new Error();
            updateDraft(snapshot,latest);
          }
          status.textContent=creditHint?"반품 잔액 갱신 완료 · 다른 초안 반영":"장부 잔액 갱신 완료 · 확정 기준";
        }catch{
          status.classList.add("baljuWarning");
          if(decisionHint){
            if(cashHint)cashHint.textContent="장부 잔액 확인 불가";
            if(creditHint)creditHint.textContent="반품 잔액 확인 불가";
            for(const hint of allocations)hint.textContent="원전표 미결 잔액 확인 불가";
            status.textContent="잔액을 다시 갱신한 뒤 "+decisionLabels[op]+"하세요. 입력 내용은 유지됩니다.";
          }else status.textContent="잔액을 확인하지 못했습니다. 장부 잔액을 다시 갱신하세요.";
        }finally{
          reload.disabled=staleDecision;
        }
      };
    }
  }
  function openSettlementDecision(op){
    const group=settlementRows(selected),head=group[0];
    if(!canWrite()||dialog.open||writing||!head||head.id!==selected.settlement_group)return;
    const name=settlementName(head),action="전체 "+name+" "+({post:"확정",discard:"폐기",reverse:"취소"})[op];
    const preview=voucherDecisionPreview(db.finance.books,group,op);
    const allocationText=allocationDecisionText(group,selected.id);
    const outside=group.filter(e=>!visibleLines.has(lineKey(e.id,selected.factor)));
    const scopeText=allocationScopeText(outside);
    const original=entries.get(head.target_id);
    const comparison=settlementPlanReview(head,original);
    const selectedBook=books.find(b=>b.id===head.book_id);
    payload={op,request:requestKey(),actor:db.actor,entry:selected.id,settlementGroup:head.id};
    $("moneyTitle").textContent=action;
    $("moneyFields").innerHTML=`<p>${esc(head.trade_date)} · ${esc(head.party)} · ${esc(head.party_code)}</p>
      <p data-settlement-book>결제장부　${head.payment_method?paymentNames[head.payment_method]+" · ":""}${esc(selectedBook?bookLabel(selectedBook):head.book)} · ${esc(head.memo)}</p>
      ${slipNoteSummary(head)}
      ${comparison?`<p data-plan-comparison class="${head.payment_method===original.payment_plan.method&&head.book_id===original.payment_plan.book?"priceNote":"baljuWarning"}">원전표 결제 예정 · ${esc(planLabel(original))} / ${esc(comparison)}</p>`:""}
      ${allocationText?`<p class="priceNote" data-allocation-summary>${highlightWon(esc(allocationText))}</p>`:""}
      ${scopeText?`<p class="baljuWarning" data-allocation-scope role="status">${highlightWon(esc(scopeText))}</p>`:""}
      <div class="manualReview">${group.map(e=>{
        const target=entries.get(e.target_id);
        return `<section>
        ${allocationText&&e.id===selected.id?'<small data-selected-allocation>선택한 배정</small>':""}
        ${outside.includes(e)?'<small class="baljuWarning" data-outside-allocation>조회 범위 밖</small>':""}
        <strong>${esc(target?.voucher_ref?recentVoucherLabel(target):e.target)} · ${esc(products.get(target?.sku_id)||target?.memo)}</strong>
        ${sourceStockLine(sourceStock(target,e))}
        <div>${name} 전표 ${esc(e.reference)} ${reviewHistoryLink(e)}</div><b data-group-amount>${amountHTML(e.gross,true)}</b>
        ${settlementBalanceLine(e,op)}
      </section>`}).join("")}</div>
      ${groupAmountTotal(name+" 합계",settlementTotal(group))}
      ${preview?`<p class="priceNote" data-cash-preview>${highlightWon(esc(preview))}</p>`:""}
      ${op==="reverse"?reversalFields(db.finance,group,payload):""}
      <p>${op==="discard"?"결제 초안만 폐기합니다.":op==="post"?"장부와 미결 잔액에 반영합니다.":"취소일에 결제 금액을 되돌립니다."}
      모든 품목을 함께 처리하며 재고 변동과 실제 이체는 없습니다.</p>`;
    bindDraftControls(false);
    bindBalanceRefresh(op,group);
    form.oninput=bindPeriodCheck(head);
    form.oninput?.();
    $("moneyError").textContent="";
    $("moneySubmit").textContent=action;
    dialog.showModal();
    $("moneyClose").focus();
  }
  function bindManualStockReview(review,group,op){
    const single=group.length===1;
    const sections=single?[review]:[...review.querySelectorAll(":scope > section")];
    const hints=sections.map(section=>section.querySelector(".stockPreview"));
    if(!hints.some(Boolean)||op==="discard")return;
    const reload=document.createElement("button"),status=document.createElement("small");
    const warnings=document.createElement("p");
    reload.type="button";
    reload.dataset.refreshManualStock="";
    reload.textContent="재고 다시 조회";
    status.setAttribute("role","status");
    warnings.className="baljuWarning";
    (single?hints[0]:review).before(reload,status,warnings);
    function updateWarnings(){
      warnings.replaceChildren();
      hints.forEach((hint,i)=>{
        if(!hint?.hasAttribute("data-shortage"))return;
        if(!warnings.childElementCount)warnings.textContent="재고 확인이 필요한 품목 ";
        const jump=document.createElement("button");
        jump.type="button";
        jump.textContent=(i+1)+"번";
        jump.dataset.stockReviewLine=String(i);
        hint.tabIndex=-1;
        jump.onclick=()=>hint.focus();
        warnings.append(jump," ");
      });
      warnings.hidden=!warnings.childElementCount;
    }
    updateWarnings();
    reload.onclick=async()=>{
      if(writing||reload.disabled||$("moneyReload"))return;
      const submit=$("moneySubmit"),paused=!submit.disabled;
      reload.disabled=submit.disabled=true;
      status.textContent="재고 조회 중…";
      try{
        const fresh=await api();
        if(!dialog.open||!form.contains(reload))return;
        if(fresh.actor!==db.actor||!["erp_finance_view","erp_finance_write","erp_view","erp_manage"]
          .every(p=>fresh.permissions.includes(p)))throw new Error();
        const rows=new Map(fresh.finance.entries.filter(e=>single?e.id===group[0].id:e.manual_group===group[0].manual_group).map(e=>[e.id,e]));
        const fields=["state","kind","party_id","target_id","manual_group","manual_stock_id","sku_id","quantity","price","tax","gross","balju_line","movement_id"];
        if(rows.size!==group.length||group.some(row=>{
          const now=rows.get(row.id);
          return !now||now.reversal_id||now.balju_link||fields.some(k=>now[k]!==row[k]);
        })){
          const message="전표가 변경되었습니다. 장부에서 다시 조회하세요.";
          status.textContent=message;
          showChangedDecision({changedEntry:selected.id,message});
          return;
        }
        // Validate every preview before replacing any of them. Keep price checks and reversal fields intact.
        const updates=hints.map((hint,i)=>{
          if(!hint)return;
          const row=group[i],stock=fresh.stock.find(s=>s.id===row.manual_stock_id);
          const previous=db.stock.find(s=>s.id===row.manual_stock_id);
          const html=stockReview(rows.get(row.id),op==="reverse",fresh);
          if(!html||stock.warehouse!==previous.warehouse||stock.unit!==previous.unit)throw new Error();
          return html;
        });
        const specs=currentProductSpecs(fresh);
        updates.forEach((html,i)=>{
          const spec=sections[i].querySelector("[data-decision-spec]");
          if(spec)spec.outerHTML=decisionSpec(group[i],specs);
          if(!html)return;
          hints[i].outerHTML=html;
          hints[i]=sections[i].querySelector(".stockPreview");
        });
        updateWarnings();
        status.textContent="재고 조회 완료 · 처리 시 다시 확인합니다.";
      }catch{
        status.textContent="재고 조회 실패 · 이전 조회 수량입니다.";
      }finally{
        if(dialog.open&&form.contains(reload)&&!$("moneyReload")){
          reload.disabled=false;
          if(paused)submit.disabled=false;
        }
      }
    };
  }
  function openManualDecision(op){
    const group=manualRows(selected);
    if(!canWrite()||dialog.open||writing||!wholeGroup(group,op==="reverse"?"posted":"draft"))return;
    const total=group.reduce((n,e)=>n+BigInt(e.gross),0n);
    const tax=group.reduce((n,e)=>n+BigInt(e.tax),0n);
    const head=group[0];
    const action=(head.voucher_ref?"전표 ":group.length+"건 전체 ")+({post:"확정",discard:"폐기",reverse:"취소"})[op];
    const catalog=new Map(db.finance.products.map(p=>[p.id,p]));
    const quantities=manualQuantityReview(group,catalog,head.kind,op);
    const splits=quantities&&op!=="discard"&&group.some(e=>e.manual_stock_id)?
      manualWarehouseSplits(group,catalog,new Map((db.stock||[]).map(s=>[s.id,s]))):[];
    // Compare the aliases actually applied, even if the book has since changed.
    const shared=sharedAliasSkus(group.filter(e=>e.private_basis).map(e=>({
      sku_id:e.sku_id,alias:e.private_alias,active:true
    })));
    payload={op,request:requestKey(),actor:db.actor,manualGroup:head.id,manualTotal:Number(total),
      manualLines:group.map(e=>({id:e.id}))};
    $("moneyTitle").textContent=kinds[head.kind]+" · "+action;
    $("moneyFields").innerHTML=`<p>${esc(head.trade_date)} · ${esc(head.party)} · ${esc(head.party_code)}</p>
      <div class="manualReview">${group.map((e,i)=>`<section>
        <strong>${esc(voucherNumber(e))} · ${esc(products.get(e.sku_id))}</strong> ${reviewHistoryLink(e)}
        ${decisionSpec(e)}
        ${e.private_basis&&shared.has(e.sku_id)?'<p class="baljuWarning" data-shared-basis>동일 별칭 · '+
          esc(appliedPrivateName(e))+' · 품목코드와 수량을 확인하세요.</p>':""}
        <div>${esc(e.memo)}</div>
        ${manualLineAmounts(e)}
        <b data-group-amount>${amountHTML(e.gross,true)}</b>
        ${op==="discard"?"재고 미반영":esc(movement(e,op==="reverse",catalog.get(e.sku_id)?.unit))}
        ${itemNoteSummary(e)}
        ${op==="discard"?"":stockReview(e,op==="reverse")}
        ${op==="post"?priceReview(e,payload.manualLines[i],i):""}
      </section>`).join("")}</div>
      ${slipNoteSummary(head)}
      ${quantities?`<p class="manualQuantities">${esc(quantities)}</p>`:""}
      ${splits.map(text=>`<p class="manualQuantities" data-warehouse-split>${esc(text)}</p>`).join("")}
      <p data-group-breakdown>공급가 ${amountHTML(total-tax,true)} · 세액 ${amountHTML(tax,true)}</p>
      ${groupAmountTotal("합계",total)}
      ${op==="post"?planReview(head,group,total):""}
      ${op==="reverse"?reversalFields(db.finance,group,payload):""}
      <p>${op==="discard"?"함께 입력한 초안을 모두 폐기합니다.":op==="post"?
        "품목별로 지정한 재고를 반영합니다. 확정 후에는 취소 전표로만 정정할 수 있습니다.":
        "취소일에 모든 전표의 금액과 재고 변동을 되돌립니다."} 한 건이라도 처리할 수 없으면 전체를 중단합니다.</p>`;
    const review=$("moneyFields").querySelector(".manualReview");
    bindManualStockReview(review,group,op);
    bindDraftControls(false);
    form.oninput=bindPeriodCheck(head);
    form.oninput?.();
    $("moneyError").textContent="";
    $("moneySubmit").textContent=action;
    dialog.showModal();
    $("moneyClose").focus();
  }
  async function openCurrentCopy(){
    const original=entries.get(selected?.id),cash=isCash(),snapshot=db;
    const button=view.journalEntry?$("dayCopyCurrent"):$("finDetail")?.querySelector('[data-fin="copySlip"]');
    if(!original||!button||button.disabled||!copyableSlip(original,cash))return;
    const label=button.textContent,held=document.activeElement===button;
    button.disabled=true;
    button.textContent="확인 중…";
    let fresh;
    try{
      fresh=await api();
    }catch{
      // Never seed a new draft from a cached row when verification failed.
    }finally{
      button.textContent=label;
      button.disabled=false;
    }
    // The tab may have been hidden without detaching its controls.
    if(!button.getClientRects().length||db!==snapshot||selected?.id!==original.id||
      writing||document.querySelector("dialog[open]"))return;
    if(held&&document.activeElement===document.body)button.focus({preventScroll:true});
    const error=fresh?copySourceError(fresh,snapshot,original,cash):"원전표를 확인하지 못했습니다. 다시 시도하세요.";
    if(error){
      missingSource(error);
      $("notice").scrollIntoView({block:"nearest"});
      return;
    }
    openForm("copySlip",{original,copyReturns:cash?null:returnAllocations(fresh.finance.entries),
      copyBooks:cash?fresh.finance.books:null});
  }
  function checkPeriod(op="refresh",report=false){
    const warning=area.querySelector("#ledgerPeriodWarning");
    if(!warning||view.journalEntry||!ledgerPeriodActions.has(op))return true;
    const from=area.querySelector("#from"),to=area.querySelector("#to");
    const issue=ledgerPeriodError(op,from,to);
    warning.hidden=!issue;
    warning.textContent=issue?.message||"";
    from.setAttribute("aria-invalid",String(issue?.field==="from"));
    to.setAttribute("aria-invalid",String(issue?.field==="to"));
    if(!issue)return true;
    if(report){
      const field=issue.field==="from"?from:to;
      field.setCustomValidity(issue.message);
      field.reportValidity();
      field.setCustomValidity("");
    }
    return false;
  }

  function open(op,shipment,source,favorite=null,recoveryId=null) {
    if(!area.hidden&&$("finRetry"))return;
    // Linked imports and movements supply their own source date.
    if(!shipment&&!source&&!checkPeriod(op,true))return;
    if(op==="copySlip")return openCurrentCopy();
    return openForm(op,{shipment,source,favorite,recoveryId});
  }
  // Disabling the focused lookup button would route Shift+Esc to the page.
  function holdLookupFocus(button){
    const held=document.activeElement===button;
    if(held)dialog.focus({preventScroll:true});
    return (target=button)=>{
      if(held&&dialog.open&&button.isConnected&&document.activeElement===dialog)
        target.focus({preventScroll:true});
    };
  }
  function openForm(op,{shipment,shipmentDay,source,favorite,original,copyReturns,copyBooks,selection,recoveryId,fromMoves,quickDay,quickPicker,dateNotice,fastEntry,statementCopy,previousDraft,continuedAuto}) {
    if(op==="voucherSettle")return openVoucherSettlement();
    if(selected?.settlement_group&&["post","reverse","discard"].includes(op))return openSettlementDecision(op);
    if(selected?.voucher_ref&&["post","reverse","discard"].includes(op))return openManualDecision(op);
    if(op==="manualStatement"){
      if(!canWrite()||!selected)return;
      const rows=selected.kind==="sale"?manualPrintRows(all,selected):statementVoucherRows(all,selected);
      if(rows.length)journalStatements(db,rows,api);
      return;
    }
    if(op==="printVoucherLine"){
      if(!selected?.voucher_ref)return;
      const line=manualPrintRows(all,selected).find(row=>row.id===selected.id);
      if(line)journalPrint(db,[line],line,{from:line.effective_on,to:line.effective_on,currentOnly:true});
      return;
    }
    if(op==="manualPrint"){
      const rows=manualPrintRows(all,selected);
      if(rows.length)journalPrint(db,rows,selected,{from:selected.trade_date,to:selected.trade_date,manual:true});
      return;
    }
    if(op==="manualPost")return openManualDecision("post");
    if(op==="manualReverse")return openManualDecision("reverse");
    if(op==="manualDiscard")return openManualDecision("discard");
    if(op==="history"&&selected)return showEntryHistory(db,api,selected.id);
    if(op==="partyInfo"&&!isCash())return partyInfo(db,api,view.scope||selected?.party_id,refresh);
    if(op==="cashInfo"&&isCash())return cashBookInfo(db,view.scope||selected?.book_id,api,refresh);
    if(op==="privateItems"&&!isCash())return privateItemBook(db,source||view,api,refresh);
    if(op==="discarded")return discardedPreview(db,api);
    if(op==="bookSummary")return balancePreview(db,all,isCash(),view,api);
    if(op==="balanceCheck")return balanceCheck(db,api,isCash(),view.scope);
    if(op==="categories")return categoryRegister(db,api,refresh);
    if(op==="descriptions")return descriptionBook(db,api,isCash()?"expense":"sale");
    if(op==="memos")return slipMemos(db,api,view,isCash()?"book":"party");
    if(op==="inOutStatus")return inOutStatus(db,view,isCash()?"cash":"party");
    if(op==="printLedger"&&!isCash())return printLedger();
    if(op==="cashPeriod"&&isCash())return periodCashReport(db,view,view.scope||"");
    if(op==="printCash"&&isCash()){
      if(view.drafts||!rows.length){
        $("notice").classList.remove("success");
        $("notice").textContent="인쇄할 확정 입출금 내역을 조회하세요.";
        return;
      }
      const current=[...rows].reverse();
      return journalPrint(db,current,selected,{cash:true,from:view.from,to:view.to,
        cashSearch:!!view.query.trim()||Object.values(view.filters||{}).some(Boolean),
        cashPeriod:printableCashPeriod(all,view,current,books.find(b=>b.id===view.scope))});
    }
    if(op==="itemReport"&&!isCash())return itemReport(db,{party:view.scope,from:view.from,to:view.to});
    if(op==="bank"){
      if(!books.length){$("notice").textContent="입출금 장부를 먼저 등록하세요.";return;}
      return bank(view.scope);
    }
    if(op==="outstanding")return outstanding(()=>db,focusEntry,api,refresh);
    if(op==="profit"&&!isCash())return profitReport(db,view,focusEntry);
    if(op==="plan"&&selected)return planEditor(db,selected,api,refresh);
    if(op==="register"&&!isCash())return statementRegister(db,view,api,refresh,null,null,{
      prepare:sales=>canWrite()&&!isCash()&&statementCopySource(db,sales),
      verify:statementCopyError,
      open:lines=>openForm("copySlip",{original:lines[0],statementCopy:lines})
    });
    if(op==="documents")return documents(db,view,api);
    if(op==="alerts"||op==="payAlerts")return outstanding(()=>db,focusEntry,api,refresh,op==="alerts"?"sale":"purchase");
    if(op==="balju")return balju.open();
    if(op==="compare")return openComparison();
    if(op==="statement")return statement(db,selected,api,refresh);
    if(op==="originalStatement"){
      const sale=linkedStatementSale(selected);
      if(sale)return statement(db,sale,api,refresh);
      return;
    }
    if(!canWrite()||dialog.open) return;
    if(op==="quickTrade"||op==="favorite"){
      if(op==="favorite"&&!copyableSlip(selected,isCash()))return;
      // Only the journal uses a temporary, unfiltered view. Never change a ledger tab's scope.
      const switchBook=view.journalEntry&&op==="quickTrade"?(day,notice)=>{
        mode=isCash()?"ledger":"cash";
        openForm("quickTrade",{quickDay:day,dateNotice:notice});
      }:null;
      return quickTrade(db,isCash(),op==="favorite"?selected:null,id=>entries.get(id),
        (row,quickDay,fastEntry,review)=>openForm("copySlip",{favorite:row,quickDay,fastEntry,...review}),
        (kind,quickDay,quickPicker)=>openForm(kind,{quickDay,quickPicker}),products,{api,switchBook,date:quickDay||view.journalDay,dateNotice,
          scopeId:view.journalEntry?null:view.scope});
    }
    if(op==="useCredit")return useCredit(selected);
    if(op==="terms")return paymentTerms(db,view.scope,api,refresh);
    if(op==="party")return openParty();
    if(!isCash()&&quickDay&&(op==="payment"||op==="receipt"))return chooseQuickSettlement(op,quickDay,null,quickPicker);
    if(op==="sale_return"||op==="purchase_return")return chooseOriginal(op,quickDay,null,quickPicker);
    quickPicker?.close();
    let r=original||favorite||selected;
    if(op==="settle"&&!quickDay){
      const warning=settlementSourceBlock(db.finance,r?.kind==="sale"?"receipt":"payment",r?.party_id,kstDate(),r?.id);
      if(warning)return missingSource(warning);
      r=openTrades(db.finance.entries,kstDate()).find(row=>row.id===r?.id);
      if(!r||r.free<=0n){
        $("notice").classList.remove("success");
        $("notice").textContent="배정 가능한 잔액이 없습니다. 원전표의 수금·지급 및 반품 초안을 확인하세요.";
        return;
      }
      // Keep the direct ledger's field order when returning from the source picker.
      selection??={id:r.id,kind:r.kind==="sale"?"receipt":"payment",order:"default",ledgerDay:kstDate(),
        query:r.reference&&!r.reference.includes('"')?'전표행번호:"'+r.reference+'"':""};
      selection.ledgerParty=r.party_id;
    }
    const copying=op==="copySlip";
    if(copying){
      if(source||shipment||!copyableSlip(r,isCash()))return;
      op="add";
    }
    const quickCash=isCash()&&(op==="income"||op==="expense");
    const scope=fromMoves?fromMoves.party:view.scope;
    const preset=copying?r.kind:source?.side||(shipment?"sale":(trades.includes(op)||quickCash)?op:db.parties.find(p=>p.id===scope)?.trade_side);
    if(trades.includes(op)||quickCash)op="add";
    const connected=op==="settle"||op==="credit";
    const quickPayment=op==="settle"&&!!quickDay;
    const choices=connected?[op==="credit"?r.kind+"_return":r.kind==="sale"?"receipt":"payment"]:
      isCash()?["income","expense"]:trades;
    const draft=["add","settle","credit"].includes(op);
    const multiCopy=statementCopy?.length>1;
    const manual=draft&&!source&&!shipment&&!fromMoves&&(!copying||multiCopy)&&op!=="settle";
    const bookFirst=quickPayment||(manual&&op==="add");
    // Use the same numbers in direct ledger entry and the daybook. Linked
    // returns and settlements retain the single kind fixed by their source.
    const quickChoices=bookFirst&&choices.length>1?
      [...choices].sort((a,b)=>tradeNumber(a)-tradeNumber(b)):[];
    const direct=manual&&(!connected||!r.movement_id&&!r.balju_line&&!r.balju_link);
    const needsBook=op==="settle"||op==="add"&&isCash();
    const allowStock=draft&&!needsBook&&!source&&!shipment&&canMove()&&
      (!connected||r.sku_id&&!r.movement_id&&!r.balju_line&&!r.balju_link);
    const initial=choices.includes(preset)?preset:choices[0];
    const noBook=needsBook&&!books.length;
    if(noBook){
      $("notice").textContent=view.journalEntry&&quickCash?
        "입금·출금 전에 ‘입출금 장부 등록’을 눌러 장부 별칭과 기초잔액을 등록하세요.":
        "입출금 장부에서 장부를 먼저 등록하세요.";
      $("notice").classList.remove("success");return;
    }
    let recoveries=[],previousRecovery,initialRecovery;
    const recoveryOptions=selected=>opts(recoveries.map((m,i)=>[
      m.action_id,(i+1)+". "+m.moved_on+" · "+m.line_ref+" · 잔여 "+m.free+
        (recoveries.length>1?" · 등록 "+historyTime(m.created_at):"")
    ]),selected);
    if(op==="credit"&&returnRoom(r)<=0){
      $("notice").classList.remove("success");
      $("notice").textContent="반품 초안과 확정 내역을 제외하면 남은 수량이 없습니다.";
      return;
    }
    if(op==="credit"&&r.movement_id){
      recoveries=recovery().choices(r.movement_id,recoveryId);
      initialRecovery=initialRecoveryFor(recoveries,r.id,selection?.preferredRecovery);
      if(!recoveries.length){
        $("notice").classList.remove("success");
        $("notice").textContent="연결할 회수 잔량이 없습니다. 주문 화면과 반품 초안을 확인하세요.";return;
      }
    }
    // Protect linked drafts too, without enabling manual overrides on imported lines.
    // Copies opened from a ledger use the same protected entry path as the daybook.
    const copyDate=copying&&!favorite;
    // F9 keeps its own date and entry order but shares the single-item checks.
    // Multi-line statements already use the manual item editor.
    const copyCharge=copying&&!needsBook&&!multiCopy?copiedChargeSummary(r):"";
    const copyReview=copying&&!needsBook&&!multiCopy;
    const canResetTradeDate=(direct||copyDate)&&!connected&&!needsBook;
    const protectInput=manual||quickPayment||copyDate||statementCopy||Boolean(shipment||source);
    const journalDay=direct&&view.journalEntry&&!quickDay&&view.journalDay;
    const regular=direct&&!connected&&!view.journalEntry&&!quickDay&&!copying;
    const lastDay=regular&&view.lastManual?.savedOn===kstDate()&&
      ledgerEntryDay(entries.get(view.lastManual.id),scope,initial,db.actor,db.finance.closedPeriods);
    let carried=!!lastDay;
    const dateLabel=copying?"복사 일자":"거래일";
    const date=slipDateField(dateLabel,
      statementCopy?kstDate():shipmentDay||shipment?.moved_on||fromMoves?.day||quickDay||selection?.ledgerDay||journalDay||lastDay||kstDate());
    const code=requestKey();
    payload={op:draft?"draft":op==="book"?"cash_book":op,request:code,actor:db.actor};
    if(draft&&quickDay)payload.quickEntry=true;
    const action={book:"장부 등록",post:"장부 확정",reverse:"전표 취소",discard:"초안 폐기",unlink_balju:"연결 해제"}[op]||"초안 저장";
    let html="";
    if(op==="book"){
      html=field("name","장부 별칭","text","",40)+field("date","기초 기준일","date",kstDate())+
        field("opening","기초잔액","number",0)+"<p>계좌번호 대신 구분할 수 있는 별칭을 입력하세요. 등록 즉시 기초잔액에 반영됩니다.</p>";
    } else if(draft){
      if(!needsBook&&!db.parties.length){
        $("notice").textContent="거래처를 먼저 추가하세요.";return;
      }
      const kindOptions=quickChoices.length?quickChoices.map(k=>[k,tradeNumber(k)+". "+kinds[k]]):
        choices.map(k=>[k,kinds[k]]);
      const accountHint=direct&&needsBook&&op==="add"?
        '<small data-cash-account aria-live="polite"></small><small data-cash-retained role="status" class="baljuWarning" hidden></small>':
        op==="credit"||direct&&op==="add"?'<small data-trade-account aria-live="polite"></small>':"";
      const kindSelect='<label>거래 구분<select name="kind">'+opts(kindOptions,initial)+'</select>'+accountHint+'</label>';
      const kindField=direct&&op==="add"&&!copying&&db.permissions.includes("erp_finance_view")?
        '<div class="entryBook">'+kindSelect+'<button type="button" data-entry-memo aria-haspopup="dialog">거래 메모</button></div>'+
        '<small data-entry-memo-status role="status" hidden></small>':kindSelect;
      const dateInput=direct||op==="settle"||copyDate||shipment||recoveries.length?slipDateEntry(date):date;
      html=dateInput+(bookFirst?"":kindField);
      if(shipment||op==="credit"||journalDay||lastDay||canResetTradeDate)html+='<div class="movementDate" hidden><small role="status"></small><button type="button"></button></div>';
      html+=needsBook?'<p class="baljuWarning" data-cash-date role="status" hidden></p>':
        periodReviewFields;
      if(connected){
        Object.assign(payload,{target:r.id,party:r.party_id});
        if(recoveries.length)html+='<label>회수 내역<select required name="movement">'+
          recoveryOptions(initialRecovery.action_id)+'</select></label>';
        const balanceLabel=op==="credit"?(r.kind==="sale"?"미수금":"미지급금"):"잔여";
        html+=`<p>원전표 ${esc(recentVoucherLabel(r))} · ${esc(r.party)} · ${esc(r.party_code)} · ${balanceLabel} <span data-original-balance>${amountHTML(r.remaining,true)}</span></p>`;
        if(op==="credit")html+=`<small class="priceNote" data-return-original>원수량 ${money(r.quantity)} · ${originalMoneyHTML(returnOriginalAmounts(r))}</small>`;
        if(r.voucher_ref)html+=`<p class="priceNote">선택 품목 ${esc(products.get(r.sku_id))}에만 반영합니다.</p>`;
        if(selection)html+='<button type="button" id="reselectOriginal">원전표 다시 선택</button>'+
          (op==="credit"?'<small data-return-no-source role="status" hidden>현재 선택할 수 있는 원전표가 없습니다. 입력 내용은 유지됩니다. 반품 잔여를 다시 조회하세요.</small>':"");
        if(currentSpecs.has(r.sku_id))html+=`<p class="priceNote" data-current-spec>${esc(currentSpecs.get(r.sku_id))}</p>`;
        html+='<template data-source-note-slot></template>'+originalNotes(r);
        if(op==="credit"){
          if(products.has(r.sku_id))html+='<button type="button" id="voucherItemHistory" aria-haspopup="dialog" aria-keyshortcuts="F8" title="수량·세액 칸에서 F8로 조회">품목 거래내역 (F8)</button>';
          const pending=returnDraftHint(r,entries.values(),pendingByTarget.get(r.id));
          if(pending)html+=`<small class="priceNote" data-pending-allocation>기존 초안 · ${originalMoneyHTML(pending)}</small>`;
        }
        if(lookupOrder(r))html+=`<p data-source-order>${esc(lookupOrder(r))}</p>`;
        if(op==="credit")html+=dispatchReturnHTML(r,db.finance.entries,false);
        if(op==="settle"){
          html+=`${settlementAccountHint(initial)}${settlementPartyHint(r)}
          <p class="priceNote" data-settlement-available>${originalMoneyHTML(availableSettlement(initial,r.free,r.draft))}</p>`;
        }
      }else if(!needsBook) html+=select("party","거래처",partners(initial),scope)+
        '<small data-entry-party aria-live="polite"></small>';
      if(connected||!needsBook)html+='<button type="button" data-slip-party-info aria-haspopup="dialog" hidden>거래처 정보</button>';
      if(needsBook)html+=select("book","입출금 장부",
        paymentBookOptions(books,db.finance.partyPrimaryBooks,op==="settle"?r.party_id:null),isCash()?view.scope:"");
      html+='<small data-slip-balance aria-live="polite" title="현재 잔액은 조회 시점까지 확정과 취소를 반영합니다. 예상 잔액에는 입력 중인 한 건만 추가로 반영합니다." hidden></small>';
      if(bookFirst)html+=kindField;
      if(!connected&&!needsBook&&!source&&!shipment)html+='<label>거래 항목<select name="costType" title="Space로 목록 열기 · Enter로 다음 칸 이동">'+
        opts([["","상품"],...Object.entries(costs)],"")+'</select></label>';
      if(!connected&&!needsBook)html+='<label>품목<select name="sku"><option value="">수기 입력 · 단가 비교 제외</option>'+
        opts([...products])+'</select></label>'+(!source&&!shipment?
          '<button type="button" id="findItem" aria-keyshortcuts="F2 F5 F12" title="품목 찾기 (F2 · F5 또는 품목·수량 칸에서 F12)">품목 찾기</button> <button type="button" id="pickPrivate" hidden>전용품목 선택</button> '+
          '<button type="button" id="voucherItemHistory" aria-keyshortcuts="F8" title="품목·수량·단가·세액 칸에서 F8로 조회" hidden>품목 거래내역 (F8)</button>':"")+'<div id="priceInfo" hidden></div>';
      if(direct&&!needsBook&&!connected&&db.permissions.includes("erp_view"))
        html+='<details class="priceNote" data-slip-product hidden><summary>품목 정보</summary><div></div></details>';
      const reference=field("reference","전표번호")+(direct?
        '<label class="priceCheck autoReference"><input type="checkbox" data-auto-reference>빈칸이면 전표번호 자동 부여</label>':"");
      const priceField=needsBook?field("price","금액 (원)","number",connected?r.remaining:""):
        field("price","단가 (세별도)","number",connected?r.price:"");
      const editable=(manual||copyReview||(copying&&needsBook))&&op==="add"&&!connected;
      const amountField=editable?'<div class="priceEntry">'+priceField+
        '<button type="button" id="pricePad" aria-haspopup="dialog" tabindex="-1">계산기</button></div>':priceField;
      const amounts=needsBook?amountField:field("qty",'<span data-qty-label>수량</span>',"number",shipment?.quantity||initialRecovery?.free||1)+
        amountField+field("tax","세액 (원)","number",0)+(op==="credit"?
          '<div class="totalCheck" data-return-total role="status"><strong id="gross"></strong><small></small>'+
          '<span data-return-remainder hidden></span>'+
          '<button type="button" data-return-limit hidden></button><button type="button" data-return-draft-limit hidden></button>'+
          '<button type="button" data-return-tax hidden></button></div>':"");
      const zeroTax=quickDay?'<button type="button" id="zeroQuickTax" hidden>세액 0원 입력 (Enter)</button>':"";
      const total=op==="credit"?"":editable&&!needsBook?
        '<div class="lineAmounts"><small data-line-breakdown hidden></small><p id="gross"></p>'+zeroTax+'<button type="button" id="calculateAmounts" aria-haspopup="dialog" aria-keyshortcuts="F4" title="수량·단가·세액 칸에서 F4로 계산"></button></div>':
        '<p id="gross"></p>';
      const referenceLast=manual||quickDay||shipment||source||copyDate||statementCopy;
      const sourceTotal=source?'<div class="totalCheck" data-source-check><strong></strong><small></small><div role="status"></div></div>':"";
      const memoField=field("memo","품목 · 적요","text",shipment?shipment.line_ref:connected?r.memo:"",160);
      const memo=direct?'<div class="memoEntry">'+memoField+
        '<button type="button" tabindex="-1" id="findDescription" title="적요 찾기 (F12)" aria-label="적요 찾기">찾기</button>'+
        '<button type="button" tabindex="-1" id="lockDescription" title="적요 고정·해제 (Alt+L)" aria-label="적요 고정">고정</button></div>':memoField;
      // The quick grid places the description before the amounts, unlike the full slip.
      const memoNumber=quickDay&&direct?'<button type="button" id="memoNumber" data-memo-number aria-live="polite" tabindex="-1" hidden></button>':"";
      html+=quickDay?memo+memoNumber+amounts+total:(referenceLast?amounts+sourceTotal:reference)+memo;
      if(!source&&!shipment){
        const groups=(db.finance.slipCategories||[]).filter(c=>!c.retired);
        html+='<label>거래범주<select name="slipCategory"><option value="">지정 안 함</option>'+
          opts(groups.map(c=>[c.id,categoryLabel(c)]))+'</select></label>';
      }
      if(!referenceLast)html+=amounts;
      if(manual&&op==="add"&&!needsBook){
        html+='<section class="paymentPlan">'+methodSelect()+
          select("planBook","결제장부",[],"")+'<small data-payment-hint aria-live="polite"></small>'+
          '<small class="priceNote" data-plan-balance aria-live="polite" hidden></small>'+
          '<button type="button" id="setDuePlan" tabindex="-1" aria-haspopup="dialog" aria-keyshortcuts="Control+M"></button>'+
          '<small id="dueSummary" aria-live="polite" hidden></small></section>';
      }
      if(referenceLast)html+=reference;
      html+=slipNoteInput;
      // Start individual copies at normal priority and use the destination's proof default.
      if(direct||(copying&&!favorite&&!statementCopy))html+='<label>자료중요도<select name="slipPriority">'+
        '<option value="normal">보통</option><option value="important">중요</option>'+
        '<option value="very_important">매우중요</option></select></label>'+
        '<div class="proofChoice"><label class="priceCheck"><input type="checkbox" name="noProof" aria-describedby="proofHint">증빙없음</label>'+
        '<small id="proofHint" aria-live="polite"></small></div>';
      if(source)html+='<div id="candidateNote" hidden><p class="baljuWarning"></p><div data-file-candidates></div><details hidden><summary></summary><div></div></details>'+
        '<label>별도 거래 사유<input name="separateReason" maxlength="160" placeholder="다른 거래인 경우만 입력"></label>'+
        '<div class="baljuWarning" data-reason-prompt hidden><span id="reasonPrompt" role="status">거래처·거래일 또는 전표 후보가 바뀌었습니다. 사유를 다시 확인하세요.</span> '+
        '<button type="button" data-review-reason>현재 사유 사용</button></div></div>';
      if(op==="credit")html+='<p id="returnSchedule" class="baljuWarning" role="status" hidden></p><div id="returnChoice" hidden><p id="creditInfo" role="status"></p>'+
        select("returnMode","결제분 처리",[["refund",r.kind==="sale"?"환불 · 출금 예정":"환불 · 입금 예정"],["carry","다음 거래 차감"]],"")+
        '<p>확정 후 거래처원장의 환불·차감 대기에서 처리합니다. 자동 이체는 없습니다.</p></div>';
      if(allowStock)html+='<label>확정 시 재고<select name="manualStock" aria-describedby="stockHint"></select></label><p id="stockHint" class="stockPreview" role="status"></p>';
      if(allowStock&&!connected)html+='<button type="button" data-draft-stock title="입력한 모든 품목의 창고 재고와 업체별 홀딩을 다시 조회합니다.">재고 다시 조회</button><small role="status" data-draft-status></small>';
      if(manual&&!connected&&!needsBook)html+='<button type="button" data-draft-links hidden title="장부의 전표번호와 발주모아·물류 연결 거래를 다시 읽어 입력한 품목과 대조합니다.">연결 거래 다시 조회</button><small role="status" data-link-status></small>';
      if(source||shipment)html+='<button type="button" data-draft-links title="장부의 전표번호와 이미 입력된 거래를 다시 대조합니다.">기존 전표 다시 조회</button>'+
        '<small role="status" data-link-status></small><p class="baljuWarning" data-origin-conflict role="status" hidden></p>';
      if(allowStock&&op==="credit"&&hasManualWarehouse(r))
        html+='<button type="button" data-use-origin-stock hidden>원전표 창고 선택</button>';
      if(allowStock&&manual&&op==="add")html+='<details class="priceNote" data-kit-requirements hidden><summary>세트 구성품별 소요량 · 현재 품목</summary><div class="stockPreview"></div></details>';
      if(!allowStock&&!needsBook)html+="<p>장부만 반영합니다. 재고는 물류에서 관리합니다.</p>";
      if(!quickDay)html+=total;
      if((manual||copyReview)&&op==="add"&&!needsBook)html+='<details class="totalCheck">'+
        '<summary>'+(copyReview?"새 거래 원본 합계 대조":"원본 합계 대조")+' <span>선택</span></summary>'+
        '<label>세액 포함 총액<input data-slip-review inputmode="numeric" placeholder="원본 금액 (원)" autocomplete="off" aria-describedby="totalCheckHelp"></label>'+
        '<small id="totalCheckHelp">총액, 세액 합계, 품목별 공급가를 따로 대조합니다. 빈칸은 건너뛰며 원본 금액은 저장하지 않습니다.</small>'+
        '<div role="status"></div>'+
        '<label>원본 세액 합계<input data-vat-review inputmode="numeric" placeholder="세액 합계 (0원 가능)" autocomplete="off" aria-describedby="totalCheckHelp vatCheckResult"></label>'+
        '<small id="vatCheckResult" data-vat-result aria-live="polite"></small>'+
        '<label hidden><span data-supply-label></span><input data-supply-review inputmode="numeric" placeholder="품목 공급가 (원)" autocomplete="off" aria-describedby="totalCheckHelp supplyCheckResult"></label>'+
        '<small id="supplyCheckResult" data-supply-result aria-live="polite"></small></details>';
      if(op==="add"&&!source&&!shipment&&(!copying||multiCopy)){
        // F9 uses its own input order but needs the same source checks as the journal.
        if(!needsBook&&!fromMoves)html+='<button type="button" id="lookupSaleStatements" aria-haspopup="dialog" hidden>거래명세서 내역</button> '+
          '<button type="button" id="lookupPurchaseLinks" aria-haspopup="dialog" hidden>발주모아 매입 연결 내역</button> ';
        if(!needsBook&&!fromMoves&&saleLookupAvailable(db))
          html+='<button type="button" id="lookupSaleOrders" aria-haspopup="dialog" hidden>수주·출고 내역</button> ';
        if(!needsBook&&!fromMoves)html+='<button type="button" id="addManualItem" aria-keyshortcuts="Insert" title="품목 입력란·목록 또는 결제방법·결제장부에서 Insert">다음 품목 추가 (Insert)</button> '+
          '<button type="button" id="bulkManualItems" aria-haspopup="dialog" aria-keyshortcuts="F2 F5 F12" title="전표 공통 입력란 또는 품목 목록에서 F2로 품목 추가 · 단가·세액에서는 F12도 가능 · 여러 품목일 때 F5로 목록 이동">품목 일괄등록</button> '+
          '<button type="button" id="sortManualItems" aria-haspopup="dialog" aria-keyshortcuts="Control+Backspace" title="품목 선택·목록에서 Ctrl+Backspace" hidden>순서 변경</button>'+
          '<button type="button" id="clearManualItems" aria-keyshortcuts="Alt+N" title="저장하지 않은 품목 목록 초기화 (Alt+N)" hidden>품목 목록 초기화</button>'+
          '<button type="button" id="previewManualItems" aria-haspopup="dialog" aria-keyshortcuts="F9" hidden>명세 미리보기 (F9)</button>'+
          '<label class="priceCheck" hidden><input type="checkbox" id="manualVoucher" checked>한 전표로 저장 · 해제하면 품목별로 분리</label>'+
          '<div id="manualLineDisplay" role="group" aria-label="품목 목록 표시" hidden><strong></strong><span data-slip-display></span></div>'+
          '<label hidden data-internal-note>품목 비고 · 내부용<input type="text" data-item-note maxlength="160" placeholder="이 품목에만 저장 · 명세서 제외"></label>'+
          '<button type="button" data-zero-exempt hidden title="선택한 면세 표시 품목의 빈 세액만 입력합니다. 단가와 비고는 유지합니다.">면세 품목 · 세액 0원 입력</button>'+
          '<button type="button" data-tax-note hidden title="세액은 변경하지 않고 내부 비고에만 입력합니다">면세 비고 입력</button>'+
          '<button type="button" data-exempt-notes hidden title="품목대장 면세 표시 중 세액이 비어 있거나 0원인 행만 적용합니다. 세액과 기존 비고는 유지합니다."></button>'+
          '<button type="button" data-blank-taxes="round" hidden title="품목별 계산 · 면세 표시와 입력된 세액은 유지합니다."></button>'+
          '<button type="button" data-blank-taxes="truncate" hidden title="품목별 계산 · 면세 표시와 입력된 세액은 유지합니다."></button>'+
          '<button type="button" data-blank-taxes="zero" hidden title="품목대장 면세 표시 중 빈 세액만 0원으로 채웁니다. 기존 세액과 비고는 유지합니다."></button>'+
          '<section id="manualItemList" hidden aria-label="품목별 초안" aria-keyshortcuts="F2 F5"></section>';
        html+='<div data-repeat-options><label class="priceCheck"><input type="checkbox" data-continue-entry'+(quickDay?' data-quick-repeat':'')+'>초안 저장 후 연속 입력</label>'+
          '<small>거래일·구분·'+(isCash()?"장부":"거래처")+'를 이어 받습니다. 전표번호는 매번 새로 지정합니다. 적요와 고정 상태는 다음 전표로 이어지지 않습니다.'+
          (allowStock?' 다음 전표의 품목과 재고 반영 창고는 다시 선택하세요.':'')+'</small>'+
          '</div><small class="slipKeys" data-slip-save-keys>'+slipSaveKeys(false,false)+'</small>';
        if(previousDraft)html+=previousDraftReview(db.finance.entries,previousDraft,products,
          allowStock?line=>movement(line,false,db.stock.find(s=>s.id===line.manual_stock_id)?.unit||""):undefined,planLabel);
      }
      if(copying&&entries.has(r.id))html+=reviewHistoryLink(entries.get(r.id),"복사 원본 이력");
      if(protectInput&&!quickDay)html+='<small class="slipKeys">금액·적요에서 Enter로 다음 칸 이동　·　전표번호에서 Enter로 입력 내용 확인</small>';
      if(direct)html+='<small class="slipKeys" data-slip-buttons>저장 버튼에서 <span>← 연속 저장 · </span>→ 닫기로 이동</small>';
      if(!direct&&protectInput)html+='<small class="slipKeys">Ctrl+Enter 초안 저장　·　Shift+Enter 저장 버튼으로 이동</small>';
      if(quickDay)html+='<small class="slipKeys">숫자 칸 전체 선택 시 ← → 칸 이동　·　↑ ↓ 값 유지</small>';
      if(protectInput)html+='<small class="slipKeys">Esc 입력 유지　·　Shift+Esc 저장하지 않고 닫기</small>';
    }else{
      payload.entry=r.id;
      const blockers=op==="reverse"?returnReversalLimits(r,db.finance.entries):{};
      const impact=!blockers.blocked&&["post","reverse"].includes(op)?returnImpactHTML(r.kind,r.gross,r.tax,op==="reverse",
        r.quantity,db.finance.products.find(p=>p.id===r.sku_id)?.unit):null;
      html=`<p>${esc(r.reference)}　${tradeLabel(r.kind,caption(r))}　${esc(r.trade_date)}</p>
        <p>${esc(r.party||"")}　${esc(r.book||"")}　${esc(r.memo)}</p>
        ${itemNoteSummary(r)}
        ${slipNoteSummary(r)}
        ${dispatchHTML(dispatchEvidence(r,db.finance.entries))}${bookingAdjustment(r)}
        ${r.slip_category?`<p>거래범주　${esc(voucherLabels(r))}</p>`:""}
        ${impact?`<div class="totalCheck" data-decision-total><strong>${impact.total}</strong><small>${impact.detail}</small></div>`:
          `<p data-decision-total><strong>${r.receipt_group?"선택한 전표 배정액":"합계"} ${amountHTML(r.gross,true)}</strong>${r.book_id?"":"<small>세액 "+amountHTML(r.tax,true)+" 포함</small>"}</p>`}`;
      if((op==="post"||op==="discard")&&r.manual_group&&!r.voucher_ref&&!r.settlement_group&&!r.receipt_group&&
          !r.balju_line&&!r.balju_link&&!r.movement_id&&manualRows(r).length>1){
        html+='<p class="priceNote" data-single-manual>선택한 전표만 '+(op==="post"?"확정":"폐기")+
          '합니다. 함께 입력한 다른 전표는 그대로 유지됩니다.</p>';
      }
      if(r.book_id&&!r.receipt_group&&!r.settlement_group){
        const actualBook=db.finance.books.find(b=>b.id===r.book_id);
        const original=entries.get(r.target_id);
        const comparison=individualPlanText(r,original,db.finance.books);
        if(comparison){
          const style=r.book_id===original.payment_plan.book?"priceNote":"baljuWarning";
          html+='<p data-plan-comparison class="'+style+'">'+esc(comparison)+'</p>';
        }
        const preview=cashBookPreview(actualBook,r.kind,r.gross,op);
        if(preview)html+='<p class="priceNote" data-cash-preview>'+highlightWon(esc(preview))+'</p>';
      }
      if(r.bank_ref)html+="<p>통장 거래번호 "+esc(r.bank_ref)+"　원전표 "+esc(r.target)+"</p>";
      if(blockers.blocked){
        html+='<p class="baljuWarning" data-return-schedule>'+esc(blockers.blocked)+'</p>'+
          '<div data-return-blockers>'+blockers.active.map(e=>reviewHistoryLink(e,
            (e.state==="draft"?"초안 ":"확정 ")+e.reference+" · "+money(e.gross)+"원 이력")).join(" ")+"</div>";
      }else if(impact){
        const original=entries.get(r.target_id),plan=db.finance.plans?.find(p=>p.entry_id===r.target_id);
        let notice=op==="reverse"?returnReversalSchedule(original,plan,r,db.finance.entries):
          returnScheduleText(original,plan,r.gross,r.credit_amount||0)||returnOutstandingPreview(original,r.gross,r.credit_amount||0);
        if(op==="post"&&r.state==="draft"&&notice){
          const pending=returnPendingPreview(original,r.gross,pendingByTarget.get(r.target_id),r.credit_amount||0);
          if(pending)notice+=" · "+pending;
        }
        if(notice)html+='<p class="baljuWarning" data-return-schedule>'+highlightWon(esc(notice))+'</p>';
      }
      if(r.return_mode)html+="<p>반품 처리　"+modeName(r)+" "+amountHTML(r.credit_amount,true)+" · "+
        (r.return_mode==="carry"?"차감 전표 별도 처리":"입출금 별도 처리")+"</p>";
      if(r.credit_source_id)html+="<p>반품 전표 "+esc(entries.get(r.credit_source_id)?.reference)+
        (r.target?" · 차감 전표 "+esc(r.target):" · 입출금 기록만 처리하며 이체하지 않습니다.")+"</p>";
      if(r.receipt_group){
        payload.group=r.receipt_group;
        const parts=db.finance.entries.filter(e=>e.receipt_group===r.receipt_group);
        const preview=voucherDecisionPreview(db.finance.books,parts,op);
        if(preview)html+='<p class="priceNote" data-cash-preview>'+highlightWon(esc(preview))+'</p>';
        html+='<p class="baljuWarning">일괄 수금 '+parts.length+"건, 총 "+money(parts.reduce((n,e)=>n+BigInt(e.gross),0n))+
          "원 전체를 함께 처리합니다.</p>"+parts.map(e=>`<section>${esc(e.target)}　${money(e.gross)}원
            ${reviewHistoryLink(e)}${settlementBalanceLine(e,op)}</section>`).join("");
      }else if(["post","reverse","discard"].includes(op)){
        if(!r.bank_ref&&r.target&&["receipt","payment"].includes(r.kind))html+="<p>원전표　"+esc(r.target)+"</p>";
        html+=settlementBalanceLine(r,op)+reviewHistoryLink(r);
        const original=entries.get(r.target_id),label=returnSourceLabel(original,r);
        const source=entries.get(r.credit_source_id);
        if(source&&linkedTradeRows(source,[r]).length){
          const preview=creditBalancePreview(r,source,creditBalances.get(source.id),op);
          if(preview)html+='<p class="priceNote" data-credit-balance>'+originalMoneyHTML(preview)+'</p>';
          html+=creditHistory(source,original);
        }
        if(label)html+='<p data-return-source>'+esc(label)+" "+reviewHistoryLink(original,"원전표 이력")+"</p>";
        if(label)html+=dispatchReturnHTML(original,db.finance.entries);
        if(label&&!blockers.blocked){
          const preview=returnReleasePreview(original,r,op,db.finance.entries,db.fulfilment);
          if(preview)html+='<p class="priceNote" data-return-release>'+highlightWon(esc(preview))+'</p>';
          const stockHint=canMove()&&returnStockDecision(original,r,op,db.stock);
          if(stockHint)html+='<p class="priceNote" data-return-stock-decision>'+esc(stockHint)+'</p>';
        }
      }
      if(op==="reverse")html+=reversalFields(db.finance,[r],payload)+
        (blockers.blocked?"<p>연결 전표를 정리한 뒤 취소 창을 다시 열어 주세요.</p>":"<p>원전표는 유지하고 취소일에 반대 금액을 반영합니다.</p>");
      if(r.sku_id)html+="<p>"+esc(products.get(r.sku_id))+"　"+money(r.quantity)+" × "+amountHTML(r.price,true)+"</p>"+decisionSpec(r);
      if(!blockers.blocked&&!r.book_id&&["post","reverse"].includes(op))html+="<p>처리 시 재고　"+esc(movement(r,op==="reverse"))+"</p>"+stockReview(r,op==="reverse");
      if(op==="post"&&r.sku_id&&trades.includes(r.kind)){
        html+=priceReview(r,payload);
      }
      if(op==="post")html+=planReview(r)+"<p>확정 후에는 취소 전표로만 정정할 수 있습니다.</p>";
      if(op==="unlink_balju"){
        payload.link=r.balju_link;
        const linked=db.finance.entries.filter(e=>e.balju_link===r.balju_link).map(e=>e.reference);
        html+='<p class="baljuWarning">'+esc(r.balju_order)+" · "+esc(linked.join(", "))+
          " 전체 연결이 해제됩니다. 금액과 재고는 유지됩니다.</p>"+field("reason","해제 사유","text","",160);
      }
    }
    $("moneyTitle").textContent=source?"발주모아 "+kinds[source.side]+" 초안":shipment?"출고에서 매출 작성":recoveries.length?"회수에서 반입 작성 · 반품 감액":draft?"수기 거래 입력":action;
    $("moneyFields").innerHTML=html;
    const memoButton=form.querySelector("[data-entry-memo]");
    const memoStatus=form.querySelector("[data-entry-memo-status]");
    let savedMemo;
    if(memoButton)memoButton.onclick=()=>{
      const key=needsBook?"book":"party",book=form.elements[key],day=form.elements.date;
      if(writing||!canWrite()||!day.reportValidity())return;
      if(!book.reportValidity()||!book.value)return;
      const id=book.value,date=day.value,actor=db.actor;
      slipMemos(db,api,{from:date,to:date,scope:id},key,null,{
        active:()=>dialog.open&&dialog.contains(memoButton)&&!writing&&canWrite()&&
          db.actor===actor&&book.value===id&&day.value===date,
        resume:(message,label)=>{
          savedMemo=message?{id,date}:null;
          memoStatus.hidden=!message;
          memoStatus.textContent=message?date+" · "+label+" · 메모 "+message+"전표는 저장하지 않았습니다.":"";
          memoButton.focus();
        }
      });
    };
    if(r?.manual_stock_id&&["post","reverse"].includes(op))
      bindManualStockReview($("moneyFields"),[r],op);
    let refreshReturnSource,recheckOnOpen,returnHistoryData=db,recoveryChanged=false;
    // Remove the source text during a recheck. Restore only the verified row, never a cached note.
    const noteSlot=form.querySelector("[data-source-note-slot]");
    function refreshSourceNotes(row,expanded=false){
      if(!noteSlot?.isConnected)return;
      form.querySelector("[data-original-notes]")?.remove();
      if(!row)return;
      noteSlot.insertAdjacentHTML("afterend",originalNotes(row));
      if(expanded)form.querySelector("[data-original-notes]")?.setAttribute("open","");
    }
    let settlementBlock="",settlementPlan,settlementHistory,limitForDay,draftsExpanded=false;
    function clearSettlementHistory(){
      const drafts=form.querySelector("[data-settlement-drafts]");
      if(drafts)draftsExpanded=drafts.open;
      drafts?.remove();
      form.querySelector("[data-settlement-basis]")?.remove();
    }
    function setSettlementHistory(finance){
      // A payment and its later reversal can leave today's balance unchanged.
      settlementHistory=finance.entries.filter(e=>e.target_id===r.id);
      limitForDay=settlementDateLimit(r,settlementHistory);
      settlementPlan=finance.plans?.find(p=>p.entry_id===r.id);
      // The same total may now come from different drafts or a payment in place of a return.
      form.querySelector("[data-settlement-available]").insertAdjacentHTML("beforebegin",
        settlementHistoryHTML(r,settlementHistory,finance.books,draftsExpanded));
    }
    const sourceOrder=form.querySelector("[data-source-order]");
    function blockSettlement(message,checking=false){
      if(sourceOrder)sourceOrder.hidden=!!message;
      settlementBlock=message;
      form.querySelector("[data-date-digits]").disabled=checking;
      const remaining=form.querySelector("[data-original-balance]");
      if(message){
        settlementPlan=undefined;
        clearSettlementHistory();
        refreshSourceNotes();
        refreshSettlementParty(r.party_id,null);
        remaining.textContent=checking?"확인 중":"재조회 필요";
      }else remaining.innerHTML=amountHTML(r.remaining,true);
      $("moneySubmit").disabled=!!message;
      form.querySelector("[data-settlement-available]").hidden=!!message;
      syncSettlement();
    }
    const reselect=selection&&connected?$("reselectOriginal"):null;
    if(reselect&&op==="settle")settlementBlocks.set(reselect,blockSettlement);
    if(reselect)reselect.onclick=async()=>{
      if(writing||reselect.disabled||!dialog.open)return;
      const lookupDay=op==="settle"?form.elements.date.value:quickDay;
      if(op==="settle"&&(!tradeWeekday(lookupDay)||lookupDay>kstDate())){
        $("moneyError").textContent="원전표를 다시 선택하려면 거래일을 확인하세요.";
        form.elements.date.focus();
        return;
      }
      let latest,availabilityChange="",catalogChange="";
      if(op==="credit"){
        // Recheck even when a previous refresh succeeded. Another operator can
        // reverse the voucher or reserve its remaining units during editing.
        latest=await refreshReturnSource?.(reselect);
        if(!latest||!dialog.open||!reselect.isConnected||writing||reselect.disabled||
           document.querySelector("dialog[open]:not(#moneyDialog)"))return;
        availabilityChange=returnReselectNotice(r,returnRoom(r),latest.finance.entries,
          r.movement_id?recovery().available(r.movement_id):null,latest.fulfilment,
          r.tax-(returned.get(r.id)?.tax??0));
        catalogChange=voucherCatalogChange(r,db,latest);
        availabilityChange=catalogChange||availabilityChange;
      }else if(op==="settle"){
        const active=()=>dialog.open&&reselect.isConnected&&!writing&&
          !document.querySelector("dialog[open]:not(#moneyDialog)");
        const restoreFocus=holdLookupFocus(reselect);
        reselect.disabled=true;
        reselect.textContent="미결 잔액 확인 중";
        $("moneyError").textContent="";
        const notesOpen=form.querySelector("[data-original-notes]")?.open;
        blockSettlement("미결 잔액 확인 중",true);
        balanceDb=cashBalanceSnapshot(db,null);
        previewCashEntry(balanceHint,form.elements.kind.value,balanceDb);
        let reason="미결 잔액을 확인하지 못했습니다.";
        try{
          latest=await api();
          if(!active())return;
          if(latest.actor!==db.actor||!["erp_finance_view","erp_finance_write"].every(p=>latest.permissions.includes(p))||
             !Array.isArray(latest.finance?.entries)||!Array.isArray(latest.finance.products)||
             !Array.isArray(latest.finance.books)||!Array.isArray(latest.finance.plans)||!Array.isArray(latest.parties))
            throw Error();
          if(form.elements.date.value!==lookupDay){
            reason="조회 중 거래일이 변경되었습니다.";
            $("moneyError").textContent=reason+" 원전표 다시 선택을 재시도하세요.";
            return;
          }
          const scope=selection.ledgerParty??view.scope;
          const warning=settlementSourceBlock(latest.finance,selection.kind,scope,lookupDay);
          if(warning){
            reason=warning;
            $("moneyError").textContent=warning+" 입력 내용은 유지됩니다.";
            return;
          }
          const review=quickSettlementReview(latest.finance.entries,selection.kind,lookupDay,scope,selection.id);
          catalogChange=voucherCatalogChange(r,db,latest);
          catalogChange=catalogChange||settlementPlanChange(r,latest.finance.entries.find(e=>e.id===r.id),
            db.finance.books,latest.finance.books);
          const bookIds=[form.elements.book.value,db.finance.partyPrimaryBooks?.[r.party_id],r.payment_plan?.book];
          const bookChange=settlementBooksMatch(db.finance,latest.finance,r.party_id,bookIds)
            ? "":"결제 장부 정보 또는 거래처 주결제 장부가 변경되었습니다. 장부를 다시 확인하세요.";
          availabilityChange=[catalogChange,bookChange,settlementReselectNotice(r,latest.finance.entries,review,lookupDay,settlementHistory)].filter(Boolean).join(" ");
          reason=availabilityChange||settlementReviewBlock(r,review);
          if(!latest.finance.books.length||!review.rows.length){
            reason=reason||"선택 가능한 결제 장부 또는 미결 전표가 없습니다.";
            $("moneyError").textContent=[availabilityChange,"다시 선택할 수 있는 장부 또는 미결 전표가 없습니다. 입력 내용은 유지됩니다.",review.reason].filter(Boolean).join(" ");
            return;
          }
        }catch{
          if(active())$("moneyError").textContent="미결 잔액을 확인하지 못했습니다. 입력 내용은 유지됩니다. 원전표 다시 선택을 재시도하세요.";
          return;
        }finally{
          reselect.disabled=false;
          reselect.textContent="원전표 다시 선택";
          if(dialog.open&&reselect.isConnected){
            if(!reason)setSettlementHistory(latest.finance);
            blockSettlement(reason?reason+" 입력 내용은 유지됩니다. 저장하려면 원전표를 다시 선택하세요.":"");
            if(!reason){
              refreshSourceNotes(latest.finance.entries.find(entry=>entry.id===r.id),notesOpen);
              refreshSettlementParty(r.party_id,latest.finance);
              reviewReference(1,latest.finance.entries);
              balanceDb=cashBalanceSnapshot(db,latest.finance.books);
              previewCashEntry(balanceHint,form.elements.kind.value,balanceDb);
            }
          }
          restoreFocus();
        }
      }
      const dateNotice=lookupDay!==(quickDay||selection.ledgerDay)?"거래일 "+lookupDay+" 기준으로 조회합니다.\n":"";
      if(!confirm(dateNotice+(availabilityChange?availabilityChange+"\n":"")+"저장하지 않은 입력을 지우고 원전표 선택으로 돌아갈까요?")){
        if(availabilityChange)$("moneyError").textContent=availabilityChange+" · 입력 내용은 유지됩니다. 원전표를 다시 선택하세요.";
        return;
      }
      dialog.close();
      // Restore search and sorting after confirmation, but never preselect a
      // replaced source line just because the refreshed database ID matches.
      if(latest)prepareLedger(latest,mode,view);
      const changed=!!catalogChange||latest&&!sameVoucherSource(r,entries.get(selection.id));
      const restore=changed||recoveryChanged?{...selection,id:"",sourceChanged:changed,recoveryChanged}:{...selection};
      if(availabilityChange)restore.availabilityChange=availabilityChange;
      // A picker preference must not restrict other valid recoveries like a shipment shortcut does.
      if(op==="credit"&&restore.id&&form.elements.movement?.value)
        restore.preferredRecovery={original:restore.id,action:form.elements.movement.value};
      if(op==="credit")chooseOriginal(selection.kind,quickDay,restore);
      else chooseQuickSettlement(selection.kind,lookupDay,restore);
    };
    if(quickDay&&draft&&!recoveries.length)$("moneyTitle").textContent="빠른전표입력";
    if(quickDay&&draft)$("moneyFields").append(quickTodayButton(db,api));
    if(regular)form.elements.date.dataset.manualDay="";
    if(fromMoves)$("moneyTitle").textContent="재고 수불부 · 수기 거래 입력";
    const applyBookCategory=form.elements.slipCategory&&bindVoucherCategories(form.elements.slipCategory,db.finance,()=>showRepeatWarning(),async()=>{
      if(writing)return null;
      const fresh=await api();
      if(writing||fresh.actor!==db.actor||!["erp_finance_view","erp_finance_write"].every(p=>fresh.permissions?.includes(p)))return null;
      return fresh.finance?.slipCategories;
    });
    if(copying){
      const f=form.elements;
      const sourceLine=copyReview&&!copyCharge?r:null;
      const product=sourceLine&&db.finance.products.find(p=>p.id===sourceLine.sku_id);
      const progress=sourceLine&&copyReturns&&returnProgress(sourceLine,copyReturns.get(sourceLine.id),product?.unit);
      $("moneyTitle").textContent=multiCopy?"전표 복사 · "+r.voucher_ref+" · "+statementCopy.length+"개 품목":
        !favorite&&sourceLine?.voucher_ref?"선택 품목 복사 · "+recentVoucherLabel(sourceLine):
        (favorite?"빠른전표입력 · ":"전표 복사 · ")+r.reference;
      f.reference.value="CP-"+kstDate().replaceAll("-","")+"-"+code.slice(0,8);
      const cashCopy=needsBook&&favorite?fastEntry:null;
      f.memo.value=statementCopy?db.finance.products.find(p=>p.id===r.sku_id).name.slice(0,160):cashCopy?.memo??r.memo??"";
      f.price.value=cashCopy?.price??r.price;
      if(needsBook)f.book.value=r.book_id;
      else{
        f.party.value=r.party_id;
        f.sku.value=r.sku_id||"";
        f.costType.value=r.cost_type||"";
        f.qty.value=r.quantity;
        f.tax.value=r.tax;
      }
      const note=document.createElement("p");
      note.textContent=statementCopy?
        "새 매출 입력입니다. 수량·단가와 새 전표번호를 확인하세요. 기존 결제·재고 처리·명세서 보관 이력은 복사되지 않습니다.":
        "새 번호로 초안을 만듭니다. 결제와 재고 처리는 이어받지 않습니다.";
      if(favorite&&!needsBook&&scope&&scope!==r.party_id){
        const ledger=db.parties.find(p=>p.id===scope);
        if(ledger){
          note.className="baljuWarning";
          note.dataset.favoriteParty="";
          note.textContent="선택 원장("+partyLabel(ledger)+")과 다른 거래처의 즐겨찾기입니다. "+
            "원전표("+r.party+" · "+r.party_code+")의 거래처와 단가를 불러왔습니다. "+note.textContent;
        }
      }
      $("moneyFields").prepend(note);
      if(multiCopy){
        const review=statementRoundingReview(statementCopy,taxFreeItems);
        if(review.lines.length){
          const panel=document.createElement("details"),title=document.createElement("summary");
          panel.dataset.statementRounding="";
          panel.className=review.blocked?"baljuWarning":"priceNote";
          panel.style.overflowWrap="anywhere";
          panel.open=review.blocked>0;
          title.textContent="복사 시점 · 세액 조정 "+review.adjusted+"건"+
            (review.blocked?" · 확인 필요 "+review.blocked+"건":"")+" · 품목별 내역";
          panel.append(title);
          for(const line of review.lines){
            const item=document.createElement("div");
            const product=db.finance.products.find(p=>p.id===line.sku);
            item.textContent=(line.index+1)+"번 "+product.code+" · "+product.name+" · "+line.text;
            panel.append(item);
          }
          note.after(panel);
        }
      }
      if(copyCharge){
        const summary=document.createElement("div");
        summary.className="priceNote";
        summary.dataset.copyCharge="";
        summary.textContent="복사 원본 · "+copyCharge;
        note.after(summary);
      }
      if(sourceLine){
        const summary=document.createElement("div");
        summary.className="priceNote";
        summary.dataset.copySourceLine="";
        summary.textContent=["복사 원본",sourceLine.sku_id?product?.code:"품목 미지정",product?.name,"원수량 "+money(sourceLine.quantity)+(product?.unit||""),
          returnOriginalAmounts(sourceLine)].filter(Boolean).join(" · ");
        if(progress){
          summary.insertAdjacentHTML("beforeend",progress);
          summary.append("복사 수량은 반품 전 원수량입니다. 새 거래 수량을 확인하세요.");
        }
        note.after(summary);
      }
    }
    if(draft&&!connected&&!needsBook&&!source&&!shipment){
      const f=form.elements;
      // Keep choices local to this manual slip, including an explicit blank.
      // Only IDs offered for the destination side can be selected.
      const partyByKind=new Map();
      let previousKind=f.kind.value;
      f.kind.onchange=()=>{
        if(manual||copyReview)partyByKind.set(previousKind,f.party.value);
        previousKind=f.kind.value;
        const preferred=partyByKind.get(previousKind)??scope;
        f.party.innerHTML='<option value="">선택</option>'+opts(partners(previousKind),preferred);
        if(f.manualStock)f.manualStock.value="";
        if(f.paymentMethod)f.paymentMethod.value="credit";
        form.oninput();
      };
    }
    let syncSettlement;
    if(op==="settle"){
      const f=form.elements;
      payload.quickAvailable=Number(r.free);
      setSettlementHistory(db.finance);
      const initialLimit=limitForDay(f.date.value);
      f.price.value=initialLimit?String(initialLimit):"";
      const hint=document.createElement("p");
      hint.className="priceNote";
      hint.dataset.settlementInput="";
      hint.setAttribute("role","status");
      const apply=document.createElement("button");
      apply.type="button";
      apply.textContent="예정액 입력";
      apply.dataset.applySchedule="";
      $("gross").after(hint,apply);
      const comparison=r.payment_plan?document.createElement("small"):null;
      if(comparison){
        comparison.dataset.planComparison="";
        comparison.setAttribute("role","status");
        (f.book.closest(".entryBook")||f.book.closest("label")).after(comparison);
      }
      const available=form.querySelector("[data-settlement-available]");
      const preview=()=>settlementInputPreview(r,settlementPlan,f.price.value,limitForDay(f.date.value));
      syncSettlement=()=>{
        const limit=limitForDay(f.date.value);
        f.price.max=String(limit);
        if(available)available.innerHTML=originalMoneyHTML(availableSettlement(initial,limit,r.draft));
        if(comparison){
          comparison.hidden=!!settlementBlock;
          const same=f.book.value===r.payment_plan.book;
          const status=!f.book.value?"장부 미선택":!r.payment_plan.book?"장부 비교 불가":same?"장부 일치":"장부 다름";
          comparison.className=f.book.value&&!same?"baljuWarning":"priceNote";
          const text="원전표 결제 예정 · "+planLabel(r)+" / "+status;
          if(comparison.textContent!==text)comparison.textContent=text;
        }
        if(settlementBlock){
          hint.textContent=settlementBlock;
          apply.hidden=apply.disabled=true;
          return;
        }
        const {text,suggested}=preview();
        if(hint.textContent!==text)hint.innerHTML=originalMoneyHTML(text);
        apply.hidden=!suggested;
        apply.disabled=!suggested||String(suggested)===f.price.value;
      };
      apply.onclick=()=>{
        const {suggested}=preview();
        if(writing||settlementBlock||!suggested||f.price.disabled)return;
        f.price.value=String(suggested);
        f.price.dispatchEvent(new Event("input",{bubbles:true}));
        f.price.focus();
        f.price.select();
      };
      syncSettlement();
    }
    let used,returnWarning="",exhausted=null,returnPlans=db.finance.plans,refreshRecovery,stockData=db;
    let rejectedReturn;
    function clearReturnRejection(){
      if(rejectedReturn&&$("moneyError").textContent===rejectedReturn.message)$("moneyError").textContent="";
      rejectedReturn=null;
    }
    let returnPending=op==="credit"?pendingByTarget.get(r.id):null;
    const useOriginStock=form.querySelector("[data-use-origin-stock]");
    if(useOriginStock)useOriginStock.onclick=()=>{
      const field=form.elements.manualStock;
      if(writing||!stockData||field.disabled||useOriginStock.hidden||
          !Array.from(field.options).some(o=>o.value===r.manual_stock_id&&!o.disabled))return;
      field.value=r.manual_stock_id;
      field.focus();
      field.dispatchEvent(new Event("input",{bubbles:true}));
      field.dispatchEvent(new Event("change",{bubbles:true}));
    };
    function quantityOptions(){
      const {qty,manualStock,kind}=form.elements;
      const stock=manualStock?.value&&!manualStock.disabled&&stockData?.stock.find(s=>s.id===manualStock.value);
      return returnQuantityOptions(kind.value,stock,qty.value,returnWarning?"":qty.max);
    }
    let latestActivity,creditDateLimit=false;
    if(op==="credit"){
      latestActivity=lastReturnActivity(r,db.finance.entries);
      const f=form.elements;
      f.price.readOnly=true;
      f.price.tabIndex=-1;
      f.date.min=r.trade_date;
      f.date.insertAdjacentHTML("afterend",'<small id="returnDateHint" class="baljuWarning" role="status" data-return-date hidden></small>');
      f.date.setAttribute("aria-describedby",[f.date.getAttribute("aria-describedby"),"returnDateHint"].filter(Boolean).join(" "));
      used=returned.get(r.id);
      const left=returnRoom(r);
      f.qty.max=left;
      f.qty.value=Math.min(left,Number(f.qty.value));
      const history=document.createElement("small"),restore=document.createElement("button");
      history.className="priceNote";
      history.setAttribute("role","status");
      history.dataset.returnTaxHistory="";
      restore.type="button";
      restore.dataset.restoreReturnTax="";
      const taxBasis=document.createElement("small");
      taxBasis.className="priceNote";
      taxBasis.dataset.returnTaxBasis="";
      history.id="returnTaxHistory";
      const recalculate=document.createElement("button");
      recalculate.type="button";
      recalculate.dataset.recalculateReturnTax="";
      recalculate.textContent="수량 기준 세액 적용";
      f.tax.closest("label").after(taxBasis,history,recalculate,restore);
      let manualTax=null;
      // A balance lookup disables saving, but the operator may still edit.
      // Replay only the latest field edit against the verified source line.
      let pendingReturnEdit=null;
      function revisedTax(){
        if(returnWarning||excessReturnLimit(f.qty.value,f.qty.max))return null;
        return retainedReturnTax(r,used,f.qty.value,f.tax.value,manualTax);
      }
      recalculate.onclick=()=>{
        if(writing||recalculate.hidden)return;
        const next=revisedTax();
        if(next===null)return;
        f.tax.value=next;
        showTaxChange();
        form.oninput();
        focusSlipField(f.tax);
      };
      function showTaxChange(){
        const calculated=returnLineTax(r,used,f.qty.value);
        const valid=calculated!==""&&!excessReturnLimit(f.qty.value,f.qty.max);
        taxBasis.innerHTML=valid&&!returnWarning?originalMoneyHTML(returnTaxBasis(r,used,f.qty.value,f.tax.value)):"";
        taxBasis.hidden=!taxBasis.textContent;
        history.innerHTML=valid&&!returnWarning?originalMoneyHTML(returnTaxHistory(manualTax,f.qty.value,f.tax.value,calculated)):"";
        const next=revisedTax();
        recalculate.hidden=next===null;
        if(next!==null&&!history.textContent)
          history.innerHTML="현재 입력 세액 "+amountHTML(f.tax.value,true)+" · 수량 기준 "+amountHTML(next,true);
        history.hidden=!history.textContent;
        restore.hidden=true;
        if(history.hidden||!manualTax)return;
        const same=manualTax.quantity===Number(f.qty.value);
        restore.hidden=!same||Number(f.tax.value)===manualTax.tax;
        restore.textContent="직접 입력한 세액 "+money(manualTax.tax)+"원 복원";
      }
      f.tax.oninput=()=>{
        pendingReturnEdit=returnWarning?"tax":null;
        manualTax=!returnWarning&&f.qty.validity.valid?manualReturnTax(r,used,f.qty.value,f.tax.value):null;
        showTaxChange();
      };
      restore.onclick=()=>{
        if(writing||returnWarning||restore.hidden||!manualTax||!f.qty.validity.valid||
            Number(f.qty.value)!==manualTax.quantity)return;
        f.tax.value=manualTax.tax;
        f.tax.dispatchEvent(new Event("input",{bubbles:true}));
        focusSlipField(f.tax);
      };
      f.movement?.addEventListener("change",()=>{manualTax=null;showTaxChange();});
      f.qty.oninput=()=>{
        pendingReturnEdit=returnWarning?"qty":null;
        f.tax.value=returnWarning?"":returnLineTax(r,used,f.qty.value);
        showTaxChange();
      };
      f.qty.oninput();
      const note=document.createElement("div");
      note.className="priceNote";
      note.id="returnLineBalance";
      if(used?.pending)note.dataset.returnPending="";
      const balance=returnBalanceText(r,used);
      if(balance)note.dataset.returnBalance="";
      note.innerHTML=originalMoneyHTML(balance||"원전표 잔여 "+money(left)+" · 잔여 세액 "+money(r.tax-(used?.tax||0))+"원");
      f.qty.closest("label").after(note);
      const split=document.createElement("small");
      split.className="priceNote";
      split.dataset.returnSplit="";
      split.hidden=true;
      note.after(split);
      function showSplit(data,allocations){
        const labels=returnSplitRows(r,data,allocations);
        split.hidden=!labels.length;
        split.replaceChildren();
        if(!labels.length)return;
        split.append("같은 품목의 원전표 내역 · 선택한 행만 반품합니다.");
        for(const label of labels)split.append(document.createElement("br"),label);
      }
      showSplit(db,returned);
      {
        const reload=document.createElement("button");
        reload.type="button";
        reload.dataset.returnReload="";
        reload.title="반품 가능 수량, 원전표 잔액과 정산 마감 기간을 함께 확인합니다.";
        reload.textContent="반품 잔여 다시 조회";
        const sourceEntry=entries.get(r.id);
        if(sourceEntry&&recheckReturnSources.has(sourceEntry))
          recheckOnOpen=()=>refreshReturnSource(reload);
        const change=document.createElement("small");
        change.className="baljuWarning";
        change.dataset.returnChange="";
        change.setAttribute("role","status");
        change.hidden=true;
        note.after(change);
        restore.after(reload);
        note.setAttribute("role","status");
        refreshReturnSource=async (opener,afterRejection=false)=>{
          const periodButton=form.querySelector("[data-closed-period] button");
          if(writing||reload.disabled||periodButton?.disabled)return;
          if(sourceEntry)recheckReturnSources.add(sourceEntry);
          // Both triggers are disabled during the lookup. Keep keyboard input inside the dialog.
          const restoreFocus=holdLookupFocus(opener);
          const noSource=form.querySelector("[data-return-no-source]");
          if(noSource)noSource.hidden=true;
          if(reselect)reselect.disabled=true;
          let returnSnapshot=null;
          returnHistoryData=null;
          if(itemHistory)itemHistory.disabled=true;
          form.querySelector("[data-pending-allocation]")?.remove();
          if(periodButton)periodButton.disabled=true;
          change.hidden=true;
          reload.disabled=true;
          $("moneySubmit").disabled=true;
          const balanceField=form.querySelector("[data-original-balance]");
          const originalAmounts=form.querySelector("[data-return-original]");
          const notesOpen=form.querySelector("[data-original-notes]")?.open;
          refreshSourceNotes();
          form.querySelector("[data-return-dispatch]")?.remove();
          if(sourceOrder)sourceOrder.hidden=true;
          originalAmounts.hidden=true;
          split.hidden=true;
          split.replaceChildren();
          balanceField.textContent="확인 중";
          balanceHint.hidden=true;
          balanceHint.textContent="";
          if(f.movement){
            f.movement.disabled=true;
            f.movement.replaceChildren(new Option("선택 회수 건 · 확인 필요",f.movement.value));
            form.querySelector("[data-recovery-detail]").hidden=true;
            form.querySelector("[data-recovery-status]").hidden=true;
          }
          exhausted=null;
          note.classList.remove("baljuWarning");
          note.removeAttribute("data-return-balance");
          note.removeAttribute("data-return-pending");
          returnWarning="반품 잔여를 확인하고 있습니다.";
          // Retain the warehouse ID for retry without showing stale availability.
          if(f.manualStock){
            f.manualStock.disabled=true;
            f.manualStock.replaceChildren(new Option("창고 재고 확인 필요",f.manualStock.value));
            stockData=null;
          }
          showTaxChange();
          note.textContent=returnWarning;
          form.oninput();
          try{
            const fresh=await api().catch(error=>{
              if(error instanceof TypeError||error instanceof SyntaxError)
                throw Error("반품 잔여를 불러오지 못했습니다. 연결을 확인하고 다시 조회하세요.");
              throw error;
            });
            if(!dialog.open||!reload.isConnected)return;
            if(fresh.actor!==db.actor||!["erp_finance_view","erp_finance_write"].every(p=>fresh.permissions.includes(p)))
              throw Error("사용자 또는 반품 입력 권한을 확인할 수 없습니다. 다시 조회하세요.");
            if(!validClosingPeriods(fresh.finance?.closedPeriods))
              throw Error("정산 마감 기간을 확인하지 못했습니다. 반품 잔여를 다시 조회하세요.");
            if(!Array.isArray(fresh.finance?.entries)||!Array.isArray(fresh.finance.products)||
                !Array.isArray(fresh.parties)||
                (fresh.permissions.includes("erp_manage")&&fresh.permissions.includes("erp_view")&&!Array.isArray(fresh.stock)))
              throw Error("원전표 목록과 마감 정보를 확인하지 못했습니다. 반품 잔여를 다시 조회하세요.");
            if(reselect){
              if(hasReturnSource(fresh,selection.kind,view.scope))returnSnapshot=fresh;
              else noSource.hidden=false;
            }
            const entry=fresh.finance.entries.find(e=>e.id===r.id);
            if(entry?.reversal_id)throw Error("취소된 원전표입니다. 다른 원전표를 선택하세요.");
            if(!sameVoucherSource(r,entry))
              throw Error("원전표가 변경되었거나 조회되지 않습니다. 원전표를 다시 선택하세요.");
            const changeNotice=voucherCatalogChange(r,db,fresh);
            if(changeNotice)throw Error(changeNotice+" 원전표를 다시 선택하세요.");
            if(f.manualStock){
              const product=db.finance.products.find(p=>p.id===r.sku_id);
              const selected=f.manualStock.value;
              if(!["erp_view","erp_manage"].every(p=>fresh.permissions.includes(p))||
                  !Array.isArray(fresh.stock)||!fresh.componentRecipes||!product||
                  !fresh.finance.products.some(p=>p.id===product.id&&p.code===product.code&&p.unit===product.unit)||
                  entry.balju_line||entry.balju_link||entry.movement_id||
                  selected&&(!fresh.stock.some(s=>s.id===selected&&s.code===product.code)||
                    fresh.componentRecipes[selected]?.parts.length))
                throw Error("창고·품목 또는 재고 반영 권한이 변경되었습니다. 원전표를 다시 선택하세요.");
              stockData=fresh;
              delete f.manualStock.dataset.sku;
            }
            db.finance.closedPeriods=fresh.finance.closedPeriods;
            if(periodButton)periodButton.parentElement.querySelector("small").textContent="";
            change.innerHTML=originalMoneyHTML(returnBalanceChange(r,entry));
            change.hidden=!change.textContent;
            r=entry;
            balanceField.innerHTML=amountHTML(r.remaining,true);
            latestActivity=lastReturnActivity(r,fresh.finance.entries);
            returnPlans=fresh.finance.plans;
            const allocations=returnAllocations(fresh.finance.entries);
            used=allocations.get(r.id);
            const rows=fresh.finance.entries;
            returnPending=draftAllocations(rows).get(r.id);
            const pending=returnDraftHint(r,rows,returnPending);
            if(pending){
              const hint=document.createElement("small");
              hint.className="priceNote";
              hint.dataset.pendingAllocation="";
              hint.innerHTML="기존 초안 · "+originalMoneyHTML(pending);
              (itemHistory||balanceField.parentElement).after(hint);
            }
            returnHistoryData=fresh;
            reviewReference(1,rows);
            if(itemHistory)itemHistory.disabled=!fresh.parties.some(p=>p.id===r.party_id)||
              !fresh.finance.products.some(p=>p.id===r.sku_id);
            // A concurrent draft can make the previous partial quantity the final return.
            // Recheck only the restore candidate. Keep the entered tax visible for review.
            if(manualTax)manualTax=manualReturnTax(r,used,String(manualTax.quantity),String(manualTax.tax));
            const available=r.quantity-(used?.quantity||0);
            f.qty.max=String(Math.max(0,available));
            returnWarning=available>0?"":"반품 가능한 잔여 수량이 없습니다.";
            if(refreshRecovery&&!refreshRecovery(fresh)){
              returnWarning="선택한 회수 건의 잔여를 확인할 수 없습니다. 다시 조회하거나 원전표를 다시 선택하세요.";
            }else if(available===0){
              const unit=fresh.finance.products.find(p=>p.id===r.sku_id)?.unit||"";
              exhausted=exhaustedReturnBalance(r,used,unit);
            }
            note.toggleAttribute("data-return-pending",!!used?.pending);
            note.toggleAttribute("data-return-balance",!!used?.quantity);
            if(exhausted||returnWarning)note.textContent=exhausted?.detail||returnWarning;
            else note.innerHTML=originalMoneyHTML(returnBalanceText(r,used)||
              "원전표 잔여 "+money(available)+" · 잔여 세액 "+money(r.tax)+"원");
            if(!returnWarning&&pendingReturnEdit){
              if(pendingReturnEdit==="qty")f.tax.value=returnLineTax(r,used,f.qty.value);
              else if(!excessReturnLimit(f.qty.value,f.qty.max))
                manualTax=manualReturnTax(r,used,f.qty.value,f.tax.value);
              pendingReturnEdit=null;
            }
            showTaxChange();
            showSplit(fresh,allocations);
            refreshSourceNotes(r,notesOpen);
            originalAmounts.insertAdjacentHTML("afterend",dispatchReturnHTML(r,rows,false));
            originalAmounts.hidden=false;
            if(sourceOrder)sourceOrder.hidden=false;
            showSlipBalance(balanceHint,r.party_id,false,null,"",fresh);
            if(!afterRejection)clearReturnRejection();
          }catch(error){
            if(!dialog.open||!reload.isConnected)return;
            balanceField.textContent="확인 불가";
            change.hidden=true;
            exhausted=null;
            returnWarning=error.message||"반품 잔여를 다시 조회하세요.";
            note.textContent=returnWarning;
          }finally{
            if(dialog.open&&reload.isConnected){
              if(periodButton)periodButton.disabled=false;
              reload.disabled=false;
              if(reselect)reselect.disabled=!returnSnapshot;
              note.classList.toggle("baljuWarning",!!returnWarning);
              $("moneySubmit").disabled=!!returnWarning;
              if(f.movement)f.movement.disabled=!!returnWarning;
              form.oninput();
              restoreFocus(opener.disabled?reload:opener);
            }
          }
          return returnSnapshot;
        };
        reload.onclick=()=>refreshReturnSource(reload);
        returnRechecks.set(reload,message=>{
          // A 409 is a definite rejection. Refresh the balance once, never
          // retry the write or replace the operator's quantity and tax.
          rejectedReturn={message:"직전 저장 거절 · "+message,qty:f.qty.value,tax:f.tax.value};
          $("moneyError").textContent=rejectedReturn.message;
          reload.focus();
          return refreshReturnSource(reload,true);
        });
      }
      const adjust=form.querySelector("[data-return-tax]");
      function applyQuantity(key){
        if(writing)return;
        const next=quantityOptions()[key];
        if(!next)return;
        f.qty.value=next;
        f.qty.dispatchEvent(new Event("input",{bubbles:true}));
        focusSlipField(f.qty);
      }
      form.querySelector("[data-return-limit]").onclick=()=>applyQuantity("suggested");
      form.querySelector("[data-return-draft-limit]").onclick=()=>applyQuantity("draft");
      // Keep native validity blocking, but don't cover the inline correction
      // button with the browser's second copy of the same error.
      f.tax.oninvalid=e=>{
        // With multiple errors, suppressing just this one would focus a later field.
        if(adjust.hidden||form.querySelector(":invalid:not([name=tax])"))return;
        e.preventDefault();
        f.tax.focus();
      };
      adjust.onclick=()=>{
        if(writing)return;
        const issue=returnTaxIssue(r,used,f.qty.value,f.tax.value);
        if(!issue)return;
        f.tax.value=issue.suggested;
        manualTax=null;
        showTaxChange();
        form.oninput();
        f.tax.focus();
      };
    }
    if(source){
      const {row,side,sku,party,company,date}=source;
      Object.assign(payload,{kind:side,sku:sku.id,baljuLine:row.uid,baljuOrder:row.order,baljuAmount:row[side].amount});
      const f=form.elements;
      f.kind.value=side;f.sku.value=sku.id;
      f.kind.disabled=f.sku.disabled=true;
      f.party.value=party;
      f.qty.value=row.qty;f.qty.readOnly=true;f.qty.tabIndex=-1;
      f.date.value=date;
      f.price.value=row[side].price;
      f.tax.value="";
      f.reference.value=("BM-"+(side==="sale"?"S-":"P-")+row.uid).slice(0,64);
      f.memo.value=(row.order+" · "+sku.name).slice(0,160);
      const warning=document.createElement("p");
      warning.className="baljuWarning";
      warning.textContent=(company||"거래처 선택 필요")+" · 거래일과 세금 포함 여부를 확인하세요. 기존 출고 전표와 중복되지 않도록 확인하세요.";
      $("moneyFields").prepend(warning);
    }
    if(shipment){
      Object.assign(payload,{movement:shipment.action_id,party:shipment.party_id,sku:shipment.sku_id,kind:"sale"});
      for(const key of ["party","sku","kind"]){
        form.elements[key].value=payload[key];
        form.elements[key].disabled=true;
      }
      form.elements.qty.readOnly=true;
      form.elements.qty.tabIndex=-1;
      form.elements.date.min=shipment.moved_on;
    }
    if(recoveries.length){
      const f=form.elements;
      const detail=document.createElement("p");
      detail.dataset.recoveryDetail="";
      detail.style.overflowWrap="anywhere";
      f.movement.closest("label").after(detail);
      f.movement.title="회수 내역 선택 후 Enter로 "+(quickDay?"적요":"수량")+" 이동 · Space로 목록 열기";
      f.movement.setAttribute("aria-keyshortcuts","Enter Space");
      const status=document.createElement("small");
      status.dataset.recoveryStatus="";
      status.setAttribute("role","status");
      const projected=document.createElement("small");
      projected.dataset.recoveryRemainder="";
      projected.setAttribute("role","status");
      f.qty.closest("label").after(status,projected);
      const limitRecovery=(m,prior=null)=>{
        const remaining=r.quantity-(used?.quantity||0);
        f.qty.max=Math.min(remaining,m.free);
        if(!prior)f.qty.value=f.qty.max;
        f.date.min=r.trade_date>m.moved_on?r.trade_date:m.moved_on;
        detail.hidden=false;
        const position=recoveries.length>1?"회수 "+(recoveries.indexOf(m)+1)+"/"+recoveries.length+" · ":"";
        detail.textContent=position+"주문행 "+m.line_ref+" · 회수일 "+m.moved_on+
          " · 회수량 "+money(m.quantity)+" · 등록 "+historyTime(m.created_at)+" (한국)";
        status.hidden=false;
        const previous=prior&&prior.free!==m.free?prior.free+" → ":"";
        status.textContent="원매출 잔여 "+remaining+" · 회수 잔여 "+previous+m.free+" · 입력 가능 "+f.qty.max;
        if(!prior)f.qty.oninput();
      };
      refreshRecovery=fresh=>{
        const selected=f.movement.value;
        const prior=recoveries.find(m=>m.action_id===selected);
        const choices=recoveryIndex(fresh.fulfilment,fresh.finance.entries).choices(r.movement_id,recoveryId);
        const match=choices.find(m=>m.action_id===selected);
        recoveryChanged=!sameRecoverySource(prior,match);
        if(recoveryChanged){
          f.qty.max="0";
          status.textContent="선택한 회수 건 재확인 필요";
          f.movement.replaceChildren(new Option("선택 회수 건 · 확인 필요",selected));
          return false;
        }
        recoveries=choices;
        f.movement.innerHTML=recoveryOptions(selected);
        limitRecovery(match,prior);
        return true;
      };
      limitRecovery(initialRecovery);
      form.elements.movement.onchange=()=>{
        const m=recoveries.find(m=>m.action_id===form.elements.movement.value);
        limitRecovery(m);
        form.oninput();
      };
    }
    if(op==="credit"){
      const qty=form.elements.qty;
      const hint=document.createElement("div");
      hint.id="returnQuantityHint";
      hint.className="priceNote baljuWarning";
      hint.hidden=true;
      const stockHint=document.createElement("div");
      stockHint.id="returnWarehouseLimit";
      stockHint.className="priceNote baljuWarning";
      stockHint.setAttribute("role","status");
      stockHint.hidden=true;
      qty.closest("label").after(hint,stockHint);
    }
    $("moneySubmit").textContent=action;
    bindDraftControls(draft,protectInput,bookFirst||op==="settle"||(Boolean(source)&&op==="add"),manual&&op==="add");
    if(op==="settle"||op==="credit"&&!direct)bindLinkedDescription(initial);
    const reviewSide=direct&&op==="add"&&choices.length>1;
    const reviewReference=draft?bindDraftReference(form,db.actor,continuedAuto,entries.values(),reviewSide):null;
    if(draft&&form.querySelector("[data-date-digits]"))form.elements.date.autofocus=true;
    if(draft&&(protectInput||quickDay||op==="settle")){
      const f=form.elements;
      f.date.title+=" · Enter로 다음 칸 이동";
      f.reference.title=op==="settle"&&!quickDay?"Enter로 적요 이동":
        source?"Enter로 입력 내용 확인":"Enter로 초안 저장 버튼으로 이동";
      for(const field of [f.qty,f.price,f.tax,f.memo,f.reference,f.separateReason]){
        if(field)field.enterKeyHint="next";
        if(field?.type==="number"){
          field.inputMode="numeric";
          field.onmouseup=selectSlipZero;
        }
      }
      if(!quickDay)f.date.onkeydown=e=>{
        if(e.key!=="Enter")return;
        if(e.repeat){e.preventDefault();return;}
        if(!plainEntryKey(e))return;
        e.preventDefault();
        if(writing||!f.date.reportValidity())return;
        if(resumeAfterDate(f.date))return;
        // On a new batch line the party is locked, but the item still needs selection.
        const pendingItem=pendingSlipItem(f.sku)?f.sku:null;
        const next=[f.book,f.party,f.movement,pendingItem,f.qty,f.price,f.tax,f.memo].find(field=>
          field&&!field.disabled&&!field.readOnly);
        next?.focus();
      };
    }
    if(bookFirst&&choices.length>1){
      const kind=form.elements.kind;
      if(quickChoices.length){
        kind.setAttribute("aria-keyshortcuts",quickChoices.map(tradeNumber).join(" "));
        kind.title=quickChoices.map(k=>tradeNumber(k)+"번 "+kinds[k]).join(" · ");
        if(manual){
          if(quickDay)(form.elements.book||form.elements.party).title+=" · 선택 후 Enter로 거래 구분 이동";
          kind.title+=" · Enter로 다음 칸 이동 (장부 미선택 시 찾기) · Space로 목록 열기";
        }
      }
      kind.onkeydown=e=>{
        // Ignore held text keys before the browser can match a different option.
        if(e.repeat&&plainEntryKey(e,true)&&(e.key.length===1||e.key==="Delete")){
          e.preventDefault();
          return;
        }
        // Confirm the direction before opening a missing book. Esc and Tab
        // must still let the operator change sides after cancelling a search.
        const book=form.elements.book||form.elements.party;
        const action=manualKindKey(e,quickChoices,book);
        if(!action)return;
        if(action==="lookup"){
          e.preventDefault();
          if(!writing&&!kind.disabled){
            book.focus();
            book.closest(".entryBook")?.querySelector("button")?.click();
          }
          return;
        }
        if(quickChoices.includes(action)){
          e.preventDefault();
          if(writing||kind.disabled||kind.value===action)return;
          kind.value=action;
          kind.dispatchEvent(new Event("input",{bubbles:true}));
          kind.dispatchEvent(new Event("change",{bubbles:true}));
          return;
        }
        // Space opens the native select. The dialog handles Enter navigation.
        if(action==="choose"&&e.key===" ")return;
        e.preventDefault();
        if(action==="choose"&&!writing&&!kind.disabled){
          try{kind.showPicker?.();}catch{ /* Keep the current side if the picker is blocked. */ }
        }
      };
    }
    const terms={current:null,notice:null};
    if(form.elements.costType){
      terms.notice=document.createElement("p");
      terms.notice.className="baljuWarning";
      terms.notice.dataset.termReset="";
      terms.notice.dataset.internalNote="";
      terms.notice.setAttribute("role","status");
      terms.notice.hidden=true;
      $("priceInfo").after(terms.notice);
      terms.priceHint=document.createElement("p");
      terms.priceHint.className="baljuWarning";
      terms.priceHint.dataset.retainedPrice="";
      terms.priceHint.setAttribute("role","status");
      terms.priceHint.hidden=true;
      terms.priceMessage=document.createElement("span");
      terms.priceHint.append(terms.priceMessage);
      if((manual||copyReview)&&op==="add"){
        const keep=document.createElement("button");
        keep.type="button";
        keep.dataset.keepPrice="";
        keep.textContent="현재 단가 유지";
        keep.onclick=()=>{
          const f=form.elements;
          if(writing||terms.priceHint.hidden||!f.party.value||
             f.price.disabled||f.price.readOnly||!f.price.reportValidity())return;
          // Acknowledging a manual price must not adopt a quote or confirm its tax.
          terms.priceBasis=retainedPriceBasis(null,taxScope(f),f.price.value);
          form.oninput();
          (terms.taxHint&&!terms.taxHint.hidden?f.tax:f.price).focus();
        };
        terms.priceHint.append(" ",keep);
      }
      terms.notice.after(terms.priceHint);
      form.elements.price.addEventListener("input",()=>{terms.priceBasis=null;});
    }
    // Only apply to the same form and line. Input, filtering and sorting
    // replace the button or its status text. Batch selection also redraws
    // the status on each change even though the apply button stays put.
    let clearPriceCheck;
    function verifyTax(button,targets,status=null){
      const party=form.elements.party.value,kind=form.elements.kind.value;
      return verifyPrice(button,fresh=>manualTaxSourceError(db,fresh,party,kind,targets),status,true);
    }
    async function verifyPrice(button,validate,status=null,taxCheck=false){
      if(writing||!dialog.open||!button.isConnected||button.hasAttribute("data-price-checking"))return false;
      const owner=button.closest("dialog");
      clearPriceCheck?.();
      const current=()=>clearPriceCheck===clear&&button.isConnected&&message.isConnected&&owner.open&&dialog.open&&!writing&&
        (owner!==dialog||!document.querySelector("dialog[open]:not(#moneyDialog)"));
      const container=status||button.parentElement;
      container.querySelector("[data-price-check]")?.remove();
      const message=document.createElement("small");
      message.dataset.priceCheck="";
      if(taxCheck)message.dataset.taxCheck="";
      message.style.display="block";
      if(status)status.append(message);
      else{
        message.setAttribute("role","status");
        button.after(message);
      }
      const clear=clearPriceCheck=(keepMessage=false)=>{
        delete button.dataset.priceChecking;
        button.removeAttribute("aria-busy");
        if(!keepMessage)message.remove();
        clearPriceCheck=null;
      };
      button.dataset.priceChecking="";
      button.setAttribute("aria-busy","true");
      const subject=taxCheck?"품목 과세 구분":"단가 정보";
      message.textContent=subject+" 확인 중…";
      let error;
      try{
        const fresh=await api();
        if(current())error=validate(fresh);
      }catch{
        error=subject+(taxCheck?"을":"를")+" 확인하지 못했습니다. 다시 시도하세요.";
      }
      if(clearPriceCheck!==clear)return false;
      const valid=current();
      clear(valid&&error);
      if(!valid)return false;
      if(error){
        message.style.color="var(--alert)";
        message.textContent=error;
        message.scrollIntoView({block:"nearest"});
        return false;
      }
      return true;
    }

    function checkPrice(button,row,latest=false,status=null){
      const f=form.elements;
      const scope={party_id:f.party.value,sku_id:f.sku.value,kind:f.kind.value,trade_date:priceCutoff(f.date)};
      const periods=db.finance.closedPeriods;
      return verifyPrice(button,fresh=>{
        const error=priceSourceError(db,fresh,row,scope,latest);
        if(error||!manual||!reloadLinks)return error;
        if(periods!==db.finance.closedPeriods||form.querySelector("[data-closed-period] button:disabled"))
          return "마감 확인이나 연결 거래 조회가 끝난 뒤 단가를 다시 적용하세요.";
        // Reuse the validated read for returns and duplicate checks. The
        // historical price list itself still belongs to the opening register.
        const rows=batch?.dueRows()||[{sku:scope.sku_id}];
        const issue=tradeRefreshError(db,fresh,scope.party_id,scope.kind,rows);
        if(issue)return issue;
        replaceLinkSnapshot(fresh);
        linkStatus.textContent="";
        return "";
      },status);
    }
    function rememberTerms(withQuantity,privateId=null,recentId=null){
      // Matching amounts alone do not mean the user chose the party's quote.
      if(privateId)payload.privateBasis=privateId;
      else delete payload.privateBasis;
      const f=form.elements;
      if(!f.costType)return;
      terms.priceBasis=null;
      if(withQuantity)terms.qtyBasis=null;
      const qtySource=terms.current?.recentQtyId||(terms.current?.recentPair&&terms.current.recentId);
      const qtyOrigin=withQuantity?(privateId?"전용품목":recentId?null:"품목대장"):terms.current?.qtyOrigin;
      terms.current={kind:f.kind.value,party:f.party.value,sku:f.sku.value,
        qty:withQuantity?f.qty.value:terms.current?.qty,price:f.price.value};
      if(qtyOrigin)terms.current.qtyOrigin=qtyOrigin;
      if(privateId)terms.current.privatePriceOrigin=true;
      if(!withQuantity&&qtySource)terms.current.recentQtyId=qtySource;
      if(recentId)Object.assign(terms.current,{recentId,recentPair:withQuantity});
      terms.notice.hidden=true;
    }
    let linkSnapshot=db,returnReview;
    const latestReturns=()=>returnReview??=draftReturnReview(linkSnapshot.finance);
    const linkedReturnNote=row=>linkSnapshot&&row.balju_line&&!row.movement_id?latestReturns().linked(row):"";
    function priceIssue(row){
      if(!row||linkSnapshot===db)return "";
      if(!linkData(row.party_id,row.sku_id))return "연결 거래와 대조 불가 · 장부를 다시 조회하세요.";
      return latestReturns().priceIssue(row);
    }
    function priceContext(row){
      return priceIssue(row)||(row&&latestReturns().priceRoom(row));
    }
    if($("addManualItem"))batch=manualItemEditor(form,products,payload,db,terms,taxFreeItems,entries,{linkData,linkedReturnNote,priceContext},focusSlipField,
      multiCopy?statementCopy.slice(1):[],refreshInput,verifyPrice,verifyTax,finishAmount);
    if(batch||copyReview)checkTotal=bindTotalCheck(form,batch,focusSlipField,taxFreeItems);
    const updateCopyQuantity=copyReview?bindQuantityReview(form,terms,
      sku=>db.finance.products.find(p=>p.id===sku)?.unit,focusSlipField,true):null;
    if(batch&&form.elements.slipNote)form.elements.slipNote.title="품목을 선택하기 전에는 F12로 품목 찾기";
    const reviewCandidates=source&&bindFileCandidates(form,source,payload);
    if(source)checkTotal=bindSourceTotal(form,source,taxFreeItems.has(source.sku.id));
    $("moneyError").textContent="";
    const findItem=$("findItem");
    const itemHistory=$("voucherItemHistory");
    if(itemHistory)itemHistory.onclick=()=>{
      if(writing||!dialog.open||itemHistory.hidden)return;
      if(op==="credit"){
        const originalProduct=returnHistoryData?.finance.products.find(p=>p.id===r.sku_id);
        if(originalProduct)showVoucherHistory(returnHistoryData,r.party_id,r.kind,originalProduct,{returnEntry:r.id});
        return;
      }
      const sku=form.elements.sku;
      if(sku.disabled||!sku.value)return;
      const product=db.finance.products.find(p=>p.id===sku.value);
      if(product)showVoucherHistory(db,form.elements.party.value,form.elements.kind.value,product,
        {through:!source&&!shipment&&priceCutoff(form.elements.date),linked:linkData(form.elements.party.value,product.id)});
    };
    const issued=$("lookupSaleStatements");
    const purchases=$("lookupPurchaseLinks");
    function showPriorState(state){
      const label={draft:"미확정",posted:"이미 확정됨",reversed:"확정 취소됨",missing:"목록에 없음",unknown:"상태 확인 필요"};
      form.querySelector("[data-previous-status]").textContent=" · 최근 조회 · "+label[state];
    }
    function replaceLinkSnapshot(fresh){
      if(fresh){
        reviewReference(batch?.dueRows().length||1,fresh.finance.entries);
        if(priorLines){
          const valid=priorLines.every(row=>tradeLinkSnapshotMatches(db,fresh,row.party_id,row.sku_id,row.kind));
          priorState=valid?previousTradeState(priorLines,fresh.finance.entries):"unknown";
          showPriorState(priorState);
        }
        db.finance.closedPeriods=fresh.finance.closedPeriods;
      }
      linkSnapshot=fresh;
      returnReview=null;
    }
    function linkData(party,sku){
      if(linkSnapshot===db)return db;
      return tradeLinkSnapshotMatches(db,linkSnapshot,party,sku,form.elements.kind.value)?linkSnapshot:null;
    }
    // Keep the duplicate warnings and the next lookup on the same validated snapshot.
    function syncTradeLookup(button,fresh){
      if(!dialog.open||!button.isConnected||writing)return;
      replaceLinkSnapshot(fresh);
      if(linkStatus)linkStatus.textContent="";
      form.oninput();
    }
    if(purchases)purchases.onclick=()=>{
      const fields=form.elements;
      if(!writing&&dialog.open)purchaseLinks(db,api,fields,linkData(fields.party.value,fields.sku.value),
        fresh=>syncTradeLookup(purchases,fresh));
    };
    const orders=$("lookupSaleOrders");
    if(issued)issued.onclick=()=>{
      const {party,kind}=form.elements;
      if(writing||!dialog.open||kind.value!=="sale"||!party.value)return;
      const current=linkData(party.value,form.elements.sku.value);
      if(!Array.isArray(current?.finance.revisions)||!Array.isArray(current.finance.products)){
        // Never fall back to the opening register after a failed or partial refresh.
        const message="거래명세서 내역을 확인하지 못했습니다. 연결 거래를 다시 조회하세요.";
        if(!reloadLinks){$("moneyError").textContent=message;return;}
        reloadLinks.hidden=linkStatus.hidden=false;
        linkStatus.textContent=message;
        linkStatus.style.color="var(--alert)";
        reloadLinks.focus();
        return;
      }
      statementRegister(current,{scope:party.value},api,refresh,null,id=>showEntryHistory(current,api,id));
    };
    function findCatalog(initialQuery="",fromPrivate=false){
      const f=form.elements;
      if(!f.party.value){
        f.party.focus();
        f.party.closest(".entryBook")?.querySelector("button")?.click();
        return;
      }
      if(f.sku.disabled)return;
      // Cancel returns to the item selector for button users. Preserve the
      // originating input when a shortcut opens the picker from another field.
      if(document.activeElement===findItem)f.sku.focus();
      const options=voucherProducts(stockData||db,f.kind.value,f.party.value);
      const traded=tradedProductScope(db.finance,f.kind.value,f.party.value);
      findLedgerRow(options,f.sku.value,"sku",db.actor,id=>{
        if(!dialog.open||f.sku.disabled||!products.has(id))return;
        f.sku.value=id;
        form.oninput();
        // Only an explicit catalog choice advances a full slip. Quick entry
        // puts the memo before quantity and keeps its own navigation order.
        withPendingCategory(()=>{
          if(quickDay||f.qty.disabled||f.qty.readOnly)f.sku.focus();
          else focusSlipField(f.qty);
        });
      },stockData||db,null,traded,{initialQuery,fromPrivate,stockSide:f.kind.value,historyPartyId:f.party.value});
    }
    if(findItem)findItem.onclick=()=>findCatalog();
    if(manual&&findItem&&form.elements.sku&&form.elements.qty){
      const {sku,qty}=form.elements;
      // Only a quick-entry detour from the SKU has a return destination.
      // Normal quantity entry still advances to the price.
      let returnSku="";
      const switchItemQuantity=e=>{
        if(!plainEntryKey(e,true))return;
        if(e.key==="Enter"&&e.target===qty&&returnSku&&returnSku===sku.value&&!sku.disabled){
          e.preventDefault();
          if(writing||e.repeat||!qty.reportValidity())return;
          focusSlipField(sku);
          return;
        }
        if(e.code!=="NumpadDivide")return;
        if(sku.disabled||qty.disabled||qty.readOnly||findItem.hidden||!sku.value)return;
        e.preventDefault();
        if(writing||e.repeat)return;
        returnSku=quickDay&&e.target===sku?sku.value:"";
        focusSlipField(e.target===sku?qty:sku);
      };
      qty.addEventListener("blur",()=>{returnSku="";});
      sku.addEventListener("keydown",switchItemQuantity);
      qty.addEventListener("keydown",switchItemQuantity);
    }
    const returnDate=form.querySelector("[data-return-date]");
    const dateHint=form.querySelector(".movementDate");
    const dateChoice=()=>{
      const f=form.elements;
      if(canResetTradeDate){
        const choice=closedDateChoice(db.finance.closedPeriods,f.party.value,f.kind.value,f.date.value,kstDate());
        if(copyDate&&!choice)return copiedTradeDateChoice(db.finance.closedPeriods,r,f.party.value,f.kind.value,f.date.value,kstDate());
        if(choice!==undefined)return choice;
      }
      if(lastDay)return carried&&f.date.value===lastDay?
        {text:"이 장부의 직전 입력일입니다.",label:"오늘로 변경",value:kstDate()}:null;
      if(creditDateLimit){
        if(!f.date.validity.rangeUnderflow||latestActivity>kstDate()||
            closedTradePeriod(db.finance.closedPeriods,r.party_id,f.kind.value,latestActivity))return null;
        return {text:"실제 반품일이 "+latestActivity+"인 경우에만 변경하세요.",label:"마지막 연결 거래일로 변경",value:latestActivity};
      }
      if(op==="credit"&&(journalDay||!recoveries.length)){
        const carriedDay=journalDay&&f.date.value===journalDay;
        if(carriedDay||f.date.validity.rangeUnderflow)
          return journalReturnDateChoice(db.finance.closedPeriods,payload.party,f.kind.value,f.date.value,f.date.min,kstDate(),r.trade_date);
      }
      if(journalDay)return f.date.value===journalDay?
        {text:"일일 거래내역에서 선택한 날짜입니다.",label:"오늘로 변경",value:kstDate()}:null;
      const move=shipment||recoveries.find(m=>m.action_id===f.movement.value);
      return movementDateChoice(move,f.date.value,f.date.min,f.date.max,
        db.finance.closedPeriods,payload.party??f.party?.value,f.kind.value);
    };
    if(dateHint)dateHint.querySelector("button").onclick=()=>{
      const choice=dateChoice();
      if(writing||!choice?.value)return;
      if(journalDay||lastDay||canResetTradeDate)form.elements.date.max=kstDate();
      form.elements.date.value=choice.value;
      form.oninput();
      form.elements.date.focus();
    };
    const refreshDateChoice=()=>{
      if(!dateHint)return;
      const choice=dateChoice();
      dateHint.hidden=!choice;
      const info=dateHint.querySelector("small"),change=dateHint.querySelector("button");
      if(info.textContent!==(choice?.text||""))info.textContent=choice?.text||"";
      change.hidden=!choice?.value;
      change.textContent=choice?.label||"";
    };
    const updatePeriod=bindPeriodCheck(op==="reverse"?r:null,refreshDateChoice);
    const cashDateHint=form.querySelector("[data-cash-date]");
    const partyHint=form.querySelector("[data-entry-party]");
    const scopedParty=partyHint&&regular?db.parties.find(p=>p.id===scope):null;
    const partyDetails=form.querySelector("[data-slip-party-info]");
    const slipParty=()=>form.elements.party?.value??payload.party;
    if(partyDetails)partyDetails.onclick=()=>partyInfo(db,api,slipParty(),null,true);
    const balanceHint=form.querySelector("[data-slip-balance]");
    // Copy and F9 already checked the source against a newer snapshot.
    // Keep the ledger choices stable, but never reuse the pre-check balances.
    let balanceDb=copyBooks?cashBalanceSnapshot(db,copyBooks):db;
    const copyBook=copying&&needsBook?document.createElement("small"):null;
    if(copyBook){
      copyBook.dataset.copyBook="";
      copyBook.setAttribute("aria-live","polite");
      balanceHint.before(copyBook);
    }
    const decisionRows=r?.receipt_group?db.finance.entries.filter(e=>e.receipt_group===r.receipt_group):[r];
    let currentCashDraft=previousDraft;
    function updateRepeatCash(){
      if(!repeatCash)return;
      showRepeatWarning(repeatedCashWarning(previousDraft,form.elements,balanceDb.finance.books,currentCashDraft));
    }
    bindBalanceRefresh(op,decisionRows,needsBook&&op==="add"&&balanceHint,(updated,latest)=>{
      // Clear the previous forecast before fetching. Never combine a stale draft with a fresh balance.
      const current=repeatCash&&refreshedCashDraft(previousDraft,latest);
      if(latest&&current?.state==="unknown")throw new Error();
      if(latest)reviewReference?.(1,latest);
      balanceDb=updated;
      if(repeatCash){
        currentCashDraft=current;
        showPriorState(!current?"missing":current.reversal_id?"reversed":current.state);
      }
      updateRepeatCash();
      previewCashEntry(balanceHint,form.elements.kind.value,balanceDb);
    });
    const qtyLabel=form.querySelector("[data-qty-label]");
    if(op==="credit")qtyLabel.style.textWrap="balance";
    const productPanel=form.querySelector("[data-slip-product]");
    let productKey;
    function renderProductInfo(){
      if(!productPanel?.open)return;
      const f=form.elements;
      if(!f.sku.value||f.sku.disabled)return;
      const [row]=voucherProducts(stockData||db,f.kind.value,f.party.value,f.sku.value);
      if(!row)return;
      const [,label,,info]=row;
      productPanel.querySelector("div").replaceChildren(...[label,...info.labels,...info.inventory].map(text=>{
        const line=document.createElement("div");
        line.textContent=text;
        return line;
      }));
    }
    if(productPanel)productPanel.ontoggle=renderProductInfo;
    let displayedSku;
    let balanceId;
    const updatePayment=form.elements.planBook?bindPaymentFields(true):null;
    const planBalance=form.querySelector("[data-plan-balance]");
    const updateDue=batch&&$("setDuePlan")?bindDueDraft(form,payload,batch,db):null;
    const updateDescription=$("findDescription")?bindDescription(form,db,api,terms,reviewSide):null;
    const proof=form.elements.noProof;
    let proofState=null;
    if(proof)proof.oninput=()=>{proofState.checked=proof.checked;};
    const calculate=$("calculateAmounts");
    if(calculate){
      if(copyReview||multiCopy){
        const basis=manualTaxBasis(form.elements,copyReview);
        if(basis)terms.taxBasis={...basis,method:"전표 복사",sourceDay:r.trade_date};
      }
      calculate.onclick=()=>{
        if(batch?.deferTaxReview(calculate))return;
        // F4 opens the dialog before blur. Snapshot the same tax as a button click.
        finishAmount();
        openManualAmounts(form,terms,taxFreeItems.has(form.elements.sku.value),batch,verifyTax);
      };
      form.elements.tax.addEventListener("input",()=>{terms.taxBasis=enteredTaxBasis(form.elements,copyReview);});
      terms.taxHint=document.createElement("p");
      terms.taxHint.className="baljuWarning";
      terms.taxHint.dataset.taxReview="";
      terms.taxHint.setAttribute("role","status");
      terms.taxMessage=document.createElement("span");
      const keep=terms.keepTax=document.createElement("button");
      keep.type="button";
      keep.dataset.keepTax="";
      keep.textContent="현재 세액 유지";
      keep.onclick=()=>{
        if(writing||terms.taxHint.hidden)return;
        const f=form.elements,next=manualTaxBasis(f,copyReview);
        if(next&&[f.qty,f.price,f.tax].every(field=>field.reportValidity())){
          terms.taxBasis={...next,method:"세액 유지 확인"};
          terms.roundingBasis=null;
          form.oninput();
          f.tax.focus();
        }else if(!next)f.tax.focus();
      };
      const review=terms.reviewTax=document.createElement("button");
      review.type="button";
      review.dataset.recalculateTax="";
      review.setAttribute("aria-haspopup","dialog");
      review.onclick=()=>{
        if(!writing&&!terms.taxHint.hidden&&!calculate.hidden)calculate.click();
      };
      terms.taxHint.append(terms.taxMessage," ",review," ",keep);
      calculate.closest(".lineAmounts").after(terms.taxHint);
    }
    const zeroTax=$("zeroQuickTax");
    if(zeroTax)zeroTax.onclick=()=>{
      const tax=form.elements.tax;
      if(writing||zeroTax.hidden||tax.disabled||tax.value||tax.validity.badInput)return;
      tax.value="0";
      terms.taxBasis=enteredTaxBasis(form.elements,copyReview);
      form.oninput();
      tax.focus();
    };
    const pad=$("pricePad");
    if(pad)pad.onclick=()=>{
      if(batch?.deferTaxReview(pad))return;
      const f=form.elements;
      const cashBook=needsBook&&!connected&&f.date.validity.valid&&!form.querySelector("[data-refresh-cash-balance]:disabled")?
        balanceDb.finance.books.find(b=>b.id===f.book.value&&b.opening_date<=f.date.value):null;
      openPriceCalculator(form,!source&&!shipment&&!connected&&!f.costType?.value&&f.kind?.value==="sale",cashBook,taxFreeItems.has(f.sku?.value),terms.roundingBasis,manual?terms:null);
    };
    const repeatCash=form.querySelector("[data-repeat-cash]");
    const repeatTrade=form.querySelector("[data-repeat-trade]");
    let repeatMessage="";
    function showRepeatWarning(message=repeatMessage){
      const panel=repeatCash||repeatTrade;
      if(!panel)return;
      repeatMessage=message;
      const primary=form.elements.slipCategory?.value;
      const change=message&&repeatedCategoryChange(previousDraft,db.finance.slipCategories||[],
        primary?[primary,...extraCategoryIds(form)]:[]);
      const text=change?message+" "+change:message;
      panel.hidden=!message;
      if(panel.textContent!==text)panel.textContent=text;
    }
    let priorState="draft";
    const priorLines=repeatTrade&&(voucherDetails(db.finance.entries,previousDraft)?.lines||[previousDraft]);
    const cashAccount=form.querySelector("[data-cash-account]");
    const reloadDraft=form.querySelector("[data-draft-stock]");
    const stockStatus=form.querySelector("[data-draft-status]");
    const reloadLinks=form.querySelector("[data-draft-links]");
    const linkStatus=form.querySelector("[data-link-status]");
    const originConflict=form.querySelector("[data-origin-conflict]");
    let originSnapshot,originParty;
    let stockOptionsChanged=false,draftRevision=0;
    async function refreshDraft(button,status,label,apply){
      if(writing||button.hidden||button.disabled||!dialog.open||!form.contains(button))return;
      // The two refresh actions share the same closing periods. Avoid applying an older response last.
      const periodButton=button===reloadLinks&&form.querySelector("[data-closed-period] button");
      if(periodButton?.disabled)return;
      if(periodButton)periodButton.disabled=true;
      const f=form.elements,revision=draftRevision;
      // A file draft is opened on top of the import dialog.
      const overlays=source?"dialog[open]:not(#moneyDialog):not(#baljuDialog)":"dialog[open]:not(#moneyDialog)";
      const active=()=>dialog.open&&form.contains(button)&&!writing&&!$("moneyReload")&&
        !document.querySelector(overlays);
      button.disabled=true;
      status.textContent=label+" 조회 중…";
      status.style.color="";
      try{
        const fresh=await api();
        if(!active())return;
        if(draftRevision!==revision||form.querySelector("[data-price-checking]")){
          status.textContent="입력 중이므로 기존 조회값 유지 · "+label+"를 다시 조회하세요.";
          return;
        }
        const rows=batch?.dueRows()||[{sku:f.sku.value,manualStock:f.manualStock?.value}];
        const error=apply(fresh,rows,f.party.value,f.kind.value);
        if(error){
          status.textContent=error+" 기존 조회값 유지";
          status.style.color="var(--alert)";
          return;
        }
        form.oninput();
        const time=fresh.asOf?.slice(11,19);
        status.textContent=(button===reloadDraft?"전체 품목 ":"")+label+" 조회 완료"+(time?" · "+time+" (한국)":"");
        if(button===reloadLinks)status.textContent+=" · 정산 마감 반영";
        if(button===reloadLinks&&!source&&!shipment)status.textContent+=" · 이전 단가와 F8 내역은 기존 조회 기준";
      }catch{
        if(active()){
          status.textContent=label+" 조회 실패 · 기존 조회값 유지 · 다시 시도하세요.";
          status.style.color="var(--alert)";
        }
      }finally{
        if(periodButton)periodButton.disabled=false;
        if(form.contains(button)){
          button.disabled=false;
          if(!active())status.textContent="";
        }
      }
    }
    if(reloadLinks)reloadLinks.onclick=()=>refreshDraft(reloadLinks,linkStatus,originConflict?"기존 전표":"연결 거래",(fresh,rows,party,kind)=>{
      const issue=tradeRefreshError(db,fresh,party,kind,rows);
      if(issue)return issue;
      if(shipment){
        const error=shipmentRefreshError(db,fresh,shipment);
        if(error)return error;
      }
      // Refresh duplicate and date checks together. Keep the selected order and price basis.
      replaceLinkSnapshot(fresh);
      const error=$("moneyError");
      if(source&&error.textContent.startsWith("기존 전표 후보가 변경되었습니다."))error.textContent="";
    });
    if(reloadDraft)reloadDraft.onclick=()=>refreshDraft(reloadDraft,stockStatus,"재고",(fresh,rows,party,kind)=>{
      const error=draftStockError(stockData,fresh,party,kind,rows);
      if(error)return error;
      const {stock,holds,componentRecipes}=fresh;
      stockData={...stockData,stock,holds,componentRecipes};
      batch?.replaceStock(stockData);
      renderProductInfo();
      stockOptionsChanged=true;
    });
    const kitRequirements=form.querySelector("[data-kit-requirements]");
    const retainedCash=form.querySelector("[data-cash-retained]");
    let cashBasis;
    const tradeAccount=form.querySelector("[data-trade-account]");
    // File-backed drafts compare exact source amounts first on the server.
    // ERP shipments lock the quantity, while their price and tax are entered here.
    const roundTrade=op==="add"&&!needsBook&&!source;
    function alignTradeTax(editing){
      const f=form.elements;
      if(!roundTrade||!f.tax||f.tax.readOnly||f.costType?.value||!trades.includes(f.kind.value)){
        terms.roundingBasis=null;
        return null;
      }
      const row={party:f.party?.value,kind:f.kind.value,sku:f.sku?.value,
        qty:f.qty.value,price:f.price.value,tax:f.tax.value};
      if(manual)terms.roundingBasis=retainedRoundingBasis(row,terms.roundingBasis);
      if(f.tax.disabled){
        terms.roundingBasis=lineRoundingBasis(row,terms.roundingBasis);
        return null;
      }
      const baseTax=taxForRepricedLine(row,terms.roundingBasis);
      if(baseTax!==row.tax){
        if(terms.taxBasis?.tax===row.tax)terms.taxBasis={...terms.taxBasis,tax:baseTax};
        row.tax=f.tax.value=baseTax;
      }
      const result=roundItemGross(row.qty,row.price,row.tax,taxFreeItems.has(row.sku));
      terms.roundingBasis=lineRoundingBasis(row,terms.roundingBasis);
      if(!result)return terms.roundingBasis?.change||null;
      if(result.error||editing)return result;
      const old=f.tax.value;
      f.tax.value=String(result.tax);
      if(terms.taxBasis?.tax===old)terms.taxBasis={...terms.taxBasis,tax:f.tax.value};
      terms.roundingBasis=lineRoundingBasis({...row,tax:f.tax.value},null,result);
      return result;
    }
    // Keyboard actions can snapshot a line before the number input blurs.
    // Finish the same adjustment as a click, then update the active batch row.
    function finishAmount(onBlur=false){
      const field=form.elements.tax,before=field?.value;
      alignTradeTax(false);
      // Input already rendered the projected tax in priceInfo. Keep its buttons
      // mounted across blur so the pending pointer click reaches the same node.
      if(field?.value!==before)refreshInput(null,false,onBlur);
    }
    if(roundTrade){
      for(const field of [form.elements.qty,form.elements.price,form.elements.tax]){
        field.addEventListener("blur",event=>{
          // A move from price to tax must not replace text the operator is about to edit.
          if(["qty","price","tax"].includes(event.relatedTarget?.name))return;
          if(!writing&&form.contains(field)&&dialog.open)finishAmount(true);
        });
      }
      form.elements.tax.addEventListener("input",()=>{terms.roundingBasis=null;});
      form.elements.tax.dataset.roundTrade="";
    }
    form.oninput=e=>refreshInput(null,!!e&&["qty","price","tax"].includes(e.target?.name));
    function refreshInput(restoredLine,editingAmount=false,keepPriceInfo=false){
      if(!draft)return updatePeriod?.();
      draftRevision++;
      // Tax buttons survive line switches. Invalidate pending actions on edits
      // and restores before a late result can write to a different line.
      if(form.querySelector("[data-price-checking]"))clearPriceCheck?.();
      form.querySelector("[data-tax-check]")?.remove();
      const kindField=form.elements.kind;
      if(kindField){
        const tone=tradeTone(kindField.value);
        if(tone)kindField.dataset.tradeTone=tone;
        else delete kindField.dataset.tradeTone;
      }
      if(tradeAccount){
        const kind=form.elements.kind.value;
        const label="계정과목 · "+journalAccount(kind)+(kind.endsWith("_return")?" 감액":"")+" (자동)";
        if(tradeAccount.textContent!==label)tradeAccount.textContent=label;
      }
      if(cashAccount){
        const kind=form.elements.kind.value;
        let warning="";
        if(manual){
          const book=form.elements.book.value;
          const key=books.find(b=>b.id===book)?.profile?.auto_category;
          applyBookCategory?.(book,key,"입출금 장부");
          if(key&&!applyBookCategory)warning=inactiveCategoryMessage("입출금 장부");
        }
        const guide=kind==="income"?"미수금은 그대로입니다. 매출 대금은 입출내역 관리에서 ‘매출 수금’을 선택하세요.":
          "미지급금은 그대로입니다. 매입 대금은 입출내역 관리에서 ‘매입 지급’을 선택하세요.";
        const label=["계정과목 · "+journalAccount(kind)+" (자동)",cashReportHint(books,form.elements.book.value),guide,warning].filter(Boolean).join(" · ");
        if(cashAccount.textContent!==label)cashAccount.textContent=label;
        const review=cashEntryReview(cashBasis,kind,form.elements.book.value,form.elements.price.value);
        cashBasis=review.basis;
        retainedCash.hidden=!review.warning;
        if(retainedCash.textContent!==review.warning)retainedCash.textContent=review.warning;
      }
      if(carried){
        const f=form.elements;
        if(f.date.value!==lastDay)carried=false;
        else if((needsBook?f.book:f.party).value!==scope||!needsBook&&f.kind.value!==initial){
          carried=false;
          f.date.value=kstDate();
        }
      }
      if(direct&&op==="add"&&!copying){
        const f=form.elements,id=(needsBook?f.book:f.party).value;
        if(savedMemo&&(savedMemo.id!==id||savedMemo.date!==f.date.value)){
          savedMemo=null;
          memoStatus.hidden=true;
          memoStatus.textContent="";
        }
        const caption=quickDay?"빠른전표입력":view.journalEntry?"거래 입력":"수기 거래 입력";
        const title=$("moneyTitle"),heading=caption+" · "+kinds[f.kind.value];
        const selectedBook=needsBook?books.find(b=>b.id===id):db.parties.find(p=>p.id===id);
        const label=selectedBook?manualBookCaption(selectedBook,needsBook):"";
        if(title.firstChild?.textContent!==heading||title.lastElementChild?.textContent!==(label||undefined)){
          title.textContent=heading;
          if(label){
            const account=document.createElement("small");
            account.style.cssText="display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-weight:normal";
            account.title=account.textContent=label;
            title.append(account);
          }
        }
      }else if(view.journalEntry&&!copying&&!quickDay&&!shipment&&!recoveryId)$("moneyTitle").textContent="거래 입력 · "+kinds[form.elements.kind.value];
      if(partyHint){
        const field=form.elements.party;
        const label=field.value?field.selectedOptions[0].text:form.elements.costType?
          missingTradeParty(form.elements.kind.value,scopedParty,field.options.length>1):"";
        partyHint.toggleAttribute("data-required",!field.value&&!!form.elements.costType);
        if(partyHint.textContent!==label)partyHint.textContent=label;
      }
      if(partyDetails)partyDetails.hidden=!slipParty();
      const selectedId=needsBook?form.elements.book.value:slipParty();
      const previousParty=balanceId;
      if(!needsBook&&balanceId!==selectedId){
        balanceId=selectedId;
        showSlipBalance(balanceHint,selectedId,needsBook);
      }
      syncSlipWeekday(form.elements.date);
      if(!returnDate){
        refreshDateChoice();
        if(op==="settle")updateCashDate(cashDateHint,r.trade_date,r.party_id);
        else updateCashDate(cashDateHint);
        updatePeriod?.();
      }
      const previousStock=form.elements.manualStock?.value;
      if(form.elements.costType){
        const f=form.elements,charge=Boolean(f.costType.value);
        const missing=!f.party.value;
        // A charge replaces item-specific controls and fixes the quantity at one.
        const focused=document.activeElement;
        if(charge&&dialog.open&&!f.costType.disabled&&
           ([f.sku,f.manualStock,findItem,itemHistory,calculate,purchases,orders,reloadLinks].includes(focused)||
            focused?.matches("[data-item-note],[data-supply-review]")||(focused===f.qty&&!f.qty.readOnly))){
          f.costType.focus();
        }
        if(reloadLinks){
          reloadLinks.hidden=linkStatus.hidden=missing||(charge&&!(repeatTrade&&previousDraft.cost_type));
        }
        if(issued)issued.hidden=missing||f.kind.value!=="sale";
        if(purchases)purchases.hidden=missing||charge||f.kind.value!=="purchase";
        if(orders)orders.hidden=missing||charge||f.kind.value!=="sale";
        if(manual){
          const inactive=db.finance.partyInactiveCategories?.includes(f.party.value);
          if(applyBookCategory)applyBookCategory(f.party.value,db.finance.partyAutoCategories?.[f.party.value],"거래처",inactive);
          else{
            let warning=form.querySelector("[data-inactive-party-category]");
            if(inactive&&!warning){
              warning=document.createElement("small");
              warning.dataset.inactivePartyCategory="";
              warning.setAttribute("role","status");
              f.party.parentElement.after(warning);
            }
            if(warning)warning.textContent=inactive?inactiveCategoryMessage("거래처"):"";
          }
        }
        // A kind change can disable the active field before the new party is picked.
        if(missing&&dialog.open&&!f.party.disabled&&[f.sku,f.qty,f.price,f.tax,f.manualStock].includes(document.activeElement)){
          f.party.focus();
        }
        f.sku.disabled=charge||missing;
        f.qty.disabled=f.price.disabled=f.tax.disabled=missing;
        if(findItem){
          findItem.hidden=charge||!products.size;
          itemHistory.hidden=findItem.hidden||missing||!f.sku.value;
          findItem.textContent=missing?(f.kind.value==="sale"?"매출처 먼저 선택":"매입처 먼저 선택"):"품목 찾기";
          f.sku.title=f.qty.title=findItem.hidden||missing?"":"품목 찾기 (F12)";
          if(manual&&f.sku.title&&f.sku.value){
            f.sku.title+=quickDay?" · 숫자 키패드 ÷ 수량으로 이동 후 Enter로 품목 복귀":" · 숫자 키패드 ÷ 수량으로 이동";
            f.qty.title+=" · 숫자 키패드 ÷ 품목으로 이동";
          }
          if(quickDay&&f.sku.title&&!f.sku.disabled&&f.sku.value)
            f.sku.title+=f.memo.readOnly?" · Enter로 수량 이동":" · Enter로 적요 이동";
        }
        f.qty.readOnly=charge;
        if(charge)f.sku.value="";
        if(terms.current){
          const previous=terms.current;
          const {keep,resetQty,resetPrice}=checkAppliedTerms(previous,{
            kind:f.kind.value,party:f.party.value,sku:f.sku.value,qty:f.qty.value,price:f.price.value
          });
          terms.current=keep;
          if(resetQty||resetPrice){
            if(resetQty)f.qty.value="1";
            if(resetPrice)f.price.value="";
            f.tax.value="";
            if(f.manualStock)f.manualStock.value="";
            delete payload.privateBasis;
            terms.cleared={...previous,resetQty,resetPrice};
            terms.notice.hidden=false;
          }
        }
        if(charge)f.qty.value="1";
        if(f.tax.value!==""&&f.price.value!=="")terms.notice.hidden=true;
        if(!terms.notice.hidden&&terms.cleared){
          const text=clearedTermsNotice(db,terms.cleared,taxScope(f));
          if(terms.notice.textContent!==text)terms.notice.textContent=text;
        }
        const scopeKey=missing?null:taxScope(f);
        terms.priceBasis=retainedPriceBasis(terms.priceBasis,scopeKey,f.price.value);
        const review=scopeKey&&terms.priceBasis&&terms.priceBasis.scope!==scopeKey;
        terms.priceHint.hidden=!review;
        const message=review?`거래처, 거래 구분, 거래 항목 또는 품목이 바뀌었습니다. 이전에 입력한 단가와 세액을 확인하세요. 이전 단가 기준 · ${previousScopeLabel(db,terms.priceBasis.scope)}`:"";
        if(terms.priceMessage.textContent!==message)terms.priceMessage.textContent=message;
        if(calculate){
          calculate.hidden=charge;
          calculate.disabled=missing;
          calculate.textContent=!f.price.value||/^0+$/.test(f.price.value)?"합계로 입력":"세액 계산";
        }
      }
      if(productPanel){
        const f=form.elements,key=[f.kind.value,f.party.value,f.sku.value,f.sku.disabled].join("/");
        if(productKey!==key){
          productKey=key;
          productPanel.open=false;
          productPanel.querySelector("div").replaceChildren();
          productPanel.hidden=!f.sku.value||f.sku.disabled;
        }
      }
      if(qtyLabel&&op!=="credit"){
        const sku=connected?r.sku_id:form.elements.sku.value;
        if(displayedSku!==sku){
          displayedSku=sku;
          const unit=sku&&db.finance.products.find(p=>p.id===sku)?.unit;
          qtyLabel.textContent=unit?"수량 ("+unit+")":"수량";
        }
      }
      const chargeType=!connected&&form.elements.costType?.value;
      if(reloadDraft){
        reloadDraft.hidden=stockStatus.hidden=!!chargeType||!selectedId||!form.elements.sku.value;
      }
      if(chargeType||!stockData)showKitRequirements(kitRequirements,null,[]);
      if(allowStock&&chargeType){
        const key=form.elements.manualStock,hint=$("stockHint");
        if(previousStock)key.dataset.chargeReset="1";
        if(key.dataset.sku!==""||!key.disabled||key.value){
          key.replaceChildren(new Option("장부만 · 재고 미반영",""));
          key.dataset.sku="";
          delete key.dataset.resetWarehouse;
          key.disabled=true;
        }
        key.title="";
        hint.removeAttribute("data-shortage");
        const reset=key.dataset.chargeReset?"이전 창고 선택을 해제했습니다. ":"";
        const text=reset+costs[chargeType]+" 항목은 장부에만 반영하며 확정해도 재고가 바뀌지 않습니다.";
        if(hint.textContent!==text)hint.textContent=text;
      }else if(allowStock&&!stockData){
        if(useOriginStock)useOriginStock.hidden=true;
        $("stockHint").textContent="재고를 확인할 때까지 창고 선택과 반품 저장이 중단됩니다.";
        $("stockHint").removeAttribute("data-shortage");
      }else if(allowStock){
        const f=form.elements,sku=connected?r.sku_id:f.sku.value;
        const code=db.finance.products.find(p=>p.id===sku)?.code;
        const warehouses=stockData.stock.filter(s=>s.code===code);
        const stocks=[],kits=[];
        for(const s of warehouses){
          if(stockData.componentRecipes?.[s.id]?.parts.length)kits.push(s);
          else stocks.push(s);
        }
        const kitHint=kits.length?"세트 본품 · "+kits.slice(0,3).map(s=>s.warehouse).join(", ")+
          (kits.length>3?" 외 "+(kits.length-3)+"곳":"")+"에서는 장부만 선택하세요. "+
          (connected?"반품 재고는 구성품별로 별도 처리하세요.":"재고는 구성품별로 별도 처리하세요."):"";
        const key=f.manualStock;
        delete key.dataset.chargeReset;
        // A warehouse was explicitly chosen for one counterparty, even if
        // quantity and price were both typed and no lookup terms remain.
        const reason=restoredLine?restoredLine.warehouseReset:
          !connected&&manualWarehouseReset(previousStock,key.dataset.sku,sku,previousParty,selectedId);
        if(reason){
          key.dataset.resetWarehouse=reason;
          key.value="";
        }else if(restoredLine||key.dataset.sku!==sku)delete key.dataset.resetWarehouse;
        if(key.dataset.sku!==sku||stockOptionsChanged){
          const selected=connected||key.dataset.sku===sku?key.value:"";
          stockOptionsChanged=false;
          key.dataset.sku=sku;
          key.innerHTML='<option value="">장부만 · 재고 미반영</option>'+opts(stocks.map(s=>[s.id,warehouseOption(s)]));
          if(selected)key.value=selected;
        }
        if(restoredLine)key.value=restoredLine.manualStock||"";
        key.disabled=!stocks.length||(!connected&&!selectedId);
        const hint=$("stockHint"),stock=key.value&&stocks.find(s=>s.id===key.value);
        showKitRequirements(kitRequirements,stockData,key.value?[]:kits,f.qty.value,f.kind.value);
        const preview=stock&&!f.qty.validity.rangeOverflow&&manualStockPreview(stock,f.kind.value,f.qty.value);
        const text=!warehouses.length?"재고 반영은 창고가 등록된 품목을 선택하세요.":
          !key.value&&kitHint?kitHint:
          !key.value?"물류에서 이미 처리했다면 장부만 선택하세요. 초안 저장 시 수량은 바뀌지 않습니다.":
          !preview?"수량과 창고를 확인하세요. 초안 저장 시 수량은 바뀌지 않습니다.":
          (preview.warning?"재고 반영 요청 ":"확정 시 ")+
            movement({manual_stock_id:key.value,kind:f.kind.value,quantity:f.qty.value},false,stock.unit,warehouses)+"\n"+preview.text+
            manualHoldHint(stock,f.kind.value,connected?r.party_id:f.party?.value,stockData.holds);
        const advisory=!connected&&!key.value&&!kits.length&&unselectedStockHint(stocks,f.kind.value,f.qty.value);
        hint.toggleAttribute("data-shortage",Boolean(preview?.warning||advisory?.warning));
        const cap=returnStockLimit(f.kind.value,stock,f.qty.max);
        const ceiling=cap===null?"":"\n조회 기준 반출 가능 최대 "+money(cap)+stock.unit+
          " · 원전표 잔여와 판매가능 중 작은 수량입니다. 확정 시 재고를 다시 확인합니다.";
        const comparison=connected?"":advisory?advisory.text+
          manualHoldHint(stocks[0],f.kind.value,f.party.value,stockData.holds):manualWarehouseHint(stocks,key.value,preview?.warning);
        const originalStock=connected&&stocks.find(s=>s.id===r.manual_stock_id);
        const origin=connected&&returnWarehouseHint(r,originalStock?.warehouse,key.value,!!originalStock);
        if(useOriginStock)useOriginStock.hidden=key.disabled||key.value===r.manual_stock_id||!originalStock;
        if(key.value)delete key.dataset.resetWarehouse;
        if(!connected)key.title=key.value?"Enter로 다음 칸 이동 · Space로 창고 목록 열기":"Space로 창고 목록 열기";
        const reset=sku&&key.dataset.resetWarehouse?
          (key.dataset.resetWarehouse==="party"?"거래처가":"품목이")+" 바뀌어 이전 창고 선택을 해제했습니다. "+(code||"현재")+" 품목은 장부에만 반영합니다.\n":"";
        const message=reset+(origin?origin+"\n":"")+text+ceiling+(kitHint&&key.value?"\n"+kitHint:"")+comparison;
        if(hint.textContent!==message)hint.textContent=message;
      }
      const rounding=alignTradeTax(editingAmount);
      const values=new FormData(form);
      if(editingAmount&&rounding&&!rounding.error)values.set("tax",String(rounding.tax));
      if(batch){
        values.set("party",form.elements.party.value);
        values.set("kind",form.elements.kind.value);
      }
      if(source){
        const party=values.get("party");
        reviewCandidates(linkData(party,source.sku.id),party,values.get("date"));
      }
      if(shipment)for(const key of ["party","sku","kind"])values.set(key,payload[key]);
      if(source)for(const key of ["sku","kind"])values.set(key,payload[key]);
      const number=k=>BigInt(/^\d{1,12}$/.test(values.get(k))?values.get(k):0);
      if(!keepPriceInfo&&$("priceInfo")){
        const info=$("priceInfo");
        info.hidden=!values.get("sku");
        const scope={sku_id:values.get("sku"),kind:values.get("kind"),
          party_id:values.get("party"),trade_date:values.get("date")};
        const invalidDay=!source&&!shipment&&!usablePriceDay(form.elements.date);
        const basis=invalidDay?null:previousPrice(scope);
        info.className="priceNote";
        info.innerHTML=!scope.party_id?"거래처를 선택하세요.":
          invalidDay?"거래일을 확인한 뒤 이전 단가를 조회하세요.":
          (source||shipment?"":esc(scope.trade_date)+" 기준 · ")+(basis?"이전 확정 거래　":"")+previousPriceHTML(basis,Number(number("price")));
        const conflictData=reloadLinks&&!reloadLinks.hidden&&scope.party_id?linkData(scope.party_id,scope.sku_id):db;
        const priceProgress=row=>conflictData===db?priceReturnNote(row,returned.get(row?.id)):
          conflictData&&row?latestReturns().price(row):"";
        const lineIssue=priceIssue(basis);
        const refreshed=!invalidDay&&scope.sku_id&&conflictData&&conflictData!==db;
        const newer=refreshed&&!lineIssue&&latestPrice(conflictData.finance.entries,scope)?.id!==basis?.id;
        const issue=lineIssue||(newer?"이전 단가 근거가 바뀌었습니다. 최신 단가는 장부를 다시 조회하세요.":"");
        if(issue){
          const warning=document.createElement("div");
          warning.dataset.priceIssue="";
          warning.className="baljuWarning";
          warning.textContent=issue;
          info.append(warning);
        }
        const progress=lineIssue?"":priceProgress(basis);
        if(progress){
          const note=document.createElement("div");
          note.dataset.priceReturn="";
          note.textContent="이전 거래 · "+progress+" (조회 시점 기준)";
          info.append(note);
        }
        if(originConflict&&(originSnapshot!==conflictData||originParty!==scope.party_id)){
          originSnapshot=conflictData;
          originParty=scope.party_id;
          const message=conflictData&&originParty?originConflictText(conflictData,source,shipment,originParty):"";
          if(originConflict.textContent!==message)originConflict.textContent=message;
          originConflict.hidden=!message;
        }
        if(!conflictData){
          const notice=document.createElement("div");
          notice.className="baljuWarning";
          notice.textContent=(scope.kind==="purchase"?"매입":"매출")+" 중복 여부를 확인하지 못했습니다. "+
            (originConflict?"기존 전표":"연결 거래")+"를 다시 조회하세요.";
          info.append(notice);
        }
        const candidates=conflictData===db?entries.values():conflictData?.finance.entries;
        const conflicts=!source&&candidates?Array.from(matchingTradeSources(candidates,scope,
          values.get("qty"),values.get("price"),values.get("tax"),Boolean(shipment))):[];
        const conflict=conflicts[0];
        if(conflict){
          const warning=document.createElement("div"),history=document.createElement("button");
          warning.className="baljuWarning";
          const purchase=scope.kind==="purchase";
          warning.dataset[purchase?"purchaseConflict":"saleConflict"]="";
          warning.setAttribute("role","status");
          const label=shipment?"수기":conflict.movement_id?"출고 연결":"발주모아";
          const difference=tradeRoundingDifference(conflict,values.get("tax"));
          warning.textContent=label+(purchase?" 매입":" 매출")+"과 거래처·품목·거래일·수량·단가"+
            (difference?" 일치 · "+difference+". ":"·세액이 같습니다. ")+"중복 저장을 막기 위해 기존 전표를 확인하세요. ";
          if(conflict.balju_line){
            const order=document.createElement("div");
            order.textContent="주문 "+(conflict.balju_order||"—")+" · 주문행 "+conflict.balju_line;
            warning.append(order);
          }
          const room=linkedReturnNote(conflict);
          if(room){
            const detail=document.createElement("div");
            detail.dataset.linkedReturnRoom="";
            detail.textContent=room;
            warning.append(detail);
          }
          history.type="button";
          history.textContent=(conflict.state==="draft"?"초안 ":"확정 ")+conflict.reference+" 이력";
          history.setAttribute("aria-haspopup","dialog");
          history.onclick=()=>showEntryHistory(conflictData,api,conflict.id);
          warning.append(history);
          moreConflictHistory(warning,conflicts,conflictData,api,linkedReturnNote);
          info.append(warning);
        }
        const hint=!source&&!shipment&&taxFreeHint(scope,values.get("tax"));
        if(hint){
          const note=document.createElement("div");
          note.dataset.taxFree="";
          note.textContent=hint;
          if(number("tax")>0n)note.className="baljuWarning";
          info.append(note);
        }
        const applyQuote=quote=>{
          const f=form.elements;
          f.sku.value=quote.sku_id;
          f.qty.value=quote.quantity;
          f.price.value=quote.price;
          rememberTerms(true,quote.id);
          f.tax.value="";
          f.tax.placeholder="이번 세액 입력 · 면세는 0";
          form.oninput();
          f.tax.focus();
        };
        const picker=$("pickPrivate");
        if(picker){
          picker.hidden=!scope.party_id||form.elements.sku.disabled||
            !db.finance.privateItems?.some(i=>i.active&&!i.suspended&&i.side===scope.kind&&i.party_id===scope.party_id);
          picker.onclick=()=>privateItemBook(stockData||db,{scope:scope.party_id,side:scope.kind,sku:scope.sku_id,showAll:findCatalog,verifyPrice},api,refresh,applyQuote);
        }
        const quote=!source&&!shipment&&privateQuote(db.finance.privateItems,scope);
        if(!quote||quote.id!==payload.privateBasis||quote.quantity!==Number(number("qty"))||
            quote.price!==Number(number("price")))delete payload.privateBasis;
        if(quote){
          const use=document.createElement("button");
          use.type="button";
          use.textContent=(payload.privateBasis?"전용 적용 중 · ":"전용 수량·단가 적용 · ")+
            privateQuoteName(quote)+" · "+money(quote.quantity)+" × "+money(quote.price)+"원";
          use.disabled=!!payload.privateBasis;
          use.onclick=async()=>{
            if(await verifyPrice(use,fresh=>manualPriceError(db,fresh,scope,{quote})))applyQuote(quote);
          };
          info.append(use);
          const comparison=privatePriceComparison(quote,values.get("price"),values.get("qty"));
          if(comparison&&!payload.privateBasis){
            const gap=document.createElement("span");
            gap.className="privateGap";
            gap.toggleAttribute("data-different",comparison.different);
            gap.textContent=unappliedPrivateComparison(comparison);
            info.append(gap);
          }
        }
        const reference=!source&&!shipment&&!form.elements.sku.disabled&&manualItemReference(db,scope);
        if(reference?.warning&&!quote){
          const note=document.createElement("div");
          note.dataset.catalogWarning="";
          note.textContent=reference.label+" · "+reference.warning+(basis?"":" · 이번 단가를 직접 확인하세요.");
          info.append(note);
        }else if(reference&&!reference.warning){
          const applyReference=async(button,withQuantity)=>{
            if(!await verifyPrice(button,fresh=>manualPriceError(db,fresh,scope,{reference})))return;
            const f=form.elements;
            if(withQuantity)f.qty.value=reference.qty;
            f.price.value=reference.price;
            rememberTerms(withQuantity);
            if(terms.current)Object.assign(terms.current,{catalogLabel:reference.label,catalogPair:withQuantity});
            f.tax.value="";
            f.tax.placeholder="이번 세액 입력 · 면세는 0";
            form.oninput();
            f.tax.focus();
          };
          const use=document.createElement("button");
          use.type="button";
          use.dataset.gradePrice="";
          use.textContent=reference.label+" · "+money(reference.price)+"원 단가만 적용"+
            (reference.qty==null?"":" · 참고 수량 "+money(reference.qty)+reference.unit);
          use.onclick=()=>applyReference(use,false);
          info.append(use);
          if(reference.qty!=null&&!form.elements.qty.readOnly){
            const both=document.createElement("button");
            both.type="button";
            both.dataset.catalogPair="";
            both.textContent=reference.label+" 수량·단가 적용 · "+money(reference.qty)+reference.unit+" × "+money(reference.price)+"원";
            both.onclick=()=>applyReference(both,true);
            info.append(both);
          }
        }
        if(basis){
          const use=document.createElement("button");
          use.type="button";use.textContent="이전 단가 적용";
          use.disabled=!!issue;
          use.onclick=async()=>{
            if(!await checkPrice(use,basis,true))return;
            const f=form.elements;
            const reviewTax=f.costType&&f.price.value!==String(basis.price);
            if(reviewTax)f.tax.value="";
            f.price.value=basis.price;
            // Track the chosen receipt without implying its quantity or VAT was applied.
            rememberTerms(false,null,basis.id);
            form.oninput();
            if(reviewTax)f.tax.focus();
          };
          info.append(use);
        }
        if(!source&&!shipment&&!invalidDay&&!form.elements.qty.readOnly&&(basis||hasComparablePrice(scope))){
          const recent=document.createElement("button");
          recent.type="button";
          recent.textContent=basis?"최근 수량·단가":"다른 거래처 단가 · 조회 전용";
          recent.id="lookupRecentPrice";
          recent.setAttribute("aria-haspopup","dialog");
          recent.setAttribute("aria-keyshortcuts","Shift+F8");
          recent.title="품목·수량·단가·세액 칸에서 Shift+F8로 조회";
          recent.onclick=()=>chooseRecentPrice(recentPrices(entries.values(),scope,true),products.get(scope.sku_id),
            form,db.actor,rememberTerms,Boolean(hint),{returnNote:priceProgress,priceIssue,refreshed},checkPrice);
          info.append(recent);
        }
      }
      const lineSupply=(needsBook?1n:number("qty"))*number("price"),lineTax=number("tax");
      const gross=lineSupply+lineTax;
      const amountWarning=validateSlipAmounts(form.elements,gross);
      const warning=returnWarning||amountWarning;
      updateRepeatCash();
      syncSettlement?.();
      if(copyBook){
        const id=form.elements.book.value;
        const from=view.journalEntry?null:scope;
        const text=copiedCashLabel(db.finance.books,from,r.book_id,id);
        if(copyBook.textContent!==text)copyBook.textContent=text;
        copyBook.className=id!==r.book_id||(from&&from!==id)?"baljuWarning":"priceNote";
      }
      if(needsBook)previewCashEntry(balanceHint,form.elements.kind.value,balanceDb);
      if(op==="credit"){
        const {returnMode:choice,qty,tax}=form.elements;
        const panel=form.querySelector("[data-return-total]"),adjust=panel.querySelector("[data-return-tax]");
        if(returnWarning)qty.setCustomValidity(returnWarning);
        const max=!returnWarning&&excessReturnLimit(qty.value,qty.max),limit=panel.querySelector("[data-return-limit]");
        // Warehouse availability is advisory until confirmation. Only the
        // original line balance sets a validation error on the draft.
        const {suggested,draft,notice:stockNotice}=quantityOptions();
        const draftLimit=panel.querySelector("[data-return-draft-limit]");
        draftLimit.hidden=!draft;
        draftLimit.textContent=draft?"초안 한도 "+money(draft)+" 적용 및 세액 재계산":"";
        limit.hidden=!suggested;
        if(max)qty.setCustomValidity("반품 가능 수량 초과 · 최대 "+money(max));
        const hint=$("returnQuantityHint");
        const unit=db.finance.products.find(p=>p.id===r.sku_id)?.unit||"";
        const label=exhausted?.label||returnQuantityLabel(returnWarning?"":qty.max,unit);
        if(qtyLabel.textContent!==label)qtyLabel.textContent=label;
        const excess=max?returnQuantityExcessText(qty.value,max,r.quantity-(used?.quantity||0),unit):"";
        if(hint.textContent!==excess)hint.textContent=excess;
        hint.hidden=!excess;
        if(qty.validity.valid)qty.removeAttribute("aria-invalid");
        else qty.setAttribute("aria-invalid","true");
        const stockHint=$("returnWarehouseLimit");
        if(stockHint.textContent!==stockNotice)stockHint.textContent=stockNotice;
        stockHint.hidden=!stockNotice;
        const description=excess?"returnQuantityHint returnLineBalance":
          qty.validity.valid||returnWarning?"returnLineBalance":"gross returnLineBalance";
        qty.setAttribute("aria-describedby",description+(stockNotice?" returnWarehouseLimit":""));
        limit.textContent=suggested?(suggested===max?"":"판매가능 기준 ")+"수량 "+money(suggested)+" 적용 및 세액 재계산":"";
        const issue=warning?null:returnTaxIssue(r,used,qty.value,tax.value);
        if(issue){
          tax.setCustomValidity(issue.message);
          tax.setAttribute("aria-invalid","true");
          tax.setAttribute("aria-describedby","gross");
        }else{
          tax.removeAttribute("aria-invalid");
          if(!$("returnTaxHistory").hidden)tax.setAttribute("aria-describedby","returnTaxHistory");
          else tax.removeAttribute("aria-describedby");
        }
        adjust.hidden=!issue;
        if(issue)adjust.textContent="수량 기준 세액 "+money(issue.suggested)+"원 적용";
        const valid=!warning&&!issue;
        const extra=gross-BigInt(r.remaining);
        const field=form.elements.date;
        const recoveryDay=recoveries.find(m=>m.action_id===form.elements.movement?.value)?.moved_on;
        const earliest=recoveryDay>r.trade_date?recoveryDay:r.trade_date;
        creditDateLimit=valid&&extra>0n&&latestActivity>earliest;
        field.min=creditDateLimit?latestActivity:earliest;
        const reason=creditDateLimit?"마지막 연결 거래·취소일":earliest>r.trade_date?"회수일":"원전표 거래일";
        const dateIssue=entryDateWarning(field.validity,field.max,"반품일")||
          (field.validity.rangeUnderflow?"반품일은 "+reason+" "+field.min+"부터 입력할 수 있습니다.":"");
        returnDate.hidden=!dateIssue;
        if(returnDate.textContent!==dateIssue)returnDate.textContent=dateIssue;
        refreshDateChoice();
        const periodIssue=updatePeriod?.();
        const showImpact=valid&&!dateIssue&&!periodIssue;
        if(rejectedReturn&&showImpact&&qty.validity.valid&&tax.validity.valid&&
            (qty.value!==rejectedReturn.qty||tax.value!==rejectedReturn.tax))clearReturnRejection();
        if(recoveries.length){
          const projected=form.querySelector("[data-recovery-remainder]");
          const text=showImpact?recoveryRemainder(recoveries,form.elements.movement.value,r.quantity-(used?.quantity||0),qty.value):"";
          projected.hidden=!text;
          if(projected.textContent!==text)projected.textContent=text;
        }
        panel.dataset.state=showImpact?"ready":"invalid";
        const impact=showImpact?returnImpactHTML(initial,gross,number("tax"),false,
          number("qty"),unit):null;
        if(impact&&!max)$("gross").innerHTML=impact.total;
        else $("gross").textContent=max?qty.validationMessage:issue?.message||warning||dateIssue||periodIssue;
        panel.querySelector("small").innerHTML=impact?.detail||"";
        const remainder=panel.querySelector("[data-return-remainder]");
        remainder.innerHTML=showImpact?highlightWon(esc(returnRemainderText(r,used,qty.value,tax.value))):"";
        remainder.hidden=!remainder.textContent;
        const notice=$("returnSchedule");
        notice.innerHTML=showImpact&&!returnWarning?highlightWon(esc([
          returnScheduleText(r,returnPlans?.find(p=>p.entry_id===r.id),gross)||returnOutstandingPreview(r,gross),
          returnPendingPreview(r,gross,returnPending)
        ].filter(Boolean).join(" · "))):"";
        notice.hidden=!notice.textContent;
        $("returnChoice").hidden=choice.disabled=!valid||extra<=0n;
        if(valid&&extra>0n){
          const recoveryId=form.elements.movement?.value;
          if(returnDecisionChanged(payload.returnCredit,Number(extra),choice.value,previousRecovery,recoveryId)){
            choice.value="";
            choice.dataset.reselect=previousRecovery!==recoveryId?"recovery":"1";
          }else if(choice.value)delete choice.dataset.reselect;
          $("creditInfo").textContent="미결 감액 "+money(r.remaining)+"원 · 결제분 "+money(extra)+"원"+
            (choice.dataset.reselect==="recovery"?" · 회수 내역이 바뀌었습니다. 처리 방법을 다시 선택하세요.":
              choice.dataset.reselect?" · 결제분을 확인하고 처리 방법을 다시 선택하세요.":"");
          previousRecovery=recoveryId;
          payload.returnCredit=Number(extra);
        }else{
          if(valid){
            choice.value="";
            delete choice.dataset.reselect;
          }
          if(!returnWarning)delete payload.returnCredit;
        }
      }else{
        const f=form.elements;
        if(zeroTax)zeroTax.hidden=f.tax.disabled||f.tax.value!==""||f.tax.validity.badInput||!f.price.validity.valid;
        if(f.costType&&!f.party.value)$("gross").textContent="거래처 선택 후 합계를 확인하세요.";
        else if(warning||rounding?.error)$("gross").textContent=warning||"";
        else $("gross").innerHTML="합계 "+amountHTML(gross,true);
        if(rounding){
          const info=document.createElement("small");
          info.dataset.itemRounding="";
          info.className=rounding.error?"baljuWarning":"priceNote";
          if(rounding.error)info.textContent=rounding.error;
          else{
            info.dataset.internalNote="";
            info.innerHTML=highlightWon(esc(itemRoundingText(rounding)));
          }
          $("gross").append(info);
          if(rounding.error)f.tax.setCustomValidity(rounding.error);
        }
        const breakdown=form.querySelector("[data-line-breakdown]");
        if(breakdown){
          breakdown.hidden=!!warning||!!rounding?.error||!f.party?.value||!f.qty.value||!f.price.value||!f.tax.value;
          breakdown.innerHTML=breakdown.hidden?"":"공급가액 "+amountHTML(lineSupply,true)+" · 세액 "+amountHTML(lineTax,true);
        }
        const origin=terms.current?.qtyOrigin&&retainedQuantityLabel(terms.current,
          f.kind.value,f.party.value,f.sku.value,f.qty.value,payload.privateBasis);
        if(origin){
          const note=document.createElement("div");
          note.dataset.quantityOrigin="";
          note.textContent=origin;
          $("gross").append(note);
        }
        const qtySource=terms.current?.recentQtyId&&recentQuantitySource(terms.current,entries,
          f.kind.value,f.party.value,f.sku.value,f.qty.value,priceCutoff(f.date));
        if(qtySource){
          const note=document.createElement("div");
          note.dataset.recentQuantity="";
          note.dataset.internalNote="";
          const origin=entries.get(terms.current.recentQtyId);
          const issue=priceIssue(origin);
          const context=issue||latestReturns().priceRoom(origin);
          if(issue)note.className="baljuWarning";
          note.textContent=context?qtySource+" · "+context:qtySource;
          $("gross").append(note);
        }
        if(terms.current?.catalogLabel||terms.current?.privatePriceOrigin||terms.current?.calculation){
          const source=selectedPriceSource({appliedTerms:terms.current,privateBasis:payload.privateBasis,
            sku:f.sku.value,qty:f.qty.value,price:f.price.value},
            entries,f.kind.value,f.party.value,f.date.value);
          if(source){
            const note=document.createElement("div");
            if(terms.current.calculation){
              note.dataset.calculatorSource="";
              note.dataset.internalNote="";
              note.className=terms.current.calculation.direction==="lineDiscount"&&Number(terms.current.calculation.qty)!==Number(f.qty.value)?
                "baljuWarning":"priceNote";
            }else if(terms.current.privatePriceOrigin)note.dataset.privatePriceSource="";
            else note.dataset.catalogSource="";
            note.textContent=source;
            $("gross").append(note);
          }
        }
        const chosen=terms.current?.recentId&&entries.get(terms.current.recentId);
        if(chosen){
          const valid=()=>usablePriceDay(f.date)&&samePriceScope(chosen,{kind:f.kind.value,party_id:f.party.value,
            sku_id:f.sku.value,trade_date:f.date.value});
          const note=document.createElement("small");
          note.style.display="block";
          note.style.overflowWrap="anywhere";
          note.dataset.recentSource="";
          note.dataset.internalNote="";
          note.textContent=["선택 단가",recentPriceScope(terms.current,chosen,f.qty.value),
            chosen.trade_date,recentSourceReference(chosen),money(chosen.price)+"원",
            historicalPrivateLabel(chosen)].filter(Boolean).join(" · ");
          const issue=priceIssue(chosen);
          const room=!issue&&latestReturns().priceRoom(chosen);
          if(room)note.textContent+=" · "+room;
          if(issue||!valid()){
            note.className="baljuWarning";
            note.textContent+=" · "+(issue||"거래일 기준을 확인하세요.");
          }
          $("gross").append(note);
          const adjustment=bookingAdjustment(chosen,true);
          if(adjustment)$("gross").insertAdjacentHTML("beforeend",'<span data-internal-note style="display:block;overflow-wrap:anywhere">원거래 · '+adjustment+'</span>');
          const canApply=()=>!issue&&terms.current?.recentId===chosen.id&&terms.current.recentPair&&valid()&&
            f.qty.value===String(chosen.quantity)&&f.price.value===String(chosen.price)&&
            !f.tax.disabled&&!f.tax.readOnly&&!f.tax.validity.badInput&&f.tax.value==="";
          if(canApply()){
            const vat=document.createElement("button");
            vat.type="button";
            vat.textContent=chosen.reference+" 세액 "+money(chosen.tax)+"원 적용";
            vat.onclick=async()=>{
              if(!canApply()||!await checkPrice(vat,chosen)||!canApply())return;
              f.tax.value=chosen.tax;
              terms.roundingBasis=null;
              if(terms.taxHint)terms.taxBasis={scope:taxScope(f),qty:f.qty.value,price:f.price.value,
                tax:f.tax.value,method:"최근 거래 세액",sourceDay:chosen.trade_date};
              form.oninput();
              f.tax.focus();
            };
            $("gross").append(" ",vat);
          }
        }
      }
      if(proof){
        const f=form.elements,account=payload.party||f.party?.value||f.book?.value||"";
        proofState=proofSelection(proofState,f.kind.value,account,db.finance.partyBranches||[]);
        proof.checked=proofState.checked;
        proof.disabled=!account;
        proof.dataset.basis=String(proofState.basis);
        const label=proofState.basis?(proof.checked?"본지사간거래 기본값":"이 전표만 해제"):
          "내부 표시용 · 명세서 발행 여부와 별개입니다.";
        if($("proofHint").textContent!==label)$("proofHint").textContent=label;
      }
      updateDescription?.();
      if(calculate){
        const f=form.elements;
        const basis=terms.taxBasis=reviewTaxDate(terms.taxBasis,f.date.value);
        // Keep the original basis until the tax itself is edited or confirmed.
        // Editing a retained price must not silently clear the tax reminder.
        if(basis){
          const scopeChanged=basis.scope!==taxScope(f);
          if(basis.tax!==f.tax.value)terms.taxBasis=null;
          else if(!!basis.scopeChanged!==scopeChanged)terms.taxBasis={...basis,scopeChanged};
        }
        const changed=changedTaxBasis({taxBasis:terms.taxBasis,qty:f.qty.value,price:f.price.value,tax:f.tax.value});
        terms.taxHint.hidden=!changed;
        const confirmCharge=copyReview&&changed&&!!(copyCharge||f.costType.value);
        terms.taxHint.toggleAttribute("data-confirm-copy-tax",confirmCharge);
        const warning=confirmCharge?
          "복사한 거래 조건이 바뀌었습니다. 세액 "+money(basis.tax)+"원을 유지하려면 ‘현재 세액 유지’를 누르거나 세액을 다시 입력하세요.":
          changed&&f.costType.value?
          `${costs[f.costType.value]} 금액에 맞는 세액인지 확인하세요. 현재 세액은 ${money(basis.tax)}원입니다.`:
          changed&&basis.later?
          `선택한 전표의 거래일(${basis.sourceDay})보다 앞선 날짜입니다. 세액 ${money(basis.tax)}원을 다시 계산하거나 유지할지 확인하세요.`:
          changed&&basis.early?
          `품목·수량·단가를 모두 입력하기 전에 적은 세액 ${money(basis.tax)}원입니다. 다시 계산하거나 유지할지 확인하세요.`:
          changed&&terms.taxBasis.scopeChanged?
          `거래처, 거래 구분 또는 품목이 바뀌었습니다. 세액 ${money(basis.tax)}원을 다시 계산하거나 유지할지 확인하세요.`:
          changed?`세액 ${money(basis.tax)}원은 이전 수량 ${money(basis.qty)} × 단가 ${money(basis.price)}원 기준입니다 (${basis.method}). 세액을 다시 계산하거나 직접 입력하세요.`:"";
        terms.keepTax.hidden=!changed||!manualTaxBasis(f,copyReview);
        terms.reviewTax.hidden=!changed||calculate.hidden||calculate.disabled;
        const reviewLabel=!f.price.value||/^0+$/.test(f.price.value)?"합계로 입력":"세액 다시 계산";
        if(terms.reviewTax.textContent!==reviewLabel)terms.reviewTax.textContent=reviewLabel;
        const taxMessage=changed&&terms.taxBasis.scopeChanged?
          warning+" 이전 세액 기준 · "+previousScopeLabel(db,basis.scope):warning;
        if(terms.taxMessage.textContent!==taxMessage)terms.taxMessage.textContent=taxMessage;
      }
      updateCopyQuantity?.();
      batch?.update();
      reviewReference?.(batch?batch.dueRows().length:1);
      if(repeatTrade){
        // Check every row even after moving to a different item.
        const {matches,changedStock,sameStockRows}=repeatedTradeReview(priorLines,form.elements,batch?.dueRows()||[]);
        const stockNote=allowStock&&changedStock.length?" "+changedStock.join(", ")+"번 행은 재고 반영 여부 또는 창고가 다릅니다.":"";
        const mapping=allowStock&&sameStockRows.length?" 재고 처리도 일치 · "+
          sameStockRows.map(([now,old])=>"현재 "+now+"행 = 직전 "+old+"행").join(", ")+".":"";
        const message=matches.length?matches.join(", ")+"번 행의 거래일·거래처·구분·품목·수량·단가·세액이 직전 초안과 같습니다."+stockNote+mapping+" 별도 거래인지 확인하세요.":
          repeatedChargeWarning(previousDraft,form.elements);
        const prefix=priorState==="posted"?"직전 초안이 이미 확정됐습니다. ":
          priorState==="unknown"?"직전 전표 상태 확인 필요. ":"";
        showRepeatWarning(message&&priorState!=="reversed"&&priorState!=="missing"?prefix+message:"");
      }
      const totalsReady=checkTotal?.()!==false;
      updatePayment?.();
      if(planBalance){
        const f=form.elements,book=f.planBook,id=book.disabled?"":book.value;
        const rows=batch?.dueRows()??[{qty:f.qty.value,price:f.price.value,tax:values.get("tax")}];
        const preview=id&&!warning&&!rounding?.error&&f.party.value&&f.date.validity.valid&&!batch?.dueIssue(rows)?
          plannedBookPreview(db.finance.books.find(b=>b.id===id),f.kind.value,rows,totalsReady):"";
        showSlipBalance(planBalance,id,true,book,preview);
      }
      updateDue?.();
      if(pad)pad.disabled=form.elements.price.disabled||form.elements.price.readOnly;
    }
    form.oninput();
    if(orders){
      // A linked shipment uses the protected entry form. Never rebuild a form
      // that already contains manual lines, settlement choices or user notes.
      const originalPayload=payload;
      const signature=()=>JSON.stringify([...form.querySelectorAll("#moneyFields input,#moneyFields select,#moneyFields textarea")]
        .filter(field=>!["date","kind","party"].includes(field.name))
        .map(field=>[field.name,field.value,field.checked,field.validity.badInput]));
      const initialFields=signature();
      function context(){
        const f=form.elements;
        if(writing||!dialog.open||!orders.isConnected||payload!==originalPayload||
           f.kind.value!=="sale"||!f.party.value)return;
        const empty=!f.sku.value&&!f.party.disabled&&!f.costType.value&&$("manualItemList").hidden&&
          $("dueSummary").hidden&&signature()===initialFields;
        const draft={party:f.party.value,sku:f.sku.value,qty:f.qty.value,price:f.price.value,tax:f.tax.value};
        return {partyId:f.party.value,skuId:f.sku.value,day:f.date.value,empty,draft};
      }
      orders.onclick=()=>{
        const fields=form.elements;
        saleOrderLookup(db,api,context,linkData(fields.party.value,fields.sku.value),
          fresh=>syncTradeLookup(orders,fresh),(shipment,day)=>{
            if(!context()?.empty)return;
            dialog.close();
            openForm("add",{shipment,shipmentDay:day});
          });
      };
    }
    dialog.showModal();
    if(op==="book")form.elements.name.focus();
    else if(copying||journalDay||lastDay||(op==="credit"&&form.elements.date.validity.rangeUnderflow))form.elements.date.focus();
    else if(bookFirst&&quickDay)(form.elements.book||form.elements.party).focus();
    else if(source){
      const f=form.elements;
      (!f.date.value?f.date:!f.party.value?f.party:f.price).focus();
    }
    else if(view.journalEntry&&draft){
      const f=form.elements;
      (shipment?f.price:connected?f.qty:needsBook?f.book:f.party).focus();
    }
    recheckOnOpen?.();
  }

  let shortcutContinue=null;
  // Insert the line break at the start of a selection without deleting the
  // selected text. Leave the actual edit and undo history to the browser.
  form.addEventListener("beforeinput",e=>{
    const note=e.target;
    if(e.defaultPrevented||e.isComposing||e.inputType!=="insertLineBreak"||
        !note.matches('textarea[name="slipNote"]')||note.selectionStart===note.selectionEnd)return;
    if(note.value.length>=note.maxLength){e.preventDefault();return;}
    note.setSelectionRange(note.selectionStart,note.selectionStart);
  });
  let selectedNumber=null,arrowTarget=null;
  function clearQuickFocus(){selectedNumber=arrowTarget=null;}
  for(const event of ["focusout","pointerdown","input","compositionstart"])
    form.addEventListener(event,clearQuickFocus);
  function focusSlipField(field){
    field.focus();
    if(field.type==="number"&&document.activeElement===field){
      field.select();
      selectedNumber=field;
    }
  }
  function submitDraft(save,again){
    // requestSubmit validates synchronously. Invalid input must not enable repeat mode.
    shortcutContinue=again;
    try{form.requestSubmit(save);}finally{shortcutContinue=null;}
  }
  // Clicking a non-input area can leave focus on the dialog itself.
  dialog.onkeydown=async e=>{
    const listAction=batch&&dialog.open&&manualListShortcut(e,!$("manualItemList").hidden);
    if(listAction){
      if(listAction==="confirmClose"&&!manualClose)return;
      const target=listAction==="payment"?manualPaymentTarget(form.elements,$("manualVoucher")):
        $(listAction==="preview"?"previewManualItems":listAction==="clear"?"clearManualItems":"moneyClose");
      if(!target||target.hidden)return;
      e.preventDefault();
      if(writing||e.repeat||target.disabled)return;
      if(listAction==="payment")target.focus();
      else if(listAction!=="confirmClose"||confirm("입력 중인 거래를 저장하지 않고 닫을까요?"))target.click();
      return;
    }
    // The processing date owns F12 even while a carry target needs a new lookup.
    if(payload?.creditSource&&dialog.open&&e.key==="F12"&&e.target?.type!=="date"&&plainEntryKey(e,true)){
      const search=form.querySelector("[data-carry-search]");
      if(search){
        e.preventDefault();
        if(!writing&&!e.repeat){
          if(search.disabled)form.querySelector("[data-credit-reload]")?.focus();
          else{search.focus();search.select();}
        }
        return;
      }
    }
    if(["pickOriginal","pickSettlement"].includes(payload?.op)&&dialog.open){
      if(payload.op==="pickOriginal"&&e.key==="F8"&&plainEntryKey(e,true)){
        const history=form.querySelector("#originalProductHistory:not([hidden])");
        if(!history)return;
        e.preventDefault();
        if(!writing&&!e.repeat)history.click();
        return;
      }
      if(e.key==="F12"&&plainEntryKey(e,true)){
        e.preventDefault();
        if(!writing&&!e.repeat){
          form.elements.lookup.focus();
          form.elements.lookup.select();
        }
        return;
      }
    }
    if(e.target===dialog&&e.key!=="Escape"&&!(manualClose&&slipShortcut(e,true)==="confirmClose"))return;
    if(e.key==="Enter"&&e.repeat&&e.target===$("moneySubmit")&&
        ["pickOriginal","pickSettlement"].includes(payload?.op)){
      e.preventDefault();
      return;
    }
    if(payload?.op==="cash_book"&&dialog.open&&e.key==="Enter"){
      if(e.repeat){e.preventDefault();return;}
      const f=form.elements;
      const next=e.target===f.name?f.date:e.target===f.date?f.opening:e.target===f.opening?$("moneySubmit"):null;
      if(next){
        const advance=plainEntryKey(e);
        if(e.isComposing||e.keyCode===229)return;
        e.preventDefault();
        if(advance&&!writing&&e.target.reportValidity())focusSlipField(next);
        return;
      }
    }
    if(payload?.op==="draft"&&dialog.open&&e.key.startsWith("Arrow")){
      // Holding a direction must not change the next field's dropdown selection.
      if(e.repeat&&e.target===arrowTarget&&plainEntryKey(e,true)){e.preventDefault();return;}
      const button=slipButtonStep(e);
      if(button&&form.querySelector("[data-slip-buttons]")){
        e.preventDefault();
        const target=$(button);
        if(!writing&&target&&!target.hidden&&!target.disabled){
          target.focus();
          arrowTarget=target;
        }
        return;
      }
      const next=slipArrow(e,form.elements,{quick:payload.quickEntry,selected:e.target===selectedNumber});
      if(next){
        e.preventDefault();
        if(!writing&&next!=="stay"){
          focusSlipField(form.elements[next]);
          arrowTarget=form.elements[next];
        }
        return;
      }
    }
    if(selectedNumber||arrowTarget)clearQuickFocus();
    if(dialog.open&&amountShortcut(e)){
      const calculate=form.querySelector("#calculateAmounts:not([hidden]):enabled");
      if(calculate){
        e.preventDefault();
        if(!writing&&!e.repeat)calculate.click();
        return;
      }
    }
    const settlement=isLinkedCashEntry();
    const credit=payload?.op==="draft"&&payload.creditSource;
    if(dialog.open&&e.key==="Enter"&&(credit||settlement||payload?.op==="draft"&&(payload.quickEntry||protectEntry))){
      if(e.repeat){e.preventDefault();return;}
      const f=form.elements,advance=credit?returnCreditStep:settlement?voucherSettlementStep:payload.quickEntry?quickSlipStep:directSlipStep;
      const automatic=f.reference&&!f.reference.value.trim()&&form.querySelector("[data-auto-reference]:checked");
      const stock=automatic&&f.manualStock&&!f.manualStock.disabled&&!f.manualStock.hidden?f.manualStock:null;
      const amountReview=e.target.matches("[data-slip-review],[data-vat-review],[data-supply-review]")&&plainEntryKey(e);
      let step=amountReview?"review":
        advance(e,e.target.name,f,Boolean(payload.target));
      // Confirm the ledger-only choice too before bypassing an empty automatic number.
      if(e.target===stock&&plainEntryKey(e)&&!step)step="reference";
      if(step==="reference"&&automatic){
        if(stock&&stock!==e.target)step="manualStock";
        else if(f.separateReason?.required&&!f.separateReason.disabled)step="separateReason";
        else step="review";
      }
      if(step){
        e.preventDefault();
        if(writing)return;
        const expand=memoExpansions.get(e.target);
        if(expand&&!await expand())return;
        const book=f.book||f.party||(credit&&f.target);
        if(e.target!==f.date&&book&&!book.disabled&&!book.value)return book.focus();
        // Recheck the date even when the user skipped straight to amounts.
        // F9 puts the memo before amounts. A jump there still needs a valid
        // date, but must not require amounts before the memo is entered.
        const reviewMemo=advance===directSlipStep||advance===quickSlipStep;
        if((credit&&step==="date")||needsSlipDateReview(e.target.name,f,reviewMemo,payload.op==="voucher_settlement")){
          // Resume only the interrupted entry. Tab, clicks and a new
          // dialog must keep the usual date-to-book navigation.
          const paymentField=(settlement||linkedPaymentFields(f))&&
            ["reference","memo","slipCategory","price"].includes(e.target.name);
          if(paymentField||slipDateChoices.includes(e.target.name)||!payload.quickEntry&&payload.op==="draft"&&
              (["sku","costType","qty","price","tax","movement","memo"].includes(e.target.name)||
               credit&&e.target===f.reference)){
            rememberDateField(f.date,e.target);
          }
          f.date.focus();
          f.date.reportValidity();
          return;
        }
        if(needsSlipItemReview(e.target.name,f,advance===directSlipStep)){
          f.sku.focus();
          f.sku.reportValidity();
          return;
        }
        const zeroTax=$("zeroQuickTax");
        if((credit&&step==="price"&&(e.target===f.reference||e.target===f.memo))||
            (advance===directSlipStep&&e.target===f.memo&&["qty","price","tax"].includes(step))||
            (e.target===f.price&&step==="qty")||
            ((e.target===f.tax||e.target===f.paymentMethod||e.target===f.planBook)&&["qty","price","tax"].includes(step))){
          focusSlipField(f[step]);
          f[step].reportValidity();
          return;
        }
        // Clearing or leaving tax blank never changes it. Enter first previews zero in place.
        if(e.target===f.tax&&zeroTax&&!zeroTax.hidden)return zeroTax.click();
        if(!e.target.reportValidity())return;
        if(e.target===f.date&&resumeAfterDate(f.date))return;
        if(step==="review"){
          // Resolve a known amount discrepancy before asking for the voucher number.
          // Incomplete rows still need normal field validation first.
          const reviewState=amountReview&&e.target.closest("details.totalCheck")?.dataset.state;
          if((reviewState==="mismatch"||reviewState==="invalid")&&checkTotal&&!checkTotal(true))return;
          if(form.reportValidity()&&(!batch||batch.review())&&(!checkTotal||checkTotal(true)))$("moneySubmit").focus();
        }else focusSlipField(f[step]);
        return;
      }
    }
    if(batch&&dialog.open&&e.key==="F5"&&plainEntryKey(e,true)&&!$("manualItemList").hidden){
      e.preventDefault();
      if(writing||e.repeat)return;
      const list=$("manualItemList");
      if(list.contains(e.target))form.elements.sku.focus();
      else withPendingCategory(()=>
        list.querySelector('[aria-current="true"] button[data-line]:not([data-remove])')?.focus());
      return;
    }
    if(batch&&dialog.open&&e.key==="Insert"&&plainEntryKey(e,true)&&
        e.target.closest("[name=party],[name=sku],[name=memo],[name=qty],[name=price],[name=tax],[name=manualStock],[name=paymentMethod],[name=planBook],#manualItemList,#addManualItem")){
      const add=$("addManualItem");
      if(!add||add.hidden)return;
      e.preventDefault();
      if(e.repeat||writing)return;
      if(!form.elements.party.value){
        form.elements.party.focus();
        $("moneyError").textContent=missingItemParty;
      }else if(add.disabled){
        $("moneyError").textContent=manualItemLimit;
      }else add.click();
      return;
    }
    const book=form.elements.book||form.elements.party;
    const pickerClose=e.key==="Escape"&&e.shiftKey&&["pickOriginal","pickSettlement"].includes(payload?.op);
    const canAppend=!!(batch&&form.elements.sku.value&&!$("bulkManualItems").hidden);
    const recent=e.key==="F8"&&e.shiftKey&&form.querySelector("#priceInfo:not([hidden]) #lookupRecentPrice");
    const blankItem=batch&&!form.elements.sku.disabled&&!form.elements.sku.value;
    const settlementLookup=settlement&&(e.key==="F2"||e.key==="F5");
    const action=slipShortcut(e,protectEntry||pickerClose||settlementLookup,book&&!book.disabled&&!book.value,canAppend,!!recent,!!blankItem);
    if(!action||!dialog.open||action==="calendar"&&!e.target.showPicker)return;
    if(action==="reorderManualLines"){
      if(!batch||$("sortManualItems").hidden)return;
      e.preventDefault();
      if(!e.repeat&&!writing)$("sortManualItems").click();
      return;
    }
    if(action==="recentPrice"){
      e.preventDefault();
      if(!writing&&!e.repeat)recent.click();
      return;
    }
    if(action==="itemHistory"){
      const history=$("voucherItemHistory");
      if(!history||history.hidden)return;
      e.preventDefault();
      if(!e.repeat)history.click();
      return;
    }
    if(e.key==="F12"&&action==="pickItem"&&!form.querySelector("#findItem:not([hidden])"))return;
    if(action==="confirmClose"){
      if(!manualClose)return;
      e.preventDefault();
      if(!writing&&confirm("입력 중인 거래를 저장하지 않고 닫을까요?"))$("moneyClose").click();
      return;
    }
    if(action==="keepEntry"||action==="closeEntry"){
      e.preventDefault();
      if(action==="closeEntry"&&!writing)$("moneyClose").click();
      return;
    }
    if(action==="due"){
      const due=$("setDuePlan");
      if(!due||due.hidden)return;
      e.preventDefault();
      if(writing||e.repeat||batch&&!batch.canLeaveManualLine())return;
      const f=form.elements;
      const issue=batch?.dueIssue();
      if(issue){
        if(issue.field==="date")rememberDateField(f.date,e.target);
        if(issue.field&&issue.index!=null&&batch.currentIndex()!==issue.index)batch.edit(issue.index);
        const field=issue.field&&f[issue.field];
        if(field&&!field.disabled&&!field.readOnly)focusSlipField(field);
        $("moneyError").textContent=issue.message;
        if(field===f.date)field.reportValidity();
      }else if(!due.disabled){$("moneyError").textContent="";due.click();}
      return;
    }
    e.preventDefault();
    const save=$("moneySubmit");
    if(action==="calendar"){
      if(writing||e.repeat||!form.contains(e.target)||e.target.disabled||e.target.readOnly)return;
      try{e.target.showPicker();}catch{e.target.focus();}
      return;
    }
    if(!["draft","voucher_settlement"].includes(payload?.op)||writing||e.repeat)return;
    if(save.disabled&&!(action==="pickBook"&&book?.hasAttribute("data-review-settlement-date")))return;
    if(action==="pickBook"){
      return withPendingCategory(()=>{
        book.focus();
        book.closest(".entryBook")?.querySelector("button")?.click();
      });
    }
    if(action==="pickItem"){
      const pick=$("findItem"),party=form.elements.party;
      if(!pick||pick.hidden||!party||party.disabled&&!batch)return;
      return withPendingCategory(()=>{
        if(batch&&appendItemShortcut(e.key,e.target.name,e.target===pick)&&
            batch.appendFromShortcut())return;
        pick.click();
      });
    }
    if(action==="focus")return save.focus();
    if(action==="continue"){
      const repeat=form.querySelector("[data-continue-entry]:enabled");
      if(!repeat||repeat.hasAttribute("data-repeat-voucher")&&!e.ctrlKey)return;
    }
    submitDraft(save,action==="continue");
  };
  function showChangedDecision(error){
    const id=error.changedEntry,save=$("moneySubmit"),close=$("moneyClose");
    const reload=document.createElement("button");
    reload.id="moneyReload";
    reload.type="button";
    reload.className="primary";
    reload.textContent="장부 다시 조회";
    const checkVoucher=error.uncertainDecision==="voucher_settlement"&&!error.duplicate&&form.querySelector("[data-check-voucher]");
    const controls=$("moneyFields").querySelectorAll(
      "input:enabled,select:enabled,textarea:enabled,button:enabled:not([data-review-history],[data-review-archive])");
    if(error.uncertainDecision){
      // Keep the original request visible until the full ledger is read back.
      for(const control of controls)control.disabled=true;
      if(checkVoucher)form.querySelector("[data-voucher-result]").hidden=true;
    }
    save.hidden=save.disabled=true;
    save.before(reload);
    reload.onclick=async()=>{
      if(writing||!dialog.open)return;
      writing=reload.disabled=close.disabled=true;
      try{
        if(!await refresh()){
          $("moneyError").textContent=error.message+" 조회가 지연됩니다. 다시 조회해 주세요.";
          return;
        }
        let history;
        if(checkVoucher&&!entries.has(id)){
          // Discarded drafts are excluded from the snapshot. Check this exact
          // request before allowing another save with the same key.
          try{
            history=await settlementHistory(api,db.actor,id);
          }catch{
            $("moneyError").textContent="결제 초안 이력을 확인하지 못했습니다. 장부를 다시 조회하세요.";
            return;
          }
          if(!history){
            for(const control of controls)control.disabled=false;
            reload.remove();
            save.hidden=false;
            $("moneyError").textContent="저장 요청과 일치하는 전표가 보이지 않습니다. 미결 잔액이 일치하면 이 창에서 다시 저장할 수 있습니다.";
            return;
          }
        }
        dialog.close();
        balju.redraw();
        // Discarded drafts have no ledger row. Show their history, never an unrelated draft.
        if(entries.has(id))focusEntry(id,error.uncertainDecision==="reverse"&&entries.get(id).reversal_id?-1:1);
        else showEntryHistory(db,api,id,history);
      }finally{
        writing=reload.disabled=close.disabled=false;
        if(dialog.open&&reload.isConnected)reload.focus();
        else if(dialog.open&&checkVoucher&&form.contains(checkVoucher))checkVoucher.click();
      }
    };
    reload.focus();
    $("moneyError").scrollIntoView({block:"nearest"});
  }
  const settlementBlocks=new WeakMap(),returnRechecks=new WeakMap();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(writing||$("moneySubmit").disabled||$("moneyReload")||form.querySelector("[data-price-checking],[data-memo-number][aria-busy]"))return;
    if(form.querySelector("[data-confirm-copy-tax]")){
      const field=form.elements.tax;
      field.setCustomValidity("복사한 세액을 다시 입력하거나 ‘현재 세액 유지’를 선택하세요.");
      field.reportValidity();
      field.setCustomValidity("");
      return;
    }
    if(payload.op==="cash_book"){
      const field=form.elements.name,alias=field.value.trim();
      if(!alias||books.some(book=>book.name===alias)){
        const message=alias?"이미 등록된 장부 별칭입니다. 다른 별칭을 입력하세요.":"장부 별칭을 입력하세요.";
        $("moneyError").textContent=message;
        field.oninput=()=>{if($("moneyError").textContent===message)$("moneyError").textContent="";};
        field.focus();
        field.select();
        return;
      }
    }
    if(["pickOriginal","pickSettlement"].includes(payload.op)){
      const field=form.elements.original,party=field.dataset.filterParty;
      if(party&&entries.get(field.value)?.party_id!==party){
        $("moneyError").textContent="선택한 거래처의 원전표를 다시 확인하세요.";
        field.focus();
        return;
      }
    }
    if(payload.op==="pickSettlement"){
      const {kind,quickDay}=payload;
      const original=quickSettlementRows(db.finance.entries,kind,quickDay,payload.ledgerParty??view.scope)
        .find(r=>r.id===form.elements.original.value);
      if(!original){$("moneyError").textContent="미결 원전표를 다시 선택하세요.";return;}
      const selection=originalSelection();
      dialog.close();
      if(payload.ledgerDay)selection.ledgerDay=payload.ledgerDay;
      openForm("settle",{original,quickDay:selection.ledgerDay?undefined:quickDay,selection});
      return;
    }
    if(payload.op==="pickOriginal"){
      const original=entries.get(form.elements.original.value);
      if(!matchesReturnSource(original,payload.kind)||!eligible(original)){
        $("moneyError").textContent="선택한 거래처와 반품 구분에 맞는 원전표를 다시 선택하세요.";
        form.elements.original.focus();
        return;
      }
      const quickDay=payload.quickDay,selection=originalSelection();
      selection.preferredRecovery=payload.preferredRecovery;
      dialog.close();
      // Keep the ledger's party and date filters until the draft actually saves.
      openForm("credit",{original,quickDay,selection});
      return;
    }
    if(form.elements.tax?.hasAttribute("data-round-trade")){
      form.oninput();
      if(!form.elements.tax.reportValidity())return;
    }
    const data={...payload,...Object.fromEntries(new FormData(form))};
    if(data.op==="draft"&&form.querySelector("[data-auto-reference]:checked")&&!data.reference.trim()){
      data.reference="";
      data.autoReference=true;
    }
    if(data.manualLines){
      data.manualLines=data.manualLines.map(line=>({...line}));
      for(const box of form.querySelectorAll("[data-price-row]:checked"))
        data.manualLines[Number(box.dataset.priceRow)].priceChecked="yes";
    }
    if(batch&&!batch.collect(data))return;
    if(form.elements.tax?.hasAttribute("data-round-trade")&&!data.costType){
      for(const [index,row] of [data,...(data.extraItems||[])].entries()){
        const change=roundItemGross(row.qty,row.price,row.tax,taxFreeItems.has(row.sku));
        if(change){
          $("moneyError").textContent=(index+1)+"번째 품목 · "+itemRoundingText(change)+" 입력 금액을 확인하세요.";
          return;
        }
      }
    }
    if(checkTotal&&!checkTotal(true))return;
    if(data.op==="draft"&&form.elements.planBook){
      if(data.paymentMethod&&data.paymentMethod!=="credit")
        data.paymentPlan={method:data.paymentMethod,book:data.planBook};
      delete data.planBook;
      delete data.paymentMethod;
    }
    if(!data.slipNote?.trim())delete data.slipNote;
    if(data.slipPriority==="normal")delete data.slipPriority;
    if(form.elements.noProof){
      data.noProof=form.elements.noProof.checked;
      if(data.party)data.proofBasis=form.elements.noProof.dataset.basis==="true";
    }
    const extras=extraCategoryIds(form);
    if(data.slipCategory&&extras.length)data.slipCategory=[data.slipCategory,...extras];
    for(const k of ["qty","price","tax","opening"]) if(k in data){
      if(!/^-?\d{1,12}$/.test(data[k])){
        $("moneyError").textContent="수량과 금액은 정수로 입력하세요.";
        return;
      }
      data[k]=Number(data[k]);
    }
    if(data.op==="post"&&data.dueDecision==="register"&&!reviewDueDecision(form.elements.dueDecision,kstDate())){
      $("moneyError").textContent=expiredPlanNotice;
      return;
    }
    if(data.duePlan&&expiredDraftPlan(data,kstDate(),uncertainPlans.get(payload))){
      $("setDuePlan").click();
      return;
    }
    const repeat=form.querySelector("[data-continue-entry]");
    // A typed reference overrides automatic numbering for this slip only.
    const continuedAuto=form.querySelector("[data-auto-reference]")?.checked;
    const nextFocus=nextDraftFocus(data,repeat,shortcutContinue,continuedAuto);
    const savedView=view;
    const savedSelection=decisionSelection(data,view.id);
    let previousLedger=null;
    if(!view.journalEntry&&area.getClientRects().length){
      if(data.op==="draft")previousLedger=filteredLedgerSnapshot();
      if(view.drafts&&selected&&(data.op==="discard"||data.op==="post"&&selected.id===savedSelection))
        previousLedger=beforeDraftDecision(selected.id,data);
    }
    const rememberDay=data.op==="draft"&&form.elements.date?.hasAttribute("data-manual-day");
    const follow=data.op==="post"&&form.querySelector("[data-follow-payment]")?.checked;
    let followEntry=null,failedLine=null,duplicateReference=false,recheckSource=null,recheckReturn=null,recheckFile=false;
    if(repeat)repeat.disabled=true;
    const isDraft=["draft","voucher_settlement"].includes(data.op);
    writing=$("moneySubmit").disabled=$("moneyClose").disabled=true;
    const unlock=isDraft||decisionLabels[data.op]?lockDraftEditor($("moneyFields"),$("moneySubmit"),$("moneyContinue")):null;
    try{
      try{
        const result=await submitLedgerAction(api,data,savedSelection);
        if(data.op==="voucher_settlement"&&result.duplicate){
          $("moneyError").textContent="이미 처리한 결제 요청입니다. 장부에서 현재 전표 상태를 확인하세요.";
          showChangedDecision({changedEntry:data.request,uncertainDecision:data.op,duplicate:true,message:$("moneyError").textContent});
          return;
        }
      }finally{
        unlock?.();
      }
      dialog.close();
      const next=data.dueDecision==="register"?"거래 확정 및 일정 등록 완료 · 실제 입출금은 별도로 처리하세요.":
        data.dueDecision==="skip"?"거래 확정 완료 · 일정 제외":
        data.duePlan?"초안 저장 완료 · 거래 확정 시 수금·지급 예정 등록 여부를 선택하세요.":
        data.op==="voucher_settlement"?"결제 초안 저장 완료 · 장부와 금액을 확인하고 전체를 확정하세요.":
        data.oneVoucher?"전표 초안 저장 완료 · "+(1+data.extraItems.length)+"개 품목을 확인하고 전표를 확정하세요.":
        data.extraItems?(1+data.extraItems.length)+"건 초안 저장 완료 · 전체 또는 선택한 전표를 확인하고 확정하세요.":
        data.op==="draft"?"초안 저장 완료 · 내용을 확인한 뒤 장부 확정을 눌러 주세요.":$("moneySubmit").textContent+" 완료";
      if(previousLedger&&data.op==="discard")view.scroll=previousLedger.scroll;
      else Object.assign(view,{drafts:isDraft||data.op==="discard",id:savedSelection,
        factor:["post","unlink_balju"].includes(data.op)?1:data.op==="reverse"?-1:undefined,query:"",scroll:0,from:"",to:"",filters:{}});
      if(data.op==="cash_book")view.scope=data.request;
      if(isDraft)view.scope=isCash()?data.book:data.party;
      if(isDraft)view.lastManual=rememberDay?{id:data.request,savedOn:kstDate()}:null;
      const refreshed=await refresh(next);
      if(previousLedger&&refreshed&&view===savedView&&area.getClientRects().length){
        if(isDraft&&selected?.id===data.request&&selected.state==="draft"){
          const back=offerLedgerReturn(previousLedger);
          draftOrigins.set(back,{id:selected.id,scope:view.scope,previous:previousLedger});
        }else if(data.op==="post"&&selected?.id===savedSelection&&selected.state==="posted"){
          offerLedgerReturn(previousLedger);
        }else if(data.op==="discard"&&view.drafts){
          chooseNeighbor(previousLedger.neighbors||[]);
          if(previousLedger.earlierSearch)offerLedgerReturn(previousLedger.earlierSearch);
          if(!document.querySelector("dialog[open]"))$("finSearch").focus({preventScroll:true});
        }
      }
      if(refreshed&&view===savedView&&savedView.journalEntry&&isDraft){
        delete savedView.journalEntry;
        delete savedView.journalDay;
        const priorTab=showJournalDraft(mode,savedView);
        // Keep a filtered ledger visit recoverable when a journal draft replaces its tab.
        if(priorTab&&view===savedView&&selected?.id===data.request&&
            (priorTab.query||priorTab.from||priorTab.to||(!priorTab.drafts&&priorTab.scope)||
             Object.values(priorTab.filters||{}).some(Boolean))){
          const previous=ledgerSnapshot(priorTab,priorTab);
          const back=offerLedgerReturn(previous);
          draftOrigins.set(back,{id:selected.id,scope:view.scope,previous});
        }
        if(!nextFocus&&view===savedView&&selected?.id===data.request&&
            document.activeElement===document.body&&!document.querySelector("dialog[open]")){
          const savedRow=$("finList")?.querySelector(matchMedia("(max-width:760px)").matches?".cards .active":"tr.selected");
          savedRow?.focus({preventScroll:true});
          savedRow?.scrollIntoView({block:"nearest",inline:"nearest"});
        }
      }
      balju.redraw();
      if(follow&&refreshed&&view===savedView&&area.getClientRects().length){
        const posted=entries.get(data.manualGroup||data.entry);
        if(posted?.payment_plan&&posted.state==="posted"&&!posted.reversal_id)followEntry=posted;
      }
      if(nextFocus&&refreshed&&view===savedView&&canWrite()&&area.getClientRects().length&&
          !document.querySelector("dialog[open]")&&entries.get(data.request)?.state==="draft"&&
          view.scope===(isCash()?data.book:data.party)){
        openForm(data.kind,{quickDay:nextFocus==="date"?data.date:undefined,previousDraft:entries.get(data.request),continuedAuto});
        const again=form.querySelector("[data-continue-entry]");
        if(dialog.open&&again){
          again.checked=true;
          form.elements.date.value=data.date;
          form.oninput();
          syncRepeatButtons(again,$("moneySubmit"));
          $("moneyTitle").textContent="연속 입력 · 직전 초안 저장 완료"+
            (data.autoReference?" · "+entries.get(data.request).reference:"");
          form.elements[nextFocus].focus();
        }
      }
    }catch(err){
      $("moneyError").textContent=err.message;
      if(data.duePlan){
        if(err.uncertainDraft)uncertainPlans.set(payload,JSON.stringify(data));
        else if(err.message?.includes("오늘 이후의 예정일")){
          uncertainPlans.delete(payload);
          $("setDuePlan")?.focus();
        }
      }
      const categoryConflict=data.op==="draft"&&data.slipCategory&&err.status===409&&staleCategoryMessage(err.message);
      if(categoryConflict){
        const reload=form.querySelector("[data-refresh-category]");
        if(reload){
          reload.hidden=false;
          reload.focus();
        }
      }
      duplicateReference=err.referenceConflict===true&&!!data.reference;
      recheckFile=!!data.baljuLine&&err.message?.startsWith("기존 전표 후보가 변경되었습니다.");
      if(data.op==="draft"&&data.quickAvailable!=null&&err.changedEntry===data.target&&
          ["receipt","payment"].includes(data.kind)&&settlementBlocks.has($("reselectOriginal"))){
        recheckSource=$("reselectOriginal");
        $("moneyError").textContent+=" 입력은 유지됩니다. 원전표 다시 선택으로 잔액을 확인하세요.";
      }
      if(data.op==="draft"&&data.target&&err.changedEntry===data.target&&
          ["sale_return","purchase_return"].includes(data.kind)){
        const reload=form.querySelector("[data-return-reload]");
        if(returnRechecks.has(reload))recheckReturn={reload,message:err.message};
      }
      const line=!categoryConflict&&data.extraItems&&/^(\d+)번째 품목 · /.exec(err.message);
      if(line&&Number(line[1])>=1&&Number(line[1])<=data.extraItems.length+1)
        failedLine={index:Number(line[1])-1,message:err.message};
      // Disabling Save can drop keyboard focus outside the open draft.
      // Keep shortcuts available without making Enter retry a failed request.
      if(data.op==="draft"&&!failedLine&&!duplicateReference&&dialog.open&&document.activeElement===document.body){
        const draftError=$("moneyError");
        draftError.tabIndex=-1;
        draftError.focus();
      }
      if(err.changedEntry&&decisionLabels[data.op])showChangedDecision(err);
      if(data.op==="draft"&&data.creditSource&&err.changedEntry&&
          [data.creditSource,data.target].includes(err.changedEntry)){
        const check=form.querySelector("[data-credit-reload]");
        if(check){
          markCreditStale(check);
          check.focus();
        }
      }
    }
    finally{
      if(repeat)repeat.disabled=!!data.extraItems&&!data.oneVoucher;
      writing=$("moneyClose").disabled=false;
      $("moneySubmit").disabled=$("moneySubmit").hidden||!!form.querySelector("[data-credit-reload][data-stale]");
    }
    if(recheckReturn&&dialog.open&&form.contains(recheckReturn.reload)){
      await returnRechecks.get(recheckReturn.reload)(recheckReturn.message);
      return;
    }
    if(recheckSource&&dialog.open&&form.contains(recheckSource)){
      settlementBlocks.get(recheckSource)("배정 가능 금액을 다시 확인하세요.");
      recheckSource.focus();
    }
    if(recheckFile&&dialog.open)form.querySelector("[data-draft-links]")?.focus();
    if(duplicateReference&&dialog.open&&form.elements.reference?.matches(":enabled")){
      form.elements.reference.focus();
    }
    if(failedLine&&batch&&dialog.open){
      batch.edit(failedLine.index);
      $("moneyError").textContent=failedLine.message;
    }
    if(followEntry&&!document.querySelector("dialog[open]"))openVoucherSettlement(followEntry,true);
  };
  dialog.oncancel=e=>{if(writing||protectEntry)e.preventDefault();};
  $("moneyClose").onclick=()=>dialog.close();
  area.onclick=e=>{
    const node=e.target.closest("[data-record],[data-fin]");
    if(!node)return;
    if(node.dataset.record!==undefined){
      choose(Number(node.dataset.record));
      if(e.target.closest("[data-slip-memo]"))return showSlipMemo(listMemo(listRows[Number(node.dataset.record)]));
      if(matchMedia("(max-width:760px)").matches)$("finDetail").scrollIntoView({block:"nearest"});
      return;
    }
    const op=node.dataset.fin;
    if(op==="viewMemo")return showSlipMemo(selected);
    if(op==="refresh")return checkPeriod(op,true)&&refresh();
    if(op==="findDate")return findJournalDate(view,ledgerScopeRows(all,db.finance.entries,view,isCash()),
      ()=>start(db,mode,view),$("finScope").selectedOptions[0].text);
    if(op==="reset"){
      Object.assign(view,{scope:"",from:"",to:"",query:"",scroll:0,filters:{}});
      return start(db,mode,view);
    }
    open(op);
  };
  area.onkeydown=e=>{
    const row=e.target;
    if(e.key==="Escape"&&plainEntryKey(e)&&row.matches("#finList [data-slip-memo]")){
      e.preventDefault();
      e.stopPropagation();
      row.closest("[data-record]")?.focus({preventScroll:true});
      return;
    }
    const search=row===$("finSearch");
    if(!search&&!row.matches("#finList [data-record]"))return;
    if(search&&e.key==="Escape"&&plainEntryKey(e)&&!row.value&&!document.querySelector("dialog[open]")){
      const returnLink=area.querySelector("[data-ledger-return]")||$("journalBack");
      if(returnLink){
        e.preventDefault();
        e.stopPropagation();
        returnLink.click();
        return;
      }
    }
    if(!search&&e.key==="F8"&&plainEntryKey(e)&&!isCash()){
      e.preventDefault();
      if(!row.matches(".selected,.active"))choose(Number(row.dataset.record));
      $("finDetail").querySelector("[data-ledger-history]")?.click();
      return;
    }
    if(!search&&e.key==="Escape"&&plainEntryKey(e)){
      e.preventDefault();
      $("finSearch").focus();
      return;
    }
    if(!search&&e.key==="Enter"){
      if(!plainEntryKey(e))return e.preventDefault();
      if(row.tagName==="TR"){
        e.preventDefault();
        row.click();
      }
      return;
    }
    const list=$("finList");
    const index=search?ledgerSearchStep(e,listRows.length,Number(list.querySelector("tr.selected")?.dataset.record)):
      ledgerRecordStep(e,Number(row.dataset.record),listRows.length,list.clientHeight/Math.max(1,row.offsetHeight));
    if(index===undefined)return;
    e.preventDefault();
    const tag=matchMedia("(max-width:760px)").matches?"button":"tr";
    const next=list.querySelector(tag+'[data-record="'+index+'"]');
    if(!next)return;
    if(!next.matches(".selected,.active"))choose(index);
    next.focus({preventScroll:true});
    next.scrollIntoView({block:"nearest",inline:"nearest"});
    alignLedgerSelection(list);
  };
  return {start, open, openJournal, openJournalMovement, focusEntry, openMovement:fromMoves=>{if(!$("finRetry"))openForm("add",{fromMoves});}};
}
