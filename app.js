"use strict";

const PPQ = Music.PPQ;
// This grid's name on the clipboard the grids share.
const GRID_ID = "protein";
const BAR = PPQ * 4;
const SLOTS = 16;
const SCHEDULE_AHEAD_MS = 150;
const CHUNK_PULSES = 10; // Must divide CLOCK_PULSES.
const CLOCK_PULSES = PPQ / 24;
const VELOCITY_STEPS = [1.0, 0.7, 0.4];
const DRAG_THRESHOLD_PX = 4; // A press that moves less than this counts as a click.
const FINE_DIVISIONS = 8; // Resizing moves in eighths of a step, or quarters when steps are narrow.
const NARROW_STEP_PX = 32;
const MIN_CELL_PX = 14; // Below this, steps are too small to click reliably.
const DENSE_CELL_PX = 22;
const DEFAULT_CHANNEL = 0; // Channel 1.
const CC_ALL_SOUND_OFF = 120;
const CC_ALL_NOTES_OFF = 123;
const STORE_KEY = "protein-grid";

const $ = (id) => document.getElementById(id);

const state = {
  root: 0,
  scale: "minor",
  moveNotes: true,
  slots: Array.from({ length: SLOTS }, () => ({ bars: 4, notes: [] })),
  current: 0,
  queued: null,
  bpm: 120,
  channel: DEFAULT_CHANNEL,
  chord: "note",
  newLength: "off",
  lowOctave: 3,
  span: 2,
  showAll: false,
  keyOff: false, // No key: every note shows, and nothing is marked as in or out of it.
  baseResolution: 240,
  triplets: false,
  resolution: 240,
  view: "grid",
  layer: "A",
  sounds: [],
  values: {},
  mappings: {},
  mapping: null,
  reading: null,
  dump: null,
  teach: null,
  capture: null, // While capturing presets: see toggleCapture.
  readMap: null,
  librarySearch: "",
  favouritesOnly: false, // The Sound library shows only favourites.
  sendWarned: false,
  page: 0,
  pageBars: 1,
  windowStart: 0,
  windowSpan: 0,
  undo: [],
  redo: [],
  chain: "",
  chainOn: false,
  chainPos: 0,
  showLane: false,
  laneParam: "filter.cutoff",
  laneDraw: null,
  selection: null,
  selecting: null,
  clipboard: null,
  varyOriginal: null,
  varyLatest: null,
  editor: null,
  paint: null,
  lengthDrag: null,
  barsQueued: false,
  midi: null,
  output: null,
  input: null,
  playing: false,
  nextPulse: 0,
  nextTime: 0,
  saveTimer: null,
};

const slot = () => state.slots[state.current];
const lengthPulses = (item = slot()) => item.bars * BAR;
const notes = () => slot().notes;
const lowNote = () => (state.lowOctave + 1) * 12;

function setStatus(message, isError = false) {
  $("status").textContent = message;
  $("status").title = message;
  $("status").classList.toggle("error", isError);
}

/* ---------- Saving in this browser ---------- */

function saveSoon() {
  window.clearTimeout(state.saveTimer);
  state.saveTimer = window.setTimeout(() => {
    const saved = {};
    for (const key of ["root", "scale", "moveNotes", "slots", "current", "bpm", "channel", "chord",
      "newLength", "lowOctave", "span", "showAll", "keyOff", "baseResolution", "triplets", "view", "layer", "sounds", "mappings",
      "favouritesOnly", "chain", "chainOn", "showLane", "laneParam", "readMap"]) {
      saved[key] = state[key];
    }
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(saved));
    } catch (error) {
      setStatus("Couldn't save in this browser. Export your patterns to keep them.", true);
    }
  }, 300);
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (saved && Array.isArray(saved.slots) && saved.slots.length === SLOTS) {
      Object.assign(state, saved);
      state.resolution = state.triplets ? (state.baseResolution * 2) / 3 : state.baseResolution;
      if (!["A", "B", "C", "D"].includes(state.layer)) state.layer = "A";
      shareEffects();
    }
  } catch (error) {
    // A missing or unreadable save just means starting fresh.
  }
}

/* ---------- Key ---------- */

// The key the grid and its tools follow. With the key off, that's every note.
const keyRoot = () => (state.keyOff ? 0 : state.root);
const keyScale = () => (state.keyOff ? "chromatic" : state.scale);
const currentKeyName = () => `${Music.NOTE_NAMES[state.root]} ${Music.SCALES[state.scale].name.toLowerCase()}`;

// Turns the key off or back on. Notes stay where they are either way.
function setKeyOff(off) {
  if (off === state.keyOff) return;
  closeNoteEditor({ restoreFocus: false });
  state.keyOff = off;
  renderAll();
  saveSoon();
  setStatus(off ? "Key off. The grid shows every note, and notes stay where they are." : `Key: ${currentKeyName()}. Notes weren't moved.`);
}

function setKey(root, scale) {
  if (state.keyOff) {
    // Turning the key on snaps each note to the nearest one in the key, without moving
    // the pattern to another root, so imported notes fall into place.
    closeNoteEditor({ restoreFocus: false });
    remember();
    if (state.moveNotes) {
      for (const item of state.slots) item.notes = Music.mapNotes(item.notes, root, "chromatic", root, scale);
    }
    state.root = root;
    state.scale = scale;
    state.keyOff = false;
    renderAll();
    saveSoon();
    setStatus(state.moveNotes ? `Key: ${currentKeyName()}. Notes moved to the nearest notes in the key.` : `Key: ${currentKeyName()}. Notes weren't moved.`);
    return;
  }
  if (root === state.root && scale === state.scale) return;
  closeNoteEditor({ restoreFocus: false });
  remember();
  if (state.moveNotes) {
    for (const item of state.slots) {
      item.notes = Music.mapNotes(item.notes, state.root, state.scale, root, scale);
    }
  }
  state.root = root;
  state.scale = scale;
  renderAll();
  saveSoon();
  const name = `${Music.NOTE_NAMES[root]} ${Music.SCALES[scale].name.toLowerCase()}`;
  setStatus(state.moveNotes ? `Key: ${name}. Patterns moved to the new key.` : `Key: ${name}. Notes weren't moved.`);
}

function renderKey() {
  $("root").value = state.keyOff ? "off" : String(state.root);
  $("scale").value = state.keyOff ? "off" : state.scale;
  $("move-notes").checked = state.moveNotes;
  $("generate").disabled = state.keyOff;
  $("generate").title = state.keyOff
    ? "Choose a key to generate a pattern, as ideas are written in a key"
    : "Replaces this pattern with a new one in the key. Undo brings the old one back.";
}

// Rows from high to low. Notes already in the pattern are never hidden.
function rowNotes() {
  const low = lowNote();
  const high = low + state.span * 12;
  const rows = new Set(state.showAll || state.keyOff
    ? Array.from({ length: high - low + 1 }, (_, i) => low + i)
    : Music.notesInKey(state.root, state.scale, low, high));
  for (const item of notes()) rows.add(item.note);
  return [...rows].sort((a, b) => b - a);
}

/* ---------- Patterns ---------- */

function renderSlots() {
  const nodes = [];
  for (let index = 0; index < SLOTS; index += 1) {
    const count = state.slots[index].notes.length;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "slot";
    button.textContent = String(index + 1);
    const named = state.slots[index].name;
    if (named) button.title = named;
    button.classList.toggle("has-pattern", count > 0);
    button.classList.toggle("queued", index === state.queued);
    button.setAttribute("aria-current", String(index === state.current));
    button.setAttribute("aria-label", `Pattern ${index + 1}, ${count ? `${count} notes` : "empty"}`);
    button.addEventListener("click", () => selectSlot(index));
    nodes.push(button);
  }
  $("slots").replaceChildren(...nodes);
}

function selectSlot(index) {
  if (index === state.current) {
    state.queued = null;
    renderSlots();
  } else if (state.playing) {
    state.queued = index;
    renderSlots();
    setStatus(`Pattern ${index + 1} starts at the end of this loop.`);
  } else {
    switchTo(index);
  }
}

// A pattern with a sound sends it as it starts. Without one, the sound stays as it is.
function switchTo(index) {
  restoreAfterMotions();
  state.current = index;
  state.queued = null;
  state.page = 0;
  renderAll();
  saveSoon();
  sendPatternSound();
}

/* ---------- A sound for each pattern ---------- */

// The pattern keeps its own copy of the settings, so changing the saved sound or
// library doesn't change the pattern. Only mapped settings can be sent.
function sendPatternSound() {
  const sound = slot().sound;
  if (!sound || !state.output) return;
  applySound(onLayer(sound.values));
}

const sameValues = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

// Library sounds can be chosen once Teach reading has found where settings are in a sound.
function libraryValues(item) {
  if (!state.readMap) return null;
  try {
    const [messages] = ProteinLibrary.split(item.bytes);
    const values = ProteinDump.read(ProteinDump.parse(messages).values, state.readMap.map, state.readMap.fx);
    return Object.keys(values).length ? values : null;
  } catch {
    return null;
  }
}

function renderPatternSound() {
  const select = $("pattern-sound");
  if (!select) return;
  const sound = slot().sound;
  const options = [new Option("Whatever's loaded", "")];
  let chosen = sound ? "kept" : "";
  const saved = document.createElement("optgroup");
  saved.label = "Saved sounds";
  for (const [index, item] of state.sounds.entries()) {
    saved.append(new Option(item.name, `saved:${index}`));
    if (sound && chosen === "kept" && sound.from === "saved" && item.name === sound.name && sameValues(item.values, sound.values)) chosen = `saved:${index}`;
  }
  const items = library.status === "ready" && state.readMap ? library.items : [];
  const fromLibrary = document.createElement("optgroup");
  fromLibrary.label = "Sound library";
  for (const [index, item] of items.entries()) {
    fromLibrary.append(new Option(item.name, `lib:${index}`));
    if (sound && chosen === "kept" && sound.from === "library" && item.name === sound.name) chosen = `lib:${index}`;
  }
  if (chosen === "kept") options.push(new Option(`${sound.name} (kept with the pattern)`, "kept"));
  select.replaceChildren(...options);
  if (state.sounds.length) select.append(saved);
  if (items.length) select.append(fromLibrary);
  select.value = chosen;
  select.title = sound ? `Pattern ${state.current + 1} plays with "${sound.name}"` : `Pattern ${state.current + 1} plays with whatever sound is loaded`;
}

function choosePatternSound(value) {
  if (value === "kept") return;
  if (value === "") {
    slot().sound = null;
    setStatus(`Pattern ${state.current + 1} now plays with whatever sound is loaded.`);
  } else {
    const [kind, index] = value.split(":");
    let sound = null;
    if (kind === "saved" && state.sounds[Number(index)]) {
      const item = state.sounds[Number(index)];
      sound = { from: "saved", name: item.name, values: { ...item.values } };
    } else if (kind === "lib" && library.items[Number(index)]) {
      const item = library.items[Number(index)];
      const values = libraryValues(item);
      if (!values) {
        setStatus(`No settings could be read from "${item.name}". Map some settings on the Synth tab and click Teach reading, then try again.`, true);
        renderPatternSound();
        return;
      }
      sound = { from: "library", name: item.name, values };
    }
    if (!sound) return;
    slot().sound = sound;
    const mapped = Object.keys(sound.values).filter((id) => state.mappings[layerKey(id)] !== undefined).length;
    const total = Object.keys(sound.values).length;
    const partly = mapped < total ? ` ${total - mapped} of its ${total} settings aren't mapped on layer ${state.layer}, so they aren't sent.` : "";
    setStatus(`Pattern ${state.current + 1} now plays with "${sound.name}".${partly}${state.output ? "" : " No MIDI output is connected yet."}`, !state.output);
    sendPatternSound();
  }
  renderPatternSound();
  saveSoon();
}

function duplicatePattern() {
  const target = state.slots.findIndex((item) => !item.notes.length);
  if (target < 0) {
    setStatus("All 16 patterns are in use. Clear one first.", true);
    return;
  }
  stop();
  remember();
  state.slots[target] = JSON.parse(JSON.stringify(slot()));
  // The copy is a new pattern, so it doesn't save over the original's file.
  state.slots[target].fileKey = null;
  delete state.slots[target].saved;
  if (state.slots[target].name) state.slots[target].name = `${state.slots[target].name} copy`;
  switchTo(target);
  setStatus(`Copied to pattern ${target + 1}.`);
}

function generatePattern() {
  if (state.keyOff) {
    setStatus("Choose a key first. Ideas are written in a key.", true);
    return;
  }
  remember();
  const kind = $("generator").value;
  const low = kind === "bassline" ? lowNote() : lowNote() + 12;
  slot().notes = Music.generate(kind, {
    root: state.root, scale: state.scale, low, lengthTicks: lengthPulses(),
  });
  renderGrid();
  renderChrome();
  saveSoon();
  const hint = kind === "chords" ? " Set Polyphony to Poly on the VOICE tab to hear full chords." : "";
  setStatus(`New ${Music.GENERATORS[kind].toLowerCase()} in the key. Generate again for another, or Undo.${hint}`);
}

function shiftOctave(octaves) {
  if (!notes().length) {
    setStatus("This pattern has no notes to move.", true);
    return;
  }
  const moved = Music.shiftOctaves(notes(), octaves);
  if (!moved) {
    setStatus(`Can't move ${octaves > 0 ? "up" : "down"} an octave, as the notes would go past the MIDI range.`, true);
    return;
  }
  closeNoteEditor({ restoreFocus: false });
  remember();
  slot().notes = moved;
  // The view only follows once the notes leave it.
  const pitches = moved.map((n) => n.note);
  if (Math.min(...pitches) < lowNote() || Math.max(...pitches) > lowNote() + state.span * 12) {
    state.lowOctave = Math.max(1, Math.min(6, state.lowOctave + octaves));
    $("octave").value = String(state.lowOctave);
  }
  renderGrid();
  renderChrome();
  saveSoon();
  setStatus(`Moved pattern ${state.current + 1} ${octaves > 0 ? "up" : "down"} an octave.`);
}

function shiftInScale(steps) {
  if (!notes().length) {
    setStatus("This pattern has no notes to move.", true);
    return;
  }
  const moved = Music.shiftInScale(notes(), steps, keyRoot(), keyScale());
  if (!moved) {
    setStatus("Can't move further, as the notes would go past the MIDI range.", true);
    return;
  }
  closeNoteEditor({ restoreFocus: false });
  remember();
  slot().notes = moved;
  renderGrid();
  renderChrome();
  saveSoon();
  setStatus(`Moved pattern ${state.current + 1} ${steps > 0 ? "up" : "down"} a step in the scale.`);
}

// Moves the whole pattern a step in time, wrapping around, along with its knob movements.
function shiftInTime(direction) {
  const lanes = lanesFor();
  if (!notes().length && !(lanes && Object.keys(lanes).length)) {
    setStatus("This pattern is empty.", true);
    return;
  }
  closeNoteEditor({ restoreFocus: false });
  remember();
  const by = direction * state.resolution;
  const length = lengthPulses();
  slot().notes = Music.rotateNotes(notes(), by, length);
  if (lanes && Object.keys(lanes).length) {
    for (const [cc, points] of Object.entries(editableLanes())) {
      slot().lanes[cc] = points.map((point) => ({
        ...point,
        time: (Math.round((((point.time + by) % length + length) % length) / MOTION_TICKS) * MOTION_TICKS) % length,
      })).sort((a, b) => a.time - b.time);
    }
  }
  renderGrid();
  renderChrome();
  saveSoon();
  setStatus(`Moved pattern ${state.current + 1} ${direction > 0 ? "later" : "earlier"} by one step.`);
}

/* ---------- Selecting steps, copy and paste ---------- */

function updateSelectionMarks() {
  const range = state.selection;
  document.querySelectorAll(".cell, .step-number[data-time]").forEach((node) => {
    const time = Number(node.dataset.time);
    node.classList.toggle("selected", Boolean(range) && time >= range.start && time < range.end);
  });
}

function selectSteps(from, to) {
  const start = Math.min(from, to);
  state.selection = { start, end: Math.max(from, to) + state.resolution };
  updateSelectionMarks();
}

function clearSelection() {
  state.selection = null;
  updateSelectionMarks();
}

function copySelection() {
  // With no steps chosen, the whole pattern is copied.
  const range = state.selection || { start: 0, end: lengthPulses() };
  const copied = notes().filter((n) => n.time >= range.start && n.time < range.end);
  state.clipboard = { span: range.end - range.start, notes: copied.map((n) => ({ ...n, time: n.time - range.start })) };
  // Kept for the other grids too, so it can be pasted into S-1, TD-3, Bass Station or Protein Grid.
  PatternClipboard.write(GRID_ID, state.clipboard.span, state.clipboard.notes, { triplet: state.triplets });
  $("paste").disabled = false;
  const count = `${copied.length} ${copied.length === 1 ? "note" : "notes"}`;
  setStatus(state.selection
    ? `Copied ${count}. Choose where it goes with the step numbers, then click Paste, here or in another grid.`
    : `Copied pattern ${state.current + 1}, ${count}. Paste it into another pattern here or in another grid.`);
}

// Replaces what's in the steps it lands on, in this pattern or another.
// With no step chosen, it goes at the start of the pattern. What was copied last in any of
// the grids is pasted; a TD-3's accents and slides aren't kept, as these grids don't have them.
function pasteClipboard() {
  const clip = PatternClipboard.read() || state.clipboard;
  if (!clip) return;
  closeNoteEditor({ restoreFocus: false });
  remember();
  const start = state.selection ? state.selection.start : 0;
  // A pattern in triplet steps, like a TD-3's in triplet mode, shows in triplets here too, so
  // its notes sit on the grid's steps, and the grid goes back to straight steps for one that isn't.
  const steps = clip.triplet !== state.triplets ? ` The grid is now in ${clip.triplet ? "triplet" : "straight"} steps, to match.` : "";
  if (steps) {
    state.triplets = clip.triplet;
    state.resolution = clip.triplet ? (state.baseResolution * 2) / 3 : state.baseResolution;
    renderStepControls();
  }
  // The pattern gets more bars if what's pasted runs past its end, up to the most it can have.
  const needed = IMPORT_BARS.find((count) => start + clip.span <= count * BAR) ?? IMPORT_BARS.at(-1);
  const grown = needed > slot().bars ? ` The pattern is now ${needed} bars long, to fit it.` : "";
  if (grown) {
    slot().bars = needed;
    renderBarsOptions();
  }
  const length = lengthPulses();
  const end = Math.min(start + clip.span, length);
  const pasted = clip.notes
    .map(({ accent, slide, ...n }) => ({ probability: 100, ...n, time: n.time + start }))
    .filter((n) => n.time < length)
    .map((n) => ({ ...n, length: Math.min(n.length, length - n.time) }));
  slot().notes = [...notes().filter((n) => n.time < start || n.time >= end), ...pasted]
    .sort((a, b) => a.time - b.time || a.note - b.note);
  state.selection = { start, end };
  renderGrid();
  renderChrome();
  saveSoon();
  const from = clip.from && clip.from !== GRID_ID ? ` from ${PatternClipboard.sourceName(clip)}` : "";
  const cut = start + clip.span > length ? " It's longer than the pattern, so the end was left off." : "";
  setStatus(`Pasted ${pasted.length} ${pasted.length === 1 ? "note" : "notes"}${from}. Undo takes it back.${grown}${steps}${cut}`);
}

// Sets velocity on the chosen steps, or the whole pattern if none are chosen.
function setBulkVelocity() {
  const value = Number($("bulk-velocity").value);
  if (!Number.isInteger(value) || value < 1 || value > 127) {
    setStatus("Velocity goes from 1 to 127.", true);
    return;
  }
  const range = state.selection;
  const targets = range ? notes().filter((n) => n.time >= range.start && n.time < range.end) : notes();
  if (!targets.length) {
    setStatus(range ? "There are no notes in the chosen steps." : "This pattern has no notes.", true);
    return;
  }
  remember();
  targets.forEach((n) => { n.velocity = value / 127; });
  document.querySelectorAll(".cell").forEach(paintCell);
  renderChrome();
  saveSoon();
  setStatus(`Set ${targets.length} ${targets.length === 1 ? "note" : "notes"} to velocity ${value}.`);
}

/* ---------- Undo ---------- */

// The state that Undo and Redo bring back.
function snapshot() {
  return {
    json: JSON.stringify({ root: state.root, scale: state.scale, keyOff: state.keyOff, slots: state.slots, current: state.current, bpm: state.bpm }),
  };
}

function remember() {
  state.undo.push(snapshot());
  if (state.undo.length > 100) state.undo.shift();
  state.redo = [];
  renderUndo();
}

function renderUndo() {
  $("undo").disabled = state.undo.length === 0;
  $("redo").disabled = state.redo.length === 0;
}

const undo = () => stepHistory(state.undo, state.redo);
const redo = () => stepHistory(state.redo, state.undo);

