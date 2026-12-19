import QR from "qrcode";
import { PDFDocument } from "pdf-lib";
import { db, type Product } from "./db";
import { productPrice } from "./store";
export const sizes = {
  A4: [210, 297],
  A3: [297, 420],
  L: [89, 127],
  "2L": [127, 178],
};
export const defaults = {
  paper: "A4" as keyof typeof sizes,
  kind: "シール",
  margin: 5,
  qr: 25,
  name: true,
  price: true,
  photo: true,
};
export type Options = typeof defaults;
export async function pages(products: Product[], o: Options) {
  const [w, h] = sizes[o.paper],
    m = o.margin,
    menu = o.kind === "メニュー",
    tag = o.kind === "タグ",
    q = o.qr;
  const cols = Math.floor(
      (w - m * 2) / (menu ? Math.min(80, w - m * 2) : tag ? 52 : q + 42),
    ),
    width = (w - m * 2) / cols;
  const height = menu
    ? Math.max(34, q + 6)
    : q +
      10 +
      (o.name ? 6 : 0) +
      (o.price ? 6 : 0) +
      (tag ? 8 : 0) +
      (tag && o.photo ? 20 : 0);
  const rows = Math.floor((h - 2 * m) / height);
  if (!cols || !rows || (width < q + 25 && menu) || m < 0)
    throw Error("余白を小さくしてください");
  if (products.length > cols * rows * 20)
    throw Error("一度に20ページ以内で作成してください");
  if (menu) products.sort((a, b) => a.category.localeCompare(b.category, "ja"));
  const result: string[] = [];
  const c = document.createElement("canvas");
  c.width = w * 12;
  c.height = h * 12;
  const ctx = c.getContext("2d")!;
  ctx.scale(12, 12);
  ctx.imageSmoothingEnabled = false;
  for (let i = 0; i < products.length; i++) {
    const n = i % (cols * rows),
      p = products[i];
    if (!n) {
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, w, h);
    }
    ctx.save();
    ctx.translate(m + (n % cols) * width, m + Math.floor(n / cols) * height);
    ctx.strokeStyle = "#949494";
    ctx.lineWidth = 0.15;
    ctx.setLineDash([1, 1]);
    ctx.strokeRect(0, 0, width, height);
    if (tag) {
      ctx.beginPath();
      ctx.arc(width / 2, 4, 2, 0, Math.PI * 2);
      ctx.stroke();
    }
    const qr = document.createElement("canvas");
    await QR.toCanvas(qr, p.id, {
      margin: 4,
      scale: 12,
      errorCorrectionLevel: "M",
    });
    const horizontal = !menu && !tag;
    const top = menu ? (height - q) / 2 : tag ? 8 : 2;
    ctx.drawImage(qr, menu || horizontal ? 1 : (width - q) / 2, top, q, q);
    let x = menu || horizontal ? q + 2 : width / 2,
      y = menu || horizontal ? height / 2 - 5 : top + q + 3;
    if ((tag || menu) && o.photo) {
      const img = await db.productImages.get(p.id);
      if (img) {
        const el = new Image();
        el.src = img.src;
        await el.decode();
        const s = menu ? Math.min(19, width - q - 23) : 18;
        if (s > 5) {
          const a = Math.min(el.width, el.height);
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(
            el,
            (el.width - a) / 2,
            (el.height - a) / 2,
            a,
            a,
            menu ? x : x - s / 2,
            menu ? (height - s) / 2 : y - 2,
            s,
            s,
          );
          if (menu) x += s + 2;
          else y += 20;
        }
      }
    }
    ctx.textAlign = menu || horizontal ? "left" : "center";
    ctx.textBaseline = "middle";
    function text(value: string, size: number, color = "#000") {
      ctx.fillStyle = color;
      ctx.font = "bold " + size + "px sans-serif";
      const available = width - (menu || horizontal ? x : 0) - 2;
      if (ctx.measureText(value).width > available) {
        const characters = Array.from(
          new Intl.Segmenter("ja").segment(value),
          (part) => part.segment,
        );
        while (
          characters.length &&
          ctx.measureText(characters.join("") + "…").width > available
        )
          characters.pop();
        value = characters.join("") + "…";
      }
      ctx.fillText(value, x, y);
      y += 6;
    }
    if (menu) text(p.category || "未分類", 3, "#007665");
    if (o.name) text(p.name, 3.6);
    if (o.price) text(productPrice(p.price, p.taxRate), 4.5);
    if (!menu) text(p.id, 2.1, "#000");
    ctx.restore();
    if (n === cols * rows - 1 || i === products.length - 1)
      result.push(c.toDataURL("image/jpeg", 0.98));
  }
  return result;
}
export async function pdf(images: string[], paper: keyof typeof sizes) {
  const doc = await PDFDocument.create();
  const [width, height] = sizes[paper].map((mm) => (mm * 72) / 25.4);
  for (const img of images)
    doc
      .addPage([width, height])
      .drawImage(await doc.embedJpg(img), { width, height });
  return new Blob([new Uint8Array(await doc.save())], {
    type: "application/pdf",
  });
}
