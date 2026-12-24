// The packages that do not follow every rule for readable code yet. The list only gets shorter: a new package is not on it,
// and `check` refuses an entry that is no longer needed.
import type { Unfinished } from "./readable-code.ts";

export const unfinished: Unfinished = {
  "packages/core/access": ["words", "unique names", "references", "spreads", "complexity"],
  "packages/core/actions": ["words", "unique names", "references", "spreads", "complexity"],
  "packages/core/calls": ["words", "unique names", "references", "spreads"],
  "packages/core/cli": ["words", "unique names", "references", "spreads", "complexity"],
  "packages/core/conditions": ["unique names", "references", "spreads", "complexity"],
  "packages/core/contracts": ["words", "unique names", "references", "spreads", "complexity"],
  "packages/core/control-plane": ["words", "unique names", "references", "spreads"],
  "packages/core/data": ["words", "unique names", "references", "spreads", "complexity"],
  "packages/core/database": ["words", "unique names", "references", "spreads", "complexity"],
  "packages/core/http": ["words", "unique names", "references", "spreads", "complexity"],
  "packages/core/kernel": ["words", "unique names", "references", "spreads", "complexity"],
  "packages/core/runtime": ["words", "unique names", "references", "spreads", "complexity"],
  "packages/core/schema": ["words", "unique names", "references", "spreads", "complexity"],
  "packages/plugins/auth-better": ["unique names", "references", "spreads"],
  "packages/plugins/edge-rest": ["words", "unique names", "references", "spreads", "complexity"],
  "packages/public/sdk": ["references", "spreads"],
  "packages/public/testing": ["words", "unique names", "references", "spreads", "complexity"],
  scripts: ["words", "unique names", "references", "spreads", "complexity"],
  tests: ["words", "references", "spreads", "complexity"],
};
