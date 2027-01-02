/** Required access-boundary inventory. A new schema field fails type-check
 * until explicitly mapped to an allowed projection or excluded with a reason.
 * Database tables are additionally enumerated in a test against Dexie. */
import type {Product,Sale,Item,Refund,PaymentQr,Photo} from "./db";
import type {InventoryMovement} from "./inventory-model";
import type {CashSession,CashMovement,CashSummary,CashTotals} from "./cash-model";
import type {ReceiptRecord,ReceiptFields} from "./receipt-model";
import type {StoreProfile,StoreProfileRecord} from "./store-profile-model";
import type {Account,SharedShop} from "./shared";
import type {Table} from "dexie";
import type {db} from "./db";
type Coverage<T> = {[K in keyof T]-?:string};
const identifier="excluded: internal identifier, not a semantic query column";
const note="excluded: free text may contain private data; presence only";
const auth="excluded: authorization/session/internal synchronization field";
const feature="excluded: deployment compatibility flag, not a business fact";
const snapshot="excluded: duplicate/internal snapshot field; use verified canonical projection";
export const productCoverage={
 id:identifier,createdAt:"products.created_date",updatedAt:"products.updated_date (fallback only)",productUpdatedAt:"products.updated_date",
 productNumber:"products.product_number",deleted:"excluded: tombstones; active products only",
 name:"products.name",scanCode:"products.barcode_registered (presence, not arbitrary code)",price:"products.price",
 stock:"products.stock / stock_managed",lowStockThreshold:"products.low_stock_threshold / low_stock",taxRate:"products.tax_rate",cost:"products.cost / gross_profit / cost_rate / gross_margin_rate",memo:note+" (memo_present)",category:"products.category",
} satisfies Coverage<Product>;
export const inventoryMovementCoverage={
 id:identifier,productId:identifier,productName:"inventory_movements.name",productNumber:"inventory_movements.product_number",
 kind:"inventory_movements.kind",reason:"inventory_movements.reason (reason enum only)",before:"inventory_movements.before",after:"inventory_movements.after",delta:"inventory_movements.delta",
 createdAt:"inventory_movements.date / month / weekday / hour / clock",actor:"inventory_movements.cashier (business display name)",operationId:identifier,
} satisfies Coverage<InventoryMovement>;
export const saleCoverage={
 id:identifier,createdAt:"sales.date / clock",updatedAt:"sales cancellation date when void",
 cashier:"sales.cashier",cashPayment:"sales.cash_payment",total:"sales.net_amount / sale_amount",
 paid:"sales.paid_amount / change_amount",discount:"sales.discount_amount",cartDiscount:"sales.discount_amount (recorded total; no guessed specification)",
 memo:note+" (memo_present)",discountReason:note+" (discount_reason_present)",method:"sales.payment",
 void:"sales.event",refunds:"sales/sale_lines/refunds",offlineSyncedAt:auth,offlineStockReview:auth,
} satisfies Coverage<Sale>;
export const itemCoverage={
 id:identifier,createdAt:snapshot,updatedAt:snapshot,saleId:identifier,productId:identifier,adHoc:"sale_lines.unregistered_item",
 productNumber:"sale_lines.product_number",name:"sale_lines.name",taxRate:"sale_lines.tax_rate",price:"sale_lines.price",
 cost:"sale_lines.cost / known_sales_amount / cogs_amount / gross_profit_amount / unknown_cost_amount / unknown_cost_count (recorded sale-time unit cost only)",quantity:"sale_lines.net_quantity/sale_quantity/refund_quantity",
 tracked:"sale_lines.stock_managed",net:"sale_lines.net_amount",lineDiscount:"sale_lines.line_discount_amount (total allocated reduction)",
} satisfies Coverage<Item>;
export const refundCoverage={
 id:identifier,createdAt:"refunds.date / clock",cancelledAt:"refunds.cancelled_date / status",signed:"refunds.signed (owner only, presence)",
 returnDate:"refunds.date",restock:"refunds.restocked",lines:"refunds.amount / quantity / sale_lines refund events",
} satisfies Coverage<Refund>;
export const cashSessionCoverage={
 id:identifier,openedAt:"cash_sessions.opened_date / opened_clock",openedBy:"cash_sessions.opened_by",opening:"cash_sessions.opening_amount",
 baseline:snapshot,close:"cash_sessions close fields (owner only)",
} satisfies Coverage<CashSession>;
const cashCloseCoverage={
 at:"cash_sessions.close_date / close_clock",by:"cash_sessions.closed_by",actual:"cash_sessions.actual_amount",
 summary:"cash_sessions closing summary",difference:"cash_sessions.difference",
} satisfies Coverage<NonNullable<CashSession["close"]>>;
const cashTotalsCoverage={sales:"cash_sessions.cash_sales",returns:"cash_sessions.cash_returns",returnCancellations:"cash_sessions.cash_return_cancellations"} satisfies Coverage<CashTotals>;
export const cashSummaryCoverage={...cashTotalsCoverage,deposits:"cash_sessions.deposits",withdrawals:"cash_sessions.withdrawals",expected:"cash_sessions.expected_amount"} satisfies Coverage<CashSummary>;
export {cashCloseCoverage};
export const cashMovementCoverage={
 id:identifier,sessionId:identifier,at:"cash_movements.date / clock",by:"cash_movements.cashier",kind:"cash_movements.movement",amount:"cash_movements.amount / net_amount",note:note+" (note_present)",
} satisfies Coverage<CashMovement>;
export const paymentCoverage={
 id:identifier,name:"payment_methods.name",createdAt:"payment_methods.created_date",updatedAt:"payment_methods.updated_date",src:"excluded: payment QR image bytes; never output",
} satisfies Coverage<PaymentQr>;
export const photoCoverage={id:"products.image_registered presence via primary key (legacy snapshot)",createdAt:snapshot,updatedAt:snapshot,src:"excluded: image bytes; never output"} satisfies Coverage<Photo>;
export const receiptCoverage={saleId:identifier,firstIssueId:identifier,issuedAt:"receipt_history.date / clock (authoritative first issuance)",fields:"excluded: receipt private text, no persisted reissue counts",scope:auth} satisfies Coverage<ReceiptRecord>;
export const receiptFieldsCoverage={kind:"excluded: server does not retain receipt kind",recipient:note,purpose:note,issuer:note,address:note,phone:note,registration:note} satisfies Coverage<ReceiptFields>;
export const profileCoverage={
 postalCode:"store_status.address_configured (presence only)",prefecture:"store_status.address_configured (presence only)",
 municipality:"store_status.address_configured (presence only)",townAddress:"store_status.address_configured (presence only)",
 building:"store_status.address_configured (presence only)",phone:"store_status.phone_configured (presence only)",registration:"store_status.tax_registration_configured (presence only)"
} satisfies Coverage<StoreProfile>;
export const profileRecordCoverage={name:"store_status.name",revision:auth,profile:"store_status safe presence fields"} satisfies Coverage<StoreProfileRecord>;
export const sharedShopCoverage={id:identifier,name:"store_status.name (selected store only)",source:auth,role:"store_status.role (current actor only)"} satisfies Coverage<SharedShop>;
export const accountCoverage={
 taxRateOne:feature,canManageStores:feature,cashClosing:feature,productScanCodes:feature,productDetails:feature,checkoutDiscounts:feature,
 adHocCheckout:feature,checkoutNotes:feature,offlineCheckout:feature,deltaSync:feature,batchProductImages:feature,productImageWebP:feature,targetedPayment:feature,
 renewOfflineGrant:feature,keysetSync:feature,productBulkImport:feature,refundSignatures:feature,receipts:feature,storeProfiles:feature,staffDisplayNames:feature,
 storageUsage:"store_status.data_bytes/image_bytes (current store only)",accountStorageUsage:"excluded: account-wide cross-store total is not selected-store data",
 accountHelpUsage:"excluded: account-wide quota; use chat UI or account settings, not store analysis",inventoryManagement:feature,owner:auth,name:"excluded: account personal name",identity:"excluded: owner private login identity (email, name, provider); account UI only, never passed to AI",
 stores:"selected store only; current store name and own role",members:"staff_members (owner only; selected store only)",invitations:"excluded: invitation codes/security and cross-store targets",
} satisfies Coverage<Account>;
export const memberCoverage={staff:identifier,role:"staff_members.role",name:"staff_members.display_name (business display name only)",store:auth,nameRevision:auth} satisfies Coverage<Account["members"][number]>;
export const invitationCoverage={id:auth,targets:auth,expires:auth,consumed:auth,revoked:auth} satisfies Coverage<Account["invitations"][number]>;

