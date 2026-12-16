import { useCallback, useState } from 'react';

interface UndoRedoState<T> {
  readonly past: readonly T[];
  readonly present: T;
  readonly future: readonly T[];
}

export interface UndoRedoController<T> {
  readonly value: T;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly set: (updater: T | ((prev: T) => T)) => void;
  readonly mapAll: (mapper: (snapshot: T) => T) => void;
  readonly reset: (next: T) => void;
  readonly undo: () => void;
  readonly redo: () => void;
}

const MAX_HISTORY = 40;

export function useUndoRedo<T>(initialValue: T): UndoRedoController<T> {
  const [state, setState] = useState<UndoRedoState<T>>({ past: [], present: initialValue, future: [] });

  const set = useCallback((updater: T | ((prev: T) => T)) => {
    setState((prev) => {
      const next = typeof updater === 'function' ? (updater as (curr: T) => T)(prev.present) : updater;
      if (Object.is(next, prev.present)) return prev;
      return { past: [...prev.past, prev.present].slice(-MAX_HISTORY), present: next, future: [] };
    });
  }, []);

  const mapAll = useCallback((mapper: (snapshot: T) => T) => {
    setState((prev) => ({
      past: prev.past.map(mapper),
      present: mapper(prev.present),
      future: prev.future.map(mapper),
    }));
  }, []);

  const reset = useCallback((next: T) => {
    setState({ past: [], present: next, future: [] });
  }, []);

  const undo = useCallback(() => {
    setState((prev) => {
      const previous = prev.past.at(-1);
      if (previous === undefined) return prev;
      return { past: prev.past.slice(0, -1), present: previous, future: [prev.present, ...prev.future] };
    });
  }, []);

  const redo = useCallback(() => {
    setState((prev) => {
      const next = prev.future[0];
      if (next === undefined) return prev;
      return { past: [...prev.past, prev.present], present: next, future: prev.future.slice(1) };
    });
  }, []);

  return { value: state.present, canUndo: state.past.length > 0, canRedo: state.future.length > 0, set, mapAll, reset, undo, redo };
}
