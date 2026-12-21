// Capture only the visible Leaflet tiles and vector overlays, never map controls.
const imageCache = new Map();
function loadImage(src, signal) {
  signal?.throwIfAborted();
  const cached = imageCache.get(src);
  if (cached && Date.now() - cached.time < 60000) return Promise.resolve(cached.image);
  imageCache.delete(src);
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const image = new Image();
    image.crossOrigin = 'anonymous';
    const cleanup = () => { clearTimeout(timeout); signal?.removeEventListener('abort', abort); image.onload = null; image.onerror = null; };
    const abort = () => { cleanup(); image.src = ''; reject(signal.reason); };
    const timeout = setTimeout(() => { cleanup(); image.src = ''; reject(new Error('Image loading timed out. Try again.')); }, 15000);
    image.onload = () => {
      cleanup();
      if (!src.startsWith('data:')) {
        imageCache.set(src, { image, time: Date.now() });
        while (imageCache.size > 32) imageCache.delete(imageCache.keys().next().value);
      }
      resolve(image);
    };
    image.onerror = () => { cleanup(); reject(new Error('This map provider could not export its tiles. Try Standard or another appearance.')); };
    signal?.addEventListener('abort', abort, { once: true });
    image.src = src;
  });
}

// Pixel filtering also works on browsers without CanvasRenderingContext2D.filter.
export function filterPixels(data, filter) {
  const transforms = [...filter.matchAll(/([\w-]+)\(([-.\d]+)(deg)?\)/g)];
  for (let i = 0; i < data.length; i += 4) {
    let rgb = [data[i], data[i + 1], data[i + 2]];
    for (const [, name, raw] of transforms) {
      const n = Number(raw), [r, g, b] = rgb;
      const luminance = .2126 * r + .7152 * g + .0722 * b;
      if (name === 'brightness') rgb = rgb.map(v => v * n);
      if (name === 'contrast') rgb = rgb.map(v => (v - 127.5) * n + 127.5);
      if (name === 'invert') rgb = rgb.map(v => v * (1 - n) + (255 - v) * n);
      if (name === 'grayscale') rgb = rgb.map(v => v * (1 - n) + luminance * n);
      if (name === 'saturate') rgb = rgb.map(v => luminance + (v - luminance) * n);
      if (name === 'sepia') rgb = [r * .393 + g * .769 + b * .189, r * .349 + g * .686 + b * .168, r * .272 + g * .534 + b * .131].map((v, j) => rgb[j] * (1 - n) + v * n);
      if (name === 'hue-rotate') {
        const c = Math.cos(n * Math.PI / 180), s = Math.sin(n * Math.PI / 180);
        rgb = [
          r * (.213 + c * .787 - s * .213) + g * (.715 - c * .715 - s * .715) + b * (.072 - c * .072 + s * .928),
          r * (.213 - c * .213 + s * .143) + g * (.715 + c * .285 + s * .140) + b * (.072 - c * .072 - s * .283),
          r * (.213 - c * .213 - s * .787) + g * (.715 - c * .715 + s * .715) + b * (.072 + c * .928 + s * .072),
        ];
      }
      rgb = rgb.map(v => Math.max(0, Math.min(255, v)));
    }
    data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2];
  }
}

// Request only the extra map strip used in this exported image, at the current tile zoom.
export function extensionTiles(map, layer, bounds, extraHeight) {
  const zoom = map.getZoom();
  const nativeZoom = Math.min(zoom, layer.options.maxNativeZoom ?? zoom);
  const factor = 2 ** (zoom - nativeZoom);
  const tileSize = layer.getTileSize().x;
  const size = tileSize * factor;
  const origin = map.getPixelBounds().min;
  const world = 2 ** nativeZoom;
  const result = [];
  for (let y = Math.floor((origin.y + bounds.height) / size); y <= Math.floor((origin.y + bounds.height + extraHeight - 1) / size); y++) {
    if (y < 0 || y >= world) continue;
    for (let x = Math.floor(origin.x / size); x <= Math.floor((origin.x + bounds.width - 1) / size); x++) {
      const coords = { x: ((x % world) + world) % world, y, z: nativeZoom };
      result.push({ src: layer.getTileUrl(coords), x: x * size - origin.x, y: y * size - origin.y, width: size, height: size });
    }
  }
  return result;
}

export function bannerOffset(mapHeight, routeBottom) {
  // Leave room for the 32px endpoint marker and a gap before the banner.
  const lift = Number.isFinite(routeBottom) ? Math.min(60, Math.max(0, mapHeight - routeBottom - 28)) : 0;
  return mapHeight - lift;
}

