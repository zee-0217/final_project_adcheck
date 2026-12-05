import { makeCandidate, makeEvidence, normalizeDomain, normalizeName } from "./lookup-format.js";
import { compareSeller } from "./ftc.js";

export const SCORE_RULES = {
  ftc_match: { points: 35, grade: "confirmed", source: "ftc_mail_order", text: "공정위 등록 상호가 쇼핑몰 표시와 같아요" },
  meta_page_match: { points: 35, grade: "confirmed", source: "meta_ad_library", text: "Meta 광고 페이지 이름이 브랜드나 계정명과 같아요" },
  meta_copy_match: { points: 25, grade: "confirmed", source: "meta_ad_library", text: "Meta 광고에 입력한 광고 문구가 그대로 있어요", minLength: 8 },
  domain_match: { points: 20, grade: "estimated", source: "user_clue", text: "입력한 도메인과 후보 도메인이 같아요" },
  vision_full: { points: 20, grade: "estimated", source: "vision_web", text: "같은 도메인의 웹페이지에서 전체 이미지가 일치했어요" },
  vision_partial: { points: 10, grade: "estimated", source: "vision_web", text: "같은 도메인의 웹페이지에서 이미지 일부가 일치했어요" },
  name_match: { points: 10, grade: "estimated", source: "user_clue", text: "후보 이름이 브랜드 검색어와 같아요" },
  ftc_name_only: { points: 10, grade: "estimated", source: "ftc_mail_order", text: "상호 검색으로 찾은 공정위 등록 기록이 있어요" },
  ad_name: 10,
};

export const DECISION = {
  confirmedScore: 50,
  minLead: 25,
  minCandidateScore: 10,
  maxCandidates: 3,
};

const RECORD_SOURCES = new Set(["ftc_mail_order", "meta_ad_library", "site_footer"]);
const list = (value) => Array.isArray(value) ? value : [];
const text = (value) => typeof value === "string" && value.trim() ? value.trim() : null;
const normalizeCopy = (value) => typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";

function recordGroups(sources) {
  const groups = [];
  let order = 0;
  for (const source of list(sources)) {
    if (!RECORD_SOURCES.has(source?.source)) continue;
    for (const record of list(source.records)) {
      if (!record || typeof record !== "object" || Array.isArray(record)) continue;
      const domain = normalizeDomain(record.domain);
      const name = text(record.name);
      const normalizedName = normalizeName(name);
      if (!domain && !normalizedName) continue;
      const entry = { source: source.source, record, domain, name, normalizedName, order: order++ };
      const matches = groups.filter((group) =>
        (domain && group.domains.has(domain)) || (normalizedName && group.names.has(normalizedName)));
      const group = matches[0] ?? { domains: new Set(), names: new Set(), entries: [] };
      if (!matches.length) groups.push(group);
      // 나중에 두 그룹을 연결하는 기록이 와도 기존 이름·도메인을 보존하며 함께 합친다.
      for (const other of matches.slice(1)) {
        for (const value of other.domains) group.domains.add(value);
        for (const value of other.names) group.names.add(value);
        group.entries.push(...other.entries);
        groups.splice(groups.indexOf(other), 1);
      }
      if (domain) group.domains.add(domain);
      if (normalizedName) group.names.add(normalizedName);
      group.entries.push(entry);
    }
  }
  for (const group of groups) {
    group.entries.sort((a, b) => a.order - b.order);
    group.domain = group.entries.find((entry) => entry.domain)?.domain ?? null;
    group.name = group.entries.find((entry) => entry.name)?.name ?? null;
    group.key = group.domain ?? normalizeName(group.name);
  }
  return groups;
}

function originalUrl(entry) {
  return text(entry?.record.sourceUrl);
}

/**
 * 외부 기록의 이름·도메인을 묶고, 확인한 첫 브랜드(없으면 계정명)를 추정 후보로 보완한다.
 * 도메인이나 표시 이름이 여러 개면 sources에서 처음 나온 값을 대표값으로 쓴다.
 * registeredDomain은 후보 도메인으로 쓰지 않는다. Vision은 후보를 만들지 않고 도메인 일치의 보조 근거로만 쓴다.
 * @returns {import("./lookup-format.js").Candidate[]}
 */
export function collectCandidates(queries, sources) {
  const candidates = recordGroups(sources).map(({ key, name, domain }) => makeCandidate({ key, name, domain }));
  const name = text(list(queries?.brandTerms).find((term) => term?.from === "clue" && text(term.value))?.value)
    ?? list(queries?.accountNames).map(text).find(Boolean);
  const key = normalizeName(name);
  if (key && !candidates.some((candidate) => normalizeName(candidate.name) === key)) {
    const domainOnly = candidates.filter((candidate) => !text(candidate.name) && candidate.domain);
    const variants = new Set(list(queries?.brandTerms).map((term) => normalizeName(term?.value)).filter(Boolean));
    const merged = domainOnly.find((candidate) => {
      const front = normalizeName(normalizeDomain(candidate.domain)?.split(".")[0]);
      return front && (front.includes(key) || key.includes(front) || variants.has(front));
    }) ?? (domainOnly.length === 1 && list(queries?.domains).some((domain) => domain?.from === "clue" &&
      normalizeDomain(domain.value) === domainOnly[0].domain) ? domainOnly[0] : null);
    const candidate = merged ?? makeCandidate({ key, name, domain: null });
    if (merged) candidate.name = name;
    const evidence = makeEvidence({ type: "ad_name", source: "user_clue",
      text: "광고에 적힌 이름이에요. 아래 링크에서 실제 광고주인지 확인해 보세요", url: null,
      grade: "estimated", points: SCORE_RULES.ad_name });
    candidate.evidence.push(evidence);
    candidate.score += evidence.points;
    if (!merged) candidates.push(candidate);
  }
  return candidates;
}

