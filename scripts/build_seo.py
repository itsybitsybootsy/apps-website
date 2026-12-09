#!/usr/bin/env python3
"""Generate the SEO layer: per-language static pages, sitemap.xml and robots.txt.

Run after scripts/build_locales.py (it reads assets/js/locales.js):
    python3 scripts/build_locales.py && python3 scripts/build_seo.py

- index.html stays the hand-edited source (German text, auto-detects language in JS).
  This script refreshes its SEO metadata and language links between their markers.
- /<lang>/index.html are fully translated copies of index.html so search engines
  see real text and can index every language under its own URL.
- German lives at the root URL only. /de/ is a redirect stub to / so Google does not
  see two identical German pages competing for the same queries.
Requires beautifulsoup4 (build-time only; the published site needs no build step).
"""
from pathlib import Path
import datetime
import json
import re
import subprocess
from bs4 import BeautifulSoup, NavigableString
from build_guides import (LANG as GUIDE_LOCALES, PHOTO_COMPARE, SRC as GUIDE_SOURCE, NOINDEX_PATHS,
                          STORE_URL, LAUNCHED, APP_FREE, app_id, page_dates, parse)

ROOT = Path(__file__).resolve().parents[1]
SITE = 'https://skinmetrics.app'
OG_IMAGE = SITE + '/assets/img/og.jpg'
LOGO = SITE + '/assets/img/app-icon.png'
ROOT_LOCALE = 'de'  # language of the hand-edited index.html served at /
BRAND_ALIASES = ['Skin Metrics', 'SkinMetrics']  # how people actually type the brand
SCREENSHOTS = [SITE + '/assets/img/product/' + name for name in
               ('today-iphone17.webp', 'routine-iphone17.webp', 'progress-iphone17.webp')]
# Legal pages and support.html stay index,follow but are not listed in the sitemap.
# Only scan hub folders. Guides directly under a localized homepage are added from source below.
GUIDE_DIRS = {locale['base'].strip('/') for locale in GUIDE_LOCALES.values() if locale['base'] != locale['cta_href']}
GUIDE_DIRS.update(tool['path'].strip('/') for tool in PHOTO_COMPARE.values())
# Repo folders GitHub Pages also serves but that are not part of the site.
PRIVATE_DIRS = ['/scripts/', '/tests/', '/tools/', '/analytics-worker/']
START, END = '<!-- seo:start -->', '<!-- seo:end -->'
LANGUAGE_LINKS_START = '<!-- language-links:start -->'
LANGUAGE_LINKS_END = '<!-- language-links:end -->'
TOOLS_START, TOOLS_END = '<!-- browser-tools:start -->', '<!-- browser-tools:end -->'
OG_LOCALE = {
    'de': 'de_DE', 'en': 'en_US', 'fr': 'fr_FR', 'es': 'es_ES', 'it': 'it_IT',
    'pt-BR': 'pt_BR', 'nl': 'nl_NL', 'sv': 'sv_SE', 'da': 'da_DK', 'pl': 'pl_PL',
    'cs': 'cs_CZ', 'hu': 'hu_HU', 'ro': 'ro_RO', 'ru': 'ru_RU', 'uk': 'uk_UA',
    'tr': 'tr_TR', 'ar': 'ar_AR', 'he': 'he_IL', 'hi': 'hi_IN'}


def load_catalog():
    text = (ROOT / 'assets/js/locales.js').read_text()
    return json.loads(text[text.index('{'):text.rindex('}') + 1])


def page_path(code):
    return '/' if code == ROOT_LOCALE else '/' + code.lower() + '/'


def page_url(code):
    return SITE + page_path(code)


def lastmod(*paths):
    """Date of the last commit touching any of the paths (the page's own source files only)."""
    today = datetime.date.today().isoformat()
    try:
        def git(*args):
            return subprocess.run(['git', *args, '--', *paths], cwd=ROOT, capture_output=True,
                                  text=True, check=True).stdout.strip()
        if git('status', '--porcelain'):  # edited but not committed yet: it ships today
            return today
        return git('log', '-1', '--format=%cs') or today
    except (OSError, subprocess.CalledProcessError):
        return today


