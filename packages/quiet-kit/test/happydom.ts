import { GlobalRegistrator } from "@happy-dom/global-registrator"

// The kit's own DOM for tests (the pieces that touch `document`); no canvas or app globals.
GlobalRegistrator.register()

// happy-dom reaches an observer's callback only through a WeakRef, so a garbage collection silences a MutationObserver that
// still observes, which no browser does. Whatever `observe` makes a WeakRef to lives as long as its observer.
const held = new WeakMap<MutationObserver, WeakKey[]>()
const observe = MutationObserver.prototype.observe

MutationObserver.prototype.observe = function (target, options) {
  const Weak = globalThis.WeakRef
  const kept = held.get(this) ?? []

  held.set(this, kept)
  globalThis.WeakRef = class<T extends WeakKey> extends Weak<T> {
    constructor(value: T) {
      super(value)
      kept.push(value)
    }
  }

  try {
    observe.call(this, target, options)
  } finally {
    globalThis.WeakRef = Weak
  }
}
