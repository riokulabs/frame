// Which address leads where (RFC 37 rules 1 to 6).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CatalogAction, Described, DescribedCollection } from "@unpublished/sdk";
import { type Address, addressesOf, type Found, partsOf } from "../src/address.ts";
import { describe } from "../src/describe/describe.ts";

const id = "0197f0c2-0000-7000-8000-000000000005";
const collection = (name: string, plural: string): DescribedCollection => ({
  ...{ name, plural, owner: name.includes(".") ? name.slice(0, name.indexOf(".")) : "app" },
  ...{ fields: {}, relations: {} },
});
const action = (name: string, target?: string): CatalogAction => ({
  ...{ name, owner: "app", source: "code", version: 1, summary: "Does it", input: {}, output: {} },
  ...{ takesVersion: false, systemWorkspaceOnly: false, permissions: [name], risk: "low" },
  ...{ writes: [], creates: [], changes: [], deletes: [], restores: [], rounds: {}, calls: [], emits: [] },
  ...(target === undefined ? {} : { target }),
});
const ofCollection = (name: string) => [
  action(`${name}.create`),
  action(`${name}.update`, "id"),
  action(`${name}.delete`, "id"),
  action(`${name}.close`, "ticket"),
  action(`${name}.import`),
];
const described: Omit<Described, "settings"> = {
  actions: [...ofCollection("ticket"), ...ofCollection("csat.answer"), action("core.state.read")],
  collections: [collection("ticket", "tickets"), collection("csat.answer", "answers")],
};

function open(off: readonly string[] = []) {
  const made = addressesOf({ ...described, settings: { off } });
  return made.ok ? made.addresses : assert.fail(JSON.stringify(made.problems));
}
const parts = (address: string) => address.split("/").slice(1);

/** What the address leads to, in one text. */
function leads({ leads: to }: Address): string {
  if (to.to === "action") {
    return `${to.action.name}${to.dryRun ? ", dry run" : ""}`;
  }
  return to.to === "document" ? to.name : `${to.to} of ${to.collection.name}`;
}
const shown = (found: Found) =>
  found.ok ? `${leads(found.address)}${found.id === undefined ? "" : ` for ${found.id}`}` : found;

const refused = {
  unknown: { ok: false, code: "request.unknown_address" },
  noRecord: { ok: false, code: "data.not_found" },
  method: (allow: string) => ({ ok: false, code: "request.wrong_method", allow }),
};

/** The table of rule 3 for one collection: the methods with where they lead, and `Allow` for every other one. */
const table = (name: string, at: string): [address: string, methods: Record<string, string>, allow: string][] => [
  [at, { GET: `list of ${name}`, QUERY: `query of ${name}`, POST: `${name}.create` }, "POST, GET, HEAD, QUERY"],
  [`${at}/.query`, { POST: `query of ${name}` }, "POST"],
  [`${at}/.totals`, { QUERY: `totals of ${name}`, POST: `totals of ${name}` }, "QUERY, POST"],
  [
    `${at}/${id}`,
    { GET: `one of ${name} for ${id}`, PATCH: `${name}.update for ${id}`, DELETE: `${name}.delete for ${id}` },
    "PATCH, DELETE, GET, HEAD",
  ],
  [`${at}/${id}/.history`, { GET: `history of ${name} for ${id}` }, "GET, HEAD"],
  [`${at}/${id}/close`, { POST: `${name}.close for ${id}` }, "POST"],
  [`${at}/import`, { POST: `${name}.import` }, "POST"],
  [`${at}/.try`, { POST: `${name}.create, dry run` }, "POST"],
  [
    `${at}/${id}/.try`,
    { PATCH: `${name}.update, dry run for ${id}`, DELETE: `${name}.delete, dry run for ${id}` },
    "PATCH, DELETE",
  ],
  [`${at}/${id}/close/.try`, { POST: `${name}.close, dry run for ${id}` }, "POST"],
  [`${at}/import/.try`, { POST: `${name}.import, dry run` }, "POST"],
];

test("RFC 37 rules 2 to 4: each address leads to one thing, and names its methods to every other one", () => {
  const { find, all } = open();
  const lines = [
    ...table("ticket", "/tickets"),
    ...table("csat.answer", "/csat/answers"),
    ...([
      ["/core/state/read", { POST: "core.state.read" }, "POST"],
      ["/core/state/read/.try", { POST: "core.state.read, dry run" }, "POST"],
      ["/openapi.json", { GET: "openapi.json" }, "GET, HEAD"],
      ["/openapi-3.1.json", { GET: "openapi-3.1.json" }, "GET, HEAD"],
    ] satisfies ReturnType<typeof table>),
  ];
  for (const [address, methods, allow] of lines) {
    for (const method of ["GET", "HEAD", "QUERY", "POST", "PATCH", "DELETE", "PUT", "OPTIONS", "get"]) {
      const expected = methods[method === "HEAD" ? "GET" : method] ?? refused.method(allow);
      assert.deepEqual(shown(find(method, parts(address))), expected, `${method} ${address}`);
    }
  }
  // Nothing else has an address.
  assert.equal(all.length, lines.flatMap(([, methods]) => Object.keys(methods)).length);
});

