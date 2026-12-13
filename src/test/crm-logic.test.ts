import { describe, expect, it } from "vitest";
import { applyPayment, defaultParkingCompensation, findConflict, finishWash, total } from "@/lib/crm/logic";
import { MOCK_BOOKINGS } from "@/lib/crm/mock";

const kia = MOCK_BOOKINGS.find((b) => b.id === "b3")!;

describe("crm logic", () => {
  it("компенсация включена по умолчанию в новом заказе: 1800 ₽ → 1700 ₽", () => {
    const b = { services: [{ name: "Мойка", price: 1800 }] };
    expect(defaultParkingCompensation(b)).toBe(100);
    expect(total({ ...b, parking: defaultParkingCompensation(b) })).toBe(1700);
    expect(total({ ...b, parking: 0 })).toBe(1800);
  });
  it("компенсация по умолчанию учитывает бонусы и не делает сумму отрицательной", () => {
    expect(defaultParkingCompensation({ services: [{ name: "Мойка", price: 1800 }], bonus: 200 })).toBe(100);
    expect(defaultParkingCompensation({ services: [{ name: "Мойка", price: 100 }] })).toBe(100);
    expect(defaultParkingCompensation({ services: [{ name: "Мойка", price: 50 }] })).toBe(0);
    expect(defaultParkingCompensation({ services: [{ name: "Мойка", price: 100 }], bonus: 20 })).toBe(0);
  });
  it("Kia Rio demo order totals 2 500 ₽", () => expect(total(kia)).toBe(2500));
  it("компенсация паркинга уменьшает сумму к оплате ровно на 100 ₽", () => {
    expect(total({ ...kia, bonus: 200, parking: 100 })).toBe(2200);
    expect(total({ ...kia, bonus: 200 })).toBe(2300);
  });
  it("detects overlap in the same box", () => {
    expect(findConflict(MOCK_BOOKINGS, { date: kia.date, box: 1, start: 16 * 60 + 30, duration: 40 })?.id).toBe("b3");
    expect(findConflict(MOCK_BOOKINGS, { date: kia.date, box: 2, start: 17 * 60, duration: 20 })).toBeUndefined();
  });
  it("finishing a wash leaves it unpaid", () => {
    const r = finishWash({ ...kia, wash: "in_progress" });
    expect([r.wash, r.payment]).toEqual(["done", "unpaid"]);
  });
  it("terminal and cash mark paid; app only awaits", () => {
    expect(applyPayment(kia, "terminal")).toMatchObject({ payment: "paid", paymentMethod: "terminal" });
    expect(applyPayment(kia, "cash")).toMatchObject({ payment: "paid", paymentMethod: "cash" });
    expect(applyPayment(kia, "app").payment).toBe("awaiting");
  });
});

import { bookingDuration, customServiceDetails, freeSlots, isPastSlot, canBookPast, readyAndInvoice, smartSlots, OPEN_MIN as OPEN, CLOSE_MIN as CLOSE } from "@/lib/crm/logic";
import { catalogDuration } from "@/lib/crm/booking-rules";
import { DEFAULT_SERVICE_CATALOG } from "@/lib/crm/services";
import { DEMO_NOW_MIN, DEMO_TODAY, SLOT_MIN } from "@/lib/crm/mock";

describe("slots", () => {
  it("base slot is 60 min plus timed add-ons", () => {
    expect(bookingDuration(SLOT_MIN, [])).toBe(60);
    expect(bookingDuration(SLOT_MIN, [20, 10])).toBe(90);
  });
  it("custom service uses its own name, price and exact duration", () => {
    expect(customServiceDetails("  Полная химчистка салона и багажника  ", 4500, 135)).toEqual({
      packageName: "Свои услуги",
      services: [{ name: "Полная химчистка салона и багажника", price: 4500 }],
      duration: 135,
    });
  });
  it("auto-assigns box 2 when box 1 is busy", () => {
    expect(freeSlots(MOCK_BOOKINGS, kia.date, 60).find((s) => s.start === 18 * 60)?.box).toBe(1);
    expect(freeSlots(MOCK_BOOKINGS, kia.date, 60).find((s) => s.start === 14 * 60)).toBeUndefined();
  });
  it("does not offer slots before the current-time line or on past dates", () => {
    const todaySlots = freeSlots([], DEMO_TODAY, 60, 60, DEMO_TODAY, DEMO_NOW_MIN);
    expect(todaySlots[0]?.start).toBe(17 * 60);
    expect(todaySlots.every((slot) => !isPastSlot(DEMO_TODAY, slot.start, DEMO_TODAY, DEMO_NOW_MIN))).toBe(true);
    expect(isPastSlot(DEMO_TODAY, 16 * 60, DEMO_TODAY, DEMO_NOW_MIN)).toBe(true);
    expect(isPastSlot(DEMO_TODAY, DEMO_NOW_MIN, DEMO_TODAY, DEMO_NOW_MIN)).toBe(false);
    expect(freeSlots([], "2026-11-10", 60, 60, DEMO_TODAY, DEMO_NOW_MIN)).toEqual([]);
    expect(freeSlots([], "2026-11-12", 60, 60, DEMO_TODAY, DEMO_NOW_MIN)[0]?.start).toBe(10 * 60);
  });
  it("«Машина готова» marks ready and awaits app payment", () => {
    expect(readyAndInvoice({ ...kia, wash: "in_progress" })).toMatchObject({ wash: "done", payment: "awaiting", paymentMethod: "app" });
  });
});

