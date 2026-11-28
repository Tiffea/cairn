const graphShowDoneEl = document.getElementById("graph-show-done");
const milestoneListEl = document.getElementById("milestone-list");
const graphPanelEl = document.getElementById("graph-panel");
const panelBodyEl = document.getElementById("panel-body");
const graphCollapsed = new Set(loadSet("graphCollapsed"));
// «Показать сделанные» у отдельной ветки больше не включается из меню; старые пометки сбрасываются
const branchShowDone = new Set();
saveSet("graphBranchDone", branchShowDone);
const LEVEL_MS = 120;
const GLOW = [1, 0.2, 0.08, 0.05, 0.02, 0.01];
const GLOW_MS = 250;
const BREATH_SPEED = 0.0004;
const BREATH_FORCE = 0.022;
const FAN_RADIUS = 55;
const GROWTH_LIMIT = 50;
const TASK_MAX_SIZE = 16;
const MILESTONE_MAX_SIZE = 22;
const SETTLE_MAX_VELOCITY = 0.35;
const SETTLE_MS = 4000;
// Трение: обычное и при «остывании» в конце разлёта (выше — узлы быстрее теряют скорость и встают)
const IDLE_DAMPING = 0.7;
const COOL_DAMPING = 0.75;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
let breathing = !reducedMotion;
let prevStatus = null;
let lingering = new Set();
const GLOW_LEVEL_DELAY = 40;
const DIM_OPACITY = 0.12;
let edgeWidth = 0.8;
const ZOOM_SENSITIVITY = 0.01;
const ZOOM_EASE = 0.25;
const ZOOM_MIN = 0.1;
const ZOOM_MAX = 4;
let graphFilterId = null;
let panelPinned = false;
const LABEL_CHOICES = [1, 2, 3, Infinity];
const SHORT_NAME_LENGTH = 20;
let shortNames = false;
let labelLevels = Infinity;
let heights = new Map();

// Общие настройки: точки, тонкие прямые линии, подсветка при наведении
// Подписи мельче LABEL_HIDE_PX на экране не рисуются (прочитать их всё равно нельзя, а текст — самое дорогое
// в отрисовке); vis сам плавно гасит подпись между LABEL_HIDE_PX и LABEL_HIDE_PX + 1
const LABEL_HIDE_PX = 6;
const BASE_OPTIONS = {
  nodes: { shape: "dot", borderWidth: 0, borderWidthSelected: 2, font: { size: 11, face: "-apple-system, sans-serif" },
           scaling: { label: { drawThreshold: LABEL_HIDE_PX + 1 } } },
  edges: { width: 0.8, smooth: false },
  interaction: { hover: true },
};

// Общий граф: свободная раскладка, упругая физика («резинка»)
const GRAPH_OPTIONS = {
  ...BASE_OPTIONS,
  physics: {
    solver: "forceAtlas2Based",
    forceAtlas2Based: { gravitationalConstant: -90, springLength: 110, springConstant: 0.12, damping: IDLE_DAMPING, avoidOverlap: 0.5 },
    // Постоянный шаг: при медленных кадрах (сдвиг, зум) vis иначе увеличивал шаг — узлы двигались рывками
    adaptiveTimestep: false,
    timestep: 0.5,
    stabilization: { iterations: 200 },
  },
};

// Вид графа: контейнер, настройки и его собственные данные vis
function createGraphView(el, options) {
  return { effects: [], effectFrame: null, baseSizes: new Map(), el, options, network: null, nodes: null, edges: null, tasks: new Map(),
           depths: new Map(), baseColors: new Map(),
           glowNow: new Map(), glowAnim: new Map(), glowStart: 0, glowFrame: null, edgeBase: new Map(),
           zoom: { target: null, anchorDom: null, anchorCanvas: null, frame: null }, needsFit: true, animation: 0 };
}

const graphView = createGraphView(document.getElementById("graph"), GRAPH_OPTIONS);

// Создать сеть vis при первом показе вида (библиотека грузится только сейчас)
async function ensureNetwork(view) {
  if (view.network) return;
  await loadAsset("/static/vendor/vis-network/vis-network.min.js");
  view.nodes = new vis.DataSet();
  view.edges = new vis.DataSet();
  view.network = new vis.Network(view.el, { nodes: view.nodes, edges: view.edges }, view.options);
  applyEdgeWidth(view);
  applyRepulsion(view);
  applyLabelScale(view);
  applyIdlePhysics(view);
  view.network.on("afterDrawing", (ctx) => drawMilestoneLabels(view, ctx));
  view.network.on("click", (params) => onGraphClick(view, params));
  // Двойной клик по узлу — открыть задачу в редакторе
  view.network.on("doubleClick", (params) => {
    clearTimeout(graphClickTimer);
    closeGraphAdd();
    const task = params.nodes.length ? view.tasks.get(params.nodes[0]) : null;
    if (task) openEditor(task);
  });
  // Правый клик по узлу — меню задачи (оценка, приоритет, срок, канбан)
  // (на телефоне — долгое нажатие на узел)
  const nodeMenu = (params) => {
    const id = view.network.getNodeAt(params.pointer.DOM);
    if (id === undefined) return;
    const rect = view.el.getBoundingClientRect();
    openTaskMenu(id, rect.left + params.pointer.DOM.x, rect.top + params.pointer.DOM.y,
                 [{ label: t("⤢ Показать отдельно"), run: () => showSeparately(view, id) },
                  // в список — к этой задаче, как из истории и поиска
                  { label: t("☰ Показать в списке"), run: () => { location.hash = `#/list/${id}`; } }]);
  };
  view.network.on("oncontext", (params) => { params.event.preventDefault(); nodeMenu(params); });
  view.network.on("hold", nodeMenu);
  view.network.on("dragStart", (params) => {
    closeGraphMenu(); closeGraphAdd();
    draggingNode = params.nodes.length > 0;
    markInteraction(!draggingNode);
  });
  view.network.on("dragging", () => markInteraction(!draggingNode));
  view.network.on("dragEnd", () => { markInteraction(!draggingNode); draggingNode = false; });
  view.network.on("zoom", () => { closeGraphMenu(); markInteraction(true); });
  // Курсор на узле — граф замирает (физика и дыхание на паузе), чтобы по задаче было легко попасть
  view.network.on("hoverNode", ({ node }) => {
    glowBranch(view, node); showFullName(view, node);
    view.hovering = true;
    if (!view.unfolding) view.network.stopSimulation(false);
  });
  view.network.on("blurNode", () => { glowBranch(view, null); showFullName(view, null); view.hovering = false; });
  // курсор ушёл с графа (или его накрыл редактор) — vis не всегда шлёт blurNode, снимаем паузу сами
  view.el.addEventListener("pointerleave", () => { view.hovering = false; });
  view.el.addEventListener("wheel", (event) => onWheel(view, event), { passive: false, capture: true });
  view.el.addEventListener("gesturestart", (event) => onGesture(view, event, true));
  view.el.addEventListener("gesturechange", (event) => onGesture(view, event, false));
}

// Точка курсора внутри графа
function pointerIn(view, event) {
  const rect = view.el.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

// Колесо/тачпад: щипок (приходит с ctrlKey) — плавный зум к курсору; два пальца — сдвиг
function onWheel(view, event) {
  event.preventDefault();
  event.stopPropagation();
  closeGraphMenu();
  markInteraction(true);
  if (event.ctrlKey || event.metaKey) {
    const factor = Math.exp(-event.deltaY * ZOOM_SENSITIVITY);
    zoomTo(view, (view.zoom.target ?? view.network.getScale()) * factor, pointerIn(view, event));
    return;
  }
  stopZoom(view);
  const scale = view.network.getScale();
  const pos = view.network.getViewPosition();
  view.network.moveTo({ position: { x: pos.x + event.deltaX / scale, y: pos.y + event.deltaY / scale } });
}

// Safari: щипок приходит отдельными gesture-событиями с готовым множителем scale
function onGesture(view, event, start) {
  event.preventDefault();
  if (start) view.zoom.gestureBase = view.network.getScale();
  zoomTo(view, view.zoom.gestureBase * event.scale, pointerIn(view, event));
}

// Задать целевой масштаб и точку, которая должна остаться под курсором
function zoomTo(view, target, anchorDom) {
  markInteraction(true);
  view.zoom.target = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, target));
  view.zoom.anchorDom = anchorDom;
  view.zoom.anchorCanvas = view.network.DOMtoCanvas(anchorDom);
  if (!view.zoom.frame) view.zoom.frame = requestAnimationFrame(() => zoomStep(view));
}

