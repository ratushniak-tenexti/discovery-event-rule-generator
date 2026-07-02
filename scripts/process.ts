import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type {
  EventBundle,
  EventFilter,
  FilterDecision,
  Offer,
} from "../types";

interface LoadedFilter {
  id: string;
  filter: EventFilter;
}

interface FilterMatch {
  filterId: string;
  score: number;
  decision: FilterDecision;
}

interface FilterStat {
  filterId: string;
  score: number;
  imports: number;
  rejects: number;
  examples: Array<{
    eventId: string;
    eventName: string;
    eventUrl: string;
    decision: FilterDecision;
  }>;
}

interface EvaluatedEvent extends EventBundle {
  results: FilterMatch[];
}

interface EvaluationOutput {
  totalEvents: number;
  imported: number;
  rejected: number;
  filterStats: FilterStat[];
  rejectedEvents: EvaluatedEvent[];
  importedSample: EvaluatedEvent[];
  rejectedSample: EvaluatedEvent[];
  unmatchedSample: EventBundle[];
}

interface Args {
  eventsPath: string;
  rulesDir: string;
  outPath: string;
  samplesDir: string;
  sampleSize: number;
}

const ROOT = process.cwd();

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const events = await loadEvents(args.eventsPath);
  const filters = await loadFilters(args.rulesDir);

  console.log(`Loaded ${events.length} events`);
  console.log(`Loaded ${filters.length} scored filters`);

  const output = evaluate(events, filters, args.sampleSize);

  await mkdir(path.dirname(args.outPath), { recursive: true });
  await mkdir(args.samplesDir, { recursive: true });
  await writeJson(args.outPath, output);
  await writeJson(
    path.join(args.samplesDir, "rule-stats.json"),
    output.filterStats,
  );
  await writeJson(path.join(args.samplesDir, "matched-sample.json"), {
    importedSample: output.importedSample,
    rejectedSample: output.rejectedSample,
  });
  await writeJson(
    path.join(args.samplesDir, "unmatched-sample.json"),
    output.unmatchedSample,
  );
  await writeJson(
    path.join(args.samplesDir, "rejected-events.json"),
    output.rejectedEvents,
  );

  console.log("\nProcessing complete");
  console.log(`Total:    ${output.totalEvents}`);
  console.log(`Imported: ${output.imported}`);
  console.log(`Rejected: ${output.rejected}`);
  console.log(`\nWrote ${path.relative(ROOT, args.outPath)}`);
}

function parseArgs(argv: string[]): Args {
  const positional = argv.filter((arg) => arg !== "--" && !arg.startsWith("--"));
  const usesNamedPaths = argv.some(
    (arg) =>
      arg === "--events" ||
      arg.startsWith("--events=") ||
      arg === "--out" ||
      arg.startsWith("--out="),
  );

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

  const eventsFallback = usesNamedPaths
    ? "data/events.json"
    : (positional[0] ?? "data/events.json");
  const outFallback = usesNamedPaths
    ? "reports/latest.json"
    : (positional[1] ?? "reports/latest.json");
  const outPath = path.resolve(ROOT, get("out", outFallback));

  return {
    eventsPath: path.resolve(ROOT, get("events", eventsFallback)),
    rulesDir: path.resolve(ROOT, get("rules", "rules")),
    outPath,
    samplesDir: path.dirname(outPath),
    sampleSize,
  };
}

async function loadEvents(eventsPath: string): Promise<EventBundle[]> {
  const parsed: unknown = JSON.parse(await readFile(eventsPath, "utf8"));
  if (!Array.isArray(parsed)) {
    throw new Error(`Expected events JSON to be an array: ${eventsPath}`);
  }
  return parsed.map(normalizeEvent);
}

