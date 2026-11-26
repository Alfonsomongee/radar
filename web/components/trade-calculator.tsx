"use client";

import { useState } from "react";
import { inputCls } from "@/components/ui-bits";
import { eur, num, pct, usd } from "@/lib/format";
import { R_SCENARIOS, scenarioPrice, tradeResult } from "@/lib/trade-plan";

type Props = { shares: number; buy: number; r: number; eurusd: number | null };

/** What you would earn or lose selling at a given price, and at the R reference points. */
export function TradeCalculator({ shares: s0, buy: b0, r, eurusd }: Props) {
  const [shares, setShares] = useState(String(s0));
  const [buy, setBuy] = useState(String(b0));
  const [sell, setSell] = useState(String(Math.round(scenarioPrice(b0, r, 2) * 100) / 100));
  const [fees, setFees] = useState("2");
  const n = (x: string) => Number(x.replace(",", ".")) || 0;
  const base = { shares: n(shares), buy: n(buy), feesUsd: n(fees), eurusd, r };
  const res = tradeResult({ ...base, sell: n(sell) });
  const field = (label: string, value: string, set: (v: string) => void, hint?: string) => (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <input type="number" step="any" min="0" value={value} onChange={(e) => set(e.target.value)} className={`${inputCls} w-32`} />
      {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
    </label>
  );
  const signed = (v: number | null, f: (x: number) => string) => (v === null ? "—" : `${v >= 0 ? "+" : "−"}${f(Math.abs(v))}`);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start gap-3">
        {field("Acciones", shares, setShares)}
        {field("Precio de compra (USD)", buy, setBuy, "la activación si no la sabes")}
        {field("Precio de venta (USD)", sell, setSell, "ejemplo: +2R; no hay objetivo fijo")}
        {field("Comisiones totales (USD)", fees, setFees, "compra + venta")}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div>
          <div className="text-muted-foreground text-[13px]">Inviertes</div>
          <div className="tabular-nums">{usd(res.costUsd, 0)}</div>
          {eurusd ? <div className="text-muted-foreground text-xs">{eur(res.costUsd / eurusd)}</div> : null}
        </div>
        <div>
          <div className="text-muted-foreground text-[13px]">Ganancia neta</div>
          <div className={`tabular-nums ${res.netUsd >= 0 ? "text-gain" : "text-loss"}`}>{signed(res.netUsd, (x) => usd(x, 0))}</div>
          <div className="text-muted-foreground text-xs">{signed(res.netEur, (x) => eur(x))}</div>
        </div>
        <div>
          <div className="text-muted-foreground text-[13px]">Rentabilidad</div>
          <div className="tabular-nums">{signed(res.ret, (x) => pct(x))}</div>
        </div>
        <div>
          <div className="text-muted-foreground text-[13px]">En R</div>
          <div className="tabular-nums">{res.rMultiple === null ? "—" : `${num(res.rMultiple, 2)} R`}</div>
        </div>
      </div>
      <table className="w-full text-sm">
        <thead className="text-muted-foreground text-left text-xs">
          <tr>
            <th className="py-1 font-normal">Escenario</th>
            <th className="py-1 font-normal">Venta</th>
            <th className="py-1 font-normal">Neto</th>
            <th className="py-1 font-normal">Rentabilidad</th>
          </tr>
        </thead>
        <tbody>
          {R_SCENARIOS.map((sc) => {
            const p = scenarioPrice(n(buy), r, sc.mult);
            const x = tradeResult({ ...base, sell: p });
            return (
              <tr key={sc.key} className="border-t">
                <td className="py-1.5">{sc.label}</td>
                <td className="py-1.5 tabular-nums">{usd(p)}</td>
                <td className={`py-1.5 tabular-nums ${x.netUsd >= 0 ? "text-gain" : "text-loss"}`}>
                  {signed(x.netUsd, (v) => usd(v, 0))}
                  {x.netEur !== null && <span className="text-muted-foreground text-xs"> · {signed(x.netEur, (v) => eur(v))}</span>}
                </td>
                <td className="py-1.5 tabular-nums">{signed(x.ret, (v) => pct(v))}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-muted-foreground text-xs">
        Sin impuestos. Ganancia en euros al EURUSD de hoy; el resultado real en euros depende también del cambio al vender. La rentabilidad es sobre el dinero invertido (más la comisión de compra).
      </p>
    </div>
  );
}
