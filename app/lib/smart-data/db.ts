/** Unwraps a Supabase answer, or throws. A failed read must never look like "nothing there". */
export const ok = <T,>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data }
export const parts = <T,>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n))
/** Every row, a page at a time: one read returns at most 1,000. The query needs a fixed order. */
export async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const rows = (ok(await page(from, from + 999)) ?? []) as T[]
    out.push(...rows)
    if (rows.length < 1000) return out
  }
}
