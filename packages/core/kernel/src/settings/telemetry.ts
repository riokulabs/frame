// Where the numbers and traces of an app go. The variables are those of OpenTelemetry, so a platform can set them for every app.
// Their values can hold the key for the tool, so nothing here puts one into a text.
import type { Secret, TelemetrySettings, TelemetryTarget, TelemetryWarning } from "@unpublished/contracts";
import type { Environment } from "./environment.ts";
import type { SettingsProblem } from "./problem.ts";
import { createSecret } from "./secret.ts";

const start = "OTEL_EXPORTER_OTLP_";
const kinds = [
  { kind: "numbers", part: "METRICS_", path: "/v1/metrics" },
  { kind: "traces", part: "TRACES_", path: "/v1/traces" },
] as const;
/** Everybody has these, so they say nothing about a key. */
const usualPaths: readonly string[] = ["", "/", ...kinds.map(({ path }) => path)];
const shareName = "OTEL_TRACES_SAMPLER_ARG";
const thisComputer: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];

export interface TelemetryRead {
  /** Nothing if nobody has set an address, or `core.telemetry` is `false`. */
  readonly settings: TelemetrySettings | undefined;
  /** Also of what does not count: a text of an error can hold them all the same. */
  readonly secrets: readonly Secret[];
  readonly problems: readonly SettingsProblem[];
}

export function readTelemetry(variables: Environment, isOn: boolean): TelemetryRead {
  const textOf = (name: string) => variables[name]?.trim() || undefined;
  const addresses = [`${start}ENDPOINT`, ...kinds.map(({ part }) => `${start}${part}ENDPOINT`)].flatMap((name) => {
    const text = textOf(name);
    return text === undefined ? [] : [{ name, text, url: URL.parse(text) }];
  });
  const lists = [`${start}HEADERS`, ...kinds.map(({ part }) => `${start}${part}HEADERS`)];
  const secrets = [
    ...lists.flatMap((name) => entriesIn(textOf(name)).flatMap(secretsInHeader)),
    ...addresses.flatMap(({ text, url }) => (url === null ? [text] : secretsInAddress(url))),
  ];
  const read = { settings: undefined, secrets: [...new Set(secrets)].map(createSecret), problems: [] };
  if (!isOn || addresses.length === 0) {
    return read;
  }
  const share = shareIn(textOf(shareName));
  const problems = [
    ...addresses.filter(({ url }) => !isHttp(url)).map(({ name }) => wrongAddress(name)),
    ...(share === undefined ? [wrongShare] : []),
  ];
  if (share === undefined || problems.length > 0) {
    return { ...read, problems };
  }
  const targetOf = ({ part, path }: (typeof kinds)[number]): TelemetryTarget | undefined => {
    const [own, all] = [addresses.find(({ name }) => name === `${start}${part}ENDPOINT`), addresses[0]];
    // An address of its own is used as it is, and the one for all gets the usual path.
    const url =
      own?.url ?? (all?.name === `${start}ENDPOINT` && all.url !== null ? withPath(all.url, path) : undefined);
    if (url === undefined) {
      return undefined;
    }
    const headers = [`${start}HEADERS`, `${start}${part}HEADERS`].flatMap((name) => headersIn(textOf(name)));
    return {
      url: createSecret(url.href),
      headers: Object.fromEntries(headers.map(({ name, raw }) => [name, createSecret(decoded(raw))])),
    };
  };
  const [numbers, traces] = [targetOf(kinds[0]), targetOf(kinds[1])];
  return {
    ...read,
    settings: {
      ...(numbers && { numbers }),
      ...(traces && { traces: { ...traces, share } }),
      warnings: [
        ...addresses.flatMap(({ name, url }) => (url === null || isPrivate(url) ? [] : [notEncrypted(name, url)])),
        ...ignoredIn(textOf),
      ],
    },
  };
}

/** One of ten, if nobody has said anything. */
function shareIn(text = "0.1"): number | undefined {
  const share = /^[\d.]+$/u.test(text) ? Number(text) : Number.NaN;
  return share >= 0 && share <= 1 ? share : undefined;
}