// Кадр зума: масштаб догоняет цель на четверть разницы, точка под курсором стоит на месте
function zoomStep(view) {
  const { target, anchorDom, anchorCanvas } = view.zoom;
  const current = view.network.getScale();
  const done = Math.abs(target - current) / target < 0.002;
  const scale = done ? target : current + (target - current) * ZOOM_EASE;
  const center = { x: view.el.clientWidth / 2, y: view.el.clientHeight / 2 };
  view.network.moveTo({
    scale,
    position: { x: anchorCanvas.x - (anchorDom.x - center.x) / scale,
                y: anchorCanvas.y - (anchorDom.y - center.y) / scale },
  });
  if (done) stopZoom(view);
  else view.zoom.frame = requestAnimationFrame(() => zoomStep(view));
}

// Остановить зум (например, когда начался сдвиг)
function stopZoom(view) {
  if (view.zoom.frame) cancelAnimationFrame(view.zoom.frame);
  view.zoom.frame = null;
  view.zoom.target = null;
}

// Смешать два цвета #rrggbb: t=0 — первый, t=1 — второй
function mixColor(a, b, t) {
  const parse = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [x, y] = [parse(a), parse(b)];
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

// Цвет точки целиком: обычный, при наведении и при выделении — один и тот же
function solidColor(color) {
  return { background: color, border: color, hover: { background: color, border: color },
           highlight: { background: color, border: cssVar("--fill") } };
}

// Наведение: ветка вниз зеленеет (узел 100%, дети 20%, дальше 8, 5, 2, 1), всё остальное затухает; null — вернуть как было
function glowBranch(view, rootId) {
  if (!view.network) return;
  const target = new Map();
  const levels = new Map();
  const walk = (task, level) => {
    if (!view.tasks.has(task.id)) return;
    target.set(task.id, GLOW[Math.min(level, GLOW.length - 1)]);
    levels.set(task.id, level);
    task.children.forEach((child) => walk(child, level + 1));
  };
  const root = rootId === null ? null : view.tasks.get(rootId);
  if (root) walk(root, 0);
  const dimming = target.size > 0;

  // Каждый узел плавно идёт к новой зелёности (g) и яркости (a); в ветке — с задержкой по уровню
  view.glowAnim = new Map();
  for (const id of view.nodes.getIds()) {
    const from = view.glowNow.get(id) ?? { g: 0, a: 1 };
    const to = { g: target.get(id) ?? 0, a: !dimming || target.has(id) ? 1 : DIM_OPACITY };
    const delay = levels.has(id) ? levels.get(id) * GLOW_LEVEL_DELAY : 0;
    view.glowAnim.set(id, { from, to, delay });
  }
  view.glowStart = performance.now();
  if (!view.glowFrame) view.glowFrame = requestAnimationFrame(() => glowStep(view));
}

// Один кадр: цвет и яркость узлов (ease-out, у каждого своя задержка); связи гаснут вместе с концами
function glowStep(view) {
  const elapsed = performance.now() - view.glowStart;
  const moss = cssVar("--moss");
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(cssVar("--muted").slice(i, i + 2), 16));
  const nodeUpdates = [];
  let running = false;
  for (const [id, { from, to, delay }] of view.glowAnim) {
    const p = Math.min(1, Math.max(0, (elapsed - delay) / GLOW_MS));
    if (p < 1) running = true;
    const e = 1 - (1 - p) ** 3;
    const now = { g: from.g + (to.g - from.g) * e, a: from.a + (to.a - from.a) * e };
    view.glowNow.set(id, now);
    const base = view.baseColors.get(id);
    if (base && view.nodes.get(id)) {
      nodeUpdates.push({ id, color: solidColor(mixColor(base, moss, now.g)), opacity: now.a,
                         font: { color: `rgba(${r}, ${g}, ${b}, ${now.a})` } });
    }
  }
  view.nodes.update(nodeUpdates);
  const alpha = (id) => view.glowNow.get(id)?.a ?? 1;
  view.edges.update(view.edges.get().map((edge) => {
    const base = view.edgeBase.get(edge.id);
    return base ? { id: edge.id, color: { ...base, opacity: base.opacity * Math.min(alpha(edge.from), alpha(edge.to)) } } : null;
  }).filter(Boolean));
  view.glowFrame = running ? requestAnimationFrame(() => glowStep(view)) : null;
}

// Какие узлы видны от стартовых: законченные — если включены везде или в ветке; свёрнутые — без детей
function visibleTasks(starts) {
  const result = [];
  const walk = (task, depth, parentId, showDone, maxW) => {
    showDone = showDone || graphShowDoneEl.checked || branchShowDone.has(task.id);
    if (task.status === "done" && !showDone && !lingering.has(task.id)) return;
    result.push({ task, depth, parentId, maxW });
    if (graphCollapsed.has(task.id)) return;
    for (const child of task.children) walk(child, depth + 1, task.id, showDone, maxW);
  };
  for (const s of starts) walk(s.task, s.depth, null, false, s.maxW);
  return result;
}

// Найти задачу во всех деревьях: сама задача, её глубина и вес самого тяжёлого в milestone
function findTask(trees, id) {
  for (const tree of trees) {
    const maxW = maxWeight(tree);
    const stack = [[tree, 0]];
    while (stack.length) {
      const [task, depth] = stack.pop();
      if (task.id === id) return { task, depth, maxW };
      for (const child of task.children) stack.push([child, depth + 1]);
    }
  }
  return null;
}

// Путь от milestone до задачи: список задач
function findPath(trees, id) {
  const walk = (task, path) => {
    const next = [...path, task];
    if (task.id === id) return next;
    for (const child of task.children) {
      const found = walk(child, next);
      if (found) return found;
    }
    return null;
  };
  for (const tree of trees) {
    const found = walk(tree, []);
    if (found) return found;
  }
  return null;
}

// «Масса» узла: каждая задача внутри добавляет 0.5^(глубина-1) — дети 1, внуки 0.5, дальше меньше
function subtreeMass(task, depth = 1) {
  return task.children.reduce((sum, child) => sum + 0.5 ** (depth - 1) + subtreeMass(child, depth + 1), 0);
}

// Размер узла: от своего веса (у задач) плюс рост от подзадач внутри; масса считается до GROWTH_LIMIT,
// дальше не растёт; у milestone и у задач свои пределы
function nodeSize(task, look) {
  const growth = Math.sqrt(Math.min(subtreeMass(task), GROWTH_LIMIT));
  if (look.root) return Math.min(MILESTONE_MAX_SIZE, 10 + 1.7 * growth);
  return Math.min(TASK_MAX_SIZE, 3 + 5 * look.k + 1.3 * growth);
}

// Высота узла — сколько уровней под ним до самого дальнего листа (лист — 0)
function heightOf(task) {
  if (!heights.has(task.id)) {
    heights.set(task.id, task.children.length ? 1 + Math.max(...task.children.map(heightOf)) : 0);
  }
  return heights.get(task.id);
}

// Подпись узла: в режиме «сокращённые» длинное название обрезается до SHORT_NAME_LENGTH символов с «…»
function nodeLabel(task, hidden, full = false) {
  let title = task.title;
  if (shortNames && !full && title.length > SHORT_NAME_LENGTH) title = `${title.slice(0, SHORT_NAME_LENGTH).trimEnd()}…`;
  if (hidden) title = `${title} (+${hidden})`;
  // «Показать сроки»: второй строкой — сколько осталось (у открытых задач со сроком)
  // строка срока в <i> — рисуется своим (жёлтым) цветом, см. font.ital
  if (showDueOnGraph && task.due_date && task.status !== "done") title += `\n<i>${dueInDays(task.due_date)}</i>`;
  return title;
}

