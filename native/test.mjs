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
    // Blob workers are local browser resources, not files in native/www.
    if(url.protocol==="blob:"&&url.origin===origin)return route.continue();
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
    window.feedbackEvents=[];
    window.keyboardHides=0;
    const methods = {
      LiveUpdate: ["ready", "getNextBundle", "getBlockedBundles", "getBundles", "downloadBundle", "setNextBundle"],
      App: ["addListener", "minimizeApp"],
      Keyboard: ["addListener", "hide"],
      PosFeedback: ["acknowledge"],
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
          case "acknowledge": window.feedbackEvents.push(options.kind); return;
          case "hide": window.keyboardHides++; return;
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
            if(options.prefixedKey.endsWith("pos-native-ui-resume-v1"))sessionStorage.setItem("native-resume-fixture",options.data);
            else window.secure = options.data;
            break;
          case "internalGetItem":
            return { data: options.prefixedKey.endsWith("pos-native-ui-resume-v1")?sessionStorage.getItem("native-resume-fixture"):window.secure };
          case "internalRemoveItem":
            if(options.prefixedKey.endsWith("pos-native-ui-resume-v1"))sessionStorage.removeItem("native-resume-fixture");
            return {success:true};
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
      // Hold the first real ranking transaction on a blank installation.
      // This is a read-only fixture (no business rows are changed). The
      // first guide must be usable even before the register is prepared.
      if (!localStorage.getItem("pos.firstGuide.v1:local:legacy:default")) {
        const transaction=IDBDatabase.prototype.transaction;
        let held=false,released=false;
        window.releaseGuideRanking=()=>{released=true};
        IDBDatabase.prototype.transaction=function(stores,mode,options){
          const names=typeof stores==="string"?[stores]:Array.from(stores);
          if(!held&&mode==="readonly"&&["products","settings","sales","saleItems","productImages","cartDrafts","pendingSales"].every(name=>names.includes(name))){
            held=true;
            const locker=transaction.call(this,["products"],"readwrite");
            const keep=()=>{
              if(released)return;
              const request=locker.objectStore("products").get("guide-test-only");
              request.onsuccess=keep;
            };
            keep();
            window.guideRankingHeld=true;
          }
          return transaction.call(this,stores,mode,options);
        };
      }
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
    await expect(guide).toBeVisible({timeout:15000});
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

// A product choice belongs to the newly opened picker, not the outgoing
// quick-product tile that remains mounted for the interactive Back gesture.
async function selectManualProduct(page,name){
  const picker=page.locator("section.search-focus-surface[data-back-retained-front]");
  await expect(picker.getByRole("heading",{name:"商品一覧",exact:true})).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide", /.+/);
  const row=picker.getByRole("button").filter({has:page.getByText(name,{exact:true})});
  await expect(row).toHaveCount(1);
  await expect(row).toBeVisible();
  await row.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  await expect(row).toBeInViewport();
  await row.click();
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
  await selectManualProduct(page,"合成商品");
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
  // Only after the real clean-install guide: isolate this accounting scenario
  // from public model preparation, which is exercised by its own tests.
  await page.evaluate(()=>localStorage.setItem("pos.manualRuri.autoDisabled","1"));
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
    localStorage.setItem("pos.manualRuri.autoDisabled","1");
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
  await selectManualProduct(page,product.name);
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
      await expect(page.locator("body[data-back-gesture]")).toHaveCount(0);
    }
    await button("設定").click();
    await button("バックアップ").click();
    await expect(button("全データを保存")).toBeVisible();
    await page.waitForTimeout(400);
    await swipe(25);
    await expect(button("全データを保存")).toBeVisible();
    await swipe(240);
    // The authentic previous screen can be visually exposed during the
    // completion spring, but is not yet the active screen. Measure a real
    // contact only after commit, never a negative-x retained row.
    await expect(page.locator("[data-pos-back-settling],[data-back-retained-active],[data-back-live]")).toHaveCount(0);
    await expect(button("全データを保存")).toHaveCount(0);
    const backup=button("バックアップ");
    await expect(backup).toBeVisible({ timeout: 2000 });
    await backup.scrollIntoViewIfNeeded();
    const box = await backup.boundingBox();
    assert.ok(box);
    const x=box.x+3,y=box.y+box.height/2;
    await expect.poll(()=>backup.evaluate((row,{x,y})=>row.contains(document.elementFromPoint(x,y)),{x,y})).toBe(true);
    await swipe(240, x, y);
    await expect(page.locator("body > main")).toHaveAttribute("aria-label", "レジ", { timeout: 2000 });
  });
}

