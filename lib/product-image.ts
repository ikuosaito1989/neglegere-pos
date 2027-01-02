// Product images use one encoded payload. Keep old JPEG data URLs readable;
// only newly introduced WebP has strict bounded RIFF/frame dimensions.
export const productImageMaxSide=640;
export const productImageQuality=0.75;
export const productWebPMaxBytes=1024*1024;
export const legacyProductJpegMaxBytes=5*1024*1024;
export const productImagePattern=/^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
export type ProductImageMime="image/jpeg"|"image/webp";
function u16(bytes:Uint8Array,i:number){return bytes[i]+bytes[i+1]*256;}
function u24(bytes:Uint8Array,i:number){return u16(bytes,i)+bytes[i+2]*65536;}
function u32(bytes:Uint8Array,i:number){return u24(bytes,i)+bytes[i+3]*16777216;}
function tag(bytes:Uint8Array,i:number){return String.fromCharCode(...bytes.subarray(i,i+4));}
export function webpDimensions(bytes:Uint8Array):{width:number;height:number}|undefined{
  if(bytes.length<20||tag(bytes,0)!=="RIFF"||tag(bytes,8)!=="WEBP"||u32(bytes,4)+8!==bytes.length)return;
  let frame:{width:number;height:number}|undefined,canvas:{width:number;height:number}|undefined;
  for(let at=12;at<bytes.length;){
    if(at+8>bytes.length)return;
    const kind=tag(bytes,at),size=u32(bytes,at+4),start=at+8,end=start+size;
    if(end>bytes.length||end+(size%2)>bytes.length)return;
    if(kind==="ANIM"||kind==="ANMF")return;
    if(kind==="VP8X"){
      if(canvas||size!==10||(bytes[start]&2))return;
      canvas={width:u24(bytes,start+4)+1,height:u24(bytes,start+7)+1};
    }else if(kind==="VP8 "){
      if(frame||size<10||bytes[start+3]!==0x9d||bytes[start+4]!==1||bytes[start+5]!==0x2a)return;
      frame={width:u16(bytes,start+6)&0x3fff,height:u16(bytes,start+8)&0x3fff};
    }else if(kind==="VP8L"){
      if(frame||size<5||bytes[start]!==0x2f||(bytes[start+4]&0xe0))return;
      const bits=u32(bytes,start+1);
      frame={width:(bits&0x3fff)+1,height:((bits>>>14)&0x3fff)+1};
    }
    at=end+(size%2);
  }
  if(!frame||!frame.width||!frame.height||canvas&&(canvas.width!==frame.width||canvas.height!==frame.height))return;
  return frame;
}
export function decodeProductImage(src:string):{mime:ProductImageMime;bytes:Uint8Array<ArrayBuffer>}|undefined{
  const match=productImagePattern.exec(src);
  if(!match)return;
  const mime:ProductImageMime=match[1]==="webp"?"image/webp":"image/jpeg";
  const limit=mime==="image/webp"?productWebPMaxBytes:legacyProductJpegMaxBytes;
  const encoded=src.slice(src.indexOf(",")+1);
  if(encoded.length>Math.ceil(limit/3)*4)return;
  try{
    const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    if(!bytes.length||bytes.length>limit)return;
    // Historical JPEGs were schema/base64-validated. Preserve those stored
    // records without converting them; invalid legacy pixels fail browser decode.
    if(mime==="image/jpeg"&&tag(bytes,0)==="RIFF"&&tag(bytes,8)==="WEBP")return;
    if(mime==="image/webp"){
      const size=webpDimensions(bytes);
      if(!size||Math.max(size.width,size.height)>productImageMaxSide)return;
    }
    return {mime,bytes};
  }catch{return undefined;}
}
export function validProductImage(src:string){return Boolean(decodeProductImage(src));}
