import { expect, test } from "bun:test";
import type { SQL } from "bun";
import { createApp } from "../src/app";

for (const role of ["admin", "owner"]) for (const payment of ["unpaid", "awaiting", "paid"]) {
  test(`${role}: early completion frees the box independently of ${payment}, and editing never expands it`, async () => {
    let row: Record<string, unknown> = { id: "6f80df14-2134-4f3c-bdb3-a3fb0f1d2a99", date: "2026-12-13", box: 1,
      start_min: 840, duration: 60, started_min: 840, finished_min: null, planned_duration: null,
      car: "Kia Rio", car_type: "седан", cls: 1, phone: "9001112233", source: "admin", package_name: "Комфорт",
      services: [{ name: "Комплекс «Комфорт»", price: 1800 }], wash: "in_progress", payment,
      confirmed: true, payment_method: payment === "paid" ? "cash" : null, washer: "Рома", bonus: 0, parking_compensation: 100 };
    const other = { ...row, id: "other", box: 2, duration: 180 };
    const query = async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join("?");
      if (text.includes("from sessions")) return [{ id: "user", login: role, role }];
      if (text.includes("select date from bookings")) return [{ date: row["date"] }];
      if (text.includes("select * from bookings where date")) return [row, other];
      if (text.includes("select * from bookings")) return [row];
      if (text.includes("update bookings set wash = ?")) {
        const keys = ["wash", "confirmed", "payment", "payment_method", "washer", "started_min", "finished_min", "duration", "planned_duration"];
        row = { ...row, ...Object.fromEntries(keys.map((key, i) => [key, values[i]])) };
        return [row];
      }
      if (text.includes("update bookings set duration")) {
        row = { ...row, duration: values[0], planned_duration: values[1], package_name: values[2], cls: values[3], services: JSON.parse(String(values[4])) };
        return [row];
      }
      return [];
    };
    const sql = Object.assign(query, { begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(query) }) as unknown as SQL;
    const app = createApp(sql, { secureCookie: false, now: () => new Date("2026-12-13T11:15:00Z") });
    const call = (path: string, method = "GET", body?: unknown) => app.request(`/api/v1${path}`, {
      method, headers: { cookie: "aq_session=test", "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const path = `/crm/bookings/${row["id"]}`;
    expect((await (await call("/slots?date=2026-12-13&pkg=Комфорт")).json()).slots).not.toContain(855);
    const finished = await call(path, "PATCH", { wash: "done" });
    expect(finished.status).toBe(200);
    expect((await finished.json()).booking).toMatchObject({ duration: 15, plannedDuration: 60, washMinutes: 15, wash: "done", payment, services: row["services"], parking: 100 });
    expect((await (await call("/slots?date=2026-12-13&pkg=Комфорт")).json()).slots).toContain(855);
    // Later payment/status saves must not change the actual finish time.
    expect((await call(path, "PATCH", { wash: "done", payment })).status).toBe(200);
    expect(row["duration"]).toBe(15);
    expect(row["finished_min"]).toBe(855);
    const edit = await call(`${path}/services`, "PUT", { duration: 90, packageName: "Комфорт", cls: 1, services: [{ name: "Мойка", price: 1900 }] });
    expect(edit.status).toBe(payment === "paid" ? 409 : 200);
    expect(row["duration"]).toBe(15);
    if (payment !== "paid") expect(row["planned_duration"]).toBe(90);
  });
}
