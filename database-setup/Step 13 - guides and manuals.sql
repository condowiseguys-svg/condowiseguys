-- Selling the Strata Maintenance Manual, Strata Council Guide and Component Replacement Log Book,
-- and sending free gift copies to Brian's depreciation report clients.
--   * product_orders: one row per purchase or gift. The download_token is the private part of the
--     buyer's download link. Rows are business records (amounts, dates, licence holder) and are kept.
--   * The files themselves go in the private "product-files" storage bucket (created below). Brian
--     uploads them at /admin/products. Nothing in that bucket has a public address.
-- Run after Step 12, in the Supabase SQL editor, BEFORE the website update that adds the shop is
-- merged. Safe to run twice.

create table if not exists product_orders (
  id uuid primary key default gen_random_uuid(),
  product_id text not null,
  licence text not null check (licence in ('strata', 'firm')),
  licensee text not null,
  buyer_name text not null,
  buyer_email text not null,
  amount_cents integer not null default 0,
  status text not null default 'pending_payment'
    check (status in ('pending_payment', 'paid', 'cancelled', 'refunded', 'revoked')),
  gift boolean not null default false,
  gift_note text,
  stripe_session_id text,
  stripe_payment_intent text,
  download_token uuid not null default gen_random_uuid(),
  downloads_until timestamptz,
  download_count integer not null default 0,
  last_download_at timestamptz,
  paid_at timestamptz,
  refunded_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists product_orders_session_idx on product_orders (stripe_session_id);
create index if not exists product_orders_payment_intent_idx on product_orders (stripe_payment_intent);
create index if not exists product_orders_email_idx on product_orders (lower(buyer_email));
create index if not exists product_orders_created_idx on product_orders (created_at desc);

-- Only the website's server (service role) can read or change these rows.
alter table product_orders enable row level security;

-- Counts one download and returns true, or returns false when the link is used up or expired.
-- Done in one statement so two clicks at once can't both get past the limit.
create or replace function use_product_download(p_id uuid, p_token uuid, p_limit integer) returns boolean
language sql security definer set search_path = public as $$
  with hit as (
    update product_orders
       set download_count = download_count + 1, last_download_at = now()
     where id = p_id and download_token = p_token and status = 'paid'
       and download_count < p_limit
       and (downloads_until is null or downloads_until > now())
    returning 1
  )
  select exists (select 1 from hit);
$$;
revoke execute on function use_product_download(uuid, uuid, integer) from public, anon, authenticated;

-- The private bucket for the files people buy.
insert into storage.buckets (id, name, public)
values ('product-files', 'product-files', false)
on conflict (id) do update set public = false;

-- Check: should return one row for the table and one for the bucket.
select 'table' as what, count(*) from information_schema.tables where table_name = 'product_orders'
union all
select 'bucket', count(*) from storage.buckets where id = 'product-files' and public = false;
