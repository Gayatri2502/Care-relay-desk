// The types of doctor that the site knows. The hospital list, the assistant and the server all
// use this one list. "map" finds each one in a hospital's name or its OpenStreetMap entry, and
// is used only when the data is built (scripts/india/build.py reads this file).
export const DEPARTMENTS = [
  { id: "general", name: "General doctor", treats: "fever, cough, cold, tiredness, stomach upset, or not sure", map: "general (hosp|medic|pract)|multi.?special|civil hosp|district hosp|medical college" },
  { id: "child", name: "Children's doctor", treats: "any illness in a child under 16", map: "child|children|p(a)?ediatric|kids|neonat|bal " },
  { id: "women", name: "Women's health and pregnancy", treats: "pregnancy, periods and women's health", map: "matern|gyn(a)?ec|obstet|women|mahila|mother|prasuti|ivf|fertil|nursing home and maternity" },
  { id: "bones", name: "Bones and joints", treats: "back, knee or joint pain, sprains and broken bones", map: "ortho|bone|joint|fracture|spine|accident|trauma" },
  { id: "eyes", name: "Eye doctor", treats: "eye pain, redness or trouble seeing", map: "eye|ophthal|netra|nethra|vision|retina|drishti" },
  { id: "ear_nose_throat", name: "Ear, nose and throat", treats: "ear pain, hearing, sinus or throat trouble", map: "\\bent\\b|ear.?nose|otolaryng" },
  { id: "teeth", name: "Dentist", treats: "tooth or gum pain", map: "dental|dentist|teeth|tooth|dentistry" },
  { id: "skin", name: "Skin doctor", treats: "rash, itching, hair or nail trouble", map: "skin|derma" },
  { id: "heart", name: "Heart doctor", treats: "known heart trouble or high blood pressure check-ups", map: "heart|cardi|hruday|hridaya" },
  { id: "kidney", name: "Kidney and urine", treats: "urine trouble, kidney stones", map: "kidney|nephro|urolog|dialysis" },
  { id: "nerves", name: "Brain and nerves", treats: "migraine, long-lasting headache, numbness", map: "neuro|brain" },
  { id: "mind", name: "Mental health", treats: "worry, low mood, sleep trouble", map: "mental|psychiatr|mind|deaddiction|de-addiction" },
  { id: "cancer", name: "Cancer care", treats: "known cancer care and check-ups", map: "cancer|oncolog|tumou?r" },
];

/** A visit to a machine, not to a type of doctor. A hospital books it: no patient or assistant can choose it. */
const SCAN = { id: "scan", name: "CT scan" };

/** False for a scan: only the hospital can move it or book it again. */
export const isDepartment = (id) => DEPARTMENTS.some((item) => item.id === id);

export const departmentName = (id) => [...DEPARTMENTS, SCAN].find((item) => item.id === id)?.name ?? "";
