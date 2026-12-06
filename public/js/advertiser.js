import { takePendingImage } from "./upload.js";
import { GRADE_LABELS, SOURCE_LABELS, STATUS_LABELS } from "./labels.js";
import { showProduct } from "./product.js";

const REQUEST_TIMEOUT_MS = 40_000;
const MAX_REQUEST_BYTES = 4_500_000;
let activeSession = null;

const list = (value) => Array.isArray(value) ? value : [];
const text = (value) => typeof value === "string" && value.trim() ? value.trim() : null;

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function button(label, onClick, className = "advertiser-button") {
  const node = element("button", className, label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function safeUrl(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function link(label, url) {
  const href = safeUrl(url);
  if (!href) return null;
  const node = element("a", "advertiser-link", label);
  node.href = href;
  node.target = "_blank";
  node.rel = "noopener noreferrer";
  node.setAttribute("aria-label", `${label} (새 탭)`);
  return node;
}

function badge(grade) {
  const node = element("span", "advertiser-badge", GRADE_LABELS[grade] ?? GRADE_LABELS.unavailable);
  node.dataset.grade = grade;
  return node;
}

function nameKey(value) {
  // 판매자 기록 연결에만 사용하는 공통 normalizeName과 같은 비교 규칙이다.
  return (text(value) ?? "").normalize("NFKC").toLowerCase()
    .replace(/주식회사|\(\s*주\s*\)/gu, "")
    .replace(/(?:co[\s.,-]*ltd|inc|corp)(?=$|[^a-z0-9])/gu, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function reportDate(value) {
  const date = text(value);
  if (!date) return "찾지 못했어요";
  return /^\d{8}$/.test(date) ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}` : date;
}

function businessNumber(value) {
  return /^\d{10}$/.test(value ?? "")
    ? `${value.slice(0, 3)}-${value.slice(3, 5)}-${value.slice(5)}` : value ?? "찾지 못했어요";
}

function checkedTime(value) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return "시각 정보 없음";
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
}

function sellerInfo(candidate, sources) {
  const name = nameKey(candidate.name);
  const matches = list(sources).filter((source) => ["ftc_mail_order", "site_footer"].includes(source.source))
    .flatMap((source) => list(source.records)).filter((record) => record &&
      ((candidate.domain && record.domain === candidate.domain) || (name && nameKey(record.name) === name)));
  const hasEvidence = list(candidate.evidence).some((item) => ["ftc_mail_order", "site_footer"].includes(item.source));
  if (!matches.length && !hasEvidence) return null;
  const section = element("div", "advertiser-seller");
  section.append(element("h4", "", "판매자 정보"));
  const rows = new Map();
  for (const record of matches) {
    const brno = text(record.detail?.brno);
    const key = brno ?? "unknown";
    if (!rows.has(key)) rows.set(key, { brno, dates: new Set() });
    const date = text(record.detail?.reportedAt);
    if (date) rows.get(key).dates.add(reportDate(date));
  }
  if (!rows.size) rows.set("unknown", { brno: null, dates: new Set() });
  for (const row of rows.values()) {
    section.append(element("p", "advertiser-seller-row",
      `사업자번호 ${businessNumber(row.brno)} · 신고일자 ${[...row.dates].join(", ") || "찾지 못했어요"}`));
  }
  section.append(element("p", "advertiser-note", "광고주와 판매자는 다를 수 있어요."));
  return section;
}

function goHome(session) {
  if (activeSession !== session) return;
  activeSession = null;
  session.controller?.abort();
  session.imageBase64 = null;
  session.root.classList.add("hidden");
  session.root.replaceChildren();
  session.root.dispatchEvent(new Event("advertiser:home"));
}

function previousButton(session, disabled = false) {
  const back = button("← 이전으로", () => {
    if (activeSession !== session || session.root.getAttribute("aria-busy") === "true") return;
    const previous = session.basis === "official_guess" ? session.previousResults?.pop() : null;
    if (previous) {
      session.clues = previous.clues;
      session.basis = previous.basis;
      session.selection = null;
      try { sessionStorage.removeItem("selectedAdvertiser"); } catch { /* 이전 화면 복원은 계속한다. */ }
      showResult(session, previous.result, previous.notice);
    } else {
      activeSession = null;
      session.root.dispatchEvent(new Event("advertiser:back"));
    }
  }, "screen-back");
  back.disabled = disabled;
  return back;
}

function showLoading(session) {
  const heading = element("h2", "advertiser-heading", "광고 기록과 판매자 정보를 찾는 중이에요");
  heading.tabIndex = -1;
  const loading = element("div", "advertiser-loading");
  loading.setAttribute("role", "status");
  loading.setAttribute("aria-live", "polite");
  const spinner = element("span", "loading-spinner");
  spinner.setAttribute("aria-hidden", "true");
  loading.append(spinner, element("p", "advertiser-note", "출처마다 확인하고 있어요. 잠시만 기다려 주세요."));
  session.root.setAttribute("aria-busy", "true");
  session.root.replaceChildren(previousButton(session, true), heading, loading, button("처음으로", () => goHome(session), "advertiser-button advertiser-secondary"));
  heading.focus();
}

function saveSelection(session, candidate, selectedBy) {
  if (activeSession !== session || session.selection) return;
  const selection = {
    key: candidate?.key ?? null,
    name: candidate?.name ?? null,
    domain: candidate?.domain ?? null,
    grade: candidate?.grade ?? "unavailable",
    evidence: candidate ? structuredClone(list(candidate.evidence)) : [],
    selectedBy,
    checkedAt: text(session.result.checkedAt) ?? new Date().toISOString(),
  };
  if (session.basis === "official_guess") selection.basis = "official_guess";
  try {
    sessionStorage.setItem("selectedAdvertiser", JSON.stringify(selection));
  } catch {
    const error = element("p", "error-message", "선택 내용을 저장하지 못했어요. 브라우저의 저장 공간 설정을 확인하고 다시 눌러 주세요.");
    error.setAttribute("role", "alert");
    session.actions.replaceChildren(error, button("선택 다시 저장", () => saveSelection(session, candidate, selectedBy)));
    return;
  }
  session.selection = selection;
  console.log(selection);
  session.root.querySelectorAll("[data-advertiser-choice]").forEach((control) => { control.disabled = true; });
  session.root.querySelectorAll(".advertiser-card").forEach((card) => {
    card.classList.toggle("is-selected", Boolean(candidate && card.dataset.key === candidate.key));
  });
  session.actions.replaceChildren(button("제품·구매처 확인하기", () => showProduct()));
}

function candidateCard(session, candidate, index) {
  const card = element("article", "advertiser-card");
  card.dataset.key = candidate.key;
  const head = element("div", "advertiser-card-head");
  const name = element("h3", "", text(candidate.name) ?? text(candidate.domain) ?? "이름 정보 없음");
  name.id = `advertiser-candidate-${index}`;
  card.setAttribute("aria-labelledby", name.id);
  head.append(name, badge(candidate.grade));
  card.append(head, element("p", "advertiser-domain", text(candidate.domain) ?? "도메인 정보 없음"));
  const evidenceList = element("ul", "advertiser-evidence");
  for (const evidence of list(candidate.evidence)) {
    const item = element("li", "");
    item.append(element("span", "advertiser-evidence-source", SOURCE_LABELS[evidence.source] ?? "출처"),
      element("p", "", text(evidence.text) ?? "근거 설명이 없어요."));
    if (evidence.url !== null) {
      item.append(link("원문 보기", evidence.url) ?? element("small", "advertiser-note", "원문 링크 없음"));
    }
    evidenceList.append(item);
  }
  card.append(evidenceList);
  const seller = sellerInfo(candidate, session.result.sources);
  if (seller) card.append(seller);
  const guess = candidate.officialSiteGuess;
  const domain = text(guess?.domain);
  if (domain && (["search", "title"].includes(guess?.method) || text(guess?.footerName))) {
    const section = element("div", "advertiser-official-site");
    section.append(element("p", "", guess.method === "search"
      ? `검색 결과로 이 브랜드의 공식 사이트로 추정돼요: ${domain} (사이트 하단 상호는 확인하지 못했어요)`
      : guess.method === "title" ? `이 브랜드의 공식 사이트로 추정돼요: ${domain} (사이트 제목: ${guess.siteTitle}. 하단 상호는 확인하지 못했어요)`
      : `이 브랜드의 공식 사이트로 추정돼요: ${domain} (사이트 하단 상호: ${guess.footerName})`));
    const retry = button("이 주소로 조회하기", () => {
      if (activeSession !== session || session.controller || session.selection) return;
      const confirmedClues = structuredClone(session.clues);
      confirmedClues.urls = [...list(confirmedClues.urls)];
      const value = `https://${domain}`;
      if (!confirmedClues.urls.some((item) => item?.value === value)) confirmedClues.urls.push({ value, source: "user" });
      (session.previousResults ??= []).push({ result: session.result, notice: session.notice,
        clues: session.clues, basis: session.basis ?? null });
      session.clues = confirmedClues;
      session.basis = "official_guess";
      void requestAdvertiser(session);
    });
    retry.dataset.advertiserChoice = "true";
    section.append(retry);
    const siteLink = link("사이트 열기", guess.url);
    if (siteLink) section.append(siteLink);
    card.append(section);
  }
  if (session.result.status === "candidates") {
    const choose = button("이 곳이 맞아요", () => saveSelection(session, candidate, "user"));
    choose.dataset.advertiserChoice = "true";
    choose.setAttribute("aria-label", `${name.textContent}, 이 곳이 맞아요`);
    card.append(choose);
  }
  return card;
}

function manualLinks(result) {
  const section = element("section", "advertiser-manual");
  const head = element("div", "advertiser-manual-head");
  head.append(element("h3", "", "직접 확인하기"), badge("manual"));
  section.append(head);
  const links = element("ul", "advertiser-manual-links");
  for (const item of list(result.links)) {
    const anchor = link(text(item.label) ?? SOURCE_LABELS[item.source] ?? "출처에서 직접 확인", item.url);
    if (anchor) {
      const row = element("li", "");
      row.append(anchor);
      links.append(row);
    }
  }
  section.append(links);
  if (!links.children.length) section.append(element("p", "advertiser-note", "열 수 있는 확인 링크가 없어요."));
  return section;
}

function sourceStatus(result) {
  const section = element("div", "advertiser-source-status");
  section.append(element("h3", "", "출처별 조회 상태"));
  const items = element("ul", "");
  for (const source of list(result.sources)) {
    const item = element("li", "");
    item.append(element("p", "", `${SOURCE_LABELS[source.source] ?? "출처"} · ${STATUS_LABELS[source.status] ?? "상태 정보 없음"} · ${checkedTime(source.checkedAt)}`));
    if (text(source.message)) item.append(element("p", "advertiser-source-message", source.message));
    items.append(item);
  }
  section.append(items);
  return section;
}

function showResult(session, result, notice = null) {
  session.result = result;
  const titles = {
    confirmed: "기록에서 확인된 광고주예요",
    candidates: "광고주 후보예요. 맞는 곳을 골라 주세요",
    none: "기록에서 광고주를 찾지 못했어요",
  };
  const heading = element("h2", "advertiser-heading", titles[result.status]);
  heading.tabIndex = -1;
  session.root.replaceChildren(previousButton(session), heading);
  const noticeText = text(notice) ?? text(result.notice);
  session.notice = noticeText;
  if (noticeText) {
    const guidance = element("div", "advertiser-notice", noticeText);
    guidance.setAttribute("role", "status");
    guidance.setAttribute("aria-live", "polite");
    heading.before(guidance);
  }
  if (result.status === "none") session.root.append(element("p", "advertiser-description", "아래 링크에서 직접 확인할 수 있어요"));
  const cards = element("div", "advertiser-cards");
  const candidates = result.status === "none" ? [] : list(result.candidates).slice(0, result.status === "confirmed" ? 1 : 3);
  candidates.forEach((candidate, index) => cards.append(candidateCard(session, candidate, index)));
  session.actions = element("div", "advertiser-actions");
  if (result.status === "candidates") {
    const reject = button("모두 아니에요", () => saveSelection(session, null, "none"), "advertiser-button advertiser-secondary");
    reject.dataset.advertiserChoice = "true";
    session.actions.append(reject);
  }
  const footer = element("div", "advertiser-footer");
  footer.append(button("처음으로", () => goHome(session)));
  session.root.append(cards, session.actions, manualLinks(result), sourceStatus(result), footer);
  heading.focus();
  if (result.status === "confirmed") saveSelection(session, candidates[0], "auto");
}

async function requestAdvertiser(session) {
  if (activeSession !== session) return;
  const controller = new AbortController();
  session.controller = controller;
  showLoading(session);
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const payload = { confirmedClues: session.clues, imageBase64: session.imageBase64, mimeType: session.imageBase64 ? "image/jpeg" : null };
  if (session.basis === "official_guess") payload.basis = "official_guess";
  let body = null;
  try {
    body = JSON.stringify(payload);
    if (new Blob([body]).size > MAX_REQUEST_BYTES) throw new Error("입력 내용이 커서 전송할 수 없어요. 처음으로 돌아가 이미지나 문구의 크기를 줄여 주세요.");
    const pending = fetch("/api/identify", { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: controller.signal });
    body = null;
    const response = await pending;
    session.imageBase64 = null;
    payload.imageBase64 = null;
    const data = await response.json();
    if (!response.ok || data?.ok !== true) throw new Error(text(data?.error) ?? "광고주 정보를 찾지 못했어요. 잠시 후 다시 시도해 주세요.");
    const result = data.result;
    if (!result || !["confirmed", "candidates", "none"].includes(result.status) || !Array.isArray(result.candidates) ||
        (result.status === "confirmed" && !result.candidates.length)) throw new Error("광고주 조회 결과의 형식이 올바르지 않아요. 다시 시도해 주세요.");
    if (activeSession === session) {
      const visionPages = list(result.sources).filter((source) => source?.source === "vision_web")
        .flatMap((source) => list(source.records)).filter((record) => safeUrl(record?.sourceUrl)).slice(0, 10)
        .map((record) => ({ url: record.sourceUrl, title: typeof record.name === "string" ? record.name : null }));
      try {
        sessionStorage.setItem("visionPages", JSON.stringify(visionPages));
        sessionStorage.setItem("identifySources", JSON.stringify(list(result.sources).map(({ source, status, url, checkedAt, message }) => ({ source, status, url, checkedAt, message }))));
      } catch {
        throw new Error("제품 확인용 페이지 정보를 저장하지 못했어요. 브라우저 저장 공간 설정을 확인하고 다시 시도해 주세요.");
      }
      showResult(session, result, data.notice);
    }
  } catch (error) {
    if (activeSession !== session) return;
    const message = controller.signal.aborted ? "40초 안에 응답을 받지 못했어요. 다시 시도해 주세요."
      : error instanceof TypeError || error instanceof SyntaxError ? "광고주 조회 서비스에 연결하지 못했어요. 잠시 후 다시 시도해 주세요."
        : error.message || "광고주 정보를 찾지 못했어요. 다시 시도해 주세요.";
    const notice = element("p", "error-message", message);
    notice.setAttribute("role", "alert");
    session.root.replaceChildren(previousButton(session), element("h2", "advertiser-heading", "광고주 정보를 다시 찾아볼까요?"), notice,
      button("다시 시도", () => { void requestAdvertiser(session); }),
      button("처음으로", () => goHome(session), "advertiser-button advertiser-secondary"));
  } finally {
    clearTimeout(timer);
    session.imageBase64 = null;
    payload.imageBase64 = null;
    body = null;
    if (session.controller === controller) session.controller = null;
    if (activeSession === session) session.root.setAttribute("aria-busy", "false");
  }
}

/** 이미지는 한 번만 꺼내 요청 처리 중 메모리에서 사용하고 응답·오류·취소 뒤 참조를 버린다. */
export async function showAdvertiser(confirmedClues) {
  activeSession?.controller?.abort();
  if (activeSession) activeSession.imageBase64 = null;
  const root = document.querySelector("#advertiser");
  if (!root) throw new Error("광고주 결과 영역이 없어요.");
  const extraction = document.querySelector("#extraction-result") ?? document.querySelector("#result");
  if (extraction) { extraction.after(root); extraction.hidden = true; }
  root.classList.remove("hidden");
  root.setAttribute("aria-label", "광고주 식별 결과");
  const session = { root, clues: confirmedClues, imageBase64: takePendingImage(), controller: null, result: null, actions: null, selection: null };
  activeSession = session;
  try { sessionStorage.removeItem("selectedAdvertiser"); } catch { /* 저장이 막힌 경우 선택 시 안내한다. */ }
  await requestAdvertiser(session);
}
