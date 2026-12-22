var TIA_COLORS = [
  { name: "Azul", hex: "#0057B8", kml: "ffb85700", text: "#fff" },
  { name: "Naranja", hex: "#FF6A13", kml: "ff136aff", text: "#fff" },
  { name: "Verde", hex: "#009A44", kml: "ff449a00", text: "#fff" },
  { name: "Marrón", hex: "#6E473B", kml: "ff3b476e", text: "#fff" },
  { name: "Gris", hex: "#7C878E", kml: "ff8e877c", text: "#fff" },
  { name: "Blanco", hex: "#FFFFFF", kml: "ffffffff", text: "#000" },
  { name: "Rojo", hex: "#D50032", kml: "ff3200d5", text: "#fff" },
  { name: "Negro", hex: "#111111", kml: "ff111111", text: "#fff" },
  { name: "Amarillo", hex: "#FFD100", kml: "ff00d1ff", text: "#000" },
  { name: "Violeta", hex: "#753BBD", kml: "ffbd3b75", text: "#fff" },
  { name: "Rosa", hex: "#F57EB6", kml: "ffb67ef5", text: "#000" },
  { name: "Aqua", hex: "#00B5E2", kml: "ffe2b500", text: "#000" }
];

var glMap = null, isSat = false, activeTia = 0, activeTool = "NAP";
var isTracing = false, tempRoutePts = [], ospNodes = [], ospRoutes = [], markersList = [], userMarker = null;

