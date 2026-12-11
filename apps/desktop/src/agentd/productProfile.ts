/** Upstream desktop features this build leaves out, as `apps/web/src/productProfile.ts` does on web. */
export const desktopProductProfile = {
  // Copies another browser's whole cookie store into the in-app browser, which agents drive.
  browserCookieImport: false,
  // Loads another build of the interface, from a dev server or a folder, into the app window
  // with the desktop bridge; its pages, guide and terms are upstream's.
  customFrontend: false,
};
