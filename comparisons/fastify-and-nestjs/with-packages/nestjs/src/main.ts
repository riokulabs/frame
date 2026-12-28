// The app with NestJS on Express and TypeORM. `nest build` compiles it.
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.ts";

const app = await NestFactory.create(AppModule, { logger: ["error", "warn"] });
await app.listen(process.env["PORT"] ?? 3000);
console.log(JSON.stringify({ event: "app.running" }));
