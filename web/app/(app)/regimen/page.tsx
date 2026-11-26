import { ChartEmbed } from "@/components/charts/chart-embed";
import { LineChart } from "@/components/line-chart";
import { MarketMap } from "@/components/market-map";
import { Segmented } from "@/components/ui/data";
import { RegimeBadge, Section, Stat, Table, Td } from "@/components/ui-bits";
import * as data from "@/lib/data";
import { addDays, date, dateShort, num, pct } from "@/lib/format";
import { marketMap } from "@/lib/universe";
import { relative } from "@/lib/regime";

const SECTORS: [string, string][] = [
  ["XLK", "Tecnología"],
  ["XLV", "Salud"],
  ["XLF", "Financiero"],
  ["XLY", "Consumo discrecional"],
  ["XLP", "Consumo básico"],
  ["XLI", "Industria"],
  ["XLE", "Energía"],
  ["XLU", "Utilities"],
  ["XLB", "Materiales"],
  ["XLC", "Comunicaciones"],
  ["XLRE", "Inmobiliario"],
];
const MAP_PERIODS = [
  { key: "1s", label: "1 semana", sessions: 5 },
  { key: "1m", label: "1 mes", sessions: 21 },
  { key: "3m", label: "3 meses", sessions: 63 },
] as const;

export const metadata = { title: "Régimen" };

