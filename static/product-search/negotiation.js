// Negotiated terms belong to this draft only. Never change catalog products.
const negotiation = (() => {
  const saved = new Map();
  let index, item, previous, baseline;
  const taxOf = p => {
    const s = p.costBasis || '';
    if (s.includes('면세')) return '면세';
    if (/부가세|VAT/i.test(s)) return s.includes('별도') ? '별도' : '포함';
    return p.ex && Number.isFinite(p.soilbridgeQuote?.amount) ? '포함' : '';
  };
  const taxLabel = vat => vat === '면세' ? vat : '부가세 ' + vat;
  const percent = n => Number.isFinite(n) ? n.toLocaleString('ko-KR',{maximumFractionDigits:2})+'%' : '산출 불가';
  const money = n => Number.isFinite(n) ? won(Math.round(n)) : '확인 필요';
  const ceilWon = n => Math.ceil(n - Number.EPSILON*Math.abs(n)*2);
  const floorWon = n => Math.floor(n + Number.EPSILON*Math.abs(n)*2);
  function amounts(value, vat, tax) {
    if (!Number.isFinite(value)) return {};
    if (tax === '면세') return {net:Math.round(value),gross:Math.round(value)};
    if (vat === '별도') return {net:Math.round(value),gross:tax ? Math.round(value*11/10) : null};
    return {gross:Math.round(value),net:tax ? Math.round(value*10/11) : null};
  }
  function channelAmounts(p,c) {
    return amounts(c.amount,c.included?'포함':'별도',taxOf(p));
  }
  function channels(p) {
    return (p.giftChannels||[]).filter(c=>!['페이북 쇼핑','도비·유비코리아','하나원비즈마켓'].includes(c.name));
  }
  function channelTable(p,i) {
    const tax=taxOf(p);
    const rows=channels(p), src=p.giftSource;
    const heading='<div class="gift-heading"><h3 id="gift-title">기프트 채널별 제안가</h3>'+
      '<span class="gift-tax">'+(tax==='면세'?'면세 상품':tax?'개당 단가':'과세 구분 확인 필요')+'</span></div>';
    const reference=src?' · '+esc(src.file)+' / '+esc(src.sheet)+' '+esc(src.row)+'행':'';
    const body=rows.map((c,n)=>{
      const pair=channelAmounts(p,c);
      return '<tr><th scope="row">'+esc(c.name)+'</th><td>'+won(pair.net)+'</td><td><b>'+won(pair.gross)+'</b></td>'+
        '<td><button type="button" class="deal-link" onclick="negotiation.open('+i+','+n+')" aria-label="'+esc(c.name)+' 네고 계산">네고</button></td></tr>';
    }).join('');
    return '<section class="gift-panel" aria-labelledby="gift-title">'+heading+
      (rows.length?'<div class="gift-table"><table aria-labelledby="gift-title"><thead><tr><th>채널</th><th>부가세 별도</th><th>부가세 포함</th><th>계산</th></tr></thead><tbody>'+body+'</tbody></table></div>':'')+
      '<p class="gift-source">'+(rows.length?'카톤 기준 · 원 단위 반올림':esc(p.giftPriceNote||'채널 단가를 확인할 수 없습니다.'))+reference+'</p></section>';
  }

  function values() {
    const mode=$('deal-form').elements.dealMode.value;
    const delivery=$('deal-ship').value, vat=$('deal-vat').value;
    const source=Number($('deal-source').value);
    const tax=taxOf(item), fee=delivery==='카톤'?item.carton:delivery==='개별'?item.individual:0;
    const pack=delivery==='카톤'&&fee!==0?item.qty:1;
    const listed=price(item,baseline.rate,delivery,baseline.basis);
    if(!tax) return {error:'과세 구분 확인 후 네고를 계산할 수 있습니다.'};
    if(!Number.isFinite(listed)||listed<=0) return {error:'매입원가와 선택한 배송 방식의 운임·입수량을 확인해 주세요.'};
    const original=source<0?amounts(listed,tax,tax):channelAmounts(item,channels(item)[source]);
    const base=vat==='별도'?original.net:original.gross;
    if(!Number.isFinite(base)||base<=0)return {error:'선택한 기준의 책정가를 확인해 주세요.'};
    const input=$(mode==='discount'?'deal-discount':'deal-amount');
    const quantity=$('deal-qty').valueAsNumber, basis=$('deal-basis').value, target=$('deal-target').valueAsNumber;
    const fail=(error,difference)=>({original,error,difference});
    if(!input.validity.valid)return fail(mode==='discount'?'할인율은 0~99.99%까지 소수점 두 자리로 입력해 주세요.':'협의 단가를 1원 이상 정수로 입력해 주세요.');
    const inputValue=input.valueAsNumber;
    // A zero discount must preserve the original. Cap rounding at the original price.
    const amount=mode==='amount'?inputValue:Math.min(base,Math.ceil(base*(10000-Math.round(inputValue*100))/1000000)*100);
    if(amount<1||amount>1e10)return fail('협의 단가를 확인해 주세요.');
    const difference=base-amount;
    if(!$('deal-qty').validity.valid)return fail('예상 수량은 1~10,000,000개까지 정수로 입력해 주세요.',difference);
    if(!$('deal-target').validity.valid)return fail('목표 마진율은 0~'+(basis==='sale'?'99.99':'100')+'%까지 소수점 두 자리로 입력해 주세요.',difference);
    const agreed=amounts(amount,vat,tax);
    const raw=item.ex?item.importCost?.unit:item.purchaseCost;
    const estimate=!(Number.isFinite(raw)&&raw>0);
    const cost=estimate?merchandise(item,baseline.rate,baseline.basis).cost:raw;
    if(!(cost>0))return fail('매입원가 확인이 필요합니다.',difference);
    const freight=fee/pack;
    // Keep every calculation on the source cost's VAT basis. Exclude freight from both margin denominators.
    const revenue=(tax==='별도'?agreed.net:agreed.gross)-freight;
    const profit=revenue-cost, rate=target/100;
    const cap=floorWon(basis==='sale'?revenue*(1-rate):revenue/(1+rate));
    const minRaw=(basis==='sale'?cost/(1-rate):cost*(1+rate))+freight;
    const minimum=ceilWon(minRaw);
    const required=Math.max(0,ceilWon(cost-cap));
    return {original,agreed,amount,vat,mode,delivery,basis,target,quantity,source,inputValue,
      baseline,tax,freight,cost,estimate,cap,required,minimum,profit,profitTotal:profit*quantity,
      costRate:profit/cost*100,saleRate:revenue>0?profit/revenue*100:null,
      difference,discount:difference*100/base};
  }

  function render() {
    const byRate=$('deal-form').elements.dealMode.value==='discount';
    $('discount-line').hidden=!byRate;
    $('requested-line').hidden=byRate;
    $('deal-target').max=$('deal-basis').value==='sale'?'99.99':'100';
    $('deal-rounding').textContent=byRate?'할인 후 100원 단위 올림 · 기존가 이내':'입력한 금액 그대로 적용';
    const d=values(), tax=taxOf(item);
    $('deal-saving').hidden=!byRate;
    $('deal-saving-value').textContent=byRate&&Number.isFinite(d.difference)?money(d.difference):'—';
    const line=(label,v)=>'<div class="deal-line"><span>'+label+'</span><b>'+v+'</b></div>';
    const amountsRow=(label,pair)=>'<tr><th scope="row">'+label+'</th><td>'+won(pair.net)+'</td><td>'+won(pair.gross)+'</td></tr>';
    const prices=d.original?'<table class="deal-prices"><thead><tr><th>개당 단가</th><th>부가세 별도</th><th>부가세 포함</th></tr></thead><tbody>'+
      amountsRow('기존 책정가',d.original)+(d.agreed?amountsRow('협의가',d.agreed):'')+'</tbody></table>':'';
    $('deal-apply').disabled=!!d.error;
    const notes=[];
    if($('deal-source').value!=='-1'){
      notes.push($('deal-ship').value==='카톤'?'기프트 책정가는 카톤 기준입니다.':
        '카톤 기준인 기프트 단가는 그대로 두고, 선택한 배송 조건으로 이익을 계산합니다.');
    }
    if(d.error){
      $('deal-basis-note').textContent=notes.join(' ');
      $('deal-results').innerHTML=prices+'<p class="deal-warning">'+esc(d.error)+'</p>';
      return;
    }
    if(d.delivery==='카톤'){
      if(item.cartonFallback)notes.push('별도 카톤 운임이 없어 개별 운임을 적용했습니다.');
      else if(item.qty>0)notes.push('카톤 운임 '+money(item.carton)+' ÷ '+item.qty+'개 = 개당 '+money(d.freight));
    }
    if(d.estimate)notes.push('실매입가 미확인 · 제안가에서 역산한 추정치입니다.');
    notes.push('마진과 매입가는 '+taxLabel(tax)+' 기준입니다. 사이트 수수료는 차감하지 않습니다.');
    $('deal-basis-note').textContent=notes.join(' ');
    const loss=d.profit<0, unmet=d.required>0;
    const change=d.difference<0?'인상':'할인';
    $('deal-results').innerHTML=prices+
      '<div class="deal-delta">'+(byRate?'':money(Math.abs(d.difference))+' '+change+' · ')+
      '실제 '+change+'율 '+percent(Math.abs(d.discount))+'</div>'+
      '<div class="deal-profit '+(loss?'loss':unmet?'low':'good')+'"><b>'+(loss?'개당 손실':'개당 이익')+
      '</b><strong>'+money(d.profit)+'</strong></div>'+
      '<div class="deal-equation">협의가 '+money(tax==='별도'?d.agreed.net:d.agreed.gross)+
      ' − '+(d.estimate?'추정 원가 ':'매입가 ')+money(d.cost)+' − 운임 '+money(d.freight)+'</div>'+
      line('예상 총이익 ('+d.quantity.toLocaleString('ko-KR')+'개)',money(d.profitTotal))+
      line('원가 기준 마진율',percent(d.costRate))+line('판매가 기준 마진율',percent(d.saleRate))+
      line('목표 최소 제안가',won(d.minimum))+
      '<div class="deal-purchase"><strong>매입처 협상 · '+esc(supplierLabel(item))+'</strong>'+
      line(d.estimate?'추정 원가':'현재 매입가',money(d.cost))+line('개당 운임',money(d.freight))+
      line('목표 매입가 상한',d.cap>0?won(d.cap):'적용 불가')+
      line('매입가 인하 필요',d.cap<=0?'협의가 재조정 필요':unmet?won(d.required)+' ('+percent(d.required*100/d.cost)+')':'추가 네고 불필요')+
      '</div>';
  }

  function open(i,channel,restore) {
    index=i;
    item=products[i];
    previous=saved.get(item.code);
    const keep=restore||(channel===undefined?previous:null);
    const dialog=$('deal-dialog'), form=$('deal-form');
    const tax=taxOf(item);
    baseline=keep?.baseline||{rate:margin,basis:marginBasis||null};
    const rates=channels(item);
    $('deal-product').textContent=displayName(item)+' · '+(item.model||item.code);
    $('deal-source').innerHTML='<option value="-1">제안가 · '+(baseline.rate===null?'마진율 입력 필요':quoteMargin.label(baseline.rate,baseline.basis))+'</option>'+
      rates.map((c,n)=>'<option value="'+n+'">'+esc(c.name)+'</option>').join('');
    $('deal-source').value=String(channel??keep?.source??-1);
    // A stored gift price includes per-piece carton freight, regardless of the global quote selector.
    const baseShipping=keep?.source===-1?keep.delivery:ship;
    const channelShipping=()=> $('deal-source').value==='-1'?baseShipping:'카톤';
    const defaultQuantity=()=> $('deal-ship').value==='카톤'&&item.qty>0?item.qty:1;
    $('deal-ship').value=keep?.delivery||channelShipping();
    $('deal-vat').innerHTML=tax==='면세'?'<option value="면세">면세</option>':'<option value="포함">부가세 포함</option><option value="별도">부가세 별도</option>';
    $('deal-vat').value=keep?.vat||(tax||'포함');
    $('deal-vat').disabled=tax==='면세'||!tax;
    $('deal-qty').value=keep?.quantity||defaultQuantity();
    let customQuantity=!!keep;
    $('deal-qty').oninput=()=>{customQuantity=true};
    $('deal-source').onchange=()=>{
      $('deal-ship').value=channelShipping();
      if(!customQuantity)$('deal-qty').value=defaultQuantity();
    };
    $('deal-ship').onchange=()=>{if(!customQuantity)$('deal-qty').value=defaultQuantity()};
    $('deal-basis').value=keep?.basis||baseline.basis||'cost';
    $('deal-target').value=keep?.target??baseline.rate??'';
    form.elements.dealMode.value=keep?.mode||'discount';
    $('deal-discount').value=keep?.mode==='discount'?keep.inputValue:0;
    $('deal-amount').value=keep?.mode==='amount'?keep.inputValue:'';
    $('deal-apply').textContent=proposalSelection.has(item.code)?'협의가 적용':'협의가로 담기';
    $('deal-reset').hidden=!previous;
    if(restore){
      const result=values();
      if(result.error||result.vat!==restore.vat||result.amount!==restore.inputValue)return false;
      saved.set(item.code,result);
      return true;
    }
    form.oninput=render;
    form.onchange=render;
    form.onsubmit=event=>{
      event.preventDefault();
      const d=values();
      if(d.error){render();return}
      saved.set(item.code,d);
      dialog.close();
      toggleResultSelection(index,true);
      showDraft();
    };
    $('deal-reset').onclick=()=>{
      saved.delete(item.code);
      dialog.close();
      $('proposal-export-status').textContent='협의가를 해제하고 기본 제안가로 되돌렸습니다.';
      renderDraft();
    };
    render();
    dialog.showModal();
    dialog.scrollTop=0;
    $(form.elements.dealMode.value==='discount'?'deal-discount':'deal-amount').select();
  }

  function payload(){
    return saved.size?{negotiated:Object.fromEntries([...saved].map(([code,d])=>
      [code,{amount:d.amount,vat:d.vat,delivery:d.delivery}]))}:{};
  }
  function summary(){
    if(!saved.size)return '';
    return ' · 협의가 '+saved.size+'개 (상품별 단가·세금·배송 조건 고정)';
  }
  function restoreQuote(i,quote){
    return open(i,undefined,{...quote,source:-1,mode:'amount',inputValue:quote.amount});
  }
  return {saved, open, payload, summary, channelTable, taxLabel, taxOf, restoreQuote};
})();
