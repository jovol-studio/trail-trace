export const defaultSettings = { units: 'km', maxAccuracy: 100, recordingInterval: 2, keepAwake: true };
export function normalizeSettings(value = {}) {
  return {
    units: value?.units === 'mi' ? 'mi' : 'km',
    maxAccuracy: [25, 50, 100, 200].includes(value?.maxAccuracy) ? value.maxAccuracy : 100,
    recordingInterval: [2, 5, 10, 30, 60].includes(value?.recordingInterval) ? value.recordingInterval : 2,
    keepAwake: typeof value?.keepAwake === 'boolean' ? value.keepAwake : true,
  };
}
export function formatDistance(metres, units = 'km') {
  return `${(metres / (units === 'mi' ? 1609.344 : 1000)).toFixed(2)} ${units}`;
}
export function coordinateRows(track) {
  let index = 0;
  return (track?.segments || []).flatMap((segment, segmentIndex) => segment.map(p => ({
    index: ++index,
    segment: segmentIndex + 1,
    time: Number.isFinite(p.time) ? new Date(p.time).toLocaleString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : 'Not recorded',
    lat: p.lat.toFixed(6), lon: p.lon.toFixed(6),
    altitude: Number.isFinite(p.altitude) ? `${Math.round(p.altitude)} m` : 'Not recorded',
    accuracy: Number.isFinite(p.accuracy) ? `±${Math.round(p.accuracy)} m` : 'Not recorded',
  })));
}

export function exportFilename(extension, date = new Date()) {
  const stamp = [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((value, index) => String(value).padStart(index === 0 ? 4 : 2, '0')).join('');
  return `${stamp}-TrailTrace.${extension}`;
}
