// The file with which Node.js starts. That of the author comes before it, with `--import`, and is loaded when this runs.
import { loaded } from "./whole.ts";

loaded();
