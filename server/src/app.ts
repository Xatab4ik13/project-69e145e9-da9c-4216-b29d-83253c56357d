import { cameraMedia, cameraStatus, channels } from "./cameras";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import type { SQL } from "bun";
import { checkTotal, correctablePayment, defaultParkingCompensation, finishTiming, total, PARKING_COMPENSATION, CLOSE_MIN, OPEN_MIN, addDays, findConflict, isPastSlot, smartSlots, withinHours, canBookPast } from "../../src/lib/crm/logic";
import { isBlockId, validBlock, withBlocks, type BoxBlock } from "../../src/lib/crm/box-blocks";
import { MIN_WASH_MIN, PACKAGES, catalogDuration, classPrice } from "../../src/lib/crm/booking-rules";
import { DEFAULT_SERVICE_CATALOG } from "../../src/lib/crm/services";
import { washNow } from "../../src/lib/crm/clock";
import { carInfo, carMarks, carModels, catalogClass, logoFile, searchCars } from "./carsbase";
import { notifyAll, vapidPublicKey } from "./push";
import { sendTelegramCode } from "./telegram";
import { sendSmsCode } from "./sms";
import { notifyClient } from "./rustore";
import { tbankConfigured, tbankInit, verifyNotification } from "./tbank";
import { eventForChange } from "../../src/lib/crm/client-push";
import { LOYALTY, loyaltyBalance, loyaltyFromBookings, maxRedemption, type LoyaltyAccount } from "../../src/lib/crm/loyalty";
import { cashBalance } from "../../src/lib/crm/cash";
import { WASHERS } from "../../src/lib/crm/finance";
import { newBookingPush } from "../../src/lib/crm/crm-push";
import type { Booking } from "../../src/lib/crm/types";

const COOKIE = "aq_session";
/** Login stays valid for a year on each device. */
export const SESSION_DAYS = 365;
/** A client account keeps at most this many cars. */
export { MAX_CLIENT_CARS } from "../../src/lib/crm/client-cars";
import { MAX_CLIENT_CARS, carToEvict } from "../../src/lib/crm/client-cars";
/** Site visitors may book up to this many days ahead. */
const BOOK_AHEAD_DAYS = 30;

type Role = "owner" | "admin";
type User = { id: number; login: string; role: Role };
type Env = { Variables: { user: User } };

const sha256 = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");

/** Tiny in-memory limiter — enough for one server process. */
function limiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (key: string) => {
    const now = Date.now();
    const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    list.push(now);
    hits.set(key, list);
    return list.length <= max;
  };
}

const ip = (c: Context) => c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || c.req.header("x-real-ip") || "local";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const phoneSchema = z.string().regex(/^\d{10}$/);
const serviceLine = z.object({ name: z.string().trim().min(1).max(300), price: z.number().int().min(0).max(1_000_000) });

const siteBookingSchema = z.object({
  date: dateSchema,
  start: z.number().int(),
  car: z.string().trim().min(1).max(120),
  carType: z.string().trim().max(60).default(""),
  phone: phoneSchema,
  packageName: z.string().trim().min(1).max(120),
  services: z.array(serviceLine).min(1).max(20),
  extras: z.array(z.string().max(120)).max(20).default([]),
  cls: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).default(1),
});

const crmBookingSchema = z.object({
  date: dateSchema,
  box: z.union([z.literal(1), z.literal(2)]),
  start: z.number().int(),
  duration: z.number().int().min(1).max(CLOSE_MIN - OPEN_MIN),
  car: z.string().trim().min(1).max(120),
  carType: z.string().trim().max(60).default(""),
  cls: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
  phone: z.string().default(""),
  noPhone: z.boolean().default(false),
  packageName: z.string().trim().min(1).max(120),
  services: z.array(serviceLine).min(1).max(20),
}).refine((data) => data.noPhone || /^\d{10}$/.test(data.phone), { message: "Укажите телефон или выберите клиента без телефона", path: ["phone"] })
  .transform((data) => ({ ...data, phone: data.noPhone ? "" : data.phone }));

const patchSchema = z.object({
  wash: z.enum(["scheduled", "in_progress", "done", "cancelled"]).optional(),
  confirmed: z.boolean().optional(),
  payment: z.enum(["unpaid", "awaiting", "paid"]).optional(),
  paymentMethod: z.enum(["terminal", "cash", "app"]).nullable().optional(),
  washer: z.string().trim().min(1).max(60).nullable().optional(),
});

const serviceEditSchema = z.object({
  duration: z.number().int().min(1).max(CLOSE_MIN - OPEN_MIN),
  packageName: z.string().trim().min(1).max(120),
  services: z.array(serviceLine).min(1).max(20),
  cls: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
});

const classValues = z.object({ price: z.number().int().min(0).max(1_000_000).nullable(), minutes: z.number().int().min(0).max(1440).nullable() });
const catalogSchema = z.array(z.object({
  id: z.string().min(1).max(60),
  name: z.string().min(1).max(200),
  group: z.string().min(1).max(100),
  unit: z.literal("за диск").optional(),
  classes: z.object({ 1: classValues, 2: classValues, 3: classValues, 4: classValues }),
})).max(200);

type Row = {
  id: string; date: string; box: number; start_min: number; duration: number; car: string; car_type: string; phone: string;
  source: Booking["source"]; package_name: string; services: Booking["services"] | string; wash: Booking["wash"]; confirmed: boolean;
  payment: Booking["payment"]; payment_method: Booking["paymentMethod"] | null; washer: string | null; bonus?: number | null;
  parking_compensation?: number | null; discount?: number | null; paid_at?: Date | string | null;
  started_min?: number | null; finished_min?: number | null; planned_duration?: number | null; cls?: 1 | 2 | 3 | 4 | null;
};

export const toBooking = (r: Row): Booking => ({
  id: r.id, date: r.date, box: r.box as 1 | 2, start: r.start_min, duration: r.duration, car: r.car, carType: r.car_type,
  phone: r.phone || undefined, source: r.source, packageName: r.package_name,
  ...(r.cls ? { cls: r.cls } : {}),
  services: typeof r.services === "string" ? JSON.parse(r.services) : r.services,
  wash: r.wash, confirmed: r.confirmed, payment: r.payment,
  ...(r.payment_method ? { paymentMethod: r.payment_method } : {}), ...(r.washer ? { washer: r.washer } : {}), ...(r.bonus ? { bonus: r.bonus } : {}),
  ...(r.parking_compensation ? { parking: r.parking_compensation } : {}),
  ...(r.discount ? { discount: r.discount } : {}),
  ...(r.started_min != null && r.finished_min != null && r.finished_min > r.started_min ? { washMinutes: r.finished_min - r.started_min } : {}),
  ...(r.planned_duration ? { plannedDuration: r.planned_duration } : {}),
});

