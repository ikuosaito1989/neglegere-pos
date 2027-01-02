import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { chromium, expect } from "@playwright/test";

import { settings } from "./ota/config.mjs";
const ota = settings();
const manifest = process.env.OTA_MOCK && JSON.parse(process.env.OTA_MOCK);
const origin = "https://pos.neglegere.invalid";
const asset = (name) => new URL("./www/" + name, import.meta.url);
test("only local POS assets are shipped", () => {
  for (const path of ["sw.js", "manifest.webmanifest", "lp", "api", "_next"])
    assert.ok(!existsSync(asset(path)));
  for (const path of [
    "index.html",
    "base.css",
    "pos.css",
    "pos.js",
    "reader.wasm",
    "reader.js",
    "product-reading-worker.js",
    "readings/ipadic-readings-v1.txt.gz",
  ])
    assert.ok(readFileSync(asset(path)).length);
  assert.doesNotMatch(
    readFileSync(asset("pos.js"), "utf8"),
    /googletagmanager|serviceWorker\.register|beforeinstallprompt|\/api\/analytics-region/,
  );
});

async function device(t, width = 375, online = false, platform = "android", guideMode = "skip") {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width, height: width === 375 ? 667 : 568 },
    isMobile: true,
    hasTouch: true,
  });
  page.setDefaultTimeout(15000);
  const errors = [],
    requests = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") console.error(msg.text().slice(0, 160));
  });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin)
      return route.fulfill({
        path: asset(url.pathname === "/" ? "index.html" : url.pathname.slice(1))
          .pathname,
      });
    if (ota && url.href === ota.endpoint + "/" + ota.compat + "/latest.json")
      return route.fulfill({
        status: manifest ? 200 : 404,
        json: manifest || {},
        headers: { "Access-Control-Allow-Origin": origin },
      });
    requests.push(url.origin + url.pathname);
    await route.abort();
  });
  await page.addInitScript(({ online, platform, mockId }) => {
    Object.defineProperty(navigator, "onLine", { value: online });
    if (platform === "ios") window.webkit = { messageHandlers: { bridge: {} } };
    else window.androidBridge = {};
    window.callbacks = {};
    window.exports = [];
    const methods = {
      LiveUpdate: ["ready", "getNextBundle", "getBlockedBundles", "getBundles", "downloadBundle", "setNextBundle"],
      App: ["addListener", "minimizeApp"],
      Keyboard: ["addListener"],
      Filesystem: ["writeFile", "appendFile", "getUri", "readdir"],
      Share: ["share"],
      Browser: ["open", "close"],
      SecureStorage: [
        "internalGetItem",
        "internalSetItem",
        "internalRemoveItem",
      ],
    };
    window.Capacitor = {
      PluginHeaders: Object.entries(methods).map(([name, names]) => ({
        name,
        methods: names.map((name) => ({
          name,
          rtype: name === "addListener" ? "callback" : "promise",
        })),
      })),
      nativeCallback(plugin, method, options, callback) {
        window.callbacks[options.eventName] = callback;
        return "1";
      },
      async nativePromise(plugin, method, options) {
        switch (method) {
          case "ready": return { currentBundleId: window.otaActive ? mockId : null, rollback: false };
          case "getNextBundle": return { bundleId: window.otaActive ? mockId : null };
          case "getBlockedBundles":
          case "getBundles": return { bundleIds: [] };
          case "downloadBundle": window.download = options; return;
          case "setNextBundle": window.next = options; return;
          case "open":
            window.loginUrl = options.url;
            break;
          case "internalSetItem":
            window.secure = options.data;
            break;
          case "internalGetItem":
            return { data: window.secure };
          case "readdir":
            return { files: [] };
          case "writeFile":
            window.output = options.data;
            break;
          case "appendFile":
            window.output += options.data;
            break;
          case "getUri":
            return { uri: "file:///cache/" + options.path };
          case "share":
            window.exports.push({ uri: options.files[0], data: window.output });
            break;
        }
      },
    };
  }, { online, platform, mockId: manifest ? JSON.parse(manifest.payload).digest : null });
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.addLocatorHandler(
    page.getByRole("dialog", { name: "本日の営業開始" }),
    (dialog) => dialog.getByRole("button", { name: "今回は使わない" }).click(),
  );
  if (guideMode === "existing") {
    await page.addInitScript(() => localStorage.setItem("pos.tab", "2"));
  }
  if (guideMode === "show") {
    await page.addInitScript(() => {
      window.launchFrames = [];
      const sample = () => {
        const launch = document.getElementById("pos-launch");
        if (launch && document.elementFromPoint(innerWidth / 2, innerHeight / 2) === launch) {
          const style = getComputedStyle(launch);
          window.launchFrames.push([style.backgroundImage.startsWith('url("data:image/png;base64,'), launch.clientWidth === innerWidth, launch.clientHeight === innerHeight]);
        }
        if (!document.querySelector("main")) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
  }
  await page.goto(origin);
  const guide = page.getByRole("dialog", { name: "はじめてガイド" });
  if (guideMode !== "existing") {
    await expect(guide).toBeVisible();
    if (guideMode === "skip")
      await guide.getByRole("button", { name: "スキップ" }).click();
  }
  if (guideMode !== "show") await expect(button("商品")).toBeVisible();
  await expect(page.locator("body > header")).toBeHidden();
  t.after(() => {
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
  });
  return { page, button, guide };
}
test("iPhone uses the home-screen layout without a logo bar", async (t) => {
  const { page } = await device(t, 375, false, "ios");
  await expect(page.locator("body > main")).toHaveCSS("position", "fixed");
  await expect(page.locator("body > main")).toHaveCSS("top", "16px");
});

for (const platform of ["ios", "android"]) {
  test(`${platform} settings press retains the rounded group and full row geometry`, async (t) => {
    const { page, button } = await device(
      t,
      platform === "ios" ? 375 : 320,
      false,
      platform,
    );
    await button("設定").click();
    const client = await page.context().newCDPSession(page);
    for (const name of [
      "店舗情報",
      "店舗に参加する",
      "アカウント管理",
      "決済方法",
    ]) {
      const row = button(name);
      await row.evaluate((el) =>
        el.scrollIntoView({ block: "center", behavior: "instant" }),
      );
      await expect
        .poll(() =>
          row.evaluate((el) => {
            const r = el.getBoundingClientRect();
            return el.contains(
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
            );
          }),
        )
        .toBe(true);
      const before = await row.boundingBox();
      assert.ok(before);
      const group = row.locator("..");
      await expect(group).toHaveCSS("border-radius", "18px");
      await expect(group).toHaveCSS("overflow", "hidden");
      await client.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [
          { x: before.x + before.width / 2, y: before.y + before.height / 2 },
        ],
      });
      await expect(row).toHaveAttribute("data-pressed", "");
      await expect(row).toHaveCSS("scale", "1");
      await expect(row).toHaveCSS("filter", "none");
      const expectedColor = await row.evaluate((el) => {
        const probe = document.createElement("span");
        probe.style.color = "var(--brand-muted)";
        el.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      });
      await expect(row).toHaveCSS("background-color", expectedColor);
      assert.deepEqual(await row.boundingBox(), before);
      await client.send("Input.dispatchTouchEvent", {
        type: "touchCancel",
        touchPoints: [],
      });
      await expect(row).not.toHaveAttribute("data-pressed", "");
      await expect(row).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    }
    await client.detach();
    await button("アカウント管理").tap();
    await expect(
      page.getByRole("heading", { name: "アカウント管理", exact: true }),
    ).toBeVisible();
    await button("戻る").tap();
    await expect(button("アカウント管理")).toBeVisible();
  });
}

