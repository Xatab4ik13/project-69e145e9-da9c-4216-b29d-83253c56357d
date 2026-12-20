import type { CarClass } from "./services";

/** Площадь наружной поверхности кузова, с которой кроссовер / внедорожник относится к III классу. */
export const SUV_III_FROM_M2 = 29;
/** Резерв, когда нет ширины или высоты: длина кузова, с которой SUV относится к III классу. */
export const SUV_III_FROM_MM = 4800;

const SUV = /^(ALLROAD|PICKUP)/;
const AREA_RULE = /^ALLROAD/;
const VAN = /^(MINIVAN|COMPACTVAN|MICROVAN|VAN)/;

const mm = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

/**
 * Условная площадь наружной поверхности кузова в м²: крыша и четыре борта, без днища.
 * S = (L·W + 2·H·(L + W)) / 1 000 000, габариты в мм. Без любого из габаритов — null.
 */
export function bodyAreaM2(lengthMm: number | null | undefined, widthMm: number | null | undefined, heightMm: number | null | undefined): number | null {
  const l = mm(lengthMm), w = mm(widthMm), h = mm(heightMm);
  if (l == null || w == null || h == null) return null;
  return (l * w + 2 * h * (l + w)) / 1_000_000;
}

/**
 * Правила Aquarius: минивэны — IV; кроссоверы и внедорожники (ALLROAD) с площадью кузова
 * меньше 29 м² — II, от 29 м² — III; седаны, хэтчбеки и остальные легковые — I.
 * Без ширины или высоты, а также для пикапов — по длине: короче 4800 мм — II, иначе III.
 * SUV без известной длины считаем III.
 */
export function carClass(bodyType: string, lengthMm: number | null, widthMm: number | null = null, heightMm: number | null = null): CarClass {
  const b = bodyType.toUpperCase();
  if (VAN.test(b)) return 4;
  if (!SUV.test(b)) return 1;
  const area = AREA_RULE.test(b) ? bodyAreaM2(lengthMm, widthMm, heightMm) : null;
  if (area != null) return area < SUV_III_FROM_M2 ? 2 : 3;
  const len = mm(lengthMm);
  return len != null && len < SUV_III_FROM_MM ? 2 : 3;
}

export const CLASS_LABEL: Record<CarClass, string> = { 1: "I", 2: "II", 3: "III", 4: "IV" };
