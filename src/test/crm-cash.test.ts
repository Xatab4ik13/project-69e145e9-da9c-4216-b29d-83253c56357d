import { describe, expect, it } from "vitest";
import { cashBalance, cashPeriod } from "@/lib/crm/cash";
import { byMethod, revenueOf, washerLedger, washerPayrollBase } from "@/lib/crm/finance";
import { loyaltyFromBookings } from "@/lib/crm/loyalty";
import { total } from "@/lib/crm/logic";
import type { Booking } from "@/lib/crm/types";

let id = 0;
const paid = (date: string, method: Booking["paymentMethod"], price: number, over: Partial<Booking> = {}): Booking => ({
  id: `b${++id}`, date, box: 1, start: 720, duration: 60, car: "Kia Rio", carType: "Седан", source: "admin", packageName: "Стандарт",
  services: [{ name: "Мойка", price }], wash: "done", confirmed: true, payment: "paid", washer: "Рома", ...(method ? { paymentMethod: method } : {}), ...over,
});

describe("Касса наличных", () => {
  it("сегодня 0, завтра оплатили 10 000 наличными, администратор взял 3 000 — в кассе 7 000", () => {
    const count = { amount: 0, at: "2026-12-21T09:00:00.000Z" };
    const received = [{ amount: 10_000, at: "2026-12-22T10:00:00.000Z" }];
    expect(cashBalance(count, received, []).balance).toBe(10_000);
    expect(cashBalance(count, received, [{ amount: 3_000, at: "2026-12-22T19:00:00.000Z" }])).toEqual({ received: 10_000, taken: 3_000, balance: 7_000 });
  });

  it("наличные до указанного владельцем остатка не добавляются", () => {
    const count = { amount: 5_000, at: "2026-12-21T09:00:00.000Z" };
    const state = cashBalance(count, [{ amount: 40_000, at: "2026-12-20T12:00:00.000Z" }], [{ amount: 1_000, at: "2026-12-20T13:00:00.000Z" }]);
    expect(state.balance).toBe(5_000);
  });

  it("без указанного остатка касса считается с нуля", () => {
    expect(cashBalance(null, [{ amount: 1_800, at: "2026-12-22T10:00:00.000Z" }], []).balance).toBe(1_800);
  });
});

describe("Оплаты за день, неделю и месяц", () => {
  const list = [
    paid("2026-12-21", "cash", 1000), paid("2026-12-21", "terminal", 2000), paid("2026-12-21", "app", 3000),
    paid("2026-12-23", "cash", 500), paid("2026-12-27", "terminal", 700), paid("2026-12-28", "cash", 9000), paid("2026-12-02", "app", 400),
  ];
  it("делит деньги на наличные, безналичные и приложение", () => {
    expect(byMethod(list, cashPeriod("day", "2026-12-21"))).toEqual({ cash: 1000, terminal: 2000, app: 3000 });
    expect(cashPeriod("week", "2026-12-23")).toEqual({ from: "2026-12-21", to: "2026-12-27" });
    expect(byMethod(list, cashPeriod("week", "2026-12-23"))).toEqual({ cash: 1500, terminal: 2700, app: 3000 });
    expect(byMethod(list, cashPeriod("month", "2026-12-23"))).toEqual({ cash: 10500, terminal: 2700, app: 3400 });
  });
});

describe("Скидка", () => {
  const b = paid("2026-12-21", "cash", 2000, { discount: 500 });
  it("клиент платит меньше, а мойщику считается полная стоимость", () => {
    expect(total(b)).toBe(1500);
    expect(revenueOf([b])).toBe(1500);
    expect(byMethod([b], { from: "2026-12-21", to: "2026-12-21" }).cash).toBe(1500);
    expect(washerPayrollBase(b)).toBe(2000);
    expect(washerLedger([b], [], { from: "2026-12-21", to: "2026-12-21" }, "2026-12-21")[0]).toMatchObject({ washer: "Рома", earned: 600 });
  });
  it("бонусы начисляются с оплаченной после скидки суммы", () => {
    const [client] = loyaltyFromBookings([{ ...b, phone: "9001112233" }]);
    expect(client?.totalSpent).toBe(1500);
  });
});

describe("Сколько машин помыл мойщик", () => {
  it("считает оплаченные машины мойщика за выбранный день", () => {
    const list = [paid("2026-12-21", "cash", 1000), paid("2026-12-21", "app", 1000), paid("2026-12-20", "cash", 1000), paid("2026-12-21", "cash", 1000, { washer: "Малик" })];
    const day = washerLedger(list, [], { from: "2026-12-21", to: "2026-12-21" }, "2026-12-21");
    expect(day.map((w) => [w.washer, w.cars])).toEqual([["Рома", 2], ["Малик", 1], ["Сергей", 0]]);
  });
});
