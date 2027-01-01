import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runInitProfiles } from "../src/commands/init.js";
import { loadConfig } from "../src/config.js";
import { parseFrontmatter } from "../src/docs/frontmatter.js";
import { LANGS, readTemplate, type Lang } from "../src/i18n/index.js";
import { VISUAL_SKILLS } from "../src/team/install.js";
import { read, write } from "./check/helpers.js";
import { captureConsole, tmpDir } from "./helpers.js";

const exists = (dir: string, file: string) => fs.existsSync(path.join(dir, file));

async function visual(dir: string, lang: Lang = "en", extra: object = {}): Promise<number> {
  return captureConsole(() => runInitProfiles(lang, { cwd: dir, profiles: ["visual"], interactive: false, ...extra })).result;
}

describe("visual profile", () => {
  it("works without the base documents: only the skills, their pointers and the configuration", async () => {
    const dir = tmpDir();
    expect(await visual(dir)).toBe(0);
    expect(loadConfig(dir).lang).toBe("en");
    for (const name of VISUAL_SKILLS) {
      expect(read(dir, `.agents/skills/${name}/SKILL.md`)).toBe(readTemplate("en", `skill-${name}.md`));
      expect(read(dir, `.claude/skills/${name}/SKILL.md`)).toContain(`.agents/skills/${name}/SKILL.md`);
    }
    for (const file of ["CLAUDE.md", "AGENTS.md", "docs", ".agents/skills/task-plan"]) expect(exists(dir, file), file).toBe(false);
  });

  it("follows the language and never overwrites a skill", async () => {
    const dir = tmpDir();
    const file = ".agents/skills/handmade-images/SKILL.md";
    fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
    write(dir, file, "---\nname: handmade-images\ndescription: Ours\n---\n\nOurs\n");
    expect(await visual(dir, "es")).toBe(0);
    expect(read(dir, file)).toContain("Ours");
    expect(read(dir, ".agents/skills/handmade-videos/SKILL.md")).toContain("# Videos hechos a mano");
  });

  it("--dry-run writes nothing", async () => {
    const dir = tmpDir();
    expect(await visual(dir, "en", { dryRun: true })).toBe(0);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("other profiles do not get the visual skills", async () => {
    const dir = tmpDir();
    expect(await visual(dir, "en", { profiles: ["base"], owner: "Jane Doe" })).toBe(0);
    expect(exists(dir, ".agents")).toBe(false);
  });

  it("ships es and en with the same name, sections and code", () => {
    // the comments of the code are translated: compare the code without them
    const code = (t: string) => t.match(/```python\n([\s\S]*?)```/)![1]!.replace(/ *#.*$/gm, "");
    const headings = (t: string) => t.replace(/```[\s\S]*?```/g, "").match(/^#{2,3} /gm);
    for (const name of VISUAL_SKILLS) {
      const [a, b] = LANGS.map((l) => readTemplate(l, `skill-${name}.md`)) as [string, string];
      for (const t of [a, b]) {
        const data = parseFrontmatter(t)!.data;
        expect(data["name"]).toBe(name);
        expect(String(data["description"]).length).toBeLessThanOrEqual(1024);
      }
      expect(headings(a)).toEqual(headings(b));
      expect(code(a)).toBe(code(b));
    }
  });
});
