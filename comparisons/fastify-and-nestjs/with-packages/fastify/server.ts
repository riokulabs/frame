// The app with Fastify and @fastify/postgres. Node.js runs these files as they are.
import postgres from "@fastify/postgres";
import Fastify from "fastify";
import { bookings } from "./bookings.ts";
import { tents } from "./tents.ts";
import { tokenPlugin } from "./token-plugin.ts";

const { DATABASE_URL: connectionString = "", DATABASE_CONNECTIONS: connections, PORT: port } = process.env;

const app = Fastify();
await app.register(postgres, { connectionString, max: Number(connections) });
await app.register(tokenPlugin);
app.get(
  "/hello",
  { schema: { response: { 200: { type: "object", properties: { hello: { type: "string" } } } } } },
  async () => ({ hello: "you" }),
);
await app.register(tents, { prefix: "/api/v1/tents" });
await app.register(bookings, { prefix: "/api/v1/bookings" });

await app.listen({ host: "0.0.0.0", port: Number(port) });
console.log(JSON.stringify({ event: "app.running" }));
