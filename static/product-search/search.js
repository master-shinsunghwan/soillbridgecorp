const products=[];const $=id=>document.getElementById(id);const won=v=>Number.isFinite(v)?v.toLocaleString('ko-KR')+'원':'확인 필요';
let query='',ex=false,ship='개별',margin=15,marginBasis,chosen=0;
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
let supplier='';
const categoryTree={
  '주방용품':['밀폐용기','프라이팬','냄비','믹싱볼','식기','조리도구'],
  '소형가전':['에어프라이어','믹서기','주방가전','생활가전'],
  '식품':['정육·한우','과일','수산물','가공식품','식용유','혼합 선물세트'],
  '생활용품':['세제','욕실용품','청소용품','생활잡화'],
  '화장품':['스킨케어','메이크업'], '레저용품':['캠핑용품','아웃도어'], '기타':['미분류']
};
let groupFilter='',subFilter='';
function inCategory(p){
  const [group,sub]=p.category||['기타','미분류'];
  return (!groupFilter||group===groupFilter)&&(!subFilter||sub===subFilter);
}
function categoryOptions(items,selected){
  return items.map(v=>'<option value="'+esc(v)+'"'+(v===selected?' selected':'')+'>'+esc(v)+'</option>').join('');
}
function groupOptions(){
  const used=Object.keys(categoryTree).filter(group=>products.some(p=>p.category?.[0]===group));
  return '<option value="">전체 카테고리</option>'+categoryOptions(used,groupFilter);
}
function subOptions(group=groupFilter,sub=subFilter){
  const used=[...new Set(products.filter(p=>p.category?.[0]===group).map(p=>p.category[1]))].sort((a,b)=>a.localeCompare(b,'ko'));
  return '<option value="">전체 소분류</option>'+categoryOptions(used,sub);
}
function categoryFilters(){
  return '<label>카테고리 <select id="category-filter" onchange="changeCategoryFilter(this.value)">'+groupOptions()+'</select></label>'+
    '<label id="subcategory-label"'+(groupFilter?'':' class="hide"')+'>소분류 <select id="subcategory-filter">'+subOptions()+'</select></label>';
}
function changeCategoryFilter(value){
  $('subcategory-label').classList.toggle('hide',!value);
  $('subcategory-filter').innerHTML=subOptions(value,'');
}
function categoryLine(i){
  const category=products[i].category||['기타','미분류'];
  return '<div class="catalog-class"><span>'+category.map(esc).join(' › ')+'</span></div>';
}
function downloadButton(i){
  return '<button type="button" onclick="openDownloads('+i+')">이미지 다운로드</button>';
}
function openDownloads(i){
  const p=products[i];
  const groups=[
    {key:'main',name:'메인 이미지',files:p.mainFiles?.length?p.mainFiles:galleryFor(p).slice(0,1).map(img=>img.src)},
    {key:'detail',name:'상세페이지',files:p.detailFiles||[],note:p.detailSource}
  ];
  $('dialogTitle').textContent='이미지 다운로드';
  $('modalContent').innerHTML='<p>'+esc(p.name)+'</p><div class="file-choices">'+groups.map((g,n)=>
    '<label><input type="checkbox" value="'+n+'" '+(g.files.length?'checked':'disabled')+'><span><b>'+g.name+'</b> · '+(g.files.length?g.files.length+'장':'미등록')+(g.note?'<small>'+esc(g.note)+'</small>':'')+'</span></label>').join('')+
    '</div><p class="file-note" role="status">여러 이미지는 ZIP 파일로 다운로드합니다.</p><button type="button" class="action">선택한 파일 다운로드</button>';
  const dialog=$('dialog'), content=$('modalContent'), status=content.querySelector('[role=status]'), submit=content.querySelector('.action');
  const boxes=[...content.querySelectorAll('input')];
  submit.disabled=!boxes.some(b=>b.checked);
  boxes.forEach(box=>box.onchange=()=>{submit.disabled=!boxes.some(b=>b.checked)});
  submit.onclick=async()=>{
    const selected=boxes.filter(b=>b.checked).map(b=>groups[Number(b.value)]);
    const count=selected.reduce((sum,g)=>sum+g.files.length,0);
    const controller=new AbortController();
    const cancel=()=>controller.abort();
    dialog.addEventListener('close',cancel,{once:true});
    boxes.forEach(b=>b.disabled=true);submit.disabled=true;
    const filename=[p.brand,p.name].filter(Boolean).join(' ').replace(/[\\/:*?"<>|]/g,'_');
    const failed=[];
    let done=0,processed=0;
    try{
      const zip=count>1?new JSZip():null;
      let output,saveAs;
      for(const g of selected){
        for(const [n,url] of g.files.entries()){
          status.textContent='파일 준비 중 '+(++processed)+' / '+count;
          const params=new URLSearchParams({code:p.code,kind:g.key,index:n});
          const source=url.startsWith('/api/product-search/')?photoSource(url):'/api/product-search/original-image?'+params;
          try {
            const response=await fetch(source,{signal:controller.signal,credentials:'same-origin'});
            if(!response.ok)throw Error();
            const blob=await response.blob();
            const ext={'image/jpeg':'jpg','image/png':'png','image/gif':'gif','image/webp':'webp'}[blob.type.split(';')[0]];
            if(!ext||!blob.size)throw Error();
            const part=g.name+'_'+String(n+1).padStart(2,'0')+'.'+ext;
            if(zip)zip.file(g.name+'/'+part,await blob.arrayBuffer());
            else{output=blob;saveAs=filename+'_'+part}
            done++;
          }catch(error){
            if(controller.signal.aborted)throw error;
            failed.push({url,label:g.name+' '+(n+1)+'번'});
          }
        }
      }
      if(done&&zip){output=await zip.generateAsync({type:'blob'});saveAs=filename+'_이미지.zip'}
      if(controller.signal.aborted)return;
      if(done){
        const objectUrl=URL.createObjectURL(output), link=document.createElement('a');
        link.href=objectUrl;link.download=saveAs;document.body.append(link);link.click();link.remove();
        setTimeout(()=>URL.revokeObjectURL(objectUrl),60000);
      }
      status.textContent=done?done+'장 다운로드를 시작했습니다.':'이미지를 불러오지 못했습니다.';
      if(failed.length)status.append(' 확인 필요 '+failed.map(file=>file.label).join(', ')+'.');
      for(const {url,label} of failed){
        if(!/^https?:\/\//.test(url))continue;
        const link=document.createElement('a');
        link.href=url;link.textContent=label+' 원본 열기';link.target='_blank';link.rel='noopener noreferrer';
        status.append(' ',link);
      }
    }catch{
      if(!controller.signal.aborted)status.textContent='다운로드 파일을 만들지 못했습니다.';
    }finally{
      dialog.removeEventListener('close',cancel);
      boxes.forEach(b=>b.disabled=!groups[Number(b.value)].files.length);submit.disabled=false;
    }
  };
  if(!dialog.open)dialog.showModal();
}

let minPrice=null,maxPrice=null,minText='',maxText='',stockFilter='',filtersOpen=false;
const saleOptions=['미확인','판매중','품절','단종'];
const receiptOptions=['미확인','미입고','입고 예정','입고 완료'];
function saleOf(p){
  return p.saleState||saleOptions.slice(2).find(v=>p.name.startsWith('['+v+']')||p.stockLabel?.includes(v))||'미확인';
}
function displayName(p){return p.name.replace(/^\[(?:품절|단종)\]\s*/,'')}
function stateBadge(p,style){
  const sale=saleOf(p);
  return ['품절','단종'].includes(sale)?'<span class="'+style+(sale==='단종'?' is-ended':'')+'">'+sale+'</span>':'';
}
function statusLine(p){
  const sale=saleOf(p);
  const notes=(p.stockLabel||'').split(' · ').filter(s=>s&&!['판매','판매중','품절','단종'].includes(s));
  if(sale==='판매중')notes.unshift(sale);
  if(p.receiptState&&p.receiptState!=='미확인')notes.push(p.receiptState+(p.receiptDate?' '+p.receiptDate:''));
  return notes.join(' · ');
}
function inPriceAndStock(p){
  if(stockFilter&&saleOf(p)!==stockFilter)return false;
  if(minPrice===null&&maxPrice===null)return true;
  const value=catalogPrice(p);
  return Number.isFinite(value)&&(minPrice===null||value>=minPrice)&&(maxPrice===null||value<=maxPrice);
}
function priceFilterBar(){
  const shipping=['개별','카톤','제외'].map(v=>'<option value="'+v+'"'+(v===ship?' selected':'')+'>'+
    (v==='제외'?'배송비 제외':shippingLabel(v)+' 포함')+'</option>').join('');
  return '<div class="offer-terms"><h3>제안 조건</h3>'+quoteMargin.control('margin','마진율',margin,marginBasis)+
    '<label for="shipping">배송 방식</label><select id="shipping">'+shipping+'</select>'+
    '<p id="rate-error" role="alert" hidden></p></div>';
}

function priceRange(){
  return '<div class="target-range"><label for="min-price">A단가 · 배송비 제외</label>'+
    '<input id="min-price" inputmode="numeric" placeholder="최소" aria-label="최소 A단가" aria-describedby="price-error" value="'+esc(minText)+'">'+
    '<span>~</span><input id="max-price" inputmode="numeric" placeholder="최대" aria-label="최대 A단가" aria-describedby="price-error" value="'+esc(maxText)+'"><span>원</span>'+
    '<button type="button" id="clear-price" aria-label="A단가 초기화"'+(!minText&&!maxText?' disabled':'')+'>초기화</button></div>';
}
function targetRangeLabel(){
  if(minPrice===null&&maxPrice===null)return '';
  if(minPrice===null)return won(maxPrice)+' 이하';
  if(maxPrice===null)return won(minPrice)+' 이상';
  return minPrice===maxPrice?won(minPrice):minPrice.toLocaleString('ko-KR')+'~'+won(maxPrice);
}
function parseWon(raw){
  const s=raw.trim();
  if(!s)return null;
  if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(s))return NaN;
  const n=Number(s.replaceAll(',',''));
  return Number.isSafeInteger(n)?n:NaN;
}
function bindSearchFilters(){
  const form=$('advanced-filters');
  const resetMargin=quoteMargin.bind('margin',$('shipping'));
  function readTerms(){
    // An incomplete manual entry must not be exported with the previous rate.
    margin=quoteMargin.read('margin');
    marginBasis=quoteMargin.basis('margin');
    $('rate-error').hidden=margin!==null;
    $('rate-error').textContent=margin===null?quoteMargin.hint(marginBasis):'';
    ship=$('shipping').value;
  }
  function changeTerms(){
    readTerms();
    $('proposal-export-status').textContent='';
    // A change to proposal terms must not refilter or reprice the catalog.
    renderDraft();
    revealPreview();
  }
  $('margin').addEventListener('change',changeTerms);
  $('margin-method').addEventListener('change',changeTerms);
  $('margin-custom').addEventListener('input',changeTerms);
  $('shipping').onchange=changeTerms;
  $('supplier').onchange=()=>{supplier=$('supplier').value;renderResults()};
  function validateRange(){
    const min=parseWon($('min-price').value),max=parseWon($('max-price').value);
    const invalidNumber=Number.isNaN(min)||Number.isNaN(max);
    const reversed=min!==null&&max!==null&&min>max;
    $('price-error').textContent=invalidNumber?'금액은 원 단위 정수로 입력해 주세요.':
      reversed?'최대 A단가는 최소 금액 이상으로 입력해 주세요.':'';
    $('clear-price').disabled=!$('min-price').value&&!$('max-price').value;
    return !invalidNumber&&!reversed;
  }
  $('min-price').oninput=validateRange;$('max-price').oninput=validateRange;
  $('clear-price').onclick=()=>{$('min-price').value='';$('max-price').value='';validateRange()};
  $('reset-filters').onclick=()=>{
    $('supplier').value='';$('exclusive').checked=false;$('sale-filter').value='';
    $('category-filter').value='';changeCategoryFilter('');
    $('shipping').value='개별';resetMargin();
    $('min-price').value='';$('max-price').value='';validateRange();
    form.requestSubmit();
  };
  $('toggle-filters').onclick=e=>{
    filtersOpen=!filtersOpen;form.hidden=!filtersOpen;
    e.currentTarget.setAttribute('aria-expanded',String(filtersOpen));
  };
  form.onsubmit=e=>{
    e.preventDefault();
    if(!validateRange()){
      (Number.isNaN(parseWon($('min-price').value))?$('min-price'):$('max-price')).focus();
      return;
    }
    supplier=$('supplier').value;ex=$('exclusive').checked;stockFilter=$('sale-filter').value;
    groupFilter=$('category-filter').value;subFilter=$('subcategory-filter').value;
    readTerms();
    minText=$('min-price').value;maxText=$('max-price').value;
    minPrice=parseWon(minText);maxPrice=parseWon(maxText);
    renderResults(true);
  };
}
function editButton(i){
  return window.catalogEditable?'<button class="edit-open" type="button" onclick="editProduct('+i+')">상품 정보 수정</button>':'';
}
function readFileData(file){
  return new Promise((resolve,reject)=>{
    if(file.size>16*1024*1024){reject(Error('이미지는 파일당 16MB까지 저장할 수 있습니다.'));return}
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=()=>reject(Error('파일을 열지 못했습니다. 다시 선택해 주세요.'));
    reader.readAsDataURL(file);
  });
}
function editProduct(i){
  const p=products[i],dialog=$('dialog');
  $('dialogTitle').textContent='상품 정보 수정';
  const original={unit:p.base,qty:p.qty,sale:saleOf(p),receipt:p.receiptState||'미확인',receiptDate:p.receiptDate||''};
  const numberField=(label,id,v,min)=>'<label>'+label+'<input type="number" step="1" min="'+min+'" max="1000000000" id="'+id+'" value="'+(Number.isFinite(v)?v:'')+'"></label>';
  const select=(label,id,options,value)=>'<label>'+label+'<select id="'+id+'" aria-label="'+esc(label)+'">'+categoryOptions(options,value)+'</select></label>';
  const file=(label,id)=>'<label class="file-field">'+label+'<input id="'+id+'" type="file" accept="image/jpeg,image/png,image/webp"></label>';
  $('modalContent').innerHTML='<p><b>'+esc(displayName(p))+'</b></p><form id="product-form">'+
    '<fieldset class="edit-section"><legend>단가 및 포장</legend><div class="edit-grid">'+
    numberField(p.ex?'15% 기준 제안가 (원)':'업체 매입가 (원)','edit-unit',original.unit,0)+numberField('카톤 입수량 (개)','edit-qty',original.qty,1)+'</div></fieldset>'+
    '<fieldset class="edit-section"><legend>상품 분류</legend><div class="edit-grid">'+
    select('대분류','edit-group',Object.keys(categoryTree),p.category?.[0]||'기타')+
    select('소분류','edit-sub',[...new Set([...(categoryTree[p.category?.[0]]||categoryTree['기타']),p.category?.[1]||'미분류'])],p.category?.[1]||'미분류')+'</div></fieldset>'+
    '<fieldset class="edit-section"><legend>판매 및 입고</legend><div class="edit-grid">'+
    select('판매 상태','edit-sale',saleOptions,original.sale)+select('입고 상태','edit-receipt',receiptOptions,original.receipt)+
    '<label><span id="receipt-date-label">입고일</span><input id="edit-date" type="date" value="'+esc(original.receiptDate)+'"></label></div></fieldset>'+
    '<fieldset class="edit-section"><legend>이미지 변경</legend><div class="edit-grid">'+file('메인 이미지','edit-main')+file('상세페이지','edit-detail')+
    '</div><small>JPG, PNG, WebP · 파일당 16MB</small></fieldset>'+
    '<p class="edit-feedback" role="status"></p><button class="action" type="submit">변경 저장</button></form>';
  const form=$('product-form'), feedback=form.querySelector('[role=status]'), submit=form.querySelector('[type=submit]');
  function updateDate(){
    const state=$('edit-receipt').value;
    $('edit-date').disabled=!['입고 예정','입고 완료'].includes(state);
    if($('edit-date').disabled)$('edit-date').value='';
    $('receipt-date-label').textContent=state==='입고 예정'?'입고 예정일':'입고일';
  }
  $('edit-receipt').onchange=updateDate;updateDate();
  $('edit-group').onchange=e=>{$('edit-sub').innerHTML=categoryOptions(categoryTree[e.target.value],'')};
  form.onsubmit=async e=>{
    e.preventDefault();if(submit.disabled)return;
    const fields={},images={};
    for(const [key,id] of [['unit','edit-unit'],['qty','edit-qty']]){
      const el=$(id),value=el.value===''?null:Number(el.value);
      if(value!==(original[key]??null)){
        if(value===null){feedback.textContent='변경할 값을 숫자로 입력해 주세요.';return}
        fields[key]=value;
      }
    }
    for(const [key,id] of [['sale','edit-sale'],['receipt','edit-receipt'],['receiptDate','edit-date']]){
      if($(id).value!==original[key])fields[key]=$(id).value;
    }
    const category=[$('edit-group').value,$('edit-sub').value];
    if(category.some((value,index)=>value!==p.category?.[index]))fields.category=category;
    const files=[['mainImage',$('edit-main').files[0]],['detailImage',$('edit-detail').files[0]]].filter(x=>x[1]);
    if(!files.length&&!Object.keys(fields).length){feedback.textContent='변경한 항목이 없습니다.';return}
    submit.disabled=true;feedback.textContent='저장 중…';
    try{
      for(const [key,f] of files)images[key]=await readFileData(f);
      const res=await fetch('/api/product-search/edit',{method:'POST',headers:{'Content-Type':'application/json','X-Workhub-Catalog':'1'},
        body:JSON.stringify({code:p.code,revision:p.revision||0,fields,images})});
      const data=await res.json();
      if(!res.ok){
        if(res.status===409&&data.item){
          negotiation.saved.delete(products[i].code);
          products[i]=data.item;renderResults(true);
          if(form.isConnected){
            feedback.textContent=data.message+' ';const reload=document.createElement('button');
            reload.type='button';reload.textContent='최신 내용 불러오기';reload.onclick=()=>editProduct(i);feedback.append(reload);
          }
          return;
        }
        throw Error(data.message||'저장하지 못했습니다.');
      }
      negotiation.saved.delete(products[i].code);
      products[i]=data;
      if(chosen===i){
        const uploaded=data.mainFiles?.[0];
        photoIndex=images.mainImage?Math.max(0,galleryFor(data).findIndex(photo=>photo.src===uploaded)):0;
      }
      if(form.isConnected&&dialog.open)dialog.close();
      renderResults(true);
      $('count').append(document.createTextNode(' · 변경 저장됨'));
    }catch(err){feedback.textContent=err.message||'저장하지 못했습니다.'}
    finally{submit.disabled=false}
  };
  if(!dialog.open)dialog.showModal();
}


// A is already included in the exclusive product's approved proposal price.
function referenceQuote(p,percent,basis){
  if(percent===15&&basis!=='sale'&&!p.ex&&!p.priceBlocked&&Number.isFinite(p.purchaseCost))return null;
  return p.soilbridgeQuote;
}
function merchandise(p,percent,basis){
  if(percent===null)return null;
  const quote=referenceQuote(p,percent,basis);
  const base=quote?quote.amount:p.ex?p.importCost?.unit:p.purchaseCost;
  if(!Number.isFinite(base)||(!quote&&p.priceBlocked))return null;
  const sale=basis==='sale';
  // Reverse the A quote's markup first. Freight is added per unit without any margin.
  const points=Math.round(percent*100);
  const numerator=sale?1000000:10000+points;
  const denominator=(quote?115:100)*(sale?10000-points:100);
  return {cost:quote?base*100/115:base,amount:base*numerator,denominator,quote};
}
function price(p,percent=margin,delivery=ship,basis=marginBasis){
  const goods=merchandise(p,percent,basis);
  if(!goods||(delivery==='개별'&&p.individualBlocked))return null;
  const fee=delivery==='카톤'?p.carton:delivery==='개별'?p.individual:0;
  const qty=delivery==='카톤'&&fee!==0?p.qty:1;
  if(!Number.isFinite(fee)||!Number.isFinite(qty)||qty<=0)return null;
  let {amount,denominator,quote}=goods;
  if(basis!=='sale'&&percent===15){
    if(quote&&fee===0)return quote.amount;
    if(!quote)amount=Math.ceil(amount/(100*denominator))*100*denominator;
  }
  const hundreds=(amount*qty+fee*denominator)/(100*denominator*qty);
  return Math.ceil(hundreds-Number.EPSILON*Math.abs(hundreds))*100;
}
function catalogPrice(p){
  // Always pass an explicit basis so a sale-margin draft never affects this price.
  return price(p,15,'제외','cost');
}
function tagged(p){return p.ex?'<span class="tag">소일브릿지 단독</span>':''}
const catalogIndex=new WeakMap();
function normalizeSearch(value){
  return String(value??'').normalize('NFKC').toLowerCase()
    .replace(/\.(?!\d)|(?<!\d)\./g,'').replace(/[^\p{L}\p{N}.]/gu,'')
    .replace(/후라이팬|후라이펜|프라이펜/g,'프라이팬')
    .replace(/반찬통|밀폐통/g,'밀폐용기')
    .replace(/에어(?:후라이어|후라이기|프라이기)/g,'에어프라이어')
    .replace(/블렌더|블랜더/g,'믹서기');
}
function searchTerms(text){
  const raw=String(text??'').trim();
  return {blank:!raw, phrase:normalizeSearch(raw), words:raw.split(/\s+/).map(normalizeSearch).filter(Boolean)};
}
function indexedFields(p){
  let indexed=catalogIndex.get(p);
  if(!indexed){
    const [name,brand,model,code]=[p.name,p.brand,p.model,p.code].map(normalizeSearch);
    indexed={name,brand,model,code,all:[name,brand,model,code].filter(Boolean)};
    catalogIndex.set(p,indexed);
  }
  return indexed;
}
function containsTerm(field,term){
  let pos=field.indexOf(term);
  if(!/^\d/.test(term))return pos>=0;
  while(pos>=0){
    if(pos===0||!/[\d.]/.test(field[pos-1]))return true;
    pos=field.indexOf(term,pos+1);
  }
  return false;
}
function searchScore(terms,p){
  if(terms.blank)return 1;
  if(!terms.phrase)return 0;
  const f=indexedFields(p), phrase=terms.phrase;
  if(phrase===f.code||phrase===f.model||phrase===f.name)return 5;
  if(f.all.some(v=>containsTerm(v,phrase)))return 4;
  if(terms.words.length>1&&terms.words.every(w=>f.all.some(v=>containsTerm(v,w))))return 3;
  if(f.brand.length>=2){
    const rest=phrase.startsWith(f.brand)?phrase.slice(f.brand.length):
      phrase.endsWith(f.brand)?phrase.slice(0,-f.brand.length):'';
    if(rest&&[f.name,f.model].some(v=>containsTerm(v,rest)))return 2;
  }
  return 0;
}
function searchRows(text,items){
  const terms=searchTerms(text);
  const rows=[];
  items.forEach((p,i)=>{
    const score=searchScore(terms,p);
    if(score)rows.push([p,i,score]);
  });
  if(!terms.blank)rows.sort((a,b)=>b[2]-a[2]);
  return rows;
}

function supplierLabel(p){
  return !p.purchaseSupplier||p.purchaseSupplier==='매입처 미기재'?'매입처 확인 필요':p.purchaseSupplier;
}
function dataRows(){
  return searchRows(query,products).filter(([p])=>(!supplier||supplierLabel(p)===supplier)&&(!ex||p.ex)&&inCategory(p)&&inPriceAndStock(p));
}
function photo(p,i){const badge=stateBadge(p,'photo-state');return '<span class="catalog-thumb'+(badge?' has-state':'')+'">'+resultImage(i)+badge+'</span>'}
function shippingLabel(value){return value==='제외'?'배송비 제외':value+'배송'}
function supplierNames(){
  return [...new Set(products.map(supplierLabel))].sort((a,b)=>a.localeCompare(b,'ko'));
}
function topbar(){
  const options=categoryOptions(supplierNames(),supplier);
  return '<header class="builder-heading"><h1>상품 검색 및 영업지원</h1>'+
    '<button type="button" class="ec-trigger" data-open-catalog="all" aria-haspopup="dialog">전자카탈로그</button>'+
    '<button type="button" id="stock-open" aria-haspopup="dialog">재고 공유</button>'+
    '<a id="mail-request" href="/?view=proposalRequest" target="_blank" rel="noopener"><i class="ico envelope"></i>요청 메일 불러오기</a></header>'+
    '<div class="builder"><section class="catalog" aria-label="상품 검색">'+
    '<div class="search-tools"><form class="keyword" id="keyword-search" role="search">'+
    '<button type="submit" aria-label="검색"><i class="ico magnify"></i></button>'+
    '<input type="search" id="query" aria-label="상품 검색어" placeholder="상품명, 브랜드, 모델명, 코드 검색" value="'+esc(query)+'"></form>'+
    '<select id="supplier" aria-label="매입처"><option value="">전체 매입처</option>'+options+'</select>'+
    '<button type="button" id="supplier-download" aria-label="업체별 엑셀 · 업체별 리스트 다운로드" title="업체별 리스트 다운로드" aria-haspopup="dialog" aria-controls="supplier-dialog" onclick="openSupplierDownload()"><i class="ico spreadsheet"></i>업체별 엑셀</button>'+
    '<button type="button" id="toggle-filters" aria-controls="advanced-filters" aria-expanded="'+filtersOpen+'"><i class="ico adjust"></i>상세 조건</button></div>'+
    '<form id="advanced-filters" aria-label="상세 검색 조건"'+(filtersOpen?'':' hidden')+'><div class="bar">'+categoryFilters()+
    '<label><input type="checkbox" id="exclusive" '+(ex?'checked':'')+'>단독 상품만</label>'+
    '<label>판매 상태<select id="sale-filter"><option value="">전체 상태</option>'+categoryOptions(saleOptions,stockFilter)+'</select></label></div>'+
    priceRange()+'<output id="price-error" aria-live="polite"></output><div class="filter-actions"><button type="button" id="reset-filters">조건 초기화</button><button type="submit" class="action" id="apply-filters">조건 적용 후 검색</button></div></form>'+
    '<div class="selection-line"><div id="count" aria-live="polite"></div>'+
    '<label class="page-selection">이 페이지 전체 선택<input type="checkbox" id="select-visible-results" onchange="selectVisibleResults(this.checked)"></label></div>'+
    '<div id="results"></div></section><div id="draft-slot">'+exportToolbar()+'</div></div>'+
    '<button id="open-draft" type="button" aria-haspopup="dialog"></button>';
}
function purchaseFacts(p){
  if(p.ex){
    const cost=p.importCost;
    const amount=cost?won(cost.unit):'일치 내역 미확인';
    const source=cost?'운영 업무자동화 · '+esc(cost.updated.slice(0,10))+' · 계산서 #'+cost.id:'운영 업무자동화 수입원가 계산 내역 기준';
    return '<div class="buyline'+(cost?' has-cost':'')+'"><small>단독 상품 매입가 · 개당 수입원가</small><strong>'+amount+'</strong><span class="basis">'+source+'</span></div>';
  }
  const source=p.purchaseSupplier?' · '+esc(p.purchaseSupplier):'';
  const label='<small>업체 매입가'+source+'</small>';
  if(p.purchaseCost!=null){
    return '<div class="buyline has-cost">'+label+'<strong>'+won(p.purchaseCost)+'</strong><span class="basis">'+esc(p.costBasis||'부가세 포함 · 배송비 제외')+'</span></div>';
  }
  const basis=p.ex?'<span class="basis">15% 제안가 '+won(p.base)+' · 역산 기준 '+won(Math.round(p.base*85)/100)+'</span>':'';
  return '<div class="buyline">'+label+'<strong class="uncertain">실매입가 미확인</strong>'+basis+'</div>';
}
function shippingFacts(p){
  const perUnit=Number.isFinite(p.carton)&&p.qty>0?p.carton/p.qty:null;
  const split=perUnit==null?'확인 필요':Number.isInteger(perUnit)?won(perUnit):'약 '+won(Math.round(perUnit));
  const singleNote=p.individualBundle!=null?'배송·포장 포함 매입가 '+won(p.individualBundle):'제품 1개 배송 기준';
  const boxNote=p.cartonFallback?'계산 시 개별 운임 적용':'개당 '+split;
  const carton=p.cartonFallback?'별도 요금 미기재':won(p.carton)+' / 박스';
  return '<dl class="shippingfacts"><div class="carton-count"><dt>카톤 입수량</dt><dd>'+(p.qty?p.qty+'개 / 박스':'확인 필요')+'</dd></div><div><dt>'+ (p.individualBundle!=null?'개별배송·포장비':'개별배송비')+'</dt><dd>'+won(p.individual)+' / 건<small>'+singleNote+'</small></dd></div>'+
    '<div><dt>카톤배송비</dt><dd>'+carton+'<small>'+boxNote+'</small></dd></div></dl>';
}


let photoIndex=0;
const unavailablePhotos=new Set();
function photoSource(src){
  return src?.startsWith('/api/product-search/')?src.replace(/\/thumb$/,''):src;
}
function galleryFor(p){
  const main=(p.mainFiles||[]).map(src=>({src,label:'메인 이미지'}));
  const entries=[...main,{src:p.photo,label:'제품 사진'},...(p.gallery||[])];
  const unique=new Map();
  for(const entry of entries){
    const src=photoSource(entry.src);
    if(src&&!unavailablePhotos.has(src)&&!unique.has(src))unique.set(src,{src,label:entry.label});
  }
  return [...unique.values()];
}
function thumbSource(src){return src.startsWith('/api/product-search/')?src+'/thumb':src}
function resultImage(i){
  const src=galleryFor(products[i])[0]?.src;
  return src?'<img class="thumb" loading="lazy" decoding="async" src="'+esc(thumbSource(src))+'" onerror="photoFailed(this,'+i+')" alt="">':'<span class="thumb" aria-label="사진 미등록"></span>';
}
function photoFailed(image,i){
  if(!image.isConnected)return;
  const failed=image.getAttribute('src'), original=photoSource(failed);
  if(!original)return;
  if(failed!==original){image.src=original;return}
  const product=products[i], selected=galleryFor(product)[photoIndex]?.src;
  unavailablePhotos.add(original);
  if(image.classList.contains('thumb'))image.outerHTML=resultImage(i);
  if(chosen!==i)return;
  const remaining=galleryFor(product);
  photoIndex=Math.max(0,remaining.findIndex(photo=>photo.src===selected));
  const area=$('product-detail')?.querySelector('.product-gallery');
  if(area)area.innerHTML=gallery(i);
  if(image.classList.contains('zoom-photo')){
    if(remaining.length)zoomPhoto(i);
    else $('dialog').close();
  }
}
function gallery(i){
  const product=products[i], photos=galleryFor(product), index=Math.min(photoIndex,photos.length-1);
  if(!photos.length)return '<div class="empty">등록된 상품 사진이 없습니다.</div><div class="photo-tools">'+downloadButton(i)+'</div>';
  const photo=photos[index], description=esc(product.name+' · '+photo.label);
  const buttons=photos.map((item,n)=>'<button type="button" data-photo="'+n+'" aria-label="'+esc(item.label)+' 보기" aria-pressed="'+(n===index)+'" onclick="selectPhoto('+i+','+n+')"><img loading="lazy" src="'+esc(thumbSource(item.src))+'" onerror="photoFailed(this,'+i+')" alt=""></button>').join('');
  return '<div class="photo-stage"><button class="photo-open" type="button" onclick="zoomPhoto('+i+')" aria-label="'+description+' 확대"><img src="'+esc(photo.src)+'" onerror="photoFailed(this,'+i+')" alt="'+description+'"></button>'+stateBadge(product,'name-state')+
    '<div class="photo-tools"><button type="button" onclick="zoomPhoto('+i+')">사진 확대</button>'+downloadButton(i)+'</div></div>'+
    (photos.length>1?'<div class="gallery-strip" role="group" aria-label="상품 사진 선택">'+buttons+'<span class="gallery-status" aria-live="polite">'+esc(photo.label)+' · '+(index+1)+' / '+photos.length+'</span></div>':'');
}
function selectPhoto(i,n){
  photoIndex=n;
  const area=document.querySelector('.product-gallery');
  area.innerHTML=gallery(i);
  area.querySelector('[data-photo="'+n+'"]').focus({preventScroll:true});
}
function zoomPhoto(i){
  const product=products[i], photos=galleryFor(product), photo=photos[Math.min(photoIndex,photos.length-1)];
  if(!photo)return;
  const label=esc(product.name+' · '+photo.label);
  $('dialogTitle').textContent=product.name+' · '+photo.label;
  $('modalContent').innerHTML='<img class="zoom-photo" src="'+esc(photo.src)+'" onerror="photoFailed(this,'+i+')" alt="'+label+'"><div class="zoom-actions">'+downloadButton(i)+'</div>';
  if(!$('dialog').open)$('dialog').showModal();
}
function chooseResult(i){
  photoIndex=0;
  chosen=i;
  previewIndex=i;
  renderPreview();
  const detail=$('product-detail');
  $('detail-content').innerHTML=listDetail(i);
  $('detail-select').onclick=()=>toggleResultSelection(i,!proposalSelection.has(products[i].code));
  updateDetailSelection();
  if(!detail.open){
    if(detail.parentElement===$('draft-slot'))detail.show();
    else detail.showModal();
  }
  $('detail-content').scrollTop=0;
  refreshStock();
}

function updateDetailSelection(){
  const p=products[chosen], on=proposalSelection.has(p.code);
  $('detail-select').textContent=on?'목록에서 빼기':'+ 제안에 담기';
  $('detail-deal').textContent=negotiation.saved.has(products[chosen].code)?'네고 수정':'네고 계산';
  $('return-draft').textContent=proposalSelection.size?'제안 상품 '+proposalSelection.size+'개 · 조건 보기 ›':'제안 조건 보기 ›';
  $('detail-select').setAttribute('aria-pressed',String(on));
}
function displayedSupplyPrice(p){
  const amount=catalogPrice(p),quote=p.soilbridgeQuote;
  const note=quote?.note?'<div class="quote-note">'+esc(quote.note)+'</div>':'';
  const money=Number.isFinite(amount)?amount.toLocaleString('ko-KR')+'<small>원</small>':'확인 필요';
  return '<div class="quoted-unit"><small>A(15%) · 배송비 제외</small>'+
    '<div class="quote-price">'+money+'</div>'+note+'</div>';
}
function proposalRates(p){
  const rates=quoteMargin.presets.map(rate=>[rate,null]);
  if(margin!==null&&marginBasis)rates.push([margin,marginBasis]);
  const rows=rates.map(([m,basis])=>{
    const label=quoteMargin.label(m,basis);
    const cells=['제외','개별','카톤'].map(d=>{
      const isSelected=m===margin && basis===(marginBasis||null) && d===ship;
      const value=won(price(p,m,d,basis));
      return '<td'+(isSelected?' class="currentprice" aria-label="선택한 조건 '+label+' '+shippingLabel(d)+' '+value+'"':'')+'>'+value+'</td>';
    }).join('');
    return '<tr><th scope="row">'+label+'</th>'+cells+'</tr>';
  }).join('');
  return (
    '<div class="pricetable"><table aria-label="구간 및 배송 방식별 개당 공급가"><thead><tr><th scope="col">적용 구간</th><th scope="col">배송비 제외</th><th scope="col">개별배송 포함</th><th scope="col">카톤배송 포함</th></tr></thead><tbody>'+rows+'</tbody></table></div>');
}
function listDetail(i){
  const p=products[i];
  return '<div class="detail"><div class="product-gallery">'+gallery(i)+'</div><div class="detail-body">'+
    '<div class="product-controls"><div class="product-meta">'+esc(p.brand)+' '+tagged(p)+'</div>'+editButton(i)+'</div><h2>'+stateBadge(p,'name-state')+esc(displayName(p))+'</h2><p class="detailsub">'+esc([p.purchaseSupplier,p.model,p.code,statusLine(p)].filter(Boolean).join(' · '))+'</p>'+
    categoryLine(i)+'<div class="price-summary">'+purchaseFacts(p)+displayedSupplyPrice(p)+'</div>'+
    '<section class="st-summary" aria-label="최근 확인 재고"><div id="stock-summary">재고 확인 중…</div>'+
    '<button type="button" aria-haspopup="dialog" onclick="openStock('+i+')">재고 기록 · 이력</button></section>'+
    '<section class="freight-info"><h3>배송비 · 카톤 입수량</h3>'+shippingFacts(p)+'</section>'+
    negotiation.channelTable(p,i)+'</div></div>';
}
const proposalSelection=new Map();
window.catalogSelection=()=>({codes:[...proposalSelection.keys()], grade:({10:'S',15:'A',20:'B'})[margin]});
let visibleResults=[], exportBusy=false;
let previewIndex=null;

function exportToolbar(){
  return '<aside id="draft" aria-label="제안서 구성"><div class="draft-heading"><i class="ico document"></i>'+
    '<h2 id="proposal-selection-count" aria-live="polite"></h2><button type="button" id="inquire-draft">업체 문의</button><button type="button" id="clear-proposal-selection">전체 해제</button></div>'+
    '<div id="proposal-items"></div>'+priceFilterBar()+
    '<section id="price-preview" aria-label="단가 미리보기" hidden>'+
    '<div class="preview-top"><h3>단가 미리보기</h3><button type="button" id="preview-deal" class="deal-link" aria-haspopup="dialog">네고 계산</button><button type="button" id="preview-add">+ 담기</button></div>'+
    '<div id="preview-body" role="status" aria-atomic="true"></div><div id="preview-carton"></div>'+
    '<details id="preview-rates"><summary>구간별·배송 방식별 단가 보기</summary><div id="preview-table"></div></details></section>'+
    '<div class="draft-footer"><p id="proposal-export-status" role="status"></p>'+
    '<button type="button" id="make-proposal" aria-haspopup="dialog"><i class="ico document"></i>제안서 만들기<i class="ico forward"></i></button></div></aside>';
}

function exportBasis(rate=margin,basis=marginBasis){
  if(rate===null)return '마진율 입력 필요';
  return quoteMargin.label(rate,basis)+' · '+(ship==='제외'?'배송비 제외':shippingLabel(ship)+' 포함');
}

function resultAmount(p){
  return won(catalogPrice(p));
}

function revealPreview(){
  const panel=$('price-preview');
  if(!panel.hidden&&panel.offsetWidth)panel.scrollIntoView({block:'nearest'});
}

function showDraft(){
  if($('product-detail').open)$('product-detail').close();
  const mobile=$('mobile-draft');
  if($('open-draft').offsetWidth&&!mobile.open)mobile.showModal();
}

function previewResult(i){
  previewIndex=i;
  renderPreview();
  showDraft();
  revealPreview();
}

function renderPreview(){
  const panel=$('price-preview'), add=$('preview-add'), body=$('preview-body');
  const p=products[previewIndex];
  for(const button of document.querySelectorAll('[data-preview]')){
    const i=Number(button.dataset.preview);
    button.setAttribute('aria-pressed',String(i===previewIndex));
  }
  panel.hidden=!p;
  if(!p){body.replaceChildren();$('preview-table').replaceChildren();$('preview-carton').replaceChildren();return}
  $('preview-table').innerHTML=proposalRates(p);
  const selected=proposalSelection.has(p.code);
  $('preview-deal').disabled=margin===null;
  $('preview-deal').textContent=negotiation.saved.has(p.code)?'네고 수정':'네고 계산';
  add.disabled=selected||margin===null;
  add.textContent=selected?'담은 상품':'+ 담기';
  const title=esc(displayName(p));
  const applied=negotiation.saved.get(p.code);
  const amount=applied?.amount??price(p);
  $('preview-carton').innerHTML=(applied?.delivery??ship)==='카톤'&&Number.isFinite(amount)&&Number.isInteger(p.qty)&&p.qty>0&&!p.cartonFallback
    ?'<small class="carton-total">1카톤 ('+p.qty+'개) 합계 '+won(amount*p.qty)+'</small>':'';
  if(applied){
    body.innerHTML='<strong class="preview-name" title="'+title+'">'+title+'</strong>'+
      '<div class="preview-math">협의가 적용 · '+shippingLabel(applied.delivery)+' · '+negotiation.taxLabel(applied.vat)+'</div>'+
      '<div class="preview-prices"><div><span>기존 책정가</span><b>'+won(applied.amount+applied.difference)+'</b></div>'+
      '<div class="preview-current"><span>협의가</span><b>'+won(applied.amount)+'</b></div>'+
      '<div><span>개당 이익</span><b>'+won(Math.round(applied.profit))+'</b></div></div>';
    return;
  }
  const goods=merchandise(p,margin,marginBasis);
  const lines=[];
  if(margin===null)lines.push('마진율을 입력해 주세요.');
  else if(!goods)lines.push('기준 원가 확인 필요');
  else{
    const gain=(margin===15&&marginBasis!=='sale'?catalogPrice(p):goods.amount/goods.denominator)-goods.cost;
    lines.push((goods.quote?'역산 원가 ':'원가 ')+won(Math.round(goods.cost)),
      '마진액 '+won(Math.round(gain)));
    if(ship==='개별'&&!p.individualBlocked&&Number.isFinite(p.individual))lines.push('배송비 '+won(p.individual));
    if(ship==='카톤'&&Number.isFinite(price(p))){
      const fee=p.carton===0?0:p.carton/p.qty;
      lines.push((p.cartonFallback?'개별 운임 적용 ':'개당 운임 ')+won(Math.round(fee)));
    }
  }
  const prices=['제외','개별','카톤'].map(d=>{
    const value=margin===null?'—':won(price(p,margin,d));
    return '<div'+(ship===d?' class="preview-current"':'')+'><span>'+shippingLabel(d)+'</span><b>'+value+'</b></div>';
  }).join('');
  const outOfRange=margin!==null&&!visibleResults.includes(previewIndex)&&targetRangeLabel()&&!inPriceAndStock(p);
  body.innerHTML='<strong class="preview-name" title="'+title+'">'+title+'</strong>'+
    '<div class="preview-math">'+lines.join(' · ')+'</div>'+
    '<div class="preview-prices">'+prices+'</div>'+
    (outOfRange?'<small>현재 목표가 범위 밖의 상품입니다.</small>':'');
}

function draftItem(i){
  const p=products[i], title=esc(displayName(p));
  const deal=negotiation.saved.get(p.code);
  const applied=deal?'<span class="draft-deal">협의가 · '+negotiation.taxLabel(deal.vat)+' · '+shippingLabel(deal.delivery)+'</span>':'';
  return '<div class="draft-item"><button type="button" class="draft-show" onclick="chooseResult('+i+')" aria-haspopup="dialog">'+
    photo(p,i)+'<span><b>'+stateBadge(p,'name-state')+title+'</b><small>'+won(deal?.amount??price(p))+'</small>'+applied+
    '<span class="item-id">'+esc(p.model||p.code)+'</span></span></button>'+
    '<button type="button" class="deal-link" onclick="negotiation.open('+i+')" aria-haspopup="dialog">'+(deal?'네고 수정':'네고')+'</button>'+
    '<button type="button" data-remove="'+i+'" aria-label="'+title+' 선택 해제"><i class="ico remove"></i></button></div>';
}

function updateSelectionControls(){
  const count=proposalSelection.size, label='제안 상품 '+count.toLocaleString('ko-KR')+'개';
  $('supplier-download').disabled=exportBusy;
  $('proposal-selection-count').textContent=label;
  $('open-draft').textContent=label+' · 제안 조건 보기';
  $('clear-proposal-selection').hidden=!count;
  $('inquire-draft').hidden=!count;
  const disabled=exportBusy||!count||margin===null;
  $('make-proposal').disabled=disabled;
  for(const button of document.querySelectorAll('[data-export]'))button.disabled=disabled;
  const all=$('select-visible-results');
  const selected=visibleResults.filter(i=>proposalSelection.has(products[i].code)).length;
  all.disabled=!visibleResults.length;
  all.checked=selected===visibleResults.length&&selected>0;
  all.indeterminate=selected>0&&selected<visibleResults.length;
  for(const check of document.querySelectorAll('[data-select-result]')){
    check.checked=proposalSelection.has(products[Number(check.dataset.selectResult)].code);
  }
  if($('product-detail').open)updateDetailSelection();
  renderPreview();
}

function renderDraft(){
  const list=$('proposal-items');
  const position=list.scrollTop;
  list.innerHTML=proposalSelection.size?Array.from(proposalSelection.values(),draftItem).join(''):
    '<div class="draft-empty">검색 결과의 A단가를 눌러 제안 조건별 금액을 확인하세요.</div>';
  list.scrollTop=position;
  updateSelectionControls();
}
function toggleResultSelection(index,on){
  const code=products[index].code;
  previewIndex=index;
  if(on)proposalSelection.set(code,index);
  else {proposalSelection.delete(code);negotiation.saved.delete(code)}
  $('proposal-export-status').textContent='';
  renderDraft();
  if(on)$('proposal-items').scrollTop=$('proposal-items').scrollHeight;
}

function selectVisibleResults(on){
  for(const index of visibleResults){
    const code=products[index].code;
    if(on)proposalSelection.set(code,index);
    else {proposalSelection.delete(code);negotiation.saved.delete(code)}
  }
  $('proposal-export-status').textContent='';
  renderDraft();
}

function bindDraft(){
  const detail=$('product-detail'), slot=$('draft-slot');
  $('detail-deal').onclick=()=>negotiation.open(chosen);
  $('detail-ask').onclick=()=>inquiry.open([chosen]);
  $('inquire-draft').onclick=()=>inquiry.open([...proposalSelection.values()]);
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&detail.open&&detail.parentElement===slot&&!document.querySelector('dialog:modal')){
      event.preventDefault();
      detail.close();
    }
  });
  $('preview-deal').onclick=()=>negotiation.open(previewIndex);
  $('preview-add').onclick=()=>{
    if(previewIndex!==null&&!proposalSelection.has(products[previewIndex].code)){
      toggleResultSelection(previewIndex,true);
    }
  };
  $('proposal-items').onclick=event=>{
    const button=event.target.closest('[data-remove]');
    if(!button)return;
    const index=[...$('proposal-items').querySelectorAll('[data-remove]')].indexOf(button);
    toggleResultSelection(Number(button.dataset.remove),false);
    const remaining=$('proposal-items').querySelectorAll('[data-remove]');
    (remaining[index]||remaining[remaining.length-1]||$('margin')).focus({preventScroll:true});
  };
  $('clear-proposal-selection').onclick=()=>{
    if(!confirm('담은 제안 상품을 모두 해제할까요?'))return;
    proposalSelection.clear();
    negotiation.saved.clear();
    $('proposal-export-status').textContent='';
    renderDraft();
    $('margin').focus();
  };
  $('make-proposal').onclick=()=>{
    $('format-summary').textContent=$('proposal-selection-count').textContent+' · 기본 '+exportBasis()+negotiation.summary();
    $('format-status').textContent='';
    $('proposal-dialog').showModal();
  };
  document.querySelectorAll('[data-export]').forEach(button=>{
    button.onclick=()=>exportSelection(button.dataset.export);
  });
  const mobile=$('mobile-draft');
  $('open-draft').onclick=showDraft;
  $('return-draft').onclick=event=>{event.preventDefault();showDraft()};
  const narrow=matchMedia('(max-width: 760px)');
  function placeDraft(){
    if(!narrow.matches&&mobile.open)mobile.close();
    if(detail.open)detail.close();
    (narrow.matches?mobile:slot).append($('draft'));
    (narrow.matches?document.body:slot).append(detail);
  }
  narrow.addEventListener('change',placeDraft);
  placeDraft();
}

