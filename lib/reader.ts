import { centerHit, sharpen, threshold } from "./scan";
import { prepareZXingModule, readBarcodes, type ReadInputBarcodeFormat } from "zxing-wasm/reader";
const formats: ReadInputBarcodeFormat[] = ["QRCode", "EAN13", "EAN8", "UPCA", "UPCE", "Code128"];
const ready = prepareZXingModule({
  overrides: { locateFile: () => "/reader.wasm" },
  fireImmediately: true,
});
self.onmessage = async ({ data }: { data: ImageData }) => {
  try {
    await ready;
    const start = performance.now();
    let hits = await readBarcodes(data, {
      formats,
      maxNumberOfSymbols: 12,
      tryHarder: true,
    });
    if (!hits.length && Math.max(data.width, data.height) <= 960) {
      const contrast = new ImageData(
        new Uint8ClampedArray(data.data),
        data.width,
        data.height,
      );
      threshold(contrast);
      const extra = await readBarcodes(contrast, {
        formats,
        tryHarder: true,
        maxNumberOfSymbols: 12,
      });
      if (centerHit(extra, data.width, data.height) !== undefined) hits = extra;
    }
    if (!hits.length) {
      sharpen(data);
      hits = await readBarcodes(data, {
        formats,
        tryHarder: true,
        maxNumberOfSymbols: 12,
      });
    }
    const hit = centerHit(hits, data.width, data.height);
    const code = hit === null ? null : hit?.text;
    const corners = hit ? Object.values(hit.position) : [];
    const xs = corners.map((p) => (100 * p.x) / data.width),
      ys = corners.map((p) => (100 * p.y) / data.height);
    const box = hit
      ? {
          transform: `translate3d(${Math.min(...xs)}%,${Math.min(...ys)}%,0) scale(${(Math.max(...xs) - Math.min(...xs)) / 100},${(Math.max(...ys) - Math.min(...ys)) / 100})`,
        }
      : undefined;
    const bounds = hit ? {
      left: `${Math.min(...xs)}%`,
      top: `${Math.min(...ys)}%`,
      width: `${Math.max(...xs) - Math.min(...xs)}%`,
      height: `${Math.max(...ys) - Math.min(...ys)}%`,
    } : undefined;
    self.postMessage({
      code,
      format: hit?.format,
      box,
      bounds,
      single: hits.length === 1 ? hits[0].text : undefined,
      singleFormat: hits.length === 1 ? hits[0].format : undefined,
      ms: performance.now() - start,
    });
  } catch {
    self.postMessage({ error: true });
  }
};
