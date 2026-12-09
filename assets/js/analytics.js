/* Skinmetrics website analytics: first-party, cookieless page-view measurement.
 *
 * Sent: page path, previous page of this site, referrer host+path, UTM tags, the NAME of an
 * ad-click parameter, time on page (total, visible), link/label clicks, mailto use + time to it,
 * 404 flag. Nothing about the device or browser is read (no screen/viewport, language, pointer,
 * connection, performance, scroll or error data); the Worker derives coarse context from the request.
 *
 * Nothing is written to cookies or storage (except the visitor's own opt-out flag,
 * set only when they ask for it) and there is no persistent ID. Everything lives in
 * memory for the life of the page. One beacon is sent when the page is hidden or
 * left, and re-sent only if something new happened.
 *
 * The page is static (GitHub Pages), so the beacon goes cross-origin to the
 * standalone Worker in analytics-worker/. Wire format: analytics-worker/src/payload.ts.
 * Plain script, no modules, ES2017. Exposes window.SkinmetricsAnalytics for the
 * opt-out button on the privacy pages (any <button data-sm-optout> is wired here).
 */
(function () {
  'use strict';
  if (window.SkinmetricsAnalytics) return;

  // ---- configuration (change here when the Worker gets a custom domain) -------
  var ENDPOINT = 'https://skinmetrics-site.contact-qsystems.workers.dev/api/e';
  var OPT_OUT_KEY = 'skinmetrics-analytics-opt-out';

  var SCHEMA_VERSION = 1;
  var MAX_SENDS = 6;
  var EARLY_MS = 2000;
  var MAX_IX = 40;
  var AD_PARAMS = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'li_fat_id', 'ttclid', 'twclid'];
  // Clicks are recorded only on links (identified by their target) and on elements with a
  // code-defined label (data-sm-label, or the menu buttons below). Nothing is read from the visitor's device.
  var TRACK_SELECTOR = 'a[href], [data-sm-label], .desktop-menu-trigger, .desktop-menu-close';

  // ---- privacy gates ------------------------------------------------------
  function optedOut() {
    try { return localStorage.getItem(OPT_OUT_KEY) === '1'; } catch (_) { return false; }
  }

  /** Privacy signals only (GPC, Do Not Track, opt-out). Says nothing about the environment. */
  function allowed() {
    var nav = navigator;
    if (nav.globalPrivacyControl || nav.doNotTrack === '1' || window.doNotTrack === '1') return false;
    return !optedOut();
  }

  var current = null; // the running view, if any

  function setOptOut(off) {
    try {
      if (off) localStorage.setItem(OPT_OUT_KEY, '1');
      else localStorage.removeItem(OPT_OUT_KEY);
    } catch (_) { /* storage blocked: nothing to remember */ }
    if (off && current) { current.stop(); current = null; }
  }

  var api = window.SkinmetricsAnalytics = { allowed: allowed, optedOut: optedOut, setOptOut: setOptOut };

  // ---- opt-out buttons (privacy pages) -------------------------------------
  function wireOptOut() {
    var buttons = document.querySelectorAll('[data-sm-optout]');
    Array.prototype.forEach.call(buttons, function (btn) {
      var wrap = btn.closest('[data-sm-optout-wrap]') || btn.parentNode;
      var status = wrap.querySelector('[data-sm-optout-status]');
      function paint() {
        var off = optedOut();
        var sig = !off && !allowed();
        btn.textContent = btn.getAttribute(off ? 'data-label-on' : 'data-label-off') || '';
        btn.hidden = sig;
        if (status) status.textContent = status.getAttribute(sig ? 'data-text-signal' : off ? 'data-text-off' : 'data-text-on') || '';
        if (wrap.hidden) wrap.hidden = false;
      }
      btn.addEventListener('click', function () { setOptOut(!optedOut()); paint(); });
      paint();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireOptOut);
  else wireOptOut();

  // ---- environment gates ---------------------------------------------------
  var debug = window.SKINMETRICS_ANALYTICS_DEBUG === true || /[?&]analytics-debug=1(?:&|$)/.test(location.search);
  var host = location.hostname;
  var local = location.protocol === 'file:' || host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1' || /\.local$/.test(host);
  // Never count the miniature shown inside the stats dashboard (framed, or ?hm=1).
  var framed = window.top !== window.self;
  var heatmapMode = /[?&]hm=1(?:&|$)/.test(location.search);
  if (framed || heatmapMode) return;
  if (local && !debug) return;
  if (!/^https?:$/.test(location.protocol)) return;
  if (!allowed()) return;

  // ---- state kept for the single view of this page load (memory only) -------
  var view = null;

  function start() {
    if (view || !allowed()) return;
    view = current = new View();
    installGlobal();
    // First report after EARLY_MS on the page, then updates on hide/close. In-app
    // browsers (WhatsApp, Instagram) that get swiped away often never fire
    // pagehide, so without this their visits were lost. Same payload, upserted by id.
    setTimeout(function () { if (current && current.visible) current.flush(); }, EARLY_MS);
  }

  // ---- per-view measurement ----------------------------------------------------
  function View() {
    var params = new URLSearchParams(location.search);
    var utm = {};
    ['source', 'medium', 'campaign', 'term', 'content'].forEach(function (k) {
      var v = params.get('utm_' + k);
      if (v) utm[k] = v.slice(0, 100);
    });
    var ad = '';
    for (var i = 0; i < AD_PARAMS.length; i++) if (params.has(AD_PARAMS[i])) { ad = AD_PARAMS[i]; break; }
    var prev = sameSiteReferrer();
    this.t0 = 0; // offsets are ms since navigation start (performance.now() origin)
    this.last = performance.now();
    this.visible = document.visibilityState === 'visible';
    this.sentSig = '';
    this.b = {
      v: SCHEMA_VERSION,
      id: randomId(),
      n: 0,
      st: Date.now(),
      path: pagePath(location.pathname),
      prev: prev,
      seq: prev ? 2 : 1,
      is404: document.querySelector('main.missing') ? 1 : 0,
      ref: referrer(),
      utm: utm,
      ad: ad,
      tTotal: 0, tVisible: 0,
      ix: []
    };
  }

  var P = View.prototype;

  P.stop = function () { /* no listeners of its own */ };

  /** Add time since the last call to visible time if the tab was visible. */
  P.accrue = function () {
    var now = performance.now();
    var dt = now - this.last;
    if (dt > 0 && this.visible) this.b.tVisible += dt;
    this.last = now;
  };

  P.setVisible = function (visible) {
    this.accrue(); // closes the previous state first, so hidden time is never counted
    this.visible = visible;
  };

  P.record = function (k, l) {
    if (this.b.ix.length >= MAX_IX) return;
    this.b.ix.push({ k: k, l: String(l).slice(0, 80), t: Math.round(performance.now() - this.t0) });
  };

  P.click = function (e) {
    var target = e.target instanceof Element ? e.target : null;
    var el = target && target.closest(TRACK_SELECTOR);
    if (!el) return;
    if (el instanceof HTMLAnchorElement) {
      var href = el.getAttribute('href') || '';
      if (href.indexOf('mailto:') === 0) return this.record('mailto', 'mailto');
      try {
        var u = new URL(el.href);
        if (u.host !== location.host) return this.record('outbound', u.host + u.pathname);
        return this.record('nav', (u.pathname + u.hash).slice(0, 80));
      } catch (_) {
        return;
      }
    }
    if (el.matches('.desktop-menu-trigger, .desktop-menu-close'))
      return this.record('menu', el.classList.contains('desktop-menu-close') ? 'close' : 'open');
    var lab = el.getAttribute('data-sm-label');
    if (lab) this.record('click', lab);
  };

  /** Send if anything changed since the last beacon. */
  P.flush = function () {
    this.accrue();
    var b = this.b;
    if (b.tVisible < 1 || b.n >= MAX_SENDS) return;
    b.tTotal = performance.now() - this.t0;
    var sig = [Math.floor(b.tVisible / 5000), b.ix.length].join();
    if (sig === this.sentSig) return;
    this.sentSig = sig;
    b.n += 1;
    send(JSON.stringify(b, function (k, v) { return typeof v === 'number' ? Math.round(v) : v; }));
  };

  // A plain string body goes out as text/plain: a CORS "simple request", so no preflight.
  function send(body) {
    if (debug) { try { console.debug('[skinmetrics analytics]', ENDPOINT, JSON.parse(body)); } catch (_) {} }
    var ok = false;
    try { ok = !!navigator.sendBeacon(ENDPOINT, body); } catch (_) {}
    if (!ok) {
      try { fetch(ENDPOINT, { method: 'POST', body: body, keepalive: true, mode: 'no-cors' }).catch(function () {}); } catch (_) {}
    }
  }

  // ---- global listeners (installed once) -----------------------------------
  function installGlobal() {
    document.addEventListener('visibilitychange', function () {
      var visible = document.visibilityState === 'visible';
      if (!current) return;
      current.setVisible(visible);
      if (!visible) current.flush();
    });
    addEventListener('pagehide', function () { if (current) current.flush(); });
    document.addEventListener('click', function (e) { if (current) current.click(e); }, { capture: true, passive: true });
  }

  // ---- helpers ---------------------------------------------------------------
  function randomId() {
    var a = crypto.getRandomValues(new Uint8Array(12));
    return Array.prototype.map.call(a, function (x) { return ('0' + x.toString(36)).slice(-2); }).join('').slice(0, 20);
  }

  /** /en/index.html and /en/ are one page. */
  function pagePath(p) { return (p || '/').replace(/\/index\.html$/, '/').slice(0, 200); }

  /** Referrer from another site: host + path, no query. */
  function referrer() {
    if (!document.referrer) return '';
    try {
      var u = new URL(document.referrer);
      if (u.host === location.host) return '';
      return (u.host.replace(/^www\./, '') + u.pathname).slice(0, 300);
    } catch (_) { return ''; }
  }

  /** The page of this site the visitor came from (path only), "" for an entry view. */
  function sameSiteReferrer() {
    if (!document.referrer) return '';
    try {
      var u = new URL(document.referrer);
      return u.host === location.host ? pagePath(u.pathname) : '';
    } catch (_) { return ''; }
  }

  start_when_ready();
  function start_when_ready() {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
  }
})();