// Brings back the last state from one list, keeping the current one in the other.
function stepHistory(from, to) {
  const last = from.pop();
  if (!last) return;
  to.push(snapshot());
  closeNoteEditor({ restoreFocus: false });
  Object.assign(state, JSON.parse(last.json));
  renderAll();
  if (state.playing) announceTempo();
  saveSoon();
  renderUndo();
}

/* ---------- Rendering the grid ---------- */

function gridWidthForSteps() {
  const wrap = $("grid-wrap");
  const style = getComputedStyle(wrap);
  const label = document.querySelector(".note-label");
  return wrap.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    - (label ? label.offsetWidth : 76);
}

// Everything fits on one page, until steps would be too small to click.
function updatePaging() {
  const totalBars = Math.ceil(slot().bars);
  const stepsPerBar = BAR / state.resolution;
  const available = gridWidthForSteps();
  let pageBars = totalBars;
  while (pageBars > 1 && available / (pageBars * stepsPerBar) < MIN_CELL_PX) {
    pageBars = Math.ceil(pageBars / 2);
  }
  state.pageBars = pageBars;
  const pages = Math.ceil(totalBars / pageBars);
  state.page = Math.min(state.page, pages - 1);
  $("pager").hidden = pages <= 1;
  const first = state.page * pageBars + 1;
  const last = Math.min(first + pageBars - 1, totalBars);
  $("page-label").textContent = first === last
    ? `Bar ${first} of ${totalBars}` : `Bars ${first}-${last} of ${totalBars}`;
  $("page-prev").disabled = state.page === 0;
  $("page-next").disabled = state.page >= pages - 1;
}

function goToPage(page) {
  state.page = page;
  renderGrid();
}

function renderGrid() {
  closeNoteEditor({ restoreFocus: false });
  const grid = $("grid");
  updatePaging();
  const windowStart = state.page * state.pageBars * BAR;
  const windowEnd = Math.min(windowStart + state.pageBars * BAR, lengthPulses());
  const stepCount = Math.ceil((windowEnd - windowStart) / state.resolution);
  state.windowStart = windowStart;
  state.windowSpan = stepCount * state.resolution;
  const rows = rowNotes();
  grid.style.gridTemplateColumns = `var(--label-width) repeat(${stepCount}, minmax(0, 1fr))`;
  grid.style.gridTemplateRows = `20px repeat(${rows.length}, minmax(14px, 1fr))`;
  const dense = gridWidthForSteps() / stepCount < DENSE_CELL_PX;
  grid.classList.toggle("dense", dense);
  grid.style.setProperty("--grid-gap", dense ? "1px" : "2px");

  const nodes = [];
  const corner = document.createElement("div");
  corner.className = "corner";
  nodes.push(corner);
  for (let step = 0; step < stepCount; step += 1) {
    const time = windowStart + step * state.resolution;
    const label = document.createElement("div");
    label.className = "step-number";
    label.dataset.time = String(time);
    label.title = "Click or drag to choose steps for Copy, Paste and Velocity";
    if (time % BAR === 0) {
      label.classList.add("bar-start");
      label.textContent = String(time / BAR + 1);
    } else if (time % PPQ === 0) {
      label.textContent = String((time % BAR) / PPQ + 1);
    }
    nodes.push(label);
  }

  for (const note of rows) {
    const isRoot = !state.keyOff && (note - state.root) % 12 === 0;
    const label = document.createElement("button");
    label.type = "button";
    label.className = "note-label";
    label.textContent = Music.noteName(note);
    label.classList.toggle("root", isRoot);
    const fits = state.keyOff || Music.inKey(note, state.root, state.scale);
    label.classList.toggle("out-of-key", !fits);
    label.title = fits ? `Note ${note}. Click to hear it.` : `Note ${note}, outside the key. Click to hear it.`;
    holdNoteOn(label, note);
    nodes.push(label);
    for (let step = 0; step < stepCount; step += 1) {
      const time = windowStart + step * state.resolution;
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "cell";
      cell.dataset.note = String(note);
      cell.dataset.time = String(time);
      if (Math.floor(time / PPQ) % 2 === 0) cell.classList.add("beat");
      if (time % BAR === 0) cell.classList.add("bar-start");
      if (isRoot) cell.classList.add("root-row");
      nodes.push(cell);
    }
  }
  grid.replaceChildren(...nodes);
  document.querySelectorAll(".cell").forEach(paintCell);
  renderNoteBars();
  updateSelectionMarks();
  renderLane();
}

function notesInCell(note, time) {
  return notes().filter((n) => n.note === note && n.time >= time && n.time < time + state.resolution);
}

const cellElement = (note, time) =>
  document.querySelector(`.cell[data-note="${note}"][data-time="${time}"]`);

function paintCell(cell) {
  const time = Number(cell.dataset.time);
  const note = Number(cell.dataset.note);
  const found = notesInCell(note, time);
  const on = found.length > 0;
  queueNoteBars();
  cell.classList.toggle("on", on);
  cell.classList.toggle("chance", found.some((n) => (n.probability ?? 100) < 100));
  cell.setAttribute("aria-pressed", String(on));
  cell.setAttribute("aria-label", `${Music.noteName(note)}, pulse ${time}${on ? ", on" : ""}`);
  if (on) {
    const loudest = Math.max(...found.map((n) => n.velocity));
    cell.style.setProperty("--velocity", String(0.3 + 0.7 * loudest));
  } else {
    cell.style.removeProperty("--velocity");
  }
}

function queueNoteBars() {
  if (state.barsQueued) return;
  state.barsQueued = true;
  requestAnimationFrame(() => {
    state.barsQueued = false;
    renderNoteBars();
  });
}

function renderNoteBars() {
  document.querySelectorAll(".note-bar").forEach((bar) => bar.remove());
  document.querySelectorAll(".cell.has-bar").forEach((cell) => cell.classList.remove("has-bar"));
  const start = state.windowStart;
  const end = start + state.windowSpan;
  const PATTERN_END = lengthPulses();
  for (const note of notes()) {
    const noteEnd = note.time + note.length;
    // The part of a note that crosses the pattern's end, drawn at its start.
    const overflow = noteEnd - PATTERN_END;
    if (overflow > 0 && overflow > start && 0 < end) {
      const tailStart = Math.max(0, start);
      const tailCell = cellElement(note.note, Math.floor(tailStart / state.resolution) * state.resolution);
      if (tailCell) {
        const tailSteps = (Math.min(overflow, end) - tailStart) / state.resolution;
        const tailBar = document.createElement("span");
        tailBar.className = "note-bar wrapped";
        tailBar.title = "The end of a note that starts near the end of the pattern";
        tailBar.style.setProperty("--steps", String(tailSteps));
        tailBar.style.setProperty("--gaps", String(Math.max(0, Math.ceil(tailSteps) - 1)));
        tailBar.style.left = `${((tailStart - Math.floor(tailStart / state.resolution) * state.resolution) / state.resolution) * 100}%`;
        tailBar.style.setProperty("--velocity", String(0.3 + 0.7 * note.velocity));
        tailCell.append(tailBar);
      }
    }
    if (noteEnd <= start || note.time >= end) continue;
    const cellTime = Math.floor(note.time / state.resolution) * state.resolution;
    const anchorTime = Math.max(cellTime, start);
    const cell = cellElement(note.note, anchorTime);
    if (!cell) continue;
    const barStart = Math.max(note.time, start);
    const barEnd = Math.min(noteEnd, end);
    const steps = (barEnd - barStart) / state.resolution;
    const bar = document.createElement("span");
    bar.className = "note-bar";
    bar.style.setProperty("--steps", String(steps));
    bar.style.setProperty("--gaps", String(Math.max(0, Math.ceil(steps) - 1)));
    bar.style.left = `${((barStart - anchorTime) / state.resolution) * 100}%`;
    bar.style.setProperty("--velocity", String(0.3 + 0.7 * note.velocity));
    if (note.substep && note.time === barStart) {
      const mark = document.createElement("span");
      mark.className = "note-sub";
      mark.textContent = Music.SUB_STEPS[note.substep];
      bar.classList.add("sub");
      bar.append(mark);
    }
    // Its start, when the note begins on this page.
    if (note.time === barStart) {
      const startHandle = document.createElement("span");
      startHandle.className = "note-handle note-start";
      startHandle.title = "Drag to change where this note starts. Its end stays put. Hold Alt for finer control.";
      bar.append(startHandle);
    }
    // A note running past this page can't be resized from here.
    if (noteEnd <= end) {
      const handle = document.createElement("span");
      handle.className = "note-handle";
      handle.title = "Drag to change where this note ends. Hold Alt for finer control.";
      bar.append(handle);
    }
    cell.append(bar);
    if (note.time === barStart) cell.classList.add("has-bar");
  }
}

function renderStepControls() {
  for (const button of $("steps").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(Number(button.dataset.value) === state.baseResolution));
  }
  $("triplets").setAttribute("aria-pressed", String(state.triplets));
  for (const button of $("chords").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.value === state.chord));
  }
}

function renderChrome() {
  renderUndo();
  renderSlots();
  renderPatternName();
  renderPatternSound();
}

// Imported or restored patterns can be any number of steps, such as 6 or 12.
function renderBarsOptions() {
  const select = $("bars");
  const value = String(slot().bars);
  select.querySelector("[data-custom]")?.remove();
  if (![...select.options].some((option) => option.value === value)) {
    const option = new Option(`${slot().bars * 16} steps`, value);
    option.dataset.custom = "true";
    select.append(option);
  }
  select.value = value;
}

function renderAll() {
  renderKey();
  renderStepControls();
  renderBarsOptions();
  $("bpm").value = state.bpm;
  $("new-length").value = state.newLength;
  $("octave").value = String(state.lowOctave);
  $("span").value = String(state.span);
  $("show-all").checked = state.showAll;
  $("channel").value = String(state.channel + 1);
  renderGrid();
  renderChrome();
}

/* ---------- Editing ---------- */

function setSteps(baseResolution, triplets) {
  state.baseResolution = baseResolution;
  state.triplets = triplets;
  state.resolution = triplets ? (baseResolution * 2) / 3 : baseResolution;
  renderStepControls();
  renderGrid();
  saveSoon();
}

function setBars(bars) {
  remember();
  slot().bars = bars;
  const length = lengthPulses();
  slot().notes = notes()
    .filter((n) => n.time < length)
    .map((n) => ({ ...n, length: Math.min(n.length, length - n.time) }));
  if (slot().lanes) {
    for (const [cc, points] of Object.entries(slot().lanes)) slot().lanes[cc] = points.filter((point) => point.time < length);
  }
  if (state.nextPulse >= length) state.nextPulse = 0;
  renderGrid();
  renderChrome();
  saveSoon();
}

function newNoteLength(time) {
  const lengths = { off: state.resolution, step: state.resolution, beat: PPQ, bar: BAR };
  return Math.min(lengths[state.newLength], lengthPulses() - time);
}

// Adds the note, or the chord built on it, and returns what was added.
function addNotes(note, time) {
  const added = [];
  for (const value of Music.chordNotes(note, state.chord, keyRoot(), keyScale())) {
    if (notesInCell(value, time).length) continue;
    const item = { time, note: value, velocity: 1, length: newNoteLength(time), probability: 100 };
    notes().push(item);
    added.push(item);
  }
  notes().sort((a, b) => a.time - b.time || a.note - b.note);
  return added;
}

function repaintFor(items) {
  for (const item of items) {
    const time = Math.floor(item.time / state.resolution) * state.resolution;
    const cell = cellElement(item.note, time);
    if (cell) paintCell(cell);
  }
}

function needsRowsFor(items) {
  return items.some((item) => !cellElement(item.note, state.windowStart));
}

function describeLength(length) {
  const steps = length / state.resolution;
  const shown = Number.isInteger(steps) ? String(steps) : steps.toFixed(2);
  return `${shown} ${steps === 1 ? "step" : "steps"}`;
}

function cycleVelocity(cell) {
  const found = notesInCell(Number(cell.dataset.note), Number(cell.dataset.time));
  if (!found.length) return;
  remember();
  const current = VELOCITY_STEPS.findIndex((v) => found[0].velocity >= v - 0.001);
  const next = VELOCITY_STEPS[(Math.max(current, 0) + 1) % VELOCITY_STEPS.length];
  found.forEach((n) => { n.velocity = next; });
  paintCell(cell);
  renderChrome();
  saveSoon();
  setStatus(`Velocity ${Math.round(next * 127)} of 127.`);
}

function startLengthDrag(event, handle) {
  const cell = handle.closest(".cell");
  const note = Number(cell.dataset.note);
  const anchorTime = Number(cell.dataset.time);
  const found = notes().find((n) => n.note === note
    && n.time < anchorTime + state.resolution && n.time + n.length > anchorTime);
  if (!found) return;
  remember();
  const edge = handle.classList.contains("note-start") ? "start" : "end";
  state.lengthDrag = { items: [found], anchorTime, cell, pressed: true, startX: event.clientX, edge };
  event.preventDefault();
}

// Dragging a note's start moves where it begins, while its end stays put. Like resizing,
// it moves in fine steps, and Alt gives single ticks.
function moveStartDrag(event, drag, box, items, setItems) {
  const gap = parseFloat(getComputedStyle($("grid")).getPropertyValue("--grid-gap")) || 0;
  const ticksAt = (x) => drag.anchorTime + ((x - box.left) / (box.width + gap)) * state.resolution;
  drag.ends ??= items.map((item) => item.time + item.length);
  if (drag.grabOffset === undefined) drag.grabOffset = items[0].time - ticksAt(drag.startX);
  const pointer = ticksAt(event.clientX) + drag.grabOffset;
  const divisions = box.width < NARROW_STEP_PX ? FINE_DIVISIONS / 2 : FINE_DIVISIONS;
  const unit = event.altKey ? 1 : state.resolution / divisions;
  const latest = Math.min(...drag.ends) - (event.altKey ? 1 : unit);
  const start = Math.max(state.windowStart, Math.min(latest, Math.round(pointer / unit) * unit));
  const before = items[0].time;
  if (start !== before) {
    items.forEach((item, index) => {
      item.time = start;
      item.length = drag.ends[index] - start;
    });
    setItems();
    for (const time of [before, start]) {
      const cell = cellElement(items[0].note, Math.floor(time / state.resolution) * state.resolution);
      if (cell) paintCell(cell);
    }
    renderNoteBars();
  }
  const step = start / state.resolution + 1;
  setStatus(`Starts at step ${Number.isInteger(step) ? step : step.toFixed(2)}, ${describeLength(drag.ends[0] - start)} long. The end stays where it was.`);
}


// Where a resize ends. Drawing a new note uses whole steps, while resizing is finer so
// a note can end inside a step. Alt gives single ticks.
function dragEnd(event, drag, start, currentLength, box) {
  const gap = parseFloat(getComputedStyle($("grid")).getPropertyValue("--grid-gap")) || 0;
  const ticksAt = (x) => drag.anchorTime + ((x - box.left) / (box.width + gap)) * state.resolution;
  // Follows the mouse from where the note was grabbed, so it doesn't jump at the start.
  if (!drag.drawing && drag.grabOffset === undefined) {
    drag.grabOffset = start + currentLength - ticksAt(drag.startX);
  }
  const pointer = ticksAt(event.clientX) + (drag.grabOffset || 0);
  if (event.altKey) return { end: Math.round(pointer), shortest: start + 1 };
  const divisions = box.width < NARROW_STEP_PX ? FINE_DIVISIONS / 2 : FINE_DIVISIONS;
  const unit = drag.drawing ? state.resolution : state.resolution / divisions;
  return {
    end: Math.round(pointer / unit) * unit,
    shortest: Math.floor(start / unit) * unit + unit,
  };
}

function moveLengthDrag(event) {
  const drag = state.lengthDrag;
  const box = drag.cell.getBoundingClientRect();
  // A click that stays on its step keeps the Length setting.
  if (drag.drawing && !drag.moved) {
    if (event.clientX <= box.right) return;
    drag.moved = true;
  }
  if (drag.pressed && !drag.moved) {
    if (Math.abs(event.clientX - drag.startX) < DRAG_THRESHOLD_PX) return;
    drag.moved = true;
  }
  if (drag.edge === "start") {
    moveStartDrag(event, drag, box, drag.items, () => notes().sort((a, b) => a.time - b.time || a.note - b.note));
    return;
  }
  const start = drag.items[0].time;
  const target = dragEnd(event, drag, start, drag.items[0].length, box);
  const end = Math.max(target.shortest, Math.min(target.end, state.windowStart + state.windowSpan, lengthPulses()));
  const length = end - start;
  if (length !== drag.items[0].length) {
    drag.items.forEach((item) => { item.length = length; });
    renderNoteBars();
  }
  setStatus(`Length: ${describeLength(length)} (${length} ticks).`);
}

function bindGridEvents() {
  const grid = $("grid");
  grid.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    const cell = event.target.closest(".cell");
    if (cell) openNoteEditor(cell);
  });
  window.addEventListener("pointermove", (event) => {
    if (state.lengthDrag) moveLengthDrag(event);
  });
  grid.addEventListener("pointerdown", (event) => {
    const number = event.target.closest(".step-number");
    if (number && event.button === 0) {
      const time = Number(number.dataset.time);
      const range = state.selection;
      // A click on the only chosen step clears it.
      if (range && range.start === time && range.end === time + state.resolution) {
        clearSelection();
      } else {
        state.selecting = time;
        selectSteps(time, time);
      }
      event.preventDefault();
      return;
    }
    const handle = event.target.closest(".note-handle");
    if (handle && event.button === 0 && !event.ctrlKey) {
      if (state.editor) closeNoteEditor({ restoreFocus: false });
      startLengthDrag(event, handle);
      return;
    }
    const cell = event.target.closest(".cell");
    // Control-click is a right-click on a Mac and opens the editor instead.
    if (!cell || event.button !== 0 || event.ctrlKey) return;
    event.preventDefault();
    if (state.editor) {
      closeNoteEditor({ restoreFocus: false });
      return;
    }
    if (event.shiftKey) {
      cycleVelocity(cell);
      return;
    }
    remember();
    const note = Number(cell.dataset.note);
    const time = Number(cell.dataset.time);
    const on = !cell.classList.contains("on");
    if (on) {
      const added = addNotes(note, time);
      if (needsRowsFor(added)) {
        // A chord can reach above the rows shown, which adds rows to the grid.
        renderGrid();
      } else {
        repaintFor(added);
      }
      audition(added.map((item) => item.note));
      // Dragging draws one note at the dragged length. Cmd-drag fills separate steps.
      if (!event.metaKey && added.length) {
        state.lengthDrag = { items: added, anchorTime: time, cell: cellElement(note, time), drawing: true };
      } else {
        state.paint = { on: true };
      }
    } else if (event.metaKey) {
      slot().notes = notes().filter((n) => !notesInCell(note, time).includes(n));
      paintCell(cell);
      state.paint = { on: false };
    } else {
      // Dragging a note changes it, so it's only removed by a click that doesn't move. The
      // left part of the note moves its start, and the rest changes its length.
      const box = cell.getBoundingClientRect();
      state.lengthDrag = {
        items: notesInCell(note, time), anchorTime: time, cell, pressed: true, startX: event.clientX,
        edge: event.clientX < box.left + box.width * 0.4 ? "start" : "end",
      };
    }
    renderChrome();
    saveSoon();
  });
  grid.addEventListener("pointerover", (event) => {
    if (state.selecting !== null) {
      const over = event.target.closest(".step-number, .cell");
      if (over) selectSteps(state.selecting, Number(over.dataset.time));
      return;
    }
    const cell = event.target.closest(".cell");
    if (!cell || !state.paint) return;
    const note = Number(cell.dataset.note);
    const time = Number(cell.dataset.time);
    if (state.paint.on && !notesInCell(note, time).length) {
      repaintFor(addNotes(note, time));
    } else if (!state.paint.on && notesInCell(note, time).length) {
      slot().notes = notes().filter((n) => !notesInCell(note, time).includes(n));
    }
    paintCell(cell);
    renderChrome();
  });
  window.addEventListener("pointerup", () => {
    state.selecting = null;
    const drag = state.lengthDrag;
    if (drag && drag.pressed && !drag.moved) {
      slot().notes = notes().filter((n) => !drag.items.includes(n));
      paintCell(drag.cell);
      renderChrome();
    }
    if (state.lengthDrag || state.paint) saveSoon();
    state.lengthDrag = null;
    state.paint = null;
  });
  // Keyboard activation: pointer clicks are already handled on pointerdown.
  grid.addEventListener("click", (event) => {
    const cell = event.target.closest(".cell");
    if (!cell || event.detail !== 0) return;
    remember();
    const note = Number(cell.dataset.note);
    const time = Number(cell.dataset.time);
    if (cell.classList.contains("on")) {
      slot().notes = notes().filter((n) => !notesInCell(note, time).includes(n));
      paintCell(cell);
    } else {
      repaintFor(addNotes(note, time));
    }
    renderChrome();
    saveSoon();
  });
}

