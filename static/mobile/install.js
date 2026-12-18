// Keep account data online. Only the public launch URL and icons are installed.
(()=>{
  const guide=document.getElementById('install-guide');
  if(!guide)return;
  const apple=/iPhone|iPad|iPod/i.test(navigator.userAgent)||
    (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
  const android=/Android/i.test(navigator.userAgent);
  if(!apple&&!android&&!navigator.userAgentData?.mobile&&!document.getElementById('settings'))return;
  if(navigator.standalone||matchMedia('(display-mode: standalone)').matches)return;

  const ios='<p><strong>아이폰 · Safari</strong><br>공유 → 홈 화면에 추가 → 추가를 누르세요. ‘웹 앱으로 열기’가 보이면 켜 주세요.</p>';
  const chrome='<p><strong>안드로이드 · Chrome</strong><br>오른쪽 위 ⋮ 메뉴에서 ‘홈 화면에 추가’ 또는 ‘설치 및 바로가기 만들기’를 열고 설치를 누르세요.</p>';
  guide.innerHTML='<summary><img src="/static/mobile/icon-180.png" alt="">홈 화면에 추가</summary>'+
    '<button type="button" hidden>소일브릿지 앱 설치</button>'+
    (apple?ios:android?chrome:ios+chrome)+
    '<p>카카오톡에서 열었다면 먼저 휴대폰의 기본 브라우저로 여세요. 업무를 보려면 인터넷 연결과 로그인이 필요합니다.</p>';
  guide.hidden=false;

  const install=guide.querySelector('button');
  window.addEventListener('beforeinstallprompt',event=>{
    event.preventDefault();
    install.hidden=false;
    install.onclick=async()=>{
      install.hidden=true;
      try{
        const result=await event.prompt();
        if(result?.outcome==='accepted')guide.hidden=true;
      }catch{
        // Keep the browser-specific instructions available if the prompt expired.
        guide.open=true;
      }
    };
  });
  window.addEventListener('appinstalled',()=>{guide.hidden=true});
})();
