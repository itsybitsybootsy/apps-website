(() => {
  const tool = document.querySelector('.photo-compare');
  if (!tool) return;

  const grid = tool.querySelector('.compare-grid');
  const overlay = tool.querySelector('#photo-overlay');
  const blend = tool.querySelector('#photo-blend');
  const blendRow = blend.closest('label');
  const alignment = tool.querySelector('.compare-align');
  const offsetX = tool.querySelector('#photo-offset-x');
  const offsetY = tool.querySelector('#photo-offset-y');
  const size = tool.querySelector('#photo-size');
  const alignmentControls = [offsetX, offsetY, size];
  const demo = tool.querySelector('.compare-demo');
  const demoButton = demo.querySelector('[data-load-samples]');
  const demoStatus = demo.querySelector('[role="status"]');
  const sampleUrls = ['/assets/img/hero/f/before-body.webp?v=2', '/assets/img/hero/f/after.webp?v=2'];
  const slots = Array.from(tool.querySelectorAll('.compare-slot'), slot => ({
    input: slot.querySelector('input'),
    viewport: slot.querySelector('.compare-preview'),
    error: slot.querySelector('[role="status"]'),
    url: null,
    image: null,
    pending: null,
    sample: false,
  }));

  function sync() {
    overlay.disabled = !slots.every(slot => slot.image);
    if (overlay.disabled) overlay.checked = false;
    grid.classList.toggle('is-overlay', overlay.checked);
    blendRow.hidden = !overlay.checked;
    alignment.hidden = !overlay.checked;
    grid.style.setProperty('--blend', String(Number(blend.value) / 100));
    grid.style.setProperty('--offset-x', offsetX.value + '%');
    grid.style.setProperty('--offset-y', offsetY.value + '%');
    grid.style.setProperty('--photo-scale', String(Number(size.value) / 100));
    demoButton.disabled = slots.some(slot => slot.url);
    const notice = slots.some(slot => slot.sample) ? demoStatus.dataset.sampleNotice : '';
    if (demoStatus.textContent !== notice) demoStatus.textContent = notice;
  }

  function resetAlignment() {
    alignmentControls.forEach(control => { control.value = control.defaultValue; });
  }

  function clear(slot) {
    if (slot.url?.startsWith('blob:')) URL.revokeObjectURL(slot.url);
    slot.url = null;
    slot.image = null;
    slot.pending = null;
    slot.sample = false;
    slot.viewport.classList.remove('has-photo');
    slot.viewport.querySelector('img')?.remove();
    slot.error.textContent = '';
  }

  async function loadPhoto(slot, url, sample) {
    slot.url = url;
    slot.sample = sample;
    const image = new Image();
    slot.pending = image;
    image.alt = slot.viewport.dataset.alt;
    image.src = url;
    try {
      await image.decode();
      if (slot.pending !== image) return;
      slot.pending = null;
      slot.image = image;
      slot.viewport.append(image);
      slot.viewport.classList.add('has-photo');
    } catch {
      if (slot.pending !== image) return;
      clear(slot);
      slot.input.value = '';
      slot.error.textContent = tool.dataset.error;
    }
    sync();
  }

  slots.forEach(slot => slot.input.addEventListener('change', () => {
    slots.filter(item => item.sample).forEach(clear);
    clear(slot);
    resetAlignment();
    const file = slot.input.files[0];
    if (file) loadPhoto(slot, URL.createObjectURL(file), false);
    sync();
  }));
  demoButton.addEventListener('click', () => {
    slots.forEach((slot, index) => {
      clear(slot);
      loadPhoto(slot, sampleUrls[index], true);
    });
    sync();
  });
  overlay.addEventListener('change', sync);
  blend.addEventListener('input', sync);
  alignmentControls.forEach(control => control.addEventListener('input', sync));
  tool.querySelector('[data-reset-alignment]').addEventListener('click', () => {
    resetAlignment();
    sync();
  });
  tool.addEventListener('reset', () => {
    slots.forEach(clear);
    overlay.checked = false;
    blend.value = blend.defaultValue;
    alignment.open = false;
    resetAlignment();
    sync();
  });
  sync();
  demo.hidden = false;
})();
