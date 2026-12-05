import { CATEGORY_LABELS } from "../public/js/labels.js";
import { normalizeDomain } from "./lookup-format.js";

// 현재 분류 중 실물 제품이 없는 분류. 저장된 한국어 이름과 분류 키를 모두 받는다.
export const NO_PRODUCT_HINTS = new Set([
  "investment_finance", CATEGORY_LABELS.investment_finance,
  "education", CATEGORY_LABELS.education,
  "app_game", CATEGORY_LABELS.app_game,
  "travel_leisure", CATEGORY_LABELS.travel_leisure,
  "service", CATEGORY_LABELS.service,
]);

const NAVER_SHOPPING_URL = "https://search.shopping.naver.com/search/all?query=";
const COUPANG_URL = "https://www.coupang.com/np/search?q=";
const text = (value) => typeof value === "string" && value.trim() ? value.trim() : null;

function productKeyword(brand, productName) {
  const seen = new Set();
  const words = [];
  for (const value of [brand, productName]) {
    for (const word of value?.split(/\s+/u) ?? []) {
      const key = word.normalize("NFKC").toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      words.push(word);
    }
  }
  return words.join(" ") || null;
}

/**
 * 확인한 단서의 value/source 형식과 selectedAdvertiser를 읽는다. AI·외부 요청은 사용하지 않는다.
 * @param {{confirmedClues?: Object|null, selectedAdvertiser?: Object|null}} [input]
 * @returns {{productName: string|null, brand: string|null, advertiserName: string|null,
 *   advertiserDomain: string|null, categoryHint: string|null, keyword: string|null, hasProduct: boolean}}
 */
export function buildProductQuery({ confirmedClues, selectedAdvertiser } = {}) {
  const productName = text(confirmedClues?.productName?.value);
  const brand = Array.isArray(confirmedClues?.brands)
    ? confirmedClues.brands.map((item) => text(item?.value)).find(Boolean) ?? null : null;
  const categoryHint = text(confirmedClues?.productCategory?.value);
  const advertiser = selectedAdvertiser?.selectedBy === "none" ? null : selectedAdvertiser;
  const advertiserName = text(advertiser?.name);
  const advertiserDomain = normalizeDomain(advertiser?.domain);
  return {
    productName, brand, advertiserName, advertiserDomain, categoryHint,
    keyword: productKeyword(brand, productName) ?? advertiserName,
    hasProduct: Boolean(productName || brand) && !NO_PRODUCT_HINTS.has(categoryHint),
  };
}

/** 검색 결과 페이지를 가져오지 않고 직접 확인용 링크만 만든다. */
export function buildProductLinks(productQuery) {
  if (productQuery?.hasProduct === false) return [];
  const keyword = text(productQuery?.keyword);
  if (!keyword) return [];
  const query = encodeURIComponent(keyword);
  return [
    { source: "naver_shopping_link", label: "네이버쇼핑에서 직접 찾기", url: NAVER_SHOPPING_URL + query },
    { source: "coupang_link", label: "쿠팡에서 직접 찾기", url: COUPANG_URL + query },
  ];
}
