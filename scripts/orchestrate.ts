import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import type {
  AnalystResponse,
  ReviewerResponse,
  RuleProposal,
} from "../types";

type Role = "analyst" | "reviewer";

interface OrchestratorOptions {
  maxIterations: number;
  dryRun: boolean;
}

const ROOT = process.cwd();

const DIRS = {
  data: path.join(ROOT, "data"),
  prompts: path.join(ROOT, "prompts"),
  scripts: path.join(ROOT, "scripts"),
  rules: path.join(ROOT, "rules"),
  proposals: path.join(ROOT, "proposals"),
  reviews: path.join(ROOT, "reviews"),
  reports: path.join(ROOT, "reports"),
  generatedRules: path.join(ROOT, "rules", "generated"),
};

const FILES = {
  events: path.join(DIRS.data, "events.json"),
  analystPrompt: path.join(DIRS.prompts, "analyst.md"),
  reviewerPrompt: path.join(DIRS.prompts, "reviewer.md"),
  latestReport: path.join(DIRS.reports, "latest.json"),
  ruleStats: path.join(DIRS.reports, "rule-stats.json"),
  unmatchedSample: path.join(DIRS.reports, "unmatched-sample.json"),
  matchedSample: path.join(DIRS.reports, "matched-sample.json"),
  rulesRegistry: path.join(ROOT, "rules-registry.json"),
};

main().catch((error) => {
  console.error("\nFatal orchestrator error:");
  console.error(error);
  process.exit(1);
});

async function main() {
  const options = parseArgs(process.argv.slice(2));

  await ensureProjectShape();

  console.log("Starting rule discovery loop");
  console.log(`Max iterations: ${options.maxIterations}`);
  console.log(`Dry run: ${options.dryRun ? "yes" : "no"}`);

  for (let iteration = 1; iteration <= options.maxIterations; iteration++) {
    console.log(`\n=== Iteration ${iteration} ===`);

    await evaluateCurrentRules();
    await buildRulesRegistry();

    const proposalPath = path.join(
      DIRS.proposals,
      `proposal-${String(iteration).padStart(4, "0")}.json`,
    );

    const analystResponse = await runAnalyst(iteration, proposalPath);

    const proposedRules = analystResponse.proposedRules ?? [];

    if (proposedRules.length === 0) {
      console.log("Analyst proposed no rules. Stopping.");
      break;
    }

    for (const proposal of proposedRules) {
      await processProposal(iteration, proposal, options);
    }
  }

  console.log("\nDone.");
}

function parseArgs(args: string[]): OrchestratorOptions {
  const maxIterationsArg = args.find((arg) =>
    arg.startsWith("--max-iterations="),
  );

  const maxIterations = maxIterationsArg
    ? Number(maxIterationsArg.split("=")[1])
    : 10;

  if (!Number.isFinite(maxIterations) || maxIterations <= 0) {
    throw new Error("--max-iterations must be a positive number");
  }

  return {
    maxIterations,
    dryRun: args.includes("--dry-run"),
  };
}

async function ensureProjectShape() {
  for (const dir of [
    DIRS.data,
    DIRS.prompts,
    DIRS.rules,
    DIRS.proposals,
    DIRS.reviews,
    DIRS.reports,
    DIRS.generatedRules,
  ]) {
    await mkdir(dir, { recursive: true });
  }

  await assertFileExists(FILES.events, "events JSON file");
  await assertFileExists(FILES.analystPrompt, "analyst prompt");
  await assertFileExists(FILES.reviewerPrompt, "reviewer prompt");
}

async function assertFileExists(filePath: string, label: string) {
  try {
    const s = await stat(filePath);
    if (!s.isFile()) {
      throw new Error(`${label} exists but is not a file: ${filePath}`);
    }
  } catch {
    throw new Error(`Missing ${label}: ${filePath}`);
  }
}

async function evaluateCurrentRules() {
  console.log("Evaluating current rules...");

  await runCommand("pnpm", [
    "tsx",
    "scripts/process.ts",
    "--events",
    "data/events.json",
    "--rules",
    "rules",
    "--out",
    "reports/latest.json",
  ]);
}

async function buildRulesRegistry() {
  console.log("Building rules registry...");

  const ruleFiles = await listRuleFiles(DIRS.rules);

  const registry = ruleFiles.map((file) => ({
    file: path.relative(ROOT, file),
    id: path.basename(file).replace(/\.(ts|js|mjs|cjs)$/, ""),
  }));

  await writeJson(FILES.rulesRegistry, registry);
}

