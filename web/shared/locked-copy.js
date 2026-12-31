/**
 * A hospital's list that another organisation keeps, and cannot read.
 *
 * The hospital prints a recovery code. Its browser makes two things from the code (HKDF-SHA-256):
 * the key that locks the list (AES-256-GCM), and the number that the copy is kept under. The code
 * itself never leaves the browser, so whoever keeps the copy has no way to open it.
 *
 * The code has 20 random letters (about 99 bits), so nobody can guess it, and a slow key function
 * would add nothing. Whoever has the paper can open the copy: it belongs in a safe.
 */
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // None that look alike.
const LENGTH = 20;
const bytes = (text) => new TextEncoder().encode(text);
const toText = (list) => btoa(Array.from(list, (one) => String.fromCharCode(one)).join("")).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const toBytes = (text) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (one) => one.charCodeAt(0));

/** A new code, as "ABCD-EFGH-JKMN-PQRS-TUVW". */
export function makeCode() {
  let code = "";
  while (code.length < LENGTH) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if (byte < LETTERS.length * 8) code += LETTERS[byte % LETTERS.length]; // Higher bytes would make some letters more likely.
  }
  return code.match(/.{4}/g).join("-");
}

/** The code as somebody typed it, without spaces and dashes. Empty when it can't be right. */
export function readCode(text) {
  const code = String(text ?? "").toUpperCase().replace(/[\s-]/g, "");
  return code.length === LENGTH && [...code].every((one) => LETTERS.includes(one)) ? code : "";
}

async function partsOf(code) {
  const base = await crypto.subtle.importKey("raw", bytes(readCode(code)), "HKDF", false, ["deriveBits", "deriveKey"]);
  const from = (use) => ({ name: "HKDF", hash: "SHA-256", salt: bytes("clinic-journey locked copy 1"), info: bytes(use) });
  return {
    id: toText(new Uint8Array(await crypto.subtle.deriveBits(from("where"), base, 256))),
    key: await crypto.subtle.deriveKey(from("key"), base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
  };
}

/** The number that the copy is kept under. It says nothing about the code or the key. */
export const copyId = async (code) => (await partsOf(code)).id;

/** { id, sealed }: all that the other organisation gets. */
export async function lockCopy(code, value) {
  const { id, key } = await partsOf(code);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const locked = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: bytes(id) }, key, bytes(JSON.stringify(value))));
  return { id, sealed: toText([...nonce, ...locked]) };
}

/** What is in the copy, or null when this code does not open it or somebody changed it. */
export async function openCopy(code, sealed) {
  try {
    const { id, key } = await partsOf(code);
    const all = toBytes(sealed);
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12), additionalData: bytes(id) }, key, all.slice(12))));
  } catch {
    return null;
  }
}
