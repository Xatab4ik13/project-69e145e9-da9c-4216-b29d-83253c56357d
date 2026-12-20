import { describe, expect, it } from "vitest";
import { bodyAreaM2, carClass } from "@/lib/crm/car-class";

const SUV = "ALLROAD_5_DOORS";

describe("класс автомобиля", () => {
  it("седан и хэтчбек — I при любых габаритах", () => {
    expect(carClass("SEDAN", 4400)).toBe(1);
    expect(carClass("HATCHBACK_5_DOORS", 4100)).toBe(1);
    expect(carClass("SEDAN", 5300, 1950, 1500)).toBe(1);
  });
  it("минивэн — IV при любых габаритах", () => {
    expect(carClass("MINIVAN", 5100)).toBe(4);
    expect(carClass("COMPACTVAN", 4400)).toBe(4);
    expect(carClass("COMPACTVAN", 4000, 1700, 1600)).toBe(4);
  });

  it.each([
    ["Hyundai Creta", 4300, 1790, 1620, 27.43, 2],
    ["Kia Seltos", 4370, 1800, 1615, 27.8, 2],
    ["Chery Tiggo 4", 4318, 1831, 1662, 28.35, 2],
    ["Kia Sportage", 4485, 1855, 1645, 29.18, 3],
    ["BMW X3", 4708, 1891, 1676, 31.02, 3],
    ["Geely Monjaro", 4770, 1895, 1689, 31.55, 3],
    ["Jetour T2", 4785, 2006, 1880, 35.13, 3],
  ] as const)("%s: %i × %i × %i = %f м² — класс %i", (_name, l, w, h, area, cls) => {
    expect(bodyAreaM2(l, w, h)).toBeCloseTo(area, 2);
    expect(carClass(SUV, l, w, h)).toBe(cls);
  });

  it("граница 29 м² сравнивается по точному значению", () => {
    // 4000 × 2250 × 1600 = ровно 29,000 м²
    expect(bodyAreaM2(4000, 2250, 1599.92)).toBeCloseTo(28.999, 6);
    expect(carClass(SUV, 4000, 2250, 1599.92)).toBe(2);
    expect(bodyAreaM2(4000, 2250, 1600)).toBe(29);
    expect(carClass(SUV, 4000, 2250, 1600)).toBe(3);
    expect(bodyAreaM2(4000, 2250, 1600.08)).toBeCloseTo(29.001, 6);
    expect(carClass(SUV, 4000, 2250, 1600.08)).toBe(3);
  });

  it("длина 4800 мм больше не решает, когда есть все габариты", () => {
    // Kia Sportage короче 4800 мм, но по площади — III
    expect(carClass(SUV, 4485, 1855, 1645)).toBe(3);
    // длинный, но узкий и низкий кузов — II
    expect(carClass(SUV, 4850, 1700, 1500)).toBe(2);
  });

  it("без ширины или высоты — прежнее правило по длине", () => {
    expect(carClass(SUV, 4799)).toBe(2);
    expect(carClass(SUV, 4800)).toBe(3);
    expect(carClass(SUV, 4485, null, 1645)).toBe(2);
    expect(carClass(SUV, 4485, 1855, 0)).toBe(2);
    expect(carClass(SUV, 4922, Number.NaN, 1700)).toBe(3);
  });
  it("без длины кроссовер — III, площадь не считается", () => {
    expect(bodyAreaM2(null, 1800, 1600)).toBeNull();
    expect(bodyAreaM2(0, 1800, 1600)).toBeNull();
    expect(carClass(SUV, null, 1800, 1600)).toBe(3);
    expect(carClass(SUV, null)).toBe(3);
  });
  it("пикап — по длине, как раньше", () => {
    expect(carClass("PICKUP_2_DOORS", 4700, 1700, 1600)).toBe(2);
    expect(carClass("PICKUP_2_DOORS", 5300, 1850, 1800)).toBe(3);
  });
});
