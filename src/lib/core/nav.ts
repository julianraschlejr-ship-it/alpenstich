import type { LatLon } from "./geo";

/* --------- Deep Links zur exakten Parkplatzeinfahrt (externe Autonavigation) --------- */
export function navLinks(p: LatLon) {
  const ll = `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${ll}&travelmode=driving`,
    apple: `https://maps.apple.com/?daddr=${ll}&dirflg=d`,
    waze: `https://waze.com/ul?ll=${ll}&navigate=yes`,
    geo: `geo:${ll}?q=${ll}`,
  };
}
