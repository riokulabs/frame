import { randomUUID } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import { httpError } from "./http-error.ts";

const text = { type: "string" } as const;
const tent = {
  type: "object",
  properties: {
    id: text,
    version: { type: "integer" },
    name: text,
    createdAt: text,
    createdBy: text,
    updatedAt: text,
    updatedBy: text,
  },
} as const;
const body = {
  type: "object",
  required: ["name"],
  additionalProperties: false,
  properties: { name: { type: "string", minLength: 1, maxLength: 80 } },
} as const;
const columns = `id, version, name, created_at AS "createdAt", created_by AS "createdBy",
  updated_at AS "updatedAt", updated_by AS "updatedBy"`;

interface Tent {
  readonly id: string;
  readonly version: number;
  readonly name: string;
}

export const tents: FastifyPluginAsync = async (app) => {
  const onRequest = app.onlyWith("clerk");

  app.get<{ Querystring: { limit: number } }>(
    "/",
    {
      onRequest,
      schema: {
        querystring: {
          type: "object",
          properties: { limit: { type: "integer", minimum: 1, maximum: 200, default: 25 } },
        },
        response: {
          200: { type: "object", properties: { records: { type: "array", items: tent }, more: { type: "boolean" } } },
        },
      },
    },
    async ({ member, query: { limit } }) => {
      const { rows } = await app.pg.query<Tent>(
        `SELECT ${columns} FROM tent WHERE company_id = $1 ORDER BY id LIMIT $2`,
        [member.companyId, limit + 1], // One more than wanted, to know whether there are more.
      );
      return { records: rows.slice(0, limit), more: rows.length > limit };
    },
  );

  app.post<{ Body: { name: string } }>(
    "/",
    { onRequest, schema: { body, response: { 201: tent } } },
    async ({ member, body: { name } }, reply) => {
      const made = await app.pg.transact(async (client) => {
        const { rows } = await client.query<Tent>(
          `INSERT INTO tent (id, company_id, name, created_by, updated_by) VALUES ($1, $2, $3, $4, $4) RETURNING ${columns}`,
          [randomUUID(), member.companyId, name, member.id],
        );
        await client.query(
          "INSERT INTO history (company_id, member_id, action, record_id, version, change) VALUES ($1, $2, 'tent.create', $3, 1, $4)",
          [member.companyId, member.id, rows[0]?.id, { name: [null, name] }],
        );
        return rows[0];
      });
      return reply.status(201).send(made);
    },
  );

  app.patch<{ Params: { id: string }; Body: { name: string }; Headers: { "if-match": string } }>(
    "/:id",
    {
      onRequest,
      schema: {
        params: { type: "object", properties: { id: { type: "string", format: "uuid" } } },
        headers: {
          type: "object",
          required: ["if-match"],
          properties: { "if-match": { type: "string", pattern: '^"[0-9]+"$' } },
        },
        body,
        response: { 200: tent },
      },
    },
    async ({ member, params: { id }, body: { name }, headers }) => {
      const version = Number(headers["if-match"].slice(1, -1));
      return app.pg.transact(async (client) => {
        const found = await client.query<Tent>(
          "SELECT version, name FROM tent WHERE id = $1 AND company_id = $2 FOR UPDATE",
          [id, member.companyId],
        );
        const [before] = found.rows;
        if (before === undefined) {
          throw httpError(404, "There is no such tent.");
        }
        if (before.version !== version) {
          throw httpError(412, "Somebody else has changed this tent.");
        }
        const { rows } = await client.query<Tent>(
          `UPDATE tent SET name = $1, version = version + 1, updated_at = now(), updated_by = $2 WHERE id = $3 RETURNING ${columns}`,
          [name, member.id, id],
        );
        await client.query(
          "INSERT INTO history (company_id, member_id, action, record_id, version, change) VALUES ($1, $2, 'tent.update', $3, $4, $5)",
          [member.companyId, member.id, id, version + 1, { name: [before.name, name] }],
        );
        return rows[0];
      });
    },
  );
};
