import {markAmount,bookingReviewAmount} from "./amounts.js";
import {splitReceipt} from "./collections.js";

const label = value=>value.trim().toUpperCase();
const company=value=>label(value).replace(/\s+/g,"").replace(/^(?:주식회사|\(주\)|㈜)|(?:주식회사|\(주\)|㈜)$/g,"");
const fmt = n=>n.toLocaleString("ko-KR");
const columns = "거래일\t거래번호\t거래처\t입금\t출금";
const days = date=>Date.parse(date+"T00:00:00Z")/86400000;

export function parseBank(source,today){
  if(source.length>160000)throw Error("한 번에 16만 자까지 입력하세요.");
  const lines=source.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n").replace(/\n+$/,"").split("\n");
  if(lines.shift()!==columns||!lines.length||lines.length>500)
    throw Error("제목 5열과 거래 1~500행을 탭으로 구분해 붙여넣으세요.");
  return lines.map((line,i)=>{
    const cells=line.split("\t").map(s=>s.trim());
    const [date,ref,name,deposit,withdrawal]=cells;
    const invalid=()=>{throw Error((i+2)+"행의 거래일, 고유 거래번호, 거래처, 입금·출금 한쪽만 양수인지 확인하세요.");};
    if(cells.length!==5||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(days(date))||
       new Date(days(date)*86400000).toISOString().slice(0,10)!==date||date>today||
       !/^[A-Za-z0-9_-]{1,48}$/.test(ref)||!name||name.length>80||/[\x00-\x1f]/.test(name))invalid();
    const amount=s=>{
      if(!s)return 0;
      if(!/^(?:\d{1,12}|[1-9]\d{0,2}(?:,\d{3}){1,3})$/.test(s))invalid();
      return Number(s.replaceAll(",",""));
    };
    const plus=amount(deposit),minus=amount(withdrawal);
    if(Boolean(plus)===Boolean(minus))invalid();
    return {date,ref:label(ref),name,amount:plus||minus,kind:plus?"receipt":"payment"};
  });
}

export function openTrades(entries,today){
  const pending=new Map();
  for(const e of entries)if(e.state==="draft"&&e.target_id)
    pending.set(e.target_id,(pending.get(e.target_id)||0n)+BigInt(e.gross)-BigInt(e.credit_amount||0));
  return entries.filter(e=>e.state==="posted"&&!e.reversal_id&&e.remaining>0&&
    ["sale","purchase"].includes(e.kind)).map(e=>{
      const draft=pending.get(e.id)||0n;
      return {...e,draft,free:BigInt(e.remaining)-draft,age:days(today)-days(e.trade_date)};
    }).sort((a,b)=>b.age-a.age||a.reference.localeCompare(b.reference));
}

