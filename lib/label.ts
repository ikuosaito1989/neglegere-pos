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
  product: Pick<Product, "id" | "name" | "price" | "taxRate">,
  qr: HTMLCanvasElement,
  width: number,
  height: number,
  name: boolean,
  price: boolean,
  design: string,
) {
  const portrait = height > width;
  // Fit a 2:1 design without distorting the QR modules.
  const unit =
    Math.min(Math.min(width, height), Math.max(width, height) / 2) / 20;
  const market = design === "スーパー風";
  const natural = design === "ナチュラル";
  const framed = natural || design === "セレクトショップ風";
  ctx.strokeStyle = framed ? "#333" : "#bbb";
  ctx.lineWidth = 0.1 * unit;
  ctx.setLineDash(natural ? [0.35 * unit, 0.45 * unit] : []);
  const inset = (framed ? 0.6 : 0.08) * unit;
  ctx.strokeRect(inset, inset, width - 2 * inset, height - 2 * inset);
  ctx.translate(
    (width - (portrait ? 20 : 40) * unit) / 2,
    (height - (portrait ? 40 : 20) * unit) / 2,
  );
  ctx.scale(unit, unit);
  ctx.fillStyle = "#000";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";

  const qrX = portrait ? 10 : framed ? 30.5 : 9.5;
  const qrY = portrait ? 20 : market && name ? 2.6 : 0.6;
  ctx.drawImage(qr, qrX - 8.5, qrY, 17, 17);
  ctx.font = "1.26px monospace";
  ctx.fillText(product.id, qrX, portrait ? 38 : market && name ? 18.8 : 18, 17);

  const left = portrait || framed ? 1.5 : 19;
  const available = portrait ? 17 : 19.5;
  ctx.textAlign = "left";
  if (framed) {
    ctx.font = natural ? "italic 1.65px serif" : "1.35px sans-serif";
    ctx.fillText(
      natural ? "Handmade" : "C O L L E C T I O N",
      left,
      2.75,
      available,
    );
    ctx.beginPath();
    ctx.moveTo(left, 4.2);
    ctx.lineTo(left + available, 4.2);
    ctx.stroke();
  }
  if (name) {
    ctx.font = "2.3px sans-serif";
    if (market) {
      const span = portrait ? 20 : 40;
      ctx.fillRect(0, 0, span, 3.8);
      ctx.fillStyle = "#fff";
      ctx.textAlign = "center";
      ctx.fillText(product.name, span / 2, 1.9, span - 2);
      ctx.fillStyle = "#000";
      ctx.textAlign = "left";
    } else {
      const chars = Array.from(
        new Intl.Segmenter("ja").segment(product.name),
        (part) => part.segment,
      );
      let first = "";
      while (
        chars.length &&
        ctx.measureText(first + chars[0]).width <= available
      )
        first += chars.shift();
      const y = framed ? 6 : 3.5;
      ctx.fillText(first, left, y, available);
      if (chars.length) {
        const rest = chars.join("");
        if (ctx.measureText(rest).width > available) {
          while (
            chars.length &&
            ctx.measureText(chars.join("") + "…").width > available
          )
            chars.pop();
          chars.push("…");
        }
        ctx.fillText(chars.join(""), left, y + 2.5, available);
      }
    }
  }
  if (!price) return;
  const taxed = !!product.taxRate;
  const y = framed ? 12.5 : market ? 12 : 11;
  const amount = yen(product.price);
  ctx.font = market
    ? "900 5.6px sans-serif"
    : framed
      ? "4.55px sans-serif"
      : "bold 5px sans-serif";
  const amountWidth = Math.min(
    available - (taxed ? 4 : 0),
    ctx.measureText(amount).width,
  );
  ctx.fillText(amount, left, y, amountWidth);
  if (taxed) {
    ctx.font = "1.55px sans-serif";
    ctx.fillText("税込", left + amountWidth + 0.6, y + 1.1, 3.4);
    ctx.font = "1.75px sans-serif";
    const net = product.price - includedTax(product.price, product.taxRate);
    ctx.fillText(
      (market ? "本体価格 " : "税抜 ") + yen(net),
      left,
      market ? 6.8 : 16.9,
      available,
    );
  }
}

export function drawPrice(
  ctx: CanvasRenderingContext2D,
  product: Product,
  center: number,
) {
  const amount = yen(product.price);
  const taxed = !!product.taxRate;
  const y = taxed ? 11.65 : 13.4;
  ctx.font = "bold 4.4px sans-serif";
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
