const fmt=n=>n.toLocaleString("ko-KR");
const el=id=>document.getElementById(id);
export function dueDate(date,term){
  if(!term||term.rule==="none")return "";
  const d=new Date(date+"T00:00:00Z");
  if(term.rule==="days")d.setUTCDate(d.getUTCDate()+term.value);
  else{
    d.setUTCMonth(d.getUTCMonth()+2,0);
    d.setUTCDate(Math.min(d.getUTCDate(),term.value));
  }
  return d.toISOString().slice(0,10);
}

export function reminders(trades,terms,today){
  const rules=new Map(terms.map(t=>[t.party_id+t.side,t]));
  return trades.map(e=>{
    const due=dueDate(e.trade_date,rules.get(e.party_id+e.kind));
    const gap=due?(Date.parse(due)-Date.parse(today))/86400000:null;
    const state=gap===null?"unset":gap<0?"late":gap===0?"today":gap<=7?"soon":"later";
    const note=gap===null?"미설정":gap===0?"오늘":gap<0?(-gap)+"일 경과":gap+"일 남음";
    return {...e,due,state,note};
  });
}

export function distribute(trades,amount){
  let left=BigInt(amount);
  return trades.map(e=>{
    const take=left<e.free?left:e.free;
    left-=take;
    return Number(take);
  });
}

export function splitReceipt(row,trades,submit,balance){
  const dialog=el("splitDialog"),list=el("splitRows"),save=el("splitSave");
  const amounts=[];
  el("splitTitle").textContent="일괄 수금 · "+row.name+"　"+fmt(row.amount)+"원";
  el("splitInfo").textContent=row.date+" · "+row.ref+"　원전표 2~50건에 입금액을 나눠 입력하세요.";
  list.replaceChildren();
  for(const e of trades){
    const label=document.createElement("label");
    const title=document.createElement("span");
    title.textContent=e.trade_date+" · "+e.reference;
    const free=document.createElement("strong");
    free.textContent="가능 "+fmt(e.free)+"원";
    const input=document.createElement("input");
    input.inputMode="numeric";input.maxLength=12;input.placeholder="0";
    input.setAttribute("aria-label",e.reference+" 배정액");
    input.oninput=update;
    label.append(title,free,input);list.append(label);
    amounts.push(input);
  }
  function update(){
    const parts=[];
    let sum=0n,invalid=false;
    amounts.forEach((input,i)=>{
      const value=input.value.trim()||"0";
      const valid=/^\d{1,12}$/.test(value)&&BigInt(value)<=trades[i].free;
      input.setAttribute("aria-invalid",String(!valid));
      if(!valid){invalid=true;return;}
      if(Number(value)>0){
        parts.push({target:trades[i].id,amount:Number(value)});
        sum+=BigInt(value);
      }
    });
    const diff=BigInt(row.amount)-sum;
    save.disabled=invalid||diff!==0n||parts.length<2||parts.length>50;
    const text=el("splitStatus");
    text.className=save.disabled?"baljuWarning":"priceNote";
    text.textContent=invalid?"배정 가능액 이내의 정수로 입력하세요.":parts.length+"건 배정　"+fmt(sum)+"원　차이 "+fmt(diff)+"원";
    if(!save.disabled&&balance!=null)
      text.textContent+=" · 장부 잔액 "+fmt(BigInt(balance))+"원 → 확정 후 예상 "+fmt(BigInt(balance)+sum)+"원";
    return parts;
  }
  el("splitAuto").onclick=()=>{
    const values=distribute(trades,row.amount);
    amounts.forEach((a,i)=>a.value=values[i]||"");
    update();
  };
  save.onclick=()=>{
    const parts=update();
    if(save.disabled)return;
    dialog.close();
    submit(parts);
  };
  el("splitClose").onclick=()=>dialog.close();
  dialog.onclose=()=>{
    list.replaceChildren();el("splitTitle").textContent=el("splitInfo").textContent=el("splitStatus").textContent="";
    save.onclick=el("splitAuto").onclick=null;
  };
  update();dialog.showModal();
}

export function paymentTerms(db,party,api,refresh){
  const dialog=el("termsDialog"),form=el("termsForm"),f=form.elements;
  const save=el("termsSave"),close=el("termsClose"),error=el("termsError");
  let revision;
  f.party.replaceChildren(new Option("선택",""));
  for(const p of db.parties)f.party.add(new Option(p.name+" · "+p.code,p.id));
  f.party.value=party||"";f.side.value="sale";
  function describe(){
    const days=f.rule.value==="days",none=f.rule.value==="none";
    el("termDays").hidden=f.days.disabled=none;
    el("termDays").firstElementChild.textContent=days?"경과 일수":"다음 달 일자";
    f.days.min=days?0:1;f.days.max=days?365:31;
    el("termsNote").textContent=none?"결제일 알림에서 제외됩니다.":days?
      "거래일 당일은 0일입니다. 최대 365일까지 입력하세요.":"해당 날짜가 없는 달은 말일로 계산합니다. 매월 말일은 31을 입력하세요.";
  }
  function load(){
    const side=db.parties.find(p=>p.id===f.party.value)?.trade_side;
    f.side.disabled=!!side;
    if(side)f.side.value=side;
    const current=db.finance.terms.find(t=>t.party_id===f.party.value&&t.side===f.side.value);
    revision=current?.revision||0;
    f.rule.value=current?.rule||"none";
    f.days.value=current?.value??0;
    error.textContent="";
    describe();
  }
  f.party.onchange=f.side.onchange=load;
  f.rule.onchange=()=>{f.days.value=f.rule.value==="days"?30:1;describe();};
  close.onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(save.disabled)e.preventDefault();};
  form.onsubmit=async event=>{
    event.preventDefault();
    if(save.disabled)return;
    const id=crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
    const payload={op:"payment_terms",request:id,actor:db.actor,party:f.party.value,side:f.side.value,
      revision,rule:f.rule.value,value:f.days.disabled?0:Number(f.days.value)};
    const controls=Array.from(form.querySelectorAll(":enabled"));
    controls.forEach(c=>c.disabled=true);
    try{
      await api(payload);
      dialog.close();
      await refresh("결제일 저장 완료");
    }catch(err){error.textContent=err.message;}
    finally{controls.forEach(c=>c.disabled=false);}
  };
  dialog.onclose=()=>{
    f.party.replaceChildren();form.onsubmit=f.party.onchange=f.side.onchange=f.rule.onchange=dialog.onclose=null;
  };
  load();dialog.showModal();
}