test("SE2 offline cold launch, checkout, persistence and explicit transfer", async (t) => {
  const { page, button } = await device(t);
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("合成商品");
  await page.getByLabel("価格（円）").fill("350");
  await button("保存する").click();
  await expect(page.getByText("在庫 1")).toBeVisible();
  await page.reload();
  await button("レジ").click();
  await button("商品一覧から追加").click();
  await page.getByText("合成商品", { exact: true }).click();
  await button("会計へ進む").click();
  await button("丁度").click();
  await button("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await button("商品").click();
  await expect(page.getByText("在庫なし", { exact: true })).toBeVisible();
  await button("設定").click();
  await button("バックアップ").click();
  await button("全データを保存").click();
  await page.waitForFunction(() => window.exports.length === 1);
  const [{ data, uri }] = await page.evaluate(() => window.exports);
  assert.match(uri, /\.json$/);
  const buffer = Buffer.from(data, "base64");
  assert.doesNotMatch(buffer.toString(), /pos\.session|pos\.approval/);
  const dest = await device(t, 320);
  await dest.button("設定").click();
  await dest.button("バックアップ").click();
  await dest.page.getByLabel("ファイルから復元").setInputFiles({
    name: "transfer.json",
    mimeType: "application/json",
    buffer,
  });
  await Promise.all([
    dest.page.waitForNavigation(),
    dest.button("続ける").click(),
  ]);
  await dest.button("商品").click();
  await expect(dest.page.getByText("合成商品", { exact: true })).toBeVisible();
  await expect(dest.page.getByText("在庫なし", { exact: true })).toBeVisible();
});
test("320px tabs stay opaque and native back", async (t) => {
  const { page, button } = await device(t, 320);
  await page.evaluate(() => {
    window.blanks = 0;
    function sample() {
      const main = document.querySelector("main");
      if (!main?.innerText.trim() || getComputedStyle(main).opacity !== "1")
        window.blanks++;
      requestAnimationFrame(sample);
    }
    sample();
  });
  for (const name of ["商品", "バーコード", "レジ", "売上", "設定"]) {
    await button(name).click();
    await expect(button(name)).toBeInViewport();
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
  }
  await expect(page.getByText("ホーム画面への追加方法")).toHaveCount(0);
  await button("バックアップ").click();
  await expect(button("全データを保存")).toBeVisible();
  await page.evaluate(() => window.callbacks.backButton({}));
  await expect(button("バックアップ")).toBeVisible();
  assert.equal(await page.evaluate(() => window.blanks), 0);
});
test("external approval is bound to the initiating device and bearer stays out of web storage", async (t) => {
  const { page, button } = await device(t, 375, true);
  const token = "a".repeat(64),
    nonce = "b".repeat(64);
  let start,
    authenticated = false,
    exchanges = 0;
  const { createHash } = await import("node:crypto");
  const digest = (text) => createHash("sha256").update(text).digest("hex");
  await page.route("https://neglegere.com/api/pos", async (route) => {
    const request = route.request(),
      { action, payload } = request.postDataJSON();
    let json = {};
    if (action === "begin") start = payload;
    if (action === "exchange") {
      exchanges++;
      assert.equal(payload.nonce, nonce);
      assert.equal(start, digest("begin:" + digest(payload.verifier)));
      json = { token };
    }
    if (action === "account") {
      authenticated = request.headers().authorization === "Bearer " + token;
      json = { owner: true, stores: [], members: [], invitations: [] };
    }
    await route.fulfill({
      json,
      headers: { "Access-Control-Allow-Origin": origin },
    });
  });
  await button("設定").click();
  await button("アカウント管理").click();
  await page.getByRole("button", { name: /Googleで管理者ログイン/ }).click();
  await page.waitForFunction(() => window.loginUrl);
  const url = new URL(await page.evaluate(() => window.loginUrl));
  assert.equal(
    url.origin + url.pathname,
    "https://neglegere.com/api/pos/approve",
  );
  const callback =
    "com.neglegere.pos://login#" + url.searchParams.get("native") + "." + nonce;
  await page.evaluate(
    (url) => window.callbacks.appUrlOpen({ url }),
    callback.replace("login", "wrong"),
  );
  await page.evaluate((url) => window.callbacks.appUrlOpen({ url }), callback);
  await page.waitForFunction(() =>
    localStorage.getItem("pos.session")?.startsWith("session-"),
  );
  await page.evaluate((url) => window.callbacks.appUrlOpen({ url }), callback);
  await expect.poll(() => authenticated).toBe(true);
  assert.equal(exchanges, 1);
  assert.equal(await page.evaluate(() => JSON.parse(window.secure)), token);
  assert.ok(
    !JSON.stringify(
      await page.evaluate(() => [localStorage, sessionStorage]),
    ).includes(token),
  );
});

test("shared session survives reload, replays a lost checkout once with its UUID, expires and blocks revoked access", async (t) => {
  const { page, button } = await device(t, 375, true);
  const shop = { id: crypto.randomUUID(), name: "合成店舗", role: "owner" };
  const product = {
    id: "P1234567890ABCDEF",
    name: "再送確認商品",
    price: 100,
    taxRate: 10,
    stock: 2,
    category: "",
    createdAt: 1,
    updatedAt: 1,
  };
  const ids = [];
  let online = true,
    revoked = false;
  await page.addInitScript(({ id }) => {
    window.secure = JSON.stringify("a".repeat(64));
    localStorage.setItem("pos.remote", id);
    localStorage.setItem("pos.session", "session-test");
    localStorage.setItem("pos.tab", "2");
  }, shop);
  await page.route("https://neglegere.com/api/pos", async (route) => {
    const request = route.request(),
      { action, payload, store } = request.postDataJSON();
    assert.equal(request.headers().authorization, "Bearer " + "a".repeat(64));
    assert.equal(store, shop.id);
    if (!online) return route.abort();
    let json = {};
    if (action === "account")
      json = {
        owner: true,
        cashClosing: true,
        offlineCheckout: true,
        stores: revoked ? [] : [shop],
        members: [],
        invitations: [],
      };
    if (action === "read") {
      assert.ok(!revoked);
      const issuedAt = Date.now();
      json = {
        role: shop.role,
        version: ids.length ? 2 : 1,
        offlineGrant: {
          actor: "test-actor",
          issuedAt,
          expiresAt: issuedAt + 600000,
          proofs: { [product.id]: "signed" },
        },
        data: {
          products: [{ ...product, stock: ids.length ? 1 : 2 }],
          sales: [],
          saleItems: [],
          categories: [],
          productImages: [],
          paymentQrs: [],
          cashSessions: [],
          cashMovements: [],
        },
      };
    }
    if (action === "checkout") {
      ids.push(payload.id);
      if (ids.length === 1) {
        online = false;
        return route.abort();
      }
      assert.equal(payload.offline.lines[0].proof, "signed");
    }
    await route.fulfill({
      json,
      headers: { "Access-Control-Allow-Origin": origin },
    });
  });
  await page.reload();
  await expect(page.locator(".shop-select")).toContainText(shop.name);
  await button("商品一覧から追加").click();
  await page.getByText(product.name, { exact: true }).click();
  await button("会計へ進む").click();
  await button("丁度").click();
  await button("会計を完了").click();
  const waiting = page.getByText("クラウド保存待ちの会計 1 件", {
    exact: true,
  });
  await expect(waiting).toBeVisible();
  await page.reload();
  await expect(waiting).toBeVisible();
  online = true;
  await page.evaluate(() =>
    window.callbacks.appStateChange({ isActive: true }),
  );
  await expect.poll(() => ids.length).toBe(2);
  // A replay request can arrive while the transaction is still pending.
  // Advance the clock only after the confirmed catalog is durable.
  await expect.poll(() => page.evaluate(id => new Promise((resolve, reject) => {
    const request = indexedDB.open("neglegere-pos-remote-" + id);
    request.onupgradeneeded = () => request.transaction.abort();
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(["pendingSales", "sharedSync"], "readonly");
      const pending = tx.objectStore("pendingSales").count();
      const snapshot = tx.objectStore("sharedSync").get("snapshot");
      tx.oncomplete = () => resolve([pending.result, snapshot.result?.version]);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  }), shop.id)).toEqual([0, 2]);
  await expect(waiting).toHaveCount(0);
  assert.ok(ids[0] && ids[0] === ids[1]);
  online = false;
  await page.clock.setFixedTime(Date.now() + 700000);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(
    page.getByText(/オフライン会計の有効期限が切れました/).first(),
  ).toBeVisible();
  revoked = true;
  online = true;
  await page.reload();
  await expect(
    page
      .getByText(
        /店舗の権限|店舗を確認できません|店舗が見つかりません|選択してください/,
      )
      .first(),
  ).toBeVisible();
  await expect(page.getByText(product.name)).toHaveCount(0);
  assert.equal(ids.length, 2);
});

// Optional integration with the actual locally built Next app (never production).
if (process.env.POS_TEST_WEB_PORT) {
  test("Next Web export restores in a fresh app without moving credentials", async (t) => {
    const port = Number(process.env.POS_TEST_WEB_PORT);
    assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
    const dest = await device(t);
    const page = await dest.page
      .context()
      .browser()
      .newPage({
        serviceWorkers: "block",
        viewport: { width: 375, height: 667 },
        isMobile: true,
        hasTouch: true,
      });
    const web = "http://localhost:" + port;
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === web
        ? route.continue()
        : route.abort(),
    );
    await page.goto(web);
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("商品").click();
    await button("商品を登録").click();
    await page.getByLabel("商品名").fill("Webからの移行");
    await page.getByLabel("価格（円）").fill("420");
    await button("保存する").click();
    await expect(page.getByText("在庫 1")).toBeVisible();
    await button("設定").click();
    await button("バックアップ").click();
    const file = page.waitForEvent("download");
    await button("全データを保存").click();
    const buffer = readFileSync(await (await file).path());
    assert.equal(JSON.parse(buffer).version, 16);
    await dest.button("設定").click();
    await dest.button("バックアップ").click();
    await dest.page.getByLabel("ファイルから復元").setInputFiles({
      name: "web.json",
      mimeType: "application/json",
      buffer,
    });
    await Promise.all([
      dest.page.waitForNavigation(),
      dest.button("続ける").click(),
    ]);
    await dest.button("商品").click();
    await expect(
      dest.page.getByText("Webからの移行", { exact: true }),
    ).toBeVisible();
    await expect(dest.page.getByText("¥420 税込")).toBeVisible();
    assert.equal(
      await dest.page.evaluate(() => localStorage.getItem("pos.session")),
      null,
    );
  });
}