const isHttp = (url: URL | null): boolean => url !== null && ["http:", "https:"].includes(url.protocol);
const isPrivate = ({ protocol, hostname }: URL): boolean => protocol === "https:" || thisComputer.includes(hostname);

function withPath(url: URL, path: string): URL {
  const next = new URL(url);
  next.pathname = `${url.pathname.replace(/\/+$/u, "")}${path}`;
  return next;
}

interface Entry {
  readonly name: string;
  readonly raw: string;
}
/** `name=value,other=value`. Without a name, all of it is the value: the package that sends reads the list by itself, too. */
const entriesIn = (list = ""): Entry[] =>
  list.split(",").map((one) => {
    const at = one.indexOf("=");
    return { name: one.slice(0, Math.max(at, 0)).trim().toLowerCase(), raw: one.slice(at + 1).trim() };
  });
const headersIn = (list?: string): Entry[] => entriesIn(list).filter(({ name }) => /^[\w!#$%&'*+.^`|~-]+$/u.test(name));

/** In a list, a value can be written as in an address: `Basic%20abc`. */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Shorter ones are words such as the number of a customer. As a secret, a `1` would hide every text with a 1 in it. */
const shortest = 8;
const saysSecret = /auth|key|token|secret|pass|cookie/iu;
const counts = (text: string, name = "") => text !== "" && (text.length >= shortest || saysSecret.test(name));

/** As it stands and decoded, and also what follows a word such as `Basic`. */
const secretsInHeader = ({ name, raw }: Entry): string[] =>
  [raw, decoded(raw)]
    .flatMap((text) => [text, /^\S+\s+(.+)$/u.exec(text)?.[1] ?? ""])
    .filter((text) => counts(text, name));

/**
 * What stands before the host, and the path and the query unless everybody has them. Some tools have their key in the path, so
 * each part of it counts by itself, too. A password always counts, and a user name always if it stands alone.
 */
function secretsInAddress({ username, password, pathname, search }: URL): string[] {
  const path = pathname.replace(/\/+$/u, "");
  const always = password === "" ? [username] : [password, `${username}:${password}`];
  const parts = [username, search.slice(1), ...(usualPaths.includes(path) ? [] : [path, ...path.split("/")])];
  const inQuery = [...new URLSearchParams(search)].filter(([name, value]) => counts(value, name));
  const found = [...always, ...parts.filter((part) => counts(part)), ...inQuery.map(([, value]) => value)];
  return found.flatMap((part) => [part, decoded(part)]).filter((text) => text !== "");
}

const wrongAddress = (name: string): SettingsProblem => ({
  code: "settings.invalid_value",
  plugins: [],
  message: `The variable ${name} is no address.`,
  where: [`environment: ${name}`],
  fix: 'write one such as "http://collector:4318".',
});

const wrongShare: SettingsProblem = {
  code: "settings.invalid_value",
  plugins: [],
  message: `The variable ${shareName} is no number from 0 to 1.`,
  where: [`environment: ${shareName}`],
  fix: "write the share of the usual requests whose trace you want, such as 0.1 for one of ten.",
};

const notEncrypted = (name: string, { host }: URL): TelemetryWarning => ({
  ...{ code: "telemetry.not_encrypted", plugins: [], where: [`environment: ${name}`] },
  message: `What the app measures goes to ${host} without encryption, and so does the key for it.`,
  fix: "write an address with https:, or nothing if only your own network lies between.",
});

function ignoredIn(textOf: (name: string) => string | undefined): TelemetryWarning[] {
  const protocol = textOf(`${start}PROTOCOL`);
  const names = [
    ...(textOf("OTEL_TRACES_SAMPLER") === undefined ? [] : ["OTEL_TRACES_SAMPLER"]),
    ...(protocol === undefined || protocol === "http/protobuf" ? [] : [`${start}PROTOCOL`]),
  ];
  return names.map((name) => ({
    ...{ code: "telemetry.ignored", plugins: [], where: [`environment: ${name}`] },
    message: `The variable ${name} is set, and has no effect here.`,
    fix: "take it out for this app.",
  }));
}