for(const platform of ["ios","android"]){
  test(platform+" swipes back one surface at a time from cloud/local chat and in-app manual",async(t)=>{
    const {page,button}=await device(t,platform==="ios"?375:320,false,platform);
    const client=await page.context().newCDPSession(page);
    async function swipe(surface,start=8,y=185,dx=170,dy=0){
      const box=await surface.boundingBox();
      assert.ok(box);
      // Timestamp a real CDP flick explicitly. Host IPC/CPU delays must not
      // turn it into an unintended slow-release cancellation.
      const at=Date.now()/1000-.15;
      const send=(type,m,d,time)=>client.send("Input.dispatchTouchEvent",{type,timestamp:at+time,touchPoints:type==="touchEnd"?[]:[{x:box.x+start+m,y:box.y+y+d}]});
      await send("touchStart",0,0,0);await send("touchMove",dx*.2,dy*.2,.02);await send("touchMove",dx,dy,.08);await send("touchEnd",0,0,.09);
    }
    await button("設定").click();await button("アカウント管理").click();
    const account=page.getByRole("heading",{name:"アカウント管理",exact:true});
    await expect(account).toBeVisible();
    await button("AIチャット").click();
    const chat=page.locator(".help-chat[data-active]");
    await expect(chat).toBeVisible();await page.waitForTimeout(350);
    await swipe(chat,8,185,20);await expect(chat).toBeVisible();await expect(page.locator("html")).not.toHaveAttribute("data-pos-back-live",/.*/);
    await swipe(chat,8,185,10,100);await expect(chat).toBeVisible();await expect(page.locator("html")).not.toHaveAttribute("data-pos-back-live",/.*/);
    {const box=await chat.boundingBox();await swipe(chat,box.width*.58,185,box.width*.34);}
    await expect(chat).not.toBeVisible();await expect(account).toBeVisible();
    await button("AIチャット").click();await page.getByLabel("AIの種類").selectOption("local");
    await expect(chat).toHaveAttribute("data-chat-model","local");
    await button("チャット履歴").click();
    const drawer=page.getByRole("dialog",{name:"チャット履歴",exact:true});
    await expect(drawer).toBeVisible();await page.waitForTimeout(350);
    {const box=await drawer.boundingBox();await swipe(drawer,box.width*.55,230,box.width*.37);}await expect(drawer).not.toBeVisible();await expect(chat).toBeVisible();
    {const box=await chat.boundingBox();await swipe(chat,box.width*.58,185,box.width*.34);}
    await expect(chat).not.toBeVisible();await expect(account).toBeVisible();
    await button("戻る").click();
    await page.getByRole("link",{name:"操作マニュアル",exact:true}).click();
    const dialog=page.getByRole("dialog",{name:"操作マニュアル",exact:true});
    const manual=dialog.locator(".op-guide");
    await expect(dialog).toBeVisible();await page.waitForTimeout(350);
    await dialog.getByRole("link",{name:/商品 登録・在庫/}).click();
    await dialog.getByRole("link",{name:"商品を登録する",exact:true}).click();
    const front=manual.locator("[data-back-retained-front]");
    await expect(front.locator("article")).toBeVisible();
    async function manualBack(){
      await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
      const heading=front.locator(".guide-paper h2").first();
      await heading.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
      const box=await manual.boundingBox(),h=await heading.boundingBox();assert.ok(box&&h);
      const y=h.y+h.height/2-box.y,x=8;
      assert.equal(await page.evaluate(({x,y})=>Boolean(document.elementFromPoint(x,y)?.closest("[data-back-retained-front]")),{x:box.x+x,y:box.y+y}),true);
      await swipe(manual,x,y,box.width*.55);
    }
    await manualBack();await expect(front.locator("article")).toHaveCount(0);
    await expect(front.getByRole("heading",{name:"商品",exact:true})).toBeVisible();
    await manualBack();await expect(front.getByRole("heading",{name:"機能別ガイド"})).toBeVisible();
    await manualBack();await expect(dialog).not.toBeVisible();await expect(button("設定")).toHaveAttribute("aria-current","true");
    assert.equal(await page.evaluate(()=>window.loginUrl),undefined);
    await client.detach();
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
  let checks=0,analysis=0,operation=0;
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
    if(body.question==="商品登録の方法は？"){
      operation++;
      assert.equal(body.images,undefined);assert.equal(body.figure,undefined);
      assert.ok(!JSON.stringify(body).includes("/manual-shots/"));
      return route.fulfill({headers,json:{answer:"商品登録の操作案内",article:"new-product"}});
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
  await expect(page.locator(".reply .manual-figure")).toHaveCount(0);
  assert.equal(analysis,1);
  const question=page.getByRole("textbox",{name:"質問"});
  await expect(question).toBeEnabled();await question.fill("商品登録の方法は？");await button("送信").click();
  const figure=page.locator('.reply [data-manual-article="new-product"]');
  await figure.scrollIntoViewIfNeeded();
  await expect.poll(()=>figure.locator("img").evaluate(el=>el.naturalWidth)).toBeGreaterThan(0);
  await figure.getByRole("button",{name:/新規商品画面を拡大/}).click();
  const expanded=page.getByRole("dialog",{name:"操作画面の拡大表示"});
  await expect(expanded.getByRole("button",{name:"画像を閉じる"})).toBeVisible();
  await expanded.getByRole("button",{name:"画像を閉じる"}).click();
  await expect(expanded).not.toBeVisible();assert.equal(operation,1);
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
    await page.waitForFunction(()=>window.guideRankingHeld===true);
    await expect(page.locator(".register-preparation")).toHaveCount(1);
    await page.evaluate(()=>window.releaseGuideRanking());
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
    assert.equal(await page.evaluate(()=>localStorage.getItem("pos.firstGuide.v1:local:legacy:default")),"shown");
    assert.deepEqual(await page.evaluate(() => window.launchFrames), []);
    await button("設定").click();
    await button("はじめてガイド").click();
    await expect(guide).toBeVisible();
    await guide.getByRole("button", {name:"スキップ"}).click();
    await expect(guide).toBeHidden();

  });
  test(platform + " skips the native first guide once and reopens without it", async t=>{
    const {page,button,guide}=await device(t,platform==="ios"?375:320,false,platform,"show");
    await page.waitForFunction(()=>window.guideRankingHeld===true);
    await expect(page.locator(".register-preparation")).toHaveCount(1);
    await guide.getByRole("button",{name:"スキップ"}).click();
    await page.evaluate(()=>window.releaseGuideRanking());
    await expect(guide).toBeHidden();
    await expect(button("商品一覧から追加")).toBeEnabled();
    await page.reload();
    await expect(button("商品一覧から追加")).toBeEnabled();
    await expect(guide).toHaveCount(0);
    assert.equal(await page.evaluate(()=>localStorage.getItem("pos.firstGuide.v1:local:legacy:default")),"shown");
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
    await page.getByText("更新後も保持", {exact:true}).filter({visible:true}).click();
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

// iOS route is simulated with a secure origin plus the actual iOS Capacitor
// adapter. Disabling CacheStorage reproduces the hidden old prerequisite.
// The real WKWebView custom scheme remains an explicit physical-device check.
const ruriFixtures = [
  { id:"model", path:"model.onnx", url:"https://huggingface.co/onnx-community/ruri-v3-30m-ONNX/resolve/1b41a27f31213fc55a9c4653c067770e39406408/onnx/model_int8.onnx",bytes:37048575,sha:"bd07545fa4eb8e7765939536944da1138a7e61441d81633adfa1faf218df6bb1" },
  { id:"tokenizer", path:"tokenizer.json",url:"https://huggingface.co/cl-nagoya/ruri-v3-30m/resolve/24899e5de370b56d179604a007c0d727bf144504/tokenizer.json",bytes:6724873,sha:"0a94ac9a0a02c067bdef25b72ae9f4ee33f48f552e55988d444f6d25eeb1d062" },
  { id:"tokenizerConfig", path:"tokenizer_config.json",url:"https://huggingface.co/cl-nagoya/ruri-v3-30m/resolve/24899e5de370b56d179604a007c0d727bf144504/tokenizer_config.json",bytes:3779,sha:"34004511993472f15c7202074284c57788c161fb6567de164b8e0c0266f155e4"},
];
async function openIOSRuri(page,button){
  await button("設定").click();
  await button("AIチャット").first().click();
  await page.getByRole("combobox",{name:"AIの種類"}).selectOption("local");
  await expect(page.locator(".local-ruri-chat")).toBeVisible();
}
async function reopenIOSRuriAfterColdStart(page,button){
  await page.reload();
  // A cold WebView starts at the safe originating tab, not with a previous
  // help modal/history entry open. Open it through the same visible UI.
  await expect(page.getByRole("main",{name:"設定"})).toBeVisible();
  await expect(page.locator(".help-chat[data-active]")).toHaveCount(0);
  await openIOSRuri(page,button);
}
async function noCloudRuri(page){
 await page.route("https://neglegere.com/api/pos/help",route=>route.fulfill({status:401,headers:{"Access-Control-Allow-Origin":origin},json:{}}));
}
test("iOS Ruri preparation needs neither CacheStorage nor custom-scheme Worker; integrity, cancellation, offline restart and removal",async(t)=>{
 const {page,button}=await device(t,375,true,"ios");
 await noCloudRuri(page);
 await page.addInitScript((fixtures)=>{
  Object.defineProperty(window,"caches",{get(){throw new Error("CacheStorage unavailable on custom scheme")},configurable:true});
  // Fixture bytes are deliberately synthetic in CI. The real WASM is still
  // verified. Only these marked model fixtures receive a synthetic digest;
  // all other data (including user-scope hashes) uses WebCrypto unchanged.
  const digest=crypto.subtle.digest.bind(crypto.subtle);
  crypto.subtle.digest=async(algorithm,data)=>{
    const bytes=data instanceof ArrayBuffer?new Uint8Array(data):new Uint8Array(data.buffer,data.byteOffset,data.byteLength);
    const fixture=fixtures.find(f=>f.bytes===bytes.length);
    if(fixture&&bytes[0]===1)return Uint8Array.from(fixture.sha.match(/../g).map(x=>parseInt(x,16))).buffer;
    return digest(algorithm,data);
  };
  // Force the local same-bundle XHR fallback for the runtime.
  const fetchOriginal=window.fetch.bind(window);
  window.fetch=(url,...rest)=>String(url).endsWith("/manual-ruri-ort-1.31.1.wasm")?Promise.reject(new TypeError("custom scheme fetch unavailable")):fetchOriginal(url,...rest);
  const Original=Worker;
  window.nativeRuriLoads=[];window.nativeRuriWorkers=[];
  class FakeRuriWorker {
   constructor(url,options){window.nativeRuriWorkers.push([String(url).startsWith("blob:"),options.type]);}
   terminate(){}
   postMessage(message,transfer){
    if(message.operation==="load"){
     window.nativeRuriLoads.push([message.download, message.assets.map(v=>v.byteLength),transfer.length]);
     this.onmessage?.(new MessageEvent("message",{data:{id:message.id,kind:"ready"}}));
    }else if(message.operation==="search"){
     this.onmessage?.(new MessageEvent("message",{data:{id:message.id,kind:"result",results:["new-product"],scores:[0.91]}}));
    }
   }
  }
  window.Worker=new Proxy(Original,{construct(target,args){return args[1]?.name==="pos-manual-ruri-chat"?new FakeRuriWorker(...args):Reflect.construct(target,args);}});
 },ruriFixtures);
 let corrupt=true,held=false,offline=false;
 let requests=0,release,waiting=false;
 for(const fixture of ruriFixtures)await page.route(fixture.url,async route=>{
   requests++;
   assert.equal(offline,false);
   assert.equal(route.request().headers().cookie,undefined);
   if(held&&fixture.id==="tokenizer"){waiting=true;await new Promise(r=>release=r);}
   const body=Buffer.alloc(fixture.bytes);
   body[0]=corrupt&&fixture.id==="tokenizerConfig"?2:1;
   await route.fulfill({body,headers:{"Access-Control-Allow-Origin":origin,"Content-Type":"application/octet-stream"}}).catch(()=>{});
 });
 await page.reload();
 // A stale marker and partial records from the earlier representation must
 // not be accepted. The explicit retry replaces only the dedicated AI DB.
 await page.evaluate(()=>new Promise((resolve,reject)=>{
   const req=indexedDB.open("pos-manual-ruri-native-v1",1);
   req.onupgradeneeded=()=>req.result.createObjectStore("assets",{keyPath:"id"});
   req.onerror=()=>reject(req.error);
   req.onsuccess=()=>{
     const db=req.result,tx=db.transaction("assets","readwrite");
     tx.objectStore("assets").put({id:"runtime",blob:new Blob(["old-partial"]),revision:"1b41a27f31213fc55a9c4653c067770e39406408"});
     tx.oncomplete=()=>{db.close();localStorage.setItem("pos.manualRuri.ready","1b41a27f31213fc55a9c4653c067770e39406408");resolve();};
     tx.onabort=()=>{db.close();reject(tx.error);};
   };
 }));
 await openIOSRuri(page,button);
 const start=page.getByRole("button",{name:/オフラインAIを使えるようにする/});
 await expect(start).toBeEnabled();
 const cancel=page.getByRole("button",{name:"ダウンロードを中止"});
 await start.click();
 await expect(page.getByText(/ファイルを検証できませんでした.*R14/)).toBeVisible({timeout:45000});
 assert.equal(await page.evaluate(()=>localStorage.getItem("pos.manualRuri.ready")),null);
 assert.equal(await page.evaluate(()=>window.nativeRuriWorkers.length),0);
 corrupt=false;held=true;
 await start.click();await expect.poll(()=>waiting).toBe(true);
 try{await cancel.click();await expect(page.getByText(/ダウンロードを中止しました/)).toBeVisible();}
 finally{held=false;release?.();}
 assert.equal(await page.evaluate(()=>localStorage.getItem("pos.manualRuri.ready")),null);
 await start.click();
 const question=page.getByRole("textbox",{name:"質問"});
 await expect(question).toBeVisible({timeout:45000});
 assert.deepEqual(await page.evaluate(()=>window.nativeRuriWorkers),[[true,"module"]]);
 const expectedSizes=[37048575,6724873,3779,14848852];
 assert.deepEqual(await page.evaluate(()=>window.nativeRuriLoads),[[true,expectedSizes,4]]);
 assert.deepEqual(await page.evaluate(()=>new Promise((resolve,reject)=>{
   const req=indexedDB.open("pos-manual-ruri-native-v1",1);
   req.onerror=()=>reject(req.error);
   req.onsuccess=()=>{
     const db=req.result,tx=db.transaction("assets","readonly"),rows=tx.objectStore("assets").getAll();
     tx.oncomplete=()=>{db.close();resolve(rows.result.map(row=>[row.id,row.bytes,row.data instanceof ArrayBuffer]).sort((a,b)=>a[0].localeCompare(b[0])));};
     tx.onabort=()=>{db.close();reject(tx.error);};
   };
 })),[
   ["meta:model",37048575,false],["meta:runtime",14848852,false],["meta:tokenizer",6724873,false],["meta:tokenizerConfig",3779,false],
   ["model",37048575,true],["runtime",14848852,true],["tokenizer",6724873,true],["tokenizerConfig",3779,true],
 ].sort((a,b)=>a[0].localeCompare(b[0])));
 const before=requests;offline=true;
 await reopenIOSRuriAfterColdStart(page,button);
 await expect(question).toBeEnabled();
 await question.fill("商品登録の方法");await button("送信").click();
 await expect(page.locator(".reply").getByText("商品を登録する",{exact:true})).toBeVisible({timeout:45000});
 const figure=page.locator('.reply [data-manual-article="new-product"]');
 const image=figure.locator("img");await image.scrollIntoViewIfNeeded();
 await expect(image).toHaveAttribute("src","/manual-shots/new-product-current.webp");
 await expect.poll(()=>image.evaluate(el=>el.naturalWidth)).toBeGreaterThan(0);
 await figure.getByRole("button",{name:/新規商品画面を拡大/}).click();
 const expanded=page.getByRole("dialog",{name:"操作画面の拡大表示"});await expect(expanded).toBeVisible();
 await expect.poll(()=>expanded.getByRole("img").evaluate(el=>el.naturalWidth)).toBeGreaterThan(0);
 const client=await page.context().newCDPSession(page),box=await expanded.boundingBox();
 const swipeStart={x:box.x+40,y:box.y+Math.min(185,box.height*.4),id:1};
 await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[swipeStart]});
 for(let i=1;i<=4;i++)await client.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{...swipeStart,x:swipeStart.x+40*i}]});
 await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
 await expect(expanded).not.toBeVisible();
 await expect(page.locator(".local-ruri-chat")).toBeVisible();
 assert.deepEqual(await page.evaluate(()=>window.nativeRuriLoads),[[false,expectedSizes,4]]);
 assert.equal(requests,before);
 await button("オフラインAIのデータを削除").click();
 await expect(start).toBeVisible();
 assert.equal(await page.evaluate(()=>localStorage.getItem("pos.manualRuri.ready")),null);
 assert.equal(requests,before);
});