// Срок всегда в днях: «через 5 дней», «сегодня», «просрочено на 2 дня»
function dueInDays(iso) {
  const { days } = describeDue(iso);
  if (days === 0) return t("сегодня");
  const n = Math.abs(days);
  const word = `${n} ${plural(n, "день", "дня", "дней")}`;
  return t(days > 0 ? "через {n}" : "просрочено на {n}", { n: word });
}

// Наведение в режиме «сокращённые»: у узла под мышью — полное название, у остальных — как было
function showFullName(view, nodeId) {
  if (!shortNames) return;
  const updates = [];
  if (view.fullNameId != null && view.tasks.has(view.fullNameId)) {
    const task = view.tasks.get(view.fullNameId);
    const node = view.nodes.get(task.id);
    if (node && node.label) updates.push({ id: task.id, label: nodeLabel(task, collapsedCount(task)) });
  }
  view.fullNameId = nodeId;
  if (nodeId != null && view.tasks.has(nodeId)) {
    const task = view.tasks.get(nodeId);
    const node = view.nodes.get(nodeId);
    if (node && node.label) updates.push({ id: nodeId, label: nodeLabel(task, collapsedCount(task), true) });
  }
  view.nodes.update(updates);
}

// Сколько задач спрятано в свёрнутой ветке (0 — не свёрнута)
function collapsedCount(task) {
  return graphCollapsed.has(task.id) ? countNodes(task) - 1 : 0;
}

// Узел vis: светло-серый milestone, серые задачи, тёмно-зелёные законченные, размер по весу; у свёрнутых — «+N»
function toVisNode({ task, depth, maxW }) {
  const look = nodeLook(task, depth, maxW);
  const hidden = graphCollapsed.has(task.id) ? countNodes(task) - 1 : 0;
  const custom = progressRings;
  return {
    id: task.id,
    label: heightOf(task) < labelLevels ? nodeLabel(task, hidden) : "",
    size: nodeSize(task, look) * nodeScale,
    color: solidColor(look.color),
    font: { color: cssVar("--muted"), multi: "html", ital: { color: cssVar("--due-yellow"), mod: "" } },
    shape: custom ? "custom" : "dot",
    ctxRenderer: custom ? drawCustomNode : undefined,
  };
}

// Свой рисунок узла (тумблер «Прогресс»): точка, а у веток вокруг — дуга процента выполнения.
// Цвет и размер берутся из стиля узла, поэтому подсветка и вспышки работают как у обычных точек
let progressRings = false;
let renderColors = {};
function cacheRenderColors() {
  renderColors = { bg: cssVar("--bg"), bar: cssVar("--bar"), fill: cssVar("--fill"), dueYellow: cssVar("--due-yellow") };
}
// Одна функция на все узлы: задачу и настройки читает в момент отрисовки (vis не всегда заменяет функцию узла)
function drawCustomNode({ ctx, id, x, y, style, label }) {
  const task = graphView.tasks.get(id);
  const pct = progressRings && task?.children.length ? (task.percent ?? 0) / 100 : null;
  const r = Math.max(0.5, style.size);
  return {
    drawNode() {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.fillStyle = style.color;
      ctx.fill();
      if (pct !== null) {
        const track = Math.max(2.5, r * 0.22);
        const radius = r + track + 1.5;
        ctx.lineWidth = track;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, 2 * Math.PI);
        ctx.strokeStyle = renderColors.bar;
        ctx.stroke();
        if (pct > 0) {
          ctx.beginPath();
          ctx.arc(x, y, radius, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * pct);
          ctx.strokeStyle = renderColors.fill;
          ctx.lineCap = "round";
          ctx.stroke();
          ctx.lineCap = "butt";
        }
      }
    },
    // Подпись под узлом — как у обычных точек (размер и цвет из настроек шрифта узла)
    drawExternalLabel() {
      if (!label) return;
      const node = graphView.network?.body.nodes[id];
      const font = node?.options.font ?? {};
      const size = font.size ?? 11;
      if (size * (graphView.network?.getScale() ?? 1) < LABEL_HIDE_PX) return;
      ctx.font = `${size}px ${font.face ?? "-apple-system, sans-serif"}`;
      ctx.fillStyle = font.color ?? renderColors.bar;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      const top = y + r + (pct !== null ? r * 0.5 + 6 : 4);
      // строка в <i>…</i> — срок, жёлтым
      String(label).split("\n").forEach((line, i) => {
        const due = /^<i>(.*)<\/i>$/.exec(line);
        ctx.fillStyle = due ? renderColors.dueYellow : (font.color ?? renderColors.bar);
        ctx.fillText(due ? due[1] : line, x, top + i * size * 1.2);
      });
    },
    nodeDimensions: { width: 2 * r, height: 2 * r },
  };
}

