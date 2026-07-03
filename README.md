# Event Discovery Audit

This repository audits event feeds with deterministic TypeScript filters. It
supports three workflows:

| Use case | Command | Primary result |
|---|---|---|
| Apply the current rules | `pnpm process -- data/events.json reports/latest.json` | Decision report and review samples under `reports/` |
| Discover and review new rules with LLM agents | `pnpm orchestrate -- --max-iterations=10` | Proposals, evaluations, reviews, and accepted generated rules |
| Build a shareable rule bundle | `pnpm compile-rules` | Standalone `compiled-rules.ts` |

## Setup

Requirements:

- Node.js
- pnpm
- Codex CLI authentication, only when running orchestration

Install dependencies and verify TypeScript:

```bash
pnpm install
pnpm typecheck
```

Place the event array at `data/events.json`, or pass another input path to the
processing command.

## How decisions work

Every `EventFilter` contains:

- `description`: a concise explanation for humans and agents
- `score`: an integer priority
- `decision`: a callback returning `"import"`, `"reject"`, or `null`

The processor recursively imports every `.ts` file under `rules/`, sorts all
filters by descending score, and applies the first non-null decision. Equal
scores use the filter ID as a deterministic tie-breaker. An event that matches
no filter is imported by default.

The main hand-maintained rules are in `rules/filters.ts`. Agent-approved rules
are stored individually under `rules/generated/`.

## 1. Process events with the current rules

Run the active rules against the default dataset:

```bash
pnpm process -- data/events.json reports/latest.json
```

Equivalent named arguments are useful in automation:

```bash
pnpm process -- \
  --events data/events.json \
  --out reports/latest.json \
  --sample-size 50
```

The processor writes the following files beside the selected output report:

| File | What to review |
|---|---|
| `reports/latest.json` | Overall counts, filter statistics, rejected events, and decision samples |
| `reports/rejected-events.json` | Every rejected event; inspect this first for valid events rejected by mistake |
| `reports/rule-stats.json` | Winning import/reject counts and examples for each active filter |
| `reports/matched-sample.json` | Samples explicitly imported or rejected by filters |
| `reports/unmatched-sample.json` | Events that matched no filter and were imported by default |

Each evaluated event includes:

- `finalDecision`: `"import"` or `"reject"`
- `decisionSource`: `"filter"` or `"default"`
- `results`: the winning filter ID, score, and decision; empty for default
  imports

`importedSample` contains only explicit import-filter matches.
`unmatchedSample` contains default imports. This distinction is important when
looking for missing reject rules.

Use `--no-offers` when you need smaller review artifacts:

```bash
pnpm process -- data/events.json reports/latest.json --no-offers
```

This removes offers from written reports. Filters still receive complete offer
data, so price-based rules continue to work.

## 2. Discover rules with agent orchestration

Run the analyst/reviewer loop:

```bash
pnpm orchestrate -- --max-iterations=10
```

The orchestration cycle is:

1. Process the complete dataset with all active rules.
2. Rebuild `rules-registry.json` with active filter IDs, scores, descriptions,
   and source files in runtime order.
3. Give the analyst compact rule context, current statistics, matched and
   unmatched samples, and recent proposal/review history.
4. Evaluate each proposed callback locally against every event.
5. Give the reviewer the proposal, exact match evidence, current statistics,
   and active rule summary.
6. Accept, reject, or revise the proposal. At most two revisions are attempted.
7. Write accepted non-dry-run rules to `rules/generated/<proposal-id>.ts`.
8. Typecheck, process the full dataset again, and refresh the rule registry.

The analyst does not directly edit rule files. The exact description, score,
and callback that were evaluated are used to create an accepted generated rule.
Previously reviewed proposals are supplied as history and unchanged duplicates
are skipped.

### What to review after orchestration

| Location | Purpose |
|---|---|
| `proposals/` | Analyst proposals and revised proposals |
| `reports/proposal-*-evaluation.json` | Full match counts, compact match lists, samples, and validation warnings |
| `reviews/` | Reviewer decision, confidence, feedback, and requested improvements |
| `rules/generated/` | Accepted and activated rule implementations |
| `rules-registry.json` | Compact inventory of every currently active filter |
| `reports/latest.json` | Current aggregate results after active-rule processing |

Before keeping an accepted rule, check its proposal evaluation for broad or
incidental description matches, read the reviewer feedback, inspect the
generated TypeScript, and compare the latest import/reject counts.

### Orchestration options

Dry-run the complete proposal and review flow without installing accepted
rules:

```bash
pnpm orchestrate -- --max-iterations=3 --dry-run
```

Reduce agent payloads by omitting offers from reports and proposal evidence:

```bash
pnpm orchestrate -- --max-iterations=10 --no-offers
```

With `--no-offers`, local filters and proposal callbacks still evaluate full
offer data. Agents are explicitly told that offer evidence is unavailable and
must not propose offer-dependent rules.

The orchestrator limits individual context files and total prompt size, encodes
structured JSON as TOON inside prompts, and logs the final prompt character
count for each agent call.

### Agent configuration

`orchestration.config.json` controls each role independently:

```json
{
  "agents": {
    "analyst": {
      "model": "gpt-5.5",
      "reasoningEffort": "high"
    },
    "reviewer": {
      "model": "gpt-5.4-mini",
      "reasoningEffort": "medium"
    }
  }
}
```

Allowed reasoning levels are `minimal`, `low`, `medium`, `high`, and `xhigh`.
The defaults spend more reasoning on open-ended discovery and use a smaller,
medium-reasoning model for evidence-bounded review.

Custom agent commands override the configuration file:

```bash
AGENT_CMD_ANALYST="codex exec -m gpt-5.5 -" \
AGENT_CMD_REVIEWER="codex exec -m gpt-5.4-mini -" \
pnpm orchestrate -- --max-iterations=3
```

`AGENT_CMD` overrides both roles. Role-specific variables take precedence over
the shared variable.

The durable analyst and reviewer instructions are in `prompts/analyst.md` and
`prompts/reviewer.md`. Active filter summaries are injected by the prompt
builder; agents do not need to rediscover existing rules from source files.

## 3. Compile the active rules for sharing

After reviewing the current rules, create a single portable TypeScript file:

```bash
pnpm compile-rules
```

This generates `compiled-rules.ts` containing:

- all active filters under `rules/`
- exact score order and deterministic tie ordering
- descriptions and decision callbacks
- standalone event, offer, decision, and filter types

The generated file can be sent without the rest of this repository. It is
generated code and should not be edited manually; rerun `pnpm compile-rules`
after adding, removing, or changing a rule.

`compiled-rules.ts` intentionally lives at the repository root. Do not move it
under `rules/`, because the processor would discover the compiled copies in
addition to their original modules.

## Configuration and important files

| Path | Purpose |
|---|---|
| `orchestration.config.json` | Per-agent model and reasoning configuration |
| `prompts/analyst.md` | Rule discovery constraints and proposal schema |
| `prompts/reviewer.md` | Rule quality, overlap, precedence, and false-match review criteria |
| `rules/filters.ts` | Main active filters |
| `rules/generated/` | Agent-approved active filters |
| `rules-registry.json` | Generated compact description of active runtime rules |
| `types.ts` | Shared event, proposal, review, and filter types |
| `tsconfig.json` | TypeScript editor and typecheck configuration |

To disable an individual generated category without deleting it, change its
extension so it is no longer `.ts`, then rerun processing and compilation.
