// What a user's folder may take, kept by the server in bytes (0: no limit) and set
// by an admin in whole gigabytes, 1024 MB each as sizes are shown (formatSize).
const GIGABYTE = 1024 ** 3

// The limit as typed into its field: '' for none.
export function limitInGigabytes(limit: number): string {
  return limit > 0 ? String(Math.ceil(limit / GIGABYTE)) : ''
}

export function limitFromGigabytes(text: string): number {
  return Number(text) * GIGABYTE
}

export function storageLimitLabel(limit: number): string {
  return limit > 0 ? `${limitInGigabytes(limit)} GB` : 'Unlimited'
}
