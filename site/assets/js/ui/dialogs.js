/**
 * dialogs.js — 说明、模型设置、确认导出、选段落、手动加条款等弹层
 */

import { el } from './dom.js';
import { openDialog } from './dialog.js';
import { showToast } from './toast.js';
import {
  getState,
  loadSettings,
  saveSettings,
  setManualParagraphs,
  addManualClause,
  addModelClauses,
  setClauseStatus,
} from '../state/store.js';
import { DEFAULT_ENDPOINT, isModelConfigured } from '../features/model-assist.js';

export function openAboutDialog() {
  const body = el('div', { class: 'stack' },
    el('div', { class: 'alert alert-info' },
      el('div', { class: 'alert-body' },
        el('strong', { class: 'alert-title', text: '它只做一件事' }),
        el('span', { text: '把作业要求拆成条款，再在草稿里逐条找对应内容，帮你发现可能漏掉的项。' }),
      ),
    ),
    el('section', { class: 'stack-sm' },
      el('h3', { text: '它不做什么' }),
      el('p', { class: 'small', text: '不代写正文，不润色、不续写，不查重，不打分或定等级，不做聊天答疑，也没有账号和云端存档。' }),
    ),
    el('section', { class: 'stack-sm' },
      el('h3', { text: '数据留在哪里' }),
      el('p', { class: 'small', text: '你粘贴的要求和草稿默认只保存在当前浏览器的 localStorage。关闭页面前，可以导出报告留存。点击“清空”或浏览器的清除站点数据会把它们删掉。' }),
    ),
    el('section', { class: 'stack-sm' },
      el('h3', { text: '规则怎么判断' }),
      el('p', { class: 'small', text: '用标题、关键词、结构清单与字数/参考文献等指标做保守匹配。结构类要求必须有小节标题承接；正文只提一句最多标「待确认」。格式、文件命名、截止时间这类无法从正文判断的要求，会请你自查。' }),
    ),
    el('section', { class: 'stack-sm' },
      el('h3', { text: '可以读取哪些文件' }),
      el('p', { class: 'small', text: 'DOCX / PDF / PPTX / XLSX / TXT / MD / CSV / HTML 都在浏览器内转成文字，不上传。旧版 .doc / .ppt / .xls 请先另存为新格式；扫描件、拍照的 PDF 没有文字层，需要你手动粘贴。' }),
      el('a', { class: 'small', href: './licenses.html', text: '查看第三方开源库与许可证 →' }),
    ),
    el('section', { class: 'stack-sm' },
      el('h3', { text: '模型是可选的' }),
      el('p', { class: 'small', text: '不填 API Key 也能完整使用。若你自行填写 OpenAI 兼容接口，条款和草稿片段会发送到该接口；模型只能提议条款或候选段落，必须通过本地校验，且不会替你确认或打分。' }),
    ),
    el('section', { class: 'stack-sm' },
      el('h3', { text: '导出前请逐条确认' }),
      el('p', { class: 'small', text: '只有你勾选“我已核对”的条款会进入报告。报告是缺项清单和对照提示，不是评分，也不是学术评价。' }),
    ),
  );
  openDialog({
    title: '说明与隐私',
    subtitle: '一分钟了解边界，再开始对照',
    body,
    actions: [{ label: '知道了', variant: 'primary' }],
  });
}

