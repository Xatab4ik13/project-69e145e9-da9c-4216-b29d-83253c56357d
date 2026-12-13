import { afterEach, expect, spyOn, test } from "bun:test";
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