test("offline label PDF handed to share plugin with original page", async (t) => {
  const { page, button } = await device(t);
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("合成商品");
  await page.getByLabel("価格（円）").fill("350");
  await button("保存する").click();
  await expect(page.getByText("在庫 1")).toBeVisible();
  await button("バーコード").click();
  await button("印刷する商品を選ぶ").click();
  await button("表示対象をすべて選択（1件）").click();
  await button("決定").click();
  await page.getByText(/プレビューを作成/).click();
  await button("PDFを保存").click();
  await page.waitForFunction(() => window.exports.length === 1);
  const [{ uri, data }] = await page.evaluate(() => window.exports);
  assert.match(uri, /\.pdf$/);
  const { PDFDocument } = await import("pdf-lib");
  assert.equal(
    (await PDFDocument.load(Buffer.from(data, "base64"))).getPageCount(),
    1,
  );
});
test("local QR decoding rejects wrong origin and rechecks invite at joining", async (t) => {
  const { page, button } = await device(t, 375, true);
  const { default: QR } = await import("qrcode");
  const received = [];
  const stores = [
    { id: crypto.randomUUID(), name: "合成一号店", role: "cashier" },
    { id: crypto.randomUUID(), name: "合成二号店", role: "staff" },
  ];
  await page.route("https://neglegere.com/api/pos", async (route) => {
    const { action, payload } = route.request().postDataJSON();
    received.push(action);
    if (action === "preview" || action === "join")
      assert.equal(payload.code, "MOCKA234");
    const json =
      action === "preview"
        ? { stores, expires: Date.now() + 300000 }
        : action === "join"
          ? { token: "b".repeat(64) }
          : {
              owner: false,
              name: "合成",
              stores,
              members: [],
              invitations: [],
            };
    await route.fulfill({
      json,
      headers: { "Access-Control-Allow-Origin": origin },
    });
  });
  await button("設定").click();
  await button("店舗に参加する").click();
  const load = async (value) =>
    page.getByLabel("QR画像を読み込む", { exact: true }).setInputFiles({
      name: "sample.png",
      mimeType: "image/png",
      buffer: await QR.toBuffer(value, { width: 360 }),
    });
  await load("https://other.invalid/#invite=MOCKA234");
  await expect(page.locator(".invite-error[role=alert]")).toContainText(
    "商品や決済のQRは参加に使えません",
  );
  assert.deepEqual(received, []);
  await load("https://pos.neglegere.com/#invite=MOCKA234");
  await expect(
    page.getByText("合成一号店 ・ レジのみ", { exact: true }),
  ).toBeVisible();
  assert.deepEqual(received, ["preview"]);
  await page.getByPlaceholder("表示名").fill("合成");
  await button("参加する").click();
  await expect(
    page.getByText("店舗に参加しました", { exact: true }),
  ).toBeVisible();
  assert.deepEqual(received.slice(0, 2), ["preview", "join"]);
});

