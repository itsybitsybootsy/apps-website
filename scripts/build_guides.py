#!/usr/bin/env python3
"""Build the guide pages (Ratgeber / Guides) from the fragments in scripts/guides/.

    python3 scripts/build_guides.py && python3 scripts/build_seo.py

Each fragment is scripts/guides/<lang>/<slug>.html: a JSON header in an HTML comment,
then the article body (h2/h3/p/ul/ol/table/.note). The header fields:

    pair         shared id that links the German and English version (hreflang)
    title        <title>, max ~60 characters, main keyword first
    description  meta description, 140-160 characters
    h1           visible headline
    lede         one or two sentences under the headline
    published    YYYY-MM-DD
    updated      YYYY-MM-DD (optional, defaults to published)
    sources      [{"label": "...", "url": "https://..."}] (optional)

Output: /ratgeber/<slug>/index.html (de) and /en/guides/<slug>/index.html (en), plus a hub
page per language. build_seo.py picks every generated page up for the sitemap.
"""
from pathlib import Path
import datetime
import hashlib
import html
import json
import re
import subprocess
import skin_check
import routine_checklist

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / 'scripts' / 'guides'
SITE = 'https://skinmetrics.app'
OG_IMAGE = SITE + '/assets/img/og.jpg'
CSS = '/assets/css/legal.css?v=4'
GUIDE_CSS = '/assets/css/guides.css?v=3'

# Launch switch, shared with build_seo.py. Flip both when the App Store listing is live:
#   STORE_URL = 'https://apps.apple.com/app/id<digits>'  and  LAUNCHED = True
# That switches on the App Store badge in the guide CTA (with a per-page ct token), the
# tool-page app line, the apple-itunes-app meta and the MobileApplication downloadUrl.
# APP_FREE may only be set once the listing's price is confirmed (adds offers.price 0).
# Never add aggregateRating.
STORE_URL = None
LAUNCHED = False
APP_FREE = False

# Thin pages kept online but out of the index: no sitemap entry, no hreflang, no internal links.
NOINDEX_PATHS = {'/da/digital-hudanalyse/', '/pl/analiza-skory-online/'}

TITLE_SUFFIX = ' | Skinmetrics'
TITLE_MAX = 60
STATE_FILE = ROOT / 'scripts' / 'guide-state.json'


def store_link(token):
    """App Store URL with a campaign token so App Store Connect can split installs by placement."""
    return STORE_URL + ('&' if '?' in STORE_URL else '?') + 'ct=' + token


def app_id():
    m = re.search(r'/id(\d+)', STORE_URL or '')
    return m.group(1) if LAUNCHED and m else None


def check_title(title, where):
    if len(title) > TITLE_MAX:
        raise SystemExit(f'{where}: title is {len(title)} characters (max {TITLE_MAX}): {title}')
    return title