function calcGeoMeters(p1, p2) {
  var R = 6371000, dLat = (p2.at(0) - p1.at(0)) * Math.PI / 180, dLon = (p2.at(1) - p1.at(1)) * Math.PI / 180;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(p1.at(0) * Math.PI / 180) * Math.cos(p2.at(0) * Math.PI / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getRasterStyle(satMode) {
  var origin = window.location.origin;
  var tiles = satMode
    ? new Array("https://arcgisonline.com{z}/{y}/{x}")
    : new Array(origin + "/tiles/{z}/{x}/{y}.png");
  return {
    version: 8,
    sources: { baseRaster: { type: "raster", tiles: tiles, tileSize: 256, minzoom: 13, maxzoom: 17 } },
    layers: [{ id: "baseLayer", type: "raster", source: "baseRaster", minzoom: 0, maxzoom: 20 }]
  };
}


function initGlMap() {
  var st = document.getElementById('mapDiagStatus');
  if (typeof maplibregl === 'undefined') {
    st.innerHTML = "❌ No se pudo descargar la librería MapLibre GL (verifica conexión a internet).";
    return;
  }
  glMap = new maplibregl.Map({
    container: 'glMap',
    style: getRasterStyle(false),
    center: new Array(-66.6590, 10.2345),
    zoom: 16
  });

  glMap.on('load', function() {
    st.innerHTML = "✅ Mapa WebGL cargado correctamente. Toca para marcar elementos.";
    redrawGlOverlays();
  });

  glMap.on('error', function(e) {
    if (e && e.error && e.error.message) {
      st.innerHTML = "⚠️ Aviso mapa: " + e.error.message;
    }
  });

  glMap.on('click', function(e) {
    handleMapClick(e.lngLat.lat, e.lngLat.lng);
  });

  centerOnGps(true);
}

function toggleMapStyle() {
  if (!glMap) return;
  isSat = !isSat;
  glMap.setStyle(getRasterStyle(isSat));
  glMap.once('styledata', redrawGlOverlays);
}

function centerOnGps(silent) {
  if (!navigator.geolocation || !glMap) return;
  navigator.geolocation.getCurrentPosition(function(pos) {
    var lngLat = new Array(pos.coords.longitude, pos.coords.latitude);
    glMap.flyTo({ center: lngLat, zoom: 18 });
    if (userMarker) userMarker.remove();
    var el = document.createElement('div');
    el.style.cssText = "width:16px; height:16px; border-radius:50%; background:#06b6d4; border:3px solid #fff; box-shadow:0 0 12px #06b6d4;";
    userMarker = new maplibregl.Marker({ element: el }).setLngLat(lngLat).addTo(glMap);
  }, function() {
    if (!silent) alert("Activa el GPS del teléfono.");
  }, { enableHighAccuracy: true, timeout: 8000 });
}

function openInGoogleMapsApp() {
  var c = glMap ? glMap.getCenter() : { lat: 10.2345, lng: -66.6590 };
  window.location.href = "geo:" + c.lat + "," + c.lng + "?q=" + c.lat + "," + c.lng + "(FiberMap+OSP)";
}
function renderTiaPalette() {
  var el = document.getElementById('tiaPalette');
  if (!el) return;
  el.innerHTML = TIA_COLORS.map(function(c, i) {
    var st = i === activeTia ? ' style="background:' + c.hex + '; color:' + c.text + '; border:2px solid #fff;"' : ' style="background:' + c.hex + '; color:' + c.text + '; border:2px solid transparent;"';
    return '<button type="button" class="tia-btn"' + st + ' onclick="activeTia=' + i + ';renderTiaPalette();">' + (i + 1) + '-' + c.name.slice(0, 3) + '</button>';
  }).join('');
}

function selectTool(t) {
  if (isTracing) toggleTraceMode();
  activeTool = t;
  document.getElementById('mapDiagStatus').innerHTML = "Modo: <strong>Colocar " + t + "</strong> (" + TIA_COLORS.at(activeTia).name + ")";
}

function toggleTraceMode() {
  var btn = document.getElementById('btnTrace');
  if (!isTracing) {
    isTracing = true; tempRoutePts = [];
    btn.innerText = "✅ Finalizar Tramo"; btn.style.background = "#f43f5e"; btn.style.color = "#fff";
  } else {
    isTracing = false;
    btn.innerText = "〰️ Trazar Ruta Fibra"; btn.style.background = "#10b981"; btn.style.color = "#020617";
    if (tempRoutePts.length >= 2) {
      var m = 0; for (var i = 1; i < tempRoutePts.length; i++) m += calcGeoMeters(tempRoutePts.at(i - 1), tempRoutePts.at(i));
      ospRoutes.push({ id: Date.now(), name: "Tramo_" + (ospRoutes.length + 1), points: tempRoutePts.slice(), colorIdx: activeTia, meters: m });
    }
    tempRoutePts = [];
    redrawGlOverlays(); updateOspSummary();
  }
}

function handleMapClick(lat, lng) {
  if (isTracing) {
    tempRoutePts.push(new Array(lat, lng));
    redrawGlOverlays();
    return;
  }
  var count = ospNodes.filter(function(n) { return n.type === activeTool; }).length + 1;
  var name = prompt("Nombre " + activeTool + ":", activeTool + "-" + (count < 10 ? "0" + count : count));
  if (!name) return;

  ospNodes.push({
    id: Date.now(), type: activeTool, name: name, lat: lat, lng: lng, colorIdx: activeTia,
    pole: document.getElementById('ospPole').value, hardware: document.getElementById('ospHardware').value,
    reserveM: parseFloat(document.getElementById('ospReserve').value) || 0
  });
  document.getElementById('ospReserve').value = "0";
  redrawGlOverlays(); updateOspSummary();
}

function redrawGlOverlays() {
  if (!glMap) return;
  markersList.forEach(function(m) { m.remove(); });
  markersList = [];

  ospNodes.forEach(function(n) {
    var tia = TIA_COLORS.at(n.colorIdx);
    var el = document.createElement('div');
    el.style.cssText = "width:26px; height:26px; border-radius:50%; background:" + tia.hex + "; color:" + tia.text + "; border:2px solid #fff; display:flex; align-items:center; justify-content:center; font-weight:bold; font-size:11px; cursor:pointer;";
    el.innerText = n.reserveM > 0 ? "R" : n.type.charAt(0);
    el.onclick = function(ev) {
      ev.stopPropagation();
      document.getElementById('ozElementSelect').value = n.id;
      loadOzElementInspector();
    };
    var mk = new maplibregl.Marker({ element: el }).setLngLat(new Array(n.lng, n.lat)).addTo(glMap);
    markersList.push(mk);
  });

  if (glMap.getSource('routesSrc')) {
    var features = ospRoutes.map(function(r) {
      return { type: "Feature", properties: { color: TIA_COLORS.at(r.colorIdx).hex }, geometry: { type: "LineString", coordinates: r.points.map(function(p) { return new Array(p.at(1), p.at(0)); }) } };
    });
    if (isTracing && tempRoutePts.length >= 2) {
      features.push({ type: "Feature", properties: { color: TIA_COLORS.at(activeTia).hex }, geometry: { type: "LineString", coordinates: tempRoutePts.map(function(p) { return new Array(p.at(1), p.at(0)); }) } });
    }
    glMap.getSource('routesSrc').setData({ type: "FeatureCollection", features: features });
  } else if (glMap.isStyleLoaded()) {
    glMap.addSource('routesSrc', { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    glMap.addLayer({ id: "routesLayer", type: "line", source: "routesSrc", paint: { "line-color": ["get", "color"], "line-width": 4 } });
  }
}

function updateOspSummary() {
  var naps = ospNodes.filter(function(n) { return n.type === 'NAP'; }).length;
  var mufas = ospNodes.filter(function(n) { return n.type === 'MUFA'; }).length;
  var postes = ospNodes.filter(function(n) { return n.type === 'POSTE'; }).length;
  var routeM = ospRoutes.reduce(function(a, r) { return a + r.meters; }, 0);
  var resM = ospNodes.reduce(function(a, n) { return a + (n.reserveM || 0); }, 0);
  document.getElementById('ospSummary').innerHTML = '<strong>Red:</strong> ' + naps + ' NAPs • ' + mufas + ' Mufas • ' + postes + ' Postes | <strong>Fibra:</strong> ' + (routeM + resM).toFixed(1) + ' m';
  var sel = document.getElementById('ozElementSelect');
  sel.innerHTML = ospNodes.map(function(n) { return '<option value="' + n.id + '">[' + n.type + '] ' + n.name + '</option>'; }).join('');
  loadOzElementInspector();
}

function loadOzElementInspector() {
  var id = parseInt(document.getElementById('ozElementSelect').value);
  var node = ospNodes.find(function(n) { return n.id === id; });
  var body = document.getElementById('ozInspectorBody');
  if (!node || !body) return;
  body.innerHTML = '<strong>' + node.name + '</strong> (' + node.type + ') — Poste: ' + node.pole + ' • Herraje: ' + node.hardware + ' • Coca: ' + node.reserveM + ' m';
}

function clearAllOsp() { ospNodes = []; ospRoutes = []; redrawGlOverlays(); updateOspSummary(); }

async function exportKmzPackage() {
  if (ospNodes.length === 0 && ospRoutes.length === 0) return;
  var pms = ospNodes.map(function(n) { return '<Placemark><name>' + n.name + '</name><Point><coordinates>' + n.lng + ',' + n.lat + ',0</coordinates></Point></Placemark>'; }).join('');
  var kml = '<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://opengis.net"><Document>' + pms + '</Document></kml>';
  var zip = new JSZip(); zip.file("doc.kml", kml);
  var b64 = await zip.generateAsync({ type: "base64" });
  var s = await window.Capacitor.Plugins.Filesystem.writeFile({ path: "FiberMap_OZmap_" + Date.now() + ".kmz", data: b64, directory: 'CACHE' });
  await window.Capacitor.Plugins.Share.share({ title: "KMZ FiberMap", url: s.uri });
}

renderTiaPalette();
initGlMap();
// =========================================================================
// CONTROL DEL PANEL DESLIZABLE INFERIOR (BOTTOM SHEET ESTILO OZMAP)
// =========================================================================
var isSheetExpanded = false;

function setBottomSheetState(expand) {
  var sheet = document.getElementById('ozBottomSheet');
  var hint = document.getElementById('sheetToggleHint');
  if (!sheet) return;
  isSheetExpanded = expand;
  if (expand) {
    sheet.classList.remove('collapsed');
    sheet.classList.add('expanded');
    if (hint) hint.innerText = "▼ Bajar Panel";
  } else {
    sheet.classList.remove('expanded');
    sheet.classList.add('collapsed');
    if (hint) hint.innerText = "▲ Subir Panel";
  }
}

function toggleBottomSheet() {
  setBottomSheetState(!isSheetExpanded);
}

function switchSheetTab(tabName) {
  setBottomSheetState(true);
  document.querySelectorAll('.tab-btn').forEach(function(b) { b.classList.remove('active'); });
  document.querySelectorAll('.tab-pane').forEach(function(p) { p.classList.remove('active'); });
  var btn = document.getElementById('tabBtn-' + tabName);
  var pane = document.getElementById('pane-' + tabName);
  if (btn) btn.classList.add('active');
  if (pane) pane.classList.add('active');
}

// Gesto táctil de deslizar arriba/abajo en la manija del panel
(function initSheetSwipeGesture() {
  var handle = document.querySelector('.sheet-handle-area');
  if (!handle) return;
  var startY = 0;
  handle.addEventListener('touchstart', function(e) {
    startY = e.touches.item(0).clientY;
  }, { passive: true });
  handle.addEventListener('touchend', function(e) {
    var endY = e.changedTouches.item(0).clientY;
    if (startY - endY > 25) setBottomSheetState(true);
    else if (endY - startY > 25) setBottomSheetState(false);
  }, { passive: true });
})();

// Sincronizar el mini-resumen cuando cambien los elementos o al tocar un marcador
var origSummarySheet = updateOspSummary;
updateOspSummary = function() {
  origSummarySheet();
  var naps = ospNodes.filter(function(n) { return n.type === 'NAP'; }).length;
  var mufas = ospNodes.filter(function(n) { return n.type === 'MUFA'; }).length;
  var postes = ospNodes.filter(function(n) { return n.type === 'POSTE'; }).length;
  var routeM = ospRoutes.reduce(function(a, r) { return a + r.meters; }, 0);
  var resM = ospNodes.reduce(function(a, n) { return a + (n.reserveM || 0); }, 0);
  var mini = document.getElementById('miniSummaryText');
  if (mini) mini.innerText = naps + " NAP • " + mufas + " Mufas • " + postes + " Postes • " + (routeM + resM).toFixed(0) + " m";
};

// Al tocar un marcador en el mapa, abrir automáticamente el Inspector OZmap
var origInspector = loadOzElementInspector;
loadOzElementInspector = function() {
  origInspector();
  switchSheetTab('oz');
};
