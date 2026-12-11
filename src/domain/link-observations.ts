import { LINK_METHODS, RECIPROCAL_VALUES } from "./types.js";
import { oneOf, optionalInt, optionalText } from "./validate.js";

/** An omitted field preserves the observation. An empty rel records an inspected link without rel tokens. */
export function linkObservations(input: Record<string, unknown>): Map<string, string | number | null> {
  const fields = new Map<string, string | number | null>();
  if (input.anchorText !== undefined) fields.set("anchor_text", optionalText(input.anchorText, "Anchor text", 2000) || null);
  if (input.reciprocal !== undefined) fields.set("reciprocal", oneOf(input.reciprocal, RECIPROCAL_VALUES, "Reciprocal"));
  if (input.actualRel !== undefined) {
    const rel = optionalText(input.actualRel, "Actual rel");
    fields.set("actual_rel", rel === undefined ? null : [...new Set(rel.toLowerCase().split(/\s+/).filter(Boolean))].join(" "));
  }
  if (input.linkMethod !== undefined) fields.set("link_method", oneOf(input.linkMethod, LINK_METHODS, "Link method"));
  if (input.httpStatus !== undefined) fields.set("http_status", optionalInt(input.httpStatus, "HTTP status", 100, 599) ?? null);
  return fields;
}
