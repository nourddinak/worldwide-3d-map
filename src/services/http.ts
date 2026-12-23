/** One place for timeouts and readable errors. */
export async function getJson<T>(url: string, signal?: AbortSignal, ms = 12000): Promise<T> {
  const timeout = AbortSignal.timeout(ms)
  let r: Response
  try {
    r = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new Error(timeout.aborted ? 'The service took too long to answer' : 'The service could not be reached')
  }
  if (r.status === 429) throw new Error('Too many requests right now. Wait a moment and try again')
  if (!r.ok) throw new Error(`The service answered with an error (${r.status})`)
  return r.json() as Promise<T>
}
