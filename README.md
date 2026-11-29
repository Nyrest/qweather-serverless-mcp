# QWeather Serverless MCP

Give every AI client you use live weather, forecasts, official alerts and air quality, from one gateway you own.

QWeather Serverless MCP sits between your AI clients and [QWeather](https://dev.qweather.com/). You add your QWeather credentials once, and ChatGPT, Claude, Gemini, or any MCP client can start answering questions like *"Will it rain in Shanghai in the next two hours?"*

## ✨ Features

- 🌦️ **25 read-only weather tools.** Forecasts, minute-level rain, alerts, air quality, history, cyclones, tides, solar and astronomy.
- 🔑 **Credential pool.** Multiple QWeather API keys or JWT credentials, encrypted at rest, with automatic failover on rate limits.
- 🎟️ **Scoped access tokens.** Per-client tokens for MCP and/or the HTTP API proxy, with optional tool and IP restrictions.
- 🔐 **OAuth 2.1.** Compatible MCP clients only need the URL.
- 🔔 **MCP Events.** Watch up to 8 locations at your chosen frequency and time zone. Nothing runs while disabled.
- ⚡ **Response caching** in Workers KV to save quota.
- 🖥️ **Web console** Configure everything in the WebUI.

## 🚀 Quick start

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Nyrest/qweather-serverless-mcp)

Generate a random `SETUP_KEY` with OpenSSL.

```sh
openssl rand -hex 32
```

Click the button, sign in to Cloudflare (the free plan works), and paste the generated value into `SETUP_KEY`. Save it for administrator setup and keep it stable across deployments. Cloudflare forks the repo and creates the D1 database, the KV namespace and the scheduler, then deploys and runs migrations.

1. Open your new Worker URL and create the administrator account using your `SETUP_KEY`.
2. Add a QWeather credential under **Credentials**. For JWT, the console can generate the Ed25519 key pair in your browser.
3. Create a token under **Access Tokens**. It's shown once, along with ready-to-paste config for your client.

Connect any client to `https://<your-gateway>/mcp` (Streamable HTTP) with OAuth, or send `X-API-Key: <token>` or `Authorization: Bearer <token>`.

The optional agent skill is served at `/skills/qweather/SKILL.md`.

## 🧰 Tools

| Category | Tools |
| --- | --- |
| Places | `search_cities`, `list_top_cities`, `search_points_of_interest`, `find_nearby_points_of_interest` |
| Weather | `get_current_weather`, `get_hourly_forecast`, `get_daily_forecast`, `get_city_current_weather`, `get_city_hourly_forecast`, `get_city_daily_forecast` |
| Precipitation | `get_minutely_precipitation` |
| Alerts and indices | `get_weather_alerts`, `get_weather_indices` |
| Air quality | `get_current_air_quality`, `get_hourly_air_quality`, `get_daily_air_quality` |
| History | `get_historical_weather` |
| Tropical cyclones | `list_tropical_cyclones`, `get_tropical_cyclone_track`, `get_tropical_cyclone_forecast` |
| Ocean, solar and astronomy | `get_tides`, `get_solar_radiation_forecast`, `get_sunrise_sunset`, `get_moonrise_moonset`, `get_solar_elevation` |

## 🌐 HTTP API proxy

Tokens with API access can call QWeather REST paths under `/api`, with pooling and caching:

```bash
curl -H "X-API-Key: $TOKEN" "https://<your-gateway>/api/v7/weather/now?location=101010100"
```

## ⚙️ Configuration

| Secret / variable | Required | Description |
| --- | --- | --- |
| `SETUP_KEY` | Yes | Unlocks administrator setup. Also encrypts stored credentials unless `DATA_ENCRYPTION_KEY` is set. |
| `DATA_ENCRYPTION_KEY` | No | Dedicated encryption key. Set it before adding credentials and never change it afterwards. |
| `OAUTH_CLIENT_METADATA_URLS` | No | Comma-separated allowlist of OAuth client metadata document URLs. |

Everything else, including caching, alert events, credentials and tokens, is managed in the console.

## 🛠️ Development

```bash
npm run db:local && npm run dev    # http://localhost:3000, no setup key needed locally
npm run typecheck
npm test                           # build + end-to-end smoke test
```

## 📚 Links

[QWeather docs](https://dev.qweather.com/docs/) · [API host](https://dev.qweather.com/docs/configuration/api-host/) · [Authentication](https://dev.qweather.com/docs/configuration/authentication/) · [Model Context Protocol](https://modelcontextprotocol.io/)