test("RFC 37 rule 3: what stands in the place of an ID and is none gives data.not_found with every method", () => {
  const { find } = open();
  const wrong = [
    "abc",
    "",
    "create",
    "close",
    "toString",
    ".foo",
    "{id}",
    "null",
    id.toUpperCase(),
    `${id} `,
    "0197f0c2-0000-1000-8000-000000000005", // Of another version than ours.
  ];
  for (const method of ["GET", "HEAD", "QUERY", "POST", "PATCH", "DELETE", "PUT"]) {
    for (const part of wrong) {
      for (const path of [
        ["tickets", part],
        ["tickets", part, "close"],
        ["csat", "answers", part],
      ]) {
        assert.deepEqual(find(method, path), refused.noRecord, `${method} ${path.join("/")}`);
      }
    }
  }
});

test("RFC 37 rules 2 and 5: what no rule gives an address has none", () => {
  const { find } = open();
  for (const path of [
    [],
    ["ticket"],
    ["Tickets"],
    ["tickets", id, "import"],
    ...["create", "update", "delete", ".query", ".totals"].map((part) => ["tickets", id, part]),
    ["tickets", id, "close", "now"],
    ["tickets/import"],
    ["ticket%73"], // The parts are decoded already, and nothing decodes them a second time.
    ["answers"],
    ["csat"],
    ["csat", "tickets"],
    ["app", "tickets"],
    ["core", "members"],
    ["core", "state"],
    ["__proto__"],
    ["constructor"],
  ]) {
    assert.deepEqual(find("GET", path), refused.unknown, path.join("/"));
  }
});

test("RFC 50 rule 14: the members can be read at /core/members, and nothing else can be done there", () => {
  const withMembers = { ...described, collections: [...described.collections, collection("core.member", "members")] };
  const openWith = (off: readonly string[]) => {
    const made = addressesOf({ ...withMembers, settings: { off } });
    return made.ok ? made.addresses : assert.fail(JSON.stringify(made.problems));
  };
  const { find, offers } = openWith([]);
  const lines: [address: string, methods: Record<string, string>, allow: string][] = [
    ["/core/members", { GET: "list of core.member", QUERY: "query of core.member" }, "GET, HEAD, QUERY"],
    ["/core/members/.query", { POST: "query of core.member" }, "POST"],
    ["/core/members/.totals", { QUERY: "totals of core.member", POST: "totals of core.member" }, "QUERY, POST"],
    [`/core/members/${id}`, { GET: `one of core.member for ${id}` }, "GET, HEAD"],
    [`/core/members/${id}/.history`, { GET: `history of core.member for ${id}` }, "GET, HEAD"],
  ];
  for (const [address, methods, allow] of lines) {
    for (const method of ["GET", "HEAD", "QUERY", "POST", "PATCH", "DELETE", "PUT"]) {
      const expected = methods[method === "HEAD" ? "GET" : method] ?? refused.method(allow);
      assert.deepEqual(shown(find(method, parts(address))), expected, `${method} ${address}`);
    }
  }
  assert.ok(offers.includes("core.member.read"));

  const closed = openWith(["core.member.read"]);
  assert.equal(closed.offers.includes("core.member.read"), false);
  for (const [address] of lines) {
    assert.deepEqual(closed.find("GET", parts(address)), refused.unknown, address);
  }
});

test("RFC 37 rule 25: the pattern of an address holds the place of an ID and never the ID", () => {
  const { find } = open();
  const route = (address: string) => {
    const found = find("POST", parts(address));
    return found.ok ? found.address.route : found;
  };
  assert.equal(route(`/tickets/${id}/close`), "/api/v1/tickets/{id}/close");
  assert.equal(route(`/csat/answers/${id}/close/.try`), "/api/v1/csat/answers/{id}/close/.try");
  assert.equal(route("/tickets"), "/api/v1/tickets");
});

