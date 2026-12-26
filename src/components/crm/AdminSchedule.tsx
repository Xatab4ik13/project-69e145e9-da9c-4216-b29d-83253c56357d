import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight, Banknote, Bell, Building2, Calendar, CalendarDays, Cctv, Check, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, CircleHelp,
  Clock, CreditCard, HandCoins, LayoutDashboard, Lock, LogOut, Pencil, Phone, Plus, Search, Smartphone, Star, User, Wallet, Wrench, X,
} from "lucide-react";
import { aquarius_logo as logo } from "@/assets/images";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { AdminServices } from "@/components/crm/AdminServices";
import { AdminLoyalty } from "@/components/crm/AdminLoyalty";
import { AdminClients } from "@/components/crm/AdminClients";
import { AdminDashboard, MobileDashboard } from "@/components/crm/AdminDashboard";
import { AdminFinance } from "@/components/crm/AdminFinance";
import { AdminWashers } from "@/components/crm/AdminWashers";
import { AdminCameras } from "@/components/crm/AdminCameras";
import { AdminCash } from "@/components/crm/AdminCash";
import { AdminNotifications } from "@/components/crm/AdminNotifications";
import { AdminApp } from "@/components/crm/AdminApp";
import { AdminWeekSchedule } from "@/components/crm/AdminWeekSchedule";
import { AdminNotificationIndicator } from "@/components/crm/AdminNotificationIndicator";
import { EditBookingDialog } from "@/components/crm/EditBookingDialog";
import { PaymentCorrection } from "@/components/crm/PaymentCorrection";
import { EditPhoneDialog } from "@/components/crm/EditPhoneDialog";
import { CarPickerDialog } from "@/components/crm/CarPickerDialog";
import { BoxBlockDialog } from "@/components/crm/BoxBlockDialog";
import { withBlocks, type BoxBlock } from "@/lib/crm/box-blocks";
import { MobileAdminHeader, MobileAdminNavigation, MobileSchedule } from "@/components/crm/MobileSchedule";
import { TONE } from "@/components/crm/booking-tone";
import { carTypeForClass, classFromCarType } from "@/lib/crm/clients";
import type { Booking, BookingSource, PaymentMethod } from "@/lib/crm/types";
import { METHOD_LABEL, SOURCE_LABEL, type CrmRole } from "@/lib/crm/types";
import { SLOT_MIN, DEMO_TODAY, EXTRAS, PACKAGES } from "@/lib/crm/mock";
import { api, bookingPatch, type ApiError, type ClientCar, type ClientHint, type NewBooking } from "@/lib/crm/api";
import { MIN_WASH_MIN, catalogDuration, classPrice } from "@/lib/crm/booking-rules";
import { CLASS_LABEL } from "@/lib/crm/car-class";
import type { CatalogService } from "@/lib/crm/services";
import { useWashClock } from "@/lib/crm/use-wash-clock";
import { freeIntervals } from "@/lib/crm/week";
import { WASHERS, type FinOp, type PlanOverrides } from "@/lib/crm/finance";
import {
  CLOSE_MIN, OPEN_MIN, addDays, applyPayment, finishWash, fmtDateLong, fmtDateShort,
  fmtTime, rub, autoStart, cancelBooking, confirmBooking, startWash, needsCall, total, bookingDuration, smartSlots, readyAndInvoice, fmtPhone, phoneDigits, bookingMatches,
  bookingState, STATE_LABEL, STATE_ACTION, isPastSlot, canBookPast, CUSTOM_PACKAGE_NAME, customServiceDetails, receivePayment,
} from "@/lib/crm/logic";

type NewBookingInitial = { box: 1 | 2; start: number; phone?: string; car?: string; carType?: string; cls?: 1 | 2 | 3 | 4 };

const PX_PER_MIN = 2;
const HOURS = Array.from({ length: (CLOSE_MIN - OPEN_MIN) / 60 + 1 }, (_, i) => OPEN_MIN + i * 60);

