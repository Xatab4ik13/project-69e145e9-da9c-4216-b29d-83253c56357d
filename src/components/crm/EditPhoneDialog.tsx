import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fmtPhone, phoneDigits } from "@/lib/crm/logic";

/** Corrects the booking owner without changing its services or payment. */
export function EditPhoneDialog({ phone, bonus = 0, onClose, onSave }: {
  phone?: string | undefined;
  bonus?: number | undefined;
  onClose: () => void;
  onSave: (phone: string) => Promise<void>;
}) {
  const [value, setValue] = useState(phone ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const locked = bonus > 0;

  const submit = () => {
    if (value.length !== 10) return setError("Введите номер полностью: +7 (___) ___-__-__.");
    setBusy(true);
    setError("");
    onSave(value).catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="left-0 top-0 h-[100dvh] max-w-none translate-x-0 translate-y-0 gap-5 overflow-y-auto rounded-none p-5 pt-6 sm:left-[50%] sm:top-[50%] sm:h-auto sm:max-w-md sm:translate-x-[-50%] sm:translate-y-[-50%] sm:gap-4 sm:rounded-lg sm:p-6">
        <DialogHeader className="pr-12 text-left sm:pr-0"><DialogTitle>Изменить телефон</DialogTitle></DialogHeader>
        <label className="block text-sm text-muted-foreground">
          Телефон клиента
          <input
            aria-label="Новый телефон клиента"
            type="tel"
            inputMode="tel"
            disabled={locked}
            autoFocus
            value={fmtPhone(value)}
            onChange={(e) => {
              const raw = e.target.value;
              const digits = raw.length < fmtPhone(value).length && phoneDigits(raw) === value ? value.slice(0, -1) : phoneDigits(raw);
              setValue(digits);
            }}
            className="mt-1 min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-base text-foreground outline-none focus:border-crm disabled:opacity-60 sm:min-h-0 sm:rounded-lg sm:px-3 sm:py-2 sm:text-sm"
            placeholder="+7 (___) ___-__-__"
          />
        </label>
        {locked && <p className="text-sm text-muted-foreground">По записи применены бонусы, поэтому перенести её на другой номер нельзя.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <button type="button" disabled={busy || locked || value.length !== 10} onClick={submit} className="min-h-12 w-full rounded-xl bg-crm px-4 py-3 font-semibold text-crm-foreground disabled:opacity-50 sm:min-h-0 sm:rounded-lg sm:py-2.5">
          {busy ? "Сохраняем…" : "Сохранить телефон"}
        </button>
      </DialogContent>
    </Dialog>
  );
}
