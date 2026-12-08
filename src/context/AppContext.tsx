import React, { createContext, useContext, useMemo, useRef, useState, useSyncExternalStore, ReactNode } from 'react';
import { AppState, AppAction, LegacyAppAction, TimeSeriesPoint, ChartWindow, ChartArea, AreaStats } from '../types';
import { DRAWINGS_ID, drawingIndexOf, drawingName, renameDrawing, withDrawings } from '../map/overlays';
import { DEFAULT_FIT } from '../map/fitSettings';
import { readUnitSystem, saveUnitSystem } from '../utils/units';

import { nextSeriesColor } from '../utils/seriesColors';
import { readAreaBand, saveAreaBand } from '../utils/polygonSeries';

// Generate unique ID for points
function generatePointId(): string {
  return `point_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

/** A colour no point or area in the chart uses (one palette for both: utils/seriesColors). */
function getNextColor(state: Pick<AppState, 'timeSeriesPoints' | 'chartAreas'>): string {
  return nextSeriesColor([...state.timeSeriesPoints, ...state.chartAreas]);
}

/** The overlays with drawn shape ``index`` named ``name`` (no change without drawings or that shape). */
function withDrawingName(state: AppState, index: number, name: string): AppState['overlays'] {
  const drawings = state.overlays.find(o => o.id === DRAWINGS_ID);
  if (!drawings?.data || index < 0 || index >= drawings.data.features.length) return state.overlays;
  return state.overlays.map(o => (o === drawings ? { ...o, data: renameDrawing(drawings.data!, index, name) } : o));
}

/** Done waiting for an area: the Draw tools close if "+ Area" opened them. */
function stopAreaDrawing(state: AppState): Partial<AppState> {
  if (!state.areaDrawing) return {};
  return { areaDrawing: false, areaOpenedTools: false, drawingEnabled: state.areaOpenedTools ? false : state.drawingEnabled };
}

const initialState: AppState = {
  datasetInfo: {},
  timeSeriesPoints: [],
  chartAreas: [],
  areaStats: {},
  areaStatsRevision: 0,
  panelTab: 'main',
  areaBand: readAreaBand(),
  areaSupport: 'auto',
  areaDrawing: false,
  areaOpenedTools: false,
  refMarkerPosition: [0, 0],
  currentDataset: '',
  currentTimeIndex: 0,
  playing: false,
  refValues: {},
  refTimeIndex: {},
  selectedBasemap: 'esriSatellite',
  secondaryBasemap: null,
  basemapOpacity: 1,
  secondaryBasemapOpacity: 0.7,
  basemapSwapped: false,
  dataMode: 'md',
  colormap: 'rdbu_r',
  vmin: 0,
  vmax: 1,
  opacity: 1,
  showChart: false,
  chartWindows: [],
  selectedPointId: null,
  showTrends: false,
  showResiduals: false,
  layerMasks: [],
  customMaskPath: null,
  overlays: [],
  overlayMessage: null,
  drawingEnabled: false,
  fitSettings: DEFAULT_FIT,
  identifyEnabled: false,
  identify: null,
  gnssChartStation: null,
  units: readUnitSystem(),
  dateBadge: 'off',
  bufferEnabled: false,
  bufferRadius: 500,
  bufferSamples: 10,
  refEnabled: true,
  refMarkerVisible: true,
  refBufferEnabled: false,
  refBufferRadius: 500,
  refCandidates: [],
  showRefChart: false,
  markerSize: 4,
  dateRangeStart: null,
  dateRangeEnd: null,
  viewBoundsRequest: null,
  viewBoundsApplySeq: 0,
  showColorbar: false,
  showLosIndicator: false,
  graticuleMode: 'off',
  wrapEnabled: false,
  wrapWavelength: null,
  wrapPeriod: 2 * Math.PI,
  complexMode: 'phase',
  pointPickingEnabled: true,
  annotationMode: false,
  annotations: [],
  pixelInspectEnabled: false,
  splitScreen: false,
  splitDataset: null,
  splitColormap: 'rdbu_r',
  splitVmin: 0,
  splitVmax: 1,
  splitOpacity: 1,
  splitTimeIndex: 0,
};

function invalidateAreaStats(state: AppState) {
  return { areaStats: {}, areaStatsRevision: state.areaStatsRevision + 1 };
}

function appReducer(state: AppState, action: AppAction | LegacyAppAction): AppState {
  switch (action.type) {
    case 'SET_DATASETS':
      return { ...state, datasetInfo: action.payload, ...invalidateAreaStats(state) };

    // Multi-point actions
    case 'ADD_TIME_SERIES_POINT': {
      const id = generatePointId();
      const color = getNextColor(state);
      const name = action.payload.name || `Point ${state.timeSeriesPoints.length + 1}`;
      const newPoint: TimeSeriesPoint = {
        id,
        name,
        position: action.payload.position,
        color,
        visible: true,
        data: {},
        trendData: {},
        ...(action.payload.source ? { source: action.payload.source } : {}),
      };
      return {
        ...state,
        timeSeriesPoints: [...state.timeSeriesPoints, newPoint],
        selectedPointId: id,
      };
    }

    case 'REMOVE_TIME_SERIES_POINT':
      return {
        ...state,
        timeSeriesPoints: state.timeSeriesPoints.filter(p => p.id !== action.payload),
        selectedPointId: state.selectedPointId === action.payload ? null : state.selectedPointId,
      };

    // Areas in the chart: a colour not used by a point or another area.
    case 'ADD_CHART_AREA': {
      // A drawn shape: its own name if it has one, and the area's name is given to the shape.
      const drawings = state.overlays.find(o => o.id === DRAWINGS_ID)?.data;
      const drawn = drawingIndexOf(action.payload, drawings);
      const name = action.payload.name || (drawn >= 0 ? drawingName(drawings!.features[drawn]) : '') || `Area ${state.chartAreas.length + 1}`;
      const area: ChartArea = {
        id: `area_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
        name,
        color: getNextColor(state),
        visible: true,
        geometry: action.payload.geometry,
        ...(action.payload.source ? { source: action.payload.source } : {}),
      };
      return {
        ...state, chartAreas: [...state.chartAreas, area], ...stopAreaDrawing(state),
        overlays: drawn >= 0 && !drawingName(drawings!.features[drawn]) ? withDrawingName(state, drawn, name) : state.overlays,
      };
    }
    // Renaming a drawn shape renames the areas made from it, and the other way round.
    case 'RENAME_DRAWING': {
      const { index, name } = action.payload;
      const drawings = state.overlays.find(o => o.id === DRAWINGS_ID)?.data;
      return {
        ...state,
        overlays: withDrawingName(state, index, name),
        chartAreas: state.chartAreas.map(a => (name && drawingIndexOf(a, drawings) === index ? { ...a, name } : a)),
      };
    }
    // Several areas at once (Zonal stats on a vector layer), each in its own colour.
    case 'ADD_CHART_AREAS': {
      const chartAreas = [...state.chartAreas];
      for (const a of action.payload) {
        chartAreas.push({ ...a, color: getNextColor({ timeSeriesPoints: state.timeSeriesPoints, chartAreas }), visible: true });
      }
      return { ...state, chartAreas };
    }
    case 'SET_AREA_SUPPORT':
      if (!['auto', 'common', 'per_date'].includes(action.payload) || action.payload === state.areaSupport) return state;
      return { ...state, areaSupport: action.payload, ...invalidateAreaStats(state) };
    case 'SET_AREA_BAND':
      saveAreaBand(action.payload);
      return { ...state, areaBand: action.payload };
    case 'SET_PANEL_TAB':
      return { ...state, panelTab: action.payload };
    case 'SET_AREA_STATS':
      return { ...state, areaStats: { ...state.areaStats, ...action.payload } };
    case 'START_AREA_STATS':
      if (action.payload.revision !== state.areaStatsRevision) return state;
      return { ...state, areaStats: { ...state.areaStats, ...action.payload.entries } };
    case 'FINISH_AREA_STATS': {
      if (action.payload.revision !== state.areaStatsRevision) return state;
      const entries = Object.fromEntries(Object.entries(action.payload.entries as Record<string, AreaStats>).filter(
        ([key, value]) => value.requestId !== undefined && state.areaStats[key]?.requestId === value.requestId,
      ));
      return Object.keys(entries).length ? { ...state, areaStats: { ...state.areaStats, ...entries } } : state;
    }
    case 'REMOVE_CHART_AREA':
      return {
        ...state,
        chartAreas: state.chartAreas.filter(a => a.id !== action.payload),
        areaStats: Object.fromEntries(Object.entries(state.areaStats).filter(([k]) => !k.endsWith(`::${action.payload}`))),
      };
    case 'UPDATE_CHART_AREA': {
      const area = state.chartAreas.find(a => a.id === action.payload.id);
      const name = action.payload.updates.name;
      const drawn = area && name !== undefined ? drawingIndexOf(area, state.overlays.find(o => o.id === DRAWINGS_ID)?.data) : -1;
      return {
        ...state,
        chartAreas: state.chartAreas.map(a => (a.id === action.payload.id ? { ...a, ...action.payload.updates } : a)),
        ...(action.payload.updates.geometry ? invalidateAreaStats(state) : {}),
        overlays: drawn >= 0 ? withDrawingName(state, drawn, name!) : state.overlays,
      };
    }
    // Drawing an area opens the Draw tools (they start in polygon mode) and closes them after.
    case 'SET_AREA_DRAWING':
      return action.payload
        ? {
            ...state,
            annotationMode: false,
            ...(state.annotationMode ? { overlayMessage: 'Annotation mode off.' } : {}),
            areaDrawing: true,
            drawingEnabled: true,
            areaOpenedTools: state.areaDrawing ? state.areaOpenedTools : !state.drawingEnabled,
          }
        : { ...state, ...stopAreaDrawing(state) };

    case 'UPDATE_TIME_SERIES_POINT':
      return {
        ...state,
        timeSeriesPoints: state.timeSeriesPoints.map(p =>
          p.id === action.payload.id ? { ...p, ...action.payload.updates } : p
        ),
      };

    case 'SET_POINT_DATA':
      return {
        ...state,
        timeSeriesPoints: state.timeSeriesPoints.map(p =>
          p.id === action.payload.pointId
            ? {
                ...p,
                data: {
                  ...p.data,
                  [action.payload.dataset]: action.payload.data
                }
              }
            : p
        ),
      };

    case 'SET_POINT_TREND_DATA':
      return {
        ...state,
        timeSeriesPoints: state.timeSeriesPoints.map(p =>
          p.id === action.payload.pointId
            ? {
                ...p,
                trendData: {
                  ...p.trendData,
                  [action.payload.dataset]: action.payload.trend
                }
              }
            : p
        ),
      };

    case 'SET_SELECTED_POINT':
      return { ...state, selectedPointId: action.payload };

    case 'TOGGLE_TRENDS':
      return { ...state, showTrends: !state.showTrends };

    // Backward compatibility for legacy single point
    case 'SET_TS_MARKER_POSITION': {
      // Convert legacy single point to multi-point system
      const existingPoint = state.timeSeriesPoints.find(p => p.name === 'Legacy Point');
      if (existingPoint) {
        return {
          ...state,
          timeSeriesPoints: state.timeSeriesPoints.map(p =>
            p.id === existingPoint.id ? { ...p, position: action.payload } : p
          ),
        };
      } else {
        // Add as new point if no legacy point exists
        const id = generatePointId();
        const color = getNextColor(state);
        const newPoint: TimeSeriesPoint = {
          id,
          name: 'Legacy Point',
          position: action.payload,
          color,
          visible: true,
          data: {},
          trendData: {},
        };
        return {
          ...state,
          timeSeriesPoints: [...state.timeSeriesPoints, newPoint],
          selectedPointId: id,
        };
      }
    }

    case 'SET_REF_MARKER_POSITION':
      return { ...state, refMarkerPosition: action.payload };
    case 'SET_CURRENT_DATASET':
      return { ...state, currentDataset: action.payload };
    case 'SET_TIME_INDEX':
      return { ...state, currentTimeIndex: action.payload };
    case 'SET_PLAYING':
      return state.playing === action.payload ? state : { ...state, playing: action.payload };
    case 'SET_REF_VALUES':
      return {
        ...state,
        refValues: {
          ...state.refValues,
          [action.payload.dataset]: action.payload.values,
        },
      };
    case 'SET_REF_TIME_INDEX': {
      const { dataset, index } = action.payload;
      const { [dataset]: _old, ...rest } = state.refTimeIndex;
      return { ...state, refTimeIndex: index === null ? rest : { ...rest, [dataset]: index } };
    }
    case 'SET_BASEMAP':
      return { ...state, selectedBasemap: action.payload };
    case 'SET_SECONDARY_BASEMAP':
      return { ...state, secondaryBasemap: action.payload };
    case 'SET_BASEMAP_OPACITY':
      return { ...state, basemapOpacity: action.payload };
    case 'SET_SECONDARY_BASEMAP_OPACITY':
      return { ...state, secondaryBasemapOpacity: action.payload };
    case 'TOGGLE_BASEMAP_SWAP':
      return { ...state, basemapSwapped: !state.basemapSwapped };
    case 'SET_DATA_MODE':
      return state.dataMode === action.payload ? state : { ...state, dataMode: action.payload, ...invalidateAreaStats(state) };
    case 'SET_COLORMAP':
      return { ...state, colormap: action.payload };
    case 'SET_VMIN':
      return { ...state, vmin: action.payload };
    case 'SET_VMAX':
      return { ...state, vmax: action.payload };
    case 'SET_OPACITY':
      return { ...state, opacity: action.payload };
    case 'TOGGLE_RESIDUALS':
      return { ...state, showResiduals: !state.showResiduals };
    case 'ADD_LAYER_MASK':
      return { ...state, layerMasks: [...state.layerMasks, action.payload], ...invalidateAreaStats(state) };
    case 'REMOVE_LAYER_MASK':
      return { ...state, layerMasks: state.layerMasks.filter(m => m.id !== action.payload), ...invalidateAreaStats(state) };
    case 'UPDATE_LAYER_MASK':
      return {
        ...state,
        ...invalidateAreaStats(state),
        layerMasks: state.layerMasks.map(m =>
          m.id === action.payload.id ? { ...m, ...action.payload.updates } : m
        ),
      };
    case 'SET_CUSTOM_MASK_PATH':
      return { ...state, customMaskPath: action.payload, ...invalidateAreaStats(state) };
    case 'LOAD_PROJECT':
      // Restore a saved project — merge the saved slices over current state.
      return { ...state, ...action.payload, ...invalidateAreaStats(state) };
    case 'ADD_OVERLAY':
      // A DEM goes to the bottom of the stack, just above the basemap: it is the ground the
      // other layers sit on. Everything else goes on top.
      return { ...state, overlays: action.payload.dem ? [action.payload, ...state.overlays] : [...state.overlays, action.payload] };
    case 'REMOVE_OVERLAY':
      return { ...state, overlays: state.overlays.filter(o => o.id !== action.payload) };
    case 'UPDATE_OVERLAY':
      return {
        ...state,
        overlays: state.overlays.map(o =>
          o.id === action.payload.id ? { ...o, ...action.payload.updates } : o
        ),
      };
    case 'SET_OVERLAYS':
      return { ...state, overlays: action.payload };
    case 'MOVE_OVERLAY_TO_BOTTOM': {
      // A raster the server took for a DEM, once ready: the ground the other layers sit on.
      const moved = state.overlays.find(o => o.id === action.payload);
      return moved ? { ...state, overlays: [moved, ...state.overlays.filter(o => o !== moved)] } : state;
    }
    case 'SET_OVERLAY_MESSAGE':
      return { ...state, overlayMessage: action.payload };
    case 'HIDE_DATE_BADGE':
      return { ...state, dateBadge: 'off' };
    case 'TOGGLE_DATE_BADGE':
      return { ...state, dateBadge: state.dateBadge === 'off' ? 'full' : state.dateBadge === 'full' ? 'date' : 'off' };
    case 'SET_UNITS':
      saveUnitSystem(action.payload);
      return { ...state, units: action.payload };
    case 'TOGGLE_IDENTIFY':
      return { ...state, identifyEnabled: !state.identifyEnabled, identify: state.identifyEnabled ? null : state.identify };
    case 'SET_IDENTIFY':
      return { ...state, identify: action.payload };
    case 'OPEN_GNSS_CHART':
      return { ...state, gnssChartStation: action.payload };
    case 'SET_FIT_SETTINGS':
      return { ...state, fitSettings: { ...state.fitSettings, ...action.payload } };
    case 'SET_DRAWING_ENABLED':
      // Closing the Draw tools also gives up waiting for an area.
      return {
        ...state,
        drawingEnabled: action.payload,
        annotationMode: action.payload ? false : state.annotationMode,
        ...(action.payload && state.annotationMode ? { overlayMessage: 'Annotation mode off.' } : {}),
        areaDrawing: action.payload && state.areaDrawing,
        areaOpenedTools: false,
      };
    case 'SET_DRAWINGS':
      return { ...state, overlays: withDrawings(state.overlays, action.payload) };
    case 'TOGGLE_BUFFER':
      return { ...state, bufferEnabled: !state.bufferEnabled };
    case 'SET_BUFFER_RADIUS':
      return { ...state, bufferRadius: action.payload };
    case 'SET_BUFFER_SAMPLES':
      return { ...state, bufferSamples: action.payload };
    case 'TOGGLE_REF_ENABLED':
      return { ...state, refEnabled: !state.refEnabled };
    case 'TOGGLE_REF_MARKER_VISIBLE':
      return { ...state, refMarkerVisible: !state.refMarkerVisible };
    case 'TOGGLE_REF_BUFFER':
      return { ...state, refBufferEnabled: !state.refBufferEnabled };
    case 'SET_REF_BUFFER_RADIUS':
      return { ...state, refBufferRadius: action.payload };
    case 'SET_REF_BUFFER_ENABLED':
      return { ...state, refBufferEnabled: action.payload };
    case 'SET_REF_CANDIDATES':
      return { ...state, refCandidates: action.payload };
    case 'TOGGLE_REF_CHART':
      return { ...state, showRefChart: !state.showRefChart };
    case 'SET_MARKER_SIZE':
      return { ...state, markerSize: action.payload };
    case 'SET_DATE_RANGE_START':
      return { ...state, dateRangeStart: action.payload };
    case 'SET_DATE_RANGE_END':
      return { ...state, dateRangeEnd: action.payload };
    case 'APPLY_VIEW_BOUNDS':
      return {
        ...state,
        viewBoundsRequest: action.payload,
        viewBoundsApplySeq: state.viewBoundsApplySeq + 1,
      };
    case 'TOGGLE_COLORBAR':
      return { ...state, showColorbar: !state.showColorbar };
    case 'TOGGLE_LOS_INDICATOR':
      return { ...state, showLosIndicator: !state.showLosIndicator };
    case 'TOGGLE_WRAP':
      return { ...state, wrapEnabled: !state.wrapEnabled };
    case 'SET_WRAP_WAVELENGTH':
      return { ...state, wrapWavelength: action.payload };
    case 'SET_WRAP_PERIOD':
      return { ...state, wrapPeriod: action.payload };
    case 'SET_COMPLEX_MODE':
      return { ...state, complexMode: action.payload };
    case 'TOGGLE_POINT_PICKING': {
      if (state.annotationMode) {
        return {
          ...state,
          annotationMode: false,
          pointPickingEnabled: true,
          overlayMessage: 'Annotation mode off; point picking on.',
        };
      }
      return {
        ...state,
        pointPickingEnabled: !state.pointPickingEnabled,
      };
    }
    case 'TOGGLE_ANNOTATION_MODE': {
      const nextAnnotationMode = !state.annotationMode;
      return {
        ...state,
        annotationMode: nextAnnotationMode,
        overlayMessage: nextAnnotationMode
          ? 'Annotation mode on: map clicks place labels.'
          : 'Annotation mode off.',
        ...(nextAnnotationMode ? { drawingEnabled: false, areaDrawing: false, areaOpenedTools: false } : {}),
      };
    }
    case 'TOGGLE_PIXEL_INSPECT':
      return { ...state, pixelInspectEnabled: !state.pixelInspectEnabled };
    case 'TOGGLE_SPLIT_SCREEN':
      return { ...state, splitScreen: !state.splitScreen };
    case 'SET_SPLIT_DATASET':
      return { ...state, splitDataset: action.payload };
    case 'SET_SPLIT_COLORMAP':
      return { ...state, splitColormap: action.payload };
    case 'SET_SPLIT_VMIN':
      return { ...state, splitVmin: action.payload };
    case 'SET_SPLIT_VMAX':
      return { ...state, splitVmax: action.payload };
    case 'SET_SPLIT_OPACITY':
      return { ...state, splitOpacity: action.payload };
    case 'SET_SPLIT_TIME_INDEX':
      return { ...state, splitTimeIndex: action.payload };
    case 'ADD_ANNOTATION':
      return { ...state, annotations: [...state.annotations, action.payload] };
    case 'REMOVE_ANNOTATION':
      return { ...state, annotations: state.annotations.filter(a => a.id !== action.payload) };
    case 'UPDATE_ANNOTATION':
      return {
        ...state,
        annotations: state.annotations.map(a =>
          a.id === action.payload.id ? { ...a, ...action.payload.updates } : a
        ),
      };
    case 'CYCLE_GRATICULE': {
      const next = state.graticuleMode === 'off' ? 'plain'
                 : state.graticuleMode === 'plain' ? 'zebra'
                 : 'off';
      return { ...state, graticuleMode: next };
    }
    case 'ADD_CHART_WINDOW':
      return { ...state, chartWindows: [...state.chartWindows, action.payload] };
    case 'REMOVE_CHART_WINDOW': {
      const chartWindows = state.chartWindows.filter(w => w.id !== action.payload);
      // Closing the last window closes the chart: "Show Time Series" and the next point reopen it.
      return { ...state, chartWindows, showChart: state.showChart && chartWindows.length > 0 };
    }
    case 'SET_CHART_WINDOW_DS':
      return {
        ...state,
        chartWindows: state.chartWindows.map(w =>
          w.id === action.payload.id ? { ...w, dsNames: action.payload.dsNames } : w
        ),
      };
    case 'TOGGLE_CHART': {
      const opening = !state.showChart;
      const firstWindow: ChartWindow = { id: `chart_${Date.now()}`, dsNames: [] };
      return {
        ...state,
        showChart: opening,
        chartWindows: opening && state.chartWindows.length === 0 ? [firstWindow] : state.chartWindows,
      };
    }
    default:
      return state;
  }
}