/* ---------- Step editor ---------- */

const editorNotes = () => notesInCell(state.editor.note, state.editor.time);

function openNoteEditor(cell) {
  closeNoteEditor({ restoreFocus: false });
  const note = Number(cell.dataset.note);
  const time = Number(cell.dataset.time);
  let remembered = false;
  if (!notesInCell(note, time).length) {
    remember();
    remembered = true;
    const wasChord = state.chord;
    state.chord = "note";
    addNotes(note, time);
    state.chord = wasChord;
    renderChrome();
  }
  state.editor = { note, time, remembered };
  cell.classList.add("editing");
  paintCell(cell);
  const bar = Math.floor(time / BAR) + 1;
  const beat = ((time % BAR) / PPQ + 1).toFixed(2).replace(/\.?0+$/, "");
  $("editor-title").textContent = `${Music.noteName(note)}, bar ${bar}, beat ${beat}`;
  fillNoteEditor();
  const panel = $("note-editor");
  panel.hidden = false;
  const box = cell.getBoundingClientRect();
  const margin = 8;
  const fitsRight = box.right + margin + panel.offsetWidth < innerWidth;
  const left = fitsRight ? box.right + margin : box.left - panel.offsetWidth - margin;
  const top = Math.min(box.top, innerHeight - panel.offsetHeight - margin);
  panel.style.left = `${Math.max(margin, left)}px`;
  panel.style.top = `${Math.max(margin, top)}px`;
  $("edit-velocity").focus();
  $("edit-velocity").select();
}

function maxEditorOffset(found) {
  const times = found.map((n) => n.time);
  return state.resolution - 1 - (Math.max(...times) - Math.min(...times));
}

function fillNoteEditor() {
  const found = editorNotes();
  const [first] = found;
  const velocity = Math.max(1, Math.min(127, Math.round(first.velocity * 127)));
  const count = $("editor-count");
  count.hidden = found.length < 2;
  count.textContent = `Changes apply to all ${found.length} notes in this step.`;
  $("edit-velocity").value = velocity;
  $("edit-velocity-range").value = velocity;
  $("edit-length").value = first.length;
  $("edit-length").max = lengthPulses();
  $("edit-length-steps").textContent = `ticks, ${describeLength(first.length)}`;
  const maxOffset = maxEditorOffset(found);
  $("edit-offset").value = Math.min(...found.map((n) => n.time)) - state.editor.time;
  $("edit-offset").max = maxOffset;
  $("edit-offset-range").textContent = `ticks, 0-${maxOffset}`;
  $("edit-probability").value = first.probability ?? 100;
  $("edit-substep").value = String(first.substep || 0);
  for (const id of ["edit-velocity", "edit-length", "edit-offset", "edit-probability"]) {
    $(id).setAttribute("aria-invalid", "false");
  }
}

function changeEditorNotes(change) {
  if (!state.editor.remembered) {
    remember();
    state.editor.remembered = true;
  }
  change(editorNotes());
  notes().sort((a, b) => a.time - b.time || a.note - b.note);
  const cell = cellElement(state.editor.note, state.editor.time);
  if (cell) paintCell(cell);
  renderChrome();
  saveSoon();
}

// Applies a typed value if it's valid, and otherwise leaves the notes alone.
function editorNumber(id, low, high, apply) {
  const input = $(id);
  const value = Number(input.value);
  const valid = input.value !== "" && Number.isInteger(value) && value >= low && value <= high;
  input.setAttribute("aria-invalid", String(!valid));
  if (valid) apply(value);
}

function setEditorVelocity(value) {
  changeEditorNotes((found) => found.forEach((n) => { n.velocity = value / 127; }));
}

function bindNoteEditor() {
  $("edit-velocity").addEventListener("input", () => {
    editorNumber("edit-velocity", 1, 127, (value) => {
      $("edit-velocity-range").value = value;
      setEditorVelocity(value);
    });
  });
  $("edit-velocity-range").addEventListener("input", (event) => {
    const value = Number(event.target.value);
    $("edit-velocity").value = value;
    $("edit-velocity").setAttribute("aria-invalid", "false");
    setEditorVelocity(value);
  });
  $("edit-length").addEventListener("input", () => {
    editorNumber("edit-length", 1, lengthPulses(), (value) => {
      changeEditorNotes((found) => found.forEach((n) => {
        n.length = Math.min(value, lengthPulses() - n.time);
      }));
      $("edit-length-steps").textContent = `ticks, ${describeLength(value)}`;
    });
  });
  $("edit-offset").addEventListener("input", () => {
    editorNumber("edit-offset", 0, maxEditorOffset(editorNotes()), (value) => {
      changeEditorNotes((found) => {
        const start = Math.min(...found.map((n) => n.time));
        const delta = state.editor.time + value - start;
        found.forEach((n) => { n.time += delta; });
      });
    });
  });
  $("edit-probability").addEventListener("input", () => {
    editorNumber("edit-probability", 0, 100, (value) => {
      changeEditorNotes((found) => found.forEach((n) => { n.probability = value; }));
    });
  });
  $("edit-substep").addEventListener("change", (event) => {
    const value = Number(event.target.value);
    changeEditorNotes((found) => found.forEach((n) => {
      if (value) n.substep = value;
      else delete n.substep;
    }));
    renderNoteBars();
  });
  // Leaving a field with a bad value puts back the value actually in use.
  $("note-editor").addEventListener("focusout", (event) => {
    if (state.editor && event.target.getAttribute("aria-invalid") === "true") fillNoteEditor();
  });
  $("note-editor").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target.tagName === "INPUT") closeNoteEditor();
  });
  $("edit-hear").addEventListener("click", () => {
    audition(editorNotes().map((n) => n.note), editorNotes()[0].velocity);
  });
  $("edit-delete").addEventListener("click", () => {
    changeEditorNotes((found) => {
      slot().notes = notes().filter((n) => !found.includes(n));
    });
    closeNoteEditor();
  });
  $("edit-done").addEventListener("click", () => closeNoteEditor());
  window.addEventListener("pointerdown", (event) => {
    if (!state.editor || $("note-editor").contains(event.target)) return;
    if (!event.target.closest("#grid")) closeNoteEditor({ restoreFocus: false });
  });
}

function closeNoteEditor({ restoreFocus = true } = {}) {
  if (!state.editor) return;
  const cell = cellElement(state.editor.note, state.editor.time);
  state.editor = null;
  $("note-editor").hidden = true;
  if (cell) {
    cell.classList.remove("editing");
    if (restoreFocus) cell.focus();
  }
}

/* ---------- Synth tab ---------- */

/* Each of the Protein's four layers has its own settings, and a mapping made on one layer
   only moves that layer. So values and mappings are kept per layer, under keys like
   "B:filter.cutoff". Layer A keeps the plain names, which is all there was before layers.
   The two effects are shared by all layers on the Protein, so they're kept once. */
const LAYERS = ["A", "B", "C", "D"];
const SHARED = new Set(["fx1.amount", "fx2.amount"]);
const layerKey = (id, layer = state.layer) => (layer === "A" || SHARED.has(id) ? id : `${layer}:${id}`);

function splitKey(key) {
  const found = /^([BCD]):(.+)$/.exec(key);
  return found ? { layer: found[1], id: found[2] } : { layer: "A", id: key };
}

const knownKey = (key) => ProteinParams.BY_ID.has(splitKey(key).id);

// One layer's known values, under plain setting names, as saved sounds and Vary use them.
function layerValues(layer = state.layer) {
  const values = {};
  for (const [key, value] of Object.entries(state.values)) {
    const { layer: owner, id } = splitKey(key);
    if (owner === layer || SHARED.has(id)) values[id] = value;
  }
  return values;
}

const onLayer = (values, layer = state.layer) => Object.fromEntries(
  Object.entries(values).map(([id, value]) => [layerKey(id, layer), value]));

function keyName(key) {
  const { layer, id } = splitKey(key);
  const name = ProteinParams.BY_ID.get(id).name;
  return SHARED.has(id) ? `${name} (all layers)` : `layer ${layer} ${name}`;
}

// Effects mapped on one layer before they were shared become the shared mapping.
function shareEffects() {
  for (const key of Object.keys(state.mappings)) {
    const { id } = splitKey(key);
    if (!SHARED.has(id) || key === id) continue;
    if (state.mappings[id] === undefined) state.mappings[id] = state.mappings[key];
    delete state.mappings[key];
  }
}

function setLayer(layer) {
  if (!LAYERS.includes(layer) || layer === state.layer) return;
  state.layer = layer;
  // The guide and Vary were for the other layer.
  state.mapping = null;
  resetVary();
  renderLayers();
  renderParams();
  saveSoon();
  setStatus(`Showing layer ${layer}. Select layer ${layer} on the Protein too while mapping it.`);
}

function renderLayers() {
  for (const button of $("layers").querySelectorAll("button")) {
    const mapped = ProteinParams.ALL.some((param) => state.mappings[layerKey(param.id, button.dataset.layer)] !== undefined);
    button.setAttribute("aria-pressed", String(button.dataset.layer === state.layer));
    button.classList.toggle("unmapped", !mapped);
  }
}

const paramControls = new Map();
const SECTION_OF = new Map(ProteinParams.SECTIONS.flatMap((section) => section.params.map((param) => [param.id, section])));

function setView(view) {
  // The library has its own window now, so an old Library view opens the grid.
  state.view = view === "synth" ? view : "grid";
  $("grid-view").hidden = state.view !== "grid";
  $("synth-view").hidden = state.view !== "synth";
  for (const button of $("views").querySelectorAll("button")) {
    button.setAttribute("aria-current", String(button.dataset.view === state.view));
  }
  if (state.view === "grid") renderGrid();
  else renderParams();
  saveSoon();
}

function renderParams() {
  paramControls.clear();
  $("synth-sections").replaceChildren(...ProteinParams.SECTIONS.map((section) => {
    const card = document.createElement("section");
    card.className = "synth-card";
    const heading = document.createElement("h2");
    heading.textContent = section.name;
    card.append(heading, ...section.params.map(paramRow));
    return card;
  }));
  for (const id of paramControls.keys()) updateParamControl(id);
  renderMapCount();
  renderMapper();
}

function paramRow(param) {
  const row = document.createElement("div");
  row.className = "param";
  row.title = param.help;
  const input = document.createElement("input");
  input.type = "range";
  input.id = `param-${param.id}`;
  input.min = 0;
  input.max = 127;
  input.step = 1;
  input.addEventListener("input", () => setParam(layerKey(param.id), Number(input.value)));
  const name = document.createElement("label");
  name.htmlFor = input.id;
  name.textContent = param.name;
  const output = document.createElement("output");
  const map = document.createElement("button");
  map.type = "button";
  map.className = "map-button";
  map.addEventListener("click", () => startMapping([layerKey(param.id)]));
  row.append(name, input, output, map);
  paramControls.set(param.id, { param, input, output, map });
  return row;
}

function updateParamControl(id) {
  const control = paramControls.get(id);
  if (!control) return;
  const { param, input, output, map } = control;
  const value = state.values[layerKey(id)];
  const known = value !== undefined;
  const cc = state.mappings[layerKey(id)];
  input.value = known ? value : 64;
  input.disabled = cc === undefined;
  // The Protein can't report its settings, so an untouched slider's position means nothing.
  input.classList.toggle("unknown", !known);
  output.textContent = ProteinParams.display(param, value);
  output.classList.toggle("unknown", !known);
  map.textContent = cc === undefined ? "Map" : `CC ${cc}`;
  map.classList.toggle("mapped", cc !== undefined);
  map.title = cc === undefined ? "Map this setting so its slider controls the Protein" : `Mapped to controller ${cc}. Click to map it again.`;
}

// Redraws a setting's slider if its layer is the one showing.
function updateKeyControl(key) {
  const { layer, id } = splitKey(key);
  if (layer === state.layer || SHARED.has(id)) updateParamControl(id);
}

function renderMapCount() {
  const mapped = ProteinParams.ALL.filter((param) => state.mappings[layerKey(param.id)] !== undefined).length;
  const used = Object.keys(state.mappings).length;
  const pool = ProteinParams.CC_POOL.length;
  $("map-count").textContent = `Layer ${state.layer}: ${mapped} of ${ProteinParams.ALL.length} settings mapped`;
  $("map-count").title = `${used} of the ${pool} controller numbers this page uses are taken, across all four layers.`;
  $("map-count").className = `pill ${mapped ? "ok" : "warn"}`;
  $("map-start").textContent = mapped ? "Map more" : "Set up controls";
  renderLayers();
}

function sendController(cc, value, atTime) {
  if (!state.output) return false;
  const message = [0xB0 | state.channel, cc, Math.max(0, Math.min(127, Math.round(value)))];
  sentControllers.set(cc, { value: message[2], at: atTime ?? performance.now() });
  if (atTime === undefined) state.output.send(message);
  else state.output.send(message, atTime);
  return true;
}

// Sends a layer's setting on its mapped controller, if it has one.
function sendParam(key, value, atTime) {
  const cc = state.mappings[key];
  return cc !== undefined && sendController(cc, value, atTime);
}

function setParam(key, value) {
  state.values[key] = value;
  if (state.mappings[key] === undefined) setStatus(`${ProteinParams.BY_ID.get(splitKey(key).id).name} isn't mapped on layer ${splitKey(key).layer} yet. Click Map next to it.`, true);
  else if (!sendParam(key, value)) setStatus("Not sent: no MIDI output connected.", true);
  updateKeyControl(key);
}

// Sends settings to the Protein and shows them on the page, keyed by layer. A short gap
// keeps a burst of messages from overrunning it.
function applySound(values) {
  let at = performance.now();
  for (const [key, value] of Object.entries(values)) {
    if (!knownKey(key)) continue;
    state.values[key] = value;
    if (sendParam(key, value, at)) at += 2;
  }
  renderParams();
  return at;
}

/* ---------- Mapping the Protein's settings ---------- */

function startMapping(ids) {
  if (!ids.length) {
    setStatus("Every setting is mapped. Click CC next to one to map it again.");
    return;
  }
  state.mapping = { queue: ids, index: 0 };
  renderMapper();
  $("mapper").scrollIntoView({ block: "nearest" });
  if (!state.output) setStatus("No MIDI output connected, so nothing can be sent yet. Connect the Protein first.", true);
}

const mappingKey = () => state.mapping && state.mapping.queue[state.mapping.index];
const mappingParam = () => state.mapping && ProteinParams.BY_ID.get(splitKey(mappingKey()).id);
// Controller numbers are shared by all four layers, so each mapping takes one of its own.
const mappingCc = () => state.mappings[mappingKey()] ?? ProteinParams.freeCc(state.mappings);

function renderMapper() {
  const param = mappingParam();
  $("mapper").hidden = !param;
  for (const row of $("synth-sections").querySelectorAll(".param.mapping")) row.classList.remove("mapping");
  if (!param) return;
  const cc = mappingCc();
  const { queue, index } = state.mapping;
  const { layer } = splitKey(mappingKey());
  const shared = SHARED.has(param.id);
  $("mapper-title").textContent = shared
    ? `Map ${SECTION_OF.get(param.id).name}: ${param.name}, shared by all layers`
    : `Map layer ${layer}, ${SECTION_OF.get(param.id).name}: ${param.name}`;
  $("mapper-progress").textContent = queue.length > 1 ? `${index + 1} of ${queue.length}` : "";
  $("mapper-where").textContent = shared
    ? `On the Protein, with any layer selected: ${param.where} Any amount will do.`
    : `On the Protein, with layer ${layer} selected: ${param.where} Any amount will do.`;
  $("mapper-send-step").textContent = cc === null
    ? "Every controller number this page uses is taken. Forget a mapping you don't need first."
    : `Click Send CC ${cc} here. The Protein maps it to ${param.name}, and sets it to the slider's value.`;
  $("map-send").textContent = cc === null ? "No controller free" : `Send CC ${cc}`;
  $("map-send").disabled = cc === null;
  $("map-forget").hidden = state.mappings[mappingKey()] === undefined;
  paramControls.get(param.id)?.input.closest(".param").classList.add("mapping");
}

function nextMapping() {
  state.mapping.index += 1;
  if (state.mapping.index >= state.mapping.queue.length) {
    state.mapping = null;
    setStatus("Mapping finished. Move a slider to check that the Protein follows it.");
  }
  renderMapper();
}

function sendMapping() {
  const param = mappingParam();
  const key = mappingKey();
  const cc = mappingCc();
  if (!param || cc === null) return;
  const value = state.values[key] ?? 64;
  if (!sendController(cc, value)) {
    setStatus("No MIDI output connected. Connect the Protein first.", true);
    return;
  }
  state.mappings[key] = cc;
  state.values[key] = value;
  updateKeyControl(key);
  renderMapCount();
  saveSoon();
  setStatus(`Sent CC ${cc} for ${keyName(key)}. Move its slider later to check it took.`);
  nextMapping();
}

function forgetMapping() {
  const key = mappingKey();
  if (!key) return;
  delete state.mappings[key];
  updateKeyControl(key);
  renderMapCount();
  renderMapper();
  saveSoon();
  setStatus(`Forgot the mapping for ${keyName(key)} here. Delete it on the Protein too, under Shift + Settings, Mappings.`);
}

/* ---------- Saved sounds ---------- */

function renderSounds() {
  renderPatternSound();
  $("sound").replaceChildren(new Option(state.sounds.length ? "Saved sounds" : "No saved sounds", ""),
    ...state.sounds.map((sound, index) => new Option(sound.name, String(index))));
  $("sound-load").disabled = !state.sounds.length;
  $("sound-delete").disabled = !state.sounds.length;
}

function saveSound() {
  const name = $("sound-name").value.trim();
  if (!name) {
    setStatus("Give the sound a name first.", true);
    $("sound-name").focus();
    return;
  }
  const values = layerValues();
  if (!Object.keys(values).length) {
    setStatus(`Move some of layer ${state.layer}'s sliders first. Only settings the page knows are saved.`, true);
    return;
  }
  const existing = state.sounds.findIndex((sound) => sound.name.toLowerCase() === name.toLowerCase());
  if (existing >= 0 && !window.confirm(`Replace the saved sound "${state.sounds[existing].name}"?`)) return;
  const sound = { name, values };
  if (existing >= 0) state.sounds[existing] = sound;
  else state.sounds.push(sound);
  renderSounds();
  $("sound").value = String(existing >= 0 ? existing : state.sounds.length - 1);
  saveSoon();
  setStatus(`Saved "${name}" with ${Object.keys(sound.values).length} settings, in this browser.`);
}

function loadSound() {
  const sound = state.sounds[Number($("sound").value)];
  if ($("sound").value === "" || !sound) {
    setStatus("Choose a saved sound first.", true);
    return;
  }
  state.varyOriginal = layerValues();
  state.varyLatest = null;
  applySound(onLayer(sound.values));
  state.varyLatest = layerValues();
  renderVary(false);
  $("sound-name").value = sound.name;
  const unmapped = Object.keys(sound.values).filter((id) => state.mappings[layerKey(id)] === undefined).length;
  const skipped = unmapped ? ` ${unmapped} of its settings aren't mapped on this layer, so they weren't sent.` : "";
  const sent = state.output ? `Sent "${sound.name}" to layer ${state.layer}.` : `Loaded "${sound.name}", but no MIDI output is connected.`;
  setStatus(`${sent}${skipped} Hear original brings back the sound you had.`, !state.output);
}

function deleteSound() {
  const index = Number($("sound").value);
  if ($("sound").value === "" || !state.sounds[index]) return;
  if (!window.confirm(`Delete the saved sound "${state.sounds[index].name}"?`)) return;
  const [removed] = state.sounds.splice(index, 1);
  renderSounds();
  saveSoon();
  setStatus(`Deleted "${removed.name}".`);
}

/* ---------- MIDI ---------- */

async function initMidi() {
  if (!navigator.requestMIDIAccess) {
    setMidiPill("MIDI needs Chrome or Edge", "warn");
    return;
  }
  $("midi-retry").hidden = true;
  try {
    state.midi = await navigator.requestMIDIAccess({ sysex: false });
  } catch (error) {
    setMidiPill("MIDI blocked", "warn");
    $("midi-retry").hidden = false;
    setStatus(`Chrome blocked MIDI (${error.name}). Click the icon left of the address, set MIDI devices to Allow, then click Allow MIDI.`, true);
    return;
  }
  setStatus("MIDI is allowed. Choose a key, then click or drag on the grid to add notes.");
  state.midi.onstatechange = refreshPorts;
  refreshPorts();
}

function setMidiPill(text, kind) {
  $("midi-state").textContent = text;
  $("midi-state").className = `pill ${kind || ""}`;
}

const isProtein = (port) => /protein/i.test(port.name);