export function AdminSchedule({ role, onLogout }: { role: CrmRole; onLogout: () => void }) {
  const { today, nowMin } = useWashClock();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loadError, setLoadError] = useState("");
  const [date, setDate] = useState(today);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileOrderOpen, setMobileOrderOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<"all" | BookingSource>("all");
  const [newOpen, setNewOpen] = useState<NewBookingInitial | null>(null);
  /** Hours when the owner closed a box; they occupy time for new bookings but are never orders. */
  const [blocks, setBlocks] = useState<BoxBlock[]>([]);
  const [blockOpen, setBlockOpen] = useState<1 | 2 | null>(null);
  const busyBookings = useMemo(() => withBlocks(bookings, blocks), [bookings, blocks]);
  const dayBlocks = useMemo(() => blocks.filter((b) => b.date === date), [blocks, date]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [phoneEditingId, setPhoneEditingId] = useState<string | null>(null);
  const [carEditingId, setCarEditingId] = useState<string | null>(null);
  const [section, setSection] = useState<AdminSection>(role === "owner" ? "dashboard" : "schedule");
  const [scheduleView, setScheduleView] = useState<"day" | "week">("day");
  const [loyaltyClientId, setLoyaltyClientId] = useState<string | null>(null);
  /** Owner screens (dashboard, finance, washers) read the whole history from the server, plus the live schedule window. */
  const [history, setHistory] = useState<Booking[]>([]);
  const [ops, setOps] = useState<FinOp[]>([]);
  const [overrides, setOverrides] = useState<PlanOverrides>({});
  const financeBookings = useMemo(() => {
    const live = new Set(bookings.map((b) => b.id));
    return [...history.filter((b) => !live.has(b.id)), ...bookings];
  }, [history, bookings]);
  /** Keep the open section across page reloads (per tab). */
  useEffect(() => {
    const saved = window.sessionStorage.getItem("crm-section") as AdminSection | null;
    const view = window.sessionStorage.getItem("crm-schedule-view");
    if (saved && (role === "owner" || !["dashboard", "finance", "washers", "app", "cameras"].includes(saved))) setSection(saved);
    if (view === "day" || view === "week") setScheduleView(view);
  }, [role]);
  useEffect(() => { window.sessionStorage.setItem("crm-section", section); }, [section]);
  useEffect(() => { window.sessionStorage.setItem("crm-schedule-view", scheduleView); }, [scheduleView]);
  const ownerScreen = section === "dashboard" || section === "finance" || section === "washers" || section === "cash" || section === "loyalty" || section === "clients";
  useEffect(() => {
    if (!ownerScreen) return;
    let alive = true;
    const pull = () => {
      api.bookings("2020-01-01", addDays(today, 60)).then((l) => alive && setHistory(l), (e: ApiError) => alive && (e.status === 401 ? onLogout() : setLoadError(e.message)));
      api.finance().then((f) => { if (alive) { setOps(f.ops); setOverrides(f.overrides); } }, (e: ApiError) => alive && setLoadError(e.message));
    };
    pull();
    const id = window.setInterval(pull, 20_000);
    const onVisible = () => document.visibilityState === "visible" && pull();
    document.addEventListener("visibilitychange", onVisible);
    return () => { alive = false; window.clearInterval(id); document.removeEventListener("visibilitychange", onVisible); };
  }, [ownerScreen, today, onLogout]);
  const addOp = (op: FinOp) => api.addOp(op).then((saved) => setOps((l) => [...l, saved]), (e: Error) => setLoadError(`Не сохранилось: ${e.message}`));
  const removeOp = (id: string) => api.removeOp(id).then(() => setOps((l) => l.filter((o) => o.id !== id)), (e: Error) => setLoadError(`Не удалилось: ${e.message}`));
  const removeBooking = (id: string) => api.deleteBooking(id).then(() => {
    setBookings((l) => l.filter((b) => b.id !== id));
    setHistory((l) => l.filter((b) => b.id !== id));
    setSelectedId(null); setMobileOrderOpen(false);
  });
  const setPlan = (month: string, article: string, amount: number) => {
    setOverrides((o) => ({ ...o, [month]: { ...o[month], [article]: amount } }));
    api.setPlan(month, article, amount).catch((e: Error) => setLoadError(`Не сохранилось: ${e.message}`));
  };

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return bookings.filter(
      (b) =>
        b.date === date &&
        b.wash !== "cancelled" &&
        (source === "all" || b.source === source) &&
        (!q || bookingMatches(b, q)),
    );
  }, [bookings, date, query, source]);

  /** Two weeks around the open day; refreshed regularly so site bookings appear without reloading. */
  const from = addDays(date, -7);
  const to = addDays(date, 14);
  const load = useCallback(() => {
    api.bookings(from, to).then(
      (list) => { setBookings(list); setLoadError(""); },
      (e: ApiError) => (e.status === 401 ? onLogout() : setLoadError(e.message)),
    );
    api.blocks(from, to).then(setBlocks, () => {});
  }, [from, to, onLogout]);
  useEffect(() => {
    load();
    const id = window.setInterval(load, 10_000);
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", load);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", load); };
  }, [load]);

  const selected = bookings.find((b) => b.id === selectedId) ?? null;
  const editing = bookings.find((b) => b.id === editingId) ?? null;
  const phoneEditing = bookings.find((b) => b.id === phoneEditingId) ?? null;
  const carEditing = bookings.find((b) => b.id === carEditingId) ?? null;
  const paymentSaved = (saved: Booking) => {
    const replace = (list: Booking[]) => list.map((b) => b.id === saved.id ? saved : b);
    setBookings(replace);
    setHistory(replace);
  };
  const saveDiscount = async (id: string, amount: number) => {
    const saved = await api.setDiscount(id, amount);
    setBookings((list) => list.map((b) => b.id === saved.id ? saved : b));
  };
  const saveParking = async (id: string, enabled: boolean) => {
    const saved = await api.setParkingCompensation(id, enabled);
    setBookings((list) => list.map((b) => b.id === saved.id ? saved : b));
  };
  const update = (id: string, fn: (b: Booking) => Booking) => {
    const current = bookings.find((b) => b.id === id);
    if (!current) return;
    const next = fn(current);
    setBookings((list) => list.map((b) => (b.id === id ? next : b)));
    api.updateBooking(id, bookingPatch(next)).then(
      (saved) => setBookings((list) => list.map((b) => (b.id === id ? saved : b))),
      (e: Error) => { setLoadError(`Не сохранилось: ${e.message}`); load(); },
    );
  };
  const changeSection = (next: AdminSection) => {
    if (next === "cameras" && role !== "owner") return;
    if (next === "loyalty") setLoyaltyClientId(null);
    setMobileOrderOpen(false);
    setSection(next);
  };

  const changeScheduleView = (next: "day" | "week") => {
    setScheduleView(next);
    setSelectedId(null);
    setMobileOrderOpen(false);
  };

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-background text-sm text-foreground md:flex-row">
      <MobileAdminHeader role={role} />
      <Sidebar section={section} onChange={changeSection} role={role} onLogout={onLogout} />
      {section === "cameras" && role === "owner" ? <AdminCameras /> : section === "dashboard" ? <AdminDashboard bookings={financeBookings} ops={ops} overrides={overrides} today={today} /> : section === "finance" ? null : section === "notifications" ? <AdminNotifications today={DEMO_TODAY} /> : section === "app" ? <AdminApp /> : section === "washers" ? <AdminWashers bookings={financeBookings} ops={ops} today={today} /> : section === "cash" ? <AdminCash bookings={financeBookings} today={today} role={role} onChanged={() => { void api.finance().then((f) => { setOps(f.ops); setOverrides(f.overrides); }, () => {}); }} /> : section === "services" ? <AdminServices role={role} /> : section === "clients" ? (
        <AdminClients
          bookings={financeBookings}
          today={today}
          onOpenLoyalty={(clientId) => { setLoyaltyClientId(clientId); setSection("loyalty"); }}
          onNewBooking={(client) => {
            const car = client.cars.find((item) => item.primary) ?? client.cars[0];
            setSelectedId(null);
            setSection("schedule");
            setNewOpen({ box: 1, start: 12 * 60, phone: client.phone, car: car?.name ?? "", carType: car ? carTypeForClass(car.carClass) : "Седан", ...(car ? { cls: car.carClass } : {}) });
          }}
        />
      ) : section === "loyalty" ? <AdminLoyalty initialClientId={loyaltyClientId} bookings={financeBookings} today={today} /> : scheduleView === "week" ? (
        <AdminWeekSchedule
          date={date}
          bookings={bookings}
          blocks={blocks}
          today={today}
          nowMin={nowMin}
          onDateChange={setDate}
          onOpenDay={(nextDate) => { setDate(nextDate); changeScheduleView("day"); }}
          onViewChange={changeScheduleView}
        />
      ) : <main className="hidden min-w-0 flex-1 flex-col px-6 pb-4 pt-5 md:flex">
        <div className="flex items-center gap-4">
          <h1 className="text-3xl font-bold tracking-tight">Расписание</h1>
          <label className="ml-auto flex w-80 items-center gap-2 rounded-lg border border-border px-3 py-2">
            <Search className="h-4 w-4 text-muted-foreground" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Телефон или автомобиль" className="w-full bg-transparent outline-none placeholder:text-muted-foreground" />
          </label>
          <AdminNotificationIndicator />
        </div>
        {loadError && <p role="alert" className="mt-3 rounded-lg border border-destructive px-3 py-2 text-destructive">{loadError}</p>}

        <div className="mt-4 flex items-center gap-3">
          <button type="button" aria-label="Предыдущий день" onClick={() => setDate(addDays(date, -1))} className="rounded-lg border border-border p-2"><ChevronLeft className="h-4 w-4" /></button>
          <span className="min-w-60 text-center text-lg font-semibold">{fmtDateLong(date)}</span>
          <button type="button" aria-label="Следующий день" onClick={() => setDate(addDays(date, 1))} className="rounded-lg border border-border p-2"><ChevronRight className="h-4 w-4" /></button>
          <button type="button" onClick={() => setDate(today)} className="ml-3 rounded-lg border border-border px-4 py-2 font-medium">Сегодня</button>
          {role === "owner" && (
            <button type="button" onClick={() => setBlockOpen(1)} className="ml-auto inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2.5 font-semibold">
              <Lock className="h-4 w-4" /> Заблокировать бокс
            </button>
          )}
          <button type="button" onClick={() => setNewOpen({ box: 1, start: 12 * 60 })} className={`${role === "owner" ? "" : "ml-auto "}inline-flex items-center gap-2 rounded-lg bg-crm px-5 py-2.5 font-semibold text-crm-foreground`}>
            <Plus className="h-4 w-4" /> Новая запись
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Legend />
          <div className="ml-auto flex rounded-lg bg-muted p-0.5">
            <button type="button" aria-pressed="true" onClick={() => changeScheduleView("day")} className="rounded-md bg-crm px-4 py-1.5 font-medium text-crm-foreground">День</button>
            <button type="button" aria-pressed="false" onClick={() => changeScheduleView("week")} className="rounded-md px-4 py-1.5 font-medium text-muted-foreground">Неделя</button>
          </div>
          <div className="relative">
            <select value={source} onChange={(e) => setSource(e.target.value as typeof source)} className="appearance-none rounded-lg border border-border bg-background py-2 pl-3 pr-9">
              <option value="all">Все источники</option>
              <option value="site">Сайт</option>
              <option value="app">Приложение</option>
              <option value="admin">Администратор</option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2" />
          </div>
        </div>

        <Grid
          date={date}
          bookings={visible}
          occupiedBookings={busyBookings}
          blocks={dayBlocks}
          {...(role === "owner" ? { onBlock: setBlockOpen } : {})}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onAdd={(box, start) => setNewOpen({ box, start })}
          allowPast={canBookPast(role)}
        />
      </main>}

      {section === "schedule" && scheduleView === "day" && (
        <MobileSchedule
          date={date}
          bookings={visible}
          query={query}
          onQueryChange={setQuery}
          onPreviousDay={() => setDate(addDays(date, -1))}
          onNextDay={() => setDate(addDays(date, 1))}
          onToday={() => setDate(today)}
          onShowWeek={() => changeScheduleView("week")}
          onSelect={(id) => { setSelectedId(id); setMobileOrderOpen(true); }}
          onFindFree={(box) => setNewOpen({ box, start: 12 * 60 })}
          blocks={dayBlocks}
          {...(role === "owner" ? { onBlock: setBlockOpen } : {})}
        />
      )}

      {section === "dashboard" && <MobileDashboard bookings={financeBookings} ops={ops} overrides={overrides} today={today} />}
      {section === "finance" && (
        <AdminFinance
          bookings={financeBookings}
          ops={ops}
          overrides={overrides}
          today={today}
          onAddOp={addOp}
          onRemoveOp={removeOp}
          onPlanChange={setPlan}
        />
      )}

      {section === "schedule" && selected && (
        <OrderPanel
          key={selected.id}
          b={selected}
          onClose={() => setSelectedId(null)}
          onCancel={() => { update(selected.id, cancelBooking); setSelectedId(null); }}
          {...(role === "owner" ? { onDelete: () => removeBooking(selected.id) } : {})}
          onUpdate={(fn) => update(selected.id, fn)}
          onEdit={() => setEditingId(selected.id)}
          onEditPhone={() => setPhoneEditingId(selected.id)}
          onEditCar={() => setCarEditingId(selected.id)}
          onParking={(enabled) => saveParking(selected.id, enabled)}
          onPaymentSaved={paymentSaved}
          onDiscount={(amount) => saveDiscount(selected.id, amount)}
        />
      )}

      {section === "schedule" && selected && mobileOrderOpen && (
        <OrderPanel
          key={`mobile-${selected.id}`}
          mobile
          b={selected}
          onClose={() => setMobileOrderOpen(false)}
          onCancel={() => { update(selected.id, cancelBooking); setMobileOrderOpen(false); }}
          {...(role === "owner" ? { onDelete: () => removeBooking(selected.id) } : {})}
          onUpdate={(fn) => update(selected.id, fn)}
          onEdit={() => setEditingId(selected.id)}
          onEditPhone={() => setPhoneEditingId(selected.id)}
          onEditCar={() => setCarEditingId(selected.id)}
          onParking={(enabled) => saveParking(selected.id, enabled)}
          onPaymentSaved={paymentSaved}
          onDiscount={(amount) => saveDiscount(selected.id, amount)}
        />
      )}

      <MobileAdminNavigation section={section} onChange={changeSection} role={role} onLogout={onLogout} />

      {editing && (
        <EditBookingDialog
          key={`edit-${editing.id}`}
          booking={editing}
          bookings={bookings}
          onClose={() => setEditingId(null)}
          onSave={async (patch) => {
            const saved = await api.editBookingServices(editing.id, patch);
            setBookings((list) => list.map((b) => b.id === saved.id ? saved : b));
            setEditingId(null);
          }}
        />
      )}

      {phoneEditing && (
        <EditPhoneDialog
          key={`phone-${phoneEditing.id}`}
          phone={phoneEditing.phone}
          bonus={phoneEditing.bonus}
          onClose={() => setPhoneEditingId(null)}
          onSave={async (phone) => {
            const saved = await api.editBookingPhone(phoneEditing.id, phone);
            setBookings((list) => list.map((b) => b.id === saved.id ? saved : b));
            setPhoneEditingId(null);
          }}
        />
      )}

      {carEditing && <CarPickerDialog
        key={`car-${carEditing.id}`}
        onClose={() => setCarEditingId(null)}
        onSelect={async (_name, _info, model) => {
          const saved = await api.editBookingCar(carEditing.id, model.markId, model.modelId);
          setBookings((list) => list.map((b) => b.id === saved.id ? saved : b));
          setHistory((list) => list.map((b) => b.id === saved.id ? saved : b));
        }}
      />}

      {blockOpen && (
        <BoxBlockDialog
          date={date}
          today={today}
          nowMin={nowMin}
          initialBox={blockOpen}
          blocks={blocks}
          bookings={bookings}
          onClose={() => setBlockOpen(null)}
          onCreate={async (block) => {
            const saved = await api.createBlock(block);
            setBlocks((list) => [...list, saved]);
            setBlockOpen(null);
          }}
          onRemove={async (id) => {
            await api.removeBlock(id);
            setBlocks((list) => list.filter((b) => b.id !== id));
          }}
        />
      )}

      <NewBookingDialog
        open={!!newOpen}
        initial={newOpen}
        date={date}
        bookings={busyBookings}
        allowPast={canBookPast(role)}
        onClose={() => setNewOpen(null)}
        onCreate={async (draft) => {
          const b = await api.createBooking(draft);
          setBookings((l) => [...l, b]);
          setSelectedId(b.id);
          setMobileOrderOpen(true);
          setNewOpen(null);
        }}
      />
    </div>
  );
}

