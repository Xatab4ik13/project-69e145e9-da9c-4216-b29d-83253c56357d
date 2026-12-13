import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, carLogoUrl, type CarInfo, type CarMark, type CarModel } from "@/lib/crm/api";

export function CarPickerDialog({ onClose, onSelect }: {
  onClose: () => void;
  onSelect: (name: string, info: CarInfo, model: CarModel) => void | Promise<void>;
}) {
  const [mark, setMark] = useState<CarMark | null>(null);
  const [query, setQuery] = useState("");
  const [selecting, setSelecting] = useState(false);
  const [error, setError] = useState("");
  const marks = useQuery({ queryKey: ["car-marks"], queryFn: api.carMarks, staleTime: 24 * 60 * 60_000, retry: false });
  const models = useQuery({ queryKey: ["car-models", mark?.id], queryFn: () => api.carModels(mark!.id), enabled: !!mark, staleTime: 24 * 60 * 60_000, retry: false });
  const words = query.trim().toLocaleLowerCase("ru").split(/\s+/).filter(Boolean);
  const matches = (name: string, alias: string) => words.every((w) => `${name} ${alias}`.toLocaleLowerCase("ru").includes(w));
  const visibleMarks = (marks.data ?? []).filter((m) => matches(m.name, m.cyrillicName)).sort((a, b) => a.name.localeCompare(b.name, "ru", { numeric: true }));
  const visibleModels = (models.data ?? []).filter((m) => matches(m.modelName, m.cyrillicName)).sort((a, b) => a.modelName.localeCompare(b.modelName, "ru", { numeric: true }));
  const active = mark ? models : marks;

  return (
    <Dialog open onOpenChange={(open) => !open && !selecting && onClose()}>
      <DialogContent aria-busy={selecting} className="left-0 top-0 flex h-[100dvh] max-w-none translate-x-0 translate-y-0 flex-col gap-4 rounded-none p-5 sm:left-1/2 sm:top-1/2 sm:h-[min(640px,85dvh)] sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl sm:p-6">
        <DialogHeader className="shrink-0 pr-10 text-left">
          <DialogTitle>{mark ? `Выберите модель · ${mark.name}` : "Выберите марку"}</DialogTitle>
          <DialogDescription>{mark ? "Выберите модель автомобиля из списка." : "Марки по алфавиту. Поиск сразу фильтрует список."}</DialogDescription>
        </DialogHeader>
        {mark && <button type="button" disabled={selecting} onClick={() => { setMark(null); setQuery(""); setError(""); }} className="flex min-h-11 shrink-0 items-center gap-2 self-start text-sm font-semibold text-crm"><ChevronLeft className="size-4" />К маркам</button>}
        <div className="relative shrink-0">
          <Search aria-hidden="true" className="absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
          <input key={mark?.id ?? "marks"} aria-label={mark ? "Поиск модели" : "Поиск марки"} placeholder={mark ? "Найти модель" : "Найти марку"} value={query} onChange={(e) => setQuery(e.target.value)} className="min-h-12 w-full rounded-xl border border-border bg-background py-3 pl-10 pr-3 text-base outline-none focus:border-crm" />
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {selecting && <p role="status" className="text-sm text-muted-foreground">Определяем класс автомобиля…</p>}
        <div key={mark?.id ?? "marks"} role="region" aria-label={mark ? "Модели автомобилей" : "Марки автомобилей"} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {active.isPending ? <p role="status" className="py-4 text-muted-foreground">Загружаем каталог…</p> : active.isError ? (
            <div className="space-y-3 py-4"><p role="alert" className="text-destructive">Каталог автомобилей недоступен. Попробуйте ещё раз.</p><button type="button" onClick={() => void active.refetch()} className="min-h-11 rounded-lg border border-border px-4 font-semibold">Повторить загрузку</button></div>
          ) : (
            <div className="space-y-1">
              {mark ? visibleModels.map((m) => (
                <button key={m.modelId} type="button" disabled={selecting} onClick={async () => {
                  setSelecting(true); setError("");
                  try {
                    const info = await api.carInfo(m.modelId);
                    try { await onSelect(m.name, info, m); }
                    catch (e) { setError(e instanceof Error ? e.message : "Не удалось сохранить автомобиль. Попробуйте ещё раз."); return; }
                    onClose();
                  }
                  catch { setError("Не удалось определить класс машины. Попробуйте выбрать модель ещё раз."); }
                  finally { setSelecting(false); }
                }} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left hover:bg-muted disabled:opacity-50">
                  <span className="min-w-0 break-words">{m.modelName}</span><ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </button>
              )) : visibleMarks.map((m) => (
                <button key={m.id} type="button" onClick={() => { setMark(m); setQuery(""); }} className="flex min-h-16 w-full items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-muted">
                  <span className="flex size-10 shrink-0 items-center justify-center"><img src={carLogoUrl(m.id)} alt="" width={40} height={40} loading="lazy" className="size-10 object-contain" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /></span>
                  <span className="min-w-0 flex-1 break-words">{m.name}</span><ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </button>
              ))}
              {(mark ? visibleModels : visibleMarks).length === 0 && <p className="py-4 text-muted-foreground">Ничего не найдено</p>}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}