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
export async function validateEditorImage(value: unknown): Promise<string> {
  if (!(value instanceof Blob) || value.type !== "image/jpeg" || value.size < 4 || value.size > backgroundOutputLimit)
    throw new Error("編集画像の形式または容量が不正です");
  const header = new Uint8Array(await value.slice(0, 3).arrayBuffer());
  if (header[0] !== 0xff || header[1] !== 0xd8 || header[2] !== 0xff)
    throw new Error("JPEG画像を確認できません");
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
