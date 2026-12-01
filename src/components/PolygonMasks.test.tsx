/** Polygon charts and Stats share masked summaries and discard obsolete answers. */
import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProvider, useAppContext } from '../context/AppContext';
import type { AppAction, AppState, RasterGroup } from '../types';

const drawn = vi.hoisted(() => ({ data: null as null | { datasets: Array<{ label: string; data: Array<{ y: number }> }> } }));
vi.mock('react-chartjs-2', async () => {
  const { forwardRef, useEffect } = await import('react');
  return { Line: forwardRef((props: { data: typeof drawn.data }, _ref) => {
    drawn.data = props.data;
    useEffect(() => () => { drawn.data = null; }, []);
    return null;
  }) };
});

import TimeSeriesChart from './TimeSeriesChart';
import StatsTab from './panel/StatsTab';

const geometry = { type: 'Polygon' as const, coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };
const dates = ['2026-01-01', '2026-01-13', '2026-01-25'];
const mask = { id: 'q', dataset: 'quality', threshold: 0.5, mode: 'min' as const };
const layer: RasterGroup = {
  name: 'displacement', unit: 'meters', file_list: [], mask_file_list: [], mask_min_value: 0.1,
  nodata: null, uses_spatial_ref: true, algorithm: 'shift', x_values: dates,
  latlon_bounds: [0, 0, 1, 1], available_mask_vars: [],
};
function result(masked: boolean, count = masked ? 4 : 9) {
  return {
    labels: dates, units: 'meters', polygon_pixels: 9, common_pixels: count,
    reference: 'stored', optional_masks_applied: masked,
    masks: masked ? [{ dataset: 'quality', threshold: 0.5, operator: '>=', temporal_support: 'static' }] : [],
    statistics: [0, masked ? 6 : 10, masked ? 12 : 20].map(value => ({
      count, mean: count ? value : null, median: count ? value : null,
      spatial_std: count ? 1 : null, minimum: count ? value - 1 : null,
      maximum: count ? value + 1 : null, percentiles: { 10: count ? value - 1 : null, 90: count ? value + 1 : null },
    })),
  };
}
type Body = { primary_mask?: boolean; mask_min_value?: number; custom_mask_path?: string; support?: string; layer_masks?: Array<{ dataset: string; threshold: number; mode: string }> };
type Posted = { body: Body; signal?: AbortSignal | null };
let posted: Posted[];
let answer: (body: Body, signal?: AbortSignal | null) => Promise<Response>;
let dispatch: (action: AppAction) => void;
let current: AppState;

