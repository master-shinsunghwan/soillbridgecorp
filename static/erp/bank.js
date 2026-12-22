import {reminders,splitReceipt} from "./collections.js";

const label = value=>value.trim().toUpperCase();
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
    pending.set(e.target_id,(pending.get(e.target_id)||0n)+BigInt(e.gross));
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
  for(const e of existing)if(e.receipt_group)
    totals.set(e.receipt_group,(totals.get(e.receipt_group)||0)+e.gross);
  const manual=existing.filter(e=>!e.bank_ref);
  const trades=openTrades(entries,db.asOf.slice(0,10));
  const counts=new Map();
  for(const row of rows)counts.set(row.ref,(counts.get(row.ref)||0)+1);
  const matches=rows.map(row=>{
    const {ref,date,name,kind,amount}=row;
    if(counts.get(ref)>1)return {status:"입력 번호 중복"};
    if(date<book.opening_date)return {status:"장부 개설 전"};
    const parties=db.parties.filter(p=>[label(p.name),label(p.code)].includes(label(name)));
    const old=refs.get(ref);
    if(old){
      if(old.trade_date!==date||old.kind!==kind||(totals.get(old.receipt_group)??old.gross)!==amount||
          parties.length!==1||old.party_id!==parties[0].id)return {status:"기존 거래번호와 내용 다름"};
      return {status:(old.state==="posted"?"확정":"초안")+" · "+old.reference,saved:true,draft:old.state==="draft"};
    }
    if(parties.length!==1)return {status:parties.length?"동명 거래처 · 코드 필요":"거래처 미확인"};
    const party=parties[0],incoming=kind==="receipt";
    const previous=manual.find(e=>e.trade_date===date&&e.gross===amount&&(!e.party_id||e.party_id===party.id)&&
      [kind,incoming?"income":"expense"].includes(e.kind));
    if(previous)return {status:"수기 중복 확인 · "+previous.reference};
    const eligible=trades.filter(e=>e.party_id===party.id&&e.kind===(incoming?"sale":"purchase")&&
      e.trade_date<=date&&e.free>0n);
    const candidates=eligible.filter(e=>e.free>=BigInt(amount));
    const split=incoming&&amount>=2&&eligible.length>=2&&
      eligible.reduce((s,e)=>s+e.free,0n)>=BigInt(amount)?eligible:null;
    if(!candidates.length)return split?{status:"여러 전표에 배정 가능",split,candidates}:{status:"배정 가능한 전표 없음"};
    const exact=candidates.filter(e=>e.free===BigInt(amount));
    const recommended=exact.length===1?exact[0]:null;
    return {candidates,recommended,split,status:recommended?"잔액 일치":exact.length?"같은 금액 여러 건":"일부 배정"};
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

export function outstanding(db,focus,alerts=false){
  const dialog=el("openDialog"),q=el("openSearch"),side=el("openSide"),age=el("openAge");
  const due=el("openDue"),today=db.asOf.slice(0,10);
  const trades=reminders(openTrades(db.finance.entries,today),db.finance.terms,today);
  function render(){
    const filtered=trades.filter(e=>(!side.value||side.value===e.kind)&&e.age>=Number(age.value)&&
      (!due.value||(due.value==="alert"?["late","today","soon"].includes(e.state):e.state===due.value))&&
      [e.reference,e.party,e.party_code].some(v=>label(v).includes(label(q.value))));
    const sum=kind=>fmt(filtered.reduce((n,e)=>e.kind===kind?n+BigInt(e.remaining):n,0n));
    el("openTotal").textContent=db.asOf.slice(0,10)+" 기준　"+filtered.length+"건　미수 "+sum("sale")+"원　미지급 "+sum("purchase")+"원";
    const append=table(el("openRows"),["거래일","결제일","거래처","구분","미결 잔액","초안","배정 가능","원전표"]);
    for(const e of filtered){
      const cells=append([e.trade_date,e.due||"—",e.party+" · "+e.party_code,e.kind==="sale"?"미수":"미지급",
        fmt(e.remaining),fmt(e.draft),e.free<0n?"초안 초과":fmt(e.free)]);
      add(cells[0],"small",e.age+"일 경과");
      add(cells[1],"small",e.note).className=e.state==="late"?"dueLate":"dueToday";
      add(cells[7],"button",e.reference).onclick=()=>{dialog.close();focus(e.id);};
    }
  }
  q.value="";age.value="0";side.value=alerts?"sale":"";due.value=alerts?"alert":"";
  q.oninput=side.onchange=age.onchange=due.onchange=render;
  el("openClose").onclick=()=>dialog.close();
  dialog.onclose=()=>{
    el("openRows").replaceChildren();el("openTotal").textContent=q.value="";
    q.oninput=side.onchange=age.onchange=due.onchange=dialog.onclose=null;
  };
  render();dialog.showModal();
}

export function bankUI(getDb,api,refresh,showDrafts){
  const dialog=el("bankDialog"),selector=el("bankBook"),source=el("bankText"),out=el("bankRows");
  const status=el("bankStatus"),check=el("bankCheck"),close=el("bankClose"),drafts=el("bankDrafts");
  let rows=[],busy=false;
  const book=()=>getDb().finance.books.find(b=>b.id===selector.value);
  function clear(){
    el("bankInput").open=true;
    rows=[];out.replaceChildren();status.textContent="";
    drafts.hidden=true;
    el("bankBalance").textContent=book()?"확정 잔액 "+fmt(BigInt(book().balance))+"원":"";
  }
  function lock(value){
    busy=value;
    for(const button of dialog.querySelectorAll("input,button,select,textarea"))button.disabled=value;
  }
  function render(message=""){
    const db=getDb(),b=book(),results=matchBank(rows,db,b);
    const amount=kind=>fmt(rows.reduce((total,r)=>r.kind===kind?total+BigInt(r.amount):total,0n));
    const count=results.filter(r=>r.recommended).length;
    el("bankInput").open=false;
    drafts.hidden=!results.some(r=>r.draft);
    el("bankBalance").textContent="확정 잔액 "+fmt(BigInt(b.balance))+"원";
    status.className="priceNote";
    status.textContent=message+"입력 "+rows.length+"건　입금 "+amount("receipt")+"원　출금 "+amount("payment")+
      "원　잔액 일치 "+count+"건　기등록 "+results.filter(r=>r.saved).length+"건";
    const top=out.firstChild?.scrollTop||0;
    const append=table(out,["거래일","거래번호","거래처","입출금","대조 결과 · 원전표","처리"]);
    rows.forEach((row,i)=>{
      const {status:result,candidates,recommended,saved,split}=results[i];
      const incoming=row.kind==="receipt";
      const cells=append([row.date,row.ref,row.name,(incoming?"입금 ":"출금 ")+fmt(row.amount)+"원"]);
      add(cells[4],"strong",result).className=saved||recommended?"saved":"check";
      if(!candidates)return;
      const choice=add(cells[4],"select");
      choice.setAttribute("aria-label",row.ref+" 원전표 선택");
      add(choice,"option","원전표 선택").value="";
      for(const e of candidates)add(choice,"option",e.reference+" · "+e.trade_date+" · "+fmt(e.free)+"원").value=e.id;
      choice.value=recommended?.id||"";
      const hint=add(cells[4],"small");
      const save=db.permissions.includes("erp_finance_write")?add(cells[5],"button",incoming?"수금 초안":"지급 초안"):null;
      const target=()=>candidates.find(e=>e.id===choice.value);
      choice.onchange=()=>{
        const e=target();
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
        multi.onclick=()=>splitReceipt(row,split,parts=>submit(parts));
      }
      save.onclick=()=>submit(null);
      async function submit(parts){
        const e=target();
        if((!parts&&!e)||busy)return;
        const id=crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
        lock(true);
        let saved=false;
        try{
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
    out.firstChild.scrollTop=top;
  }
  selector.onchange=()=>{source.value="";clear();};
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
    clear();dialog.showModal();
  };
}
