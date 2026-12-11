// Run a controller that uses $effect outside a component: inside an effect
// root, so its effects are allowed (and torn down with `dispose`).
export function inEffectRoot<T>(make: () => T): { value: T; dispose: () => void } {
  let value!: T
  const dispose = $effect.root(() => { value = make() })
  return { value, dispose }
}
