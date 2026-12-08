import { PageMain } from "../page-main.tsx";
import { WeeklyDropCard } from "../promo-cards.tsx";

export default function LobbyFallback() {
  return <noscript><PageMain><WeeklyDropCard /></PageMain></noscript>;
}
