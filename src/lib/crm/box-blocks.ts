import type { Booking } from "./types";
import { CLOSE_MIN, OPEN_MIN } from "./logic";

/** The owner closes one box for part of a day, e.g. when a washer did not come to work. */
export interface BoxBlock {
  id: string;
  /** ISO date, YYYY-MM-DD */
  date: string;
  box: 1 | 2;
  /** minutes from 00:00 */
  start: number;
  end: number;
}

const BLOCK_ID = "block:";
export const isBlockId = (id: string) => id.startsWith(BLOCK_ID);

/** A block occupies its box exactly like a booking, so slot rules need no second code path. */
export const blockAsBusy = (b: BoxBlock): Booking => ({
  id: BLOCK_ID + b.id, date: b.date, box: b.box, start: b.start, duration: b.end - b.start,
  car: "", carType: "", source: "admin", packageName: "", services: [], wash: "scheduled", confirmed: true, payment: "unpaid",
});

/** Bookings plus blocks as occupied time — only for availability, never for money or reports. */
export const withBlocks = (bookings: Booking[], blocks: BoxBlock[]): Booking[] =>
  blocks.length ? [...bookings, ...blocks.map(blockAsBusy)] : bookings;

export const validBlock = (start: number, end: number) =>
  Number.isInteger(start) && Number.isInteger(end) && start >= OPEN_MIN && end <= CLOSE_MIN && end > start;

/** Selectable block borders: every 15 minutes of the working day. */
export const BLOCK_TIMES = Array.from({ length: (CLOSE_MIN - OPEN_MIN) / 15 + 1 }, (_, i) => OPEN_MIN + i * 15);

/** Today a block starts from the current quarter hour, on other days from opening. */
export const defaultBlockStart = (date: string, today: string, nowMin: number) =>
  date === today ? Math.min(CLOSE_MIN - 15, Math.max(OPEN_MIN, Math.floor(nowMin / 15) * 15)) : OPEN_MIN;

/** Live bookings a new block would cover: they stay and must be moved by hand. */
export const bookingsInBlock = (list: Booking[], b: Pick<BoxBlock, "date" | "box" | "start" | "end">) =>
  list.filter((x) => x.date === b.date && x.box === b.box && x.wash !== "cancelled" && x.wash !== "done" && x.start < b.end && b.start < x.start + x.duration);
