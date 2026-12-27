// What a report must not show (RFC 33 rule 47). It reads each place as the app does (RFC 10 rules 12 to 31), without its code.
import { readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { readJson } from "@unpublished/contracts";
import { readTelemetry } from "@unpublished/kernel";

function bytesOf(file: string): Uint8Array {
  try {
    return readFileSync(file);
  } catch {
    return new Uint8Array();
  }
}

/** Each text in a file of JSON, wherever it stands. A file that the app refuses gives none. */
function textsIn(file: string): readonly string[] {
  const json = readJson(bytesOf(file), 20);
  const texts: string[] = [];
  const look = (value: unknown): void => {
    if (typeof value === "string") {
      texts.push(value);
    } else if (typeof value === "object" && value !== null) {
      Object.values(value).forEach(look);
    }
  };
  look(json.ok ? json.value : undefined);
  return texts;
}

function secretOf(reference: string, environment: NodeJS.ProcessEnv): string {
  const place = reference.slice(reference.indexOf(":") + 1);
  if (reference.startsWith("env:")) {
    return environment[place] ?? "";
  }
  if (!reference.startsWith("file:") || !isAbsolute(place)) {
    return "";
  }
  // Takes one byte order mark off.
  return new TextDecoder().decode(bytesOf(place)).replace(/\r?\n$/, "");
}

/**
 * The secrets to which the settings of the app point: in its configuration, in the file of this computer and in the variables.
 * And the key for the tool that gets what the app measures, which stands in variables of its own.
 */
export function secretsOf(app: string, environment: NodeJS.ProcessEnv): readonly string[] {
  const { APP_SETTINGS_FILE: file } = environment;
  const given = [
    ...Object.entries(environment).flatMap(([name, value = ""]) => (name.startsWith("APP__") ? [value] : [])),
    ...textsIn(join(app, "app.config.json")),
    ...(file === undefined ? [] : textsIn(file)),
  ];
  const ofTelemetry = readTelemetry(environment, false).secrets.map((secret) => secret.reveal());
  return [...given.map((one) => secretOf(one, environment)).filter((secret) => secret !== ""), ...ofTelemetry];
}
