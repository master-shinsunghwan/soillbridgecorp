'use strict';
// Staff-only snapshots. Neither product data nor customer-facing offer payloads include these notes.
const sharedStock=(()=>{
  const date=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const age=r=>Date.now()/1000-r.checked>=7*86400?' · 7일 경과':'';
  const day=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
  const stamp=r=>r.author+' · '+(r.dateOnly?day:date).format(r.checked*1000)+age(r);
  const amount=r=>r.qty==null?(r.label||'수량 미확인'):r.qty.toLocaleString('ko-KR')+'개';
  const warning=r=>r.qty===0||['품절','단종','납품 불가'].includes(r.label);
  function part(tag,cls,text){
    const e=document.createElement(tag);
    e.className=cls;
    if(text!==undefined)e.textContent=text;
    return e;
  }
  async function read(query='',data){
    const ctrl=new AbortController();
    const timer=setTimeout(()=>ctrl.abort(),12000);
    try{
      const response=await fetch('/api/mobile/stock'+query,{
        signal:ctrl.signal,cache:'no-store',
        ...(data?{method:'POST',headers:{'Content-Type':'application/json','X-Workhub-Mobile':'1'},body:JSON.stringify(data)}:{})
      });
      if(response.status===401)throw Error('다시 로그인해 주세요.');
      const result=await response.json();
      if(!response.ok||!Array.isArray(result.records))throw Error(result.error||'재고를 불러올 수 없습니다.');
      return result.records;
    }finally{clearTimeout(timer)}
  }
  // Recheck the current screen after each request so a late reply cannot change another product.
  function watch(query,paint,fail){
    let seq=0,active=null;
    async function update(force=false){
      const key=document.hidden?null:query();
      if(key===null){seq++;active=null;return}
      if(!force&&key===active)return;
      const token=++seq;
      active=key;
      try{
        const rows=await read(key);
        if(token===seq&&key===query())paint(rows);
      }catch(err){
        if(token===seq&&key===query())fail(err);
      }finally{if(token===seq)active=null}
    }
    setInterval(()=>update(),10000);
    document.addEventListener('visibilitychange',()=>update());
    window.addEventListener('online',()=>update());
    return update;
  }

  // Both the mobile shell and desktop use this same form and history.
  function panel({get,find,lookup,saved,ask}){
    const dialog=part('dialog','stock-panel');
    dialog.id='stock-dialog';
    dialog.setAttribute('aria-labelledby','stock-title');
    dialog.innerHTML='<header><h2 id="stock-title">재고 공유</h2><button type="button" class="st-close">닫기</button></header>'+
      '<div class="st-content">'+
        '<div class="st-picker"><label for="stock-find">상품을 찾아 재고 기록</label>'+
        '<input type="search" id="stock-find" placeholder="상품명, 모델명, 코드 또는 매입처" autocomplete="off">'+
        '<div class="st-matches"></div></div>'+
        '<div class="st-selected"><button type="button" class="st-back">‹ 전체 이력</button>'+
          '<h3></h3><div class="st-meta"></div>'+
          '<form id="stock-form">'+
            '<div class="st-fields"><label>확인 수량 (개)<input id="stock-qty" type="number" min="0" max="99999999" step="1" inputmode="numeric" required placeholder="0 이상"></label>'+
            '<label>메모 <small>선택</small><input id="stock-note" type="text" maxlength="300" placeholder="색상, 입고 예정일 등"></label></div>'+
            '<p>기록하면 내 이름과 현재 시각이 직원에게 공유됩니다. 판매 상태는 유지됩니다.</p>'+
            '<div class="st-actions"><button type="button" class="st-ask">매입처에 재고 문의</button><button type="submit" class="st-save">기록 및 공유</button></div>'+
          '</form></div>'+
        '<div class="st-message" role="status"></div>'+
        '<div class="st-line"><strong></strong><button type="button" class="st-sync">새로고침</button></div>'+
        '<select class="st-vendor" aria-label="매입처별 재고 이력" hidden></select>'+
        '<div class="st-state" role="status"></div><div class="st-history"></div>'+
        '<button type="button" class="st-more" hidden>더 보기</button>'+
      '</div>';
    document.body.append(dialog);
    const at=s=>dialog.querySelector(s);
    const search=at('#stock-find'),matches=at('.st-matches'),list=at('.st-history');
    const form=at('form'),qty=at('#stock-qty'),note=at('#stock-note');
    const state=at('.st-state'),msg=at('.st-message');
    const vendor=at('.st-vendor'),more=at('.st-more');
    let selected,version=0,lastId=null,writing=false,history=[],limit=50;
    function supplier(r){
      const i=lookup(r.code);
      return r.supplier||(i===undefined?'':get(i).supplier)||'매입처 미확인';
    }
    function rowButton(i){
      const p=get(i),button=part('button','st-row');
      button.type='button';
      const labels=part('span','st-labels');
      labels.append(part('strong','',p.name),part('small','',[p.supplier,p.model,p.code].filter(Boolean).join(' · ')));
      button.append(labels);
      button.onclick=()=>open(i);
      return button;
    }
    function paint(rows){
      const latest=rows.map(r=>r.id+age(r)).join(',');
      const retry=state.classList.contains('st-error');
      state.classList.remove('st-error');
      if(latest===lastId&&!retry)return;
      if(latest!==lastId&&lastId!==null&&selected!==undefined&&(qty.value||note.value)){
        msg.textContent='새 확인 기록이 있습니다. 입력한 내용은 그대로 두었습니다.';
      }
      lastId=latest;
      history=rows;
      if(selected===undefined){
        const prev=vendor.value;
        const names=[...new Set(rows.map(supplier))].sort((a,b)=>a.localeCompare(b,'ko'));
        vendor.replaceChildren(new Option('전체 매입처',''),...names.map(s=>new Option(s,s)));
        if(names.includes(prev))vendor.value=prev;
        vendor.hidden=!names.length;
      }
      render();
    }
    vendor.onchange=()=>{limit=50;render()};
    more.onclick=()=>{limit+=50;render()};
    function render(){
      const rows=selected!==undefined||!vendor.value?history:history.filter(r=>supplier(r)===vendor.value);
      state.textContent=rows.length+'건 · 10초마다 자동 갱신 · 기록 당시 수량과 안내입니다.';
      more.hidden=rows.length<=limit;
      more.textContent=Math.min(50,rows.length-limit)+'건 더 보기';
      const entries=rows.slice(0,limit).map((r,n)=>{
        const i=lookup(r.code);
        const item=selected===undefined&&i!==undefined?rowButton(i):part('div','st-row');
        if(selected===undefined&&i===undefined){
          item.append(part('strong','',r.product||r.code),part('small','',[r.supplier,r.model,r.code,'이전 상품'].filter(Boolean).join(' · ')));
        }
        const line=part('span','st-reading');
        const count=part('b',warning(r)?'st-zero':'',amount(r));
        if(!n&&selected!==undefined)count.prepend(part('span','st-new','최근 확인'));
        line.append(count,part('small','',stamp(r)));
        item.append(line);
        if(r.note)item.append(part('span','st-memo',r.note));
        return item;
      });
      if(!entries.length)entries.push(part('p','st-empty','아직 재고 확인 기록이 없습니다.'));
      list.replaceChildren(...entries);
    }
    const refresh=watch(()=>!dialog.open||writing?null:
      selected===undefined?'?history=1':'?history=1&code='+encodeURIComponent(get(selected).code),paint,err=>{
      state.textContent=err.message+' · 갱신 실패, 다시 시도해 주세요.';
      state.classList.add('st-error');
    });
    function open(i){
      if(writing)return;
      version++;
      selected=i;
      lastId=null;
      limit=50;
      history=[];
      if(!dialog.open)vendor.value='';
      vendor.hidden=more.hidden=true;
      form.reset();
      search.value='';
      matches.replaceChildren();
      list.replaceChildren();
      msg.textContent='';
      state.classList.remove('st-error');
      state.textContent='확인 기록을 불러오는 중…';
      at('.st-picker').hidden=i!==undefined;
      at('.st-selected').hidden=i===undefined;
      at('.st-line strong').textContent=i===undefined?'전체 확인 이력':'상품 확인 이력';
      if(i!==undefined){
        const p=get(i);
        at('h3').textContent=p.name;
        at('.st-meta').textContent=[p.supplier,p.model,p.code].filter(Boolean).join(' · ');
      }
      if(!dialog.open)dialog.showModal();
      at('.st-content').scrollTop=0;
      if(matchMedia('(pointer:fine)').matches)(i===undefined?search:qty).focus({preventScroll:true});
      else at('.st-close').focus({preventScroll:true});
      refresh(true);
    }
    search.oninput=()=>{
      const text=search.value.trim();
      matches.replaceChildren();
      if(!text)return;
      const result=find(text);
      matches.append(...result.slice(0,12).map(rowButton));
      if(!result.length)matches.append(part('p','st-empty','검색 결과가 없습니다.'));
      else if(result.length>12)matches.append(part('small','',result.length+'종 중 12종 표시 · 검색어를 더 입력해 주세요.'));
    };
    at('.st-close').onclick=()=>dialog.close();
    at('.st-sync').onclick=()=>refresh(true);
    at('.st-back').onclick=()=>open();
    at('.st-ask').onclick=()=>{dialog.close();ask(selected)};
    dialog.oncancel=e=>{if(writing)e.preventDefault()};
    form.onsubmit=async e=>{
      e.preventDefault();
      if(writing||selected===undefined||!form.reportValidity())return;
      const v=version;
      const data={code:get(selected).code,qty:qty.valueAsNumber,note:note.value.trim()};
      writing=true;
      refresh(); // Invalidate an in-flight history read before appending.
      for(const b of dialog.querySelectorAll('button,input'))b.disabled=true;
      msg.textContent='기록 중…';
      try{
        const rows=await read('',data);
        if(v!==version)return;
        form.reset();
        paint(rows);
        msg.textContent=amount(data)+'를 직원에게 공유했습니다.';
        saved();
      }catch(err){
        msg.textContent=err.message+' · 이력을 확인한 뒤 다시 시도해 주세요.';
      }finally{
        writing=false;
        for(const b of dialog.querySelectorAll('button,input'))b.disabled=false;
      }
    };
    return {open};
  }
  return {panel,watch,stamp,age,amount,warning};
})();