function Harness({ setup, stats }: { setup: AppAction[]; stats: boolean }) {
  const ctx = useAppContext(); current = ctx.state; dispatch = ctx.dispatch;
  useEffect(() => {
    dispatch({ type: 'SET_DATASETS', payload: {
      displacement: layer, quality: { ...layer, name: 'quality', uses_spatial_ref: false, unit: '' },
    } });
    dispatch({ type: 'SET_CURRENT_DATASET', payload: 'displacement' });
    dispatch({ type: 'SET_REF_VALUES', payload: { dataset: 'displacement', values: [0, 1, 2] } });
    dispatch({ type: 'TOGGLE_CHART' });
    dispatch({ type: 'ADD_CHART_AREAS', payload: [{ id: 'area', name: 'Region', geometry }] });
    setup.forEach(dispatch);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return current.chartWindows[0] ? <>
    <TimeSeriesChart windowId={current.chartWindows[0].id} />
    {stats && <StatsTab />}
  </> : null;
}
function show(setup: AppAction[] = [], stats = false) {
  return render(<AppProvider><Harness setup={setup} stats={stats} /></AppProvider>);
}
const medians = () => drawn.data?.datasets.find(d => d.label === 'Region median')?.data.map(p => p.y);
const change = (action: AppAction) => act(() => dispatch(action));

beforeEach(() => {
  posted = []; drawn.data = null;
  answer = async body => {
    const masked = !!(body.layer_masks?.length || body.primary_mask || body.custom_mask_path);
    const response = result(masked);
    if (body.primary_mask) response.masks.push({ dataset: 'configured mask', threshold: body.mask_min_value ?? 0, operator: '>=', temporal_support: 'static' });
    if (body.custom_mask_path) response.masks.push({ dataset: 'uploaded mask', threshold: 0, operator: '>', temporal_support: 'static' });
    return new Response(JSON.stringify(response));
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/config')) return new Response(JSON.stringify({ polygon_stats: true }));
    if (url.startsWith('/polygon_timeseries')) {
      const body = JSON.parse(init!.body as string) as Body;
      posted.push({ body, signal: init?.signal });
      return answer(body, init?.signal);
    }
    if (url.startsWith('/point')) return new Response('[0,1,2]');
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('polygon masking controls', () => {
  it('sends only native mask fields, shares chart/Stats requests and applies the reference once', async () => {
    show([{ type: 'ADD_LAYER_MASK', payload: mask }], true);
    await waitFor(() => expect(medians()).toEqual([0, 5, 10]));
    expect(posted).toHaveLength(1);
    // With a mask, each date uses the pixels that pass on that date.
    expect(posted[0].body).toEqual({ variable: 'displacement', geometry, support: 'per_date',
      percentiles: [10, 90], layer_masks: [{ dataset: 'quality', threshold: 0.5, mode: 'min' }] });
    const row = screen.getByRole('listitem', { name: 'Region' });
    expect(within(row).getByText('Usable pixels').nextElementSibling!.textContent).toBe('4');
    expect(screen.queryByText(/masks not applied/)).toBeNull();
  });

  it('refetches on threshold/mode changes and restores stored support when masks are removed', async () => {
    show();
    await waitFor(() => expect(medians()).toEqual([0, 9, 18]));
    change({ type: 'ADD_LAYER_MASK', payload: mask });
    await waitFor(() => expect(medians()).toEqual([0, 5, 10]));
    change({ type: 'UPDATE_LAYER_MASK', payload: { id: 'q', updates: { threshold: 0.8, mode: 'max' } } });
    await waitFor(() => expect(posted[posted.length - 1]?.body.layer_masks?.[0]).toEqual({ dataset: 'quality', threshold: 0.8, mode: 'max' }));
    await waitFor(() => expect(current.areaStats['displacement::area']?.data).toBeTruthy());
    change({ type: 'REMOVE_LAYER_MASK', payload: 'q' });
    await waitFor(() => expect(medians()).toEqual([0, 9, 18]));
    expect(posted).toHaveLength(4);
  });

  it('keeps mask summaries when moving the reference or changing the reference date', async () => {
    show([{ type: 'ADD_LAYER_MASK', payload: mask }]);
    await waitFor(() => expect(medians()).toEqual([0, 5, 10]));
    change({ type: 'SET_REF_VALUES', payload: { dataset: 'displacement', values: [0, 2, 4] } });
    await waitFor(() => expect(medians()).toEqual([0, 4, 8]));
    change({ type: 'SET_REF_TIME_INDEX', payload: { dataset: 'displacement', index: 1 } });
    await waitFor(() => expect(medians()).toEqual([-4, 0, 4]));
    expect(posted).toHaveLength(1);
  });

  it('aborts superseded requests and ignores a late success after a newer failure', async () => {
    let finish: ((response: Response) => void) | undefined;
    answer = body => body.layer_masks?.length
      ? Promise.resolve(new Response(JSON.stringify({ detail: 'Dynamic mask coordinates do not match' }), { status: 422 }))
      : new Promise(resolve => { finish = resolve; });
    show();
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    change({ type: 'ADD_LAYER_MASK', payload: mask });
    await waitFor(() => expect(screen.getByText(/Dynamic mask coordinates do not match/)).toBeTruthy());
    expect(posted[0].signal?.aborted).toBe(true);
    await act(async () => finish!(new Response(JSON.stringify(result(false)))));
    expect(current.areaStats['displacement::area']?.data).toBeUndefined();
    expect(current.areaStats['displacement::area']?.error).toContain('Dynamic mask');
  });

  it('does not restore an earlier A request after masks change A to B to A', async () => {
    const pending: Array<(response: Response) => void> = [];
    answer = () => new Promise(resolve => { pending.push(resolve); });
    show();
    await waitFor(() => expect(pending).toHaveLength(1));
    change({ type: 'ADD_LAYER_MASK', payload: mask });
    await waitFor(() => expect(pending).toHaveLength(2));
    change({ type: 'REMOVE_LAYER_MASK', payload: 'q' });
    await waitFor(() => expect(pending).toHaveLength(3));
    await act(async () => pending[2](new Response(JSON.stringify(result(false)))));
    await waitFor(() => expect(medians()).toEqual([0, 9, 18]));
    await act(async () => {
      pending[1](new Response(JSON.stringify(result(true))));
      pending[0](new Response(JSON.stringify(result(false, 0))));
    });
    expect(current.areaStats['displacement::area']?.data?.common_pixels).toBe(9);
    expect(medians()).toEqual([0, 9, 18]);
  });

  it.each(['empty', 'network', 'unconfirmed'])(
    'clears the previous curve for a %s response and recovers when the mask is cleared', async kind => {
      show();
      await waitFor(() => expect(medians()).toEqual([0, 9, 18]));
      answer = async body => {
        if (!body.layer_masks?.length) return new Response(JSON.stringify(result(false)));
        if (kind === 'network') throw new Error('offline');
        return new Response(JSON.stringify(result(kind !== 'unconfirmed', kind === 'empty' ? 0 : 9)));
      };
      change({ type: 'ADD_LAYER_MASK', payload: mask });
      await waitFor(() => expect(current.areaStats['displacement::area']?.error).toBeTruthy());
      expect(current.areaStats['displacement::area']?.data).toBeUndefined();
      change({ type: 'REMOVE_LAYER_MASK', payload: 'q' });
      await waitFor(() => expect(medians()).toEqual([0, 9, 18]));
    },
  );

  it('requests the uploaded mask and displays only confirmed masked summaries', async () => {
    show();
    await waitFor(() => expect(medians()).toEqual([0, 9, 18]));
    expect(screen.queryByText(/mask not applied/)).toBeNull();
    change({ type: 'SET_CUSTOM_MASK_PATH', payload: 'uploaded-mask.tif' });
    // The old unmasked summary is invalidated; only confirmed masked values return.
    await waitFor(() => expect(posted).toHaveLength(2));
    await waitFor(() => expect(medians()).toEqual([0, 5, 10]));
    // Applied: said once, without a note that masks might be missing.
    expect(screen.getByText(/Area quality masks applied/)).toBeTruthy();
    expect(screen.queryByText(/suppress summaries|mask not applied/)).toBeNull();
    expect(posted[1].body.custom_mask_path).toBe('uploaded-mask.tif');
    expect(posted[1].body.support).toBe('per_date');
    expect(posted[1].body.layer_masks).toBeUndefined();
    change({ type: 'SET_CUSTOM_MASK_PATH', payload: null });
    await waitFor(() => expect(screen.queryByText(/mask not applied/)).toBeNull());
    await waitFor(() => expect(medians()).toEqual([0, 9, 18]));
  });

  it('leaves the uploaded mask out on bowser-lite, as for points, and says so in the chart and Stats', async () => {
    const stub = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((async (url: string, init?: RequestInit) => (url.startsWith('/config')
      ? new Response(JSON.stringify({ polygon_stats: true, geotiff_upload: false })) : stub(url, init))) as typeof fetch);
    show([{ type: 'SET_CUSTOM_MASK_PATH', payload: 'uploaded-mask.tif' }], true);
    await waitFor(() => expect(medians()).toEqual([0, 9, 18]));
    expect(posted.length).toBeGreaterThan(0);
    for (const { body } of posted) expect(body.custom_mask_path).toBeUndefined();
    expect(current.areaStats['displacement::area']?.error).toBeUndefined();
    expect(screen.getAllByText(/Uploaded mask not applied: this server cannot read GeoTIFF masks/)).toHaveLength(2);
  });

  it('refetches an edited geometry and does not resurrect a removed area', async () => {
    show();
    await waitFor(() => expect(medians()).toEqual([0, 9, 18]));
    let finish: ((response: Response) => void) | undefined;
    answer = () => new Promise(resolve => { finish = resolve; });
    change({ type: 'UPDATE_CHART_AREA', payload: { id: 'area', updates: { geometry: { ...geometry, coordinates: [[[0, 0], [2, 0], [2, 2], [0, 0]]] } } } });
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    change({ type: 'REMOVE_CHART_AREA', payload: 'area' });
    await act(async () => finish!(new Response(JSON.stringify(result(false)))));
    expect(current.areaStats['displacement::area']).toBeUndefined();
  });

  it('forwards the configured threshold and displays confirmed masked GeoTIFF summaries', async () => {
    show([
      { type: 'SET_DATA_MODE', payload: 'cog' },
      { type: 'SET_DATASETS', payload: { displacement: { ...layer, mask_file_list: ['mask.tif'] } } },
    ]);
    await waitFor(() => expect(medians()).toEqual([0, 5, 10]));
    expect(current.areaStats['displacement::area']?.error).toBeUndefined();
    expect(posted[0].body).toMatchObject({ primary_mask: true, mask_min_value: 0.1, support: 'per_date' });
    expect(screen.getByText(/Area quality masks applied/)).toBeTruthy();
    expect(screen.queryByText(/suppress summaries/)).toBeNull();
    expect(screen.queryByText(/Masking hides every date/)).toBeNull();
  });

  it('does not restore unmasked summaries when an older server omits external-mask confirmation', async () => {
    show(); await waitFor(() => expect(medians()).toEqual([0,9,18]));
    answer = async () => new Response(JSON.stringify(result(false)));
    change({ type: 'SET_CUSTOM_MASK_PATH', payload: 'uploaded-mask.tif' });
    await waitFor(() => expect(current.areaStats['displacement::area']?.error).toMatch(/did not confirm/));
    expect(current.areaStats['displacement::area']?.data).toBeUndefined();
  });

  it('a dragged mask threshold asks a few times, not once per tick, and ends on the last value', async () => {
    show([{ type: 'ADD_LAYER_MASK', payload: mask }]);
    await waitFor(() => expect(medians()).toBeDefined());
    const before = posted.length;
    for (let i = 1; i <= 10; i++) {
      change({ type: 'UPDATE_LAYER_MASK', payload: { id: 'q', updates: { threshold: 0.5 + i / 100 } } });
      await act(async () => { await new Promise(done => setTimeout(done, 10)); });
    }
    await act(async () => { await new Promise(done => setTimeout(done, 400)); });
    const asked = posted.slice(before);
    expect(asked.length).toBeLessThanOrEqual(3);
    expect(asked[asked.length - 1].body.layer_masks![0].threshold).toBe(0.6);
    await waitFor(() => expect(medians()).toBeDefined());
  });

  it('sends a GeoTIFF upper bound and applies the spatial reference once', async () => {
    show([
      { type: 'SET_DATA_MODE', payload: 'cog' },
      { type: 'ADD_LAYER_MASK', payload: { ...mask, mode: 'max' } },
    ], true);
    await waitFor(() => expect(medians()).toEqual([0, 5, 10]));
    expect(posted).toHaveLength(1);
    expect(posted[0].body.layer_masks).toEqual([
      { dataset: 'quality', threshold: 0.5, mode: 'max' },
    ]);
    expect(current.areaStats['displacement::area']?.error).toBeUndefined();
    change({ type: 'REMOVE_LAYER_MASK', payload: 'q' });
    await waitFor(() => expect(medians()).toEqual([0, 9, 18]));
  });

  it.each(['source', 'project'])(
    'invalidates a pending response after changing the %s', async kind => {
      const pending: Array<(response: Response) => void> = [];
      answer = () => new Promise(resolve => { pending.push(resolve); });
      show();
      await waitFor(() => expect(pending).toHaveLength(1));
      change(kind === 'source'
        ? { type: 'SET_DATASETS', payload: { displacement: { ...layer, description: 'New source metadata' } } }
        : { type: 'LOAD_PROJECT', payload: { layerMasks: [mask] } });
      await waitFor(() => expect(pending).toHaveLength(2));
      await act(async () => pending[1](new Response(JSON.stringify(result(kind === 'project')))));
      const expected = kind === 'project' ? [0, 5, 10] : [0, 9, 18];
      await waitFor(() => expect(medians()).toEqual(expected));
      await act(async () => pending[0](new Response(JSON.stringify(result(false, 0)))));
      expect(medians()).toEqual(expected);
      expect(current.areaStats['displacement::area']?.error).toBeUndefined();
    },
  );
});


describe('explicit polygon pixel support', () => {
  function supported() {
    answer = async body => new Response(JSON.stringify({
      ...result(!!(body.layer_masks?.length || body.primary_mask || body.custom_mask_path)),
      masks: body.custom_mask_path ? [{ dataset: 'uploaded mask' }] : [],
      support: body.support ?? 'common',
    }));
  }
  it('keeps Automatic as the default and shares an explicit common choice with Stats despite masks', async () => {
    supported();
    show([{ type: 'ADD_LAYER_MASK', payload: mask },
      { type: 'SET_CUSTOM_MASK_PATH', payload: 'session-mask.tif' }], true);
    await waitFor(() => expect(medians()).toEqual([0, 5, 10]));
    expect(screen.getAllByRole('combobox', { name: 'Area pixel support' })).toHaveLength(2);
    expect(screen.getAllByRole('combobox', { name: 'Area pixel support' }).every(e => (e as HTMLSelectElement).value === 'auto')).toBe(true);
    expect(screen.queryByText(/Masks are applied to the pixels valid on every date/)).toBeNull();
    fireEvent.change(screen.getAllByRole('combobox', { name: 'Area pixel support' })[0], { target: { value: 'common' } });
    await waitFor(() => expect(current.areaStats['displacement::area']?.data?.support).toBe('common'));
    expect(screen.getAllByRole('combobox', { name: 'Area pixel support' }).every(e => (e as HTMLSelectElement).value === 'common')).toBe(true);
    expect(posted).toHaveLength(2);
    expect(posted[1].body).toMatchObject({ support: 'common', custom_mask_path: 'session-mask.tif', layer_masks: [{ dataset: 'quality', threshold: 0.5, mode: 'min' }] });
    // Explicit common support with the masks on is said so: masks then keep pixels valid on every date.
    // In both places the choice is made (chart and Stats).
    await waitFor(() => expect(screen.getAllByText(/Masks are applied to the pixels valid on every date/)).toHaveLength(2));
    const revision = current.areaStatsRevision;
    change({ type: 'SET_AREA_SUPPORT', payload: 'common' });
    expect(current.areaStatsRevision).toBe(revision);
    expect(posted).toHaveLength(2);
  });
  it('allows available-per-date support without any quality mask', async () => {
    supported(); show();
    await waitFor(() => expect(medians()).toEqual([0, 9, 18]));
    change({ type: 'SET_AREA_SUPPORT', payload: 'per_date' });
    await waitFor(() => expect(current.areaStats['displacement::area']?.data?.support).toBe('per_date'));
    expect(posted[1].body).toMatchObject({ support: 'per_date' });
  });
  it('clears a previous curve if the server does not confirm the explicit support', async () => {
    supported(); show();
    await waitFor(() => expect(medians()).toEqual([0, 9, 18]));
    answer = async () => new Response(JSON.stringify({ ...result(false), support: 'common' }));
    change({ type: 'SET_AREA_SUPPORT', payload: 'per_date' });
    await waitFor(() => expect(current.areaStats['displacement::area']?.error).toContain('requested pixel support'));
    expect(current.areaStats['displacement::area']?.data).toBeUndefined();
    expect(medians()).toBeUndefined();
  });
  it('ignores obsolete support replies after common to per-date to common changes', async () => {
    const pending: Array<(response: Response) => void> = [];
    answer = () => new Promise(resolve => pending.push(resolve));
    show([{ type: 'SET_AREA_SUPPORT', payload: 'common' }]);
    await waitFor(() => expect(pending).toHaveLength(1));
    change({ type: 'SET_AREA_SUPPORT', payload: 'per_date' });
    await waitFor(() => expect(pending).toHaveLength(2));
    change({ type: 'SET_AREA_SUPPORT', payload: 'common' });
    await waitFor(() => expect(pending).toHaveLength(3));
    expect(posted[0].signal?.aborted).toBe(true);
    expect(posted[1].signal?.aborted).toBe(true);
    await act(async () => pending[2](new Response(JSON.stringify({ ...result(false), support: 'common' }))));
    await waitFor(() => expect(medians()).toEqual([0, 9, 18]));
    await act(async () => {
      pending[1](new Response(JSON.stringify({ ...result(false, 0), support: 'per_date' })));
      pending[0](new Response(JSON.stringify({ ...result(false, 0), support: 'common' })));
    });
    expect(current.areaStats['displacement::area']?.data?.common_pixels).toBe(9);
    expect(medians()).toEqual([0, 9, 18]);
  });
});