LANG = {
    'de': {
        'name': 'Deutsch', 'og': 'de_DE', 'breadcrumb': 'Brotkrumennavigation',
        'base': '/ratgeber/', 'hub_title': 'Ratgeber Hautpflege und Hautanalyse | Skinmetrics',
        'hub_h1': 'Ratgeber',
        'hub_desc': 'Hauttyp bestimmen, Pflegeroutine in der richtigen Reihenfolge, Fortschritt mit Fotos '
                    'dokumentieren: kurze Anleitungen vom Team hinter Skinmetrics.',
        'hub_lede': 'Kurze Anleitungen zu Hauttyp, Pflegeroutine und Fortschrittsfotos.',
        'home': 'Startseite', 'skip': 'Zum Inhalt springen', 'app': 'Zur App',
        'updated': 'Aktualisiert am', 'by': 'Von der Skinmetrics-Redaktion, QSYS GmbH',
        'sources': 'Quellen', 'related': 'Weiterlesen', 'read': 'Lesen', 'contents': 'Auf dieser Seite',
        'disclaimer': 'Dieser Artikel ist allgemeine Information und ersetzt keine ärztliche Beratung. '
                      'Bei anhaltenden oder starken Hautproblemen geh zu einer Hautärztin oder einem Hautarzt.',
        'cta_h': 'Skinmetrics', 'cta_p': 'Ein Foto, ein Hautscore mit fünf Werten und deine Routine für '
                 'morgens und abends. So siehst du, was deine Pflege bringt. Bald im App Store.',
        'cta_a': 'App ansehen', 'cta_href': '/',
        'soon': 'Bald im App Store.', 'cta_get': 'Im App Store laden',
        'legal': [('Datenschutz', '/legal/datenschutz.html'), ('Nutzungsbedingungen', '/legal/agb.html'),
                  ('Impressum', '/legal/impressum.html')],
        'legal_h': 'Rechtliches', 'contact_h': 'Kontakt', 'mail': 'Mail an uns',
        'foot_p': 'Eine App der QSYS GmbH aus Wien.',
        'months': ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August',
                   'September', 'Oktober', 'November', 'Dezember'],
    },
    'en': {
        'name': 'English', 'og': 'en_US', 'breadcrumb': 'Breadcrumb',
        'base': '/en/guides/', 'hub_title': 'Skincare and Skin Analysis Guides | Skinmetrics',
        'hub_h1': 'Guides',
        'hub_desc': 'Find your skin type, put your skincare routine in the right order and track progress '
                    'with photos: short guides from the team behind Skinmetrics.',
        'hub_lede': 'Short guides on skin type, skincare routines and progress photos.',
        'home': 'Home', 'skip': 'Skip to content', 'app': 'The app',
        'updated': 'Updated', 'by': 'By the Skinmetrics team, QSYS GmbH',
        'sources': 'Sources', 'related': 'Keep reading', 'read': 'Read', 'contents': 'On this page',
        'disclaimer': 'This article is general information, not medical advice. If a skin problem is severe '
                      'or does not go away, see a dermatologist.',
        'cta_h': 'Skinmetrics', 'cta_p': 'One photo, a skin score with five values and your morning and '
                 'evening routine, so you can see what your skincare is doing. Coming soon to the App Store.',
        'cta_a': 'See the app', 'cta_href': '/en/',
        'soon': 'Coming soon to the App Store.', 'cta_get': 'Download on the App Store',
        'legal': [('Privacy', '/legal/privacy-en.html'), ('Terms', '/legal/terms-en.html'),
                  ('Imprint', '/legal/impressum.html')],
        'legal_h': 'Legal', 'contact_h': 'Contact', 'mail': 'Email us',
        'foot_p': 'An app by QSYS GmbH, Vienna.',
        'months': ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
                   'September', 'October', 'November', 'December'],
    },
    'sv': {
        'name': 'Svenska', 'og': 'sv_SE', 'breadcrumb': 'Brödsmulor',
        'base': '/sv/', 'cta_href': '/sv/', 'hub_h1': 'Guider',
        'home': 'Startsida', 'skip': 'Hoppa till innehållet', 'app': 'Appen',
        'updated': 'Uppdaterad', 'by': 'Av Skinmetrics-redaktionen, QSYS GmbH',
        'sources': 'Källor', 'related': 'Läs vidare', 'read': 'Läs', 'contents': 'På den här sidan',
        'disclaimer': 'Guiden ger allmän information. Om hudbesvären kvarstår eller oroar dig, kontakta vården.',
        'cta_h': 'Skinmetrics', 'cta_p': 'En iPhone-app för att dokumentera hudens utseende med foton, '
                 'följa dina hudpoäng och hålla ordning på din hudvårdsrutin. Kommer snart till App Store.',
        'cta_a': 'Läs om appen',
        'soon': 'Kommer snart till App Store.', 'cta_get': 'Hämta i App Store',
        'legal': [('Integritetspolicy (engelska)', '/legal/privacy-en.html'), ('Villkor (engelska)', '/legal/terms-en.html'),
                  ('Företagsuppgifter (tyska)', '/legal/impressum.html')],
        'legal_h': 'Juridiskt', 'contact_h': 'Kontakt', 'mail': 'Mejla oss',
        'foot_p': 'En app från QSYS GmbH i Wien.',
        'months': ['januari', 'februari', 'mars', 'april', 'maj', 'juni',
                   'juli', 'augusti', 'september', 'oktober', 'november', 'december'],
    },
    'pl': {
        'name': 'Polski', 'og': 'pl_PL', 'breadcrumb': 'Ścieżka nawigacji',
        'base': '/pl/', 'cta_href': '/pl/', 'hub_h1': 'Poradniki',
        'home': 'Strona główna', 'skip': 'Przejdź do treści', 'app': 'Aplikacja',
        'updated': 'Aktualizacja', 'by': 'Redakcja Skinmetrics, QSYS GmbH',
        'sources': 'Źródła', 'related': 'Czytaj dalej', 'read': 'Przeczytaj', 'contents': 'Na tej stronie',
        'disclaimer': 'Poradnik ma charakter informacyjny. Jeśli objawy utrzymują się lub Cię niepokoją, skonsultuj się z lekarzem.',
        'cta_h': 'Skinmetrics', 'cta_p': 'Aplikacja na iPhone’a do śledzenia wyglądu skóry na zdjęciach, '
                 'porównywania wyników i organizowania pielęgnacji. Wkrótce w App Store.',
        'cta_a': 'Zobacz aplikację',
        'soon': 'Wkrótce w App Store.', 'cta_get': 'Pobierz w App Store',
        'legal': [('Prywatność (po angielsku)', '/legal/privacy-en.html'), ('Regulamin (po angielsku)', '/legal/terms-en.html'),
                  ('Dane firmy (po niemiecku)', '/legal/impressum.html')],
        'legal_h': 'Informacje prawne', 'contact_h': 'Kontakt', 'mail': 'Napisz do nas',
        'foot_p': 'Aplikacja firmy QSYS GmbH z Wiednia.',
        'months': ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca',
                   'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'],
    },
    'da': {
        'name': 'Dansk', 'og': 'da_DK', 'breadcrumb': 'Brødkrummesti',
        'base': '/da/', 'cta_href': '/da/', 'hub_h1': 'Guider',
        'home': 'Forside', 'skip': 'Gå til indhold', 'app': 'Appen',
        'updated': 'Opdateret', 'by': 'Af Skinmetrics-redaktionen, QSYS GmbH',
        'sources': 'Kilder', 'related': 'Læs videre', 'read': 'Læs', 'contents': 'På denne side',
        'disclaimer': 'Guiden giver generel information. Kontakt din læge, hvis hudgenerne fortsætter, forværres eller bekymrer dig.',
        'cta_h': 'Skinmetrics', 'cta_p': 'En iPhone-app til at følge hudens udseende over tid og holde styr på din hudplejerutine. Kommer snart i App Store.',
        'cta_a': 'Læs om appen',
        'soon': 'Kommer snart i App Store.', 'cta_get': 'Hent i App Store',
        'legal': [('Privatlivspolitik (engelsk)', '/legal/privacy-en.html'), ('Brugsvilkår (engelsk)', '/legal/terms-en.html'),
                  ('Virksomhedsoplysninger (tysk)', '/legal/impressum.html')],
        'legal_h': 'Juridisk', 'contact_h': 'Kontakt', 'mail': 'Skriv til os',
        'foot_p': 'En app fra QSYS GmbH i Wien.',
        'months': ['januar', 'februar', 'marts', 'april', 'maj', 'juni',
                   'juli', 'august', 'september', 'oktober', 'november', 'december'],
    },
}

