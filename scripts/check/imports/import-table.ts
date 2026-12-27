// Which of our packages may import which. For core and public, a table says it. The same table decides the dependencies
// in package.json and the references in tsconfig.json, so that the build order always fits. Elsewhere, the group says it.
import type { Package } from "../packages.ts";

export const table: Record<string, string[]> = {
  contracts: [],
  conditions: ["contracts"],
  schema: ["contracts", "conditions"],
  kernel: ["contracts"],
  database: ["contracts", "conditions", "schema"],
  access: ["contracts", "conditions", "schema"],
  data: ["contracts", "conditions", "schema", "database", "access"],
  actions: ["contracts", "conditions", "schema", "access", "data"],
  jobs: ["contracts", "database", "data", "actions"],
  "control-plane": ["contracts", "schema", "database", "data", "actions"],
  http: ["contracts", "kernel"],
  calls: ["contracts"], // RFC 48
  mail: ["contracts"], // RFC 51
  // `schema` checks the values in an address, and `actions` reads the fields of a definition.
  routes: ["contracts", "schema", "actions"],
  runtime: [
    "contracts",
    "conditions",
    "schema",
    "kernel",
    "database",
    "access",
    "data",
    "actions",
    "jobs",
    "control-plane",
    "http",
    "calls",
    "mail",
    "routes",
    "frame-telemetry",
  ],
  // Runtime and everything below it (RFC 26). No package may import it.
  cli: [
    "contracts",
    "conditions",
    "schema",
    "kernel",
    "database",
    "access",
    "data",
    "actions",
    "jobs",
    "control-plane",
    "http",
    "calls",
    "mail",
    "routes",
    "runtime",
  ],
  sdk: ["contracts"],
  // What the framework hands over to the package that sends it: types alone (RFC 72 rule 13).
  telemetry: ["contracts"],
  // It sends that, and it alone knows OpenTelemetry.
  "frame-telemetry": ["telemetry"],
  // What a program imports to run an app inside itself. The app is made in runtime.
  app: ["contracts", "runtime"],
  // All that runtime may import, and runtime itself (RFC 33 rule 51).
  testing: [
    "contracts",
    "conditions",
    "schema",
    "kernel",
    "database",
    "access",
    "data",
    "actions",
    "jobs",
    "control-plane",
    "http",
    "calls",
    "mail",
    "routes",
    "runtime",
  ],
};
export const tablePlace = "The table is in scripts/check/imports/import-table.ts.";

export const hasTable = ({ group }: Package) => group === "core" || group === "public";

/** What the other groups may import, and the same in words. */
const groupRules: Record<string, { allows: (other: Package) => boolean; text: string }> = {
  capabilities: { allows: ({ name }) => name === "sdk", text: "sdk" },
  plugins: {
    allows: ({ group, name }) => name === "sdk" || group === "capabilities",
    text: "sdk, all in capabilities",
  },
  apps: {
    allows: ({ group, name }) => ["sdk", "client"].includes(name) || group === "capabilities" || group === "plugins",
    text: "sdk, client, all in capabilities and plugins",
  },
};

export function mayImport(importer: Package, other: Package | undefined, inTest: boolean): boolean {
  if (other === undefined) {
    return false;
  }
  if (inTest && other.name === "testing") {
    return true;
  }
  return hasTable(importer)
    ? table[importer.name]?.includes(other.name) === true
    : groupRules[importer.group]?.allows(other) === true;
}

/** The command of `cli` starts an app, so the app lists it. No file of the app imports it. */
export const mayList = (importer: Package, other: Package | undefined, inTest: boolean): boolean =>
  mayImport(importer, other, inTest) || (importer.group === "apps" && other?.name === "cli");

export const forbidden = (importer: Package, imported: string) =>
  `${importer.name} may not import ${imported} (import rule). It may import: ` +
  `${(hasTable(importer) ? table[importer.name]?.join(", ") : groupRules[importer.group]?.text) || "none of our packages"}. ` +
  `Move the code to a package that may. ${hasTable(importer) ? tablePlace : "The rules are in scripts/check/imports/import-table.ts."}`;
