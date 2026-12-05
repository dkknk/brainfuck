"use strict";

window.Tape8Stages = (async () => {
  const response = await fetch("stages.json?v=13");
  if (!response.ok) throw new Error(`ステージ定義を読み込めません (${response.status})`);
  const definition = await response.json();

  const generateTests = spec => window.Tape8TestCases.generate(spec, definition);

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
