/* Plain-text money for emails and notifications. */
export const fmtAmount = (n: number | string, cur: string) =>
  `${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`
