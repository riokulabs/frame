// What somebody reads at `/` who opened the link of an app in development (RFC 31 rule 14).
import { headersOfAll, type OwnAnswer } from "../answer/answer.ts";

export const startPage = (canSignUp: boolean, workspaces: "one" | "many"): OwnAnswer => ({
  status: 200,
  headers: { ...headersOfAll, "content-type": "text/plain; charset=utf-8" },
  body: [
    "This app runs.",
    ...(canSignUp ? ['To sign up, begin with POST /.auth/sign-up and {"address":"you@example.com"}.'] : []),
    ...(workspaces === "many"
      ? ["It has many workspaces: write /w/ and the name of one in front of an address, such as /w/acme/projects."]
      : []),
  ].join(" "),
});
