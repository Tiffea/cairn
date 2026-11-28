const walletEl = document.getElementById("wallet");
const walletRewardsEl = document.getElementById("wallet-rewards");
const walletHistoryEl = document.getElementById("wallet-history");
const walletAddEl = document.getElementById("wallet-add");
let walletMilestone = null;

// Дата из базы (UTC) → местное время коротко: «26 нояб., 14:05»
function formatWhen(utc) {
  return new Date(utc.replace(" ", "T") + "Z").toLocaleString(LOCALE,
    { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

// «балл / балла / баллов» по числу (по-английски point / points)
function pointsWord(n) {
  return plural(Math.abs(n), "балл", "балла", "баллов");
}

// Подпись строки истории по причине движения
function historyText(item) {
  if (item.reason === "task_done") return item.task_title ?? t("удалённая задача");
  if (item.reason === "task_reopened") return t("Отмена: {title}", { title: item.task_title ?? t("удалённая задача") });
  if (item.reason === "reset") return t("Сброс копилки");
  return t("Награда: {title}", { title: item.reward_title ?? t("удалённая награда") });
}

// Строка награды: название, цена, «Забрать» (или «ещё N»), удалить
function renderReward(reward, balance) {
  const li = el("li");
  const claim = el("button", "btn claim", reward.affordable ? t("Забрать") : t("ещё {n}", { n: reward.cost - balance }));
  claim.disabled = !reward.affordable;
  claim.addEventListener("click", () => claimReward(reward));
  const remove = el("button", "remove", "✕");
  remove.title = t("Удалить награду");
  remove.addEventListener("click", () => removeReward(reward));
  li.append(el("span", "", reward.title), el("span", "cost", `${reward.cost} ◆`), claim, remove);
  return li;
}

// Строка истории: ±баллы, что это было, когда
function renderHistoryItem(item) {
  const li = el("li");
  const amount = el("span", `amount ${item.amount > 0 ? "plus" : "minus"}`,
    `${item.amount > 0 ? "+" : "−"}${Math.abs(item.amount)}`);
  li.append(amount, el("span", "", historyText(item)), el("span", "when", formatWhen(item.created_at)));
  return li;
}

// Загрузить баланс, награды и историю milestone и нарисовать
async function loadWallet() {
  const id = walletMilestone.id;
  const [points, rewards] = await Promise.all([api(`/milestones/${id}/points`), api(`/milestones/${id}/rewards`)]);
  document.getElementById("wallet-balance").textContent = points.balance;
  document.getElementById("wallet-balance-word").textContent = pointsWord(points.balance);
  document.getElementById("wallet-reset").disabled = points.balance === 0;
  walletRewardsEl.replaceChildren(...rewards.map((r) => renderReward(r, points.balance)));
  if (!rewards.length) walletRewardsEl.append(el("li", "empty-line", t("Наград пока нет — добавь первую ниже")));
  walletHistoryEl.replaceChildren(...points.history.map(renderHistoryItem));
  if (!points.history.length) walletHistoryEl.append(el("li", "empty-line", t("Закрой задачу — здесь появятся баллы")));
}

// Выполнить действие в копилке, перерисовать её и список (баланс в значке)
async function walletAct(action) {
  try {
    await action();
  } catch (err) {
    notify(err.message);
  }
  await Promise.all([loadWallet(), loadTree()]);
}

// Сбросить копилку после подтверждения: баланс → 0, в истории строка «Сброс копилки»
document.getElementById("wallet-reset").addEventListener("click", async () => {
  const balance = Number(document.getElementById("wallet-balance").textContent);
  if (!balance) return;
  const yes = await confirmDialog({ title: t("Сбросить копилку «{title}»?", { title: walletMilestone.title }),
                                    text: t("Спишется: {n}. История останется.", { n: `${balance} ${pointsWord(balance)}` }), ok: t("Сбросить"), danger: true });
  if (!yes) return;
  walletAct(() => api(`/milestones/${walletMilestone.id}/points/reset`, { method: "POST" }));
});

// Забрать награду после подтверждения
async function claimReward(reward) {
  if (!await confirmDialog({ title: t("Забрать «{title}»?", { title: reward.title }), text: t("Спишется {n}.", { n: `${reward.cost} ${pointsWord(reward.cost)}` }), ok: t("Забрать") })) return;
  walletAct(() => api(`/rewards/${reward.id}/claim`, { method: "POST" }));
}

// Удалить награду после подтверждения
async function removeReward(reward) {
  if (!await confirmDialog({ title: t("Удалить награду «{title}»?", { title: reward.title }), text: t("Прошлые покупки останутся в истории."),
                             ok: t("Удалить"), danger: true })) return;
  walletAct(() => api(`/rewards/${reward.id}`, { method: "DELETE" }));
}

// Добавить награду: название и цена
walletAddEl.addEventListener("submit", (event) => {
  event.preventDefault();
  const title = walletAddEl.elements.title.value.trim();
  const cost = Number(walletAddEl.elements.cost.value);
  if (!title || !Number.isInteger(cost) || cost <= 0) return;
  walletAct(async () => {
    await api(`/milestones/${walletMilestone.id}/rewards`, { method: "POST", body: { title, cost } });
    walletAddEl.reset();
  });
});

// Открыть панель копилки milestone (выезжает справа, как редактор)
async function openWallet(milestone) {
  walletMilestone = milestone;
  document.getElementById("wallet-title").textContent = milestone.title;
  walletEl.hidden = false;
  requestAnimationFrame(() => walletEl.classList.add("open"));
  await loadWallet().catch((err) => notify(err.message));
}

// Закрыть панель копилки
function closeWallet() {
  if (!walletMilestone) return;
  walletMilestone = null;
  walletEl.classList.remove("open");
  walletEl.addEventListener("transitionend", () => { walletEl.hidden = true; }, { once: true });
}

document.getElementById("wallet-close").addEventListener("click", closeWallet);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeWallet();
});
