import { z } from "zod";

const id = z.string().min(1).max(100);
const money = z.number().int().nonnegative();
const actor = z.string().trim().min(1).max(100);
const totals = z.object({
  sales: money,
  returns: money,
  returnCancellations: money,
});
export type CashTotals = z.infer<typeof totals>;
const summary = totals.extend({
  deposits: money,
  withdrawals: money,
  expected: z.number().int(),
});
export const cashSession = z.object({
  id,
  openedAt: money,
  openedBy: actor,
  opening: money,
  baseline: totals,
  close: z
    .object({
      at: money,
      by: actor,
      actual: money,
      summary,
      difference: z.number().int(),
    })
    .optional(),
});
export const cashMovement = z.object({
  id,
  sessionId: id,
  at: money,
  by: actor,
  kind: z.enum(["deposit", "withdrawal"]),
  amount: money.positive(),
  note: z.string().trim().max(100),
});
export type CashSession = z.infer<typeof cashSession>;
export type CashMovement = z.infer<typeof cashMovement>;
export type CashSummary = z.infer<typeof summary>;
type CashSale = {
  method: string;
  cashPayment?: boolean;
  total: number;
  void: boolean;
  refunds?: { cancelledAt?: number; lines: { net: number }[] }[];
};
export const cashAction = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open"), id, opening: money }),
  z.object({
    kind: z.literal("movement"),
    id,
    sessionId: id,
    direction: cashMovement.shape.kind,
    amount: cashMovement.shape.amount,
    note: cashMovement.shape.note,
  }),
  z.object({
    kind: z.literal("close"),
    sessionId: id,
    actual: money,
    expected: summary,
  }),
]);
export type CashAction = z.infer<typeof cashAction>;

// Cumulative money movements, not report dates: refunds and voids are counted
// in the currently open session, even when the original sale belongs to an
// earlier session. Closed snapshots never change. Sales made outside sessions
// are deliberately excluded by the next opening baseline.
export function cashTotals(sales: CashSale[]) {
  const value = { sales: 0, returns: 0, returnCancellations: 0 };
  for (const sale of sales) {
    if (!(sale.cashPayment ?? sale.method === "現金")) continue;
    value.sales += sale.total;
    if (sale.void) value.returns += sale.total;
    for (const refund of sale.refunds ?? []) {
      const amount = refund.lines.reduce((sum, line) => sum + line.net, 0);
      value.returns += amount;
      if (refund.cancelledAt !== undefined) value.returnCancellations += amount;
    }
  }
  return totals.parse(value);
}
export function reconcile(
  session: CashSession,
  movements: CashMovement[],
  sales: CashSale[],
): CashSummary {
  if(session.close)return session.close.summary;
  return reconcileTotals(session, movements, cashTotals(sales));
}

export function reconcileTotals(session:CashSession,movements:CashMovement[],current:CashTotals):CashSummary {
  if (session.close) return session.close.summary;
  current=totals.parse(current);
  const cashSales = current.sales - session.baseline.sales;
  const returns = current.returns - session.baseline.returns;
  const returnCancellations =
    current.returnCancellations - session.baseline.returnCancellations;
  const entries = movements.filter((move) => move.sessionId === session.id);
  const deposits = entries
    .filter((move) => move.kind === "deposit")
    .reduce((sum, move) => sum + move.amount, 0);
  const withdrawals = entries
    .filter((move) => move.kind === "withdrawal")
    .reduce((sum, move) => sum + move.amount, 0);
  return summary.parse({
    sales: cashSales,
    returns,
    returnCancellations,
    deposits,
    withdrawals,
    expected:
      session.opening +
      cashSales -
      returns +
      returnCancellations +
      deposits -
      withdrawals,
  });
}

export function applyCashAction(
  sessions: CashSession[],
  movements: CashMovement[],
  sales: CashSale[],
  input: CashAction,
  operator: string,
  now: number,
) {
  return applyCashActionTotals(sessions,movements,()=>cashTotals(sales),input,operator,now);
}

