import { buildQueries } from "../lib/queries.js";
import { findOfficialSite } from "../lib/official-site.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const empty = (status, reason = "not_found") => res.status(status).json({ officialSiteGuess: null, reason });
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return empty(405);
  }
  try {
    let body = req.body;
    if (typeof body === "string" || Buffer.isBuffer(body)) {
      try { body = JSON.parse(body.toString()); } catch { return empty(400); }
    }
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!name) return empty(400);
    const queries = await buildQueries({
      brands: [{ value: name, source: "user" }], urls: [], adCopy: [],
      accountName: null, productName: null, productCategory: null, platform: null,
    });
    let reason = "not_found";
    const officialSiteGuess = await findOfficialSite({ name,
      domainGuesses: queries.domains.filter((domain) => domain.from === "ai").map((domain) => domain.value),
      onReason: (value) => { if (["found", "not_found", "ai_limit"].includes(value)) reason = value; },
    });
    return res.status(200).json({ officialSiteGuess, reason: officialSiteGuess ? "found" : reason });
  } catch (error) {
    return empty(502, [429, 502, 503, 504].includes(Number(error?.status)) ? "ai_limit" : "not_found");
  }
}
