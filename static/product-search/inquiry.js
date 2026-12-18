// Each supplier has separate drafts. Sending requires a confirmed address from the purchase directory.
const inquiry = (() => {
  function open(indices) {
    if(!indices.length)return;
    const groups=new Map();
    for(const i of indices){
      const p=products[i], name=supplierLabel(p);
      // Missing supplier names must never combine unrelated products.
      const key=name==='매입처 확인 필요'?'unknown:'+p.code:'vendor:'+name;
      if(!groups.has(key))groups.set(key,{name,items:[],date:'',extra:'',topics:['재고','납기'],messages:{}});
      groups.get(key).items.push({product:p,qty:negotiation.saved.get(p.code)?.quantity||''});
    }
    const list=[...groups.values()], select=$('ask-supplier'), dialog=$('ask-dialog');
    const topics=[...dialog.querySelectorAll('.ask-options input')];
    const radios=[...dialog.querySelectorAll('[name=ask-mode]')];
    let group, mode='short';
    let busy=false;
    const sendButton=$('ask-send'), lookupButton=$('ask-lookup');
    const selection=g=>({supplier:g.name,codes:g.items.map(row=>row.product.code)});
    async function request(action,data){
      const res=await fetch('/api/product-search/inquiry/'+action,{
        method:'POST',headers:{'Content-Type':'application/json','X-Workhub-Catalog':'1'},
        body:JSON.stringify(data)
      });
      const reply=await res.json();
      if(!res.ok)throw new Error(reply.error||'주소록과 메일 발송 권한을 확인해 주세요.');
      return reply;
    }
    function showAddress(){
      const email=mode==='email', mail=group.mail;
      $('ask-mail').hidden=sendButton.hidden=!email;
      sendButton.disabled=busy||!mail?.ticket;
      lookupButton.hidden=busy||!mail?.message||group.name==='매입처 확인 필요';
      $('ask-route').textContent=mail?.message||(mail?.ticket?
        '받는 사람  '+group.name+'  ·  '+mail.recipient+'\n보내는 사람  '+mail.sender:'저장된 매입처 주소 확인 중…');
    }
    async function lookup(g){
      if(g.mail||mode!=='email')return;
      g.mail={};
      if(g.name==='매입처 확인 필요'){
        g.mail.message='매입처 정보가 없어 복사만 가능합니다.';
      }else{
        try{g.mail=await request('preview',selection(g))}
        catch(err){g.mail={message:err instanceof TypeError?'주소록을 불러오지 못했습니다.':err.message}}
      }
      if(dialog.open&&g===group)showAddress();
    }
    lookupButton.onclick=()=>{group.mail=null;showAddress();lookup(group)};
    dialog.oncancel=e=>{if(busy)e.preventDefault()};
    sendButton.onclick=async()=>{
      const mail=group.mail;
      if(busy||mode!=='email'||!mail?.ticket)return;
      const invalid=$('ask-products').querySelector('input:invalid');
      if(invalid){invalid.reportValidity();return}
      const subject=$('ask-subject').value.trim(), body=$('ask-text').value.trim();
      if(!subject||!body||subject.length>300||body.length>100000){
        $('ask-status').textContent='제목은 300자 이내, 본문은 10만 자 이내로 입력해 주세요.';
        return;
      }
      if(!confirm(group.name+'에 아래 문의 메일을 발송할까요?\n\n받는 사람  '+mail.recipient+
         '\n보내는 사람  '+mail.sender+'\n제목  '+subject+'\n\n발송 후에는 취소할 수 없습니다.'))return;
      busy=true;
      dialog.setAttribute('aria-busy','true');
      for(const el of dialog.children)el.inert=true;
      sendButton.disabled=true;
      sendButton.textContent='발송 중…';
      $('ask-status').textContent='메일을 보내고 있습니다.';
      try{
        const reply=await request('send',{...selection(group),ticket:mail.ticket,subject,body});
        group.mail={message:reply.message+'\n'+mail.recipient};
      }catch(err){
        group.mail={message:err instanceof TypeError||err instanceof SyntaxError?
          '발송 여부가 확인되지 않습니다. 재발송 전 보낸메일함을 확인해 주세요.':err.message};
      }finally{
        for(const el of dialog.children)el.inert=false;
        dialog.removeAttribute('aria-busy');
        busy=false;
        sendButton.textContent='이메일 보내기';
        $('ask-status').textContent='';
        showAddress();
        $('ask-route').scrollIntoView({block:'nearest'});
      }
    };
    radios[0].checked=true;
    select.innerHTML=list.map((v,n)=>'<option value="'+n+'">'+esc(v.name)+' · '+v.items.length+'개 상품'+
      (v.name==='매입처 확인 필요'?' · '+esc(v.items[0].product.code):'')+'</option>').join('');
    function generate(){
      const email=mode==='email', first=group.items[0].product;
      const title=displayName(first)+(group.items.length>1?' 외 '+(group.items.length-1)+'품목':'');
      const subject='[소일브릿지] '+title+' '+(group.topics.join('·')||'상품')+' 문의';
      const items=group.items.map(({product:p,qty},n)=>{
        const name=displayName(p);
        const model=p.model&&!name.includes(p.model)?' ('+p.model+')':'';
        return (n+1)+'. '+name+model+(qty?' / '+Number(qty).toLocaleString('ko-KR')+'개':'');
      });
      const questions=[];
      if(group.topics.includes('재고'))questions.push('현재 가용 재고와 부족 시 입고 예정일');
      if(group.topics.includes('납기'))questions.push(group.date?group.date+'까지 도착 가능 여부와 출고일':'가장 빠른 출고일과 예상 도착일');
      else if(group.date)questions.push(group.date+'까지 도착 가능 여부');
      if(group.topics.includes('배송'))questions.push('개별배송비, 카톤 입수량과 박스당 운임');
      if(group.topics.includes('단가'))questions.push('수량별 조정 가능한 공급가와 부가세 포함 여부');
      const text=['안녕하세요. 소일브릿지입니다.',email?'아래 상품에 대해 확인 부탁드립니다.':'', '',...items,'',
        ...questions.map(s=>'• '+s),group.extra.trim(),'',email?'확인하신 후 회신 부탁드립니다. 감사합니다.':'확인 부탁드립니다. 감사합니다.']
        .join('\n').replace(/\n{3,}/g,'\n\n');
      return {subject,text};
    }
    function display(reset=false){
      const email=mode==='email';
      if(reset)delete group.messages[mode];
      const edits=group.messages[mode], message={...generate(),...edits};
      $('ask-subject-line').hidden=!email;
      $('ask-subject').value=message.subject;
      $('ask-text').value=message.text;
      $('copy-message').textContent=email?'본문 복사':'문구 복사';
      $('ask-status').textContent=edits?'직접 수정한 항목은 유지됩니다. 조건을 다시 적용하려면 문구를 다시 만드세요.':
        group.name==='매입처 확인 필요'?'매입처를 확인한 후 사용해 주세요.':email?
        '주소와 본문을 확인해 주세요. 발송 전 한 번 더 확인합니다.':'선택한 업체의 상품만 포함합니다. 복사 후 직접 발송하세요.';
      showAddress();
      lookup(group);
    }
    function showGroup(){
      group=list[Number(select.value)];
      $('ask-products').innerHTML=group.items.map(({product:p,qty},n)=>
        '<label><span>'+esc(displayName(p))+'<small>'+esc(p.model||p.code)+'</small></span>'+
        '<input type="number" min="1" max="10000000" step="1" inputmode="numeric" placeholder="미정" value="'+qty+'" data-ask-qty="'+n+'" aria-label="'+esc(displayName(p))+' 문의 수량">개</label>').join('');
      $('ask-date').value=group.date;
      $('ask-extra').value=group.extra;
      topics.forEach(el=>el.checked=group.topics.includes(el.value));
      display();
    }
    select.onchange=showGroup;
    $('ask-settings').oninput=e=>{
      if(e.target===select)return;
      const n=e.target.dataset.askQty;
      if(n!==undefined)group.items[n].qty=e.target.validity.valid?e.target.value:'';
      group.date=$('ask-date').value;
      group.extra=$('ask-extra').value;
      group.topics=topics.filter(el=>el.checked).map(el=>el.value);
      display();
    };
    radios.forEach(el=>el.onchange=()=>{mode=el.value;display()});
    $('ask-subject').oninput=$('ask-text').oninput=event=>{
      const field=event.target=== $('ask-subject')?'subject':'text';
      if(field==='subject')event.target.value=event.target.value.replace(/[\r\n]+/g,' ');
      group.messages[mode]={...group.messages[mode],[field]:event.target.value};
      $('ask-status').textContent='직접 수정한 문구입니다.';
    };
    $('ask-refresh').onclick=()=>{
      if(!group.messages[mode]||confirm('직접 수정한 내용을 지우고 현재 조건으로 다시 만들까요?'))display(true);
    };
    async function copy(field){
      const invalid=$('ask-products').querySelector('input:invalid');
      if(invalid){invalid.reportValidity();return}
      if(!field.value.trim()){$('ask-status').textContent='복사할 내용을 입력해 주세요.';return}
      try{
        await navigator.clipboard.writeText(field.value);
        $('ask-status').textContent='복사했습니다. 직접 발송해 주세요.';
      }catch{
        field.focus();field.select();
        $('ask-status').textContent='선택된 문구를 Ctrl+C로 복사해 주세요.';
      }
    }
    $('copy-title').onclick=()=>copy($('ask-subject'));
    $('copy-message').onclick=()=>copy($('ask-text'));
    showGroup();
    dialog.showModal();
    dialog.scrollTop=0;
  }
  return {open};
})();
