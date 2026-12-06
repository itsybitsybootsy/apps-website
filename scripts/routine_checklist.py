"""Localized markup for the weekly skincare checklist in the routine guides."""

from html import escape

COPY = {
    'en': {
        'title': 'Weekly skincare checklist',
        'intro': 'Check off this week’s morning and evening routines. Your checks stay in this browser and start fresh each Monday. You can also print the checklist.',
        'morning': 'Morning', 'evening': 'Evening', 'day': 'Day',
        'days': ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'),
        'am': 'Cleanse → moisturize → apply sunscreen.',
        'pm': 'Remove makeup and sunscreen, cleanse, then moisturize.',
        'reset': 'Clear this week', 'print': 'Print checklist',
    },
    'de': {
        'title': 'Hautpflege-Checkliste für die Woche',
        'intro': 'Hake deine Routine morgens und abends ab. Die Häkchen bleiben in diesem Browser, und am Montag beginnt eine neue Woche. Du kannst die Checkliste auch ausdrucken.',
        'morning': 'Morgens', 'evening': 'Abends', 'day': 'Tag',
        'days': ('Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'),
        'am': 'Reinigen → Feuchtigkeitscreme → Sonnenschutz.',
        'pm': 'Make-up und Sonnenschutz entfernen, reinigen, dann eincremen.',
        'reset': 'Häkchen dieser Woche löschen', 'print': 'Checkliste drucken',
    },
}


def markup(lang):
    copy = COPY[lang]
    rows = '\n'.join(f'''        <tr>
          <th scope="row" id="routine-day-{i}">{escape(day)}</th>
          <td><label><input type="checkbox" aria-labelledby="routine-day-{i} routine-am" autocomplete="off"></label></td>
          <td><label><input type="checkbox" aria-labelledby="routine-day-{i} routine-pm" autocomplete="off"></label></td>
        </tr>''' for i, day in enumerate(copy['days'], 1))
    return f'''      <section class="routine-checklist" id="weekly-routine" aria-labelledby="routine-title" data-analytics-private>
        <h2 id="routine-title">{escape(copy['title'])}</h2>
        <p class="routine-intro">{escape(copy['intro'])}</p>
        <dl class="routine-order">
          <dt>{escape(copy['morning'])}</dt><dd>{escape(copy['am'])}</dd>
          <dt>{escape(copy['evening'])}</dt><dd>{escape(copy['pm'])}</dd>
        </dl>
        <table class="routine-week" aria-labelledby="routine-title">
          <thead><tr><th scope="col">{escape(copy['day'])}</th><th scope="col" id="routine-am">{escape(copy['morning'])}</th><th scope="col" id="routine-pm">{escape(copy['evening'])}</th></tr></thead>
          <tbody>
{rows}
          </tbody>
        </table>
        <div class="routine-actions" hidden>
          <button type="button" data-routine-reset>{escape(copy['reset'])}</button>
          <button type="button" data-routine-print>{escape(copy['print'])}</button>
        </div>
      </section>'''
