import { expect, test, setSystemTime } from "bun:test";
import { resetCarCatalog, searchCars } from "../src/carsbase";
test("при сбое Cars Base поиск работает по старому списку, ключ не в ошибке", async () => {
  process.env.CARSBASE_TOKEN = "SECRETKEY";
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ data: [{ id: "KIA", name: "Kia", cyrillic_name: "Киа", models: [{ id: "KIA_RIO", name: "Rio", cyrillic_name: "Рио", year_to: null }] }] }))) as any;
  expect((await searchCars("kia")).length).toBe(1);
  setSystemTime(new Date(Date.now() + 25 * 3600_000));
  globalThis.fetch = (async () => { throw new Error("ETIMEDOUT https://api.cars-base.ru/full?token=SECRETKEY"); }) as any;
  expect((await searchCars("рио"))[0].modelId).toBe("KIA_RIO");
  globalThis.fetch = real; setSystemTime(); resetCarCatalog();
});
