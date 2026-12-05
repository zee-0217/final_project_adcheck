import { CATEGORY_LABELS, PLATFORM_LABELS, CLUE_SOURCE_LABELS } from "./labels.js";

// URL 제안 응답과 진행 중인 요청은 페이지 메모리에서만 재사용한다.
const officialSiteCache = new Map();

function entry(value, source = "ai", isNew = false) {
  return { value: value ?? "", source, initialValue: value ?? "", initialSource: source, isNew };
}

export function updateClueValue(item, value) {
  item.value = value;
  item.source = item.isNew || !item.initialValue.trim()
    ? "user" : value === item.initialValue ? item.initialSource : "edited";
}

/** 서버 원본과 수정용 값을 분리한다. 사용자 입력과 정확히 일치하는 값은 직접 입력으로 표시한다. */
export function createCluesState(clues, userText = {}, userPlatform = "unknown") {
  const fromUser = (value, text) => Boolean(value?.trim() && text?.trim() &&
    [text.trim(), ...text.split(/\r?\n/).map((line) => line.trim())].includes(value.trim()));
  const platformLabel = Object.hasOwn(PLATFORM_LABELS, userPlatform) ? PLATFORM_LABELS[userPlatform] : userPlatform;
  const platformSource = platformLabel !== PLATFORM_LABELS.unknown && platformLabel === clues.platform_guess ? "user" : "ai";
  return {
    brands: clues.brands.map((brand) => entry(brand.text, brand.evidence === "user_text" ? "user" : "ai")),
    adCopy: clues.ad_copy.map((value) => entry(value, fromUser(value, userText.adCopy) ? "user" : "ai")),
    urls: clues.urls.map((value) => entry(value, fromUser(value, userText.urlOrAccount) ? "user" : "ai")),
    accountName: entry(clues.account_name, fromUser(clues.account_name, userText.urlOrAccount) ? "user" : "ai"),
    productName: entry(clues.product_name),
    productCategory: entry(clues.product_category === CATEGORY_LABELS.unknown ? "" : clues.product_category),
    platform: entry(clues.platform_guess === PLATFORM_LABELS.unknown ? "" : clues.platform_guess, platformSource),
    aiOriginal: structuredClone(clues),
  };
}

export function hasSearchClue(state) {
  return [...state.brands, ...state.urls, state.accountName].some((item) => item.value.trim());
}

export function buildConfirmedClues(state) {
  const valueWithSource = (item) => item.value.trim() ? { value: item.value, source: item.source } : null;
  const list = (items) => items.map(valueWithSource).filter(Boolean);
  return {
    brands: list(state.brands),
    adCopy: list(state.adCopy),
    urls: list(state.urls),
    accountName: valueWithSource(state.accountName),
    productName: valueWithSource(state.productName),
    productCategory: valueWithSource(state.productCategory),
    platform: valueWithSource(state.platform),
    aiOriginal: structuredClone(state.aiOriginal),
  };
}

