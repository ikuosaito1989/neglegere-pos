// Only the dedicated bundled entry installs this adapter, before loading POS.
// Existing synchronous scope checks use a random local handle on native.
// Resolve that handle only at the authenticated transport boundary.
export interface NativePlatform {
  editorClient: "ios" | "android";
  resumeCheckpoint?: string | null;
  saveResumeCheckpoint(value:string|undefined):Promise<void>;
  bearer(handle: string): string;
  saveSession(token: string, previous: string | null): Promise<string>;
  clearSession(): Promise<void>;
  helpProof(): string | undefined;
  loginHelp(): Promise<void>;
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

// Keep the legacy Web fragment byte-for-byte compatible. The editor maps the
// platform name to a fixed parent and still checks the source and session.
export function editorFragment(session: string) {
  return (
    "#session=" +
    encodeURIComponent(session) +
    (native ? "&app=" + native.editorClient : "")
  );
}
