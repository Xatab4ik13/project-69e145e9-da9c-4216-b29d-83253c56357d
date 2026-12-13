import { expect, test } from "bun:test";
import type { SQL } from "bun";
import { createApp } from "../src/app";
for (const role of ["admin", "owner"]) test(`${role}: CRM accepts no phone only by explicit choice; site still requires phone`, async () => {
  let savedPhone: unknown;
  const queries: string[] = [];
  const query = async (strings: TemplateStringsArray, ...v: unknown[]) => {
    const text = strings.join("?"); queries.push(text);
    if (text.includes("from sessions")) return [{ id: "user", login: role, role }];
    if (text.includes("insert into bookings")) {
      savedPhone = v[7];
      return [{ id: crypto.randomUUID(), date: v[0], box: v[1], start_min: v[2], duration: v[3], car: v[4], car_type: v[5], cls: v[6], phone: v[7],
        source: "admin", package_name: v[8], services: JSON.parse(String(v[9])), confirmed: v[10], parking_compensation: v[11], wash: "scheduled", payment: "unpaid" }];
    }
    return [];
  };
  const sql = Object.assign(query, { begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(query) }) as unknown as SQL;
  const app = createApp(sql, { secureCookie: false, now: () => new Date("2026-12-13T11:00:00Z") });
  const data = { date: "2026-12-13", box: 1, start: 900, duration: 60, car: "Kia Rio", carType: "седан", cls: 1, phone: "", packageName: "Комфорт", services: [{ name: "Мойка", price: 1800 }] };
  const call = (path: string, body: unknown, signedIn = true) => app.request(`/api/v1${path}`, { method: "POST", headers: { "content-type": "application/json", ...(signedIn ? { cookie: "aq_session=test" } : {}) }, body: JSON.stringify(body) });
  expect((await call("/crm/bookings", { ...data, noPhone: true }, false)).status).toBe(401);
  expect((await call("/crm/bookings", data)).status).toBe(400);
  expect((await call("/crm/bookings", { ...data, noPhone: false })).status).toBe(400);
  expect((await call("/crm/bookings", { ...data, phone: "123" })).status).toBe(400);
  const result = await call("/crm/bookings", { ...data, noPhone: true, phone: "9001112233" });
  expect(result.status).toBe(201);
  expect((await result.json()).booking).toMatchObject({ duration: 60, parking: 100 });
  expect(savedPhone).toBe("");
  expect(queries.some((q) => q.includes("insert into clients") || q.includes("insert into client_cars"))).toBe(false);
  expect((await call("/bookings", { ...data, noPhone: true })).status).toBe(400);
  const normal = await call("/crm/bookings", { ...data, phone: "9001112233" });
  expect(normal.status).toBe(201);
  expect((await normal.json()).booking.phone).toBe("9001112233");
});
