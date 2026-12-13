import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, type BookingServicesPatch } from "@/lib/crm/api";
import { EXTRAS, PACKAGES, catalogDuration, classPrice } from "@/lib/crm/booking-rules";
import { CLASS_LABEL } from "@/lib/crm/car-class";
import { classFromCarType } from "@/lib/crm/clients";
import { CUSTOM_PACKAGE_NAME, customServiceDetails, findConflict, fmtTime, rub } from "@/lib/crm/logic";
import type { CatalogService } from "@/lib/crm/services";
import type { Booking } from "@/lib/crm/types";

/** Package, add-ons and duration of an unpaid booking; date, box, car and client stay unchanged. */
export function EditBookingDialog({
  booking,
  bookings,
  onClose,
  onSave,
}: {
  booking: Booking;
  bookings: Booking[];
  onClose: () => void;
  onSave: (patch: BookingServicesPatch) => Promise<void>;
}) {
  const standard = PACKAGES.some((p) => p.name === booking.packageName);
  const [catalog, setCatalog] = useState<CatalogService[] | null>(null);
  const [cls, setCls] = useState<1 | 2 | 3 | 4>(booking.cls ?? classFromCarType(booking.carType));
  const [pkgName, setPkgName] = useState(standard ? booking.packageName : CUSTOM_PACKAGE_NAME);
  const [extras, setExtras] = useState<string[]>(() => booking.services.slice(1).map((s) => s.name));
  const [customName, setCustomName] = useState(standard ? "" : booking.services[0]?.name ?? "");
  const [customPrice, setCustomPrice] = useState(standard ? "" : String(booking.services[0]?.price ?? ""));
  const [customMinutes, setCustomMinutes] = useState(standard ? "" : String(booking.plannedDuration ?? booking.duration));
  const [customExtras, setCustomExtras] = useState<{ name: string; price: number }[]>(() =>
    booking.services.slice(1).filter((line) => !EXTRAS.some((e) => e.name === line.name)),
  );
  const [customExtraName, setCustomExtraName] = useState("");
  const [customExtraPrice, setCustomExtraPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => { api.prices().then(setCatalog, () => setError("Не удалось загрузить актуальный прайс.")); }, []);

  const isCustom = pkgName === CUSTOM_PACKAGE_NAME;
  const pkg = PACKAGES.find((p) => p.name === pkgName);
  const extraOptions = [...EXTRAS, ...customExtras.map((line) => ({ ...line, minutes: 0 }))];
  const chosenExtras = extraOptions.filter((e) => extras.includes(e.name));
  const customPriceValue = Number(customPrice);
  const custom = customServiceDetails(customName, customPriceValue, Number(customMinutes));
  const services = isCustom ? custom.services : pkg
    ? [{ name: `Комплекс «${pkg.name}»`, price: classPrice(catalog, pkg.name, cls, pkg.price) },
      ...chosenExtras.map(({ name, price }) => ({ name, price: classPrice(catalog, name, cls, price) }))]
    : [];
  const duration = isCustom ? custom.duration : pkg ? catalogDuration(catalog, pkg.name, chosenExtras.map((e) => e.name), cls) : 0;
  const occupiedDuration = booking.wash === "done" ? booking.duration : duration;
  const conflict = duration > 0 ? findConflict(bookings, { date: booking.date, box: booking.box, start: booking.start, duration: occupiedDuration }, booking.id) : undefined;

  const addCustomExtra = () => {
    const name = customExtraName.trim();
    const price = Number(customExtraPrice);
    if (!name) return setError("Укажите название дополнительной услуги.");
    if (!Number.isInteger(price) || price <= 0) return setError("Укажите цену дополнительной услуги в рублях.");
    if (extraOptions.some((line) => line.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      return setError("Такая услуга уже есть в списке.");
    }
    setCustomExtras((list) => [...list, { name, price }]);
    setExtras((list) => [...list, name]);
    setCustomExtraName("");
    setCustomExtraPrice("");
    setError("");
  };

  const submit = () => {
    if (isCustom && !customName.trim()) return setError("Укажите название услуги.");
    if (isCustom && (!Number.isInteger(customPriceValue) || customPriceValue <= 0)) return setError("Укажите цену услуги в рублях.");
    if (!Number.isInteger(duration) || duration <= 0) return setError("Укажите длительность услуги в минутах.");
    if (booking.start + duration > 22 * 60) return setError("Мойка закончится после закрытия в 22:00. Уменьшите длительность.");
    setBusy(true);
    setError("");
    onSave({ duration, packageName: isCustom ? custom.packageName : pkg?.name ?? "", services, cls })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  const field = "min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-base outline-none focus:border-crm sm:min-h-0 sm:rounded-lg sm:px-3 sm:py-2 sm:text-sm";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="left-0 top-0 h-[100dvh] max-w-none translate-x-0 translate-y-0 gap-5 overflow-y-auto rounded-none p-5 pt-6 sm:left-[50%] sm:top-[50%] sm:h-auto sm:max-h-[90vh] sm:max-w-md sm:translate-x-[-50%] sm:translate-y-[-50%] sm:gap-4 sm:rounded-lg sm:p-6">
        <DialogHeader className="pr-12 text-left sm:pr-0"><DialogTitle className="text-xl leading-tight sm:text-lg">Редактировать мойку</DialogTitle></DialogHeader>
        <div className="space-y-4 pb-4 text-base sm:space-y-3 sm:pb-0 sm:text-sm">
          <p className="rounded-lg bg-muted px-3 py-2 text-muted-foreground">{booking.car}<br />{fmtTime(booking.start)} · Бокс {booking.box}</p>
          <label className="block">
            <span className="mb-1 block text-muted-foreground">Класс автомобиля</span>
            <select aria-label="Класс автомобиля" className={field} value={cls} onChange={(e) => setCls(Number(e.target.value) as 1 | 2 | 3 | 4)}>
              {([1, 2, 3, 4] as const).map((value) => <option key={value} value={value}>{CLASS_LABEL[value]} класс</option>)}
            </select>
            <span className="mt-1 block text-xs text-muted-foreground">Новый класс запомнится для этой машины клиента. Цена и время пересчитаются по прайсу.</span>
          </label>
          <select aria-label="Комплекс мойки" className={field} value={pkgName} onChange={(e) => setPkgName(e.target.value)}>
            {PACKAGES.map((p) => <option key={p.name} value={p.name}>{p.name} · {rub(classPrice(catalog, p.name, cls, p.price))}</option>)}
            <option value={CUSTOM_PACKAGE_NAME}>{CUSTOM_PACKAGE_NAME}</option>
          </select>
          {isCustom ? (
            <div className="space-y-3">
              <textarea aria-label="Название услуги" className="min-h-28 w-full resize-y rounded-xl border border-border bg-background px-4 py-3 text-base outline-none focus:border-crm sm:min-h-24 sm:rounded-lg sm:px-3 sm:py-2 sm:text-sm" placeholder="Название услуги" rows={3} value={customName} onChange={(e) => setCustomName(e.target.value)} />
              <input aria-label="Цена услуги" type="text" inputMode="numeric" className={field} placeholder="Цена, ₽" value={customPrice} onChange={(e) => setCustomPrice(e.target.value.replace(/\D/g, "").slice(0, 7))} />
              <input aria-label="Время услуги в минутах" type="text" inputMode="numeric" className={field} placeholder="Время, минут" value={customMinutes} onChange={(e) => setCustomMinutes(e.target.value.replace(/\D/g, "").slice(0, 4))} />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
                {extraOptions.map((e) => {
                  const on = extras.includes(e.name);
                  return (
                    <button key={e.name} type="button" aria-pressed={on} onClick={() => setExtras((list) => on ? list.filter((x) => x !== e.name) : [...list, e.name])}
                      className={`min-h-12 rounded-xl border px-4 py-3 text-left text-sm sm:min-h-0 sm:rounded-full sm:px-3 sm:py-1 sm:text-xs ${on ? "border-crm bg-crm-soft text-crm" : "border-border"}`}>
                      {e.name} · {rub(classPrice(catalog, e.name, cls, e.price))}{e.minutes ? ` +${e.minutes} мин` : ""}
                    </button>
                  );
                })}
              </div>
              <div className="rounded-xl border border-border p-3">
                <p className="mb-2 font-medium">Свой доп без добавочного времени</p>
                <div className="grid gap-2 sm:grid-cols-[1fr_120px]">
                  <input aria-label="Название своего допа" className={field} placeholder="Например, удаление битума" maxLength={120} value={customExtraName} onChange={(e) => setCustomExtraName(e.target.value)} />
                  <input aria-label="Цена своего допа" type="text" inputMode="numeric" className={field} placeholder="Цена, ₽" value={customExtraPrice} onChange={(e) => setCustomExtraPrice(e.target.value.replace(/\D/g, "").slice(0, 7))} />
                </div>
                <button type="button" onClick={addCustomExtra} className="mt-2 min-h-12 w-full rounded-xl border border-crm px-4 py-3 font-semibold text-crm sm:min-h-0 sm:rounded-lg sm:py-2 sm:text-sm">Добавить доп</button>
              </div>
            </div>
          )}
          <p className="text-muted-foreground">Длительность: <b className="text-foreground">{duration > 0 ? `${duration} минут` : "—"}</b></p>
          {conflict && <p className="rounded-lg bg-crm-money px-3 py-2 text-crm-money-foreground">Новое время пересечётся с записью в {fmtTime(conflict.start)}. Изменение будет сохранено, как вы разрешили.</p>}
          <p className="text-muted-foreground">Новая сумма: <b className="text-foreground">{rub(services.reduce((sum, line) => sum + line.price, 0))}</b></p>
          {booking.payment === "awaiting" && <p className="text-xs text-muted-foreground">Если сумма изменится, старая ссылка на оплату перестанет засчитываться; приложение создаст новую при следующем открытии оплаты.</p>}
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <button type="button" disabled={busy || !catalog} onClick={submit} className="min-h-14 w-full rounded-xl bg-crm px-4 py-4 text-base font-semibold text-crm-foreground disabled:opacity-60 sm:min-h-0 sm:rounded-lg sm:py-2.5 sm:text-sm">{busy ? "Сохраняем…" : catalog ? "Сохранить изменения" : "Загружаем прайс…"}</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
