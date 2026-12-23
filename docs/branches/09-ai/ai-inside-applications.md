# AI features inside applications

AI providers, generated values and search by meaning are optional plugins with core contracts for cost, origin and access. An application with no AI plugin loses nothing else (FND-03). Numbers are starting defaults.

## Provider contract

There are two capabilities, `core.ai.chat` and `core.ai.embed`, because a provider may offer only one (AIN-09, FND-04).

```
const result = await ai.chat({
  model: "fast",               // an alias, set per environment
  purpose: "ticket.summary",   // for limits and reports
  messages, output: SummarySchema,
  maxOutputTokens: 400, signal,
});
```

| Topic             | Rule                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------ |
| Model names       | Code uses aliases. Configuration maps them to a provider and exact model                                     |
| Where it runs     | In a job or a streaming response, never inside an action's transaction (DAT-07)                              |
| Streaming         | One event format: text, tool request, usage, finish and error                                                |
| Structured output | Checked by us even if the provider claims to enforce it. One repair attempt, then an error                   |
| Failure           | Timeouts and overload retry. Refusals and invalid input do not. A second provider is used only if configured |
| Keys              | From the application, or from a workspace's own connection (CON-13). They are never shown or logged          |
| Content logs      | Off. Token counts, timing and cost are always recorded                                                       |

**Metering.** The money budget is zero until an administrator sets one. Before a call, the expected maximum cost is reserved from the workspace budget. The real use is settled afterward and added to the usage counters (SHR-04). A crashed call keeps its reservation until it expires, so spending can be overcounted but not missed. If a workspace uses its own key, token limits still apply and money limits do not.

**Data leaving the system.** Each purpose lists the fields it may send. A secret field can never be sent. A field classed as personal is left out unless the purpose names that class (TRU-07). The provider's region must be allowed for the workspace (TRU-11). A workspace can disable AI, or allow only named providers. Changing a provider that receives customer data is a configuration change with an audit entry.

## Origin of generated values

A field can opt in to origin tracking (AIN-10). The record then stores, for that field:

| Item      | Example                                        |
| --------- | ---------------------------------------------- |
| Who       | `person`, `agent`, `model`, `import` or `rule` |
| Reference | Run ID, model and prompt version               |
| Source    | Record and version the value was made from     |
| Review    | Reviewer and time, or empty                    |

- Automatic generation never replaces a value a person wrote. It can save a suggestion beside it.
- Editing a generated value makes the person its author. Approving it unchanged keeps the AI origin and adds the review.
- When the source changes, the value is marked out of date. It is not regenerated unless the field asks for it.
- Origin is available in the API, so a website can label AI content.

This is stored with the record because the log may be deleted earlier. It adds no storage to fields that do not opt in.

## Search by meaning

Embeddings are derived data. They can be deleted and rebuilt at any time (AIN-11).

1. A commit queues the changed record.
2. A job splits the text and creates embeddings. Each piece keeps the workspace, record, stable field ID, locale, layer and record version.
3. A search first limits by workspace and by fields the caller may read.
4. The engine returns candidate IDs.
5. One SQL query with the normal access plan keeps only permitted records and current versions.

Step 5 is one query for the whole set, so it fits the rule against checking each record separately (AUT-02). If too few results remain, the search asks for more candidates, up to 1,000. It then returns a short page marked `incomplete` (DAT-35). It never explains that hidden matches existed.

| Topic                     | Rule                                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------------- |
| Model change              | Build a second index, compare, then switch. Vectors from two models are never mixed       |
| Deletion                  | Removing a record removes its pieces in the same workflow. Erasure waits for confirmation |
| Delay                     | Seconds to minutes. New text is still found by word search                                |
| Combined results          | Word and meaning results are merged by rank, not by raw score                             |
| Passages given to a model | Include record ID, version and link, and are marked untrusted                             |

Word search remains the default, and vector storage is a separate capability. Both supported databases can provide it, with different limits, so the core promises no vector field (DAT-36).

## Depends on

- FND-03, FND-04: optional plugins and capabilities.
- DAT-05, DAT-07, DAT-13: field IDs, transactions and the commit record.
- AUT-02, DAT-35, DAT-36: one access plan, candidate search and the vector capability.
- BEH-03: jobs for generation and indexing.
- CON-11, CON-13: outbound rules and provider keys.
- TRU-01, TRU-07, TRU-11: secrets, data classes and regions.
- SHR-01, SHR-04: budgets and usage counters.

## Affects

- DAT: origin storage per field.
- EXP: review marks, suggestions and usage reports.
- TRU: erasure must reach pieces and vectors, and list AI providers that receive data.
- OPS: rebuilding an index is a tracked, resumable job.
