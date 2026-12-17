// Charge MapLibre GL JS v6 (build ESM) et l'expose en global `maplibregl`
// pour js/app.js. Doit être chargé avant app.js (ordre des modules = ordre du document).
import * as maplibregl from '../vendor/maplibre/maplibre-gl.mjs';
window.maplibregl = maplibregl;