export function openModelDialog() {
  const settings = loadSettings();
  const status = el('div', { class: `model-status ${isModelConfigured(settings) ? 'is-on' : ''}` },
    el('span', { class: 'dot' }),
    el('span', { text: isModelConfigured(settings) ? '模型已配置：调用失败会自动退回规则结果。' : '未配置模型：规则路径仍可完整使用。' }),
  );

  const endpoint = el('input', {
    class: 'input',
    type: 'url',
    placeholder: DEFAULT_ENDPOINT,
    value: settings.endpoint,
    autocomplete: 'off',
  });
  const model = el('input', {
    class: 'input',
    type: 'text',
    placeholder: '例如 gpt-4o-mini',
    value: settings.model,
    autocomplete: 'off',
  });
  const key = el('input', {
    class: 'input',
    type: 'password',
    placeholder: 'sk-...（只保存在本次浏览器会话）',
    value: settings.apiKey,
    autocomplete: 'off',
  });
  const consent = el('input', { type: 'checkbox', checked: Boolean(settings.consent) });
  const message = el('div', { class: 'alert alert-warning', hidden: true });

  const body = el('div', { class: 'form-grid' },
    status,
    el('div', { class: 'alert' },
      el('div', { class: 'alert-body' },
        el('span', { text: '这是完全可选的。不填 Key 时，拆条款、匹配段落、修改状态和导出都不受影响。' }),
      ),
    ),
    el('label', { class: 'field' },
      el('span', { class: 'field-label', text: '接口地址（OpenAI 兼容）' }),
      endpoint,
      el('span', { class: 'field-hint', text: '例如 https://api.openai.com/v1；会请求 /chat/completions。' }),
    ),
    el('label', { class: 'field' },
      el('span', { class: 'field-label', text: '模型名称' }),
      model,
    ),
    el('label', { class: 'field' },
      el('span', { class: 'field-label', text: 'API Key' }),
      key,
      el('span', { class: 'field-hint', text: '只写入 sessionStorage，关掉标签页就消失；不会写进导出的报告。' }),
    ),
    el('label', { class: 'checkbox' },
      consent,
      el('span', { text: '我了解：启用后，条款和草稿片段会离开浏览器，发送到我填写的接口。' }),
    ),
    message,
  );

  function showMessage(text, tone = 'warning') {
    message.hidden = false;
    message.className = `alert alert-${tone}`;
    message.replaceChildren(el('div', { class: 'alert-body', text }));
  }

  openDialog({
    title: '模型辅助（可选）',
    subtitle: '只用于更好地找候选段落或提议条款，不改变“必须由你确认”的规则',
    body,
    actions: [
      {
        label: '清空配置',
        variant: 'quiet',
        onClick: () => {
          saveSettings({ endpoint: '', model: '', apiKey: '', consent: false });
          showToast('模型配置已清空，规则路径不受影响。', 'success');
        },
      },
      {
        label: '保存',
        variant: 'primary',
        close: false,
        onClick: () => {
          const value = {
            endpoint: endpoint.value.trim(),
            model: model.value.trim(),
            apiKey: key.value.trim(),
            consent: consent.checked,
          };
          if (!value.endpoint && !value.model && !value.apiKey) {
            saveSettings({ endpoint: '', model: '', apiKey: '', consent: false });
            showToast('已关闭模型辅助。', 'success');
            return true;
          }
          if (!value.endpoint || !value.model || !value.apiKey) {
            showMessage('接口地址、模型名称和 API Key 需要一起填写；或者全部留空以关闭模型。');
            return false;
          }
          if (!value.consent) {
            showMessage('请先勾选“我了解内容会离开浏览器”，否则不会启用模型。');
            return false;
          }
          saveSettings(value);
          showToast('模型配置已保存到本次会话。', 'success');
          return true;
        },
      },
    ],
  });
}

