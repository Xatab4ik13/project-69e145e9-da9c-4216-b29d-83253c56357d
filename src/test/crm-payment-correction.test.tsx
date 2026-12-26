import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PaymentCorrection } from "@/components/crm/PaymentCorrection";
import { api } from "@/lib/crm/api";
import type { Booking } from "@/lib/crm/types";

const booking: Booking = {
  id: "test",
  date: "2026-12-26",
  box: 1,
  start: 720,
  duration: 50,
  car: "Kia Rio",
  carType: "седан",
  source: "admin",
  packageName: "Комфорт",
  services: [{ name: "Комфорт", price: 2000 }],
  wash: "done",
  confirmed: true,
  payment: "paid",
  paymentMethod: "cash",
  washer: "Рома",
  parking: 100,
  bonus: 200,
};

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const input = (value: string) =>
  fireEvent.change(screen.getByLabelText("Скидка, ₽"), { target: { value } });
const submit = () => screen.getByRole("button", { name: "Сохранить изменения" });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("показывает сумму с учётом бонусов и парковки, меняет скидку и способ за одно сохранение", async () => {
  const saved: Booking = { ...booking, paymentMethod: "terminal", discount: 300 };
  const request = vi.spyOn(api, "correctPayment").mockResolvedValue(saved);
  const onSaved = vi.fn();
  render(<PaymentCorrection booking={booking} onSaved={onSaved} />);
  click("Исправить оплату");
  expect(submit()).toBeDisabled();
  expect(screen.queryByRole("button", { name: "В приложении" })).toBeNull();
  click("Терминал");
  input("300");
  expect(screen.getByText("Наличные · 1 700 ₽")).toBeVisible();
  expect(screen.getByText("Терминал · 1 400 ₽")).toBeVisible();
  fireEvent.click(submit());
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
  expect(request).toHaveBeenCalledWith(
    booking.id,
    { paymentMethod: "cash", discount: 0 },
    { paymentMethod: "terminal", discount: 300 },
  );
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("позволяет поменять только способ оплаты на мойке и сохранить прежнюю скидку", async () => {
  const order: Booking = { ...booking, source: "app", discount: 250 };
  const request = vi.spyOn(api, "correctPayment").mockResolvedValue({
    ...order,
    paymentMethod: "terminal",
  });
  render(<PaymentCorrection booking={order} onSaved={vi.fn()} />);
  click("Исправить оплату");
  click("Терминал");
  expect(screen.getByText("Терминал · 1 450 ₽")).toBeVisible();
  fireEvent.click(submit());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(request).toHaveBeenCalledWith(
    order.id,
    { paymentMethod: "cash", discount: 250 },
    { paymentMethod: "terminal", discount: 250 },
  );
});

it("отмена не сохраняет изменения, ошибку можно исправить и повторить", async () => {
  const request = vi
    .spyOn(api, "correctPayment")
    .mockRejectedValueOnce(new Error("Нет связи"))
    .mockResolvedValueOnce(booking);
  const onSaved = vi.fn();
  render(<PaymentCorrection booking={{ ...booking, discount: 250 }} onSaved={onSaved} />);
  click("Исправить оплату");
  for (const amount of ["-1", "1.5", "1701"]) {
    input(amount);
    expect(submit()).toBeDisabled();
  }
  click("Отмена");
  expect(request).not.toHaveBeenCalled();
  click("Исправить оплату");
  expect(screen.getByLabelText("Скидка, ₽")).toHaveValue("250");
  click("Убрать скидку");
  fireEvent.click(submit());
  expect(await screen.findByRole("alert")).toHaveTextContent("Нет связи");
  expect(onSaved).not.toHaveBeenCalled();
  fireEvent.click(submit());
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(booking));
  expect(request).toHaveBeenLastCalledWith(
    booking.id,
    { paymentMethod: "cash", discount: 250 },
    { paymentMethod: "cash", discount: 0 },
  );
});

it("не даёт затереть оплату, которую изменили на другом устройстве", () => {
  const { rerender } = render(<PaymentCorrection booking={booking} onSaved={vi.fn()} />);
  click("Исправить оплату");
  input("200");
  rerender(<PaymentCorrection booking={{ ...booking, discount: 100 }} onSaved={vi.fn()} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Оплату уже изменили");
  expect(submit()).toBeDisabled();
});

it("не предлагает исправление для приложения, неоплаченных и незавершённых заказов", () => {
  const { rerender } = render(
    <PaymentCorrection booking={{ ...booking, paymentMethod: "app" }} onSaved={vi.fn()} />,
  );
  expect(screen.queryByRole("button")).toBeNull();
  const states: Partial<Booking>[] = [
    { payment: "unpaid" },
    { payment: "awaiting" },
    { wash: "in_progress" },
    { wash: "cancelled" },
  ];
  for (const state of states) {
    rerender(<PaymentCorrection booking={{ ...booking, ...state }} onSaved={vi.fn()} />);
    expect(screen.queryByRole("button")).toBeNull();
  }
});
