import "server-only";

import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { getServerEnv } from "@/config/env";

/**
 * Local-disk file storage for employee uploads. Files are named with random
 * UUIDs, so user-supplied file names never reach the filesystem. Keys are
 * validated before any path is built, which blocks path traversal.
 */

const KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{2,4}$/;

function storageRoot(): string {
  return path.resolve(process.cwd(), getServerEnv().UPLOAD_DIR);
}

export function newStorageKey(extension: string): string {
  return `${randomUUID()}.${extension}`;
}

export async function saveFile(key: string, data: Buffer): Promise<void> {
  if (!KEY_PATTERN.test(key)) throw new Error("Invalid storage key.");
  const root = storageRoot();
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, key), data, { flag: "wx" });
}

export async function readFileBytes(key: string): Promise<Buffer> {
  if (!KEY_PATTERN.test(key)) throw new Error("Invalid storage key.");
  return readFile(path.join(storageRoot(), key));
}