export function openParagraphPicker(resultId) {
  const state = getState();
  const result = state.results.find((item) => item.id === resultId);
  if (!result) return;
  const selected = new Set(result.manualParagraphIds?.length ? result.manualParagraphIds : result.evidence || []);
  const search = el('input', { class: 'input', type: 'search', placeholder: '搜索段落文字…' });
  const list = el('div', { class: 'picker-list' });
  const countLabel = el('span', { class: 'muted small' });

  function renderList() {
    list.replaceChildren();
    const keyword = search.value.trim().toLowerCase();
    const paragraphs = state.paragraphs.filter((paragraph) => !keyword || paragraph.text.toLowerCase().includes(keyword));
    if (!paragraphs.length) {
      list.appendChild(el('p', { class: 'muted small', text: '没有匹配的段落。换个关键词，或先回到草稿里补充内容。' }));
      return;
    }
    for (const paragraph of paragraphs) {
      const checked = selected.has(paragraph.id);
      const checkbox = el('input', { type: 'checkbox', checked });
      const item = el('label', { class: `picker-item ${checked ? 'is-checked' : ''}` },
        checkbox,
        el('span', { class: 'picker-index', text: `¶${paragraph.index + 1}` }),
        el('span', { class: 'picker-text', text: paragraph.text }),
      );
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) selected.add(paragraph.id);
        else selected.delete(paragraph.id);
        item.classList.toggle('is-checked', checkbox.checked);
        updateCount();
      });
      list.appendChild(item);
    }
    updateCount();
  }

  function updateCount() {
    countLabel.textContent = `已选 ${selected.size} 段；手动指定不会自动改变状态，选完回条款卡确认状态即可。`;
  }

  search.addEventListener('input', renderList);
  const body = el('div', { class: 'stack' },
    el('div', { class: 'alert' },
      el('div', { class: 'alert-body' },
        el('span', { text: `为「${result.title}」选择草稿里的对应段落。找不到就留空，状态可以保持“暂未见”或改为“待确认”。` }),
      ),
    ),
    el('div', { class: 'picker-toolbar' }, search, countLabel),
    list,
  );
  renderList();

  openDialog({
    title: '选择对应段落',
    subtitle: result.quote ? `要求原文：${result.quote.slice(0, 60)}${result.quote.length > 60 ? '…' : ''}` : '',
    body,
    actions: [
      {
        label: '清除选择',
        variant: 'quiet',
        onClick: () => {
          setManualParagraphs(result.id, []);
          showToast('已清除手动指定的段落。', 'success');
        },
      },
      {
        label: '保存选择',
        variant: 'primary',
        onClick: () => {
          setManualParagraphs(result.id, [...selected]);
          showToast(`已为「${result.title}」指定 ${selected.size} 段。请同时确认状态。`, 'success');
        },
      },
    ],
  });
}

export function openManualClauseDialog() {
  const state = getState();
  const textarea = document.getElementById('requirement-input');
  let selectedText = '';
  if (textarea && textarea === document.activeElement) {
    selectedText = textarea.value.slice(textarea.selectionStart, textarea.selectionEnd).trim();
  }

  const title = el('input', { class: 'input', type: 'text', placeholder: '例如：误差分析', maxlength: 40, value: '' });
  const quote = el('textarea', { class: 'textarea', rows: 3, placeholder: '从要求原文里复制一句，必须逐字一致。' });
  if (selectedText) quote.value = selectedText;
  const kind = el('select', { class: 'select' },
    [
      ['content', '内容要求'],
      ['structure', '结构/小节'],
      ['format', '格式要求'],
      ['submission', '提交要求'],
      ['question', '必答问题'],
    ].map(([value, label]) => el('option', { value, text: label })),
  );
  const error = el('div', { class: 'alert alert-danger', hidden: true });

  const body = el('div', { class: 'form-grid' },
    el('div', { class: 'alert alert-info' },
      el('div', { class: 'alert-body' },
        el('span', { text: '规则没拆出来、或你想补一条时用这里。摘句必须与要求原文逐字一致。' }),
      ),
    ),
    el('label', { class: 'field' },
      el('span', { class: 'field-label', text: '条款标题' }),
      title,
    ),
    el('label', { class: 'field' },
      el('span', { class: 'field-label', text: '要求原文摘句' }),
      quote,
    ),
    el('label', { class: 'field' },
      el('span', { class: 'field-label', text: '类型（影响怎么判断）' }),
      kind,
    ),
    error,
  );

  openDialog({
    title: '手动添加一条要求',
    subtitle: '只有原文里明确写出的要求才应该被添加',
    body,
    actions: [
      {
        label: '添加并对照',
        variant: 'primary',
        close: false,
        onClick: () => {
          const quoteValue = quote.value.trim();
          const titleValue = title.value.trim();
          if (!titleValue || !quoteValue) {
            error.hidden = false;
            error.replaceChildren(el('div', { class: 'alert-body', text: '标题和原文摘句都不能为空。' }));
            return false;
          }
          if (!state.requirementText.includes(quoteValue)) {
            error.hidden = false;
            error.replaceChildren(el('div', { class: 'alert-body', text: '摘句没有在要求原文里逐字找到，请检查是否有错字或多余空格。' }));
            return false;
          }
          const added = addManualClause({ title: titleValue, quote: quoteValue, kind: kind.value });
          if (!added) {
            error.hidden = false;
            error.replaceChildren(el('div', { class: 'alert-body', text: '添加失败，请重试。' }));
            return false;
          }
          showToast(`已添加条款「${added.title}」。`, 'success');
          return true;
        },
      },
    ],
  });
}

