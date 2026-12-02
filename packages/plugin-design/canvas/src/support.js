/*!
 * Molly Design — support.js
 * Browser runtime for .dc.html artboards (the format is a compatible clone of Claude Design).
 *
 * Contract: window.ArtRuntime.mount({ root, props, filename?, onError? })
 *           -> { setProps(next), destroy(), templateInfo }
 *  - onError(err) is called for every error shown in the banner (including
 *    errors from the async re-render after setState);
 *  - templateInfo[tid] = { tid, path, tag, kind, label? } describes the template nodes
 *    for selection and comments (the view-state reference (clean-room rewrite pending)).
 *
 * Principles (see the spec, section "Runtime", and the format reference (clean-room rewrite pending)):
 *  - The <x-dc> markup is taken as content.cloneNode(true): it is NOT executed
 *    and NOT rebuilt from strings (no innerHTML). Exactly one
 *    <script type="text/x-dc" data-dc-script> block is executed: the author's Component class.
 *  - {{hole}} is a dotted path into the renderVals() object only. Expressions, calls and
 *    literals are forbidden: ArtRuntimeError {path, message, filename?, offset?,
 *    line?, column?} + banner (x-dc-error).
 *  - <sc-for list="{{items}}" as="item"> and <sc-if value="{{flag}}"> follow format.md.
 *  - setProps → targeted re-render by hole subscriptions (not a full re-render).
 *  - Vanilla JS, no dependencies; loaded with a classic <script src="./support.js">.
 *
 * Original work (Molly Design): semantics were checked against format.md,
 * the Claude Design original code was not copied.
 */
