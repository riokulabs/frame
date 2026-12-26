// One running app serves many companies, and each request finds its own: by the address, the host or the token.
import assert from "node:assert/strict";
import { test } from "node:test";
import { askedAtOnce } from "../support/app-with-rest.ts";
import { amounts, twoCompanies } from "./support/two-companies.ts";

type Answer = { readonly status?: number | undefined; readonly json?: { readonly code?: string } };
const codeOf = ({ status, json }: Answer) => [status, json?.code];
const notFound = [404, "workspace.not_found"];
const byNumber = (a: number, b: number) => a - b;
type Asked = Awaited<ReturnType<Awaited<ReturnType<typeof twoCompanies>>["ask"]>> & { readonly first?: unknown };
interface Wanted {
  readonly what: string;
  readonly ask: () => Promise<Asked>;
  /** What of the answer is compared. Without it, the whole of it. */
  readonly found?: (answer: Asked) => unknown;
  readonly wanted: unknown;
  /** Sent again, it saves nothing twice. */
  readonly isOnce?: true;
}

test("(S) of 200 mixed requests of two companies, each gets and changes only what is its own", {
  timeout: 120_000,
}, async (t) => {
  const { ask, signIn, tokenFor, projects, companies, send, payments } = await twoCompanies(t);
  const kinds = {
    acme: { cookie: await signIn("ben"), token: await tokenFor("acme"), other: "birch" },
    birch: { cookie: await signIn("kim"), token: await tokenFor("birch"), other: "acme" },
  } as const;
  /** One of each kind, for one company. `number` stands in the text of a change, so it is the same text in both. */
  const eachOf = (company: "acme" | "birch", number: number): readonly Wanted[] => {
    const { cookie, token, other } = kinds[company];
    const [at, times] = [`/w/${company}`, amounts[company]];
    const place = number % 5;
    const [own, foreign] = [String(projects[company][place]), String(projects[other][place])];
    const totals = [5, String(15 * times)];
    const pay = () =>
      ask(`${at}/pay`, {
        ...{ cookie, headers: { "Idempotency-Key": `"key ${number}"` } },
        body: { name: `paid ${number}`, amount: times },
      });
    const message = { id: `message ${number}`, company: companies[company], amount: times };
    return [
      { what: "a service", ask: () => ask(`${at}/totals`, { cookie }), wanted: totals },
      { what: "a token", ask: () => ask("/totals", { token }), wanted: totals },
      {
        what: "a load",
        ask: () => ask(`${at}/one/${own}`, { cookie }),
        wanted: [`P${place + 1}`, (place + 1) * times],
      },
      {
        what: "a foreign ID",
        ask: () => ask(`${at}/one/${foreign}`, { cookie }),
        found: codeOf,
        wanted: [404, "data.not_found"],
      },
      { what: "an open route", ask: () => ask(`${at}/shown`), wanted: [String(15 * times)] },
      {
        what: "a list",
        ask: () => ask(`${at}/api/v1/projects`, { cookie }),
        found: ({ json }) => json.records?.map(({ amount }: { amount: number }) => amount).toSorted(byNumber),
        wanted: [1, 2, 3, 4, 5].map((one) => one * times),
      },
      {
        what: "a repeat",
        isOnce: true,
        async ask() {
          const first = await pay();
          return first.status === 200 ? { ...(await pay()), first: first.json } : first;
        },
        found: ({ status, json, first }) => [
          status,
          first !== undefined && JSON.stringify(first) === JSON.stringify(json),
        ],
        wanted: [200, true],
      },
      {
        what: "a message",
        isOnce: true,
        ask: () => send("/paid", message),
        found: ({ status }) => status,
        wanted: 200,
      },
    ];
  };
  // An open route takes 60 a minute from one sender, so 13 rounds of 16 fit.
  const rounds = Array.from({ length: 13 }, (_, number) => [eachOf("acme", number), eachOf("birch", number)]);
  const all = rounds.flatMap(([acme = [], birch = []]) => acme.flatMap((one, index) => [one, birch[index] ?? one]));
  assert.ok(all.length >= 200);
  const at = (index: number) => all[index] ?? assert.fail("no such request");
  const answers = await askedAtOnce(
    all.length,
    (index) => at(index).ask(),
    (index) => at(index).isOnce === true,
  );
  assert.deepEqual(
    answers.map((answer, index) => [at(index).what, (at(index).found ?? (({ json }) => json))(answer)]),
    all.map(({ what, wanted }) => [what, wanted]),
  );

  const numbers = Array.from({ length: 13 }, (_, number) => number);
  const names = [...numbers.map((one) => `message ${one}`), ...numbers.map((one) => `paid ${one}`)].toSorted();
  assert.deepEqual(await payments("acme"), { names, sum: 26 });
  assert.deepEqual(await payments("birch"), { names, sum: 260 });
});

