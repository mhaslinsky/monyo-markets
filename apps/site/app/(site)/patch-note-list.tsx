import type { PatchNote } from "@monyo-markets/site-server";

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });

export function PatchNoteList({ entries }: { entries: readonly PatchNote[] }) {
  return <div className="space-y-3">
    {entries.map(({ id, date, lines }) => <div key={id}>
      <time dateTime={date} className="text-sm font-bold text-text">{dateFormat.format(new Date(date))}</time>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-text-2">
        {lines.map(line => <li key={line}>{line}</li>)}
      </ul>
    </div>)}
  </div>;
}
