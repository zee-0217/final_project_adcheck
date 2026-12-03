const MAX_EDGE = 1600;
const JPEG_QUALITY = 0.85;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

export class ResizeError extends Error {}

/** 원본을 저장하지 않고 긴 변이 최대 1600px인 JPEG Blob을 만든다. */
export async function resizeImage(file) {
  const url = URL.createObjectURL(file);
  const image = new Image();
  let canvas;
  try {
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error();

    const scale = Math.min(1, MAX_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
    canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error();
    // JPEG에는 투명도가 없으므로 투명한 PNG·WEBP의 배경을 흰색으로 채운다.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const resized = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    if (!resized || resized.type !== "image/jpeg") throw new Error();
    if (resized.size > MAX_IMAGE_BYTES) {
      throw new ResizeError("이미지를 줄인 뒤에도 4MB를 넘어요. 광고 부분을 더 잘라서 다시 올려 주세요.");
    }
    return resized;
  } catch (failure) {
    if (failure instanceof ResizeError) throw failure;
    throw new ResizeError("이미지를 줄이지 못했어요. 다른 PNG, JPG, WEBP 이미지를 골라 주세요.");
  } finally {
    image.removeAttribute("src");
    URL.revokeObjectURL(url);
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}
