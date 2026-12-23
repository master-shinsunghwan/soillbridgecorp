(() => {
  const ic = name => '<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="/static/e-catalog/icons.svg#'+name+'"/></svg>';
  const modal = document.createElement('dialog');
  modal.id = 'ec-manager';
  modal.setAttribute('aria-labelledby', 'ec-title');
  document.body.append(modal);
  const qs = selector => modal.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const url = id => location.origin + '/e-catalog/' + id;
  const dayAfter = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
  const scopeText = g => g.scope === 'all' ? '전체 상품' :
    g.scope === 'selected' ? '선택 상품 ' + g.allowed.length + '개' : g.allowed.join(', ');
  const pptText = g => 'PPT 다운로드 '+(g.ppt?'허용':'미허용');
  let opened = 0, busy = false;
  // A new catalog may be closed to search the proposal list again. Never share the
  // working selection with a grant being edited, another browser tab or a new issue.
  let draft = null;
  async function api(action, body) {
    const r = await fetch('/api/e-catalog/' + action, body ? {
      method:'POST', headers:{'Content-Type':'application/json', 'X-Workhub-Catalog':'1'},
      body: JSON.stringify(body)
    } : {cache:'no-store'});
    const data = await r.json();
    if (!r.ok) throw Error(data.error || '전자카탈로그에 연결할 수 없습니다.');
    return data;
  }

  function frame() {
    modal.innerHTML = '<header class="row"><h2 id="ec-title"><span class="mark">SB</span>전자카탈로그 만들기</h2><button type="button" id="ec-close">닫기</button></header>' +
      '<section id="ec-content"></section><p role="status" id="ec-message"></p>';
    qs('#ec-close').onclick = () => { if (!busy) modal.close(); };
  }
  modal.oncancel = e => { if (busy) e.preventDefault(); };
  modal.onclose = () => { opened++; modal.replaceChildren(); };
  async function copy(value, button) {
    try {
      await navigator.clipboard.writeText(value);
      button.textContent = '복사 완료';
    } catch {
      window.prompt('내용을 선택해 복사해 주세요.', value);
    }
  }

  function receipt(data, policy) {
    qs('#ec-content').innerHTML = `
      <div class="ec-note"><strong>${esc(policy.company)} 전용 카탈로그를 발급했습니다.</strong>
        <p>${esc(scopeText(policy))} · ${policy.grades.split('').join(' / ')} 단가 · ${policy.untilDay}까지 · ${pptText(policy)}</p><p>${esc(policy.contact)} ${esc(policy.phone)}</p></div>
      <label>거래처 전용 링크<input readonly value="${esc(url(data.id))}"></label>
      <div class="ec-row"><button id="ec-url">링크 복사</button><a href="${esc(url(data.id))}" target="_blank" rel="noopener noreferrer">거래처 화면 열기 ↗</a></div>
      <label>열람 코드 · 지금만 표시됩니다<input readonly value="${esc(data.pin)}"></label>
      <div class="ec-row"><button id="ec-pin">코드 복사</button><button id="ec-done">발급 목록 보기</button></div>
      <p>링크와 코드는 따로 전달하세요. 코드를 잃어버리면 기존 권한을 회수하고 다시 발급하세요.</p>`;
    qs('#ec-url').onclick = e => copy(url(data.id), e.currentTarget);
    qs('#ec-pin').onclick = e => copy(data.pin, e.currentTarget);
    qs('#ec-done').onclick = () => show('list');
    modal.scrollTop = 0;
  }

  async function show(start) {
    const request = ++opened;
    frame();
    if (!modal.open) modal.showModal();
    const msg = qs('#ec-message');
    msg.textContent = '발급 권한과 상품 범위를 확인하고 있습니다.';
    try {
      const {grants, suppliers, today, contact, contacts=[], items} = await api('manage');
      if (request !== opened) return;
      const {codes, company, grade} = window.catalogSelection();
      const available=new Set(items.map(p=>p.code));
      const chosen=start==='selected'||(start==='all'&&draft!==null);
      const selected=new Set(codes.filter(c=>available.has(c)));
      const pending=new Set();
      let editing=null;
      if(start!=='new'&&draft){
        for(const code of draft.removed)selected.delete(code);
        for(const code of draft.added)if(available.has(code))selected.add(code);
        for(const code of draft.pending)if(available.has(code)&&!selected.has(code))pending.add(code);
      }
      function remember(){
        if(editing)return;
        const fromProposal=new Set(codes);
        const added=[...selected].filter(code=>!fromProposal.has(code));
        const removed=codes.filter(code=>!selected.has(code));
        draft=added.length||removed.length||pending.size?{added,removed,pending:[...pending]}:null;
      }
      msg.textContent = '';
      qs('#ec-content').innerHTML = `
        <div class="row ec-toolbar"><div class="tabbar"><button id="ec-new">${ic('Settings2')}발급 설정</button><button id="ec-existing">${ic('History')}발급 관리 (${grants.length})</button></div>
          <div class="cta" id="ec-actions"><button type="submit" form="ec-form" id="ec-preview">${ic('Eye')}거래처 미리보기</button>
          <button class="primary ec-submit" type="submit" form="ec-form">${ic('Link2')}발급 내용 확인</button></div>
        </div>
        <form id="ec-form" class="workspace">
          <section class="sheet"><h2>${ic('ShieldCheck')}거래처별 열람 권한</h2>
          <div class="editor">
          <label>거래처명<input name="company" required maxlength="70" placeholder="거래처명" value="${esc(company)}"></label>
          <label>카탈로그 제목<input name="title" required maxlength="90" value="소일브릿지 상품 제안서"></label>
          <div class="fieldset">상품 범위<div class="toggle">
            <label><input type="radio" name="scope" value="all" ${chosen?'':'checked'}>전체 상품</label>
            <label><input type="radio" name="scope" value="suppliers">업체별</label>
            <label><input type="radio" name="scope" value="selected" ${chosen?'checked':''}>선택 상품</label>
          </div>
            <div id="ec-suppliers" hidden>${suppliers.map(name=>`<label class="boxlabel"><input type="checkbox" name="supplier" value="${esc(name)}">${esc(name)}</label>`).join('')}</div>
          </div>
          <div class="fieldset">단가 열람 권한<div class="checks">
            ${['S','A','B'].map((g,i)=>`<label><input name="grade" type="checkbox" value="${g}" ${g===(grade||'A')?'checked':''}>${g} <small>${10+i*5}%</small></label>`).join('')}
          </div><small>체크한 금액만 공개하고 등급명은 숨깁니다. 배송비 별도 기준이며 네고·직접 입력 마진은 제외합니다.</small></div>
          <div class="fieldset"><label class="boxlabel"><input type="checkbox" name="ppt">PPT 제안서 다운로드 허용</label>
            <small>승인한 거래처만 체크하세요. 내려받은 파일은 회수할 수 없습니다.</small></div>
          <label>담당자${contacts.length?'<select name="contact" required></select>':'<input name="contact" required maxlength="50" value="'+esc(contact)+'">'}</label>
          <div class="pair"><label>전화번호<input name="phone" type="tel" maxlength="30" ${contacts.length?'readonly':'placeholder="선택 입력"'}></label>
            <label>열람 만료일<input type="date" name="untilDay" min="${today}" max="${dayAfter(today,365)}" value="${dayAfter(today,30)}" required></label></div>
          <label>카카오톡 상담 주소<input name="chat" type="url" maxlength="160" placeholder="https://open.kakao.com/o/…">
            <small>1:1 오픈채팅 또는 채널 링크를 입력하세요. 비워 두면 공유·복사를 사용합니다.</small></label>
          <details><summary>표지 로고</summary>
            <label>PNG 또는 JPG 2MB 이하<input type="file" name="logo" accept="image/png,image/jpeg"></label>
          </details>
          <div class="access"><b class="group">${ic('LockKeyhole')}열람 방식</b>
          <p>거래처 전용 링크와 별도 열람 코드</p>
          <small>사진 가장자리에 거래처명이 표시됩니다. 권한을 회수하면 열린 카탈로그도 닫힙니다.</small><small>전체·업체별 범위에는 새로 등록하는 상품도 포함됩니다. 만료일은 한국 시간 기준입니다.</small></div>
          </div></section>
          <section class="sheet"><h2>${ic('PackageCheck')}공개 상품 확인<span class="spacer"></span><span class="badge" id="ec-count"></span></h2>
            <div class="row adminbar"><div class="search">${ic('Search')}<input id="ec-q" type="search" placeholder="상품명, 매입처, 코드 검색" aria-label="공개 상품 검색"></div>
            <button type="button" id="ec-reset">검색 초기화</button>
            <small>직원용 · 공급 단가 (원)</small></div>
            <div class="ec-range">
              <label>금액 구간 <select id="ec-basis" aria-label="필터 기준 단가">
                ${['S','A','B'].map(g=>`<option ${g===(grade||'A')?'selected':''} value="${g}">${g} 단가</option>`).join('')}
              </select></label>
              <div class="ec-amounts"><input type="text" inputmode="numeric" id="ec-min" placeholder="최저가" aria-label="최저 단가" maxlength="20">
              <span>~</span><input type="text" inputmode="numeric" id="ec-max" placeholder="최고가" aria-label="최고 단가" maxlength="20"> 원</div>
              <small id="ec-filter-note" role="status"></small>
            </div>
            <div id="ec-basket" hidden>
              <label class="boxlabel"><input type="checkbox" id="ec-page">이 페이지 선택</label>
              <button type="button" id="ec-add" class="primary"></button>
              <button type="button" id="ec-picked" aria-pressed="false"></button>
              <button type="button" id="ec-clear-pending">체크 해제</button>
              <small id="ec-pick-note" role="status"></small>
            </div>
            <div class="table"><table><thead id="ec-head"></thead><tbody id="ec-rows"></tbody></table></div>
            <div class="row adminbar"><small id="ec-result"></small><div class="group"><button type="button" id="ec-prev">이전</button><button type="button" id="ec-next">다음</button></div></div>
            <div class="row adminfoot"><span class="group">${ic('Eye')}열람 가능 단가 <b id="ec-allowed"></b></span><small>매입처는 거래처 화면에 표시되지 않습니다.</small></div>
          </section>
        </form>
        <section id="ec-draft" hidden><button id="ec-back">${ic('ChevronLeft')}발급 설정으로 돌아가기</button></section>
        <div id="ec-list">${grants.map((g,i)=>{
          const status=g.revoked?'회수됨':g.untilDay<today?'만료':'발급됨';
          return `<article><strong>${esc(g.company)} · ${esc(g.title)}</strong>
            <p>${esc(scopeText(g))} · ${esc(g.grades.split('').join(' / '))} 단가 · ${esc(g.untilDay)}까지 · ${pptText(g)}</p><p>${esc(g.contact)} ${esc(g.phone)} · ${g.chat?"카카오톡 상담 연결":"카카오톡 공유·복사"}</p>
            <p>${status} · 열람 ${g.opens}회 ${g.lastOpen?' · 최근 '+new Date(g.lastOpen*1000).toLocaleString('ko-KR'):''}</p>
            ${!g.revoked?`<div class="ec-row">
              ${status==='발급됨'?`<button data-link="${i}">링크 복사</button><button data-edit="${i}">권한 변경</button>`:''}
              <button data-extend="${i}" ${g.untilDay>=dayAfter(today,365)?'disabled title="오늘부터 최대 365일까지 연장할 수 있습니다."':''}>기한 연장</button>
              <button data-stop="${i}">권한 회수</button></div>
              <div class="ec-extend" hidden></div>`:''}</article>`;
        }).join('')||'<p>아직 발급한 카탈로그가 없습니다.</p>'}</div>`;
      const form=qs('#ec-form');
      const el=form.elements;
      function chooseContact(name){
        const entry=contacts.find(c=>c.name===name);
        el.phone.value=entry?.phone||'';
        el.chat.value=entry?.chat||'';
      }
      if(contacts.length){
        for(const c of contacts)el.contact.add(new Option(c.name,c.name));
        const compact=s=>s.replace(/\s/g,'');
        const match=contacts.find(c=>compact(c.name)===compact(contact));
        if(!match)el.contact.add(new Option('담당자를 선택하세요',''),0);
        el.contact.value=match?.name||'';
        chooseContact(el.contact.value);
        el.contact.onchange=()=>chooseContact(el.contact.value);
      }
      el.chat.onpaste=e=>{
        const link=e.clipboardData?.getData('text')?.match(/https:\/\/open\.kakao\.com\/o\/[A-Za-z0-9_-]+/);
        if(link){e.preventDefault();el.chat.value=link[0];}
      };
      function tab(list) {
        form.hidden=list;
        qs('#ec-actions').hidden=list;
        qs('#ec-list').hidden=!list;
        qs('#ec-new').setAttribute('aria-pressed',!list);
        qs('#ec-existing').setAttribute('aria-pressed',list);
        msg.textContent='';
      }
      tab(start==='list');
      qs('#ec-new').onclick=()=>editing?show('new'):tab(false);
      qs('#ec-existing').onclick=()=>tab(true);
      let page=0;
      const limit=40;
      const order=chosen?[...items].sort((a,b)=>Number(selected.has(b.code))-Number(selected.has(a.code))):items;
      let shown=[], basketOnly=false;
      const minInput=qs('#ec-min'),maxInput=qs('#ec-max'),basis=qs('#ec-basis');
      const picked=qs('#ec-picked'),note=qs('#ec-pick-note');
      function clearFilters(){
        qs('#ec-q').value=minInput.value=maxInput.value='';
      }
      function syncBasket(){
        const pageCodes=shown.filter(p=>!selected.has(p.code));
        const n=pageCodes.filter(p=>pending.has(p.code)).length;
        const all=qs('#ec-page');
        all.disabled=!pageCodes.length;
        all.checked=!!n&&n===pageCodes.length;
        all.indeterminate=n>0&&n<pageCodes.length;
        qs('#ec-add').disabled=!pending.size;
        qs('#ec-add').textContent='선택상품 담기 ('+pending.size+')';
        qs('#ec-clear-pending').hidden=!pending.size;
        picked.setAttribute('aria-pressed',String(basketOnly));
        picked.textContent=basketOnly?'전체 목록 보기':'담은 상품 보기 ('+selected.size+')';
        note.textContent=pending.size?'다른 검색에서 체크한 상품까지 '+pending.size+'개를 함께 담습니다.':
          basketOnly?'빼기를 누르면 공개 목록에서 제외됩니다.':'검색어와 금액을 바꿔도 선택은 유지됩니다.';
      }
      const grades=()=>[...form.querySelectorAll('[name=grade]:checked')].map(el=>el.value);
      function draw(reset=true){
        if(reset)page=0;
        const scope=form.elements.scope.value;
        const pick=scope==='selected';
        qs('#ec-suppliers').hidden=scope!=='suppliers';
        qs('#ec-basket').hidden=!pick;
        const chosenSuppliers=new Set([...form.querySelectorAll('[name=supplier]:checked')].map(el=>el.value));
        const rates=grades();
        const words=qs('#ec-q').value.toLowerCase().trim().split(/\s+/);
        const pool=scope==='suppliers'?items.filter(p=>chosenSuppliers.has(p.supplier)):order;
        const min=parseWon(minInput.value),max=parseWon(maxInput.value);
        const invalid=Number.isNaN(min)||Number.isNaN(max);
        const reversed=min!==null&&max!==null&&min>max;
        const inRange=p=>{
          if(min===null&&max===null)return true;
          const value=p.prices[basis.value];
          return Number.isFinite(value)&&value>0&&(min===null||value>=min)&&(max===null||value<=max);
        };
        const filterNote=qs('#ec-filter-note');
        filterNote.classList.toggle('ec-error',invalid||reversed);
        filterNote.textContent=invalid?'금액은 원 단위 숫자로 입력하세요.':reversed?'최저가가 최고가보다 큽니다.':
          pick?'목록만 필터링합니다.':'검색 조건으로 공개 범위가 바뀌지 않습니다.';
        const filtered=invalid||reversed?[]:pool.filter(p=>(!pick||!basketOnly||selected.has(p.code))&&inRange(p)&&
          words.every(w=>[p.name,p.code,p.buyerCode,p.supplier].join(' ').toLowerCase().includes(w)));
        page=Math.min(page,Math.max(0,Math.ceil(filtered.length/limit)-1));
        shown=filtered.slice(page*limit,(page+1)*limit);
        const num=g=>rates.includes(g)?'num active':'num';
        qs('#ec-head').innerHTML='<tr><th>'+(pick?'선택':'공개')+'</th><th>사진</th><th>상품명 · 매입처</th>'+['S','A','B'].map(g=>`<th class="${num(g)}">${g} 단가</th>`).join('')+'</tr>';
        qs('#ec-rows').innerHTML=shown.map(p=>`<tr>
          <td>${pick&&selected.has(p.code)?
            `<button type="button" class="ec-remove" data-drop="${esc(p.code)}" aria-label="${esc(p.name)} 빼기">빼기</button>`:
            `<input type="checkbox" data-pick="${esc(p.code)}" aria-label="${esc(p.name)}" ${!pick?'disabled checked':pending.has(p.code)?'checked':''}>`}</td>
          <td>${p.photo?'<img loading="lazy" alt="" src="'+esc(p.photo)+'">':'—'}</td>
          <td><strong>${esc(p.name)}</strong><small>${esc(p.supplier||'매입처 확인 필요')} · ${esc(p.code)}${p.buyerCode&&p.buyerCode!==p.code?' · 거래처용 '+esc(p.buyerCode):''}</small>
            <small class="ec-delivery"><span>개별 택배비 ${p.singleBlocked?'개별 불가':won(p.single)}</span>
              <span>박스 입수량 ${p.pack?p.pack.toLocaleString('ko-KR')+'개':'확인 필요'}</span>
              <span>카톤 택배비 ${won(p.carton)}</span>
              ${Number.isFinite(p.bundle)?'<span>합포 택배비 '+won(p.bundle)+'</span>':''}</small></td>
          ${['S','A','B'].map(g=>`<td class="${num(g)}">${p.prices[g]?.toLocaleString('ko-KR')||'확인 필요'}</td>`).join('')}</tr>`).join('')||
          '<tr><td colspan="6">'+(scope==='suppliers'&&!pool.length?'매입 업체를 선택하세요.':'조건에 맞는 상품이 없습니다.')+'</td></tr>';
        if(pick)syncBasket();
        qs('#ec-count').textContent=(pick?selected.size:pool.length).toLocaleString('ko-KR')+'개 공개';
        qs('#ec-allowed').textContent=rates.length>1?rates.map((g,i)=>g+' → 단가 '+(i+1)).join(' · '):rates[0]||'선택 필요';
        qs('#ec-prev').disabled=!page;
        qs('#ec-next').disabled=(page+1)*limit>=filtered.length;
        qs('#ec-result').textContent=filtered.length?`${page*limit+1}–${page*limit+shown.length} / ${filtered.length.toLocaleString('ko-KR')}개`:'0개';
        if(reset)qs('.table').scrollTop=0;
      }
      draw();
      qs('#ec-prev').onclick=()=>{page--;draw(false);qs('.table').scrollTop=0;};
      qs('#ec-next').onclick=()=>{page++;draw(false);qs('.table').scrollTop=0;};
      const filters=[qs('#ec-q'),minInput,maxInput];
      for(const field of filters)field.oninput=()=>draw();
      for(const field of [minInput,maxInput])field.onblur=()=>{
        const amount=parseWon(field.value);
        if(Number.isFinite(amount))field.value=amount.toLocaleString('ko-KR');
      };
      basis.onchange=()=>draw();
      qs('#ec-reset').onclick=()=>{clearFilters();draw();};
      picked.onclick=()=>{basketOnly=!basketOnly;clearFilters();draw();};
      qs('#ec-add').onclick=()=>{
        const count=pending.size;
        for(const code of pending)selected.add(code);
        pending.clear();remember();draw(false);
        note.textContent=count+'개를 담았습니다. 총 '+selected.size+'개가 공개됩니다.';
        msg.textContent='';
      };
      qs('#ec-clear-pending').onclick=()=>{pending.clear();remember();draw(false);};
      qs('#ec-rows').onclick=e=>{
        const button=e.target.closest('[data-drop]');
        if(!button)return;
        selected.delete(button.dataset.drop);remember();draw(false);
      };
      form.onkeydown=e=>{if(e.key==='Enter'&&filters.includes(e.target))e.preventDefault();};
      form.onchange=e=>{
        const code=e.target.dataset.pick;
        if(code){
          e.target.checked?pending.add(code):pending.delete(code);
          remember();syncBasket();return;
        }
        if(e.target.id==='ec-page'){
          for(const p of shown)if(!selected.has(p.code)){
            e.target.checked?pending.add(p.code):pending.delete(p.code);
          }
          remember();draw(false);return;
        }
        if(e.target.type==='radio'||e.target.type==='checkbox')draw();
      };
      qs('#ec-back').onclick=()=>{
        qs('iframe')?.remove();
        qs('#ec-draft').hidden=true;
        qs('.ec-toolbar').hidden=false;
        tab(false);
      };
      qs('#ec-list').onclick=async e=>{
        const button=e.target.closest('button');
        if(!button || busy)return;
        if(button.dataset.link)return copy(url(grants[button.dataset.link].id),button);
        const extension=button.closest('article')?.querySelector('.ec-extend');
        if(button.dataset.extend!==undefined){
          const i=button.dataset.extend,g=grants[i];
          const max=dayAfter(today,365);
          const min=g.untilDay<today?today:dayAfter(g.untilDay,1);
          const base=g.untilDay<today?today:g.untilDay;
          const next=days=>dayAfter(base,days)>max?max:dayAfter(base,days);
          extension.innerHTML=`
            <strong>${g.untilDay<today?'만료된 카탈로그 다시 열기':'열람 기한 연장'}</strong>
            <div class="ec-row"><label>새 만료일 <input type="date" min="${min}" max="${max}" value="${next(30)}" required></label>
              ${[7,30,90].map(d=>`<button data-day="${dayAfter(base,d)}" ${dayAfter(base,d)>max?'disabled':''}>+${d}일</button>`).join('')}</div>
            <small>${g.untilDay<today?'오늘':'기존 만료일'} 기준 · 링크와 코드, 단가, 상품 범위, 다운로드 권한은 유지됩니다. 열린 화면에서는 다시 접속해야 합니다.</small>
            <div class="ec-row"><button data-cancel>취소</button><button class="primary" data-save-until="${i}">연장 저장</button></div>`;
          extension.hidden=false;
          extension.querySelector('input').focus();
          extension.scrollIntoView({block:'nearest'});
          return;
        }
        if(button.hasAttribute('data-cancel')){extension.hidden=true;return;}
        if(button.dataset.day){extension.querySelector('input').value=button.dataset.day;return;}
        if(button.dataset.saveUntil!==undefined){
          const g=grants[button.dataset.saveUntil],input=extension.querySelector('input');
          if(!input.reportValidity())return;
          const untilDay=input.value;
          if(!confirm(g.company+' · '+g.untilDay+' → '+untilDay+'\n기존 링크와 코드로 열람 기간을 연장할까요?'))return;
          busy=true;
          try{
            await api('extend',{id:g.id,version:g.version,untilDay});
            await show('list');
            qs('#ec-message').textContent=g.company+'의 열람 기한을 '+untilDay+'까지 연장했습니다.';
          }catch(err){msg.textContent=err.message;}
          finally{busy=false;}
          return;
        }
        if(button.dataset.edit!==undefined){
          const g=editing=grants[button.dataset.edit];
          form.reset();
          for(const key of ['company','title']){
            el[key].value=g[key];
            el[key].readOnly=true;
          }
          if(contacts.length){
            el.contact.querySelector('[data-previous]')?.remove();
            if(!contacts.some(c=>c.name===g.contact)){
              const old=new Option(g.contact,g.contact);
              old.dataset.previous='1';
              el.contact.add(old);
            }
          }
          el.contact.value=g.contact;
          el.phone.value=contacts.find(c=>c.name===g.contact)?.phone||g.phone;
          el.chat.value=g.chat;
          el.scope.value=g.scope;
          el.untilDay.value=g.untilDay;
          el.ppt.checked=g.ppt;
          qs('details').hidden=true;
          selected.clear();pending.clear();basketOnly=false;clearFilters();
          basis.value=g.grades[0];
          if(g.scope==='selected')for(const code of g.allowed)selected.add(code);
          for(const box of form.querySelectorAll('[name=grade]'))box.checked=g.grades.includes(box.value);
          for(const box of form.querySelectorAll('[name=supplier]'))box.checked=g.scope==='suppliers'&&g.allowed.includes(box.value);
          qs('.ec-submit').innerHTML=ic('ShieldCheck')+'권한 변경 저장';
          qs('#ec-new').textContent='새로 만들기';
          qs('#ec-title').textContent='전자카탈로그 권한 변경';
          tab(false);draw();modal.scrollTop=0;
          return;
        }
        const g=grants[button.dataset.stop];
        if(!confirm(g.company+'의 이 카탈로그 열람 권한을 회수할까요? 열려 있는 거래처 화면이 닫히고 기존 링크와 코드도 사용할 수 없게 됩니다.'))return;
        busy=true;
        try { await api('revoke',{id:g.id}); await show('list'); }
        catch(err){msg.textContent=err.message;}
        finally { busy=false; }
      };
      form.onsubmit=async e=>{
        e.preventDefault();
        if(busy)return;
        const preview=e.submitter?.id==='ec-preview';
        const fields=new FormData(form);
        const scope=fields.get('scope'), grades=fields.getAll('grade').join('');
        const allowed=scope==='selected'?[...selected]:scope==='suppliers'?fields.getAll('supplier'):[];
        if(scope==='selected'&&pending.size){
          msg.textContent='체크한 상품이 남았습니다. 선택상품 담기 또는 체크 해제를 눌러 주세요.';
          qs('#ec-add').focus();return;
        }
        if(!grades || (scope!=='all'&&!allowed.length)){
          msg.textContent='상품 범위와 허용할 단가를 선택해 주세요.';return;
        }
        const policy={scope, grades, allowed, ppt:fields.has('ppt')};
        for(const key of ['company','contact','title','phone','chat','untilDay'])policy[key]=fields.get(key).trim();
        const summary=policy.company+' · '+scopeText(policy)+' · '+grades.split('').join('/')+' 단가 · '+pptText(policy)+
          '\n'+policy.contact+' '+policy.phone+' · '+policy.untilDay+'까지\n'+(policy.chat||'카카오톡 공유·복사');
        if(!preview&&!confirm(summary+'\n\n'+(editing?'변경을 저장할까요? 열린 거래처 화면이 닫힙니다. 기존 링크와 코드로 다시 접속할 수 있습니다.':'이 설정으로 발급할까요?')))return;
        busy=true;
        msg.textContent=preview?'거래처 화면을 준비하고 있습니다.':editing?'권한을 변경하고 있습니다.':'발급 중입니다.';
        form.inert=true;
        try {
          const logo=fields.get('logo');
          if(logo?.size){
            if(logo.size>2*1024*1024)throw Error('2MB 이하의 로고를 선택해 주세요.');
            policy.logo=await new Promise((resolve,reject)=>{
              const reader=new FileReader();
              reader.onload=()=>resolve(reader.result.split(',')[1]);
              reader.onerror=()=>reject(Error('로고 파일을 읽을 수 없습니다.'));
              reader.readAsDataURL(logo);
            });
          }
          if(preview){
            const [draft,html]=await Promise.all([api('preview',policy),fetch('/static/e-catalog/index.html').then(r=>r.text())]);
            const iframe=document.createElement('iframe');
            iframe.title='거래처 미리보기';
            iframe.ecPreview={...draft,logo:policy.logo?'data:'+logo.type+';base64,'+policy.logo:''};
            iframe.srcdoc=html;
            qs('#ec-draft').append(iframe);
            qs('#ec-draft').hidden=false;
            form.hidden=qs('.ec-toolbar').hidden=true;
            modal.scrollTop=0;msg.textContent='';
            return;
          }
          if(editing){
            await api('update',{...policy,id:editing.id,version:editing.version});
            await show('list');
            qs('#ec-message').textContent='변경을 저장했습니다. 기존 링크와 열람 코드로 다시 접속할 수 있습니다.';
            return;
          }
          const result=await api('issue',policy);draft=null;msg.textContent='';receipt(result,policy);
        }
        catch(err){msg.textContent=err.message;}
        finally{busy=false;form.inert=false;}
      };
    } catch(error) { msg.textContent=error.message; }
  }
  document.addEventListener('click', event=>{
    const button=event.target.closest('[data-open-catalog]');
    if(button)show(button.dataset.openCatalog);
  });
})();
