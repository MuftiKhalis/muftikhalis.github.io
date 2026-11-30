/* Interactive map: search by coordinates or place name, click to read coordinates, measure distance and area. */
(function () {
  if (typeof document === "undefined" || typeof L === "undefined" || !window.Geo) return;
  var G = window.Geo;
  if (window.geodesic || window.GeographicLib) G.useGeodesic(window.geodesic || window.GeographicLib);

  function load(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  var mapEl = document.getElementById("map");
  if (!mapEl) return;

  var form = document.getElementById("map-form");
  var input = document.getElementById("map-q");
  var results = document.getElementById("map-results");
  var info = document.getElementById("map-info");
  var statusEl = document.getElementById("map-status");
  var locateBtn = document.getElementById("map-locate");
  var measureBtn = document.getElementById("map-measure-btn");
  var measureBox = document.getElementById("map-measure");

  var map = L.map(mapEl, { zoomControl: false, maxZoom: 19 }).setView([5.5483, 95.3238], 12);
  L.control.zoom({ position: "bottomright" }).addTo(map);

  /* OpenStreetMap needs no API key. In dark mode its tiles are inverted with CSS (class "tiles-themed"). */
  var osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    maxNativeZoom: 19,
    className: "tiles-themed",
    attribution: "&copy; OpenStreetMap contributors",
  });
  var terrain = L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
    subdomains: "abc",
    maxZoom: 19,
    maxNativeZoom: 17,
    attribution: 'Map data &copy; OpenStreetMap contributors, SRTM | Style &copy; <a href="https://opentopomap.org" target="_blank" rel="noopener noreferrer">OpenTopoMap</a> (CC-BY-SA)',
  });
  var esri = L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    { maxZoom: 19, maxNativeZoom: 17, attribution: "Tiles &copy; Esri, Maxar, Earthstar Geographics" }
  );

  /* Optional MapTiler: set "maptiler_key" in tools/config.json. If it fails (quota, bad key), we fall back to the layers above. */
  var mtKey = (document.querySelector('meta[name="maptiler-key"]') || {}).content || "";
  var MT_ATTR = '&copy; <a href="https://www.maptiler.com/copyright/" target="_blank" rel="noopener noreferrer">MapTiler</a> &copy; OpenStreetMap contributors';
  function mtStreetsUrl() {
    var dark = document.documentElement.getAttribute("data-mode") === "dark";
    return "https://api.maptiler.com/maps/" + (dark ? "streets-v2-dark" : "streets-v2") + "/{z}/{x}/{y}.png?key=" + mtKey;
  }
  var mtStreets = mtKey ? L.tileLayer(mtStreetsUrl(), { maxZoom: 19, attribution: MT_ATTR }) : null;
  var mtSat = mtKey ? L.tileLayer("https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=" + mtKey, { maxZoom: 19, attribution: MT_ATTR }) : null;

  var current = mtKey ? { map: mtStreets, terrain: terrain, satellite: mtSat } : { map: osm, terrain: terrain, satellite: esri };
  var control = null;
  function setLayers(set) {
    if (control) map.removeControl(control);
    var obj = {};
    obj[t("map.layer.map")] = set.map;
    obj[t("map.layer.terrain")] = set.terrain;
    obj[t("map.layer.satellite")] = set.satellite;
    control = L.control.layers(obj, null, { position: "topright" }).addTo(map);
    current = set;
  }
  current.map.addTo(map);
  setLayers(current);
  L.control.scale({ imperial: false, position: "bottomleft" }).addTo(map);

  if (mtKey) {
    document.addEventListener("themechange", function () { mtStreets.setUrl(mtStreetsUrl()); });
    var failures = 0;
    var fellBack = false;
    [mtStreets, mtSat].forEach(function (layer) {
      layer.on("tileload", function () { failures = 0; });
      layer.on("tileerror", function () {
        failures++;
        if (failures < 6 || fellBack) return;
        fellBack = true;
        var onSat = map.hasLayer(mtSat);
        map.removeLayer(mtStreets);
        map.removeLayer(mtSat);
        var set = { map: osm, terrain: terrain, satellite: esri };
        (onSat ? set.satellite : set.map).addTo(map);
        setLayers(set);
        statusEl.textContent = t("map.maptiler.fallback");
      });
    });
  }

  ["map-ui", "map-info", "map-measure"].forEach(function (id) {
    var el = document.getElementById(id);
    if (el && L.DomEvent) {
      L.DomEvent.disableClickPropagation(el);
      L.DomEvent.disableScrollPropagation(el);
    }
  });

  var pinIcon = L.divIcon({ className: "pin", html: "<span></span>", iconSize: [24, 24], iconAnchor: [12, 12] });
  var marker = null;

  function fmt(n) {
    return n.toFixed(5);
  }

  function place(lat, lng, name, zoom) {
    if (marker) marker.setLatLng([lat, lng]);
    else marker = L.marker([lat, lng], { icon: pinIcon, keyboard: false }).addTo(map);
    if (zoom) map.setView([lat, lng], zoom);

    var decimal = fmt(lat) + ", " + fmt(lng);
    info.textContent = "";
    if (name) {
      var title = document.createElement("strong");
      title.textContent = name;
      info.appendChild(title);
    }
    var dec = document.createElement("div");
    dec.textContent = decimal;
    var dms = document.createElement("div");
    dms.className = "map-dms";
    dms.textContent = G.toDMS(lat, true) + " " + G.toDMS(lng, false);
    info.appendChild(dec);
    info.appendChild(dms);

    var row = document.createElement("div");
    row.className = "map-actions";
    var copy = document.createElement("button");
    copy.type = "button";
    copy.className = "btn btn-quiet";
    copy.textContent = t("map.copy");
    copy.addEventListener("click", function () {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(decimal).then(
          function () { copy.textContent = t("map.copied"); },
          function () { copy.textContent = t("map.copyfail"); }
        );
      } else {
        copy.textContent = t("map.copyunsupported");
      }
      setTimeout(function () { copy.textContent = t("map.copy"); }, 1500);
    });
    var osm = document.createElement("a");
    osm.href = "https://www.openstreetmap.org/?mlat=" + lat + "&mlon=" + lng + "#map=16/" + lat + "/" + lng;
    osm.target = "_blank";
    osm.rel = "noopener noreferrer";
    osm.textContent = t("map.osm");
    var share = document.createElement("button");
    share.type = "button";
    share.className = "btn btn-quiet";
    share.textContent = t("map.link.copy");
    share.addEventListener("click", function () {
      var url = location.origin + location.pathname + "#" + lat.toFixed(5) + "," + lng.toFixed(5);
      var done = function (ok) {
        share.textContent = t(ok ? "map.link.copied" : "map.copyfail");
        setTimeout(function () { share.textContent = t("map.link.copy"); }, 1500);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(function () { done(true); }, function () { done(false); });
      else done(false);
    });
    row.appendChild(copy);
    row.appendChild(share);
    row.appendChild(osm);
    info.appendChild(row);
  }

  /* ---------- Measure ---------- */

  var measuring = false;
  var pts = [];
  var shape = L.layerGroup().addTo(map);
  var segLabels = L.layerGroup().addTo(map);
  var vertices = L.layerGroup().addTo(map);
  var accuracy = L.layerGroup().addTo(map);
  var COLOR = "#d97706";
  var units = load("map-units") === "imperial" ? "imperial" : "metric";
  var vtxIcon = L.divIcon({ className: "vtx", html: "<span></span>", iconSize: [20, 20], iconAnchor: [10, 10] });
  var ui = null;

  function fmtDist(m) {
    if (units === "imperial") {
      var ft = m * 3.280839895;
      return ft < 5280 ? ft.toFixed(0) + " ft" : (m / 1609.344).toFixed(2) + " mi";
    }
    return m < 1000 ? m.toFixed(1) + " m" : (m / 1000).toFixed(2) + " km";
  }
  function fmtArea(m2) {
    var lang = document.documentElement.lang;
    if (units === "imperial") {
      var acres = m2 / 4046.8564224;
      if (m2 < 4046.8564224) return (m2 * 10.76391042).toFixed(0) + " ft\u00b2";
      if (m2 < 2589988.110336) return acres.toFixed(2) + " acres";
      return (m2 / 2589988.110336).toFixed(3) + " mi\u00b2 (" + acres.toLocaleString(lang, { maximumFractionDigits: 0 }) + " acres)";
    }
    if (m2 < 10000) return m2.toFixed(1) + " m\u00b2";
    if (m2 < 1e6) return (m2 / 10000).toFixed(2) + " ha (" + Math.round(m2).toLocaleString(lang) + " m\u00b2)";
    return (m2 / 1e6).toFixed(3) + " km\u00b2 (" + (m2 / 10000).toLocaleString(lang, { maximumFractionDigits: 2 }) + " ha)";
  }

  function drawShape() {
    shape.clearLayers();
    segLabels.clearLayers();
    var ll = pts.map(function (p) { return [p.lat, p.lng]; });
    if (pts.length >= 3) L.polygon(ll, { color: COLOR, weight: 3, fillOpacity: 0.18, interactive: false }).addTo(shape);
    else if (pts.length === 2) L.polyline(ll, { color: COLOR, weight: 3, interactive: false }).addTo(shape);
    if (pts.length >= 2 && pts.length <= 14) {
      var n = pts.length >= 3 ? pts.length : pts.length - 1;
      for (var i = 0; i < n; i++) {
        var a = pts[i];
        var b = pts[(i + 1) % pts.length];
        var icon = L.divIcon({ className: "seg-label", html: "<span>" + fmtDist(G.distance(a, b)) + "</span>", iconSize: null });
        L.marker([(a.lat + b.lat) / 2, (a.lng + b.lng) / 2], { icon: icon, interactive: false, keyboard: false }).addTo(segLabels);
      }
    }
  }

  function drawVertices() {
    vertices.clearLayers();
    pts.forEach(function (p, i) {
      var mk = L.marker([p.lat, p.lng], { icon: vtxIcon, draggable: true, keyboard: false, zIndexOffset: 500 }).addTo(vertices);
      mk.on("drag", function (e) {
        var ll = e.target.getLatLng();
        pts[i] = { lat: ll.lat, lng: ll.lng };
        drawShape();
        updatePanel();
      });
      mk.on("contextmenu", function () { removePoint(i); });
      mk.on("dblclick", function (ev) { L.DomEvent.stop(ev); removePoint(i); });
    });
  }

  function removePoint(i) {
    pts.splice(i, 1);
    refresh();
  }

  function refresh() {
    drawShape();
    drawVertices();
    updatePanel();
  }

  function geojson() {
    var coords = pts.map(function (p) { return [Number(p.lng.toFixed(7)), Number(p.lat.toFixed(7))]; });
    var props = { method: G.isGeodesic() ? "WGS84 geodesic" : "sphere", length_m: Number(G.pathLength(pts, false).toFixed(3)) };
    var geometry;
    if (pts.length >= 3) {
      coords.push(coords[0]);
      geometry = { type: "Polygon", coordinates: [coords] };
      props.perimeter_m = Number(G.pathLength(pts, true).toFixed(3));
      props.area_m2 = Number(G.polygonArea(pts).toFixed(3));
    } else {
      geometry = { type: "LineString", coordinates: coords };
    }
    return JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", properties: props, geometry: geometry }] }, null, 2);
  }

  function buildPanel() {
    measureBox.textContent = "";
    ui = {};
    ui.lines = document.createElement("div");
    ui.lines.className = "m-lines";
    ui.note = document.createElement("div");
    ui.note.className = "map-dms";
    var seg = document.createElement("div");
    seg.className = "seg m-units";
    ui.unitBtns = [["metric", "map.units.metric"], ["imperial", "map.units.imperial"]].map(function (u) {
      var b = document.createElement("button");
      b.type = "button";
      b.textContent = t(u[1]);
      b.addEventListener("click", function () {
        units = u[0];
        save("map-units", units);
        refresh();
      });
      b.dataset.u = u[0];
      seg.appendChild(b);
      return b;
    });
    function row(items) {
      var r = document.createElement("div");
      r.className = "map-actions";
      items.forEach(function (it) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "btn btn-quiet";
        b.textContent = t(it[0]);
        b.addEventListener("click", function () { it[1](b, it[0]); });
        r.appendChild(b);
      });
      return r;
    }
    var copyDone = function (b, key, ok) {
      b.textContent = t(ok ? "map.copied" : "map.copyfail");
      setTimeout(function () { b.textContent = t(key); }, 1500);
    };
    measureBox.appendChild(ui.lines);
    measureBox.appendChild(ui.note);
    measureBox.appendChild(seg);
    measureBox.appendChild(row([
      ["map.undo", function () { pts.pop(); refresh(); }],
      ["map.clear", function () { pts = []; refresh(); }],
      ["map.done", function () { setMeasuring(false); }],
    ]));
    measureBox.appendChild(row([
      ["map.geojson.copy", function (b, key) {
        if (!pts.length) return;
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(geojson()).then(function () { copyDone(b, key, true); }, function () { copyDone(b, key, false); });
        else copyDone(b, key, false);
      }],
      ["map.geojson.download", function () {
        if (!pts.length) return;
        var a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([geojson()], { type: "application/geo+json" }));
        a.download = "measure.geojson";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
      }],
    ]));
  }

  function updatePanel() {
    if (!ui) return;
    ui.lines.textContent = "";
    function line(label, value) {
      var d = document.createElement("div");
      var a = document.createElement("span");
      a.className = "map-dms";
      a.textContent = label + " ";
      var b = document.createElement("strong");
      b.textContent = value;
      d.appendChild(a);
      d.appendChild(b);
      ui.lines.appendChild(d);
    }
    if (!pts.length) {
      var hint = document.createElement("div");
      hint.textContent = t("map.measure.hint");
      ui.lines.appendChild(hint);
    } else {
      line(t("map.points"), String(pts.length));
      line(t("map.distance"), fmtDist(G.pathLength(pts, false)));
      if (pts.length >= 3) {
        line(t("map.perimeter"), fmtDist(G.pathLength(pts, true)));
        line(t("map.area"), fmtArea(G.polygonArea(pts)));
      }
    }
    ui.note.textContent = t(G.isGeodesic() ? "map.method" : "map.method.sphere") + (pts.length ? " \u00b7 " + t("map.drag.hint") : "");
    ui.unitBtns.forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.u === units)); });
  }

  function setMeasuring(on) {
    measuring = on;
    measureBtn.setAttribute("aria-pressed", String(on));
    measureBox.hidden = !on;
    info.hidden = on;
    mapEl.classList.toggle("measuring", on);
    if (on) {
      map.doubleClickZoom.disable();
      if (!ui) buildPanel();
      refresh();
    } else {
      map.doubleClickZoom.enable();
      pts = [];
      shape.clearLayers();
      segLabels.clearLayers();
      vertices.clearLayers();
    }
  }

  measureBtn.addEventListener("click", function () {
    setMeasuring(!measuring);
  });

  map.on("click", function (e) {
    var p = e.latlng.wrap();
    if (measuring) {
      pts.push({ lat: p.lat, lng: p.lng });
      refresh();
      return;
    }
    results.textContent = "";
    statusEl.textContent = "";
    accuracy.clearLayers();
    place(p.lat, p.lng, null, null);
  });

  /* ---------- Search ---------- */

  function showResults(list) {
    results.textContent = "";
    list.forEach(function (r) {
      var li = document.createElement("li");
      var b = document.createElement("button");
      b.type = "button";
      b.textContent = r.display_name;
      b.addEventListener("click", function () {
        place(parseFloat(r.lat), parseFloat(r.lon), r.display_name, 14);
      });
      li.appendChild(b);
      results.appendChild(li);
    });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var q = input.value.trim();
    results.textContent = "";
    if (!q) {
      statusEl.textContent = t("map.typeprompt");
      return;
    }
    var c = G.parseCoords(q);
    if (c) {
      statusEl.textContent = "";
      place(c.lat, c.lng, null, 15);
      return;
    }
    statusEl.textContent = t("map.searching");
    fetch("https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=" + document.documentElement.lang + "&q=" + encodeURIComponent(q), {
      headers: { Accept: "application/json" },
    })
      .then(function (r) {
        if (!r.ok) throw new Error("Search failed");
        return r.json();
      })
      .then(function (list) {
        if (!list.length) {
          statusEl.textContent = t("map.notfound");
          return;
        }
        statusEl.textContent = t(list.length === 1 ? "map.results.one" : "map.results.other", { n: list.length });
        showResults(list);
        place(parseFloat(list[0].lat), parseFloat(list[0].lon), list[0].display_name, 14);
      })
      .catch(function () {
        statusEl.textContent = t("map.unavailable");
      });
  });

  locateBtn.addEventListener("click", function () {
    if (!navigator.geolocation) {
      statusEl.textContent = t("map.nolocation");
      return;
    }
    statusEl.textContent = t("map.finding");
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        statusEl.textContent = "";
        results.textContent = "";
        accuracy.clearLayers();
        if (pos.coords.accuracy) L.circle([pos.coords.latitude, pos.coords.longitude], { radius: pos.coords.accuracy, color: "#1d4e89", weight: 1, fillOpacity: 0.1, interactive: false }).addTo(accuracy);
        place(pos.coords.latitude, pos.coords.longitude, t("map.yourloc") + " (\u00b1" + Math.round(pos.coords.accuracy || 0) + " m)", 15);
      },
      function () {
        statusEl.textContent = t("map.locfail");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  });

  /* Links: map.html#lat,lng drops a pin. map.html#lat,lng,zoom[,terrain|satellite] restores a view. */
  function parseHash(h) {
    var parts = decodeURIComponent(String(h || "").replace(/^#/, "")).split(",");
    if (parts.length < 2) return null;
    var lat = parseFloat(parts[0]);
    var lng = parseFloat(parts[1]);
    if (!(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) return null;
    var z = parseInt(parts[2], 10);
    return { lat: lat, lng: lng, zoom: isFinite(z) ? Math.min(19, Math.max(2, z)) : null, layer: parts[3] || "map", pin: parts.length === 2 };
  }

  function layerCode() {
    return map.hasLayer(current.terrain) ? "terrain" : map.hasLayer(current.satellite) ? "satellite" : "map";
  }

  var start = parseHash(location.hash);
  if (start) {
    if (start.layer === "terrain" || start.layer === "satellite") {
      map.removeLayer(current.map);
      current[start.layer].addTo(map);
    }
    if (start.pin) place(start.lat, start.lng, null, 15);
    else map.setView([start.lat, start.lng], start.zoom || 12);
  } else {
    var fromHash = G.parseCoords(decodeURIComponent(location.hash.slice(1)));
    if (fromHash) place(fromHash.lat, fromHash.lng, null, 15);
  }

  function writeHash() {
    try {
      var c = map.getCenter();
      var code = layerCode();
      history.replaceState(null, "", "#" + c.lat.toFixed(5) + "," + c.lng.toFixed(5) + "," + map.getZoom() + (code === "map" ? "" : "," + code));
    } catch (e) {}
  }
  map.on("moveend", writeHash);
  map.on("baselayerchange", writeHash);
})();
