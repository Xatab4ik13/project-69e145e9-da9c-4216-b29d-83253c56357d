import { expect, test } from "bun:test";
import type { SQL } from "bun";
import { createApp } from "../src/app";

const bookingId = "6f80df14-2134-4f3c-bdb3-a3fb0f1d2a99";
const setup = (role: "owner" | "admin" | null) => {
  let clock = Date.parse("2026-12-21T09:00:00Z");
  const tick = () => new Date(clock += 60_000);
  const counts: Record<string, unknown>[] = [];
  const ops: Record<string, unknown>[] = [];
  const booking: Record<string, unknown> = { id: bookingId, date: "2026-12-21", box: 1, start_min: 720, duration: 60, car: "Kia Rio", car_type: "седан",
    phone: "9001112233", source: "admin", package_name: "Комфорт", services: [{ name: "Комплекс «Комфорт»", price: 10_000 }], wash: "done", confirmed: true,
    payment: "unpaid", payment_method: null, washer: null, discount: 0, paid_at: null };
  const query = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    if (text.includes("from sessions")) return role ? [{ id: "user", login: role, role }] : [];
    if (text.includes("insert into cash_counts")) { counts.push({ id: `c${counts.length}`, amount: String(values[0]), by_login: values[1], created_at: tick() }); return []; }
    if (text.includes("from cash_counts")) return [...counts].reverse();
    if (text.includes("insert into finance_ops")) {
      ops.push({ id: `o${ops.length}`, date: values[0], kind: values[1], article: values[2], washer: values[3], name: values[4], amount: String(values[5]), cash: true, by_login: values[6], comment: values[7], created_at: tick() });
      return [];
    }
    if (text.includes("from finance_ops where cash")) return [...ops].reverse();
    if (text.includes("payment_method = 'cash' and paid_at >"))
      return booking["payment"] === "paid" && booking["payment_method"] === "cash" && (booking["paid_at"] as Date) > new Date(values[0] as string) ? [booking] : [];
    if (text.includes("update bookings set discount")) { booking["discount"] = values[0]; return [booking]; }
    if (text.includes("update bookings set wash")) {
      Object.assign(booking, { wash: values[0], confirmed: values[1], payment: values[2], payment_method: values[3], washer: values[4], paid_at: values[2] === "paid" ? tick() : null });
      return [booking];
    }
    if (text.includes("from bookings where id")) return [booking];
    return [];
  };
  const sql = Object.assign(query, { begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(query) }) as unknown as SQL;
  const app = createApp(sql, { secureCookie: false, now: () => new Date("2026-12-21T09:00:00Z") });
  const call = (path: string, method = "GET", body?: unknown) => app.request(`/api/v1${path}`, {
    method, headers: { cookie: "aq_session=test", "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { call, ops, counts, booking };
};
const payCash = (call: ReturnType<typeof setup>["call"]) => call(`/crm/bookings/${bookingId}`, "PATCH", { payment: "paid", paymentMethod: "cash", washer: "Рома" });

test("остаток кассы указывает только владелец, брать наличные могут обе роли после входа", async () => {
  expect((await setup(null).call("/crm/cash")).status).toBe(401);
  const admin = setup("admin");
  expect((await admin.call("/crm/cash/count", "POST", { amount: 5000 })).status).toBe(403);
  expect(admin.counts).toHaveLength(0);
  expect((await admin.call("/crm/cash")).status).toBe(200);
  const owner = setup("owner");
  expect((await owner.call("/crm/cash/count", "POST", { amount: 5000 })).status).toBe(201);
  expect((await (await owner.call("/crm/cash")).json()).balance).toBe(5000);
});

test("касса 0 → оплата 10 000 наличными → администратор берёт расход и зарплату", async () => {
  const { call, ops } = setup("admin");
  expect((await (await call("/crm/cash")).json()).balance).toBe(0);
  expect((await payCash(call)).status).toBe(200);
  expect((await (await call("/crm/cash")).json())).toMatchObject({ balance: 10_000, received: 10_000, taken: 0 });

  // A cost needs a note; salary needs a known washer; nobody takes more than the drawer holds.
  expect((await call("/crm/cash/take", "POST", { kind: "expense", amount: 1000, comment: " " })).status).toBe(400);
  expect((await call("/crm/cash/take", "POST", { kind: "payout", amount: 1000, washer: "Вася" })).status).toBe(400);
  const tooMuch = await call("/crm/cash/take", "POST", { kind: "expense", amount: 10_001, comment: "Химия" });
  expect(tooMuch.status).toBe(409);
  expect(ops).toHaveLength(0);

  expect((await call("/crm/cash/take", "POST", { kind: "expense", amount: 1500, comment: "Химия" })).status).toBe(201);
  expect((await call("/crm/cash/take", "POST", { kind: "payout", amount: 3000, washer: "Рома" })).status).toBe(201);
  const last = await call("/crm/cash/take", "POST", { kind: "admin", amount: 1500 });
  const state = await last.json();
  expect(state).toMatchObject({ balance: 4000, received: 10_000, taken: 6000 });
  // The same money is the owner's expense, the washer's payout and the admin's settled salary.
  expect(ops.map((o) => [o["kind"], o["article"], o["washer"], o["name"], o["amount"], o["by_login"]])).toEqual([
    ["expense", "other", null, "Химия", "1500", "admin"],
    ["payout", null, "Рома", "Выплата: Рома", "3000", "admin"],
    ["expense", "admin_salary", null, "Зарплата администратора", "1500", "admin"],
  ]);
});

test("после того как владелец указал остаток, прежние наличные и изъятия не считаются", async () => {
  const { call } = setup("owner");
  await payCash(call);
  await call("/crm/cash/take", "POST", { kind: "expense", amount: 2000, comment: "Химия" });
  const state = await (await call("/crm/cash/count", "POST", { amount: 500 })).json();
  expect(state).toMatchObject({ balance: 500, received: 0, taken: 0 });
});

test("скидка: только у готовой неоплаченной мойки и не больше суммы; в кассу попадает сумма после скидки", async () => {
  const { call, booking } = setup("admin");
  expect((await call(`/crm/bookings/${bookingId}/discount`, "PUT", { amount: 10_001 })).status).toBe(409);
  expect((await call(`/crm/bookings/${bookingId}/discount`, "PUT", { amount: -5 })).status).toBe(400);
  const ok = await call(`/crm/bookings/${bookingId}/discount`, "PUT", { amount: 2500 });
  expect(ok.status).toBe(200);
  expect((await ok.json()).booking.discount).toBe(2500);
  await payCash(call);
  expect((await (await call("/crm/cash")).json()).balance).toBe(7500);
  expect((await call(`/crm/bookings/${bookingId}/discount`, "PUT", { amount: 0 })).status).toBe(409);
  expect(booking["discount"]).toBe(2500);

  const working = setup("admin");
  working.booking["wash"] = "in_progress";
  expect((await working.call(`/crm/bookings/${bookingId}/discount`, "PUT", { amount: 100 })).status).toBe(409);
});
