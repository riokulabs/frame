import type { ValidationPipeOptions } from "@nestjs/common";

/** For each input: a field that the class does not name is a mistake. */
export const strict: ValidationPipeOptions = { whitelist: true, forbidNonWhitelisted: true, transform: true };
