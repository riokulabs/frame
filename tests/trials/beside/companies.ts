// Runs in a container beside the database, for our app alone: makes the companies and their people, with a token for each, and
// as many tents as the other two apps get from SQL. The app runs in development for that, so no mail has to be sent.
import { Browser, find, password, run, startApp, url } from "./our-app.ts";
import { type Tokens, tentsOf } from "./world.ts";

run("migrate", "expand");
for (const company of Object.keys(tentsOf)) {
  run("workspace", "create", company);
}
const app = await startApp();
async function person(name: string, company: string, roles: string): Promise<Browser> {
  const browser = new Browser();
  const address = `${name}@example.com`;
  await browser.ask(app.link);
  await browser.ask("/.auth/sign-up", { address });
  const link = await find(new RegExp(`Mail to ${address}[^]*?Your code: (\\S+)`, "u"));
  await browser.ask("/.auth/finish", { link, password });
  run("member", "add", `--workspace=${company}`, `--address=${address}`, `--roles=${roles}`);
  return browser;
}
const newToken = (browser: Browser, company: string): Promise<{ readonly id: string; readonly secret: string }> =>
  browser.ask(`/w/${company}/api/v1/core/token/create`, { name: "trial", scope: "everything" });
const tokenOf = async (browser: Browser, company: string) => (await newToken(browser, company)).secret;

// The app lets only a few people sign up from one address. So Ana works for all three companies.
const [ana, visitor, leaves] = [
  await person("ana", "acme", "clerk"),
  await person("visitor", "acme", "visitor"),
  await person("leaves", "acme", "clerk"),
];
for (const company of ["other", "few"]) {
  run("member", "add", `--workspace=${company}`, "--address=ana@example.com", "--roles=clerk");
}
const { secret: ended, id: endedId } = await newToken(ana, "acme");
const tokens: Tokens = {
  ...{ clerk: await tokenOf(ana, "acme"), other: await tokenOf(ana, "other"), few: await tokenOf(ana, "few") },
  ...{ visitor: await tokenOf(visitor, "acme"), ended, endedId },
  ...{ leaves: await tokenOf(leaves, "acme"), leavesId: (await leaves.ask("/w/acme/.auth/me")).data.member.id },
};
await person("olga", "acme", "core.owner,clerk");

for (const [company, token] of [
  ["acme", tokens.clerk],
  ["other", tokens.other],
  ["few", tokens.few],
] as const) {
  let left = tentsOf[company];
  await Promise.all(
    Array.from({ length: 16 }, async () => {
      for (; left > 0; ) {
        left -= 1;
        const answer = await fetch(`${url}/api/v1/tents`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ name: `Tent ${left}` }),
        });
        if (answer.status !== 201) {
          throw new Error(`A tent was answered with ${answer.status}: ${await answer.text()}`);
        }
        await answer.arrayBuffer();
      }
    }),
  );
}
await app.stop();
process.stdout.write(`tokens ${JSON.stringify(tokens)}\n`);
