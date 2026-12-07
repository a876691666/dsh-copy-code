/**
 * Host half of `dsh-copy-code`.
 *
 * The capability is browser-only: a document-level click listener copies the
 * text of any `<code>` element the Chat renderer produced. The Host registers
 * nothing — no service, no tool, no session event — so this export exists only
 * to give the bundle row a valid package entry point.
 */
export function apply() {}
