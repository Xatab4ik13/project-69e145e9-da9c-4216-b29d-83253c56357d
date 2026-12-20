import { afterEach, expect, spyOn, test } from "bun:test";
import type { SQL } from "bun";
import { createApp } from "../src/app";
import { resetCarCatalog } from "../src/carsbase";
import { refreshSavedClasses } from "../src/class-refresh";
import { DEFAULT_SERVICE_CATALOG } from "../../src/lib/crm/services";
import { PACKAGES, catalogDuration, classPrice } from "../../src/lib/crm/booking-rules";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; resetCarCatalog(); delete process.env["CARSBASE_TOKEN"]; });

/** Cars Base отвечает габаритами в реальных полях словаря: body_size, width, height. */
function carsBase(size: Record<string, unknown> | "down") {
  process.env["CARSBASE_TOKEN"] = "test";
  resetCarCatalog();
  return spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (size === "down") throw new Error("ETIMEDOUT");
    const data = url.includes("/full") ? [{ id: "KIA", name: "Kia", cyrillic_name: "Киа", models: [{ id: "KIA_SPORTAGE", name: "Sportage", cyrillic_name: "Спортейдж" }] }]
      : url.includes("/generations") ? [{ id: "gen", year_from: 2025 }]
      : url.includes("/configurations") ? [{ id: "conf", generation_id: "gen", name: "Внедорожник 5 дв.", body_type: "ALLROAD_5_DOORS" }]
      : url.includes("/modifications") ? [{ id: "mod" }] : [size];
    return new Response(JSON.stringify({ data }));
  });
}

function setup(override: number | null = null) {
  const inserted: unknown[][] = [];
  const query = async (strings: TemplateStringsArray, ...v: unknown[]) => {
    const text = strings.join("?");
    if (text.includes("from sessions")) return [{ id: "user", login: "admin", role: "admin" }];
    if (text.includes("class_override and cls is not null")) return override ? [{ cls: override }] : [];
    if (text.includes("insert into bookings")) {
      // Сайт передаёт ещё и источник записи, поэтому приводим порядок значений к порядку CRM.
      if (typeof v[8] === "string" && !String(v[9]).startsWith("[")) v = [...v.slice(0, 8), ...v.slice(9)];
      inserted.push(v);
      return [{ id: crypto.randomUUID(), date: v[0], box: v[1], start_min: v[2], duration: v[3], car: v[4], car_type: v[5], cls: v[6], phone: v[7],
        source: "admin", package_name: v[8], services: JSON.parse(String(v[9])), confirmed: false, parking_compensation: 100, wash: "scheduled", payment: "unpaid" }];
    }
    return [];
  };
  const sql = Object.assign(query, { begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(query) }) as unknown as SQL;
  const app = createApp(sql, { secureCookie: false, now: () => new Date("2026-12-13T08:00:00Z") });
  const pkg = PACKAGES[0]!.name;
  const price = (cls: 1 | 2 | 3 | 4) => classPrice(DEFAULT_SERVICE_CATALOG, pkg, cls, 0);
  const minutes = (cls: 1 | 2 | 3 | 4) => catalogDuration(DEFAULT_SERVICE_CATALOG, pkg, [], cls);
  // Клиент присылает II класс и его цену — сервер обязан проверить по каталогу.
  const crm = () => app.request("/api/v1/crm/bookings", { method: "POST", headers: { "content-type": "application/json", cookie: "aq_session=test" },
    body: JSON.stringify({ date: "2026-12-13", box: 1, start: 900, duration: minutes(2), car: "Kia Sportage", carType: "внедорожник", cls: 2, phone: "9001112233",
      packageName: pkg, services: [{ name: `Комплекс «${pkg}»`, price: price(2) }] }) });
  const site = () => app.request("/api/v1/bookings", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ date: "2026-12-13", start: 900, car: "Kia Sportage", carType: "внедорожник", cls: 2, phone: "9001112233",
      packageName: pkg, services: [{ name: `Комплекс «${pkg}»`, price: price(2) }], extras: [] }) });
  return { crm, site, inserted, price, minutes };
}
const saved = (v: unknown[]) => ({ duration: v[3], cls: v[6], price: (JSON.parse(String(v[9])) as { price: number }[])[0]!.price });

