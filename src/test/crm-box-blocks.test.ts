import { describe, expect, it } from "vitest";
import { smartSlots } from "@/lib/crm/logic";
import { bookingsInBlock, defaultBlockStart, validBlock, withBlocks, type BoxBlock } from "@/lib/crm/box-blocks";
import { summarizeWeek } from "@/lib/crm/week";
import type { Booking } from "@/lib/crm/types";

const date = "2026-12-15";
const block: BoxBlock = { id: "b", date, box: 2, start: 14 * 60, end: 18 * 60 };
const booking = (box: 1 | 2, start: number): Booking => ({
  id: `o${box}${start}`, date, box, start, duration: 60, car: "Kia Rio", carType: "Седан", source: "site",
  packageName: "Комфорт", services: [{ name: "Комплекс «Комфорт»", price: 1800 }], wash: "scheduled", confirmed: false, payment: "unpaid",
});

describe("блокировка бокса", () => {
  it("в закрытый бокс 2 с 14:00 до 18:00 записаться нельзя, бокс 1 остаётся свободным", () => {
    const free = smartSlots(withBlocks([], [block]), date, 60);
    expect(free.find((s) => s.start === 15 * 60)?.box).toBe(1);
    // Box 1 is taken at 15:00, box 2 is closed: the time disappears for clients.
    const busy = smartSlots(withBlocks([booking(1, 15 * 60)], [block]), date, 60);
    expect(busy.some((s) => s.start === 15 * 60)).toBe(false);
    expect(busy.some((s) => s.start === 14 * 60 + 30)).toBe(false);
    // A wash must end before the block starts and may start right when it ends.
    const edges = smartSlots(withBlocks([booking(1, 13 * 60), booking(1, 18 * 60)], [block]), date, 60);
    expect(edges.find((s) => s.start === 13 * 60)?.box).toBe(2);
    expect(edges.find((s) => s.start === 18 * 60)?.box).toBe(2);
  });

  it("другой день и бокс 1 блокировка не затрагивает", () => {
    const other = smartSlots(withBlocks([booking(1, 15 * 60)], [{ ...block, date: "2026-12-16" }]), date, 60);
    expect(other.find((s) => s.start === 15 * 60)?.box).toBe(2);
  });

  it("блокировка не считается записью, но убирает свободное время в неделе", () => {
    const day = summarizeWeek([], date, "2026-12-14", 0, [block]).find((d) => d.date === date)!;
    expect(day.bookingCount).toBe(0);
    expect(day.occupiedMinutes).toBe(0);
    expect(day.free[2]).toEqual([{ start: 600, end: 840 }, { start: 1080, end: 1320 }]);
    expect(day.free[1]).toEqual([{ start: 600, end: 1320 }]);
  });

  it("время блокировки: внутри рабочего дня, конец позже начала; сегодня — с текущей четверти часа", () => {
    expect(validBlock(600, 1320)).toBe(true);
    expect(validBlock(840, 840)).toBe(false);
    expect(validBlock(540, 700)).toBe(false);
    expect(validBlock(700, 1330)).toBe(false);
    expect(defaultBlockStart(date, date, 11 * 60 + 12)).toBe(11 * 60);
    expect(defaultBlockStart("2026-12-16", date, 11 * 60 + 12)).toBe(600);
  });

  it("показывает, сколько живых записей попадает в закрываемое время", () => {
    expect(bookingsInBlock([booking(2, 15 * 60), booking(1, 15 * 60), booking(2, 19 * 60)], block)).toHaveLength(1);
  });
});
