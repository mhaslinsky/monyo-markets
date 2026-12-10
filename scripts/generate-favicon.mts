#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

const source = await readFile(new URL("../apps/site/public/icon.svg", import.meta.url));
const sizes = [16, 32, 48];
const frames = await Promise.all(sizes.map(size => sharp(source, { density: size * 3 }).png().toBuffer()));
const headerBytes = 6;
const entryBytes = 16;
const directory = Buffer.alloc(headerBytes + entryBytes * sizes.length);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(sizes.length, 4);

let imageOffset = directory.length;
for (const [index, frame] of frames.entries()) {
  const entry = headerBytes + index * entryBytes;
  directory[entry] = sizes[index];
  directory[entry + 1] = sizes[index];
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(frame.length, entry + 8);
  directory.writeUInt32LE(imageOffset, entry + 12);
  imageOffset += frame.length;
}

await writeFile(new URL("../apps/site/public/favicon.ico", import.meta.url), Buffer.concat([directory, ...frames]));
