// What an app knows by itself, so that it may stand in its log.
import { ownerRole } from "@unpublished/contracts";
import type { KnownToApp } from "../observe/observe.ts";
import type { PreparedApp } from "../prepare/prepare.ts";

export type LoggingApp = Pick<PreparedApp, "app" | "model" | "actions" | "jobs" | "roles" | "written">;

/** So that `birthDate` in the log is the field `birth_date`. */
const sameName = (name: string) => name.replaceAll("_", "").toLowerCase();

export function knownToApp(
  { app, model, actions, jobs, roles, written }: LoggingApp,
  show: KnownToApp["show"],
): KnownToApp {
  const collections = [...model.collections, ...model.core];
  const fields = collections.flatMap((collection) => collection.fields);
  const wordsOf = (field: (typeof fields)[number]): readonly string[] =>
    field.type === "enum" ? field.options : field.type === "state" ? field.states.map(({ name }) => name) : [];
  const personal = fields.filter((field) => field.personal === true);
  const words = new Set([
    ...collections.map(({ name }) => name),
    ...fields.flatMap((field) => [field.name, ...wordsOf(field)]),
    ...[ownerRole, ...roles],
    ...actions.catalog.map(({ name }) => name),
    ...jobs.keys(),
  ]);
  // `pregnant` says something about a person, also if another field has the same word.
  const personalWords = new Set(personal.flatMap(wordsOf));
  for (const word of personalWords) {
    words.delete(word);
  }
  const personalNames = new Set(personal.map(({ name }) => sameName(name)));
  return {
    ...{ texts: written.texts, names: written.words, words, personalWords, show },
    isPersonal: (name) => personalNames.has(sameName(name)),
    holdsSecret: app.holdsSecret,
  };
}
