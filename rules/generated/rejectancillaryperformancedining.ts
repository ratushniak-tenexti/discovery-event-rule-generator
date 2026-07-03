import type { EventFilter } from "../../types";

const filter: EventFilter = {
  description:
    'Reject events beginning with "DINNER:" or explicitly offering exclusive dining before a performance; descriptions are used only when the event name is missing.',
  score: 700,
  decision: (event) => { const name = (event.eventName ?? "").trim(); const text = name || (event.descriptions ?? []).join(" "); return /(?:^dinner\s*:|\bexclusive\s+dining\s+before\s+the\s+performance\b)/i.test(text) ? "reject" : null; },
};

export default filter;
