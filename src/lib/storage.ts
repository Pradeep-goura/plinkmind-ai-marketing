// File storage. To move to cloud storage later, write another FileStorage and return it from getStorage().
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { currentWorkspace, workspaceDir } from "@/workspace/context";

export interface FileStorage {
  save(data: Buffer, extension: string): Promise<string>;
  read(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
  /** A real path on disk, for tools such as ffmpeg. */
  localPath(key: string): string;
}

class LocalStorage implements FileStorage {
  constructor(private root: string) {}

  private resolve(key: string) {
    if (!/^[\w-]+(\.\w+)?$/.test(key)) throw new Error("Invalid storage key.");
    return path.join(this.root, key);
  }

  async save(data: Buffer, extension: string) {
    await mkdir(this.root, { recursive: true });
    const clean = extension.replace(/[^a-z0-9]/gi, "").toLowerCase();
    const key = `${randomUUID()}${clean ? `.${clean}` : ""}`;
    await writeFile(this.resolve(key), data);
    return key;
  }

  read(key: string) {
    return readFile(this.resolve(key));
  }

  async remove(key: string) {
    await rm(this.resolve(key), { force: true });
  }

  localPath(key: string) {
    return this.resolve(key);
  }
}

/** The current workspace's files: STORAGE_DIR (or data/files) for the owner, `<workspace folder>/files` for others. */
export function getStorage(): FileStorage {
  const ws = currentWorkspace();
  if (ws.owner) return new LocalStorage(path.resolve(/*turbopackIgnore: true*/ process.env.STORAGE_DIR || "./data/files"));
  return new LocalStorage(path.join(/*turbopackIgnore: true*/ workspaceDir(ws), "files"));
}