export function openModelProposals(proposals) {
  if (!proposals.length) {
    showToast('模型没有给出可用的条款。已保留规则结果。', 'warning');
    return;
  }
  const selected = new Set(proposals.map((_, index) => index));
  const list = el('div', { class: 'picker-list' },
    proposals.map((proposal, index) => {
      const checkbox = el('input', { type: 'checkbox', checked: true });
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) selected.add(index);
        else selected.delete(index);
      });
      return el('label', { class: 'picker-item is-checked' },
        checkbox,
        el('span', { class: 'picker-index', text: String(index + 1) }),
        el('span', { class: 'picker-text' },
          el('strong', { text: proposal.title }),
          el('br'),
          el('span', { class: 'muted', text: proposal.quote }),
        ),
      );
    }),
  );
  openDialog({
    title: '模型提议的条款（待你确认）',
    subtitle: '摘句已逐字核对过原文；确认后才会加入对照',
    body: el('div', { class: 'stack' },
      el('div', { class: 'alert alert-warning' },
        el('div', { class: 'alert-body', text: '模型只负责提议。条款是否成立、状态是否准确，仍由你判断。' }),
      ),
      list,
    ),
    actions: [
      {
        label: '添加选中的条款',
        variant: 'primary',
        onClick: () => {
          const chosen = proposals.filter((_, index) => selected.has(index));
          const added = addModelClauses(chosen);
          showToast(`已加入 ${added} 条模型提议的条款，请逐条核对状态。`, 'success');
        },
      },
    ],
  });
}

export function openExplanationWhy(result) {
  openDialog({
    title: '为什么这样判断',
    subtitle: '规则的依据与盲区',
    body: el('div', { class: 'stack' },
      el('div', { class: 'alert' },
        el('div', { class: 'alert-body' },
          el('strong', { class: 'alert-title', text: result.title }),
          el('span', { text: result.autoReason || result.reason || '没有更多说明。' }),
        ),
      ),
      el('p', { class: 'small', text: '规则只看标题、关键词和结构，不理解语义。它可能误判“换了说法”的段落，也可能漏掉写在附注里的内容。这就是为什么每一条都要你自己确认。' }),
    ),
    actions: [{ label: '知道了', variant: 'primary' }],
  });
}

/** 供界面判断某状态按钮是否应显示为按下。 */
export function statusButtons(result) {
  return ['covered', 'pending', 'missing'].map((status) => {
    const labels = { covered: '可能已覆盖', pending: '待确认', missing: '未见' };
    return el('button', {
      type: 'button',
      class: 'btn',
      'data-status': status,
      'aria-pressed': String(result.status === status),
      text: labels[status],
    });
  });
}

/** 测试/调试时可从控制台确认当前状态。 */
export function debugState() {
  return getState();
}
