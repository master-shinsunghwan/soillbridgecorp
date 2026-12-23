'use strict';
const ic = name => '<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="/static/e-catalog/icons.svg#'+name+'"/></svg>';
for (const el of document.querySelectorAll('[data-i]')) el.outerHTML=ic(el.dataset.i);
const draft=location.href==='about:srcdoc' && window.frameElement?.ecPreview;
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const money = n => Number.isFinite(n) ? n.toLocaleString('ko-KR') + '원' : '확인 필요';
const singleFee = p => p.singleBlocked ? '개별 불가' : money(p.single);
const packSize = p => Number.isInteger(p.pack) && p.pack > 0 ? p.pack.toLocaleString('ko-KR')+'개' : '확인 필요';
function deliveryInfo(p) {
  return `<dl class="delivery-info" aria-label="배송 조건">
    <div><dt>개별 택배비</dt><dd>${singleFee(p)}</dd></div>
    <div><dt>박스 입수량</dt><dd>${packSize(p)}</dd></div>
    <div><dt>카톤 택배비</dt><dd>${money(p.carton)}</dd></div>
    ${Number.isFinite(p.bundle)?'<div><dt>합포 택배비</dt><dd>'+money(p.bundle)+'</dd></div>':''}
  </dl>`;
}
const closed = p => ['품절','일시품절','단종'].includes(p.status);
const root = location.pathname + '/';
const pageSize = 36;
let info, items, byCode, grade, favorite, basket, compare, page, savedOnly, toastTimer, generation=0, preview=0;
const priceLabel=()=>info.options.length===1?'공급 단가':'단가 '+grade;
const price = p => p.prices[grade];
const imageTag = (p,kind,alt,index=0) =>
  `<img draggable="false" decoding="async" data-photo="${esc(p.code)}" data-kind="${kind}" data-index="${index}" alt="${esc(alt)}">`;
