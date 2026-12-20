import { useCallback, useEffect, useMemo, useState } from "react";
import { Banknote, ChevronLeft, ChevronRight, CreditCard, Smartphone, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { AdminNotificationIndicator } from "@/components/crm/AdminNotificationIndicator";
import { api } from "@/lib/crm/api";
import { cashPeriod, shiftCashDate, type CashState, type CashTake, type CashView } from "@/lib/crm/cash";
import { WASHERS, byMethod, type FinOp } from "@/lib/crm/finance";
import { fmtDateShort, rub } from "@/lib/crm/logic";
import type { Booking, CrmRole } from "@/lib/crm/types";

const money = (n: number) => rub(Math.round(n));
const when = (iso: string) => new Date(iso).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const takeTitle = (o: FinOp) => o.kind === "payout" ? `Зарплата: ${o.washer ?? "мойщик"}` : o.article === "admin_salary" ? "Зарплата: администратор" : `Расход: ${o.name}`;
const dialogBox = "left-0 top-0 h-[100dvh] max-w-none translate-x-0 translate-y-0 content-start gap-4 overflow-y-auto rounded-none p-5 pt-6 sm:left-[50%] sm:top-[50%] sm:h-auto sm:max-h-[90vh] sm:max-w-md sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-lg sm:p-6";
const field = "mt-1 h-12 w-full rounded-lg border border-border bg-background px-3 text-base text-foreground outline-none focus:border-crm";

interface Props {
  bookings: Booking[];
  today: string;
  role: CrmRole;
  /** Cash taken is also an expense or a washer payout, so the finance data must be re-read. */
  onChanged: () => void;
}

/** Payments by method for a day, week or month, and the cash drawer: what is in it, who took what. */
export function AdminCash({ bookings, today, role, onChanged }: Props) {
  const [view, setView] = useState<CashView>("day");
  const [date, setDate] = useState(today);
  const [state, setState] = useState<CashState | null>(null);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<"take" | "count" | null>(null);
  const [removing, setRemoving] = useState<FinOp | null>(null);

  const load = useCallback(() => api.cash().then((s) => { setState(s); setError(""); }, (e: Error) => setError(e.message)), []);
  useEffect(() => {
    void load();
    const id = window.setInterval(load, 20_000);
    return () => window.clearInterval(id);
  }, [load]);

  const period = cashPeriod(view, date);
  const methods = useMemo(() => byMethod(bookings, period), [bookings, period.from, period.to]);
  const sum = methods.cash + methods.terminal + methods.app;
  const periodLabel = view === "day" ? fmtDateShort(date)
    : view === "week" ? `${fmtDateShort(period.from)} – ${fmtDateShort(period.to)}`
    : new Date(`${date.slice(0, 7)}-15T12:00:00`).toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
  const done = (next: CashState) => { setState(next); setDialog(null); onChanged(); };

  const moves = useMemo(() => state ? [
    ...state.takes.map((o) => ({ id: o.id, at: o.at ?? "", title: takeTitle(o), note: o.kind === "expense" && o.article !== "admin_salary" ? "" : o.comment ?? "", by: o.by ?? "", amount: -o.amount, op: o as FinOp | null })),
    ...state.counts.map((k) => ({ id: k.id, at: k.at, title: "Владелец указал остаток кассы", note: "", by: k.by, amount: k.amount, op: null as FinOp | null })),
  ].sort((a, b) => b.at.localeCompare(a.at)) : [], [state]);

  return (
    <main className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-crm-surface px-4 py-4 pb-24 md:bg-background md:px-6 md:pb-6 md:pt-5">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Касса</h1>
        <div className="hidden md:block"><AdminNotificationIndicator /></div>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">Оплаты по способам и наличные в кассе</p>
      {error && <p role="alert" className="mt-3 rounded-lg border border-destructive px-3 py-2 text-destructive">{error}</p>}

      <section aria-label="Наличные в кассе" className="mt-4 rounded-xl border border-border bg-background p-4">
        <p className="text-sm text-muted-foreground">Наличные в кассе сейчас</p>
        <p className="mt-1 text-3xl font-bold tabular-nums">{state ? money(state.balance) : "…"}</p>
        {state && (
          <p className="mt-1 text-sm text-muted-foreground">
            {state.count ? `Остаток ${money(state.count.amount)} указан ${when(state.count.at)}` : "Остаток ещё не указывали — считаем с нуля"}
            {" · "}поступило {money(state.received)} · взято {money(state.taken)}
          </p>
        )}
        <div className="mt-4 grid gap-2 sm:flex">
          <button type="button" disabled={!state} onClick={() => setDialog("take")} className="min-h-12 rounded-lg bg-crm px-5 font-semibold text-crm-foreground disabled:opacity-50">Взять наличные</button>
          {role === "owner" && (
            <button type="button" disabled={!state} onClick={() => setDialog("count")} className="min-h-12 rounded-lg border border-border px-5 font-semibold disabled:opacity-50">Указать остаток кассы</button>
          )}
        </div>
      </section>

      <section aria-label="Оплаты за период" className="mt-3 rounded-xl border border-border bg-background p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex w-full rounded-lg bg-muted p-0.5 sm:w-auto">
            {([["day", "День"], ["week", "Неделя"], ["month", "Месяц"]] as const).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}
                className={`min-h-11 flex-1 rounded-md px-4 font-medium sm:flex-none ${view === id ? "bg-crm text-crm-foreground" : "text-muted-foreground"}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <button type="button" aria-label="Назад" onClick={() => setDate(shiftCashDate(view, date, -1))} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border"><ChevronLeft className="h-5 w-5" /></button>
            <span className="min-w-0 flex-1 text-center text-base font-semibold sm:min-w-56">{periodLabel}</span>
            <button type="button" aria-label="Вперёд" disabled={period.to >= today} onClick={() => setDate(shiftCashDate(view, date, 1))} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border disabled:opacity-40"><ChevronRight className="h-5 w-5" /></button>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile label="Наличные" value={money(methods.cash)} Icon={Banknote} />
          <Tile label="Безналичные" value={money(methods.terminal)} Icon={CreditCard} />
          <Tile label="Приложение" value={money(methods.app)} Icon={Smartphone} />
          <Tile label="Всего оплачено" value={money(sum)} />
        </div>
      </section>

      <section aria-label="Движение наличных" className="mt-3 rounded-xl border border-border bg-background p-4">
        <h2 className="font-semibold">Движение наличных</h2>
        {moves.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Из кассы пока ничего не брали.</p> : (
          <ul className="mt-1">
            {moves.map((m) => (
              <li key={m.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-border py-3 last:border-0">
                <span className="min-w-0">
                  <span className="block break-words font-medium">{m.title}</span>
                  <span className="block break-words text-xs text-muted-foreground">{m.at ? when(m.at) : ""}{m.by ? ` · ${m.by}` : ""}{m.note ? ` · ${m.note}` : ""}</span>
                </span>
                <span className="flex items-center gap-1">
                  <span className="whitespace-nowrap font-semibold tabular-nums">{m.op ? `−${money(-m.amount)}` : money(m.amount)}</span>
                  {role === "owner" && m.op && (
                    <button type="button" aria-label={`Удалить: ${m.title}`} onClick={() => setRemoving(m.op)} className="flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"><Trash2 className="h-4 w-4" /></button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {dialog === "take" && state && <TakeDialog balance={state.balance} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === "count" && state && <CountDialog balance={state.balance} onClose={() => setDialog(null)} onDone={done} />}
      <AlertDialog open={!!removing} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить запись?</AlertDialogTitle>
            <AlertDialogDescription>
              {removing ? `${takeTitle(removing)}, ${money(removing.amount)}. Сумма вернётся в кассу и пропадёт из расходов и выплат.` : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Нет, оставить</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => { if (removing) api.removeOp(removing.id).then(() => { void load(); onChanged(); }, (e: Error) => setError(`Не удалилось: ${e.message}`)); setRemoving(null); }}>
              Да, удалить
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}

function Tile({ label, value, Icon }: { label: string; value: string; Icon?: typeof Banknote }) {
  return (
    <div className="rounded-xl border border-border p-4">
      <p className="flex items-center gap-2 text-sm text-muted-foreground">{Icon && <Icon className="h-4 w-4" />}{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums md:text-2xl">{value}</p>
    </div>
  );
}

const digits = (v: string) => v.replace(/\D/g, "").slice(0, 8);

function TakeDialog({ balance, onClose, onDone }: { balance: number; onClose: () => void; onDone: (s: CashState) => void }) {
  const [kind, setKind] = useState<"expense" | "salary">("expense");
  const [who, setWho] = useState<string>(WASHERS[0]);
  const [amount, setAmount] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const value = Number(amount);
  const ok = value > 0 && value <= balance && (kind === "salary" || !!comment.trim());
  const save = () => {
    const note = comment.trim();
    const take: CashTake = kind === "expense" ? { kind, amount: value, comment: note }
      : who === "admin" ? { kind: "admin", amount: value, ...(note ? { comment: note } : {}) }
      : { kind: "payout", amount: value, washer: who, ...(note ? { comment: note } : {}) };
    setBusy(true); setError("");
    api.takeCash(take).then(onDone, (e: Error) => { setError(e.message); setBusy(false); });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={dialogBox}>
        <DialogHeader className="pr-12 text-left sm:pr-0">
          <DialogTitle>Взять наличные</DialogTitle>
          <DialogDescription>В кассе сейчас {money(balance)}.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); if (ok && !busy) save(); }} className="grid gap-3">
          <div className="grid grid-cols-2 rounded-lg bg-muted p-1">
            {([["expense", "Расходы"], ["salary", "Зарплата"]] as const).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={kind === id} onClick={() => setKind(id)}
                className={`min-h-11 rounded-md px-3 py-2 font-semibold ${kind === id ? "bg-crm text-crm-foreground" : "text-muted-foreground"}`}>{label}</button>
            ))}
          </div>
          {kind === "salary" && (
            <label className="block text-sm text-muted-foreground">
              Кому
              <select aria-label="Кому зарплата" value={who} onChange={(e) => setWho(e.target.value)} className={field}>
                {WASHERS.map((w) => <option key={w} value={w}>{w}</option>)}
                <option value="admin">Администратор</option>
              </select>
            </label>
          )}
          <label className="block text-sm text-muted-foreground">
            Сумма, ₽
            <input aria-label="Сумма" inputMode="numeric" value={amount} onChange={(e) => setAmount(digits(e.target.value))} className={`${field} tabular-nums`} />
          </label>
          <label className="block text-sm text-muted-foreground">
            {kind === "expense" ? "На что взяли" : "Комментарий (необязательно)"}
            <input aria-label="Комментарий" value={comment} maxLength={300} onChange={(e) => setComment(e.target.value)} placeholder={kind === "expense" ? "Например, химия" : ""} className={field} />
          </label>
          {value > balance && <p className="text-sm text-destructive">В кассе меньше, чем вы хотите взять.</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <button type="submit" disabled={!ok || busy} className="min-h-12 w-full rounded-lg bg-crm font-semibold text-crm-foreground disabled:opacity-50">Взять {value > 0 ? money(value) : ""}</button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CountDialog({ balance, onClose, onDone }: { balance: number; onClose: () => void; onDone: (s: CashState) => void }) {
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = () => {
    setBusy(true); setError("");
    api.countCash(Number(amount)).then(onDone, (e: Error) => { setError(e.message); setBusy(false); });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={dialogBox}>
        <DialogHeader className="pr-12 text-left sm:pr-0">
          <DialogTitle>Указать остаток кассы</DialogTitle>
          <DialogDescription>Сколько наличных в кассе на самом деле. По расчёту сейчас {money(balance)}; дальше касса считается от вашей суммы.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); if (amount && !busy) save(); }} className="grid gap-3">
          <label className="block text-sm text-muted-foreground">
            Наличных в кассе, ₽
            <input aria-label="Наличных в кассе" inputMode="numeric" value={amount} onChange={(e) => setAmount(digits(e.target.value))} className={`${field} tabular-nums`} />
          </label>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <button type="submit" disabled={!amount || busy} className="min-h-12 w-full rounded-lg bg-crm font-semibold text-crm-foreground disabled:opacity-50">Сохранить остаток</button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