test("(S) all that name a company have to agree, and every other request hears the same", async (t) => {
  const { ask, signIn, tokenFor, inProduction, directory } = await twoCompanies(t);
  const row = { id: "019b0000-0000-7000-8000-0000000000c1", name: "cedar", state: "provisioning", epoch: 1 } as const;
  await directory.add(row);
  const hosts = { APP__CORE__PUBLIC_URL: "https://app.example.com", APP__CORE__WORKSPACE_HOST: "*.example.com" };
  const token = await tokenFor("acme");
  const onServer = await inProduction(hosts);
  const withHeader = await inProduction({ ...hosts, APP__CORE__WORKSPACE_HEADER: "true" });
  /** What it hears, without the number of the request. */
  const heard = async ({ status, json, headers }: Awaited<ReturnType<typeof ask>>) => {
    const { request: _, ...others } = json;
    return { status, others, headers: Object.keys(headers).toSorted() };
  };
  for (const [path, headers] of [
    ["/totals", {}],
    ["/w/acme/totals", {}],
    ["/totals", { Host: "acme.example.com" }],
    ["/w/acme/totals", { Host: "ACME.example.com:443" }],
    ["/w/acme/totals", { Host: "app.example.com" }],
    // Without the setting, this header counts for nothing.
    ["/w/acme/totals", { "X-Workspace": "birch" }],
  ] as const) {
    assert.deepEqual((await onServer(path, { token, headers })).json, [5, "15"], `${path} ${JSON.stringify(headers)}`);
  }
  const unknown = await heard(await onServer("/w/nobody/totals", { token }));
  assert.deepEqual([unknown.status, unknown.others.code], notFound);
  for (const [path, headers] of [
    ["/w/birch/totals", {}],
    ["/w/acme/totals", { Host: "birch.example.com" }],
    ["/totals", { Host: "birch.example.com" }],
    ...["cedar", "Acme", "acme.", "a".repeat(64), "default"].map((name) => [`/w/${name}/totals`, {}] as const),
  ] as const) {
    const answer = await onServer(path, { token, headers });
    assert.deepEqual(await heard(answer), unknown, `${path} ${JSON.stringify(headers)}`);
  }
  assert.deepEqual(await heard(await withHeader("/totals", { token, headers: { "X-Workspace": "birch" } })), unknown);

  // Ben is signed in, and in Acme alone. His request has to name it.
  const cookie = await signIn("ben");
  assert.equal((await ask("/w/acme/totals", { cookie })).status, 200);
  const invented = await heard(await ask("/w/nobody/totals", { cookie }));
  assert.deepEqual([invented.status, invented.others.code], notFound);
  for (const path of ["/w/birch/totals", "/w/cedar/totals", "/totals"]) {
    assert.deepEqual(await heard(await ask(path, { cookie })), invented, path);
  }
  // Whoever is not signed in learns nothing about companies.
  const strangers = [await heard(await ask("/w/acme/totals")), await heard(await ask("/w/nobody/totals"))];
  assert.deepEqual([strangers[0]?.status, strangers[0]?.others.code], [401, "auth.required"]);
  assert.deepEqual(strangers[0], strangers[1]);
});

test("(S) somebody in two companies has the rights of the one that the request names", async (t) => {
  const { ask, signIn, tokenFor, remove, payments } = await twoCompanies(t);
  const cookie = await signIn("ana");
  const body = { name: "By Ana", amount: 1 };
  const [lead, worker] = await Promise.all([
    ask("/w/acme/pay", { cookie, body }),
    ask("/w/birch/pay", { cookie, body }),
  ]);
  assert.deepEqual([lead.status, codeOf(worker)], [200, [403, "access.denied"]]);
  assert.deepEqual([(await payments("acme")).names, (await payments("birch")).names], [["By Ana"], []]);

  await remove("ana", "acme");
  assert.deepEqual(codeOf(await ask("/w/acme/pay", { cookie, body })), notFound);
  assert.deepEqual((await ask("/w/birch/totals", { cookie })).json, [5, "150"]);
  assert.deepEqual(codeOf(await ask("/w/birch/totals", { token: await tokenFor("acme") })), notFound);
});

