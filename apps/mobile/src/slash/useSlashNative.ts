import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Gesture, type LegacyComposedGesture } from 'react-native-gesture-handler';
import {
  createStroke,
  DEFAULT_STROKE_CONFIG,
  extendStroke,
  hitTest,
  strokeDigits,
  strokeKind,
  type Cell,
  type StrokeConfig,
  type StrokeKind,
  type StrokeState,
} from '@slash/core';

/**
 * The web inset (0.18) assumes a mouse. A finger lands wide, and the gap between cells
 * already keeps a stroke from clipping its neighbour, so a band that deep only makes
 * strokes that visibly cross a cell register nothing.
 */
const NATIVE_STROKE_CONFIG: StrokeConfig = { ...DEFAULT_STROKE_CONFIG, insetRatio: 0.08 };

interface Options {
  /** Cell rects in pad-local coordinates, measured from onLayout. */
  getCells: () => readonly Cell[];
  /**
   * Called once on release, with the registered digits, how they were entered, and the
   * settled stroke itself — the table picker needs every cell the line crossed, which is
   * deliberately not what `strokeDigits` reports. Mirrors apps/web/src/slash/useSlash.ts.
   */
  onRelease: (digits: number[], kind: StrokeKind, stroke: StrokeState) => void;
  /** False while feedback is playing, so a stroke cannot start mid-animation. */
  enabled: boolean;
  /** Opt-in press-and-hold on a cell. The answer pad leaves it out: holding there means nothing. */
  hold?: HoldOptions;
}

/**
 * A finger that lands on a cell and stays inside the tap zone for `delayMs` becomes a hold
 * instead of a tap or a slash. From then on the stroke is dropped: nothing is drawn, nothing
 * is released, and moving only reports which cell is under the finger, until it lifts.
 */
export interface HoldOptions {
  delayMs: number;
  /** When the hold starts announcing itself, before `delayMs`. A quicker tap shows nothing. */
  hintMs: number;
  /** The hint starts on this cell. */
  onHint: (digit: number) => void;
  /** The finger lifted or moved before `delayMs`: whatever the hint drew goes away. */
  onCancel: () => void;
  /** Where the finger rests, in the same coordinates as the cells, so the screen can keep clear of it. */
  onStart: (digit: number, point: HoldPoint) => void;
  /** The finger moved while holding: the cell under it, and where it is now. */
  onMove: (digit: number, point: HoldPoint) => void;
  onEnd: () => void;
}

export interface HoldPoint {
  x: number;
  y: number;
}

export interface SlashHandle {
  stroke: StrokeState;
  digits: number[];
  drawing: boolean;
  gesture: LegacyComposedGesture;
  reset: () => void;
}

/**
 * Native counterpart of useSlash.ts: turns a react-native-gesture-handler pan into a
 * stroke through the same `extendStroke`. Gets simpler than the web version rather than
 * harder — event.x/event.y already arrive in the pad's local coordinate space, so there is
 * no getBoundingClientRect, and RNGH keeps tracking a finger that strays off the pad on its
 * own, so there is no setPointerCapture either.
 */
