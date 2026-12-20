import { addDays } from "./logic";
import { daysInMonth, type FinOp, type Period } from "./finance";

/** The owner counted the drawer and typed what is really there. */
export interface CashCount { id: string; amount: number; at: string; by: string }
export interface CashState {
  balance: number;
  count: CashCount | null;
  /** Cash accepted for washes since the last count. */
  received: number;
  /** Cash taken out since the last count. */
  taken: number;
  takes: FinOp[];
  counts: CashCount[];
}
export type CashTake =
  | { kind: "expense"; amount: number; comment: string }
  | { kind: "payout"; amount: number; washer: string; comment?: string }
  | { kind: "admin"; amount: number; comment?: string };

type Move = { amount: number; at: string };

/** Cash in the drawer: the last counted amount, plus cash received after it, minus cash taken after it. */
export function cashBalance(count: Move | null, received: Move[], taken: Move[]) {
  const since = count ? Date.parse(count.at) : Number.NEGATIVE_INFINITY;
  const sum = (list: Move[]) => list.filter((m) => Date.parse(m.at) > since).reduce((s, m) => s + m.amount, 0);
  const r = sum(received), t = sum(taken);
  return { received: r, taken: t, balance: (count?.amount ?? 0) + r - t };
}

export type CashView = "day" | "week" | "month";

/** Day, Monday–Sunday week or calendar month around the chosen date. */
export function cashPeriod(view: CashView, date: string): Period {
  if (view === "day") return { from: date, to: date };
  if (view === "week") {
    const weekday = (new Date(`${date}T12:00:00`).getDay() + 6) % 7;
    const from = addDays(date, -weekday);
    return { from, to: addDays(from, 6) };
  }
  const month = date.slice(0, 7);
  return { from: `${month}-01`, to: `${month}-${String(daysInMonth(date)).padStart(2, "0")}` };
}

export const shiftCashDate = (view: CashView, date: string, by: 1 | -1) => {
  if (view === "day") return addDays(date, by);
  if (view === "week") return addDays(date, 7 * by);
  return new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1 + by, 1)).toISOString().slice(0, 10);
};
