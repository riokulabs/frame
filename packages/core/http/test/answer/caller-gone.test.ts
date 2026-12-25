// When the code of a request hears that nobody waits for its answer any more.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { test } from "node:test";
import { ConnectionExchange, type Exchange, RequestExchange } from "../../src/answer/answer.ts";

/** A request in each of the two ways, and how its caller leaves. */
const ways: Readonly<Record<string, () => { readonly exchange: Exchange; readonly hangUp: () => void }>> = {
  "over a connection": () => {
    const response = Object.assign(new EventEmitter(), { writableFinished: false });
    const incoming = { method: "GET", url: "/", rawHeaders: [], headers: {} } as unknown as IncomingMessage;
    const limits = { closing: 1000, taking: 1000 };
    const exchange = new ConnectionExchange(incoming, response as unknown as ServerResponse, limits);
    return { exchange, hangUp: () => response.emit("close") };
  },
  "from a program": () => {
    const caller = new AbortController();
    const request = new Request("http://localhost/", { signal: caller.signal });
    return { exchange: new RequestExchange(request, undefined, 1000), hangUp: () => caller.abort() };
  },
};

for (const [way, begin] of Object.entries(ways)) {
  test(`(S) ${way}, whoever asks for the signal after the caller has left finds it aborted`, () => {
    for (const how of ["the caller hangs up", "the server breaks it off"]) {
      const [early, late] = [begin(), begin()];
      const heard: string[] = [];
      early.exchange.signal.addEventListener("abort", () => heard.push("signal"));
      early.exchange.onLeft(() => heard.push("call"));
      assert.equal(early.exchange.signal.aborted, false);
      for (const { exchange, hangUp } of [early, late]) {
        if (how === "the caller hangs up") {
          hangUp();
        }
        exchange.abort(); // Also a second time, which nobody hears.
      }
      assert.deepEqual(heard, ["call", "signal"], how);
      late.exchange.onLeft(() => heard.push("too late"));
      const { signal } = late.exchange;
      assert.deepEqual(
        [signal.aborted, late.exchange.hasLeft, late.exchange.signal === signal],
        [true, true, true],
        how,
      );
      assert.deepEqual([signal.reason.name, early.exchange.signal.reason.name], ["AbortError", "AbortError"]);
      assert.equal(heard.length, 2);
    }
  });
}
