import * as Schema from "effect/Schema";

// Files between the computer and the workspace, many in one body: each is the length of its head,
// the head as JSON, and as many bytes as the head's `size` says. The relay hands on whole bodies
// only, so a body holds a bounded part of a sync.

/** The most one body holds, unless a single file is larger. */
export const MAX_FRAMES_BYTES = 8 * 1024 * 1024;
export const MAX_FRAMES = 500;

const HEAD_LENGTH_BYTES = 4;
const MAX_HEAD_BYTES = 64 * 1024;

export interface Frame<Head> {
  readonly head: Head;
  readonly bytes: Uint8Array;
}

export function encodeFrames(frames: ReadonlyArray<Frame<object>>): Uint8Array<ArrayBuffer> {
  const heads = frames.map(({ head }) => new TextEncoder().encode(JSON.stringify(head)));
  const total = frames.reduce(
    (sum, { bytes }, index) => sum + HEAD_LENGTH_BYTES + heads[index]!.length + bytes.length,
    0,
  );
  const body = new Uint8Array(total);
  const view = new DataView(body.buffer);
  let at = 0;
  for (const [index, { bytes }] of frames.entries()) {
    const head = heads[index]!;
    view.setUint32(at, head.length);
    body.set(head, at + HEAD_LENGTH_BYTES);
    body.set(bytes, at + HEAD_LENGTH_BYTES + head.length);
    at += HEAD_LENGTH_BYTES + head.length + bytes.length;
  }
  return body;
}

/** The frames of a body, or null when it isn't one: cut short, or a head `head` can't read. */
export function decodeFrames<Head extends object>(
  body: Uint8Array,
  head: Schema.ConstraintDecoder<Head>,
): ReadonlyArray<Frame<Head>> | null {
  const decode = Schema.decodeUnknownOption(Schema.fromJsonString(head));
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const frames: Array<Frame<Head>> = [];
  let at = 0;
  while (at < body.length) {
    if (at + HEAD_LENGTH_BYTES > body.length) return null;
    const length = view.getUint32(at);
    at += HEAD_LENGTH_BYTES;
    if (length > MAX_HEAD_BYTES || at + length > body.length) return null;
    const read = decode(new TextDecoder().decode(body.subarray(at, at + length)));
    at += length;
    if (read._tag === "None") return null;
    const size = "size" in read.value ? Number(read.value.size) : 0;
    if (at + size > body.length) return null;
    frames.push({ head: read.value, bytes: body.subarray(at, at + size) });
    at += size;
  }
  return frames;
}

/** Cuts a sync into bodies: each holds at least one file. */
export function batchesOf<Item>(
  items: ReadonlyArray<Item>,
  sizeOf: (item: Item) => number = () => 0,
): ReadonlyArray<ReadonlyArray<Item>> {
  const batches: Array<Array<Item>> = [];
  let bytes = 0;
  for (const item of items) {
    const size = sizeOf(item);
    const last = batches.at(-1);
    if (last === undefined || last.length >= MAX_FRAMES || bytes + size > MAX_FRAMES_BYTES) {
      batches.push([item]);
      bytes = size;
    } else {
      last.push(item);
      bytes += size;
    }
  }
  return batches;
}
