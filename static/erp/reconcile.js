// Local comparison of normalized, tab-separated statement rows with posted ledger events.
export const columns=["거래일","전표번호","구분","거래처코드","품목코드","수량","단가","세액","합계"];
const labels={sale:"매출",sale_return:"매출 반품",purchase:"매입",purchase_return:"매입 반품"};
const amount=n=>n.toLocaleString("ko-KR");
const key=r=>JSON.stringify([r.ref.toUpperCase(),r.type.endsWith(" 취소")]);
const net=r=>r.total*(r.type.includes("반품")?-1n:1n)*(r.type.endsWith(" 취소")?-1n:1n);
const sum=rows=>rows.reduce((n,r)=>n+net(r),0n);
function integer(s,label,signed=false){
  if(!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(s)||s.length>28||(!signed&&s.startsWith("-")))
    throw Error(label+"에 원 단위 정수를 입력하세요.");
  return BigInt(s.replaceAll(",",""));
}
function validDate(s){
  return /^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
}
export function compare({source,stated,party,side,from,to},activity,products){
  if(!party||!["sale","purchase"].includes(side)||!validDate(from)||!validDate(to)||from>to)
    throw Error("거래처와 조회 기간을 확인하세요.");
  const declared=integer(stated.trim(),"정산서 총액",true);
  const lines=source.replace(/^\uFEFF/,"").split(/\r\n?|\n/);
  const fields=line=>line.split("\t").map(s=>s.trim());
  if(fields(lines[0]).join("\t")!==columns.join("\t"))throw Error("첫 행의 열 이름과 순서를 확인하세요.");
  const allowed=[labels[side],labels[side+"_return"]];
  const outside=[],issues=[],seen=new Set();
  const issue=(r,reason,diff)=>issues.push({line:r.line,ref:r.ref,date:r.date,reason,diff});
  for(let i=1;i<lines.length;i++){
    if(!lines[i].trim())continue;
    const data=fields(lines[i]),line=i+1;
    const [date,ref,type,code,sku]=data;
    if(data.length!==columns.length||!ref||!sku||!validDate(date)||date<from||date>to||
       code.toUpperCase()!==party.code.toUpperCase()||!allowed.includes(type.replace(/ 취소$/,"")))
      throw Error(line+"행의 열 수, 날짜, 전표번호, 구분, 거래처·품목 코드를 확인하세요.");
    const [qty,price,tax,total]=data.slice(5).map((s,j)=>integer(s,line+"행 "+columns[j+5]));
    if(!qty||!price||!total)throw Error(line+"행의 수량·단가·합계는 양수로 입력하세요.");
    outside.push({line,date,ref,type,sku:sku.toUpperCase(),qty,price,tax,total});
  }
  if(!outside.length)throw Error("정산서 상세가 비어 있습니다.");
  const inside=activity.filter(a=>a.party_id===party.id&&a.effective_on>=from&&a.effective_on<=to&&
    [side,side+"_return"].includes(a.kind)).map(a=>({
      line:"ERP",ref:a.reference,date:a.effective_on,type:labels[a.kind]+(a.factor===-1?" 취소":""),
      sku:products.get(a.sku_id)?.toUpperCase()||"",qty:BigInt(a.quantity),price:BigInt(a.price),
      tax:BigInt(a.tax),total:BigInt(a.gross)
    }));
  const remaining=new Map(inside.map(r=>[key(r),r]));
  for(const r of outside){
    const k=key(r),e=remaining.get(k),reasons=[];
    if(seen.has(k))reasons.push("정산서 중복");
    else if(!e)reasons.push("ERP에 없음");
    seen.add(k);
    if(r.qty*r.price+r.tax!==r.total)reasons.push("정산서 계산 오류");
    if(e){
      remaining.delete(k);
      for(const [field,title] of Object.entries({date:"일자",type:"구분",sku:"품목",qty:"수량",price:"단가",tax:"세액",total:"합계"})){
        if(r[field]!==e[field])reasons.push(title+" "+(r[field]||"미지정")+" → "+(e[field]||"미지정"));
      }
    }
    if(reasons.length)issue(r,reasons.join(" · "),net(r)-(e?net(e):0n));
  }
  for(const r of remaining.values())issue(r,"정산서에 없음",-net(r));
  const external=sum(outside),internal=sum(inside);
  return {issues,declared,external,internal,ok:!issues.length&&external===declared&&declared===internal};
}

export function renderComparison(report){
  const {declared,external,internal,issues,ok}=report;
  return [(ok?"합계·상세 일치":"확인 필요")+"　상세 차이 "+issues.length+"건",
    "정산서 총액 "+amount(declared)+"원　상세 합 "+amount(external)+"원　ERP "+amount(internal)+"원",
    "총액 − ERP "+amount(declared-internal)+"원　총액 − 상세 "+amount(declared-external)+"원",
    ...issues.map(r=>r.line+(r.line==="ERP"?"":"행")+" · "+r.date+" · "+r.ref+"　"+r.reason+"　"+amount(r.diff)+"원")
  ].join("\n");
}
