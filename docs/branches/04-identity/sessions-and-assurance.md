# Sessions and assurance

A session is a random secret that points to a server-side record. Every request checks that record, so revoking it works on the next request on every replica.

## Session record

| Field                      | Purpose                                             |
| -------------------------- | --------------------------------------------------- |
| Token hash                 | Lookup key. The raw token exists only in the cookie |
| Realm and subject          | Who signed in (IDN-01)                              |
| Methods, provider and time | How and when they proved it                         |
| Last used, absolute end    | The two timeouts                                    |
| Device label               | Shown in "your sessions"                            |

The record holds no roles and no chosen workspace. The workspace comes from the hostname or path, and roles come from `member` (IDN-02). One session can therefore serve several workspaces without copying permissions into it.

## Life of a session

1. Sign-in creates a new secret. An anonymous or older secret is never promoted.
2. Each request reads the record, then the member's access state. These are two reads by key.
3. Activity updates "last used" at most once every five minutes, to keep writes low.
4. MFA, step-up and password change replace the secret.
5. Sign-out, member suspension or a password reset ends the affected sessions at once.

Better Auth can keep a signed copy of the session in a cookie to save the first read. A cached copy can delay revocation, so we leave it off.

Long-lived connections check the session again at least every 30 seconds, and close when it has ended.

## Security profiles

A realm picks a profile. Values follow [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html), which sets the limits by assurance level.

| Setting           | basic         | staff                   | high                          |
| ----------------- | ------------- | ----------------------- | ----------------------------- |
| Intended level    | 1             | 2                       | 3                             |
| Absolute timeout  | 30 days       | 24 hours                | 12 hours                      |
| Idle timeout      | None          | 1 hour                  | 15 minutes                    |
| Second factor     | Optional      | Required                | Required                      |
| Shortest password | 15 characters | 8, with a second factor | Password alone never accepted |
| Synced passkeys   | Yes           | Yes                     | No                            |

Common to all profiles:

- New passwords are checked against a list of common ones. Leaked ones may come later.
- There are no character-mix rules and no scheduled changes.
- `staff` and `high` always offer a phishing-resistant method.

A profile is a default, not a certificate. Level 3 also needs suitable hardware and procedures.

## Step-up

An action can declare how recent and how strong the sign-in must be, such as "second factor within 10 minutes". A session that falls short gets `auth.step_up_required` with the accepted methods. The client proves it and retries with the same idempotency key.

An API token cannot step up. An action that requires it either refuses tokens or waits for approval in our own signed-in interface (AIN-02).

## Cookies and cross-site requests

- Cookies are secure, HTTP-only, host-only and named with the `__Host-` prefix. The realm name is part of the cookie name.
- Workspaces on separate hostnames get separate cookies. A central sign-in page passes a single-use code to the workspace host, valid for 60 seconds and bound to the browser that asked.
- A state-changing request that uses a cookie must be same-origin. The edge checks `Sec-Fetch-Site` first and `Origin` second, and rejects the request when both are missing.
- `same-site` is not enough, because a neighboring subdomain may belong to another tenant.
- Requests with a bearer token skip this check, because a browser never adds that header by itself. A request with both a cookie and a token is rejected.

[OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html) supports the header check with an origin fallback, and warns about trusting sibling subdomains. The admin adds a required custom header as a second layer.

## Failure cases

| Failure                         | Result                                                          |
| ------------------------------- | --------------------------------------------------------------- |
| Session store cannot be reached | See below. Requests never become anonymous                      |
| Session store lags behind       | Session reads always use the primary                            |
| Signing secret is rotated       | Old secrets are accepted for one absolute timeout, then removed |
| Secret is known to be stolen    | Remove it at once. Everyone in that realm signs in again        |

### When the session store is down

A process keeps the sessions it has checked in memory. It uses that copy **only** when the store cannot be reached, and only if the last successful check was under 15 minutes ago (TEN-07). During that time:

- The member record in the workspace database is still checked, so suspending a member still works.
- Step-up actions, role changes and new tokens are refused.
- The `high` profile gets no grace and returns 503.
- A process that has not seen the session returns 503.

Workspace realms do not depend on the control plane, so they keep working.

## Failed sign-ins

Failures are counted exactly, in SQL (SHR-04). After 10 failures for one account in 15 minutes, further attempts are delayed rather than locked out, so an attacker cannot block a person. Addresses are limited separately. A single authenticator is disabled after 100 failures in a row, the highest number NIST allows. Successes, failures and recovery go to the security event stream (TRU-06).

## Depends on

- IDN-01: a session belongs to one realm.
- IDN-02: roles stay on the member, so a session can stay small.
- IDN-03: the provider creates and rotates sessions.
- TEN-03: shared realms keep sessions in the control plane.
- TEN-07: which workspaces keep working during an outage.
- SHR-04, TRU-06: exact counters and the security event stream.
- AIN-02: approval replaces step-up for agents.

## Affects

- AUT-10: the second read on each request is the access version.
- Connectivity: edges enforce the cross-site check and the error code.
- Experience: the admin needs a step-up prompt and a session list.
- Behavior: actions gain a sign-in requirement in their definition.
