import { native, bearer } from "./platform";
import { useShared } from "./shared";

// A logged-in native manager uses the existing device-protected POS
// credential. The server authenticates that live owner session again on
// every request. Guests/invited staff keep their separate AI ticket.
// The raw credential is resolved only at the authenticated transport
// boundary; never store it in localStorage or send it to the model.
export function cloudHelpProof(handle: string | null) {
  if (!native) return undefined;
  if (handle && useShared.getState().account?.owner === true)
    return "Owner " + bearer(handle);
  return native.helpProof();
}