// Optional real engine integration. Supply the three already obtained public
// files from their fixed revisions (never fetch a model as part of CI).
if(process.env.POS_NATIVE_RURI_FIXTURES){
 test("iOS route real bundled blob worker, verified model and offline inference",async(t)=>{
  const {page,button}=await device(t,375,true,"ios");
  await noCloudRuri(page);
  const {resolve}=await import("node:path");
  const {createHash}=await import("node:crypto");
  await page.addInitScript(()=>{
   Object.defineProperty(window,"caches",{get(){throw new Error("CacheStorage unavailable")},configurable:true});
  });
  let offline=false,requests=0;
  for(const fixture of ruriFixtures){
   const body=readFileSync(resolve(process.env.POS_NATIVE_RURI_FIXTURES,fixture.path));
   assert.equal(body.length,fixture.bytes);
   assert.equal(createHash("sha256").update(body).digest("hex"),fixture.sha);
   await page.route(fixture.url,route=>{
    assert.equal(offline,false);requests++;
    return route.fulfill({body,headers:{"Access-Control-Allow-Origin":origin,"Content-Type":"application/octet-stream"}});
   });
  }
  await page.reload();await openIOSRuri(page,button);
  await page.getByRole("button",{name:/オフラインAIを使えるようにする/}).click();
  const question=page.getByRole("textbox",{name:"質問"});
  await expect(question).toBeEnabled({timeout:120000});
  assert.equal(requests,3);
  offline=true;
  await reopenIOSRuriAfterColdStart(page,button);
  await expect(question).toBeEnabled();
  await question.fill("商品を登録するには？");
  await button("送信").click();
  await expect(page.locator(".reply").getByText("商品を登録する",{exact:true})).toBeVisible({timeout:120000});
  const figure=page.locator('.reply [data-manual-article="new-product"]');
  await figure.locator("img").scrollIntoViewIfNeeded();
  await expect.poll(()=>figure.locator("img").evaluate(el=>el.naturalWidth)).toBeGreaterThan(0);
  await figure.getByRole("button",{name:/新規商品画面を拡大/}).click();
  await expect(page.getByRole("dialog",{name:"操作画面の拡大表示"})).toBeVisible();
  await page.getByRole("button",{name:"画像を閉じる"}).click();
  assert.equal(requests,3);
 });
}

test("native manual uses bundled image skeleton with stable dimensions", async t=>{
  const {page,button}=await device(t,375,false,"ios");
  let release;const hold=new Promise(resolve=>{release=resolve;});
  await page.route(origin+"/manual-shots/lp-sharing.webp",async route=>{await hold;await route.fulfill({path:asset("manual-shots/lp-sharing.webp").pathname});});
  try{
    await button("設定").click();
    await page.getByRole("link",{name:/操作マニュアル/}).click();
    const modal=page.getByRole("dialog",{name:"操作マニュアル"});
    await modal.getByRole("link",{name:/初めてスマホレジ「ぽす」を使う方/}).click();
    await modal.getByRole("link",{name:/ひとりで使う・スタッフと使う/}).click();
    const image=modal.locator('img[src="/manual-shots/lp-sharing.webp"]');
    await image.scrollIntoViewIfNeeded();
    await expect(image).toHaveAttribute("data-skeleton-image","loading");
    const before=await image.boundingBox();assert.ok(before.width>0&&before.height>0);
    release();await expect(image).toHaveAttribute("data-skeleton-image","ready");
    const after=await image.boundingBox();assert.ok(Math.abs(after.width-before.width)<2&&Math.abs(after.height-before.height)<2);
    await modal.locator(".manual-figure-open").click();
    const expanded=page.getByRole("dialog",{name:"操作画面の拡大表示"});
    await expect(expanded.getByRole("button",{name:"画像を閉じる"})).toBeVisible();
    const stage=expanded.locator(".manual-image-full");
    await expect.poll(()=>stage.evaluate(el=>el.scrollHeight-el.clientHeight)).toBeGreaterThan(20);
    await stage.evaluate(el=>el.scrollTop=el.scrollHeight);
    await expect.poll(()=>stage.evaluate(el=>el.scrollTop)).toBeGreaterThan(20);
    await expanded.getByRole("button",{name:"画像を閉じる"}).click();
    await expect(expanded).not.toBeVisible();await expect(modal).toBeVisible();
  }finally{release();}
});

