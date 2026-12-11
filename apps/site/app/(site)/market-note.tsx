import { eastern } from "@monyo-markets/contract";
import type { MarketNote } from "@monyo-markets/contract";

export function MarketNoteLine({ note }: { note: MarketNote }) {
  return <p className="my-1 text-[12.5px] leading-snug text-text-2 wrap-anywhere">
    {note.text}{" · "}Updated <time dateTime={note.at}>{`${eastern.format(Date.parse(note.at))} ET`}</time>
  </p>;
}
