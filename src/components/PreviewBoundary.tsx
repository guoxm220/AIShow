import { Component, type ReactNode } from 'react';

export class PreviewBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <div className="preview-error" role="alert">无法显示该文件的预览。你仍可切换文件或查看源码。</div>;
    return this.props.children;
  }
}
