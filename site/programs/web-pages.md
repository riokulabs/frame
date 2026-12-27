# A web page with React or Vue

Your page runs in the browser and asks the app with `fetch`. Signing in gives the browser a cookie, and the browser sends it along. So there is no token to keep, and no library for signing in.

While you develop, the page is mostly at an address of its own, such as `http://localhost:5173` with Vite. Name this address, in the `.env` of the app:

```sh
APP__CORE__ALLOW_ORIGINS=["http://localhost:5173"]
```

Without that, the browser gets no answer that it may show to your page. A page that you name can do all that its visitor may do, so name only your own. [A page at another address](../people/signing-in.md#a-page-at-another-address) has the rules.

## Ask the app

One function for the whole page, the same for React and Vue:

```ts
// src/ask.ts
const app = "http://localhost:3000";

export class Refused extends Error {
  status = 0;
  code = "";
}

export async function ask<T>(address: string, body?: unknown): Promise<T> {
  const answer = await fetch(app + address, {
    method: body === undefined ? "GET" : "POST",
    credentials: "include",
    ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const text = await answer.text();
  const read = text === "" ? undefined : JSON.parse(text);
  if (!answer.ok) {
    throw Object.assign(new Refused(read.title), { status: answer.status, code: read.code });
  }
  return read;
}
```

**`credentials: "include"` is what most people forget.** Without it, the browser sends no cookie to another address, and keeps none that comes from there. While you develop, not even the first question gets an answer then: the browser says "blocked by CORS policy", although the address of the page is named, because `dev` answers nobody without the cookie of its link.

## Sign in

The page begins with what it wants to show. If the answer is 401, nobody is signed in, and it shows the form. That saves a question: [`/.auth/me`](../people/signing-in.md#who-is-signed-in) is for pages that show a name. With React 19:

```tsx
// src/App.tsx
import { useEffect, useState } from "react";
import { ask, type Refused } from "./ask";

interface Unpaid {
  count: number;
}

export function App() {
  const [unpaid, setUnpaid] = useState<Unpaid>();
  const [problem, setProblem] = useState<Refused>();

  async function read() {
    try {
      setUnpaid(await ask<Unpaid>("/invoices/unpaid"));
      setProblem(undefined);
    } catch (error) {
      setUnpaid(undefined);
      setProblem(error as Refused);
    }
  }
  useEffect(() => {
    void read();
  }, []);

  async function signIn(form: FormData) {
    try {
      await ask("/.auth/sign-in", { address: form.get("address"), password: form.get("password") });
      await read();
    } catch (error) {
      setProblem(error as Refused);
    }
  }
  async function signOut() {
    await ask("/.auth/sign-out", {});
    await read();
  }

  if (unpaid !== undefined) {
    return (
      <p>
        {unpaid.count} unpaid invoices <button onClick={signOut}>Sign out</button>
      </p>
    );
  }
  if (problem?.status === 401) {
    return (
      <form action={signIn}>
        <input name="address" type="email" autoComplete="username" required />
        <input name="password" type="password" autoComplete="current-password" required />
        <button>Sign in</button>
        {problem.code === "auth.failed" && <p>{problem.message}</p>}
      </form>
    );
  }
  return <p>{problem?.message ?? "One moment …"}</p>;
}
```

With Vue 3:

```vue
<!-- src/App.vue -->
<script setup lang="ts">
import { onMounted, ref } from "vue";
import { ask, type Refused } from "./ask";

const unpaid = ref<{ count: number }>();
const problem = ref<Refused>();
const address = ref("");
const password = ref("");

async function read() {
  try {
    unpaid.value = await ask("/invoices/unpaid");
    problem.value = undefined;
  } catch (error) {
    unpaid.value = undefined;
    problem.value = error as Refused;
  }
}
onMounted(read);

async function signIn() {
  try {
    await ask("/.auth/sign-in", { address: address.value, password: password.value });
    await read();
  } catch (error) {
    problem.value = error as Refused;
  }
}
async function signOut() {
  await ask("/.auth/sign-out", {});
  await read();
}
</script>

<template>
  <p v-if="unpaid">{{ unpaid.count }} unpaid invoices <button @click="signOut">Sign out</button></p>
  <form v-else-if="problem?.status === 401" @submit.prevent="signIn">
    <input v-model="address" type="email" autocomplete="username" required />
    <input v-model="password" type="password" autocomplete="current-password" required />
    <button>Sign in</button>
    <p v-if="problem.code === 'auth.failed'">{{ problem.message }}</p>
  </form>
  <p v-else>{{ problem?.message ?? "One moment …" }}</p>
</template>
```

Signing up and a new password work in the same way, with [their addresses](../people/signing-in.md).

> No test runs the code of this page yet. It asks the app of [Getting started](../getting-started.md).

## Try it

1. Start the app with `npx fw-dev dev`, and the page with its own command, such as `npx vite`.
2. Open the link that `dev` shows. Then open the page **in the same browser**, at `http://localhost:5173`.
3. No account yet? [Sign in with curl](../sign-in-with-curl.md) shows how to make one.

**Write `localhost` everywhere,** or `127.0.0.1` everywhere. For a browser these are two websites, and it does not send the cookie of one to the other. After a new start of `dev`, open its link again.

## What the page may do

- **Your page hides buttons, and the app protects the data.** Everybody can send any request without your page. So the [roles](../people/roles.md) decide, and never the code in the browser.
- **The cookie cannot be read by your code,** and so not by a foreign script in your page either. Such a script can still send requests in the name of whoever has the page open.
- **Write no token of the app into the page.** Everybody who opens the page can read it. [Tokens](../people/tokens.md) are for programs on a server.
- **For the name and the roles of whoever is signed in,** ask [`/.auth/me`](../people/signing-in.md#who-is-signed-in).

The page cannot read the headers `ETag` and `Retry-After` of an app at another address. The `version` of a record stands in the answer too.

For [live updates](../core/routes.md#live-updates), the browser needs the same yes: `new EventSource(address, { withCredentials: true })`.

## Online

**Nobody can sign in on a server yet:** see [what is not there yet](../not-there-yet.md#you-cannot-go-live-with-it). This is how it is meant:

| The page                   | The app                   | What it needs                                                                           |
| -------------------------- | ------------------------- | --------------------------------------------------------------------------------------- |
| `https://desk.example.com` | The same address          | Nothing. A [proxy](../online/proxy.md) sends some addresses to the app                  |
| `https://desk.example.com` | `https://api.example.com` | `APP__CORE__ALLOW_ORIGINS=["https://desk.example.com"]`                                 |
| `https://desk.example.org` | `https://api.example.com` | It does not work: to another website, the browser sends no cookie. Take the same domain |

Take the first one if you can. There is nothing to set, and the browser does not have to ask before each kind of request.

## Errors

| You see                                  | What to do                                                                                                                                                                                    |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Blocked by CORS policy", in the browser | Name the address of the page, with its port, exactly as the browser shows it. Start the app again                                                                                             |
| The same, although it is named           | While you develop: open the link of `dev` in this browser. Is `credentials: "include"` there, in every request? Are the link, the page and the app all at `localhost`, or all at `127.0.0.1`? |
| 401 `auth.failed`                        | The address or the password is wrong. It does not say which                                                                                                                                   |
| 403 `auth.cross_site`                    | The page is not named                                                                                                                                                                         |
| `settings.invalid_value` at the start    | An entry ends with `/`, has a path, a `*` or a capital letter, or begins with `http://` on a server                                                                                           |

## Coming from NestJS

| NestJS                                                 | Here                                |
| ------------------------------------------------------ | ----------------------------------- |
| `app.enableCors({ origin: […], credentials: true })`   | `APP__CORE__ALLOW_ORIGINS`          |
| A JWT in `localStorage`, and an `Authorization` header | Nothing. The browser sends a cookie |
| `cookie-parser`, `csurf`                               | Nothing                             |

## Related

- [Signing up and in](../people/signing-in.md) · [REST](./rest.md): the ready-made addresses · [Errors](../working/errors.md): how one looks
- Reference: [Settings](../reference/settings.md)
