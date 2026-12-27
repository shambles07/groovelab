/* Writing WAV and ZIP files, straight from their published descriptions. */

const BLOCK = 4;          /* smallest frame we write: two channels of 16 bits */

/** Files are little-endian: the smallest part of a number comes first */
class Writer {
    readonly bytes: Uint8Array<ArrayBuffer>;
    private readonly view: DataView;
    private at = 0;

    constructor(size: number) {
        this.bytes = new Uint8Array(size);
        this.view = new DataView(this.bytes.buffer);
    }

    text(value: string): this {
        for (const byte of new TextEncoder().encode(value)) this.bytes[this.at++] = byte;
        return this;
    }

    short(...values: number[]): this {
        for (const value of values) { this.view.setUint16(this.at, value, true); this.at += 2; }
        return this;
    }

    long(...values: number[]): this {
        for (const value of values) { this.view.setUint32(this.at, value, true); this.at += 4; }
        return this;
    }
}

export const WAV_HEADER = 44;

export function wavHeader(rate: number, depth: 16 | 24, frames: number): Uint8Array<ArrayBuffer> {
    const frame = BLOCK * depth / 16, size = frames * frame;
    return new Writer(WAV_HEADER).text('RIFF').long(WAV_HEADER - 8 + size).text('WAVEfmt ').long(16).short(1, 2).long(rate, rate * frame).short(frame, depth).text('data').long(size).bytes;
}

/** Sound as whole numbers, left and right in turn. 16 bits get a little noise (dither),
    which turns the rough edges of very quiet sounds into faint hiss */
export function encode(left: Float32Array, right: Float32Array, depth: 16 | 24): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(left.length * BLOCK * depth / 16), top = 2 ** (depth - 1) - 1;
    let at = 0;
    for (let i = 0; i < left.length; i++) for (const sample of [left[i], right[i]]) {
        const dither = depth === 16 && sample !== 0 ? Math.random() - Math.random() : 0, value = Math.max(-top - 1, Math.min(top, Math.round(sample * top + dither)));
        bytes[at++] = value;
        bytes[at++] = value >> 8;
        if (depth === 24) bytes[at++] = value >> 16;
    }
    return bytes;
}

/* ---------- ZIP, without compression: sound hardly gets smaller ---------- */

const CHECK_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1;
    return n;
});

async function checksum(file: Blob): Promise<number> {
    let check = 0xffffffff;
    const reader = file.stream().getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) for (const byte of part.value) check = CHECK_TABLE[(check ^ byte) & 255] ^ check >>> 8;
    return ~check >>> 0;
}

export async function zip(files: { name: string; data: Blob }[]): Promise<Blob> {
    const parts: BlobPart[] = [], index: BlobPart[] = [], date = new Date();
    const time = date.getHours() << 11 | date.getMinutes() << 5 | date.getSeconds() >> 1, day = Math.max(0, date.getFullYear() - 1980) << 9 | date.getMonth() + 1 << 5 | date.getDate();
    let at = 0, indexSize = 0;
    for (const { name, data } of files) {
        const check = await checksum(data), { size } = data;
        const local = new Writer(30 + name.length).long(0x04034b50).short(20, 0, 0, time, day).long(check, size, size).short(name.length, 0).text(name).bytes;
        const entry = new Writer(46 + name.length).long(0x02014b50).short(20, 20, 0, 0, time, day).long(check, size, size).short(name.length, 0, 0, 0, 0).long(0, at).text(name).bytes;
        parts.push(local, data);
        index.push(entry);
        at += local.length + size;
        indexSize += entry.length;
    }
    const end = new Writer(22).long(0x06054b50).short(0, 0, files.length, files.length).long(indexSize, at).short(0).bytes;
    return new Blob([...parts, ...index, end], { type: 'application/zip' });
}
