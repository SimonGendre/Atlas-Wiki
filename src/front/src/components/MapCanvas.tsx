import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Check,
  Crosshair,
  ExternalLink,
  Map as MapIcon,
  MapPin as MapPinIcon,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type { Asset, EntryKind, EntrySummary, MapPin, Visibility } from '../types';
import { api } from '../api';
import { useViewportMode } from '../hooks/useWorkspaceHelpers';
import { useDialog } from './DialogProvider';

const PIN_CATEGORIES = ['location', 'city', 'landmark', 'npc', 'objective', 'danger', 'other'];
const PIN_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#64748b'];

interface AnchorPos {
  left: number;
  top: number;
  placement: 'above' | 'below';
  visible: boolean;
}

interface OffscreenArrow {
  left: number;
  top: number;
  angleDeg: number;
  pin: MapPin;
}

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
  headerActions?: React.ReactNode;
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
  headerActions,
  onPinsChanged,
  onEntryCreated,
  onNavigateEntry,
}) => {
  const { confirm, notify } = useDialog();
  const viewport = useViewportMode();
  const isTouchViewFirst = viewport.isPhone || viewport.isTouch;
  const [mapEditMode, setMapEditMode] = useState(false);
  const effectiveEditable = editable && (!isTouchViewFirst || mapEditMode);

  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const userInteractedRef = useRef(false);
  const isAutoFittingRef = useRef(false);
  const focusedPinIdRef = useRef<string | null | undefined>(focusedPinId);
  focusedPinIdRef.current = focusedPinId;
  const onPinsChangedRef = useRef(onPinsChanged);
  onPinsChangedRef.current = onPinsChanged;
  const pinsRef = useRef(pins);
  pinsRef.current = pins;

  const [placingMode, setPlacingMode] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [selectedPin, setSelectedPin] = useState<MapPin | null>(null);
  const selectedPinIdRef = useRef<string | null>(null);
  selectedPinIdRef.current = selectedPin?.id ?? null;
  const [editingPin, setEditingPin] = useState(false);
  const [draftCoord, setDraftCoord] = useState<{ x: number; y: number } | null>(null);
  const [anchorPos, setAnchorPos] = useState<AnchorPos | null>(null);
  const [offscreenArrow, setOffscreenArrow] = useState<OffscreenArrow | null>(null);

  // Draft / Edit pin form state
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

  const activeAnchorCoord = useMemo(() => {
    if (draftCoord) return draftCoord;
    if (selectedPin) return { x: selectedPin.x, y: selectedPin.y };
    return null;
  }, [draftCoord, selectedPin]);

  const trackedPin = useMemo(() => {
    if (selectedPin) return selectedPin;
    if (focusedPinId) return pins.find((p) => p.id === focusedPinId) || null;
    return null;
  }, [selectedPin, focusedPinId, pins]);

  const computeOffscreenArrow = useCallback(
    (pin: MapPin | null): OffscreenArrow | null => {
      const map = mapRef.current;
      if (!map || !pin) return null;
      const size = map.getSize();
      if (size.x < 60 || size.y < 60) return null;

      const lat = (1 - pin.y) * height;
      const lng = pin.x * width;
      const pt = map.latLngToContainerPoint([lat, lng]);

      // Pin is inside the visible viewport — no off-screen arrow needed
      if (pt.x >= 0 && pt.x <= size.x && pt.y >= 0 && pt.y <= size.y) {
        return null;
      }

      const cx = size.x / 2;
      const cy = size.y / 2;
      const dx = pt.x - cx;
      const dy = pt.y - cy;
      if (dx === 0 && dy === 0) return null;

      const pad = 22;
      const halfW = Math.max(16, cx - pad);
      const halfH = Math.max(16, cy - pad);
      const tx = dx !== 0 ? halfW / Math.abs(dx) : Number.POSITIVE_INFINITY;
      const ty = dy !== 0 ? halfH / Math.abs(dy) : Number.POSITIVE_INFINITY;
      const t = Math.min(tx, ty);

      let left = cx + dx * t;
      let top = cy + dy * t;
      // Keep clear of top-left Leaflet zoom controls
      if (left < 56 && top < 92) {
        top = Math.max(top, 92);
      }

      const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      return { left, top, angleDeg, pin };
    },
    [height, width]
  );

  const computeAnchorPosition = useCallback(
    (coord: { x: number; y: number } | null, tallForm: boolean): AnchorPos | null => {
      const map = mapRef.current;
      if (!map || !coord) return null;
      const lat = (1 - coord.y) * height;
      const lng = coord.x * width;
      const pt = map.latLngToContainerPoint([lat, lng]);
      const size = map.getSize();
      const popWidth = Math.min(340, Math.max(260, size.x - 24));
      const halfW = popWidth / 2;
      const estimatedH = tallForm ? 340 : 185;

      const margin = 12;
      const clampedLeft = Math.max(halfW + margin, Math.min(size.x - halfW - margin, pt.x));
      const spaceAbove = pt.y;
      const spaceBelow = size.y - pt.y;

      let placement: 'above' | 'below' = 'above';
      let top = pt.y - 18;
      if (spaceAbove >= estimatedH + 24) {
        placement = 'above';
        top = pt.y - 18;
      } else if (spaceBelow >= estimatedH + 24 || spaceBelow >= spaceAbove) {
        placement = 'below';
        top = pt.y + 18;
      } else {
        placement = 'above';
        top = Math.max(margin + estimatedH, pt.y - 18);
      }

      const visible = pt.x >= -40 && pt.x <= size.x + 40 && pt.y >= -40 && pt.y <= size.y + 40;
      return { left: clampedLeft, top, placement, visible };
    },
    [height, width]
  );

  // Reset opt-in touch edit mode when switching maps
  useEffect(() => {
    setMapEditMode(false);
    setPlacingMode(false);
    setDraftCoord(null);
    setEditingPin(false);
  }, [mapEntryId, asset.id]);

  // Keep selectedPin fresh when pins reload
  useEffect(() => {
    setSelectedPin((prev) => {
      if (!prev) return prev;
      const updated = pins.find((p) => p.id === prev.id) || null;
      if (!updated) setEditingPin(false);
      return updated;
    });
  }, [pins]);

  // Initialize Leaflet map with CRS.Simple
  useEffect(() => {
    if (!containerRef.current) return;

    const bounds: L.LatLngBoundsExpression = [
      [0, 0],
      [height, width],
    ];

    userInteractedRef.current = false;

    const map = L.map(containerRef.current, {
      crs: L.CRS.Simple,
      minZoom: -5,
      maxZoom: 4,
      zoomSnap: 0,
      zoomDelta: 0.25,
      wheelPxPerZoomLevel: 90,
      attributionControl: false,
    });

    const fitExact = (animate = false) => {
      const size = map.getSize();
      if (size.x <= 0 || size.y <= 0) return;
      isAutoFittingRef.current = true;
      map.fitBounds(bounds, { padding: [0, 0], animate });
      isAutoFittingRef.current = false;
    };

    L.imageOverlay(asset.url, bounds).addTo(map);
    fitExact(false);

    const markUserInteracted = () => {
      if (!isAutoFittingRef.current) {
        userInteractedRef.current = true;
      }
    };
    map.on('dragstart', markUserInteracted);
    map.on('zoomstart', markUserInteracted);

    const layer = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersLayerRef.current = layer;

    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize({ animate: false });
      if (!userInteractedRef.current && !focusedPinIdRef.current) {
        fitExact(false);
      }
    }, 150);

    const sheetResizeTimer = window.setTimeout(() => {
      map.invalidateSize({ animate: false });
      if (!userInteractedRef.current && !focusedPinIdRef.current) {
        fitExact(false);
      }
    }, 300);

    let rafId = 0;
    const ro = new ResizeObserver(() => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        map.invalidateSize({ animate: false });
        if (!userInteractedRef.current && !focusedPinIdRef.current) {
          fitExact(false);
        }
      });
    });
    ro.observe(containerRef.current);

    return () => {
      window.clearTimeout(resizeTimer);
      window.clearTimeout(sheetResizeTimer);
      if (rafId) window.cancelAnimationFrame(rafId);
      ro.disconnect();
      map.off('dragstart', markUserInteracted);
      map.off('zoomstart', markUserInteracted);
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
    };
  }, [asset.id, asset.url, width, height]);

  // Keep anchored popover & off-screen pin arrow synchronized with map pan/zoom/resize
  useEffect(() => {
    const map = mapRef.current;
    const tall = Boolean(draftCoord) || editingPin;
    const sync = () => {
      setAnchorPos(computeAnchorPosition(activeAnchorCoord, tall));
      setOffscreenArrow(computeOffscreenArrow(trackedPin));
    };
    sync();
    if (!map) return;
    map.on('move zoom resize', sync);
    return () => {
      map.off('move zoom resize', sync);
    };
  }, [activeAnchorCoord, editingPin, draftCoord, trackedPin, computeAnchorPosition, computeOffscreenArrow]);

  // Click handler: place new pin or dismiss open popover
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const onClick = (ev: L.LeafletMouseEvent) => {
      if (effectiveEditable && placingMode) {
        const nx = Math.max(0, Math.min(1, ev.latlng.lng / width));
        const ny = Math.max(0, Math.min(1, 1 - ev.latlng.lat / height));
        setDraftCoord({ x: nx, y: ny });
        setDraftLabel('');
        setDraftTargetId('');
        setDraftCreateNew(false);
        setDraftCategory('location');
        setDraftColor('#3b82f6');
        setDraftVisibility('private');
        setSelectedPin(null);
        setEditingPin(false);
        return;
      }
      setSelectedPin(null);
      setEditingPin(false);
      setDraftCoord(null);
    };

    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
    };
  }, [effectiveEditable, placingMode, width, height]);

  // Render pins on layer (draggable only when effectiveEditable)
  useEffect(() => {
    const layer = markersLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;
    layer.clearLayers();

    const hitSize = isTouchViewFirst ? 40 : 26;
    const hitAnchor = hitSize / 2;

    for (const pin of visiblePins) {
      const lat = (1 - pin.y) * height;
      const lng = pin.x * width;
      const isFocused = pin.id === focusedPinId || pin.id === selectedPin?.id;
      const initial = (pin.label || 'P').slice(0, 1).toUpperCase();

      const icon = L.divIcon({
        className: 'atlas-pin-wrapper',
        html: `<div class="pin-marker-dot ${isFocused ? 'focused' : ''}" style="background:${pin.color || '#3b82f6'}" title="${pin.label.replace(/"/g, '&quot;')}">${initial}</div>`,
        iconSize: [hitSize, hitSize],
        iconAnchor: [hitAnchor, hitAnchor],
      });

      const marker = L.marker([lat, lng], { icon, draggable: effectiveEditable });
      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        setDraftCoord(null);
        setEditingPin(false);
        setSelectedPin(pin);
      });

      if (effectiveEditable) {
        marker.on('dragend', async () => {
          const pos = marker.getLatLng();
          const nx = Math.max(0, Math.min(1, pos.lng / width));
          const ny = Math.max(0, Math.min(1, 1 - pos.lat / height));
          try {
            const updated = await api.updatePin(pin.id, { x: nx, y: ny });
            if (selectedPinIdRef.current === pin.id) {
              setSelectedPin(updated);
            }
            onPinsChangedRef.current();
          } catch (err) {
            notifyRef.current(err instanceof Error ? err.message : 'Failed to move pin', 'error');
            onPinsChangedRef.current();
          }
        });
      }

      marker.addTo(layer);
    }
  }, [visiblePins, focusedPinId, selectedPin?.id, effectiveEditable, isTouchViewFirst, width, height]);

  // Pan camera to focusedPinId only when the focused pin or map asset changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusedPinId) return;
    const target = pinsRef.current.find((p) => p.id === focusedPinId);
    if (!target) return;
    const lat = (1 - target.y) * height;
    const lng = target.x * width;
    map.setView([lat, lng], Math.max(map.getZoom(), 0), { animate: true });
  }, [focusedPinId, asset.id, width, height]);

  const resetView = () => {
    const map = mapRef.current;
    if (!map) return;
    userInteractedRef.current = false;
    isAutoFittingRef.current = true;
    map.fitBounds(
      [
        [0, 0],
        [height, width],
      ],
      { padding: [0, 0], animate: true }
    );
    window.setTimeout(() => {
      isAutoFittingRef.current = false;
    }, 300);
  };

  const beginEditPin = (pin: MapPin) => {
    setDraftLabel(pin.label);
    setDraftTargetId(pin.target_entry_id || '');
    setDraftCategory(pin.category || 'location');
    setDraftColor(pin.color || '#3b82f6');
    setDraftVisibility(pin.visibility || 'private');
    setEditingPin(true);
  };

  const handleSaveNewPin = async (e: React.FormEvent) => {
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
      notify(err instanceof Error ? err.message : 'Failed to create pin', 'error');
    } finally {
      setSavingPin(false);
    }
  };

  const handleSaveEditedPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPin) return;
    setSavingPin(true);
    try {
      const updated = await api.updatePin(selectedPin.id, {
        label: draftLabel.trim() || selectedPin.label,
        target_entry_id: draftTargetId || null,
        clear_target: !draftTargetId,
        category: draftCategory,
        color: draftColor,
        visibility: draftVisibility,
      });
      setSelectedPin(updated);
      setEditingPin(false);
      onPinsChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update pin', 'error');
    } finally {
      setSavingPin(false);
    }
  };

  const handleDeletePin = async (pin: MapPin) => {
    const confirmed = await confirm({
      title: `Delete pin "${pin.label}"?`,
      message: 'This pin will be removed from the map.',
      confirmLabel: 'Yes, Delete',
      cancelLabel: 'No',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.deletePin(pin.id);
      setSelectedPin(null);
      setEditingPin(false);
      onPinsChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete pin', 'error');
    }
  };

  const useDockedCard = viewport.isPhone;
  const popoverStyle: React.CSSProperties | undefined = useDockedCard
    ? undefined
    : anchorPos
      ? {
          left: `${anchorPos.left}px`,
          top: `${anchorPos.top}px`,
          transform: anchorPos.placement === 'above' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
          display: anchorPos.visible ? 'block' : 'none',
        }
      : undefined;

  const toggleTouchEditMode = () => {
    setMapEditMode((prev) => {
      if (prev) {
        setPlacingMode(false);
        setDraftCoord(null);
        setEditingPin(false);
      }
      return !prev;
    });
  };

  return (
    <div
      className="map-canvas-shell"
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: fullHeight ? '100%' : 'auto',
        minHeight: 0,
      }}
    >
      <div className="map-header">
        <div className="map-header-title">
          <MapIcon size={15} style={{ flexShrink: 0 }} />
          <strong className="map-header-name">{mapTitle}</strong>
          <span className="muted" style={{ fontSize: 12, flexShrink: 0 }}>
            ({visiblePins.length} {visiblePins.length === 1 ? 'pin' : 'pins'}
            {effectiveEditable && !viewport.isPhone ? ' · drag pins to move' : ''})
          </span>
        </div>

        <div className="map-header-actions">
          {categoriesPresent.length > 0 && (
            <div className="map-category-strip">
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

          <div className="map-header-btns">
            <button type="button" className="btn btn-sm" onClick={resetView} title="Reset map view">
              <Crosshair size={13} /> {!viewport.isPhone && 'Reset'}
            </button>

            {editable && isTouchViewFirst && (
              <button
                type="button"
                className={`btn btn-sm ${mapEditMode ? 'btn-primary' : ''}`}
                onClick={toggleTouchEditMode}
                title={mapEditMode ? 'Exit map edit mode' : 'Enable pin placement and map editing'}
              >
                {mapEditMode ? <Check size={13} /> : <Pencil size={13} />}
                {mapEditMode ? 'Done' : 'Edit'}
              </button>
            )}

            {effectiveEditable && (
              <button
                type="button"
                className={`btn btn-sm ${placingMode ? 'btn-primary' : ''}`}
                onClick={() => {
                  setPlacingMode((v) => !v);
                  setDraftCoord(null);
                  setSelectedPin(null);
                  setEditingPin(false);
                }}
              >
                <Plus size={13} /> {placingMode ? 'Tap Map...' : 'Place Pin'}
              </button>
            )}

            {effectiveEditable && headerActions}
          </div>
        </div>
      </div>

      {editable && isTouchViewFirst && mapEditMode && (
        <div className="map-edit-banner">
          <span>{placingMode ? 'Tap anywhere on the map to drop a new pin.' : 'Edit mode: drag pins to move or tap Place Pin.'}</span>
        </div>
      )}

      <div
        className={`map-viewport ${fullHeight ? 'full-height' : ''}`}
        style={{ cursor: placingMode ? 'crosshair' : 'grab' }}
      >
        <div ref={containerRef} style={{ width: '100%', height: '100%' }} />

        {/* Tiny directional arrow pointing toward selected/focused pin when panned out of view */}
        {offscreenArrow && (
          <button
            type="button"
            className="pin-offscreen-arrow"
            style={{
              left: `${offscreenArrow.left}px`,
              top: `${offscreenArrow.top}px`,
              borderColor: offscreenArrow.pin.color || 'var(--accent)',
            }}
            title={`Jump to ${offscreenArrow.pin.label}`}
            aria-label={`Jump to off-screen pin ${offscreenArrow.pin.label}`}
            onClick={(e) => {
              e.stopPropagation();
              const map = mapRef.current;
              if (!map) return;
              const lat = (1 - offscreenArrow.pin.y) * height;
              const lng = offscreenArrow.pin.x * width;
              map.panTo([lat, lng], { animate: true });
            }}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 14 14"
              aria-hidden="true"
              style={{
                transform: `rotate(${offscreenArrow.angleDeg}deg)`,
                display: 'block',
              }}
            >
              <path
                d="M2 2.5 L12 7 L2 11.5 L4.5 7 Z"
                fill={offscreenArrow.pin.color || 'var(--accent)'}
              />
            </svg>
          </button>
        )}

        {/* Selected Pin Info OR Inline Edit Popover (anchored on desktop, docked card on phone) */}
        {selectedPin && (useDockedCard || popoverStyle) && (
          <div
            className={`pin-popover ${
              useDockedCard
                ? 'pin-popover-docked'
                : anchorPos?.placement === 'above'
                  ? 'pin-popover-above'
                  : 'pin-popover-below'
            }`}
            style={popoverStyle}
            onClick={(e) => e.stopPropagation()}
          >
            {editingPin && effectiveEditable ? (
              <form onSubmit={handleSaveEditedPin}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                    <Pencil size={13} /> Edit Pin
                  </strong>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    onClick={() => setEditingPin(false)}
                  >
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
                      autoFocus
                      required
                    />
                  </div>

                  <div>
                    <label className="field-label">Linked Entry</label>
                    <select
                      className="text-input"
                      value={draftTargetId}
                      onChange={(e) => setDraftTargetId(e.target.value)}
                    >
                      <option value="">— None —</option>
                      {entries.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.title} ({entry.kind})
                        </option>
                      ))}
                    </select>
                  </div>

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

                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 4 }}>
                    <button type="button" className="btn btn-sm" onClick={() => setEditingPin(false)}>
                      Cancel
                    </button>
                    <button type="submit" className="btn btn-primary btn-sm" disabled={savingPin}>
                      <Save size={13} /> {savingPin ? 'Saving...' : 'Save Changes'}
                    </button>
                  </div>
                </div>
              </form>
            ) : (
              <>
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
                          flexShrink: 0,
                        }}
                      />
                      <strong>{selectedPin.label}</strong>
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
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

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginTop: 12, flexWrap: 'wrap' }}>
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

                  {effectiveEditable && (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => beginEditPin(selectedPin)}
                      >
                        <Pencil size={12} /> Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => void handleDeletePin(selectedPin)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* New Pin Creation Popover (anchored on desktop, docked card on phone) */}
        {draftCoord && (useDockedCard || popoverStyle) && (
          <form
            className={`pin-popover ${
              useDockedCard
                ? 'pin-popover-docked pin-popover-tall'
                : anchorPos?.placement === 'above'
                  ? 'pin-popover-above'
                  : 'pin-popover-below'
            }`}
            style={popoverStyle}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveNewPin}
          >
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
