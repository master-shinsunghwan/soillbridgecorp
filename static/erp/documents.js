import {markAmount} from "./amounts.js";

const el=id=>document.getElementById(id);
const won=value=>BigInt(value).toLocaleString("ko-KR")+"원";
const kst=value=>new Date(Date.parse(value)+32400000).toISOString().slice(0,16).replace("T"," ");
const titles={sales:"거래명세서",notice:"미수금 안내장"};
const requestId=()=>crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
function add(parent,tag,text="",style=""){
  const node=document.createElement(tag);
  node.textContent=text;
  node.className=style;
  parent.append(node);
  return node;
}
function input(parent,title,limit){
  const field=add(add(parent,"label",title),"input");
  field.maxLength=limit;
  return field;
}

export function statementEmailCheck(sender,first,second,resend){
  const from=sender.trim(),to=first.trim(),other=second.trim();
  if(resend&&!to)return {field:1,error:"재발송은 수신 이메일 1이 필요합니다."};
  if(!to&&!other)return {field:1,error:"수신 이메일을 하나 이상 입력하세요."};
  if(!resend&&!from)return {field:0,error:"공급자 이메일을 입력하세요."};
  const addresses=[from,to,...(resend?[]:[other])];
  const field=addresses.findIndex(address=>address&&!/^[^@\s,;<>]+@[^@\s.,;<>]+(?:\.[^@\s.,;<>]+)+$/u.test(address));
  if(field>=0)return {field,error:["공급자 이메일","수신 이메일 1","수신 이메일 2"][field]+" 형식을 확인하세요."};
  if(!resend&&to&&other){
    const [name,domain]=to.split("@"),[secondName,secondDomain]=other.split("@");
    if(name===secondName&&domain.toLowerCase()===secondDomain.toLowerCase())
      return {field:2,error:"수신 이메일 1과 2가 같습니다. 수신 이메일 2를 지우거나 다른 주소를 입력하세요."};
  }
  return {message:resend?"재발송 주소 확인 완료 · 수신 이메일 1만 사용합니다.":
    "최초 발송 주소 확인 완료 · 수신 주소 "+[to,other].filter(Boolean).length+"개"};
}

export function emailReview(parent,doc,api,actor){
  const panel=add(parent,"details","","docEmailReview");
  add(panel,"summary","이메일 주소 확인");
  add(panel,"small","입력한 주소는 이 화면에서만 확인합니다. 저장하거나 발송하지 않습니다.");
  const fields=["공급자 이메일","수신 이메일 1","수신 이메일 2"].map(label=>{
    const field=input(panel,label,150);
    field.type="email";
    field.autocomplete="off";
    return field;
  });
  const load=add(panel,"button","거래처 이메일 불러오기");
  const actions=add(panel,"div","","docActions");
  const result=add(panel,"p");
  result.setAttribute("role","status");
  const show=(message,error=false)=>{
    result.className=error?"baljuWarning":"";
    result.textContent=message;
  };
  // An intentionally cleared address is not permission to restore a pending lookup.
  let lookupVersion=0;
  panel.oninput=e=>{
    if(e.target===fields[1])lookupVersion++;
    show("");
  };
  load.onclick=async()=>{
    if(fields[1].value.trim()){
      show("기존 수신 이메일 1을 지운 뒤 불러오세요.",true);
      return;
    }
    const version=++lookupVersion;
    const current=()=>panel.isConnected&&version===lookupVersion&&!fields[1].value.trim();
    load.disabled=true;
    show("거래처 이메일 조회 중");
    try{
      const info=await api({op:"party_info",actor,party:doc.party});
      if(!current())return;
      if(info.code!==doc.code)throw Error();
      if(!info.contact.email)return show("거래처에 등록된 이메일이 없습니다.",true);
      fields[1].value=info.contact.email;
      show("수신 이메일 1에 거래처 주소를 불러왔습니다.");
    }catch{if(current())show("거래처 이메일을 확인할 수 없습니다.",true);}
    finally{load.disabled=false;}
  };
  for(const resend of [false,true]){
    add(actions,"button",resend?"재발송 확인":"최초 발송 확인").onclick=()=>{
      lookupVersion++;
      const check=statementEmailCheck(...fields.map(field=>field.value),resend);
      show(check.error||check.message,!!check.error);
      if(check.error)fields[check.field].focus();
    };
  }
}

