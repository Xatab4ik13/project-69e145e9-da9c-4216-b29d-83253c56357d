-- Контакт можно исправить отдельно от услуг; ручной класс закрепляется за машиной клиента.
alter table client_cars add column class_override boolean not null default false;

-- Компенсация паркинга фиксированная: либо 0, либо 100 рублей.
alter table bookings add column parking_compensation int not null default 0;
alter table bookings add constraint bookings_parking_compensation_check check (parking_compensation in (0, 100));
