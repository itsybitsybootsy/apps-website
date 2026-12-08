#!/usr/bin/env python3
"""Bundle the authored catalogues; the published site needs no build or server API."""
from pathlib import Path
import json
from build_guides import LANG as GUIDE_LOCALES, NOINDEX_PATHS, PHOTO_COMPARE, SRC as GUIDE_SOURCE, parse
from routine_checklist import COPY as ROUTINE_COPY
from skin_check import COPY as SKIN_CHECK_COPY
ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'assets/i18n'
schema = json.loads((SOURCE / 'schema.json').read_text())
registry = [
 ('de','Deutsch','de-de','de'),('en','English','en-us','en'),
 ('fr','Français','fr-fr','fr'),('es','Español','es-es','es'),
 ('it','Italiano','it-it','it'),('pt','Português','pt-pt','pt-pt'),
 ('pt-BR','Português (Brasil)','pt-br','pt-br'),('nl','Nederlands','nl-nl','nl'),
 ('sv','Svenska','sv-se','sv'),('da','Dansk','da-dk','da'),
 ('pl','Polski','pl-pl','pl'),('cs','Čeština','cs-cz','cs'),
 ('hu','Magyar','hu-hu','hu'),('ro','Română','ro-ro','ro'),
 ('ru','Русский','ru-ru','ru'),('uk','Українська','uk-ua','uk'),
 ('tr','Türkçe','tr-tr','tr'),('ar','العربية','ar-sa','ar'),
 ('he','עברית','he-il','iw'),('hi','हिन्दी','hi-in','hi'),
 ('ja','日本語','ja-jp','ja'),('ko','한국어','ko-kr','ko'),
 ('zh-Hans','简体中文','zh-cn','zh-cn'),('zh-Hant','繁體中文','zh-tw','zh-tw'),
 ('id','Bahasa Indonesia','id-id','id')]
catalog={'languages':[], 'locales':{}}
skin_checks = {}
routine_guides = {}
analysis_guides = {}
analysis_labels = {'de': 'Hautanalyse mit Beispiel ansehen', 'en': 'See a skin analysis example',
                   'sv': 'Se ett exempel på hudanalys', 'pl': 'Zobacz przykładową analizę skóry',
                   'da': 'Se et eksempel på en hudanalyse'}
tool_headings = {'de': 'Kostenlose Hautpflege-Tools', 'en': 'Free skincare tools',
                 'sv': 'Gratis verktyg för hudvård', 'pl': 'Bezpłatne narzędzia do pielęgnacji'}
for fragment in GUIDE_SOURCE.glob('*/*.html'):
 article = parse(fragment)
 code = article['lang']
 if article['pair'] == 'skin-type' and code in SKIN_CHECK_COPY:
  skin_checks[code] = {'href': article['path'], 'label': SKIN_CHECK_COPY[code]['title']}
 if article['pair'] == 'routine-order' and code in ROUTINE_COPY:
  routine_guides[code] = {'href': article['path'] + '#weekly-routine', 'label': ROUTINE_COPY[code]['title']}
 if article['pair'] == 'ai-skin-analysis' and code in analysis_labels and article['path'] not in NOINDEX_PATHS:
  analysis_guides[code] = {'href': article['path'], 'label': analysis_labels[code]}
for code,name,apple,play in registry:
 path=SOURCE / (code+'.json')
 if not path.exists():continue
 data=json.loads(path.read_text())
 if set(data)!=set(schema):raise ValueError(f'{code}: incorrect sections')
 flattened={}
 for section,keys in schema.items():
  values=data[section]
  if len(values)!=len(keys):raise ValueError(f'{code}.{section}: expected {len(keys)} values, got {len(values)}')
  for key,value in zip(keys,values):
   if not isinstance(value,str) or not value.strip():raise ValueError(f'{code}.{section}.{key}: empty translation')
   flattened[section+'.'+key]=value
 language={'code':code,'name':name,'dir':'rtl' if code in ('ar','he') else 'ltr'}
 if code in skin_checks:language['skinCheck']=skin_checks[code]
 if code in analysis_guides:language['analysisGuide']=analysis_guides[code]
 if code in tool_headings and code in skin_checks and code in routine_guides and code in PHOTO_COMPARE:
  photo = PHOTO_COMPARE[code]
  language['browserTools'] = {'heading': tool_headings[code], 'links': [
   skin_checks[code], {'href': photo['path'], 'label': photo['title']}, routine_guides[code]
  ]}
 guide_locale=GUIDE_LOCALES.get(code)
 if guide_locale and guide_locale['base']!=guide_locale['cta_href']:
  language['guideHref']=guide_locale['base']
 elif code in skin_checks:
  language['guideHref']=skin_checks[code]['href']
 badge=ROOT/'assets/img/badges'/('app-store-'+code+'.svg')
 if badge.exists():language['apple']='/assets/img/badges/'+badge.name
 badge=ROOT/'assets/img/badges'/('google-play-'+code+'.png')
 if badge.exists():language['play']='/assets/img/badges/'+badge.name
 catalog['languages'].append(language)
 catalog['locales'][code]=flattened
(ROOT/'assets/js/locales.js').write_text('/* Authored translations. Rebuild with python3 scripts/build_locales.py. */\nwindow.SkinmetricsCatalog = '+json.dumps(catalog,ensure_ascii=False,separators=(',',':'))+';\n')
print(f'{len(catalog["languages"])} complete languages, {len(catalog["locales"]["en"])} entries each')
