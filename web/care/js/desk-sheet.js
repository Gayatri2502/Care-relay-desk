/**
 * The rescue desk (rescue/) in a pop-up of the hospital's panel. The agents run there, and this
 * page stays without AI: it gives numbers and times, never a name, and it asks the server for the plan.
 */
import { toast } from "../../shared/toast.js";
import { needsCall } from "./network/rescue.js";

export function deskSheet(panel, id, needOf) {
  const { network } = panel;
  const opener = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "desk-frame";
  dialog.setAttribute("aria-label", "The scan centres' agents");
  dialog.innerHTML = '<header><p>The scan centres\' agents</p><button class="button mini" type="button">Close</button></header><iframe title="The rescue desk" src="rescue/"></iframe>';
  const frame = dialog.querySelector("iframe");
  const rescue = () => network.state.rescues.find((item) => item.id === id && item.status === "planned");

  const answers = {
    need: () => (rescue() ? { ...needOf(rescue()), call: rescue().items.filter((item) => needsCall(item, network.clock())).length } : { patients: 0, centres: [] }),
    compare: ({ offers }) => network.do("compareOffers", { id, offers }),
    async use({ offers }) {
      const answer = await network.do("useOffers", { id, offers });
      if (answer.ok) {
        dialog.close();
        toast("The group offers are in the plan. Please check it, and approve it.");
      }
      return answer;
    },
  };
  const hear = async ({ source, origin, data }) => {
    if (source !== frame.contentWindow || origin !== location.origin || !Object.hasOwn(answers, data?.rescue)) return;
    const answer = await answers[data.rescue](data.details ?? {});
    frame.contentWindow?.postMessage({ answerTo: data.id, answer }, origin);
  };
  addEventListener("message", hear);
  dialog.addEventListener("click", ({ target }) => { if (target === dialog || target.closest("button")) dialog.close(); });
  dialog.addEventListener("close", () => {
    removeEventListener("message", hear);
    dialog.remove();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  });
  document.body.append(dialog);
  dialog.showModal();
}
