// The keys of requests that may come twice, and the answers that the first ones got. A key is a row that only one can
// have, saved in the transaction of the action. So a request that failed leaves none.
import type { Json } from "@unpublished/contracts";
import { type Database, type Session, stored } from "@unpublished/database";
import type { RecordStore, RequestKey } from "./save.ts";

/** How the answer is written. A server of an older release does not guess what a higher number means. */
const form = 1;
const keptMs = 24 * 60 * 60 * 1000;
const day = 24 * 60 * 60 * 1000;
const table = "sys_request_key";

type Claimed = Awaited<ReturnType<Session["claim"]>>;

const oldest = ({ now }: RequestKey) => stored("datetime", new Date(Date.parse(now) - keptMs).toISOString());

/** The last day that both databases know. */
const never = "9999-12-31T00:00:00.000Z";
/**
 * Whatever counts for longer than 24 hours is written as saved later by so much. So everybody who looks for old keys leaves
 * it alone until then, also the deletion at night.
 */
function savedAt({ keptFor, now }: RequestKey) {
  const from = keptFor === "30 days" ? new Date(Date.parse(now) + 30 * day - keptMs).toISOString() : now;
  return stored("datetime", keptFor === "always" ? never : from);
}

export async function claimKey(session: Session, key: RequestKey, inputHash: string): Promise<Claimed> {
  const { build, rows, run, workspaceId } = session;
  if (!key.ofJob) {
    // Reading waits for nobody. On MariaDB, deleting also waits for a new row that another request is saving, and longer
    // than `claim` does.
    const old = build
      .selectFrom(table)
      .select("key")
      .where("workspace_id", "=", workspaceId)
      .where("caller", "=", key.caller)
      .where("action", "=", key.action)
      .where("key", "=", key.key)
      .where("saved_at", "<=", oldest(key));
    if ((await rows(old, { key: "text" })).length > 0) {
      await run(
        build
          .deleteFrom(table)
          .where("workspace_id", "=", workspaceId)
          .where("caller", "=", key.caller)
          .where("action", "=", key.action)
          .where("key", "=", key.key)
          .where("saved_at", "<=", oldest(key)),
      );
    }
  }
  return session.claim(table, {
    ...{ workspace_id: workspaceId, caller: key.caller, action: key.action, key: key.key },
    ...{ input_hash: inputHash, form, saved_at: savedAt(key) },
  });
}

/** Only after `claimKey` in the same transaction. */
export async function saveAnswer({ build, run, workspaceId }: Session, key: RequestKey, answer: Json): Promise<void> {
  const query = build
    .updateTable(table)
    .set({ answer: stored("json", answer) })
    .where("workspace_id", "=", workspaceId)
    .where("caller", "=", key.caller)
    .where("action", "=", key.action)
    .where("key", "=", key.key);
  await run(query);
}

/** Undoes the transaction that only asked whether somebody is saving a key. */
class OnlyAsked extends Error {}

export const answersIn =
  (database: Database): RecordStore["answerOf"] =>
  async (workspaceId, key, wait) => {
    const saved = () => database.read(workspaceId, (session) => savedIn(session, key));
    const first = await saved();
    if (first !== undefined || !wait) {
      return first;
    }
    // A row that is not saved yet cannot be read. Who tries to take the key waits for whoever is saving it.
    let claimed: Claimed = "new";
    const ask = async (session: Session) => {
      claimed = await session.claim(table, {
        ...{ workspace_id: workspaceId, caller: key.caller, action: key.action, key: key.key },
        ...{ input_hash: "", form, saved_at: savedAt(key) },
      });
      throw new OnlyAsked();
    };
    await database.transaction(workspaceId, ask).catch((error: unknown) => {
      if (!(error instanceof OnlyAsked)) {
        throw error;
      }
    });
    return claimed === "new" ? undefined : claimed === "busy" ? "busy" : saved();
  };

async function savedIn({ build, rows, workspaceId }: Session, key: RequestKey) {
  const query = build
    .selectFrom(table)
    .select(["input_hash", "answer", "form"])
    .where("workspace_id", "=", workspaceId)
    .where("caller", "=", key.caller)
    .where("action", "=", key.action)
    .where("key", "=", key.key);
  const kept = key.ofJob ? query : query.where("saved_at", ">", oldest(key));
  const [row] = await rows(kept, { input_hash: "text", answer: "json", form: "integer" }, { isByKey: true });
  if (row === undefined) {
    return undefined;
  }
  return Number(row.form) > form ? "busy" : { inputHash: String(row.input_hash), answer: row.answer as Json };
}
