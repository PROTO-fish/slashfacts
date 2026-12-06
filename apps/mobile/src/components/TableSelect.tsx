import { useCallback, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, View, type HostInstance, type LayoutChangeEvent } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Svg, { Path } from 'react-native-svg';
import { ALL_TABLES, strokePath, tableFacts, type Cell, type StrokeKind, type StrokeState } from '@slash/core';
import { tapGlide, tapHold } from '../haptics.js';
import type { HoldOptions, HoldPoint } from '../slash/useSlashNative.js';
import { usePalette } from '../theme/ThemeContext.js';
import { FONTS } from '../theme/fonts.js';
import { useBreakpoint } from '../theme/useBreakpoint.js';
import { useScaledStyles } from '../theme/scaledStyles.js';
import { useSlashNative } from '../slash/useSlashNative.js';
import { CheckIcon } from './icons.js';

interface Props {
  /** The tables currently being worked on. Never empty. */
  selected: readonly number[];
  onSelect: (tables: number[]) => void;
  /** The most height the grid may take. Rows grow shorter to fit, never narrower. */
  maxHeight?: number;
  /** The player's vibration setting, for the hold and glide ticks. */
  haptics: boolean;
}

/** The shortest a row gets on a cramped screen: still an easy target for a thumb. */
const MIN_ROW_HEIGHT = 56;

/**
 * Holding a tile still for HOLD_MS shows its table across the grid. Nothing shows before
 * HINT_MS, so a quick tap looks exactly as it did; from there the tile fills with ink until
 * the table opens, the only sign that holding does something.
 */
const HINT_MS = 150;
const HOLD_MS = 450;

/**
 * Native port of apps/web/src/components/TableSelect.tsx. What am I practising? — the only
 * question the home screen asks. Tap a row to toggle it, or slash down several at once —
 * the same gesture as answering, so there is still only one interaction to learn.
 *
 * Reads `stroke.visits` directly, the opposite of how an answer is read (every row the
 * line crosses counts, pass-throughs included) — this must never be switched to
 * `strokeDigits()`.
 *
 * Holding a tile still shows its table instead (docs/adr/0004): the grid has eight tiles,
 * 2 to 9, and a table eight facts, × 2 to × 9, so held on 7, tile 3 reads 7 × 3 = 21.
 * Gliding onto another tile shows that table; lifting changes nothing.
 */