let pendingCodes=[];
function addRecommendations(){
  if(!pendingCodes.length||!$('draft'))return;
  if($('product-detail').open)$('product-detail').close();
  const lookup=new Map(products.map((p,i)=>[p.code,i]));
  let added=0, missing=0;
  for(const code of pendingCodes){
    if(!lookup.has(code)){missing++;continue}
    if(!proposalSelection.has(code)){
      proposalSelection.set(code,lookup.get(code));
      added++;
    }
  }
  pendingCodes=[];
  renderDraft();
  $('proposal-export-status').textContent='추천 상품 '+added+'개 추가 · 중복 제외'+(missing?' · 조회 불가 '+missing+'개':'');
  if($('open-draft').offsetWidth&&!$('mobile-draft').open)$('mobile-draft').showModal();
  $('proposal-items').scrollTop=$('proposal-items').scrollHeight;
}
window.addEventListener('message',event=>{
  if(event.origin!==location.origin||event.source!==window.parent||window===window.parent)return;
  if(event.data?.type!=='catalog-add'||!Array.isArray(event.data.codes))return;
  pendingCodes=event.data.codes;
  addRecommendations();
});
function openSupplierDownload(){
  if(exportBusy)return;
  const dialog=$('supplier-dialog'),form=$('supplier-form'),name=$('supplier-name');
  const submit=$('supplier-submit'),status=$('supplier-status');
  // Snapshot all pages of the applied search. Never use or alter the proposal basket.
  const matches=dataRows().map(([p])=>p);
  const names=supplierNames(),matchedNames=new Set(matches.map(supplierLabel));
  form.reset();
  name.innerHTML='<option value="">업체 선택</option>'+categoryOptions(names,'');
  name.value=supplier||(matchedNames.size===1?supplierLabel(matches[0]):'');
  $('supplier-rate').innerHTML=quoteMargin.control('supplier-margin','이 파일의 마진율',margin,marginBasis);
  quoteMargin.bind('supplier-margin',ship);
  const fields=form.elements;
  let all=[],filtered=[];
  const selected=()=>fields.scope.value==='filtered'?filtered:all;
  const count=list=>list.length.toLocaleString('ko-KR')+'개';
  function refresh(){
    const rows=selected();
    const rate=quoteMargin.read('supplier-margin');
    const basis=quoteMargin.basis('supplier-margin')||null;
    $('supplier-basis').textContent=rate===null?quoteMargin.hint(basis):exportBasis(rate,basis);
    $('supplier-warning').hidden=fields.audience.value!=='internal';
    submit.disabled=!rows.length||exportBusy||rate===null;
    submit.textContent=(rows.length?count(rows)+' ':'')+'엑셀 다운로드';
    status.textContent=name.value&&!rows.length?'해당 업체의 검색 결과가 없습니다. 업체 전체를 선택하거나 검색 조건을 변경해 주세요.':'';
  }
  function changeSupplier(){
    all=name.value?products.filter(p=>supplierLabel(p)===name.value):[];
    filtered=name.value?matches.filter(p=>supplierLabel(p)===name.value):[];
    $('supplier-total').textContent=name.value?count(all):'';
    $('supplier-matches').textContent=name.value?count(filtered):'';
    fields.scope.value=filtered.length&&filtered.length<all.length?'filtered':'all';
    refresh();
  }
  form.onchange=e=>e.target===name?changeSupplier():refresh();
  form.oninput=e=>{if(e.target.id==='supplier-margin-custom')refresh()};
  form.onsubmit=async e=>{
    e.preventDefault();
    const rows=selected();
    if(exportBusy||!rows.length||!name.value)return;
    const payload={supplier:name.value,scope:fields.scope.value,audience:fields.audience.value,
      codes:rows.map(p=>p.code),tier:quoteMargin.read('supplier-margin'),marginBasis:quoteMargin.basis('supplier-margin'),delivery:ship};
    const type=payload.audience==='internal'?'내부 관리용':'거래처용';
    const summary=name.value+' · '+type+' '+count(rows)+' · '+quoteMargin.label(payload.tier,payload.marginBasis);
    const controls=[...form.querySelectorAll('select,input,button')].filter(c=>!c.disabled);
    controls.forEach(c=>c.disabled=true);
    status.textContent=$('proposal-export-status').textContent=summary+' 파일을 만드는 중입니다.';
    try{
      await downloadExport('xlsx',payload);
      dialog.close();
      $('proposal-export-status').textContent=summary+' 다운로드를 시작했습니다.';
    }catch(error){
      status.textContent=$('proposal-export-status').textContent=error.message;
    }finally{
      controls.forEach(c=>c.disabled=false);
    }
  };
  changeSupplier();
  dialog.showModal();
}

