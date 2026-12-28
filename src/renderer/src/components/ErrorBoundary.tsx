import { Component, type ReactNode } from 'react'

/** Keeps the window usable when a view fails to render. Give it a `key` that changes with the view. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="m-auto max-w-md px-8 py-16 text-center">
        <h2 className="font-serif text-2xl">This page could not be shown</h2>
        <p className="mt-3 text-sm text-dim">Your saved research is unchanged. Try again, or go back and open something else.</p>
        <button className="mt-5 rounded-lg border border-line bg-panel px-4 py-2 text-sm hover:bg-raised" onClick={() => this.setState({ failed: false })}>
          Try again
        </button>
      </div>
    )
  }
}
