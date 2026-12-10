(() => {
  "use strict";

  const RADAR_URL = "https://api.rainviewer.com/public/weather-maps.json";
  const FIELD_TILES = "https://weathermaps.weatherapi.com";
  const GEO_URL = "https://geocoding-api.open-meteo.com/v1/search";
  const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
  const RADAR_NATIVE_ZOOM = 7;
  const PLAY_MS = 800;
  const POLL_MS = 90_000;
  const STALE_SECONDS = 25 * 60;

  const UK_BOUNDS = L.latLngBounds([49.6, -8.6], [60.9, 1.9]);

  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const zoneName = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    timeZoneName: "short",
  });

  const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];

  const WEATHER = {
    0: "Clear",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Rime fog",
    51: "Light drizzle",
    53: "Drizzle",
    55: "Heavy drizzle",
    56: "Freezing drizzle",
    57: "Heavy freezing drizzle",
    61: "Light rain",
    63: "Rain",
    65: "Heavy rain",
    66: "Freezing rain",
    67: "Heavy freezing rain",
    71: "Light snow",
    73: "Snow",
    75: "Heavy snow",
    77: "Snow grains",
    80: "Light showers",
    81: "Showers",
    82: "Heavy showers",
    85: "Snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm, hail",
    99: "Thunderstorm, heavy hail",
  };

  // Universal Blue stops from the RainViewer colour table. The readout is a
  // nearest-colour match to the tile, not a calibrated rain gauge.
  const ECHO_STOPS = [
    { dbz: 15, r: 136, g: 221, b: 238, label: "Light" },
    { dbz: 20, r: 0, g: 163, b: 224, label: "Light" },
    { dbz: 25, r: 0, g: 119, b: 170, label: "Moderate" },
    { dbz: 30, r: 0, g: 85, b: 136, label: "Moderate" },
    { dbz: 35, r: 255, g: 238, b: 0, label: "Heavy" },
    { dbz: 40, r: 255, g: 170, b: 0, label: "Heavy" },
    { dbz: 45, r: 255, g: 68, b: 0, label: "Intense" },
    { dbz: 50, r: 193, g: 0, b: 0, label: "Intense" },
    { dbz: 55, r: 255, g: 170, b: 255, label: "Extreme" },
    { dbz: 60, r: 255, g: 119, b: 255, label: "Extreme" },
    { dbz: 65, r: 255, g: 255, b: 255, label: "Extreme" },
    { dbz: 15, r: 191, g: 255, b: 255, label: "Light snow" },
    { dbz: 25, r: 127, g: 191, b: 255, label: "Light snow" },
    { dbz: 35, r: 79, g: 143, b: 255, label: "Moderate snow" },
    { dbz: 45, r: 47, g: 111, b: 255, label: "Moderate snow" },
    { dbz: 55, r: 0, g: 63, b: 255, label: "Heavy snow" },
  ];

  const els = {
    q: document.getElementById("q"),
    results: document.getElementById("results"),
    locate: document.getElementById("locate"),
    fit: document.getElementById("fit-uk"),
    place: document.getElementById("place"),
    placeName: document.getElementById("place-name"),
    placeRegion: document.getElementById("place-region"),
    placeBody: document.getElementById("place-body"),
    placeClose: document.getElementById("place-close"),
    play: document.getElementById("play"),
    playLabel: document.getElementById("play-label"),
    frames: document.getElementById("frames"),
    clock: document.getElementById("frame-clock"),
    age: document.getElementById("frame-age"),
    span: document.getElementById("frame-span"),
    opacity: document.getElementById("opacity"),
    opacityValue: document.getElementById("opacity-value"),
    refresh: document.getElementById("refresh"),
    status: document.getElementById("status"),
    legends: document.getElementById("legends"),
    layerRain: document.getElementById("layer-rain"),
    layerWind: document.getElementById("layer-wind"),
    layerPressure: document.getElementById("layer-pressure"),
  };

  const state = {
    host: "https://tilecache.rainviewer.com",
    frames: [],
    index: 0,
    generated: null,
    fetchedAt: 0,
    playing: false,
    playTimer: 0,
    pollTimer: 0,
    loadingRadar: false,
    place: null,
    placeToken: 0,
    echo: null,
    searchToken: 0,
    searchPlaces: [],
    searchActive: -1,
    statusTimer: 0,
    layers: { rain: true, wind: false, pressure: false },
    fieldStamp: "",
    fieldStampAt: 0,
    fieldToken: 0,
  };

  window.addEventListener("error", (event) => {
    document.documentElement.dataset.jsError = event.message || "script error";
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason && event.reason.message ? event.reason.message : String(event.reason);
    document.documentElement.dataset.jsError = reason;
  });

  const map = L.map("map", {
    zoomControl: false,
    attributionControl: false,
    minZoom: 5,
    maxZoom: 9,
    maxBounds: L.latLngBounds([46, -16], [64, 8]),
    maxBoundsViscosity: 0.85,
    zoomSnap: 0.5,
    wheelPxPerZoomLevel: 80,
  });

  map.createPane("labels");
  const labels = map.getPane("labels");
  labels.style.zIndex = "650";
  labels.style.pointerEvents = "none";
  map.createPane("fields");
  const fields = map.getPane("fields");
  fields.style.zIndex = "250";
  fields.style.pointerEvents = "none";
  map.createPane("radar");
  const radarPane = map.getPane("radar");
  radarPane.style.zIndex = "350";
  radarPane.style.pointerEvents = "none";
  map.getPane("markerPane").style.zIndex = "700";

  L.control.zoom({ position: "topright" }).addTo(map);

  const baseTiles = {
    maxZoom: 16,
    errorTileUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  };
  L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    baseTiles
  ).addTo(map);

  const radar = new RadarOverlay(map);
  const wind = new FieldOverlay(map, "wind");
  const pressure = new FieldOverlay(map, "pressure");

  const labelLayer = L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
    { ...baseTiles, pane: "labels" }
  );

  function syncLabels() {
    const want = map.getZoom() <= 6.5;
    const showing = map.hasLayer(labelLayer);
    if (want && !showing) labelLayer.addTo(map);
    if (!want && showing) map.removeLayer(labelLayer);
  }

  map.on("zoomend", syncLabels);

  const pin = L.marker([54.5, -3], {
    icon: L.divIcon({ className: "pin", iconSize: [16, 16], iconAnchor: [8, 8] }),
    interactive: false,
    keyboard: false,
  });

  function RadarOverlay(target) {
    this.map = target;
    this.opacity = 0.78;
    this.token = 0;
    this.url = "";
    this.layer = null;
  }

  RadarOverlay.prototype.options = function (opacity) {
    return {
      opacity,
      pane: "radar",
      tileSize: 256,
      maxNativeZoom: RADAR_NATIVE_ZOOM,
      maxZoom: 9,
      className: "radar-tiles",
      errorTileUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    };
  };

  RadarOverlay.prototype.setOpacity = function (value) {
    this.opacity = value;
    if (this.layer) this.layer.setOpacity(value);
  };

  RadarOverlay.prototype.show = function (url) {
    if (!url || (this.url === url && this.layer)) return;
    this.url = url;
    if (!this.layer) {
      this.layer = L.tileLayer(url, this.options(this.opacity)).addTo(this.map);
      return;
    }
    const token = ++this.token;
    const incoming = L.tileLayer(url, this.options(0));
    let settled = false;
    const reveal = () => {
      if (settled) return;
      settled = true;
      if (token !== this.token) {
        incoming.remove();
        return;
      }
      incoming.setOpacity(this.opacity);
      const previous = this.layer;
      this.layer = incoming;
      if (previous) {
        previous.setOpacity(0);
        setTimeout(() => previous.remove(), 40);
      }
    };
    incoming.once("load", reveal);
    incoming.addTo(this.map);
    setTimeout(reveal, 1000);
  };

  RadarOverlay.prototype.hide = function () {
    this.token += 1;
    if (this.layer) {
      this.layer.remove();
      this.layer = null;
    }
    this.url = "";
  };

  function FieldOverlay(target, kind) {
    this.map = target;
    this.kind = kind;
    this.stamp = "";
    this.layer = null;
  }

  FieldOverlay.prototype.tileUrl = function (stamp) {
    return `${FIELD_TILES}/${this.kind}/tiles/${stamp}/{z}/{x}/{y}.png`;
  };

  FieldOverlay.prototype.options = function (opacity) {
    return {
      opacity,
      pane: "fields",
      maxNativeZoom: 6,
      maxZoom: 9,
      className: "field-tiles",
      errorTileUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    };
  };

  FieldOverlay.prototype.show = function (stamp, opacity) {
    const url = this.tileUrl(stamp);
    if (!this.layer) {
      this.layer = L.tileLayer(url, this.options(opacity)).addTo(this.map);
      this.stamp = stamp;
      return;
    }
    this.layer.setOpacity(opacity);
    if (this.stamp !== stamp) {
      this.stamp = stamp;
      this.layer.setUrl(url);
    }
  };

  FieldOverlay.prototype.hide = function () {
    if (!this.layer) return;
    this.map.removeLayer(this.layer);
    this.layer = null;
    this.stamp = "";
  };

  FieldOverlay.prototype.setOpacity = function (opacity) {
    if (this.layer) this.layer.setOpacity(opacity);
  };

  function zoneLabel(date) {
    const part = zoneName.formatToParts(date).find((item) => item.type === "timeZoneName");
    const raw = part ? part.value : "";
    if (raw === "GMT" || raw === "UTC" || raw === "GMT+0" || raw === "GMT+00:00") return "GMT";
    if (raw === "BST" || raw === "GMT+1" || raw === "GMT+01:00") return "BST";
    return raw || "UK";
  }

  function formatAge(unixSeconds) {
    const minutes = Math.floor(Math.max(0, Date.now() / 1000 - unixSeconds) / 60);
    if (minutes < 1) return "under a minute ago";
    if (minutes === 1) return "1 minute ago";
    if (minutes < 60) return `${minutes} minutes ago`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours}h ${rest}m ago` : `${hours}h ago`;
  }

  function compass(degrees) {
    if (typeof degrees !== "number") return "";
    const index = Math.round((((degrees % 360) + 360) % 360) / 22.5) % 16;
    return COMPASS[index];
  }

  function formatTemp(value) {
    if (typeof value !== "number") return "—";
    return `${value.toFixed(1)}°`;
  }

  function formatCoord(lat, lon) {
    const ns = lat >= 0 ? "N" : "S";
    const ew = lon >= 0 ? "E" : "W";
    return `${Math.abs(lat).toFixed(2)}°${ns}, ${Math.abs(lon).toFixed(2)}°${ew}`;
  }

  function inUk(lat, lon) {
    return lat >= 49 && lat <= 61.2 && lon >= -9 && lon <= 2.6;
  }

  function showStatus(message, isError) {
    els.status.hidden = false;
    els.status.textContent = message;
    els.status.classList.toggle("is-error", Boolean(isError));
    clearTimeout(state.statusTimer);
    if (!isError) {
      state.statusTimer = setTimeout(() => {
        els.status.hidden = true;
      }, 4200);
    }
  }

  function clearStatus() {
    clearTimeout(state.statusTimer);
    els.status.hidden = true;
    els.status.classList.remove("is-error");
  }

  function frameUrl(frame) {
    return `${state.host}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`;
  }

  function parseFeed(data) {
    const host = String(data.host || state.host).replace(/\/$/, "");
    const past = Array.isArray(data.radar && data.radar.past) ? data.radar.past : [];
    const frames = past
      .filter((frame) => frame && typeof frame.time === "number" && typeof frame.path === "string")
      .map((frame) => ({ time: frame.time, path: frame.path }))
      .sort((a, b) => a.time - b.time);
    return { host, generated: data.generated, frames };
  }

  async function loadRadar(options) {
    const quiet = options && options.quiet;
    if (state.loadingRadar) return;
    state.loadingRadar = true;
    els.refresh.disabled = true;
    if (!quiet && !state.frames.length) {
      els.clock.textContent = "Loading radar…";
    }
    try {
      const response = await fetch(RADAR_URL, { cache: "no-store" });
      if (!response.ok) throw new Error(`Radar feed returned ${response.status}`);
      const feed = parseFeed(await response.json());
      if (!feed.frames.length) throw new Error("The radar feed has no frames");
      const previousTime = state.frames[state.index] ? state.frames[state.index].time : null;
      const previousLatest = state.frames.length ? state.frames[state.frames.length - 1].time : null;
      const followLatest = !state.frames.length || (!state.playing && state.index === state.frames.length - 1);
      state.host = feed.host;
      state.generated = feed.generated;
      state.frames = feed.frames;
      state.fetchedAt = Date.now();
      let nextIndex = feed.frames.length - 1;
      if (!followLatest && previousTime != null) {
        const kept = feed.frames.findIndex((frame) => frame.time === previousTime);
        nextIndex = kept >= 0 ? kept : feed.frames.length - 1;
      }
      renderFrameButtons();
      showFrame(nextIndex);
      els.play.disabled = feed.frames.length < 2;
      clearStatus();
      document.documentElement.dataset.radar = "ready";
      const latest = feed.frames[feed.frames.length - 1];
      if (!followLatest && previousLatest && latest.time !== previousLatest) {
        showStatus("A newer radar frame is in. Open the last frame to jump to it.");
      }
      if (Date.now() / 1000 - latest.time > STALE_SECONDS) {
        showStatus("The newest frame is older than usual. The feed may be delayed.", true);
      }
    } catch (error) {
      document.documentElement.dataset.radar = state.frames.length ? "ready" : "error";
      showStatus(error.message || "Couldn't reach the radar feed.", true);
      els.clock.textContent = state.frames.length ? els.clock.textContent : "Radar unavailable";
    } finally {
      state.loadingRadar = false;
      els.refresh.disabled = false;
    }
  }

  function renderFrameButtons() {
    els.frames.replaceChildren();
    state.frames.forEach((frame, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "frame";
      button.role = "option";
      button.dataset.index = String(index);
      button.textContent = clock.format(new Date(frame.time * 1000));
      if (index === state.frames.length - 1) button.classList.add("is-latest");
      button.addEventListener("click", () => {
        stopPlayback();
        showFrame(index);
      });
      els.frames.appendChild(button);
    });
  }

  function paintSelection() {
    const buttons = els.frames.querySelectorAll(".frame");
    buttons.forEach((button, index) => {
      const selected = index === state.index;
      button.classList.toggle("is-current", selected);
      button.setAttribute("aria-selected", selected ? "true" : "false");
    });
    const current = buttons[state.index];
    if (current) current.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function describeSpan() {
    const frames = state.frames;
    if (frames.length < 2) {
      els.span.textContent = frames.length ? "1 frame" : "";
      return;
    }
    const step = Math.round((frames[1].time - frames[0].time) / 60);
    const span = Math.round((frames[frames.length - 1].time - frames[0].time) / 60);
    els.span.textContent = `${frames.length} frames · every ${step} min · ${span} min`;
  }

  function paintClock() {
    const frame = state.frames[state.index];
    if (!frame) return;
    const when = new Date(frame.time * 1000);
    const latest = state.index === state.frames.length - 1;
    els.clock.textContent = `${clock.format(when)} ${zoneLabel(when)}${latest ? " · latest" : ""}`;
    const age = formatAge(frame.time);
    els.age.textContent = `Observed ${age}`;
    els.age.classList.toggle("is-stale", Date.now() / 1000 - frame.time > STALE_SECONDS);
    document.documentElement.dataset.frameTime = String(frame.time);
    document.documentElement.dataset.frameCount = String(state.frames.length);
  }

  function showFrame(index) {
    if (!state.frames.length) return;
    state.index = Math.max(0, Math.min(state.frames.length - 1, index));
    const frame = state.frames[state.index];
    if (state.layers.rain) radar.show(frameUrl(frame));
    paintSelection();
    paintClock();
    describeSpan();
    if (state.place && !state.playing) sampleEcho(state.place, state.placeToken);
  }

  function stopPlayback() {
    state.playing = false;
    clearTimeout(state.playTimer);
    els.play.setAttribute("aria-pressed", "false");
    els.playLabel.textContent = "Play";
  }

  function scheduleStep() {
    clearTimeout(state.playTimer);
    state.playTimer = setTimeout(() => {
      if (!state.playing) return;
      showFrame((state.index + 1) % state.frames.length);
      scheduleStep();
    }, PLAY_MS);
  }

  function startPlayback() {
    if (state.frames.length < 2) return;
    state.playing = true;
    els.play.setAttribute("aria-pressed", "true");
    els.playLabel.textContent = "Pause";
    if (state.index === state.frames.length - 1) showFrame(0);
    scheduleStep();
  }

  function togglePlay() {
    if (state.playing) {
      stopPlayback();
      if (state.place) sampleEcho(state.place, state.placeToken);
    } else {
      startPlayback();
    }
  }

  function fieldOpacity() {
    const value = Number(els.opacity.value) / 100;
    return Math.min(0.62, Math.max(0.22, value * 0.72));
  }

  function modelStamp(date) {
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    const day = String(date.getUTCDate()).padStart(2, "0");
    const hour = String(date.getUTCHours()).padStart(2, "0");
    return `${year}${month}${day}${hour}`;
  }

  function formatStamp(stamp) {
    return stamp && stamp.length >= 10 ? `${stamp.slice(8, 10)}:00 UTC` : "";
  }

  function probeTile(stamp) {
    return new Promise((resolve) => {
      const image = new Image();
      const timer = setTimeout(() => resolve(false), 8000);
      image.onload = () => {
        clearTimeout(timer);
        resolve(true);
      };
      image.onerror = () => {
        clearTimeout(timer);
        resolve(false);
      };
      image.src = `${FIELD_TILES}/wind/tiles/${stamp}/5/15/10.png`;
    });
  }

  async function currentFieldStamp() {
    const now = new Date();
    const hour = modelStamp(now);
    if (state.fieldStamp && state.fieldStampAt && Date.now() - state.fieldStampAt < 5 * 60 * 1000 && state.fieldStamp.slice(0, 10) === hour.slice(0, 10)) {
      return state.fieldStamp;
    }
    for (let back = 0; back < 4; back += 1) {
      const stamp = modelStamp(new Date(now.getTime() - back * 3600 * 1000));
      if (await probeTile(stamp)) {
        state.fieldStamp = stamp;
        state.fieldStampAt = Date.now();
        return stamp;
      }
    }
    state.fieldStamp = hour;
    state.fieldStampAt = Date.now();
    return hour;
  }

  function paintLayerButtons() {
    [
      ["rain", els.layerRain],
      ["wind", els.layerWind],
      ["pressure", els.layerPressure],
    ].forEach(([name, button]) => {
      const on = state.layers[name];
      button.classList.toggle("is-on", on);
      button.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function legendItem(label, start, end, barClass, note) {
    const row = document.createElement("div");
    row.className = "legend";
    row.setAttribute("aria-label", note ? `${label}, ${note}` : label);
    if (note) {
      const stamp = document.createElement("span");
      stamp.className = "legend-note";
      stamp.textContent = note;
      row.appendChild(stamp);
    }
    const from = document.createElement("span");
    from.textContent = start;
    const bar = document.createElement("span");
    bar.className = `legend-bar ${barClass}`;
    const to = document.createElement("span");
    to.textContent = end;
    row.append(from, bar, to);
    return row;
  }

  function paintLegends() {
    const when = formatStamp(state.fieldStamp);
    const items = [];
    if (state.layers.rain) items.push(legendItem("Radar colour scale, light to extreme", "Light", "Extreme", "legend-rain"));
    if (state.layers.wind) items.push(legendItem("Wind speed", "0", "51 m/s", "legend-wind", when));
    if (state.layers.pressure) items.push(legendItem("Pressure", "940", "1040 hPa", "legend-pressure", when));
    els.legends.replaceChildren(...items);
  }

  async function syncFields() {
    const token = ++state.fieldToken;
    const wantWind = state.layers.wind;
    const wantPressure = state.layers.pressure;
    if (!wantWind && !wantPressure) {
      wind.hide();
      pressure.hide();
      paintLegends();
      return;
    }
    const stamp = await currentFieldStamp();
    if (token !== state.fieldToken) return;
    const opacity = fieldOpacity();
    if (state.layers.wind) wind.show(stamp, opacity);
    else wind.hide();
    if (state.layers.pressure) pressure.show(stamp, opacity);
    else pressure.hide();
    paintLegends();
  }

  function toggleLayer(name) {
    const next = !state.layers[name];
    if (next && name === "wind") state.layers.pressure = false;
    if (next && name === "pressure") state.layers.wind = false;
    state.layers[name] = next;
    if (name === "rain" && !next) stopPlayback();
    paintLayerButtons();
    if (name === "rain") {
      if (next && state.frames[state.index]) radar.show(frameUrl(state.frames[state.index]));
      else radar.hide();
      radar.setOpacity(Number(els.opacity.value) / 100);
      paintLegends();
      return;
    }
    syncFields();
  }

  function fitUk() {
    map.fitBounds(UK_BOUNDS, {
      paddingTopLeft: [20, 92],
      paddingBottomRight: [20, 128],
    });
  }

  function moveMap(lat, lon) {
    const zoom = Math.min(map.getMaxZoom(), Math.max(map.getZoom(), 8));
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) map.setView([lat, lon], zoom);
    else map.flyTo([lat, lon], zoom, { duration: 0.7 });
  }

  function clearPlace() {
    state.placeToken += 1;
    state.place = null;
    pin.remove();
    els.place.hidden = true;
    els.placeBody.replaceChildren();
  }

  function selectPlace(place, move) {
    state.placeToken += 1;
    state.echo = null;
    const token = state.placeToken;
    state.place = place;
    els.place.hidden = false;
    els.placeName.textContent = place.name;
    els.placeRegion.textContent = place.region || "United Kingdom";
    els.placeBody.replaceChildren();
    const loading = document.createElement("p");
    loading.className = "place-message";
    loading.textContent = "Loading conditions…";
    els.placeBody.appendChild(loading);
    if (!map.hasLayer(pin)) pin.addTo(map);
    pin.setLatLng([place.latitude, place.longitude]);
    if (move) moveMap(place.latitude, place.longitude);
    loadConditions(place, token);
    sampleEcho(place, token);
    if (place.lookup) lookupName(place, token);
  }

  async function lookupName(place, token) {
    try {
      const response = await fetch(`/api/reverse?lat=${place.latitude}&lon=${place.longitude}`);
      if (token !== state.placeToken) return;
      if (!response.ok) {
        if (els.placeRegion.textContent.startsWith("Looking up")) els.placeRegion.textContent = "United Kingdom";
        return;
      }
      const data = await response.json();
      if (token !== state.placeToken || !data.name) return;
      els.placeName.textContent = data.name;
      if (data.region) els.placeRegion.textContent = data.region;
    } catch {
      if (token === state.placeToken && els.placeRegion.textContent.startsWith("Looking up")) {
        els.placeRegion.textContent = "United Kingdom";
      }
    }
  }

  async function loadConditions(place, token) {
    const url = new URL(FORECAST_URL);
    url.searchParams.set("latitude", place.latitude.toFixed(4));
    url.searchParams.set("longitude", place.longitude.toFixed(4));
    url.searchParams.set("current", "temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl");
    url.searchParams.set("hourly", "precipitation_probability,precipitation,temperature_2m");
    url.searchParams.set("forecast_hours", "8");
    url.searchParams.set("timezone", "Europe/London");
    url.searchParams.set("wind_speed_unit", "mph");
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error("forecast failed");
      const data = await response.json();
      if (token !== state.placeToken) return;
      renderConditions(data);
    } catch {
      if (token !== state.placeToken) return;
      els.placeBody.replaceChildren();
      const message = document.createElement("p");
      message.className = "place-message";
      message.textContent = "Conditions are unavailable for this point right now.";
      els.placeBody.appendChild(message);
      ensureEchoRow();
    }
  }

  function renderConditions(data) {
    const current = data.current || {};
    const interval = Math.round((current.interval || 900) / 60);
    els.placeBody.replaceChildren();

    const now = document.createElement("div");
    now.className = "now";
    const temp = document.createElement("div");
    temp.className = "temp";
    temp.textContent = formatTemp(current.temperature_2m);
    const condition = document.createElement("div");
    condition.className = "condition";
    const title = document.createElement("strong");
    title.textContent = WEATHER[current.weather_code] || "Conditions";
    const feels = document.createElement("div");
    feels.className = "muted";
    feels.textContent = `Feels ${formatTemp(current.apparent_temperature)}`;
    const rain = document.createElement("div");
    rain.className = "muted";
    const amount = typeof current.precipitation === "number" ? current.precipitation : 0;
    rain.textContent = amount > 0 ? `${amount.toFixed(1)} mm in the last ${interval} min` : `No rain in the last ${interval} min`;
    const wind = document.createElement("div");
    wind.className = "wind";
    const from = compass(current.wind_direction_10m);
    const speed = typeof current.wind_speed_10m === "number" ? Math.round(current.wind_speed_10m) : null;
    const gust = typeof current.wind_gusts_10m === "number" ? Math.round(current.wind_gusts_10m) : null;
    if (typeof current.wind_direction_10m === "number") {
      const arrow = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      arrow.setAttribute("viewBox", "0 0 16 16");
      arrow.setAttribute("aria-hidden", "true");
      arrow.style.transform = `rotate(${(current.wind_direction_10m + 180) % 360}deg)`;
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M8 2.5 V13.5 M8 2.5 L4.2 6.4 M8 2.5 L11.8 6.4");
      arrow.appendChild(path);
      wind.appendChild(arrow);
    }
    const windText = document.createElement("span");
    windText.textContent = speed == null ? "Wind unavailable" : `${from} ${speed} mph${gust ? `, gusts ${gust}` : ""}`;
    wind.appendChild(windText);
    condition.append(title, feels, rain, wind);
    if (typeof current.pressure_msl === "number") {
      const pressureLine = document.createElement("div");
      pressureLine.className = "muted";
      pressureLine.textContent = `${Math.round(current.pressure_msl)} hPa`;
      condition.appendChild(pressureLine);
    }
    now.append(temp, condition);

    const label = document.createElement("p");
    label.className = "hours-label";
    label.textContent = "Next 8 hours · bar is chance of rain";
    const hours = document.createElement("div");
    hours.className = "hours";
    const series = data.hourly || {};
    const times = series.time || [];
    for (let i = 0; i < Math.min(8, times.length); i += 1) {
      const probability = Number(series.precipitation_probability?.[i] ?? 0);
      const millimetres = Number(series.precipitation?.[i] ?? 0);
      const column = document.createElement("div");
      column.className = "hour";
      const value = document.createElement("b");
      value.textContent = `${Math.round(probability)}%`;
      if (millimetres >= 0.1) column.title = `${millimetres.toFixed(1)} mm`;
      const track = document.createElement("div");
      track.className = "track";
      const bar = document.createElement("i");
      bar.style.height = `${Math.max(4, Math.min(100, probability))}%`;
      bar.style.background = probability >= 70 ? "#ffb020" : probability >= 40 ? "#5ad7f2" : "#6e82a0";
      track.appendChild(bar);
      const hour = document.createElement("span");
      const match = /T(\d{2}):/.exec(times[i]);
      hour.textContent = match ? match[1] : "";
      column.append(value, track, hour);
      hours.appendChild(column);
    }

    els.placeBody.append(now, label, hours);
    ensureEchoRow();
  }

  function paintEcho() {
    const node = document.getElementById("echo-value");
    if (!node) return;
    if (!state.echo || state.echo.token !== state.placeToken) {
      node.textContent = "Reading the frame…";
      node.removeAttribute("title");
      return;
    }
    node.textContent = state.echo.label;
    node.title = state.echo.detail;
  }

  function ensureEchoRow() {
    if (!document.getElementById("echo")) {
      const row = document.createElement("div");
      row.className = "echo";
      row.id = "echo";
      const name = document.createElement("span");
      name.textContent = "Radar at this point";
      const value = document.createElement("strong");
      value.id = "echo-value";
      row.append(name, value);
      els.placeBody.appendChild(row);
    }
    paintEcho();
  }

  function readEcho(context, width, height) {
    const cx = Math.floor(width / 2);
    const cy = Math.floor(height / 2);
    const center = context.getImageData(cx, cy, 1, 1).data;
    const centerEcho = classifyEcho(center[0], center[1], center[2], center[3]);
    if (centerEcho.label !== "No echo") return centerEcho;

    let strongest = null;
    const radius = 24;
    for (let y = cy - radius; y <= cy + radius; y += 6) {
      for (let x = cx - radius; x <= cx + radius; x += 6) {
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const pixel = context.getImageData(x, y, 1, 1).data;
        if (!strongest || pixel[3] > strongest[3]) strongest = pixel;
      }
    }
    if (!strongest || strongest[3] < 40) return centerEcho;
    const nearby = classifyEcho(strongest[0], strongest[1], strongest[2], strongest[3]);
    if (nearby.label === "No echo") return centerEcho;
    return {
      label: `${nearby.label} nearby`,
      detail: `${nearby.detail} The exact point is clear.`,
    };
  }

  function classifyEcho(r, g, b, a) {
    if (a < 40) return { label: "No echo", detail: "No radar return on this frame." };
    let best = null;
    let bestDistance = Infinity;
    ECHO_STOPS.forEach((stop) => {
      const distance = (r - stop.r) ** 2 + (g - stop.g) ** 2 + (b - stop.b) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = stop;
      }
    });
    if (!best || bestDistance > 90 * 90) {
      return { label: "Echo", detail: "Return doesn't match a standard colour stop." };
    }
    return { label: best.label, detail: `Colour match, about ${best.dbz} dBZ.` };
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("tile failed"));
      image.src = url;
    });
  }

  async function sampleEcho(place, token) {
    const frame = state.frames[state.index];
    if (!frame) return;
    const frameTime = frame.time;
    ensureEchoRow();
    const zoom = Math.min(RADAR_NATIVE_ZOOM, Math.max(5, Math.round(map.getZoom())));
    const url = `${state.host}${frame.path}/256/${zoom}/${place.latitude.toFixed(4)}/${place.longitude.toFixed(4)}/2/1_1.png`;
    try {
      const image = await loadImage(url);
      if (token !== state.placeToken || state.playing) return;
      if (!state.frames[state.index] || state.frames[state.index].time !== frameTime) return;
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      const echo = readEcho(context, image.width, image.height);
      if (token !== state.placeToken) return;
      state.echo = { token, label: echo.label, detail: echo.detail };
      paintEcho();
    } catch {
      if (token !== state.placeToken) return;
      state.echo = { token, label: "Sample unavailable", detail: "The radar tile for this point did not load." };
      paintEcho();
    }
  }

  function hideResults() {
    els.results.hidden = true;
    els.results.replaceChildren();
    state.searchActive = -1;
    els.q.removeAttribute("aria-activedescendant");
  }

  function paintSearchActive() {
    const buttons = els.results.querySelectorAll("button");
    buttons.forEach((button, index) => {
      button.setAttribute("aria-selected", index === state.searchActive ? "true" : "false");
    });
  }

  async function runSearch(query) {
    const token = ++state.searchToken;
    const url = new URL(GEO_URL);
    url.searchParams.set("name", query);
    url.searchParams.set("count", "6");
    url.searchParams.set("language", "en");
    url.searchParams.set("format", "json");
    url.searchParams.set("countryCode", "GB");
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error("search failed");
      const data = await response.json();
      if (token !== state.searchToken || els.q.value.trim() !== query) return;
      const places = (data.results || [])
        .filter((place) => place.country_code === "GB")
        .sort((a, b) => {
          const aTown = String(a.feature_code || "").startsWith("PPL") ? 0 : 1;
          const bTown = String(b.feature_code || "").startsWith("PPL") ? 0 : 1;
          return aTown - bTown || (b.population || 0) - (a.population || 0);
        });
      renderResults(places);
    } catch {
      if (token !== state.searchToken) return;
      els.results.hidden = false;
      els.results.replaceChildren();
      const item = document.createElement("li");
      item.className = "empty";
      item.textContent = "Search is unavailable right now.";
      els.results.appendChild(item);
    }
  }

  function renderResults(places) {
    state.searchPlaces = places;
    els.results.replaceChildren();
    if (!places.length) {
      const item = document.createElement("li");
      item.className = "empty";
      item.textContent = "No UK places match that name.";
      els.results.appendChild(item);
      els.results.hidden = false;
      return;
    }
    places.forEach((place, index) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.role = "option";
      button.id = `place-option-${index}`;
      const name = document.createElement("strong");
      name.textContent = place.name;
      const meta = document.createElement("span");
      meta.textContent = [place.admin2, place.admin1].filter(Boolean).join(", ") || place.country;
      button.append(name, meta);
      button.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        chooseSearchResult(place);
      });
      item.appendChild(button);
      els.results.appendChild(item);
    });
    state.searchActive = 0;
    paintSearchActive();
    els.results.hidden = false;
  }

  function chooseSearchResult(place) {
    hideResults();
    els.q.value = place.name;
    selectPlace({
      name: place.name,
      region: [place.admin1, "United Kingdom"].filter(Boolean).join(", "),
      latitude: place.latitude,
      longitude: place.longitude,
    }, true);
  }

  let searchTimer = 0;
  els.q.addEventListener("input", () => {
    clearTimeout(searchTimer);
    state.searchPlaces = [];
    const query = els.q.value.trim();
    if (query.length < 2) {
      hideResults();
      return;
    }
    searchTimer = setTimeout(() => runSearch(query), 250);
  });

  els.q.addEventListener("keydown", (event) => {
    const buttons = [...els.results.querySelectorAll("button")];
    if (event.key === "ArrowDown" && buttons.length) {
      event.preventDefault();
      state.searchActive = (state.searchActive + 1) % buttons.length;
      paintSearchActive();
    } else if (event.key === "ArrowUp" && buttons.length) {
      event.preventDefault();
      state.searchActive = (state.searchActive - 1 + buttons.length) % buttons.length;
      paintSearchActive();
    } else if (event.key === "Enter") {
      event.preventDefault();
      const index = state.searchActive >= 0 ? state.searchActive : 0;
      if (state.searchPlaces[index]) chooseSearchResult(state.searchPlaces[index]);
    } else if (event.key === "Escape") {
      hideResults();
    }
  });

  document.querySelector(".search").addEventListener("submit", (event) => event.preventDefault());

  document.addEventListener("pointerdown", (event) => {
    if (!event.target.closest(".search")) hideResults();
  });

  els.locate.addEventListener("click", () => {
    if (!navigator.geolocation) {
      showStatus("This browser can't share your location.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lon = position.coords.longitude;
        if (!inUk(lat, lon)) {
          showStatus("That location is outside the UK radar view.");
          return;
        }
        selectPlace({
          name: formatCoord(lat, lon),
          region: "Looking up the nearest place…",
          latitude: lat,
          longitude: lon,
          lookup: true,
        }, true);
      },
      () => showStatus("Location permission was denied."),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 120000 }
    );
  });

  els.fit.addEventListener("click", fitUk);
  els.play.addEventListener("click", togglePlay);
  els.refresh.addEventListener("click", () => loadRadar());
  els.placeClose.addEventListener("click", clearPlace);

  els.opacity.addEventListener("input", () => {
    const value = Number(els.opacity.value);
    els.opacityValue.textContent = `${value}%`;
    els.opacity.setAttribute("aria-valuenow", String(value));
    radar.setOpacity(value / 100);
    const softer = fieldOpacity();
    wind.setOpacity(softer);
    pressure.setOpacity(softer);
  });

  els.layerRain.addEventListener("click", () => toggleLayer("rain"));
  els.layerWind.addEventListener("click", () => toggleLayer("wind"));
  els.layerPressure.addEventListener("click", () => toggleLayer("pressure"));

  map.on("click", (event) => {
    selectPlace({
      name: formatCoord(event.latlng.lat, event.latlng.lng),
      region: "Looking up the nearest place…",
      latitude: event.latlng.lat,
      longitude: event.latlng.lng,
      lookup: true,
    }, false);
  });

  document.addEventListener("keydown", (event) => {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (event.key === " " && tag !== "BUTTON") {
      event.preventDefault();
      togglePlay();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      stopPlayback();
      showFrame(state.index + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      stopPlayback();
      showFrame(state.index - 1);
    } else if (event.key === "Escape") {
      clearPlace();
    }
  });

  setInterval(paintClock, 30_000);
  state.pollTimer = setInterval(() => {
    if (document.visibilityState !== "visible") return;
    loadRadar({ quiet: true });
    if (state.layers.wind || state.layers.pressure) syncFields();
  }, POLL_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (Date.now() - state.fetchedAt > 60_000) loadRadar({ quiet: true });
    if (state.layers.wind || state.layers.pressure) syncFields();
  });

  fitUk();
  syncLabels();
  paintLayerButtons();
  paintLegends();
  document.documentElement.dataset.radar = "loading";
  loadRadar();
})();
