import { settings } from "./ota/config.mjs";
import { build } from "esbuild";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { themeInitialization } from "../lib/theme.ts";
import { touchInitialization } from "../lib/touch-initialization.ts";

const ota = settings();
process.chdir(fileURLToPath(new URL("../", import.meta.url)));
await import("../build.mjs");
const out = "native/www";
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
if (ota) cpSync("native/node_modules/@capawesome/capacitor-live-update/LICENSE", out + "/live-update-license.txt");
const assets = [
  "pos-logo.webp",
  "neglegere-logo.webp",
  "empty-guide",
  "first-guide",
  "manual-content",
  "manual-shots",
  "postal-index",
  "readings",
  "ruri-license.txt",
  "reader.js",
  "reader.wasm",
  "product-reading-worker.js",
  "manual-ruri-worker.js",
  "manual-ruri-ort-1.31.1.wasm",
];
for (const name of assets)
  cpSync("public/" + name, out + "/" + name, { recursive: true });
cpSync("public/lp/qr-payment-sample.webp", out + "/qr-payment-sample.webp");
// The embedded manual also references a small, explicit set of public LP
// screenshots. Ship only the referenced image files, not the LP site/video.
const manual=JSON.parse(readFileSync("public/manual-content/ja.json","utf8"));
for(const src of new Set(manual.articles.map(article=>article.figure.src))){
  if(!src.startsWith("/lp/"))continue;
  const match=/^\/lp\/([a-zA-Z0-9_-]+\.webp)$/.exec(src);
  if(!match)throw Error("Unexpected embedded manual screenshot path");
  cpSync("public"+src,out+"/manual-shots/lp-"+match[1]);
}

const result = await build({
  entryPoints: ["native/main.mts"],
  outfile: out + "/pos.js",
  bundle: true,
  minify: true,
  metafile: true,
  format: "esm",
  target: ["safari16.4", "chrome111"],
  define: {
    POS_OTA: JSON.stringify(ota),
    // The iOS custom-scheme WebView cannot depend on URL-based worker startup.
    // The fixed, already-built worker is embedded as data and starts from a local blob.
    POS_IOS_RURI_WORKER_SOURCE: JSON.stringify(readFileSync("public/manual-ruri-worker.js","utf8")),
    "process.env.NODE_ENV": '"production"',
    "process.env.NEXT_PUBLIC_POS_MONITORING": '"0"',
  },
  alias: {
    "next/image": resolve("native/image.mjs"),
    "next/link": resolve("native/link.mjs"),
    "next/dynamic": resolve("native/dynamic.mjs"),
    "@sentry/nextjs": resolve("native/web-only.mjs"),
  },
  plugins: [
    {
      name: "web-only",
      setup(ctx) {
        ctx.onResolve({ filter: /\/(install-guide|app-update)$/ }, () => ({
          path: resolve("native/web-only.mjs"),
        }));
      },
    },
  ],
});
for (const input of Object.keys(result.metafile.inputs)) {
  if (
    /^(app\/(api|lp)\/|lib\/(sw|analytics)\.ts|components\/(analytics|app-update|install-guide)\.tsx|node_modules\/(next|serwist|@sentry)\/)/.test(
      input,
    )
  )
    throw Error(input);
}
// Capacitor WebViews can report browser display mode. Apply the PWA layout
// from the first paint in the bundled stylesheet on both platforms.
const styles = postcss.parse(readFileSync("app/style.css", "utf8"), {
  from: resolve("app/style.css"),
});
styles.walkAtRules("media", (rule) => {
  if (rule.params === "(display-mode: standalone)") rule.params = "screen";
});
const css = await postcss([
  tailwind({ base: process.cwd(), optimize: true }),
]).process(styles, {
  from: resolve("app/style.css"),
});
writeFileSync(out + "/base.css", css.css);
writeFileSync(
  out + "/startup.js",
  // A store switch or restore can reload the same WebView.
  `if (performance.getEntriesByType("navigation")[0]?.type === "reload")
    document.documentElement.dataset.posReload = "";
  ` + themeInitialization +
    `
  if(localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote"))document.documentElement.setAttribute("data-pos-remote","");
` +
    touchInitialization,
);
writeFileSync(
  out + "/index.html",
  `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="theme-color" content="#faf8f3">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self'${ota ? ' '+ota.endpoint : ''} https://neglegere.com/api/pos https://neglegere.com/api/pos/help https://opendata.neglegere.com https://huggingface.co https://*.hf.co; frame-src https://neglegere.com">
<style>
#pos-launch{position:fixed;inset:0;z-index:2147483647;background:#faf8f3 url(data:image/png;base64,${readFileSync("public/launch/750-1334-portrait.png").toString("base64")}) center/100vmin auto no-repeat}
[data-pos-reload] #pos-launch{display:none}
</style>
<title>ぽす</title><script src="./startup.js"></script>
<link rel="preload" as="image" href="./pos-logo.webp">
<link rel="stylesheet" href="./base.css"><link rel="stylesheet" href="./pos.css">
<script type="module" src="./pos.js"></script></head><body><div id="pos-launch" aria-hidden="true"></div></body></html>`,
);