const photo = p => p.photo ? imageTag(p,'thumb',p.name) : '사진 준비 중';
const tag = p => '<span class="tag '+(closed(p)?'sold':'')+'">'+esc(p.status==='미확인'?'재고 확인':p.status)+'</span>';
const warning = p => p.restriction ? '<p class="warning">'+esc(p.restriction)+'</p>' : '';
const storageKey = () => 'sb-catalog'+root+grade+(info.version?'-v'+info.version:'');
function notify(text) {
  clearTimeout(toastTimer);
  $('notice').textContent=text;
  $('notice').hidden=false;
  toastTimer=setTimeout(()=>$('notice').hidden=true,3400);
}
function clearView(message) {
  stopWatch();
  conceal(false);
  generation++;preview++;
  info=items=byCode=grade=favorite=basket=compare=null;
  lazyPhotos.disconnect();
  disposePhotos(document);
  $('zoom').close(); $('panel').close();
  for(const id of ['title','contact','company','expiry','grid','category','grade','pages','content','total','count','nav','thumbs','qty','pieces','favorites','compare','notice'])$(id).replaceChildren();
  $('large').removeAttribute('src');
  delete $('large').dataset.photo;
  delete $('thumbs').dataset.key;
  $('panel-title').textContent='';
  $('q').value='';$('min').value='';$('max').value='';
  $('notice').hidden=true;
  document.querySelector('header .brand').replaceChildren();
  $('catalog').hidden=true;$('gate').hidden=false;
  $('error').textContent=message;
  $('unlock').reset();
}
async function api(action, data, signal) {
  const endpoint=draft && action==='image'?'/api/e-catalog/image':root+action;
  const headers=info&&!draft?{'X-Catalog-Version':String(info.version)}:{};
  const response=await fetch(endpoint, data?{
    method:'POST',signal,cache:'no-store',headers:{...headers,'Content-Type':'application/json','X-Workhub-Catalog':'1'},body:JSON.stringify(data)
  }:{signal,headers,cache:'no-store'});
  if (!response.ok) {
    const message=(await response.json().catch(()=>({}))).error || '자료를 가져올 수 없습니다.';
    if (!signal?.aborted && [401,403].includes(response.status) && info)clearView(message);
    throw Error(message);
  }
  if(action==='image' && response.status===202)return null;
  return ['xlsx','pptx','image','logo'].includes(action)?response.blob():response.status===204?null:response.json();
}
// Buyer media is loaded in the current session only. Nothing is persisted in the cart.
const pendingPhotos=new Map();
const lazyPhotos=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
    if(!isIntersecting)continue;
    lazyPhotos.unobserve(target);
    if(target.isConnected)loadPhoto(target);
  }
},{rootMargin:'280px 0px'});
function releasePhoto(el){
  const task=pendingPhotos.get(el);
  if(task){
    task.abort();
    pendingPhotos.delete(el);
  }
  if(el.src.startsWith('blob:')&&!el.dataset.shared)URL.revokeObjectURL(el.src);
  delete el.dataset.shared;
}
function disposePhotos(container){
  for(const el of container.querySelectorAll('img[data-photo]')){
    lazyPhotos.unobserve(el);
    releasePhoto(el);
  }
}
function replacePhotos(container,markup){
  disposePhotos(container);
  container.innerHTML=markup;
  for(const el of container.querySelectorAll('img[data-photo]')){
    if(el.dataset.kind==='detail'&&el.dataset.index==='0')loadPhoto(el);
    else lazyPhotos.observe(el);
  }
}
async function loadPhoto(el){
  releasePhoto(el);
  const {photo:code,kind,index}=el.dataset;
  el.draggable=false;
  el.removeAttribute('src');
  if(draft && kind==='logo'){el.src=draft.logo;return;}
  const task=new AbortController();
  pendingPhotos.set(el,task);
  const detailButton=el.closest('.detail-pic');
  if(detailButton){
    detailButton.setAttribute('aria-busy','true');
    detailButton.dataset.loading='상세 이미지를 불러오고 있습니다…';
  }
  const slow=detailButton?setTimeout(()=>{
    if(!task.signal.aborted&&detailButton.isConnected&&detailButton.hasAttribute('aria-busy')){
      detailButton.dataset.loading='사진 전송이 지연되고 있습니다. 잠시 기다려 주세요.';
    }
  },4500):null;
  try{
    const payload=kind==='logo'?{}:{code,kind,index:Number(index)};
    if(draft)payload.company=draft.company;
    let blob;
    const deadline=Date.now()+150000;
    do{
      if(task.signal.aborted||!el.isConnected)return;
      blob=await api(kind==='logo'?'logo':'image',payload,task.signal);
      if(blob)break;
      if(kind!=='detail'||Date.now()>=deadline)throw Error('사진 대기 시간 초과');
      await new Promise(resolve=>setTimeout(resolve,1200));
    }while(true);
    if(task.signal.aborted||!el.isConnected)return;
    const url=URL.createObjectURL(blob);
    el.onload=el.onerror=()=>{
      clearTimeout(slow);
      if(detailButton){
        detailButton.removeAttribute('aria-busy');
        delete detailButton.dataset.loading;
      }
      if(!el.closest('[data-image]'))URL.revokeObjectURL(url);
      el.onload=el.onerror=null;
    };
    el.src=url;
  }catch{
    clearTimeout(slow);
    if(!task.signal.aborted&&el.isConnected)el.dispatchEvent(new Event('error'));
  }finally{
    if(pendingPhotos.get(el)===task)pendingPhotos.delete(el);
  }
}
// Leave editing, ordinary text copying, accessible buttons and pinch-to-zoom intact.
document.addEventListener('contextmenu',event=>{
  if(!event.target.closest('input,textarea,select,[contenteditable=true]'))event.preventDefault();
},true);
document.addEventListener('dragstart',event=>{
  if(event.target.closest('img,.photo,.detail-pic,#canvas'))event.preventDefault();
},true);
document.addEventListener('keydown',event=>{
  if((event.ctrlKey||event.metaKey)&&event.key?.toLowerCase()==='s')event.preventDefault();
},true);
function save() {
  if(draft)return;
  try {
    localStorage.setItem(storageKey(),JSON.stringify({favorite:[...favorite],lines:[...basket.values()]}));
  } catch { notify('이 기기에 관심상품과 견적함을 저장할 수 없습니다.'); }
}
function restore() {
  basket=new Map(); compare=new Set();favorite=new Set();
  if(draft)return;
  try {
    const saved=JSON.parse(localStorage.getItem(storageKey())||'{}');
    for(const code of saved.favorite||[])if(byCode.has(code))favorite.add(code);
    for(const line of saved.lines||[]) {
      const p=byCode.get(line.code);
      if(p&&!closed(p)&&Number.isInteger(line.qty)&&line.qty>0&&line.qty<=99999&&
         ['개별','합포','카톤','협의'].includes(line.method))basket.set(line.code,line);
    }
  } catch { /* Storage is optional. */ }
}
async function load() {
  const ticket=++generation;
  const result=draft || await api('data');
  if(ticket!==generation)return;
  info=result;items=info.items;
  if(!draft)resumeView();
  byCode=new Map(items.map(p=>[p.code,p]));
  $('gate').hidden=true;$('catalog').hidden=false;
  $('company').textContent=info.company+' 전용';
  const brand=document.querySelector('header .brand');
  disposePhotos(brand);
  brand.innerHTML='<span class="mark">SB</span>소일브릿지<em>전자카탈로그</em>';
  if(draft){$('refresh').hidden=$('lock').hidden=true;$('basket').disabled=true;}
  if(info.logo){
    const logo=new Image();
    logo.alt=info.title;
    logo.dataset.photo='';logo.dataset.kind='logo';
    brand.replaceChildren(logo);
    loadPhoto(logo);
  }
  $('title').textContent=info.title;
  $('contact').textContent='담당  '+info.contact+'  ';
  if(info.phone){
    const phone=document.createElement('a');
    phone.href='tel:'+info.phone.replace(/[^0-9+]/g,'');phone.textContent=info.phone;
    $('contact').append(phone);
  }
  $('expiry').textContent='열람 기간  '+info.until_day+'까지';
  if(!grade || !info.options.includes(grade))grade=info.options[0];
  $('grade').parentElement.hidden=info.options.length===1;
  $('grade').innerHTML=info.options.length===1?'':[...info.options].map(g=>`<button data-grade="${g}" aria-label="단가 ${g}">단가 ${g}</button>`).join('');
  const counts=new Map();
  for(const item of items)counts.set(item.category,1+(counts.get(item.category)||0));
  const cats=[...counts.keys()].sort((a,b)=>a.localeCompare(b,'ko'));
  $('category').replaceChildren(new Option('전체 분류',''),...cats.map(c=>new Option(c,c)));
  const popular=cats.sort((a,b)=>counts.get(b)-counts.get(a));
  $('nav').innerHTML=['',...popular].map(c=>`<button data-cat="${esc(c)}">${esc(c||'전체')}</button>`).join('');
  restore();reset();
}
function reset() {
  for(const key of ['q','min','max','category','tax','sort'])$(key).value='';
  $('available').checked=false;savedOnly=false;render();
}
function toolbar() {
  const lines=[...basket.values()];
  const amount=lines.some(l=>price(byCode.get(l.code))==null) ? null :
    lines.reduce((sum,l)=>sum+price(byCode.get(l.code))*l.qty,0);
  $('total').textContent=money(amount);
  $('qty').textContent=basket.size+'종';
  $('pieces').textContent=lines.reduce((sum,l)=>sum+l.qty,0).toLocaleString('ko-KR')+'개 선택';
  const thumbs=lines.slice(0,3).map(line=>byCode.get(line.code));
  const thumbKey=JSON.stringify([generation,...thumbs.map(p=>p.code)]);
  if($('thumbs').dataset.key!==thumbKey){
    replacePhotos($('thumbs'),thumbs.map(photo).join(''));
    $('thumbs').dataset.key=thumbKey;
  }
  for(const btn of $('grade').children){
    btn.classList.toggle('chosen',btn.dataset.grade===grade);
    btn.setAttribute('aria-pressed',btn.dataset.grade===grade);
  }
  $('compare').textContent='비교 '+compare.size+' / 3';
  $('compare').disabled=compare.size<2;
  $('favorites').innerHTML=ic('Heart')+'관심상품 '+favorite.size;
  $('favorites').classList.toggle('on',savedOnly);
  $('favorites').setAttribute('aria-pressed',savedOnly);
}
function addButton(p) {
  if(draft)return '<button disabled>미리보기</button>';
  return `<button class="primary ${basket.has(p.code)?'chosen':''}" data-add="${esc(p.code)}" ${closed(p)?'disabled':''}>${closed(p)?esc(p.status):basket.has(p.code)?'견적함 보기':ic('Plus')+'담기'}</button>`;
}
function render(n=1) {
  page=n;
  const words=$('q').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const cat=$('category').value,tax=$('tax').value,sort=$('sort').value;
  const low=$('min').valueAsNumber, high=$('max').valueAsNumber;
  const list=items.filter(p=>{
    if(savedOnly&&!favorite.has(p.code)||$('available').checked&&closed(p)||cat&&cat!==p.category)return false;
    if(tax==='과세'&&!['부가세 포함','부가세 별도'].includes(p.tax)||tax==='면세'&&p.tax!=='면세')return false;
    if((!isNaN(low)||!isNaN(high))&&(price(p)==null||price(p)<low||price(p)>high))return false;
    if(!words.length)return true;
    const hay=[p.name,p.model,p.code,p.brand,p.spec,p.origin,p.sub].join(' ').toLowerCase();
    return words.every(word=>hay.includes(word));
  });
  if(sort)list.sort((a,b)=>price(a)==null?Number(price(b)!=null):price(b)==null?-1:(price(a)-price(b))*(sort==='asc'?1:-1));
  $('count').textContent=low>high?'최대 금액이 최소 금액보다 작습니다.':list.length.toLocaleString('ko-KR')+'개 상품';
  replacePhotos($('grid'),list.slice((page-1)*pageSize,page*pageSize).map(p=>{
    const id=esc(p.code);
    const liked=favorite.has(p.code);
    return `<article class="item" data-product="${id}">
      <button class="photo" data-view="${id}" aria-label="${esc(p.name)} 상세보기">${photo(p)}</button>
      <button class="favorite ${liked?'on':''}" data-star="${id}" aria-label="관심상품" aria-pressed="${liked}">${ic('Heart')}</button>
      <div class="cardbody">
        <div class="row"><span class="maker">${esc(p.brand||p.category)}</span>${closed(p)?tag(p):''}</div>
        <button class="name" data-view="${id}">${esc(p.name||p.code)}</button>
        <div class="row cost"><b class="price">${money(price(p))}</b><small>${esc(p.tax)}</small></div>
        ${deliveryInfo(p)}
        <div class="actions"><label class="boxlabel"><input type="checkbox" data-compare="${id}" ${compare.has(p.code)?'checked':''}>비교</label>
          ${addButton(p)}</div>
      </div></article>`;
  }).join('')||'<p class="empty">조건에 맞는 상품이 없습니다.</p>');
  for(const b of $('nav').children)b.classList.toggle('selected',b.dataset.cat===cat);
  const count=Math.ceil(list.length/pageSize);
  $('pages').innerHTML=count<2?'':`<button data-page="${page-1}" ${page===1?'disabled':''}>이전</button>
    <input type="number" min="1" max="${count}" value="${page}" id="jump" aria-label="이동할 페이지"> / ${count}
    <button data-page="${page+1}" ${page===count?'disabled':''}>다음</button>`;
  if($('jump'))$('jump').onchange=e=>{if(e.target.value&&e.target.validity.valid)go(Number(e.target.value));};
  toolbar();
}
function panel(title,html) {
  $('panel-title').textContent=title;
  replacePhotos($('content'),html);
  if(!$('panel').open)$('panel').showModal();
  $('panel').scrollTop=0;
}
function detail(p) {
  const photos=Array.from({length:p.details},(_,i)=>`<button class="detail-pic" data-image="${esc(p.code)}" data-index="${i}" aria-label="상세 이미지 ${i+1} 확대">
    ${imageTag(p,'detail','상세 이미지 '+(i+1),i)}</button>`).join('');
  panel(p.name,`${photos?'<button id="jump-detail">상세 이미지 바로보기 · '+p.details+'장 ↓</button>':'<p class="guide">등록된 상세 이미지가 없습니다.</p>'}
    <div class="detail"><button class="photo" data-image="${esc(p.code)}" aria-label="대표 사진 확대" ${p.photo?'':'disabled'}>${p.photo?imageTag(p,'main','대표 사진'):'대표 사진 미등록'}</button>
    <div>${tag(p)}<b class="price">${money(price(p))}</b>
      <p>${esc([p.model,p.code,p.origin,p.tax].filter(Boolean).join(' · '))}</p>
      ${deliveryInfo(p)}
      ${warning(p)}${addButton(p)}</div></div>
      ${p.spec?'<h3>구성 및 상세 사양</h3><p class="copy">'+esc(p.spec)+'</p>':''}
      ${p.features?'<h3>상품 특징</h3><p class="copy">'+esc(p.features)+'</p>':''}
      <h3 id="detail-start">상세페이지 ${photos?'<small>사진을 누르면 확대됩니다</small>':''}</h3>
      ${photos||'<p class="muted">상품 상세 자료는 담당자에게 문의해 주세요.</p>'}`);
  if(photos)$('jump-detail').onclick=()=>$('detail-start').scrollIntoView({block:'start'});
}
function compareProducts() {
  const products=[...compare].map(code=>byCode.get(code));
  const rows=[['상품',p=>photo(p)+'<br>'+esc(p.name)],['모델',p=>esc(p.model)],['단가',p=>money(price(p))],
    ['세금',p=>esc(p.tax)],['개별 택배비',singleFee],['박스 입수량',packSize],
    ['카톤 택배비',p=>money(p.carton)],['합포 택배비',p=>money(p.bundle)],['상태',tag],
    ['조건',warning],['사양',p=>esc(p.spec)],['견적',addButton]];
  panel('상품 비교','<div class="scroll"><table>'+rows.map(([key,fn])=>'<tr><th>'+key+'</th>'+
    products.map(p=>'<td>'+fn(p)+'</td>').join('')+'</tr>').join('')+'</table></div>');
}

