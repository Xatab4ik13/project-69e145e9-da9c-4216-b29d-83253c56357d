-- Actual wash time: when the wash really started and finished (minutes of the day, Moscow time)
-- and the planned length before an early finish shortened the booking.
alter table bookings add column started_min int, add column finished_min int, add column planned_duration int;
