import type { LocalToolSpec } from "./index.js";
import { getUserContext } from "../context.js";

export const GET_WEATHER_SPEC: LocalToolSpec = {
  name: "get_weather",
  description:
    "Get the current conditions AND a 7-day daily forecast for a place. Call this for any weather-related question — 'what's the weather', 'will it rain tomorrow', 'how cold is it Monday', 'will I need a jacket this week'. Returns today plus the next 6 days. You can either pass a location (e.g. 'Brooklyn', 'Paris, France') OR omit it to use the user's current geolocation (the browser has already shared their coordinates).",
  input_schema: {
    type: "object",
    properties: {
      location: {
        type: "string",
        description: "City or place name. Omit to use the user's current location.",
      },
    },
  },
};

// WMO weather interpretation codes — https://open-meteo.com/en/docs
const WMO: Record<number, string> = {
  0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast",
  45: "fog", 48: "freezing fog",
  51: "light drizzle", 53: "moderate drizzle", 55: "dense drizzle",
  56: "light freezing drizzle", 57: "dense freezing drizzle",
  61: "light rain", 63: "moderate rain", 65: "heavy rain",
  66: "light freezing rain", 67: "heavy freezing rain",
  71: "light snow", 73: "moderate snow", 75: "heavy snow",
  77: "snow grains",
  80: "light rain showers", 81: "moderate rain showers", 82: "violent rain showers",
  85: "light snow showers", 86: "heavy snow showers",
  95: "thunderstorm", 96: "thunderstorm with light hail", 99: "thunderstorm with heavy hail",
};

interface GeoResult { latitude: number; longitude: number; name: string; country?: string; admin1?: string; timezone?: string }
interface GeoResponse { results?: GeoResult[] }
interface WeatherResponse {
  current?: {
    temperature_2m: number;
    apparent_temperature: number;
    relative_humidity_2m: number;
    wind_speed_10m: number;
    weather_code: number;
  };
  daily?: {
    time: string[];
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_probability_max: number[];
    precipitation_sum: number[];
    wind_speed_10m_max: number[];
  };
}

function weekday(iso: string, tz?: string): string {
  // iso is "YYYY-MM-DD"; format with timezone so it names the right day locally.
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long", timeZone: tz,
  }).format(new Date(`${iso}T12:00:00Z`));
}

export async function getWeather(input: Record<string, unknown>): Promise<string> {
  const loc = typeof input.location === "string" ? input.location.trim() : "";

  // Resolve coordinates: either geocode the given string, or use the user's
  // live geolocation from the browser (passed through on this request).
  let hit: GeoResult;
  if (loc) {
    const geo = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(loc)}&count=1&language=en&format=json`,
    ).then((r) => r.json()) as GeoResponse;
    const found = geo.results?.[0];
    if (!found) return JSON.stringify({ error: `could not find location: ${loc}` });
    hit = found;
  } else {
    const user = getUserContext().location;
    if (!user) return JSON.stringify({ error: "no location given and user hasn't shared geolocation" });
    hit = { latitude: user.lat, longitude: user.lng, name: "your location" };
  }

  const tz = hit.timezone ?? "auto";
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${hit.latitude}&longitude=${hit.longitude}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max` +
    `&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch` +
    `&timezone=${encodeURIComponent(tz)}&forecast_days=7`;
  const w = await fetch(url).then((r) => r.json()) as WeatherResponse;
  const c = w.current;
  const d = w.daily;
  if (!c || !d) return JSON.stringify({ error: "weather data unavailable" });

  const place = [hit.name, hit.admin1, hit.country].filter(Boolean).join(", ");
  const forecast = d.time.map((iso, i) => ({
    date: iso,
    weekday: weekday(iso, hit.timezone),
    high_f: Math.round(d.temperature_2m_max[i]),
    low_f: Math.round(d.temperature_2m_min[i]),
    precip_chance_pct: d.precipitation_probability_max[i] ?? 0,
    precip_inches: Number((d.precipitation_sum[i] ?? 0).toFixed(2)),
    wind_max_mph: Math.round(d.wind_speed_10m_max[i]),
    condition: WMO[d.weather_code[i]] ?? `code ${d.weather_code[i]}`,
  }));

  return JSON.stringify({
    location: place,
    timezone: hit.timezone,
    current: {
      temperature_f: Math.round(c.temperature_2m),
      feels_like_f: Math.round(c.apparent_temperature),
      humidity_pct: Math.round(c.relative_humidity_2m),
      wind_mph: Math.round(c.wind_speed_10m),
      condition: WMO[c.weather_code] ?? `code ${c.weather_code}`,
    },
    forecast,
  });
}
