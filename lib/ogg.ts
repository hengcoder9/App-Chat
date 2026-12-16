/*
 * WebM/Opus → Ogg/Opus remux (no re-encoding, no dependencies).
 *
 * Browsers record voice differently: Firefox gives Ogg/Opus, Chrome and Edge give WebM/Opus,
 * Safari gives MP4/AAC. Telegram plays voice notes as Ogg/Opus, so WebM recordings are repackaged
 * here: the Opus packets are copied as they are, only the container changes.
 */

const ID = {
  EBML: 0x1a45dfa3,
  Segment: 0x18538067,
  Cluster: 0x1f43b675,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  BlockGroup: 0xa0,
  Audio: 0xe1,
  CodecID: 0x86,
  CodecPrivate: 0x63a2,
  Channels: 0x9f,
  SimpleBlock: 0xa3,
  Block: 0xa1,
};
// Master elements we step into (their children follow right after the header, even when the size is "unknown").
const MASTER = new Set([ID.Segment, ID.Cluster, ID.Tracks, ID.TrackEntry, ID.BlockGroup, ID.Audio]);

function readVint(b: Buffer, pos: number, keepMarker: boolean): { value: number; len: number; unknown: boolean } | null {
  const first = b[pos];
  if (first === undefined || first === 0) return null;
  let len = 1;
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 8 || pos + len > b.length) return null;
  let value = keepMarker ? first : first & (0xff >> len);
  let allOnes = value === 0xff >> len;
  for (let i = 1; i < len; i++) {
    value = value * 256 + b[pos + i];
    if (b[pos + i] !== 0xff) allOnes = false;
  }
  return { value, len, unknown: !keepMarker && allOnes };
}

/** Samples (at 48 kHz) in one Opus packet, from its TOC byte (RFC 6716 §3.1). */
function opusSamples(p: Buffer): number {
  if (!p.length) return 0;
  const config = p[0] >> 3;
  const ms = config < 12 ? [10, 20, 40, 60][config % 4] : config < 16 ? [10, 20][config % 2] : [2.5, 5, 10, 20][config % 4];
  const code = p[0] & 3;
  const frames = code === 0 ? 1 : code < 3 ? 2 : (p[1] ?? 0) & 0x3f;
  return Math.round(frames * ms * 48);
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

function oggCrc(b: Buffer): number {
  let crc = 0;
  for (const byte of b) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ byte) & 0xff]) >>> 0;
  return crc;
}

function oggPage(packets: Buffer[], granule: bigint, serial: number, seq: number, flags: number): Buffer {
  const lacing: number[] = [];
  for (const p of packets) {
    let n = p.length;
    while (n >= 255) {
      lacing.push(255);
      n -= 255;
    }
    lacing.push(n);
  }
  const header = Buffer.alloc(27 + lacing.length);
  header.write("OggS", 0, "ascii");
  header[4] = 0;
  header[5] = flags;
  header.writeBigInt64LE(granule, 6);
  header.writeUInt32LE(serial, 14);
  header.writeUInt32LE(seq, 18);
  header.writeUInt32LE(0, 22);
  header[26] = lacing.length;
  lacing.forEach((v, i) => (header[27 + i] = v));
  const page = Buffer.concat([header, ...packets]);
  page.writeUInt32LE(oggCrc(page), 22);
  return page;
}

/** Repackages a WebM/Opus recording as Ogg/Opus. Returns null if it isn't one we can handle. */
export function webmOpusToOgg(webm: Buffer): { ogg: Buffer; duration: number } | null {
  let opusHead: Buffer | undefined;
  let codec = "";
  let channels = 1;
  const packets: Buffer[] = [];

  let pos = 0;
  while (pos < webm.length) {
    const id = readVint(webm, pos, true);
    if (!id) break;
    const size = readVint(webm, pos + id.len, false);
    if (!size) break;
    const start = pos + id.len + size.len;
    if (MASTER.has(id.value)) {
      pos = start; // step into its children
      continue;
    }
    if (size.unknown) return null; // only master elements may have an unknown size
    const end = start + size.value;
    if (end > webm.length) break; // truncated tail: keep what we have
    const body = webm.subarray(start, end);
    if (id.value === ID.CodecID) codec = body.toString("ascii");
    else if (id.value === ID.CodecPrivate) opusHead = Buffer.from(body);
    else if (id.value === ID.Channels) channels = body.readUIntBE(0, Math.min(body.length, 6)) || 1;
    else if (id.value === ID.SimpleBlock || id.value === ID.Block) {
      const track = readVint(body, 0, false);
      if (!track) return null;
      const flags = body[track.len + 2];
      if (flags & 0x06) return null; // laced blocks: browsers don't write these for audio
      packets.push(Buffer.from(body.subarray(track.len + 3)));
    }
    pos = end;
  }

  if (codec !== "A_OPUS" || !packets.length) return null;
  if (!opusHead || opusHead.toString("ascii", 0, 8) !== "OpusHead") {
    opusHead = Buffer.alloc(19);
    opusHead.write("OpusHead", 0, "ascii");
    opusHead[8] = 1;
    opusHead[9] = channels;
    opusHead.writeUInt16LE(312, 10); // pre-skip
    opusHead.writeUInt32LE(48000, 12);
  }

  const vendor = Buffer.from("Chating");
  const tags = Buffer.alloc(8 + 4 + vendor.length + 4);
  tags.write("OpusTags", 0, "ascii");
  tags.writeUInt32LE(vendor.length, 8);
  vendor.copy(tags, 12);
  tags.writeUInt32LE(0, 12 + vendor.length);

  const serial = (Math.random() * 0xffffffff) >>> 0;
  const pages: Buffer[] = [oggPage([opusHead], 0n, serial, 0, 0x02), oggPage([tags], 0n, serial, 1, 0)];
  let seq = 2;
  let granule = 0n;
  let page: Buffer[] = [];
  let segs = 0;
  let pageSamples = 0;
  packets.forEach((p, i) => {
    const need = Math.floor(p.length / 255) + 1;
    if (page.length && (segs + need > 255 || pageSamples >= 48000)) {
      pages.push(oggPage(page, granule, serial, seq++, 0));
      page = [];
      segs = 0;
      pageSamples = 0;
    }
    page.push(p);
    segs += need;
    const n = opusSamples(p);
    pageSamples += n;
    granule += BigInt(n);
    if (i === packets.length - 1) pages.push(oggPage(page, granule, serial, seq++, 0x04));
  });

  const preSkip = opusHead.readUInt16LE(10);
  return { ogg: Buffer.concat(pages), duration: Math.max(0, Number(granule) - preSkip) / 48000 };
}
