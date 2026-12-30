import { build } from "esbuild";
import {createHash} from "node:crypto";
import { copyFileSync, readdirSync, readFileSync } from "node:fs";
import { assertCloudManual } from "./scripts/manual-cloud-contract.mjs";
assertCloudManual(readFileSync("public/manual-content/ja.json","utf8"));
const bundle = (entry, out, define = {}) =>
  build({
    entryPoints: [entry],
    bundle: true,
    minify: true,
    outfile: "public/" + out + ".js",
    define,
  });
copyFileSync(
  "node_modules/zxing-wasm/dist/reader/zxing_reader.wasm",
  "public/reader.wasm",
);
await bundle("lib/reader.ts", "reader");
await bundle("lib/product-reading-worker.ts", "product-reading-worker");
const ruriIndex = JSON.parse(readFileSync("public/manual-content/ruri-index.json", "utf8"));
if (ruriIndex.sourceSHA256 !== createHash("sha256").update(readFileSync("public/manual-content/ja.json")).digest("hex")) throw Error("Regenerate manual Ruri index with node scripts/generate-ruri-index.mjs");
copyFileSync("node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm","public/manual-ruri-ort-1.31.1.wasm");
await build({entryPoints:["lib/manual-ruri-worker.ts"],bundle:true,minify:true,format:"esm",platform:"browser",outfile:"public/manual-ruri-worker.js"});
if (process.argv.includes("--sw")) {
  const revision = readFileSync(".next/BUILD_ID", "utf8").trim();
  const manual = JSON.parse(readFileSync("public/manual-content/ja.json", "utf8"));
  const urls = [
    "/manual",
    "/local-ai",
    "/help",
    "/manual-content/ja.json",
    ...new Set(manual.articles.map(article => article.figure.src)),
    ...readdirSync("public/first-guide").filter(name => name.endsWith(".svg")).map(name => "/first-guide/" + name),
    "/",
    "/reader.js",
    "/product-reading-worker.js",
    "/readings/ipadic-readings-v1.txt.gz",
    "/readings/LICENSE-IPADIC.txt",
    "/readings/README.txt",
    "/reader.wasm",
    "/manual-ruri-worker.js",
    "/ruri-license.txt",
    "/manifest.webmanifest",
    "/pos-logo.webp",
    "/lp/qr-payment-sample.webp",
    ...readdirSync("public/launch").map((name) => "/launch/" + name),
    "/180.png",
    "/maskable-512.png",
    "/192.png",
    "/512.png",
    ...readdirSync(".next/static", { recursive: true })
      .filter((x) => /\.(js|css|woff2)$/.test(x))
      .map((x) => "/_next/static/" + x),
  ];
  await bundle("lib/sw.ts", "sw", {
    ENTRIES: JSON.stringify(urls.map((url) => ({ url, revision }))),
  });
}