for(const platform of ["ios","android"]){
  test(platform+" native touch feedback and keyboard dismiss are optional and do not change sales",async t=>{
    const {page,button}=await device(t,platform==="ios"?375:320,false,platform);
    await button("商品").click();await button("商品を登録").click();
    const nameInput=page.getByLabel("商品名",{exact:true});await nameInput.fill("触覚テスト");
    await page.evaluate(()=>window.callbacks.keyboardDidShow({keyboardHeight:220}));
    await expect(page.locator("html")).toHaveAttribute("data-pos-keyboard-open","");
    await page.getByRole("heading",{name:"新規商品"}).tap();
    await expect(nameInput).toHaveValue("触覚テスト");await expect(nameInput).not.toBeFocused();
    await expect.poll(()=>page.evaluate(()=>window.keyboardHides)).toBe(1);
    await page.evaluate(()=>window.callbacks.keyboardDidHide({}));
    await page.getByLabel("価格（円）").fill("350");
    await button("保存する").click();
    const row=page.locator(".product-swipe-content");await expect(row).toHaveAttribute("aria-haspopup","dialog");
    const c=await page.context().newCDPSession(page);
    const b=await row.boundingBox(),point={x:b.x+b.width/2,y:b.y+b.height/2,id:1};
    await c.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[point]});
    await page.waitForTimeout(640);await c.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    const menu=page.getByRole("dialog",{name:"触覚テストの操作"});
    await expect(menu).toBeVisible();assert.deepEqual(await page.evaluate(()=>window.feedbackEvents),["menu"]);
    await menu.getByRole("button",{name:"商品操作を閉じる"}).click();
    // Use a synthetic camera stream, never the user's camera. The actual
    // product-number acquisition and scanner result are still exercised.
    await page.evaluate(()=>Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{getUserMedia:async()=>{
      const canvas=document.createElement("canvas");canvas.width=480;canvas.height=360;
      const ctx=canvas.getContext("2d");ctx.fillStyle="white";ctx.fillRect(0,0,480,360);
      const stream=canvas.captureStream(15);const timer=setInterval(()=>{if(!stream.active)clearInterval(timer);else ctx.fillRect(0,0,480,360);},60);return stream;
    }}}));
    await button("レジ").click();await button("QR・バーコードをスキャン").click();
    const number=page.locator("#scan-product-number");await expect(number).toBeEnabled();
    await number.fill("001");await expect(page.getByRole("dialog",{name:"スキャン結果"})).toContainText("触覚テスト");
    await expect.poll(()=>page.evaluate(()=>window.feedbackEvents)).toEqual(["menu","scan"]);
    await button("カートに入れる").click();await button("カートを見る").click();
    await button("会計へ進む").click();
    await page.getByRole("button",{name:/会計メモ・値引き理由/}).click();
    const sheet=page.getByRole("dialog",{name:"会計メモ・値引き理由"}),memo=sheet.getByLabel("会計メモ",{exact:true});
    await memo.fill("残すメモ");await page.evaluate(()=>window.callbacks.keyboardDidShow({keyboardHeight:220}));
    await expect(page.locator("html")).toHaveAttribute("data-pos-keyboard-open","");
    const g=await sheet.locator(".pos-sheet-grip").boundingBox(),start={x:g.x+g.width/2,y:g.y+g.height/2,id:1};
    await c.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[start]});
    for(let i=1;i<=4;i++)await c.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{...start,y:start.y+115*i/4}]});
    await c.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    await expect(sheet).toBeVisible();await expect(memo).toHaveValue("残すメモ");
    await expect.poll(()=>page.evaluate(()=>window.keyboardHides)).toBe(2);
    await page.evaluate(()=>window.callbacks.keyboardDidHide({}));
    await sheet.getByRole("button",{name:"メモを反映"}).click();
    await button("丁度").click();await button("会計を完了").click();
    await expect(page.getByText(/会計完了/)).toBeVisible();
    assert.deepEqual(await page.evaluate(()=>window.feedbackEvents),["menu","scan","checkout"]);
    await button("商品").click();await expect(page.getByText("在庫なし",{exact:true})).toBeVisible();
    assert.deepEqual(await page.evaluate(()=>window.feedbackEvents),["menu","scan","checkout"]);
    await button("レジ").click();await button("QR・バーコードをスキャン").click();
    await expect(number).toBeEnabled();await number.fill("001");
    await expect.poll(()=>page.evaluate(()=>window.feedbackEvents)).toEqual(["menu","scan","checkout","error"]);
  });
}

// The mock models device-local protected storage across WebView process
// restarts (reload discards all JavaScript state; sessionStorage is fixture-only).
async function nativeResumeRecord(page){
  return page.evaluate(()=>{const raw=sessionStorage.getItem("native-resume-fixture");return raw?JSON.parse(JSON.parse(raw)):null;});
}
async function nativePause(page){
  await page.evaluate(()=>window.callbacks.appStateChange({isActive:false}));
}
function nativeScroll(page,top){
  return page.evaluate(value=>{
    const main=document.querySelector("body > main");
    if(document.documentElement.hasAttribute("data-ios-standalone"))main.scrollTo({top:value,behavior:"instant"});
    else window.scrollTo({top:value,behavior:"instant"});
  },top);
}
function nativePosition(page){
  return page.evaluate(()=>document.documentElement.hasAttribute("data-ios-standalone")?document.querySelector("body > main").scrollTop:window.scrollY);
}
for(const platform of ["ios","android"]){
  test(platform+" warm resume keeps the mounted list and cold resume restores only its protected search, page and position",async(t)=>{
    const {page,button}=await device(t,375,false,platform);
    await button("商品").click();
    await page.evaluate(()=>new Promise((resolve,reject)=>{
      const open=indexedDB.open("neglegere-pos");
      open.onerror=()=>reject(open.error);
      open.onsuccess=()=>{
        const database=open.result,tx=database.transaction("products","readwrite");
        for(let i=1;i<=45;i++)tx.objectStore("products").put({id:"P"+i.toString(16).toUpperCase().padStart(16,"0"),name:"Resume item "+i,category:"",stock:1,price:100,taxRate:0,createdAt:i,updatedAt:i});
        tx.oncomplete=()=>{database.close();resolve();};tx.onerror=()=>reject(tx.error);
      };
    }));
    await page.reload();
    await button("商品").click();
    const search=page.getByRole("searchbox",{name:"商品検索"});
    await search.fill("Resume item");
    const done=button("検索を閉じる");
    if(await done.isVisible())await done.click();
    const paging=page.getByRole("group",{name:"商品一覧のページ切り替え"});
    await expect(paging).toContainText("1 / 3");
    await paging.getByRole("button",{name:"次へ"}).click();
    await expect(paging).toContainText("2 / 3");
    await nativeScroll(page,650);await expect.poll(()=>nativePosition(page)).toBeGreaterThan(500);
    const position=await nativePosition(page);
    await page.evaluate(()=>window.resumeList=document.querySelector(".product-list-layout"));
    await nativePause(page);await expect.poll(async()=>{const row=await nativeResumeRecord(page);return [row?.product?.page,row?.top];}).toEqual([1,position]);
    const saved=await nativeResumeRecord(page);
    assert.equal(saved.product.query,"Resume item");assert.equal(saved.top,position);
    assert.equal(await page.evaluate(()=>JSON.stringify({...localStorage}).includes("Resume item")),false);
    await page.evaluate(()=>window.callbacks.appStateChange({isActive:true}));
    await expect(search).toHaveValue("Resume item");
    assert.equal(await page.evaluate(()=>window.resumeList===document.querySelector(".product-list-layout")),true);
    assert.equal(await nativePosition(page),position);
    await page.reload();
    await expect(search).toHaveValue("Resume item");
    await expect(paging).toContainText("2 / 3");
    await expect.poll(()=>nativePosition(page)).toBe(position);
    // Opening and editing a product may be interrupted by OS eviction. Only
    // the preceding list is restored, never the unsaved input or mutation.
    await page.locator(".product-swipe-row").first().locator("button").first().click();
    const name=page.getByLabel("商品名",{exact:true});
    await expect(name).toBeVisible();
    await name.fill("NEVER-SAVED");
    await nativePause(page);
    await expect.poll(async()=>{const checkpoint=await nativeResumeRecord(page);return [checkpoint?.tab,checkpoint?.product?.query];}).toEqual([0,"Resume item"]);
    const safe=await nativeResumeRecord(page);
    assert.equal(safe.tab,0);assert.equal(safe.product.query,"Resume item");
    assert.equal(JSON.stringify(safe).includes("NEVER-SAVED"),false);
    await page.reload();
    await expect(search).toHaveValue("Resume item");
    await expect(name).toHaveCount(0);
    await expect(page.getByText("NEVER-SAVED",{exact:true})).toHaveCount(0);
    // Expired state cannot restore its tab/query, despite legacy pos.tab.
    await nativePause(page);await expect.poll(async()=>!!await nativeResumeRecord(page)).toBe(true);
    await page.addInitScript(()=>{
      // Simulate the clock age before the new process reads protected state,
      // not during the old document's final pagehide checkpoint.
      const stored=sessionStorage.getItem("native-resume-fixture");
      if(!stored)return;
      const raw=JSON.parse(JSON.parse(stored));raw.at=Date.now()-25*60*60*1000;
      sessionStorage.setItem("native-resume-fixture",JSON.stringify(JSON.stringify(raw)));
    });
    await page.reload();
    await expect(page.getByRole("main",{name:"レジ"})).toBeVisible();
    await expect(search).toHaveCount(0);
  });
}
test("native cold startup rejects a former staff scope before publishing its product search",async(t)=>{
  const {page,button}=await device(t,375,true,"ios");
  const store={id:crypto.randomUUID(),name:"復帰検証店舗",role:"owner"};
  const handle="session-"+crypto.randomUUID();
  let role="owner";
  let calls=[];
  await page.addInitScript(({store,handle})=>{
    window.secure=JSON.stringify("a".repeat(64));
    localStorage.setItem("pos.remote",store.id);localStorage.setItem("pos.session",handle);
  },{store,handle});
  await page.route("https://neglegere.com/api/pos",async route=>{
    const {action}=route.request().postDataJSON();calls.push(action);
    const current={...store,role};
    const json=action==="account"?{owner:role==="owner",stores:[current],members:[],invitations:[]}:action==="read"?{role,version:1,data:{products:[],productImages:[],categories:[],sales:[],saleItems:[],paymentQrs:[]}}:null;
    if(!json)throw Error("unexpected action "+action);
    await route.fulfill({json,headers:{"Access-Control-Allow-Origin":origin}});
  });
  await page.reload();
  await expect(page.locator(".shop-select")).toContainText(store.name);
  await button("商品").click();
  await expect(page.getByRole("main",{name:"商品"})).toBeVisible();
  await nativePause(page);
  await expect.poll(async()=>{const state=await nativeResumeRecord(page);return state?.role;}).toBe("owner");
  const saved=await nativeResumeRecord(page);
  // Protected store checkpoint is from the old owner. The new authorized
  // response is cashier; no old query/role can be applied before or after it.
  await page.addInitScript(()=>{
    const stored=sessionStorage.getItem("native-resume-fixture");if(!stored)return;
    const state=JSON.parse(JSON.parse(stored));
    state.product={query:"PRIVATE-OLD-SCOPE",sort:"updated-new",stock:"all",page:0};
    sessionStorage.setItem("native-resume-fixture",JSON.stringify(JSON.stringify(state)));
  });
  role="cashier";calls=[];
  await page.reload();
  await expect(page.getByRole("main",{name:"レジ"})).toBeVisible();
  await expect(page.getByRole("searchbox",{name:"商品検索"})).toHaveCount(0);
  await expect(page.getByText("PRIVATE-OLD-SCOPE",{exact:true})).toHaveCount(0);
  assert.equal(saved.role,"owner");
  assert.ok(calls.includes("account"));
  assert.ok(calls.every(action=>action==="account"||action==="read"));
});