function refreshPorts() {
  if (!state.midi) return;
  const outputs = [...state.midi.outputs.values()];
  const previous = state.output && state.output.id;
  $("output").replaceChildren(...outputs.map((port) => new Option(port.name, port.id)));
  state.output = outputs.find((port) => port.id === previous) || outputs.find(isProtein) || null;
  if (state.output) $("output").value = state.output.id;
  if (state.output && isProtein(state.output)) setMidiPill("MIDI: Protein", "ok");
  else if (state.output) setMidiPill(`MIDI: ${state.output.name}`);
  else setMidiPill("Protein not found. Connect it and turn it on.", "warn");

  // Every input is heard, for recording from any keyboard. Controllers come from the Protein.
  const inputs = [...state.midi.inputs.values()];
  state.input = inputs.find(isProtein) || null;
  for (const port of inputs) port.onmidimessage = (event) => handleMidiInput(event, port);
  recorder.refresh(state.midi);
}

// A mapped controller coming back from the Protein, or from a controller passed through
// it, updates the matching slider here. A sound dump is collected while reading.
function handleMidiInput(event, port) {
  if (recorder.message(event, port)) return;
  if (port !== state.input) return;
  if (event.data[0] === 0xF0) {
    if (state.capture) captureMessage(event.data);
    else collectDump(event.data);
    return;
  }
  const [status, first, second] = event.data;
  if ((status & 0x0F) !== state.channel || (status & 0xF0) !== 0xB0) return;
  const key = Object.keys(state.mappings).find((mapped) => state.mappings[mapped] === first);
  if (key === undefined) return;
  const at = event.timeStamp || performance.now();
  if (isEcho(first, second, at)) return;
  state.values[key] = second;
  updateKeyControl(key);
  recordKnob(key, second, at);
}

/* ---------- Reading a sound dump ---------- */

const DUMP_QUIET_MS = 1500; // A dump is several messages, so it's done once they stop.
const DUMP_WAIT_MS = 120000;
const hex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join(" ");

const SEND_HINT = "On the Protein, press Presets, open the Actions menu, and choose Send.";

// SysEx needs its own permission, so it's only asked for when reading.
async function allowSysex() {
  if (!state.midi || !state.midi.sysexEnabled) {
    try {
      state.midi = await navigator.requestMIDIAccess({ sysex: true });
    } catch (error) {
      setStatus(`Chrome didn't allow SysEx (${error.name}). Click the icon left of the address, allow MIDI devices with SysEx, then try again.`, true);
      return false;
    }
    state.midi.onstatechange = refreshPorts;
    state.input = null;
    refreshPorts();
  }
  if (!state.input) {
    setStatus("The Protein isn't connected, so there's nothing to read from.", true);
    return false;
  }
  return true;
}

function listen(message, forLibrary = false) {
  state.reading = { messages: [], quiet: null, forLibrary, giveUp: window.setTimeout(() => stopReading("No sound dump arrived. Try again, and check the Protein is on the same USB connection.", true), DUMP_WAIT_MS) };
  $(forLibrary ? "library-add" : "read-protein").textContent = "Stop waiting";
  setStatus(message);
}

async function startReading(forLibrary = false) {
  if (state.capture) {
    setStatus("Stop capturing presets first.", true);
    return;
  }
  if (state.reading) {
    stopReading("Stopped waiting for a sound dump.");
    return;
  }
  if (state.teach) {
    setStatus("Finish or stop teaching first.", true);
    return;
  }
  if (!(await allowSysex())) return;
  listen(`Waiting for the Protein. ${SEND_HINT}`, forLibrary);
}

function collectDump(data) {
  if (!state.reading) return;
  state.reading.messages.push(Array.from(data));
  window.clearTimeout(state.reading.quiet);
  state.reading.quiet = window.setTimeout(finishDump, DUMP_QUIET_MS);
  setStatus(`Receiving from the Protein: ${state.reading.messages.length} messages so far...`);
}

function finishDump() {
  const { messages, forLibrary } = state.reading;
  state.dump = { messages, at: new Date() };
  $("save-dump").hidden = false;
  $("dump-to-library").hidden = false;
  let dump;
  try {
    dump = ProteinDump.parse(messages);
  } catch (error) {
    stopReading(`Couldn't read the sound dump: ${error.message}`, true);
    return;
  }
  stopReading("");
  if (state.teach) teachStep(dump);
  else if (forLibrary) addToLibrary(messages, "From the Protein");
  else showDump(dump);
}

function stopReading(message, isError = false) {
  if (state.reading) {
    window.clearTimeout(state.reading.quiet);
    window.clearTimeout(state.reading.giveUp);
  }
  state.reading = null;
  $("read-protein").textContent = "Read from Protein";
  $("library-add").textContent = "Add from Protein";
  if (!message && state.teach) return;
  if (state.teach && isError) endTeaching();
  setStatus(message, isError);
}

// The sliders show the sound the Protein sent. Nothing is sent back, as it already has it.
function showDump(dump) {
  if (!state.readMap) {
    setStatus(`Received "${dump.name}". Click Teach reading once, and after that the sliders follow what the Protein sends.`);
    return;
  }
  const values = ProteinDump.read(dump.values, state.readMap.map, state.readMap.fx);
  resetVary();
  Object.assign(state.values, values);
  renderParams();
  saveSoon();
  setStatus(`Read "${dump.name}" from the Protein: ${Object.keys(values).length} of layer A's settings.`);
}

/* ---------- Teaching the page to read dumps ---------- */

// The two Sends: one keeps the current sound, and one shows where each taught value went.
async function startTeaching() {
  if (state.teach) {
    endTeaching("Stopped teaching. Nothing was changed.");
    return;
  }
  if (state.capture) {
    setStatus("Stop capturing presets first.", true);
    return;
  }
  const ids = ProteinParams.ALL.map((param) => param.id).filter((id) => state.mappings[id] !== undefined);
  if (!ids.length) {
    setStatus("Map some settings first, as teaching works through their controllers.", true);
    return;
  }
  if (!state.output) {
    setStatus("No MIDI output connected. Connect the Protein first.", true);
    return;
  }
  if (!(await allowSysex())) return;
  if (state.reading) stopReading("");
  state.teach = { ids, before: null, sent: null };
  renderTeacher();
  listen(`Teaching, step 1 of 2. ${SEND_HINT}`);
}

function teachStep(dump) {
  const teach = state.teach;
  if (!teach.before) {
    teach.before = dump;
    teach.sent = ProteinDump.teachValues(teach.ids);
    const finished = applySound(teach.sent);
    renderTeacher();
    // Waits for the burst of controllers to be sent before asking for the second dump.
    window.setTimeout(() => {
      if (state.teach === teach) listen(`Teaching, step 2 of 2. The sound has changed on purpose. ${SEND_HINT}`);
    }, Math.max(0, finished - performance.now()) + 200);
    return;
  }
  const learned = ProteinDump.learn(teach.sent, teach.before.values, dump.values);
  state.readMap = { map: learned.map, fx: learned.fx };
  // Puts the sound back as it was before teaching.
  const original = ProteinDump.read(teach.before.values, learned.map, learned.fx);
  endTeaching();
  resetVary();
  applySound(original);
  saveSoon();
  const taught = teach.ids.length - learned.problems.length;
  const names = learned.problems.map((id) => `${SECTION_OF.get(id).name} ${ProteinParams.BY_ID.get(id).name}`);
  const missed = names.length ? ` Couldn't find ${names.join(", ")}, so they won't be read.` : "";
  setStatus(`Taught ${taught} of ${teach.ids.length} settings, and put "${teach.before.name}" back. Read from Protein now updates the sliders.${missed}`, Boolean(names.length));
}

function endTeaching(message) {
  state.teach = null;
  if (state.reading) {
    window.clearTimeout(state.reading.quiet);
    window.clearTimeout(state.reading.giveUp);
    state.reading = null;
    $("read-protein").textContent = "Read from Protein";
    $("library-add").textContent = "Add from Protein";
  }
  renderTeacher();
  if (message) setStatus(message);
}

function renderTeacher() {
  const teach = state.teach;
  $("teacher").hidden = !teach;
  $("teach-read").textContent = teach ? "Stop teaching" : state.readMap ? "Teach again" : "Teach reading";
  if (!teach) return;
  const second = Boolean(teach.before);
  $("teacher-step").textContent = second ? "Step 2 of 2" : "Step 1 of 2";
  $("teacher-text").textContent = second
    ? `The page has set your ${teach.ids.length} mapped settings to test values, so the sound is different for now. Press Send on the Protein again. Your sound comes back after.`
    : "On the Protein, press Presets, open the Actions menu and choose Send. This keeps a copy of your current sound, so it can be put back afterwards.";
}

// The dump exactly as it arrived, as a .syx file that SysEx tools can send back.
function saveDump() {
  if (!state.dump) return;
  const stamp = state.dump.at.toISOString().slice(0, 19).replace(/[T:]/g, "-");
  const name = ProteinDump.parse(state.dump.messages).name || `protein-dump-${stamp}`;
  saveSoundAs(name, state.dump.messages.flat());
}

/* ---------- Library of whole sounds ---------- */

// Library files each hold one whole sound.
// Sounds can be sorted into folders inside it. Patterns and Deleted hold other things.
const library = SoundFolder.create({
  db: "protein-grid-library",
  deep: true,
  skip: ["Patterns", "Deleted"],
  check: (bytes) => {
    const dumps = ProteinLibrary.split(bytes);
    if (dumps.length !== 1) throw new Error("It isn't one Protein sound.");
    ProteinDump.parse(dumps[0]);
  },
});

async function openLibrary() {
  await library.restore();
  await readPatterns();
  renderLibrary();
}

/* ---------- Library window and favourites ---------- */

/* The library opens in its own window, Browse library, with its folders on the left, as in
   TD-3 Grid. Favourites, starred there, stay in the panel beside the grid. browser.dir is
   the folder shown: null for every sound, "" for the top of the library folder. */
const { baseOf, dirOf } = SoundFolder;
const browser = { dir: null, section: "sounds" };
const shortName = (item) => baseOf(item.name);
const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

function openBrowser(section = "sounds") {
  browser.section = section;
  renderLibrary();
  if (!$("browser").open) $("browser").showModal();
}

function treeButton(label, count, depth, current, onClick, dropDir) {
  const button = document.createElement("button");
  button.type = "button";
  button.style.paddingLeft = `${8 + depth * 14}px`;
  button.setAttribute("aria-current", String(current));
  const name = document.createElement("span");
  name.textContent = label;
  const number = document.createElement("small");
  number.textContent = String(count);
  button.append(name, number);
  button.onclick = onClick;
  // Sounds dragged from the list onto a folder move into it.
  if (dropDir !== undefined) {
    button.ondragover = (event) => {
      if (!event.dataTransfer.types.includes("text/protein-sound")) return;
      event.preventDefault();
      button.classList.add("drop");
    };
    button.ondragleave = () => button.classList.remove("drop");
    button.ondrop = (event) => {
      button.classList.remove("drop");
      const item = library.items.find((other) => other.name === event.dataTransfer.getData("text/protein-sound"));
      if (item) moveSound(item, dropDir);
    };
  }
  return button;
}

function renderTree() {
  const ready = library.status === "ready";
  const folders = ready ? library.folders : [];
  if (browser.dir && !folders.includes(browser.dir)) browser.dir = null;
  const sounds = browser.section === "sounds";
  const inDir = (dir) => library.items.filter((item) => dirOf(item.name) === dir).length;
  const within = (dir) => library.items.filter((item) => dirOf(item.name) === dir || dirOf(item.name).startsWith(`${dir}/`)).length;
  const show = (dir) => () => {
    browser.section = "sounds";
    browser.dir = dir;
    renderLibrary();
  };
  $("browser-tree").replaceChildren(
    treeButton("All sounds", library.items.length, 0, sounds && browser.dir === null, show(null)),
    ...(ready ? [treeButton(library.folder.name, inDir(""), 0, sounds && browser.dir === "", show(""), "")] : []),
    ...folders.map((dir) => treeButton(baseOf(dir), within(dir), dir.split("/").length, sounds && browser.dir === dir, show(dir), dir)),
    treeButton("Patterns", patterns.items.length, 0, !sounds, () => {
      browser.section = "patterns";
      renderLibrary();
    }),
  );
  $("browser-sounds").hidden = !sounds;
  $("browser-patterns").hidden = sounds;
  $("browser-new-folder").disabled = !ready;
  LibraryButton.render($("browser-folder"), $("browser-place"), library.status, library.folder?.name);
}

async function moveSound(item, dir) {
  if (!libraryReady() || dirOf(item.name) === dir) return;
  try {
    await library.move(item, dir);
    setStatus(`Moved "${shortName(item)}" to ${dir ? `"${dir}"` : `the top of "${library.folder.name}"`}.`);
  } catch (error) {
    setStatus(`Couldn't move it: ${error.message}`, true);
  }
  renderLibrary();
}

async function newSoundFolder() {
  if (!libraryReady()) return;
  const inside = browser.dir || "";
  const name = window.prompt(inside ? `New folder inside "${inside}"` : `New folder in "${library.folder.name}"`);
  if (name === null || !name.trim()) return;
  try {
    browser.dir = await library.makeFolder(name, inside);
    browser.section = "sounds";
    setStatus(`Made the folder "${browser.dir}".`);
  } catch (error) {
    setStatus(`Couldn't make it: ${error.message}`, true);
  }
  renderLibrary();
}

function favouriteRow(label, about, title, onClick, star) {
  const row = document.createElement("li");
  const load = document.createElement("button");
  load.type = "button";
  load.className = "load";
  load.title = title;
  load.textContent = label;
  if (about) {
    const small = document.createElement("small");
    small.textContent = about;
    load.append(small);
  }
  load.onclick = onClick;
  row.append(star, load);
  return row;
}

function renderFavourites() {
  const ready = library.status === "ready";
  const sounds = ready ? library.items.filter(isFavourite).sort((a, b) => byName(shortName(a), shortName(b))) : [];
  const saved = ready ? patterns.items.filter(isFavouritePattern).sort((a, b) => byName(a.name, b.name)) : [];
  $("favourites-place").textContent = ready ? `In "${library.folder.name}".` : "Choose a library folder, in Browse library, to keep sounds and patterns.";
  $("favourite-sounds").replaceChildren(...sounds.map((item) => favouriteRow(shortName(item), dirOf(item.name),
    "Send this whole sound to the Protein", () => sendWholeSound(item),
    LibraryTags.star(true, shortName(item), () => toggleFavourite(item)))));
  $("favourite-patterns").replaceChildren(...saved.map((item) => favouriteRow(item.name, `${plural(item.bars, "bar")}, ${plural(item.notes.length, "note")}`,
    `Put it into pattern ${state.current + 1}`, () => loadLibraryPattern(item),
    LibraryTags.star(true, item.name, () => toggleFavourite(item, patternKey(item))))));
  document.querySelectorAll(".favourites-group").forEach((heading, index) => { heading.hidden = !(index ? saved : sounds).length; });
  $("favourites-empty").hidden = !ready || sounds.length + saved.length > 0;
  $("favourites-empty").textContent = "No favourites yet. Open Browse library and click the star beside a sound or pattern to keep it here.";
}

async function chooseLibraryFolder() {
  try {
    if (!(await library.choose({ another: library.status === "ready" }))) return;
  } catch (error) {
    setStatus(`Couldn't open that folder: ${error.message}`, true);
    return;
  }
  await readPatterns();
  renderLibrary();
  if (library.status === "ready") setStatus(`Using "${library.folder.name}" as the sound library: ${plural(library.items.length, "sound")}.`);
}

/* ---------- Pattern library ---------- */

// Patterns are kept as .json files in the library folder's Patterns folder, with their
// notes, bars, knob movements and tempo, so they come back exactly as saved. The same
// as in Bass Station Grid.
const PATTERNS = "Patterns";
const patterns = { items: [], search: "" };
const patternFolder = () => library.subfolder(PATTERNS, ".json");

function readPatternFile(bytes) {
  try {
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (!data || data.app !== "protein-grid" || !Array.isArray(data.notes)) return null;
    const notes = data.notes.filter((item) => item && [item.time, item.note, item.length].every(Number.isFinite)
      && item.note >= 0 && item.note <= 127 && item.time >= 0 && item.length > 0);
    return {
      bars: Number.isFinite(data.bars) && data.bars > 0 ? data.bars : 4,
      notes,
      lanes: data.lanes && typeof data.lanes === "object" ? data.lanes : null,
      bpm: Number.isFinite(data.bpm) ? Math.max(20, Math.min(300, data.bpm)) : null,
      sound: data.sound && typeof data.sound.name === "string" && data.sound.values && typeof data.sound.values === "object" ? data.sound : null,
    };
  } catch {
    return null;
  }
}

async function readPatterns() {
  patterns.items = [];
  if (library.status !== "ready") return;
  try {
    for (const file of await (await patternFolder()).list()) {
      const pattern = readPatternFile(file.bytes);
      if (pattern) patterns.items.push({ name: file.name, ...pattern });
    }
  } catch {
    // The folder can't be read, so the list stays empty.
  }
}

// Patterns are saved in the library folder, so this asks for it first if it isn't open.
// It's called straight from a click, as the browser only shows its folder picker then.
async function ensureLibrary() {
  if (library.status === "ready") return true;
  if (library.status === "unsupported") return libraryReady();
  setStatus("Choose the library folder, where your sounds and patterns are saved.");
  await chooseLibraryFolder();
  return library.status === "ready";
}

/* ---------- Pattern files ---------- */

// Patterns are saved as files with the Mac's Save dialog, anywhere, starting in the library
// folder's Patterns folder. Each pattern remembers its file, so Save writes to it again.
const patternFiles = NamedFile.create({
  db: "protein-grid-files", id: "protein-grid-patterns", extension: ".json",
  description: "Protein Grid pattern", mime: "application/json",
});

// Names the pattern you're on, by clicking its name. A pattern with a file asks where to
// save next time, under the new name, and the old file stays as it was.
function renamePattern() {
  const index = state.current;
  const item = state.slots[index];
  const answer = window.prompt("Name this pattern", item.name || `Pattern ${index + 1}`);
  if (answer === null) return;
  const name = answer.trim().slice(0, 60);
  if (!name) return;
  const hadFile = Boolean(item.fileKey);
  item.name = name;
  item.fileKey = null;
  saveSoon();
  renderPatternName();
  setStatus(`Named pattern ${index + 1} "${name}".${hadFile ? " Save asks where to save it under the new name." : ""}`);
}

// The name of the pattern on the grid, shown just above it. Clicking it renames it.
function renderGridTitle(word, number, name) {
  const title = $("grid-title");
  if (!title) return;
  const label = document.createElement("span");
  label.className = "number";
  label.textContent = number === "" ? `${word}: ` : `${word} ${number}: `;
  const shown = document.createElement("span");
  shown.className = "name";
  shown.textContent = name || "Untitled";
  title.replaceChildren(label, shown);
  title.classList.toggle("untitled", !name);
  title.title = name ? `Click to rename ${word.toLowerCase()} ${number}` : `Click to name ${word.toLowerCase()} ${number}`;
}

function renderPatternName() {
  renderGridTitle("Pattern", state.current + 1, slot().name || "");
  const name = slot().name || "";
  const label = $("pattern-name");
  if (!label) return;
  label.textContent = name || "Untitled";
  label.classList.toggle("untitled", !name);
  label.title = name
    ? `Pattern ${state.current + 1} is "${name}". Click to rename it. Save writes to its file again.`
    : `Click to name pattern ${state.current + 1}. Save asks where to save it as a file.`;
}

// Where the Save and Open dialogs start, the first time: the library's Patterns folder.
async function patternsStart() {
  if (library.status !== "ready") return undefined;
  try {
    return await library.folder.getDirectoryHandle(PATTERNS, { create: true });
  } catch {
    return undefined;
  }
}

// The pattern as a file, with its sound if it has one.
function patternContents(index) {
  const item = state.slots[index];
  const data = { app: "protein-grid", version: 1, bars: item.bars, bpm: currentBpm(), notes: item.notes, lanes: item.lanes || null, sound: item.sound || null };
  return new TextEncoder().encode(JSON.stringify(data, null, 1));
}

/* New starts the pattern you're on again: no notes, no name and no file. If it has
   changes that aren't saved, it asks first, as every grid does. */
const patternSignature = (item) => JSON.stringify({ bars: item.bars, notes: item.notes, lanes: item.lanes || null });
const patternHasNotes = (item) => item.notes.length > 0 || Boolean(item.lanes && Object.keys(item.lanes).length);
const patternUnsaved = (item = slot()) => patternHasNotes(item) && item.saved !== patternSignature(item);

function newPattern() {
  const index = state.current;
  const item = slot();
  const name = item.name;
  const hasFile = Boolean(item.fileKey);
  return NewWork.run({
    unsaved: patternUnsaved(item),
    what: name ? `"${name}" has changes that aren't saved yet.` : `Pattern ${index + 1} isn't saved yet.`,
    lose: `New empties pattern ${index + 1} and takes off its name, to start again. Undo brings it back.`,
    saveLabel: hasFile ? "Save first" : "Save as\u2026",
    save: async () => {
      await savePattern();
      return !patternUnsaved(state.slots[index]);
    },
    start: () => {
      stop();
      closeNoteEditor({ restoreFocus: false });
      remember();
      resetVary();
      state.slots[index] = { bars: 4, notes: [] };
      state.page = 0;
      renderAll();
      saveSoon();
      setStatus(`New: pattern ${index + 1} is empty and untitled. Save asks where to save it. Undo brings back what was there.`);
    },
  });
}

