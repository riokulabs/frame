import { randomUUID } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import { httpError } from "./http-error.ts";

const text = { type: "string" } as const;
const time = { type: "string", format: "date-time" } as const;
const booking = {
  type: "object",
  properties: {
    id: text,
    version: { type: "integer" },
    tent: text,
    status: text,
    period: { type: "object", properties: { start: text, end: text } },
    createdAt: text,
    createdBy: text,
    updatedAt: text,
    updatedBy: text,
  },
} as const;
interface Asked {
  readonly tent: string;
  readonly period: { readonly start: string; readonly end: string };
}

export const bookings: FastifyPluginAsync = async (app) => {
  app.post<{ Body: Asked }>(
    "/",
    {
      onRequest: app.onlyWith("clerk"),
      schema: {
        body: {
          type: "object",
          required: ["tent", "period"],
          additionalProperties: false,
          properties: {
            tent: { type: "string", format: "uuid" },
            period: {
              type: "object",
              required: ["start", "end"],
              additionalProperties: false,
              properties: { start: time, end: time },
            },
          },
        },
        response: { 201: booking },
      },
    },
    async ({ member, body: { tent, period } }, reply) => {
      if (Date.parse(period.end) <= Date.parse(period.start)) {
        throw httpError(422, "The end has to be after the start.");
      }
      const made = await app.pg.transact(async (client) => {
        // Whoever books the same tent at the same moment waits here.
        const { rowCount } = await client.query("SELECT 1 FROM tent WHERE id = $1 AND company_id = $2 FOR UPDATE", [
          tent,
          member.companyId,
        ]);
        if (rowCount === 0) {
          throw httpError(422, "There is no such tent.");
        }
        // After each booking, the tent has to dry for 2 hours.
        const { rowCount: taken } = await client.query(
          `SELECT 1 FROM booking WHERE tent_id = $1 AND status = 'booked'
             AND starts_at < $3::timestamptz + interval '2 hours' AND ends_at + interval '2 hours' > $2::timestamptz LIMIT 1`,
          [tent, period.start, period.end],
        );
        if (taken !== 0) {
          throw httpError(409, "The tent is taken at this time.");
        }
        const { rows } = await client.query(
          `INSERT INTO booking (id, company_id, tent_id, starts_at, ends_at, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $6)
           RETURNING id, version, status, created_at AS "createdAt", created_by AS "createdBy",
             updated_at AS "updatedAt", updated_by AS "updatedBy"`,
          [randomUUID(), member.companyId, tent, period.start, period.end, member.id],
        );
        await client.query(
          "INSERT INTO history (company_id, member_id, action, record_id, version, change) VALUES ($1, $2, 'booking.create', $3, 1, $4)",
          [member.companyId, member.id, rows[0].id, { tent: [null, tent], period: [null, period] }],
        );
        return { ...rows[0], tent, period };
      });
      return reply.status(201).send(made);
    },
  );
};