PHOTO_COMPARE = {
    'de': {
        'path': '/ratgeber/hautfotos-vergleichen/',
        'about': 'Wähle ein früheres und ein neueres Foto. Das Werkzeug zeigt beide nebeneinander. Mit der Überlagerung legst du das neuere Foto halbtransparent über das frühere und siehst, ob Kopfhaltung und Ausschnitt passen. Die Dateien werden nur im Browser gelesen und nicht hochgeladen.',
        'app_soon': 'Skinmetrics für das iPhone kommt in den App Store.',
        'app_live': 'Skinmetrics für das iPhone gibt es im App Store.',
        'title': 'Hautfotos vergleichen – Vorher und Nachher',
        'description': 'Vergleiche zwei Hautfotos nebeneinander oder übereinander. Richte das neuere Foto aus und speichere den Vergleich als PNG. Die Bilder bleiben auf deinem Gerät.',
        'labels': ('Früheres Foto', 'Neueres Foto'),
        'empty': 'Noch kein Foto ausgewählt',
        'sample': 'Mit Beispielbildern testen',
        'sample_notice': 'KI-generierte Beispielbilder zur Bedienung des Werkzeugs.',
        'overlay': 'Fotos übereinanderlegen',
        'blend': 'Deckkraft des neueren Fotos',
        'align': 'Neueres Foto ausrichten',
        'align_help': 'Verringere die Deckkraft. Verschiebe und skaliere das neuere Foto, bis ein Merkmal wie die Nasenspitze in beiden Bildern an derselben Stelle liegt.',
        'position': ('Waagerecht verschieben', 'Senkrecht verschieben', 'Größe des neueren Fotos'),
        'reset_alignment': 'Ausrichtung zurücksetzen',
        'reset': 'Fotos entfernen',
        'download': ('Vergleich als PNG speichern', 'Überlagerung als PNG speichern'),
        'download_error': 'Das PNG konnte nicht erstellt werden. Versuche es erneut.',
        'error': 'Dieses Bild lässt sich hier nicht öffnen. Verwende ein JPEG-, PNG- oder WebP-Bild.',
        'tip_title': 'So werden die Aufnahmen vergleichbar',
        'tip': 'Nimm beide Fotos mit derselben Kamera, bei gleichem Licht und aus demselben Abstand und Winkel auf. Eine andere Beleuchtung kann Hautfarbe und Struktur verändern. Der Vergleich hilft dir beim Beobachten und ersetzt keine medizinische Untersuchung.',
        'read': 'Zur Checkliste für Hautfortschrittsfotos',
        'article': '/ratgeber/hautfortschritt-fotos/',
        'no_script': 'Aktiviere JavaScript, um die Fotos direkt im Browser zu vergleichen.',
    },
    'en': {
        'path': '/en/guides/compare-skin-photos/',
        'about': 'Choose an earlier and a later photo and the tool shows them side by side. The overlay lays the later photo over the earlier one at lower opacity, so you can check whether head position and framing match. The files are read in your browser and are not uploaded.',
        'app_soon': 'Skinmetrics for iPhone is coming to the App Store.',
        'app_live': 'Skinmetrics for iPhone is on the App Store.',
        'title': 'Compare Skin Progress Photos Side by Side',
        'description': 'Compare two skin progress photos side by side or overlay them. Align the later photo and save the comparison as a PNG. Photos stay on your device.',
        'labels': ('Earlier photo', 'Later photo'),
        'empty': 'No photo selected',
        'sample': 'Try sample photos',
        'sample_notice': 'AI-generated examples for trying the comparison tool.',
        'overlay': 'Overlay photos',
        'blend': 'Later photo opacity',
        'align': 'Align the later photo',
        'align_help': 'Lower the opacity, then move and resize the later photo until a landmark such as the tip of your nose lines up in both photos.',
        'position': ('Move left or right', 'Move up or down', 'Later photo size'),
        'reset_alignment': 'Reset alignment',
        'reset': 'Remove photos',
        'download': ('Save comparison as PNG', 'Save overlay as PNG'),
        'download_error': 'The PNG could not be created. Try again.',
        'error': 'This image could not be opened here. Try a JPEG, PNG, or WebP image.',
        'tip_title': 'Take photos you can compare',
        'tip': 'Use the same camera, lighting, distance, and angle for both photos. A change in lighting can make skin color or texture look different. This tool is for visual comparison and does not provide a medical assessment.',
        'read': 'Read the skin progress photo checklist',
        'article': '/en/guides/skin-progress-photos/',
        'no_script': 'Enable JavaScript to compare photos directly in your browser.',
    },
    'sv': {
        'path': '/sv/jamfor-hudfoton/',
        'about': 'Välj ett tidigare och ett nyare foto, så visar verktyget dem sida vid sida. Med överlagringen läggs det nyare fotot över det tidigare med lägre opacitet, så att du ser om huvudets läge och bildutsnittet stämmer. Filerna läses i webbläsaren och laddas inte upp.',
        'app_soon': 'Skinmetrics för iPhone kommer till App Store.',
        'app_live': 'Skinmetrics för iPhone finns i App Store.',
        'title': 'Jämför hudfoton före och efter',
        'description': 'Jämför två hudfoton sida vid sida eller ovanpå varandra. Passa in det nyare fotot och spara jämförelsen som PNG. Bilderna stannar på din enhet.',
        'labels': ('Tidigare foto', 'Nyare foto'),
        'empty': 'Inget foto har valts',
        'sample': 'Prova med exempelbilder',
        'sample_notice': 'AI-genererade exempelbilder för att prova verktyget.',
        'overlay': 'Lägg bilderna ovanpå varandra',
        'blend': 'Det nyare fotots opacitet',
        'align': 'Passa in det nyare fotot',
        'align_help': 'Sänk opaciteten. Flytta bilden och ändra storleken tills exempelvis nästippen hamnar på samma plats i båda fotona.',
        'position': ('Flytta åt vänster eller höger', 'Flytta uppåt eller nedåt', 'Det nyare fotots storlek'),
        'reset_alignment': 'Återställ passningen',
        'reset': 'Ta bort fotona',
        'download': ('Spara jämförelsen som PNG', 'Spara överlagringen som PNG'),
        'download_error': 'Det gick inte att skapa PNG-filen. Försök igen.',
        'error': 'Bilden gick inte att öppna. Prova en bild i JPEG-, PNG- eller WebP-format.',
        'tip_title': 'Så tar du bilder som är lätta att jämföra',
        'tip': 'Använd samma kamera och ljus vid båda tillfällena. Håll kameran på samma avstånd och i samma vinkel. Annat ljus kan få hudens färg och struktur att se annorlunda ut. Verktyget hjälper dig att jämföra bilder och ger ingen medicinsk bedömning.',
        'read': 'Gör hudtypstestet utan foto',
        'article': '/sv/hudtypstest/',
        'no_script': 'Aktivera JavaScript för att jämföra fotona direkt i webbläsaren.',
    },
    'pl': {
        'path': '/pl/porownaj-zdjecia-skory/',
        'about': 'Wybierz wcześniejsze i nowsze zdjęcie, a narzędzie pokaże je obok siebie. Nakładka kładzie nowsze zdjęcie na wcześniejsze z mniejszym kryciem, więc widać, czy ustawienie głowy i kadr się zgadzają. Pliki są odczytywane w przeglądarce i nie są wysyłane.',
        'app_soon': 'Skinmetrics na iPhone’a pojawi się w App Store.',
        'app_live': 'Skinmetrics na iPhone’a jest dostępne w App Store.',
        'title': 'Porównaj zdjęcia skóry przed i po',
        'description': 'Porównaj zdjęcia skóry obok siebie lub nałóż je na siebie. Dopasuj nowsze zdjęcie i zapisz porównanie jako PNG. Zdjęcia zostają na Twoim urządzeniu.',
        'labels': ('Wcześniejsze zdjęcie', 'Nowsze zdjęcie'),
        'empty': 'Nie wybrano zdjęcia',
        'sample': 'Wypróbuj przykładowe zdjęcia',
        'sample_notice': 'Przykładowe obrazy wygenerowane przez AI do wypróbowania narzędzia.',
        'overlay': 'Nałóż zdjęcia na siebie',
        'blend': 'Krycie nowszego zdjęcia',
        'align': 'Dopasuj nowsze zdjęcie',
        'align_help': 'Zmniejsz krycie. Przesuń i przeskaluj nowsze zdjęcie, aż wybrany punkt, na przykład czubek nosa, znajdzie się w tym samym miejscu na obu ujęciach.',
        'position': ('Przesuń w lewo lub w prawo', 'Przesuń w górę lub w dół', 'Rozmiar nowszego zdjęcia'),
        'reset_alignment': 'Przywróć ustawienia kadru',
        'reset': 'Usuń zdjęcia',
        'download': ('Zapisz porównanie jako PNG', 'Zapisz nałożone zdjęcia jako PNG'),
        'download_error': 'Nie udało się utworzyć pliku PNG. Spróbuj ponownie.',
        'error': 'Nie udało się otworzyć tego zdjęcia. Spróbuj użyć pliku JPEG, PNG lub WebP.',
        'tip_title': 'Jak zrobić zdjęcia, które łatwo porównać?',
        'tip': 'Zrób zdjęcia tym samym aparatem, przy takim samym oświetleniu, z tej samej odległości i pod tym samym kątem. Zmiana światła może wpłynąć na wygląd koloru i tekstury skóry. Narzędzie służy do wizualnego porównania zdjęć i nie zastępuje konsultacji lekarskiej.',
        'read': 'Zrób test typu cery bez zdjęcia',
        'article': '/pl/test-typu-cery/',
        'no_script': 'Włącz JavaScript, aby porównać zdjęcia bezpośrednio w przeglądarce.',
    },
}