// Save writes to the pattern's file again. Save as, or Save with no file yet, asks where.
async function savePattern({ asNew = false } = {}) {
  const index = state.current;
  const item = state.slots[index];
  if (!item.notes.length && !(item.lanes && Object.keys(item.lanes).length)) {
    setStatus(`Pattern ${index + 1} is empty, so there's nothing to save. Add notes first.`, true);
    return;
  }
  if (!patternFiles.supported()) {
    setStatus("Saving patterns as files needs Chrome or Edge on a computer.", true);
    return;
  }
  try {
    let saved = null;
    if (!asNew && item.fileKey) saved = await patternFiles.save(item.fileKey, () => patternContents(index));
    if (!saved) {
      const key = NamedFile.newKey();
      saved = await patternFiles.saveAs(key, item.name || `Pattern ${index + 1}`, () => patternContents(index), { startIn: await patternsStart() });
      if (!saved) {
        setStatus("Not saved.");
        return;
      }
      item.fileKey = key;
    }
    item.name = saved.name;
    item.saved = patternSignature(item);
    saveSoon();
    renderPatternName();
    if (library.status === "ready") await readPatterns();
    renderLibrary();
    setStatus(`Saved "${saved.name}"${item.sound ? `, with its sound "${item.sound.name}"` : ""}.`);
  } catch (error) {
    setStatus(`Couldn't save it: ${error.message}`, true);
  }
}

// Opens a pattern file from anywhere, with the Mac's Open dialog, into the pattern you're on.
async function openPattern() {
  if (!patternFiles.supported()) {
    setStatus("Opening pattern files needs Chrome or Edge on a computer.", true);
    return;
  }
  const key = NamedFile.newKey();
  try {
    const opened = await patternFiles.open(key, { startIn: await patternsStart() });
    if (!opened) return;
    const pattern = readPatternFile(opened.bytes);
    if (!pattern) {
      await patternFiles.forget(key);
      setStatus(`"${opened.name}" isn't a Protein Grid pattern.`, true);
      return;
    }
    loadSavedPattern({ name: opened.name, ...pattern, fileKey: key });
  } catch (error) {
    setStatus(`Couldn't open it: ${error.message}`, true);
  }
}

// Loads a pattern from the library list, remembering its file so Save writes to it.
async function loadLibraryPattern(item) {
  let fileKey = null;
  try {
    const folder = await patternsStart();
    if (folder) {
      fileKey = NamedFile.newKey();
      await patternFiles.remember(fileKey, await folder.getFileHandle(`${item.name}.json`));
    }
  } catch {
    fileKey = null;
  }
  loadSavedPattern({ ...item, fileKey });
}

// Shows the saved patterns, in the library window.
async function showSavedPatterns() {
  if (!(await ensureLibrary())) return;
  openBrowser("patterns");
  $("pattern-search").focus();
  setStatus(patterns.items.length
    ? `Click Load on a pattern to put it into pattern ${state.current + 1}.`
    : "No saved patterns yet. Save, beside the pattern's name on the Grid tab, saves the one you're on.");
}

// Puts a saved pattern into the current pattern. Undo brings back what was there.
function loadSavedPattern(item) {
  stop();
  closeNoteEditor({ restoreFocus: false });
  remember();
  state.slots[state.current] = { bars: item.bars, notes: JSON.parse(JSON.stringify(item.notes)), name: item.name, fileKey: item.fileKey || null };
  if (item.lanes) state.slots[state.current].lanes = JSON.parse(JSON.stringify(item.lanes));
  state.slots[state.current].saved = patternSignature(state.slots[state.current]);
  if (item.sound) state.slots[state.current].sound = JSON.parse(JSON.stringify(item.sound));
  if (item.bpm) state.bpm = item.bpm;
  if (item.notes.length) {
    const lowest = Math.min(...item.notes.map((n) => n.note));
    state.lowOctave = Math.max(1, Math.min(6, Math.floor(lowest / 12) - 1));
  }
  state.page = 0;
  renderAll();
  saveSoon();
  setStatus(`Loaded "${item.name}" into pattern ${state.current + 1}${item.sound ? `, with its sound "${item.sound.name}"` : ""}. Undo brings back what was there.`);
  sendPatternSound();
}

function renderPatterns() {
  const ready = library.status === "ready";
  $("pattern-search").disabled = !ready;
  patternFilter.words = patterns.search;
  LibraryTags.bar($("pattern-tags"), patternFilter, patterns.items.map((item) => library.info[patternKey(item)]), renderPatterns, { disabled: !ready });
  const shown = ready ? patterns.items.filter((item) => LibraryTags.matches(patternFilter, item.name, library.info[patternKey(item)])) : [];
  $("patterns-empty").hidden = ready && shown.length > 0;
  $("patterns-empty").textContent = !ready
    ? "Patterns are saved in the library folder too. Click Choose library folder, beside Save."
    : patterns.items.length
      ? "No saved patterns match that search."
      : "No saved patterns yet. Save, beside the pattern's name on the Grid tab, saves the one you're on, and Save as asks where.";
  $("pattern-list").replaceChildren(...shown.map((item) => {
    const row = document.createElement("li");
    row.className = "library-row";
    const text = document.createElement("span");
    text.className = "library-name";
    text.textContent = item.name;
    const about = document.createElement("small");
    about.textContent = ` ${plural(item.bars, "bar")}, ${plural(item.notes.length, "note")}${item.bpm ? `, ${item.bpm} BPM` : ""}`;
    text.append(about);
    const pills = LibraryTags.pills(library.info[patternKey(item)]);
    if (pills) text.append(pills);
    const star = LibraryTags.star(isFavouritePattern(item), item.name, () => toggleFavourite(item, patternKey(item)));
    row.append(star, text,
      actionButton("Load", `Put it into pattern ${state.current + 1} on the Grid tab`, () => loadLibraryPattern(item)),
      actionButton("Tags", "Edit this pattern's tags", () => editTags(item.name, patternKey(item))),
      actionButton("Rename", "Rename this pattern and its file", async () => {
        const name = SoundFolder.cleanName(window.prompt("Rename this pattern", item.name) || "");
        if (!name || name === item.name) return;
        const fileName = SoundFolder.uniqueName(name, patterns.items.filter((other) => other !== item).map((other) => other.name));
        try {
          const folder = await patternFolder();
          const [file] = (await folder.list()).filter((entry) => entry.name === item.name);
          await folder.write(fileName, file.bytes);
          await folder.remove(item.name);
          // Its favourite and tags go with it.
          if (library.info[patternKey(item)]) {
            library.info[`${PATTERNS}/${fileName}`] = library.info[patternKey(item)];
            delete library.info[patternKey(item)];
            await library.saveInfo();
          }
        } catch (error) {
          setStatus(`Couldn't rename it: ${error.message}`, true);
        }
        await readPatterns();
        renderLibrary();
      }),
      actionButton("Delete", "Delete this pattern's file from the library folder", async () => {
        if (!window.confirm(`Delete "${item.name}.json" from the ${PATTERNS} folder?`)) return;
        try {
          await (await patternFolder()).remove(item.name);
          if (library.info[patternKey(item)]) {
            delete library.info[patternKey(item)];
            await library.saveInfo();
          }
        } catch (error) {
          setStatus(`Couldn't delete it: ${error.message}`, true);
        }
        await readPatterns();
        renderLibrary();
      }));
    return row;
  }));
}

