# 11. Trust

Trust covers what makes the system safe to run beyond deciding who can do what.

## Main parts

| Part                   | What it covers                                  |
| ---------------------- | ----------------------------------------------- |
| Secrets and keys       | Storing, rotating and using credentials         |
| Encryption             | Protecting data in transit and at rest          |
| Audit                  | A reliable record of important activity         |
| Privacy                | Personal data, retention, export and erasure    |
| Plugin safety          | Where plugins come from and what they can reach |
| Vulnerability response | Reporting, fixing and announcing problems       |

## Connects to

- **Data** supplies the change history that audit reads.
- **Foundation** loads the plugins that this branch assesses.
- **Connectivity** holds credentials for outside systems.

## Direction so far

- Secrets can be written but not read back.
- Every write through the data package is audited. Sign-ins, denials, exports and sensitive reads go to a second stream of security events.
- Plugins are trusted code in version 1, with no sandbox.

## Detail pages

- Threats and defaults: who we defend against, start checks and the test standard
- Keys and encryption: how secrets are stored, rotated and used
- Audit and privacy: what is recorded, how erasure works and how long data stays
- Plugin safety and response: where plugin code comes from, and what happens when a problem is found
