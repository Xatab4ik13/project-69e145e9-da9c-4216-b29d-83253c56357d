-- Редактирование неоплаченной записи может разрешить пересечение по явному действию администратора.
-- Обычные записи по-прежнему защищены exclusion constraint, а INSERT-триггер не даёт новой записи
-- встать даже на время отредактированной записи с allow_overlap = true.
alter table bookings add column allow_overlap boolean not null default false;
alter table bookings add column cls smallint check (cls in (1, 2, 3, 4));
update bookings b set cls = c.cls from client_cars c
where b.cls is null and c.cls is not null and c.car = b.car
  and c.phone = right(regexp_replace(b.phone, '\D', '', 'g'), 10);

alter table bookings drop constraint bookings_no_overlap;
alter table bookings add constraint bookings_no_overlap exclude using gist (
  date with =,
  box with =,
  int4range(start_min, start_min + duration) with &&
) where (wash <> 'cancelled' and not allow_overlap);

create or replace function bookings_block_insert_overlap() returns trigger as $$
begin
  if new.wash <> 'cancelled' and exists (
    select 1 from bookings b
    where b.date = new.date and b.box = new.box and b.wash <> 'cancelled'
      and int4range(b.start_min, b.start_min + b.duration) && int4range(new.start_min, new.start_min + new.duration)
  ) then
    raise exception 'booking overlaps an existing booking' using errcode = '23P01';
  end if;
  return new;
end;
$$ language plpgsql;

create trigger bookings_block_insert_overlap
before insert on bookings
for each row execute function bookings_block_insert_overlap();
