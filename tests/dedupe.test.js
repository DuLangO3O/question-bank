// tests/dedupe.test.js —— 题干+选项判重规则单测
import { normalizeStem, duplicateKey } from '../js/dedupe.js';
let pass = 0, fail = 0;
const assert = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.error('  ✗', m); } };

const q = (stem, options) => ({ stem, options });
const same = (a, b) => duplicateKey(a) === duplicateKey(b);

// 题干 + 选项都完全一致 → 重复
assert(same(q('中国的首都是哪里？', [{ key: 'A', text: '北京' }, { key: 'B', text: '上海' }]),
           q('中国的首都是哪里？', [{ key: 'A', text: '北京' }, { key: 'B', text: '上海' }])), '题干与选项完全相同 → 重复');

// 题干相同但选项不同 → 不重复
assert(!same(q('中国的首都是哪里？', [{ key: 'A', text: '北京' }, { key: 'B', text: '上海' }]),
            q('中国的首都是哪里？', [{ key: 'A', text: '广州' }, { key: 'B', text: '深圳' }])), '题干相同但选项不同 → 不重复');

// 题干不同但选项完全相同 → 不重复
assert(!same(q('中国的首都是哪里？', [{ key: 'A', text: '北京' }]),
            q('日本的首都是哪里？', [{ key: 'A', text: '北京' }])), '选项相同但题干不同 → 不重复');

// 选项顺序不同 → 不重复（"完全一样"要求顺序一致）
assert(!same(q('题', [{ key: 'A', text: '甲' }, { key: 'B', text: '乙' }]),
            q('题', [{ key: 'A', text: '乙' }, { key: 'B', text: '甲' }])), '选项顺序不同 → 不重复');

// 选项数量不同 → 不重复
assert(!same(q('题', [{ key: 'A', text: '甲' }]),
            q('题', [{ key: 'A', text: '甲' }, { key: 'B', text: '乙' }])), '选项数量不同 → 不重复');

// 空白/标点/大小写/题号/题型标注不影响判定
assert(same(q('1. （单选题） 什么叫「 concurrency」?', [{ key: 'A', text: '并发' }]),
            q('什么叫 concurrency？', [{ key: 'A', text: ' 并发 ' }])), '格式差异（题号/题型/标点/空白/大小写）不影响判定');

// 无选项题型（判断/填空/简答）：题干相同即判重
assert(same(q('地球是圆的', []), q('地球是圆的', [])), '无选项题题干相同 → 重复');
assert(!same(q('地球是圆的', []), q('地球是方的', [])), '无选项题题干不同 → 不重复');

// 选项 key 不同但文本相同仍算重复（key 只是标签，内容以文本为准）
assert(same(q('题', [{ key: 'A', text: '甲' }]),
            q('题', [{ key: 'X', text: '甲' }])), '选项标签不同但文本相同 → 重复');

// 空题干的规范化
assert(normalizeStem('  3. （多选题） A、B  ---') === 'ab', 'normalizeStem 去题号/题型/标点/空白');

console.log(`\n========== ${pass} 通过，${fail} 失败 ==========`);
if (fail) process.exit(1);
