/**
 * Every claim has a source (lesson 58). The prompt asks for exact quotes; this code checks them
 * against everything the specialist was actually shown: its brief and every tool result.
 */

/** Tool results are JSON: also search their string values, so a quote of `"discount":0` matches `\"discount\":0`. */
function haystack(sources: string[]): string {
  const parts: string[] = [];
  const collect = (value: unknown): void => {
    if (typeof value === "string") parts.push(value);
    else if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === "object") Object.values(value).forEach(collect);
  };
  for (const source of sources) {
    parts.push(source);
    // A brief can embed JSON (the bug writer gets the finding as JSON): also search it with the escapes decoded.
    parts.push(source.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\"));
    try {
      collect(JSON.parse(source));
    } catch {
      // not JSON: the raw text is enough
    }
  }
  return normalise(parts.join("\n"));
}

function normalise(text: string): string {
  return text.replace(/^\d+: /gm, "").replace(/\s+/g, " ").trim();
}

/** Quotes that do not appear in any source. A quote with "..." in it must match piece by piece. */
export function unsupportedQuotes(quotes: string[], sources: string[]): string[] {
  const hay = haystack(sources);
  const found = (quote: string): boolean => {
    const pieces = normalise(quote.replace(/^["'“”]+|["'“”]+$/g, ""))
      .split(/\s*(?:\.\.\.|…)\s*/)
      .filter((p) => p.length >= 4);
    return pieces.length === 0 || pieces.every((piece) => hay.includes(piece));
  };
  // Models often write "reference: quote" ("run-1099/t-029 log: GET /api/cart …"): try without the prefix too.
  return quotes.filter((quote) => !found(quote) && !found(quote.replace(/^[^:\n]{3,80}?:\s+/, "")));
}

/** The quotes in a specialist's result, whatever its shape: evidence objects with a quote, or plain strings. */
export function quotesIn(output: unknown): string[] {
  const evidence = (output as { evidence?: unknown })?.evidence;
  if (!Array.isArray(evidence)) return [];
  return evidence
    .map((e) => (typeof e === "string" ? e : (e as { quote?: unknown })?.quote))
    .filter((q): q is string => typeof q === "string" && q.length > 0);
}
