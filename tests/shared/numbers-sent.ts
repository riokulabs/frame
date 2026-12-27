// Reads the numbers that a collector gets, as protobuf. The numbers of the fields stand in opentelemetry-proto.

function wholeNumber(bytes: Buffer): number {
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
function valuesAt(message: Buffer, [field, ...rest]: readonly number[]): Buffer[] {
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

export interface SentNumber {
  readonly name: string;
  readonly labels: Readonly<Record<string, string | number>>;
  /** Of a histogram how many values it has, and of every other one its value. */
  readonly count: number;
  /** Of a histogram alone. */
  readonly sum?: number;
}

const labelsIn = (point: Buffer, field: number) =>
  Object.fromEntries(
    valuesAt(point, [field]).map((label) => [
      String(valuesAt(label, [1])[0]),
      valuesAt(label, [2, 1])[0]?.toString() ?? valuesAt(label, [2, 3]).map(wholeNumber)[0] ?? "",
    ]),
  );

/** Everything in one sending. */
export function numbersIn(body: Buffer): SentNumber[] {
  return valuesAt(body, [1, 2, 2]).flatMap((metric) => {
    const name = String(valuesAt(metric, [1])[0]);
    const ofHistogram = valuesAt(metric, [9, 1]).map((point) => ({
      ...{ name, labels: labelsIn(point, 9) },
      count: Number(valuesAt(point, [4])[0]?.readBigUInt64LE()),
      sum: valuesAt(point, [5])[0]?.readDoubleLE() ?? 0,
    }));
    const others = [...valuesAt(metric, [5, 1]), ...valuesAt(metric, [7, 1])].map((point) => ({
      ...{ name, labels: labelsIn(point, 7) },
      count: valuesAt(point, [4])[0]?.readDoubleLE() ?? Number(valuesAt(point, [6])[0]?.readBigInt64LE()),
    }));
    return [...ofHistogram, ...others];
  });
}

export interface SentPart {
  readonly trace: string;
  readonly id: string;
  readonly parent: string;
  readonly name: string;
  readonly values: Readonly<Record<string, string | number>>;
  readonly links: readonly string[];
}

/** Every part of the traces in one sending. A link is the number of the other trace and its part. */
export function partsIn(body: Buffer): SentPart[] {
  return valuesAt(body, [1, 2, 2]).map((span) => {
    const hexAt = (field: number) => valuesAt(span, [field])[0]?.toString("hex") ?? "";
    const links = valuesAt(span, [13]).map((link) =>
      [1, 2].map((field) => valuesAt(link, [field])[0]?.toString("hex")),
    );
    return {
      ...{ trace: hexAt(1), id: hexAt(2), parent: hexAt(4), values: labelsIn(span, 9) },
      name: String(valuesAt(span, [5])[0]),
      links: links.map((one) => one.join(" ")),
    };
  });
}
