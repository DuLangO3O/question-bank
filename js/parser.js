// js/parser.js —— 题目文本解析器（纯函数，不依赖 DOM / IndexedDB，可在 Node 中测试）
// 输出 Question 结构：
// { type, stem, options:[{key,text}], answer, analysis, raw, uncertain }
// type: single | multiple | judge | fill | short

// ---- 正则 ----
// 题号行：1. / 1、 / 1） / (1) / （1）
const RE_QNUM = /^\s*[(（]?\s*(\d+)\s*[)）.、]\s*(.*)$/;
// 选项行：A. / A、 / A) / （A） —— 仅捕获单个大写字母
const RE_OPTION = /^\s*([A-Z])\s*[.、)）]\s*(.*)$/;
// 答案行：【答案】 / 参考答案： / 正确答案： / 答案： / 答案
// 注意：负向前瞻排除「答案解析」，否则会被误判为答案行
const RE_ANSWER = /^\s*(?:【答案】|参考答案|正确答案|答\s*案(?!\s*解\s*析))\s*[:：]?\s*(.*)$/;
// 解析行：【解析】 / 解析： / 答案解析： / 分析：
const RE_ANALYSIS = /^\s*(?:【解析】|答案解析|解析|分\s*析)\s*[:：]?\s*(.*)$/;
// 章节/分组标题：一、单选题 / （一）多选题 / 二、判断题
const RE_SECTION = /^\s*(?:[（(]?[一二三四五六七八九十百千\d]+[）).、]\s*)?(?:单选题|多选题|判断题|填空题|简答题|单项选择|多项选择|单项选择题|多项选择题|判断|填空|简答)/;
// 题干中的空缺标记
const RE_BLANK = /_{2,}|＿{2,}|（\s*）|\(\s*\)|\[\s*\]|【\s*】/;
// 题型提示词，需从题干中剔除
const RE_TYPE_HINT = /[（(]\s*(?:单选题?|多选题?|判断题?|填空题?|简答题?|单项选择|多项选择|单选|多选|判断|填空|简答)\s*[）)]/g;
// 题号行自带的题型标注，如 1. (单选题)题干
const RE_TYPE_MARK = /^\s*[（(]\s*(单选题?|多选题?|判断题?|填空题?|简答题?|单项选择题|多项选择题|单项选择|多项选择)\s*[）)]\s*/;
// 内联正确答案（考试系统导出格式）：我的答案:X:...;正确答案:Y:...;
const RE_CORRECT_INLINE = /正确答案\s*[:：]\s*([^;；\n]*)/;

const JUDGE_RIGHT = /^(对|正确|是|√|✓|✔|T|True|Y|Yes)$/i;
const JUDGE_WRONG = /^(错|错误|否|×|✗|✘|F|False|N|No)$/i;
const JUDGE_WORD = /^(对|错|正确|错误|是|否|√|✓|✔|×|✗|✘|T|True|False|Y|Yes|N|No)$/i;

