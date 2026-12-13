import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CarFront, Pencil, Plus, Trash2 } from "lucide-react";
import { CarPickerDialog } from "./CarPickerDialog";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel } from "@/components/ui/alert-dialog";
import { api, type CarModel } from "@/lib/crm/api";
import { carClassRoman, type ClientCar, type CrmClient } from "@/lib/crm/clients";

export function ClientCarsEditor({ client, ready, error, onRetry }: { client: CrmClient; ready: boolean; error: boolean; onRetry: () => void }) {
  const queryClient = useQueryClient();
  const [picker, setPicker] = useState<{ id?: string } | null>(null);
  const [removing, setRemoving] = useState<ClientCar | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["crm-client-cars"] });
  const save = useMutation({ mutationFn: ({ model, id }: { model: CarModel; id?: string }) => api.saveClientCar(client.phone, model, id), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => api.removeClientCar(client.phone, id), onSuccess: async () => { await refresh(); setRemoving(null); } });
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold"><CarFront className="h-4 w-4 text-crm" />Автомобили</h2>
        <button type="button" disabled={!ready || remove.isPending} onClick={() => { save.reset(); setPicker({}); }} className="flex min-h-11 items-center gap-1 rounded-lg border border-border px-3 font-semibold text-crm disabled:opacity-50"><Plus className="size-4" />Добавить автомобиль</button>
      </div>
      {!ready && <p className="mt-3 text-sm text-muted-foreground">{error ? "Не удалось загрузить автомобили." : "Загружаем автомобили…"}</p>}
      {error && <button type="button" onClick={onRetry} className="mt-2 min-h-11 rounded-lg border border-border px-3">Повторить загрузку автомобилей</button>}
      {ready && <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {client.cars.map((car) => <div key={car.id} className="rounded-lg border border-border p-3">
          <div className="flex items-center gap-2"><p className="min-w-0 flex-1 break-words font-medium">{car.name}</p><span className="shrink-0 rounded-md bg-crm-soft px-2 py-1 text-xs font-semibold text-crm">{carClassRoman(car.carClass)} класс</span></div>
          <div className="mt-2 flex items-center gap-2">
            <p className="mr-auto text-xs text-muted-foreground">{car.primary ? "Основной автомобиль" : "Дополнительный"}</p>
            <button type="button" aria-label={`Изменить автомобиль ${car.name}`} disabled={remove.isPending} onClick={() => { save.reset(); setPicker({ id: car.id }); }} className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-border text-crm"><Pencil className="size-4" /></button>
            <button type="button" aria-label={`Удалить автомобиль ${car.name}`} disabled={remove.isPending} onClick={() => { remove.reset(); setRemoving(car); }} className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-border text-destructive"><Trash2 className="size-4" /></button>
          </div>
        </div>)}
        {client.cars.length === 0 && <p className="text-sm text-muted-foreground">Сохранённых автомобилей нет.</p>}
      </div>}
      {picker && <CarPickerDialog onClose={() => setPicker(null)} onSelect={async (_name, _info, model) => { await save.mutateAsync({ model, ...picker }); }} />}
      <AlertDialog open={!!removing} onOpenChange={(open) => { if (!open && !remove.isPending) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Удалить автомобиль?</AlertDialogTitle><AlertDialogDescription>Вы уверены, что хотите удалить {removing?.name} из списка машин клиента? История заказов и оплаты сохранятся.</AlertDialogDescription></AlertDialogHeader>
          {remove.error && <p role="alert" className="text-sm text-destructive">{remove.error.message}</p>}
          <AlertDialogFooter><AlertDialogCancel disabled={remove.isPending}>Отмена</AlertDialogCancel><button type="button" disabled={remove.isPending} onClick={() => removing && remove.mutate(removing.id)} className="min-h-11 rounded-lg bg-destructive px-4 font-semibold text-destructive-foreground disabled:opacity-50">{remove.isPending ? "Удаляем…" : "Удалить автомобиль"}</button></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}