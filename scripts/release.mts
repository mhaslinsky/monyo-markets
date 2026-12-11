#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import ts from "typescript";

type Run = (command: "git" | "gh", args: string[], input?: string) => string;
type PatchNote = { id: number; lines: string[] };

const repo = "mhaslinsky/monyo-markets";
const patchNotesPath = "packages/site-server/src/patch-notes.ts";
const tagPrefix = "refs/tags/";
const mainRef = "refs/heads/main";
const peeledSuffix = "^{}";

export class CommandError extends Error {
  readonly status: number | null;
  readonly stderr: string;

  constructor(command: string, operation: string, status: number | null, stderr: string, signal?: string | null) {
    super(`${command} ${operation} failed: ${stderr || signal || status}`);
    this.status = status;
    this.stderr = stderr;
  }
}

const runCommand: Run = (command, args, input) => {
  const result = spawnSync(command, args, {
    cwd: resolve(import.meta.dirname, ".."),
    encoding: "utf8",
    input,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new CommandError(command, args[0], result.status, result.stderr.trim(), result.signal);
  }
  return result.stdout.trimEnd();
};

function releaseTag(tags: Iterable<string>, now: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const date = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const prefix = `v${date.year}.${date.month}.${date.day}`;
  let latest = 0n;
  for (const tag of tags) {
    if (tag === prefix && latest === 0n) latest = 1n;
    if (!tag.startsWith(`${prefix}.`)) continue;
    const suffix = tag.slice(prefix.length + 1);
    if (/^[1-9]\d*$/.test(suffix) && BigInt(suffix) > latest) latest = BigInt(suffix);
  }
  return latest === 0n ? prefix : `${prefix}.${latest + 1n}`;
}

async function readPatchNotes(git: (args: string[]) => string, revision: string): Promise<PatchNote[]> {
  if (!git(["ls-tree", "--name-only", revision, "--", patchNotesPath])) return [];
  const source = git(["show", `${revision}:${patchNotesPath}`]);
  const { outputText, diagnostics } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2024 },
    fileName: patchNotesPath,
    reportDiagnostics: true,
  });
  const diagnostic = diagnostics?.find(({ category }) => category === ts.DiagnosticCategory.Error);
  if (diagnostic) {
    throw new Error(`Patch notes at ${revision}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`);
  }
  const { patchNotes } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
  if (!Array.isArray(patchNotes) || !patchNotes.every(note =>
    Number.isSafeInteger(note?.id) && Array.isArray(note.lines) &&
    note.lines.every((line: unknown) => typeof line === "string")
  )) {
    throw new Error(`Invalid patch notes at ${revision}`);
  }
  return patchNotes;
}

function assertClean(git: (args: string[]) => string): void {
  if (git(["--no-optional-locks", "status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=none"])) {
    throw new Error("Commit or stash checkout changes before releasing.");
  }
}

function releaseExists(run: Run, tag: string): boolean {
  try {
    run("gh", ["release", "view", tag, "--repo", repo, "--json", "tagName"]);
    return true;
  } catch (error) {
    if (!(error instanceof CommandError) || error.status !== 1 || error.stderr !== "release not found") throw error;
    // GitHub can also return 404 when the caller cannot read a private repository.
    run("gh", ["release", "list", "--repo", repo, "--limit", "1", "--json", "tagName"]);
    return false;
  }
}

function newPatchLines(current: PatchNote[], previous?: PatchNote[]): string[] {
  if (!previous) return current.slice(0, 10).flatMap(note => note.lines);
  const previousById = new Map(previous.map(note => [note.id, note.lines]));
  return current.flatMap(note => {
    const oldLines = previousById.get(note.id) ?? [];
    const counts = new Map<string, number>();
    for (const line of oldLines) counts.set(line, (counts.get(line) ?? 0) + 1);
    return note.lines.filter(line => {
      const count = counts.get(line) ?? 0;
      if (count === 0) return true;
      counts.set(line, count - 1);
      return false;
    });
  });
}

function localTagExists(git: (args: string[]) => string, tag: string, commit: string): boolean {
  const ref = `${tagPrefix}${tag}`;
  const row = git(["for-each-ref", "--format=%(refname) %(objecttype) %(*objectname)", ref])
    .split("\n").find(line => line.startsWith(`${ref} `));
  if (!row) return false;
  const [, type, target] = row.split(" ");
  if (type !== "tag" || target !== commit) {
    throw new Error(`Local tag ${tag} conflicts with ${commit}. Inspect it before retrying.`);
  }
  return true;
}

