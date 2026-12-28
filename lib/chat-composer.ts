// A single-line composer stays compact; multi-line content expands only up to
// the viewport-dependent CSS maximum. Measure at compact width first, then
// restore full text width if needed. Never move focus or the selection.
export function resizeChatComposer(editor: HTMLTextAreaElement|null) {
  if(!editor)return;
  const wrapper=editor.closest<HTMLElement>(".help-composer");
  if(!wrapper)return;
  const priorScroll=editor.scrollTop;
  wrapper.removeAttribute("data-expanded");
  editor.style.height="0px";
  const minimum=parseFloat(getComputedStyle(editor).minHeight)||44;
  wrapper.toggleAttribute("data-expanded",editor.scrollHeight>minimum+2);
  editor.style.height="0px";
  editor.style.height=editor.scrollHeight+"px";
  if(document.activeElement===editor&&editor.selectionEnd===editor.value.length)editor.scrollTop=editor.scrollHeight;
  else if(priorScroll>0)editor.scrollTop=Math.min(priorScroll,Math.max(0,editor.scrollHeight-editor.clientHeight));
}
