import {useFormGuard} from "./unsaved-guard";
import { RequiredMark, RequiredLegend } from "./required-field";
import { formatProductNumber } from "../lib/product-number";
import { ProductPriceFields, ProductMemoField } from "./product-details-fields";
import { parseProductCost } from "../lib/product-details";
import {prepareNavigation} from "../lib/navigation-preparation";
import { ProductSwipeRows } from "./product-swipe-rows";
import { confirmAction } from "./confirmation-dialog";
import { Paginated } from "./paginated";
import { rateOnePeriod } from "../lib/tax-rate";
import { useRateOneActive } from "./use-rate-one-active";
import { startLoading,withLoading,yieldToBrowser,useLoading } from "../lib/loading";
import { remoteId, useShared, canExportSharedProducts } from "../lib/shared";
import { BackHeading } from "./back-heading";
import { ClearableInput } from "./clearable-input";
import { getPageScrollPosition, scrollToPagePosition, scrollToPageTop, discardDetailScroll } from "../lib/scroll";
import { emojiPhoto, resizePhoto } from "../lib/photo";
import { draftImageBlob, type BackgroundEditorSession } from "../lib/background-editor";
import { ProductBackgroundEditor } from "./product-background-editor";
import { ProductImagePicker } from "./product-image-picker";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Package, Plus, Copy, Trash2, ChevronRight, ExternalLink, Search, ImagePlus, X } from "lucide-react";
import QR from "qrcode";
import {
  blank,
  db,
  productNameKey,
  remove,
  save,
  type Product,
} from "../lib/db";
import { localShopSelectionStamp } from "../lib/shops";
import { notify, fail, productPrice } from "../lib/store";
import {pendingProductSaves,confirmPendingProductSave,discardUncertainProductInput,ProductSaveUncertain} from "../lib/pending-product-save";
import {recoverOperation} from "../lib/operation-recovery";
import { importRows, productRows, exportRows, exportSharedProductCsv, previewImport, maxSharedCsvBytes } from "../lib/csv";
import { Button } from "./button";
import { Scanner } from "./scanner";
import {createProductSearch} from "../lib/product-search";
import {useProductSearchQuery} from "./product-search-query";
import {useProductReadings,readingAliases} from "./product-reading-context";
import {SearchFilterButton,SearchFocusHeader,useSearchFocus} from "./search-focus";
import {matchesStock,ProductStockFilterSheet,type ProductFilters,type StockFilter} from "./product-stock-filter";
import { sortProducts, type ProductSort } from "../lib/product-sort";
import { findProductName, isRegistrationBarcode, registrationBarcodeNotice, registrationMasterKey, type ScannedCode } from "../lib/product-code";
import { productMasterLabels, productMasterShortLabels, productMasterLink, productMasterOriginalLinks, type ProductMasterSource } from "../lib/jan-product-master";
import { currentRegistrationHandoff, registeredScanCode, type ProductRegistrationHandoff } from "../lib/product-registration";
export function Thumb({ id }: { id: string }) {
  const img = useLiveQuery(() => db.productImages.get(id), [id]);
  return img ? (
    <img alt="" className="thumb" src={img.src} />
  ) : (
    <Package className="thumb p-4" />
  );
}
export function List({
  products,
  select,
  category,
  hideSearch = false,
  sort,
  onFiltersChange,
  categories = [],
  stock = "all",
  onDelete,
  scrollToTop = false,
  query: controlledQuery,
  onQueryChange,
  page,
  onPageChange,
}: {
  products: Product[];
  select: (p: Product) => void;
  category?: string;
  hideSearch?: boolean;
  sort?: ProductSort;
  onFiltersChange?: (filters:ProductFilters)=>void;
  categories?:string[];
  stock?:StockFilter;
  onDelete?: (product: Product) => void;
  scrollToTop?: boolean;
  query?: string;
  onQueryChange?: (query: string) => void;
  page?: number;
  onPageChange?: (page: number) => void;
}) {
  const [internalQuery, setInternalQuery] = useState("");
  const query = controlledQuery ?? internalQuery;
  const set = onQueryChange ?? setInternalQuery;
  const {effectiveQuery,pending,compositionEvents}=useProductSearchQuery(query);
  const {attach,finish:finishSearch,onFocus:focusSearch,onBlur:blurSearch,attribute:searchAttribute}=useSearchFocus();
  const readings=useProductReadings();
  const [filterOpen,openFilter]=useState(false);
  // Each list owns only its currently authorized catalog; no global index or
  // persistent cache. The register picker already supplies ranked results.
  const search=useMemo(()=>hideSearch?undefined:createProductSearch(products,readingAliases(readings)),[products,hideSearch,readings]);
  const groups=useMemo(()=>search?.searchGroups(effectiveQuery)??[products],[search,products,effectiveQuery]);
  const matches=useMemo(()=>{
    return groups.flatMap(group=>{
      const rows=group.filter(p=>(category===undefined||p.category===category)&&matchesStock(p,stock));
      return sort?sortProducts(rows,sort):rows;
    });
  },[groups,category,sort,stock]);
  return (
    <div className={hideSearch?"":"search-list-wrap search-focus-surface"} ref={attach} data-search-focus={hideSearch?undefined:searchAttribute}>
      {!hideSearch&&<>
        <SearchFocusHeader title="商品を検索" finish={finishSearch}/>
        <ClearableInput aria-label="商品検索" placeholder="商品名・カテゴリー・商品番号・コードで検索"
          type="search" value={query} onValueChange={set} {...compositionEvents}
          onFocus={focusSearch} onBlur={event=>{compositionEvents.onBlur();blurSearch();}}/>
        <div className="search-list-toolbar">
          <small aria-live="polite">{matches.length.toLocaleString("ja-JP")}件の商品</small>
          {sort&&onFiltersChange&&<SearchFilterButton active={category!==undefined||stock!=="all"||sort!=="updated-new"} onClick={()=>{finishSearch();openFilter(true);}}/>}
        </div>
      </>}
      {filterOpen&&sort&&onFiltersChange&&<ProductStockFilterSheet initial={{category,stock,sort}} categories={categories}
        products={groups.flat()} apply={next=>{onFiltersChange(next);openFilter(false);}} close={()=>openFilter(false)}/>}
      {!hideSearch&&query.trim()&&<small className="search-focus-hide">名前などの一致度順に表示し、同じ一致度内で並べ替えます。</small>}
      {pending&&<small role="status">検索中…</small>}
      <div className="search-focus-results" inert={pending} aria-busy={pending||undefined}>
      <Paginated key={JSON.stringify([category, effectiveQuery, sort,stock])} items={matches} label="商品一覧" scrollToTop={scrollToTop} page={page} onPageChange={onPageChange} render={(page) => {
        const renderContent = (p: Product) => <>
          <Thumb id={p.id} />
          <div className="flex-1">
            <b>{p.name}</b>
            <p>
              {p.productNumber !== undefined && <>No.{formatProductNumber(p.productNumber)}{"　"}</>}{p.category}{" "}
              <span className="product-stock-status" data-in-stock={p.stock !== null && p.stock > 0 ? "" : undefined} data-out-of-stock={p.stock!==null&&p.stock<=0 ? "" : undefined}>{p.stock === null ? "在庫管理なし" : p.stock<=0 ? "在庫なし" : "在庫 " + p.stock}</span>
            </p>
          </div>
          <b>{productPrice(p.price, p.taxRate)}</b>
          <ChevronRight size={16} />
        </>;
        return onDelete ? (
          <ProductSwipeRows key={JSON.stringify(page.map(p => p.id))} products={page}
            select={p=>{finishSearch();select(p);}} remove={onDelete} renderContent={renderContent} />
        ) : page.map((p) => (
          <button className="line text-left" key={p.id} onClick={() => {finishSearch();select(p);}}>
            {renderContent(p)}
          </button>
        ));
      }} />
      {!pending&&products.length > 0 && matches.length === 0 && (
        <p>該当する商品はありません。</p>
      )}
      {!products.length && (
        <p>「商品を登録」から最初の商品を追加しましょう。</p>
      )}
      </div>
    </div>
  );
}
export type ProductListView = {
  query: string;
  page: number;
  category?: string;
  stock?:StockFilter;
  sort: ProductSort;
  scrollTop: number;
  previewTop: number;
};