// ---- 归一化 ----
function normalizeText(text) {
  let s = String(text ?? '');
  s = s.replace(/\r\n?/g, '\n');
  // 全角字母数字转半角（常见于复制文本）
  s = s.replace(/[Ａ-Ｚａ-ｚ０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  // 全角句号转半角（作为题号、选项分隔符；不影响中文常用的 。）
  s = s.replace(/\uFF0E/g, '.');
  // 全角空格转半角
  s = s.replace(/\u3000/g, ' ');
  return s;
}

function extractLetters(answer) {
  const m = String(answer ?? '').toUpperCase().match(/[A-Z]/g);
  if (!m) return [];
  return [...new Set(m)].sort();
}

// 解析「正确答案:ACD:选项文本;」中的字母答案；首段是纯字母串则取之，否则退回字母提取
function extractAnswerLetters(text) {
  const s = String(text ?? '').trim();
  const m = s.match(/^([A-Za-z]+)\s*[:：;；]/);
  if (m) return [...new Set(m[1].toUpperCase().split(''))].sort().join('');
  return extractLetters(s).join('');
}

// 题号行显式题型标注 -> 内部 type 值
function typeFromMark(mark) {
  if (!mark) return '';
  const s = String(mark).replace(/\s/g, '');
  if (/单项选择|单选/.test(s)) return 'single';
  if (/多项选择|多选/.test(s)) return 'multiple';
  if (/判断/.test(s)) return 'judge';
  if (/填空/.test(s)) return 'fill';
  if (/简答/.test(s)) return 'short';
  return '';
}

function normalizeJudgeWord(w) {
  const s = String(w ?? '').trim();
  if (JUDGE_RIGHT.test(s)) return '对';
  if (JUDGE_WRONG.test(s)) return '错';
  return null;
}

function hasBlank(stem) {
  return RE_BLANK.test(stem);
}

// 切分为题目块（按题号行切分）
function splitBlocks(lines) {
  const blocks = [];
  let cur = null;
  for (const line of lines) {
    if (RE_QNUM.test(line)) {
      if (cur) blocks.push(cur);
      cur = [line];
    } else if (cur) {
      cur.push(line);
    } else if (line.trim()) {
      // 首个题号之前的内容（如章节标题），先收集后过滤
      cur = [line];
    }
  }
  if (cur) blocks.push(cur);
  return blocks;
}

function parseBlock(lines) {
  let stemParts = [];
  const options = [];
  let answer = '';
  const analysisParts = [];
  let mode = 'stem'; // stem | option | analysis
  let currentOption = null;
  let markedType = ''; // 题号行显式标注的题型

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (i === 0) {
      const qm = line.match(RE_QNUM);
      if (qm) line = qm[2];
      // 题号行题型标注：(单选题)/(多选题) 等，从题干剔除并记录
      const tm = line.match(RE_TYPE_MARK);
      if (tm) { markedType = typeFromMark(tm[1]); line = line.replace(RE_TYPE_MARK, ''); }
    }
    if (!line.trim()) continue; // 空行跳过
    // 章节/分组标题行（如「二. 多选题（共6题）」）不属于题干，跳过
    if (i > 0 && RE_SECTION.test(line) && !RE_ANSWER.test(line) && !RE_ANALYSIS.test(line)) continue;

    // 考试系统导出：我的答案:X:...;正确答案:Y:...; 同处一行
    const im = line.match(RE_CORRECT_INLINE);
    if (im) { answer = extractAnswerLetters(im[1]); mode = 'answer'; continue; }

    const am = line.match(RE_ANSWER);
    if (am) { answer = am[1].trim(); mode = 'answer'; continue; }
    const nm = line.match(RE_ANALYSIS);
    if (nm) { analysisParts.push(nm[1].trim()); mode = 'analysis'; continue; }
    const om = line.match(RE_OPTION);
    if (om) {
      currentOption = { key: om[1], text: om[2].trim() };
      options.push(currentOption);
      mode = 'option';
      continue;
    }
    // 续行
    if (mode === 'analysis') analysisParts.push(line.trim());
    else if (mode === 'option' && currentOption) currentOption.text += ' ' + line.trim();
    else stemParts.push(line.trim());
  }

  let stem = stemParts.join(' ').replace(/\s+/g, ' ').trim();
  // 剔除题干中的题型提示
  stem = stem.replace(RE_TYPE_HINT, '').trim();

  const analysis = analysisParts.join('\n').trim();

  // ---- 判定题型 ----
  // 题号行显式标注优先；否则按选项/答案推断
  let type = markedType || 'short';
  let finalAnswer = answer;
  let uncertain = false;

  // 选项是否为判断式（A.正确 B.错误）
  const optionsAreJudge = options.length >= 2 && options.length <= 4 &&
    options.every(o => JUDGE_WORD.test(o.text.replace(/[.。；;]+$/, '').trim()));

  const judgeAns = normalizeJudgeWord(answer);
  const answerLetters = extractAnswerLetters(answer);

  if (markedType === 'single' || markedType === 'multiple') {
    finalAnswer = answerLetters;
    if (!finalAnswer) uncertain = true;
  } else if (markedType === 'judge') {
    finalAnswer = judgeAns || (options.find(o => o.key === answerLetters[0]) ? normalizeJudgeWord(options.find(o => o.key === answerLetters[0]).text) : '') || '对';
    if (!judgeAns && !answerLetters) uncertain = true;
  } else if (markedType === 'fill' || markedType === 'short') {
    finalAnswer = answer;
    if (!answer) uncertain = true;
  } else if (optionsAreJudge) {
    type = 'judge';
    // 把字母答案映射为 对/错
    const letters = extractLetters(answer);
    if (letters.length) {
      const opt = options.find(o => o.key === letters[0]);
      finalAnswer = opt ? (normalizeJudgeWord(opt.text) || '对') : '对';
    } else if (judgeAns) {
      finalAnswer = judgeAns;
    } else {
      finalAnswer = '对'; uncertain = true;
    }
  } else if (options.length > 0) {
    const letters = extractLetters(answer);
    if (judgeAns) {
      type = 'judge'; finalAnswer = judgeAns;
    } else if (letters.length >= 2) {
      type = 'multiple'; finalAnswer = letters.join('');
    } else if (letters.length === 1) {
      type = 'single'; finalAnswer = letters[0];
    } else {
      type = 'single'; finalAnswer = answer; uncertain = true;
    }
  } else {
    if (judgeAns) {
      type = 'judge'; finalAnswer = judgeAns;
    } else if (hasBlank(stem)) {
      type = 'fill'; finalAnswer = answer;
    } else if (answer) {
      type = 'short'; finalAnswer = answer;
    } else {
      type = 'short'; finalAnswer = answer; uncertain = true;
    }
  }

  return {
    type,
    stem,
    options,
    answer: finalAnswer,
    analysis,
    raw: lines.join('\n'),
    uncertain,
  };
}

/**
 * 解析题目文本，返回结构化题目数组。
 * @param {string} text
 * @returns {Array<{type:string,stem:string,options:Array,answer:string,analysis:string,raw:string,uncertain:boolean}>}
 */
export function parseQuestions(text) {
  const normalized = normalizeText(text);
  const lines = normalized.split('\n');
  const blocks = splitBlocks(lines);
  const result = [];
  for (const block of blocks) {
    const joined = block.join(' ');
    // 过滤章节/分组标题块（无答案、无选项、且匹配标题模式）
    if (!/答案|解析/.test(joined) && RE_SECTION.test(joined) && block.length <= 2) {
      continue;
    }
    const q = parseBlock(block);
    if (!q.stem) continue;
    result.push(q);
  }
  return result;
}

export default parseQuestions;
