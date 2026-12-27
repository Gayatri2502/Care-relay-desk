// Loads the page object only when it is needed, so tests can use the other modules without
// a page.
export const session = () => import("./session.js").then((module) => module.page);
