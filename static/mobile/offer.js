'use strict';
(()=>{
  const info=document.getElementById('info'),main=document.querySelector('main');
  const key=location.hash.slice(1);
  const url='/api/mobile/view/'+key;
  const element=(tag,text)=>{
    const item=document.createElement(tag);
    if(text)item.textContent=text;
    return item;
  };
  function addImage(target,src){
    const photo=element('img');
    photo.loading='lazy';photo.alt='상품 사진';
    photo.onerror=()=>photo.replaceWith(element('p','사진을 불러올 수 없습니다.'));
    photo.src=src;target.append(photo);
  }
  function show(item,index){
    const block=element('article');
    if(item.photo)addImage(block,url+'/'+index+'/main/0');
    block.append(element('h2',item.name));
    if(item.model)block.append(element('small',item.model));
    if(item.composition)block.append(element('p',item.composition));
    const vat=item.vat==='면세'?'면세':item.vat?'부가세 '+item.vat:'부가세 확인 필요';
    const ship=item.delivery==='제외'?'배송비 제외':item.delivery+'배송 포함';
    block.append(element('strong','개당 '+item.amount.toLocaleString('ko-KR')+'원'),element('small',vat+' · '+ship));
    if(item.details){
      const details=element('details');
      details.append(element('summary','상세페이지 보기'));
      details.ontoggle=()=>{
        if(!details.open||details.children.length>1)return;
        for(let i=0;i<item.details;i++)addImage(details,url+'/'+index+'/detail/'+i);
      };
      block.append(details);
    }
    main.append(block);
  }
  async function check(){
    if(!/^[A-Za-z0-9_-]{43}$/.test(key)){info.textContent='받으신 링크 전체를 열어 주세요.';return}
    try{
      const res=await fetch(url,{credentials:'omit',cache:'no-store'});
      if(!res.ok){
        main.replaceChildren();
        info.textContent='만료되었거나 공유가 종료된 제안입니다. 담당자에게 새 링크를 요청해 주세요.';
        return;
      }
      const {items,expires}=await res.json();
      if(!main.childElementCount){
        info.textContent=items.length+'개 상품 · '+new Date(expires*1000).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+'까지 열람';
        items.forEach(show);
      }
      setTimeout(check,60000);
    }catch{info.textContent='연결을 확인하고 새로고침해 주세요.'}
  }
  window.onhashchange=()=>location.reload();
  window.onpageshow=e=>{if(e.persisted)location.reload()};
  check();
})();
