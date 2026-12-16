// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { mockIPC, clearMocks } from '@tauri-apps/api/mocks';
import { emit } from '@tauri-apps/api/event';
import App from './App';

vi.mock('./components/CodeEditor', () => ({
  CodeEditor: ({value, onChange}: {value: string; onChange: (value: string) => void}) =>
    <textarea aria-label="测试源码" value={value} onChange={(event) => onChange(event.target.value)} />,
}));
const root = { id: 'root', name: '测试目录', path: '/test', available: true };
const docs = new Map<string, string>();
const missing = new Set<string>();
let failSave = false;
let failCopy = false;
let delayRead: Promise<void> | undefined;
const commands = vi.fn();

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {getItem:(key:string)=>storage.get(key)??null,setItem:(key:string,value:string)=>storage.set(key,value),removeItem:(key:string)=>storage.delete(key),clear:()=>storage.clear()});
  localStorage.clear(); docs.clear(); missing.clear(); failSave = false; failCopy = false; delayRead = undefined; commands.mockClear();
  docs.set('A.md', '# A'); docs.set('B.md', '# B'); docs.set('T.md', '# T');
  mockIPC(async (command, args) => {
    const data = args as Record<string, string>;
    commands(command, args);
    switch (command) {
      case 'list_roots': return [root];
      case 'list_directory': return ['A.md','B.md'].map((name) => ({name,relativePath:name,kind:'file',extension:'md',size:3,isSymlink:false}));
      case 'take_opened_files': case 'take_clipper_notices': return [];
      case 'take_exit_request': return null;
      case 'read_text_file': {
        if (delayRead) await delayRead;
        if (missing.has(data.relativePath)) throw {code:'IO_ERROR',message:'missing'};
        const content = docs.get(data.relativePath)!;
        return {content,revision:content,size:content.length};
      }
      case 'write_text_file':
        if (failSave) throw {code:'IO_ERROR',message:'磁盘保存失败'};
        docs.set(data.relativePath,data.content);
        return {revision:data.content,size:data.content.length};
      case 'plugin:dialog|confirm': return true;
      case 'plugin:dialog|message': return '继续';
      case 'plugin:dialog|open': return '/outside/T.md';
      case 'open_transient_file': return {root:{...root,id:'transient:test',path:'/outside'},relativePath:'T.md',name:'T.md',extension:'md',transient:true};
      case 'copy_absolute_path':
        if (failCopy) throw {code:'CLIPBOARD_UNAVAILABLE',message:'无法复制该路径。'};
        return undefined;
      default: return undefined;
    }
  }, {shouldMockEvents:true});
});
afterEach(async () => { cleanup(); await act(async()=>{}); clearMocks(); });
async function mount() { render(<App />); await screen.findByRole('treeitem',{name:'A.md'}); }
async function openFile(name='A.md') {
  fireEvent.click(screen.getByRole('treeitem',{name}));
  await screen.findByRole('tab',{name:new RegExp(name)});
}
async function edit() {
  fireEvent.click(screen.getByRole('tab',{name:'源码'}));
  fireEvent.change(await screen.findByLabelText('测试源码'),{target:{value:'changed'}});
}
async function change(paths: string[]) { await act(async()=>{await emit('workspace://fs-changed',{rootId:'root',paths,kind:'Modify'});}); }
const calls = (command: string) => commands.mock.calls.filter(([name])=>name===command);