export default async function RegimePage({ searchParams }: PageProps<"/regimen">) {
  const sp = await searchParams;
  const mp = MAP_PERIODS.find((p) => p.key === sp.mapa) ?? MAP_PERIODS[0];
  const today = new Date().toISOString().slice(0, 10);
  const from = addDays(today, -3 * 365 - 10);
  const [hist, px, mac] = await Promise.all([
    data.regimeHistory(),
    data.closes(["SPY", "RSP", ...SECTORS.map(([s]) => s)], from),
    data.macro(["T10Y2Y", "BAMLH0A0HYM2", "VIXCLS", "NFCI", "ICSA", "T10Y3M", "DFII10", "SAHMREALTIME"], from),
  ]);
  const spy = px.SPY ?? [];
  const last = hist[hist.length - 1];
  const rows = SECTORS.map(([s, name]) => {
    const c = px[s] ?? [];
    return { s, name, r13: relative(c, spy, 63), r26: relative(c, spy, 126), r52: relative(c, spy, 252) };
  }).sort((a, b) => (b.r13 ?? -9) - (a.r13 ?? -9));
  const lastMacro = (k: string) => mac[k]?.[mac[k].length - 1];
  const icsa = (mac.ICSA ?? []).slice(-4);
  const claims4 = icsa.length === 4 ? icsa.reduce((a, x) => a + x.value, 0) / 4 : null;

  const days = await data.sessions(today, mp.sessions + 1);
  const [d1, d0] = [days[0], days[days.length - 1]];
  const [tickers, c1, c0] = await Promise.all([data.allTickers(), d1 ? data.closesOnSession(d1) : Promise.resolve({} as Record<string, number>), d0 ? data.closesOnSession(d0) : Promise.resolve({} as Record<string, number>)]);
  const map = marketMap(tickers.map((t) => ({ symbol: t.symbol, sector: t.gics_sector })), c0, c1);

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-[28px] leading-tight font-light tracking-tight">Régimen de mercado</h1>
        {last && <RegimeBadge state={last.state} />}
        {last && <span className="text-muted-foreground text-sm">semana del {dateShort(last.as_of)}</span>}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Breadth200" value={pct(last?.breadth ?? null)} />
        <Stat label="VIX / VIX3M (5 s.)" value={num(last?.vix_ratio ?? null, 3)} />
        <Stat label="Curva 10a − 2a" value={`${num(lastMacro("T10Y2Y")?.value ?? null, 2)} pp`} hint={dateShort(lastMacro("T10Y2Y")?.date, false)} />
        <Stat label="Diferencial high yield" value={`${num(lastMacro("BAMLH0A0HYM2")?.value ?? null, 2)} pp`} hint={dateShort(lastMacro("BAMLH0A0HYM2")?.date, false)} />
        <Stat label="VIX" value={num(lastMacro("VIXCLS")?.value ?? null, 1)} />
      </div>

      <Section title="Condiciones financieras y ciclo (FRED)">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Stat label="Condiciones financieras (NFCI)" value={num(lastMacro("NFCI")?.value ?? null, 2)} hint={`${(lastMacro("NFCI")?.value ?? 0) < 0 ? "más laxas" : "más tensas"} que la media · ${dateShort(lastMacro("NFCI")?.date, false)}`} />
          <Stat label="Peticiones de paro (semana)" value={num(lastMacro("ICSA")?.value ?? null, 0)} hint={claims4 !== null ? `media 4 semanas ${num(claims4, 0)} · ${dateShort(lastMacro("ICSA")?.date, false)}` : undefined} />
          <Stat label="Curva 10a − 3m" value={`${num(lastMacro("T10Y3M")?.value ?? null, 2)} pp`} hint={(lastMacro("T10Y3M")?.value ?? 0) < 0 ? "invertida" : "positiva"} />
          <Stat label="Tipo real a 10 años (TIPS)" value={`${num(lastMacro("DFII10")?.value ?? null, 2)} %`} hint={dateShort(lastMacro("DFII10")?.date, false)} />
          <Stat label="Indicador de Sahm" value={`${num(lastMacro("SAHMREALTIME")?.value ?? null, 2)} pp`} hint={(lastMacro("SAHMREALTIME")?.value ?? 0) >= 0.5 ? "≥ 0,5: señal histórica de recesión" : "< 0,5: sin señal de recesión"} />
        </div>
        <p className="text-muted-foreground text-xs">Contexto macro, no forma parte de las reglas. NFCI &lt; 0: crédito y mercados más holgados que la media desde 1971. Sahm: subida de la media de 3 meses del paro sobre su mínimo de 12 meses.</p>
      </Section>

      <Section title="Mapa del mercado" aside={d0 && d1 ? <span>{dateShort(d0, false)} – {dateShort(d1, false)}</span> : undefined}>
        <Segmented label="Periodo del mapa" active={mp.key} items={MAP_PERIODS.map((p) => ({ key: p.key, label: p.label, href: `/regimen?mapa=${p.key}` }))} />
        <MarketMap sectors={map} />
        <p className="text-muted-foreground text-xs">Cada casilla es una empresa del S&amp;P 500; la intensidad del color crece con el tamaño del movimiento. Informativo: el radar no lo usa.</p>
      </Section>

      <Section title="SPY frente a su SMA200 (R1)">
        <ChartEmbed symbol="SPY" name="SPDR S&P 500 ETF" params={sp} defaultInd={["sma50", "sma200", "rsi"]} />
      </Section>

      <Section title="Historial del régimen (semanal)">
        <LineChart lines={[{ title: "Breadth200 %", color: "ink", points: hist.flatMap((h) => (h.breadth === null ? [] : [{ date: h.as_of, value: 100 * h.breadth }])) }]} levels={[25, 40, 60]} height={200} />
        <Table head={["Semana", "Estado", "SPY", "SMA200", "Breadth200", "VIX/VIX3M"]} empty="Sin semanas publicadas.">
          {[...hist].reverse().slice(0, 26).map((h) => (
            <tr key={h.as_of}>
              <Td>{date(h.as_of)}</Td>
              <Td><RegimeBadge state={h.state} /></Td>
              <Td>{num(h.spy_close)}</Td>
              <Td>{num(h.spy_sma200)}</Td>
              <Td>{pct(h.breadth)}</Td>
              <Td>{num(h.vix_ratio, 3)}</Td>
            </tr>
          ))}
        </Table>
      </Section>

      <Section title="Fuerza relativa sectorial frente a SPY">
        <Table head={["ETF", "Sector", "13 semanas", "26 semanas", "52 semanas"]}>
          {rows.map((r) => (
            <tr key={r.s}>
              <Td>{r.s}</Td>
              <Td>{r.name}</Td>
              {[r.r13, r.r26, r.r52].map((v, i) => (
                <Td key={i} className={v === null ? "" : v >= 0 ? "text-gain" : "text-loss"}>
                  {pct(v)}
                </Td>
              ))}
            </tr>
          ))}
        </Table>
        <p className="text-muted-foreground text-xs">Rentabilidad del ETF menos la del SPY en cada horizonte. Informativo: no forma parte de las reglas de A-1.0.</p>
      </Section>

      <Section title="Crédito y curva (FRED)">
        <LineChart
          lines={[
            { title: "10a − 2a", color: "ink", points: mac.T10Y2Y ?? [] },
            { title: "High yield", color: "muted", points: mac.BAMLH0A0HYM2 ?? [] },
          ]}
          levels={[0]}
          height={220}
        />
      </Section>
    </>
  );
}
