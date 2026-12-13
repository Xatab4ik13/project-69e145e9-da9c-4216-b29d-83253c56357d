import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { ClientCarsEditor } from "@/components/crm/ClientCarsEditor";
import { api } from "@/lib/crm/api";
import { clientsFromBookings } from "@/lib/crm/clients";
import { MOCK_BOOKINGS, DEMO_TODAY } from "@/lib/crm/mock";
const client = { ...clientsFromBookings(MOCK_BOOKINGS, DEMO_TODAY)[0]!, phone: "9001112233", cars: [{ id: "car-id", name: "Kia Rio", carClass: 1 as const, primary: true }] };
afterEach(() => vi.restoreAllMocks());
function setup() {
  vi.spyOn(api, "carMarks").mockResolvedValue([{ id: "BMW", name: "BMW", cyrillicName: "БМВ" }]);
  vi.spyOn(api, "carModels").mockResolvedValue([{ markId: "BMW", modelId: "X1", name: "BMW X1", modelName: "X1", cyrillicName: "Икс 1" }]);
  vi.spyOn(api, "carInfo").mockResolvedValue({ cls: 3, body: "внедорожник" });
  const save = vi.spyOn(api, "saveClientCar").mockResolvedValue({ ok: true });
  const remove = vi.spyOn(api, "removeClientCar").mockResolvedValue({ ok: true });
  render(<QueryClientProvider client={new QueryClient()}><ClientCarsEditor client={client} ready error={false} onRetry={() => undefined} /></QueryClientProvider>);
  return { save, remove };
}
it.each(["Добавить автомобиль", "Изменить автомобиль Kia Rio"])("%s использует каталог и правильный идентификатор", async (button) => {
  const { save } = setup();
  fireEvent.click(screen.getByRole("button", { name: button }));
  fireEvent.click(await screen.findByRole("button", { name: "BMW" }));
  fireEvent.click(await screen.findByRole("button", { name: "X1" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(client.phone, expect.objectContaining({ markId: "BMW", modelId: "X1" }), button.startsWith("Изменить") ? "car-id" : undefined));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});
it("удаляет только после подтверждения, отмена не вызывает удаление", async () => {
  const { remove } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Удалить автомобиль Kia Rio" }));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Отмена" }));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Удалить автомобиль Kia Rio" }));
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Удалить автомобиль" }));
  await waitFor(() => expect(remove).toHaveBeenCalledWith(client.phone, "car-id"));
});
it("ошибка удаления остаётся в подтверждении для повторной попытки", async () => {
  const { remove } = setup(); remove.mockRejectedValueOnce(new Error("Нет связи"));
  fireEvent.click(screen.getByRole("button", { name: "Удалить автомобиль Kia Rio" }));
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Удалить автомобиль" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Нет связи");
  expect(screen.getByRole("alertdialog")).toBeInTheDocument();
});
