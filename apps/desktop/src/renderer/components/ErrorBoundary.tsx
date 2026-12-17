import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  scopeLabel?: string;
  onReset?: () => void;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message = error instanceof Error ? error.message : 'Unexpected interface error';
    return { hasError: true, message };
  }

  public componentDidCatch(error: unknown): void {
    if (process.env.NODE_ENV !== 'production') {
      console.error(`[Termi ErrorBoundary:${this.props.scopeLabel ?? 'app'}]`, error);
    }
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, message: '' });
    this.props.onReset?.();
  };

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="termi-error-boundary" role="alert" data-testid="error-boundary-fallback">
        <div className="termi-error-boundary-card">
          <AlertTriangle size={22} style={{ color: 'var(--termi-warning)' }} />
          <div style={{ fontSize: 14, fontWeight: 600 }}>
            {this.props.scopeLabel
              ? `${this.props.scopeLabel} encountered an error`
              : 'Something went wrong'}
          </div>
          <div className="termi-muted-sm" style={{ wordBreak: 'break-word' }}>
            {this.state.message || 'An unexpected rendering issue occurred. Active terminal sessions remain running.'}
          </div>
          <button type="button" className="termi-btn-secondary" onClick={this.handleReset}>
            <RotateCcw size={13} />
            Recover View
          </button>
        </div>
      </div>
    );
  }
}