// Отдалились так, что обычные подписи спрятаны, — названия milestones рисуются поверх постоянным экранным
// размером: по ним ориентируешься на общем виде (их немного, это дёшево)
function drawMilestoneLabels(view, ctx) {
  const scale = view.network.getScale();
  const fontSize = 11 * labelScale;
  if (fontSize * scale >= LABEL_HIDE_PX) return;
  const screenSize = 12;
  ctx.save();
  ctx.font = `600 ${screenSize / scale}px -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = cssVar("--text");
  for (const [id, depth] of view.depths) {
    if (depth !== 0) continue;
    const node = view.network.body.nodes[id];
    const task = view.tasks.get(id);
    if (!node || !task) continue;
    ctx.fillText(task.title, node.x, node.y + (node.options.size ?? 10) + 4 / scale);
  }
  ctx.restore();
}

// Связь с родителем: к законченной задаче — бледный пунктир
function toVisEdge({ task, parentId }) {
  const done = task.status === "done";
  return {
    id: `${parentId}-${task.id}`,
    from: parentId,
    to: task.id,
    dashes: done,
    color: { color: cssVar("--edge"), opacity: done ? 0.7 : 1,
             hover: cssVar("--fill"), highlight: cssVar("--fill") },
  };
}

// Посчитать новый состав вида и запомнить его задачи
function computeView(view, starts) {
  heights = new Map();
  const visible = visibleTasks(starts);
  view.tasks = new Map(visible.map((item) => [item.task.id, item.task]));
  const nodes = visible.map(toVisNode);
  view.baseColors = new Map(nodes.map((n) => [n.id, n.color.background]));
  view.baseSizes = new Map(nodes.map((n) => [n.id, n.size]));
  view.glowNow = new Map();
  view.glowAnim = new Map();
  const edges = visible.filter((item) => item.parentId !== null).map(toVisEdge);
  view.edgeBase = new Map(edges.map((e) => [e.id, e.color]));
  return { visible, nodes, edges };
}

// Привести DataSet к нужному составу: лишнее убрать, остальное обновить (позиции сохраняются)
function syncData(data, items) {
  const ids = new Set(items.map((item) => item.id));
  data.remove(data.getIds().filter((id) => !ids.has(id)));
  data.update(items);
}

// Новые узлы ставим в точку родителя — вырастают из него, а не появляются где попало
function placeNewNearParents(view, visible, nodes) {
  const parentOf = new Map(visible.map((item) => [item.task.id, item.parentId]));
  const fresh = nodes.filter((node) => !view.nodes.get(node.id));
  for (const [id, at] of fanPositions(view, fresh.map((n) => n.id), parentOf)) {
    Object.assign(fresh.find((n) => n.id === id), at);
  }
  if (fresh.length && !view.needsFit) settleSlowly(view);
}

// Где поставить новые узлы: веером рядом с родителем, на длине связи, в сторону «от дедушки»
function fanPositions(view, ids, parentOf) {
  const byParent = new Map();
  for (const id of ids) {
    const parentId = parentOf.get(id);
    if (parentId == null || !view.nodes.get(parentId)) continue;
    if (!byParent.has(parentId)) byParent.set(parentId, []);
    byParent.get(parentId).push(id);
  }
  const result = new Map();
  for (const [parentId, kids] of byParent) {
    const p = view.network.getPosition(parentId);
    const grand = parentOf.get(parentId);
    const g = grand != null && view.nodes.get(grand) ? view.network.getPosition(grand) : null;
    const base = g ? Math.atan2(p.y - g.y, p.x - g.x) : Math.random() * Math.PI * 2;
    const spread = Math.min(2.4, 0.45 * kids.length);
    kids.forEach((id, k) => {
      const angle = base + (kids.length > 1 ? (k / (kids.length - 1) - 0.5) * spread : 0);
      result.set(id, { x: p.x + Math.cos(angle) * FAN_RADIUS, y: p.y + Math.sin(angle) * FAN_RADIUS });
    });
  }
  return result;
}

// Пока новые узлы встают на место — скорость всех узлов ограничена: доплывают медленно, без рывка
// fast — для разворачивания ветки: узлы разлетаются быстро (предел 8, через 0,5 с снимается)
function settleSlowly(view, fast = false) {
  clearTimeout(view.settleTimer);
  let limit = fast ? 8 : SETTLE_MAX_VELOCITY;
  // minVelocity опускаем ниже предела, иначе физика сочтёт граф успокоившимся и заморозит узлы
  view.network.setOptions({ physics: { maxVelocity: limit, minVelocity: 0.02 } });
  // Через SETTLE_MS предел плавно растёт обратно до обычного — без рывка в момент снятия
  const relax = () => {
    limit = Math.min(50, limit * 1.35);
    view.network.setOptions({ physics: { maxVelocity: limit } });
    if (limit < 50) view.settleTimer = setTimeout(relax, 150);
    else applyIdlePhysics(view);
  };
  view.settleTimer = setTimeout(relax, fast ? 500 : SETTLE_MS);
}

// Перерисовать вид сразу; при первом наполнении — вписать в экран
function updateView(view, starts) {
  if (!view.network) return;
  view.animation++;
  const { visible, nodes, edges } = computeView(view, starts);
  view.depths = new Map(visible.map((item) => [item.task.id, item.depth]));
  placeNewNearParents(view, visible, nodes);
  syncData(view.nodes, nodes);
  syncData(view.edges, edges);
  // «Показать отдельно»: узлы ветки уже разложены — без разлёта, только мягко доезжают (скорость ограничена)
  if (view.needsFit && visible.length && view.calmSwitch) {
    view.needsFit = false;
    view.calmSwitch = false;
    // Ветка переносится в центр координат (физика тянет узлы к нулю — иначе тронутый узел «вспоминал»
    // старое место в общем графе и улетал), скорости обнуляются; камера сдвигается так же — на экране без скачка
    const bodies = view.network.body.nodes;
    const ids = view.network.body.nodeIndices;
    let cx = 0, cy = 0;
    for (const id of ids) { cx += bodies[id].x; cy += bodies[id].y; }
    cx /= ids.length; cy /= ids.length;
    const velocities = view.network.physics.physicsBody.velocities;
    for (const id of ids) {
      bodies[id].x -= cx;
      bodies[id].y -= cy;
      if (velocities[id]) { velocities[id].x = 0; velocities[id].y = 0; }
    }
    const camera = view.network.getViewPosition();
    view.network.moveTo({ position: { x: camera.x - cx, y: camera.y - cy }, scale: view.network.getScale() });
    lastPositions.clear();
    settleSlowly(view);
    return;
  }
  if (view.needsFit && visible.length) {
    view.needsFit = false;
    // Первое наполнение: узлы разлетаются на глазах; на это время «живой» режим выключен (обычный порог),
    // чтобы физика успокоилась, — тогда граф вписывается в экран (или подлетает к задаче) и «оживает»
    view.unfolding = true;
    const unfoldStart = performance.now();
    view.network.setOptions({ physics: { minVelocity: 0.75 } });
    const finish = () => {
      if (!view.unfolding) return;
      clearTimeout(view.coolTimer);
      view.unfolding = false;
      setDamping(view, IDLE_DAMPING);
      if (view.focusOnStable != null) focusNode(view, view.focusOnStable);
      // если за время разлёта обзор уже двигали или приближали — камеру не трогаем, без скачка
      else if (interactingUntil - 500 < unfoldStart) view.network.fit({ animation: { duration: 400 } });
      applyIdlePhysics(view);
    };
    view.network.once("stabilized", finish);
    // Остывание: 1,2 с узлы разлетаются свободно, потом трение растёт — большой граф встаёт за ~3 с,
    // а не дрейфует десяток секунд; через 3,5 с разлёт считается законченным в любом случае
    view.coolTimer = setTimeout(() => {
      setDamping(view, COOL_DAMPING);
      view.coolTimer = setTimeout(finish, 2300);
    }, 1200);
  }
}

// Разложить id по уровням: { глубина: [id, ...] } → массив групп в нужном порядке
function groupByDepth(ids, depthOf, deepestFirst) {
  const groups = new Map();
  for (const id of ids) {
    const depth = depthOf(id) ?? 0;
    if (!groups.has(depth)) groups.set(depth, []);
    groups.get(depth).push(id);
  }
  return [...groups.keys()].sort((a, b) => (deepestFirst ? b - a : a - b)).map((d) => groups.get(d));
}

// Перерисовать вид волной по уровням: исчезают с самых глубоких, появляются от родителя наружу
function updateViewAnimated(view, starts, fast = false) {
  if (!view.network) return;
  const run = ++view.animation;
  const oldDepths = view.depths;
  const { visible, nodes, edges } = computeView(view, starts);
  view.depths = new Map(visible.map((item) => [item.task.id, item.depth]));

  const current = new Set(view.nodes.getIds());
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edgeTo = new Map(edges.map((e) => [e.to, e]));
  const parentOf = new Map(visible.map((item) => [item.task.id, item.parentId]));
  view.nodes.update(nodes.filter((n) => current.has(n.id)));

  // Уровень исчезает целиком: сначала связи, потом точки
  const removeLevel = (ids) => () => {
    const gone = new Set(ids);
    view.edges.remove(view.edges.getIds({ filter: (e) => gone.has(e.to) || gone.has(e.from) }));
    view.nodes.remove(ids);
  };
  // Уровень появляется целиком, каждая точка — в позиции своего родителя
  const addLevel = (ids) => () => {
    const fan = fanPositions(view, ids, parentOf);
    view.nodes.add(ids.map((id) => ({ ...byId.get(id), ...(fan.get(id) ?? {}) })));
    settleSlowly(view, fast);
    view.edges.add(ids.filter((id) => edgeTo.has(id)).map((id) => edgeTo.get(id)));
  };

  const toRemove = [...current].filter((id) => !byId.has(id));
  const toAdd = visible.filter((item) => !current.has(item.task.id)).map((item) => item.task.id);
  const steps = [
    ...groupByDepth(toRemove, (id) => oldDepths.get(id), true).map(removeLevel),
    ...groupByDepth(toAdd, (id) => view.depths.get(id), false).map(addLevel),
  ];
  steps.forEach((step, i) => setTimeout(() => { if (view.animation === run) step(); }, i * LEVEL_MS));
}

// Старты общего графа: все milestones или один выбранный
// Старты графа: все milestones или одна задача (milestone или любая — «показать отдельно») со своей веткой
function graphStarts(trees) {
  if (graphFilterId !== null) {
    const found = findTask(trees, graphFilterId);
    return found ? [{ task: found.task, depth: 0, maxW: maxWeight(found.task) }] : [];
  }
  return trees.map((tree) => ({ task: tree, depth: 0, maxW: maxWeight(tree) }));
}

// Путь над графом, когда показана одна ветка: «Все › Milestone › … › Задача» — каждая часть ведёт на свой граф
const graphCrumbsEl = document.getElementById("graph-crumbs");
function renderGraphCrumbs() {
  if (graphFilterId === null || !findTask(currentTrees, graphFilterId)) return graphCrumbsEl.replaceChildren();
  // «← Общий граф» (и Esc) — назад ко всему графу с отъездом камеры; «Все» в пути — то же самое
  const back = el("button", "graph-back", t("← Общий граф"));
  back.title = t("Вернуться на общий граф (Esc)");
  back.addEventListener("click", () => backToWhole(graphView));
  const parts = crumbs(currentTrees, graphFilterId, t("Все"), "#/graph", (id) => `#/graph/${id}`);
  parts[0].addEventListener("click", (event) => { event.preventDefault(); backToWhole(graphView); });
  graphCrumbsEl.replaceChildren(back, ...parts);
}

