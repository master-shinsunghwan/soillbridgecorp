(() => {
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
  let opened = 0, busy = false;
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
    modal.innerHTML = '<header><h2 id="ec-title">전자카탈로그 만들기</h2><button type="button" id="ec-close">닫기</button></header>' +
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
        <p>${esc(scopeText(policy))} · ${policy.grades.split('').join(' / ')} 단가 · ${policy.untilDay}까지</p></div>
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
      const {grants, suppliers, today, contact} = await api('manage');
      if (request !== opened) return;
      const {codes, company, grade} = window.catalogSelection();
      const chosen = start === 'selected' && codes.length;
      msg.textContent = '';
      qs('#ec-content').innerHTML = `
        <div class="ec-row ec-tabs"><button id="ec-new">새로 만들기</button><button id="ec-existing">발급 관리 (${grants.length})</button></div>
        <form id="ec-form">
          <label>열람 거래처<input name="company" required maxlength="70" placeholder="거래처명" value="${esc(company)}"></label>
          <label>카탈로그 제목<input name="title" required maxlength="90" value="소일브릿지 상품 제안서"></label>
          <label>표지 로고 · 기본 소일브릿지 (선택, PNG·JPG 2MB 이하)<input type="file" name="logo" accept="image/png,image/jpeg"></label>
          <fieldset><legend>공개할 상품</legend>
            <label><input type="radio" name="scope" value="selected" ${!codes.length?'disabled':''} ${chosen?'checked':''}>선택 상품 ${codes.length}개</label>
            <label><input type="radio" name="scope" value="suppliers">매입 업체별</label>
            <label><input type="radio" name="scope" value="all" ${chosen?'':'checked'}>전체 상품</label>
            <div id="ec-suppliers" hidden>${suppliers.map(name=>`<label><input type="checkbox" name="supplier" value="${esc(name)}">${esc(name)}</label>`).join('')}</div>
          </fieldset>
          <fieldset><legend>거래처가 볼 수 있는 공급 단가</legend>
            ${['S','A','B'].map((g,i)=>`<label><input name="grade" type="checkbox" value="${g}" ${g===(grade||'A')?'checked':''}>${g} (${10+i*5}%)</label>`).join('')}
            <p>선택한 등급만 표시합니다. 여러 등급을 허용하면 거래처가 단가를 바꿔 볼 수 있습니다.</p>
          </fieldset>
          <div class="ec-pair"><label>담당자<input name="contact" required maxlength="50" value="${esc(contact)}"></label>
            <label>연락처<input name="phone" type="tel" maxlength="30" placeholder="선택 입력"></label></div>
          <label>열람 만료일 · 한국 시간 기준 당일 포함<input type="date" name="untilDay" min="${today}" max="${dayAfter(today,365)}" value="${dayAfter(today,30)}" required></label>
          <div class="ec-note">상품검색의 최신 기본 단가를 적용합니다. 네고·직접 입력 마진은 적용되지 않으며 배송비는 별도입니다. 전체·업체별 범위에는 이후 추가되는 상품도 포함됩니다.</div>
          <button class="ec-submit" type="submit">전용 링크와 열람 코드 발급</button>
        </form>
        <div id="ec-list">${grants.map((g,i)=>{
          const status=g.revoked?'회수됨':g.untilDay<today?'만료':'발급됨';
          return `<article><strong>${esc(g.company)} · ${esc(g.title)}</strong>
            <p>${esc(scopeText(g))} · ${esc(g.grades.split('').join(' / '))} 단가 · ${esc(g.untilDay)}까지</p>
            <p>${status} · 열람 ${g.opens}회 ${g.lastOpen?' · 최근 '+new Date(g.lastOpen*1000).toLocaleString('ko-KR'):''}</p>
            ${status==='발급됨'?`<div class="ec-row"><button data-link="${i}">링크 복사</button><button data-stop="${i}">권한 회수</button></div>`:''}</article>`;
        }).join('')||'<p>아직 발급한 카탈로그가 없습니다.</p>'}</div>`;
      const form=qs('#ec-form');
      function tab(list) {
        form.hidden=list;
        qs('#ec-list').hidden=!list;
        qs('#ec-new').setAttribute('aria-pressed',!list);
        qs('#ec-existing').setAttribute('aria-pressed',list);
        msg.textContent='';
      }
      tab(start==='list');
      qs('#ec-new').onclick=()=>tab(false);
      qs('#ec-existing').onclick=()=>tab(true);
      form.onchange=()=>{ qs('#ec-suppliers').hidden=form.elements.scope.value!=='suppliers'; };
      qs('#ec-list').onclick=async e=>{
        const button=e.target.closest('button');
        if(!button || busy)return;
        if(button.dataset.link)return copy(url(grants[button.dataset.link].id),button);
        const g=grants[button.dataset.stop];
        if(!confirm(g.company+'의 이 카탈로그 열람 권한을 회수할까요? 기존 링크와 코드를 사용할 수 없게 됩니다.'))return;
        busy=true;
        try { await api('revoke',{id:g.id}); await show('list'); }
        catch(err){msg.textContent=err.message;}
        finally { busy=false; }
      };
      form.onsubmit=async e=>{
        e.preventDefault();
        if(busy)return;
        const fields=new FormData(form);
        const scope=fields.get('scope'), grades=fields.getAll('grade').join('');
        const allowed=scope==='selected'?codes:scope==='suppliers'?fields.getAll('supplier'):[];
        if(!grades || (scope!=='all'&&!allowed.length)){
          msg.textContent='상품 범위와 허용할 단가를 선택해 주세요.';return;
        }
        const policy={scope, grades, allowed};
        for(const key of ['company','contact','title','phone','untilDay'])policy[key]=fields.get(key).trim();
        if(!confirm(policy.company+'에 '+scopeText(policy)+' · '+grades.split('').join('/')+' 단가 열람을 허용할까요?'))return;
        busy=true;
        msg.textContent='발급 중입니다.';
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
          const result=await api('issue',policy);msg.textContent='';receipt(result,policy);
        }
        catch(err){msg.textContent=err.message;}
        finally{busy=false;}
      };
    } catch(error) { msg.textContent=error.message; }
  }
  document.addEventListener('click', event=>{
    const button=event.target.closest('[data-open-catalog]');
    if(button)show(button.dataset.openCatalog);
  });
})();
