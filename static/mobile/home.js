'use strict';
const el = id => document.getElementById(id);
const directoryAllowed = document.body.dataset.contacts === 'yes';
const frame = el('products'), requestFrame = el('requests');
let catalog, pending, savedDraft, toastTimer;
const node = (tag,text) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
};
function notice(message){
  clearTimeout(toastTimer);
  el('notice').textContent=message;
  el('notice').hidden=false;
  toastTimer=setTimeout(()=>el('notice').hidden=true,4000);
}
async function api(route, data){
  const response = await fetch('/api/mobile/'+route, data ? {
    method:'POST', headers:{'X-Workhub-Mobile':'1','Content-Type':'application/json'},
    body:JSON.stringify(data)
  } : {});
  if(response.status===401) location.replace('/login');
  const result = await response.json().catch(()=>({}));
  if(!response.ok) throw Error(result.error || '연결을 확인하고 다시 시도해 주세요.');
  return result;
}
function highlight(view){
  document.querySelectorAll('nav button').forEach(n=>{
    if(n.dataset.go===view) n.setAttribute('aria-current','page');
    else n.removeAttribute('aria-current');
  });
}
function go(view, options={}){
  if(view==='contacts'&&!directoryAllowed) return;
  const page=view==='draft'?'products':view;
  document.querySelectorAll('[data-page]').forEach(n=>n.hidden=n.dataset.page!==page);
  highlight(view);
  pending=null;
  if(page==='products'){
    if(catalog) catalog.open(view,options);
    else pending=()=>catalog.open(view,options);
  }
  if(view==='requests'&&!requestFrame.hasAttribute('src'))requestFrame.src='/proposal-request';
  if(view==='contacts') loadContacts();
  if(view==='home'&&catalog){renderCards();mobileSales.refresh()}
  const url=new URL(location.href);
  if(page==='products'||page==='requests')url.searchParams.set('view',page==='products'?'productSearch':'proposalRequest');
  else url.searchParams.delete('view');
  history.replaceState(null,'',url);
}
document.querySelectorAll('[data-go]').forEach(n=>n.onclick=()=>go(n.dataset.go));
document.querySelectorAll('[data-close]').forEach(n=>n.onclick=()=>n.closest('dialog').close());
el('options').onclick=()=>el('settings').showModal();
el('home-search').onsubmit=e=>{e.preventDefault();go('products',{query:el('home-query').value})};
el('today').textContent=new Intl.DateTimeFormat('ko-KR',{month:'long',day:'numeric',weekday:'long'}).format(new Date());
function renderCards(){
  const {title,items}=catalog.cards();
  el('recent-all').hidden=title!=='최근 본 상품';
  el('recent').scrollLeft=0;
  el('list-title').textContent=title;
  el('recent').replaceChildren(...items.map(({name,photo,index})=>{
    const button=node('button'),image=node(photo?'img':'div');
    if(photo){
      image.alt=''; image.loading='lazy'; image.referrerPolicy='no-referrer'; image.src=photo;
      image.onerror=()=>image.remove();
    } else image.className='photo-space';
    button.append(image,node('span',name));
    button.onclick=()=>go('products',{index});
    return button;
  }));
  if(!items.length)el('recent').textContent='등록된 상품이 없습니다.';
}
function setSaved(result){
  savedDraft=result.draft;
  el('resume').hidden=!savedDraft;
  if(savedDraft) el('saved-date').textContent=result.saved.slice(0,16)+' · '+savedDraft.codes.length+'개';
}
el('resume').onclick=()=>{
  if(catalog?.count()&&!confirm('현재 제안함을 저장한 내용으로 바꿀까요?'))return;
  go('draft',{draft:savedDraft});
};
function prepareShow(items){
  const has=items.length>0;
  el('explain').textContent=has?'아래 제안가를 확인하세요. 시작하면 이 브라우저에서 로그아웃되며 선택한 상품만 30분간 표시됩니다. 저장하지 않은 제안은 사라지고 내부 화면으로 돌아가려면 다시 로그인해야 합니다.':'제안함에 담은 상품의 사진, 사양, 제안가만 보여줍니다. 먼저 상품을 선택하세요.';
  el('preview').replaceChildren(...items.map(item=>node('p',item.text)));
  el('show-error').textContent='';
  const start=el('start-show');
  start.textContent=has?'확인하고 보여주기':'상품 고르기';
  const invalid=items.some(item=>!(item.amount>0));
  start.disabled=invalid||items.length>50;
  if(invalid)el('show-error').textContent='가격이 없는 상품을 빼거나 제안 조건을 확인해 주세요.';
  if(items.length>50)el('show-error').textContent='한 번에 최대 50개까지 보여줄 수 있습니다.';
  start.onclick=async()=>{
    if(!has){el('confirm-show').close();go('products');return}
    start.disabled=true;
    try{
      await api('showcase',{items:items.map(({code,amount,delivery,vat})=>({code,amount,delivery,vat}))});
      document.documentElement.style.visibility='hidden';
      try{localStorage.setItem('workhub:showing',String(Date.now()))}catch{}
      location.replace('/static/mobile/show.html');
    }catch(e){el('show-error').textContent=e.message;start.disabled=false}
  };
  el('confirm-show').showModal();
}
el('show').onclick=()=>catalog?prepareShow(catalog.items()):go('products');
window.addEventListener('message',event=>{
  if(event.origin!==location.origin||event.data?.type!=='catalog-switch')return;
  if(event.source===frame.contentWindow&&!frame.hidden)go('requests');
  else if(event.source===requestFrame.contentWindow&&!requestFrame.hidden){
    go('products');
    if(Array.isArray(event.data.codes))frame.contentWindow.postMessage({type:'catalog-add',codes:event.data.codes},location.origin);
  }
});
window.addEventListener('storage',e=>{
  if(e.key==='workhub:showing'){document.documentElement.style.visibility='hidden';location.replace('/login')}
});
window.addEventListener('pagehide',()=>document.documentElement.style.visibility='hidden');
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
window.salesMobile={
  user:document.body.dataset.user, api, prepareShow, setSaved, notice,
  openTool:(key,indices)=>mobileSales.open(key,indices),
  cardsChanged(){if(catalog)renderCards()},
  comparisonChanged(n){
    el('compare-count').hidden=!n;
    el('compare-count').textContent=n;
  },
  sync(count){
    el('basket-count').textContent=count;
    document.querySelector('nav [data-go=draft]').lastChild.textContent=count?'제안함 '+count:'제안함';
  },
  highlight(view){if(!frame.hidden)highlight(view)},
  confirmSave(){return !savedDraft||confirm('이 계정에 저장해 둔 제안을 현재 제안으로 바꿀까요?')},
  ready(bridge){
    catalog=bridge;
    mobileSales.init();
    renderCards();
    if(pending){const run=pending;pending=null;run()}
  }
};

