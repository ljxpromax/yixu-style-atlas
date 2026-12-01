import React, { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import Home from '../app/style-atlas';
import '../app/globals.css';

class ErrorBoundary extends Component<{children:ReactNode},{error:string}> {
  state={error:''};
  static getDerivedStateFromError(error: Error) { return {error:error.message}; }
  render(){return this.state.error ? <main style={{padding:40}}><h1>页面未能完成加载</h1><p>{this.state.error}</p><button onClick={()=>location.reload()}>重新打开</button></main> : this.props.children;}
}
if (window.yixuDesktop?.reportSelfTest) {
  void import('./self-test').then(module=>module.runSelfTest()).then(result=>window.yixuDesktop?.reportSelfTest?.(result)).catch(error=>window.yixuDesktop?.reportSelfTest?.({ok:false,error:String(error),stack:error?.stack}));
} else {
  createRoot(document.getElementById('root')!).render(<ErrorBoundary><Home/></ErrorBoundary>);
}
