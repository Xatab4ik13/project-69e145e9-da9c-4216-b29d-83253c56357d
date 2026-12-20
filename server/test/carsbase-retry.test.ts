import { afterEach, expect, setSystemTime, spyOn, test } from "bun:test";
import { carInfo, resetCarCatalog, searchCars } from "../src/carsbase";

const originalFetch = globalThis.fetch;
const originalToken = process.env["CARSBASE_TOKEN"];
afterEach(() => {
  globalThis.fetch = originalFetch;
  setSystemTime();
  resetCarCatalog();
  if (originalToken === undefined) delete process.env["CARSBASE_TOKEN"];
  else process.env["CARSBASE_TOKEN"] = originalToken;
});

test("429 respects Retry-After across catalog endpoints and retries after the deadline", async () => {
  resetCarCatalog(); process.env["CARSBASE_TOKEN"] = "test";
  const now = Date.now(); setSystemTime(new Date(now));
  const fetch = spyOn(globalThis, "fetch").mockResolvedValue(new Response("", { status: 429, headers: { "retry-after": "120" } }));
  await expect(carInfo("KIA_SPORTAGE")).rejects.toThrow("429");
  await expect(searchCars("kia")).rejects.toThrow("429");
  setSystemTime(new Date(now + 119_000));
  await expect(carInfo("KIA_SPORTAGE")).rejects.toThrow("429");
  expect(fetch).toHaveBeenCalledTimes(1);
  fetch.mockResolvedValue(new Response(JSON.stringify({ data: [] })));
  setSystemTime(new Date(now + 120_001));
  expect(await searchCars("kia")).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("an expired known class survives 429 and repeated reads use the cached value", async () => {
  resetCarCatalog(); process.env["CARSBASE_TOKEN"] = "test";
  const now = Date.now(); setSystemTime(new Date(now));
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    const data = url.includes("/generations") ? [{ id: "g", year_from: 2025 }]
      : url.includes("/configurations") ? [{ id: "c", generation_id: "g", name: "внедорожник", body_type: "ALLROAD" }]
      : url.includes("/modifications") ? [{ id: "m" }]
      : [{ body_size: "4485", width: "1855", height: "1645" }];
    return new Response(JSON.stringify({ data }));
  });
  expect((await carInfo("KIA_SPORTAGE")).cls).toBe(3);
  setSystemTime(new Date(now + 25 * 3600_000));
  fetch.mockResolvedValue(new Response("", { status: 429 }));
  expect((await carInfo("KIA_SPORTAGE")).cls).toBe(3);
  const calls = fetch.mock.calls.length;
  expect((await carInfo("KIA_SPORTAGE")).cls).toBe(3);
  expect(fetch).toHaveBeenCalledTimes(calls);
  // Background refresh must fail, not certify the stale fallback as the new class rule.
  await expect(carInfo("KIA_SPORTAGE", true)).rejects.toThrow("429");
  expect(fetch).toHaveBeenCalledTimes(calls);
});