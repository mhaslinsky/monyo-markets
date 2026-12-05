import { closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { parseProfiles } from "@monyo-markets/contract";

export function snapshotReader<Snapshot>(
  path: string, parse: (bytes: Buffer) => Snapshot, onFallback?: () => void,
) {
  let cached: { key: string; value: Snapshot } | undefined;
  let warned = false;
  function read(force = false) {
    try {
      const descriptor = openSync(path, "r");
      try {
        const stat = fstatSync(descriptor, { bigint: true });
        if (!stat.isFile()) throw new Error("Expected a snapshot file");
        const key = `${stat.ino}:${stat.mtimeNs}:${stat.size}`;
        if (force || cached?.key !== key) cached = { key, value: parse(readFileSync(descriptor)) };
        warned = false;
        return { value: cached.value, fallback: false };
      } finally {
        closeSync(descriptor);
      }
    } catch (error) {
      if (!cached || !onFallback) throw error;
      if (!warned) onFallback();
      warned = true;
      return { value: cached.value, fallback: true };
    }
  }
  return Object.assign(() => read().value, { read });
}

export function parseDirectory(bytes: Buffer) {
  const directory = JSON.parse(bytes.toString("utf8"));
  if (directory?.version !== 1 || typeof directory.channel !== "string" ||
      !Array.isArray(directory.memberIds) ||
      !directory.memberIds.every((member: unknown) => typeof member === "string" && member.length > 0) ||
      typeof directory.updatedAt !== "string") throw new Error("Invalid directory");
  const updatedAt = Date.parse(directory.updatedAt);
  if (!Number.isFinite(updatedAt) || new Date(updatedAt).toISOString() !== directory.updatedAt) {
    throw new Error("Invalid directory timestamp");
  }
  return { channel: directory.channel as string, updatedAt, members: new Set<string>(directory.memberIds),
    profiles: parseProfiles(directory.profiles) };
}
