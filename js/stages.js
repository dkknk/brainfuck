"use strict";

window.Tape8Stages = (async () => {
  const response = await fetch("stages.json");
  if (!response.ok) throw new Error(`ステージ定義を読み込めません (${response.status})`);
  const definition = await response.json();

  const unary = [7, ...Array.from({ length: 256 }, (_, value) => value).filter(value => value !== 7)];
  const values = [0, 1, 2, 3, 5, 8, 16, 27, 42, 63, 81, 127, 128, 255];
  const pairs = [[3, 4], ...values.flatMap(a => values.map(b => [a, b]))];
  const triples = [[2, 3, 4], [0, 3, 4], [3, 0, 4], [3, 4, 0], [1, 1, 1], [5, 4, 3],
    [9, 8, 7], [8, 8, 8], [16, 17, 6], [255, 2, 3], [2, 255, 3], [2, 3, 255]];
  const example = (start, goal) => ({ start, goal });

  const generateTests = spec => {
    if (spec.kind === "example") return [example(spec.start, spec.goal)];
    if (spec.kind === "examples") {
      if (!Array.isArray(spec.cases) || spec.cases.length === 0) {
        throw new Error("複数例のテストには1件以上の cases が必要です");
      }
      return spec.cases.map(({ start, goal }) => example(start, goal));
    }
    if (spec.kind === "io-examples") {
      if (!Array.isArray(spec.cases) || spec.cases.length === 0
          || spec.cases.some(test => !Array.isArray(test.input) || !Array.isArray(test.output))) {
        throw new Error("入出力例のテストには input と output の配列が必要です");
      }
      return spec.cases.map(({ input, output }) => ({
        start: [0],
        input,
        goal: null,
        output
      }));
    }
    if (spec.kind === "io") {
      return spec.inputs.map(input => ({
        start: [0],
        input: [input],
        goal: null,
        output: [(input + 1) % 256]
      }));
    }
    if (spec.kind === "unary") {
      if (spec.operation === "zero") return unary.map(x => example([x], [0]));
      if (spec.operation === "move") return unary.map(x => example([x, 0], [0, x]));
      if (spec.operation === "copy") return unary.map(x => example([x, 0, 0], [x, x, 0]));
      if (spec.operation === "div2") return unary.map(x => example([x, 0, 0], [x % 2, Math.floor(x / 2), 0]));
    }
    if (spec.kind === "pairs") {
      if (spec.operation === "add") return pairs.map(([a, b]) => example([a, b], [(a + b) % 256, 0]));
      if (spec.operation === "mul") {
        return pairs.map(([a, b]) => example([a, b, 0, 0], [a * b % 256, 0, 0, 0]));
      }
    }
    if (spec.kind === "triples") {
      return triples.map(([a, b, c]) => example([a, b, c], [a * b * c % 256, 0, 0]));
    }
    throw new Error(`未対応のテスト定義: ${JSON.stringify(spec)}`);
  };

  const stages = definition.stages.map(stage => ({
    ...stage,
    target: stage.target ?? "—",
    tests: generateTests(stage.tests)
  }));
  const builtins = definition.builtins;
  const functionCategories = definition.functionCategories;
  if (!functionCategories || typeof functionCategories !== "object" || Array.isArray(functionCategories)) {
    throw new Error("関数分類の定義がありません");
  }
  for (const [categoryId, category] of Object.entries(functionCategories)) {
    if (typeof category.label !== "string" || !/^#[0-9a-f]{6}$/i.test(category.color)) {
      throw new Error(`関数分類 ${categoryId} には表示名と6桁の16進色が必要です`);
    }
  }
  for (const [name, builtin] of Object.entries(builtins)) {
    if (!Object.hasOwn(functionCategories, builtin.category)) {
      throw new Error(`関数 ${name} の分類が定義されていません: ${builtin.category}`);
    }
    builtin.code = window.Tape8Core.compile(builtin.code).code;
  }

  return { stages, builtins, functionCategories };
})();