interface AppContextType {
  state: AppState;
  dispatch: React.Dispatch<AppAction>;
}

/**
 * The app's state, held outside React so that a component can follow one part of it
 * (useAppState) instead of rendering again for every action, as readers of the whole state
 * (useAppContext) do.
 */
interface AppStore {
  getState: () => AppState;
  dispatch: React.Dispatch<AppAction>;
  subscribe: (listener: () => void) => () => void;
}

function createAppStore(initial: AppState): AppStore {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    dispatch: action => {
      const next = appReducer(state, action);
      if (next === state) return;   // an action that changes nothing renders nothing
      state = next;
      listeners.forEach(l => l());
    },
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

const AppContext = createContext<AppContextType | undefined>(undefined);
const AppStoreContext = createContext<AppStore | undefined>(undefined);

export function AppProvider({ children }: { children: ReactNode }) {
  // Per-viewer choices are read when the app starts, not when this module loads.
  const [store] = useState(() => createAppStore({ ...initialState, areaBand: readAreaBand() }));
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const value = useMemo(() => ({ state, dispatch: store.dispatch }), [state, store]);

  return (
    <AppStoreContext.Provider value={store}>
      <AppContext.Provider value={value}>
        {children}
      </AppContext.Provider>
    </AppStoreContext.Provider>
  );
}

/** The whole state and dispatch. The component renders again for every action that changes anything. */
export function useAppContext() {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error('useAppContext must be used within an AppProvider');
  }
  return context;
}

