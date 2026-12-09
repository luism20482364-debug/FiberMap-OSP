// =========================================================================
// MAP-APP.JS - MOTOR CARTOGRÁFICO NATIVO OFFLINE Y REPLANTEO FTTH
// =========================================================================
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

// Coordenadas iniciales: Santa Teresa del Tuy, Miranda
var mapCenter = { lat: 10.2345, lng: -66.6590 };
var mapZoom = 17;
var baseStyle = "streets"; // "streets" o "sat"
var userGps = null;
var tileCache = {};

var activeTia = 0;
var activeTool = "NAP";
var isTracing = false;
var tempRoutePts = [];
var ospNodes = [];
var ospRoutes = [];

function gpsToWorldPx(lat, lng, z) {
  var scale = 256 * Math.pow(2, z);
  var x = (lng + 180) / 360 * scale;
  var sinLat = Math.sin(lat * Math.PI / 180);
  var y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x: x, y: y };
}

function worldPxToGps(wx, wy, z) {
  var scale = 256 * Math.pow(2, z);
  var lng = wx / scale * 360 - 180;
  var n = Math.PI - 2 * Math.PI * wy / scale;
  var lat = 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat: lat, lng: lng };
}

function latLngToScreen(lat, lng, w, h) {
  var cW = gpsToWorldPx(mapCenter.lat, mapCenter.lng, mapZoom);
  var pW = gpsToWorldPx(lat, lng, mapZoom);
  return { x: (w / 2) + (pW.x - cW.x), y: (h / 2) + (pW.y - cW.y) };
}

function screenToLatLng(px, py, w, h) {
  var cW = gpsToWorldPx(mapCenter.lat, mapCenter.lng, mapZoom);
  return worldPxToGps(cW.x + (px - w / 2), cW.y + (py - h / 2), mapZoom);
}

