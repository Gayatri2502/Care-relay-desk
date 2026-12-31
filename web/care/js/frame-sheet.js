/**
 * Another page in a pop-up. Close, Escape and a click outside all end it. "closed" resolves then.
 * The frame stays for a moment longer, so its last message still arrives.
 */
export function frameSheet(url, title) {
  const opener = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "clinic-frame";
  dialog.setAttribute("aria-label", title);
  dialog.innerHTML = '<header><p></p><button class="button" type="button">Close</button></header>';
  dialog.querySelector("p").textContent = `${title}: ${new URL(url).host}`;
  const frame = document.createElement("iframe");
  frame.src = url;
  frame.title = title;
  dialog.append(frame);
  document.body.append(dialog);
  dialog.addEventListener("click", (event) => { if (event.target === dialog || event.target.closest("button")) dialog.close(); });
  dialog.showModal();
  const closed = new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      resolve();
      setTimeout(() => dialog.remove(), 300);
    });
  });
  return { target: () => frame.contentWindow, close: () => dialog.close(), closed };
}
