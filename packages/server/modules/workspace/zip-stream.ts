import { once } from "node:events";
import type { Readable, Writable } from "node:stream";
import { crc32, createDeflateRaw } from "node:zlib";

const LOCAL_FILE_HEADER = 0x04034b50;
const DATA_DESCRIPTOR = 0x08074b50;
const CENTRAL_DIR_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIR = 0x06054b50;
const VERSION_DEFLATE = 20;
const VERSION_MADE_BY_UNIX = (3 << 8) | VERSION_DEFLATE;
const FLAG_DATA_DESCRIPTOR = 0x0008;
const FLAG_UTF8 = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const MAX_UINT32 = 0xffffffff;
const MAX_UINT16 = 0xffff;

interface CentralRecord {
  name: Buffer;
  flags: number;
  method: number;
  dosTime: number;
  dosDate: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  externalAttr: number;
  offset: number;
}

function dosDateTime(date = new Date()): { time: number; date: number } {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  const time =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
  return { time, date: dosDate };
}

function normalizeEntryName(name: string, directory: boolean): string {
  const normalized = name.replace(/\\/g, "/").replace(/^\/+/, "");
  if (directory) return normalized.endsWith("/") ? normalized : `${normalized}/`;
  return normalized.replace(/\/+$/, "");
}

/**
 * Minimal streaming ZIP writer (UTF-8, DEFLATE with data descriptors) with zero external
 * dependencies. Works identically on Linux, macOS and Windows and streams directly to HTTP.
 */
export class ZipStreamWriter {
  private readonly records: CentralRecord[] = [];
  private offset = 0;
  private closed = false;
  private readonly output: Writable;

  constructor(output: Writable) {
    this.output = output;
  }

  private async write(chunk: Buffer): Promise<void> {
    if (this.closed || this.output.destroyed || this.output.writableEnded) {
      this.closed = true;
      throw new Error("Поток архива закрыт");
    }
    this.offset += chunk.length;
    if (this.offset > MAX_UINT32) throw new Error("Архив превышает лимит 4 ГБ");
    if (!this.output.write(chunk)) {
      await once(this.output, "drain");
    }
  }

  async addDirectory(rawName: string, mtime?: Date): Promise<void> {
    const name = Buffer.from(normalizeEntryName(rawName, true), "utf8");
    if (name.length > MAX_UINT16) throw new Error("Слишком длинное имя записи в архиве");
    const { time, date } = dosDateTime(mtime);
    const offset = this.offset;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(LOCAL_FILE_HEADER, 0);
    header.writeUInt16LE(VERSION_DEFLATE, 4);
    header.writeUInt16LE(FLAG_UTF8, 6);
    header.writeUInt16LE(METHOD_STORE, 8);
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(date, 12);
    header.writeUInt32LE(0, 14);
    header.writeUInt32LE(0, 18);
    header.writeUInt32LE(0, 22);
    header.writeUInt16LE(name.length, 26);
    header.writeUInt16LE(0, 28);
    await this.write(header);
    await this.write(name);
    this.records.push({
      name,
      flags: FLAG_UTF8,
      method: METHOD_STORE,
      dosTime: time,
      dosDate: date,
      crc: 0,
      compressedSize: 0,
      uncompressedSize: 0,
      externalAttr: ((0o040755 << 16) | 0x10) >>> 0,
      offset,
    });
  }

