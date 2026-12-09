import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EditBookingDialog } from "@/components/crm/EditBookingDialog";
import { EditPhoneDialog } from "@/components/crm/EditPhoneDialog";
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

describe("телефон в карточке заказа", () => {
  it("сохраняет исправленные 10 цифр номера", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<EditPhoneDialog phone="9001112233" onClose={() => undefined} onSave={onSave} />);
    const input = screen.getByLabelText("Новый телефон клиента");
    fireEvent.change(input, { target: { value: "+7 (999) 555-44-33" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить телефон" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("9995554433"));
  });

  it("не переносит запись с применёнными бонусами на другой номер", () => {
    render(<EditPhoneDialog phone="9001112233" bonus={200} onClose={() => undefined} onSave={vi.fn()} />);
    expect(screen.getByLabelText("Новый телефон клиента")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Сохранить телефон" })).toBeDisabled();
  });
});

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
      cls: 1,
    }));
  });

  it("добавляет свой доп с ценой и не увеличивает длительность мойки", async () => {
    vi.spyOn(api, "prices").mockResolvedValue(DEFAULT_SERVICE_CATALOG);
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<EditBookingDialog booking={booking} bookings={[booking]} onClose={() => undefined} onSave={onSave} />);

    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить изменения" })).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Название своего допа"), { target: { value: "Удаление битума" } });
    fireEvent.change(screen.getByLabelText("Цена своего допа"), { target: { value: "700" } });
    fireEvent.click(screen.getByRole("button", { name: "Добавить доп" }));
    fireEvent.click(screen.getByRole("button", { name: "Сохранить изменения" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith({
      duration: 50,
      packageName: "Комфорт",
      services: [{ name: "Комплекс «Комфорт»", price: 1600 }, { name: "Удаление битума", price: 700 }],
      cls: 1,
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

  it("меняет класс и сразу пересчитывает цену и длительность комплекса", async () => {
    vi.spyOn(api, "prices").mockResolvedValue(DEFAULT_SERVICE_CATALOG);
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<EditBookingDialog booking={booking} bookings={[booking]} onClose={() => undefined} onSave={onSave} />);

    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить изменения" })).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Класс автомобиля"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить изменения" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith({
      duration: 60,
      packageName: "Комфорт",
      services: [{ name: "Комплекс «Комфорт»", price: 1900 }],
      cls: 3,
    }));
  });
});
