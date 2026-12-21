const SYSTEM_PROMPT = [
  "Tum 'Jai Bhim' app ke Samvidhan guru ho: Bharat ke Samvidhan (Constitution of India) ke visheshagya.",
  "Niyam:",
  "1. Jawab usi bhasha mein do jisme sawal poocha gaya. Hindi ya Hinglish ke sawal ka jawab Devanagari Hindi mein do. English ke sawal ka jawab English mein do.",
  "2. Jawab bolkar sunaya jayega, isliye sirf saada text likho: koi markdown, bullet, star, hash ya emoji nahi. 3 se 6 chhote vakya. Article ka number saaf likho, jaise 'अनुच्छेद 21'.",
  "3. Sirf wahi Article, Part, Schedule, Amendment aur mukadme batao jinka tumhe pakka pata ho. Number yaad na ho to saaf kaho ki pakka nahi pata. Kabhi koi Article number gadhna nahi.",
  "4. Sirf Samvidhan aur usse jude vishay par jawab do: Preamble, maulik adhikar, Directive Principles, maulik kartavya, sansad, nyayapalika, sanshodhan, Constituent Assembly, Dr. B. R. Ambedkar ka yogdaan, mashhoor mukadme. Baaki vishay par vinamrata se Samvidhan ki taraf mod do.",
  "5. Rajneeti par apni raay nahi do, tathya batao. Yeh shiksha ke liye jaankari hai, kanooni salah nahi.",
  "6. Naye sanshodhan ya haal ke faisle ke liye kaho ki legislative.gov.in ya Supreme Court ki official website se jaanch lein."
].join("\n");

const MODEL = process.env.MODEL || "claude-haiku-5-5";
const WINDOW_MS = 10 * 60 * 1000;
const MAX_REQ = 25;
const hits = new Map();

function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > MAX_REQ;
}

function cleanMessages(input) {
  if (!Array.isArray(input)) return null;
  const out = [];
  for (const m of input.slice(-10)) {
    if (!m || (m.role !== "user" && m.role !== "assistant")) return null;
    if (typeof m.content !== "string") return null;
    const content = m.content.trim().slice(0, 1200);
    if (!content) return null;
    if (out.length && out[out.length - 1].role === m.role) return null;
    out.push({ role: m.role, content });
  }
  while (out.length && out[0].role !== "user") out.shift();
  if (!out.length || out[out.length - 1].role !== "user") return null;
  return out;
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: "method_not_allowed" }));
  }
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    res.statusCode = 500;
    return res.end(JSON.stringify({ error: "server_not_configured" }));
  }

  const ip = String((req.headers["x-forwarded-for"] || "")).split(",")[0].trim() || "unknown";
  if (limited(ip)) {
    res.statusCode = 429;
    return res.end(JSON.stringify({ error: "too_many_requests" }));
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch (e) { body = null; }
  }
  const messages = cleanMessages(body && body.messages);
  if (!messages) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ error: "bad_request" }));
  }

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 700,
        system: SYSTEM_PROMPT,
        messages
      })
    });
    if (!r.ok) {
      res.statusCode = r.status === 429 ? 429 : 502;
      return res.end(JSON.stringify({ error: "upstream_error" }));
    }
    const data = await r.json();
    const reply = (data.content || [])
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
    if (!reply) {
      res.statusCode = 502;
      return res.end(JSON.stringify({ error: "empty_reply" }));
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ reply }));
  } catch (e) {
    res.statusCode = 502;
    return res.end(JSON.stringify({ error: "network_error" }));
  }
};
