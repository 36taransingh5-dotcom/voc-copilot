// "Add a company": check what the dashboard sent before it touches config/products.json.
// Audiences are optional labels such as "rider" and "driver". Each app is either one audience's app
// or "mixed" (one app for everyone). Returns the config entry, or throws with a message for the user.
const LABEL = /^[a-z][a-z-]{0,19}$/;
const RESERVED = new Set(["mixed", "all", "both", "unclear"]);
const COUNTRIES = new Set(["gb", "us", "ie", "ca", "au", "in"]);
export function companyConfig(body) {
  const name = String(body.name || "").trim().slice(0, 60);
  if (!name) throw new Error("Give the company a name.");
  const audiences = [...new Set((body.audiences || []).map((a) => String(a).trim().toLowerCase()).filter(Boolean))];
  if (audiences.length > 4) throw new Error("Up to 4 audiences.");
  for (const a of audiences) {
    if (!LABEL.test(a) || RESERVED.has(a)) throw new Error(`"${a}" can't be an audience name: use a short lowercase word, such as "driver".`);
  }
  const apps = (body.apps || []).slice(0, 4).map((a) => ({
    store: "appstore",
    id: String(a.id || ""),
    name: String(a.name || "").slice(0, 120),
    segment: String(a.segment || "mixed"),
  }));
  if (!apps.length) throw new Error("Pick at least one app.");
  for (const a of apps) {
    if (!/^\d{1,12}$/.test(a.id)) throw new Error("That isn't an App Store app ID.");
    if (a.segment !== "mixed" && !audiences.includes(a.segment)) throw new Error(`${a.name}: pick one of the audiences, or "Everyone".`);
  }
  const countries = (body.countries || ["gb", "us"]).filter((c) => COUNTRIES.has(c));
  if (!countries.length) throw new Error("Pick at least one country.");
  return { name, apps, countries, audiences, added: new Date().toISOString().slice(0, 10) };
}
