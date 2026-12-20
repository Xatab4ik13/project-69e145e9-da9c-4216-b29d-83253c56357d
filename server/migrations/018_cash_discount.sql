-- Скидка в рублях на этапе оплаты: уменьшает сумму клиента, но не базу зарплаты мойщика.
alter table bookings add column discount int not null default 0 check (discount >= 0);
-- Момент приёма оплаты: по нему наличные попадают в кассу после последнего пересчёта.
alter table bookings add column paid_at timestamptz;

-- Наличные, взятые из кассы: тот же расход или выплата, с пометкой кто взял и зачем.
alter table finance_ops add column cash boolean not null default false;
alter table finance_ops add column by_login text;
alter table finance_ops add column comment text;

-- Владелец указывает фактический остаток наличных; касса считается от последней записи.
create table cash_counts (
  id uuid primary key default gen_random_uuid(),
  amount numeric(12, 2) not null check (amount >= 0),
  by_login text not null,
  created_at timestamptz not null default now()
);