test("native cold resume of checkout retains the existing cart but never completes or reopens payment",async(t)=>{
  const {page,button}=await device(t,375,false,"ios");
  await button("レジ").click();
  await button("未登録商品を追加").click();
  const entry=page.getByRole("dialog",{name:"未登録商品を追加"});
  await entry.getByLabel("商品名").fill("復帰試験");
  await entry.getByLabel("単価（円）").fill("350");
  await entry.getByRole("button",{name:"カートに追加"}).click();
  await button("会計へ進む").click();
  await expect(button("会計を完了")).toBeVisible();
  await nativePause(page);
  await expect.poll(async()=>{const checkpoint=await nativeResumeRecord(page);return checkpoint?.tab;}).toBe(2);
  const saved=await nativeResumeRecord(page);
  assert.equal(saved.top,0);assert.equal(saved.product,undefined);assert.equal(saved.sales,undefined);
  assert.equal(JSON.stringify(saved).includes("復帰試験"),false);
  await page.reload();
  await expect(page.getByRole("main",{name:"レジ"})).toBeVisible();
  await expect(button("会計へ進む")).toBeVisible();
  await expect(page.getByText("復帰試験",{exact:true})).toBeVisible();
  await expect(button("会計を完了")).toHaveCount(0);
  const count=await page.evaluate(()=>new Promise((resolve,reject)=>{
    const open=indexedDB.open("neglegere-pos");open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{const db=open.result,request=db.transaction("sales","readonly").objectStore("sales").count();
      request.onsuccess=()=>{resolve(request.result);db.close();};request.onerror=()=>reject(request.error);};
  }));
  assert.equal(count,0);
});
test("native cold resume re-reads the current authorized sales history page without reopening sale details",async(t)=>{
  const {page,button}=await device(t,375,false,"ios");
  await page.evaluate(()=>new Promise((resolve,reject)=>{
    const open=indexedDB.open("neglegere-pos");open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction(["sales","saleItems"],"readwrite"),now=Date.now();
      for(let i=1;i<=55;i++){
        const id="resume-sale-"+i;
        tx.objectStore("sales").put({id,createdAt:now+i,updatedAt:now+i,total:100,paid:100,discount:0,method:"現金",void:false});
        tx.objectStore("saleItems").put({id:"resume-item-"+i,saleId:id,productId:"P0000000000000001",name:"履歴試験",taxRate:0,price:100,quantity:1,tracked:false,net:100,createdAt:now+i,updatedAt:now+i});
      }
      tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>reject(tx.error);
    };
  }));
  await page.reload();
  await button("売上").click();
  await page.getByRole("button",{name:/すべて見る（55件）/}).click();
  const paging=page.getByRole("group",{name:"売上履歴のページ切り替え"});
  await expect(paging).toContainText("1 / 3");
  await paging.getByRole("button",{name:"次へ"}).click();
  await expect(paging).toContainText("2 / 3");
  await nativeScroll(page,350);
  const position=await nativePosition(page);assert.ok(position>200);
  await nativePause(page);
  await expect.poll(async()=>{const checkpoint=await nativeResumeRecord(page);return [checkpoint?.sales?.page,checkpoint?.top];}).toEqual([1,position]);
  await page.reload();
  await expect(page.getByRole("heading",{name:"売上履歴一覧"})).toBeVisible();
  await expect(paging).toContainText("2 / 3");
  await expect.poll(()=>nativePosition(page)).toBe(position);
  await expect(page.locator(".sale-history-entry[open]")).toHaveCount(0);
});

for(const platform of ["ios","android"]){
  test(platform+" short and slow right flicks begin over actual text without losing taps",async(t)=>{
    const {page,button}=await device(t,375,false,platform);
    await button("設定").click();await button("アカウント管理").click();
    const heading=page.getByRole("heading",{name:"アカウント管理",exact:true});
    const description=page.getByText(/共有店舗は通信切断時に会計のみ一時継続/);
    await expect(heading).toBeVisible();await page.waitForTimeout(350);
    async function flick(dx,dy,ms){
      await description.evaluate(node=>node.scrollIntoView({block:"center",behavior:"instant"}));
      const point=await description.evaluate(node=>{
        const walk=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);let text;
        while((text=walk.nextNode())){
          if(!text.textContent.trim())continue;
          const range=document.createRange();range.selectNodeContents(text);
          for(const r of range.getClientRects()){
            const x=r.left+r.width*.5,y=r.top+r.height*.5;
            if(x>33&&x+60<innerWidth&&node.contains(document.elementFromPoint(x,y)))return {x,y};
          }
        }
        throw Error("visible description glyph missing");
      });
      const client=await page.context().newCDPSession(page),base=Date.now()/1000-ms/1000-.1;
      for(const [type,fraction] of [["touchStart",0],["touchMove",.25],["touchMove",1],["touchEnd",1]]){
        await client.send("Input.dispatchTouchEvent",{type,timestamp:base+ms*fraction/1000,touchPoints:type==="touchEnd"?[]:[{x:point.x+dx*fraction,y:point.y+dy*fraction}]});
      }
      await client.detach();
    }
    await flick(20,0,50);await expect(heading).toBeVisible();
    await flick(28,0,400);await expect(heading).toBeVisible();
    await flick(30,28,90);await expect(heading).toBeVisible();
    await flick(30,2,90);await expect(heading).not.toBeVisible();
    await button("アカウント管理").tap();await expect(heading).toBeVisible();await page.waitForTimeout(350);
    await flick(42,2,550);await expect(heading).toBeVisible();
    await flick(30,2,80);await expect(heading).not.toBeVisible();
    await expect(button("アカウント管理")).toBeVisible();
  });
}

