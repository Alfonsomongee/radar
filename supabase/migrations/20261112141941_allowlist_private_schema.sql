-- Move is_allowed() out of the exposed API schema (security advisor: SECURITY DEFINER
-- callable through /rest/v1/rpc). Policies are recreated against private.is_allowed().
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.is_allowed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.app_allowlist a
    where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function private.is_allowed() from public, anon;
grant execute on function private.is_allowed() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['tickers','constituents_history','prices_daily','fx_daily','runs']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_read_allowed', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using ((select private.is_allowed()))',
      t || '_read_allowed', t);
  end loop;
end $$;

drop function public.is_allowed();