// Назад на общий граф: камера отъезжает от ветки, экран гаснет, проявляется весь граф, вписанный в экран
function backToWhole(view) {
  if (!view.network) { location.hash = "#/graph"; return; }
  closeGraphAdd();
  markInteraction(true);
  view.network.moveTo({ scale: Math.max(ZOOM_MIN, view.network.getScale() * 0.2),
                        animation: { duration: 650, easingFunction: "easeInCubic" } });
  view.el.classList.add("graph-leaving");
  setTimeout(() => {
    location.hash = "#/graph";
    setTimeout(() => {
      view.network.fit({ animation: false });
      view.el.classList.remove("graph-leaving");
    }, 60);
  }, 660);
}

// Esc на отдельной ветке — назад на общий граф (если не открыты редактор, меню или окна)
window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || document.body.dataset.view !== "graph" || graphFilterId === null) return;
  if (!editorEl.hidden || !taskMenu.hidden || !graphAddEl.hidden || document.querySelector(".dialog-backdrop, .lightbox")) return;
  if (isTyping(event)) return;
  backToWhole(graphView);
});

// «Показать отдельно» с графа: камера наезжает на узел, экран гаснет, и проявляется граф одной этой ветки
function showSeparately(view, id) {
  if (!view.network || !view.nodes.get(id)) { location.hash = `#/graph/${id}`; return; }
  closeGraphAdd();
  markInteraction(true);
  const pos = view.network.getPositions([id])[id];
  view.network.moveTo({ position: pos, scale: Math.min(ZOOM_MAX, view.network.getScale() * 5),
                        animation: { duration: 650, easingFunction: "easeInCubic" } });
  view.el.classList.add("graph-leaving");
  // Узлы ветки остаются на своих местах (чужие убираются) — без резких перестроек; камера потом вписывает ветку
  view.calmSwitch = true;
  setTimeout(() => {
    location.hash = `#/graph/${id}`;
    // пока экран погашен — сразу вписать ветку, проявляется уже готовый вид
    setTimeout(() => {
      view.network.fit({ animation: false });
      view.el.classList.remove("graph-leaving");
    }, 60);
  }, 660);
}

// Хлебные крошки: «Начало › Milestone › … › Узел»; каждая часть — ссылка (href строит hrefFor)
function crumbs(trees, id, startText, startHref, hrefFor) {
  const path = findPath(trees, id);
  const link = (text, href) => {
    const a = el("a", "", text);
    a.href = href;
    return a;
  };
  const parts = [link(startText, startHref)];
  if (!path) parts.push(el("span", "current", t("Задача не найдена")));
  else path.forEach((task, i) => parts.push(i === path.length - 1
    ? el("span", "current", task.title)
    : link(task.title, hrefFor(task.id))));
  return parts.flatMap((part, i) => i ? [el("span", "sep", "›"), part] : [part]);
}

// Текущий граф (он один)
function activeView() {
  return graphView;
}

// Пункт панели: точка, название, процент; клик — показать на графе только его
function milestoneItem(title, percent, id) {
  const item = el("li");
  const selected = document.body.dataset.view === "graph" && graphFilterId === id;
  item.classList.toggle("selected", selected);
  item.append(el("span", "dot"), el("span", "", title), el("span", "pct", percent));
  item.addEventListener("click", () => { location.hash = id === null ? "#/graph" : `#/graph/${id}`; });
  return item;
}

// Список milestones в панели: «Все» и каждый; наведение выделяет ветку, «↗» — показать отдельно
function renderMilestones(trees) {
  const all = milestoneItem(t("Все"), "", null);
  all.querySelector(".dot").classList.add("all");
  const items = trees.map((tree) => {
    const item = milestoneItem(tree.title, formatPercent(tree.percent), tree.id);
    const open = el("button", "separate", "↗");
    open.title = t("Показать отдельно");
    open.addEventListener("click", (event) => {
      event.stopPropagation();
      location.hash = `#/list/${tree.id}`;
    });
    item.append(open);
    item.addEventListener("mouseenter", () => glowBranch(activeView(), tree.id));
    item.addEventListener("mouseleave", () => glowBranch(activeView(), null));
    return item;
  });
  milestoneListEl.replaceChildren(all, ...items);
}

// Обновить граф и панель
function refreshGraphs(trees = currentTrees) {
  cacheRenderColors();
  const changes = detectChanges(trees);
  // Только что закрытые задерживаются на графе на время вспышки, даже если закрытые скрыты
  if (changes.closed.length) {
    changes.closed.forEach((id) => lingering.add(id));
    setTimeout(() => {
      changes.closed.forEach((id) => lingering.delete(id));
      updateView(graphView, graphStarts(currentTrees));
    }, 1100);
  }
  updateView(graphView, graphStarts(trees));
  playChanges(graphView, changes);
  renderMilestones(trees);
  renderCollapsedNote(trees);
}

// Что изменилось с прошлой перерисовки: новые задачи и только что закрытые (при первой — ничего)
function detectChanges(trees) {
  const status = new Map();
  const parentOf = new Map();
  const walk = (task, parentId) => {
    status.set(task.id, task.status);
    parentOf.set(task.id, parentId);
    task.children.forEach((child) => walk(child, task.id));
  };
  trees.forEach((tree) => walk(tree, null));
  const changes = { added: [], closed: [], parentOf };
  if (prevStatus) {
    for (const [id, now] of status) {
      if (!prevStatus.has(id)) changes.added.push(id);
      else if (prevStatus.get(id) === "open" && now === "done") changes.closed.push(id);
    }
  }
  prevStatus = status;
  return changes;
}

// Отклик: закрытая задача вспыхивает и оседает в тёмно-зелёный, по предкам до milestone бежит волна;
// новая задача вырастает из родителя с лёгким пружинящим отскоком
function playChanges(view, { added, closed, parentOf }) {
  if (!view.network || reducedMotion) return;
  const now = performance.now();
  for (const id of closed) {
    view.effects.push({ id, kind: "flash", start: now, delay: 0, duration: 900 });
    let parent = parentOf.get(id);
    for (let step = 1; parent != null; step++, parent = parentOf.get(parent)) {
      view.effects.push({ id: parent, kind: "pulse", start: now, delay: step * 140, duration: 700 });
    }
  }
  for (const id of added) view.effects.push({ id, kind: "grow", start: now, delay: 0, duration: 650 });
  if (view.effects.length && !view.effectFrame) view.effectFrame = requestAnimationFrame(() => effectStep(view));
}

// Пружинящее замедление: проскакивает чуть дальше цели и возвращается
function easeOutBack(q) {
  const c1 = 1.70158;
  return 1 + (c1 + 1) * (q - 1) ** 3 + c1 * (q - 1) ** 2;
}