function subscribeNetwork(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}
function networkOnline() { return navigator.onLine; }
function serverNetworkOnline() { return true; }

function backgroundWriteAllowed(state: ReturnType<typeof useShared.getState>) {
  if (!remoteId) return !state.archived;
  if (typeof window === "undefined" || !localStorage.getItem("pos.session") ||
    (localStorage.getItem("pos.remote") ?? sessionStorage.getItem("pos.remote")) !== remoteId) return false;
  const shop = state.active;
  return Boolean(shop?.id === remoteId && (shop.role === "owner" || shop.role === "staff") &&
    state.account?.stores.some(item => item.id === shop.id && item.role === shop.role) &&
    !state.offline && !state.pendingCount && !state.error && !state.syncError && !state.syncingInitial);
}

function listScope() {
  const selected = localStorage.getItem("pos.remote") ?? sessionStorage.getItem("pos.remote");
  return JSON.stringify([remoteId, selected, remoteId ? localStorage.getItem("pos.session") : localShopSelectionStamp(), remoteId?localStorage.getItem("pos.sharedConfirmedRole:"+remoteId):null,remoteId?localStorage.getItem("pos.sharedScopeBlocked:"+remoteId):null]);
}

export function Products({
  products,
  initialEdit,
  onEditOpened,
  initialRegistration,
  onRegistrationOpened,
  previewView,
  onReturnView,
}: {
  products: Product[];
  initialEdit?: Product;
  onEditOpened?: (value: undefined) => void;
  initialRegistration?: ProductRegistrationHandoff;
  onRegistrationOpened?: (value: undefined) => void;
  previewView?: ProductListView;
  onReturnView?: (view?: ProductListView) => void;
}) {
  const canUseDetails = useShared(state => !remoteId || Boolean(state.account?.productDetails === true &&
    state.active?.id === remoteId && (state.active.role === "owner" || state.active.role === "staff") &&
    state.account.stores.some(shop => shop.id === remoteId && shop.role === state.active?.role)));
  const canDelete = useShared((state) => !remoteId || (state.active?.id === remoteId && state.active.role !== "cashier" && !state.offline && !state.pendingCount));
  const rateOneActive = useRateOneActive();
  const taxNoticeId = useId();
  const canRateOne = useShared((state) => !remoteId || state.account?.taxRateOne === true);
  const canBulkImport = useShared((state) => !remoteId || (state.account?.productBulkImport === true && state.active?.role !== "cashier" && !state.offline));
  const canSharedExport = useShared(canExportSharedProducts);
  const sharedExportReady = useShared(state => !state.pendingCount && !state.syncError);
  const sharedSnapshot = useLiveQuery(() => remoteId ? db.sharedSync.get("snapshot") : undefined);
  const [pendingSaveRevision,setPendingSaveRevision]=useState(0);
  const pendingSaves=useLiveQuery(()=>remoteId?pendingProductSaves().catch(()=>[]):Promise.resolve([]),[remoteId,pendingSaveRevision])??[];
  const canScanProducts = useShared((state) => !remoteId || state.account?.productScanCodes === true);
  const [draft, set] = useState<Product>(),
    [edit, editing] = useState(false),
    [src, image] = useState(""),
    [busy, wait] = useState(false),
    [qr, code] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string | undefined>(previewView?.category);
  const [sort, setSort] = useState<ProductSort>(previewView?.sort ?? "updated-new");
  const [stock,setStock]=useState<StockFilter>(previewView?.stock??"all");
  const [query, setQuery] = useState(previewView?.query ?? "");
  const [page, setPage] = useState(previewView?.page ?? 0);
  const listSection = useRef<HTMLElement>(null);
  const returnView = useRef<{ view: ProductListView; scope: string; database: typeof db } | undefined>(undefined);
  const draftId = draft?.id;
  const wasDraft=useRef(false);
  const {attach:attachProductForm,guard:guardProductForm}=useFormGuard(draftId,[src,draft?.scanCode ?? null]);

  // Both the back button and the existing swipe invoke the same detail close.
  // Restore when React has committed the list, before the browser paints it.
  useLayoutEffect(() => {
    if (previewView) {
      listSection.current?.closest("main")?.scrollTo(0, previewView.previewTop);
      return;
    }
    if (draftId) {
      wasDraft.current=true;
      scrollToPageTop();
      return;
    }
    if(wasDraft.current){discardDetailScroll();wasDraft.current=false;}
    const saved = returnView.current;
    if (!saved) return;
    returnView.current = undefined;
    scrollToPagePosition(saved.database === db && saved.scope === listScope() ? saved.view.scrollTop : 0);
    onReturnView?.(undefined);
  }, [draftId, onReturnView, previewView]);

  useEffect(() => () => { onReturnView?.(undefined); }, [onReturnView]);
  const [addingCategory, setAddingCategory] = useState(false);
  const [masterStatus, setMasterStatus] = useState<"" | "loading" | "found" | "missing" | "manual" | "offline" | "error">("");
  const [masterName, setMasterName] = useState("");
  const [masterSource, setMasterSource] = useState<ProductMasterSource>();
  const masterRequest = useRef(0);
  const nameEdited = useRef(false);
  useEffect(() => () => { masterRequest.current++; }, []);
  const savedCategories = useLiveQuery(() => db.categories.toArray()) ?? [];
  const categories = Array.from(
    new Set(
      [
        ...savedCategories.map((category) => category.name),
        ...products.map((product) => product.category),
        draft?.category ?? "",
      ].filter(Boolean),
    ),
  ).sort((a, b) => a.localeCompare(b, "ja"));
  const draftScope = useRef("");
  const [photoKind, setPhotoKind] = useState<"photo" | "emoji">("photo");
  const [background, setBackground] = useState<(BackgroundEditorSession & { productId: string; scope: string; original: string })>();
  const backgroundPermission = useShared(backgroundWriteAllowed);
  const online = useSyncExternalStore(subscribeNetwork, networkOnline, serverNetworkOnline);
  const canEditBackground = backgroundPermission && (!remoteId || online);
  function backgroundCurrent() {
    return Boolean(background && draft?.id === background.productId &&
      background.scope === draftScope.current && background.scope === listScope() && src === background.original && photoKind !== "emoji" &&
      backgroundWriteAllowed(useShared.getState()) && navigator.onLine);
  }
  function openBackground() {
    if (!draft || !src || busy || photoKind === "emoji" || !canEditBackground) return;
    const scope = listScope();
    if (scope !== draftScope.current || !backgroundWriteAllowed(useShared.getState())) {
      notify("店舗または権限を確認し、開き直してください"); return;
    }
    if (!navigator.onLine) { notify("オフラインです。接続が復旧してから背景を変更してください。"); return; }
    try {
      setBackground({ session: crypto.randomUUID(), image: draftImageBlob(src), productId: draft.id, scope, original: src });
    } catch (error) { fail(error); }
  }
  const [imagePicker, setImagePicker] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);
  const photoRequest = useRef(0);
  const initialPhoto = useRef("");
  const photoChanged = useRef(false);
  const changePhoto = (value: string) => { photoChanged.current = true; image(value); };
  function chooseEmoji(value: string) {
    if (!draft || busy || draftScope.current !== listScope()) return false;
    try {
      photoRequest.current++;
      changePhoto(emojiPhoto(value));
      setPhotoKind("emoji");
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  }

  const open = useCallback(async (p: Product, existing = false, photo = "", guard?: () => boolean) => {
    const scope = listScope();
    photoRequest.current++;
    masterRequest.current++;
    nameEdited.current = false;
    setMasterStatus("");
    setMasterName("");
    setMasterSource(undefined);
    const current=()=>scope===listScope()&&(!guard||guard());
    return prepareNavigation("product:"+p.id,async()=>{
      const [productImage,qrImage]=await Promise.all([existing?db.productImages.get(p.id).then(v=>v?.src??""):Promise.resolve(photo),QR.toDataURL(p.id,{margin:4,scale:6})]);
      return {productImage,qrImage};
    },({productImage,qrImage})=>{
      draftScope.current = scope;
      initialPhoto.current = productImage;
      photoChanged.current = !existing && !!productImage;
      image(productImage);
      setPhotoKind("photo");
      setBackground(undefined);
      code(qrImage);
      set(p);
      editing(existing);
      setImagePicker(false);
      setAddingCategory(false);
    },current);
  }, [setPhotoKind, setBackground]);
  function openFromList(product: Product, existing = false) {
    const scrollTop = getPageScrollPosition();
    const main = listSection.current?.closest("main");
    const previewTop = document.documentElement.hasAttribute("data-ios-standalone")
      ? scrollTop : Math.max(0, -(main?.getBoundingClientRect().top ?? 0));
    const view = { query, page, category: categoryFilter, stock, sort, scrollTop, previewTop };
    returnView.current = { view, scope: listScope(), database: db };
    onReturnView?.(view);
    void open(product, existing).catch(error => {
      returnView.current = undefined;
      onReturnView?.(undefined);
      fail(error);
    });
  }
  useEffect(() => {
    if (!initialEdit) return;
    let cancelled = false;
    void db.products.get(initialEdit.id).then(async (product) => {
      if (cancelled) return;
      onEditOpened?.(undefined);
      if (product && !product.deleted) await open(product, true);
    }).catch(fail);
    return () => {
      cancelled = true;
    };
  }, [initialEdit, onEditOpened, open]);
  const applyScanCode = useCallback((value: ScannedCode, product: Product) => {
    if (!isRegistrationBarcode(value)) { notify(registrationBarcodeNotice); return false; }
    if (products.some((p) => p.id !== product.id && !p.deleted && p.scanCode === value.code)) {
      notify("この商品コードは登録済みです");
      return false;
    }
    const request = ++masterRequest.current;
    const draftId = product.id;
    set((p) => p?.id === draftId ? { ...p, scanCode: value.code } : p);
    setMasterStatus("");
    setMasterName("");
    setMasterSource(undefined);
    const masterKey = registrationMasterKey(value);
    if (!masterKey) {
      setMasterStatus("manual");
      return true;
    }
    if (!navigator.onLine) {
      setMasterStatus("offline");
      return true;
    }
    setMasterStatus("loading");
    void findProductName(masterKey).then((candidate) => {
      if (request !== masterRequest.current) return;
      const name = candidate?.name ?? "";
      setMasterStatus(name ? "found" : navigator.onLine ? "missing" : "offline");
      setMasterName(name);
      setMasterSource(candidate?.source);
      if (name && !nameEdited.current) set((p) => p?.id === draftId && p.scanCode === value.code && !p.name.trim() && !nameEdited.current ? { ...p, name } : p);
    }).catch(() => {
      if (request === masterRequest.current) setMasterStatus(navigator.onLine ? "error" : "offline");
    });
    return true;
  }, [products]);
  const capture = useCallback((value: ScannedCode) =>
    draft ? applyScanCode(value, draft) : false, [draft, applyScanCode]);
  const scanLatest = useRef(applyScanCode);
  useEffect(() => { scanLatest.current = applyScanCode; }, [applyScanCode]);
  const launchSequence = useRef(0);
  useEffect(() => {
    if (!initialRegistration) return;
    const handoff: ProductRegistrationHandoff = initialRegistration;
    const launch = ++launchSequence.current;
    let cancelled = false;
    const guard = () => !cancelled && currentRegistrationHandoff(handoff);
    void (async () => {
      if (!guard()) return;
      if (await registeredScanCode(handoff.value.code)) {
        notify("この商品コードは登録済みです");
        return;
      }
      if (!guard()) return;
      const product = { ...blank(), scanCode: handoff.value.code };
      if (!await open(product, false, "", guard) || !guard()) return;
      if (!scanLatest.current(handoff.value, product)) set(undefined);
    })().catch(fail).finally(() => {
      if (launch === launchSequence.current) onRegistrationOpened?.(undefined);
    });
    return () => { cancelled = true; };
  }, [initialRegistration, onRegistrationOpened, open]);
  async function deleteProduct(product: Product) {
    if (busy || !canDelete) return;
    const selectedDb = db;
    const selectedRemote = remoteId;
    const persistedRemote = () => localStorage.getItem("pos.remote") ?? sessionStorage.getItem("pos.remote");
    const selectedRemoteKey = persistedRemote();
    const selection = localShopSelectionStamp();
    const session = selectedRemote ? localStorage.getItem("pos.session") : null;
    wait(true);
    try {
      if (!await confirmAction(`「${product.name}」を削除しますか？`)) return;
      if (db !== selectedDb || remoteId !== selectedRemote ||
        persistedRemote() !== selectedRemoteKey ||
        (!selectedRemote && localShopSelectionStamp() !== selection))
        throw Error("店舗が変更されました。開き直してください");
      const state = useShared.getState();
      if (selectedRemote && (localStorage.getItem("pos.session") !== session || !navigator.onLine ||
        state.active?.id !== remoteId || state.active.role === "cashier" || state.offline || state.pendingCount))
        throw Error("店舗または権限を確認し、開き直してください");
      await withLoading("商品を削除中…",()=>remove(product.id, product.updatedAt));
      set(current => current?.id === product.id ? undefined : current);
      notify("商品を削除しました");
    } catch (error) {
      fail(error);
    } finally {
      wait(false);
    }
  }
  if (!draft)
    return (
      <div className="product-list-layout">
        <Button className="product-list-create" onClick={() => openFromList(blank())}>
          <Plus />
          商品を登録
        </Button>
        {!!pendingSaves.length&&<section className="stack" role="status"><h2>商品保存結果の確認が必要です</h2><p>保存結果が未確定の商品が {pendingSaves.length} 件あります。同じ商品番号・入力内容で結果を確認します。新規登録を繰り返さないでください。</p>{pendingSaves.map(entry=><div className="stack" key={entry.id}><strong>{entry.item.name}</strong><Button disabled={busy} onClick={()=>{wait(true);const stop=startLoading("商品保存結果を確認中…");void confirmPendingProductSave(entry).then(()=>{setPendingSaveRevision(n=>n+1);notify("商品保存結果を確認しました")}).catch(fail).finally(()=>{stop();wait(false)})}}>商品保存結果を確認</Button><Button variant="outline" disabled={busy} onClick={()=>{wait(true);void discardUncertainProductInput(entry,current=>confirmAction((current?`共有店舗の現在の商品：${current.name} ・ ${productPrice(current.price,current.taxRate)}`:"共有店舗にこの商品IDは見つかりません。")+"\n保留中の入力だけを破棄しますか？ 共有店舗の商品は変更しません。通信遅延で後から反映される可能性があるため、再度商品一覧をご確認ください。")).then(discarded=>{if(discarded){setPendingSaveRevision(n=>n+1);notify("保留入力を破棄しました")}}).catch(fail).finally(()=>wait(false))}}>現在の商品を確認して保留入力を破棄</Button></div>)}</section>}
        <section ref={listSection} className="product-list-card">
        <List
          products={products}
          category={categoryFilter}
          sort={sort}
          categories={categories}
          stock={stock}
          onFiltersChange={filters => { setCategoryFilter(filters.category);setStock(filters.stock);setSort(filters.sort);setPage(0); }}
          scrollToTop
          query={query}
          onQueryChange={value => { setQuery(value); setPage(0); }}
          page={page}
          onPageChange={setPage}
          onDelete={canDelete && !busy ? deleteProduct : undefined}
          select={(p) => openFromList(p, true)}
        />
        {(canBulkImport || canSharedExport) && (
          <details>
            <summary>CSV 入出力</summary>
            <p>
              商品番号,商品名,価格,在庫,カテゴリー,ID,読取コード,税率,原価,メモ（UTF-8）
              <br />
              在庫の空欄は管理なし、原価の空欄は未設定。{canBulkImport && "同じIDは上書きします。"}
              {remoteId && canBulkImport && <>
                <br />最大10,000件・4MB。全件を確認して一括取り込みします。
              </>}
              {remoteId && canSharedExport && <>
                <br />最後に同期が完了した全商品を保存します。絞り込みやページにかかわらず出力します。
              </>}
            </p>
            {canBulkImport && <input
              aria-label="CSV取込"
              disabled={busy}
              type="file"
              accept=".csv"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f || busy) return;
                wait(true);
                try {
                  if (remoteId && f.size > maxSharedCsvBytes) throw Error("CSVは4MB以内にしてください");
                  const {data,preview}=await withLoading("商品CSVを確認中…",async()=>{
                    const data=await f.text();return {data,preview:await previewImport(data)};
                  });
                  const message = preview.retry
                    ? `前回のCSV取込結果が未確定です。同じ${preview.rows}件の結果を確認しますか？`
                    : `${preview.rows}件（新規${preview.inserted}件・更新${preview.updated}件）を取り込みますか？ 同じIDの商品は上書きします。`;
                  if (!await confirmAction(message)) return;
                  const stop = startLoading("商品CSVを取り込み中…");
                  try {
                    const result = await importRows(data, preview);
                    notify(`${result.rows}件を取り込みました（新規${result.inserted}件・更新${result.updated}件）${result.synced ? "" : "。再接続して同期してください"}`);
                  } finally {
                    stop();
                  }
                } catch (error) {
                  fail(error);
                } finally {
                  wait(false);
                }
              }}
            />}
            {(!remoteId || canSharedExport) && (
              <Button
                variant="ghost"
                disabled={busy || !products.length || Boolean(remoteId && (!sharedExportReady || !sharedSnapshot ||
                  sharedSnapshot.shop.id !== remoteId || sharedSnapshot.dirtyProductIds?.length))}
                onClick={async () => {
                  if (busy || useLoading.getState().operations.length) return;
                  wait(true);
                  try {
                    const scope=listScope();
                    const assertCurrent=()=>{if(scope!==listScope())throw Error("店舗または権限を確認し、もう一度お試しください");};
                    await withLoading("商品CSVを作成中…",async()=>{await yieldToBrowser();assertCurrent();
                      if(remoteId)await exportSharedProductCsv();else await exportRows(productRows(products), "商品",assertCurrent);
                    });
                  } catch (error) {
                    fail(error);
                  } finally {
                    wait(false);
                  }
                }}
              >
                商品CSVを保存
              </Button>
            )}
            {remoteId && canSharedExport && (!sharedExportReady || !sharedSnapshot || sharedSnapshot.dirtyProductIds?.length) &&
              <small>同期完了後に商品CSVを保存できます。</small>}
          </details>
        )}
        </section>
      </div>
    );
  const p = draft;
  return (
    <form
      ref={attachProductForm}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        wait(true);
        const stop = startLoading("商品を保存中…");
        try {
          const f = new FormData(e.currentTarget);
          if (addingCategory && !String(f.get("newCategory")).trim())
            throw Error("カテゴリー名を入力してください");
          await save(
            {
              ...p,
              name: String(f.get("name")),
              category: addingCategory
                ? String(f.get("newCategory")).trim()
                : p.category,
              price: Number(f.get("price")),
              ...(canUseDetails ? { cost: parseProductCost(String(f.get("cost") ?? "")), memo: String(f.get("memo") ?? "") } : {}),
              taxRate: p.taxRate,
              stock: p.stock === null ? null : Number(f.get("stock")),
            },
            edit,
            photoChanged.current && (!edit || src !== initialPhoto.current) ? src : undefined,
          );
          masterRequest.current++;
          set(undefined);
          notify("商品を保存しました");
        } catch (e) {
          if(e instanceof ProductSaveUncertain){
            const entry=await db.pendingProductSaves.get(p.id).catch(()=>undefined);
            if(entry)recoverOperation(e,async()=>{await confirmPendingProductSave(entry);set(undefined);notify("商品保存結果を確認しました");});
            else fail(e);
          }else fail(e);
        } finally {
          stop();
          wait(false);
        }
      }}
      key={p.id}
    >
      <section className="product-edit-screen">
        <BackHeading
          title={edit ? "商品を編集" : "新規商品"}
          protect={guardProductForm}
          disabled={busy}
          onBack={() => {
            photoRequest.current++;
            masterRequest.current++;
            wait(false);
            set(undefined);
          }}
        />
        <RequiredLegend />
        <label>
          商品名 <RequiredMark />
          <ClearableInput
            name="name"
            required
            maxLength={100}
            value={p.name}
            loading={masterStatus === "loading"}
            onValueChange={(name) => {
              nameEdited.current = true;
              set((current) => current ? { ...current, name } : current);
            }}
            placeholder="例：手作りクッキー"
          />
        </label>
        <span className="sr-only" role="status">{masterStatus === "loading" ? "商品マスターを検索中…" : ""}</span>
        {masterStatus && masterStatus !== "loading" && (
          <div className="productMasterStatus" aria-live="polite">
            {masterStatus === "manual" ? "店舗独自のバーコード等は商品名を手入力してください。" :
              masterStatus === "offline" ? "オフラインのため、商品名を手入力してください。" :
              masterStatus === "error" ? "商品マスターを検索できませんでした。商品名を手入力してください。" :
              masterStatus === "missing" ? p.scanCode && (
                <a className="productMasterSearch" href={`https://www.google.com/search?q=${encodeURIComponent(p.scanCode)}`}
                  target="_blank" rel="noopener noreferrer">
                  <Search size={17} aria-hidden="true" /> <span>{p.scanCode} で検索</span>
                  <ExternalLink size={14} aria-hidden="true" />
                </a>
              ) : <>
                {p.name !== masterName && (
                  <div className="productMasterCandidate">
                    <p>商品マスターの候補</p>
                    <button type="button" disabled={busy} className="productMasterApply"
                      onClick={() => {
                        nameEdited.current = true;
                        set(current => current?.id === p.id ? { ...current, name: masterName } : current);
                      }}>
                      <span className="productMasterCandidateName">{masterName}</span>
                      <span className="productMasterAction">反映 <ChevronRight size={16} aria-hidden="true" /></span>
                    </button>
                  </div>
                )}
                {masterSource && (
                  <small className="productMasterSource">出典：
                    <a href={productMasterLink(masterSource)} target="_blank" rel="noreferrer"
                      title={productMasterLabels[masterSource]} aria-label={productMasterLabels[masterSource]}>{productMasterShortLabels[masterSource]}</a>
                    <a href={productMasterOriginalLinks[masterSource]} target="_blank" rel="noreferrer"
                      aria-label={productMasterLabels[masterSource] + " 原本"}>原本</a>
                  </small>
                )}
              </>}
          </div>
        )}
        <ProductPriceFields product={p} edit={edit} details={canUseDetails}
          codeFields={<div className="product-code-card" aria-label="商品コード" role="group">
            <h3>商品コード</h3>
            <div className="product-code-number">
              <span>商品番号</span>
              {p.productNumber !== undefined
                ? <strong>No.{formatProductNumber(p.productNumber)}</strong>
                : <small>保存時に自動発番</small>}
            </div>
            <Scanner onCapture={capture} scanCode={p.scanCode}
              scanCodeRegistered={edit && Boolean(p.scanCode && products.find(product => product.id === p.id)?.scanCode === p.scanCode)}
              disabled={busy || !canScanProducts} />
            {!canScanProducts && <p>共有店舗の商品コード登録機能を更新しています。</p>}
            {p.scanCode && (
              <div className="product-code-remove-row">
                <button type="button" className="scanCodeRemove danger" disabled={busy || !canScanProducts} onClick={() => {
                  masterRequest.current++;
                  setMasterName("");
                  setMasterSource(undefined);
                  setMasterStatus("");
                  set({ ...p, scanCode: null });
                }}>商品コードを外す</button>
              </div>
            )}
          </div>}
          taxField={<label>
          税率（内税）
          <select name="taxRate" value={p.taxRate ?? 0} aria-describedby={!rateOneActive || !canRateOne ? taxNoticeId : undefined} onChange={(e) => set({ ...p, taxRate: Number(e.target.value) as Product["taxRate"] })}>
            <option value="0">税設定なし</option>
            <option value="10">10％</option>
            <option value="8">8％</option>
            <option value="1" disabled={!rateOneActive || !canRateOne}>1％（飲食料品）</option>
          </select>
        </label>}
          taxNotice={(!rateOneActive || !canRateOne) && <div id={taxNoticeId} className="product-tax-notices">
            <small>{rateOneActive ? "共有店舗での1％税率対応を確認してください" : `${rateOnePeriod}のみ1％を選択できます。`}</small>
            {p.taxRate === 1 && <small>保存するには利用可能な税率へ変更してください。</small>}
          </div>} />
        <label>
          <input
            type="checkbox"
            checked={p.stock === null}
            onChange={(e) => set({ ...p, stock: e.target.checked ? null : 1 })}
          />{" "}
          在庫を管理しない
        </label>
        {canUseDetails && <ProductMemoField initial={p.memo} />}
        <div className="stack product-image-field">
          <p className="product-image-label"><b>商品画像</b></p>
          <input
            ref={photoInput}
            aria-label="商品写真"
            hidden
            type="file"
            accept="image/*"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              const request = ++photoRequest.current;
              const scope = draftScope.current;
              wait(true);
              const stop = startLoading("商品画像を読み込み中…");
              try {
                const photo = await resizePhoto(file);
                if (request === photoRequest.current && scope === draftScope.current && scope === listScope()) { changePhoto(photo); setPhotoKind("photo"); }
              } catch {
                if (request === photoRequest.current)
                  notify("写真を読み込めません。JPEGまたはPNGを選んでください");
              } finally {
                stop();
                if (request === photoRequest.current) wait(false);
              }
            }}
          />
          {src ? (
            <div className="product-image-card">
              <div className="product-image-preview">
                <img src={src} alt="商品画像プレビュー" />
                <Button type="button" variant="ghost" size="icon" className="product-image-remove"
                  aria-label="画像を外す" disabled={busy}
                  onClick={() => {
                    photoRequest.current++;
                    changePhoto("");
                    setPhotoKind("photo");
                  }}><span><X size={18} aria-hidden="true" /></span></Button>
              </div>
              <div className="product-image-actions" data-single={photoKind === "emoji" ? "" : undefined}>
                <Button type="button" variant="outline" disabled={busy} aria-haspopup="dialog"
                  onClick={() => setImagePicker(true)}>画像を変更</Button>
                {photoKind !== "emoji" && <Button type="button" variant="outline" disabled={busy || !canEditBackground}
                  onClick={openBackground}>背景を変更</Button>}
              </div>
            </div>
          ) : <Button type="button" variant="outline" className="product-image-empty" disabled={busy} aria-haspopup="dialog"
            onClick={() => setImagePicker(true)}><ImagePlus size={23} aria-hidden="true" />画像を追加</Button>}
          {imagePicker && <ProductImagePicker existing={Boolean(src)}
            onClose={() => setImagePicker(false)}
            onPhoto={() => {
              setImagePicker(false);
              if (!busy && draftScope.current === listScope()) photoInput.current?.click();
            }}
            onEmoji={chooseEmoji} />}
          {background && <ProductBackgroundEditor key={background.session} value={background}
            isCurrent={backgroundCurrent}
            onCancel={() => setBackground(undefined)}
            onApply={edited => {
              if (!backgroundCurrent()) { setBackground(undefined); return; }
              changePhoto(edited);
              setPhotoKind("photo");
              setBackground(undefined);
            }} />}
        </div>
        <label>
          カテゴリー
          <select
            aria-label="カテゴリー"
            value={addingCategory ? "new" : "category:" + p.category}
            onChange={(e) => {
              setAddingCategory(e.target.value === "new");
              if (e.target.value !== "new")
                set({
                  ...p,
                  category: e.target.value.slice("category:".length),
                });
            }}
          >
            <option value="category:">カテゴリーなし</option>
            {categories.map((name) => (
              <option key={name} value={"category:" + name}>
                {name}
              </option>
            ))}
            <option value="new">新しいカテゴリーを追加</option>
          </select>
        </label>
        {addingCategory && (
          <label>
            新しいカテゴリー名 <RequiredMark />
            <ClearableInput name="newCategory" required />
          </label>
        )}
        <Button disabled={busy}>保存する</Button>
        <div className="row">
          <img style={{ maxWidth: 124 }} src={qr} alt="商品QR" />
          <small>{p.id}</small>
        </div>
        {edit && (
          <div className="row">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => guardProductForm(() => {
                const names = new Set(
                  products.map((product) => productNameKey(product.name)),
                );
                let index = 1;
                let name: string;
                do {
                  const suffix =
                    index === 1 ? "（コピー）" : `（コピー ${index}）`;
                  name = p.name.slice(0, 100 - suffix.length) + suffix;
                  index++;
                } while (names.has(productNameKey(name)));
                void open({ ...p, ...stampCopy(), name, scanCode: null }, false, src).then(() => setPhotoKind(photoKind));
              })}
            >
              <Copy />
              複製
            </Button>
            <Button
              className="danger"
              variant="ghost"
              type="button"
              disabled={busy || !canDelete}
              onClick={() => void deleteProduct(p)}
            >
              <Trash2 />
              削除
            </Button>
          </div>
        )}
      </section>
    </form>
  );
}
function stampCopy() {
  const { id, createdAt, updatedAt } = blank();
  return { id, createdAt, updatedAt };
}
