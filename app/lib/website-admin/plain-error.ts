/** What a person may read of an error: the sentences EventPilot wrote itself. Anything technical becomes `instead`. */
export const plainError = (e: unknown, instead: string) => (e instanceof Error && e.name === 'Error' && !('code' in e) && /^[A-Z“][^{}<>]{8,}[.!?]$/.test(e.message) ? e.message : instead)
