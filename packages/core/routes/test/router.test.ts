import assert from "node:assert/strict";
import { test } from "node:test";
import { route } from "@unpublished/contracts";
import { foundIn, routerFor } from "./support/routed-app.ts";

const handle = () => "";

test("a fixed word wins over a placeholder, whichever file comes first", () => {
  const word = route("GET /invoices/overdue", { handle });
  const placeholder = route("GET /invoices/:invoice", { handle });
  for (const router of [routerFor(word, placeholder), routerFor(placeholder, word)]) {
    assert.equal(foundIn(router, "GET", "/invoices/overdue").route.name, "GET /invoices/overdue");
    const found = foundIn(router, "GET", "/invoices/17");
    assert.equal(found.route.name, "GET /invoices/:invoice");
    assert.deepEqual([...found.parts], [["invoice", "17"]]);
  }
  // A word that leads nowhere does not hide the placeholder beside it.
  const router = routerFor(route("GET /projects/new/:step", { handle }), route("GET /:area/:name/list", { handle }));
  assert.deepEqual(
    [...foundIn(router, "GET", "/projects/old/list").parts],
    [
      ["area", "projects"],
      ["name", "old"],
    ],
  );
});

test("HEAD goes where GET goes, and another method names those that there are", () => {
  const router = routerFor(
    route("GET /hello", { handle }),
    route("DELETE /hello", { roles: ["core.owner"], handle }),
    route("QUERY /search", { handle }),
  );
  assert.equal(foundIn(router, "HEAD", "/hello").route.name, "GET /hello");
  assert.deepEqual(router.find("PUT", ["hello"]), { allowed: ["GET", "HEAD", "DELETE"] });
  assert.deepEqual(router.find("GET", ["search"]), { allowed: ["QUERY"] });
});

test("capital letters count, and no placeholder takes an address of the framework", () => {
  const router = routerFor(route("GET /Hello", { handle }), route("GET /:first/:second", { handle }));
  assert.equal(router.find("GET", ["hello"]), undefined);
  assert.equal(router.find("GET", [".auth", "me"]), undefined);
  assert.equal(router.find("GET", ["w", "harbor"]), undefined);
});
