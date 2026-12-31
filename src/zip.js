// Writes a .zip file piece by piece, for the backups.
import { once } from "node:events";
import { promisify } from "node:util";
import { crc32, deflateRaw } from "node:zlib";

const pack = promisify(deflateRaw); // beside the other work, so visitors don't wait for it

export async function zip(files, out) {
  const directory = [];
  let offset = 0;
  const write = async (b) => { offset += b.length; if (!out.write(b)) await Promise.race([once(out, "drain"), once(out, "close")]); };
  for (const { name, read, at = new Date() } of files) {
    if (out.destroyed) return;
    let raw;
    try { raw = read(); } catch { continue; } // deleted since the list was made
    const packed = await pack(raw);
    const file = Buffer.from(name);
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0); head.writeUInt16LE(0x800, 2); head.writeUInt16LE(8, 4);
    head.writeUInt16LE((at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1), 6);
    head.writeUInt16LE(((Math.max(at.getFullYear(), 1980) - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(), 8);
    head.writeUInt32LE(crc32(raw), 10); head.writeUInt32LE(packed.length, 14); head.writeUInt32LE(raw.length, 18); head.writeUInt16LE(file.length, 22);
    const start = Buffer.alloc(4);
    start.writeUInt32LE(offset);
    directory.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00", "latin1"), head, Buffer.alloc(10), start, file]));
    await write(Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), head, file, packed]));
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1");
  end.writeUInt16LE(directory.length, 8); end.writeUInt16LE(directory.length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(offset, 16);
  out.end(Buffer.concat([list, end]));
}
