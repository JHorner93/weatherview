# Weatherview

A local map of UK rainfall radar, with optional wind and pressure overlays.

## Run

```
py -3 server.py
```

Open http://127.0.0.1:8765. Pass a port as the first argument to use a different one.

## Using it

Search for a UK town, use your location, or click the map. Play steps through the latest radar frames. Rain is on by default. Wind and pressure can be turned on from the bar along the bottom. Wind and pressure are hourly fields, so only one of them is shown at a time.

## Data

- Radar from [RainViewer](https://www.rainviewer.com/)
- Wind and pressure tiles from [WeatherAPI.com](https://www.weatherapi.com/)
- Forecasts from [Open-Meteo](https://open-meteo.com/)
- Place names from [Nominatim](https://nominatim.openstreetmap.org/copyright)
- Base map from Esri, HERE, Garmin, and [OpenStreetMap](https://www.openstreetmap.org/copyright)
