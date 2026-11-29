// Page heatmap for the stats dashboard. The live page (https://skinmetrics.app<path>?hm=1)
// is shown in a scaled-down, scrollable iframe. The site is on another origin than
// this Worker, so the dashboard cannot touch the iframe's DOM. Instead:
//   dashboard -> page : {type:"sm-hm", t:"data", data, layers}   heatmap data and layer switches
//                       {type:"sm-hm", t:"layers", layers}
//                       {type:"sm-hm", t:"scroll", y}             minimap click
//   page -> dashboard : {type:"sm-hm", t:"ready"}                 bridge is listening
//                       {type:"sm-hm", t:"state", h, y, vh, w, path}   page height / scroll
// assets/js/heatmap-bridge.js (on the site) draws the overlay:
//   - attention: avg ms each 2 % slice of the page was on screen (Beacon.att)
//   - clicks: pointer positions stored relative to their section box
//   - labels: reach / read / avg visible time per section
// Both sides check event.origin and event.source before they act on a message.
// Data is filtered by viewport group so each layout gets its own map.

export type HeatGroup = "desktop" | "tablet" | "mobile";
export const HEAT_GROUPS: Record<HeatGroup, { label: string; min: number; max: number; w: number; h: number; scale: number }> = {
  desktop: { label: "Desktop", min: 1024, max: 100_000, w: 1280, h: 800, scale: 0.72 },
  tablet: { label: "Tablet", min: 768, max: 1023, w: 820, h: 1180, scale: 0.5 },
  mobile: { label: "Mobile", min: 0, max: 767, w: 390, h: 844, scale: 0.72 },
};

export function heatGroup(v: string | null): HeatGroup {
  return v === "tablet" || v === "mobile" ? v : "desktop";
}

type Row = Record<string, unknown>;
const n = (r: Row | undefined, k: string) => (r && typeof r[k] === "number" ? (r[k] as number) : 0);

export async function heatmapData(db: D1Database, since: string, path: string, group: HeatGroup) {
  const g = HEAT_GROUPS[group];
  const W = "v.day >= ?1 AND v.path = ?2 AND v.vw BETWEEN ?3 AND ?4";
  const st = (sql: string) => db.prepare(sql).bind(since, path, g.min, g.max);
  const [count, att, clicks, sections, groups] = await db.batch<Row>([
    st(`SELECT COUNT(*) AS n FROM views v WHERE ${W} AND json_type(v.data, '$.att') = 'array'`),
    st(`SELECT CAST(a.key AS INTEGER) AS i, SUM(a.value) AS s FROM views v, json_each(v.data, '$.att') a
        WHERE ${W} GROUP BY i ORDER BY i`),
    st(`SELECT json_extract(i.value, '$.k') AS k, json_extract(i.value, '$.s') AS s,
          json_extract(i.value, '$.x') AS x, json_extract(i.value, '$.y') AS y
        FROM views v, json_each(v.data, '$.ix') i
        WHERE ${W} AND json_extract(i.value, '$.x') IS NOT NULL LIMIT 5000`),
    st(`SELECT s.key AS k, COUNT(*) AS n,
          COALESCE(SUM(json_extract(s.value, '$.f') >= 0), 0) AS reached,
          COALESCE(SUM(json_extract(s.value, '$.r') = 1), 0) AS rd,
          AVG(CASE WHEN json_extract(s.value, '$.f') >= 0 THEN json_extract(s.value, '$.v') END) AS v
        FROM views v, json_each(v.data, '$.sections') s WHERE ${W} GROUP BY k`),
    db
      .prepare(
        `SELECT COALESCE(SUM(vw >= 1024), 0) AS desktop, COALESCE(SUM(vw BETWEEN 768 AND 1023), 0) AS tablet,
          COALESCE(SUM(vw < 768), 0) AS mobile FROM views WHERE day >= ?1 AND path = ?2`,
      )
      .bind(since, path),
  ]);
  const views = n(count.results[0], "n");
  const sums = Array(50).fill(0);
  for (const r of att.results) if (n(r, "i") >= 0 && n(r, "i") < 50) sums[n(r, "i")] = n(r, "s");
  const avg = sums.map((s) => (views ? Math.round(s / views) : 0));
  return {
    path,
    group,
    views,
    counts: { desktop: n(groups.results[0], "desktop"), tablet: n(groups.results[0], "tablet"), mobile: n(groups.results[0], "mobile") },
    att: { v: avg, max: Math.max(0, ...avg) },
    clicks: clicks.results.map((r) => ({ k: String(r.k ?? ""), s: String(r.s ?? ""), x: n(r, "x"), y: n(r, "y") })),
    sections: sections.results.map((r) => ({
      k: String(r.k ?? ""),
      reached: n(r, "n") ? n(r, "reached") / n(r, "n") : 0,
      read: n(r, "n") ? n(r, "rd") / n(r, "n") : 0,
      avgMs: n(r, "v"),
    })),
  };
}

