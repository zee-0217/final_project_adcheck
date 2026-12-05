import { normalizeDomain } from "./lookup-format.js";

// 주소 형식은 이 두 상수에서만 관리한다. 실제 페이지를 요청하지 않는다.
const GOOGLE_TRANSPARENCY_URLS = {
  domain: "https://adstransparency.google.com/?region=KR&domain={domain}",
  name: "https://adstransparency.google.com/?region=KR",
};
const META_AD_LIBRARY_URL = "https://www.facebook.com/ads/library/?active_status=all&ad_type=all&country=KR&q={query}&search_type=keyword_unordered&media_type=all";

/**
 * @param {{brandTerms: Array<{value: string, from: "clue"|"ai"}>, domains: Array<{value: string, from: "clue"|"ai"}>, accountNames: string[], adCopy: string[]}} queries
 * @returns {Array<{source: "google_transparency"|"meta_ad_library", label: string, url: string}>}
 * Google은 단서 도메인만 사용한다. Meta는 브랜드 검색어 다음 계정명 순서로
 * 중복과 빈 값을 빼고 앞의 두 검색어를 사용한다. 네트워크·AI 호출은 하지 않는다.
 */
export function buildLinks(queries) {
  const input = queries ?? {};
  const links = [];
  const domains = new Set();
  for (const item of Array.isArray(input.domains) ? input.domains : []) {
    if (item?.from !== "clue") continue;
    const domain = normalizeDomain(item.value);
    if (domain) domains.add(domain);
  }
  for (const domain of domains) {
    links.push({
      source: "google_transparency",
      label: `Google 광고 투명성 센터에서 ${domain} 광고 보기`,
      url: GOOGLE_TRANSPARENCY_URLS.domain.replace("{domain}", encodeURIComponent(domain)),
    });
  }
  if (!domains.size) {
    links.push({
      source: "google_transparency",
      label: "Google 광고 투명성 센터에서 이름으로 찾기",
      url: GOOGLE_TRANSPARENCY_URLS.name,
    });
  }

  const brands = Array.isArray(input.brandTerms) ? input.brandTerms.map((item) => item?.value) : [];
  const accounts = Array.isArray(input.accountNames) ? input.accountNames : [];
  const terms = [...new Set([...brands, ...accounts]
    .filter((value) => typeof value === "string" && value.trim())
    .map((value) => value.trim()))].slice(0, 2);
  for (const term of terms) {
    links.push({
      source: "meta_ad_library",
      label: `Meta 광고 라이브러리에서 '${term}' 찾기`,
      url: META_AD_LIBRARY_URL.replace("{query}", encodeURIComponent(term)),
    });
  }
  return links;
}
