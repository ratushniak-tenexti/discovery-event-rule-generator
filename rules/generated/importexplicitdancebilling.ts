import type { EventFilter } from "../../types";

const filter: EventFilter = {
  description: "Import event names naming ballet, a dance company/festival/party, Dance on Film, or a colon-led dance work; ignores descriptions and yields to higher-scored filters.",
  score: 40,
  decision: (event) => { const name = event.eventName || ""; return /\bballet\b|\bdance\s+(?:(?:company|festival|party)\b|on\s+film\b)|\bdance\s*:/i.test(name) ? "import" : null; },
};

export default filter;
