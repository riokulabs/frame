// What a hook reads before the transaction (RFC 24 rule 54).
import type { Database, Session } from "@unpublished/database";
import { findingIn } from "../find/find.ts";
import { collectionIn, get, type RecordStore, type savesOf } from "../save/save.ts";

/** Each call is a transaction by itself, so two of them can see two states. */
export const readFrom =
  (database: Database, options: Parameters<typeof savesOf>[0]): RecordStore["read"] =>
  (workspaceId, bearers) =>
  (name) => {
    const collection = collectionIn(options.model, name);
    const inSession = <T>(work: (session: Session) => Promise<T>) => database.read(workspaceId, work);
    return {
      ...findingIn({ ...options, from: collection.name, bearers, now: new Date().toISOString(), inSession }),
      get: (id, asked = {}) => inSession((session) => get({ ...options, session }, { collection, bearers, id }, asked)),
    };
  };
