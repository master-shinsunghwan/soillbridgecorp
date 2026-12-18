'use strict';
onCatalogReady(()=>{
  const host=parent.salesMobile;
  if(!host)return;
  const prefix='workhub:products:'+host.user+':';
  const read=key=>{try{return JSON.parse(localStorage.getItem(prefix+key))||[]}catch{return []}};
  const write=(key,values)=>{try{localStorage.setItem(prefix+key,JSON.stringify(values))}catch{}};
  const favorites=new Set(read('favorites'));
  let recent=read('recent');
  const lookup=new Map(products.map((p,i)=>[p.code,i]));
  const count=()=>proposalSelection.size;
  function quote(i){
    const p=products[i],deal=negotiation.saved.get(p.code);
    const amount=deal?.amount??price(p),delivery=deal?.delivery??ship,vat=deal?.vat??negotiation.taxOf(p);
    const title=displayName(p).replace(/※[^※\n]*※/g,'').trim();
    const text=[title,p.model,won(amount),vat?negotiation.taxLabel(vat):'',shippingLabel(delivery)+(delivery==='제외'?'':' 포함')].filter(Boolean).join(' · ');
    return {code:p.code,amount,delivery,vat,text};
  }
  const items=()=>[...proposalSelection.values()].map(quote);
  const tools=document.createElement('section');
  tools.id='mobile-tools';
  tools.innerHTML='<button id="mobile-save">제안 저장 · PC에서 열기</button><button id="mobile-present">거래처 보여주기</button>'+
    '<div hidden id="mobile-saved"><span></span><button id="copy-link">PC 링크 복사</button></div>';
  $('proposal-items').after(tools);
  const sync=()=>{
    host.sync(count());
    tools.hidden=!count();
    $('mobile-saved').hidden=true;
    $('mobile-save').disabled=margin===null;
  };
  new MutationObserver(sync).observe($('proposal-items'),{childList:true});
  sync();
  $('mobile-save').onclick=async()=>{
    if(!host.confirmSave())return;
    const message=$('mobile-saved');
    const saved=message.querySelector('span');
    const button=$('mobile-save');
    button.disabled=true;
    try{
      const result=await host.api('draft',{codes:[...proposalSelection.keys()],tier:margin,marginBasis,delivery:ship,...negotiation.payload()});
      host.setSaved(result);
      saved.textContent='내 계정에 저장했습니다. PC에서 먼저 로그인한 뒤 링크를 여세요. 다음 저장 시 이 제안이 갱신됩니다.';
      $('copy-link').hidden=false;
    }catch(e){saved.textContent=e.message;$('copy-link').hidden=true}
    finally{message.hidden=false;button.disabled=false}
  };
  $('copy-link').onclick=async e=>{
    const url=location.origin+'/product-search?resume=1';
    try{await navigator.clipboard.writeText(url);e.target.textContent='복사 완료'}
    catch{prompt('PC에서 열 링크입니다.',url)}
  };
  $('mobile-present').onclick=()=>host.prepareShow(items());

  const extra=document.createElement('div');
  extra.id='mobile-detail-actions';
  extra.innerHTML='<button id="mark"></button><button id="copy-item">제안 문구 복사</button><button id="share-photo">사진 공유</button><button id="show-item">거래처 보여주기</button><small role="status" id="share-status"></small>';
  $('detail-content').before(extra);
  function mark(){
    const added=favorites.has(products[chosen].code);
    $('mark').textContent=added?'★ 즐겨찾기':'☆ 즐겨찾기';
    $('mark').setAttribute('aria-pressed',String(added));
  }
  $('mark').onclick=()=>{
    const code=products[chosen].code;
    if(favorites.has(code))favorites.delete(code);else favorites.add(code);
    write('favorites',[...favorites]);
    mark();
  };
  $('copy-item').onclick=async()=>{
    const item=quote(chosen);
    if(!item.amount){$('share-status').textContent='제안가를 먼저 확인해 주세요.';return}
    try{await navigator.clipboard.writeText(item.text);$('share-status').textContent='상품명과 제안 조건을 복사했습니다.'}
    catch{prompt('거래처에 전달할 문구입니다.',item.text)}
  };
  $('show-item').onclick=()=>host.prepareShow([quote(chosen)]);
  $('share-photo').onclick=async()=>{
    const product=products[chosen], current=galleryFor(product)[photoIndex];
    if(!current)return;
    try{
      const mains=product.mainFiles?.length?product.mainFiles:
        product.gallery?.length?product.gallery.map(img=>img.src):[product.photo];
      const detail=(product.detailFiles||[]).indexOf(current.src);
      const kind=detail>=0?'detail':'main';
      const index=detail>=0?detail:mains.indexOf(current.src);
      const src=current.src.startsWith('/api/product-search/')?current.src:
        '/api/product-search/original-image?'+new URLSearchParams({kind,index,code:product.code});
      if(!current.src.startsWith('/api/product-search/')&&index<0)throw Error();
      const res=await fetch(src);
      if(!res.ok)throw Error();
      const blob=await res.blob();
      const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif'}[blob.type];
      if(!ext)throw Error();
      const files=[new File([blob],'상품사진.'+ext,{type:blob.type})];
      if(navigator.canShare?.({files}))await navigator.share({files});
      else{
        const a=document.createElement('a');
        a.href=URL.createObjectURL(blob);a.download=files[0].name;a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),60000);
        $('share-status').textContent='사진을 저장한 후 공유하세요.';
      }
    }catch(e){if(e.name!=='AbortError')$('share-status').textContent='사진 확대 또는 이미지 다운로드를 이용해 주세요.'}
  };
  new MutationObserver(()=>{
    if(!$('product-detail').open)return;
    const code=products[chosen].code;
    recent=[code,...recent.filter(c=>c!==code)].slice(0,20);
    write('recent',recent);
    mark();
    $('share-status').textContent='';
    $('share-photo').disabled=!galleryFor(products[chosen]).length;
  }).observe($('detail-content'),{childList:true});
  new MutationObserver(()=>host.highlight($('mobile-draft').open?'draft':'products'))
    .observe($('mobile-draft'),{attributes:true,attributeFilter:['open']});
  const close=document.createElement('button');
  close.textContent='×';close.type='button';close.id='close-detail';close.setAttribute('aria-label','상품 상세 닫기');
  close.onclick=()=>$('product-detail').close();
  $('product-detail').querySelector('header').append(close);

  host.ready({
    count,items,
    cards(starred){
      const codes=starred?[...favorites].reverse():recent;
      const ids=codes.map(c=>lookup.get(c)).filter(i=>i!==undefined);
      const list=starred||ids.length?ids:products.map((p,i)=>i).filter(i=>products[i].photo&&saleOf(products[i])!=='품절'&&saleOf(products[i])!=='단종').slice(0,8);
      return {title:starred?'즐겨찾기':ids.length?'최근 본 상품':'상품 둘러보기',
        items:list.map(i=>({index:i,name:displayName(products[i]),photo:products[i].photo?photoSource(products[i].photo):''}))};
    },
    open(view,options){
      if(view==='draft'){
        document.querySelectorAll('dialog[open]:not(#mobile-draft)').forEach(d=>d.close());
        if(options.draft) restoreMobileDraft(options.draft);
        else showDraft();
        return;
      }
      document.querySelectorAll('dialog[open]').forEach(d=>d.close());
      if(options.query!==undefined){
        $('supplier').value='';
        $('exclusive').checked=false;
        $('category-filter').value='';
        changeCategoryFilter('');
        $('sale-filter').value='';
        $('min-price').value=$('max-price').value='';
        $('advanced-filters').requestSubmit();
        $('query').value=options.query;
        $('query').dispatchEvent(new Event('input'));
      }
      if(options.index!==undefined)chooseResult(options.index);
    }
  });
});
