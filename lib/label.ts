import { includedTax } from "./sales";
import type { Product } from "./db";
import { yen } from "./store";
import { formatProductNumber } from "./product-number";

export const presets = { 小: 20, 中: 30, 大: 40 };
export const miniQrKind = "QRミニラベル";
export function miniQrDimensions(size: string, custom: number): [number, number] {
  const edge = presets[size as keyof typeof presets] ?? custom;
  if (!Number.isFinite(edge) || edge < 20) throw Error("正方形の一辺は20mm以上にしてください");
  return [edge, edge];
}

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


type LabelProduct = Pick<Product, "id" | "name" | "price" | "taxRate" | "productNumber">;

// Preserve compatibility with an older offline snapshot that has no number yet.
// Never manufacture a serial from the internal QR ID.
export function labelNumber(product: Pick<Product, "id" | "productNumber">) {
  const n = product.productNumber;
  return n !== undefined && Number.isSafeInteger(n) && n > 0
    ? "No." + formatProductNumber(n)
    : undefined;
}

function graphemes(value: string) {
  return Array.from(new Intl.Segmenter("ja").segment(value), part => part.segment);
}

export function labelNameLines(
  value: string,
  fits: (value: string) => boolean,
) {
  const text = value.replace(/\s+/gu, " ").trim();
  if (fits(text)) return [text];
  const chars = graphemes(text);
  let first = "";
  while (chars.length && fits(first + chars[0])) first += chars.shift();
  // An orphaned single kana/syllable is worse than a slightly shorter first line.
  if (chars.length === 1) {
    const previous = graphemes(first);
    if (previous.length > 1) {
      const tail = previous.pop()!;
      if (fits(tail + chars[0])) {
        first = previous.join("");
        chars.unshift(tail);
      }
    }
  }
  // Japanese line breaks should not begin with a small kana, prolonged-vowel
  // mark or closing punctuation. Move the preceding grapheme with it.
  const preceding = graphemes(first);
  while (preceding.length > 1 && /^[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶー、。！？・））」』】]/u.test(chars[0] ?? "")) {
    chars.unshift(preceding.pop()!);
  }
  first = preceding.join("");
  let rest = chars.join("").trimStart();
  if (!fits(rest)) {
    while (chars.length && !fits(chars.join("").trim() + "…")) chars.pop();
    rest = chars.join("").trim() + "…";
  }
  return [first.trimEnd(), rest];
}

export function drawLabelName(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  centerY: number,
  width: number,
  size: number,
  align: "center" | "left" = "left",
  weight = "",
) {
  ctx.textBaseline = "middle";
  ctx.textAlign = align;
  const font = (s: number) => (weight ? weight + " " : "") + s + "px sans-serif";
  ctx.font = font(size);
  // Allow modest natural resizing before wrapping a nearly fitting name.
  const measured = ctx.measureText(value).width;
  if (measured > width && measured <= width / 0.9) {
    size *= width / measured * 0.995;
    ctx.font = font(size);
  }
  const lines = labelNameLines(value, text => ctx.measureText(text).width <= width);
  const lineHeight = size * 1.14;
  lines.forEach((line, i) => ctx.fillText(
    line, x, centerY + (i - (lines.length - 1) / 2) * lineHeight, width,
  ));
}

export function drawLabelNumber(
  ctx: CanvasRenderingContext2D,
  product: Pick<Product, "id" | "productNumber">,
  x: number,
  baseline: number,
  width: number,
  size: number,
  align: "center" | "left" = "center",
) {
  const text = labelNumber(product);
  if (!text) return;
  ctx.save();
  ctx.fillStyle = "#000";
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  ctx.font = size + "px sans-serif";
  const measured = ctx.measureText(text).width;
  if (measured > width) {
    ctx.font = (size * width / measured * 0.99) + "px sans-serif";
  }
  ctx.fillText(text, x, baseline, width);
  ctx.restore();
}

// Print the original identifier encoded in the QR, independently of the
// store-local product number. Never replace, shorten or duplicate the ID.
export function drawLabelQrId(
  ctx: CanvasRenderingContext2D,
  product: Pick<Product, "id">,
  center: number,
  baseline: number,
  width: number,
  size: number,
) {
  ctx.save();
  ctx.fillStyle = "#000";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.font = size + "px monospace";
  const measured = ctx.measureText(product.id).width;
  if (measured > width) ctx.font = (size * width / measured * 0.99) + "px monospace";
  ctx.fillText(product.id, center, baseline, width);
  ctx.restore();
}

