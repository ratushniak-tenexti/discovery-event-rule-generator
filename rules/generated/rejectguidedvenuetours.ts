import type { EventFilter } from "../../types";

const filter: EventFilter = {
  description:
    "Reject named backstage, campus, opera-house, theatre, and behind-the-scenes venue tours; descriptions are used only when the event name is missing.",
  score: 500,
  decision: (event) => { const name = (event.eventName ?? "").trim(); const text = name || (event.descriptions ?? []).join(" "); return /\b(?:(?:backstage|campus|opera[\s-]+house|theatre|theater)\s+tours?|behind\s+the\s+(?:scenes|curtain)\s+tours?)\b/i.test(text) ? "reject" : null; },
};

export default filter;
