export async function resizePhoto(file: File, maxSize = 960, quality = 0.85) {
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
    return c.toDataURL("image/jpeg", quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function emojiPhoto(value: string) {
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
  return canvas.toDataURL("image/jpeg", 0.94);
}
