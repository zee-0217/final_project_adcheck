import { GRADE_LABELS, SOURCE_LABELS, PRODUCT_SOURCE_LABELS, STATUS_LABELS } from "./labels.js";

const SOURCE_NAMES = { ...SOURCE_LABELS, ...PRODUCT_SOURCE_LABELS };
const REQUEST_TIMEOUT_MS = 40_000;
const EMPTY_GRADES = new Set(["unavailable", "not_applicable"]);
let activeSession = null;
let textId = 0;
const list = (value) => Array.isArray(value) ? value : [];
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const hasText = (value) => typeof value === "string" && Boolean(value.trim());
const gradeOf = (field) => Object.hasOwn(GRADE_LABELS, field?.grade) ? field.grade : "unavailable";

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, onClick, secondary = false) {
  const node = element("button", `product-button${secondary ? " product-secondary" : ""}`, label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function safeUrl(value) {
  if (!hasText(value)) return null;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function link(label, value) {
  const href = safeUrl(value);
  if (!href) return null;
  const node = element("a", "product-link", label);
  node.href = href;
  node.target = "_blank";
  node.rel = "noopener noreferrer";
  node.setAttribute("aria-label", `${label} (새 탭)`);
  return node;
}

function checkedTime(value) {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(date) : "시각 정보 없음";
}

function badge(grade) {
  const node = element("span", "product-badge", GRADE_LABELS[grade]);
  node.dataset.grade = grade;
  return node;
}

function references(sources) {
  const group = element("div", "product-references");
  const seen = new Set();
  for (const source of list(sources)) {
    const href = safeUrl(source?.url);
    if (!href || seen.has(href)) continue;
    seen.add(href);
    const row = element("div", "product-reference");
    row.append(element("span", "", `${SOURCE_NAMES[source.source] ?? "출처"} · ${checkedTime(source.checkedAt)}`), link("원문 보기", href));
    group.append(row);
  }
  if (!group.children.length) group.append(element("p", "product-note", "원문 링크 없음"));
  return group;
}

function fieldRow(label, field, renderValue) {
  const grade = gradeOf(field);
  const row = element("div", "product-fact");
  const head = element("div", "product-fact-head");
  head.append(element("h3", "", label), badge(grade));
  const value = element("div", "product-value");
  if (EMPTY_GRADES.has(grade)) value.append(element("p", "product-empty", GRADE_LABELS[grade]));
  else if (renderValue) renderValue(value, field.value);
  else value.append(element("p", "product-original", hasText(field?.value) ? field.value : "확인 불가"));
  row.append(head, value);
  if (hasText(field?.note)) row.append(element("p", "product-note", field.note));
  row.append(references(field?.sources));
  return row;
}

function section(title) {
  const node = element("section", "product-card");
  node.append(element("h2", "product-card-title", title));
  return node;
}

function advertiserCard(card, selected) {
  const advertiser = card.advertiser;
  const sources = list(advertiser.sources).length ? advertiser.sources : list(selected.evidence).map((item) => ({
    source: item.source, url: item.url, checkedAt: selected.checkedAt ?? card.checkedAt,
  }));
  const note = advertiser.selectedBy === "none" ? "광고주를 확인하지 못했어요"
    : advertiser.selectedBy === "user" ? "내가 고른 광고주" : advertiser.note;
  const metadata = { grade: advertiser.grade, sources, note };
  const node = section("① 광고주");
  node.append(fieldRow("이름", { ...metadata, value: advertiser.name }),
    fieldRow("도메인", { ...metadata, grade: hasText(advertiser.domain) ? advertiser.grade : "unavailable", value: advertiser.domain }),
    element("p", "product-note", "광고주와 판매자는 다를 수 있어요"));
  return node;
}

function imageCard(card, clues) {
  const node = section("② 제품 사진");
  const userName = ["user", "edited"].includes(clues.productName?.source);
  node.append(fieldRow("제품명", { value: card.product.name,
    grade: hasText(card.product.name) ? userName ? "manual" : "estimated" : "unavailable",
    note: hasText(card.product.name) ? userName ? "직접 확인한 단서예요" : PRODUCT_SOURCE_LABELS.ai_clue : null,
    sources: [],
  }));
  node.append(fieldRow("제품 사진", card.fields.image, (container, value) => {
    const url = safeUrl(value?.imageUrl);
    if (!url) { container.append(element("p", "product-empty", "사진을 불러오지 못했어요")); return; }
    const image = element("img", "product-image");
    image.setAttribute("referrerpolicy", "no-referrer");
    image.setAttribute("loading", "lazy");
    image.alt = "판매 페이지의 제품 사진";
    image.addEventListener("error", () => image.replaceWith(element("p", "product-empty", "사진을 불러오지 못했어요")), { once: true });
    image.src = url;
    container.append(image);
  }));
  return node;
}

function ingredientText(container, value) {
  const original = value?.ingredients;
  const paragraph = element("p", "product-original", hasText(original) ? original : "확인 불가");
  container.append(paragraph);
  if (!hasText(original) || Array.from(original).length <= 120) return;
  const short = Array.from(original).slice(0, 120).join("") + "…";
  paragraph.textContent = short;
  paragraph.id = `product-ingredients-${++textId}`;
  let expanded = false;
  const more = button("더 보기", () => {
    expanded = !expanded;
    paragraph.textContent = expanded ? original : short;
    more.textContent = expanded ? "접기" : "더 보기";
    more.setAttribute("aria-expanded", String(expanded));
  }, true);
  more.classList.add("product-more");
  more.setAttribute("aria-expanded", "false");
  more.setAttribute("aria-controls", paragraph.id);
  container.append(more);
}

function informationCard(card) {
  const node = section("③ 제품 정보");
  const { category, ingredients, hazard } = card.fields;
  node.append(fieldRow("분류", category), fieldRow("원재료", ingredients, ingredientText));
  if (!EMPTY_GRADES.has(gradeOf(ingredients)) && hasText(ingredients.value?.functionality)) {
    node.append(fieldRow("식약처에 신고된 기능성", { ...ingredients, value: ingredients.value.functionality }));
  }
  node.append(fieldRow("위해정보", hazard));
  return node;
}

function purchaseRow(purchase, card) {
  const source = card.sources.find((item) => item.source === purchase.source && item.url === purchase.url)
    ?? card.sources.find((item) => item.source === purchase.source);
  const labels = { official: "공식몰", sale_page: "판매 페이지", search_link: "검색 링크" };
  return fieldRow(labels[purchase.kind], { ...purchase, grade: purchase.kind === "search_link" ? "manual" : purchase.grade,
    sources: [{ source: purchase.source, url: purchase.url, checkedAt: source?.checkedAt ?? card.checkedAt }],
  }, (container) => {
    const name = hasText(purchase.name) ? purchase.name : SOURCE_NAMES[purchase.source] ?? "구매처";
    const anchor = link(name, purchase.url);
    container.append(anchor ?? element("p", "product-empty", "확인 불가"));
    if (hasText(purchase.domain)) container.append(element("p", "product-domain", purchase.domain));
  });
}

function purchasesCard(card) {
  const node = section("④ 구매처");
  const purchases = ["official", "sale_page"].flatMap((kind) => card.purchases.filter((item) => item.kind === kind));
  purchases.forEach((item) => node.append(purchaseRow(item, card)));
  if (!purchases.length) node.append(fieldRow("구매처", { grade: "unavailable", note: "구매처 페이지를 확인하지 못했어요", sources: [] }));
  const manual = element("div", "product-manual");
  manual.append(element("h3", "product-manual-title", "직접 확인하기"));
  const links = card.purchases.filter((item) => item.kind === "search_link");
  links.forEach((item) => manual.append(purchaseRow(item, card)));
  if (!links.length) manual.append(element("p", "product-note", "직접 확인할 검색 링크가 없어요"));
  node.append(manual);
  return node;
}

function sourcesCard(card) {
  const node = section("⑤ 출처");
  const addGroup = (title, sources) => {
    const group = element("div", "product-fact");
    group.append(element("h3", "product-manual-title", title));
    const items = element("ul", "product-source-list");
    for (const source of sources) {
      const row = element("li", "");
      const line = element("p", "");
      const name = SOURCE_NAMES[source.source] ?? "출처";
      line.append(link(`${name} 원문 보기`, source.url) ?? name,
        ` · ${STATUS_LABELS[source.status] ?? "상태 정보 없음"} · ${checkedTime(source.checkedAt)}`);
      row.append(line);
      if (hasText(source.message)) row.append(element("p", "product-note", source.message));
      items.append(row);
    }
    if (!items.children.length) items.append(element("li", "", "이번 조회에서 표시할 출처가 없어요"));
    group.append(items);
    node.append(group);
  };
  let identifySources = [];
  try { identifySources = list(JSON.parse(sessionStorage.getItem("identifySources") ?? "[]")).filter(isObject); }
  catch { /* 저장값이 없거나 읽을 수 없으면 광고주 출처 묶음을 생략한다. */ }
  if (identifySources.length) addGroup("광고주 확인에 쓴 출처", identifySources);
  addGroup("제품·구매처 확인에 쓴 출처", card.sources);
  return node;
}

function hideProduct(session) {
  if (activeSession !== session) return false;
  activeSession = null;
  session.controller?.abort();
  session.root.classList.add("hidden");
  session.root.setAttribute("aria-busy", "false");
  session.root.replaceChildren();
  return true;
}

function previous(session) {
  if (!hideProduct(session)) return;
  // 숨겨 둔 광고주 DOM과 선택 상태를 그대로 복원한다. 다시 조회하지 않는다.
  session.advertiser?.classList.remove("hidden");
  session.advertiser?.querySelector(".advertiser-heading")?.focus();
}

function home(session) {
  if (!hideProduct(session)) return;
  // 기존 처음으로 동작으로 이미지 메모리 정리와 업로드 화면 복귀를 함께 처리한다.
  const existing = session.advertiser?.querySelector(".advertiser-footer button");
  if (existing) existing.click();
  else window.location.reload();
}

function navigation(session, busy = false) {
  const node = element("div", "product-navigation");
  const back = button("이전으로", () => previous(session), true);
  back.disabled = busy || !session.advertiser?.childElementCount;
  node.append(back, button("처음으로", () => home(session)));
  return node;
}

function heading(text) {
  const node = element("h2", "product-heading", text);
  node.tabIndex = -1;
  return node;
}

function showError(session, message, retry = true) {
  const title = heading("제품·구매처 확인");
  const error = element("p", "product-error", message.replace(/\s+/gu, " ").trim());
  error.setAttribute("role", "alert");
  session.root.replaceChildren(title, error);
  if (retry) session.root.append(button("다시 시도", () => { void loadCard(session); }));
  session.root.append(navigation(session));
  title.focus();
}

function showCard(session, card, cached = false) {
  const title = heading("제품·구매처 확인 결과");
  const cards = element("div", "product-cards");
  cards.append(advertiserCard(card, session.payload.selectedAdvertiser), imageCard(card, session.payload.confirmedClues),
    informationCard(card), purchasesCard(card), sourcesCard(card));
  if (cached) {
    const date = new Date(card.checkedAt);
    const dateText = Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("ko-KR", {
      timeZone: "Asia/Seoul", month: "long", day: "numeric",
    }).format(date) + " " + checkedTime(card.checkedAt) : "확인 불가";
    cards.lastElementChild.before(element("p", "product-note", `저장된 조회 결과예요 (조회 시각 ${dateText})`));
  }
  const footer = element("footer", "product-footer");
  footer.append(element("p", "product-note", "AdCheck는 광고가 사실인지 판단하지 않아요. 위 정보는 각 출처에서 조회한 시각 기준이에요."),
    element("p", "product-report-title", "의심되는 광고를 신고하려면"),
    link("1372 소비자상담센터", "https://www.1372.go.kr"), navigation(session));
  session.root.replaceChildren(title, cards, footer);
  title.focus();
}

function validCard(card) {
  return isObject(card) && isObject(card.advertiser) && isObject(card.product) && isObject(card.fields) &&
    ["image", "category", "ingredients", "hazard"].every((key) => isObject(card.fields[key]) && Object.hasOwn(GRADE_LABELS, card.fields[key].grade)) &&
    Array.isArray(card.purchases) && card.purchases.every(isObject) && Array.isArray(card.sources) && card.sources.every(isObject);
}

async function loadCard(session) {
  if (activeSession !== session || session.controller) return;
  const controller = new AbortController();
  session.controller = controller;
  session.root.setAttribute("aria-busy", "true");
  const title = heading("제품과 구매처를 찾는 중이에요");
  const loading = element("div", "product-loading");
  loading.setAttribute("role", "status");
  const spinner = element("span", "loading-spinner");
  spinner.setAttribute("aria-hidden", "true");
  loading.append(spinner, element("p", "", "출처별 정보를 확인하고 있어요. 잠시만 기다려 주세요."));
  session.root.replaceChildren(title, loading, navigation(session, true));
  title.focus();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch("/api/product", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(session.payload), signal: controller.signal, cache: "no-store" });
    let data;
    try { data = await response.json(); }
    catch { throw new Error("제품·구매처 확인 서비스의 응답을 읽지 못했어요. 다시 시도해 주세요."); }
    if (!response.ok || data?.ok !== true) throw new Error(hasText(data?.error) ? data.error : "제품과 구매처를 확인하지 못했어요. 다시 시도해 주세요.");
    if (!validCard(data.card)) throw new Error("제품·구매처 결과의 형식이 올바르지 않아요. 다시 시도해 주세요.");
    if (activeSession === session) showCard(session, data.card, data.cached === true);
  } catch (error) {
    if (activeSession !== session) return;
    showError(session, controller.signal.aborted ? "40초 안에 응답을 받지 못했어요. 다시 시도해 주세요."
      : error instanceof TypeError ? "제품·구매처 확인 서비스에 연결하지 못했어요. 다시 시도해 주세요."
        : error.message || "제품과 구매처를 확인하지 못했어요. 다시 시도해 주세요.");
  } finally {
    clearTimeout(timer);
    session.controller = null;
    if (activeSession === session) session.root.setAttribute("aria-busy", "false");
  }
}

export async function showProduct() {
  const root = document.querySelector("#product");
  if (!root) throw new Error("제품 결과 영역이 없어요. 페이지를 새로고침해 주세요.");
  activeSession?.controller?.abort();
  const read = (key) => {
    try { return JSON.parse(sessionStorage.getItem(key) ?? "null"); }
    catch { return null; }
  };
  const confirmedClues = read("confirmedClues");
  const selectedAdvertiser = read("selectedAdvertiser");
  const visionPages = read("visionPages");
  const advertiser = document.querySelector("#advertiser");
  const session = { root, advertiser, controller: null,
    payload: { confirmedClues, selectedAdvertiser, visionPages: list(visionPages) } };
  activeSession = session;
  advertiser?.after(root);
  advertiser?.classList.add("hidden");
  root.classList.remove("hidden");
  root.setAttribute("aria-label", "제품·구매처 확인 결과");
  root.setAttribute("aria-busy", "false");
  if (!isObject(confirmedClues) || !isObject(selectedAdvertiser)) {
    showError(session, "처음부터 다시 해 주세요", false);
    return;
  }
  await loadCard(session);
}
