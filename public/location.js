// Shared by the browser (public/app.js) and the server (server.js), so both
// sides agree on what a valid task location looks like.
//
// A location is always the same small object, stored inside the task itself:
//   { latitude: 25.276987, longitude: 55.296249, accuracy: 15 }

/**
 * Returns a clean location object, or null if the value is missing or invalid.
 * Anything unexpected (extra keys, strings, out-of-range numbers) is dropped.
 */
export function sanitizeLocation(value) {
	if (!value || typeof value !== "object") return null;

	const { latitude, longitude, accuracy } = value;

	if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) return null;
	if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)
		return null;

	return {
		latitude,
		longitude,
		accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
	};
}

/** "25.27699, 55.29625" - 5 decimals is roughly 1 m, more than a phone can promise. */
export function formatCoordinates(location) {
	return `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}`;
}

/** "±15 m", or "" when the accuracy is unknown. */
export function formatAccuracy(location) {
	return Number.isFinite(location.accuracy)
		? `±${Math.round(location.accuracy)} m`
		: "";
}

/** External map link from the lecture (the app does not embed a map itself). */
export function mapUrl(location) {
	return `https://www.google.com/maps?q=${location.latitude},${location.longitude}`;
}
