// What stops the start of an app because it would be open to others (RFC 31 rules 4 to 9 and 11).
import type { CoreValues, Mode, Place } from "./mode.ts";

export interface SafetyProblem {
  readonly code: "security.unsafe_start";
  readonly where: readonly string[];
  readonly message: string;
  readonly fix: string;
}
/** What the rules look at, with the key as plain text. It goes no further than this file. */
export interface Judged extends CoreValues {
  readonly appKey?: string;
  readonly publicUrl?: string;
  readonly signUp?: boolean;
  readonly signUpRole?: string;
}

/** What lets strangers in, by the name of its setting. */
type Doors = ReadonlyMap<string, Place>;

/** The names of this computer, which no other one can reach. */
const ownHosts: readonly string[] = ["127.0.0.1", "::1", "localhost"];

const leastBytes = 32;
/** Stands in every key of our guides, examples and templates (rule 8). */
const ofExample = "example-";

const isBlank = (text: string) => text.trim() === "";

/**
 * At most one problem for each setting, for its first fault. It gives no value of a setting, also not a length (rule 9).
 * `unknown` names those that are set and have no value because of another problem. `ofDeveloper` has the settings that come
 * from a file which says "development" itself, so it was written for another computer and came along by mistake.
 */
export function isSafe(
  core: Judged,
  mode: Mode,
  unknown: ReadonlySet<string> = new Set(),
  ofDeveloper: Doors = new Map(),
): readonly SafetyProblem[] {
  if (mode.mode === "development") {
    return core.host === undefined || ownHosts.includes(core.host)
      ? []
      : [
          {
            code: "security.unsafe_start",
            where: ["core: host"],
            message: "This app runs in development, and core.host would let other computers reach it.",
            fix: 'write "127.0.0.1", "::1" or "localhost", or take it out.',
          },
        ];
  }
  const faults = {
    appKey: faultOfKey(core.appKey),
    publicUrl: faultOfAddress(core.publicUrl),
    signUp: core.signUp === true ? faultOfDoor("signUp", ofDeveloper) : undefined,
    signUpRole: core.signUpRole === undefined ? undefined : faultOfDoor("signUpRole", ofDeveloper),
  };
  return Object.entries(faults).flatMap(([setting, fault]) =>
    fault === undefined || unknown.has(setting)
      ? []
      : [
          {
            code: "security.unsafe_start" as const,
            where: [`core: ${setting}`],
            message: `${inProduction(mode)} core.${setting} ${fault.message}.`,
            fix: fault.fix + (core.environment === undefined ? onOwnComputer : ""),
          },
        ],
  );
}

/** Rule 4: whoever wrote "development" hears why it does not count. */
const inProduction = ({ because = "environment" }: Mode) =>
  because === "environment"
    ? "This app runs in production."
    : `This app runs in production, because core.${because} comes from another place than the word "development".`;
const onOwnComputer =
  ' On your own computer, write APP__CORE__ENVIRONMENT=development in the file ".env" of the app instead.';

interface Fault {
  readonly message: string;
  readonly fix: string;
}

function faultOfKey(key: string | undefined): Fault | undefined {
  const fix =
    'make a key with "openssl rand -base64 32", keep it where the server keeps its secrets, and name that place in ' +
    'the variable APP__CORE__APP_KEY, such as "env:APP_KEY".';
  if (key === undefined || isBlank(key)) {
    return { message: "has no value", fix };
  }
  if (Buffer.byteLength(key) < leastBytes) {
    return { message: "is too short to be safe", fix };
  }
  return key.includes(ofExample) ? { message: "is a key from an example, which everybody can read", fix } : undefined;
}

const doors = {
  signUp: { opens: "lets strangers sign up", variable: "APP__CORE__SIGN_UP" },
  signUpRole: { opens: "gives a role to whoever signs in", variable: "APP__CORE__SIGN_UP_ROLE" },
};

function faultOfDoor(setting: keyof typeof doors, ofDeveloper: Doors): Fault | undefined {
  const place = ofDeveloper.get(setting);
  if (place === undefined) {
    return undefined;
  }
  const { opens, variable } = doors[setting];
  const file = place === ".env" ? 'the file ".env"' : "the file of APP_SETTINGS_FILE";
  return {
    message: `${opens} only because of ${file}, which is for the computer of a developer: it says "development"`,
    fix: `take this file away from here, also out of the image. If you want it here, set the variable ${variable} outside of the file.`,
  };
}

function faultOfAddress(address: string | undefined): Fault | undefined {
  const fix = 'write the address at which people reach the app, such as "https://desk.example.com".';
  if (address === undefined) {
    return { message: "has no value", fix };
  }
  return address.startsWith("https://") ? undefined : { message: 'does not begin with "https://"', fix };
}