export function createApp(sql: SQL, opts: { secureCookie: boolean; now?: () => Date }) {
  const now = () => washNow(opts.now?.() ?? new Date());
  const loginLimit = limiter(10, 15 * 60_000);
  const bookingLimit = limiter(5, 60 * 60_000);
  const app = new Hono<Env>().basePath("/api/v1");

  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "Внутренняя ошибка сервера" }, 500);
  });

  const body = async <T>(c: Context, schema: z.ZodType<T>) => {
    const parsed = schema.safeParse(await c.req.json().catch(() => null));
    return parsed.success ? parsed.data : null;
  };

  /** Confirmed bookings start by themselves when their time comes. */
  const autoStart = async () => {
    const { today, nowMin } = now();
    await sql`update bookings set wash = 'in_progress', started_min = coalesce(started_min, start_min), updated_at = now()
      where wash = 'scheduled' and confirmed and (date < ${today} or (date = ${today} and start_min <= ${nowMin}))`;
  };

  const dayBookings = async (tx: SQL, date: string) =>
    ((await tx`select * from bookings where date = ${date} and wash <> 'cancelled'`) as Row[]).map(toBooking);

  type BlockRow = { id: string; date: string; box: number; start_min: number; end_min: number };
  const toBlock = (r: BlockRow): BoxBlock => ({ id: r.id, date: r.date, box: r.box as 1 | 2, start: r.start_min, end: r.end_min });
  /** Occupied time of a day: live bookings plus the hours the owner closed a box. */
  const dayBusy = async (tx: SQL, date: string) =>
    withBlocks(await dayBookings(tx, date), ((await tx`select * from box_blocks where date = ${date}`) as BlockRow[]).map(toBlock));

  const loadCatalog = async () => {
    const [row] = await sql`select data from price_catalog where id = 1`;
    return row ? (typeof row.data === "string" ? JSON.parse(row.data) : row.data) : DEFAULT_SERVICE_CATALOG;
  };

  // ---------- public ----------
  app.get("/health", (c) => c.json({ ok: true }));

  app.get("/prices", async (c) => {
    const [row] = await sql`select data from price_catalog where id = 1`;
    return c.json({ catalog: row ? (typeof row.data === "string" ? JSON.parse(row.data) : row.data) : DEFAULT_SERVICE_CATALOG });
  });

  const savedClassOverride = async (tx: SQL, rawPhone: string, rawCar: string) => {
    const phone = rawPhone.replace(/\D/g, "").slice(-10), car = rawCar.trim();
    if (phone.length !== 10 || !car) return null;
    const [row] = await tx`select cls from client_cars where phone = ${phone} and lower(car) = lower(${car}) and class_override and cls is not null`;
    return ([1, 2, 3, 4] as const).find((n) => n === Number(row?.cls)) ?? null;
  };

  /** Класс для новой записи: ручной класс администратора, иначе актуальный по каталогу, иначе null (оставить присланный). */
  const resolvedClass = async (tx: SQL, phone: string, car: string) => await savedClassOverride(tx, phone, car) ?? await catalogClass(car);

  // ---------- автомобили (Cars Base) ----------
  app.get("/cars/marks", async (c) => {
    try { return c.json({ marks: await carMarks() }); } catch (e) { console.error(e); return c.json({ error: "Каталог автомобилей недоступен" }, 502); }
  });
  app.get("/cars/models", async (c) => {
    const mark = c.req.query("mark") ?? "";
    if (!/^[A-Z0-9_-]{1,80}$/i.test(mark)) return c.json({ error: "Неверная марка" }, 400);
    try { return c.json({ models: await carModels(mark) }); } catch (e) { console.error(e); return c.json({ error: "Каталог автомобилей недоступен" }, 502); }
  });
  app.get("/cars/search", async (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 60);
    if (q.length < 2) return c.json({ cars: [] });
    try { return c.json({ cars: await searchCars(q) }); } catch (e) { console.error(e); return c.json({ error: "Каталог автомобилей недоступен" }, 502); }
  });
  app.get("/cars/info", async (c) => {
    const model = c.req.query("model") ?? "";
    if (!/^[A-Z0-9_-]{1,80}$/i.test(model)) return c.json({ error: "Неверная модель" }, 400);
    try { return c.json(await carInfo(model)); } catch (e) { console.error(e); return c.json({ error: "Каталог автомобилей недоступен" }, 502); }
  });
  app.get("/cars/logo/:mark", async (c) => {
    const file = await logoFile(c.req.param("mark")).catch((e) => { console.error(e); return null; });
    if (!file) return c.body(null, 404);
    return new Response(Bun.file(file), { headers: { "content-type": "image/png", "cache-control": "public, max-age=2592000" } });
  });

  app.get("/slots", async (c) => {
    const date = dateSchema.safeParse(c.req.query("date"));
    if (!date.success) return c.json({ error: "Неверная дата" }, 400);
    const extras = (c.req.query("extras") ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 20);
    const clsNum = Number(c.req.query("cls") ?? 1);
    const requestedCls = ([1, 2, 3, 4] as const).find((n) => n === clsNum) ?? 1;
    const cls = await resolvedClass(sql, c.req.query("phone") ?? "", c.req.query("car") ?? "") ?? requestedCls;
    const duration = catalogDuration(await loadCatalog(), c.req.query("pkg") ?? "", extras, cls);
    const { today, nowMin } = now();
    if (date.data < today || date.data > addDays(today, BOOK_AHEAD_DAYS)) return c.json({ duration, slots: [] });
    const slots = smartSlots(await dayBusy(sql, date.data), date.data, duration, today, nowMin, MIN_WASH_MIN);
    return c.json({ duration, slots: slots.map((s) => s.start) });
  });

  /** The bookings_no_overlap constraint fired: treat it exactly like a taken slot. */
  const overlapAsNull = (e: unknown) => {
    if ((e as { errno?: string; code?: string })?.errno === "23P01" || (e as { code?: string })?.code === "23P01") return null;
    throw e;
  };

  type SiteData = z.infer<typeof siteBookingSchema>;
  /** Remembers the client and the car in the shared base; the 6th car replaces the one used longest ago. */
  const rememberClient = async (tx: SQL, rawPhone: string, rawCar: string, carType: string, cls: number | null) => {
    const phone = rawPhone.replace(/\D/g, "").slice(-10), car = rawCar.trim();
    if (phone.length !== 10) return;
    await tx`select pg_advisory_xact_lock(hashtext(${"client:" + phone}))`;
    await tx`insert into clients (phone) values (${phone}) on conflict (phone) do update set last_seen_at = now()`;
    if (!car) return null;
    const cars = await tx`select car, last_used_at::text as "lastUsed" from client_cars where phone = ${phone}`;
    const evict = carToEvict(cars as { car: string; lastUsed: string }[], car);
    if (evict) await tx`delete from client_cars where phone = ${phone} and car = ${evict}`;
    const [row] = await tx`insert into client_cars (phone, car, car_type, cls) values (${phone}, ${car}, ${carType}, ${cls})
      on conflict (phone, car) do update set car_type = excluded.car_type,
        cls = case when client_cars.class_override then client_cars.cls else coalesce(excluded.cls, client_cars.cls) end,
        last_used_at = now()
      returning id, car, car_type as "carType", cls`;
    return row;
  };
  /** Creates a site/app booking in a free slot; null when the slot is gone, "bonus" when bonuses are not allowed. */
  const createPublicBooking = async (data: SiteData, source: "site" | "app", bonus = 0) => {
    const catalog = await loadCatalog();
    const savedCls = await resolvedClass(sql, data.phone, data.car);
    if (savedCls) data = { ...data, cls: savedCls, services: data.services.map((line, index) => ({
      ...line, price: classPrice(catalog, index === 0 ? data.packageName : line.name, savedCls, line.price),
    })) };
    const duration = catalogDuration(catalog, data.packageName, data.extras, data.cls);
    const { today, nowMin } = now();
    if (data.date > addDays(today, BOOK_AHEAD_DAYS) || isPastSlot(data.date, data.start, today, nowMin) || !withinHours(data.start, duration))
      return "time" as const;
    const created = await sql.begin(async (tx) => {
      if (bonus > 0) {
        await tx`select pg_advisory_xact_lock(hashtext(${"bonus:" + data.phone}))`;
        const balance = await bonusBalance(tx, data.phone);
        if (bonus > maxRedemption(checkTotal(data), balance)) return "bonus" as const;
      }
      await tx`select pg_advisory_xact_lock(hashtext(${data.date}))`;
      const list = await dayBusy(tx, data.date);
      const box = smartSlots(list, data.date, duration, today, nowMin, MIN_WASH_MIN).find((sl) => sl.start === data.start)?.box;
      if (!box) return null;
      const [row] = await tx`insert into bookings (date, box, start_min, duration, car, car_type, cls, phone, source, package_name, services, confirmed, bonus, parking_compensation)
        values (${data.date}, ${box}, ${data.start}, ${duration}, ${data.car}, ${data.carType}, ${data.cls}, ${data.phone}, ${source}, ${data.packageName}, ${JSON.stringify(data.services)}::text::jsonb, ${source === "app"}, ${bonus}, ${defaultParkingCompensation({ services: data.services, bonus })})
        returning *`;
      await rememberClient(tx, data.phone, data.car, data.carType, data.cls);
      return toBooking(row as Row);
    }).catch(overlapAsNull);
    if (created && typeof created === "object") {
      void notifyAll(sql, newBookingPush(created)).catch((e) => console.error("push", e));
      void notifyClient(sql, "created", created).catch((e) => console.error("rustore", e));
    }
    return created;
  };
  const bookingReply = (c: Context, created: Awaited<ReturnType<typeof createPublicBooking>>) => {
    if (created === "time") return c.json({ error: "Это время недоступно" }, 409);
    if (created === "bonus") return c.json({ error: "Столько бонусов списать нельзя" }, 409);
    if (!created) return c.json({ error: "Это время только что заняли. Выберите другое." }, 409);
    return c.json({ id: created.id, date: created.date, start: created.start, duration: created.duration, bonus: created.bonus ?? 0 }, 201);
  };

  /** Loyalty account of one phone from its bookings and first app sign-in. */
  const phoneLoyalty = async (tx: SQL, phone: string) => {
    const rows = ((await tx`select * from bookings where right(regexp_replace(phone, '\D', '', 'g'), 10) = ${phone}`) as Row[]).map(toBooking);
    const [first] = await tx`select min(created_at)::date::text as d from client_sessions where phone = ${phone}`;
    const accounts: LoyaltyAccount[] = first?.d ? [{ phone, activatedAt: first.d as string }] : [];
    return loyaltyFromBookings(rows, accounts).find((a) => a.phone === phone) ?? null;
  };
  const bonusBalance = async (tx: SQL, phone: string) => {
    const acc = await phoneLoyalty(tx, phone);
    return acc ? Math.floor(loyaltyBalance(acc, now().today)) : 0;
  };

  app.post("/bookings", async (c) => {
    if (!bookingLimit(ip(c))) return c.json({ error: "Слишком много записей. Позвоните нам." }, 429);
    const data = await body(c, siteBookingSchema);
    if (!data) return c.json({ error: "Проверьте данные записи" }, 400);
    return bookingReply(c, await createPublicBooking(data, "site"));
  });

  // ---------- auth ----------
  app.post("/auth/login", async (c) => {
    if (!loginLimit(ip(c))) return c.json({ error: "Слишком много попыток. Подождите 15 минут." }, 429);
    const data = await body(c, z.object({ login: z.string().trim().min(1).max(60), password: z.string().min(1).max(200) }));
    if (!data) return c.json({ error: "Введите логин и пароль" }, 400);
    const [user] = await sql`select id, login, role, password_hash from users where login = ${data.login.toLowerCase()}`;
    if (!user || !(await Bun.password.verify(data.password, user.password_hash))) return c.json({ error: "Неверный логин или пароль" }, 401);
    const token = crypto.randomUUID() + crypto.randomUUID();
    await sql`insert into sessions (token_hash, user_id, expires_at) values (${sha256(token)}, ${user.id}, now() + ${`${SESSION_DAYS} days`}::interval)`;
    await sql`delete from sessions where expires_at < now()`;
    setCookie(c, COOKIE, token, { httpOnly: true, secure: opts.secureCookie, sameSite: "Lax", path: "/", maxAge: SESSION_DAYS * 86400 });
    return c.json({ login: user.login, role: user.role });
  });

  const requireUser = async (c: Context<Env>, next: () => Promise<void>) => {
    const token = getCookie(c, COOKIE);
    if (!token) return c.json({ error: "Войдите в CRM" }, 401);
    const [user] = await sql`select u.id, u.login, u.role from sessions s join users u on u.id = s.user_id
      where s.token_hash = ${sha256(token)} and s.expires_at > now()`;
    if (!user) return c.json({ error: "Войдите в CRM" }, 401);
    c.set("user", user as User);
    await next();
  };

  app.post("/auth/logout", async (c) => {
    const token = getCookie(c, COOKIE);
    if (token) await sql`delete from sessions where token_hash = ${sha256(token)}`;
    deleteCookie(c, COOKIE, { path: "/" });
    return c.json({ ok: true });
  });

  app.get("/auth/me", requireUser, (c) => {
    const { login, role } = c.get("user");
    return c.json({ login, role });
  });

  // ---------- client auth (приложение, код из Telegram) ----------
  const codeRequestLimit = limiter(1, 60_000); // 1 код в минуту на номер
  const codeDayLimit = limiter(5, 24 * 60 * 60_000); // не больше 5 кодов в сутки
  const smsMinuteLimit = limiter(1, 60_000); // SMS: 1 в минуту на номер
  const smsHourLimit = limiter(3, 60 * 60_000); // SMS: не больше 3 в час на номер
  const CODE_TTL_MIN = 5;
  const CODE_MAX_ATTEMPTS = 5;

  app.post("/auth/client/code", async (c) => {
    const data = await body(c, z.object({ phone: phoneSchema, channel: z.enum(["sms", "telegram"]).optional() }));
    if (!data) return c.json({ error: "Введите номер телефона" }, 400);
    const channel = data.channel ?? "telegram";
    // Тестовый вход для ревьюеров App Store / RuStore: постоянный код без Telegram.
    const reviewPhone = (process.env.REVIEW_PHONE ?? "").replace(/\D/g, "").slice(-10);
    const reviewCode = process.env.REVIEW_CODE ?? "";
    if (reviewPhone && /^\d{6}$/.test(reviewCode) && data.phone === reviewPhone) {
      await sql`insert into client_auth_codes (phone, code_hash, attempts, expires_at)
        values (${data.phone}, ${sha256(reviewCode)}, 0, now() + ${`${CODE_TTL_MIN} minutes`}::interval)
        on conflict (phone) do update set code_hash = excluded.code_hash, attempts = 0, expires_at = excluded.expires_at, created_at = now()`;
      return c.json({ ok: true, ttl: CODE_TTL_MIN * 60, channel });
    }
    if (channel === "sms") {
      if (!smsMinuteLimit(data.phone)) return c.json({ error: "Слишком много попыток. Подождите минуту." }, 429);
      if (!smsHourLimit(data.phone)) return c.json({ error: "Слишком много попыток. Попробуйте через час." }, 429);
    } else if (!codeRequestLimit(data.phone)) return c.json({ error: "Код уже отправлен. Подождите минуту." }, 429);
    if (channel === "telegram" && !codeDayLimit(data.phone)) return c.json({ error: "Слишком много кодов за сутки. Попробуйте завтра." }, 429);

    const code = String(Math.floor(100000 + Math.random() * 900000));
    const sent = channel === "sms" ? await sendSmsCode(data.phone, code) : await sendTelegramCode(`+7${data.phone}`, code);
    if (!sent.ok) {
      console.error(channel === "sms" ? "smspilot:" : "telegram gateway:", sent.error);
      return c.json({ error: "Не удалось отправить код. Попробуйте позже." }, 502);
    }

    await sql`insert into client_auth_codes (phone, code_hash, attempts, expires_at)
      values (${data.phone}, ${sha256(code)}, 0, now() + ${`${CODE_TTL_MIN} minutes`}::interval)
      on conflict (phone) do update set code_hash = excluded.code_hash, attempts = 0, expires_at = excluded.expires_at, created_at = now()`;
    return c.json({ ok: true, ttl: CODE_TTL_MIN * 60, channel });
  });

  app.post("/auth/client/verify", async (c) => {
    const data = await body(c, z.object({ phone: phoneSchema, code: z.string().regex(/^\d{6}$/) }));
    if (!data) return c.json({ error: "Введите телефон и код" }, 400);
    const [row] = await sql`select code_hash, attempts, expires_at from client_auth_codes where phone = ${data.phone}`;
    if (!row || new Date(row.expires_at) < new Date()) return c.json({ error: "Код истёк. Запросите новый." }, 401);
    if (row.attempts >= CODE_MAX_ATTEMPTS) return c.json({ error: "Слишком много попыток. Запросите новый код." }, 429);
    if (row.code_hash !== sha256(data.code)) {
      await sql`update client_auth_codes set attempts = attempts + 1 where phone = ${data.phone}`;
      return c.json({ error: "Неверный код" }, 401);
    }

    await sql`delete from client_auth_codes where phone = ${data.phone}`;
    const token = crypto.randomUUID() + crypto.randomUUID();
    await sql`insert into client_sessions (token_hash, phone, expires_at) values (${sha256(token)}, ${data.phone}, now() + ${`${SESSION_DAYS} days`}::interval)`;
    await sql`delete from client_sessions where expires_at < now()`;
    return c.json({ token, phone: data.phone });
  });

  app.get("/auth/client/me", async (c) => {
    const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!token) return c.json({ error: "Войдите в приложение" }, 401);
    const [row] = await sql`select phone from client_sessions where token_hash = ${sha256(token)} and expires_at > now()`;
    if (!row) return c.json({ error: "Войдите в приложение" }, 401);
    return c.json({ phone: row.phone });
  });

  /** Phone of the signed-in app client, or null. */
  const clientPhone = async (c: Context): Promise<string | null> => {
    const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!token) return null;
    const [row] = await sql`select phone from client_sessions where token_hash = ${sha256(token)} and expires_at > now()`;
    return row ? (row.phone as string) : null;
  };
  const noClient = (c: Context) => c.json({ error: "Войдите в приложение" }, 401);

  app.get("/client/bookings", async (c) => {
    const phone = await clientPhone(c);
    if (!phone) return noClient(c);
    await autoStart();
    const { today, nowMin } = now();
    const rows = ((await sql`select * from bookings where right(regexp_replace(phone, '\D', '', 'g'), 10) = ${phone} order by date desc, start_min desc limit 200`) as Row[]).map(toBooking);
    const isUpcoming = (b: Booking) => (b.wash === "scheduled" || b.wash === "in_progress") && (b.date > today || (b.date === today && b.start + b.duration > nowMin));
    return c.json({ upcoming: rows.filter(isUpcoming).reverse(), history: rows.filter((b) => !isUpcoming(b)) });
  });

  app.get("/client/loyalty", async (c) => {
    const phone = await clientPhone(c);
    if (!phone) return noClient(c);
    const acc = await phoneLoyalty(sql, phone);
    return c.json({ balance: acc ? Math.floor(loyaltyBalance(acc, now().today)) : 0, rules: LOYALTY,
      visits: acc?.visits ?? 0, totalSpent: acc?.totalSpent ?? 0, transactions: acc?.transactions ?? [] });
  });

  /** App booking: phone comes from the login, booking is confirmed, client may pay part with bonuses. */
  app.post("/client/bookings", async (c) => {
    const phone = await clientPhone(c);
    if (!phone) return noClient(c);
    if (!bookingLimit(`client:${phone}`)) return c.json({ error: "Слишком много записей. Позвоните нам." }, 429);
    const raw = await c.req.json().catch(() => null);
    const parsed = siteBookingSchema.extend({ bonus: z.number().int().min(0).max(1_000_000).default(0) })
      .safeParse(raw && typeof raw === "object" ? { ...raw, phone } : null);
    if (!parsed.success) return c.json({ error: "Проверьте данные записи" }, 400);
    const { bonus, ...data } = parsed.data;
    return bookingReply(c, await createPublicBooking(data, "app", bonus));
  });

  /** Bonuses are spent only from the app, on any own unpaid booking (site, CRM or app), the first wash included. */
  app.post("/client/bookings/:id/bonus", async (c) => {
    const phone = await clientPhone(c);
    if (!phone) return noClient(c);
    const id = c.req.param("id");
    if (!z.string().uuid().safeParse(id).success) return c.json({ error: "Запись не найдена" }, 404);
    const data = await body(c, z.object({ bonus: z.number().int().min(0).max(1_000_000) }));
    if (!data) return c.json({ error: "Укажите количество бонусов" }, 400);
    const result = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${"bonus:" + phone}))`;
      const [row] = (await tx`select * from bookings where id = ${id} and right(regexp_replace(phone, '\D', '', 'g'), 10) = ${phone} for update`) as Row[];
      if (!row) return "missing" as const;
      const b = toBooking(row);
      if (b.wash === "cancelled" || b.payment === "paid") return "closed" as const;
      const check = b.services.reduce((s, l) => s + l.price, 0);
      const available = (await bonusBalance(tx, phone)) + (b.bonus ?? 0);
      if (data.bonus > maxRedemption(check, available)) return "bonus" as const;
      if (check - data.bonus - (b.parking ?? 0) - (b.discount ?? 0) < 0) return "amount" as const;
      await tx`update bookings set bonus = ${data.bonus}, updated_at = now() where id = ${id}`;
      return { bonus: data.bonus, toPay: check - data.bonus - (b.parking ?? 0) - (b.discount ?? 0) };
    });
    if (result === "missing") return c.json({ error: "Запись не найдена" }, 404);
    if (result === "closed") return c.json({ error: "Запись уже оплачена или отменена" }, 409);
    if (result === "bonus") return c.json({ error: "Столько бонусов списать нельзя" }, 409);
    if (result === "amount") return c.json({ error: "Бонусы и компенсация превышают сумму услуг" }, 409);
    return c.json({ ok: true, ...result });
  });

  /** Client confirms a CRM/site booking from the app; the CRM then shows it as confirmed. */
  app.post("/client/bookings/:id/confirm", async (c) => {
    const phone = await clientPhone(c);
    if (!phone) return noClient(c);
    if (!z.string().uuid().safeParse(c.req.param("id")).success) return c.json({ error: "Запись не найдена" }, 404);
    const [row] = (await sql`update bookings set confirmed = true, updated_at = now()
      where id = ${c.req.param("id")} and right(regexp_replace(phone, '\D', '', 'g'), 10) = ${phone} and wash = 'scheduled' returning *`) as Row[];
    if (row) return c.json({ ok: true, booking: toBooking(row) });
    const [exists] = await sql`select wash from bookings where id = ${c.req.param("id")} and right(regexp_replace(phone, '\D', '', 'g'), 10) = ${phone}`;
    return exists ? c.json({ error: "Запись уже нельзя подтвердить" }, 409) : c.json({ error: "Запись не найдена" }, 404);
  });

  app.post("/client/bookings/:id/cancel", async (c) => {
    const phone = await clientPhone(c);
    if (!phone) return noClient(c);
    if (!z.string().uuid().safeParse(c.req.param("id")).success) return c.json({ error: "Запись не найдена" }, 404);
    const rows = await sql`update bookings set wash = 'cancelled', updated_at = now()
      where id = ${c.req.param("id")} and right(regexp_replace(phone, '\D', '', 'g'), 10) = ${phone} and wash = 'scheduled' returning id`;
    if (rows.length) return c.json({ ok: true });
    const [exists] = await sql`select wash from bookings where id = ${c.req.param("id")} and right(regexp_replace(phone, '\D', '', 'g'), 10) = ${phone}`;
    return exists ? c.json({ error: "Мойка уже началась — отменить нельзя" }, 409) : c.json({ error: "Запись не найдена" }, 404);
  });

  /** Online payment of the CRM invoice («Машина готова» → awaiting): card now, SBP later. Pays the rest after bonuses. */
  app.post("/client/bookings/:id/pay", async (c) => {
    const phone = await clientPhone(c);
    if (!phone) return noClient(c);
    const id = c.req.param("id");
    if (!z.string().uuid().safeParse(id).success) return c.json({ error: "Запись не найдена" }, 404);
    if (!tbankConfigured()) return c.json({ error: "Онлайн-оплата пока недоступна" }, 503);
    const [row] = (await sql`select * from bookings where id = ${id} and right(regexp_replace(phone, '\D', '', 'g'), 10) = ${phone}`) as Row[];
    if (!row) return c.json({ error: "Запись не найдена" }, 404);
    const b = toBooking(row);
    if (b.payment === "paid") return c.json({ error: "Запись уже оплачена" }, 409);
    if (b.payment !== "awaiting" || b.wash === "cancelled") return c.json({ error: "Счёт ещё не выставлен" }, 409);
    const amount = total(b) * 100;
    if (amount <= 0) return c.json({ error: "Нечего оплачивать" }, 409);
    const [open] = await sql`select payment_url, payment_id, amount from payments
      where booking_id = ${id} and status in ('NEW', 'FORM_SHOWED') and amount = ${amount} and created_at > now() - interval '20 hours' order by created_at desc limit 1`;
    if (open?.payment_url) return c.json({ paymentUrl: open.payment_url, paymentId: open.payment_id, amount: amount / 100 });
    const orderId = `${id.slice(0, 8)}-${Date.now()}`;
    const init = await tbankInit(orderId, amount, `Автомойка Аквариус: ${b.packageName}, ${b.car}`, phone);
    if (!init.ok) {
      console.error("tbank init", init.error);
      return c.json({ error: "Банк не ответил. Попробуйте ещё раз." }, 502);
    }
    await sql`insert into payments (order_id, booking_id, payment_id, amount, payment_url) values (${orderId}, ${id}, ${init.paymentId}, ${amount}, ${init.paymentUrl})`;
    return c.json({ paymentUrl: init.paymentUrl, paymentId: init.paymentId, amount: amount / 100 });
  });

  app.get("/client/bookings/:id/payment", async (c) => {
    const phone = await clientPhone(c);
    if (!phone) return noClient(c);
    const id = c.req.param("id");
    if (!z.string().uuid().safeParse(id).success) return c.json({ error: "Запись не найдена" }, 404);
    const [row] = await sql`select payment from bookings where id = ${id} and right(regexp_replace(phone, '\D', '', 'g'), 10) = ${phone}`;
    if (!row) return c.json({ error: "Запись не найдена" }, 404);
    const [last] = await sql`select status from payments where booking_id = ${id} order by created_at desc limit 1`;
    return c.json({ payment: row.payment, bankStatus: last?.status ?? null });
  });

  /** T-Bank calls this after every status change; the signature is checked, the answer must be plain OK. */
  app.post("/payments/tbank/notify", async (c) => {
    const n = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!n || !verifyNotification(n)) return c.text("bad token", 403);
    const orderId = String(n.OrderId ?? ""), status = String(n.Status ?? "");
    const [p] = await sql`update payments set status = ${status}, updated_at = now() where order_id = ${orderId} returning booking_id, amount`;
    if (p && status === "CONFIRMED" && n.Success !== false && Number(n.Amount) === Number(p.amount)) {
      // An old bank link must not settle an invoice whose services or bonuses changed after it was issued.
      await sql`update bookings b set payment = 'paid', payment_method = 'app', paid_at = now(), updated_at = now()
        where b.id = ${p.booking_id} and b.payment = 'awaiting'
          and (coalesce((select sum((line ->> 'price')::int) from jsonb_array_elements(b.services) line), 0) - coalesce(b.bonus, 0) - coalesce(b.parking_compensation, 0) - coalesce(b.discount, 0)) * 100 = ${Number(p.amount)}`;
    }
    return c.text("OK");
  });

  /** Deletes the account: sign-ins, cars and the phone in past bookings (money records stay for accounting). */
  app.delete("/client/account", async (c) => {
    const phone = await clientPhone(c);
    if (!phone) return noClient(c);
    await sql.begin(async (tx) => {
      await tx`update bookings set wash = 'cancelled', updated_at = now() where right(regexp_replace(phone, '\D', '', 'g'), 10) = ${phone} and wash = 'scheduled'`;
      await tx`update bookings set phone = '', updated_at = now() where right(regexp_replace(phone, '\D', '', 'g'), 10) = ${phone}`;
      await tx`delete from client_cars where phone = ${phone}`;
      await tx`delete from clients where phone = ${phone}`;
      await tx`delete from client_push_tokens where phone = ${phone}`;
      await tx`delete from client_auth_codes where phone = ${phone}`;
      await tx`delete from client_sessions where phone = ${phone}`;
    });
    return c.json({ ok: true });
  });

  /** The app registers its RuStore Push token after login. */
  app.post("/client/push/token", async (c) => {
    const phone = await clientPhone(c);
    if (!phone) return noClient(c);
    const data = await body(c, z.object({ token: z.string().min(10).max(500), platform: z.enum(["android", "ios"]).default("android") }));
    if (!data) return c.json({ error: "Неверный токен" }, 400);
    await sql`insert into client_push_tokens (token, phone, platform) values (${data.token}, ${phone}, ${data.platform}) on conflict (token) do update set phone = excluded.phone, platform = excluded.platform`;
    return c.json({ ok: true });
  });
  app.delete("/client/push/token", async (c) => {
    const data = await body(c, z.object({ token: z.string().max(500) }));
    if (!data) return c.json({ error: "Неверный токен" }, 400);
    await sql`delete from client_push_tokens where token = ${data.token}`;
    return c.json({ ok: true });
  });

  app.get("/client/cars", async (c) => {
    const phone = await clientPhone(c);
    if (!phone) return noClient(c);
    const cars = await sql`select id, car, car_type as "carType", cls from client_cars where phone = ${phone} order by created_at`;
    return c.json({ cars, max: MAX_CLIENT_CARS });
  });
  app.post("/client/cars", async (c) => {
    const phone = await clientPhone(c);
    if (!phone) return noClient(c);
    const data = await body(c, z.object({ car: z.string().trim().min(2).max(100), carType: z.string().max(40).default("") }));
    if (!data) return c.json({ error: "Укажите автомобиль" }, 400);
    const cls = await catalogClass(data.car);
    const result = await sql.begin((tx) => rememberClient(tx, phone, data.car, data.carType, cls));
    if (!result) return c.json({ error: "Укажите автомобиль" }, 400);
    return c.json(result, 201);
  });
  app.delete("/client/cars/:id", async (c) => {
    const phone = await clientPhone(c);
    if (!phone) return noClient(c);
    if (!z.string().uuid().safeParse(c.req.param("id")).success) return c.json({ error: "Машина не найдена" }, 404);
    const rows = await sql`delete from client_cars where id = ${c.req.param("id")} and phone = ${phone} returning id`;
    return rows.length ? c.json({ ok: true }) : c.json({ error: "Машина не найдена" }, 404);
  });

  // ---------- CRM ----------
  app.use("/crm/*", requireUser);

  // ---------- push-уведомления (обе роли) ----------
  app.get("/crm/push/key", (c) => c.json({ key: vapidPublicKey() }));
  const subSchema = z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }) });
  app.post("/crm/push/subscribe", async (c) => {
    const data = await body(c, subSchema);
    if (!data) return c.json({ error: "Неверная подписка" }, 400);
    await sql`insert into push_subscriptions (endpoint, user_id, p256dh, auth) values (${data.endpoint}, ${c.get("user").id}, ${data.keys.p256dh}, ${data.keys.auth})
      on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`;
    return c.json({ ok: true });
  });
  app.delete("/crm/push/subscribe", async (c) => {
    const data = await body(c, z.object({ endpoint: z.string().max(1000) }));
    if (!data) return c.json({ error: "Неверная подписка" }, 400);
    await sql`delete from push_subscriptions where endpoint = ${data.endpoint}`;
    return c.json({ ok: true });
  });

  app.get("/crm/loyalty/accounts", async (c) => {
    const rows = await sql`select phone, min(created_at)::date::text as "activatedAt" from client_sessions group by phone`;
    return c.json({ accounts: rows });
  });

  /** Saved garage, independent from the immutable car names in booking history. */
  app.get("/crm/clients/cars", async (c) => {
    const page = z.coerce.number().int().min(0).max(100000).safeParse(c.req.query("page") ?? 0);
    if (!page.success) return c.json({ error: "Неверная страница автомобилей" }, 400);
    const cars = await sql`select id, phone, car, car_type as "carType", cls from client_cars order by last_used_at desc, id limit 200 offset ${page.data * 200}`;
    return c.json({ cars, max: MAX_CLIENT_CARS });
  });
  for (const method of ["post", "put"] as const) {
    app[method](`/crm/clients/:phone/cars${method === "put" ? "/:id" : ""}`, async (c) => {
      const phone = z.string().regex(/^\d{10}$/).safeParse(c.req.param("phone"));
      const id = method === "put" ? z.string().uuid().safeParse(c.req.param("id")) : null;
      const catalogId = z.string().regex(/^[A-Z0-9_-]{1,80}$/i);
      const data = await body(c, z.object({ markId: catalogId, modelId: catalogId }));
      if (!phone.success || (id && !id.success) || !data) return c.json({ error: "Выберите автомобиль из каталога" }, 400);
      let model, info;
      try {
        model = (await carModels(data.markId)).find((m) => m.modelId === data.modelId);
        if (!model) return c.json({ error: "Модель не найдена в выбранной марке" }, 400);
        info = await carInfo(data.modelId);
      } catch (e) { console.error(e); return c.json({ error: "Каталог автомобилей недоступен. Попробуйте ещё раз." }, 502); }
      const car = model.name, carType = info.body, catalogCls = info.cls;
      const result = await sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtext(${"client:" + phone.data}))`;
        const cars = (await tx`select id, car from client_cars where phone = ${phone.data}`) as { id: string; car: string }[];
        const carId = id?.success ? id.data : null;
        if (carId && !cars.some((car) => car.id === carId)) return "missing";
        if (cars.some((saved) => saved.id !== carId && saved.car.toLocaleLowerCase("ru") === car.toLocaleLowerCase("ru"))) return "duplicate";
        if (!carId && cars.length >= MAX_CLIENT_CARS) return "limit";
        const cls = await savedClassOverride(tx, phone.data, car) ?? catalogCls;
        if (carId) {
          await tx`update client_cars set car = ${car}, car_type = ${carType}, cls = ${cls},
            class_override = case when lower(car) = lower(${car}) then class_override else false end, last_used_at = now()
            where id = ${carId} and phone = ${phone.data}`;
        } else await rememberClient(tx, phone.data, car, carType, cls);
        return "ok";
      });
      if (result === "missing") return c.json({ error: "Автомобиль не найден. Обновите карточку клиента." }, 404);
      if (result === "duplicate") return c.json({ error: "Этот автомобиль уже есть у клиента" }, 409);
      if (result === "limit") return c.json({ error: `Можно сохранить до ${MAX_CLIENT_CARS} автомобилей. Удалите ненужный автомобиль.` }, 409);
      return c.json({ ok: true }, method === "post" ? 201 : 200);
    });
  }
  app.delete("/crm/clients/:phone/cars/:id", async (c) => {
    const phone = z.string().regex(/^\d{10}$/).safeParse(c.req.param("phone"));
    const id = z.string().uuid().safeParse(c.req.param("id"));
    if (!phone.success || !id.success) return c.json({ error: "Неверные данные автомобиля" }, 400);
    const removed = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${"client:" + phone.data}))`;
      return tx`delete from client_cars where id = ${id.data} and phone = ${phone.data} returning id`;
    });
    return removed.length ? c.json({ ok: true }) : c.json({ error: "Автомобиль не найден. Обновите карточку клиента." }, 404);
  });

  /** Phone hints for manual booking: clients whose number contains the typed digits, with their cars. */
  app.get("/crm/clients/search", async (c) => {
    const q = (c.req.query("q") ?? "").replace(/\D/g, "").slice(-10);
    if (q.length < 3) return c.json({ clients: [] });
    const clients = await sql`select phone from clients where phone like ${"%" + q + "%"} order by last_seen_at desc limit 6`;
    const phones = clients.map((r: { phone: string }) => r.phone);
    const cars = phones.length ? await sql`select phone, car, car_type as "carType", cls from client_cars where phone in ${sql(phones)} order by last_used_at desc` : [];
    return c.json({ clients: clients.map((r: { phone: string }) => ({ phone: r.phone,
      cars: cars.filter((x: { phone: string }) => x.phone === r.phone).map(({ phone: _p, ...car }: { phone: string }) => car) })) });
  });

  app.get("/crm/bookings", async (c) => {
    const from = dateSchema.safeParse(c.req.query("from"));
    const to = dateSchema.safeParse(c.req.query("to"));
    if (!from.success || !to.success) return c.json({ error: "Неверный период" }, 400);
    await autoStart();
    const rows = await sql`select * from bookings where date between ${from.data} and ${to.data} order by date, start_min`;
    return c.json({ bookings: (rows as Row[]).map(toBooking) });
  });

  app.post("/crm/bookings", async (c) => {
    let data = await body(c, crmBookingSchema);
    if (!data) return c.json({ error: "Проверьте данные записи" }, 400);
    const savedCls = await resolvedClass(sql, data.phone, data.car);
    if (savedCls) {
      const catalog = await loadCatalog();
      const extraNames = data.services.slice(1).map((line) => line.name);
      data = { ...data, cls: savedCls,
        duration: PACKAGES.some((pkg) => pkg.name === data.packageName) ? catalogDuration(catalog, data.packageName, extraNames, savedCls) : data.duration,
        services: data.services.map((line, index) => ({ ...line, price: classPrice(catalog, index === 0 ? data.packageName : line.name, savedCls, line.price) })),
      };
    }
    const { today, nowMin } = now();
    const past = isPastSlot(data.date, data.start, today, nowMin);
    // Owner may log a forgotten order after the fact; it is created confirmed so it starts at once.
    if ((past && !canBookPast(c.get("user").role)) || !withinHours(data.start, data.duration)) return c.json({ error: "Это время недоступно" }, 409);
    const created = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${data.date}))`;
      const taken = findConflict(await dayBusy(tx, data.date), { date: data.date, box: data.box, start: data.start, duration: data.duration });
      if (taken) return isBlockId(taken.id) ? ("blocked" as const) : null;
      const [row] = await tx`insert into bookings (date, box, start_min, duration, car, car_type, cls, phone, source, package_name, services, confirmed, parking_compensation)
        values (${data.date}, ${data.box}, ${data.start}, ${data.duration}, ${data.car}, ${data.carType}, ${data.cls ?? null}, ${data.phone}, 'admin', ${data.packageName}, ${JSON.stringify(data.services)}::text::jsonb, ${past}, ${defaultParkingCompensation(data)})
        returning *`;
      await rememberClient(tx, data.phone, data.car, data.carType, data.cls ?? null);
      return toBooking(row as Row);
    }).catch(overlapAsNull);
    if (created === "blocked") return c.json({ error: `Бокс ${data.box} закрыт на это время. Выберите другое время или снимите блокировку.` }, 409);
    if (!created) return c.json({ error: "Это время только что заняли. Выберите другое." }, 409);
    if (!past) {
      void notifyAll(sql, newBookingPush(created)).catch((e) => console.error("push", e));
      void notifyClient(sql, "created", created).catch((e) => console.error("rustore", e));
    } else await autoStart();
    const [fresh] = past ? ((await sql`select * from bookings where id = ${created.id}`) as Row[]) : [];
    return c.json({ booking: fresh ? toBooking(fresh) : created }, 201);
  });

  /** Owner's rule: any unpaid booking can change package/services; an edited wash may overlap the next one. */
  app.put("/crm/bookings/:id/services", async (c) => {
    const id = z.string().uuid().safeParse(c.req.param("id"));
    const data = await body(c, serviceEditSchema);
    if (!id.success || !data) return c.json({ error: "Неверные данные" }, 400);
    const result = await sql.begin(async (tx) => {
      const [initial] = await tx`select date from bookings where id = ${id.data}`;
      if (!initial) return "missing" as const;
      await tx`select pg_advisory_xact_lock(hashtext(${initial.date}))`;
      const [cur] = (await tx`select * from bookings where id = ${id.data} for update`) as Row[];
      if (!cur) return "missing" as const;
      const b = toBooking(cur);
      if (b.payment === "paid" || b.wash === "cancelled") return "closed" as const;
      // Editing services changes the plan, not the already-finished box occupancy.
      const duration = b.wash === "done" ? b.duration : data.duration;
      if (!withinHours(b.start, data.duration)) return "time" as const;
      if ((b.bonus ?? 0) > maxRedemption(checkTotal(data), Number.MAX_SAFE_INTEGER)) return "bonus" as const;
      if (checkTotal(data) - (b.bonus ?? 0) - (b.parking ?? 0) - (b.discount ?? 0) < 0) return "amount" as const;
      const conflict = findConflict(await dayBookings(tx, b.date), { date: b.date, box: b.box, start: b.start, duration }, b.id);
      const nextCls = data.cls ?? b.cls ?? null;
      const [row] = await tx`update bookings set duration = ${duration}, planned_duration = ${b.wash === "done" ? data.duration : cur.planned_duration ?? null}, package_name = ${data.packageName}, cls = ${nextCls},
        services = ${JSON.stringify(data.services)}::text::jsonb, allow_overlap = ${Boolean(conflict)}, updated_at = now()
        where id = ${id.data} returning *`;
      if (data.cls && b.phone) {
        await rememberClient(tx, b.phone, b.car, b.carType, data.cls);
        await tx`update client_cars set class_override = true, cls = ${data.cls} where phone = ${b.phone} and lower(car) = lower(${b.car.trim()})`;
      }
      const amount = (checkTotal(data) - (b.bonus ?? 0) - (b.parking ?? 0) - (b.discount ?? 0)) * 100;
      if (b.payment === "awaiting") await tx`update payments set status = 'REPLACED', updated_at = now()
        where booking_id = ${id.data} and amount <> ${amount} and status in ('NEW', 'FORM_SHOWED')`;
      return toBooking(row as Row);
    });
    if (result === "missing") return c.json({ error: "Запись не найдена" }, 404);
    if (result === "closed") return c.json({ error: "Оплаченную или отменённую запись нельзя редактировать" }, 409);
    if (result === "time") return c.json({ error: "Мойка закончится после закрытия. Уменьшите длительность." }, 409);
    if (result === "bonus") return c.json({ error: "При новой сумме выбранные бонусы превышают 20% чека. Увеличьте сумму услуг." }, 409);
    if (result === "amount") return c.json({ error: "Бонусы, компенсация и скидка превышают новую сумму услуг." }, 409);
    return c.json({ booking: result });
  });

  /** Correct the catalog car in every state without changing the order's services, timing or payment. */
  app.put("/crm/bookings/:id/car", async (c) => {
    const id = z.string().uuid().safeParse(c.req.param("id"));
    const catalogId = z.string().regex(/^[A-Z0-9_-]{1,80}$/i);
    const data = await body(c, z.object({ markId: catalogId, modelId: catalogId }));
    if (!id.success || !data) return c.json({ error: "Выберите автомобиль из каталога" }, 400);
    let model, info;
    try {
      model = (await carModels(data.markId)).find((m) => m.modelId === data.modelId);
      if (!model) return c.json({ error: "Модель не найдена в выбранной марке" }, 400);
      info = await carInfo(data.modelId);
    } catch (e) { console.error(e); return c.json({ error: "Каталог автомобилей недоступен. Попробуйте ещё раз." }, 502); }
    const car = model.name, carType = info.body, catalogCls = info.cls;
    const result = await sql.begin(async (tx) => {
      const [row] = (await tx`select * from bookings where id = ${id.data} for update`) as Row[];
      if (!row) return null;
      const b = toBooking(row);
      const cls = await savedClassOverride(tx, b.phone ?? "", car) ?? catalogCls;
      const [updated] = (await tx`update bookings set car = ${car}, car_type = ${carType}, cls = ${cls}, updated_at = now()
        where id = ${id.data} returning *`) as Row[];
      await rememberClient(tx, b.phone ?? "", car, carType, cls);
      return toBooking(updated);
    });
    if (!result) return c.json({ error: "Запись не найдена" }, 404);
    return c.json({ booking: result });
  });

  /** The phone identifies the client and may be corrected even after payment; bonuses cannot move to another phone. */
  app.put("/crm/bookings/:id/phone", async (c) => {
    const id = z.string().uuid().safeParse(c.req.param("id"));
    const data = await body(c, z.object({ phone: phoneSchema }));
    if (!id.success || !data) return c.json({ error: "Введите номер телефона полностью" }, 400);
    const result = await sql.begin(async (tx) => {
      const [row] = (await tx`select * from bookings where id = ${id.data} for update`) as Row[];
      if (!row) return "missing" as const;
      const b = toBooking(row);
      if ((b.bonus ?? 0) > 0 && b.phone !== data.phone) return "bonus" as const;
      const [oldCar] = await tx`select class_override from client_cars where phone = ${b.phone ?? ""} and lower(car) = lower(${b.car.trim()})`;
      const [updated] = (await tx`update bookings set phone = ${data.phone}, updated_at = now() where id = ${id.data} returning *`) as Row[];
      await rememberClient(tx, data.phone, b.car, b.carType, b.cls ?? null);
      if (oldCar?.class_override && b.cls) await tx`update client_cars set class_override = true, cls = ${b.cls} where phone = ${data.phone} and lower(car) = lower(${b.car.trim()})`;
      return toBooking(updated);
    });
    if (result === "missing") return c.json({ error: "Запись не найдена" }, 404);
    if (result === "bonus") return c.json({ error: "По записи применены бонусы, поэтому изменить телефон нельзя" }, 409);
    return c.json({ booking: result });
  });

  /** Optional fixed parking compensation at the payment stage; old bank links cannot settle the changed amount. */
  app.put("/crm/bookings/:id/parking", async (c) => {
    const id = z.string().uuid().safeParse(c.req.param("id"));
    const data = await body(c, z.object({ enabled: z.boolean() }));
    if (!id.success || !data) return c.json({ error: "Неверные данные компенсации" }, 400);
    const result = await sql.begin(async (tx) => {
      const [row] = (await tx`select * from bookings where id = ${id.data} for update`) as Row[];
      if (!row) return "missing" as const;
      const b = toBooking(row);
      if (b.payment === "paid" || b.wash === "cancelled") return "closed" as const;
      if (b.wash !== "done") return "stage" as const;
      const parking = data.enabled ? PARKING_COMPENSATION : 0;
      if (checkTotal(b) - (b.bonus ?? 0) - parking - (b.discount ?? 0) < 0) return "amount" as const;
      const [updated] = (await tx`update bookings set parking_compensation = ${parking}, updated_at = now() where id = ${id.data} returning *`) as Row[];
      const next = toBooking(updated);
      if (b.payment === "awaiting") await tx`update payments set status = 'REPLACED', updated_at = now()
        where booking_id = ${id.data} and amount <> ${total(next) * 100} and status in ('NEW', 'FORM_SHOWED')`;
      return next;
    });
    if (result === "missing") return c.json({ error: "Запись не найдена" }, 404);
    if (result === "closed") return c.json({ error: "После оплаты компенсацию изменить нельзя" }, 409);
    if (result === "stage") return c.json({ error: "Компенсация доступна на этапе оплаты готовой мойки" }, 409);
    if (result === "amount") return c.json({ error: "Компенсация больше оставшейся суммы к оплате" }, 409);
    return c.json({ booking: result });
  });

  /** Discount in rubles at the payment stage: the client pays less, the washer's 30% stays on the full price. */
  app.put("/crm/bookings/:id/discount", async (c) => {
    const id = z.string().uuid().safeParse(c.req.param("id"));
    const data = await body(c, z.object({ amount: z.number().int().min(0).max(1_000_000) }));
    if (!id.success || !data) return c.json({ error: "Укажите скидку целым числом рублей" }, 400);
    const result = await sql.begin(async (tx) => {
      const [row] = (await tx`select * from bookings where id = ${id.data} for update`) as Row[];
      if (!row) return "missing" as const;
      const b = toBooking(row);
      if (b.payment === "paid" || b.wash === "cancelled") return "closed" as const;
      if (b.wash !== "done") return "stage" as const;
      if (checkTotal(b) - (b.bonus ?? 0) - (b.parking ?? 0) - data.amount < 0) return "amount" as const;
      const [updated] = (await tx`update bookings set discount = ${data.amount}, updated_at = now() where id = ${id.data} returning *`) as Row[];
      const next = toBooking(updated);
      if (b.payment === "awaiting") await tx`update payments set status = 'REPLACED', updated_at = now()
        where booking_id = ${id.data} and amount <> ${total(next) * 100} and status in ('NEW', 'FORM_SHOWED')`;
      return next;
    });
    if (result === "missing") return c.json({ error: "Запись не найдена" }, 404);
    if (result === "closed") return c.json({ error: "Заказ уже оплачен или отменён. Обновите карточку заказа." }, 409);
    if (result === "stage") return c.json({ error: "Скидка ставится после завершения мойки" }, 409);
    if (result === "amount") return c.json({ error: "Скидка больше оставшейся суммы к оплате" }, 409);
    return c.json({ booking: result });
  });

  const cashLock = (tx: SQL) => tx`select pg_advisory_xact_lock(hashtext('cash'))`;
  const inPersonPayment = z.object({
    paymentMethod: z.enum(["cash", "terminal"]),
    discount: z.number().int().min(0).max(1_000_000),
  }).strict();

  // Keep paid_at so a past payment never re-enters the drawer after a count.
  app.put("/crm/bookings/:id/payment", async (c) => {
    const id = z.string().uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "Неверная запись" }, 400);
    const data = await body(c, z.object({ previous: inPersonPayment, next: inPersonPayment }).strict());
    if (!data) return c.json({ error: "Укажите наличные или терминал и скидку в целых рублях" }, 400);
    const { previous, next } = data;
    const result = await sql.begin(async (tx) => {
      await cashLock(tx);
      const [row] = (await tx`select * from bookings where id = ${id.data} for update`) as Row[];
      if (!row) return "missing" as const;
      const b = toBooking(row);
      const current = correctablePayment(b);
      if (!current) return "closed" as const;
      if (current.paymentMethod !== previous.paymentMethod || current.discount !== previous.discount)
        return "changed" as const;
      if (total({ ...b, discount: next.discount }) < 0) return "amount" as const;
      const [updated] = await tx`update bookings set payment_method = ${next.paymentMethod},
        discount = ${next.discount}, updated_at = now() where id = ${id.data} returning *`;
      return toBooking(updated as Row);
    });
    if (result === "missing") return c.json({ error: "Запись не найдена" }, 404);
    if (result === "closed") return c.json({ error: "Исправить можно только завершённую мойку, оплаченную наличными или через терминал" }, 409);
    if (result === "changed") return c.json({ error: "Оплату уже изменили. Обновите карточку и проверьте сумму." }, 409);
    if (result === "amount") return c.json({ error: "Скидка больше суммы после вычета бонусов и паркинга" }, 409);
    console.info("crm.payment.corrected", { bookingId: id.data, by: c.get("user").login, previous, next });
    return c.json({ booking: result });
  });

  app.patch("/crm/bookings/:id", async (c) => {
    const id = z.string().uuid().safeParse(c.req.param("id"));
    const data = await body(c, patchSchema);
    if (!id.success || !data) return c.json({ error: "Неверные данные" }, 400);
    const [cur] = await sql`select * from bookings where id = ${id.data}`;
    if (!cur) return c.json({ error: "Запись не найдена" }, 404);
    const b = toBooking(cur as Row);
    const next = {
      wash: data.wash ?? b.wash,
      confirmed: data.confirmed ?? b.confirmed,
      payment: data.payment ?? b.payment,
      payment_method: data.paymentMethod === undefined ? b.paymentMethod ?? null : data.paymentMethod,
      washer: data.washer === undefined ? b.washer ?? null : data.washer,
    };
    if (b.payment === "paid" && (next.payment !== "paid" || next.payment_method !== (b.paymentMethod ?? null)))
      return c.json({ error: "Оплата уже принята. Обновите карточку заказа." }, 409);
    if (next.payment === "paid" && b.payment !== "paid" && (next.payment_method === "terminal" || next.payment_method === "cash") && !next.washer)
      return c.json({ error: "Укажите мойщика" }, 400);
    const { today, nowMin } = now();
    const c0 = cur as Row;
    let started = c0.started_min ?? null, finished = c0.finished_min ?? null, duration = b.duration, planned = c0.planned_duration ?? null;
    if (next.wash === "in_progress" && b.wash === "scheduled") started = b.date === today ? Math.min(nowMin, b.start) : b.start;
    if (next.wash === "done" && b.wash === "in_progress") {
      const t = finishTiming(b, started, today, nowMin);
      duration = t.duration;
      if (t.plannedDuration) planned = t.plannedDuration;
      if (t.washMinutes) { started ??= b.start; finished = started + t.washMinutes; }
    }
    const row = (await sql`update bookings set wash = ${next.wash}, confirmed = ${next.confirmed}, payment = ${next.payment},
      payment_method = ${next.payment_method}, washer = ${next.washer}, started_min = ${started}, finished_min = ${finished},
      duration = ${duration}, planned_duration = ${planned}, paid_at = case when ${next.payment} = 'paid' then coalesce(paid_at, now()) else null end,
      updated_at = now() where id = ${id.data} and payment = ${b.payment}
      and payment_method is not distinct from ${b.paymentMethod ?? null} returning *`.catch(overlapAsNull))?.[0];
    if (!row) return c.json({ error: "Запись или занятость бокса изменились. Обновите расписание." }, 409);
    const updated = toBooking(row as Row);
    const event = eventForChange(b.wash, updated.wash);
    if (event) void notifyClient(sql, event, updated).catch((e) => console.error("rustore", e));
    return c.json({ booking: updated });
  });

  // ---------- finance (dashboard, finance, washers) ----------
  type OpRow = { id: string; date: string; kind: "expense" | "payout"; article: string | null; washer: string | null; name: string; amount: string;
    cash?: boolean | null; by_login?: string | null; comment?: string | null; created_at?: Date | string | null };
  const iso = (d: Date | string) => new Date(d).toISOString();
  const toOp = (r: OpRow) => ({
    id: r.id, date: r.date, kind: r.kind, name: r.name, amount: Number(r.amount),
    ...(r.article ? { article: r.article } : {}), ...(r.washer ? { washer: r.washer } : {}),
    ...(r.cash ? { cash: true } : {}), ...(r.by_login ? { by: r.by_login } : {}), ...(r.comment ? { comment: r.comment } : {}),
    ...(r.created_at ? { at: iso(r.created_at) } : {}),
  });
  const ownerOnly = (c: Context<Env>) => (c.get("user").role === "owner" ? null : c.json({ error: "Это может только владелец" }, 403));

  app.use("/crm/cameras/*", async (c, next) => {
    const denied = ownerOnly(c);
    if (denied) return denied;
    c.header("Cache-Control", "private, no-store");
    c.header("Cross-Origin-Resource-Policy", "same-origin");
    c.header("X-Content-Type-Options", "nosniff");
    await next();
  });
  app.get("/crm/cameras", (c) => c.json({ channels, status: cameraStatus() }));
  app.get("/crm/cameras/:channel/:file", (c) =>
    cameraMedia(c.req.param("channel"), c.req.param("file"), c.req.raw.signal));

  app.get("/crm/finance", async (c) => {
    const ops = (await sql`select * from finance_ops order by date, created_at`) as OpRow[];
    const plan = (await sql`select month, article, amount from plan_overrides`) as { month: string; article: string; amount: string }[];
    const overrides: Record<string, Record<string, number>> = {};
    for (const r of plan) (overrides[r.month] ??= {})[r.article] = Number(r.amount);
    return c.json({ ops: ops.map(toOp), overrides });
  });

  app.post("/crm/finance/ops", async (c) => {
    const denied = ownerOnly(c);
    if (denied) return denied;
    const data = await body(c, z.object({
      date: dateSchema,
      kind: z.enum(["expense", "payout"]),
      article: z.string().trim().min(1).max(60).optional(),
      washer: z.string().trim().min(1).max(60).optional(),
      name: z.string().trim().min(1).max(300),
      amount: z.number().positive().max(100_000_000),
    }));
    if (!data) return c.json({ error: "Проверьте сумму и дату" }, 400);
    const [row] = await sql`insert into finance_ops (date, kind, article, washer, name, amount)
      values (${data.date}, ${data.kind}, ${data.article ?? null}, ${data.washer ?? null}, ${data.name}, ${data.amount}) returning *`;
    return c.json({ op: toOp(row as OpRow) }, 201);
  });

  // ---------- cash drawer: both roles see it and take cash, only the owner sets the counted amount ----------
  type CountRow = { id: string; amount: string; by_login: string; created_at: Date | string };
  const cashState = async (tx: SQL) => {
    const counts = ((await tx`select * from cash_counts order by created_at desc limit 30`) as CountRow[])
      .map((r) => ({ id: r.id, amount: Number(r.amount), at: iso(r.created_at), by: r.by_login }));
    const count = counts[0] ?? null;
    const since = count?.at ?? "1970-01-01T00:00:00.000Z";
    const paid = (await tx`select * from bookings where payment = 'paid' and payment_method = 'cash' and paid_at > ${since}`) as Row[];
    const takes = ((await tx`select * from finance_ops where cash and (created_at > ${since} or created_at > now() - interval '90 days')
      order by created_at desc`) as OpRow[]).map(toOp);
    const sums = cashBalance(count,
      paid.filter((r) => r.paid_at).map((r) => ({ amount: total(toBooking(r)), at: iso(r.paid_at!) })),
      takes.map((t) => ({ amount: t.amount, at: t.at ?? since })));
    return { ...sums, count, takes, counts };
  };

  app.get("/crm/cash", async (c) => c.json(await cashState(sql)));

  const cashAmount = z.number().int().positive().max(10_000_000);
  app.post("/crm/cash/take", async (c) => {
    const data = await body(c, z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("expense"), amount: cashAmount, comment: z.string().trim().min(1).max(300) }),
      z.object({ kind: z.literal("payout"), amount: cashAmount, washer: z.enum(WASHERS), comment: z.string().trim().max(300).optional() }),
      z.object({ kind: z.literal("admin"), amount: cashAmount, comment: z.string().trim().max(300).optional() }),
    ]));
    if (!data) return c.json({ error: "Укажите сумму, а для расхода — комментарий" }, 400);
    const result = await sql.begin(async (tx) => {
      await cashLock(tx);
      const { balance } = await cashState(tx);
      if (data.amount > balance) return balance;
      const op = data.kind === "expense" ? { kind: "expense", article: "other", washer: null, name: data.comment }
        : data.kind === "admin" ? { kind: "expense", article: "admin_salary", washer: null, name: "Зарплата администратора" }
        : { kind: "payout", article: null, washer: data.washer, name: `Выплата: ${data.washer}` };
      await tx`insert into finance_ops (date, kind, article, washer, name, amount, cash, by_login, comment)
        values (${now().today}, ${op.kind}, ${op.article}, ${op.washer}, ${op.name}, ${data.amount}, true, ${c.get("user").login}, ${data.comment || null})`;
      return cashState(tx);
    });
    if (typeof result === "number") return c.json({ error: `В кассе только ${result.toLocaleString("ru-RU")} ₽` }, 409);
    return c.json(result, 201);
  });

  app.post("/crm/cash/count", async (c) => {
    const denied = ownerOnly(c);
    if (denied) return denied;
    const data = await body(c, z.object({ amount: z.number().int().min(0).max(100_000_000) }));
    if (!data) return c.json({ error: "Укажите сумму целым числом рублей" }, 400);
    const state = await sql.begin(async (tx) => {
      await cashLock(tx);
      await tx`insert into cash_counts (amount, by_login) values (${data.amount}, ${c.get("user").login})`;
      return cashState(tx);
    });
    return c.json(state, 201);
  });

  /** Closed box hours: both roles see them, only the owner sets and lifts them. Existing bookings are never touched. */
  app.get("/crm/blocks", async (c) => {
    const from = dateSchema.safeParse(c.req.query("from"));
    const to = dateSchema.safeParse(c.req.query("to"));
    if (!from.success || !to.success) return c.json({ error: "Неверный период" }, 400);
    const rows = await sql`select * from box_blocks where date between ${from.data} and ${to.data} order by date, start_min`;
    return c.json({ blocks: (rows as BlockRow[]).map(toBlock) });
  });

  app.post("/crm/blocks", async (c) => {
    const denied = ownerOnly(c);
    if (denied) return denied;
    const data = await body(c, z.object({ date: dateSchema, box: z.union([z.literal(1), z.literal(2)]), start: z.number().int(), end: z.number().int() }));
    if (!data || !validBlock(data.start, data.end)) return c.json({ error: "Проверьте время блокировки" }, 400);
    const row = await sql.begin(async (tx) => {
      // Same day lock as booking creation, so a booking cannot slip in while the box is being closed.
      await tx`select pg_advisory_xact_lock(hashtext(${data.date}))`;
      const [created] = await tx`insert into box_blocks (date, box, start_min, end_min) values (${data.date}, ${data.box}, ${data.start}, ${data.end}) returning *`;
      return created as BlockRow;
    });
    return c.json({ block: toBlock(row) }, 201);
  });

  app.delete("/crm/blocks/:id", async (c) => {
    const denied = ownerOnly(c);
    if (denied) return denied;
    const id = z.string().uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "Неверная блокировка" }, 400);
    const removed = await sql`delete from box_blocks where id = ${id.data} returning id`;
    if (!removed.length) return c.json({ error: "Блокировка не найдена" }, 404);
    return c.json({ ok: true });
  });

  /** Owner-only hard delete of a booking in any state, with its bank payment records. */
  app.delete("/crm/bookings/:id", async (c) => {
    const denied = ownerOnly(c);
    if (denied) return denied;
    const id = z.string().uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "Неверная запись" }, 400);
    const removed = await sql.begin(async (tx) => {
      await tx`delete from payments where booking_id = ${id.data}`;
      return tx`delete from bookings where id = ${id.data} returning id`;
    });
    if (!removed.length) return c.json({ error: "Запись не найдена" }, 404);
    return c.json({ ok: true });
  });

  app.delete("/crm/finance/ops/:id", async (c) => {
    const denied = ownerOnly(c);
    if (denied) return denied;
    const id = z.string().uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "Неверный платёж" }, 400);
    await sql`delete from finance_ops where id = ${id.data}`;
    return c.json({ ok: true });
  });

  app.put("/crm/finance/plan", async (c) => {
    const denied = ownerOnly(c);
    if (denied) return denied;
    const data = await body(c, z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), article: z.string().trim().min(1).max(60), amount: z.number().min(0).max(100_000_000) }));
    if (!data) return c.json({ error: "Проверьте сумму" }, 400);
    await sql`insert into plan_overrides (month, article, amount) values (${data.month}, ${data.article}, ${data.amount})
      on conflict (month, article) do update set amount = excluded.amount`;
    return c.json({ ok: true });
  });

  /** Temporary owner page: replace the Android test APK served at /app/aquarius.apk. */
  const apkPath = () => process.env.APK_PATH ?? "/var/www/aquarius/app/aquarius.apk";
  app.get("/crm/app/apk", async (c) => {
    const denied = ownerOnly(c);
    if (denied) return denied;
    const { stat } = await import("node:fs/promises");
    const st = await stat(apkPath()).catch(() => null);
    return c.json({ apk: st ? { size: st.size, updatedAt: st.mtime.toISOString() } : null });
  });

  app.post("/crm/app/apk", async (c) => {
    const denied = ownerOnly(c);
    if (denied) return denied;
    const form = await c.req.parseBody().catch(() => null);
    const file = form?.["file"];
    if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".apk")) return c.json({ error: "Выберите файл .apk" }, 400);
    if (file.size > 200 * 1024 * 1024) return c.json({ error: "Файл больше 200 МБ" }, 400);
    const { rename, stat } = await import("node:fs/promises");
    const tmp = apkPath() + ".uploading";
    try {
      await Bun.write(tmp, file);
      await rename(tmp, apkPath());
    } catch (e) {
      console.error("apk upload", e);
      return c.json({ error: "Сервер не смог сохранить файл: нет доступа к папке app" }, 500);
    }
    const st = await stat(apkPath());
    return c.json({ apk: { size: st.size, updatedAt: st.mtime.toISOString() } });
  });

  app.put("/crm/prices", async (c) => {
    if (c.get("user").role !== "owner") return c.json({ error: "Сохранять прайс может только владелец" }, 403);
    const data = await body(c, z.object({ catalog: catalogSchema }));
    if (!data) return c.json({ error: "Проверьте цены" }, 400);
    await sql`insert into price_catalog (id, data) values (1, ${JSON.stringify(data.catalog)}::text::jsonb)
      on conflict (id) do update set data = excluded.data, updated_at = now()`;
    return c.json({ ok: true });
  });

  return app;
}
