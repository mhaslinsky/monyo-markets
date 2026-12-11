import type { PatchNote } from "@monyo-markets/site-server";

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });

export function PatchNoteList({ entries }: { entries: readonly PatchNote[] }) {
  const days: { date: string; lines: string[] }[] = [];
  for (const { date, lines } of entries) {
    const day = days.at(-1);
    if (day && day.date === date) day.lines.push(...lines);
    else days.push({ date, lines: [...lines] });
  }
  return <div className="space-y-3">
    {days.map(({ date, lines }) => <div key={date}>
      <time dateTime={date} className="text-sm font-bold text-text">{dateFormat.format(new Date(date))}</time>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-text-2">
        {lines.map(line => <li key={line}>{line}</li>)}
      </ul>
    </div>)}
  </div>;
}
