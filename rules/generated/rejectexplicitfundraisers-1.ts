import type { EventFilter } from "../../types";

const filter: EventFilter = {
  description: "Reject names explicitly beginning with “Fundraiser”; uses descriptions only when eventName is blank and excludes benefit concerts, galas, and incidental fundraising references.",
  score: 620,
  decision: (event) => { const name = (event.eventName || "").trim(); const text = name || (event.descriptions || []).join(" "); return /^\s*(?:<[^>]+>\s*)*fundraiser\b/i.test(text) ? "reject" : null; },
};

export default filter;
