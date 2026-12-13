import { afterEach, expect, spyOn, test } from "bun:test";
import type { SQL } from "bun";
import { createApp } from "../src/app";
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const firstId = "6f80df14-2134-4f3c-bdb3-a3fb0f1d2a99";
const otherId = "6f80df14-2134-4f3c-bdb3-a3fb0f1d2a98";
function setup(role: string) {
  spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    const data = url.includes("/full") ? [{ id: "BMW", name: "BMW", models: [{ id: "X1", name: "X1" }] }]
      : url.includes("/generations") ? [{ id: "gen", year_from: 2025 }]
      : url.includes("/configurations") ? [{ id: "conf", generation_id: "gen", name: "внедорожник", body_type: "ALLROAD" }]
      : url.includes("/modifications") ? [{ id: "mod" }] : [{ body_size: "4900" }];
    return new Response(JSON.stringify({ data }));
  });
  type Car = { id: string; phone: string; car: string; carType: string; cls: number };
  let cars: Car[] = [{ id: firstId, phone: "9001112233", car: "Kia Rio", carType: "седан", cls: 1 }, { id: otherId, phone: "9009992233", car: "Lada Vesta", carType: "седан", cls: 1 }];
  const queries: string[] = [];
  const query = async (strings: TemplateStringsArray, ...v: unknown[]) => {
    const text = strings.join("?"); queries.push(text);
    if (text.includes("from sessions")) return [{ id: "user", login: role, role }];
    if (text.includes("select id, phone, car")) return cars;
    if (text.includes("select id, car from client_cars")) return cars.filter((c) => c.phone === v[0]);
    if (text.includes('select car, last_used_at')) return cars.filter((c) => c.phone === v[0]).map((c) => ({ car: c.car, lastUsed: "2026-12-13" }));
    if (text.includes("insert into client_cars")) {
      const car = { id: crypto.randomUUID(), phone: String(v[0]), car: String(v[1]), carType: String(v[2]), cls: Number(v[3]) };
      cars.push(car); return [car];
    }
    if (text.includes("update client_cars set car")) {
      cars = cars.map((c) => c.id === v[4] && c.phone === v[5] ? { ...c, car: String(v[0]), carType: String(v[1]), cls: Number(v[2]) } : c); return [];
    }
    if (text.includes("delete from client_cars where id")) {
      const removed = cars.filter((c) => c.id === v[0] && c.phone === v[1]); cars = cars.filter((c) => !removed.includes(c)); return removed;
    }
    return [];
  };
  const sql = Object.assign(query, { begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(query) }) as unknown as SQL;
  const app = createApp(sql, { secureCookie: false });
  const call = (path: string, method = "GET", body?: unknown, signedIn = true) => app.request(`/api/v1${path}`, { method,
    headers: { "content-type": "application/json", ...(signedIn ? { cookie: "aq_session=test" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { call, queries, cars: () => cars };
}
for (const role of ["admin", "owner"]) {
  test(`${role}: adding a sixth car does not silently remove any saved car`, async () => {
    const { call, cars } = setup(role);
    for (let i = 0; i < 4; i++) cars().push({ id: crypto.randomUUID(), phone: "9001112233", car: `Toyota ${i}`, carType: "седан", cls: 1 });
    const before = [...cars()];
    expect((await call("/crm/clients/9001112233/cars", "POST", { markId: "BMW", modelId: "X1" })).status).toBe(409);
    expect(cars()).toEqual(before);
  });
  test(`${role}: add, replace and delete saved cars without changing orders`, async () => {
    const { call, queries, cars } = setup(role);
    const base = "/crm/clients/9001112233/cars";
    const model = { markId: "BMW", modelId: "X1" };
    expect((await call("/crm/clients/cars", "GET", undefined, false)).status).toBe(401);
    expect((await call(base, "POST", model, false)).status).toBe(401);
    expect((await call(`${base}/${firstId}`, "PUT", model, false)).status).toBe(401);
    expect((await call(`${base}/${firstId}`, "DELETE", undefined, false)).status).toBe(401);
    expect((await call(`${base}/${otherId}`, "PUT", model)).status).toBe(404);
    expect((await call(`${base}/${otherId}`, "DELETE")).status).toBe(404);
    expect((await call(base, "POST", { ...model, modelId: "NOT_A_MODEL" })).status).toBe(400);
    expect((await call(`${base}/${firstId}`, "PUT", model)).status).toBe(200);
    expect(cars().find((c) => c.id === firstId)).toMatchObject({ car: "BMW X1", cls: 3 });
    expect((await call(base, "POST", model)).status).toBe(409);
    expect((await call(`${base}/${firstId}`, "DELETE")).status).toBe(200);
    expect((await call(base, "POST", model)).status).toBe(201);
    const garage = await (await call("/crm/clients/cars")).json();
    expect(garage.cars.filter((c: Car) => c.phone === "9001112233").map((c: Car) => c.car)).toEqual(["BMW X1"]);
    expect(cars().find((c) => c.id === otherId)?.car).toBe("Lada Vesta");
    expect(queries.some((q) => /update bookings|delete from bookings|payments/.test(q))).toBe(false);
  });
}
type Car = { phone: string; car: string };