for (const platform of ["ios","android"]) test(platform+" native product category defaults, manual override and save",async(t)=>{
  const {page,button}=await device(t,platform==="ios"?375:320,false,platform);
  await button("商品").click();await button("商品を登録").click();
  const name=page.getByLabel("商品名",{exact:true}),cat=page.getByLabel("カテゴリー",{exact:true});
  await name.fill("なっちゃん");await expect(cat).toHaveValue("category:飲料");
  await name.fill("コーラ味グミ");await expect(cat).toHaveValue("category:食品");
  await name.fill("ジンジャエール");await expect(cat).toHaveValue("category:飲料");
  await cat.selectOption("category:");await name.fill("クッキー");await expect(cat).toHaveValue("category:");
  await page.getByLabel("価格（円）").fill("100");await button("保存する").click();
  await expect(page.getByRole("heading",{name:"新規商品"})).toBeHidden();
  await expect(page.getByText("クッキー",{exact:true})).toBeVisible();
});

for(const platform of ["ios","android"])test(platform+" right flick from text input preserves composition, selected text and unsaved confirmation",async(t)=>{
  const {page,button}=await device(t,platform==="ios"?375:320,false,platform);
  await button("商品").click();await button("商品を登録").click();
  const input=page.getByLabel("商品名",{exact:true});
  await expect(input).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  let x=0,y=0,dx=0;
  async function measureInput(){
    await input.scrollIntoViewIfNeeded();
    await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
    await expect.poll(async()=>{
      const point=await input.evaluate(el=>{
        const r=el.getBoundingClientRect(),x=r.left+r.width*.45,y=r.top+r.height/2;
        return el.contains(document.elementFromPoint(x,y))?{x,y,dx:r.width*.4}:null;
      });
      if(point){({x,y,dx}=point);return true;}
      return false;
    },{message:"the actual native input receives the gesture",timeout:8000}).toBe(true);
  }
  await measureInput();
  const client=await page.context().newCDPSession(page);
  async function flick(distance,dy=0,ms=100){
    const ts=Date.now()/1000-ms/1000-.1;
    for(const [type,fraction] of [["touchStart",0],["touchMove",.25],["touchMove",1],["touchEnd",1]]){
      await client.send("Input.dispatchTouchEvent",{type,timestamp:ts+ms*fraction/1000,touchPoints:type==="touchEnd"?[]:[{x:x+distance*fraction,y:y+dy*fraction}]});
    }
  }
  await input.fill("合成未保存");
  await input.evaluate(el=>el.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true})));
  await flick(dx);await expect(input).toHaveValue("合成未保存");
  await input.evaluate(el=>el.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true})));
  await input.evaluate(el=>el.setSelectionRange(0,3));
  await flick(dx);await expect(input).toHaveValue("合成未保存");
  await input.evaluate(el=>el.setSelectionRange(5,5));
  await flick(12);await expect(input).toBeVisible();
  await flick(dx,0,220);
  const guard=page.getByRole("dialog",{name:"変更を破棄しますか？"});
  await expect(guard).toBeVisible();
  await button("編集を続ける").click();await expect(guard).toHaveCount(0);
  await expect(input).toHaveValue("合成未保存");
  await input.click();await expect(input).toBeFocused();
  await input.fill("");await expect(input).toHaveValue("");await input.blur();
  await measureInput();
  await flick(dx);await expect(button("商品を登録")).toBeVisible();
  await client.detach();
});

for(const platform of ["ios","android"])test(platform+" physical left edge uses one POS manual surface and one dimmed background",async(t)=>{
  const {page,button}=await device(t,platform==="ios"?375:320,false,platform);
  await button("設定").click();
  await page.getByRole("link",{name:"操作マニュアル",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"操作マニュアル"});await expect(dialog).toBeVisible();
  await expect.poll(()=>dialog.evaluate(el=>el.getAnimations().every(a=>a.playState!=="running"))).toBe(true);
  const c=await page.context().newCDPSession(page);
  await c.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:5,y:182}]});
  await c.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:70,y:182}]});
  await expect(dialog).toHaveAttribute("data-back-live","");
  await expect.poll(()=>dialog.evaluate(el=>el.getBoundingClientRect().x)).toBeGreaterThan(50);
  await expect(page.locator("body > main")).toHaveCount(1);
  await expect(page.locator("[data-back-live]")).toHaveCount(1);
  const color=await dialog.evaluate(el=>getComputedStyle(el,"::backdrop").backgroundColor);
  const dim=Number(color.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/)?.[1]);
  assert.ok(dim>0&&dim<=.14);
  await c.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:Math.round(page.viewportSize().width*.48)+5,y:182}]});
  await c.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await c.detach();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator("body > main")).toHaveCount(1);
  await expect(button("設定")).toHaveAttribute("aria-current","true");
  await expect(page.locator("[data-back-live],[data-back-exit]")).toHaveCount(0);
});

for(const platform of ["ios","android"])test(platform+" retained product editor moves with fixed bottom navigation",async(t)=>{
  const {page,button}=await device(t,platform==="ios"?375:320,false,platform);
  await button("商品").click();await button("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("全画面検証商品");
  await page.getByLabel("価格（円）").fill("200");await button("保存する").click();
  const row=page.getByText("全画面検証商品",{exact:true});await expect(row).toBeVisible();await row.click();
  const title=page.getByRole("heading",{name:"商品を編集"});
  await expect(title).toBeVisible();await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  const parts=[title,page.locator("body > main > .shop-bar"),page.locator("body > nav"),button("保存する")];
  const rects=await Promise.all(parts.map(p=>p.boundingBox()));assert.ok(rects.every(Boolean));
  const x=rects[0].x+Math.max(40,rects[0].width*.3),y=rects[0].y+rects[0].height/2;
  const client=await page.context().newCDPSession(page);
  let base=Date.now()/1000-.8;
  const send=(type,dx,time)=>client.send("Input.dispatchTouchEvent",{type,timestamp:base+time,touchPoints:type==="touchEnd"?[]:[{x:x+dx,y}]});
  const distance=Math.round(page.viewportSize().width*.30);
  await send("touchStart",0,0);await send("touchMove",distance,.55);
  for(let i=0;i<parts.length;i++){
    await expect.poll(async()=>Math.abs((await parts[i].boundingBox()).x-rects[i].x-(i===2?0:distance))).toBeLessThanOrEqual(2);
    const box=await parts[i].boundingBox();assert.ok(Math.abs(box.y-rects[i].y)<=1&&Math.abs(box.width-rects[i].width)<=1);
  }
  await expect(page.locator("[data-back-chrome-render][inert][aria-hidden=true]")).toHaveCount(1);
  await expect(page.locator(".product-list-layout")).toHaveCount(1);
  await send("touchEnd",distance,.56);await expect(title).toBeVisible();await expect(page.locator("[data-back-live]")).toHaveCount(0);
  base=Date.now()/1000-.15;await send("touchStart",0,0);await send("touchMove",30,.06);await send("touchEnd",30,.07);await client.detach();await expect(row).toBeVisible();
  await expect(page.locator("[data-back-chrome-render],[data-back-rear-paper],[data-back-front-paper]")).toHaveCount(0);
});

for(const platform of ["ios","android"]){
 test(platform+" native keyboard search scrolls only actual overflowing results",async t=>{
  const {page}=await device(t,platform==="ios"?375:320,false,platform);
  const {exerciseSearchScroll}=await import("../tests/search-scroll-scenario.mjs");
  await exerciseSearchScroll(page,{nativeKeyboard:true});
 });
}

for(const platform of ["ios","android"]) test(platform+" native tab glass follows real selection without changing navigation",async(t)=>{
  const {page,button}=await device(t,platform==="ios"?375:320,false,platform);
  await button("設定").click();await expect(button("設定")).toHaveAttribute("aria-current","true");
  const mark=page.locator(".tab-marker");await expect(mark).not.toHaveAttribute("data-glass-moving","");
  await page.evaluate(()=>{
    // Native input/commit may take longer under a loaded renderer. Observe
    // real compositor frames through the actual screen commit and settle.
    const w=window;w.tabLensFrames=[];const start=performance.now();let committed;
    function frame(now){const m=document.querySelector(".tab-marker"),lens=m.querySelector(".tab-glass-shape"),b=m.getBoundingClientRect(),screen=document.querySelector("main")?.getAttribute("aria-label");w.tabLensFrames.push({x:b.x,scale:lens.getBoundingClientRect().width/b.width,moving:m.hasAttribute("data-glass-moving"),screen});if(screen==="レジ")committed??=now;if(now<start+15000&&(!committed||now<committed+950))requestAnimationFrame(frame);}
    requestAnimationFrame(frame);
  });
  await button("レジ").tap();
  await expect(button("レジ")).toHaveAttribute("aria-current","true");
  await expect(page.getByRole("main",{name:"レジ",exact:true})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>window.tabLensFrames.some(f=>f.moving&&f.scale>1.1&&f.screen==="レジ")),{timeout:15000}).toBe(true);
  await expect(mark).not.toHaveAttribute("data-glass-moving","");
  const box=await mark.boundingBox(),selected=await button("レジ").boundingBox();assert.ok(Math.abs(box.x+box.width/2-selected.x-selected.width/2)<2);
  await page.emulateMedia({reducedMotion:"reduce"});
  await button("設定").tap();await expect(button("設定")).toHaveAttribute("aria-current","true");
  await expect(mark).not.toHaveAttribute("data-glass-moving","");
  await expect(mark.locator(".tab-glass-shape")).toHaveCSS("visibility","hidden");
});

