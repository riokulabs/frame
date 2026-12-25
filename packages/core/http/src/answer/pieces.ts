// A body that comes in pieces, one after another.
import { once } from "node:events";
import { Readable } from "node:stream";

/** Waits for the first piece. Rejects if there is none because of an error, or if `signal` is aborted before. */
export async function begunPieces(body: AsyncIterable<Uint8Array>, signal: AbortSignal): Promise<Readable> {
  const pieces = Readable.from(body);
  try {
    await once(pieces, "readable", { signal });
    return pieces;
  } catch (error) {
    pieces.destroy();
    throw error;
  }
}
