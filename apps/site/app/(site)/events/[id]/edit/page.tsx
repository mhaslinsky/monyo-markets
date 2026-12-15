import { PlayerEventForm } from "../../player-event-form.tsx";

export const metadata = { title: "Edit event · Monyo Markets" };

export default async function EditEventPage({ params }: { params: Promise<{ id: string }> }) {
  return <PlayerEventForm eventId={(await params).id} />;
}
