/* Molly docs: two small behaviours.
   1. The language menu opens the same page in the other language (both trees have the same paths),
      also when the site is served under a sub-path.
   2. Molly the cat on the home page flickers like in the app: 8% of the letters change every 140 ms.
      She stays still under reduced motion and while the tab is hidden. */
(function () {
  var LANGS = ["en", "ru"]

  function counterpart(lang) {
    var path = location.pathname
    var re = new RegExp("/(" + LANGS.join("|") + ")/")
    if (!re.test(path)) return null
    // No hash: the two languages give their headings different anchors.
    return path.replace(re, "/" + lang + "/")
  }

  // The theme's own language handler looks the page up in a sitemap, which needs site_url, and otherwise
  // opens the language's home. Catch the click first (window, capture phase) and open the same page.
  window.addEventListener(
    "click",
    function (event) {
      var link = event.target instanceof Element ? event.target.closest(".md-select__link[hreflang]") : null
      if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
      var target = counterpart(link.getAttribute("hreflang"))
      if (!target) return
      event.preventDefault()
      event.stopImmediatePropagation()
      location.assign(target)
    },
    true,
  )

  function markLanguage() {
    var current = document.documentElement.lang
    document.querySelectorAll(".md-select__link[hreflang]").forEach(function (a) {
      var target = counterpart(a.getAttribute("hreflang"))
      if (target) a.setAttribute("href", target)
      if (a.getAttribute("hreflang") === current) a.setAttribute("aria-current", "true")
      else a.removeAttribute("aria-current")
    })
  }

  var GLYPHS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
  var timer = null

  function animateCat() {
    if (timer) {
      clearInterval(timer)
      timer = null
    }
    var node = document.querySelector("pre.m-cat")
    if (!node) return
    var base = node.textContent
    var reduce = window.matchMedia("(prefers-reduced-motion: reduce)")
    var cells = []
    for (var i = 0; i < base.length; i++) {
      var ch = base[i]
      if (ch !== " " && ch !== "\n" && ch !== "·") cells.push(i)
    }
    var chars = base.split("")
    timer = setInterval(function () {
      if (!node.isConnected) {
        clearInterval(timer)
        timer = null
        return
      }
      if (reduce.matches || document.hidden) return
      var n = Math.round(cells.length * 0.08)
      for (var k = 0; k < n; k++) {
        var at = cells[Math.floor(Math.random() * cells.length)]
        chars[at] = GLYPHS[Math.floor(Math.random() * GLYPHS.length)]
      }
      node.textContent = chars.join("")
    }, 140)
  }

  function onPage() {
    markLanguage()
    animateCat()
  }

  if (window.document$ && typeof window.document$.subscribe === "function") {
    window.document$.subscribe(onPage)
  } else if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", onPage)
  } else {
    onPage()
  }
})()
