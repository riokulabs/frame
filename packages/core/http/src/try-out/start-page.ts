// What somebody reads at `/` who opened the link of an app in development (RFC 31 rule 14).
import { headersOfAll, type OwnAnswer } from "../answer/answer.ts";

export const startPage = (canSignUp: boolean): OwnAnswer => ({
  status: 200,
  headers: { ...headersOfAll, "content-type": "text/plain; charset=utf-8" },
  body: canSignUp
    ? 'This app runs. To sign up, begin with POST /.auth/sign-up and {"address":"you@example.com"}.'
    : "This app runs.",
});
