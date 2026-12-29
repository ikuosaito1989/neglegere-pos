import {isNavigationInterruption,pageLifecycleEnded} from "../lib/page-lifecycle";
import {useUnsavedGuard} from "./unsaved-guard";
import { receiptContentHash, type ReceiptRecord } from "../lib/receipt-model";
import {permission} from "../lib/insights"
import { assertNoCartDrafts, withCartWriteLock } from "../lib/cart-drafts";
import { confirmAction } from "./confirmation-dialog";
import { Paginated } from "./paginated";
import { withLoading } from "../lib/loading";
import { invitationMessage } from "../lib/invite";
import { useEffect, useId, useRef, useState } from "react";
import { RoleGuide } from "./role-guide";
import QR from "qrcode";
import { Button } from "./button";
import { BackHeading } from "./back-heading";
import { fromPhoto } from "./scan-tools";
import {
  api,
  labels,
  refresh,
  remoteId,
  selectShared,
  sharedDisconnected,
  useShared,
  type SharedShop,
  type Account,
} from "../lib/shared";
import { notify, fail, usePOS, download } from "../lib/store";
import {
  currentShopId,
  shops,
  sourceKey,
  archiveKey,
  sharedDestination,
  clearSharedSelection,
  localShopSelectionStamp,
} from "../lib/shops";
import { signatureBytes } from "../lib/refund-signature";
import { backup } from "../lib/backup";
import { openShopDatabase,type Sale,type Item } from "../lib/db";
type Preview = { stores: SharedShop[]; expires: number; name?: string };
type Roles = Record<string, string>;
const inviteCode = (s: string) =>
  s.trim().split("#invite=").pop()!.toUpperCase();
