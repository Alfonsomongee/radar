import { redirect } from "next/navigation";
import * as data from "@/lib/data";
import { List, ListRow } from "@/components/ui/data";
import { dateShort } from "@/lib/format";

export default async function WeekIndex() {
  const dates = await data.weekDates();
  if (dates.length === 1) redirect(`/semana/${dates[0]}`);
  return (
    <>
      <h1 className="text-[28px] leading-tight font-light tracking-tight">Informes semanales</h1>
      {dates.length === 0 ? (
        <p className="text-muted-foreground text-sm">Todavía no hay semanas publicadas.</p>
      ) : (
        <List>
          {dates.map((d, i) => (
            <ListRow key={d} href={`/semana/${d}`} title={`Semana del ${dateShort(d)}`} meta={i === 0 ? "La última" : undefined} />
          ))}
        </List>
      )}
    </>
  );
}