export function message(doc,channel){
  const sales=doc.kind==="sales";
  const title=titles[doc.kind];
  const period=sales?doc.start+" ~ "+doc.end:doc.end+" 기준";
  const total=(sales?"거래 합계 ":"미수금 ")+won(doc.total);
  const detail=sales?"품목별 내역을 확인해 주세요.":"이미 입금하셨다면 담당자에게 알려주세요.";
  return (channel==="email"?"제목　[소일브릿지] "+title+" · "+period+"\n\n":"[소일브릿지] "+title+"\n")+
    doc.name+" 담당자님, 안녕하세요.\n"+period+"\n"+total+"\n"+detail+(doc.note?"\n"+doc.note:"")+
    (channel==="email"?"\n\n감사합니다.\n소일브릿지 드림":"");
}

export function sheet(parent,doc,version){
  const sale=doc.kind==="sales";
  const paper=add(parent,"article");
  add(paper,"strong","SOILBRIDGE");
  const heading=add(paper,"div","","docCaption");
  add(heading,"h4",titles[doc.kind]);
  add(heading,"span",version?"보관본 "+version.revision+"차":"현재 내역");
  const who=add(paper,"div","","docCaption");
  add(who,"b",doc.name+" 귀중");
  add(who,"span",sale?doc.start+" ~ "+doc.end:doc.end+" 기준");
  const headers=sale?["거래일","전표번호","구분 / 품목","수량","단가","공급가액","세액","합계"]:
    ["거래일","전표번호","결제일","상태","매출액","반품·수금","미수금"];
  const table=add(add(paper,"div","","baljuScroll"),"table");
  const head=add(add(table,"thead"),"tr");
  headers.forEach((name,i)=>add(head,"th",name,i>=(sale?3:4)?"num":""));
  const body=add(table,"tbody");
  for(const line of doc.lines){
    const tr=add(body,"tr");
    const row=sale?[line.day,line.ref,line.label+" · "+line.item,line.qty,line.price,line.amount-line.tax,line.tax,line.amount]:
      [line.day,line.ref,line.due,line.label,line.gross,line.applied,line.amount];
    row.forEach((value,i)=>{
      const numeric=typeof value==="number";
      const cell=add(tr,"td",numeric?value.toLocaleString("ko-KR"):value,numeric?"num":"");
      cell.dataset.label=headers[i];
      if(numeric&&i>=(sale?3:4))markAmount(cell,value);
    });
  }
  const summary=add(paper,"p","","docTotal");
  const figures=sale?[["공급가액",BigInt(doc.total)-BigInt(doc.tax)],["세액",doc.tax],["합계",doc.total]]:
    [["기한 경과",doc.late],["미수금 합계",doc.total]];
  figures.forEach(([title,value],index)=>{
    summary.append((index?"　":"")+title+" ");
    markAmount(add(summary,index===figures.length-1?"b":"span",won(value)),value);
  });
  if(doc.note)add(paper,"p",doc.note);
  add(paper,"small",sale?"확정 매출·반품·취소 기준 · 수금 제외 · 품목 없는 매출은 수기 매출로 표기":"확정 수금·반품 반영 · 결제일 미설정 건도 포함");
  return paper;
}

function sameRevision(previous,doc){
  return previous.stamp===doc.stamp&&(previous.note||"")===(doc.note||"").trim();
}

export function revisionBlock(previous,doc,reason){
  if(!previous)return "";
  if(sameRevision(previous.document,doc))return "최근 보관본과 같아 정정본을 추가할 수 없습니다.";
  return reason.trim()?"":"내부 정정 사유를 입력하세요.";
}

// Archived statements have display fields, not order-line IDs. Only compare
// unambiguous printed lines, never infer a match from position or price.
function changedSalesValues(old,doc){
  if(doc.kind!=="sales"||old.kind!=="sales"||!old.party||old.party!==doc.party||
      !Array.isArray(old.lines)||!Array.isArray(doc.lines))return "";
  function index(lines){
    const rows=new Map();
    for(const line of lines){
      const fields=[line.day,line.ref,line.label,line.item];
      if(!fields.every(v=>typeof v==="string"&&v.trim()))continue;
      const key=JSON.stringify(fields);
      rows.set(key,rows.has(key)?null:line);
    }
    return rows;
  }
  const current=index(doc.lines);
  let qty=0,price=0;
  for(const [key,before] of index(old.lines)){
    const after=current.get(key);
    if(!before||!after)continue;
    if(Number.isSafeInteger(before.qty)&&Number.isSafeInteger(after.qty)&&before.qty!==after.qty)qty++;
    if(Number.isSafeInteger(before.price)&&Number.isSafeInteger(after.price)&&before.price!==after.price)price++;
  }
  return (qty?" · 수량 변경 "+qty+"행":"")+(price?" · 단가 변경 "+price+"행":"");
}

