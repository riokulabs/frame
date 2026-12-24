# Threat model, secure defaults and verification

The framework defends tenants from each other, users from excess access, and stored data from partial theft. It does not defend against a malicious plugin or an administrator who controls the host.

## Who we defend against

| Attacker                       | Example                                     | Main defense                                                                                | What remains                                          |
| ------------------------------ | ------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Anonymous caller               | Probing, floods, injection                  | Strict input (CON-03), parameterized queries, limits (SHR-02)                               | Large network floods belong to the proxy or CDN       |
| Member of a workspace          | Reading records outside their role          | Compiled access plan (AUT-02)                                                               | A role that was granted too widely                    |
| Member of another workspace    | Guessing an ID                              | `workspace_id` in every key (TEN-02), row-level security on PostgreSQL (TEN-12), leak tests | Shared processes: a memory bug could cross workspaces |
| Stolen session or token        | Copied cookie or API key                    | Short lifetimes, scopes, revocation, reauthentication for risky actions                     | Actions taken before detection                        |
| Agent misled by stored text    | A ticket that tells an agent to export data | Agent stays within its owner (AUT-03), approvals in our own interface (AIN-06)              | Harm that is inside the granted scope                 |
| Someone with a database copy   | Leaked backup                               | Secrets encrypted with keys held elsewhere (TRU-03)                                         | Ordinary fields are readable                          |
| Malicious plugin or dependency | Hijacked npm package                        | Supply chain controls (TRU-09, TRU-10)                                                      | Full access once it runs (FND-05)                     |
| Host or cloud administrator    | Reading process memory                      | Out of scope                                                                                | Use a separate deployment                             |

Every write through the data package is audited. Raw SQL run by a database administrator is not, and neither is a trusted plugin that opens its own connection. Documentation must say this plainly.

## Trust boundaries

1. **Edge to action.** All input is validated here. Edges can only run actions and ask questions (CON-01).
   **A route written by hand can do more,** so each one needs a look of its own ([RFC 58](../../rfcs/0058-routes.md)). It reaches records only with the rights of whoever asks, or of the role that it names in `runsAs`: that role may read more than the caller, and the route decides what it hands out. It is code of the app, so it can also call other servers. With `unchecked`, nobody checks what was sent. Look first at the routes with `from: "anyone"`, `runsAs` or `unchecked`.
2. **Action to data.** The access plan is applied here. Nothing above this line may build SQL.
3. **Workspace to workspace.** The boundary is the key, and also the database in isolated mode.
4. **System workspace to tenant data.** Only membership in that workspace gives access ([S-028.2](../../specs/S-028-place-workspaces.md)). A support grant that expires is planned.
5. **Application to outside services.** Calls to addresses that users set leave through one outbound client (CON-11).
6. **Stored content to AI.** Stored content is data and is never treated as an instruction.

## Secure defaults

A production start fails when an item marked "stop" is not met. The others produce a warning in the log and in the state of the app. Turning a default off requires a named setting, which appears there too (TRU-12). [S-057.5](../../specs/S-057-see-how-a-running-app-is-doing.md) and [S-057.6](../../specs/S-057-see-how-a-running-app-is-doing.md) have the exact rules.

| Default                                                                                              | If not met                                                                                     |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| No built-in password or key; first administrator is created by a one-time CLI link                   | Stop                                                                                           |
| Root key present and not a known example value                                                       | Stop                                                                                           |
| TLS at the proxy, `Secure`, `HttpOnly` and `SameSite` cookies                                        | Stop when the public URL is not HTTPS                                                          |
| Database connection uses TLS unless local                                                            | Warn                                                                                           |
| Runtime database user cannot change schema; only `migrate` can (OPS-01)                              | Warn                                                                                           |
| CORS allows no other origin                                                                          | Setting required                                                                               |
| Public access to a collection is off (AUT-01)                                                        | Setting required                                                                               |
| Outbound client uses HTTPS, blocks private and metadata addresses, and follows no redirects (CON-11) | Setting required                                                                               |
| Error responses contain a code and the number of the request, never a stack or SQL                   | Cannot be changed in production                                                                |
| No upload is shown under the address of the app; type is detected from content                       | Cannot be changed ([S-058.3](../../specs/S-058-keep-files-with-a-record.md))                   |
| Files pass a search for viruses, if the app requires it                                              | Each file says that nobody searched ([S-058.2](../../specs/S-058-keep-files-with-a-record.md)) |
| Secrets and personal fields are removed from logs                                                    | Cannot be changed for secrets                                                                  |
| API documentation and introspection need sign-in                                                     | Setting required                                                                               |
| Telemetry to the project is off                                                                      | Nothing is sent, and there is no setting for it                                                |

## Mapping to OWASP ASVS 5

The target is Level 2 for the framework and its first-party plugins (TRU-12). [ASVS](https://owasp.org/projects/asvs) is used as a test list, not as a certificate. The chapter names below follow version 5.0.0 and will be checked against the published file when the mapping is built.

| ASVS chapter                                            | Where it is met             |
| ------------------------------------------------------- | --------------------------- |
| V1, V2 Encoding, validation                             | Compiled validators, CON-03 |
| V4 API                                                  | CON-01, CON-02              |
| V5 File handling                                        | Storage part of Data        |
| V6, V7, V9, V10 Authentication, sessions, tokens, OAuth | Identity                    |
| V8 Authorization                                        | AUT-01, AUT-02              |
| V11, V13 Cryptography, configuration                    | TRU-03, TRU-04              |
| V12 Secure communication                                | TLS defaults above, CON-11  |
| V14 Data protection                                     | TRU-07, TRU-08, TRU-11      |
| V15 Secure coding                                       | TRU-09, TRU-10              |
| V16 Logging and errors                                  | TRU-02, TRU-06              |

Each requirement gets one of four results: met by the framework with a test ID, met by the operator, met by the application, or not applicable. The file is versioned with the code, and a release fails when a test that it names is missing.

## SOC 2 helpers

SOC 2 examines an organization, so software cannot be "SOC 2 compliant". The framework can produce evidence for the organization that runs it:

- Access review: members, roles, last use and tokens per workspace
- Support grants: who, why, when and what was opened
- Change history: schema commit, migration journal and release version
- Key rotation, backup, restore test and erasure records
- Active security settings, compared with the defaults above

These are read-only reports in a plugin. They use the public API only (EXP-01).

## Depends on

- FND-05: plugins are trusted, which sets the largest exclusion in this model.
- TEN-02: keys carry the tenant boundary.
- AUT-01, AUT-02, AUT-03: supply access defenses.
- CON-01, CON-03: say what an edge and a route may reach, and keep input strict.
- CON-11: the outbound client.
- OPS-01: separates the schema-changing database user.
- AIN-02, AIN-06: untrusted content and approvals.

## Affects

- Operations: start checks and health report.
- Data: when a file scanner is required (DAT-31).
- Connectivity: CORS, documentation access and error content.
- Experience: administrators need to see changed defaults.
- Developer experience: the ASVS file and security tests join CI.
