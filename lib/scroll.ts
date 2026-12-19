export function scrollToPageTop() {
  if (document.documentElement.hasAttribute("data-ios-standalone")) {
    document.querySelector("main")?.scrollTo(0, 0);
  } else {
    window.scrollTo(0, 0);
  }
}
