// How often, as an author writes it: "60 per minute".

export interface RequestLimit {
  readonly most: number;
  readonly milliseconds: number;
}

const units: Readonly<Record<string, number>> = { minute: 60_000, hour: 3_600_000, day: 86_400_000 };
const form = /^([1-9]\d{0,8}) per (minute|hour|day)$/u;

export const limitForm = 'a text such as "60 per minute", with minute, hour or day';

/** Nothing for a text that says something else. */
export function readRequestLimit(text: unknown): RequestLimit | undefined {
  const [, most, unit = ""] = (typeof text === "string" && form.exec(text)) || [];
  const milliseconds = units[unit];
  return milliseconds === undefined ? undefined : { most: Number(most), milliseconds };
}
