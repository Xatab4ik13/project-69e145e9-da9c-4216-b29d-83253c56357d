import { describe, expect, it } from "vitest";
import {
  accrualAfterPayment, canRedeem, expiryAfterTwelveMonths, loyaltyBalance,
  maxRedemption, welcomeBonus,
} from "@/lib/crm/loyalty";
import { MOCK_LOYALTY_CLIENTS } from "@/lib/crm/loyalty-mock";

describe("CRM loyalty rules", () => {
  it("accrues 5% from the money-paid part: 2 000 ₽ after a 500-bonus redemption earns 100", () => {
    expect(accrualAfterPayment("paid", 2000)).toBe(100);
  });

  it("accrues only after confirmed payment", () => {
    expect(accrualAfterPayment("unpaid", 2000)).toBe(0);
    expect(accrualAfterPayment("awaiting", 2000)).toBe(0);
    expect(accrualAfterPayment("paid", 2000)).toBe(100);
  });

  it("grants 200 welcome bonuses only after SMS activation", () => {
    expect(welcomeBonus(false)).toBe(0);
    expect(welcomeBonus(true)).toBe(200);
  });

  it("keeps pre-activation 5% accruals on the client's balance", () => {
    const inactive = MOCK_LOYALTY_CLIENTS.find((client) => client.id === "lc2")!;
    expect(inactive.activated).toBe(false);
    expect(loyaltyBalance(inactive, "2026-11-11")).toBe(120);
  });

  it("limits redemption to 20% of the whole check and to the available balance", () => {
    expect(maxRedemption(2500, 800)).toBe(500);
    expect(maxRedemption(2500, 300)).toBe(300);
  });

  it("lets the client choose any positive amount within the redemption limit", () => {
    expect(canRedeem(300, 2500, 800)).toBe(true);
    expect(canRedeem(501, 2500, 800)).toBe(false);
    expect(canRedeem(0, 2500, 800)).toBe(false);
  });

  it("expires each accrual after twelve months", () => {
    expect(expiryAfterTwelveMonths("2026-11-10")).toBe("2027-11-10");
    const client = MOCK_LOYALTY_CLIENTS.find((item) => item.id === "lc6")!;
    expect(loyaltyBalance(client, "2026-11-19")).toBe(295);
    expect(loyaltyBalance(client, "2026-11-20")).toBe(95);
  });

  it("keeps every demo bonus balance non-negative", () => {
    expect(MOCK_LOYALTY_CLIENTS.every((client) => loyaltyBalance(client, "2026-11-11") >= 0)).toBe(true);
  });
});

import { loyaltyFromBookings as fromBookings } from "@/lib/crm/loyalty";
describe("loyalty from real bookings (no app yet)", () => {
  const b = (id: string, phone: string, payment: "paid" | "unpaid", wash = "done") =>
    ({ id, date: "2026-11-10", phone, wash, payment, services: [{ price: 1500 }, { price: 500 }] });
  it("accrues 5% only for paid washes, per phone, without welcome bonus", () => {
    const list = fromBookings([b("1", "+7 921 345-67-89", "paid"), b("2", "9213456789", "unpaid"), b("3", "9213456789", "paid", "cancelled")]);
    expect(list).toHaveLength(1);
    expect(list[0]!.activated).toBe(false);
    expect(list[0]!.transactions.map((t) => t.amount)).toEqual([100]);
    expect(list[0]!.transactions[0]!.expiresAt).toBe("2027-11-10");
  });
});

describe("app sign-in and bonus redemption", () => {
  const paid = { id: "b1", date: "2026-11-10", phone: "9001112233", wash: "done", payment: "paid" as const, services: [{ price: 2000 }], bonus: 400 };
  it("signed-in phone gets 200 welcome bonuses", () => {
    const [c] = fromBookings([], [{ phone: "9001112233", activatedAt: "2026-11-01" }]);
    expect(c!.activated).toBe(true);
    expect(c!.transactions.map((t) => t.amount)).toEqual([200]);
  });
  it("5% accrues only on the money part and used bonuses are deducted", () => {
    const [c] = fromBookings([paid], [{ phone: "9001112233", activatedAt: "2026-11-01" }]);
    expect(c!.transactions.map((t) => t.amount).sort((a, b) => a - b)).toEqual([-400, 80, 200]);
  });
  it("компенсация паркинга уменьшает базу начисления: 1 600 ₽ после бонусов и 100 ₽ паркинга дают 75", () => {
    const [c] = fromBookings([{ ...paid, parking: 100 }], [{ phone: "9001112233", activatedAt: "2026-11-01" }]);
    expect(c!.transactions.map((t) => t.amount).sort((a, b) => a - b)).toEqual([-400, 75, 200]);
  });
  it("cancelled booking gives the bonuses back", () => {
    const [c] = fromBookings([{ ...paid, wash: "cancelled" }], [{ phone: "9001112233", activatedAt: "2026-11-01" }]);
    expect(c!.transactions.map((t) => t.amount)).toEqual([200]);
  });
});

import { clientPush, eventForChange, isClientReminderDue } from "@/lib/crm/client-push";
describe("client app notifications", () => {
  it("reminder comes 60 minutes before, once", () => {
    expect(isClientReminderDue({ date: "2026-11-13", start: 720, wash: "scheduled", reminded: false }, "2026-11-13", 660)).toBe(true);
    expect(isClientReminderDue({ date: "2026-11-13", start: 720, wash: "scheduled", reminded: false }, "2026-11-13", 659)).toBe(false);
    expect(isClientReminderDue({ date: "2026-11-13", start: 720, wash: "scheduled", reminded: true }, "2026-11-13", 700)).toBe(false);
  });
  it("finished wash sends «Машина готова» with the amount after bonuses", () => {
    expect(eventForChange("in_progress", "done")).toBe("ready");
    expect(eventForChange("scheduled", "cancelled")).toBe("cancelled");
    expect(eventForChange("scheduled", "in_progress")).toBeNull();
    expect(clientPush("ready", { id: "1", date: "2026-11-13", start: 720, car: "Kia Rio", services: [{ name: "x", price: 2000 }], bonus: 400 }).data["amount"]).toBe("1600");
    expect(clientPush("ready", { id: "1", date: "2026-11-13", start: 720, car: "Kia Rio", services: [{ name: "x", price: 2000 }], bonus: 400, parking: 100 }).data["amount"]).toBe("1500");
  });
});
