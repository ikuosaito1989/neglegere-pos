import { Browser } from "@capacitor/browser";
import { logoutBlocked } from "../lib/logout-state";

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
type Proof = {
  challenge: string;
  verifier: string;
  expires: number;
  session: string | null;
};
let pending: Proof | undefined;
let grant: (Proof & { ticket: string }) | undefined;
const current = (proof: Proof) =>
  proof.expires > Date.now() &&
  !logoutBlocked() &&
  proof.session === localStorage.getItem("pos.session");

export function clearHelp() {
  pending = grant = undefined;
}
export async function loginHelp() {
  clearHelp();
  const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    ),
  );
  pending = {
    verifier,
    challenge,
    expires: Date.now() + 300000,
    session: localStorage.getItem("pos.session"),
  };
  try {
    await Browser.open({
      url: "https://neglegere.com/api/pos/approve?help=" + challenge,
    });
  } catch (error) {
    pending = undefined;
    throw error;
  }
}
export function receiveHelp(url: string) {
  const match =
    /^com[.]neglegere[.]pos:\/\/login#help[.]([a-f0-9]{64})[.]([A-Za-z0-9._-]{1,4096})$/.exec(
      url,
    );
  if (!match || !pending || !current(pending) || pending.challenge !== match[1])
    return false;
  grant = { ...pending, ticket: match[2], expires: Date.now() + 3600000 };
  pending = undefined;
  void Browser.close().catch(() => {});
  window.dispatchEvent(new Event("pos:help-login"));
  return true;
}
export function helpProof() {
  if (!grant || !current(grant)) return;
  return "Bearer " + grant.verifier + ":" + grant.ticket;
}
