/** Fastify answers with this status, and with the message as JSON. */
export const httpError = (statusCode: number, message: string): Error =>
  Object.assign(new Error(message), { statusCode });