/**
 * 같은 type은 후보당 한 번만 반영한다. 기존 점수·근거를 재계산하며 입력은 바꾸지 않는다.
 * 도메인 단서 일치에는 외부 기록의 원문 링크를 붙이고, 이름 단서 일치에는 링크를 붙이지 않는다.
 * 광고 문구는 연속 공백을 하나로 합치고, 대소문자나 문장부호는 바꾸지 않고 비교한다.
 * @returns {import("./lookup-format.js").Candidate[]}
 */
export function scoreCandidates(candidates, queries, sources) {
  const groups = recordGroups(sources);
  const brandNames = new Set(list(queries?.brandTerms).map((term) => normalizeName(term?.value)).filter(Boolean));
  const metaNames = new Set([...brandNames, ...list(queries?.accountNames).map(normalizeName).filter(Boolean)]);
  const clueDomains = new Set(list(queries?.domains).filter((item) => item?.from === "clue")
    .map((item) => normalizeDomain(item.value)).filter(Boolean));
  const copies = list(queries?.adCopy).map(normalizeCopy)
    .filter((copy) => Array.from(copy).length >= SCORE_RULES.meta_copy_match.minLength);

  return list(candidates).map((candidate) => {
    const scored = makeCandidate({ key: candidate.key, name: candidate.name, domain: normalizeDomain(candidate.domain) });
    const adName = list(candidate.evidence).find((evidence) => evidence?.type === "ad_name");
    if (adName) {
      scored.evidence.push({ ...adName });
      scored.score = adName.points;
      if (!scored.domain) return scored;
    }
    const group = groups.find((item) => item.key === scored.key ||
      (scored.domain && item.domains.has(scored.domain)) ||
      (normalizeName(scored.name) && item.names.has(normalizeName(scored.name))));
    const entries = group?.entries ?? [];
    const ftc = entries.filter((entry) => entry.source === "ftc_mail_order");
    const footer = entries.filter((entry) => entry.source === "site_footer");
    const meta = entries.filter((entry) => entry.source === "meta_ad_library");
    const seen = new Set();
    function add(type, entry) {
      if (seen.has(type)) return;
      seen.add(type);
      const rule = SCORE_RULES[type];
      scored.evidence.push(makeEvidence({ type, source: rule.source, text: rule.text,
        url: originalUrl(entry), grade: rule.grade, points: rule.points }));
    }

    const ftcMatch = ftc.find((entry) => entry.record.detail?.searchedBy === "brno" && footer.some((site) => {
      const match = compareSeller(site.record, entry.record);
      return match.brnoMatch && match.nameMatch;
    }));
    if (ftcMatch) add("ftc_match", ftcMatch);
    const metaPage = meta.find((entry) => entry.normalizedName && metaNames.has(entry.normalizedName));
    if (metaPage) add("meta_page_match", metaPage);
    const metaCopy = meta.find((entry) => list(entry.record.detail?.creativeBodies)
      .some((body) => copies.some((copy) => normalizeCopy(body).includes(copy))));
    if (metaCopy) add("meta_copy_match", metaCopy);
    if (scored.domain && clueDomains.has(scored.domain)) {
      add("domain_match", entries.find((entry) => entry.domain === scored.domain));
    }
    const hasVisionAnchor = ftc.length > 0 || footer.length > 0 ||
      [...list(candidate.evidence), ...scored.evidence].some((evidence) => evidence?.source === "user_clue");
    const vision = scored.domain && hasVisionAnchor ? list(sources)
      .filter((source) => source?.source === "vision_web").flatMap((source) => list(source.records))
      .filter((record) => record && !record.detail?.isSocial && normalizeDomain(record.domain) === scored.domain) : [];
    const full = vision.find((record) => record.detail?.match === "full");
    if (full) add("vision_full", { record: full });
    const partial = vision.find((record) => record.detail?.match === "partial");
    if (partial) add("vision_partial", { record: partial });
    const candidateName = normalizeName(scored.name);
    if (candidateName && brandNames.has(candidateName)) {
      add("name_match", null);
    }
    const nameOnly = ftc.find((entry) => entry.record.detail?.searchedBy === "name");
    if (nameOnly) add("ftc_name_only", nameOnly);
    scored.score = scored.evidence.reduce((sum, evidence) => sum + evidence.points, 0);
    scored.grade = scored.evidence.some((evidence) => evidence.grade === "confirmed") ? "confirmed" : "estimated";
    return scored;
  }).sort(rank);
}

function rank(a, b) {
  return b.score - a.score || a.key.localeCompare(b.key, "ko");
}

/** 점수·확정 근거·2위와의 격차를 모두 만족해야 확정한다. 입력 배열은 바꾸지 않는다. */
export function decide(scored) {
  const ranked = [...list(scored)].sort(rank);
  const [first, second] = ranked;
  if (first?.grade === "confirmed" && first.score >= DECISION.confirmedScore &&
      (!second || first.score - second.score >= DECISION.minLead)) {
    return { status: "confirmed", candidates: [first] };
  }
  const candidates = ranked.filter((candidate) => candidate.score >= DECISION.minCandidateScore).slice(0, DECISION.maxCandidates);
  return { status: candidates.length ? "candidates" : "none", candidates };
}
