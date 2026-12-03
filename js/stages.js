"use strict";

window.Tape8Stages = (() => {
  const unary = [7, ...Array.from({ length: 256 }, (_, value) => value).filter(value => value !== 7)];
  // Include zero, byte wraparound, and products reused as arguments.
  const values = [0, 1, 2, 3, 5, 8, 16, 27, 42, 63, 81, 127, 128, 255];
  const pairs = [[3, 4], ...values.flatMap(a => values.map(b => [a, b]))];
  const triples = [[2, 3, 4], [0, 3, 4], [3, 0, 4], [3, 4, 0], [1, 1, 1], [5, 4, 3],
    [9, 8, 7], [8, 8, 8], [16, 17, 6], [255, 2, 3], [2, 255, 3], [2, 3, 255]];
  const example = (start, goal) => ({ start, goal });

  // Targets are lengths of working solutions, measured after expansion.
  const stages = [
    { id: "intro-plus", label: "+", target: 1, commands: "+",
      rule: "セル0の値を1にする",
      hint: "「+」を実行すると、現在のセルの値が1増えます。ボタンかキーボードで入力したら、下の ▶ を押してプログラムを実行してください。",
      tests: [example([0], [1])] },
    { id: "intro-repeat", label: "反復", target: 255, commands: "+", skipAnimation: true,
      rule: "セル0の値を255にする",
      hint: "同じ命令は、後ろに回数を付けて短く書けます。「+6」と入力すると「+⁶」と表示され、「++++++」と同じように実行されます。",
      tests: [example([0], [255])] },
    { id: "intro-minus", label: "−", target: 1, commands: "-",
      rule: "セル0の値を255にする",
      hint: "「-」を実行すると、現在のセルの値が1減ります。セルの値は256で一周するので、0から1を引くと255になります。",
      tests: [example([0], [255])] },
    { id: "intro-io", label: ", .", target: 3, commands: "+,.",
      rule: "入力に1を足して出力する",
      hint: "「,」は入力から値を1つ読み、現在のセルに入れます。「.」は現在のセルの値を出力します。",
      tests: [65, 0, 9, 126, 254, 255].map(input => ({ start: [0], input: [input], goal: null, output: [(input + 1) % 256] })) },
    { id: "erase", target: 3, frame: 1, rule: "セル 0 の値を 0 にする", grant: "ZERO",
      hint: "「[ ]」で囲んだ命令は、現在のセルの値が0でない間、繰り返し実行されます。最初から0なら中の命令を飛ばします。",
      tests: unary.map(x => example([x], [0])) },
    { id: "move", target: 6, frame: 2, rule: "セル 0 の値をセル 1 に移す", grant: "MOVE",
      hint: "「>」はポインタを右へ、「<」は左へ1セル動かします。セル0の値をセル1に移したら、ポインタをセル0に戻します。",
      tests: unary.map(x => example([x, 0], [0, x])) },
    { id: "copy", target: 21, frame: 3, rule: "セル 0 の値をセル 1 に複製する", grant: "COPY",
      tests: unary.map(x => example([x, 0, 0], [x, x, 0])) },
    { id: "add", target: 8, frame: 2, rule: "和をセル 0 に残し、セル 1 を消す", grant: "ADD",
      tests: pairs.map(([a, b]) => example([a, b], [(a + b) % 256, 0])) },
    { id: "mul", target: 41, frame: 4, rule: "積をセル 0 に残し、セル 1〜3 を消す", grant: "MUL",
      tests: pairs.map(([a, b]) => example([a, b, 0, 0], [a * b % 256, 0, 0, 0])) },
    { id: "chief", target: 84, rule: "3 数の積をセル 0 に残し、他のセルを消す",
      tests: triples.map(([a, b, c]) => example([a, b, c], [a * b * c % 256, 0, 0])) }
  ];

  const builtins = {
    ZERO: { code: "[-]", slots: ["対象"], zero: [],
      effect: "現在のセルを 0 にする。", sideEffect: "なし" },
    MOVE: { code: "[->+<]", slots: ["移動元", "移動先"], zero: [1],
      effect: "現在のセルの値を右隣へ移す。", sideEffect: "移動元のセルが 0 になる。" },
    COPY: { code: "[->+>+<<]>>[-<<+>>]<<", slots: ["コピー元", "コピー先", "作業"], zero: [1, 2],
      effect: "現在のセルの値を右隣に複製する。",
      sideEffect: "右に 2 つ先のセルを作業用に使い、最後に 0 に戻す。" },
    ADD: { code: ">[-<+>]<", slots: ["結果", "足す値"], zero: [],
      effect: "右隣の値を現在のセルに足す。", sideEffect: "右隣のセルが 0 になる。",
      note: "和は 256 で割った余り。" },
    MUL: { code: "[->[- >+>+<<]>>[-<<+>>]<<<]>[-]>[-<<+>>]<<".replaceAll(" ", ""),
      slots: ["結果", "掛ける値", "作業 1", "作業 2"], zero: [2, 3],
      effect: "現在のセルに右隣との積を残す。",
      sideEffect: "右隣のセルが 0 になる。右に 2 つ先と 3 つ先のセルは作業用に使い、最後に 0 に戻す。",
      note: "積は 256 で割った余り。" }
  };

  return { stages, builtins };
})();