export async function captureMapPhoto(element, tripName, source) {
  const signal = source?.signal;
  signal?.throwIfAborted();
  // Snapshot all geometry before awaiting images, even while GPS updates continue.
  const bounds = element.getBoundingClientRect();
  const position = node => {
    const r = node.getBoundingClientRect();
    return { x: r.left - bounds.left, y: r.top - bounds.top, width: r.width, height: r.height };
  };
  const tiles = [...element.querySelectorAll('.leaflet-tile-pane img.leaflet-tile')].map(node => ({ node, src: node.currentSrc || node.src, ...position(node) }))
    .filter(t => t.x < bounds.width && t.y < bounds.height && t.x + t.width > 0 && t.y + t.height > 0);
  if (!tiles.length || tiles.some(t => !t.node.complete || !t.node.naturalWidth)) throw new Error('Wait for the map tiles to finish loading, then try again.');
  const overlays = [...element.querySelectorAll('.leaflet-overlay-pane svg'), ...element.querySelectorAll('.leaflet-marker-pane .route-endpoint svg')].map(node => {
    const rect = position(node), clone = node.cloneNode(true);
    clone.removeAttribute('style'); clone.removeAttribute('class');
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', rect.width); clone.setAttribute('height', rect.height);
    return { ...rect, src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone)) };
  });
  const filter = getComputedStyle(element.querySelector('.leaflet-tile-pane')).filter;
  const credits = element.querySelector('.leaflet-control-attribution')?.textContent?.trim() || '© OpenStreetMap contributors';
  const background = getComputedStyle(element).backgroundColor;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  // Credits wrap instead of disappearing on narrow phone exports.
  ctx.font = '10px sans-serif';
  const lines = []; let line = '';
  for (const word of credits.split(/\s+/)) {
    if (line && ctx.measureText(line + ' ' + word).width > bounds.width - 16) { lines.push(line); line = word; }
    else line += (line ? ' ' : '') + word;
  }
  if (line) lines.push(line);
  const creditHeight = lines.length * 13 + 8;
  const bannerBase = bannerOffset(bounds.height, source?.routeBottom);
  const extraHeight = bannerBase + 74 + creditHeight - bounds.height;
  const expanded = source ? extensionTiles(source.map, source.layer, bounds, extraHeight) : [];
  const allTiles = [...tiles, ...expanded];
  const pendingImages = new Map();
  const getImage = src => {
    if (!pendingImages.has(src)) pendingImages.set(src, loadImage(src, signal));
    return pendingImages.get(src);
  };
  const [images, vectors, icon] = await Promise.all([
    Promise.all(allTiles.map(tile => getImage(tile.src))),
    Promise.all(overlays.map(overlay => getImage(overlay.src))),
    getImage(new URL('./icons/android-chrome-512x512.png', import.meta.url).href),
  ]);
  signal?.throwIfAborted();
  const scale = 4096 / Math.max(bounds.width, bounds.height);
  canvas.width = Math.round(bounds.width * scale); canvas.height = Math.ceil((bounds.height + extraHeight) * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = background === 'rgba(0, 0, 0, 0)' ? '#e4f1f8' : background;
  ctx.fillRect(0, 0, bounds.width, bounds.height + extraHeight);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, bounds.width, bounds.height + extraHeight); ctx.clip();
  const filteredTiles = new Map();
  for (let i = 0; i < allTiles.length; i++) {
    signal?.throwIfAborted();
    const tile = allTiles[i];
    let image = images[i];
    if (filter && filter !== 'none') {
      if (!filteredTiles.has(tile.src)) {
        // Apply colour treatment to original tile pixels, not millions of enlarged pixels.
        const small = document.createElement('canvas');
        small.width = image.naturalWidth; small.height = image.naturalHeight;
        const smallContext = small.getContext('2d', { willReadFrequently: true });
        smallContext.drawImage(image, 0, 0);
        const pixels = smallContext.getImageData(0, 0, small.width, small.height);
        filterPixels(pixels.data, filter);
        smallContext.putImageData(pixels, 0, 0);
        filteredTiles.set(tile.src, small);
        await new Promise(resolve => setTimeout(resolve, 0));
        signal?.throwIfAborted();
      }
      image = filteredTiles.get(tile.src);
    }
    ctx.drawImage(image, tile.x, tile.y, tile.width, tile.height);
  }
  ctx.restore();
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, bounds.width, bounds.height); ctx.clip();
  overlays.forEach((overlay, i) => ctx.drawImage(vectors[i], overlay.x, overlay.y, overlay.width, overlay.height));
  ctx.restore();
  // Use spare map space when available, keeping the banner below route markers.
  ctx.fillStyle = 'rgba(255,255,255,.88)'; ctx.fillRect(12, bannerBase + 10, bounds.width - 24, 54);
  ctx.fillStyle = 'rgba(255,255,255,.94)'; ctx.fillRect(0, bannerBase + 74, bounds.width, creditHeight);
  ctx.font = '10px sans-serif';
  ctx.fillStyle = '#36566c'; ctx.textBaseline = 'top';
  lines.forEach((text, i) => ctx.fillText(text, 8, bannerBase + 74 + 4 + i * 13));
  const y = bannerBase + 10;
  ctx.drawImage(icon, 20, y + 7, 40, 40);
  ctx.fillStyle = '#243747'; ctx.font = '600 16px sans-serif';
  let title = tripName;
  while (title.length > 1 && ctx.measureText(title).width > bounds.width - 104) title = title.slice(0, -2).trimEnd() + '…';
  ctx.fillText(title, 70, y + 10);
  ctx.font = '11px sans-serif'; ctx.fillStyle = '#667b8c'; ctx.fillText('TrailTrace', 70, y + 32);
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal?.addEventListener('abort', abort, { once: true });
    canvas.toBlob(blob => {
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) return;
      if (blob) resolve(blob); else reject(new Error('Could not create the photo. Try again.'));
    }, 'image/png');
  });
}