import { fmtPhone, phoneDigits } from "@/lib/crm/logic";
describe("phone", () => {
  it("formats like the site", () => expect(fmtPhone("9045117396")).toBe("+7 (904) 511-73-96"));
  it("accepts 8… and +7… input", () => {
    expect(phoneDigits("89045117396")).toBe("9045117396");
    expect(phoneDigits("+7 (904) 511-73-96")).toBe("9045117396");
    expect(phoneDigits("904")).toBe("904");
  });
});

import { bookingMatches } from "@/lib/crm/logic";
describe("booking identity", () => {
  it("a booking stores no client name or worker", () => {
    expect("client" in kia).toBe(false);
    expect("worker" in kia).toBe(false);
    expect(MOCK_BOOKINGS.every((b) => !("client" in b) && !("worker" in b))).toBe(true);
  });
  it("search finds a booking by car or phone only", () => {
    expect(bookingMatches(kia, "rio")).toBe(true);
    expect(bookingMatches(kia, "960")).toBe(true);
    expect(bookingMatches(kia, "+7 (960) 123")).toBe(true);
    expect(bookingMatches(kia, "")).toBe(true);
    expect(bookingMatches(kia, "Алексей")).toBe(false);
    expect(bookingMatches(kia, "999")).toBe(false);
  });
});

import { autoStart, cancelBooking, confirmBooking, needsCall } from "@/lib/crm/logic";describe("confirmation", () => {
  const lada = MOCK_BOOKINGS.find((b) => b.id === "b4")!; // 17:00, unconfirmed
  it("unconfirmed booking within 15 min needs a call", () => {
    expect(needsCall(lada, lada.date, 16 * 60 + 45)).toBe(true);
    expect(needsCall(lada, lada.date, 16 * 60 + 40)).toBe(false);
  });
  it("unconfirmed never auto-starts; confirmed starts at its time", () => {
    expect(autoStart(lada, lada.date, 17 * 60).wash).toBe("scheduled");
    expect(confirmBooking(lada, lada.date, 16 * 60 + 50).wash).toBe("scheduled");
    expect(confirmBooking(lada, lada.date, 17 * 60).wash).toBe("in_progress");
  });
  it("cancelled booking frees the slot", () => {
    const list = MOCK_BOOKINGS.map((b) => (b.id === "b4" ? cancelBooking(b) : b));
    expect(findConflict(list, { date: lada.date, box: 1, start: 17 * 60, duration: 60 })).toBeUndefined();
  });
});

import { bookingState, STATE_LABEL } from "@/lib/crm/logic";
describe("booking colors", () => {
  const lada = MOCK_BOOKINGS.find((b) => b.id === "b4")!; // 17:00, unconfirmed
  const camry = MOCK_BOOKINGS.find((b) => b.id === "b6")!; // 16:00, in progress
  it("unconfirmed within 15 min reads as a red call", () => {
    expect(bookingState(lada, lada.date, 16 * 60 + 50)).toBe("call");
    expect(STATE_LABEL.call).toBe("Позвонить");
    expect(bookingState(lada, lada.date, 16 * 60 + 30)).toBe("unconfirmed");
  });
  it("money still owed is its own state, not the call one", () => {
    expect(bookingState(kia, kia.date, 17 * 60)).toBe("ready");
    expect(bookingState({ ...kia, payment: "awaiting" }, kia.date, 17 * 60)).toBe("awaiting");
    expect(bookingState({ ...kia, payment: "paid" }, kia.date, 17 * 60)).toBe("finished");
  });
  it("a wash under way is working", () => expect(bookingState(camry, camry.date, 16 * 60 + 55)).toBe("working"));
});

import { EXTRAS } from "@/lib/crm/mock";
describe("body care extras", () => {
  it("body degreasing costs from 500 ₽ and adds no time", () => {
    expect(EXTRAS.find((e) => e.name === "Обезжиривание кузова")).toMatchObject({ price: 500, minutes: 0 });
  });
  it("silicone seal care costs from 300 ₽ and adds no time", () => {
    expect(EXTRAS.find((e) => e.name === "Силикон уплотнителей")).toMatchObject({ price: 300, minutes: 0 });
  });
});