test("synthetic offline CSV and JPEG reach OS share", async (t) => {
  const { page, button } = await device(t, 375);
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("合成商品");
  await page.getByLabel("価格（円）").fill("350");
  await button("保存する").click();
  await expect(page.getByText("在庫 1")).toBeVisible();
  await page.getByText("商品の一括登録・保存（CSV）", { exact: true }).click();
  await button("商品CSVを保存").click();
  await page.waitForFunction(() => window.exports.length === 1);
  const get = async (i) => page.evaluate((i) => window.exports[i], i);
  const csv = await get(0);
  assert.match(csv.uri, /\.csv$/);
  assert.match(Buffer.from(csv.data, "base64").toString("utf8"), /合成商品/);
  await button("バーコード").click();
  await button("印刷する商品を選ぶ").click();
  await button("表示対象をすべて選択（1件）").click();
  await button("決定").click();
  await page.getByLabel("用紙").selectOption("L");
  await page.getByText(/プレビューを作成/).click();
  await button("JPEGを保存（1）").click();
  await page.waitForFunction(() => window.exports.length === 2);
  const image = await get(1);
  assert.match(image.uri, /\.jpg$/);
  const sharp = (await import("sharp")).default;
  const { width, height, format } = await sharp(
    Buffer.from(image.data, "base64"),
  ).metadata();
  assert.deepEqual([width, height, format], [1068, 1524, "jpeg"]);
});