async function listRuleFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      files.push(...(await listRuleFiles(fullPath)));
      continue;
    }

    if (/\.(ts|js|mjs|cjs)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }

  return files.sort();
}

async function runAnalyst(
  iteration: number,
  proposalPath: string,
): Promise<AnalystResponse> {
  console.log("Running analyst agent...");

  const systemPrompt = await readFile(FILES.analystPrompt, "utf8");

  const input = await loadContext([
    FILES.rulesRegistry,
    FILES.ruleStats,
    FILES.unmatchedSample,
    FILES.matchedSample,
    FILES.latestReport,
  ]);

  const prompt = [
    systemPrompt,
    "",
    "## Iteration",
    String(iteration),
    "",
    "## Available context files",
    input,
    "",
    "Return ONLY valid JSON.",
  ].join("\n");

  const raw = await runAgent("analyst", prompt);
  const json = parseAgentJson<AnalystResponse>(raw, "analyst");

  await writeJson(proposalPath, json);

  console.log(`Wrote analyst proposal: ${path.relative(ROOT, proposalPath)}`);

  return json;
}

async function processProposal(
  iteration: number,
  proposal: RuleProposal,
  options: OrchestratorOptions,
) {
  if (!proposal.id || typeof proposal.id !== "string") {
    console.warn("Skipping proposal without string id:", proposal);
    return;
  }

  const safeId = slugify(proposal.id);

  console.log(`\nProcessing proposal: ${safeId}`);

  const proposalPath = path.join(
    DIRS.proposals,
    `proposal-${String(iteration).padStart(4, "0")}-${safeId}.json`,
  );

  const proposalEvalPath = path.join(
    DIRS.reports,
    `proposal-${String(iteration).padStart(4, "0")}-${safeId}-evaluation.json`,
  );

  const reviewPath = path.join(
    DIRS.reviews,
    `review-${String(iteration).padStart(4, "0")}-${safeId}.json`,
  );

  await writeJson(proposalPath, proposal);

  await evaluateProposal(proposalPath, proposalEvalPath);

  const review = await runReviewer({
    iteration,
    proposalPath,
    proposalEvalPath,
    reviewPath,
  });

  if (review.decision === "reject") {
    console.log(`Reviewer rejected ${safeId}`);
    console.log(review.feedback ?? "");
    return;
  }

  if (review.decision === "revise") {
    console.log(`Reviewer requested revision for ${safeId}`);
    console.log(review.feedback ?? "");
    return;
  }

  if (review.decision !== "accept") {
    throw new Error(`Unexpected reviewer decision: ${review.decision}`);
  }

  console.log(`Reviewer accepted ${safeId}`);

  if (options.dryRun) {
    console.log("Dry run enabled; skipping implementation.");
    return;
  }

  const rulePath = path.join(DIRS.generatedRules, `${safeId}.ts`);

  await writeGeneratedFilter(proposal, rulePath);

  await validateGeneratedRule(rulePath);
}

async function evaluateProposal(proposalPath: string, outPath: string) {
  console.log("Evaluating proposal...");

  await runCommand("pnpm", [
    "tsx",
    "scripts/evaluate-proposal.ts",
    "--events",
    "data/events.json",
    "--proposal",
    path.relative(ROOT, proposalPath),
    "--out",
    path.relative(ROOT, outPath),
  ]);
}

async function runReviewer(args: {
  iteration: number;
  proposalPath: string;
  proposalEvalPath: string;
  reviewPath: string;
}): Promise<ReviewerResponse> {
  console.log("Running reviewer agent...");

  const systemPrompt = await readFile(FILES.reviewerPrompt, "utf8");

  const input = await loadContext([
    FILES.rulesRegistry,
    args.proposalPath,
    args.proposalEvalPath,
    FILES.latestReport,
  ]);

  const prompt = [
    systemPrompt,
    "",
    "## Iteration",
    String(args.iteration),
    "",
    "## Context",
    input,
    "",
    "Return ONLY valid JSON.",
  ].join("\n");

  const raw = await runAgent("reviewer", prompt);
  const json = parseAgentJson<ReviewerResponse>(raw, "reviewer");

  if (!["accept", "reject", "revise"].includes(json.decision)) {
    throw new Error(`Reviewer returned invalid decision: ${json.decision}`);
  }

  await writeJson(args.reviewPath, json);

  console.log(`Wrote review: ${path.relative(ROOT, args.reviewPath)}`);

  return json;
}

