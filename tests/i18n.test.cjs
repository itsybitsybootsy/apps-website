const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const catalogSource = fs.readFileSync(path.join(root,'assets/js/locales.js'),'utf8');
const runtime = fs.readFileSync(path.join(root,'assets/js/i18n.js'),'utf8');
const page = fs.readFileSync(path.join(root,'index.html'),'utf8');
const container = {window:{}};
vm.runInNewContext(catalogSource,container);
const catalog=container.window.SkinmetricsCatalog;
const schema=JSON.parse(fs.readFileSync(path.join(root,'assets/i18n/schema.json'),'utf8'));
const keys=Object.keys(catalog.locales.en).sort();
for(const language of catalog.languages){
  assert.deepEqual(Object.keys(catalog.locales[language.code]).sort(),keys,language.code);
  for(const value of Object.values(catalog.locales[language.code]))assert(value.trim());
  const locale=JSON.parse(fs.readFileSync(path.join(root,'assets/i18n',`${language.code}.json`),'utf8'));
  for (const [section,names] of Object.entries(schema)) {
    for (const [index,name] of names.entries()) {
      assert.equal(catalog.locales[language.code][`${section}.${name}`],locale[section][index],`${language.code}: rebuild locales.js after copy changes`);
    }
  }
  for(const badge of [language.apple,language.play].filter(Boolean))assert(fs.existsSync(path.join(root,badge)),badge);
}
for(const [,key] of page.matchAll(/data-i18n(?:-aria-label|-alt|-content|-placeholder)?="([^"]+)"/g))assert(keys.includes(key),key);
assert.equal((page.match(/data-language-open/g)||[]).length,3,'menu, mobile label and footer');
assert(!page.includes('data-language-search'),'language picker stays search-free');
assert(page.includes('<dialog id="language-dialog"'));
assert(!page.includes('data-language-picker'));
assert(page.includes('assets/css/i18n.css?v=64'));
assert(page.includes('assets/css/hero6.css?v=24'));
assert(page.includes('assets/js/hero6.js?v=15'));
assert(page.indexOf('assets/js/i18n.js')<page.indexOf('assets/js/mobile-story.js'));
console.log('PASS all '+catalog.languages.length+' catalogues are complete; labels, assets and all three controls are wired');

const languagePaths = Array.from(catalog.languages, ({code}) => [code, code === 'de' ? '/' : `/${code.toLowerCase()}/`]);
const guidePaths = {de:'/ratgeber/', en:'/en/guides/', sv:'/sv/hudtypstest/', pl:'/pl/test-typu-cery/', da:'/da/hudtypetest/'};
const skinCheckPaths = {...guidePaths, de:'/ratgeber/hauttyp-bestimmen/', en:'/en/guides/find-your-skin-type/'};
for (const [locale, href] of languagePaths) {
  const html = fs.readFileSync(path.join(root, href.slice(1), 'index.html'), 'utf8');
  const actual = [...html.matchAll(/<a\b[^>]*\bdata-language="([^"]+)"[^>]*>/g)].map(([tag, code]) => [code, tag.match(/\bhref="([^"]+)"/)?.[1]]);
  assert.deepEqual(actual, languagePaths, `${href} links to every canonical language URL in the initial HTML`);
  const guides = [...html.matchAll(/<a\b[^>]*\bdata-guides-link\b[^>]*>/g)].map(([tag]) => tag.match(/\bhref="([^"]+)"/)?.[1]);
  const guide = guidePaths[locale] || guidePaths.en;
  assert.deepEqual(guides, [skinCheckPaths[locale] || guide, guide], `${href} links to its available test and guide in the initial HTML`);
  const legalLinks = [...html.matchAll(/<a\b[^>]*\bdata-legal-de="[^"]+"[^>]*>/g)].map(([tag]) => tag.match(/\shref="([^"]+)"/)?.[1]);
  const privacy = locale === 'de' ? '/legal/datenschutz.html' : '/legal/privacy-en.html';
  const terms = locale === 'de' ? '/legal/agb.html' : '/legal/terms-en.html';
  const support = locale === 'de' ? '/legal/support.html' : '/legal/support.html#english';
  assert.deepEqual(legalLinks, [privacy, privacy, terms, privacy, privacy+'#ki', support, privacy, terms]);
  if (!guidePaths[locale]) assert(html.includes('<span lang="en">(English)</span>'), `${href} identifies the English fallback`);
  const {analysisGuide, browserTools:tools} = catalog.languages.find(language => language.code === locale);
  const analysisPath = html.match(/<p id="analysis-guide-link"><a href="([^"]+)"/)?.[1];
  assert.equal(analysisPath, analysisGuide?.href, `${href} links to its localized analysis example`);
  const toolSection = html.match(/<section\b[^>]*id="browser-tools"[\s\S]*?<\/section>/)?.[0];
  assert.equal(Boolean(toolSection), Boolean(tools), `${href} shows the tools available in its language`);
  if (tools) assert.deepEqual([...toolSection.matchAll(/<a href="([^"]+)"/g)].map(([,path])=>path),
    Array.from(tools.links, link => link.href));
}
console.log('PASS every language page includes crawlable language links and its available guide');

