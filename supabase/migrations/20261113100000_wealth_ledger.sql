-- Wealth module (Patrimonio), P1: accounts, instruments, immutable-ish ledger, links, prices,
-- snapshots, targets, balance checks, import batches and audit log (docs/PORTFOLIO.md §5).
-- RLS: only the allowlisted user (private.is_allowed()). Nothing here touches the radar tables.
-- Ledger rule: balances are never stored; they are derived from pf_transactions. Transactions can
-- be inserted from the web, but UPDATE/DELETE only go through the pf_update_transaction /
-- pf_delete_transaction functions, which require a reason and leave a trail in pf_audit_log.

create table public.pf_accounts (
  id uuid primary key default gen_random_uuid(),
  entity text not null,
  name text not null,
  kind text not null check (kind in ('broker', 'banco', 'exchange', 'wallet', 'radar')),
  currency text not null default 'EUR',
  bucket text not null check (bucket in ('vida', 'medio', 'largo')),
  status text not null default 'active' check (status in ('active', 'closed', 'to_confirm')),
  notes text,
  created_at timestamptz not null default now(),
  unique (entity, name)
);

create table public.pf_instruments (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('fondo', 'accion', 'etf', 'cripto', 'efectivo')),
  isin text,
  ticker text,
  coingecko_id text,
  name text not null,
  currency text not null default 'EUR',
  price_source text not null default 'manual'
    check (price_source in ('alpaca', 'coingecko', 'nav_gestora', 'manual', 'none')),
  analyzer_profile text not null default 'libre' check (analyzer_profile in ('nucleo', 'radar', 'libre')),
  sp500 boolean not null default false,
  created_at timestamptz not null default now(),
  unique (isin),
  unique (coingecko_id)
);
create unique index pf_instruments_ticker_kind on public.pf_instruments (kind, ticker) where ticker is not null;

create table public.pf_transactions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.pf_accounts (id),
  type text not null check (type in (
    'compra', 'venta', 'aportacion', 'retirada', 'nomina_entrada', 'dividendo', 'interes',
    'retencion', 'comision', 'traspaso_salida', 'traspaso_entrada', 'envio', 'recepcion',
    'recompensa', 'staking', 'airdrop', 'permuta', 'ajuste')),
  occurred_at timestamptz not null,
  occurred_tz text not null default 'Europe/Madrid',
  instrument_id uuid not null references public.pf_instruments (id),
  quantity numeric(38, 18) not null check (quantity <> 0),            -- signed: + enters the account
  price numeric(38, 18) check (price is null or price >= 0),
  price_ccy text,
  counter_instrument_id uuid references public.pf_instruments (id),
  counter_quantity numeric(38, 18),                                   -- signed, opposite to quantity in trades
  fee numeric(38, 18) not null default 0 check (fee >= 0),
  fee_instrument_id uuid references public.pf_instruments (id),
  withholding_eur numeric(20, 8) not null default 0 check (withholding_eur >= 0),
  fx_eur numeric(20, 10) check (fx_eur is null or fx_eur > 0),        -- EUR per unit of price_ccy on the day
  value_eur numeric(20, 8),
  value_source text,                                                  -- trade | ecb | coingecko:<id>:<date> | estimado | manual
  source text not null,
  source_id text not null,
  status text not null default 'ok' check (status in ('ok', 'revisar')),
  review_reason text,
  adjust_reason text,
  notes text,
  created_at timestamptz not null default now(),
  created_by text,
  unique (source, source_id),
  -- cash received/paid is stored NET of what the platform already withheld; withholding_eur is informational
  constraint pf_tx_counter_pair check ((counter_instrument_id is null) = (counter_quantity is null)),
  constraint pf_tx_fee_pair check (fee = 0 or fee_instrument_id is not null),
  constraint pf_tx_adjust_reason check (type <> 'ajuste' or coalesce(btrim(adjust_reason), '') <> ''),
  constraint pf_tx_sign check (
    case type
      when 'compra' then quantity > 0 and counter_quantity is not null and counter_quantity < 0
      when 'venta' then quantity < 0 and counter_quantity is not null and counter_quantity > 0
      when 'permuta' then counter_quantity is not null and sign(quantity) = -sign(counter_quantity)
      when 'aportacion' then quantity > 0
      when 'nomina_entrada' then quantity > 0
      when 'dividendo' then quantity > 0
      when 'interes' then quantity > 0
      when 'recompensa' then quantity > 0
      when 'staking' then quantity > 0
      when 'airdrop' then quantity > 0
      when 'recepcion' then quantity > 0
      when 'traspaso_entrada' then quantity > 0
      when 'retirada' then quantity < 0
      when 'envio' then quantity < 0
      when 'traspaso_salida' then quantity < 0
      when 'comision' then quantity < 0
      when 'retencion' then quantity < 0
      else true
    end)
);
create index pf_tx_account_time on public.pf_transactions (account_id, occurred_at);
create index pf_tx_instrument_time on public.pf_transactions (instrument_id, occurred_at);

