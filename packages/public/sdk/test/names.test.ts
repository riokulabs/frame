import assert from "node:assert/strict";
import { test } from "node:test";
import * as contracts from "@unpublished/contracts";
import * as sdk from "@unpublished/sdk";

test("RFC 20 rule 50: `sdk` gives these values, each the same as in contracts", () => {
  const fields = "bigint boolean choice date datetime decimal flag float id integer money number period state string";
  const names = [
    ...`${fields} target text time zonedDatetime`.split(" "),
    ...["changeRecords", "defineAction", "defineHook", "definePlugin"],
    ...["allow", "defineAttribute", "defineRestriction", "defineRole", "except", "field", "related"],
    ...[
      "lt",
      "lte",
      "gt",
      "gte",
      "oneOf",
      "empty",
      "notEmpty",
      "not",
      "some",
      "none",
      "both",
      "all",
      "today",
      "now",
      "startOf",
    ],
    ...["contains", "startsWith", "ieq", "icontains", "istartsWith", "includes"],
    ...["AmountError", "CallError", "closestName", "DataError", "Decimal", "Money"],
    ...["signature", "signed", "standardWebhooks", "stripe", "unchecked"],
    ...[
      "around",
      "every",
      "extend",
      "html",
      "job",
      "load",
      "on",
      "redirect",
      "refuse",
      "remove",
      "replace",
      "reply",
      "route",
      "service",
      "shown",
      "singleton",
    ],
  ];
  assert.deepEqual(Object.keys(sdk).sort(), names.sort());
  const inContracts = new Map<string, unknown>(Object.entries(contracts));
  for (const [name, value] of Object.entries(sdk)) {
    assert.equal(value, inContracts.get(name), name);
  }
});
