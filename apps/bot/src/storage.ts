import { randomUUID } from "node:crypto";
import {
  closeSync, fsyncSync, mkdirSync, openSync, readFileSync,
  renameSync, rmSync, writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tryLock } from "fs-native-extensions";
import { emptyState, parseState } from "@monyo-markets/contract";
import type { State } from "@monyo-markets/contract";

export class UnconfirmedSaveError extends Error {}

export type StateWriter = (descriptor: number, contents: string) => void;

export function replaceFile(path: string, contents: string, write: StateWriter, markDiverged: () => void): void {
  const directory = dirname(path);
  const temporary = join(directory, `.${randomUUID()}.tmp`);
  const file = openSync(temporary, "wx", 0o600);
  let renamed = false;
  try {
    try {
      write(file, contents);
      fsyncSync(file);
    } finally {
      closeSync(file);
    }

    const directoryDescriptor = openSync(directory, "r");
    try {
      renameSync(temporary, path);
      renamed = true;
      fsyncSync(directoryDescriptor);
    } finally {
      closeSync(directoryDescriptor);
    }
  } catch (cause) {
    if (renamed) markDiverged();
    else rmSync(temporary, { force: true });
    throw cause;
  }
}

function loadState(path: string): State {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return emptyState();
    throw cause;
  }
  const state = parseState(bytes);
  writeFileSync(`${path}.bak`, bytes, { mode: 0o600 });
  return state;
}

export function openStateStore(dataDir: string, write: StateWriter = writeFileSync) {
  const directory = resolve(dataDir);
  mkdirSync(directory, { recursive: true });
  const path = join(directory, "state.json");
  const lockPath = join(directory, "state.lock");

  // Keep a stable inode so concurrent starts always contend for the same OS lock.
  const descriptor = openSync(lockPath, "a+", 0o600);
  let state: State;
  try {
    if (!tryLock(descriptor)) throw new Error(`State directory already locked: ${lockPath}`);
    try {
      state = loadState(path);
    } catch (cause) {
      throw new Error(`Cannot load ${path}: ${(cause as Error).message}`, { cause });
    }
  } catch (cause) {
    closeSync(descriptor);
    throw cause;
  }

  let status: "open" | "closed" | "diverged" = "open";
  function assertAvailable(): void {
    if (status === "closed") throw new Error("Engine is closed");
    if (status === "diverged") throw new UnconfirmedSaveError(`Restart required: cannot confirm save of ${path}`);
  }

  return {
    state,
    assertAvailable,
    save(next: State): void {
      assertAvailable();
      let SaveError: typeof UnconfirmedSaveError = Error;
      try {
        replaceFile(path, JSON.stringify(next), write, () => {
          status = "diverged";
          SaveError = UnconfirmedSaveError;
        });
      } catch (cause) {
        throw new SaveError(`Cannot save ${path}: ${(cause as Error).message}`, { cause });
      }
    },
    close(): void {
      if (status === "closed") return;
      closeSync(descriptor);
      status = "closed";
    },
  };
}
