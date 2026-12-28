import { defineConfig, normalizePath, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { cpSync, createReadStream, existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { companionWorkerSource } from "./scripts/companion-worker.mjs";
import { typoraPlugins } from "./scripts/plugin-build.mjs";
import { excalidrawOverlayVersion, overlayExcalidrawSpanish } from "./src/excalidraw-es.ts";
import { adaptExcalidrawWidgets } from "./src/excalidraw-widget-build.ts";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const excalidrawFonts = path.join(projectRoot, "node_modules/@excalidraw/excalidraw/dist/prod/fonts");
const fontTypes: Record<string, string> = { ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf" };

export function excalidrawSpanishCatalog(vendorRoot: string): Plugin {
  const catalogs = new Map<string, string>();
  const widgetEntries = new Set<string>();
  return {
    name: "omarkie-excalidraw-es",
    apply: "build",
    enforce: "pre",
    async buildStart() {
      catalogs.clear();
      widgetEntries.clear();
      const root = realpathSync(vendorRoot);
      const metadata = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
      if (metadata.name !== "@excalidraw/excalidraw" || metadata.version !== excalidrawOverlayVersion) {
        throw new Error(`Excalidraw Spanish overlay requires @excalidraw/excalidraw ${excalidrawOverlayVersion}; review the catalog before upgrading.`);
      }
      const modules = ["dev", "prod"].map(mode => {
        const folder = path.join(root, "dist", mode, "locales"), files = readdirSync(folder);
        const resolve = (locale: string) => {
          const matches = files.filter(file => file.startsWith(`${locale}-`) && file.endsWith(".js") && statSync(path.join(folder, file)).isFile());
          if (matches.length !== 1) throw new Error(`Expected one Excalidraw ${mode}/${locale} catalog, found ${matches.length}.`);
          return realpathSync(path.join(folder, matches[0]));
        };
        return { english: resolve("en"), spanish: resolve("es-ES"), entry: path.join(root, "dist", mode, "index.js") };
      });
      for (const files of modules) {
        const [english, spanish] = await Promise.all([
          import(pathToFileURL(files.english).href), import(pathToFileURL(files.spanish).href),
        ]);
        for (const name of Object.keys(spanish)) {
          if (name !== "default" && spanish[name] !== spanish.default[name]) throw new Error(`Unexpected Excalidraw catalog export: ${name}`);
        }
        const translation = overlayExcalidrawSpanish(english.default, spanish.default);
        const names = Object.keys(translation);
        if (names.some(name => !/^[A-Za-z_$][\w$]*$/.test(name) || name === "default")) throw new Error("Invalid Excalidraw catalog export name.");
        // Excalidraw reads the imported namespace, so new sections need named exports too.
        const code = `const translation = ${JSON.stringify(translation)};\n${names.map(name => `export const ${name} = translation[${JSON.stringify(name)}];`).join("\n")}\nexport default translation;\n`;
        catalogs.set(normalizePath(files.spanish), code);
        widgetEntries.add(normalizePath(realpathSync(files.entry)));
      }
    },
    load(id) {
      const code = catalogs.get(normalizePath(id.split("?", 1)[0]));
      return code === undefined ? null : { code, map: null };
    },
    transform(code, id) {
      if (!widgetEntries.has(normalizePath(id.split("?", 1)[0]))) return null;
      return { code: adaptExcalidrawWidgets(code, normalizePath(path.join(projectRoot, "src/excalidraw-widgets.tsx"))), map: null };
    },
  };
}

// Board add-on stays offline: its canvas fonts ship beside the renderer, never from a CDN.
function excalidrawAssets(): Plugin {
  let outDir = path.join(projectRoot, "dist");
  return {
    name: "omarkie-excalidraw-assets",
    configResolved(config) { outDir = path.resolve(projectRoot, config.build.outDir); },
    configureServer(server) {
      server.middlewares.use("/excalidraw-assets/fonts", (req, res, next) => {
        const relative = decodeURIComponent((req.url ?? "").replace(/^\/+/, ""));
        const file = path.resolve(excalidrawFonts, relative);
        if (!file.startsWith(excalidrawFonts) || !existsSync(file) || !statSync(file).isFile()) return next();
        res.setHeader("Content-Type", fontTypes[path.extname(file)] ?? "application/octet-stream");
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() { if (existsSync(excalidrawFonts)) cpSync(excalidrawFonts, path.join(outDir, "excalidraw-assets", "fonts"), { recursive: true }); },
  };
}

// Phone companion: installable, and the whole renderer opens offline once loaded. The worker answers
// same-origin requests from its cache and never contacts another origin. Desktop hosts skip it.
const webIcons = [["icon-192.png", "192x192", "any"], ["icon-512.png", "512x512", "any"], ["icon-maskable-512.png", "512x512", "maskable"]];
function companionWorker(): Plugin {
  return {
    name: "omarkie-companion-worker",
    apply: "build",
    transformIndexHtml(html, context) {
      if (!context.filename.endsWith("index.html")) return html;
      return [
        { tag: "link", attrs: { rel: "manifest", href: "./manifest.webmanifest" }, injectTo: "head" },
        { tag: "link", attrs: { rel: "apple-touch-icon", href: "./icons/apple-touch-icon.png" }, injectTo: "head" },
        { tag: "meta", attrs: { name: "theme-color", content: "#363b40" }, injectTo: "head" },
      ];
    },
    generateBundle: {
      // Last: the version covers index.html, which Vite writes into the bundle in this same hook.
      order: "post",
      handler(_options, bundle) {
        const named: [string, string | Uint8Array][] = [
          ["icons/omarkie.svg", readFileSync(path.join(projectRoot, "design/icon.svg"))],
          ...["apple-touch-icon.png", ...webIcons.map(([file]) => file)].map((file): [string, Uint8Array] => [`icons/${file}`, readFileSync(path.join(projectRoot, "design/web", file))]),
          ["manifest.webmanifest", JSON.stringify({
            name: "Omarkie", short_name: "Omarkie", id: "./", start_url: "./", scope: "./", display: "standalone",
            background_color: "#ffffff", theme_color: "#363b40",
            icons: [...webIcons.map(([file, sizes, purpose]) => ({ src: `icons/${file}`, sizes, type: "image/png", purpose })), { src: "icons/omarkie.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
          }, null, 2)],
        ];
        for (const [fileName, source] of named) this.emitFile({ type: "asset", fileName, source });
        const contentOf = (name: string) => { const file = bundle[name]; return file.type === "asset" ? file.source : file.code; };
        const digest = (content: string | Uint8Array) => createHash("sha256").update(content).digest("hex");
        const pages = ["index.html", "project-diagrams.html"], entry = Object.values(bundle).find(file => file.type === "chunk" && file.isEntry && file.facadeModuleId?.endsWith("/index.html"));
        if (!entry) throw new Error("The renderer's entry script is missing from the build.");
        // Browsers with service workers read the woff2 twin of every .woff. Xiaolai is 13 MB of Chinese board lettering:
        // its parts join the cache when a board first needs them.
        const hashed = Object.keys(bundle).filter(name => name.startsWith("assets/") && !/\.(?:map|woff)$/.test(name)).sort();
        const boardFonts = existsSync(excalidrawFonts) ? (readdirSync(excalidrawFonts, { recursive: true }) as string[]).map(normalizePath)
          .filter(file => fontTypes[path.extname(file)] && !file.startsWith("Xiaolai/")).sort() : [];
        const build = {
          indexHash: digest(contentOf("index.html")), entry: entry.fileName,
          fresh: ["./", ...[...pages, ...named.map(([file]) => file)].map(file => "./" + file)],
          hashed: [...hashed.map(name => "./" + name), ...boardFonts.map(file => "./excalidraw-assets/fonts/" + file)],
        };
        const version = digest(JSON.stringify([build, ...pages.map(contentOf), ...named.map(([, source]) => digest(source))])).slice(0, 16);
        this.emitFile({ type: "asset", fileName: "sw.js", source: companionWorkerSource({ version, ...build }) });
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), typoraPlugins(), excalidrawSpanishCatalog(path.join(projectRoot, "node_modules/@excalidraw/excalidraw")), excalidrawAssets(), companionWorker()],
  base: "./",
  build: { target: "es2022", rollupOptions: { input: ["index.html", "project-diagrams.html"] } },
});
