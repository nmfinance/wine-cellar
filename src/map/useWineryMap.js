import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { getMapMode, getMapRoute, getTileLoader, makeTransformRequest } from '../api/mapRoute.js';
import { effectiveStyleUrl, simpleStyle, STYLE_TIMEOUT_MS } from './styles.js';
import { ensureMainThreadProtocol } from './mtProtocol.js';

// пунктирное кольцо для approximate-точек (circle-слои не умеют dasharray)
function dashedRingImage(size = 48) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

function addLayers(map, data) {
  if (map.getSource('wineries')) return;
  map.addSource('wineries', {
    type: 'geojson',
    data,
    clusterMaxZoom: 14,
    cluster: true,
    clusterRadius: 50,
  });
  map.addLayer({
    id: 'clusters',
    type: 'circle',
    source: 'wineries',
    filter: ['has', 'point_count'],
    paint: {
      'circle-color': '#5c262d',
      'circle-radius': 16,
      'circle-stroke-width': 2,
      'circle-stroke-color': '#ffffff',
    },
  });
  // Растровая карта не содержит глифов.
  if (map.getStyle().glyphs) {
    map.addLayer({
      id: 'cluster-count',
      type: 'symbol',
      source: 'wineries',
      filter: ['has', 'point_count'],
      layout: {
        'text-field': ['get', 'point_count_abbreviated'],
        'text-font': ['Noto Sans Regular'],
        'text-size': 13,
      },
      paint: { 'text-color': '#ffffff' },
    });
  }
  // Большая область касания не увеличивает саму метку.
  map.addLayer({
    id: 'hit-area', type: 'circle', source: 'wineries',
    filter: ['!', ['has', 'point_count']],
    paint: { 'circle-radius': 20, 'circle-opacity': 0 },
  });
  map.addLayer({
    id: 'selected', type: 'circle', source: 'wineries',
    filter: ['==', ['get', 'id'], ''],
    paint: { 'circle-radius': 21, 'circle-color': '#ffffff', 'circle-opacity': 0.16,
      'circle-stroke-width': 1.5, 'circle-stroke-color': '#ffffff', 'circle-stroke-opacity': 0.9 },
  });
  map.addLayer({
    id: 'points',
    type: 'circle',
    source: 'wineries',
    filter: ['!', ['has', 'point_count']],
    paint: {
      'circle-color': ['get', 'color'],
      'circle-radius': 9,
      'circle-stroke-width': 2,
      'circle-stroke-color': '#ffffff',
    },
  });
  if (!map.hasImage('dashed-ring')) {
    map.addImage('dashed-ring', dashedRingImage(), { pixelRatio: 2 });
  }
  map.addLayer({
    id: 'points-approximate',
    type: 'symbol',
    source: 'wineries',
    filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'approximate'], true]],
    layout: { 'icon-image': 'dashed-ring', 'icon-allow-overlap': true, 'icon-size': 1 },
  });
}

const profiles = [
  ['direct', 'worker', 'full'],
  ['proxy', 'worker', 'full'],
  ['proxy', 'main', 'full'],
  ['direct', 'worker', 'simple'],
  ['proxy', 'worker', 'simple'],
];

// Запоминаем только рабочий вариант на короткий срок. Настройки диагностики
// из старых версий не переключают карту у владельца.
const retryAfter = 10 * 60_000;
let lastSuccess;
const debug = new URLSearchParams(window.location.search).get('debug') === '1';

async function initialProfile() {
  if (debug) {
    const values = await Promise.all([getMapRoute(), getTileLoader(), getMapMode()]);
    return values;
  }
  if (lastSuccess?.expires > Date.now()) return lastSuccess.profile;
  return profiles[0];
}