describe('workspace interaction regressions',()=>{
  it('deduplicates repeated opens while reading',async()=>{
    await mount(); let finish!:()=>void; delayRead=new Promise<void>(resolve=>{finish=resolve;});
    fireEvent.click(screen.getByRole('treeitem',{name:'A.md'}));
    fireEvent.click(screen.getByRole('treeitem',{name:'A.md'}));
    await act(async()=>{finish();});
    expect(await screen.findAllByRole('tab',{name:/A.md/})).toHaveLength(1);
    expect(calls('read_text_file')).toHaveLength(1);
  });
  it('reloads both files in a root burst',async()=>{
    await mount(); await openFile(); await openFile('B.md'); commands.mockClear();
    await change(['A.md']); await change(['B.md']);
    await waitFor(()=>expect(calls('read_text_file').map(([,args])=>args.relativePath).sort()).toEqual(['A.md','B.md']));
  });
  it('closes other tabs and releases transient files while keeping the active tab',async()=>{
    await mount();
    fireEvent.click(screen.getByTitle('临时打开文件（⌘O）'));
    await screen.findByRole('tab',{name:/T.md/});
    await openFile(); await openFile('B.md');
    fireEvent.click(screen.getByRole('button',{name:'关闭其他'}));
    await waitFor(()=>expect(screen.queryByRole('tab',{name:/A.md/})).toBeNull());
    expect(screen.queryByRole('tab',{name:/T.md/})).toBeNull();
    expect(screen.getByRole('tab',{name:/B.md/}).getAttribute('aria-selected')).toBe('true');
    expect(calls('release_transient_file')[0][1]).toEqual({rootId:'transient:test',relativePath:'T.md'});
  });
  it('protects unsaved changes when closing other tabs',async()=>{
    await mount(); await openFile(); await edit(); await openFile('B.md');
    fireEvent.click(screen.getByRole('button',{name:'关闭其他'}));
    fireEvent.click(await screen.findByRole('button',{name:'取消'}));
    await waitFor(()=>expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByRole('tab',{name:/A.md/})).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'关闭其他'}));
    fireEvent.click(await screen.findByRole('button',{name:'保存并继续'}));
    await waitFor(()=>expect(screen.queryByRole('tab',{name:/A.md/})).toBeNull());
    expect(docs.get('A.md')).toBe('changed');
    expect(screen.getByRole('tab',{name:/B.md/})).toBeTruthy();
  });
  it('reloads open files when the watcher reports the root directory',async()=>{
    await mount(); await openFile();
    docs.set('A.md', '# Agent update');
    await change(['']);
    expect(await screen.findByRole('heading',{name:'Agent update'})).toBeTruthy();
  });
  it('reconciles missed changes on focus without overwriting unsaved edits',async()=>{
    await mount(); await openFile(); await edit();
    docs.set('A.md', '# External update');
    fireEvent.focus(window);
    await waitFor(()=>expect(screen.getByLabelText('测试源码')).toHaveProperty('value','changed'));
    await waitFor(()=>expect(screen.getByText('文件已在磁盘中发生变化')).toBeTruthy());
  });
  it('clears missing when the same bytes reappear',async()=>{
    await mount(); await openFile(); missing.add('A.md'); await change(['A.md']);
    await screen.findByText('该文件已无法从磁盘读取。');
    missing.delete('A.md'); await change(['A.md']);
    await waitFor(()=>expect(screen.queryByText('该文件已无法从磁盘读取。')).toBeNull());
  });
  it('allows cancel and keeps dirty content when save fails on close',async()=>{
    await mount(); await openFile(); await edit();
    fireEvent.click(screen.getByRole('button',{name:'关闭 A.md'}));
    fireEvent.click(await screen.findByRole('button',{name:'取消'}));
    await waitFor(()=>expect(screen.queryByRole('alertdialog')).toBeNull());
    expect((screen.getByLabelText('测试源码') as HTMLTextAreaElement).value).toBe('changed');
    failSave=true;
    fireEvent.click(screen.getByRole('button',{name:'关闭 A.md'}));
    fireEvent.click(await screen.findByRole('button',{name:'保存并继续'}));
    await screen.findByText('磁盘保存失败');
    expect(screen.getByRole('tab',{name:/A.md/})).toBeTruthy();
    expect((screen.getByLabelText('测试源码') as HTMLTextAreaElement).value).toBe('changed');
  });
  it('saves before native quit and cancels native close',async()=>{
    await mount(); await openFile(); await edit();
    await act(async()=>{await emit('workspace://request-exit','close');});
    fireEvent.click(await screen.findByRole('button',{name:'取消'}));
    await waitFor(()=>expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(calls('complete_exit')).toHaveLength(0);
    await act(async()=>{await emit('workspace://request-exit','quit');});
    fireEvent.click(await screen.findByRole('button',{name:'保存并继续'}));
    await waitFor(()=>expect(calls('complete_exit')).toHaveLength(1));
    expect(docs.get('A.md')).toBe('changed');
    expect(calls('complete_exit')[0][1]).toEqual({quit:true});
  });
  it('protects dirty tabs when removing a root',async()=>{
    await mount(); await openFile(); await edit();
    fireEvent.click(screen.getByRole('button',{name:'测试目录 文件夹操作'}));
    fireEvent.click(screen.getByRole('button',{name:'从工作区移除'}));
    fireEvent.click(await screen.findByRole('button',{name:'取消'}));
    await waitFor(()=>expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(calls('remove_root')).toHaveLength(0);
    expect(screen.getByRole('tab',{name:/A.md/})).toBeTruthy();
  });
  it('selects transient tabs from quick open',async()=>{
    await mount();
    fireEvent.click(screen.getByTitle('临时打开文件（⌘O）'));
    await screen.findByRole('tab',{name:/T.md/});
    await openFile();
    fireEvent.keyDown(window,{key:'p',ctrlKey:true});
    const result=await screen.findByRole('button',{name:/T.md.*T.md/});
    fireEvent.click(result);
    await waitFor(()=>expect(screen.getByRole('tab',{name:/T.md/}).getAttribute('aria-selected')).toBe('true'));
    expect(screen.queryByPlaceholderText('搜索已连接文件夹中的文件')).toBeNull();
  });
  it('copies the absolute path of an open file from its toolbar',async()=>{
    await mount(); await openFile();
    fireEvent.click(screen.getByRole('button',{name:'复制当前文件的绝对路径'}));
    expect(await screen.findByText('已复制绝对路径')).toBeTruthy();
    expect(calls('copy_absolute_path')[0][1]).toEqual({rootId:'root',relativePath:'A.md'});
    fireEvent.click(screen.getByTitle('临时打开文件（⌘O）'));
    await screen.findByRole('tab',{name:/T.md/});
    fireEvent.click(screen.getByRole('button',{name:'复制当前文件的绝对路径'}));
    expect(await screen.findByText('已复制绝对路径')).toBeTruthy();
    expect(screen.getByRole('button',{name:'复制当前文件的绝对路径'}).getAttribute('title')).toBe('已复制绝对路径');
    await waitFor(()=>expect(calls('copy_absolute_path')[1][1]).toEqual({rootId:'transient:test',relativePath:'T.md'}));
  });
  it('shows an error when copying the path fails',async()=>{
    await mount();
    fireEvent.click(screen.getByTitle('临时打开文件（⌘O）'));
    await screen.findByRole('tab',{name:/T.md/});
    failCopy = true;
    fireEvent.click(screen.getByRole('button',{name:'复制当前文件的绝对路径'}));
    await screen.findByRole('alert');
    expect(screen.getByText('无法复制该路径。')).toBeTruthy();
    expect(screen.queryByText('已复制绝对路径')).toBeNull();
  });
  it('does not exit when saving fails during quit',async()=>{
    await mount(); await openFile(); await edit(); failSave=true;
    await act(async()=>{await emit('workspace://request-exit','quit');});
    fireEvent.click(await screen.findByRole('button',{name:'保存并继续'}));
    await screen.findByText('磁盘保存失败');
    expect(calls('complete_exit')).toHaveLength(0);
    expect(screen.getByRole('tab',{name:/A.md/})).toBeTruthy();
  });
  it('discards only after explicit choice and does not write',async()=>{
    await mount(); await openFile(); await edit();
    fireEvent.click(screen.getByRole('button',{name:'关闭 A.md'}));
    fireEvent.click(await screen.findByRole('button',{name:'不保存'}));
    await waitFor(()=>expect(screen.queryByRole('tab',{name:/A.md/})).toBeNull());
    expect(calls('write_text_file')).toHaveLength(0);
    expect(docs.get('A.md')).toBe('# A');
  });

});
