// A request with a repeat key may come twice: the action runs once, and both get the first answer (RFC 23).
import type { Principal } from "@unpublished/access";
import type { CatalogAction, Checked, Json } from "@unpublished/contracts";
import type { RequestKey } from "@unpublished/data";
import { hashOf, plainForm } from "@unpublished/schema";
import { type ActionAnswer, type ActionFailure, cutFor, failure } from "./answer.ts";
import type { Beforehand } from "./beforehand.ts";
import { namesIn, readBy } from "./names.ts";
import type { ActionRequest, World } from "./perform.ts";
import { isOfToken } from "./token-actions.ts";

const longest = 190;
/** In bytes. A larger answer of a route is not kept, or a few keys would fill the table. */
const largestKept = 1_048_576;

/** Neither database can keep half a character, and PostgreSQL no U+0000. */
export const wrongKey = ({ key }: Pick<ActionRequest, "key">): ActionFailure | undefined =>
  key === undefined || (key !== "" && [...key].length <= longest && key.isWellFormed() && !key.includes("\0"))
    ? undefined
    : failure("request.invalid");

/** Who asks, for all that counts for one caller alone. */
export const callerOf = ({ asker }: Pick<ActionRequest, "asker">): string =>
  `${asker.kind}:${hashOf(plainForm(asker as unknown as Json)).replace("sha256:", "")}`;

export interface Repeat {
  readonly key: RequestKey;
  /** Of what came in, before any hook changed it. */
  readonly inputHash: string;
}
type Sent = Pick<Checked, "values"> & { readonly seen: Checked["seen"] };
/** Another request has the key: its answer is there, or it is still running. */
export type Taken = "there" | "busy";

export function repeatOf(request: ActionRequest, { values, seen }: Sent, now: string): Repeat | undefined {
  const { key, action, cause, once } = request;
  const isOnce = once !== undefined;
  return key === undefined
    ? undefined
    : {
        key: {
          // Not under the role: with another name, it would take each old message for a new one.
          ...{ caller: isOnce ? "message" : callerOf(request), action, key, ofJob: cause === "job", now },
          ...(isOnce && { keptFor: once }),
        },
        inputHash: isOnce ? "message" : hashOf(plainForm({ values, seen: seen ?? null } as unknown as Json)),
      };
}

/** What is saved with the key: what the first caller got, and never a secret. */
interface Kept {
  readonly output: Readonly<Record<string, Json>>;
  readonly hidden: boolean;
  /** The answer had a secret or was too large, or a route said that it is not to be kept. */
  readonly isShownOnce: boolean;
  /** The action deleted its own target. Absent in what an older release saved. */
  readonly isTargetDeleted?: boolean;
}

export function keptOf(
  action: CatalogAction,
  { output, hidden }: Pick<Extract<ActionAnswer, { readonly ok: true }>, "output" | "hidden">,
  { isOfRoute, isTargetDeleted }: { readonly isOfRoute: boolean; readonly isTargetDeleted: boolean },
): Json {
  const { answer, secret } = output;
  const isShownOnce = isOfRoute
    ? typeof answer !== "string" || Buffer.byteLength(answer) > largestKept
    : isOfToken(action) && secret !== undefined;
  const kept: Kept = { output: (isShownOnce ? {} : output) as Kept["output"], hidden, isShownOnce };
  return { ...kept, ...(isTargetDeleted && { isTargetDeleted }) };
}

/** Finds the answer to an earlier request with the same key, and `waiting` also for one that is still running. */
type Saved = (when: "first" | "again" | "waiting") => Promise<ActionAnswer | undefined>;

interface AskedAgain extends Pick<Checked, "values"> {
  readonly request: ActionRequest;
  readonly action: CatalogAction;
  readonly asking: readonly Principal[];
  readonly isOfRoute: boolean;
}

/** What it finds shows only what the caller may read now. */
export const savedAnswer =
  ({ data: later }: World, asked: AskedAgain, { key, inputHash }: Repeat, early: Beforehand): Saved =>
  async (when) => {
    if (when !== "first") {
      await early.end();
    }
    // Whoever comes later wants to know what was saved meanwhile, and may have to wait for it.
    const data = when === "first" ? early : later;
    const found = await data.answerOf(asked.request.workspaceId, key, when === "waiting");
    if (found === undefined || found === "busy") {
      return found && failure("request.in_progress");
    }
    return found.inputHash === inputHash
      ? shownAgain(data, asked, found.answer as unknown as Kept)
      : failure("request.key_reused");
  };

async function shownAgain(
  data: Pick<Beforehand, "missing" | "read">,
  { request: { workspaceId, asker }, action, asking, values, isOfRoute }: AskedAgain,
  { output, hidden, isShownOnce, isTargetDeleted }: Kept,
): Promise<ActionAnswer> {
  // Nobody knows what in the answer of a route is of which record. So it is shown as a whole, or not at all.
  const named = isOfRoute ? readBy(namesIn(action, values), action, asking) : [];
  if (isShownOnce || (named.length > 0 && (await data.missing(workspaceId, named)).length > 0)) {
    return failure("request.replay_unavailable");
  }
  const deleted = isTargetDeleted && action.target !== undefined ? values[action.target] : undefined;
  const sight = { changes: [], read: data.read(workspaceId, asking, asker), isSaved: true, deleted };
  const cut = await cutFor(action, { given: values, output }, sight);
  return { ok: true, output: cut.output, hidden: hidden || cut.hidden, repeated: true };
}

/** Runs the action, unless an earlier request with the same key did. `isClaimed`: `run` has asked for the key before anything else. */
export async function onlyOnce(
  run: () => Promise<ActionAnswer | Taken>,
  saved?: Saved,
  { isClaimed = false } = {},
): Promise<ActionAnswer> {
  const first = isClaimed ? undefined : await saved?.("first");
  if (first !== undefined) {
    return first;
  }
  const answer = await run();
  if (typeof answer !== "object") {
    return (answer === "there" ? await saved?.("again") : undefined) ?? failure("request.in_progress");
  }
  if (answer.ok || saved === undefined) {
    return answer;
  }
  // The first request may have been saved in the meantime, and then this refusal would be wrong.
  const later = await saved("waiting").catch(() => undefined);
  const isUnknown =
    answer.code === "system.outcome_unknown" && later?.ok === false && later.code === "request.in_progress";
  return later === undefined || isUnknown ? answer : later;
}
