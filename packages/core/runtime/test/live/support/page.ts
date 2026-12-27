// A page that listens, as a browser does.
import assert from "node:assert/strict";
import { get as ask, type IncomingMessage } from "node:http";
import type { TestContext } from "node:test";

export async function listen(t: TestContext, port: number, path: string, headers: Readonly<Record<string, string>>) {
  const { promise, resolve, reject } = Promise.withResolvers<IncomingMessage>();
  const request = ask({ port, path, headers }, resolve).on("error", reject);
  t.after(() => request.destroy());
  const answer = await promise;
  /** `isWhole`: it has ended, and was not cut off. */
  const heard = { text: "", isOver: false, isWhole: false };
  answer.setEncoding("utf8").on("data", (piece: string) => {
    heard.text += piece;
  });
  answer
    .on("error", () => {})
    .on("close", () => {
      heard.isOver = true;
      heard.isWhole = answer.complete;
    });
  return { status: answer.statusCode, headers: answer.headers, heard, leave: () => request.destroy() };
}
export type Page = Awaited<ReturnType<typeof listen>>;

/** One that has its first `ready`. */
export async function listening(...given: Parameters<typeof listen>): Promise<Page> {
  const page = await listen(...given);
  assert.equal(page.status, 200, given[2]);
  await until(
    () => page.heard.text.includes("ready"),
    () => page.heard,
  );
  return page;
}

export async function until(isSo: () => boolean, what: () => unknown, ms = 10_000): Promise<void> {
  const limit = Date.now() + ms;
  while (!isSo()) {
    assert.ok(Date.now() < limit, `Not in time: ${JSON.stringify(what())}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

export const ready = 'event: ready\ndata: {"gone":false}';
export const changeOf = (id: string, version = 1) => `event: change\ndata: {"id":"${id}","version":${version}}`;
/** Without the first line, which differs each time, and without signs of life. */
export const messagesOf = ({ heard }: Page): readonly string[] =>
  heard.text
    .replace(/^retry: \d+\n\n/u, "")
    .split("\n\n")
    .filter((one) => one !== "" && one !== ":");