const plural = (count, word, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;
const today = () => new Date().toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

// Saving needs the folder, so this says what to do when it isn't ready.
function libraryReady() {
  if (library.status === "ready") return true;
  const advice = {
    unsupported: "Saving sounds needs a library folder, which needs Chrome or Edge on a computer.",
    permission: "Click Allow library folder, beside Save, first, so the page can save to it.",
    missing: "The library folder can't be found. Click Choose library folder, beside Save.",
    none: "Click Choose library folder, beside Save, first, to pick where your sounds are saved.",
  };
  setStatus(advice[library.status], true);
  return false;
}

const sameBytes = (a, b) => a.length === b.length && a.every((byte, index) => byte === b[index]);

// Saves a whole dump as a file, unless the same sound is already there. Returns whether it was added.
async function addToLibrary(messages, from, { quiet = false } = {}) {
  if (!libraryReady()) return false;
  const bytes = messages.flat();
  const same = library.items.find((item) => sameBytes(item.bytes, bytes));
  if (same) {
    if (!quiet) setStatus(`"${same.name}" is already in the library.`);
    return false;
  }
  try {
    // New sounds go into the folder being looked at in the library window.
    const name = await library.add(ProteinDump.parse(messages).name || "Untitled", bytes, { from: `${from}, ${today()}` }, browser.dir || "");
    if (!quiet) setStatus(`Saved "${name}.syx" in "${library.folder.name}".`);
  } catch (error) {
    setStatus(`Couldn't save it to the library folder: ${error.message}`, true);
    return false;
  } finally {
    renderLibrary();
  }
  return true;
}

/* ---------- Capturing presets ---------- */

/* The Protein can't be asked for its sounds, so capturing keeps listening, and saves each
   sound it sends into the library as it arrives. Step through the presets on the Protein,
   pressing Send on each, to fill the library with them. Sounds already there are skipped. */
const CAPTURE_STALL_MS = 3000; // A sound that stops arriving partway didn't come through.

async function toggleCapture() {
  if (state.capture) {
    stopCapture();
    return;
  }
  if (state.reading || state.teach) {
    setStatus("Finish reading or teaching first.", true);
    return;
  }
  if (!libraryReady()) return;
  if (!(await allowSysex())) return;
  state.capture = { take: ProteinLibrary.collector(), saved: 0, already: 0, broken: 0, failed: 0, last: "", stall: null, queue: Promise.resolve() };
  renderCapture();
  setStatus(`Capturing presets. On the Protein, choose a preset, then press Presets, open the Actions menu and choose Send. Do the same for each preset you want. Click Stop capture when you're done.`);
}

// Runs one step after the last, so a step that fails is reported, and doesn't stop the ones after it.
function queueCapture(capture, step) {
  capture.queue = capture.queue.then(step).catch((error) => {
    capture.failed += 1;
    capture.last = `Something went wrong saving a sound: ${String(error.message).replace(/\.?$/, ".")}`;
    if (state.capture === capture) renderCapture();
  });
}

function captureMessage(data) {
  const capture = state.capture;
  capture.heard = new Date();
  const { dump, broken, other } = capture.take.add(Array.from(data));
  if (other) {
    // Not part of a sound, so it's reported rather than passed over without a word.
    const start = hex(data.slice(0, 8));
    const empty = ProteinDump.isEmpty(Array.from(data));
    queueCapture(capture, () => {
      capture.last = empty
        ? "That sound came with nothing in it, as slots from 117 up do. Save it to a slot at 116 or below and send it from there."
        : `The Protein sent a SysEx message that isn't a sound dump (${data.length} bytes, starting ${start}), so nothing was saved.`;
      if (state.capture === capture) renderCapture();
    });
    return;
  }
  window.clearTimeout(capture.stall);
  if (broken) noteBroken(capture);
  if (capture.take.pending()) {
    capture.stall = window.setTimeout(() => {
      if (state.capture !== capture || !capture.take.pending()) return;
      capture.take.reset();
      noteBroken(capture);
    }, CAPTURE_STALL_MS);
  }
  // Saved one at a time, so the same sound sent twice is only saved once.
  if (dump) queueCapture(capture, () => keepCaptured(capture, dump));
}

// Noted in turn with the sounds being saved, so the status keeps to the order they came in.
function noteBroken(capture) {
  queueCapture(capture, () => noteBrokenNow(capture));
}

function noteBrokenNow(capture) {
  capture.broken += 1;
  capture.last = "A sound didn't arrive whole, so it wasn't saved. Send it again.";
  if (state.capture === capture) renderCapture();
}

async function keepCaptured(capture, messages) {
  let name = "Untitled";
  try {
    name = ProteinDump.parse(messages).name || name;
  } catch {
    // The library names it.
  }
  if (library.items.some((item) => sameBytes(item.bytes, messages.flat()))) {
    capture.already += 1;
    capture.last = `"${name}" is in the library already.`;
  } else if (await addToLibrary(messages, "Captured from the Protein", { quiet: true })) {
    capture.saved += 1;
    capture.last = `Saved "${name}".`;
  } else {
    capture.failed += 1;
    capture.last = `Couldn't save "${name}" to the library folder.`;
  }
  if (state.capture === capture) renderCapture();
}

function captureSummary(capture) {
  const parts = [`${plural(capture.saved, "sound")} saved`];
  if (capture.already) parts.push(`${capture.already} already in the library`);
  if (capture.broken) parts.push(`${capture.broken} that didn't arrive whole`);
  if (capture.failed) parts.push(`${capture.failed} that couldn't be saved`);
  return parts.join(", ");
}

function renderCapture() {
  const capture = state.capture;
  $("library-capture").textContent = capture ? `Stop capture (${capture.saved})` : "Capture presets";
  $("library-capture").setAttribute("aria-pressed", String(Boolean(capture)));
  $("library-add").disabled = Boolean(capture) || library.status !== "ready";
  if (!capture) return;
  const heard = capture.heard ? ` Last heard at ${capture.heard.toLocaleTimeString()}.` : " Nothing heard from the Protein yet.";
  setStatus(`Capturing: ${captureSummary(capture)}. ${capture.last}${heard}`, Boolean(capture.failed));
}

async function stopCapture() {
  const capture = state.capture;
  if (!capture) return;
  window.clearTimeout(capture.stall);
  state.capture = null;
  renderCapture();
  // Lets a sound that has just arrived finish saving.
  await capture.queue;
  const resend = capture.broken ? " Send any that didn't arrive whole again, with Add from Protein." : "";
  setStatus(`Stopped capturing: ${captureSummary(capture)}.${resend}`, Boolean(capture.failed));
}

function libraryDump(item) {
  try {
    const [messages] = ProteinLibrary.split(item.bytes);
    return { messages, dump: ProteinDump.parse(messages) };
  } catch (error) {
    setStatus(`"${item.name}" can't be read: ${error.message}`, true);
    return null;
  }
}

// Sends the settings the page knows how to read, as with a saved sound.
function loadLibrarySettings(item) {
  if (!state.readMap) {
    setStatus("Click Teach reading on the Synth tab once first, so the page can find your mapped settings in a sound.", true);
    return;
  }
  const found = libraryDump(item);
  if (!found) return;
  const values = ProteinDump.read(found.dump.values, state.readMap.map, state.readMap.fx);
  const read = Object.keys(values).length;
  if (!read) {
    setStatus(`Teach reading didn't learn where any settings are, so nothing could be read from "${item.name}". Map some settings on the Synth tab, then click Teach reading again.`, true);
    return;
  }
  const keyed = onLayer(values);
  const mapped = Object.keys(keyed).filter((key) => knownKey(key) && state.mappings[key] !== undefined).length;
  state.varyOriginal = layerValues();
  state.varyLatest = null;
  applySound(keyed);
  state.varyLatest = layerValues();
  renderVary(false);
  saveSoon();
  const layer = `layer ${state.layer}`;
  let sent;
  if (!state.output) sent = `Loaded "${item.name}" on the Synth tab, but no MIDI output is connected, so nothing reached the Protein.`;
  else if (!mapped) sent = `Read ${plural(read, "setting")} from "${item.name}", but none of them is mapped on ${layer}, so nothing was sent.${state.layer === "A" ? "" : " Switch to layer A, or map them on this layer."}`;
  else if (mapped < read) sent = `Sent ${mapped} of the ${plural(read, "setting")} read from "${item.name}". ${read - mapped === 1 ? "The other one isn't" : `The other ${read - mapped} aren't`} mapped on ${layer}.`;
  else sent = `Sent ${plural(read, "setting")} of "${item.name}".`;
  setStatus(`${sent} Only settings Teach reading found are sent; the rest of the sound stays as it is on the Protein. Hear original on the Synth tab brings back the sound you had.`, !state.output || !mapped);
}

/* The dump exactly as it arrived, a message at a time, so the Protein can keep up. A dump
   is 6 messages of about 1000 bytes. Each takes about a third of a second at MIDI's
   31250 baud, and the Protein needs time to take each one in. Sent close together, it
   kept the first, which has the name, and lost the rest, so the name changed but not the
   sound. So each message waits until the last has had time to arrive, and a little more. */
const SEND_BYTE_MS = 0.32; // One byte at 31250 baud: 10 bits.
const SEND_SETTLE_MS = 150;
const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

async function sendWholeSound(item) {
  if (state.sendingSound) {
    setStatus(`Still sending "${state.sendingSound}". Wait for it to finish.`, true);
    return;
  }
  const found = libraryDump(item);
  if (!found) return;
  if (!state.sendWarned && !window.confirm("Sending a whole sound hasn't been tried on a Protein yet. It may replace the sound you're playing, and it isn't known whether it also writes over a memory slot. Keep a copy of anything you want first. Send it?")) return;
  if (!(await allowSysex())) return;
  if (!state.output) {
    setStatus("No MIDI output connected. Connect the Protein first.", true);
    return;
  }
  state.sendWarned = true;
  state.sendingSound = item.name;
  const port = state.output;
  const total = found.messages.length;
  try {
    for (const [index, message] of found.messages.entries()) {
      setStatus(`Sending "${item.name}" to the Protein: part ${index + 1} of ${total}...`);
      port.send(message);
      await wait(Math.ceil(message.length * SEND_BYTE_MS) + SEND_SETTLE_MS);
    }
  } catch (error) {
    setStatus(`Sending failed: ${error.message}`, true);
    return;
  } finally {
    state.sendingSound = null;
  }
  if (state.readMap) {
    resetVary();
    Object.assign(state.values, ProteinDump.read(found.dump.values, state.readMap.map, state.readMap.fx));
    saveSoon();
  }
  setStatus(`Sent the whole of "${item.name}" to the Protein, all ${total} parts. If the name changed but the sound didn't, say so: the Protein may need longer between parts.`);
}

/* Sounds can be saved as .syx files anywhere on this computer, and opened from anywhere,
   with the Mac's own Save and Open dialogs. Chrome remembers the last folder used. */
const soundFiles = NamedFile.create({
  db: "protein-grid-files", id: "protein-grid-sounds", extension: ".syx", description: "Protein sound",
});
const SOUND_TYPES = [{ description: "Protein sound", accept: { "application/octet-stream": [".syx"] } }];

// Asks where to save a sound, or downloads it where Chrome can't ask.
async function saveSoundAs(name, bytes) {
  const safe = String(name || "Untitled").replace(/[\\/:*?"<>|]+/g, " ").trim() || "Untitled";
  if (!soundFiles.supported()) {
    downloadBytes(`${safe}.syx`, bytes);
    setStatus(`Saved "${safe}.syx" to your downloads.`);
    return;
  }
  try {
    const saved = await soundFiles.saveAs("sound-export", safe, new Uint8Array(bytes));
    if (saved) setStatus(`Saved "${saved.handle.name}".`);
  } catch (error) {
    setStatus(`Couldn't save it: ${error.message}`, true);
  }
}

// Opens .syx files from anywhere, adding their sounds to the library.
async function openSoundFiles() {
  if (!libraryReady()) return;
  if (!window.showOpenFilePicker) {
    $("library-import-file").click();
    return;
  }
  let handles;
  try {
    handles = await window.showOpenFilePicker({ id: "protein-grid-sounds", types: SOUND_TYPES, multiple: true });
  } catch (error) {
    if (error.name !== "AbortError") setStatus(`Couldn't open that: ${error.message}`, true);
    return;
  }
  const files = await Promise.all(handles.map((handle) => handle.getFile()));
  await importLibrary(files);
}

function downloadBytes(name, bytes) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }));
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function importLibrary(files) {
  if (!libraryReady()) return;
  const list = [].concat(files);
  const named = list.length === 1 ? list[0].name : plural(list.length, "file");
  let found = 0;
  let added = 0;
  for (const file of list) {
    const dumps = ProteinLibrary.split(new Uint8Array(await file.arrayBuffer())).filter((messages) => {
      try {
        ProteinDump.parse(messages);
        return true;
      } catch (error) {
        return false;
      }
    });
    found += dumps.length;
    for (const messages of dumps) {
      if (await addToLibrary(messages, file.name, { quiet: true })) added += 1;
      else if (library.status !== "ready") return;
    }
  }
  if (!found) {
    setStatus(`${named} ${list.length === 1 ? "has" : "have"} no complete Protein sounds.`, true);
    return;
  }
  const same = found - added;
  setStatus(`Added ${plural(added, "sound")} from ${named}.${same ? ` ${same === 1 ? "1 was" : `${same} were`} already in the library, or couldn't be saved.` : ""}`);
}

function exportAllLibrary() {
  if (!library.items.length) {
    setStatus("The library is empty.", true);
    return;
  }
  saveSoundAs(`protein-library-${new Date().toISOString().slice(0, 10)}`, library.items.flatMap((item) => [...item.bytes]));
}

function actionButton(label, title, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.title = title;
  button.addEventListener("click", onClick);
  return button;
}

/* Favourites and tags are kept in the library folder's info file: with each sound's
   details, by its name, and for each saved pattern by "Patterns/" and its name. See
   library-tags.js, which works the same in every grid. */
const patternKey = (item) => `${PATTERNS}/${item.name}`;
const isFavourite = (item) => Boolean(library.info[item.name]?.favourite);
const isFavouritePattern = (item) => Boolean(library.info[patternKey(item)]?.favourite);
const tagsOf = (key) => LibraryTags.format(LibraryTags.of(library.info[key]));
const soundFilter = LibraryTags.filter();
const patternFilter = LibraryTags.filter();

async function changeInfo(key, edit) {
  const kept = LibraryTags.tidy(edit({ ...(library.info[key] || {}) }) || library.info[key] || {});
  if (kept) library.info[key] = kept;
  else delete library.info[key];
  try {
    await library.saveInfo();
  } catch (error) {
    setStatus(`Couldn't save that to the library folder: ${error.message}`, true);
  }
  renderLibrary();
}

const toggleFavourite = (item, key = item.name) => changeInfo(key, (entry) => ({ ...entry, favourite: !entry.favourite }));

function editTags(name, key) {
  const known = LibraryTags.counts(Object.values(library.info)).map((entry) => entry.tag);
  const answer = LibraryTags.ask(name, library.info[key], known);
  if (answer !== null) changeInfo(key, (entry) => ({ ...entry, tags: answer }));
}

/* Selecting many sounds at once, to delete them together. Select shows a box beside each
   sound; Shift-click a box to select every sound between it and the last one clicked.
   Deleted sounds are moved into a Deleted folder inside the library folder, so they can
   be put back by moving the files out again. */
const selection = { on: false, names: new Set(), last: null };
const DELETED = "Deleted";

function toggleSelecting(on = !selection.on) {
  selection.on = on;
  selection.names.clear();
  selection.last = null;
  renderLibrary();
}

function pickSound(name, shown, range) {
  const names = shown.map((item) => item.name);
  const want = !selection.names.has(name);
  if (range && selection.last !== null && names.includes(selection.last)) {
    const [from, to] = [names.indexOf(selection.last), names.indexOf(name)].sort((a, b) => a - b);
    for (const other of names.slice(from, to + 1)) {
      if (want) selection.names.add(other);
      else selection.names.delete(other);
    }
  } else if (want) selection.names.add(name);
  else selection.names.delete(name);
  selection.last = name;
  renderLibrary();
}

async function deleteSelected() {
  const items = library.items.filter((item) => selection.names.has(item.name));
  if (!items.length || !libraryReady()) return;
  const what = items.length === 1 ? `"${shortName(items[0])}"` : plural(items.length, "sound");
  if (!window.confirm(`Delete ${what}? ${items.length === 1 ? "It's" : "They're"} moved into the "${DELETED}" folder inside "${library.folder.name}", so you can put ${items.length === 1 ? "it" : "them"} back by moving the files out.`)) return;
  let moved = 0;
  try {
    const bin = await library.subfolder(DELETED);
    const taken = (await bin.list()).map((file) => file.name);
    for (const item of items) {
      const name = SoundFolder.uniqueName(shortName(item), taken);
      await bin.write(name, item.bytes);
      taken.push(name);
      await library.remove(item);
      selection.names.delete(item.name);
      moved += 1;
    }
    setStatus(`Moved ${plural(moved, "sound")} into the "${DELETED}" folder.`);
  } catch (error) {
    setStatus(`Deleted ${plural(moved, "sound")}, then couldn't go on: ${error.message}`, true);
  }
  renderLibrary();
}

/* Each sound's own tempo, read from its file, which the Library shows and can change. A
   changed sound is saved to its file; Send whole sound puts it on the Protein. */
const tempoCache = new WeakMap();
function soundTempo(item) {
  if (!tempoCache.has(item.bytes)) {
    let bpm = null;
    try {
      bpm = ProteinDump.tempoOf(ProteinDump.parse(ProteinLibrary.split(item.bytes)[0]).values);
    } catch (error) {
      bpm = null;
    }
    tempoCache.set(item.bytes, bpm);
  }
  return tempoCache.get(item.bytes);
}

function askTempo(what, current) {
  const { min, max } = ProteinDump.TEMPO;
  const answer = window.prompt(`Tempo for ${what}, in BPM (${min} to ${max})`, current ?? "");
  if (answer === null || !answer.trim()) return null;
  const bpm = Math.round(Number(answer));
  if (!Number.isFinite(Number(answer)) || bpm < min || bpm > max) {
    setStatus(`The tempo has to be a number from ${min} to ${max}.`, true);
    return null;
  }
  return bpm;
}

async function setTempoOf(items, bpm) {
  let changed = 0;
  try {
    for (const item of items) {
      if (soundTempo(item) === bpm) continue;
      const [messages] = ProteinLibrary.split(item.bytes);
      await library.update(item, ProteinDump.setTempo(messages, bpm).flat());
      changed += 1;
    }
  } catch (error) {
    setStatus(`Set ${plural(changed, "sound")} to ${bpm} BPM, then couldn't go on: ${error.message}`, true);
    renderLibrary();
    return;
  }
  const what = items.length === 1 ? `"${shortName(items[0])}"` : plural(items.length, "sound");
  setStatus(changed
    ? `Set ${what} to ${bpm} BPM and saved ${changed === 1 ? "it" : "them"}. Send whole sound puts ${items.length === 1 ? "it" : "one"} on the Protein with the new tempo.`
    : `${items.length === 1 ? `"${shortName(items[0])}" is` : "They're all"} already at ${bpm} BPM.`);
  renderLibrary();
}

function editTempo(item) {
  const bpm = askTempo(`"${item.name}"`, soundTempo(item));
  if (bpm !== null && libraryReady()) setTempoOf([item], bpm);
}

function tempoSelected() {
  const items = library.items.filter((item) => selection.names.has(item.name));
  if (!items.length) return;
  const tempos = [...new Set(items.map(soundTempo))];
  const bpm = askTempo(items.length === 1 ? `"${shortName(items[0])}"` : plural(items.length, "sound"), tempos.length === 1 ? tempos[0] : null);
  if (bpm !== null && libraryReady()) setTempoOf(items, bpm);
}

function renderLibrary() {
  renderPatterns();
  renderPatternSound();
  const ready = library.status === "ready";
  const folderState = {
    unsupported: ["Choose library folder", "Saving sounds to a folder needs Chrome or Edge on a computer."],
    none: ["Choose library folder", "Choose or create a folder on this computer for your sounds. Each sound is saved there as its own .syx file."],
    permission: ["Allow library folder", `Allow the page to use "${library.folder?.name}" again.`],
    missing: ["Choose library folder", `Couldn't read "${library.folder?.name}". Choose it again.`],
    ready: ["Change folder", ""],
  }[library.status];
  LibraryButton.render($("library-folder"), $("library-where"), library.status, library.folder?.name);
  const skipped = library.skipped ? ` ${library.skipped} files there aren't single Protein sounds, so they're left out.` : "";
  $("library-state").textContent = ready ? `"${library.folder.name}": ${plural(library.items.length, "sound")}.${skipped}` : folderState[1];
  for (const id of ["library-add", "library-capture", "library-import", "library-export-all", "library-search", "library-select"]) $(id).disabled = !ready;
  if (state.capture) $("library-add").disabled = true;

  const fromOf = (item) => library.info[item.name]?.from || "";
  soundFilter.favourites = state.favouritesOnly;
  soundFilter.words = state.librarySearch;
  LibraryTags.bar($("sound-tags"), soundFilter, library.items.map((item) => library.info[item.name]), () => {
    state.favouritesOnly = soundFilter.favourites;
    saveSoon();
    renderLibrary();
  }, { disabled: !ready });
  const here = browser.dir === null ? library.items : library.items.filter((item) => dirOf(item.name) === browser.dir);
  const shown = ready ? here.filter((item) => LibraryTags.matches(soundFilter, shortName(item), library.info[item.name], fromOf(item))) : [];
  const places = ready ? ["", ...library.folders] : [];
  if (!ready && selection.on) toggleSelecting(false);
  for (const name of [...selection.names]) if (!library.items.some((item) => item.name === name)) selection.names.delete(name);
  $("library-select").setAttribute("aria-pressed", String(selection.on));
  $("library-select-bar").hidden = !selection.on;
  const picked = selection.names.size;
  const allShown = shown.length > 0 && shown.every((item) => selection.names.has(item.name));
  $("library-select-count").textContent = picked ? `${plural(picked, "sound")} selected` : "Click the boxes to select sounds. Shift-click selects a run of them.";
  $("library-select-all").textContent = allShown ? "Select none" : `Select all ${shown.length === library.items.length ? "" : "shown "}(${shown.length})`;
  $("library-select-all").disabled = !shown.length;
  $("library-select-all").onclick = () => {
    for (const item of shown) {
      if (allShown) selection.names.delete(item.name);
      else selection.names.add(item.name);
    }
    renderLibrary();
  };
  $("library-delete-selected").disabled = !picked;
  $("library-tempo-selected").disabled = !picked;
  $("library-delete-selected").textContent = picked ? `Delete ${picked}` : "Delete";
  $("library-empty").hidden = !ready || shown.length > 0;
  $("library-empty").textContent = !library.items.length
    ? "No sounds in this folder yet. Add one from the Protein, or open a .syx file."
    : !here.length ? "No sounds in this folder yet. Drag one onto it, or use Move to."
    : state.favouritesOnly && !library.items.some(isFavourite)
      ? "No favourites yet. Click the star beside a sound to make it one."
      : "No sounds match.";
  $("library-list").replaceChildren(...shown.map((item) => {
    const row = document.createElement("li");
    row.className = "library-row";
    if (selection.on) {
      const box = document.createElement("input");
      box.type = "checkbox";
      box.className = "library-pick";
      box.checked = selection.names.has(item.name);
      box.setAttribute("aria-label", `Select ${shortName(item)}`);
      box.addEventListener("click", (event) => {
        event.preventDefault();
        pickSound(item.name, shown, event.shiftKey);
      });
      row.classList.toggle("picked", box.checked);
      row.append(box);
    }
    const favourite = isFavourite(item);
    const star = LibraryTags.star(favourite, shortName(item), () => toggleFavourite(item));
    const text = document.createElement("span");
    text.className = "library-name";
    text.textContent = shortName(item);
    const from = document.createElement("small");
    const where = browser.dir === null && dirOf(item.name) ? `${dirOf(item.name)}: ` : "";
    from.textContent = `${where}${fromOf(item) || "Added to the folder by hand"}`;
    text.append(from);
    const pills = LibraryTags.pills(library.info[item.name]);
    if (pills) text.append(pills);
    const bpm = soundTempo(item);
    const tempo = actionButton(bpm === null ? "-- BPM" : `${bpm} BPM`, "This sound's own tempo. Click to change it", () => editTempo(item));
    tempo.className = "tempo";
    tempo.disabled = bpm === null;
    row.append(star, text, tempo,
      actionButton("Load settings", "Send this sound's mapped settings to the Protein", () => loadLibrarySettings(item)),
      actionButton("Send whole sound", "Send the complete sound to the Protein. Not yet tried on a Protein.", () => sendWholeSound(item)),
      actionButton("Save to\u2026", "Save a copy of this sound as a .syx file anywhere on this computer", () => saveSoundAs(shortName(item), item.bytes)),
      actionButton("Tags", "Edit this sound's tags", () => editTags(shortName(item), item.name)),
      ...(places.length > 1 ? [moveSelect(item, places)] : []),
      actionButton("Rename", "Rename this sound and its file", async () => {
        const name = window.prompt("Rename this sound", shortName(item))?.trim();
        if (!name) return;
        try {
          await library.rename(item, name);
        } catch (error) {
          setStatus(`Couldn't rename it: ${error.message}`, true);
        }
        renderLibrary();
      }),
      actionButton("Delete", "Delete this sound's file from the library folder", async () => {
        if (!window.confirm(`Delete "${shortName(item)}.syx" from the library folder?`)) return;
        try {
          await library.remove(item);
        } catch (error) {
          setStatus(`Couldn't delete it: ${error.message}`, true);
        }
        renderLibrary();
      }));
    if (places.length > 1) {
      row.draggable = true;
      row.ondragstart = (event) => {
        event.dataTransfer.setData("text/protein-sound", item.name);
        event.dataTransfer.effectAllowed = "move";
      };
    }
    return row;
  }));
  renderTree();
  renderFavourites();
}

// A menu that moves a sound into another folder of the library.
function moveSelect(item, places) {
  const move = document.createElement("select");
  move.title = "Move this sound into another folder";
  move.append(new Option("Move to\u2026", ""), ...places.filter((dir) => dir !== dirOf(item.name))
    .map((dir) => new Option(dir ? dir.replaceAll("/", " / ") : `${library.folder.name} (top)`, `>${dir}`)));
  move.onchange = () => {
    if (move.value) moveSound(item, move.value.slice(1));
  };
  return move;
}

/* ---------- Recording ---------- */

let recorder = null;
let click = null;

function moveRecordCursor(time) {
  if (time < state.windowStart || time >= state.windowStart + state.windowSpan) {
    goToPage(Math.floor(time / (state.pageBars * BAR)));
  }
  selectSteps(time, time);
}

function setUpRecorder() {
  click = Recorder.createClick({ storageKey: "protein-grid-click", button: $("click") });
  recorder = Recorder.create({
    notes,
    makeNote: (fields) => ({ ...fields, probability: 100 }),
    // Off keeps each note as long as it was held.
    fixedLength: (time) => (state.newLength === "off" ? null : newNoteLength(time)),
    resolution: () => state.resolution,
    length: () => lengthPulses(),
    playing: () => state.playing,
    pulseAt,
    startStep: () => (state.selection ? state.selection.start : 0),
    moveCursor: moveRecordCursor,
    begin: () => {
      closeNoteEditor({ restoreFocus: false });
      remember();
      state.knobTake = new Map();
      renderChrome();
    },
    added: (item) => {
      if (needsRowsFor([item])) renderGrid();
      else repaintFor([item]);
      renderChrome();
      saveSoon();
    },
    lengthened: () => {
      renderNoteBars();
      saveSoon();
    },
    status: setStatus,
    thru: ([status, note, velocity]) => {
      if (state.output) state.output.send([status | state.channel, note, velocity]);
    },
    isInstrument: (port) => port === state.input,
  }, { storageKey: "protein-grid-record-input", button: $("record"), input: $("record-input"), channel: $("record-channel"), snap: $("record-snap") });
}

function sendNote(note, velocity, atTime, lengthMs) {
  if (!state.output) return;
  const value = Math.max(1, Math.min(127, Math.round(velocity * 127)));
  recorder.sent(note, atTime);
  try {
    state.output.send([0x90 | state.channel, note, value], atTime);
    state.output.send([0x80 | state.channel, note, 0], atTime + lengthMs);
  } catch (error) {
    setStatus(`MIDI send failed: ${error.message}`, true);
    stop();
  }
}

// A note name plays its note for as long as it's held down.
function holdNoteOn(element, note) {
  element.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (!state.output) {
      setStatus("No MIDI output connected.", true);
      return;
    }
    const output = state.output;
    const channel = state.channel;
    const now = performance.now();
    recorder.sent(note, now);
    output.send([0x90 | channel, note, 127]);
    element.classList.add("held");
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      output.send([0x80 | channel, note, 0]);
      element.classList.remove("held");
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) element.removeEventListener(type, release);
    };
    // Captures the pointer, so letting go anywhere ends the note.
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      // It still ends when let go over the name.
    }
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) element.addEventListener(type, release);
    // In case the grid is redrawn while the name is held.
    window.addEventListener("pointerup", release, { once: true });
  });
}

function audition(noteList, velocity = 1) {
  if (!noteList.length) return;
  if (!state.output) {
    setStatus("No MIDI output connected.", true);
    return;
  }
  const now = performance.now();
  noteList.forEach((note) => sendNote(note, velocity, now, 220));
}

/* ---------- Playback ---------- */

const ticker = new Worker(URL.createObjectURL(new Blob(
  ["setInterval(() => postMessage(0), 25);"], { type: "text/javascript" })));
ticker.onmessage = () => { if (state.playing) schedule(); };

const msPerPulse = () => 60000 / (currentBpm() * PPQ);
const sendingClock = () => $("clock").checked;

function currentBpm() {
  const value = Number($("bpm").value);
  return value >= 20 && value <= 300 ? value : 120;
}

/* A song from Song Grid while it plays one: { bars, loop, cues, pulse, muted }. Each cue
   starts a pattern from its first step, or silence, at a bar, and the song ends or loops
   after its last bar. The part arrives just before Song Grid starts playback. See sync.js. */
let song = null;
let pendingSong = null;

// Called at the start of each chunk. Returns false once the song has ended.
// What a song's cue asks for besides its pattern: a tempo, and a preset by program change.
function setSongBpm(bpm) {
  if (bpm === currentBpm()) return;
  state.bpm = bpm;
  $("bpm").value = bpm;
}

function sendProgram(program, atTime) {
  if (state.output) state.output.send([0xC0 | state.channel, program], atTime);
}

// Notes shift by the song section's transpose, kept in range.
const songNote = (note) => Math.max(0, Math.min(127, note + (song?.transpose || 0)));

function followSong() {
  if (song.pulse % BAR !== 0) return true;
  // Each bar after the first moves the song on, following any move from Song Grid.
  if (song.pulse > 0 && !Sync.songNextBar(song)) {
    stop({ fromLink: true });
    setStatus("The song has ended.");
    return false;
  }
  const bar = song.bar;
  const cue = Sync.songCue(song, bar);
  if (cue) {
    song.off = cue.pattern === null;
    if (!song.off && cue.pattern !== state.current) switchTo(cue.pattern);
    song.transpose = cue.transpose || 0;
    if (cue.bpm) setSongBpm(cue.bpm);
    if (Number.isInteger(cue.program)) sendProgram(cue.program, state.nextTime);
    state.nextPulse = 0;
    setStatus(song.off ? `Song: silent from bar ${bar + 1}.` : `Song: pattern ${cue.pattern + 1} from bar ${bar + 1}.`);
  }
  // Song Grid's mute and solo buttons can silence this grid from any bar.
  song.muted = song.off || Sync.songSilenced(song);
  return true;
}

// Notes played while their key is still held while recording. Each one sounds until
// its key is let go, so playing over it doesn't cut it short, and it's heard even with
// the synth's Local off.
const heldSounding = new Map();

function startHeldNote(item, note, atTime) {
  if (!state.output || heldSounding.has(item)) return;
  recorder.sent(note, atTime);
  const value = Math.max(1, Math.min(127, Math.round(item.velocity * 127)));
  state.output.send([0x90 | state.channel, note, value], atTime);
  heldSounding.set(item, { note, at: atTime });
}

function releaseHeldNotes({ all = false } = {}) {
  for (const [item, held] of heldSounding) {
    if (!all && recorder?.holding(item)) continue;
    if (state.output) state.output.send([0x80 | state.channel, held.note, 0], Math.max(performance.now(), held.at + 1));
    heldSounding.delete(item);
  }
}

function schedule() {
  releaseHeldNotes();
  const horizon = performance.now() + SCHEDULE_AHEAD_MS;
  let ms = msPerPulse();
  while (state.nextTime < horizon) {
    if (song && !followSong()) return;
    ms = msPerPulse(); // A song can change the tempo at a bar.
    const playing = song?.muted ? { notes: [], bars: slot().bars } : slot();
    const from = state.nextPulse;
    const to = from + CHUNK_PULSES;
    if (sendingClock() && from % CLOCK_PULSES === 0 && state.output) {
      state.output.send([0xF8], state.nextTime);
    }
    if (from % PPQ === 0 && !state.sendOnce) click.at(state.nextTime, from % (4 * PPQ) === 0);
    if (!song?.muted) scheduleMotions(from, to, ms);
    for (const note of playing.notes) {
      if (note.time >= from && note.time < to && Math.random() * 100 < (note.probability ?? 100)) {
        // A note whose key is still held starts, and ends when the key is let go.
        if (recorder?.holding(note)) {
          startHeldNote(note, songNote(note.note), state.nextTime + (note.time - from) * ms);
          continue;
        }
        for (const part of Music.noteParts(note)) {
          sendNote(songNote(note.note), note.velocity, state.nextTime + (part.time - from) * ms, part.length * ms);
        }
      }
    }
    state.nextTime += CHUNK_PULSES * ms;
    if (song) song.pulse += CHUNK_PULSES;
    state.nextPulse = to >= lengthPulses(playing) ? 0 : to;
    if (state.nextPulse === 0 && !song) {
      if (state.queued !== null) switchTo(state.queued);
      else advanceChain();
    }
  }
}