export function TableSelect({ selected, onSelect, maxHeight, haptics }: Props) {
  const palette = usePalette();
  const { metrics, scale } = useBreakpoint();
  const styles = useScaledStyles(sheet);
  const chosen = new Set(selected);
  const hostRef = useRef<HostInstance>(null);
  const rowRefs = useRef(new Map<number, HostInstance>());
  const cells = useRef<Cell[]>([]);
  const measured = useRef(new Map<number, Cell>());
  const [size, setSize] = useState({ w: 0, h: 0 });

  const measureRow = useCallback((table: number) => {
    const host = hostRef.current;
    const row = rowRefs.current.get(table);
    if (!host || !row) return;
    row.measureLayout(
      host,
      (x, y, w, h) => {
        measured.current.set(table, { digit: table, x, y, w, h });
        cells.current = [...measured.current.values()];
      },
      () => {
        /* retried on the next layout pass */
      },
    );
  }, []);

  const onHostLayout = useCallback(
    (event: LayoutChangeEvent) => {
      setSize({ w: event.nativeEvent.layout.width, h: event.nativeEvent.layout.height });
      for (const table of ALL_TABLES) measureRow(table);
    },
    [measureRow],
  );
  const onRowLayout = useCallback((table: number) => () => measureRow(table), [measureRow]);

  const getCells = useCallback(() => cells.current, []);

  // Shared by the tap gesture and VoiceOver/TalkBack's "activate" action: toggle one
  // table, never leaving nothing to practise.
  const toggle = useCallback(
    (table: number) => {
      const next = new Set(chosen);
      if (next.has(table)) next.delete(table);
      else next.add(table);
      if (next.size > 0) onSelect([...next].sort((a, b) => a - b));
    },
    [chosen, onSelect],
  );

  const onRelease = useCallback(
    (_digits: number[], kind: StrokeKind, stroke: StrokeState) => {
      // Every row the line crossed, pass-throughs included — the opposite of how an answer
      // is read, where crossing a cell on the way past must never register.
      const crossed = [...new Set(stroke.visits.map((visit) => visit.digit))];
      if (crossed.length === 0) return;
      if (kind === 'tap') {
        toggle(crossed[0]!);
        return;
      }
      onSelect(crossed.sort((a, b) => a - b));
    },
    [onSelect, toggle],
  );

  // The tile filling up before a hold opens, and the table the hold is showing.
  const [hint, setHint] = useState<number | null>(null);
  const [peek, setPeek] = useState<number | null>(null);
  // The held tile sits under the thumb, so its sum moves to the half the finger is not on.
  const [clearSide, setClearSide] = useState<'left' | 'right'>('left');
  const peekRef = useRef<number | null>(null);
  const fill = useRef(new Animated.Value(0)).current;
  const hapticsRef = useRef(haptics);
  hapticsRef.current = haptics;

  const showPeek = useCallback((table: number, point: HoldPoint) => {
    const cell = measured.current.get(table);
    if (cell) setClearSide(point.x > cell.x + cell.w / 2 ? 'left' : 'right');
    peekRef.current = table;
    setPeek(table);
  }, []);

  const hold = useMemo<HoldOptions>(
    () => ({
      delayMs: HOLD_MS,
      hintMs: HINT_MS,
      onHint: (table) => {
        fill.setValue(0);
        setHint(table);
        Animated.timing(fill, {
          toValue: 1,
          duration: HOLD_MS - HINT_MS,
          easing: Easing.linear,
          useNativeDriver: false,
        }).start();
      },
      onCancel: () => {
        fill.stopAnimation();
        setHint(null);
      },
      onStart: (table, point) => {
        fill.stopAnimation();
        setHint(null);
        showPeek(table, point);
        tapHold(hapticsRef.current);
      },
      onMove: (table, point) => {
        const switched = table !== peekRef.current;
        showPeek(table, point);
        if (switched) tapGlide(hapticsRef.current);
      },
      onEnd: () => {
        peekRef.current = null;
        setPeek(null);
      },
    }),
    [fill, showPeek],
  );

  const slash = useSlashNative({ getCells, onRelease, enabled: true, hold });
  const ink = slash.drawing ? strokePath(slash.stroke.points) : '';

  const registerRow = (table: number) => (el: HostInstance | null) => {
    if (el) rowRefs.current.set(table, el);
    else rowRefs.current.delete(table);
  };

  // theme.css: .select is a real 2-column CSS grid, where `gap` is subtracted before the
  // columns divide the space. RN's flexbox `gap` doesn't do that for percentage widths, so
  // the column width is computed explicitly the same way SlashPad sizes its cells. At a
  // fractional tablet zoom (1.125, 1.21) the row's width can be measured a hair over its real
  // width (react-native-web reports 508.5 as 509), and two halves of it plus the gap then
  // wrap every table into one column — so a tablet leaves a point spare, floored, and
  // `space-between` on the row gives it to the gap rather than to the right-hand edge.
  // A phone's widths are whole points and stay exact.
  const spare = scale === 1 ? 0 : 1;
  const colWidth = size.w > 0 ? Math.floor((size.w - metrics.gap - spare) / 2) : 150 * scale;
  // .select .row { aspect-ratio: 2/1 }, unless the four rows and their gaps would not fit
  // the height Home has left: then the rows flatten, keeping their full width.
  const fitHeight = maxHeight !== undefined ? (maxHeight - 3 * metrics.gap) / 4 : Infinity;
  const rowHeight = Math.max(MIN_ROW_HEIGHT * scale, Math.min(colWidth / 2, fitHeight));
  // .select .row { font-size: clamp(1.8rem, 9vw, 3.2rem) } — scaled off the row's own size.
  const digitFontSize = Math.min(48 * scale, Math.max(28 * scale, rowHeight * 0.55));

  return (
    <GestureDetector gesture={slash.gesture}>
      <View ref={hostRef} style={[styles.select, { gap: metrics.gap }]} onLayout={onHostLayout}>
        {ALL_TABLES.map((table) => {
          // While a table shows, selection steps aside: only the held tile is ink, so the
          // grid reads as one table rather than as a mix of products and choices.
          const on = peek !== null ? table === peek : chosen.has(table);
          const fg = on ? palette.paper : palette.ink;
          const bg = on ? palette.ink : palette.paper;
          const filling = hint === table;
          // The digit sits mid-tile, so it flips colour as the fill passes the middle.
          const digitColor = filling
            ? fill.interpolate({ inputRange: [0, 0.5, 0.501, 1], outputRange: [fg, fg, bg, bg] })
            : fg;
          return (
            <View
              key={table}
              ref={registerRow(table)}
              onLayout={onRowLayout(table)}
              style={[
                styles.row,
                {
                  width: colWidth,
                  height: rowHeight,
                  borderColor: palette.ink,
                  borderWidth: metrics.border,
                },
                on && { backgroundColor: palette.ink },
                table === peek && {
                  justifyContent: clearSide === 'left' ? 'flex-start' : 'flex-end',
                  paddingHorizontal: digitFontSize * 0.4,
                },
              ]}
              accessible
              accessibilityRole="checkbox"
              accessibilityState={{ checked: chosen.has(table) }}
              accessibilityLabel={`Table of ${table}`}
              // The row itself carries no touch responder — the slash gesture lives on the
              // parent GestureDetector — so VoiceOver/TalkBack's double-tap has nothing to
              // trigger without this: 'activate' is the name both platforms dispatch on
              // their default double-tap for an element with no onPress of its own. A held
              // finger means nothing to a screen reader, so the table is read out instead.
              accessibilityActions={[
                { name: 'activate', label: 'Toggle' },
                { name: 'showTable', label: 'Show table' },
              ]}
              onAccessibilityAction={(event) => {
                if (event.nativeEvent.actionName === 'activate') toggle(table);
                if (event.nativeEvent.actionName === 'showTable') {
                  AccessibilityInfo.announceForAccessibility(
                    tableFacts(table, new Map())
                      .map((f) => `${f.a} times ${f.b} is ${f.product}`)
                      .join(', '),
                  );
                }
              }}
            >
              {filling && (
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.fill,
                    {
                      backgroundColor: bg,
                      height: fill.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }),
                    },
                  ]}
                />
              )}
              {peek !== null ? (
                /* Two lines stacked in a tile sized by the layout, not by the text. Android
                   reserves room for accents above and below each line, and on Android 13 and
                   older scales both by the system font size: together they pushed 7 × 2 into
                   the tile's top border. Digits carry no accents, and the sizes already come
                   from the tile, so neither applies here. */
                <View style={styles.product}>
                  <Text
                    allowFontScaling={false}
                    style={[
                      styles.op,
                      { fontSize: digitFontSize * 0.4, lineHeight: digitFontSize * 0.4, color: fg, fontFamily: FONTS.black },
                    ]}
                  >
                    {peek} × {table}
                  </Text>
                  <Text
                    allowFontScaling={false}
                    style={[
                      styles.result,
                      { fontSize: digitFontSize * 0.8, lineHeight: digitFontSize * 0.8, color: fg, fontFamily: FONTS.black },
                    ]}
                  >
                    {peek * table}
                  </Text>
                </View>
              ) : (
                <>
                  <Animated.Text
                    style={[styles.times, { fontSize: digitFontSize * 0.52, color: digitColor, fontFamily: FONTS.black }]}
                  >
                    ×
                  </Animated.Text>
                  <Animated.Text style={[styles.n, { fontSize: digitFontSize, color: digitColor, fontFamily: FONTS.black }]}>
                    {table}
                  </Animated.Text>
                </>
              )}
              {/* .select .check: absolute top-right, ~0.16em inset of the row's font size. */}
              {on && peek === null && !filling && (
                <View style={[styles.check, { top: digitFontSize * 0.16, right: digitFontSize * 0.16 }]}>
                  <CheckIcon size={digitFontSize * 0.42} color={palette.paper} />
                </View>
              )}
            </View>
          );
        })}
        {/* A white line inside a black casing reads on both the paper and the filled rows. */}
        {ink && size.w > 0 && (
          <Svg style={StyleSheet.absoluteFill} width={size.w} height={size.h} pointerEvents="none">
            <Path d={ink} stroke={palette.ink} strokeWidth={22 * scale} strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <Path d={ink} stroke={palette.paper} strokeWidth={12 * scale} strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </Svg>
        )}
      </View>
    </GestureDetector>
  );
}

// Two columns, four rows: 2 3 / 4 5 / 6 7 / 8 9 — wide enough for a thumb, short enough
// that all eight tables are on screen with room left for the launch buttons.
const sheet = StyleSheet.create({
  select: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  times: { opacity: 0.7, marginRight: 4 },
  n: {},
  check: { position: 'absolute' },
  // Rises from the bottom while a hold builds up; inside the border, so `overflow` stays default.
  fill: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  // The operation above, the result below and larger: it is what the child is looking up.
  product: { alignItems: 'center', justifyContent: 'center' },
  result: { includeFontPadding: false },
  op: { opacity: 0.85, marginBottom: 6, includeFontPadding: false },
});
