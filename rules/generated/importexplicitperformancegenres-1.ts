import type { EventFilter } from "../../types";

const filter: EventFilter = {
  description: "Import eventName-only matches for listed genres plus explicit qualifiers, or specific Broadway/opera billing phrases; ignores blank names, bare genres, and generic ensemble qualifiers; runs below stronger performance imports.",
  score: 38,
  decision: (event) => { const name = (event.eventName || "").trim(); if (!name) return null; const genre = /\b(?:jazz|blues|bluegrass|gospel|funk|r\s*&\s*b|hip[\s-]?hop)\b/i.test(name) && /\b(?:concert|festival|celebration|revue|showcase|summit|experience|piano|guitar|nutcracker)\b/i.test(name); const bestOf = /\bbest\s+of\s+(?:broadway|jazz|blues|bluegrass|gospel|funk|r\s*&\s*b|hip[\s-]?hop)\b/i.test(name); const broadway = /\bbroadway(?:[’']s)?(?:\s+[\w&-]+){0,2}\s+(?:musical|revue|hits?|sings?|reimagined|leading\s+ladies)\b|\b(?:direct\s+from|best\s+of)\s+broadway\b|\b(?:on\s+broadway|broadway,?\s+my\s+way)\s+with\b|\bbroadway\s+in\s+[^|]{2,40}\|\s*\S/i.test(name); const opera = /\bopera\s+(?:theatre|company|atelier|al\s+fresco)\b|\bopera(?:\s+(?:of\s+)?[A-Za-zÀ-ÖØ-öø-ÿ.'’-]+){0,4}\s+presents?\s*[:|]|^opera\s+(?!house\b|ball\b|pass\b)[^|:–—-]{2,40}\s*[-:|]\s*\S|\b(?:evening\s+with|night\s+of)\s+opera\b|\bopera\s+(?:favorites|for\s+kids)\b|\bopera\s+of\s+the\s+summer\s*:/i.test(name); return genre || bestOf || broadway || opera ? "import" : null; },
};

export default filter;
