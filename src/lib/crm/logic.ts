import type { Booking, PaymentMethod } from "./types";

export const OPEN_MIN = 10 * 60;
export const CLOSE_MIN = 22 * 60;

/** Full check price before bonuses. */
export const checkTotal = (b: Pick<Booking, "services">) => b.services.reduce((s, l) => s + l.price, 0);
/** Money the client actually pays: the check minus bonuses used. */
export const total = (b: Pick<Booking, "services" | "bonus">) => checkTotal(b) - (b.bonus ?? 0);

export const fmtTime = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export const rub = (n: number) => n.toLocaleString("ru-RU").replace(/\u00a0/g, " ") + " ₽";

/** Returns a booking in the same box/date that overlaps the given slot, if any. */
export function findConflict(
  list: Booking[],
  slot: Pick<Booking, "date" | "box" | "start" | "duration">,
  ignoreId?: string,
): Booking | undefined {
  return list.find(
    (b) =>
      b.id !== ignoreId &&
      b.wash !== "cancelled" &&
      b.date === slot.date &&
      b.box === slot.box &&
      slot.start < b.start + b.duration &&
      b.start < slot.start + slot.duration,
  );
}

export const withinHours = (start: number, duration: number) =>
  start >= OPEN_MIN && start + duration <= CLOSE_MIN;

export function finishWash(b: Booking): Booking {
  return b.wash === "in_progress" ? { ...b, wash: "done" } : b;
}

/** Minutes before start when an unconfirmed client must be called. */
export const CALL_BEFORE_MIN = 15;

/** A confirmed booking starts by itself once its time has come. */
export function autoStart(b: Booking, today: string, nowMin: number): Booking {
  return b.wash === "scheduled" && b.confirmed && b.date === today && nowMin >= b.start ? { ...b, wash: "in_progress" } : b;
}

/** Manual start for a confirmed booking on any day (testing / early start). */
export function startWash(b: Booking): Booking {
  return b.wash === "scheduled" && b.confirmed ? { ...b, wash: "in_progress" } : b;
}

export function confirmBooking(b: Booking, today: string, nowMin: number): Booking {
  return b.wash === "scheduled" ? autoStart({ ...b, confirmed: true }, today, nowMin) : b;
}

export function cancelBooking(b: Booking): Booking {
  return b.wash === "scheduled" ? { ...b, wash: "cancelled" } : b;
}

/** Unconfirmed and starts within CALL_BEFORE_MIN (or already late). */
export function needsCall(b: Booking, today: string, nowMin: number): boolean {
  return b.wash === "scheduled" && !b.confirmed && b.date === today && b.start - nowMin <= CALL_BEFORE_MIN;
}

/** Terminal/cash confirm payment; app only issues an invoice (awaiting). The washer is stored with the payment. */
export function applyPayment(b: Booking, method: PaymentMethod, washer?: string): Booking {
  if (b.wash !== "done" || b.payment === "paid") return b;
  const assigned = washer ? { washer } : {};
  if (method === "app") return { ...b, payment: "awaiting", paymentMethod: "app", ...assigned };
  return { ...b, payment: "paid", paymentMethod: method, ...assigned };
}

/** Money arrived for an in-app invoice. */
export function receivePayment(b: Booking, washer?: string): Booking {
  if (b.payment !== "awaiting") return b;
  return { ...b, payment: "paid", ...(washer ? { washer } : {}) };
}

/** One state per booking — drives the color of its card, badge and panel line. */
export type BookingState = "call" | "unconfirmed" | "confirmed" | "working" | "ready" | "awaiting" | "finished";

export function bookingState(b: Booking, today: string, nowMin: number): BookingState {
  if (b.wash === "done") {
    if (b.payment === "paid") return "finished";
    if (b.payment === "awaiting") return "awaiting";
    return "ready";
  }
  if (b.wash === "in_progress") return "working";
  if (needsCall(b, today, nowMin)) return "call";
  return b.confirmed ? "confirmed" : "unconfirmed";
}

export const STATE_LABEL: Record<BookingState, string> = {
  call: "Позвонить",
  unconfirmed: "Не подтверждена",
  confirmed: "Подтверждена",
  working: "В работе",
  ready: "Готова",
  awaiting: "Ожидает оплаты",
  finished: "Завершена",
};

/** What the admin still has to do for this booking, empty when nothing is left. */
export const STATE_ACTION: Record<BookingState, string> = {
  call: "Позвонить клиенту",
  unconfirmed: "Ждём подтверждения",
  confirmed: "",
  working: "Идёт мойка",
  ready: "Забрать деньги",
  awaiting: "Ждём оплату в приложении",
  finished: "",
};

export function statusLabel(b: Booking): string | null {
  if (b.wash === "done" && b.payment === "paid") return "Завершена";
  if (b.wash === "done" && b.payment === "awaiting") return "Ожидает оплаты";
  if (b.wash === "done") return "Готова";
  if (b.wash === "in_progress") return "В работе";
  if (b.wash === "scheduled") return b.confirmed ? "Подтверждена" : "Не подтверждена";
  return null;
}

export const addDays = (iso: string, d: number) => {
  const dt = new Date(iso + "T12:00:00");
  dt.setDate(dt.getDate() + d);
  return dt.toISOString().slice(0, 10);
};

export const fmtDateLong = (iso: string) => {
  const dt = new Date(iso + "T12:00:00");
  const wd = dt.toLocaleDateString("ru-RU", { weekday: "long" });
  const rest = dt.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" }).replace(" г.", "");
  return wd.charAt(0).toUpperCase() + wd.slice(1) + ", " + rest;
};

