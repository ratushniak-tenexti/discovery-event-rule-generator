This workflow no longer uses an implementer agent. Accepted proposal
descriptions, scores, and decision callbacks are wrapped as typed EventFilter
objects without transformation, ensuring the evaluated filter is exactly the
filter that becomes active.
