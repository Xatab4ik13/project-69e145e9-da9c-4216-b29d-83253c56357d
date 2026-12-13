import { afterEach, expect, spyOn, test } from "bun:test";
import type { SQL } from "bun";
import { createApp } from "../src/app";
import { carMarks, carModels, searchCars } from "../src/carsbase";

afterEach(() => { globalThis.fetch = originalFetch; });
const originalFetch = globalThis.fetch;

test("catalog returns every model for the selected brand, not just 12 suggestions", async () => {
  const fetchMock = spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: [
    { id: "TOYOTA", name: "Toyota", cyrillic_name: "Тойота", models: [{ id: "CAMRY", name: "Camry", cyrillic_name: "Камри" }] },
    { id: "BMW", name: "BMW", cyrillic_name: "БМВ", models: Array.from({ length: 20 }, (_, i) => ({ id: `X${i + 1}`, name: `X${i + 1}`, cyrillic_name: `Икс ${i + 1}` })) },
  ] }), { headers: { "content-type": "application/json" } }));
  expect((await carMarks()).map((m) => m.name)).toEqual(["BMW", "Toyota"]);
  const list = await carModels("BMW");
  expect(list).toHaveLength(20);
  expect(list.every((m) => m.markId === "BMW")).toBe(true);
  expect(list[0]?.modelName).toBe("X1");
  expect(list[1]?.modelName).toBe("X2");
  expect(await carModels("UNKNOWN")).toEqual([]);
  expect(await searchCars("BMW")).toHaveLength(12);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("both CRM roles can correct the catalog car in every state without repricing the order", async () => {
  spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    const data = url.includes("/full") ? [{ id: "BMW", name: "BMW", cyrillic_name: "БМВ", models: [{ id: "X1", name: "X1", cyrillic_name: "Икс 1" }] }]
      : url.includes("/generations") ? [{ id: "gen", year_from: 2025 }]
      : url.includes("/configurations") ? [{ id: "conf", generation_id: "gen", name: "внедорожник", body_type: "ALLROAD" }]
      : url.includes("/modifications") ? [{ id: "mod" }]
      : [{ body_size: "4900" }];
    return new Response(JSON.stringify({ data }), { headers: { "content-type": "application/json" } });
  });
  for (const role of ["admin", "owner"]) for (const wash of ["scheduled", "in_progress", "done", "cancelled"] as const) for (const payment of ["unpaid", "awaiting", "paid"] as const) {
    let row = { id: "6f80df14-2134-4f3c-bdb3-a3fb0f1d2a99", date: "2026-12-13", box: 1, start_min: 720, duration: 50,
      car: "Kia Rio", car_type: "седан", cls: 1, phone: "9001112233", source: "admin", package_name: "Комфорт",
      services: [{ name: "Комплекс «Комфорт»", price: 1800 }], wash, payment, confirmed: true, payment_method: "cash", washer: "Рома", bonus: 200, parking_compensation: 100 };
    const before = { ...row };
    const query = async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join("?");
      if (text.includes("from sessions")) return [{ id: "user", login: role, role }];
      if (text.includes("select * from bookings")) return [row];
      if (text.includes("update bookings set car")) {
        expect(text).not.toMatch(/services\s*=|duration\s*=|payment\s*=|bonus\s*=/);
        row = { ...row, car: String(values[0]), car_type: String(values[1]), cls: Number(values[2]) };
        return [row];
      }
      if (text.includes("insert into client_cars")) return [{ id: "car", car: row.car, carType: row.car_type, cls: row.cls }];
      return [];
    };
    const sql = Object.assign(query, { begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(query) }) as unknown as SQL;
    const app = createApp(sql, { secureCookie: false });
    const call = (cookie: boolean) => app.request(`/api/v1/crm/bookings/${row.id}/car`, { method: "PUT",
      headers: { "content-type": "application/json", ...(cookie ? { cookie: "aq_session=test" } : {}) },
      body: JSON.stringify({ markId: "BMW", modelId: "X1" }) });
    expect((await call(false)).status).toBe(401);
    const res = await call(true);
    expect(res.status).toBe(200);
    const { booking } = await res.json();
    expect(booking.car).toBe("BMW X1");
    expect(booking.cls).toBe(3);
    expect({ ...row, car: before.car, car_type: before.car_type, cls: before.cls }).toEqual(before);
    expect(booking).toMatchObject({ duration: 50, services: before.services, wash, payment, bonus: 200, parking: 100, washer: "Рома" });
  }
});
