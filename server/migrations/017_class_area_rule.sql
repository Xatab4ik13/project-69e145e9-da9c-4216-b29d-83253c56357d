-- Категория кроссоверов теперь считается по площади кузова (порог 29 м²), а не по длине 4800 мм.
-- Сохранённые автоматические категории помечаем как посчитанные по старому правилу (1):
-- сервер после запуска пересчитает их по каталогу. Ручной класс (class_override) не трогаем.
alter table client_cars add column cls_rule smallint not null default 2;
update client_cars set cls_rule = 1 where not class_override;
