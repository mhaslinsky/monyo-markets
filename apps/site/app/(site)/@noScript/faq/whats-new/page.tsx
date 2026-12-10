import { whatsNewPath } from "../../../../site-route.ts";
import { FaqView } from "../../../faq/faq-view.tsx";

export default function WhatsNewFallback() {
  return <noscript><FaqView path={whatsNewPath} noScript /></noscript>;
}
