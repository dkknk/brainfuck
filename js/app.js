"use strict";

(async () => {
  const { TAPE_PAGE_SIZE, compile, createMachine, advance, matches, readCell, writeCell, exportBrainfuck } = window.Tape8Core;
  const { stages, builtins, functionCategories } = await window.Tape8Stages;
  const byId = id => document.getElementById(id);
  const source = byId("source");
  let editorSelectionState = { start: 0, end: 0, direction: "none" };
  function rememberEditorSelection() {
    editorSelectionState = {
      start: source.selectionStart,
      end: source.selectionEnd,
      direction: source.selectionDirection
    };
  }
  function setEditorSelection(start, end = start, direction = "none") {
    const limit = source.value.length;
    editorSelectionState = {
      start: Math.max(0, Math.min(start, limit)),
      end: Math.max(0, Math.min(end, limit)),
      direction
    };
    if (document.activeElement === source) {
      source.setSelectionRange(editorSelectionState.start, editorSelectionState.end, direction);
    }
  }
  function clampEditorSelection() {
    const { start, end, direction } = editorSelectionState;
    setEditorSelection(start, end, direction);
  }
  const copyButton = byId("copy-bf");
  const copyLabel = copyButton.textContent;
  let copyFeedback;
  const editor = byId("editor");
  const editorResize = byId("editor-resize");
  const zoomOut = byId("zoom-out");
  const zoomValue = byId("zoom-value");
  const zoomIn = byId("zoom-in");
  const minEditorZoom = 70;
  const maxEditorZoom = 160;
  const minEditorHeight = Number(editorResize.getAttribute("aria-valuemin"));
  const maxEditorHeight = Number(editorResize.getAttribute("aria-valuemax"));
  let editorDrag;
  const editorPaper = byId("editor-paper");
  const editorSelection = byId("editor-selection");
  const pieceKinds = { "+": "plus", "-": "minus", ">": "right", "<": "left", "[": "bracket", "]": "bracket", ",": "read", ".": "write" };
  let editorRows = [];
  let renderedSource;
  let renderedActive = -1;
  let activeTile;
  let mouseAnchor;
  let pinnedCallRange = null;
  const mirror = byId("mirror");
  const history = byId("history");
  const historyLabel = history.textContent;
  let historyFeedback;
  const runButton = byId("run");
  const caseRunButton = byId("run-case");
  const pauseCaseButton = byId("pause-case");
  const resetCaseButton = byId("reset-case");
  const speed = byId("speed");
  const stepButton = byId("step");
  const stageList = byId("stage-list");
  const stageListScreen = byId("stage-list-screen");
  const playScreen = byId("play-screen");
  const stageTitle = byId("stage-title");
  const previousStage = byId("previous-stage");
  const nextStage = byId("next-stage");
  const showStages = byId("show-stages");
  const settingsButton = byId("settings");
  const sandboxButton = byId("open-sandbox");
  const sandboxSetup = byId("sandbox-setup");
  const tape = byId("tape");
  let tapeStart = 0;
  let tapeLast = 0;
  let tapeDrag;
  let suppressTapeClick = false;
  let shownTape;
  let footprintAtCaret = [];
  let footprintKey = "";
  const sandboxInput = byId("sandbox-input");
  const sandboxOutput = byId("sandbox-output");
  const inputEncoder = new TextEncoder();
  const outputDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const OUTPUT_DISPLAY_LIMIT = 32 * 1024;
  const preferences = byId("preferences");
  const instantToggle = byId("instant-toggle");
  const soundToggle = byId("sound-toggle");
  const tapeBlock = byId("tape-block");
  const clearBurst = byId("clear-burst");
  const caseContext = byId("case-context");
  const caseVerdict = byId("case-verdict");
  const caseGauge = byId("case-gauge");
  const caseGaugeFill = byId("case-gauge-fill");
  const caseGaugeLabel = byId("case-gauge-label");
  const failedCasePanel = byId("failed-case");
  const replayButton = byId("case-replay");
  let failedCase = null;
  let replayCase = null;
  let failedDetail = "";
  const libraryArea = byId("library-area");
  const libraryShelf = byId("library");
  const contractPanel = byId("contract");
  const contractTitle = byId("contract-name");
  const contractContent = byId("contract-content");
  let shownContract = null;
  let pinnedContract = null;
  let selectedLibraryCategory = null;
  const clearDialog = byId("clear-dialog");
  const clearMessage = byId("clear-message");
  const clearNextButton = byId("clear-next");
  const clearCloseButton = byId("clear-close");
  const unlockDialog = byId("unlock-dialog");
  const warning = byId("warning");
  let executionWarning = "";
  let statusError = "";
  let footprintOverflow = false;
  function paintWarning() {
    warning.textContent = [
      footprintOverflow ? "関数の使用範囲がセル0の左にはみ出します。実行時に範囲外エラーになる可能性があります。" : "",
      executionWarning,
      statusError
    ].filter(Boolean).join("\n");
    warning.hidden = !warning.textContent;
    warning.classList.toggle("has-error", footprintOverflow || Boolean(statusError));
  }
  function setExecutionWarning(message) {
    executionWarning = message;
    paintWarning();
  }
  const status = byId("status");
  const celebrationLeadIn = 350;
  const clearBurstDuration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1200;
  const key = "tape8.save.v1";
  const speedOptions = [
    { key: "normal", label: ">", multiplier: 1, delay: 144, budget: 1 },
    { key: "speed-3", label: ">>", multiplier: 3, delay: 48, budget: 3 },
    { key: "fast-64", label: ">>>", multiplier: 64, delay: 2.25, budget: 24_000 }
  ];
  const speedAliases = {
    fast: "speed-3",
    "very-fast": "speed-3",
    "fast-4": "speed-3",
    "fast-8": "speed-3",
    "fast-16": "speed-3",
    "speed-8": "speed-3"
  };
  let oldSave = null;

  function readSave() {
    try {
      oldSave = localStorage.getItem(key);
      const saved = JSON.parse(oldSave);
      if (saved?.format === 1 && saved.normal && saved.entries) {
        oldSave = null;
        return saved;
      }
    } catch {
      // A local browser may disable storage.
    }
    return { format: 1, normal: {}, entries: {}, warnings: true, speed: "normal" };
  }

  function mergeOldDrafts(saved) {
    for (const [id, old] of Object.entries(saved.golf ?? {})) {
      const existing = saved.normal[id] ??= { draft: "", solutions: [] };
      const extra = (old.solutions ?? []).filter(solution => !existing.solutions.includes(solution));
      existing.solutions = [...extra, ...existing.solutions];
      if (old.draft && (saved.mode === "golf" || !existing.draft)) existing.draft = old.draft;
    }
    delete saved.golf;
    delete saved.mode;
    return saved;
  }

  const save = mergeOldDrafts(readSave());
  const sandbox = save.sandbox ??= { draft: "", start: "", input: "" };
  let inSandbox = save.view === "sandbox";
  let legacyIntroCleared = ["store", "tutorial"].some(id => save.normal[id]?.solutions?.length);
  let resumeCopy = Boolean(save.normal.erase?.solutions?.length
    && (save.stage === "copy" || save.normal.copy?.draft || save.normal.copy?.solutions?.length));
  const extraStages = new Set(["movel", "movel2"]);
  const allCleared = () => stages.every(stage => extraStages.has(stage.id) || clearedForProgress(stage));
  if (save.completionShown && !allCleared()) save.completionShown = false;
  let stageIndex = stages.findIndex(stage => stage.id === save.stage);
  if (stageIndex < 0 || !unlocked(stageIndex)) {
    const firstUnsolved = stages.findIndex(stage => !clearedForProgress(stage));
    stageIndex = firstUnsolved >= 0 ? firstUnsolved : stages.length - 1;
  }

  const savedSpeed = speedAliases[save.speed] ?? save.speed;
  let speedIndex = Math.max(0, speedOptions.findIndex(option => option.key === savedSpeed));
  let job = null;
  let playback = null;
  let pausedCase = false;
  let storageFailed = false;
  let activeCharacter = -1;
  let soundContext;
  let waitingBufferPromise;
  let waitingSource;
  let waitingStartRequest = 0;
  let clearTimer;
  let celebrationTimer;
  let clearSoundTimer;

  function store() {
    try {
      if (oldSave !== null) {
        if (localStorage.getItem(key + ".backup") === null) localStorage.setItem(key + ".backup", oldSave);
        oldSave = null;
      }
      localStorage.setItem(key, JSON.stringify(save));
    } catch {
      storageFailed = true;
    }
  }

  function record(id = stages[stageIndex].id) {
    return save.normal[id] ??= { draft: "", solutions: [] };
  }

  function unlocked(index) {
    const id = stages[index].id;
    if (resumeCopy && id === "copy") return true;
    if (id === "movel") return clearedForProgress(stages.find(stage => stage.id === "move"));
    if (id === "movel2") return clearedForProgress(stages.find(stage => stage.id === "movel"));
    let previous = index - 1;
    while (previous >= 0 && extraStages.has(stages[previous].id)) previous--;
    return index === 0
      || Boolean(save.normal[id]?.solutions?.length)
      || clearedForProgress(stages[previous]);
  }

  function clearedForProgress(stage) {
    return Boolean(record(stage.id).solutions.length) || (Boolean(stage.commands) && legacyIntroCleared);
  }

  function library() {
    const available = {};
    for (const [name, definition] of Object.entries(builtins)) {
      const entry = save.entries[name];
      if (!entry) continue;
      available[name] = { ...definition, ...entry };
      available[name + "!"] = definition;
    }
    return available;
  }

  function rememberLength(entry, program) {
    try {
      const length = exportBrainfuck(program).length;
      if (!Number.isInteger(entry.bestLength) || length < entry.bestLength) entry.bestLength = length;
    } catch {
      // Some legacy argument bindings cannot be exported as plain Brainfuck.
    }
  }

  function restoreBestLengths() {
    const available = library();
    for (const stage of stages) {
      const entry = record(stage.id);
      if (Number.isInteger(entry.bestLength)) continue;
      for (const solution of entry.solutions) {
        try {
          rememberLength(entry, compile(solution, available));
        } catch {
          // Older saves may reference an unavailable function.
        }
      }
    }
  }

  function setStatus(message = "", kind = "") {
    statusError = kind === "error" ? message : "";
    status.textContent = kind === "error" ? "" : message;
    status.dataset.kind = kind;
    paintWarning();
    clearTimeout(clearTimer);
    clearTimeout(celebrationTimer);
    clearTimeout(clearSoundTimer);
    clearSoundTimer = undefined;
    tapeBlock.classList.remove("solved");
    clearBurst.hidden = true;
  }

  function armSound() {
    if (save.sound === false) return;
    syncBackgroundSound();
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    try {
      soundContext ??= new AudioContext();
      if (soundContext.state === "suspended") soundContext.resume().catch(() => {});
    } catch {
      // Playback is optional on devices with no audio output available.
    }
  }

  function playClearSound() {
    clearTimeout(clearSoundTimer);
    clearSoundTimer = undefined;
    if (save.sound === false) return;
    clearSoundTimer = setTimeout(() => {
      clearSoundTimer = undefined;
      if (save.sound === false) return;
      seikaiSound.currentTime = 0;
      seikaiSound.play().catch(error => console.warn("正解効果音を再生できませんでした:", error));
    }, 100);
  }

  const seikaiSound = new Audio("assets/sounds/seikai.mp3?v=3");
  const completeSound = new Audio("assets/sounds/zenkuri.mp3");
  completeSound.preload = "auto";
  const getFunctionSound = new Audio("assets/sounds/get_func.mp3");
  getFunctionSound.preload = "auto";
  const functionSound = new Audio("assets/sounds/function.mp3");
  functionSound.volume = 0.2;
  functionSound.preload = "auto";
  functionSound.load();
  const keyboardSound = new Audio("assets/sounds/keyboard.mp3");
  keyboardSound.preload = "auto";
  keyboardSound.load();
  const stageTransitionSound = new Audio("assets/sounds/click.mp3");
  stageTransitionSound.preload = "auto";
  stageTransitionSound.load();
  const waitingSound = new Audio("assets/sounds/waiting.mp3");
  waitingSound.preload = "auto";
  waitingSound.loop = true;
  waitingSound.load();
  const backgroundSound = new Audio("assets/sounds/background.wav");
  backgroundSound.preload = "none";
  backgroundSound.loop = true;
  backgroundSound.volume = 0.5;
  function syncBackgroundSound() {
    if (save.sound !== false) {
      if (backgroundSound.paused) {
        backgroundSound.play().catch(error => console.warn("BGMを再生できませんでした:", error));
      }
    } else if (!backgroundSound.paused) {
      backgroundSound.pause();
    }
  }

  function playHoverSound() {
    if (save.sound === false) return;
    functionSound.currentTime = 0;
    functionSound.play().catch(error => console.warn("関数効果音を再生できませんでした:", error));
  }

  function playGetFunctionSound() {
    if (save.sound === false) return;
    getFunctionSound.currentTime = 0;
    getFunctionSound.play().catch(error => console.warn("関数解禁音を再生できませんでした:", error));
  }

  function playCompleteSound() {
    if (save.sound === false) return;
    completeSound.currentTime = 0;
    completeSound.play().catch(error => console.warn("全クリ効果音を再生できませんでした:", error));
  }

  function playKeyboardSound() {
    if (save.sound === false) return;
    keyboardSound.currentTime = 0;
    keyboardSound.play().catch(error => console.warn("キーボード効果音を再生できませんでした:", error));
  }

  function playStageTransitionSound() {
    if (save.sound === false) return;
    stageTransitionSound.currentTime = 0;
    stageTransitionSound.play().catch(error => console.warn("ステージ遷移音を再生できませんでした:", error));
  }

  function loadWaitingBuffer() {
    waitingBufferPromise ??= fetch("assets/sounds/waiting.mp3")
      .then(response => {
        if (!response.ok) throw new Error(`待機効果音を読み込めません (${response.status})`);
        return response.arrayBuffer();
      })
      .then(data => soundContext.decodeAudioData(data));
    return waitingBufferPromise;
  }

  function makeSeamlessLoopBuffer(buffer) {
    const fadeFrames = Math.min(Math.round(buffer.sampleRate * 0.05), Math.floor(buffer.length / 4));
    if (!fadeFrames) return buffer;
    const loopBuffer = soundContext.createBuffer(
      buffer.numberOfChannels,
      buffer.length - fadeFrames,
      buffer.sampleRate
    );
    const overlapStart = buffer.length - fadeFrames * 2;
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const input = buffer.getChannelData(channel);
      const output = loopBuffer.getChannelData(channel);
      output.set(input.subarray(fadeFrames, buffer.length - fadeFrames));
      for (let frame = 0; frame < fadeFrames; frame++) {
        const progress = (frame + 1) / fadeFrames;
        const tail = input[overlapStart + fadeFrames + frame];
        const head = input[frame];
        output[overlapStart + frame] = tail * Math.cos(progress * Math.PI / 2)
          + head * Math.sin(progress * Math.PI / 2);
      }
    }
    return loopBuffer;
  }

  async function syncWaitingSound() {
    const shouldPlay = playback?.waitingSound && save.sound !== false;
    if (!shouldPlay) {
      waitingStartRequest++;
      if (waitingSource) {
        waitingSource.stop();
        waitingSource.disconnect();
        waitingSource = null;
      }
      if (!waitingSound.paused) {
        waitingSound.pause();
        waitingSound.currentTime = 0;
      }
      return;
    }
    if (waitingSource || !waitingSound.paused) return;
    if (!soundContext) {
      waitingSound.play().catch(error => console.warn("待機効果音を再生できませんでした:", error));
      return;
    }

    const request = ++waitingStartRequest;
    try {
      const buffer = makeSeamlessLoopBuffer(await loadWaitingBuffer());
      if (request !== waitingStartRequest || !playback?.waitingSound || save.sound === false) return;
      const source = soundContext.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(soundContext.destination);
      source.start();
      waitingSource = source;
    } catch (error) {
      if (request !== waitingStartRequest || !playback?.waitingSound || save.sound === false) return;
      console.warn("待機効果音のループを準備できませんでした:", error);
      waitingSound.currentTime = 0;
      waitingSound.play().catch(error => console.warn("待機効果音を再生できませんでした:", error));
    }
  }

  function celebrate(completed) {
    clearTimeout(celebrationTimer);
    clearTimeout(clearTimer);
    clearTimeout(clearSoundTimer);
    clearSoundTimer = undefined;
    celebrationTimer = setTimeout(() => {
      clearBurst.hidden = false;
      tapeBlock.classList.add("solved");
      playClearSound();
      clearTimer = setTimeout(() => {
        clearBurst.hidden = true;
        const nextIndex = stageIndex + 1;
        const next = stages[nextIndex];
        const canGoNext = Boolean(next && unlocked(nextIndex));
        clearNextButton.hidden = !completed && !canGoNext;
        clearNextButton.textContent = completed ? "問題一覧へ" : "次のステージへ";
        clearNextButton.dataset.destination = completed ? "list" : "next";
        clearMessage.textContent = completed
          ? "全ステージクリア！おめでとうございます。"
          : canGoNext
            ? `次のステージは「${next.label ?? next.id}」です。`
            : "すべてのテストケースに合格しました。";
        if (!clearDialog.open) {
          clearDialog.showModal();
          if (completed) playCompleteSound();
        }
      }, clearBurstDuration);
    }, celebrationLeadIn);
  }

  function renderTile(label, kind, count) {
    const tile = document.createElement("span");
    if (kind === "bracket") {
      tile.className = "editor-bracket";
      tile.dataset.piece = kind;
      tile.dataset.side = label === "[" ? "open" : "close";
      tile.textContent = label;
      return tile;
    }
    tile.className = "editor-tile" + (Object.hasOwn(builtins, kind) ? " function-name" : "");
    tile.dataset.piece = kind;
    if (Object.hasOwn(builtins, kind)) {
      tile.style.setProperty("--piece", functionCategories[builtins[kind].category].color);
    }
    tile.textContent = label;
    if (count) {
      const badge = document.createElement("span");
      badge.className = "repeat-badge";
      badge.style.setProperty("--digits", count.length);
      const digits = document.createElement("span");
      digits.textContent = count.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, digit => "⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(digit));
      badge.append(digits);
      tile.append(badge);
    }
    return tile;
  }

  function renderEditorRows() {
    const tokens = /([+<>-])([0-9⁰¹²³⁴⁵⁶⁷⁸⁹]*)|([A-Za-z][A-Za-z0-9_]*!?)|([\[\],.])|[ \t]+|[^]/gu;
    let rowStart = 0;
    editorRows = source.value.split("\n").map(line => {
      const node = document.createElement("div");
      node.className = "editor-row";
      const segments = [];
      for (const { 0: raw, 1: arithmetic, 2: count, 3: name, 4: other, index } of line.matchAll(tokens)) {
        const op = arithmetic || other;
        const fn = name?.replace(/!$/, "").toUpperCase();
        const kind = op ? pieceKinds[op] : fn && Object.hasOwn(builtins, fn) ? fn : "";
        const piece = document.createElement("span");
        piece.className = kind && kind !== "bracket" ? "editor-token has-piece" : "editor-token";
        const tile = kind ? renderTile(op || name.toLowerCase(), kind, count) : null;
        if (tile) {
          piece.append(tile);
        } else {
          piece.textContent = raw;
        }
        node.append(piece);
        segments.push({
          node: piece, tile, call: fn && Object.hasOwn(builtins, fn) ? name.toUpperCase() : null,
          start: rowStart + index, end: rowStart + index + raw.length
        });
      }
      const entry = { node, segments, start: rowStart, end: rowStart + line.length };
      rowStart += line.length + 1;
      return entry;
    });
    mirror.replaceChildren(...editorRows.map(row => row.node));
  }

  function paintEditor() {
    if (renderedSource !== source.value) {
      renderedSource = source.value;
      renderEditorRows();
      renderedActive = -1;
      activeTile = null;
      paintEditorSelection();
    }
    if (renderedActive !== activeCharacter) {
      activeTile?.classList.remove("active-op");
      const row = editorRows.find(row => activeCharacter >= row.start && activeCharacter < row.end);
      activeTile = row?.segments.find(segment => activeCharacter >= segment.start && activeCharacter < segment.end)?.tile;
      activeTile?.classList.add("active-op");
      renderedActive = activeCharacter;
    }
    if (activeCharacter >= 0 && activeTile) revealEditorTile(activeTile);
  }

  function revealEditorTile(tile) {
    const viewport = editor.getBoundingClientRect();
    const rect = tile.getBoundingClientRect();
    const margin = 12;
    if (rect.left < viewport.left + margin) {
      editor.scrollLeft += rect.left - viewport.left - margin;
    } else if (rect.right > viewport.right - margin) {
      editor.scrollLeft += rect.right - viewport.right + margin;
    }
    if (rect.top < viewport.top + margin) {
      editor.scrollTop += rect.top - viewport.top - margin;
    } else if (rect.bottom > viewport.bottom - margin) {
      editor.scrollTop += rect.bottom - viewport.bottom + margin;
    }
  }

  // The native textarea keeps keyboard and clipboard editing. Positions are
  // projected onto the fixed-width tiles so a long function name is one piece.
  function editorX(row, offset) {
    const segment = row.segments.find(segment => offset < segment.end);
    if (!segment) {
      const last = row.segments.at(-1);
      return last ? last.node.getBoundingClientRect().right : row.node.getBoundingClientRect().left;
    }
    const rect = segment.node.getBoundingClientRect();
    return rect.left + rect.width * (offset - segment.start) / (segment.end - segment.start);
  }

  function paintEditorSelection(reveal = false) {
    editorSelection.replaceChildren();
    updateFootprintAtCaret();
    if (!editorRows.length) return;
    const { start, end, direction } = editorSelectionState;
    const origin = editorPaper.getBoundingClientRect();
    for (const row of editorRows) {
      if (row.end < start || row.start > end) continue;
      const left = editorX(row, Math.max(start, row.start));
      const right = editorX(row, Math.min(end, row.end));
      const isCaret = start === end;
      const box = document.createElement("span");
      const top = row.node.getBoundingClientRect().top;
      box.className = isCaret ? "editor-caret" : "editor-range";
      box.style.left = (left - origin.left) + "px";
      box.style.top = (top - origin.top) + "px";
      if (!isCaret) box.style.width = Math.max(2, right - left) + "px";
      editorSelection.append(box);
      if (reveal && (direction === "backward" ? start >= row.start : end <= row.end)) {
        const viewport = editor.getBoundingClientRect();
        const x = direction === "backward" ? left : right;
        if (x < viewport.left + 7) editor.scrollLeft += x - viewport.left - 14;
        if (x > viewport.right - 7) editor.scrollLeft += x - viewport.right + 14;
        if (top < viewport.top) editor.scrollTop += top - viewport.top;
        if (top + row.node.offsetHeight > viewport.bottom) editor.scrollTop += top + row.node.offsetHeight - viewport.bottom;
      }
    }
  }

  function editorOffset(x, y) {
    const first = editorRows[0].node.getBoundingClientRect();
    const rowNumber = Math.max(0, Math.min(editorRows.length - 1, Math.floor((y - first.top) / first.height)));
    const row = editorRows[rowNumber];
    for (const segment of row.segments) {
      const rect = segment.node.getBoundingClientRect();
      if (x <= rect.left) return segment.start;
      if (x < rect.right && rect.width > 0) {
        return segment.start + Math.round((x - rect.left) / rect.width * (segment.end - segment.start));
      }
    }
    return row.end;
  }

  function selectEditorText(anchor, cursor) {
    setEditorSelection(Math.min(anchor, cursor), Math.max(anchor, cursor), cursor < anchor ? "backward" : "forward");
    paintEditorSelection();
  }

  function paintLength() {
    const length = byId("length");
    length.hidden = !allCleared();
    if (length.hidden) return;
    try {
      length.textContent = exportBrainfuck(compile(source.value, library(), false)).length + " 命令";
    } catch {
      length.textContent = "— 命令";
    }
  }

  function buildCells(row, count, editable = false) {
    const role = editable ? "button" : "div";
    if (row.children.length === count && row.dataset.cellType === role) return;
    row.dataset.cellType = role;
    const cells = Array.from({ length: count }, () => {
      const cell = document.createElement(role);
      if (editable) cell.type = "button";
      cell.className = "cell";
      return cell;
    });
    row.replaceChildren(...cells);
  }

  function tapeValue(start, index) {
    return (start instanceof Map ? start.get(index) : start[index]) ?? 0;
  }

  function tapeEnd(start) {
    if (!(start instanceof Map)) return start.length - 1;
    let end = 0;
    for (const index of start.keys()) end = Math.max(index, end);
    return end;
  }

  function pageStart(index) {
    return Math.floor(index / TAPE_PAGE_SIZE) * TAPE_PAGE_SIZE;
  }

  function formatOutput(output) {
    const first = Math.max(0, output.length - OUTPUT_DISPLAY_LIMIT);
    let text = first ? "… " : "";
    for (let index = first; index < output.length; index++) {
      const byte = output[index];
      if (byte >= 32 && byte <= 126) {
        text += String.fromCharCode(byte);
        continue;
      }
      if (byte >= 0xc2 && byte <= 0xf4) {
        const width = byte < 0xe0 ? 2 : byte < 0xf0 ? 3 : 4;
        try {
          const character = outputDecoder.decode(Uint8Array.from(output.slice(index, index + width)));
          if (!/^[\p{C}\p{Zl}\p{Zp}]$/u.test(character)) {
            text += character;
            index += width - 1;
            continue;
          }
        } catch {
          // Keep malformed or incomplete UTF-8 visible as individual bytes.
        }
      }
      text += "\\x" + byte.toString(16).toUpperCase().padStart(2, "0");
    }
    return text;
  }

  function paintTape(example, machine, keepPage = false) {
    shownTape = { example, machine };
    const goal = byId("goal");
    const hasTapeGoal = !inSandbox && example.goal !== null;
    const leftOverflow = footprintAtCaret.some(([first]) => first < 0);
    footprintOverflow = leftOverflow;
    paintWarning();
    const pointer = machine?.pointer ?? example.origin ?? 0;
    if (!keepPage) tapeStart = pageStart(pointer);
    const footprintEnd = footprintAtCaret.at(-1)?.[1] ?? 0;
    const last = Math.max(inSandbox ? TAPE_PAGE_SIZE - 1 : 7, tapeEnd(example.start), machine?.rightmost ?? 0, footprintEnd);
    tapeLast = inSandbox ? Number.MAX_SAFE_INTEGER : last;
    if (!inSandbox && tapeStart > last) tapeStart = pageStart(last);
    const end = Math.min(Number.MAX_SAFE_INTEGER, tapeStart + TAPE_PAGE_SIZE - 1);
    const count = (inSandbox ? end : Math.min(end, last)) - tapeStart + 1;
    buildCells(tape, count, inSandbox);
    if (hasTapeGoal) buildCells(goal, count);
    for (let slot = 0; slot < count; slot++) {
      const index = tapeStart + slot;
      const value = machine ? readCell(machine, index) : tapeValue(example.start, index);
      const cell = tape.children[slot];
      cell.dataset.index = index;
      cell.style.setProperty("--cell-index", slot % 8);
      cell.textContent = value;
      cell.classList.toggle("pointer", index === pointer);
      cell.classList.toggle("zero", value === 0);
      const usedByCall = footprintAtCaret.some(([first, last]) => index >= first && index <= last);
      cell.classList.toggle("used-by-call", usedByCall);
      cell.classList.toggle("call-overflow", leftOverflow && (usedByCall || index === 0));
      if (inSandbox) {
        cell.disabled = Boolean(playback);
        cell.setAttribute("aria-label", "セル " + index + "、値 " + value);
      } else if (hasTapeGoal) {
        const target = example.goal[index] ?? 0;
        goal.children[slot].textContent = target;
        goal.children[slot].classList.toggle("zero", target === 0);
      }
    }
    if (!keepPage && machine && tape.children[pointer - tapeStart]) {
      const cell = tape.children[pointer - tapeStart];
      const left = cell.offsetLeft;
      if (left < tape.scrollLeft) tape.scrollLeft = left;
      if (left + cell.offsetWidth > tape.scrollLeft + tape.clientWidth) {
        tape.scrollLeft = left + cell.offsetWidth - tape.clientWidth;
      }
    } else if (!keepPage) {
      tape.scrollLeft = 0;
    }
    goal.scrollLeft = tape.scrollLeft;
    const output = machine?.output ?? [];
    const hasOutputGoal = example.goal === null;
    const hasInput = Array.isArray(example.input);
    sandboxSetup.hidden = !inSandbox && !hasInput;
    sandboxInput.readOnly = !inSandbox;
    sandboxInput.value = inSandbox ? sandbox.input : hasInput ? formatOutput(example.input) : "";
    byId("io-example").hidden = !hasOutputGoal;
    byId("sandbox-output-line").hidden = !hasOutputGoal && (!(inSandbox || replayCase !== null) || !output.length);
    if (hasOutputGoal) {
      byId("io-example").textContent = "サンプル1 · 入力 " + formatOutput(example.input)
        + " → 目標 " + formatOutput(example.output);
    }
    if (inSandbox) {
      byId("rule").textContent = job && !playback && machine
        ? "セルをタップして途中の値を編集"
        : "セルをタップして初期値を編集";
    }
    if (!byId("sandbox-output-line").hidden) {
      if (!output.length) {
        sandboxOutput.textContent = hasOutputGoal ? "—" : "";
      } else {
        sandboxOutput.textContent = formatOutput(output);
      }
    }
  }

  function panTape(delta) {
    if (!shownTape || playback) return;
    let left = tape.scrollLeft + delta;
    const limit = tape.scrollWidth - tape.clientWidth;
    const [first, second] = tape.children;
    if (second) {
      const pitch = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
      const shift = Math.max(1, Math.floor(limit / pitch));
      const oldStart = tapeStart;
      if (left < 0) tapeStart = Math.max(0, tapeStart - shift);
      if (left > limit) tapeStart = Math.min(Math.max(tapeStart, tapeLast - TAPE_PAGE_SIZE + 1), tapeStart + shift);
      if (oldStart !== tapeStart) {
        paintTape(shownTape.example, shownTape.machine, true);
        left += (oldStart - tapeStart) * pitch;
      }
    }
    tape.scrollLeft = left;
  }

  function putInRanges(cells) {
    const ranges = [];
    for (const cell of [...cells].sort((a, b) => a - b)) {
      const range = ranges.at(-1);
      if (range && range[1] + 1 === cell) range[1] = cell;
      else ranges.push([cell, cell]);
    }
    return ranges;
  }

  function makeLibraryEntry(stage, program, cells) {
    const frame = stage.frame ?? 1;
    const left = stage.frameLeft ?? 0;
    const footprint = putInRanges(cells);
    const work = footprint.flatMap(([start, end]) => [
      ...(start < -left ? [[start, Math.min(end, -left - 1)]] : []),
      ...(end >= frame ? [[Math.max(frame, start), end]] : [])
    ]);
    return { code: program.code, calls: [...program.calls], bindings: [...program.bindings], footprint, work };
  }

  function upgradeLibraryEntries() {
    const previous = library();
    for (const stage of stages) {
      const name = stage.grant;
      if (!name || !save.entries[name] || save.entries[name].footprint) continue;
      const latest = record(stage.id).solutions.at(-1);
      if (latest === undefined) continue;
      try {
        const program = compile(latest, previous);
        const cells = new Set();
        const samples = [stage.tests[0], stage.tests[Math.floor(stage.tests.length / 2)], stage.tests.at(-1)];
        let complete = true;
        for (const example of samples) {
          const sample = createMachine(program, example, false, true);
          if (!advance(sample, 35_000) || !matches(sample, example)) {
            complete = false;
            break;
          }
          for (const cell of sample.used) cells.add(cell - (example.origin ?? 0));
        }
        if (complete) save.entries[name] = makeLibraryEntry(stage, program, cells);
      } catch {
        // An older saved solution may depend on a function snapshot no longer available.
      }
    }
  }

  function positionsForCall(segment, entry) {
    const example = previewExample();
    let pointer = example.origin ?? 0;
    try {
      const program = compile(source.value, library());
      const callStart = program.positions.indexOf(segment.start);
      if (callStart !== -1) {
        const preview = createMachine(program, example, false);
        advance(preview, 35_000, callStart);
        if (preview.ip === callStart) pointer = preview.pointer;
      }
    } catch {
      // While an edit is incomplete, show the function's offsets from cell 0.
    }
    const frame = stages.find(stage => stage.grant === segment.call)?.frame ?? 1;
    const footprint = entry.footprint ?? [[0, frame - 1]];
    return footprint.map(([first, last]) => [first + pointer, last + pointer]);
  }

  function updateFootprintAtCaret() {
    const caret = editorSelectionState.start;
    const row = editorRows.find(row => caret >= row.start && caret <= row.end);
    const pinnedSegment = pinnedCallRange
      && editorSelectionState.start === pinnedCallRange.caret
      && editorSelectionState.end === pinnedCallRange.caret
      ? editorRows.flatMap(row => row.segments).find(segment =>
        segment.call && segment.start === pinnedCallRange.start && segment.end === pinnedCallRange.end)
      : null;
    const segment = pinnedSegment ?? (document.activeElement === source && editorSelectionState.end === caret
      ? row?.segments.find(segment => segment.call && segment.end === caret) : null);
    const entry = segment && library()[segment.call];
    const key = entry
      ? stageIndex + ":" + inSandbox + ":" + segment.start + ":" + segment.end + ":" + caret + ":" + source.value
      : "";
    if (footprintKey === key) return;
    footprintKey = key;
    footprintAtCaret = entry ? positionsForCall(segment, entry) : [];
    if (footprintAtCaret.length && !footprintAtCaret.some(([first, last]) => first < tapeStart + TAPE_PAGE_SIZE && last >= tapeStart)) {
      tapeStart = pageStart(Math.max(0, footprintAtCaret[0][0]));
      tape.scrollLeft = 0;
    }
    if (shownTape) paintTape(shownTape.example, shownTape.machine, true);
  }

  function paintNavigation() {
    const stage = stages[stageIndex];
    stageTitle.textContent = inSandbox ? "コードテスト" : stage.label ?? stage.id;
    previousStage.hidden = inSandbox;
    nextStage.hidden = inSandbox;
    sandboxButton.setAttribute("aria-pressed", inSandbox);
    sandboxButton.title = inSandbox ? "ステージに戻る" : "コードテストを開く";
    previousStage.disabled = stageIndex === 0;
    nextStage.disabled = stageIndex === stages.length - 1 || !unlocked(stageIndex + 1);
    stageList.replaceChildren(...stages.map((stage, index) => {
      const { solutions, bestLength } = record(stage.id);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "stage-choice";
      button.disabled = !unlocked(index);
      if (!inSandbox && index === stageIndex) button.setAttribute("aria-current", "step");
      button.addEventListener("pointerenter", event => {
        if (event.pointerType !== "touch") playHoverSound();
      });

      const state = document.createElement("span");
      state.className = "stage-state";
      if (solutions.length) {
        state.classList.add("stage-result");
        const check = document.createElement("span");
        check.className = "check";
        check.textContent = "✓";
        check.setAttribute("aria-label", "クリア済み");
        const counts = document.createElement("span");
        const best = document.createElement("b");
        best.textContent = bestLength ?? "—";
        const target = document.createElement("b");
        target.textContent = stage.target;
        counts.append("最短 ", best, " / 目標 ", target, " 命令");
        state.append(check, counts);
      } else if (button.disabled) {
        state.textContent = "未解禁";
      }
      button.append(stage.label ?? stage.id, state);
      button.addEventListener("click", () => {
        showStageList(false);
        changeStage(index);
      });
      return button;
    }));
    history.hidden = inSandbox || !record().solutions.length;
  }

  function showStageList(visible) {
    if (visible && playback) {
      stop();
      activeCharacter = -1;
      paintEditor();
      setStatus("停止");
    }
    playScreen.hidden = visible;
    stageListScreen.hidden = !visible;
    byId("top-actions").hidden = visible;
    if (visible) byId("stage-list-title").focus();
    else showStages.focus({ preventScroll: true });
  }

  function changeStage(index) {
    if (index < 0 || index >= stages.length || !unlocked(index)) return;
    if (inSandbox || index !== stageIndex) {
      playStageTransitionSound();
      openStage(index);
    }
    stageTitle.focus({ preventScroll: true });
  }

  function paintContract(list, name) {
    const { effect, sideEffect, zero, note } = builtins[name];
    const rows = [["処理", effect], ["副作用", sideEffect]];
    const notes = [];
    if (zero.length) {
      const positions = zero.map(offset => offset === -1 ? "左隣" : offset < 0 ? "左に " + -offset + " つ先" :
        offset === 0 ? "現在" : offset === 1 ? "右隣" : "右に " + offset + " つ先");
      notes.push(positions.join("と") + "のセルは、呼び出す前に 0 にしておく。");
    }
    if (save.entries[name]?.work?.length) {
      notes.push("黄色で示される追加の作業セルも呼び出す前に 0 にしておく。");
    }
    if (note) notes.push(note);
    if (notes.length) rows.push(["備考", notes.join(" ")]);
    list.replaceChildren(...rows.flatMap(([label, value]) => {
      const term = document.createElement("dt");
      term.textContent = label;
      const definition = document.createElement("dd");
      definition.textContent = value;
      return [term, definition];
    }));
  }

  function showContract(name) {
    if (shownContract !== name) {
      shownContract = name;
      contractTitle.textContent = name.toLowerCase();
      contractTitle.dataset.piece = name;
      contractTitle.style.setProperty("--piece", functionCategories[builtins[name].category].color);
      paintContract(byId("contract-details"), name);
      contractContent.hidden = false;
      contractPanel.scrollTop = 0;
    }
  }

  function restoreContract() {
    if (pinnedContract) {
      showContract(pinnedContract);
      return;
    }
    shownContract = null;
    contractTitle.textContent = "関数の仕様";
    delete contractTitle.dataset.piece;
    contractTitle.style.removeProperty("--piece");
    contractContent.hidden = true;
  }

  function announceUnlock(name) {
    const color = functionCategories[builtins[name].category].color;
    unlockDialog.style.setProperty("--piece", color);
    unlockDialog.dataset.piece = name;
    byId("unlock-name").textContent = name.toLowerCase();
    byId("unlock-name").style.setProperty("--piece", color);
    paintContract(byId("unlock-details"), name);
    setTimeout(() => {
      const showUnlock = () => {
        if (!unlockDialog.open) {
          unlockDialog.showModal();
          playGetFunctionSound();
        }
      };
      if (clearDialog.open) clearDialog.addEventListener("close", showUnlock, { once: true });
      else showUnlock();
    }, celebrationLeadIn + clearBurstDuration + 100);
  }

  function paintLibrary() {
    const names = Object.keys(save.entries);
    const categories = Object.entries(functionCategories).map(([id, category]) => ({
      id,
      category,
      members: Object.keys(builtins).filter(name =>
        names.includes(name) && builtins[name].category === id
      )
    })).filter(({ members }) => members.length);
    libraryArea.hidden = !categories.length || (!inSandbox && Boolean(stages[stageIndex].commands));
    libraryShelf.replaceChildren();
    if (libraryArea.hidden) return;
    if (!categories.some(({ id }) => id === selectedLibraryCategory)) {
      selectedLibraryCategory = categories[0].id;
    }
    const active = categories.find(({ id }) => id === selectedLibraryCategory);
    const tabs = document.createElement("div");
    tabs.className = "library-tabs";
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "関数ジャンル");

    const activateCategory = id => {
      selectedLibraryCategory = id;
      pinnedContract = null;
      restoreContract();
      paintLibrary();
      libraryShelf.querySelector('[role="tab"][aria-selected="true"]')?.focus();
    };

    categories.forEach(({ id, category }, index) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.id = `library-tab-${id}`;
      tab.dataset.category = id;
      tab.style.setProperty("--category-color", category.color);
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(id === active.id));
      tab.setAttribute("aria-controls", "library-category-panel");
      tab.tabIndex = id === active.id ? 0 : -1;
      tab.textContent = category.label;
      tab.addEventListener("click", () => activateCategory(id));
      tab.addEventListener("keydown", event => {
        let nextIndex;
        if (event.key === "ArrowRight") nextIndex = (index + 1) % categories.length;
        else if (event.key === "ArrowLeft") nextIndex = (index + categories.length - 1) % categories.length;
        else if (event.key === "Home") nextIndex = 0;
        else if (event.key === "End") nextIndex = categories.length - 1;
        else return;
        event.preventDefault();
        activateCategory(categories[nextIndex].id);
      });
      tabs.append(tab);
    });

    const panel = document.createElement("div");
    panel.id = "library-category-panel";
    panel.className = "library-category-panel";
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", `library-tab-${active.id}`);
    panel.style.setProperty("--category-color", active.category.color);

    for (const name of active.members) {
      const button = document.createElement("button");
      button.type = "button";
      const label = name.toLowerCase();
      button.textContent = label;
      button.dataset.piece = name;
      button.addEventListener("pointerdown", prepareToolbarInput);
      button.addEventListener("pointerenter", event => {
        if (event.pointerType !== "touch") {
          showContract(name);
          playHoverSound();
        }
      });
      button.addEventListener("focus", () => showContract(name));
      button.addEventListener("click", event => {
        pinnedContract = name;
        showContract(name);
        playKeyboardSound();
        releaseEditorForTouch(event);
        const insertionAt = editorSelectionState.start;
        insert(" " + label + " ");
        pinnedCallRange = {
          start: insertionAt + 1,
          end: insertionAt + 1 + label.length,
          caret: editorSelectionState.start
        };
        updateFootprintAtCaret();
      });
      panel.append(button);
    }

    libraryShelf.append(tabs, panel);
  }

  function toByte(text) {
    const integer = text.normalize("NFKC").trim();
    if (!/^[+-]?\d+$/.test(integer)) return 0;
    return Math.max(0, Math.min(255, Number(integer)));
  }

  function parseCellValues(text) {
    return text.split(/[\s,]+/).filter(Boolean).map(toByte);
  }

  function sandboxStartValues() {
    if (typeof sandbox.start === "string") {
      return new Map(parseCellValues(sandbox.start).map((value, index) => [index, value]).filter(([, value]) => value));
    }
    return new Map(Object.entries(sandbox.start ?? {}).map(([index, value]) => [Number(index), value]));
  }

  function sandboxExample() {
    return { start: sandboxStartValues(), origin: 0, input: inputEncoder.encode(sandbox.input), goal: [] };
  }

  function previewExample() {
    return inSandbox ? { start: sandboxStartValues(), origin: 0, goal: [] } : stages[stageIndex].tests[replayCase ?? 0];
  }

  function paintCaseControls() {
    const stage = stages[stageIndex];
    caseContext.hidden = inSandbox;
    caseContext.textContent = replayCase === null ? "全 " + stage.tests.length + " ケース" :
      "再試行 " + (replayCase + 1) + " / " + stage.tests.length;
    failedCasePanel.hidden = inSandbox || failedCase === null;
    if (failedCasePanel.hidden) return;
    const example = stage.tests[failedCase];
    const hasOutputGoal = example.goal === null;
    byId("failed-case-title").textContent = (replayCase === null ? "失敗したケース " : "再試行中のケース ") +
      (failedCase + 1) + " / " + stage.tests.length;
    byId("failed-case-start-label").textContent = hasOutputGoal ? "入力" : "初期値";
    byId("failed-case-start").textContent = "[ " + (hasOutputGoal ? example.input : example.start).join(", ") + " ]";
    byId("failed-case-goal").textContent = "[ " + (hasOutputGoal ? example.output : example.goal).join(", ") + " ]";
    byId("failed-case-detail").textContent = failedDetail;
    replayButton.textContent = replayCase === null ? "このケースを試す" : "全ケースに戻る";
  }

  function toggleCaseReplay() {
    if (inSandbox || failedCase === null || playback) return;
    replayCase = replayCase === null ? failedCase : null;
    paintCaseControls();
    edited();
  }

  function editTapeCell(cell) {
    const index = Number(cell.dataset.index);
    const runningJob = playback ? job : null;
    const start = runningJob ? null : sandboxStartValues();
    const original = runningJob ? readCell(runningJob.machine, index) : start.get(index) ?? 0;
    const replacement = document.createElement("div");
    replacement.className = cell.className;
    replacement.dataset.index = cell.dataset.index;

    const input = document.createElement("input");
    input.type = "text";
    input.inputMode = "numeric";
    input.enterKeyHint = "done";
    input.className = "cell-value";
    input.setAttribute("aria-label", "セル " + index + (runningJob ? " の値" : " の初期値"));
    input.value = String(original);
    replacement.append(input);

    let finished = false;
    function closeEditor(confirm, focusCell = false) {
      if (finished) return;
      const value = toByte(input.value);
      finished = true;
      replacement.replaceWith(cell);
      if (confirm && value !== original) {
        const scrollLeft = tape.scrollLeft;
        if (runningJob && job === runningJob) {
          writeCell(runningJob.machine, index, value);
          paintTape(runningJob.example, runningJob.machine, true);
        } else if (!runningJob) {
          if (value) start.set(index, value);
          else start.delete(index);
          sandbox.start = Object.fromEntries(start);
          if (job && inSandbox) {
            const scrollLeft = tape.scrollLeft;
            job.example = sandboxExample();
            job.machine = createMachine(job.program, job.example, save.warnings);
            job.judged = false;
            resetCaseVerdicts();
            activeCharacter = -1;
            showExecution(job.example, job.machine);
            tape.scrollLeft = scrollLeft;
            setExecutionWarning("");
            setStatus();
            updateExecutionButtons();
            store();
          } else {
            edited(true);
          }
        }
        tape.scrollLeft = scrollLeft;
      }
      if (focusCell) cell.focus({ preventScroll: true });
    }

    input.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === "Escape") {
        event.preventDefault();
        closeEditor(event.key === "Enter", true);
      }
    });
    input.addEventListener("blur", () => closeEditor(true));
    cell.replaceWith(replacement);
    input.focus({ preventScroll: true });
    input.select();
  }

  function openStage(index) {
    stop();
    clearTimeout(celebrationTimer);
    resetCaseVerdicts();
    failedCase = null;
    replayCase = null;
    failedDetail = "";
    inSandbox = index === null;
    if (!inSandbox) stageIndex = index;
    pinnedContract = null;
    pinnedCallRange = null;
    restoreContract();
    const stage = stages[stageIndex];
    save.stage = stage.id;
    save.view = inSandbox ? "sandbox" : "stage";
    source.value = inSandbox ? sandbox.draft : record().draft;
    clearTimeout(historyFeedback);
    history.textContent = historyLabel;
    setEditorSelection(0);
    editor.scrollTop = 0;
    editor.scrollLeft = 0;
    activeCharacter = -1;
    byId("goal-label").hidden = inSandbox;
    caseRunButton.hidden = inSandbox;
    byId("rule").textContent = stage.rule;
    byId("rule").title = inSandbox ? "" : "ポインタはセル 0 に戻す";
    const guide = byId("tutorial-guide");
    guide.hidden = inSandbox || !stage.hint;
    guide.textContent = stage.hint ?? "";
    byId("goal-line").hidden = inSandbox || stage.tests[0].goal === null;
    for (const command of byId("commands").children) {
      command.hidden = !inSandbox && Boolean(stage.commands)
        && !command.dataset.action && !stage.commands.includes(command.textContent);
    }
    footprintKey = "";
    footprintAtCaret = [];
    paintNavigation();
    paintLibrary();
    paintCaseControls();
    paintTape(previewExample());
    paintEditor();
    paintLength();
    setExecutionWarning("");
    setStatus();
    store();
    updateExecutionButtons();
    if (storageFailed) setStatus("このブラウザでは保存できません", "error");
  }

  function edited(keepPage = false) {
    pinnedCallRange = null;
    stop();
    resetCaseVerdicts();
    (inSandbox ? sandbox : record()).draft = source.value;
    store();
    activeCharacter = -1;
    footprintKey = footprintAtCaret.length ? "refresh" : "";
    footprintAtCaret = [];
    paintTape(previewExample(), undefined, keepPage);
    paintEditor();
    paintLength();
    updateFootprintAtCaret();
    setStatus(storageFailed ? "このブラウザでは保存できません" : "", storageFailed ? "error" : "");
    setExecutionWarning("");
  }

  function isTouchInput(event) {
    return event.pointerType === "touch"
      || event.sourceCapabilities?.firesTouchEvents
      || (!event.pointerType && event.detail > 0
        && (matchMedia("(pointer: coarse)").matches
          || matchMedia("(any-pointer: coarse)").matches
          || navigator.maxTouchPoints > 0));
  }

  function prepareToolbarInput(event) {
    if (document.activeElement !== source) return;
    rememberEditorSelection();
    if (event.pointerType === "touch") source.blur();
    else event.preventDefault();
  }

  function releaseEditorForTouch(event) {
    if (!isTouchInput(event) || document.activeElement !== source) return;
    rememberEditorSelection();
    source.blur();
  }

  function insert(text) {
    if (document.activeElement === source && document.execCommand?.("insertText", false, text)) return;
    const { start, end } = editorSelectionState;
    source.value = source.value.slice(0, start) + text + source.value.slice(end);
    setEditorSelection(start + text.length);
    edited();
  }

  function deleteBackward() {
    const { start, end } = editorSelectionState;
    if (start === end && start === 0) return;
    if (document.activeElement === source && document.execCommand?.("delete")) return;
    const deleteFrom = start === end ? start - 1 : start;
    source.value = source.value.slice(0, deleteFrom) + source.value.slice(end);
    setEditorSelection(deleteFrom);
    edited();
  }

  function moveEditorCursor(direction) {
    const { start, end } = editorSelectionState;
    const position = start !== end ? (direction < 0 ? start : end) : start + direction;
    setEditorSelection(position);
    if (pinnedCallRange && editorSelectionState.start !== pinnedCallRange.caret) pinnedCallRange = null;
    paintEditorSelection(true);
  }

  function setPlayback(next) {
    playback = next;
    syncWaitingSound();
    const locked = Boolean(next);
    const casePlayback = Boolean(next?.caseOnly);
    editor.inert = locked;
    source.readOnly = locked;
    for (const button of byId("commands").querySelectorAll("button")) button.disabled = locked;
    for (const button of byId("digits").querySelectorAll("button")) button.disabled = locked;
    for (const button of libraryShelf.querySelectorAll("button")) button.disabled = locked;
    pauseCaseButton.hidden = !casePlayback;
    pauseCaseButton.disabled = !casePlayback;
    updateExecutionButtons();
    replayButton.disabled = Boolean(next);
    if (inSandbox) for (const cell of tape.children) cell.disabled = Boolean(next);
  }

  function updateExecutionButtons() {
    const locked = Boolean(playback);
    const casePlayback = Boolean(playback?.caseOnly);
    const finished = Boolean(job?.judged);
    const idleLabel = inSandbox
      ? (pausedCase && !finished ? "再開" : "実行")
      : "提出";
    const stopping = locked && !casePlayback;
    runButton.disabled = casePlayback || (inSandbox && finished);
    runButton.textContent = stopping ? "□" : "▶";
    runButton.setAttribute("aria-label", stopping ? "停止" : idleLabel);
    runButton.title = stopping ? "停止"
      : pausedCase && inSandbox && !finished ? "一時停止したケースを続きから実行"
      : idleLabel + " (Ctrl / ⌘ + Enter)";
    stepButton.disabled = locked || finished;
    caseRunButton.disabled = locked || finished;
    caseRunButton.setAttribute("aria-label", pausedCase && !finished ? "ケースを再開" : "ケースだけ実行");
    caseRunButton.title = pausedCase && !finished
      ? "一時停止したケースを続きから実行"
      : "現在のケースだけ実行";
    resetCaseButton.disabled = locked || !job;
  }

  function stop() {
    pausedCase = false;
    setPlayback(null);
    job = null;
    updateExecutionButtons();
  }

  function finish(stage, program, text, used) {
    const wasComplete = allCleared();
    const current = record();
    const previous = current.solutions.indexOf(text);
    if (previous !== -1) current.solutions.splice(previous, 1);
    current.solutions.push(text);
    rememberLength(current, program);
    const name = stage.grant;
    const unlockedFunction = name && !save.entries[name] ? name : "";
    if (name) {
      save.entries[name] = makeLibraryEntry(stage, program, used);
      footprintKey = "";
      footprintAtCaret = [];
      updateFootprintAtCaret();
    }
    const completed = !save.completionShown && allCleared() && (!wasComplete || stage.id === "chief");
    if (completed) save.completionShown = true;
    store();
    if (unlockedFunction) selectedLibraryCategory = builtins[unlockedFunction].category;
    paintLibrary();
    paintNavigation();
    failedCase = null;
    paintCaseControls();
    setStatus(storageFailed ? "保存できませんでした" : "", storageFailed ? "error" : "");
    if (unlockedFunction) announceUnlock(unlockedFunction);
    paintLength();
    celebrate(completed);
  }

  function begin(submission = false) {
    resetCaseVerdicts();
    pausedCase = false;
    job = null;
    updateExecutionButtons();
    failedCase = null;
    failedDetail = "";
    failedCasePanel.hidden = true;
    if (submission) {
      replayCase = null;
      paintCaseControls();
    }
    const stage = inSandbox ? null : stages[stageIndex];
    const text = source.value;
    setExecutionWarning("");
    setStatus();
    activeCharacter = -1;
    paintEditor();
    const replay = submission ? null : replayCase;
    const example = stage ? stage.tests[replay ?? 0] : sandboxExample();
    paintTape(example);
    try {
      const program = compile(text, stage?.commands ? {} : library());
      if (stage?.commands && [...program.code].some(command => !stage.commands.includes(command))) {
        throw new Error("使える命令 · " + [...stage.commands].join(" "));
      }
      job = {
        stage, example, text, program, replay,
        machine: createMachine(program, example, save.warnings, Boolean(stage?.grant && replay === null)),
        judged: false
      };
      updateExecutionButtons();
      return job;
    } catch (error) {
      setStatus(error.message, "error");
      return null;
    }
  }

  function showExecution(example, machine, showNext = false) {
    activeCharacter = showNext ? machine.program.positions[machine.ip] ?? -1 : -1;
    paintEditor();
    paintTape(example, machine);
  }

  const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));

  function resetCaseVerdicts() {
    caseVerdict.hidden = true;
    caseGauge.hidden = true;
  }

  function paintCaseGauge(passed, total) {
    const label = passed + " / " + total + " ケース通過";
    caseGauge.setAttribute("aria-valuemax", total);
    caseGauge.setAttribute("aria-valuenow", passed);
    caseGauge.setAttribute("aria-valuetext", label);
    caseGaugeFill.style.transform = "scaleX(" + passed / total + ")";
    caseGaugeLabel.textContent = label;
    caseGauge.hidden = false;
  }

  function showCaseVerdict(result) {
    const verdict = document.createElement("strong");
    verdict.textContent = result;
    caseVerdict.dataset.kind = result.toLowerCase();
    caseVerdict.replaceChildren(verdict);
    caseVerdict.hidden = false;
  }

  function caseFailureDetail(machine, example) {
    return machine.error || (machine.pointer !== (example.origin ?? 0) ? "ポインタを開始位置に戻す" :
      example.goal === null ? "出力が目標と一致しません" :
      machine.output.length ? "出力は空にする" : "目標と一致しません");
  }

  function showLocalCaseResult(current) {
    const { stage, example, machine, replay } = current;
    pausedCase = false;
    current.judged = true;
    updateExecutionButtons();
    if (!stage) {
      setStatus(machine.error || "実行完了", machine.error ? "error" : "");
      return;
    }
    const passed = matches(machine, example);
    showCaseVerdict(passed ? "AC" : machine.error ? "RE" : "WA");
    setStatus(passed ? "手元のケースを通過（未提出）" : "× · " + caseFailureDetail(machine, example),
      passed ? "" : "error");
  }

  function resetCurrentCase() {
    if (!job || playback) return;
    pausedCase = false;
    if (inSandbox) job.example = sandboxExample();
    job.machine = createMachine(job.program, job.example, save.warnings, Boolean(job.stage?.grant));
    job.judged = false;
    resetCaseVerdicts();
    activeCharacter = -1;
    showExecution(job.example, job.machine);
    setExecutionWarning("");
    setStatus("ケースをリセットしました");
    updateExecutionButtons();
  }

  function machineDone(machine) {
    return Boolean(machine.error) || machine.ip >= machine.program.code.length;
  }

  async function executeVisibly(current, turn, animate) {
    const { example, machine } = current;
    let done = machineDone(machine);
    showExecution(example, machine, !done);
    if (animate) await nextFrame();
    else await wait(0);
    if (playback !== turn) return false;
    while (!done) {
      const speedOption = speedOptions[speedIndex];
      if (animate) await wait(speedOption.delay);
      if (playback !== turn) return false;
      done = advance(machine, animate ? speedOption.budget : 24_000);
      showExecution(example, machine, !done);
      setExecutionWarning(machine.warning);
      if (animate) {
        await nextFrame();
        if (playback !== turn) return false;
      } else if (!done) {
        await wait(0);
      }
    }
    return playback === turn;
  }

  function caseDelay(index, total) {
    const interval = total <= 16 || index < 3 || index === total - 1 ? 255 : 85;
    return Math.round(interval * speedOptions[speedIndex].delay / speedOptions[0].delay);
  }

  async function judge(current) {
    const { stage, example: firstExample, program, machine: preview, replay, text } = current;
    const turn = { waitingSound: Boolean(stage), caseOnly: false };
    setPlayback(turn);
    let firstWarning = "";
    const used = new Set();
    const tests = stage && replay === null ? stage.tests : [firstExample];
    if (stage && replay === null) paintCaseGauge(0, tests.length);
    for (const [index, example] of tests.entries()) {
      const machine = index === 0 ? preview : createMachine(program, example, save.warnings, Boolean(stage?.grant));
      const active = { ...current, example, machine, replay: replay ?? index, judged: false };
      job = active;
      updateExecutionButtons();
      if (stage) {
        showCaseVerdict("実行中");
        if (replay === null) paintCaseGauge(index, tests.length);
      }
      if (!await executeVisibly(active, turn, true)) return;
      firstWarning ||= machine.warning;
      if (!stage) {
        active.judged = true;
        setPlayback(null);
        showExecution(example, machine);
        setExecutionWarning(firstWarning);
        setStatus(machine.error || "実行完了", machine.error ? "error" : "");
        return;
      }
      if (!matches(machine, example)) {
        showCaseVerdict(machine.error ? "RE" : "WA");
        active.judged = true;
        setPlayback(null);
        showExecution(example, machine);
        setExecutionWarning(firstWarning);
        const detail = caseFailureDetail(machine, example);
        if (replay === null) failedCase = index;
        failedDetail = detail;
        paintCaseControls();
        setStatus("× · " + detail, "error");
        return;
      }
      showCaseVerdict("AC");
      active.judged = true;
      if (replay !== null) {
        setPlayback(null);
        showExecution(example, machine);
        setExecutionWarning(firstWarning);
        setStatus();
        return;
      }
      if (machine.used) for (const cell of machine.used) used.add(cell - (example.origin ?? 0));
      showExecution(example, machine);
      paintCaseGauge(index + 1, tests.length);
      await wait(caseDelay(index, tests.length));
      await nextFrame();
      await wait(0);
      if (playback !== turn) return;
    }
    setPlayback(null);
    setExecutionWarning(firstWarning);
    finish(stage, program, text, used);
  }

  async function run() {
    if (playback) {
      if (playback.caseOnly) return;
      setPlayback(null);
      activeCharacter = -1;
      paintEditor();
      setStatus("停止");
      return;
    }
    if (inSandbox) return runCurrentCase();
    armSound();
    const current = begin(true);
    if (!current) return;
    await judge(current);
  }

  async function runCurrentCase() {
    if (playback) return;
    armSound();
    const current = job || begin();
    if (!current || current.judged) return;
    pausedCase = false;
    const turn = { waitingSound: inSandbox, caseOnly: true };
    setPlayback(turn);
    if (current.stage) showCaseVerdict("実行中");
    if (!await executeVisibly(current, turn, true)) return;
    setPlayback(null);
    setExecutionWarning(current.machine.warning);
    showLocalCaseResult(current);
  }

  function pauseCurrentCase() {
    if (!playback?.caseOnly || !job || machineDone(job.machine)) return;
    pausedCase = true;
    setPlayback(null);
    setStatus("一時停止中 · ケースだけ実行で続きから再開");
  }

  function step() {
    if (playback) return;
    const current = job || begin();
    if (!current || current.judged) return;
    armSound();
    if (current.stage) showCaseVerdict("実行中");
    const { example, machine } = current;
    const done = advance(machine, 1);
    showExecution(example, machine, !done);
    setExecutionWarning(machine.warning);
    if (done) showLocalCaseResult(current);
  }

  function paintSpeed() {
    const { label, multiplier } = speedOptions[speedIndex];
    speed.textContent = label;
    speed.setAttribute("aria-label", "実行速度 " + label + "、" + multiplier + "倍。押すと切り替え");
  }

  for (const op of "+-<>[],.") {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = op;
    button.dataset.piece = pieceKinds[op];
    button.addEventListener("pointerdown", prepareToolbarInput);
    button.addEventListener("click", event => {
      releaseEditorForTouch(event);
      playKeyboardSound();
      insert(op);
    });
    byId("commands").append(button);
  }

  const backspaceButton = document.createElement("button");
  backspaceButton.type = "button";
  backspaceButton.textContent = "⌫";
  backspaceButton.dataset.action = "backspace";
  backspaceButton.setAttribute("aria-label", "Backspace");
  backspaceButton.title = "Backspace · カーソル前を削除";
  backspaceButton.addEventListener("pointerdown", prepareToolbarInput);
  backspaceButton.addEventListener("click", event => {
    releaseEditorForTouch(event);
    playKeyboardSound();
    deleteBackward();
  });
  byId("commands").append(backspaceButton);

  for (const [symbol, direction, label] of [["←", -1, "カーソルを左へ"], ["→", 1, "カーソルを右へ"]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = symbol;
    button.dataset.action = direction < 0 ? "cursor-left" : "cursor-right";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.addEventListener("pointerdown", prepareToolbarInput);
    button.addEventListener("click", event => {
      releaseEditorForTouch(event);
      playKeyboardSound();
      moveEditorCursor(direction);
    });
    byId("commands").append(button);
  }

  for (const digit of "0123456789") {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = digit;
    button.setAttribute("aria-label", digit + " を挿入");
    button.addEventListener("pointerdown", prepareToolbarInput);
    button.addEventListener("click", event => {
      releaseEditorForTouch(event);
      playKeyboardSound();
      insert(digit);
    });
    byId("digits").append(button);
  }

  for (let index = 0; index < 14; index++) {
    const spark = document.createElement("span");
    spark.className = "clear-spark";
    spark.style.setProperty("--angle", (index * 360 / 14) + "deg");
    spark.style.setProperty("--reach", (45 + index * 29 % 71) + "px");
    clearBurst.append(spark);
  }

  libraryArea.addEventListener("pointerleave", () => {
    if (!libraryArea.contains(document.activeElement)) restoreContract();
  });
  libraryArea.addEventListener("focusout", event => {
    if (!libraryArea.contains(event.relatedTarget) && !libraryArea.matches(":hover")) restoreContract();
  });
  document.addEventListener("pointerdown", armSound, { capture: true, passive: true });
  document.addEventListener("keydown", armSound, true);
  soundToggle.checked = save.sound !== false;
  soundToggle.addEventListener("change", () => {
    save.sound = soundToggle.checked;
    syncBackgroundSound();
    syncWaitingSound();
    store();
  });

  const warnToggle = byId("warn-toggle");
  warnToggle.checked = save.warnings;
  warnToggle.addEventListener("change", () => {
    save.warnings = warnToggle.checked;
    if (!save.warnings) setExecutionWarning("");
    store();
  });
  instantToggle.checked = Boolean(save.instant);
  instantToggle.addEventListener("change", () => {
    save.instant = instantToggle.checked;
    store();
  });
  byId("reset-progress").addEventListener("click", () => {
    if (!window.confirm("クリア記録・解放状況・最短記録をリセットします。作成途中のコードと設定は残ります。よろしいですか？")) return;
    for (const progress of Object.values(save.normal)) {
      if (!progress || typeof progress !== "object") continue;
      progress.solutions = [];
      delete progress.bestLength;
    }
    save.entries = {};
    save.completionShown = false;
    save.stage = stages[0].id;
    save.view = "stage";
    legacyIntroCleared = false;
    resumeCopy = false;
    stageIndex = 0;
    inSandbox = false;
    preferences.close();
    openStage(0);
    setStatus(storageFailed ? "進捗をリセットしましたが、保存できませんでした" : "ゲームの進捗をリセットしました",
      storageFailed ? "error" : "");
  });
  byId("debug-clear-all").addEventListener("click", () => {
    if (!window.confirm("デバッグ用に全ステージをクリア済みにしますか？")) return;
    for (const stage of stages) {
      const entry = record(stage.id);
      entry.solutions = entry.solutions.length ? entry.solutions : ["+"];
      if (Number.isFinite(stage.target)) {
        entry.bestLength = Math.min(entry.bestLength ?? stage.target, stage.target);
      }
      if (stage.grant) {
        const definition = builtins[stage.grant];
        const frame = stage.frame ?? 1;
        save.entries[stage.grant] ??= {
          code: definition.code,
          calls: [],
          footprint: [[-(stage.frameLeft ?? 0), frame - 1]],
          work: []
        };
      }
    }
    save.completionShown = true;
    store();
    paintNavigation();
    paintLibrary();
    setStatus("全ステージをクリア済みにしました");
  });
  paintSpeed();
  speed.addEventListener("click", () => {
    speedIndex = (speedIndex + 1) % speedOptions.length;
    save.speed = speedOptions[speedIndex].key;
    paintSpeed();
    store();
  });
  previousStage.addEventListener("click", () => changeStage(stageIndex - 1));
  nextStage.addEventListener("click", () => changeStage(stageIndex + 1));
  showStages.addEventListener("click", () => {
    playStageTransitionSound();
    showStageList(true);
  });
  sandboxButton.addEventListener("click", () => {
    playStageTransitionSound();
    openStage(inSandbox ? stageIndex : null);
    stageTitle.focus({ preventScroll: true });
  });
  tape.addEventListener("click", event => {
    if (!inSandbox || playback) return;
    const cell = event.target.closest("button.cell");
    if (cell) editTapeCell(cell);
  });
  sandboxInput.addEventListener("input", () => {
    sandbox.input = sandboxInput.value;
    edited();
  });
  byId("leave-stage-list").addEventListener("click", () => showStageList(false));
  stageListScreen.addEventListener("keydown", event => {
    if (event.key === "Escape") showStageList(false);
  });
  function applyEditorZoom(value) {
    const percent = Math.min(maxEditorZoom, Math.max(minEditorZoom, value));
    save.editorZoom = percent;
    editor.style.setProperty("--editor-zoom", percent / 100);
    zoomValue.value = percent + "%";
    zoomOut.disabled = percent === minEditorZoom;
    zoomIn.disabled = percent === maxEditorZoom;
    paintEditorSelection();
  }

  function reflectEditorHeight() {
    const height = Math.round(editor.getBoundingClientRect().height);
    if (height < minEditorHeight) return;
    editorResize.setAttribute("aria-valuenow", height);
    editorResize.setAttribute("aria-valuetext", height + " ピクセル");
  }

  function resizeEditor(height) {
    const size = Math.min(maxEditorHeight, Math.max(minEditorHeight, Math.round(height)));
    editor.style.setProperty("--editor-height", size + "px");
    reflectEditorHeight();
    paintEditorSelection();
    return size;
  }

  applyEditorZoom(Number.isFinite(save.editorZoom) ? save.editorZoom : 100);
  if (Number.isFinite(save.editorHeight)) resizeEditor(save.editorHeight);
  else reflectEditorHeight();

  zoomOut.addEventListener("click", () => {
    applyEditorZoom(save.editorZoom - 10);
    store();
  });
  zoomIn.addEventListener("click", () => {
    applyEditorZoom(save.editorZoom + 10);
    store();
  });
  editorResize.addEventListener("pointerdown", event => {
    if (event.button !== 0 || editorDrag) return;
    editorDrag = { id: event.pointerId, y: event.clientY, initial: editor.getBoundingClientRect().height };
    editorResize.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  editorResize.addEventListener("pointermove", event => {
    if (editorDrag?.id !== event.pointerId) return;
    editorDrag.size = resizeEditor(editorDrag.initial + event.clientY - editorDrag.y);
  });
  editorResize.addEventListener("lostpointercapture", event => {
    if (editorDrag?.id !== event.pointerId) return;
    if (editorDrag.size !== undefined) {
      save.editorHeight = editorDrag.size;
      store();
    }
    editorDrag = null;
  });
  editorResize.addEventListener("keydown", event => {
    const height = editor.getBoundingClientRect().height;
    const sizes = { ArrowUp: height + 24, ArrowDown: height - 24, Home: minEditorHeight, End: maxEditorHeight };
    if (!Object.hasOwn(sizes, event.key)) return;
    event.preventDefault();
    save.editorHeight = resizeEditor(sizes[event.key]);
    store();
  });
  window.addEventListener("resize", reflectEditorHeight);
  settingsButton.addEventListener("click", () => preferences.showModal());
  byId("preferences-close").addEventListener("click", () => preferences.close());
  byId("unlock-close").addEventListener("click", () => unlockDialog.close());
  clearNextButton.addEventListener("click", () => {
    if (clearNextButton.dataset.destination === "list") {
      clearDialog.close();
      playStageTransitionSound();
      showStageList(true);
      return;
    }
    const nextIndex = stageIndex + 1;
    if (!stages[nextIndex] || !unlocked(nextIndex)) return;
    clearDialog.close();
    changeStage(nextIndex);
  });
  clearCloseButton.addEventListener("click", () => clearDialog.close());
  async function copyBrainfuck() {
    playStageTransitionSound();
    try {
      const expanded = exportBrainfuck(compile(source.value, library(), false));
      try {
        await navigator.clipboard.writeText(expanded);
      } catch {
        const field = document.createElement("textarea");
        field.value = expanded;
        field.readOnly = true;
        field.style.cssText = "position:fixed;left:0;top:0;opacity:0;pointer-events:none;";
        document.body.append(field);
        field.select();
        let copied;
        try { copied = document.execCommand("copy"); }
        finally { field.remove(); }
        if (!copied) throw new Error("クリップボードにコピーできませんでした");
        copyButton.focus({ preventScroll: true });
      }
      clearTimeout(copyFeedback);
      copyButton.textContent = "✓ コピー";
      copyFeedback = setTimeout(() => { copyButton.textContent = copyLabel; }, 1300);
    } catch (error) {
      setStatus(error.message, "error");
    }
  }

  copyButton.addEventListener("click", copyBrainfuck);
  history.addEventListener("click", () => {
    playStageTransitionSound();
    const latest = record().solutions.at(-1);
    if (latest === undefined) return;
    source.value = latest;
    clampEditorSelection();
    edited();
    clearTimeout(historyFeedback);
    history.textContent = "✓ 読み込み";
    historyFeedback = setTimeout(() => { history.textContent = historyLabel; }, 1300);
  });
  source.addEventListener("input", () => {
    rememberEditorSelection();
    edited();
    paintEditorSelection(true);
  });
  source.addEventListener("focus", () => {
    const { start, end, direction } = editorSelectionState;
    setEditorSelection(start, end, direction);
    paintEditorSelection(true);
  });
  source.addEventListener("blur", () => {
    rememberEditorSelection();
    paintEditorSelection();
  });
  source.addEventListener("select", () => {
    if (document.activeElement !== source) return;
    rememberEditorSelection();
    paintEditorSelection();
  });
  source.addEventListener("keyup", () => {
    rememberEditorSelection();
    paintEditorSelection(true);
  });
  document.addEventListener("selectionchange", () => {
    if (document.activeElement !== source) return;
    rememberEditorSelection();
    if (pinnedCallRange
      && (editorSelectionState.start !== pinnedCallRange.caret || editorSelectionState.end !== pinnedCallRange.caret)) {
      pinnedCallRange = null;
    }
    paintEditorSelection();
  });
  source.addEventListener("pointerdown", event => {
    if (event.button !== 0 || event.pointerType === "touch") return;
    event.preventDefault();
    const cursor = editorOffset(event.clientX, event.clientY);
    mouseAnchor = event.shiftKey
      ? (editorSelectionState.direction === "backward" ? editorSelectionState.end : editorSelectionState.start)
      : cursor;
    source.focus({ preventScroll: true });
    source.setPointerCapture(event.pointerId);
    selectEditorText(mouseAnchor, cursor);
  });
  source.addEventListener("pointermove", event => {
    if (mouseAnchor !== undefined && source.hasPointerCapture(event.pointerId)) {
      selectEditorText(mouseAnchor, editorOffset(event.clientX, event.clientY));
    }
  });
  source.addEventListener("lostpointercapture", () => { mouseAnchor = undefined; });
  source.addEventListener("click", event => {
    if (!isTouchInput(event)) return;
    const cursor = editorOffset(event.clientX, event.clientY);
    selectEditorText(cursor, cursor);
  });
  tapeBlock.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0 || !event.target.closest(".cells")) return;
    suppressTapeClick = false;
    if (playback || event.target.closest("input")) return;
    tapeDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  });
  tapeBlock.addEventListener("pointermove", event => {
    if (tapeDrag?.id !== event.pointerId || !(event.buttons & 1) || playback) return;
    const delta = tapeDrag.x - event.clientX;
    if (!tapeDrag.moved) {
      if (Math.abs(delta) < 5 || Math.abs(delta) < Math.abs(event.clientY - tapeDrag.y)) return;
      tapeDrag.moved = true;
      suppressTapeClick = true;
      tapeBlock.setPointerCapture(event.pointerId);
      tapeBlock.classList.add("dragging");
    }
    tapeDrag.x = event.clientX;
    panTape(delta);
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    tapeBlock.addEventListener(type, event => {
      if (tapeDrag?.id !== event.pointerId) return;
      tapeDrag = null;
      tapeBlock.classList.remove("dragging");
    });
  }
  tapeBlock.addEventListener("click", event => {
    if (!suppressTapeClick || !event.detail) return;
    suppressTapeClick = false;
    event.stopPropagation();
  }, true);
  tape.addEventListener("keydown", event => {
    if (event.target !== tape || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    panTape(event.key === "ArrowLeft" ? -61 : 61);
  });
  tape.addEventListener("scroll", event => { byId("goal").scrollLeft = event.target.scrollLeft; });
  replayButton.addEventListener("click", toggleCaseReplay);
  runButton.addEventListener("click", run);
  caseRunButton.addEventListener("click", runCurrentCase);
  pauseCaseButton.addEventListener("click", pauseCurrentCase);
  resetCaseButton.addEventListener("click", resetCurrentCase);
  stepButton.addEventListener("click", step);
  source.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      run();
    }
  });
  upgradeLibraryEntries();
  restoreBestLengths();
  openStage(inSandbox ? null : stageIndex);
})();