test("native browser opens only the intended public links", async (t) => {
  const { page } = await device(t);
  const click = (href) =>
    page.evaluate(async (href) => {
      const a = document.createElement("a");
      a.href = href;
      document.body.append(a);
      a.click();
      a.remove();
      await new Promise((resolve) => setTimeout(resolve, 0));
      return window.loginUrl;
    }, href);
  assert.equal(
    await click("https://neglegere.com.evil.invalid/terms"),
    undefined,
  );
  assert.equal(await click("https://www.google.com/redirect?q=1"), undefined);
  const search = "https://www.google.com/search?q=4900000000016";
  assert.equal(await click(search), search);
  assert.equal(await click("/manual"), "https://pos.neglegere.com/manual");
});

for (const platform of ["ios", "android"]) {
  test(platform + " edge swipe returns from detail and then to the previous tab", async (t) => {
    const { page, button } = await device(t, 375, false, platform);
    const client = await page.context().newCDPSession(page);
    async function swipe(end, start = 5, y = 250) {
      const send = (type, x) => client.send("Input.dispatchTouchEvent", {
        type, touchPoints: x == null ? [] : [{ x, y }],
      });
      await send("touchStart", start);
      await send("touchMove", start + 14);
      await send("touchMove", end);
      await send("touchEnd");
      await expect(page.locator("body[data-swiping]")).toHaveCount(0);
    }
    await button("設定").click();
    await button("バックアップ").click();
    await expect(button("全データを保存")).toBeVisible();
    await page.waitForTimeout(400);
    await swipe(25);
    await expect(button("全データを保存")).toBeVisible();
    await swipe(240);
    await expect(button("バックアップ")).toBeVisible({ timeout: 2000 });
    const box = await button("バックアップ").boundingBox();
    await swipe(240, box.x + 3, box.y + box.height / 2);
    await expect(page.locator("body > main")).toHaveAttribute("aria-label", "レジ", { timeout: 2000 });
  });
}

