export function distanceBetween(a, b) {
  const rad = degrees => degrees * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}
export function distance(segments) {
  return segments.reduce((total, points) => total + points.slice(1).reduce((sum, point, i) => sum + distanceBetween(points[i], point), 0), 0);
}
export function validPoint(p) {
  return p && Number.isFinite(p.lat) && Math.abs(p.lat) <= 90 && Number.isFinite(p.lon) && Math.abs(p.lon) <= 180;
}
export function appendPoint(points, point) {
  const same = other => other && other.lat === point.lat && other.lon === point.lon;
  // Retain arrival and latest departure time for each consecutive stationary run.
  if (same(points.at(-1)) && same(points.at(-2))) points[points.length - 1] = point;
  else points.push(point);
  return points;
}
export function compactSegments(segments) {
  return segments.map(segment => segment.reduce(appendPoint, []));
}
export const accuracyNamespace = 'urn:trailtrace:gpx:1';
export function readGPXAccuracy(node) {
  const extensions = [...node.children].find(child => child.localName === 'extensions' && child.namespaceURI === node.namespaceURI);
  const element = extensions && [...extensions.children].find(child => child.localName === 'accuracy' && child.namespaceURI === accuracyNamespace);
  const text = element?.textContent?.trim();
  if (!text) return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? value : null;
}
export function toGPX(track) {
  const escape = value => String(value).replace(/[<>&"']/g, c => ({'<':'&lt;', '>':'&gt;', '&':'&amp;', '"':'&quot;', "'":'&apos;'}[c]));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="TrailTrace" xmlns="http://www.topografix.com/GPX/1/1" xmlns:tt="${accuracyNamespace}"><trk><name>${escape(track.name)}</name>${track.segments.filter(s => s.length).map(s => `<trkseg>${s.map(p => `<trkpt lat="${p.lat}" lon="${p.lon}">${Number.isFinite(p.altitude) ? `<ele>${p.altitude}</ele>` : ''}${Number.isFinite(p.time) ? `<time>${new Date(p.time).toISOString().replace(/\.\d{3}Z$/, 'Z')}</time>` : ''}${Number.isFinite(p.accuracy) && p.accuracy >= 0 ? `<extensions><tt:accuracy>${p.accuracy}</tt:accuracy></extensions>` : ''}</trkpt>`).join('')}</trkseg>`).join('')}</trk></gpx>`;
}
