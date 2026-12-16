// tests/grading.test.js
import { gradeQuestion, summarizeGrades } from '../js/grading.js';
let pass = 0, fail = 0;
const assert = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.error('  ✗', m); } };

const single = { type: 'single', options: [{ key: 'A', text: 'x' }, { key: 'B', text: 'y' }], answer: 'B' };
assert(gradeQuestion(single, 'B').correct === true, '单选选对');
assert(gradeQuestion(single, 'A').correct === false, '单选选错');
assert(gradeQuestion(single, 'b').correct === true, '单选大小写不敏感');

const multi = { type: 'multiple', options: [{ key: 'A', text: '' }, { key: 'B', text: '' }, { key: 'C', text: '' }], answer: 'ABC' };
assert(gradeQuestion(multi, 'ABC').correct === true, '多选全对');
assert(gradeQuestion(multi, 'ACB').correct === true, '多选顺序无关');
assert(gradeQuestion(multi, 'AB').correct === false, '多选少选判错');
assert(gradeQuestion(multi, 'ABCD').correct === false, '多选多选判错');

const judge = { type: 'judge', answer: '对' };
assert(gradeQuestion(judge, '对').correct === true, '判断选对');
assert(gradeQuestion(judge, '正确').correct === true, '判断 正确→对');
assert(gradeQuestion(judge, '√').correct === true, '判断 √→对');
assert(gradeQuestion(judge, '错').correct === false, '判断选错');

const fill = { type: 'fill', answer: '北京' };
assert(gradeQuestion(fill, '北京').correct === true, '填空精确');
assert(gradeQuestion(fill, ' 北 京 ').correct === true, '填空忽略空白');
assert(gradeQuestion(fill, '中国北京').correct === true, '填空宽松包含');
assert(gradeQuestion(fill, '上海').correct === false, '填空错误');

const fillMulti = { type: 'fill', answer: 'A|B' };
assert(gradeQuestion(fillMulti, 'A 和 B').correct === true, '多空填空都包含判对');
assert(gradeQuestion(fillMulti, '只有A').correct === false, '多空缺一个判错');

const short = { type: 'short', answer: '参考' };
assert(gradeQuestion(short, '任何').auto === false, '简答不自动判分');
assert(gradeQuestion(short, '任何').correct === null, '简答 correct=null');

// 正确率统计：只按自动判分题计算，未作答不计入分母
const statQuestions = [
  { id: 1, type: 'single', answer: 'A' },
  { id: 2, type: 'single', answer: 'B' },
  { id: 3, type: 'multiple', answer: 'AB' },
  { id: 4, type: 'short', answer: '略' },
  { id: 5, type: 'judge', answer: '对' },
];
const statAnswers = { 1: 'A', 2: 'C', 3: 'AB' };
const s = summarizeGrades(statQuestions, q => statAnswers[q.id] ? gradeQuestion(q, statAnswers[q.id]) : null);
assert(s.total === 5 && s.autoGradable === 3 && s.correct === 2, '统计自动判分题数与答对数');
assert(s.accuracy === 67, '正确率按自动判分题计算（2/3≈67%）');
assert(s.unanswered === 2 && s.selfGraded === 0, '统计未作答题数');
assert(s.byType.single.accuracy === 50 && s.byType.multiple.accuracy === 100, '分题型正确率');
const s2 = summarizeGrades([short], () => null);
assert(s2.accuracy === 0 && s2.autoGradable === 0, '全部未判分时正确率为 0');

console.log(`\n========== ${pass} 通过，${fail} 失败 ==========`);
if (fail) process.exit(1);
