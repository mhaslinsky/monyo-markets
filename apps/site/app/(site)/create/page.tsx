import { CREATE_COOKIE, CREATE_SUBMIT_PATH, createActionForm } from "@monyo-markets/site-server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { marketCreation } from "../../../create.ts";
import { readSitePage } from "../../../site-page-request.ts";
import { PageMain } from "../page-main.tsx";
import { resolvePlayer } from "@monyo-markets/contract";
import { CreateForm } from "./create-form.tsx";

export const metadata = { title: "Create a market · Monyo Markets" };

async function MarketForm() {
  const request = await readSitePage();
  if ("error" in request) throw request.error;
  const { config, access } = request;
  if (!config.action || !access) notFound();
  const creation = marketCreation();
  const draft = creation.readDraft(access.session, access.cookies.get(CREATE_COOKIE));
  const { members, profiles } = access.directory;
  const players = [...new Set([...members, ...(draft?.values.excludedIds ?? [])])]
    .filter(id => id !== access.userId && /^[UW][A-Z0-9]{1,31}$/.test(id))
    .map(id => resolvePlayer(id, profiles))
    .sort((left, right) => left.name.localeCompare(right.name));

  return <CreateForm action={CREATE_SUBMIT_PATH} csrf={createActionForm(config).token(access.session)}
    request={draft?.request ?? creation.requestToken(access.session)} creator={resolvePlayer(access.userId, profiles)} players={players} draft={draft} />;
}

export default function CreatePage() {
  return <PageMain>
    <a href="/" className="text-sm font-bold text-text-2">‹ Markets</a>
    <h1 className="h1 mt-3 mb-4">Create a market</h1>
    <Suspense fallback={<p>Loading…</p>}><MarketForm /></Suspense>
  </PageMain>;
}
