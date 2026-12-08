import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AppProvider, useAppDispatch, useAppState } from './AppContext';
import type { AppAction, AppState } from '../types';

function Harness({
  setup,
  onState,
}: {
  setup?: AppAction[];
  onState: (state: AppState, dispatch: (action: AppAction) => void) => void;
}) {
  const state = useAppState(s => s);
  const dispatch = useAppDispatch();

  useEffect(() => {
    setup?.forEach(action => dispatch(action));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    onState(state, dispatch);
  }, [state, dispatch, onState]);

  return (
    <div>
      <button type="button" onClick={() => dispatch({ type: 'TOGGLE_ANNOTATION_MODE' })}>
        toggle-annotation
      </button>
      <button type="button" onClick={() => dispatch({ type: 'SET_DRAWING_ENABLED', payload: true })}>
        enable-drawing
      </button>
      <button type="button" onClick={() => dispatch({ type: 'SET_DRAWING_ENABLED', payload: false })}>
        disable-drawing
      </button>
      <button type="button" onClick={() => dispatch({ type: 'SET_AREA_DRAWING', payload: true })}>
        start-area-drawing
      </button>
    </div>
  );
}

describe('draw and annotation mode mutual exclusion', () => {
  afterEach(() => cleanup());

  it('disables drawing tools and area drawing when turning annotation mode on', () => {
    let latestState!: AppState;
    render(
      <AppProvider>
        <Harness
          setup={[{ type: 'SET_AREA_DRAWING', payload: true }]}
          onState={s => {
            latestState = s;
          }}
        />
      </AppProvider>,
    );

    expect(latestState.drawingEnabled).toBe(true);
    expect(latestState.areaDrawing).toBe(true);
    expect(latestState.areaOpenedTools).toBe(true);
    expect(latestState.annotationMode).toBe(false);

    act(() => {
      fireEvent.click(screen.getByText('toggle-annotation'));
    });

    expect(latestState.annotationMode).toBe(true);
    expect(latestState.drawingEnabled).toBe(false);
    expect(latestState.areaDrawing).toBe(false);
    expect(latestState.areaOpenedTools).toBe(false);

    act(() => {
      fireEvent.click(screen.getByText('toggle-annotation'));
    });
    expect(latestState.annotationMode).toBe(false);
    expect(latestState.drawingEnabled).toBe(false);
  });

  it('disables annotation mode when enabling drawing or area drawing', () => {
    let latestState!: AppState;
    render(
      <AppProvider>
        <Harness
          setup={[{ type: 'TOGGLE_ANNOTATION_MODE' }]}
          onState={s => {
            latestState = s;
          }}
        />
      </AppProvider>,
    );

    expect(latestState.annotationMode).toBe(true);

    act(() => {
      fireEvent.click(screen.getByText('enable-drawing'));
    });
    expect(latestState.drawingEnabled).toBe(true);
    expect(latestState.annotationMode).toBe(false);

    act(() => {
      fireEvent.click(screen.getByText('toggle-annotation'));
    });
    expect(latestState.annotationMode).toBe(true);

    act(() => {
      fireEvent.click(screen.getByText('start-area-drawing'));
    });
    expect(latestState.drawingEnabled).toBe(true);
    expect(latestState.areaDrawing).toBe(true);
    expect(latestState.annotationMode).toBe(false);

    act(() => {
      fireEvent.click(screen.getByText('disable-drawing'));
    });
    expect(latestState.drawingEnabled).toBe(false);
    expect(latestState.annotationMode).toBe(false);
  });
});
