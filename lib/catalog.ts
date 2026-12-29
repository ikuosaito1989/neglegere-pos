import QR from "qrcode";
import type { Product } from "./db";
import { drawLabelName, drawLabelNumber, drawLabelQrId, drawPriceBlock, labelNumber } from "./label";

export const CATALOG_PER_PAGE = 9;
export const MAX_CATALOG_PRODUCTS = 900;

export async function drawCatalogPage(
  canvas: HTMLCanvasElement,
  products: readonly Product[],
  margin: number,
  shopName: string,
  photos: ReadonlyMap<string, Blob>,
  index: number,
  pageCount: number,
  signal: AbortSignal,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("印刷画像を作成できません");
  ctx.scale(12, 12);
  ctx.textBaseline = "middle";
  const gap = 3;
  const width = (210 - 2 * margin - 2 * gap) / 3;
  const height = (297 - 2 * margin - 2 * gap - 37) / 3;
  const ink = "#0f172a";
  const qr = document.createElement("canvas");
  try {
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 210, 297);
    ctx.fillStyle = ink;
    ctx.font = "bold 9px sans-serif";
    ctx.fillText(shopName + " 商品一覧", margin + 2, margin + 10, 138);
    ctx.textAlign = "right";
    ctx.font = "bold 5px sans-serif";
    ctx.fillText("neglegere POS", 208 - margin, margin + 10);
    ctx.textAlign = "left";
    const group = products;
    for (const [i, p] of group.entries()) {
      signal.throwIfAborted();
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
      const photo = photos.get(p.id);
      const side = height - (labelNumber(p) ? 47 : 42);
      if (photo) {
        const img = new Image();
        const url = URL.createObjectURL(photo);
        try {
          img.src = url;
          await img.decode();
          signal.throwIfAborted();
          const scale = Math.min((width - 8) / img.width, side / img.height);
          ctx.drawImage(
            img,
            (width - img.width * scale) / 2,
            2 + (side - img.height * scale) / 2,
            img.width * scale,
            img.height * scale,
          );
        } finally {
          img.removeAttribute("src");
          URL.revokeObjectURL(url);
        }
      }
      const nameCenter = photo ? height - 34 : height / 3;
      drawLabelNumber(ctx, p, width / 2, nameCenter - (photo ? 5.3 : 7.6), width - 8, 2.65);
      drawLabelName(ctx, p.name, width / 2, nameCenter, width - 8, photo ? 4.1 : 5.4, "center", "bold");
      ctx.fillStyle = "#cbd5e1";
      ctx.fillRect(4, height - 29, width - 8, 0.25);
      ctx.fillStyle = ink;
      drawPriceBlock(ctx, p, {
        x: 4, width: width - 31, baseline: height - (p.taxRate ? 15 : 10),
        size: 7.6, taxSize: 2.6, netSize: 3.1, netGap: 5,
      });
      await QR.toCanvas(qr, p.id, {
        margin: 4,
        scale: 12,
        errorCorrectionLevel: "M",
      });
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(qr, width - 25, height - 28, 23, 23);
      drawLabelQrId(ctx, p, width - 13.5, height - 2.6, 23, 2.15);
      ctx.restore();
    }
    ctx.fillStyle = "#eef1f5";
    ctx.beginPath();
    ctx.roundRect(margin, 284 - margin, 210 - 2 * margin, 12, 3);
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.font = "bold 3.6px sans-serif";
    ctx.fillText(
      "「税込」表示のある商品の税抜価格を下に表示しています",
      margin + 4,
      290 - margin,
    );
    ctx.textAlign = "right";
    ctx.fillText(index + 1 + " / " + pageCount, 206 - margin, 290 - margin);
    ctx.textAlign = "left";
  } finally {
    qr.width = qr.height = 0;
  }
}
