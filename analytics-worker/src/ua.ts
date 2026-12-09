// Minimal user-agent classification. Only the derived family/major
// version/device class is stored, never the raw string.
export type UA = { browser: string; ver: number; os: string; device: string };

const BOT =
  /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|embedly|python|curl|wget|httpclient|axios|node-fetch|go-http|java\/|phantom|puppeteer|playwright|selenium|monitor|uptime|pingdom|gtmetrix/i;

export function isBot(ua: string): boolean {
  return !ua || BOT.test(ua);
}

export function parseUA(ua: string): UA {
  const pick = (re: RegExp) => {
    const m = ua.match(re);
    return m ? parseInt(m[1], 10) || 0 : 0;
  };
  let browser = "Other";
  let ver = 0;
  if (/Edg(e|A|iOS)?\//.test(ua)) [browser, ver] = ["Edge", pick(/Edg(?:e|A|iOS)?\/(\d+)/)];
  else if (/OPR\/|Opera/.test(ua)) [browser, ver] = ["Opera", pick(/OPR\/(\d+)/)];
  else if (/SamsungBrowser\//.test(ua)) [browser, ver] = ["Samsung Internet", pick(/SamsungBrowser\/(\d+)/)];
  else if (/Firefox\/|FxiOS\//.test(ua)) [browser, ver] = ["Firefox", pick(/(?:Firefox|FxiOS)\/(\d+)/)];
  else if (/CriOS\/|Chrome\//.test(ua)) [browser, ver] = ["Chrome", pick(/(?:CriOS|Chrome)\/(\d+)/)];
  else if (/Safari\//.test(ua) && /Version\//.test(ua)) [browser, ver] = ["Safari", pick(/Version\/(\d+)/)];
  if (/FBAN|FBAV|Instagram|LinkedInApp|Twitter|Line\//.test(ua)) browser = "In-app " + browser;

  let os = "Other";
  if (/iPhone|iPad|iPod/.test(ua)) os = "iOS";
  else if (/Android/.test(ua)) os = "Android";
  else if (/Windows/.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/.test(ua)) os = "macOS";
  else if (/CrOS/.test(ua)) os = "ChromeOS";
  else if (/Linux/.test(ua)) os = "Linux";

  let device = "desktop";
  if (/iPad|Tablet|Android(?!.*Mobile)/.test(ua)) device = "tablet";
  else if (/Mobi|iPhone|iPod|Android/.test(ua)) device = "mobile";
  return { browser, ver, os, device };
}
