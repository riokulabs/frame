// The one or two databases of a running app: the one with the records, and the control database of an app with many
// companies.
import { type Database, openDatabase } from "@unpublished/database";
import type { AppDatabase } from "../prepare/prepare.ts";

/** For the few questions about who asks and in which company. One more stands beside them, as for the other database. */
const controlConnections = 5;

export interface BothDatabases {
  readonly records: Database;
  /** Absent in an app with one company. */
  readonly control?: Database;
}
export interface DatabasesToOpen {
  readonly ofRecords: Omit<AppDatabase, "controlName">;
  readonly ofControl: Omit<AppDatabase, "controlName"> | undefined;
  /** What is open already stays open for the next call, also when the other one cannot be reached. */
  open(): Promise<BothDatabases>;
  /** Those that somebody began to open. */
  begun(): { readonly records: Promise<Database> | undefined; readonly control: Promise<Database> | undefined };
}

export function databasesOf({ controlName, ...ofRecords }: AppDatabase): DatabasesToOpen {
  const max = Math.min(ofRecords.max ?? controlConnections, controlConnections);
  const ofControl = controlName === undefined ? undefined : { ...ofRecords, name: controlName, max };
  const records = openingOnce(ofRecords);
  const control = ofControl && openingOnce(ofControl);
  return {
    ofRecords,
    ofControl,
    async open() {
      const both = { records: await records.open() };
      return control === undefined ? both : { ...both, control: await control.open() };
    },
    begun: () => ({ records: records.begun(), control: control?.begun() }),
  };
}

function openingOnce(options: Omit<AppDatabase, "controlName">) {
  let opening: Promise<Database> | undefined;
  return {
    open(): Promise<Database> {
      opening ??= openDatabase(options).catch((error: unknown) => {
        opening = undefined;
        throw error;
      });
      return opening;
    },
    begun: () => opening,
  };
}