function pushTag(git: (args: string[]) => string, tag: string, commit: string, existsLocally: boolean): void {
  if (!existsLocally) git(["tag", "-a", "--no-sign", "-m", `Release ${tag}`, tag, commit]);
  const tagRef = `${tagPrefix}${tag}`;
  try {
    git(["push", "--no-follow-tags", "origin", `${tagRef}:${tagRef}`]);
  } catch (error) {
    throw new Error(`Git push failed. Local tag ${tag} remains. If the tag did not reach origin, delete it with git tag -d ${tag} to retry. ${String(error)}`);
  }
}

export async function runRelease(args: string[], run: Run, now: Date): Promise<string> {
  const [revision, flag] = args;
  if (!revision || revision.startsWith("-") || args.length > 2 || (flag !== undefined && flag !== "--dry-run")) {
    throw new Error("Usage: scripts/release.mts <sha> [--dry-run]");
  }

  const git = (gitArgs: string[]) => run("git", gitArgs);
  assertClean(git);
  const commit = git(["rev-parse", "--verify", "--end-of-options", `${revision}^{commit}`]);
  const remoteRefs = new Map(git(["ls-remote", "origin", mainRef, `${tagPrefix}v*`])
    .split("\n").filter(Boolean).map(row => {
      const [object, ref] = row.split("\t");
      return [ref, object];
    }));
  const main = remoteRefs.get(mainRef);
  if (!main) throw new Error("origin/main is missing.");
  if (git(["merge-base", commit, main]) !== commit) {
    throw new Error(`${revision} is not on origin/main.`);
  }

  const remoteTags = new Map([...remoteRefs]
    .filter(([ref]) => ref.startsWith(tagPrefix) && !ref.endsWith(peeledSuffix))
    .map(([ref, object]) => [ref.slice(tagPrefix.length), remoteRefs.get(`${ref}${peeledSuffix}`) ?? object]));
  const targetTags = [...remoteTags].filter(([, object]) => object === commit).map(([tag]) => tag);
  for (const targetTag of targetTags) {
    if (releaseExists(run, targetTag)) throw new Error(`${revision} is already released as ${targetTag}`);
  }
  const resumeTag = targetTags[0];
  const tag = resumeTag ?? releaseTag(remoteTags.keys(), now);
  const existsLocally = resumeTag === undefined && localTagExists(git, tag, commit);
  const taggedCommits = new Set(remoteTags.values());
  const history = git(["log", "--first-parent", "--format=%H%x09%s", commit]).split("\n");
  const previousIndex = history.findIndex((row, index) => index > 0 && taggedCommits.has(row.split("\t", 1)[0]));
  const previous = previousIndex < 0 ? undefined : history[previousIndex].split("\t", 1)[0];
  const currentNotes = await readPatchNotes(git, commit);
  const added = newPatchLines(currentNotes, previous ? await readPatchNotes(git, previous) : undefined);
  const titles = history.slice(0, previousIndex < 0 ? history.length : previousIndex)
    .map(row => row.slice(row.indexOf("\t") + 1))
    .filter(subject => / \(#\d+\)$/.test(subject));
  const notes = [
    "## Patch notes",
    "",
    ...(added.length ? added.map(line => `- ${line}`) : ["No new patch notes."]),
    "",
    "## Changes",
    "",
    ...(titles.length ? titles.map(title => `- ${title}`) : ["No merged PRs."]),
    "",
  ].join("\n");
  const nextStep = `deploy.mts live --tag ${tag}`;
  if (flag === "--dry-run") return `Tag: ${tag}\n\n${notes}\nNext: ${nextStep}`;

  assertClean(git);
  if (!resumeTag) pushTag(git, tag, commit, existsLocally);
  try {
    run("gh", ["release", "create", tag, "--repo", repo, "--notes-file", "-", "--verify-tag"], notes);
  } catch (error) {
    throw new Error(`Tag ${tag} exists on origin. GitHub Release creation failed: ${String(error)}`);
  }
  return `Tag: ${tag}\nNext: ${nextStep}`;
}

if (import.meta.main) {
  try {
    console.log(await runRelease(process.argv.slice(2), runCommand, new Date()));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
