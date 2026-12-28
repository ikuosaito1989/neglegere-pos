import { build } from "esbuild";
import { copyFileSync, readdirSync, readFileSync } from "node:fs";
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
if (process.argv.includes("--sw")) {
  const revision = readFileSync(".next/BUILD_ID", "utf8").trim();
  const manual = JSON.parse(readFileSync("public/manual-content/ja.json", "utf8"));
  const urls = [
    "/manual",
    "/help",
    "/manual-content/ja.json",
    ...new Set(manual.articles.map(article => article.figure.src)),
    "/",
    "/reader.js",
    "/reader.wasm",
    "/manifest.webmanifest",
    "/pos-logo.webp",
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
