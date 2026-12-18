// Loaded only by the mobile product frame and the explicit PC continuation link.
function onCatalogReady(run){
  if($('query')){run();return}
  const observer=new MutationObserver(()=>{
    if(!$('query'))return;
    observer.disconnect();
    run();
  });
  observer.observe($('main'),{childList:true});
}
function restoreMobileDraft(draft){
  proposalSelection.clear();
  negotiation.saved.clear();
  margin=draft.tier;
  marginBasis=draft.marginBasis||undefined;
  ship=draft.delivery;
  const lookup=new Map(products.map((p,i)=>[p.code,i]));
  const missing=[];
  for(const code of draft.codes){
    const i=lookup.get(code), deal=draft.negotiated[code];
    if(i===undefined||(deal&&!negotiation.restoreQuote(i,deal))){missing.push(code);continue}
    proposalSelection.set(code,i);
  }
  const change=new Event('change',{bubbles:true});
  $('shipping').value=ship;
  $('margin').value=marginBasis?'custom':String(margin);
  if(marginBasis){
    $('margin-custom').value=margin;
    $('margin-method').querySelector('input[value="'+marginBasis+'"]').checked=true;
  }
  $('margin').dispatchEvent(change);
  renderResults(true);
  $('proposal-export-status').textContent=missing.length?
    '상품 또는 협의 조건이 바뀌어 제외했습니다. '+missing.join(', '):
    '저장한 제안을 불러왔습니다. 현재 단가를 확인하세요.';
  showDraft();
}
if(location.pathname==='/product-search'){
  onCatalogReady(async()=>{
    try{
      const res=await fetch('/api/mobile/draft');
      const {draft}=await res.json();
      if(!draft)throw Error();
      restoreMobileDraft(draft);
    }catch{$('proposal-export-status').textContent='이 계정으로 저장한 제안을 불러올 수 없습니다.'}
  });
}