test("native manager sees own registered account and uses cloud AI and analysis without second login", async (t) => {
  const {page,button}=await device(t,375,true,"ios");
  const shop={id:crypto.randomUUID(),name:"合成AI店舗",role:"owner"};
  const token="a".repeat(64);
  const identity={provider:"google",email:"owner@example.invalid",displayName:"合成管理者"};
  await page.addInitScript(({id,token})=>{
    window.secure=JSON.stringify(token);
    localStorage.setItem("pos.remote",id);
    localStorage.setItem("pos.session","session-test");
    localStorage.setItem("pos.tab","2");
  },{id:shop.id,token});
  const headers={"Access-Control-Allow-Origin":origin};
  await page.route("https://neglegere.com/api/pos",async route=>{
    assert.equal(route.request().headers().authorization,"Bearer "+token);
    const {action}=route.request().postDataJSON();
    let json={};
    if(action==="account")json={owner:true,identity,stores:[shop],members:[],invitations:[]};
    if(action==="read")json={role:"owner",version:1,data:{
      products:[],sales:[],saleItems:[],categories:[],productImages:[],paymentQrs:[]
    }};
    await route.fulfill({headers,json});
  });
  let checks=0,analysis=0;
  const scope="b".repeat(64);
  await page.route("https://neglegere.com/api/pos/help",async route=>{
    const headersIn=route.request().headers();
    assert.equal(headersIn["x-pos-help"],"Owner "+token);
    assert.equal(headersIn["x-pos-session"],token);
    assert.equal(headersIn["x-pos-store"],shop.id);
    const body=route.request().postDataJSON();
    if(body.check)return route.fulfill({headers,json:{remaining:7,limit:10}});
    if(body.insight==="check"){
      checks++;
      assert.equal(body.store,shop.id);
      return route.fulfill({headers,json:{role:"owner",version:1,scope}});
    }
    assert.equal(body.question,"今日の売上は？");
    analysis++;
    const plan={action:"aggregate",metric:"net-sales",group:"total",period:"today",days:0,start:"",end:"",from:0,to:24,product:"",payment:"all",order:"natural",limit:5,stockLimit:-1,comparison:"none",includeEmpty:false,confirm:false};
    return route.fulfill({headers,json:{analysis:{role:"owner",version:1,scope,plan}}});
  });
  await page.reload();
  await expect(page.locator(".shop-select")).toContainText(shop.name);
  await button("設定").click();
  await button("アカウント管理").click();
  const account=page.locator('[aria-label="ログイン中のアカウント"]');
  await expect(account.getByText(identity.email,{exact:true})).toBeVisible();
  await expect(account.getByText(identity.displayName,{exact:true})).toBeVisible();
  await expect(account.getByText("Google",{exact:true})).toBeVisible();
  await button("戻る").click();
  await button("AIチャット").first().click();
  await expect(page.getByText("本日残り7問 / 10問")).toBeVisible();
  await expect(button("GoogleでクラウドAIにログイン")).toHaveCount(0);
  assert.equal(await page.evaluate(()=>window.loginUrl),undefined);
  await page.getByRole("textbox",{name:"質問"}).fill("今日の売上は？");
  await button("送信").click();
  await expect(page.getByText(/純売上.*0円/)).toBeVisible();
  assert.equal(analysis,1);
  assert.ok(checks>=1);
  assert.ok(!JSON.stringify(await page.evaluate(()=>[localStorage,sessionStorage])).includes(token));
});

