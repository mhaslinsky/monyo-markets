import { whatsNewPath } from "../../../site-route.ts";
import { FaqView } from "../faq-view.tsx";

export const metadata = { title: "What's New · Monyo Markets" };

export default function WhatsNewPage() {
  return <FaqView path={whatsNewPath} />;
}
