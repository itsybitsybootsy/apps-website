// Wire format of the page-view beacon. Produced by the vanilla-JS tracker
// (assets/js/analytics.js, which cannot import this file) and validated by the
// Worker (ingest.ts). Keep both in sync. Bump `v` on breaking changes; the
// Worker stores the raw detail as JSON so older rows stay readable.

export const BEACON_PATH = "/api/e";
export const SCHEMA_VERSION = 1;
export const SCROLL_BANDS = 10; // dwell time per 10 % of page height (viewport centre)
export const ATT_SLOTS = 50; // attention map: ms each 2 % slice of the page was on screen

/** One tracked interaction. Offsets are ms since the view started. */
export type Interaction = {
  /** click | mailto | copy-email | copy-text | store | outbound | nav | rage | dead | menu */
  k: string;
  /** Short label: aria-label, text (≤ 60 chars) or link host/path. */
  l: string;
  /** Section key the interaction happened in. */
  s: string;
  /** ms since view start. */
  t: number;
  /** Pointer position inside the section's box, per mille (0–1000). */
  x?: number;
  y?: number;
};

export type SectionStat = {
  /** Visible ms (≥ 1 px on screen while the tab is visible). */
  v: number;
  /** ms offset when first reached; -1 if never seen. */
  f: number;
  /** Read: ≥ 50 % visible for ≥ 2 s continuously at least once. */
  r: 0 | 1;
};

export type Beacon = {
  v: number;
  /** Random per-view id, in memory only (never stored on the device). */
  id: string;
  /** Number of this beacon for the view (1, 2, …); the Worker upserts. */
  n: number;
  /** Client epoch ms at view start (used to pick the storage day). */
  st: number;
  path: string;
  /** Same-site referrer path (the page the visitor came from), "" if entry. */
  prev: string;
  /** 1 = entry view (no same-site referrer), 2 = reached from another page of the site. */
  seq: number;
  is404: 0 | 1;
  /** Referrer host + path (entry view only), no query string. */
  ref: string;
  utm: {
    source?: string;
    medium?: string;
    campaign?: string;
    term?: string;
    content?: string;
  };
  /** Name of an ad click parameter present (gclid, fbclid, msclkid, li_fat_id …); value never sent. */
  ad: string;

  // Time
  tTotal: number;
  tVisible: number;
  tEngaged: number;
  hidden: number;

  // Scroll
  depth: number; // max % of page height reached by viewport bottom
  bands: number[]; // ms per band, length SCROLL_BANDS
  att: number[]; // ms per slice on screen, length ATT_SLOTS (heatmap)
  stops: number; // scroll pauses ≥ 1 s
  ups: number; // direction changes back up of ≥ 25 % viewport

  sections: Record<string, SectionStat>;
  /** Section order as rendered, for funnels. */
  order: string[];
  ix: Interaction[];

  // Performance (ms, CLS unitless ×1000)
  perf: {
    ttfb?: number;
    fcp?: number;
    lcp?: number;
    cls?: number;
    inp?: number;
    load?: number;
  };
  errors: number;
  err: string;

  // Coarse device context
  dev: {
    vw: number; // viewport width, rounded to 50 px
    vh: number;
    dpr: number; // rounded to 0.5
    ptr: "coarse" | "fine" | "none";
    hover: 0 | 1;
    motion: "reduce" | "no-preference";
    scheme: "dark" | "light";
    lang: string;
    net: string; // effectiveType
    save: 0 | 1;
    orient: "portrait" | "landscape";
  };
};
