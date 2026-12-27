// One running app serves many companies, and each request finds its own: by the address, the host or the token.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { askedAtOnce } from "../support/app-with-rest.ts";
import { amounts, codeOf, twoCompanies } from "./support/two-companies.ts";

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

test("(S) who is signed in: for a company where Ben is no member it is the same as for one that there is not", async (t) => {
  const { ask, signIn, remove, change } = await twoCompanies(t);
  const cookie = await signIn("ben");
  const about = async (company: string) => {
    const { status, body, headers } = await ask(`/w/${company}/.auth/me`, { cookie });
    return { status, body, headers: { ...headers, date: "" } };
  };
  const nowhere = await about("nowhere");
  assert.deepEqual([nowhere.status, JSON.parse(nowhere.body)], [200, { data: { signedIn: true } }]);
  assert.match((await about("acme")).body, /"member"/);
  assert.deepEqual(await about("birch"), nowhere);
  await remove("ben", "acme");
  assert.deepEqual(await about("acme"), nowhere);
  await change("birch", ({ build, run, workspaceId }) =>
    run(build.updateTable("sys_workspace").set({ state: "suspended" }).where("workspace_id", "=", workspaceId)),
  );
  assert.deepEqual((await ask("/w/birch/.auth/me", { cookie: await signIn("kim") })).body, nowhere.body);
});

test("(S) who is signed in: a page gets the name and the roles, one that was taken away is missing at once, and after signing out nobody is there", async (t) => {
  const { ask, signIn, hire, change } = await twoCompanies(t);
  const { member } = await hire("eve", "acme", "lead");
  await change("acme", ({ build, run, workspaceId }) =>
    run(
      build
        .updateTable("sys_member")
        .set({ name: "Eve" })
        .where("workspace_id", "=", workspaceId)
        .where("id", "=", member),
    ),
  );
  const cookie = await signIn("eve");
  const me = async () => (await ask("/w/acme/.auth/me", { cookie })).json.data;
  assert.deepEqual(await me(), {
    signedIn: true,
    member: { id: member, name: "Eve", workspace: "acme", roles: ["lead"] },
  });
  await change("acme", ({ build, run, workspaceId }) =>
    run(build.deleteFrom("sys_member_role").where("workspace_id", "=", workspaceId).where("member_id", "=", member)),
  );
  assert.deepEqual((await me()).member.roles, []);
  await ask("/.auth/sign-out", { cookie, body: {} });
  assert.deepEqual(await me(), { signedIn: false });
});
