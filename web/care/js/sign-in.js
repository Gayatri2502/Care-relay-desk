// The sign-in forms that the three panels share. Each panel has its own accounts.
import { esc } from "../../shared/html.js";
import { input } from "../../shared/sheet.js";

const submit = (label) => `<div class="actions"><button class="button primary" type="submit" id="f-submit">${label}</button></div>`;

export const signInForm = (action, { user = "", password = "" } = {}) => `
  <form class="stack" data-form="${action}" novalidate>
    ${input({ name: "user", label: "Sign-in name", value: user, more: 'maxlength="40" autocapitalize="none" spellcheck="false"' })}
    ${input({ name: "password", label: "Password", value: password, type: "password", more: 'maxlength="100"' })}
    ${submit("Sign in")}</form>`;

export const newAccountFields = `
  ${input({ name: "user", label: "Choose a sign-in name", hint: "Small letters, digits, dots or hyphens.", more: 'maxlength="40" autocapitalize="none" spellcheck="false"' })}
  ${input({ name: "password", label: "Choose a password", type: "password", hint: "At least 8 characters. Please don't use one that you use anywhere else.", more: 'maxlength="100"' })}`;

export const passwordForm = (action) => `
  <form class="stack" data-form="${action}" novalidate>
    ${input({ name: "old", label: "The password you have now", type: "password", more: 'maxlength="100"' })}
    ${input({ name: "password", label: "New password", type: "password", hint: "At least 8 characters.", more: 'maxlength="100"' })}
    ${submit("Save the new password")}</form>`;

/** The public demo accounts. Choosing one fills in the form. */
export const demoList = (accounts, action, note = () => "") => `<ul class="picks">${accounts.map((item) =>
  `<li><button class="pick" type="button" data-do="${action}" data-value="${esc(item.user)}"><b>${esc(item.name)}</b><span class="small">${esc(note(item) || item.user)}</span></button></li>`).join("")}</ul>`;
