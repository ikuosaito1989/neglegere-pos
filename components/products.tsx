import {captureLastProductTaxScope,readLastProductTax,rememberLastProductTax,type LastProductTaxScope} from "../lib/last-product-tax";
import {authorizedCatalogScope,prepareConfirmedCatalogProduct} from "./use-product-catalog";
import {captureBackListGeometry,registerBackListWitness} from "../lib/back-drag-presentation";
import {useNativeResumeView,type NativeRestore} from "./use-native-resume";
import {SkeletonBlock,SkeletonImage} from "./skeleton";
import {GuideArt} from "./guide-art";
import {useFormGuard} from "./unsaved-guard";
import { RequiredMark, RequiredLegend } from "./required-field";
import { formatProductNumber } from "../lib/product-number";
import { ProductPriceFields, ProductMemoField } from "./product-details-fields";
import { parseProductCost } from "../lib/product-details";
import {prepareNavigation} from "../lib/navigation-preparation";
import { activeBackSurface } from "../lib/back-gesture";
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
import {emojiPhoto,resizeProductPhoto,prepareProductImageUpload} from "../lib/photo";
import {ProductImagePriority,useProductImagePriority} from "./use-product-image-priority";
import { draftImageBlob, type BackgroundEditorSession } from "../lib/background-editor";
import { ProductBackgroundEditor } from "./product-background-editor";
import { ProductImagePicker } from "./product-image-picker";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Bell, Package, Plus, Copy, Trash2, ChevronRight, ExternalLink, Search, ImagePlus, X, Barcode, Check, Soup, CupSoda, Shirt, Gem, BookOpen, Gamepad2, HandHeart, Sparkles, Dumbbell, Flower2, Wallet, Star, Smartphone, Armchair, Pencil } from "lucide-react";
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
import { notify, fail, productPrice, download } from "../lib/store";
import {confirmPendingProductSave,discardUncertainProductInput,ProductSaveUncertain,definitivelyRejectedProductJournal,type PendingProductSave} from "../lib/pending-product-save";
import {usePendingProductSaveView} from "./use-pending-product-saves";
import {flushSync} from "react-dom";
import {recoverOperation} from "../lib/operation-recovery";
import { importRows, productRows, exportRows, exportSharedProductCsv, previewImport, maxSharedCsvBytes } from "../lib/csv";
import { Button } from "./button";
import { Scanner } from "./scanner";
import {createProductSearch} from "../lib/product-search";
import {RelatedProductResults,useProductSemanticSearch} from "./product-semantic-search";
import {useProductSearchQuery} from "./product-search-query";
import {InventoryScreen} from "./inventory";
import {isLowStock,loadInventoryDraft,type InventoryDraft} from "../lib/inventory";
import {useProductReadings,readingAliases,readingSearchStatus,readingResultCount,ReadingSearchFeedback} from "./product-reading-context";
import {SearchFilterButton,SearchFocusHeader,useSearchFocus} from "./search-focus";
import {matchesStock,ProductStockFilterSheet,type ProductFilters,type StockFilter} from "./product-stock-filter";
import { sortProducts, type ProductSort } from "../lib/product-sort";
import { findProductName, isRegistrationBarcode, isRegistrationCodeText, registrationBarcodeNotice, registrationMasterKey, type ScannedCode } from "../lib/product-code";
import { productMasterLabels, productMasterShortLabels, productMasterLink, productMasterOriginalLinks, type ProductMasterSource } from "../lib/jan-product-master";
import { currentRegistrationHandoff, registeredScanCode, type ProductRegistrationHandoff } from "../lib/product-registration";
import {categoryKey,suggestedProductCategory,defaultProductCategories,type DefaultProductCategory} from "../lib/product-category-default";
import {useCategorySuggestions} from "./use-category-suggestions";
import "./product-category-assist.css";
const categoryInfo:Record<DefaultProductCategory,readonly [string,typeof Package]>={
  "食品":["お弁当・お菓子",Soup],"飲料":["コーヒー・ジュース",CupSoda],"衣類":["服・靴下",Shirt],
  "アクセサリー":["ピアス・小物",Gem],"雑貨":["日用品・小物",Package],"本・CD":["本・同人誌・音楽",BookOpen],
  "おもちゃ":["玩具・ゲーム",Gamepad2],"ハンドメイド":["手作り作品",HandHeart],"美容・コスメ":["化粧品・ケア用品",Sparkles],
  "スポーツ・アウトドア":["運動・キャンプ用品",Dumbbell],"花・植物":["花・観葉植物",Flower2],
  "バッグ・財布":["かばん・財布",Wallet],"キャラクターグッズ":["アクスタ・缶バッジ",Star],"家電・電子機器":["スマホ・充電器",Smartphone],
  "家具・インテリア":["椅子・照明",Armchair],"文房具":["ペン・ノート",Pencil],
};
const categoryExamples=defaultProductCategories.map(name=>[name,...categoryInfo[name]] as const);
function ProductCodes({product}:{product:Product}) {
  return product.scanCode&&isRegistrationCodeText(product.scanCode)?<div className="product-code-chips"><span><Barcode size={14} aria-hidden="true"/>市販品バーコード</span></div>:null;
}
function ProductThumbImage({src}:{src:string}){
  const [failed,setFailed]=useState(false);
  return failed?<Package className="thumb p-4"/>:<SkeletonImage alt="" className="thumb" src={src} onError={()=>setFailed(true)}/>;
}
export function Thumb({id}:{id:string}) {
  return <ProductThumbLookup key={id} id={id}/>;
}
function ProductThumbLookup({id}:{id:string}){
  const fetching=useShared(s=>!!s.active&&s.imageFetchStore===s.active.id&&!s.offline&&!s.error);
  const result=useLiveQuery(async()=>{const src=(await db.productImages.get(id))?.src;return {id,src,fetching,remotePending:!src&&!!remoteId&&(await db.sharedImageRefs.get(id))?.pending===1};},[id,fetching]);
  // The completed queue can notify React before Dexie has delivered the
  // committed photo. Keep the skeleton until the fresh lookup settles.
  if(!result||result.id!==id||(!result.src&&result.remotePending&&(fetching||result.fetching!==fetching)))return <SkeletonBlock className="thumb"/>;
  return result.src?<ProductThumbImage key={result.src} src={result.src}/>:<Package className="thumb p-4"/>;
}
export function List({
  products,
  select,
  category,
  hideSearch = false,
  compactRows = false,
  semanticEnabled=true,
  sort,
  onFiltersChange,
  categories = [],
  stock = "all",
  onDelete,
  onDuplicate,
  scrollToTop = false,
  query: controlledQuery,
  onQueryChange,
  page,
  onPageChange,
  lowStockAvailable=false,
}: {
  products: Product[];
  select: (p: Product) => void;
  category?: string;
  hideSearch?: boolean;
  compactRows?: boolean;
  semanticEnabled?:boolean;
  sort?: ProductSort;
  onFiltersChange?: (filters:ProductFilters)=>void;
  categories?:string[];
  stock?:StockFilter;
  onDelete?: (product: Product) => void;
  onDuplicate?: (product: Product) => void;
  scrollToTop?: boolean;
  query?: string;
  onQueryChange?: (query: string) => void;
  page?: number;
  onPageChange?: (page: number) => void;
  lowStockAvailable?: boolean;
}) {
  const [internalQuery, setInternalQuery] = useState("");
  const query = controlledQuery ?? internalQuery;
  const set = onQueryChange ?? setInternalQuery;
  const {effectiveQuery,pending,compositionEvents}=useProductSearchQuery(query);
  const {attach,finish:finishSearch,onFocus:focusSearch,onBlur:blurSearch,attribute:searchAttribute}=useSearchFocus();
  const readings=useProductReadings();
  const readingStatus=readingSearchStatus(readings,effectiveQuery);
  const [filterOpen,openFilter]=useState(false);
  // Each list owns only its currently authorized catalog; no global index or
  // persistent cache. The register picker already supplies ranked results.
  const search=useMemo(()=>hideSearch?undefined:createProductSearch(products,readingAliases(readings.rows)),[products,hideSearch,readings.rows]);
  const groups=useMemo(()=>search?.searchGroups(effectiveQuery)??[products],[search,products,effectiveQuery]);
  const matches=useMemo(()=>{
    return groups.flatMap(group=>{
      const rows=group.filter(p=>(category===undefined||p.category===category)&&matchesStock(p,stock));
      return sort?sortProducts(rows,sort):rows;
    });
  },[groups,category,sort,stock]);
  const related=useProductSemanticSearch(products,pending?"":effectiveQuery,matches,!hideSearch&&semanticEnabled);
  const relatedVisible=related.filter(p=>(category===undefined||p.category===category)&&matchesStock(p,stock));
  return (
    <div className={(hideSearch?"":"search-list-wrap search-focus-surface")+(compactRows?" product-main-list":"")} ref={attach} data-search-focus={hideSearch?undefined:searchAttribute}>
      {!hideSearch&&<>
        <SearchFocusHeader title="商品を検索" finish={finishSearch}/>
        <ClearableInput aria-label="商品検索" placeholder="商品名・メモ・番号・コードで検索"
          type="search" value={query} onValueChange={set} {...compositionEvents}
          onFocus={focusSearch} onBlur={event=>{compositionEvents.onBlur();blurSearch();}}/>
        <div className="search-list-toolbar">
          <small aria-live="polite">{pending?"検索結果を更新中":readingResultCount(matches.length,readingStatus)}</small>
          {sort&&onFiltersChange&&<SearchFilterButton active={category!==undefined||stock!=="all"||sort!=="updated-new"} onClick={()=>{finishSearch();openFilter(true);}}/>}
        </div>
      </>}
      {filterOpen&&sort&&onFiltersChange&&<ProductStockFilterSheet initial={{category,stock,sort}} categories={categories}
        products={groups.flat()} lowStockAvailable={lowStockAvailable} searchIncomplete={pending||readingStatus!=="ready"} apply={next=>{onFiltersChange(next);openFilter(false);}} close={()=>openFilter(false)}/>}
      {!hideSearch&&query.trim()&&<small className="search-focus-hide">名前などの一致度順に表示し、同じ一致度内で並べ替えます。</small>}
      {!hideSearch&&(pending?<small role="status">検索中…</small>:<ReadingSearchFeedback status={readingStatus}/>)}
      <div className="search-focus-results" inert={pending} aria-busy={pending||undefined}>
      <Paginated key={JSON.stringify([category, effectiveQuery, sort,stock])} items={matches} label="商品一覧" scrollToTop={scrollToTop} page={page} onPageChange={onPageChange} render={(page) => {
        const renderContent = (p: Product) => {
          const stockStatus=<span className="product-stock-status" data-in-stock={p.stock !== null && p.stock > 0 ? "" : undefined} data-out-of-stock={p.stock!==null&&p.stock<=0 ? "" : undefined}>{p.stock === null ? "在庫管理なし" : p.stock<=0 ? "在庫なし" : "在庫 " + p.stock}</span>;
          const lowStock=lowStockAvailable&&isLowStock(p)&&<span className="product-low-stock-badge"><Bell size={13} aria-hidden="true"/>在庫が少ない（通知する数：{p.lowStockThreshold}点）</span>;
          const registrationCode=Boolean(p.scanCode&&isRegistrationCodeText(p.scanCode));
          return <>
            <Thumb id={p.id} />
            {compactRows?<div className="product-row-detail">
              <b className="product-row-title" title={p.name}>{p.name}</b>
              <div className="product-row-identity">
                {p.productNumber!==undefined&&<><span className="product-row-number">No.{formatProductNumber(p.productNumber)}</span>{" "}</>}
                {stockStatus}
              </div>
              {(p.category||registrationCode)&&<div className="product-row-tags">
                {p.category&&<span className="product-row-category" title={p.category}>{p.category}</span>}
                <ProductCodes product={p}/>
              </div>}
              {lowStock}
            </div>:<div className="flex-1">
              <b>{p.name}</b>
              <p>
                {p.productNumber !== undefined && <>No.{formatProductNumber(p.productNumber)}{"　"}</>}{p.category}{" "}
                {stockStatus}
              </p>
              {lowStock}
              <ProductCodes product={p}/>
            </div>}
            {compactRows?<b className="product-row-price"><span>{productPrice(p.price)}</span>{Boolean(p.taxRate)&&<>{" "}<small>税込</small></>}</b>:<b>{productPrice(p.price,p.taxRate)}</b>}
            <ChevronRight size={16} />
          </>;
        };
        return <><ProductImagePriority ids={page.map(p=>p.id)} active={semanticEnabled}/>{onDelete ? (
          <ProductSwipeRows key={JSON.stringify(page.map(p => p.id))} products={page}
            select={p=>{finishSearch();select(p);}} remove={onDelete} duplicate={onDuplicate? p=>{finishSearch();onDuplicate(p);}:undefined} renderContent={renderContent} />
        ) : page.map((p) => (
          <button className="line text-left" key={p.id} onClick={() => {finishSearch();select(p);}}>
            {renderContent(p)}
          </button>
        ))}</>;
      }} />
      {!hideSearch&&!pending&&<RelatedProductResults rows={relatedVisible} choose={set}/>}
      {!pending&&(hideSearch||readingStatus==="ready")&&products.length > 0 && matches.length === 0 && (
        <div className="stack"><p>該当する商品はありません。</p><small>検索する言葉や絞り込みを変更してください。</small>{!hideSearch&&<Button type="button" variant="outline" onClick={()=>{set("");onFiltersChange?.({category:undefined,stock:"all",sort:sort??"updated-new"});}}>検索・絞り込みを解除</Button>}</div>
      )}
      {!products.length && (
        <p>表示できる商品がありません。店舗のデータを確認してください。</p>
      )}
      </div>
    </div>
  );
}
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
  products,nativeRestore,
  initialEdit,
  onEditOpened,
  initialNew,
  onNewOpened,
  initialRegistration,
  onRegistrationOpened,
}: {
  products: Product[];
  nativeRestore?:NativeRestore;
  initialEdit?: Product;
  initialNew?:boolean;
  onNewOpened?:()=>void;
  onEditOpened?: (value: undefined) => void;
  initialRegistration?: ProductRegistrationHandoff;
  onRegistrationOpened?: (value: undefined) => void;
}) {
  const inventoryAvailable=useShared(state=>!remoteId ? !state.archived : state.account?.inventoryManagement===true&&state.active?.id===remoteId&&(state.active.role==="owner"||state.active.role==="staff")&&state.account.stores.some(shop=>shop.id===remoteId&&shop.role===state.active?.role));
  const [inventoryScreen,setInventoryScreen]=useState<{scope:string;draft?:InventoryDraft}>();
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
  const catalogConfirmed=useShared(state=>!remoteId||Boolean(state.active?.id===remoteId&&!state.offline&&!state.syncingInitial&&!state.error&&!state.syncError&&!state.pendingCount));
  const sharedSnapshot = useLiveQuery(() => remoteId ? db.sharedSync.get("snapshot") : undefined);
  const pendingSaveView=usePendingProductSaveView();
  const pendingSaves=pendingSaveView.rows;
  const canScanProducts = useShared((state) => !remoteId || state.account?.productScanCodes === true);
  const productWebP=useShared(state=>Boolean(remoteId&&state.active?.id===remoteId&&state.account?.productImageWebP===true));
  const [draft, set] = useState<Product>(),
    [edit, editing] = useState(false),
    [src, image] = useState(""),
    [busy, wait] = useState(false),
    [qr, code] = useState("");
  const initialView=nativeRestore?.snapshot.product;
  const [categoryFilter, setCategoryFilter] = useState<string | undefined>(initialView?.category);
  const [sort, setSort] = useState<ProductSort>(initialView?.sort??"updated-new");
  const [stock,setStock]=useState<StockFilter>(initialView?.stock??"all");
  const [query, setQuery] = useState(initialView?.query??"");
  const [page, setPage] = useState(initialView?.page??0);
  useNativeResumeView(0,!draft&&!inventoryScreen&&!busy&&!initialEdit&&!initialNew&&!initialRegistration,nativeRestore,{query,category:categoryFilter,sort,stock,page});
  const returnView = useRef<{ top: number; scope: string; database: typeof db;preview?:ReturnType<typeof captureBackListGeometry> } | undefined>(undefined);
  const draftId = draft?.id;
  useProductImagePriority(draftId?[draftId]:[],Boolean(draftId));
  const wasDraft=useRef(false);
  const {attach:attachProductForm,guard:guardProductForm}=useFormGuard(draftId,[src,draft?.scanCode ?? null]);

  // Both the back button and the existing swipe invoke the same detail close.
  // Restore when React has committed the list, before the browser paints it.
  useLayoutEffect(() => {
    if (draftId||inventoryScreen) {
      wasDraft.current=true;
      scrollToPageTop();
      return;
    }
    if(wasDraft.current){discardDetailScroll();wasDraft.current=false;}
    const saved = returnView.current;
    if (!saved) return;
    returnView.current = undefined;
    scrollToPagePosition(saved.database === db && saved.scope === listScope() ? saved.top : 0);
  }, [draftId, inventoryScreen]);
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategory,setNewCategory]=useState("");
  const [masterStatus, setMasterStatus] = useState<"" | "loading" | "found" | "missing" | "manual" | "offline" | "error">("");
  const [masterName, setMasterName] = useState("");
  const [masterSource, setMasterSource] = useState<ProductMasterSource>();
  const [masterCategoryHint,setMasterCategoryHint]=useState<DefaultProductCategory>();
  // Only a genuine new-item draft participates. Selecting even the current
  // blank option protects the user's category choice for this entire draft.
  const automaticCategory=useRef<{id:string;manual:boolean;composing:boolean}|undefined>(undefined);
  const [categoryAssist,setCategoryAssist]=useState(false);
  const masterRequest = useRef(0);
  const nameEdited = useRef(false);
  useEffect(() => () => { masterRequest.current++; }, []);
  const savedCategories = useLiveQuery(() => db.categories.toArray());
  const availableCategoryNames=useMemo(()=>[...(savedCategories??[]).map(category=>category.name),...products.map(product=>product.category)].filter(Boolean),[savedCategories,products]);
  const categories = Array.from(new Set([...availableCategoryNames,draft?.category??""].filter(Boolean))).sort((a,b)=>a.localeCompare(b,"ja"));
  const existingCategoryKeys = addingCategory ? new Set(availableCategoryNames.map(categoryKey)) : undefined;
  const categoryCandidates = existingCategoryKeys ? categoryExamples.filter(([name]) => !existingCategoryKeys.has(categoryKey(name))) : [];
  const draftScope = useRef("");
  const withProductName=useCallback((current:Product,name:string,knownCategories:readonly string[],hint?:DefaultProductCategory)=>{
    const state=automaticCategory.current;
    if(state?.id!==current.id||state.manual||draftScope.current!==listScope())return {...current,name};
    return {...current,name,category:state.composing?"":suggestedProductCategory(name,knownCategories,hint)};
  },[]);
  function protectCategory(id:string){const state=automaticCategory.current;if(state?.id===id){state.manual=true;setCategoryAssist(false);}}
  const categoryScopeCurrent=useCallback((scope:string,id:string)=>scope===listScope()&&draftScope.current===scope&&automaticCategory.current?.id===id&&!automaticCategory.current.manual&&!automaticCategory.current.composing,[]);
  const currentCategoryNames=useRef(availableCategoryNames);
  useLayoutEffect(()=>{currentCategoryNames.current=availableCategoryNames;},[availableCategoryNames]);
  const applyAutomaticCategory=useCallback((id:string,scope:string,name:string,category:DefaultProductCategory)=>{
    if(!categoryScopeCurrent(scope,id))return;
    set(current=>current?.id===id&&current.name===name&&!current.category&&categoryScopeCurrent(scope,id)?{...current,category:suggestedProductCategory(name,currentCategoryNames.current,category)}:current);
  },[categoryScopeCurrent]);
  const semanticCategories=useCategorySuggestions(draft?.id,draft?listScope():undefined,draft?.name??"",Boolean(draft&&categoryAssist&&!draft.category&&!busy&&!addingCategory),categoryScopeCurrent,applyAutomaticCategory);
  const semanticCategoryNames=draft&&!draft.category?[...new Set(semanticCategories.map(category=>suggestedProductCategory(draft.name,availableCategoryNames,category)).filter(Boolean))]:[];
  const [photoKind, setPhotoKind] = useState<"photo" | "emoji">("photo");
  const [background, setBackground] = useState<(BackgroundEditorSession & { productId: string; scope: string; original: string })>();
  const backgroundPermission = useShared(backgroundWriteAllowed);
  const online = useSyncExternalStore(subscribeNetwork, networkOnline, serverNetworkOnline);
  const canEditBackground = backgroundPermission && (!remoteId || online);
  const inventoryWritable=inventoryAvailable&&backgroundPermission&&(!remoteId||online);
  const lowStockCount=useMemo(()=>inventoryAvailable&&catalogConfirmed?products.filter(isLowStock).length:0,[products,inventoryAvailable,catalogConfirmed]);
  function inventoryCurrent(scope:string) {
    const state=useShared.getState();
    return scope===listScope()&&backgroundWriteAllowed(state)&&(!remoteId||
      navigator.onLine&&state.account?.inventoryManagement===true);
  }
  async function openInventory() {
    if(!inventoryWritable||busy)return;
    const scope=listScope();
    try{
      await prepareNavigation("inventory:home",()=>loadInventoryDraft(),value=>{
        returnView.current={top:getPageScrollPosition(),scope,database:db,preview:captureBackListGeometry(listPane.current)};
        setInventoryScreen({scope,draft:value});
      },()=>inventoryCurrent(scope));
    }catch(error){fail(error);}
  }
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
  const taxPreference=useRef<{id:string;scope:LastProductTaxScope|undefined}|undefined>(undefined);
  const photoChanged = useRef(false);
  const changePhoto = (value: string) => { photoChanged.current = true; image(value); };
  function chooseEmoji(value: string) {
    if (!draft || busy || draftScope.current !== listScope()) return false;
    try {
      photoRequest.current++;
      changePhoto(emojiPhoto(value,productWebP));
      setPhotoKind("emoji");
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  }

  const open = useCallback(async (p: Product, existing = false, photo = "", guard?: () => boolean, suggestCategory=false) => {
    const scope = listScope();
    photoRequest.current++;
    masterRequest.current++;
    nameEdited.current = false;
    setMasterStatus("");
    setMasterName("");
    setMasterSource(undefined);
    setMasterCategoryHint(undefined);
    const current=()=>scope===listScope()&&(!guard||guard());
    return prepareNavigation("product:"+p.id,async()=>{
      const [productImage,qrImage,preference]=await Promise.all([existing?db.productImages.get(p.id).then(v=>v?.src??""):Promise.resolve(photo),QR.toDataURL(p.id,{margin:4,scale:6}),suggestCategory&&!existing?captureLastProductTaxScope():Promise.resolve(undefined)]);
      return {productImage,qrImage,preference};
    },({productImage,qrImage,preference})=>{
      draftScope.current = scope;
      automaticCategory.current=suggestCategory&&!existing?{id:p.id,manual:false,composing:false}:undefined;
      setCategoryAssist(suggestCategory&&!existing);
      initialPhoto.current = productImage;
      photoChanged.current = !existing && !!productImage;
      image(productImage);
      setPhotoKind("photo");
      setBackground(undefined);
      code(qrImage);
      taxPreference.current=suggestCategory&&!existing?{id:p.id,scope:preference}:undefined;
      set(taxPreference.current?{...p,taxRate:readLastProductTax(preference,p.taxRate)}:p);

      editing(existing);
      setImagePicker(false);
      setAddingCategory(false);setNewCategory("");
    },current);
  }, [setPhotoKind, setBackground]);
  function openFromList(product: Product, existing = false) {
    returnView.current={top:getPageScrollPosition(),scope:listScope(),database:db,preview:captureBackListGeometry(listPane.current)};
    void open(product, existing,"",undefined,!existing).catch(error => {
      returnView.current = undefined;
      fail(error);
    });
  }
  const listPane=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const node=listPane.current,record=returnView.current;
    if((!draftId&&!inventoryScreen)||!node||!record?.preview)return;
    return registerBackListWitness(node,()=>record===returnView.current&&record.database===db&&record.scope===listScope()&&
      (!remoteId||(()=>{const state=useShared.getState();return state.active?.id===remoteId&&state.active.role!=="cashier"&&
        !state.offline&&!state.pendingCount&&!state.error&&!state.syncError&&!state.syncingInitial;})()));
  },[draftId,inventoryScreen]);
  const duplicateFromList = async (product:Product) => {
    if(busy||draft||inventoryScreen||!canDelete)return;
    const scope=listScope(), selectedDb=db;
    const returnRecord={top:getPageScrollPosition(),scope,database:selectedDb,preview:captureBackListGeometry(listPane.current)};
    const valid=()=>returnView.current===returnRecord&&Boolean(listPane.current&&activeBackSurface(listPane.current))&&scope===listScope()&&selectedDb===db&&(!remoteId||(()=>{
      const state=useShared.getState();
      return state.active?.id===remoteId&&state.active.role!=="cashier"&&!state.offline&&!state.pendingCount&&!state.error;
    })());
    returnView.current=returnRecord;
    try{
      const [fresh,photo]=await Promise.all([selectedDb.products.get(product.id),selectedDb.productImages.get(product.id)]);
      if(!valid())return;
      if(!fresh||fresh.deleted||fresh.updatedAt!==product.updatedAt)throw Error("商品が変更されました。商品一覧を確認してください");
      await open(copyProduct(fresh,products),false,photo?.src??"",valid);
    }catch(error){if(returnView.current===returnRecord){returnView.current=undefined;fail(error);}}
  };
  useEffect(()=>{
    if(!initialNew)return;
    let current=true;
    queueMicrotask(()=>{if(current)void open(blank(),false,"",()=>current,true).catch(fail).finally(()=>{if(current)onNewOpened?.();});});
    return()=>{current=false;};
  },[initialNew,onNewOpened,open]);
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
    setMasterCategoryHint(undefined);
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
      setMasterCategoryHint(candidate?.categoryHint);
      if (name && !nameEdited.current) set((p) => p?.id === draftId && p.scanCode === value.code && !p.name.trim() && !nameEdited.current ? withProductName(p,name,currentCategoryNames.current,candidate?.categoryHint) : p);
    }).catch(() => {
      if (request === masterRequest.current) setMasterStatus(navigator.onLine ? "error" : "offline");
    });
    return true;
  }, [products,withProductName]);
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
      if (!await open(product, false, "", guard,true) || !guard()) return;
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
    let operation:ReturnType<typeof pendingSaveView.begin>;
    let stop: (()=>void)|undefined;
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
      operation=pendingSaveView.begin(product.id);
      stop=startLoading("商品を削除中…");
      const catalogScope=authorizedCatalogScope();
      const settled=await remove(product.id, product.updatedAt);
      const publishProduct=await prepareConfirmedCatalogProduct(catalogScope,product.id);
      flushSync(()=>{
        publishProduct?.();
        pendingSaveView.finish(operation,settled);
        set(current=>current?.id===product.id?undefined:current);
        notify("商品を削除しました");
      });
    } catch (error) {
      // Remove only the exact journal a definitive server rejection retired;
      // genuine uncertainty stays available for explicit confirmation.
      flushSync(()=>pendingSaveView.finish(operation,definitivelyRejectedProductJournal(error)));
      fail(error);
    } finally {
      stop?.();
      wait(false);
    }
  }
  async function confirmPending(entry:PendingProductSave){
    if(busy)return;
    const operation=pendingSaveView.capture(entry.id);
    wait(true);
    const stop=startLoading("商品保存結果を確認中…");
    try{
      const catalogScope=authorizedCatalogScope();
      const preference=!entry.edit&&entry.rememberTax?await captureLastProductTaxScope():undefined;
      const settled=await confirmPendingProductSave(entry);
      rememberLastProductTax(preference,entry.item.taxRate);
      const publishProduct=await prepareConfirmedCatalogProduct(catalogScope,entry.id);
      flushSync(()=>{publishProduct?.();pendingSaveView.finish(operation,entry,settled);notify("商品保存結果を確認しました");});
    }catch(error){fail(error);}
    finally{stop();wait(false);}
  }
  async function discardPending(entry:PendingProductSave){
    if(busy)return;
    const operation=pendingSaveView.capture(entry.id);
    wait(true);
    try{
      if(await discardUncertainProductInput(entry,current=>confirmAction((current?`共有店舗の現在の商品：${current.name} ・ ${productPrice(current.price,current.taxRate)}`:"共有店舗にこの商品IDは見つかりません。")+"\n保留中の入力だけを破棄しますか？ 共有店舗の商品は変更しません。通信遅延で後から反映される可能性があるため、再度商品一覧をご確認ください。")))
        flushSync(()=>{pendingSaveView.finish(operation,entry);notify("保留入力を破棄しました");});
    }catch(error){fail(error);}
    finally{wait(false);}
  }
  const trulyEmpty=products.length===0&&catalogConfirmed&&(!remoteId||sharedSnapshot?.shop.id===remoteId)&&pendingSaves.length===0&&pendingSaveView.ready;
  // Keep the actual list, including its decoded thumbnails and search index,
  // mounted behind the detail. Hidden+inert means no duplicate interactive
  // controls, and the parent retains its existing authorized catalog gate.
  const listVisible=!draft&&!inventoryScreen;
  const list=(
      <div ref={listPane} className="product-list-layout" hidden={!listVisible} inert={!listVisible} data-back-retained={!listVisible&&returnView.current?.preview&&returnView.current.scope===listScope()?JSON.stringify(returnView.current.preview):undefined}>
        {!trulyEmpty&&<Button className="product-list-create" onClick={() => openFromList(blank())}>
          <Plus />
          商品を登録
        </Button>}
        {lowStockCount>0&&<Button type="button" variant="outline" className="product-low-stock-alert" onClick={()=>{
          setCategoryFilter(undefined);setQuery("");setStock("low");setPage(0);scrollToPageTop();
        }}><Bell size={25} aria-hidden="true"/><span><strong>在庫が少ない商品があります</strong><small>設定した数以下の商品：{lowStockCount.toLocaleString("ja-JP")}件</small></span><ChevronRight size={18} aria-hidden="true"/></Button>}
        {listVisible&&!!pendingSaves.length&&<section className="stack" role="status">
          <h2>商品保存結果の確認が必要です</h2><p>保存結果が未確定の商品が {pendingSaves.length} 件あります。同じ商品番号・入力内容で結果を確認します。新規登録を繰り返さないでください。</p>
          {pendingSaves.map(entry=><div className="stack" key={entry.id}><strong>{entry.item.name}</strong>
            <Button disabled={busy} onClick={()=>void confirmPending(entry)}>商品保存結果を確認</Button>
            <Button variant="outline" disabled={busy} onClick={()=>void discardPending(entry)}>現在の商品を確認して保留入力を破棄</Button>
          </div>)}
        </section>}
        <section className="product-list-card">
        {inventoryAvailable&&<div className="product-list-inventory-header"><h2>商品一覧</h2><Button type="button" variant="outline" disabled={!inventoryWritable||busy}
          onClick={()=>void openInventory()}><Package size={18} aria-hidden="true"/>在庫管理</Button></div>}
        {inventoryAvailable&&!inventoryWritable&&<small>在庫管理は同期・通信の確認後に利用できます。</small>}
        {products.length>0&&<small className="search-focus-hide">市販のバーコードも使えます。</small>}
        {trulyEmpty ? <div className="pos-empty-guide"><GuideArt name="first-guide/product"/><h2>まずは商品を登録しましょう</h2><p>商品名と価格を登録すると、レジや値札・QRコードで使えます。</p><Button type="button" onClick={()=>openFromList(blank())}><Plus/>商品を登録</Button></div> : <List
          products={products}
          compactRows
          semanticEnabled={listVisible}
          category={categoryFilter}
          sort={sort}
          categories={categories}
          stock={stock}
          lowStockAvailable={inventoryAvailable}
          onFiltersChange={filters => { setCategoryFilter(filters.category);setStock(filters.stock);setSort(filters.sort);setPage(0); }}
          scrollToTop
          query={query}
          onQueryChange={value => {  setQuery(value); setPage(0); }}
          page={page}
          onPageChange={setPage}
          onDelete={canDelete ? deleteProduct : undefined}
          onDuplicate={canDelete&&!busy&&listVisible ? p=>void duplicateFromList(p) : undefined}
          select={(p) => {if(!busy)openFromList(p, true);}}
        />}
        {(canBulkImport || canSharedExport) && (
          <details className="product-csv-actions">
            <summary>商品の一括登録・保存（CSV）</summary>
            <p>
              商品番号,商品名,価格,在庫,カテゴリー,ID,読取コード,税率,原価,メモ{inventoryAvailable?",通知する数":""}（UTF-8）
              <br />
              在庫の空欄は管理なし、原価の空欄は未設定。{inventoryAvailable&&"通知する数の空欄は通知なし。"}{canBulkImport && "同じIDは上書きします。"}
              {remoteId && canBulkImport && <>
                <br />最大10,000件・約4MB。内容を確認してからまとめて登録します。
              </>}
              {remoteId && canSharedExport && <>
                <br />最後にクラウドから取得したすべての商品を保存します。絞り込みやページにかかわらず出力します。
              </>}
            </p>
            {canBulkImport && <><h3>ファイルから商品をまとめて登録</h3><small>最初は入力用CSVの見出しを保存し、例：商品名「クッキー」、価格100 のように入力してください。商品IDは既存商品の上書きに使う識別欄で、商品番号とは別です。</small>
            <Button type="button" variant="outline" disabled={busy} onClick={()=>download(new Blob(["\uFEFF商品名,価格,在庫,カテゴリー,ID,読取コード,税率,原価,メモ"+(inventoryAvailable?",通知する数":"")+"\r\n"],{type:"text/csv;charset=utf-8"}),"商品登録テンプレート.csv")}>入力用CSVを保存</Button><input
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
            /></>}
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
  if(inventoryScreen)return <>{list}<InventoryScreen key={inventoryScreen.scope} products={products}
    initialDraft={inventoryScreen.draft} canWrite={inventoryWritable&&inventoryCurrent(inventoryScreen.scope)}
    current={()=>inventoryCurrent(inventoryScreen.scope)}
    onBack={()=>setInventoryScreen(undefined)}/></>;
  if(!draft)return <>{list}</>;
  const p=draft;
  return (<>{list}
    <form
      ref={attachProductForm}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        wait(true);
        const operation=pendingSaveView.capture(p.id);
        const stop = startLoading("商品を保存中…");
        try {
          const f = new FormData(e.currentTarget);
          if (addingCategory && !String(f.get("newCategory")).trim())
            throw Error("カテゴリー名を入力してください");
          const catalogScope=authorizedCatalogScope();
          const changedImage=photoChanged.current && (!edit || src !== initialPhoto.current) ? src : undefined;
          // Recheck negotiated capability and current store after asynchronous
          // encoding. Old backends get JPEG, unchanged existing photos stay untouched.
          let upload=changedImage?await prepareProductImageUpload(changedImage,Boolean(remoteId&&useShared.getState().account?.productImageWebP===true)):changedImage;
          if(upload?.startsWith("data:image/webp;")&&(!remoteId||useShared.getState().account?.productImageWebP!==true))upload=await prepareProductImageUpload(upload,false);
          if(draftScope.current!==listScope())throw Error("店舗または権限を確認し、開き直してください");
          const preference=!edit&&taxPreference.current?.id===p.id?taxPreference.current:undefined;
          const settled=await save(
            {
              ...p,
              name: String(f.get("name")),
              category: addingCategory
                ? (categories.find(name=>categoryKey(name)===categoryKey(String(f.get("newCategory"))))??String(f.get("newCategory")).trim())
                : p.category,
              price: Number(f.get("price")),
              ...(canUseDetails ? { cost: parseProductCost(String(f.get("cost") ?? "")), memo: String(f.get("memo") ?? "") } : {}),
              taxRate: p.taxRate,
              stock: p.stock === null ? null : Number(f.get("stock")),
              ...(inventoryAvailable ? { lowStockThreshold:p.stock===null||String(f.get("lowStockThreshold")??"")===""?null:Number(f.get("lowStockThreshold")) } : {lowStockThreshold:undefined}),
            },
            edit,
            upload,
            preference?true:undefined,
          );
          rememberLastProductTax(preference?.scope,p.taxRate);

          const publishProduct=await prepareConfirmedCatalogProduct(catalogScope,p.id);
          masterRequest.current++;
          // Commit the settled journal projection and list together, while
          // the operation overlay is still active. The stale LiveQuery can
          // never reveal the recovery card between these frames.
          flushSync(()=>{
            publishProduct?.();
            pendingSaveView.finish(operation,settled);
            set(undefined);
            notify("商品を保存しました");
          });
        } catch (e) {
          if(e instanceof ProductSaveUncertain){
            const entry=await db.pendingProductSaves.get(p.id).catch(()=>undefined);
            if(entry)recoverOperation(e,async()=>{
              const currentCatalogScope=authorizedCatalogScope();
              const preference=!entry.edit&&entry.rememberTax?await captureLastProductTaxScope():undefined;
              const settled=await confirmPendingProductSave(entry);
              rememberLastProductTax(preference,entry.item.taxRate);
              const publishProduct=await prepareConfirmedCatalogProduct(currentCatalogScope,entry.id);
              flushSync(()=>{
                publishProduct?.();
                pendingSaveView.finish(operation,entry,settled);
                set(undefined);
                notify("商品保存結果を確認しました");
              });
            });
            else fail(e);
          }else{
            pendingSaveView.finish(operation,definitivelyRejectedProductJournal(e));
            fail(e);
          }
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

        <div className="product-code-card" aria-label="商品コード" role="group">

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
                  setMasterCategoryHint(undefined);
                  setMasterStatus("");
                  set({ ...p, scanCode: null });
                }}>商品コードを外す</button>
              </div>
            )}
          </div>
        <label>
          商品名 <RequiredMark />
          <ClearableInput
            name="name"
            required
            maxLength={100}
            value={p.name}
            loading={masterStatus === "loading"}
            onCompositionStart={()=>{
              nameEdited.current=true;
              const state=automaticCategory.current;
              if(state?.id===p.id){state.composing=true;setCategoryAssist(false);if(!state.manual)set(current=>current?.id===p.id?{...current,category:""}:current);}
            }}
            onCompositionEnd={event=>{
              const state=automaticCategory.current;if(state?.id===p.id){state.composing=false;if(!state.manual)setCategoryAssist(true);}
              nameEdited.current=true;
              const name=event.currentTarget.value;
              set(current=>current?.id===p.id?withProductName(current,name,availableCategoryNames):current);
            }}
            onValueChange={(name) => {
              nameEdited.current = true;
              set(current=>current?.id===p.id?withProductName(current,name,availableCategoryNames):current);
            }}
            placeholder="例：手作りクッキー"
          />
        </label>
        <span className="sr-only" role="status">{masterStatus === "loading" ? "商品情報を探しています…" : ""}</span>
        {masterStatus && masterStatus !== "loading" && (
          <div className="productMasterStatus" aria-live="polite">
            {masterStatus === "manual" ? "店舗独自のバーコード等は商品名を手入力してください。" :
              masterStatus === "offline" ? "オフラインのため、商品名を手入力してください。" :
              masterStatus === "error" ? "商品情報を見つけられませんでした。商品名を手入力してください。" :
              masterStatus === "missing" ? p.scanCode && (
                <a className="productMasterSearch" href={`https://www.google.com/search?q=${encodeURIComponent(p.scanCode)}`}
                  target="_blank" rel="noopener noreferrer">
                  <Search size={17} aria-hidden="true" /> <span>{p.scanCode} で検索</span>
                  <ExternalLink size={14} aria-hidden="true" />
                </a>
              ) : <>
                {p.name !== masterName && (
                  <div className="productMasterCandidate">
                    <p>バーコードから見つかった商品名</p>
                    <button type="button" disabled={busy} className="productMasterApply"
                      onClick={() => {
                        nameEdited.current = true;
                        set(current => current?.id === p.id ? withProductName(current,masterName,availableCategoryNames,masterCategoryHint) : current);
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
          codeFields={null}
          taxField={<label>
          税込価格の税率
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
        {inventoryAvailable&&p.stock!==null&&<div className="product-low-stock-field">
          <h3>在庫の通知</h3>
          <label>通知する数（点）
            <ClearableInput name="lowStockThreshold" inputMode="numeric" pattern="[0-9]{1,8}" placeholder="未設定"
              defaultValue={p.lowStockThreshold==null?"":String(p.lowStockThreshold)}/>
          </label>
          <small>在庫が設定した数以下になると商品一覧でお知らせします。空欄は通知なし、0は在庫切れをお知らせします。</small>
        </div>}
            <div className="product-code-number">
              <span>商品番号</span>
              {p.productNumber !== undefined
                ? <strong>No.{formatProductNumber(p.productNumber)}</strong>
                : <small>保存時に自動付与</small>}
            </div>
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
                const photo = await resizeProductPhoto(file,productWebP);
                if (request === photoRequest.current && scope === draftScope.current && scope === listScope()) { changePhoto(photo); setPhotoKind("photo"); }
              } catch {
                if (request === photoRequest.current)
                  notify("写真を読み込めません。JPEG、PNG、WebPを選んでください");
              } finally {
                stop();
                if (request === photoRequest.current) wait(false);
              }
            }}
          />
          {src ? (
            <div className="product-image-card">
              <div className="product-image-preview">
                <SkeletonImage src={src} alt="商品画像プレビュー" />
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
          <span>カテゴリー {categoryAssist&&p.category&&<small>（自動候補・変更可）</small>}</span>
          <select
            aria-label="カテゴリー"
            value={addingCategory ? "new" : "category:" + p.category}
            onPointerDown={()=>protectCategory(p.id)}
            onKeyDown={event=>{if(event.key!=="Tab"&&event.key!=="Escape"&&event.key!=="Shift"&&event.key!=="Control"&&event.key!=="Alt"&&event.key!=="Meta")protectCategory(p.id);}}
            onChange={(e) => {
              protectCategory(p.id);
              setAddingCategory(e.target.value === "new");setNewCategory("");
              if (e.target.value !== "new")
                set({
                  ...p,
                  category: e.target.value.slice("category:".length),
                });
            }}
          >
            <option value="category:">カテゴリーなし</option>
            {semanticCategoryNames.length>0&&<optgroup label="商品名からの候補（自動選択なし）">{semanticCategoryNames.map(name=><option key={name} value={"category:"+name}>{name}</option>)}</optgroup>}
            {categories.filter(name=>!semanticCategoryNames.includes(name)).map((name) => (
              <option key={name} value={"category:" + name}>
                {name}
              </option>
            ))}
            <option value="new">新しいカテゴリーを追加</option>
          </select>
        </label>
        {categoryAssist&&!busy&&!addingCategory&&semanticCategoryNames.length>0&&<div className="category-assist" role="group" aria-label="商品名からのカテゴリー候補">
          <small>候補</small>
          {semanticCategoryNames.map(name=><button key={name} type="button" onClick={()=>{
            if(!categoryScopeCurrent(draftScope.current,p.id))return;
            protectCategory(p.id);setAddingCategory(false);setNewCategory("");
            set(current=>current?.id===p.id&&current.name===p.name&&draftScope.current===listScope()?{...current,category:name}:current);
          }}>{name}</button>)}
        </div>}
        {addingCategory && (
          <div className="stack">
            <label>新しいカテゴリー名 <RequiredMark /><ClearableInput name="newCategory" required value={newCategory} onValueChange={setNewCategory}/></label>
            {categoryCandidates.length > 0 && <>
            <h3>カテゴリーの候補</h3><small>候補を選ぶか、好きな名前に変更できます。</small>
            <div className="category-example-grid">{categoryCandidates.map(([name,example,Icon],index)=><button key={name} type="button" aria-pressed={newCategory===name} onClick={()=>setNewCategory(name)}><span className="category-example-icon" data-color={index%3}><Icon size={22} aria-hidden="true"/></span><span className="category-example-text"><strong>{name}{newCategory===name&&<Check size={16}/>}</strong><small>{example}</small></span></button>)}</div>
            </>}
          </div>
        )}
        <Button className="product-save-action" disabled={busy}>保存する</Button>
        <div className="row">
          <SkeletonImage width={124} height={124} style={{ maxWidth: 124 }} src={qr} alt="商品QR" />
          <small>{p.id}</small>
        </div>
        {edit && (
          <div className="row">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => guardProductForm(() => {
                void open(copyProduct(p,products), false, src).then(() => setPhotoKind(photoKind));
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
    </form></>
  );
}
function copyProduct(product:Product,products:Product[]) {
  const names=new Set(products.map(p=>productNameKey(p.name)));
  let index=1,name:string;
  do {
    const suffix=index===1?"（コピー）":`（コピー ${index}）`;
    name=product.name.slice(0,100-suffix.length)+suffix;
    index++;
  }while(names.has(productNameKey(name)));
  return {...product,...stampCopy(),name,scanCode:null};
}
function stampCopy() {
  const { id, createdAt, updatedAt } = blank();
  return { id, createdAt, updatedAt };
}
