// The page of a project, with the code that runs in the browser. In place of the browser, the test reads the stream.
import assert from "node:assert/strict";
import { test } from "node:test";
import { followInvoices } from "../pages/project.js";
import { codeOf, harborIn, openInvoicing } from "./invoicing-app.ts";

const app = await openInvoicing();

test("the page shows what somebody else has changed, and is not loaded again for it", async () => {
  const company = await app.workspace();
  const { accountant, project, draft } = await harborIn(company);
  const [ben, other] = [await company.member({ roles: ["accountant"], name: "Ben" }), await harborIn(company)];
  const first = await draft("120.00");
  const page = await ben.get(`/projects/${project}/page`);
  assert.match(await page.text(), /<h1>Harbor<\/h1>/u);

  const shown: { id: string; status: string }[][] = [];
  const until = async (isSo: (list: { id: string; status: string }[]) => boolean) => {
    for (const end = Date.now() + 10_000; !isSo(shown.at(-1) ?? []); ) {
      assert.ok(Date.now() < end, JSON.stringify(shown));
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const updates = followInvoices(project, {
    listen: (address: `/${string}`) => new Stream(ben.get(address)),
    read: (address: `/${string}`) => ben.get(address),
    show: (list: { id: string; status: string }[]) => shown.push(list),
    signedOut: () => assert.fail("Ben is signed in."),
  });
  await until((list) => list.length === 1);
  await accountant.post(`/invoices/${first}/send`);
  await until(([invoice]) => invoice?.status === "open");
  await other.draft();
  const second = await draft("20.00");
  await until((list) => list.length === 2);
  assert.deepEqual(
    shown
      .at(-1)
      ?.map(({ id }) => id)
      .toSorted(),
    [first, second].toSorted(),
  );
  updates.close();
});

test("after an answer that is not 200 it tries again, and asks to sign in once nobody is signed in", async () => {
  const said = async (signedIn: boolean) => {
    const { promise, resolve } = Promise.withResolvers<string>();
    const refused = Object.assign(new EventTarget(), { readyState: 2 });
    followInvoices("p1", {
      listen: () => refused,
      read: async () => Response.json({ data: { signedIn } }),
      show: () => {},
      signedOut: () => resolve("sign in"),
      wait: () => resolve("later"),
    });
    refused.dispatchEvent(new Event("error"));
    return promise;
  };
  assert.deepEqual([await said(true), await said(false)], ["later", "sign in"]);
});

test("an answer that fails takes nothing out of the list, and the page is right again afterwards", async () => {
  const stream = Object.assign(new EventTarget(), { readyState: 1, close: () => {} });
  const invoice = { id: "i1", due: "2027-01-01", status: "draft" };
  const answers = [
    Response.json({ records: [invoice] }),
    Response.json({}, { status: 503 }),
    Response.json({ records: [{ ...invoice, status: "open" }] }),
    Response.json({}, { status: 401 }),
  ];
  const shown: string[] = [];
  const { promise: isOver, resolve } = Promise.withResolvers<void>();
  followInvoices("p1", {
    listen: () => stream,
    read: async () => answers.shift() ?? assert.fail("It asks too often."),
    show: (list: { status: string }[]) => shown.push(list.map(({ status }) => status).join()),
    signedOut: resolve,
    wait: (again: () => void) => {
      shown.push("waits");
      again();
      stream.dispatchEvent(new Event("ready"));
    },
  });
  stream.dispatchEvent(new Event("ready"));
  stream.dispatchEvent(new MessageEvent("change", { data: '{"id":"i1"}' }));
  await isOver;
  assert.deepEqual(shown, ["draft", "waits", "open"]);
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
  readonly readyState = 1;
  readonly #stop = new AbortController();

  constructor(answer: Promise<Response>) {
    super();
    void this.#read(answer).catch(() => {});
  }

  close(): void {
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
