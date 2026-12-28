'use strict';
onCatalogReady(()=>{
  const host=parent.salesMobile;
  if(!host)return;
  const prefix='workhub:products:'+host.user+':';
  const read=key=>{
    try{
      const codes=JSON.parse(localStorage.getItem(prefix+key));
      return Array.isArray(codes)?codes.filter(code=>typeof code==='string'):[];
    }catch{return []}
  };
  let favorites=new Set(read('favorites').reverse()), recent=read('recent');
  const compare=new Set();
  let queue=Promise.resolve(),initialized=false;
  function updateLibrary(change){
    queue=queue.then(async()=>{
      if(!initialized){
        // Import oldest batches first. The API ignores duplicate codes on retry.
        const old=read('favorites'),history=read('recent');
        let data;
        for(let start=0;start<old.length;start+=500){
          data=await host.api('library',{action:'import',favorites:old.slice(start,start+500).reverse()});
        }
        if(history.length)data=await host.api('library',{action:'import',recent:history});
        if(!data)data=await host.api('library');
        favorites=new Set(data.favorites);
        recent=data.recent;
        initialized=true;
        try{
          for(const [key,values,received] of [['favorites',old,[...favorites]],['recent',history,recent]]){
            const missing=values.filter(c=>!received.includes(c));
            if(missing.length)localStorage.setItem(prefix+'unmatched-'+key,JSON.stringify(missing));
            localStorage.removeItem(prefix+key);
          }
        }catch{}
      }
      if(change){
        const data=await host.api('library',change);
        favorites=new Set(data.favorites);
        recent=data.recent;
      }
      mark();
      host.cardsChanged();
    }).catch(e=>host.notice('목록 동기화 실패 · '+e.message));
    return queue;
  }
  const lookup=new Map(products.map((p,i)=>[p.code,i]));
  const count=()=>proposalSelection.size;
  function quote(i,fromDraft=false){
    const p=products[i],deal=fromDraft?negotiation.saved.get(p.code):null;
    const amount=fromDraft?(deal?.amount??price(p)):catalogPrice(p);
    const delivery=fromDraft?(deal?.delivery??ship):'제외',vat=deal?.vat??negotiation.taxOf(p);
    const title=displayName(p).replace(/※[^※\n]*※/g,'').trim();
    const text=[title,p.model,won(amount),vat?negotiation.taxLabel(vat):'',shippingLabel(delivery)+(delivery==='제외'?'':' 포함')].filter(Boolean).join(' · ');
    return {code:p.code,amount,delivery,vat,text};
  }
  const items=()=>[...proposalSelection.values()].map(i=>quote(i,true));
  const tools=document.createElement('section');
  tools.id='mobile-tools';
  tools.innerHTML='<button id="draft-share">카톡 공유 · 링크</button><button id="draft-compare">상품 비교</button>'+
    '<button id="mobile-save">제안 저장 · PC에서 열기</button><button id="mobile-present">거래처 보여주기</button>'+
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
  extra.innerHTML='<button id="mark">☆ 즐겨찾기</button><button id="compare-item">비교 담기</button><button id="stock-item">재고 공유</button>'+
    '<button id="share-item">카톡 공유</button><button id="save-image">사진 저장</button><button id="show-item">거래처 보기</button>'+
    '<button id="check-stock">재고 문의</button><button id="check-price">단가 문의</button><button id="compare-open">비교 보기</button>';
  $('detail-content').before(extra);
  function mark(){
    if(!products[chosen])return;
    const added=favorites.has(products[chosen].code),inList=compare.has(chosen);
    $('mark').textContent=added?'★ 즐겨찾기':'☆ 즐겨찾기';
    $('mark').setAttribute('aria-pressed',String(added));
    $('compare-item').textContent=inList?'비교 빼기':'비교 담기';
    $('compare-item').setAttribute('aria-pressed',String(inList));
    $('compare-open').textContent='비교 보기 '+compare.size;
    host.comparisonChanged(compare.size);
  }
  const favorite=async i=>{
    const code=products[i].code;
    await updateLibrary({action:'favorite',code,on:!favorites.has(code)});
  };
  $('mark').onclick=async()=>{
    $('mark').disabled=true;
    try{await favorite(chosen)}finally{$('mark').disabled=false}
  };
  function toggleCompare(i){
    if(!compare.delete(i)){
      if(compare.size>=4){host.notice('최대 4개까지 비교할 수 있습니다.');return false}
      compare.add(i);
    }
    mark();
    return true;
  }
  function ask(ids,topic){
    inquiry.open(ids);
    const options=document.querySelectorAll('#ask-dialog .ask-options input');
    for(const box of options)box.checked=box.value===topic;
    options[0].dispatchEvent(new Event('input',{bubbles:true}));
  }
  $('compare-item').onclick=()=>toggleCompare(chosen);
  $('compare-open').onclick=()=>host.openTool('compare');
  $('share-item').onclick=()=>host.openTool('share',[chosen]);
  $('show-item').onclick=()=>host.prepareShow([quote(chosen)]);
  $('save-image').onclick=()=>host.openTool('photos',[chosen]);
  $('stock-item').onclick=()=>host.openTool('stock',[chosen]);
  $('check-stock').onclick=()=>ask([chosen],'재고');
  $('check-price').onclick=()=>ask([chosen],'단가');
  $('draft-share').onclick=()=>host.openTool('share');
  $('draft-compare').onclick=()=>{
    if(!count()||count()>4){host.notice('상품을 1~4개 선택해 주세요.');return}
    compare.clear();
    for(const i of proposalSelection.values())compare.add(i);
    mark();
    host.openTool('compare');
  };
  new MutationObserver(()=>{
    if(!$('product-detail').open||!products[chosen])return;
    const code=products[chosen].code;
    mark();
    updateLibrary({action:'recent',code});
  }).observe($('detail-content'),{childList:true});
  new MutationObserver(()=>host.highlight($('mobile-draft').open?'draft':'products'))
    .observe($('mobile-draft'),{attributes:true,attributeFilter:['open']});
  const close=document.createElement('button');
  close.textContent='×';close.type='button';close.id='close-detail';close.setAttribute('aria-label','상품 상세 닫기');
  close.onclick=()=>$('product-detail').close();
  $('product-detail').querySelector('header').append(close);

  updateLibrary();
  function cover(p){
    const first=galleryFor(p)[0]?.src;
    if(!first)return '';
    return first.startsWith('/api/product-search/')?first:
      '/api/product-search/original-image?kind=cover&index=0&code='+encodeURIComponent(p.code);
  }
  host.ready({
    count,items,quote,favorite,toggleCompare,ask,findStock,refreshStock,
    results:()=>visibleResults.slice(0,16),
    compared:()=>[...compare],basket:()=>[...proposalSelection.values()],
    add(i){if(!proposalSelection.has(products[i].code))toggleResultSelection(i,true)},
    clearRecent:()=>updateLibrary({action:'clear'}),
    index:code=>lookup.get(code),
    product(i){
      const p=products[i], photos=galleryFor(p);
      const mains=p.mainFiles?.length?p.mainFiles:(p.gallery||[]).map(r=>r.src);
      function src(file,kind,index){
        return file.startsWith('/api/product-search/')?photoSource(file):
          '/api/product-search/original-image?'+new URLSearchParams({code:p.code,kind,index});
      }
      const gallery=photos.map(({src:file})=>{
        const n=mains.indexOf(file);
        if(n<0&&mains.length&&!file.startsWith('/api/product-search/'))return null;
        return src(file,'main',Math.max(0,n));
      }).filter(Boolean);
      return {name:displayName(p),model:p.model,code:p.code,composition:p.composition,
        photo:cover(p),gallery,
        details:(p.detailFiles||[]).map((file,j)=>src(file,'detail',j)),
        individual:p.individualBlocked?'배송 불가':won(p.individual),
        carton:p.cartonFallback?'별도 요금 미기재':won(p.carton),qty:p.qty?p.qty+'개':'미확인',
        supplier:supplierLabel(p),status:saleOf(p)};
    },
    cards(starred){
      const codes=starred?[...favorites]:recent;
      const ids=codes.map(c=>lookup.get(c)).filter(i=>i!==undefined);
      const list=starred||ids.length?ids:products.map((p,i)=>i).filter(i=>cover(products[i])&&saleOf(products[i])!=='품절'&&saleOf(products[i])!=='단종').slice(0,8);
      return {title:starred?'즐겨찾기':ids.length?'최근 본 상품':'상품 둘러보기',
        items:list.map(i=>({index:i,name:displayName(products[i]),photo:cover(products[i])}))};
    },
    open(view,options){
      refreshStock();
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