let contacts=[],kind='',original=null;
function contactCard(c){
  const card=node('article'), header=node('div'), actions=node('div');
  header.className='row'; actions.className='actions';
  const edit=node('button','수정');
  edit.onclick=()=>editContact(c);
  header.append(node('h2',c.vendor_name),edit);
  card.append(node('b',c.vendor_type==='sales'?'매출처':'매입처'),header);
  if(c.person||c.phone)card.append(node('p',[c.person,c.phone].filter(Boolean).join(' · ')));
  card.append(node('p',c.email));
  const link=(label,href)=>{const a=node('a',label);a.href=href;actions.append(a)};
  const number=c.phone.replace(/[^\d+]/g,'');
  if(number){link('전화','tel:'+number);link('문자','sms:'+number)}
  if(c.email)link('이메일','mailto:'+encodeURIComponent(c.email).replaceAll('%40','@'));
  const copy=node('button','복사');
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText([c.vendor_name,c.person,c.phone,c.email].filter(Boolean).join('\n'));notice('연락처를 복사했습니다.')}
    catch{notice('복사할 내용을 길게 눌러 주세요.')}
  };
  actions.append(copy);
  card.append(actions);
  return card;
}
function renderContacts(){
  const norm=s=>s.toLowerCase().replace(/[\s-]/g,'');
  const q=norm(el('contact-query').value);
  const rows=contacts.filter(c=>(!kind||kind===c.vendor_type)&&norm([c.vendor_name,c.person,c.phone,c.email].join(' ')).includes(q));
  const list=el('directory');
  list.replaceChildren(node('small',rows.length+'개 거래처'));
  let position=0;
  const more=node('button','더 보기');
  function draw(){
    more.remove();
    list.append(...rows.slice(position,position+30).map(contactCard));
    position+=30;
    if(position<rows.length)list.append(more);
  }
  more.onclick=draw;
  draw();
}
async function loadContacts(){
  el('directory').textContent='불러오는 중입니다.';
  try{contacts=(await api('contacts')).contacts;renderContacts()}
  catch(e){contacts=[];el('directory').textContent=e.message}
}
el('reload').onclick=loadContacts;
el('contact-query').oninput=renderContacts;
document.querySelectorAll('[data-kind]').forEach(button=>button.onclick=()=>{
  kind=button.dataset.kind;
  document.querySelectorAll('[data-kind]').forEach(n=>n.setAttribute('aria-pressed',String(n===button)));
  renderContacts();
});
const form=el('contact-form');
function editContact(row){
  original=row;
  el('edit-title').textContent=row?'거래처 수정':'거래처 등록';
  el('contact-error').textContent='';
  form.reset();
  form.elements.vendor_type.value=kind||'purchase';
  for(const [k,v] of Object.entries(row||{}))form.elements[k].value=v;
  form.elements.vendor_type.disabled=form.elements.vendor_name.readOnly=!!row;
  el('editor').showModal();
}
el('add').onclick=()=>editContact(null);
form.onsubmit=async event=>{
  event.preventDefault();
  const value=Object.fromEntries(new FormData(form));
  value.vendor_type=form.elements.vendor_type.value;
  const submit=form.querySelector('[type=submit]');
  submit.disabled=true;
  try{
    contacts=(await api('contacts',{...value,original})).contacts;
    el('editor').close();
    el('contact-query').value=value.vendor_name;
    document.querySelector('[data-kind="'+value.vendor_type+'"]').click();
    notice('저장했습니다.');
  }catch(e){el('contact-error').textContent=e.message}
  finally{submit.disabled=false}
};
document.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>{
  if(!catalog){notice('상품을 불러오고 있습니다. 잠시 후 다시 눌러 주세요.');return}
  mobileSales.open(b.dataset.tool);
});
const initial=new URLSearchParams(location.search).get('view');
go(initial==='productSearch'?'products':initial==='proposalRequest'?'requests':'home');
frame.src='/mobile/products';
frame.addEventListener('load',()=>{
  if(frame.contentWindow.location.pathname==='/login')location.replace('/login');
});
api('draft').then(setSaved).catch(e=>notice(e.message));
