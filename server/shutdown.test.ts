import assert from "node:assert/strict";
import test from "node:test";
import { gracefulShutdown, resolveShutdownTimeoutMs } from "./shutdown.ts";

test("shutdown timeout defaults to 15000 and ignores values below 1000", () => {
  assert.equal(resolveShutdownTimeoutMs(undefined), 15000);
  assert.equal(resolveShutdownTimeoutMs("500"), 15000);
  assert.equal(resolveShutdownTimeoutMs("4000"), 4000);
});

test("graceful shutdown stops jobs, closes the server, then closes pools", async () => {
  const order: string[] = [];
  const exits: number[] = [];
  await gracefulShutdown({
    signal: "SIGTERM",
    timeoutMs: 15000,
    stopScheduling: async () => {
      order.push("jobs");
    },
    closeServer: async () => {
      order.push("http");
    },
    closePools: async () => {
      order.push("pools");
    },
    log: () => {},
    exit: (code) => {
      exits.push(code);
    },
  });
  assert.deepEqual(order, ["jobs", "http", "pools"]);
  assert.deepEqual(exits, [0]);
});

test("graceful shutdown exits 1 when close exceeds the timeout", async () => {
  const exits: number[] = [];
  const logs: string[] = [];
  await gracefulShutdown({
    signal: "SIGINT",
    timeoutMs: 1000,
    stopScheduling: async () => {},
    closeServer: () => new Promise(() => {}),
    closePools: async () => {
      throw new Error("pools should wait for the server");
    },
    log: (line) => logs.push(line),
    exit: (code) => {
      exits.push(code);
    },
  });
  assert.deepEqual(exits, [1]);
  assert.match(logs.join("\n"), /timed out after 1000ms/);
});