async function downloadExport(format,payload){
  exportBusy=true;updateSelectionControls();
  try{
    const response=await fetch('/api/product-search/export/'+format,{
      method:'POST',headers:{'Content-Type':'application/json','X-Workhub-Catalog':'1'},body:JSON.stringify(payload)
    });
    if(!response.ok||response.redirected){
      const error=await response.json().catch(()=>null);
      throw Error(error?.message||error?.error||'파일을 다운로드할 수 없습니다. 로그인 상태를 확인해 주세요.');
    }
    const file=await response.blob();
    const header=response.headers.get('Content-Disposition')||'';
    const encoded=header.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    const link=document.createElement('a');
    link.href=URL.createObjectURL(file);
    const fallback=payload.audience==='internal'?'내부관리용_매입가포함':'소일브릿지_상품제안서';
    link.download=encoded?decodeURIComponent(encoded):fallback+'.'+format;
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  }finally{
    exportBusy=false;updateSelectionControls();
  }
}

async function exportSelection(format){
  if(exportBusy||!proposalSelection.size||margin===null)return;
  const status=$('proposal-export-status');
  status.textContent=$('format-status').textContent='선택 상품 '+proposalSelection.size+'개의 파일을 만드는 중입니다.';
  try{
    await downloadExport(format,{codes:Array.from(proposalSelection.keys()),tier:margin,marginBasis,delivery:ship,...negotiation.payload()});
    $('proposal-dialog').close();
    status.textContent='다운로드를 시작했습니다.';
  }catch(error){
    status.textContent=$('format-status').textContent=error.message||'제안서를 다운로드할 수 없습니다.';
  }
}
let resultPage=0,lastCriteria='';
const pageSize=20;
function splitResults(list,pageCount){
  const buttons=list.map(([p,i])=>{
    const title=esc(displayName(p));
    return '<div class="result-product"><button type="button" class="listitem" aria-haspopup="dialog" title="상품 상세 보기" onclick="chooseResult('+i+')">'+photo(p,i)+
      '<span class="listname"><b>'+stateBadge(p,'name-state')+title+'</b><small>'+esc(supplierLabel(p))+'</small><small hidden data-stock-index="'+i+'"></small></span></button>'+
      '<button type="button" class="singleprice" data-preview="'+i+'" title="'+title+' 단가 미리보기" aria-controls="price-preview" onclick="previewResult('+i+')">'+
      '<small>A · 배송비 제외 <span aria-hidden="true">›</span></small><b>'+resultAmount(p)+'</b></button>'+
      '<label class="result-selection" title="제안 상품 선택 또는 해제"><input type="checkbox" data-select-result="'+i+'" aria-label="'+title+' 제안 상품 선택" onchange="toggleResultSelection('+i+',this.checked)"><i class="ico"></i></label></div>';
  }).join('');
  const pagination=pageCount>1?'<div class="result-pages"><button '+(resultPage===0?'disabled':'')+' onclick="turnPage(-1)">이전</button><span>'+(resultPage+1)+' / '+pageCount+' 페이지</span><button '+(resultPage+1>=pageCount?'disabled':'')+' onclick="turnPage(1)">다음</button></div>':'';
  return '<div class="stack">'+buttons+'</div>'+pagination;
}
function turnPage(change){
  resultPage+=change;
  renderResults();
  document.querySelector('.listitem')?.focus({preventScroll:true});
}

