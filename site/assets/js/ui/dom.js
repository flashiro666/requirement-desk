/**
 * dom.js — 极简 DOM 构建工具
 *
 * 不用 innerHTML 拼接用户内容；所有用户文本通过 textContent 写入，避免 XSS。
 * 需要信任 HTML 的地方（导出预览）由调用方明确使用 setHtml。
 */

/**
 * @param {string} tag
 * @param {object} [props]
 * @param {...(Node|string|number|false|null|undefined|Array)} children
 * @returns {HTMLElement}
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class' || key === 'className') {
      node.className = Array.isArray(value) ? value.filter(Boolean).join(' ') : String(value);
    } else if (key === 'text') {
      node.textContent = String(value);
    } else if (key === 'html') {
      node.innerHTML = String(value);
    } else if (key === 'dataset') {
      for (const [dataKey, dataValue] of Object.entries(value)) {
        if (dataValue !== null && dataValue !== undefined) node.dataset[dataKey] = String(dataValue);
      }
    } else if (key === 'style' && value && typeof value === 'object') {
      Object.assign(node.style, value);
    } else if (key === 'on' && value && typeof value === 'object') {
      for (const [eventName, handler] of Object.entries(value)) {
        node.addEventListener(eventName, handler);
      }
    } else if (key === 'value' || key === 'checked' || key === 'selected' || key === 'disabled') {
      node[key] = value;
    } else if (value === true) {
      node.setAttribute(key, '');
    } else {
      node.setAttribute(key, String(value));
    }
  }
  append(node, children);
  return node;
}

function append(parent, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    parent.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function clear(node) {
  if (!node) return node;
  node.replaceChildren();
  return node;
}

/** 用新内容替换容器。 */
export function replace(node, ...children) {
  if (!node) return node;
  node.replaceChildren();
  append(node, children);
  return node;
}

/** 明确信任的 HTML（仅用于本地生成的报告片段）。 */
export function setHtml(node, trustedHtml) {
  if (node) node.innerHTML = trustedHtml;
  return node;
}

export function qs(selector, root = document) {
  return root.querySelector(selector);
}

export function qsa(selector, root = document) {
  return [...root.querySelectorAll(selector)];
}

export function on(target, eventName, handler, options) {
  target.addEventListener(eventName, handler, options);
  return () => target.removeEventListener(eventName, handler, options);
}

/** 常用结构：带标题的小节。 */
export function sectionTitle(title, hint = '', extra = null) {
  return el('div', { class: 'section-heading' },
    el('h2', { text: title }),
    hint ? el('span', { class: 'muted', text: hint }) : null,
    extra,
  );
}

export function statusLabel(status) {
  return status === 'covered' ? '可能已覆盖' : status === 'pending' ? '待确认' : '暂未见对应段落';
}
