// The whole program of an app. Its argument is the folder of the app.
import { runApp } from "@unpublished/runtime";

await runApp(process.argv[2] ?? "");
