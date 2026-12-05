import { PLATFORM_LABELS } from "./labels.js";
import { extractClues, ExtractionError } from "./api.js";
import { renderClues } from "./clues.js";
import { resizeImage } from "./resize.js";

const MAX_SIZE = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
let pendingImage = null;

/** 축소 이미지 Base64를 메모리에서 읽는다. 파일·브라우저 저장소에는 보관하지 않는다. */
export function takePendingImage() {
  return pendingImage;
}

/** 처음으로 돌아가거나 새 이미지를 선택할 때 보관한 이미지를 비운다. */
export function clearPendingImage() {
  pendingImage = null;
}

async function createPendingImage(file) {
  if (!file) return null;
  try {
    const resized = await resizeImage(file);
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result.split(",")[1] : null);
      reader.onerror = reader.onabort = () => resolve(null);
      reader.readAsDataURL(resized);
    });
  } catch {
    // 추가 이미지 준비에 실패해도 이미 읽은 단서는 그대로 확인할 수 있다.
    return null;
  }
}

export function initUpload(container) {
  container.querySelector("#upload-content").innerHTML = `
    <form class="upload-form">
      <section id="capture-panel" role="tabpanel" aria-labelledby="capture-tab">
        <h2 id="upload-heading">광고 이미지 선택</h2>
        <div class="privacy-guide">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="6" y="10" width="12" height="10" rx="3"/><path d="M9 10V7a3 3 0 0 1 6 0v3M12 14v2"/></svg>
          <div>
            <p class="privacy-notice">광고 부분만 잘라서 올려 주세요. 다른 사람의 얼굴이나 대화가 보이지 않게요.</p>
            <p class="privacy-detail">올린 이미지는 분석 후 바로 삭제돼요.</p>
          </div>
        </div>
        <div class="drop-zone" id="drop-zone">
          <input class="visually-hidden" id="image-input" type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" tabindex="-1">
          <div id="empty-preview">
            <span class="upload-symbol" aria-hidden="true"><svg viewBox="0 0 40 40" fill="none"><rect x="7" y="7" width="26" height="26" rx="7"/><path d="m11 27 7-8 6 6 5-5M14 14h.01M26 5v8M22 9h8"/></svg></span>
            <p class="drop-title">광고 캡처를 골라 주세요</p>
            <button id="choose-image" type="button" aria-describedby="file-help">이미지 선택</button>
            <p class="drop-hint">PC에서는 여기에 이미지를 끌어다 놓아도 돼요.</p>
          </div>
          <div id="selected-preview" hidden>
            <img id="image-preview" alt="선택한 광고 이미지 미리보기">
            <p id="file-name"></p>
            <div class="image-actions">
              <button id="replace-image" type="button">다시 고르기</button>
              <button id="remove-image" type="button">지우기</button>
            </div>
          </div>
          <p id="file-help" class="file-help">PNG, JPG, WEBP · 최대 10MB · 이미지 1장</p>
          <p class="drop-hint">복사한 이미지는 Ctrl+V 또는 ⌘+V로 붙여넣을 수 있어요.</p>
        </div>
      </section>
      <section id="text-panel" role="tabpanel" aria-labelledby="text-tab" hidden>
        <h2>광고에 나온 내용을 적어 주세요</h2>
        <div class="text-fields">
          <div class="field">
            <label for="ad-brand">브랜드·쇼핑몰 이름</label>
            <input id="ad-brand" name="brand" type="text" placeholder="예: 광고에 나온 브랜드 이름">
          </div>
          <div class="field">
            <label for="ad-phrase">광고 문구</label>
            <input id="ad-phrase" name="phrase" type="text" placeholder="기억나는 광고 문구를 적어 주세요">
          </div>
          <div class="field">
            <label for="ad-identifier">광고에 나온 URL·계정명</label>
            <input id="ad-identifier" name="identifier" type="text" placeholder="예: example.com 또는 @계정명" autocapitalize="none" spellcheck="false">
          </div>
        </div>
      </section>
      <p id="upload-error" class="error-message" role="alert"></p>
      <div class="loading-state">
        <span id="upload-spinner" class="loading-spinner" aria-hidden="true" hidden></span>
        <p id="upload-status" role="status"></p>
      </div>
      <div class="field">
        <label for="ad-source">광고를 본 곳 <span>(선택)</span></label>
        <select id="ad-source" name="source">
          ${["unknown", ...Object.keys(PLATFORM_LABELS).filter((key) => key !== "unknown")]
            .map((key) => `<option value="${key}"${key === "unknown" ? " selected" : ""}>${PLATFORM_LABELS[key]}</option>`)
            .join("")}
        </select>
      </div>
      <button class="confirm-button" type="submit" disabled>확인하기</button>
      <button id="retry-extraction" type="button" hidden>다시 시도</button>
      <p class="form-footnote">AI가 읽은 단서는 다음 화면에서 고칠 수 있어요.</p>
    </form>
    <section id="extraction-result" aria-label="단서 확인" hidden></section>
  `;

  const form = container.querySelector("form");
  const input = container.querySelector("#image-input");
  const zone = container.querySelector("#drop-zone");
  const empty = container.querySelector("#empty-preview");
  const selected = container.querySelector("#selected-preview");
  const preview = container.querySelector("#image-preview");
  const error = container.querySelector("#upload-error");
  const status = container.querySelector("#upload-status");
  const spinner = container.querySelector("#upload-spinner");
  const retryButton = container.querySelector("#retry-extraction");
  const resultSection = container.querySelector("#extraction-result");
  const modeTabs = container.querySelector(".mode-tabs");
  let reviewController = null;
  let currentScreen = "upload";
  let selectedFile = null;
  let previewUrl = null;
  let selectionVersion = 0;
  let dragDepth = 0;
  let isBusy = false;
  let isSelecting = false;

  const tabs = [container.querySelector("#capture-tab"), container.querySelector("#text-tab")];
  const panels = [container.querySelector("#capture-panel"), container.querySelector("#text-panel")];
  const confirmButton = container.querySelector(".confirm-button");
  const textInputs = [form.elements.brand, form.elements.phrase, form.elements.identifier];

  function updateConfirmButton() {
    confirmButton.disabled = isBusy || isSelecting ||
      (!selectedFile && !textInputs.some((field) => field.value.trim()));
  }

  function clearFeedback() {
    reviewController?.destroy();
    reviewController = null;
    resultSection.hidden = true;
    retryButton.hidden = true;
    error.textContent = "";
    status.textContent = "";
  }

  function setBusy(busy) {
    isBusy = busy;
    form.setAttribute("aria-busy", String(busy));
    form.querySelectorAll("input, select, button").forEach((control) => { control.disabled = busy; });
    tabs.forEach((tab) => { tab.disabled = busy; });
    spinner.hidden = !busy;
    confirmButton.textContent = busy ? "읽는 중…" : "확인하기";
    updateConfirmButton();
  }

  function returnHome() {
    clearPendingImage();
    clearFeedback();
    form.reset();
    clearImage();
    currentScreen = "upload";
    form.hidden = false;
    modeTabs.hidden = false;
    activateTab(0);
    container.querySelector("#choose-image").focus();
  }

  async function showClues(clues, values) {
    reviewController = await renderClues(resultSection, {
      clues,
      image: values.image,
      userText: values.text,
      platform: values.platform,
      onHome: returnHome,
      onBack: () => {
        currentScreen = "upload";
        form.hidden = false;
        modeTabs.hidden = false;
        resultSection.hidden = true;
        tabs.find(tab => tab.getAttribute("aria-selected") === "true")?.focus();
      },
    });
    currentScreen = "clues";
    form.hidden = true;
    modeTabs.hidden = true;
    resultSection.hidden = false;
    resultSection.querySelector("#clues-heading").focus();
  }

  function activateTab(index) {
    tabs.forEach((tab, position) => {
      tab.setAttribute("aria-selected", String(position === index));
      tab.tabIndex = position === index ? 0 : -1;
      panels[position].hidden = position !== index;
    });
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => activateTab(index));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? 1 : 1 - index;
      activateTab(next);
      tabs[next].focus();
    });
  });
  textInputs.forEach((field) => field.addEventListener("input", () => {
    clearFeedback();
    updateConfirmButton();
  }));
  form.elements.source.addEventListener("change", clearFeedback);
  updateConfirmButton();

  function releasePreview() {
    preview.removeAttribute("src");
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  }

  function clearImage() {
    selectionVersion++;
    isSelecting = false;
    releasePreview();
    selectedFile = null;
    input.value = "";
    container.querySelector("#file-name").textContent = "";
    empty.hidden = false;
    selected.hidden = true;
    updateConfirmButton();
  }

  async function selectFiles(files) {
    if (currentScreen !== "upload" || isBusy || !files.length) return;
    const version = ++selectionVersion;
    isSelecting = false;
    clearFeedback();
    updateConfirmButton();
    if (files.length !== 1) {
      error.textContent = "이미지는 한 번에 1장만 선택해 주세요.";
      return;
    }
    const file = files[0];
    const supported = IMAGE_TYPES.has(file.type) ||
      (!file.type && /\.(png|jpe?g|webp)$/i.test(file.name));
    if (!supported) {
      error.textContent = "지원하지 않는 형식이에요. PNG, JPG, WEBP 이미지를 선택해 주세요.";
      return;
    }
    if (file.size > MAX_SIZE) {
      error.textContent = "이미지가 10MB를 넘어요. 10MB 이하의 이미지를 선택해 주세요.";
      return;
    }

    const candidateUrl = URL.createObjectURL(file);
    const candidate = new Image();
    candidate.src = candidateUrl;
    isSelecting = true;
    updateConfirmButton();
    try {
      await candidate.decode();
    } catch {
      URL.revokeObjectURL(candidateUrl);
      if (version === selectionVersion) {
        error.textContent = "이미지를 읽을 수 없어요. 다른 PNG, JPG, WEBP 이미지를 선택해 주세요.";
      }
      return;
    } finally {
      if (version === selectionVersion) {
        isSelecting = false;
        updateConfirmButton();
      }
    }
    if (version !== selectionVersion) {
      URL.revokeObjectURL(candidateUrl);
      return;
    }
    clearPendingImage();
    releasePreview();
    selectedFile = file;
    previewUrl = candidateUrl;
    preview.src = previewUrl;
    container.querySelector("#file-name").textContent = file.name;
    empty.hidden = true;
    selected.hidden = false;
    updateConfirmButton();
    status.textContent = "이미지를 선택했어요. 미리보기를 확인해 주세요.";
  }

  container.querySelector("#choose-image").addEventListener("click", () => input.click());
  container.querySelector("#replace-image").addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    const files = Array.from(input.files);
    input.value = "";
    void selectFiles(files);
  });
  container.querySelector("#remove-image").addEventListener("click", () => {
    clearImage();
    clearFeedback();
    status.textContent = "선택한 이미지를 지웠어요.";
    container.querySelector("#choose-image").focus();
  });

  zone.addEventListener("dragenter", (event) => {
    event.preventDefault();
    dragDepth++;
    zone.classList.add("is-dragging");
  });
  zone.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  });
  zone.addEventListener("dragleave", (event) => {
    event.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) zone.classList.remove("is-dragging");
  });
  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    dragDepth = 0;
    zone.classList.remove("is-dragging");
    void selectFiles(Array.from(event.dataTransfer?.files ?? []));
  });

  document.addEventListener("paste", (event) => {
    if (currentScreen !== "upload") return;
    const files = Array.from(event.clipboardData?.files ?? []);
    // 글자만 붙여넣을 때는 입력칸의 기본 동작을 유지한다.
    if (!files.length) return;
    event.preventDefault();
    if (isBusy) return;
    activateTab(0);
    tabs[0].focus();
    void selectFiles(files);
  });

  function getInput() {
    return {
      image: selectedFile,
      platform: form.elements.source.value,
      text: {
        brand: form.elements.brand.value,
        adCopy: form.elements.phrase.value,
        urlOrAccount: form.elements.identifier.value,
      },
    };
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    updateConfirmButton();
    if (currentScreen !== "upload" || confirmButton.disabled) return;
    const values = getInput();
    clearFeedback();
    setBusy(true);
    status.textContent = "광고에서 단서를 읽는 중이에요";
    try {
      const clues = await extractClues(values);
      const nextPendingImage = await createPendingImage(values.image);
      await showClues(clues, values);
      pendingImage = nextPendingImage;
      status.textContent = "";
    } catch (failure) {
      status.textContent = "";
      error.textContent = failure instanceof ExtractionError
        ? failure.message
        : "광고 단서를 표시하지 못했어요. 다시 시도해 주세요.";
      retryButton.hidden = !(failure instanceof ExtractionError && failure.code === "timeout");
    } finally {
      values.image = null;
      setBusy(false);
    }
  });

  retryButton.addEventListener("click", () => form.requestSubmit(confirmButton));
}
