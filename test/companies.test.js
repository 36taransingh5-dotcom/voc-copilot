// "Add a company": input checks, and the audience rule each product's prompt gets.
import test from "node:test";
import assert from "node:assert/strict";
import { companyConfig } from "../src/lib/companies.js";
import { audienceRule, audienceValues, systemPrompt } from "../src/lib/analyse.js";

const app = (id, segment = "mixed") => ({ id, name: `App ${id}`, segment });

test("a company with one app for everyone needs no audiences", () => {
  const cfg = companyConfig({ name: "Monzo", apps: [app("1052238659")] });
  assert.deepEqual(cfg.audiences, []);
  assert.deepEqual(cfg.countries, ["gb", "us"]);
  assert.equal(cfg.apps[0].store, "appstore");
});

test("each app's audience must be one the company named", () => {
  assert.throws(() => companyConfig({ name: "Uber", audiences: ["rider"], apps: [app("1", "driver")] }), /pick one of the audiences/);
  const cfg = companyConfig({ name: "Uber", audiences: ["Rider", "driver"], apps: [app("1", "rider"), app("2", "driver")] });
  assert.deepEqual(cfg.audiences, ["rider", "driver"]);
});

test("bad input is refused before it reaches the config file", () => {
  assert.throws(() => companyConfig({ name: "", apps: [app("1")] }), /name/);
  assert.throws(() => companyConfig({ name: "X", apps: [] }), /at least one app/);
  assert.throws(() => companyConfig({ name: "X", apps: [app("../etc")] }), /App Store app ID/);
  assert.throws(() => companyConfig({ name: "X", audiences: ["both"], apps: [app("1")] }), /can't be an audience/);
  assert.throws(() => companyConfig({ name: "X", audiences: ["a", "b", "c", "d", "e"], apps: [app("1")] }), /Up to 4/);
  assert.equal(companyConfig({ name: "X", apps: [1, 2, 3, 4, 5, 6].map((n) => app(String(n))) }).apps.length, 4);
});

test("Eventbrite and Meetup keep the exact audience rule the evals ran with", () => {
  assert.equal(audienceRule(), '- audience: who the theme affects: "attendee", "organiser", "both" or "unclear". Use the review text, not guesses.');
  assert.ok(systemPrompt().includes(audienceRule()));
  assert.deepEqual(audienceValues(["rider", "driver"]), ["rider", "driver", "both", "unclear"]);
  assert.deepEqual(audienceValues(["a", "b", "c"]), ["a", "b", "c", "all", "unclear"]);
  assert.deepEqual(audienceValues([]), ["all", "unclear"]);
});