def _digest(*parts):
    h = hashlib.sha256()
    for part in parts:
        h.update(part.encode())
        h.update(b'\0')
    return h.hexdigest()[:16]


def fragment_hash(text):
    """Hash of header (without its manual 'updated' date) and body, plus the launch switch."""
    m = re.match(r'\s*<!--(.*?)-->\s*', text, re.S)
    meta = json.loads(m.group(1))
    meta.pop('updated', None)
    return _digest(json.dumps(meta, sort_keys=True, ensure_ascii=False), text[m.end():].strip(),
                   f'{LAUNCHED}|{STORE_URL}')


def load_state():
    try:
        return json.loads(STATE_FILE.read_text())
    except (OSError, ValueError):
        return {}


def committed_hash(path):
    """Fragment hash at HEAD, used to seed a missing state entry."""
    try:
        out = subprocess.run(['git', 'show', 'HEAD:' + str(path.relative_to(ROOT))], cwd=ROOT,
                             capture_output=True, text=True, check=True).stdout
        return fragment_hash(out)
    except (OSError, ValueError, subprocess.CalledProcessError):
        return None


def modified_date(state, new_state, key, path, digest, floor, baseline=None):
    """dateModified of a page: it moves only when the page's own source hash changes."""
    today = datetime.date.today().isoformat()
    rec = state.get(key)
    if rec is None:
        modified = floor if floor and baseline == digest else today
    elif rec['hash'] != digest:
        modified = today
    else:
        modified = rec['modified']
    if floor and floor > modified:
        modified = floor
    new_state[key] = {'hash': digest, 'modified': modified, 'path': path}
    return modified


