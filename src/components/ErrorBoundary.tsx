import { Component, type ErrorInfo, type ReactNode } from "react";
import { CircleAlert, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui";

export class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Growlog UI error", error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-full items-center justify-center bg-canvas px-6 text-ink">
        <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 text-center">
          <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-danger/10 text-danger">
            <CircleAlert className="h-5 w-5" />
          </span>
          <h1 className="mt-3 text-sm font-semibold">Something went wrong</h1>
          <p className="mt-1 text-xs leading-5 text-muted">
            Your data is safe on disk. Reload the interface to continue.
          </p>
          <Button
            variant="primary"
            className="mt-4"
            onClick={() => window.location.reload()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reload Growlog
          </Button>
        </div>
      </div>
    );
  }
}