test("Kia Sportage 4485×1855×1645 = 29,18 м²: сайт и CRM записывают III класс с его ценой и временем, хотя прислан II", async () => {
  carsBase({ body_size: "4485", width: "1855", height: "1645" });
  const t = setup();
  expect(t.price(3)).not.toBe(t.price(2));
  for (const call of [t.crm, t.site]) {
    expect((await call()).status).toBe(201);
    expect(saved(t.inserted.at(-1)!)).toEqual({ duration: t.minutes(3), cls: 3, price: t.price(3) });
  }
});

test("короткий кроссовер 4300×1790×1620 = 27,43 м² остаётся во II классе", async () => {
  carsBase({ body_size: "4300", width: "1790", height: "1620" });
  const t = setup();
  expect((await t.crm()).status).toBe(201);
  expect(saved(t.inserted.at(-1)!)).toEqual({ duration: t.minutes(2), cls: 2, price: t.price(2) });
});

test("ручной класс администратора важнее расчёта по площади", async () => {
  const fetchMock = carsBase({ body_size: "4485", width: "1855", height: "1645" });
  const t = setup(2);
  for (const call of [t.crm, t.site]) {
    expect((await call()).status).toBe(201);
    expect(saved(t.inserted.at(-1)!)).toEqual({ duration: t.minutes(2), cls: 2, price: t.price(2) });
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

test("без ширины и высоты — резерв по длине; без длины — III", async () => {
  carsBase({ body_size: "4485", width: "", height: null });
  let t = setup();
  expect((await t.crm()).status).toBe(201);
  expect(saved(t.inserted.at(-1)!).cls).toBe(2);
  carsBase({ body_size: "0", width: "1855", height: "1645" });
  t = setup();
  expect((await t.crm()).status).toBe(201);
  expect(saved(t.inserted.at(-1)!).cls).toBe(3);
});

test("при сбое Cars Base запись не блокируется и идёт с присланным классом", async () => {
  carsBase("down");
  const t = setup();
  expect((await t.site()).status).toBe(201);
  expect(saved(t.inserted.at(-1)!)).toEqual({ duration: t.minutes(2), cls: 2, price: t.price(2) });
});

test("сохранённые автоматические категории пересчитываются один раз, ручные и заказы не трогаются", async () => {
  const sleep = spyOn(Bun, "sleep").mockResolvedValue(undefined);
  try {
  carsBase({ body_size: "4485", width: "1855", height: "1645" });
  const queries: { text: string; v: unknown[] }[] = [];
  const query = async (strings: TemplateStringsArray, ...v: unknown[]) => {
    const text = strings.join("?"); queries.push({ text, v });
    return text.includes("select distinct car") ? [{ car: "Kia Sportage" }, { car: "Самодельный багги" }] : [];
  };
  expect(await refreshSavedClasses(query as unknown as SQL)).toBe(2);
  expect(queries[0]!.text).toContain("cls_rule < 2 and not class_override");
  expect(queries[0]!.v).toEqual([1]);
  expect(sleep.mock.calls.every(([ms]) => ms === 1000)).toBe(true);
  expect(sleep).toHaveBeenCalledTimes(5);
  const updates = queries.filter((q) => q.text.includes("update client_cars"));
  expect(updates.map((q) => [q.v[0], q.v[1]])).toEqual([[3, "Kia Sportage"], [null, "Самодельный багги"]]);
  expect(updates.every((q) => q.text.includes("not class_override") && q.text.includes("coalesce"))).toBe(true);
  expect(queries.some((q) => /bookings|payments/.test(q.text))).toBe(false);
  carsBase("down");
  await expect(refreshSavedClasses(query as unknown as SQL)).rejects.toThrow();
  expect(await refreshSavedClasses(query as unknown as SQL).catch(() => "again")).toBe("again");
  } finally { sleep.mockRestore(); }
});
