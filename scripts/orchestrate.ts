import { spawn } from "node:child_process";
import type { Dirent } from "node:fs";
import { mkdir, readFile, writeFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { encode } from "@toon-format/toon";
import { MAX_FILTER_DESCRIPTION_LENGTH } from "../types";
import type {
  AnalystResponse,
  EventFilter,
  ReviewerResponse,
  RuleProposal,
} from "../types";

type Role = "analyst" | "reviewer";
type ReasoningEffort = "minimal" | "low" | "medium" | "high" | "xhigh";

interface AgentConfig {
  model: string;
  reasoningEffort: ReasoningEffort;
}

interface OrchestrationConfig {
  agents: Record<Role, AgentConfig>;
}

interface OrchestratorOptions {
  maxIterations: number;
  dryRun: boolean;
  noOffers: boolean;
}

interface ProposalEvaluationSummary {
  valid?: boolean;
  totalEvents?: number;
  importedCount?: number;
  rejectedCount?: number;
  unmatchedCount?: number;
  warnings?: string[];
}

interface ProposalOutcome {
  iteration: number;
  revision: number;
  proposal: RuleProposal;
  evaluation?: ProposalEvaluationSummary;
  review: ReviewerResponse;
}

interface RuleRegistryEntry {
  file: string;
  id: string;
  description: string;
  score: number;
}

const MAX_REVISIONS = 2;
const MAX_HISTORY_ENTRIES = 30;
const MAX_CONTEXT_FILE_CHARS = 50_000;
const MAX_AGENT_PROMPT_CHARS = 700_000;
const REASONING_EFFORTS = new Set<ReasoningEffort>([
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
]);

const ROOT = process.cwd();
let orchestrationConfig: OrchestrationConfig;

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
  orchestrationConfig: path.join(ROOT, "orchestration.config.json"),
};

main().catch((error) => {
  console.error("\nFatal orchestrator error:");
  console.error(error);
  process.exit(1);
});

