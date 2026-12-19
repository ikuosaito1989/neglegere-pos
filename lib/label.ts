import { includedTax } from "./sales";
import type { Product } from "./db";
import { yen } from "./store";

export const presets = { 小: 20, 中: 30, 大: 40 };
export function dimensions(
  kind: string,
  size: string,
  long: number,
  short: number,
) {
  const edge = presets[size as keyof typeof presets];
  const [w, h] = edge ? [2 * edge, edge] : [long, short];
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 40 || h < 20 || w <= h)
    throw Error("長辺40mm以上、短辺20mm以上で長辺を短辺より大きくしてください");
  return kind === "タグ" ? [h, w] : [w, h];
}

export function drawLabel(
  ctx: CanvasRenderingContext2D,
  product: Product,
  qr: HTMLCanvasElement,
  width: number,
  height: number,
  name: boolean,
  price: boolean,
) {
  const portrait = height > width;
  // Fit a 2:1 design without distorting the QR modules.
  const unit =
    Math.min(Math.min(width, height), Math.max(width, height) / 2) / 20;
  ctx.setLineDash([]);
  ctx.strokeStyle = "#bbb";
  ctx.lineWidth = 0.09 * unit;
  ctx.beginPath();
  ctx.roundRect(
    0.1 * unit,
    0.1 * unit,
    width - 0.2 * unit,
    height - 0.2 * unit,
    1.6 * unit,
  );
  ctx.stroke();
  ctx.translate(
    (width - (portrait ? 20 : 40) * unit) / 2,
    (height - (portrait ? 40 : 20) * unit) / 2,
  );
  ctx.scale(unit, unit);
  ctx.fillStyle = "#000";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";

  function line(x: number, y: number, endX: number, endY: number) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(endX, endY);
    ctx.stroke();
  }
  const center = portrait ? 10 : 29.5;
  const top = portrait ? 20 : 0;
  ctx.drawImage(qr, portrait ? 1.5 : 1, top + 0.3, 17, 17);
  ctx.font = "bold 1.48px monospace";
  ctx.fillText(product.id, portrait ? 10 : 9.5, top + 18, 18);
  if (!portrait) line(19, 1.8, 19, 15.9);
  else line(1, 19, 19, 19);
  if (name && price) line(center - 9, 8, center + 9, 8);
  if (name) {
    ctx.font = "bold 2.85px sans-serif";
    const chars = Array.from(
      new Intl.Segmenter("ja").segment(product.name),
      (s) => s.segment,
    );
    const lines: string[] = [];
    for (let i = 0; i < 2 && chars.length; i++) {
      let value = chars.shift()!;
      while (chars.length && ctx.measureText(value + chars[0]).width <= 18)
        value += chars.shift();
      if (i === 1 && chars.length) {
        const parts = Array.from(
          new Intl.Segmenter("ja").segment(value),
          (s) => s.segment,
        );
        while (parts.length && ctx.measureText(parts.join("") + "…").width > 18)
          parts.pop();
        value = parts.join("") + "…";
      }
      lines.push(value);
    }
    ctx.textAlign = portrait ? "center" : "left";
    lines.forEach((v, i) =>
      ctx.fillText(
        v,
        portrait ? center : 20.8,
        lines.length === 1 ? 4.3 : 2.55 + i * 3.1,
        17.7,
      ),
    );
  }
  if (price) {
    const amount = yen(product.price);
    const taxed = !!product.taxRate;
    const y = taxed ? 11.65 : 13.4;
    ctx.font = "bold 4.4px sans-serif";
    ctx.textAlign = "center";
    const badgeWidth = 4.6;
    const gap = 0.6;
    const reserved = taxed ? badgeWidth + gap : 0;
    const amountWidth = Math.min(18 - reserved, ctx.measureText(amount).width);
    ctx.fillText(amount, center - reserved / 2, y, amountWidth);
    if (taxed) {
      const badgeX = center + (amountWidth + gap - badgeWidth) / 2;
      ctx.beginPath();
      ctx.roundRect(badgeX, y - 1.45, badgeWidth, 2.9, 0.68);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.font = "bold 1.55px sans-serif";
      ctx.fillText("税込", badgeX + badgeWidth / 2, y, 4);
      ctx.fillStyle = "#000";
      ctx.font = "bold 2.05px sans-serif";
      const net = product.price - includedTax(product.price, product.taxRate);
      ctx.fillText("（税抜 " + yen(net) + "）", center, 16.05, 18);
    }
  }
}