function changedSalesLines(old,doc){
  if(doc.kind!=="sales"||!old.lines||!doc.lines)return "";
  const counts=lines=>{
    const result=new Map();
    for(const {label} of lines)result.set(label,(result.get(label)||0)+1);
    return result;
  };
  const before=counts(old.lines),after=counts(doc.lines);
  return ["매출","반품","매출 취소","반품 취소"].map(label=>{
    const delta=(after.get(label)||0)-(before.get(label)||0);
    return delta?" · "+label+" "+(delta>0?"+":"")+delta+"행":"";
  }).join("");
}

export function revisionSummary(previous,doc){
  if(!previous)return "";
  const old=previous.document;
  const note=(old.note||"")!==(doc.note||"").trim();
  const change=BigInt(doc.total)-BigInt(old.total);
  const delta=(label,value)=>value?label+" "+(value>0n?"+":"")+won(value):label+" 동일";
  let total=delta("합계",change);
  if(doc.kind==="sales"&&old.kind==="sales"&&old.tax!=null&&doc.tax!=null){
    const tax=BigInt(doc.tax)-BigInt(old.tax);
    if(change||tax)total+=" · "+delta("공급가액",change-tax)+" · "+delta("세액",tax);
  }else if(doc.kind==="notice"&&old.kind==="notice"){
    if(doc.late!=null&&old.late!=null){
      const late=BigInt(doc.late)-BigInt(old.late);
      if(late)total+=" · "+delta("기한 경과",late);
    }
    if(Array.isArray(doc.lines)&&Array.isArray(old.lines)){
      const rows=doc.lines.length-old.lines.length;
      if(rows)total+=" · 미수 전표 "+(rows>0?"+":"")+rows+"행";
    }
  }
  const detail=old.stamp===doc.stamp?(note?"표시 문구만 변경":"동일한 내용"):
    "내역 변경 · "+total+changedSalesLines(old,doc)+changedSalesValues(old,doc)+(note?" · 표시 문구 변경":"");
  return previous.revision+"차 대비 "+detail;
}

