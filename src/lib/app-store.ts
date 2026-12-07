import { APP_STORE_URL, RUSTORE_URL } from "@/components/StoreButtons";

export type StoreTarget = "ios" | "android" | null;

/**
 * One link for ads: the same address sends Android to RuStore and iPhone or
 * iPad to the App Store. Anything else (a computer, a tablet in desktop mode)
 * gets no target, so the page shows both buttons.
 */
export function storeForUserAgent(ua: string | null | undefined): StoreTarget {
  const s = (ua ?? "").toLowerCase();
  if (s.includes("android")) return "android";
  if (s.includes("iphone") || s.includes("ipad") || s.includes("ipod")) return "ios";
  return null;
}

/** Store address for a device, or null when both buttons should be shown. */
export function storeUrlFor(target: StoreTarget): string | null {
  if (target === "android") return RUSTORE_URL;
  if (target === "ios") return APP_STORE_URL;
  return null;
}