function renderResults(refreshDraft=false,keepPreview=false){
  const list=dataRows(), target=targetRangeLabel();
  const applied=[groupFilter,subFilter,ex?'단독 상품':'',stockFilter,target].filter(Boolean);
  $('count').innerHTML='검색 결과 <b>'+list.length.toLocaleString('ko-KR')+'개</b>'+(applied.length?' · '+applied.map(esc).join(' · '):'');
  const criteria=JSON.stringify([query,supplier,groupFilter,subFilter,ex,minPrice,maxPrice,stockFilter]);
  if(criteria!==lastCriteria){resultPage=0;lastCriteria=criteria}
  const pageCount=Math.ceil(list.length/pageSize);
  resultPage=Math.max(0,Math.min(resultPage,pageCount-1));
  const page=list.slice(resultPage*pageSize,(resultPage+1)*pageSize);
  visibleResults=page.map(([,i])=>i);
  if(previewIndex===null||(!keepPreview&&!visibleResults.includes(previewIndex)))previewIndex=visibleResults[0]??null;
  $('results').innerHTML=page.length?splitResults(page,pageCount):
    '<p class="empty">검색 결과가 없습니다. 검색어나 적용한 조건을 변경해 보세요.</p>';
  if($('product-detail').open)$('detail-content').innerHTML=listDetail(chosen);
  refreshStock();
  // Typing a search or changing pages should not reload the draft's images or disturb its scroll position.
  if(refreshDraft)renderDraft();
  else updateSelectionControls();
}

