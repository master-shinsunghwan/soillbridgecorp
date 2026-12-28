// Screen amounts only. Never infer currency from identifiers, quantities, memos or dates.
function integerAmount(value){
  if(value==null||value==="")return null;
  if(typeof value==="bigint")return value;
  const raw=String(value);
  if(!/^[+\-−]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:원)?$/.test(raw))return null;
  return BigInt(raw.replaceAll(",","").replace("−","-").replace("원",""));
}

export function amountTone(value){
  const n=integerAmount(value);
  return n==null?"":n<0n?"negative":n===0n?"zero":"positive";
}

// Keep full precision even for totals above Number.MAX_SAFE_INTEGER.
export function amountHTML(value,won=false){
  const n=integerAmount(value);
  if(n==null)return "";
  const raw=String(value),tone=amountTone(n);
  const sign=raw.startsWith("+")&&n>0n?"+":"";
  return '<span data-amount="'+tone+'">'+sign+n.toLocaleString("ko-KR")+(won||raw.endsWith("원")?"원":"")+'</span>';
}

// Call only on already escaped, system-generated financial descriptions.
export function highlightWon(escaped){
  return escaped.replace(/[+\-−]?\d[\d,]*원/g,text=>amountHTML(text)||text);
}

export function markAmount(element,value){
  const tone=amountTone(value);
  if(tone)element.dataset.amount=tone;
  else delete element.dataset.amount;
  return element;
}
