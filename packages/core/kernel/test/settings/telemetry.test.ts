import assert from "node:assert/strict";
import { test } from "node:test";
import { readTelemetry } from "../../src/settings/telemetry.ts";

const start = "OTEL_EXPORTER_OTLP_";

test("(S) S-057.3 the key for the tool is a secret in every form that a list or an address can have, and in no text", () => {
  const read = readTelemetry(
    {
      [`${start}HEADERS`]: "authorization=Basic%20b25l%3D, x-other=long-second, x-tenant=1",
      [`${start}METRICS_HEADERS`]: "api-key=third, my key=tenth, eleventh",
      [`${start}TRACES_HEADERS`]: "authorization=Bearer fourth",
      [`${start}ENDPOINT`]: "http://fifth:sixth@tool.example/otlp/the-seventh?token=eigh%20th",
      OTEL_TRACES_SAMPLER: "always_on",
    },
    true,
  );
  const secrets = read.secrets.map((secret) => secret.reveal());
  for (const text of [
    "Basic%20b25l%3D",
    "b25l=",
    "long-second",
    "third",
    "fourth",
    "tenth",
    "eleventh",
    "fifth",
    "sixth",
    "/otlp/the-seventh",
    "the-seventh",
    "eigh th",
  ]) {
    assert.ok(secrets.includes(text), text);
  }
  assert.equal(secrets.includes("1"), false, "it would hide every text with a 1 in it");
  const { numbers, traces, warnings = [] } = read.settings ?? {};
  assert.equal(numbers?.url.reveal(), "http://fifth:sixth@tool.example/otlp/the-seventh/v1/metrics?token=eigh%20th");
  assert.deepEqual(
    [numbers, traces].map((one) => one?.headers["authorization"]?.reveal()),
    ["Basic b25l=", "Bearer fourth"],
  );
  assert.deepEqual(
    warnings.map(({ code }) => code),
    ["telemetry.not_encrypted", "telemetry.ignored"],
  );
  const [wrong] = readTelemetry({ [`${start}ENDPOINT`]: "ninth" }, true).problems;
  const said = JSON.stringify([warnings, wrong, numbers]);
  assert.deepEqual(
    [...secrets, "ninth"].filter((secret) => said.includes(secret)),
    [],
  );
});