export function matchBank(rows,db,book){
  const {entries}=db.finance;
  const existing=entries.filter(e=>e.book_id===book.id&&!e.reversal_id&&e.state!=="discarded");
  const refs=new Map(existing.filter(e=>e.bank_ref).map(e=>[e.bank_ref,e]));
  const totals=new Map();
  for(const e of existing){
    const group=e.receipt_group||e.settlement_group;
    if(group)totals.set(group,(totals.get(group)||0)+e.gross);
  }
  const trades=openTrades(entries,db.asOf.slice(0,10));
  // Retain posted balances in openTrades, but never allocate to a disputed line.
  const unverified=new Set(trades.filter(e=>bookingReviewAmount(e)===null));
  const counts=new Map();
  for(const row of rows)counts.set(row.ref,(counts.get(row.ref)||0)+1);
  const matches=rows.map(row=>{
    const {ref,date,name,kind,amount}=row;
    if(counts.get(ref)>1)return {status:"입력 번호 중복"};
    if(date<book.opening_date)return {status:"장부 개설 전"};
    const key=company(name);
    const side=kind==="receipt"?"sale":"purchase";
    const parties=db.parties.filter(p=>(!p.trade_side||p.trade_side===side)&&
      (row.manualCode?label(p.code)===row.manualCode:label(p.code)===label(name)||(key&&company(p.name)===key)));
    const old=refs.get(ref);
    if(old){
      if(old.trade_date!==date||old.kind!==kind||(totals.get(old.receipt_group)??old.gross)!==amount||
          parties.length!==1||old.party_id!==parties[0].id)return {status:"기존 거래번호와 내용 다름"};
      return {status:(old.state==="posted"?"확정":"초안")+" · "+old.reference,saved:true,draft:old.state==="draft"};
    }
    if(parties.length!==1)return {status:parties.length?"동명 거래처 · 코드 필요":"거래처 미확인",assign:true};
    const party=parties[0],incoming=kind==="receipt";
    const previous=existing.find(e=>(!e.bank_ref||e.bank_ref.startsWith("PB18-")!==ref.startsWith("PB18-"))&&
      e.trade_date===date&&(totals.get(e.receipt_group||e.settlement_group)??e.gross)===amount&&(!e.party_id||e.party_id===party.id)&&
      [kind,incoming?"income":"expense"].includes(e.kind));
    if(previous)return {status:(previous.bank_ref?"다른 경로 중복 확인 · ":"수기 중복 확인 · ")+previous.reference};
    const due=trades.filter(e=>e.party_id===party.id&&e.kind===side&&e.trade_date<=date&&e.free>0n);
    const eligible=due.filter(e=>!unverified.has(e));
    const blocked=due.filter(e=>unverified.has(e));
    const value=BigInt(amount);
    const candidates=eligible.filter(e=>e.free>=value);
    const split=incoming&&amount>=2&&eligible.length>=2&&
      eligible.reduce((s,e)=>s+e.free,0n)>=value?eligible:null;
    // Removing one of two exact matches must not auto-select the other.
    const exact=candidates.filter(e=>e.free===value);
    const ambiguous=blocked.some(e=>e.free===value);
    const recommended=exact.length===1&&!ambiguous?exact[0]:null;
    const status=recommended?"잔액 일치":exact.length>1?"같은 금액 여러 건":
      exact.length?"원전표 직접 확인":candidates.length?"일부 배정":split?"여러 전표에 배정 가능":"배정 가능한 전표 없음";
    const result=candidates.length||split?{candidates,recommended,split,status}:{status};
    if(blocked.length&&!recommended){
      result.status+=" · 발주모아 기장 전 검토액 확인 필요 "+blocked.length+"건 제외";
      result.excluded=blocked;
    }
    return result;
  });
  // Do not preselect the same outstanding amount for two different transfers.
  const seen=new Set(),conflicts=new Set();
  for(const {recommended:e} of matches){
    if(!e)continue;
    if(seen.has(e.id))conflicts.add(e.id);
    seen.add(e.id);
  }
  for(const m of matches)if(conflicts.has(m.recommended?.id)){
    m.recommended=null;
    m.status="같은 전표에 거래 여러 건";
  }
  return matches;
}

// Recheck the actual choice, never silently substitute another invoice.
export function bankReviewCurrent(rows,checks,before,after,book){
  const books=after.finance?.books?.filter(b=>b.id===book.id);
  if(after.actor!==before.actor||!after.permissions?.includes("erp_finance_write")||
      !after.permissions.includes("erp_finance_view")||books?.length!==1||
      books[0].name!==book.name||books[0].opening_date!==book.opening_date||
      books[0].balance!==book.balance||!checks.length)return false;
  // An ineligible duplicate must not disappear from the identity check.
  const targets=new Set(checks.flatMap(c=>c.parts?c.parts.map(p=>p.target):[c.target]));
  if(!targets.size||targets.has(undefined)||targets.has(null))return false;
  for(const snapshot of [before,after]){
    const seen=new Set();
    for(const {id} of snapshot.finance.entries)if(targets.has(id)){
      if(seen.has(id))return false;
      seen.add(id);
    }
    if(seen.size!==targets.size)return false;
  }
  const prior=matchBank(rows,before,book),latest=matchBank(rows,after,books[0]);
  const keys=["party_id","party_code","sku_id","trade_date","reference","kind","remaining","free",
    "quantity","price","gross","tax","balju_order","balju_line","reviewed_amount","cost_type","movement_id"];
  return checks.every(({index,target,parts,automatic})=>{
    const old=prior[index],now=latest[index];
    if(!old||!now||automatic&&(old.recommended?.id!==target||now.recommended?.id!==target))return false;
    const field=parts?"split":"candidates";
    const allocations=parts||[{target,amount:rows[index].amount}];
    return allocations.length>0&&allocations.every(part=>{
      const a=old[field]?.filter(e=>e.id===part.target);
      const b=now[field]?.filter(e=>e.id===part.target);
      return a?.length===1&&b?.length===1&&b[0].free>=BigInt(part.amount)&&
        keys.every(key=>a[0][key]===b[0][key]);
    });
  });
}

