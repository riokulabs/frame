// Looks up the token of each request, and the member and their roles. Nothing is remembered: a token that has ended, and a role
// that was taken away, count from the next request on.
import { createHash } from "node:crypto";
import type { FastifyRequest } from "fastify";
import fp from "fastify-plugin";
import { httpError } from "./http-error.ts";

export interface TokenMember {
  readonly id: string;
  readonly companyId: string;
  readonly roles: readonly string[];
}
declare module "fastify" {
  interface FastifyRequest {
    member: TokenMember;
  }
  interface FastifyInstance {
    /** For `onRequest` of a route: only members with this role get in. */
    onlyWith(role: string): (request: FastifyRequest) => Promise<void>;
  }
}

const memberOfToken = `
  SELECT member.id, member.company_id AS "companyId", array_remove(array_agg(member_role.role), NULL) AS roles
  FROM token
  JOIN member ON member.id = token.member_id
  LEFT JOIN member_role ON member_role.member_id = member.id
  WHERE token.hash = $1 AND token.ended_at IS NULL
  GROUP BY member.id`;

export const tokenPlugin = fp(async (app) => {
  app.decorateRequest("member");
  app.decorate("onlyWith", (role: string) => async (request: FastifyRequest) => {
    const [, token] = /^Bearer (\S+)$/u.exec(request.headers.authorization ?? "") ?? [];
    if (token === undefined) {
      throw httpError(401, "Send a token.");
    }
    const hash = createHash("sha256").update(token).digest("hex");
    const { rows } = await app.pg.query<TokenMember>(memberOfToken, [hash]);
    const [member] = rows;
    if (member === undefined) {
      throw httpError(401, "Send a token.");
    }
    if (!member.roles.includes(role)) {
      throw httpError(403, "Your roles do not allow this.");
    }
    request.member = member;
  });
});