test("(S) a signed message counts for the company that it names, once in each, whatever its address says", async (t) => {
  const { ask, companies, send, payments } = await twoCompanies(t);
  const forAcme = { id: "m1", company: companies.acme, amount: 1 };
  const forBirch = { ...forAcme, company: companies.birch };
  for (const message of [forAcme, forBirch, forAcme, forBirch]) {
    assert.equal((await send("/paid", message)).status, 200);
  }
  assert.equal((await send("/w/acme/paid", { ...forAcme, id: "m2" })).status, 200);
  const unknown = "019b0000-0000-7000-8000-0000000000f1";
  for (const [path, message] of [
    ["/w/birch/paid", forAcme],
    ["/w/birch/paid", { ...forAcme, id: "m3" }],
    ["/w/nobody/paid", { ...forAcme, id: "m3" }],
    ["/paid", { ...forAcme, id: "m3", company: unknown }],
    ["/paid", { ...forAcme, id: "m3", company: "acme" }],
  ] as const) {
    assert.deepEqual(codeOf(await send(path, message)), [404, "data.not_found"], path);
  }
  assert.deepEqual(codeOf(await ask("/w/acme/paid", { body: forAcme })), [401, "auth.required"]);
  assert.deepEqual([(await payments("acme")).names, (await payments("birch")).names], [["m1", "m2"], ["m1"]]);
});

test("(S) an open route looks for a company only if it needs one, and counts a stranger once for all of them", async (t) => {
  const { ask, signIn } = await twoCompanies(t);
  assert.deepEqual((await ask("/hello")).json, ["hello"]);
  assert.deepEqual((await ask("/w/nobody/hello")).json, ["hello"]);
  for (let number = 0; number < 60; number += 1) {
    assert.deepEqual(codeOf(await ask(`/w/invented-${number}/shown`)), [404, "data.not_found"]);
  }
  assert.deepEqual(codeOf(await ask("/w/acme/shown")), [429, "limit.exceeded"]);
  // Somebody whom this server has not seen gets in all the same.
  assert.equal((await ask("/w/birch/totals", { cookie: await signIn("kim") })).status, 200);
});