type DbTableName={[K in keyof typeof db]:typeof db[K] extends Table ? K : never}[keyof typeof db];
export const aiTableCoverage={
 products:"products",sales:"sales; refunds",saleItems:"sale_lines",categories:"categories",cashSessions:"cash_sessions (owner)",cashMovements:"cash_movements (owner)",paymentQrs:"payment_methods (metadata only)",
 receiptRecords:"excluded local cache with editable private fields; authoritative receipt_history reads authorized server metadata",
 productReadings:"excluded derived search index (products only)",productImages:"products.image_registered from primary keys only; image payload excluded",settings:"excluded actor/device-only preferences; use manual or settings",
 pendingSettingsSaves:"excluded not confirmed",pendingSales:"excluded pending; no analysis while unresolved",sharedImports:"excluded pending; no analysis while unresolved",
 sharedCache:auth,sharedSync:auth,sharedProofs:auth,sharedImageRefs:"products.image_registered from confirmed snapshot reference keys; cryptographic references and pending state excluded",refundSignatures:"excluded signatures; refund presence only, owner",
 cartDrafts:"excluded unfinished actor/device-only cart; not store-confirmed data",pendingProductSaves:"excluded not confirmed",
 inventoryMovements:"inventory_movements only for authorized current shared store via version-bound history API; local-only history excluded from cloud AI",
 inventoryDrafts:"excluded: unfinished inventory adjustments, local actor scope only",pendingInventoryAdjustments:"excluded: unconfirmed writes; no analysis while unresolved",
 reportLedger:"excluded derived index (canonical sales projection)",reportTotals:"existing safe cash / sales aggregate index",
} satisfies Record<DbTableName,string>;
