/* Heatmap bridge for the private stats dashboard.
 *
 * The dashboard (the analytics Worker, another origin) shows this page in an iframe
 * as https://skinmetrics.app<path>?hm=1 and cannot reach into its DOM. This script
 * therefore draws the overlay itself from data the dashboard sends via postMessage:
 *   - attention: a colour band per 2 % slice of the page (avg time on screen)
 *   - clicks: heat dots, placed relative to their section box
 *   - labels: reach / read / avg visible time per section
 * and reports page height and scroll position back, so the dashboard's minimap and
 * click-to-scroll work.
 *
 * It does nothing unless the page is framed AND has ?hm=1. It only accepts messages
 * from the Worker origin(s) below, sent by the parent window, and it only renders what
 * it is given (no network access, no storage). analytics.js is off in this mode.
 * Plain script, no modules, ES2017. Wire description: analytics-worker/src/heatmap.ts.
 */
(function () {
  'use strict';
  // Origin(s) allowed to drive the overlay. Change with the Worker's address.
  var PARENT_ORIGINS = ['https://skinmetrics-site.contact-qsystems.workers.dev'];
  var SECTION_SELECTOR = 'main > section, main > article > section, body > footer'; // keep in sync with analytics.js

  if (window.top === window.self) return;
  if (!/[?&]hm=1(?:&|$)/.test(location.search)) return;
  if (window.__smHeatmapBridge) return;
  window.__smHeatmapBridge = true;

  var data = null;
  var layers = { att: true, clk: true, lab: true };
  var overlay = null;
  var timer = 0;

  var STOPS = [[0, [40, 90, 255]], [0.35, [0, 220, 200]], [0.6, [255, 230, 0]], [0.8, [255, 140, 0]], [1, [255, 30, 30]]];
  function pal(t) {
    t = Math.max(0, Math.min(1, t));
    for (var i = 1; i < STOPS.length; i++) {
      if (t <= STOPS[i][0]) {
        var a = STOPS[i - 1], b = STOPS[i], u = (t - a[0]) / (b[0] - a[0]);
        return [0, 1, 2].map(function (j) { return Math.round(a[1][j] + (b[1][j] - a[1][j]) * u); });
      }
    }
    return STOPS[4][1];
  }

  // Must mirror sectionKey() in assets/js/analytics.js.
  function key(el) {
    if (el.tagName === 'FOOTER') return 'footer';
    if (el.id) return el.id;
    var c = el.classList[0];
    if (c && c !== 'section') return c;
    var h = el.querySelector('h2, h3');
    h = h ? h.textContent || '' : '';
    return h.toLowerCase().normalize('NFKD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  }
  function sections() {
    var out = {}, seen = {}, n = 0;
    Array.prototype.forEach.call(document.querySelectorAll(SECTION_SELECTOR), function (el) {
      if (!el.getClientRects().length) return;
      var k = key(el);
      if (!k || seen[k]) k = (k || 'section') + '-' + n;
      seen[k] = 1;
      n += 1;
      out[k] = el;
    });
    return out;
  }

  // ---- talking to the dashboard ------------------------------------------
  function post(msg) {
    msg.type = 'sm-hm';
    PARENT_ORIGINS.forEach(function (origin) {
      try { window.parent.postMessage(msg, origin); } catch (_) { /* parent not at that origin */ }
    });
  }
  function pageHeight() { return Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0); }
  function reportState() {
    post({
      t: 'state',
      h: pageHeight(),
      y: window.pageYOffset || 0,
      vh: window.innerHeight,
      w: document.documentElement.clientWidth,
      path: location.pathname.replace(/\/index\.html$/, '/')
    });
  }

  window.addEventListener('message', function (e) {
    if (PARENT_ORIGINS.indexOf(e.origin) < 0 || e.source !== window.parent) return;
    var m = e.data;
    if (!m || m.type !== 'sm-hm') return;
    if (m.t === 'data' && m.data && typeof m.data === 'object') {
      data = clean(m.data);
      if (m.layers) layers = pickLayers(m.layers);
      later();
    } else if (m.t === 'layers' && m.layers) {
      layers = pickLayers(m.layers);
      draw();
    } else if (m.t === 'scroll' && typeof m.y === 'number' && isFinite(m.y)) {
      // 'instant' beats the site's scroll-behavior:smooth, so the minimap jump is immediate.
      window.scrollTo({ top: Math.max(0, m.y), left: 0, behavior: 'instant' });
    }
  });

  function pickLayers(l) { return { att: l.att !== false, clk: l.clk !== false, lab: l.lab !== false }; }

  /** Take only the shapes and numbers the overlay needs; everything else is dropped. */
  function clean(d) {
    var num = function (x) { return typeof x === 'number' && isFinite(x) ? x : 0; };
    var att = d.att && Array.isArray(d.att.v) ? d.att.v.slice(0, 200).map(num) : [];
    return {
      att: { v: att, max: num(d.att && d.att.max) },
      clicks: (Array.isArray(d.clicks) ? d.clicks.slice(0, 5000) : []).map(function (c) {
        return { s: String(c && c.s || '').slice(0, 60), x: num(c && c.x), y: num(c && c.y) };
      }),
      sections: (Array.isArray(d.sections) ? d.sections.slice(0, 60) : []).map(function (s) {
        return { k: String(s && s.k || '').slice(0, 60), reached: num(s && s.reached), read: num(s && s.read), avgMs: num(s && s.avgMs) };
      })
    };
  }

  // ---- drawing --------------------------------------------------------------
  function gradientCss(alpha) {
    var n = data.att.v.length, stops = [];
    for (var i = 0; i < n; i++) {
      var t = data.att.max ? data.att.v[i] / data.att.max : 0, p = pal(t);
      stops.push('rgba(' + p.join(',') + ',' + (alpha ? (0.12 + 0.55 * t).toFixed(3) : 1) + ') ' + ((i + 0.5) / n * 100).toFixed(2) + '%');
    }
    return 'linear-gradient(to bottom,' + stops.join(',') + ')';
  }

  function draw() {
    if (!data || !document.body) { reportState(); return; }
    var H = pageHeight(), W = document.documentElement.clientWidth;
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = '__hm';
      overlay.setAttribute('aria-hidden', 'true');
      document.documentElement.appendChild(overlay);
    }
    overlay.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:' + H + 'px;pointer-events:none;z-index:2147483647';
    overlay.innerHTML = '';

    if (layers.att && data.att.max > 0) {
      var band = document.createElement('div');
      band.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;background:' + gradientCss(true);
      overlay.appendChild(band);
    }

    var secs = sections(), sx = window.pageXOffset, sy = window.pageYOffset;
    function box(k) {
      var el = secs[k];
      if (!el) return null;
      var r = el.getBoundingClientRect();
      return { x: r.left + sx, y: r.top + sy, w: r.width, h: r.height };
    }

    if (layers.clk && data.clicks.length) {
      // Keep the canvas under ~8 M pixels (Safari limit is 16.7 M).
      var k = Math.min(1, Math.sqrt(8e6 / Math.max(1, W * H)));
      var cw = Math.max(1, Math.round(W * k)), ch = Math.max(1, Math.round(H * k));
      var cv = document.createElement('canvas');
      cv.width = cw; cv.height = ch;
      cv.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%';
      var g = cv.getContext('2d'), R = Math.max(16, W / 45) * k;
      data.clicks.forEach(function (p) {
        var b = box(p.s);
        if (!b) return;
        var x = (b.x + b.w * p.x / 1000) * k, y = (b.y + b.h * p.y / 1000) * k;
        var rg = g.createRadialGradient(x, y, 0, x, y, R);
        rg.addColorStop(0, 'rgba(0,0,0,0.5)');
        rg.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = rg;
        g.fillRect(x - R, y - R, 2 * R, 2 * R);
      });
      var img = g.getImageData(0, 0, cw, ch), d = img.data;
      for (var i = 3; i < d.length; i += 4) {
        var a = d[i];
        if (!a) continue;
        var p2 = pal(Math.min(1, a / 180));
        d[i - 3] = p2[0]; d[i - 2] = p2[1]; d[i - 1] = p2[2]; d[i] = Math.min(235, 70 + a);
      }
      g.putImageData(img, 0, 0);
      overlay.appendChild(cv);
    }

    if (layers.lab) {
      data.sections.forEach(function (s) {
        var b = box(s.k);
        if (!b) return;
        var t = document.createElement('div'), p = pal(s.reached);
        t.textContent = s.k + '  ·  ' + Math.round(s.reached * 100) + '% reached  ·  ' + Math.round(s.read * 100) + '% read  ·  ' + (s.avgMs / 1000).toFixed(1) + ' s';
        t.style.cssText = 'position:absolute;left:' + (b.x + 12) + 'px;top:' + (b.y + 10) + 'px;background:rgba(8,11,16,.88);color:#fff;font:600 ' + (W < 600 ? 13 : 18) + 'px/1.3 system-ui,sans-serif;padding:6px 10px;border-radius:6px;border-left:5px solid rgb(' + p.join(',') + ');white-space:nowrap;letter-spacing:0;text-transform:none';
        overlay.appendChild(t);
      });
    }
    reportState();
  }

  function later() { clearTimeout(timer); timer = setTimeout(draw, 250); }

  // ---- lifecycle ---------------------------------------------------------------
  // The preview is read-only: no link or button may navigate or change the layout.
  document.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); }, true);
  window.addEventListener('scroll', reportState, { passive: true });
  window.addEventListener('resize', later);
  window.addEventListener('load', later);
  try { new ResizeObserver(later).observe(document.documentElement); } catch (_) { /* older browser: load + resize suffice */ }

  function hello() { post({ t: 'ready' }); reportState(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hello);
  else hello();
})();
