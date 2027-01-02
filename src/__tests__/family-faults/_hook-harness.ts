/**
 * Minimal synchronous React hooks harness for testing real client hooks under bun:test
 * without requiring jsdom or @testing-library/react.
 */
type EffectEntry = { deps: unknown[] | undefined; fn: () => void | (() => void); cleanup?: () => void };

export function createHookRuntime() {
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const memos: Array<{ deps: unknown[] | undefined; value: unknown }> = [];
  const effects: EffectEntry[] = [];
  let cursorState = 0;
  let cursorRef = 0;
  let cursorMemo = 0;
  let cursorEffect = 0;
  let renderFn: (() => unknown) | null = null;
  let lastResult: unknown;
  let pendingEffects: number[] = [];

  function depsChanged(prev: unknown[] | undefined, next: unknown[] | undefined): boolean {
    if (!prev || !next) return true;
    if (prev.length !== next.length) return true;
    for (let i = 0; i < prev.length; i++) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  }

  function flushEffects() {
    const toRun = pendingEffects.slice();
    pendingEffects = [];
    for (const idx of toRun) {
      const entry = effects[idx];
      if (!entry) continue;
      if (entry.cleanup) {
        entry.cleanup();
        entry.cleanup = undefined;
      }
      const res = entry.fn();
      if (typeof res === "function") entry.cleanup = res;
    }
  }

  function rerender() {
    if (!renderFn) return;
    cursorState = 0;
    cursorRef = 0;
    cursorMemo = 0;
    cursorEffect = 0;
    lastResult = renderFn();
    flushEffects();
  }

  const reactMock = {
    useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
      const idx = cursorState++;
      if (!(idx in states)) {
        states[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = states[idx] as T;
        const val = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
        if (!Object.is(prev, val)) {
          states[idx] = val;
        }
      };
      return [states[idx] as T, setState];
    },
    useRef<T>(initial: T) {
      const idx = cursorRef++;
      if (!refs[idx]) refs[idx] = { current: initial };
      return refs[idx] as { current: T };
    },
    useCallback<T extends Function>(fn: T, deps?: unknown[]): T {
      return reactMock.useMemo(() => fn, deps);
    },
    useMemo<T>(factory: () => T, deps?: unknown[]): T {
      const idx = cursorMemo++;
      const prev = memos[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = factory();
        memos[idx] = { deps, value };
        return value;
      }
      return prev.value as T;
    },
    useEffect(fn: () => void | (() => void), deps?: unknown[]) {
      const idx = cursorEffect++;
      const prev = effects[idx];
      if (!prev) {
        effects[idx] = { deps, fn };
        pendingEffects.push(idx);
      } else if (depsChanged(prev.deps, deps)) {
        prev.deps = deps;
        prev.fn = fn;
        pendingEffects.push(idx);
      }
    },
  };

  return {
    reactMock,
    mount<R>(fn: () => R): { current: () => R; rerender: () => void; unmount: () => void } {
      renderFn = fn;
      rerender();
      return {
        current: () => lastResult as R,
        rerender,
        unmount() {
          for (const e of effects) {
            if (e?.cleanup) e.cleanup();
          }
          states.length = 0;
          refs.length = 0;
          memos.length = 0;
          effects.length = 0;
          pendingEffects = [];
          renderFn = null;
        },
      };
    },
  };
}
