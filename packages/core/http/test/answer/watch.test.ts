// Whether somebody watches the reader of a small answer. How a large one is cut stands in `taking.test.ts`.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { test } from "node:test";
import { ConnectionExchange } from "../../src/answer/answer.ts";

test("(S) a small answer that the system has not taken is cut after its time, and one that it has taken is not", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const answered = async (waiting: number) => {
    const response = Object.assign(new EventEmitter(), {
      writableLength: 0,
      destroyed: false,
      writeHead() {},
      end: () => Object.assign(response, { writableLength: waiting }),
      destroy: () => Object.assign(response, { destroyed: true }),
    });
    const incoming = {
      method: "GET",
      url: "/",
      rawHeaders: [],
      headers: {},
      complete: true,
      socket: { bytesWritten: 500 },
    };
    const exchange = new ConnectionExchange(
      incoming as unknown as IncomingMessage,
      response as unknown as ServerResponse,
      { closing: 1000, taking: 60_000 },
    );
    await exchange.send({ status: 200, headers: {}, body: "small" });
    return response;
  };
  const [taken, stuck] = [await answered(0), await answered(5)];
  t.mock.timers.tick(59_999);
  assert.equal(stuck.destroyed, false);
  t.mock.timers.tick(10_001);
  assert.deepEqual([taken.destroyed, stuck.destroyed], [false, true]);
});
