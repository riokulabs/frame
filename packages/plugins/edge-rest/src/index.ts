// The plugin `rest`: actions and collections over HTTP (RFC 37).
import { definePlugin } from "@unpublished/sdk";
import { answer } from "./answer.ts";

export default definePlugin({ key: "rest", answer });
