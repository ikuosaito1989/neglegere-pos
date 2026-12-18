import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
const ready = prepareZXingModule({
  overrides: { locateFile: () => "/reader.wasm" },
  fireImmediately: true,
});
self.onmessage = async ({ data }: { data: ImageData }) => {
  try {
    await ready;
    const start = performance.now();
    const [hit] = await readBarcodes(data, {
      formats: ["QRCode", "EAN13", "EAN8", "Code128", "UPCA"],
      maxNumberOfSymbols: 1,
      tryHarder: false,
    });
    self.postMessage({ code: hit?.text, ms: performance.now() - start });
  } catch {
    self.postMessage({ error: true });
  }
};
