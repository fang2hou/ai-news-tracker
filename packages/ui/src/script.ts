// The one script the pages load, deferred: it holds back the line of each pulse that is not yet
// on screen and lets it draw when it scrolls into view. Without it, every line draws when the
// page opens; with reduced motion it does nothing.
export const script = `(() => {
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
