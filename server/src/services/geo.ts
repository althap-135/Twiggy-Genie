const EARTH_RADIUS_KM = 6371;

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

/**
 * Estimate travel time in minutes from distance (city traffic ~ 18 km/h => ~3.3 min/km, min 6 min).
 */
export function estimateTravelMinutes(distanceKm: number): number {
  if (distanceKm <= 0.5) return 6;
  return Math.min(55, Math.max(6, Math.round(4 + distanceKm * 2.5)));
}

/**
 * ETA = prep_minutes + travel time based on restaurant lat/lng to user address lat/lng.
 */
export function computeEtaMinutes(
  prepMinutes: number,
  restLat: number,
  restLng: number,
  userLat: number,
  userLng: number
): { distanceKm: number; travelMinutes: number; etaMinutes: number } {
  const distanceKm = haversineDistanceKm(restLat, restLng, userLat, userLng);
  const travelMinutes = estimateTravelMinutes(distanceKm);
  return {
    distanceKm,
    travelMinutes,
    etaMinutes: Math.round(prepMinutes + travelMinutes),
  };
}

export function computeDeliveryFee(distanceKm: number): number {
  if (distanceKm <= 3) return 20;
  return Math.min(59, Math.round(20 + (distanceKm - 3) * 5));
}

export function computeTaxes(subtotal: number): number {
  return Math.round(subtotal * 0.05);
}
