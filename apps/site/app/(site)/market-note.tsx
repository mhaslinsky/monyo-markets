import type { MarketNote } from "@monyo-markets/contract";

const updatedTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});

export function MarketNoteLine({ note }: { note: MarketNote }) {
  return <p className="my-1 text-[12.5px] leading-snug text-text-2 wrap-anywhere">
    {note.text}{" · "}<span className="inline-block">
      Updated <time dateTime={note.at}>{`${updatedTime.format(Date.parse(note.at))} ET`}</time>
    </span>
  </p>;
}
