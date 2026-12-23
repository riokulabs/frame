# 6. Behavior

Behavior covers everything the system does, whether now, later or in response to something else.

## Main parts

| Part                | What it covers                                          |
| ------------------- | ------------------------------------------------------- |
| Actions             | Every operation, with its input, permission and effects |
| States              | Allowed moves, guards and what each state does          |
| Timers and clocks   | Deadlines, delays and time that can pause               |
| Jobs                | Reliable background and bulk work                       |
| Automation          | Rules that react to events                              |
| Approvals and tasks | Work that waits for a person                            |
| Notifications       | Who is told, how and when                               |

## Connects to

- **Data** is changed only through actions.
- **Connectivity** exposes actions and delivers events.
- **AI** uses the same actions as people.

## Direction so far

- One action definition drives every edge, the CLI and jobs.
- Timers, bulk work and delivery share one job system.
- Every automated change records its cause, and chains have limits.

## Detail pages

- Actions, states and automation: the basic model of actions, states, timers and rules
- Jobs, cache and sessions: the replaceable services and their default drivers
- Action pipeline: each step of an action, allocation, repeats, holds and bulk work
- States and clocks: parallel states, workflow changes and clocks that pause
- Jobs, fairness and timers: fair queues, retries, schedules and deadlines
- Automation and people: rules, long workflows, approvals, notifications and comments
