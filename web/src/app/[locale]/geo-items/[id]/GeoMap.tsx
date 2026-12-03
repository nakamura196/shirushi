'use client';

/**
 * The map of the place-point review item screen (docs/design/geo-review.md).
 * MapLibre GL JS with 地理院タイル raster layers. This module is loaded lazily by GeoClient, so no other
 * page carries MapLibre. Markers: purple ring = current (C) point, numbered pins = candidates, star = chosen point.
 */

import * as maplibregl from 'maplibre-gl';
import type { Map as MlMap, Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// The worker is a separate, self-contained file. Its default URL is relative to the library file, which
// breaks once Vite bundles the library (dev pre-bundling and the production build), so point at it explicitly.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { useEffect, useRef, useState } from 'react';

import { fitBoundsOf, FIT_MAX_ZOOM, FOCUS_ZOOM, type LatLon } from '@/domain/geo-ui';
import type { GeoCandidate } from '@/storage/types';

export type BaseLayer = 'pale' | 'std' | 'photo';

const GSI = 'https://cyberjapandata.gsi.go.jp/xyz';
const LAYERS: Record<BaseLayer, { id: string; ext: 'png' | 'jpg' }> = {
  pale: { id: 'pale', ext: 'png' },
  std: { id: 'std', ext: 'png' },
  photo: { id: 'seamlessphoto', ext: 'jpg' },
};
const ATTRIBUTION_HTML = '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">地理院タイル</a>';

export interface GeoMapProps {
  c: LatLon | null;
  candidates: GeoCandidate[];
  /** The star: a point placed and not saved yet, else the saved point. */
  star: LatLon | null;
  selected: number | null;
  hover: number | null;
  /** The next click on the map places the star. */
  placing: boolean;
  /** false = read-only (claimed by someone else): no placing, no dragging */
  editable: boolean;
  /** Changes when another item is shown: the map fits again. */
  fitKey: string;
  /** Set when a candidate is chosen (list, pin or key): the map moves to it. `key` changes on every choice, so choosing the same one again moves back to it. */
  focus: { lat: number; lon: number; key: number } | null;
  onPlace: (p: LatLon) => void;
  onHover: (n: number | null) => void;
  onSelect: (n: number) => void;
  labels: { std: string; pale: string; photo: string; fitAll: string; loadFailed: string };
}

function el(cls: string, text = ''): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  d.textContent = text;
  return d;
}

maplibregl.setWorkerUrl(workerUrl);

