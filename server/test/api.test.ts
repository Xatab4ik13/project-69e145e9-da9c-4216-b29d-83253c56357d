// Needs a throwaway database: TEST_DATABASE_URL=postgres://... bun test
import { beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp } from "../src/app";
import { tbankToken } from "../src/tbank";

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d("Aquarius API", () => {
  const sql = new SQL(url ?? "postgres://localhost/none");
  // 2026-11-11 12:30 Moscow
  const app = createApp(sql, { secureCookie: false, now: () => new Date("2026-11-11T09:30:00Z") });
  const call = (path: string, init: RequestInit = {}, cookie = "") =>
    app.request(`/api/v1${path}`, { ...init, headers: { "content-type": "application/json", "x-forwarded-for": crypto.randomUUID(), ...(cookie ? { cookie } : {}), ...init.headers } });
  const login = async (l: string) => {
    const res = await call("/auth/login", { method: "POST", body: JSON.stringify({ login: l, password: "secret123" }) });
    return res.headers.get("set-cookie")?.split(";")[0] ?? "";
  };
  const site = (start: number, extras: string[] = []) => call("/bookings", { method: "POST", body: JSON.stringify({
    date: "2026-11-12", start, car: "Kia Rio", carType: "седан", phone: "9001112233", packageName: "Комфорт",
    services: [{ name: "Комплекс «Комфорт»", price: 1600 }], extras }) });

  beforeAll(async () => {
    await sql.unsafe("drop schema public cascade; create schema public;");
    const dir = join(import.meta.dir, "..", "migrations");
    for (const f of readdirSync(dir).filter((file) => file.endsWith(".sql")).sort())
      await sql.unsafe(readFileSync(join(dir, f), "utf8"));
    const hash = await Bun.password.hash("secret123");
    await sql`insert into users (login, password_hash, role) values ('owner', ${hash}, 'owner'), ('admin', ${hash}, 'admin')`;
  });

  test("wrong password is rejected", async () => {
    const res = await call("/auth/login", { method: "POST", body: JSON.stringify({ login: "owner", password: "nope" }) });
    expect(res.status).toBe(401);
  });

  test("CRM is closed without login", async () => {
    expect((await call("/crm/bookings?from=2026-11-01&to=2026-11-30")).status).toBe(401);
  });

  test("each account gets its own role", async () => {
    expect(await (await call("/auth/me", {}, await login("owner"))).json()).toEqual({ login: "owner", role: "owner" });
    expect(await (await call("/auth/me", {}, await login("admin"))).json()).toEqual({ login: "admin", role: "admin" });
  });

  test("camera list, playlists and fragments require a live owner session", async () => {
    const admin = await login("admin");
    const owner = await login("owner");
    const paths = ["/crm/cameras", "/crm/cameras/1/index.m3u8", "/crm/cameras/1/seg1798312416.ts"];
    for (const path of paths) {
      expect((await call(path)).status).toBe(401);
      expect((await call(path, {}, admin)).status).toBe(403);
    }
    const res = await call(paths[0], {}, owner);
    expect(res.status).toBe(200);
    expect((await res.json()).channels).toEqual([1, 2, 3, 4, 5, 7, 9]);
    expect(res.headers.get("cache-control")).toContain("no-store");
    for (const suffix of ["6/index.m3u8", "01/index.m3u8", "1/other.ts", "9/seg123.ts", "1/..%2Findex.m3u8"]) {
      expect((await call("/crm/cameras/" + suffix, {}, owner)).status).toBe(404);
    }
    await call("/auth/logout", { method: "POST" }, owner);
    for (const path of paths) expect((await call(path, {}, owner)).status).toBe(401);
  });

  test("only the owner saves the price list", async () => {
    const body = JSON.stringify({ catalog: [] });
    expect((await call("/crm/prices", { method: "PUT", body }, await login("admin"))).status).toBe(403);
    expect((await call("/crm/prices", { method: "PUT", body }, await login("owner"))).status).toBe(200);
  });

  test("site booking: 60 min slot plus add-on minutes, box 1 then box 2, third is refused", async () => {
    const a = await site(11 * 60, ["Антидождь"]);
    expect(a.status).toBe(201);
    expect((await a.json()).duration).toBe(80);
    expect((await site(11 * 60)).status).toBe(201);
    expect((await site(11 * 60)).status).toBe(409);
    const cookie = await login("admin");
    const list = (await (await call("/crm/bookings?from=2026-11-12&to=2026-11-12", {}, cookie)).json()).bookings;
    expect(list.every((b: { parking: number }) => b.parking === 100)).toBe(true);
    expect(list.map((b: { box: number }) => b.box).sort()).toEqual([1, 2]);
    expect(list.every((b: { source: string; confirmed: boolean }) => b.source === "site" && !b.confirmed)).toBe(true);
  });

  test("past time cannot be booked from the site", async () => {
    const res = await call("/bookings", { method: "POST", body: JSON.stringify({
      date: "2026-11-11", start: 11 * 60, car: "Kia Rio", phone: "9001112233", packageName: "Стандарт", services: [{ name: "x", price: 1 }] }) });
    expect(res.status).toBe(409);
  });

  test("free slots skip the taken hour", async () => {
    const { slots } = await (await call("/slots?date=2026-11-12")).json();
    expect(slots).not.toContain(11 * 60);
    expect(slots).toContain(10 * 60);
  });

  test("confirmed booking starts by itself when its time comes", async () => {
    const cookie = await login("admin");
    const res = await call("/crm/bookings", { method: "POST", body: JSON.stringify({
      date: "2026-11-11", box: 1, start: 13 * 60, duration: 60, car: "Lada", phone: "9001112233", packageName: "Стандарт", services: [{ name: "x", price: 1200 }] }) }, cookie);
    const { booking } = await res.json();
    await call(`/crm/bookings/${booking.id}`, { method: "PATCH", body: JSON.stringify({ confirmed: true }) }, cookie);
    const later = createApp(sql, { secureCookie: false, now: () => new Date("2026-11-11T10:05:00Z") });
    const list = await (await later.request("/api/v1/crm/bookings?from=2026-11-11&to=2026-11-11", { headers: { cookie } })).json();
    expect(list.bookings.find((b: { id: string }) => b.id === booking.id).wash).toBe("in_progress");
  });
  test("ten simultaneous bookings for one time: at most one per box", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => call("/bookings", { method: "POST", body: JSON.stringify({
      date: "2026-11-13", start: 15 * 60, car: "Kia Rio", carType: "седан", phone: "9001112233", packageName: "Комфорт",
      services: [{ name: "x", price: 1 }], extras: [] }) })));
    expect(results.filter((r) => r.status === 201).length).toBe(2);
    expect(results.filter((r) => r.status === 409).length).toBe(8);
  });

  test("database refuses an overlapping booking in one box even past the app checks", async () => {
    const row = { date: "2026-11-14", box: 1, start_min: 600, duration: 60, car: "a", source: "admin", package_name: "x", services: "[]" };
    await sql`insert into bookings ${sql(row)}`;
    let code = "";
    try { await sql`insert into bookings ${sql({ ...row, start_min: 630 })}`; } catch (e) { code = (e as { errno?: string }).errno ?? ""; }
    expect(code).toBe("23P01");
    await sql`insert into bookings ${sql({ ...row, start_min: 660 })}`;
  });
  test("finance: owner records payments and plan, admin only reads", async () => {
    const owner = await login("owner");
    const admin = await login("admin");
    const op = { date: "2026-11-01", kind: "expense", article: "rent", name: "Аренда", amount: 97955.5 };
    expect((await call("/crm/finance/ops", { method: "POST", body: JSON.stringify(op) }, admin)).status).toBe(403);
    const res = await call("/crm/finance/ops", { method: "POST", body: JSON.stringify(op) }, owner);
    expect(res.status).toBe(201);
    const { op: saved } = await res.json();
    await call("/crm/finance/plan", { method: "PUT", body: JSON.stringify({ month: "2026-12", article: "rent", amount: 100000 }) }, owner);
    const fin = await (await call("/crm/finance", {}, admin)).json();
    expect(fin.ops.map((o: { amount: number }) => o.amount)).toEqual([97955.5]);
    expect(fin.overrides).toEqual({ "2026-12": { rent: 100000 } });
    await call(`/crm/finance/ops/${saved.id}`, { method: "DELETE" }, owner);
    expect((await (await call("/crm/finance", {}, owner)).json()).ops).toEqual([]);
  });

  test("a CRM booking is confirmed by the client from the app", async () => {
    const cookie = await login("admin");
    const phone = "9003334455";
    const res = await call("/crm/bookings", { method: "POST", body: JSON.stringify({
      date: "2026-11-20", box: 1, start: 12 * 60, duration: 60, car: "Kia Rio", phone, packageName: "Стандарт",
      services: [{ name: "x", price: 1200 }] }) }, cookie);
    const { booking } = await res.json();
    expect(booking.confirmed).toBe(false);
    const token = crypto.randomUUID() + crypto.randomUUID();
    const hash = new Bun.CryptoHasher("sha256").update(token).digest("hex");
    await sql`insert into client_sessions (token_hash, phone, expires_at) values (${hash}, ${phone}, now() + interval '1 day')`;
    const conf = await call(`/client/bookings/${booking.id}/confirm`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
    expect(conf.status).toBe(200);
    expect((await conf.json()).booking.confirmed).toBe(true);
    const list = (await (await call("/crm/bookings?from=2026-11-20&to=2026-11-20", {}, cookie)).json()).bookings;
    expect(list.find((b: { id: string }) => b.id === booking.id).confirmed).toBe(true);
  });

  test("unpaid services can be edited across an overlap, but new bookings still cannot take that time", async () => {
    const cookie = await login("admin");
    const make = (start: number, duration = 60) => call("/crm/bookings", { method: "POST", body: JSON.stringify({
      date: "2026-11-22", box: 1, start, duration, car: "Kia Rio", phone: "9001112233", packageName: "Комфорт",
      services: [{ name: "Комплекс «Комфорт»", price: 1600 }] }) }, cookie);
    const first = await (await make(12 * 60)).json();
    expect((await make(13 * 60)).status).toBe(201);
    expect((await call(`/crm/bookings/${first.booking.id}`, { method: "PATCH", body: JSON.stringify({ wash: "in_progress" }) }, cookie)).status).toBe(200);
    const edited = await call(`/crm/bookings/${first.booking.id}/services`, { method: "PUT", body: JSON.stringify({
      duration: 120, packageName: "Люкс", services: [{ name: "Комплекс «Люкс»", price: 1900 }, { name: "Антидождь", price: 2100 }] }) }, cookie);
    expect(edited.status).toBe(200);
    expect((await edited.json()).booking).toMatchObject({ duration: 120, packageName: "Люкс", wash: "in_progress" });
    expect((await make(12 * 60 + 30, 30)).status).toBe(409);

    await call(`/crm/bookings/${first.booking.id}`, { method: "PATCH", body: JSON.stringify({ wash: "done", payment: "awaiting", paymentMethod: "app" }) }, cookie);
    const readyEdit = await call(`/crm/bookings/${first.booking.id}/services`, { method: "PUT", body: JSON.stringify({
      duration: 100, packageName: "Комфорт", services: [{ name: "Комплекс «Комфорт»", price: 1600 }] }) }, cookie);
    expect(readyEdit.status).toBe(200);
    process.env.TBANK_TERMINAL_KEY = "test-terminal";
    process.env.TBANK_PASSWORD = "test-password";
    const notification: Record<string, unknown> = { TerminalKey: "test-terminal", Amount: 400000, OrderId: "old-service-price", Status: "CONFIRMED", Success: true };
    notification.Token = tbankToken(notification, "test-password");
    await sql`insert into payments (order_id, booking_id, amount) values ('old-service-price', ${first.booking.id}, 400000)`;
    expect((await call("/payments/tbank/notify", { method: "POST", body: JSON.stringify(notification) })).status).toBe(200);
    const [notPaidByOldLink] = await sql`select payment from bookings where id = ${first.booking.id}`;
    expect(notPaidByOldLink.payment).toBe("awaiting");
    await call(`/crm/bookings/${first.booking.id}`, { method: "PATCH", body: JSON.stringify({ payment: "paid" }) }, cookie);
    const paidEdit = await call(`/crm/bookings/${first.booking.id}/services`, { method: "PUT", body: JSON.stringify({
      duration: 60, packageName: "Стандарт", services: [{ name: "Комплекс «Стандарт»", price: 1200 }] }) }, cookie);
    expect(paidEdit.status).toBe(409);
  });

  test("closing a wash with cash or terminal requires a washer", async () => {
    const cookie = await login("owner");
    const res = await call("/crm/bookings", { method: "POST", body: JSON.stringify({
      date: "2026-11-21", box: 2, start: 12 * 60, duration: 60, car: "Lada", phone: "9005556677", packageName: "Стандарт",
      services: [{ name: "x", price: 1200 }] }) }, cookie);
    const { booking } = await res.json();
    await call(`/crm/bookings/${booking.id}`, { method: "PATCH", body: JSON.stringify({ wash: "done", payment: "awaiting", paymentMethod: "cash" }) }, cookie);
    const noWasher = await call(`/crm/bookings/${booking.id}`, { method: "PATCH", body: JSON.stringify({ payment: "paid" }) }, cookie);
    expect(noWasher.status).toBe(400);
    const withWasher = await call(`/crm/bookings/${booking.id}`, { method: "PATCH", body: JSON.stringify({ payment: "paid", washer: "Рома" }) }, cookie);
    expect(withWasher.status).toBe(200);
    expect((await withWasher.json()).booking.washer).toBe("Рома");
  });

  test("phone can be corrected after payment, but a booking with bonuses cannot move to another client", async () => {
    const cookie = await login("admin");
    const res = await call("/crm/bookings", { method: "POST", body: JSON.stringify({
      date: "2026-11-23", box: 1, start: 12 * 60, duration: 60, car: "Kia Rio", cls: 1, phone: "9006661111", packageName: "Стандарт",
      services: [{ name: "Комплекс «Стандарт»", price: 1200 }] }) }, cookie);
    const { booking } = await res.json();
    await call(`/crm/bookings/${booking.id}`, { method: "PATCH", body: JSON.stringify({ wash: "done", payment: "paid", paymentMethod: "cash", washer: "Рома" }) }, cookie);
    const changed = await call(`/crm/bookings/${booking.id}/phone`, { method: "PUT", body: JSON.stringify({ phone: "9006662222" }) }, cookie);
    expect(changed.status).toBe(200);
    expect((await changed.json()).booking.phone).toBe("9006662222");

    const bonusRes = await call("/crm/bookings", { method: "POST", body: JSON.stringify({
      date: "2026-11-23", box: 1, start: 13 * 60, duration: 60, car: "Kia Rio", cls: 1, phone: "9006663333", packageName: "Стандарт",
      services: [{ name: "Комплекс «Стандарт»", price: 1200 }] }) }, cookie);
    const bonusBooking = (await bonusRes.json()).booking;
    await sql`update bookings set bonus = 100 where id = ${bonusBooking.id}`;
    expect((await call(`/crm/bookings/${bonusBooking.id}/phone`, { method: "PUT", body: JSON.stringify({ phone: "9006664444" }) }, cookie)).status).toBe(409);
  });

  test("manual car class is remembered only for this client's car and reprices the next booking", async () => {
    await sql`delete from price_catalog`;
    const cookie = await login("admin");
    const make = (date: string, phone = "9007771111", cls = 2, price = 1800) => call("/crm/bookings", { method: "POST", body: JSON.stringify({
      date, box: 1, start: 12 * 60, duration: 50, car: "Haval Jolion", carType: "кроссовер", cls, phone, packageName: "Комфорт",
      services: [{ name: "Комплекс «Комфорт»", price }] }) }, cookie);
    const first = await (await make("2026-11-24")).json();
    const edited = await call(`/crm/bookings/${first.booking.id}/services`, { method: "PUT", body: JSON.stringify({
      duration: 60, packageName: "Комфорт", cls: 3, services: [{ name: "Комплекс «Комфорт»", price: 1900 }] }) }, cookie);
    expect(edited.status).toBe(200);
    const [saved] = await sql`select cls, class_override from client_cars where phone = '9007771111' and car = 'Haval Jolion'`;
    expect(saved).toMatchObject({ cls: 3, class_override: true });

    const next = await make("2026-11-25");
    expect(next.status).toBe(201);
    expect((await next.json()).booking).toMatchObject({ cls: 3, duration: 60, services: [{ name: "Комплекс «Комфорт»", price: 1900 }] });
    const other = await make("2026-11-27", "9007772222");
    expect((await other.json()).booking).toMatchObject({ cls: 2, duration: 50, services: [{ name: "Комплекс «Комфорт»", price: 1800 }] });
  });

  test("parking compensation takes exactly 100 ₽ off, replaces the old bank link and closes after payment", async () => {
    const cookie = await login("admin");
    const res = await call("/crm/bookings", { method: "POST", body: JSON.stringify({
      date: "2026-11-26", box: 1, start: 12 * 60, duration: 60, car: "Kia Rio", cls: 1, phone: "9008881111", packageName: "Комфорт",
      services: [{ name: "Комплекс «Комфорт»", price: 1800 }] }) }, cookie);
    const { booking } = await res.json();
    expect(booking.parking).toBe(100);
    expect((await call(`/crm/bookings/${booking.id}/parking`, { method: "PUT", body: JSON.stringify({ enabled: true }) }, cookie)).status).toBe(409);
    await call(`/crm/bookings/${booking.id}`, { method: "PATCH", body: JSON.stringify({ wash: "done", payment: "awaiting", paymentMethod: "app" }) }, cookie);
    const disabled = await call(`/crm/bookings/${booking.id}/parking`, { method: "PUT", body: JSON.stringify({ enabled: false }) }, cookie);
    expect(disabled.status).toBe(200);
    expect((await disabled.json()).booking.parking ?? 0).toBe(0);
    await sql`insert into payments (order_id, booking_id, amount) values ('before-parking', ${booking.id}, 180000)`;
    const enabled = await call(`/crm/bookings/${booking.id}/parking`, { method: "PUT", body: JSON.stringify({ enabled: true }) }, cookie);
    expect(enabled.status).toBe(200);
    expect((await enabled.json()).booking.parking).toBe(100);
    const [old] = await sql`select status from payments where order_id = 'before-parking'`;
    expect(old.status).toBe("REPLACED");

    process.env.TBANK_TERMINAL_KEY = "test-terminal";
    process.env.TBANK_PASSWORD = "test-password";
    const notification: Record<string, unknown> = { TerminalKey: "test-terminal", Amount: 180000, OrderId: "before-parking", Status: "CONFIRMED", Success: true };
    notification.Token = tbankToken(notification, "test-password");
    await call("/payments/tbank/notify", { method: "POST", body: JSON.stringify(notification) });
    const [stillAwaiting] = await sql`select payment from bookings where id = ${booking.id}`;
    expect(stillAwaiting.payment).toBe("awaiting");

    await call(`/crm/bookings/${booking.id}`, { method: "PATCH", body: JSON.stringify({ payment: "paid", paymentMethod: "cash", washer: "Малик" }) }, cookie);
    expect((await call(`/crm/bookings/${booking.id}/parking`, { method: "PUT", body: JSON.stringify({ enabled: false }) }, cookie)).status).toBe(409);
    const [paid] = await sql`select parking_compensation from bookings where id = ${booking.id}`;
    expect(paid.parking_compensation).toBe(100);
  });

  test("оплаченную мойку можно исправить без повторного прихода в кассу", async () => {
    const admin = await login("admin");
    const owner = await login("owner");
    const count = async (amount: number) =>
      call("/crm/cash/count", { method: "POST", body: JSON.stringify({ amount }) }, owner);
    const balance = async () => (await (await call("/crm/cash", {}, admin)).json()).balance;
    await count(500);
    const [receipt] = await sql`insert into bookings
      (date, box, start_min, duration, car, source, package_name, services, wash, confirmed, washer,
       payment, payment_method, bonus, parking_compensation, paid_at)
      values ('2026-11-29', 1, 720, 50, 'Kia Rio', 'site', 'Комфорт', '[{"name":"Комфорт","price":2000}]',
        'done', true, 'Рома', 'paid', 'cash', 200, 100, now()) returning id, paid_at`;
    const path = `/crm/bookings/${receipt.id}`;
    const correct = (previous: unknown, next: unknown, cookie = admin) =>
      call(path + "/payment", { method: "PUT", body: JSON.stringify({ previous, next }) }, cookie);
    const cash = { paymentMethod: "cash", discount: 0 };
    const terminal = { paymentMethod: "terminal", discount: 100 };
    expect(await balance()).toBe(2200);
    expect((await correct(cash, terminal, "")).status).toBe(401);
    for (const discount of [-1, 0.5, "20"])
      expect((await correct(cash, { ...cash, discount })).status).toBe(400);
    expect((await correct(cash, { ...cash, paymentMethod: "app" })).status).toBe(400);
    expect((await correct(cash, { ...cash, discount: 1701 })).status).toBe(409);
    const saved = await correct(cash, terminal);
    expect(saved.status).toBe(200);
    expect((await saved.json()).booking).toMatchObject({
      wash: "done", payment: "paid", paymentMethod: "terminal", discount: 100,
      washer: "Рома", bonus: 200, parking: 100, duration: 50,
    });
    expect(await balance()).toBe(500);
    expect((await correct(cash, { ...cash, discount: 350 }, owner)).status).toBe(409);
    const stale = await call(path, { method: "PATCH", body: JSON.stringify({ paymentMethod: "cash" }) }, admin);
    expect(stale.status).toBe(409);
    const discounted = { ...cash, discount: 250 };
    expect((await correct(terminal, discounted, owner)).status).toBe(200);
    expect(await balance()).toBe(1950);
    expect((await correct(discounted, cash)).status).toBe(200);
    expect(await balance()).toBe(2200);
    await count(800);
    expect((await correct(cash, terminal)).status).toBe(200);
    expect((await correct(terminal, cash)).status).toBe(200);
    expect(await balance()).toBe(800);
    const [final] = await sql`select payment_method, paid_at, discount from bookings where id = ${receipt.id}`;
    expect(final).toMatchObject({ paid_at: receipt.paid_at, discount: 0, payment_method: "cash" });
    const competing = await Promise.all([correct(cash, terminal), correct(cash, discounted, owner)]);
    expect(competing.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  test("корректировка не затрагивает приложение, незавершённые и неоплаченные заказы", async () => {
    const cookie = await login("admin");
    const [row] = await sql`insert into bookings
      (date, box, start_min, duration, car, source, package_name, services, wash, payment, payment_method)
      values ('2026-11-29', 2, 720, 50, 'Kia Rio', 'app', 'Комфорт', '[{"name":"Комфорт","price":1600}]',
        'done', 'paid', 'app') returning id`;
    const path = `/crm/bookings/${row.id}`;
    const previous = { paymentMethod: "cash", discount: 0 };
    const next = { paymentMethod: "terminal", discount: 100 };
    const correct = () => call(path + "/payment", { method: "PUT", body: JSON.stringify({ previous, next }) }, cookie);
    expect((await correct()).status).toBe(409);
    expect((await call(path, { method: "PATCH", body: JSON.stringify({ paymentMethod: "cash" }) }, cookie)).status).toBe(409);
    const [unchanged] = await sql`select payment_method, discount from bookings where id = ${row.id}`;
    expect(unchanged).toMatchObject({ payment_method: "app", discount: 0 });
    for (const [wash, payment] of [["done", "unpaid"], ["done", "awaiting"], ["cancelled", "paid"], ["in_progress", "paid"]]) {
      await sql`update bookings set source = 'admin', wash = ${wash}, payment = ${payment}, payment_method = 'cash' where id = ${row.id}`;
      expect((await correct()).status).toBe(409);
    }
  });
});

