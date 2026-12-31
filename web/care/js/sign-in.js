// The sign-in parts that the three panels share. Each panel has its own accounts.
import { esc } from "../../shared/html.js";
import { input, select } from "../../shared/sheet.js";
import { KINDS } from "./network/records.js";

const submit = (label) => `<div class="actions"><button class="button primary" type="submit" id="f-submit">${label}</button></div>`;
const NAME = 'maxlength="40" autocapitalize="none" spellcheck="false" required';

export const signInForm = (action = "signIn") => `
  <form class="stack" data-form="${action}" novalidate>
    ${input({ name: "user", label: "Sign-in name", more: NAME })}
    ${input({ name: "password", label: "Password", type: "password", more: 'maxlength="100" required' })}
    ${submit("Sign in")}</form>`;

/** Who a patient is. The patient fills it in, and headquarters can correct it. */
export const personFields = (item = {}) => `
  ${input({ name: "name", label: "Name", value: item.name, hint: "Any name works. Please don't use a real patient's.", more: 'maxlength="60" required' })}
  <div class="pair">${input({ name: "age", label: "Age", value: item.age, more: 'inputmode="numeric" maxlength="3" required' })}${input({ name: "language", label: "Language", value: item.language, more: 'maxlength="30"' })}</div>
  <div class="pair">${input({ name: "phone", label: "Phone, if you like", value: item.phone, type: "tel", more: 'maxlength="20"' })}
  ${select({ name: "prefer", label: "If two are equal", value: item.prefer, options: [["", "No preference"], ...Object.entries(KINDS)] })}</div>`;

export const newAccountFields = `
  ${input({ name: "user", label: "Choose a sign-in name", hint: "Small letters, digits, dots or hyphens.", more: NAME })}
  ${input({ name: "password", label: "Choose a password", type: "password", hint: "At least 8 characters. Please don't use one that you use anywhere else.", more: 'maxlength="100" required' })}`;

export const passwordForm = (action = "changePassword") => `
  <form class="stack" data-form="${action}" novalidate>
    ${input({ name: "old", label: "The password you have now", type: "password", more: 'maxlength="100" required' })}
    ${input({ name: "password", label: "New password", type: "password", hint: "At least 8 characters.", more: 'maxlength="100" required' })}
    ${submit("Save the new password")}</form>`;

/** The public demo accounts, with everything that a judge needs. One press signs in. */
export const demoAccounts = (accounts, note = () => "", action = "demoIn") => (accounts.length ? `
  <section class="demo"><h3>Demo ${accounts.length === 1 ? "account" : "accounts"}</h3>
    <ul>${accounts.map((item) => `<li><div><b>${esc(item.name)}</b>${note(item) ? ` <span class="small">${esc(note(item))}</span>` : ""}
      <dl class="small"><dt>Name</dt><dd><code>${esc(item.user)}</code></dd><dt>Password</dt><dd><code>${esc(item.password)}</code></dd></dl></div>
      <button class="button mini primary" type="button" data-do="${action}" data-value="${esc(item.user)}">Sign in<span class="sr"> as ${esc(item.name)}</span></button></li>`).join("")}</ul>
    <p class="small">Public passwords, invented records. Your changes stay in your own copy of the demo.</p></section>` : "");

/** The demo patients, each at an exact place of their own. One press opens one, or switches to it. */
export const demoPatients = (network, action = "demoIn") => {
  const others = network.demo.filter((item) => item.user !== network.session?.user);
  return others.length ? `
  <section class="demo"><h3>${network.session ? "Switch to another demo patient" : "Demo patients"}</h3>
    <p class="small">One press signs in. The password of each one is <code>${esc(others[0].password)}</code>.</p>
    <ul>${others.map((item) => `<li><div><b>${esc(item.name)}</b>${item.age === undefined ? "" : `<span class="small">, ${esc(item.age)}</span>`}
      <p class="small"><code>${esc(item.user)}</code>${item.at ? `. Now at ${esc(item.at)}` : ""}</p></div>
      <button class="button mini primary" type="button" data-do="${action}" data-value="${esc(item.user)}">Sign in<span class="sr"> as ${esc(item.name)}</span></button></li>`).join("")}</ul>
    <p class="small">Invented people. Your changes stay in your own copy of the demo.</p></section>` : "";
};

/** For a second device. Only with a database, because the browser's own records cannot travel. */
export const openDemoForm = (network, action = "openDemo") => (network.code ? `
  <details class="other"><summary>Continue a demo from another device</summary>
    <form class="stack" data-form="${action}" novalidate>${input({ name: "code", label: "Demo code", hint: "The other device shows it under Account.", more: 'maxlength="20" autocapitalize="characters" spellcheck="false" required' })}
      <div class="actions"><button class="button" type="submit">Open this demo</button></div></form></details>` : "");
export const demoCode = (network) => (network.code ? `
  <section class="card stack tight"><h3>Use this demo on another device</h3><p>Open the same page there, choose "Continue a demo from another device", and type <b class="code num">${esc(network.code)}</b></p>
    <p class="small">Patient, provider and headquarters pages with this code all show the same records.</p></section>` : "");
/** A link that ends with #demo=CODE opens that demo. Browsers never send this part to a server. */
export function codeInAddress() {
  const [, code = ""] = location.hash.match(/^#demo=([\w-]{12,20})$/) ?? [];
  if (code) history.replaceState(null, "", location.pathname + location.search);
  return code;
}