type AdminSection = "schedule" | "clients" | "services" | "loyalty" | "washers" | "cash" | "dashboard" | "finance" | "notifications" | "app" | "cameras";

/** Owner sees everything the manager sees, plus his own screens (Уведомления — soon). */
const SECTION_ITEMS: Record<CrmRole, { label: string; icon: typeof CalendarDays; target?: AdminSection }[]> = {
  admin: [
    { label: "Расписание", icon: CalendarDays, target: "schedule" },
    { label: "Мойщики", icon: HandCoins, target: "washers" },
    { label: "Касса", icon: Banknote, target: "cash" },
    { label: "Клиенты", icon: User, target: "clients" },
    { label: "Лояльность", icon: Star, target: "loyalty" },
    { label: "Услуги", icon: Wrench, target: "services" },
  ],
  owner: [
    { label: "Дашборд", icon: LayoutDashboard, target: "dashboard" },
    { label: "Камеры", icon: Cctv, target: "cameras" },
    { label: "Расписание", icon: CalendarDays, target: "schedule" },
    { label: "Мойщики", icon: HandCoins, target: "washers" },
    { label: "Касса", icon: Banknote, target: "cash" },
    { label: "Клиенты", icon: User, target: "clients" },
    { label: "Лояльность", icon: Star, target: "loyalty" },
    { label: "Услуги", icon: Wrench, target: "services" },
    { label: "Финансы", icon: Wallet, target: "finance" },
    { label: "Уведомления", icon: Bell, target: "notifications" },
    { label: "Приложение", icon: Smartphone, target: "app" },
  ],
};

const ROLE_LABEL: Record<CrmRole, string> = { admin: "Администратор", owner: "Владелец" };