async function writeGeneratedFilter(
  proposal: RuleProposal,
  rulePath: string,
) {
  const source = [
    'import type { EventFilter } from "../../types";',
    "",
    "const filter: EventFilter = {",
    `  score: ${proposal.score},`,
    `  decision: ${proposal.decision},`,
    "};",
    "",
    "export default filter;",
    "",
  ].join("\n");

  await writeFile(rulePath, source, "utf8");
  console.log(`Wrote generated filter: ${path.relative(ROOT, rulePath)}`);
}

async function validateGeneratedRule(rulePath: string) {
  console.log("Validating generated rule...");

  await runCommand("pnpm", ["exec", "tsc", "--noEmit"]);

  await runCommand("pnpm", [
    "tsx",
    "scripts/process.ts",
    "--events",
    "data/events.json",
    "--rules",
    "rules",
    "--out",
    "reports/latest.json",
  ]);

  console.log(`Rule validated: ${path.relative(ROOT, rulePath)}`);
}

async function runAgent(role: Role, prompt: string): Promise<string> {
  const envName = {
    analyst: "AGENT_CMD_ANALYST",
    reviewer: "AGENT_CMD_REVIEWER",
  }[role];

  const fallback = process.env.AGENT_CMD ?? "codex exec -";

  const command = process.env[envName] ?? fallback;

  return await runCommandShell(command, prompt);
}

async function runCommand(
  command: string,
  args: string[],
  stdin?: string,
): Promise<string> {
  return await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: ROOT,
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      const text = String(chunk);
      stdout += text;
      process.stdout.write(text);
    });

    child.stderr.on("data", (chunk) => {
      const text = String(chunk);
      stderr += text;
      process.stderr.write(text);
    });

    child.on("error", reject);

    child.on("close", (code) => {
      if (code === 0) {
        resolve(stdout);
      } else {
        reject(
          new Error(
            `Command failed with code ${code}: ${command} ${args.join(" ")}\n${stderr}`,
          ),
        );
      }
    });

    if (stdin) {
      child.stdin.write(stdin);
    }

    child.stdin.end();
  });
}

async function runCommandShell(command: string, stdin: string): Promise<string> {
  return await new Promise((resolve, reject) => {
    const child = spawn(command, {
      cwd: ROOT,
      shell: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });

    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
      process.stderr.write(String(chunk));
    });

    child.on("error", reject);

    child.on("close", (code) => {
      if (code === 0) {
        resolve(stdout);
      } else {
        reject(
          new Error(`Agent command failed with code ${code}: ${command}\n${stderr}`),
        );
      }
    });

    child.stdin.write(stdin);
    child.stdin.end();
  });
}

async function loadContext(filePaths: string[]): Promise<string> {
  const chunks: string[] = [];

  for (const filePath of filePaths) {
    try {
      const content = await readFile(filePath, "utf8");

      chunks.push(
        [
          `### ${path.relative(ROOT, filePath)}`,
          "",
          "```",
          content.slice(0, 80_000),
          "```",
        ].join("\n"),
      );
    } catch {
      chunks.push(
        [
          `### ${path.relative(ROOT, filePath)}`,
          "",
          "_File not found or not readable._",
        ].join("\n"),
      );
    }
  }

  return chunks.join("\n\n");
}

function parseAgentJson<T>(raw: string, role: Role): T {
  const cleaned = stripCodeFence(raw).trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const maybeJson = extractFirstJsonObject(cleaned);

    if (maybeJson) {
      return JSON.parse(maybeJson) as T;
    }

    throw new Error(`Could not parse ${role} response as JSON:\n${raw}`);
  }
}

function extractFirstJsonObject(text: string): string | null {
  const start = text.indexOf("{");

  if (start === -1) {
    return null;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const char = text[i];

    if (escaped) {
      escaped = false;
      continue;
    }

    if (char === "\\") {
      escaped = true;
      continue;
    }

    if (char === '"') {
      inString = !inString;
      continue;
    }

    if (inString) {
      continue;
    }

    if (char === "{") {
      depth++;
    }

    if (char === "}") {
      depth--;

      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }

  return null;
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim();

  const fenced = trimmed.match(/^```(?:json|ts|typescript)?\s*([\s\S]*?)\s*```$/i);

  return fenced ? fenced[1]! : trimmed;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

async function writeJson(filePath: string, value: unknown) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(value, null, 2) + "\n", "utf8");
}