export type HeatData = Awaited<ReturnType<typeof heatmapData>>;

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function heatmapSection(d: HeatData, days: number, pages: string[], nonce: string, site: string): string {
  const g = HEAT_GROUPS[d.group];
  const link = (path: string, group: HeatGroup) =>
    `?days=${days}&amp;path=${encodeURIComponent(path)}&amp;hm=${group}#heatmap`;
  const groups = (Object.keys(HEAT_GROUPS) as HeatGroup[])
    .map(
      (k) =>
        `<a class="${k === d.group ? "on" : ""}" href="${link(d.path, k)}">${HEAT_GROUPS[k].label} <small>${d.counts[k]}</small></a>`,
    )
    .join("");
  const pageLinks = Array.from(new Set(["/", d.path, ...pages]))
    .slice(0, 12)
    .map((p) => `<a class="${p === d.path ? "on" : ""}" href="${link(p, d.group)}"><code>${esc(p)}</code></a>`)
    .join("");
  const fw = Math.round(g.w * g.scale);
  const fh = Math.round(g.h * g.scale);
  // The iframe src is always <site origin> + path + ?hm=1 (hm=1 arms the bridge on the page).
  let src = site + "/?hm=1";
  try {
    const u = new URL(d.path, site);
    if (u.origin === site) {
      u.searchParams.set("hm", "1");
      src = u.href;
    }
  } catch {}
  const json = JSON.stringify({ ...d, site }).replace(/</g, "\\u003c");
  const empty = d.views === 0 ? `<p class="note">No ${g.label.toLowerCase()} views with heatmap data in this range yet.</p>` : "";
  return `<div class="hm">
  <div class="hm-bar"><div class="pill">${groups}</div><div class="pill">${pageLinks}</div>
    <div class="hm-layers"><label><input type="checkbox" data-layer="att" checked> Attention</label>
    <label><input type="checkbox" data-layer="clk" checked> Clicks</label>
    <label><input type="checkbox" data-layer="lab" checked> Labels</label></div></div>
  ${empty}
  <p class="note" id="hm-warn" hidden>The preview did not answer. It needs the live site with assets/js/heatmap-bridge.js deployed, and the page must not redirect to another path.</p>
  <div class="hm-stage">
    <div class="hm-frame" style="width:${fw}px;height:${fh}px">
      <iframe id="hm-iframe" title="Page preview" src="${esc(src)}" width="${g.w}" height="${g.h}"
        style="width:${g.w}px;height:${g.h}px;transform:scale(${g.scale})"></iframe>
    </div>
    <div class="hm-mini" style="height:${fh}px" title="Whole page — click to jump"><canvas id="hm-mini"></canvas><div id="hm-vp"></div></div>
    <div class="hm-legend"><div class="hm-scale"></div><div class="hm-sl"><span>most time</span><span>least</span></div>
      <p>${d.views} ${g.label.toLowerCase()} view${d.views === 1 ? "" : "s"}<br>${d.clicks.length} click${d.clicks.length === 1 ? "" : "s"} with position</p>
      <p class="muted">Rendered live at ${g.w}×${g.h}. Scroll inside the preview. Attention = average time each slice of the page was on screen. Click dots are placed relative to their section, so they stay correct across screen sizes.</p></div>
  </div>
  <script type="application/json" id="hm-data">${json}</script>
  <script nonce="${nonce}">${HM_JS}</script>
</div>`;
}

