export type BookingSource = "site" | "app" | "admin";
export type WashStatus = "scheduled" | "in_progress" | "done" | "cancelled";
export type PaymentStatus = "unpaid" | "awaiting" | "paid";
export type PaymentMethod = "terminal" | "cash" | "app";
export type InPersonPayment = { paymentMethod: "cash" | "terminal"; discount: number };

export interface ServiceLine {
  name: string;
  price: number;
}

export interface Booking {
  id: string;
  /** ISO date, YYYY-MM-DD */
  date: string;
  box: 1 | 2;
  /** minutes from 00:00 */
  start: number;
  duration: number;
  car: string;
  carType: string;
  /** Exact class chosen from Cars Base, kept for correct later price edits. */
  cls?: 1 | 2 | 3 | 4;
  /** 10 digits after +7 */
  phone?: string;
  source: BookingSource;
  packageName: string;
  services: ServiceLine[];
  wash: WashStatus;
  /** Client confirmed the visit (call before start for site/admin bookings). */
  confirmed: boolean;
  payment: PaymentStatus;
  paymentMethod?: PaymentMethod;
  /** Washer who took the order — chosen when the money is accepted. */
  washer?: string;
  /** Bonuses the app client chose to pay with (1 bonus = 1 ₽), already off the money total. */
  bonus?: number;
  /** Optional parking compensation in rubles: 0 or 100, already off the money total. */
  parking?: number;
  /** Discount in rubles typed at payment: off the money total, but not off the washer's 30% base. */
  discount?: number;
  /** Minutes the wash really took, set when it is finished. */
  washMinutes?: number;
  /** Planned length when an early finish shortened the booking. */
  plannedDuration?: number;
}

export const SOURCE_LABEL: Record<BookingSource, string> = {
  site: "Сайт",
  app: "Приложение",
  admin: "Администратор",
};

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  terminal: "Терминал",
  cash: "Наличные",
  app: "В приложении",
};

/** Who is looking at the CRM: the manager runs the day, the owner also sees the money. */
export type CrmRole = "admin" | "owner";
