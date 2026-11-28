-- Optional MLS number or listing link, given by the buyer when ordering. The report writer
-- uses it to research the property's location for the Property Description.
-- Run after Step 10, in the Supabase SQL editor, BEFORE the website update that adds the
-- field is merged. Safe to run twice.

alter table orders add column if not exists listing text;

-- The listing is erased with the buyer's other details when the order reaches its retention date.
create or replace function erase_order_personal_data(p_order_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if retention_stage(p_order_id) <> 'all' then
    return false;
  end if;
  perform set_config('cwg.erasing', 'on', true);
  update orders set
    buyer_name = '[erased]',
    buyer_email = 'erased@invalid',
    buyer_phone = null,
    property_address = '[erased]',
    unit_number = null,
    strata_plan = null,
    notes = null,
    listing = null,
    personal_data_purged_at = now()
  where id = p_order_id;
  update outbound_emails set to_email = 'erased@invalid', last_error = null where order_id = p_order_id;
  update order_events set detail = detail - 'to' - 'email' - 'note' - 'lines'
  where order_id = p_order_id and (detail ? 'to' or detail ? 'email' or detail ? 'note' or detail ? 'lines');
  perform set_config('cwg.erasing', 'off', true);
  return true;
end;
$$;

revoke execute on function erase_order_personal_data(uuid) from public, anon, authenticated;
grant execute on function erase_order_personal_data(uuid) to service_role;

-- Check: should return one row named listing.
select column_name from information_schema.columns where table_name = 'orders' and column_name = 'listing';