test("native iOS restored product startup keeps one opaque logo loader through store and catalog preparation",async(t)=>{
 const {page,button}=await device(t,375,true,"ios","existing");
 const store={id:crypto.randomUUID(),name:"起動検証店舗",role:"owner"};
 const handle="session-"+crypto.randomUUID();
 const rows=Array.from({length:50},(_,i)=>({id:"P"+String(i+1).padStart(16,"0"),name:"起動商品"+(i+1),productNumber:i+1,price:100,stock:10,taxRate:0,category:"",createdAt:1,updatedAt:i+1}));
 await page.addInitScript(({store,handle})=>{
   window.secure=JSON.stringify("a".repeat(64));
   localStorage.setItem("pos.remote",store.id);localStorage.setItem("pos.session",handle);
 },{store,handle});
 let gate,release=()=>{};
 await page.route("https://neglegere.com/api/pos",async route=>{
   const {action}=route.request().postDataJSON();
   if(action==="read")await gate;
   const json=action==="account"?{owner:true,stores:[store],members:[],invitations:[]}:
     action==="read"?{role:"owner",version:1,data:{products:rows,categories:[],sales:[],saleItems:[],productImages:[],paymentQrs:[]}}:null;
   if(!json)throw Error("Unexpected action "+action);
   await route.fulfill({json,headers:{"Access-Control-Allow-Origin":origin}});
 });
 await page.reload();
 await expect(page.locator(".shop-select")).toContainText(store.name);
 await button("商品").click();
 await expect(page.getByText("50件の商品",{exact:true})).toBeVisible();
 await nativePause(page);
 await expect.poll(async()=>{const state=await nativeResumeRecord(page);return [state?.role,state?.tab];}).toEqual(["owner",0]);
 await page.addInitScript(store=>{
   const state={frames:0,overlaps:0,uncovered:0,changed:0,skeletonLogo:0,waits:0};
   window.startupTrace=state;
   let old;
   function frame(){
     const overlays=Array.from(document.querySelectorAll(".loading-overlay")).filter(node=>node.getClientRects().length);
     const overlay=overlays[0];
     if(overlay){
       state.frames++;if(old&&old!==overlay)state.changed++;old=overlay;
       if(overlays.length>1)state.overlaps++;
       if(overlay.querySelector(".pos-logo[data-skeleton-image]"))state.skeletonLogo++;
     }else if(old&&!document.querySelector(".product-list-layout"))state.uncovered++;
     if(!old||overlay||!document.querySelector(".product-list-layout"))requestAnimationFrame(frame);
   }
   requestAnimationFrame(frame);
   const original=IDBDatabase.prototype.transaction;
   IDBDatabase.prototype.transaction=function(...args){
     const names=args[0];
     if(this.name==="neglegere-pos-remote-"+store&&args[1]==="readonly"&&Array.isArray(names)&&names.length===3&&["sharedSync","sharedCache","products"].every(n=>names.includes(n))&&!state.waits){
       state.waits++;
       const lock=original.call(this,"products","readwrite"),table=lock.objectStore("products"),until=performance.now()+1100;
       function keep(){if(performance.now()<until){const req=table.get("synthetic-lock");req.onsuccess=keep;}}
       keep();
     }
     return original.apply(this,args);
   };
 },store.id);
 gate=new Promise(resolve=>release=resolve);
 try {
   await page.reload();
   const overlay=page.locator(".loading-overlay[data-startup-loading]");
   await expect(overlay).toContainText("店舗を確認中…");
   await expect(overlay.locator(".pos-logo")).not.toHaveAttribute("data-skeleton-image",/.+/);
   const node=await overlay.elementHandle();
   await page.waitForTimeout(350);release();
   await expect(overlay).toContainText("商品を読み込んでいます…");
   assert.equal(await node.evaluate(el=>el.isConnected&&el===document.querySelector(".loading-overlay[data-startup-loading]")),true);
   await expect(page.getByText("50件の商品",{exact:true})).toBeVisible();
   await expect(overlay).toHaveCount(0);
   await expect(button("商品")).toHaveAttribute("aria-current","true");
   const trace=await page.evaluate(()=>window.startupTrace);
   assert.ok(trace.frames>5);assert.equal(trace.waits,1);
   assert.deepEqual([trace.overlaps,trace.uncovered,trace.changed,trace.skeletonLogo],[0,0,0,0]);
 }finally{release();}
});