// Кадр эффектов отклика: цвет и размер узлов по прогрессу каждого эффекта
function effectStep(view) {
  const now = performance.now();
  const moss = cssVar("--moss");
  const updates = [];
  view.effects = view.effects.filter((effect) => {
    const p = (now - effect.start - effect.delay) / effect.duration;
    if (p < 0) return true;
    const q = Math.min(1, p);
    const base = view.baseColors.get(effect.id);
    const size = view.baseSizes.get(effect.id);
    if (base === undefined || !view.nodes.get(effect.id)) return false;
    const fade = (1 - q) ** 2;
    if (effect.kind === "flash") {
      updates.push({ id: effect.id, color: solidColor(mixColor(base, moss, fade)), size: size * (1 + 0.9 * fade) });
    } else if (effect.kind === "pulse") {
      updates.push({ id: effect.id, color: solidColor(mixColor(base, moss, 0.6 * fade)), size: size * (1 + 0.25 * fade) });
    } else {
      updates.push({ id: effect.id, size: Math.max(0.5, size * easeOutBack(q)) });
    }
    return p < 1;
  });
  view.nodes.update(updates);
  view.effectFrame = view.effects.length ? requestAnimationFrame(() => effectStep(view)) : null;
}

// Переключатель «Живой граф» (дыхание); помнится в браузере
const breathingInput = document.getElementById("graph-breathing");
try { if (localStorage.getItem("graphBreathing") === "false") breathing = false; } catch {}
breathingInput.checked = breathing;
breathingInput.addEventListener("change", () => {
  breathing = breathingInput.checked;
  try { localStorage.setItem("graphBreathing", breathing); } catch {}
  applyIdlePhysics(graphView);
});

// Трение физики (forceAtlas2 damping)
function setDamping(view, damping) {
  view.network?.setOptions({ physics: { forceAtlas2Based: { damping } } });
}

// Порог «успокоения»: при «Живом графе» низкий — физика не засыпает и не просыпается рывками,
// узлы плывут понемногу каждый кадр; без него — обычный, граф успокаивается и стоит
function applyIdlePhysics(view) {
  if (view.unfolding) return;
  view.network?.setOptions({ physics: { minVelocity: breathing ? 0.02 : 0.75 } });
}

// Плавность «живого» графа: 60 или 30 перерисовок в секунду. При 30 vis рисует по таймеру раз в 33 мс,
// а физика успевает два шага за кадр — движение той же скорости, работы для браузера вдвое меньше
let graphFps = 60;
try { graphFps = Number(localStorage.getItem("graphFps")) === 30 ? 30 : 60; } catch {}
function setFrameRate(network, fps) {
  const renderer = network.renderer;
  const interval = 1000 / fps;
  if (renderer.simulationInterval === interval) return;
  // снять уже запланированный кадр (таймер или requestAnimationFrame) — иначе крутятся два цикла сразу
  if (renderer.renderTimer !== undefined) {
    if (renderer.requiresTimeout) clearTimeout(renderer.renderTimer);
    else cancelAnimationFrame(renderer.renderTimer);
    renderer.renderTimer = undefined;
  }
  renderer.requiresTimeout = fps !== 60;
  renderer.simulationInterval = interval;
  network.physics.simulationInterval = interval;
  renderer._startRendering();
}
const fpsPicker = createSegmented(document.getElementById("fps-picker"),
  [{ value: 60, label: t("60 кадров") }, { value: 30, label: t("30 кадров") }], (value) => {
    graphFps = value;
    try { localStorage.setItem("graphFps", value); } catch {}
  });
fpsPicker.set(graphFps);

// Без вращения и сноса: из скоростей узлов вычитается общий поворот вокруг центра графа и общий сдвиг.
// Каждый узел по-прежнему движется сам по себе, но граф целиком не крутится и не уплывает
function cancelSpin(network, velocities, allIds) {
  const bodies = network.body.nodes;
  const ids = allIds.filter((id) => velocities[id] && bodies[id]);
  if (ids.length < 3) return;
  let cx = 0, cy = 0, vx = 0, vy = 0;
  for (const id of ids) { cx += bodies[id].x; cy += bodies[id].y; vx += velocities[id].x; vy += velocities[id].y; }
  cx /= ids.length; cy /= ids.length; vx /= ids.length; vy /= ids.length;
  let torque = 0, inertia = 0;
  for (const id of ids) {
    const rx = bodies[id].x - cx, ry = bodies[id].y - cy;
    torque += rx * (velocities[id].y - vy) - ry * (velocities[id].x - vx);
    inertia += rx * rx + ry * ry;
  }
  const omega = inertia ? torque / inertia : 0;
  for (const id of ids) {
    const rx = bodies[id].x - cx, ry = bodies[id].y - cy;
    velocities[id].x -= vx - omega * ry;
    velocities[id].y -= vy + omega * rx;
  }
}

// Поправка по положениям: на сколько граф повернулся и сдвинулся с прошлого кадра — столько вернуть
// (физика делает несколько шагов между кадрами, одной поправки скоростей мало). Пока узел тащат — не мешаем
const lastPositions = new Map();
let draggingNode = false;
function undoTurn(network, allIds) {
  const bodies = network.body.nodes;
  const ids = allIds.filter((id) => bodies[id] && lastPositions.has(id));
  if (!draggingNode && ids.length >= 3) {
    let cx = 0, cy = 0, dx = 0, dy = 0;
    for (const id of ids) {
      const prev = lastPositions.get(id);
      cx += prev.x; cy += prev.y; dx += bodies[id].x - prev.x; dy += bodies[id].y - prev.y;
    }
    cx /= ids.length; cy /= ids.length; dx /= ids.length; dy /= ids.length;
    let turn = 0, inertia = 0;
    for (const id of ids) {
      const prev = lastPositions.get(id);
      const rx = prev.x - cx, ry = prev.y - cy;
      turn += rx * (bodies[id].y - prev.y - dy) - ry * (bodies[id].x - prev.x - dx);
      inertia += rx * rx + ry * ry;
    }
    const angle = inertia ? -turn / inertia : 0;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const ncx = cx + dx, ncy = cy + dy;
    for (const id of allIds) {
      const b = bodies[id];
      if (!b) continue;
      const rx = b.x - ncx, ry = b.y - ncy;
      b.x = cx + rx * cos - ry * sin;
      b.y = cy + rx * sin + ry * cos;
    }
  }
  lastPositions.clear();
  for (const id of allIds) if (bodies[id]) lastPositions.set(id, { x: bodies[id].x, y: bodies[id].y });
}

// Дыхание: на каждый узел постоянно действует мягкая сила, медленно меняющая направление по синусоиде
// (у каждого узла свой ритм и сдвиг фазы) — узлы плавно покачиваются, а не вздрагивают
const breathPhase = new Map();
// Пока граф трогают (тащат узел, двигают или приближают обзор) и полсекунды после — дыхание и поправки
// на паузе: меньше работы на кадр, перетаскивание плавное, а физика успевает успокоиться
// Сдвиг и зум обзора (view = true) ещё и замораживают физику — узлы стоят, двигается только камера
let interactingUntil = 0;
function markInteraction(view = false) {
  interactingUntil = performance.now() + 500;
  lastPositions.clear();
  if (view === true) graphView.network?.stopSimulation();
}

function breathStep(time) {
  requestAnimationFrame(breathStep);
  const network = graphView.network;
  if (!network || document.hidden || document.body.dataset.view !== "graph") return;
  setFrameRate(network, graphFps === 30 && time >= interactingUntil ? 30 : 60);
  if (time < interactingUntil || graphView.unfolding) return;
  // курсор на узле: подсветка ветки обновляет данные и будит физику — держим её на паузе каждый кадр
  if (graphView.hovering && !draggingNode) {
    if (!network.physics.stabilized) network.stopSimulation(false);
    return;
  }
  const velocities = network.physics?.physicsBody?.velocities;
  if (!velocities) return;
  const ids = network.body.nodeIndices;
  if (!network.physics.stabilized) cancelSpin(network, velocities, ids);
  undoTurn(network, ids);
  if (!breathing) return;
  for (const id of ids) {
    const v = velocities[id];
    if (!v) continue;
    if (!breathPhase.has(id)) {
      breathPhase.set(id, [Math.random() * 6.28, Math.random() * 6.28, 0.7 + Math.random() * 0.6]);
    }
    const [px, py, speed] = breathPhase.get(id);
    const t = time * BREATH_SPEED * speed;
    v.x += Math.sin(t + px) * BREATH_FORCE;
    v.y += Math.cos(t * 0.8 + py) * BREATH_FORCE;
  }
  if (network.physics.stabilized) network.startSimulation();
}
requestAnimationFrame(breathStep);

