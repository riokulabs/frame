// Whoever loses what they listened with hears not one byte more, while the others go on (RFC 68 rules 20 to 31). Everything
// is lost and saved in another process, and nobody tells the server.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { accountsOf, type Session, stored } from "@unpublished/database";
import { twoCompanies } from "../run/support/two-companies.ts";
import { changeOf, listen, listening, messagesOf, type Page, ready, until } from "./support/page.ts";

const routes = `import { around, id, route } from "@unpublished/sdk";
  export const own = route("GET /live/payments", { handle: ({ data }) => data.payment!.changes() });
  export const some = route("GET /live/large", { handle: ({ data }) => data.payment!.changes({ where: { amount: 7 } }) });
  export const leads = route("GET /live/leads", { roles: ["lead"], runsAs: "sender", handle: ({ data }) => data.payment!.changes() });
  export const rule = around("/live/ruled", { roles: ["lead"] });
  export const ruled = route("GET /live/ruled", { runsAs: "sender", handle: ({ data }) => data.payment!.changes() });
  export const named = route("GET /live/of/:project", {
    params: { project: id("project") }, runsAs: "sender", handle: ({ data }) => data.payment!.changes(),
  });`;
const past = stored("datetime", "2020-01-01T00:00:00Z");

test("(S) S-108.6: whoever signed out, or lost the token, the role, the seat or the named project, hears no byte more", async (t) => {
  const place = await twoCompanies(t, {}, { "routes/live.ts": routes });
  const { headers, port, hire, signIn, act, change, control, ask, projects } = place;
  const token = async (company: "acme" | "birch" = "acme") => {
    const made = await act(company, "core.token.create", { name: "shop", scope: "read" });
    return { id: String(made["id"]), token: String(made["secret"]) };
  };
  const birch = await token("birch");
  const page = async (path: string, sent: Parameters<typeof headers>[0]) =>
    listening(t, port, `/w/${sent.token === birch.token ? "birch" : "acme"}${path}`, headers(sent));
  const pays = async (amount: number) => String((await act("acme", "payment.create", { name: "P", amount }))["id"]);
  const people = ["out", "changed", "removed", "bare", "demoted", "named", "again"] as const;
  const hired = new Map<string, { readonly user: string; readonly member: string }>();
  const cookies = new Map<string, string>();
  for (const person of people) {
    hired.set(person, await hire(person, "acme", "lead"));
    cookies.set(person, await signIn(person));
  }
  const cookieOf = (person: string) => ({ cookie: cookies.get(person) ?? assert.fail(person) });
  const [stopped, over, replaced, sound] = [await token(), await token(), await token(), await token()];
  const project = projects.acme[0] ?? assert.fail();

  const losing: Readonly<Record<string, Page>> = {
    "signed out": await page("/live/payments", cookieOf("out")),
    "the password changed": await page("/live/payments", cookieOf("changed")),
    "the token stopped": await page("/live/payments", { token: stopped.token }),
    "the token ended": await page("/live/payments", { token: over.token }),
    "the token replaced": await page("/live/payments", { token: replaced.token }),
    "the member removed": await page("/live/payments", cookieOf("removed")),
    "a new member since then, with the same sign-in": await page("/live/payments", cookieOf("again")),
    "the role lost": await page("/live/payments", cookieOf("bare")),
    "a role of the route lost, although another one reads": await page("/live/leads", cookieOf("demoted")),
    "a role of a rule around the route lost, although another one reads": await page(
      "/live/ruled",
      cookieOf("demoted"),
    ),
    "the project in the address lost, although another one reads": await page(`/live/of/${project}`, cookieOf("named")),
  };
  const ben = { cookie: await signIn("ben") };
  const going: Readonly<Record<string, Page>> = {
    "with a sign-in": await page("/live/payments", ben),
    "in another browser of the one who signs out": await page("/live/payments", { cookie: await signIn("out") }),
    "with a token": await page("/live/payments", { token: sound.token }),
    "with a role of the route": await page("/live/leads", ben),
    "with a role of a rule around the route": await page("/live/ruled", ben),
    "with a project": await page(`/live/of/${project}`, ben),
  };
  const filtered = await page("/live/large", ben);
  const elsewhere = await page("/live/payments", birch);

  const first = await pays(1);
  const all = [...Object.values(losing), ...Object.values(going)];
  const haveHeard = (id: string, pages: readonly Page[]) =>
    until(
      () => pages.every(({ heard }) => heard.text.includes(id)),
      () => pages.map(({ heard }) => heard.text),
    );
  await haveHeard(first, all);

  assert.equal((await ask("/.auth/sign-out", { ...cookieOf("out"), body: {} })).status, 200);
  await accountsOf(control).removeSignInsOf(hired.get("changed")?.user ?? "");
  const memberIs = (person: string) => hired.get(person)?.member ?? assert.fail(person);
  await change("acme", async ({ build, run, workspaceId }: Session) => {
    const tokens = (id: string, set: object) =>
      run(build.updateTable("sys_token").set(set).where("workspace_id", "=", workspaceId).where("id", "=", id));
    await tokens(stopped.id, { stopped_at: past });
    await tokens(over.id, { ends_at: past });
    const secrets = build.updateTable("sys_token_secret").set({ ends_at: past });
    await run(secrets.where("workspace_id", "=", workspaceId).where("token_id", "=", replaced.id));
    const lose = (person: string) =>
      run(
        build
          .updateTable("sys_member_role")
          .set({ role: person === "demoted" ? "worker" : "none" })
          .where("workspace_id", "=", workspaceId)
          .where("member_id", "=", memberIs(person)),
      );
    await lose("bare");
    await lose("demoted");
    await lose("named");
  });
  await place.remove("removed", "acme");
  await change("acme", ({ build, run, workspaceId }: Session) =>
    run(
      build
        .updateTable("sys_member")
        .set({ user_id: "019b0000-0000-7000-8000-0000000000ff" })
        .where("workspace_id", "=", workspaceId)
        .where("id", "=", memberIs("again")),
    ),
  );
  assert.notEqual((await hire("again", "acme", "lead", hired.get("again")?.user)).member, memberIs("again"));

  const second = await pays(7);
  await haveHeard(second, [...Object.values(going), filtered]);
  const third = await pays(7);
  await haveHeard(third, [...Object.values(going), filtered]);
  for (const [what, one] of Object.entries(losing)) {
    // Also no end: that would say that something was saved. It comes at the next full minute of the stream.
    assert.deepEqual([messagesOf(one), one.heard.isOver], [[ready, changeOf(first)], false], what);
  }
  for (const [what, one] of Object.entries(going)) {
    assert.deepEqual(messagesOf(one), [ready, ...[first, second, third].map((id) => changeOf(id))], what);
  }
  assert.deepEqual(messagesOf(filtered), [ready, changeOf(second), changeOf(third)]);
  assert.deepEqual(messagesOf(elsewhere), [ready], "of another company");
  // Whoever comes back hears why, as an ordinary answer.
  const again = await listen(t, port, "/w/acme/live/payments", headers(cookieOf("out")));
  assert.equal(again.status, 401);
  assert.ok(![...all, filtered].some(({ heard }) => heard.text.includes(stopped.token)));
  assert.doesNotMatch(place.output.stderr, /look_failed|unexpected/u);
});
