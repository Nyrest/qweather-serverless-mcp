---
name: qweather
description: Look up current weather, forecasts, official alerts, air quality, and related environmental data with QWeather tools. Use when a request depends on a location, date, or forecast horizon.
---

# QWeather

## Resolve the location once

- Call `search_cities` when the user gives a place name. Reuse the location ID and coordinates within the current task. Ask which place they mean when the results leave an ambiguity that could change the answer.
- Follow each tool's input schema. Some city weather tools accept a location ID, while alerts, air quality, and other point products require coordinates. Use GCJ-02 for coordinates in mainland China and WGS-84 elsewhere. [QWeather coordinate conventions](https://dev.qweather.com/en/docs/resource/glossary/)
- Use the user's requested language and units when the tool supports them. Some products fall back to the local language or English. Preserve the provider's local time or offset until you know the timezone the user needs.

## Choose the product that fits the question

- Use `get_current_weather` for current conditions, `get_hourly_forecast` for times within a day, and `get_daily_forecast` for multi-day outlooks. Give the observation or forecast time when it matters.
- Use `get_minutely_precipitation` for near-term rain or snow at a point. If coverage is unavailable, explain that and use an hourly forecast if it fits the request.
- Use `get_weather_alerts` for active hazards. Identify the issuing authority, severity, effective and expiry times, and the instructions relevant to the user. An update or cancellation can supersede an earlier alert. When triggered by a weather event, call `get_weather_alerts` to see what's currently active. [QWeather alert changes](https://dev.qweather.com/docs/api/warning/alert-changes/)
- Use historical observations for dates in the past. Check the product's available period before making claims about archived weather.
- For air quality, retain the named AQI standard and pollutant units. For marine or astronomical data, use the location type and date specified by the tool.
- Request only the products and forecast lengths needed to answer the question. Reuse a recent result when its observation time and intended use make that appropriate.

## Interpret and cite the results

- Distinguish a successful empty result such as `metadata.zeroResult` from a failed request. Report missing values as unavailable, and preserve zero measurements.
- Credit QWeather and reproduce every item in `metadata.attributions` verbatim. Include sources or the provider's page link from `refer` or `fxLink` when available. [QWeather attribution requirements](https://dev.qweather.com/docs/terms/attribution/)
- When the weather could affect a safety decision, direct readers to the issuer's latest guidance and make the data timestamp explicit.
- Use the error's guidance to correct malformed parameters. For an authentication, quota, or temporary upstream error, relay the limitation and avoid repeating the same request in a tight loop.
