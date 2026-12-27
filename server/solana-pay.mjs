// Product-neutral transport. Recipient configuration must come from the
// server-side product adapter, never a checkout payload or query string.
import bs58 from 'bs58';
import QRCode from 'qrcode';
import {randomBytes} from 'node:crypto';

export const newReference=()=>bs58.encode(randomBytes(32));
export const decimals={SOL:9,USDC:6};
export function amount(order){
  const n=decimals[order.asset], raw=String(order.units).padStart(n+1,'0');
  return raw.slice(0,-n)+'.'+raw.slice(-n);
}
export async function routeFor(db,reference){
  return (await db.query('SELECT product,order_id,subject_id,settled_signature FROM solana_pay_routes WHERE reference=$1',[reference])).rows[0];
}
export const mint='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const token='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const system='11111111111111111111111111111111';
const compute='ComputeBudget111111111111111111111111111111';
const genesis='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
export async function rpc(method,params=[]){
  const res=await fetch('https://api.mainnet-beta.solana.com',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:1,jsonrpc:'2.0',method,params})
  });
  if(!res.ok)throw Error('RPC unavailable');
  // Preserve large SOL treasury balances even above JS safe integer range.
  const data=JSON.parse(await res.text(),(k,v,ctx)=>{
    if(typeof v==='number'&&!Number.isSafeInteger(v)){
      if(!ctx?.source)throw Error('Inexact RPC amount');
      return ctx.source;
    }
    return v;
  });
  if(data.error||data.id!==1||!('result' in data))throw Error('Incomplete RPC response');
  return data.result;
}

export function solanaPay({treasury,ata,label}){
  if(!label||bs58.decode(treasury).length!==32||bs58.decode(ata).length!==32)throw Error('Missing product destination');
  async function walletRequest(o,call=rpc){
    if(o.state!=='pending'||!(o.expires_at instanceof Date)||!(o.expires_at>new Date()))throw Error('No payable order');
    await checkNetwork(o.asset,call);
    if(o.expires_at<=new Date())throw Error('Expired');
    const params=new URLSearchParams({amount:amount(o),reference:o.reference,label});
    if(o.asset==='USDC')params.set('spl-token',mint);
    const uri='solana:'+treasury+'?'+params;
    return {uri,qr:await QRCode.toDataURL(uri,{width:360})};
  }

  async function checkNetwork(asset,call=rpc){
    if(await call('getGenesisHash')!==genesis)throw Error('Wrong network');
    if(asset==='SOL')return;
    const {value:[m,a]}=await call('getMultipleAccounts',[[mint,ata],{commitment:'finalized',encoding:'jsonParsed'}]);
    const info=a?.data?.parsed?.info;
    if(asset!=='USDC'||m?.owner!==token||m.data.parsed.info.decimals!==6||!m.data.parsed.info.isInitialized||
      a?.owner!==token||info?.state!=='initialized'||info.delegate||info.closeAuthority||info.mint!==mint||info.owner!==treasury)
      throw Error('USDC unavailable. Treasury must verify its associated account.');
  }

  function classify(o,sig,tx){
    if(!tx?.meta||!Number.isSafeInteger(tx.blockTime))return 'retry';
    const {transaction:{message:m,signatures},meta,blockTime}=tx;
    if(signatures[0]!==sig||meta.err!==null)return 'failed';
    if(blockTime*1000<o.created_at.getTime()-1000||blockTime*1000>o.expires_at.getTime())return 'outside-window';
    if(m.addressTableLookups?.length||meta.innerInstructions?.some(group=>group.instructions.length))return 'complex';
    const keys=m.accountKeys, header=m.header;
    const instructions=m.instructions.filter(i=>keys[i.programIdIndex]!==compute);
    if(instructions.length!==1)return 'complex';
    const ix=instructions[0], indices=ix.accounts;
    const ref=keys.indexOf(o.reference);
    if(ref<keys.length-header.numReadonlyUnsignedAccounts||ref<0||indices.at(-1)!==ref)return 'reference';
    const bytes=Buffer.from(bs58.decode(ix.data));
    let received,expected;
    if(o.asset==='SOL'){
      const [from,to]=indices;
      if(keys[ix.programIdIndex]!==system||indices.length!==3||from>=header.numRequiredSignatures||
        keys[to]!==treasury||keys[from]===treasury||bytes.length!==12||bytes.readUInt32LE()!==2)return 'destination-or-asset';
      expected=bytes.readBigUInt64LE(4);
      received=BigInt(meta.postBalances[to])-BigInt(meta.preBalances[to]);
    }else{
      const [from,coin,to,owner]=indices;
      if(o.asset!=='USDC'||keys[ix.programIdIndex]!==token||indices.length!==5||keys[coin]!==mint||
        keys[to]!==ata||from===to||keys[owner]===treasury||owner>=header.numRequiredSignatures||bytes.length!==10||bytes[0]!==12||bytes[9]!==6)return 'destination-or-asset';
      const balance=rows=>rows.find(b=>b.accountIndex===to&&b.owner===treasury&&b.mint===mint&&b.programId===token&&b.uiTokenAmount.decimals===6);
      const pre=balance(meta.preTokenBalances),post=balance(meta.postTokenBalances);
      if(!pre||!post)return 'token-account';
      expected=bytes.readBigUInt64LE(1);
      received=BigInt(post.uiTokenAmount.amount)-BigInt(pre.uiTokenAmount.amount);
    }
    if(received!==expected)return 'inconsistent';
    return received===BigInt(o.units)?'exact':received<BigInt(o.units)?'underpaid':'overpaid';
  }

  return {walletRequest,checkNetwork,classify};
}