(function (global) {
  'use strict';

  // ---------------------------------------------------------------------------
  // Errors
  // ---------------------------------------------------------------------------

  function ArtRuntimeError(path, message, loc) {
    const instance = new Error(message);
    instance.name = 'ArtRuntimeError';
    instance.path = path;
    // filename/offset/line/column: set when the artboard file is known (the filename option
    // of mount) and when the position can be extracted (hole in a text node / attribute)
    if (loc) {
      if (loc.filename) instance.filename = loc.filename;
      if (loc.offset !== undefined) instance.offset = loc.offset;
      if (loc.line !== undefined) instance.line = loc.line;
      if (loc.column !== undefined) instance.column = loc.column;
    }
    // so instanceof works in the caller's realm (jsdom/iframe), not only here
    Object.setPrototypeOf(instance, ArtRuntimeError.prototype);
    return instance;
  }
  ArtRuntimeError.prototype = Object.create(Error.prototype);
  ArtRuntimeError.prototype.constructor = ArtRuntimeError;

  function toRuntimeError(err, fallbackPath, filename) {
    if (err && err.name === 'ArtRuntimeError' && err.path !== undefined) {
      // the filename from the mount option must be on every error that reaches
      // the user: errors built inside the runtime without fileLoc()
      // (renderVals/setProps/script) are completed without overwriting a known one.
      if (filename && err.filename === undefined) err.filename = filename;
      return err;
    }
    const message = err && err.message ? err.message : String(err);
    return ArtRuntimeError(fallbackPath, message, filename ? { filename: filename } : null);
  }

  // ---------------------------------------------------------------------------
  // Hole grammar: dotted path only
  // ---------------------------------------------------------------------------

  // {{ user.name }}, {{ $index }}, {{ item.label }}; everything else is forbidden.
  const PATH_RE = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*$/;
  const SEG_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
  const HOLE_RE = /\{\{\s*([^{}]*?)\s*\}\}/g;
  // Keywords are allowed as values (compatible with the hint-* examples in format.md),
  // but renderVals() takes priority.
  const KEYWORDS = Object.assign(Object.create(null), { true: true, false: false, null: null });

  function hasOwn(obj, key) {
    return obj !== null && obj !== undefined && Object.prototype.hasOwnProperty.call(obj, key);
  }

  // Artboard file name during mount ({ filename }); it ends up in ArtRuntimeError
  // and the banner. mount is synchronous, so a module variable is enough.
  let currentFile = null;

  function fileLoc() {
    return currentFile ? { filename: currentFile } : null;
  }

  /**
   * Position of a hole inside a text node / attribute value: offset from the start of
   * the node, line/column accounting for line breaks before the hole (1-based).
   */
  function holeLoc(text, matchIndex) {
    const before = text.slice(0, matchIndex);
    let line = 1;
    let nlAt = -1;
    for (let i = 0; i < before.length; i++) {
      if (before.charCodeAt(i) === 10) {
        line++;
        nlAt = i;
      }
    }
    return { filename: currentFile, offset: matchIndex, line: line, column: matchIndex - nlAt };
  }

  function validateHolePath(raw, loc) {
    if (!PATH_RE.test(raw)) {
      throw ArtRuntimeError(
        raw,
        'Expression in hole is forbidden: {{' + raw + '}}; only a dotted path from renderVals() is allowed',
        loc
      );
    }
    return raw;
  }

  /**
   * '{{ x }}' (exactly one hole for the whole value) → 'x'; otherwise throw.
   */
  function parseWholeHoleRef(text, where) {
    const raw = String(text);
    const trimmed = raw.trim();
    const m = /^\{\{([^{}]*?)\}\}$/.exec(trimmed);
    if (!m) {
      throw ArtRuntimeError(
        trimmed,
        where + ': expected exactly one hole like {{path}}, got: ' + trimmed,
        fileLoc()
      );
    }
    return validateHolePath(m[1].trim(), holeLoc(raw, raw.indexOf('{{')));
  }

  /**
   * Text/attribute → segments [{t:'s', v} | {t:'h', path}].
   * Throws ArtRuntimeError on any invalid hole.
   */
  function parseParts(text) {
    const parts = [];
    let idx = 0;
    let m;
    HOLE_RE.lastIndex = 0;
    while ((m = HOLE_RE.exec(text)) !== null) {
      if (m.index > idx) parts.push({ t: 's', v: text.slice(idx, m.index) });
      parts.push({ t: 'h', path: validateHolePath(m[1].trim(), holeLoc(text, m.index)) });
      idx = m.index + m[0].length;
    }
    if (idx < text.length) parts.push({ t: 's', v: text.slice(idx) });
    return parts;
  }

  function toDisplay(v) {
    return v === undefined || v === null ? '' : String(v);
  }

  /**
   * Dotted-path resolution: the scope chain of loops (innermost outward), then vals.
   */
  function resolvePath(path, scopes, vals) {
    const segs = path.split('.');
    let cur;
    let found = false;
    for (let i = scopes.length - 1; i >= 0 && !found; i--) {
      const vars = scopes[i] && scopes[i].vars;
      if (vars && hasOwn(vars, segs[0])) {
        cur = vars[segs[0]];
        found = true;
      }
    }
    if (!found) {
      if (hasOwn(vals, segs[0])) cur = vals[segs[0]];
      else if (hasOwn(KEYWORDS, segs[0])) cur = KEYWORDS[segs[0]];
      else return undefined;
    }
    for (let i = 1; i < segs.length; i++) {
      if (cur === null || cur === undefined) return undefined;
      cur = cur[segs[i]];
    }
    return cur;
  }

  // ---------------------------------------------------------------------------
  // Value comparison (for targeted re-rendering)
  // ---------------------------------------------------------------------------

  function deepEqual(a, b, depth) {
    if (a === b) return true;
    if (depth > 32) return false;
    if (typeof a === 'function' || typeof b === 'function') return false;
    if (a === null || b === null || a === undefined || b === undefined) return a === b;
    if (typeof a !== 'object' || typeof b !== 'object') return a === b;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i], depth + 1)) return false;
      return true;
    }
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (let i = 0; i < ka.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(b, ka[i])) return false;
      if (!deepEqual(a[ka[i]], b[ka[i]], depth + 1)) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------------------
  // DCLogic: base class of the author's component (a global for data-dc-script)
  // ---------------------------------------------------------------------------

  function DCLogic(props) {
    this.props = props === null || props === undefined ? {} : props;
    this.state = {};
    this._updater = null;
  }
  DCLogic.prototype.setState = function setState(patch) {
    const next = typeof patch === 'function' ? patch(this.state, this.props) : patch;
    this.state = Object.assign({}, this.state, next === null || next === undefined ? {} : next);
    if (this._updater) this._updater();
  };
  DCLogic.prototype.forceUpdate = function forceUpdate() {
    if (this._updater) this._updater();
  };

  // ---------------------------------------------------------------------------
  // Composite: a subscription tree. Each composite is { scopes, bindings, subs, nodes,
  // attached }. binding: { deps: [path...], last: [...], update(cur, env),
  // always? — call on every render, not only when deps change }.
  // ---------------------------------------------------------------------------

  function dropHintAttrs(el) {
    // hint-*: author streaming hints; not needed in a static runtime.
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.indexOf('hint-') === 0) el.removeAttribute(attr.name);
    }
  }

  /** Joins segments with the current hole values (cur is in hole order). */
  function interpolate(parts, cur) {
    let out = '';
    let ci = 0;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      out += p.t === 's' ? p.v : toDisplay(cur[ci++]);
    }
    return out;
  }

  function parseTextIntoBinding(node, parts) {
    const deps = parts.filter((p) => p.t === 'h').map((p) => p.path);
    return {
      deps: deps,
      last: deps.map(() => undefined),
      update(cur) {
        const out = interpolate(parts, cur);
        if (node.data !== out) node.data = out; // textContent: HTML is escaped automatically
      },
    };
  }

  // onClick="{{ fn }}" → DOM event. The HTML parser lowercases the attribute name
  // (onclick), so the event name is matched case-insensitively; two
  // React names are translated: onDoubleClick, and onChange on input fields.
  function eventName(el, attrName) {
    const ev = attrName.slice(2).toLowerCase();
    if (ev === 'doubleclick') return 'dblclick';
    if (ev === 'change') {
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (tag === 'textarea' || (tag === 'input' && !/^(checkbox|radio|file)$/.test(type))) return 'input';
    }
    return ev;
  }

  function makeListenerBinding(el, attrName, path) {
    const ev = eventName(el, attrName);
    let current = null;
    el.addEventListener(ev, function (e) {
      if (typeof current === 'function') current(e);
    });
    return {
      deps: [path],
      last: [undefined],
      update(cur) {
        const v = cur[0];
        if (v !== null && v !== undefined && typeof v !== 'function') {
          console.warn('[ArtRuntime] ' + attrName + ' expects a function from renderVals()');
        }
        current = typeof v === 'function' ? v : null;
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Boolean attributes and field values work as in React
  // ---------------------------------------------------------------------------

  // disabled="false" in HTML means "off": for these attributes the hole decides
  // whether the attribute exists. Names are lowercase, as the parser returns them.
  const BOOLEAN_ATTRS = new Set(
    'disabled checked selected readonly required hidden open multiple autofocus novalidate formnovalidate'.split(' ')
  );
  // Input types whose value is just an attribute (for file the property cannot be written).
  const ATTR_VALUE_TYPES = /^(checkbox|radio|file|hidden|button|submit|reset|image)$/;

  // Field properties are compared with the live element on every render (always): input
  // rejected by a handler, rebuilt <option>s and new min/max do not change
  // the hole value itself. The property is written only on mismatch, so the cursor is not
  // disturbed. null/undefined means an uncontrolled field; switching to it clears the field.
  function makeValueBinding(el, deps, read) {
    let controlled = false;
    return {
      deps: deps,
      last: deps.map(() => undefined),
      always: true,
      update(cur) {
        const v = read(cur);
        const empty = v === undefined || v === null || typeof v === 'function';
        if (empty && !controlled) return;
        controlled = !empty;
        const tag = el.tagName.toLowerCase();
        if (tag === 'select' && el.multiple) {
          const wanted = (empty ? [] : [].concat(v)).map(String);
          for (const o of Array.from(el.options)) {
            const on = wanted.indexOf(o.value) !== -1;
            if (o.selected !== on) o.selected = on;
          }
          return;
        }
        if (tag === 'input' && ATTR_VALUE_TYPES.test(el.type)) return;
        const next = empty ? '' : String(v);
        // number: "1.50" and 1.5 are the same quantity, we do not overwrite what was typed
        const same =
          el.type === 'number' && el.value !== '' && next !== ''
            ? Number(el.value) === Number(next)
            : el.value === next;
        if (!same) el.value = next;
      },
    };
  }

  function makeCheckedBinding(el, path) {
    let want = null;
    const sync = () => {
      if (want !== null && el.checked !== want) el.checked = want;
    };
    return {
      deps: [path],
      last: [undefined],
      always: true,
      update(cur) {
        const v = cur[0];
        const prev = want;
        want = v === undefined || v === null ? null : !!v;
        if (want !== prev) {
          if (want === null) el.checked = false;
          else sync();
        } else if (want !== null) {
          // checkbox/radio toggle BEFORE click/change, and a render (microtask)
          // may run between handlers of the same event. Roll back the unchanged
          // value only after it, otherwise onChange would read the old checked.
          setTimeout(sync, 0);
        }
      },
    };
  }

  function teardownComposite(comp) {
    for (let i = 0; i < comp.subs.length; i++) teardownComposite(comp.subs[i]);
    comp.subs = [];
    comp.bindings = [];
    comp.attached = false;
    for (const n of comp.nodes) {
      if (n.parentNode) n.parentNode.removeChild(n);
    }
  }

  function processNodes(nodes, scopes) {
    const list = Array.from(nodes);
    const comp = { scopes: scopes, bindings: [], subs: [], nodes: list, attached: true };

    for (const node of list) {
      if (node.nodeType === 3) {
        // Text node: {{hole}} inside text
        const parts = parseParts(node.data);
        if (parts.length === 1 && parts[0].t === 's') continue; // static text
        comp.bindings.push(parseTextIntoBinding(node, parts));
      } else if (node.nodeType === 1) {
        handleElement(node, comp, scopes);
      }
      // comments and the rest stay as they are
    }
    // Flow control (sc-if/sc-for → placeholder) and <script> removal
    // change the list on the fly: record the actual set. Stale nodes
    // in comp.nodes break branch hiding and teardown.
    comp.nodes = Array.from(nodes);
    return comp;
  }

  function handleElement(el, comp, scopes) {
    const tag = el.tagName.toLowerCase();

    // Ban: executable scripts in markup. Remove them, never execute.
    if (tag === 'script') {
      console.warn('[ArtRuntime] <script> inside <x-dc> removed: only data-dc-script is executed');
      if (el.parentNode) el.parentNode.removeChild(el);
      return;
    }

    if (tag === 'sc-if') {
      handleScIf(el, comp, scopes);
      return;
    }
    if (tag === 'sc-for') {
      handleScFor(el, comp, scopes);
      return;
    }

    // Regular element: attributes
    dropHintAttrs(el);
    const fields = []; // bindings of the value/checked properties
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name;
      // A literal onclick="…" without a hole stays a regular attribute.
      if (/^on[a-z]/i.test(name) && attr.value.indexOf('{{') !== -1) {
        // Declarative events: onClick="{{ pick }}" is a function from renderVals()
        const path = parseWholeHoleRef(attr.value, '@' + name);
        el.removeAttribute(name);
        comp.bindings.push(makeListenerBinding(el, name, path));
        continue;
      }
      const parts = parseParts(attr.value); // throws on expressions: the ban is enforced
      const hasHole = parts.some((p) => p.t === 'h');
      if (!hasHole) continue; // leave a static attribute alone
      el.removeAttribute(name); // the {{...}} placeholder in the attribute goes away after the first render
      const deps = parts.filter((p) => p.t === 'h').map((p) => p.path);
      const isWhole = parts.length === 1 && parts[0].t === 'h';
      const read = isWhole ? (cur) => cur[0] : (cur) => interpolate(parts, cur);
      if (name === 'value' && (tag === 'input' || tag === 'textarea' || tag === 'select')) {
        fields.push(makeValueBinding(el, deps, read));
        if (tag !== 'input') continue; // textarea and select do not read the value attribute
      } else if (name === 'checked' && tag === 'input' && isWhole) {
        fields.push(makeCheckedBinding(el, deps[0]));
      }
      comp.bindings.push({
        deps: deps,
        last: deps.map(() => undefined),
        update(cur) {
          const v = read(cur);
          if (isWhole && BOOLEAN_ATTRS.has(name)) {
            if (v && typeof v !== 'function') el.setAttribute(name, '');
            else el.removeAttribute(name);
          } else if (v === undefined || v === null || typeof v === 'function') {
            el.removeAttribute(name);
          } else {
            el.setAttribute(name, toDisplay(v)); // raw value as the attribute string
          }
        },
      });
    }

    // Recursion into children is a separate composite
    comp.subs.push(processNodes(el.childNodes, scopes));
    // Properties go after all attributes of the element and its children: select already has
    // <option>s from sc-for, range has fresh min/max.
    if (fields.length) {
      comp.subs.push({ scopes: scopes, bindings: fields, subs: [], nodes: [], attached: true });
    }
  }

  /**
   * All nodes owned by the composite (its own + those expanded by nested
   * sc-for/sc-if subscriber composites).
   */
  function collectCompositeNodes(comp, out) {
    for (const n of comp.nodes) out.add(n);
    for (const s of comp.subs) collectCompositeNodes(s, out);
  }

  /**
   * Hiding an sc-if branch: returns ALL branch nodes to the holder, including rows
   * expanded by nested sc-for (they are not part of the branch's own comp.nodes).
   * Walk the direct children of parent in DOM order: the order is restored 1:1,
   * nodes deeper than the first level travel together with their subtrees.
   */
  function detachBranchNodes(comp, parent, holder) {
    const owned = new Set();
    collectCompositeNodes(comp, owned);
    if (parent) {
      for (const n of Array.from(parent.childNodes)) {
        if (owned.has(n)) holder.appendChild(n);
      }
    } else {
      // no parent: the nodes are already outside the DOM; stack them with no ordering guarantee
      for (const n of owned) {
        if (n.parentNode) holder.appendChild(n);
      }
    }
  }

  function handleScIf(el, comp, scopes) {
    dropHintAttrs(el);
    const valueAttr = el.getAttribute('value');
    if (valueAttr === null || valueAttr === undefined) {
      throw ArtRuntimeError('sc-if@value', '<sc-if> requires a value="{{flag}}" attribute', fileLoc());
    }
    const path = parseWholeHoleRef(valueAttr, 'sc-if@value');

    const placeholder = el.ownerDocument.createComment('sc-if');
    // Handle children where they are (inside el in the clone), then move them to the holder
    const branchComp = processNodes(el.childNodes, scopes);
    const holder = el.ownerDocument.createDocumentFragment();
    for (const n of Array.from(el.childNodes)) holder.appendChild(n);
    if (el.parentNode) el.parentNode.replaceChild(placeholder, el);

    branchComp.attached = false; // the first render decides

    comp.subs.push(branchComp);
    comp.bindings.push({
      deps: [path],
      last: [undefined],
      update(cur, env) {
        const want = !!cur[0];
        if (want && branchComp.attached !== true) {
          const parent = placeholder.parentNode;
          if (parent) {
            let n;
            while ((n = holder.firstChild)) parent.insertBefore(n, placeholder);
          }
          branchComp.attached = true;
          refresh(branchComp, env.vals, true); // the branch may have missed updates
        } else if (!want && branchComp.attached === true) {
          detachBranchNodes(branchComp, placeholder.parentNode, holder);
          branchComp.attached = false;
        }
      },
    });
  }

  /**
   * Mount validation of holes in the sc-for template: the template is otherwise parsed only
   * on expansion, and a forbidden expression in it would escape the ban while the
   * list is empty. Read-only: parseParts throws on any invalid hole.
   */
  function validateTemplateHoles(nodes) {
    for (const n of nodes) {
      if (n.nodeType === 3) {
        parseParts(n.data);
      } else if (n.nodeType === 1) {
        if (n.tagName.toLowerCase() === 'script') continue; // script text is not holes
        for (const attr of Array.from(n.attributes)) parseParts(attr.value);
        validateTemplateHoles(n.childNodes);
      }
    }
  }

  function handleScFor(el, comp, scopes) {
    dropHintAttrs(el);
    const listAttr = el.getAttribute('list');
    if (listAttr === null || listAttr === undefined) {
      throw ArtRuntimeError('sc-for@list', '<sc-for> requires a list="{{items}}" attribute', fileLoc());
    }
    const listPath = parseWholeHoleRef(listAttr, 'sc-for@list');
    const asName = el.getAttribute('as');
    if (!asName || !SEG_RE.test(asName)) {
      throw ArtRuntimeError('sc-for@as', '<sc-for> requires a valid as="name"', fileLoc());
    }

    const itemTemplate = Array.from(el.childNodes).map((n) => n.cloneNode(true));
    validateTemplateHoles(itemTemplate);
    const placeholder = el.ownerDocument.createComment('sc-for');
    if (el.parentNode) el.parentNode.replaceChild(placeholder, el);

    const loopComp = { scopes: scopes, bindings: [], subs: [], nodes: [placeholder], attached: true };
    comp.subs.push(loopComp);
    loopComp.bindings.push({
      deps: [listPath],
      last: [undefined],
      update(cur, env) {
        const raw = cur[0];
        if (raw !== null && raw !== undefined && !Array.isArray(raw)) {
          console.warn('[ArtRuntime] sc-for list "' + listPath + '" is not an array, rendering empty');
        }
        const items = Array.isArray(raw) ? raw : [];

        for (const old of loopComp.subs) teardownComposite(old);
        loopComp.subs = [];

        const parent = placeholder.parentNode;
        for (let i = 0; i < items.length; i++) {
          const scope = { vars: {} };
          scope.vars[asName] = items[i];
          scope.vars.$index = i;
          const chain = scopes.concat([scope]);
          const nodes = itemTemplate.map((n) => n.cloneNode(true));
          // clones go into a fragment: replacements/removals also work at the top level of the template
          const itemFrag = el.ownerDocument.createDocumentFragment();
          for (const n of nodes) itemFrag.appendChild(n);
          const itemComp = processNodes(itemFrag.childNodes, chain);
          loopComp.subs.push(itemComp);
          if (parent) {
            for (const n of Array.from(itemFrag.childNodes)) parent.insertBefore(n, placeholder);
          }
          refresh(itemComp, env.vals, true);
        }
      },
    });
  }

  // ---------------------------------------------------------------------------
  // Targeted re-render: only subscriptions with changed values are updated
  // ---------------------------------------------------------------------------

  function refresh(comp, vals, force) {
    if (comp.attached === false) return;
    for (const b of comp.bindings) {
      const cur = b.deps.map((p) => resolvePath(p, comp.scopes, vals));
      const changed =
        force || b.always || b.deps.some((_, i) => !deepEqual(cur[i], b.last[i], 0));
      if (changed) {
        b.update(cur, { vals: vals, scopes: comp.scopes });
        b.last = cur;
      }
    }
    for (const sub of comp.subs) refresh(sub, vals, force);
  }

  // ---------------------------------------------------------------------------
  // Bans in the author script (static source check)
  // ---------------------------------------------------------------------------

  const BANNED_PATTERNS = [
    [/\bfetch\s*\(/, 'fetch() — network access in an artboard is forbidden'],
    [/\bXMLHttpRequest\b/, 'XMLHttpRequest — network access in an artboard is forbidden'],
    [/\bWebSocket\b/, 'WebSocket — network access in an artboard is forbidden'],
    [/\bEventSource\b/, 'EventSource — network access in an artboard is forbidden'],
    [/\bsendBeacon\b/, 'sendBeacon — network access in an artboard is forbidden'],
    [/\bimport\s*\(/, 'dynamic import() is forbidden'],
    [/\beval\s*\(/, 'eval() is forbidden'],
    [/\bnew\s+Function\b/, 'new Function() is forbidden'],
    [/document\s*\.\s*write(?:ln)?\s*\(/, 'document.write — script-built DOM is forbidden'],
    [/\.\s*innerHTML\s*=/, 'innerHTML — script-built DOM is forbidden'],
    [/\.\s*outerHTML\s*=/, 'outerHTML — script-built DOM is forbidden'],
    [/\binsertAdjacentHTML\s*\(/, 'insertAdjacentHTML — script-built DOM is forbidden'],
  ];

  function assertScriptAllowed(source) {
    for (const [re, reason] of BANNED_PATTERNS) {
      if (re.test(source)) {
        throw ArtRuntimeError('script', 'data-dc-script rejected: ' + reason, fileLoc());
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Error banner in root (class x-dc-error)
  // ---------------------------------------------------------------------------

  function showError(root, err, onError) {
    if (typeof onError === 'function') {
      try {
        onError(err);
      } catch (e) {
        /* the error observer must not break the runtime */
      }
    }
    try {
      const doc = root.ownerDocument;
      for (const el of Array.from(root.querySelectorAll('.x-dc-error'))) {
        if (el.parentNode) el.parentNode.removeChild(el);
      }
      const where =
        (err.filename ? ' ' + err.filename : '') +
        (err.line !== undefined ? ':' + err.line + ':' + err.column : '');
      const banner = doc.createElement('div');
      banner.className = 'x-dc-error';
      banner.textContent = 'ArtRuntime [' + err.path + ']' + where + ': ' + err.message;
      root.appendChild(banner);
    } catch (e) {
      /* banner is best effort */
    }
    if (typeof console !== 'undefined' && console.error) {
      console.error('[ArtRuntime]', err.path + ':', err.message);
    }
  }

  // ---------------------------------------------------------------------------
  // Template anchors: data-kc-tid / data-kc-path (view-state.md)
  // ---------------------------------------------------------------------------

  // tid is the number of an ELEMENT of the <x-dc> fragment in document order (zero-based), including
  // helmet/sc-for/sc-if/script; path is the same nodes by position among element children.
  // Numbering goes over the template BEFORE expansion: sc-for copies inherit the attributes.

  const LABEL_MAX = 60;
  const INLINE_TAGS = new Set(
    'a abbr b bdi bdo br cite code data dfn em i kbd mark q s samp small span strong sub sup time u var wbr'.split(' ')
  );
  const TEXT_TAGS = new Set(
    'h1 h2 h3 h4 h5 h6 p span a button label li td th em strong small blockquote figcaption dt dd caption legend b i u q cite code pre mark time summary input textarea select option'.split(' ')
  );
  const SHAPE_TAGS = new Set(
    'div section article aside header footer main nav figure ul ol dl form table tr tbody thead tfoot svg g rect circle ellipse path polygon use defs'.split(' ')
  );

  function elementKids(el) {
    const host = el.content && String(el.tagName).toLowerCase() === 'template' ? el.content : el;
    const out = [];
    for (const n of Array.from(host.childNodes)) if (n.nodeType === 1) out.push(n);
    return out;
  }

  function templateText(el) {
    let out = '';
    const walk = (node) => {
      if (out.length > LABEL_MAX * 4) return;
      for (const n of Array.from(node.childNodes)) {
        if (n.nodeType === 3) out += n.data;
        else if (n.nodeType === 1) {
          const t = n.tagName.toLowerCase();
          if (t === 'script' || t === 'style') continue;
          out += ' ';
          walk(n);
          out += ' ';
        }
      }
    };
    walk(el);
    return out.replace(/\s+/g, ' ').trim();
  }

  function hasOwnText(el) {
    for (const n of Array.from(el.childNodes)) if (n.nodeType === 3 && n.data.trim()) return true;
    return false;
  }

  function onlyInlineKids(el) {
    return elementKids(el).every((c) => INLINE_TAGS.has(c.tagName.toLowerCase()) && onlyInlineKids(c));
  }

  function elementKind(el, tag) {
    if (tag === 'img' || tag === 'picture' || tag === 'image' || tag === 'video') return 'image';
    if (tag === 'hr' || tag === 'line' || tag === 'polyline') return 'line';
    if (tag === 'svg') {
      const kids = elementKids(el);
      if (kids.length && kids.every((c) => /^(line|polyline)$/i.test(c.tagName))) return 'line';
      return 'shape';
    }
    if (TEXT_TAGS.has(tag)) return 'text';
    if (hasOwnText(el) && onlyInlineKids(el)) return 'text';
    if (SHAPE_TAGS.has(tag)) return 'shape';
    return 'other';
  }

  function describeElement(el, tid, path) {
    const tag = el.tagName.toLowerCase();
    const info = { tid: tid, path: path, tag: tag, kind: elementKind(el, tag) };
    let text = '';
    if (tag === 'img') text = (el.getAttribute('alt') || '').replace(/\s+/g, ' ').trim();
    else if (tag !== 'script' && tag !== 'style' && tag !== 'helmet') text = templateText(el);
    if (text) info.label = Array.from(text).slice(0, LABEL_MAX).join('').trim();
    return info;
  }

  /** Sets data-kc-tid / data-kc-path on all elements of the fragment and describes them. */
  function stampTemplate(nodes) {
    const info = [];
    let tid = 0;
    const walk = (el, path) => {
      const id = tid++;
      info[id] = describeElement(el, id, path);
      el.setAttribute('data-kc-tid', String(id));
      el.setAttribute('data-kc-path', path);
      elementKids(el).forEach((child, i) => walk(child, path + '/' + i));
    };
    Array.from(nodes)
      .filter((n) => n.nodeType === 1)
      .forEach((el, i) => walk(el, String(i)));
    return info;
  }

  // ---------------------------------------------------------------------------
  // mount
  // ---------------------------------------------------------------------------

  function compileComponent(source) {
    assertScriptAllowed(source);
    // The class is declared inside the function and returned outward; DCLogic is taken
    // from the realm global at the time the class declaration is evaluated.
    const factory = new Function(source + '\n;return Component;');
    let ComponentClass;
    try {
      ComponentClass = factory();
    } catch (e) {
      throw ArtRuntimeError('script', 'data-dc-script failed to compile: ' + (e && e.message));
    }
    if (typeof ComponentClass !== 'function') {
      throw ArtRuntimeError('script', 'data-dc-script must declare class Component extends DCLogic');
    }
    if (ComponentClass !== DCLogic && !(ComponentClass.prototype instanceof DCLogic)) {
      throw ArtRuntimeError('script', 'class Component must extend DCLogic');
    }
    return ComponentClass;
  }

  function safeRenderVals(component) {
    let vals;
    try {
      vals = component.renderVals();
    } catch (e) {
      if (e && e.name === 'ArtRuntimeError') throw e;
      throw ArtRuntimeError('renderVals', 'renderVals() failed: ' + (e && e.message ? e.message : String(e)));
    }
    if (vals === null || vals === undefined || typeof vals !== 'object' || Array.isArray(vals)) {
      throw ArtRuntimeError('renderVals', 'renderVals() must return a values object');
    }
    return vals;
  }

  function mount(options) {
    if (!options || typeof options !== 'object') {
      throw ArtRuntimeError('mount', 'mount expects { root, props }');
    }
    const root = options.root;
    if (!root || root.nodeType !== 1) {
      throw ArtRuntimeError('root', 'mount: root must be an HTMLElement');
    }
    let props = options.props;
    if (props === null || props === undefined) props = {};
    if (typeof props !== 'object' || Array.isArray(props)) {
      throw ArtRuntimeError('props', 'mount: props must be an object');
    }
    if (options.filename !== undefined && options.filename !== null && typeof options.filename !== 'string') {
      throw ArtRuntimeError('mount', 'mount: filename must be a string');
    }
    const filename = options.filename === undefined || options.filename === null ? null : options.filename;
    const onError = typeof options.onError === 'function' ? options.onError : null;

    const doc = root.ownerDocument;
    const prevFile = currentFile;
    currentFile = filename;
    try {
      const xdc =
        String(root.tagName).toLowerCase() === 'x-dc'
          ? root
          : root.querySelector('x-dc');
      if (!xdc) {
        throw ArtRuntimeError('root', 'mount: <x-dc> not found inside root');
      }

      const scriptEl =
        root.querySelector('script[type="text/x-dc"][data-dc-script]') ||
        doc.querySelector('script[type="text/x-dc"][data-dc-script]');
      if (!scriptEl) {
        throw ArtRuntimeError('script', 'mount: <script type="text/x-dc" data-dc-script> not found');
      }
      const source = scriptEl.textContent;

      // data-props: a single JSON; HTML entities are already decoded by the parser.
      if (scriptEl.getAttribute('data-props') !== null) {
        try {
          JSON.parse(scriptEl.getAttribute('data-props'));
        } catch (e) {
          throw ArtRuntimeError('data-props', 'data-props is not valid JSON: ' + (e && e.message));
        }
      }

      // Clone of the storage markup: markup is not executed and not rebuilt from strings.
      const templateNodes = Array.from(xdc.childNodes).map((n) => n.cloneNode(true));
      const restoreNodes = templateNodes.map((n) => n.cloneNode(true));

      const templateInfo = stampTemplate(templateNodes);

      const ComponentClass = compileComponent(source);
      const component = new ComponentClass(Object.assign({}, props));
      if (typeof component.renderVals !== 'function') {
        throw ArtRuntimeError('renderVals', 'Component must have a renderVals() method');
      }

      // Building the subscription tree over the clone. Clones are first placed in a
      // fragment: top-level nodes get a parent, so replacements
      // (sc-if/sc-for → placeholder) and removals (<script>) work
      // the same at any depth.
      const buildFrag = doc.createDocumentFragment();
      for (const n of templateNodes) buildFrag.appendChild(n);
      const rootComposite = processNodes(buildFrag.childNodes, []);

      // Install: clear <x-dc> and move the processed nodes from the fragment
      while (xdc.firstChild) xdc.removeChild(xdc.firstChild);
      for (const n of Array.from(buildFrag.childNodes)) xdc.appendChild(n);

      let vals = safeRenderVals(component);
      refresh(rootComposite, vals, true);
      if (typeof component.componentDidMount === 'function') {
        try {
          component.componentDidMount();
        } catch (e) {
          throw ArtRuntimeError('componentDidMount', 'componentDidMount failed: ' + (e && e.message));
        }
      }

      let destroyed = false;
      let scheduled = false;

      function scheduleUpdate() {
        if (destroyed || scheduled) return;
        scheduled = true;
        queueMicrotask(function () {
          scheduled = false;
          if (destroyed) return;
          try {
            vals = safeRenderVals(component);
            refresh(rootComposite, vals, false);
          } catch (e) {
            const err = toRuntimeError(e, 'renderVals', filename);
            showError(root, err, onError);
          }
        });
      }
      component._updater = scheduleUpdate;

      return {
        templateInfo: templateInfo,
        setProps: function setProps(next) {
          if (destroyed) {
            throw ArtRuntimeError('setProps', 'runtime destroyed (destroy was already called)', {
              filename: filename,
            });
          }
          if (next === null || next === undefined || typeof next !== 'object' || Array.isArray(next)) {
            throw ArtRuntimeError('setProps', 'setProps expects a props object', { filename: filename });
          }
          try {
            Object.assign(component.props, next);
            vals = safeRenderVals(component);
            refresh(rootComposite, vals, false);
            if (typeof component.componentDidUpdate === 'function') {
              component.componentDidUpdate();
            }
          } catch (e) {
            const err = toRuntimeError(e, 'setProps', filename);
            showError(root, err, onError);
            throw err;
          }
        },
        destroy: function destroy() {
          if (destroyed) return;
          destroyed = true;
          try {
            if (typeof component.componentWillUnmount === 'function') {
              component.componentWillUnmount();
            }
          } catch (e) {
            /* unmount — best effort */
          }
          teardownComposite(rootComposite);
          // restore the storage markup
          while (xdc.firstChild) xdc.removeChild(xdc.firstChild);
          for (const n of restoreNodes) xdc.appendChild(n);
          const banners = root.querySelectorAll('.x-dc-error');
          for (const b of banners) {
            if (b.parentNode) b.parentNode.removeChild(b);
          }
        },
      };
    } catch (e) {
      const err = toRuntimeError(e, 'mount', filename);
      showError(root, err, onError);
      throw err;
    } finally {
      currentFile = prevFile;
    }
  }

  // ---------------------------------------------------------------------------
  // Export: the realm global (window in a browser; globalThis in node)
  // ---------------------------------------------------------------------------

  const ArtRuntime = {
    version: '1.0.0',
    ArtRuntimeError: ArtRuntimeError,
    DCLogic: DCLogic,
    mount: mount,
  };
  global.ArtRuntime = ArtRuntime;
  // The author's data-dc-script resolves DCLogic through the realm's global scope:
  global.DCLogic = DCLogic;
})(typeof window !== 'undefined' ? window : globalThis);