  async addFile(
    rawName: string,
    source: Readable,
    options: { mtime?: Date; executable?: boolean } = {},
  ): Promise<void> {
    const name = Buffer.from(normalizeEntryName(rawName, false), "utf8");
    if (name.length > MAX_UINT16) throw new Error("Слишком длинное имя записи в архиве");
    const { time, date } = dosDateTime(options.mtime);
    const flags = FLAG_UTF8 | FLAG_DATA_DESCRIPTOR;
    const offset = this.offset;

    const header = Buffer.alloc(30);
    header.writeUInt32LE(LOCAL_FILE_HEADER, 0);
    header.writeUInt16LE(VERSION_DEFLATE, 4);
    header.writeUInt16LE(flags, 6);
    header.writeUInt16LE(METHOD_DEFLATE, 8);
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(date, 12);
    header.writeUInt32LE(0, 14);
    header.writeUInt32LE(0, 18);
    header.writeUInt32LE(0, 22);
    header.writeUInt16LE(name.length, 26);
    header.writeUInt16LE(0, 28);
    await this.write(header);
    await this.write(name);

    let checksum = 0;
    let uncompressedSize = 0;
    let compressedSize = 0;
    const deflate = createDeflateRaw({ level: 6 });

    const pumpCompressed = (async () => {
      for await (const chunk of deflate) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        compressedSize += buffer.length;
        if (compressedSize > MAX_UINT32) throw new Error("Сжатый файл превышает лимит 4 ГБ");
        await this.write(buffer);
      }
    })();

    try {
      for await (const raw of source) {
        const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
        checksum = crc32(chunk, checksum);
        uncompressedSize += chunk.length;
        if (uncompressedSize > MAX_UINT32) throw new Error("Файл превышает лимит ZIP 4 ГБ");
        if (!deflate.write(chunk)) await once(deflate, "drain");
      }
      deflate.end();
      await pumpCompressed;
    } catch (error) {
      source.destroy();
      deflate.destroy();
      await pumpCompressed.catch(() => {});
      throw error;
    }

    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(DATA_DESCRIPTOR, 0);
    descriptor.writeUInt32LE(checksum >>> 0, 4);
    descriptor.writeUInt32LE(compressedSize >>> 0, 8);
    descriptor.writeUInt32LE(uncompressedSize >>> 0, 12);
    await this.write(descriptor);

    const mode = options.executable ? 0o100755 : 0o100644;
    this.records.push({
      name,
      flags,
      method: METHOD_DEFLATE,
      dosTime: time,
      dosDate: date,
      crc: checksum >>> 0,
      compressedSize,
      uncompressedSize,
      externalAttr: (mode << 16) >>> 0,
      offset,
    });
  }

  async finish(): Promise<void> {
    if (this.records.length > MAX_UINT16) throw new Error("Слишком много файлов в архиве");
    const centralStart = this.offset;
    for (const record of this.records) {
      const header = Buffer.alloc(46);
      header.writeUInt32LE(CENTRAL_DIR_HEADER, 0);
      header.writeUInt16LE(VERSION_MADE_BY_UNIX, 4);
      header.writeUInt16LE(VERSION_DEFLATE, 6);
      header.writeUInt16LE(record.flags, 8);
      header.writeUInt16LE(record.method, 10);
      header.writeUInt16LE(record.dosTime, 12);
      header.writeUInt16LE(record.dosDate, 14);
      header.writeUInt32LE(record.crc, 16);
      header.writeUInt32LE(record.compressedSize, 20);
      header.writeUInt32LE(record.uncompressedSize, 24);
      header.writeUInt16LE(record.name.length, 28);
      header.writeUInt16LE(0, 30);
      header.writeUInt16LE(0, 32);
      header.writeUInt16LE(0, 34);
      header.writeUInt16LE(0, 36);
      header.writeUInt32LE(record.externalAttr, 38);
      header.writeUInt32LE(record.offset, 42);
      await this.write(header);
      await this.write(record.name);
    }
    const centralSize = this.offset - centralStart;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(END_OF_CENTRAL_DIR, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(this.records.length, 8);
    eocd.writeUInt16LE(this.records.length, 10);
    eocd.writeUInt32LE(centralSize >>> 0, 12);
    eocd.writeUInt32LE(centralStart >>> 0, 16);
    eocd.writeUInt16LE(0, 20);
    await this.write(eocd);
    this.closed = true;
    this.output.end();
  }
}
