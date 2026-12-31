// Three invented scan centres. Each one is its own organisation, with its own website, its own
// rules and its own bookings. One published copy of web/scans/ is one centre: SCAN_CENTRE on that
// server names it. No other site reads this file: they ask the centre's own address.
//
// "group" is what the centre can do for a hospital that moves many patients at once: a lower fee,
// more places, and a share of the times that it holds back and never lists. Only its own agent
// tells about these, on request.
//
// "forHelpers" is the share of the other taken times that the centre keeps for organisations that
// took other organisations' patients (the help ledger, web/care/js/network/help.js).
export const CENTRES = {
  pine: { colour: "#2f6b1f", name: "Tall Pine Scans", area: "North of Satara", lat: 17.7255, lon: 74.0121, opens: "08:00", closes: "20:00", slotMin: 20, noticeMin: 45, fee: 3200, contrast: false, stepFree: true, keepMin: 90, most: 5, busy: 0.45, group: { from: 3, fee: 2900, most: 8, held: 0.5 }, forHelpers: 0.6 },
  kettle: { colour: "#8a3f0b", name: "Copper Kettle Imaging", area: "Koregaon road", lat: 17.6962, lon: 74.0874, opens: "09:00", closes: "18:00", slotMin: 30, noticeMin: 60, fee: 2800, contrast: true, stepFree: false, keepMin: 60, most: 4, busy: 0.4, group: { from: 2, fee: 2500, most: 7, held: 0.6 }, forHelpers: 0.6 },
  harbour: { colour: "#1c5a8c", name: "Second Harbour Scan Centre", area: "South-west of Satara", lat: 17.6514, lon: 73.9702, opens: "10:00", closes: "22:00", slotMin: 20, noticeMin: 30, fee: 3500, contrast: true, stepFree: true, keepMin: 120, most: 6, busy: 0.5, group: { from: 4, fee: 3300, most: 9, held: 0.5 }, forHelpers: 0.6 },
};