// Supply the exact cumulative cash totals instead of re-reading every sale.
// Lazy supplier keeps idempotent retries independent of later totals.
export function applyCashActionTotals(sessions:CashSession[], movements:CashMovement[], current:()=>CashTotals, input:CashAction, operator:string, now:number,lastTime?:number){
  const action = cashAction.parse(input);
  const by = actor.parse(operator);
  const active = sessions.find((session) => !session.close);
  const conflict = () => {
    throw Error("営業状態が更新されました。再読み込みして確認してください");
  };
  if (action.kind === "open") {
    const prior = sessions.find((session) => session.id === action.id);
    if (prior) {
      if (prior.opening !== action.opening || prior.openedBy !== by) conflict();
      return;
    }
    if (active) throw Error("営業開始済みです");
    sessions.push(
      cashSession.parse({
        id: action.id,
        openedAt: sessions.reduce(
          (latest, session) =>
            Math.max(latest, session.close?.at ?? session.openedAt),
          Math.max(now,lastTime??0),
        ),
        openedBy: by,
        opening: action.opening,
        baseline: totals.parse(current()),
      }),
    );
    return;
  }
  if (action.kind === "movement") {
    const prior = movements.find((entry) => entry.id === action.id);
    if (prior) {
      if (
        prior.sessionId !== action.sessionId ||
        prior.amount !== action.amount ||
        prior.kind !== action.direction ||
        prior.note !== action.note ||
        prior.by !== by
      )
        conflict();
      return;
    }
    if (!active || active.id !== action.sessionId) return conflict();
    movements.push(
      cashMovement.parse({
        id: action.id,
        sessionId: active.id,
        at: Math.max(now, active.openedAt),
        by,
        kind: action.direction,
        amount: action.amount,
        note: action.note,
      }),
    );
    // Check safe-integer totals before committing.
    reconcileTotals(active,movements,current());
    return;
  }
  const prior = sessions.find((session) => session.id === action.sessionId);
  if (prior?.close) {
    if (
      prior.close.actual !== action.actual ||
      prior.close.by !== by ||
      JSON.stringify(prior.close.summary) !== JSON.stringify(action.expected)
    )
      conflict();
    return;
  }
  if (!active || active.id !== action.sessionId) return conflict();
  const result = reconcileTotals(active,movements,current());
  if (JSON.stringify(result) !== JSON.stringify(action.expected))
    throw Error(
      "現金残高が更新されました。実残高と理論残高を確認し直してください",
    );
  active.close = cashSession.shape.close.unwrap().parse({
    at: Math.max(
      now,
      active.openedAt,
      movements.reduce(
        (latest, move) =>
          move.sessionId === active.id ? Math.max(latest, move.at) : latest,
        active.openedAt,
      ),
    ),
    by,
    actual: action.actual,
    summary: result,
    difference: action.actual - result.expected,
  });
}

export function validateCashRecords(
  sessions: CashSession[],
  movements: CashMovement[],
  sales?: CashSale[],
) {
  const ids = new Set(sessions.map((session) => session.id));
  if (
    ids.size !== sessions.length ||
    new Set(movements.map((move) => move.id)).size !== movements.length ||
    sessions.filter((session) => !session.close).length > 1 ||
    movements.some((move) => !ids.has(move.sessionId))
  )
    throw Error("レジ締めデータの整合性を確認できません");
  for (const session of sessions) {
    const entries = movements.filter((move) => move.sessionId === session.id);
    if (
      entries.some(
        (move) =>
          move.at < session.openedAt ||
          (session.close && move.at > session.close.at),
      )
    )
      throw Error("レジ締めデータの整合性を確認できません");
    const close = session.close;
    if (!close) {
      if (sales) reconcile(session, movements, sales);
      continue;
    }
    const s = close.summary;
    if (
      close.at < session.openedAt ||
      close.difference !== close.actual - s.expected ||
      s.expected !==
        session.opening +
          s.sales -
          s.returns +
          s.returnCancellations +
          s.deposits -
          s.withdrawals ||
      s.deposits !==
        entries
          .filter((move) => move.kind === "deposit")
          .reduce((sum, move) => sum + move.amount, 0) ||
      s.withdrawals !==
        entries
          .filter((move) => move.kind === "withdrawal")
          .reduce((sum, move) => sum + move.amount, 0)
    )
      throw Error("レジ締めデータの整合性を確認できません");
  }
}
