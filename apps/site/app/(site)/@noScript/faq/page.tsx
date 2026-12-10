import { FaqView } from "../../faq/faq-view.tsx";

export default function FaqFallback() {
  return <noscript><FaqView noScript /></noscript>;
}