const chainList = () => (state.chainOn ? Music.parseChain(state.chain) || [] : []);

function advanceChain() {
  const chain = chainList();
  if (!chain.length) return;
  state.chainPos = (state.chainPos + 1) % chain.length;
  if (chain[state.chainPos] !== state.current) switchTo(chain[state.chainPos]);
  setStatus(`Chain: pattern ${chain[state.chainPos] + 1}, ${state.chainPos + 1} of ${chain.length}.`);
}

function setChain(text) {
  state.chain = text;
  const valid = Music.parseChain(text) !== null;
  $("chain").setAttribute("aria-invalid", String(!valid));
  if (!valid) setStatus("A chain is pattern numbers from 1 to 16, such as 1 1 2 3.", true);
  saveSoon();
}

// Plays the pattern's drawn knob movements. Each pass starts from the slider's value, as
// the movements only cover part of the pattern.
function scheduleMotions(from, to, ms) {
  const lanes = lanesFor();
  if (!lanes) return;
  const length = lengthPulses();
  for (const [id, points] of Object.entries(lanes)) {
    if (knobHeld(id)) continue;
    if (from === 0 && state.values[id] !== undefined) sendParam(id, state.values[id], state.nextTime);
    for (const point of points) {
      if (point.time >= from && point.time < to && point.time < length) {
        sendParam(id, point.value, state.nextTime + (point.time - from) * ms);
      }
    }
  }
}

function restoreAfterMotions() {
  const lanes = lanesFor();
  if (!lanes) return;
  for (const id of Object.keys(lanes)) {
    if (state.values[id] !== undefined) sendParam(id, state.values[id], performance.now() + SCHEDULE_AHEAD_MS + 25);
  }
}

/* ---------- Recording knob turns ---------- */

// Controllers this page sent lately, so the synth echoing one back isn't recorded.
const sentControllers = new Map();
const ECHO_MS = 60;
const HOLD_MS = 400; // A knob turned this recently isn't played from its lane.

function isEcho(cc, value, at) {
  const sent = sentControllers.get(cc);
  return Boolean(sent) && sent.value === value && Math.abs(at - sent.at) < ECHO_MS;
}

// While recording and playing, a knob turned on the synth writes its movement into this
// pattern's lane for it, where in the pattern it was turned. Undo takes back the take.
function recordKnob(key, value, at) {
  // Playback starts just after Play is pressed, so a turn before then isn't in the pattern yet.
  if (!recorder?.on || !state.playing || at < (state.playStartAt ?? 0)) return false;
  const length = lengthPulses();
  const time = Math.max(0, Math.min(length - MOTION_TICKS, Math.floor(pulseAt(at) / MOTION_TICKS) * MOTION_TICKS));
  state.knobTake ??= new Map();
  const last = state.knobTake.get(key);
  const lanes = editableLanes();
  lanes[key] ??= [];
  const points = lanes[key];
  // Knobs send fewer messages when turned slowly, so short gaps are filled in.
  const gap = last ? time - last.time : 0;
  if (last && gap > 0 && gap <= 16 * MOTION_TICKS) {
    const count = gap / MOTION_TICKS;
    for (let index = 1; index <= count; index += 1) {
      setLanePoint(points, last.time + index * MOTION_TICKS, Math.round(last.value + (value - last.value) * (index / count)), false);
    }
  } else {
    setLanePoint(points, time, value, false);
  }
  points.sort((a, b) => a.time - b.time);
  state.knobTake.set(key, { time, value, at });
  if (!last) {
    if (state.showLane) state.laneParam = key;
    setStatus(`Recording ${knobName(key)} into the Knobs lane. Undo takes back the whole take.`);
    renderChrome();
  }
  if (state.showLane) renderLane();
  saveSoon();
  return true;
}

// A knob being turned plays as it's turned, not from its lane.
function knobHeld(key) {
  const last = state.knobTake?.get(key);
  return Boolean(last) && recorder?.on && performance.now() - last.at < HOLD_MS;
}

const knobName = (key) => keyName(key);

/* ---------- Drawing knob movements ---------- */

const MOTION_TICKS = 30; // 8 points per 1/16 step.

// Movements drawn for a pattern, keyed by setting.
const lanesFor = (index = state.current) => state.slots[index].lanes || null;

function editableLanes() {
  slot().lanes ??= {};
  return slot().lanes;
}

// Only mapped settings can move, along with any that already have movements.
function fillLaneOptions() {
  const lanes = lanesFor() || {};
  const select = $("lane-cc");
  const shown = [...new Set(LAYERS.flatMap((layer) => ProteinParams.ALL.map((param) => layerKey(param.id, layer))))]
    .filter((key) => state.mappings[key] !== undefined || lanes[key]?.length);
  select.replaceChildren(...shown.map((key) => {
    const { layer, id } = splitKey(key);
    const where = SHARED.has(id) ? "All" : layer;
    return new Option(`${lanes[key]?.length ? "* " : ""}${where}: ${SECTION_OF.get(id).name} ${ProteinParams.BY_ID.get(id).name}`, key);
  }));
  if (!shown.length) select.append(new Option("Map a setting on the Synth tab first", ""));
  if (!shown.includes(state.laneParam)) state.laneParam = shown[0] || "";
  select.value = state.laneParam;
  // Keeps the choice when redrawing, and otherwise suggests the next pattern.
  const target = $("lane-copy-target");
  const chosen = Number(target.value);
  const others = state.slots.map((_, index) => index).filter((index) => index !== state.current);
  target.replaceChildren(...others.map((index) => new Option(`Pattern ${index + 1}`, String(index))));
  target.value = String(target.value !== "" && others.includes(chosen) ? chosen : (state.current + 1) % SLOTS);
}

// Copies every knob's movements, replacing whatever the other pattern has.
function copyLanesToPattern() {
  const lanes = lanesFor() || {};
  if (!Object.values(lanes).some((points) => points.length)) {
    setStatus("This pattern has no knob movements to copy.", true);
    return;
  }
  const index = Number($("lane-copy-target").value);
  const target = state.slots[index];
  const { lanes: copied, cut } = Music.copyLanes(lanes, lengthPulses(target));
  remember();
  target.lanes = copied;
  renderChrome();
  saveSoon();
  const count = Object.keys(copied).length;
  const past = cut ? " Pattern " + (index + 1) + " is shorter, so movements past its end were left out." : "";
  setStatus(`Copied ${count} ${count === 1 ? "knob's" : "knobs'"} movements to pattern ${index + 1}, replacing any it had. Undo takes it back.${past}`);
}

function setLaneVisible(visible) {
  state.showLane = visible;
  $("lane").hidden = !visible;
  $("lane-toggle").setAttribute("aria-pressed", String(visible));
  renderGrid();
  saveSoon();
}

function renderLane() {
  if (!state.showLane) return;
  fillLaneOptions();
  const first = document.querySelector(".cell");
  const last = document.querySelector(".grid > :last-child");
  if (!first || !last) return;
  const left = first.getBoundingClientRect().left;
  const width = last.getBoundingClientRect().right - left;
  const canvas = $("lane-canvas");
  const laneLeft = $("lane").getBoundingClientRect().left + parseFloat(getComputedStyle($("lane")).paddingLeft);
  canvas.style.marginLeft = `${left - laneLeft}px`;
  canvas.style.width = `${width}px`;
  const scale = window.devicePixelRatio || 1;
  const height = canvas.clientHeight;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  const style = getComputedStyle(document.documentElement);
  ctx.fillStyle = style.getPropertyValue("--cell");
  ctx.fillRect(0, 0, width, height);
  const span = state.windowSpan || 1;
  const xAt = (time) => ((time - state.windowStart) / span) * width;
  ctx.fillStyle = style.getPropertyValue("--line");
  for (let time = state.windowStart; time < state.windowStart + span; time += state.resolution) {
    ctx.fillRect(xAt(time), 0, 1, height);
  }
  ctx.fillStyle = style.getPropertyValue("--accent");
  const points = (lanesFor() || {})[state.laneParam] || [];
  for (const point of points) {
    if (point.time < state.windowStart || point.time >= state.windowStart + span) continue;
    const bar = (point.value / 127) * height;
    ctx.fillRect(xAt(point.time), height - bar, Math.max(1, xAt(point.time + MOTION_TICKS) - xAt(point.time)), bar);
  }
  // Where the knob sits outside the drawn movements.
  const resting = state.values[state.laneParam];
  if (resting !== undefined) {
    ctx.fillStyle = style.getPropertyValue("--strong");
    ctx.fillRect(0, height - (resting / 127) * height, width, 1);
  }
}

function setLanePoint(points, time, value, erase) {
  const index = points.findIndex((point) => point.time === time);
  if (erase) {
    if (index >= 0) points.splice(index, 1);
  } else if (index >= 0) {
    points[index].value = value;
  } else {
    points.push({ time, value });
  }
}

function laneStroke(event) {
  const drag = state.laneDraw;
  const box = $("lane-canvas").getBoundingClientRect();
  const x = Math.max(0, Math.min(box.width - 1, event.clientX - box.left));
  const y = Math.max(0, Math.min(box.height, event.clientY - box.top));
  const end = Math.min(state.windowStart + state.windowSpan, lengthPulses());
  const raw = state.windowStart + (x / box.width) * state.windowSpan;
  const time = Math.min(end - MOTION_TICKS, Math.floor(raw / MOTION_TICKS) * MOTION_TICKS);
  const value = Math.round((1 - y / box.height) * 127);
  const points = slot().lanes[state.laneParam];
  // Fills the gap since the last event, as a fast drag skips over points.
  const from = drag.last ? drag.last.time : time;
  const startValue = drag.last ? drag.last.value : value;
  const direction = time >= from ? MOTION_TICKS : -MOTION_TICKS;
  const count = Math.abs(time - from) / MOTION_TICKS;
  for (let index = 0; index <= count; index += 1) {
    const share = count ? index / count : 1;
    setLanePoint(points, from + index * direction, Math.round(startValue + (value - startValue) * share), drag.erase);
  }
  drag.last = { time, value };
  renderLane();
}

function bindLane() {
  const canvas = $("lane-canvas");
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (!state.laneParam) {
      setStatus("Map a setting on the Synth tab first, then choose it here.", true);
      return;
    }
    remember();
    editableLanes()[state.laneParam] ??= [];
    state.laneDraw = { erase: event.altKey, last: null };
    canvas.setPointerCapture(event.pointerId);
    laneStroke(event);
    renderChrome();
    event.preventDefault();
  });
  canvas.addEventListener("pointermove", (event) => {
    if (state.laneDraw) laneStroke(event);
  });
  const finish = () => {
    if (!state.laneDraw) return;
    state.laneDraw = null;
    const lanes = slot().lanes;
    lanes[state.laneParam].sort((a, b) => a.time - b.time);
    if (!lanes[state.laneParam].length) delete lanes[state.laneParam];
    renderLane();
    saveSoon();
  };
  canvas.addEventListener("pointerup", finish);
  canvas.addEventListener("pointercancel", finish);
  $("lane-cc").addEventListener("change", (event) => {
    state.laneParam = event.target.value;
    renderLane();
    saveSoon();
  });
  $("lane-clear").addEventListener("click", () => {
    if (!(lanesFor() || {})[state.laneParam]?.length) return;
    remember();
    delete editableLanes()[state.laneParam];
    if (state.values[state.laneParam] !== undefined) sendParam(state.laneParam, state.values[state.laneParam]);
    renderLane();
    renderChrome();
    saveSoon();
  });
  $("lane-toggle").addEventListener("click", () => setLaneVisible(!state.showLane));
  setUpRecorder();
  $("lane-copy").addEventListener("click", copyLanesToPattern);
}

function renderPeers(names) {
  const pill = $("sync-peers");
  pill.hidden = !$("sync").checked;
  pill.textContent = names.length ? `Linked: ${names.join(", ")}` : "Not linked";
  pill.className = `pill ${names.length ? "ok" : ""}`;
  pill.title = names.length ? "Play, stop and tempo are shared with this page." : "The other grid isn't open in this browser, or has Sync off.";
}

// Plays together with the other grid when both are open. See sync.js.
// Puts the patterns kept with a song in Song Grid back into their slots, and sends its
// sound. Undo brings back the patterns that were in those slots. See sync.js.
const listOf = (items) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}` : items.join(""));

function loadSlotAssets(assets) {
  const slots = Sync.assetSlots(assets, SLOTS);
  if (!slots.length) return "";
  closeNoteEditor({ restoreFocus: false });
  remember();
  for (const { index, data } of slots) {
    state.slots[index] = data;
  }
  if (slots.some(({ index }) => index === state.queued)) state.queued = null;
  renderAll();
  saveSoon();
  const numbers = listOf(slots.map(({ index }) => index + 1));
  return `Put ${slots.length === 1 ? `pattern ${numbers}` : `patterns ${numbers}`} in. Undo here brings back what was there.`;
}

// Tells Song Grid what was put in, and shows it here.
function reportLoaded(parts, ok) {
  const message = parts.filter(Boolean).join(" ") || "There was nothing to put in.";
  setStatus(`From Song Grid: ${message}`, !ok);
  return { ok, message };
}

// A sound's settings, checked: only known ones, each 0 to 127. null if none are left.
function cleanSoundValues(values, known) {
  if (!values || typeof values !== "object") return null;
  const clean = Object.fromEntries(Object.entries(values).filter(([key, value]) => known(key) && Number.isFinite(value) && value >= 0 && value <= 127));
  return Object.keys(clean).length ? clean : null;
}

async function loadAssets(assets) {
  const patterns = loadSlotAssets(assets);
  const values = cleanSoundValues(assets.sound?.data?.values, knownKey);
  let sound = "";
  if (values) {
    if (state.preview) stop();
    applySound(values);
    resetVary();
    saveSoon();
    sound = state.output ? "Sent the settings to the Protein." : "The settings are in the controls, but there's no MIDI output, so they weren't sent to the Protein.";
  }
  return reportLoaded([patterns, sound], Boolean(patterns || values) && (!values || Boolean(state.output)));
}

/* What this grid can offer Song Grid for a song, to pick from: the patterns in its slots,
   those in its library, and sounds. fetchPicked gives the ones picked, as assets. Library
   patterns come without a pattern number, as Song Grid chooses one. See sync.js. */
const barsText = (bars) => `${bars} bar${bars === 1 ? "" : "s"}`;
const notesText = (count) => `${count} note${count === 1 ? "" : "s"}`;
const filledSlots = () => state.slots.map((item, index) => ({ item, index }))
  .filter(({ item }) => item.notes.length || (item.lanes && Object.keys(item.lanes).length));
const slotAsset = ({ item, index }) => ({
  id: `slot:${index}`, ref: index, label: patternLabel(index), length: barsText(item.bars), notes: item.notes.length, data: JSON.parse(JSON.stringify(item)),
});
const slotChoices = () => filledSlots().map(({ item, index }) => ({ id: `slot:${index}`, label: patternLabel(index), meta: `${barsText(item.bars)}, ${notesText(item.notes.length)}` }));

function pickedSlots(ids) {
  return ids.map((id) => /^slot:(\d+)$/.exec(id)).filter((match) => match && state.slots[Number(match[1])])
    .map((match) => slotAsset({ item: state.slots[Number(match[1])], index: Number(match[1]) }));
}

const savedPatternById = (id) => patterns.items.find((item) => `file:${item.name}` === id);
const soundById = (id) => (library.status === "ready" ? library.items.find((item) => `lib:${item.name}` === id) : null);

function catalog() {
  const ready = library.status === "ready";
  return {
    grid: slotChoices(),
    patterns: ready ? patterns.items.map((item) => ({
      id: `file:${item.name}`, label: item.name, meta: `${barsText(item.bars)}, ${notesText(item.notes.length)}`, favourite: isFavouritePattern(item), tags: tagsOf(patternKey(item)),
    })) : [],
    sounds: [
      ...(Object.keys(state.values).length ? [{ id: "current", label: "The settings in the controls", meta: "As they are now" }] : []),
      ...(ready ? library.items.map((item) => ({ id: `lib:${item.name}`, label: item.name, meta: "Mapped settings", favourite: isFavourite(item), tags: tagsOf(item.name) })) : []),
    ],
    note: LibraryButton.songNote(library.status, "Protein Grid", "saved patterns and sounds"),
  };
}

async function fetchPicked({ patterns: ids = [], sound = null, sounds = null } = {}) {
  const list = Array.isArray(ids) ? ids : [];
  const picked = pickedSlots(list);
  for (const id of list) {
    const item = savedPatternById(id);
    if (!item) continue;
    const data = { bars: item.bars, notes: JSON.parse(JSON.stringify(item.notes)) };
    if (item.lanes) data.lanes = JSON.parse(JSON.stringify(item.lanes));
    picked.push({ id, ref: null, label: item.name, length: barsText(item.bars), notes: item.notes.length, data });
  }
  // Song Grid can keep several of this grid's sounds, and asks for them as a list.
  const kept = [];
  for (const id of Array.isArray(sounds) ? sounds : sound ? [sound] : []) {
    const one = await pickedSound(id);
    if (one) kept.push(one);
  }
  return { patterns: picked, sound: kept[0] || null, sounds: kept };
}

// One sound Song Grid asked for, by its id in the catalog, ready to keep with a song.
async function pickedSound(sound) {
  let kept = null;
  if (sound === "current") kept = collectAssets().sound;
  else if (soundById(sound)) {
    // Only the settings the page has mapped can be read from a sound, and sent.
    if (!state.readMap) throw new Error("Click Teach reading on Protein Grid's Synth tab once first, so it can read your mapped settings from its sounds.");
    const item = soundById(sound);
    const found = libraryDump(item);
    if (!found) throw new Error(`"${item.name}" can't be read.`);
    kept = { label: item.name, data: { values: onLayer(ProteinDump.read(found.dump.values, state.readMap.map, state.readMap.fx)) } };
  }
  return kept;
}

// Song Grid sends pattern files chosen on the computer, and this reads them as Load
// pattern would, so they're kept with a song as this grid saves them, sound and name included.
function readFilesForSong({ files = [] } = {}) {
  const patterns = [];
  const skipped = [];
  for (const file of Array.isArray(files) ? files : []) {
    const fileName = String(file?.name || "");
    const item = Array.isArray(file?.bytes) ? readPatternFile(new Uint8Array(file.bytes)) : null;
    if (!item) {
      skipped.push(fileName || "A file");
      continue;
    }
    const name = fileName.replace(/\.json$/i, "");
    const data = { bars: item.bars, notes: JSON.parse(JSON.stringify(item.notes)), name };
    if (item.lanes) data.lanes = JSON.parse(JSON.stringify(item.lanes));
    const sound = item.sound ? JSON.parse(JSON.stringify(item.sound)) : null;
    if (sound) data.sound = sound;
    patterns.push({ id: `file:${name}`, ref: null, label: name, length: barsText(item.bars), notes: item.notes.length, data });
  }
  return { patterns, skipped };
}

// What a pattern is called: its name, or its number if it hasn't one. Song Grid shows it.
const patternLabel = (index) => state.slots[index].name || `Pattern ${index + 1}`;

// What Song Grid keeps of this grid for a song: its patterns, and its sound where it has
// one. See sync.js.
function collectAssets() {
  const patterns = state.slots.map((item, index) => ({ item, index }))
    .filter(({ item }) => item.notes.length || (item.lanes && Object.keys(item.lanes).length))
    .map(({ item, index }) => ({
      id: `slot:${index}`, ref: index, label: patternLabel(index),
      length: `${item.bars} bar${item.bars === 1 ? "" : "s"}`, notes: item.notes.length, data: JSON.parse(JSON.stringify(item)),
    }));
  const sound = Object.keys(state.values).length
    ? { label: "The settings in Protein Grid's controls", data: { values: { ...state.values } } }
    : null;
  return { patterns, sound };
}

const link = Sync.connect({
  startOff: true, // Each visit starts with Sync off.
  name: "Protein Grid",
  checkbox: $("sync"),
  storageKey: "protein-grid-sync",
  start({ bpm, at }) {
    if (state.playing) stop({ fromLink: true });
    state.bpm = bpm;
    $("bpm").value = bpm;
    // Song Grid sends this page its part just before it starts playback.
    song = pendingSong;
    pendingSong = null;
    play({ startAt: at, fromLink: true });
    return state.playing;
  },
  stop: () => stop({ fromLink: true }),
  song: (part) => { pendingSong = part; },
  assets: collectAssets,
  loadAssets,
  answers: { catalog, fetch: fetchPicked, readFiles: readFilesForSong },
  songMoved(data) {
    const move = song && Sync.songMove(data, song.bars);
    if (move) song.moves.push(move);
  },
  tempo({ bpm, at, pulse }) {
    state.bpm = bpm;
    $("bpm").value = bpm;
    if (!state.playing || !Number.isFinite(pulse)) return;
    state.nextTime = Sync.aligned({
      nextTime: state.nextTime, nextPulse: state.nextPulse, at, pulse, msPerPulse: msPerPulse(), pulsesPerBeat: PPQ,
    });
  },
  status: (message, isError) => setStatus(message, isError),
  peers: renderPeers,
});
renderPeers([]);

