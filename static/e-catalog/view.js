'use strict';
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const money = n => Number.isFinite(n) ? n.toLocaleString('ko-KR') + '원' : '확인 필요';
const closed = p => ['품절','일시품절','단종'].includes(p.status);
const root = location.pathname + '/';
const pageSize = 36;
let info, items, byCode, grade, favorite, basket, compare, page, savedOnly, toastTimer, generation=0, preview=0;
const price = p => p.prices[grade];
const img = (p,kind='thumb',index=0) => root+'image?kind='+kind+'&index='+index+'&code='+encodeURIComponent(p.code);
const photo = p => p.photo ? '<img loading="lazy" src="'+esc(img(p))+'" alt="'+esc(p.name)+'">' : '사진 준비 중';
const tag = p => '<span class="tag '+(closed(p)?'sold':'')+'">'+esc(p.status==='미확인'?'재고 확인':p.status)+'</span>';
const warning = p => p.restriction ? '<p class="warning">'+esc(p.restriction)+'</p>' : '';
const storageKey = () => 'sb-catalog'+root+grade;
function notify(text) {
  clearTimeout(toastTimer);
  $('notice').textContent=text;
  $('notice').hidden=false;
  toastTimer=setTimeout(()=>$('notice').hidden=true,3400);
}
function clearView(message) {
  generation++;preview++;
  info=items=byCode=grade=favorite=basket=compare=null;
  $('zoom').close(); $('panel').close();
  for(const id of ['title','contact','company','expiry','grid','category','grade','pages','content','total','count'])$(id).replaceChildren();
  $('large').removeAttribute('src');
  document.querySelector('header .brand').replaceChildren();
  $('catalog').hidden=true;$('gate').hidden=false;
  $('error').textContent=message;
  $('unlock').reset();
}
async function api(action, data) {
  const response=await fetch(root+action, data?{
    method:'POST',headers:{'Content-Type':'application/json','X-Workhub-Catalog':'1'},body:JSON.stringify(data)
  }:{cache:'no-store'});
  if (!response.ok) {
    const message=(await response.json().catch(()=>({}))).error || '자료를 가져올 수 없습니다.';
    if ([401,403].includes(response.status) && info)clearView(message);
    throw Error(message);
  }
  return action==='xlsx'?response.blob():response.status===204?null:response.json();
}
function save() {
  try {
    localStorage.setItem(storageKey(),JSON.stringify({favorite:[...favorite],lines:[...basket.values()]}));
  } catch { notify('이 기기에 관심상품과 견적함을 저장할 수 없습니다.'); }
}
function restore() {
  basket=new Map(); compare=new Set();favorite=new Set();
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
  const result=await api('data');
  if(ticket!==generation)return;
  info=result;items=info.items;
  byCode=new Map(items.map(p=>[p.code,p]));
  $('gate').hidden=true;$('catalog').hidden=false;
  $('company').textContent=info.company+' 전용';
  const brand=document.querySelector('header .brand');
  brand.innerHTML='<b>SB</b> SOILBRIDGE';
  if(info.logo){
    const logo=new Image();
    logo.alt=info.title;
    logo.src=root+'logo';
    brand.replaceChildren(logo);
  }
  $('title').textContent=info.title;
  $('contact').textContent='담당  '+info.contact+'  ';
  if(info.phone){
    const phone=document.createElement('a');
    phone.href='tel:'+info.phone.replace(/[^0-9+]/g,'');phone.textContent=info.phone;
    $('contact').append(phone);
  }
  $('expiry').textContent='열람 기간  '+info.until_day+'까지';
  $('grade').replaceChildren(...[...info.grades].map(g=>new Option(g+' 단가',g)));
  if(!info.grades.includes(grade))grade=info.grades[0];
  $('grade').value=grade;
  $('grade').disabled=info.grades.length===1;
  const cats=[...new Set(items.map(p=>p.category))].sort((a,b)=>a.localeCompare(b,'ko'));
  $('category').replaceChildren(new Option('전체 분류',''),...cats.map(c=>new Option(c,c)));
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
  $('basket').textContent='견적함 '+basket.size;
  $('compare').textContent='비교 '+compare.size+' / 3';
  $('compare').disabled=compare.size<2;
  $('favorites').textContent='관심상품 '+favorite.size;
  $('favorites').setAttribute('aria-pressed',savedOnly);
}
function addButton(p) {
  return `<button class="primary" data-add="${esc(p.code)}" ${closed(p)?'disabled':''}>${closed(p)?esc(p.status):basket.has(p.code)?'견적함 보기':'견적 담기'}</button>`;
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
  $('grid').innerHTML=list.slice((page-1)*pageSize,page*pageSize).map(p=>{
    const id=esc(p.code);
    return `<article>
      <button class="photo" data-view="${id}" aria-label="${esc(p.name)} 상세보기">${photo(p)}</button>
      <div class="card-body"><div class="line"><small>${esc(p.brand||p.category)}</small>${tag(p)}</div>
        <button class="name" data-view="${id}">${esc(p.name)}</button>
        <small>${esc(p.model||p.code)} · ${esc(p.tax)}</small>
        <b class="price">${money(price(p))}</b>
        <small>개별배송 ${money(p.single)}${p.pack?' · '+p.pack+'개입':''}</small>
        ${warning(p)}
        <div class="line choose"><label><input type="checkbox" data-compare="${id}" ${compare.has(p.code)?'checked':''}>비교</label>
        <button data-star="${id}" aria-pressed="${favorite.has(p.code)}">${favorite.has(p.code)?'관심 해제':'관심 저장'}</button></div>
        <div class="pair"><button data-view="${id}">상세보기</button>${addButton(p)}</div>
      </div></article>`;
  }).join('')||'<p>조건에 맞는 상품이 없습니다.</p>';
  const count=Math.ceil(list.length/pageSize);
  $('pages').innerHTML=count<2?'':`<button data-page="${page-1}" ${page===1?'disabled':''}>이전</button> ${page} / ${count} <button data-page="${page+1}" ${page===count?'disabled':''}>다음</button>`;
  toolbar();
}
function panel(title,html) {
  $('panel-title').textContent=title;
  $('content').innerHTML=html;
  if(!$('panel').open)$('panel').showModal();
  $('panel').scrollTop=0;
}
function detail(p) {
  const photos=Array.from({length:p.details},(_,i)=>`<button data-image="${esc(p.code)}" data-index="${i}">상세 이미지 ${i+1}</button>`).join('');
  panel(p.name,`<div class="detail"><div><button class="photo" data-image="${esc(p.code)}" aria-label="대표 사진 확대" ${p.photo?'':'disabled'}>${p.photo?'<img src="'+esc(img(p,'main'))+'" alt="대표 사진">':'사진 준비 중'}</button>
    <div class="tools">${photos}</div></div>
    <div>${tag(p)}<b class="price">${money(price(p))}</b>
      <p>${esc([p.model,p.code,p.origin,p.tax].filter(Boolean).join(' · '))}</p>
      <p>개별배송 ${money(p.single)}<br>합포 ${money(p.bundle)}<br>카톤 ${money(p.carton)} · ${p.pack?p.pack+'개입':'입수량 확인'}</p>
      ${warning(p)}${addButton(p)}</div></div>
      ${p.spec?'<h3>구성 및 상세 사양</h3><p class="copy">'+esc(p.spec)+'</p>':''}
      ${p.features?'<h3>상품 특징</h3><p class="copy">'+esc(p.features)+'</p>':''}`);
}
function compareProducts() {
  const products=[...compare].map(code=>byCode.get(code));
  const rows=[['상품',p=>photo(p)+'<br>'+esc(p.name)],['모델',p=>esc(p.model)],['단가',p=>money(price(p))],
    ['세금',p=>esc(p.tax)],['개별배송',p=>money(p.single)],['카톤',p=>money(p.carton)],['상태',tag],
    ['조건',warning],['사양',p=>esc(p.spec)],['견적',addButton]];
  panel('상품 비교','<div class="scroll"><table>'+rows.map(([key,fn])=>'<tr><th>'+key+'</th>'+
    products.map(p=>'<td>'+fn(p)+'</td>').join('')+'</tr>').join('')+'</table></div>');
}

