/**
 * dialog.js — 原生 <dialog> 封装
 * 只负责打开/关闭与按钮动作，不包含业务逻辑。
 */

import { el } from './dom.js';
import { showToast } from './toast.js';

/**
 * @param {object} options
 * @param {string} options.title
 * @param {string} [options.subtitle]
 * @param {Node|Node[]} options.body
 * @param {Array<{label:string, variant?:string, onClick?:Function, close?:boolean, disabled?:boolean, id?:string}>} [options.actions]
 * @param {Function} [options.onClose]
 * @param {string} [options.className]
 */
export function openDialog({ title, subtitle = '', body, actions = [], onClose = null, className = '' }) {
  const root = document.getElementById('dialog-root');
  const dialog = el('dialog', { class: `app-dialog ${className}`.trim(), 'aria-label': title });

  const close = () => {
    if (dialog.open) dialog.close();
    dialog.remove();
    onClose?.();
  };

  const head = el('div', { class: 'dialog-head' },
    el('div', { class: 'dialog-head-text' },
      el('h2', { text: title }),
      subtitle ? el('p', { text: subtitle }) : null,
    ),
    el('button', { type: 'button', class: 'dialog-close', 'aria-label': '关闭', text: '✕', on: { click: close } }),
  );

  const bodyNode = el('div', { class: 'dialog-body' });
  const contents = Array.isArray(body) ? body : [body];
  for (const item of contents) {
    if (item) bodyNode.appendChild(item);
  }

  const actionsNode = el('div', { class: 'dialog-actions' });
  for (const action of actions) {
    if (!action) continue;
    const button = el('button', {
      type: 'button',
      class: `btn ${action.variant ? `btn-${action.variant}` : ''}`.trim(),
      id: action.id,
      disabled: Boolean(action.disabled),
      text: action.label,
    });
    button.addEventListener('click', async () => {
      if (action.onClick) {
        button.disabled = true;
        try {
          const result = await action.onClick();
          if (result === false) {
            button.disabled = false;
            return;
          }
        } catch (error) {
          showToast(error?.message || '操作没有完成，请重试。', 'error');
          button.disabled = false;
          return;
        }
        button.disabled = false;
      }
      if (action.close !== false) close();
    });
    actionsNode.appendChild(button);
  }

  dialog.append(head, bodyNode, actionsNode);
  root.appendChild(dialog);

  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });

  dialog.showModal();
  // 默认焦点会落在右上角关闭键上，出现一圈醒目的聚焦环；把焦点放在弹层本身，
  // 键盘用户按 Tab 即可进入内容，视觉上也不抢戏。
  dialog.tabIndex = -1;
  dialog.focus({ preventScroll: true });
  return { dialog, close, body: bodyNode, actions: actionsNode };
}