export function useWineryMap(container, data, session, onPick) {
  const geojson = useRef(data);
  geojson.current = data;
  const [map, setMap] = useState(null);
  const activeRef = useRef(null);
  const [status, setStatus] = useState(navigator.onLine ? 'loading' : 'offline');
  const retry = useRef(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let disposed = false;
    let active;
    let timer;
    let reconnect;
    let slow;
    let attempts;
    let generation = 0;

    function remember() {
      if (!active) return;
      session.view = { center: active.getCenter().toArray(), zoom: active.getZoom(),
        bearing: active.getBearing(), pitch: active.getPitch() };
    }
    function clearMap() {
      clearTimeout(timer);
      clearTimeout(reconnect);
      clearTimeout(slow);
      if (!active) return;
      remember();
      const previous = active;
      active = null;
      activeRef.current = null;
      previous.remove();
      if (import.meta.env.DEV && window.__map === previous) delete window.__map;
    }
    function list() {
      clearMap();
      setMap(null);
      setStatus(navigator.onLine ? 'failed' : 'offline');
      if (navigator.onLine) reconnect = setTimeout(resume, 60000);
    }

    function attempt() {
      if (disposed) return;
      clearMap();
      setMap(null);
      if (!navigator.onLine || !attempts.length) return list();
      const profile = attempts.shift();
      const [route, loader, mode] = profile;
      const style = mode === 'simple'
        ? simpleStyle(document.documentElement.classList.contains('dark'))
        : effectiveStyleUrl();
      let instance;
      try {
        instance = new maplibregl.Map({
          container: container.current, style,
          center: [15, 46], zoom: 3.2, ...session.view,
          attributionControl: { compact: true },
          transformRequest: makeTransformRequest({ current: route }, { current: loader }),
        });
      } catch {
        // Например, WebGL отключён. Перебор стилей здесь не поможет.
        list();
        return;
      }
      active = instance;
      activeRef.current = instance;
      if (import.meta.env.DEV) window.__map = instance;
      const current = () => !disposed && active === instance;
      let styleReady = false;
      let failed = false;
      let tileErrors = 0;
      let receivedTiles = false;
      let ready = false;
      slow = setTimeout(() => {
        if (current() && !ready) setStatus('retrying');
      }, 2000);
      function fail() {
        if (!current() || failed) return;
        failed = true;
        lastSuccess = null;
        setStatus('retrying');
        clearTimeout(timer);
        // Не удалять карту из обработчика её собственного события.
        timer = setTimeout(attempt, 0);
      }

      timer = setTimeout(fail, STYLE_TIMEOUT_MS);
      instance.on('style.load', () => {
        if (!current() || failed) return;
        styleReady = true;
        clearTimeout(timer);
        addLayers(instance, geojson.current);
        setMap(instance);
        timer = setTimeout(() => {
          if (current() && (!instance.areTilesLoaded() || (!ready && !receivedTiles))) fail();
        }, 12000);
      });
      instance.on('sourcedata', event => {
        if (event.sourceId !== 'wineries' && event.tile?.state === 'loaded') receivedTiles = true;
      });
      instance.on('error', event => {
        if (!current() || failed) return;
        const message = String(event.error?.message ?? event.error ?? '');
        if (debug) setError(message);
        if (!styleReady || (event.sourceId && event.sourceId !== 'wineries' && !event.tile)) fail();
        else if (event.tile && ++tileErrors >= 3) fail();
      });
      instance.on('idle', () => {
        if (!current() || failed || !styleReady) return;
        if (tileErrors && !receivedTiles) return fail();
        clearTimeout(timer);
        clearTimeout(slow);
        ready = true;
        tileErrors = 0;
        setStatus('ready');
        if (!debug && lastSuccess?.profile !== profile) {
          lastSuccess = { profile, expires: Date.now() + retryAfter };
        }
      });
      instance.on('moveend', () => { if (current()) remember(); });
      instance.on('click', 'clusters', async e => {
        const feature = e.features[0];
        try {
          const zoom = await instance.getSource('wineries').getClusterExpansionZoom(feature.properties.cluster_id);
          if (current()) instance.easeTo({ center: feature.geometry.coordinates, zoom: zoom + 0.5 });
        } catch { /* слой обновился во время жеста */ }
      });
      instance.on('click', 'hit-area', e => {
        const distance = feature => instance.project(feature.geometry.coordinates).dist(e.point);
        const nearest = e.features.reduce((a,b) => distance(a) <= distance(b) ? a : b);
        onPick({ wineryId: nearest.properties.id });
      });
      instance.on('mouseenter', 'points', () => { instance.getCanvas().style.cursor = 'pointer'; });
      instance.on('mouseleave', 'points', () => { instance.getCanvas().style.cursor = ''; });
    }

    function start(first) {
      if (disposed) return;
      generation++;
      attempts = [first, ...profiles.filter(p => p.join() !== first.join())];
      setError('');
      setStatus('loading');
      attempt();
    }
    function restart() {
      if (disposed) return;
      lastSuccess = null;
      start(profiles[0]);
    }
    function offline() {
      generation++;
      list();
    }
    function theme() {
      if (active) start(lastSuccess?.profile || profiles[0]);
    }
    function resume() {
      if (disposed || debug || document.hidden || !navigator.onLine) return;
      if (!active || (lastSuccess?.profile !== profiles[0] && lastSuccess?.expires <= Date.now())) restart();
    }
    ensureMainThreadProtocol();
    retry.current = restart;
    if (navigator.onLine) {
      initialProfile().then(profile => { if (!generation) start(profile); }).catch(restart);
    }
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('themechange', theme);
    window.addEventListener('offline', offline);
    window.addEventListener('online', restart);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('themechange', theme);
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', restart);
      clearMap();
    };
  }, [container, session, onPick]);

  useEffect(() => {
    if (map && map === activeRef.current) map.getSource('wineries')?.setData(data);
  }, [map,data]);
  return { map, status, error, retry: () => retry.current?.() };
}