async function main() {
  const options = parseArgs(process.argv.slice(2));

  await ensureProjectShape();
  orchestrationConfig = await loadOrchestrationConfig();

  console.log("Starting rule discovery loop");
  console.log(`Max iterations: ${options.maxIterations}`);
  console.log(`Dry run: ${options.dryRun ? "yes" : "no"}`);
  console.log(`LLM offer context: ${options.noOffers ? "omitted" : "included"}`);
  for (const role of ["analyst", "reviewer"] as const) {
    const config = orchestrationConfig.agents[role];
    console.log(
      `${role} agent: ${config.model} (${config.reasoningEffort} reasoning)`,
    );
  }

  const outcomes = await loadPriorOutcomes();
  console.log(`Loaded prior proposal outcomes: ${outcomes.length}`);

  for (let iteration = 1; iteration <= options.maxIterations; iteration++) {
    console.log(`\n=== Iteration ${iteration} ===`);

    await evaluateCurrentRules(options.noOffers);
    await buildRulesRegistry();

    const proposalPath = path.join(
      DIRS.proposals,
      `proposal-${String(iteration).padStart(4, "0")}.json`,
    );

    const analystResponse = await runAnalyst(
      iteration,
      proposalPath,
      outcomes,
      options.noOffers,
    );

    const proposedRules = removeDuplicateProposals(
      analystResponse.proposedRules ?? [],
      outcomes,
    );

    if (proposedRules.length === 0) {
      console.log("Analyst proposed no rules. Stopping.");
      break;
    }

    for (const proposal of proposedRules) {
      outcomes.push(
        ...(await processProposal(iteration, proposal, options)),
      );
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
    noOffers: args.includes("--no-offers"),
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
  await assertFileExists(
    FILES.orchestrationConfig,
    "orchestration configuration",
  );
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

async function loadOrchestrationConfig(): Promise<OrchestrationConfig> {
  const parsed = await readJson<unknown>(FILES.orchestrationConfig);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("orchestration.config.json must contain an object.");
  }

  const agents = (parsed as { agents?: unknown }).agents;
  if (!agents || typeof agents !== "object") {
    throw new Error(
      "orchestration.config.json must contain an agents object.",
    );
  }

  return {
    agents: {
      analyst: parseAgentConfig(
        (agents as Record<string, unknown>).analyst,
        "analyst",
      ),
      reviewer: parseAgentConfig(
        (agents as Record<string, unknown>).reviewer,
        "reviewer",
      ),
    },
  };
}

function parseAgentConfig(value: unknown, role: Role): AgentConfig {
  if (!value || typeof value !== "object") {
    throw new Error(`Missing ${role} configuration.`);
  }

  const config = value as Partial<Record<keyof AgentConfig, unknown>>;
  if (typeof config.model !== "string" || !config.model.trim()) {
    throw new Error(`${role}.model must be a non-empty string.`);
  }
  if (
    typeof config.reasoningEffort !== "string" ||
    !REASONING_EFFORTS.has(config.reasoningEffort as ReasoningEffort)
  ) {
    throw new Error(
      `${role}.reasoningEffort must be one of: ${[...REASONING_EFFORTS].join(", ")}.`,
    );
  }

  return {
    model: config.model.trim(),
    reasoningEffort: config.reasoningEffort as ReasoningEffort,
  };
}

async function evaluateCurrentRules(noOffers: boolean) {
  console.log("Evaluating current rules...");

  const args = [
    "tsx",
    "scripts/process.ts",
    "--events",
    "data/events.json",
    "--rules",
    "rules",
    "--out",
    "reports/latest.json",
  ];
  if (noOffers) args.push("--no-offers");
  await runCommand("pnpm", args);
}

async function buildRulesRegistry() {
  console.log("Building rules registry...");

  const ruleFiles = await listRuleFiles(DIRS.rules);
  const registry: RuleRegistryEntry[] = [];

  for (const file of ruleFiles) {
    const module = await import(pathToFileURL(file).href);
    const exported: unknown = module.default;
    const filters = Array.isArray(exported) ? exported : [exported];

    for (const [index, value] of filters.entries()) {
      if (!isEventFilter(value)) {
        throw new Error(
          `Rule module must default-export described EventFilter objects: ${file}`,
        );
      }

      const callbackName = value.decision.name;
      registry.push({
        file: path.relative(ROOT, file),
        id:
          callbackName && callbackName !== "decision"
            ? callbackName
            : `${path.basename(file).replace(/\.[^.]+$/, "")}-${index + 1}`,
        description: value.description,
        score: value.score,
      });
    }
  }

  registry.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  await writeJson(FILES.rulesRegistry, registry);
}

function isEventFilter(value: unknown): value is EventFilter {
  if (!value || typeof value !== "object") return false;
  const filter = value as Partial<EventFilter>;
  return (
    typeof filter.description === "string" &&
    filter.description.trim().length > 0 &&
    filter.description.length <= MAX_FILTER_DESCRIPTION_LENGTH &&
    Number.isInteger(filter.score) &&
    typeof filter.decision === "function"
  );
}

async function formatActiveFilterSummary(): Promise<string> {
  const registry = await readJson<RuleRegistryEntry[]>(FILES.rulesRegistry);
  return encode(
    registry.map(({ id, description, score }) => ({
      score,
      id,
      description,
    })),
  );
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
  outcomes: ProposalOutcome[],
  noOffers: boolean,
): Promise<AnalystResponse> {
  console.log("Running analyst agent...");

  const systemPrompt = await readFile(FILES.analystPrompt, "utf8");
  const activeFilters = await formatActiveFilterSummary();
  const input = await loadContext([
    FILES.ruleStats,
    FILES.unmatchedSample,
    FILES.matchedSample,
  ]);
  const history = formatOutcomeHistory(outcomes);

  const prompt = [
    systemPrompt,
    "",
    "## Iteration",
    String(iteration),
    "",
    "## Offer context policy",
    noOffers
      ? "Offers are intentionally omitted. Do not propose filters that depend on offers."
      : "Offers are included and may be used as evidence.",
    "",
    "## Active filters (highest precedence first)",
    activeFilters,
    "",
    "## Available context files",
    input,
    "",
    "## Previous proposal and review outcomes",
    history,
    "",
    "Return ONLY valid JSON.",
  ].join("\n");

  const raw = await runAgent("analyst", prompt);
  const json = parseAgentJson<AnalystResponse>(raw, "analyst");

  await writeJson(proposalPath, json);

  console.log(`Wrote analyst proposal: ${path.relative(ROOT, proposalPath)}`);

  return json;
}

async function runRevision(args: {
  iteration: number;
  proposalPath: string;
  proposalEvalPath: string;
  reviewPath: string;
  noOffers: boolean;
}): Promise<RuleProposal> {
  console.log("Running analyst revision...");

  const systemPrompt = await readFile(FILES.analystPrompt, "utf8");
  const activeFilters = await formatActiveFilterSummary();
  const input = await loadContext([
    args.proposalPath,
    args.proposalEvalPath,
    args.reviewPath,
  ]);

  const prompt = [
    systemPrompt,
    "",
    "## Revision task",
    `Revise the single proposal from iteration ${args.iteration}.`,
    "Address the reviewer feedback directly.",
    "Do not return the unchanged score and decision callback.",
    "Return exactly one proposal inside proposedRules.",
    args.noOffers
      ? "Offers are intentionally omitted. The revision must not depend on offers."
      : "Offer evidence may be used.",
    "",
    "## Active filters (highest precedence first)",
    activeFilters,
    "",
    "## Context",
    input,
    "",
    "Return ONLY valid JSON.",
  ].join("\n");

  const raw = await runAgent("analyst", prompt);
  const json = parseAgentJson<AnalystResponse>(raw, "analyst");
  const proposals = json.proposedRules ?? [];

  if (proposals.length !== 1) {
    throw new Error(
      `Revision agent must return exactly one proposal, got ${proposals.length}`,
    );
  }

  return proposals[0]!;
}

function removeDuplicateProposals(
  proposals: RuleProposal[],
  outcomes: ProposalOutcome[],
): RuleProposal[] {
  const seen = new Set(outcomes.map((outcome) =>
    proposalFingerprint(outcome.proposal),
  ));
  const unique: RuleProposal[] = [];

  for (const proposal of proposals) {
    const fingerprint = proposalFingerprint(proposal);
    if (seen.has(fingerprint)) {
      console.log(`Skipping previously reviewed proposal: ${proposal.id}`);
      continue;
    }
    seen.add(fingerprint);
    unique.push(proposal);
  }

  return unique;
}

function proposalFingerprint(proposal: RuleProposal): string {
  return JSON.stringify([
    proposal.id,
    proposal.score,
    proposal.decision?.replace(/\s+/g, " ").trim(),
  ]);
}

function formatOutcomeHistory(outcomes: ProposalOutcome[]): string {
  const history = outcomes.slice(-MAX_HISTORY_ENTRIES).map((outcome) => ({
    iteration: outcome.iteration,
    revision: outcome.revision,
    proposal: {
      id: outcome.proposal.id,
      title: outcome.proposal.title,
      description: outcome.proposal.description,
      score: outcome.proposal.score,
      decision: outcome.proposal.decision,
    },
    evaluation: outcome.evaluation,
    review: outcome.review,
  }));

  return history.length > 0
    ? encode(JSON.parse(JSON.stringify(history)))
    : "_No previous proposal outcomes._";
}

async function loadPriorOutcomes(): Promise<ProposalOutcome[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(DIRS.reviews, { withFileTypes: true });
  } catch {
    return [];
  }

  const candidates: Array<{ outcome: ProposalOutcome; modified: number }> = [];

  for (const entry of entries) {
    if (!entry.isFile() || !/^review-\d{4}-.+\.json$/.test(entry.name)) {
      continue;
    }

    const artifact = entry.name
      .replace(/^review-/, "")
      .replace(/\.json$/, "");
    const proposalPath = path.join(
      DIRS.proposals,
      `proposal-${artifact}.json`,
    );
    const evaluationPath = path.join(
      DIRS.reports,
      `proposal-${artifact}-evaluation.json`,
    );
    const reviewPath = path.join(DIRS.reviews, entry.name);

    try {
      const proposal = await readJson<RuleProposal>(proposalPath);
      const review = await readJson<ReviewerResponse>(reviewPath);
      const evaluation = summarizeEvaluation(
        await readJson<unknown>(evaluationPath),
      );
      const revisionMatch = artifact.match(/-revision-(\d+)$/);
      const reviewStat = await stat(reviewPath);

      candidates.push({
        modified: reviewStat.mtimeMs,
        outcome: {
          iteration: Number(artifact.slice(0, 4)),
          revision: revisionMatch ? Number(revisionMatch[1]) : 0,
          proposal,
          evaluation,
          review,
        },
      });
    } catch {
      // Ignore incomplete artifacts from interrupted or legacy runs.
    }
  }

  return candidates
    .sort((a, b) => a.modified - b.modified)
    .slice(-MAX_HISTORY_ENTRIES)
    .map(({ outcome }) => outcome);
}

async function processProposal(
  iteration: number,
  proposal: RuleProposal,
  options: OrchestratorOptions,
): Promise<ProposalOutcome[]> {
  if (!proposal.id || typeof proposal.id !== "string") {
    console.warn("Skipping proposal without string id:", proposal);
    return [];
  }

  const outcomes: ProposalOutcome[] = [];
  const safeId = slugify(proposal.id);
  let candidate = proposal;

  for (let revision = 0; revision <= MAX_REVISIONS; revision++) {
    const artifactId =
      revision === 0 ? safeId : `${safeId}-revision-${revision}`;
    console.log(`\nProcessing proposal: ${artifactId}`);

    const proposalPath = path.join(
      DIRS.proposals,
      `proposal-${String(iteration).padStart(4, "0")}-${artifactId}.json`,
    );
    const proposalEvalPath = path.join(
      DIRS.reports,
      `proposal-${String(iteration).padStart(4, "0")}-${artifactId}-evaluation.json`,
    );
    const reviewPath = path.join(
      DIRS.reviews,
      `review-${String(iteration).padStart(4, "0")}-${artifactId}.json`,
    );

    await writeJson(proposalPath, candidate);
    await evaluateProposal(
      proposalPath,
      proposalEvalPath,
      options.noOffers,
    );

    const review = await runReviewer({
      iteration,
      proposalPath,
      proposalEvalPath,
      reviewPath,
      noOffers: options.noOffers,
    });
    const evaluation = summarizeEvaluation(
      await readJson<unknown>(proposalEvalPath),
    );
    outcomes.push({
      iteration,
      revision,
      proposal: candidate,
      evaluation,
      review,
    });

    if (review.decision === "reject") {
      console.log(`Reviewer rejected ${artifactId}`);
      console.log(review.feedback ?? "");
      return outcomes;
    }

    if (review.decision === "revise") {
      console.log(`Reviewer requested revision for ${artifactId}`);
      console.log(review.feedback ?? "");

      if (revision === MAX_REVISIONS) {
        console.log(`Revision limit reached for ${safeId}`);
        return outcomes;
      }

      const revised = await runRevision({
        iteration,
        proposalPath,
        proposalEvalPath,
        reviewPath,
        noOffers: options.noOffers,
      });
      if (proposalFingerprint(revised) === proposalFingerprint(candidate)) {
        console.log(`Revision did not change ${safeId}; stopping.`);
        return outcomes;
      }
      candidate = revised;
      continue;
    }

    if (review.decision !== "accept") {
      throw new Error(`Unexpected reviewer decision: ${review.decision}`);
    }

    console.log(`Reviewer accepted ${artifactId}`);
    if (options.dryRun) {
      console.log("Dry run enabled; skipping implementation.");
      return outcomes;
    }

    const rulePath = path.join(DIRS.generatedRules, `${safeId}.ts`);
    await writeGeneratedFilter(candidate, rulePath);
    await validateGeneratedRule(rulePath, options.noOffers);
    await buildRulesRegistry();
    return outcomes;
  }

  return outcomes;
}

async function evaluateProposal(
  proposalPath: string,
  outPath: string,
  noOffers: boolean,
) {
  console.log("Evaluating proposal...");

  const args = [
    "tsx",
    "scripts/evaluate-proposal.ts",
    "--events",
    "data/events.json",
    "--proposal",
    path.relative(ROOT, proposalPath),
    "--out",
    path.relative(ROOT, outPath),
  ];
  if (noOffers) args.push("--no-offers");
  await runCommand("pnpm", args);
}

async function runReviewer(args: {
  iteration: number;
  proposalPath: string;
  proposalEvalPath: string;
  reviewPath: string;
  noOffers: boolean;
}): Promise<ReviewerResponse> {
  console.log("Running reviewer agent...");

  const systemPrompt = await readFile(FILES.reviewerPrompt, "utf8");
  const activeFilters = await formatActiveFilterSummary();

  const input = await loadContext([
    args.proposalPath,
    args.proposalEvalPath,
    FILES.ruleStats,
  ]);

  const prompt = [
    systemPrompt,
    "",
    "## Iteration",
    String(args.iteration),
    "",
    "## Offer context policy",
    args.noOffers
      ? "Offers are intentionally omitted. Do not request offer-dependent changes."
      : "Offers are included and may be reviewed.",
    "",
    "## Active filters (highest precedence first)",
    activeFilters,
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
    `  description: ${JSON.stringify(proposal.description)},`,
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

async function validateGeneratedRule(
  rulePath: string,
  noOffers: boolean,
) {
  console.log("Validating generated rule...");

  await runCommand("pnpm", ["exec", "tsc", "--noEmit"]);

  const args = [
    "tsx",
    "scripts/process.ts",
    "--events",
    "data/events.json",
    "--rules",
    "rules",
    "--out",
    "reports/latest.json",
  ];
  if (noOffers) args.push("--no-offers");
  await runCommand("pnpm", args);

  console.log(`Rule validated: ${path.relative(ROOT, rulePath)}`);
}

async function runAgent(role: Role, prompt: string): Promise<string> {
  console.log(`${role} prompt size: ${prompt.length} characters`);
  if (prompt.length > MAX_AGENT_PROMPT_CHARS) {
    throw new Error(
      `${role} prompt is ${prompt.length} characters; maximum configured size is ${MAX_AGENT_PROMPT_CHARS}`,
    );
  }

  const envName = {
    analyst: "AGENT_CMD_ANALYST",
    reviewer: "AGENT_CMD_REVIEWER",
  }[role];

  const commandOverride = process.env[envName] ?? process.env.AGENT_CMD;
  if (commandOverride) {
    console.log(`${role} agent command overridden by environment`);
    return await runCommandShell(commandOverride, prompt);
  }

  const config = orchestrationConfig.agents[role];
  return await runCommand(
    "codex",
    [
      "exec",
      "--model",
      config.model,
      "--config",
      `model_reasoning_effort="${config.reasoningEffort}"`,
      "-",
    ],
    prompt,
    false,
  );
}

async function runCommand(
  command: string,
  args: string[],
  stdin?: string,
  streamStdout = true,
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
      if (streamStdout) process.stdout.write(text);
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
      const rawContent = await readFile(filePath, "utf8");
      const isJson = path.extname(filePath).toLowerCase() === ".json";
      let content = rawContent;
      let language = "";

      if (isJson) {
        content = encode(JSON.parse(rawContent));
        language = "toon";
      } else if (/\.(ts|js|mjs|cjs)$/.test(filePath)) {
        language = "typescript";
      }

      chunks.push(
        [
          `### ${path.relative(ROOT, filePath)}`,
          "",
          `\`\`\`${language}`,
          content.slice(0, MAX_CONTEXT_FILE_CHARS),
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

async function readJson<T>(filePath: string): Promise<T> {
  return JSON.parse(await readFile(filePath, "utf8")) as T;
}

function summarizeEvaluation(value: unknown): ProposalEvaluationSummary {
  if (!value || typeof value !== "object") {
    return {};
  }

  const evaluation = value as Record<string, unknown>;
  return {
    valid:
      typeof evaluation.valid === "boolean" ? evaluation.valid : undefined,
    totalEvents:
      typeof evaluation.totalEvents === "number"
        ? evaluation.totalEvents
        : undefined,
    importedCount:
      typeof evaluation.importedCount === "number"
        ? evaluation.importedCount
        : undefined,
    rejectedCount:
      typeof evaluation.rejectedCount === "number"
        ? evaluation.rejectedCount
        : undefined,
    unmatchedCount:
      typeof evaluation.unmatchedCount === "number"
        ? evaluation.unmatchedCount
        : undefined,
    warnings: Array.isArray(evaluation.warnings)
      ? evaluation.warnings.map(String).slice(0, 20)
      : undefined,
  };
}
