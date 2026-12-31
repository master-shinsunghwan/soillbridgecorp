// Keep the current quantity or amount when scrolling a review or entry form.
// Only cancel over the active spinner. Leave browser zoom and other fields alone.
export function guardNumberWheel(event){
  const field=event.target;
  if(field.type==="number"&&field===field.ownerDocument.activeElement&&
    !field.disabled&&!field.readOnly&&!event.ctrlKey&&!event.metaKey)event.preventDefault();
}

export function bookingReviewAmount(row){
  // Undefined means no reviewed amount. Null means the recorded comparison is inconsistent.
  if(!row?.balju_line||row.cost_type||row.kind&&!["sale","purchase"].includes(row.kind))return;
  const {reviewed_amount:before,gross,tax,quantity,price}=row;
  if(before==null)return;
  if(!Number.isSafeInteger(before)||before<=0||!Number.isSafeInteger(gross)||gross<=0||
      (before!==gross&&Math.round(before/10)*10!==gross))return null;
  if(tax!=null){
    if(!Number.isSafeInteger(tax)||tax<0||tax>=gross||before<gross-tax)return null;
    if(quantity!=null&&price!=null&&(!Number.isSafeInteger(quantity)||quantity<=0||
        !Number.isSafeInteger(price)||price<=0||quantity*price!==gross-tax))return null;
  }
  return before;
}

export function entryAmountIssue(row){
  if(!/^\d{1,8}$/.test(row.qty)||Number(row.qty)<=0)return {field:"qty",message:"수량을 1~99,999,999 사이의 정수로 입력하세요."};
  if(!/^\d{1,12}$/.test(row.price)||Number(row.price)<=0)return {field:"price",message:"단가를 1원 이상의 12자리 이내 정수로 입력하세요."};
  const supply=BigInt(row.qty)*BigInt(row.price);
  if(supply>=1000000000000n)return {field:"price",message:"수량과 단가의 곱이 1조 원 미만이어야 합니다."};
  if(!/^\d{1,12}$/.test(row.tax))return {field:"tax",message:"세액을 입력하세요. 세액이 없으면 0을 입력하세요."};
  if(supply+BigInt(row.tax)>=1000000000000n)return {field:"tax",message:"세액을 포함한 합계가 1조 원 미만이어야 합니다."};
  return null;
}

// Round once after quantity × unit price. Neither the supply nor unit price changes.
export function roundItemGross(qty,price,tax,exempt=false){
  if(entryAmountIssue({qty,price,tax}))return null;
  const supply=BigInt(qty)*BigInt(price),before=supply+BigInt(tax);
  const gross=(before+5n)/10n*10n;
  if(before===gross)return null;
  if(exempt&&BigInt(tax)===0n)return {error:"면세 품목은 세액을 늘릴 수 없습니다. 공급가액이 10원 단위가 되도록 단가·수량을 확인하세요."};
  if(gross<supply)return {error:"10원 단위 반올림 시 세액이 음수가 됩니다. 단가·수량과 세액을 확인하세요."};
  if(gross>=1000000000000n)return {error:"10원 단위 반올림 후 합계가 12자리를 초과합니다."};
  return {before:Number(before),gross:Number(gross),tax:Number(gross-supply),delta:Number(gross-before)};
}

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
