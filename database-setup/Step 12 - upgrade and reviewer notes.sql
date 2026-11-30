-- 1. Standard-to-Expert upgrade: the buyer pays the difference after ordering, and the Standard
--    fee is credited. These columns record the upgrade payment separately from the original one.
-- 2. Reviewer's notes: Brian's own notes, shown in a box in the Expert report.
-- Run after Step 11, in the Supabase SQL editor, BEFORE the website update that adds the
-- upgrade is merged. Safe to run twice.

alter table orders add column if not exists upgrade_session_id text;
alter table orders add column if not exists upgrade_payment_intent text;
alter table orders add column if not exists upgrade_amount_cents integer;
alter table orders add column if not exists upgraded_at timestamptz;
alter table orders add column if not exists reviewer_notes text;

create index if not exists orders_upgrade_payment_intent_idx on orders (upgrade_payment_intent);

-- Check: should return five rows.
select column_name from information_schema.columns
where table_name = 'orders' and column_name in ('upgrade_session_id', 'upgrade_payment_intent', 'upgrade_amount_cents', 'upgraded_at', 'reviewer_notes');
