(() => {
  const check = document.querySelector('.skin-check');
  if (!check) return;

  const form = check.querySelector('form');
  const zone = check.querySelector('#skin-zone');
  const cheeks = check.querySelector('#skin-cheeks');
  const result = check.querySelector('.skin-check-result');
  const patterns = {
    'shiny:shiny': 'oily',
    'shiny:tight': 'combination',
    'tight:shiny': 'combination',
    'shiny:comfortable': 'uneven',
    'comfortable:shiny': 'uneven',
    'tight:tight': 'dry',
    'tight:comfortable': 'dry',
    'comfortable:tight': 'dry',
    'comfortable:comfortable': 'balanced',
  };

  form.addEventListener('submit', event => {
    event.preventDefault();
    const pattern = patterns[zone.value + ':' + cheeks.value] || 'unclear';
    result.textContent = check.querySelector('[data-pattern="' + pattern + '"]').textContent;
  });
  form.addEventListener('change', () => { result.textContent = ''; });
  form.addEventListener('reset', () => { result.textContent = ''; });
  check.hidden = false;
})();
