import assert from "node:assert/strict";
import { test } from "node:test";
import { runRelease } from "../scripts/release.mts";

const target = "a".repeat(40);
const previous = "b".repeat(40);
const main = "c".repeat(40);
const older = "d".repeat(40);
const day = "v2026.12.11";
const now = new Date("2026-12-12T01:00:00Z");
const note = (id: number, ...lines: string[]) => ({ id, lines });
const notes = [note(12, "New note", "Another line"), ...Array.from({ length: 11 }, (_, index) =>
  note(11 - index, `Note ${11 - index}`))];

function fake({ tags = "", dirty = "", ancestor = target, source = undefined as string | null | undefined } = {}) {
  const writes: { command: string; args: string[]; input?: string }[] = [];
  const run: Parameters<typeof runRelease>[1] = (command, args, input) => {
    const [operation, revision] = args;
    if (command === "gh" || operation === "push" || (operation === "tag" && revision === "-a")) {
      writes.push({ command, args, input });
      return "";
    }
    switch (operation) {
      case "--no-optional-locks": return dirty;
      case "rev-parse": return target;
      case "ls-remote": return `${main}\trefs/heads/main${tags}`;
      case "merge-base": return ancestor;
      case "tag": return "";
      case "log": return `${target}\tAdd results (#27)\n${"e".repeat(40)}\tDirect commit\n${previous}\tPreviously released (#25)\n${older}\tInitial commit`;
      case "ls-tree": return source === null ? "" : args.at(-1)!;
      case "show": return source ?? `export const patchNotes = ${JSON.stringify(revision.startsWith(target) ? notes : notes.slice(1))} as const;`;
      default: return assert.fail(`Unexpected git command: ${args.join(" ")}`);
    }
  };
  return { run, writes };
}

test("dry-run previews the first Eastern-date tag and ten patch-note entries", async () => {
  const { run, writes } = fake();
  const preview = await runRelease([target, "--dry-run"], run, now);
  assert.match(preview, /^Tag: v2026\.12\.11\n/);
  assert.match(preview, /- New note\n- Another line\n- Note 11/);
  assert.match(preview, /- Note 3\n\n## Changes\n\n- Add results \(#27\)\n- Previously released \(#25\)/);
  assert.match(preview, /Next: deploy\.mts live --tag v2026\.12\.11$/);
  assert.deepEqual(writes, []);
});

test("old revisions can lack patch notes, but malformed notes block a release", async () => {
  assert.match(await runRelease([target, "--dry-run"], fake({ source: null }).run, now), /No new patch notes\./);
  await assert.rejects(runRelease([target], fake({ source: "export const patchNotes = [] + 1" }).run, now), /Invalid patch notes/);
});

test("release publishes only notes and PRs since the previous tag", async () => {
  const { run, writes } = fake({
    tags: `\n${older}\trefs/tags/${day}\n${"f".repeat(40)}\trefs/tags/${day}.2\n${previous}\trefs/tags/${day}.2^{}`,
  });
  const tag = `${day}.3`;
  assert.equal(await runRelease([target], run, now), `Tag: ${tag}\nNext: deploy.mts live --tag ${tag}`);
  assert.deepEqual(writes, [
    { command: "git", args: ["tag", "-a", "--no-sign", "-m", `Release ${tag}`, tag, target], input: undefined },
    { command: "git", args: ["push", "--no-follow-tags", "origin", `refs/tags/${tag}:refs/tags/${tag}`], input: undefined },
    { command: "gh", args: ["release", "create", tag, "--repo", "mhaslinsky/monyo-markets", "--notes-file", "-", "--verify-tag"],
      input: "## Patch notes\n\n- New note\n- Another line\n\n## Changes\n\n- Add results (#27)\n" },
  ]);
});

test("a dirty checkout or revision outside main is refused before any write", async () => {
  for (const [options, reason] of [[{ dirty: "?? local" }, /Commit or stash/], [{ ancestor: previous }, /not on origin\/main/]] as const) {
    const { run, writes } = fake(options);
    await assert.rejects(runRelease([target], run, now), reason);
    assert.deepEqual(writes, []);
  }
});
