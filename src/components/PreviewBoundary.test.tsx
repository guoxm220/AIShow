// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PreviewBoundary } from './PreviewBoundary';
afterEach(cleanup);
it('isolates a renderer error and recovers when switching documents',()=>{
  const error=vi.spyOn(console,'error').mockImplementation(()=>{});
  const Broken=()=>{throw new Error('bad document');};
  try {
    const {rerender}=render(<><button>源码</button><PreviewBoundary key="bad"><Broken /></PreviewBoundary></>);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button',{name:'源码'})).toBeTruthy();
    rerender(<PreviewBoundary key="good"><p>可读文件</p></PreviewBoundary>);
    expect(screen.getByText('可读文件')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  } finally {error.mockRestore();}
});
