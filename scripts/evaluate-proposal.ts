import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { MAX_FILTER_DESCRIPTION_LENGTH } from "../types";
import type {
  EventBundle,
  EventDecision,
  FilterDecision,
  Offer,
  RuleProposal,
} from "../types";

interface ProposalEvaluation {
  proposalId: string;
  description?: string;
  title?: string;
  reason?: string;
  confidence?: number;
  score?: number;
  decision?: string;
  valid: boolean;
  warnings: string[];
  totalEvents: number;
  importedCount: number;
  rejectedCount: number;
  unmatchedCount: number;
  importedMatches: EventMatchSummary[];
  rejectedMatches: EventMatchSummary[];
  importedSample: EventBundle[];
  rejectedSample: EventBundle[];
  unmatchedSample: EventBundle[];
}

interface EventMatchSummary {
  eventId: string;
  eventName: string;
  platform: string;
  eventDate: string;
}

interface Args {
  eventsPath: string;
  proposalPath: string;
  outPath: string;
  sampleSize: number;
  noOffers: boolean;
}

const ROOT = process.cwd();

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const events = await loadEvents(args.eventsPath);
  const proposal = await loadProposal(args.proposalPath);
  const evaluation = evaluateProposal(proposal, events, args.sampleSize);
  const reportEvaluation = args.noOffers
    ? omitOffersFromEvaluation(evaluation)
    : evaluation;

  await mkdir(path.dirname(args.outPath), { recursive: true });
  await writeJson(args.outPath, reportEvaluation);

  console.log("\nProposal evaluation complete");
  console.log(`Proposal: ${evaluation.proposalId}`);
  console.log(`Valid:    ${evaluation.valid ? "yes" : "no"}`);
  console.log(`Total:    ${evaluation.totalEvents}`);
  console.log(`Imported: ${evaluation.importedCount}`);
  console.log(`Rejected: ${evaluation.rejectedCount}`);
  console.log(`No match: ${evaluation.unmatchedCount}`);
  if (evaluation.warnings.length > 0) {
    console.log("\nWarnings:");
    for (const warning of evaluation.warnings) console.log(`- ${warning}`);
  }
  console.log(`\nWrote ${path.relative(ROOT, args.outPath)}`);
}

function parseArgs(argv: string[]): Args {
  const get = (name: string, fallback?: string): string => {
    const prefix = `--${name}=`;
    const inline = argv.find((arg) => arg.startsWith(prefix));
    if (inline) return inline.slice(prefix.length);
    const index = argv.indexOf(`--${name}`);
    if (index >= 0 && argv[index + 1]) return argv[index + 1]!;
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing required argument --${name}`);
  };

  const sampleSize = Number(get("sample-size", "50"));
  if (!Number.isFinite(sampleSize) || sampleSize <= 0) {
    throw new Error("--sample-size must be a positive number");
  }

  return {
    eventsPath: path.resolve(ROOT, get("events", "data/events.json")),
    proposalPath: path.resolve(ROOT, get("proposal")),
    outPath: path.resolve(ROOT, get("out")),
    sampleSize,
    noOffers: argv.includes("--no-offers"),
  };
}

async function loadEvents(eventsPath: string): Promise<EventBundle[]> {
  const parsed: unknown = JSON.parse(await readFile(eventsPath, "utf8"));
  if (!Array.isArray(parsed)) {
    throw new Error(`Expected events JSON to be an array: ${eventsPath}`);
  }
  return parsed.map(normalizeEvent);
}

async function loadProposal(proposalPath: string): Promise<RuleProposal> {
  return JSON.parse(await readFile(proposalPath, "utf8")) as RuleProposal;
}

function normalizeEvent(raw: any): EventBundle {
  return {
    eventName: String(raw.eventName ?? ""),
    eventUrl: String(raw.eventUrl ?? ""),
    eventImageUrl: raw.eventImageUrl ? String(raw.eventImageUrl) : "",
    eventDate: String(raw.eventDate ?? ""),
    platform: String(raw.platform ?? ""),
    descriptions: Array.isArray(raw.descriptions)
      ? raw.descriptions.map(String)
      : [],
    eventId: String(raw.eventId ?? ""),
    offers: Array.isArray(raw.offers) ? raw.offers.map(normalizeOffer) : [],
  };
}

function normalizeOffer(raw: any): Offer {
  return {
    name: raw.name == null ? "" : String(raw.name),
    description: raw.description == null ? "" : String(raw.description),
    price:
      raw.price == null || raw.price === ""
        ? null
        : Number.isFinite(Number(raw.price))
          ? Number(raw.price)
          : null,
  };
}

function evaluateProposal(
  proposal: RuleProposal,
  events: EventBundle[],
  sampleSize: number,
): ProposalEvaluation {
  const warnings = validateProposal(proposal);
  let callback: EventDecision | null = null;

  if (warnings.length === 0) {
    try {
      callback = compileDecision(proposal.decision);
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error));
    }
  }

  const importedEvents: EventBundle[] = [];
  const rejectedEvents: EventBundle[] = [];
  const unmatchedEvents: EventBundle[] = [];

  if (callback) {
    for (const event of events) {
      let decision: FilterDecision | null;
      try {
        decision = callback(event);
      } catch (error) {
        warnings.push(
          `Filter crashed on event ${event.eventId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        break;
      }

      if (decision === "import") importedEvents.push(event);
      else if (decision === "reject") rejectedEvents.push(event);
      else if (decision === null) unmatchedEvents.push(event);
      else {
        warnings.push(
          `Filter returned ${JSON.stringify(decision)} for event ${event.eventId}`,
        );
        break;
      }
    }
  }

  return {
    proposalId:
      typeof proposal.id === "string" && proposal.id
        ? proposal.id
        : "unknown-proposal",
    title: proposal.title,
    description: proposal.description,
    reason: proposal.reason,
    confidence: proposal.confidence,
    score: proposal.score,
    decision: proposal.decision,
    valid: warnings.length === 0,
    warnings,
    totalEvents: events.length,
    importedCount: importedEvents.length,
    rejectedCount: rejectedEvents.length,
    unmatchedCount: unmatchedEvents.length,
    importedMatches: importedEvents.map(toMatchSummary),
    rejectedMatches: rejectedEvents.map(toMatchSummary),
    importedSample: sample(importedEvents, sampleSize),
    rejectedSample: sample(rejectedEvents, sampleSize),
    unmatchedSample: sample(unmatchedEvents, sampleSize),
  };
}

