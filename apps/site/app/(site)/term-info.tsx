import { glossary, htmlString, termInfo } from "@monyo-markets/site-server/profile-content";
import type { GlossaryTerm } from "@monyo-markets/site-server/profile-content";
import { useId } from "react";

export { glossary };

export function TermInfo({ term, className }: { term: GlossaryTerm; className?: string }) {
  const id = useId();
  return <span className={className} dangerouslySetInnerHTML={{ __html: htmlString(termInfo(term, id)) }} />;
}
