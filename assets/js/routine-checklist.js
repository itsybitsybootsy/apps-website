(() => {
  const checklist = document.querySelector('.routine-checklist');
  if (!checklist) return;

  const checks = Array.from(checklist.querySelectorAll('input[type="checkbox"]'));
  const reset = checklist.querySelector('[data-routine-reset]');
  const storageKey = 'skinmetrics.routineChecklist';
  let shownWeek;

  function weekOf(date) {
    const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
    monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
    return `${monday.getFullYear()}-${monday.getMonth() + 1}-${monday.getDate()}`;
  }

  function restore() {
    shownWeek = weekOf(new Date());
    let saved;
    try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch (_) { /* storage unavailable */ }
    const done = saved?.week === shownWeek && /^[01]{14}$/.test(saved.done) ? saved.done : '';
    checks.forEach((input, index) => { input.checked = done[index] === '1'; });
  }

  function save() {
    const done = checks.map(input => input.checked ? '1' : '0').join('');
    try { localStorage.setItem(storageKey, JSON.stringify({ week: shownWeek, done })); }
    catch (_) { /* the checklist still works for this visit */ }
  }

  checks.forEach(input => input.addEventListener('change', () => {
    const checked = input.checked;
    if (weekOf(new Date()) !== shownWeek) restore();
    input.checked = checked;
    save();
  }));
  reset.addEventListener('click', () => {
    shownWeek = weekOf(new Date());
    checks.forEach(input => { input.checked = false; });
    save();
  });
  checklist.querySelector('[data-routine-print]').addEventListener('click', () => window.print());
  window.addEventListener('storage', event => { if (event.key === storageKey || event.key === null) restore(); });
  window.addEventListener('pageshow', () => { if (weekOf(new Date()) !== shownWeek) restore(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && weekOf(new Date()) !== shownWeek) restore();
  });
  restore();
  checklist.querySelector('.routine-actions').hidden = false;
})();
