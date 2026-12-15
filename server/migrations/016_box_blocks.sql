-- Владелец закрывает бокс на часть дня (например, не вышел мойщик): на это время в бокс нельзя записаться.
create table box_blocks (
  id uuid primary key default gen_random_uuid(),
  date text not null check (date ~ '^\d{4}-\d{2}-\d{2}$'),
  box int not null check (box in (1, 2)),
  start_min int not null,
  end_min int not null check (end_min > start_min),
  created_at timestamptz not null default now()
);
create index box_blocks_date_idx on box_blocks(date);
