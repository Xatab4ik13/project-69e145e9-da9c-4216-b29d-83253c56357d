import type { SQL } from "bun";
import { catalogClassOrThrow } from "./carsbase";

let running = false;
/**
 * Пересчитывает сохранённые автоматические категории машин клиентов по текущему правилу каталога.
 * Работает порциями и только по строкам, помеченным старым правилом; ручной класс и заказы не трогает.
 * При сбое Cars Base останавливается и продолжит при следующем запуске.
 */
export async function refreshSavedClasses(sql: SQL, batch = 1): Promise<number> {
  if (running) return 0;
  running = true;
  try {
    const rows = (await sql`select distinct car from client_cars where cls_rule < 2 and not class_override limit ${batch}`) as { car: string }[];
    let done = 0;
    for (const { car } of rows) {
      const cls = await catalogClassOrThrow(car, true);
      await sql`update client_cars set cls = coalesce(${cls}, cls), cls_rule = 2 where car = ${car} and cls_rule < 2 and not class_override`;
      done++;
    }
    return done;
  } finally { running = false; }
}
