// The packages that do not follow every rule for readable code yet, and how many of their functions are too complicated. The
// list only gets shorter: a new package is not on it, and `check` refuses an entry or a number that is no longer right.
import type { Unfinished } from "./readable-code.ts";

export const unfinished: Unfinished = {
  "packages/core/access": {
    rules: ["words", "unique names", "references", "spreads"],
    complicated: 8,
  },
  "packages/core/actions": {
    rules: ["words", "unique names", "references", "spreads"],
    complicated: 6,
  },
  "packages/core/calls": {
    rules: ["words", "unique names", "references", "spreads"],
  },
  "packages/core/cli": {
    rules: ["words", "unique names", "references", "spreads"],
    complicated: 2,
  },
  "packages/core/conditions": {
    rules: ["unique names", "references", "spreads"],
    complicated: 4,
  },
  "packages/core/contracts": {
    rules: ["words", "unique names", "references", "spreads"],
    complicated: 1,
  },
  "packages/core/control-plane": {
    rules: ["words", "unique names", "references", "spreads"],
  },
  "packages/core/data": {
    rules: ["words", "unique names", "references", "spreads"],
    complicated: 7,
  },
  "packages/core/database": {
    rules: ["words", "unique names", "references", "spreads"],
    complicated: 11,
  },
  "packages/core/http": {
    rules: ["words", "unique names", "references", "spreads"],
    complicated: 4,
  },
  "packages/core/kernel": {
    rules: ["words", "unique names", "references", "spreads"],
    complicated: 2,
  },
  "packages/core/runtime": {
    rules: ["words", "unique names", "references", "spreads"],
    complicated: 2,
  },
  "packages/core/schema": {
    rules: ["words", "unique names", "references", "spreads"],
    complicated: 5,
  },
  "packages/plugins/auth-better": {
    rules: ["unique names", "references", "spreads"],
  },
  "packages/plugins/edge-rest": {
    rules: ["words", "unique names", "references", "spreads"],
    complicated: 2,
  },
  "packages/public/sdk": {
    rules: ["references", "spreads"],
  },
  "packages/public/testing": {
    rules: ["words", "unique names", "references", "spreads"],
    complicated: 2,
  },
  scripts: {
    rules: ["words", "unique names", "references", "spreads"],
    complicated: 7,
  },
  tests: {
    rules: ["words", "references", "spreads"],
    complicated: 1,
  },
};