function toMatchSummary(event: EventBundle): EventMatchSummary {
  return {
    eventId: event.eventId,
    eventName: event.eventName,
    platform: event.platform,
    eventDate: event.eventDate,
  };
}

function validateProposal(proposal: Partial<RuleProposal>): string[] {
  const warnings: string[] = [];
  if (typeof proposal.id !== "string" || !proposal.id.trim()) {
    warnings.push("Proposal is missing a non-empty string id.");
  }
  if (
    typeof proposal.description !== "string" ||
    !proposal.description.trim()
  ) {
    warnings.push("Proposal is missing a concise description.");
  } else if (proposal.description.length > MAX_FILTER_DESCRIPTION_LENGTH) {
    warnings.push(
      `Proposal description exceeds ${MAX_FILTER_DESCRIPTION_LENGTH} characters.`,
    );
  }
  if (!Number.isInteger(proposal.score)) {
    warnings.push("Proposal score must be an integer.");
  }
  if (typeof proposal.decision !== "string" || !proposal.decision.trim()) {
    warnings.push("Proposal is missing a callback expression in decision.");
  }
  return warnings;
}

function compileDecision(source: string): EventDecision {
  const value: unknown = Function(`"use strict"; return (${source});`)();
  if (typeof value !== "function") {
    throw new Error("Proposal decision must evaluate to a callback.");
  }
  return value as EventDecision;
}

function sample<T>(items: T[], count: number): T[] {
  if (items.length <= count) return items;
  const result: T[] = [];
  const step = items.length / count;
  for (let i = 0; i < count; i++) {
    result.push(items[Math.floor(i * step)]!);
  }
  return result;
}

function omitOffersFromEvaluation(evaluation: ProposalEvaluation) {
  return {
    ...evaluation,
    importedSample: evaluation.importedSample.map(omitOffers),
    rejectedSample: evaluation.rejectedSample.map(omitOffers),
    unmatchedSample: evaluation.unmatchedSample.map(omitOffers),
  };
}

function omitOffers<T extends EventBundle>(event: T): Omit<T, "offers"> {
  const { offers: _offers, ...eventWithoutOffers } = event;
  return eventWithoutOffers;
}

async function writeJson(filePath: string, value: unknown) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(value, null, 2) + "\n", "utf8");
}