test("RFC 37 rule 6: what is off has no address, also not for a dry run, and Allow does not name it", () => {
  const { find, offers, all } = open(["ticket.create", "ticket.update", "ticket.import", "csat.answer.read"]);
  const at = (method: string, address: string) => shown(find(method, parts(address)));
  assert.deepEqual(at("POST", "/tickets"), refused.method("GET, HEAD, QUERY"));
  assert.deepEqual(at("PATCH", `/tickets/${id}`), refused.method("DELETE, GET, HEAD"));
  assert.deepEqual(at("PATCH", `/tickets/${id}/.try`), refused.method("DELETE"));
  // It is no verb any more, so it stands for an ID and is none.
  assert.deepEqual(at("POST", "/tickets/import"), refused.noRecord);
  assert.deepEqual(at("POST", "/tickets/.try"), refused.noRecord);
  assert.deepEqual(at("GET", "/csat/answers"), refused.method("POST"));
  assert.deepEqual(at("GET", `/csat/answers/${id}`), refused.method("PATCH, DELETE"));
  for (const [method, address] of [
    ["HEAD", "/csat/answers"],
    ["QUERY", "/csat/answers"],
    ["HEAD", `/csat/answers/${id}`],
  ] as const) {
    assert.equal(find(method, parts(address)).ok, false, `${method} ${address}`);
  }
  for (const method of ["QUERY", "POST"]) {
    assert.deepEqual(at(method, "/csat/answers/.query"), refused.noRecord);
    assert.deepEqual(at(method, "/csat/answers/.totals"), refused.noRecord);
  }
  assert.deepEqual(at("GET", `/csat/answers/${id}/.history`), refused.unknown);
  assert.deepEqual(offers, [
    ...["ticket.delete", "ticket.close"],
    ...["csat.answer.create", "csat.answer.update", "csat.answer.delete", "csat.answer.close", "csat.answer.import"],
    ...["core.state.read", "ticket.read"],
  ]);
  assert.deepEqual(
    all.filter((address) => /^ticket\.(create|update|import)|of csat/.test(leads(address))),
    [],
  );
});

test("RFC 37 rule 6: an action of a plugin and of the core can be off, and an entry may stand twice", () => {
  const { find } = open(["csat.answer.close", "core.state.read", "core.state.read"]);
  // Nothing else has these addresses, so they are gone.
  for (const address of [`/csat/answers/${id}/close`, `/csat/answers/${id}/close/.try`, "/core/state/read"]) {
    assert.deepEqual(find("POST", parts(address)), refused.unknown, address);
  }
  assert.equal(find("POST", parts(`/tickets/${id}/close`)).ok, true);
});

test("RFC 37 rule 6: with everything of a collection off, nothing says that it is there", () => {
  const { find } = open(["read", "create", "update", "delete", "close", "import"].map((verb) => `ticket.${verb}`));
  for (const address of ["/tickets", `/tickets/${id}`, "/tickets/abc", `/tickets/${id}/close`, "/tickets/.query"]) {
    assert.deepEqual(find("GET", parts(address)), refused.unknown, address);
  }
});

test("RFC 37 rule 6: each entry of off that names nothing is a problem, with the closest name", () => {
  const made = addressesOf({
    ...described,
    settings: { off: ["ticket.craete", "ticket.close", "ticket", "csat.answer.raed"] },
  });
  const unknown = (name: string, fix: string) => ({
    code: "api.unknown_name",
    message: `The setting "off" of rest names "${name}", and there is no such action or collection.`,
    fix,
  });
  assert.deepEqual(made, {
    ok: false,
    problems: [
      unknown("ticket.craete", 'write "ticket.create", or take it out.'),
      unknown("ticket", 'write the name of an action, or of a collection with ".read" behind it, or take it out.'),
      unknown("csat.answer.raed", 'write "csat.answer.read", or take it out.'),
    ],
  });
});

test("RFC 37 rule 2: the parts of a collection's address begin with the key of its plugin", () => {
  assert.deepEqual(partsOf({ name: "ticket", plural: "tickets" }), ["tickets"]);
  assert.deepEqual(partsOf({ name: "csat.answer", plural: "answers" }), ["csat", "answers"]);
});

test("the plugin names each address that it answers, with what stands behind it", () => {
  const described = { actions: [action("ticket.delete", "id")], collections: [collection("ticket", "tickets")] };
  const read = [
    "GET /tickets",
    "QUERY /tickets",
    "POST /tickets/.query",
    "GET /tickets/{id}",
    "GET /tickets/{id}/.history",
  ];
  const named = (address: string, offers: string) => ({ address: address.replace(" ", " /api/v1"), offers });
  const all = [named("DELETE /tickets/{id}", "ticket.delete"), ...read.map((address) => named(address, "ticket.read"))];
  const about = describe({ ...described, settings: { off: [] } });
  assert.deepEqual(about.ok && about.routes, all);
  const closed = describe({ ...described, settings: { off: ["ticket.read"] } });
  assert.deepEqual(closed.ok && closed.routes, all.slice(0, 1));
  const wrong = describe({ ...described, settings: { off: ["ticket.reed"] } });
  assert.deepEqual(wrong.ok || wrong.problems.map(({ code }) => code), ["api.unknown_name"]);
});
