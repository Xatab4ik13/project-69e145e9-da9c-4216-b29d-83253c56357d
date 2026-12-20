import { mkdir, readdir } from "node:fs/promises";
import { carClass } from "../../src/lib/crm/car-class";
import type { CarClass } from "../../src/lib/crm/services";

const BASE = "https://api.cars-base.ru";
const DAY = 24 * 60 * 60_000;
const token = () => process.env["CARSBASE_TOKEN"] ?? "";
const LOGO_DIR = () => process.env["CARSBASE_LOGO_DIR"] ?? "/var/lib/aquarius/logos";

type FullMark = { id: string; name: string; cyrillic_name: string; models: { id: string; name: string; cyrillic_name: string; year_to: number | null }[] };
export type CarHit = { modelId: string; markId: string; name: string };
export type CarInfo = { cls: CarClass; body: string };
export type CarMark = { id: string; name: string; cyrillicName: string };
type CatalogModel = CarHit & { search: string; markName: string; markCyrillicName: string; modelName: string; cyrillicName: string };

// The API is a single self-hosted Bun process; share only the provider's finished retry deadline.
let retryAt = 0;
async function get<T>(path: string, background = false): Promise<T> {
  const sep = path.includes("?") ? "&" : "?";
  if (!token()) throw new Error("Cars Base не настроен");
  if (Date.now() < retryAt) throw new Error("Cars Base 429: ожидаем повтор");
  if (background) await Bun.sleep(1000);
  if (Date.now() < retryAt) throw new Error("Cars Base 429: ожидаем повтор");
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}${sep}token=${encodeURIComponent(token())}`);
  } catch {
    // Ошибка сети печатает URL с ключом — не пускаем его в логи.
    throw new Error(`Cars Base недоступен: ${path.split("?")[0]}`);
  }
  if (res.status === 429) {
    const header = res.headers.get("retry-after");
    const seconds = header === null ? Number.NaN : Number(header);
    const until = Number.isFinite(seconds) ? Date.now() + seconds * 1000 : Date.parse(header ?? "");
    retryAt = Math.max(Date.now() + 60_000, Number.isFinite(until) ? until : 0);
  }
  if (!res.ok) throw new Error(`Cars Base ${res.status}`);
  return (await res.json()) as T;
}

let full: { at: number; list: CatalogModel[] } | null = null;
/** Tests only: forget the in-memory catalog so files do not leak it into each other. */
export const resetCarCatalog = () => { full = null; infoCache.clear(); retryAt = 0; };
async function models(background = false) {
  if (full && Date.now() - full.at < DAY) return full.list;
  let data: FullMark[];
  try {
    ({ data } = await get<{ data: FullMark[] }>("/full", background));
  } catch (e) {
    if (full) { full.at = Date.now() - DAY + 10 * 60_000; return full.list; } // старый каталог, повтор через 10 мин
    throw e;
  }
  const list = data.flatMap((m) => m.models.map((md) => ({
    modelId: md.id, markId: m.id, name: `${m.name} ${md.name}`,
    markName: m.name, markCyrillicName: m.cyrillic_name ?? "", modelName: md.name, cyrillicName: md.cyrillic_name ?? "",
    search: `${m.name} ${md.name} ${m.cyrillic_name} ${md.cyrillic_name}`.toLowerCase(),
  })));
  full = { at: Date.now(), list };
  return list;
}

export async function searchCars(q: string): Promise<CarHit[]> {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return (await models()).filter((m) => words.every((w) => m.search.includes(w))).slice(0, 12)
    .map(({ modelId, markId, name }) => ({ modelId, markId, name }));
}

export async function carMarks(): Promise<CarMark[]> {
  const marks = new Map<string, CarMark>();
  for (const m of await models()) marks.set(m.markId, { id: m.markId, name: m.markName, cyrillicName: m.markCyrillicName });
  return [...marks.values()].sort((a, b) => a.name.localeCompare(b.name, "ru", { numeric: true }));
}

export async function carModels(markId: string) {
  return (await models()).filter((m) => m.markId === markId)
    .map(({ modelId, markId, name, modelName, cyrillicName }) => ({ modelId, markId, name, modelName, cyrillicName }))
    .sort((a, b) => a.modelName.localeCompare(b.modelName, "ru", { numeric: true }));
}

/** Габарит из Cars Base в мм; пустое, нулевое и нечисловое значение — null. */
const sizeMm = (v: unknown) => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.trim().replace(",", ".")) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Класс по названию машины из каталога («Марка Модель»); null — машины нет в каталоге или у модели нет кузовов. Бросает при сбое Cars Base. */
export async function catalogClassOrThrow(carName: string, background = false): Promise<CarClass | null> {
  const name = carName.trim().toLowerCase();
  if (!name) return null;
  const model = (await models(background)).find((m) => m.name.toLowerCase() === name);
  if (!model) return null;
  const info = await carInfo(model.modelId, background);
  return info.body ? info.cls : null;
}

/** То же для новой записи: при сбое Cars Base — null, и запись идёт с классом из запроса. */
export async function catalogClass(carName: string): Promise<CarClass | null> {
  try { return await catalogClassOrThrow(carName); }
  catch (e) { console.error("класс по каталогу:", e instanceof Error ? e.message : e); return null; }
}

const infoCache = new Map<string, { at: number; info: CarInfo; fallbackUntil?: number }>();
/** Класс по последнему поколению: берём основной (самый короткий) кузов, а не удлинённые версии. */
export async function carInfo(modelId: string, background = false): Promise<CarInfo> {
  const hit = infoCache.get(modelId);
  if (hit && Date.now() - hit.at < DAY) return hit.info;
  if (hit && !background && Date.now() < (hit.fallbackUntil ?? 0)) return hit.info;
  try { return await loadInfo(modelId, background); }
  catch (e) {
    // Background refresh must not mark an old class as recalculated on provider failure.
    if (hit && !background) { hit.fallbackUntil = Date.now() + 10 * 60_000; return hit.info; }
    throw e;
  }
}

async function loadInfo(modelId: string, background: boolean): Promise<CarInfo> {
  const id = encodeURIComponent(modelId);
  const gens = (await get<{ data: { id: string; year_from: number }[] }>(`/generations?model_id=${id}&pageSize=100`, background)).data;
  const gen = gens.sort((a, b) => b.year_from - a.year_from)[0];
  const confs = (await get<{ data: { id: string; generation_id: string; name: string; body_type: string }[] }>(`/configurations?model_id=${id}&pageSize=200`, background)).data
    .filter((c) => !gen || c.generation_id === gen.id);
  let best: CarInfo | null = null;
  for (const c of confs.slice(0, 6)) {
    const mod = (await get<{ data: { id: string }[] }>(`/modifications?configuration_id=${c.id}&pageSize=1`, background)).data[0];
    // Поля словаря /dic/specifications, группа «Размеры»: body_size — длина, width — ширина, height — высота (мм).
    const spec = mod ? (await get<{ data: { body_size?: unknown; width?: unknown; height?: unknown }[] }>(`/specifications?id=${encodeURIComponent(mod.id)}`, background)).data[0] : undefined;
    const cls = carClass(c.body_type, sizeMm(spec?.body_size), sizeMm(spec?.width), sizeMm(spec?.height));
    if (!best || cls < best.cls) best = { cls, body: c.name.replace(/\s*\d дв\..*$/, "").toLowerCase() };
  }
  const info = best ?? { cls: 1 as CarClass, body: "" };
  infoCache.set(modelId, { at: Date.now(), info });
  return info;
}

let logosReady: Promise<void> | null = null;
/** Логотипы есть только архивом — один раз скачиваем и распаковываем на сервер. */
export async function logoFile(markId: string): Promise<string | null> {
  if (!/^[A-Z0-9_-]+$/i.test(markId)) return null;
  const dir = LOGO_DIR();
  logosReady ??= (async () => {
    await mkdir(dir, { recursive: true });
    if ((await readdir(dir)).length) return;
    const res = await fetch(`${BASE}/download/logos.zip?token=${encodeURIComponent(token())}`);
    if (!res.ok) throw new Error(`Cars Base logos ${res.status}`);
    const zip = `${dir}/logos.zip`;
    await Bun.write(zip, res);
    await Bun.spawn(["unzip", "-o", "-j", "-q", zip, "*.png", "-d", dir]).exited;
  })().catch((e) => { logosReady = null; throw e; });
  await logosReady;
  const f = Bun.file(`${dir}/${markId}.png`);
  return (await f.exists()) ? f.name! : null;
}
