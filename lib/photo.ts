import {decodeProductImage,productImageMaxSide,productImageQuality} from "./product-image";
import {jpegDimensions} from "./background-editor";
async function resize(file: Blob, maxSize: number, quality: number, webp=false) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    const scale = Math.min(
      1,
      maxSize / Math.max(img.naturalWidth, img.naturalHeight),
    );
    c.width = Math.max(1, Math.round(img.naturalWidth * scale));
    c.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const context = c.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, c.width, c.height);
    context.drawImage(img, 0, 0, c.width, c.height);
    return webp?encodeProductCanvas(c,true):c.toDataURL("image/jpeg", quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function resizePhoto(file:File,maxSize=960,quality=0.85){return resize(file,maxSize,quality);}
function encodeProductCanvas(canvas:HTMLCanvasElement,webp:boolean){
  if(webp){
    // Older WebViews may return PNG for an unsupported format. Do not send a
    // falsely labelled payload; fall back to the compatible JPEG encoding.
    const result=canvas.toDataURL("image/webp",productImageQuality);
    if(result.startsWith("data:image/webp;")&&decodeProductImage(result))return result;
  }
  return canvas.toDataURL("image/jpeg",productImageQuality);
}
export function resizeProductPhoto(file:Blob,webp:boolean){
  return resize(file,productImageMaxSide,productImageQuality,webp);
}
/** Only changed/new images go through this boundary. Never rewrite an
 * existing JPEG merely because a product was opened or another field edited. */
export async function prepareProductImageUpload(src:string,webp:boolean){
  const decoded=decodeProductImage(src);
  if(!decoded)throw Error("商品画像の形式または容量が不正です");
  if(decoded.mime==="image/webp"&&webp)return src;
  if(decoded.mime==="image/jpeg"&&!webp){
    const size=jpegDimensions(decoded.bytes);
    if(size&&Math.max(size.width,size.height)<=productImageMaxSide)return src;
  }
  return resizeProductPhoto(new Blob([decoded.bytes],{type:decoded.mime}),webp);
}
export function emojiPhoto(value: string,webp=false) {
  const emoji = value.trim();
  const segments = new Intl.Segmenter("ja", { granularity: "grapheme" });
  if (
    Array.from(segments.segment(emoji)).length !== 1 ||
    !/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(emoji)
  )
    throw Error("絵文字を1つ入力してください");
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 384;
  const context = canvas.getContext("2d");
  if (!context) throw Error("画像を作成できませんでした");
  context.fillStyle = "white";
  context.fillRect(0, 0, 384, 384);
  context.fillStyle = "black";
  context.font =
    '256px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  context.textAlign = "center";
  const metrics = context.measureText(emoji);
  context.fillText(
    emoji,
    192,
    192 +
      (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2,
    340,
  );
  return encodeProductCanvas(canvas,webp);
}