function useAppStore(): AppStore {
  const store = useContext(AppStoreContext);
  if (store === undefined) throw new Error('The app state must be used within an AppProvider');
  return store;
}

/**
 * One part of the state: ``useAppState(s => s.opacity)``. The component renders again only
 * when that part changes, so select a stored value (a field, or a field of one) and derive
 * from it in the component: a selector that builds a new object or list each time would
 * render on every action, and React warns about it.
 */
export function useAppState<T>(selector: (state: AppState) => T): T {
  const store = useAppStore();
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()));
}

/**
 * Several fields at once: ``const state = useAppFields('overlays', 'identify')``. The component
 * renders again only when one of them changes, and can read no other field: ask for it here.
 */
export function useAppFields<K extends keyof AppState>(...keys: K[]): Pick<AppState, K> {
  const store = useAppStore();
  const last = useRef<Pick<AppState, K> | null>(null);
  return useSyncExternalStore(store.subscribe, () => {
    const all = store.getState();
    const before = last.current;
    if (before && keys.every(k => before[k] === all[k])) return before;
    const picked = {} as Pick<AppState, K>;
    for (const k of keys) picked[k] = all[k];
    last.current = picked;
    return picked;
  });
}

/** dispatch alone: never a reason to render again. */
export function useAppDispatch(): React.Dispatch<AppAction> {
  return useAppStore().dispatch;
}

/** Read the state when something happens (a click, a reply), without following it. */
export function useGetAppState(): () => AppState {
  return useAppStore().getState;
}
