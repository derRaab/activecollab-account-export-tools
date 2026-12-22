/**
 * A small read-only zip reader: central directory plus stored and deflated members, read into memory.
 * No extraction, no system tools. Errors carry a technical code only, never member names or content.
 * Not supported (reported as errors): zip64, multi-disk archives, encryption, other compression methods.
 */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { inflateRawSync } from "node:zlib";

export type ZipErrorCode =
  | "cannot-open"
  | "not-a-zip"
  | "zip64-unsupported"
  | "multi-disk-unsupported"
  | "bad-central-directory"
  | "bad-local-header"
  | "encrypted"
  | "unsupported-method"
  | "entry-too-large"
  | "truncated"
  | "inflate-failed"
  | "size-mismatch"
  | "crc-mismatch";

export class ZipError extends Error {
  constructor(readonly code: ZipErrorCode) {
    super(`zip: ${code}`);
  }
}

export interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  crc32: number;
  compressedSize: number;
  size: number;
  localHeaderOffset: number;
}

/** Upper bound for one member in memory (project JSON files are far smaller). */
export const MAX_ENTRY_BYTES = 512 * 1024 * 1024;

const EOCD_SIG = 0x06054b50;
const CDH_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const EOCD_LEN = 22;
const CDH_LEN = 46;
const LFH_LEN = 30;
const MAX_COMMENT = 0xffff;

function readAt(fd: number, offset: number, length: number): Buffer {
  const buf = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const n = readSync(fd, buf, done, length - done, offset + done);
    if (n === 0) throw new ZipError("truncated");
    done += n;
  }
  return buf;
}

function withFile<T>(path: string, fn: (fd: number, size: number) => T): T {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch {
    throw new ZipError("cannot-open");
  }
  try {
    return fn(fd, fstatSync(fd).size);
  } finally {
    closeSync(fd);
  }
}

/** Parse the central directory from the end of the file. */
export function readZipEntries(path: string): ZipEntry[] {
  return withFile(path, (fd, fileSize) => {
    if (fileSize < EOCD_LEN) throw new ZipError("not-a-zip");
    const tailLen = Math.min(fileSize, EOCD_LEN + MAX_COMMENT);
    const tail = readAt(fd, fileSize - tailLen, tailLen);
    let pos = -1;
    for (let i = tail.length - EOCD_LEN; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIG && i + EOCD_LEN + tail.readUInt16LE(i + 20) <= tail.length) {
        pos = i;
        break;
      }
    }
    if (pos < 0) throw new ZipError("not-a-zip");
    const disk = tail.readUInt16LE(pos + 4);
    const cdDisk = tail.readUInt16LE(pos + 6);
    const onDisk = tail.readUInt16LE(pos + 8);
    const total = tail.readUInt16LE(pos + 10);
    const cdSize = tail.readUInt32LE(pos + 12);
    const cdOffset = tail.readUInt32LE(pos + 16);
    if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new ZipError("zip64-unsupported");
    if (disk !== 0 || cdDisk !== 0 || onDisk !== total) throw new ZipError("multi-disk-unsupported");
    const eocdOffset = fileSize - tailLen + pos;
    if (cdOffset + cdSize > eocdOffset) throw new ZipError("bad-central-directory");

    const cd = readAt(fd, cdOffset, cdSize);
    const entries: ZipEntry[] = [];
    let p = 0;
    for (let i = 0; i < total; i++) {
      if (p + CDH_LEN > cd.length || cd.readUInt32LE(p) !== CDH_SIG) throw new ZipError("bad-central-directory");
      const flags = cd.readUInt16LE(p + 8);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const end = p + CDH_LEN + nameLen + extraLen + commentLen;
      if (end > cd.length) throw new ZipError("bad-central-directory");
      const entry: ZipEntry = {
        name: cd.toString(flags & 0x800 ? "utf8" : "latin1", p + CDH_LEN, p + CDH_LEN + nameLen),
        flags,
        method: cd.readUInt16LE(p + 10),
        crc32: cd.readUInt32LE(p + 16),
        compressedSize: cd.readUInt32LE(p + 20),
        size: cd.readUInt32LE(p + 24),
        localHeaderOffset: cd.readUInt32LE(p + 42),
      };
      if (entry.compressedSize === 0xffffffff || entry.size === 0xffffffff || entry.localHeaderOffset === 0xffffffff) throw new ZipError("zip64-unsupported");
      if (entry.localHeaderOffset + LFH_LEN > cdOffset) throw new ZipError("bad-central-directory");
      entries.push(entry);
      p = end;
    }
    return entries;
  });
}

/** Read one member into memory, decompressed and checked against its size and CRC-32. */
export function readZipEntry(path: string, entry: ZipEntry): Uint8Array {
  if (entry.flags & 0x1) throw new ZipError("encrypted");
  if (entry.method !== 0 && entry.method !== 8) throw new ZipError("unsupported-method");
  if (entry.size > MAX_ENTRY_BYTES || entry.compressedSize > MAX_ENTRY_BYTES) throw new ZipError("entry-too-large");
  const raw = withFile(path, (fd, fileSize) => {
    if (entry.localHeaderOffset + LFH_LEN > fileSize) throw new ZipError("truncated");
    const lfh = readAt(fd, entry.localHeaderOffset, LFH_LEN);
    if (lfh.readUInt32LE(0) !== LFH_SIG) throw new ZipError("bad-local-header");
    const start = entry.localHeaderOffset + LFH_LEN + lfh.readUInt16LE(26) + lfh.readUInt16LE(28);
    if (start + entry.compressedSize > fileSize) throw new ZipError("truncated");
    return readAt(fd, start, entry.compressedSize);
  });
  let data: Uint8Array;
  if (entry.method === 0) {
    if (entry.compressedSize !== entry.size) throw new ZipError("size-mismatch");
    data = raw;
  } else {
    try {
      // maxOutputLength stops a member from inflating beyond its declared size.
      data = inflateRawSync(raw, { maxOutputLength: Math.max(entry.size, 1) });
    } catch (e) {
      throw new ZipError(e instanceof RangeError ? "size-mismatch" : "inflate-failed");
    }
  }
  if (data.length !== entry.size) throw new ZipError("size-mismatch");
  if (Bun.hash.crc32(data) >>> 0 !== entry.crc32) throw new ZipError("crc-mismatch");
  return data;
}