export function documents(db,view,api){
  const dialog=el("docsDialog"),form=el("docsFilter"),f=form.elements;
  const bar=el("docsBar"),picker=el("docsParty"),versions=el("docsVersion");
  const status=el("docsStatus"),out=el("docsBody"),zip=el("docsZip");
  const today=db.asOf.slice(0,10),write=db.permissions.includes("erp_finance_write");
  let result,query,busy=false,hasDraft=null;
  let selectedParty="";
  function mayLeave(){
    return !hasDraft?.()||confirm("저장하지 않은 문구와 사유를 지우고 계속할까요?");
  }
  dialog.oncancel=e=>{if(busy||!mayLeave())e.preventDefault();};
  function reset(){
    hasDraft=null;
    result=null;out.replaceChildren();bar.hidden=true;
    picker.replaceChildren();versions.replaceChildren();
    status.setAttribute("role","status");
    status.textContent=f.kind.value==="notice"?"오늘은 현재 미수금, 이전 날짜는 해당 날짜에 보관한 안내장만 조회합니다.":"기간과 거래처를 선택하고 조회하세요.";
  }
  async function run(task){
    if(busy)return;
    busy=true;
    const controls=dialog.querySelectorAll("button:enabled,select:enabled,input:enabled");
    controls.forEach(c=>c.disabled=true);
    try{await task();}
    catch(err){status.setAttribute("role","alert");status.textContent=err.message;status.scrollIntoView({block:"nearest"});}
    finally{controls.forEach(c=>c.disabled=false);busy=false;}
  }
  async function download(op,doc,revision,print=false){
    const win=print?window.open("about:blank","_blank"):null;
    if(print&&!win)throw Error("인쇄 창을 열 수 없습니다. PDF를 저장한 뒤 인쇄하세요.");
    if(win)win.opener=null;
    try{
      const data=op==="document_zip"?{...query,op,batch:result.batch}:
        {...query,op,party:doc.party,stamp:doc.stamp,revisionId:revision?.id};
      const res=await fetch("/api/erp",{method:"POST",redirect:"error",headers:{"Content-Type":"application/json","X-Workhub-ERP":"1"},
        body:JSON.stringify(data)});
      if(!res.ok)throw Error((await res.json()).error);
      const file=await res.blob();
      if(file.type!==(doc?"application/pdf":"application/zip"))throw Error("파일 형식을 확인하세요.");
      const url=URL.createObjectURL(file);
      if(print)win.location.replace(url);
      else{
        const a=document.createElement("a");
        a.href=url;
        a.download=(doc?doc.name+"_"+doc.code+"_":"거래처별_")+titles[query.kind]+"_"+query.to+
          (revision?"_"+revision.revision+"차":"")+(doc?".pdf":".zip");
        a.click();
      }
      setTimeout(()=>URL.revokeObjectURL(url),120000);
    }catch(error){win?.close();throw error;}
  }
  async function load(prefer=selectedParty,saved="",pendingReview=null,correction=null){
    const end=f.to.value;
    const filter={actor:db.actor,kind:f.kind.value,from:f.kind.value==="sales"?f.from.value:end,to:end,party:f.party.value};
    const fresh=await api({...filter,op:"document_list"});
    if(correction&&!fresh.documents.some(d=>d.party===prefer))
      throw Error("현재 원장에 대상 내역이 없어 보관하지 않았습니다. 입력 내용을 확인한 뒤 다시 조회하세요.");
    reset();
    query=filter;
    result=fresh;
    const choices=new Map();
    for(const doc of [...result.documents,...result.history.map(v=>v.document)]){
      if(!choices.has(doc.party))choices.set(doc.party,doc);
    }
    const pastNotice=filter.kind==="notice"&&end<today;
    if(!choices.size){
      status.textContent=pastNotice?
        end+" 기준으로 보관한 미수금 안내장이 없습니다. 현재 미수금은 오늘 날짜로 조회하세요.":
        "해당 조건의 내역이나 보관본이 없습니다.";
      return;
    }
    for(const doc of choices.values())picker.add(new Option(doc.name+" · "+doc.code,doc.party));
    if(choices.has(prefer))picker.value=prefer;
    bar.hidden=false;
    const count=result.documents.length;
    zip.hidden=!count||count>30;
    zip.textContent="현재 내역 "+count+"곳 일괄 ZIP";
    zip.title="조회 조건에 맞는 현재 내역 전체 · 개별 선택과 무관 · 보관본 제외";
    zip.setAttribute("aria-description",zip.title);
    const scope=!count?"현재 내역이 없어 보관본만 조회할 수 있습니다.":
      count>30?"일괄 ZIP은 최대 30곳까지 가능합니다. 조회 범위를 줄여 주세요.":
      "일괄 ZIP은 선택한 문서와 관계없이 조회된 현재 내역 전체를 거래처별 PDF로 저장합니다. 보관본 제외 · 외부 미발송";
    status.textContent=pastNotice?
      end+" 기준 미수금 안내장 · 보관본 "+result.history.length+"건 · 보관 당시 금액입니다. 현재 미수금은 오늘 날짜로 조회하세요.":
      "현재 문서 "+count+"건 · 보관본 "+result.history.length+"건　"+scope;
    if(prefer&&!choices.has(prefer)){
      // Repeating the same lookup must not open a different customer's document.
      selectedParty=prefer;
      const prompt=new Option("거래처를 다시 선택하세요","");
      prompt.disabled=true;
      picker.add(prompt,0);
      picker.value="";
      const summary=status.textContent;
      status.textContent="선택했던 거래처가 조회 결과에 없습니다. 거래처를 다시 선택하세요. "+summary;
      picker.onchange=()=>{
        if(!choices.has(picker.value))return;
        prompt.remove();
        status.textContent=summary;
        choose();
      };
      return;
    }
    choose(saved,pendingReview,correction);
  }
  function choose(saved="",pendingReview=null,correction=null){
    const pid=picker.value;
    selectedParty=pid;
    const doc=result.documents.find(d=>d.party===pid);
    const history=result.history.filter(h=>h.party_id===pid);
    versions.replaceChildren();
    if(doc)versions.add(new Option("현재 내역",""));
    for(const v of history)versions.add(new Option(v.revision+"차 · "+kst(v.created_at),v.id));
    if(saved&&history.some(h=>h.id===saved))versions.value=saved;
    picker.onchange=()=>{
      if(!mayLeave()){picker.value=pid;return;}
      choose();
    };
    display(doc,history,versions.value===saved?pendingReview:null,correction);
  }
  async function saveWithReceipt(data){
    try{return await api(data);}
    catch(error){
      // A connection can drop after commit. Confirm the exact request, never just a new count.
      if(!(error instanceof TypeError||error instanceof SyntaxError))throw error;
      const message="저장 응답을 받지 못했습니다. 보관본과 미리보기 이력을 조회한 뒤 다시 시도하세요.";
      let fresh;
      try{fresh=await api({...query,op:"document_list",party:data.party});}
      catch{throw Error(message);}
      const found=fresh.history.some(h=>h.party_id===data.party&&(
        data.op==="save_document"?h.id===data.request:
        h.id===data.revisionId&&h.previews?.some(p=>p.id===data.request&&p.channel===data.channel)));
      if(!found)throw Error(message);
    }
  }
  async function reloadConflict(message,read){
    // A rejected revision invalidates the cached picker as well as the
    // visible copy. Retry only the read, never the original write.
    bar.hidden=true;
    out.replaceChildren();
    status.textContent="최신 내역 확인 중";
    try{await read();}
    catch(error){
      const warning=add(out,"p",message+" 최신 내역을 불러오지 못했습니다.","baljuWarning");
      warning.setAttribute("role","alert");
      const retry=add(out,"button","최신 내역 다시 조회");
      retry.onclick=()=>run(read);
      retry.focus();
      throw error;
    }
  }
  async function reloadSaved(edit,message,read){
    try{await read();}
    catch(error){
      if(!edit.isConnected)throw error;
      hasDraft=null;
      out.querySelector(".docActions")?.remove();
      edit.replaceChildren();
      add(edit,"p",message+" 최신 목록을 불러오지 못했습니다. 다시 조회해 주세요.","baljuWarning").setAttribute("role","alert");
      const retry=add(edit,"button","저장 결과 다시 조회");
      retry.onclick=()=>run(read);
      retry.focus();
    }
  }
  function display(current,history,pendingReview=null,correction=null){
    out.replaceChildren();
    const selectedVersion=versions.value;
    versions.onchange=()=>{
      if(!mayLeave()){versions.value=selectedVersion;return;}
      display(current,history);
    };
    const revision=history.find(h=>h.id===selectedVersion),last=history[0];
    hasDraft=null;
    const doc=revision?.document||current;
    const paper=sheet(out,doc,revision);
    const actions=add(paper,"div","","docActions");
    const pdf=add(actions,"button","PDF 저장","primary");
    const print=add(actions,"button","인쇄용 PDF 열기");
    const scope=revision?"보관본 "+revision.revision+"차 기준":"현재 원장 기준 · 보관용 표시 문구는 포함되지 않습니다.";
    for(const button of [pdf,print]){
      button.title=scope;
      button.setAttribute("aria-description",scope);
    }
    pdf.onclick=()=>run(()=>download("document_pdf",doc,revision));
    print.onclick=()=>run(()=>download("document_pdf",doc,revision,true));
    const edit=add(out,"div","","docEdit");
    if(revision){
      add(edit,"h3","내부 보관 이력 · "+revision.revision+"차");
      add(edit,"small",kst(revision.created_at)+" · 담당자 #"+revision.actor);
      add(edit,"p","내부 보관 사유　"+revision.reason);
      const previous=history.find(h=>h.revision===revision.revision-1);
      if(previous)add(edit,"p",revisionSummary(previous,doc));
    }
    const base={...query,party:doc.party,version:last?.revision||0,stamp:doc.stamp};
    if(!revision&&write){
      add(edit,"h3",last?"정정본 보관":"최초본 보관");
      const note=input(edit,"거래처에 표시할 문구 (선택)",120);
      note.value=last?.document.note||"";
      const comparison=last?add(edit,"p"):null;
      const reason=last?input(edit,"내부 정정 사유 (필수)",160):null;
      hasDraft=()=>note.value!==(last?.document.note||"")||!!reason?.value;
      add(edit,"small","표시 문구는 저장한 보관본의 PDF와 발송 문안에만 들어갑니다.");
      const save=add(edit,"button",last?"정정본 보관":"최초본 보관","primary");
      if(last){
        comparison.setAttribute("role","status");
        reason.required=true;
        note.oninput=reason.oninput=()=>{
          const draft={...doc,note:note.value};
          const block=revisionBlock(last,draft,reason.value);
          comparison.textContent=[revisionSummary(last,draft),block].filter(Boolean).join(" · ");
          save.disabled=!!block;
        };
        note.oninput();
        add(edit,"button","최근 보관본 확인").onclick=()=>{
          if(!mayLeave())return;
          versions.value=last.id;
          display(current,history);
          versions.focus();
        };
      }
      if(correction){
        const latest=note.value;
        if(correction.note!==correction.original)note.value=correction.note;
        if(reason)reason.value=correction.reason;
        note.oninput?.();
        const alert=add(edit,"p","원장이나 보관본이 변경되어 이번 요청은 저장하지 않았습니다. 최신 내역과 입력 내용을 확인하세요.","baljuWarning");
        if(latest!==correction.original)alert.textContent+=" 최근 보관 문구 · "+(latest||"없음");
        alert.setAttribute("role","alert");
        alert.tabIndex=-1;
        alert.focus();
      }
      save.onclick=()=>run(async()=>{
        const request=requestId();
        const draft={note:note.value,reason:reason?.value||""};
        try{await saveWithReceipt({...base,op:"save_document",request,...draft});}
        catch(error){
          if(error.message!=="원장이나 보관본이 변경되었습니다. 다시 조회하세요.")throw error;
          return reloadConflict("원장이나 보관본이 변경되어 저장하지 않았습니다.",
            ()=>load(doc.party,"",null,{...draft,original:last?.document.note||""}));
        }
        await reloadSaved(edit,"보관이 완료되었습니다.",()=>load(doc.party,request));
      });
    }
    const recent=revision&&revision===last&&current?.stamp===doc.stamp;
    if(revision&&!recent)add(edit,"p",revision!==last?
      "과거 보관본입니다. 최신 "+last.revision+"차를 확인하세요.":
      current?"최신 보관본과 현재 내역이 다릅니다. 현재 내역에서 정정본을 보관하세요.":
      doc.kind==="notice"&&doc.end<today?"이전 기준일의 안내장은 보관본만 조회할 수 있습니다.":
      "현재 내역이 없어 발송 미리보기를 기록할 수 없습니다.","baljuWarning");
    if(revision&&revision!==last){
      add(edit,"button","최근 보관본 확인").onclick=()=>{
        if(!mayLeave())return;
        versions.value=last.id;
        display(current,history);
        versions.focus();
      };
    }
    if(revision&&current){
      if(current.stamp!==doc.stamp){
        // The live ledger has no saved customer-facing note to compare.
        add(edit,"p","현재 원장 · "+revisionSummary(revision,{...current,note:doc.note}));
      }
      add(edit,"button","현재 내역 확인").onclick=()=>{
        if(!mayLeave())return;
        versions.value="";
        display(current,history);
        versions.focus();
      };
    }
    const stale=revision&&!recent;
    add(edit,"h3",stale?"과거 미리보기 이력 · 미발송":"발송 미리보기 · 미발송");
    const channel=add(edit,"select");
    channel.setAttribute("aria-label","발송 채널");
    channel.add(new Option("이메일","email"));channel.add(new Option("카카오톡","kakao"));
    const copy=add(edit,"div","","docCopy"),events=add(edit,"div");
    const reviewReasons=new Map(pendingReview);
    if(revision&&write)hasDraft=()=>Array.from(reviewReasons.values()).some(Boolean);
    // A stale revision cannot accept another preview. Keep unsaved reasons
    // with the original revision only, outside the customer-facing document.
    if(stale&&write&&hasDraft()){
      const pending=add(edit,"div","","baljuWarning");
      pending.dataset.internalNote="";
      add(pending,"strong","미저장 재발송 검토 사유 · "+revision.revision+"차");
      for(const [key,value] of reviewReasons){
        if(value)add(pending,"p",(key==="email"?"이메일":"카카오톡")+" · "+value);
      }
      add(pending,"small","필요한 문구를 복사하세요. 다른 보관본으로 자동 이전되지 않습니다.");
      const discard=add(pending,"button","미저장 사유 지우기");
      discard.type="button";
      discard.onclick=()=>{
        reviewReasons.clear();
        pending.remove();
        channel.focus();
      };
    }
    channel.onchange=()=>{
      events.replaceChildren();
      copy.hidden=!!stale;
      copy.textContent=stale?"":message(doc,channel.value);
      const log=(revision?.previews||[]).filter(e=>e.channel===channel.value);
      if(write&&doc.kind==="sales"&&channel.value==="email"&&(!revision||recent)){
        emailReview(events,doc,api,db.actor);
      }
      if(recent&&write){
        const reason=log.length?input(events,"재발송 검토 사유 (필수)",160):null;
        const record=add(events,"button",log.length?"재발송 미리보기 기록":"발송 미리보기 기록");
        if(reason){
          const key=channel.value;
          reason.required=true;
          reason.value=reviewReasons.get(key)||"";
          reason.oninput=()=>{
            reviewReasons.set(key,reason.value);
            record.disabled=!reason.value.trim();
          };
          reason.oninput();
        }
        record.onclick=()=>run(async()=>{
          const selected=channel.value;
          let conflict="";
          try{
            await saveWithReceipt({...base,op:"save_preview",request:requestId(),revisionId:revision.id,channel:selected,
              count:log.length,reason:reason?.value.trim()||""});
          }catch(error){
            if(error.message==="미리보기 이력이 변경되었습니다. 다시 조회하세요.")
              conflict="다른 미리보기 기록이 먼저 추가되어";
            else if(error.message==="원장이나 보관본이 변경되었습니다. 다시 조회하세요.")
              conflict="원장이나 보관본이 변경되어";
            else throw error;
          }
          if(!conflict)reviewReasons.delete(selected);
          const read=async()=>{
            await load(doc.party,revision.id,reviewReasons);
            const next=out.querySelector('[aria-label="발송 채널"]');
            if(next&&versions.value===revision.id){next.value=selected;next.onchange();}
            return next;
          };
          if(!conflict)return reloadSaved(edit,"미리보기가 기록되었습니다. 실제 발송은 없습니다.",read);
          const message=conflict+" 이번 요청은 기록하지 않았습니다.";
          return reloadConflict(message,async()=>{
            const next=await read();
            if(!next||versions.value!==revision.id)return;
            const warning=add(next.parentElement,"p",message+" 최신 이력을 확인하세요.","baljuWarning");
            warning.setAttribute("role","alert");
            warning.tabIndex=-1;
            warning.focus();
            next.addEventListener("change",()=>warning.remove(),{once:true});
          });
        });
      }
      add(events,"small",revision?"선택 채널 미리보기 "+log.length+"회 · 실제 발송 없음":"보관 후 미리보기 이력을 기록할 수 있습니다.");
      for(const event of log)add(events,"p",kst(event.at)+" · #"+event.actor+" · "+event.reason);
    };
    channel.onchange();
  }
  f.party.replaceChildren(new Option("전체 거래처",""));
  for(const p of db.parties)f.party.add(new Option(p.name+" · "+p.code,p.id));
  f.party.value=view.scope||"";
  f.from.max=f.to.max=today;
  f.to.value=view.to||today;
  f.from.value=view.from||f.to.value.slice(0,8)+"01";
  let activeKind=f.kind.value="sales";
  const ends={sales:f.to.value,notice:today};
  function mode(){
    if(!mayLeave()){f.kind.value=activeKind;return;}
    if(activeKind!==f.kind.value){
      selectedParty="";
      ends[activeKind]=f.to.value;
      activeKind=f.kind.value;
      f.to.value=ends[activeKind];
    }
    const notice=activeKind==="notice";
    el("docsFrom").hidden=f.from.disabled=notice;
    el("docsEnd").textContent=notice?"기준일":"종료일";
    reset();
  }
  f.kind.onchange=mode;
  form.oninput=e=>{
    if(e.target===f.kind)return;
    if(!mayLeave()){
      e.target.value=query[e.target.name];
      return;
    }
    selectedParty="";
    reset();
  };
  form.onsubmit=e=>{e.preventDefault();if(mayLeave())run(()=>load());};

  zip.onclick=()=>run(()=>download("document_zip"));
  el("docsClose").onclick=()=>{if(mayLeave())dialog.close();};
  dialog.onclose=()=>{
    reset();f.party.replaceChildren();status.textContent="";
    f.kind.onchange=form.oninput=form.onsubmit=picker.onchange=versions.onchange=zip.onclick=dialog.oncancel=dialog.onclose=null;
  };
  mode();dialog.showModal();
  if(form.checkValidity())run(()=>load());
}
