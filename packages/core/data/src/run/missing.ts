// Says before the transaction which of the named records somebody cannot reach (RFC 24 rule 53).
import type { Database } from "@unpublished/database";
import { notYet, outOfReach, type RecordStore, type savesOf } from "../save/save.ts";

export const missingFrom =
  (database: Database, options: Parameters<typeof savesOf>[0]): RecordStore["missing"] =>
  async (workspaceId, named) => {
    if (named.some(({ deleted }) => deleted === true)) {
      notYet("looking for a record that is deleted");
    }
    return named.length === 0 ? [] : database.read(workspaceId, (session) => outOfReach(session, options, named));
  };
