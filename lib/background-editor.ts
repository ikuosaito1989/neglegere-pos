// Image-only boundary for the web editor. A native app may supply a different
// adapter later; neither product data nor account/store identity crosses it.
export const backgroundEditorOrigin = "https://neglegere.com";
export const backgroundEditorUrl = backgroundEditorOrigin + "/pos-background-editor";
export const backgroundInputLimit = 5 * 1024 * 1024;
export const backgroundOutputLimit = 2 * 1024 * 1024;
export type BackgroundEditorSession = { session: string; image: Blob };
export type BackgroundEditorMessage = {
  type: "pos-background:ready" | "pos-background:result" | "pos-background:error" | "pos-background:cancel";
  version: 1;
  session: string;
  image?: Blob;
};
export function editorMessage(event: MessageEvent, source: Window | null, session: string): BackgroundEditorMessage | undefined {
  if (!source || event.origin !== backgroundEditorOrigin || event.source !== source) return;
  const data = event.data;
  if (!data || typeof data !== "object" || data.version !== 1 || data.session !== session ||
    !["pos-background:ready", "pos-background:result", "pos-background:error", "pos-background:cancel"].includes(data.type)) return;
  return data;
}
export function draftImageBlob(src: string): Blob {
  // Never fetch an arbitrary URL from a stored image. Only inline image bytes
  // already held by the product form can be sent to the editor.
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(src);
  if (!match || match[2].length > Math.ceil(backgroundInputLimit / 3) * 4)
    throw new Error("この画像は背景変更に対応していません");
  const bytes = Uint8Array.from(atob(match[2]), c => c.charCodeAt(0));
  if (!bytes.length || bytes.length > backgroundInputLimit) throw new Error("画像の容量が大きすぎます");
  return new Blob([bytes], { type: match[1] });
}
// Read the JPEG Start-of-Frame dimensions before inviting the browser to
// decode. A very small compressed payload can otherwise expand enormously.
export function jpegDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return;
  let offset = 2;
  while (offset < bytes.length) {
    if (bytes[offset++] !== 0xff) return;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9) return;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) return;
    const length = bytes[offset] * 256 + bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) return;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      if (length < 8) return;
      return { height: bytes[offset + 3] * 256 + bytes[offset + 4], width: bytes[offset + 5] * 256 + bytes[offset + 6] };
    }
    offset += length;
  }
}
export async function validateEditorImage(value: unknown): Promise<string> {
  if (!(value instanceof Blob) || value.type !== "image/jpeg" || value.size < 4 || value.size > backgroundOutputLimit)
    throw new Error("編集画像の形式または容量が不正です");
  const size = jpegDimensions(new Uint8Array(await value.arrayBuffer()));
  if (!size || !size.width || !size.height || Math.max(size.width, size.height) > 960)
    throw new Error("JPEG画像のサイズを確認できません");
  const url = URL.createObjectURL(value);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight || Math.max(img.naturalWidth, img.naturalHeight) > 960)
      throw new Error("編集画像のサイズが不正です");
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("画像を読み込めません"));
      reader.onerror = () => reject(new Error("画像を読み込めません"));
      reader.readAsDataURL(value);
    });
  } finally { URL.revokeObjectURL(url); }
}
