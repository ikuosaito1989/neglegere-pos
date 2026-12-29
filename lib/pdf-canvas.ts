/** Keep the same PNG pixels and physical PDF dimensions without a synchronous
 * base64 copy. Canvas encoding and byte reads allow the waiting UI to paint. */
export async function canvasPngBytes(canvas:HTMLCanvasElement){
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error("PDFを描画できませんでした")),"image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}
