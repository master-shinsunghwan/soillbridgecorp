'use strict';
const endpoint='/api/mobile/showcase', list=document.getElementById('show-items');
function card(item){
  const article=document.createElement('article');
  const add=(tag,value)=>{
    if(!value)return;
    const node=document.createElement(tag);
    node.textContent=value;
    article.append(node);
  };
  const image=document.createElement('img');
  image.loading='lazy';
  image.src=item.photo;
  image.alt=item.name;
  image.onerror=()=>image.remove();
  article.append(image);
  add('small',item.model);
  add('h2',item.name);
  add('p',item.composition);
  add('h3',item.amount.toLocaleString('ko-KR')+'원');
  const vat=item.vat==='면세'?'면세':item.vat?'부가세 '+item.vat:'';
  const delivery=item.delivery==='제외'?'배송비 제외':item.delivery+'배송 포함';
  add('small',['개당 제안가',vat,delivery].filter(Boolean).join(' · '));
  return article;
}
async function load(){
  try{
    const res=await fetch(endpoint);
    if(!res.ok){list.textContent='제안 화면이 종료되었습니다.';return}
    const {items,remaining}=await res.json();
    const title=document.createElement('h1');
    title.textContent='상품 제안 '+items.length+'종';
    list.replaceChildren(title,...items.map(card));
    setTimeout(()=>list.replaceChildren('제안 화면이 종료되었습니다.'),remaining*1000);
  }catch{list.textContent='연결 상태를 확인하고 새로고침해 주세요.'}
}
document.getElementById('end-show').onclick=async()=>{
  list.replaceChildren();
  try{await fetch(endpoint+'/end',{method:'POST',headers:{'X-Workhub-Mobile':'1'},body:'{}'})}
  finally{location.replace('/login')}
};
window.addEventListener('pagehide',()=>list.replaceChildren());
window.addEventListener('pageshow',load);