async function createThumbnail(file) {
  const url = URL.createObjectURL(file);
  const image = new Image();
  let canvas;
  try {
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 320 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  } finally {
    image.removeAttribute("src");
    URL.revokeObjectURL(url);
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}

/** 이미지는 대조용 축소본만 메모리에 두며, sessionStorage나 콘솔에는 넣지 않는다. */
export async function renderClues(container, { clues, image = null, userText = {}, platform = "unknown", onHome, onBack }) {
  let state = createCluesState(clues, userText, platform);
  let isFinding = false;
  let destroyed = false;
  let thumbnailUrl = null;
  let thumbnail = null;
  const hadImage = Boolean(image);
  if (image) {
    try { thumbnail = await createThumbnail(image); } catch { /* 미리보기 없이도 단서 수정을 계속한다. */ }
  }
  image = null;

  container.innerHTML = `
    <div class="clues-screen">
      <button id="clues-back" class="screen-back" type="button">← 이전으로</button>
      <h2 id="clues-heading" tabindex="-1">AI가 광고에서 읽은 단서예요</h2>
      <p>틀린 부분은 고쳐 주세요. 고친 내용으로 광고주를 찾아요.</p>
      <figure id="clues-preview" class="clues-preview" hidden>
        <img alt="단서와 대조할 광고 이미지 축소본">
        <figcaption>광고 이미지와 아래 단서를 비교해 주세요.</figcaption>
      </figure>
      <p id="clues-preview-error" class="field-note" hidden>미리보기를 만들지 못했어요. 읽은 단서는 아래에서 고칠 수 있어요.</p>
      <p id="quality-guidance" class="field-note" hidden>글자가 잘 보이게 다시 캡처하거나, 기억나는 문구를 함께 입력해 주세요</p>
      <p id="ad-guidance" class="field-note" hidden>광고 화면이 아닌 것 같아요</p>
      <form id="clues-form" class="clues-form">
        <div id="clues-fields"></div>
        <p id="clues-required" class="field-note">브랜드, URL, 광고 계정명 중 하나 이상 입력해 주세요.</p>
        <p id="clues-error" class="error-message" role="alert"></p>
        <button id="confirm-clues" class="confirm-button" type="submit" aria-describedby="clues-required">이 단서로 찾기</button>
      </form>
    </div>
  `;
  const form = container.querySelector("#clues-form");
  const fields = container.querySelector("#clues-fields");
  const confirm = container.querySelector("#confirm-clues");
  const required = container.querySelector("#clues-required");
  const error = container.querySelector("#clues-error");
  const preview = container.querySelector("#clues-preview");
  const back = container.querySelector("#clues-back");
  const advertiser = document.querySelector("#advertiser");
  back.addEventListener("click", () => {
    if (!isFinding && !destroyed) onBack?.();
  });

  function restoreClues() {
    if (destroyed) return;
    advertiser.classList.add("hidden");
    advertiser.replaceChildren();
    container.hidden = false;
    isFinding = false;
    back.disabled = false;
    updateConfirm();
    try { sessionStorage.removeItem("selectedAdvertiser"); } catch { /* 이전 화면 복원은 계속한다. */ }
    container.querySelector("#clues-heading").focus();
  }
  advertiser?.addEventListener("advertiser:back", restoreClues);
  advertiser?.addEventListener("advertiser:home", onHome, { once: true });

  if (thumbnail) {
    thumbnailUrl = URL.createObjectURL(thumbnail);
    preview.querySelector("img").src = thumbnailUrl;
    preview.hidden = false;
  }
  thumbnail = null;
  container.querySelector("#clues-preview-error").hidden = !hadImage || Boolean(thumbnailUrl);
  container.querySelector("#quality-guidance").hidden = !["low", "cropped"].includes(clues.image_quality);
  container.querySelector("#ad-guidance").hidden = !hadImage || clues.is_ad !== false;

  function releaseThumbnail() {
    preview.querySelector("img").removeAttribute("src");
    if (thumbnailUrl) URL.revokeObjectURL(thumbnailUrl);
    thumbnailUrl = null;
  }

  function updateConfirm() {
    confirm.disabled = isFinding || !hasSearchClue(state);
    required.hidden = hasSearchClue(state);
    error.textContent = "";
  }

  function updateSource(badge, item, category = false) {
    badge.hidden = !item.value.trim();
    badge.dataset.source = item.source;
    badge.textContent = category && item.source === "ai"
      ? "추정" : { ai: "AI가 읽음", user: "직접 입력", edited: "직접 고침" }[item.source];
  }

  function addArrayField(key, label) {
    const section = document.createElement("section");
    section.className = "clue-field";
    section.dataset.field = key;
    section.innerHTML = `
      <h3 id="clue-${key}-label">${label}</h3>
      <p class="field-note empty-clue">찾지 못했어요</p>
      <ul class="clue-chips" aria-labelledby="clue-${key}-label"></ul>
      <button class="add-clue" type="button" aria-label="${label} 추가">+ 추가</button>
    `;
    const list = section.querySelector("ul");
    const empty = section.querySelector(".empty-clue");
    const add = section.querySelector(".add-clue");
    let editors = new Map();
    let urlEntry = null;
    let urlInput = null;
    function updateArraySource(badge, item) {
      updateSource(badge, item);
      if (key === "urls" && item.source === "official_guess") badge.textContent = CLUE_SOURCE_LABELS.official_guess;
    }

    if (key === "urls") {
      urlEntry = document.createElement("div");
      urlEntry.className = "field";
      urlEntry.innerHTML = `
        <p id="clue-urls-guidance" class="field-note">광고의 '더 알아보기'나 '구매하기'를 눌러 열린 쇼핑몰 주소를 복사해 붙여 주세요. 판매자 정보를 확인하는 데 쓰여요.</p>
        <input type="text" inputmode="url" autocapitalize="off" spellcheck="false" aria-label="쇼핑몰 주소 입력" aria-describedby="clue-urls-guidance" placeholder="쇼핑몰 주소를 붙여 주세요">
        <button type="button" disabled>추가</button>
      `;
      empty.after(urlEntry);
      urlInput = urlEntry.querySelector("input");
      const urlAdd = urlEntry.querySelector("button");
      const addUrl = () => {
        const value = urlInput.value.trim();
        if (!value) return;
        state.urls = state.urls.filter((item) => item.value.trim());
        state.urls.push(entry(value, "user", true));
        urlInput.value = "";
        urlAdd.disabled = true;
        drawChips();
        list.lastElementChild.querySelector(".edit-clue").focus();
      };
      urlInput.addEventListener("input", () => { urlAdd.disabled = !urlInput.value.trim(); });
      urlInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.isComposing) {
          event.preventDefault();
          addUrl();
        }
      });
      urlAdd.addEventListener("click", addUrl);

      const name = state.brands.find((item) => item.value.trim())?.value.trim();
      if (name && !state.urls.some((item) => item.value.trim())) {
        const suggestion = document.createElement("div");
        suggestion.className = "official-site-suggestion";
        suggestion.setAttribute("role", "status");
        suggestion.setAttribute("aria-live", "polite");
        urlEntry.querySelector("#clue-urls-guidance").after(suggestion);
        let cancelled = false;
        const cancelSuggestion = () => {
          cancelled = true;
          suggestion.replaceChildren();
          suggestion.hidden = true;
        };
        urlInput.addEventListener("input", cancelSuggestion);
        urlAdd.addEventListener("click", cancelSuggestion);
        fields.addEventListener("input", (event) => {
          if (event.composedPath().some((node) => ["brands", "urls"].includes(node.dataset?.field))) cancelSuggestion();
        });
        fields.addEventListener("click", (event) => {
          if (event.target.closest?.(".delete-clue") &&
              event.composedPath().some((node) => node.dataset?.field === "brands")) cancelSuggestion();
        });
        requestAnimationFrame(async () => {
          if (cancelled || destroyed) return;
          suggestion.textContent = "공식 사이트를 찾는 중이에요…";
          const cacheKey = name.normalize("NFKC").toLowerCase();
          if (!officialSiteCache.has(cacheKey)) {
            officialSiteCache.set(cacheKey, (async () => {
              try {
                const response = await fetch("/api/official-site", { method: "POST",
                  headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
                  signal: AbortSignal.timeout(60_000) });
                const data = await response.json();
                if (["found", "not_found", "ai_limit"].includes(data?.reason)) return data;
                return { officialSiteGuess: null, reason: [429, 502, 503, 504].includes(response.status) ? "ai_limit" : "not_found" };
              } catch {
                return { officialSiteGuess: null, reason: "ai_limit" };
              }
            })());
          }
          const result = await officialSiteCache.get(cacheKey);
          if (cancelled || destroyed || state.urls.some((item) => item.value.trim())) return;
          suggestion.replaceChildren();
          const guess = result.officialSiteGuess;
          if (result.reason === "found" && typeof guess?.domain === "string" && guess.domain.trim()) {
            const title = document.createElement("p");
            title.textContent = `공식 사이트로 추정돼요: ${guess.domain}`;
            const evidence = document.createElement("p");
            evidence.className = "field-note";
            evidence.textContent = guess.method === "footer" ? `사이트 하단 상호: ${guess.footerName}`
              : guess.method === "title" ? `사이트 제목: ${guess.siteTitle}. 하단 상호는 확인하지 못했어요`
              : "검색 결과로 찾았어요. 하단 상호는 확인하지 못했어요";
            const warning = document.createElement("p");
            warning.className = "official-site-warning";
            warning.textContent = "광고 속 주소가 아니에요";
            const accept = document.createElement("button");
            accept.type = "button";
            accept.className = "official-site-add";
            accept.textContent = "추가";
            accept.addEventListener("click", () => {
              if (cancelled || destroyed || state.urls.some((item) => item.value.trim())) return;
              state.urls = state.urls.filter((item) => item.value.trim());
              state.urls.push(entry(`https://${guess.domain}`, "official_guess"));
              cancelSuggestion();
              drawChips();
              list.lastElementChild.querySelector(".edit-clue").focus();
            });
            suggestion.append(title, evidence, warning, accept);
          } else {
            suggestion.textContent = result.reason === "ai_limit"
              ? "지금은 AI 사용량이 많아 공식 사이트를 찾지 못했어요. 주소를 직접 붙여 넣어 주세요"
              : "공식 사이트를 확인하지 못했어요";
          }
        });
      }
    }

    function updateEmpty() {
      empty.hidden = state[key].some((item) => item.value.trim());
      if (urlEntry) {
        urlEntry.hidden = empty.hidden;
        add.hidden = !empty.hidden;
      }
      updateConfirm();
    }

    function drawChips() {
      list.replaceChildren();
      editors = new Map();
      if (!state[key].length && key !== "urls") state[key].push(entry("", "user", true));
      for (const item of state[key]) {
        const chip = document.createElement("li");
        chip.className = "clue-chip";
        chip.innerHTML = `
          <span class="chip-value"></span>
          <input class="clue-input" type="text" hidden>
          <small class="clue-source"></small>
          <div class="chip-actions">
            <button class="edit-clue" type="button">수정</button>
            <button class="delete-clue" type="button">삭제</button>
          </div>
        `;
        const text = chip.querySelector(".chip-value");
        const input = chip.querySelector("input");
        const source = chip.querySelector(".clue-source");
        const edit = chip.querySelector(".edit-clue");
        const remove = chip.querySelector(".delete-clue");
        input.value = item.value;
        input.placeholder = `${label} 입력`;
        input.setAttribute("aria-label", `${label} 입력·수정`);
        edit.setAttribute("aria-label", `${label} 수정·완료`);
        remove.setAttribute("aria-label", `${label} 삭제`);
        text.textContent = item.value || "찾지 못했어요";
        updateArraySource(source, item);

        function setEditing(editing, focus = false) {
          input.hidden = !editing;
          text.hidden = editing;
          edit.textContent = editing ? "완료" : "수정";
          if (focus) input.focus();
        }
        editors.set(item, () => setEditing(true, true));
        setEditing(!item.value.trim());
        edit.addEventListener("click", () => setEditing(input.hidden, input.hidden));
        input.addEventListener("keydown", (event) => {
          if (event.key === "Enter" && !event.isComposing) {
            event.preventDefault();
            setEditing(false);
            edit.focus();
          }
        });
        input.addEventListener("input", () => {
          updateClueValue(item, input.value);
          text.textContent = item.value || "찾지 못했어요";
          updateArraySource(source, item);
          updateEmpty();
        });
        remove.addEventListener("click", () => {
          state[key].splice(state[key].indexOf(item), 1);
          drawChips();
          if (urlEntry && !urlEntry.hidden) urlInput.focus();
          else add.focus();
        });
        list.append(chip);
      }
      updateEmpty();
    }

    add.addEventListener("click", () => {
      let item = state[key].find((value) => !value.value.trim());
      if (!item) {
        item = entry("", "user", true);
        state[key].push(item);
        drawChips();
      }
      editors.get(item)();
    });
    fields.append(section);
    drawChips();
  }

  function addSingleField(key, label, labels = null) {
    const section = document.createElement("div");
    section.className = "clue-field field";
    section.dataset.field = key;
    section.innerHTML = `
      <label for="clue-${key}">${label}</label>
      <p class="field-note empty-clue">찾지 못했어요</p>
      <small class="clue-source"></small>
    `;
    const input = document.createElement(labels ? "select" : "input");
    input.id = `clue-${key}`;
    if (labels) {
      input.append(new Option("찾지 못했어요", ""));
      for (const label of Object.values(labels)) input.append(new Option(label, label));
    } else {
      input.type = "text";
      input.placeholder = "찾지 못했어요";
    }
    input.value = state[key].value;
    section.querySelector(".empty-clue").before(input);
    const source = section.querySelector(".clue-source");
    const empty = section.querySelector(".empty-clue");
    function update() {
      empty.hidden = Boolean(state[key].value.trim());
      updateSource(source, state[key], key === "productCategory");
      updateConfirm();
    }
    input.addEventListener(labels ? "change" : "input", () => {
      updateClueValue(state[key], input.value);
      update();
    });
    fields.append(section);
    update();
  }

  addArrayField("brands", "브랜드");
  addArrayField("adCopy", "광고 문구");
  addArrayField("urls", "URL");
  addSingleField("accountName", "광고 계정명");
  addSingleField("productName", "제품명");
  addSingleField("productCategory", "제품 분류", CATEGORY_LABELS);
  addSingleField("platform", "광고를 본 곳", PLATFORM_LABELS);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    updateConfirm();
    if (confirm.disabled) return;
    const confirmedClues = buildConfirmedClues(state);
    try {
      sessionStorage.setItem("confirmedClues", JSON.stringify(confirmedClues));
    } catch {
      error.textContent = "단서를 저장하지 못했어요. 브라우저의 저장 공간 설정을 확인하고 다시 눌러 주세요.";
      return;
    }
    console.log(confirmedClues);
    isFinding = true;
    back.disabled = true;
    updateConfirm();
    void import("./advertiser.js").then(({ showAdvertiser }) => {
      if (destroyed) return;
      return showAdvertiser(confirmedClues);
    }).catch(() => {
      if (destroyed) return;
      container.hidden = false;
      error.textContent = "광고주 조회 화면을 열지 못했어요. 다시 시도해 주세요.";
    }).finally(() => {
      if (destroyed) return;
      isFinding = false;
      back.disabled = false;
      confirm.disabled = !hasSearchClue(state);
    });
  });

  return {
    destroy() {
      destroyed = true;
      advertiser?.removeEventListener("advertiser:back", restoreClues);
      advertiser?.removeEventListener("advertiser:home", onHome);
      releaseThumbnail();
      state = null;
      container.replaceChildren();
    },
  };
}