test("cloud AI login binds a browser callback to this app without Web storage", async (t) => {
  const { page, button } = await device(t, 375, true, "ios");
  const { createHash } = await import("node:crypto");
  let challenge, calls=0;
  await page.route("https://neglegere.com/api/pos/help", async route=>{
    const request=route.request();
    const header=request.headers()["x-pos-help"];
    const match=/^Bearer ([a-f0-9]{64}):mock.ticket$/.exec(header);
    assert.ok(match);
    assert.equal(createHash("sha256").update(match[1]).digest("hex"),challenge);
    assert.equal(request.headers()["x-pos-session"],undefined);
    assert.deepEqual(request.postDataJSON(),{check:true});
    calls++;
    await route.fulfill({json:{remaining:7,limit:10},headers:{"Access-Control-Allow-Origin":origin}});
  });
  await button("AIチャット").first().click();
  await button("GoogleでクラウドAIにログイン").click({timeout:5000});
  await page.waitForFunction(()=>window.loginUrl);
  challenge=new URL(await page.evaluate(()=>window.loginUrl)).searchParams.get("help");
  assert.match(challenge,/^[a-f0-9]{64}$/);
  const respond=value=>page.evaluate(url=>window.callbacks.appUrlOpen({url}),"com.neglegere.pos://login#help."+value+".mock.ticket");
  await respond("0".repeat(64));
  assert.equal(calls,0);
  await respond(challenge);
  await expect(page.getByText("本日残り7問 / 10問")).toBeVisible();
  assert.ok(calls);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage])),/mock.ticket/);
});

