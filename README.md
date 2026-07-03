# Event Discovery Audit

This project audits event feeds with deterministic TypeScript filters and an agent-assisted discovery loop.

## How it works

1. `rules/filters.ts` exports `EventFilter` objects containing a concise `description`, an integer `score`, and a `decision` callback returning `"import"`, `"reject"`, or `null`.
2. `scripts/process.ts` imports every filter, sorts them by descending score, and applies the first non-null decision. Equal scores use filter ID ordering; unmatched events import by default.
3. The analyst receives a compact, score-ordered summary of active filters, then proposes the exact description, score, and callback expression; `scripts/evaluate-proposal.ts` runs that callback against the full dataset.
4. The reviewer accepts, rejects, or requests revision based on the actual matches and score. Accepted filters are wrapped under `rules/generated/`, type-checked, and processed again.

Proposals, reviews, generated filters, and reports are retained as the audit trail. Agent commands default to `codex exec -` and can be overridden with `AGENT_CMD`, `AGENT_CMD_ANALYST`, or `AGENT_CMD_REVIEWER`.

In reports, `importedSample` contains only explicit `"import"` filter matches.
`unmatchedSample` contains events that matched no filter and were imported by
default. Evaluated entries include `finalDecision` and `decisionSource`.

Structured JSON artifacts are encoded as TOON when inserted into agent prompts;
the files remain JSON on disk. Use `--no-offers` to omit offers from reports and
proposal evidence sent to agents. Filters still receive complete offers during
local evaluation, so existing price rules continue to work.

Each category filter is a separate file under `rules/`. To disable one, change
its extension so it is no longer `.ts`; `process.ts` only imports `.ts` files.

## Usage

```bash
pnpm install
pnpm process -- data/events.json reports/latest.json
pnpm process -- data/events.json reports/latest.json --no-offers
pnpm orchestrate -- --max-iterations=10
pnpm orchestrate -- --max-iterations=10 --no-offers
pnpm orchestrate -- --max-iterations=1 --dry-run
pnpm compile-rules
pnpm typecheck
```

`pnpm compile-rules` creates the standalone `compiled-rules.ts` artifact from
all active filters in exact runtime order. The generated file includes its own
event and filter types and can be shared without the rest of this repository.
