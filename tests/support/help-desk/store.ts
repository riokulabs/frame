// Stands in for the database. An action that fails leaves nothing in it. For trying and for tests only.

import type { Principal } from "@unpublished/access";
import type { RunnerOptions } from "@unpublished/actions";
import type { Json, RecordValues, Seen } from "@unpublished/contracts";
import { type NamedRecord, RaisedDataError, type RequestKey } from "@unpublished/data";
import { changed, collectionIn, mayRead, type Rules, readableIn } from "./change.ts";
import type { Kept } from "./help-desk.ts";

type Place = Pick<NamedRecord, "collection" | "id">;
const isAt = (place: Place) => (record: Kept) => record.collection === place.collection && record.id === place.id;

const nameOf = ({ caller, action, key }: RequestKey) => JSON.stringify([caller, action, key]);

/** `kept` always has the records of now, each in its place. */
export function storeInMemory(rules: Rules, kept: Kept[]): RunnerOptions["data"] {
  const older: Kept[] = [];
  const answers = new Map<string, { inputHash: string; answer: Json }>();
  let last: Promise<unknown> = Promise.resolve();

  function save(written: readonly Kept[]): void {
    for (const record of written) {
      const place = kept.findIndex(isAt(record));
      older.push(...kept.slice(place, place + 1));
      kept.splice(place === -1 ? kept.length : place, 1, record);
    }
  }
  const missing = (named: readonly NamedRecord[]) =>
    named.flatMap((one, index) => {
      const record = kept.find(isAt(one));
      return record !== undefined && mayRead(rules, one.readers, record) ? [] : [index];
    });
  const store = {
    at: (workspaceId: string, work: (at: object) => unknown) => work({ workspaceId }),
    missing: async (_at: string, named: readonly NamedRecord[]) => missing(named),
    read: (_: string, readers: readonly Principal[]) => {
      const versionsOf = (place: Place) => [...older, ...kept].filter(isAt(place));
      return beginner(rules, versionsOf, [])({ newId: () => "" }).part({ by: {} }, readers).data;
    },
    /** Kept until the help desk stops. */
    answerOf: async (_: string, key: RequestKey) => answers.get(nameOf(key)),
    /** One after the other, so two changes of one version never both succeed. */
    attempt: (workspaceId: string, work: (attempt: object) => Promise<unknown>) => {
      const run = async () => {
        const written: Kept[] = [];
        const versionsOf = (place: Place) => [...older, ...kept, ...written].filter(isAt(place));
        let keep = () => {};
        let sent = "";
        const answer = await work({
          at: { workspaceId },
          // Nobody is known from last time.
          guessed: () => undefined,
          lockAsGuessed: async () => false,
          remember: () => {},
          missing: async (named: readonly NamedRecord[]) => missing(named),
          claimKey: async (key: RequestKey, inputHash: string) => {
            sent = inputHash;
            return answers.has(nameOf(key)) ? "there" : "new";
          },
          saveAnswer: async (key: RequestKey, saved: Json) => {
            keep = () => answers.set(nameOf(key), { inputHash: sent, answer: saved });
          },
          begin: beginner(rules, versionsOf, written),
        });
        save(written);
        keep();
        return answer;
      };
      const own = last.then(run);
      last = own.catch(() => undefined);
      return own;
    },
  };
  return store as unknown as RunnerOptions["data"];
}

/** One try of one action. What it changes stands in `written`. */
function beginner(rules: Rules, versionsOf: (place: Place) => readonly Kept[], written: Kept[]) {
  const shown = (readers: readonly Principal[], record: Kept) =>
    Object.fromEntries(readableIn(rules, readers, record).map(({ name }) => [name, record[name] ?? null]));

  return ({ newId }: { newId: () => string }) => ({
    part: ({ by }: { by: { member?: string } }, bearers: readonly Principal[]) => {
      function change(place: Place, wanted: { transition?: string; values: RecordValues; seen: Seen | undefined }) {
        const versions = versionsOf(place);
        const record = changed(rules, bearers, versions, wanted);
        if (record !== versions.at(-1)) {
          written.push(record);
        }
        return { version: Number(record["version"]) };
      }
      return {
        repeated: false,
        data: (collection: string) => ({
          create: async (values: { id?: string }) => {
            const id = values.id ?? newId();
            // Every ticket begins as "open", as its schema file says.
            const first = collection === "ticket" ? { status: "open" } : {};
            written.push({ ...values, ...first, collection, id, version: 1, createdBy: by.member });
            return { id, version: 1 };
          },
          update: async (id: string, values: RecordValues, seen?: Seen) => change({ collection, id }, { values, seen }),
          get: async (id: string, { select }: { select?: readonly string[] } = {}) => {
            const record = versionsOf({ collection, id }).at(-1);
            if (record === undefined || !mayRead(rules, bearers, record)) {
              throw new RaisedDataError("data.not_found", "There is no such record, or you may not see it.");
            }
            const values = shown(bearers, record);
            if (select?.some((name) => !Object.hasOwn(values, name))) {
              throw new RaisedDataError("access.field_denied", "You may not read this field.");
            }
            return { ...values, id, version: record["version"] };
          },
        }),
        move: async (collection: string, id: string, transition: string, values: RecordValues, seen?: Seen) =>
          change({ collection, id }, { transition, values, seen }),
      };
    },
    load: async () => undefined,
    changed: (readers: readonly Principal[]) =>
      written
        .filter((record) => mayRead(rules, readers, record))
        .map((record) => {
          const { owner, id } = collectionIn(rules.model, record.collection);
          const { version } = record;
          return {
            ...{ collection: { owner, id }, id: record.id, version, kind: version === 1 ? "create" : "update" },
            after: shown(readers, record),
          };
        }),
    end: async () => undefined,
  });
}