for (const platform of ["ios", "android"]) {
  test(platform + " shows the offline five-page guide once on a clean launch", async (t) => {
    const {page, button, guide} = await device(t, platform === "ios" ? 375 : 320, false, platform, "show");
    assert.deepEqual(await page.evaluate(() => window.launchFrames[0]), [true, true, true]);
    await expect(page.locator("#pos-launch")).toHaveCount(0);
    for (let step = 1; step <= 5; step++) {
      await expect(guide.getByText(step + " / 5", {exact:true})).toBeVisible();
      const next = guide.getByRole("button", {name:step === 5 ? "はじめる" : "次へ"});
      await expect(next).toBeInViewport();
      await next.click();
    }
    await expect(guide).toBeHidden();
    await page.reload();
    await expect(button("商品一覧から追加")).toBeEnabled();
    await expect(guide).toHaveCount(0);
    assert.deepEqual(await page.evaluate(() => window.launchFrames), []);
    await button("設定").click();
    await button("はじめてガイド").click();
    await expect(guide).toBeVisible();
    await guide.getByRole("button", {name:"スキップ"}).click();
    await expect(guide).toBeHidden();

  });
}

test("upgrade leaves an existing local shop without a guide marker alone", async (t) => {
  const { page, button, guide } = await device(t, 375, false, "ios", "existing");
  await expect(button("商品一覧から追加")).toBeEnabled();
  await expect(guide).toHaveCount(0);
  assert.equal(await page.evaluate(() => localStorage.getItem("neglegere-pos:active")), null);
});

// Opt in only with a locally built Next server running.
if (process.env.POS_COMPARE_PWA === "1") {
  const { comparePwa } = await import("./compare-pwa.mjs");
  for (const platform of ["ios", "android"]) {
    test("PWA parity " + platform, (t) => comparePwa(t, platform, device));
  }
}

if (manifest) for (const platform of ["ios","android"]) {
  test("OTA smoke " + platform, async t => {
    const { page, button } = await device(t, 375, true, platform, "existing");
    const {digest, zipSignature} = JSON.parse(manifest.payload);
    await page.waitForFunction(() => window.next);
    const {download,next} = await page.evaluate(() => ({download:window.download,next:window.next}));
    assert.equal(download.signature,zipSignature);
    assert.equal(next.bundleId,digest);
    await button("商品").click();
    await button("商品を登録").click();
    await page.getByLabel("商品名").fill("更新後も保持");
    await page.getByLabel("価格（円）").fill("350");
    await button("保存する").click();
    await expect(page.getByText("在庫 1")).toBeVisible();
    await button("レジ").click();
    await button("商品一覧から追加").click();
    await page.getByText("更新後も保持", {exact:true}).click();
    await page.addInitScript(() => {
      Object.defineProperty(window, "next", {value:null, writable:true});
      window.otaActive = true;
    });
    await page.reload();
    await button("レジ").click();
    await button("会計へ進む").click();
    await button("丁度").click();
    await button("会計を完了").click();
    await expect(page.getByText(/会計完了/)).toBeVisible();
    await button("商品").click();
    await expect(page.getByText("在庫なし", { exact: true })).toBeVisible();
    assert.equal(await page.evaluate(() => window.next),null);
    await button("商品").click();
    await expect(button("商品を登録")).toBeVisible();
  });
}
