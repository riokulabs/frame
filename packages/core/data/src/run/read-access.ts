// What a hook reads before the transaction (RFC 24 rule 54).
import type { Database } from "@unpublished/database";
import { collectionIn, get, type RecordStore, type savesOf } from "../save/save.ts";

/** Each call is a transaction by itself, so two of them can see two states. */
export const readFrom =
  (database: Database, options: Parameters<typeof savesOf>[0]): RecordStore["read"] =>
  (workspaceId, bearers) =>
  (name) => {
    const collection = collectionIn(options.model, name);
    return {
      get: (id, asked = {}) =>
        database.read(workspaceId, (session) => get({ ...options, session }, { collection, bearers, id }, asked)),
    };
  };