for(const platform of ["ios","android"])test(platform+" native media back from camera frame and actual print paper preserves exclusive gestures",async(t)=>{
  const width=platform==="ios"?375:320;
  const {page,button}=await device(t,width,false,platform);
  await button("商品").click();await button("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("メディア戻り合成商品");await page.getByLabel("価格（円）").fill("250");await button("保存する").click();
  await page.evaluate(()=>{
    window.mediaBackStreams=[];
    Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{getUserMedia:async()=>{
      const canvas=document.createElement("canvas");canvas.width=480;canvas.height=360;
      const ctx=canvas.getContext("2d");ctx.fillStyle="white";ctx.fillRect(0,0,480,360);
      const stream=canvas.captureStream(15);window.mediaBackStreams.push(stream);
      const timer=setInterval(()=>{if(!stream.active)clearInterval(timer);else ctx.fillRect(0,0,480,360);},60);
      return stream;
    }}});
  });
  const client=await page.context().newCDPSession(page);
  const scanner=page.locator("body > .scanner.active");
  async function openCamera(){await button("QR・バーコードをスキャン").click();await expect(scanner.locator("video[data-camera-ready]")).toBeVisible({timeout:30000});}
  async function ended(){await expect(scanner).toHaveCount(0);await expect.poll(()=>page.evaluate(()=>window.mediaBackStreams.every(s=>s.getTracks().every(t=>t.readyState==="ended")))).toBe(true);}
  async function pointFor(node,xFraction=.3,yFraction=.5,exact=false){
    if(exact){
      // A prepared image may already be present in the destination DOM
      // while Chromium still paints the outgoing View Transition snapshot.
      // Wait for the real paper, not just its DOM visibility or dimensions.
      await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/,{timeout:15000});
      await node.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
      let point,diagnostic;
      await expect.poll(async()=>{
        const result=await node.evaluate((el,{xFraction,yFraction})=>{
          const r=el.getBoundingClientRect(),x=r.left+r.width*xFraction;
          const top=Math.max(90,r.top+8),bottom=Math.min(innerHeight-130,r.bottom-8);
          const center=Math.max(top,Math.min(bottom,r.top+r.height*yFraction));
          const points=[center];for(let y=top;y<=bottom;y+=12)points.push(y);
          for(const y of points)if(y>=top&&y<=bottom&&[-34,0,34].every(offset=>document.elementFromPoint(x+offset,y)===el))return {point:{x,y}};
          return {point:null,diagnostic:{rect:r.toJSON(),top,bottom,hit:document.elementFromPoint(x,center)?.outerHTML.slice(0,120),transition:document.documentElement.dataset.posDetailSlide??null,inert:!!el.closest("[inert]")}};
        },{xFraction,yFraction});
        point=result.point;diagnostic=result.diagnostic;
        return !!point;
      },{timeout:15000,message:"Wait for the actual visible paper to own the center and both pinch points"}).toBe(true);
      if(!point)throw Error("media point hit "+JSON.stringify(diagnostic));
      return point;
    }
    return node.evaluate((el,{xFraction,yFraction})=>{
      const r=el.getBoundingClientRect(),x=r.left+r.width*xFraction,y=r.top+r.height*yFraction;
      const hit=document.elementFromPoint(x,y);if(!hit||!el.contains(hit))throw Error("media point hit "+hit?.outerHTML.slice(0,120));
      return{x,y};
    },{xFraction,yFraction});
  }
  async function drag(point,dx,dy=0,ms=95){
    const base=Date.now()/1000-ms/1000-.2;
    for(const [type,part] of [["touchStart",0],["touchMove",.3],["touchMove",1],["touchEnd",1]])
      await client.send("Input.dispatchTouchEvent",{type,timestamp:base+ms*part/1000,touchPoints:type==="touchEnd"?[]:[{x:point.x+dx*part,y:point.y+dy*part,id:0}]});
  }
  await button("レジ").click();await openCamera();
  const frame=scanner.locator(".target"),at=await pointFor(frame);
  await drag(at,12);await expect(scanner).toBeVisible();
  await drag(at,10,80);await expect(scanner).toBeVisible();
  const number=scanner.locator("#scan-product-number");await expect(number).toBeEnabled();await number.fill("001");
  const result=page.getByRole("dialog",{name:"スキャン結果"});await expect(result).toContainText("メディア戻り合成商品");
  if(platform==="android")await page.evaluate(()=>window.callbacks.backButton({canGoBack:true}));
  else await result.getByRole("button",{name:"キャンセル",exact:true}).click();
  await expect(result).toHaveCount(0);await expect(scanner).toBeVisible();
  await drag(await pointFor(frame),Math.round(width*.42));await ended();
  await expect(page.getByRole("region",{name:"カート"})).toContainText("カートは空です");
  await openCamera();
  if(platform==="android")await page.evaluate(()=>window.callbacks.backButton({canGoBack:true}));
  else await drag(await pointFor(scanner.locator(".scanCamera"),.18,.18),Math.round(width*.48));
  await ended();
  await button("バーコード").click();await button("印刷する商品を選ぶ").click();
  await page.getByLabel("メディア戻り合成商品の枚数").fill("2");await button("決定").click();
  await page.getByRole("button",{name:/プレビューを作成/}).click();
  const preview=page.locator("#preview"),paper=preview.getByRole("region",{name:"用紙プレビュー"}),image=paper.locator("img");
  await expect(preview).toBeVisible();await expect.poll(()=>image.evaluate(el=>el.complete&&el.naturalWidth>0)).toBe(true);
  await expect(image).toHaveCSS("pointer-events","none");
  await paper.scrollIntoViewIfNeeded();
  const p=await pointFor(paper,.35,.45,true);
  // Two fingers still belong to the paper; neither touch may start Back.
  await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:p.x-18,y:p.y,id:0},{x:p.x+18,y:p.y,id:1}]});
  await client.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:p.x-34,y:p.y,id:0},{x:p.x+34,y:p.y,id:1}]});
  await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await expect(paper).toHaveAttribute("data-zoomed","");await expect(preview).toBeVisible();
  const before=await image.evaluate(el=>el.style.transform);
  await drag(await pointFor(paper,.35,.45,true),55);await expect(preview).toBeVisible();
  await expect.poll(()=>image.evaluate(el=>el.style.transform)).not.toBe(before);
  await button("元に戻す").click();await expect(paper).not.toHaveAttribute("data-zoomed",/.*/);
  await paper.scrollIntoViewIfNeeded();await drag(await pointFor(paper,.3,.45,true),Math.round(width*.42));
  await expect(preview).toHaveCount(0);await expect(page.locator(".print-picker-entry")).toContainText("1商品を選択中・2枚");
  await client.detach();
});

for(const platform of ["ios","android"])test(platform+" native cancelled photo decode never acknowledges an old result",async t=>{
  const {page,button}=await device(t,platform==="ios"?375:320,false,platform);
  await page.evaluate(()=>{
    window.photoCancelNotes=[];
    window.photoCancelStreams=[];
    Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{getUserMedia:async()=>{
      const c=document.createElement("canvas");c.width=480;c.height=360;
      const ctx=c.getContext("2d");ctx.fillStyle="white";ctx.fillRect(0,0,480,360);
      const stream=c.captureStream(15);window.photoCancelStreams.push(stream);
      const timer=setInterval(()=>{if(stream.active)ctx.fillRect(0,0,480,360);else clearInterval(timer);},60);
      return stream;
    }}});
    const start=OscillatorNode.prototype.start;
    OscillatorNode.prototype.start=function(when){
      window.photoCancelNotes.push(this.frequency.value);start.call(this,when);
    };
    // Hold only a successful response from the real native bundled QR
    // decoder. Live camera frames have a transfer list, unlike a photo.
    const OriginalWorker=window.Worker;
    window.Worker=new Proxy(OriginalWorker,{
      construct(target,args){
        const worker=Reflect.construct(target,args);
        if(String(args[0])!=="/reader.js")return worker;
        let onmessage=null,photo=false;
        const post=worker.postMessage.bind(worker);
        worker.postMessage=(...params)=>{photo=params.length===1;Reflect.apply(post,worker,params);};
        Object.defineProperty(worker,"onmessage",{get:()=>onmessage,set:fn=>{onmessage=fn;}});
        worker.addEventListener("message",event=>{
          if(!photo||document.body.dataset.holdPhoto!=="yes"||!event.data.single){onmessage?.(event);return;}
          delete document.body.dataset.holdPhoto;document.body.dataset.heldPhotoCode=event.data.single;
          const observer=new MutationObserver(()=>{
            if(!document.querySelector(".scanSheet[data-sheet-closing]"))return;
            observer.disconnect();document.body.dataset.photoReleasedDuringDismiss="yes";onmessage?.(event);
          });
          observer.observe(document.body,{subtree:true,attributes:true,attributeFilter:["data-sheet-closing"]});
        });
        return worker;
      }
    });
  });
  await button("商品").click();await button("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("取消の写真商品");await page.getByLabel("価格（円）").fill("100");
  const src=await page.getByAltText("商品QR").getAttribute("src");
  const file={name:"registered.png",mimeType:"image/png",buffer:Buffer.from(src.split(",")[1],"base64")};
  await button("保存する").click();await button("レジ").click();await button("QR・バーコードをスキャン").click();
  const camera=page.locator("body > .scanner.active"),photo=camera.locator("input[type=file]"),result=camera.getByRole("dialog",{name:"スキャン結果"});
  const notes=()=>page.evaluate(()=>window.photoCancelNotes);
  const scanFeedback=()=>page.evaluate(()=>window.feedbackEvents.filter(kind=>kind==="scan"||kind==="error"));
  await expect(camera.locator("video")).toHaveAttribute("data-camera-ready","",{timeout:30000});
  await page.evaluate(()=>{document.body.dataset.holdPhoto="yes";});
  await photo.setInputFiles(file);await expect(result.getByText("写真を確認中…")).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.body.dataset.heldPhotoCode),{timeout:15000}).toMatch(/^P/);
  assert.deepEqual(await notes(),[]);assert.deepEqual(await scanFeedback(),[]);
  if(platform==="android")await page.evaluate(()=>window.callbacks.backButton({canGoBack:true}));
  else await result.getByRole("button",{name:"閉じる",exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>document.body.dataset.photoReleasedDuringDismiss)).toEqual("yes");
  await expect(result).toHaveCount(0);await expect(camera).toBeVisible();
  await expect(camera.locator("video")).toHaveAttribute("data-camera-ready","");
  assert.deepEqual(await notes(),[]);assert.deepEqual(await scanFeedback(),[]);
  await expect(button("カートを見る")).toHaveCount(0);
  await photo.setInputFiles(file);await expect(result).toContainText("取消の写真商品",{timeout:15000});
  await expect.poll(notes).toEqual([2800]);await expect.poll(scanFeedback).toEqual(["scan"]);
  await result.getByRole("button",{name:"カートに入れる",exact:true}).click();
  await expect(button("カートを見る")).toBeVisible();await button("カートを見る").click();
  await expect(camera).toHaveCount(0);await expect.poll(()=>page.evaluate(()=>window.photoCancelStreams.every(s=>s.getTracks().every(track=>track.readyState==="ended")))).toBe(true);
  await expect(page.getByRole("region",{name:"カート"})).toContainText("取消の写真商品");
});
