import { Serwist } from "serwist";
declare const ENTRIES: { url: string; revision: string }[];
new Serwist({
  precacheEntries: ENTRIES,
  clientsClaim: true,
  skipWaiting: false,
}).addEventListeners();
