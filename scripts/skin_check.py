"""Localized copy and markup for the private skin type self-check."""
from html import escape


COPY = {
    'en': {
        'title': 'Quick skin type self-check',
        'intro': 'Think about how your face usually looks and feels on an ordinary day. The check uses your observations. Your answers stay in this browser.',
        'zone': 'Forehead, nose and chin',
        'cheeks': 'Cheeks',
        'choose': 'Choose an observation',
        'options': ('Often shiny', 'Feels tight or looks flaky', 'Feels comfortable, with little shine', 'Hard to tell'),
        'submit': 'Show my pattern',
        'reset': 'Clear answers',
        'results': {
            'oily': 'An oily pattern is possible. You noticed regular shine in both areas. Look again before applying a product that leaves a shiny finish.',
            'combination': 'This resembles combination skin. One area tends to shine while another feels tight or looks flaky. Observe each area separately when comparing changes.',
            'uneven': 'You noticed shine in only one area. This could be a combination pattern. Check again on an ordinary day and see whether the other area also feels dry.',
            'dry': 'You noticed signs associated with dryness. Repeat the check on a typical day. Tightness directly after washing can also reflect the cleanser.',
            'balanced': 'Your observations suggest a balanced pattern. Neither area felt tight or looked noticeably shiny. Repeat the check if the pattern changes.',
            'unclear': 'There is not enough information to suggest a pattern. Compare the same two areas again in even light on a typical day.',
        },
    },
    'de': {
        'title': 'Kurzer Hauttyp-Check',
        'intro': 'Denk an einen normalen Tag. Wie sieht deine Haut meistens aus und wie fühlt sie sich an? Deine Antworten bleiben in diesem Browser.',
        'zone': 'Stirn, Nase und Kinn',
        'cheeks': 'Wangen',
        'choose': 'Beobachtung auswählen',
        'options': ('Glänzen häufig', 'Spannen oder schuppen', 'Fühlen sich angenehm an und glänzen kaum', 'Schwer einzuschätzen'),
        'submit': 'Ergebnis anzeigen',
        'reset': 'Antworten löschen',
        'results': {
            'oily': 'Die Beobachtungen deuten auf eher fettige Haut hin. Beide Bereiche glänzen häufig. Vergleiche sie noch einmal, bevor du ein Produkt aufträgst, das auf der Haut glänzt.',
            'combination': 'Das ähnelt Mischhaut. Ein Bereich glänzt, während der andere spannt oder schuppt. Beobachte beide Bereiche getrennt, wenn du Veränderungen vergleichen möchtest.',
            'uneven': 'Nur ein Bereich glänzt. Das kann zu Mischhaut passen. Achte an einem normalen Tag darauf, ob der andere Bereich auch trocken ist.',
            'dry': 'Du hast Zeichen bemerkt, die zu trockener Haut passen. Wiederhole den Check an einem normalen Tag. Spannt die Haut direkt nach dem Waschen, kann das auch am Reinigungsprodukt liegen.',
            'balanced': 'Deine Beobachtungen passen zu ausgeglichener Haut. Kein Bereich spannt oder glänzt auffällig. Wiederhole den Check, wenn sich das verändert.',
            'unclear': 'Die Angaben reichen für eine Einordnung noch nicht aus. Vergleiche die beiden Bereiche an einem normalen Tag noch einmal bei gleichmäßigem Licht.',
        },
    },
    'sv': {
        'title': 'Snabbt hudtypstest',
        'intro': 'Utgå från hur huden brukar se ut och kännas en vanlig dag. Testet bygger på dina egna observationer. Svaren stannar i webbläsaren.',
        'zone': 'Panna, näsa och haka',
        'cheeks': 'Kinder',
        'choose': 'Välj det som stämmer bäst',
        'options': ('Blir ofta blank', 'Stramar eller fjällar', 'Känns bekväm och glänser lite', 'Svårt att avgöra'),
        'submit': 'Visa resultat',
        'reset': 'Rensa svaren',
        'results': {
            'oily': 'Mönstret liknar fet hy. Båda områdena blir ofta blanka. Titta igen innan du använder en produkt som ger huden glans.',
            'combination': 'Mönstret liknar blandhy. Det ena området blir blankt medan det andra stramar eller fjällar. Jämför områdena var för sig när du följer förändringar.',
            'uneven': 'Du märker glans i bara ett område. Det kan passa in på blandhy. Titta igen en vanlig dag och lägg märke till om det andra området också känns torrt.',
            'dry': 'Du har sett tecken som kan höra ihop med torr hy. Upprepa testet en vanlig dag. Om huden stramar direkt efter tvätt kan det också bero på rengöringen.',
            'balanced': 'Dina observationer passar med balanserad hy. Inget område stramar eller blir tydligt blankt. Upprepa testet om det förändras.',
            'unclear': 'Det finns inte tillräckligt med information för att se ett mönster ännu. Jämför samma två områden igen i jämnt ljus en vanlig dag.',
        },
    },
    'pl': {
        'title': 'Szybki test typu cery',
        'intro': 'Pomyśl, jak zwykle wygląda i zachowuje się Twoja cera. Test opiera się na Twoich obserwacjach. Odpowiedzi zostają w tej przeglądarce.',
        'zone': 'Czoło, nos i broda',
        'cheeks': 'Policzki',
        'choose': 'Wybierz obserwację',
        'options': ('Często się błyszczy', 'Jest ściągnięta lub się łuszczy', 'Jest komfortowa i lekko się błyszczy', 'Trudno powiedzieć'),
        'submit': 'Zobacz wynik',
        'reset': 'Wyczyść odpowiedzi',
        'results': {
            'oily': 'To może być cera tłusta. W obu partiach często widać połysk. Przyjrzyj się skórze jeszcze raz przed nałożeniem produktu o błyszczącym wykończeniu.',
            'combination': 'To przypomina cerę mieszaną. Jedna partia się błyszczy, a druga jest ściągnięta lub się łuszczy. Porównuj te partie osobno.',
            'uneven': 'Połysk pojawia się tylko w jednej partii. To może być wzorzec cery mieszanej. Innego dnia sprawdź, czy druga partia jest również sucha.',
            'dry': 'Te obserwacje mogą wskazywać na suchość skóry. Powtórz test w zwykły dzień. Uczucie ściągnięcia tuż po myciu może też wynikać z produktu myjącego.',
            'balanced': 'Te obserwacje pasują do cery zrównoważonej. Żadna partia nie jest ściągnięta ani wyraźnie błyszcząca. Powtórz test, jeśli zauważysz zmianę.',
            'unclear': 'Brakuje informacji, aby określić wzorzec. Porównaj te same dwie partie jeszcze raz w równym świetle w zwykły dzień.',
        },
    },
    'da': {
        'title': 'Hurtig hudtypetest',
        'intro': 'Tænk på, hvordan huden normalt ser ud og føles. Testen bygger på det, du selv lægger mærke til. Dine svar bliver i browseren.',
        'zone': 'Pande, næse og hage',
        'cheeks': 'Kinder',
        'choose': 'Vælg det, der passer bedst',
        'options': ('Huden skinner ofte', 'Huden strammer eller skaller', 'Huden føles behagelig og skinner kun lidt', 'Svært at afgøre'),
        'submit': 'Se resultat',
        'reset': 'Ryd svar',
        'results': {
            'oily': 'Det ligner fedtet hud. Begge områder skinner ofte. Tjek igen, inden du bruger et produkt, der giver huden glans.',
            'combination': 'Det ligner kombineret hud. Det ene område skinner, mens det andet strammer eller skaller. Hold øje med områderne hver for sig, hvis du vil følge forandringer.',
            'uneven': 'Kun ét område skinner. Det kan passe med kombineret hud. Prøv igen en anden dag, og læg mærke til, om det andet område også føles tørt.',
            'dry': 'Det, du beskriver, kan passe med tør hud. Gentag testen på en almindelig dag. Hvis huden strammer lige efter vask, kan det også skyldes renseproduktet.',
            'balanced': 'Det, du beskriver, passer med en hud i balance. Ingen af områderne strammer eller skinner tydeligt. Gentag testen, hvis mønstret ændrer sig.',
            'unclear': 'Der er for få oplysninger til at se et mønster. Sammenlign de to områder på en almindelig dag i jævnt lys.',
        },
    },
}


def markup(lang):
    copy = COPY[lang]
    choices = f'<option value="">{escape(copy["choose"])}</option>' + ''.join(
        f'<option value="{value}">{escape(label)}</option>'
        for value, label in zip(('shiny', 'tight', 'comfortable', 'unknown'), copy['options'])
    )
    fields = ''.join(
        f'<label for="skin-{key}">{escape(copy[key])}'
        f'<select id="skin-{key}" required>{choices}</select></label>'
        for key in ('zone', 'cheeks')
    )
    patterns = ''.join(
        f'<span data-pattern="{key}" hidden>{escape(text)}</span>'
        for key, text in copy['results'].items()
    )
    return f'''<section class="skin-check" data-analytics-private aria-labelledby="skin-check-title" hidden>
  <h2 id="skin-check-title">{escape(copy["title"])}</h2>
  <p>{escape(copy["intro"])}</p>
  <form>
    <div class="skin-check-fields">{fields}</div>
    <div class="skin-check-actions">
      <button type="submit">{escape(copy["submit"])}</button>
      <button type="reset">{escape(copy["reset"])}</button>
    </div>
  </form>
  <div class="skin-check-result" role="status" aria-atomic="true"></div>
  {patterns}
</section>'''
