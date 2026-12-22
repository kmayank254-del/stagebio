import * as esbuild from "esbuild";
import { cp, mkdir } from "node:fs/promises";

await mkdir("public/fonts", { recursive: true });

await esbuild.build({
  entryPoints: ["src/app.tsx"],
  bundle: true,
  minify: true,
  format: "esm",
  target: ["es2022"],
  outfile: "public/app.js",
  loader: {
    ".woff2": "file",
    ".woff": "file",
  },
  assetNames: "fonts/[name]-[hash]",
  publicPath: "/",
});

await cp("src/styles.css", "public/styles.css");
console.log("Built public/app.js and public/styles.css");