function search(){
  $('main').innerHTML=topbar();
  $('stock-open').onclick=()=>openStock();
  bindSearchFilters();
  bindDraft();
  if(window!==window.parent)$('mail-request').onclick=event=>{
    event.preventDefault();
    window.parent.postMessage({type:'catalog-switch'},location.origin);
  };
  $('query').oninput=e=>{query=e.target.value;renderResults()};
  $('keyword-search').onsubmit=e=>{e.preventDefault();query=$('query').value;renderResults()};
  renderResults(true);
  addRecommendations();
}
async function loadCatalog(){
  const main=$('main');
  main.innerHTML='<p class="empty catalog-load" role="status">상품 목록을 불러오는 중입니다.</p>';
  try{
    const response=await fetch('/api/product-search/data');
    if(response.status===401){
      main.innerHTML='<p class="empty">로그인이 필요합니다. <a href="/login" target="_top">다시 로그인</a></p>';
      return;
    }
    const data=await response.json();
    if(!response.ok)throw Error(data.message||'상품 목록을 불러오지 못했습니다.');
    window.catalogEditable=data.editable;
    products.push(...data.items);
    search();
  }catch(error){
    const message=document.createElement('p');
    message.textContent=error.message;
    const retry=document.createElement('button');
    retry.textContent='다시 불러오기';
    retry.onclick=loadCatalog;
    main.replaceChildren(message,retry);
  }
}
function findStock(text){
  const indices=new Set(searchRows(text,products).map(([,i])=>i));
  const term=normalizeSearch(text);
  if(term)products.forEach((p,i)=>{if(normalizeSearch(supplierLabel(p)).includes(term))indices.add(i)});
  return [...indices];
}
let stockPanel,stockTimer;
function openStock(i){
  if(window.parent!==window&&parent.salesMobile)return parent.salesMobile.openTool('stock',i===undefined?[]:[i]);
  if(!stockPanel){
    const byCode=new Map(products.map((p,n)=>[p.code,n]));
    stockPanel=sharedStock.panel({
      get:n=>({...products[n],supplier:supplierLabel(products[n])}),find:findStock,
      lookup:code=>byCode.get(code),saved:()=>refreshStock(true),
      ask:n=>{
        inquiry.open([n]);
        const boxes=document.querySelectorAll('#ask-dialog .ask-options input');
        for(const box of boxes)box.checked=box.value==='재고';
        boxes[0].dispatchEvent(new Event('input',{bubbles:true}));
      }
    });
  }
  stockPanel.open(i);
}
function stockQuery(){
  if(!products.length||window.frameElement?.getClientRects().length===0)return null;
  const codes=new Set(visibleResults.map(i=>products[i].code));
  if($('product-detail').open)codes.add(products[chosen].code);
  if(!codes.size)return null;
  const params=new URLSearchParams({latest:'1'});
  for(const code of codes)params.append('code',code);
  return '?'+params;
}
function paintStock(rows,failed=false){
  const latest=new Map(rows.map(r=>[r.code,r]));
  for(const el of document.querySelectorAll('[data-stock-index]')){
    const r=latest.get(products[el.dataset.stockIndex].code);
    el.hidden=!r;
    if(!r)continue;
    el.className=sharedStock.warning(r)?'st-zero':'';
    el.textContent=(r.qty==null?'재고 안내 ':'확인 재고 ')+sharedStock.amount(r)+sharedStock.age(r);
    el.title=sharedStock.stamp(r);
  }
  const el=$('stock-summary');
  if(!el||!$('product-detail').open)return;
  const row=latest.get(products[chosen].code);
  if(!row){
    el.textContent=failed?'재고 갱신 실패 · 이력에서 다시 확인하세요.':'아직 확인한 재고가 없습니다.';
    return;
  }
  const text=(row.qty==null?'재고 안내 ':'확인 재고 ')+sharedStock.amount(row),when=sharedStock.stamp(row);
  if(el.dataset.record===String(row.id)&&el.dataset.when===when&&el.firstElementChild)return;
  const count=document.createElement('strong'),info=document.createElement('small');
  count.textContent=text;
  if(sharedStock.warning(row))count.className='st-zero';
  info.textContent=when;
  el.replaceChildren(count,info);
  if(row.note){
    const memo=document.createElement('span');
    memo.textContent=row.note;
    el.append(memo);
  }
  el.dataset.record=row.id;el.dataset.when=when;
}
const updateStock=sharedStock.watch(stockQuery,paintStock,()=>paintStock([],true));
function refreshStock(immediate=false){
  clearTimeout(stockTimer);
  if(immediate)updateStock(true);
  else stockTimer=setTimeout(()=>updateStock(true),180);
}
loadCatalog();
