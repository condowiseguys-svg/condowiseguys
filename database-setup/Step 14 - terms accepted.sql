-- Records the buyer's acceptance of the review terms at checkout: which version of the terms
-- they ticked and when. The terms (documents only, not an appraisal or inspection, liability
-- limited to the fee, for the named buyer only) are in src/lib/site.ts, reviewTerms.
-- Run after Step 13, in the Supabase SQL editor, BEFORE the website update that adds the
-- tick-box is merged. Safe to run twice.

alter table orders add column if not exists terms_version text;
alter table orders add column if not exists terms_accepted_at timestamptz;

-- Check: should return two rows.
select column_name from information_schema.columns
where table_name = 'orders' and column_name in ('terms_version', 'terms_accepted_at');
