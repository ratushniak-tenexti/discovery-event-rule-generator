import type { EventFilter } from "../../types";

const filter: EventFilter = {
  description: "Reject event names combining yoga with Nidra or a sound bath; descriptions are checked only when eventName is blank, and generic artistic uses of yoga do not match.",
  score: 300,
  decision: (event) => { const name = (event.eventName || "").trim(); const text = name || (event.descriptions || []).join(" "); return /\byoga\b/i.test(text) && /\b(?:nidra|sound\s+bath)\b/i.test(text) ? "reject" : null; },
};

export default filter;