create table public.pf_transfer_links (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('own_transfer', 'fund_switch')),
  out_tx uuid not null references public.pf_transactions (id),
  in_tx uuid references public.pf_transactions (id),
  quantity_out numeric(38, 18) not null,
  quantity_in numeric(38, 18),
  status text not null check (status in ('confirmed', 'proposed', 'unmatched')),
  matched_by text check (matched_by in ('txid', 'amount_window', 'manual')),
  txid text,
  network_fee numeric(38, 18) not null default 0,
  notes text,
  created_at timestamptz not null default now(),
  unique (out_tx)
);

create table public.pf_prices (
  instrument_id uuid not null references public.pf_instruments (id),
  date date not null,
  price numeric(38, 18) not null check (price > 0),
  currency text not null,
  source text not null,
  fetched_at timestamptz not null default now(),
  is_stale boolean not null default false,
  primary key (instrument_id, date)
);

create table public.pf_snapshots (
  date date not null,
  scope text not null check (scope in ('total', 'account', 'bucket', 'instrument', 'type', 'currency')),
  scope_id text not null,
  value_eur numeric(20, 8) not null,
  invested_eur numeric(20, 8) not null default 0,
  net_flow_eur numeric(20, 8) not null default 0,
  primary key (date, scope, scope_id)
);

create table public.pf_target_allocation (
  scope text not null check (scope in ('instrument', 'bucket', 'type')),
  scope_id text not null,
  target_pct numeric(7, 4) not null check (target_pct >= 0 and target_pct <= 100),
  valid_from date not null,
  primary key (scope, scope_id, valid_from)
);

create table public.pf_balance_checks (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.pf_accounts (id),
  instrument_id uuid not null references public.pf_instruments (id),
  as_of date not null,
  reported_quantity numeric(38, 18) not null,
  source text,
  notes text,
  created_at timestamptz not null default now()
);

create table public.pf_import_batches (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  file_sha256 text not null,
  status text not null default 'staged' check (status in ('staged', 'committed', 'discarded')),
  rows jsonb not null default '[]',            -- normalised rows only: no IBAN, address or third-party card data
  created_at timestamptz not null default now(),
  unique (source, file_sha256)
);

create table public.pf_audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  table_name text not null,
  row_id uuid not null,
  action text not null check (action in ('update', 'delete')),
  old jsonb,
  new jsonb,
  reason text not null
);

-- Audit trail: every UPDATE/DELETE of the ledger needs a reason (set by the RPC functions below).
create function public.pf_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text := nullif(btrim(coalesce(current_setting('app.audit_reason', true), '')), '');
begin
  if r is null then
    raise exception 'pf_transactions: UPDATE/DELETE requires a reason (use pf_update_transaction / pf_delete_transaction)';
  end if;
  insert into public.pf_audit_log (table_name, row_id, action, old, new, reason)
  values (tg_table_name, old.id, lower(tg_op), to_jsonb(old),
          case when tg_op = 'UPDATE' then to_jsonb(new) end, r);
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create trigger pf_transactions_audit before update or delete on public.pf_transactions
  for each row execute function public.pf_audit();

