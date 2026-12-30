import {friendlyBusinessMessage,isFriendlyBusinessMessage} from "./public-error-language";
import { isStorageQuotaError } from "./device-storage";
import { isNavigationInterruption } from "./page-lifecycle";
import { posBrowserMonitoringEnabled, shouldReportHandledError } from "./pos-error-monitoring";
import { publicBusinessMessages } from "./public-error-messages";

const generic = "操作を完了できませんでした。もう一度お試しください。";
const storageFailure = "端末の保存容量が不足しています。空き容量を確保してからもう一度お試しください。";
const databaseFailure = "保存されたデータを読み込めませんでした。画面を確認してからもう一度お試しください。";
const networkFailure = "通信状況を確認してから、もう一度お試しください。";

function detail(error: unknown): { name: string; message: string } {
  if (typeof error === "string") return {name:"",message:error};
  if (error && typeof error === "object") {
    try {
      const e = error as {name?:unknown;message?:unknown};
      return {name:typeof e.name==="string"?e.name:"",message:typeof e.message==="string"?e.message:""};
    } catch { /* Untrusted object; never stringify it. */ }
  }
  return {name:"",message:""};
}

/** Render an error only through this boundary. Unknown English or Japanese
 * exception text is never reflected, nor is a stack, query, ID or URL.
 * fallback must be a fixed, source-controlled Japanese operation message. */
export function publicErrorMessage(error: unknown, fallback = generic): string {
  const {name,message} = detail(error);
  if(!publicBusinessMessages.has(fallback)&&!isFriendlyBusinessMessage(fallback))fallback=generic;
  if (isStorageQuotaError(error)) return storageFailure;
  // Exact text of approved validation, permission, conflict and API errors.
  if (publicBusinessMessages.has(message)||isFriendlyBusinessMessage(message)) return friendlyBusinessMessage(message);
  // Bounded, structured service messages for quota and diagnostic stage ONLY.
  if (/^本日の[0-9]{1,6}問に達しました(?:。日本時間の翌日にお試しください)?$/.test(message) ||
      /^現在利用できません（H0[1-8]）。操作マニュアルをご覧ください$/.test(message)) return message;
  // Existing stock errors contained a product name. Keep the business reason
  // but do not reflect a raw prefix from a device or server response.
  if (message.endsWith(" の在庫が不足しているため返品を取り消せません")) return "在庫が不足しているため返品を取り消せません";
  if (message.endsWith(" の在庫が不足しています")) return "在庫が不足しています";
  if (message.endsWith(" は現在利用できません")) return "現在利用できない商品があります";
  // UnknownError is a possible IndexedDB interruption, not proven corruption.
  // Keep explicitly contextual recovery instructions on screens with retry.
  if (fallback !== generic) return friendlyBusinessMessage(fallback);
  if (["UnknownError","TransactionInactiveError","PrematureCommitError","InvalidStateError","DataError","DataCloneError","VersionError","AbortError"].includes(name)) return databaseFailure;
  if (name==="NetworkError" || name==="TimeoutError" || (name==="TypeError" && /^(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|Network request failed)$/i.test(message))) return networkFailure;
  return generic;
}

/** Only for catch/operation handlers, not render paths. Existing beforeSend
 * and transport strip all free-form exception details; only error class and
 * deployed stack position survive. Navigation cancellation is not an incident. */
const safeTypes = new Set(["Error","TypeError","ReferenceError","RangeError","SyntaxError","QuotaExceededError","UnknownError","InvalidStateError","VersionError","DataError","TransactionInactiveError","PrematureCommitError","NotReadableError","OperationError","ConstraintError","ReadOnlyError","DataCloneError","AbortError","NotAllowedError","NotFoundError","SecurityError","NetworkError","TimeoutError"]);
export function maskedErrorType(error: unknown): string {
  const {name}=detail(error);
  return safeTypes.has(name)?name:"Error";
}
export function reportPublicError(error: unknown): void {
  if (isNavigationInterruption(error)) return;
  if (posBrowserMonitoringEnabled() && shouldReportHandledError(error)) {
    void import("@sentry/nextjs").then(Sentry => {
      Sentry.captureException(error, { tags: { pos_source: "handled" } });
    }).catch(() => undefined);
  }
}