export default function GeoMap(props: GeoMapProps) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [base, setBase] = useState<BaseLayer>('pale');
  const cbs = useRef(props);
  useEffect(() => {
    cbs.current = props;
  });
  const pins = useRef(new Map<number, HTMLElement>());
  const markers = useRef<Marker[]>([]);
  const starMarker = useRef<Marker | null>(null);

  // Create the map once.
  useEffect(() => {
    if (!box.current) return;
    const pinEls = pins.current;
    let map: MlMap;
    try {
      const sources: Record<string, maplibregl.RasterSourceSpecification> = {};
      const layers: maplibregl.LayerSpecification[] = [];
      for (const [k, v] of Object.entries(LAYERS)) {
        sources[k] = {
          type: 'raster',
          tiles: [`${GSI}/${v.id}/{z}/{x}/{y}.${v.ext}`],
          tileSize: 256,
          minzoom: 2,
          maxzoom: v.id === 'seamlessphoto' ? 18 : 18,
        };
        layers.push({ id: k, type: 'raster', source: k, layout: { visibility: k === 'pale' ? 'visible' : 'none' } });
      }
      map = new maplibregl.Map({
        container: box.current,
        style: { version: 8, sources, layers },
        center: [135.5, 35],
        zoom: 5,
        attributionControl: false,
        maxZoom: 18,
      });
      map.addControl(new maplibregl.AttributionControl({ compact: false, customAttribution: ATTRIBUTION_HTML }), 'bottom-right');
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');
    } catch {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the browser cannot create a WebGL map: show the message
      setFailed(true);
      return;
    }
    mapRef.current = map;
    map.on('load', () => setReady(true));
    map.on('click', (e) => {
      const p = cbs.current;
      if (p.editable && p.placing) p.onPlace({ lat: e.lngLat.lat, lon: e.lngLat.lng });
    });
    return () => {
      map.remove();
      mapRef.current = null;
      pinEls.clear();
      markers.current = [];
      starMarker.current = null;
    };
  }, []);

  // Base layer switch.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    for (const k of Object.keys(LAYERS)) map.setLayoutProperty(k, 'visibility', k === base ? 'visible' : 'none');
  }, [base, ready]);

  const fit = () => {
    const map = mapRef.current;
    if (!map) return;
    const p = cbs.current;
    const pts: LatLon[] = [...p.candidates.map((c) => ({ lat: c.lat, lon: c.lon }))];
    if (p.c) pts.push(p.c);
    if (p.star) pts.push(p.star);
    const b = fitBoundsOf(pts);
    if (b) map.fitBounds([[b.sw.lon, b.sw.lat], [b.ne.lon, b.ne.lat]], { padding: 70, maxZoom: FIT_MAX_ZOOM, duration: 0 });
  };

  // Fit when another item is shown.
  useEffect(() => {
    if (ready) fit();
  }, [ready, props.fitKey]);

  // Move to the chosen candidate. Never zooms out: if the reviewer is already closer, only the centre moves.
  useEffect(() => {
    const map = mapRef.current;
    const f = props.focus;
    if (!map || !ready || !f) return;
    map.easeTo({ center: [f.lon, f.lat], zoom: Math.max(map.getZoom(), FOCUS_ZOOM), duration: 500 });
  }, [ready, props.focus]);

  // C point and candidate pins.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    for (const m of markers.current) m.remove();
    markers.current = [];
    pins.current.clear();
    if (props.c) {
      const d = el('geo-c');
      d.title = 'C';
      markers.current.push(new maplibregl.Marker({ element: d }).setLngLat([props.c.lon, props.c.lat]).addTo(map));
    }
    for (const c of props.candidates) {
      const d = el('geo-pin', String(c.n));
      d.title = c.body;
      d.addEventListener('mouseenter', () => cbs.current.onHover(c.n));
      d.addEventListener('mouseleave', () => cbs.current.onHover(null));
      d.addEventListener('click', (ev) => {
        ev.stopPropagation();
        cbs.current.onSelect(c.n);
      });
      pins.current.set(c.n, d);
      markers.current.push(new maplibregl.Marker({ element: d }).setLngLat([c.lon, c.lat]).addTo(map));
    }
  }, [ready, props.c, props.candidates]);

  // Highlight: selected and hovered pin.
  useEffect(() => {
    for (const [n, d] of pins.current) {
      d.classList.toggle('is-selected', n === props.selected);
      d.classList.toggle('is-hover', n === props.hover);
    }
  }, [props.selected, props.hover, props.candidates, ready]);

  // The star. Draggable while editable and a point is being placed.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (!props.star) {
      starMarker.current?.remove();
      starMarker.current = null;
      return;
    }
    let star = starMarker.current;
    if (!star) {
      const m = new maplibregl.Marker({ element: el('geo-star', '★'), draggable: true }).setLngLat([props.star.lon, props.star.lat]).addTo(map);
      m.on('dragend', () => {
        const ll = m.getLngLat();
        cbs.current.onPlace({ lat: ll.lat, lon: ll.lng });
      });
      starMarker.current = star = m;
    } else {
      star.setLngLat([props.star.lon, props.star.lat]);
    }
    star.setDraggable(props.editable && props.placing);
  }, [ready, props.star, props.editable, props.placing]);

  useEffect(() => {
    const canvas = mapRef.current?.getCanvas();
    if (canvas) canvas.style.cursor = props.editable && props.placing ? 'crosshair' : '';
  }, [props.placing, props.editable, ready]);

  if (failed) return <div className="geo-map-fail">{props.labels.loadFailed}</div>;
  return (
    <div className="geo-map">
      <div ref={box} className="geo-map-box" />
      <div className="geo-map-tools">
        {(['std', 'pale', 'photo'] as BaseLayer[]).map((k) => (
          <button key={k} type="button" className={`geo-tool ${base === k ? 'is-on' : ''}`} onClick={() => setBase(k)}>
            {props.labels[k]}
          </button>
        ))}
        <button type="button" className="geo-tool" onClick={fit}>
          {props.labels.fitAll}
        </button>
      </div>
    </div>
  );
}
