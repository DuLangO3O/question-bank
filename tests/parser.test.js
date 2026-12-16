// tests/parser.test.js —— parser.js 单元测试（Node ESM）
import { parseQuestions } from '../js/parser.js';

let pass = 0, fail = 0;
function assert(cond, msg) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.error('  ✗ ' + msg); }
}
function eq(a, b, msg) { assert(JSON.stringify(a) === JSON.stringify(b), msg + ` (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); }

function section(name, fn) { console.log('\n' + name); fn(); }

section('单选题', () => {
  const text = `1. 下列哪个是 JavaScript 的基本数据类型？
A. Object
B. String
C. Array
D. Function
答案：B
解析：基本数据类型包括 String、Number、Boolean 等。`;
  const [q] = parseQuestions(text);
  eq(q.type, 'single', '题型=单选');
  assert(q.stem.includes('JavaScript'), '题干正确');
  eq(q.options.map(o => o.key), ['A', 'B', 'C', 'D'], '4 个选项');
  eq(q.answer, 'B', '答案 B');
  assert(q.analysis.includes('基本数据类型'), '解析正确');
});

section('多选题', () => {
  const text = `2. 以下哪些是前端框架？（多选）
A. Vue
B. React
C. Django
D. Angular
【答案】ABD
【解析】Django 是后端框架。`;
  const [q] = parseQuestions(text);
  eq(q.type, 'multiple', '题型=多选');
  eq(q.answer, 'ABD', '答案 ABD（排序去重）');
  assert(!q.stem.includes('多选'), '题干剔除题型提示');
});

section('判断题（无选项）', () => {
  const text = `3. HTML 是一种编程语言。
答案：错`;
  const [q] = parseQuestions(text);
  eq(q.type, 'judge', '题型=判断');
  eq(q.answer, '错', '答案 错');
});

section('判断题（A.正确 B.错误）', () => {
  const text = `4. 地球绕着太阳转。
A. 正确
B. 错误
答案：A`;
  const [q] = parseQuestions(text);
  eq(q.type, 'judge', '判断式选项识别为判断题');
  eq(q.answer, '对', '答案映射为 对');
});

section('判断题答案为 √/×', () => {
  const [q1] = parseQuestions(`5. 水在标准大气压下沸点是 100℃。\n答案：√`);
  eq(q1.type, 'judge', '√ 识别为判断');
  eq(q1.answer, '对', '√ → 对');
  const [q2] = parseQuestions(`6. 太阳从西边升起。\n答案：×`);
  eq(q2.answer, '错', '× → 错');
});

section('填空题', () => {
  const text = `7. 水的化学式是____。
答案：H2O
解析：由两个氢原子和一个氧原子构成。`;
  const [q] = parseQuestions(text);
  eq(q.type, 'fill', '题型=填空');
  eq(q.answer, 'H2O', '填空答案');
});

section('填空题（括号空缺）', () => {
  const [q] = parseQuestions(`8. 中国的首都是（ ）。\n答案：北京`);
  eq(q.type, 'fill', '括号空缺识别为填空');
  eq(q.answer, '北京', '答案 北京');
});

section('简答题', () => {
  const text = `9. 请简述什么是闭包。
参考答案：闭包是指能够访问其他函数作用域中变量的函数。
解析：常用于数据私有化。`;
  const [q] = parseQuestions(text);
  eq(q.type, 'short', '题型=简答');
  assert(q.answer.includes('闭包'), '参考答案提取');
  assert(q.analysis.includes('数据私有化'), '解析提取');
});

section('批量混合（5 题）', () => {
  const text = `一、单选题
1. 1+1 等于几？
A. 1
B. 2
C. 3
答案：B

二、多选题
2. 下列属于水果的有？
A、苹果
B、香蕉
C、石头
答案：AB

3. 太阳是恒星。
答案：对

4. 光的速度约为____km/s。
答案：30万

5. 简述牛顿第一定律。
参考答案：任何物体都要保持匀速直线运动或静止状态，直到外力迫使它改变运动状态为止。`;
  const qs = parseQuestions(text);
  eq(qs.length, 5, '共 5 题（章节标题被过滤）');
  eq(qs[0].type, 'single', '第1题 单选');
  eq(qs[0].answer, 'B', '第1题答案');
  eq(qs[1].type, 'multiple', '第2题 多选');
  eq(qs[1].answer, 'AB', '第2题答案');
  eq(qs[2].type, 'judge', '第3题 判断');
  eq(qs[3].type, 'fill', '第4题 填空');
  eq(qs[4].type, 'short', '第5题 简答');
});

section('格式变体（题号 （1）、选项 A、、全角冒号、无空行）', () => {
  const text = `（1）下列说法正确的是：
A、选项一
B、选项二
C、选项三
D、选项四
答案：C`;
  const [q] = parseQuestions(text);
  eq(q.type, 'single', '变体1 单选');
  eq(q.options.length, 4, '变体1 4 选项');
  eq(q.answer, 'C', '变体1 答案');

  // 无空行紧凑格式
  const text2 = `1. 题干紧凑A.选项一B.选项二C.选项三答案：B`;
  const qs2 = parseQuestions(text2);
  // 单行紧凑：选项不在行首，按行解析只能得到 1 题无选项；标记 uncertain
  assert(qs2.length === 1, '紧凑单行仍产出 1 题不崩溃');

  // 全角数字字母
  const text3 = `１．全角题号题
Ａ．全角选项一
Ｂ．全角选项二
答案：Ｂ`;
  const [q3] = parseQuestions(text3);
  eq(q3.type, 'single', '全角字符可识别');
  eq(q3.answer, 'B', '全角字母答案归一化');
});

section('无答案 → uncertain 标记', () => {
  const [q] = parseQuestions(`10. 这道题没有给答案。
A. 可能
B. 不可能`);
  assert(q.uncertain === true, '无答案标记 uncertain');
  eq(q.type, 'single', '默认题型 single');
});

section('空输入 / 纯标题不崩溃', () => {
  eq(parseQuestions('').length, 0, '空文本返回空数组');
  eq(parseQuestions('单选题').length, 0, '纯标题被过滤');
  eq(parseQuestions('\n\n\n').length, 0, '纯空行返回空数组');
});

section('续行：选项文本跨行', () => {
  const text = `11. 下列哪个选项描述了一个很长的
题干内容？
A. 这是一个跨
行的选项文本
B. 正常选项
答案：A`;
  const [q] = parseQuestions(text);
  eq(q.type, 'single', '续行识别');
  assert(q.options[0].text.includes('跨') && q.options[0].text.includes('行'), '选项续行拼接');
  assert(q.stem.includes('题干内容'), '题干续行拼接');
});

console.log(`\n========== 结果：${pass} 通过，${fail} 失败 ==========`);
if (fail > 0) process.exit(1);
