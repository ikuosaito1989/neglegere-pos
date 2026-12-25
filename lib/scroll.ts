export function getPageScrollPosition() {
  return document.documentElement.hasAttribute("data-ios-standalone")
    ? document.querySelector("body > main")?.scrollTop ?? 0
    : window.scrollY;
}

export function scrollToPagePosition(top: number) {
  if (document.documentElement.hasAttribute("data-ios-standalone")) {
    document.querySelector("body > main")?.scrollTo(0, top);
  } else {
    window.scrollTo(0, top);
  }
}

export function scrollToPageTop() {
  scrollToPagePosition(0);
}
