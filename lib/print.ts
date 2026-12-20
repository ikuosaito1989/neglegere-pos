import { catalogPages } from "./catalog";
import { drawLabel, dimensions } from "./label";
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
  design: "シンプル",
  margin: 5,
  size: "中",
  long: 60,
  short: 30,
  qr: 25,
  name: true,
  price: true,
  photo: true,
};
export type Options = typeof defaults;
export async function pages(products: Product[], o: Options) {
  if (o.kind === "商品一覧") return catalogPages(products, o.margin);
  const [w, h] = sizes[o.paper],
    m = o.margin,
    menu = o.kind === "メニュー",
    q = o.qr;
  const available = w - 2 * m;
  const menuCols = Math.max(1, Math.floor(available / 80));
  const [width, height] = menu
    ? [available / menuCols, Math.max(34, q + 6)]
    : dimensions(o.kind, o.size, o.long, o.short);
  const cols = menu ? menuCols : Math.floor(available / width);
  if (width > available || height > h - 2 * m)
    throw Error("余白を含めて用紙に収まるサイズを選んでください");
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
    if (menu) {
      ctx.strokeStyle = "#949494";
      ctx.lineWidth = 0.15;
      ctx.setLineDash([1, 1]);
      ctx.strokeRect(0, 0, width, height);
    }
    const qr = document.createElement("canvas");
    await QR.toCanvas(qr, p.id, {
      margin: 4,
      scale: 12,
      errorCorrectionLevel: "M",
    });
    if (!menu) drawLabel(ctx, p, qr, width, height, o.name, o.price, o.design);
    else {
      ctx.drawImage(qr, 1, (height - q) / 2, q, q);
      let x = q + 2;
      if (o.photo) {
        const img = await db.productImages.get(p.id);
        const side = Math.min(19, width - q - 23);
        if (img && side > 5) {
          const el = new Image();
          el.src = img.src;
          await el.decode();
          const a = Math.min(el.width, el.height);
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(
            el,
            (el.width - a) / 2,
            (el.height - a) / 2,
            a,
            a,
            x,
            (height - side) / 2,
            side,
            side,
          );
          x += side + 2;
        }
      }
      ctx.textBaseline = "middle";
      let y = height / 2 - 5;
      function text(value: string, size: number, color = "#000") {
        ctx.font = "bold " + size + "px sans-serif";
        ctx.fillStyle = color;
        ctx.fillText(value, x, y, width - x - 2);
        y += 6;
      }
      text(p.category || "未分類", 3, "#007665");
      if (o.name) text(p.name, 3.6);
      if (o.price) text(productPrice(p.price, p.taxRate), 4.5);
    }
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