export function drawPriceBlock(
  ctx: CanvasRenderingContext2D,
  product: Pick<Product, "price" | "taxRate">,
  { x, baseline, width, size, taxSize, netSize, netGap, align = "left", weight = "bold", netPrefix = "税抜 " }: {
    x: number; baseline: number; width: number; size: number; taxSize: number;
    netSize: number; netGap: number; align?: "left" | "center"; weight?: string; netPrefix?: string;
  },
) {
  const taxed = !!product.taxRate;
  const amount = yen(product.price);
  ctx.save();
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.font = taxSize + "px sans-serif";
  const taxWidth = taxed ? ctx.measureText("税込").width : 0;
  const gap = taxed ? taxSize * 0.42 : 0;
  const amountAvailable = width - taxWidth - gap;
  const priceFont = (s: number) => weight + " " + s + "px sans-serif";
  ctx.font = priceFont(size);
  const measured = ctx.measureText(amount).width;
  if (measured > amountAvailable) ctx.font = priceFont(size * amountAvailable / measured * 0.995);
  const amountWidth = Math.min(amountAvailable, ctx.measureText(amount).width);
  const blockWidth = amountWidth + gap + taxWidth;
  const left = align === "center" ? x - blockWidth / 2 : x;
  ctx.fillText(amount, left, baseline, amountAvailable);
  if (taxed) {
    ctx.font = taxSize + "px sans-serif";
    ctx.fillText("税込", left + amountWidth + gap, baseline, taxWidth + 0.05);
    ctx.font = netSize + "px sans-serif";
    ctx.textAlign = align;
    const net = product.price - includedTax(product.price, product.taxRate);
    ctx.fillText(netPrefix + yen(net), align === "center" ? x : left, baseline + netGap, width);
  }
  ctx.restore();
}

// QR.toCanvas uses scale 12 and margin 4 in both the actual page and
// design sample. Align against the first/last black modules, not the image
// rectangle which also contains its required quiet zone.
export function qrInkRange(qr: HTMLCanvasElement, y: number, size: number): [number, number] {
  const quiet = size * (4 * 12) / qr.height;
  return [y + quiet, y + size - quiet];
}

function numberInkBaseline(ctx: CanvasRenderingContext2D, product: LabelProduct, top: number, width: number, size: number) {
  const text = labelNumber(product);
  if (!text) return top;
  ctx.save();
  ctx.textBaseline = "alphabetic";
  ctx.font = size + "px sans-serif";
  const measured = ctx.measureText(text).width;
  if (measured > width) ctx.font = (size * width / measured * 0.99) + "px sans-serif";
  const ascent = ctx.measureText(text).actualBoundingBoxAscent;
  ctx.restore();
  return top + (ascent || size * .8);
}

