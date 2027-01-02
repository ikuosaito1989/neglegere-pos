import {
  drawCatalogPage,
  CATALOG_PER_PAGE,
  MAX_CATALOG_PRODUCTS,
} from "./catalog";
import { useShared } from "./shared";
import { currentShopId, shops } from "./shops";
import { drawLabel, drawMiniQrLabel, dimensions, miniQrDimensions, miniQrKind, drawLabelName, drawLabelNumber, drawLabelQrId, drawPriceBlock, labelNumber } from "./label";
import QR from "qrcode";
import { PDFDocument } from "pdf-lib";
import { db, type Product } from "./db";
import {decodeProductImage} from "./product-image";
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
  miniSize: "中",
  miniEdge: 30,
  qr: 25,
  name: true,
  price: true,
  photo: true,
};
export type Options = typeof defaults;
export const MAX_PRINT_PAGES = 100;
// Bound compressed resources, not the page count for ordinary labels.
export const MAX_PRINT_BYTES = 96 * 1024 * 1024;
const PIXELS_PER_MM = 12;
export function printLayout(o: Options) {
  const [w, h] = sizes[o.paper],
    m = o.margin,
    catalog = o.kind === "商品一覧",
    menu = o.kind === "メニュー",
    q = o.qr;
  if (catalog) {
    if (o.paper !== "A4" || ![0, 5, 10].includes(m))
      throw Error("商品一覧はA4用紙で作成してください");
    return {
      w,
      h,
      cols: 3,
      rows: 3,
      width: 0,
      height: 0,
      capacity: CATALOG_PER_PAGE,
      catalog,
      menu,
    };
  }
  const available = w - 2 * m;
  const menuCols = Math.max(1, Math.floor(available / 80));
  const [width, height] = menu
    ? [available / menuCols, Math.max(34, q + 6)]
    : o.kind === miniQrKind ? miniQrDimensions(o.miniSize, o.miniEdge) : dimensions(o.kind, o.size, o.long, o.short);
  const cols = menu ? menuCols : Math.floor(available / width);
  const rows = Math.floor((h - 2 * m) / height);
  if (width > available || height > h - 2 * m)
    throw Error("余白を含めて用紙に収まるサイズを選んでください");
  if (
    !Number.isFinite(m) ||
    !cols ||
    !rows ||
    (width < q + 25 && menu) ||
    m < 0
  )
    throw Error("余白を小さくしてください");
  return {
    w,
    h,
    cols,
    rows,
    width,
    height,
    capacity: cols * rows,
    catalog,
    menu,
  };
}
export function printPageCount(count: number, o: Options) {
  const { capacity, catalog } = printLayout(o);
  if (catalog && count > MAX_CATALOG_PRODUCTS)
    throw Error("商品一覧は一度に900商品までです");
  const pages = Math.ceil(count / capacity);
  if (!Number.isSafeInteger(count) || count <= 0 || pages > MAX_PRINT_PAGES)
    throw Error("一度に100ページ以内で作成してください");
  return pages;
}
export const copyCount = (n: number | undefined) =>
  Math.min(500, Math.max(0, Math.floor(n || 0)));
