# Agent guardrails

We assume any agent may already have read hostile text, and limit what a misled agent can do. Detecting every injected instruction is not possible, so no safeguard here depends on detection. Numbers are starting defaults.

## Why the server cannot track trust

MCP requests are independent. The server cannot know what else is in the model's context, such as a web page or another tool's output. Labels on stored content (AIN-02) help the model, but they do not stop an attack. The rules below therefore apply to every agent call (AIN-05).

| Layer           | Rule                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------- |
| Access          | The agent cannot exceed the person it acts for, or its own service account, and works in one workspace         |
| Outward effects | Sending mail, sharing, calling an outside address or changing a webhook is always at least `risky`             |
| Recipients      | An application may lower replies to people already in a thread to `low`. A new recipient always needs approval |
| Settings        | Roles, grants, secrets, plugins and agent limits are never available to agents                                 |
| Links           | Remote images and links in agent-written text are not loaded automatically                                     |
| Volume          | Limits on records read as well as written                                                                      |

A grant with private data, untrusted content and an outward action has all it needs to leak data. The grant screen warns about that combination and suggests removing one part.

The paper [Design Patterns for Securing LLM Agents](https://arxiv.org/abs/2506.08837) argues for structural patterns with a cost in usefulness. For agents that run inside an application, the AI plugin offers two such structures:

- **Reader and actor.** One model call reads untrusted text and returns only values that match a strict schema, such as a category. It has no tools. A second call acts on those values.
- **Fixed plan.** The agent chooses its actions before it reads untrusted content. The content can change values inside the plan, but cannot add steps.

## Risk levels

| Level     | Examples                               | Agent default |
| --------- | -------------------------------------- | ------------- |
| low       | Edit a draft, add a tag, internal note | Runs          |
| risky     | Publish, send, bulk change, delete     | Approval      |
| forbidden | Change roles, read secrets, purge      | Refused       |

A level can depend on input. A bulk change of more than 25 records is always `risky`. A plugin may raise a level, but only the application's configuration may lower one.

## Approval

An approval covers one exact request (AIN-06). The stored request holds the action and its version, the input, the record versions, the plan and the requesting grant.

1. The agent calls `run_risky_action`. The action does not run. The result is `held`, with an operation ID. If no approval plugin is installed, the action is refused (BEH-07).
2. A person sees the plan in the admin, not the agent's description of it. The agent's reason is shown separately and marked as written by AI.
3. A person signs in and approves. They need permission for the same action. A person may approve a request from their own agent, unless the action declares that it needs a second person. In that case the agent counts as its person, so self-approval fails (AUT-13).
4. The server checks both parties' access and all record versions again. If a record has changed, the request returns to step 1.
5. The action runs once as the agent, with the approver recorded.

Requests expire after 24 hours. The same agent grant can have 20 waiting. Similar requests can be approved as one group, which shows every item.

MCP lets a server ask the client for more input during a call. We do not count that answer as approval. It arrives through the client, so the server cannot prove a person gave it.

**Before the admin exists,** approval happens on the command line (AIN-14). The command shows the exact plan, then asks for a passkey or one-time code for that request. A coding agent can run commands too, so a signed-in terminal is not enough. Tokens cannot approve, and the code is never read from a flag, a variable or a file. For this reason, the approvals plugin ships in the stage APIs and sign-in.

## Dry run limits

A plan runs the action in a transaction, collects database changes and queued work, then rolls back (AIN-07).

- It is valid only for the record versions it lists. It is not a promise about later state.
- It never contacts outside systems, and says so for each queued effect.
- What the caller cannot read is left out. The plan says that there may be more whenever the action can touch something that they may not read, whether it does or not ([S-051.5](../../specs/S-051-run-an-action.md)).
- It is limited to 5 seconds and 500 changed records, like any transaction. Larger work is planned as a bulk operation with counts and a sample.
- It does not find conflicts that appear only at commit, such as those on Galera.
- Every action has one. None can opt out.

## Audit and limits

Each agent write adds the grant, person or service account, client name, model if known, run ID and approval ID to the commit record (TRU-02). The client and model names are claims by the caller, and are labeled that way. Refusals and exports are security events (TRU-06). Reads are logged per call with the query, count and result size, not the content.

| Limit per grant (AIN-08) | Default                 |
| ------------------------ | ----------------------- |
| Calls                    | 600 per hour            |
| Writes                   | 100 per hour            |
| Records read             | 10,000 per day          |
| Calls at once            | 4                       |
| Same failing call        | Stopped after 5 repeats |

A grant that passes a limit is paused until the window ends, and the agent receives the reason. The person behind a grant can stop it, or an administrator can stop all agents in a workspace. The stop takes effect on the next request, because every request checks the grant.

## Depends on

- AIN-02, AIN-03, BEH-07: risk, separate tools and held actions.
- AUT-01, AUT-03, AUT-13, IDN-12: roles, limits, self-approval and delegation.
- BEH-01, BEH-06: declared effects and the pipeline.
- DAT-06, DAT-07, DAT-13: versions, rollback and the commit record.
- TRU-02, TRU-06, SHR-01: both audit streams and workspace limits.

## Affects

- BEH: risk can depend on input.
- EXP: approval inbox, plan view and safe display of AI-written text.
- TRU: read logs need a retention rule.
- OPS: metrics for held, refused and limited calls.