function normalizeEvent(raw: any): EventBundle {
  return {
    eventName: String(raw.eventName ?? ""),
    eventUrl: String(raw.eventUrl ?? ""),
    eventImageUrl: raw.eventImageUrl ? String(raw.eventImageUrl) : "",
    eventDate: String(raw.eventDate ?? ""),
    platform: String(raw.platform ?? ""),
    family: String(raw.family ?? ""),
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

async function loadFilters(rulesDir: string): Promise<LoadedFilter[]> {
  const files = await listTypeScriptFiles(rulesDir);
  const filters: LoadedFilter[] = [];

  for (const file of files) {
    const module = await import(pathToFileURL(file).href);
    const exported: unknown = module.default;
    const moduleFilters = Array.isArray(exported) ? exported : [exported];

    for (const [index, value] of moduleFilters.entries()) {
      if (!isEventFilter(value)) {
        throw new Error(
          `Filter module must default-export an EventFilter or EventFilter list: ${file}`,
        );
      }

      const callbackName = value.decision.name;
      filters.push({
        id:
          callbackName && callbackName !== "decision"
            ? callbackName
            : `${path.basename(file).replace(/\.[^.]+$/, "")}-${index + 1}`,
        filter: value,
      });
    }
  }

  return filters.sort(
    (a, b) => b.filter.score - a.filter.score || a.id.localeCompare(b.id),
  );
}

function isEventFilter(value: unknown): value is EventFilter {
  if (!value || typeof value !== "object") return false;
  const filter = value as Partial<EventFilter>;
  return Number.isInteger(filter.score) && typeof filter.decision === "function";
}

async function listTypeScriptFiles(dir: string): Promise<string[]> {
  if (!(await pathExists(dir))) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listTypeScriptFiles(fullPath)));
    } else if (entry.name.endsWith(".ts")) {
      files.push(fullPath);
    }
  }

  return files.sort();
}

async function pathExists(value: string): Promise<boolean> {
  try {
    await stat(value);
    return true;
  } catch {
    return false;
  }
}

function evaluate(
  events: EventBundle[],
  filters: LoadedFilter[],
  sampleSize: number,
): EvaluationOutput {
  const stats = new Map<string, FilterStat>();
  for (const filter of filters) {
    stats.set(filter.id, {
      filterId: filter.id,
      score: filter.filter.score,
      imports: 0,
      rejects: 0,
      examples: [],
    });
  }

  const importedEvents: EvaluatedEvent[] = [];
  const rejectedEvents: EvaluatedEvent[] = [];
  const unmatchedEvents: EventBundle[] = [];

  for (const event of events) {
    const results: FilterMatch[] = [];

    for (const filter of filters) {
      const decision = filter.filter.decision(event);
      if (decision === null) continue;
      if (decision !== "import" && decision !== "reject") {
        throw new Error(
          `Filter ${filter.id} returned ${JSON.stringify(decision)} for event ${event.eventId}`,
        );
      }

      results.push({
        filterId: filter.id,
        score: filter.filter.score,
        decision,
      });
      const stat = stats.get(filter.id)!;
      if (decision === "import") stat.imports++;
      else stat.rejects++;
      if (stat.examples.length < 10) {
        stat.examples.push({
          eventId: event.eventId,
          eventName: event.eventName,
          eventUrl: event.eventUrl,
          decision,
        });
      }

      break;
    }

    if (results.length === 0) unmatchedEvents.push(event);

    const evaluated = { ...event, results };
    if (results[0]?.decision === "reject") rejectedEvents.push(evaluated);
    else importedEvents.push(evaluated);
  }

  return {
    totalEvents: events.length,
    imported: importedEvents.length,
    rejected: rejectedEvents.length,
    filterStats: [...stats.values()]
      .filter((stat) => stat.imports + stat.rejects > 0)
      .sort((a, b) => b.score - a.score),
    rejectedEvents,
    importedSample: sample(importedEvents, sampleSize),
    rejectedSample: sample(rejectedEvents, sampleSize),
    unmatchedSample: sample(unmatchedEvents, sampleSize),
  };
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

async function writeJson(filePath: string, value: unknown) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(value, null, 2) + "\n", "utf8");
}