describe("умные слоты записи", () => {
  const busy = (start: number, duration: number, box: 1 | 2 = 1) =>
    ({ id: `b${start}${box}`, date: "2026-12-01", box, start, duration, wash: "scheduled" }) as unknown as Parameters<typeof smartSlots>[0][number];
  it("после записи 12:15 на 40 минут бокс свободен с 12:55", () => {
    const both = [busy(12 * 60 + 15, 40), busy(OPEN, CLOSE - OPEN, 2)];
    expect(smartSlots(both, "2026-12-01", 40).some((s) => s.start === 12 * 60 + 55 && s.box === 1)).toBe(true);
  });
  it("шаг начала — 15 минут", () => {
    expect(smartSlots([], "2026-12-01", 40).slice(0, 3).map((s) => s.start)).toEqual([600, 615, 630]);
  });
  it("показывает всё время, где машина помещается, без скрытия «дыр»", () => {
    const list = [busy(12 * 60, 60), busy(OPEN, CLOSE - OPEN, 2)];
    expect(smartSlots(list, "2026-12-01", 40).some((s) => s.start === 13 * 60 + 15)).toBe(true);
    expect(smartSlots(list, "2026-12-01", 40).some((s) => s.start === 13 * 60)).toBe(true);
  });
  it("резерв = время комплекса по классу + допуслуги", () => {
    expect(catalogDuration(DEFAULT_SERVICE_CATALOG, "Стандарт", [], 1)).toBe(40);
    expect(catalogDuration(DEFAULT_SERVICE_CATALOG, "Люкс", ["Антидождь"], 3)).toBe(100);
  });
});

import { startWash } from "@/lib/crm/logic";
describe("manual start", () => {
  it("starts a confirmed booking on any day, not an unconfirmed one", () => {
    const b = { id: "x", date: "2099-01-01", box: 1, start: 600, duration: 60, car: "c", carType: "sedan", phone: "1", source: "site", packageName: "p", services: [], wash: "scheduled", confirmed: true, payment: "unpaid" } as never;
    expect(startWash(b).wash).toBe("in_progress");
    expect(startWash({ ...(b as object), confirmed: false } as never).wash).toBe("scheduled");
  });
});

describe("свободное окно не пропадает", () => {
  const at = (start: number, duration: number, box: 1 | 2) =>
    ({ id: `w${start}${box}`, date: "2026-12-09", box, start, duration, wash: "scheduled" }) as unknown as Parameters<typeof smartSlots>[0][number];
  it("оба бокса с 11:00 (40 и 50 мин): мойка 50 мин предлагается с утра", () => {
    const starts = smartSlots([at(660, 40, 1), at(660, 50, 2)], "2026-12-09", 50).map((s) => s.start);
    expect(starts).toContain(600);
    expect(starts).toContain(610);
  });
  it("оба бокса с 11:15: мойка 40 мин получает 10:35 — ровно к следующей записи", () => {
    const starts = smartSlots([at(675, 60, 1), at(675, 60, 2)], "2026-12-09", 40).map((s) => s.start);
    expect(starts).toContain(635);
  });
});

import { finishTiming } from "@/lib/crm/logic";
describe("мойка завершена раньше", () => {
  const b = { date: "2026-12-09", start: 11 * 60, duration: 60 };
  it("запись укорачивается до реального окончания, бокс освобождается", () => {
    expect(finishTiming(b, 660, "2026-12-09", 11 * 60 + 35)).toEqual({ duration: 35, plannedDuration: 60, washMinutes: 35 });
  });
  it("записывается, сколько длилась мойка, считая от реального начала", () => {
    expect(finishTiming(b, 650, "2026-12-09", 11 * 60 + 30).washMinutes).toBe(40);
  });
  it("мойка дольше плана не сдвигает расписание, но время записывается", () => {
    expect(finishTiming(b, 660, "2026-12-09", 12 * 60 + 10)).toEqual({ duration: 60, washMinutes: 70 });
  });
  it.each(["unpaid", "awaiting", "paid"] as const)("14:00–15:00 освобождается в 14:15 независимо от оплаты: %s", (payment) => {
    const original = { ...kia, id: "early", date: b.date, start: 840, duration: 60, box: 1 as const, wash: "in_progress" as const, payment };
    const other = { ...original, id: "other", box: 2 as const, duration: 180 };
    expect(smartSlots([original, other], b.date, 60, b.date, 855).some((s) => s.start === 855)).toBe(false);
    const timing = finishTiming(original, 840, b.date, 855);
    const finished = { ...finishWash(original), duration: timing.duration,
      ...(timing.plannedDuration !== undefined ? { plannedDuration: timing.plannedDuration } : {}),
      ...(timing.washMinutes !== undefined ? { washMinutes: timing.washMinutes } : {}) };
    expect(finished).toMatchObject({ duration: 15, plannedDuration: 60, washMinutes: 15, payment });
    expect(total(finished)).toBe(total(original));
    expect(smartSlots([finished, other], b.date, 60, b.date, 855)).toContainEqual({ start: 855, box: 1 });
    expect(smartSlots([finished, other], b.date, 60, b.date, 860)).toContainEqual({ start: 860, box: 1 });
    const next = { ...original, id: "next", start: 900 };
    expect(smartSlots([finished, other, next], b.date, 60, b.date, 860).some((s) => s.start === 860)).toBe(false);
  });
});

describe("past-time bookings", () => {
  it("only the owner may book a time that has passed", () => {
    expect(canBookPast("owner")).toBe(true);
    expect(canBookPast("admin")).toBe(false);
  });
});