function setup({languages=['en-US'],saved=null,url='https://skinmetrics.example/?ref=test#fragen',blocked=false,pinned=null,userAgent='Mozilla/5.0 (Macintosh) Safari/605.1.15'}={}){
  const store=new Map(saved?[['skinmetrics.language',saved]]:[]),events=new Map();
  const currentLabels=[{textContent:''}];
  const guideLinks=[true,false].map(isSkinCheck=>({
    hasAttribute(name){return isSkinCheck && name==='data-skin-check-link';},
    set textContent(value){this.label=value;},
    append(element){this.label+=element.textContent;}
  }));
  const icon={},text={nodeType:3,nodeValue:'Datenschutz '};
  const labelled={childNodes:[text],children:[icon],getAttribute(n){return n==='data-i18n'?'nav.privacy':null;},setAttribute(){}};
  const aria={attrs:{'data-i18n-aria-label':'nav.closeMenu'},childNodes:[],children:[],getAttribute(n){return this.attrs[n]||null;},setAttribute(n,v){this.attrs[n]=v;}};
  const images=[{},{}],play=[{}];
  const toolHeading={},toolLinks=[{},{},{}];
  const toolsSection={querySelector(){return toolHeading;},querySelectorAll(){return toolLinks;}};
  const analysisLink={},analysisSection={querySelector(){return analysisLink;}};
  const legalLink={getAttribute(name){return name==='data-legal-de'?'/legal/datenschutz.html#ki':'/legal/privacy-en.html#ki';}};
  const document={documentElement:{classList:{add(){}},lang:'de',dir:'ltr',getAttribute(n){return n==='data-static-locale'?(pinned||null):null;}},createElement:()=>({}),
    getElementById(id){return {'browser-tools':toolsSection,'analysis-guide-link':analysisSection}[id] || null;},
    querySelectorAll(s){return s==='[data-language-current]'?currentLabels:s==='[data-guides-link]'?guideLinks:s==='a[data-legal-de][data-legal-en]'?[legalLink]:s==='.store-badge img'?images:s==='.play-store-badge img'?play:[labelled,aria];},dispatchEvent(e){this.lastEvent=e;}};
  const window={SkinmetricsCatalog:catalog,location:{href:url},history:{replaceState(a,b,u){window.location.href=u;}},addEventListener:(n,f)=>events.set(n,f)};
  const navigator={languages,language:languages[0],userAgent};
  const localStorage={getItem(k){if(blocked)throw Error('blocked');return store.get(k)||null;},setItem(k,v){if(blocked)throw Error('blocked');store.set(k,v);},removeItem(k){if(blocked)throw Error('blocked');store.delete(k);}};
  vm.runInNewContext(runtime,{window,document,navigator,localStorage,URL,CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail;}}});
  return {window,document,navigator,store,currentLabels,guideLinks,events,images,play,text,icon,labelled,aria,analysisSection,analysisLink,legalLink,toolsSection,toolHeading,toolLinks,api:window.SkinmetricsI18n};
}
{
  const t=setup({languages:['sv-SE']});
  assert.deepEqual(t.guideLinks.map(link=>link.href), [guidePaths.sv, guidePaths.sv]);
  assert.equal(t.guideLinks[0].label,'Snabbt hudtypstest');
  assert.equal(t.analysisLink.href,'/sv/hudanalys-online/');
  t.api.select('pl', true);
  assert.deepEqual(t.guideLinks.map(link=>link.href), [guidePaths.pl, guidePaths.pl]);
  assert.equal(t.toolsSection.hidden,false);
  assert.equal(t.analysisLink.href,'/pl/analiza-skory-online/');
  assert.equal(t.toolHeading.textContent,'Bezpłatne narzędzia do pielęgnacji');
  assert(t.toolLinks.every(link=>link.href.startsWith('/pl/')));
  t.api.select('da', true);
  assert.deepEqual(t.guideLinks.map(link=>link.href), [guidePaths.da, guidePaths.da]);
  assert.equal(t.guideLinks[0].label,'Hurtig hudtypetest');
  assert.equal(t.analysisLink.href,'/da/digital-hudanalyse/');
  assert.equal(t.toolsSection.hidden,true);
  t.api.select('es', true);
  assert.deepEqual(t.guideLinks.map(link=>link.href), [guidePaths.en, guidePaths.en]);
  assert.equal(t.guideLinks[0].label,catalog.locales.es['nav.guides']+' (English)');
  assert.equal(t.analysisSection.hidden,true);
  t.api.select('en', true);
  assert.deepEqual(t.guideLinks.map(link=>link.href), [skinCheckPaths.en, guidePaths.en]);
  assert.equal(t.guideLinks[0].label,'Quick skin type self-check');
  assert.equal(t.analysisSection.hidden,false);
  assert.equal(t.analysisLink.href,'/en/guides/ai-skin-analysis-app/');
  assert.equal(t.legalLink.href,'/legal/privacy-en.html#ki');
  t.api.select('de', true);
  assert.equal(t.legalLink.href,'/legal/datenschutz.html#ki');
  console.log('PASS language changes show the local test and guide or identify the English fallback');
}
{
  const t=setup({languages:['zz-ZZ','fr-CA']});assert.equal(t.api.getLocale(),'fr');
  assert.equal(t.document.documentElement.lang,'fr');assert.equal(t.document.documentElement.dir,'ltr');
  assert.equal(t.text.nodeValue,catalog.locales.fr['nav.privacy']+' ');assert.equal(t.labelled.children[0],t.icon);
  assert.equal(t.aria.attrs['aria-label'],catalog.locales.fr['nav.closeMenu']);
  assert(t.images[0].src.endsWith('app-store-fr.svg'));
  console.log('PASS browser language negotiation, regional matching, translated accessibility and intact nested icons');
}
{
  const t=setup({languages:['en-US'],saved:'de',url:'https://skinmetrics.example/?lang=es&ref=test#fragen'});
  assert.equal(t.api.getLocale(),'es','explicit links override saved preferences');
  t.api.select('fr',true);
  assert.equal(t.store.get('skinmetrics.language'),'fr');assert.equal(t.api.getChoice(),'fr');assert.equal(t.currentLabels[0].textContent,'Français');
  const url=new URL(t.window.location.href);assert.equal(url.searchParams.get('lang'),'fr');assert.equal(url.searchParams.get('ref'),'test');assert.equal(url.hash,'#fragen');
  const reloaded=setup({languages:['en-US'],saved:t.store.get('skinmetrics.language'),url:t.window.location.href});assert.equal(reloaded.api.getLocale(),'fr');
  t.api.select('auto',true);assert.equal(t.api.getLocale(),'en');
  assert(!t.store.has('skinmetrics.language'));assert(!new URL(t.window.location.href).searchParams.has('lang'));assert.equal(t.api.getChoice(),'auto');
  t.navigator.languages=['it-IT'];t.events.get('languagechange')();assert.equal(t.api.getLocale(),'it');
  console.log('PASS menu selection persists, synchronises all controls and can return to automatic language detection');
}
{
  const t=setup({languages:['ar-EG'],blocked:true,url:'file:///Users/example/index.html'});
  assert.equal(t.api.getLocale(),'ar');assert.equal(t.document.documentElement.dir,'rtl');
  t.api.select('he',true);assert.equal(t.document.documentElement.dir,'rtl');
  t.api.select('de',true);assert.equal(t.document.documentElement.dir,'ltr');
  assert.equal(t.api.resolve('pt_BR'),'pt-BR');assert.equal(t.api.resolve('iw-IL'),'he');
  assert.equal(t.api.resolve('../../bad-script'),null);
  assert.equal(t.api.resolve('constructor'),null);
  console.log('PASS RTL switching, native language aliases and blocked storage/file URL handling');
}
{
  const t=setup({languages:['de-DE'],saved:'fr',pinned:'en',url:'https://skinmetrics.example/en/'});
  assert.equal(t.api.getLocale(),'en');assert.equal(t.document.documentElement.lang,'en');
  t.api.select('pt-BR',true);assert.equal(t.window.location.href,'/pt-br/');assert.equal(t.store.get('skinmetrics.language'),'pt-BR');
  t.api.select('auto',true);assert.equal(t.window.location.href,'/');
  t.api.select('de',true);assert.equal(t.window.location.href,'/','German lives at the root URL, not /de/');
  console.log('PASS pinned per-language pages ignore saved language and navigate to the chosen language URL');
}
{
  const googlebot='Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
  const bot=setup({languages:['en-US'],userAgent:googlebot,url:'https://skinmetrics.example/?lang=fr'});
  assert.equal(bot.api.getLocale(),'de','crawlers see the German root page they index');
  const pinnedBot=setup({languages:['en-US'],userAgent:googlebot,pinned:'fr',url:'https://skinmetrics.example/fr/'});
  assert.equal(pinnedBot.api.getLocale(),'fr','language pages keep their own language for crawlers');
  const person=setup({languages:['en-US'],userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'});
  assert.equal(person.api.getLocale(),'en','people still get their browser language on the root page');
  console.log('PASS crawlers render the root page in German; people keep automatic language detection');
}
console.log('Internationalisation checks passed.');
