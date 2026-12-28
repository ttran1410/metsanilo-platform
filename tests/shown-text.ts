/** The text that people see and screen readers read. An `AdminButton` that can save also holds a hidden label, so its `textContent` has both. */
export const shownText = (element: Element) => {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll("[aria-hidden=true]").forEach((hidden) => hidden.remove());
  return copy.textContent;
};
