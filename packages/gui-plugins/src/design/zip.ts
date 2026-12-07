// A ZIP archive with stored (uncompressed) entries: what the design export packs, PNG and PDF already compressed. No
// ZIP64, so an archive stays under 4 GB and 65535 entries, far above an export. Names are UTF-8 (flag bit 11).

/** One file of the archive: its path inside it, with `/` between folders, and its bytes. */
export interface ZipEntry {
  readonly name: string
  readonly data: Uint8Array
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)

  for (let n = 0; n < 256; n++) {
    let c = n

    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }

  return table
})()

export function crc32(data: Uint8Array) {
  let crc = 0xffffffff

  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)

  return (crc ^ 0xffffffff) >>> 0
}

/** The MS-DOS time and date of `date`, in local time as ZIP tools read it. */
function dos(date: Date) {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107)
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()

  return { time, day }
}

const LIMIT = 0xffffffff

/** The archive's bytes. Throws for a name that is empty, absolute, climbs out with `..`, or repeats, and for a too large archive. */
export function zip(entries: readonly ZipEntry[], date = new Date()) {
  const encoder = new TextEncoder()
  const { time, day } = dos(date)
  const seen = new Set<string>()
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0

  for (const entry of entries) {
    const parts = entry.name.split("/")

    if (!entry.name || entry.name.startsWith("/") || parts.some((part) => part === ".." || part === ""))
      throw new Error(`zip: bad entry name "${entry.name}"`)

    if (seen.has(entry.name)) throw new Error(`zip: "${entry.name}" twice`)
    seen.add(entry.name)

    const name = encoder.encode(entry.name)
    const crc = crc32(entry.data)
    const size = entry.data.byteLength

    if (size >= LIMIT || offset >= LIMIT) throw new Error("zip: the archive is too large")

    const local = new Uint8Array(30 + name.byteLength)
    const head = new DataView(local.buffer)
    head.setUint32(0, 0x04034b50, true)
    head.setUint16(4, 20, true) // version needed: 2.0
    head.setUint16(6, 0x0800, true) // UTF-8 names
    head.setUint16(8, 0, true) // stored
    head.setUint16(10, time, true)
    head.setUint16(12, day, true)
    head.setUint32(14, crc, true)
    head.setUint32(18, size, true)
    head.setUint32(22, size, true)
    head.setUint16(26, name.byteLength, true)
    head.setUint16(28, 0, true)
    local.set(name, 30)

    const central = new Uint8Array(46 + name.byteLength)
    const record = new DataView(central.buffer)
    record.setUint32(0, 0x02014b50, true)
    record.setUint16(4, 0x0314, true) // made by: Unix, 2.0, so the mode below is read
    record.setUint16(6, 20, true)
    record.setUint16(8, 0x0800, true)
    record.setUint16(10, 0, true)
    record.setUint16(12, time, true)
    record.setUint16(14, day, true)
    record.setUint32(16, crc, true)
    record.setUint32(20, size, true)
    record.setUint32(24, size, true)
    record.setUint16(28, name.byteLength, true)
    record.setUint32(38, (0o100644 << 16) >>> 0, true) // a regular file, rw-r--r--
    record.setUint32(42, offset, true)
    central.set(name, 46)

    locals.push(local, entry.data)
    centrals.push(central)
    offset += local.byteLength + size
  }

  const directory = centrals.reduce((total, part) => total + part.byteLength, 0)

  if (offset + directory >= LIMIT) throw new Error("zip: the archive is too large")
  const end = new Uint8Array(22)
  const tail = new DataView(end.buffer)
  tail.setUint32(0, 0x06054b50, true)
  tail.setUint16(8, entries.length, true)
  tail.setUint16(10, entries.length, true)
  tail.setUint32(12, directory, true)
  tail.setUint32(16, offset, true)

  const out = new Uint8Array(offset + directory + end.byteLength)
  let at = 0

  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at)
    at += part.byteLength
  }

  return out
}