// Сколько закрытых задач спрятано внутри свёрнутых веток (при включённых «Законченных»)
function hiddenDoneCount(trees) {
  let count = 0;
  const walk = (task, insideCollapsed, showDone) => {
    showDone = showDone || graphShowDoneEl.checked || branchShowDone.has(task.id);
    if (task.status === "done" && insideCollapsed && showDone) count++;
    const collapsedHere = insideCollapsed || graphCollapsed.has(task.id);
    task.children.forEach((child) => walk(child, collapsedHere, showDone));
  };
  graphStarts(trees).forEach(({ task }) => walk(task, false, false));
  return count;
}

// Подсказка в панели: сколько веток свёрнуто и сколько закрытых в них спрятано; «Развернуть все»
function renderCollapsedNote(trees) {
  const note = document.getElementById("collapsed-note");
  const collapsedVisible = [...graphCollapsed].filter((id) => findTask(trees, id)).length;
  note.hidden = collapsedVisible === 0;
  if (note.hidden) return;
  const hidden = hiddenDoneCount(trees);
  note.querySelector("span").textContent = t("Свёрнуто веток: {n}", { n: collapsedVisible }) +
    (hidden ? t(" · внутри закрытых: {n}", { n: hidden }) : "");
}

// Развернуть все свёрнутые ветки графа
document.getElementById("expand-all").addEventListener("click", () => {
  graphCollapsed.clear();
  saveSet("graphCollapsed", graphCollapsed);
  updateViewAnimated(graphView, graphStarts(currentTrees));
  renderCollapsedNote(currentTrees);
});

// Показать вкладку «Граф»: все milestones (id = null) или один
async function showGraph(id = null) {
  try {
    await ensureNetwork(graphView);
  } catch (err) {
    graphView.el.textContent = t("Ошибка: {message}", { message: err.message });
    return;
  }
  if (graphFilterId !== id) {
    graphFilterId = id;
    graphView.needsFit = true;
  }
  if (pendingGraphFocus !== null) {
    graphView.focusOnStable = pendingGraphFocus;
    pendingGraphFocus = null;
  }
  const firstFill = graphView.needsFit;
  refreshGraphs();
  renderGraphCrumbs();
  graphView.network.redraw();
  // Граф уже разложен — подлететь сразу (при первом наполнении это сделает обработчик «stabilized»)
  if (graphView.focusOnStable != null && !firstFill) setTimeout(() => focusNode(graphView, graphView.focusOnStable), 300);
}

// Показать задачу на графе: ветка к ней разворачивается (и закрытая видна), граф подлетает к узлу,
// узел выделяется и дважды пульсирует
let pendingGraphFocus = null;
function focusOnGraph(taskId) {
  const path = findPath(currentTrees, taskId);
  if (!path) return;
  let changed = false;
  for (const t of path.slice(0, -1)) {
    if (graphCollapsed.has(t.id)) { graphCollapsed.delete(t.id); changed = true; }
  }
  if (changed) saveSet("graphCollapsed", graphCollapsed);
  if (path.at(-1).status === "done" && path.length > 1) branchShowDone.add(path.at(-2).id);
  pendingGraphFocus = taskId;
  if (location.hash === "#/graph") showGraph(null);
  else location.hash = "#/graph";
}

function focusNode(view, id) {
  view.focusOnStable = null;
  if (!view.network || !view.nodes.get(id)) return;
  view.network.focus(id, { scale: 1.3, animation: { duration: 700, easingFunction: "easeInOutQuad" } });
  view.network.selectNodes([id]);
  if (reducedMotion) return;
  const now = performance.now();
  view.effects.push({ id, kind: "pulse", start: now, delay: 700, duration: 700 },
                    { id, kind: "pulse", start: now, delay: 1400, duration: 700 });
  if (!view.effectFrame) view.effectFrame = requestAnimationFrame(() => effectStep(view));
}

// Клик по узлу: Alt + клик — свернуть/развернуть ветку (обычный клик ничего не делает,
// открыть — двойным); по пустому месту — закрыть меню
let graphClickTimer = null;
function onGraphClick(view, params) {
  closeGraphMenu();
  clearTimeout(graphClickTimer);
  if (!params.nodes.length) return closeGraphAdd();
  const task = view.tasks.get(params.nodes[0]);
  if (!task) return;
  if (params.event.srcEvent?.altKey) {
    if (!task.children.length) return;
    toggleInSet(graphCollapsed, "graphCollapsed", task.id);
    updateViewAnimated(view, graphStarts(currentTrees), true);
    renderCollapsedNote(currentTrees);
    return;
  }
  // Обычный клик — строка новой подзадачи у узла (пауза, чтобы двойной клик успел открыть редактор)
  graphClickTimer = setTimeout(() => openGraphAdd(view, task.id), 250);
}

// --- Новая подзадача прямо на графе: строка ввода рядом с узлом ---
const graphAddEl = el("form", "graph-add");
const graphAddInput = el("input");
graphAddInput.autocomplete = "off";
graphAddEl.append(el("span", "sub-plus", "+"), graphAddInput);
graphAddEl.hidden = true;
document.body.append(graphAddEl);
let graphAddParent = null;

function placeGraphAdd(view) {
  const pos = view.network.getPositions([graphAddParent])[graphAddParent];
  if (!pos) return closeGraphAdd();
  const point = view.network.canvasToDOM(pos);
  const rect = view.el.getBoundingClientRect();
  const width = graphAddEl.offsetWidth || 300;
  graphAddEl.style.left = `${Math.max(8, Math.min(rect.left + point.x + 14, innerWidth - width - 8))}px`;
  graphAddEl.style.top = `${Math.max(8, rect.top + point.y + 14)}px`;
}

function openGraphAdd(view, taskId) {
  const found = findTask(currentTrees, taskId);
  if (!found) return;
  graphAddParent = taskId;
  graphAddInput.placeholder = t("Новая подзадача в «{title}» — Enter", { title: found.task.title });
  graphAddInput.value = "";
  graphAddEl.hidden = false;
  placeGraphAdd(view);
  graphAddInput.focus();
}

function closeGraphAdd() {
  graphAddEl.hidden = true;
  graphAddParent = null;
}

graphAddEl.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (graphAddParent === null || !graphAddInput.value.trim()) return;
  const parentId = graphAddParent;
  try {
    // ветку разворачиваем, чтобы новый узел было видно
    if (graphCollapsed.has(parentId)) toggleInSet(graphCollapsed, "graphCollapsed", parentId);
    await createChildFromText(parentId, graphAddInput.value);
    graphAddInput.value = "";
    await loadTree();
    setTimeout(() => { if (graphAddParent === parentId) placeGraphAdd(graphView); }, 300);
    graphAddInput.focus();
  } catch (err) {
    notify(err.message);
  }
});
graphAddInput.addEventListener("keydown", (event) => {
  if (event.key === "Escape") { event.stopPropagation(); closeGraphAdd(); }
});
document.addEventListener("pointerdown", (event) => {
  if (!graphAddEl.hidden && !graphAddEl.contains(event.target) && !graphView.el.contains(event.target)) closeGraphAdd();
}, true);
window.addEventListener("hashchange", closeGraphAdd);

// Закрыть меню задачи (при зуме, перетаскивании, клике по графу)
function closeGraphMenu() {
  if (typeof closeTaskMenu === "function") closeTaskMenu();
}

// Переключить id в наборе и сохранить
function toggleInSet(set, key, id) {
  if (set.has(id)) set.delete(id); else set.add(id);
  saveSet(key, set);
}