export const HEAT_CSS = `
.hm-bar{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;margin-bottom:12px}
.pill{display:flex;flex-wrap:wrap;gap:6px}
.pill a{padding:2px 10px;border:1px solid var(--line);border-radius:999px;color:var(--fg);font-size:13px}
.pill a small{color:var(--mut)}
.pill a.on{background:var(--acc);border-color:var(--acc);color:#04101c;font-weight:600}.pill a.on small{color:#04101c}
.hm-layers{display:flex;gap:14px;color:var(--mut);font-size:13px}
.hm-stage{display:flex;gap:14px;align-items:flex-start;flex-wrap:wrap}
.hm-frame{position:relative;overflow:hidden;border:1px solid var(--line);border-radius:10px;background:#000;flex:none}
.hm-frame iframe{position:absolute;left:0;top:0;border:0;transform-origin:0 0}
.hm-mini{position:relative;width:22px;border:1px solid var(--line);border-radius:6px;overflow:hidden;cursor:pointer;background:#111823;flex:none}
.hm-mini canvas{width:100%;height:100%;display:block}
#hm-vp{position:absolute;left:0;right:0;border:2px solid #fff;border-radius:3px;box-shadow:0 0 0 9999px rgba(0,0,0,.25);pointer-events:none}
.hm-legend{max-width:220px;font-size:13px}
.hm-scale{height:12px;border-radius:6px;background:linear-gradient(90deg,#ff1e1e,#ff8c00,#ffe600,#00dcc8,#285aff)}
.hm-sl{display:flex;justify-content:space-between;color:var(--mut);font-size:11px;margin:2px 0 10px}
`;

// Client script for the dashboard page (runs under a CSP nonce). It only relays
// data to the bridge on the site and draws the minimap; the overlay itself is
// drawn by assets/js/heatmap-bridge.js.
const HM_JS = String.raw`(function(){
var D=JSON.parse(document.getElementById('hm-data').textContent);
var ORIGIN=D.site;
var f=document.getElementById('hm-iframe'),mini=document.getElementById('hm-mini'),vp=document.getElementById('hm-vp'),warn=document.getElementById('hm-warn');
var on={att:true,clk:true,lab:true};
var S={h:0,y:0,vh:0,ok:false};
var STOPS=[[0,[40,90,255]],[0.35,[0,220,200]],[0.6,[255,230,0]],[0.8,[255,140,0]],[1,[255,30,30]]];
function pal(t){t=Math.max(0,Math.min(1,t));for(var i=1;i<STOPS.length;i++){if(t<=STOPS[i][0]){var a=STOPS[i-1],b=STOPS[i],u=(t-a[0])/(b[0]-a[0]);return [0,1,2].map(function(j){return Math.round(a[1][j]+(b[1][j]-a[1][j])*u)})}}return STOPS[4][1]}
function send(m){m.type='sm-hm';try{f.contentWindow.postMessage(m,ORIGIN)}catch(e){}}
function sendData(){send({t:'data',data:{path:D.path,att:D.att,clicks:D.clicks,sections:D.sections},layers:on})}
function drawMini(){
  var box=mini.parentNode,mh=box.clientHeight;mini.width=22;mini.height=mh;
  var g=mini.getContext('2d');g.clearRect(0,0,22,mh);
  if(D.att.max>0){var gr=g.createLinearGradient(0,0,0,mh),n=D.att.v.length;
    for(var i=0;i<n;i++){var p=pal(D.att.v[i]/D.att.max);gr.addColorStop((i+0.5)/n,'rgb('+p.join(',')+')')}
    g.fillStyle=gr;g.fillRect(0,0,22,mh)}
  view()}
function view(){var mh=mini.parentNode.clientHeight;if(!S.h)return;vp.style.top=(S.y/S.h*mh)+'px';vp.style.height=Math.max(6,S.vh/S.h*mh)+'px'}
window.addEventListener('message',function(e){
  if(e.origin!==ORIGIN||e.source!==f.contentWindow)return;
  var m=e.data;if(!m||m.type!=='sm-hm')return;
  if(m.t==='ready'){S.ok=true;warn.hidden=true;sendData()}
  else if(m.t==='state'&&typeof m.h==='number'){S.ok=true;warn.hidden=true;S.h=Math.max(1,m.h);S.y=+m.y||0;S.vh=+m.vh||0;
    if(m.path&&m.path!==D.path){warn.hidden=false;warn.textContent='The preview shows '+m.path+' instead of '+D.path+' (the page redirected). Data is for '+D.path+'.'}
    drawMini()}
});
mini.parentNode.addEventListener('click',function(e){if(!S.h)return;var r=mini.parentNode.getBoundingClientRect();send({t:'scroll',y:(e.clientY-r.top)/r.height*S.h-S.vh/2})});
document.querySelectorAll('[data-layer]').forEach(function(cb){cb.addEventListener('change',function(){on[cb.getAttribute('data-layer')]=cb.checked;send({t:'layers',layers:on})})});
f.addEventListener('load',function(){sendData()});
setTimeout(function(){if(!S.ok)warn.hidden=false},8000);
})();`;