function Sidebar({
  section, onChange, role, onLogout,
}: {
  section: AdminSection;
  onChange: (section: AdminSection) => void;
  role: CrmRole;
  onLogout: () => void;
}) {
  return (
    <aside className="hidden w-56 shrink-0 flex-col overflow-y-auto border-r border-border bg-crm-surface px-3 py-5 md:flex">
      <div className="px-2">
        <img src={logo.url} alt="Aquarius" width={160} height={62} className="h-11 w-auto" />
        <p className="mt-3 text-muted-foreground">Управление мойкой</p>
      </div>
      <nav className="mt-6 space-y-1">
        {SECTION_ITEMS[role].map(({ label, icon: Icon, target }) => {
          const active = target === section;
          return (
            <button
              key={label}
              type="button"
              disabled={!target}
              title={target ? undefined : "Скоро"}
              onClick={() => target && onChange(target)}
              aria-current={active ? "page" : undefined}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left font-medium disabled:cursor-default disabled:text-muted-foreground ${active ? "bg-crm-soft text-crm" : "text-foreground"}`}
            >
              <Icon className="h-5 w-5" /> {label}
            </button>
          );
        })}
      </nav>
      <div className="mt-auto space-y-4">
        <span className="flex items-center gap-3 px-3"><CircleHelp className="h-5 w-5" /> Помощь</span>
        <div className="border-t border-border px-2 pt-4">
          <p className="px-1 text-xs text-muted-foreground">{ROLE_LABEL[role]}</p>
          <button type="button" onClick={onLogout} className="mt-2 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left font-medium">
            <LogOut className="h-5 w-5" /> Выйти
          </button>
        </div>
      </div>
    </aside>
  );
}

function Grid({
  date, bookings, occupiedBookings, blocks, onBlock, selectedId, onSelect, onAdd, allowPast = false,
}: {
  blocks: BoxBlock[];
  onBlock?: (box: 1 | 2) => void;
  date: string;
  bookings: Booking[];
  occupiedBookings: Booking[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onAdd: (box: 1 | 2, start: number) => void;
  allowPast?: boolean;
}) {
  const { today, nowMin } = useWashClock();
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = (14 * 60 - OPEN_MIN) * PX_PER_MIN - 12;
  }, []);
  const height = (CLOSE_MIN - OPEN_MIN) * PX_PER_MIN;
  const showNow = date === today;
  const nowTop = (nowMin - OPEN_MIN) * PX_PER_MIN;
  const pastHeight = date < today ? height : showNow ? nowTop : 0;

  return (
    <div className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border">
      <div className="grid grid-cols-[5rem_1fr_1fr] border-b border-border bg-crm-surface text-center text-base font-semibold">
        <span />
        <span className="border-l border-border py-2.5">Бокс 1</span>
        <span className="border-l border-border py-2.5">Бокс 2</span>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div className="relative grid grid-cols-[5rem_1fr_1fr] py-3" style={{ height: height + 24 }}>
          <div className="relative">
            {HOURS.flatMap((m) => [m, m + 30]).filter((m) => m <= CLOSE_MIN).map((m) => (
              <span key={m} className={`absolute right-3 -translate-y-1/2 whitespace-nowrap tabular-nums ${m % 60 ? "text-xs text-muted-foreground" : "text-base"} ${isPastSlot(date, m, today, nowMin) ? "opacity-50" : ""}`} style={{ top: (m - OPEN_MIN) * PX_PER_MIN }}>
                {fmtTime(m)}
              </span>
            ))}
          </div>
          {([1, 2] as const).map((box) => (
            <div
              key={box}
              className="relative border-l border-border"
              onDoubleClick={(e) => {
                const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
                const start = OPEN_MIN + Math.round(y / PX_PER_MIN / 15) * 15;
                if (allowPast || !isPastSlot(date, start, today, nowMin)) onAdd(box, start);
              }}
            >
              {HOURS.map((m) => (
                <div key={m} className="absolute inset-x-0 border-t border-border/60" style={{ top: (m - OPEN_MIN) * PX_PER_MIN }} />
              ))}
              {pastHeight > 0 && (
                <div className="pointer-events-none absolute inset-x-0 top-0 bg-muted/50" style={{ height: pastHeight }} />
              )}
              {freeIntervals(occupiedBookings, box, date, allowPast ? "" : today, nowMin).flatMap(({ start, end }) =>
                Array.from({ length: Math.floor((end - start) / SLOT_MIN) }, (_, i) => start + i * SLOT_MIN),
              ).map((m) => {
                const past = !allowPast && isPastSlot(date, m, today, nowMin);
                return (
                  <button
                    key={`f${m}`}
                    type="button"
                    disabled={past}
                    onClick={() => onAdd(box, m)}
                    aria-label={`${fmtTime(m)}–${fmtTime(m + SLOT_MIN)}, бокс ${box}: ${past ? "время прошло" : "свободно, записать"}`}
                    className={past
                      ? "absolute inset-x-2 flex cursor-default items-center rounded-lg border border-border bg-muted px-3 text-left text-muted-foreground"
                      : "group absolute inset-x-2 flex items-center justify-between rounded-lg border border-dashed border-crm-ok-foreground/60 bg-crm-ok/60 px-3 text-left text-crm-ok-foreground transition-colors hover:border-solid hover:bg-crm-ok"}
                    style={{ top: (m - OPEN_MIN) * PX_PER_MIN + 2, height: SLOT_MIN * PX_PER_MIN - 4 }}
                  >
                    <span>
                      <span className="block font-semibold">{fmtTime(m)} – {fmtTime(m + SLOT_MIN)}</span>
                      <span className="text-xs">{past ? "Время прошло" : "Свободно"}</span>
                    </span>
                    {!past && <span className="flex items-center gap-1 text-xs font-semibold opacity-60 group-hover:opacity-100"><Plus className="h-4 w-4" />Записать</span>}
                  </button>
                );
              })}
              {blocks.filter((b) => b.box === box).map((b) => {
                const label = `Бокс ${box} закрыт ${fmtTime(b.start)}–${fmtTime(b.end)}`;
                const style = {
                  top: (b.start - OPEN_MIN) * PX_PER_MIN + 2, height: (b.end - b.start) * PX_PER_MIN - 4,
                  backgroundImage: "repeating-linear-gradient(45deg, transparent 0 10px, color-mix(in oklab, var(--muted-foreground) 18%, transparent) 10px 20px)",
                };
                const body = <><Lock className="h-4 w-4 shrink-0" /><span className="font-semibold">Бокс закрыт</span><span className="tabular-nums">{fmtTime(b.start)} – {fmtTime(b.end)}</span></>;
                const cls = "absolute inset-x-2 flex items-start gap-2 overflow-hidden rounded-lg border border-muted-foreground/50 bg-muted px-3 py-2 text-left text-muted-foreground";
                return onBlock
                  ? <button key={b.id} type="button" onClick={() => onBlock(box)} onDoubleClick={(e) => e.stopPropagation()} aria-label={`${label}. Изменить блокировку`} className={cls} style={style}>{body}</button>
                  : <div key={b.id} role="img" aria-label={label} onDoubleClick={(e) => e.stopPropagation()} className={cls} style={style}>{body}</div>;
              })}
              {bookings.filter((b) => b.box === box).map((b) => (
                <BookingCard key={b.id} b={b} selected={b.id === selectedId} onClick={() => onSelect(b.id)} />
              ))}
            </div>
          ))}
          {showNow && (
            <div
              role="img"
              aria-label={`Текущее время ${fmtTime(nowMin)}`}
              className="pointer-events-none absolute inset-x-0 z-20 flex h-0 items-center"
              style={{ top: 12 + nowTop }}
            >
              <ArrowRight className="ml-1 h-5 w-5 -translate-y-1/2 text-muted-foreground" strokeWidth={2.5} />
              <span className="h-0.5 flex-1 -translate-y-1/2 bg-muted-foreground" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function BookingCard({ b, selected, onClick }: { b: Booking; selected: boolean; onClick: () => void }) {
  const { today, nowMin } = useWashClock();
  const state = bookingState(b, today, nowMin);
  const tone = TONE[state];
  const h = b.duration * PX_PER_MIN;
  const extras = b.services.length - 1;
  const { Icon } = tone;
  const needsWasher = b.wash === "done" && b.payment === "paid" && !b.washer;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`absolute inset-x-2 flex flex-col justify-start overflow-hidden rounded-lg border px-3 py-1 text-left leading-tight transition-colors ${needsWasher ? "border-2 border-crm-alert-foreground bg-crm-alert text-crm-alert-foreground" : tone.card} ${selected ? "z-[5] ring-2 ring-crm ring-offset-2 ring-offset-background" : ""}`}
      style={{ top: (b.start - OPEN_MIN) * PX_PER_MIN + 1, height: h - 2 }}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
        <span className="shrink-0 whitespace-nowrap font-semibold">{fmtTime(b.start)} – {fmtTime(b.start + b.duration)}</span>
        {h > 45 && (
          <span className={`flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold ${needsWasher ? "bg-crm-alert-foreground text-crm-foreground" : tone.badge}`}>
            {needsWasher ? <CircleAlert className="h-3 w-3" /> : <Icon className="h-3 w-3" />}{needsWasher ? "Нужен мойщик" : STATE_LABEL[state]}
          </span>
        )}
      </div>
      {needsWasher && h > 110 && (
        <p className="mt-1 flex items-center justify-center gap-1 rounded bg-crm-alert-foreground px-1.5 py-0.5 text-center text-xs font-bold uppercase text-crm-foreground">Укажите мойщика</p>
      )}
      <p className="truncate font-semibold">{b.car}</p>
      {h > 60 && <p className="truncate text-xs opacity-80">{b.packageName}{extras > 0 ? ` + ${extras} доп${extras > 1 && extras < 5 ? "а" : extras >= 5 ? "ов" : ""}` : ""}</p>}
      {h > 70 && (
        <div className="mt-1.5 flex w-full items-center gap-1.5">
          <span className="mr-auto font-bold">{rub(total(b))}</span>
          <span className={`rounded px-1.5 py-0.5 text-xs ${tone.chip}`}>{SOURCE_LABEL[b.source]}</span>
        </div>
      )}
    </button>
  );
}

/** Key that explains every color in the schedule. */
function Legend() {
  const items = [
    { t: "Позвонить", c: "border-crm-alert-foreground bg-crm-alert" },
    { t: "Не подтверждена", c: "border-crm-unconfirmed-foreground/70 bg-crm-unconfirmed" },
    { t: "Подтверждена", c: "border-crm/30 bg-crm-soft" },
    { t: "В работе", c: "border-crm bg-crm" },
    { t: "Готова · ждёт оплаты", c: "border-crm-money-foreground/60 bg-crm-money" },
    { t: "Завершена", c: "border-border bg-muted" },
    { t: "Свободно", c: "border-dashed border-crm-ok-foreground/60 bg-crm-ok/60" },
    { t: "Время прошло", c: "border-border bg-muted" },
    { t: "Сейчас", c: "border-muted-foreground bg-muted-foreground" },
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
      {items.map((i) => (
        <span key={i.t} className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className={`h-3.5 w-5 rounded border ${i.c}`} />{i.t}
        </span>
      ))}
    </div>
  );
}

function OrderPanel({ b, onClose, onCancel, onDelete, onUpdate, onEdit, onEditPhone, onEditCar, onParking, onDiscount, onPaymentSaved, mobile = false }: { b: Booking; onClose: () => void; onCancel: () => void; onDelete?: () => Promise<void>; onUpdate: (fn: (b: Booking) => Booking) => void; onEdit: () => void; onEditPhone: () => void; onEditCar: () => void; onParking: (enabled: boolean) => Promise<void>; onDiscount: (amount: number) => Promise<void>; onPaymentSaved: (saved: Booking) => void; mobile?: boolean }) {
  const { today, nowMin } = useWashClock();
  const [method, setMethod] = useState<PaymentMethod>(b.paymentMethod ?? "terminal");
  const [washer, setWasher] = useState<string | null>(b.washer ?? null);
  const [parkingBusy, setParkingBusy] = useState(false);
  const [discount, setDiscount] = useState(b.discount ? String(b.discount) : "");
  const [discountBusy, setDiscountBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const sum = total(b);
  const state = bookingState(b, today, nowMin);
  const StateIcon = TONE[state].Icon;
  const washLabel = b.wash === "done" ? "Готова" : b.wash === "in_progress" ? "В работе" : state === "call" ? "Позвонить" : b.confirmed ? "Подтверждена" : "Не подтверждена";
  const payLabel = b.payment === "paid" ? "Оплачено" : b.payment === "awaiting" ? "Ожидает оплаты" : "Не оплачено";
  const washTone =
    b.wash === "done" ? "bg-crm-ok text-crm-ok-foreground"
    : b.wash === "in_progress" ? "bg-crm text-crm-foreground"
    : state === "call" ? "bg-crm-alert-foreground text-crm-foreground"
    : b.confirmed ? "bg-crm-soft text-crm" : "bg-crm-unconfirmed text-crm-unconfirmed-foreground";
  const payTone =
    b.payment === "paid" ? "bg-crm-ok text-crm-ok-foreground"
    : b.payment === "awaiting" || b.wash === "done" ? "bg-crm-money text-crm-money-foreground"
    : "bg-muted text-muted-foreground";
  const methods: { id: PaymentMethod; icon: typeof CreditCard }[] = [
    { id: "terminal", icon: CreditCard },
    { id: "cash", icon: Banknote },
    { id: "app", icon: Smartphone },
  ];

  return (
    <aside className={mobile ? "fixed inset-0 z-40 flex flex-col bg-background md:hidden" : "hidden w-[380px] shrink-0 flex-col border-l border-border md:flex"}>
      <div className={mobile ? "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-b border-border px-4 py-4" : "flex items-center justify-between px-5 pt-5"}>
        {mobile && (
          <button type="button" aria-label="Назад к расписанию" onClick={onClose} className="p-1">
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}
        <h2 className={`text-lg font-semibold ${mobile ? "text-center" : ""}`}>Карточка заказа</h2>
        {mobile ? <span className="w-8" /> : (
          <button type="button" aria-label="Закрыть карточку" onClick={onClose} className="p-1"><X className="h-5 w-5" /></button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
        <div className="mt-3 flex items-center gap-2">
          <p className="min-w-0 break-words text-2xl font-bold">{b.car}</p>
          <button type="button" aria-label="Изменить автомобиль" onClick={onEditCar} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border hover:bg-muted"><Pencil className="h-4 w-4" /></button>
        </div>
        <p className="text-muted-foreground">{b.carType} · Бокс {b.box}</p>
        <div className="mt-1 flex items-center gap-2">
          <span className="font-medium">Класс автомобиля: {CLASS_LABEL[b.cls ?? classFromCarType(b.carType)]}</span>
          {b.payment !== "paid" && b.wash !== "cancelled" && <button type="button" aria-label="Изменить класс автомобиля" onClick={onEdit} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border hover:bg-muted"><Pencil className="h-4 w-4" /></button>}
        </div>
        <p className="mt-3 flex items-center gap-2 text-base"><Calendar className="h-5 w-5" /> {fmtDateShort(b.date)} · {fmtTime(b.start)}–{fmtTime(b.start + b.duration)}</p>
        <div className="mt-3 grid grid-cols-[72px_1fr] items-center gap-y-1.5">
          <span className="text-muted-foreground">Мойка:</span>
          <span><span className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium ${washTone}`}>{b.wash === "done" && <Check className="h-3 w-3" />}{washLabel}</span></span>
          <span className="text-muted-foreground">Оплата:</span>
          <span><span className={`rounded px-2 py-0.5 font-medium ${payTone}`}>{payLabel}</span></span>
        </div>
        {STATE_ACTION[state] && (
          <p className={`mt-3 flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium ${TONE[state].card}`}>{StateIcon && <StateIcon className="h-4 w-4" />}{STATE_ACTION[state]}</p>
        )}

        <div className="mt-4 space-y-2 border-t border-border pt-4">
          <div className="flex items-center gap-2">
            <p><span className="text-muted-foreground">Телефон:</span> {b.phone ? <a href={`tel:+7${b.phone}`} className="text-crm">{fmtPhone(b.phone)}</a> : <span className="text-muted-foreground">не указан</span>}</p>
            <button type="button" aria-label="Изменить телефон" onClick={onEditPhone} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border hover:bg-muted"><Pencil className="h-4 w-4" /></button>
          </div>
          <p><span className="text-muted-foreground">Источник:</span> {SOURCE_LABEL[b.source].toLowerCase()}</p>
        </div>

        <div className="mt-4 border-t border-border pt-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-base font-semibold">Услуги</p>
            {b.payment !== "paid" && b.wash !== "cancelled" && (
              <button type="button" onClick={onEdit} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-semibold hover:bg-muted"><Pencil className="h-4 w-4" />Редактировать</button>
            )}
          </div>
          <ul className="mt-2 space-y-1.5">
            {b.services.map((s, i) => (
              <li key={`${i}-${s.name}`} className="flex items-start justify-between gap-3"><span className="min-w-0 break-words">{s.name}</span><span className="shrink-0 whitespace-nowrap">{rub(s.price)}</span></li>
            ))}
          </ul>
          {(b.bonus ?? 0) > 0 && <p className="mt-2 flex items-center justify-between gap-3 text-crm"><span>Оплата бонусами</span><span>−{rub(b.bonus ?? 0)}</span></p>}
          {(b.parking ?? 0) > 0 && <p className="mt-2 flex items-center justify-between gap-3 text-crm"><span>Компенсация за паркинг</span><span>−100 ₽</span></p>}
          {b.wash === "done" && b.payment !== "paid" && (
            <button
              type="button"
              aria-pressed={(b.parking ?? 0) > 0}
              disabled={parkingBusy}
              onClick={() => {
                setParkingBusy(true);
                setActionError("");
                onParking(!b.parking).catch((e: Error) => setActionError(e.message)).finally(() => setParkingBusy(false));
              }}
              className={`mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 font-semibold disabled:opacity-50 ${b.parking ? "border-crm bg-crm-soft text-crm" : "border-border"}`}
            >
              {b.parking ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              {b.parking ? "Выключить компенсацию паркинга" : "Компенсация за паркинг · −100 ₽"}
            </button>
          )}
          {(b.discount ?? 0) > 0 && <p className="mt-2 flex items-center justify-between gap-3 text-crm"><span>Скидка</span><span>−{rub(b.discount ?? 0)}</span></p>}
          {b.wash === "done" && b.payment !== "paid" && (
            <form
              className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setDiscountBusy(true);
                setActionError("");
                onDiscount(Number(discount) || 0).catch((err: Error) => setActionError(err.message)).finally(() => setDiscountBusy(false));
              }}
            >
              <label className="block text-sm text-muted-foreground">
                Скидка, ₽
                <input aria-label="Скидка" inputMode="numeric" value={discount} placeholder="0" onChange={(e) => setDiscount(e.target.value.replace(/\D/g, "").slice(0, 7))}
                  className="mt-1 h-11 w-full rounded-lg border border-border bg-background px-3 text-base tabular-nums text-foreground outline-none focus:border-crm" />
              </label>
              <button type="submit" disabled={discountBusy || (Number(discount) || 0) === (b.discount ?? 0)} className="h-11 rounded-lg border border-border px-4 font-semibold disabled:opacity-50">Применить</button>
            </form>
          )}
          {actionError && <p role="alert" className="mt-2 text-sm text-destructive">{actionError}</p>}
          {onDelete && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <button type="button" className="mt-3 w-full rounded-lg border border-destructive py-2.5 font-semibold text-destructive">Удалить запись</button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Удалить запись?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Вы уверены? Запись {fmtTime(b.start)} · {b.car} на {rub(sum)} будет удалена навсегда вместе с оплатой — она пропадёт из расписания, финансов и расчётов мойщиков. Отменить это нельзя.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Нет, оставить</AlertDialogCancel>
                  <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    onClick={() => { setActionError(""); onDelete().catch((e: Error) => setActionError(`Не удалилось: ${e.message}`)); }}>Да, удалить</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
          <p className="mt-3 flex items-center gap-2"><Clock className="h-4 w-4" /> {b.plannedDuration ?? b.duration} минут по плану</p>
          {b.washMinutes != null && <p className="mt-1 flex items-center gap-2 font-semibold"><Check className="h-4 w-4" /> Мойка длилась {b.washMinutes} мин</p>}
        </div>

        <div className="mt-4 border-t border-border pt-4">
          <div className="flex items-baseline justify-between">
            <span className="text-lg font-semibold">К оплате</span>
            <span className="text-2xl font-bold">{rub(sum)}</span>
          </div>
        </div>

        <div className="mt-4 border-t border-border pt-4">
          {b.wash === "scheduled" && !b.confirmed && (
            <>
              {needsCall(b, today, nowMin) && (
                <p className="mb-3 flex items-center gap-2 rounded-lg border-2 border-crm-alert-foreground bg-crm-alert p-3 font-medium text-crm-alert-foreground"><Phone className="h-4 w-4" /> Позвоните клиенту: до начала меньше 15 минут</p>
              )}
              <button type="button" onClick={() => onUpdate((x) => confirmBooking(x, today, nowMin))} className="w-full rounded-lg bg-crm py-3 text-base font-semibold text-crm-foreground">Клиент подтвердил</button>
              <p className="mt-2 text-center text-xs text-muted-foreground">Мойка начнётся автоматически во время записи.</p>
            </>
          )}
          {b.wash === "scheduled" && b.confirmed && (
            <p className="rounded-lg bg-crm-soft p-3 text-center font-medium text-crm">Запись подтверждена. Мойка начнётся автоматически в {fmtTime(b.start)}.</p>
          )}
          {b.wash === "scheduled" && b.confirmed && (
            <button type="button" onClick={() => onUpdate(startWash)} className="mt-3 w-full rounded-lg bg-crm py-3 text-base font-semibold text-crm-foreground">Начать мойку</button>
          )}
          {b.wash === "scheduled" && (
            <button type="button" onClick={onCancel} className="mt-3 w-full rounded-lg border border-destructive py-2.5 font-semibold text-destructive">Отменить бронь</button>
          )}
          {b.wash === "in_progress" && (b.source === "app" ? (
              <>
                <button type="button" onClick={() => onUpdate(readyAndInvoice)} className="w-full rounded-lg bg-crm py-3 text-base font-semibold text-crm-foreground">Машина готова</button>
                <p className="mt-2 text-center text-xs text-muted-foreground">Клиент получит уведомление и счёт в приложении.</p>
              </>
            ) : (
              <button type="button" onClick={() => onUpdate(finishWash)} className="w-full rounded-lg bg-crm py-3 text-base font-semibold text-crm-foreground">Завершить мойку</button>
            )
          )}
          {b.wash === "done" && b.payment === "paid" && (
            <div className="rounded-lg bg-crm-ok p-4 text-crm-ok-foreground">
              <p className="flex items-center gap-2 font-semibold"><Check className="h-4 w-4" /> Оплачено</p>
              <p className="mt-1">{METHOD_LABEL[b.paymentMethod!]} · {rub(sum)}{b.washer ? ` · ${b.washer}` : ""}</p>
            </div>
          )}
          <PaymentCorrection booking={b} onSaved={onPaymentSaved} />
          {b.wash === "done" && b.payment === "paid" && !b.washer && (
            <div className="mt-3 rounded-lg border-2 border-crm-alert-foreground bg-crm-alert p-3 text-crm-alert-foreground">
              <p className="flex items-center gap-2 text-base font-bold uppercase"><CircleAlert className="h-5 w-5 shrink-0" /> Нужно указать мойщика</p>
              <p className="mt-1 text-sm">Запись не закрыта: выберите мойщика и сохраните.</p>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {WASHERS.map((w) => (
                  <button key={w} type="button" onClick={() => setWasher(w)} aria-pressed={washer === w}
                    className={`relative rounded-lg border bg-background px-1 py-2.5 text-sm font-medium text-foreground ${washer === w ? "border-2 border-crm-alert-foreground text-crm-alert-foreground" : "border-border"}`}>
                    {washer === w && <Check className="absolute right-1 top-1 h-4 w-4 rounded-full bg-crm-alert-foreground p-0.5 text-crm-foreground" />}
                    {w}
                  </button>
                ))}
              </div>
              <button type="button" disabled={!washer} onClick={() => washer && onUpdate((x) => ({ ...x, washer }))} className="mt-3 w-full rounded-lg bg-crm-alert-foreground py-3 text-base font-semibold text-crm-foreground disabled:opacity-50">Сохранить мойщика</button>
            </div>
          )}
          {b.wash === "done" && b.payment !== "paid" && (
            <>
              <p className="text-base font-semibold">Способ оплаты</p>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {methods.map(({ id, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setMethod(id)}
                    className={`relative flex flex-col items-center gap-2 rounded-lg border px-1 py-3 ${method === id ? "border-2 border-crm bg-crm-soft" : "border-border"}`}
                  >
                    {method === id && <Check className="absolute right-1.5 top-1.5 h-4 w-4 rounded-full bg-crm p-0.5 text-crm-foreground" />}
                    <Icon className="h-6 w-6" />
                    <span className="text-xs">{METHOD_LABEL[id]}</span>
                  </button>
                ))}
              </div>
              <p className="mt-4 text-base font-semibold">Мойщик</p>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {WASHERS.map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setWasher(w)}
                    aria-pressed={washer === w}
                    className={`relative rounded-lg border px-1 py-2.5 text-sm font-medium ${washer === w ? "border-2 border-crm bg-crm-soft text-crm" : "border-border"}`}
                  >
                    {washer === w && <Check className="absolute right-1 top-1 h-4 w-4 rounded-full bg-crm p-0.5 text-crm-foreground" />}
                    {w}
                  </button>
                ))}
              </div>
              {method === "terminal" && (
                <>
                  <button type="button" disabled={!washer} onClick={() => onUpdate((x) => applyPayment(x, "terminal", washer ?? undefined))} className="mt-3 w-full rounded-lg bg-crm py-3 text-base font-semibold text-crm-foreground disabled:opacity-50">Подтвердить оплату</button>
                  <p className="mt-2 text-center text-xs text-muted-foreground">Нажмите после успешной оплаты на терминале.</p>
                </>
              )}
              {method === "cash" && (
                <button type="button" disabled={!washer} onClick={() => onUpdate((x) => applyPayment(x, "cash", washer ?? undefined))} className="mt-3 w-full rounded-lg bg-crm py-3 text-base font-semibold text-crm-foreground disabled:opacity-50">Подтвердить получение наличных</button>
              )}
              {method === "app" && (b.payment === "awaiting" ? (
                <>
                  <p className="mt-3 rounded-lg bg-crm-money p-3 text-center font-medium text-crm-money-foreground">Ожидает оплаты в приложении</p>
                  <button type="button" disabled={!washer} onClick={() => onUpdate((x) => receivePayment(x, washer ?? undefined))} className="mt-3 w-full rounded-lg bg-crm py-3 text-base font-semibold text-crm-foreground disabled:opacity-50">Оплата поступила</button>
                </>
              ) : (
                <button type="button" onClick={() => onUpdate((x) => applyPayment(x, "app", washer ?? undefined))} className="mt-3 w-full rounded-lg bg-crm py-3 text-base font-semibold text-crm-foreground">Выставить счёт</button>
              ))}
            </>
          )}
        </div>
      </div>
    </aside>
  );
}

