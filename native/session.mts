import { clearHelp, loginHelp, receiveHelp, helpProof } from "./help.mts";
import {
  KeychainAccess,
  SecureStorage,
} from "@aparajita/capacitor-secure-storage";
import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { logoutBlocked } from "../lib/logout-state";
import { installNative } from "../lib/platform";
import { shareFile, shareText } from "./share.mts";

const key = "pos.session";
const proof = /^[0-9a-f]{64}$/;
const resumeKey="pos-native-ui-resume-v1",resumeMarker="pos.resume.available";
let resumeWrite=Promise.resolve(),resumeSequence=0;
function saveResumeCheckpoint(value:string|undefined){
  const sequence=++resumeSequence;
  // Remove the non-sensitive presence marker synchronously on invalidation.
  // A delayed previous write cannot publish it again after logout/revocation.
  if(value===undefined)localStorage.removeItem(resumeMarker);
  resumeWrite=resumeWrite.catch(()=>{}).then(async()=>{
    if(sequence!==resumeSequence)return;
    if(value===undefined){await SecureStorage.remove(resumeKey,false).catch(()=>{});return;}
    await SecureStorage.set(resumeKey,value,false,false,KeychainAccess.whenUnlockedThisDeviceOnly);
    if(sequence===resumeSequence)localStorage.setItem(resumeMarker,"1");
  });
  return resumeWrite;
}

type Attempt = {
  verifier: string;
  challenge: string;
  expires: number;
  nonce?: string;
};
let pending: Attempt | undefined;
let credential: { handle: string; token: string } | undefined;

export async function authorizeDevice() {
  async function readResumeCheckpoint(){
    if(localStorage.getItem(resumeMarker)!=="1")return undefined;
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      // Optional restoration cannot hold the splash indefinitely if device
      // secure storage is temporarily unavailable (e.g. screen locked).
      const stored=await Promise.race([SecureStorage.get(resumeKey,false,false),new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),1000);})]);
      return typeof stored==="string"?stored:null;
    }catch{return null;}
    finally{clearTimeout(timer);}
  }
  const resumeRead=readResumeCheckpoint();
  const handle = localStorage.getItem(key);
  if (handle) {
    const token = await SecureStorage.get(handle, false, false);
    if (typeof token !== "string" || !proof.test(token))
      throw Error("認証情報を確認できません");
    credential = { handle, token };
  }
  // Only accept a short-lived response to an in-process, user-initiated login.
  // A process restart, unrelated deep link or duplicate must not sign in.
  await App.addListener("appUrlOpen", ({ url }) => {
    if (receiveHelp(url)) return;
    const match =
      /^com\.neglegere\.pos:\/\/login#([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(
        url,
      );
    if (
      !match ||
      !pending ||
      pending.nonce ||
      pending.challenge !== match[1] ||
      pending.expires <= Date.now() ||
      logoutBlocked() ||
      localStorage.getItem(key)
    )
      return;
    pending.nonce = match[2];
    void Browser.close().catch(() => {}); // Android closes the Custom Tab via back.
    window.dispatchEvent(new Event("pos:native-resume"));
  });
  const resumeCheckpoint=await resumeRead;
  installNative({
    editorClient: Capacitor.getPlatform() === "ios" ? "ios" : "android",
    resumeCheckpoint,saveResumeCheckpoint,
    loginHelp,
    helpProof,
    shareFile,
    shareText,
    bearer(handle) {
      if (
        !credential ||
        credential.handle !== handle ||
        handle !== localStorage.getItem(key)
      )
        throw Error("ログイン状態が変更されました");
      return credential.token;
    },
    async saveSession(token, previous) {
      if (
        !proof.test(token) ||
        previous ||
        localStorage.getItem(key) ||
        logoutBlocked()
      )
        throw Error("ログイン状態が変更されました");
      const handle = "session-" + crypto.randomUUID();
      await SecureStorage.set(
        handle,
        token,
        false,
        false,
        KeychainAccess.whenUnlockedThisDeviceOnly,
      );
      if (localStorage.getItem(key) || logoutBlocked()) {
        await SecureStorage.remove(handle, false);
        throw Error("ログイン状態が変更されました");
      }
      clearHelp();
      credential = { handle, token };
      pending = undefined;
      return handle;
    },
    async clearSession() {
      clearHelp();
      void saveResumeCheckpoint(undefined).catch(()=>{});
      const handle = localStorage.getItem(key);
      localStorage.removeItem(key);
      credential = undefined;
      pending = undefined;
      if (handle) await SecureStorage.remove(handle, false);
    },
    async login(verifier, challenge) {
      if (localStorage.getItem(key) || logoutBlocked())
        throw Error("ログイン状態が変更されました");
      pending = { verifier, challenge, expires: Date.now() + 300000 };
      localStorage.setItem("pos.until", String(pending.expires));
      try {
        await Browser.open({
          url: "https://neglegere.com/api/pos/approve?native=" + challenge,
        });
      } catch (error) {
        pending = undefined;
        throw error;
      }
    },
    approval() {
      if (!pending?.nonce || pending.expires <= Date.now()) return;
      return { verifier: pending.verifier, nonce: pending.nonce };
    },
    finishApproval() {
      pending = undefined;
    },
  });
}
