// Only the dedicated bundled entry installs this adapter, before loading POS.
// Existing synchronous scope checks use a random local handle on native.
// Resolve that handle only at the authenticated transport boundary.
export interface NativePlatform {
  bearer(handle: string): string;
  saveSession(token: string, previous: string | null): Promise<string>;
  clearSession(): Promise<void>;
  login(verifier: string, challenge: string): Promise<void>;
  approval(): { verifier: string; nonce: string } | undefined;
  finishApproval(): void;
  shareFile(blob: Blob, name: string): Promise<void>;
  shareText(text: string): Promise<void>;
}
export let native: NativePlatform | undefined;
export function installNative(platform: NativePlatform) {
  if (native) throw Error("初期化済みです");
  native = platform;
}
export const bearer = (handle: string) =>
  native ? native.bearer(handle) : handle;
