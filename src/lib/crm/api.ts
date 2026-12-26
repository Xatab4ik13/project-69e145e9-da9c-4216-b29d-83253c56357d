import type { LoyaltyAccount } from "./loyalty";
import type { Booking, CrmRole, InPersonPayment } from "./types";
import type { BoxBlock } from "./box-blocks";
import type { CatalogService } from "./services";
import type { FinOp, PlanOverrides } from "./finance";
import type { CashState, CashTake } from "./cash";

/** Same-origin by default: Caddy forwards /api on every domain to the API service. */
const BASE = (import.meta.env["VITE_API_URL"] as string | undefined) ?? "/api/v1";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      ...init,
      credentials: "include",
      headers: { "content-type": "application/json", ...init.headers },
    });
  } catch {
    throw new ApiError("Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.", 0);
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) throw new ApiError(data?.error ?? "Сервер недоступен. Попробуйте позже.", res.status);
  return data;
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export type CrmUser = { login: string; role: CrmRole };
export type NewBooking = Pick<Booking, "date" | "box" | "start" | "duration" | "car" | "carType" | "packageName" | "services"> & { phone: string; noPhone?: boolean; cls?: 1 | 2 | 3 | 4 };
export type ClientCar = { car: string; carType: string; cls: 1 | 2 | 3 | 4 | null };
export type ClientHint = { phone: string; cars: ClientCar[] };
export type SavedClientCar = ClientCar & { id: string; phone: string };
export type BookingPatch = Partial<Pick<Booking, "wash" | "confirmed" | "payment">> & { paymentMethod?: Booking["paymentMethod"] | null; washer?: string | null };
export type BookingServicesPatch = Pick<Booking, "duration" | "packageName" | "services" | "cls"> & { cls: 1 | 2 | 3 | 4 };
export type SiteBooking = { date: string; start: number; car: string; carType: string; phone: string; packageName: string; services: Booking["services"]; extras: string[]; cls: 1 | 2 | 3 | 4 };

export type CarHit = { modelId: string; markId: string; name: string };
export type CarInfo = { cls: 1 | 2 | 3 | 4; body: string };
export type CarMark = { id: string; name: string; cyrillicName: string };
export type CarModel = CarHit & { modelName: string; cyrillicName: string };
export const carLogoUrl = (markId: string) => `${BASE}/cars/logo/${encodeURIComponent(markId)}`;

export type CameraList = { channels: number[]; status: "configured" | "unconfigured" | "rejected" };
export const cameraPlaylist = (channel: number) => BASE + "/crm/cameras/" + channel + "/index.m3u8";

