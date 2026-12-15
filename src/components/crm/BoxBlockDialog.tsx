import { useState } from "react";
import { Lock } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CLOSE_MIN, fmtDateLong, fmtTime } from "@/lib/crm/logic";
import { BLOCK_TIMES, bookingsInBlock, defaultBlockStart, type BoxBlock } from "@/lib/crm/box-blocks";
import type { Booking } from "@/lib/crm/types";

/** Owner closes one box from a time to a time; below is the list of closed hours of this day with «Снять блокировку». */
export function BoxBlockDialog({ date, today, nowMin, initialBox, blocks, bookings, onClose, onCreate, onRemove }: {
  date: string;
  today: string;
  nowMin: number;
  initialBox: 1 | 2;
  blocks: BoxBlock[];
  bookings: Booking[];
  onClose: () => void;
  onCreate: (block: Omit<BoxBlock, "id">) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}) {
  const [box, setBox] = useState<1 | 2>(initialBox);
  const [start, setStart] = useState(() => defaultBlockStart(date, today, nowMin));
  const [end, setEnd] = useState(CLOSE_MIN);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dayBlocks = blocks.filter((b) => b.date === date).sort((a, b) => a.box - b.box || a.start - b.start);
  const covered = bookingsInBlock(bookings, { date, box, start, end }).length;
  const run = (action: Promise<void>) => {
    setBusy(true);
    setError("");
    action.catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const select = "mt-1 min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-base text-foreground outline-none focus:border-crm sm:min-h-0 sm:rounded-lg sm:px-3 sm:py-2 sm:text-sm";

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="left-0 top-0 h-[100dvh] max-w-none translate-x-0 translate-y-0 content-start gap-5 overflow-y-auto rounded-none p-5 pt-6 sm:left-[50%] sm:top-[50%] sm:h-auto sm:max-h-[90vh] sm:max-w-md sm:translate-x-[-50%] sm:translate-y-[-50%] sm:gap-4 sm:rounded-lg sm:p-6">
        <DialogHeader className="pr-12 text-left sm:pr-0">
          <DialogTitle>Заблокировать бокс</DialogTitle>
          <DialogDescription>{fmtDateLong(date)}. В закрытое время в бокс нельзя записаться ни с сайта, ни из приложения, ни из CRM.</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 rounded-lg bg-muted p-1">
          {([1, 2] as const).map((id) => (
            <button key={id} type="button" aria-pressed={box === id} onClick={() => setBox(id)}
              className={`min-h-11 rounded-md px-3 py-2 font-semibold ${box === id ? "bg-crm text-crm-foreground" : "text-muted-foreground"}`}>
              Бокс {id}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm text-muted-foreground">
            С
            <select aria-label="Закрыть с" value={start} onChange={(e) => { const v = Number(e.target.value); setStart(v); if (end <= v) setEnd(CLOSE_MIN); }} className={select}>
              {BLOCK_TIMES.slice(0, -1).map((m) => <option key={m} value={m}>{fmtTime(m)}</option>)}
            </select>
          </label>
          <label className="block text-sm text-muted-foreground">
            До
            <select aria-label="Закрыть до" value={end} onChange={(e) => setEnd(Number(e.target.value))} className={select}>
              {BLOCK_TIMES.filter((m) => m > start).map((m) => <option key={m} value={m}>{fmtTime(m)}</option>)}
            </select>
          </label>
        </div>

        {covered > 0 && (
          <p className="rounded-lg bg-crm-warn px-3 py-2 text-sm text-crm-warn-foreground">
            В это время в боксе {box} уже есть записи: {covered}. Они останутся — перенесите или отмените их вручную.
          </p>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        <button type="button" disabled={busy} onClick={() => run(onCreate({ date, box, start, end }))}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-crm px-4 py-3 font-semibold text-crm-foreground disabled:opacity-50 sm:min-h-0 sm:rounded-lg sm:py-2.5">
          <Lock className="h-4 w-4" /> Закрыть бокс {box} с {fmtTime(start)} до {fmtTime(end)}
        </button>

        {dayBlocks.length > 0 && (
          <section aria-label="Закрытое время" className="border-t border-border pt-4">
            <h3 className="font-semibold">Сейчас закрыто</h3>
            <ul className="mt-2 space-y-2">
              {dayBlocks.map((b) => (
                <li key={b.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg border border-border px-3 py-2">
                  <span className="min-w-0 font-medium tabular-nums">Бокс {b.box} · {fmtTime(b.start)}–{fmtTime(b.end)}</span>
                  <button type="button" disabled={busy} onClick={() => run(onRemove(b.id))}
                    aria-label={`Снять блокировку: бокс ${b.box}, ${fmtTime(b.start)}–${fmtTime(b.end)}`}
                    className="shrink-0 rounded-lg border border-border px-3 py-2 text-sm font-semibold text-crm disabled:opacity-50">
                    Снять блокировку
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
