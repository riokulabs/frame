// The page of a project, with the script that the app sends for it. It runs here as in a browser, with stand-ins for what a
// browser has.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { codeOf, harborIn, openInvoicing } from "./invoicing-app.ts";

const app = await openInvoicing();
type Path = `/${string}`;

/** Runs the script. `lines` is what stands in the list. Nobody wants to wait for 5 seconds here, so it is `waitMs`. */
async function openPage(project: string, script: Response, ask: (path: Path) => Promise<Response>, waitMs = 1) {
  const page: { lines: readonly string[]; stream?: Stream } = { lines: [] };
  const list = {
    replaceChildren(...items: { textContent: string }[]) {
      page.lines = items.map(({ textContent }) => textContent);
    },
  };
  runInNewContext(await script.text(), {
    document: { body: { dataset: { project } }, querySelector: () => list, createElement: () => ({}) },
    fetch: ask,
    EventSource: class extends Stream {
      static readonly CLOSED = 2;
      constructor(path: Path) {
        super(ask(path));
        page.stream = this;
      }
    },
    setTimeout: (work: () => void) => setTimeout(work, waitMs),
  });
  const until = async (lines: readonly string[]) => {
    for (const end = Date.now() + 10_000; page.lines.join() !== lines.join(); ) {
      assert.ok(Date.now() < end, page.lines.join("\n"));
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  return { page, until };
}

test("the page shows what somebody else has changed, and is not loaded again for it", async () => {
  const company = await app.workspace();
  const { accountant, project, draft } = await harborIn(company);
  const [ben, other] = [await company.member({ roles: ["accountant"], name: "Ben" }), await harborIn(company)];
  const first = await draft("120.00");
  assert.match(await (await ben.get(`/projects/${project}/page`)).text(), /<h1>Harbor<\/h1>/u);
  const { page, until } = await openPage(project, await ben.get("/pages/project.js"), (path) => ben.get(path));
  await until(["2026-02-01: 120.0000 EUR, draft"]);
  await accountant.post(`/invoices/${first}/send`);
  await until(["2026-02-01: 120.0000 EUR, open"]);
  await other.draft();
  await draft("20.00", "EUR", "2026-01-01");
  await until(["2026-01-01: 20.0000 EUR, draft", "2026-02-01: 120.0000 EUR, open"]);
  page.stream?.close();
});

test("after an answer that failed nothing is missing, and the page is right again", async () => {
  const invoice = { id: "i1", due: "2026-02-01", total: { amount: "1", currency: "EUR" }, status: "draft" };
  const world = { status: 200, invoice, asked: 0 };
  const ask = async (path: Path) => {
    world.asked += 1;
    const all = path.includes("?") ? { records: [world.invoice] } : world.invoice;
    return path.endsWith("/live") ? new Response("") : Response.json(all, { status: world.status });
  };
  const { page, until } = await openPage("p1", await (await app.workspace()).stranger.get("/pages/project.js"), ask);
  page.stream?.dispatchEvent(new Event("ready"));
  await until(["2026-02-01: 1 EUR, draft"]);
  world.status = 503;
  world.invoice = { ...invoice, status: "open" };
  page.stream?.dispatchEvent(new MessageEvent("change", { data: '{"id":"i1"}' }));
  for (const before = world.asked; world.asked < before + 3; ) {
    await new Promise((resolve) => setTimeout(resolve, 1)); // It fails, and is asked for again.
  }
  assert.deepEqual(page.lines, ["2026-02-01: 1 EUR, draft"]);
  world.status = 200;
  await until(["2026-02-01: 1 EUR, open"]);
});

test("whoever is signed out, or may not see the invoices any more, reads that, and the page asks for nothing more", async () => {
  const company = await app.workspace();
  const { project } = await harborIn(company);
  for (const [who, text] of [
    [company.stranger, "Sign in again to see the invoices."],
    [await company.member({ roles: ["worker"] }), "You may not see these invoices any more."],
  ] as const) {
    const answers: Promise<Response>[] = [];
    const ask = (path: Path) => {
      const answer = who.get(path);
      answers.push(answer);
      return answer;
    };
    const { page, until } = await openPage(project, await who.get("/pages/project.js"), ask, 100);
    await answers[0]; // The stream is refused.
    page.stream?.close();
    page.stream?.dispatchEvent(new Event("error"));
    await until([text]);
    await new Promise((resolve) => setTimeout(resolve, 250)); // It would try again after 100 milliseconds.
    assert.equal(answers.length, 2);
  }
});

test("nobody else hears anything: no worker, nobody without a sign-in, and no other company", async () => {
  const [company, elsewhere] = [await app.workspace(), await harborIn(await app.workspace())];
  const { project } = await harborIn(company);
  const address = `/projects/${project}/invoices/live` as const;
  const worker = await company.member({ roles: ["worker"] });
  assert.deepEqual(await codeOf(await worker.get(address)), [403, "access.denied"]);
  assert.deepEqual(await codeOf(await company.stranger.get(address)), [401, "auth.required"]);
  assert.deepEqual(await codeOf(await elsewhere.accountant.get(address)), [404, "data.not_found"]);
});

/** As much of `EventSource` as the page needs. */
class Stream extends EventTarget {
  readyState = 1;
  readonly #stop = new AbortController();

  constructor(answer: Promise<Response>) {
    super();
    void this.#read(answer).catch(() => {});
  }

  close(): void {
    this.readyState = 2;
    this.#stop.abort();
  }

  async #read(answer: Promise<Response>): Promise<void> {
    const { body } = await answer;
    let text = "";
    const stream = body?.pipeThrough(new TextDecoderStream()) ?? assert.fail("The answer is no stream.");
    await stream.pipeTo(
      new WritableStream({
        write: (piece) => {
          const messages = (text + piece).split("\n\n");
          text = messages.pop() ?? "";
          for (const message of messages) {
            const [, event = "", data] = /^event: (.+)\ndata: (.+)$/u.exec(message) ?? [];
            this.dispatchEvent(new MessageEvent(event, { data }));
          }
        },
      }),
      { signal: this.#stop.signal },
    );
  }
}
