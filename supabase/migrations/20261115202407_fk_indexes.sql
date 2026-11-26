-- Covering indexes for the foreign keys flagged by the Supabase performance advisor
-- (lint 0001_unindexed_foreign_keys, 2026-11-15; applied the same day). Additive only: no table, column,
-- policy or data changes.

create index if not exists decision_journal_instrument_id_idx
  on public.decision_journal (instrument_id);
create index if not exists decision_journal_position_id_idx
  on public.decision_journal (position_id);
create index if not exists pf_balance_checks_account_id_idx
  on public.pf_balance_checks (account_id);
create index if not exists pf_balance_checks_instrument_id_idx
  on public.pf_balance_checks (instrument_id);
create index if not exists pf_transactions_counter_instrument_id_idx
  on public.pf_transactions (counter_instrument_id);
create index if not exists pf_transactions_fee_instrument_id_idx
  on public.pf_transactions (fee_instrument_id);
create index if not exists pf_transfer_links_in_tx_idx
  on public.pf_transfer_links (in_tx);
create index if not exists signals_run_id_idx
  on public.signals (run_id);
