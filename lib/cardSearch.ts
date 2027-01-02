/**
 * Preset-card suggestions for the wallet add box.
 *
 * Previously presets were only offered while the input was empty, so
 * typing "infinia" or "cashback" hid every suggestion and the user had
 * to type the full exact card name themselves — the exact name matters
 * because the advisor reasons about the card by name. Now the typed
 * text filters the presets: every whitespace-separated token must
 * appear in the preset name (case-insensitive), so "hdfc gold" and
 * "gold hdfc" both find "HDFC Regalia Gold". Cards already in the
 * wallet (any casing) are never offered, matching the add-time
 * duplicate check. An empty query keeps the old behaviour: all
 * not-yet-owned presets, in their curated order.
 */
export function filterPresetCards(
  presets: readonly string[],
  query: string,
  ownedNames: readonly string[],
): string[] {
  const owned = new Set(ownedNames.map((n) => n.trim().toLowerCase()));
  const available = presets.filter((p) => !owned.has(p.trim().toLowerCase()));
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return available;
  const matches = available.filter((p) => {
    const name = p.toLowerCase();
    return tokens.every((t) => name.includes(t));
  });
  // Names starting with the first token are the likeliest intent
  // ("axis" -> Axis cards before Flipkart Axis); keep curated order
  // within each group (Array.sort is stable).
  return matches.sort((a, b) => {
    const rank = (name: string) =>
      name.toLowerCase().startsWith(tokens[0]) ? 0 : 1;
    return rank(a) - rank(b);
  });
}
