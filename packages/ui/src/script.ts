// The one script the pages load, deferred. It shows each copy button and copies its text, and
// it holds back the line of each pulse that is not yet on screen and lets it draw when it scrolls
// into view. Without it, copy buttons stay hidden and every line draws when the page opens; with
// reduced motion the lines are left alone.
export const script = `(() => {
  for (const button of document.querySelectorAll("button[data-copy]")) {
    const target = document.getElementById(button.dataset.copy || "");
    if (target === null || !navigator.clipboard) continue;
    const label = button.textContent;
    button.hidden = false;
    button.addEventListener("click", () => {
      navigator.clipboard.writeText(target.textContent || "").then(() => {
        button.textContent = button.dataset.done || label;
        button.classList.add("copied");
        setTimeout(() => {
          button.textContent = label;
          button.classList.remove("copied");
        }, 2000);
      }, () => undefined);
    });
  }
  if (!("IntersectionObserver" in window)) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      entry.target.classList.remove("spark-wait");
    }
  });
  for (const line of document.querySelectorAll(".sparkline")) {
    const box = line.getBoundingClientRect();
    if (box.bottom > 0 && box.top < innerHeight) continue;
    line.classList.add("spark-wait");
    observer.observe(line);
  }
})();
`;