export function useSlashNative({ getCells, onRelease, enabled, hold }: Options): SlashHandle {
  const [stroke, setStroke] = useState<StrokeState>(createStroke);
  const [drawing, setDrawing] = useState(false);
  // The authoritative stroke, same discipline as the web hook: state updaters stay pure,
  // and the gesture callbacks (which run once per frame, not through React's render cycle)
  // read and write this ref instead of relying on a stale closure over `stroke`.
  const strokeRef = useRef<StrokeState>(stroke);
  const getCellsRef = useRef(getCells);
  getCellsRef.current = getCells;
  const onReleaseRef = useRef(onRelease);
  onReleaseRef.current = onRelease;
  const holdRef = useRef(hold);
  holdRef.current = hold;
  // Hold bookkeeping, per touch. `held` survives the lift so the tap gesture, which may end
  // after the pan finalizes, can still tell this touch was a hold and must not toggle.
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef(false);
  const held = useRef(false);
  const holding = useRef(false);
  const holdDigit = useRef<number | null>(null);
  const origin = useRef({ x: 0, y: 0 });
  const last = useRef<HoldPoint>({ x: 0, y: 0 });

  useEffect(
    () => () => {
      if (holdTimer.current) clearTimeout(holdTimer.current);
      if (hintTimer.current) clearTimeout(hintTimer.current);
    },
    [],
  );

  const commit = useCallback((next: StrokeState) => {
    strokeRef.current = next;
    setStroke(next);
  }, []);

  const reset = useCallback(() => {
    commit(createStroke());
    setDrawing(false);
  }, [commit]);

  const gesture = useMemo(() => {
    const release = (settled: StrokeState) => {
      const digits = strokeDigits(settled);
      if (digits.length === 0) return;
      const kind = strokeKind(settled, NATIVE_STROKE_CONFIG);
      onReleaseRef.current(digits, kind, settled);
      // A tap's own mark is momentary: the pad redraws the accumulated taps instead.
      // A slash keeps its mark, so a correct answer stays on screen for a beat.
      if (kind === 'tap') commit(createStroke());
    };

    // The whole cell, gaps excluded, rather than the stroke's inset hit zone: a hold is a
    // finger resting on a tile, not a line that has to clearly enter it.
    const cellAt = (x: number, y: number) => hitTest(getCellsRef.current(), { x, y }, 0);

    const clearTimers = () => {
      if (holdTimer.current) clearTimeout(holdTimer.current);
      if (hintTimer.current) clearTimeout(hintTimer.current);
      holdTimer.current = null;
      hintTimer.current = null;
    };

    const cancelPending = () => {
      if (!pending.current) return;
      pending.current = false;
      clearTimers();
      holdRef.current?.onCancel();
    };

    const endHold = () => {
      if (!holding.current) return;
      holding.current = false;
      holdRef.current?.onEnd();
    };

    const armHold = (x: number, y: number) => {
      held.current = false;
      origin.current = { x, y };
      const options = holdRef.current;
      const digit = options ? cellAt(x, y) : null;
      if (!options || digit === null) return;
      pending.current = true;
      hintTimer.current = setTimeout(() => holdRef.current?.onHint(digit), options.hintMs);
      holdTimer.current = setTimeout(() => {
        pending.current = false;
        held.current = true;
        holding.current = true;
        holdDigit.current = digit;
        commit(createStroke());
        setDrawing(false);
        holdRef.current?.onStart(digit, last.current);
      }, options.delayMs);
    };

    const pan = Gesture.Pan()
      .runOnJS(true)
      .enabled(enabled)
      .minDistance(0)
      .shouldCancelWhenOutside(false)
      .onBegin((event) => {
        setDrawing(true);
        commit(
          extendStroke(
            createStroke(),
            getCellsRef.current(),
            { x: event.x, y: event.y, t: Date.now() },
            NATIVE_STROKE_CONFIG,
          ),
        );
        last.current = { x: event.x, y: event.y };
        armHold(event.x, event.y);
      })
      .onUpdate((event) => {
        last.current = { x: event.x, y: event.y };
        if (holding.current) {
          const digit = cellAt(event.x, event.y);
          if (digit !== null) {
            holdDigit.current = digit;
            holdRef.current?.onMove(digit, last.current);
          }
          return;
        }
        // Leaving the tap zone before the delay makes this a slash, as it always was.
        if (
          pending.current &&
          Math.hypot(event.x - origin.current.x, event.y - origin.current.y) > NATIVE_STROKE_CONFIG.tapSlop
        ) {
          cancelPending();
        }
        commit(
          extendStroke(
            strokeRef.current,
            getCellsRef.current(),
            { x: event.x, y: event.y, t: Date.now() },
            NATIVE_STROKE_CONFIG,
          ),
        );
      })
      .onEnd(() => {
        cancelPending();
        setDrawing(false);
        if (held.current) {
          endHold();
          return;
        }
        release(strokeRef.current);
      })
      .onFinalize((_event, success) => {
        cancelPending();
        if (held.current) {
          endHold();
          commit(createStroke());
          setDrawing(false);
          return;
        }
        // A cancelled gesture (interrupted by the OS, or a second finger landing) must
        // not submit a partial answer — mirrors onPointerCancel on the web.
        if (!success) {
          commit(createStroke());
          setDrawing(false);
        }
      });

    // A finger that lands and lifts without travelling never activates the pan, so its
    // onEnd never runs. The tap covers exactly that case, and loses the race the moment
    // the finger moves far enough for the pan to take over.
    const tap = Gesture.Tap()
      .runOnJS(true)
      .enabled(enabled)
      .maxDistance(NATIVE_STROKE_CONFIG.tapSlop)
      .onEnd((event, success) => {
        // A hold that lifts inside the tap's own time limit would otherwise toggle too.
        if (!success || held.current) return;
        setDrawing(false);
        release(
          extendStroke(
            createStroke(),
            getCellsRef.current(),
            { x: event.x, y: event.y, t: Date.now() },
            NATIVE_STROKE_CONFIG,
          ),
        );
      });

    return Gesture.Race(pan, tap);
    // enabled is read fresh on every render via .enabled(enabled); commit is stable.
  }, [commit, enabled]);

  return { stroke, digits: strokeDigits(stroke), drawing, gesture, reset };
}
