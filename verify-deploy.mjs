import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const origin = "https://pos.neglegere.com";
const assets = ".open-next/assets";
const release = JSON.parse(readFileSync("version.json", "utf8")).version;
const buildId = readFileSync(".next/BUILD_ID", "utf8").trim();
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const chunks = readdirSync(join(assets, "_next/static"), { recursive: true })
  .filter((name) => /\.(js|css)$/.test(name))
  .map((name) => "/_next/static/" + name);
if (!buildId || chunks.length === 0) throw new Error("Missing Worker build.");
const landingImages = readdirSync(join(assets, "lp")).filter((name) => name.endsWith(".webp")).map((name) => "/lp/" + name);
if (landingImages.length < 8) throw new Error("Missing POS landing page artwork.");
const manualData = "/manual-content/ja.json";
const manual = JSON.parse(readFileSync(assets + manualData, "utf8"));
const manualShots = [...new Set(manual.articles.map(article => article.figure.src))].filter(path => !landingImages.includes(path));
const postalIndex = readdirSync(join(assets, "postal-index")).filter(name=>name.endsWith(".json")).map(name=>"/postal-index/"+name);
if (postalIndex.length !== 11) throw new Error("Missing postal index assets.");
const guideArtwork = ["product", "label", "register", "sales", "settings"].map(name => "/first-guide/" + name + ".svg");
const emptyGuideArtwork=["label","register","sales"].map(name=>"/empty-guide/"+name+".svg");
const paths = [...postalIndex, ...guideArtwork, ...emptyGuideArtwork, manualData, "/analytics-frame.html", "/manual-content/ruri-index.json", "/manual-ruri-worker.js", "/manual-ruri-ort-1.31.1.wasm", "/ruri-license.txt", ...manualShots, "/BUILD_ID", "/sw.js", ...chunks, ...landingImages];
const expected = new Map(paths.map((path) => [path, hash(readFileSync(assets + path))]));
if (readFileSync(assets + "/BUILD_ID", "utf8").trim() !== buildId) {
  throw new Error("Worker and Next build IDs differ.");
}
async function get(path) {
  const url = new URL(path, origin);
  url.searchParams.set("pos-deploy-check", buildId);
  const response = await fetch(url, {
    redirect: "error",
    cache: "no-store",
    headers: { "Cache-Control": "no-cache" },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(path + " HTTP " + response.status);
  return response;
}
async function verify() {
  const homepage = await get("/");
  if (!homepage.headers.get("content-type")?.includes("text/html")) {
    throw new Error("POS home is not HTML.");
  }
  const html = await homepage.text();
  const references = [...new Set(
    [...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"\s?]+\.(?:js|css))"/g)]
      .map((match) => match[1]),
  )];
  if (!references.length || references.some((path) => !expected.has(path))) {
    throw new Error("POS home references an unexpected build.");
  }
  const help = await get("/help");
  if (!(await help.text()).includes("AIチャット")) throw new Error("Missing AI help.");
  const guide = await get("/manual");
  if (!guide.headers.get("content-type")?.includes("text/html") || !(await guide.text()).includes("機能別ガイド")) throw new Error("Missing operation manual homepage.");
  const localAi = await get("/local-ai");
  if (!localAi.headers.get("content-type")?.includes("text/html") || !(await localAi.text()).includes("オフラインAI")) throw new Error("Missing local AI page.");
  const landing = await get("/lp");
  if (!landing.headers.get("content-type")?.includes("text/html") || !(await landing.text()).includes("スマホひとつで、")) {
    throw new Error("POS introduction page is not the expected HTML.");
  }
  // Limit concurrent reads; no API calls, account data or authentication.
  for (let offset = 0; offset < paths.length; offset += 6) {
    await Promise.all(paths.slice(offset, offset + 6).map(async (path) => {
      // Workers Static Assets canonicalizes the .html file to its extensionless URL.
      // Fetch the canonical path without following arbitrary redirects, and keep
      // hashing against the original local asset.
      const publicPath = path === "/analytics-frame.html" ? "/analytics-frame" : path;
      const response = await get(publicPath);
      const digest = hash(Buffer.from(await response.arrayBuffer()));
      if (digest !== expected.get(path)) throw new Error(path + " SHA-256 mismatch");
    }));
  }
  console.log("Public POS release " + release + " / BUILD_ID " + buildId +
    ": root, LP, help, manual and local AI HTTP 200, " + paths.length + " matching asset SHA-256 hashes.");
}
for (let attempt = 1; attempt <= 12; attempt++) {
  try {
    await verify();
    break;
  } catch (error) {
    console.warn("Public verification attempt " + attempt + ": " + error.message);
    if (attempt === 12) {
      throw new Error("Wrangler deploy completed but public POS release verification failed.");
    }
    await new Promise((resolve) => setTimeout(resolve, 10000));
  }
}