const pending = "pos.approval";
const challenge = async (v: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
export function useSharing(tab: number | undefined) {
  const [external, set] = useState("");
  useEffect(() => {
    if (tab === undefined) return;
    if (location.hash.startsWith("#invite=")) {
      queueMicrotask(() => set(inviteCode(location.hash)));
      return;
    }
    if (
      location.hash === "#login-complete" ||
      location.hash === "#login-expired"
    ) {
      const expired = location.hash === "#login-expired";
      history.replaceState(
        history.state,
        "",
        location.pathname + location.search,
      );
      if (expired) {
        localStorage.removeItem(pending);
        notify("ログインの有効期限が切れました。もう一度お試しください");
      } else if (
        !localStorage.getItem(pending) &&
        !localStorage.getItem("pos.session")
      ) {
        notify("ホーム画面から「ぽす」を開くとログインが完了します");
      }
    }
    let running = false, again = false, disposed = false;
    let observedToken=localStorage.getItem("pos.session");
    function forgetDisplayedSession(){
      observedToken=localStorage.getItem("pos.session");
      usePOS.setState({ cart: [], discount: "", discountMode:"yen", notes:undefined, id: "" });
      useShared.setState({ account: null, active: null, offline: false });
    }
    async function resume() {
      if (disposed||document.hidden||pageLifecycleEnded()) return;
      // A frozen/BFCache document may not have delivered another tab's
      // storage event. Never retain an old account's visible store on resume.
      if(observedToken!==localStorage.getItem("pos.session"))forgetDisplayedSession();
      if(running){again=true;return;}
      running = true;
      try {
        const v = localStorage.getItem(pending);
        if (v) {
          if (Date.now() > Number(localStorage.getItem("pos.until"))) {
            localStorage.removeItem(pending);
            notify("承認期限が切れました");
          } else if ((await api<{ token?: string }>("exchange", v)).token) {
            localStorage.removeItem(pending);
            localStorage.removeItem("pos.pick");
            if(observedToken!==localStorage.getItem("pos.session"))forgetDisplayedSession();
            notify("ログインしました");
          }
        }
        await refresh();
        observedToken=localStorage.getItem("pos.session");
      } catch (e) {
        if (!disposed && navigator.onLine && !document.hidden && !isNavigationInterruption(e)) fail(e);
      } finally {
        running = false;
        // pageshow may arrive before Safari has rejected the suspended
        // request. Do not lose the resume; reconcile immediately afterwards.
        if(again){again=false;void resume();}
      }
    }
    void resume();
    const timer = setInterval(() => {
      if (localStorage.getItem(pending) || (remoteId && (useShared.getState().offline || useShared.getState().pendingCount))) void resume();
    }, 5000);
    function offline() {
      if(!document.hidden&&!pageLifecycleEnded())sharedDisconnected();
    }
    function pageShow(event:PageTransitionEvent){if(event.persisted)void resume();}
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow",pageShow);
    function sessionChanged(e: StorageEvent) {
      if (e.key === archiveKey(currentShopId)) {
        useShared.setState({ archived: sharedDestination(currentShopId) });
        void resume();
      }
      if (e.key === "pos.session") {
        forgetDisplayedSession();
        void resume();
      }
    }
    window.addEventListener("storage", sessionChanged);
    window.addEventListener("online", resume);
    window.addEventListener("offline", offline);
    return () => {
      disposed=true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow",pageShow);
      window.removeEventListener("storage", sessionChanged);
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", offline);
    };
  }, [tab]);
  return external;
}
function Countdown({ expires }: { expires: number }) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => set(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const seconds = Math.ceil((expires - now) / 1000);
  return (
    <small>
      {seconds > 0
        ? "残り " + Math.floor(seconds / 60) + "分 " + (seconds % 60) + "秒"
        : "期限切れです。再発行を依頼してください"}
    </small>
  );
}
function Stores({ stores }: { stores: SharedShop[] }) {
  return (
    <>
      {stores.map((s) => (
        <p key={s.id}>
          {s.name} ・ {labels[s.role]}
        </p>
      ))}
    </>
  );
}
function Copy({ text }: { text: string }) {
  const [copied, set] = useState(false);
  return (
    <Button
      variant="outline"
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => set(true),
          () => notify("長押ししてコピーしてください"),
        )
      }
    >
      {copied ? "コピーしました" : "コピー"}
    </Button>
  );
}
export function ExternalInvite({ code }: { code: string }) {
  const [data, set] = useState<Preview>();
  const [error, message] = useState("");
  useEffect(() => {
    api<Preview>("preview", { code }).then(set, (e) => message(e.message));
  }, [code]);
  return (
    <section>
      <h1>スマホレジ「ぽす」への招待</h1>
      {error}
      {data && (
        <>
          <Stores stores={data.stores} />
          <Countdown expires={data.expires} />
          <h2>{code}</h2>
          <Copy text={code} />
          <p>
            ホーム画面から「ぽす」を起動し、設定の「店舗に参加する」でコードを入力してください。
          </p>
          <p>
            未インストールの場合は下のリンクを開き、ブラウザの共有メニューから「ホーム画面に追加」を選んでください。
          </p>
          <Button
            onClick={() => {
              history.replaceState(null, "", "/");
              location.reload();
            }}
          >
            「ぽす」を開く
          </Button>
        </>
      )}
    </section>
  );
}
function Join({onBack}: {onBack?: () => void}) {
  const [code, set] = useState(""),
    [name, rename] = useState(""),
    [data, show] = useState<Preview>();
  const accepted=useRef(false);
  useUnsavedGuard(()=>!accepted.current&&(code!==""||name!=="")?JSON.stringify([code,name]):undefined);
  async function preview(s: string) {
    accepted.current=false;
    set(s);
    show(await api<Preview>("preview", { code: s }));
  }
  return (
    <section>
      {onBack ? <BackHeading title="店舗に参加する" onBack={onBack} /> : <h2>店舗に参加する</h2>}
      {data ? (
        <>
          <Stores stores={data.stores} />
          <Countdown expires={data.expires} />
          {data.name ? (
            <p>{data.name} として参加</p>
          ) : (
            <label>
              店舗内で他のスタッフと異なる表示名
              <input
                placeholder="表示名"
                maxLength={40}
                value={name}
                onChange={(e) => rename(e.target.value)}
              />
            </label>
          )}
          <Button
            disabled={!data.name && !name.trim()}
            onClick={() =>
              api("join", { code, name: data.name ? undefined : name })
                .then(() => {
                  accepted.current=true;
                  show(undefined);
                  set("");rename("");
                  notify("店舗に参加しました");
                  if (
                    data.stores.length === 1 &&
                    !usePOS.getState().cart.length
                  ) {
                    selectShared(data.stores[0].id);
                    return;
                  }
                  return refresh();
                })
                .catch(fail)
            }
          >
            参加する
          </Button>
          <Button variant="ghost" onClick={() => show(undefined)}>
            戻る
          </Button>
        </>
      ) : (
        <>
          <input
            placeholder="招待コード（英数字8桁）"
            value={code}
            onChange={(e) => {accepted.current=false;set(inviteCode(e.target.value));}}
          />
          <Button
            disabled={!/^[A-Z0-9]{8}$/.test(code)}
            onClick={() => preview(code).catch(fail)}
          >
            招待を確認
          </Button>
          <Button asChild variant="outline">
            <label>
              QRコードを撮影
              <input
                type="file"
                hidden
                accept="image/*"
                capture="environment"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f)
                    fromPhoto(f)
                      .then((s) => {
                        if (!s) throw Error("QRを読み取れませんでした");
                        return preview(inviteCode(s));
                      })
                      .catch(fail);
                  e.target.value = "";
                }}
              />
            </label>
          </Button>
        </>
      )}
    </section>
  );
}
function RolePicker({
  stores,
  roles,
  set,
}: {
  stores: SharedShop[];
  roles: Roles;
  set: (v: Roles) => void;
}) {
  const id = useId();
  return (
    <>
      {stores.map((s, index) => (
        <div className="role-picker-field" key={s.id}>
          <label htmlFor={id + "-" + index}>{s.name}</label>
          <div className="role-picker-heading"><span>権限</span><RoleGuide /></div>
          <select
            id={id + "-" + index}
            value={roles[s.id] || ""}
            onChange={(e) => {
              const next = { ...roles };
              if (e.target.value) next[s.id] = e.target.value;
              else delete next[s.id];
              set(next);
            }}
          >
            <option value="">対象外</option>
            <option value="staff">スタッフ</option>
            <option value="cashier">レジのみ</option>
          </select>
        </div>
      ))}
    </>
  );
}
function Management({ account, store, onBack }: { account: Account; store: SharedShop; onBack?: () => void }) {
  const stores = [store];
  const members = account.members.filter((member) => member.store === store.id);
  const invitations = account.invitations
    .map((invitation) => ({ ...invitation, roles: JSON.parse(invitation.targets) as Roles }))
    .filter((invitation) => invitation.roles[store.id]);
  const [roles, set] = useState<Roles>({}),
    [person, edit] = useState(""),
    [assign, change] = useState<Roles>({});
  const [issued, show] = useState<{
      code: string;
      expires: number;
      qr: string;
      message: string;
      stores: SharedShop[];
    }>(),
    [mode, switchMode] = useState("QR");
  const initialRole=useRef("");
  const memberGuard=useUnsavedGuard(()=>person&&String(assign[store.id]??"")!==initialRole.current?JSON.stringify([person,assign]):undefined);
  const inviteGuard=useUnsavedGuard(()=>Object.keys(roles).length&&!issued?JSON.stringify(roles):undefined);
  const targetsFor = (r: Roles) =>
    stores
      .filter((s) => r[s.id])
      .map((s) => ({ ...s, role: r[s.id] as SharedShop["role"] }));
  async function issue(targets: Roles, previous?: string) {
    const result = await api<{ code: string; expires: number }>("invite", {
      targets,
      previous,
    });
    const stores = targetsFor(targets);
    show({
      ...result,
      message: invitationMessage(stores.map((s) => s.name), result.code),
      qr: await QR.toDataURL(result.code, { width: 360 }),
      stores,
    });
    set({});
    await refresh();
  }
  async function save() {
    const role = assign[store.id] || null;
    if (!role && !await confirmAction(`このスタッフを「${store.name}」から退出させますか？`))
      return;
    await api("access", { staff: person, role }, store.id);
    edit("");
    await refresh();
    notify("権限を保存しました");
  }
  function confirmLegacyInvite(roles: Roles, reissue = false) {
    if (Object.keys(roles).length <= 1) return true;
    return confirmAction(
      "この招待コードは複数の店舗を対象にしています。取り消すと、このコードはすべての対象店舗で使えなくなります。" +
        (reissue ? `新しいコードの対象は「${store.name}」のみです。` : "") +
        "続けますか？",
    );
  }
  const text = mode === "コード" ? issued?.code : issued?.message;
  return (
    <section>
      {onBack ? <BackHeading title="スタッフ・招待" protect={person?memberGuard:inviteGuard} onBack={() => person ? edit("") : issued ? show(undefined) : onBack()} /> : <h2>スタッフ・招待</h2>}
      {issued && text ? (
        <>
          <Stores stores={issued.stores} />
          <Countdown expires={issued.expires} />
          <div className="flex gap-2">
            {["QR", "コード", "招待文"].map((m) => (
              <Button
                key={m}
                variant={m === mode ? "default" : "outline"}
                onClick={() => switchMode(m)}
              >
                {m}
              </Button>
            ))}
          </div>
          {mode === "QR" ? (
            <img className="mx-auto w-52" alt="招待QRコード" src={issued.qr} />
          ) : (
            <strong className="whitespace-pre-wrap break-all">{text}</strong>
          )}
          <Copy key={text} text={text} />
          <Button
            onClick={() =>
              navigator.share
                ? navigator.share({ text: issued.message }).catch(fail)
                : notify("コピーをご利用ください")
            }
          >
            共有
          </Button>
          <Button variant="outline" onClick={() => show(undefined)}>
            完了
          </Button>
        </>
      ) : person ? (
        <>
          <strong>{members.find((m) => m.staff === person)?.name}</strong>
          <RolePicker roles={assign} set={change} stores={stores} />
          {members.some(m=>m.staff===person&&m.role==="staff") && assign[store.id]==="staff" && <Button variant="outline" onClick={async()=>{
            const code=prompt("本人の店舗分析画面にある16桁のコードを入力してください。空欄で許可を解除します。")?.trim().toLowerCase();
            if(code===undefined)return;
            if(code&&!/^[0-9a-f]{16}$/.test(code))return notify("コードを確認してください");
            if(store.id!==remoteId||!await confirmAction(store.name+" の店舗分析を"+(code?"10分間許可":"解除")+"しますか？"))return;
            try{const r=await permission(crypto.randomUUID(),{insight:"permit",staff:person,code:code||null});if(!r.updated)throw Error();notify(code?"許可を登録しました":"許可を解除しました")}catch{notify("管理者のログインと接続を確認してください")}
          }}>店舗分析の許可・解除</Button>}
          <Button onClick={() => withLoading("権限を保存中…", save).catch(fail)}>権限を保存</Button>
          {!onBack && <Button variant="ghost" onClick={() => memberGuard(()=>edit(""))}>
            戻る
          </Button>}
        </>
      ) : (
        <>
          <Paginated items={members} label="店舗メンバー" render={(page) => page.map((member) => (
            <Button
              key={member.staff}
              variant="outline"
              onClick={() => {
                edit(member.staff);initialRole.current=member.role;change({ [store.id]: member.role });
              }}
            >
              {member.name} ・ {labels[member.role]}　権限を編集
            </Button>
          ))} />
          <details>
            <summary>招待を発行</summary>
            <RolePicker stores={stores} roles={roles} set={set} />
            <Button
              disabled={!Object.keys(roles).length}
              onClick={() => withLoading("招待を発行中…", () => issue(roles)).catch(fail)}
            >
              発行する（30分・1回限り）
            </Button>
          </details>
          <details>
            <summary>招待履歴</summary>
            <Paginated items={invitations} label="招待履歴" render={(page) => page.map((i) => {
              const r = i.roles;
              return (
                <div key={i.id} className="grid gap-2 py-2">
                  <Stores stores={targetsFor(r)} />
                  {i.consumed ? (
                    "使用済み"
                  ) : i.revoked ? (
                    "取消済み"
                  ) : (
                    <>
                      <Countdown expires={i.expires} />
                      <Button
                        variant="outline"
                        onClick={async () => {
                          if (await confirmLegacyInvite(r))
                            void api("revoke", i.id).then(refresh).catch(fail);
                        }}
                      >
                        招待を取消
                      </Button>
                      <Button onClick={async () => {
                        if (await confirmLegacyInvite(r, true))
                          void withLoading("招待を発行中…", () =>
                            issue({ [store.id]: r[store.id] }, i.id),
                          ).catch(fail);
                      }}>
                        再発行
                      </Button>
                    </>
                  )}
                </div>
              );
            })} />
          </details>
        </>
      )}
    </section>
  );
}
export function Sharing({ panel = "all", onBack }: { panel?: "all" | "account" | "staff" | "join"; onBack?: () => void } = {}) {
  const { account: a, active, archived } = useShared();
  const [busy, setBusy] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  async function login() {
    const standalone =
      matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone;
    const authWindow = standalone ? window.open("about:blank", "_blank") : null;
    if (authWindow) authWindow.opener = null;
    setSigningIn(true);
    try {
      const v =
        crypto.randomUUID().replaceAll("-", "") +
        crypto.randomUUID().replaceAll("-", "");
      const c = await challenge(v);
      await api("begin", c);
      localStorage.setItem("pos.until", String(Date.now() + 300000));
      localStorage.setItem(pending, v);
      const authDocument =
        authWindow && !authWindow.closed ? authWindow.document : document;
      const form = authDocument.createElement("form");
      form.method = "POST";
      form.action = "https://neglegere.com/api/pos/approve";
      const field = authDocument.createElement("input");
      field.type = "hidden";
      field.name = "challenge";
      field.value = c;
      form.append(field);
      authDocument.body.append(form);
      form.submit();
    } catch (error) {
      authWindow?.close();
      fail(error);
    } finally {
      setSigningIn(false);
    }
  }
  async function share() {
    if (usePOS.getState().cart.length) throw Error("カートを空にしてください");
    if (sharedDestination(currentShopId)) throw Error("この店舗は共有済みです");
    const { db } = await import("../lib/db");
    await assertNoCartDrafts(db);
    if (await db.cashSessions.count() && !(await api<Account>("account")).cashClosing)
      throw Error("共有店舗のレジ締め機能を更新してから共有してください");
    const localStore = shops().find((s) => s.id === currentShopId)!;
    const name=localStore.name;
    if(localStore.profile&&!(await api<Account>("account")).storeProfiles)throw Error("店舗情報の共有に対応するまで端末内に保存します。");
    const transferToken = localStorage.getItem("pos.session");
    const transferStamp = localShopSelectionStamp();
    if(!transferToken) throw Error("管理者でログインしてください");
    const localSignatures = await db.refundSignatures.toArray();
    if(localSignatures.length && !navigator.locks) throw Error("署名付き店舗の共有移行には新しいブラウザが必要です。店舗は端末内に残ります。");
    if(localSignatures.length && !(await api<Account>("account")).refundSignatures) throw Error("受領サインの共有移行に対応していません。店舗は端末内に残ります。");
    if(localSignatures.length>256 || localSignatures.reduce((n,s)=>n+signatureBytes(s.signature).length,0)>4*1024*1024) throw Error("署名の共有移行上限（256件・4MB）を超えています。店舗は端末内に残ります。");
    if (
      !await confirmAction(
        `「${name}」を共有店舗に切り替えますか？\n\n商品・在庫・写真・売上・決済QRはそのまま引き継ぎます。データは消えません。\n\n通信切断時は最後に取得した商品で会計を一時継続でき、復旧時に同期します。商品編集や管理にはインターネット接続が必要です。`,
      )
    )
      return;
    if(localSignatures.length && !await confirmAction("受領サイン "+localSignatures.length+"件も共有店舗へ移行しますか？\n署名は共有店舗の管理者のみ閲覧できます。キャンセルした場合、店舗と署名は端末内に残ります。")) return;
    await withCartWriteLock(db.name,async()=>{
    await assertNoCartDrafts(db);
    const snapshot = JSON.parse(await backup());
    const hasNotes=(snapshot.sales as Sale[]).some(s=>s.memo||s.discountReason);
    const hasDiscounts=(snapshot.sales as Sale[]).some(s=>s.cartDiscount)||(snapshot.saleItems as Item[]).some(i=>i.lineDiscount);
    const hasAdHoc=(snapshot.saleItems as Item[]).some(i=>i.adHoc);
    if(hasNotes||hasDiscounts||hasAdHoc){
      const capabilities=await api<Account>("account");
      if(hasNotes&&!capabilities.checkoutNotes||hasDiscounts&&!capabilities.checkoutDiscounts||hasAdHoc&&!capabilities.adHocCheckout)
        throw Error("新しい会計履歴の共有に対応するまで端末内に保存します");
    }
    const {refundSignatures, receiptRecords, ...data} = snapshot;
    const receipts=(receiptRecords??[]) as ReceiptRecord[];
    if(receipts.length>2000)throw Error("領収書発行履歴の共有移行上限を超えています");
    if(receipts.length&&(!navigator.locks||!(await api<Account>("account")).receipts))throw Error("領収書発行履歴の共有移行に対応していません。店舗は端末内に残ります");
    const issuedReceipts=await Promise.all(receipts.map(async r=>({saleId:r.saleId,firstIssueId:r.firstIssueId,issuedAt:r.issuedAt,contentHash:await receiptContentHash(r.saleId,r.fields)})));
    if(JSON.stringify(refundSignatures) !== JSON.stringify(localSignatures) || localStorage.getItem("pos.session") !== transferToken || localShopSelectionStamp() !== transferStamp) throw Error("署名またはログイン状態が変更されました。確認し直してください。");
    const key = sourceKey(currentShopId);
    const source = localStorage.getItem(key) || crypto.randomUUID();
    localStorage.setItem(key, source);
    const { id } = await api<{ id: string }>("share", {
      source,
      name,
      data: {...data,version:5},
      ...(localStore.profile?{storeProfile:localStore.profile}:{}),
      ...(refundSignatures.length ? {refundSignatures,refundSignaturesConfirmed:true} : {}),
      ...(issuedReceipts.length?{issuedReceipts}:{}),
    },undefined,20000,undefined,transferToken);
    if(localShopSelectionStamp() !== transferStamp||JSON.stringify(shops().find(s=>s.id===currentShopId))!==JSON.stringify(localStore)) throw Error("店舗の選択状態または情報が変更されました。元の店舗で共有状況を確認してください。");
    await assertNoCartDrafts(db);
    if(JSON.stringify(await db.receiptRecords.toArray())!==JSON.stringify(receipts))throw Error("領収書発行履歴が変更されました。元の店舗で共有状況を確認してください");
    if(JSON.stringify(await db.refundSignatures.toArray()) !== JSON.stringify(localSignatures)) throw Error("受領サインが変更されました。店舗は端末内に残ります。元の店舗で共有状況を確認してください。");
    localStorage.setItem(archiveKey(currentShopId), id);
    useShared.setState({ archived: id });
    await selectShared(id);
    });
  }
  async function downloadArchive() {
    const token = localStorage.getItem("pos.session");
    const account = await api<Account>("account");
    if (
      !token ||
      !archived ||
      !account.stores.some((s) => s.id === archived && s.role === "owner")
    )
      throw Error("共有した管理者でログインしてください");
    const database = openShopDatabase(currentShopId);
    try {
      const json = await backup(database);
      if (localStorage.getItem("pos.session") !== token) return;
      download(
        new Blob([json], { type: "application/json" }),
        "POS-共有前の店舗.json",
      );
    } finally {
      database.close();
    }
  }
  return (
    <>
      {(panel === "all" || panel === "account") && <section>
        {onBack ? <BackHeading title="アカウント管理" onBack={onBack} disabled={busy || signingIn} /> : <h2>アカウント管理</h2>}
        {archived &&
          a?.stores.some((s) => s.id === archived && s.role === "owner") && (
            <details>
              <summary>共有前のデータ</summary>
              <p>共有に切り替えた時点の店舗データ（受領サイン画像を含む）を保存できます。ファイルの取り扱いにご注意ください。</p>
              <Button
                variant="outline"
                onClick={() => void withLoading("バックアップを作成中…", downloadArchive).catch(fail)}
              >
                共有前のバックアップを保存
              </Button>
            </details>
          )}
        <small>
          共有店舗は通信切断時に会計のみ一時継続できます。端末内の店舗は登録不要です。
        </small>
        {a ? (
          <>
            <strong>{a.owner ? "管理者" : a.name}</strong>
            {a.owner && !remoteId && !archived && (
              <Button
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void withLoading("共有店舗に切り替え中…", share)
                    .catch(fail)
                    .finally(() => setBusy(false));
                }}
              >
                {busy ? "切り替え中…" : "共有店舗に切り替える"}
              </Button>
            )}
            {!a.owner &&
              a.stores.map((s) => (
                <Button
                  key={s.id}
                  variant="outline"
                  onClick={async () => {
                    const database = openShopDatabase(s.id, "remote");
                    try {
                      await assertNoCartDrafts(database);
                      if (await confirmAction(s.name + " から退出しますか？")) {
                        await withCartWriteLock(database.name, async () => {
                          await assertNoCartDrafts(database);
                          await api("leave", undefined, s.id);
                          if (remoteId === s.id) await selectShared(undefined, true);
                          else await refresh();
                        });
                      }
                    } catch (error) { fail(error); }
                    finally { database.close(); }
                  }}
                >
                  {s.name} から退出
                </Button>
              ))}
            <Button
              variant="ghost"
              onClick={async () => {
                if (usePOS.getState().cart.length)
                  return notify("カートを空にしてください");
                const { db } = await import("../lib/db");
                try {
                  if (remoteId) await assertNoCartDrafts(db);
                  if (await confirmAction("ログアウトしますか？スタッフの再参加には再招待が必要です。")) {
                    await withCartWriteLock(db.name, async () => {
                      if (remoteId) await assertNoCartDrafts(db);
                      await api("logout");
                      localStorage.removeItem("pos.session");
                      clearSharedSelection();
                      location.reload();
                    });
                  }
                } catch (error) { fail(error); }
              }}
            >
              ログアウト
            </Button>
            {a.owner && (
              <details>
                <summary>アカウントの退会</summary>
                <p>Neglegere共通アカウントの退会です。ぽす以外のサービスでもログインできなくなります。店舗データの一括削除ではありません。会計・保留・同期を完了し、必要なデータを保存してから手続きしてください。</p>
                <Button asChild variant="outline">
                  <a href="https://neglegere.com/me/settings" target="_blank" rel="noopener noreferrer">退会手続きへ</a>
                </Button>
              </details>
            )}
          </>
        ) : (
          <>
            <Button
              variant="outline"
              disabled={signingIn}
              onClick={() => void login()}
            >
              {signingIn ? "認証画面を準備中…" : "Googleで管理者ログイン"}
            </Button>
          </>
        )}
      </section>}
      {(panel === "all" || panel === "staff" || panel === "join") && (a?.owner ? (
        (panel !== "join" && active?.role === "owner") && <Management key={active.id} account={a} store={active} onBack={onBack} />
      ) : panel !== "staff" && <Join onBack={onBack} />)}
    </>
  );
}
