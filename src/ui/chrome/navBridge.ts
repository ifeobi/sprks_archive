/* A way for code OUTSIDE <Chrome/> to ask the app to navigate.
 *
 * NavigationContext is created by Chrome, so only its descendants can use it.
 * The Desk store sits ABOVE Chrome in the provider tree (it has to — Chrome's
 * screens consume it), and it is where the live signals land: a website visitor
 * writes a message, the store hears it, and the operator clicks the OS
 * notification expecting to arrive IN that thread. The click handler has no
 * context to reach.
 *
 * So Chrome publishes its navigator here on mount and withdraws it on unmount,
 * and anything anywhere can ask. Deliberately tiny and deliberately honest:
 * `requestAppNavigation` returns false when nothing is listening (Chrome not
 * mounted, or an SSR pass) rather than pretending the jump happened, so a
 * caller can fall back instead of leaving the operator on the wrong screen.
 *
 * The target type is declared here rather than imported from Chrome so this
 * module has no dependency on the thing that registers with it. Chrome's
 * NavTarget is a superset; the conversation shape is the only one a
 * non-descendant needs today. */

export type AppNavRequest = {
  kind: "conversation";
  /** Conversation uuid OR the legacy CV- id — the inbox resolves both. */
  id: string;
  /** Scroll to + flash this one message once the thread loads. */
  messageId?: string;
};

let navigator_: ((target: AppNavRequest) => void) | null = null;

/** Publish the app's navigator. Returns a cleanup that withdraws it — and only
 *  if it is still the registered one, so a remount that registered before the
 *  old cleanup ran can never leave the app with no navigator. */
export function registerAppNavigator(fn: (target: AppNavRequest) => void): () => void {
  navigator_ = fn;
  return () => {
    if (navigator_ === fn) navigator_ = null;
  };
}

/** Ask the app to navigate. False = nobody is listening; the caller should say
 *  so rather than report a jump that did not happen. */
export function requestAppNavigation(target: AppNavRequest): boolean {
  if (!navigator_) return false;
  try {
    navigator_(target);
    return true;
  } catch {
    return false;
  }
}
