import { centerHit, sharpen, threshold } from "./scan";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
const ready = prepareZXingModule({
  overrides: { locateFile: () => "/reader.wasm" },
  fireImmediately: true,
});
self.onmessage = async ({ data }: { data: ImageData }) => {
  try {
    await ready;
    const start = performance.now();
    let hits = await readBarcodes(data, {
      formats: ["QRCode", "EAN13", "EAN8", "Code128", "UPCA"],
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
        formats: ["QRCode"],
        tryHarder: true,
        maxNumberOfSymbols: 12,
      });
      if (centerHit(extra, data.width, data.height) !== undefined) hits = extra;
    }
    if (!hits.length) {
      sharpen(data);
      hits = await readBarcodes(data, {
        formats: ["QRCode"],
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
    self.postMessage({
      code,
      box,
      single: hits.length === 1 ? hits[0].text : undefined,
      ms: performance.now() - start,
    });
  } catch {
    self.postMessage({ error: true });
  }
};
