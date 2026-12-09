// Wire format of the page-view beacon. Produced by the vanilla-JS tracker
// (assets/js/analytics.js, which cannot import this file) and validated by the
// Worker (ingest.ts). Keep both in sync. Fields an older cached client may still
// send (scroll, perf, device context, errors, sections ...) are ignored.

export const BEACON_PATH = "/api/e";
export const SCHEMA_VERSION = 1;

/** One tracked click. Offset is ms since the view started. No coordinates. */
export type Interaction = {
  /** click | mailto | outbound | nav | menu */
  k: string;
  /** Code-defined label, or link target (outbound: host + path; nav: path + hash). */
  l: string;
  /** ms since view start. */
  t: number;
};

export type Beacon = {
  v: number;
  /** Random per-view id, in memory only (never stored on the device). */
  id: string;
  /** Number of this beacon for the view (1, 2, ...); the Worker upserts. */
  n: number;
  /** Client epoch ms at view start (used to pick the storage day). */
  st: number;
  path: string;
  /** Same-site referrer path (the page the visitor came from), "" if entry. */
  prev: string;
  /** 1 = entry view (no same-site referrer), 2 = reached from another page of the site. */
  seq: number;
  is404: 0 | 1;
  /** Referrer host + path, no query string. */
  ref: string;
  utm: {
    source?: string;
    medium?: string;
    campaign?: string;
    term?: string;
    content?: string;
  };
  /** Name of an ad click parameter present (gclid, fbclid, ...); value never sent. */
  ad: string;
  tTotal: number;
  tVisible: number;
  ix: Interaction[];
};
