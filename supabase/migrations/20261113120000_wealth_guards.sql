-- Wealth module guards (P1 close-out).
-- 1. Fund switches (traspaso, art. 94 LIRPF) only exist between FUNDS: never an ETF, share or crypto.
-- 2. Transfer links must pair the right transaction types.
-- 3. pf_target_allocation scopes are 'nucleo' (weights of the core funds, sum 100) | 'bucket' | 'type'.

create function public.pf_check_switch_kind() returns trigger
language plpgsql set search_path = public as $$
declare k text;
begin
  if new.type in ('traspaso_salida', 'traspaso_entrada') then
    select kind into k from public.pf_instruments where id = new.instrument_id;
    if k is distinct from 'fondo' then
      raise exception 'pf_transactions: % only applies to mutual funds (kind=fondo), not %; an ETF is taxed like a share: record a sale and a purchase', new.type, coalesce(k, 'unknown');
    end if;
  end if;
  return new;
end $$;

create trigger pf_transactions_switch_kind before insert or update on public.pf_transactions
  for each row execute function public.pf_check_switch_kind();

create function public.pf_check_link_types() returns trigger
language plpgsql set search_path = public as $$
declare t_out text; t_in text;
begin
  select type into t_out from public.pf_transactions where id = new.out_tx;
  if new.in_tx is not null then
    select type into t_in from public.pf_transactions where id = new.in_tx;
  end if;
  if new.kind = 'fund_switch' and (t_out is distinct from 'traspaso_salida' or (new.in_tx is not null and t_in is distinct from 'traspaso_entrada')) then
    raise exception 'pf_transfer_links: a fund_switch pairs traspaso_salida with traspaso_entrada';
  end if;
  if new.kind = 'own_transfer' and (t_out is distinct from 'envio' or (new.in_tx is not null and t_in is distinct from 'recepcion')) then
    raise exception 'pf_transfer_links: an own_transfer pairs envio with recepcion';
  end if;
  return new;
end $$;

create trigger pf_transfer_links_types before insert or update on public.pf_transfer_links
  for each row execute function public.pf_check_link_types();

-- Target allocation: the table is empty at this point, so the scope rename is safe.
do $$
declare c text;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.pf_target_allocation'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%scope%' loop
    execute format('alter table public.pf_target_allocation drop constraint %I', c);
  end loop;
end $$;
update public.pf_target_allocation set scope = 'nucleo' where scope = 'instrument';
alter table public.pf_target_allocation add constraint pf_target_scope check (scope in ('nucleo', 'bucket', 'type'));
