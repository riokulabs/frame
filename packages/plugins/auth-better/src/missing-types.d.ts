// The types of Better Auth use four names that the types of Node.js do not have. This file is for the build alone: nothing
// loads it, and it is not in what is built.
import "bun-types/sqlite.d.ts"; // The module "bun:sqlite" of Bun, another runtime.

declare global {
  type HeadersInit = ConstructorParameters<typeof Headers>[0];
  type BufferSource = NodeJS.BufferSource;
  type JsonWebKey = import("node:crypto").webcrypto.JsonWebKey;
}
