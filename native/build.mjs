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
  themeInitialization +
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
<title>ぽす</title><script src="./startup.js"></script>
<link rel="stylesheet" href="./base.css"><link rel="stylesheet" href="./pos.css">
<script type="module" src="./pos.js"></script></head><body></body></html>`,
);
