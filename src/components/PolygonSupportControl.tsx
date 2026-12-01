import { useAppDispatch, useAppFields } from '../context/AppContext';
import type { AreaSupport } from '../types';
import { AREA_SUPPORT_LABELS } from '../utils/polygonSeries';

const HINTS: Record<AreaSupport, string> = {
  auto: 'Same pixels at every date without quality masks; available pixels on each date when masked.',
  common: 'Comparable footprint; gaps can reduce coverage.',
  per_date: 'More coverage; changing pixels can affect the history.',
};

/** A shared analysis choice for all chart and Stats summaries, not a data mask. */
export default function PolygonSupportControl() {
  const { areaSupport, areaStats, chartAreas, customMaskPath } = useAppFields('areaSupport', 'areaStats', 'chartAreas', 'customMaskPath');
  const dispatch = useAppDispatch();
  const choice = areaSupport ?? 'auto';
  // Explicit common support with masks on (an uploaded mask, or quality masks the answers applied).
  const masked = choice === 'common' && (!!customMaskPath || Object.entries(areaStats).some(([key, entry]) =>
    entry?.data?.support === 'common' && entry.data.optional_masks_applied
    && chartAreas.some(a => a.visible && key.endsWith(`::${a.id}`))));
  return <>
    <label className="chart-area-note chart-area-band" title={`${HINTS[choice]} Applies to the area charts and the Stats tab.`}>
      Area pixels
      <select className="sidebar-select" aria-label="Area pixel support" value={choice}
        onChange={e => dispatch({ type: 'SET_AREA_SUPPORT', payload: e.target.value as AreaSupport })}>
        {(Object.keys(AREA_SUPPORT_LABELS) as AreaSupport[]).map(k => <option key={k} value={k}>{AREA_SUPPORT_LABELS[k]}</option>)}
      </select>
    </label>
    {masked && <span className="chart-area-note chart-area-support-note" role="status">Masks are applied to the pixels valid on every date, so fewer pixels may be used.</span>}
  </>;
}
