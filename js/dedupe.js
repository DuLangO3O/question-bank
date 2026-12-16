// js/dedupe.js —— 题目判重纯函数（无副作用，可单测）
// 判定规则：题干 + 选项都完全一致才算重复题，只有题干相同不算。

// 题干规范化：去除题号/题型标注/空白/标点/大小写
export function normalizeStem(stem) {
  return String(stem || '')
    .replace(/^\s*\d+\s*[.、)]\s*/, '')          // 行首题号
    .replace(/[（(]\s*(?:单选题?|多选题?|判断题?|填空题?|简答题?|单项选择|多项选择|单选|多选|判断|填空|简答)\s*[）)]/g, '')
    .replace(/[\s\u3000]+/g, '')                  // 所有空白
    .replace(/[，,。．.、；;：:！!？?“”"'‘’「」『』《》〈〉（）()\[\]【】\-—_…·~`]/g, '') // 常见标点
    .toLowerCase();
}

// 单个选项文本规范化：只去空白/标点/大小写，保留顺序与内容
function normalizeOptionText(text) {
  return String(text || '')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，,。．.、；;：:！!？?“”"'‘’「」『』《》〈〉（）()\[\]【】\-—_…·~`]/g, '')
    .toLowerCase();
}

// 题目判重指纹：规范化题干 + 按顺序拼接的规范化选项文本
// 题干为空时不参与判重（返回带空题干的指纹，调用方会跳过空题干）
export function duplicateKey(question) {
  const stem = normalizeStem(question && question.stem);
  const options = Array.isArray(question && question.options) ? question.options : [];
  const opts = options.map(o => normalizeOptionText(o && o.text != null ? o.text : o)).join('\u0001');
  return stem + '\u0002' + opts;
}
