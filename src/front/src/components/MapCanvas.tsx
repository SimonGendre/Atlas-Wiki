import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Crosshair,
  ExternalLink,
  Map as MapIcon,
  MapPin as MapPinIcon,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { Asset, EntryKind, EntrySummary, MapPin, Visibility } from '../types';
import { api } from '../api';

const PIN_CATEGORIES = ['location', 'city', 'landmark', 'npc', 'objective', 'danger', 'other'];
const PIN_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#64748b'];

interface MapCanvasProps {
  worldId: string;
  mapEntryId: string;
  mapTitle: string;
  asset: Asset;
  pins: MapPin[];
  entries: EntrySummary[];
  focusedPinId?: string | null;
  editable?: boolean;
  fullHeight?: boolean;
  onPinsChanged: () => void;
  onEntryCreated?: (entryId: string) => void;
  onNavigateEntry: (entryId: string) => void;
}

export const MapCanvas: React.FC<MapCanvasProps> = ({
  worldId,
  mapEntryId,
  mapTitle,
  asset,
  pins,
  entries,
  focusedPinId,
  editable = false,
  fullHeight = false,
  onPinsChanged,
  onEntryCreated,
  onNavigateEntry,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  const [placingMode, setPlacingMode] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [selectedPin, setSelectedPin] = useState<MapPin | null>(null);
  const [draftCoord, setDraftCoord] = useState<{ x: number; y: number } | null>(null);

  // Draft pin form state
  const [draftLabel, setDraftLabel] = useState('');
  const [draftTargetId, setDraftTargetId] = useState('');
  const [draftCreateNew, setDraftCreateNew] = useState(false);
  const [draftNewKind, setDraftNewKind] = useState<EntryKind>('location');
  const [draftCategory, setDraftCategory] = useState('location');
  const [draftColor, setDraftColor] = useState('#3b82f6');
  const [draftVisibility, setDraftVisibility] = useState<Visibility>('private');
  const [savingPin, setSavingPin] = useState(false);

  const width = asset.width > 0 ? asset.width : 1000;
  const height = asset.height > 0 ? asset.height : 1000;

  const categoriesPresent = useMemo(() => {
    const set = new Set<string>();
    for (const p of pins) set.add(p.category);
    return Array.from(set).sort();
  }, [pins]);

  const visiblePins = useMemo(() => {
    if (categoryFilter === 'all') return pins;
    return pins.filter((p) => p.category === categoryFilter);
  }, [pins, categoryFilter]);

  // Keep selectedPin fresh when pins reload
  useEffect(() => {
    if (!selectedPin) return;
    const updated = pins.find((p) => p.id === selectedPin.id) || null;
    setSelectedPin(updated);
  }, [pins, selectedPin]);

  // Initialize Leaflet map with CRS.Simple
  useEffect(() => {
    if (!containerRef.current) return;

    const bounds: L.LatLngBoundsExpression = [
      [0, 0],
      [height, width],
    ];

    const map = L.map(containerRef.current, {
      crs: L.CRS.Simple,
      minZoom: -3,
      maxZoom: 3,
      zoomSnap: 0.25,
      attributionControl: false,
    });

    L.imageOverlay(asset.url, bounds).addTo(map);
    map.fitBounds(bounds);

    const layer = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersLayerRef.current = layer;

    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 150);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
    };
  }, [asset.id, asset.url, width, height]);

  // Click-to-place handler
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const onClick = (ev: L.LeafletMouseEvent) => {
      if (!editable || !placingMode) return;
      const nx = Math.max(0, Math.min(1, ev.latlng.lng / width));
      const ny = Math.max(0, Math.min(1, 1 - ev.latlng.lat / height));
      setDraftCoord({ x: nx, y: ny });
      setDraftLabel('');
      setDraftTargetId('');
      setDraftCreateNew(false);
      setSelectedPin(null);
    };

    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
    };
  }, [editable, placingMode, width, height]);

  // Render pins on layer
  useEffect(() => {
    const layer = markersLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;
    layer.clearLayers();

    for (const pin of visiblePins) {
      const lat = (1 - pin.y) * height;
      const lng = pin.x * width;
      const isFocused = pin.id === focusedPinId || pin.id === selectedPin?.id;
      const initial = (pin.label || 'P').slice(0, 1).toUpperCase();

      const icon = L.divIcon({
        className: 'atlas-pin-wrapper',
        html: `<div class="pin-marker-dot ${isFocused ? 'focused' : ''}" style="background:${pin.color || '#3b82f6'}" title="${pin.label.replace(/"/g, '&quot;')}">${initial}</div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });

      const marker = L.marker([lat, lng], { icon });
      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        setDraftCoord(null);
        setSelectedPin(pin);
      });
      marker.addTo(layer);
    }

    if (focusedPinId) {
      const target = pins.find((p) => p.id === focusedPinId);
      if (target) {
        const lat = (1 - target.y) * height;
        const lng = target.x * width;
        map.setView([lat, lng], Math.max(map.getZoom(), 0), { animate: true });
      }
    }
  }, [visiblePins, pins, focusedPinId, selectedPin?.id, width, height]);

  const resetView = () => {
    const map = mapRef.current;
    if (!map) return;
    map.fitBounds([
      [0, 0],
      [height, width],
    ]);
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftCoord) return;
    setSavingPin(true);
    try {
      let targetEntryId: string | null = draftTargetId || null;
      let label = draftLabel.trim();

      if (draftCreateNew) {
        const newEntry = await api.createEntry(worldId, {
          parent_id: mapEntryId,
          title: label || 'New Location',
          kind: draftNewKind,
          visibility: draftVisibility,
        });
        targetEntryId = newEntry.id;
        if (!label) label = newEntry.title;
        onEntryCreated?.(newEntry.id);
      } else if (!label && targetEntryId) {
        label = entries.find((item) => item.id === targetEntryId)?.title || 'Pin';
      }

      await api.createPin(mapEntryId, {
        target_entry_id: targetEntryId,
        label: label || 'New Pin',
        x: draftCoord.x,
        y: draftCoord.y,
        category: draftCategory,
        color: draftColor,
        visibility: draftVisibility,
      });
      setDraftCoord(null);
      setPlacingMode(false);
      onPinsChanged();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to create pin');
    } finally {
      setSavingPin(false);
    }
  };

  const handleDeletePin = async (pinId: string) => {
    if (!confirm('Delete this map pin?')) return;
    try {
      await api.deletePin(pinId);
      setSelectedPin(null);
      onPinsChanged();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to delete pin');
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: fullHeight ? '100%' : 'auto',
        minHeight: 0,
      }}
    >
      <div className="map-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <MapIcon size={15} />
          <strong style={{ fontSize: 13 }}>{mapTitle}</strong>
          <span className="muted" style={{ fontSize: 12 }}>
            ({visiblePins.length} {visiblePins.length === 1 ? 'pin' : 'pins'})
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {categoriesPresent.length > 0 && (
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                type="button"
                className={`pill ${categoryFilter === 'all' ? 'active' : ''}`}
                onClick={() => setCategoryFilter('all')}
              >
                All
              </button>
              {categoriesPresent.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`pill ${categoryFilter === cat ? 'active' : ''}`}
                  onClick={() => setCategoryFilter(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}

          <button type="button" className="btn btn-sm" onClick={resetView} title="Reset map view">
            <Crosshair size={13} /> Reset
          </button>

          {editable && (
            <button
              type="button"
              className={`btn btn-sm ${placingMode ? 'btn-primary' : ''}`}
              onClick={() => {
                setPlacingMode((v) => !v);
                setDraftCoord(null);
              }}
            >
              <Plus size={13} /> {placingMode ? 'Click Map to Place...' : 'Place Pin'}
            </button>
          )}
        </div>
      </div>

      <div
        className={`map-viewport ${fullHeight ? 'full-height' : ''}`}
        style={{ cursor: placingMode ? 'crosshair' : 'grab' }}
      >
        <div ref={containerRef} style={{ width: '100%', height: '100%' }} />

        {selectedPin && (
          <div className="pin-popover">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 99,
                      background: selectedPin.color,
                      display: 'inline-block',
                    }}
                  />
                  <strong>{selectedPin.label}</strong>
                </div>
                <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                  <span className="pill">{selectedPin.category}</span>
                  {selectedPin.target_entry && (
                    <span className={`kind-badge kind-${selectedPin.target_entry.kind}`}>
                      {selectedPin.target_entry.kind}
                    </span>
                  )}
                  {selectedPin.target_entry?.has_map && (
                    <span className="pill active">Has Sub-Map</span>
                  )}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setSelectedPin(null)}
              >
                <X size={14} />
              </button>
            </div>

            {selectedPin.target_entry?.excerpt && (
              <p className="muted" style={{ margin: '10px 0', lineHeight: 1.45 }}>
                {selectedPin.target_entry.excerpt}
              </p>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 12 }}>
              {selectedPin.target_entry_id ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => onNavigateEntry(selectedPin.target_entry_id!)}
                >
                  <ExternalLink size={13} /> Open Entry
                </button>
              ) : (
                <span className="muted" style={{ fontSize: 12 }}>Unlinked annotation pin</span>
              )}

              {editable && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => handleDeletePin(selectedPin.id)}
                >
                  <Trash2 size={13} /> Delete
                </button>
              )}
            </div>
          </div>
        )}

        {draftCoord && (
          <form className="pin-popover" onSubmit={handleSavePin}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                <MapPinIcon size={14} /> New Pin ({Math.round(draftCoord.x * 100)}%, {Math.round(draftCoord.y * 100)}%)
              </strong>
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setDraftCoord(null)}>
                <X size={14} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div>
                <label className="field-label">Label</label>
                <input
                  className="text-input"
                  value={draftLabel}
                  onChange={(e) => setDraftLabel(e.target.value)}
                  placeholder="e.g. Old Lighthouse"
                  autoFocus
                />
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={draftCreateNew}
                  onChange={(e) => setDraftCreateNew(e.target.checked)}
                />
                Create a new child entry for this pin
              </label>

              {draftCreateNew ? (
                <div>
                  <label className="field-label">New Entry Kind</label>
                  <select
                    className="text-input"
                    value={draftNewKind}
                    onChange={(e) => setDraftNewKind(e.target.value as EntryKind)}
                  >
                    <option value="location">Location</option>
                    <option value="lore">Lore</option>
                    <option value="character">Character</option>
                    <option value="objective">Objective</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              ) : (
                <div>
                  <label className="field-label">Link Existing Entry (optional)</label>
                  <select
                    className="text-input"
                    value={draftTargetId}
                    onChange={(e) => {
                      setDraftTargetId(e.target.value);
                      if (!draftLabel && e.target.value) {
                        const match = entries.find((item) => item.id === e.target.value);
                        if (match) setDraftLabel(match.title);
                      }
                    }}
                  >
                    <option value="">— None —</option>
                    {entries.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.title} ({entry.kind})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div>
                  <label className="field-label">Category</label>
                  <select
                    className="text-input"
                    value={draftCategory}
                    onChange={(e) => setDraftCategory(e.target.value)}
                  >
                    {PIN_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="field-label">Visibility</label>
                  <select
                    className="text-input"
                    value={draftVisibility}
                    onChange={(e) => setDraftVisibility(e.target.value as Visibility)}
                  >
                    <option value="private">Private</option>
                    <option value="shared">Shared</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="field-label">Pin Color</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  {PIN_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setDraftColor(color)}
                      style={{
                        width: 22,
                        height: 22,
                        borderRadius: 99,
                        background: color,
                        border: draftColor === color ? '2.5px solid var(--text)' : '2px solid transparent',
                      }}
                    />
                  ))}
                </div>
              </div>

              <button type="submit" className="btn btn-primary btn-sm" disabled={savingPin}>
                {savingPin ? 'Saving...' : 'Save Pin'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
