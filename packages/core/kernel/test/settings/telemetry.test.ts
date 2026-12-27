import assert from "node:assert/strict";
import { test } from "node:test";
import { readTelemetry } from "../../src/settings/telemetry.ts";

const start = "OTEL_EXPORTER_OTLP_";

test("(S) S-057.3 the key for the tool is a secret in every form that a list or an address can have, and in no text", () => {
  const read = readTelemetry(
    {
      [`${start}HEADERS`]: "authorization=Basic%20b25l%3D, x-other=long-second, x-tenant=1, x-team=team a",
      [`${start}METRICS_HEADERS`]: "api-key=third, my key=tenth, eleventh",
      [`${start}TRACES_HEADERS`]: "authorization=Bearer fourth",
      [`${start}ENDPOINT`]: "http://user:sixth@tool.example/otlp/the-seventh?token=eigh%20th&zone=eu",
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
    "sixth",
    "/otlp/the-seventh",
    "the-seventh",
    "eigh th",
  ]) {
    assert.ok(secrets.includes(text), text);
  }
  // As a secret, each of these would hide nearly every text.
  assert.deepEqual(
    ["1", "a", "user", "eu", "otlp"].filter((word) => secrets.includes(word)),
    [],
  );
  const { numbers, traces, warnings = [] } = read.settings ?? {};
  assert.equal(
    numbers?.url.reveal(),
    "http://user:sixth@tool.example/otlp/the-seventh/v1/metrics?token=eigh%20th&zone=eu",
  );
  assert.deepEqual(
    [numbers, traces].map((one) => one?.headers["authorization"]?.reveal()),
    ["Basic b25l=", "Bearer fourth"],
  );
  assert.deepEqual(
    warnings.map(({ code }) => code),
    ["telemetry.not_encrypted", "telemetry.ignored"],
  );
  const [wrong] = readTelemetry({ [`${start}ENDPOINT`]: "ninth" }, true).problems;
  for (const share of ["2", "-1", "half", "1.2.3"]) {
    const { problems } = readTelemetry({ [`${start}ENDPOINT`]: "http://tool", OTEL_TRACES_SAMPLER_ARG: share }, true);
    assert.deepEqual([problems.length, problems[0]?.where], [1, ["environment: OTEL_TRACES_SAMPLER_ARG"]], share);
  }
  const said = JSON.stringify([warnings, wrong, numbers]);
  assert.deepEqual(
    [...secrets, "ninth"].filter((secret) => said.includes(secret)),
    [],
  );
});
