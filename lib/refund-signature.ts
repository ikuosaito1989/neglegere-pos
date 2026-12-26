import { z } from "zod";

export const signatureOrigin = "https://neglegere.com";
export const signatureUrl = signatureOrigin + "/pos-refund-sign";
export const signatureByteLimit = 128 * 1024;
export const signatureWidthLimit = 1024;
export const signatureHeightLimit = 512;
const prefix = "data:image/png;base64,";
const magic = [137,80,78,71,13,10,26,10];

export type SignatureRejectCode = "S01" | "S02" | "S03" | "S04" | "S05" | "S06" | "S07";
export type SignatureTransport = "base64-v2" | "arraybuffer-v2";
class SignatureReceiptError extends Error {
  readonly code: SignatureRejectCode;
  constructor(code:SignatureRejectCode) {super("署名画像を確認できませんでした（"+code+"）");this.code=code;}
}
export const signatureRejectCode = (error:unknown): SignatureRejectCode => error instanceof SignatureReceiptError ? error.code : "S07";
function check(ok:unknown,code:SignatureRejectCode): asserts ok {
  if(!ok)throw new SignatureReceiptError(code);
}
function crc32(bytes: Uint8Array) {
  let crc=-1;
  for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++) crc=(crc>>>1)^(0xedb88320&-(crc&1));}
  return (crc^-1)>>>0;
}
function inspectSignature(bytes:Uint8Array,canonical=false) {
  check(bytes.length>0 && bytes.length<=signatureByteLimit,"S02");
  check(bytes.length>=45 && magic.every((v,i)=>bytes[i]===v),"S03");
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  check(view.getUint32(8)===13 && String.fromCharCode(...bytes.subarray(12,16))==="IHDR","S03");
  const width=view.getUint32(16),height=view.getUint32(20);
  check(width>0 && height>0 && width<=signatureWidthLimit && height<=signatureHeightLimit,"S03");
  const channels=bytes[25]===6?4:bytes[25]===2?3:0;
  check(channels && (!canonical || channels===4) && bytes[24]===8 && bytes.slice(26,29).every(v=>v===0),"S04");
  // Restrict to an ordinary single non-interlaced RGB/RGBA PNG. Whitelist the
  // same small ancillary metadata as the server; v2 canonical export is minimal.
  let offset=8,idat=false;
  const parts:Uint8Array<ArrayBuffer>[]=[];
  const known=new Map([["sRGB",1],["pHYs",9],["gAMA",4],["cHRM",32],["cICP",4],["sBIT",channels]]);
  const seen=new Set<string>();
  while(offset+12<=bytes.length) {
    const length=view.getUint32(offset);
    check(length<=bytes.length-offset-12,"S04");
    const type=String.fromCharCode(...bytes.subarray(offset+4,offset+8));
    check(crc32(bytes.subarray(offset+4,offset+8+length))===view.getUint32(offset+8+length),"S04");
    if(offset!==8 && type!=="IDAT" && type!=="IEND") {
      check(!canonical && !idat && !seen.has(type) && (type==="iCCP" ? length<=4096 : known.get(type)===length),"S04");
      seen.add(type);
    }
    if(type==="IDAT"){idat=true;parts.push(bytes.slice(offset+8,offset+8+length));}
    offset+=length+12;
    if(type==="IEND") {
      check(length===0 && offset===bytes.length && idat,"S04");
      return {width,height,channels,parts};
    }
  }
  throw new SignatureReceiptError("S04");
}
export function signatureDimensions(bytes:Uint8Array) {
  try {const {width,height}=inspectSignature(bytes);return {width,height};}
  catch {return undefined;}
}
function decodeBase64(encoded:unknown):Uint8Array<ArrayBuffer> {
  check(typeof encoded==="string","S01");
  check(encoded.length>0 && encoded.length<=Math.ceil(signatureByteLimit/3)*4 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(encoded) && encoded.length%4===0,"S02");
  let raw:string;
  try {raw=atob(encoded);} catch {throw new SignatureReceiptError("S02");}
  check(raw.length>0 && raw.length<=signatureByteLimit && btoa(raw)===encoded,"S02");
  return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
export function signatureBytes(value:string) {
  check(value.startsWith(prefix),"S01");
  const bytes=decodeBase64(value.slice(prefix.length));
  inspectSignature(bytes);
  return bytes;
}
export const signatureData=z.string().refine(value=>{
  try {signatureBytes(value);return true;} catch {return false;}
},"署名画像のサイズ・形式を確認してください");
export const refundSignatureRecord=z.object({
  saleId:z.string().min(1),refundId:z.string().min(1),signature:signatureData
});
export type RefundSignatureRecord=z.infer<typeof refundSignatureRecord>;
export type SignatureMessage={
  type:"pos-refund-sign:ready"|"pos-refund-sign:result"|"pos-refund-sign:cancel"|"pos-refund-sign:error";
  session:string;version:1|2;image?:unknown;imageBase64?:unknown;imageBytes?:unknown;
  retry?:true;attempt?:string;transports?:unknown;transport?:unknown;
};
export function signatureMessage(event:MessageEvent,source:Window|null,session:string):SignatureMessage|undefined {
  if(!source || event.source!==source || event.origin!==signatureOrigin)return;
  const data=event.data;
  if(!data || typeof data!=="object" || data.session!==session ||
    !["pos-refund-sign:ready","pos-refund-sign:result","pos-refund-sign:cancel","pos-refund-sign:error"].includes(data.type) ||
    (data.version!==1 && !(data.version===2 && data.type==="pos-refund-sign:result"))) return;
  return data;
}
export function chooseSignatureTransport(offers:unknown):SignatureTransport|undefined {
  if(!Array.isArray(offers))return;
  if(offers.includes("base64-v2"))return "base64-v2";
  if(offers.includes("arraybuffer-v2"))return "arraybuffer-v2";
}
async function readLegacyBlob(value:unknown):Promise<Uint8Array<ArrayBuffer>> {
  check(value && Object.prototype.toString.call(value)==="[object Blob]","S01");
  const blob=value as Blob;
  check(blob.type==="image/png","S01");
  check(Number.isSafeInteger(blob.size) && blob.size>0 && blob.size<=signatureByteLimit,"S02");
  let buffer:ArrayBuffer;
  let readTimeout:ReturnType<typeof setTimeout>|undefined;
  try {buffer=await Promise.race([Blob.prototype.arrayBuffer.call(blob),new Promise<never>((_,reject)=>{readTimeout=setTimeout(()=>reject(Error("Blob read timeout")),4000);})]);}
  catch {
    try {
      buffer=await new Promise<ArrayBuffer>((resolve,reject)=>{
        const reader=new FileReader();
        const timeout=setTimeout(()=>{reader.abort();reject(Error("read timeout"));},5000);
        reader.onload=()=>{clearTimeout(timeout);reader.result instanceof ArrayBuffer?resolve(reader.result):reject(Error("Blob read"));};
        reader.onabort=reader.onerror=()=>{clearTimeout(timeout);reject(Error("Blob read"));};
        reader.readAsArrayBuffer(blob);
      });
    } catch {throw new SignatureReceiptError("S01");}
  } finally {clearTimeout(readTimeout);}
  check(buffer.byteLength===blob.size,"S01");
  return new Uint8Array(buffer);
}
export async function readSignatureResult(message:SignatureMessage,transport?:SignatureTransport):Promise<Uint8Array<ArrayBuffer>> {
  if(!transport){check(message.version===1,"S01");return readLegacyBlob(message.image);}
  check(message.version===2 && message.transport===transport,"S01");
  if(transport==="base64-v2"){
    check(message.image===undefined && message.imageBytes===undefined,"S01");
    return decodeBase64(message.imageBase64);
  }
  check(message.image===undefined && message.imageBase64===undefined,"S01");
  const value=message.imageBytes;
  check(value && Object.prototype.toString.call(value)==="[object ArrayBuffer]","S01");
  try {
    const b=value as ArrayBuffer;
    check(Number.isSafeInteger(b.byteLength)&&b.byteLength>0&&b.byteLength<=signatureByteLimit,"S02");
    return new Uint8Array(ArrayBuffer.prototype.slice.call(b,0));
  } catch(error) {
    if(error instanceof SignatureReceiptError)throw error;
    throw new SignatureReceiptError("S01");
  }
}
function dataUrl(bytes:Uint8Array) {
  let encoded="";
  for(let i=0;i<bytes.length;i+=8192)encoded+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return prefix+btoa(encoded);
}
async function imageDimensions(src:string) {
  const img=new Image();
  await new Promise<void>((resolve,reject)=>{
    const timeout=window.setTimeout(()=>done(Error("image load timeout")),6000);
    function done(error?:Error) {
      window.clearTimeout(timeout);img.onload=null;img.onerror=null;
      if(error)reject(error);else resolve();
    }
    img.onload=()=>done();img.onerror=()=>done(Error("image load failed"));
    try {img.src=src;} catch {done(Error("image load failed"));}
  });
  return {width:img.naturalWidth,height:img.naturalHeight};
}
async function bitmapDimensions(bytes:Uint8Array<ArrayBuffer>) {
  if(typeof createImageBitmap!=="function")throw Error("bitmap unavailable");
  const blob=new Blob([bytes],{type:"image/png"});
  let expired=false,timer:ReturnType<typeof setTimeout>|undefined;
  try {
    const bitmap=await Promise.race([
      createImageBitmap(blob).then(bitmap=>{if(expired){bitmap.close();throw Error("bitmap timeout");}return bitmap;}),
      new Promise<never>((_,reject)=>{timer=setTimeout(()=>{expired=true;reject(Error("bitmap timeout"));},6000);})
    ]);
    try {return {width:bitmap.width,height:bitmap.height};} finally {bitmap.close();}
  } finally {clearTimeout(timer);}
}
// Canonical v2 export can still hit an iOS image decoder bug. Native bounded
// zlib decompression verifies the entire exact RGB(A) pixel stream as a final
// fallback, including filters and nonempty alpha, without rendering or trusting
// header bytes alone. No authorizations or signature/image data leave the page.
async function verifyPixels(expected:ReturnType<typeof inspectSignature>) {
  if(typeof DecompressionStream!=="function")throw Error("decompress unavailable");
  const {width,height,channels,parts}=expected;
  const stride=width*channels,max=(stride+1)*height;
  check(max<=2*1024*1024+512,"S03");
  const reader=new Blob(parts).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  const pixels=new Uint8Array(max);
  let count=0,expired=false;
  const timeout=setTimeout(()=>{expired=true;void reader.cancel().catch(()=>undefined);},5000);
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      check(count+value.length<=max,"S04");
      pixels.set(value,count);count+=value.length;
    }
  } catch(error) {
    if(error instanceof SignatureReceiptError)throw error;
    throw new SignatureReceiptError(expired?"S05":"S04");
  } finally {clearTimeout(timeout);await reader.cancel().catch(()=>undefined);}
  check(!expired,"S05");
  check(count===max,"S04");
  // The deflate decoder must consume exactly one RFC1950 stream, including
  // its Adler-32 trailer. Verify the expected trailer again at the raw-byte
  // boundary; browser CI exercises bad checksum and trailing-stream input.
  let a=1,b=0;
  for(const value of pixels){a=(a+value)%65521;b=(b+a)%65521;}
  const compressed=new Uint8Array(parts.reduce((n,part)=>n+part.length,0));
  let offset=0;for(const part of parts){compressed.set(part,offset);offset+=part.length;}
  check(compressed.length>=6 && new DataView(compressed.buffer).getUint32(compressed.length-4)===((b<<16)|a)>>>0,"S04");
  const previous=new Uint8Array(stride);
  let visible=false;
  for(let y=0;y<height;y++){
    const base=y*(stride+1),filter=pixels[base];
    check(filter<=4,"S04");
    const row=pixels.subarray(base+1,base+1+stride);
    for(let x=0;x<stride;x++){
      const a=x>=channels?row[x-channels]:0,b=previous[x],c=x>=channels?previous[x-channels]:0;
      const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);
      const prediction=filter===1?a:filter===2?b:filter===3?(a+b)>>>1:filter===4?(pa<=pb&&pa<=pc?a:pb<=pc?b:c):0;
      row[x]=(row[x]+prediction)&255;
      if(channels===3 || (x%4===3 && row[x]>0))visible=true;
    }
    previous.set(row);
  }
  check(visible,"S04");
}
export async function validateSignatureResult(message:SignatureMessage,transport?:SignatureTransport) {
  const bytes=await readSignatureResult(message,transport);
  const expected=inspectSignature(bytes,Boolean(transport));
  const src=dataUrl(bytes);
  let size:{width:number;height:number}|undefined;
  try {size=await imageDimensions(src);} catch {
    try {size=await bitmapDimensions(bytes);} catch {
      // The legacy blob may be arbitrary metadata; only negotiated v2 bytes
      // use the final native pixel-stream verification.
      if(!transport)throw new SignatureReceiptError("S05");
      try {await verifyPixels(expected);return src;} catch(error) {
        if(error instanceof SignatureReceiptError)throw error;
        throw new SignatureReceiptError("S05");
      }
    }
  }
  check(size.width===expected.width && size.height===expected.height,"S06");
  return src;
}
export function validateSignatureBlob(blob:unknown) {
  return validateSignatureResult({type:"pos-refund-sign:result",version:1,session:"",image:blob});
}
