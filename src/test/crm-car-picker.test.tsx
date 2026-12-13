import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CarPickerDialog } from "@/components/crm/CarPickerDialog";
import { api } from "@/lib/crm/api";

afterEach(() => vi.restoreAllMocks());

function setup() {
  vi.spyOn(api, "carMarks").mockResolvedValue([
    { id: "TOYOTA", name: "Toyota", cyrillicName: "Тойота" },
    { id: "BMW", name: "BMW", cyrillicName: "БМВ" },
  ]);
  vi.spyOn(api, "carModels").mockResolvedValue([
    { modelId: "X5", markId: "BMW", name: "BMW X5", modelName: "X5", cyrillicName: "Икс 5" },
    { modelId: "X1", markId: "BMW", name: "BMW X1", modelName: "X1", cyrillicName: "Икс 1" },
  ]);
  vi.spyOn(api, "carInfo").mockResolvedValue({ cls: 3, body: "внедорожник" });
  const onSelect = vi.fn(), onClose = vi.fn();
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CarPickerDialog onClose={onClose} onSelect={onSelect} />
  </QueryClientProvider>);
  return { onSelect, onClose };
}

describe("выбор автомобиля в CRM", () => {
  it("фильтрует марки и модели и возвращает выбранную машину с классом", async () => {
    const { onSelect, onClose } = setup();
    await screen.findByRole("button", { name: "BMW" });
    fireEvent.change(screen.getByLabelText("Поиск марки"), { target: { value: "бмв" } });
    expect(screen.queryByRole("button", { name: "Toyota" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "BMW" }));
    await screen.findByRole("button", { name: "X5" });
    expect(api.carModels).toHaveBeenCalledWith("BMW");
    fireEvent.change(screen.getByLabelText("Поиск модели"), { target: { value: "икс 5" } });
    expect(screen.queryByRole("button", { name: "X1" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "X5" }));
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith("BMW X5", { cls: 3, body: "внедорожник" }, expect.objectContaining({ modelId: "X5", markId: "BMW" })));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("позволяет вернуться к маркам и очищает поиск модели", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "BMW" }));
    await screen.findByRole("button", { name: "X1" });
    fireEvent.change(screen.getByLabelText("Поиск модели"), { target: { value: "неизвестная" } });
    expect(screen.getByText("Ничего не найдено")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "К маркам" }));
    expect(screen.getByLabelText("Поиск марки")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Toyota" })).toBeInTheDocument();
  });

  it("не выбирает машину, если не удалось получить её класс", async () => {
    const { onSelect, onClose } = setup();
    vi.mocked(api.carInfo).mockRejectedValue(new Error("Недоступно"));
    fireEvent.click(await screen.findByRole("button", { name: "BMW" }));
    fireEvent.click(await screen.findByRole("button", { name: "X5" }));
    await screen.findByRole("alert");
    expect(onSelect).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "X5" })).toBeEnabled();
  });

  it("остаётся открытым при ошибке сохранения и позволяет повторить выбор", async () => {
    const { onSelect, onClose } = setup();
    onSelect.mockRejectedValueOnce(new Error("Не удалось сохранить автомобиль"));
    fireEvent.click(await screen.findByRole("button", { name: "BMW" }));
    fireEvent.click(await screen.findByRole("button", { name: "X5" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось сохранить автомобиль");
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "X5" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
});