function drawHorizontalInfo(
  ctx: CanvasRenderingContext2D, product: LabelProduct, qr: HTMLCanvasElement,
  qrY: number, left: number, available: number, name: boolean, price: boolean,
  market: boolean, framed: boolean,
) {
  const [top, bottom] = qrInkRange(qr, qrY, 17);
  const numbered = Boolean(labelNumber(product));
  // Reserve space for two title lines and tax details. Fit the complete
  // information block into the visible QR height without moving or scaling
  // the QR, its identifier, or physical label dimensions.
  const numberHeight = numbered ? 1.75 : 0;
  const nameHeight = name ? 4.95 : 0;
  const priceHeight = price ? (product.taxRate ? 7.6 : 5.7) : 0;
  const rows = Number(numbered) + Number(name) + Number(price);
  if (!rows) return;
  const gaps = Math.max(0, rows - 1);
  const naturalHeight = numberHeight + nameHeight + priceHeight + gaps * .42;
  const usableHeight = bottom - top - .28;
  const scale = Math.min(1, usableHeight / naturalHeight);
  const gap = gaps
    ? Math.min(2.0, Math.max(.42 * scale, (usableHeight - (numberHeight + nameHeight + priceHeight) * scale) / gaps))
    : 0;
  let cursor = top;
  if (numbered) {
    const size = 1.55 * scale;
    const align = market || (!name && !price) ? "center" : "left";
    const x = align === "center" ? left + available / 2 : left;
    drawLabelNumber(ctx, product, x, numberInkBaseline(ctx, product, cursor, available, size), available, size, align);
    cursor += numberHeight * scale + gap;
  }
  if (name) {
    const centerY = cursor + nameHeight * scale / 2;
    const nameSize = 2.25 * scale;
    if (market) {
      ctx.fillRect(left, cursor, available, nameHeight * scale);
      ctx.fillStyle = "#fff";
      drawLabelName(ctx, product.name, left + available / 2, centerY, available - 1.4, nameSize, "center", "bold");
      ctx.fillStyle = "#000";
    } else {
      drawLabelName(ctx, product.name, left, centerY, available, nameSize, "left");
    }
    cursor += nameHeight * scale;
    if (framed && price) {
      ctx.beginPath();
      ctx.moveTo(left, cursor + gap / 2);
      ctx.lineTo(left + available, cursor + gap / 2);
      ctx.stroke();
    }
    cursor += gap;
  }
  if (price) {
    // Use a baseline common to both amount and tax marker. Price and net
    // occupy separate lines within the remaining visible QR extent.
    const priceSize = (market ? 5.4 : framed ? 4.8 : 5.1) * scale;
    const netSize = 1.8 * scale, netGap = 2.6 * scale;
    const weight = market ? "900" : framed ? "500" : "bold";
    const netPrefix = market ? "本体価格 " : "税抜 ";
    const lastText = product.taxRate
      ? netPrefix + yen(product.price - includedTax(product.price, product.taxRate))
      : yen(product.price);
    ctx.save();
    ctx.textBaseline = "alphabetic";
    ctx.font = product.taxRate ? netSize + "px sans-serif" : weight + " " + priceSize + "px sans-serif";
    const descent = ctx.measureText(lastText).actualBoundingBoxDescent || 0;
    ctx.restore();
    const baseline = Math.min(cursor + (product.taxRate ? 4.2 : 4.75) * scale,
      bottom - .2 - descent - (product.taxRate ? netGap : 0));
    drawPriceBlock(ctx, product, {
      x: left, width: available, baseline, size: priceSize,
      taxSize: 1.55 * scale, netSize, netGap, weight, netPrefix,
    });
  }
}

/**
 * Unframed square label for a shop's own packaging. The complete QR (four
 * quiet modules on every side) must never be cropped or overlapped by text.
 * Align each source module to an integer output pixel for crisp, small prints.
 */
export function drawMiniQrLabel(
  ctx: CanvasRenderingContext2D, product: LabelProduct, qr: HTMLCanvasElement, edge: number,
) {
  ctx.save();
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, edge, edge);
  ctx.fillStyle = "#000";
  ctx.imageSmoothingEnabled = false;
  const transform = ctx.getTransform();
  const pixelsPerMm = Math.hypot(transform.a, transform.b);
  const modules = qr.width / 12; // same scale:12, margin:4 as all print QR canvases
  const modulePixels = Math.max(1, Math.round(edge * .62 * pixelsPerMm / modules));
  const qrSize = modules * modulePixels / pixelsPerMm;
  const aligned = (value: number, offset: number) => (Math.round(value * pixelsPerMm + offset) - offset) / pixelsPerMm;
  const qrX = aligned((edge - qrSize) / 2, transform.e);
  const qrY = aligned(edge * .49 - qrSize / 2, transform.f);
  // Exactly one line, with a grapheme-safe ellipsis for long names. Never
  // shrink a long name until it is illegible or wrap into the QR quiet zone.
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  const maxWidth = edge * .87;
  ctx.font = "bold " + edge * .071 + "px sans-serif";
  const name = product.name.replace(/\s+/gu, " ").trim();
  let title = name;
  if (ctx.measureText(name).width > maxWidth) {
    const chars = graphemes(name);
    while (chars.length && ctx.measureText(chars.join("").trimEnd() + "…").width > maxWidth) chars.pop();
    title = chars.join("").trimEnd() + "…";
  }
  // Color emoji fonts can ignore a black fillStyle. Keep this label
  // monochrome even for emoji-bearing product names. Use the native filter
  // where supported, with a small text-zone fallback for older WebKit.
  const colorGlyphs = /[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u20E3]/u.test(title);
  const filter = colorGlyphs && typeof ctx.filter === "string";
  if (filter) ctx.filter = "grayscale(1)";
  ctx.fillText(title, edge / 2, edge * .108, maxWidth);
  if (filter) ctx.filter = "none";
  else if (colorGlyphs) {
    const left = Math.round(transform.e), top = Math.round(transform.f);
    const textArea = ctx.getImageData(left, top, Math.ceil(edge * pixelsPerMm), Math.ceil(edge * .19 * pixelsPerMm));
    const data = textArea.data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === data[i + 1] && data[i] === data[i + 2]) continue;
      const gray = Math.round(.2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2]);
      data[i] = data[i + 1] = data[i + 2] = gray;
    }
    ctx.putImageData(textArea, left, top);
  }
  ctx.drawImage(qr, qrX, qrY, qrSize, qrSize);
  drawLabelNumber(ctx, product, edge / 2, edge * .861, maxWidth, edge * .052);
  drawLabelQrId(ctx, product, edge / 2, edge * .94, maxWidth, edge * .044);
  ctx.restore();
}