const el=id=>document.getElementById(id);
function add(parent,tag,value=""){
  const node=document.createElement(tag);
  node.textContent=value;
  parent.append(node);
  return node;
}
function table(out,headers){
  out.replaceChildren();
  const scroll=add(out,"div");
  scroll.className="baljuScroll";
  const t=add(scroll,"table"),head=add(add(t,"thead"),"tr"),body=add(t,"tbody");
  headers.forEach(h=>add(head,"th",h));
  return values=>{
    const tr=add(body,"tr");
    return headers.map((h,i)=>{
      const td=add(tr,"td",values[i]);
      td.dataset.label=h;
      return td;
    });
  };
}

export function bankUI(getDb,api,refresh,showDrafts){
  const dialog=el("bankDialog"),selector=el("bankBook"),source=el("bankText"),out=el("bankRows");
  const status=el("bankStatus"),check=el("bankCheck"),close=el("bankClose"),drafts=el("bankDrafts");
  let rows=[],busy=false;
  const filter=el("bankFilter"),query=el("bankQuery"),batch=el("bankBatch"),selected=new Map();
  const start=el("feedStart"),end=el("feedEnd");
  let imported=false,reviewed;
  async function recheck(checks){
    const fresh=await api();
    if(!bankReviewCurrent(rows,checks,reviewed.db,fresh,reviewed.book))
      throw Error("장부 또는 원전표 배정 정보가 변경되었습니다.");
  }
  const book=()=>getDb().finance.books.find(b=>b.id===selector.value);
  function balances(reset=false){
    const b=book(),feed=b?.feed;
    markAmount(el("bankBalance"),b?.balance).textContent=b?"확정 잔액 "+fmt(BigInt(b.balance))+"원":"";
    el("feedPeriod").hidden=!feed;
    el("feedSummary").textContent=!b?"":!feed?"은행 미연결 · 엑셀 거래내역으로 대조할 수 있습니다.":
      feed.bank+" · 끝 "+feed.suffix+(feed.mode==="test"?" · 테스트":"")+"　은행 잔액 "+fmt(BigInt(feed.balance))+
      "원　은행 − 장부 "+fmt(BigInt(feed.balance)-BigInt(b.balance))+"원\n"+
      "마지막 조회 "+feed.observed+" (한국 시간)　최근 수집 범위 "+feed.start_day+" ~ "+feed.end_day+
      (feed.observed.slice(0,10)<getDb().asOf.slice(0,10)?"　오늘 조회 내역 없음":"");
    if(feed&&reset){
      start.value=feed.start_day;end.value=feed.end_day;
      start.max=end.max=getDb().asOf.slice(0,10);
    }
  }
  function totals(){
    const sums={receipt:0,payment:0};
    for(const {kind,amount} of selected.values())sums[kind]+=amount;
    el("bankAmounts").textContent=selected.size?"선택 "+selected.size+"건　입금 "+fmt(sums.receipt)+"원 · 출금 "+fmt(sums.payment)+"원":"";
    batch.hidden=!selected.size;
  }
  function clear(){
    el("bankInput").open=true;
    reviewed=null;
    rows=[];out.replaceChildren();status.textContent="";
    imported=false;
    selected.clear();totals();
    el("bankFilters").hidden=true;
    query.value=filter.value="";
    drafts.hidden=true;
    balances();
  }
  function lock(value){
    busy=value;
    for(const button of dialog.querySelectorAll("input,button,select,textarea"))button.disabled=value;
  }
  function render(message=""){
    const db=getDb(),b=book(),results=matchBank(rows,db,b);
    selected.clear();totals();
    reviewed={db,book:b};
    const write=db.permissions.includes("erp_finance_write");
    el("bankFilters").hidden=!rows.length;
    el("bankSelect").hidden=el("bankClear").hidden=!write;
    const search=label(query.value);
    const amount=kind=>fmt(rows.reduce((total,r)=>r.kind===kind?total+BigInt(r.amount):total,0n));
    const count=results.filter(r=>r.recommended).length;
    el("bankInput").open=false;
    drafts.hidden=!results.some(r=>r.draft);
    balances();
    status.className="priceNote";
    const registered=results.filter(r=>r.saved).length;
    status.textContent=message+(imported?"수집 ":"입력 ")+rows.length+"건　입금 "+amount("receipt")+"원　출금 "+amount("payment")+
      "원　잔액 일치 "+count+"건　확인 필요 "+(rows.length-count-registered)+"건　기등록 "+registered+"건";
    const top=out.firstChild?.scrollTop||0;
    const append=table(out,["거래일","거래번호","거래처","입출금","대조 결과 · 원전표","처리"]);
    rows.forEach((row,i)=>{
      const {status:result,candidates,recommended,saved,split,assign,excluded}=results[i];
      const state=saved?"saved":recommended?"ready":"check";
      if(filter.value&&filter.value!==state)return;
      if(search&&![row.ref,row.name,row.manualCode,result,...(candidates||[]).map(e=>e.reference)]
        .some(v=>v&&label(v).includes(search))&&!excluded?.some(e=>
          [e.reference,e.balju_order,e.balju_line].some(v=>v&&label(String(v)).includes(search))))return;
      const incoming=row.kind==="receipt";
      const shortRef=imported?row.ref.slice(0,9)+"…"+row.ref.slice(-5):row.ref;
      const cells=append([row.date,shortRef,row.name||"표시명 없음",(incoming?"입금 ":"출금 ")+fmt(row.amount)+"원"]);
      markAmount(cells[3],row.amount);
      if(imported)cells[1].title=row.ref;
      if(row.time)add(cells[0],"small",row.time);
      add(cells[4],"strong",result).className=saved||recommended?"saved":"check";
      if(excluded){
        const detail=add(cells[4],"details");
        add(detail,"summary","제외된 원전표 보기");
        detail.ontoggle=()=>{
          if(!detail.open||detail.childElementCount>1)return;
          for(const e of excluded)add(detail,"div",[e.reference,e.balju_order,e.balju_line].filter(Boolean).join(" · "));
        };
      }
      if(write&&!saved&&(assign||row.manualCode)){
        const bar=add(cells[4],"div");
        bar.className="bankAssign";
        const code=add(bar,"input");
        code.placeholder="거래처 코드";
        code.setAttribute("aria-label",row.ref+" 거래처 코드");
        code.value=row.manualCode||"";
        code.maxLength=32;
        add(bar,"button","개별 지정").onclick=()=>{
          row.manualCode=label(code.value);
          render("코드 지정 건은 개별 검토하세요.　");
        };
      }
      if(!candidates)return;
      const choice=add(cells[4],"select");
      choice.setAttribute("aria-label",row.ref+" 원전표 선택");
      add(choice,"option","원전표 선택").value="";
      for(const e of candidates)add(choice,"option",e.reference+" · "+e.trade_date+" · "+fmt(e.free)+"원").value=e.id;
      choice.value=recommended?.id||"";
      const hint=add(cells[4],"small");
      const save=db.permissions.includes("erp_finance_write")?add(cells[5],"button",incoming?"수금 초안":"지급 초안"):null;
      const target=()=>candidates.find(e=>e.id===choice.value);
      let box;
      if(write&&recommended&&!row.manualCode){
        box=document.createElement("input");box.type="checkbox";
        box.setAttribute("aria-label",row.ref+" 일치 건 선택");
        cells[0].prepend(box);
        box.onchange=()=>{
          if(box.checked){
            if(selected.size>=20||choice.value!==recommended.id){box.checked=false;return;}
            selected.set(i,{ref:row.ref,date:row.date,kind:row.kind,name:row.name,amount:row.amount,target:recommended.id});
          }else selected.delete(i);
          totals();
        };
      }
      choice.onchange=()=>{
        const e=target();
        if(box){
          box.checked=false;box.disabled=e!==recommended;
          selected.delete(i);totals();
        }
        hint.textContent=e?e.party+" · "+e.party_code+"　배정 후 잔여 "+fmt(e.free-BigInt(row.amount))+"원":"";
        if(save)save.disabled=!e;
      };
      choice.onchange();
      if(!save)return;
      save.className="primary";
      if(!candidates.length){choice.remove();save.remove();}
      if(split){
        const multi=add(cells[5],"button","일괄 수금");
        multi.className="splitButton";
        multi.onclick=()=>splitReceipt(row,split,parts=>submit(parts),b.balance);
      }
      save.onclick=()=>submit(null);
      async function submit(parts){
        const e=target();
        if((!parts&&!e)||busy)return;
        const id=crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
        lock(true);
        let saved=false;
        try{
          await recheck([{index:i,target:e?.id,parts,automatic:!parts&&e===recommended}]);
          const common={actor:db.actor,request:id,book:b.id,date:row.date,bankRef:row.ref};
          await api(parts?{...common,op:"receipt_group",party:split[0].party_id,amount:row.amount,parts}:
            {...common,op:"draft",kind:row.kind,party:e.party_id,target:e.id,price:row.amount,
             reference:"BK-"+id.slice(0,8)+"-"+row.ref,memo:"통장 대조 · "+e.reference});
          saved=true;
          if(!await refresh())throw Error("장부 갱신 실패");
          lock(false);
          render(row.ref+" 초안 저장 완료　");
        }catch(error){
          lock(false);clear();
          status.className="baljuWarning";
          status.textContent=(saved?"초안은 저장되었습니다. ":"")+error.message+" 다시 대조하세요.";
        }
      };
    });
    if(!out.querySelector("tbody tr"))out.firstChild.textContent=imported&&!rows.length?
      "해당 기간의 수집 자료가 없습니다. 최근 수집 범위와 조회 시각을 확인하세요.":"표시할 거래가 없습니다.";
    out.firstChild.scrollTop=top;
  }
  selector.onchange=()=>{source.value="";clear();balances(true);};
  start.onchange=end.onchange=clear;
  filter.onchange=query.oninput=()=>render();
  el("bankClear").onclick=()=>render();
  el("bankSelect").onclick=()=>{
    for(const box of out.querySelectorAll("input[type=checkbox]:enabled")){
      if(selected.size>=20)break;
      if(!box.checked){box.checked=true;box.onchange();}
    }
  };
  batch.onclick=async()=>{
    if(busy||!selected.size)return;
    const data={op:"bank_batch",actor:reviewed.db.actor,book:reviewed.book.id,items:[...selected.values()]};
    lock(true);
    let saved=false;
    try{
      await recheck([...selected].map(([index,item])=>({index,target:item.target,automatic:true})));
      const result=await api(data);
      saved=true;
      if(!await refresh())throw Error("장부 갱신 실패");
      lock(false);
      filter.value=query.value="";
      render(result.count+"건 초안 저장 완료　");
    }catch(error){
      lock(false);clear();
      status.textContent=(saved?"초안이 저장되었습니다. ":"")+error.message+" 장부를 다시 확인하세요.";
      status.className="baljuWarning";
    }
  };
  el("feedLoad").onclick=async()=>{
    if(busy||!book()?.feed)return;
    source.value="";clear();lock(true);
    try{
      const result=await api({op:"bank_feed",actor:getDb().actor,book:selector.value,from:start.value,to:end.value});
      if(!await refresh())throw Error("최신 장부를 불러오지 못했습니다.");
      rows=result.rows;imported=true;
      lock(false);render();
    }catch(error){
      lock(false);clear();status.textContent=error.message;status.className="baljuWarning";
    }
  };
  source.oninput=clear;
  check.onclick=async()=>{
    if(busy)return;
    clear();
    try{
      if(!book())throw Error("입출금 장부를 선택하세요.");
      lock(true);
      if(!await refresh())throw Error("최신 장부를 불러오지 못했습니다.");
      rows=parseBank(source.value,getDb().asOf.slice(0,10));
      lock(false);
      render();
    }catch(error){
      lock(false);clear();status.className="baljuWarning";status.textContent=error.message;
    }
  };
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  close.onclick=()=>dialog.close();
  drafts.onclick=()=>{const id=selector.value;dialog.close();showDrafts(id);};
  dialog.onclose=()=>{selector.replaceChildren();source.value="";clear();};
  return scope=>{
    const books=getDb().finance.books;
    selector.replaceChildren();
    add(selector,"option","장부 선택").value="";
    books.forEach(b=>add(selector,"option",b.name).value=b.id);
    selector.value=scope||(books.length===1?books[0].id:"");
    clear();balances(true);dialog.showModal();
  };
}
