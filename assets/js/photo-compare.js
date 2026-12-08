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
  const downloadButton = tool.querySelector('[data-download-png]');
  const downloadStatus = tool.querySelector('.compare-download-status');
  const sampleUrls = ['/assets/img/hero/f/before-body.webp?v=2', '/assets/img/hero/f/after.webp?v=2'];
  let exporting = false;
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
    downloadButton.hidden = !slots.every(slot => slot.image && !slot.sample);
    downloadButton.disabled = downloadButton.hidden || exporting;
    const downloadLabel = overlay.checked ? downloadButton.dataset.labelOverlay : downloadButton.dataset.labelComparison;
    if (downloadButton.textContent !== downloadLabel) downloadButton.textContent = downloadLabel;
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

  function drawPhoto(context, image, x, y, width, height) {
    const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
    const imageWidth = image.naturalWidth * scale;
    const imageHeight = image.naturalHeight * scale;
    context.drawImage(image, x + (width - imageWidth) / 2, y + (height - imageHeight) / 2, imageWidth, imageHeight);
  }

  function renderComparison(images) {
    const width = 800;
    const height = 1000;
    const gap = 24;
    const header = 64;
    const canvas = document.createElement('canvas');
    canvas.width = overlay.checked ? width : width * 2 + gap;
    canvas.height = overlay.checked ? height : height + header;
    const context = canvas.getContext('2d', {alpha: false});
    context.fillStyle = '#efede8';
    context.fillRect(0, 0, canvas.width, canvas.height);

    if (overlay.checked) {
      drawPhoto(context, images[0], 0, 0, width, height);
      context.globalAlpha = Number(blend.value) / 100;
      context.translate(width * (0.5 + Number(offsetX.value) / 100), height * (0.5 + Number(offsetY.value) / 100));
      const scale = Number(size.value) / 100;
      context.scale(scale, scale);
      drawPhoto(context, images[1], -width / 2, -height / 2, width, height);
    } else {
      context.fillStyle = '#1f2321';
      context.font = '600 30px system-ui, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      images.forEach((image, index) => {
        const x = index * (width + gap);
        context.fillText(image.alt, x + width / 2, header / 2);
        drawPhoto(context, image, x, header, width, height);
      });
    }

    return canvas;
  }

  downloadButton.addEventListener('click', async () => {
    if (downloadButton.disabled) return;
    const images = slots.map(slot => slot.image);
    const isCurrent = () => slots.every((slot, index) => slot.image === images[index]);
    downloadStatus.textContent = '';
    exporting = true;
    sync();
    try {
      const canvas = renderComparison(images);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!isCurrent()) return;
      if (!blob) throw new Error('Empty image export');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'skinmetrics-photo-comparison.png';
      const url = link.href;
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      document.body.append(link);
      link.click();
      link.remove();
    } catch {
      if (isCurrent()) downloadStatus.textContent = downloadStatus.dataset.downloadError;
    } finally {
      exporting = false;
      sync();
    }
  });

  slots.forEach(slot => slot.input.addEventListener('change', () => {
    downloadStatus.textContent = '';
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
    downloadStatus.textContent = '';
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
