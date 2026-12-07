/** Yandex Metrika counter for the public site; the CRM host and /admin are not tracked. */
export const METRIKA_ID = 114937314;

export const METRIKA_SNIPPET = `(function(){
  if (location.hostname.indexOf("crm.") === 0 || location.pathname.indexOf("/admin") === 0) return;
  (function (m, e, t, r, i, k, a) {
    m[i] = m[i] || function () { (m[i].a = m[i].a || []).push(arguments); };
    m[i].l = Date.now();
    for (var j = 0; j < document.scripts.length; j++) { if (document.scripts[j].src === r) return; }
    k = e.createElement(t); a = e.getElementsByTagName(t)[0]; k.async = true; k.src = r; a.parentNode.insertBefore(k, a);
  })(window, document, 'script', 'https://mc.yandex.ru/metrika/tag.js?id=${METRIKA_ID}', 'ym');
  ym(${METRIKA_ID}, 'init', { ssr: true, webvisor: true, clickmap: true, ecommerce: 'dataLayer', referrer: document.referrer, url: location.href, accurateTrackBounce: true, trackLinks: true });
})();`;

type Goal = "booking_opened" | "booking_slot_selected" | "booking_confirmed";

export function ymGoal(goal: Goal) {
  if (typeof window === "undefined") return;
  (window as unknown as { ym?: (...a: unknown[]) => void }).ym?.(METRIKA_ID, "reachGoal", goal);
}
