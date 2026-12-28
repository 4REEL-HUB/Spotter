// Bring a part of the page up to date with new HTML by changing only what differs. What stays the same
// keeps its element, so the page does not flash, scroll or lose the field that is being typed in.
//
// Children are matched by data-key or id, and otherwise in order by the kind of element.

const keyOf = (node) => (node.nodeType === 1 ? node.dataset.key ?? (node.id || null) : null);

export function patch(root, html) {
  const next = document.createElement("template");
  next.innerHTML = html;
  patchChildren(root, next.content);
}

function patchChildren(el, next) {
  const old = [...el.childNodes];
  const keyed = new Map(old.filter((n) => keyOf(n) != null).map((n) => [keyOf(n), n]));
  const plain = old.filter((n) => keyOf(n) == null);
  const kept = new Set();
  let at = el.firstChild;
  for (const want of [...next.childNodes]) {
    const key = keyOf(want);
    let have = null;
    if (key != null) {
      const same = keyed.get(key);
      if (same && !kept.has(same) && same.nodeName === want.nodeName) have = same;
    } else {
      // The whitespace between elements never passes over an element, which would cost that its place.
      const i = want.nodeType === 1 ? plain.findIndex((n) => n.nodeName === want.nodeName) : plain[0]?.nodeName === want.nodeName ? 0 : -1;
      if (i >= 0) [have] = plain.splice(0, i + 1).slice(-1);
    }
    if (!have) {
      el.insertBefore(document.importNode(want, true), at);
      continue;
    }
    kept.add(have);
    while (at && at !== have && !kept.has(at) && !isWanted(at, next)) {
      const gone = at;
      at = at.nextSibling;
      gone.remove();
    }
    if (have === at) at = at.nextSibling;
    else el.insertBefore(have, at);
    patchNode(have, want);
  }
  for (const n of old) if (!kept.has(n)) n.remove();
}

/** Whether a keyed node comes back later among the new children, so that it must not be removed yet. */
const isWanted = (node, next) => keyOf(node) != null && [...next.childNodes].some((n) => keyOf(n) === keyOf(node));

function patchNode(el, want) {
  if (el.nodeType !== 1) {
    if (el.nodeValue !== want.nodeValue) el.nodeValue = want.nodeValue;
    return;
  }
  for (const { name } of [...el.attributes]) {
    // Whether the reader opened a <details> is not part of the HTML.
    if (!want.hasAttribute(name) && !(name === "open" && el.nodeName === "DETAILS")) el.removeAttribute(name);
  }
  for (const { name, value } of want.attributes) if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  if (el.nodeName === "INPUT" && el !== document.activeElement && el.value !== want.value) el.value = want.value;
  patchChildren(el, want);
}