export const fmtDateShort = (iso: string) =>
  new Date(iso + "T12:00:00").toLocaleDateString("ru-RU", { day: "numeric", month: "long" });

/** Booking length: one base slot plus time-consuming add-ons. */
export const bookingDuration = (slotMin: number, extraMinutes: number[]) =>
  slotMin + extraMinutes.reduce((a, b) => a + b, 0);

export const CUSTOM_PACKAGE_NAME = "Свои услуги";

/** A custom service replaces the package and add-ons, including their base duration. */
export function customServiceDetails(name: string, price: number, minutes: number) {
  return {
    packageName: CUSTOM_PACKAGE_NAME,
    services: [{ name: name.trim(), price }],
    duration: minutes,
  };
}

/** A slot is unavailable once its start time is behind the current-time line. */
export function isPastSlot(date: string, start: number, today: string, nowMin: number): boolean {
  return date < today || (date === today && start < nowMin);
}

/** Free start times (every slot step) with the box the system assigns automatically. */
export function freeSlots(
  list: Booking[],
  date: string,
  duration: number,
  step = 60,
  today?: string,
  nowMin = 0,
): { start: number; box: 1 | 2 }[] {
  const out: { start: number; box: 1 | 2 }[] = [];
  for (let s = OPEN_MIN; s + duration <= CLOSE_MIN; s += step) {
    if (today && isPastSlot(date, s, today, nowMin)) continue;
    const box = ([1, 2] as const).find((bx) => !findConflict(list, { date, box: bx, start: s, duration }));
    if (box) out.push({ start: s, box });
  }
  return out;
}

/**
 * Smart start times: every 15 minutes, the exact end of each booking (a box frees up right after
 * a wash: 12:15 + 40 min → 12:55) and the time that finishes exactly when the next booking starts.
 * Inside one free window, times that leave an idle gap shorter than the shortest wash (before,
 * counting from opening, or after) are hidden only when that window has a time without such a gap:
 * if a car fits, at least one time is always offered.
 */
export function smartSlots(
  list: Booking[], date: string, duration: number, today?: string, nowMin = 0, minGap = 40, step = 15,
): { start: number; box: 1 | 2 }[] {
  const day = list.filter((b) => b.date === date && b.wash !== "cancelled");
  const starts = new Set<number>();
  for (let s = OPEN_MIN; s <= CLOSE_MIN; s += step) starts.add(s);
  day.forEach((b) => { starts.add(b.start + b.duration); starts.add(b.start - duration); });
  starts.add(CLOSE_MIN - duration);
  const sorted = [...starts].sort((a, b) => a - b).filter((s) =>
    s >= OPEN_MIN && s + duration <= CLOSE_MIN && !(today && isPastSlot(date, s, today, nowMin)));
  const allowed = ([1, 2] as const).map((box) => {
    const inBox = day.filter((b) => b.box === box);
    const windows = new Map<number, { s: number; clean: boolean }[]>();
    for (const s of sorted) {
      if (findConflict(inBox, { date, box, start: s, duration })) continue;
      const prevEnd = Math.max(OPEN_MIN, ...inBox.map((b) => b.start + b.duration).filter((e) => e <= s));
      const nextStart = Math.min(Infinity, ...inBox.map((b) => b.start).filter((st) => st >= s + duration));
      const hasPrev = inBox.some((b) => b.start + b.duration <= s);
      const before = hasPrev ? s - prevEnd : 0;
      const after = nextStart === Infinity ? 0 : nextStart - (s + duration);
      const clean = !(before > 0 && before < minGap) && !(after > 0 && after < minGap);
      windows.set(prevEnd, [...(windows.get(prevEnd) ?? []), { s, clean }]);
    }
    const ok = new Set<number>();
    windows.forEach((opts) => {
      const keep = opts.some((o) => o.clean) ? opts.filter((o) => o.clean) : opts;
      keep.forEach((o) => ok.add(o.s));
    });
    return ok;
  });
  return sorted.flatMap((s) => {
    const box = ([1, 2] as const).find((bx) => allowed[bx - 1]?.has(s));
    return box ? [{ start: s, box }] : [];
  });
}

/** App client: one action marks the car ready and issues the in-app invoice (push in future). */
export function readyAndInvoice(b: Booking): Booking {
  if (b.wash !== "in_progress") return b;
  return { ...b, wash: "done", payment: "awaiting", paymentMethod: "app" };
}

/** Extracts up to 10 digits after +7 from any typed/pasted value. */
export function phoneDigits(raw: string): string {
  let d = raw.replace(/\D/g, "");
  if (d.length > 10 && (d.startsWith("7") || d.startsWith("8"))) d = d.slice(1);
  else if (d.length <= 10 && raw.trim().startsWith("+7")) d = d.slice(1);
  return d.slice(0, 10);
}

/** Same format as on the site: +7 (904) 511-73-96 */
export function fmtPhone(digits: string): string {
  if (!digits) return "";
  const d = digits;
  let out = "+7 (" + d.slice(0, 3);
  if (d.length >= 3) out += ")";
  if (d.length > 3) out += " " + d.slice(3, 6);
  if (d.length > 6) out += "-" + d.slice(6, 8);
  if (d.length > 8) out += "-" + d.slice(8, 10);
  return out;
}

/** Search a booking by car or phone digits — a booking has no client name. */
export function bookingMatches(b: Booking, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  const digits = phoneDigits(s);
  return b.car.toLowerCase().includes(s) || (digits.length > 0 && !!b.phone && b.phone.includes(digits));
}
