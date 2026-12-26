// What a job without `writes` hears when it tries to change something.
import { byName } from "@unpublished/actions";
import { safeText, safeValue } from "@unpublished/contracts";

/** The same records. A method that is not there says which word is missing, and not "is not a function". */
export const namingWrites = (job: string, data: object): object =>
  byName((name) => {
    const collection = (data as Readonly<Record<string, object>>)[name] ?? {};
    return new Proxy(collection, {
      get(target, method) {
        if (typeof method !== "string" || method === "then" || method === "toJSON" || method in target) {
          return Reflect.get(target, method);
        }
        const what = `The job ${safeText(job)} only reads, so data[${safeValue(name)}] has no ${safeValue(method)}.`;
        throw new TypeError(`${what} To change records, add writes: [${safeValue(name)}] to the job.`);
      },
    });
  });
