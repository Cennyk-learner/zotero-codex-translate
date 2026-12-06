import { rm } from "node:fs/promises";
import { join } from "node:path";
import { Build, Config } from "zotero-plugin-scaffold";

process.env.NODE_ENV = process.argv.includes("--dev")
  ? "development"
  : "production";
const config = await Config.loadConfig({});
await new Build(config).run();
// The stable release pairs the XPI with its generated, hash-bound update.json.
await rm(join(config.dist, "update-beta.json"), { force: true });
