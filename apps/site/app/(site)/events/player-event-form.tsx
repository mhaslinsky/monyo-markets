import { eventPath, findEvent } from "@monyo-markets/contract";
import { MANAGE_COOKIE } from "@monyo-markets/site-server";
import { notFound } from "next/navigation.js";
import { playerEvents } from "../../../player-events.ts";
import { readSitePage } from "../../../site-page-request.ts";
import { ShellData } from "../../site-frame.tsx";
import { EventEditor } from "../admin/events.tsx";
import { PageMain } from "../page-main.tsx";

export async function PlayerEventForm({ eventId }: { eventId?: string }) {
  const request = await readSitePage();
  if ("error" in request) throw request.error;
  const { state, access, config, display, now } = request;
  if (!state || !access || !config.action) notFound();
  const event = eventId === undefined ? undefined : findEvent(state, eventId);
  if (eventId !== undefined && (event?.kind !== "event" || event.createdBy !== access.userId)) notFound();
  const route = playerEvents();
  const notice = route.notice(access.session, access.cookies.get(MANAGE_COOKIE), event?.id);
  return <PageMain className="grid max-w-[688px]! gap-4">
    <ShellData display={display} />
    {notice && <p role="status" className="m-0 rounded-xl border border-line bg-surface p-4">{notice}</p>}
    <EventEditor event={event} kind="event" csrf={route.csrf(access.session)} requestId={route.requestId()}
      markets={[]} events={{}} now={now} cancel={event ? eventPath(event.id) : "/"} />
  </PageMain>;
}