function openBasket() {
  const lineHtml=[...basket.values()].map(line=>{
    const p=byCode.get(line.code);
    return `<div class="line cart-row" data-code="${esc(p.code)}"><div><strong>${esc(p.name)}</strong>
      <p>${money(price(p))} · ${esc(p.tax)}</p>${deliveryInfo(p)}${warning(p)}</div>
      <div class="tools"><label>수량<input aria-label="수량" type="number" min="1" max="99999" value="${line.qty}"></label>
      <label>배송<select aria-label="배송 방식">${['개별','합포','카톤','협의'].map(m=>`<option ${line.method===m?'selected':''}>${m}</option>`).join('')}</select></label>
      <button data-remove="${esc(line.code)}">삭제</button></div>
      <span class="calculated"></span></div>`;
  }).join('');
  panel('견적 요청 목록 · '+priceLabel(),lineHtml?lineHtml+`
      <p class="guide">개별은 건별, 합포는 같은 상품 2개부터 한 카톤 이내, 카톤은 입수량의 배수로 계산합니다. 운임 또는 수량 조건이 불명확하면 확인이 필요합니다.</p>
      <div id="estimate" role="status"></div>
      <p class="guide">부가세 별도 상품의 세액과 지역 추가 운임은 미포함입니다. 재고·납기는 담당자에게 확인해 주세요.</p>
      <div class="tools quote-actions"><button id="print">인쇄 / PDF</button><button id="copy">견적 복사</button>
      <button id="xlsx">엑셀 제안서</button>${info.ppt?'<button id="pptx">PPT 제안서</button>':''}</div>
      <div class="inquiry quote-actions"><button id="kakao">${ic('MessageCircle')}카카오톡 문의</button><button class="primary" id="email">${ic('Mail')}메일 문의</button></div>
      <form id="reply-form" hidden>
        <label>회신받을 이메일<input type="email" id="reply" required maxlength="180" autocomplete="email" placeholder="name@example.com"></label>
        <small>위 상품과 수량, ${priceLabel()}를 담은 상품제안서가 소일브릿지 업무 메일로 전송됩니다.</small>
        <p id="mail-review" hidden role="status"></p>
        <div class="group"><button id="send" class="primary">발송 내용 확인</button>
        <button type="button" id="cancel-send" hidden>취소</button></div>
      </form>
      <p id="feedback" role="status"></p>`:'<p>담은 상품이 없습니다.</p>');
  if(!lineHtml)return;
  let timer;
  for(const row of $('content').querySelectorAll('.cart-row')){
    row.oninput=()=>{
      const qty=row.querySelector('input').valueAsNumber;
      clearTimeout(timer);preview++;
      setPending();
      if(!Number.isInteger(qty)||qty<1||qty>99999){
        $('estimate').textContent='1~99,999개 사이의 수량을 입력해 주세요.';return;
      }
      basket.set(row.dataset.code,{code:row.dataset.code,qty,method:row.querySelector('select').value});
      save();toolbar();
      timer=setTimeout(()=>{if($('estimate'))calculate();},350);
    };
  }
  calculate();
}
function setPending() {
  for (const button of $('content').querySelectorAll('.quote-actions button'))button.disabled=true;
  for (const label of $('content').querySelectorAll('.calculated'))label.textContent='';
  $('reply-form').hidden=true;
  $('estimate').textContent='최근 단가와 운임 확인 중…';$('feedback').textContent='';
}
function copyText(quote) {
  const rows=quote.rows.map(r=>[r.code,r.name,r.model,r.qty+'개',money(r.unit),r.tax,r.method+' 운임 '+money(r.fee),r.restriction].filter(Boolean).join(' / '));
  return [info.company+' · '+info.title+' · '+priceLabel()+' 견적 요청',...rows,
    '상품 '+money(quote.subtotal)+' / 운임 '+money(quote.charges)+' / 예상 합계 '+money(quote.total),
    '별도 세액·지역 추가 운임 미포함, 재고와 납기 확인 필요',info.contact+' '+info.phone,info.until_day+'까지'].join('\n');
}
async function copyInquiry(text, chat='', ticket=preview){
  const feedback=$('feedback');
  try {
    await navigator.clipboard.writeText(text);
    if(ticket!==preview)return;
    feedback.textContent=chat?'견적을 복사했습니다. 상담 채팅에 붙여 넣고 전송해 주세요. ':'견적을 복사했습니다. 카카오톡 대화방에 붙여 넣고 전송해 주세요.';
  }catch{
    if(ticket!==preview)return;
    const box=document.createElement('textarea');box.value=text;
    feedback.replaceChildren('견적을 복사해 대화방에 붙여 넣어 주세요.',box);box.select();
  }
  if(chat){
    const link=document.createElement('a');
    link.href=chat;link.target='_blank';link.rel='noopener noreferrer';link.textContent='카카오톡 상담 열기 ↗';
    feedback.append(link);
  }
}
function inquiries(payload,quote,ticket){
  const feedback=$('feedback'), text=copyText(quote);
  $('copy').onclick=()=>copyInquiry(text,'',ticket);
  $('kakao').onclick=async()=>{
    if(ticket!==preview)return;
    if(info.chat||!navigator.share)return copyInquiry(text,info.chat,ticket);
    feedback.textContent='공유할 앱에서 카카오톡과 대화방을 선택해 주세요.';
    try{
      await navigator.share({text});
      feedback.textContent='공유를 요청했습니다. 카카오톡에서 전송 여부를 확인해 주세요.';
    }catch(e){
      if(e.name==='AbortError')feedback.textContent='공유를 취소했습니다.';
      else await copyInquiry(text,'',ticket);
    }
  };
  $('email').onclick=()=>{
    $('reply-form').hidden=false;
    $('reply').focus();
    feedback.textContent='';
  };
  // Keep the access watcher running while the buyer reviews the message.
  function resetReview(){
    $('mail-review').hidden=$('cancel-send').hidden=true;
    $('send').textContent='발송 내용 확인';
  }
  resetReview();
  $('cancel-send').onclick=$('reply').oninput=resetReview;
  $('reply-form').onsubmit=async event=>{
    event.preventDefault();
    if(ticket!==preview||$('send').disabled||$('reply-form').hidden)return;
    const reply=$('reply').value.trim();
    const send=$('send');
    const review=$('mail-review');
    if(review.hidden || review.dataset.reply!==reply){
      review.dataset.reply=reply;
      review.textContent=info.company+' · '+priceLabel()+' · '+quote.rows.length+'종\n회신 주소 '+reply+'\n소일브릿지에 견적 문의 메일을 보낼까요?';
      review.hidden=$('cancel-send').hidden=false;
      send.textContent='견적 문의 보내기';
      return;
    }
    send.disabled=true;
    feedback.textContent='메일 발송 중…';
    try{
      await api('email',{...payload,reviewed:quote,reply});
      if(ticket!==preview)return;
      feedback.textContent='소일브릿지에 견적 문의 메일을 보냈습니다.';
      $('reply-form').hidden=true;
      $('email').disabled=true;
    }catch(e){
      feedback.textContent=e.message;send.disabled=false;
    }
  };
  $('send').disabled=false;
}
async function calculate(){
  const ticket=++preview;
  setPending();
  if([...$('content').querySelectorAll('.cart-row input')].some(input=>!input.value||!input.validity.valid)){
    $('estimate').textContent='상품별 수량을 확인해 주세요.';return;
  }
  const payload={grade,lines:[...basket.values()]};
  try{
    const quote=await api('quote',payload);
    if(ticket!==preview||!$('estimate'))return;
    const changed=quote.rows.some(r=>r.unit!==price(byCode.get(r.code)));
    if(changed){$('estimate').textContent='변경된 단가가 있습니다. 창을 닫고 새로고침해 주세요.';return;}
    $('content').querySelectorAll('.calculated').forEach((label,i)=>{
      const r=quote.rows[i]; label.textContent='상품 '+money(r.amount)+' · 운임 '+money(r.fee);
    });
    $('estimate').textContent='상품 '+money(quote.subtotal)+'  +  운임 '+money(quote.charges)+'  /  예상 합계 '+money(quote.total);
    for(const button of $('content').querySelectorAll('.quote-actions button'))button.disabled=false;
    inquiries(payload,quote,ticket);
    $('print').onclick=()=>window.print();
    for(const extension of ['xlsx','pptx']){
      const button=$(extension);
      if(!button)continue;
      button.onclick=async()=>{
        button.disabled=true;
        const label=button.textContent;
        button.textContent='준비 중…';
        try{
          const blob=await api(extension,{...payload,reviewed:quote});
          if(ticket!==preview)return;
          const link=document.createElement('a');
          link.href=URL.createObjectURL(blob);link.download='소일브릿지_상품제안서.'+extension;link.click();
          setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        }catch(e){
          if(ticket===preview&&$('feedback'))$('feedback').textContent=e.message;
        }finally{
          button.textContent=label;
          if(ticket===preview)button.disabled=false;
        }
      };
    }
  }catch(e){if(ticket===preview&&$('estimate'))$('estimate').textContent=e.message;}
}
function syncBasketButton(p){
  for(const button of $('grid').querySelectorAll('[data-add]')){
    if(button.dataset.add===p.code)button.outerHTML=addButton(p);
  }
  toolbar();
}
function go(n){render(n);$('grid').scrollIntoView();}
document.addEventListener('click',event=>{
  const tile=event.target.closest('[data-product]');
  if(info&&tile&&!event.target.closest('button,input,label'))return detail(byCode.get(tile.dataset.product));
  const button=event.target.closest('button');
  if(!button||!info)return;
  const {star,add,view,image,index,remove}=button.dataset;
  if(button.hasAttribute('data-retry')){
    delete button.dataset.retry;
    const {image:code,index}=button.dataset;
    button.setAttribute('aria-label',index===undefined?'대표 사진 확대':'상세 이미지 '+(Number(index)+1)+' 확대');
    replacePhotos(button,imageTag(byCode.get(code),index===undefined?'main':'detail','상품 이미지',index||0));
  }else if(star){
    favorite.has(star)?favorite.delete(star):favorite.add(star);save();
    if(savedOnly)render();
    else{
      button.classList.toggle('on',favorite.has(star));
      button.setAttribute('aria-pressed',favorite.has(star));
      toolbar();
    }
  }else if(view)detail(byCode.get(view));
  else if(image){
    Object.assign($('large').dataset,{photo:image,kind:index===undefined?'main':'detail',index:index||'0'});
    const loaded=button.querySelector('img');
    if(!loaded?.complete||!loaded.naturalWidth){
      notify('사진을 불러온 뒤 확대할 수 있습니다.');
      return;
    }
    // The zoom view shares the original button's protected blob until the panel closes.
    $('large').dataset.shared='1';
    $('large').src=loaded.src;
    $('large').classList.remove('wide');$('magnify').textContent='더 크게';
    $('zoom').showModal();$('canvas').scrollTo(0,0);
  }else if(add){
    if(basket.has(add)){openBasket();return;}
    const p=byCode.get(add);
    if(closed(p))return;
    basket.set(add,{code:add,qty:1,method:p.single==null?'협의':'개별'});
    save();syncBasketButton(p);$('panel').close();notify('견적함에 담았습니다.');
  }else if(remove){
    basket.delete(remove);save();syncBasketButton(byCode.get(remove));openBasket();
  }else if(button.dataset.page){
    go(Number(button.dataset.page));
  }
});
$('grid').onchange=e=>{
  const code=e.target.dataset.compare;
  if(!code)return;
  if(e.target.checked&&compare.size>=3){e.target.checked=false;notify('최대 3개 상품까지 비교할 수 있습니다.');return;}
  e.target.checked?compare.add(code):compare.delete(code);toolbar();
};
document.addEventListener('error',event=>{
  const el=event.target;
  if(el.tagName!=='IMG')return;
  if(el===$('large')){ $('zoom').close();notify('이미지를 불러오지 못했습니다.'); }
  else if(el.parentElement?.hasAttribute('data-image')){
    const holder=el.parentElement;
    holder.dataset.retry='';
    holder.removeAttribute('aria-busy');
    delete holder.dataset.loading;
    releasePhoto(el);
    holder.setAttribute('aria-label','이미지 다시 시도');
    el.replaceWith('사진을 불러오지 못했습니다. 눌러서 다시 시도해 주세요.');
  }else if(el.closest('.previewpics'))el.remove();
  else el.replaceWith('사진 준비 중');
},true);
$('panel').onclose=()=>{preview++;disposePhotos($('content'));$('content').replaceChildren();};
$('close').onclick=()=>$('panel').close();
$('zoom').onclose=()=>{releasePhoto($('large'));$('large').removeAttribute('src');delete $('large').dataset.photo;};
$('magnify').onclick=$('canvas').onclick=()=>{
  $('magnify').textContent=$('large').classList.toggle('wide')?'화면에 맞춤':'더 크게';
};
$('unzoom').onclick=()=>$('zoom').close();
$('compare').onclick=compareProducts;
$('basket').onclick=openBasket;
$('favorites').onclick=()=>{savedOnly=!savedOnly;render();};
$('grade').onclick=e=>{
  const g=e.target.closest('[data-grade]')?.dataset.grade;
  if(!g||!info.options.includes(g)||grade===g)return;
  grade=g;restore();render();notify('단가별로 견적함과 관심상품이 따로 저장됩니다.');
};
$('filter').onclick=()=>{$('filters').hidden=!$('filters').hidden;$('filter').setAttribute('aria-expanded',!$('filters').hidden);};
$('nav').onclick=e=>{
  const button=e.target.closest('[data-cat]');
  if(button){$('category').value=button.dataset.cat;render();}
};
for(const id of ['q','min','max','sort','tax','category','available'])$(id).oninput=()=>render();
$('reset').onclick=reset;
$('refresh').onclick=()=>load().catch(e=>notify(e.message));
$('lock').onclick=async()=>{
  try{await api('lock',{});clearView('열람을 종료했습니다.');}catch(e){notify(e.message);}
};
$('unlock').onsubmit=async event=>{
  event.preventDefault();
  const form=event.currentTarget;
  form.querySelector('button').disabled=true;
  $('error').textContent='단가와 상품 목록을 확인하고 있습니다.';
  try {await api('unlock',{pin:form.elements.pin.value.trim()});form.reset();await load();}
  catch(e){$('error').textContent=e.message;}
  finally{form.querySelector('button').disabled=false;}
};
// A pending response is completed immediately when staff revoke the grant.
// Keep the page covered across app switching and back/forward cache restores.
let watcher=null;
function conceal(on){
  document.documentElement.classList.toggle('checking-access',on);
}
function stopWatch(){
  watcher?.abort();
  watcher=null;
}
function suspendView(){
  if(draft||!info)return;
  conceal(true);
  stopWatch();
}
async function resumeView(){
  if(draft||!info)return;
  suspendView();
  if(document.hidden)return;
  const controller=new AbortController();
  watcher=controller;
  const signal=controller.signal;
  const request=async(action,limit)=>{
    const timeout=setTimeout(()=>controller.abort(),limit);
    try{return await api(action,null,signal);}
    finally{clearTimeout(timeout);}
  };
  try{
    await request('check',8000);
    if(watcher!==controller||signal.aborted||document.hidden)return;
    conceal(false);
    while(watcher===controller && info && !document.hidden){
      await request('watch',22000);
    }
  }catch{
    if(watcher===controller && info)clearView('열람 권한을 확인할 수 없어 화면을 닫았습니다. 다시 접속해 주세요.');
  }
}
document.addEventListener('visibilitychange',()=>document.hidden?suspendView():resumeView());
window.addEventListener('pagehide',suspendView);
window.addEventListener('pageshow',e=>{if(e.persisted)resumeView();});
window.addEventListener('offline',()=>{
  if(info&&!draft)clearView('네트워크 연결이 끊겨 열람을 종료했습니다. 연결 후 다시 접속해 주세요.');
});
load().catch(e=>{$('error').textContent=e.message;});
