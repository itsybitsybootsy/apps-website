(function () {
  'use strict';
  var api = window.SkinmetricsI18n;
  var dialog = document.getElementById('language-dialog');
  if (!api || !dialog || !dialog.showModal) return;
  var panel = dialog.querySelector('.language-panel');
  var list = dialog.querySelector('[data-language-options]');
  var closeButton = dialog.querySelector('[data-language-close]');
  var reduced = window.matchMedia('(prefers-reduced-motion:reduce)');
  var automatic = list.querySelector('[data-language="auto"]');
  var browserHint = automatic.querySelector('[data-browser-language]');
  var links = Array.from(list.querySelectorAll('a[data-language]'));
  var options = [automatic].concat(links);
  var check = automatic.querySelector('.language-option-check');
  var languages = api.getLanguages(), animations = [];
  var opener = null, closing = false, version = 0, outsidePress = false;

  links.forEach(function (link) { link.appendChild(check.cloneNode(true)); });

  function syncSelection() {
    var browser = languages.find(function (language) { return language.code === api.getBrowserLocale(); });
    browserHint.textContent = browser ? browser.name : '';
    browserHint.hidden = !browser;
    var choice = api.getChoice();
    automatic.setAttribute('aria-pressed', String(choice === 'auto'));
    links.forEach(function (link) {
      link.setAttribute('aria-current', String(choice === link.dataset.language));
    });
  }

  function cancelMotion() {
    version++;
    animations.forEach(function (animation) { animation.onfinish = null; animation.cancel(); });
    animations = [];
  }
  function transition(opening, instant, fresh, done) {
    var fromOpacity = fresh ? '0' : getComputedStyle(dialog).opacity;
    var fromTransform = fresh ? 'translateY(10px) scale(.97)' : getComputedStyle(panel).transform;
    cancelMotion();
    if (instant || reduced.matches || !panel.animate) { done(); return; }
    var token = version;
    var timing = { duration:opening ? 200 : 160, easing:getComputedStyle(document.documentElement).getPropertyValue('--ease-out').trim() || 'ease-out' };
    var fade = dialog.animate([{ opacity:fromOpacity }, { opacity:opening ? 1 : 0 }], timing);
    var move = panel.animate([{ transform:fromTransform }, { transform:opening ? 'none' : 'translateY(10px) scale(.97)' }], timing);
    animations = [fade, move];
    fade.onfinish = function () { if (token === version) { cancelMotion(); done(); } };
  }
  function visible(element) { return element && element.isConnected && element.getClientRects().length && !element.closest('[inert]'); }
  function finishClose() {
    dialog.close(); closing = false;
    document.documentElement.classList.remove('language-dialog-open');
    var target = visible(opener) ? opener : document.querySelector('[data-desktop-menu-trigger]');
    if (visible(target)) target.focus({ preventScroll:true });
  }
  function close(instant) {
    if (!dialog.open || closing) return;
    closing = true;
    transition(false, !!instant, false, finishClose);
  }
  function open(event) {
    opener = event.currentTarget;
    var fresh = !dialog.open;
    closing = false;
    syncSelection();
    document.dispatchEvent(new CustomEvent('skinmetrics:languageopen'));
    document.documentElement.classList.add('language-dialog-open');
    if (fresh) dialog.showModal();
    closeButton.focus({ preventScroll:true });
    transition(true, event.detail === 0, fresh, function () {});
  }

  document.querySelectorAll('[data-language-open]').forEach(function (button) { button.addEventListener('click', open); });
  closeButton.addEventListener('click', function (event) { close(event.detail === 0); });
  dialog.addEventListener('cancel', function (event) { event.preventDefault(); close(true); });
  dialog.addEventListener('pointerdown', function (event) { outsidePress = event.target === dialog; });
  dialog.addEventListener('click', function (event) { if (outsidePress && event.target === dialog) close(false); });
  dialog.addEventListener('close', function () {
    cancelMotion(); closing = false;
    document.documentElement.classList.remove('language-dialog-open');
  });
  list.addEventListener('click', function (event) {
    var option = event.target.closest('[data-language]');
    if (!option || event.defaultPrevented) return;
    if (option !== automatic && (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
    event.preventDefault();
    api.select(option.dataset.language, true);
    close(event.detail === 0);
  });
  list.addEventListener('keydown', function (event) {
    var index = options.indexOf(document.activeElement), next = index;
    if (event.key === 'ArrowDown') next = Math.min(options.length - 1, index + 1);
    else if (event.key === 'ArrowUp') next = Math.max(0, index - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = options.length - 1;
    else return;
    event.preventDefault(); if (options[next]) options[next].focus();
  });
  document.addEventListener('skinmetrics:languagechange', function () { if (dialog.open) syncSelection(); });
  reduced.addEventListener('change', function () {
    if (!reduced.matches || !dialog.open) return;
    cancelMotion(); if (closing) finishClose();
  });
})();
