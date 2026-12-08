import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EditBookingDialog } from "@/components/crm/EditBookingDialog";
import { api } from "@/lib/crm/api";
import { DEFAULT_SERVICE_CATALOG } from "@/lib/crm/services";
import type { Booking } from "@/lib/crm/types";

const booking: Booking = {
  id: "6f80df14-2134-4f3c-bdb3-a3fb0f1d2a99",
  date: "2026-12-09",
  box: 1,
  start: 12 * 60,
  duration: 60,
  car: "Kia Rio",
  carType: "Седан / хэтчбек",
  cls: 1,
  phone: "9001112233",
  source: "admin",
  packageName: "Комфорт",
  services: [{ name: "Комплекс «Комфорт»", price: 1600 }],
  wash: "in_progress",
  confirmed: true,
  payment: "unpaid",
};

describe("редактирование мойки в работе", () => {
  it("добавляет услугу, её цену и дополнительное время", async () => {
    vi.spyOn(api, "prices").mockResolvedValue(DEFAULT_SERVICE_CATALOG);
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<EditBookingDialog booking={booking} bookings={[booking]} onClose={() => undefined} onSave={onSave} />);

    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить изменения" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /Антидождь/ }));
    fireEvent.click(screen.getByRole("button", { name: "Сохранить изменения" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith({
      duration: 70,
      packageName: "Комфорт",
      services: [{ name: "Комплекс «Комфорт»", price: 1600 }, { name: "Антидождь", price: 2100 }],
    }));
  });

  it("не удаляет нестандартную услугу, уже выбранную клиентом", async () => {
    vi.spyOn(api, "prices").mockResolvedValue(DEFAULT_SERVICE_CATALOG);
    const onSave = vi.fn().mockResolvedValue(undefined);
    const withPhase = { ...booking, services: [...booking.services, { name: "Двухфазная мойка", price: 500 }] };
    render(<EditBookingDialog booking={withPhase} bookings={[withPhase]} onClose={() => undefined} onSave={onSave} />);

    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить изменения" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Сохранить изменения" }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]?.[0].services).toContainEqual({ name: "Двухфазная мойка", price: 500 });
  });
});