def page_dates():
    """{'<dir>/index.html': 'YYYY-MM-DD'} for every generated guide page, from guide-state.json."""
    return {rec['path'].strip('/') + '/index.html': rec['modified'] for rec in load_state().values()}


def parse(path, state=None, new_state=None):
    text = path.read_text()
    m = re.match(r'\s*<!--(.*?)-->\s*', text, re.S)
    if not m:
        raise SystemExit(f'{path}: missing JSON header comment')
    meta = json.loads(m.group(1))
    for field in ('pair', 'title', 'description', 'h1', 'lede', 'published'):
        if not meta.get(field):
            raise SystemExit(f'{path}: header field "{field}" is missing')
    meta.setdefault('updated', meta['published'])
    meta['body'] = text[m.end():].strip()
    meta['lang'] = path.parent.name
    meta['slug'] = path.stem
    meta['path'] = LANG[meta['lang']]['base'] + meta['slug'] + '/'
    meta['noindex'] = meta['path'] in NOINDEX_PATHS
    if not meta['title'].endswith(TITLE_SUFFIX) and len(meta['title'] + TITLE_SUFFIX) <= TITLE_MAX:
        meta['title'] += TITLE_SUFFIX
    check_title(meta['title'], str(path))
    if state is not None:
        meta['updated'] = modified_date(
            state, new_state, str(path.relative_to(ROOT)), meta['path'], fragment_hash(text),
            meta['updated'], committed_hash(path))
    return meta


def nice_date(iso, lang):
    y, m, d = (int(x) for x in iso.split('-'))
    month = LANG[lang]['months'][m - 1]
    if lang == 'en':
        return f'{month} {d}, {y}'
    day = f'{d}.' if lang in ('de', 'da') else str(d)
    return f'{day} {month} {y}'


def esc(value):
    return html.escape(value, quote=True)