function calcGeoMeters(p1, p2) {
  var R = 6371000;
  var dLat = (p2.at(0) - p1.at(0)) * Math.PI / 180;
  var dLon = (p2.at(1) - p1.at(1)) * Math.PI / 180;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(p1.at(0) * Math.PI / 180) * Math.cos(p2.at(0) * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function renderTiaPalette() {
  var el = document.getElementById('tiaPalette');
  if (!el) return;
  el.innerHTML = TIA_COLORS.map(function(c, i) {
    var st = i === activeTia
      ? ' style="background:' + c.hex + '; color:' + c.text + '; border:2px solid #fff; transform:scale(1.06);"'
      : ' style="background:' + c.hex + '; color:' + c.text + '; border:2px solid transparent;"';
    return '<button type="button" class="tia-btn"' + st + ' onclick="activeTia=' + i + ';renderTiaPalette();">' + (i + 1) + '-' + c.name.slice(0, 3) + '</button>';
  }).join('');
}
function getLocalTile(z, x, y) {
  var key = baseStyle + "_" + z + "_" + x + "_" + y;
  if (tileCache[key]) return tileCache[key];

  var savedPath = localStorage.getItem("fmap_tile_" + key);
  if (savedPath && window.Capacitor && window.Capacitor.convertFileSrc) {
    var img = new Image();
    img.onload = function() { drawMap(); };
    img.src = window.Capacitor.convertFileSrc(savedPath);
    tileCache[key] = img;
    return img;
  }
  return null;
}

async function downloadOfflineTiles() {
  var center = userGps || mapCenter;
  var st = document.getElementById('downloadStatus');
  var levels = new Array(15, 16, 17, 18);
  var queue = [];

  levels.forEach(function(z) {
    var wPx = gpsToWorldPx(center.lat, center.lng, z);
    var cx = Math.floor(wPx.x / 256), cy = Math.floor(wPx.y / 256);
    var rad = (z >= 17) ? 2 : 1;
    for (var dx = -rad; dx <= rad; dx++) {
      for (var dy = -rad; dy <= rad; dy++) {
        queue.push({ z: z, x: cx + dx, y: cy + dy });
      }
    }
  });

  var fs = (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Filesystem) ? window.Capacitor.Plugins.Filesystem : null;
  var subs = new Array("a", "b", "c", "d");
  var ok = 0;

  for (var i = 0; i < queue.length; i++) {
    var t = queue.at(i);
    var sub = subs.at(i % 4);
    st.innerHTML = "📥 Descargando mapa: <strong>" + (i + 1) + " / " + queue.length + "</strong> (" + ok + " listos)...";
    var url = (baseStyle === "sat")
      ? "https://arcgisonline.com" + t.z + "/" + t.y + "/" + t.x
      : "https://" + sub + "about:sanitized" + t.z + "/" + t.y + "/" + t.x + ".png";

    var fname = "fmap_" + baseStyle + "_" + t.z + "_" + t.x + "_" + t.y + ".png";
    var key = baseStyle + "_" + t.z + "_" + t.x + "_" + t.y;

    try {
      if (fs && fs.downloadFile) {
        var dl = await fs.downloadFile({ url: url, path: fname, directory: 'DATA' });
        if (dl && dl.path) {
          var img = new Image();
          img.src = window.Capacitor.convertFileSrc(dl.path);
          tileCache[key] = img;
          localStorage.setItem("fmap_tile_" + key, dl.path);
          ok++;
        }
      }
    } catch (e) {}
  }

  st.innerHTML = ok > 0
    ? "✅ <strong>Mapa guardado (" + ok + " cuadros).</strong> Listo para uso offline en campo."
    : "⚠️ No se pudo descargar. Verifica tu conexión o cambia entre Calles/Satélite.";
  drawMap();
}

function drawMap() {
  var canvas = document.getElementById('ospCanvas');
  if (!canvas) return;
  var ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height;

  ctx.fillStyle = "#07101f";
  ctx.fillRect(0, 0, w, h);

  var cW = gpsToWorldPx(mapCenter.lat, mapCenter.lng, mapZoom);
  var tlX = cW.x - w / 2, tlY = cW.y - h / 2;
  var minTX = Math.floor(tlX / 256), maxTX = Math.floor((tlX + w) / 256);
  var minTY = Math.floor(tlY / 256), maxTY = Math.floor((tlY + h) / 256);

  for (var tx = minTX; tx <= maxTX; tx++) {
    for (var ty = minTY; ty <= maxTY; ty++) {
      var dx = Math.round(tx * 256 - tlX);
      var dy = Math.round(ty * 256 - tlY);
      var img = getLocalTile(mapZoom, tx, ty);
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, dx, dy, 256, 256);
      } else {
        ctx.strokeStyle = "#13233d";
        ctx.strokeRect(dx, dy, 256, 256);
      }
    }
  }

  // Rutas guardadas
  ospRoutes.forEach(function(r) {
    var tia = TIA_COLORS.at(r.colorIdx);
    ctx.strokeStyle = tia.hex; ctx.lineWidth = 4;
    ctx.beginPath();
    r.points.forEach(function(pt, i) {
      var p = latLngToScreen(pt.at(0), pt.at(1), w, h);
      if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();
  });

  // Ruta en trazado activo
  if (isTracing && tempRoutePts.length > 0) {
    ctx.strokeStyle = TIA_COLORS.at(activeTia).hex; ctx.lineWidth = 3; ctx.setLineDash([6, 4]);
    ctx.beginPath();
    tempRoutePts.forEach(function(pt, i) {
      var p = latLngToScreen(pt.at(0), pt.at(1), w, h);
      if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Nodos (NAPs, Mufas, Postes)
  ospNodes.forEach(function(n) {
    var p = latLngToScreen(n.lat, n.lng, w, h);
    var tia = TIA_COLORS.at(n.colorIdx);
    ctx.fillStyle = tia.hex;
    ctx.beginPath(); ctx.arc(p.x, p.y, 11, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = tia.text; ctx.font = "bold 10px Arial"; ctx.textAlign = "center";
    ctx.fillText(n.reserveM > 0 ? "R" : n.type.charAt(0), p.x, p.y + 3.5);
    ctx.fillStyle = "#fff"; ctx.font = "bold 9px Arial";
    ctx.fillText(n.name, p.x, p.y + 21);
    ctx.textAlign = "left";
  });

  // GPS Usuario
  if (userGps) {
    var up = latLngToScreen(userGps.lat, userGps.lng, w, h);
    ctx.fillStyle = "rgba(6, 182, 212, 0.28)";
    ctx.beginPath(); ctx.arc(up.x, up.y, 15, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#06b6d4";
    ctx.beginPath(); ctx.arc(up.x, up.y, 6.5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.stroke();
  }

  document.getElementById('hudCoords').innerText = "Lat: " + mapCenter.lat.toFixed(6) + ", Lon: " + mapCenter.lng.toFixed(6);
  document.getElementById('hudLayer').innerText = (baseStyle === "sat" ? "Satélite" : "Calles") + " • Z" + mapZoom;
}

function initTouchPanAndTap() {
  var canvas = document.getElementById('ospCanvas');
  if (!canvas) return;
  var dragging = false, moved = false, lastX = 0, lastY = 0;

  canvas.addEventListener('touchstart', function(e) {
    var t = e.touches.item(0);
    dragging = true; moved = false; lastX = t.clientX; lastY = t.clientY;
    e.preventDefault();
  }, { passive: false });

  canvas.addEventListener('touchmove', function(e) {
    if (!dragging) return;
    var t = e.touches.item(0);
    var dx = t.clientX - lastX, dy = t.clientY - lastY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
    lastX = t.clientX; lastY = t.clientY;

    var rect = canvas.getBoundingClientRect();
    var scaleX = canvas.width / rect.width, scaleY = canvas.height / rect.height;
    var cW = gpsToWorldPx(mapCenter.lat, mapCenter.lng, mapZoom);
    mapCenter = worldPxToGps(cW.x - dx * scaleX, cW.y - dy * scaleY, mapZoom);
    drawMap();
    e.preventDefault();
  }, { passive: false });

  canvas.addEventListener('touchend', function(e) {
    dragging = false;
    if (!moved) {
      var rect = canvas.getBoundingClientRect();
      var px = (lastX - rect.left) * (canvas.width / rect.width);
      var py = (lastY - rect.top) * (canvas.height / rect.height);
      var pos = screenToLatLng(px, py, canvas.width, canvas.height);
      onMapTap(pos.lat, pos.lng);
    }
  });
}
function changeZoom(delta) {
  mapZoom = Math.max(14, Math.min(19, mapZoom + delta));
  drawMap();
}

function toggleBaseStyle() {
  baseStyle = (baseStyle === "streets") ? "sat" : "streets";
  drawMap();
}

function centerOnGps(silent) {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(function(pos) {
    userGps = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    mapCenter = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    drawMap();
  }, function() {
    if (!silent) alert("Activa el GPS del teléfono.");
  }, { enableHighAccuracy: true, timeout: 8000 });
}

function openInGoogleMapsApp() {
  var c = userGps || mapCenter;
  window.location.href = "geo:" + c.lat + "," + c.lng + "?q=" + c.lat + "," + c.lng + "(FiberMap+OSP)";
}

function selectTool(tool) {
  if (isTracing) toggleTraceMode();
  activeTool = tool;
  document.getElementById('downloadStatus').innerHTML = "Herramienta activa: <strong>" + tool + "</strong> (" + TIA_COLORS.at(activeTia).name + "). Toca el mapa.";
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
      var meters = 0;
      for (var i = 1; i < tempRoutePts.length; i++) meters += calcGeoMeters(tempRoutePts.at(i - 1), tempRoutePts.at(i));
      ospRoutes.push({
        id: Date.now(), name: "Tramo_" + (ospRoutes.length + 1) + "_" + TIA_COLORS.at(activeTia).name,
        points: tempRoutePts.slice(), colorIdx: activeTia,
        cable: document.getElementById('ospCable').value, cap: document.getElementById('ospCap').value, meters: meters
      });
    }
    tempRoutePts = [];
    drawMap(); updateOspSummary();
  }
}

function onMapTap(lat, lng) {
  var tia = TIA_COLORS.at(activeTia);
  if (isTracing) {
    tempRoutePts.push(new Array(lat, lng));
    drawMap();
    return;
  }
  var count = ospNodes.filter(function(n) { return n.type === activeTool; }).length + 1;
  var defName = activeTool + "-" + (count < 10 ? "0" + count : count);
  var name = prompt("Nombre para " + activeTool + " (" + tia.name + "):", defName);
  if (!name) return;

  ospNodes.push({
    id: Date.now(), type: activeTool, name: name, lat: lat, lng: lng, colorIdx: activeTia,
    cable: document.getElementById('ospCable').value, cap: document.getElementById('ospCap').value,
    pole: document.getElementById('ospPole').value, hardware: document.getElementById('ospHardware').value,
    reserveM: parseFloat(document.getElementById('ospReserve').value) || 0
  });
  document.getElementById('ospReserve').value = "0";
  drawMap(); updateOspSummary();
}

function updateOspSummary() {
  var naps = ospNodes.filter(function(n) { return n.type === 'NAP'; }).length;
  var mufas = ospNodes.filter(function(n) { return n.type === 'MUFA'; }).length;
  var postes = ospNodes.filter(function(n) { return n.type === 'POSTE'; }).length;
  var routeM = ospRoutes.reduce(function(a, r) { return a + r.meters; }, 0);
  var resM = ospNodes.reduce(function(a, n) { return a + (n.reserveM || 0); }, 0);
  var susp = ospNodes.filter(function(n) { return (n.hardware || "").indexOf("Suspensión") !== -1; }).length;
  var ret = ospNodes.filter(function(n) { return n.hardware === "Retención Simple"; }).length + (ospNodes.filter(function(n) { return n.hardware === "Retención Doble"; }).length * 2);

  document.getElementById('ospSummary').innerHTML =
    '<div><strong>Elementos:</strong> ' + naps + ' NAPs • ' + mufas + ' Mufas • ' + postes + ' Postes</div>' +
    '<div><strong>Fibra Total:</strong> ' + routeM.toFixed(1) + ' m + ' + resM + ' m cocas = <strong style="color:#10b981;">' + (routeM + resM).toFixed(1) + ' m</strong></div>' +
    '<div><strong>Herrajes BOM:</strong> ' + susp + ' Suspensión • ' + ret + ' Retenciones</div>';
}

function clearAllOsp() {
  if (!confirm("¿Limpiar todo el proyecto actual?")) return;
  ospNodes = []; ospRoutes = []; drawMap(); updateOspSummary();
}

async function importKmlKmzFile(e) {
  var file = e.target.files.item(0);
  if (!file) return;
  try {
    var kmlText = "";
    if (file.name.toLowerCase().endsWith(".kmz") && typeof JSZip !== 'undefined') {
      var zip = await JSZip.loadAsync(file);
      var kmlEntry = null;
      zip.forEach(function(p, entry) { if (p.toLowerCase().endsWith(".kml") && !kmlEntry) kmlEntry = entry; });
      if (!kmlEntry) { alert("KMZ sin archivo KML interno."); return; }
      kmlText = await kmlEntry.async("string");
    } else {
      kmlText = await file.text();
    }
    var xml = new DOMParser().parseFromString(kmlText, "text/xml");
    var pms = xml.getElementsByTagName("Placemark");
    var nAdd = 0, rAdd = 0;

    for (var i = 0; i < pms.length; i++) {
      var pm = pms.item(i);
      var rawName = pm.getElementsByTagName("name").item(0) ? pm.getElementsByTagName("name").item(0).textContent.trim() : ("Punto_" + (i + 1));
      var line = pm.getElementsByTagName("LineString").item(0);
      if (line) {
        var pts = line.getElementsByTagName("coordinates").item(0).textContent.trim().split(/\s+/).map(function(pair) {
          var c = pair.split(","); return new Array(parseFloat(c.at(1)), parseFloat(c.at(0)));
        }).filter(function(p) { return !isNaN(p.at(0)) && !isNaN(p.at(1)); });
        if (pts.length >= 2) {
          var m = 0; for (var k = 1; k < pts.length; k++) m += calcGeoMeters(pts.at(k - 1), pts.at(k));
          ospRoutes.push({ id: Date.now() + i, name: rawName, points: pts, colorIdx: activeTia, cable: "ADSS Span 100m", cap: "24H", meters: m });
          rAdd++;
        }
        continue;
      }
      var pt = pm.getElementsByTagName("Point").item(0);
      if (pt) {
        var c = pt.getElementsByTagName("coordinates").item(0).textContent.trim().split(",");
        var lng = parseFloat(c.at(0)), lat = parseFloat(c.at(1));
        if (!isNaN(lat) && !isNaN(lng)) {
          var t = /nap|caja|cto/i.test(rawName) ? "NAP" : (/mufa|empalme/i.test(rawName) ? "MUFA" : "POSTE");
          ospNodes.push({ id: Date.now() + i, type: t, name: rawName, lat: lat, lng: lng, colorIdx: activeTia, cable: "ADSS", cap: "24H", pole: "Concreto 12m", hardware: "Suspensión (Paso)", reserveM: 0 });
          nAdd++;
        }
      }
    }
    if (ospNodes.length > 0) mapCenter = { lat: ospNodes.at(0).lat, lng: ospNodes.at(0).lng };
    drawMap(); updateOspSummary();
    alert("✅ Importados: " + nAdd + " puntos y " + rAdd + " rutas.");
  } catch (err) { alert("Error al importar: " + err.message); }
  e.target.value = "";
}

async function exportKmzPackage() {
  if (ospNodes.length === 0 && ospRoutes.length === 0) { alert("Marca puntos o rutas primero."); return; }
  var styles = TIA_COLORS.map(function(c, idx) {
    return '<Style id="tia_' + idx + '"><IconStyle><color>' + c.kml + '</color><scale>1.2</scale><Icon><href>http://google.com</href></Icon></IconStyle><LineStyle><color>' + c.kml + '</color><width>4</width></LineStyle></Style>';
  }).join('');
  var pms = '';
  ospNodes.forEach(function(n) {
    var tia = TIA_COLORS.at(n.colorIdx);
    pms += '<Placemark><name>' + n.name + '</name><styleUrl>#tia_' + n.colorIdx + '</styleUrl><description><![CDATA[<b>Tipo:</b> ' + n.type + '<br/><b>Hilo:</b> ' + tia.name + '<br/><b>Poste:</b> ' + n.pole + '<br/><b>Herraje:</b> ' + n.hardware + '<br/><b>Reserva:</b> ' + n.reserveM + ' m]]></description><Point><coordinates>' + n.lng + ',' + n.lat + ',0</coordinates></Point></Placemark>';
  });
  ospRoutes.forEach(function(r) {
    var coords = r.points.map(function(pt) { return pt.at(1) + ',' + pt.at(0) + ',0'; }).join(' ');
    pms += '<Placemark><name>' + r.name + ' (' + r.meters.toFixed(1) + ' m)</name><styleUrl>#tia_' + r.colorIdx + '</styleUrl><LineString><tessellate>1</tessellate><coordinates>' + coords + '</coordinates></LineString></Placemark>';
  });
  var kml = '<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://opengis.net"><Document><name>FiberMap_OSP</name>' + styles + pms + '</Document></kml>';
  if (typeof JSZip !== 'undefined' && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Filesystem && window.Capacitor.Plugins.Share) {
    var zip = new JSZip(); zip.file("doc.kml", kml);
    var b64 = await zip.generateAsync({ type: "base64" });
    var s = await window.Capacitor.Plugins.Filesystem.writeFile({ path: "FiberMap_OSP_" + Date.now() + ".kmz", data: b64, directory: 'CACHE' });
    await window.Capacitor.Plugins.Share.share({ title: "Mapa KMZ FiberMap OSP", url: s.uri });
  }
}

async function exportBomPdf() {
  if (!window.jspdf) return;
  var doc = new window.jspdf.jsPDF();
  doc.setFillColor(15, 23, 42); doc.rect(0, 0, 210, 26, 'F');
  doc.setTextColor(16, 185, 129); doc.setFontSize(15); doc.text("FIBERMAP OSP - REPORTE DE MATERIALES Y REPLANTEO", 14, 16);
  doc.setTextColor(20); doc.setFontSize(10);
  doc.text(doc.splitTextToSize(document.getElementById('ospSummary').innerText, 180), 14, 38);
  var b64 = doc.output('datauristring').split(',').at(1);
  if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Filesystem && window.Capacitor.Plugins.Share) {
    var s = await window.Capacitor.Plugins.Filesystem.writeFile({ path: "BOM_FiberMap_" + Date.now() + ".pdf", data: b64, directory: 'CACHE' });
    await window.Capacitor.Plugins.Share.share({ title: "Reporte BOM FiberMap", url: s.uri });
  }
}

renderTiaPalette();
initTouchPanAndTap();
drawMap();
centerOnGps(true);
