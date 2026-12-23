# auth-better

The plugin `auth-better`: it makes and tests the passwords of an app with [Better Auth](https://better-auth.com). Users, links, sign-ins and the cookie belong to the framework.

An app chooses it in `app.config.json`:

```json
{ "providers": { "core.auth": "@unpublished/auth-better" } }
```

- It calls two functions of the library, `signUpEmail` and `signInEmail`. The library reaches only the store that the framework hands in for one call, and answers nothing over HTTP.
- A hash is `<salt>:<key>`: `scrypt` with N 16384, r 16, p 1 and 64 bytes. The salt goes in as the 32 letters that stand there, and the password in the form NFKC. `node:crypto` alone can test it.
- An update of the library is a change of its own. The tests fail when it asks for more than the calls that a password needs.
