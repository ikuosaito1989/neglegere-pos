import { z } from "zod";

export const signatureOrigin = "https://neglegere.com";
export const signatureUrl = signatureOrigin + "/pos-refund-sign";
export const signatureByteLimit = 128 * 1024;
export const signatureWidthLimit = 1024;
export const signatureHeightLimit = 512;
const prefix = "data:image/png;base64,";
const magic = [137,80,78,71,13,10,26,10];

function crc32(bytes: Uint8Array) {
  let crc=-1;
  for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++) crc=(crc>>>1)^(0xedb88320&-(crc&1));}
  return (crc^-1)>>>0;
}
export function signatureDimensions(bytes: Uint8Array) {
  if (bytes.length < 45 || bytes.length > signatureByteLimit || !magic.every((v,i)=>bytes[i]===v)) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || String.fromCharCode(...bytes.subarray(12,16)) !== "IHDR") return;
  const width = view.getUint32(16), height = view.getUint32(20);
  const channels = bytes[25] === 6 ? 4 : bytes[25] === 2 ? 3 : 0;
  if (!width || !height || width > signatureWidthLimit || height > signatureHeightLimit || !channels || bytes[24]!==8 || bytes.slice(26,29).some(v=>v!==0)) return;
  // Restrict the envelope to a single ordinary PNG with one end marker.
  let offset = 8, idat = false;
  const known = new Map([["sRGB",1],["pHYs",9],["gAMA",4],["cHRM",32],["cICP",4],["sBIT",channels]]);
  const seen = new Set<string>();
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    if (length > bytes.length - offset - 12) return;
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (crc32(bytes.subarray(offset+4,offset+8+length))!==view.getUint32(offset+8+length)) return;
    if (offset!==8 && type!=="IDAT" && type!=="IEND") {
      if(idat || seen.has(type) || (type==="iCCP" ? length>4096 : known.get(type)!==length)) return;
      seen.add(type);
    }
    if (type === "IDAT") idat = true;
    offset += length + 12;
    if (type === "IEND") return length === 0 && offset === bytes.length && idat ? {width,height} : undefined;
  }
}
export function signatureBytes(value: string) {
  if (!value.startsWith(prefix) || value.length > prefix.length + Math.ceil(signatureByteLimit / 3) * 4) throw Error("署名画像の容量・形式を確認してください");
  const encoded = value.slice(prefix.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) throw Error("署名画像の形式を確認してください");
  const raw=atob(encoded);
  if(btoa(raw)!==encoded) throw Error("署名画像の形式を確認してください");
  const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
  if (!signatureDimensions(bytes)) throw Error("署名画像のサイズ・形式を確認してください");
  return bytes;
}
export const signatureData = z.string().refine(value => {
  try { signatureBytes(value); return true; } catch { return false; }
}, "署名画像のサイズ・形式を確認してください");
export const refundSignatureRecord = z.object({
  saleId:z.string().min(1), refundId:z.string().min(1), signature:signatureData
});
export type RefundSignatureRecord = z.infer<typeof refundSignatureRecord>;
export type SignatureMessage = { type: "pos-refund-sign:ready" | "pos-refund-sign:result" | "pos-refund-sign:cancel" | "pos-refund-sign:error"; session:string; version:1; image?:Blob; retry?:true; attempt?:string };
export function signatureMessage(event: MessageEvent, source: Window | null, session: string): SignatureMessage | undefined {
  if (!source || event.source !== source || event.origin !== signatureOrigin) return;
  const data = event.data;
  if (!data || typeof data !== "object" || data.version !== 1 || data.session !== session ||
    !["pos-refund-sign:ready","pos-refund-sign:result","pos-refund-sign:cancel","pos-refund-sign:error"].includes(data.type)) return;
  return data;
}
export async function validateSignatureBlob(blob: unknown) {
  if (!(blob instanceof Blob) || blob.type !== "image/png" || blob.size > signatureByteLimit) throw Error("署名画像の形式を確認してください");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const expected = signatureDimensions(bytes);
  if (!expected) throw Error("署名画像のサイズ・形式を確認してください");
  // iOS WebKit can reject Blob-URL decoding of a valid PNG received from
  // an embedded origin (even after re-wrapping its bytes in a local Blob).
  // The strictly bounded, CRC-checked data URL decodes without that URL path.
  let encoded = "";
  for(let i=0;i<bytes.length;i+=8192) encoded += String.fromCharCode(...bytes.subarray(i,i+8192));
  const src = prefix+btoa(encoded);
  const img = new Image();
  await new Promise<void>((resolve,reject)=>{
    const timeout = window.setTimeout(()=>done(Error("署名画像の確認に時間がかかっています")),10000);
    function done(error?:Error) {
      window.clearTimeout(timeout);
      img.onload=null;img.onerror=null;
      if(error) reject(error);else resolve();
    }
    img.onload=()=>done();
    img.onerror=()=>done(Error("署名画像を読み取れませんでした"));
    img.src=src;
  });
  if (img.naturalWidth !== expected.width || img.naturalHeight !== expected.height) throw Error("署名画像のサイズを確認してください");
  return src;
}
