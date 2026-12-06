/* Skinmetrics website analytics: first-party, cookieless page-view measurement.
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
  var SCROLL_BANDS = 10;      // dwell per 10 % of page height (viewport centre)
  var ATT_SLOTS = 50;         // attention map: ms each 2 % slice was on screen
  var ENGAGE_WINDOW = 30000;  // activity keeps a view "engaged" for 30 s
  var READ_MS = 2000;
  var MAX_SENDS = 6;
  var MAX_IX = 40;
  var AD_PARAMS = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'li_fat_id', 'ttclid', 'twclid'];
  // Match landing and guide sections in the dashboard's page preview.
  var SECTION_SELECTOR = 'main > section, main > article > section, body > footer';
  var NAV_SELECTOR = 'nav.desktop-controls, .desktop-menu-popover, header.site-header';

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
  if (!window.JSON || !window.performance || !document.querySelectorAll) return;

  // ---- state kept for the single view of this page load (memory only) -------
  var perf = {};
  var view = null;

  function start() {
    if (view || !allowed()) return;
    view = current = new View();
    installGlobal();
  }
  // ---- per-view measurement ----------------------------------------------------
  function View() {
    var self = this;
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
    this.activeUntil = this.last + ENGAGE_WINDOW;
    this.secs = {};
    this.secList = [];
    this.io = null;
    this.band = 0;
    this.attFrom = 0;
    this.attTo = -1;
    this.lastScroll = 0;
    this.peakY = 0;
    this.clickTrail = [];
    this.sentSig = '';
    this.cleanups = [];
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
      tTotal: 0, tVisible: 0, tEngaged: 0, hidden: 0,
      depth: 0,
      bands: zeros(SCROLL_BANDS),
      att: zeros(ATT_SLOTS),
      stops: 0, ups: 0,
      sections: {},
      order: [],
      ix: [],
      perf: perf,
      errors: 0,
      err: '',
      dev: device()
    };
    requestAnimationFrame(function () { self.observeSections(); });
    this.onScroll();
    var scroll = function () { self.onScroll(); };
    var act = function () { self.activity(); };
    var touch = { passive: true };
    addEventListener('scroll', scroll, touch);
    addEventListener('resize', scroll, touch);
    var acts = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
    acts.forEach(function (e) { addEventListener(e, act, touch); });
    var lastMove = 0;
    var move = function () {
      var now = performance.now();
      if (now - lastMove > 1000) { lastMove = now; self.activity(); }
    };
    addEventListener('pointermove', move, touch);
    this.cleanups.push(function () {
      removeEventListener('scroll', scroll);
      removeEventListener('resize', scroll);
      acts.forEach(function (e) { removeEventListener(e, act); });
      removeEventListener('pointermove', move);
    });
  }

  var P = View.prototype;

  P.stop = function () {
    if (this.io) this.io.disconnect();
    this.cleanups.forEach(function (f) { f(); });
  };

  /** Distribute time since the last call to the current state. */
  P.accrue = function () {
    var now = performance.now();
    var dt = now - this.last;
    var b = this.b;
    if (dt > 0 && this.visible) {
      b.tVisible += dt;
      b.tEngaged += Math.max(0, Math.min(now, this.activeUntil) - this.last);
      b.bands[this.band] += dt;
      for (var i = this.attFrom; i <= this.attTo; i++) b.att[i] += dt;
      for (var k = 0; k < this.secList.length; k++) {
        var s = this.secList[k];
        if (!s.on) continue;
        s.v += dt;
        if (s.half && now - s.half >= READ_MS) s.r = 1;
      }
    }
    this.last = now;
  };

  P.activity = function () {
    this.accrue();
    this.activeUntil = performance.now() + ENGAGE_WINDOW;
  };

  P.setVisible = function (visible) {
    this.accrue(); // closes the previous state first, so hidden time is never counted
    this.visible = visible;
    if (visible) {
      this.activeUntil = performance.now() + ENGAGE_WINDOW;
    } else {
      this.b.hidden += 1;
      for (var k = 0; k < this.secList.length; k++) this.secList[k].half = 0;
    }
  };

  P.observeSections = function () {
    var self = this;
    var els = document.querySelectorAll(SECTION_SELECTOR);
    var seen = {};
    var n = 0;
    Array.prototype.forEach.call(els, function (el) {
      // Layout-specific sections (e.g. desktop-only) that are not rendered are left out.
      if (!el.getClientRects().length) return;
      var k = sectionKey(el);
      if (!k || seen[k]) k = (k || 'section') + '-' + n;
      seen[k] = 1;
      n += 1;
      el.setAttribute('data-ak', k);
      var s = { el: el, k: k, v: 0, f: -1, r: 0, on: false, half: 0 };
      self.secs[k] = s;
      self.secList.push(s);
      self.b.order.push(k);
    });
    if (!window.IntersectionObserver) return;
    this.io = new IntersectionObserver(function (entries) {
      self.accrue();
      var now = performance.now();
      var vh = innerHeight;
      entries.forEach(function (e) {
        var s = self.secs[e.target.getAttribute('data-ak') || ''];
        if (!s) return;
        s.on = e.isIntersecting;
        if (s.on && s.f < 0) s.f = Math.round(now - self.t0);
        var half = e.intersectionRatio >= 0.5 || e.intersectionRect.height >= vh * 0.5;
        if (half && !s.half) s.half = now;
        if (!half) s.half = 0;
      });
    }, { threshold: [0, 0.25, 0.5, 0.75, 1] });
    this.secList.forEach(function (s) { self.io.observe(s.el); });
  };

  P.onScroll = function () {
    this.accrue();
    var b = this.b;
    var now = performance.now();
    var y = window.pageYOffset || 0;
    var vh = innerHeight;
    var h = Math.max(document.documentElement.scrollHeight, vh);
    b.depth = Math.max(b.depth, Math.min(100, Math.round(((y + vh) / h) * 100)));
    this.attFrom = Math.min(ATT_SLOTS - 1, Math.floor((y / h) * ATT_SLOTS));
    this.attTo = Math.min(ATT_SLOTS - 1, Math.floor(((y + vh) / h) * ATT_SLOTS - 1e-9));
    this.band = Math.min(SCROLL_BANDS - 1, Math.max(0, Math.floor(((y + vh / 2) / h) * SCROLL_BANDS)));
    if (this.lastScroll && now - this.lastScroll >= 1000) b.stops += 1;
    this.lastScroll = now;
    if (y > this.peakY) this.peakY = y;
    else if (this.peakY - y > vh * 0.25) { b.ups += 1; this.peakY = y; }
  };

  P.record = function (k, l, el, at) {
    if (this.b.ix.length >= MAX_IX) return;
    var box = el && el.closest('[data-ak]');
    var sec = box ? box.getAttribute('data-ak') : '';
    // Fixed navigation and the language dialog sit outside the sections.
    if (!sec && el) {
      if (el.closest(NAV_SELECTOR)) sec = 'nav';
      else if (el.closest('dialog')) sec = 'language';
    }
    var ix = { k: k, l: l.slice(0, 80), s: sec, t: Math.round(performance.now() - this.t0) };
    if (at && at.detail > 0 && box) {
      // Position relative to the section box, so the heatmap can place it
      // correctly whatever the visitor's screen size was.
      var r = box.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        ix.x = Math.round(Math.min(1, Math.max(0, (at.clientX - r.left) / r.width)) * 1000);
        ix.y = Math.round(Math.min(1, Math.max(0, (at.clientY - r.top) / r.height)) * 1000);
      }
    }
    this.b.ix.push(ix);
  };

  P.click = function (e) {
    var target = e.target instanceof Element ? e.target : null;
    if (!target || target.closest('[data-analytics-private]')) return;
    // Rage: 3 clicks within 700 ms and 30 px.
    var now = performance.now();
    this.clickTrail = this.clickTrail.filter(function (c) { return now - c.t < 700; });
    this.clickTrail.push({ t: now, x: e.clientX, y: e.clientY });
    var near = this.clickTrail.filter(function (c) {
      return Math.abs(c.x - e.clientX) < 30 && Math.abs(c.y - e.clientY) < 30;
    });
    if (near.length === 3) this.record('rage', label(target), target, e);

    var el = target.closest('a, button, [role=button], [role=tab], summary, input, select, textarea, label');
    if (!el) {
      if (getComputedStyle(target).cursor === 'pointer') this.record('dead', label(target), target, e);
      return;
    }
    if (el instanceof HTMLAnchorElement) {
      var href = el.getAttribute('href') || '';
      if (href.indexOf('mailto:') === 0) return this.record('mailto', 'mailto', el, e);
      try {
        var u = new URL(el.href);
        if (u.host === 'apps.apple.com' || u.host === 'play.google.com')
          return this.record('store', u.host === 'apps.apple.com' ? 'app-store' : 'google-play', el, e);
        if (u.host !== location.host) return this.record('outbound', u.host + u.pathname, el, e);
        return this.record('nav', (u.pathname + u.hash).slice(0, 60) + ' · ' + label(el), el, e);
      } catch (_) {
        return this.record('click', label(el), el, e);
      }
    }
    if (el.matches('.desktop-menu-trigger, .desktop-menu-close'))
      return this.record('menu', el.classList.contains('desktop-menu-close') ? 'close' : 'open', el, e);
    this.record('click', label(el), el, e);
  };

  P.copy = function () {
    var sel = getSelection();
    if (sel && sel.rangeCount) {
      var selectedRange = sel.getRangeAt(0);
      var privateAreas = document.querySelectorAll('[data-analytics-private]');
      if (Array.prototype.some.call(privateAreas, function (area) { return selectedRange.intersectsNode(area); })) return;
    }
    var text = sel ? sel.toString() : '';
    if (!text) return;
    var node = sel.anchorNode;
    var el = node instanceof Element ? node : node && node.parentElement;
    if (text.indexOf('@') >= 0) this.record('copy-email', 'selection', el);
    else this.record('copy-text', Math.min(text.length, 9999) + ' chars', el);
  };

  /** Longest interaction latency in this view (INP approximation). */
  P.interaction = function (ms) {
    this.b.perf.inp = Math.max(this.b.perf.inp || 0, ms);
  };

  P.error = function (message) {
    this.b.errors += 1;
    if (!this.b.err) this.b.err = String(message).slice(0, 200);
  };

  /** Send if anything changed since the last beacon. */
  P.flush = function () {
    this.accrue();
    var b = this.b;
    if (b.tVisible < 1 || b.n >= MAX_SENDS) return;
    b.tTotal = performance.now() - this.t0;
    b.sections = {};
    var read = 0;
    this.secList.forEach(function (s) {
      b.sections[s.k] = { v: Math.round(s.v), f: s.f, r: s.r };
      if (s.r) read += 1;
    });
    var sig = [Math.floor(b.tEngaged / 5000), b.ix.length, b.depth, read, b.errors, Object.keys(b.perf).length].join();
    if (sig === this.sentSig) return;
    this.sentSig = sig;
    b.n += 1;
    var body = JSON.stringify(b, function (k, v) { return typeof v === 'number' && k !== 'dpr' ? Math.round(v) : v; });
    send(body);
  };

  // A plain string body goes out as text/plain: a CORS "simple request", so no preflight.
  function send(body) {
    if (debug) { try { console.debug('[skinmetrics analytics]', ENDPOINT, JSON.parse(body)); } catch (_) {} }
    var ok = false;
    try { ok = !!(navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, body)); } catch (_) {}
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
    document.addEventListener('copy', function () { if (current) current.copy(); });
    addEventListener('error', function (e) {
      var file = (e.filename || '').split('/').pop();
      if (current) current.error(e.message + (file ? ' @' + file + ':' + e.lineno : ''));
    });
    addEventListener('unhandledrejection', function (e) { if (current) current.error('unhandled: ' + String(e.reason)); });
    observePerf();
  }

  function observePerf() {
    var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    if (nav) {
      perf.ttfb = nav.responseStart;
      if (nav.loadEventEnd) perf.load = nav.loadEventEnd;
      else addEventListener('load', function () {
        setTimeout(function () {
          var n = performance.getEntriesByType('navigation')[0];
          if (n && n.loadEventEnd) perf.load = n.loadEventEnd;
        });
      }, { once: true });
    }
    function observe(type, cb, extra) {
      try {
        var opts = { type: type, buffered: true };
        for (var k in extra) opts[k] = extra[k];
        new PerformanceObserver(cb).observe(opts);
      } catch (_) { /* entry type not supported */ }
    }
    observe('paint', function (l) {
      l.getEntries().forEach(function (e) { if (e.name === 'first-contentful-paint') perf.fcp = e.startTime; });
    }, {});
    observe('largest-contentful-paint', function (l) {
      var all = l.getEntries();
      var e = all[all.length - 1];
      if (e) perf.lcp = e.startTime;
    }, {});
    var cls = 0;
    observe('layout-shift', function (l) {
      l.getEntries().forEach(function (e) { if (!e.hadRecentInput) cls += e.value; });
      perf.cls = cls * 1000;
    }, {});
    observe('event', function (l) {
      l.getEntries().forEach(function (e) {
        if (!e.interactionId) return;
        if (current) current.interaction(e.duration);
        else perf.inp = Math.max(perf.inp || 0, e.duration);
      });
    }, { durationThreshold: 40 });
  }

  // ---- helpers ---------------------------------------------------------------
  function zeros(n) { var a = []; for (var i = 0; i < n; i++) a.push(0); return a; }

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

  // Must mirror sectionKey() in assets/js/heatmap-bridge.js.
  function sectionKey(el) {
    if (el.tagName === 'FOOTER') return 'footer';
    if (el.id) return el.id;
    var cls = el.classList[0];
    if (cls && cls !== 'section') return cls;
    var h = el.querySelector('h2, h3');
    var text = h ? h.textContent || '' : '';
    return text.toLowerCase().normalize('NFKD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  }

  function label(el) {
    var raw = el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.textContent || el.tagName.toLowerCase();
    return raw.replace(/\s+/g, ' ').trim().slice(0, 60);
  }

  function device() {
    var mq = function (q) { return matchMedia(q).matches; };
    var conn = navigator.connection;
    return {
      vw: Math.round(innerWidth / 50) * 50,
      vh: Math.round(innerHeight / 50) * 50,
      dpr: Math.round(devicePixelRatio * 2) / 2,
      ptr: mq('(pointer: coarse)') ? 'coarse' : mq('(pointer: fine)') ? 'fine' : 'none',
      hover: mq('(hover: hover)') ? 1 : 0,
      motion: mq('(prefers-reduced-motion: reduce)') ? 'reduce' : 'no-preference',
      scheme: mq('(prefers-color-scheme: dark)') ? 'dark' : 'light',
      lang: (navigator.language || '').slice(0, 20),
      net: (conn && conn.effectiveType) || '',
      save: conn && conn.saveData ? 1 : 0,
      orient: innerHeight >= innerWidth ? 'portrait' : 'landscape'
    };
  }

  // Last, so every prototype method above exists. The script is loaded with defer,
  // so the DOM is normally parsed; sections are observed after the first frame.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
