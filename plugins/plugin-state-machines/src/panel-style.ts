// The State tab's look. A plugin brings its own styles: they are added to
// the page once, the first time the panel is opened. Colours and sizes are
// the app's theme tokens (CSS custom properties), so the panel follows
// light and dark mode with no work here.
export const STATE_PANEL_STYLE_ID = 'mumo-state-machines-style'

export function ensureStatePanelStyle(doc: Document): void {
  if (doc.getElementById(STATE_PANEL_STYLE_ID)) return
  const style = doc.createElement('style')
  style.id = STATE_PANEL_STYLE_ID
  style.textContent = STATE_PANEL_CSS
  doc.head.appendChild(style)
}

const STATE_PANEL_CSS = `
.machines-panel { padding: 8px 10px; font-size: var(--font-sm); }
.machines-panel .machines-head {
  margin: 12px 0 4px; font-size: var(--font-2xs); font-weight: 600;
  text-transform: uppercase; letter-spacing: .05em; color: var(--color-text-muted);
}
/* live now-view pinned while the transition log scrolls underneath */
.machines-panel .machines-now {
  position: sticky; top: 0; z-index: 1;
  background: var(--color-bg-3);
  padding-bottom: 8px; border-bottom: 1px solid var(--color-border);
}
.machines-panel table.machines-state { width: 100%; border-collapse: collapse; }
.machines-panel table.machines-state td {
  padding: 2px 6px; font-size: var(--font-sm); vertical-align: baseline;
}
.machines-panel table.machines-state td.k {
  color: var(--color-text-muted); width: 9em; font-family: inherit;
}
.machines-panel table.machines-state td.v {
  font-family: var(--font-logic);
  font-variant-numeric: tabular-nums; color: var(--color-text-1);
}
.machines-panel .machines-empty { color: var(--color-text-muted); font-size: var(--font-sm); }

/* transition log — stopwatch time | actor | event | state change */
.machines-panel table.machines-log { width: 100%; border-collapse: collapse; }
.machines-panel table.machines-log td {
  padding: 2px 5px; font-size: var(--font-xs); vertical-align: baseline;
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 55%, transparent);
}
/* Episode summary rows carry the shading (zebra striping would desync
 * around collapsed detail rows); raw detail rows indent under them. */
.machines-panel table.machines-log tr.episode td {
  background: color-mix(in srgb, var(--color-bg-4) 40%, transparent);
}
.machines-panel table.machines-log tr.detail td.t { padding-left: 16px; }
.machines-panel table.machines-log tr.detail td { color: var(--color-text-muted); }
/* The transition that produced the CURRENT state (latest at/before the
 * playhead) — the timeline's selection yellow (#FFD400, its keyframe
 * highlight), toned down to a wash so text stays readable. Declared
 * after the .episode background so it wins on episode rows too. */
.machines-panel table.machines-log tr.current td {
  background: color-mix(in srgb, #ffd400 28%, transparent);
}
.machines-panel table.machines-log td.t {
  width: 3.8em; text-align: right; color: var(--color-text-muted);
  font-family: var(--font-logic); font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.machines-panel table.machines-log td.who {
  width: 3.2em; font-weight: 600; color: var(--color-primary);
  font-size: var(--font-2xs); letter-spacing: .02em;
}
.machines-panel table.machines-log td.k { width: auto; color: var(--color-text-2); white-space: nowrap; }
.machines-panel table.machines-log td.v {
  font-family: var(--font-logic);
  font-variant-numeric: tabular-nums; color: var(--color-text-1); text-align: right;
}
.machines-panel tr.seekable, .machines-panel tr.disclosable { cursor: pointer; }
.machines-panel tr.seekable:hover td, .machines-panel tr.disclosable:hover td {
  background: var(--color-bg-menu-hover);
}
/* Timestamps are THE seek affordance — same visual grammar as the
 * timeline's timecode readout (.tl-timecode-frame: monospace, 600,
 * text-2) and the Logic panel's clickable times. */
.machines-panel button.log-time {
  background: none; border: none; padding: 0; cursor: pointer;
  font-family: var(--font-logic); font-size: inherit;
  font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: 0.03em;
  color: var(--color-text-2); white-space: nowrap;
}
.machines-panel button.log-time:hover {
  color: var(--color-primary); text-decoration: underline;
}

/* Current-state value: click to pin an observed value at the playhead. */
.machines-panel button.machines-pin {
  background: none; border: none; border-bottom: 1px dotted transparent; padding: 0; cursor: text;
  font: inherit; color: inherit; text-align: left; min-width: 2em;
}
.machines-panel button.machines-pin:hover { border-bottom-color: var(--color-text-muted); }
.machines-panel input.machines-pin-input { font: inherit; width: 100%; box-sizing: border-box; padding: 0 2px; }
.machines-panel input.machines-pin-input.rejected { outline: 1px solid var(--color-danger); }
.machines-panel button.machines-unpin {
  background: none; border: none; padding: 0 2px; cursor: pointer; font: inherit;
  color: var(--color-text-muted); opacity: 0;
}
.machines-panel tr:hover button.machines-unpin { opacity: 1; }
.machines-panel button.machines-unpin:hover { color: var(--color-danger-text); }

/* Record form: one row per action the machines respond to. */
.machines-panel .machines-record { margin-bottom: 8px; }
.machines-panel form.machines-record-row { display: flex; gap: 4px; align-items: center; margin: 2px 0; }
.machines-panel form.machines-record-row button {
  flex: none; background: none; border: none; padding: 0; cursor: pointer;
  font: 12px var(--font-logic); color: var(--color-text-2);
}
.machines-panel form.machines-record-row button:hover { color: var(--color-primary); }
.machines-panel form.machines-record-row input { flex: 1; min-width: 0; max-width: 9em; font: inherit; padding: 0 3px; }
.machines-panel form.machines-record-row input.rejected { outline: 1px solid var(--color-danger); }

/* Collapsible "current state" section toggle. */
.machines-panel .machines-section-toggle {
  background: none; border: none; padding: 2px 0; margin: 0; cursor: pointer;
  font: inherit; font-size: var(--font-2xs); text-transform: uppercase; letter-spacing: .04em;
  color: var(--color-text-muted); display: block; width: 100%; text-align: left;
}
.machines-panel .machines-section-toggle:hover { color: var(--color-text-1); }
`
