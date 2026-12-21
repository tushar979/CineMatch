import { Component, type ErrorInfo, type ReactNode } from 'react'

type ErrorBoundaryProps = {
  children: ReactNode
}

type ErrorBoundaryState = {
  hasError: boolean
  message: string
}

export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('LEEP ErrorBoundary caught error:', error, info.componentStack)
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' })
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="auth-loading" role="alert" style={{ padding: '32px 20px', textAlign: 'center' }}>
          <h1>Something went wrong</h1>
          <p className="muted-copy" style={{ maxWidth: 460, margin: '8px auto 20px' }}>
            {this.state.message || 'Please reload or return to the homepage.'}
          </p>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="primary-link" onClick={this.handleReset}>
              Try again
            </button>
            <button type="button" className="primary-link" onClick={() => window.location.assign('/')}>
              Return home
            </button>
          </div>
        </main>
      )
    }
    return this.props.children
  }
}
