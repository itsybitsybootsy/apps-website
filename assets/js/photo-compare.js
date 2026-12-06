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
  const slots = Array.from(tool.querySelectorAll('.compare-slot'), slot => ({
    input: slot.querySelector('input'),
    viewport: slot.querySelector('.compare-preview'),
    error: slot.querySelector('[role="status"]'),
    url: null,
    image: null,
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
  }

  function resetAlignment() {
    alignmentControls.forEach(control => { control.value = control.defaultValue; });
  }

  function clear(slot) {
    if (slot.url) URL.revokeObjectURL(slot.url);
    slot.url = null;
    slot.image = null;
    slot.viewport.classList.remove('has-photo');
    slot.viewport.querySelector('img')?.remove();
    slot.error.textContent = '';
  }

  async function showPhoto(slot) {
    clear(slot);
    resetAlignment();
    sync();
    const file = slot.input.files[0];
    if (!file) return;

    const url = URL.createObjectURL(file);
    slot.url = url;
    const image = new Image();
    image.alt = slot.viewport.dataset.alt;
    image.src = url;
    try {
      await image.decode();
      if (slot.url !== url) return;
      slot.image = image;
      slot.viewport.append(image);
      slot.viewport.classList.add('has-photo');
    } catch {
      if (slot.url !== url) return;
      clear(slot);
      slot.input.value = '';
      slot.error.textContent = tool.dataset.error;
    }
    sync();
  }

  slots.forEach(slot => slot.input.addEventListener('change', () => showPhoto(slot)));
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
})();
