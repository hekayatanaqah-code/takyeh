import { Component, type ErrorInfo, type ReactNode } from "react";
import MaintenanceScreen from "./MaintenanceScreen";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

/**
 * Top-level error boundary so unexpected client crashes display the clean
 * Takyeh maintenance/outage screen instead of a broken blank page.
 */
export default class AppErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Unhandled UI error:", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return <MaintenanceScreen onRetry={() => window.location.reload()} />;
    }
    return this.props.children;
  }
}
