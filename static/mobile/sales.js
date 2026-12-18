'use strict';
// The parent owns the sheets so they remain usable above the search frame's dialogs.
const mobileSales=(()=>{
  let panel,body,actions,status,version=0;
  const money=n=>Number.isFinite(n)?n.toLocaleString('ko-KR')+'원':'확인 필요';
  const when=t=>new Date(t*1000).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
  const conditions=r=>[r.vat==='면세'?'면세':r.vat?'부가세 '+r.vat:'부가세 확인 필요',
    r.delivery==='제외'?'배송비 제외':r.delivery+'배송 포함'].join(' · ');
  function box(cls,...children){
    const d=node('div');d.className=cls;d.append(...children);return d;
  }
  function image(src){
    const img=node('img');
    img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';
    img.onerror=()=>img.replaceWith(box('no-picture','사진 없음'));
    if(src)img.src=src;
    else return box('no-picture','사진 없음');
    return img;
  }
  function report(text){
    status.hidden=!text;status.textContent=text;
  }
  function button(text,action,cls=''){
    const b=node('button',text);b.type='button';b.className=cls;
    b.onclick=async()=>{
      const v=version;
      b.disabled=true;
      try{await action(b)}
      catch(e){if(v===version&&e.name!=='AbortError')report(e.message||'다시 시도해 주세요.')}
      finally{b.disabled=false}
    };
    return b;
  }
  function show(title){
    el('sales-title').textContent=title;
    report('');
    body.replaceChildren();
    actions.replaceChildren();
    if(!panel.open)panel.showModal();
    body.scrollTop=0;
    return ++version;
  }
  function close(){version++;panel.close()}
  function jump(i){close();go('products',i===undefined?{}:{index:i})}
  function card(i,detail,action){
    const p=catalog.product(i);
    const b=button('',action||(()=>jump(i)),'product-line');
    b.append(image(p.photo),box('line-text',node('strong',p.name),node('small',detail||p.model||p.code)));
    return b;
  }
  function init(){
    panel=el('sales-panel');body=el('sales-body');actions=el('sales-actions');status=el('sales-status');
    el('exit-panel').onclick=close;
    panel.oncancel=()=>version++;
    refresh();
  }
  async function refresh(){
    try{
      const {records}=await api('stock');
      const seen=new Set(),list=el('checks');
      list.replaceChildren();
      for(const row of records){
        const i=catalog.index(row.code);
        if(i===undefined||seen.has(i))continue;
        seen.add(i);
        const b=card(i,when(row.checked)+' · '+row.author,()=>open('stock',[i]));
        b.append(node('b',row.qty.toLocaleString()+'개'));
        list.append(b);
        if(seen.size===2)break;
      }
      el('activity').hidden=!seen.size;
    }catch{el('activity').hidden=true}
  }
  function library(stars){
    const data=catalog.cards(stars);
    const list=!stars&&data.title!=='최근 본 상품'?[]:data.items;
    show((stars?'즐겨찾기':'최근 본 상품')+' · '+list.length);
    if(!list.length)body.append(node('p',stars?'상품 상세에서 ☆ 즐겨찾기를 눌러 주세요.':'최근 본 상품이 없습니다.'));
    for(const {index:i} of list){
      const row=box('library-line',card(i,money(catalog.quote(i).amount)+' · 배송비 제외'));
      if(stars)row.append(button('★',async()=>{
        await catalog.favorite(i);if(panel.open)library(true);
      },'unstar'));
      row.lastChild.setAttribute('aria-label',stars?catalog.product(i).name+' 즐겨찾기 해제':catalog.product(i).name);
      body.append(row);
    }
    if(!stars&&list.length)actions.append(button('기록 지우기',async()=>{
      if(!confirm('내 계정의 최근 조회 기록을 모두 지울까요?'))return;
      await catalog.clearRecent();library(false);
    }));
    actions.append(button('상품 검색',()=>jump(),'primary'));
  }
  function compare(){
    const ids=catalog.compared();
    show('상품 비교 · '+ids.length+'/4');
    if(ids.length){
      const rail=box('compare-rail'),table=node('table');
      const rows=ids.map(i=>({...catalog.product(i),...catalog.quote(i),i}));
      const addRow=(label,value)=>{
        const tr=node('tr'),th=node('th',label);
        th.scope='row';tr.append(th);
        for(const row of rows){
          const td=node('td');td.append(value(row)||'미등록');tr.append(td);
        }
        table.append(tr);
      };
      addRow('상품',p=>{
        const b=button('',()=>jump(p.i),'compare-photo');
        b.append(image(p.photo),node('strong',p.name));
        return box('compare-name',b,button('비교 빼기',()=>{catalog.toggleCompare(p.i);compare()}));
      });
      addRow('A단가',p=>box('quote-cell',node('b',money(p.amount)),node('small',conditions(p))));
      addRow('구성',p=>p.composition);
      addRow('모델',p=>p.model);
      addRow('개별 운임',p=>p.individual);
      addRow('카톤 운임',p=>p.carton);
      addRow('카톤 입수',p=>p.qty);
      addRow('매입처',p=>p.supplier);
      addRow('판매 상태',p=>p.status);
      addRow('재고',p=>button('이력 보기',()=>open('stock',[p.i])));
      rail.append(table);
      if(ids.length>2)body.append(node('small','표를 좌우로 밀어 모든 상품을 비교하세요.'));
      body.append(rail);
      actions.append(button('제안함에 담기',()=>{ids.forEach(catalog.add);close();go('draft')}),
                     button('카톡 공유',()=>open('share',ids),'kakao'));
    }else{
      body.append(node('p','상품 상세에서 ‘비교 담기’를 누르거나 아래 목록에서 최대 4개를 선택하세요.'));
    }
    if(ids.length<4){
      const candidates=[...new Set([...catalog.basket(),...catalog.cards(true).items.map(x=>x.index),
        ...catalog.cards().items.map(x=>x.index),...catalog.results()])].filter(i=>!ids.includes(i));
      body.prepend(button('＋ 검색해서 추가',()=>jump(),'wide'));
      for(const i of candidates.slice(0,12)){
        const choose=card(i,money(catalog.quote(i).amount)+' · 배송비 제외',()=>{catalog.toggleCompare(i);compare()});
        choose.append(node('b','＋ 담기'));body.append(choose);
      }
    }
  }
  async function stock(i){
    const selected=i!==undefined;
    const v=show(selected?'재고 확인 이력':'전체 재고 확인 이력');
    if(selected){
      const p=catalog.product(i);
      body.append(card(i,p.supplier+' · '+(p.model||p.code)));
      const form=node('form'),qty=node('input'),note=node('input'),save=node('button','기록');
      qty.type='number';qty.inputMode='numeric';qty.min='0';qty.max='99999999';qty.required=true;
      qty.placeholder='확인 수량 (개)';qty.setAttribute('aria-label','확인 수량');
      note.placeholder='색상, 입고 예정일 등 메모 (선택)';note.maxLength=300;note.setAttribute('aria-label','재고 메모');
      save.className='primary';
      form.id='stock-form';
      form.append(node('strong','새 재고 확인'),box('stock-fields',qty,save),note,
        node('small','현재 시각과 내 이름으로 직원들에게 공유됩니다. 상품 판매 상태는 유지됩니다.'));
      form.onsubmit=async e=>{
        e.preventDefault();
        if(save.disabled)return;
        save.disabled=true;
        try{
          await api('stock',{code:p.code,qty:qty.valueAsNumber,note:note.value});
          refresh();
          if(v===version){await stock(i);report('확인 수량을 기록했습니다.')}
        }catch(err){if(v===version)report(err.message)}
        finally{save.disabled=false}
      };
      body.append(form);
      actions.append(button('매입처에 재고 문의',()=>{close();go('products',{index:i});catalog.ask([i],'재고')},'primary'));
    }else actions.append(button('상품 검색 후 기록',()=>jump(),'primary'));
    const history=box('stock-list','불러오는 중…');
    body.append(history);
    const {records}=await api('stock'+(selected?'?code='+encodeURIComponent(catalog.product(i).code):''));
    if(v!==version)return;
    history.replaceChildren(node('small','최근 확인 순 · 최대 50건 · 실시간 재고와 다를 수 있습니다.'));
    if(!records.length)history.append(node('p','아직 기록된 재고가 없습니다.'));
    for(const r of records){
      const idx=catalog.index(r.code);
      const summary=when(r.checked)+' · '+r.author;
      const item=selected||idx===undefined?box('stock-entry',node('small',idx===undefined?r.code+' · '+summary:summary)):card(idx,summary,()=>open('stock',[idx]));
      const count=node('b',r.qty.toLocaleString()+'개');
      if(Date.now()/1000-r.checked>=7*86400)count.append(node('small','7일 경과'));
      item.append(count);
      history.append(box('stock-record',item,...(r.note?[node('p',r.note)]:[])));
    }
  }
  async function copy(text){
    try{await navigator.clipboard.writeText(text);report('복사했습니다. 카카오톡 대화방에 붙여 넣으세요.')}
    catch{prompt('아래 내용을 길게 눌러 복사해 주세요.',text)}
  }
  async function shareText(text){
    if(navigator.share){
      try{await navigator.share({text});return}
      catch(e){if(e.name==='AbortError')return}
    }
    await copy(text);
  }
  function download(file){
    const link=node('a');
    link.href=URL.createObjectURL(file);link.download=file.name;
    body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    report('다운로드 폴더를 확인하세요. 아이폰은 사진을 길게 눌러 저장할 수도 있습니다.');
  }
  async function getFile(src,name){
    const res=await fetch(src,{referrerPolicy:'no-referrer'});
    if(!res.ok)throw Error('사진을 불러올 수 없습니다.');
    const blob=await res.blob();
    const ext={'image/jpeg':'jpg','image/png':'png','image/gif':'gif','image/webp':'webp'}[blob.type.split(';')[0]];
    if(!ext||!blob.size)throw Error('이미지 형식을 확인해 주세요.');
    return new File([blob],name+'.'+ext,{type:blob.type});
  }
  function readyFiles(files){
    if(!navigator.share||!navigator.canShare?.({files})){
      report('이 기기는 사진 공유를 지원하지 않습니다. 사진을 저장한 뒤 카카오톡에 첨부해 주세요.');
      return;
    }
    actions.replaceChildren(button('사진 '+files.length+'장 공유하기',async()=>{
      try{await navigator.share({files})}
      catch(e){if(e.name!=='AbortError')report('사진을 저장한 뒤 카카오톡에 첨부해 주세요.')}
    },'kakao'));
    report('준비 완료 · 공유하기를 누른 뒤 카카오톡을 선택하세요.');
  }
  function photos(ids){
    const v=show('사진 저장 · 공유');
    const files=new Map();
    let revision=0;
    const chosen=()=>{
      const current=++revision;
      const selected=[...files.values()].filter(r=>r.box.checked);
      actions.replaceChildren(button('선택 사진 준비 · '+selected.length,async()=>{
        if(!selected.length){report('사진을 먼저 선택하세요.');return}
        if(selected.length>10){report('한 번에 10장까지 준비할 수 있습니다.');return}
        let size=0;
        const list=[];
        for(const r of selected){
          report('사진 준비 중 '+(list.length+1)+' / '+selected.length);
          const file=await getFile(r.src,r.name);
          if(v!==version||current!==revision||!r.box.checked)return;
          size+=file.size;
          if(size>32*1024*1024){report('사진 용량이 큽니다. 선택 수를 줄여 주세요.');return}
          list.push(file);
        }
        if([...files.values()].filter(r=>r.box.checked).length===selected.length)readyFiles(list);
      },'primary'));
      report('');
    };
    body.append(node('small','사진별로 저장하거나, 최대 10장을 선택해 한 번에 공유하세요.'));
    ids.forEach((i,n)=>{
      const p=catalog.product(i);
      body.append(node('h3',p.name));
      if(!p.gallery.length&&!p.details.length)body.append(node('p','등록된 사진이 없습니다.'));
      const grid=box('photo-grid');
      for(const [kind,list] of [['대표',p.gallery],['상세',p.details]]){
        list.forEach((src,j)=>{
          const name='상품'+(n+1)+'_'+kind+'_'+String(j+1).padStart(2,'0');
          const label=node('label'),check=node('input');
          check.type='checkbox';check.onchange=chosen;
          check.checked=kind==='대표'&&j===0&&n<10;
          label.append(check,kind+' '+(j+1),image(src));
          files.set(name,{box:check,src,name});
          grid.append(box('file-card',label,button('사진 저장',async()=>{
            const file=await getFile(src,name);
            if(version===v)download(file);
          })));
        });
      }
      body.append(grid);
    });
    if(files.size)chosen();
  }
  async function links(){
    const v=show('공유 링크 관리');
    body.append(node('p','내가 만든 링크만 표시됩니다. 공유를 종료하면 기존 링크로 사진과 제안서를 열 수 없습니다.'));
    const {links}=await api('offers');
    if(v!==version)return;
    if(!links.length)body.append(node('strong','사용 중인 링크가 없습니다.'));
    for(const link of links){
      body.append(box('link-line',box('line-text',node('strong',link.title),node('small',when(link.expires)+'까지 · 번호 '+link.id)),
        button('공유 종료',async()=>{
          if(!confirm('거래처가 이 링크를 더 이상 열 수 없게 할까요?'))return;
          await api('offers',{action:'revoke',id:link.id});
          await mobileSales.open('links');
        },'stop')));
    }
    actions.append(button('제안함에서 공유',()=>open('share'),'primary'));
  }
  async function share(ids,fromDraft){
    let v=show('카카오톡 영업지원');
    if(!ids.length){
      body.append(node('p','상품 상세에서 카톡 공유를 누르거나, 여러 상품을 제안함에 담아 함께 공유하세요.'));
      actions.append(button('상품 검색',()=>jump(),'primary'));
      return;
    }
    const products=ids.slice(0,50).map(catalog.product);
    const payload={items:ids.slice(0,50).map(i=>{
      const {code,amount,delivery,vat}=catalog.quote(i,fromDraft);
      return {code,amount,delivery,vat};
    }),details:true};
    if(ids.length>50||payload.items.some(x=>!(x.amount>0))){
      body.append(node('p',ids.length>50?'한 번에 50개까지 공유할 수 있습니다.':'제안가가 없는 상품이 있습니다. 제안 조건을 확인해 주세요.'));
      actions.append(button('제안함 열기',()=>{close();go('draft')},'primary'));
      return;
    }
    report('거래처용 정보를 준비하고 있습니다.');
    const preview=await api('offers',{action:'preview',...payload});
    if(v!==version)return;
    report('');
    const text=node('textarea');
    text.id='share-copy';text.rows=7;text.setAttribute('aria-label','거래처 전달 문구');
    text.value='안녕하세요. 소일브릿지입니다.\n요청하신 상품을 제안드립니다.\n\n'+preview.items.map((r,n)=>
      [(n+1)+'. '+r.name,r.model&&!r.name.includes(r.model)?r.model:'',r.composition,
       '개당 '+money(r.amount)+' · '+conditions(r)].filter(Boolean).join('\n')).join('\n\n');
    const intro=box('share-head',node('strong','거래처 전달 문구'),button('문구 복사',()=>copy(text.value.trim())));
    if(!fromDraft)body.append(node('small','A단가 · 배송비 제외 기준입니다. 선택한 배송비나 협의가를 반영하려면 제안함에서 공유하세요.'));
    body.append(intro,text,node('small','문구를 직접 수정할 수 있습니다. 링크의 상품 정보와 가격은 아래 미리보기와 같습니다.'));
    function showPhotos(){
      // Keep the existing link, edited copy, and scroll position while choosing files.
      const content=[...body.childNodes],buttons=[...actions.childNodes],top=body.scrollTop;
      const hint=status.textContent;
      photos(ids);
      body.prepend(button('‹ 공유 문구로 돌아가기',()=>{
        show('카카오톡 영업지원');
        body.replaceChildren(...content);
        actions.replaceChildren(...buttons);
        body.scrollTop=top;
        report(hint);
        v=version;
      },'wide'));
    }
    const photoButton=button('사진 저장·공유',showPhotos);
    const heading=box('share-head',node('strong','링크 미리보기 · '+ids.length+'개'),photoButton);
    body.append(heading);
    const tick=node('input'),label=node('label');
    tick.type='checkbox';tick.checked=true;
    label.className='detail-check';label.append(tick,'등록된 상세페이지 포함');
    if(preview.items.some(r=>r.details))body.append(label);
    const gallery=box('offer-list');
    body.append(gallery);
    preview.items.forEach((row,n)=>{
      const p=products[n], info=box('line-text',node('strong',row.name),node('b',money(row.amount)),node('small',conditions(row)));
      if(row.model||row.composition)info.append(node('small',[row.model,row.composition].filter(Boolean).join(' · ')));
      const product=box('offer-item',box('offer-line',image(preview.covers[n]),info));
      if(!row.photo)product.append(node('small','공유 가능한 대표 사진 없음'));
      if(row.details){
        const fold=node('details');fold.append(node('summary','상세페이지 보기 · '+row.details+'장'));
        fold.ontoggle=()=>{
          if(fold.open&&fold.children.length===1)for(const src of p.details.slice(0,row.details))fold.append(image(src));
        };
        product.append(fold);
      }else product.append(node('small',p.details.length?'외부 이미지 주소가 지원되지 않아 상세페이지를 제외합니다.':'상세페이지 미등록'));
      gallery.append(product);
    });
    tick.onchange=()=>gallery.querySelectorAll('details').forEach(d=>d.hidden=!tick.checked);
    let url='';
    const message=()=>[text.value.trim(),url].filter(Boolean).join('\n\n');
    const note=node('small','링크를 아는 사람은 7일간 로그인 없이 열 수 있습니다. 사진과 문구를 확인해 주세요. 홈에서 공유를 종료할 수 있습니다.');
    body.append(note);
    const create=button('제안 링크 만들기',async()=>{
      tick.disabled=true;send.disabled=true;photoButton.disabled=true;
      try{
        payload.details=tick.checked;
        const source=payload.details?preview:await api('offers',{action:'preview',...payload});
        if(v!==version)return;
        if(!payload.details&&JSON.stringify(source.items)!==JSON.stringify(preview.items.map(r=>({...r,details:0})))){
          throw Error('상품이 변경됐습니다. 미리보기를 다시 열어 주세요.');
        }
        const result=await api('offers',{action:'create',...payload,version:source.version});
        if(v!==version)return;
        url=location.origin+'/static/mobile/offer.html#'+result.token;
        const a=node('a','거래처 화면 열기 ↗');
        a.target='_blank';a.rel='noopener noreferrer';a.href=url;
        note.textContent=when(result.expires)+'까지 공개 · 링크 번호 '+result.id;
        note.after(a);
        actions.replaceChildren(button('링크 복사',()=>copy(url)),send);
        report('링크가 준비됐습니다. 카톡 공유 시 문구와 함께 전달됩니다.');
        body.scrollTop=body.scrollHeight;
      }catch(e){tick.disabled=false;throw e}finally{send.disabled=false;photoButton.disabled=false}
    });
    const send=button('카톡 공유',()=>{
      if(!message())throw Error('공유할 문구를 입력해 주세요.');
      return shareText(message());
    },'kakao');
    actions.append(create,send);
    report('문구만 보낼 때는 카톡 공유를 누르세요. 사진과 상세페이지를 함께 보내려면 링크를 먼저 만드세요.');
  }
  async function open(key,ids){
    try{
      if(key==='stars'||key==='recent')library(key==='stars');
      else if(key==='compare')compare();
      else if(key==='stock')await stock(ids?.[0]);
      else if(key==='links')await links();
      else if(key==='photos')photos(ids);
      else if(key==='share')await share(ids||catalog.basket(),ids===undefined);
    }catch(e){report(e.message)}
  }
  return {init,open,refresh};
})();
