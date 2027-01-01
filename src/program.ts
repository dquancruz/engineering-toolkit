import { Command, Option } from "commander";
import { readVersion } from "./version.js";
import { LAYOUTS, loadConfig, parseWithout, resolveLang, type Layout } from "./config.js";
import { DEFAULT_LANG, LANGS, type Lang } from "./i18n/index.js";
import { runAdrAccept } from "./commands/adr.js";
import { runAiBaselineAdd, type BaselineOptions } from "./commands/ai-baseline.js";
import { runAiCommit } from "./commands/ai-commit.js";
import { runAiPr, type AiPrOptions } from "./commands/ai-pr.js";
import type { AiOptions } from "./ai/session.js";
import { CheckSetupError, formatReport, runCheck } from "./commands/check.js";
import { runIndex } from "./commands/index-cmd.js";
import { runEvidenceAdd, runEvidenceUpdate, runNewItem, runRulesIndex, type NewItemOptions } from "./commands/legacy.js";
import { AGENT_CHOICES, PROFILES, parseExtras, parseProfiles, runInitProfiles, type Profile } from "./commands/init.js";
import { runSync } from "./commands/sync.js";
import { parseTargets } from "./targets/layout.js";
import { runAgentTestGuards } from "./commands/agent.js";
import { runBranch } from "./commands/branch.js";
import { runChangelog } from "./commands/changelog.js";
import { runEnvCheck, runEnvExample } from "./commands/env.js";
import type { AgentChoice } from "./agent/install.js";
import { runJiraOncall } from "./commands/jira-oncall.js";
import { runJiraReport } from "./commands/jira-report.js";
import { MOCK_DEFAULTS, runMock, type MockOptions } from "./commands/mock.js";
import { runPrompt } from "./commands/prompt.js";
import { runScaffold, type ScaffoldOptions } from "./commands/scaffold.js";
import { runDataHash, runNewSlice, runTestPlan, type NewSliceOptions, type TestPlanOptions } from "./commands/rebuild.js";
import { runRequirements, type RequirementsOptions } from "./commands/requirements.js";
import { PRESET_IDS } from "./prompt/model.js";
import {
  DEFAULT_HLD_DIR,
  HLD_RISKS,
  PENDING_TYPES,
  runNewAdr,
  runNewHld,
  runNewPending,
  type HldRisk,
  type PendingType,
} from "./commands/new.js";
import { runNewSpec, runSpecClose, runSpecList } from "./commands/spec.js";
import { runPendingClose, runPendingList } from "./commands/pending.js";
import { runLog, runNewLogEntry } from "./commands/log.js";
import { runLayoutMigrate } from "./commands/layout.js";
import { runProjectDone, runProjectList, runProjectLog, runProjectLogin, runProjectLogout, runProjectStatus } from "./commands/project.js";
import { parseCodeowners } from "./team/install.js";

const collect = (value: string, previous: string[]) => [...previous, value];

export { readVersion };

/** Language resolved for the current invocation (flag > .engkit.json > es). */
export interface Context {
  lang: Lang;
}

