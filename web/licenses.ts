import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

/**
 * Licences accepted for what engkit depends on or ships, as written in `package.json`.
 * Anything else needs a review before it is added (see README.md, "Licences").
 */
export const ACCEPTED = ["Apache-2.0", "BSD-3-Clause", "ISC", "MIT", "Unlicense"];

/** Reviewed one by one: the declared value is not in the list above. */
export const REVIEWED: Record<string, { declared: string | undefined; why: string }> = {
  dompurify: { declared: "(MPL-2.0 OR Apache-2.0)", why: "dual licensed: engkit uses it under Apache-2.0" },
  khroma: { declared: undefined, why: "no field in package.json; its licence file is the MIT licence" },
  elkjs: { declared: "EPL-2.0 OR GPL-3.0-or-later", why: "installed by mermaid, replaced by a stub: never in the build" },
};

const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

/** The package folder of a module, or null for a file of this app. */
export function packageDir(id: string, root: string): string | null {
  // the bundler's own helpers have no file: their packages are in node_modules
  const virtual = /^\0(vite|rolldown)\//.exec(id);
  if (virtual) return path.join(root, "node_modules", virtual[1]!);
  const found = /^\0?(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(id.replaceAll("\\", "/"));
  return found ? found[1]! : null;
}

/** The notice of one package: its name, licence and the licence and notice files it ships. */
export function notice(dir: string): string {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf-8")) as {
    name: string;
    version: string;
    license?: string;
    author?: string | { name?: string };
  };
  const files = fs.readdirSync(dir).filter((f) => /^(licen[cs]e|notice|copying)([.-]|$)/i.test(f) && !/\.[cm]?[jt]s$/.test(f));
  const texts = files.sort().map((f) => fs.readFileSync(path.join(dir, f), "utf-8").replaceAll("\r\n", "\n").trim());
  if (!files.some((f) => /^(licen[cs]e|copying)/i.test(f))) {
    // only the MIT text can be supplied here; another licence without a file has to be reviewed
    if (manifest.license !== "MIT") throw new Error(`${manifest.name} ships no licence file (declared: ${manifest.license ?? "nothing"})`);
    const author = typeof manifest.author === "string" ? manifest.author : manifest.author?.name;
    texts.unshift(`MIT, as declared by the package, which ships no licence file.${author ? `\nCopyright (c) ${author}` : ""}\n\n${MIT}`);
  }
  const declared = manifest.license ?? REVIEWED[manifest.name]?.why ?? "see below";
  return `## ${manifest.name} ${manifest.version}\n\nLicence: ${declared}\n\n${texts.join("\n\n")}\n`;
}

/** Writes `file` next to the page: the notices of every package whose code is in that build. */
export function thirdPartyLicenses(file: string): Plugin {
  let root = "";
  return {
    name: "engkit-third-party-licenses",
    apply: "build",
    configResolved(config) {
      root = config.root;
    },
    generateBundle(_options, bundle) {
      const dirs = new Set<string>();
      for (const output of Object.values(bundle)) {
        if (output.type !== "chunk") continue;
        for (const id of Object.keys(output.modules)) {
          const dir = packageDir(id, root);
          if (dir) dirs.add(dir);
        }
      }
      const notices = [...new Set([...dirs].map(notice))].sort();
      const source = `Third-party code in this page. engkit itself is under the Apache License 2.0.\n\n${notices.join("\n")}`;
      this.emitFile({ type: "asset", fileName: file, source });
    },
  };
}
