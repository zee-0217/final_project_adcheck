import { makePurchase } from "./product-format.js";
import { buildProductLinks } from "./product-queries.js";
import { normalizeDomain, normalizeName } from "./lookup-format.js";

// site-footer.js의 입점형 목록은 export되지 않는다. 같은 목록에 이번 단계의 판매처를 더한다.
const STORE_DOMAINS = [
  "smartstore.naver.com", "brand.naver.com", "coupang.com", "11st.co.kr",
  "gmarket.co.kr", "auction.co.kr", "ssg.com", "lotteon.com", "oliveyoung.co.kr",
  "kurly.com", "musinsa.com", "29cm.co.kr", "zigzag.kr", "ably.co.kr", "a-bly.com",
];
const MAX_SALE_PAGES = 3;
const text = (value) => typeof value === "string" && value.trim() ? value.trim() : null;
const isStore = (domain) => STORE_DOMAINS.some((store) => domain === store || domain.endsWith(`.${store}`));

function pageInfo(page) {
  const value = text(page?.url);
  if (!value) return null;
  try {
    const url = new URL(value);
    const domain = normalizeDomain(value);
    if (!domain || !["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
    return { url: value, domain, title: text(page.title) };
  } catch { return null; }
}

/**
 * 공식몰 → 판매 페이지(입점 판매자 포함 최대 3개) → 검색 링크 순서로 모은다.
 * 동일 URL은 앞의 구매처를 남긴다. 루트의 / 등 URL 표기 차이도 중복으로 처리한다.
 * 페이지를 열거나 AI·외부 API를 호출하지 않으며 입력을 수정하지 않는다.
 * @param {{productQuery?: Object|null, selectedAdvertiser?: Object|null,
 *   visionPages?: Array<{url: string, title: string|null}>}} [input]
 * @returns {import("./product-format.js").Purchase[]}
 */
export function collectPurchases({ productQuery, selectedAdvertiser, visionPages = [] } = {}) {
  const purchases = [];
  const seen = new Set();
  const pages = (Array.isArray(visionPages) ? visionPages : []).map(pageInfo).filter(Boolean);
  const hasProduct = productQuery?.hasProduct !== false;
  const domain = selectedAdvertiser?.selectedBy === "none" ? null : normalizeDomain(productQuery?.advertiserDomain);
  let saleCount = 0;
  function add(purchase) {
    const key = new URL(purchase.url).href;
    if (seen.has(key) || (purchase.kind === "sale_page" && saleCount >= MAX_SALE_PAGES)) return;
    seen.add(key);
    purchases.push(purchase);
    if (purchase.kind === "sale_page") saleCount++;
  }

  if (domain) {
    const store = isStore(domain);
    if (!store || hasProduct) {
      const page = pages.find((item) => item.domain === domain);
      add(makePurchase({
        name: text(productQuery?.advertiserName) ?? text(selectedAdvertiser?.name),
        url: page?.url ?? `https://${domain}`, domain,
        kind: store ? "sale_page" : "official",
        grade: selectedAdvertiser?.grade === "confirmed" ? "confirmed" : "estimated",
        source: store ? "sale_page" : "official_mall",
        note: store ? "입점 판매자 페이지예요" : selectedAdvertiser?.basis === "official_guess"
          ? "광고 속 이름으로 추정한 공식 사이트예요" : null,
      }));
    }
  }
  if (!hasProduct) return purchases;

  const names = [productQuery?.brand, productQuery?.productName].map(normalizeName).filter(Boolean);
  for (const page of pages) {
    if (saleCount >= MAX_SALE_PAGES) break;
    if (!isStore(page.domain) || !names.some((name) => normalizeName(page.title).includes(name))) continue;
    add(makePurchase({ name: page.title, url: page.url, domain: page.domain, kind: "sale_page",
      grade: "estimated", source: "sale_page", note: "광고와 같은 이미지가 올라온 판매 페이지예요" }));
  }
  for (const link of buildProductLinks(productQuery)) {
    // 검색 링크의 label은 구매처 형식의 name에 그대로 담는다.
    add(makePurchase({ name: link.label, url: link.url, domain: normalizeDomain(link.url),
      kind: "search_link", grade: "manual", source: link.source }));
  }
  return purchases;
}
