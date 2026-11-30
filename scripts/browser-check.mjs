/**
 * browser-check.mjs — 用真实 Edge（headless）+ CDP 走一遍验收路径。
 *
 * 覆盖：加载示例 → 开始对照 → 漏项出现 → 改状态 → 手选段落 → 核对 → 确认导出
 *       → 下载 Markdown → 刷新后状态仍在 → 空状态 → 本地文件转换与导入。
 * 同时检查控制台错误与网络请求（只允许本地地址）。
 *
 * 运行：node scripts/browser-check.mjs
 * 环境变量：EDGE_PATH 指定浏览器路径；HEADFUL=1 时显示窗口。
 */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './serve.mjs';

const EDGE_CANDIDATES = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);

const SCREENSHOT_DIR = join(process.cwd(), 'docs', 'screenshots');
const FIXTURE_DIR = join(process.cwd(), 'tests', 'fixtures');

function findBrowser() {
  const found = EDGE_CANDIDATES.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error('没有找到 Edge。可以设置 EDGE_PATH 指向 msedge.exe 后重试。');
  }
  return found;
}

/* ---------- 极简 CDP 客户端 ---------- */

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
    this.closed = false;
  }

  static async connect(wsUrl) {
    const client = new CDP(wsUrl);
    await new Promise((resolve, reject) => {
      client.ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => reject(new Error('连接 DevTools 超时')), 10000);
      client.ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      client.ws.addEventListener('error', (event) => {
        clearTimeout(timer);
        reject(new Error(`DevTools WebSocket 错误：${event?.message || '未知'}`));
      });
      client.ws.addEventListener('message', (event) => client.#onMessage(event));
      client.ws.addEventListener('close', () => {
        client.closed = true;
        for (const { reject } of client.pending.values()) reject(new Error('DevTools 连接已关闭'));
        client.pending.clear();
      });
    });
    return client;
  }

  #onMessage(event) {
    let message;
    try {
      message = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
    } catch {
      return;
    }
    if (message.id && this.pending.has(message.id)) {
      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(`${message.error.message}（${message.method || 'CDP'}）`));
      else resolve(message.result);
      return;
    }
    for (const listener of this.listeners) listener(message);
  }

  onEvent(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  send(method, params = {}, sessionId) {
    if (this.closed) return Promise.reject(new Error('DevTools 连接已关闭'));
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      // 忽略
    }
  }
}

/* ---------- 浏览器启动 ---------- */