export function drawLabel(
  ctx: CanvasRenderingContext2D,
  product: LabelProduct,
  qr: HTMLCanvasElement,
  width: number,
  height: number,
  name: boolean,
  price: boolean,
  design: string,
) {
  const portrait = height > width;
  // Fit a 2:1 design without distorting QR modules or changing paper dimensions.
  const unit = Math.min(Math.min(width, height), Math.max(width, height) / 2) / 20;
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

  const hasText = name || price;
  const hasNumber = Boolean(labelNumber(product));
  const qrX = portrait ? 10 : !hasText && !hasNumber ? 20 : framed ? 30.4 : 9.5;
  const qrY = portrait ? (hasText ? 19.6 : 10.2) : framed ? 0.7 : 0.35;
  // Keep the complete 17 mm QR, including its four-module quiet zone.
  ctx.drawImage(qr, qrX - 8.5, qrY, 17, 17);
  drawLabelQrId(ctx, product, qrX, qrY + 18.4, 17, 1.45);

  const left = portrait || framed ? 1.5 : 19;
  const available = portrait ? 17 : framed ? 18.2 : 19.5;
  if (!portrait) {
    drawHorizontalInfo(ctx, product, qr, qrY, left, available, name, price, market, framed);
    return;
  }
  // Portrait tags deliberately stack information above QR; side-by-side
  // alignment is not applicable and the existing physical layout is kept.
  const align = portrait ? "center" : "left";
  const x = portrait ? 10 : left;
  // The number is secondary metadata immediately above the title (or the
  // price when the title is hidden). Keep the full original QR ID under QR.
  const serialBaseline = !hasText ? (portrait ? 8.65 : 10.8) :
    name && price ? 2.15 : name ? 7.05 : 6.1;
  const serialAlign = portrait || market || !hasText ? "center" : "left";
  const serialX = portrait ? 10 : serialAlign === "center" ? left + available / 2 : left;
  drawLabelNumber(ctx, product, serialX, serialBaseline, available, 1.55, serialAlign);
  if (!hasText) return;
  if (name) {
    const centerY = price ? (hasNumber ? 5.25 : 4.25) : (hasNumber ? 10.7 : 10);
    if (market) {
      // Reserve a narrow top row for the number outside the inverse banner.
      const bannerHeight = price && hasNumber ? 5.2 : 6.3;
      ctx.fillRect(left, centerY - bannerHeight / 2, available, bannerHeight);
      ctx.fillStyle = "#fff";
      drawLabelName(ctx, product.name, left + available / 2, centerY, available - 1.4,
        price && hasNumber ? 2.15 : 2.3, "center", "bold");
      ctx.fillStyle = "#000";
    } else {
      drawLabelName(ctx, product.name, x, centerY, available, 2.3, align);
    }
  }
  if (!price) return;
  if (framed && name) {
    ctx.beginPath();
    ctx.moveTo(left, hasNumber ? 8.05 : 7.6);
    ctx.lineTo(left + available, hasNumber ? 8.05 : 7.6);
    ctx.stroke();
  }
  drawPriceBlock(ctx, product, {
    x, width: available, align,
    baseline: name ? (product.taxRate ? 12.4 : 14) : (product.taxRate ? 11 : 12),
    size: market ? 5.4 : framed ? 4.8 : 5.1,
    taxSize: 1.55, netSize: 1.8, netGap: 3.05,
    weight: market ? "900" : framed ? "500" : "bold",
    netPrefix: market ? "本体価格 " : "税抜 ",
  });
}