// Общий переключатель «Законченные задачи» на графе; помнится в браузере
try { graphShowDoneEl.checked = localStorage.getItem("graphShowDone") === "true"; } catch {}
// Общая галочка главнее пометок «Показать сделанные» на ветках: при переключении они сбрасываются
graphShowDoneEl.addEventListener("change", () => {
  try { localStorage.setItem("graphShowDone", graphShowDoneEl.checked); } catch {}
  branchShowDone.clear();
  saveSet("graphBranchDone", branchShowDone);
  refreshGraphs();
});

// Подписи снизу: показывать названия только у последних N уровней (считая от листьев): 1, 2, 3 или все; помнится
try {
  const saved = Number(localStorage.getItem("graphLabelLevels"));
  if (LABEL_CHOICES.includes(saved)) labelLevels = saved;
} catch {}
// Ряд кнопок 1 · 2 · 3 · все под «Вложенность» — всегда виден
const labelsPicker = createSegmented(document.getElementById("labels-seg"),
  LABEL_CHOICES.map((v) => ({ value: v, label: v === Infinity ? t("все") : String(v) })), (value) => {
    labelLevels = value;
    try { localStorage.setItem("graphLabelLevels", labelLevels); } catch {}
    refreshGraphs();
  });
labelsPicker.set(labelLevels);

// Тумблер «Кратко»: длинные названия на графе сокращаются; помнится в браузере
const shortNamesInput = document.getElementById("graph-short-names");
try { shortNames = localStorage.getItem("graphShortNames") === "true"; } catch {}
shortNamesInput.checked = shortNames;
shortNamesInput.addEventListener("change", () => {
  shortNames = shortNamesInput.checked;
  try { localStorage.setItem("graphShortNames", shortNames); } catch {}
  refreshGraphs();
});

// Толщина связей на графе
function applyEdgeWidth(view) {
  view.network?.setOptions({ edges: { width: edgeWidth } });
}

// Ползунок «Толщина связей» в панели; значение помнится в браузере
const edgeWidthInput = document.getElementById("edge-width");
try { edgeWidth = Number(localStorage.getItem("graphEdgeWidth")) || edgeWidth; } catch {}
edgeWidthInput.value = edgeWidth;
edgeWidthInput.addEventListener("input", () => {
  edgeWidth = Number(edgeWidthInput.value);
  try { localStorage.setItem("graphEdgeWidth", edgeWidth); } catch {}
  applyEdgeWidth(graphView);
});

// Отталкивание узлов: сила forceAtlas2 (gravitationalConstant, отрицательная — отталкивание)
let repulsion = 90;
function applyRepulsion(view) {
  if (!view.network) return;
  view.network.setOptions({ physics: { forceAtlas2Based: { gravitationalConstant: -repulsion } } });
  view.network.startSimulation();
}

// Ползунок «Отталкивание»: граф перестраивается сразу, значение помнится в браузере
const repulsionInput = document.getElementById("graph-repulsion");
try { repulsion = Number(localStorage.getItem("graphRepulsion")) || repulsion; } catch {}
repulsionInput.value = repulsion;
repulsionInput.addEventListener("input", () => {
  repulsion = Number(repulsionInput.value);
  try { localStorage.setItem("graphRepulsion", repulsion); } catch {}
  applyRepulsion(graphView);
});

// «Показать сроки» на графе; помнится в браузере
let showDueOnGraph = false;
const showDueInput = document.getElementById("graph-show-due");
try { showDueOnGraph = localStorage.getItem("graphShowDue") === "true"; } catch {}
showDueInput.checked = showDueOnGraph;
showDueInput.addEventListener("change", () => {
  showDueOnGraph = showDueInput.checked;
  try { localStorage.setItem("graphShowDue", showDueOnGraph); } catch {}
  refreshGraphs();
});

// Размер подписей и узлов: ползунки, значения помнятся в браузере и меняются только самим пользователем
// (или кнопкой «Сбросить вид по умолчанию»)
const GRAPH_DEFAULTS = { labelScale: 1, nodeScale: 1, repulsion: 90, edgeWidth: 0.8 };
let labelScale = GRAPH_DEFAULTS.labelScale;
let nodeScale = GRAPH_DEFAULTS.nodeScale;
function applyLabelScale(view) {
  view.network?.setOptions({ nodes: { font: { size: 11 * labelScale } } });
}
const labelScaleInput = document.getElementById("graph-label-scale");
const nodeScaleInput = document.getElementById("graph-node-scale");
try { labelScale = Number(localStorage.getItem("graphLabelScale")) || labelScale; } catch {}
try { nodeScale = Number(localStorage.getItem("graphNodeScale")) || nodeScale; } catch {}
labelScaleInput.value = labelScale;
nodeScaleInput.value = nodeScale;
labelScaleInput.addEventListener("input", () => {
  labelScale = Number(labelScaleInput.value);
  try { localStorage.setItem("graphLabelScale", labelScale); } catch {}
  applyLabelScale(graphView);
});
nodeScaleInput.addEventListener("input", () => {
  nodeScale = Number(nodeScaleInput.value);
  try { localStorage.setItem("graphNodeScale", nodeScale); } catch {}
  refreshGraphs();
});

// Тумблер «Прогресс» (⚙ → Узлы): дуга процента вокруг веток; помнится
const progressInput = document.getElementById("graph-progress");
try { progressRings = localStorage.getItem("graphProgressRings") === "true"; } catch {}
try { localStorage.removeItem("graphRings"); } catch {}
progressInput.checked = progressRings;
progressInput.addEventListener("change", () => {
  progressRings = progressInput.checked;
  try { localStorage.setItem("graphProgressRings", progressRings); } catch {}
  refreshGraphs();
});

// «Сбросить вид по умолчанию»: текст, узлы, отталкивание, толщина связей — как было изначально
document.getElementById("graph-view-reset").addEventListener("click", () => {
  ({ labelScale, nodeScale, repulsion, edgeWidth } = GRAPH_DEFAULTS);
  labelScaleInput.value = labelScale;
  nodeScaleInput.value = nodeScale;
  repulsionInput.value = repulsion;
  edgeWidthInput.value = edgeWidth;
  for (const key of ["graphLabelScale", "graphNodeScale", "graphRepulsion", "graphEdgeWidth"]) {
    try { localStorage.removeItem(key); } catch {}
  }
  applyLabelScale(graphView);
  applyEdgeWidth(graphView);
  applyRepulsion(graphView);
  refreshGraphs();
});

// Панель: открывается при наведении на ⚙; клик закрепляет/открепляет (на телефоне — открыть/закрыть)
try { panelPinned = localStorage.getItem("panelPinned") === "true"; } catch {}
panelBodyEl.hidden = !panelPinned;
graphPanelEl.addEventListener("mouseenter", () => { panelBodyEl.hidden = false; });
graphPanelEl.addEventListener("mouseleave", () => { if (!panelPinned) panelBodyEl.hidden = true; });
document.getElementById("panel-toggle").addEventListener("click", () => {
  panelPinned = !panelPinned;
  panelBodyEl.hidden = !panelPinned;
  document.getElementById("panel-toggle").classList.toggle("pinned", panelPinned);
  try { localStorage.setItem("panelPinned", panelPinned); } catch {}
});
document.getElementById("panel-toggle").classList.toggle("pinned", panelPinned);

// Стрелки назад/вперёд — по истории переходов браузера
document.getElementById("nav-back").addEventListener("click", () => history.back());
document.getElementById("nav-forward").addEventListener("click", () => history.forward());

treeListeners.push(refreshGraphs, renderGraphCrumbs);

// Библиотека графа подгружается заранее, когда браузер свободен, — первый переход на граф без ожидания
const preloadGraph = () => loadAsset("/static/vendor/vis-network/vis-network.min.js").catch(() => {});
if ("requestIdleCallback" in window) requestIdleCallback(preloadGraph, { timeout: 3000 });
else setTimeout(preloadGraph, 1500);
