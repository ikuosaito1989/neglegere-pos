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
  ctx.translate(
    (width - (portrait ? 20 : 40) * unit) / 2,
    (height - (portrait ? 40 : 20) * unit) / 2,
  );
  ctx.scale(unit, unit);
  ctx.fillStyle = "#000";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.setLineDash([]);
  ctx.strokeStyle = "#bbb";
  ctx.lineWidth = 0.09;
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
  if (!portrait) line(19, 1.5, 19, 18.5);
  if (name && price) line(center - 9, 9, center + 9, 9);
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
    lines.forEach((v, i) =>
      ctx.fillText(v, center, lines.length === 1 ? 4.8 : 3.1 + i * 3.4, 18),
    );
  }
  if (price) {
    ctx.font = "bold 4.3px sans-serif";
    ctx.fillText(yen(product.price), center, 13, 18);
    if (product.taxRate) {
      ctx.font = "bold 2px sans-serif";
      ctx.fillText("（税込）", center, 17.3);
    }
  }
}
