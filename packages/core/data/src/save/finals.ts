// What has to hold at the end of an action, however often it changed something (RFC 24 rule 8, RFC 23 rule 6).
import { decide, type Rule } from "@unpublished/access";
import { holds } from "@unpublished/conditions";
import type { Session, Table } from "@unpublished/database";
import type { AnyCollection } from "@unpublished/schema";
import { loadedFor } from "./loaded.ts";
import { tableIn } from "./places.ts";
import { afterRule, hasCondition, refusalOf } from "./rights.ts";

export interface Tested {
  readonly collection: AnyCollection;
  readonly id: string;
  readonly rule: Rule;
}

export interface Finals {
  /** A record was written, and `rule` was tested for it just before. */
  changed(tested: Tested): void;
  /** The target of an action from code, with the parts of the right to it that held before. */
  asked(target: Tested): void;
  /** Another change can have undone what held at the first one. */
  check(): Promise<void>;
}

export function finalsOf({
  session,
  tables,
}: {
  readonly session: Session;
  readonly tables: readonly Table[];
}): Finals {
  let changes = 0;
  const changed: (Tested & { readonly at: number })[] = [];
  const targets: Tested[] = [];
  /** Nothing if it was deleted: then only what was tested before counts. */
  const loaded = ({ collection, id }: Tested, rule: Rule) =>
    loadedFor(session, tables, { table: tableIn(tables, collection), id, rule });
  return {
    changed(tested) {
      changes += 1;
      changed.push({ ...tested, at: changes });
    },
    asked(target) {
      targets.push(target);
    },
    async check() {
      for (const target of targets) {
        const rule = afterRule(target.rule);
        const isAsBefore = changes === 0 && target.rule.sides.every(({ parts }) => parts.every((part) => !part.after));
        const record = isAsBefore || !hasCondition(rule) ? undefined : await loaded(target, rule);
        const decision = record && decide({ rule, reading: "new record", record, after: "no change", fields: [] });
        if (decision?.ok === false) {
          throw refusalOf(decision, []);
        }
      }
      for (const tested of changed) {
        const rule: Rule = { ...tested.rule, sides: [] };
        // Nothing changed after the last one, so its test was the final one.
        const record = rule.must.length === 0 || tested.at === changes ? undefined : await loaded(tested, rule);
        const broken = record && rule.must.find(({ must }) => !holds(must, record, rule.params));
        if (broken !== undefined) {
          throw refusalOf({ ok: false, code: "access.restricted", message: broken.message }, []);
        }
      }
    },
  };
}
