import { describe, expect, it } from "vitest";
import { APP_STORE_URL, RUSTORE_URL } from "@/components/StoreButtons";
import { storeForUserAgent, storeUrlFor } from "@/lib/app-store";

const ANDROID =
  "Mozilla/5.0 (Linux; Android 13; SM-A515F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1";
const IPAD =
  "Mozilla/5.0 (iPad; CPU OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1";
const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

describe("универсальная ссылка на приложение", () => {
  it("открывает RuStore на Android", () => {
    expect(storeForUserAgent(ANDROID)).toBe("android");
    expect(storeUrlFor("android")).toBe("https://www.rustore.ru/catalog/app/ru.aquariuswash.app");
    expect(storeUrlFor("android")).toBe(RUSTORE_URL);
  });

  it("открывает App Store на iPhone и iPad", () => {
    expect(storeForUserAgent(IPHONE)).toBe("ios");
    expect(storeForUserAgent(IPAD)).toBe("ios");
    expect(storeUrlFor("ios")).toBe("https://apps.apple.com/ru/app/aquarius-%D0%B0%D0%B2%D1%82%D0%BE%D0%BC%D0%BE%D0%B9%D0%BA%D0%B0/id6835844181");
    expect(storeUrlFor("ios")).toBe(APP_STORE_URL);
  });

  it("не угадывает магазин на компьютере", () => {
    expect(storeForUserAgent(MAC)).toBeNull();
    expect(storeForUserAgent(WINDOWS)).toBeNull();
    expect(storeUrlFor(null)).toBeNull();
  });

  it("считает пустой заголовок неизвестным устройством", () => {
    expect(storeForUserAgent(undefined)).toBeNull();
    expect(storeForUserAgent("")).toBeNull();
  });
});
