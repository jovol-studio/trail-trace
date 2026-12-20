const osm = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';
const france = '<a href="https://www.openstreetmap.fr/">OpenStreetMap France</a>';

// Real tile renderings and optional Standard colour treatments. No prefetching.
// Provider usage policies and deployment requirements are linked in README.md.
export const mapLayers = {
  standard: {
    name: 'Standard',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    maxNativeZoom: 19,
    attribution: osm,
  },
  cyclosm: {
    name: 'CyclOSM',
    url: 'https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png',
    maxNativeZoom: 20,
    attribution: `${osm} | <a href="https://www.cyclosm.org/">CyclOSM</a> | Tiles: ${france}`,
  },
  humanitarian: {
    name: 'Humanitarian',
    url: 'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
    maxNativeZoom: 19,
    attribution: `${osm} | Style: <a href="https://www.hotosm.org/">HOT</a> | Tiles: ${france}`,
  },
  france: {
    name: 'OSM France',
    url: 'https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png',
    maxNativeZoom: 20,
    attribution: `${osm} | Tiles: ${france}`,
  },
  germany: {
    name: 'OSM Germany',
    url: 'https://tile.openstreetmap.de/{z}/{x}/{y}.png',
    maxNativeZoom: 18,
    attribution: `${osm} | Tiles: <a href="https://www.openstreetmap.de/">OpenStreetMap Deutschland</a>`,
  },
  terrain: {
    name: 'Terrain',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    maxNativeZoom: 17,
    attribution: `${osm}, <a href="https://viewfinderpanoramas.org/">SRTM</a> | Style: &copy; <a href="https://opentopomap.org/">OpenTopoMap</a> (<a href="https://creativecommons.org/licenses/by-sa/3.0/">CC-BY-SA</a>)`,
  },
};

// These share Standard tiles; switching between them does not reload the imagery.
for (const [id, name] of Object.entries({ light: 'Light', dark: 'Dark', muted: 'Muted', warm: 'Warm', blueprint: 'Blueprint' })) {
  mapLayers[id] = { ...mapLayers.standard, name: `${name} (Standard colour style)` };
}
