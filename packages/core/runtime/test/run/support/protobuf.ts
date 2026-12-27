// Reads what a collector gets. The numbers of the fields stand in opentelemetry-proto.

export function wholeNumber(bytes: Buffer): number {
  return bytes.reduce((sum, byte, place) => sum + (byte & 0x7f) * 2 ** (7 * place), 0);
}
function wholeNumberAt(message: Buffer, from: number): Buffer {
  const last = message.subarray(from).findIndex((byte) => byte < 0x80);
  return message.subarray(from, from + last + 1);
}

function valueAt(message: Buffer, from: number, form: number): Buffer {
  const first = wholeNumberAt(message, from);
  if (form === 0) {
    return first;
  }
  const begin = form === 2 ? from + first.length : from;
  const length = form === 2 ? wholeNumber(first) : form === 1 ? 8 : 4;
  return message.subarray(begin, begin + length);
}

/** Every value at the end of a path, such as `[1, 2]`: field 2 of what stands in field 1. */
export function valuesAt(message: Buffer, [field, ...rest]: readonly number[]): Buffer[] {
  if (field === undefined) {
    return [message];
  }
  const found: Buffer[] = [];
  for (let at = 0; at < message.length; ) {
    const tag = wholeNumberAt(message, at);
    const value = valueAt(message, at + tag.length, wholeNumber(tag) % 8);
    if (wholeNumber(tag) >> 3 === field) {
      found.push(...valuesAt(value, rest));
    }
    at = value.byteOffset - message.byteOffset + value.length;
  }
  return found;
}
