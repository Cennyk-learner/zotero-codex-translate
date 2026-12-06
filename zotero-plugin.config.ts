import { defineConfig } from "zotero-plugin-scaffold";
import { readFileSync } from "node:fs";
import pkg from "./package.json";

const toolkitImportHelperBefore =
  'if (typeof ChromeUtils.import === "undefined") return ChromeUtils.importESModule(path, { global: "contextual" });\n\tif (path.endsWith(".sys.mjs")) path = path.replace(/\\.sys\\.mjs$/, ".jsm");\n\treturn ChromeUtils.import(path);';

const toolkitImportHelperAfter =
  'try {\n\t\treturn ChromeUtils.importESModule(path, { global: "contextual" });\n\t} catch (error) {\n\t\tif (typeof ChromeUtils["import"] === "undefined") throw error;\n\t}\n\tif (path.endsWith(".sys.mjs")) path = path.replace(/\\.sys\\.mjs$/, ".jsm");\n\treturn ChromeUtils["import"](path);';

const toolkitImportCompatPlugin = {
  name: "toolkit-import-compat",
  setup(build: any) {
    build.onLoad(
      { filter: /zotero-plugin-toolkit[\\/]dist[\\/]index\.js$/ },
      (args: { path: string }) => {
        const source = readFileSync(args.path, "utf8");
        if (!source.includes(toolkitImportHelperBefore)) {
          throw new Error(
            "zotero-plugin-toolkit import helper shape changed; update toolkit-import-compat patch before building.",
          );
        }
        return {
          contents: source.replace(
            toolkitImportHelperBefore,
            toolkitImportHelperAfter,
          ),
          loader: "js",
        };
      },
    );
  },
};

export default defineConfig({
  source: ["src", "addon"],
  dist: "dist",
  name: pkg.config.addonName,
  id: pkg.config.addonID,
  namespace: pkg.config.addonRef,
  xpiName: pkg.config.xpiName,
  build: {
    assets: [
      "addon/**/*.*",
      "!addon/content/worker.py",
      "!**/__pycache__/**",
      "!**/*.pyc",
    ],
    makeManifest: { enable: false },
    fluent: { ignore: ["close-shortcut"] },
    define: {
      ...pkg.config,
      author: pkg.author,
      projectHomepage: pkg.homepage,
      description: pkg.description,
      buildVersion: pkg.version,
      buildTime: "{{buildTime}}",
    },
    prefs: {
      prefix: pkg.config.prefsPrefix,
    },
    esbuildOptions: [
      {
        entryPoints: ["src/index.ts"],
        define: {
          __env__: `"${process.env.NODE_ENV}"`,
        },
        bundle: true,
        loader: { ".py": "text" },
        plugins: [toolkitImportCompatPlugin],
        target: "firefox115",
        outfile: `dist/addon/content/scripts/${pkg.config.addonRef}.js`,
      },
    ],
  },

  // If you need to see a more detailed log, uncomment the following line:
  // logLevel: "trace",
});
