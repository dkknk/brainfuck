"use strict";

window.Tape8TestCases = (() => {
  const unary = [7, ...Array.from({ length: 256 }, (_, value) => value).filter(value => value !== 7)];
  const values = [0, 1, 2, 3, 5, 8, 16, 27, 42, 63, 81, 127, 128, 255];
  const pairs = [[3, 4], ...values.flatMap(a => values.map(b => [a, b]))];
  const triples = [[2, 3, 4], [0, 3, 4], [3, 0, 4], [3, 4, 0], [1, 1, 1], [5, 4, 3],
    [9, 8, 7], [8, 8, 8], [16, 17, 6], [255, 2, 3], [2, 255, 3], [2, 3, 255]];

  function example(start, goal) {
    const sides = value => Array.isArray(value) ? { left: [], right: value } : value;
    const initial = sides(start);
    const target = sides(goal);
    const origin = Math.max(initial.left.length, target.left.length);
    const width = Math.max(initial.right.length, target.right.length, 1);
    const tape = ({ left, right }) => [
      ...Array(origin - left.length).fill(0), ...left.slice().reverse(),
      ...right, ...Array(width - right.length).fill(0)
    ];
    return { start: tape(initial), goal: tape(target), origin };
  }

  function evaluate(source, variables) {
    if (typeof source === "number" && Number.isSafeInteger(source)) return source;
    if (typeof source !== "string" || !source.trim()) throw new Error("セルの計算式が正しくありません");
    const compact = source.replace(/\s/g, "");
    const tokens = compact.match(/[A-Za-z_][A-Za-z0-9_]*|\d+|[()+*/%-]/g) ?? [];
    if (tokens.join("") !== compact) throw new Error("使えない計算式: " + source);
    let index = 0;
    function atom() {
      const token = tokens[index++];
      if (token === "+") return atom();
      if (token === "-") return -atom();
      if (token === "(") {
        const result = sum();
        if (tokens[index++] !== ")") throw new Error("計算式の括弧が対応していません: " + source);
        return result;
      }
      if (/^\d+$/.test(token ?? "")) return Number(token);
      if (Object.hasOwn(variables, token)) return variables[token];
      throw new Error("計算式の変数が未定義です: " + token);
    }
    function product() {
      let result = atom();
      while (["*", "/", "%"].includes(tokens[index])) {
        const op = tokens[index++];
        const other = atom();
        if (other === 0 && op !== "*") throw new Error("計算式で0除算しました: " + source);
        result = op === "*" ? result * other : op === "/" ? Math.trunc(result / other) : result % other;
      }
      return result;
    }
    function sum() {
      let result = product();
      while (["+", "-"].includes(tokens[index])) {
        const op = tokens[index++];
        const other = product();
        result = op === "+" ? result + other : result - other;
      }
      return result;
    }
    const result = sum();
    if (index !== tokens.length || !Number.isSafeInteger(result)) throw new Error("計算式が正しくありません: " + source);
    return result;
  }

  const byte = value => ((value % 256) + 256) % 256;
  function materialize(template, variables) {
    if (Array.isArray(template)) return template.map(value => byte(evaluate(value, variables)));
    if (template && typeof template === "object" && Array.isArray(template.left) && Array.isArray(template.right)) {
      return { left: materialize(template.left, variables), right: materialize(template.right, variables) };
    }
    throw new Error("セル定義は配列または left/right の組にしてください");
  }

  function generated(spec, definitions) {
    const kinds = definitions.testKinds ?? {};
    const operations = definitions.testOperations ?? {};
    const operation = typeof spec.operation === "string" && Object.hasOwn(operations, spec.operation)
      ? operations[spec.operation] : undefined;
    if (operation && operation.kind !== spec.kind) throw new Error("operation と kind が一致しません: " + spec.operation);
    const kind = Object.hasOwn(kinds, spec.kind) ? kinds[spec.kind] : undefined;
    if (kind && spec.operation && !operation) throw new Error("operation が未定義です: " + spec.operation);
    const variables = kind?.variables ?? (spec.kind === "unary" ? ["x"] :
      spec.kind === "pairs" ? ["a", "b"] : spec.kind === "triples" ? ["a", "b", "c"] : null);
    const samples = kind?.samples ?? (spec.kind === "unary" ? unary.map(x => [x]) :
      spec.kind === "pairs" ? pairs : spec.kind === "triples" ? triples : null);
    const template = operation ?? kind;
    if (!variables || !samples || !template?.start || (!template.goal && !template.output)) return null;
    return samples.map(sample => {
      const scope = Object.fromEntries(variables.map((name, index) => [name, sample[index]]));
      const start = materialize(template.start, scope);
      if (template.output) {
        const startSides = Array.isArray(start) ? { left: [], right: start } : start;
        return { start: [...startSides.left.slice().reverse(), ...startSides.right], origin: startSides.left.length,
          input: template.input ? materialize(template.input, scope) : [],
          goal: null, output: materialize(template.output, scope) };
      }
      return example(start, materialize(template.goal, scope));
    });
  }

  function generate(spec, definitions = {}) {
    if (definitions.disabledTestKinds?.includes(spec.kind)) {
      throw new Error("削除済みのテスト種別: " + spec.kind);
    }
    if (spec.operation && definitions.disabledTestOperations?.includes(spec.operation)) {
      throw new Error("削除済みの operation: " + spec.operation);
    }
    if (spec.kind === "example") return [example(spec.start, spec.goal)];
    if (spec.kind === "examples") {
      if (!Array.isArray(spec.cases) || !spec.cases.length) throw new Error("複数例には1件以上の cases が必要です");
      return spec.cases.map(({ start, goal }) => example(start, goal));
    }
    if (spec.kind === "io-examples") {
      if (!Array.isArray(spec.cases) || !spec.cases.length) throw new Error("入出力例には1件以上の cases が必要です");
      return spec.cases.map(({ input, output }) => ({ start: [0], origin: 0, input, goal: null, output }));
    }
    const custom = generated(spec, definitions);
    if (custom) return custom;
    if (spec.kind === "unary") {
      if (spec.operation === "zero") return unary.map(x => example([x], [0]));
      if (spec.operation === "move") return [
        example([4, 3], [0, 7]),
        example([255, 2], [0, 1]),
        ...unary.map(x => example([x, 0], [0, x]))
      ];
      if (spec.operation === "copy") return [
        example([4, 3, 7], [4, 4, 0]),
        example([0, 255, 9], [0, 0, 0]),
        ...unary.map(x => example([x, 0, 0], [x, x, 0]))
      ];
      if (spec.operation === "div2") return [
        example([7, 9, 8, 5], [1, 3, 0, 5]),
        example([0, 4, 5, 8], [0, 0, 0, 8]),
        ...unary.map(x => example([x, 0, 0], [x % 2, Math.floor(x / 2), 0]))
      ];
    }
    if (spec.kind === "pairs") {
      if (spec.operation === "mul") return [
        example([3, 4, 9, 7], [12, 0, 0, 0]),
        example([0, 5, 3, 9], [0, 0, 0, 0]),
        ...pairs.map(([a, b]) => example([a, b, 0, 0], [a * b % 256, 0, 0, 0]))
      ];
    }
    if (spec.kind === "triples" && !spec.operation) {
      return triples.map(([a, b, c]) => example([a, b, c], [a * b * c % 256, 0, 0]));
    }
    throw new Error(`未対応のテスト定義: ${JSON.stringify(spec)}`);
  }

  return { generate, evaluate };
})();
