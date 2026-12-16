// js/grading.js —— 判分逻辑（练习 / 模考共用）
// 返回 { correct: boolean|null, auto: boolean }
// auto=false 表示不自动判分（简答题），仅显示参考答案供自评。

function norm(s) {
  return String(s ?? '').replace(/\s+/g, '').toLowerCase();
}
function letters(s) {
  const m = String(s ?? '').toUpperCase().match(/[A-Z]/g);
  return m ? [...new Set(m)].sort().join('') : '';
}

export function gradeQuestion(q, userAnswer) {
  const ua = userAnswer ?? '';
  switch (q.type) {
    case 'single':
      return { correct: letters(ua) === letters(q.answer), auto: true };
    case 'multiple':
      return { correct: letters(ua) === letters(q.answer), auto: true };
    case 'judge': {
      const a = normalizeJudge(ua);
      const b = normalizeJudge(q.answer);
      return { correct: !!(a && b && a === b), auto: true };
    }
    case 'fill': {
      const parts = String(q.answer ?? '').split(/[|｜；;、，,\n]+/).map(s => s.trim()).filter(Boolean);
      if (parts.length === 0) return { correct: null, auto: false };
      const u = norm(ua);
      const ok = parts.every(p => u.includes(norm(p)));
      return { correct: ok, auto: true };
    }
    case 'short':
    default:
      return { correct: null, auto: false };
  }
}

export function normalizeJudge(v) {
  const s = String(v ?? '').trim();
  if (/^(对|正确|是|√|✓|✔|T|True|Y|Yes)$/i.test(s)) return '对';
  if (/^(错|错误|否|×|✗|✘|F|False|N|No)$/i.test(s)) return '错';
  return null;
}

// 汇总一组题的作答结果，供练习/模考的结果页统一使用。
// getGrade(q) 返回 gradeQuestion 的结果；返回 null 表示该题未作答（不计入正确率）。
// 正确率 = 自动判分答对数 / 自动判分题数；简答题等不自动判分的题单独统计。
export function summarizeGrades(questions, getGrade) {
  const items = questions.map(q => ({ question: q, grade: getGrade(q) || null }));
  const autoGradable = items.filter(i => i.grade && i.grade.auto).length;
  const correct = items.filter(i => i.grade && i.grade.auto && i.grade.correct).length;
  const unanswered = items.filter(i => !i.grade).length;
  const selfGraded = items.filter(i => i.grade && !i.grade.auto).length;
  const byType = {};
  for (const i of items) {
    const t = i.question.type || 'other';
    const s = byType[t] || (byType[t] = { total: 0, autoGradable: 0, correct: 0, accuracy: 0 });
    s.total++;
    if (i.grade && i.grade.auto) {
      s.autoGradable++;
      if (i.grade.correct) s.correct++;
    }
  }
  Object.values(byType).forEach(s => {
    s.accuracy = s.autoGradable ? Math.round(s.correct / s.autoGradable * 100) : 0;
  });
  return {
    total: questions.length,
    autoGradable, correct, unanswered, selfGraded,
    accuracy: autoGradable ? Math.round(correct / autoGradable * 100) : 0,
    byType, items,
  };
}

// 展示用：把答案格式化为友好文本
export function formatAnswer(q) {
  if (!q.answer) return '（未设置）';
  if (q.type === 'single' || q.type === 'multiple') {
    const keys = letters(q.answer).split('');
    return keys.map(k => {
      const o = (q.options || []).find(x => x.key === k);
      return o ? `${k}. ${o.text}` : k;
    }).join('；');
  }
  if (q.type === 'judge') return q.answer;
  return q.answer;
}