def sources_of(code):
    """Files a landing page is generated from: its translation, plus index.html for the root page."""
    return ['index.html', 'assets/i18n/de.json'] if code == ROOT_LOCALE else [f'assets/i18n/{code}.json']


def esc(value):
    return (value.replace('&', '&amp;').replace('"', '&quot;')
            .replace('<', '&lt;').replace('>', '&gt;'))


def add_language_links(source, languages):
    links = []
    for language in languages:
        code = language['code']
        name = esc(language['name'])
        direction = language['dir']
        links.append(f'      <a class="language-option" data-language="{code}" '
                     f'href="{page_path(code)}" hreflang="{code}">'
                     f'<span class="language-option-name" lang="{code}" dir="{direction}">'
                     f'{name}</span></a>')
    block = '\n'.join([LANGUAGE_LINKS_START, *links, '      ' + LANGUAGE_LINKS_END])
    pattern = re.escape(LANGUAGE_LINKS_START) + r'.*?' + re.escape(LANGUAGE_LINKS_END)
    return re.sub(pattern, lambda _: block, source, count=1, flags=re.S)


def add_browser_tools(source, language):
    tools = language.get('browserTools')
    block = ''
    if tools:
        links = '\n'.join(f'        <li><a href="{esc(tool["href"])}">{esc(tool["label"])}</a></li>'
                          for tool in tools['links'])
        block = f'''\n  <section class="browser-tools" id="browser-tools" aria-labelledby="browser-tools-title">
    <div class="skin-steps-inner">
      <h2 id="browser-tools-title">{esc(tools['heading'])}</h2>
      <ul>
{links}
      </ul>
    </div>
  </section>\n  '''
    pattern = re.escape(TOOLS_START) + r'.*?' + re.escape(TOOLS_END)
    return re.sub(pattern, lambda _: TOOLS_START + block + TOOLS_END, source, count=1, flags=re.S)