const announceTempo = () => link.announceTempo({
  bpm: currentBpm(), nextTime: state.nextTime, nextPulse: state.playing ? state.nextPulse : 0,
});

function play({ startAt = null, fromLink = false } = {}) {
  if (!fromLink) song = null;
  if (song) Object.assign(Sync.songStart(song), { pulse: 0, muted: false });
  if (!state.output) {
    setStatus("No MIDI output connected. Connect the Protein and turn it on.", true);
    return;
  }
  state.playing = true;
  state.nextPulse = 0;
  const chain = song ? [] : chainList();
  const switching = chain.length > 0 && state.current !== chain[0];
  if (chain.length) {
    state.chainPos = 0;
    if (switching) switchTo(chain[0]);
  }
  // A pattern's sound is sent when it's loaded or switched to, not on Play, so a patch
  // chosen on the synth while it plays stays.
  const shared = fromLink ? null : link.announcePlay(currentBpm());
  state.nextTime = startAt ?? shared ?? performance.now() + 60;
  state.playStartAt = state.nextTime;
  if (sendingClock()) state.output.send([0xFA], state.nextTime);
  $("play").textContent = "Stop";
  $("playhead").hidden = false;
  schedule();
  requestAnimationFrame(drawPlayhead);
}

function allNotesOff(at) {
  sendController(CC_ALL_NOTES_OFF, 0, at);
}

function stop({ fromLink = false } = {}) {
  state.queued = null;
  if (!state.playing) return;
  if (!fromLink) link.announceStop();
  if (sendingClock() && state.output) state.output.send([0xFC]);
  state.playing = false;
  releaseHeldNotes({ all: true });
  // Notes already scheduled can still start, so this repeats just after them.
  allNotesOff(performance.now());
  allNotesOff(performance.now() + SCHEDULE_AHEAD_MS + 20);
  restoreAfterMotions();
  $("play").textContent = "Play";
  $("playhead").hidden = true;
  renderSlots();
}

function panic() {
  stop();
  if (!sendController(CC_ALL_SOUND_OFF, 0)) {
    setStatus("No MIDI output connected.", true);
    return;
  }
  allNotesOff();
  setStatus("All notes off.");
}

// Where playback is at a given moment.
function pulseAt(time) {
  const length = lengthPulses();
  const behind = (state.nextTime - time) / msPerPulse();
  return ((state.nextPulse - behind) % length + length) % length;
}

function drawPlayhead() {
  if (!state.playing) return;
  const pulse = pulseAt(performance.now());
  const playingPage = Math.floor(pulse / (state.pageBars * BAR));
  // Page turns redraw the grid, so they wait while a step is being edited.
  if (playingPage !== state.page && !state.editor && !state.lengthDrag && !state.paint) goToPage(playingPage);
  const firstCell = document.querySelector(".cell");
  const lastCell = document.querySelector(".grid > :last-child");
  if (firstCell && lastCell) {
    const origin = firstCell.offsetLeft;
    const width = lastCell.offsetLeft + lastCell.offsetWidth - origin;
    const head = $("playhead");
    head.style.left = `${origin + ((pulse - state.windowStart) / state.windowSpan) * width}px`;
    head.style.height = `${$("grid").offsetHeight}px`;
    head.hidden = playingPage !== state.page;
  }
  requestAnimationFrame(drawPlayhead);
}

function exportMidi() {
  if (!notes().length) {
    setStatus("This pattern has no notes to export.", true);
    return;
  }
  const bytes = Music.midiFile(notes(), { bpm: currentBpm(), channel: state.channel });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([bytes], { type: "audio/midi" }));
  const key = state.keyOff ? "no-key" : `${Music.NOTE_NAMES[state.root].replace("#", "sharp")}-${state.scale}`;
  link.download = `protein-grid-pattern-${state.current + 1}-${key}.mid`;
  link.click();
  URL.revokeObjectURL(link.href);
  setStatus(`Exported pattern ${state.current + 1}.`);
}

function downloadBackup() {
  const file = new Blob([JSON.stringify(Backup.pack(state))], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = `protein-grid-backup-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
  setStatus("Saved all 16 patterns, saved sounds and mappings to a file.");
}

async function restoreBackup(file) {
  let data;
  try {
    data = Backup.unpack(JSON.parse(await file.text()), { scales: Music.SCALES, params: { has: knownKey } });
  } catch (error) {
    setStatus(`Couldn't restore ${file.name}: ${error.message}`, true);
    return;
  }
  if (state.slots.some((item) => item.notes.length)
    && !window.confirm(`Replace all 16 patterns with the ones in ${file.name}?`)) return;
  stop();
  closeNoteEditor({ restoreFocus: false });
  remember();
  const { values, ...rest } = data;
  Object.assign(state, rest);
  shareEffects();
  state.page = 0;
  state.mapping = null;
  resetVary();
  applySound(values);
  $("chain").value = state.chain;
  $("chain-on").checked = state.chainOn;
  renderSounds();
  renderAll();
  saveSoon();
  setStatus(`Restored ${file.name}. Undo brings back the patterns you had.`);
}

const IMPORT_BARS = [1, 2, 4, 8];

// Replaces the current pattern, which Undo brings back. The sound doesn't change.
async function importMidi(file) {
  let parsed;
  try {
    parsed = Music.parseMidi(new Uint8Array(await file.arrayBuffer()));
  } catch (error) {
    setStatus(`Couldn't read ${file.name}: ${error.message}`, true);
    return;
  }
  if (!parsed.notes.length) {
    setStatus(`${file.name} has no notes to import.`, true);
    return;
  }
  stop();
  closeNoteEditor({ restoreFocus: false });
  remember();
  const end = Math.max(...parsed.notes.map((n) => n.time + n.length));
  const bars = IMPORT_BARS.find((count) => end <= count * BAR) ?? IMPORT_BARS.at(-1);
  const limit = bars * BAR;
  const kept = parsed.notes
    .filter((n) => n.time < limit)
    .map((n) => ({ ...n, length: Math.min(n.length, limit - n.time) }));
  slot().bars = bars;
  slot().notes = kept;
  delete slot().lanes;
  if (parsed.bpm) state.bpm = Math.max(20, Math.min(300, Math.round(parsed.bpm * 10) / 10));
  // Notes come in as written, with the key off. The likely key is kept for when it's turned on.
  const key = Music.detectKey(kept);
  if (key) Object.assign(state, key);
  state.keyOff = true;
  const lowest = Math.min(...kept.map((n) => n.note));
  state.lowOctave = Math.max(1, Math.min(6, Math.floor(lowest / 12) - 1));
  state.page = 0;
  renderAll();
  saveSoon();
  const cut = end > limit ? ` It's longer than ${bars} bars, so the rest was cut.` : "";
  const count = `${kept.length} ${kept.length === 1 ? "note" : "notes"}`;
  const guess = key ? ` The key is off, so every note shows as written. It sounds like ${currentKeyName()}: click ${Music.NOTE_NAMES[state.root]} under Key to use that.` : "";
  setStatus(`Imported ${count} from ${file.name} into pattern ${state.current + 1}. Undo brings the old one back.${cut}${guess}`);
}

// Shared by all the grids, so switching one switches them all.
const THEME_KEY = "midi-grids-theme";

function setTheme(theme) {
  if (theme === "light") document.documentElement.dataset.theme = "light";
  else delete document.documentElement.dataset.theme;
  $("theme-toggle").textContent = theme === "light" ? "☾" : "☀";
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private windows can refuse storage, so the theme just isn't remembered.
  }
  renderLane();
}

// Follows a switch made on another grid open in this browser.
window.addEventListener("storage", (event) => {
  if (event.key === THEME_KEY && event.newValue) setTheme(event.newValue === "light" ? "light" : "dark");
});

/* ---------- Sound variations ---------- */

function resetVary() {
  state.varyOriginal = null;
  state.varyLatest = null;
  renderVary(false);
}

function renderVary(showingOriginal) {
  $("vary-compare").disabled = !state.varyOriginal;
  $("vary-compare").textContent = showingOriginal ? "Hear new" : "Hear original";
  $("vary-compare").setAttribute("aria-pressed", String(showingOriginal));
}

function varySound(amount) {
  const { changes, unknown } = ProteinParams.vary(layerValues(), amount);
  if (!Object.keys(changes).length) {
    setStatus("Vary needs known values. Move some sliders, or load a saved sound, first.", true);
    return;
  }
  state.varyOriginal ??= layerValues();
  applySound(onLayer(changes));
  state.varyLatest = layerValues();
  renderVary(false);
  const skipped = unknown ? ` ${unknown} settings showing ? were left alone.` : "";
  setStatus(`Changed ${Object.keys(changes).length} controls. Hear original compares them.${skipped}`);
}

function compareVary() {
  const showingOriginal = $("vary-compare").getAttribute("aria-pressed") === "true";
  if (!showingOriginal) state.varyLatest = layerValues();
  applySound(onLayer(showingOriginal ? state.varyLatest : state.varyOriginal));
  renderVary(!showingOriginal);
  setStatus(showingOriginal ? "Hearing the new version." : "Hearing the original.");
}

/* ---------- Controls ---------- */

function openHelp() {
  closeNoteEditor({ restoreFocus: false });
  $("help").showModal();
  document.querySelector(".help-body").scrollTop = 0;
}

function fillSelects() {
  $("root").replaceChildren(new Option("Off", "off"), ...Music.NOTE_NAMES.map((name, index) => new Option(name, String(index))));
  $("root").addEventListener("change", (event) => {
    if (event.target.value === "off") setKeyOff(true);
    else setKey(Number(event.target.value), state.scale);
  });
  $("scale").replaceChildren(new Option("Off", "off"), ...Object.entries(Music.SCALES).map(
    ([id, scale]) => new Option(scale.name, id)));
  $("generator").replaceChildren(...Object.entries(Music.GENERATORS).map(
    ([id, name]) => new Option(name, id)));
  const octaves = [];
  for (let octave = 1; octave <= 6; octave += 1) octaves.push(new Option(`C${octave}`, String(octave)));
  $("octave").replaceChildren(...octaves);
  const channels = [];
  for (let channel = 1; channel <= 16; channel += 1) channels.push(new Option(String(channel), String(channel)));
  $("channel").replaceChildren(...channels);
  $("chords").replaceChildren(...Object.entries(Music.CHORDS).map(([id, chord]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.value = id;
    button.textContent = chord.name;
    button.addEventListener("click", () => {
      state.chord = id;
      renderStepControls();
      saveSoon();
      if (id !== "note") setStatus(`Drawing ${chord.name.toLowerCase()} chords in the key.`);
    });
    return button;
  }));
}

function bindControls() {
  $("layers").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-layer]");
    if (button) setLayer(button.dataset.layer);
  });
  const number = (id, apply) => $(id).addEventListener("change", (event) => {
    apply(Number(event.target.value));
    saveSoon();
  });
  $("scale").addEventListener("change", (event) => {
    if (event.target.value === "off") setKeyOff(true);
    else setKey(state.root, event.target.value);
  });
  $("move-notes").addEventListener("change", (event) => {
    state.moveNotes = event.target.checked;
    saveSoon();
  });
  $("steps").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button) setSteps(Number(button.dataset.value), state.triplets);
  });
  $("triplets").addEventListener("click", () => setSteps(state.baseResolution, !state.triplets));
  number("bars", setBars);
  number("bpm", (value) => { state.bpm = currentBpm(); $("bpm").value = state.bpm; announceTempo(); void value; });
  number("octave", (value) => { state.lowOctave = value; renderGrid(); });
  number("span", (value) => { state.span = value; renderGrid(); });
  number("channel", (value) => { state.channel = value - 1; });
  $("new-length").addEventListener("change", (event) => { state.newLength = event.target.value; saveSoon(); });
  $("show-all").addEventListener("change", (event) => {
    state.showAll = event.target.checked;
    renderGrid();
    saveSoon();
  });
  $("output").addEventListener("change", (event) => {
    state.output = state.midi.outputs.get(event.target.value) || null;
    if (state.output) setMidiPill(`MIDI: ${state.output.name}`, isProtein(state.output) ? "ok" : "");
  });
  $("page-prev").addEventListener("click", () => goToPage(state.page - 1));
  $("page-next").addEventListener("click", () => goToPage(state.page + 1));
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(renderGrid, 100);
  });
  $("midi-retry").addEventListener("click", initMidi);
  $("play").addEventListener("click", () => (state.playing ? stop() : play()));
  $("stop-all").addEventListener("click", panic);
  $("export").addEventListener("click", exportMidi);
  $("import").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", (event) => {
    const [file] = event.target.files;
    // Cleared so that choosing the same file again still counts as a change.
    event.target.value = "";
    if (file) importMidi(file);
  });
  $("shift-left").addEventListener("click", () => shiftInTime(-1));
  $("shift-right").addEventListener("click", () => shiftInTime(1));
  $("scale-down").addEventListener("click", () => shiftInScale(-1));
  $("scale-up").addEventListener("click", () => shiftInScale(1));
  $("copy").addEventListener("click", copySelection);
  $("paste").addEventListener("click", pasteClipboard);
  // Paste works as soon as anything is copied in any of the grids, even in another tab.
  $("paste").disabled = !PatternClipboard.read() && !state.clipboard;
  PatternClipboard.onChange((clip) => { $("paste").disabled = !clip && !state.clipboard; });
  $("velocity-set").addEventListener("click", setBulkVelocity);
  $("chain").addEventListener("change", (event) => setChain(event.target.value));
  $("chain-on").addEventListener("change", (event) => {
    state.chainOn = event.target.checked;
    saveSoon();
  });
  $("backup").addEventListener("click", downloadBackup);
  $("restore").addEventListener("click", () => $("restore-file").click());
  $("restore-file").addEventListener("change", (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    if (file) restoreBackup(file);
  });
  $("vary-small").addEventListener("click", () => varySound(0.06));
  $("theme-toggle").addEventListener("click", () => setTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light"));
  $("theme-toggle").textContent = document.documentElement.dataset.theme === "light" ? "☾" : "☀";
  $("vary-big").addEventListener("click", () => varySound(0.25));
  $("vary-compare").addEventListener("click", compareVary);
  $("octave-down").addEventListener("click", () => shiftOctave(-1));
  $("octave-up").addEventListener("click", () => shiftOctave(1));
  $("generate").addEventListener("click", generatePattern);
  $("undo").addEventListener("click", undo);
  $("redo").addEventListener("click", redo);
  $("duplicate").addEventListener("click", duplicatePattern);
  $("pattern-sound").addEventListener("change", (event) => choosePatternSound(event.target.value));
  $("clear").addEventListener("click", () => {
    if (!notes().length) return;
    remember();
    slot().notes = [];
    renderGrid();
    renderChrome();
    saveSoon();
  });
  $("sound-load").addEventListener("click", loadSound);
  $("sound-delete").addEventListener("click", deleteSound);
  $("sound-save").addEventListener("click", saveSound);
  $("sound-name").addEventListener("keydown", (event) => { if (event.key === "Enter") saveSound(); });
  $("map-start").addEventListener("click", () => startMapping(ProteinParams.MAPPING_ORDER.map((id) => layerKey(id)).filter((key) => state.mappings[key] === undefined)));
  $("map-send").addEventListener("click", sendMapping);
  $("read-protein").addEventListener("click", () => startReading(false));
  $("teach-read").addEventListener("click", startTeaching);
  $("teacher-stop").addEventListener("click", () => endTeaching("Stopped teaching. Your sound may still have the test values, so use Hear original or load a preset."));
  $("save-dump").addEventListener("click", saveDump);
  $("dump-to-library").addEventListener("click", () => {
    if (state.dump) addToLibrary(state.dump.messages, "From the Protein");
  });
  $("library-folder").addEventListener("click", chooseLibraryFolder);
  $("library-add").addEventListener("click", () => {
    if (libraryReady()) startReading(true);
  });
  $("library-capture").addEventListener("click", () => {
    if (state.capture || libraryReady()) toggleCapture();
  });
  $("library-import").addEventListener("click", () => openSoundFiles().catch((error) => setStatus(`Couldn't open that: ${error.message}`, true)));
  $("library-import-file").addEventListener("change", (event) => {
    const files = [...event.target.files];
    event.target.value = "";
    if (files.length) importLibrary(files).catch((error) => setStatus(`Couldn't open that: ${error.message}`, true));
  });
  $("library-export-all").addEventListener("click", exportAllLibrary);
  $("library-select").addEventListener("click", () => toggleSelecting());
  $("library-select-done").addEventListener("click", () => toggleSelecting(false));
  $("library-delete-selected").addEventListener("click", () => deleteSelected());
  $("library-tempo-selected").addEventListener("click", tempoSelected);
  $("pattern-name").addEventListener("click", renamePattern);
  $("grid-title").addEventListener("click", renamePattern);
  $("pattern-new").addEventListener("click", newPattern);
  $("pattern-save").addEventListener("click", () => savePattern());
  $("pattern-save-as").addEventListener("click", () => savePattern({ asNew: true }));
  $("pattern-open").addEventListener("click", openPattern);
  $("load-pattern").addEventListener("click", showSavedPatterns);
  $("browse").addEventListener("click", () => openBrowser("sounds"));
  $("browser-close").addEventListener("click", () => $("browser").close());
  $("browser-folder").addEventListener("click", chooseLibraryFolder);
  $("browser-new-folder").addEventListener("click", newSoundFolder);
  $("pattern-search").addEventListener("input", (event) => {
    patterns.search = event.target.value;
    renderPatterns();
  });
  $("library-search").addEventListener("input", (event) => {
    state.librarySearch = event.target.value;
    renderLibrary();
  });
  $("map-skip").addEventListener("click", nextMapping);
  $("map-forget").addEventListener("click", forgetMapping);
  $("map-stop").addEventListener("click", () => {
    state.mapping = null;
    renderMapper();
  });
  $("views").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button) setView(button.dataset.view);
  });
  $("help-open").addEventListener("click", openHelp);
  $("help-close").addEventListener("click", () => $("help").close());
  $("help").addEventListener("click", (event) => {
    if (event.target === $("help")) $("help").close();
  });

  const typing = (target) => /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName);
  window.addEventListener("keydown", (event) => {
    if ($("help").open || $("browser").open || NewWork.isOpen()) return;
    if (event.key === "?" && !typing(event.target)) {
      openHelp();
      return;
    }
    if (event.key === "Escape" && state.editor) {
      closeNoteEditor();
      return;
    }
    // Cmd+S saves the pattern to its file, and Cmd+Shift+S saves it as a new one.
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (!event.repeat) savePattern({ asNew: event.shiftKey });
      return;
    }
    // Space is the transport wherever you've last clicked, unless you're writing text.
    const writing = event.target.tagName === "TEXTAREA" || /^(text|search)$/.test(event.target.type);
    if (event.code === "Space" && !writing && !event.metaKey && !event.ctrlKey && !event.altKey
      && !event.target.closest?.("#note-editor") && !document.querySelector("dialog[open]")) {
      event.preventDefault();
      if (!event.repeat) {
        if (state.playing) stop(); else play();
      }
      return;
    }
    if (typing(event.target) || event.target.closest?.("#note-editor")) return;
    if ((event.metaKey || event.ctrlKey) && event.key === "c") {
      event.preventDefault();
      copySelection();
    } else if ((event.metaKey || event.ctrlKey) && event.key === "v") {
      event.preventDefault();
      pasteClipboard();
    } else if (event.key === "Escape") {
      clearSelection();
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if (event.key === "t" && !event.metaKey && !event.ctrlKey) {
      setSteps(state.baseResolution, !state.triplets);
    }
  });
}

async function start() {
  restore();
  // Each visit starts with the key and scale off. Choosing a key brings back the last one.
  state.keyOff = true;
  fillSelects();
  bindControls();
  bindGridEvents();
  bindNoteEditor();
  bindLane();
  $("edit-substep").replaceChildren(...Music.SUB_STEPS.map((pattern, index) => new Option(index ? pattern.replaceAll("_", "-") : "Off", String(index))));
  $("chain").value = state.chain;
  $("chain-on").checked = state.chainOn;
  $("lane").hidden = !state.showLane;
  $("lane-toggle").setAttribute("aria-pressed", String(state.showLane));
  renderSounds();
  renderAll();
  renderTeacher();
  setView(state.view);
  setStatus("Choose a key, then click or drag on the grid to add notes.");
  openLibrary().catch((error) => setStatus(`Couldn't open the library folder: ${error.message}`, true));
  await initMidi();
}

start().catch((error) => setStatus(error.message, true));
