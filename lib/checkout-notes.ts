import { z } from "zod";
import { productMemo } from "./product-details";

// Checkout notes are internal; the sale snapshot is the immutable copy.
// Keep the same code-point limit and control character validation as product memos.
export const checkoutNote = productMemo.transform(value => value?.trim() ? value : undefined).optional();
export const maxCheckoutNoteLength = 300;
export const checkoutNotes = z.object({
  memo: checkoutNote,
  discountReason: checkoutNote,
}).strict();
export type CheckoutNotes = z.infer<typeof checkoutNotes>;

export function normalizeCheckoutNotes(value?: CheckoutNotes): CheckoutNotes | undefined {
  const notes = checkoutNotes.parse(value ?? {});
  return notes.memo || notes.discountReason ? notes : undefined;
}
