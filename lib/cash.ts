import { db } from "./db";
import { applyCashAction, type CashAction } from "./cash-model";
import { remoteId, mutate, useShared } from "./shared";
import { currentShopId, sharedDestination } from "./shops";

export async function changeCash(action: CashAction, operator: string) {
  if (remoteId) {
    if (
      useShared.getState().active?.role !== "owner" ||
      !useShared.getState().account?.cashClosing
    )
      throw Error("管理者のみレジ締めができます");
    return mutate("cashClosing", action);
  }
  if (sharedDestination(currentShopId))
    throw Error("共有店舗で操作してください");
  return db.transaction(
    "rw",
    db.sales,
    db.cashSessions,
    db.cashMovements,
    async () => {
      // All checkout/refund mutations share the sales table transaction lock.
      const [sessions, movements, sales] = await Promise.all([
        db.cashSessions.toArray(),
        db.cashMovements.toArray(),
        db.sales.toArray(),
      ]);
      applyCashAction(sessions, movements, sales, action, operator, Date.now());
      await db.cashSessions.bulkPut(sessions);
      await db.cashMovements.bulkPut(movements);
    },
  );
}