export type PrintSnapshot = {
  options: Options;
  products: readonly Product[];
  shopName: string;
  photos: ReadonlyMap<string, Blob>;
  pageCount: number;
};
export async function snapshotPrint(
  products: readonly Product[],
  counts: Readonly<Record<string, number>>,
  options: Options,
  signal: AbortSignal,
): Promise<PrintSnapshot> {
  const o = { ...options };
  const selected = products.filter((p) => copyCount(counts[p.id]) > 0);
  const catalog = o.kind === "商品一覧";
  // Validate the total before materializing repeated labels (10,000 x 500
  // would otherwise allocate a huge array even on the settings screen).
  const total = catalog
    ? selected.length
    : selected.reduce((n, p) => n + copyCount(counts[p.id]), 0);
  const pageCount = printPageCount(total, o);
  const copies = selected.flatMap((p) =>
    Array<Product>(catalog ? 1 : copyCount(counts[p.id])).fill({ ...p }),
  );
  if (o.kind === "メニュー")
    copies.sort((a, b) => a.category.localeCompare(b.category, "ja"));
  const shop = catalog
    ? useShared.getState().active ?? shops().find((s) => s.id === currentShopId)
    : undefined;
  const photos = new Map<string, Blob>();
  let bytes = 0;
  if (catalog || (o.kind === "メニュー" && o.photo)) {
    // Capture compressed images in one read transaction. No image decode or
    // external async operation is performed in the IndexedDB transaction.
    await db.transaction("r", db.productImages, async () => {
      // A bounded bulk read avoids hundreds of sequential transaction turns,
      // while retaining the byte cap and cancellation between batches.
      for(let start=0;start<selected.length;start+=16){
        signal.throwIfAborted();
        const batch=await db.productImages.bulkGet(selected.slice(start,start+16).map(p=>p.id));
        for(const photo of batch){
          signal.throwIfAborted();
          if(!photo)continue;
          const image=decodeProductImage(photo.src);
          if(!image)continue; // Corrupt legacy artwork is not a printable photo.
          bytes+=image.bytes.length;
          if(bytes>MAX_PRINT_BYTES)throw Error("商品写真の容量が大きすぎます。商品数を減らしてください");
          photos.set(photo.id,new Blob([image.bytes],{type:image.mime}));
        }
      }
    });
  }
  signal.throwIfAborted();
  return {
    options: o,
    products: copies,
    shopName: shop?.name ?? "",
    photos,
    pageCount,
  };
}
export async function renderPrintPage(
  snapshot: PrintSnapshot,
  index: number,
  signal: AbortSignal,
): Promise<Blob> {
  signal.throwIfAborted();
  if (!Number.isInteger(index) || index < 0 || index >= snapshot.pageCount)
    throw Error("ページがありません");
  const o = snapshot.options,
    { w, h, cols, width, height, capacity, catalog, menu } = printLayout(o),
    m = o.margin,
    q = o.qr;
  const products = snapshot.products.slice(
    index * capacity,
    (index + 1) * capacity,
  );
  const c = document.createElement("canvas");
  const qr = document.createElement("canvas");
  c.width = w * PIXELS_PER_MM;
  c.height = h * PIXELS_PER_MM;
  try {
    if (catalog) {
      await drawCatalogPage(
        c,
        products,
        m,
        snapshot.shopName,
        snapshot.photos,
        index,
        snapshot.pageCount,
        signal,
      );
    } else {
      const ctx = c.getContext("2d");
      if (!ctx) throw Error("印刷画像を作成できません");
      ctx.scale(PIXELS_PER_MM, PIXELS_PER_MM);
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, w, h);
      for (const [n, p] of products.entries()) {
        signal.throwIfAborted();
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.translate(
          m + (n % cols) * width,
          m + Math.floor(n / cols) * height,
        );
        if (menu) {
          ctx.strokeStyle = "#949494";
          ctx.lineWidth = 0.15;
          ctx.setLineDash([1, 1]);
          ctx.strokeRect(0, 0, width, height);
        }
        await QR.toCanvas(qr, p.id, {
          margin: 4,
          scale: 12,
          errorCorrectionLevel: "M",
        });
        if (o.kind === miniQrKind)
          drawMiniQrLabel(ctx, p, qr, width);
        else if (!menu)
          drawLabel(ctx, p, qr, width, height, o.name, o.price, o.design);
        else {
          const qrTop = (height - q - 6.6) / 2;
          ctx.drawImage(qr, 1, qrTop, q, q);
          drawLabelQrId(ctx, p, 1 + q / 2, qrTop + q + 4.6, q, 1.55);
          let x = q + 2;
          const img = snapshot.photos.get(p.id);
          const side = Math.min(19, width - q - 23);
          if (img && side > 5) {
            const el = new Image();
            const url = URL.createObjectURL(img);
            try {
              el.src = url;
              await el.decode();
              signal.throwIfAborted();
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
            } finally {
              el.removeAttribute("src");
              URL.revokeObjectURL(url);
            }
          }
          const available = width - x - 2;
          const numberHeight = labelNumber(p) ? 3 : 0;
          const sectionHeight = 4 + numberHeight + (o.name ? 8 : 0) + (o.price ? (p.taxRate ? 10 : 6) : 0);
          const top = (height - sectionHeight) / 2;
          ctx.textBaseline = "middle";
          ctx.textAlign = "left";
          ctx.font = "bold 2.6px sans-serif";
          ctx.fillStyle = "#007665";
          ctx.fillText(p.category || "未分類", x, top + 2, available);
          let y = top + 4;
          ctx.fillStyle = "#000";
          drawLabelNumber(ctx, p, x, y + 2.1, available, 2.0, "left");
          y += numberHeight;
          if (o.name) {
            drawLabelName(ctx, p.name, x, y + 4, available, 3.4, "left", "bold");
            y += 8;
          }
          if (o.price) drawPriceBlock(ctx, p, {
            x, width: available, baseline: y + 5,
            size: 4.8, taxSize: 1.8, netSize: 2, netGap: 3.4,
          });

        }
        ctx.restore();
      }
    }
    signal.throwIfAborted();
    const blob = await new Promise<Blob>((resolve, reject) =>
      c.toBlob(
        (value) =>
          value ? resolve(value) : reject(Error("印刷画像を作成できません")),
        "image/jpeg",
        0.98,
      ),
    );
    signal.throwIfAborted();
    return blob;
  } finally {
    // Safari retains canvas backing stores unless we explicitly reset them.
    qr.width = qr.height = c.width = c.height = 0;
  }
}
export async function printPDF(
  snapshot: PrintSnapshot,
  signal: AbortSignal,
  progress: (loaded: number, total: number) => void,
  render = renderPrintPage,
): Promise<Blob> {
  const doc = await PDFDocument.create();
  const [width, height] = sizes[snapshot.options.paper].map(
    (mm) => (mm * 72) / 25.4,
  );
  // pdf-lib retains compressed JPEGs until serialization, but no canvas,
  // decoded page, base64 or DOM image is retained across iterations.
  let bytes = 0;
  progress(0, snapshot.pageCount);
  for (let i = 0; i < snapshot.pageCount; i++) {
    signal.throwIfAborted();
    const image = await render(snapshot, i, signal);
    bytes += image.size;
    if (bytes > MAX_PRINT_BYTES)
      throw Error("PDFの容量が大きすぎます。ページ数を減らしてください");
    doc
      .addPage([width, height])
      .drawImage(await doc.embedJpg(await image.arrayBuffer()), {
        width,
        height,
      });
    progress(i + 1, snapshot.pageCount);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  signal.throwIfAborted();
  const result = new Uint8Array(await doc.save());
  signal.throwIfAborted();
  if (result.byteLength > MAX_PRINT_BYTES)
    throw Error("PDFの容量が大きすぎます。ページ数を減らしてください");
  return new Blob([result], { type: "application/pdf" });
}
