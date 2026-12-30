/** Tab navigation, registered by main.ts (kept separate to avoid an import cycle). */
let go: (tab: string) => void = () => {};
export const setTabHandler = (fn: (tab: string) => void) => { go = fn; };
export const goTab = (tab: string) => go(tab);
