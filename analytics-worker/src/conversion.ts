// Conversion rule for a beacon's interactions. Pure, so it can be tested without D1.
import type { Interaction } from "./payload";

/** Outbound label is "host+path" (see analytics.js); the App Store host is the store click. */
export const STORE_HOSTS = ["apps.apple.com"];

export type ConversionKind = "mailto" | "store";

export function conversionKind(i: Interaction): ConversionKind | null {
  if (i.k === "mailto") return "mailto";
  if (i.k === "outbound") {
    const host = i.l.split("/")[0].toLowerCase();
    if (STORE_HOSTS.includes(host)) return "store";
  }
  return null;
}

/** First conversion of the view (interactions are in click order), or null. */
export function findConversion(ix: Interaction[]): { kind: ConversionKind; t: number } | null {
  for (const i of ix) {
    const kind = conversionKind(i);
    if (kind) return { kind, t: i.t };
  }
  return null;
}
