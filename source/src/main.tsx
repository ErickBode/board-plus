import { createRoot } from 'react-dom/client';
import App from './App';
import './tokens.css';
import './styles.css';
import './library.css';
import './canvas.css';
import './canvas/notes.css';
document.addEventListener('contextmenu',event=>event.preventDefault());
// Native drag-drop is off (tauri.conf.json): a file dropped outside the board must not open in the webview.
for(const type of ['dragover','drop'])document.addEventListener(type,event=>{if(!(event.target as HTMLElement).closest?.('input,textarea'))event.preventDefault();});
document.addEventListener('keydown',event=>{if(event.key==='F5'||((event.ctrlKey||event.metaKey)&&event.code==='KeyR')){event.preventDefault();event.stopImmediatePropagation();}},true);
createRoot(document.getElementById('root')!).render(<App/>);