test("(S) what a server remembers for one company counts in no other, and a new company is there within seconds", async (t) => {
  const { ask, signIn, create, companies, send } = await twoCompanies(t);
  const cookie = await signIn("ana");
  const page = await ask("/w/acme/api/v1/projects?limit=2", { cookie });
  const [, next = assert.fail(String(page.headers.link))] = /<([^>]+)>/u.exec(String(page.headers.link)) ?? [];
  assert.match(next, /^\/w\/acme\//u);
  assert.equal((await ask(next, { cookie })).json.records.length, 2);
  const inBirch = await ask(next.replace("/w/acme/", "/w/birch/"), { cookie });
  assert.deepEqual(codeOf(inBirch), [422, "data.page_mark_invalid"]);

  const asked = () => ask("/w/dune/shown");
  assert.deepEqual(codeOf(await asked()), [404, "data.not_found"]);
  const dune = await create("dune");
  assert.ok(!Object.values(companies).includes(dune));
  // A message names it by its ID, and nobody has asked for that before.
  assert.equal((await send("/paid", { id: "m1", company: dune, amount: 1 })).status, 200);
  const end = performance.now() + 8000; // A name that was not there is kept for 5 seconds.
  while ((await asked()).status !== 200) {
    assert.ok(performance.now() < end, "the new company is not there");
    await new Promise((goOn) => setTimeout(goOn, 250));
  }
});

test("(S) while the control database is away, whoever signed in hears that the server is busy, and the rest goes on", async (t) => {
  const { ask, signIn, tokenFor, companies, send, cutControl, payments } = await twoCompanies(t);
  const cookie = await signIn("ben");
  const token = await tokenFor("acme");
  const invented = `${token.slice(0, -4)}AAAA`;
  // The server knows Acme from these, and has never heard of Birch.
  assert.equal((await ask("/totals", { token })).status, 200);
  assert.equal((await ask("/w/acme/shown")).status, 200);
  cutControl(true);
  const forAcme = { id: "m1", company: companies.acme, amount: 1 };
  for (const [what, answer, ...heard] of [
    ["a sign-in", await ask("/w/acme/totals", { cookie }), 503, "system.busy"],
    ["a sign-in at a company that is not known here", await ask("/w/birch/totals", { cookie }), 503, "system.busy"],
    [
      "signing in",
      await ask("/.auth/sign-in", { body: { address: "kim@example.com", password: "any" } }),
      503,
      "system.busy",
    ],
    ["a token", await ask("/totals", { token }), 200, undefined],
    ["an invented token", await ask("/totals", { token: invented }), 401, "auth.required"],
    ["a message", await send("/paid", forAcme), 200, undefined],
    [
      "a message for the other",
      await send("/paid", { ...forAcme, company: companies.birch }),
      503,
      "workspace.unavailable",
    ],
    ["an open route", await ask("/w/acme/shown"), 200, undefined],
    ["an open route of the other", await ask("/w/birch/shown"), 503, "workspace.unavailable"],
    ["an open route without a company", await ask("/hello"), 200, undefined],
  ] as const) {
    assert.deepEqual(codeOf(answer), heard, what);
  }
  assert.deepEqual([(await payments("acme")).names, (await payments("birch")).names], [["m1"], []]);

  cutControl(false);
  const end = performance.now() + 10_000; // A connection that was cut is noticed at its next use.
  while ((await ask("/w/acme/totals", { cookie })).status !== 200) {
    assert.ok(performance.now() < end, "it did not work again");
    await new Promise((goOn) => setTimeout(goOn, 50));
  }
});

test("(S) a link leads to the company of the request, however that was named, and never to the host that came", async (t) => {
  const { ask, signIn, tokenFor, projects, companies, send, inProduction } = await twoCompanies(t);
  const [project = ""] = projects.acme;
  const token = await tokenFor("acme");
  const onServer = await inProduction({
    ...{ APP__CORE__PUBLIC_URL: "https://app.example.com", APP__CORE__WORKSPACE_HOST: "*.example.com" },
  });
  const [byPath, byHost] = [`https://app.example.com/w/acme/one/${project}`, `https://acme.example.com/one/${project}`];
  for (const [before, Host, link] of [
    ["/w/acme", "app.example.com", byPath],
    ["", "app.example.com", byPath], // The token alone names it.
    ["", "acme.example.com", byHost],
    ["/w/acme", "acme.example.com:4443", byHost],
  ] as const) {
    const sent = { token, headers: { Host } };
    assert.deepEqual((await onServer(`${before}/link/${project}`, sent)).json, [link]);
    const { host, pathname } = new URL(link);
    assert.deepEqual((await onServer(pathname, { token, headers: { Host: host } })).json, ["P1", 1], "it is followed");
    const moved = await onServer(`${before}/moved/${project}`, sent);
    assert.deepEqual([moved.status, moved.headers.location], [303, `${before}/one/${project}`]);
    assert.deepEqual((await onServer(String(moved.headers.location), sent)).json, ["P1", 1], "it is followed");
  }

  // An open route that has looked for no company: somebody else may get the link that a stranger asks for.
  for (const [path, Host] of [
    ["/w/evil.example.net%23/where", "acme.example.com"],
    ["/where", "3221226219#.example.com"],
  ] as const) {
    const { status, json } = await onServer(path, { headers: { Host } });
    assert.ok(status >= 400 || json[0] === "https://app.example.com/shown", JSON.stringify([path, Host, json]));
  }

  // In development, without a public address, and for whoever is signed in at one company.
  const cookie = await signIn("ben");
  const [link = ""] = (await ask(`/w/acme/link/${project}`, { cookie })).json;
  assert.match(link, /^http:\/\/localhost:\d+\/w\/acme\/one\//u);
  assert.deepEqual((await ask(new URL(link).pathname, { cookie })).json, ["P1", 1]);
  // A message names the company by its ID, and the link has its name.
  const [paid = ""] = (await send("/paid", { id: "m1", company: companies.birch, amount: 1 })).json;
  assert.equal(new URL(paid).pathname, "/w/birch/shown");
  const where = async (path: string) => new URL((await ask(path)).json[0]).pathname;
  assert.deepEqual([await where("/w/acme/where"), await where("/where")], ["/w/acme/shown", "/shown"]);
});
