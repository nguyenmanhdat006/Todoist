-- Thời khóa biểu cá nhân: lịch học, lịch thi và ca làm của từng người dùng.
-- Riêng cho mỗi người (không thuộc bảng / dự án nào) nên hiện ở mọi nơi và không đi qua đồng bộ bảng.
--   repeat = true : lặp hằng tuần vào các thứ trong weekdays (0 = thứ Hai … 6 = Chủ nhật), từ start_date tới end_date,
--                   parity chọn mọi tuần / tuần lẻ / tuần chẵn (đếm từ tuần chứa start_date là tuần 1)
--   repeat = false: một buổi duy nhất vào start_date (end_date = start_date)
-- Giờ lưu dạng "HH:MM" theo giờ địa phương của người dùng.

create table timetable_entries (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(id) on delete cascade,
  kind       text not null check (kind in ('class', 'exam', 'work')),
  title      text not null,
  location   text not null default '',
  note       text not null default '',
  repeat     boolean not null default false,
  weekdays   smallint[] not null default '{}',
  start_date date not null,
  end_date   date not null,
  start_time text not null check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time   text not null check (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  parity     text not null default 'all' check (parity in ('all', 'odd', 'even')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_time > start_time),
  check (end_date >= start_date)
);
create index timetable_entries_user_idx on timetable_entries(user_id, start_date);
