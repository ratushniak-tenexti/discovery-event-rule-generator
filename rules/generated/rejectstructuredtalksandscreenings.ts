import type { EventFilter } from "../../types";

const filter: EventFilter = {
  description: "Reject event names framed as “in conversation,” “evening conversation,” or “screening and conversation”; descriptions are checked only when eventName is blank.",
  score: 625,
  decision: (event) => { const name = (event.eventName || "").trim(); const text = name || (event.descriptions || []).join(" "); return /\b(?:in|evening)\s+conversation\b|\bscreening\s+and\s+conversation\b/i.test(text) ? "reject" : null; },
};

export default filter;
