import type { EventFilter } from "../../types";

const filter: EventFilter = {
  description:
    "Import explicit recitals, chamber music, oratorios, numbered symphonies and concertos, and clearly named concerto works.",
  score: 50,
  decision: (event) => { const name = (event.eventName ?? "").trim(); const text = name || (event.descriptions ?? []).join(" "); const musicalEvidence = /\b(?:piano|pianist|organ|organist|violin|violinist|viola|violist|cello|cellist|harp|harpist|horn|clarinet|clarinetist|flute|flutist|oboe|oboist|bassoon|bassoonist|trumpet|trumpeter|trombone|trombonist|percussion|percussionist|vocal|vocals|singer|soprano|mezzo(?:-soprano)?|contralto|tenor|baritone|bass|quartet|quintet|sextet|septet|octet|trio|duo|ensemble|orchestra|orchestral|chamber[\s-]+players|opera|operatic)\b/i.test(text); const recital = /\brecitals?\b/i.test(text) && musicalEvidence; const chamberMusic = /\bchamber[\s-]+music\b/i.test(text) && !/\b(?:master[\s-]?class|lecture|seminar|workshop|class|course|lesson|student|school|camp)\b/i.test(text); const strong = recital || chamberMusic || /\boratorios?\b/i.test(text); const numberedSymphony = /\bsymphon(?:y|ies)\s+no(?:s)?\.?\s*\d+\b/i.test(text) || /\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)\s+symphony\b/i.test(text); const numberedConcerto = /\bconcertos?\s+(?:no(?:s)?\.?\s*)?\d+\b/i.test(text) || /\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)\s+(?:[A-Za-z-]+\s+)?concerto\b/i.test(text); const concertoWork = /\b(?:piano|violin|cello|viola|organ|horn|harp|wind|water|triple)\s+concertos?\b/i.test(text) || /\b[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ.'’-]*[’']s\s+(?:[A-Za-z-]+\s+)?concertos?\b/i.test(text) || /\b(?:Brandenburg|Vivaldi)\s+concertos?\b/i.test(text); return strong || numberedSymphony || numberedConcerto || concertoWork ? "import" : null; },
};

export default filter;
