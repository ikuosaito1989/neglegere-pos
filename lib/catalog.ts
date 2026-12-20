import { useShared } from "./shared";
import QR from "qrcode";
import { db, type Product } from "./db";
import { drawPrice } from "./label";
import { currentShopId, shops } from "./shops";

export async function catalogPages(products: Product[], margin: number) {
  if (products.length > 180) throw Error("商品一覧は一度に180商品までです");
  const shop =
    useShared.getState().active ?? shops().find((s) => s.id === currentShopId);
  const canvas = document.createElement("canvas");
  canvas.width = 210 * 12;
  canvas.height = 297 * 12;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(12, 12);
  ctx.textBaseline = "middle";
  const pages: string[] = [];
  const gap = 3;
  const width = (210 - 2 * margin - 2 * gap) / 3;
  const height = (297 - 2 * margin - 2 * gap - 37) / 3;
  const ink = "#0f172a";
  const qr = document.createElement("canvas");
  for (let start = 0; start < products.length; start += 9) {
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 210, 297);
    ctx.fillStyle = ink;
    ctx.font = "bold 9px sans-serif";
    ctx.fillText(
      (shop?.name ?? "") + " 商品一覧",
      margin + 2,
      margin + 10,
      138,
    );
    ctx.textAlign = "right";
    ctx.font = "bold 5px sans-serif";
    ctx.fillText("neglegere POS", 208 - margin, margin + 10);
    ctx.textAlign = "left";
    const group = products.slice(start, start + 9);
    for (const [i, p] of group.entries()) {
      ctx.save();
      ctx.translate(
        margin + (i % 3) * (width + gap),
        margin + 21 + Math.floor(i / 3) * (height + gap),
      );
      ctx.strokeStyle = "#94a3b8";
      ctx.lineWidth = 0.28;
      ctx.beginPath();
      ctx.roundRect(0, 0, width, height, 3);
      ctx.stroke();
      const photo = await db.productImages.get(p.id);
      const side = height - 42;
      if (photo) {
        const img = new Image();
        img.src = photo.src;
        await img.decode();
        const scale = Math.min((width - 8) / img.width, side / img.height);
        ctx.drawImage(
          img,
          (width - img.width * scale) / 2,
          2 + (side - img.height * scale) / 2,
          img.width * scale,
          img.height * scale,
        );
      }
      ctx.font = "bold 5.4px sans-serif";
      ctx.fillText(p.name, 4, photo ? height - 34 : height / 3, width - 8);
      ctx.fillStyle = "#cbd5e1";
      ctx.fillRect(4, height - 29, width - 8, 0.25);
      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.save();
      ctx.translate(2, height - 35);
      ctx.scale((width - 28) / 18, 1.85);
      drawPrice(ctx, p, 9);
      ctx.restore();
      await QR.toCanvas(qr, p.id, {
        margin: 4,
        scale: 12,
        errorCorrectionLevel: "M",
      });
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(qr, width - 25, height - 28, 23, 23);
      ctx.font = "bold 2.25px monospace";
      ctx.fillText(p.id, width - 13.5, height - 3.6, 25);
      ctx.restore();
    }
    ctx.fillStyle = "#eef1f5";
    ctx.beginPath();
    ctx.roundRect(margin, 284 - margin, 210 - 2 * margin, 12, 3);
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.font = "bold 3.6px sans-serif";
    ctx.fillText(
      "「税込」表示のある商品のカッコ内は税抜価格です",
      margin + 4,
      290 - margin,
    );
    ctx.textAlign = "right";
    ctx.fillText(
      pages.length + 1 + " / " + Math.ceil(products.length / 9),
      206 - margin,
      290 - margin,
    );
    ctx.textAlign = "left";
    pages.push(canvas.toDataURL("image/jpeg", 0.98));
  }
  return pages;
}