export function createProgram(): Command {
  const ctx: Context = { lang: DEFAULT_LANG };

  const program = new Command()
    .name("engkit")
    .description("Engineering toolkit: docs templates, prompt builder, git helpers and Jira reports.")
    .version(readVersion(), "-v, --version", "print the version")
    .addOption(
      new Option("--lang <lang>", "language for templates and messages (default: the project's, else en)").choices([...LANGS])
    )
    .showHelpAfterError()
    // commander throws instead of exiting, so usage errors get the code of engkit (set before the subcommands, which inherit it)
    .exitOverride()
    .addHelpText(
      "after",
      `
Exit codes: 0 done or nothing to do, 1 negative result (findings, validation failed, blocked, refused or failed),
2 wrong usage, input or configuration, or a missing requirement, 70 internal error (a bug), 130 cancelled.`
    );

  // Resolve the language once, before any subcommand runs.
  program.hook("preAction", (thisCommand) => {
    const flag = thisCommand.opts<{ lang?: string }>().lang;
    ctx.lang = resolveLang(flag, loadConfig());
  });

  program
    .command("init")
    .description("Create the base documents (ADR template, log, CLAUDE.md, AGENTS.md, glossary, pending, design) and optional profiles")
    .option("--profile <profiles>", `profiles to apply, comma separated (${PROFILES.join(", ")})`, "base")
    .option("--owner <name>", "owner written in the documents (default: git config user.name, else TODO)")
    .addOption(new Option("--agent <agent>", "subagents to create with the agent profile").choices([...AGENT_CHOICES]).default("both"))
    .option("--target <targets>", "tools to write files for, comma separated (claude, cursor, codex); stored in .engkit.json (default: claude)")
    .option("--yes", "agent profile: write the hook settings without asking")
    .option("--with <plans>", "rebuild profile: optional plans, comma separated (strangler, data)")
    .option("--dry-run", "show what would be created or changed and write nothing")
    .addOption(new Option("--layout <layout>", "base profile: dir puts each pending item and each log entry in its own file (stored as \"layout\" in .engkit.json)").choices([...LAYOUTS]))
    .option("--without <docs>", "base profile: documents the project keeps elsewhere (design, glossary); stored as \"without\" in .engkit.json")
    .option("--codeowners <owners>", "team profile: owners for .github/CODEOWNERS, comma separated (@user, @org/team or emails)")
    .option("--update-guard", "agent profile: replace .claude/hooks/engkit-guard.mjs if it differs (shows a diff first)")
    .addHelpText(
      "after",
      `
Profiles:
  base   the documents (default)
  agent  additive: subagents in .claude/agents/ (reviewer: read-only; builder: edits and runs commands),
         the guard hook in .claude/hooks/engkit-guard.mjs and the permissions and hooks in
         .claude/settings.json. An existing settings.json is merged, never overwritten: the diff is
         shown and confirmed first (--yes skips the question; without a terminal nothing is written
         unless --yes). Protected branches come from "protectedBranches" in .engkit.json
         (default: main, master; patterns like release/* work).
  legacy additive: the sources register (F-xx), folders for business rules (RN), acceptance tests (PA) and
         defects (D), and the rule index. "engkit check" then verifies their links and the code evidence.
  requirements  additive: the document of non-functional requirements (RNF) and fixed constraints (RES),
         and the sources register (F-xx) it shares with legacy. Works without legacy, for new systems.
  rebuild  requirements + legacy (added when missing) + the rebuild plan, its vertical slices and the test
         plan. --with strangler adds the single-writer plan; --with data the data migration plan.
  team   additive: the task-plan and task-done skills, CONTRIBUTING.md (how people and agents work), .github/pull_request_template.md,
         .github/CODEOWNERS for the ADRs and the agent rules (--codeowners), the personal settings in
         .gitignore and .github/workflows/engkit-check.yml. In a new project it also creates the base
         documents with --layout dir.
  visual additive: the handmade-images and handmade-videos skills in .agents/skills/, for images and
         animations that follow a real technique instead of the usual AI look. Needs no base documents.

The team profile also adds the task-plan and task-done skills to .agents/skills/ ("engkit sync" makes the
files each tool reads). It works for a single person too.

Targets (--target): with claude alone (the default) everything is as described above. cursor adds
.cursor/hooks.json; codex adds .codex/hooks.json, .codex/rules/engkit.rules and .codex/agents/*.toml. With
either of them AGENTS.md holds the rules and CLAUDE.md imports it (in new projects; see "engkit sync
--migrate" for the others), and the files made from .agents/ are generated ("engkit sync").

Layout (--layout): with "file" (the default) the pending items and the log are one file each. With "dir"
they are folders (docs/pendientes and docs/bitacora, or docs/pending and docs/log in English) with one file
per pending item and per log entry, so people working in parallel never edit the same file.

In a project that already has its own documents, --without design,glossary leaves those out: init does not
create them, check does not expect them and the templates do not link them. A CLAUDE.md or AGENTS.md that
was already there with no frontmatter is the project's own: check leaves it alone.

Existing files are never overwritten: they are reported and skipped.
The language and the path of each document are stored in .engkit.json,
and "engkit new" and "engkit index" read the paths from there.

Examples:
  engkit init
  engkit init --lang en --owner "Jane Doe"
  engkit init --profile base,agent --agent reviewer --dry-run
  engkit init --profile agent --yes
  engkit init --profile base,agent --target claude,cursor,codex
  engkit init --layout dir
  engkit init --layout dir --without design,glossary
  engkit init --profile team --codeowners "@org/leads"
  engkit init --profile visual

Exit code: 0 ok, 2 invalid --profile, --with, --layout, --without, --codeowners or settings.json, or no terminal to confirm (see --yes), 130 cancelled.`
    )
    .action(async (opts: { profile: string; owner?: string; agent: AgentChoice; with?: string; yes?: boolean; dryRun?: boolean; updateGuard?: boolean; target?: string; layout?: Layout; codeowners?: string; without?: string }) => {
      const profiles: Profile[] = parseProfiles(opts.profile);
      process.exitCode = await runInitProfiles(ctx.lang, {
        profiles,
        ...(opts.target !== undefined ? { targets: parseTargets(opts.target) } : {}),
        owner: opts.owner,
        agent: opts.agent,
        ...(opts.layout !== undefined ? { layout: opts.layout } : {}),
        ...(opts.codeowners !== undefined ? { codeowners: parseCodeowners(opts.codeowners) } : {}),
        ...(opts.without !== undefined ? { without: parseWithout(opts.without) } : {}),
        ...(opts.yes ? { yes: true } : {}),
        ...(opts.dryRun ? { dryRun: true } : {}),
        ...(opts.updateGuard ? { updateGuard: true } : {}),
        ...(opts.with !== undefined ? { extras: parseExtras(opts.with) } : {}),
      });
    });

  program
    .command("sync")
    .description("Regenerate the files of each target from .agents/ and the subagents; a hand edit is never overwritten without asking")
    .option("--dry-run", "show what would change and write nothing")
    .option("--check", "write nothing and exit 1 when something is out of date (for CI)")
    .option("--migrate", "first move the rules of CLAUDE.md to AGENTS.md (shows a diff and asks)")
    .addHelpText(
      "after",
      `
Sources and what is generated, for the targets in .engkit.json:
  .agents/skills/<name>/SKILL.md  a pointer in .claude/skills/ (Cursor and Codex read .agents/ themselves)
  .agents/rules/<name>.md         .claude/rules/*.md, .cursor/rules/*.mdc and, for Codex, an index in AGENTS.md
  .claude/agents/*.md             .codex/agents/*.toml

A generated file edited by hand is replaced only after its diff and a confirmation at a terminal.
The hashes of what was written are in .engkit-targets.json: commit it.

Exit code: 0 done or nothing to do, 1 out of date (--check), declined or left as it was, 2 bad input or it cannot be done.`
    )
    .action(async (opts: { dryRun?: boolean; check?: boolean; migrate?: boolean }) => {
      process.exitCode = await runSync(ctx.lang, opts);
    });

  const agent = program.command("agent").description("Agent profile tools");

  agent
    .command("test-guards")
    .description("Check that the guards are installed and block what they should, without running anything dangerous")
    .option("--json", "print the result as JSON")
    .addHelpText(
      "after",
      `
Starts the configured hook like Claude Code does (command and args from .claude/settings.json, JSON on stdin)
with synthetic inputs and a throwaway git repository as working directory. Nothing is executed:
the guard only receives the text of the command. Checks that blocked cases exit 2 with a reason and
allowed ones exit 0, that commands which discard work are answered with "ask", that the deny and ask rules and "onFailure": "block" are present, that the hook command
exists and that "claude --version" is at least 2.1.295 (a warning if not).
It cannot test Claude Code's own permission engine.

With "cursor" or "codex" in the targets it also checks their hook files and runs the guard as each one calls
it (their events and, for Codex, the configured command line and apply_patch). It cannot start Cursor or Codex.

Exit code: 0 all good, 1 a check failed, 2 the guards are not installed.

Example:
  engkit agent test-guards --json`
    )
    .action((opts: { json?: boolean }) => {
      process.exitCode = runAgentTestGuards({ ...(opts.json ? { json: true } : {}) });
    });

  const create = program.command("new").description("Create a new document from a template");

  create
    .command("adr")
    .description("Create the next ADR (status: proposed)")
    .argument("<title>", "title of the decision")
    .option("--owner <name>", "owner (default: git config user.name, else TODO)")
    .option("--supersedes <ID>", "accepted ADR that this one replaces (it becomes superseded)")
    .addHelpText(
      "after",
      `
Also regenerates the ADR index.

Exit code: 0 ok, 1 --supersedes names an ADR that is not accepted, 2 invalid input or project not initialized.

Examples:
  engkit new adr "Use PostgreSQL for storage"   → docs/adr/0001-use-postgresql-for-storage.md
  engkit new adr "Move to MySQL" --supersedes ADR-0001`
    )
    .action((title: string, opts: { owner?: string; supersedes?: string }) => {
      runNewAdr(title, ctx.lang, { owner: opts.owner, supersedes: opts.supersedes });
    });

  create
    .command("pendiente")
    .alias("pending")
    .description("Add a pending item: the next P-xx entry of the pending file, or a P-<slug> file in the folder layout")
    .argument("[title]", "short title of the item")
    .addOption(new Option("--type <type>", "kind of item").choices([...PENDING_TYPES]).default("question"))
    .option("--owner <name>", "owner (default: git config user.name, else TODO)")
    .addHelpText(
      "after",
      `
In the single file the entry is appended with the next number (a number is never given twice, also after
"engkit pending close"). In the folder layout ("layout.pending": "dir") it creates <folder>/<slug>.md and the
ID is P-<slug>: a title is required.

Example:
  engkit new pendiente "Confirm retention period" --type question --owner "Jane Doe"

Exit code: 0 ok, 2 invalid input, project not initialized, or (folder layout) no title or an item with that title.`
    )
    .action((title: string | undefined, opts: { type: PendingType; owner?: string }) => {
      runNewPending(title, ctx.lang, { type: opts.type, owner: opts.owner });
    });

  create
    .command("hld")
    .description("Create a high-level design document (status: draft)")
    .argument("<title>", "title of the design")
    .addOption(new Option("--risk <level>", "risk level; sets the depth of the safeguards").choices([...HLD_RISKS]).default("medium"))
    .option("--dir <folder>", "folder inside the project", DEFAULT_HLD_DIR)
    .option("--owner <name>", "owner (default: git config user.name, else TODO)")
    .addHelpText(
      "after",
      `
Does not need "engkit init" and never overwrites a file.

Exit code: 0 ok, 2 invalid input or the file already exists.

Examples:
  engkit new hld "Plazos de trabajo"                 → docs/hld/plazos-de-trabajo.md
  engkit new hld "Payments refund flow" --risk high --dir design`
    )
    .action((title: string, opts: { risk: HldRisk; dir: string; owner?: string }) => {
      runNewHld(title, ctx.lang, { risk: opts.risk, dir: opts.dir, owner: opts.owner });
    });

  const owner = ["--owner <name>", "owner (default: git config user.name, else TODO)"] as const;

  create
    .command("spec")
    .description("Create a temporary spec for one task in docs/specs (deleted with \"engkit spec close\" when it is done)")
    .argument("<title>", "title of the task")
    .option("--ticket <id>", "ticket of the task in your tracker (a link or an ID)")
    .option(...owner)
    .addHelpText(
      "after",
      `
A spec guides one task while it lasts: goal, scope, small steps, how it is verified, open questions and what
has to outlive it. The folder is "specs.dir" in .engkit.json (default docs/specs). Works without "engkit init".

Example:
  engkit new spec "Card payments" --ticket PAY-123   → docs/specs/card-payments.md

Exit code: 0 ok, 2 invalid title or a spec with that title already exists.`
    )
    .action((title: string, opts: { owner?: string; ticket?: string }) => {
      runNewSpec(title, ctx.lang, { owner: opts.owner, ticket: opts.ticket });
    });

  create
    .command("entrada")
    .alias("entry")
    .description("Add a dated entry to the log (verified and unverified facts)")
    .argument("[title]", "short title of the entry")
    .option(...owner)
    .addHelpText(
      "after",
      `
In the single file the entry is appended at the end and no earlier line is touched. In the folder layout
("layout.log": "dir") it creates <folder>/<date>-<slug>.md. Write in the log only what git does not keep:
facts checked outside the code, agreements, what someone said and is not confirmed yet.

Example:
  engkit new entrada "Provider confirms the rate limit"

Exit code: 0 ok, 2 project not initialized or the log does not match "layout.log".`
    )
    .action((title: string | undefined, opts: { owner?: string }) => {
      runNewLogEntry(title, ctx.lang, { owner: opts.owner });
    });

  create
    .command("rn")
    .description("Create the next business rule (legacy profile, status: draft)")
    .argument("<title>", "short title of the rule")
    .option("--area <area>", "group used by the rule index")
    .option("--question <P-xx>", "open question about it (repeatable)", collect, [])
    .option(...owner)
    .addHelpText("after", `\nExample:\n  engkit new rn "Late fee after 30 days" --area billing\n\nExit code: 0 ok, 2 invalid input or missing profile.`)
    .action((title: string, opts: NewItemOptions) => {
      runNewItem("rule", title, ctx.lang, opts);
    });

  create
    .command("pa")
    .description("Create the next acceptance test (legacy profile)")
    .argument("<title>", "short title of the test")
    .option("--rule <RN>", "business rule it checks (repeatable)", collect, [])
    .option("--source <F-xx>", "source of the expected result, never code (repeatable)", collect, [])
    .option("--defect <D>", "defect it covers (repeatable)", collect, [])
    .option(...owner)
    .addHelpText("after", `\nExample:\n  engkit new pa "Fee on day 31" --rule RN-0001 --source F-02\n\nExit code: 0 ok, 2 invalid input or missing profile.`)
    .action((title: string, opts: NewItemOptions) => {
      runNewItem("test", title, ctx.lang, opts);
    });

  create
    .command("defecto")
    .alias("defect")
    .description("Create the next defect of the old system (legacy profile, status: suspected)")
    .argument("<title>", "short title of the defect")
    .option("--rule <RN>", "business rule it affects (repeatable)", collect, [])
    .option("--question <P-xx>", "open question about it (repeatable)", collect, [])
    .option(...owner)
    .addHelpText("after", `\nExample:\n  engkit new defecto "Fee is charged twice" --rule RN-0001\n\nExit code: 0 ok, 2 invalid input or missing profile.`)
    .action((title: string, opts: NewItemOptions) => {
      runNewItem("defect", title, ctx.lang, opts);
    });

  create
    .command("slice")
    .alias("rebanada")
    .description("Create the next vertical slice of the rebuild plan")
    .argument("<title>", "what the slice delivers")
    .option("--rule <RN>", "business rule it covers (repeatable)", collect, [])
    .option("--test <PA>", "acceptance test that checks it (repeatable)", collect, [])
    .option(...owner)
    .addHelpText("after", `\nExample:\n  engkit new slice "Issue an invoice" --rule RN-0001 --test PA-0001\n\nExit code: 0 ok, 2 invalid input or missing profile.`)
    .action((title: string, opts: NewSliceOptions) => {
      runNewSlice(title, ctx.lang, opts);
    });

  program
    .command("requirements")
    .description("Collect non-functional requirements (RNF) and fixed constraints (RES)")
    .option("--from <file>", "YAML or JSON with \"requirements\" and \"constraints\" lists; no questions are asked")
    .option("--dry-run", "print the new entries and write nothing")
    .option("--owner <name>", "owner of the entries without one (default: git config user.name, else TODO)")
    .option("--allow-secrets", "write even if a possible secret was detected")
    .addHelpText(
      "after",
      `
New entries are appended with new IDs; existing ones are never changed, and one with the same category (or
kind) and title is skipped. In the guided mode nothing is written until the end.

--from file:
  requirements:
    - category: performance
      title: Invoice search
      status: confirmed          # draft (default) | confirmed | not-applicable
      measure: p95 latency
      target: <= 300 ms
      verify: PA-0012
      source: F-02
  constraints:
    - kind: region
      title: Deployment region
      value: eu-west-1
      decided_by: Legal
      origin: [ADR-0002]

Exit code: 0 ok, 1 possible secret, 2 bad input, missing profile or no terminal, 130 cancelled.`
    )
    .action(async (opts: RequirementsOptions) => {
      process.exitCode = await runRequirements(ctx.lang, opts);
    });

  program
    .command("testplan")
    .description("Generate the test plan from the acceptance tests and the done criteria of the slices")
    .option("--slice <SL>", "only one slice (printed, the file is not written)")
    .option("--stdout", "print and write nothing")
    .addOption(new Option("--format <format>", "output format; json is printed").choices(["md", "json"]).default("md"))
    .addHelpText(
      "after",
      `
Writes rebuild.testplan (docs/plan-de-pruebas.md or docs/test-plan.md). It links the tests instead of copying
them, and ends with the gaps: rules without a test or a slice, slices without a test, and requirements and
criteria without verification. "engkit check" warns when the file is out of date.

Exit code: 0 ok, 2 the project cannot be read.

Examples:
  engkit testplan
  engkit testplan --slice SL-01
  engkit testplan --format json`
    )
    .action((opts: TestPlanOptions) => {
      process.exitCode = runTestPlan(ctx.lang, opts);
    });

  const data = program.command("data").description("Data migration plan tools (engkit never connects to a database)");

  data
    .command("hash")
    .description('Print the "definition" that the results file of a data plan must carry')
    .argument("<file>", "data plan file")
    .addHelpText("after", `\nExample:\n  engkit data hash docs/rebuild/data/invoices.md\n\nExit code: 0 ok, 2 the file is missing or is not a data plan.`)
    .action((file: string) => {
      process.exitCode = runDataHash(file);
    });

  const evidence = program.command("evidence").description("Code evidence of business rules and defects (legacy profile)");

  evidence
    .command("add")
    .description("Cite lines of code as evidence, recording their hash (the code is not copied)")
    .argument("<ID>", "RN-0001 or D-0001")
    .argument("<ref>", "<root>:<path>:<line> or <root>:<path>:<start>-<end>")
    .addHelpText(
      "after",
      `
Roots come from "evidenceRoots" in .engkit.json ("self" is this project); .engkit.local.json overrides
their paths on one machine. A reference written by hand without a hash gets it with this command.

Exit code: 0 ok, 1 the recorded content differs, 2 bad input, no legacy profile or root not available.

Example:
  engkit evidence add RN-0001 erp:src/billing/fee.cbl:120-128`
    )
    .action((id: string, ref: string) => {
      process.exitCode = runEvidenceAdd(id, ref);
    });

  evidence
    .command("update")
    .description("Fix the line numbers of evidence that moved")
    .argument("[IDs...]", "rules or defects (default: all)")
    .option("--accept <ID>", "record the new content of this item's evidence, after reading it again (repeatable)", collect, [])
    .addHelpText(
      "after",
      `
Exit code: 0 up to date, 1 something needs review (also a root that is not available), 2 bad input or no legacy profile.

Examples:
  engkit evidence update
  engkit evidence update --accept RN-0001`
    )
    .action((ids: string[], opts: { accept: string[] }) => {
      process.exitCode = runEvidenceUpdate(ids, opts);
    });

  const spec = program.command("spec").description("Temporary specs: list them, close a finished one");

  spec
    .command("list")
    .description("List the specs with their owner, age and unticked boxes")
    .option("--json", "print them as JSON")
    .addHelpText("after", `\nExit code: 0 ok, 2 invalid .engkit.json.`)
    .action((opts: { json?: boolean }) => {
      runSpecList({ json: opts.json === true });
    });

  spec
    .command("close")
    .description("Delete a finished spec (git keeps its history)")
    .argument("<spec>", "its slug, SPEC-<slug> or its path")
    .option("--force", "delete it even with unticked boxes")
    .addHelpText(
      "after",
      `
Every box of the spec has to be ticked first: the open questions and the "on closing" list (decisions to
ADRs, design changes to the current design, questions still open to the pending items).

Exit code: 0 ok, 1 unticked boxes (nothing deleted), 2 spec not found.

Example:
  engkit spec close card-payments`
    )
    .action((input: string, opts: { force?: boolean }) => {
      runSpecClose(input, { force: opts.force === true });
    });

  const pending = program.command("pending").alias("pendientes").description("Pending items: list the open ones, close one");

  pending
    .command("list")
    .description("List the open pending items, one line each")
    .option("--all", "also the entries marked closed (single file)")
    .option("--json", "print them as JSON")
    .addHelpText("after", `\nMade for agents too: a short list instead of the whole file.\n\nExit code: 0 ok, 2 project not initialized.`)
    .action((opts: { all?: boolean; json?: boolean }) => {
      runPendingList({ all: opts.all === true, json: opts.json === true });
    });

  pending
    .command("close")
    .description("Close a pending item by deleting it (its answer belongs in an ADR or the current design)")
    .argument("<ID>", "P-07, 07 or 7; P-<slug> or <slug> in the folder layout")
    .addHelpText(
      "after",
      `
The entry (single file) or the file (folder layout) is deleted. Git keeps the history, and "engkit check"
takes the IDs found in it as existing, so references to a closed item stay valid. Its number is never
given again. Mentions of it in other documents are listed.

Exit code: 0 ok, 2 unknown ID or project not initialized.

Example:
  engkit pending close P-07`
    )
    .action((id: string) => {
      runPendingClose(id);
    });

  program
    .command("log")
    .alias("bitacora")
    .description("Show the log entries since a date, short (made for agents too)")
    .option("--since <when>", "30d, 8w, 6m or YYYY-MM-DD", "30d")
    .option("--all", "every entry, whatever its date")
    .option("--json", "print them as JSON")
    .addHelpText(
      "after",
      `
Prints each entry's date, owner and title, and its verified and unverified facts (template TODO lines are
left out). Use it instead of reading the whole log.

Exit code: 0 ok, 2 invalid --since or project not initialized.

Examples:
  engkit log
  engkit log --since 2026-11-01 --json`
    )
    .action((opts: { since: string; all?: boolean; json?: boolean }) => {
      runLog({ since: opts.since, all: opts.all === true, json: opts.json === true });
    });

  const layout = program.command("layout").description("Layout of the pending items and the log");

  layout
    .command("migrate")
    .description("Move the pending items and the log from one file each to one file per item and per entry")
    .option("--dry-run", "show what would be created, deleted and changed, and write nothing")
    .addHelpText(
      "after",
      `
Each open pending item becomes <folder>/<number>-<slug>.md and keeps its ID (P-07), so references stay
valid; closed entries are left out (git keeps them). Each log entry becomes <folder>/<date>-<slug>.md with
its date and owner in the frontmatter. The single files are deleted, .engkit.json gets "layout" and
"layout.previous" (whose history still counts for closed items), and the links of CLAUDE.md and AGENTS.md
are updated. Folders: docs/pendientes and docs/bitacora (docs/pending and docs/log in English).

Exit code: 0 done or nothing to do, 2 project not initialized, a document missing, or a folder in the way.

Example:
  engkit layout migrate --dry-run`
    )
    .action((opts: { dryRun?: boolean }) => {
      process.exitCode = runLayoutMigrate({ dryRun: opts.dryRun === true });
    });

  const adr = program.command("adr").description("Change the state of an ADR");

  adr
    .command("accept")
    .description("Move an ADR from proposed to accepted and set its date to today")
    .argument("<ID>", "ADR-0003, 0003 or 3")
    .addHelpText(
      "after",
      `
Fails if the ADR is not "proposed" or its owner is TODO. Regenerates the ADR index.
After the acceptance is committed, "engkit check" rejects any later change to the ADR
except status -> superseded and adding superseded_by.

Exit code: 0 ok, 1 the ADR is not proposed or has no owner, 2 invalid or unknown ID.

Example:
  engkit adr accept ADR-0003`
    )
    .action((id: string) => {
      runAdrAccept(id, ctx.lang);
    });

  program
    .command("check")
    .description("Verify the project documents (ADR immutability, dates, IDs, references, log, pending items)")
    .option("--json", "print the result as JSON")
    .option("--strict", "treat warnings as errors (recommended in CI)")
    .option("--allow-unavailable-evidence", "with --strict, an evidence root that is not available stays a warning")
    .addHelpText(
      "after",
      `
Rules: adr-immutable, status-date, unique-id, broken-ref, log-append-only, pending-owner,
pending-entry, todo-field, frontmatter, supersede-coherence, log-entry, index-stale (warning),
adr-deleted (warning), git-history (warning), missing-doc (warning), spec-stale (warning).

A reference to a pending item that was closed (deleted) is valid when its ID is in git history; in a shallow
clone an unknown one is a warning.

The git-based rules need history: without git, with a shallow clone, or for changes not
committed yet they report a warning instead of passing silently. In CI use
"actions/checkout" with fetch-depth: 0 and run "engkit check --strict".

Legacy profile (when .engkit.json has "legacy"): source-entry, expected-source, test-rule, rule-evidence,
rule-decision, rule-question, defect-evidence, legacy-field, evidence-invalid, evidence-changed and
evidence-missing are errors or, for drafts, warnings; rule-untested, test-discarded-rule, defect-question,
defect-untested, rule-deleted, legacy-file and the other evidence-* rules are warnings.
Evidence whose root is not available is reported as not verified (evidence-unavailable).

With "targets" in .engkit.json: targets-stale (a warning) when a file made by "engkit sync" is out of date.
Requirements and rebuild profiles add their own rules (see the README), among them constraint-origin,
single-writer, data-results (errors) and requirement-measurable, rule-unplanned, slice-untested (warnings).

Exit code: 0 no errors, 1 errors found, 2 the project could not be checked (run "engkit init" or fix .engkit.json).

Examples:
  engkit check
  engkit check --json
  engkit check --strict`
    )
    .action((opts: { json?: boolean; strict?: boolean; allowUnavailableEvidence?: boolean }) => {
      try {
        const result = runCheck(ctx.lang, {
          strict: opts.strict === true,
          allowUnavailableEvidence: opts.allowUnavailableEvidence === true,
        });
        console.log(opts.json ? JSON.stringify(result, null, 2) : formatReport(result));
        process.exitCode = result.ok ? 0 : 1;
      } catch (e) {
        if (!(e instanceof CheckSetupError)) throw e;
        console.error(e.message);
        process.exitCode = 2;
      }
    });

  program
    .command("prompt")
    .description("Build a well-formed prompt for an AI (goal, context, material, limits, autonomy, done, verification, response)")
    .option("--from <file>", "answers file (.yaml or .json); no questions are asked")
    .addOption(new Option("--preset <preset>", "task type: preloads typical limits and verification").choices([...PRESET_IDS]))
    .option("--goal <text>", "what you want to achieve")
    .option("--context <text>", "what cannot be derived from the code")
    .option("--material <item>", "file, link or @adr:ADR-0003 / @pending:P-04 (repeatable)", collect, [])
    .option("--limit <item>", "something it must not do or touch, or @claude (repeatable)", collect, [])
    .option("--autonomy <text>", "when to stop and ask instead of deciding")
    .option("--done <text>", "how you will know it is finished (must be checkable)")
    .option("--verify <item>", "command or step that checks the result (repeatable)", collect, [])
    .option("--response <text>", "shape of the answer you want")
    .option("--checklist <id>", "add the limits and verification of a checklist, <id> or <id>:<variant> (repeatable)", collect, [])
    .option("--save [name]", "save the prompt and its answers to the prompts folder (git-ignored by default)")
    .option("--no-gitignore", "do not add the prompts folder to .gitignore")
    .option("--allow-secrets", "print and save even if a possible secret was detected")
    .option("--no-env-scan", "do not compare the prompt with values from .env files")
    .option("--strict", "exit 1 when there are warnings about empty or weak elements")
    .addHelpText(
      "after",
      `
Without --from or element flags it asks one question per element (needs a terminal).
The prompt is printed to stdout; warnings, questions and messages go to stderr.

Checklists: code-review (variants feature, bugfix, refactor, docs, dependencies), definition-of-done,
system-design and threat-model. Their prompt items go after the preset's and before yours. The guided
mode offers the one that fits the preset (default: no). --checklist alone keeps the guided mode.

Project integration (needs .engkit.json): the guided mode offers accepted ADRs and open
pending items as material, and CLAUDE.md as a limit. They are added as paths, never copied.
In files and flags use @adr:ADR-0003, @pending:P-04 and @claude.

Secrets: if the prompt looks like it contains a token, key or a value from a .env file,
nothing is printed or saved and the exit code is 1 (--allow-secrets overrides this).
Warnings about empty or weak elements never block.

Answers file (keys in English): preset, goal, context, material[], limits[], autonomy,
done, verify[], response. Flags override the file.

Exit codes: 0 ok, 1 blocked (secret, or warnings with --strict), 2 bad input or no terminal, 130 cancelled.

Examples:
  engkit prompt
  engkit prompt --from prompts/2026-03-09-add-pagination.yaml
  engkit prompt --preset bugfix --goal "Fix the 500 on POST /orders" --done "POST /orders returns 201" --verify '\`npm test\`' --save fix-orders`
    )
    .action(async (opts) => {
      process.exitCode = await runPrompt(ctx.lang, opts as Parameters<typeof runPrompt>[1]);
    });

  program
    .command("index")
    .description("Generate the ADR index and, with the legacy profile, the rule index (generated files; do not edit them)")
    .addHelpText(
      "after",
      "\nWrites paths.decisions (docs/DECISIONES.md or docs/DECISIONS.md) and legacy.rulesIndex (docs/REGLAS.md or\ndocs/RULES.md) as stored in .engkit.json.\n\nExit code: 0 ok, 2 project not initialized."
    )
    .action(() => {
      const config = loadConfig();
      if (config.paths || !config.legacy) runIndex(ctx.lang);
      if (config.legacy) runRulesIndex(ctx.lang);
    });

  program
    .command("branch")
    .description("Create and switch to a branch named <type>/<TICKET>-<description>")
    .argument("<words...>", "ticket ID (optional, first) and short description")
    .option("--type <type>", "prefix: one of branch.types (default: branch.defaultType)")
    .option("--ticket <id>", "ticket ID, instead of writing it first")
    .option("--from <ref>", "base commit or branch (default: the current one)")
    .option("--dry-run", "only print the name")
    .addHelpText(
      "after",
      `
.engkit.json (all keys optional):
  { "branch": { "types": ["feature", "fix", "chore", "docs", "refactor", "test"],
                "defaultType": "feature",
                "ticketPattern": "[A-Z][A-Z0-9]+-\\\\d+",
                "requireTicket": false } }

It refuses a name that matches "protectedBranches" (ignoring case) or an existing branch.
The name is printed on stdout.

Exit code: 0 ok, 1 refused or git failed, 2 bad input or no repository.

Examples:
  engkit branch ABC-123 "Add pagination" --type fix   → fix/ABC-123-add-pagination
  engkit branch update dependencies --type chore      → chore/update-dependencies`
    )
    .action((words: string[], opts: { type?: string; ticket?: string; from?: string; dryRun?: boolean }) => {
      process.exitCode = runBranch(words, opts);
    });

  program
    .command("changelog")
    .description("Add the Conventional Commits between two refs to CHANGELOG.md")
    .argument("<refs...>", "<from> <to>, or only <to> with --from-start")
    .option("--release <name>", 'name in the heading (default: <to> if it is a tag, else "Unreleased")')
    .option("--from-start", "everything up to <to> (for the first release)")
    .option("--stdout", "print the section and write nothing")
    .option("--force", "rewrite the section if the release is already in the file")
    .option("--all", "also list docs, refactor, test, build, ci, style, chore and revert commits")
    .addHelpText(
      "after",
      `
Reads <from>..<to> without merge commits. Sections: breaking changes ("!" or a "BREAKING CHANGE:" footer),
features, fixes, performance and other (messages that do not follow the convention). The date is the one of
the <to> commit. The rest of the file is not touched. Headings follow --lang.

Exit code: 0 ok, 1 the release is already in the file, 2 bad input, no repository or shallow clone.

Examples:
  engkit --lang en changelog v1.1.0 HEAD --release v1.2.0
  engkit changelog v1.1.0 v1.2.0 --stdout
  engkit changelog v1.0.0 --from-start`
    )
    .action((refs: string[], opts: { release?: string; fromStart?: boolean; stdout?: boolean; force?: boolean; all?: boolean }) => {
      process.exitCode = runChangelog(ctx.lang, refs, opts);
    });

  const env = program.command("env").description("Work with the variable names of .env files (values are never printed or written)");

  env
    .command("example")
    .description("Create .env.example from the variable names of the .env files, or add the missing ones")
    .addHelpText(
      "after",
      `
Reads .env and .env.* in this folder (not *.example, *.sample, *.template, *.dist or backups).
Writes only NAME= lines; values and comments are never copied. Existing lines are not touched.
If a line cannot be read for certain, nothing is written and only the file and line number are shown.

Exit code: 0 ok, 2 it could not be done.

Example:
  engkit env example`
    )
    .action(() => {
      process.exitCode = runEnvExample();
    });

  env
    .command("check")
    .description("List the variables each .env file lacks compared with .env.example")
    .argument("[files...]", "files to compare (default: every .env file in this folder)")
    .option("--json", "print the result as JSON")
    .addHelpText(
      "after",
      `
Without .env.example each file is compared with all the variables of the compared files.
Variables that are not in .env.example are reported as warnings. A variable with an empty value counts
as present. Only names are shown.

Exit code: 0 nothing missing, 1 missing variables, 2 a file could not be read or there is nothing to compare.

Examples:
  engkit env check
  engkit env check .env.local .env.production --json`
    )
    .action((files: string[], opts: { json?: boolean }) => {
      process.exitCode = runEnvCheck(files, opts);
    });

  const ai = program
    .command("ai")
    .description("Write commit messages and pull request descriptions with the Anthropic API (off by default)")
    .addHelpText(
      "after",
      `
Off unless .engkit.json has { "ai": { "enabled": true } }. Once on, the diff, file names and commit messages
are sent to an external service: check your organization's policy first. Calls have a cost.

Settings in "ai" (all optional but "enabled"):
  model            default: claude-sonnet-5-5
  language         auto (follow the repository's commits; default), es or en
  maxDiffChars     most characters sent in one request (default: 100000)
  maxOutputTokens  max_tokens of a request (default: 1024 for commit, 4096 for pr)
  baseBranch       base of "ai pr" (default: the default branch of origin, else main or master)

ANTHROPIC_API_KEY is read from the environment only. .env, key and credential files are never sent, lockfiles
and binaries only by name. If what would be sent looks like it contains a secret, nothing is sent; there is no
option to override it, only reviewed exceptions ("ai baseline add").

Exit code: 0 ok, 1 blocked, refused or failed, 2 not enabled, bad input or missing requirement, 130 cancelled.`
    );

  ai.command("commit")
    .description("Write a Conventional Commits message for the staged changes, and commit only if you confirm")
    .option("--dry-run", "check and show what would be sent; send nothing and do not commit")
    .option("--yes", "send without asking (the commit is still confirmed)")
    .addHelpText(
      "after",
      `
The message is printed to stdout. Committing is a second question that needs a terminal; --yes does not skip it.

Examples:
  engkit ai commit --dry-run
  engkit ai commit

Exit code: see "engkit ai --help".`
    )
    .action(async (opts: AiOptions) => {
      process.exitCode = await runAiCommit(ctx.lang, opts);
    });

  ai.command("pr")
    .description("Write the title and description of a pull request from the commits of this branch")
    .option("--base <ref>", "base branch or commit")
    .option("--with-diff", "send the diff too (same exclusions and limit)")
    .option("--create", "create the pull request with gh, after a confirmation")
    .option("--dry-run", "check and show what would be sent; send nothing and create nothing")
    .option("--yes", "send without asking (--create is still confirmed)")
    .addHelpText(
      "after",
      `
By default only commit messages and the list of changed files are sent, and the result is only printed
(title, blank line, description). @mentions in it are wrapped in backticks.

--create needs a terminal, gh logged in and the branch already pushed to origin at your current commit.
engkit never pushes.

Examples:
  engkit ai pr --dry-run
  engkit ai pr --base develop --with-diff > pr.md
  engkit ai pr --create

Exit code: see "engkit ai --help".`
    )
    .action(async (opts: AiPrOptions) => {
      process.exitCode = await runAiPr(ctx.lang, opts);
    });

  const baseline = ai.command("baseline").description("Reviewed exceptions of the secret check");

  baseline
    .command("add")
    .description("Accept the findings of the staged changes in .engkit-secrets-baseline.json, after a confirmation")
    .requiredOption("--reason <text>", "why these findings are not secrets (written to the file)")
    .addHelpText(
      "after",
      `
Shows each finding masked, asks (default: no; needs a terminal, and no flag skips it) and writes one entry per
finding: a SHA-256 of file, rule and value, with the file, the rule and your reason. The value is never stored.
Your .env values and your API key cannot be accepted. Nothing is sent.

Commit the file and review its changes in every pull request: an entry lets that value be sent from then on.

Example:
  engkit ai baseline add --reason "fake tokens used by the tests"

Exit code: see "engkit ai --help".`
    )
    .action(async (opts: BaselineOptions) => {
      process.exitCode = await runAiBaselineAdd(ctx.lang, opts);
    });

  program
    .command("mock")
    .description("Serve a local mock of an API from an OpenAPI 3.0/3.1 file or a list of routes")
    .argument("<file>", "OpenAPI or routes file (.yaml or .json)")
    .option("--port <port>", "port to listen on; 0 picks a free one", MOCK_DEFAULTS.port)
    .option("--host <host>", "address to listen on", MOCK_DEFAULTS.host)
    .option("--seed <number>", "seed of the generated data, delays and random errors", MOCK_DEFAULTS.seed)
    .option("--delay <ms>", "wait before answering: <ms> or <min>-<max>")
    .option("--fail <rule>", 'always answer a route with a status, e.g. "GET /users/{id}=503" (repeatable)', collect, [])
    .option("--error-rate <0-1>", "share of requests answered with --error-status", MOCK_DEFAULTS.errorRate)
    .option("--error-status <code>", "status of the random errors", MOCK_DEFAULTS.errorStatus)
    .addOption(new Option("--validate <mode>", "check requests against the specification: log them, or answer 400").choices(["warn", "reject"]))
    .option("--cors <origin>", "let pages of this origin call the server")
    .option("--base-path <path>", "prefix of every route (default: the path of servers[0].url)")
    .addHelpText(
      "after",
      `
Answers with the examples of the file; without them, with data generated from the schemas. The same seed,
method and path always give the same data. A request can ask for a response with "Prefer: code=404" or
"Prefer: example=<name>".

The log shows the method, the route template, the status and the time: never headers, bodies or values of the
path or the query. Only references inside the file are followed, and the server never connects anywhere.

Routes file: { "routes": [ { "method": "GET", "path": "/users/{id}", "status": 200,
                             "headers": {}, "body": {}, "delayMs": 100 } ] }

Exit code: 0 stopped with Ctrl+C, 2 it could not start.

Examples:
  engkit mock openapi.yaml
  engkit mock openapi.yaml --port 0 --validate reject --delay 100-500
  engkit mock routes.json --fail "GET /health=503" --cors http://localhost:5173`
    )
    .action(async (file: string, opts: MockOptions) => {
      process.exitCode = await runMock(file, opts);
    });

  program
    .command("scaffold")
    .description("Create a project from one of your templates")
    .argument("[template]", "name of a folder inside the templates folder")
    .argument("[destination]", "folder to create the project in")
    .option("--templates <dir>", "templates folder (default: scaffold.templatesDir of .engkit.json, else ~/.engkit/templates)")
    .option("--var <name=value>", "value of a template variable (repeatable)", collect, [])
    .option("--owner <name>", "value of {{engkit.owner}} (default: git config user.name, else TODO)")
    .option("--dry-run", "show the files and commands and create nothing")
    .option("--no-run", "do not run the commands of the template")
    .option("--list", "list the templates")
    .addHelpText(
      "after",
      `
A template is a folder with engkit-template.yaml and the files to copy in "files/", where {{engkit.name}} is
replaced in contents and file names ("dest", "date" and "owner" are filled in by engkit):

  description: Minimal Node API
  variables:
    name: { default: "{{engkit.dest}}", pattern: "[a-z0-9-]+" }
  init: { profiles: [base] }       # runs "engkit init" afterwards; needs a new or empty destination
  commands:
    - [npm, install]               # no shell, no variables

If any file already exists, nothing is created. Commands are shown, with the files they name, and run only
after you confirm at a terminal; no flag skips that question. Review a template before using it: its files can
run code later.

Exit code: 0 ok, 1 something exists, or init or a command failed, 2 bad input, 130 cancelled.

Examples:
  engkit scaffold --list
  engkit scaffold node-api ../invoices --dry-run
  engkit scaffold node-api ../invoices --var name=invoices`
    )
    .action(async (template: string | undefined, destination: string | undefined, opts: ScaffoldOptions) => {
      process.exitCode = await runScaffold(ctx.lang, template, destination, opts);
    });

  const project = program
    .command("project")
    .description("Project Tracker: log progress, tick milestones and see where a project stands, from the terminal");

  const projectFlag = ["--project <project>", "slug, id or part of the name (default: the project whose repo link matches a GitHub remote of this folder)"] as const;

  project
    .command("login")
    .description("Check a Project Tracker API token and save it for the next commands")
    .option("--url <url>", "URL of the Project Tracker API (https; http only for localhost)")
    .addHelpText(
      "after",
      `
Create the token in Project Tracker → Profile → API tokens. It is read from a hidden prompt, or from stdin
when it is piped, never from an argument (other processes can read those). It is saved in
$XDG_CONFIG_HOME/engkit/project-tracker.json (default ~/.config), readable by you only.

PROJECT_TRACKER_URL and PROJECT_TRACKER_TOKEN take precedence over the saved login (for CI and scripts).

Exit code: 0 ok, 1 the API refused the request, 2 bad URL or token, or the API could not be reached, 130 cancelled.

Examples:
  engkit project login --url https://my-api.up.railway.app
  op read op://dev/project-tracker/token | engkit project login --url https://my-api.up.railway.app`
    )
    .action(async (opts: { url?: string }) => {
      process.exitCode = await runProjectLogin(opts);
    });

  project
    .command("logout")
    .description("Delete the saved token (revoke it in the app to disable it)")
    .addHelpText("after", `
Exit code: 0.`)
    .action(() => {
      process.exitCode = runProjectLogout();
    });

  project
    .command("list")
    .description("List the projects, and how many are in progress against the limit")
    .option("--status <status>", "only one status (idea, in-progress, paused, launched, archived)")
    .option("--all", "include archived projects")
    .option("--json", "print them as JSON")
    .addHelpText("after", `
Exit code: 0 ok, 1 the API refused the request, 2 not logged in, bad --status or the API could not be reached.`)
    .action(async (opts: { status?: string; all?: boolean; json?: boolean }) => {
      process.exitCode = await runProjectList(opts);
    });

  project
    .command("log")
    .description("Add a journal entry to a project (shown as coming from engkit)")
    .argument("<message...>", "the entry; quotes are optional")
    .option(...projectFlag)
    .option("--kind <kind>", "progress (default), decision, blocker or idea")
    .addHelpText(
      "after",
      `
Exit code: 0 ok, 1 the API refused the request, 2 not logged in, project not found or ambiguous, bad --kind.

Examples:
  engkit project log "Deployed the API to Railway"
  engkit project log --kind blocker "Railway build pulls Expo" --project project-tracker`
    )
    .action(async (words: string[], opts: { project?: string; kind?: string }) => {
      process.exitCode = await runProjectLog(words, opts);
    });

  project
    .command("status")
    .description("Show where a project stands: milestones, last activity and latest entries")
    .option(...projectFlag)
    .option("--json", "print it as JSON")
    .addHelpText("after", `
Exit code: 0 ok, 1 the API refused the request, 2 not logged in or project not found.`)
    .action(async (opts: { project?: string; json?: boolean }) => {
      process.exitCode = await runProjectStatus(opts);
    });

  project
    .command("done")
    .description("Tick a milestone, found by its title (or part of it)")
    .argument("<milestone...>", "title or part of the title of an open milestone")
    .option(...projectFlag)
    .option("--reopen", "untick a done milestone instead")
    .addHelpText(
      "after",
      `
Exit code: 0 ok, 1 no milestone or several match, 2 not logged in or project not found.

Example:
  engkit project done deploy`
    )
    .action(async (words: string[], opts: { project?: string; reopen?: boolean }) => {
      process.exitCode = await runProjectDone(words, opts);
    });

  const jira = program.command("jira").description("Jira defect tools");

  jira
    .command("report")
    .description("Turn a Jira CSV export into a JSON report and summary of defects")
    .argument("<csv>", "path to the Jira CSV export")
    .argument("[person]", "only defects where this person is assignee or reporter")
    .option("--out <dir>", "directory for the report files", "reports")
    .addHelpText(
      "after",
      `
Environment:
  JIRA_BASE_URL   base URL of your Jira instance (adds "url" links to each defect)

Examples:
  engkit jira report Jira.csv
  engkit jira report Jira.csv "Jane Doe" --out ./out

Exit code: 0 ok, 2 the CSV is missing, invalid or empty.`
    )
    .action((csv: string, person: string | undefined, opts: { out: string }) => {
      process.exitCode = runJiraReport(csv, person, { out: opts.out });
    });

  jira
    .command("oncall")
    .description("Turn a jira report JSON into a Markdown oncall ticket, ordered by priority")
    .argument("<report>", "path to a JSON produced by `engkit jira report`")
    .argument("[name]", "oncall person", undefined)
    .argument("[sprint]", "sprint name")
    .option("--out <dir>", "directory for the ticket file", "tickets")
    .addHelpText(
      "after",
      `
Examples:
  engkit jira oncall reports/report_Jira_2026-05-13T19-06-42.json
  engkit jira oncall reports/report_Jira_2026-05-13T19-06-42.json "Daniel Quan" "Sprint 42"

Exit code: 0 ok, 2 the report is missing or invalid.`
    )
    .action(
      (
        report: string,
        name: string | undefined,
        sprint: string | undefined,
        opts: { out: string }
      ) => {
        process.exitCode = runJiraOncall(report, name, sprint, { out: opts.out });
      }
    );

  return program;
}
