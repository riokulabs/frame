// Rows for a member with a token and its secrets, without the action that makes them.
import { type Session, stored } from "@unpublished/database";
import type { MadeSecret } from "../../../src/tokens/secret.ts";
import { idOf } from "../../find/support/desk.ts";

export const [ana, token] = [idOf(1), idOf(21)];
export const [past, future] = ["2020-01-01T00:00:00Z", "2090-01-01T00:00:00Z"];
export const time = (text: string | undefined) => (text === undefined ? null : stored("datetime", text));

export interface Given {
  readonly member?: string;
  readonly state?: string;
  readonly id?: string;
  readonly scope?: string;
  readonly endsAt?: string;
  readonly stoppedAt?: string;
  readonly secrets: readonly { readonly made: MadeSecret; readonly endsAt?: string }[];
}

export async function addToken({ build, run, workspaceId }: Session, given: Given): Promise<void> {
  const { member = ana, state = "active", id = token, scope = "everything", endsAt = future } = given;
  const [workspace_id, made_at] = [workspaceId, time(past)];
  await run(
    build.insertInto("sys_member").values({
      ...{ workspace_id, id: member, version: 1, edit_version: 1, kind: "person", user_id: null, state },
      ...{ created_at: made_at, updated_at: made_at },
    }),
  );
  await run(
    build.insertInto("sys_token").values({
      ...{ workspace_id, id, version: 1, member_id: member, name: "shop", scope, days: 90, made_at },
      ...{ ends_at: time(endsAt), stopped_at: time(given.stoppedAt), stopped_by: null },
    }),
  );
  for (const { made, endsAt: end } of given.secrets) {
    await run(
      build.insertInto("sys_token_secret").values({
        ...{ workspace_id, id: made.id, token_id: id, hash: made.hash, first: made.start, made_at },
        ...{ ends_at: time(end), used_at: null },
      }),
    );
  }
}