function NewBookingDialog({
  open, initial, date, bookings, onClose, onCreate, allowPast = false,
}: {
  allowPast?: boolean;
  open: boolean;
  initial: NewBookingInitial | null;
  date: string;
  bookings: Booking[];
  onClose: () => void;
  onCreate: (b: NewBooking) => Promise<void>;
}) {
  const { today, nowMin } = useWashClock();
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState("");
  const [noPhone, setNoPhone] = useState(false);
  const [car, setCar] = useState("");
  const [carPick, setCarPick] = useState<{ cls: 1 | 2 | 3 | 4; body: string } | null>(null);
  const [carPickerOpen, setCarPickerOpen] = useState(false);
  const [clientHints, setClientHints] = useState<ClientHint[]>([]);
  const [phoneFocus, setPhoneFocus] = useState(false);
  const [catalog, setCatalog] = useState<CatalogService[] | null>(null);
  const [pkgName, setPkgName] = useState("Комфорт");
  const [extras, setExtras] = useState<string[]>([]);
  const [customName, setCustomName] = useState("");
  const [customPrice, setCustomPrice] = useState("");
  const [customMinutes, setCustomMinutes] = useState("");
  const [slot, setSlot] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setSlot(null);
      setPhone(initial?.phone ?? ""); setNoPhone(false); setCar(initial?.car ?? ""); setPkgName("Комфорт"); setExtras([]);
      setCustomName(""); setCustomPrice(""); setCustomMinutes(""); setError(""); setCarPickerOpen(false);
      setCarPick(initial?.car && initial.cls ? { cls: initial.cls, body: initial.carType ?? "" } : null);
    }
  }, [open, initial]);
  useEffect(() => { if (open && !catalog) api.prices().then(setCatalog, () => {}); }, [open, catalog]);
  useEffect(() => {
    if (!open || noPhone || phone.length < 3) { setClientHints([]); return; }
    let alive = true;
    const t = setTimeout(() => api.searchClients(phone).then((r) => alive && setClientHints(r), () => alive && setClientHints([])), 250);
    return () => { alive = false; clearTimeout(t); };
  }, [phone, open, noPhone]);
  const clientCars = clientHints.find((h) => h.phone === phone)?.cars ?? [];
  const phoneHints = phoneFocus && phone.length < 10 ? clientHints : [];
  const pickClientCar = (c: ClientCar) => {
    setError(""); setCar(c.car);
    setCarPick(c.cls ? { cls: c.cls, body: c.carType } : null);
  };
  const cls = carPick?.cls ?? 1;

  const isCustom = pkgName === CUSTOM_PACKAGE_NAME;
  const pkg = PACKAGES.find((p) => p.name === pkgName);
  const chosenExtras = EXTRAS.filter((e) => extras.includes(e.name));
  const customPriceValue = Number(customPrice);
  const custom = customServiceDetails(customName, customPriceValue, Number(customMinutes));
  const services = isCustom ? custom.services : pkg
    ? [{ name: `Комплекс «${pkg.name}»`, price: classPrice(catalog, pkg.name, cls, pkg.price) },
      ...chosenExtras.map(({ name, price }) => ({ name, price: classPrice(catalog, name, cls, price) }))]
    : [];
  const duration = isCustom ? custom.duration : pkg ? catalogDuration(catalog, pkg.name, chosenExtras.map((e) => e.name), cls) : 0;
  const slots = duration > 0 ? smartSlots(bookings, date, duration, today, nowMin, MIN_WASH_MIN, 15, allowPast) : [];
  const picked = slots.find((s) => s.start === slot);

  const submit = () => {
    if (!car.trim() || !carPick) return setError("Выберите автомобиль из списка.");
    if (!noPhone && phone.length !== 10) return setError("Введите номер телефона полностью: +7 (___) ___-__-__.");
    if (isCustom && !customName.trim()) return setError("Укажите название услуги.");
    if (isCustom && (!Number.isInteger(customPriceValue) || customPriceValue <= 0)) return setError("Укажите цену услуги в рублях.");
    if (isCustom && (!Number.isInteger(duration) || duration <= 0)) return setError("Укажите длительность услуги в минутах.");
    if (!picked) return setError("Выберите свободное время.");
    setBusy(true);
    setError("");
    onCreate({
      date, box: picked.box, start: picked.start, duration, car: car.trim(), carType: carPick.body, cls: carPick.cls,
      phone: noPhone ? "" : phone, noPhone, packageName: isCustom ? custom.packageName : pkg?.name ?? "", services,
    }).catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
  };

  const field = "min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-base outline-none focus:border-crm sm:min-h-0 sm:rounded-lg sm:px-3 sm:py-2 sm:text-sm";
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="left-0 top-0 h-[100dvh] max-w-none translate-x-0 translate-y-0 gap-5 overflow-y-auto rounded-none p-5 pt-6 sm:left-[50%] sm:top-[50%] sm:h-auto sm:max-h-[90vh] sm:max-w-md sm:translate-x-[-50%] sm:translate-y-[-50%] sm:gap-4 sm:rounded-lg sm:p-6"
        closeClassName="right-3 top-3 flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-background sm:right-4 sm:top-4 sm:h-8 sm:w-8 sm:border-0 [&_svg]:h-6 [&_svg]:w-6 sm:[&_svg]:h-4 sm:[&_svg]:w-4"
      >
        <DialogHeader className="pr-12 text-left sm:pr-0"><DialogTitle className="text-xl leading-tight sm:text-lg">Новая запись · {fmtDateShort(date)}</DialogTitle></DialogHeader>
        <div className="space-y-4 pb-4 text-base sm:space-y-3 sm:pb-0 sm:text-sm">
          <input aria-label="Телефон клиента" type="tel" inputMode="tel" disabled={noPhone} className={`${field} disabled:opacity-50`} placeholder="+7 (___) ___-__-__" value={noPhone ? "" : fmtPhone(phone)}
            onChange={(e) => {
              const raw = e.target.value;
              // deleting a formatting char (")", " ", "-") should remove the previous digit
              const d = raw.length < fmtPhone(phone).length && phoneDigits(raw) === phone ? phone.slice(0, -1) : phoneDigits(raw);
              setPhone(d);
            }} onFocus={() => setPhoneFocus(true)} onBlur={() => setTimeout(() => setPhoneFocus(false), 150)} />
          <button type="button" aria-pressed={noPhone} onClick={() => { setNoPhone((value) => !value); setPhoneFocus(false); setClientHints([]); setError(""); }} className={`min-h-11 w-full rounded-lg border px-3 py-2 text-left font-semibold ${noPhone ? "border-crm bg-crm-soft text-crm" : "border-border"}`}>Клиент без телефона{noPhone && <Check aria-hidden="true" className="ml-2 inline size-4" />}</button>
          {phoneHints.length > 0 && (
            <ul className="-mt-2 max-h-64 overflow-y-auto rounded-xl border border-border bg-background shadow-lg sm:-mt-1 sm:rounded-lg">
              {phoneHints.map((h) => (
                <li key={h.phone}><button type="button" onClick={() => { setPhone(h.phone); setPhoneFocus(false); if (h.cars.length === 1) pickClientCar(h.cars[0]!); }}
                  className="min-h-12 w-full px-4 py-3 text-left hover:bg-muted sm:min-h-0 sm:px-3 sm:py-2">
                  {fmtPhone(h.phone)}
                  {h.cars.length > 0 && <span className="block text-muted-foreground">{h.cars.map((c) => c.car).join(", ")}</span>}
                </button></li>
              ))}
            </ul>
          )}
          {clientCars.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {clientCars.map((c) => (
                <button key={c.car} type="button" onClick={() => pickClientCar(c)}
                  className={`min-h-11 rounded-xl border px-3 py-2 sm:min-h-0 sm:rounded-lg sm:py-1 ${car === c.car ? "border-crm bg-crm-soft" : "border-border hover:bg-muted"}`}>{c.car}</button>
              ))}
            </div>
          )}
          <div>
            <button type="button" aria-label="Выбрать марку и модель" onClick={() => setCarPickerOpen(true)} className={`${field} flex items-center justify-between gap-3 text-left`}>
              <span className="min-w-0 break-words">{car || "Выбрать марку и модель"}</span><ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
            </button>
            {carPick && <p className="mt-1 text-muted-foreground">{carPick.body} · {CLASS_LABEL[carPick.cls]} класс</p>}
          </div>
          <select aria-label="Комплекс мойки" className={field} value={pkgName} onChange={(e) => { setPkgName(e.target.value); setSlot(null); }}>
            {PACKAGES.map((p) => <option key={p.name} value={p.name}>{p.name} · {rub(classPrice(catalog, p.name, cls, p.price))}</option>)}
            <option value={CUSTOM_PACKAGE_NAME}>{CUSTOM_PACKAGE_NAME}</option>
          </select>
          {isCustom ? (
            <div className="space-y-3">
              <textarea
                aria-label="Название услуги"
                className="min-h-28 w-full resize-y rounded-xl border border-border bg-background px-4 py-3 text-base outline-none focus:border-crm sm:min-h-24 sm:rounded-lg sm:px-3 sm:py-2 sm:text-sm"
                placeholder="Название услуги"
                rows={3}
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
              />
              <input
                aria-label="Цена услуги"
                type="text"
                inputMode="numeric"
                className={field}
                placeholder="Цена, ₽"
                value={customPrice}
                onChange={(e) => setCustomPrice(e.target.value.replace(/\D/g, "").slice(0, 7))}
              />
              <input
                aria-label="Время услуги в минутах"
                type="text"
                inputMode="numeric"
                className={field}
                placeholder="Время, минут"
                value={customMinutes}
                onChange={(e) => { setCustomMinutes(e.target.value.replace(/\D/g, "").slice(0, 4)); setSlot(null); }}
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
              {EXTRAS.map((e) => {
                const on = extras.includes(e.name);
                return (
                  <button key={e.name} type="button" onClick={() => { setSlot(null); setExtras((l) => on ? l.filter((x) => x !== e.name) : [...l, e.name]); }}
                    className={`min-h-12 rounded-xl border px-4 py-3 text-left text-sm sm:min-h-0 sm:rounded-full sm:px-3 sm:py-1 sm:text-xs ${on ? "border-crm bg-crm-soft text-crm" : "border-border"}`}>
                    {e.name} · {rub(classPrice(catalog, e.name, cls, e.price))}{e.minutes ? ` +${e.minutes} мин` : ""}
                  </button>
                );
              })}
            </div>
          )}
          <div>
            <p className="mb-2 font-medium">Свободное время{duration > 0 ? ` · ${duration} минут` : ""}</p>
            {slots.length === 0 ? (
              <p className="text-muted-foreground">{isCustom && duration <= 0 ? "Укажите длительность, чтобы увидеть свободное время." : "На этот день свободных слотов нет."}</p>
            ) : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {slots.map((s) => (
                  <button key={s.start} type="button" onClick={() => setSlot(s.start)}
                    className={`min-h-12 rounded-xl border px-2 py-3 text-base font-medium sm:min-h-0 sm:rounded-lg sm:py-2 sm:text-sm sm:font-normal ${slot === s.start ? "border-crm bg-crm text-crm-foreground" : "border-border"}`}>
                    {fmtTime(s.start)}
                  </button>
                ))}
              </div>
            )}
            {picked && <p className="mt-2 text-muted-foreground">Бокс {picked.box} назначен автоматически</p>}
          </div>
          <p className="text-muted-foreground">Итого: <b className="text-foreground">{rub(services.reduce((s, x) => s + x.price, 0))}</b></p>
          {error && <p className="text-destructive">{error}</p>}
          <button type="button" disabled={busy} onClick={submit} className="disabled:opacity-60 min-h-14 w-full rounded-xl bg-crm px-4 py-4 text-base font-semibold text-crm-foreground sm:min-h-0 sm:rounded-lg sm:py-2.5 sm:text-sm">Создать запись</button>
        </div>
        {carPickerOpen && <CarPickerDialog onClose={() => setCarPickerOpen(false)} onSelect={(name, info) => { setCar(name); setCarPick(info); setSlot(null); setError(""); }} />}
      </DialogContent>
    </Dialog>
  );
}

