// Link previews: hover a link to get a small pop-up with a preview of the page
// it points to (in the style of gwern.net).
//
//   - Pages on this site are fetched live and shown in full.
//   - Wikipedia articles are pulled live from Wikipedia's API (lead section).
//   - Everything else comes from annotations.json, which is pre-built by
//     scripts/build_annotations.py (browsers can't fetch other sites directly).
//
// Popups use the site's own styles, so they follow light/dark mode for free.
// A popup never scrolls: text that doesn't fit is cut off with "…".
(function () {
  const OPEN_DELAY = 400;   // ms of hovering before a popup appears
  const CLOSE_DELAY = 300;  // ms of grace after leaving before it disappears
  const OWN_HOSTS = ["liambald.win", "www.liambald.win", "liamsbaldwin.github.io"];

  // Touch screens have no hover; leave links alone there.
  if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;

  const scriptUrl = document.currentScript ? document.currentScript.src : location.href;
  const siteRoot = new URL(".", scriptUrl); // the site lives wherever popups.js does
  const annotationsUrl = new URL("annotations.json", scriptUrl).href;
  const siteIconUrl = new URL("icon-32.png", scriptUrl).href;

  // Sources whose popups get their own logo, title font and text style.
  const SOURCE_STYLES = {
    wikipedia: { logo: new URL("previews/wikipedia-w.png", scriptUrl).href },
    mercatus: {
      logo: new URL("previews/mercatus-mark.png", scriptUrl).href,
      font: "https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600&display=swap",
    },
  };

  // ── Link icons ──────────────────────────────────────────────────────────

  const svg = (body) =>
    'url("data:image/svg+xml,' +
    encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' + body + "</svg>") +
    '")';

  const SVG_ICONS = {
    pdf: svg('<path d="M5 1h10l5 5v17H5z" fill="none" stroke="#000" stroke-width="2.2" stroke-linejoin="round"/><path d="M14 1v6h6M8.5 12h7M8.5 16h7M8.5 20h4" fill="none" stroke="#000" stroke-width="2.2"/>'),
    substack: svg('<path d="M3 2h18v3H3zM3 7.5h18v3H3zM3 13h18v10l-9-5-9 5z"/>'),
    youtube: svg('<path d="M2 6.5C2 5 3 4 4.5 4h15C21 4 22 5 22 6.5v11c0 1.5-1 2.5-2.5 2.5h-15C3 20 2 19 2 17.5zM10 8.5v7l6-3.5z" fill-rule="evenodd"/>'),
    external: svg('<path d="M14 3h7v7M21 3l-9 9M18 14v6H4V6h6" fill="none" stroke="#000" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'),
  };

  // Short text badges for familiar sources, like gwern.net's.
  const TEXT_ICONS = [
    [/(^|\.)wikipedia\.org$/, "W", "wikipedia"],
    [/(^|\.)nber\.org$/, "NBER"],
    [/(^|\.)aeaweb\.org$/, "AEA"],
    [/(^|\.)jstor\.org$/, "JSTOR"],
    [/(^|\.)amazon\.com$/, "amzn"],
    [/(^|\.)worksinprogress\.co$/, "WiP"],
    [/(^|\.)mercatus\.org$/, "MC"],
    [/(^|\.)fee\.org$/, "FEE"],
    [/(^|\.)stlouisfed\.org$/, "FRB"],
    [/(^|\.)gwern\.net$/, "\u{1D6D8}"],
    [/(^|\.)arxiv\.org$/, "\u{1D6D8}", "arxiv"],
  ];
  const SUBSTACK_HOSTS = /(^|\.)(substack\.com|dwarkesh\.com|betonit\.ai)$/;

  function isOwnHost(host) {
    return host === location.host || OWN_HOSTS.includes(host);
  }

  function isPdf(url) {
    return /\.pdf$/i.test(url.pathname) || /\/(pdf|pdfplus)\//i.test(url.pathname);
  }

  // Returns { type: "text" | "svg" | "site", value, name } or null.
  function iconFor(url) {
    if (isOwnHost(url.host) && !/^\/collegemajors\b/.test(url.pathname)) {
      return { type: "site", value: siteIconUrl };
    }
    if (isPdf(url)) return { type: "svg", value: SVG_ICONS.pdf, name: "pdf" };
    for (const [re, text, name] of TEXT_ICONS) {
      if (re.test(url.hostname)) return { type: "text", value: text, name: name || "" };
    }
    if (SUBSTACK_HOSTS.test(url.hostname)) return { type: "svg", value: SVG_ICONS.substack, name: "substack" };
    if (/(^|\.)(youtube\.com|youtu\.be)$/.test(url.hostname)) return { type: "svg", value: SVG_ICONS.youtube, name: "youtube" };
    if (isOwnHost(url.host)) return null;
    return { type: "svg", value: SVG_ICONS.external, name: "external" };
  }

  function iconElement(icon) {
    const el = document.createElement("span");
    el.className = "popup-icon";
    if (!icon) return el;
    if (icon.type === "site") {
      const img = document.createElement("img");
      img.src = icon.value;
      img.alt = "";
      el.appendChild(img);
    } else if (icon.type === "text") {
      el.textContent = icon.value;
      el.dataset.name = icon.name;
      el.classList.add("popup-icon-text");
    } else {
      el.classList.add("popup-icon-svg");
      el.style.setProperty("--link-icon", icon.value);
    }
    return el;
  }

  // ── Which links get popups ──────────────────────────────────────────────

  function parse(a) {
    const raw = a.getAttribute("href");
    if (!raw || raw.startsWith("#") || a.classList.contains("no-popup")) return null;
    let url;
    try { url = new URL(a.href); } catch (e) { return null; }
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    // Links back to the page you're already on.
    if (url.origin + url.pathname === location.origin + location.pathname) return null;
    return url;
  }

  function kindOf(url) {
    if (/(^|\.)wikipedia\.org$/.test(url.hostname) && url.pathname.startsWith("/wiki/")) return "wikipedia";
    if (isOwnHost(url.host)) return "local";
    return "external";
  }

  // ── Content loaders ─────────────────────────────────────────────────────

  let annotationsPromise = null;
  function annotations() {
    if (!annotationsPromise) {
      annotationsPromise = fetch(annotationsUrl)
        .then((r) => (r.ok ? r.json() : {}))
        .catch(() => ({}));
    }
    return annotationsPromise;
  }

  const cache = new Map();
  function load(url, a) {
    const key = url.href;
    if (!cache.has(key)) {
      const loader = { wikipedia: loadWikipedia, local: loadLocal, external: loadAnnotation }[kindOf(url)];
      // A hand-checked entry in annotations.json beats a live fetch.
      cache.set(key, annotations()
        .then((all) => (entryFor(all, url, a) ? loadAnnotation(url, a) : loader(url, a)))
        .catch(() => loadAnnotation(url, a)));
    }
    return cache.get(key);
  }

  function entryFor(all, url, a) {
    const entry = all[url.href] || all[a.getAttribute("href")];
    return entry && entry.html ? entry : null;
  }

  // The article's first paragraph, links included.
  async function loadWikipedia(url, a) {
    const title = decodeURIComponent(url.pathname.slice("/wiki/".length));
    const api =
      url.origin +
      "/w/api.php?action=parse&format=json&formatversion=2&origin=*&redirects=1" +
      "&prop=text&section=0&page=" + encodeURIComponent(title);
    const res = await fetch(api);
    if (!res.ok) throw new Error("wikipedia " + res.status);
    const parsed = (await res.json()).parse;
    const html = parsed.text;
    const doc = new DOMParser().parseFromString(html, "text/html");
    const p = Array.from(doc.querySelectorAll(".mw-parser-output > p")).find((p) => p.textContent.trim());
    if (!p) throw new Error("no lead paragraph");
    p.querySelectorAll("sup.reference, .mw-ref, style").forEach((el) => el.remove());
    const body = document.createElement("div");
    body.appendChild(sanitize(p.outerHTML, url));
    // Top-level popups are titled as the link reads ("Georgia College");
    // nested ones by the article, since inline link text ("public") is often partial.
    return { title: a.closest(".popup") ? parsed.title : a.textContent.trim(), style: "wikipedia", body };
  }

  async function loadLocal(url, a) {
    // Absolute links to liambald.win still preview the local copy when testing,
    // and root-relative paths resolve against the site root (for previews hosted
    // in a subfolder).
    const fromRoot = (path) => new URL(path.replace(/^\//, ""), siteRoot);
    let fetchUrl = url.origin === siteRoot.origin && url.pathname.startsWith(siteRoot.pathname)
      ? new URL(url.href)
      : fromRoot(url.pathname + url.search);
    // Clean URLs (/reading) are folders with an index.html inside.
    if (!/\.html?$/.test(fetchUrl.pathname)) fetchUrl.pathname = fetchUrl.pathname.replace(/\/?$/, "/index.html");
    const res = await fetch(fetchUrl);
    if (!res.ok) throw new Error("local " + res.status);
    const doc = new DOMParser().parseFromString(await res.text(), "text/html");
    const main = doc.querySelector("main.page");
    if (!main) throw new Error("not a site page"); // e.g. a separate app

    // Resolve relative links/images against the page they came from.
    const resolve = (v) => (/^\/(?!\/)/.test(v) ? fromRoot(v) : new URL(v, fetchUrl)).href;
    main.querySelectorAll("[href]").forEach((el) => el.setAttribute("href", resolve(el.getAttribute("href"))));
    main.querySelectorAll("[src]").forEach((el) => el.setAttribute("src", resolve(el.getAttribute("src"))));
    main.querySelectorAll("script, .theme-toggle, iframe").forEach((el) => el.remove());
    // Drop "← Back to ..." footers; they mean nothing inside a popup.
    main.querySelectorAll("p").forEach((p) => {
      if (/^\s*\u2190/.test(p.textContent)) p.remove();
    });
    // The homepage hides "Recent" entries older than 4 months with a script.
    const cutoff = new Date(new Date().getFullYear(), new Date().getMonth() - 4, 1);
    main.querySelectorAll(".recent-item[data-date]").forEach((item) => {
      const [y, m] = item.dataset.date.split("-").map(Number);
      if (new Date(y, m - 1, 1) < cutoff) item.remove();
    });
    main.querySelectorAll(".recent").forEach((s) => { if (!s.querySelector(".recent-item")) s.remove(); });
    // Footnote anchors would collide with the host page's ids.
    main.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));

    const h1 = main.querySelector("h1");
    const title = h1 ? h1.textContent.trim() : doc.title;
    if (h1) h1.remove();

    const body = document.createElement("div");
    body.className = "popup-page";
    body.append(...main.childNodes);
    return { title, source: url.host === location.host ? "" : url.host, body };
  }

  async function loadAnnotation(url, a) {
    const all = await annotations();
    const entry = entryFor(all, url, a) || all[url.href];
    const body = document.createElement("div");
    if (!entry || !entry.html) {
      // Not annotated yet (run scripts/build_annotations.py): show where it goes.
      body.className = "popup-empty";
      const shown = url.href.replace(/^https?:\/\/(www\.)?/, "").split(/[?#]/)[0];
      try { body.textContent = decodeURI(shown); } catch (e) { body.textContent = shown; }
      return {
        // A title without text is often a bot-check page ("Client Challenge"); use the link's words.
        title: a.textContent.trim() || url.hostname,
        source: url.hostname.replace(/^www\./, ""),
        body,
        compact: true,
      };
    }
    const meta = [entry.author, entry.date].filter(Boolean).join(" \u00b7 ");
    if (meta) {
      const p = document.createElement("p");
      p.className = "popup-meta";
      p.textContent = meta;
      body.appendChild(p);
    }
    body.appendChild(sanitize(entry.html, url));
    const asset = (path) => path && new URL(path, annotationsUrl).href;
    return {
      title: entry.title || a.textContent.trim(),
      source: entry.style ? "" : entry.site || url.hostname.replace(/^www\./, ""),
      style: entry.style,
      logo: asset(entry.logo),
      image: asset(entry.image),
      body,
    };
  }

  // Keep only simple text formatting from outside HTML.
  const ALLOWED = new Set(["P", "EM", "I", "B", "STRONG", "A", "SUP", "SUB", "UL", "OL", "LI", "BLOCKQUOTE", "BR", "SPAN", "SMALL", "CODE"]);
  function sanitize(html, base) {
    const doc = new DOMParser().parseFromString("<div>" + html + "</div>", "text/html");
    const frag = document.createDocumentFragment();
    (function walk(src, dest) {
      for (const node of src.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) {
          dest.appendChild(document.createTextNode(node.textContent));
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          if (!ALLOWED.has(node.tagName)) {
            if (!["STYLE", "SCRIPT", "LINK", "META"].includes(node.tagName)) walk(node, dest);
            continue;
          }
          const el = document.createElement(node.tagName);
          if (node.tagName === "A" && node.getAttribute("href")) {
            try {
              const href = new URL(node.getAttribute("href"), base);
              if (href.protocol === "http:" || href.protocol === "https:") el.href = href.href;
            } catch (e) {}
          }
          walk(node, el);
          dest.appendChild(el);
        }
      }
    })(doc.body.firstChild, frag);
    // Drop the empty paragraphs Wikipedia leaves behind.
    frag.querySelectorAll && frag.querySelectorAll("p").forEach((p) => { if (!p.textContent.trim()) p.remove(); });
    return frag;
  }

  // ── Popup windows ───────────────────────────────────────────────────────

  let mouseX = 0, mouseY = 0, zIndex = 1000;
  document.addEventListener("mousemove", (e) => { mouseX = e.clientX; mouseY = e.clientY; }, { passive: true });

  function openPopup(a) {
    const url = parse(a);
    if (!url) return;
    const parent = a.closest(".popup");
    // Only one popup per level: opening a new one replaces its siblings.
    allPopups().filter((p) => p._parent === parent).forEach(closePopup);

    const pop = document.createElement("div");
    pop.className = "popup popup-" + kindOf(url);
    pop.lang = "en"; // lets the browser hyphenate justified text
    pop._parent = parent;
    pop._link = a;
    pop.style.zIndex = ++zIndex;
    pop.setAttribute("role", "dialog");

    const bar = document.createElement("div");
    bar.className = "popup-bar";
    const titleLink = document.createElement("a");
    titleLink.className = "popup-title";
    titleLink.href = url.href;
    titleLink.textContent = a.textContent.trim() || url.hostname;
    if (a.target) titleLink.target = a.target;
    const source = document.createElement("span");
    source.className = "popup-source";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "popup-close";
    close.setAttribute("aria-label", "Close");
    close.textContent = "\u00d7";
    close.addEventListener("click", () => closePopup(pop));
    bar.append(iconElement(iconFor(url)), titleLink, source, close);

    const body = document.createElement("div");
    body.className = "popup-body";
    body.innerHTML = '<p class="popup-loading">Loading\u2026</p>';

    pop.append(bar, body);
    document.body.appendChild(pop);
    a._popup = pop;
    a.classList.add("popup-open");
    position(pop, a);
    requestAnimationFrame(() => pop.classList.add("visible"));

    load(url, a).then((content) => {
      if (!pop.isConnected) return;
      // A nested popup takes the look of the popup it was opened from.
      const styleName = (parent && parent._style) || content.style;
      const style = SOURCE_STYLES[styleName];
      pop._style = styleName;
      if (style) {
        pop.classList.add("popup-style-" + styleName);
        if (style.font) loadFont(style.font);
        const logoUrl = (content.style === styleName && content.logo) || style.logo;
        if (logoUrl) {
          const logo = document.createElement("img");
          logo.className = "popup-logo";
          logo.src = logoUrl;
          logo.alt = "";
          bar.firstChild.replaceWith(logo);
        }
      }
      titleLink.textContent = content.title;
      source.textContent = content.source || "";

      const text = document.createElement("div");
      text.className = "popup-text";
      text.appendChild(content.body.cloneNode(true));
      body.replaceChildren(text);
      if (content.image) {
        const img = document.createElement("img");
        img.className = "popup-figure";
        img.src = content.image;
        img.alt = "";
        img.addEventListener("load", () => position(pop, a));
        body.appendChild(img);
      }
      pop.classList.toggle("popup-compact", !!content.compact);
      fitWidth(pop, text);
      clamp(text);
      position(pop, a);
    });
  }

  const fontsLoaded = new Set();
  function loadFont(href) {
    if (fontsLoaded.has(href)) return;
    fontsLoaded.add(href);
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
  }

  // A two-line justified paragraph spreads its first line's words far apart.
  // Widen the popup (within reason) so such a paragraph fits on one line.
  function fitWidth(pop, text) {
    const maxText = Math.min(640, document.documentElement.clientWidth - 24 - (pop.offsetWidth - text.clientWidth));
    let need = 0;
    text.querySelectorAll("p").forEach((p) => {
      const lineHeight = parseFloat(getComputedStyle(p).lineHeight);
      if (Math.round(p.getBoundingClientRect().height / lineHeight) !== 2) return;
      p.style.whiteSpace = "nowrap";
      need = Math.max(need, p.scrollWidth);
      p.style.whiteSpace = "";
    });
    if (need > text.clientWidth && need <= maxText) {
      pop.style.width = Math.ceil(need + pop.offsetWidth - text.clientWidth + 2) + "px";
    }
  }

  // Cut the text off with "…" at the last word that fits. Everything after
  // the cut is removed, so nothing hangs past the popup's edge.
  function clamp(box) {
    if (box.scrollHeight <= box.clientHeight + 1) return;
    const limit = box.getBoundingClientRect().top + box.clientHeight;
    const range = document.createRange();
    const bottomOf = (node) => {
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      return rects.length ? rects[rects.length - 1].bottom : -Infinity;
    };
    const visible = (node) => {
      for (let el = node.parentElement; el && el !== box; el = el.parentElement) {
        if (getComputedStyle(el).opacity === "0") return false;
      }
      return true;
    };

    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let cut = null, lastText = null, node;
    while ((node = walker.nextNode())) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.textContent.trim()) continue;
        if (bottomOf(node) > limit) { cut = node; break; }
        if (visible(node)) lastText = node;
      } else if (node.tagName === "IMG" && node.getBoundingClientRect().bottom > limit) {
        cut = node;
        break;
      }
    }
    if (!cut) return;

    if (cut.nodeType === Node.TEXT_NODE) {
      const full = cut.textContent;
      let lo = 0, hi = full.length;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        cut.textContent = full.slice(0, mid) + "\u2026";
        if (bottomOf(cut) <= limit) lo = mid; else hi = mid - 1;
      }
      let kept = full.slice(0, lo);
      if (lo < full.length && /\s/.test(kept)) kept = kept.replace(/\s+\S*$/, "");
      kept = kept.replace(/[\s,;:.\u2014\u2013-]+$/, "");
      if (kept) {
        cut.textContent = kept + "\u2026";
        removeAfter(cut, box);
        return;
      }
    }
    removeAfter(cut, box);
    removeUp(cut, box);
    // Don't leave a heading with nothing under it.
    let tail = box.lastElementChild;
    while (tail && /^H[1-6]$/.test(tail.tagName)) {
      tail.remove();
      tail = box.lastElementChild;
    }
    // End on "…" only when the last thing shown is running text.
    if (lastText && lastText.isConnected && lastText.parentElement.closest("p, li, blockquote")) {
      lastText.textContent = lastText.textContent.replace(/[\s,;:.\u2014\u2013-]+$/, "") + "\u2026";
    }
  }

  function removeAfter(node, box) {
    for (let n = node; n && n !== box; n = n.parentNode) {
      while (n.nextSibling) n.nextSibling.remove();
    }
  }

  // Remove a node, then any ancestors it leaves empty.
  function removeUp(node, box) {
    let parent = node.parentNode;
    node.remove();
    while (parent && parent !== box && !parent.textContent.trim() && !parent.querySelector("img")) {
      const next = parent.parentNode;
      parent.remove();
      parent = next;
    }
  }

  function allPopups() {
    return Array.from(document.querySelectorAll("body > .popup"));
  }

  function closePopup(pop) {
    allPopups().filter((p) => p._parent === pop).forEach(closePopup);
    clearTimeout(pop._closeTimer);
    if (pop._link) {
      pop._link._popup = null;
      pop._link.classList.remove("popup-open");
    }
    pop.remove();
  }

  function scheduleClose(pop) {
    clearTimeout(pop._closeTimer);
    pop._closeTimer = setTimeout(() => closePopup(pop), CLOSE_DELAY);
  }

  // Hovering a popup keeps it and every popup above it in the chain open.
  function keepOpen(pop) {
    for (let p = pop; p; p = p._parent) clearTimeout(p._closeTimer);
  }

  // Place below the hovered line of the link; flip above if it won't fit.
  function position(pop, a) {
    const rects = Array.from(a.getClientRects());
    const rect = rects.find((r) => mouseY >= r.top - 2 && mouseY <= r.bottom + 2) || rects[0] || a.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const margin = 12, gap = 6;
    const w = pop.offsetWidth, h = pop.offsetHeight;

    let left = Math.min(Math.max(rect.left, mouseX - 40), vw - margin - w);
    left = Math.max(margin, left);
    let top = rect.bottom + gap;
    if (top + h > vh - margin) {
      top = rect.top - gap - h >= margin ? rect.top - gap - h : Math.max(margin, vh - margin - h);
    }
    pop.style.left = left + window.scrollX + "px";
    pop.style.top = top + window.scrollY + "px";
  }

  document.addEventListener("mouseover", (e) => {
    const pop = e.target.closest(".popup");
    if (pop) keepOpen(pop);

    const a = e.target.closest("a[href]");
    if (!a || a.contains(e.relatedTarget) || a.closest(".popup-bar") || !parse(a)) return;
    if (a._popup) { keepOpen(a._popup); return; }
    clearTimeout(a._openTimer);
    a._openTimer = setTimeout(() => openPopup(a), OPEN_DELAY);
  });

  document.addEventListener("mouseout", (e) => {
    const a = e.target.closest("a[href]");
    if (a && !a.contains(e.relatedTarget)) {
      clearTimeout(a._openTimer);
      if (a._popup) scheduleClose(a._popup);
    }
    const pop = e.target.closest(".popup");
    if (pop && !pop.contains(e.relatedTarget)) scheduleClose(pop);
  });

  // Clicking a link dismisses any pending popup; Esc / outside click closes all.
  document.addEventListener("click", (e) => {
    const a = e.target.closest("a[href]");
    if (a) clearTimeout(a._openTimer);
    if (!e.target.closest(".popup")) allPopups().forEach(closePopup);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") allPopups().forEach(closePopup);
  });

  // ── Init ────────────────────────────────────────────────────────────────

  // Fetch source fonts early so branded popups don't reflow when they open.
  if (document.querySelector('main a[href*="mercatus.org"]')) loadFont(SOURCE_STYLES.mercatus.font);
  annotations(); // warm the cache so the first external popup is instant
})();
