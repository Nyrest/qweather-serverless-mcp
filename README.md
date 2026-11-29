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

Click the button, sign in to Cloudflare (the free plan works) and enter a random `SETUP_KEY` of 24+ characters. Keep it stable. Cloudflare forks the repo and creates the D1 database, the KV namespace and the scheduler, then deploys and runs migrations.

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

### ChatGPT / Dots event delivery

The authenticated MCP endpoint supports signed webhook delivery for
`weather.alert.issued` in addition to the existing MCP 2.0 polling mode.
The alarm still reads the QWeather feed at the configured cadence; the Worker
pushes new alerts as they are observed. An active alert already stored when
a subscription starts is not sent again. Webhook replay cursors are not offered.

1. Apply D1 migration `0005_dots_webhooks.sql` before enabling webhooks.
2. Keep the deployment encryption key stable. Set `DOTS_WEBHOOK_ORIGINS` to a
   comma-separated list of exact, operator-verified callback HTTPS origins
   (scheme and hostname, no trailing slash). Do not accept arbitrary or
   user-controlled origins. The Worker checks public DNS before each
   request, does not follow redirects, and relies on Cloudflare's HTTPS fetch
   for the connection to these trusted origins; it does not pin DNS answers
   for external domains. Leave the list unset to keep webhooks disabled.
3. Enable weather events and configure monitored coordinates in the gateway.
   Connect or rescan the private plugin in ChatGPT. Check that
   `weather.alert.issued` appears, subscribe with a configured coordinate,
   verify a matching event reaches the Dot, and unsubscribe.

The webhook signing secret is encrypted in the subscription store; it is not
an application API key. Temporary delivery failures retry on later scheduler
runs, up to four retries, with a stable event ID and a new signature each time.
The webhook can only be subscribed to by a grant with weather-alert access.
Changing callback origins, configuring the deployment, or modifying the
live database are separate from applying this source patch.

[OpenAI MCP Events documentation](https://developers.openai.com/plugins/build/mcp-events)

#### Branch previews

Workers Builds should use `npx wrangler preview` for non-production branches.
The `previews` block keeps the scheduler and rate limits separate from production.
In Cloudflare **Previews Base**, bind `DB` and `CACHE` to dedicated test
resources and set a separate `SETUP_KEY` before exercising the preview's MCP
endpoint. Apply migrations to the test D1 first. The source change never binds
a preview to production D1 or KV.
