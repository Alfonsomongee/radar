-- Example target allocation of the core (scope 'nucleo', weights add up to 100 %).
-- Idempotent: re-running it only refreshes the same (scope, scope_id, valid_from) rows.
insert into public.pf_target_allocation (scope, scope_id, target_pct, valid_from)
select 'nucleo', i.id::text, t.pct, date '2026-01-01'
from (values
  ('XX0000000001', 80.0),  -- Global Developed Index Fund (Ejemplo)
  ('XX0000000002', 10.0),  -- Emerging Markets Index Fund (Ejemplo)
  ('XX0000000003', 10.0)   -- Global Small-Cap Index Fund (Ejemplo)
) as t(isin, pct)
join public.pf_instruments i on i.isin = t.isin
on conflict (scope, scope_id, valid_from) do update set target_pct = excluded.target_pct;
