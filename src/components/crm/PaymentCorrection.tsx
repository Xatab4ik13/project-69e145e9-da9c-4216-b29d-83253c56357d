import { useState } from "react";
import { Banknote, CreditCard, Pencil } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/lib/crm/api";
import { correctablePayment, rub, total } from "@/lib/crm/logic";
import { METHOD_LABEL, type Booking, type InPersonPayment } from "@/lib/crm/types";

const methods = [
  { id: "cash", Icon: Banknote },
  { id: "terminal", Icon: CreditCard },
] as const;

export function PaymentCorrection({
  booking,
  onSaved,
}: {
  booking: Booking;
  onSaved: (saved: Booking) => void;
}) {
  // Preserve what the operator saw when opening the dialog, even across schedule polls.
  const [previous, setPrevious] = useState<InPersonPayment | null>(null);
  const [method, setMethod] = useState<InPersonPayment["paymentMethod"]>("cash");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const current = correctablePayment(booking);
  if (!current) return null;

  const discount = Number(amount);
  const limit = Math.min(1_000_000, total({ ...booking, discount: 0 }));
  const invalid = !/^\d*$/.test(amount) || discount > limit;
  const changed = previous && (method !== previous.paymentMethod || discount !== previous.discount);
  const stale =
    previous &&
    (current.paymentMethod !== previous.paymentMethod || current.discount !== previous.discount);

  async function save() {
    if (!previous || stale || !changed || invalid || busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await api.correctPayment(booking.id, previous, {
        paymentMethod: method,
        discount,
      });
      onSaved(saved);
      setPrevious(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить оплату");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-2 font-semibold hover:bg-muted"
        onClick={() => {
          setPrevious(current);
          setMethod(current.paymentMethod);
          setAmount(current.discount ? String(current.discount) : "");
          setError("");
        }}
      >
        <Pencil className="size-4" />
        Исправить оплату
      </button>
      {previous && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setPrevious(null);
          }}
        >
          <DialogContent className="max-h-[92dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl p-5 sm:rounded-xl sm:p-6">
            <DialogHeader className="pr-6 text-left">
              <DialogTitle>Исправить оплату</DialogTitle>
              <DialogDescription>
                {booking.car} · {booking.packageName}
              </DialogDescription>
            </DialogHeader>
            <form
              className="grid min-w-0 gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <fieldset disabled={busy} className="min-w-0">
                <legend className="mb-2 text-sm font-semibold">Способ оплаты</legend>
                <div className="grid grid-cols-2 gap-2">
                  {methods.map(({ id, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={method === id}
                      className={`flex min-h-12 items-center justify-center gap-2 rounded-lg border px-2 text-sm font-semibold ${method === id ? "border-crm bg-crm-soft text-crm ring-1 ring-crm" : "border-border hover:bg-muted"}`}
                      onClick={() => {
                        setMethod(id);
                        setError("");
                      }}
                    >
                      <Icon className="size-4" />
                      {METHOD_LABEL[id]}
                    </button>
                  ))}
                </div>
              </fieldset>
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <label htmlFor="payment-discount" className="text-sm font-semibold">
                    Скидка, ₽
                  </label>
                  {!!amount && (
                    <button
                      type="button"
                      disabled={busy}
                      className="text-sm font-medium text-crm underline underline-offset-4"
                      onClick={() => {
                        setAmount("");
                        setError("");
                      }}
                    >
                      Убрать скидку
                    </button>
                  )}
                </div>
                <input
                  id="payment-discount"
                  inputMode="numeric"
                  placeholder="0"
                  value={amount}
                  disabled={busy}
                  aria-invalid={invalid}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    setError("");
                  }}
                  className="h-12 w-full rounded-lg border border-border bg-background px-3 text-base tabular-nums focus:border-crm focus:outline-none focus:ring-1 focus:ring-crm"
                />
                {invalid && (
                  <p role="alert" className="mt-2 text-sm text-destructive">
                    Укажите скидку в целых рублях от 0 до {rub(limit)}.
                  </p>
                )}
              </div>
              <dl
                aria-live="polite"
                className="grid gap-2 rounded-lg bg-muted p-3 text-sm tabular-nums"
              >
                <div className="flex flex-wrap justify-between gap-1 text-muted-foreground">
                  <dt>Было</dt>
                  <dd>
                    {METHOD_LABEL[previous.paymentMethod]} ·{" "}
                    {rub(total({ ...booking, discount: previous.discount }))}
                  </dd>
                </div>
                <div className="flex flex-wrap justify-between gap-1 font-semibold">
                  <dt>Станет</dt>
                  <dd>
                    {METHOD_LABEL[method]} · {invalid ? "—" : rub(total({ ...booking, discount }))}
                  </dd>
                </div>
              </dl>
              <p className="text-sm text-muted-foreground">
                Изменится только учёт в CRM. Если нужна доплата или возврат, проведите их отдельно.
              </p>
              {(stale || error) && (
                <p role="alert" className="text-sm text-destructive">
                  {stale ? "Оплату уже изменили. Закройте окно и проверьте данные." : error}
                </p>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  className="min-h-12 rounded-lg border border-border px-4 text-sm font-semibold"
                  onClick={() => setPrevious(null)}
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={!changed || invalid || !!stale || busy}
                  className="min-h-12 flex-1 rounded-lg bg-crm px-3 text-sm font-semibold text-crm-foreground disabled:opacity-50"
                >
                  {busy ? "Сохраняем…" : "Сохранить изменения"}
                </button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
