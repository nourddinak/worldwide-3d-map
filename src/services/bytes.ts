const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** A request now and then hangs for good, so it gets a time limit and two more tries. */
export async function bytesOf(url: string) {
  for (let tries = 0; ; tries++) {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000 * 2 ** tries) }).then(async (r) => (r.ok ? await r.arrayBuffer() : r.status), () => 0)
    if (typeof r !== 'number') return r
    if (tries === 2 || (r >= 400 && r < 500 && r !== 429)) throw new Error(`${new URL(url).host} answered ${r || 'nothing'}`)
    await wait(400 * 3 ** tries)
  }
}
