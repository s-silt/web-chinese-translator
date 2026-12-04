import { expandFollow, type Task } from '../harvest'

/** Fetch a URL once, but retain every expansion requested for it in the harvest configuration. */
export function auditQueue(initial: readonly Task[]) {
  const pending: Task[] = []
  const plans = new Map<string, { links?: readonly string[]; follows: Map<string, Task>; areas: Set<string> }>()
  const register = (task: Task): void => {
    let plan = plans.get(task.url)
    if (!plan) {
      plan = { follows: new Map(), areas: new Set() }
      plans.set(task.url, plan)
      pending.push(task)
    }
    plan.areas.add(task.area)
    if (!task.follow) return
    const key = JSON.stringify([task.area, task.follow])
    if (plan.follows.has(key)) return
    plan.follows.set(key, task)
    if (plan.links) for (const next of expandFollow(task, plan.links)) register(next)
  }
  for (const task of initial) register(task)
  return {
    initialUrls: plans.size,
    get size() {
      return plans.size
    },
    next: () => pending.shift(),
    areas: (url: string) => [...(plans.get(url)?.areas ?? [])],
    visit(url: string, links: readonly string[]) {
      const plan = plans.get(url)!
      if (plan.links) return
      plan.links = links
      for (const source of [...plan.follows.values()]) {
        for (const next of expandFollow(source, links)) register(next)
      }
    },
  }
}