def ld_json(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')


def head(lang, title, description, path, alternates, ld, *, photo_tool=False, with_skin_check=False, with_routine=False,
         noindex=False):
    lines = [
        '<!DOCTYPE html>', f'<html lang="{lang}">', '<head>', '<meta charset="UTF-8" />',
        '<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
        f'<title>{esc(title)}</title>',
        f'<meta name="description" content="{esc(description)}" />',
        '<meta name="robots" content="noindex,follow" />' if noindex
        else '<meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1" />',
        f'<link rel="canonical" href="{SITE}{path}" />',
    ]
    if app_id():
        lines.append(f'<meta name="apple-itunes-app" content="app-id={app_id()}" />')
    if photo_tool:
        lines.append('<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; '
                     'script-src \'self\'; style-src \'self\'; img-src \'self\' blob:; '
                     'font-src \'self\'; connect-src \'none\'; form-action \'none\'; base-uri \'none\'" />')
    elif with_skin_check:
        lines.append('<meta http-equiv="Content-Security-Policy" content="form-action \'none\'" />')
    for code, alt in alternates:
        lines.append(f'<link rel="alternate" hreflang="{code}" href="{SITE}{alt}" />')
    if alternates:
        default = dict(alternates).get('en', alternates[0][1])
        lines.append(f'<link rel="alternate" hreflang="x-default" href="{SITE}{default}" />')
    lines += [
        '<meta property="og:type" content="article" />' if path != LANG[lang]['base'] and not photo_tool
        else '<meta property="og:type" content="website" />',
        '<meta property="og:site_name" content="Skinmetrics" />',
        f'<meta property="og:title" content="{esc(title)}" />',
        f'<meta property="og:description" content="{esc(description)}" />',
        f'<meta property="og:url" content="{SITE}{path}" />',
        f'<meta property="og:image" content="{OG_IMAGE}" />',
        '<meta property="og:image:width" content="1200" />',
        '<meta property="og:image:height" content="630" />',
        f'<meta property="og:locale" content="{LANG[lang]["og"]}" />',
        '<meta name="twitter:card" content="summary_large_image" />',
        f'<link rel="stylesheet" href="{CSS}" />',
        f'<link rel="stylesheet" href="{GUIDE_CSS}" />',
        '<link rel="icon" href="/assets/img/favicon.png" type="image/png" />',
        '<link rel="apple-touch-icon" href="/assets/img/apple-touch-icon.png" />',
        f'<script type="application/ld+json">{ld_json(ld)}</script>',
    ]
    if photo_tool:
        lines += ['<link rel="stylesheet" href="/assets/css/photo-compare.css?v=4" />',
                  '<script src="/assets/js/photo-compare.js?v=4" defer></script>']
    else:
        lines += ['<script src="/assets/js/analytics.js?v=9" defer></script>']
    if with_skin_check:
        lines += ['<link rel="stylesheet" href="/assets/css/skin-check.css?v=1" />',
                  '<script src="/assets/js/skin-check.js?v=1" defer></script>']
    if with_routine:
        lines += ['<link rel="stylesheet" href="/assets/css/routine-checklist.css?v=1" />',
                  '<script src="/assets/js/routine-checklist.js?v=1" defer></script>']
    lines.append('</head>')
    return '\n'.join(lines)


def header(lang, alternative):
    t = LANG[lang]
    other = ''
    if alternative:
        code, href = alternative
        other = f'<a href="{href}" lang="{code}">{LANG[code]["name"]}</a>'
    hub = f'<a href="{t["base"]}">{t["hub_h1"]}</a>' if t['base'] != t['cta_href'] else ''
    app = f'<a class="guide-nav-app" href="{t["cta_href"]}">{t["app"]}</a>'
    links = '\n      '.join(link for link in (hub, other, app) if link)
    return f'''<body class="legal-doc guide-doc">
<a class="skip" href="#main">{t["skip"]}</a>
<header class="nav">
  <div class="wrap">
    <a class="brand" href="{t["cta_href"]}" aria-label="Skinmetrics">
      <img class="brand-mark" src="/assets/img/app-icon.png" width="32" height="32" alt="">
      Skinmetrics
    </a>
    <nav class="nav-links" aria-label="{t["hub_h1"]}">
      {links}
    </nav>
  </div>
</header>'''


def footer(lang):
    t = LANG[lang]
    legal = ''.join(f'<li><a href="{href}">{label}</a></li>' for label, href in t['legal'])
    support_fragment = '' if lang == 'de' else '#english'
    return f'''<footer class="foot">
  <div class="wrap">
    <div class="foot-grid">
      <div>
        <a class="brand" href="{t["cta_href"]}">
          <img class="brand-mark" src="/assets/img/app-icon.png" width="32" height="32" alt="">
          Skinmetrics
        </a>
        <p>{t["foot_p"]}</p>
      </div>
      <div>
        <h3>{t["legal_h"]}</h3>
        <ul>{legal}</ul>
      </div>
      <div>
        <h3>{t["contact_h"]}</h3>
        <ul><li><a href="mailto:support@skinmetrics.app">{t["mail"]}</a></li><li><a href="/legal/support.html{support_fragment}">Support</a></li></ul>
      </div>
    </div>
    <div class="foot-bottom"><span>© 2026 QSYS GmbH</span></div>
  </div>
</footer>
</body>
</html>
'''


def breadcrumb_ld(lang, items):
    return {'@type': 'BreadcrumbList', 'itemListElement': [
        {'@type': 'ListItem', 'position': i + 1, 'name': name, 'item': SITE + href}
        for i, (name, href) in enumerate(items)]}


def breadcrumb_html(items, label):
    parts = []
    for i, (name, href) in enumerate(items):
        if i == len(items) - 1:
            parts.append(f'<li aria-current="page">{esc(name)}</li>')
        else:
            parts.append(f'<li><a href="{href}">{esc(name)}</a></li>')
    return f'<nav class="crumbs" aria-label="{esc(label)}"><ol>' + ''.join(parts) + '</ol></nav>'


def article_contents(body, label):
    headings = re.findall(r'<h2 id="([a-z0-9-]+)">([^<]+)</h2>', body)
    if not headings:
        return ''
    links = ''.join(f'<li><a href="#{anchor}">{esc(html.unescape(title))}</a></li>'
                    for anchor, title in headings)
    return f'<details class="guide-contents"><summary>{esc(label)}</summary><ul>{links}</ul></details>'


def cta_markup(lang, t, slug):
    if LAUNCHED and STORE_URL:
        p = t['cta_p'].removesuffix(' ' + t['soon'])
        badge = f'/assets/img/badges/app-store-{lang}.svg'
        return (f'<h2>{t["cta_h"]}</h2><p>{p}</p><a href="{esc(store_link("guide-" + slug))}">'
                f'<img src="{badge}" height="44" alt="{esc(t["cta_get"])}"></a>')
    return (f'<h2>{t["cta_h"]}</h2><p>{t["cta_p"]}</p>'
            f'<a class="guide-cta-btn" href="{t["cta_href"]}">{t["cta_a"]}</a>')


def article_page(a, siblings, pairs):
    lang, t = a['lang'], LANG[a['lang']]
    with_skin_check = a['pair'] == 'skin-type' and lang in skin_check.COPY
    with_routine = a['pair'] == 'routine-order' and lang in routine_checklist.COPY
    check_markup = skin_check.markup(lang) + '\n' if with_skin_check else ''
    routine_markup = routine_checklist.markup(lang) + '\n' if with_routine else ''
    alternates = [] if a['noindex'] else [(x['lang'], x['path']) for x in pairs.get(a['pair'], [])]
    preferred = 'de' if lang == 'en' else 'en'
    alternatives = [alt for alt in alternates if alt[0] != lang]
    other = next((alt for alt in alternatives if alt[0] == preferred), alternatives[0] if alternatives else None)
    crumbs = [(t['home'], t['cta_href'])]
    if t['base'] != t['cta_href']:
        crumbs.append((t['hub_h1'], t['base']))
    crumbs.append((a['h1'], a['path']))
    ld = {'@context': 'https://schema.org', '@graph': [
        {'@type': 'Article', '@id': SITE + a['path'] + '#article', 'headline': a['h1'],
         'description': a['description'], 'inLanguage': lang, 'image': OG_IMAGE,
         'datePublished': a['published'], 'dateModified': a['updated'],
         'mainEntityOfPage': SITE + a['path'],
         'author': {'@type': 'Organization', 'name': 'Skinmetrics', 'url': SITE + '/'},
         'publisher': {'@id': SITE + '/#org'}, 'about': {'@id': SITE + '/#app'}},
        breadcrumb_ld(lang, crumbs)]}
    related = [s for s in siblings if s['slug'] != a['slug'] and not s['noindex']][:3]
    related_html = ''.join(
        f'<a class="card" href="{s["path"]}"><h3>{esc(s["h1"])}</h3><p>{esc(s["lede"])}</p>'
        f'<p><span class="link">{t["read"]}</span></p></a>' for s in related)
    related_section = f'''  <section class="legal-body guide-related">
    <div class="legal wide">
      <h2>{t["related"]}</h2>
      <div class="privc">{related_html}</div>
    </div>
  </section>''' if related else ''
    sources = ''
    if a.get('sources'):
        sources = (f'<h2 id="quellen">{t["sources"]}</h2><ul class="sources">' + ''.join(
            f'<li><a href="{esc(s["url"])}" target="_blank" rel="noopener">{esc(s["label"])}</a></li>'
            for s in a['sources']) + '</ul>')
    return '\n'.join([
        head(lang, a['title'], a['description'], a['path'], alternates, ld,
             with_skin_check=with_skin_check, with_routine=with_routine, noindex=a['noindex']),
        header(lang, other),
        f'''<main id="main">
  <article>
  <section class="legal-hero">
    <div class="legal">
      {breadcrumb_html(crumbs, t["breadcrumb"])}
      <h1 class="display">{esc(a["h1"])}</h1>
      <p class="sub">{esc(a["lede"])}</p>
      <p class="meta">{t["updated"]} <time datetime="{a["updated"]}">{nice_date(a["updated"], lang)}</time> · {t["by"]}</p>
    </div>
  </section>
  <section class="legal-body">
    <div class="legal">
{check_markup}{routine_markup}      {article_contents(a["body"] + sources, t["contents"])}
{a["body"]}
      <aside class="guide-cta">
        <img src="/assets/img/app-icon.png" width="56" height="56" alt="">
        <div>{cta_markup(lang, t, a['slug'])}</div>
      </aside>
      {sources}
      <p class="guide-disclaimer">{t["disclaimer"]}</p>
    </div>
  </section>
  </article>
{related_section}
</main>''',
        footer(lang)])


def hub_page(lang, articles, has_other):
    check_title(LANG[lang]['hub_title'], f'hub {lang}')
    t = LANG[lang]
    other_lang = 'en' if lang == 'de' else 'de'
    alternates = [(lang, t['base'])] + ([(other_lang, LANG[other_lang]['base'])] if has_other else [])
    crumbs = [(t['home'], t['cta_href']), (t['hub_h1'], t['base'])]
    ld = {'@context': 'https://schema.org', '@graph': [
        {'@type': 'CollectionPage', '@id': SITE + t['base'] + '#page', 'url': SITE + t['base'],
         'name': t['hub_title'], 'description': t['hub_desc'], 'inLanguage': lang,
         'isPartOf': {'@id': SITE + '/#site'},
         'hasPart': [{'@type': 'Article', 'headline': a['h1'], 'url': SITE + a['path']} for a in articles]},
        breadcrumb_ld(lang, crumbs)]}
    cards = ''.join(
        f'<a class="card" href="{a["path"]}"><h2>{esc(a["h1"])}</h2><p>{esc(a["lede"])}</p>'
        f'<p><span class="link">{t["read"]}</span></p></a>' for a in articles)
    if tool := PHOTO_COMPARE.get(lang):
        cards = (f'<a class="card" href="{tool["path"]}"><h2>{esc(tool["title"])}</h2>'
                 f'<p>{esc(tool["description"])}</p></a>' + cards)
    return '\n'.join([
        head(lang, t['hub_title'], t['hub_desc'], t['base'], alternates, ld),
        header(lang, (other_lang, LANG[other_lang]['base']) if has_other else None),
        f'''<main id="main">
  <section class="legal-hero">
    <div class="legal wide">
      {breadcrumb_html(crumbs, t["breadcrumb"])}
      <h1 class="display">{t["hub_h1"]}</h1>
      <p class="sub">{t["hub_lede"]}</p>
    </div>
  </section>
  <section class="legal-body">
    <div class="legal wide">
      <div class="privc guide-hub">{cards}</div>
    </div>
  </section>
</main>''',
        footer(lang)])


def tool_app_line(lang, t, tool):
    if LAUNCHED and STORE_URL:
        href, text, label = store_link('guide-' + tool['path'].strip('/').split('/')[-1]), tool['app_live'], t['cta_get']
    else:
        href, text, label = t['cta_href'], tool['app_soon'], t['cta_a']
    return f'<p>{esc(text)} <a href="{esc(href)}">{esc(label)}</a></p>'


def photo_compare_page(lang):
    t, tool = LANG[lang], PHOTO_COMPARE[lang]
    path = tool['path']
    alternates = [(code, copy['path']) for code, copy in PHOTO_COMPARE.items()]
    other_lang = 'de' if lang == 'en' else 'en'
    crumbs = [(t['home'], t['cta_href'])]
    if t['base'] != t['cta_href']:
        crumbs.append((t['hub_h1'], t['base']))
    crumbs.append((tool['title'], path))
    ld = {'@context': 'https://schema.org', '@graph': [
        {'@type': 'WebApplication', 'name': tool['title'], 'url': SITE + path,
         'description': tool['description'], 'inLanguage': lang, 'isAccessibleForFree': True,
         'publisher': {'@id': SITE + '/#org'}},
        breadcrumb_ld(lang, crumbs)]}
    slots = '\n'.join(f'''        <div class="compare-slot">
          <label for="photo-{i}">{esc(label)}</label>
          <input id="photo-{i}" type="file" accept="image/*" />
          <div class="compare-preview" data-alt="{esc(label)}"><p>{esc(tool["empty"])}</p></div>
          <p class="compare-error" role="status"></p>
        </div>''' for i, label in enumerate(tool['labels'], 1))
    return '\n'.join([
        head(lang, check_title(tool['title'] + TITLE_SUFFIX, f'tool {lang}'), tool['description'], path,
             alternates, ld, photo_tool=True),
        header(lang, (other_lang, PHOTO_COMPARE[other_lang]['path'])),
        f'''<main id="main">
  <section class="legal-hero">
    <div class="legal">
      {breadcrumb_html(crumbs, t["breadcrumb"])}
      <h1 class="display">{esc(tool["title"])}</h1>
      <p class="sub">{esc(tool["description"])}</p>
    </div>
  </section>
  <section class="legal-body">
    <div class="legal">
      <form class="photo-compare" data-error="{esc(tool["error"])}">
        <noscript><p>{esc(tool["no_script"])}</p></noscript>
        <div class="compare-demo" hidden>
          <button type="button" data-load-samples>{esc(tool["sample"])}</button>
          <p role="status" data-sample-notice="{esc(tool["sample_notice"])}"></p>
        </div>
        <div class="compare-grid">
{slots}
        </div>
        <div class="compare-options">
          <label><input id="photo-overlay" type="checkbox" disabled /> {esc(tool["overlay"])}</label>
          <label hidden>{esc(tool["blend"])} <input id="photo-blend" type="range" min="0" max="100" value="50" /></label>
          <button type="button" data-download-png data-label-comparison="{esc(tool['download'][0])}" data-label-overlay="{esc(tool['download'][1])}" hidden disabled>{esc(tool['download'][0])}</button>
          <button type="reset">{esc(tool["reset"])}</button>
        </div>
        <p class="compare-download-status" role="status" data-download-error="{esc(tool['download_error'])}"></p>
        <details class="compare-align" hidden>
          <summary>{esc(tool["align"])}</summary>
          <p>{esc(tool["align_help"])}</p>
          <label for="photo-offset-x">{esc(tool["position"][0])}</label>
          <input id="photo-offset-x" type="range" min="-35" max="35" value="0" />
          <label for="photo-offset-y">{esc(tool["position"][1])}</label>
          <input id="photo-offset-y" type="range" min="-35" max="35" value="0" />
          <label for="photo-size">{esc(tool["position"][2])}</label>
          <input id="photo-size" type="range" min="60" max="180" value="100" />
          <button type="button" data-reset-alignment>{esc(tool["reset_alignment"])}</button>
        </details>
      </form>
      <h2>{esc(tool["tip_title"])}</h2>
      <p>{esc(tool["tip"])}</p>
      <p>{esc(tool["about"])}</p>
      <p><a href="{tool["article"]}">{esc(tool["read"])}</a></p>
      {tool_app_line(lang, t, tool)}
    </div>
  </section>
</main>''',
        footer(lang)])


def main():
    state, new_state = load_state(), {}
    articles = [parse(p, state, new_state) for p in sorted(SRC.glob('*/*.html'))]
    order = json.loads((SRC / 'order.json').read_text()) if (SRC / 'order.json').exists() else []
    rank = {pair: i for i, pair in enumerate(order)}
    articles.sort(key=lambda a: (rank.get(a['pair'], 99), a['slug']))
    pairs = {}
    for a in articles:
        if not a['noindex']:  # noindex pages stay out of every hreflang cluster
            pairs.setdefault(a['pair'], []).append(a)
    by_lang = {}
    for a in articles:
        by_lang.setdefault(a['lang'], []).append(a)
    for lang, tool in PHOTO_COMPARE.items():
        t = LANG[lang]
        modified_date(state, new_state, 'tool:' + lang, tool['path'], _digest(
            json.dumps(tool, sort_keys=True, ensure_ascii=False), t['cta_a'], t['cta_href'], t['cta_get'],
            f'{LAUNCHED}|{STORE_URL}'), None)
    for lang, items in by_lang.items():
        for a in items:
            out = ROOT / a['path'].strip('/') / 'index.html'
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(article_page(a, items, pairs))
        if LANG[lang]['base'] == LANG[lang]['cta_href']:
            continue
        hub = ROOT / LANG[lang]['base'].strip('/') / 'index.html'
        hub.parent.mkdir(parents=True, exist_ok=True)
        other_lang = 'en' if lang == 'de' else 'de'
        listed = [a for a in items if not a['noindex']]
        modified_date(state, new_state, 'hub:' + lang, LANG[lang]['base'], _digest(
            LANG[lang]['hub_title'], LANG[lang]['hub_desc'], LANG[lang]['hub_lede'], LANG[lang]['hub_h1'],
            *(a['path'] for a in listed)), max([a['updated'] for a in listed] + (
                [new_state['tool:' + lang]['modified']] if 'tool:' + lang in new_state else [])))
        hub.write_text(hub_page(lang, listed, other_lang in by_lang))
    for lang, tool in PHOTO_COMPARE.items():
        photo_tool = ROOT / tool['path'].strip('/') / 'index.html'
        photo_tool.parent.mkdir(parents=True, exist_ok=True)
        photo_tool.write_text(photo_compare_page(lang))
    STATE_FILE.write_text(json.dumps(new_state, indent=1, sort_keys=True) + '\n')
    print(f'{len(articles)} articles across {len(by_lang)} languages and {len(PHOTO_COMPARE)} photo comparison tools')


if __name__ == '__main__':
    main()
