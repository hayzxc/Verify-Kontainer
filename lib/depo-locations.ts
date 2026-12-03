import type { LocationData } from "@/types/inspection"

interface DepoPresetDefinition {
  name: string
  centerLat: number
  centerLng: number
  radiusMeters: number
  address: NonNullable<LocationData["address"]>
}

const EARTH_METERS_PER_DEG_LAT = 111_320
const EARTH_RADIUS_METERS = 6_371_000
// Covers the toFixed(6) rounding of generated points (~0.1 m).
const RADIUS_TOLERANCE_METERS = 1

export const DEPO_PRESETS = [
  {
    name: "Depo SPP",
    centerLat: -7.2238863,
    centerLng: 112.7235561,
    radiusMeters: 40,
    address: {
      name: "PT. Samudera Pranajaya Perkasa (Depo SPP)",
      street: "Jalan Tanjung Batu",
      city: "Surabaya",
      province: "Jawa Timur",
      postalCode: "60177",
      formatted:
        "PT. Samudera Pranajaya Perkasa (Depo SPP), Jalan Tanjung Batu, Perak Barat, Krembangan, Surabaya, Jawa Timur 60177",
    },
  },
  {
    name: "Depo Patriot",
    centerLat: -7.2336644,
    centerLng: 112.6980878,
    radiusMeters: 40,
    address: {
      name: "PT. Patriots Sakti Indonesia (Depo Patriot)",
      street: "Jalan Kalianak Barat No. 57A",
      city: "Surabaya",
      province: "Jawa Timur",
      postalCode: "60183",
      formatted:
        "PT. Patriots Sakti Indonesia (Depo Patriot), Jalan Kalianak Barat No. 57A, Asemrowo, Surabaya, Jawa Timur 60183",
    },
  },
  {
    name: "Depo DSS",
    centerLat: -7.2272799,
    centerLng: 112.7228364,
    radiusMeters: 40,
    address: {
      name: "PT. Depo Surabaya Sejahtera (DSS)",
      street: "Jalan Tanjung Sadari",
      city: "Surabaya",
      province: "Jawa Timur",
      postalCode: "60177",
      formatted:
        "PT. Depo Surabaya Sejahtera (DSS), Jalan Tanjung Sadari, Perak Barat, Krembangan, Surabaya, Jawa Timur 60177",
    },
  },
] as const satisfies readonly DepoPresetDefinition[]

export type DepoPreset = (typeof DEPO_PRESETS)[number]
export type DepoName = DepoPreset["name"]

export const DEFAULT_DEPO_NAME: DepoName = "Depo SPP"

function hasCoordinates(location: LocationData | null): location is LocationData {
  return typeof location?.latitude === "number" && typeof location.longitude === "number"
}

export function getDepoPreset(depoName?: string | null): DepoPreset | undefined {
  if (!depoName) return undefined
  return DEPO_PRESETS.find((preset) => preset.name === depoName)
}

export function canUseDepoPreset(role?: string | null): boolean {
  return role === "verificator" || role === "admin"
}

/**
 * Generates a uniformly distributed random LocationData point inside the depot's radius.
 */
export function generateDepoLocation(depoName?: string | null): LocationData | null {
  const preset = getDepoPreset(depoName)
  if (!preset) return null

  // sqrt(random) ensures uniform area density rather than clustering at the center
  const distanceMeters = preset.radiusMeters * Math.sqrt(Math.random())
  const bearingRadians = 2 * Math.PI * Math.random()

  const deltaLat = (distanceMeters * Math.cos(bearingRadians)) / EARTH_METERS_PER_DEG_LAT
  const metersPerDegLng = EARTH_METERS_PER_DEG_LAT * Math.cos((preset.centerLat * Math.PI) / 180)
  const deltaLng = (distanceMeters * Math.sin(bearingRadians)) / metersPerDegLng

  const latitude = Number((preset.centerLat + deltaLat).toFixed(6))
  const longitude = Number((preset.centerLng + deltaLng).toFixed(6))

  return {
    latitude,
    longitude,
    timestamp: new Date().toLocaleString("id-ID"),
    mapsLink: `https://maps.google.com/?q=${latitude},${longitude}`,
    address: { ...preset.address },
    source: "depo_preset",
  }
}

/**
 * Picks the location to use after the depot context changes. A real GPS/manual
 * point (or a legacy point without a source) is never replaced by a random one,
 * and a preset point is never carried over to a depot it does not belong to.
 */
export function nextDepoLocation(params: {
  role?: string | null
  current: LocationData | null
  depoName?: string | null
}): LocationData | null {
  const { role, current, depoName } = params
  if (!canUseDepoPreset(role)) return current
  if (hasCoordinates(current) && current.source !== "depo_preset") return current
  const generated = generateDepoLocation(depoName)
  if (generated) return generated
  return current?.source === "depo_preset" ? null : current
}

function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(a))
}

/**
 * Server-side guard for preset points: only verificator/admin may submit a new
 * one, and the point must lie inside the selected depot's radius. A preset point
 * already stored on the record (`locationUnchanged`) may be resent by any role
 * that can edit it, but must still match the depot.
 */
export function getDepoPresetLocationError(params: {
  role?: string | null
  location: Partial<Pick<LocationData, "latitude" | "longitude" | "source">> | null | undefined
  locationType?: string | null
  locationName?: string | null
  locationUnchanged?: boolean
}): { status: 400 | 403; message: string } | null {
  const { role, location, locationType, locationName, locationUnchanged = false } = params
  if (location?.source !== "depo_preset") return null
  if (!locationUnchanged && !canUseDepoPreset(role)) {
    return { status: 403, message: "Titik preset depo hanya untuk verifikator atau admin" }
  }

  const mismatch = { status: 400 as const, message: "Titik preset depo tidak sesuai dengan lokasi pemeriksaan" }
  const preset = getDepoPreset(locationName)
  if (locationType !== "depo" || !preset) return mismatch
  if (typeof location.latitude !== "number" || typeof location.longitude !== "number") return mismatch

  const distance = distanceMeters(preset.centerLat, preset.centerLng, location.latitude, location.longitude)
  if (distance > preset.radiusMeters + RADIUS_TOLERANCE_METERS) return mismatch
  return null
}
