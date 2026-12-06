export function showProduct() {
  const read = (key) => {
    try { return JSON.parse(sessionStorage.getItem(key) ?? "null"); }
    catch { return null; }
  };
  const confirmedClues = read("confirmedClues");
  const selectedAdvertiser = read("selectedAdvertiser");
  const visionPages = read("visionPages");
  const recordCount = (value) => value !== null && typeof value === "object" && !Array.isArray(value) ? 1 : 0;
  console.log("제품 화면 준비", {
    confirmedClues: recordCount(confirmedClues),
    selectedAdvertiser: recordCount(selectedAdvertiser),
    visionPages: Array.isArray(visionPages) ? visionPages.length : 0,
  });
}