def seo_block(code, strings, canonical, codes):
    title, description = strings['meta.title'], strings['meta.description']
    graph = [
        {'@type': 'Organization', '@id': SITE + '/#org', 'name': 'QSYS GmbH',
         'legalName': 'QSYS GmbH', 'alternateName': 'QSYS', 'url': SITE + '/', 'logo': LOGO,
         'email': 'support@skinmetrics.app', 'duns': '303269840',
         'address': {'@type': 'PostalAddress', 'streetAddress': 'Gisela-Legath-Gasse 5/1',
                     'postalCode': '1220', 'addressLocality': 'Wien', 'addressCountry': 'AT'}},
        {'@type': 'WebSite', '@id': SITE + '/#site', 'name': 'Skinmetrics',
         'alternateName': BRAND_ALIASES, 'url': SITE + '/', 'publisher': {'@id': SITE + '/#org'}},
        {'@type': 'WebPage', '@id': canonical + '#page', 'url': canonical, 'name': title,
         'description': description, 'inLanguage': code, 'isPartOf': {'@id': SITE + '/#site'},
         'about': {'@id': SITE + '/#app'}, 'primaryImageOfPage': OG_IMAGE},
        {'@type': 'MobileApplication', '@id': SITE + '/#app', 'name': 'Skinmetrics',
         'alternateName': BRAND_ALIASES, 'operatingSystem': 'iOS',
         'applicationCategory': 'HealthApplication', 'description': description,
         'image': OG_IMAGE, 'screenshot': SCREENSHOTS, 'url': canonical, 'inLanguage': code,
         'publisher': {'@id': SITE + '/#org'}},
    ]
    if LAUNCHED and STORE_URL:  # never add aggregateRating
        app = graph[-1]
        app['downloadUrl'] = STORE_URL
        if APP_FREE:
            app['offers'] = {'@type': 'Offer', 'price': '0', 'priceCurrency': 'EUR'}
    ld = json.dumps({'@context': 'https://schema.org', '@graph': graph},
                    ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')
    lines = [START, '<meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1" />',
             f'<link rel="canonical" href="{canonical}" />']
    if app_id():
        lines.append(f'<meta name="apple-itunes-app" content="app-id={app_id()}" />')
    for other in codes:
        lines.append(f'<link rel="alternate" hreflang="{other}" href="{page_url(other)}" />')
    lines.append(f'<link rel="alternate" hreflang="x-default" href="{SITE}/" />')
    lines += [
        '<meta property="og:type" content="website" />',
        '<meta property="og:site_name" content="Skinmetrics" />',
        f'<meta property="og:title" content="{esc(title)}" />',
        f'<meta property="og:description" content="{esc(description)}" />',
        f'<meta property="og:url" content="{canonical}" />',
        f'<meta property="og:image" content="{OG_IMAGE}" />',
        '<meta property="og:image:width" content="1200" />',
        '<meta property="og:image:height" content="630" />',
        f'<meta property="og:locale" content="{OG_LOCALE.get(code, "en_US")}" />',
        *(f'<meta property="og:locale:alternate" content="{OG_LOCALE[o]}" />'
          for o in codes if o != code and o in OG_LOCALE),
        '<meta name="twitter:card" content="summary_large_image" />',
        f'<meta name="twitter:title" content="{esc(title)}" />',
        f'<meta name="twitter:description" content="{esc(description)}" />',
        f'<meta name="twitter:image" content="{OG_IMAGE}" />',
        f'<script type="application/ld+json">{ld}</script>',
        END]
    return '\n'.join(lines)


def translate(soup, strings, language):
    def t(key):
        return strings[key]

    for el in soup.select('[data-i18n]'):
        value = t(el['data-i18n'])
        text = next((n for n in el.contents if isinstance(n, NavigableString) and n.strip()), None)
        if text is not None:  # keep icons / nested spans, as assets/js/i18n.js does
            text.replace_with(value + (' ' if el.find(True, recursive=False) else ''))
        else:
            el.string = value
    for el in soup.find_all(True):
        for attr in ('aria-label', 'alt', 'content', 'placeholder', 'title'):
            key = el.get('data-i18n-' + attr)
            if key:
                el[attr] = t(key)
    legal_locale = 'de' if language['code'] == 'de' else 'en'
    for link in soup.select('a[data-legal-de][data-legal-en]'):
        link['href'] = link[f'data-legal-{legal_locale}']
    for el in soup.select('[data-guides-link]'):
        code = language['code']
        check = language.get('skinCheck') if el.has_attr('data-skin-check-link') else None
        guide_href = language.get('guideHref')
        el['href'] = check['href'] if check else guide_href or GUIDE_LOCALES['en']['base']
        el['hreflang'] = code if guide_href else 'en'
        if check:
            el.string = check['label']
        elif not guide_href:
            if el.has_attr('data-skin-check-link'):  # hero pill: its source text is German
                el.string = t('nav.guides')
            el.append(BeautifulSoup(' <span lang="en">(English)</span>', 'html.parser'))
    analysis = soup.find(id='analysis-guide-link')
    if analysis:
        guide = language.get('analysisGuide')
        if guide and guide['href'] not in NOINDEX_PATHS:
            analysis.a['href'] = guide['href']
            analysis.a.string = guide['label']
        else:
            analysis.decompose()
    for el in soup.select('[data-language-current]'):
        el.string = language['name']
    for el in soup.select('.store-badge img'):
        el['src'] = '/' + language.get('apple', 'assets/img/badges/app-store-en.svg').lstrip('/')
    for el in soup.select('.play-store-badge img'):
        el['src'] = '/' + language.get('play', 'assets/img/badges/google-play-en.png').lstrip('/')


def absolutize(soup):
    skip = ('#', '/', 'http:', 'https:', 'mailto:', 'tel:', 'data:', 'javascript:')
    for tag, attr in (('link', 'href'), ('script', 'src'), ('img', 'src'), ('a', 'href')):
        for el in soup.find_all(tag):
            value = el.get(attr)
            if value and not value.startswith(skip):
                el[attr] = '/' + value


def main():
    catalog = load_catalog()
    languages = {item['code']: item for item in catalog['languages']}
    codes = [item['code'] for item in catalog['languages']]
    source = (ROOT / 'index.html').read_text()
    source = re.sub(re.escape(START) + r'.*?' + re.escape(END) + r'\n?', '', source, flags=re.S)
    source = add_language_links(source, catalog['languages'])

    # Root page: German source text, language auto-detected in the browser for people
    # (crawlers always get German, see assets/js/i18n.js) -> hreflang de + x-default.
    strings = catalog['locales'][ROOT_LOCALE]
    block = seo_block(ROOT_LOCALE, strings, SITE + '/', codes)
    root = add_browser_tools(source, languages[ROOT_LOCALE]).replace('</head>', block + '\n</head>', 1)
    # Keep the static German <title>/description identical to what i18n.js shows at runtime.
    root = re.sub(r'(<title data-i18n="meta.title">).*?(</title>)',
                  lambda m: m.group(1) + esc(strings['meta.title']) + m.group(2), root, count=1)
    root = re.sub(r'(<meta data-i18n-content="meta.description" name="description" content=")[^"]*(")',
                  lambda m: m.group(1) + esc(strings['meta.description']) + m.group(2), root, count=1)
    (ROOT / 'index.html').write_text(root)

    for code in codes:
        if code == ROOT_LOCALE:
            write_root_redirect(ROOT / code.lower())
            continue
        strings, language = catalog['locales'][code], languages[code]
        soup = BeautifulSoup(add_browser_tools(source, language), 'html.parser')
        html = soup.html
        html['lang'] = code
        html['dir'] = language['dir']
        html['data-static-locale'] = code
        translate(soup, strings, language)
        absolutize(soup)
        soup.head.append(BeautifulSoup(seo_block(code, strings, page_url(code), codes), 'html.parser'))
        out = ROOT / code.lower()
        out.mkdir(exist_ok=True)
        (out / 'index.html').write_text('<!DOCTYPE html>\n' + str(soup.html) + '\n')

    alternates = ''.join(
        f'<xhtml:link rel="alternate" hreflang="{c}" href="{page_url(c)}"/>' for c in codes
    ) + f'<xhtml:link rel="alternate" hreflang="x-default" href="{SITE}/"/>'
    # lastmod comes from the page's own source only; shared CSS/JS/images never re-stamp every URL.
    body = ''.join(
        f'<url><loc>{page_url(c)}</loc><lastmod>{lastmod(*sources_of(c))}</lastmod>'
        f'{alternates}</url>\n' for c in codes)
    guide_pages = {str(p.relative_to(ROOT)) for d in GUIDE_DIRS for p in (ROOT / d).glob('**/index.html')}
    article_paths = {parse(fragment)['path'].strip('/') + '/index.html' for fragment in GUIDE_SOURCE.glob('*/*.html')}
    guide_pages.update(path for path in article_paths if (ROOT / path).is_file())
    guide_pages = {path for path in guide_pages if '/' + path[:-len('index.html')] not in NOINDEX_PATHS}
    dates = page_dates()  # written by build_guides.py: moves only when a page's own source changes
    body += ''.join(
        f'<url><loc>{SITE}/{path[:-len("index.html")]}</loc>'
        f'<lastmod>{dates.get(path) or lastmod(path)}</lastmod></url>\n'
        for path in sorted(guide_pages))
    (ROOT / 'sitemap.xml').write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" '
        'xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' + body + '</urlset>\n')
    disallow = ''.join(f'Disallow: {d}\n' for d in PRIVATE_DIRS)
    (ROOT / 'robots.txt').write_text(f'User-agent: *\nAllow: /\n{disallow}\nSitemap: {SITE}/sitemap.xml\n')
    print(f'{len(codes) - 1} language pages + root ({ROOT_LOCALE}), {len(guide_pages)} guide pages, '
          'sitemap.xml, robots.txt')


def write_root_redirect(out):
    """/de/ used to be a second copy of the German root page; send it (and its links) to /."""
    out.mkdir(exist_ok=True)
    (out / 'index.html').write_text(
        '<!DOCTYPE html>\n<html lang="de">\n<head>\n<meta charset="UTF-8" />\n'
        '<meta http-equiv="refresh" content="0; url=/" />\n'
        f'<link rel="canonical" href="{SITE}/" />\n'
        '<title>Skinmetrics</title>\n'
        "<script>location.replace('/' + location.search + location.hash);</script>\n"
        '</head>\n<body><p><a href="/">Weiter zu Skinmetrics</a></p></body>\n</html>\n')


if __name__ == '__main__':
    main()