create function public.pf_update_transaction(p_id uuid, p_patch jsonb, p_reason text) returns void
language plpgsql security invoker set search_path = public as $$
begin
  if not (select private.is_allowed()) then raise exception 'not allowed'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'reason required'; end if;
  perform set_config('app.audit_reason', p_reason, true);
  update public.pf_transactions t set
    account_id = coalesce((p_patch ->> 'account_id')::uuid, t.account_id),
    occurred_at = coalesce((p_patch ->> 'occurred_at')::timestamptz, t.occurred_at),
    occurred_tz = coalesce(p_patch ->> 'occurred_tz', t.occurred_tz),
    quantity = coalesce((p_patch ->> 'quantity')::numeric, t.quantity),
    price = case when p_patch ? 'price' then (p_patch ->> 'price')::numeric else t.price end,
    price_ccy = case when p_patch ? 'price_ccy' then p_patch ->> 'price_ccy' else t.price_ccy end,
    counter_quantity = case when p_patch ? 'counter_quantity' then (p_patch ->> 'counter_quantity')::numeric else t.counter_quantity end,
    fee = coalesce((p_patch ->> 'fee')::numeric, t.fee),
    fx_eur = case when p_patch ? 'fx_eur' then (p_patch ->> 'fx_eur')::numeric else t.fx_eur end,
    value_eur = case when p_patch ? 'value_eur' then (p_patch ->> 'value_eur')::numeric else t.value_eur end,
    value_source = case when p_patch ? 'value_source' then p_patch ->> 'value_source' else t.value_source end,
    status = coalesce(p_patch ->> 'status', t.status),
    review_reason = case when p_patch ? 'review_reason' then p_patch ->> 'review_reason' else t.review_reason end,
    notes = case when p_patch ? 'notes' then p_patch ->> 'notes' else t.notes end
  where t.id = p_id;
  if not found then raise exception 'transaction not found'; end if;
end $$;

create function public.pf_delete_transaction(p_id uuid, p_reason text) returns void
language plpgsql security invoker set search_path = public as $$
begin
  if not (select private.is_allowed()) then raise exception 'not allowed'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'reason required'; end if;
  perform set_config('app.audit_reason', p_reason, true);
  delete from public.pf_transactions where id = p_id;
  if not found then raise exception 'transaction not found'; end if;
end $$;

-- RLS: one policy per table for the allowlisted user; the ledger is insert/select only.
do $$
declare t text;
begin
  foreach t in array array['pf_accounts', 'pf_instruments', 'pf_transactions', 'pf_transfer_links',
    'pf_prices', 'pf_snapshots', 'pf_target_allocation', 'pf_balance_checks', 'pf_import_batches',
    'pf_audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.is_allowed()))',
      t || '_read', t);
  end loop;
  foreach t in array array['pf_accounts', 'pf_instruments', 'pf_transactions', 'pf_transfer_links',
    'pf_prices', 'pf_snapshots', 'pf_target_allocation', 'pf_balance_checks', 'pf_import_batches'] loop
    execute format('create policy %I on public.%I for insert to authenticated with check ((select private.is_allowed()))',
      t || '_insert', t);
  end loop;
  foreach t in array array['pf_accounts', 'pf_instruments', 'pf_transfer_links', 'pf_prices',
    'pf_snapshots', 'pf_target_allocation', 'pf_balance_checks', 'pf_import_batches'] loop
    execute format('create policy %I on public.%I for update to authenticated using ((select private.is_allowed())) with check ((select private.is_allowed()))',
      t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select private.is_allowed()))',
      t || '_delete', t);
  end loop;
  -- ledger UPDATE/DELETE: only through the RPC functions (security invoker => these policies apply)
  execute 'create policy pf_transactions_update on public.pf_transactions for update to authenticated using ((select private.is_allowed())) with check ((select private.is_allowed()))';
  execute 'create policy pf_transactions_delete on public.pf_transactions for delete to authenticated using ((select private.is_allowed()))';
end $$;

grant select, insert on public.pf_transactions to authenticated;
grant select, insert, update, delete on public.pf_accounts, public.pf_instruments,
  public.pf_transfer_links, public.pf_prices, public.pf_snapshots, public.pf_target_allocation,
  public.pf_balance_checks, public.pf_import_batches to authenticated;
grant select on public.pf_audit_log to authenticated;
grant update, delete on public.pf_transactions to authenticated;  -- reachable only with app.audit_reason (trigger)
grant execute on function public.pf_update_transaction(uuid, jsonb, text), public.pf_delete_transaction(uuid, text) to authenticated;
