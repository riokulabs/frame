// `create`: a new app that works, and the commands that come next (RFC 26 rules 42 to 46).
import { shownPath } from "@unpublished/kernel";
import { type CliProblem, failed } from "../answer.ts";
import type { Command } from "../options.ts";
import { program } from "../program.ts";
import { type Engine, engines, exampleRole, newApp, placeFor, writeApp } from "./new-app/new-app.ts";

type Step = { say: string; commands: string[] };
type Created = { folder: string; next: Step[] };

/** It never takes the program from the registry of npm: a package of somebody else could have its name. */
const call = `npx --no ${program}`;
const isEngine = (value: unknown): value is Engine => engines.some((engine) => engine === value);
/** Control characters, and those that change the direction of a text or break its line. */
const unseen = /[\p{C}\p{Zl}\p{Zp}]/u;
/** As one word for the shell, whatever stands in it. */
const word = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/** The body goes over a pipe: every user of the computer can read the arguments of a program, and it can hold a password. The link too. */
const request = (path: string, json: string, more = "") =>
  `printf '%s' "${json.replaceAll('"', '\\"')}" | curl --silent --show-error --cookie .env.cookies --cookie-jar .env.cookies "$APP${path}" ${more}--json @-`;

/** Each works right after the one before. The names in capital letters are for whoever types to fill in. */
const nextSteps = (folder: string): Step[] => [
  {
    say: "Start the app:",
    commands: [
      `cd ${word(folder)}`,
      "npm install",
      `${call} resolve`,
      "docker compose up --detach --wait",
      `${call} migrate expand`,
      `${call} start`,
    ],
  },
  {
    say: "It runs until you press Ctrl+C, and shows a link. Sign up in a second terminal, with that link:",
    commands: [
      `cd ${word(folder)}`,
      "umask 077",
      "LINK='the link that the app shows'",
      `APP="\${LINK%%/.try/*}"`,
      "ADDRESS='you@example.com'",
      `printf 'url = "%s"' "$LINK" | curl --silent --show-error --output /dev/null --cookie-jar .env.cookies --config -`,
      request("/.auth/sign-up", '{ "address": "$ADDRESS" }'),
    ],
  },
  {
    say: "The app shows a code where it runs. Choose a password with it:",
    commands: [
      "CODE='the code that the app shows'",
      "PASSWORD='choose-your-own-password'",
      request("/.auth/finish", '{ "link": "$CODE", "password": "$PASSWORD" }'),
    ],
  },
  {
    say: "Let yourself in, and save a first ticket:",
    commands: [
      `${call} member add --address="$ADDRESS" --roles=${exampleRole}`,
      request("/api/v1/tickets", '{ "subject": "The door does not close" }', '--header "Origin: $APP" '),
    ],
  },
  { say: "Test the action of the example, in a database of its own:", commands: ["npm test"] },
];

const invalid = (where: string, message: string, fix: string): CliProblem => ({
  ...{ code: "cli.invalid_value", where: [`command line: ${where}`], message, fix },
});

export const create: Command<Created> = {
  name: "create",
  about: [
    "Make a new app in an empty folder, and print the commands that come next",
    "It writes files, runs no other program and connects to nothing.",
  ],
  makesApp: "The folder of the new app",
  options: {
    engine: { type: "string", needed: true, help: `Its database: ${engines.join(" or ")}` },
  },
  async run({ folder, options: { engine } }) {
    if (!isEngine(engine)) {
      const fix = `write ${engines.map((one) => `"--engine=${one}"`).join(" or ")}.`;
      return failed([invalid("--engine", '"--engine" names no database that an app can use.', fix)]);
    }
    const files = newApp(folder, engine);
    const place = await placeFor(folder, files);
    if (!place.ok) {
      return failed([place.problem]);
    }
    // The one without links, whose owners were looked at. The printed commands hold it as it is.
    const { folder: real } = place;
    if (unseen.test(real)) {
      const message = `The path of the folder has a character that cannot be shown: ${shownPath(real)}.`;
      return failed([invalid("<folder>", message, "choose another name.")]);
    }
    const problem = await writeApp(place, files);
    return problem === undefined
      ? { ok: true, result: { folder: real, next: nextSteps(real) }, problems: [] }
      : failed([problem]);
  },
  inWords: ({ folder, next }) => [
    `The new app is in ${word(folder)}.`,
    ...next.flatMap(({ say, commands }) => ["", say, "", ...commands.map((command) => `  ${command}`)]),
  ],
};
