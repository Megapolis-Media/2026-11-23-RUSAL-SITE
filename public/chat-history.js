// Keep a contiguous chronological history while fetching bounded API pages.
export class ChatHistory {
  constructor(fetchPage) {
    this.fetchPage = fetchPage
    this.messages = []
    this.next = null
    this.loaded = false
    this.stamp = undefined
  }

  get hasOlder() { return this.next !== null }

  async refresh() {
    let page = await this.fetchPage(null)
    const stamp = page.stamp
    const moderated = this.loaded && stamp !== this.stamp
    const boundary = moderated ? this.messages[0]?.seq : this.messages.at(-1)?.seq
    const received = [...page.messages]
    while (page.next !== null && boundary && page.messages.at(-1)?.seq > boundary) {
      page = await this.fetchPage(page.next)
      received.push(...page.messages)
    }
    const merged = new Map((moderated ? [] : this.messages).map(item => [item.id, item]))
    for (const item of received) merged.set(item.id, item)
    this.messages = [...merged.values()].sort((a, b) => a.seq - b.seq)
    if (!this.loaded || moderated) this.next = page.next
    this.stamp = stamp
    this.loaded = true
  }

  async loadOlder() {
    if (!this.loaded) return this.refresh()
    if (!this.hasOlder) return
    const page = await this.fetchPage(this.next)
    if (page.stamp !== this.stamp) return this.refresh()
    const merged = new Map(this.messages.map(item => [item.id, item]))
    for (const item of page.messages) merged.set(item.id, item)
    this.messages = [...merged.values()].sort((a, b) => a.seq - b.seq)
    this.next = page.next
  }
}