export const api = {
  cameras: () => request<CameraList>("/crm/cameras"),
  carMarks: () => request<{ marks: CarMark[] }>("/cars/marks").then((r) => r.marks),
  carModels: (markId: string) => request<{ models: CarModel[] }>(`/cars/models?mark=${encodeURIComponent(markId)}`).then((r) => r.models),
  searchCars: (q: string) => request<{ cars: CarHit[] }>(`/cars/search?q=${encodeURIComponent(q)}`).then((r) => r.cars),
  carInfo: (modelId: string) => request<CarInfo>(`/cars/info?model=${encodeURIComponent(modelId)}`),
  login: (login: string, password: string) => request<CrmUser>("/auth/login", json("POST", { login, password })),
  logout: () => request<{ ok: true }>("/auth/logout", { method: "POST" }),
  me: () => request<CrmUser>("/auth/me"),
  bookings: (from: string, to: string) =>
    request<{ bookings: Booking[] }>(`/crm/bookings?from=${from}&to=${to}`).then((r) => r.bookings),
  createBooking: (b: NewBooking) => request<{ booking: Booking }>("/crm/bookings", json("POST", b)).then((r) => r.booking),
  deleteBooking: (id: string) => request<{ ok: true }>(`/crm/bookings/${id}`, { method: "DELETE" }),
  updateBooking: (id: string, patch: BookingPatch) =>
    request<{ booking: Booking }>(`/crm/bookings/${id}`, json("PATCH", patch)).then((r) => r.booking),
  editBookingServices: (id: string, patch: BookingServicesPatch) =>
    request<{ booking: Booking }>(`/crm/bookings/${id}/services`, json("PUT", patch)).then((r) => r.booking),
  editBookingPhone: (id: string, phone: string) =>
    request<{ booking: Booking }>(`/crm/bookings/${id}/phone`, json("PUT", { phone })).then((r) => r.booking),
  editBookingCar: (id: string, markId: string, modelId: string) =>
    request<{ booking: Booking }>(`/crm/bookings/${id}/car`, json("PUT", { markId, modelId })).then((r) => r.booking),
  setParkingCompensation: (id: string, enabled: boolean) =>
    request<{ booking: Booking }>(`/crm/bookings/${id}/parking`, json("PUT", { enabled })).then((r) => r.booking),
  setDiscount: (id: string, amount: number) =>
    request<{ booking: Booking }>(`/crm/bookings/${id}/discount`, json("PUT", { amount })).then((r) => r.booking),
  correctPayment: (id: string, previous: InPersonPayment, next: InPersonPayment) =>
    request<{ booking: Booking }>(`/crm/bookings/${id}/payment`, json("PUT", { previous, next })).then((r) => r.booking),
  cash: () => request<CashState>("/crm/cash"),
  takeCash: (take: CashTake) => request<CashState>("/crm/cash/take", json("POST", take)),
  countCash: (amount: number) => request<CashState>("/crm/cash/count", json("POST", { amount })),
  blocks: (from: string, to: string) => request<{ blocks: BoxBlock[] }>(`/crm/blocks?from=${from}&to=${to}`).then((r) => r.blocks),
  createBlock: (b: Omit<BoxBlock, "id">) => request<{ block: BoxBlock }>("/crm/blocks", json("POST", b)).then((r) => r.block),
  removeBlock: (id: string) => request<{ ok: true }>(`/crm/blocks/${id}`, { method: "DELETE" }),
  finance: () => request<{ ops: FinOp[]; overrides: PlanOverrides }>("/crm/finance"),
  addOp: ({ id: _id, ...op }: FinOp) => request<{ op: FinOp }>("/crm/finance/ops", json("POST", op)).then((r) => r.op),
  removeOp: (id: string) => request<{ ok: true }>(`/crm/finance/ops/${id}`, { method: "DELETE" }),
  setPlan: (month: string, article: string, amount: number) => request<{ ok: true }>("/crm/finance/plan", json("PUT", { month, article, amount })),
  prices: () => request<{ catalog: CatalogService[] }>("/prices").then((r) => r.catalog),
  savePrices: (catalog: CatalogService[]) => request<{ ok: true }>("/crm/prices", json("PUT", { catalog })),
  slots: (date: string, pkg: string, extras: string[], cls: 1 | 2 | 3 | 4) =>
    request<{ duration: number; slots: number[] }>(`/slots?date=${date}&cls=${cls}&pkg=${encodeURIComponent(pkg)}&extras=${encodeURIComponent(extras.join(","))}`),
  searchClients: (q: string) => request<{ clients: ClientHint[] }>(`/crm/clients/search?q=${encodeURIComponent(q)}`).then((r) => r.clients),
  clientCars: async () => {
    const cars: SavedClientCar[] = [];
    for (let page = 0; ; page++) {
      const result = await request<{ cars: SavedClientCar[]; max: number }>(`/crm/clients/cars?page=${page}`);
      cars.push(...result.cars);
      if (result.cars.length < 200) return { cars, max: result.max };
    }
  },
  saveClientCar: (phone: string, model: CarModel, id?: string) => request<{ ok: true }>(`/crm/clients/${phone}/cars${id ? `/${id}` : ""}`, json(id ? "PUT" : "POST", { markId: model.markId, modelId: model.modelId })),
  removeClientCar: (phone: string, id: string) => request<{ ok: true }>(`/crm/clients/${phone}/cars/${id}`, { method: "DELETE" }),
  loyaltyAccounts: () => request<{ accounts: LoyaltyAccount[] }>("/crm/loyalty/accounts").then((r) => r.accounts),
  pushKey: () => request<{ key: string }>("/crm/push/key"),
  pushSubscribe: (sub: PushSubscriptionJSON) => request<{ ok: true }>("/crm/push/subscribe", json("POST", sub)),
  book: (b: SiteBooking) => request<{ id: string; start: number; duration: number }>("/bookings", json("POST", b)),
};

/** Fields the server stores after a status action, so the screen can keep its pure state helpers. */
export const bookingPatch = (b: Booking): BookingPatch => ({
  wash: b.wash, confirmed: b.confirmed, payment: b.payment, paymentMethod: b.paymentMethod ?? null, washer: b.washer ?? null,
});

export type ApkInfo = { size: number; updatedAt: string } | null;
export const getApk = () => request<{ apk: ApkInfo }>("/crm/app/apk");
export async function uploadApk(file: File): Promise<{ apk: ApkInfo }> {
  const fd = new FormData();
  fd.append("file", file);
  let res: Response;
  try {
    res = await fetch(BASE + "/crm/app/apk", { method: "POST", body: fd, credentials: "include" });
  } catch {
    throw new ApiError("Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.", 0);
  }
  const data = (await res.json().catch(() => null)) as ({ apk: ApkInfo } & { error?: string }) | null;
  if (!res.ok || !data) throw new ApiError(data?.error ?? "Сервер недоступен. Попробуйте позже.", res.status);
  return data;
}
