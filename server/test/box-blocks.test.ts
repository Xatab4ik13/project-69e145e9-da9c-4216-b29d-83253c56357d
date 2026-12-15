import { expect, test } from "bun:test";
import type { SQL } from "bun";
import { createApp } from "../src/app";

const date = "2026-12-15";
const setup = (role: string | null) => {
  const blocks: Record<string, unknown>[] = [];
  const bookings: Record<string, unknown>[] = [];
  const query = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    if (text.includes("from sessions")) return role ? [{ id: "user", login: role, role }] : [];
    if (text.includes("insert into box_blocks")) {
      const row = { id: `00000000-0000-4000-8000-00000000000${blocks.length}`, date: values[0], box: values[1], start_min: values[2], end_min: values[3] };
      blocks.push(row);
      return [row];
    }
    if (text.includes("delete from box_blocks")) {
      const i = blocks.findIndex((b) => b["id"] === values[0]);
      return i < 0 ? [] : blocks.splice(i, 1);
    }
    if (text.includes("from box_blocks")) return blocks;
    if (text.includes("insert into bookings")) {
      const row = { id: "6f80df14-2134-4f3c-bdb3-a3fb0f1d2a99", date: values[0], box: values[1], start_min: values[2], duration: values[3], car: "Kia Rio", car_type: "седан",
        phone: "9001112233", source: "site", package_name: "Комфорт", services: [{ name: "Комплекс «Комфорт»", price: 1800 }], wash: "scheduled", confirmed: false, payment: "unpaid" };
      bookings.push(row);
      return [row];
    }
    if (text.includes("select * from bookings where date")) return bookings;
    return [];
  };
  const sql = Object.assign(query, { begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(query) }) as unknown as SQL;
  // 11:00 Moscow time on the test day.
  const app = createApp(sql, { secureCookie: false, now: () => new Date("2026-12-15T08:00:00Z") });
  const call = (path: string, method = "GET", body?: unknown) => app.request(`/api/v1${path}`, {
    method, headers: { cookie: "aq_session=test", "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { call, blocks, bookings };
};
const slots = async (call: ReturnType<typeof setup>["call"]) => (await (await call(`/slots?date=${date}&pkg=Комфорт`)).json()).slots as number[];
const site = (start: number) => ({ date, start, car: "Kia Rio", carType: "седан", phone: "9001112233", packageName: "Комфорт",
  services: [{ name: "Комплекс «Комфорт»", price: 1800 }], extras: [], cls: 1 });
const crm = (box: number, start: number) => ({ date, box, start, duration: 60, car: "Kia Rio", carType: "седан", phone: "9001112233",
  packageName: "Комфорт", services: [{ name: "Комплекс «Комфорт»", price: 1800 }] });

test("блокировать и снимать блокировку может только владелец", async () => {
  expect((await setup(null).call("/crm/blocks", "POST", { date, box: 2, start: 840, end: 1080 })).status).toBe(401);
  const admin = setup("admin");
  expect((await admin.call("/crm/blocks", "POST", { date, box: 2, start: 840, end: 1080 })).status).toBe(403);
  expect((await admin.call("/crm/blocks/00000000-0000-4000-8000-000000000000", "DELETE")).status).toBe(403);
  expect((await admin.call(`/crm/blocks?from=${date}&to=${date}`)).status).toBe(200);
  const owner = setup("owner");
  expect((await owner.call("/crm/blocks", "POST", { date, box: 3, start: 840, end: 1080 })).status).toBe(400);
  expect((await owner.call("/crm/blocks", "POST", { date, box: 2, start: 1080, end: 840 })).status).toBe(400);
  expect((await owner.call("/crm/blocks", "POST", { date, box: 2, start: 840, end: 1400 })).status).toBe(400);
  expect(owner.blocks).toHaveLength(0);
});

test("закрытый бокс 2 с 14:00 до 18:00: сайт и CRM не могут туда записаться, после снятия время возвращается", async () => {
  const { call, blocks, bookings } = setup("owner");
  const made = await call("/crm/blocks", "POST", { date, box: 2, start: 840, end: 1080 });
  expect(made.status).toBe(201);
  const { block } = await made.json();
  expect(block).toMatchObject({ date, box: 2, start: 840, end: 1080 });
  expect((await (await call(`/crm/blocks?from=${date}&to=${date}`)).json()).blocks).toEqual([block]);

  // Box 1 is still free, so 15:00 stays on sale and the first client gets box 1.
  expect(await slots(call)).toContain(900);
  expect((await call("/bookings", "POST", site(900))).status).toBe(201);
  expect(bookings[0]?.["box"]).toBe(1);
  // Now box 1 is taken and box 2 is closed: the time is gone for the site, the app and the CRM.
  expect(await slots(call)).not.toContain(900);
  expect((await call("/bookings", "POST", site(900))).status).toBe(409);
  const refused = await call("/crm/bookings", "POST", crm(2, 900));
  expect(refused.status).toBe(409);
  expect((await refused.json()).error).toContain("Бокс 2 закрыт");
  expect(bookings).toHaveLength(1);
  // Outside the closed hours box 2 works as usual.
  expect((await call("/crm/bookings", "POST", crm(2, 1080))).status).toBe(201);

  expect((await call(`/crm/blocks/${block.id}`, "DELETE")).status).toBe(200);
  expect(blocks).toHaveLength(0);
  expect(await slots(call)).toContain(900);
  expect((await call(`/crm/blocks/${block.id}`, "DELETE")).status).toBe(404);
});