function openBasket() {
  const lineHtml=[...basket.values()].map(line=>{
    const p=byCode.get(line.code);
    return `<div class="line cart-row" data-code="${esc(p.code)}"><div><strong>${esc(p.name)}</strong>
      <p>${money(price(p))} · ${esc(p.tax)} · ${p.pack?p.pack+'개입':'입수량 확인'}</p>${warning(p)}</div>
      <div class="tools"><label>수량<input aria-label="수량" type="number" min="1" max="99999" value="${line.qty}"></label>
      <label>배송<select aria-label="배송 방식">${['개별','합포','카톤','협의'].map(m=>`<option ${line.method===m?'selected':''}>${m}</option>`).join('')}</select></label>
      <button data-remove="${esc(line.code)}">삭제</button></div>
      <span class="calculated"></span></div>`;
  }).join('');
  panel('견적 요청 목록 · '+grade+' 단가',lineHtml?lineHtml+`
      <p class="guide">개별은 건별, 합포는 같은 상품 2개부터 한 카톤 이내, 카톤은 입수량의 배수로 계산합니다. 운임 또는 수량 조건이 불명확하면 확인이 필요합니다.</p>
      <div id="estimate" role="status"></div>
      <p class="guide">부가세 별도 상품의 세액과 지역 추가 운임은 미포함입니다. 재고·납기는 담당자에게 확인해 주세요.</p>
      <div class="tools quote-actions"><button id="print">인쇄 / PDF</button><button id="copy">견적 복사</button>
      <button id="xlsx" class="primary">엑셀 다운로드</button></div><p id="feedback" role="status"></p>`:'<p>담은 상품이 없습니다.</p>');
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
  $('estimate').textContent='최근 단가와 운임 확인 중…';$('feedback').textContent='';
}
function copyText(quote) {
  const rows=quote.rows.map(r=>[r.code,r.name,r.model,r.qty+'개',money(r.unit),r.tax,r.method+' 운임 '+money(r.fee),r.restriction].filter(Boolean).join(' / '));
  return [info.company+' · '+info.title+' · '+grade+' 단가 견적 요청',...rows,
    '상품 '+money(quote.subtotal)+' / 운임 '+money(quote.charges)+' / 예상 합계 '+money(quote.total),
    '별도 세액·지역 추가 운임 미포함, 재고와 납기 확인 필요',info.contact+' '+info.phone,info.until_day+'까지'].join('\n');
}
async function calculate(){
  const ticket=++preview;
  setPending();
  if($('content').querySelector('input:invalid, input:placeholder-shown')||
     [...$('content').querySelectorAll('input')].some(input=>!input.value)){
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
    $('copy').onclick=async()=>{
      const text=copyText(quote);
      try{await navigator.clipboard.writeText(text);$('feedback').textContent='복사했습니다. 카카오톡이나 메일에 붙여 넣어 주세요.';}
      catch{const box=document.createElement('textarea');box.value=text;$('feedback').replaceChildren(box);box.select();}
    };
    $('print').onclick=()=>window.print();
    $('xlsx').onclick=async()=>{
      try{
        const blob=await api('xlsx',{...payload,reviewed:quote});
        if(ticket!==preview)return;
        const link=document.createElement('a');
        link.href=URL.createObjectURL(blob);link.download='소일브릿지_견적요청.xlsx';link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      }catch(e){if($('feedback'))$('feedback').textContent=e.message;}
    };
  }catch(e){if(ticket===preview&&$('estimate'))$('estimate').textContent=e.message;}
}
document.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if(!button||!info)return;
  const {star,add,view,image,index,remove}=button.dataset;
  if(star){
    favorite.has(star)?favorite.delete(star):favorite.add(star);save();render(savedOnly?1:page);
  }else if(view)detail(byCode.get(view));
  else if(image){
    $('large').src=img(byCode.get(image),index===undefined?'main':'detail',index);
    $('zoom').showModal();$('zoom').scrollTop=0;
  }else if(add){
    if(basket.has(add)){openBasket();return;}
    const p=byCode.get(add);
    if(closed(p))return;
    basket.set(add,{code:add,qty:1,method:p.single==null?'협의':'개별'});
    save();render(page);$('panel').close();notify('견적함에 담았습니다.');
  }else if(remove){
    basket.delete(remove);save();render(page);openBasket();
  }else if(button.dataset.page){
    render(Number(button.dataset.page));window.scrollTo(0,$('grid').offsetTop-document.querySelector('.filters').offsetHeight-58);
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
  else el.replaceWith('사진 준비 중');
},true);
$('panel').onclose=()=>{preview++;$('content').replaceChildren();};
$('close').onclick=()=>$('panel').close();
$('unzoom').onclick=()=>$('zoom').close();
$('compare').onclick=compareProducts;
$('basket').onclick=openBasket;
$('favorites').onclick=()=>{savedOnly=!savedOnly;render();};
$('grade').onchange=()=>{grade=$('grade').value;restore();render();notify('단가별로 견적함과 관심상품이 따로 저장됩니다.');};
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
function check(){
  if(info&&!document.hidden)api('check').catch(e=>{if(info)clearView(e.message);});
}
setInterval(check,30000);
document.addEventListener('visibilitychange',check);
window.addEventListener('pageshow',check);
load().catch(e=>{$('error').textContent=e.message;});
