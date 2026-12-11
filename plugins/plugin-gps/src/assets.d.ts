// A stylesheet imported as text (the bundler's `?inline`).
declare module '*.css?inline' {
  const css: string
  export default css
}