async function launchBrowser(edgePath) {
  const profileDir = join(tmpdir(), `req-desk-edge-${Date.now()}`);
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--window-size=1440,1100',
    `--user-data-dir=${profileDir}`,
    '--remote-debugging-port=0',
    'about:blank',
  ];
  if (process.env.HEADFUL === '1') {
    const index = args.indexOf('--headless=new');
    if (index >= 0) args.splice(index, 1);
  }
  const child = spawn(edgePath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`启动 Edge 超时。输出：${buffer.slice(0, 400)}`));
    }, 20000);
    child.stderr.on('data', (chunk) => {
      buffer += chunk.toString();
      const match = buffer.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Edge 启动后退出（exit ${code}）：${buffer.slice(0, 400)}`));
    });
  });
  return { child, wsUrl, profileDir };
}

/* ---------- 页面操作 ---------- */

function createPage(client, sessionId) {
  const send = (method, params = {}) => client.send(method, params, sessionId);
  return {
    send,
    async evaluate(expression, options = {}) {
      const response = await send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
        userGesture: options.userGesture === true,
      });
      if (response.exceptionDetails) {
        const text = response.exceptionDetails.exception?.description
          || response.exceptionDetails.text
          || '脚本执行失败';
        throw new Error(`页面脚本错误：${text}\n表达式：${expression.slice(0, 300)}`);
      }
      return response.result?.value;
    },
    async waitFor(expression, description, timeout = 8000) {
      const started = Date.now();
      let lastError = null;
      while (Date.now() - started < timeout) {
        try {
          if (await this.evaluate(`Boolean(${expression})`)) return true;
        } catch (error) {
          lastError = error;
        }
        await new Promise((done) => setTimeout(done, 120));
      }
      throw new Error(`等待超时：${description}${lastError ? `（最后错误：${lastError.message}）` : ''}`);
    },
    async clickText(text, selector = 'button,a') {
      const clicked = await this.evaluate(`(() => {
        const nodes = [...document.querySelectorAll(${JSON.stringify(selector)})];
        const target = nodes.find((node) => node.textContent.replace(/\\s+/g, ' ').trim().includes(${JSON.stringify(text)}) && !node.disabled);
        if (!target) return false;
        target.scrollIntoView({ block: 'center' });
        target.click();
        return true;
      })()`);
      if (!clicked) throw new Error(`找不到可点击的元素：${text}`);
    },
    async screenshot(name) {
      const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      await mkdir(SCREENSHOT_DIR, { recursive: true });
      const path = join(SCREENSHOT_DIR, name);
      await writeFile(path, Buffer.from(data, 'base64'));
      return path;
    },
  };
}

function assert(condition, message) {
  if (!condition) throw new Error(`断言失败：${message}`);
}

/* ---------- 主流程 ---------- */

let server;
let browserProcess;
let client;
let profileDir;
let failures = 0;

async function main() {
  const edgePath = findBrowser();
  server = await startServer({ port: 0 });
  console.log(`静态服务器：${server.url}`);
  const launched = await launchBrowser(edgePath);
  browserProcess = launched.child;
  profileDir = launched.profileDir;
  client = await CDP.connect(launched.wsUrl);

  const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true });
  const page = createPage(client, sessionId);

  const consoleErrors = [];
  const pageErrors = [];
  const requests = [];
  client.onEvent((message) => {
    if (message.sessionId !== sessionId && message.method !== 'Target.attachedToTarget') return;
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      consoleErrors.push(message.params.args.map((arg) => arg.value ?? arg.description ?? '').join(' '));
    }
    if (message.method === 'Runtime.exceptionThrown') {
      pageErrors.push(message.params.exceptionDetails?.exception?.description || message.params.exceptionDetails?.text);
    }
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      consoleErrors.push(message.params.entry.text);
    }
    if (message.method === 'Network.requestWillBeSent') {
      requests.push(message.params.request.url);
    }
  });

  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Log.enable');
  await page.send('Network.enable');

  const downloadDir = join(tmpdir(), `req-desk-download-${Date.now()}`);
  await mkdir(downloadDir, { recursive: true });
  await client.send('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: downloadDir,
    eventsEnabled: true,
  });

  try {
    // 1. 首页
    await page.send('Page.navigate', { url: server.url });
    await page.waitFor('document.querySelector("#view .home-hero")', '首页渲染');
    const homeText = await page.evaluate('document.body.innerText');
    assert(homeText.includes('加载示例'), '首页应有“加载示例”');
    assert(homeText.includes('不代写'), '首页应说明不代写');
    assert(homeText.includes('不打分'), '首页应说明不打分');
    assert(/不用 API Key|无需 API Key|不用注册|无需注册/.test(homeText), '首页应说明免 Key/免注册');
    // 等入场动画结束再截图，否则截图会停在 opacity:0 的第一帧。
    await new Promise((done) => setTimeout(done, 1500));
    const homeShot = await page.screenshot('01-home.png');
    console.log(`✓ 首页：${homeShot}`);

    // 1.1 窄屏不出现横向溢出：820px 平板 + 390px 手机
    for (const width of [820, 390]) {
      await page.send('Emulation.setDeviceMetricsOverride', {
        width, height: width === 390 ? 844 : 1000, deviceScaleFactor: 1, mobile: width === 390,
      });
      await new Promise((done) => setTimeout(done, 250));
      const narrow = await page.evaluate(`(() => ({
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        title: document.querySelector('.home-hero h1')?.innerText || '',
        visibleRows: [...document.querySelectorAll('.preview-row')]
          .filter((node) => getComputedStyle(node).display !== 'none').length,
        floatingCards: [...document.querySelectorAll('.requirement-float, .match-float')]
          .filter((node) => getComputedStyle(node).display !== 'none').length,
        previewBottom: document.querySelector('.preview-card')?.getBoundingClientRect().bottom || 0,
      }))()`);
      assert(narrow.overflow <= 1, `${width}px 宽度出现横向溢出 ${narrow.overflow}px`);
      assert(narrow.title.includes('对一遍'), '窄屏首页标题应正常显示');
      if (width === 390) {
        assert(narrow.visibleRows === 3, `手机演示应只显示 3 条结果，实际 ${narrow.visibleRows}`);
        assert(narrow.floatingCards === 0, '手机演示不应显示浮动卡');
        assert(narrow.previewBottom <= 844, '手机首屏应能看完整张对照演示卡');
        const narrowShot = await page.screenshot('05-narrow.png');
        console.log(`✓ 390px 手机首屏：3 条结果、完整演示卡、无横向溢出（${narrowShot}）`);
      }
    }
    await page.send('Emulation.clearDeviceMetricsOverride');

    // 1.2 减少动态效果：不留入场延迟，也不保留循环动画与平滑滚动。
    await page.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    const reduced = await page.evaluate(`(() => {
      const title = getComputedStyle(document.querySelector('.hero-title'));
      const spectrum = getComputedStyle(document.querySelector('.hero-spectrum'));
      return {
        titleAnimation: title.animationName,
        spectrumAnimation: spectrum.animationName,
        titleOpacity: title.opacity,
        scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior,
      };
    })()`);
    assert(reduced.titleAnimation === 'none' && reduced.spectrumAnimation === 'none', '减少动态效果时应关闭首屏动画');
    assert(reduced.titleOpacity === '1', '减少动态效果时内容应立即完整可见');
    assert(reduced.scrollBehavior === 'auto', '减少动态效果时应关闭平滑滚动');
    await page.send('Emulation.setEmulatedMedia', { features: [] });
    console.log('✓ 减少动态效果：无动画延迟、内容立即可见、关闭平滑滚动');

    // 2. 加载示例 → 工作台
    await page.clickText('加载示例');
    await page.waitFor('location.hash === "#/app" && document.querySelectorAll(".result-card").length > 0', '示例结果');
    const summary = await page.evaluate(`(() => {
      const cards = [...document.querySelectorAll('.result-card')];
      return {
        count: cards.length,
        titles: cards.map((card) => card.querySelector('.result-title')?.textContent || ''),
        statuses: cards.map((card) => card.querySelector('.status-pill')?.textContent || ''),
        stats: document.querySelector('.wb-stats')?.innerText || '',
      };
    })()`);
    assert(summary.count >= 8, `案例应拆出至少 8 条条款，实际 ${summary.count}`);
    console.log(`✓ 工作台：${summary.count} 条条款；${summary.stats.replace(/\n/g, ' / ')}`);

    const errorIndex = summary.titles.findIndex((title) => title.includes('误差分析'));
    assert(errorIndex >= 0, '应拆出“误差分析”条款');
    assert(summary.statuses[errorIndex] === '暂未见对应段落', `“误差分析”应为暂无，实际 ${summary.statuses[errorIndex]}`);
    console.log('✓ 漏项案例：误差分析 → 暂未见对应段落（没有被写成已覆盖）');

    // 规则给出的第一屏结论：先点名缺哪几条，不留到用户逐条翻。
    const firstVerdict = await page.evaluate('document.querySelector(".verdict")?.innerText || ""');
    assert(firstVerdict.includes('可能漏了 2 条'), `结论区应直接说缺几条，实际：${firstVerdict.slice(0, 80)}`);
    assert(firstVerdict.includes('误差分析'), '结论区应列出缺失条款名');
    assert(firstVerdict.includes('有效数字'), '结论区应提示“基本覆盖但缺细节”的具体项');
    // 截图要把结论卡完整露出来：避开顶部吸顶的页头与统计条。
    await page.evaluate(`(() => {
      const verdict = document.querySelector('.verdict');
      const header = document.querySelector('.site-header');
      const stats = document.querySelector('.wb-stats');
      const offset = (header?.offsetHeight || 0) + (stats?.offsetHeight || 0) + 12;
      window.scrollTo({ top: verdict.getBoundingClientRect().top + window.scrollY - offset, behavior: 'instant' });
    })()`);
    await new Promise((done) => setTimeout(done, 250));
    const verdictShot = await page.screenshot('08-verdict.png');
    console.log(`✓ 结论区：首屏直接点名缺项与缺细节（${verdictShot}）`);

    // 2.0 截图取景：工具栏与标题同一行，回到页顶取完整的工作台头部。
    await page.evaluate('window.scrollTo(0, 0)');
    await new Promise((done) => setTimeout(done, 250));
    const workbenchShot = await page.screenshot('02-workbench.png');
    console.log(`✓ 工作台截图：${workbenchShot}`);

    // 2.1 结果区单独截一张，方便文档里展示“条款卡 + 状态 + 证据”。
    await page.evaluate('document.querySelector(".results-panel")?.scrollIntoView({ block: "start", behavior: "instant" })');
    await new Promise((done) => setTimeout(done, 350));
    const resultsShot = await page.screenshot('06-results.png');
    console.log(`✓ 结果区截图：${resultsShot}`);

    // 2.2 同一屏的 390px 手机结果视图，供作品帖展示移动端。
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
    });
    await page.evaluate(`(() => {
      const panel = document.querySelector('.results-panel');
      const header = document.querySelector('.site-header');
      if (!panel) return;
      window.scrollTo({ top: panel.getBoundingClientRect().top + window.scrollY - (header?.offsetHeight || 0) - 10, behavior: 'instant' });
    })()`);
    await new Promise((done) => setTimeout(done, 350));
    const mobileResultsShot = await page.screenshot('09-mobile-results.png');
    await page.send('Emulation.clearDeviceMetricsOverride');
    await new Promise((done) => setTimeout(done, 250));
    console.log(`✓ 手机结果截图：${mobileResultsShot}`);

    // 3. 把“误差分析”改成“可能已覆盖”，并手动指定段落
    const cardSelector = `.result-card[data-result-id="${await page.evaluate(`(() => {
      const card = [...document.querySelectorAll('.result-card')].find((item) => item.querySelector('.result-title')?.textContent.includes('误差分析'));
      return card?.dataset.resultId || '';
    })()`)}"]`;
    await page.evaluate(`(() => {
      const card = document.querySelector(${JSON.stringify(cardSelector)});
      card.querySelector('[data-action="status"][data-status="covered"]').click();
    })()`);
    await page.waitFor(`document.querySelector(${JSON.stringify(cardSelector)}).querySelector('.status-pill').textContent === '可能已覆盖'`, '状态改为可能已覆盖');

    await page.evaluate(`document.querySelector(${JSON.stringify(cardSelector)}).querySelector('[data-action="pick-paragraph"]').click()`);
    await page.waitFor('document.querySelector(".app-dialog")', '段落选择弹层');
    await page.evaluate(`(() => {
      const dialog = document.querySelector('.app-dialog');
      const input = dialog.querySelector('.picker-item input[type="checkbox"]');
      if (input) input.click();
    })()`);
    await page.clickText('保存选择');
    await page.waitFor('!document.querySelector(".app-dialog")', '段落弹层关闭');
    await page.waitFor(`document.querySelector(${JSON.stringify(cardSelector)}).querySelectorAll('.evidence-item').length > 0`, '证据段落出现');
    console.log('✓ 手选段落：证据段落已出现在条款卡上');

    // 4. 可选的“这条我确认过”标记：只是标注，不再作为下载前置条件
    await page.evaluate(`document.querySelector(${JSON.stringify(cardSelector)}).querySelector('input[data-action="review"]').click()`);
    await page.waitFor(`document.querySelector(${JSON.stringify(cardSelector)}).querySelector('input[data-action="review"]').checked === true`, '核对状态');

    // 5. 结论区：改过状态后仍先回答“缺什么”，提交前自查单独成组
    const verdictText = await page.evaluate('document.querySelector(".verdict")?.innerText || ""');
    assert(verdictText.includes('可能漏了'), `结论区应直接说缺几条，实际：${verdictText.slice(0, 80)}`);
    assert(verdictText.includes('字数要求'), '结论区应列出剩余缺失条款名');
    assert(verdictText.includes('有效数字'), '结论区应保留“基本覆盖但缺细节”的提示');
    const selfCheckCount = await page.evaluate("document.querySelectorAll('details.selfcheck-group').length");
    assert(selfCheckCount > 0, '格式/提交类条款应单独放在「提交前自查」分组里');
    console.log('✓ 结论区：改判后仍列出剩余缺项，提交前自查单独成组');

    // 6. 一键下载清单：不需要先逐条勾选
    await page.evaluate("document.querySelector('.wb-stat-cta').click()");
    const downloadDeadline = Date.now() + 8000;
    let checklist = [];
    while (Date.now() < downloadDeadline) {
      checklist = (await readdir(downloadDir)).filter((file) => file.endsWith('.md'));
      if (checklist.length) break;
      await new Promise((done) => setTimeout(done, 150));
    }
    assert(checklist.length > 0, '点「下载缺项清单」应直接下载，不应弹出核对关卡');
    const checklistText = readFileSync(join(downloadDir, checklist[0]), 'utf8');
    assert(checklistText.includes('误差分析'), '下载的清单应包含缺项');
    assert(checklistText.includes('未核对'), '未标记核对的条目应在清单里注明');
    assert(checklistText.includes('提交前自查'), '清单应包含提交前自查分组');
    console.log(`✓ 下载：不需要逐条核对，清单直接下载（${checklist[0]}）`);

    // 7. 预览清单
    await page.evaluate("[...document.querySelectorAll('.verdict-actions button')].find((b) => b.textContent.trim() === '预览清单').click()");
    await page.waitFor('location.hash === "#/export" && document.querySelector(".report-preview .report")', '对照清单预览页');

    // 截图前回到页首，确认清单页不在主导航里高亮。
    await page.evaluate('window.scrollTo(0, 0)');
    await new Promise((done) => setTimeout(done, 150));
    const navState = await page.evaluate(`(() => ({
      hash: location.hash,
      active: document.querySelector('.site-nav a.is-active')?.dataset.nav || '',
      headTop: document.querySelector('.export-head')?.getBoundingClientRect().top ?? -1,
      scrollY: window.scrollY,
    }))()`);
    assert(navState.hash === '#/export', `清单页 hash 应正确，实际：${navState.hash}`);
    assert(navState.active === '', `清单页不应在主导航里高亮，实际：${navState.active}（${JSON.stringify(navState)}）`);
    assert(navState.headTop >= 0 && navState.headTop < 200, `清单页标题应回到视口顶部，实际 top=${navState.headTop}`);

    const reportText = await page.evaluate('document.querySelector(".report-preview").innerText');
    assert(reportText.includes('误差分析'), '清单应包含误差分析');
    assert(reportText.includes('可能已覆盖'), '清单应反映手动改成的“可能已覆盖”');
    assert(reportText.includes('不是评分') && reportText.includes('不是代写'), '清单应再次声明不是评分、不是代写');
    assert(reportText.includes('未核对'), '未标记核对的条目应注明');
    assert(reportText.includes('提交前自查'), '清单应有提交前自查分组');

    const reportColors = await page.evaluate(`(() => {
      const bg = (selector) => getComputedStyle(document.querySelector(selector)).backgroundColor;
      const border = (selector) => getComputedStyle(document.querySelector(selector)).borderLeftColor;
      return {
        badgeMissing: bg('.report-preview .report .badge.missing'),
        badgePending: bg('.report-preview .report .badge.pending'),
        chipMissing: bg('.report-preview .report .chip.missing'),
        chipPending: bg('.report-preview .report .chip.pending'),
        groupMissing: border('.report-preview .report section.missing h2'),
        groupPending: border('.report-preview .report section.pending h2'),
      };
    })()`);
    assert(reportColors.badgeMissing !== reportColors.badgePending, '报告状态徽标应有不同底色');
    assert(reportColors.chipMissing !== reportColors.chipPending, '报告概览标签应有不同底色');
    assert(reportColors.groupMissing !== reportColors.groupPending, '报告分组标题应带状态色');
    console.log('✓ 导出预览：状态徽标、概览标签与分组标题都有语义色');

    const exportShot = await page.screenshot('03-export.png');
    console.log(`✓ 导出页截图：${exportShot}`);

    // 6. 打印媒体：导航与按钮应隐藏，只留报告
    await page.send('Emulation.setEmulatedMedia', { media: 'print' });
    const printStyles = await page.evaluate(`(() => {
      const display = (selector) => {
        const node = document.querySelector(selector);
        return node ? getComputedStyle(node).display : 'missing';
      };
      return {
        header: display('.site-header'),
        toolbar: display('.export-toolbar'),
        footer: display('.site-footer'),
        meta: display('.export-meta-line'),
        report: display('.report-preview'),
      };
    })()`);
    assert(printStyles.header === 'none', '打印时上导航应隐藏');
    assert(printStyles.toolbar === 'none', '打印时导出工具栏应隐藏');
    assert(printStyles.footer === 'none', '打印时页脚应隐藏');
    assert(printStyles.meta === 'none', '打印时统计条应隐藏');
    assert(printStyles.report !== 'none', '打印时报告应保留');
    const printShot = await page.screenshot('04-print.png');
    await page.send('Emulation.setEmulatedMedia', { media: 'screen' });
    console.log(`✓ 打印样式：只保留报告（${printShot}）`);

    // 7. 下载 Markdown
    await page.clickText('下载 Markdown');
    const deadline = Date.now() + 8000;
    let downloaded = [];
    while (Date.now() < deadline) {
      downloaded = (await readdir(downloadDir)).filter((file) => file.endsWith('.md'));
      if (downloaded.length) break;
      await new Promise((done) => setTimeout(done, 150));
    }
    assert(downloaded.length > 0, '应下载出一个 Markdown 报告');
    console.log(`✓ 下载：${downloaded[0]}`);

    // 8. 刷新后本地状态仍在
    await page.send('Page.reload', { ignoreCache: true });
    await page.waitFor('location.hash === "#/export" && document.querySelector(".report-preview")', '刷新后导出页');
    const afterReload = await page.evaluate('document.querySelector(".report-preview").innerText');
    assert(afterReload.includes('误差分析'), '刷新后报告仍有该条');
    await page.send('Page.navigate', { url: `${server.url}#/app` });
    await page.waitFor('document.querySelectorAll(".result-card").length > 0', '刷新后工作台');
    const restored = await page.evaluate(`(() => {
      const card = [...document.querySelectorAll('.result-card')].find((item) => item.querySelector('.result-title')?.textContent.includes('误差分析'));
      return { status: card?.querySelector('.status-pill')?.textContent, reviewed: Boolean(card?.querySelector('input[data-action="review"]')?.checked) };
    })()`);
    assert(restored.status === '可能已覆盖', `刷新后状态应保留，实际 ${restored.status}`);
    assert(restored.reviewed, '刷新后核对状态应保留');
    console.log('✓ 本地保存：刷新后状态与核对标记仍在');

    // 9. 空状态与“无法拆条款”的提示
    // 走页面自己的「清除本地数据」，避免 pagehide 补存把刚清掉的内容又写回去。
    await page.evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '清除本地数据').click()");
    await page.waitFor('document.querySelector(".app-dialog")', '清除数据弹层');
    await page.clickText('确认清除');
    await page.waitFor('location.hash === "#/"', '清除后回首页');
    await page.evaluate('location.hash = "#/app"');
    await page.waitFor('location.hash === "#/app" && document.querySelector(".empty-state")', '空工作台');
    await page.evaluate('window.scrollTo(0, 0)');
    await new Promise((done) => setTimeout(done, 250));
    const emptyShot = await page.screenshot('07-empty.png');
    console.log(`✓ 空工作台截图：${emptyShot}`);
    await page.evaluate('location.hash = "#/export"');
    await page.waitFor('document.body.innerText.includes("还没有可看的清单")', '空清单页');
    await page.evaluate('location.hash = "#/app"');
    await page.waitFor('document.querySelector("#requirement-input")', '空工作台编辑框');
    const setTextarea = `(selector, value) => {
      const textarea = document.querySelector(selector);
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(textarea, value);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }`;
    await page.evaluate(`(${setTextarea})('#requirement-input', '请完成作业。')`);
    await page.evaluate(`(${setTextarea})('#draft-input', '我写了一点。')`);
    await page.clickText('开始对照');
    await page.waitFor('document.querySelector(\'[data-warning="too-short"]\')', '要求太短提示');
    const shortReason = await page.evaluate('document.querySelector(\'[data-warning="too-short"]\').innerText');
    assert(shortReason.includes('太短'), '过短要求应说明原因');
    console.log('✓ 空状态：空导出页与“要求太短”都有可读原因');

    // 9.1 保守判断：草稿里的“还没做”不能被当成已覆盖
    await page.clickText('编辑要求');
    await page.waitFor('document.querySelector("#requirement-input")', '要求编辑框');
    await page.clickText('编辑草稿');
    await page.waitFor('document.querySelector("#draft-input")', '草稿编辑框');
    const guardedRequirement = '1. 实验目的与原理：用自己的话复述实验目的。\n2. 误差分析：分析主要误差来源（至少两类），说明对结果的影响。';
    const guardedDraft = '实验目的与原理\n本实验复述了实验目的。\n\n误差分析还没做';
    await page.evaluate(`(${setTextarea})('#requirement-input', ${JSON.stringify(guardedRequirement)})`);
    await page.evaluate(`(${setTextarea})('#draft-input', ${JSON.stringify(guardedDraft)})`);
    await page.clickText('开始对照');
    await page.waitFor('document.querySelectorAll(".result-card").length >= 2', '保守判断对照结果');
    const guarded = await page.evaluate(`(() => {
      const card = [...document.querySelectorAll('.result-card')].find((item) => item.querySelector('.result-title')?.textContent.includes('误差分析'));
      return card ? { status: card.querySelector('.status-pill')?.textContent, reason: card.querySelector('.result-reason')?.textContent || '' } : null;
    })()`);
    assert(guarded, '应拆出误差分析条款');
    assert(guarded.status === '待确认', `“误差分析还没做”应判待确认，实际 ${guarded.status}`);
    console.log('✓ 保守判断：草稿写“误差分析还没做”时不会判成可能已覆盖');

    // 9.2 本地文件转换：DOCX / PPTX / XLSX / PDF / CSV / HTML 全部在浏览器内转成文字。
    const fixtureCases = [
      { name: '实验报告要求.docx', kind: 'docx', expect: ['误差分析', '结论与展望'] },
      { name: '作业要求.pptx', kind: 'pptx', expect: ['PEST 分析', '波特五力'] },
      { name: '成绩表.xlsx', kind: 'xlsx', expect: ['张三', '88'] },
      { name: '课程论文草稿.pdf', kind: 'pdf', expect: ['Literature Review', 'Conclusion'] },
      { name: '要求.csv', kind: 'csv', expect: ['字数', '1200'] },
      { name: '说明.html', kind: 'html', expect: ['请在周五前提交', '作业说明'] },
    ];
    for (const item of fixtureCases) {
      const base64 = readFileSync(join(FIXTURE_DIR, item.name)).toString('base64');
      const converted = await page.evaluate(`(async () => {
        const { convertFileToText } = await import('/assets/js/features/file-convert.js');
        const binary = atob(${JSON.stringify(base64)});
        const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
        const file = new File([bytes], ${JSON.stringify(item.name)});
        const result = await convertFileToText(file);
        return { kind: result.kind, text: result.text, warnings: result.warnings };
      })()`);
      assert(converted.kind === item.kind, `${item.name} 应识别为 ${item.kind}，实际 ${converted.kind}`);
      for (const expected of item.expect) {
        assert(converted.text.includes(expected), `${item.name} 提取结果应包含「${expected}」，实际：${converted.text.slice(0, 120)}`);
      }
      if (item.kind === 'html') {
        assert(!converted.text.includes('不应出现'), 'HTML 里的脚本不应被提取');
      }
    }
    console.log('✓ 文件转换：DOCX / PPTX / XLSX / PDF / CSV / HTML 都在浏览器内提取成功');

    // 9.3 真实导入按钮：走系统文件选择器（CDP 拦截），把 DOCX 读进左栏。
    await page.clickText('编辑要求');
    await page.waitFor('document.querySelector("#requirement-input")', '左栏切到编辑态');
    await page.send('DOM.enable');
    await page.send('Page.setInterceptFileChooserDialog', { enabled: true });
    const chooserPromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('等待文件选择器超时')), 5000);
      const off = client.onEvent((message) => {
        if (message.sessionId === sessionId && message.method === 'Page.fileChooserOpened') {
          clearTimeout(timer);
          off();
          resolve(message.params);
        }
      });
    });
    await page.evaluate(`(() => {
      const pane = document.querySelectorAll('.pane')[0];
      const button = [...pane.querySelectorAll('button')].find((node) => node.textContent.includes('打开文件'));
      if (!button) throw new Error('左栏找不到“打开文件”按钮');
      button.click();
    })()`, { userGesture: true });
    const chooser = await chooserPromise;
    await page.send('DOM.setFileInputFiles', {
      files: [join(FIXTURE_DIR, '实验报告要求.docx')],
      backendNodeId: chooser.backendNodeId,
    });
    await page.waitFor(
      'document.querySelector("#requirement-input")?.value.includes("误差分析")',
      'DOCX 导入左栏',
      15000,
    );
    const imported = await page.evaluate('document.querySelector("#requirement-input").value');
    assert(imported.includes('实验目的与原理'), '导入后左栏应出现 DOCX 正文');
    await page.send('Page.setInterceptFileChooserDialog', { enabled: false });
    console.log('✓ 真实导入：点“打开文件”选 DOCX，正文进入要求栏（未上传）');

    // 10. 控制台与网络
    assert(!pageErrors.length, `页面不应有未捕获异常：${pageErrors.join(' | ')}`);
    assert(!consoleErrors.length, `控制台不应有 error：${consoleErrors.join(' | ')}`);
    const external = requests.filter((url) => !url.startsWith(server.url) && !url.startsWith('data:') && !url.startsWith('blob:'));
    assert(external.length === 0, `不应请求外部地址：${external.join(', ')}`);
    console.log('✓ 控制台无错误；网络请求全部指向本地静态服务器');
  } catch (error) {
    failures += 1;
    console.error(`\n✗ ${error.message}`);
    if (pageErrors.length) console.error('未捕获异常：', pageErrors.join('\n'));
    if (consoleErrors.length) console.error('控制台错误：', consoleErrors.join('\n'));
    console.error('已请求地址：', requests.slice(0, 20).join('\n'));
    try {
      const failureShot = await page.screenshot('99-failure.png');
      console.error(`失败截图：${failureShot}`);
    } catch {
      // 截图失败不覆盖原始错误
    }
  } finally {
    try {
      await client?.send('Browser.close');
    } catch {
      // 忽略
    }
    client?.close();
    browserProcess?.kill();
    await server?.close();
    if (profileDir) await rm(profileDir, { recursive: true, force: true }).catch(() => {});
    await rm(downloadDir, { recursive: true, force: true }).catch(() => {});
  }

  if (failures) {
    console.error('\n浏览器验收未通过。');
    process.exit(1);
  }
  console.log('\n浏览器验收全部通过。');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
