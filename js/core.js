"use strict";

window.Tape8Core = (() => {
  const TAPE_PAGE_SIZE = 32;
  const CODE_LIMIT = 100_000;
  const REPEAT_LIMIT = 255;
  const STEP_LIMIT = 2_000_000;
  const SUPERSCRIPTS = "⁰¹²³⁴⁵⁶⁷⁸⁹";

  function compile(source, library = {}, requireBalanced = true) {
    const code = [];
    const positions = [];
    const calls = new Map();
    const bindings = new Map();
    const tokens = /([+<>-])([0-9⁰¹²³⁴⁵⁶⁷⁸⁹]*)|[\[\],.]|([A-Za-z][A-Za-z0-9_]*!?)(?:\(([^)\n]*)\))?|\s+|./gs;
    for (const token of source.matchAll(tokens)) {
      const [word, command, digits, name, args] = token;
      if (/^\s/.test(word)) continue;
      let fragment;
      if (command) {
        const count = digits ? Number(digits.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, digit => SUPERSCRIPTS.indexOf(digit))) : 1;
        if (count > REPEAT_LIMIT) throw new Error("反復回数は255以下にしてください");
        fragment = command.repeat(count);
      } else if ("[],.".includes(word)) {
        fragment = word;
      } else if (name) {
        const key = name.toUpperCase();
        const entry = Object.hasOwn(library, key) && library[key];
        if (!entry) throw new Error("未解禁の関数 · " + name);

        let slots = null;
        if (args !== undefined) {
          const fields = args.split(",").map(field => field.trim());
          if (fields.length !== entry.slots.length || !fields.every(field => /^\d+$/.test(field))) {
            throw new Error(name + " · セル番号を " + entry.slots.length + " 個入力");
          }
          slots = fields.map(Number);
          if (!slots.every(Number.isSafeInteger)) throw new Error(name + " · セル番号が大きすぎます");
          if (new Set(slots).size !== slots.length) throw new Error(name + " · セル番号を重複させない");
        }

        const wrap = slots !== null || Boolean(entry.bindings?.length);
        const start = code.length + Number(wrap);
        if (entry.code.length) {
          calls.set(start, [{ name, zero: entry.zero, work: entry.work ?? [] }]);
          for (const [offset, nested] of entry.calls || []) {
            const index = start + offset;
            calls.set(index, [...(calls.get(index) || []), ...nested]);
          }
        }
        for (const [offset, binding] of entry.bindings || []) bindings.set(start + offset, binding);
        if (wrap) bindings.set(code.length, { name, width: entry.slots.length, slots });
        fragment = wrap ? "{" + entry.code + "}" : entry.code;
      } else {
        throw new Error("使えない文字 · " + word);
      }
      if (code.length + fragment.length > CODE_LIMIT) throw new Error("コードが長すぎます");
      for (const op of fragment) {
        code.push(op);
        positions.push(token.index);
      }
    }

    const jumps = new Int32Array(code.length);
    const stack = [];
    code.forEach((op, index) => {
      if (op === "[") stack.push(index);
      if (op === "]") {
        const open = stack.pop();
        if (open === undefined) {
          if (requireBalanced) throw new Error("対応する [ がありません");
          return;
        }
        jumps[open] = index;
        jumps[index] = open;
      }
    });
    if (requireBalanced && stack.length) throw new Error("対応する ] がありません");
    return { code: code.join(""), positions, jumps, calls, bindings };
  }

  function exportBrainfuck(program) {
    if (!program.bindings.size) return program.code;
    const result = [];
    const frames = [];
    const loops = [];
    let logical = 0;
    let physical = 0;
    let size = 0;

    function emit(op, count = 1) {
      size += count;
      if (size > 2_000_000) throw new Error("コピー用の展開結果が長すぎます");
      result.push(op.repeat(count));
    }
    function unresolved() {
      throw new Error("この旧形式の引数つき呼び出しは純粋な BF へ展開できません");
    }
    function move(next) {
      if (!Number.isSafeInteger(next) || next < 0 || physical === null) unresolved();
      const delta = next - physical;
      if (delta) emit(delta > 0 ? ">" : "<", Math.abs(delta));
      physical = next;
    }
    function resolve(index) {
      for (let i = frames.length - 1; i >= 0; i--) {
        const { slots, bias } = frames[i];
        if (index < 0) unresolved();
        index = slots?.[index] ?? (bias + index);
      }
      return index;
    }

    for (let ip = 0; ip < program.code.length; ip++) {
      const op = program.code[ip];
      if (op === "{") {
        if (logical === null || physical === null) unresolved();
        const { slots } = program.bindings.get(ip);
        frames.push({ slots, bias: slots ? Math.max(...slots) + 1 - slots.length : logical, logical, physical });
        logical = 0;
        move(resolve(0));
      } else if (op === "}") {
        const frame = frames.pop();
        move(frame.physical);
        logical = frame.logical;
      } else if (op === ">" || op === "<") {
        const delta = op === ">" ? 1 : -1;
        if (frames.length) {
          logical += delta;
          move(resolve(logical));
        } else {
          emit(op);
          if (logical !== null) logical += delta;
          if (physical !== null) physical += delta;
        }
      } else {
        if (op === "[") loops.push({ logical, physical, depth: frames.length });
        if (op === "]") {
          const start = loops.pop();
          if (!start || start.logical !== logical || start.physical !== physical || start.depth !== frames.length) {
            if (frames.length) unresolved();
            logical = physical = null;
          }
        }
        emit(op);
      }
    }
    return result.join("");
  }

  function readCell(machine, index) {
    return machine.tape.get(index) ?? 0;
  }

  function writeCell(machine, index, value) {
    const byte = value & 255;
    if (byte) machine.tape.set(index, byte);
    else machine.tape.delete(index);
  }

  function createMachine(program, example, warnings = true, trackCells = false) {
    const tape = new Map();
    example.start.forEach((value, index) => { if (value) tape.set(index, value); });
    return {
      program, tape, warnings, input: example.input || [], output: [], used: trackCells ? new Set() : null,
      warning: "", error: "", pointer: 0, logicalPointer: 0, addresses: null, frames: [],
      rightmost: 0, ip: 0, steps: 0, read: 0
    };
  }

  function address(machine, index) {
    for (let frame = machine.addresses; frame; frame = frame.parent) {
      if (index < 0) return undefined;
      index = frame.slots?.[index] ?? (frame.bias + index);
    }
    return Number.isSafeInteger(index) && index >= 0 ? index : undefined;
  }

  function movePointer(machine, index) {
    machine.logicalPointer = index;
    machine.pointer = address(machine, index);
    if (machine.pointer === undefined) {
      machine.error = "テープの範囲外に移動しました";
      return;
    }
    machine.rightmost = Math.max(machine.rightmost, machine.pointer);
  }

  function enterFunction(machine, binding) {
    const { slots } = binding;
    machine.frames.push({ addresses: machine.addresses, position: machine.logicalPointer });
    machine.addresses = {
      parent: machine.addresses, slots,
      bias: slots ? Math.max(...slots) + 1 - slots.length : machine.logicalPointer
    };
    movePointer(machine, 0);
  }

  function dirtyCell(machine, { zero, work = [] }) {
    for (const offset of zero) {
      const cell = address(machine, machine.logicalPointer + offset);
      if (readCell(machine, cell)) return cell;
    }
    if (!work.length) return undefined;
    if (!machine.addresses) {
      for (const cell of machine.tape.keys()) {
        const offset = cell - machine.logicalPointer;
        if (work.some(([first, last]) => offset >= first && offset <= last)) return cell;
      }
    } else {
      for (const [first, last] of work) {
        for (let offset = first; offset <= last; offset++) {
          const cell = address(machine, machine.logicalPointer + offset);
          if (readCell(machine, cell)) return cell;
        }
      }
    }
    return undefined;
  }

  function advance(machine, budget, stopAt = -1) {
    const { program } = machine;
    while (!machine.error && machine.ip < program.code.length && machine.ip !== stopAt) {
      const op = program.code[machine.ip];
      if (op === "}") {
        const { addresses, position } = machine.frames.pop();
        machine.addresses = addresses;
        movePointer(machine, position);
        machine.ip++;
        continue;
      }
      if (budget <= 0) break;
      if (machine.warnings && !machine.warning) {
        for (const contract of program.calls.get(machine.ip) || []) {
          const cell = dirtyCell(machine, contract);
          if (cell !== undefined) {
            machine.warning = contract.name.toLowerCase() + " · セル " + cell + " はゼロ保証外";
            break;
          }
        }
      }
      if (op === "{") {
        enterFunction(machine, program.bindings.get(machine.ip));
        machine.ip++;
        continue;
      }
      budget--;
      if (machine.steps++ >= STEP_LIMIT) {
        machine.error = "実行上限に達しました";
        break;
      }
      const pointer = machine.pointer;
      if (op !== ">" && op !== "<") machine.used?.add(pointer);
      switch (op) {
        case "+": writeCell(machine, pointer, readCell(machine, pointer) + 1); break;
        case "-": writeCell(machine, pointer, readCell(machine, pointer) - 1); break;
        case ">": movePointer(machine, machine.logicalPointer + 1); break;
        case "<": movePointer(machine, machine.logicalPointer - 1); break;
        case ",": writeCell(machine, pointer, machine.input[machine.read++] ?? 0); break;
        case ".": machine.output.push(readCell(machine, pointer)); break;
        case "[": if (!readCell(machine, pointer)) machine.ip = program.jumps[machine.ip]; break;
        case "]": if (readCell(machine, pointer)) machine.ip = program.jumps[machine.ip]; break;
      }
      if (!machine.error) machine.ip++;
    }
    return Boolean(machine.error) || machine.ip >= program.code.length;
  }

  function matches(machine, example) {
    if (machine.error || machine.pointer !== 0 || machine.output.length !== (example.output || []).length
        || !machine.output.every((byte, index) => byte === example.output[index])) return false;
    if (example.goal === null) return true;
    if (!example.goal.every((byte, index) => readCell(machine, index) === byte)) return false;
    for (const index of machine.tape.keys()) {
      if (index >= example.goal.length) return false;
    }
    return true;
  }

  return { TAPE_PAGE_SIZE, compile, createMachine, advance, matches, readCell, writeCell, exportBrainfuck };
})();
