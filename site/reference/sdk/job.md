# job

Defines work that runs later, and again after an error. [Jobs](../../core/jobs.md) explains when to use it.

```ts
import { job } from "@unpublished/sdk";
```

## Signature

```ts
function job(name: string, code: JobCode): JobDefinition;
```

- **`name`:** a collection, a dot and a word, such as `"invoice.sendReceipt"`. Each name exists once. Roles, the log and [`fw-dev jobs`](../cli/jobs.md) use it.
- **`code`:** what the job takes and does, see below.
- **Returns** the job. Export it, and give it to `later`.

The types of `input` and `writes` flow into `run`: your editor knows each value, and offers `data.invoice.update` only with `writes`.

## Example

```ts title="jobs/confirm.ts"
import { id, job } from "@unpublished/sdk";

export const confirm = job("invoice.confirm", {
  input: { invoice: id("invoice", { required: true }) },
  tries: 3,
  async run({ input, data, job }) {
    const { customer, due } = await data.invoice.get(input.invoice, { select: ["customer", "due"] });
    await fetch("https://ledger.example.com/invoices", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": job.id },
      body: JSON.stringify({ customer, due }),
      signal: job.signal,
    });
  },
});
```

## JobCode

| Property | Type                           | Default           | What it does                                                                                  |
| -------- | ------------------------------ | ----------------- | --------------------------------------------------------------------------------------------- |
| `run`    | `(given: JobInput) => unknown` | needed            | The code. Its promise is awaited, and its value is not used                                   |
| `input`  | `Record<string, Shape>`        | `{}`              | The fields that `later` has to give                                                           |
| `writes` | `string[]`                     | only reads        | The collections or fields that it changes, such as `"invoice"` or `"invoice.status"`          |
| `calls`  | `string[]`                     | none              | The actions that it runs with `run`. Only with `writes`                                       |
| `emits`  | `string[]`                     | none              | The events that it emits with `emit`. Only with `writes`                                      |
| `runsAs` | `string`                       | whoever caused it | A role of the app, whose rights it has                                                        |
| `tries`  | `number`, 1 to 10              | `10`              | How often it is tried                                                                         |
| `tryFor` | `Duration`, up to `"7 days"`   | off               | For how long it is tried. Not together with `tries`                                           |
| `upTo`   | `number`, up to 10,000,000     | 100,000           | How many jobs may follow from one request, if this job is the first in the chain that says so |
| `rounds` | `Record<string, RoundingRule>` | none              | How `round` and `divide` round, by a name for each rule                                       |

## JobInput

| Property    | Type                                  | What it is                                                                               |
| ----------- | ------------------------------------- | ---------------------------------------------------------------------------------------- |
| `input`     | the values of `input`                 | What `later` gave                                                                        |
| `data`      | `ReadData`, or `Data` with `writes`   | The records, with the rights of the job                                                  |
| `can`       | `(right, field?) => Promise<boolean>` | Whether whoever caused the job has a right. Not with `runsAs`, and it throws in a plugin |
| `run`       | `(action, input) => Promise<object>`  | Runs an action in the same transaction. Only with `writes`                               |
| `emit`      | `(event, record) => void`             | Says that something happened to a record. Only with `writes`                             |
| `newId`     | `() => string`                        | A new ID, the same in each try. Only with `writes`                                       |
| `later`     | `(job, input, { after }?) => void`    | Starts another job, saved together with the end of this one                              |
| `use`       | `(service) => …`                      | Gives a service with the same `data`                                                     |
| `log`       | `Log`                                 | Writes to the log, with the number of the request that caused the job                    |
| `measure`   | `Measure`                             | Runs a function and gives what it gives. A job has no line for a slow request            |
| `now`       | `string`                              | When this try began, such as `"2026-12-25T09:00:00.000Z"`                                |
| `settings`  | `Settings`                            | In the job of a plugin, the settings of the plugin                                       |
| `workspace` | `string`                              | The ID of the company                                                                    |
| `linkTo`    | `(path) => string`                    | The whole address of a path of the app                                                   |
| `job`       | `JobTry`                              | Which job this is, see below                                                             |

With `rounds`, `round` and `divide` are there too.

## JobTry

| Property | Type                         | What it is                                                                   |
| -------- | ---------------------------- | ---------------------------------------------------------------------------- |
| `id`     | `string`                     | The same in each try. Give it to the services you call as an idempotency key |
| `try`    | `number`                     | Counts from 1                                                                |
| `signal` | `AbortSignal`                | Aborted when nobody waits for this try any more                              |
| `giveUp` | `(message: string) => never` | Ends the job as failed. It is not tried again                                |

## Errors at the start

The app does not start, and names every mistake with its file.

| `code`                   | When                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| `job.invalid_definition` | A wrong name, an unknown option, `tries` beside `tryFor`, or `calls` and `emits` without `writes` |
| `job.duplicate_name`     | Two jobs have the same name                                                                       |

## Errors when it runs

See [failed jobs](../../core/jobs.md#failed-jobs).

## Related

`every` · `on` · `service` · [`fw-dev jobs`](../cli/jobs.md)
